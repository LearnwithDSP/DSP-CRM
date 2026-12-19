import type { Express, NextFunction, Response } from 'express';
import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  AutomationApprovalRecord,
  AutomationExecutionRecord,
  AutomationWorkflowRecord,
  UserProfile,
} from '../src/types/dspSmart.ts';
import {
  AUTOMATION_ACTION_CATALOG,
  AUTOMATION_LIBRARY_CATEGORIES,
  AUTOMATION_TEMPLATES,
  AUTOMATION_TRIGGER_CATALOG,
  computeNextScheduleRunAt,
  summarizeWorkflowSteps,
  validateAutomationDefinition,
} from './automationCatalog.ts';
import {
  processDueWorkflowJobs,
  reviewWorkflowApproval,
  runExecutionCycle,
  startManualOrDryRunExecution,
} from './automationEngine.ts';
import {
  draftWorkflowWithPaddy,
  explainAutomationExecutionWithPaddy,
  suggestAutomationsForOrg,
} from './automationPaddy.ts';
import { resolveTrustedActiveWorkspaceOrgId, UUID_REGEX } from './paddyBrandRepo.ts';
import type { OpenAiTextClient } from './paddyArchitect.ts';
import { checkMutationAllowedAndQuotaLive } from './trialEngine.ts';
import { getUserPermissionsForOrgDb, recordAuditLogDb } from './supabaseRepo.ts';
import { normalizeEnvValue } from './dataStore.ts';

type AuthMiddleware = (req: any, res: Response, next: NextFunction) => any;
type OrgAuthorizer = (
  req: any,
  res: Response,
  orgId: string,
  permission?: string | string[]
) => Promise<boolean>;

export interface AutomationRoutesOptions {
  serviceDb: SupabaseClient | null;
  requireAuth: AuthMiddleware;
  assertOrgAccess: OrgAuthorizer;
  textClient?: OpenAiTextClient;
  fetchImpl?: typeof fetch;
}

function getDb(req: any, serviceDb: SupabaseClient | null): SupabaseClient | null {
  return serviceDb || req.dbClient || null;
}

function mapWorkflowRow(
  row: any,
  orgName: string,
  scheduleRow?: any,
  pendingApprovalCount = 0
): AutomationWorkflowRecord {
  const validation = validateAutomationDefinition(row.definition || { triggerEvent: row.trigger_event, steps: [] }, {
    requireSteps: false,
  });
  const def = validation.normalized;
  const lifecycle = (row.status || (row.is_active ? 'active' : 'paused')) as AutomationWorkflowRecord['status'];
  return {
    id: row.id,
    organizationId: row.organization_id,
    organizationName: orgName,
    name: row.name,
    description: row.description || '',
    category: row.category || 'lead_management',
    triggerEvent: row.trigger_event || def.triggerEvent,
    status: lifecycle,
    isActive: Boolean(row.is_active),
    version: Number(row.version || 1),
    activeVersionId: row.active_version_id || null,
    sourceType: row.source_type || 'manual',
    actionSummary: def.actionSummary || summarizeWorkflowSteps(def.steps),
    executionCount: Number(row.execution_count || 0),
    lastRunAt: row.last_run_at || null,
    lastRunLabel: row.last_run_at ? String(row.last_run_at).slice(0, 16).replace('T', ' ') : 'Not yet run',
    definition: def,
    schedule: scheduleRow
      ? {
          id: scheduleRow.id,
          scheduleType: scheduleRow.schedule_type,
          timezone: scheduleRow.timezone,
          nextRunAt: scheduleRow.next_run_at,
          lastRunAt: scheduleRow.last_run_at || null,
          isActive: Boolean(scheduleRow.is_active),
        }
      : null,
    pendingApprovalCount,
    createdAt: row.created_at,
    updatedAt: row.updated_at || row.created_at,
  };
}

function mapExecutionRow(row: any, workflowName?: string, steps?: any[]): AutomationExecutionRecord {
  return {
    id: row.id,
    organizationId: row.organization_id,
    workflowId: row.workflow_id,
    workflowName,
    workflowVersionId: row.workflow_version_id || null,
    eventId: row.event_id || null,
    triggerEvent: row.trigger_event || '',
    triggerPayload: row.trigger_payload || {},
    status: row.status,
    currentStepId: row.current_step_id || null,
    nextRunAt: row.next_run_at || null,
    attemptCount: Number(row.attempt_count || 0),
    approvalStatus: row.approval_status || 'not_required',
    pausedReason: row.paused_reason || null,
    errorMessage: row.error_message || null,
    durationMs: row.duration_ms !== null && row.duration_ms !== undefined ? Number(row.duration_ms) : null,
    dryRun: Boolean(row.dry_run),
    startedAt: row.started_at,
    finishedAt: row.finished_at || null,
    steps: Array.isArray(steps)
      ? steps.map((s) => ({
          id: s.id,
          executionId: s.execution_id,
          workflowId: s.workflow_id,
          stepId: s.step_id,
          stepType: s.step_type,
          stepLabel: s.step_label || s.step_id,
          sequenceIndex: Number(s.sequence_index || 0),
          status: s.status,
          inputPayload: s.input_payload || {},
          outputPayload: s.output_payload || {},
          errorMessage: s.error_message || null,
          attemptCount: Number(s.attempt_count || 1),
          durationMs: s.duration_ms !== null && s.duration_ms !== undefined ? Number(s.duration_ms) : null,
          startedAt: s.started_at,
          finishedAt: s.finished_at || null,
        }))
      : undefined,
  };
}

function mapApprovalRow(row: any, workflowName?: string): AutomationApprovalRecord {
  return {
    id: row.id,
    organizationId: row.organization_id,
    workflowId: row.workflow_id,
    workflowName,
    executionId: row.execution_id || null,
    stepId: row.step_id || null,
    approvalType: row.approval_type,
    title: row.title,
    summary: row.summary || '',
    proposedPayload: row.proposed_payload || {},
    status: row.status,
    requestedBy: row.requested_by || null,
    reviewedBy: row.reviewed_by || null,
    reviewNotes: row.review_notes || null,
    expiresAt: row.expires_at || null,
    reviewedAt: row.reviewed_at || null,
    createdAt: row.created_at,
  };
}

