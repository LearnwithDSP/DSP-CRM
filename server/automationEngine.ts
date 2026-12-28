import crypto from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { AutomationDefinition, AutomationStep, UserProfile } from '../src/types/dspSmart.ts';
import {
  evaluateConditionRules,
  interpolateTemplate,
  validateAutomationDefinition,
  computeNextScheduleRunAt,
} from './automationCatalog.ts';
import { executeAutomationAction } from './automationActions.ts';
import {
  runPaddyDecisionStep,
  runPaddyGenerateStep,
} from './automationPaddy.ts';
import type { OpenAiTextClient } from './paddyArchitect.ts';
import { recordAuditLogDb } from './supabaseRepo.ts';

const MAX_EVENT_DEPTH = 3;
const RETRY_BACKOFF_SECONDS = [30, 120, 600];

export interface EmitWorkflowEventParams {
  db: SupabaseClient;
  orgId: string;
  eventType: string;
  entityType: string;
  entityId: string;
  payload: Record<string, any>;
  idempotencyKey?: string;
  depth?: number;
  rootEventId?: string | null;
  originWorkflowId?: string | null;
  runImmediately?: boolean;
  textClient?: OpenAiTextClient;
  fetchImpl?: typeof fetch;
}

function computeDelayMs(durationValue: number, durationUnit: 'minutes' | 'hours' | 'days'): number {
  const val = Math.max(1, Number(durationValue || 1));
  if (durationUnit === 'minutes') return val * 60_000;
  if (durationUnit === 'days') return val * 24 * 3600_000;
  return val * 3600_000;
}

async function notifyWorkspaceAdminsOnFailure(
  db: SupabaseClient,
  orgId: string,
  workflowId: string,
  workflowName: string,
  executionId: string,
  errorMessage: string
) {
  try {
    const { data: orgRow } = await db
      .from('organizations')
      .select('owner_user_id')
      .eq('id', orgId)
      .maybeSingle();
    if (!orgRow?.owner_user_id) return;
    await db.from('in_app_notifications').insert({
      organization_id: orgId,
      recipient_user_id: orgRow.owner_user_id,
      notification_type: 'automation_failure',
      title: `Workflow failed: ${workflowName}`,
      body: errorMessage.slice(0, 400),
      entity_type: 'workflow_execution_logs',
      entity_id: executionId,
    });
  } catch {
    // Non-fatal
  }
}

async function buildAutomationWorkspaceContext(db: SupabaseClient, orgId: string): Promise<Record<string, any>> {
  const rows = async (table: string, columns: string, limit = 12): Promise<any[]> => {
    try {
      const { data, error } = await db.from(table).select(columns).eq('organization_id', orgId).order('created_at', { ascending: false }).limit(limit);
      return error || !Array.isArray(data) ? [] : data;
    } catch { return []; }
  };
  const count = async (table: string): Promise<number> => {
    try { const result = await db.from(table).select('id', { count: 'exact', head: true }).eq('organization_id', orgId); return Number(result.count || 0); }
    catch { return 0; }
  };
  const countWhere = async (table: string, field: string, value: string): Promise<number> => {
    try { const result = await db.from(table).select('id', { count: 'exact', head: true }).eq('organization_id', orgId).eq(field, value); return Number(result.count || 0); }
    catch { return 0; }
  };
  const overdueTaskCountQuery = async (): Promise<number> => {
    try { const result = await db.from('tasks_and_approvals').select('id', { count: 'exact', head: true }).eq('organization_id', orgId).eq('status', 'pending').lt('due_at', new Date().toISOString()); return Number(result.count || 0); }
    catch { return 0; }
  };
  const [org, projects, contacts, opportunities, staff, tasks, deliverables, objectives, invoices, contactCount, opportunityCount, staffCount, projectCount, taskCount, invoiceCount, activeStaffCount, invitedStaffCount, pendingTaskCount, exactOverdueTaskCount] = await Promise.all([
    Promise.resolve(db.from('organizations').select('id,name,industry,timezone,currency').eq('id', orgId).maybeSingle()).then((r: any) => r.error ? null : r.data).catch(() => null),
    rows('dsp_projects', 'id,name,project_type,status,project_manager_id,budget_minor,expenditure_minor,target_end_date'),
    rows('contacts', 'id,first_name,last_name,company,lead_source,source,tags,assigned_owner_id'),
    rows('opportunities', 'id,title,stage,stage_name,estimated_value_minor,currency,lead_source,assigned_to,next_action,next_action_due,qualification_status'),
    rows('staff_profiles', 'id,first_name,last_name,department,job_title,employment_status,manager_staff_id,last_active_at'),
    rows('tasks_and_approvals', 'id,title,category,assigned_to,assigned_staff_id,due_at,priority,status,review_status,project_id,module_key'),
    rows('daily_deliverables', 'id,title,assigned_staff_id,due_date,priority,execution_status,review_status,completion_ratio,project_id,module_key'),
    rows('okr_objectives', 'id,title,status,starts_on,due_on,timeframe_label'),
    rows('invoices', 'id,invoice_number,status,currency,total_minor,amount_paid_minor,due_at,project_id'),
    count('contacts'), count('opportunities'), count('staff_profiles'), count('dsp_projects'), count('tasks_and_approvals'), count('invoices'),
    countWhere('staff_profiles', 'employment_status', 'active'),
    countWhere('staff_profiles', 'employment_status', 'invited'),
    countWhere('tasks_and_approvals', 'status', 'pending'),
    overdueTaskCountQuery(),
  ]);
  const activeOpportunities = opportunities.filter((row) => !['won','lost'].includes(String(row.stage_name || row.stage || '').toLowerCase()));
  const openTasks = tasks.filter((row) => !['completed','approved','rejected','cancelled'].includes(String(row.status || '').toLowerCase()));
  const overdueTasks = openTasks.filter((row) => row.due_at && Date.parse(row.due_at) < Date.now());
  const pendingApprovals = tasks.filter((row) => String(row.status || '').toLowerCase() === 'pending' || String(row.review_status || '').toLowerCase() === 'pending_review');
  const unpaid = invoices.filter((row) => !['paid','void','cancelled'].includes(String(row.status || '').toLowerCase()));
  const overdueInvoices = unpaid.filter((row) => row.due_at && Date.parse(row.due_at) < Date.now());
  const cleanStaff = staff.map((row) => ({ id: row.id, name: [row.first_name,row.last_name].filter(Boolean).join(' '), department: row.department || '', jobTitle: row.job_title || '', status: row.employment_status || 'active', managerStaffId: row.manager_staff_id || null, lastActiveAt: row.last_active_at || null }));
  const overdueAmountMinor = unpaid.reduce((sum, row) => sum + Math.max(0, Number(row.total_minor || 0) - Number(row.amount_paid_minor || 0)), 0);
  return {
    generatedAt: new Date().toISOString(), organizationId: orgId,
    business: { name: org?.name || 'Workspace', industry: org?.industry || '', timezone: org?.timezone || 'Africa/Lagos', currency: org?.currency || 'NGN', projectCount, recentActiveProjectCount: projects.filter((row) => !['archived','completed','cancelled'].includes(String(row.status || '').toLowerCase())).length, projects },
    crm: { contactCount, contacts, opportunityCount, recentOpenOpportunityCount: activeOpportunities.length, recentPipelineValueMinor: activeOpportunities.reduce((sum, row) => sum + Number(row.estimated_value_minor || 0), 0), opportunities },
    staff: { totalCount: staffCount, activeCount: activeStaffCount, invitedCount: invitedStaffCount, members: cleanStaff },
    operations: { taskCount, openTaskCount: pendingTaskCount, pendingTaskCount, pendingApprovalCount: pendingTaskCount, overdueTaskCount: exactOverdueTaskCount, tasks, deliverables, objectives },
    finance: { invoiceCount, recentOutstandingInvoiceCount: unpaid.length, recentOverdueInvoiceCount: overdueInvoices.length, recentOutstandingAmountMinor: overdueAmountMinor, invoices },
    dataSources: ['organizations','dsp_projects','contacts','opportunities','staff_profiles','tasks_and_approvals','daily_deliverables','okr_objectives','invoices'],
  };
}

