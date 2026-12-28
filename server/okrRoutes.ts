import crypto from 'node:crypto';
import type { Express, NextFunction, Response } from 'express';
import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  DailyDeliverable,
  DailyPerformanceReport,
  DeliverableExecutionStatus,
  InAppNotification,
  OkrKeyResult,
  OkrKpi,
  OkrObjective,
  PerformanceAppraisal,
  StaffProfileRecord,
} from '../src/types/dspSmart.ts';
import type { OpenAiTextClient } from './paddyArchitect.ts';
import {
  AI_FORECAST_LABEL,
  calculateDailyPerformanceScores,
  collectBiBusinessEvidence,
  computeAppraisalMetricsFromRecords,
  generateGoalExecutionPlanAi,
  generateManagementInsightsAi,
  regeneratePlanSectionAi,
  syncLiveKpisFromDb,
} from './okrPerformanceEngine.ts';
import {
  canUserAccessOrganizationDb,
  getAccessibleOrganizationsDb,
  getUserPermissionsForOrgDb,
  isMissingTableError,
  isUuid,
  recordAuditLogDb,
  resolveOrgRoleId,
} from './supabaseRepo.ts';
import { normalizeEnvValue } from './dataStore.ts';
import { checkMutationAllowedAndQuotaLive, incrementUsageCounterLive } from './trialEngine.ts';
import { sanitizeEvidenceItems, recordStaffActivityLog } from './staffPortalRoutes.ts';

type AuthMiddleware = (req: any, res: Response, next: NextFunction) => any;
type OrgAuthorizer = (
  req: any,
  res: Response,
  orgId: string,
  permission?: string | string[]
) => Promise<boolean>;

export interface OkrRoutesOptions {
  serviceDb: SupabaseClient | null;
  authAdminDb?: SupabaseClient | null;
  requireAuth: AuthMiddleware;
  assertOrgAccess: OrgAuthorizer;
  textClient?: OpenAiTextClient;
}

function getOrgId(req: any): string {
  return String(
    req.headers['x-organization-id'] ||
      req.query?.organizationId ||
      req.body?.organizationId ||
      ''
  ).trim();
}

function getValidatedOrgId(req: any): { orgId: string; mismatchError?: string } {
  const headerOrgId = String(req.headers['x-organization-id'] || '').trim();
  const queryOrgId = String(req.query?.organizationId || '').trim();
  const bodyOrgId = String(req.body?.organizationId || '').trim();
  const nonEmpty = [headerOrgId, queryOrgId, bodyOrgId].filter(Boolean);
  if (new Set(nonEmpty).size > 1) {
    return { orgId: '', mismatchError: 'Organization header does not match request workspace.' };
  }
  return { orgId: nonEmpty[0] || '' };
}

function todayIsoDate(): string {
  return new Date().toISOString().slice(0, 10);
}

function addDaysIso(baseDate: string, days: number): string {
  const dt = new Date(`${baseDate}T00:00:00Z`);
  if (Number.isNaN(dt.getTime())) return todayIsoDate();
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

function mapStaffRow(row: any): StaffProfileRecord {
  const firstName = String(row.first_name || '').trim();
  const lastName = String(row.last_name || '').trim();
  return {
    id: row.id,
    organizationId: row.organization_id,
    authUserId: row.auth_user_id || null,
    firstName,
    lastName,
    fullName: `${firstName} ${lastName}`.trim() || row.username || row.email,
    username: String(row.username || ''),
    email: String(row.email || ''),
    phone: String(row.phone || ''),
    department: String(row.department || 'Operations'),
    jobTitle: String(row.job_title || 'Team Member'),
    staffCode: row.staff_code || null,
    employmentStatus: row.employment_status || 'active',
    roleKey: row.role_key || 'client_staff',
    managerStaffId: row.manager_staff_id || null,
    startDate: row.start_date || null,
    avatarUrl: row.avatar_url || null,
    dailySuccessThreshold: Number(row.daily_success_threshold ?? 85),
    inviteStatus: row.invite_status || 'pending',
    lastInvitedAt: row.last_invited_at || null,
    passwordSetupRequired: Boolean(row.password_setup_required ?? true),
    bio: String(row.bio || ''),
    timezone: String(row.timezone || 'Africa/Lagos'),
    notificationPreferences:
      row.notification_preferences && typeof row.notification_preferences === 'object'
        ? row.notification_preferences
        : { tasks: true, deliverables: true, reviews: true },
    lastActiveAt: row.last_active_at || null,
    suspendedAt: row.suspended_at || null,
    suspendedReason: row.suspended_reason || null,
    createdAt: row.created_at || new Date().toISOString(),
  };
}

function mapObjectiveRow(row: any): OkrObjective {
  return {
    id: row.id,
    organizationId: row.organization_id,
    goalId: row.goal_id,
    title: row.title,
    description: row.description || '',
    timeframeLabel: row.timeframe_label || '90 days',
    startsOn: row.starts_on || null,
    dueOn: row.due_on || null,
    status: row.status || 'draft',
    aiGenerated: Boolean(row.ai_generated),
    evidenceMode: row.evidence_mode || 'evidence_based',
    evidenceSummary: row.evidence_summary || {
      evidenceMode: row.evidence_mode || 'evidence_based',
      hasSufficientHistoricalData: false,
      modulesAnalyzed: [],
      metricsAvailable: [],
      metricsUnavailable: [],
      assumptionsMade: [],
      additionalInformationRequired: [],
    },
    forecastAssumptions: row.forecast_assumptions || null,
    approvedBy: row.approved_by || null,
    approvedAt: row.approved_at || null,
    createdAt: row.created_at || new Date().toISOString(),
  };
}

function mapKrRow(row: any): OkrKeyResult {
  return {
    id: row.id,
    organizationId: row.organization_id,
    goalId: row.goal_id,
    objectiveId: row.objective_id,
    title: row.title,
    description: row.description || '',
    baselineValue:
      row.baseline_value === null || row.baseline_value === undefined
        ? null
        : Number(row.baseline_value),
    baselineStatus: row.baseline_status || 'unknown',
    targetValue: Number(row.target_value || 0),
    currentValue: Number(row.current_value || 0),
    unit: row.unit || 'count',
    measurementMethod: row.measurement_method || '',
    dataSource: row.data_source || 'manual',
    reportingFrequency: row.reporting_frequency || 'weekly',
    startsOn: row.starts_on || null,
    dueOn: row.due_on || null,
    ownerStaffId: row.owner_staff_id || null,
    supportingStaffIds: Array.isArray(row.supporting_staff_ids) ? row.supporting_staff_ids : [],
    progressPercent: Number(row.progress_percent || 0),
    status: row.status || 'draft',
    planApprovalStatus: row.plan_approval_status || 'draft',
  };
}

function mapKpiRow(row: any): OkrKpi {
  return {
    id: row.id,
    organizationId: row.organization_id,
    goalId: row.goal_id,
    keyResultId: row.key_result_id,
    name: row.name,
    description: row.description || '',
    unit: row.unit || 'count',
    baselineValue:
      row.baseline_value === null || row.baseline_value === undefined
        ? null
        : Number(row.baseline_value),
    baselineStatus: row.baseline_status || 'unknown',
    targetValue: Number(row.target_value || 0),
    currentValue: Number(row.current_value || 0),
    reportingFrequency: row.reporting_frequency || 'daily',
    ownerStaffId: row.owner_staff_id || null,
    measurementSourceType: row.measurement_source_type || 'manual_reported',
    measurementQueryKey: row.measurement_query_key || null,
    successThreshold: Number(row.success_threshold ?? 85),
    lastSyncedAt: row.last_synced_at || null,
  };
}

function mapDeliverableRow(row: any): DailyDeliverable {
  return {
    id: row.id,
    organizationId: row.organization_id,
    goalId: row.goal_id,
    objectiveId: row.objective_id || null,
    keyResultId: row.key_result_id || null,
    kpiId: row.kpi_id || null,
    assignedStaffId: row.assigned_staff_id || null,
    title: row.title,
    instructions: row.instructions || '',
    expectedOutput: row.expected_output || '',
    successCriteria: Array.isArray(row.success_criteria) ? row.success_criteria : [],
    dueDate: row.due_date || todayIsoDate(),
    dueTime: row.due_time || null,
    priority: row.priority || 'medium',
    weightPoints: Number(row.weight_points ?? 10),
    requiresEvidence: Boolean(row.requires_evidence),
    expectedKrContribution: row.expected_kr_contribution || '',
    planStatus: row.plan_status || 'draft',
    executionStatus: row.execution_status || 'pending',
    reviewStatus: row.review_status || 'unreported',
    completionRatio: Number(row.completion_ratio ?? 0),
    staffNotes: row.staff_notes || '',
    blockerReason: row.blocker_reason || '',
    clarificationRequest: row.clarification_request || '',
    evidenceItems: Array.isArray(row.evidence_items) ? row.evidence_items : [],
    submittedAt: row.submitted_at || null,
    reviewedAt: row.reviewed_at || null,
    reviewFeedback: row.review_feedback || '',
    aiGenerated: Boolean(row.ai_generated),
  };
}

function mapReportRow(row: any): DailyPerformanceReport {
  return {
    id: row.id,
    organizationId: row.organization_id,
    staffId: row.staff_id,
    reportDate: row.report_date,
    expectedThreshold: Number(row.expected_threshold ?? 85),
    totalAssignedWeight: Number(row.total_assigned_weight ?? 0),
    reportedScore: Number(row.reported_score ?? 0),
    verifiedScore:
      row.verified_score === null || row.verified_score === undefined
        ? null
        : Number(row.verified_score),
    approvedScore:
      row.approved_score === null || row.approved_score === undefined
        ? null
        : Number(row.approved_score),
    deliverablesSnapshot: Array.isArray(row.deliverables_snapshot)
      ? row.deliverables_snapshot
      : [],
    completedCount: Number(row.completed_count ?? 0),
    partialCount: Number(row.partial_count ?? 0),
    incompleteCount: Number(row.incomplete_count ?? 0),
    blockedCount: Number(row.blocked_count ?? 0),
    summaryNotes: row.summary_notes || '',
    assistanceRequested: row.assistance_requested || '',
    evidenceSummary: Array.isArray(row.evidence_summary) ? row.evidence_summary : [],
    status: row.status || 'submitted',
    revisionNumber: Number(row.revision_number ?? 1),
    previousReportId: row.previous_report_id || null,
    submittedAt: row.submitted_at || row.created_at || new Date().toISOString(),
    reviewedBy: row.reviewed_by || null,
    reviewedAt: row.reviewed_at || null,
    reviewNotes: row.review_notes || '',
  };
}

function mapAppraisalRow(row: any): PerformanceAppraisal {
  return {
    id: row.id,
    organizationId: row.organization_id,
    staffId: row.staff_id,
    reviewerUserId: row.reviewer_user_id || null,
    periodLabel: row.period_label,
    periodStart: row.period_start,
    periodEnd: row.period_end,
    deliverableCompletionRate: Number(row.deliverable_completion_rate ?? 0),
    avgDailyReportedScore: Number(row.avg_daily_reported_score ?? 0),
    avgDailyApprovedScore: Number(row.avg_daily_approved_score ?? 0),
    daysMeetingThreshold: Number(row.days_meeting_threshold ?? 0),
    totalReportingDays: Number(row.total_reporting_days ?? 0),
    blockedIncidents: Number(row.blocked_incidents ?? 0),
    krContributionSummary: Array.isArray(row.kr_contribution_summary)
      ? row.kr_contribution_summary
      : [],
    kpiSummary: Array.isArray(row.kpi_summary) ? row.kpi_summary : [],
    qualityScore: Number(row.quality_score ?? 0),
    timelinessScore: Number(row.timeliness_score ?? 0),
    consistencyScore: Number(row.consistency_score ?? 0),
    initiativeScore: Number(row.initiative_score ?? 0),
    collaborationScore: Number(row.collaboration_score ?? 0),
    overallRating: Number(row.overall_rating ?? 0),
    managerNotes: row.manager_notes || '',
    recommendedAction: row.recommended_action || 'none',
    salaryReviewStatus: row.salary_review_status || 'not_applicable',
    salaryReviewNotes: row.salary_review_notes || '',
    aiEvidenceSummary: row.ai_evidence_summary || null,
    status: row.status || 'draft',
    approvedBy: row.approved_by || null,
    approvedAt: row.approved_at || null,
    createdAt: row.created_at || new Date().toISOString(),
  };
}

function mapNotificationRow(row: any): InAppNotification {
  return {
    id: row.id,
    organizationId: row.organization_id,
    recipientUserId: row.recipient_user_id || null,
    staffId: row.staff_id || null,
    notificationType: row.notification_type,
    title: row.title,
    body: row.body || '',
    entityType: row.entity_type || null,
    entityId: row.entity_id || null,
    isRead: Boolean(row.is_read),
    readAt: row.read_at || null,
    createdAt: row.created_at || new Date().toISOString(),
  };
}

async function insertNotification(
  db: SupabaseClient,
  params: {
    organizationId: string;
    recipientUserId?: string | null;
    staffId?: string | null;
    notificationType: string;
    title: string;
    body: string;
    entityType?: string;
    entityId?: string;
  }
) {
  if (!isUuid(params.recipientUserId) && !isUuid(params.staffId)) return;
  try {
    await db.from('in_app_notifications').insert({
      organization_id: params.organizationId,
      recipient_user_id: isUuid(params.recipientUserId) ? params.recipientUserId : null,
      staff_id: isUuid(params.staffId) ? params.staffId : null,
      notification_type: params.notificationType,
      title: params.title,
      body: params.body,
      entity_type: params.entityType || null,
      entity_id: params.entityId || null,
    });
  } catch {
    // Non-blocking notification insert
  }
}

function hashInviteToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

function generateRawInviteToken(): string {
  return crypto.randomBytes(32).toString('base64url');
}

function resolveCanonicalAppOrigin(): string {
  const candidates = [
    normalizeEnvValue(process.env.APP_URL),
    normalizeEnvValue(process.env.FRONTEND_URL),
  ].filter(Boolean);
  for (const raw of candidates) {
    try {
      const parsed = new URL(raw);
      const isLocal = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
      if (parsed.protocol === 'https:' || isLocal) {
        return parsed.origin;
      }
    } catch {
      // skip invalid URL
    }
  }
  return 'http://localhost:3000';
}

function isValidStaffEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/i.test(email) && email.length <= 254;
}

function isMissingRpcError(error: any): boolean {
  const code = String(error?.code || '');
  const msg = String(error?.message || '').toLowerCase();
  return code === '42883' || code === 'PGRST202' || msg.includes('could not find the function');
}

function mapStaffAccessInvitation(row: any) {
  const nowMs = Date.now();
  const expiresMs = row.expires_at ? new Date(row.expires_at).getTime() : 0;
  const effectiveStatus =
    row.status === 'pending' && expiresMs > 0 && expiresMs <= nowMs ? 'expired' : row.status;
  return {
    id: row.id,
    staffId: row.staff_id,
    organizationId: row.organization_id,
    email: row.email,
    status: effectiveStatus,
    expiresAt: row.expires_at,
    lastGeneratedAt: row.last_generated_at || row.created_at,
    acceptedAt: row.accepted_at || null,
    revokedAt: row.revoked_at || null,
  };
}

async function callerHasAnyOrgPermission(
  db: SupabaseClient,
  req: any,
  orgId: string,
  perms: string[]
): Promise<boolean> {
  if (req.isPlatformAdmin) return true;
  const userPerms = await getUserPermissionsForOrgDb(
    db,
    req.user,
    orgId,
    Boolean(req.isPlatformAdmin)
  );
  if (userPerms.includes('*')) return true;
  return perms.some((p) => userPerms.includes(p));
}

async function callerHasStrictPermission(
  db: SupabaseClient,
  req: any,
  orgId: string,
  perm: string
): Promise<boolean> {
  if (req.isPlatformAdmin) return true;
  const userPerms = await getUserPermissionsForOrgDb(
    db,
    req.user,
    orgId,
    Boolean(req.isPlatformAdmin)
  );
  return userPerms.includes('*') || userPerms.includes(perm);
}

function mapMembershipRoleToStaffRoleKey(
  roleKey?: string | null
): 'client_owner' | 'client_admin' | 'client_manager' | 'client_staff' {
  const key = String(roleKey || '').toLowerCase();
  if (key === 'org_owner' || key === 'client_owner' || key === 'agency_owner') {
    return 'client_owner';
  }
  if (key === 'org_admin' || key === 'client_admin' || key === 'agency_admin') {
    return 'client_admin';
  }
  if (key === 'org_manager' || key === 'client_manager' || key === 'team_lead') {
    return 'client_manager';
  }
  return 'client_staff';
}

function staffJobTitleForRoleKey(roleKey: string): string {
  if (roleKey === 'client_owner') return 'Workspace Owner';
  if (roleKey === 'client_admin') return 'Workspace Admin';
  if (roleKey === 'client_manager') return 'Manager';
  return 'Team Member';
}

function splitFullNameParts(fullName: string, email: string): { firstName: string; lastName: string } {
  const cleanName = String(fullName || '').trim();
  if (cleanName) {
    const parts = cleanName.split(/\s+/).filter(Boolean);
    if (parts.length >= 2) {
      return { firstName: parts[0], lastName: parts.slice(1).join(' ') };
    }
    return { firstName: parts[0], lastName: 'Member' };
  }
  const local = String(email || '').split('@')[0] || 'team';
  const emailParts = local.split(/[._-]+/).filter(Boolean);
  const first = emailParts[0]
    ? emailParts[0].charAt(0).toUpperCase() + emailParts[0].slice(1)
    : 'Team';
  const last = emailParts[1]
    ? emailParts[1].charAt(0).toUpperCase() + emailParts[1].slice(1)
    : 'Member';
  return { firstName: first, lastName: last };
}

async function emitStaffLifecycleWorkflowEvent(
  db: SupabaseClient,
  organizationId: string,
  eventType: 'staff.invitation_created' | 'staff.member_joined',
  staffId: string,
  payload: Record<string, any>
): Promise<void> {
  try {
    const { emitWorkflowEvent } = await import('./automationEngine.ts');
    await emitWorkflowEvent({
      db,
      orgId: organizationId,
      eventType,
      entityType: 'staff_profiles',
      entityId: staffId,
      payload: { ...payload, staffId },
      idempotencyKey: eventType + ':' + staffId + ':' + String(payload.invitationId || payload.joinedAt || Date.now()),
      runImmediately: true,
    });
  } catch {
    // Invitations and onboarding must never fail because an optional automation event could not be queued.
  }
}
function generateUniqueOrgUsername(
  firstName: string,
  lastName: string,
  email: string,
  usedUsernames: Set<string>
): string {
  const emailLocal = String(email || '').split('@')[0] || '';
  const rawBase =
    `${firstName}.${lastName}`.toLowerCase().replace(/[^a-z0-9._-]+/g, '') ||
    emailLocal.toLowerCase().replace(/[^a-z0-9._-]+/g, '') ||
    'staff.member';
  const base = rawBase.length >= 2 ? rawBase.slice(0, 56) : `u.${rawBase}`.slice(0, 56);
  if (!usedUsernames.has(base)) {
    usedUsernames.add(base);
    return base;
  }
  for (let i = 2; i <= 999; i += 1) {
    const candidate = `${base.slice(0, 52)}.${i}`;
    if (!usedUsernames.has(candidate)) {
      usedUsernames.add(candidate);
      return candidate;
    }
  }
  const fallback = `${base.slice(0, 48)}.${crypto.randomBytes(2).toString('hex')}`;
  usedUsernames.add(fallback);
  return fallback;
}

async function findAuthUserByEmail(
  authAdmin: SupabaseClient | null | undefined,
  email: string
): Promise<any | null> {
  if (!authAdmin?.auth?.admin || typeof authAdmin.auth.admin.listUsers !== 'function') {
    return null;
  }
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (!cleanEmail) return null;

  const perPage = 200;
  for (let page = 1; page <= 25; page += 1) {
    const listed = await authAdmin.auth.admin.listUsers({ page, perPage });
    const users = listed?.data?.users || [];
    const matched = users.find(
      (u: any) => String(u?.email || '').trim().toLowerCase() === cleanEmail
    );
    if (matched?.id) return matched;
    if (users.length < perPage) break;
  }
  return null;
}

async function lookupUserProfilesByIds(
  db: SupabaseClient,
  ids: string[]
): Promise<{
  map: Map<string, { id: string; email: string; full_name?: string; status?: string }>;
  error: any | null;
}> {
  const map = new Map<string, { id: string; email: string; full_name?: string; status?: string }>();
  const uniqueIds = Array.from(new Set(ids.filter((id) => isUuid(id))));
  if (uniqueIds.length === 0) return { map, error: null };

  const baseQuery = db.from('user_profiles').select('id, email, full_name, status') as any;
  if (typeof baseQuery.in === 'function') {
    const { data, error } = await baseQuery.in('id', uniqueIds);
    if (error) return { map, error };
    for (const row of data || []) {
      if (row?.id) map.set(row.id, row);
    }
    return { map, error: null };
  }

  for (const uid of uniqueIds) {
    const { data, error } = await db
      .from('user_profiles')
      .select('id, email, full_name, status')
      .eq('id', uid)
      .maybeSingle();
    if (error) return { map, error };
    if (data?.id) map.set(data.id, data);
  }
  return { map, error: null };
}

/**
 * Safely reconciles unlinked staff_profiles rows (`auth_user_id IS NULL`) within ONE
 * organization when a verified active membership in `organization_members` or an
 * accepted `staff_access_invitations` row exists for the same email in that same org.
 * Never activates deactivated rows and never guesses across tenants.
 */
