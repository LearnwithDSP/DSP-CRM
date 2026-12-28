import crypto from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { AutomationActionKey, PipelineStageName } from '../src/types/dspSmart.ts';
import { interpolateObjectTemplates } from './automationCatalog.ts';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/**
 * Deterministic least-loaded rotation used by round-robin automation assignment.
 * Counts are derived from the active workspace's own opportunity assignments.
 */
export function selectRoundRobinAssignee(activeUserIds: string[], assignedUserIds: string[]): string | null {
  const members = Array.from(new Set(activeUserIds.filter((id) => UUID_REGEX.test(id))));
  if (members.length === 0) return null;
  const counts = new Map<string, number>(members.map((id) => [id, 0] as const));
  for (const id of assignedUserIds) {
    if (counts.has(id)) counts.set(id, (counts.get(id) || 0) + 1);
  }
  return members.reduce((best, candidate) =>
    (counts.get(candidate) || 0) < (counts.get(best) || 0) ? candidate : best
  , members[0]);
}

const VALID_STAGES: PipelineStageName[] = [
  'New Lead',
  'Contacted',
  'Qualified',
  'Consultation/Demo',
  'Proposal Sent',
  'Negotiation',
  'Won',
  'Lost',
  'Nurturing',
];

export interface ActionExecutionParams {
  db: SupabaseClient;
  orgId: string;
  executionId: string;
  workflowId: string;
  stepId: string;
  actionKey: AutomationActionKey;
  config: Record<string, any>;
  context: Record<string, any>;
  dryRun: boolean;
  fetchImpl?: typeof fetch;
}

export interface ActionExecutionOutcome {
  status: 'succeeded' | 'dry_run' | 'skipped' | 'blocked';
  deduplicated?: boolean;
  output: Record<string, any>;
  emittedEvent?: {
    eventType: string;
    entityType: string;
    entityId: string;
    payload: Record<string, any>;
  } | null;
  emittedEvents?: Array<{
    eventType: string;
    entityType: string;
    entityId: string;
    payload: Record<string, any>;
  }>;
}

function makeUnsubscribeUrl(orgId: string, email: string): string | null {
  const secret = process.env.EMAIL_UNSUBSCRIBE_SECRET || '';
  const appUrl = process.env.PUBLIC_APP_URL || process.env.APP_URL || '';
  if (secret.length < 32 || !appUrl) return null;
  const token = crypto
    .createHmac('sha256', secret)
    .update(`${orgId}:${email.toLowerCase()}`)
    .digest('base64url');
  return `${appUrl.replace(/\/+$/, '')}/api/email/unsubscribe?organizationId=${encodeURIComponent(orgId)}&email=${encodeURIComponent(email)}&token=${encodeURIComponent(token)}`;
}

async function recordActionLog(
  db: SupabaseClient,
  params: {
    orgId: string;
    executionId: string;
    stepId: string;
    actionKey: string;
    targetEntityType?: string | null;
    targetEntityId?: string | null;
    providerKey?: string | null;
    idempotencyKey: string;
    status: 'succeeded' | 'failed' | 'blocked' | 'skipped' | 'dry_run';
    requestSummary: Record<string, any>;
    responseSummary: Record<string, any>;
    errorMessage?: string | null;
  }
): Promise<void> {
  try {
    await db.from('workflow_action_logs').upsert(
      {
        organization_id: params.orgId,
        execution_id: params.executionId,
        step_id: params.stepId,
        action_type: params.actionKey,
        target_entity_type: params.targetEntityType || null,
        target_entity_id: params.targetEntityId || null,
        provider_key: params.providerKey || null,
        idempotency_key: params.idempotencyKey,
        status: params.status,
        request_summary: params.requestSummary,
        response_summary: params.responseSummary,
        error_message: params.errorMessage || null,
      },
      { onConflict: 'organization_id,idempotency_key' }
    );
  } catch {
    // Non-fatal if table does not exist in isolated unit tests
  }
}