export async function emitWorkflowEvent(params: EmitWorkflowEventParams): Promise<{
  eventId: string | null;
  executionsCreated: string[];
  deduplicated?: boolean;
}> {
  const {
    db,
    orgId,
    eventType,
    entityType,
    entityId,
    payload,
    depth = 0,
    rootEventId = null,
    originWorkflowId = null,
    runImmediately = true,
    textClient,
    fetchImpl,
  } = params;

  if (depth > MAX_EVENT_DEPTH) {
    return { eventId: null, executionsCreated: [] };
  }

  const idempotencyKey =
    params.idempotencyKey ||
    `${eventType}:${entityType}:${entityId}:${crypto.createHash('sha256').update(JSON.stringify(payload || {})).digest('hex').slice(0, 16)}`;

  // 1. Insert canonical event outbox entry (deduplicated per org + idempotencyKey)
  const { data: existingEvent } = await db
    .from('workflow_events')
    .select('id, status')
    .eq('organization_id', orgId)
    .eq('idempotency_key', idempotencyKey)
    .maybeSingle();
  if (existingEvent?.id) {
    return { eventId: existingEvent.id, executionsCreated: [], deduplicated: true };
  }

  const { data: orgMeta } = await db
    .from('organizations')
    .select('id, name, timezone, currency')
    .eq('id', orgId)
    .maybeSingle();

  const enrichedPayload = {
    ...payload,
    eventType,
    entityType,
    entityId,
    organizationId: orgId,
    organizationName: orgMeta?.name || payload.organizationName || 'Workspace',
    ...(originWorkflowId ? { __originWorkflowId: originWorkflowId } : {}),
  };

  const { data: eventRow, error: eventErr } = await db
    .from('workflow_events')
    .insert({
      organization_id: orgId,
      event_type: eventType,
      entity_type: entityType,
      entity_id: entityId,
      idempotency_key: idempotencyKey,
      payload: enrichedPayload,
      depth,
      root_event_id: rootEventId,
      status: 'pending',
    })
    .select('*')
    .single();

  if (eventErr || !eventRow) {
    return { eventId: null, executionsCreated: [] };
  }

  // 2. Find matching active workflows scoped strictly to orgId
  const { data: matchingWorkflows } = await db
    .from('workflows')
    .select('*')
    .eq('organization_id', orgId)
    .eq('is_active', true)
    .eq('trigger_event', eventType);

  const workflowsList = Array.isArray(matchingWorkflows) ? matchingWorkflows : [];
  if (workflowsList.length === 0) {
    await db
      .from('workflow_events')
      .update({ status: 'ignored', processed_at: new Date().toISOString() })
      .eq('id', eventRow.id);
    return { eventId: eventRow.id, executionsCreated: [] };
  }

  const executionsCreated: string[] = [];
  const workspaceContext = await buildAutomationWorkspaceContext(db, orgId);

  for (const wf of workflowsList) {
    // Prevent direct self-retriggering automation loops
    if (originWorkflowId && wf.id === originWorkflowId) continue;

    let def: AutomationDefinition = (wf.definition || {}) as AutomationDefinition;
    if (wf.active_version_id) {
      const { data: ver } = await db
        .from('workflow_versions')
        .select('definition')
        .eq('id', wf.active_version_id)
        .eq('organization_id', orgId)
        .maybeSingle();
      if (ver?.definition) def = ver.definition as AutomationDefinition;
    }

    const validation = validateAutomationDefinition(def, { requireSteps: true });
    if (!validation.valid) continue;
    const normalizedDef = validation.normalized;

    // Evaluate optional trigger-level filters before creating execution
    const filterPassed = evaluateConditionRules(
      normalizedDef.triggerFilters,
      'all',
      { trigger: enrichedPayload, workspace: workspaceContext }
    );
    if (!filterPassed) continue;

    const execIdempotencyKey = `${wf.id}:${eventRow.id}`;
    const initialContext = {
      org: {
        id: orgId,
        name: orgMeta?.name || 'Workspace',
        timezone: orgMeta?.timezone || 'Africa/Lagos',
        currency: orgMeta?.currency || 'NGN',
      },
      trigger: enrichedPayload,
      workspace: workspaceContext,
      steps: {},
      __depth: depth,
      __rootEventId: rootEventId || eventRow.id,
      __remainingSteps: normalizedDef.steps,
      __sequenceIndex: 0,
    };

    const { data: execRow, error: execErr } = await db
      .from('workflow_execution_logs')
      .insert({
        organization_id: orgId,
        workflow_id: wf.id,
        workflow_version_id: wf.active_version_id || null,
        event_id: eventRow.id,
        idempotency_key: execIdempotencyKey,
        trigger_event: eventType,
        trigger_payload: enrichedPayload,
        context_snapshot: initialContext,
        status: 'queued',
        dry_run: false,
      })
      .select('*')
      .single();

    if (execErr || !execRow) continue;
    executionsCreated.push(execRow.id);

    await db.from('workflow_jobs').insert({
      organization_id: orgId,
      execution_id: execRow.id,
      workflow_id: wf.id,
      workflow_version_id: wf.active_version_id || null,
      job_type: 'execute_execution',
      payload: { eventId: eventRow.id },
      status: 'queued',
      run_at: new Date().toISOString(),
      max_attempts: 4,
      idempotency_key: `exec:${execRow.id}:start`,
    });
  }

  await db
    .from('workflow_events')
    .update({ status: 'processed', processed_at: new Date().toISOString() })
    .eq('id', eventRow.id);

  if (runImmediately && executionsCreated.length > 0) {
    await processDueWorkflowJobs({
      db,
      orgId,
      limit: Math.max(10, executionsCreated.length * 2),
      textClient,
      fetchImpl,
    });
  }

  return { eventId: eventRow.id, executionsCreated };
}

