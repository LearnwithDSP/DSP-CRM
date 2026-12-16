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
  getUserPermissionsForOrgDb,
  isMissingTableError,
  isUuid,
  recordAuditLogDb,
  resolveOrgRoleId,
} from './supabaseRepo.ts';
import { checkMutationAllowedAndQuotaLive, incrementUsageCounterLive } from './trialEngine.ts';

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
      const orgId = getOrgId(req);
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

      const { data: myStaffRow } = await db
        .from('staff_profiles')
        .select('*')
        .eq('organization_id', orgId)
        .eq('auth_user_id', req.user.id)
        .maybeSingle();

      const [goalsRes, objRes, krRes, kpiRes, delivRes, staffRes, notifRes] = await Promise.all([
        db.from('business_goals').select('*, business_goal_actions(*)').eq('organization_id', orgId),
        db.from('okr_objectives').select('*').eq('organization_id', orgId),
        db.from('okr_key_results').select('*').eq('organization_id', orgId),
        db.from('okr_kpis').select('*').eq('organization_id', orgId),
        canViewOrgWide
          ? db.from('daily_deliverables').select('*').eq('organization_id', orgId)
          : myStaffRow
          ? db
              .from('daily_deliverables')
              .select('*')
              .eq('organization_id', orgId)
              .eq('assigned_staff_id', myStaffRow.id)
              .eq('plan_status', 'approved')
          : Promise.resolve({ data: [], error: null }),
        canViewOrgWide
          ? db.from('staff_profiles').select('*').eq('organization_id', orgId).order('created_at')
          : Promise.resolve({ data: myStaffRow ? [myStaffRow] : [], error: null }),
        db
          .from('in_app_notifications')
          .select('*')
          .eq('organization_id', orgId)
          .eq('recipient_user_id', req.user.id)
          .order('created_at', { ascending: false })
          .limit(20),
      ]);

      const missingErr = [goalsRes.error, objRes.error, krRes.error, kpiRes.error, delivRes.error].find(
        (e) => e && isMissingTableError(e)
      );
      if (missingErr) {
        return res.status(503).json({
          error: 'OKR and staff performance database tables require migration.',
          migrationRequired: true,
        });
      }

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
        myStaffProfile: myStaffRow ? mapStaffRow(myStaffRow) : null,
        goals: goalsRes.data || [],
        objectives: (objRes.data || []).map(mapObjectiveRow),
        keyResults: (krRes.data || []).map(mapKrRow),
        kpis: (kpiRes.data || []).map(mapKpiRow),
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
      const orgId = getOrgId(req);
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
      const { data, error } = await db
        .from('staff_profiles')
        .select('*')
        .eq('organization_id', orgId)
        .order('created_at', { ascending: true });
      if (error) return res.status(400).json({ error: error.message });
      res.json((data || []).map(mapStaffRow));
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/bi/staff', requireAuth, async (req: any, res, next) => {
    try {
      const db = getDb(req);
      const authAdmin = getAuthAdmin(req);
      if (!db) return res.status(503).json({ error: 'Database unavailable.' });
      const orgId = getOrgId(req);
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
      ).trim();
      const roleKey = String(body.roleKey || 'client_staff');
      const threshold = Number(body.dailySuccessThreshold ?? 85);
      const initialPassword =
        typeof body.initialPassword === 'string' && body.initialPassword.length >= 8
          ? body.initialPassword
          : null;

      if (!firstName || !lastName || !email.includes('@') || username.length < 2) {
        return res
          .status(400)
          .json({ error: 'Provide valid first name, last name, email, and username.' });
      }
      if (!['client_owner', 'client_admin', 'client_manager', 'client_staff'].includes(roleKey)) {
        return res.status(400).json({ error: 'Invalid staff role selected.' });
      }
      if (!Number.isFinite(threshold) || threshold <= 0 || threshold > 100) {
        return res
          .status(400)
          .json({ error: 'Daily success threshold must be between 1 and 100.' });
      }

      if (body.managerStaffId) {
        const { data: mgr } = await db
          .from('staff_profiles')
          .select('id')
          .eq('id', body.managerStaffId)
          .eq('organization_id', orgId)
          .maybeSingle();
        if (!mgr) {
          return res.status(400).json({ error: 'Manager must belong to the same workspace.' });
        }
      }

      // Check existing user profile or create Supabase Auth user safely (never store plaintext password)
      let authUserId: string | null = null;
      let inviteStatus: StaffProfileRecord['inviteStatus'] = 'pending';

      const { data: existingProfile } = await db
        .from('user_profiles')
        .select('id')
        .eq('email', email)
        .maybeSingle();

      if (existingProfile?.id) {
        authUserId = existingProfile.id;
        inviteStatus = 'active';
      } else if (authAdmin?.auth?.admin) {
        const fullName = `${firstName} ${lastName}`.trim();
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
          if (created.error && !String(created.error.message || '').toLowerCase().includes('already')) {
            return res.status(400).json({ error: created.error.message });
          }
          authUserId = created.data?.user?.id || null;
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
            if (created.error) {
              return res.status(400).json({ error: created.error.message });
            }
            authUserId = created.data?.user?.id || null;
            inviteStatus = 'invited';
          }
        }
      }

      if (authUserId) {
        const initials = `${firstName[0] || ''}${lastName[0] || ''}`.toUpperCase() || 'ST';
        await db.from('user_profiles').upsert(
          {
            id: authUserId,
            email,
            full_name: `${firstName} ${lastName}`.trim(),
            avatar_initials: initials,
            status: 'active',
          },
          { onConflict: 'id' }
        );

        const roleId = await resolveOrgRoleId(db, orgId, roleKey);
        if (roleId) {
          await db.from('organization_members').upsert(
            {
              organization_id: orgId,
              user_id: authUserId,
              role_id: roleId,
              membership_status: 'active',
            },
            { onConflict: 'organization_id,user_id' }
          );
        }
      }

      const { data: staffRow, error: insertErr } = await db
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
          employment_status: inviteStatus === 'invited' ? 'invited' : 'active',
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

      if (insertErr || !staffRow) {
        return res.status(400).json({ error: insertErr?.message || 'Could not create staff member.' });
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

      const { data: existing } = await db
        .from('staff_profiles')
        .select('*')
        .eq('id', staffId)
        .eq('organization_id', orgId)
        .maybeSingle();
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
          if (roleId) {
            await db
              .from('organization_members')
              .update({ role_id: roleId })
              .eq('organization_id', orgId)
              .eq('user_id', existing.auth_user_id);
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
        ['active', 'invited', 'on_leave', 'deactivated'].includes(body.employmentStatus)
      ) {
        patch.employment_status = body.employmentStatus;
        if (body.employmentStatus === 'deactivated') {
          patch.invite_status = 'deactivated';
          if (existing.auth_user_id) {
            await db
              .from('organization_members')
              .update({ membership_status: 'suspended' })
              .eq('organization_id', orgId)
              .eq('user_id', existing.auth_user_id);
            if (authAdmin?.auth?.admin?.updateUserById) {
              await authAdmin.auth.admin
                .updateUserById(existing.auth_user_id, { ban_duration: '876000h' })
                .catch(() => {});
            }
          }
        } else if (body.employmentStatus === 'active' && existing.auth_user_id) {
          patch.invite_status = 'active';
          await db
            .from('organization_members')
            .update({ membership_status: 'active' })
            .eq('organization_id', orgId)
            .eq('user_id', existing.auth_user_id);
          if (authAdmin?.auth?.admin?.updateUserById) {
            await authAdmin.auth.admin
              .updateUserById(existing.auth_user_id, { ban_duration: 'none' })
              .catch(() => {});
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
        action: 'STAFF_PROFILE_UPDATED',
        entityType: 'staff_profiles',
        entityId: staffId,
        details: `Updated staff fields: ${Object.keys(patch).join(', ')}`,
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

      await db
        .from('staff_profiles')
        .update({ password_setup_required: true, last_invited_at: new Date().toISOString() })
        .eq('id', staffId)
        .eq('organization_id', orgId);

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

      const { data: staffRow } = await db
        .from('staff_profiles')
        .select('*')
        .eq('organization_id', orgId)
        .eq('auth_user_id', req.user.id)
        .maybeSingle();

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
        .select('id')
        .eq('organization_id', orgId)
        .eq('auth_user_id', req.user.id)
        .maybeSingle();

      if (!isManager && (!myStaff || deliv.assigned_staff_id !== myStaff.id)) {
        return res.status(403).json({ error: 'You can only update deliverables assigned to you.' });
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

      const evidenceItems = Array.isArray(body.evidenceItems)
        ? body.evidenceItems
        : Array.isArray(deliv.evidence_items)
        ? deliv.evidence_items
        : [];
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
        await db
          .from('daily_performance_reports')
          .update({ status: 'superseded' })
          .eq('id', existingReport.id)
          .eq('organization_id', orgId);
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
      if (!(await assertOrgAccess(req, res, orgId, ['appraisal.manage', 'org.manage']))) {
        return;
      }

      const { data: existing } = await db
        .from('performance_appraisals')
        .select('*')
        .eq('id', appraisalId)
        .eq('organization_id', orgId)
        .maybeSingle();
      if (!existing) return res.status(404).json({ error: 'Appraisal not found.' });

      const body = req.body || {};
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
      if (
        ['not_applicable', 'recommended_for_review', 'approved_by_human', 'deferred'].includes(
          body.salaryReviewStatus
        )
      ) {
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
        if (body.status === 'finalized') {
          patch.approved_by = req.user.id;
          patch.approved_at = new Date().toISOString();
        }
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

  // ---------------------------------------------------------------------------
  // 6. IN-APP NOTIFICATIONS
  // ---------------------------------------------------------------------------
  app.get('/api/notifications', requireAuth, async (req: any, res, next) => {
    try {
      const db = getDb(req);
      if (!db) return res.status(503).json({ error: 'Database unavailable.' });
      const orgId = getOrgId(req);
      let query = db
        .from('in_app_notifications')
        .select('*')
        .eq('recipient_user_id', req.user.id)
        .order('created_at', { ascending: false })
        .limit(30);
      if (orgId && orgId !== 'all' && isUuid(orgId)) {
        query = query.eq('organization_id', orgId);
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
      const { data, error } = await db
        .from('in_app_notifications')
        .update({ is_read: true, read_at: new Date().toISOString() })
        .eq('id', req.params.id)
        .eq('recipient_user_id', req.user.id)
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
      const orgId = getOrgId(req);
      let query = db
        .from('in_app_notifications')
        .update({ is_read: true, read_at: new Date().toISOString() })
        .eq('recipient_user_id', req.user.id)
        .eq('is_read', false);
      if (orgId && orgId !== 'all' && isUuid(orgId)) {
        query = query.eq('organization_id', orgId);
      }
      await query;
      res.json({ updated: true });
    } catch (err) {
      next(err);
    }
  });
}