async function reconcileLinkedOrgStaffProfiles(
  db: SupabaseClient,
  orgId: string
): Promise<{ linkedCount: number; error: any | null }> {
  const { data: staffRows, error: staffErr } = await db
    .from('staff_profiles')
    .select('id, organization_id, auth_user_id, email, employment_status, invite_status')
    .eq('organization_id', orgId);

  if (staffErr) {
    return { linkedCount: 0, error: staffErr };
  }

  const rows = staffRows || [];
  const unlinkedRows = rows.filter(
    (row: any) =>
      !row.auth_user_id &&
      row.employment_status !== 'deactivated' &&
      row.invite_status !== 'deactivated'
  );
  if (unlinkedRows.length === 0) {
    return { linkedCount: 0, error: null };
  }

  const linkedUserIdsInOrg = new Set<string>(
    rows.map((r: any) => String(r.auth_user_id || '').trim()).filter(Boolean)
  );

  const [memRes, invRes] = await Promise.all([
    db
      .from('organization_members')
      .select('id, user_id, membership_status')
      .eq('organization_id', orgId),
    db
      .from('staff_access_invitations')
      .select('id, staff_id, email, status, accepted_user_id')
      .eq('organization_id', orgId),
  ]);

  const activeMembers = (memRes.data || []).filter(
    (m: any) => m?.membership_status === 'active' && isUuid(m?.user_id)
  );
  const activeMemberIds = activeMembers.map((m: any) => String(m.user_id));

  const activeEmailToUserId = new Map<string, string>();
  if (activeMemberIds.length > 0) {
    const { map: profilesMap } = await lookupUserProfilesByIds(db, activeMemberIds);
    for (const member of activeMembers) {
      const uid = String(member.user_id);
      const profile = profilesMap.get(uid);
      const cleanEmail = String(profile?.email || '').trim().toLowerCase();
      if (cleanEmail && !activeEmailToUserId.has(cleanEmail)) {
        activeEmailToUserId.set(cleanEmail, uid);
      }
    }
  }

  const acceptedStaffToUserId = new Map<string, string>();
  for (const inv of invRes.data || []) {
    if (inv?.status === 'accepted' && isUuid(inv?.staff_id) && isUuid(inv?.accepted_user_id)) {
      acceptedStaffToUserId.set(String(inv.staff_id), String(inv.accepted_user_id));
    }
  }

  let linkedCount = 0;
  for (const row of unlinkedRows) {
    const cleanEmail = String(row.email || '').trim().toLowerCase();
    const candidateUserId =
      (cleanEmail ? activeEmailToUserId.get(cleanEmail) : undefined) ||
      acceptedStaffToUserId.get(String(row.id));
    if (!candidateUserId || linkedUserIdsInOrg.has(candidateUserId)) {
      continue;
    }

    const patch: Record<string, any> = {
      auth_user_id: candidateUserId,
      invite_status: 'active',
      password_setup_required: false,
    };
    if (!row.employment_status || row.employment_status === 'invited') {
      patch.employment_status = 'active';
    }

    const { error: updateErr } = await db
      .from('staff_profiles')
      .update(patch)
      .eq('id', row.id)
      .eq('organization_id', orgId);

    if (!updateErr) {
      linkedUserIdsInOrg.add(candidateUserId);
      linkedCount += 1;
    }
  }

  return { linkedCount, error: null };
}

interface StaffReconcileCandidate {
  kind: 'link_existing_staff' | 'create_from_member';
  userId: string;
  staffId?: string;
  email: string;
  fullName: string;
  orgRoleKey: string;
  mappedStaffRoleKey: 'client_owner' | 'client_admin' | 'client_manager' | 'client_staff';
}

async function computeOrgStaffReconciliationCandidates(
  db: SupabaseClient,
  orgId: string,
  authAdmin?: SupabaseClient | null
): Promise<{
  candidates: StaffReconcileCandidate[];
  unlinkedStaffCount: number;
  missingMemberCount: number;
  error: string | null;
}> {
  const [staffRes, memRes, rolesRes, invRes] = await Promise.all([
    db.from('staff_profiles').select('*').eq('organization_id', orgId),
    db
      .from('organization_members')
      .select('id, user_id, role_id, membership_status')
      .eq('organization_id', orgId),
    db.from('organization_roles').select('id, role_key').eq('organization_id', orgId),
    db
      .from('staff_access_invitations')
      .select('id, staff_id, email, status, accepted_user_id')
      .eq('organization_id', orgId),
  ]);

  const queryErr = staffRes.error || memRes.error;
  if (queryErr) {
    return {
      candidates: [],
      unlinkedStaffCount: 0,
      missingMemberCount: 0,
      error: queryErr.message || 'Unable to inspect workspace members and staff.',
    };
  }

  const staffRows = staffRes.data || [];
  const roleKeyById = new Map<string, string>();
  for (const r of rolesRes.data || []) {
    if (r?.id) roleKeyById.set(String(r.id), String(r.role_key || 'client_staff'));
  }

  const activeMembers = (memRes.data || []).filter(
    (m: any) => m?.membership_status === 'active' && isUuid(m?.user_id)
  );
  const memberUserIds = activeMembers.map((m: any) => String(m.user_id));
  const { map: profilesMap, error: profileErr } = await lookupUserProfilesByIds(db, memberUserIds);
  if (profileErr) {
    return {
      candidates: [],
      unlinkedStaffCount: 0,
      missingMemberCount: 0,
      error: profileErr.message || 'Unable to inspect member profiles.',
    };
  }

  const memberMetaByUserId = new Map<
    string,
    { email: string; fullName: string; orgRoleKey: string }
  >();
  const emailToMemberUserId = new Map<string, string>();

  for (const m of activeMembers) {
    const uid = String(m.user_id);
    let profile = profilesMap.get(uid);
    let email = String(profile?.email || '').trim().toLowerCase();
    let fullName = String(profile?.full_name || '').trim();

    if ((!email || !fullName) && authAdmin?.auth?.admin && typeof authAdmin.auth.admin.getUserById === 'function') {
      try {
        const authRes = await authAdmin.auth.admin.getUserById(uid);
        const authUser = authRes?.data?.user;
        if (authUser) {
          if (!email) email = String(authUser.email || '').trim().toLowerCase();
          if (!fullName) {
            fullName = String(authUser.user_metadata?.full_name || authUser.user_metadata?.name || '').trim();
          }
        }
      } catch {
        // non-fatal auth metadata lookup fallback
      }
    }

    const orgRoleKey = roleKeyById.get(String(m.role_id || '')) || 'client_staff';
    memberMetaByUserId.set(uid, { email, fullName, orgRoleKey });
    if (email && !emailToMemberUserId.has(email)) {
      emailToMemberUserId.set(email, uid);
    }
  }

  const linkedAuthIds = new Set<string>(
    staffRows.map((s: any) => String(s.auth_user_id || '').trim()).filter(Boolean)
  );
  const staffByEmail = new Map<string, any>();
  for (const s of staffRows) {
    const cleanEmail = String(s.email || '').trim().toLowerCase();
    if (cleanEmail && !staffByEmail.has(cleanEmail)) {
      staffByEmail.set(cleanEmail, s);
    }
  }

  const acceptedStaffToUserId = new Map<string, string>();
  for (const inv of invRes.data || []) {
    if (inv?.status === 'accepted' && isUuid(inv?.staff_id) && isUuid(inv?.accepted_user_id)) {
      acceptedStaffToUserId.set(String(inv.staff_id), String(inv.accepted_user_id));
    }
  }

  const candidates: StaffReconcileCandidate[] = [];
  let unlinkedStaffCount = 0;
  let missingMemberCount = 0;
  const scheduledUserIds = new Set<string>();

  for (const s of staffRows) {
    if (s.auth_user_id || s.employment_status === 'deactivated' || s.invite_status === 'deactivated') {
      continue;
    }
    const cleanEmail = String(s.email || '').trim().toLowerCase();
    const matchedUid =
      (cleanEmail ? emailToMemberUserId.get(cleanEmail) : undefined) ||
      acceptedStaffToUserId.get(String(s.id));
    if (matchedUid && !linkedAuthIds.has(matchedUid) && !scheduledUserIds.has(matchedUid)) {
      const meta = memberMetaByUserId.get(matchedUid);
      const orgRoleKey = meta?.orgRoleKey || String(s.role_key || 'client_staff');
      candidates.push({
        kind: 'link_existing_staff',
        userId: matchedUid,
        staffId: s.id,
        email: cleanEmail || meta?.email || '',
        fullName: `${s.first_name || ''} ${s.last_name || ''}`.trim() || meta?.fullName || cleanEmail,
        orgRoleKey,
        mappedStaffRoleKey: mapMembershipRoleToStaffRoleKey(orgRoleKey),
      });
      scheduledUserIds.add(matchedUid);
      unlinkedStaffCount += 1;
    }
  }

  for (const m of activeMembers) {
    const uid = String(m.user_id);
    if (linkedAuthIds.has(uid) || scheduledUserIds.has(uid)) continue;
    const meta = memberMetaByUserId.get(uid);
    if (!meta?.email) continue;
    if (staffByEmail.has(meta.email)) continue;

    candidates.push({
      kind: 'create_from_member',
      userId: uid,
      email: meta.email,
      fullName: meta.fullName || meta.email,
      orgRoleKey: meta.orgRoleKey,
      mappedStaffRoleKey: mapMembershipRoleToStaffRoleKey(meta.orgRoleKey),
    });
    scheduledUserIds.add(uid);
    missingMemberCount += 1;
  }

  return { candidates, unlinkedStaffCount, missingMemberCount, error: null };
}