export async function startManualOrDryRunExecution(params: {
  db: SupabaseClient;
  orgId: string;
  workflowId: string;
  triggerPayload: Record<string, any>;
  dryRun: boolean;
  actor: UserProfile;
  textClient?: OpenAiTextClient;
  fetchImpl?: typeof fetch;
}): Promise<{ executionId: string }> {
  const { db, orgId, workflowId, triggerPayload, dryRun, actor, textClient, fetchImpl } = params;

  const { data: wf } = await db
    .from('workflows')
    .select('*')
    .eq('id', workflowId)
    .eq('organization_id', orgId)
    .maybeSingle();
  if (!wf) {
    const err: any = new Error('Workflow not found in this workspace.');
    err.status = 404;
    throw err;
  }

  const validation = validateAutomationDefinition(wf.definition, { requireSteps: true });
  if (!validation.valid) {
    const err: any = new Error(validation.errors[0] || 'Workflow definition is invalid.');
    err.status = 400;
    throw err;
  }

  const { data: orgMeta } = await db
    .from('organizations')
    .select('id, name, timezone, currency')
    .eq('id', orgId)
    .maybeSingle();

  const enrichedPayload = {
    ...triggerPayload,
    eventType: wf.trigger_event || 'manual.triggered',
    triggeredBy: actor.fullName,
    organizationId: orgId,
    organizationName: orgMeta?.name || 'Workspace',
  };

  const workspaceContext = await buildAutomationWorkspaceContext(db, orgId);
  const execKey = `${wf.id}:${dryRun ? 'dry' : 'manual'}:${crypto.randomUUID()}`;
  const contextSnapshot = {
    org: {
      id: orgId,
      name: orgMeta?.name || 'Workspace',
      timezone: orgMeta?.timezone || 'Africa/Lagos',
      currency: orgMeta?.currency || 'NGN',
    },
    trigger: enrichedPayload,
    workspace: workspaceContext,
    steps: {},
    __depth: 0,
    __rootEventId: null,
    __remainingSteps: validation.normalized.steps,
    __sequenceIndex: 0,
  };

  const { data: execRow, error: execErr } = await db
    .from('workflow_execution_logs')
    .insert({
      organization_id: orgId,
      workflow_id: wf.id,
      workflow_version_id: wf.active_version_id || null,
      idempotency_key: execKey,
      trigger_event: dryRun ? `${wf.trigger_event} (Dry Run)` : wf.trigger_event || 'manual.triggered',
      trigger_payload: enrichedPayload,
      context_snapshot: contextSnapshot,
      status: 'queued',
      dry_run: dryRun,
    })
    .select('*')
    .single();
  if (execErr || !execRow) {
    throw new Error(execErr?.message || 'Unable to start workflow execution.');
  }

  await runExecutionCycle({
    db,
    executionId: execRow.id,
    orgId,
    textClient,
    fetchImpl,
  });

  await recordAuditLogDb(db, {
    organizationId: orgId,
    actorUserId: actor.id,
    actorName: actor.fullName,
    action: dryRun ? 'WORKFLOW_DRY_RUN' : 'WORKFLOW_MANUAL_RUN',
    entityType: 'workflow_execution_logs',
    entityId: execRow.id,
    details: `${wf.name} (${dryRun ? 'Dry-run test' : 'Manual run'})`,
  });

  return { executionId: execRow.id };
}