export function registerAutomationRoutes(
  app: Express,
  { serviceDb, requireAuth, assertOrgAccess, textClient, fetchImpl }: AutomationRoutesOptions
): void {
  // 1. Catalog, Templates, Integration Readiness & Team Assignees
  app.get('/api/automations/catalog', requireAuth, async (req: any, res: Response, next) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const db = getDb(req, serviceDb);
      if (!db) return res.status(503).json({ error: 'Database not configured.' });

      const { orgId, error } = resolveTrustedActiveWorkspaceOrgId(req);
      if (error) return res.status(400).json({ error });
      if (!(await assertOrgAccess(req, res, orgId, ['automation.read', 'automation.write', 'org.manage']))) return;

      const [connectionsRes, emailProfileRes, emailSettingsRes, membersRes, orgRes] = await Promise.all([
        db.from('integration_connections').select('provider_key, status, account_label').eq('organization_id', orgId),
        db.from('email_sender_profiles').select('sender_name, sender_email').eq('organization_id', orgId).maybeSingle(),
        db.from('platform_email_settings').select('sending_domain, verified_at').eq('id', true).maybeSingle(),
        db
          .from('organization_members')
          .select('user_id, membership_status, user_profiles(id, full_name, email), organization_roles(role_key)')
          .eq('organization_id', orgId)
          .eq('membership_status', 'active'),
        db.from('organizations').select('id, name, timezone').eq('id', orgId).maybeSingle(),
      ]);

      const connMap = new Map<string, any>();
      for (const c of connectionsRes.data || []) {
        connMap.set(c.provider_key, c);
      }

      const emailReady = Boolean(emailProfileRes.data?.sender_email && emailSettingsRes.data?.verified_at);
      const whatsappConn = connMap.get('whatsapp_business');
      const socialConn = connMap.get('meta_social');

      const teamMembers = (membersRes.data || [])
        .map((m: any) => ({
          userId: m.user_id,
          fullName: m.user_profiles?.full_name || m.user_profiles?.email || 'Team Member',
          roleKey: m.organization_roles?.role_key || 'member',
        }))
        .filter((m: any) => Boolean(m.userId));

      return res.json({
        triggers: AUTOMATION_TRIGGER_CATALOG,
        actions: AUTOMATION_ACTION_CATALOG,
        templates: AUTOMATION_TEMPLATES,
        libraryCategories: AUTOMATION_LIBRARY_CATEGORIES,
        workspaceTimezone: orgRes.data?.timezone || 'Africa/Lagos',
        integrations: {
          resend: {
            connected: emailReady,
            label: emailProfileRes.data?.sender_email || null,
          },
          whatsapp_business: {
            connected: whatsappConn?.status === 'connected',
            label: whatsappConn?.account_label || null,
          },
          meta_social: {
            connected: socialConn?.status === 'connected',
            label: socialConn?.account_label || null,
          },
        },
        teamMembers,
      });
    } catch (err) {
      next(err);
    }
  });

  // 1b. Searchable & Filterable Automation Library (real usage, integration readiness & plan quota)
  app.get('/api/automations/library', requireAuth, async (req: any, res: Response, next) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const db = getDb(req, serviceDb);
      if (!db) return res.status(503).json({ error: 'Database not configured.' });

      const { orgId, error } = resolveTrustedActiveWorkspaceOrgId(req);
      if (error) return res.status(400).json({ error });
      if (!(await assertOrgAccess(req, res, orgId, ['automation.read', 'automation.write', 'org.manage']))) return;

      const [connectionsRes, emailProfileRes, emailSettingsRes, workflowsRes, orgRes, quota] = await Promise.all([
        db.from('integration_connections').select('provider_key, status, account_label').eq('organization_id', orgId),
        db.from('email_sender_profiles').select('sender_name, sender_email').eq('organization_id', orgId).maybeSingle(),
        db.from('platform_email_settings').select('sending_domain, verified_at').eq('id', true).maybeSingle(),
        db.from('workflows').select('id, name, definition, status').eq('organization_id', orgId),
        db.from('organizations').select('id, name, timezone').eq('id', orgId).maybeSingle(),
        checkMutationAllowedAndQuotaLive(db, orgId, 'workflows', 1),
      ]);

      const connMap = new Map<string, any>();
      for (const c of connectionsRes.data || []) connMap.set(c.provider_key, c);

      const emailReady = Boolean(emailProfileRes.data?.sender_email && emailSettingsRes.data?.verified_at);
      const whatsappConn = connMap.get('whatsapp_business');
      const socialConn = connMap.get('meta_social');

      const readiness: Record<string, boolean> = {
        resend: emailReady,
        whatsapp_business: whatsappConn?.status === 'connected',
        meta_social: socialConn?.status === 'connected',
      };

      const usageMap = new Map<string, number>();
      for (const wf of workflowsRes.data || []) {
        const tplId = wf.definition?.metadata?.sourceTemplateId;
        if (typeof tplId === 'string' && tplId) {
          usageMap.set(tplId, (usageMap.get(tplId) || 0) + 1);
        }
      }

      const q = String(req.query?.q || '').trim().toLowerCase();
      const categoryFilter = String(req.query?.category || 'all').trim().toLowerCase();
      const integrationFilter = String(req.query?.integration || 'all').trim().toLowerCase();
      const aiFilter = String(req.query?.ai || 'all').trim().toLowerCase();
      const approvalFilter = String(req.query?.approval || 'all').trim().toLowerCase();
      const complexityFilter = String(req.query?.complexity || 'all').trim().toLowerCase();
      const readyOnly = req.query?.readyOnly === 'true' || req.query?.readyOnly === '1';

      const enrichedAll = AUTOMATION_TEMPLATES.map((tpl) => {
        const reqIntegrations = Array.isArray(tpl.requiredIntegrations) ? tpl.requiredIntegrations : [];
        const missingIntegrations = reqIntegrations.filter((key) => !readiness[key]);
        const usageCount = usageMap.get(tpl.id) || 0;
        const effectiveCategory = tpl.libraryCategory || tpl.category;
        return {
          ...tpl,
          libraryCategory: effectiveCategory,
          readyToUse: missingIntegrations.length === 0,
          missingIntegrations,
          usageCount,
        };
      });

      const categoryCounts = new Map<string, number>();
      for (const t of enrichedAll) {
        categoryCounts.set(t.libraryCategory, (categoryCounts.get(t.libraryCategory) || 0) + 1);
      }

      const filtered = enrichedAll.filter((tpl) => {
        if (categoryFilter && categoryFilter !== 'all' && tpl.libraryCategory !== categoryFilter) {
          return false;
        }
        if (integrationFilter && integrationFilter !== 'all') {
          if (integrationFilter === 'none' && tpl.requiredIntegrations.length > 0) return false;
          if (integrationFilter !== 'none' && !tpl.requiredIntegrations.includes(integrationFilter)) return false;
        }
        if (aiFilter === 'true' && !tpl.usesPaddyAi) return false;
        if (aiFilter === 'false' && tpl.usesPaddyAi) return false;
        if (approvalFilter === 'true' && !tpl.requiresApproval) return false;
        if (approvalFilter === 'false' && tpl.requiresApproval) return false;
        if (complexityFilter && complexityFilter !== 'all' && tpl.complexity !== complexityFilter) return false;
        if (readyOnly && !tpl.readyToUse) return false;
        if (q) {
          const haystack = [
            tpl.name,
            tpl.description,
            tpl.businessProblem || '',
            tpl.libraryCategory,
            tpl.definition.triggerEvent,
            ...(tpl.tags || []),
            ...(tpl.requiredIntegrations || []),
          ]
            .join(' ')
            .toLowerCase();
          if (!haystack.includes(q)) return false;
        }
        return true;
      });

      const popularTemplates = enrichedAll
        .filter((t) => t.usageCount > 0)
        .sort((a, b) => b.usageCount - a.usageCount)
        .slice(0, 6)
        .map((t) => ({ templateId: t.id, name: t.name, count: t.usageCount }));

      const categories = AUTOMATION_LIBRARY_CATEGORIES.map((c) => ({
        ...c,
        count: categoryCounts.get(c.key) || 0,
      })).filter((c) => c.count > 0);

      return res.json({
        templates: filtered,
        categories,
        totalTemplates: enrichedAll.length,
        featuredTemplateIds: enrichedAll.filter((t) => t.featured).map((t) => t.id),
        popularTemplates,
        workspaceTimezone: orgRes.data?.timezone || 'Africa/Lagos',
        integrations: {
          resend: {
            connected: emailReady,
            label: emailProfileRes.data?.sender_email || null,
          },
          whatsapp_business: {
            connected: whatsappConn?.status === 'connected',
            label: whatsappConn?.account_label || null,
          },
          meta_social: {
            connected: socialConn?.status === 'connected',
            label: socialConn?.account_label || null,
          },
        },
        subscription: {
          workflowsAllowed: quota.allowed,
          limit: quota.upgradePrompt?.limit ?? null,
          currentCount: quota.upgradePrompt?.currentUsed ?? null,
          reason: quota.allowed ? null : quota.reason || null,
        },
      });
    } catch (err) {
      next(err);
    }
  });

  // 2. Real Automation Overview Metrics
  app.get('/api/automations/overview', requireAuth, async (req: any, res: Response, next) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const db = getDb(req, serviceDb);
      if (!db) return res.status(503).json({ error: 'Database not configured.' });

      const { orgId, error } = resolveTrustedActiveWorkspaceOrgId(req);
      if (error) return res.status(400).json({ error });
      if (!(await assertOrgAccess(req, res, orgId, ['automation.read', 'automation.write', 'org.manage']))) return;

      const since7d = new Date(Date.now() - 7 * 24 * 3600_000).toISOString();
      const startOfToday = new Date();
      startOfToday.setUTCHours(0, 0, 0, 0);
      const sinceTodayIso = startOfToday.toISOString();

      const [wfRes, execRes, appRes, jobsRes] = await Promise.all([
        db.from('workflows').select('id, name, category, is_active, status, execution_count, definition').eq('organization_id', orgId),
        db
          .from('workflow_execution_logs')
          .select('id, status, dry_run, started_at, duration_ms')
          .eq('organization_id', orgId)
          .gte('started_at', since7d),
        db
          .from('workflow_approvals')
          .select('id', { count: 'exact', head: true })
          .eq('organization_id', orgId)
          .eq('status', 'pending'),
        db
          .from('workflow_jobs')
          .select('id', { count: 'exact', head: true })
          .eq('organization_id', orgId)
          .in('status', ['queued', 'locked']),
      ]);

      const workflows = wfRes.data || [];
      const activeWorkflows = workflows.filter((w: any) => w.is_active).length;
      const pausedWorkflows = workflows.filter((w: any) => w.status === 'paused').length;
      const draftWorkflows = workflows.filter((w: any) => w.status === 'draft').length;
      const liveExecs = (execRes.data || []).filter((e: any) => !e.dry_run);
      const executionsToday = liveExecs.filter((e: any) => String(e.started_at || '') >= sinceTodayIso).length;
      const completed = liveExecs.filter((e: any) => ['succeeded', 'failed', 'dead_lettered'].includes(e.status));
      const succeededCount = liveExecs.filter((e: any) => e.status === 'succeeded').length;
      const failedCount = liveExecs.filter((e: any) => ['failed', 'dead_lettered'].includes(e.status)).length;
      const successRate7d =
        completed.length > 0 ? Math.round((succeededCount / completed.length) * 100) : 100;

      const durations = liveExecs
        .map((e: any) => Number(e.duration_ms))
        .filter((n: number) => Number.isFinite(n) && n >= 0);
      const avgDurationMs =
        durations.length > 0 ? Math.round(durations.reduce((a: number, b: number) => a + b, 0) / durations.length) : null;

      const tplCounts = new Map<string, number>();
      const catStats = new Map<string, { category: string; workflows: number; runs: number }>();
      for (const w of workflows) {
        const cat = String(w.category || 'lead_management');
        const entry = catStats.get(cat) || { category: cat, workflows: 0, runs: 0 };
        entry.workflows += 1;
        entry.runs += Number(w.execution_count || 0);
        catStats.set(cat, entry);

        const tplId = w.definition?.metadata?.sourceTemplateId;
        if (typeof tplId === 'string' && tplId) {
          tplCounts.set(tplId, (tplCounts.get(tplId) || 0) + 1);
        }
      }

      const tplNameMap = new Map(AUTOMATION_TEMPLATES.map((t) => [t.id, t.name]));
      const popularTemplates = Array.from(tplCounts.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 5)
        .map(([templateId, count]) => ({
          templateId,
          name: tplNameMap.get(templateId) || templateId,
          count,
        }));

      return res.json({
        activeWorkflows,
        totalWorkflows: workflows.length,
        pausedWorkflows,
        draftWorkflows,
        executions7d: liveExecs.length,
        executionsToday,
        succeededExecutions7d: succeededCount,
        successRate7d,
        avgDurationMs,
        pendingApprovals: appRes.count || 0,
        failedExecutions: failedCount,
        scheduledJobsPending: jobsRes.count || 0,
        popularTemplates,
        activityByCategory: Array.from(catStats.values()),
      });
    } catch (err) {
      next(err);
    }
  });

  // 3. List Workflows
  app.get('/api/automations/workflows', requireAuth, async (req: any, res: Response, next) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const db = getDb(req, serviceDb);
      if (!db) return res.status(503).json({ error: 'Database not configured.' });

      const { orgId, error } = resolveTrustedActiveWorkspaceOrgId(req);
      if (error) return res.status(400).json({ error });
      if (!(await assertOrgAccess(req, res, orgId, ['automation.read', 'automation.write', 'org.manage']))) return;

      const [wfRes, orgRes, schedRes, appRes] = await Promise.all([
        db.from('workflows').select('*').eq('organization_id', orgId).order('created_at', { ascending: false }),
        db.from('organizations').select('name').eq('id', orgId).maybeSingle(),
        db.from('workflow_schedules').select('*').eq('organization_id', orgId),
        db.from('workflow_approvals').select('workflow_id').eq('organization_id', orgId).eq('status', 'pending'),
      ]);
      if (wfRes.error) return res.status(400).json({ error: wfRes.error.message });

      const schedByWf = new Map<string, any>();
      for (const s of schedRes.data || []) schedByWf.set(s.workflow_id, s);

      const pendingCounts = new Map<string, number>();
      for (const a of appRes.data || []) {
        pendingCounts.set(a.workflow_id, (pendingCounts.get(a.workflow_id) || 0) + 1);
      }

      const orgName = orgRes.data?.name || 'Workspace';
      const workflows = (wfRes.data || []).map((row: any) =>
        mapWorkflowRow(row, orgName, schedByWf.get(row.id), pendingCounts.get(row.id) || 0)
      );
      return res.json({ workflows });
    } catch (err) {
      next(err);
    }
  });

  // 4. Create Workflow + Initial Immutable Version
  app.post('/api/automations/workflows', requireAuth, async (req: any, res: Response, next) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const db = getDb(req, serviceDb);
      if (!db) return res.status(503).json({ error: 'Database not configured.' });

      const { orgId, error } = resolveTrustedActiveWorkspaceOrgId(req);
      if (error) return res.status(400).json({ error });
      if (!(await assertOrgAccess(req, res, orgId, ['automation.write', 'org.manage']))) return;

      const name = String(req.body?.name || '').trim().slice(0, 120);
      const description = String(req.body?.description || '').trim().slice(0, 500);
      const category = ['lead_management', 'marketing', 'client_operations', 'finance'].includes(req.body?.category)
        ? req.body.category
        : 'lead_management';
      const sourceType = ['manual', 'paddy_copilot', 'template'].includes(req.body?.sourceType)
        ? req.body.sourceType
        : 'manual';

      if (!name) return res.status(400).json({ error: 'Workflow name is required.' });

      const rawDef = req.body?.definition && typeof req.body.definition === 'object' ? { ...req.body.definition } : {};
      if (typeof req.body?.sourceTemplateId === 'string' && req.body.sourceTemplateId.trim()) {
        rawDef.metadata = {
          ...(rawDef.metadata && typeof rawDef.metadata === 'object' ? rawDef.metadata : {}),
          sourceTemplateId: req.body.sourceTemplateId.trim(),
        };
      }

      const validation = validateAutomationDefinition(rawDef, { requireSteps: true });
      if (!validation.valid) {
        return res.status(400).json({ error: validation.errors[0], validationErrors: validation.errors });
      }

      const def = validation.normalized;
      const actor = req.user as UserProfile;

      const { data: wf, error: wfErr } = await db
        .from('workflows')
        .insert({
          organization_id: orgId,
          name,
          description,
          category,
          trigger_event: def.triggerEvent,
          definition: def,
          version: 1,
          is_active: false,
          status: 'draft',
          source_type: sourceType,
          created_by: actor.id,
        })
        .select('*')
        .single();
      if (wfErr || !wf) return res.status(400).json({ error: wfErr?.message || 'Unable to create workflow.' });

      const { data: versionRow, error: verErr } = await db
        .from('workflow_versions')
        .insert({
          organization_id: orgId,
          workflow_id: wf.id,
          version_number: 1,
          definition: def,
          trigger_event: def.triggerEvent,
          trigger_config: { triggerFilters: def.triggerFilters || [], scheduleConfig: def.scheduleConfig || null },
          change_summary: 'Initial draft version',
          is_published: false,
          created_by: actor.id,
        })
        .select('*')
        .single();

      if (!verErr && versionRow) {
        await db.from('workflows').update({ active_version_id: versionRow.id }).eq('id', wf.id).eq('organization_id', orgId);
        wf.active_version_id = versionRow.id;
      }

      let scheduleRow: any = null;
      if (def.triggerEvent === 'schedule.recurring' && def.scheduleConfig) {
        const nextRun = computeNextScheduleRunAt(def.scheduleConfig, def.scheduleConfig.timezone || 'Africa/Lagos');
        const { data: sched } = await db
          .from('workflow_schedules')
          .upsert(
            {
              organization_id: orgId,
              workflow_id: wf.id,
              workflow_version_id: versionRow?.id || null,
              schedule_type: def.scheduleConfig.scheduleType,
              schedule_config: def.scheduleConfig,
              timezone: def.scheduleConfig.timezone || 'Africa/Lagos',
              next_run_at: nextRun.toISOString(),
              is_active: false,
            },
            { onConflict: 'workflow_id' }
          )
          .select('*')
          .single();
        scheduleRow = sched;
      }

      await recordAuditLogDb(db, {
        organizationId: orgId,
        actorUserId: actor.id,
        actorName: actor.fullName,
        action: 'WORKFLOW_CREATED',
        entityType: 'workflows',
        entityId: wf.id,
        details: `${name} (${def.triggerEvent})`,
      });

      const { data: orgRow } = await db.from('organizations').select('name').eq('id', orgId).maybeSingle();
      return res.status(201).json({
        workflow: mapWorkflowRow(wf, orgRow?.name || 'Workspace', scheduleRow, 0),
      });
    } catch (err) {
      next(err);
    }
  });

  // 5. Update Workflow (Creates New Immutable Version)
  app.put('/api/automations/workflows/:id', requireAuth, async (req: any, res: Response, next) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const db = getDb(req, serviceDb);
      if (!db) return res.status(503).json({ error: 'Database not configured.' });

      const { orgId, error } = resolveTrustedActiveWorkspaceOrgId(req);
      if (error) return res.status(400).json({ error });
      if (!(await assertOrgAccess(req, res, orgId, ['automation.write', 'org.manage']))) return;

      const wfId = String(req.params.id || '');
      if (!UUID_REGEX.test(wfId)) return res.status(400).json({ error: 'Invalid workflow ID.' });

      const { data: existing } = await db
        .from('workflows')
        .select('*')
        .eq('id', wfId)
        .eq('organization_id', orgId)
        .maybeSingle();
      if (!existing) return res.status(404).json({ error: 'Workflow not found.' });

      const name = String(req.body?.name || existing.name).trim().slice(0, 120);
      const description =
        req.body?.description !== undefined
          ? String(req.body.description).trim().slice(0, 500)
          : existing.description || '';
      const category = ['lead_management', 'marketing', 'client_operations', 'finance'].includes(req.body?.category)
        ? req.body.category
        : existing.category;

      const validation = validateAutomationDefinition(req.body?.definition || existing.definition, {
        requireSteps: true,
      });
      if (!validation.valid) {
        return res.status(400).json({ error: validation.errors[0], validationErrors: validation.errors });
      }
      const def = validation.normalized;
      const nextVersion = Number(existing.version || 1) + 1;
      const actor = req.user as UserProfile;

      const { data: versionRow, error: verErr } = await db
        .from('workflow_versions')
        .insert({
          organization_id: orgId,
          workflow_id: existing.id,
          version_number: nextVersion,
          definition: def,
          trigger_event: def.triggerEvent,
          trigger_config: { triggerFilters: def.triggerFilters || [], scheduleConfig: def.scheduleConfig || null },
          change_summary: String(req.body?.changeSummary || `Updated to v${nextVersion}`).slice(0, 200),
          is_published: Boolean(existing.is_active),
          created_by: actor.id,
        })
        .select('*')
        .single();
      if (verErr || !versionRow) {
        return res.status(400).json({ error: verErr?.message || 'Unable to save workflow version.' });
      }

      const { data: updated, error: updErr } = await db
        .from('workflows')
        .update({
          name,
          description,
          category,
          trigger_event: def.triggerEvent,
          definition: def,
          version: nextVersion,
          active_version_id: versionRow.id,
        })
        .eq('id', existing.id)
        .eq('organization_id', orgId)
        .select('*')
        .single();
      if (updErr || !updated) return res.status(400).json({ error: updErr?.message || 'Unable to update workflow.' });

      let scheduleRow: any = null;
      if (def.triggerEvent === 'schedule.recurring' && def.scheduleConfig) {
        const nextRun = computeNextScheduleRunAt(def.scheduleConfig, def.scheduleConfig.timezone || 'Africa/Lagos');
        const { data: sched } = await db
          .from('workflow_schedules')
          .upsert(
            {
              organization_id: orgId,
              workflow_id: updated.id,
              workflow_version_id: versionRow.id,
              schedule_type: def.scheduleConfig.scheduleType,
              schedule_config: def.scheduleConfig,
              timezone: def.scheduleConfig.timezone || 'Africa/Lagos',
              next_run_at: nextRun.toISOString(),
              is_active: Boolean(updated.is_active),
            },
            { onConflict: 'workflow_id' }
          )
          .select('*')
          .single();
        scheduleRow = sched;
      } else {
        await db.from('workflow_schedules').update({ is_active: false }).eq('workflow_id', updated.id).eq('organization_id', orgId);
      }

      await recordAuditLogDb(db, {
        organizationId: orgId,
        actorUserId: actor.id,
        actorName: actor.fullName,
        action: 'WORKFLOW_UPDATED',
        entityType: 'workflows',
        entityId: updated.id,
        details: `${name} -> v${nextVersion}`,
      });

      const { data: orgRow } = await db.from('organizations').select('name').eq('id', orgId).maybeSingle();
      return res.json({
        workflow: mapWorkflowRow(updated, orgRow?.name || 'Workspace', scheduleRow, 0),
      });
    } catch (err) {
      next(err);
    }
  });

  // 6. Workflow Version History
  app.get('/api/automations/workflows/:id/versions', requireAuth, async (req: any, res: Response, next) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const db = getDb(req, serviceDb);
      if (!db) return res.status(503).json({ error: 'Database not configured.' });

      const { orgId, error } = resolveTrustedActiveWorkspaceOrgId(req);
      if (error) return res.status(400).json({ error });
      if (!(await assertOrgAccess(req, res, orgId, ['automation.read', 'automation.write', 'org.manage']))) return;

      const wfId = String(req.params.id || '');
      if (!UUID_REGEX.test(wfId)) return res.status(400).json({ error: 'Invalid workflow ID.' });

      const { data, error: qErr } = await db
        .from('workflow_versions')
        .select('*')
        .eq('organization_id', orgId)
        .eq('workflow_id', wfId)
        .order('version_number', { ascending: false });
      if (qErr) return res.status(400).json({ error: qErr.message });

      return res.json({ versions: data || [] });
    } catch (err) {
      next(err);
    }
  });

  // 7. Activate Workflow (With Safety Checks, Integration Verification & Paddy Approval Guard)
  app.post('/api/automations/workflows/:id/activate', requireAuth, async (req: any, res: Response, next) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const db = getDb(req, serviceDb);
      if (!db) return res.status(503).json({ error: 'Database not configured.' });

      const { orgId, error } = resolveTrustedActiveWorkspaceOrgId(req);
      if (error) return res.status(400).json({ error });
      if (!(await assertOrgAccess(req, res, orgId, ['automation.write', 'org.manage']))) return;

      const wfId = String(req.params.id || '');
      if (!UUID_REGEX.test(wfId)) return res.status(400).json({ error: 'Invalid workflow ID.' });

      const { data: wf } = await db
        .from('workflows')
        .select('*')
        .eq('id', wfId)
        .eq('organization_id', orgId)
        .maybeSingle();
      if (!wf) return res.status(404).json({ error: 'Workflow not found.' });

      if (!wf.is_active) {
        const gate = await checkMutationAllowedAndQuotaLive(db, orgId, 'workflows', 1);
        if (!gate.allowed) {
          return res.status(gate.statusCode).json({
            error: gate.reason,
            upgradeRequired: true,
            upgradePrompt: gate.upgradePrompt,
          });
        }
      }

      const validation = validateAutomationDefinition(wf.definition, { requireSteps: true });
      if (!validation.valid) {
        return res.status(400).json({
          error: `Workflow failed activation safety check: ${validation.errors[0]}`,
          validationErrors: validation.errors,
        });
      }

      // Check required integrations before activating
      if (validation.requiredIntegrations.includes('resend')) {
        const [{ data: profile }, { data: settings }] = await Promise.all([
          db.from('email_sender_profiles').select('id, sender_email').eq('organization_id', orgId).maybeSingle(),
          db.from('platform_email_settings').select('verified_at').eq('id', true).maybeSingle(),
        ]);
        if (!profile?.sender_email || !settings?.verified_at) {
          return res.status(422).json({
            error: 'Cannot activate: this workflow sends emails, but your organization sender profile or central sending domain is not configured yet.',
          });
        }
      }
      if (validation.requiredIntegrations.includes('whatsapp_business')) {
        const { data: waConn } = await db
          .from('integration_connections')
          .select('status')
          .eq('organization_id', orgId)
          .eq('provider_key', 'whatsapp_business')
          .maybeSingle();
        if (waConn?.status !== 'connected') {
          return res.status(422).json({
            error: 'Cannot activate: this workflow sends WhatsApp messages, but WhatsApp Business is not connected in Integrations.',
          });
        }
      }

      const actor = req.user as UserProfile;
      // Paddy-generated drafts require human review/approval before activation
      if (wf.source_type === 'paddy_copilot') {
        let activeVer: any = null;
        if (wf.active_version_id) {
          const { data: v } = await db
            .from('workflow_versions')
            .select('*')
            .eq('id', wf.active_version_id)
            .eq('organization_id', orgId)
            .maybeSingle();
          activeVer = v;
        }
        const alreadyApproved = Boolean(activeVer?.approved_by);
        if (!alreadyApproved) {
          const perms = await getUserPermissionsForOrgDb(
            db,
            actor,
            orgId,
            Boolean(req.isPlatformAdmin)
          );
          const canApprove =
            perms.includes('*') ||
            perms.includes('automation.approve') ||
            perms.includes('approvals.review') ||
            perms.includes('org.manage');

          if (!canApprove || !req.body?.confirmReview) {
            const { data: existingPending } = await db
              .from('workflow_approvals')
              .select('id')
              .eq('organization_id', orgId)
              .eq('workflow_id', wf.id)
              .eq('approval_type', 'workflow_activation')
              .eq('status', 'pending')
              .maybeSingle();

            if (!existingPending) {
              await db.from('workflow_approvals').insert({
                organization_id: orgId,
                workflow_id: wf.id,
                approval_type: 'workflow_activation',
                title: `Approve Paddy draft workflow: ${wf.name}`,
                summary: wf.description || validation.normalized.actionSummary || 'Review AI-generated workflow before live activation.',
                proposed_payload: {
                  versionId: wf.active_version_id,
                  definition: validation.normalized,
                },
                status: 'pending',
                requested_by: actor.id,
              });
            }
            await db
              .from('workflows')
              .update({ status: 'pending_approval', is_active: false })
              .eq('id', wf.id)
              .eq('organization_id', orgId);

            return res.status(202).json({
              pendingApproval: true,
              message: 'Paddy AI draft submitted for human approval before live activation.',
            });
          }

          if (wf.active_version_id) {
            await db
              .from('workflow_versions')
              .update({
                approved_by: actor.id,
                approved_at: new Date().toISOString(),
                is_published: true,
              })
              .eq('id', wf.active_version_id)
              .eq('organization_id', orgId);
          }
        }
      }

      const { data: updated, error: updErr } = await db
        .from('workflows')
        .update({ is_active: true, status: 'active' })
        .eq('id', wf.id)
        .eq('organization_id', orgId)
        .select('*')
        .single();
      if (updErr || !updated) return res.status(400).json({ error: updErr?.message || 'Unable to activate workflow.' });

      if (wf.trigger_event === 'schedule.recurring') {
        await db
          .from('workflow_schedules')
          .update({ is_active: true })
          .eq('workflow_id', wf.id)
          .eq('organization_id', orgId);
      }

      await recordAuditLogDb(db, {
        organizationId: orgId,
        actorUserId: actor.id,
        actorName: actor.fullName,
        action: 'WORKFLOW_ACTIVATED',
        entityType: 'workflows',
        entityId: wf.id,
        details: `${wf.name} v${wf.version} activated`,
      });

      const { data: orgRow } = await db.from('organizations').select('name').eq('id', orgId).maybeSingle();
      return res.json({
        workflow: mapWorkflowRow(updated, orgRow?.name || 'Workspace'),
      });
    } catch (err) {
      next(err);
    }
  });

  // 8. Pause Workflow
  app.post('/api/automations/workflows/:id/pause', requireAuth, async (req: any, res: Response, next) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const db = getDb(req, serviceDb);
      if (!db) return res.status(503).json({ error: 'Database not configured.' });

      const { orgId, error } = resolveTrustedActiveWorkspaceOrgId(req);
      if (error) return res.status(400).json({ error });
      if (!(await assertOrgAccess(req, res, orgId, ['automation.write', 'org.manage']))) return;

      const wfId = String(req.params.id || '');
      if (!UUID_REGEX.test(wfId)) return res.status(400).json({ error: 'Invalid workflow ID.' });

      const { data: updated, error: updErr } = await db
        .from('workflows')
        .update({ is_active: false, status: 'paused' })
        .eq('id', wfId)
        .eq('organization_id', orgId)
        .select('*')
        .maybeSingle();
      if (updErr || !updated) return res.status(404).json({ error: 'Workflow not found.' });

      await db
        .from('workflow_schedules')
        .update({ is_active: false })
        .eq('workflow_id', wfId)
        .eq('organization_id', orgId);

      const actor = req.user as UserProfile;
      await recordAuditLogDb(db, {
        organizationId: orgId,
        actorUserId: actor.id,
        actorName: actor.fullName,
        action: 'WORKFLOW_PAUSED',
        entityType: 'workflows',
        entityId: wfId,
        details: `${updated.name} paused`,
      });

      const { data: orgRow } = await db.from('organizations').select('name').eq('id', orgId).maybeSingle();
      return res.json({ workflow: mapWorkflowRow(updated, orgRow?.name || 'Workspace') });
    } catch (err) {
      next(err);
    }
  });

  // 9. Duplicate Workflow
  app.post('/api/automations/workflows/:id/duplicate', requireAuth, async (req: any, res: Response, next) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const db = getDb(req, serviceDb);
      if (!db) return res.status(503).json({ error: 'Database not configured.' });

      const { orgId, error } = resolveTrustedActiveWorkspaceOrgId(req);
      if (error) return res.status(400).json({ error });
      if (!(await assertOrgAccess(req, res, orgId, ['automation.write', 'org.manage']))) return;

      const wfId = String(req.params.id || '');
      if (!UUID_REGEX.test(wfId)) return res.status(400).json({ error: 'Invalid workflow ID.' });

      const { data: source } = await db
        .from('workflows')
        .select('*')
        .eq('id', wfId)
        .eq('organization_id', orgId)
        .maybeSingle();
      if (!source) return res.status(404).json({ error: 'Workflow not found.' });

      const actor = req.user as UserProfile;
      const { data: copy, error: copyErr } = await db
        .from('workflows')
        .insert({
          organization_id: orgId,
          name: `${source.name} (Copy)`.slice(0, 120),
          description: source.description || '',
          category: source.category,
          trigger_event: source.trigger_event,
          definition: source.definition,
          version: 1,
          is_active: false,
          status: 'draft',
          source_type: source.source_type || 'manual',
          created_by: actor.id,
        })
        .select('*')
        .single();
      if (copyErr || !copy) return res.status(400).json({ error: copyErr?.message || 'Unable to duplicate workflow.' });

      const { data: ver } = await db
        .from('workflow_versions')
        .insert({
          organization_id: orgId,
          workflow_id: copy.id,
          version_number: 1,
          definition: copy.definition,
          trigger_event: copy.trigger_event,
          change_summary: `Cloned from ${source.name}`,
          is_published: false,
          created_by: actor.id,
        })
        .select('id')
        .single();
      if (ver?.id) {
        await db.from('workflows').update({ active_version_id: ver.id }).eq('id', copy.id);
        copy.active_version_id = ver.id;
      }

      const { data: orgRow } = await db.from('organizations').select('name').eq('id', orgId).maybeSingle();
      return res.status(201).json({ workflow: mapWorkflowRow(copy, orgRow?.name || 'Workspace') });
    } catch (err) {
      next(err);
    }
  });

  // 10. Delete / Archive Workflow
  app.delete('/api/automations/workflows/:id', requireAuth, async (req: any, res: Response, next) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const db = getDb(req, serviceDb);
      if (!db) return res.status(503).json({ error: 'Database not configured.' });

      const { orgId, error } = resolveTrustedActiveWorkspaceOrgId(req);
      if (error) return res.status(400).json({ error });
      if (!(await assertOrgAccess(req, res, orgId, ['automation.write', 'org.manage']))) return;

      const wfId = String(req.params.id || '');
      if (!UUID_REGEX.test(wfId)) return res.status(400).json({ error: 'Invalid workflow ID.' });

      const { data: wf } = await db
        .from('workflows')
        .select('id, name, execution_count')
        .eq('id', wfId)
        .eq('organization_id', orgId)
        .maybeSingle();
      if (!wf) return res.status(404).json({ error: 'Workflow not found.' });

      await db.from('workflow_schedules').update({ is_active: false }).eq('workflow_id', wfId);

      if (Number(wf.execution_count || 0) > 0) {
        await db
          .from('workflows')
          .update({ is_active: false, status: 'archived' })
          .eq('id', wfId)
          .eq('organization_id', orgId);
      } else {
        await db.from('workflows').delete().eq('id', wfId).eq('organization_id', orgId);
      }

      const actor = req.user as UserProfile;
      await recordAuditLogDb(db, {
        organizationId: orgId,
        actorUserId: actor.id,
        actorName: actor.fullName,
        action: Number(wf.execution_count || 0) > 0 ? 'WORKFLOW_ARCHIVED' : 'WORKFLOW_DELETED',
        entityType: 'workflows',
        entityId: wfId,
        details: wf.name,
      });

      return res.json({ ok: true, archived: Number(wf.execution_count || 0) > 0 });
    } catch (err) {
      next(err);
    }
  });

  // 11. Dry-Run Test & Manual Trigger Run
  const handleRunWorkflow = async (req: any, res: Response, next: NextFunction, dryRun: boolean) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const db = getDb(req, serviceDb);
      if (!db) return res.status(503).json({ error: 'Database not configured.' });

      const { orgId, error } = resolveTrustedActiveWorkspaceOrgId(req);
      if (error) return res.status(400).json({ error });
      if (!(await assertOrgAccess(req, res, orgId, ['automation.write', 'org.manage']))) return;

      const wfId = String(req.params.id || '');
      if (!UUID_REGEX.test(wfId)) return res.status(400).json({ error: 'Invalid workflow ID.' });

      const suppliedPayload =
        req.body?.triggerPayload && typeof req.body.triggerPayload === 'object'
          ? { ...req.body.triggerPayload }
          : {};

      // Enrich with sample org CRM contact/opportunity when testing if none provided
      if (dryRun && Object.keys(suppliedPayload).length === 0) {
        const { data: opp } = await db
          .from('opportunities')
          .select('id, title, stage_name, lead_source, estimated_value_minor, contact_id, contacts(first_name, last_name, email, phone)')
          .eq('organization_id', orgId)
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle();

        if (opp) {
          const contact: any = Array.isArray(opp.contacts) ? opp.contacts[0] : opp.contacts;
          Object.assign(suppliedPayload, {
            opportunityId: opp.id,
            contactId: opp.contact_id,
            title: opp.title,
            stageName: opp.stage_name,
            previousStage: 'New Lead',
            leadSource: opp.lead_source || 'Website',
            estimatedValueNaira: Math.round(Number(opp.estimated_value_minor || 0) / 100),
            firstName: contact?.first_name || 'Sample',
            lastName: contact?.last_name || 'Lead',
            contactName: contact ? `${contact.first_name || ''} ${contact.last_name || ''}`.trim() : 'Sample Lead',
            email: contact?.email || 'sample@example.test',
            phone: contact?.phone || '+2348000000000',
            interestedProduct: opp.title,
          });
        } else {
          Object.assign(suppliedPayload, {
            firstName: 'Ada',
            lastName: 'Okafor',
            contactName: 'Ada Okafor',
            email: 'ada.okafor@example.test',
            phone: '+2348012345678',
            leadSource: 'Website',
            interestedProduct: 'Growth Retainer',
            estimatedValueNaira: 350000,
            stageName: 'New Lead',
            previousStage: 'New Lead',
          });
        }
      }

      const { executionId } = await startManualOrDryRunExecution({
        db,
        orgId,
        workflowId: wfId,
        triggerPayload: suppliedPayload,
        dryRun,
        actor: req.user as UserProfile,
        textClient,
        fetchImpl,
      });

      const [{ data: execRow }, { data: steps }] = await Promise.all([
        db.from('workflow_execution_logs').select('*').eq('id', executionId).maybeSingle(),
        db
          .from('workflow_execution_steps')
          .select('*')
          .eq('execution_id', executionId)
          .order('sequence_index', { ascending: true }),
      ]);

      return res.json({
        execution: execRow ? mapExecutionRow(execRow, undefined, steps || []) : null,
      });
    } catch (err) {
      next(err);
    }
  };

  app.post('/api/automations/workflows/:id/test', requireAuth, (req, res, next) =>
    handleRunWorkflow(req, res, next, true)
  );
  app.post('/api/automations/workflows/:id/run', requireAuth, (req, res, next) =>
    handleRunWorkflow(req, res, next, false)
  );

  // 12. Execution History & Trace
  app.get('/api/automations/executions', requireAuth, async (req: any, res: Response, next) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const db = getDb(req, serviceDb);
      if (!db) return res.status(503).json({ error: 'Database not configured.' });

      const { orgId, error } = resolveTrustedActiveWorkspaceOrgId(req);
      if (error) return res.status(400).json({ error });
      if (!(await assertOrgAccess(req, res, orgId, ['automation.read', 'automation.write', 'org.manage']))) return;

      let query = db
        .from('workflow_execution_logs')
        .select('*')
        .eq('organization_id', orgId)
        .order('started_at', { ascending: false })
        .limit(60);

      if (typeof req.query.workflowId === 'string' && UUID_REGEX.test(req.query.workflowId)) {
        query = query.eq('workflow_id', req.query.workflowId);
      }
      if (typeof req.query.status === 'string' && req.query.status && req.query.status !== 'all') {
        query = query.eq('status', req.query.status);
      }

      const [execRes, wfRes] = await Promise.all([
        query,
        db.from('workflows').select('id, name').eq('organization_id', orgId),
      ]);
      if (execRes.error) return res.status(400).json({ error: execRes.error.message });

      const wfNames = new Map<string, string>();
      for (const w of wfRes.data || []) wfNames.set(w.id, w.name);

      const executions = (execRes.data || []).map((row: any) =>
        mapExecutionRow(row, wfNames.get(row.workflow_id) || 'Workflow')
      );
      return res.json({ executions });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/automations/executions/:id', requireAuth, async (req: any, res: Response, next) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const db = getDb(req, serviceDb);
      if (!db) return res.status(503).json({ error: 'Database not configured.' });

      const { orgId, error } = resolveTrustedActiveWorkspaceOrgId(req);
      if (error) return res.status(400).json({ error });
      if (!(await assertOrgAccess(req, res, orgId, ['automation.read', 'automation.write', 'org.manage']))) return;

      const execId = String(req.params.id || '');
      if (!UUID_REGEX.test(execId)) return res.status(400).json({ error: 'Invalid execution ID.' });

      const [{ data: execRow }, { data: steps }, { data: actionLogs }] = await Promise.all([
        db
          .from('workflow_execution_logs')
          .select('*')
          .eq('id', execId)
          .eq('organization_id', orgId)
          .maybeSingle(),
        db
          .from('workflow_execution_steps')
          .select('*')
          .eq('execution_id', execId)
          .eq('organization_id', orgId)
          .order('sequence_index', { ascending: true }),
        db
          .from('workflow_action_logs')
          .select('*')
          .eq('execution_id', execId)
          .eq('organization_id', orgId)
          .order('created_at', { ascending: true }),
      ]);
      if (!execRow) return res.status(404).json({ error: 'Execution record not found.' });

      const { data: wf } = await db
        .from('workflows')
        .select('name')
        .eq('id', execRow.workflow_id)
        .eq('organization_id', orgId)
        .maybeSingle();

      return res.json({
        execution: mapExecutionRow(execRow, wf?.name || 'Workflow', steps || []),
        actionLogs: actionLogs || [],
      });
    } catch (err) {
      next(err);
    }
  });

  // 13. Retry & Cancel Executions
  app.post('/api/automations/executions/:id/retry', requireAuth, async (req: any, res: Response, next) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const db = getDb(req, serviceDb);
      if (!db) return res.status(503).json({ error: 'Database not configured.' });

      const { orgId, error } = resolveTrustedActiveWorkspaceOrgId(req);
      if (error) return res.status(400).json({ error });
      if (!(await assertOrgAccess(req, res, orgId, ['automation.write', 'org.manage']))) return;

      const execId = String(req.params.id || '');
      if (!UUID_REGEX.test(execId)) return res.status(400).json({ error: 'Invalid execution ID.' });

      const { data: execRow } = await db
        .from('workflow_execution_logs')
        .select('*')
        .eq('id', execId)
        .eq('organization_id', orgId)
        .maybeSingle();
      if (!execRow) return res.status(404).json({ error: 'Execution record not found.' });

      if (!['failed', 'dead_lettered'].includes(execRow.status)) {
        return res.status(409).json({ error: `Execution in status "${execRow.status}" cannot be retried.` });
      }

      const actor = req.user as UserProfile;
      await db
        .from('workflow_execution_logs')
        .update({ status: 'queued', error_message: null, finished_at: null })
        .eq('id', execId)
        .eq('organization_id', orgId);

      await db
        .from('workflow_dead_letters')
        .update({
          status: 'retried',
          retried_by: actor.id,
          retried_at: new Date().toISOString(),
        })
        .eq('execution_id', execId)
        .eq('organization_id', orgId)
        .eq('status', 'open');

      const outcome = await runExecutionCycle({
        db,
        executionId: execId,
        orgId,
        textClient,
        fetchImpl,
      });

      await recordAuditLogDb(db, {
        organizationId: orgId,
        actorUserId: actor.id,
        actorName: actor.fullName,
        action: 'WORKFLOW_EXECUTION_RETRIED',
        entityType: 'workflow_execution_logs',
        entityId: execId,
        details: `Manual retry outcome: ${outcome.status}`,
      });

      const [{ data: updated }, { data: steps }] = await Promise.all([
        db.from('workflow_execution_logs').select('*').eq('id', execId).eq('organization_id', orgId).maybeSingle(),
        db
          .from('workflow_execution_steps')
          .select('*')
          .eq('execution_id', execId)
          .eq('organization_id', orgId)
          .order('sequence_index', { ascending: true }),
      ]);

      return res.json({
        execution: updated ? mapExecutionRow(updated, undefined, steps || []) : null,
      });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/automations/executions/:id/cancel', requireAuth, async (req: any, res: Response, next) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const db = getDb(req, serviceDb);
      if (!db) return res.status(503).json({ error: 'Database not configured.' });

      const { orgId, error } = resolveTrustedActiveWorkspaceOrgId(req);
      if (error) return res.status(400).json({ error });
      if (!(await assertOrgAccess(req, res, orgId, ['automation.write', 'org.manage']))) return;

      const execId = String(req.params.id || '');
      if (!UUID_REGEX.test(execId)) return res.status(400).json({ error: 'Invalid execution ID.' });

      const nowIso = new Date().toISOString();
      const { data: updated, error: updErr } = await db
        .from('workflow_execution_logs')
        .update({
          status: 'cancelled',
          paused_reason: `Cancelled by ${req.user?.fullName || 'Workspace user'}`,
          finished_at: nowIso,
        })
        .eq('id', execId)
        .eq('organization_id', orgId)
        .in('status', ['queued', 'waiting_delay', 'waiting_approval'])
        .select('*')
        .maybeSingle();

      if (updErr || !updated) {
        return res.status(409).json({ error: 'Execution cannot be cancelled in its current state.' });
      }

      await db
        .from('workflow_jobs')
        .update({ status: 'cancelled' })
        .eq('execution_id', execId)
        .eq('organization_id', orgId)
        .eq('status', 'queued');

      await db
        .from('workflow_approvals')
        .update({ status: 'expired', reviewed_at: nowIso })
        .eq('execution_id', execId)
        .eq('organization_id', orgId)
        .eq('status', 'pending');

      return res.json({ execution: mapExecutionRow(updated) });
    } catch (err) {
      next(err);
    }
  });

  // 14. Approvals Queue & Review
  app.get('/api/automations/approvals', requireAuth, async (req: any, res: Response, next) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const db = getDb(req, serviceDb);
      if (!db) return res.status(503).json({ error: 'Database not configured.' });

      const { orgId, error } = resolveTrustedActiveWorkspaceOrgId(req);
      if (error) return res.status(400).json({ error });
      if (!(await assertOrgAccess(req, res, orgId, ['automation.read', 'automation.write', 'approvals.review', 'org.manage']))) return;

      let query = db
        .from('workflow_approvals')
        .select('*')
        .eq('organization_id', orgId)
        .order('created_at', { ascending: false })
        .limit(50);

      if (typeof req.query.status === 'string' && req.query.status && req.query.status !== 'all') {
        query = query.eq('status', req.query.status);
      }

      const [appRes, wfRes] = await Promise.all([
        query,
        db.from('workflows').select('id, name').eq('organization_id', orgId),
      ]);
      if (appRes.error) return res.status(400).json({ error: appRes.error.message });

      const wfNames = new Map<string, string>();
      for (const w of wfRes.data || []) wfNames.set(w.id, w.name);

      return res.json({
        approvals: (appRes.data || []).map((r: any) =>
          mapApprovalRow(r, wfNames.get(r.workflow_id) || 'Workflow')
        ),
      });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/automations/approvals/:id/review', requireAuth, async (req: any, res: Response, next) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const db = getDb(req, serviceDb);
      if (!db) return res.status(503).json({ error: 'Database not configured.' });

      const { orgId, error } = resolveTrustedActiveWorkspaceOrgId(req);
      if (error) return res.status(400).json({ error });
      if (!(await assertOrgAccess(req, res, orgId, ['approvals.review', 'automation.approve', 'org.manage']))) return;

      const approvalId = String(req.params.id || '');
      if (!UUID_REGEX.test(approvalId)) return res.status(400).json({ error: 'Invalid approval ID.' });

      const decision = req.body?.decision === 'approved' ? 'approved' : req.body?.decision === 'rejected' ? 'rejected' : null;
      if (!decision) return res.status(400).json({ error: 'Decision must be "approved" or "rejected".' });

      const result = await reviewWorkflowApproval({
        db,
        orgId,
        approvalId,
        decision,
        notes: req.body?.notes,
        actor: req.user as UserProfile,
        textClient,
        fetchImpl,
      });

      return res.json({
        approval: mapApprovalRow(result.approval),
        resumedExecutionStatus: result.resumedExecutionStatus,
      });
    } catch (err) {
      next(err);
    }
  });

  // 15. Paddy AI Copilot, Workspace Recommendations & Execution Troubleshooting
  app.post('/api/automations/paddy/draft', requireAuth, async (req: any, res: Response, next) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const db = getDb(req, serviceDb);
      if (!db) return res.status(503).json({ error: 'Database not configured.' });

      const { orgId, error } = resolveTrustedActiveWorkspaceOrgId(req);
      if (error) return res.status(400).json({ error });
      if (!(await assertOrgAccess(req, res, orgId, 'automation.write'))) return;
      if (!(await assertOrgAccess(req, res, orgId, 'ai.use'))) return;

      const draft = await draftWorkflowWithPaddy({
        db,
        orgId,
        user: req.user as UserProfile,
        instruction: String(req.body?.instruction || ''),
        answers: req.body?.answers && typeof req.body.answers === 'object' ? req.body.answers : undefined,
        textClient,
      });

      return res.json({ draft });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/automations/paddy/recommendations', requireAuth, async (req: any, res: Response, next) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const db = getDb(req, serviceDb);
      if (!db) return res.status(503).json({ error: 'Database not configured.' });

      const { orgId, error } = resolveTrustedActiveWorkspaceOrgId(req);
      if (error) return res.status(400).json({ error });
      if (!(await assertOrgAccess(req, res, orgId, ['automation.read', 'automation.write']))) return;
      if (!(await assertOrgAccess(req, res, orgId, 'ai.use'))) return;

      const recommendations = await suggestAutomationsForOrg({ db, orgId, textClient });
      return res.json({ recommendations });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/automations/executions/:id/paddy-explain', requireAuth, async (req: any, res: Response, next) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const db = getDb(req, serviceDb);
      if (!db) return res.status(503).json({ error: 'Database not configured.' });

      const { orgId, error } = resolveTrustedActiveWorkspaceOrgId(req);
      if (error) return res.status(400).json({ error });
      if (!(await assertOrgAccess(req, res, orgId, ['automation.read', 'automation.write']))) return;
      if (!(await assertOrgAccess(req, res, orgId, 'ai.use'))) return;

      const execId = String(req.params.id || '');
      if (!UUID_REGEX.test(execId)) return res.status(400).json({ error: 'Invalid execution ID.' });

      const [{ data: execRow }, { data: steps }, { data: actionLogs }] = await Promise.all([
        db
          .from('workflow_execution_logs')
          .select('*')
          .eq('id', execId)
          .eq('organization_id', orgId)
          .maybeSingle(),
        db
          .from('workflow_execution_steps')
          .select('*')
          .eq('execution_id', execId)
          .eq('organization_id', orgId)
          .order('sequence_index', { ascending: true }),
        db
          .from('workflow_action_logs')
          .select('*')
          .eq('execution_id', execId)
          .eq('organization_id', orgId),
      ]);
      if (!execRow) return res.status(404).json({ error: 'Execution record not found.' });

      const { data: wf } = await db
        .from('workflows')
        .select('name')
        .eq('id', execRow.workflow_id)
        .eq('organization_id', orgId)
        .maybeSingle();

      const explanation = await explainAutomationExecutionWithPaddy({
        db,
        orgId,
        execution: execRow,
        steps: steps || [],
        actionLogs: actionLogs || [],
        workflowName: wf?.name || 'Workflow',
        textClient,
      });

      return res.json({ explanation });
    } catch (err) {
      next(err);
    }
  });

  // 16. Background Job & Schedule Worker Processors
  app.post('/api/automations/worker/process', requireAuth, async (req: any, res: Response, next) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const db = getDb(req, serviceDb);
      if (!db) return res.status(503).json({ error: 'Database not configured.' });

      const { orgId, error } = resolveTrustedActiveWorkspaceOrgId(req);
      if (error) return res.status(400).json({ error });
      if (!(await assertOrgAccess(req, res, orgId, ['automation.write', 'org.manage']))) return;

      const summary = await processDueWorkflowJobs({ db, orgId, limit: 25, textClient, fetchImpl });
      return res.json(summary);
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/internal/automations/worker/run', async (req: any, res: Response, next) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const expected =
        normalizeEnvValue(process.env.AUTOMATION_SCHEDULER_CRON_SECRET) ||
        normalizeEnvValue(process.env.CONTENT_SCHEDULER_CRON_SECRET) ||
        normalizeEnvValue(process.env.PAYSTACK_RENEWAL_CRON_SECRET);
      const supplied = normalizeEnvValue(req.headers?.['x-automation-cron-secret']);
      if (!expected || !supplied || supplied !== expected) {
        return res.status(401).json({ error: 'Unauthorized automation worker trigger.' });
      }
      if (!serviceDb) return res.status(503).json({ error: 'Service database client not configured.' });

      const summary = await processDueWorkflowJobs({ db: serviceDb, limit: 50, textClient, fetchImpl });
      return res.json(summary);
    } catch (err) {
      next(err);
    }
  });
}