export function registerOkrRoutes(app: Express, options: OkrRoutesOptions) {
  const { requireAuth, assertOrgAccess, textClient } = options;

  const getDb = (req: any): SupabaseClient | null =>
    options.serviceDb !== undefined ? options.serviceDb : req.dbClient || null;

  const getAuthAdmin = (req: any): SupabaseClient | null =>
    options.authAdminDb !== undefined ? options.authAdminDb : getDb(req);

  // ---------------------------------------------------------------------------
  // 1. WORKSPACE OKR SUMMARY
  // ---------------------------------------------------------------------------
  app.get('/api/bi/okr/workspace-summary', requireAuth, async (req: any, res, next) => {
    try {
      const db = getDb(req);
      if (!db) return res.status(503).json({ error: 'Database unavailable.' });
      const { orgId, mismatchError } = getValidatedOrgId(req);
      if (mismatchError) return res.status(400).json({ error: mismatchError });
      if (!orgId || orgId === 'all' || !isUuid(orgId)) {
        return res.status(400).json({ error: 'Select a specific workspace.' });
      }
      if (
        !(await assertOrgAccess(req, res, orgId, [
          'reports.read',
          'okr.read',
          'okr.self',
          'org.manage',
        ]))
      ) {
        return;
      }

      const canViewOrgWide = await callerHasAnyOrgPermission(db, req, orgId, [
        'reports.read',
        'okr.read',
        'okr.review',
        'org.manage',
      ]);

      if (canViewOrgWide) {
        const reconciliation = await reconcileLinkedOrgStaffProfiles(db, orgId);
        if (reconciliation.error) {
          return res.status(503).json({
            error: reconciliation.error.message || 'Unable to reconcile workspace staff records.',
            ...(isMissingTableError(reconciliation.error) ? { migrationRequired: true } : {}),
          });
        }
      }

      const { data: myStaffRow, error: myStaffErr } = await db
        .from('staff_profiles')
        .select('*')
        .eq('organization_id', orgId)
        .eq('auth_user_id', req.user.id)
        .maybeSingle();

      if (myStaffErr) {
        return res.status(503).json({
          error: myStaffErr.message || 'Unable to load your workspace staff profile.',
          ...(isMissingTableError(myStaffErr) ? { migrationRequired: true } : {}),
        });
      }

      if (['deactivated', 'suspended'].includes(String(myStaffRow?.employment_status || '')) && !canViewOrgWide) {
        return res
          .status(403)
          .json({ error: 'Your staff access for this workspace has been deactivated.' });
      }
      const activeMyStaffRow =
        myStaffRow && !['deactivated', 'suspended'].includes(String(myStaffRow.employment_status || '')) ? myStaffRow : null;

      const [goalsRes, objRes, krRes, kpiRes, delivRes, staffRes, notifRes] = await Promise.all([
        db.from('business_goals').select('*, business_goal_actions(*)').eq('organization_id', orgId),
        db.from('okr_objectives').select('*').eq('organization_id', orgId),
        db.from('okr_key_results').select('*').eq('organization_id', orgId),
        db.from('okr_kpis').select('*').eq('organization_id', orgId),
        canViewOrgWide
          ? db.from('daily_deliverables').select('*').eq('organization_id', orgId)
          : activeMyStaffRow
          ? db
              .from('daily_deliverables')
              .select('*')
              .eq('organization_id', orgId)
              .eq('assigned_staff_id', activeMyStaffRow.id)
              .eq('plan_status', 'approved')
          : Promise.resolve({ data: [], error: null }),
        canViewOrgWide
          ? db.from('staff_profiles').select('*').eq('organization_id', orgId).order('created_at')
          : Promise.resolve({ data: activeMyStaffRow ? [activeMyStaffRow] : [], error: null }),
        db
          .from('in_app_notifications')
          .select('*')
          .eq('organization_id', orgId)
          .eq('recipient_user_id', req.user.id)
          .order('created_at', { ascending: false })
          .limit(20),
      ]);

      const coreErrors = [
        goalsRes.error,
        objRes.error,
        krRes.error,
        kpiRes.error,
        delivRes.error,
        staffRes.error,
      ].filter(Boolean);

      const missingErr = coreErrors.find((e) => isMissingTableError(e));
      if (missingErr) {
        return res.status(503).json({
          error: 'OKR and staff performance database tables require migration.',
          migrationRequired: true,
        });
      }
      if (coreErrors.length > 0) {
        return res.status(503).json({
          error:
            coreErrors[0]?.message ||
            'Unable to load workspace execution summary and staff directory.',
        });
      }

      // Non-management staff receive organization-wide goal headlines, but only their
      // own assigned OKRs, KPIs, deliverables and staff profile. Never serialize the
      // full workspace execution dataset to a staff-only account.
      const rawKeyResults = krRes.data || [];
      const rawObjectives = objRes.data || [];
      const rawKpis = kpiRes.data || [];
      const visibleKeyResults = canViewOrgWide
        ? rawKeyResults
        : activeMyStaffRow
          ? rawKeyResults.filter((kr: any) =>
              kr.owner_staff_id === activeMyStaffRow.id ||
              (Array.isArray(kr.supporting_staff_ids) && kr.supporting_staff_ids.includes(activeMyStaffRow.id)))
          : [];
      const visibleKrIds = new Set(visibleKeyResults.map((kr: any) => kr.id));
      const visibleObjectiveIds = new Set(visibleKeyResults.map((kr: any) => kr.objective_id).filter(Boolean));
      const visibleObjectives = canViewOrgWide
        ? rawObjectives
        : rawObjectives.filter((objective: any) => visibleObjectiveIds.has(objective.id));
      const visibleKpis = canViewOrgWide
        ? rawKpis
        : rawKpis.filter((kpi: any) =>
            (kpi.assigned_staff_id && activeMyStaffRow && kpi.assigned_staff_id === activeMyStaffRow.id) ||
            (kpi.key_result_id && visibleKrIds.has(kpi.key_result_id)));

      res.json({
        canManagePlans: await callerHasAnyOrgPermission(db, req, orgId, ['org.manage']),
        canReviewPerformance: await callerHasAnyOrgPermission(db, req, orgId, [
          'org.manage',
          'okr.review',
          'approvals.review',
        ]),
        canManageStaff: await callerHasAnyOrgPermission(db, req, orgId, [
          'org.manage',
          'staff.manage',
          'team.manage',
        ]),
        canApproveSalary: await callerHasStrictPermission(db, req, orgId, 'salary.approve'),
        myStaffProfile: activeMyStaffRow ? mapStaffRow(activeMyStaffRow) : null,
        goals: goalsRes.data || [],
        objectives: visibleObjectives.map(mapObjectiveRow),
        keyResults: visibleKeyResults.map(mapKrRow),
        kpis: visibleKpis.map(mapKpiRow),
        deliverables: (delivRes.data || []).map(mapDeliverableRow),
        staff: (staffRes.data || []).map(mapStaffRow),
        notifications: (notifRes.data || []).map(mapNotificationRow),
      });
    } catch (err) {
      next(err);
    }
  });

  // ---------------------------------------------------------------------------
  // 2. AI EXECUTION PLAN GENERATION, REGENERATION, EDITING & HUMAN APPROVAL
  // ---------------------------------------------------------------------------
  async function persistDraftPlanForGoal(params: {
    db: SupabaseClient;
    orgId: string;
    goal: any;
    actorUserId: string;
    plan: Awaited<ReturnType<typeof generateGoalExecutionPlanAi>>;
    evidence: any;
  }) {
    const { db, orgId, goal, actorUserId, plan, evidence } = params;
    const baseDate = goal.starts_on || todayIsoDate();

    // Clean only draft unapproved records for this goal
    await db
      .from('daily_deliverables')
      .delete()
      .eq('organization_id', orgId)
      .eq('goal_id', goal.id)
      .eq('plan_status', 'draft');
    await db
      .from('okr_objectives')
      .delete()
      .eq('organization_id', orgId)
      .eq('goal_id', goal.id)
      .eq('status', 'draft');

    await db
      .from('business_goals')
      .update({
        objective_statement: plan.objective.title,
        ai_execution_mode: plan.evidenceMode,
        ai_evidence_summary: evidence,
        ai_forecast_data: plan.forecastData,
        plan_status: 'draft',
      })
      .eq('id', goal.id)
      .eq('organization_id', orgId);

    const { data: objRow, error: objErr } = await db
      .from('okr_objectives')
      .insert({
        organization_id: orgId,
        goal_id: goal.id,
        title: plan.objective.title,
        description: plan.objective.description,
        timeframe_label: plan.objective.timeframeLabel,
        starts_on: goal.starts_on || baseDate,
        due_on: goal.due_on || null,
        status: 'draft',
        ai_generated: true,
        evidence_mode: plan.evidenceMode,
        evidence_summary: evidence,
        forecast_assumptions: plan.forecastData,
        created_by: actorUserId,
      })
      .select('*')
      .single();
    if (objErr || !objRow) {
      throw new Error(objErr?.message || 'Could not save generated objective.');
    }

    const insertedKrs: any[] = [];
    for (const kr of plan.keyResults) {
      const { data: krRow, error: krErr } = await db
        .from('okr_key_results')
        .insert({
          organization_id: orgId,
          goal_id: goal.id,
          objective_id: objRow.id,
          title: kr.title,
          description: kr.description,
          baseline_value: kr.baselineValue,
          baseline_status: kr.baselineStatus,
          target_value: kr.targetValue,
          current_value: kr.baselineValue ?? 0,
          unit: kr.unit,
          measurement_method: kr.measurementMethod,
          data_source: kr.dataSource,
          reporting_frequency: kr.reportingFrequency,
          starts_on: goal.starts_on || baseDate,
          due_on: goal.due_on || null,
          owner_staff_id: kr.ownerStaffId,
          supporting_staff_ids: [],
          progress_percent: 0,
          status: 'draft',
          plan_approval_status: 'draft',
        })
        .select('*')
        .single();
      if (krErr || !krRow) throw new Error(krErr?.message || 'Could not save Key Result.');
      insertedKrs.push(krRow);
    }

    const insertedKpis: any[] = [];
    for (const kpi of plan.kpis) {
      const parentKr = insertedKrs[kpi.keyResultIndex] || insertedKrs[0];
      const { data: kpiRow, error: kpiErr } = await db
        .from('okr_kpis')
        .insert({
          organization_id: orgId,
          goal_id: goal.id,
          key_result_id: parentKr.id,
          name: kpi.name,
          description: kpi.description,
          unit: kpi.unit,
          baseline_value: kpi.baselineValue,
          baseline_status: kpi.baselineStatus,
          target_value: kpi.targetValue,
          current_value: kpi.baselineValue ?? 0,
          reporting_frequency: kpi.reportingFrequency,
          owner_staff_id: kpi.ownerStaffId,
          measurement_source_type: kpi.measurementSourceType,
          measurement_query_key: kpi.measurementQueryKey,
          success_threshold: kpi.successThreshold,
        })
        .select('*')
        .single();
      if (kpiErr || !kpiRow) throw new Error(kpiErr?.message || 'Could not save KPI.');
      insertedKpis.push(kpiRow);
    }

    const insertedDeliverables: any[] = [];
    for (const deliv of plan.dailyDeliverables) {
      const parentKr = insertedKrs[deliv.keyResultIndex] || insertedKrs[0];
      const linkedKpi =
        deliv.kpiIndex !== null && insertedKpis[deliv.kpiIndex]
          ? insertedKpis[deliv.kpiIndex]
          : null;
      const { data: delivRow, error: delivErr } = await db
        .from('daily_deliverables')
        .insert({
          organization_id: orgId,
          goal_id: goal.id,
          objective_id: objRow.id,
          key_result_id: parentKr.id,
          kpi_id: linkedKpi?.id || null,
          assigned_staff_id: deliv.assignedStaffId,
          title: deliv.title,
          instructions: deliv.instructions,
          expected_output: deliv.expectedOutput,
          success_criteria: deliv.successCriteria,
          due_date: addDaysIso(baseDate, deliv.dayOffset),
          due_time: deliv.dueTime,
          priority: deliv.priority,
          weight_points: deliv.weightPoints,
          requires_evidence: deliv.requiresEvidence,
          expected_kr_contribution: deliv.expectedKrContribution,
          plan_status: 'draft',
          execution_status: 'pending',
          review_status: 'unreported',
          ai_generated: true,
        })
        .select('*')
        .single();
      if (delivErr || !delivRow) {
        throw new Error(delivErr?.message || 'Could not save daily deliverable.');
      }
      insertedDeliverables.push(delivRow);
    }

    return {
      objective: mapObjectiveRow(objRow),
      keyResults: insertedKrs.map(mapKrRow),
      kpis: insertedKpis.map(mapKpiRow),
      dailyDeliverables: insertedDeliverables.map(mapDeliverableRow),
      evidence,
      forecastData: plan.forecastData,
      modelUsed: plan.modelUsed,
    };
  }

  app.post('/api/bi/goals/:goalId/generate-plan', requireAuth, async (req: any, res, next) => {
    try {
      const db = getDb(req);
      if (!db) return res.status(503).json({ error: 'Database unavailable.' });
      const orgId = getOrgId(req);
      const { goalId } = req.params;
      if (!orgId || !isUuid(orgId) || !isUuid(goalId)) {
        return res.status(400).json({ error: 'Invalid workspace or goal ID.' });
      }
      if (!(await assertOrgAccess(req, res, orgId, ['org.manage']))) return;

      const gate = await checkMutationAllowedAndQuotaLive(db, orgId, 'ai_requests');
      if (!gate.allowed) {
        return res.status(gate.statusCode).json({ error: gate.reason, upgradeRequired: true });
      }

      const { data: goal } = await db
        .from('business_goals')
        .select('*')
        .eq('id', goalId)
        .eq('organization_id', orgId)
        .maybeSingle();
      if (!goal) return res.status(404).json({ error: 'Business goal not found in workspace.' });

      const [{ evidence, metrics }, staffRes] = await Promise.all([
        collectBiBusinessEvidence(db, orgId),
        db.from('staff_profiles').select('*').eq('organization_id', orgId),
      ]);
      const staffList = (staffRes.data || []).map(mapStaffRow);

      const plan = await generateGoalExecutionPlanAi({
        goal,
        evidence,
        metrics,
        staffList,
        userAssumptions:
          typeof req.body?.userAssumptions === 'string' ? req.body.userAssumptions.trim() : undefined,
        textClient,
      });

      const saved = await persistDraftPlanForGoal({
        db,
        orgId,
        goal,
        actorUserId: req.user.id,
        plan,
        evidence,
      });

      await incrementUsageCounterLive(db, orgId, { aiRequests: 1 });
      await recordAuditLogDb(db, {
        organizationId: orgId,
        actorUserId: req.user.id,
        actorName: req.user.fullName,
        action: 'BI_OKR_PLAN_GENERATED',
        entityType: 'business_goals',
        entityId: goal.id,
        details: `Generated draft OKR plan (${plan.evidenceMode}) with ${saved.keyResults.length} KRs and ${saved.dailyDeliverables.length} deliverables.`,
      });

      res.status(201).json(saved);
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/bi/goals/:goalId/regenerate-section', requireAuth, async (req: any, res, next) => {
    try {
      const db = getDb(req);
      if (!db) return res.status(503).json({ error: 'Database unavailable.' });
      const orgId = getOrgId(req);
      const { goalId } = req.params;
      const section = String(req.body?.section || '') as
        | 'objective'
        | 'key_result'
        | 'deliverables'
        | 'forecast_assumptions';
      if (
        !orgId ||
        !isUuid(orgId) ||
        !isUuid(goalId) ||
        !['objective', 'key_result', 'deliverables', 'forecast_assumptions'].includes(section)
      ) {
        return res.status(400).json({ error: 'Invalid workspace, goal, or section.' });
      }
      if (!(await assertOrgAccess(req, res, orgId, ['org.manage']))) return;

      const { data: goal } = await db
        .from('business_goals')
        .select('*')
        .eq('id', goalId)
        .eq('organization_id', orgId)
        .maybeSingle();
      if (!goal) return res.status(404).json({ error: 'Business goal not found.' });

      const [{ evidence, metrics }, staffRes] = await Promise.all([
        collectBiBusinessEvidence(db, orgId),
        db.from('staff_profiles').select('*').eq('organization_id', orgId),
      ]);
      const staffList = (staffRes.data || []).map(mapStaffRow);

      const regen = await regeneratePlanSectionAi({
        section,
        goal,
        evidence,
        metrics,
        staffList,
        guidance: typeof req.body?.guidance === 'string' ? req.body.guidance.trim() : undefined,
        textClient,
      });

      const saved = await persistDraftPlanForGoal({
        db,
        orgId,
        goal,
        actorUserId: req.user.id,
        plan: regen.plan,
        evidence,
      });

      await recordAuditLogDb(db, {
        organizationId: orgId,
        actorUserId: req.user.id,
        actorName: req.user.fullName,
        action: 'BI_OKR_SECTION_REGENERATED',
        entityType: 'business_goals',
        entityId: goal.id,
        details: `Regenerated section=${section} in draft plan.`,
      });

      res.json({ section, ...saved });
    } catch (err) {
      next(err);
    }
  });

  app.put('/api/bi/goals/:goalId/plan', requireAuth, async (req: any, res, next) => {
    try {
      const db = getDb(req);
      if (!db) return res.status(503).json({ error: 'Database unavailable.' });
      const orgId = getOrgId(req);
      const { goalId } = req.params;
      if (!orgId || !isUuid(orgId) || !isUuid(goalId)) {
        return res.status(400).json({ error: 'Invalid workspace or goal ID.' });
      }
      if (!(await assertOrgAccess(req, res, orgId, ['org.manage']))) return;

      const { data: goal } = await db
        .from('business_goals')
        .select('*')
        .eq('id', goalId)
        .eq('organization_id', orgId)
        .maybeSingle();
      if (!goal) return res.status(404).json({ error: 'Business goal not found.' });

      // Validate all supplied staff IDs belong strictly to this orgId
      const { data: orgStaffRows } = await db
        .from('staff_profiles')
        .select('id')
        .eq('organization_id', orgId);
      const validStaffIds = new Set((orgStaffRows || []).map((r: any) => r.id));

      const body = req.body || {};
      const candidateStaffIds: string[] = [];
      for (const kr of Array.isArray(body.keyResults) ? body.keyResults : []) {
        if (kr.ownerStaffId) candidateStaffIds.push(kr.ownerStaffId);
      }
      for (const deliv of Array.isArray(body.deliverables) ? body.deliverables : []) {
        if (deliv.assignedStaffId) candidateStaffIds.push(deliv.assignedStaffId);
      }
      for (const sid of candidateStaffIds) {
        if (!validStaffIds.has(sid)) {
          return res
            .status(400)
            .json({ error: 'Cannot assign staff member outside the active workspace.' });
        }
      }

      if (body.defaultDailySuccessThreshold !== undefined) {
        const threshold = Number(body.defaultDailySuccessThreshold);
        if (!Number.isFinite(threshold) || threshold <= 0 || threshold > 100) {
          return res
            .status(400)
            .json({ error: 'Daily success threshold must be between 1 and 100.' });
        }
        await db
          .from('business_goals')
          .update({ default_daily_success_threshold: threshold })
          .eq('id', goalId)
          .eq('organization_id', orgId);
      }

      if (body.objective?.id) {
        await db
          .from('okr_objectives')
          .update({
            title: String(body.objective.title || '').trim(),
            description: String(body.objective.description || '').trim(),
            timeframe_label: String(body.objective.timeframeLabel || '90 days').trim(),
          })
          .eq('id', body.objective.id)
          .eq('organization_id', orgId)
          .eq('goal_id', goalId);
      }

      for (const kr of Array.isArray(body.keyResults) ? body.keyResults : []) {
        if (!kr.id) continue;
        await db
          .from('okr_key_results')
          .update({
            title: String(kr.title || '').trim(),
            description: String(kr.description || '').trim(),
            target_value: Number(kr.targetValue || 0),
            current_value: Number(kr.currentValue || 0),
            unit: String(kr.unit || 'count'),
            measurement_method: String(kr.measurementMethod || ''),
            owner_staff_id: kr.ownerStaffId || null,
          })
          .eq('id', kr.id)
          .eq('organization_id', orgId)
          .eq('goal_id', goalId);
      }

      for (const kpi of Array.isArray(body.kpis) ? body.kpis : []) {
        if (!kpi.id) continue;
        await db
          .from('okr_kpis')
          .update({
            name: String(kpi.name || '').trim(),
            target_value: Number(kpi.targetValue || 0),
            current_value: Number(kpi.currentValue || 0),
            success_threshold: Number(kpi.successThreshold ?? 85),
            measurement_source_type: kpi.measurementSourceType || 'manual_reported',
            owner_staff_id: kpi.ownerStaffId || null,
          })
          .eq('id', kpi.id)
          .eq('organization_id', orgId)
          .eq('goal_id', goalId);
      }

      for (const deliv of Array.isArray(body.deliverables) ? body.deliverables : []) {
        if (deliv.id) {
          await db
            .from('daily_deliverables')
            .update({
              title: String(deliv.title || '').trim(),
              instructions: String(deliv.instructions || '').trim(),
              expected_output: String(deliv.expectedOutput || '').trim(),
              success_criteria: Array.isArray(deliv.successCriteria) ? deliv.successCriteria : [],
              due_date: deliv.dueDate || todayIsoDate(),
              due_time: deliv.dueTime || null,
              priority: deliv.priority || 'medium',
              weight_points: Number(deliv.weightPoints ?? 10),
              requires_evidence: Boolean(deliv.requiresEvidence),
              expected_kr_contribution: String(deliv.expectedKrContribution || ''),
              assigned_staff_id: deliv.assignedStaffId || null,
            })
            .eq('id', deliv.id)
            .eq('organization_id', orgId)
            .eq('goal_id', goalId);
        } else if (deliv.title) {
          await db.from('daily_deliverables').insert({
            organization_id: orgId,
            goal_id: goalId,
            objective_id: body.objective?.id || null,
            key_result_id: deliv.keyResultId || null,
            kpi_id: deliv.kpiId || null,
            assigned_staff_id: deliv.assignedStaffId || null,
            title: String(deliv.title).trim(),
            instructions: String(deliv.instructions || '').trim(),
            expected_output: String(deliv.expectedOutput || '').trim(),
            success_criteria: Array.isArray(deliv.successCriteria) ? deliv.successCriteria : [],
            due_date: deliv.dueDate || todayIsoDate(),
            due_time: deliv.dueTime || '17:00',
            priority: deliv.priority || 'medium',
            weight_points: Number(deliv.weightPoints ?? 20),
            requires_evidence: Boolean(deliv.requiresEvidence),
            expected_kr_contribution: String(deliv.expectedKrContribution || ''),
            plan_status: goal.plan_status === 'approved' ? 'approved' : 'draft',
            ai_generated: false,
          });
        }
      }

      await recordAuditLogDb(db, {
        organizationId: orgId,
        actorUserId: req.user.id,
        actorName: req.user.fullName,
        action: 'BI_OKR_PLAN_EDITED',
        entityType: 'business_goals',
        entityId: goalId,
        details: 'Admin updated OKRs, KPIs, or deliverable definitions.',
      });

      res.json({ updated: true });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/bi/goals/:goalId/approve-plan', requireAuth, async (req: any, res, next) => {
    try {
      const db = getDb(req);
      if (!db) return res.status(503).json({ error: 'Database unavailable.' });
      const orgId = getOrgId(req);
      const { goalId } = req.params;
      if (!orgId || !isUuid(orgId) || !isUuid(goalId)) {
        return res.status(400).json({ error: 'Invalid workspace or goal ID.' });
      }
      if (!(await assertOrgAccess(req, res, orgId, ['org.manage']))) return;

      const { data: goal } = await db
        .from('business_goals')
        .select('*')
        .eq('id', goalId)
        .eq('organization_id', orgId)
        .maybeSingle();
      if (!goal) return res.status(404).json({ error: 'Business goal not found.' });

      const nowIso = new Date().toISOString();
      await Promise.all([
        db
          .from('business_goals')
          .update({
            plan_status: 'approved',
            plan_approved_by: req.user.id,
            plan_approved_at: nowIso,
            status: goal.status === 'draft' ? 'active' : goal.status,
          })
          .eq('id', goalId)
          .eq('organization_id', orgId),
        db
          .from('okr_objectives')
          .update({
            status: 'active',
            approved_by: req.user.id,
            approved_at: nowIso,
          })
          .eq('goal_id', goalId)
          .eq('organization_id', orgId)
          .eq('status', 'draft'),
        db
          .from('okr_key_results')
          .update({
            plan_approval_status: 'approved',
            status: 'on_track',
          })
          .eq('goal_id', goalId)
          .eq('organization_id', orgId)
          .eq('plan_approval_status', 'draft'),
        db
          .from('daily_deliverables')
          .update({ plan_status: 'approved' })
          .eq('goal_id', goalId)
          .eq('organization_id', orgId)
          .eq('plan_status', 'draft'),
      ]);

      // Notify assigned staff members
      const [{ data: delivs }, { data: staffRows }] = await Promise.all([
        db
          .from('daily_deliverables')
          .select('assigned_staff_id')
          .eq('organization_id', orgId)
          .eq('goal_id', goalId)
          .eq('plan_status', 'approved'),
        db.from('staff_profiles').select('id, auth_user_id').eq('organization_id', orgId),
      ]);

      const staffUserById = new Map<string, string | null>(
        (staffRows || []).map((s: any) => [s.id, s.auth_user_id || null])
      );
      const uniqueStaffIds = Array.from(
        new Set((delivs || []).map((d: any) => d.assigned_staff_id).filter(Boolean))
      ) as string[];

      for (const sid of uniqueStaffIds) {
        await db
          .from('okr_goal_assignments')
          .upsert(
            {
              organization_id: orgId,
              goal_id: goalId,
              key_result_id: null,
              staff_id: sid,
              assignment_role: 'contributor',
              assigned_by: req.user.id,
            },
            { onConflict: 'organization_id,goal_id,key_result_id,staff_id' }
          );
        await insertNotification(db, {
          organizationId: orgId,
          recipientUserId: staffUserById.get(sid) || null,
          staffId: sid,
          notificationType: 'deliverable_assigned',
          title: `New execution plan activated: ${goal.title}`,
          body: 'You have approved daily deliverables ready in your Execution Portal.',
          entityType: 'business_goals',
          entityId: goalId,
        });
      }

      await recordAuditLogDb(db, {
        organizationId: orgId,
        actorUserId: req.user.id,
        actorName: req.user.fullName,
        action: 'BI_OKR_PLAN_APPROVED',
        entityType: 'business_goals',
        entityId: goalId,
        details: `Approved execution plan and notified ${uniqueStaffIds.length} assigned staff members.`,
      });

      res.json({ approved: true, approvedAt: nowIso, notifiedStaffCount: uniqueStaffIds.length });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/bi/kpis/sync-live', requireAuth, async (req: any, res, next) => {
    try {
      const db = getDb(req);
      if (!db) return res.status(503).json({ error: 'Database unavailable.' });
      const orgId = getOrgId(req);
      if (!orgId || !isUuid(orgId)) return res.status(400).json({ error: 'Select a workspace.' });
      if (!(await assertOrgAccess(req, res, orgId, ['org.manage', 'okr.review', 'reports.read']))) {
        return;
      }
      const result = await syncLiveKpisFromDb(db, orgId);
      res.json({
        syncedCount: result.syncedCount,
        updatedKpis: result.updatedKpis.map(mapKpiRow),
      });
    } catch (err) {
      next(err);
    }
  });

  // ---------------------------------------------------------------------------
  // 3. MULTI-TENANT STAFF PROVISIONING, RBAC & PASSWORD LIFECYCLE
  // ---------------------------------------------------------------------------
  app.get('/api/bi/staff', requireAuth, async (req: any, res, next) => {
    try {
      const db = getDb(req);
      if (!db) return res.status(503).json({ error: 'Database unavailable.' });
      const { orgId, mismatchError } = getValidatedOrgId(req);
      if (mismatchError) return res.status(400).json({ error: mismatchError });
      if (!orgId || !isUuid(orgId)) return res.status(400).json({ error: 'Select a workspace.' });
      if (
        !(await assertOrgAccess(req, res, orgId, [
          'staff.read',
          'team.read',
          'org.manage',
          'okr.review',
        ]))
      ) {
        return;
      }

      const reconcileRes = await reconcileLinkedOrgStaffProfiles(db, orgId);
      if (reconcileRes.error) {
        if (isMissingTableError(reconcileRes.error)) {
          return res.status(503).json({
            error: 'Staff performance database tables require migration.',
            migrationRequired: true,
          });
        }
        return res.status(400).json({ error: reconcileRes.error.message || 'Unable to load staff.' });
      }

      const { data, error } = await db
        .from('staff_profiles')
        .select('*')
        .eq('organization_id', orgId)
        .order('created_at', { ascending: true });
      if (error) return res.status(400).json({ error: error.message });

      const statusFilter = String(req.query?.status || '').trim().toLowerCase();
      const rows = (data || []).filter((row: any) => {
        if (!statusFilter || statusFilter === 'all') return true;
        return String(row.employment_status || '').toLowerCase() === statusFilter;
      });
      res.json(rows.map(mapStaffRow));
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/bi/staff/reconcile/candidates', requireAuth, async (req: any, res, next) => {
    try {
      const db = getDb(req);
      const authAdmin = getAuthAdmin(req);
      if (!db) return res.status(503).json({ error: 'Database unavailable.' });
      const { orgId, mismatchError } = getValidatedOrgId(req);
      if (mismatchError) return res.status(400).json({ error: mismatchError });
      if (!orgId || !isUuid(orgId)) return res.status(400).json({ error: 'Select a workspace.' });
      if (!(await assertOrgAccess(req, res, orgId, ['staff.manage', 'team.manage', 'org.manage']))) {
        return;
      }

      const inspection = await computeOrgStaffReconciliationCandidates(db, orgId, authAdmin);
      if (inspection.error) {
        return res.status(400).json({ error: inspection.error });
      }
      return res.json({
        organizationId: orgId,
        candidates: inspection.candidates,
        unlinkedStaffCount: inspection.unlinkedStaffCount,
        missingMemberCount: inspection.missingMemberCount,
      });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/bi/staff/reconcile', requireAuth, async (req: any, res, next) => {
    try {
      const db = getDb(req);
      const authAdmin = getAuthAdmin(req);
      if (!db) return res.status(503).json({ error: 'Database unavailable.' });
      const { orgId, mismatchError } = getValidatedOrgId(req);
      if (mismatchError) return res.status(400).json({ error: mismatchError });
      if (!orgId || !isUuid(orgId)) return res.status(400).json({ error: 'Select a workspace.' });
      if (!(await assertOrgAccess(req, res, orgId, ['staff.manage', 'team.manage', 'org.manage']))) {
        return;
      }

      const selectedUserIds = Array.isArray(req.body?.userIds)
        ? new Set(req.body.userIds.map((v: any) => String(v || '').trim()).filter(isUuid))
        : null;

      const linkRes = await reconcileLinkedOrgStaffProfiles(db, orgId);
      if (linkRes.error) {
        return res.status(400).json({ error: linkRes.error.message || 'Unable to link staff profiles.' });
      }

      const inspection = await computeOrgStaffReconciliationCandidates(db, orgId, authAdmin);
      if (inspection.error) {
        return res.status(400).json({ error: inspection.error });
      }

      const { data: currentStaff, error: currentStaffErr } = await db
        .from('staff_profiles')
        .select('*')
        .eq('organization_id', orgId)
        .order('created_at', { ascending: true });
      if (currentStaffErr) {
        return res.status(400).json({ error: currentStaffErr.message });
      }

      const existingAuthIds = new Set<string>(
        (currentStaff || []).map((s: any) => String(s.auth_user_id || '').trim()).filter(Boolean)
      );
      const existingEmails = new Set<string>(
        (currentStaff || [])
          .map((s: any) => String(s.email || '').trim().toLowerCase())
          .filter(Boolean)
      );
      const usedUsernames = new Set<string>(
        (currentStaff || [])
          .map((s: any) => String(s.username || '').trim().toLowerCase())
          .filter(Boolean)
      );

      let createdCount = 0;
      for (const candidate of inspection.candidates) {
        if (candidate.kind !== 'create_from_member') continue;
        if (selectedUserIds && !selectedUserIds.has(candidate.userId)) continue;
        const cleanEmail = String(candidate.email || '').trim().toLowerCase();
        if (!cleanEmail || existingAuthIds.has(candidate.userId) || existingEmails.has(cleanEmail)) {
          continue;
        }

        const { firstName, lastName } = splitFullNameParts(candidate.fullName, cleanEmail);
        const username = generateUniqueOrgUsername(firstName, lastName, cleanEmail, usedUsernames);
        const initials = `${firstName[0] || ''}${lastName[0] || ''}`.toUpperCase() || 'ST';

        await db.from('user_profiles').upsert(
          {
            id: candidate.userId,
            email: cleanEmail,
            full_name: `${firstName} ${lastName}`.trim(),
            avatar_initials: initials,
            status: 'active',
          },
          { onConflict: 'id' }
        );

        const { error: insertErr } = await db.from('staff_profiles').insert({
          organization_id: orgId,
          auth_user_id: candidate.userId,
          first_name: firstName,
          last_name: lastName,
          username,
          email: cleanEmail,
          phone: '',
          department: candidate.mappedStaffRoleKey === 'client_owner' ? 'Executive' : 'Operations',
          job_title: staffJobTitleForRoleKey(candidate.mappedStaffRoleKey),
          employment_status: 'active',
          role_key: candidate.mappedStaffRoleKey,
          daily_success_threshold: 85,
          invite_status: 'active',
          password_setup_required: false,
          created_by: req.user.id,
        });

        if (!insertErr) {
          existingAuthIds.add(candidate.userId);
          existingEmails.add(cleanEmail);
          createdCount += 1;
        }
      }

      if (linkRes.linkedCount > 0 || createdCount > 0) {
        await recordAuditLogDb(db, {
          organizationId: orgId,
          actorUserId: req.user.id,
          actorName: req.user.fullName,
          action: 'STAFF_PROFILES_RECONCILED',
          entityType: 'staff_profiles',
          entityId: orgId,
          details: `Reconciled staff directory for workspace ${orgId}: linked ${linkRes.linkedCount}, enrolled ${createdCount} active workspace member(s).`,
        });
      }

      const { data: updatedStaff, error: reloadErr } = await db
        .from('staff_profiles')
        .select('*')
        .eq('organization_id', orgId)
        .order('created_at', { ascending: true });
      if (reloadErr) {
        return res.status(400).json({ error: reloadErr.message });
      }

      return res.json({
        linkedCount: linkRes.linkedCount,
        createdCount,
        totalReconciled: linkRes.linkedCount + createdCount,
        staff: (updatedStaff || []).map(mapStaffRow),
      });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/bi/staff', requireAuth, async (req: any, res, next) => {
    try {
      const db = getDb(req);
      const authAdmin = getAuthAdmin(req);
      if (!db) return res.status(503).json({ error: 'Database unavailable.' });
      const { orgId, mismatchError } = getValidatedOrgId(req);
      if (mismatchError) return res.status(400).json({ error: mismatchError });
      if (!orgId || !isUuid(orgId)) return res.status(400).json({ error: 'Select a workspace.' });
      if (!(await assertOrgAccess(req, res, orgId, ['staff.manage', 'team.manage', 'org.manage']))) {
        return;
      }

      const body = req.body || {};
      const firstName = String(body.firstName || '').trim();
      const lastName = String(body.lastName || '').trim();
      const email = String(body.email || '').trim().toLowerCase();
      const username = String(
        body.username || `${firstName}.${lastName}`.toLowerCase().replace(/[^a-z0-9._-]+/g, '')
      )
        .trim()
        .toLowerCase();
      const roleKey = String(body.roleKey || 'client_staff');
      const threshold = Number(body.dailySuccessThreshold ?? 85);
      const initialPassword =
        typeof body.initialPassword === 'string' && body.initialPassword.trim().length > 0
          ? body.initialPassword.trim()
          : null;

      if (!firstName || !lastName || !isValidStaffEmail(email) || !/^[a-z0-9._-]{2,64}$/.test(username)) {
        return res.status(400).json({
          error: 'Provide valid first name, last name, work email address, and username (2-64 letters/numbers/._-).',
        });
      }
      if (initialPassword && initialPassword.length < 8) {
        return res.status(400).json({ error: 'Initial password must be at least 8 characters long.' });
      }
      if (!['client_owner', 'client_admin', 'client_manager', 'client_staff'].includes(roleKey)) {
        return res.status(400).json({ error: 'Invalid staff role selected.' });
      }
      if (!Number.isFinite(threshold) || threshold <= 0 || threshold > 100) {
        return res
          .status(400)
          .json({ error: 'Daily success threshold must be between 1 and 100.' });
      }

      // Pre-validate workspace role configuration & manager before creating Auth accounts
      const resolvedRoleId = await resolveOrgRoleId(db, orgId, roleKey);
      if (!resolvedRoleId) {
        return res.status(400).json({
          error: `Workspace role "${roleKey}" is not configured for this workspace.`,
        });
      }

      if (body.managerStaffId) {
        if (!isUuid(body.managerStaffId)) {
          return res.status(400).json({ error: 'Invalid manager staff ID.' });
        }
        const { data: mgr, error: mgrErr } = await db
          .from('staff_profiles')
          .select('id')
          .eq('id', body.managerStaffId)
          .eq('organization_id', orgId)
          .maybeSingle();
        if (mgrErr) return res.status(400).json({ error: mgrErr.message });
        if (!mgr) {
          return res.status(400).json({ error: 'Manager must belong to the same workspace.' });
        }
      }

      // Prevent duplicate staff creation in the same org BEFORE Auth creation
      const { data: existingOrgStaff, error: existingOrgErr } = await db
        .from('staff_profiles')
        .select('*')
        .eq('organization_id', orgId);
      if (existingOrgErr) {
        return res.status(400).json({ error: existingOrgErr.message });
      }
      const duplicateByEmail = (existingOrgStaff || []).find(
        (s: any) => String(s.email || '').trim().toLowerCase() === email
      );
      if (duplicateByEmail) {
        if (body.idempotencyKey && duplicateByEmail.auth_user_id) {
          return res.status(200).json(mapStaffRow(duplicateByEmail));
        }
        return res.status(409).json({
          error: `A staff member with email "${email}" already exists in this workspace.`,
        });
      }
      const duplicateByUsername = (existingOrgStaff || []).find(
        (s: any) => String(s.username || '').trim().toLowerCase() === username
      );
      if (duplicateByUsername) {
        return res.status(409).json({
          error: `Username "${username}" is already in use in this workspace.`,
        });
      }

      // Lookup or provision Supabase Auth user safely (never duplicate Auth accounts, never store plaintext password)
      let authUserId: string | null = null;
      let freshlyCreatedAuthUserId: string | null = null;
      let inviteStatus: StaffProfileRecord['inviteStatus'] = 'pending';

      let existingProfile: any = null;
      const profileQuery = db.from('user_profiles').select('id, email') as any;
      const { data: exactProfile, error: profileLookupErr } =
        typeof profileQuery.ilike === 'function'
          ? await profileQuery.ilike('email', email).maybeSingle()
          : await profileQuery.eq('email', email).maybeSingle();
      if (profileLookupErr) {
        return res.status(400).json({ error: profileLookupErr.message });
      }
      existingProfile = exactProfile || null;

      let seatIncrement = 1;
      if (existingProfile?.id) {
        const { data: existingMembership, error: membershipLookupError } = await db
          .from('organization_members')
          .select('id')
          .eq('organization_id', orgId)
          .eq('user_id', existingProfile.id)
          .eq('membership_status', 'active')
          .maybeSingle();
        if (membershipLookupError) {
          return res.status(503).json({ error: 'Workspace seat status could not be verified. Please try again.' });
        }
        if (existingMembership) seatIncrement = 0;
      }

      const seatGate = await checkMutationAllowedAndQuotaLive(db, orgId, 'seats', seatIncrement);
      if (!seatGate.allowed) {
        return res.status(seatGate.statusCode).json({
          error: seatGate.reason,
          upgradeRequired: true,
          upgradePrompt: seatGate.upgradePrompt,
        });
      }

      if (existingProfile?.id) {
        authUserId = existingProfile.id;
        inviteStatus = 'active';
      } else if (authAdmin?.auth?.admin) {
        const fullName = `${firstName} ${lastName}`.trim();
        const matchedAuthUser = await findAuthUserByEmail(authAdmin, email);
        if (matchedAuthUser?.id) {
          authUserId = matchedAuthUser.id;
          inviteStatus = 'active';
        }

        if (!authUserId) {
          if (initialPassword) {
            const created = await authAdmin.auth.admin.createUser({
              email,
              password: initialPassword,
              email_confirm: true,
              user_metadata: {
                full_name: fullName,
                username,
                password_setup_required: true,
                organization_id: orgId,
              },
            });
            if (created.error || !created.data?.user?.id) {
              return res.status(400).json({
                error: created.error?.message || 'Unable to provision authentication user.',
              });
            }
            authUserId = created.data.user.id;
            freshlyCreatedAuthUserId = authUserId;
            inviteStatus = 'active';
          } else {
            const invited = await authAdmin.auth.admin.inviteUserByEmail(email, {
              data: {
                full_name: fullName,
                username,
                password_setup_required: true,
                organization_id: orgId,
              },
            });
            if (!invited.error && invited.data?.user?.id) {
              authUserId = invited.data.user.id;
              freshlyCreatedAuthUserId = authUserId;
              inviteStatus = 'invited';
            } else {
              const tempSecret = crypto.randomBytes(24).toString('base64url');
              const created = await authAdmin.auth.admin.createUser({
                email,
                password: tempSecret,
                email_confirm: false,
                user_metadata: {
                  full_name: fullName,
                  username,
                  password_setup_required: true,
                  organization_id: orgId,
                },
              });
              if (created.error || !created.data?.user?.id) {
                return res.status(400).json({
                  error:
                    created.error?.message ||
                    invited.error?.message ||
                    'Unable to create Supabase Auth staff user.',
                });
              }
              authUserId = created.data.user.id;
              freshlyCreatedAuthUserId = authUserId;
              inviteStatus = 'invited';
            }
          }
        }
      }

      const rollbackFreshAuthUser = async () => {
        if (freshlyCreatedAuthUserId && authAdmin?.auth?.admin?.deleteUser) {
          try {
            await authAdmin.auth.admin.deleteUser(freshlyCreatedAuthUserId);
          } catch {
            console.error('[Staff Provisioning] Compensating auth rollback failed.');
          }
        }
      };

      const employmentStatus = inviteStatus === 'invited' ? 'invited' : 'active';
      let staffRow: any = null;
      let usedTxRpc = false;

      if (authUserId && typeof db.rpc === 'function') {
        const rpcRes = await db.rpc('provision_staff_member_tx', {
          p_organization_id: orgId,
          p_auth_user_id: authUserId,
          p_first_name: firstName,
          p_last_name: lastName,
          p_username: username,
          p_email: email,
          p_phone: String(body.phone || '').trim(),
          p_department: String(body.department || 'Operations').trim(),
          p_job_title: String(body.jobTitle || 'Team Member').trim(),
          p_staff_code: body.staffCode ? String(body.staffCode).trim() : null,
          p_employment_status: employmentStatus,
          p_role_key: roleKey,
          p_manager_staff_id: body.managerStaffId || null,
          p_start_date: body.startDate || null,
          p_daily_success_threshold: threshold,
          p_invite_status: inviteStatus,
          p_created_by: req.user.id,
        });
        if (!rpcRes.error && rpcRes.data) {
          staffRow = rpcRes.data;
          usedTxRpc = true;
        } else if (rpcRes.error && !isMissingRpcError(rpcRes.error)) {
          await rollbackFreshAuthUser();
          return res.status(400).json({ error: rpcRes.error.message });
        }
      }

      if (!usedTxRpc) {
        if (authUserId) {
          const initials = `${firstName[0] || ''}${lastName[0] || ''}`.toUpperCase() || 'ST';
          const { error: upProfileErr } = await db.from('user_profiles').upsert(
            {
              id: authUserId,
              email,
              full_name: `${firstName} ${lastName}`.trim(),
              avatar_initials: initials,
              status: 'active',
            },
            { onConflict: 'id' }
          );
          if (upProfileErr) {
            await rollbackFreshAuthUser();
            return res.status(400).json({ error: upProfileErr.message });
          }

          const { error: memberErr } = await db.from('organization_members').upsert(
            {
              organization_id: orgId,
              user_id: authUserId,
              role_id: resolvedRoleId,
              membership_status: 'active',
            },
            { onConflict: 'organization_id,user_id' }
          );
          if (memberErr) {
            await rollbackFreshAuthUser();
            return res.status(400).json({ error: memberErr.message });
          }
        }

        const { data: insertedStaff, error: insertErr } = await db
          .from('staff_profiles')
          .insert({
            organization_id: orgId,
            auth_user_id: authUserId,
            first_name: firstName,
            last_name: lastName,
            username,
            email,
            phone: String(body.phone || '').trim(),
            department: String(body.department || 'Operations').trim(),
            job_title: String(body.jobTitle || 'Team Member').trim(),
            staff_code: body.staffCode ? String(body.staffCode).trim() : null,
            employment_status: employmentStatus,
            role_key: roleKey,
            manager_staff_id: body.managerStaffId || null,
            start_date: body.startDate || null,
            daily_success_threshold: threshold,
            invite_status: inviteStatus,
            last_invited_at: inviteStatus === 'invited' ? new Date().toISOString() : null,
            password_setup_required: true,
            created_by: req.user.id,
          })
          .select('*')
          .single();

        if (insertErr || !insertedStaff) {
          await rollbackFreshAuthUser();
          return res.status(400).json({ error: insertErr?.message || 'Could not create staff member.' });
        }
        staffRow = insertedStaff;
      }

      await insertNotification(db, {
        organizationId: orgId,
        recipientUserId: authUserId,
        staffId: staffRow.id,
        notificationType: 'staff_welcome',
        title: 'Welcome to your Execution Portal',
        body: 'Your account has been created in this workspace. Review your goals and daily deliverables in My Execution Portal.',
        entityType: 'staff_profiles',
        entityId: staffRow.id,
      });

      await recordAuditLogDb(db, {
        organizationId: orgId,
        actorUserId: req.user.id,
        actorName: req.user.fullName,
        action: 'STAFF_PROFILE_CREATED',
        entityType: 'staff_profiles',
        entityId: staffRow.id,
        details: `Provisioned ${firstName} ${lastName} (${email}) with role ${roleKey}.`,
      });

      res.status(201).json(mapStaffRow(staffRow));
    } catch (err) {
      next(err);
    }
  });

  app.patch('/api/bi/staff/:staffId', requireAuth, async (req: any, res, next) => {
    try {
      const db = getDb(req);
      if (!db) return res.status(503).json({ error: 'Database unavailable.' });
      const orgId = getOrgId(req);
      const { staffId } = req.params;
      if (!orgId || !isUuid(orgId) || !isUuid(staffId)) {
        return res.status(400).json({ error: 'Invalid workspace or staff ID.' });
      }
      if (!(await assertOrgAccess(req, res, orgId, ['staff.manage', 'team.manage', 'org.manage']))) {
        return;
      }

      const { data: existing, error: fetchErr } = await db
        .from('staff_profiles')
        .select('*')
        .eq('id', staffId)
        .eq('organization_id', orgId)
        .maybeSingle();
      if (fetchErr) return res.status(400).json({ error: fetchErr.message });
      if (!existing) return res.status(404).json({ error: 'Staff profile not found.' });

      const body = req.body || {};
      const patch: Record<string, any> = {};
      if (typeof body.firstName === 'string' && body.firstName.trim()) {
        patch.first_name = body.firstName.trim();
      }
      if (typeof body.lastName === 'string' && body.lastName.trim()) {
        patch.last_name = body.lastName.trim();
      }
      if (typeof body.phone === 'string') patch.phone = body.phone.trim();
      if (typeof body.department === 'string' && body.department.trim()) {
        patch.department = body.department.trim();
      }
      if (typeof body.jobTitle === 'string' && body.jobTitle.trim()) {
        patch.job_title = body.jobTitle.trim();
      }
      if (
        typeof body.roleKey === 'string' &&
        ['client_owner', 'client_admin', 'client_manager', 'client_staff'].includes(body.roleKey)
      ) {
        patch.role_key = body.roleKey;
        if (existing.auth_user_id) {
          const roleId = await resolveOrgRoleId(db, orgId, body.roleKey);
          if (!roleId) {
            return res.status(400).json({
              error: `Workspace role "${body.roleKey}" is not configured for this workspace.`,
            });
          }
          const { error: roleUpdateErr } = await db
            .from('organization_members')
            .update({ role_id: roleId })
            .eq('organization_id', orgId)
            .eq('user_id', existing.auth_user_id);
          if (roleUpdateErr) {
            return res.status(400).json({ error: roleUpdateErr.message });
          }
        }
      }
      if (body.dailySuccessThreshold !== undefined) {
        const val = Number(body.dailySuccessThreshold);
        if (!Number.isFinite(val) || val <= 0 || val > 100) {
          return res.status(400).json({ error: 'Invalid daily threshold.' });
        }
        patch.daily_success_threshold = val;
      }
      if (
        typeof body.employmentStatus === 'string' &&
        ['active', 'invited', 'on_leave', 'suspended', 'deactivated'].includes(body.employmentStatus)
      ) {
        patch.employment_status = body.employmentStatus;
        if (body.employmentStatus === 'deactivated' || body.employmentStatus === 'suspended') {
          if (body.employmentStatus === 'deactivated') {
            patch.invite_status = 'deactivated';
          } else {
            patch.suspended_at = new Date().toISOString();
            patch.suspended_reason =
              typeof body.reason === 'string' ? body.reason.trim().slice(0, 300) : null;
          }
          // Strictly org-scoped deactivation/suspension: suspend only THIS org membership (never ban Auth globally)
          if (existing.auth_user_id) {
            const { error: suspendErr } = await db
              .from('organization_members')
              .update({ membership_status: 'suspended' })
              .eq('organization_id', orgId)
              .eq('user_id', existing.auth_user_id);
            if (suspendErr) {
              return res.status(400).json({ error: suspendErr.message });
            }
          }
          const { error: revokeInvErr } = await db
            .from('staff_access_invitations')
            .update({
              status: 'revoked',
              revoked_at: new Date().toISOString(),
              revoked_by: req.user.id,
            })
            .eq('organization_id', orgId)
            .eq('staff_id', staffId)
            .eq('status', 'pending');
          if (revokeInvErr && !isMissingTableError(revokeInvErr)) {
            return res.status(400).json({ error: revokeInvErr.message });
          }
          // Immediately suspend active workspace assignments when staff is suspended/deactivated
          try {
            await db
              .from('staff_workspace_assignments')
              .update({ status: body.employmentStatus === 'deactivated' ? 'revoked' : 'suspended' })
              .eq('organization_id', orgId)
              .eq('staff_id', staffId)
              .eq('status', 'active');
          } catch {
            // Optional table before migration
          }
        } else if (body.employmentStatus === 'active' && existing.auth_user_id) {
          patch.invite_status = 'active';
          patch.suspended_at = null;
          patch.suspended_reason = null;
          const { error: activateErr } = await db
            .from('organization_members')
            .update({ membership_status: 'active' })
            .eq('organization_id', orgId)
            .eq('user_id', existing.auth_user_id);
          if (activateErr) {
            return res.status(400).json({ error: activateErr.message });
          }
        }
      }

      const { data: updated, error } = await db
        .from('staff_profiles')
        .update(patch)
        .eq('id', staffId)
        .eq('organization_id', orgId)
        .select('*')
        .single();
      if (error || !updated) return res.status(400).json({ error: error?.message || 'Update failed.' });

      await recordAuditLogDb(db, {
        organizationId: orgId,
        actorUserId: req.user.id,
        actorName: req.user.fullName,
        action:
          body.employmentStatus === 'deactivated'
            ? 'STAFF_PROFILE_DEACTIVATED'
            : body.employmentStatus === 'active'
            ? 'STAFF_PROFILE_REACTIVATED'
            : 'STAFF_PROFILE_UPDATED',
        entityType: 'staff_profiles',
        entityId: staffId,
        details: `Updated staff fields in workspace: ${Object.keys(patch).join(', ')}`,
      });

      res.json(mapStaffRow(updated));
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/bi/staff/:staffId/password-reset', requireAuth, async (req: any, res, next) => {
    try {
      const db = getDb(req);
      const authAdmin = getAuthAdmin(req);
      if (!db) return res.status(503).json({ error: 'Database unavailable.' });
      const orgId = getOrgId(req);
      const { staffId } = req.params;
      if (!orgId || !isUuid(orgId) || !isUuid(staffId)) {
        return res.status(400).json({ error: 'Invalid workspace or staff ID.' });
      }
      if (!(await assertOrgAccess(req, res, orgId, ['staff.manage', 'team.manage', 'org.manage']))) {
        return;
      }

      const { data: staff } = await db
        .from('staff_profiles')
        .select('*')
        .eq('id', staffId)
        .eq('organization_id', orgId)
        .maybeSingle();
      if (!staff) return res.status(404).json({ error: 'Staff member not found.' });

      if (authAdmin?.auth?.admin?.generateLink) {
        const linkRes = await authAdmin.auth.admin.generateLink({
          type: 'recovery',
          email: staff.email,
        });
        if (linkRes.error) {
          return res.status(400).json({ error: linkRes.error.message });
        }
      }

      const { error: resetUpdateErr } = await db
        .from('staff_profiles')
        .update({ password_setup_required: true, last_invited_at: new Date().toISOString() })
        .eq('id', staffId)
        .eq('organization_id', orgId);
      if (resetUpdateErr) {
        return res.status(400).json({ error: resetUpdateErr.message });
      }

      await recordAuditLogDb(db, {
        organizationId: orgId,
        actorUserId: req.user.id,
        actorName: req.user.fullName,
        action: 'STAFF_PASSWORD_RESET_TRIGGERED',
        entityType: 'staff_profiles',
        entityId: staffId,
        details: `Triggered password recovery for ${staff.email}.`,
      });

      res.json({ sent: true, email: staff.email });
    } catch (err) {
      next(err);
    }
  });

  // ---------------------------------------------------------------------------
  // 3B. UNIQUE STAFF DASHBOARD ACCESS LINKS (ONBOARDING & REVOCATION)
  // ---------------------------------------------------------------------------
  app.get('/api/bi/staff/:staffId/access-link', requireAuth, async (req: any, res, next) => {
    try {
      const db = getDb(req);
      if (!db) return res.status(503).json({ error: 'Database unavailable.' });
      const orgId = getOrgId(req);
      const { staffId } = req.params;
      if (!orgId || !isUuid(orgId) || !isUuid(staffId)) {
        return res.status(400).json({ error: 'Invalid workspace or staff ID.' });
      }
      if (!(await assertOrgAccess(req, res, orgId, ['staff.manage', 'team.manage', 'org.manage']))) {
        return;
      }

      const { data: rows, error } = await db
        .from('staff_access_invitations')
        .select('id, organization_id, staff_id, email, status, expires_at, last_generated_at, accepted_at, revoked_at, created_at')
        .eq('organization_id', orgId)
        .eq('staff_id', staffId)
        .order('created_at', { ascending: false })
        .limit(1);

      if (error) {
        if (isMissingTableError(error)) {
          return res.status(503).json({
            error: 'Staff access invitation table requires migration.',
            migrationRequired: true,
          });
        }
        return res.status(400).json({ error: error.message });
      }

      const latest = rows?.[0] || null;
      res.json({
        invitation: latest ? mapStaffAccessInvitation(latest) : null,
      });
    } catch (err) {
      next(err);
    }
  });

  // Invite a workspace team member through the same secure, single-use
  // staff onboarding flow used by the Staff Execution Portal.
  app.post('/api/team/invitations', requireAuth, async (req: any, res, next) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      const db = getDb(req);
      if (!db) return res.status(503).json({ error: 'Database unavailable.' });
      const { orgId, mismatchError } = getValidatedOrgId(req);
      if (mismatchError) return res.status(400).json({ error: mismatchError });
      if (!orgId || !isUuid(orgId)) return res.status(400).json({ error: 'Select one active workspace.' });
      if (!(await assertOrgAccess(req, res, orgId, ['team.manage', 'staff.manage', 'org.manage']))) return;

      const fullName = String(req.body?.fullName || '').trim().slice(0, 120);
      const email = String(req.body?.email || '').trim().toLowerCase();
      const requestedRole = String(req.body?.roleKey || 'client_staff').trim();
      if (fullName.length < 2 || !isValidStaffEmail(email)) {
        return res.status(400).json({ error: 'Enter the team member’s full name and a valid work email.' });
      }

      const roleKey: 'client_admin' | 'client_manager' | 'client_staff' =
        requestedRole === 'client_admin'
          ? 'client_admin'
          : ['client_marketing_manager', 'client_sales_manager', 'client_manager'].includes(requestedRole)
          ? 'client_manager'
          : 'client_staff';

      const { data: org, error: orgErr } = await db
        .from('organizations')
        .select('id, name, status')
        .eq('id', orgId)
        .maybeSingle();
      if (orgErr) return res.status(400).json({ error: orgErr.message });
      if (!org || org.status === 'archived') return res.status(404).json({ error: 'Workspace not found or unavailable.' });

      const profileQuery = db.from('user_profiles').select('id, email, full_name, status') as any;
      const { data: existingProfile, error: profileErr } = typeof profileQuery.ilike === 'function'
        ? await profileQuery.ilike('email', email).maybeSingle()
        : await profileQuery.eq('email', email).maybeSingle();
      if (profileErr) return res.status(400).json({ error: profileErr.message });

      if (existingProfile?.id) {
        const { data: activeMembership, error: membershipErr } = await db
          .from('organization_members')
          .select('id')
          .eq('organization_id', orgId)
          .eq('user_id', existingProfile.id)
          .eq('membership_status', 'active')
          .maybeSingle();
        if (membershipErr) return res.status(503).json({ error: 'Could not verify current workspace membership.' });
        if (activeMembership) return res.status(409).json({ error: 'This person is already an active member of this workspace.' });
      }


      const { firstName, lastName } = splitFullNameParts(fullName, email);
      const { data: staffRows, error: staffListErr } = await db
        .from('staff_profiles')
        .select('*')
        .eq('organization_id', orgId);
      if (staffListErr) return res.status(400).json({ error: staffListErr.message });

      const priorStaff = (staffRows || []).find(
        (row: any) => String(row.email || '').trim().toLowerCase() === email
      );
      if (priorStaff && priorStaff.employment_status !== 'invited') {
        return res.status(409).json({
          error: priorStaff.employment_status === 'deactivated'
            ? 'This staff record is deactivated. Reactivate it before sending another invitation.'
            : 'A staff record already exists for this email in this workspace.',
        });
      }

      const usernameSet = new Set(
        (staffRows || [])
          .filter((row: any) => row.id !== priorStaff?.id)
          .map((row: any) => String(row.username || '').trim().toLowerCase())
          .filter(Boolean)
      );
      const username = priorStaff?.username || generateUniqueOrgUsername(firstName, lastName, email, usernameSet);

      // An invited staff row already reserves a seat; only brand-new invitations add one.
      const seatGate = await checkMutationAllowedAndQuotaLive(db, orgId, 'seats', priorStaff ? 0 : 1);
      if (!seatGate.allowed) {
        return res.status(seatGate.statusCode).json({
          error: seatGate.reason,
          upgradeRequired: true,
          upgradePrompt: seatGate.upgradePrompt,
        });
      }
      const authAdmin = getAuthAdmin(req);
      let existingAuthUser: any = null;
      if (existingProfile?.id) {
        existingAuthUser = { id: existingProfile.id, email };
      } else {
        existingAuthUser = await findAuthUserByEmail(authAdmin, email);
      }

      // Ensure a pre-existing Auth account is visible to the onboarding validator.
      if (existingAuthUser?.id && !existingProfile?.id) {
        const { error: profileUpsertErr } = await db.from('user_profiles').upsert({
          id: existingAuthUser.id,
          email,
          full_name: fullName,
          avatar_initials: (firstName[0] || '') + (lastName[0] || ''),
          status: 'active',
        }, { onConflict: 'id' });
        if (profileUpsertErr) return res.status(400).json({ error: profileUpsertErr.message });
      }

      let staff = priorStaff;
      if (staff) {
        const { data: updatedStaff, error: updateStaffErr } = await db
          .from('staff_profiles')
          .update({
            auth_user_id: existingAuthUser?.id || null,
            first_name: firstName,
            last_name: lastName,
            username,
            email,
            job_title: staffJobTitleForRoleKey(roleKey),
            role_key: roleKey,
            employment_status: 'invited',
            invite_status: 'invited',
            password_setup_required: !existingAuthUser?.id,
            last_invited_at: new Date().toISOString(),
          })
          .eq('id', staff.id)
          .eq('organization_id', orgId)
          .select('*')
          .single();
        if (updateStaffErr || !updatedStaff) return res.status(400).json({ error: updateStaffErr?.message || 'Could not refresh the pending staff record.' });
        staff = updatedStaff;
      } else {
        const { data: createdStaff, error: createStaffErr } = await db
          .from('staff_profiles')
          .insert({
            organization_id: orgId,
            auth_user_id: existingAuthUser?.id || null,
            first_name: firstName,
            last_name: lastName,
            username,
            email,
            phone: '',
            department: 'Operations',
            job_title: staffJobTitleForRoleKey(roleKey),
            employment_status: 'invited',
            role_key: roleKey,
            daily_success_threshold: 85,
            invite_status: 'invited',
            password_setup_required: !existingAuthUser?.id,
            last_invited_at: new Date().toISOString(),
            created_by: req.user.id,
          })
          .select('*')
          .single();
        if (createStaffErr || !createdStaff) return res.status(400).json({ error: createStaffErr?.message || 'Could not create the pending staff record.' });
        staff = createdStaff;
      }

      const nowIso = new Date().toISOString();
      const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
      const { error: revokeErr } = await db
        .from('staff_access_invitations')
        .update({ status: 'revoked', revoked_at: nowIso, revoked_by: req.user.id })
        .eq('organization_id', orgId)
        .eq('staff_id', staff.id)
        .eq('status', 'pending');
      if (revokeErr) return res.status(503).json({ error: 'Could not safely replace the previous invitation link.' });

      const rawToken = generateRawInviteToken();
      const tokenHash = hashInviteToken(rawToken);
      const { data: invitation, error: inviteErr } = await db
        .from('staff_access_invitations')
        .insert({
          organization_id: orgId,
          staff_id: staff.id,
          email,
          token_hash: tokenHash,
          status: 'pending',
          expires_at: expiresAt,
          created_by: req.user.id,
          last_generated_at: nowIso,
        })
        .select('id, organization_id, staff_id, email, status, expires_at, last_generated_at, accepted_at, revoked_at, created_at')
        .single();
      if (inviteErr || !invitation) return res.status(400).json({ error: inviteErr?.message || 'Could not create a secure invitation.' });

      const inviteUrl = resolveCanonicalAppOrigin() + '/staff-invite?token=' + encodeURIComponent(rawToken);
      let emailSent = false;
      let emailStatus: 'sent' | 'not_configured' | 'failed' = 'not_configured';

      try {
        const [{ data: mailSettings }, { data: resendKey }] = await Promise.all([
          db.from('platform_email_settings')
            .select('sending_domain, verified_at')
            .eq('id', true)
            .maybeSingle(),
          db.rpc('get_platform_provider_secret', { p_provider_key: 'resend' }),
        ]);
        const sendingDomain = String(mailSettings?.sending_domain || '').trim().toLowerCase();
        if (mailSettings?.verified_at && sendingDomain && typeof resendKey === 'string' && resendKey) {
          const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (ch) => ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
          }[ch] || ch));
          const safeName = escapeHtml(fullName);
          const safeOrg = escapeHtml(String(org.name || 'your workspace'));
          const response = await fetch('https://api.resend.com/emails', {
            method: 'POST',
            headers: {
              Authorization: 'Bearer ' + resendKey,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              from: 'DSP SMART <invitations@' + sendingDomain + '>',
              to: [email],
              subject: 'You have been invited to join ' + (org.name || 'DSP SMART'),
              html: '<div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;color:#15221b"><h2>You’re invited to join ' + safeOrg + '</h2><p>Hello ' + safeName + ',</p><p>You have been invited to join <strong>' + safeOrg + '</strong> on DSP SMART.</p><p>Use the secure link below to create your password and activate your workspace access:</p><p><a href="' + inviteUrl + '" style="display:inline-block;padding:12px 18px;border-radius:8px;background:#16834b;color:#fff;text-decoration:none;font-weight:bold">Accept invitation</a></p><p>This link expires in 7 days and can only be used once. Your workspace membership becomes active only after you complete this step.</p><p>If you were not expecting this invitation, you can ignore this email.</p></div>',
              text: 'Hello ' + fullName + ', you have been invited to join ' + (org.name || 'DSP SMART') + '. Create your password and activate access using this secure, one-time link (expires in 7 days): ' + inviteUrl,
            }),
            signal: AbortSignal.timeout(15000),
          });
          const payload = await response.json().catch(() => ({})) as { id?: string; message?: string };
          if (response.ok && payload.id) {
            emailSent = true;
            emailStatus = 'sent';
          } else {
            emailStatus = 'failed';
          }
        }
      } catch {
        emailStatus = 'failed';
      }

      await emitStaffLifecycleWorkflowEvent(db, orgId, 'staff.invitation_created', staff.id, {
        roleKey,
        inviteStatus: 'invited',
        invitationId: invitation.id,
      });

      await recordAuditLogDb(db, {
        organizationId: orgId,
        actorUserId: req.user.id,
        actorName: req.user.fullName,
        action: 'TEAM_MEMBER_INVITATION_CREATED',
        entityType: 'staff_access_invitations',
        entityId: invitation.id,
        details: 'Generated a secure workspace invitation for ' + email + '; email status: ' + emailStatus + '.',
      });

      return res.status(201).json({
        invitation: mapStaffAccessInvitation(invitation),
        inviteUrl,
        expiresAt,
        emailSent,
        emailStatus,
        message: emailSent
          ? 'Invitation email sent to ' + email + '. The account will activate after acceptance.'
          : 'Secure invitation link generated. Automatic email delivery is not configured or could not be completed; copy the link and send it to the invitee.',
      });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/bi/staff/:staffId/access-link', requireAuth, async (req: any, res, next) => {
    try {
      const db = getDb(req);
      if (!db) return res.status(503).json({ error: 'Database unavailable.' });
      const orgId = getOrgId(req);
      const { staffId } = req.params;
      if (!orgId || !isUuid(orgId) || !isUuid(staffId)) {
        return res.status(400).json({ error: 'Invalid workspace or staff ID.' });
      }
      if (!(await assertOrgAccess(req, res, orgId, ['staff.manage', 'team.manage', 'org.manage']))) {
        return;
      }

      const { data: staff, error: staffErr } = await db
        .from('staff_profiles')
        .select('*')
        .eq('id', staffId)
        .eq('organization_id', orgId)
        .maybeSingle();
      if (staffErr) return res.status(400).json({ error: staffErr.message });
      if (!staff) return res.status(404).json({ error: 'Staff member not found.' });
      if (staff.employment_status === 'deactivated') {
        return res.status(409).json({
          error: 'Reactivate this staff member before generating a new access link.',
        });
      }

      const rawHours = Number(req.body?.expiresInHours ?? 72);
      const expiresInHours = Number.isFinite(rawHours) ? Math.min(720, Math.max(1, Math.round(rawHours))) : 72;
      const nowIso = new Date().toISOString();
      const expiresAt = new Date(Date.now() + expiresInHours * 60 * 60 * 1000).toISOString();

      // Revoke any previously pending access tokens for this staff member
      const { error: revokeErr } = await db
        .from('staff_access_invitations')
        .update({ status: 'revoked', revoked_at: nowIso, revoked_by: req.user.id })
        .eq('organization_id', orgId)
        .eq('staff_id', staffId)
        .eq('status', 'pending');
      if (revokeErr) {
        if (isMissingTableError(revokeErr)) {
          return res.status(503).json({
            error: 'Staff access invitation table requires migration.',
            migrationRequired: true,
          });
        }
        return res.status(400).json({ error: revokeErr.message });
      }

      const rawToken = generateRawInviteToken();
      const tokenHash = hashInviteToken(rawToken);

      const { data: created, error: insertErr } = await db
        .from('staff_access_invitations')
        .insert({
          organization_id: orgId,
          staff_id: staffId,
          email: String(staff.email || '').trim().toLowerCase(),
          token_hash: tokenHash,
          status: 'pending',
          expires_at: expiresAt,
          created_by: req.user.id,
          last_generated_at: nowIso,
        })
        .select('id, organization_id, staff_id, email, status, expires_at, last_generated_at, accepted_at, revoked_at, created_at')
        .single();

      if (insertErr || !created) {
        return res.status(400).json({ error: insertErr?.message || 'Could not generate access link.' });
      }

      await db
        .from('staff_profiles')
        .update({
          last_invited_at: nowIso,
          invite_status: staff.invite_status === 'active' ? 'active' : 'invited',
        })
        .eq('id', staffId)
        .eq('organization_id', orgId);

      await recordAuditLogDb(db, {
        organizationId: orgId,
        actorUserId: req.user.id,
        actorName: req.user.fullName,
        action: 'STAFF_ACCESS_LINK_GENERATED',
        entityType: 'staff_access_invitations',
        entityId: created.id,
        details: `Generated one-time access link for staff ${staffId} expiring at ${expiresAt}.`,
      });

      const inviteUrl = `${resolveCanonicalAppOrigin()}/staff-invite?token=${encodeURIComponent(rawToken)}`;
      res.status(201).json({
        invitation: mapStaffAccessInvitation(created),
        inviteUrl,
        expiresAt,
      });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/bi/staff/:staffId/access-link/revoke', requireAuth, async (req: any, res, next) => {
    try {
      const db = getDb(req);
      if (!db) return res.status(503).json({ error: 'Database unavailable.' });
      const orgId = getOrgId(req);
      const { staffId } = req.params;
      if (!orgId || !isUuid(orgId) || !isUuid(staffId)) {
        return res.status(400).json({ error: 'Invalid workspace or staff ID.' });
      }
      if (!(await assertOrgAccess(req, res, orgId, ['staff.manage', 'team.manage', 'org.manage']))) {
        return;
      }

      const nowIso = new Date().toISOString();
      const { data: revokedRows, error } = await db
        .from('staff_access_invitations')
        .update({ status: 'revoked', revoked_at: nowIso, revoked_by: req.user.id })
        .eq('organization_id', orgId)
        .eq('staff_id', staffId)
        .eq('status', 'pending')
        .select('id');

      if (error) return res.status(400).json({ error: error.message });

      await recordAuditLogDb(db, {
        organizationId: orgId,
        actorUserId: req.user.id,
        actorName: req.user.fullName,
        action: 'STAFF_ACCESS_LINK_REVOKED',
        entityType: 'staff_profiles',
        entityId: staffId,
        details: `Revoked ${(revokedRows || []).length} pending staff access link(s).`,
      });

      res.json({ revoked: true, count: (revokedRows || []).length });
    } catch (err) {
      next(err);
    }
  });

  async function validateStaffInvitationToken(db: SupabaseClient, rawToken: string) {
    const clean = String(rawToken || '').trim();
    if (!/^[A-Za-z0-9_-]{20,160}$/.test(clean)) {
      return { ok: false as const, status: 400, code: 'invalid', error: 'Malformed access link token.' };
    }
    const tokenHash = hashInviteToken(clean);
    const { data: invite, error: invErr } = await db
      .from('staff_access_invitations')
      .select('*')
      .eq('token_hash', tokenHash)
      .maybeSingle();

    if (invErr) {
      if (isMissingTableError(invErr)) {
        return { ok: false as const, status: 503, code: 'migration_required', error: 'Invitation storage unavailable.' };
      }
      return { ok: false as const, status: 400, code: 'error', error: invErr.message };
    }
    if (!invite) {
      return { ok: false as const, status: 404, code: 'invalid', error: 'This staff access link is invalid.' };
    }
    if (invite.status === 'revoked') {
      return { ok: false as const, status: 410, code: 'revoked', error: 'This staff access link has been revoked by an administrator.' };
    }
    if (invite.status === 'accepted') {
      const { data: activatedStaff } = await db
        .from('staff_profiles')
        .select('id, organization_id, auth_user_id, email, employment_status, password_setup_required')
        .eq('id', invite.staff_id)
        .eq('organization_id', invite.organization_id)
        .maybeSingle();

      if (activatedStaff?.employment_status === 'suspended' || activatedStaff?.employment_status === 'deactivated') {
        return {
          ok: false as const,
          status: 403,
          code: activatedStaff.employment_status,
          error: `Your staff access for this workspace is currently ${activatedStaff.employment_status}. Contact your workspace administrator.`,
        };
      }
      const isActivated = Boolean(activatedStaff && !activatedStaff.password_setup_required && activatedStaff.auth_user_id);
      return {
        ok: false as const,
        status: 410,
        code: isActivated ? 'account_already_activated' : 'used',
        invite,
        activatedStaff: activatedStaff || null,
        error: isActivated
          ? 'Your staff account has already been activated. Sign in with your email and password to open your Staff Execution Portal.'
          : 'This staff access link has already been used. Sign in if you have already set your password, or request a fresh invitation link from your administrator.',
      };
    }
    if (invite.status === 'expired' || new Date(invite.expires_at).getTime() <= Date.now()) {
      if (invite.status === 'pending') {
        await db
          .from('staff_access_invitations')
          .update({ status: 'expired' })
          .eq('id', invite.id);
      }
      return { ok: false as const, status: 410, code: 'expired', error: 'This staff access link has expired. Ask your workspace admin to generate a new one.' };
    }

    const [{ data: staff }, { data: org }] = await Promise.all([
      db
        .from('staff_profiles')
        .select('id, organization_id, auth_user_id, first_name, last_name, email, job_title, department, role_key, employment_status, password_setup_required')
        .eq('id', invite.staff_id)
        .eq('organization_id', invite.organization_id)
        .maybeSingle(),
      db
        .from('organizations')
        .select('id, name, status')
        .eq('id', invite.organization_id)
        .maybeSingle(),
    ]);

    if (!staff || !org) {
      return { ok: false as const, status: 404, code: 'invalid', error: 'Associated staff profile or workspace was not found.' };
    }
    if (staff.employment_status === 'deactivated' || staff.employment_status === 'suspended' || org.status === 'archived') {
      return {
        ok: false as const,
        status: 403,
        code: staff.employment_status === 'suspended' ? 'suspended' : 'deactivated',
        error:
          staff.employment_status === 'suspended'
            ? 'Your staff access for this workspace is temporarily suspended.'
            : 'Staff access for this workspace is deactivated.',
      };
    }
    return { ok: true as const, invite, staff, org, tokenHash };
  }

  async function finalizeStaffInvitationConsumption(params: {
    db: SupabaseClient;
    invite: any;
    staff: any;
    tokenHash: string;
    userId: string;
    verifiedEmail: string;
  }) {
    const { db, invite, staff, tokenHash, userId, verifiedEmail } = params;
    const cleanEmail = verifiedEmail.trim().toLowerCase();
    if (
      cleanEmail !== String(invite.email || '').trim().toLowerCase() ||
      cleanEmail !== String(staff.email || '').trim().toLowerCase()
    ) {
      return {
        ok: false as const,
        status: 403,
        error: 'Your signed-in account email does not match the invited staff email address.',
      };
    }

    if (typeof db.rpc === 'function') {
      const rpcRes = await db.rpc('consume_staff_access_invitation', {
        p_token_hash: tokenHash,
        p_user_id: userId,
        p_user_email: cleanEmail,
      });
      if (!rpcRes.error && rpcRes.data) {
        await emitStaffLifecycleWorkflowEvent(db, invite.organization_id, 'staff.member_joined', staff.id, {
          roleKey: staff.role_key,
          userId,
          invitationId: invite.id,
          joinedAt: new Date().toISOString(),
        });
        return { ok: true as const };
      }
      if (rpcRes.error && !isMissingRpcError(rpcRes.error)) {
        return { ok: false as const, status: 409, error: rpcRes.error.message };
      }
    }

    const roleId = await resolveOrgRoleId(db, invite.organization_id, staff.role_key);
    if (!roleId) {
      return { ok: false as const, status: 400, error: 'Workspace role configuration is missing.' };
    }

    // Conditionally consume pending token (one-time lock in non-RPC fallback)
    const nowIso = new Date().toISOString();
    const { data: consumedRow, error: consumeErr } = await db
      .from('staff_access_invitations')
      .update({
        status: 'accepted',
        accepted_at: nowIso,
        accepted_by_user_id: userId,
      })
      .eq('id', invite.id)
      .eq('status', 'pending')
      .select('id')
      .maybeSingle();

    if (consumeErr) {
      return { ok: false as const, status: 400, error: consumeErr.message };
    }
    if (!consumedRow) {
      return { ok: false as const, status: 409, error: 'This staff access link has already been used or revoked.' };
    }

    const revertPendingToken = async () => {
      try {
        await db
          .from('staff_access_invitations')
          .update({ status: 'pending', accepted_at: null, accepted_by_user_id: null })
          .eq('id', invite.id)
          .eq('status', 'accepted');
      } catch {
        // Best-effort rollback so transient DB failure never burns an unused invite link
      }
    };

    const initials =
      `${String(staff.first_name || '')[0] || ''}${String(staff.last_name || '')[0] || ''}`.toUpperCase() ||
      'ST';
    const { error: upErr } = await db.from('user_profiles').upsert(
      {
        id: userId,
        email: cleanEmail,
        full_name: `${staff.first_name} ${staff.last_name}`.trim(),
        avatar_initials: initials,
        status: 'active',
      },
      { onConflict: 'id' }
    );
    if (upErr) {
      await revertPendingToken();
      return { ok: false as const, status: 400, error: upErr.message };
    }

    const { error: memErr } = await db.from('organization_members').upsert(
      {
        organization_id: invite.organization_id,
        user_id: userId,
        role_id: roleId,
        membership_status: 'active',
      },
      { onConflict: 'organization_id,user_id' }
    );
    if (memErr) {
      await revertPendingToken();
      return { ok: false as const, status: 400, error: memErr.message };
    }

    const { error: spErr } = await db
      .from('staff_profiles')
      .update({
        auth_user_id: userId,
        employment_status: staff.employment_status === 'invited' ? 'active' : staff.employment_status,
        invite_status: 'active',
        password_setup_required: false,
      })
      .eq('id', staff.id)
      .eq('organization_id', invite.organization_id);
    if (spErr) {
      await revertPendingToken();
      return { ok: false as const, status: 400, error: spErr.message };
    }

    await emitStaffLifecycleWorkflowEvent(db, invite.organization_id, 'staff.member_joined', staff.id, {
      roleKey: staff.role_key,
      userId,
      invitationId: invite.id,
      joinedAt: new Date().toISOString(),
    });
    return { ok: true as const };
  }

  app.get('/api/staff-invitations/validate', async (req: any, res, next) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      const db = getDb(req);
      if (!db) return res.status(503).json({ error: 'Database unavailable.' });
      const check = await validateStaffInvitationToken(db, String(req.query?.token || ''));
      if (!check.ok) {
        let canOpenPortal = false;
        let organizationId: string | undefined;
        const authAdmin = getAuthAdmin(req);
        const authHeader = String(req.headers?.authorization || '');
        if (
          check.code === 'account_already_activated' &&
          authHeader.startsWith('Bearer ') &&
          authAdmin?.auth?.getUser &&
          (check as any).activatedStaff?.auth_user_id
        ) {
          try {
            const { data: callerData } = await authAdmin.auth.getUser(authHeader.slice(7).trim());
            const callerId = callerData?.user?.id;
            const callerEmail = String(callerData?.user?.email || '').trim().toLowerCase();
            if (
              callerId &&
              (callerId === (check as any).activatedStaff.auth_user_id ||
                callerEmail === String((check as any).activatedStaff.email || '').trim().toLowerCase())
            ) {
              canOpenPortal = true;
              organizationId = (check as any).activatedStaff.organization_id;
            }
          } catch {
            // Keep default false
          }
        }
        return res.status(check.status).json({
          valid: false,
          status: check.code,
          canOpenPortal,
          ...(organizationId ? { organizationId } : {}),
          error: check.error,
        });
      }
      const { invite, staff, org } = check;
      const { data: existingProfile } = await db
        .from('user_profiles')
        .select('id')
        .eq('email', String(invite.email).toLowerCase())
        .maybeSingle();

      res.json({
        valid: true,
        status: 'pending',
        invitation: {
          organizationId: org.id,
          organizationName: org.name,
          staffId: staff.id,
          firstName: staff.first_name,
          lastName: staff.last_name,
          fullName: `${staff.first_name} ${staff.last_name}`.trim(),
          email: invite.email,
          jobTitle: staff.job_title,
          department: staff.department,
          expiresAt: invite.expires_at,
          hasExistingAccount: Boolean(existingProfile?.id) && !staff.password_setup_required,
        },
      });
    } catch (err) {
      next(err);
    }
  });

  // Rate-limited, zero-enumeration invitation re-request endpoint
  const inviteRequestRateMap = new Map<string, number[]>();
  app.post('/api/staff-invitations/request-new', async (req: any, res, next) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      const email = String(req.body?.email || '').trim().toLowerCase();
      const reason = String(req.body?.reason || '').trim().slice(0, 400);
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return res.status(400).json({ error: 'Enter a valid work email address.' });
      }
      const clientIp = String(req.ip || req.headers?.['x-forwarded-for'] || 'unknown');
      const ipKey = crypto.createHash('sha256').update(clientIp).digest('hex').slice(0, 16);
      const now = Date.now();
      const recent = (inviteRequestRateMap.get(ipKey) || []).filter((t) => now - t < 15 * 60 * 1000);
      if (recent.length >= 5) {
        return res.status(429).json({ error: 'Too many requests. Please wait a few minutes before trying again.' });
      }
      recent.push(now);
      inviteRequestRateMap.set(ipKey, recent);

      const neutralResponse = {
        requested: true,
        message: 'If your email is registered with an active workspace, your administrator has been notified to send a fresh access link.',
      };

      const db = getDb(req);
      if (!db) return res.json(neutralResponse);

      const { data: matches } = await db
        .from('staff_profiles')
        .select('id, organization_id, first_name, last_name, email, employment_status')
        .eq('email', email)
        .limit(5);

      for (const sp of matches || []) {
        if (sp.employment_status === 'deactivated') continue;
        try {
          await db.from('staff_invitation_requests').insert({
            organization_id: sp.organization_id,
            staff_id: sp.id,
            email,
            reason: reason || 'Requested a new onboarding access link from expired/used link page.',
            status: 'pending',
            ip_hash: ipKey,
          });
        } catch {
          // Table may not be migrated yet
        }
        try {
          await insertNotification(db, {
            organizationId: sp.organization_id,
            recipientUserId: null,
            staffId: null,
            notificationType: 'staff_invite_requested',
            title: `New access link requested: ${sp.first_name} ${sp.last_name}`.trim(),
            body: `${email} requested a fresh Staff Execution Portal invitation link.`,
            entityType: 'staff_profiles',
            entityId: sp.id,
          });
        } catch {
          // Non-fatal
        }
      }
      res.json(neutralResponse);
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/staff-invitations/accept', requireAuth, async (req: any, res, next) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      const db = getDb(req);
      if (!db) return res.status(503).json({ error: 'Database unavailable.' });
      const check = await validateStaffInvitationToken(db, String(req.body?.token || ''));
      if (!check.ok) {
        return res.status(check.status).json({ error: check.error });
      }
      const result = await finalizeStaffInvitationConsumption({
        db,
        invite: check.invite,
        staff: check.staff,
        tokenHash: check.tokenHash,
        userId: req.user.id,
        verifiedEmail: String(req.user.email || ''),
      });
      if (!result.ok) {
        return res.status(result.status).json({ error: result.error });
      }

      await recordAuditLogDb(db, {
        organizationId: check.invite.organization_id,
        actorUserId: req.user.id,
        actorName: req.user.fullName || check.staff.email,
        action: 'STAFF_ACCESS_LINK_ACCEPTED',
        entityType: 'staff_access_invitations',
        entityId: check.invite.id,
        details: `Staff member ${check.staff.id} accepted onboarding access link.`,
      });

      res.json({
        accepted: true,
        organizationId: check.invite.organization_id,
        staffId: check.staff.id,
        email: check.invite.email,
        redirectPath: '/staff-portal',
      });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/staff-invitations/complete', async (req: any, res, next) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      const db = getDb(req);
      const authAdmin = getAuthAdmin(req);
      if (!db) return res.status(503).json({ error: 'Database unavailable.' });

      const check = await validateStaffInvitationToken(db, String(req.body?.token || ''));
      if (!check.ok) {
        return res.status(check.status).json({ error: check.error });
      }
      const { invite, staff, tokenHash } = check;
      const targetEmail = String(invite.email || '').trim().toLowerCase();

      // If caller already sends a Bearer JWT, verify signed-in email strictly matches invitation email
      const authHeader = String(req.headers?.authorization || '');
      if (authHeader.startsWith('Bearer ') && authAdmin?.auth?.getUser) {
        const jwt = authHeader.slice(7).trim();
        const { data: callerData } = await authAdmin.auth.getUser(jwt);
        if (callerData?.user?.id) {
          const callerEmail = String(callerData.user.email || '').trim().toLowerCase();
          if (callerEmail !== targetEmail) {
            return res.status(403).json({
              error: `You are currently signed in as ${callerEmail}. Sign out first before claiming an invite for ${targetEmail}.`,
            });
          }
          const consumed = await finalizeStaffInvitationConsumption({
            db,
            invite,
            staff,
            tokenHash,
            userId: callerData.user.id,
            verifiedEmail: callerEmail,
          });
          if (!consumed.ok) return res.status(consumed.status).json({ error: consumed.error });
          await recordAuditLogDb(db, {
            organizationId: invite.organization_id,
            actorUserId: callerData.user.id,
            actorName: `${staff.first_name} ${staff.last_name}`.trim(),
            action: 'STAFF_ACCESS_LINK_ACCEPTED',
            entityType: 'staff_access_invitations',
            entityId: invite.id,
            details: `Staff member ${staff.id} accepted onboarding access link via active session.`,
          });
          return res.json({
            accepted: true,
            organizationId: invite.organization_id,
            staffId: staff.id,
            email: targetEmail,
            redirectPath: '/staff-portal',
          });
        }
      }

      const password = typeof req.body?.password === 'string' ? req.body.password : '';
      if (!password || password.length < 8) {
        return res.status(400).json({
          error: 'Provide a strong password (at least 8 characters) or sign in with your existing account.',
        });
      }

      if (!authAdmin?.auth?.admin) {
        return res.status(503).json({ error: 'Authentication provisioning service unavailable.' });
      }

      let authUserId: string | null = staff.auth_user_id || null;
      let existingUserObj: any = null;

      if (authUserId && typeof authAdmin.auth.admin.getUserById === 'function') {
        const byId = await authAdmin.auth.admin.getUserById(authUserId);
        if (!byId.error && byId.data?.user) existingUserObj = byId.data.user;
      }
      if (!existingUserObj) {
        const matchedUser = await findAuthUserByEmail(authAdmin, targetEmail);
        if (matchedUser?.id) {
          existingUserObj = matchedUser;
          authUserId = matchedUser.id;
        }
      }

      if (existingUserObj?.id) {
        // Guard existing multi-org or previously activated user accounts from password overwrite
        const hasSignedInBefore = Boolean(existingUserObj.last_sign_in_at);
        const alreadyActiveUser =
          Boolean(existingUserObj.email_confirmed_at) && !staff.password_setup_required;
        if (hasSignedInBefore || alreadyActiveUser) {
          return res.status(409).json({
            requiresSignIn: true,
            email: targetEmail,
            error:
              'An account already exists for this email. Please sign in with your existing password on this page to activate access.',
          });
        }
        const updatedAuth = await authAdmin.auth.admin.updateUserById(existingUserObj.id, {
          password,
          email_confirm: true,
          user_metadata: {
            ...(existingUserObj.user_metadata || {}),
            full_name: `${staff.first_name} ${staff.last_name}`.trim(),
            password_setup_required: false,
          },
        });
        if (updatedAuth.error) {
          return res.status(400).json({ error: updatedAuth.error.message });
        }
        authUserId = existingUserObj.id;
      } else {
        const createdAuth = await authAdmin.auth.admin.createUser({
          email: targetEmail,
          password,
          email_confirm: true,
          user_metadata: {
            full_name: `${staff.first_name} ${staff.last_name}`.trim(),
            password_setup_required: false,
            organization_id: invite.organization_id,
          },
        });
        if (createdAuth.error || !createdAuth.data?.user?.id) {
          return res.status(400).json({
            error: createdAuth.error?.message || 'Unable to create your staff login.',
          });
        }
        authUserId = createdAuth.data.user.id;
      }

      const consumed = await finalizeStaffInvitationConsumption({
        db,
        invite,
        staff,
        tokenHash,
        userId: authUserId!,
        verifiedEmail: targetEmail,
      });
      if (!consumed.ok) {
        return res.status(consumed.status).json({ error: consumed.error });
      }

      await recordAuditLogDb(db, {
        organizationId: invite.organization_id,
        actorUserId: authUserId!,
        actorName: `${staff.first_name} ${staff.last_name}`.trim(),
        action: 'STAFF_ACCESS_LINK_ACCEPTED',
        entityType: 'staff_access_invitations',
        entityId: invite.id,
        details: `Staff member ${staff.id} completed access link onboarding.`,
      });

      res.json({
        accepted: true,
        organizationId: invite.organization_id,
        staffId: staff.id,
        email: targetEmail,
        redirectPath: '/staff-portal',
      });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/bi/staff/:staffId/assign', requireAuth, async (req: any, res, next) => {
    try {
      const db = getDb(req);
      if (!db) return res.status(503).json({ error: 'Database unavailable.' });
      const orgId = getOrgId(req);
      const { staffId } = req.params;
      if (!orgId || !isUuid(orgId) || !isUuid(staffId)) {
        return res.status(400).json({ error: 'Invalid workspace or staff ID.' });
      }
      if (
        !(await assertOrgAccess(req, res, orgId, [
          'staff.manage',
          'team.manage',
          'org.manage',
          'okr.review',
        ]))
      ) {
        return;
      }

      const { data: staff } = await db
        .from('staff_profiles')
        .select('*')
        .eq('id', staffId)
        .eq('organization_id', orgId)
        .maybeSingle();
      if (!staff) return res.status(404).json({ error: 'Staff profile not found in workspace.' });

      const { goalId, keyResultId, deliverableIds, role } = req.body || {};
      if (!goalId || !isUuid(goalId)) {
        return res.status(400).json({ error: 'Valid goalId is required.' });
      }

      await db.from('okr_goal_assignments').upsert(
        {
          organization_id: orgId,
          goal_id: goalId,
          key_result_id: isUuid(keyResultId) ? keyResultId : null,
          staff_id: staffId,
          assignment_role:
            role === 'owner' || role === 'reviewer' ? role : 'contributor',
          assigned_by: req.user.id,
        },
        { onConflict: 'organization_id,goal_id,key_result_id,staff_id' }
      );

      if (Array.isArray(deliverableIds) && deliverableIds.length > 0) {
        await db
          .from('daily_deliverables')
          .update({ assigned_staff_id: staffId })
          .in('id', deliverableIds)
          .eq('organization_id', orgId);
      }

      await insertNotification(db, {
        organizationId: orgId,
        recipientUserId: staff.auth_user_id,
        staffId: staff.id,
        notificationType: 'goal_assigned',
        title: 'You have been assigned a business goal / deliverable',
        body: 'Review your assigned Key Results and daily deliverables in My Execution Portal.',
        entityType: 'business_goals',
        entityId: goalId,
      });

      await recordAuditLogDb(db, {
        organizationId: orgId,
        actorUserId: req.user.id,
        actorName: req.user.fullName,
        action: 'STAFF_ASSIGNED_TO_OKR',
        entityType: 'staff_profiles',
        entityId: staffId,
        details: `Assigned to goal ${goalId}.`,
      });

      res.json({ assigned: true });
    } catch (err) {
      next(err);
    }
  });

  // ---------------------------------------------------------------------------
  // 4. STAFF EXECUTION PORTAL (STRICT SELF-SCOPED)
  // ---------------------------------------------------------------------------
  app.get('/api/bi/staff-portal/me', requireAuth, async (req: any, res, next) => {
    try {
      const db = getDb(req);
      if (!db) return res.status(503).json({ error: 'Database unavailable.' });
      const orgId = getOrgId(req);
      if (!orgId || !isUuid(orgId)) return res.status(400).json({ error: 'Select a workspace.' });
      if (
        !(await assertOrgAccess(req, res, orgId, [
          'okr.self',
          'deliverables.self',
          'reports.self',
          'okr.read',
          'org.manage',
        ]))
      ) {
        return;
      }

      const targetDate =
        typeof req.query?.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date)
          ? req.query.date
          : todayIsoDate();

      const { data: staffRow, error: staffErr } = await db
        .from('staff_profiles')
        .select('*')
        .eq('organization_id', orgId)
        .eq('auth_user_id', req.user.id)
        .maybeSingle();

      if (staffErr) return res.status(400).json({ error: staffErr.message });
      if (staffRow && (staffRow.employment_status === 'deactivated' || staffRow.employment_status === 'suspended')) {
        return res
          .status(403)
          .json({ error: `Your staff access for this workspace has been ${staffRow.employment_status}.` });
      }

      if (!staffRow) {
        return res.json({
          staffProfile: null,
          targetDate,
          deliverables: [],
          todayScore: calculateDailyPerformanceScores([], 85),
          keyResults: [],
          kpis: [],
          goals: [],
          reports: [],
          appraisals: [],
          notifications: [],
        });
      }

      const [delivRes, assignRes, krOwnerRes, reportsRes, appraisalsRes, notifRes] =
        await Promise.all([
          db
            .from('daily_deliverables')
            .select('*')
            .eq('organization_id', orgId)
            .eq('assigned_staff_id', staffRow.id)
            .eq('plan_status', 'approved')
            .order('due_date', { ascending: true }),
          db
            .from('okr_goal_assignments')
            .select('goal_id')
            .eq('organization_id', orgId)
            .eq('staff_id', staffRow.id),
          db
            .from('okr_key_results')
            .select('*')
            .eq('organization_id', orgId)
            .eq('owner_staff_id', staffRow.id)
            .eq('plan_approval_status', 'approved'),
          db
            .from('daily_performance_reports')
            .select('*')
            .eq('organization_id', orgId)
            .eq('staff_id', staffRow.id)
            .order('report_date', { ascending: false })
            .limit(30),
          db
            .from('performance_appraisals')
            .select('*')
            .eq('organization_id', orgId)
            .eq('staff_id', staffRow.id)
            .in('status', ['shared_with_staff', 'finalized'])
            .order('period_end', { ascending: false }),
          db
            .from('in_app_notifications')
            .select('*')
            .eq('organization_id', orgId)
            .eq('recipient_user_id', req.user.id)
            .order('created_at', { ascending: false })
            .limit(25),
        ]);

      const deliverables = (delivRes.data || []).map(mapDeliverableRow);
      const goalIds = Array.from(
        new Set([
          ...deliverables.map((d) => d.goalId),
          ...((assignRes.data || []).map((a: any) => a.goal_id) as string[]),
        ])
      ).filter(Boolean);

      let goals: any[] = [];
      let keyResults: OkrKeyResult[] = (krOwnerRes.data || []).map(mapKrRow);
      let kpis: OkrKpi[] = [];
      if (goalIds.length > 0) {
        const [gRes, kRes, kpRes] = await Promise.all([
          db.from('business_goals').select('*').eq('organization_id', orgId).in('id', goalIds),
          db
            .from('okr_key_results')
            .select('*')
            .eq('organization_id', orgId)
            .in('goal_id', goalIds)
            .eq('plan_approval_status', 'approved'),
          db.from('okr_kpis').select('*').eq('organization_id', orgId).in('goal_id', goalIds),
        ]);
        goals = gRes.data || [];
        keyResults = (kRes.data || []).map(mapKrRow);
        kpis = (kpRes.data || []).map(mapKpiRow);
      }

      const todayDeliverables = deliverables.filter((d) => d.dueDate === targetDate);
      const todayScore = calculateDailyPerformanceScores(
        todayDeliverables,
        Number(staffRow.daily_success_threshold ?? 85)
      );

      res.json({
        staffProfile: mapStaffRow(staffRow),
        targetDate,
        deliverables,
        todayScore,
        goals,
        keyResults,
        kpis,
        reports: (reportsRes.data || []).map(mapReportRow),
        appraisals: (appraisalsRes.data || []).map(mapAppraisalRow),
        notifications: (notifRes.data || []).map(mapNotificationRow),
      });
    } catch (err) {
      next(err);
    }
  });

  app.patch('/api/bi/deliverables/:id/report', requireAuth, async (req: any, res, next) => {
    try {
      const db = getDb(req);
      if (!db) return res.status(503).json({ error: 'Database unavailable.' });
      const orgId = getOrgId(req);
      const deliverableId = req.params.id;
      if (!orgId || !isUuid(orgId) || !isUuid(deliverableId)) {
        return res.status(400).json({ error: 'Invalid workspace or deliverable ID.' });
      }
      if (
        !(await assertOrgAccess(req, res, orgId, [
          'deliverables.self',
          'okr.self',
          'okr.review',
          'org.manage',
        ]))
      ) {
        return;
      }

      const { data: deliv } = await db
        .from('daily_deliverables')
        .select('*')
        .eq('id', deliverableId)
        .eq('organization_id', orgId)
        .maybeSingle();
      if (!deliv) return res.status(404).json({ error: 'Deliverable not found in workspace.' });
      if (deliv.plan_status !== 'approved') {
        return res
          .status(409)
          .json({ error: 'Draft deliverables cannot be reported until approved by management.' });
      }

      const isManager = await callerHasAnyOrgPermission(db, req, orgId, [
        'org.manage',
        'okr.review',
      ]);
      const { data: myStaff } = await db
        .from('staff_profiles')
        .select('id, employment_status')
        .eq('organization_id', orgId)
        .eq('auth_user_id', req.user.id)
        .maybeSingle();

      if (!isManager && (!myStaff || myStaff.employment_status === 'deactivated' || myStaff.employment_status === 'suspended' || deliv.assigned_staff_id !== myStaff.id)) {
        return res.status(403).json({ error: 'Active workspace staff access is required for your assigned deliverables.' });
      }

      if (!isManager && deliv.review_status === 'approved') {
        return res
          .status(409)
          .json({ error: 'Approved deliverables are locked and cannot be edited.' });
      }

      const body = req.body || {};
      const executionStatus = String(
        body.executionStatus || deliv.execution_status || 'pending'
      ) as DeliverableExecutionStatus;
      if (
        !['pending', 'completed', 'partially_completed', 'not_completed', 'blocked'].includes(
          executionStatus
        )
      ) {
        return res.status(400).json({ error: 'Invalid execution status.' });
      }

      // Prevent staff from tampering with review fields directly
      if (
        !isManager &&
        (body.reviewStatus !== undefined || body.approvedScore !== undefined)
      ) {
        return res
          .status(403)
          .json({ error: 'Only managers or administrators can set review approval status.' });
      }

      let evidenceItems: Array<{ title: string; url?: string; notes?: string }> = [];
      try {
        evidenceItems = Array.isArray(body.evidenceItems)
          ? sanitizeEvidenceItems(body.evidenceItems)
          : Array.isArray(deliv.evidence_items)
          ? deliv.evidence_items
          : [];
      } catch (evErr: any) {
        return res.status(400).json({ error: evErr?.message || 'Evidence links must use http:// or https://.' });
      }
      if (
        executionStatus === 'completed' &&
        deliv.requires_evidence &&
        evidenceItems.length === 0
      ) {
        return res.status(400).json({
          error: 'Evidence is required before marking this deliverable as completed.',
        });
      }

      const completionRatio =
        executionStatus === 'completed'
          ? 1
          : executionStatus === 'partially_completed'
          ? Math.max(0.05, Math.min(0.95, Number(body.completionRatio ?? 0.5)))
          : 0;

      const patch: Record<string, any> = {
        execution_status: executionStatus,
        completion_ratio: completionRatio,
        staff_notes:
          typeof body.staffNotes === 'string' ? body.staffNotes.trim() : deliv.staff_notes,
        blocker_reason:
          typeof body.blockerReason === 'string'
            ? body.blockerReason.trim()
            : deliv.blocker_reason,
        clarification_request:
          typeof body.clarificationRequest === 'string'
            ? body.clarificationRequest.trim()
            : deliv.clarification_request,
        evidence_items: evidenceItems,
        submitted_by: req.user.id,
        submitted_at: new Date().toISOString(),
        review_status: executionStatus === 'pending' ? 'unreported' : 'submitted_for_review',
      };

      const { data: updated, error } = await db
        .from('daily_deliverables')
        .update(patch)
        .eq('id', deliverableId)
        .eq('organization_id', orgId)
        .select('*')
        .single();
      if (error || !updated) {
        return res.status(400).json({ error: error?.message || 'Could not update deliverable.' });
      }

      if (Array.isArray(body.evidenceItems) && body.evidenceItems.length > 0 && deliv.assigned_staff_id) {
        for (const ev of body.evidenceItems) {
          if (!ev?.title) continue;
          await db.from('deliverable_evidence_attachments').insert({
            organization_id: orgId,
            deliverable_id: deliverableId,
            staff_id: deliv.assigned_staff_id,
            attachment_type: ev.url ? 'link' : 'note',
            title: String(ev.title).slice(0, 200),
            evidence_url: ev.url ? String(ev.url) : null,
            notes: String(ev.notes || ''),
            submitted_by: req.user.id,
          });
        }
      }

      await recordAuditLogDb(db, {
        organizationId: orgId,
        actorUserId: req.user.id,
        actorName: req.user.fullName,
        action: 'DELIVERABLE_PROGRESS_REPORTED',
        entityType: 'daily_deliverables',
        entityId: deliverableId,
        details: `Reported status=${executionStatus} (${Math.round(completionRatio * 100)}%).`,
      });

      await recordStaffActivityLog(db, {
        organizationId: orgId,
        staffId: deliv.assigned_staff_id || myStaff?.id || null,
        actorUserId: req.user.id,
        action: 'DELIVERABLE_PROGRESS_REPORTED',
        moduleKey: deliv.module_key || null,
        projectId: deliv.project_id || null,
        entityType: 'daily_deliverables',
        entityId: deliverableId,
        summary: `Reported "${deliv.title}" as ${executionStatus.replace(/_/g, ' ')} (${Math.round(completionRatio * 100)}%).`,
      });

      res.json(mapDeliverableRow(updated));
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/bi/daily-reports', requireAuth, async (req: any, res, next) => {
    try {
      const db = getDb(req);
      if (!db) return res.status(503).json({ error: 'Database unavailable.' });
      const orgId = getOrgId(req);
      if (!orgId || !isUuid(orgId)) return res.status(400).json({ error: 'Select a workspace.' });
      if (
        !(await assertOrgAccess(req, res, orgId, [
          'reports.self',
          'okr.self',
          'okr.review',
          'org.manage',
        ]))
      ) {
        return;
      }

      const body = req.body || {};
      const reportDate =
        typeof body.reportDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.reportDate)
          ? body.reportDate
          : todayIsoDate();

      const { data: myStaff } = await db
        .from('staff_profiles')
        .select('*')
        .eq('organization_id', orgId)
        .eq('auth_user_id', req.user.id)
        .maybeSingle();

      if (myStaff && myStaff.employment_status === 'deactivated') {
        return res.status(403).json({ error: 'Your staff access for this workspace has been deactivated.' });
      }

      const staffId = isUuid(body.staffId) ? body.staffId : myStaff?.id;
      if (!staffId) {
        return res.status(400).json({ error: 'No staff profile found for this user in workspace.' });
      }

      const isManager = await callerHasAnyOrgPermission(db, req, orgId, ['org.manage', 'okr.review']);
      if (!isManager && myStaff?.id !== staffId) {
        return res.status(403).json({ error: 'You can only submit your own daily report.' });
      }

      const { data: staffRow } = await db
        .from('staff_profiles')
        .select('*')
        .eq('id', staffId)
        .eq('organization_id', orgId)
        .maybeSingle();
      if (!staffRow) return res.status(404).json({ error: 'Staff profile not found.' });
      if (staffRow.employment_status === 'deactivated') {
        return res.status(403).json({ error: 'Deactivated staff cannot submit daily reports.' });
      }

      // Check existing active report for same staff & date
      const { data: existingReport } = await db
        .from('daily_performance_reports')
        .select('*')
        .eq('organization_id', orgId)
        .eq('staff_id', staffId)
        .eq('report_date', reportDate)
        .neq('status', 'superseded')
        .maybeSingle();

      let revisionNumber = 1;
      let previousReportId: string | null = null;

      if (existingReport) {
        if (existingReport.status !== 'returned_for_correction') {
          return res.status(409).json({
            error:
              existingReport.status === 'approved'
                ? 'This daily report has already been approved and cannot be overwritten.'
                : 'A daily report for this date has already been submitted and is awaiting review.',
          });
        }
        revisionNumber = Number(existingReport.revision_number || 1) + 1;
        previousReportId = existingReport.id;
        let supersededViaRpc = false;
        if (typeof db.rpc === 'function') {
          const supRpc = await db.rpc('supersede_returned_daily_report', {
            p_organization_id: orgId,
            p_report_id: existingReport.id,
          });
          if (!supRpc.error) {
            supersededViaRpc = true;
          } else if (!isMissingRpcError(supRpc.error)) {
            return res.status(400).json({ error: supRpc.error.message });
          }
        }
        if (!supersededViaRpc) {
          const { error: supErr } = await db
            .from('daily_performance_reports')
            .update({ status: 'superseded' })
            .eq('id', existingReport.id)
            .eq('organization_id', orgId);
          if (supErr) return res.status(400).json({ error: supErr.message });
        }
      }

      const { data: delivRows } = await db
        .from('daily_deliverables')
        .select('*')
        .eq('organization_id', orgId)
        .eq('assigned_staff_id', staffId)
        .eq('plan_status', 'approved')
        .eq('due_date', reportDate);

      const deliverables = (delivRows || []).map(mapDeliverableRow);
      if (deliverables.length === 0) {
        return res
          .status(400)
          .json({ error: `No approved deliverables assigned for ${reportDate}.` });
      }

      // Compute weighted score server-side (ignore any client-sent score numbers)
      const threshold = Number(staffRow.daily_success_threshold ?? 85);
      const scores = calculateDailyPerformanceScores(deliverables, threshold);

      const snapshot = deliverables.map((d) => ({
        deliverableId: d.id,
        title: d.title,
        weightPoints: d.weightPoints,
        executionStatus: d.executionStatus,
        reviewStatus:
          d.executionStatus === 'pending' ? 'unreported' : ('submitted_for_review' as const),
        completionRatio: d.completionRatio,
        blockerReason: d.blockerReason || undefined,
      }));

      // Mark reported deliverables submitted_for_review if not already approved
      await db
        .from('daily_deliverables')
        .update({ review_status: 'submitted_for_review' })
        .eq('organization_id', orgId)
        .eq('assigned_staff_id', staffId)
        .eq('due_date', reportDate)
        .eq('plan_status', 'approved')
        .neq('execution_status', 'pending')
        .neq('review_status', 'approved');

      const { data: created, error } = await db
        .from('daily_performance_reports')
        .insert({
          organization_id: orgId,
          staff_id: staffId,
          report_date: reportDate,
          expected_threshold: threshold,
          total_assigned_weight: scores.totalAssignedWeight,
          reported_score: scores.reportedPercentage,
          verified_score: scores.verifiedPercentage,
          approved_score: null,
          deliverables_snapshot: snapshot,
          completed_count: scores.completedCount,
          partial_count: scores.partialCount,
          incomplete_count: scores.incompleteCount,
          blocked_count: scores.blockedCount,
          summary_notes: String(body.summaryNotes || '').trim(),
          assistance_requested: String(body.assistanceRequested || '').trim(),
          evidence_summary: deliverables
            .filter((d) => d.evidenceItems.length > 0)
            .map((d) => ({ deliverableTitle: d.title, itemsCount: d.evidenceItems.length })),
          status: 'submitted',
          revision_number: revisionNumber,
          previous_report_id: previousReportId,
          submitted_by: req.user.id,
          submitted_at: new Date().toISOString(),
        })
        .select('*')
        .single();

      if (error || !created) {
        return res.status(400).json({ error: error?.message || 'Could not submit daily report.' });
      }

      if (staffRow.manager_staff_id) {
        const { data: mgr } = await db
          .from('staff_profiles')
          .select('id, auth_user_id')
          .eq('id', staffRow.manager_staff_id)
          .maybeSingle();
        if (mgr) {
          await insertNotification(db, {
            organizationId: orgId,
            recipientUserId: mgr.auth_user_id,
            staffId: mgr.id,
            notificationType: 'daily_report_submitted',
            title: `${staffRow.first_name} ${staffRow.last_name} submitted EOD report (${reportDate})`,
            body: `Reported weighted score: ${scores.reportedPercentage}% (Target ${threshold}%). Ready for review.`,
            entityType: 'daily_performance_reports',
            entityId: created.id,
          });
        }
      }

      await recordAuditLogDb(db, {
        organizationId: orgId,
        actorUserId: req.user.id,
        actorName: req.user.fullName,
        action: 'DAILY_REPORT_SUBMITTED',
        entityType: 'daily_performance_reports',
        entityId: created.id,
        details: `Submitted daily report for ${reportDate} (rev ${revisionNumber}), reported=${scores.reportedPercentage}%.`,
      });

      res.status(201).json(mapReportRow(created));
    } catch (err) {
      next(err);
    }
  });

  // ---------------------------------------------------------------------------
  // 5. MANAGEMENT MONITORING, REPORT REVIEW & APPRAISALS
  // ---------------------------------------------------------------------------
  app.get('/api/bi/management/overview', requireAuth, async (req: any, res, next) => {
    try {
      const db = getDb(req);
      if (!db) return res.status(503).json({ error: 'Database unavailable.' });
      const orgId = getOrgId(req);
      if (!orgId || !isUuid(orgId)) return res.status(400).json({ error: 'Select a workspace.' });
      if (
        !(await assertOrgAccess(req, res, orgId, [
          'okr.read',
          'okr.review',
          'reports.read',
          'org.manage',
        ]))
      ) {
        return;
      }

      const [staffRes, delivRes, reportsRes, goalsRes, krRes, kpiRes] = await Promise.all([
        db.from('staff_profiles').select('*').eq('organization_id', orgId),
        db.from('daily_deliverables').select('*').eq('organization_id', orgId).eq('plan_status', 'approved'),
        db
          .from('daily_performance_reports')
          .select('*')
          .eq('organization_id', orgId)
          .neq('status', 'superseded')
          .order('report_date', { ascending: false }),
        db.from('business_goals').select('*').eq('organization_id', orgId),
        db.from('okr_key_results').select('*').eq('organization_id', orgId),
        db.from('okr_kpis').select('*').eq('organization_id', orgId),
      ]);

      const staffList = (staffRes.data || []).map(mapStaffRow);
      const deliverables = (delivRes.data || []).map(mapDeliverableRow);
      const reports = (reportsRes.data || []).map(mapReportRow);
      const today = todayIsoDate();

      const staffSummaries = staffList.map((staff) => {
        const myDelivs = deliverables.filter((d) => d.assignedStaffId === staff.id);
        const todayDelivs = myDelivs.filter((d) => d.dueDate === today);
        const todayScores = calculateDailyPerformanceScores(
          todayDelivs,
          staff.dailySuccessThreshold
        );
        const myReports = reports.filter((r) => r.staffId === staff.id);
        const approvedReports = myReports.filter(
          (r) => r.status === 'approved' && r.approvedScore !== null
        );
        const avgReported =
          myReports.length > 0
            ? Math.round(
                (myReports.reduce((s, r) => s + r.reportedScore, 0) / myReports.length) * 100
              ) / 100
            : 0;
        const avgApproved =
          approvedReports.length > 0
            ? Math.round(
                (approvedReports.reduce((s, r) => s + Number(r.approvedScore || 0), 0) /
                  approvedReports.length) *
                  100
              ) / 100
            : 0;

        const overdueCount = myDelivs.filter(
          (d) =>
            d.dueDate < today &&
            d.executionStatus !== 'completed' &&
            d.reviewStatus !== 'approved'
        ).length;
        const blockedCount = myDelivs.filter((d) => d.executionStatus === 'blocked').length;

        return {
          staff,
          todayScores,
          totalDeliverables: myDelivs.length,
          completedDeliverables: myDelivs.filter((d) => d.executionStatus === 'completed').length,
          overdueCount,
          blockedCount,
          reportsCount: myReports.length,
          pendingReviewReportsCount: myReports.filter((r) => r.status === 'submitted').length,
          avgReportedScore: avgReported,
          avgApprovedScore: avgApproved,
        };
      });

      res.json({
        today,
        goals: goalsRes.data || [],
        keyResults: (krRes.data || []).map(mapKrRow),
        kpis: (kpiRes.data || []).map(mapKpiRow),
        staffSummaries,
        pendingReports: reports.filter((r) => r.status === 'submitted'),
        recentReports: reports.slice(0, 40),
        blockedDeliverables: deliverables.filter((d) => d.executionStatus === 'blocked'),
        overdueDeliverables: deliverables.filter(
          (d) =>
            d.dueDate < today &&
            d.executionStatus !== 'completed' &&
            d.reviewStatus !== 'approved'
        ),
      });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/bi/management/staff/:staffId', requireAuth, async (req: any, res, next) => {
    try {
      const db = getDb(req);
      if (!db) return res.status(503).json({ error: 'Database unavailable.' });
      const orgId = getOrgId(req);
      const { staffId } = req.params;
      if (!orgId || !isUuid(orgId) || !isUuid(staffId)) {
        return res.status(400).json({ error: 'Invalid workspace or staff ID.' });
      }
      if (
        !(await assertOrgAccess(req, res, orgId, [
          'okr.read',
          'okr.review',
          'reports.read',
          'org.manage',
        ]))
      ) {
        return;
      }

      const { data: staffRow } = await db
        .from('staff_profiles')
        .select('*')
        .eq('id', staffId)
        .eq('organization_id', orgId)
        .maybeSingle();
      if (!staffRow) return res.status(404).json({ error: 'Staff member not found.' });

      const [delivRes, reportsRes, krRes, appraisalsRes] = await Promise.all([
        db
          .from('daily_deliverables')
          .select('*')
          .eq('organization_id', orgId)
          .eq('assigned_staff_id', staffId)
          .order('due_date', { ascending: false }),
        db
          .from('daily_performance_reports')
          .select('*')
          .eq('organization_id', orgId)
          .eq('staff_id', staffId)
          .order('report_date', { ascending: false }),
        db
          .from('okr_key_results')
          .select('*')
          .eq('organization_id', orgId)
          .eq('owner_staff_id', staffId),
        db
          .from('performance_appraisals')
          .select('*')
          .eq('organization_id', orgId)
          .eq('staff_id', staffId)
          .order('period_end', { ascending: false }),
      ]);

      res.json({
        staff: mapStaffRow(staffRow),
        deliverables: (delivRes.data || []).map(mapDeliverableRow),
        reports: (reportsRes.data || []).map(mapReportRow),
        keyResults: (krRes.data || []).map(mapKrRow),
        appraisals: (appraisalsRes.data || []).map(mapAppraisalRow),
      });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/bi/daily-reports/:reportId/review', requireAuth, async (req: any, res, next) => {
    try {
      const db = getDb(req);
      if (!db) return res.status(503).json({ error: 'Database unavailable.' });
      const orgId = getOrgId(req);
      const { reportId } = req.params;
      if (!orgId || !isUuid(orgId) || !isUuid(reportId)) {
        return res.status(400).json({ error: 'Invalid workspace or report ID.' });
      }
      if (!(await assertOrgAccess(req, res, orgId, ['okr.review', 'approvals.review', 'org.manage']))) {
        return;
      }

      const body = req.body || {};
      const action = String(body.action || '');
      if (action !== 'approve' && action !== 'return_for_correction') {
        return res
          .status(400)
          .json({ error: 'Review action must be approve or return_for_correction.' });
      }

      const { data: report } = await db
        .from('daily_performance_reports')
        .select('*')
        .eq('id', reportId)
        .eq('organization_id', orgId)
        .maybeSingle();
      if (!report) return res.status(404).json({ error: 'Daily report not found.' });
      if (report.status === 'superseded') {
        return res.status(409).json({ error: 'Superseded report revisions cannot be reviewed.' });
      }

      const nextReviewStatus = action === 'approve' ? 'approved' : 'returned_for_correction';
      const nowIso = new Date().toISOString();

      await db
        .from('daily_deliverables')
        .update({
          review_status: nextReviewStatus,
          reviewed_by: req.user.id,
          reviewed_at: nowIso,
          review_feedback: String(body.reviewNotes || '').trim(),
        })
        .eq('organization_id', orgId)
        .eq('assigned_staff_id', report.staff_id)
        .eq('due_date', report.report_date)
        .eq('plan_status', 'approved');

      const { data: delivRows } = await db
        .from('daily_deliverables')
        .select('*')
        .eq('organization_id', orgId)
        .eq('assigned_staff_id', report.staff_id)
        .eq('due_date', report.report_date)
        .eq('plan_status', 'approved');

      const deliverables = (delivRows || []).map(mapDeliverableRow);
      const scores = calculateDailyPerformanceScores(
        deliverables,
        Number(report.expected_threshold ?? 85)
      );

      const { data: updated, error } = await db
        .from('daily_performance_reports')
        .update({
          status: action === 'approve' ? 'approved' : 'returned_for_correction',
          verified_score: scores.verifiedPercentage,
          approved_score: action === 'approve' ? scores.approvedPercentage : null,
          reviewed_by: req.user.id,
          reviewed_at: nowIso,
          review_notes: String(body.reviewNotes || '').trim(),
        })
        .eq('id', reportId)
        .eq('organization_id', orgId)
        .select('*')
        .single();

      if (error || !updated) {
        return res.status(400).json({ error: error?.message || 'Could not save report review.' });
      }

      const { data: staff } = await db
        .from('staff_profiles')
        .select('id, auth_user_id')
        .eq('id', report.staff_id)
        .maybeSingle();

      if (staff) {
        await insertNotification(db, {
          organizationId: orgId,
          recipientUserId: staff.auth_user_id,
          staffId: staff.id,
          notificationType:
            action === 'approve' ? 'daily_report_approved' : 'daily_report_returned',
          title:
            action === 'approve'
              ? `Daily report approved (${report.report_date})`
              : `Daily report returned for correction (${report.report_date})`,
          body:
            action === 'approve'
              ? `Approved weighted score: ${scores.approvedPercentage}%. ${String(body.reviewNotes || '')}`.trim()
              : `Manager feedback: ${String(body.reviewNotes || 'Please update deliverables and resubmit.')}`,
          entityType: 'daily_performance_reports',
          entityId: reportId,
        });
      }

      await recordAuditLogDb(db, {
        organizationId: orgId,
        actorUserId: req.user.id,
        actorName: req.user.fullName,
        action: action === 'approve' ? 'DAILY_REPORT_APPROVED' : 'DAILY_REPORT_RETURNED',
        entityType: 'daily_performance_reports',
        entityId: reportId,
        details: `Reviewed report for ${report.report_date}: status=${updated.status}, approvedScore=${updated.approved_score ?? 'null'}.`,
      });

      res.json(mapReportRow(updated));
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/bi/management/ai-insights', requireAuth, async (req: any, res, next) => {
    try {
      const db = getDb(req);
      if (!db) return res.status(503).json({ error: 'Database unavailable.' });
      const orgId = getOrgId(req);
      if (!orgId || !isUuid(orgId)) return res.status(400).json({ error: 'Select a workspace.' });
      if (!(await assertOrgAccess(req, res, orgId, ['okr.review', 'org.manage', 'ai.use']))) {
        return;
      }

      const [orgRes, staffRes, goalsRes, reportsRes] = await Promise.all([
        db.from('organizations').select('name').eq('id', orgId).maybeSingle(),
        db.from('staff_profiles').select('*').eq('organization_id', orgId),
        db.from('business_goals').select('title, target_value, current_value, status').eq('organization_id', orgId),
        db
          .from('daily_performance_reports')
          .select('*')
          .eq('organization_id', orgId)
          .neq('status', 'superseded')
          .order('report_date', { ascending: false })
          .limit(30),
      ]);

      const reports = (reportsRes.data || []).map(mapReportRow);
      const staff = (staffRes.data || []).map(mapStaffRow);
      const staffSummary = staff.map((s) => {
        const sReports = reports.filter((r) => r.staffId === s.id);
        const approved = sReports.filter((r) => r.status === 'approved' && r.approvedScore !== null);
        return {
          name: s.fullName,
          department: s.department,
          reportsCount: sReports.length,
          avgApprovedScore:
            approved.length > 0
              ? approved.reduce((sum, r) => sum + Number(r.approvedScore || 0), 0) / approved.length
              : null,
          blockedTotal: sReports.reduce((sum, r) => sum + r.blockedCount, 0),
        };
      });

      const insights = await generateManagementInsightsAi({
        orgName: orgRes.data?.name || 'Workspace',
        goalsSummary: goalsRes.data || [],
        staffPerformanceSummary: staffSummary,
        recentReports: reports,
        textClient,
      });

      res.json(insights);
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/bi/appraisals', requireAuth, async (req: any, res, next) => {
    try {
      const db = getDb(req);
      if (!db) return res.status(503).json({ error: 'Database unavailable.' });
      const orgId = getOrgId(req);
      if (!orgId || !isUuid(orgId)) return res.status(400).json({ error: 'Select a workspace.' });
      if (
        !(await assertOrgAccess(req, res, orgId, [
          'appraisal.manage',
          'okr.review',
          'org.manage',
          'reports.read',
        ]))
      ) {
        return;
      }

      const { data, error } = await db
        .from('performance_appraisals')
        .select('*')
        .eq('organization_id', orgId)
        .order('period_end', { ascending: false });
      if (error) return res.status(400).json({ error: error.message });
      res.json((data || []).map(mapAppraisalRow));
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/bi/appraisals', requireAuth, async (req: any, res, next) => {
    try {
      const db = getDb(req);
      if (!db) return res.status(503).json({ error: 'Database unavailable.' });
      const orgId = getOrgId(req);
      if (!orgId || !isUuid(orgId)) return res.status(400).json({ error: 'Select a workspace.' });
      if (!(await assertOrgAccess(req, res, orgId, ['appraisal.manage', 'okr.review', 'org.manage']))) {
        return;
      }

      const body = req.body || {};
      const staffId = String(body.staffId || '');
      const periodLabel = String(body.periodLabel || '').trim();
      const periodStart = String(body.periodStart || '').trim();
      const periodEnd = String(body.periodEnd || '').trim();

      if (
        !isUuid(staffId) ||
        !periodLabel ||
        !/^\d{4}-\d{2}-\d{2}$/.test(periodStart) ||
        !/^\d{4}-\d{2}-\d{2}$/.test(periodEnd) ||
        periodEnd < periodStart
      ) {
        return res
          .status(400)
          .json({ error: 'Provide valid staffId, periodLabel, periodStart, and periodEnd.' });
      }

      const { data: staff } = await db
        .from('staff_profiles')
        .select('*')
        .eq('id', staffId)
        .eq('organization_id', orgId)
        .maybeSingle();
      if (!staff) return res.status(404).json({ error: 'Staff profile not found.' });

      const [delivRes, reportsRes, krRes, kpiRes] = await Promise.all([
        db
          .from('daily_deliverables')
          .select('*')
          .eq('organization_id', orgId)
          .eq('assigned_staff_id', staffId)
          .eq('plan_status', 'approved'),
        db
          .from('daily_performance_reports')
          .select('*')
          .eq('organization_id', orgId)
          .eq('staff_id', staffId),
        db
          .from('okr_key_results')
          .select('title, progress_percent, status')
          .eq('organization_id', orgId)
          .eq('owner_staff_id', staffId),
        db
          .from('okr_kpis')
          .select('name, current_value, target_value, unit, measurement_source_type')
          .eq('organization_id', orgId)
          .eq('owner_staff_id', staffId),
      ]);

      const metrics = computeAppraisalMetricsFromRecords({
        deliverables: (delivRes.data || []).map(mapDeliverableRow),
        reports: (reportsRes.data || []).map(mapReportRow),
        periodStart,
        periodEnd,
      });

      const q = Math.min(5, Math.max(0, Number(body.qualityScore ?? 0)));
      const t = Math.min(5, Math.max(0, Number(body.timelinessScore ?? 0)));
      const c = Math.min(5, Math.max(0, Number(body.consistencyScore ?? 0)));
      const i = Math.min(5, Math.max(0, Number(body.initiativeScore ?? 0)));
      const col = Math.min(5, Math.max(0, Number(body.collaborationScore ?? 0)));
      const overallRating =
        Math.round(((q + t + c + i + col) / 5) * 100) / 100;

      // Never allow AI or creation endpoint to auto-approve salary modifications without explicit human review
      const salaryReviewStatus =
        body.salaryReviewStatus === 'recommended_for_review' ||
        body.salaryReviewStatus === 'deferred'
          ? body.salaryReviewStatus
          : 'not_applicable';

      const { data: created, error } = await db
        .from('performance_appraisals')
        .insert({
          organization_id: orgId,
          staff_id: staffId,
          reviewer_user_id: req.user.id,
          period_label: periodLabel,
          period_start: periodStart,
          period_end: periodEnd,
          deliverable_completion_rate: metrics.deliverableCompletionRate,
          avg_daily_reported_score: metrics.avgDailyReportedScore,
          avg_daily_approved_score: metrics.avgDailyApprovedScore,
          days_meeting_threshold: metrics.daysMeetingThreshold,
          total_reporting_days: metrics.totalReportingDays,
          blocked_incidents: metrics.blockedIncidents,
          kr_contribution_summary: (krRes.data || []).map((k: any) => ({
            title: k.title,
            progressPercent: Number(k.progress_percent || 0),
            status: k.status,
          })),
          kpi_summary: (kpiRes.data || []).map((k: any) => ({
            name: k.name,
            currentValue: Number(k.current_value || 0),
            targetValue: Number(k.target_value || 0),
            unit: k.unit,
            sourceType: k.measurement_source_type,
          })),
          quality_score: q,
          timeliness_score: t,
          consistency_score: c,
          initiative_score: i,
          collaboration_score: col,
          overall_rating: overallRating,
          manager_notes: String(body.managerNotes || '').trim(),
          recommended_action: ['none', 'recognition', 'training_support', 'merit_review', 'pip_support'].includes(
            body.recommendedAction
          )
            ? body.recommendedAction
            : 'none',
          salary_review_status: salaryReviewStatus,
          salary_review_notes: String(body.salaryReviewNotes || '').trim(),
          status: 'draft',
        })
        .select('*')
        .single();

      if (error || !created) {
        return res.status(400).json({ error: error?.message || 'Could not create appraisal.' });
      }

      await recordAuditLogDb(db, {
        organizationId: orgId,
        actorUserId: req.user.id,
        actorName: req.user.fullName,
        action: 'PERFORMANCE_APPRAISAL_CREATED',
        entityType: 'performance_appraisals',
        entityId: created.id,
        details: `Created appraisal "${periodLabel}" for ${staff.first_name} ${staff.last_name}.`,
      });

      res.status(201).json(mapAppraisalRow(created));
    } catch (err) {
      next(err);
    }
  });

  app.patch('/api/bi/appraisals/:id', requireAuth, async (req: any, res, next) => {
    try {
      const db = getDb(req);
      if (!db) return res.status(503).json({ error: 'Database unavailable.' });
      const orgId = getOrgId(req);
      const appraisalId = req.params.id;
      if (!orgId || !isUuid(orgId) || !isUuid(appraisalId)) {
        return res.status(400).json({ error: 'Invalid workspace or appraisal ID.' });
      }
      if (!(await assertOrgAccess(req, res, orgId, ['appraisal.manage', 'okr.review', 'org.manage']))) {
        return;
      }

      const { data: existing, error: fetchErr } = await db
        .from('performance_appraisals')
        .select('*')
        .eq('id', appraisalId)
        .eq('organization_id', orgId)
        .maybeSingle();
      if (fetchErr) return res.status(400).json({ error: fetchErr.message });
      if (!existing) return res.status(404).json({ error: 'Appraisal not found.' });

      if (existing.status === 'finalized') {
        return res.status(409).json({ error: 'Finalized appraisals are locked and cannot be edited.' });
      }

      const body = req.body || {};
      if (
        body.salaryReviewStatus === 'approved_by_human' ||
        body.approvedBy !== undefined ||
        body.approvedAt !== undefined
      ) {
        return res.status(403).json({
          error:
            'Salary approval and approval timestamps can only be set through the dedicated human salary-decision endpoint by an authorized approver.',
        });
      }

      const patch: Record<string, any> = {};

      if (typeof body.managerNotes === 'string') patch.manager_notes = body.managerNotes.trim();
      if (typeof body.salaryReviewNotes === 'string') {
        patch.salary_review_notes = body.salaryReviewNotes.trim();
      }
      if (
        ['none', 'recognition', 'training_support', 'merit_review', 'pip_support'].includes(
          body.recommendedAction
        )
      ) {
        patch.recommended_action = body.recommendedAction;
      }
      if (['not_applicable', 'recommended_for_review', 'deferred'].includes(body.salaryReviewStatus)) {
        patch.salary_review_status = body.salaryReviewStatus;
      }

      const q = body.qualityScore !== undefined ? Number(body.qualityScore) : Number(existing.quality_score);
      const t = body.timelinessScore !== undefined ? Number(body.timelinessScore) : Number(existing.timeliness_score);
      const c = body.consistencyScore !== undefined ? Number(body.consistencyScore) : Number(existing.consistency_score);
      const i = body.initiativeScore !== undefined ? Number(body.initiativeScore) : Number(existing.initiative_score);
      const col = body.collaborationScore !== undefined ? Number(body.collaborationScore) : Number(existing.collaboration_score);
      patch.quality_score = Math.min(5, Math.max(0, q));
      patch.timeliness_score = Math.min(5, Math.max(0, t));
      patch.consistency_score = Math.min(5, Math.max(0, c));
      patch.initiative_score = Math.min(5, Math.max(0, i));
      patch.collaboration_score = Math.min(5, Math.max(0, col));
      patch.overall_rating =
        Math.round(
          ((patch.quality_score +
            patch.timeliness_score +
            patch.consistency_score +
            patch.initiative_score +
            patch.collaboration_score) /
            5) *
            100
        ) / 100;

      if (['draft', 'shared_with_staff', 'finalized'].includes(body.status)) {
        patch.status = body.status;
      }

      const { data: updated, error } = await db
        .from('performance_appraisals')
        .update(patch)
        .eq('id', appraisalId)
        .eq('organization_id', orgId)
        .select('*')
        .single();
      if (error || !updated) {
        return res.status(400).json({ error: error?.message || 'Could not update appraisal.' });
      }

      if (updated.status === 'shared_with_staff' || updated.status === 'finalized') {
        const { data: staff } = await db
          .from('staff_profiles')
          .select('id, auth_user_id')
          .eq('id', updated.staff_id)
          .maybeSingle();
        if (staff) {
          await insertNotification(db, {
            organizationId: orgId,
            recipientUserId: staff.auth_user_id,
            staffId: staff.id,
            notificationType: 'appraisal_published',
            title: `Performance appraisal ${updated.status === 'finalized' ? 'finalized' : 'shared'}: ${updated.period_label}`,
            body: `Overall rating: ${updated.overall_rating}/5. Review feedback in My Execution Portal.`,
            entityType: 'performance_appraisals',
            entityId: updated.id,
          });
        }
      }

      await recordAuditLogDb(db, {
        organizationId: orgId,
        actorUserId: req.user.id,
        actorName: req.user.fullName,
        action: 'PERFORMANCE_APPRAISAL_UPDATED',
        entityType: 'performance_appraisals',
        entityId: updated.id,
        details: `Updated appraisal status=${updated.status}, salaryReviewStatus=${updated.salary_review_status}.`,
      });

      res.json(mapAppraisalRow(updated));
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/bi/appraisals/:id/salary-decision', requireAuth, async (req: any, res, next) => {
    try {
      const db = getDb(req);
      if (!db) return res.status(503).json({ error: 'Database unavailable.' });
      const orgId = getOrgId(req);
      const appraisalId = req.params.id;
      if (!orgId || !isUuid(orgId) || !isUuid(appraisalId)) {
        return res.status(400).json({ error: 'Invalid workspace or appraisal ID.' });
      }
      if (!(await assertOrgAccess(req, res, orgId))) {
        return;
      }

      // Dedicated strict permission gate: requires explicit salary.approve (or * / platform admin)
      const hasSalaryPerm = await callerHasStrictPermission(db, req, orgId, 'salary.approve');
      if (!hasSalaryPerm) {
        return res.status(403).json({
          error: 'Explicit salary.approve permission is required to approve or reject salary reviews.',
        });
      }

      const body = req.body || {};
      const decision = String(body.decision || '').trim();
      const notes = String(body.notes || '').trim();
      if (!['approved', 'rejected', 'deferred'].includes(decision)) {
        return res.status(400).json({ error: 'Decision must be approved, rejected, or deferred.' });
      }

      const { data: existing, error: fetchErr } = await db
        .from('performance_appraisals')
        .select('*')
        .eq('id', appraisalId)
        .eq('organization_id', orgId)
        .maybeSingle();
      if (fetchErr) return res.status(400).json({ error: fetchErr.message });
      if (!existing) return res.status(404).json({ error: 'Appraisal not found.' });

      if (existing.status === 'finalized') {
        return res.status(409).json({
          error: 'Finalized appraisals are locked and cannot receive salary decision changes.',
        });
      }

      const { data: targetStaff } = await db
        .from('staff_profiles')
        .select('id, auth_user_id, first_name, last_name')
        .eq('id', existing.staff_id)
        .eq('organization_id', orgId)
        .maybeSingle();

      if (targetStaff?.auth_user_id && targetStaff.auth_user_id === req.user.id) {
        return res.status(403).json({ error: 'You cannot approve your own salary review.' });
      }

      const nextSalaryStatus =
        decision === 'approved'
          ? 'approved_by_human'
          : decision === 'rejected'
          ? 'not_applicable'
          : 'deferred';
      const nowIso = new Date().toISOString();

      let updatedAppraisal: any = null;
      let approvalRecord: any = null;
      let usedRpc = false;

      if (typeof db.rpc === 'function') {
        const rpcRes = await db.rpc('approve_appraisal_salary_tx', {
          p_organization_id: orgId,
          p_appraisal_id: appraisalId,
          p_decided_by: req.user.id,
          p_decision: decision,
          p_notes: notes,
        });
        if (!rpcRes.error && rpcRes.data) {
          updatedAppraisal = rpcRes.data.appraisal;
          approvalRecord = rpcRes.data.approval;
          usedRpc = true;
        } else if (rpcRes.error && !isMissingRpcError(rpcRes.error)) {
          return res.status(400).json({ error: rpcRes.error.message });
        }
      }

      if (!usedRpc) {
        const { data: insertedApproval, error: appErr } = await db
          .from('appraisal_salary_approvals')
          .insert({
            organization_id: orgId,
            appraisal_id: appraisalId,
            staff_id: existing.staff_id,
            decision,
            decided_by: req.user.id,
            decided_at: nowIso,
            notes,
          })
          .select('*')
          .single();
        if (appErr && !isMissingTableError(appErr)) {
          return res.status(400).json({ error: appErr.message });
        }
        approvalRecord = insertedApproval || {
          organization_id: orgId,
          appraisal_id: appraisalId,
          staff_id: existing.staff_id,
          decision,
          decided_by: req.user.id,
          decided_at: nowIso,
          notes,
        };

        const patch: Record<string, any> = {
          salary_review_status: nextSalaryStatus,
          ...(notes ? { salary_review_notes: notes } : {}),
        };
        if (decision === 'approved') {
          patch.approved_by = req.user.id;
          patch.approved_at = nowIso;
        }
        const { data: updated, error: updErr } = await db
          .from('performance_appraisals')
          .update(patch)
          .eq('id', appraisalId)
          .eq('organization_id', orgId)
          .select('*')
          .single();
        if (updErr || !updated) {
          return res.status(400).json({ error: updErr?.message || 'Could not record salary decision.' });
        }
        updatedAppraisal = updated;
      }

      await recordAuditLogDb(db, {
        organizationId: orgId,
        actorUserId: req.user.id,
        actorName: req.user.fullName,
        action: `APPRAISAL_SALARY_${decision.toUpperCase()}`,
        entityType: 'performance_appraisals',
        entityId: appraisalId,
        details: `Recorded human salary decision="${decision}" for staff ${existing.staff_id}.`,
      });

      res.json({
        ...mapAppraisalRow(updatedAppraisal),
        approval: approvalRecord,
      });
    } catch (err) {
      next(err);
    }
  });

  // ---------------------------------------------------------------------------
  // 6. IN-APP NOTIFICATIONS (STRICT ACTIVE ORG + RECIPIENT SCOPING)
  // ---------------------------------------------------------------------------
  async function resolveActiveUserOrgIds(db: SupabaseClient, req: any): Promise<string[]> {
    const orgs = await getAccessibleOrganizationsDb(db, req.user, Boolean(req.isPlatformAdmin));
    return orgs.map((o) => o.id).filter(isUuid);
  }

  app.get('/api/notifications', requireAuth, async (req: any, res, next) => {
    try {
      const db = getDb(req);
      if (!db) return res.status(503).json({ error: 'Database unavailable.' });
      const requestedOrgId = getOrgId(req);

      let scopedOrgIds: string[] = [];
      if (requestedOrgId && requestedOrgId !== 'all') {
        if (!isUuid(requestedOrgId)) {
          return res.status(400).json({ error: 'Invalid workspace ID.' });
        }
        if (!(await assertOrgAccess(req, res, requestedOrgId))) {
          return;
        }
        scopedOrgIds = [requestedOrgId];
      } else {
        scopedOrgIds = await resolveActiveUserOrgIds(db, req);
        if (scopedOrgIds.length === 0) {
          return res.json([]);
        }
      }

      let query = db
        .from('in_app_notifications')
        .select('*')
        .eq('recipient_user_id', req.user.id)
        .order('created_at', { ascending: false })
        .limit(30);

      if (scopedOrgIds.length === 1) {
        query = query.eq('organization_id', scopedOrgIds[0]);
      } else {
        query = query.in('organization_id', scopedOrgIds);
      }

      const { data, error } = await query;
      if (error) {
        if (isMissingTableError(error)) return res.json([]);
        return res.status(400).json({ error: error.message });
      }
      res.json((data || []).map(mapNotificationRow));
    } catch (err) {
      next(err);
    }
  });

  app.patch('/api/notifications/:id/read', requireAuth, async (req: any, res, next) => {
    try {
      const db = getDb(req);
      if (!db) return res.status(503).json({ error: 'Database unavailable.' });
      if (!isUuid(req.params.id)) return res.status(400).json({ error: 'Invalid notification ID.' });
      const requestedOrgId = getOrgId(req);
      if (requestedOrgId && requestedOrgId !== 'all' && !isUuid(requestedOrgId)) {
        return res.status(400).json({ error: 'Invalid workspace ID.' });
      }

      const { data: existing, error: fetchErr } = await db
        .from('in_app_notifications')
        .select('*')
        .eq('id', req.params.id)
        .eq('recipient_user_id', req.user.id)
        .maybeSingle();
      if (fetchErr) return res.status(400).json({ error: fetchErr.message });
      if (!existing) return res.status(404).json({ error: 'Notification not found.' });

      if (requestedOrgId && requestedOrgId !== 'all' && existing.organization_id !== requestedOrgId) {
        return res.status(403).json({ error: 'Notification does not belong to the selected workspace.' });
      }
      const canAccess = await canUserAccessOrganizationDb(
        db,
        req.user,
        existing.organization_id,
        Boolean(req.isPlatformAdmin)
      );
      if (!canAccess) {
        return res.status(403).json({ error: 'Workspace access is inactive for this notification.' });
      }

      const readAt = existing.read_at || new Date().toISOString();
      const { data, error } = await db
        .from('in_app_notifications')
        .update({ is_read: true, read_at: readAt })
        .eq('id', req.params.id)
        .eq('recipient_user_id', req.user.id)
        .eq('organization_id', existing.organization_id)
        .select('*')
        .maybeSingle();
      if (error) return res.status(400).json({ error: error.message });
      if (!data) return res.status(404).json({ error: 'Notification not found.' });
      res.json(mapNotificationRow(data));
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/notifications/read-all', requireAuth, async (req: any, res, next) => {
    try {
      const db = getDb(req);
      if (!db) return res.status(503).json({ error: 'Database unavailable.' });
      const requestedOrgId = getOrgId(req);

      let scopedOrgIds: string[] = [];
      if (requestedOrgId && requestedOrgId !== 'all') {
        if (!isUuid(requestedOrgId)) {
          return res.status(400).json({ error: 'Invalid workspace ID.' });
        }
        if (!(await assertOrgAccess(req, res, requestedOrgId))) {
          return;
        }
        scopedOrgIds = [requestedOrgId];
      } else {
        scopedOrgIds = await resolveActiveUserOrgIds(db, req);
        if (scopedOrgIds.length === 0) {
          return res.json({ updated: true, count: 0 });
        }
      }

      let query = db
        .from('in_app_notifications')
        .update({ is_read: true, read_at: new Date().toISOString() })
        .eq('recipient_user_id', req.user.id)
        .eq('is_read', false);

      if (scopedOrgIds.length === 1) {
        query = query.eq('organization_id', scopedOrgIds[0]);
      } else {
        query = query.in('organization_id', scopedOrgIds);
      }

      const { data, error } = await query.select('id');
      if (error) {
        return res.status(400).json({ error: error.message });
      }
      res.json({ updated: true, count: Array.isArray(data) ? data.length : 0 });
    } catch (err) {
      next(err);
    }
  });
}