export async function runExecutionCycle(params: {
  db: SupabaseClient;
  executionId: string;
  orgId: string;
  textClient?: OpenAiTextClient;
  fetchImpl?: typeof fetch;
}): Promise<{ status: string; errorMessage?: string | null }> {
  const { db, executionId, orgId, textClient, fetchImpl } = params;

  const { data: execRow } = await db
    .from('workflow_execution_logs')
    .select('*')
    .eq('id', executionId)
    .eq('organization_id', orgId)
    .maybeSingle();
  if (!execRow) return { status: 'failed', errorMessage: 'Execution not found.' };

  if (['succeeded', 'cancelled', 'dead_lettered'].includes(execRow.status)) {
    return { status: execRow.status };
  }

  const { data: wf } = await db
    .from('workflows')
    .select('id, name, organization_id, execution_count, definition')
    .eq('id', execRow.workflow_id)
    .eq('organization_id', orgId)
    .maybeSingle();
  const workflowName = wf?.name || 'Workflow';

  const context: Record<string, any> = JSON.parse(
    JSON.stringify(execRow.context_snapshot || { trigger: execRow.trigger_payload || {}, steps: {} })
  );
  if (!context.steps || typeof context.steps !== 'object') context.steps = {};
  if (!context.trigger || typeof context.trigger !== 'object') context.trigger = execRow.trigger_payload || {};

  let remaining: AutomationStep[] = Array.isArray(context.__remainingSteps)
    ? context.__remainingSteps
    : [];
  let seqIndex = Number(context.__sequenceIndex || 0);
  const dryRun = Boolean(execRow.dry_run);
  const depth = Number(context.__depth || 0);
  const rootEventId = context.__rootEventId || execRow.event_id || null;

  await db
    .from('workflow_execution_logs')
    .update({
      status: 'running',
      attempt_count: Number(execRow.attempt_count || 0) + 1,
      paused_reason: null,
      error_message: null,
    })
    .eq('id', executionId)
    .eq('organization_id', orgId);

  let guardIterations = 0;
  while (remaining.length > 0 && guardIterations < 100) {
    guardIterations += 1;
    const step = remaining[0];
    const stepStartMs = Date.now();
    seqIndex += 1;

    await db
      .from('workflow_execution_logs')
      .update({ current_step_id: step.id })
      .eq('id', executionId)
      .eq('organization_id', orgId);

    const stepRowBase = {
      organization_id: orgId,
      execution_id: executionId,
      workflow_id: execRow.workflow_id,
      step_id: step.id,
      step_type: step.type,
      step_label: step.label || step.type,
      sequence_index: seqIndex,
      idempotency_key: `${executionId}:${step.id}:${seqIndex}`,
      attempt_count: 1,
      started_at: new Date(stepStartMs).toISOString(),
    };

    try {
      if (step.type === 'condition') {
        const matched = evaluateConditionRules(step.rules, step.matchMode, context);
        const branchSteps = matched ? step.trueSteps || [] : step.falseSteps || [];
        const output = { matched, branch: matched ? 'true' : 'false' };
        context.steps[step.id] = output;

        await db.from('workflow_execution_steps').insert({
          ...stepRowBase,
          status: 'succeeded',
          input_payload: { matchMode: step.matchMode, rules: step.rules },
          output_payload: output,
          duration_ms: Date.now() - stepStartMs,
          finished_at: new Date().toISOString(),
        });

        remaining = [...branchSteps, ...remaining.slice(1)];
        continue;
      }

      if (step.type === 'paddy_decision') {
        const decisionResult = await runPaddyDecisionStep({
          db,
          orgId,
          instruction: step.instruction,
          allowedDecisions: step.allowedDecisions,
          defaultDecision: step.defaultDecision || step.allowedDecisions[0] || 'standard_follow_up',
          context,
          dryRun,
          textClient,
        });
        context.steps[step.id] = decisionResult;

        const chooseTrue =
          step.trueDecisionValue &&
          decisionResult.decision.toLowerCase() === step.trueDecisionValue.toLowerCase();
        const branchSteps = chooseTrue ? step.trueSteps || [] : step.falseSteps || [];

        await db.from('workflow_execution_steps').insert({
          ...stepRowBase,
          status: 'succeeded',
          input_payload: { instruction: step.instruction, allowedDecisions: step.allowedDecisions },
          output_payload: decisionResult,
          duration_ms: Date.now() - stepStartMs,
          finished_at: new Date().toISOString(),
        });

        remaining = [...branchSteps, ...remaining.slice(1)];
        continue;
      }

      if (step.type === 'paddy_generate') {
        const generated = await runPaddyGenerateStep({
          db,
          orgId,
          outputFormat: step.outputFormat,
          instruction: interpolateTemplate(step.instruction, context),
          tone: step.tone,
          useBrandContext: step.useBrandContext !== false,
          context,
          textClient,
        });
        context.steps[step.id] = generated;

        await db.from('workflow_execution_steps').insert({
          ...stepRowBase,
          status: 'succeeded',
          input_payload: { outputFormat: step.outputFormat, tone: step.tone },
          output_payload: generated,
          duration_ms: Date.now() - stepStartMs,
          finished_at: new Date().toISOString(),
        });

        remaining = remaining.slice(1);
        continue;
      }

      if (step.type === 'delay') {
        const delayMs = computeDelayMs(step.durationValue, step.durationUnit);
        if (dryRun) {
          const simOut = {
            dryRun: true,
            simulatedDelay: `${step.durationValue} ${step.durationUnit}`,
          };
          context.steps[step.id] = simOut;
          await db.from('workflow_execution_steps').insert({
            ...stepRowBase,
            status: 'succeeded',
            input_payload: { durationValue: step.durationValue, durationUnit: step.durationUnit },
            output_payload: simOut,
            duration_ms: Date.now() - stepStartMs,
            finished_at: new Date().toISOString(),
          });
          remaining = remaining.slice(1);
          continue;
        }

        const resumeAt = new Date(Date.now() + delayMs).toISOString();
        remaining = remaining.slice(1);
        context.__remainingSteps = remaining;
        context.__sequenceIndex = seqIndex;
        context.steps[step.id] = { waitingUntil: resumeAt };

        await db.from('workflow_execution_steps').insert({
          ...stepRowBase,
          status: 'waiting_delay',
          input_payload: { durationValue: step.durationValue, durationUnit: step.durationUnit },
          output_payload: { resumeAt },
        });

        await db
          .from('workflow_execution_logs')
          .update({
            status: 'waiting_delay',
            next_run_at: resumeAt,
            paused_reason: `Waiting ${step.durationValue} ${step.durationUnit}`,
            context_snapshot: context,
          })
          .eq('id', executionId)
          .eq('organization_id', orgId);

        await db.from('workflow_jobs').insert({
          organization_id: orgId,
          execution_id: executionId,
          workflow_id: execRow.workflow_id,
          workflow_version_id: execRow.workflow_version_id,
          step_id: step.id,
          job_type: 'resume_step',
          payload: { resumedAfterStepId: step.id },
          status: 'queued',
          run_at: resumeAt,
          max_attempts: 4,
          idempotency_key: `${executionId}:delay:${step.id}:${seqIndex}`,
        });

        return { status: 'waiting_delay' };
      }

      if (step.type === 'approval') {
        const title = interpolateTemplate(step.approvalTitle || step.label, context).slice(0, 180);
        const summary = interpolateTemplate(step.approvalSummary || '', context).slice(0, 500);

        if (dryRun) {
          const simOut = { dryRun: true, simulatedApproval: true, title };
          context.steps[step.id] = simOut;
          await db.from('workflow_execution_steps').insert({
            ...stepRowBase,
            status: 'succeeded',
            input_payload: { title, summary },
            output_payload: simOut,
            duration_ms: Date.now() - stepStartMs,
            finished_at: new Date().toISOString(),
          });
          remaining = remaining.slice(1);
          continue;
        }

        remaining = remaining.slice(1);
        context.__remainingSteps = remaining;
        context.__sequenceIndex = seqIndex;
        const expiresAt = new Date(
          Date.now() + Math.max(1, Number(step.expiresHours || 48)) * 3600_000
        ).toISOString();

        const { data: approvalRow, error: appErr } = await db
          .from('workflow_approvals')
          .insert({
            organization_id: orgId,
            workflow_id: execRow.workflow_id,
            execution_id: executionId,
            step_id: step.id,
            approval_type: 'step_execution',
            title,
            summary: summary || 'Awaiting human approval before executing subsequent workflow steps.',
            proposed_payload: {
              trigger: context.trigger,
              steps: context.steps,
            },
            status: 'pending',
            expires_at: expiresAt,
          })
          .select('*')
          .single();
        if (appErr || !approvalRow) {
          throw new Error(appErr?.message || 'Unable to create workflow approval request.');
        }

        context.steps[step.id] = { approvalId: approvalRow.id, status: 'pending' };

        await db.from('workflow_execution_steps').insert({
          ...stepRowBase,
          status: 'waiting_approval',
          input_payload: { title, summary },
          output_payload: { approvalId: approvalRow.id },
        });

        await db
          .from('workflow_execution_logs')
          .update({
            status: 'waiting_approval',
            approval_status: 'pending',
            paused_reason: `Awaiting approval: ${title}`,
            context_snapshot: context,
          })
          .eq('id', executionId)
          .eq('organization_id', orgId);

        // Mirror into workspace tasks_and_approvals and in_app_notifications
        const { data: orgOwner } = await db
          .from('organizations')
          .select('owner_user_id')
          .eq('id', orgId)
          .maybeSingle();

        await db.from('tasks_and_approvals').insert({
          organization_id: orgId,
          item_kind: 'approval',
          category: 'Automation',
          title,
          description: summary || `Workflow: ${workflowName}`,
          assigned_to: orgOwner?.owner_user_id || null,
          related_entity_type: 'workflow_approvals',
          related_entity_id: approvalRow.id,
          priority: 'high',
          status: 'pending',
        });

        if (orgOwner?.owner_user_id) {
          await db.from('in_app_notifications').insert({
            organization_id: orgId,
            recipient_user_id: orgOwner.owner_user_id,
            notification_type: 'automation_approval',
            title: `Approval needed: ${title}`,
            body: `Workflow "${workflowName}" is paused awaiting your decision.`,
            entity_type: 'workflow_approvals',
            entity_id: approvalRow.id,
          });
        }

        return { status: 'waiting_approval' };
      }

      if (step.type === 'action') {
        const outcome = await executeAutomationAction({
          db,
          orgId,
          executionId,
          workflowId: execRow.workflow_id,
          stepId: step.id,
          actionKey: step.actionKey,
          config: step.config,
          context,
          dryRun,
          fetchImpl,
        });

        context.steps[step.id] = outcome.output;

        await db.from('workflow_execution_steps').insert({
          ...stepRowBase,
          status: 'succeeded',
          input_payload: { actionKey: step.actionKey, config: step.config },
          output_payload: outcome.output,
          duration_ms: Date.now() - stepStartMs,
          finished_at: new Date().toISOString(),
        });

        if (!dryRun && outcome.emittedEvent && depth < MAX_EVENT_DEPTH) {
          await emitWorkflowEvent({
            db,
            orgId,
            eventType: outcome.emittedEvent.eventType,
            entityType: outcome.emittedEvent.entityType,
            entityId: outcome.emittedEvent.entityId,
            payload: outcome.emittedEvent.payload,
            idempotencyKey: `chained:${executionId}:${step.id}:${outcome.emittedEvent.eventType}`,
            depth: depth + 1,
            rootEventId,
            runImmediately: false,
            textClient,
            fetchImpl,
          });
        }

        remaining = remaining.slice(1);
        continue;
      }

      throw new Error(`Unsupported step type "${(step as any).type}".`);
    } catch (stepErr: any) {
      const errorMessage = stepErr?.message || 'Workflow step failed.';
      // Persist remaining steps starting AT this failed step so recovery resumes cleanly
      context.__remainingSteps = remaining;
      context.__sequenceIndex = seqIndex;

      await db.from('workflow_execution_steps').insert({
        ...stepRowBase,
        status: 'failed',
        input_payload: { stepType: step.type },
        output_payload: {},
        error_message: errorMessage,
        duration_ms: Date.now() - stepStartMs,
        finished_at: new Date().toISOString(),
      });

      await db
        .from('workflow_execution_logs')
        .update({
          status: 'failed',
          error_message: errorMessage,
          context_snapshot: context,
          finished_at: new Date().toISOString(),
        })
        .eq('id', executionId)
        .eq('organization_id', orgId);

      return { status: 'failed', errorMessage };
    }
  }

  // Completed all steps!
  const finishedAt = new Date();
  const startedAtMs = execRow.started_at ? new Date(execRow.started_at).getTime() : finishedAt.getTime();
  const totalDuration = Math.max(0, finishedAt.getTime() - startedAtMs);
  context.__remainingSteps = [];
  context.__sequenceIndex = seqIndex;

  await db
    .from('workflow_execution_logs')
    .update({
      status: 'succeeded',
      current_step_id: null,
      next_run_at: null,
      paused_reason: null,
      error_message: null,
      duration_ms: totalDuration,
      context_snapshot: context,
      finished_at: finishedAt.toISOString(),
    })
    .eq('id', executionId)
    .eq('organization_id', orgId);

  if (!dryRun && wf) {
    await db
      .from('workflows')
      .update({
        execution_count: Number(wf.execution_count || 0) + 1,
        last_run_at: finishedAt.toISOString(),
      })
      .eq('id', wf.id)
      .eq('organization_id', orgId);
  }

  return { status: 'succeeded' };
}