export async function executeAutomationAction(
  params: ActionExecutionParams
): Promise<ActionExecutionOutcome> {
  const {
    db,
    orgId,
    executionId,
    stepId,
    actionKey,
    config,
    context,
    dryRun,
    fetchImpl = fetch,
  } = params;

  const idempotencyKey = `${executionId}:${stepId}:${actionKey}`;

  if (!dryRun) {
    try {
      const { data: existingLog } = await db
        .from('workflow_action_logs')
        .select('status, response_summary')
        .eq('organization_id', orgId)
        .eq('idempotency_key', idempotencyKey)
        .maybeSingle();
      if (existingLog?.status === 'succeeded') {
        return {
          status: 'succeeded',
          deduplicated: true,
          output: (existingLog.response_summary || {}) as Record<string, any>,
        };
      }
    } catch {
      // ignore lookup miss in mock dbs
    }
  }

  const resolvedConfig = interpolateObjectTemplates(config || {}, context) as Record<string, any>;
  const trigger = (context.trigger && typeof context.trigger === 'object' ? context.trigger : {}) as Record<string, any>;
  const contactId = String(resolvedConfig.contactId || trigger.contactId || '').trim();
  const opportunityId = String(resolvedConfig.opportunityId || trigger.opportunityId || '').trim();

  // Pull Paddy generated content if referenced
  const paddyStepId = String(resolvedConfig.usePaddyDraftFromStepId || '').trim();
  const paddyDraft =
    paddyStepId && context.steps && typeof context.steps === 'object'
      ? (context.steps[paddyStepId] as Record<string, any> | undefined)
      : undefined;

  if (dryRun) {
    const preview = {
      dryRun: true,
      actionKey,
      resolvedConfig: {
        ...resolvedConfig,
        subject: paddyDraft?.subject || resolvedConfig.subject,
        body: paddyDraft?.body || resolvedConfig.body,
      },
      contactId: contactId || null,
      opportunityId: opportunityId || null,
    };
    await recordActionLog(db, {
      orgId,
      executionId,
      stepId,
      actionKey,
      targetEntityType: opportunityId ? 'opportunities' : contactId ? 'contacts' : null,
      targetEntityId: opportunityId || contactId || null,
      idempotencyKey: `${idempotencyKey}:dry`,
      status: 'dry_run',
      requestSummary: resolvedConfig,
      responseSummary: preview,
    });
    return { status: 'dry_run', output: preview };
  }

  try {
    if (actionKey === 'create_task') {
      const dueHours = Math.max(1, Math.min(720, Number(resolvedConfig.dueHours || 24)));
      const dueAt = new Date(Date.now() + dueHours * 3600_000).toISOString();
      let assignee = String(resolvedConfig.assignedTo || trigger.assignedTo || '').trim();
      if (!UUID_REGEX.test(assignee)) {
        const { data: ownerRow } = await db
          .from('organizations')
          .select('owner_user_id')
          .eq('id', orgId)
          .maybeSingle();
        assignee = ownerRow?.owner_user_id || '';
      }

      const priority = ['low', 'medium', 'high'].includes(String(resolvedConfig.priority))
        ? String(resolvedConfig.priority)
        : 'medium';

      const { data: task, error } = await db
        .from('tasks_and_approvals')
        .insert({
          organization_id: orgId,
          item_kind: 'task',
          category: String(resolvedConfig.category || 'Automation').slice(0, 80),
          title: String(resolvedConfig.title || 'Automated follow-up task').slice(0, 180),
          description: String(resolvedConfig.description || '').slice(0, 1000),
          assigned_to: UUID_REGEX.test(assignee) ? assignee : null,
          due_at: dueAt,
          related_entity_type: opportunityId ? 'opportunities' : contactId ? 'contacts' : 'workflows',
          related_entity_id: UUID_REGEX.test(opportunityId)
            ? opportunityId
            : UUID_REGEX.test(contactId)
            ? contactId
            : params.workflowId,
          priority,
          status: 'pending',
        })
        .select('*')
        .single();
      if (error || !task) {
        throw new Error(error?.message || 'Unable to create CRM task.');
      }

      const output = { taskId: task.id, title: task.title, dueAt };
      await recordActionLog(db, {
        orgId,
        executionId,
        stepId,
        actionKey,
        targetEntityType: 'tasks_and_approvals',
        targetEntityId: task.id,
        idempotencyKey,
        status: 'succeeded',
        requestSummary: resolvedConfig,
        responseSummary: output,
      });
      return {
        status: 'succeeded',
        output,
        emittedEvent: {
          eventType: 'task.created',
          entityType: 'tasks_and_approvals',
          entityId: task.id,
          payload: {
            taskId: task.id,
            title: task.title,
            category: task.category,
            priority: task.priority,
            itemKind: 'task',
          },
        },
      };
    }

    if (actionKey === 'update_opportunity_stage') {
      if (!UUID_REGEX.test(opportunityId)) {
        throw new Error('Cannot move pipeline stage: trigger payload does not include a valid opportunityId.');
      }
      const stageName = String(resolvedConfig.stageName || '').trim() as PipelineStageName;
      if (!VALID_STAGES.includes(stageName)) {
        throw new Error(`Invalid target pipeline stage "${stageName}".`);
      }

      const { data: opp, error: fetchErr } = await db
        .from('opportunities')
        .select('id, title, stage_name, qualification_status, lead_score, lead_source, contact_id, estimated_value_minor')
        .eq('id', opportunityId)
        .eq('organization_id', orgId)
        .maybeSingle();
      if (fetchErr || !opp) {
        throw new Error('Target opportunity not found in this workspace.');
      }
      const previousStage = opp.stage_name;
      const previousQualificationStatus = String(opp.qualification_status || 'pending');
      const nextQualificationStatus = stageName === 'Qualified' ? 'qualified' : previousQualificationStatus;
      const updatePayload: Record<string, any> = { stage_name: stageName };
      if (nextQualificationStatus !== previousQualificationStatus) updatePayload.qualification_status = nextQualificationStatus;
      if (resolvedConfig.nextAction) {
        updatePayload.next_action = String(resolvedConfig.nextAction).slice(0, 300);
      }

      const { error: updErr } = await db
        .from('opportunities')
        .update(updatePayload)
        .eq('id', opp.id)
        .eq('organization_id', orgId);
      if (updErr) throw new Error(updErr.message);

      await db.from('crm_activities').insert({
        organization_id: orgId,
        contact_id: opp.contact_id || (UUID_REGEX.test(contactId) ? contactId : null),
        opportunity_id: opp.id,
        activity_type: 'status_change',
        title: `Automation moved stage: ${previousStage} -> ${stageName}`,
        details: String(resolvedConfig.nextAction || 'Updated by workflow automation.'),
      });

      const output = { opportunityId: opp.id, previousStage, stageName, previousQualificationStatus, qualificationStatus: nextQualificationStatus };
      await recordActionLog(db, {
        orgId,
        executionId,
        stepId,
        actionKey,
        targetEntityType: 'opportunities',
        targetEntityId: opp.id,
        idempotencyKey,
        status: 'succeeded',
        requestSummary: resolvedConfig,
        responseSummary: output,
      });

      const contactInfo = UUID_REGEX.test(opp.contact_id || '')
        ? (await db.from('contacts').select('first_name, last_name, email, phone, company').eq('id', opp.contact_id).eq('organization_id', orgId).maybeSingle()).data
        : null;
      const contactName = contactInfo
        ? `${contactInfo.first_name || ''} ${contactInfo.last_name || ''}`.trim()
        : opp.title;
      const sharedPayload = {
        opportunityId: opp.id,
        contactId: opp.contact_id || contactId || null,
        contactName,
        firstName: contactInfo?.first_name || '',
        lastName: contactInfo?.last_name || '',
        email: contactInfo?.email || String(trigger.email || ''),
        phone: contactInfo?.phone || String(trigger.phone || ''),
        company: contactInfo?.company || '',
        title: opp.title,
        previousStage,
        stageName,
        qualificationStatus: nextQualificationStatus,
        previousQualificationStatus,
        leadScore: Number(opp.lead_score || 0),
        estimatedValueNaira: Math.round(Number(opp.estimated_value_minor || 0) / 100),
        leadSource: opp.lead_source || '',
      };
      const emittedEvents: NonNullable<ActionExecutionOutcome['emittedEvents']> = [];
      if (previousStage !== stageName) {
        emittedEvents.push({
          eventType: stageName === 'Won' ? 'opportunity.won' : stageName === 'Lost' ? 'opportunity.lost' : 'opportunity.stage_changed',
          entityType: 'opportunities',
          entityId: opp.id,
          payload: sharedPayload,
        });
      }
      if (previousQualificationStatus !== nextQualificationStatus) {
        emittedEvents.push({
          eventType: 'lead.qualification_changed',
          entityType: 'opportunities',
          entityId: opp.id,
          payload: sharedPayload,
        });
      }
      return { status: 'succeeded', output, emittedEvents };
    }

    if (actionKey === 'update_contact') {
      if (!UUID_REGEX.test(contactId)) {
        throw new Error('Cannot update contact: trigger payload does not include a valid contactId.');
      }
      const { data: contact, error: cErr } = await db
        .from('contacts')
        .select('id, notes, lead_source, tags, first_name, last_name, email, phone, company')
        .eq('id', contactId)
        .eq('organization_id', orgId)
        .maybeSingle();
      if (cErr || !contact) throw new Error('Contact not found in this workspace.');

      const updateFields: Record<string, any> = {};
      if (resolvedConfig.appendNote) {
        const noteLine = `[Automation] ${String(resolvedConfig.appendNote).slice(0, 400)}`;
        updateFields.notes = contact.notes ? `${contact.notes}\n${noteLine}` : noteLine;
      }
      if (resolvedConfig.leadSource) {
        updateFields.lead_source = String(resolvedConfig.leadSource).slice(0, 80);
      }
      const requestedTags = Array.isArray(resolvedConfig.addTags)
        ? resolvedConfig.addTags
        : resolvedConfig.addTag ? [resolvedConfig.addTag] : [];
      const currentTags = Array.isArray(contact.tags) ? contact.tags.map((tag: unknown) => String(tag)) : [];
      const tagsToAdd = Array.from(new Set(requestedTags.map((tag: unknown) => String(tag).trim()).filter(Boolean)))
        .filter((tag) => !currentTags.includes(tag));
      if (tagsToAdd.length > 0) updateFields.tags = [...currentTags, ...tagsToAdd].slice(0, 100);

      if (Object.keys(updateFields).length > 0) {
        const { error: uErr } = await db
          .from('contacts')
          .update(updateFields)
          .eq('id', contact.id)
          .eq('organization_id', orgId);
        if (uErr) throw new Error(uErr.message);
      }

      const contactName = `${contact.first_name || ''} ${contact.last_name || ''}`.trim() || contact.email || 'Contact';
      const output = { contactId: contact.id, updatedFields: Object.keys(updateFields), tagsAdded: tagsToAdd };
      await recordActionLog(db, {
        orgId,
        executionId,
        stepId,
        actionKey,
        targetEntityType: 'contacts',
        targetEntityId: contact.id,
        idempotencyKey,
        status: 'succeeded',
        requestSummary: resolvedConfig,
        responseSummary: output,
      });
      return {
        status: 'succeeded',
        output,
        emittedEvent: tagsToAdd.length > 0
          ? {
              eventType: 'contact.tagged',
              entityType: 'contacts',
              entityId: contact.id,
              payload: {
                contactId: contact.id,
                contactName,
                tag: tagsToAdd[0],
                tags: [...currentTags, ...tagsToAdd],
                email: contact.email || '',
                leadSource: String(updateFields.lead_source || contact.lead_source || ''),
              },
            }
          : Object.keys(updateFields).length > 0
          ? {
              eventType: 'contact.updated',
              entityType: 'contacts',
              entityId: contact.id,
              payload: {
                contactId: contact.id,
                contactName,
                firstName: contact.first_name || '',
                lastName: contact.last_name || '',
                email: contact.email || '',
                phone: contact.phone || '',
                company: contact.company || '',
                leadSource: String(updateFields.lead_source || contact.lead_source || ''),
                notes: String(updateFields.notes || contact.notes || ''),
              },
            }
          : null,
      };
    }

    if (actionKey === 'assign_owner') {
      let assigneeUserId = String(resolvedConfig.assigneeUserId || '').trim();
      if (!UUID_REGEX.test(assigneeUserId) && String(resolvedConfig.assignmentMode || '') === 'round_robin') {
        const { data: activeMembers, error: memberListError } = await db
          .from('organization_members')
          .select('user_id')
          .eq('organization_id', orgId)
          .eq('membership_status', 'active')
          .order('created_at', { ascending: true })
          .limit(250);
        if (memberListError) throw new Error('Could not load active workspace members for round-robin assignment.');
        const activeUserIds = (activeMembers || []).map((member: any) => String(member.user_id || '')).filter(Boolean);
        const { data: assignments, error: assignmentError } = await db
          .from('opportunities')
          .select('assigned_to')
          .eq('organization_id', orgId)
          .not('assigned_to', 'is', null)
          .limit(5000);
        if (assignmentError) throw new Error('Could not calculate current workspace assignment balance.');
        assigneeUserId = selectRoundRobinAssignee(
          activeUserIds,
          (assignments || []).map((row: any) => String(row.assigned_to || '')).filter(Boolean)
        ) || '';
        if (!assigneeUserId) throw new Error('No active workspace members are available for automatic assignment.');
      }
      if (!UUID_REGEX.test(assigneeUserId)) {
        throw new Error('Select a valid workspace team member or choose round-robin assignment.');
      }
      const { data: member } = await db
        .from('organization_members')
        .select('user_id, membership_status')
        .eq('organization_id', orgId)
        .eq('user_id', assigneeUserId)
        .eq('membership_status', 'active')
        .maybeSingle();
      if (!member) {
        throw new Error('Selected assignee is not an active member of this workspace.');
      }
      if (!UUID_REGEX.test(opportunityId) && !UUID_REGEX.test(contactId)) {
        throw new Error('The trigger does not identify a CRM contact or opportunity to assign.');
      }

      if (UUID_REGEX.test(opportunityId)) {
        const { error: opportunityUpdateError } = await db
          .from('opportunities')
          .update({ assigned_to: assigneeUserId })
          .eq('id', opportunityId)
          .eq('organization_id', orgId);
        if (opportunityUpdateError) throw new Error(opportunityUpdateError.message);
      }
      if (UUID_REGEX.test(contactId)) {
        const { error: contactUpdateError } = await db
          .from('contacts')
          .update({ assigned_owner_id: assigneeUserId })
          .eq('id', contactId)
          .eq('organization_id', orgId);
        if (contactUpdateError) throw new Error(contactUpdateError.message);
      }

      const output = { assigneeUserId, opportunityId: opportunityId || null, contactId: contactId || null };
      await recordActionLog(db, {
        orgId,
        executionId,
        stepId,
        actionKey,
        targetEntityType: opportunityId ? 'opportunities' : 'contacts',
        targetEntityId: opportunityId || contactId || assigneeUserId,
        idempotencyKey,
        status: 'succeeded',
        requestSummary: resolvedConfig,
        responseSummary: output,
      });
      return { status: 'succeeded', output };
    }

    if (actionKey === 'log_crm_activity') {
      const activityType = ['note', 'call', 'email', 'whatsapp', 'meeting', 'status_change'].includes(
        String(resolvedConfig.activityType)
      )
        ? String(resolvedConfig.activityType)
        : 'note';
      const { data: activity, error } = await db
        .from('crm_activities')
        .insert({
          organization_id: orgId,
          contact_id: UUID_REGEX.test(contactId) ? contactId : null,
          opportunity_id: UUID_REGEX.test(opportunityId) ? opportunityId : null,
          activity_type: activityType,
          title: String(resolvedConfig.title || 'Automated CRM activity').slice(0, 180),
          details: String(resolvedConfig.details || '').slice(0, 1000),
        })
        .select('*')
        .single();
      if (error || !activity) throw new Error(error?.message || 'Unable to log CRM activity.');

      const output = { activityId: activity.id, title: activity.title };
      await recordActionLog(db, {
        orgId,
        executionId,
        stepId,
        actionKey,
        targetEntityType: 'crm_activities',
        targetEntityId: activity.id,
        idempotencyKey,
        status: 'succeeded',
        requestSummary: resolvedConfig,
        responseSummary: output,
      });
      return { status: 'succeeded', output };
    }

    if (actionKey === 'notify_team') {
      const recipientIds = new Set<string>();
      const mode = String(resolvedConfig.recipientMode || 'admins');

      if (mode === 'specific_user' && UUID_REGEX.test(String(resolvedConfig.recipientUserId || ''))) {
        recipientIds.add(String(resolvedConfig.recipientUserId));
      } else if (mode === 'assigned_owner' && UUID_REGEX.test(String(trigger.assignedTo || ''))) {
        recipientIds.add(String(trigger.assignedTo));
      } else {
        let adminRoleIds: string[] = [];
        if (mode === 'admins') {
          const { data: roles, error: rolesError } = await db
            .from('organization_roles')
            .select('id, role_key')
            .eq('organization_id', orgId)
            .in('role_key', ['org_owner', 'org_admin', 'client_owner', 'client_admin']);
          if (rolesError) throw new Error('Unable to resolve workspace administrator roles.');
          adminRoleIds = (roles || []).map((role: any) => String(role.id || '')).filter(Boolean);
        }
        let membersQuery = db
          .from('organization_members')
          .select('user_id, membership_status, role_id')
          .eq('organization_id', orgId)
          .eq('membership_status', 'active');
        if (mode === 'admins') {
          if (adminRoleIds.length > 0) membersQuery = membersQuery.in('role_id', adminRoleIds);
          else membersQuery = membersQuery.in('role_id', ['__no_admin_role__']);
        }
        const { data: members, error: membersError } = await membersQuery.limit(mode === 'admins' ? 100 : 250);
        if (membersError) throw new Error('Unable to resolve workspace notification recipients.');
        for (const member of members || []) {
          if (member.user_id) recipientIds.add(String(member.user_id));
        }
        if (recipientIds.size === 0) {
          const { data: orgRow } = await db
            .from('organizations')
            .select('owner_user_id')
            .eq('id', orgId)
            .maybeSingle();
          if (orgRow?.owner_user_id) recipientIds.add(String(orgRow.owner_user_id));
        }
      }

      const rows = Array.from(recipientIds).map((uid) => ({
        organization_id: orgId,
        recipient_user_id: uid,
        notification_type: 'automation_alert',
        title: String(resolvedConfig.title || 'Automation notification').slice(0, 180),
        body: String(resolvedConfig.body || '').slice(0, 1000),
        entity_type: opportunityId ? 'opportunities' : contactId ? 'contacts' : 'workflows',
        entity_id: opportunityId || contactId || params.workflowId,
      }));

      if (rows.length > 0) {
        const { error: nErr } = await db.from('in_app_notifications').insert(rows);
        if (nErr) throw new Error(nErr.message);
      }

      const output = { notifiedCount: rows.length };
      await recordActionLog(db, {
        orgId,
        executionId,
        stepId,
        actionKey,
        targetEntityType: 'in_app_notifications',
        targetEntityId: params.workflowId,
        idempotencyKey,
        status: 'succeeded',
        requestSummary: resolvedConfig,
        responseSummary: output,
      });
      return { status: 'succeeded', output };
    }

    if (actionKey === 'send_email') {
      let recipientEmail = String(resolvedConfig.to || trigger.email || '').trim().toLowerCase();
      let contactRow: any = null;
      if (UUID_REGEX.test(contactId)) {
        const { data: c } = await db
          .from('contacts')
          .select('id, email, first_name, last_name, consent, consent_status')
          .eq('id', contactId)
          .eq('organization_id', orgId)
          .maybeSingle();
        contactRow = c;
        if (!recipientEmail && c?.email) {
          recipientEmail = String(c.email).trim().toLowerCase();
        }
      }
      if (!EMAIL_REGEX.test(recipientEmail)) {
        throw new Error('Cannot send email: contact does not have a valid email address.');
      }

      if (contactRow && contactRow.consent !== true && contactRow.consent_status !== 'opted_in') {
        throw new Error('Blocked: contact has not opted in for outbound email communication.');
      }

      const { data: suppressed } = await db
        .from('email_suppressions')
        .select('id')
        .eq('organization_id', orgId)
        .eq('email', recipientEmail)
        .maybeSingle();
      if (suppressed) {
        throw new Error('Blocked: recipient is on the organization email suppression list.');
      }

      const [{ data: profile }, { data: settings }] = await Promise.all([
        db.from('email_sender_profiles').select('*').eq('organization_id', orgId).maybeSingle(),
        db
          .from('platform_email_settings')
          .select('sending_domain, daily_limit, default_org_daily_limit, monthly_limit, default_org_monthly_limit, verified_at')
          .eq('id', true)
          .maybeSingle(),
      ]);
      if (!profile || !settings?.verified_at) {
        throw new Error('Email integration is not configured: set up an organization sender profile and verified sending domain.');
      }

      const subject = String(paddyDraft?.subject || resolvedConfig.subject || '').trim().slice(0, 180);
      const rawBodyHtml = String(paddyDraft?.bodyHtml || resolvedConfig.bodyHtml || resolvedConfig.body || '').trim();
      if (!subject || !rawBodyHtml) {
        throw new Error('Email subject and body are required.');
      }

      const unsubUrl = makeUnsubscribeUrl(orgId, recipientEmail);
      if (contactRow && !unsubUrl) {
        throw new Error('Unsubscribe signing configuration (PUBLIC_APP_URL / EMAIL_UNSUBSCRIBE_SECRET) is incomplete.');
      }

      const { data: reserved, error: reserveErr } = await db.rpc('reserve_email_quota', {
        p_organization_id: orgId,
        p_org_daily_limit: settings.default_org_daily_limit,
        p_platform_daily_limit: settings.daily_limit,
        p_org_monthly_limit: settings.default_org_monthly_limit,
        p_platform_monthly_limit: settings.monthly_limit,
      });
      if (reserveErr || typeof reserved !== 'string') {
        throw new Error('Email quota limit reached for this workspace or platform.');
      }

      const reservationId = reserved;
      try {
        const { data: resendKey, error: keyErr } = await db.rpc('get_platform_provider_secret', {
          p_provider_key: 'resend',
        });
        if (keyErr || typeof resendKey !== 'string' || !resendKey) {
          throw new Error('Central Resend email provider key is not configured.');
        }

        const emailHtml = unsubUrl
          ? `${rawBodyHtml}<p style="font-size:12px;color:#777;margin-top:24px"><a href="${unsubUrl}">Unsubscribe</a></p>`
          : rawBodyHtml;

        const resp = await fetchImpl('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${resendKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            from: `${profile.sender_name} <${profile.sender_email}>`,
            to: [recipientEmail],
            reply_to: profile.reply_to_email || undefined,
            subject,
            html: emailHtml,
            headers: unsubUrl
              ? { 'List-Unsubscribe': `<${unsubUrl}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' }
              : undefined,
          }),
          signal: AbortSignal.timeout(15_000),
        });
        const payload = (await resp.json().catch(() => ({}))) as { id?: string; message?: string };
        if (!resp.ok || !payload.id) {
          await db.rpc('finish_email_quota', { p_reservation_id: reservationId, p_status: 'failed' });
          throw new Error(payload.message || `Resend rejected the email (${resp.status}).`);
        }

        await db.rpc('finish_email_quota', { p_reservation_id: reservationId, p_status: 'sent' });
        await db.from('email_campaign_recipients').insert({
          organization_id: orgId,
          contact_id: contactRow?.id || null,
          email: recipientEmail,
          provider_message_id: payload.id,
          status: 'sent',
        });

        await db.from('crm_activities').insert({
          organization_id: orgId,
          contact_id: contactRow?.id || null,
          opportunity_id: UUID_REGEX.test(opportunityId) ? opportunityId : null,
          activity_type: 'email',
          title: `Automated email sent: ${subject}`,
          details: `Sent to ${recipientEmail} via Resend (${payload.id})`,
        });

        const output = {
          provider: 'resend',
          providerMessageId: payload.id,
          to: recipientEmail,
          subject,
        };
        await recordActionLog(db, {
          orgId,
          executionId,
          stepId,
          actionKey,
          targetEntityType: 'contacts',
          targetEntityId: contactRow?.id || recipientEmail,
          providerKey: 'resend',
          idempotencyKey,
          status: 'succeeded',
          requestSummary: { to: recipientEmail, subject },
          responseSummary: output,
        });
        return {
          status: 'succeeded',
          output,
          emittedEvent: {
            eventType: 'email.sent',
            entityType: 'contacts',
            entityId: contactRow?.id || recipientEmail,
            payload: {
              contactId: contactRow?.id || null,
              contactName: contactRow ? `${contactRow.first_name || ''} ${contactRow.last_name || ''}`.trim() || recipientEmail : recipientEmail,
              email: recipientEmail,
              subject,
              providerMessageId: payload.id,
            },
          },
        };
      } catch (sendErr) {
        await db.rpc('finish_email_quota', { p_reservation_id: reservationId, p_status: 'failed' });
        throw sendErr;
      }
    }

    if (actionKey === 'send_whatsapp') {
      const body = String(paddyDraft?.body || resolvedConfig.body || '').trim().slice(0, 4096);
      if (!body) throw new Error('WhatsApp message body is required.');

      const threadIdParam = String(resolvedConfig.threadId || trigger.threadId || '').trim();
      let thread: any = null;
      if (UUID_REGEX.test(threadIdParam)) {
        const { data } = await db
          .from('inbox_threads')
          .select('id, organization_id, channel, status, contact_id, external_thread_id')
          .eq('id', threadIdParam)
          .eq('organization_id', orgId)
          .maybeSingle();
        thread = data;
      } else if (UUID_REGEX.test(contactId)) {
        const { data } = await db
          .from('inbox_threads')
          .select('id, organization_id, channel, status, contact_id, external_thread_id')
          .eq('organization_id', orgId)
          .eq('contact_id', contactId)
          .eq('channel', 'whatsapp')
          .order('last_message_at', { ascending: false })
          .limit(1)
          .maybeSingle();
        thread = data;
      }

      if (!thread || thread.channel !== 'whatsapp') {
        throw new Error('No active WhatsApp conversation thread found for this contact.');
      }
      if (thread.status === 'opted_out') {
        throw new Error('Blocked: contact has opted out of WhatsApp messaging.');
      }

      const { data: contact } = await db
        .from('contacts')
        .select('id, whatsapp_phone_e164, consent, consent_status')
        .eq('id', thread.contact_id)
        .eq('organization_id', orgId)
        .maybeSingle();
      if (!contact?.whatsapp_phone_e164) {
        throw new Error('Contact does not have a verified WhatsApp phone number.');
      }
      if (contact.consent !== true && contact.consent_status !== 'opted_in') {
        throw new Error('Blocked: WhatsApp opt-in consent is not recorded for this contact.');
      }

      const { data: lastInbound } = await db
        .from('inbox_messages')
        .select('created_at')
        .eq('thread_id', thread.id)
        .eq('direction', 'inbound')
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      const lastInboundAt = lastInbound?.created_at ? new Date(lastInbound.created_at).getTime() : 0;
      if (!lastInboundAt || Date.now() - lastInboundAt > 24 * 60 * 60 * 1000) {
        throw new Error('WhatsApp 24-hour customer-service window is closed. Automated free-form WhatsApp replies require an inbound message within the last 24 hours.');
      }

      const { data: token, error: tokErr } = await db.rpc('get_provider_secret', {
        p_organization_id: orgId,
        p_provider_key: 'whatsapp_business',
      });
      if (tokErr || typeof token !== 'string' || !token) {
        throw new Error('WhatsApp Business integration is not connected for this workspace.');
      }

      const phoneNumberIdFromThread = String(thread.external_thread_id || '').split(':')[1] || '';
      const { data: mapping } = await db
        .from('whatsapp_phone_number_mappings')
        .select('phone_number_id')
        .eq('organization_id', orgId)
        .eq('phone_number_id', phoneNumberIdFromThread)
        .maybeSingle();
      if (!mapping?.phone_number_id) {
        throw new Error('WhatsApp phone number mapping is unavailable for this conversation.');
      }

      const version = process.env.META_GRAPH_API_VERSION || 'v24.0';
      const resp = await fetchImpl(`https://graph.facebook.com/${version}/${mapping.phone_number_id}/messages`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          recipient_type: 'individual',
          to: String(contact.whatsapp_phone_e164).replace(/[^0-9]/g, ''),
          type: 'text',
          text: { preview_url: false, body },
        }),
        signal: AbortSignal.timeout(15_000),
      });
      const payload = (await resp.json().catch(() => ({}))) as {
        messages?: Array<{ id?: string }>;
        error?: { message?: string };
      };
      const providerMsgId = payload.messages?.[0]?.id;
      if (!resp.ok || !providerMsgId) {
        throw new Error(payload.error?.message || `WhatsApp rejected the message (${resp.status}).`);
      }

      await db.from('inbox_messages').insert({
        organization_id: orgId,
        thread_id: thread.id,
        direction: 'outbound',
        sender_name: 'Automation Engine',
        body,
        delivery_status: 'sent_to_provider',
        provider_message_id: providerMsgId,
      });
      await db
        .from('inbox_threads')
        .update({ last_message_at: new Date().toISOString() })
        .eq('id', thread.id);

      const output = {
        provider: 'whatsapp_business',
        providerMessageId: providerMsgId,
        threadId: thread.id,
      };
      await recordActionLog(db, {
        orgId,
        executionId,
        stepId,
        actionKey,
        targetEntityType: 'inbox_threads',
        targetEntityId: thread.id,
        providerKey: 'whatsapp_business',
        idempotencyKey,
        status: 'succeeded',
        requestSummary: { threadId: thread.id, bodyLength: body.length },
        responseSummary: output,
      });
      return { status: 'succeeded', output };
    }

    throw new Error(`Unsupported automation action "${actionKey}".`);
  } catch (err: any) {
    await recordActionLog(db, {
      orgId,
      executionId,
      stepId,
      actionKey,
      targetEntityType: opportunityId ? 'opportunities' : contactId ? 'contacts' : null,
      targetEntityId: opportunityId || contactId || null,
      idempotencyKey,
      status: 'failed',
      requestSummary: resolvedConfig,
      responseSummary: {},
      errorMessage: err?.message || 'Action execution failed.',
    });
    throw err;
  }
}