export async function processDueWorkflowJobs(params: {
  db: SupabaseClient;
  orgId?: string;
  limit?: number;
  textClient?: OpenAiTextClient;
  fetchImpl?: typeof fetch;
}): Promise<{
  schedulesTriggered: number;
  jobsProcessed: number;
  succeeded: number;
  waiting: number;
  retried: number;
  deadLettered: number;
}> {
  const { db, orgId, limit = 25, textClient, fetchImpl } = params;
  const nowIso = new Date().toISOString();

  let schedulesTriggered = 0;
  // 1. Trigger due recurring schedules
  let schedQuery = db
    .from('workflow_schedules')
    .select('*')
    .eq('is_active', true)
    .lte('next_run_at', nowIso)
    .order('next_run_at', { ascending: true })
    .limit(limit);
  if (orgId) schedQuery = schedQuery.eq('organization_id', orgId);

  const { data: dueSchedules } = await schedQuery;
  for (const sched of dueSchedules || []) {
    try {
      const { data: wf } = await db
        .from('workflows')
        .select('id, is_active, organization_id')
        .eq('id', sched.workflow_id)
        .eq('organization_id', sched.organization_id)
        .maybeSingle();
      if (!wf?.is_active) continue;

      const nextRun = computeNextScheduleRunAt(
        sched.schedule_config || { scheduleType: sched.schedule_type },
        sched.timezone || 'Africa/Lagos',
        new Date()
      );

      // Claim schedule slot by updating next_run_at first
      await db
        .from('workflow_schedules')
        .update({
          last_run_at: nowIso,
          next_run_at: nextRun.toISOString(),
        })
        .eq('id', sched.id)
        .eq('organization_id', sched.organization_id);

      await emitWorkflowEvent({
        db,
        orgId: sched.organization_id,
        eventType: 'schedule.recurring',
        entityType: 'workflow_schedules',
        entityId: sched.id,
        payload: {
          scheduleId: sched.id,
          workflowId: sched.workflow_id,
          scheduleType: sched.schedule_type,
          timezone: sched.timezone,
          scheduledAt: sched.next_run_at,
        },
        idempotencyKey: `schedule:${sched.id}:${sched.next_run_at}`,
        runImmediately: false,
        textClient,
        fetchImpl,
      });
      schedulesTriggered += 1;
    } catch {
      // keep loop moving cleanly
    }
  }

  // 2. Claim & execute due jobs (including expired leases and newly scheduled jobs)
  const jobsCutoffIso = new Date().toISOString();
  let jobsQuery = db
    .from('workflow_jobs')
    .select('*')
    .in('status', ['queued', 'locked'])
    .lte('run_at', jobsCutoffIso)
    .order('run_at', { ascending: true })
    .limit(limit);
  if (orgId) jobsQuery = jobsQuery.eq('organization_id', orgId);

  const { data: candidateJobs } = await jobsQuery;
  let jobsProcessed = 0;
  let succeeded = 0;
  let waiting = 0;
  let retried = 0;
  let deadLettered = 0;

  for (const job of candidateJobs || []) {
    if (
      job.status === 'locked' &&
      job.lease_expires_at &&
      new Date(job.lease_expires_at).getTime() > Date.now()
    ) {
      continue;
    }

    const lockToken = crypto.randomUUID();
    const leaseExpires = new Date(Date.now() + 60_000).toISOString();

    // Claim with compare-and-set semantics. Multiple workers can read the same
    // candidate list, so the update must still match the state observed above.
    // Otherwise a second worker could overwrite the first worker's live lease.
    let claimQuery = db
      .from('workflow_jobs')
      .update({
        status: 'locked',
        lock_token: lockToken,
        locked_at: new Date().toISOString(),
        lease_expires_at: leaseExpires,
        attempts: Number(job.attempts || 0) + 1,
      })
      .eq('id', job.id)
      .eq('organization_id', job.organization_id);

    if (job.status === 'queued') {
      claimQuery = claimQuery.eq('status', 'queued');
    } else {
      claimQuery = claimQuery
        .eq('status', 'locked')
        .eq('lock_token', job.lock_token);
      if (job.lease_expires_at) {
        claimQuery = claimQuery.lte('lease_expires_at', jobsCutoffIso);
      } else {
        claimQuery = claimQuery.is('lease_expires_at', null);
      }
    }

    const { data: claimed } = await claimQuery.select('*').maybeSingle();

    // A null result means another worker claimed or changed this job first.
    if (!claimed || claimed.lock_token !== lockToken) continue;

    jobsProcessed += 1;
    const outcome = await runExecutionCycle({
      db,
      executionId: claimed.execution_id,
      orgId: claimed.organization_id,
      textClient,
      fetchImpl,
    });

    if (outcome.status === 'succeeded') {
      await db
        .from('workflow_jobs')
        .update({ status: 'completed', lock_token: null, lease_expires_at: null })
        .eq('id', claimed.id);
      succeeded += 1;
    } else if (outcome.status === 'waiting_delay' || outcome.status === 'waiting_approval') {
      await db
        .from('workflow_jobs')
        .update({ status: 'completed', lock_token: null, lease_expires_at: null })
        .eq('id', claimed.id);
      waiting += 1;
    } else {
      const attempts = Number(claimed.attempts || 1);
      const maxAttempts = Number(claimed.max_attempts || 4);
      const errMsg = outcome.errorMessage || 'Workflow execution step failed.';

      if (attempts < maxAttempts) {
        const delaySec =
          RETRY_BACKOFF_SECONDS[Math.min(attempts - 1, RETRY_BACKOFF_SECONDS.length - 1)] || 300;
        const retryAt = new Date(Date.now() + delaySec * 1000).toISOString();
        await db
          .from('workflow_jobs')
          .update({
            status: 'queued',
            lock_token: null,
            lease_expires_at: null,
            run_at: retryAt,
            last_error: errMsg,
          })
          .eq('id', claimed.id);
        retried += 1;
      } else {
        await db
          .from('workflow_jobs')
          .update({
            status: 'dead_lettered',
            lock_token: null,
            lease_expires_at: null,
            last_error: errMsg,
          })
          .eq('id', claimed.id);

        await db
          .from('workflow_execution_logs')
          .update({
            status: 'dead_lettered',
            error_message: errMsg,
            finished_at: new Date().toISOString(),
          })
          .eq('id', claimed.execution_id)
          .eq('organization_id', claimed.organization_id);

        await db.from('workflow_dead_letters').insert({
          organization_id: claimed.organization_id,
          execution_id: claimed.execution_id,
          workflow_id: claimed.workflow_id,
          job_id: claimed.id,
          step_id: claimed.step_id || null,
          failure_reason: errMsg,
          payload: claimed.payload || {},
          retry_count: attempts,
          status: 'open',
        });

        const { data: wf } = await db
          .from('workflows')
          .select('name')
          .eq('id', claimed.workflow_id)
          .eq('organization_id', claimed.organization_id)
          .maybeSingle();
        await notifyWorkspaceAdminsOnFailure(
          db,
          claimed.organization_id,
          claimed.workflow_id,
          wf?.name || 'Workflow',
          claimed.execution_id,
          errMsg
        );
        deadLettered += 1;
      }
    }
  }

  return {
    schedulesTriggered,
    jobsProcessed,
    succeeded,
    waiting,
    retried,
    deadLettered,
  };
}

export async function reviewWorkflowApproval(params: {
  db: SupabaseClient;
  orgId: string;
  approvalId: string;
  decision: 'approved' | 'rejected';
  notes?: string;
  actor: UserProfile;
  textClient?: OpenAiTextClient;
  fetchImpl?: typeof fetch;
}): Promise<{ approval: any; resumedExecutionStatus?: string }> {
  const { db, orgId, approvalId, decision, notes, actor, textClient, fetchImpl } = params;

  const { data: approval } = await db
    .from('workflow_approvals')
    .select('*')
    .eq('id', approvalId)
    .eq('organization_id', orgId)
    .maybeSingle();
  if (!approval) {
    const err: any = new Error('Workflow approval request not found.');
    err.status = 404;
    throw err;
  }
  if (approval.status !== 'pending') {
    const err: any = new Error(`Approval request is already ${approval.status}.`);
    err.status = 409;
    throw err;
  }

  // Separation of duties: prevent a requester from approving their own workflow activation request
  if (
    approval.approval_type === 'workflow_activation' &&
    decision === 'approved' &&
    approval.requested_by &&
    approval.requested_by === actor.id
  ) {
    const err: any = new Error('You cannot approve your own workflow activation request. Ask another approver or admin.');
    err.status = 403;
    throw err;
  }

  const nowIso = new Date().toISOString();
  const { data: updatedApproval, error: updErr } = await db
    .from('workflow_approvals')
    .update({
      status: decision,
      reviewed_by: actor.id,
      review_notes: notes ? String(notes).slice(0, 500) : null,
      reviewed_at: nowIso,
    })
    .eq('id', approvalId)
    .eq('organization_id', orgId)
    .select('*')
    .single();
  if (updErr || !updatedApproval) {
    throw new Error(updErr?.message || 'Unable to record approval decision.');
  }

  // Sync mirrored tasks_and_approvals row
  await db
    .from('tasks_and_approvals')
    .update({
      status: decision,
      reviewed_by: actor.id,
      reviewed_at: nowIso,
    })
    .eq('organization_id', orgId)
    .eq('related_entity_type', 'workflow_approvals')
    .eq('related_entity_id', approvalId);

  let resumedExecutionStatus: string | undefined;

  if (approval.approval_type === 'workflow_activation') {
    if (decision === 'approved') {
      await db
        .from('workflows')
        .update({ status: 'active', is_active: true })
        .eq('id', approval.workflow_id)
        .eq('organization_id', orgId);
      if (approval.proposed_payload?.versionId) {
        await db
          .from('workflow_versions')
          .update({ approved_by: actor.id, approved_at: nowIso, is_published: true })
          .eq('id', approval.proposed_payload.versionId)
          .eq('organization_id', orgId);
      }
    } else {
      await db
        .from('workflows')
        .update({ status: 'draft', is_active: false })
        .eq('id', approval.workflow_id)
        .eq('organization_id', orgId);
    }
  } else if (approval.execution_id) {
    if (decision === 'approved') {
      await db
        .from('workflow_execution_steps')
        .update({
          status: 'succeeded',
          output_payload: {
            approvalId,
            decision: 'approved',
            reviewedBy: actor.fullName,
            notes: notes || null,
          },
          finished_at: nowIso,
        })
        .eq('execution_id', approval.execution_id)
        .eq('step_id', approval.step_id)
        .eq('status', 'waiting_approval');

      await db
        .from('workflow_execution_logs')
        .update({ approval_status: 'approved', status: 'queued', paused_reason: null })
        .eq('id', approval.execution_id)
        .eq('organization_id', orgId);

      const outcome = await runExecutionCycle({
        db,
        executionId: approval.execution_id,
        orgId,
        textClient,
        fetchImpl,
      });
      resumedExecutionStatus = outcome.status;
    } else {
      await db
        .from('workflow_execution_steps')
        .update({
          status: 'cancelled',
          output_payload: {
            approvalId,
            decision: 'rejected',
            reviewedBy: actor.fullName,
            notes: notes || null,
          },
          finished_at: nowIso,
        })
        .eq('execution_id', approval.execution_id)
        .eq('step_id', approval.step_id)
        .eq('status', 'waiting_approval');

      await db
        .from('workflow_execution_logs')
        .update({
          approval_status: 'rejected',
          status: 'cancelled',
          paused_reason: `Rejected by ${actor.fullName}${notes ? `: ${notes}` : ''}`,
          finished_at: nowIso,
        })
        .eq('id', approval.execution_id)
        .eq('organization_id', orgId);
      resumedExecutionStatus = 'cancelled';
    }
  }

  await recordAuditLogDb(db, {
    organizationId: orgId,
    actorUserId: actor.id,
    actorName: actor.fullName,
    action: `WORKFLOW_APPROVAL_${decision.toUpperCase()}`,
    entityType: 'workflow_approvals',
    entityId: approvalId,
    details: `${approval.title}${notes ? ` · ${notes}` : ''}`,
  });

  return { approval: updatedApproval, resumedExecutionStatus };
}
