import crypto from 'node:crypto';
import type { Express, NextFunction, Response } from 'express';
import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  StaffAccessLevel,
  StaffActivityLogEntry,
  StaffCapability,
  StaffModuleKey,
  StaffPortalTask,
  StaffProjectSummary,
  StaffWorkspaceAssignment,
  UserProfile,
} from '../src/types/dspSmart.ts';
import { isMissingTableError, recordAuditLogDb } from './supabaseRepo.ts';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const ALLOWED_STAFF_MODULES: StaffModuleKey[] = [
  'content',
  'crm',
  'engagement',
  'marketing',
  'ads',
  'inbox',
  'automation',
  'reports',
  'intelligence',
  'students',
  'programmatic',
  'finance',
  'contracts',
];

export const ALLOWED_STAFF_MODULES_SET = new Set<string>(ALLOWED_STAFF_MODULES);

export const ALLOWED_ACCESS_LEVELS = new Set<StaffAccessLevel>([
  'viewer',
  'contributor',
  'operator',
  'manager',
]);

export const ALLOWED_CAPABILITIES = new Set<StaffCapability>([
  'view',
  'create',
  'edit',
  'submit_for_review',
  'approve',
  'publish',
  'delete',
  'export',
  'reply',
  'manage',
]);

export const DEFAULT_CAPABILITIES_BY_LEVEL: Record<StaffAccessLevel, StaffCapability[]> = {
  viewer: ['view'],
  contributor: ['view', 'create', 'edit', 'submit_for_review'],
  operator: ['view', 'create', 'edit', 'submit_for_review', 'reply', 'export'],
  manager: ['view', 'create', 'edit', 'submit_for_review', 'approve', 'publish', 'delete', 'export', 'reply', 'manage'],
};

/** Capabilities are always bounded by the selected access level. */
export function normalizeStaffCapabilitiesForLevel(
  accessLevel: StaffAccessLevel | string,
  requested?: unknown
): StaffCapability[] {
  const level = ALLOWED_ACCESS_LEVELS.has(accessLevel as StaffAccessLevel)
    ? accessLevel as StaffAccessLevel
    : 'viewer';
  const levelCapabilities = new Set(DEFAULT_CAPABILITIES_BY_LEVEL[level]);
  const requestedCapabilities = Array.isArray(requested) && requested.length > 0
    ? requested
    : DEFAULT_CAPABILITIES_BY_LEVEL[level];
  const normalized = Array.from(new Set(
    requestedCapabilities
      .map((capability: any) => String(capability).trim())
      .filter((capability: string): capability is StaffCapability =>
        ALLOWED_CAPABILITIES.has(capability as StaffCapability) &&
        levelCapabilities.has(capability as StaffCapability)
      )
  ));
  // Every assignment must at least be able to open/read its assigned module.
  return Array.from(new Set<StaffCapability>(['view', ...normalized]));
}

const WRITE_CAPABILITIES = new Set<string>([
  'create',
  'edit',
  'submit_for_review',
  'approve',
  'publish',
  'delete',
  'reply',
  'manage',
]);

export const STAFF_MODULE_META: Array<{
  key: StaffModuleKey;
  label: string;
  description: string;
  sectionKey: string;
}> = [
  { key: 'content', label: 'Content Studio', description: 'Draft, schedule, and review posts and creative assets.', sectionKey: 'content' },
  { key: 'crm', label: 'CRM & Pipeline', description: 'Manage contacts, leads, and deal stages.', sectionKey: 'crm' },
  { key: 'engagement', label: 'Lead Engagement', description: 'Prepare follow-up sequences and outreach campaigns.', sectionKey: 'engagement' },
  { key: 'marketing', label: 'Marketing Campaigns', description: 'Plan and monitor cross-channel campaigns.', sectionKey: 'marketing' },
  { key: 'ads', label: 'Advertising', description: 'Track and optimize paid advertising campaigns.', sectionKey: 'ads' },
  { key: 'inbox', label: 'Unified Inbox', description: 'Respond to customer conversations and leads.', sectionKey: 'inbox' },
  { key: 'automation', label: 'Automations', description: 'Monitor and operate approved workflow rules.', sectionKey: 'automation' },
  { key: 'reports', label: 'Reports & Analytics', description: 'Inspect workspace performance reporting.', sectionKey: 'reports' },
  { key: 'intelligence', label: 'Business Intelligence', description: 'View OKR goals, KPIs, and scorecards.', sectionKey: 'intelligence' },
  { key: 'students', label: 'Students & Coaching', description: 'Track learner records and coaching sessions.', sectionKey: 'students' },
  { key: 'programmatic', label: 'DSP Command Desk', description: 'Operate programmatic media campaigns.', sectionKey: 'programmatic' },
  { key: 'finance', label: 'Media Finance', description: 'Review project financial records and entries.', sectionKey: 'finance' },
  { key: 'contracts', label: 'Contracts & Invoices', description: 'View or manage client service agreements.', sectionKey: 'contracts' },
];

export function isSafeHttpUrl(raw: unknown): boolean {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function sanitizeEvidenceItems(raw: unknown): Array<{ title: string; url?: string; notes?: string }> {
  if (!Array.isArray(raw)) return [];
  const out: Array<{ title: string; url?: string; notes?: string }> = [];
  for (const item of raw.slice(0, 20)) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const title = String(rec.title || '').trim().slice(0, 200);
    if (!title) continue;
    const urlRaw = typeof rec.url === 'string' ? rec.url.trim() : '';
    if (urlRaw && !isSafeHttpUrl(urlRaw)) {
      throw new Error('Evidence links must start with http:// or https://.');
    }
    const notes = typeof rec.notes === 'string' ? rec.notes.trim().slice(0, 500) : undefined;
    out.push({
      title,
      ...(urlRaw ? { url: urlRaw } : {}),
      ...(notes ? { notes } : {}),
    });
  }
  return out;
}

export function mapAssignmentRow(row: any, projectMap?: Map<string, string>): StaffWorkspaceAssignment {
  return {
    id: row.id,
    organizationId: row.organization_id,
    staffId: row.staff_id,
    projectId: row.project_id || null,
    projectName: row.project_id && projectMap ? projectMap.get(row.project_id) || null : row.project_name || null,
    moduleKey: row.module_key,
    accessLevel: ALLOWED_ACCESS_LEVELS.has(row.access_level) ? row.access_level : 'viewer',
    capabilities: normalizeStaffCapabilitiesForLevel(
      ALLOWED_ACCESS_LEVELS.has(row.access_level) ? row.access_level : 'viewer',
      row.capabilities
    ),
    status: row.status || 'active',
    startsAt: row.starts_at || row.created_at || new Date().toISOString(),
    expiresAt: row.expires_at || null,
    notes: String(row.notes || ''),
    assignedBy: row.assigned_by || null,
    revokedAt: row.revoked_at || null,
    createdAt: row.created_at || new Date().toISOString(),
    updatedAt: row.updated_at || undefined,
  };
}

export function isAssignmentCurrentlyActive(row: any, nowMs = Date.now()): boolean {
  if (!row || row.status !== 'active') return false;
  if (row.starts_at) {
    const startMs = new Date(row.starts_at).getTime();
    if (Number.isFinite(startMs) && startMs > nowMs) return false;
  }
  if (row.expires_at) {
    const endMs = new Date(row.expires_at).getTime();
    if (Number.isFinite(endMs) && endMs <= nowMs) return false;
  }
  return true;
}

export function derivePermissionsFromAssignments(assignments: any[]): string[] {
  const perms = new Set<string>();
  const nowMs = Date.now();
  for (const assignment of assignments) {
    if (!isAssignmentCurrentlyActive(assignment, nowMs)) continue;
    const moduleKey = String(assignment.module_key || '').trim();
    if (!ALLOWED_STAFF_MODULES_SET.has(moduleKey)) continue;

    const accessLevel = ALLOWED_ACCESS_LEVELS.has(assignment.access_level)
      ? assignment.access_level as StaffAccessLevel
      : 'viewer';
    const capabilities = normalizeStaffCapabilitiesForLevel(accessLevel, assignment.capabilities);
    const hasRead = capabilities.includes('view');
    const hasWrite = capabilities.some((capability) => WRITE_CAPABILITIES.has(capability));

    if (hasRead) {
      perms.add(`${moduleKey}.read`);
      if (moduleKey === 'engagement') perms.add('marketing.read');
      if (moduleKey === 'intelligence') perms.add('okr.read');
    }
    if (hasWrite) {
      perms.add(`${moduleKey}.write`);
      if (moduleKey === 'engagement') perms.add('marketing.write');
      if (moduleKey === 'inbox' && capabilities.includes('reply')) perms.add('inbox.write');
    }
    if (capabilities.includes('approve')) perms.add(`${moduleKey}.approve`);
    if (capabilities.includes('publish')) perms.add(`${moduleKey}.publish`);
    if (capabilities.includes('delete')) perms.add(`${moduleKey}.delete`);
  }
  return Array.from(perms);
}

export async function getActiveStaffAssignmentsForUser(
  db: SupabaseClient,
  orgId: string,
  authUserId: string
): Promise<{ staffProfile: any | null; assignments: any[] }> {
  if (!UUID_REGEX.test(orgId) || !UUID_REGEX.test(authUserId)) {
    return { staffProfile: null, assignments: [] };
  }
  const { data: staffProfile, error: spErr } = await db
    .from('staff_profiles')
    .select('*')
    .eq('organization_id', orgId)
    .eq('auth_user_id', authUserId)
    .maybeSingle();
  if (spErr) throw new Error('Unable to verify staff profile.');
  if (!staffProfile) return { staffProfile: null, assignments: [] };
  if (staffProfile.employment_status === 'deactivated' || staffProfile.employment_status === 'suspended') {
    return { staffProfile, assignments: [] };
  }
  const { data: rows, error: aErr } = await db
    .from('staff_workspace_assignments')
    .select('*')
    .eq('organization_id', orgId)
    .eq('staff_id', staffProfile.id)
    .eq('status', 'active');
  if (aErr) throw new Error('Unable to verify workspace assignments.');
  return { staffProfile, assignments: (rows || []).filter((r: any) => isAssignmentCurrentlyActive(r)) };
}

export async function userHasStaffModuleCapability(
  db: SupabaseClient,
  orgId: string,
  authUserId: string,
  moduleKey: StaffModuleKey,
  capability: StaffCapability,
  projectId?: string | null
): Promise<{ enforced: boolean; allowed: boolean; assignment?: any }> {
  try {
    if (!UUID_REGEX.test(orgId) || !UUID_REGEX.test(authUserId)) {
      return { enforced: true, allowed: false };
    }
    const { data: mem, error: memErr } = await db
      .from('organization_members')
      .select('role_id, organization_roles(role_key)')
      .eq('organization_id', orgId)
      .eq('user_id', authUserId)
      .eq('membership_status', 'active')
      .maybeSingle();
    if (memErr) return { enforced: true, allowed: false };

    let roleKey = String((mem as any)?.organization_roles?.role_key || '');
    // Some Supabase clients/mocks do not hydrate the embedded relation. Resolve
    // the role explicitly rather than treating a verified owner as unprivileged.
    if (mem && !roleKey && mem.role_id) {
      const { data: roleRow, error: roleErr } = await db.from('organization_roles')
        .select('role_key').eq('id', mem.role_id).maybeSingle();
      if (roleErr) return { enforced: true, allowed: false };
      roleKey = String(roleRow?.role_key || '');
    }
    const privilegedRoles = new Set([
      'org_owner', 'org_admin', 'client_owner', 'client_admin',
      'agency_owner', 'agency_admin', 'agency_account_manager',
      'client_content_manager', 'agency_content_manager',
      'client_marketing_manager', 'agency_marketing_manager',
    ]);
    if (roleKey && privilegedRoles.has(roleKey)) return { enforced: false, allowed: true };

    if (roleKey !== 'client_staff' && roleKey !== 'org_staff') {
      return { enforced: true, allowed: false };
    }
    const { staffProfile, assignments } = await getActiveStaffAssignmentsForUser(db, orgId, authUserId);
    if (staffProfile && staffProfile.employment_status !== 'active') {
      return { enforced: true, allowed: false };
    }

    const matchesScope = (a: any) =>
      a.module_key === moduleKey &&
      (a.project_id == null || (projectId != null && a.project_id === projectId)) &&
      isAssignmentCurrentlyActive(a);
    const individualMatches = assignments.filter(matchesScope);
    const teamMatches: any[] = [];
    try {
      const { data: memberships, error: membershipError } = await db
        .from('workspace_team_members')
        .select('team_id')
        .eq('organization_id', orgId)
        .eq('user_id', authUserId);
      const teamIds = !membershipError ? (memberships || []).map((row: any) => row.team_id) : [];
      if (teamIds.length) {
        const { data: rows, error: assignmentError } = await db
          .from('workspace_team_access_assignments')
          .select('id,team_id,module_key,project_id,access_level,capabilities,status,starts_at,expires_at')
          .eq('organization_id', orgId)
          .in('team_id', teamIds)
          .eq('status', 'active');
        if (!assignmentError && Array.isArray(rows)) teamMatches.push(...rows.filter(matchesScope));
      }
    } catch {
      // Team access is optional until the workspace-team migration is deployed.
    }

    const matching = [...individualMatches, ...teamMatches];
    const allowedRow = matching.find((assignment: any) => {
      const level = ALLOWED_ACCESS_LEVELS.has(assignment.access_level)
        ? assignment.access_level as StaffAccessLevel
        : 'viewer';
      const capabilities = normalizeStaffCapabilitiesForLevel(level, assignment.capabilities);
      return capabilities.includes('manage') || capabilities.includes(capability);
    });
    return { enforced: true, allowed: Boolean(allowedRow), assignment: allowedRow || matching[0] };
  } catch {
    // Authorization must fail closed on every database or runtime error.
    return { enforced: true, allowed: false };
  }
}

export async function recordStaffActivityLog(
  db: SupabaseClient,
  entry: {
    organizationId: string;
    staffId?: string | null;
    actorUserId?: string | null;
    action: string;
    moduleKey?: string | null;
    projectId?: string | null;
    entityType?: string | null;
    entityId?: string | null;
    summary: string;
    metadata?: Record<string, unknown>;
  }
): Promise<void> {
  try {
    await db.from('staff_activity_logs').insert({
      organization_id: entry.organizationId,
      staff_id: entry.staffId || null,
      actor_user_id: entry.actorUserId || null,
      action: entry.action,
      module_key: entry.moduleKey || null,
      project_id: entry.projectId || null,
      entity_type: entry.entityType || null,
      entity_id: entry.entityId || null,
      summary: entry.summary.slice(0, 500),
      metadata: entry.metadata || {},
    });
  } catch {
    // Non-blocking if migration not yet applied
  }
}

function mapProjectRow(row: any): StaffProjectSummary {
  return {
    id: row.id,
    organizationId: row.organization_id || null,
    projectCode: String(row.project_code || ''),
    name: String(row.name || ''),
    projectType: String(row.project_type || 'client_managed'),
    status: String(row.status || 'active'),
    startDate: row.start_date || null,
    targetEndDate: row.target_end_date || null,
  };
}

function mapTaskRow(row: any, projectMap?: Map<string, string>): StaffPortalTask {
  return {
    id: row.id,
    organizationId: row.organization_id,
    itemKind: row.item_kind === 'approval' ? 'approval' : 'task',
    category: String(row.category || 'operations'),
    title: String(row.title || ''),
    description: String(row.description || ''),
    assignedTo: row.assigned_to || null,
    assignedStaffId: row.assigned_staff_id || null,
    projectId: row.project_id || null,
    projectName: row.project_id && projectMap ? projectMap.get(row.project_id) || null : null,
    moduleKey: row.module_key || null,
    linkedDeliverableId: row.linked_deliverable_id || null,
    relatedEntityType: row.related_entity_type || null,
    relatedEntityId: row.related_entity_id || null,
    dueAt: row.due_at || null,
    priority: row.priority || 'medium',
    status: row.status || 'pending',
    reviewStatus: String(row.review_status || 'not_submitted'),
    staffNotes: String(row.staff_notes || ''),
    reviewFeedback: String(row.review_feedback || ''),
    evidenceItems: Array.isArray(row.evidence_items) ? row.evidence_items : [],
    comments: Array.isArray(row.task_comments) ? row.task_comments : [],
    submittedAt: row.submitted_at || null,
    reviewedAt: row.reviewed_at || null,
    createdAt: row.created_at || new Date().toISOString(),
  };
}

function mapActivityRow(row: any): StaffActivityLogEntry {
  return {
    id: row.id,
    organizationId: row.organization_id,
    staffId: row.staff_id || null,
    actorUserId: row.actor_user_id || null,
    action: String(row.action || ''),
    moduleKey: row.module_key || null,
    projectId: row.project_id || null,
    entityType: row.entity_type || null,
    entityId: row.entity_id || null,
    summary: String(row.summary || ''),
    metadata: row.metadata && typeof row.metadata === 'object' ? row.metadata : {},
    createdAt: row.created_at || new Date().toISOString(),
  };
}

function getOrgId(req: any): string {
  return String(
    req.headers['x-organization-id'] ||
      req.query?.organizationId ||
      req.body?.organizationId ||
      ''
  ).trim();
}

export interface StaffPortalRoutesOptions {
  serviceDb: SupabaseClient | null;
  requireAuth: (req: any, res: Response, next: NextFunction) => any;
  assertOrgAccess: (
    req: any,
    res: Response,
    orgId: string,
    permission?: string | string[]
  ) => Promise<boolean>;
}

export function registerStaffPortalRoutes(app: Express, options: StaffPortalRoutesOptions): void {
  const { serviceDb, requireAuth, assertOrgAccess } = options;

  const getDb = (req: any): SupabaseClient | null => req?.dbClient || serviceDb;

  async function loadProjectNameMap(db: SupabaseClient, orgId: string): Promise<Map<string, string>> {
    const map = new Map<string, string>();
    try {
      const { data, error } = await db
        .from('dsp_projects')
        .select('id, name')
        .eq('organization_id', orgId);
      if (!error && Array.isArray(data)) {
        for (const p of data) map.set(p.id, p.name);
      }
    } catch {
      // Optional table in minimal test harnesses
    }
    return map;
  }

  async function resolveCallerStaff(db: SupabaseClient, orgId: string, user: UserProfile) {
    const { data, error } = await db
      .from('staff_profiles')
      .select('*')
      .eq('organization_id', orgId)
      .eq('auth_user_id', user.id)
      .maybeSingle();
    if (error) return { staff: null, error };
    return { staff: data || null, error: null };
  }

  // A dedicated staff sign-in must verify that the authenticated identity
  // belongs to at least one active staff profile before opening the portal.
  // This endpoint intentionally does not require a preselected organization.
  app.get('/api/staff-portal/access-status', requireAuth, async (req: any, res, next) => {
    try {
      const db = getDb(req);
      if (!db) return res.status(503).json({ error: 'Staff access verification is unavailable.' });
      const userId = String(req.user?.id || '');
      if (!UUID_REGEX.test(userId)) return res.status(401).json({ error: 'Authentication required.' });

      const { data: profiles, error } = await db
        .from('staff_profiles')
        .select('id, organization_id, employment_status, invite_status')
        .eq('auth_user_id', userId);

      if (error) {
        console.error('[staff-portal-access-status] profile lookup failed:', error.message);
        return res.status(503).json({ error: 'Could not verify staff access. Please try again.' });
      }

      const rows = Array.isArray(profiles) ? profiles : [];
      const active = rows.filter((row: any) =>
        UUID_REGEX.test(String(row.organization_id || '')) &&
        row.employment_status === 'active' &&
        (row.invite_status === 'active' || row.invite_status == null)
      );

      if (active.length === 0) {
        const blocked = rows.find((row: any) =>
          row.employment_status === 'suspended' || row.employment_status === 'deactivated'
        );
        if (blocked) {
          return res.status(403).json({
            error: `Your staff access is currently ${blocked.employment_status}. Contact your workspace administrator.`,
          });
        }
        return res.status(403).json({
          error: 'This account does not have an active staff portal profile. Use the regular DSP SMART sign-in or contact your workspace administrator.',
        });
      }

      const organizationIds = Array.from(new Set(active.map((row: any) => String(row.organization_id))));
      return res.setHeader('Cache-Control', 'no-store').json({
        active: true,
        organizationId: organizationIds[0],
        organizationIds,
      });
    } catch (err) {
      next(err);
    }
  });

  // ---------------------------------------------------------------------------
  // 1. STAFF EXECUTION PORTAL (SELF-SCOPED, ASSIGNMENT-DRIVEN)
  // ---------------------------------------------------------------------------
  app.get('/api/staff-portal/workspaces', requireAuth, async (req: any, res, next) => {
    try {
      const db = getDb(req);
      if (!db) return res.status(503).json({ error: 'Database unavailable.' });
      const orgId = getOrgId(req);
      if (!orgId || !UUID_REGEX.test(orgId)) {
        return res.status(400).json({ error: 'Select a valid workspace.' });
      }
      if (!(await assertOrgAccess(req, res, orgId))) return;

      const { staff, error: spErr } = await resolveCallerStaff(db, orgId, req.user);
      if (spErr) return res.status(400).json({ error: spErr.message });
      if (staff && (staff.employment_status === 'deactivated' || staff.employment_status === 'suspended')) {
        return res.status(403).json({
          error: `Your staff access for this workspace is ${staff.employment_status}.`,
        });
      }

      const projectMap = await loadProjectNameMap(db, orgId);
      if (!staff) {
        return res.json({ staffId: null, assignments: [], moduleCatalog: STAFF_MODULE_META });
      }

      const { data: rows, error } = await db
        .from('staff_workspace_assignments')
        .select('*')
        .eq('organization_id', orgId)
        .eq('staff_id', staff.id)
        .eq('status', 'active')
        .order('created_at', { ascending: false });

      if (error) {
        if (isMissingTableError(error)) {
          return res.json({ staffId: staff.id, assignments: [], moduleCatalog: STAFF_MODULE_META, migrationRequired: true });
        }
        return res.status(400).json({ error: error.message });
      }

      const active = (rows || [])
        .filter((r: any) => isAssignmentCurrentlyActive(r))
        .map((r: any) => mapAssignmentRow(r, projectMap));

      res.json({
        staffId: staff.id,
        assignments: active,
        moduleCatalog: STAFF_MODULE_META,
      });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/staff-portal/tasks', requireAuth, async (req: any, res, next) => {
    try {
      const db = getDb(req);
      if (!db) return res.status(503).json({ error: 'Database unavailable.' });
      const orgId = getOrgId(req);
      if (!orgId || !UUID_REGEX.test(orgId)) {
        return res.status(400).json({ error: 'Select a valid workspace.' });
      }
      if (!(await assertOrgAccess(req, res, orgId))) return;

      const { staff } = await resolveCallerStaff(db, orgId, req.user);
      if (staff && (staff.employment_status === 'deactivated' || staff.employment_status === 'suspended')) {
        return res.status(403).json({
          error: `Your staff access for this workspace is ${staff.employment_status}.`,
        });
      }

      const projectMap = await loadProjectNameMap(db, orgId);
      const { data: rows, error } = await db
        .from('tasks_and_approvals')
        .select('*')
        .eq('organization_id', orgId)
        .order('created_at', { ascending: false })
        .limit(100);

      if (error) return res.status(400).json({ error: error.message });

      const mine = (rows || []).filter(
        (row: any) =>
          row.assigned_to === req.user.id ||
          (staff && row.assigned_staff_id === staff.id)
      );

      res.json({ tasks: mine.map((r: any) => mapTaskRow(r, projectMap)) });
    } catch (err) {
      next(err);
    }
  });

  app.patch('/api/staff-portal/tasks/:taskId', requireAuth, async (req: any, res, next) => {
    try {
      const db = getDb(req);
      if (!db) return res.status(503).json({ error: 'Database unavailable.' });
      const orgId = getOrgId(req);
      const { taskId } = req.params;
      if (!orgId || !UUID_REGEX.test(orgId) || !UUID_REGEX.test(taskId)) {
        return res.status(400).json({ error: 'Invalid workspace or task ID.' });
      }
      if (!(await assertOrgAccess(req, res, orgId))) return;

      const { staff } = await resolveCallerStaff(db, orgId, req.user);
      if (staff && (staff.employment_status === 'deactivated' || staff.employment_status === 'suspended')) {
        return res.status(403).json({
          error: `Your staff access for this workspace is ${staff.employment_status}.`,
        });
      }

      const { data: existing, error: fetchErr } = await db
        .from('tasks_and_approvals')
        .select('*')
        .eq('id', taskId)
        .eq('organization_id', orgId)
        .maybeSingle();

      if (fetchErr) return res.status(400).json({ error: fetchErr.message });
      if (!existing) return res.status(404).json({ error: 'Task not found in this workspace.' });

      const isOwnerOfTask =
        existing.assigned_to === req.user.id ||
        Boolean(staff && existing.assigned_staff_id === staff.id);
      if (!isOwnerOfTask) {
        return res.status(403).json({ error: 'You can only update tasks assigned to you.' });
      }
      if (existing.status === 'approved') {
        return res.status(409).json({ error: 'Approved tasks are locked and cannot be modified.' });
      }

      const body = req.body || {};
      // Prevent privilege escalation — staff cannot edit assignment, priority, deadline, or review approval
      const forbiddenFields = ['assignedTo', 'assignedStaffId', 'priority', 'dueAt', 'projectId', 'moduleKey', 'reviewStatus', 'reviewedBy'];
      const attemptedForbidden = forbiddenFields.find((f) => body[f] !== undefined);
      if (attemptedForbidden) {
        return res.status(403).json({
          error: 'Only managers or administrators can modify task assignment, deadline, priority, or approval status.',
        });
      }

      const allowedNext = new Set(['pending', 'in_progress', 'ready_for_review', 'completed']);
      const patch: Record<string, any> = {};
      if (body.status !== undefined) {
        const nextStatus = String(body.status);
        if (!allowedNext.has(nextStatus)) {
          return res.status(400).json({ error: 'Invalid task status update.' });
        }
        patch.status = nextStatus;
        if (nextStatus === 'ready_for_review' || nextStatus === 'completed') {
          patch.review_status = 'submitted_for_review';
          patch.submitted_at = new Date().toISOString();
        }
      }
      if (typeof body.staffNotes === 'string') {
        patch.staff_notes = body.staffNotes.trim().slice(0, 2000);
      }
      if (body.evidenceItems !== undefined) {
        try {
          patch.evidence_items = sanitizeEvidenceItems(body.evidenceItems);
        } catch (evErr: any) {
          return res.status(400).json({ error: evErr?.message || 'Invalid evidence link.' });
        }
      }
      if (Object.keys(patch).length === 0) {
        return res.status(400).json({ error: 'No permitted task updates provided.' });
      }

      const { data: updated, error: updErr } = await db
        .from('tasks_and_approvals')
        .update(patch)
        .eq('id', taskId)
        .eq('organization_id', orgId)
        .select('*')
        .single();

      if (updErr || !updated) {
        return res.status(400).json({ error: updErr?.message || 'Could not update task.' });
      }

      await recordStaffActivityLog(db, {
        organizationId: orgId,
        staffId: staff?.id || null,
        actorUserId: req.user.id,
        action: patch.status === 'ready_for_review' ? 'TASK_SUBMITTED_FOR_REVIEW' : 'TASK_UPDATED',
        moduleKey: existing.module_key || null,
        projectId: existing.project_id || null,
        entityType: 'tasks_and_approvals',
        entityId: taskId,
        summary: `Updated task "${existing.title}"${patch.status ? ` to ${patch.status.replace(/_/g, ' ')}` : ''}.`,
      });

      const projectMap = await loadProjectNameMap(db, orgId);
      res.json(mapTaskRow(updated, projectMap));
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/staff-portal/tasks/:taskId/comments', requireAuth, async (req: any, res, next) => {
    try {
      const db = getDb(req);
      if (!db) return res.status(503).json({ error: 'Database unavailable.' });
      const orgId = getOrgId(req);
      const { taskId } = req.params;
      if (!orgId || !UUID_REGEX.test(orgId) || !UUID_REGEX.test(taskId)) {
        return res.status(400).json({ error: 'Invalid workspace or task ID.' });
      }
      if (!(await assertOrgAccess(req, res, orgId))) return;

      const bodyText = String(req.body?.body || '').trim().slice(0, 1500);
      if (!bodyText) return res.status(400).json({ error: 'Comment text is required.' });

      const { staff } = await resolveCallerStaff(db, orgId, req.user);
      const { data: existing } = await db
        .from('tasks_and_approvals')
        .select('*')
        .eq('id', taskId)
        .eq('organization_id', orgId)
        .maybeSingle();
      if (!existing) return res.status(404).json({ error: 'Task not found.' });

      const isOwner =
        existing.assigned_to === req.user.id ||
        Boolean(staff && existing.assigned_staff_id === staff.id);
      if (!isOwner) {
        return res.status(403).json({ error: 'You can only comment on your assigned tasks.' });
      }

      const prevComments = Array.isArray(existing.task_comments) ? existing.task_comments : [];
      const newComment = {
        id: crypto.randomUUID(),
        authorId: req.user.id,
        authorName: req.user.fullName || req.user.email,
        body: bodyText,
        createdAt: new Date().toISOString(),
      };
      const { data: updated, error } = await db
        .from('tasks_and_approvals')
        .update({ task_comments: [...prevComments, newComment] })
        .eq('id', taskId)
        .eq('organization_id', orgId)
        .select('*')
        .single();
      if (error || !updated) return res.status(400).json({ error: error?.message || 'Unable to save comment.' });

      const projectMap = await loadProjectNameMap(db, orgId);
      res.status(201).json(mapTaskRow(updated, projectMap));
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/staff-portal/activity', requireAuth, async (req: any, res, next) => {
    try {
      const db = getDb(req);
      if (!db) return res.status(503).json({ error: 'Database unavailable.' });
      const orgId = getOrgId(req);
      if (!orgId || !UUID_REGEX.test(orgId)) {
        return res.status(400).json({ error: 'Select a valid workspace.' });
      }
      if (!(await assertOrgAccess(req, res, orgId))) return;

      const { staff } = await resolveCallerStaff(db, orgId, req.user);
      if (!staff) return res.json({ logs: [] });

      const { data, error } = await db
        .from('staff_activity_logs')
        .select('*')
        .eq('organization_id', orgId)
        .eq('staff_id', staff.id)
        .order('created_at', { ascending: false })
        .limit(40);
      if (error) {
        if (isMissingTableError(error)) return res.json({ logs: [] });
        return res.status(400).json({ error: error.message });
      }
      res.json({ logs: (data || []).map(mapActivityRow) });
    } catch (err) {
      next(err);
    }
  });

  app.patch('/api/staff-portal/profile', requireAuth, async (req: any, res, next) => {
    try {
      const db = getDb(req);
      if (!db) return res.status(503).json({ error: 'Database unavailable.' });
      const orgId = getOrgId(req);
      if (!orgId || !UUID_REGEX.test(orgId)) {
        return res.status(400).json({ error: 'Select a valid workspace.' });
      }
      if (!(await assertOrgAccess(req, res, orgId))) return;

      const { staff } = await resolveCallerStaff(db, orgId, req.user);
      if (!staff) return res.status(404).json({ error: 'No staff profile linked to your account in this workspace.' });
      if (staff.employment_status === 'deactivated' || staff.employment_status === 'suspended') {
        return res.status(403).json({ error: `Your staff profile is ${staff.employment_status}.` });
      }

      const body = req.body || {};
      // Explicitly allow only personal profile preferences (never role, status, email, org, threshold)
      const patch: Record<string, any> = {};
      if (typeof body.phone === 'string') patch.phone = body.phone.trim().slice(0, 40);
      if (typeof body.bio === 'string') patch.bio = body.bio.trim().slice(0, 500);
      if (typeof body.timezone === 'string' && body.timezone.trim().length <= 80) {
        patch.timezone = body.timezone.trim();
      }
      if (body.notificationPreferences && typeof body.notificationPreferences === 'object') {
        patch.notification_preferences = {
          tasks: Boolean(body.notificationPreferences.tasks),
          deliverables: Boolean(body.notificationPreferences.deliverables),
          reviews: Boolean(body.notificationPreferences.reviews),
        };
      }
      if (Object.keys(patch).length === 0) {
        return res.status(400).json({ error: 'No updatable profile fields provided.' });
      }

      const { data: updated, error } = await db
        .from('staff_profiles')
        .update(patch)
        .eq('id', staff.id)
        .eq('organization_id', orgId)
        .select('*')
        .single();
      if (error || !updated) return res.status(400).json({ error: error?.message || 'Profile update failed.' });

      await recordStaffActivityLog(db, {
        organizationId: orgId,
        staffId: staff.id,
        actorUserId: req.user.id,
        action: 'PROFILE_UPDATED',
        entityType: 'staff_profiles',
        entityId: staff.id,
        summary: 'Updated personal profile preferences.',
      });

      res.json({
        updated: true,
        phone: updated.phone || '',
        bio: updated.bio || '',
        timezone: updated.timezone || 'Africa/Lagos',
        notificationPreferences: updated.notification_preferences || { tasks: true, deliverables: true, reviews: true },
      });
    } catch (err) {
      next(err);
    }
  });

  // ---------------------------------------------------------------------------
  // 2. ADMIN: PROJECTS LIST/CREATE + WORKSPACE & MODULE ACCESS ASSIGNMENTS
  // ---------------------------------------------------------------------------
  app.get('/api/bi/projects', requireAuth, async (req: any, res, next) => {
    try {
      const db = getDb(req);
      if (!db) return res.status(503).json({ error: 'Database unavailable.' });
      const orgId = getOrgId(req);
      if (!orgId || !UUID_REGEX.test(orgId)) {
        return res.status(400).json({ error: 'Select a valid workspace.' });
      }
      if (!(await assertOrgAccess(req, res, orgId))) return;

      const { data, error } = await db
        .from('dsp_projects')
        .select('*')
        .eq('organization_id', orgId)
        .neq('status', 'archived')
        .order('created_at', { ascending: false });

      if (error) {
        if (isMissingTableError(error)) return res.json({ projects: [] });
        return res.status(400).json({ error: error.message });
      }
      res.json({ projects: (data || []).map(mapProjectRow) });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/bi/projects', requireAuth, async (req: any, res, next) => {
    try {
      const db = getDb(req);
      if (!db) return res.status(503).json({ error: 'Database unavailable.' });
      const orgId = getOrgId(req);
      if (!orgId || !UUID_REGEX.test(orgId)) {
        return res.status(400).json({ error: 'Select a valid workspace.' });
      }
      if (!(await assertOrgAccess(req, res, orgId, ['staff.manage', 'team.manage', 'org.manage']))) {
        return;
      }
      const name = String(req.body?.name || '').trim();
      if (name.length < 2) return res.status(400).json({ error: 'Project name is required.' });
      const projectCode = `PRJ-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
      const projectType = ['internal_academy', 'client_managed', 'hybrid_retainer', 'programmatic_launch'].includes(req.body?.projectType)
        ? req.body.projectType
        : 'client_managed';

      const { data: created, error } = await db
        .from('dsp_projects')
        .insert({
          organization_id: orgId,
          project_code: projectCode,
          name: name.slice(0, 140),
          project_type: projectType,
          status: 'active',
          project_manager_id: UUID_REGEX.test(req.user.id) ? req.user.id : null,
          notes: String(req.body?.notes || '').trim().slice(0, 1000) || null,
          created_by: UUID_REGEX.test(req.user.id) ? req.user.id : null,
        })
        .select('*')
        .single();

      if (error || !created) return res.status(400).json({ error: error?.message || 'Unable to create project.' });
      res.status(201).json(mapProjectRow(created));
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/bi/staff/:staffId/workspace-assignments', requireAuth, async (req: any, res, next) => {
    try {
      const db = getDb(req);
      if (!db) return res.status(503).json({ error: 'Database unavailable.' });
      const orgId = getOrgId(req);
      const { staffId } = req.params;
      if (!orgId || !UUID_REGEX.test(orgId) || !UUID_REGEX.test(staffId)) {
        return res.status(400).json({ error: 'Invalid workspace or staff ID.' });
      }
      if (!(await assertOrgAccess(req, res, orgId, ['staff.manage', 'team.manage', 'org.manage', 'okr.review']))) {
        return;
      }

      const projectMap = await loadProjectNameMap(db, orgId);
      const { data, error } = await db
        .from('staff_workspace_assignments')
        .select('*')
        .eq('organization_id', orgId)
        .eq('staff_id', staffId)
        .order('created_at', { ascending: false });

      if (error) {
        if (isMissingTableError(error)) {
          return res.status(503).json({
            error: 'Run the staff execution portal migration to enable workspace assignments.',
            migrationRequired: true,
          });
        }
        return res.status(400).json({ error: error.message });
      }
      res.json({
        assignments: (data || []).map((r: any) => mapAssignmentRow(r, projectMap)),
        moduleCatalog: STAFF_MODULE_META,
        defaultCapabilitiesByLevel: DEFAULT_CAPABILITIES_BY_LEVEL,
      });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/bi/staff/:staffId/workspace-assignments', requireAuth, async (req: any, res, next) => {
    try {
      const db = getDb(req);
      if (!db) return res.status(503).json({ error: 'Database unavailable.' });
      const orgId = getOrgId(req);
      const { staffId } = req.params;
      if (!orgId || !UUID_REGEX.test(orgId) || !UUID_REGEX.test(staffId)) {
        return res.status(400).json({ error: 'Invalid workspace or staff ID.' });
      }
      if (!(await assertOrgAccess(req, res, orgId, ['staff.manage', 'team.manage', 'org.manage']))) return;

      const { data: staff } = await db
        .from('staff_profiles')
        .select('id, auth_user_id, first_name, last_name, employment_status')
        .eq('id', staffId)
        .eq('organization_id', orgId)
        .maybeSingle();
      if (!staff) return res.status(404).json({ error: 'Staff member not found in workspace.' });
      if (staff.employment_status === 'deactivated' || staff.employment_status === 'suspended') {
        return res.status(409).json({ error: 'Reactivate this staff profile before granting module access.' });
      }

      const body = req.body || {};
      const legacySingleModule = !Array.isArray(body.moduleKeys);
      const rawModuleKeys = legacySingleModule ? [body.moduleKey] : body.moduleKeys;
      if (!Array.isArray(rawModuleKeys) || rawModuleKeys.length === 0) {
        return res.status(400).json({ error: 'Select at least one DSP SMART module.' });
      }
      if (rawModuleKeys.length > STAFF_MODULE_META.length) {
        return res.status(400).json({ error: 'Too many modules were selected.' });
      }
      const moduleKeys = Array.from(new Set(rawModuleKeys.map((value: any) => String(value || '').trim())));
      if (moduleKeys.some((key) => !ALLOWED_STAFF_MODULES_SET.has(key as StaffModuleKey))) {
        return res.status(400).json({ error: 'One or more selected modules are invalid.' });
      }

      if (body.accessLevel !== undefined && !ALLOWED_ACCESS_LEVELS.has(body.accessLevel)) {
        return res.status(400).json({ error: 'Select a valid staff access level.' });
      }
      const accessLevel = (body.accessLevel || 'contributor') as StaffAccessLevel;
      const capabilities = normalizeStaffCapabilitiesForLevel(accessLevel, body.capabilities);

      let projectId: string | null = null;
      if (body.projectId !== undefined && body.projectId !== null && String(body.projectId).trim() !== '') {
        if (!UUID_REGEX.test(String(body.projectId))) {
          return res.status(400).json({ error: 'Select a valid project scope.' });
        }
        const { data: project } = await db
          .from('dsp_projects')
          .select('id')
          .eq('id', String(body.projectId))
          .eq('organization_id', orgId)
          .maybeSingle();
        if (!project) return res.status(404).json({ error: 'Project not found in this workspace.' });
        projectId = project.id;
      }

      const startsAt = body.startsAt && !Number.isNaN(Date.parse(body.startsAt))
        ? new Date(body.startsAt).toISOString()
        : new Date().toISOString();
      const expiresAt = body.expiresAt && !Number.isNaN(Date.parse(body.expiresAt))
        ? new Date(body.expiresAt).toISOString()
        : null;
      if (expiresAt && new Date(expiresAt).getTime() <= new Date(startsAt).getTime()) {
        return res.status(400).json({ error: 'Expiration date must be after start date.' });
      }

      const assignedBy = UUID_REGEX.test(req.user.id) ? req.user.id : null;
      const notes = String(body.notes || '').trim().slice(0, 500);
      const { data: existingRows, error: existingError } = await db
        .from('staff_workspace_assignments')
        .select('*')
        .eq('organization_id', orgId)
        .eq('staff_id', staffId)
        .eq('status', 'active')
        .in('module_key', moduleKeys);
      if (existingError) {
        if (isMissingTableError(existingError)) {
          return res.status(503).json({
            error: 'Run the staff execution portal migration to enable workspace assignments.',
            migrationRequired: true,
          });
        }
        return res.status(400).json({ error: existingError.message });
      }

      const updates: any[] = [];
      const inserts: any[] = [];
      for (const key of moduleKeys) {
        const existing = (existingRows || []).find((row: any) =>
          row.module_key === key &&
          (row.project_id || null) === projectId &&
          isAssignmentCurrentlyActive(row)
        );
        const values = {
          access_level: accessLevel,
          capabilities,
          status: 'active',
          starts_at: startsAt,
          expires_at: expiresAt,
          notes,
          assigned_by: assignedBy,
          revoked_at: null,
          revoked_by: null,
        };
        if (existing) {
          const { data: updated, error: updateError } = await db
            .from('staff_workspace_assignments')
            .update(values)
            .eq('id', existing.id)
            .eq('organization_id', orgId)
            .eq('staff_id', staffId)
            .select('*')
            .single();
          if (updateError || !updated) {
            return res.status(400).json({ error: updateError?.message || `Unable to update ${key} access.` });
          }
          updates.push(updated);
        } else {
          inserts.push({
            organization_id: orgId,
            staff_id: staffId,
            project_id: projectId,
            module_key: key,
            ...values,
          });
        }
      }

      let createdRows: any[] = [];
      if (inserts.length) {
        const { data, error: insertError } = await db
          .from('staff_workspace_assignments')
          .insert(inserts)
          .select('*');
        if (insertError || !Array.isArray(data)) {
          if (insertError && isMissingTableError(insertError)) {
            return res.status(503).json({
              error: 'Run the staff execution portal migration to enable workspace assignments.',
              migrationRequired: true,
            });
          }
          return res.status(400).json({ error: insertError?.message || 'Unable to grant module access.' });
        }
        createdRows = data;
      }

      const changedRows = [...updates, ...createdRows];
      for (const assignment of changedRows) {
        const isUpdate = updates.some((row) => row.id === assignment.id);
        const action = isUpdate ? 'WORKSPACE_ACCESS_UPDATED' : 'WORKSPACE_ACCESS_GRANTED';
        await recordStaffActivityLog(db, {
          organizationId: orgId,
          staffId,
          actorUserId: req.user.id,
          action,
          moduleKey: assignment.module_key,
          projectId,
          entityType: 'staff_workspace_assignments',
          entityId: assignment.id,
          summary: `${isUpdate ? 'Updated' : 'Granted'} ${accessLevel} access to ${assignment.module_key}${projectId ? ' (project-scoped)' : ''}.`,
          metadata: { capabilities, expiresAt, accessLevel },
        });
        await recordAuditLogDb(db, {
          organizationId: orgId,
          actorUserId: req.user.id,
          actorName: req.user.fullName,
          action: isUpdate ? 'STAFF_WORKSPACE_ACCESS_UPDATED' : 'STAFF_WORKSPACE_ACCESS_GRANTED',
          entityType: 'staff_workspace_assignments',
          entityId: assignment.id,
          details: `${isUpdate ? 'Updated' : 'Granted'} ${accessLevel} access to ${assignment.module_key} for staff ${staffId}.`,
        });
      }

      if (staff.auth_user_id && changedRows.length) {
        try {
          await db.from('in_app_notifications').insert(changedRows.map((assignment: any) => ({
            organization_id: orgId,
            recipient_user_id: staff.auth_user_id,
            staff_id: staffId,
            notification_type: 'workspace_access_granted',
            title: `Workspace access updated: ${STAFF_MODULE_META.find((meta) => meta.key === assignment.module_key)?.label || assignment.module_key}`,
            body: `You now have ${accessLevel} access in your Staff Execution Portal.`,
            entity_type: 'staff_workspace_assignments',
            entity_id: assignment.id,
          })));
        } catch {
          // Notifications must not prevent a successful assignment update.
        }
      }

      const projectMap = await loadProjectNameMap(db, orgId);
      const mapped = changedRows.map((row) => mapAssignmentRow(row, projectMap));
      if (legacySingleModule) {
        return res.status(updates.length ? 200 : 201).json(mapped[0]);
      }
      return res.status(200).json({
        assignments: mapped,
        createdCount: createdRows.length,
        updatedCount: updates.length,
      });
    } catch (err) {
      next(err);
    }
  });

  app.patch('/api/bi/staff/:staffId/workspace-assignments/:assignmentId', requireAuth, async (req: any, res, next) => {
    try {
      const db = getDb(req);
      if (!db) return res.status(503).json({ error: 'Database unavailable.' });
      const orgId = getOrgId(req);
      const { staffId, assignmentId } = req.params;
      if (!orgId || !UUID_REGEX.test(orgId) || !UUID_REGEX.test(staffId) || !UUID_REGEX.test(assignmentId)) {
        return res.status(400).json({ error: 'Invalid workspace, staff, or assignment ID.' });
      }
      if (!(await assertOrgAccess(req, res, orgId, ['staff.manage', 'team.manage', 'org.manage']))) return;

      const { data: existing } = await db
        .from('staff_workspace_assignments')
        .select('*')
        .eq('id', assignmentId)
        .eq('organization_id', orgId)
        .eq('staff_id', staffId)
        .maybeSingle();
      if (!existing) return res.status(404).json({ error: 'Assignment not found.' });

      const body = req.body || {};
      const patch: Record<string, any> = {};
      if (body.accessLevel !== undefined && !ALLOWED_ACCESS_LEVELS.has(body.accessLevel)) {
        return res.status(400).json({ error: 'Select a valid staff access level.' });
      }

      const effectiveLevel = (body.accessLevel || existing.access_level || 'viewer') as StaffAccessLevel;
      if (body.accessLevel !== undefined) patch.access_level = effectiveLevel;
      if (body.accessLevel !== undefined || Array.isArray(body.capabilities)) {
        patch.capabilities = normalizeStaffCapabilitiesForLevel(
          effectiveLevel,
          Array.isArray(body.capabilities) ? body.capabilities : undefined
        );
      }
      if (body.status && ['active', 'suspended', 'revoked'].includes(body.status)) {
        patch.status = body.status;
        if (body.status === 'revoked') {
          patch.revoked_at = new Date().toISOString();
          patch.revoked_by = UUID_REGEX.test(req.user.id) ? req.user.id : null;
        }
      }
      if (body.expiresAt !== undefined) {
        patch.expires_at = body.expiresAt && !Number.isNaN(Date.parse(body.expiresAt))
          ? new Date(body.expiresAt).toISOString()
          : null;
      }
      if (typeof body.notes === 'string') patch.notes = body.notes.trim().slice(0, 500);
      if (Object.keys(patch).length === 0) return res.status(400).json({ error: 'No valid assignment changes were supplied.' });

      const { data: updated, error } = await db
        .from('staff_workspace_assignments')
        .update(patch)
        .eq('id', assignmentId)
        .eq('organization_id', orgId)
        .eq('staff_id', staffId)
        .select('*')
        .single();
      if (error || !updated) return res.status(400).json({ error: error?.message || 'Update failed.' });

      await recordStaffActivityLog(db, {
        organizationId: orgId,
        staffId,
        actorUserId: req.user.id,
        action: patch.status === 'revoked' ? 'WORKSPACE_ACCESS_REVOKED' : 'WORKSPACE_ACCESS_UPDATED',
        moduleKey: existing.module_key,
        projectId: existing.project_id || null,
        entityType: 'staff_workspace_assignments',
        entityId: assignmentId,
        summary: `Updated ${existing.module_key} assignment (${Object.keys(patch).join(', ')}).`,
        metadata: {
          previousAccessLevel: existing.access_level,
          accessLevel: updated.access_level,
          capabilities: updated.capabilities,
        },
      });

      const projectMap = await loadProjectNameMap(db, orgId);
      res.json(mapAssignmentRow(updated, projectMap));
    } catch (err) {
      next(err);
    }
  });

  app.delete('/api/bi/staff/:staffId/workspace-assignments/:assignmentId', requireAuth, async (req: any, res, next) => {
    try {
      const db = getDb(req);
      if (!db) return res.status(503).json({ error: 'Database unavailable.' });
      const orgId = getOrgId(req);
      const { staffId, assignmentId } = req.params;
      if (!orgId || !UUID_REGEX.test(orgId) || !UUID_REGEX.test(staffId) || !UUID_REGEX.test(assignmentId)) {
        return res.status(400).json({ error: 'Invalid workspace, staff, or assignment ID.' });
      }
      if (!(await assertOrgAccess(req, res, orgId, ['staff.manage', 'team.manage', 'org.manage']))) {
        return;
      }

      const nowIso = new Date().toISOString();
      const { data: revoked, error } = await db
        .from('staff_workspace_assignments')
        .update({
          status: 'revoked',
          revoked_at: nowIso,
          revoked_by: UUID_REGEX.test(req.user.id) ? req.user.id : null,
        })
        .eq('id', assignmentId)
        .eq('organization_id', orgId)
        .eq('staff_id', staffId)
        .select('*')
        .maybeSingle();

      if (error) return res.status(400).json({ error: error.message });
      if (!revoked) return res.status(404).json({ error: 'Assignment not found.' });

      await recordStaffActivityLog(db, {
        organizationId: orgId,
        staffId,
        actorUserId: req.user.id,
        action: 'WORKSPACE_ACCESS_REVOKED',
        moduleKey: revoked.module_key,
        projectId: revoked.project_id || null,
        entityType: 'staff_workspace_assignments',
        entityId: assignmentId,
        summary: `Revoked access to ${revoked.module_key}.`,
      });

      await recordAuditLogDb(db, {
        organizationId: orgId,
        actorUserId: req.user.id,
        actorName: req.user.fullName,
        action: 'STAFF_WORKSPACE_ACCESS_REVOKED',
        entityType: 'staff_workspace_assignments',
        entityId: assignmentId,
        details: `Revoked ${revoked.module_key} access for staff ${staffId}.`,
      });

      res.json({ revoked: true, id: assignmentId });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/bi/staff/:staffId/activity', requireAuth, async (req: any, res, next) => {
    try {
      const db = getDb(req);
      if (!db) return res.status(503).json({ error: 'Database unavailable.' });
      const orgId = getOrgId(req);
      const { staffId } = req.params;
      if (!orgId || !UUID_REGEX.test(orgId) || !UUID_REGEX.test(staffId)) {
        return res.status(400).json({ error: 'Invalid workspace or staff ID.' });
      }
      if (!(await assertOrgAccess(req, res, orgId, ['staff.manage', 'team.manage', 'org.manage', 'okr.review']))) {
        return;
      }

      const { data, error } = await db
        .from('staff_activity_logs')
        .select('*')
        .eq('organization_id', orgId)
        .eq('staff_id', staffId)
        .order('created_at', { ascending: false })
        .limit(50);

      if (error) {
        if (isMissingTableError(error)) return res.json({ logs: [] });
        return res.status(400).json({ error: error.message });
      }
      res.json({ logs: (data || []).map(mapActivityRow) });
    } catch (err) {
      next(err);
    }
  });

  // ---------------------------------------------------------------------------
  // 3. ADMIN: STAFF TASKS, DELIVERABLE REVIEW & INVITATION RE-REQUESTS
  // ---------------------------------------------------------------------------
  app.get('/api/bi/staff-tasks', requireAuth, async (req: any, res, next) => {
    try {
      const db = getDb(req);
      if (!db) return res.status(503).json({ error: 'Database unavailable.' });
      const orgId = getOrgId(req);
      if (!orgId || !UUID_REGEX.test(orgId)) return res.status(400).json({ error: 'Select a workspace.' });
      if (!(await assertOrgAccess(req, res, orgId, ['staff.manage', 'team.manage', 'org.manage', 'okr.review']))) {
        return;
      }

      const staffIdFilter = req.query?.staffId && UUID_REGEX.test(String(req.query.staffId))
        ? String(req.query.staffId)
        : null;
      let query = db
        .from('tasks_and_approvals')
        .select('*')
        .eq('organization_id', orgId)
        .order('created_at', { ascending: false })
        .limit(100);
      if (staffIdFilter) query = query.eq('assigned_staff_id', staffIdFilter);

      const { data, error } = await query;
      if (error) return res.status(400).json({ error: error.message });
      const projectMap = await loadProjectNameMap(db, orgId);
      res.json({ tasks: (data || []).map((r: any) => mapTaskRow(r, projectMap)) });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/bi/staff-tasks', requireAuth, async (req: any, res, next) => {
    try {
      const db = getDb(req);
      if (!db) return res.status(503).json({ error: 'Database unavailable.' });
      const orgId = getOrgId(req);
      if (!orgId || !UUID_REGEX.test(orgId)) return res.status(400).json({ error: 'Select a workspace.' });
      if (!(await assertOrgAccess(req, res, orgId, ['staff.manage', 'team.manage', 'org.manage', 'okr.review']))) {
        return;
      }

      const body = req.body || {};
      const title = String(body.title || '').trim();
      if (title.length < 2) return res.status(400).json({ error: 'Task title is required.' });
      const staffId = body.assignedStaffId && UUID_REGEX.test(String(body.assignedStaffId))
        ? String(body.assignedStaffId)
        : null;
      if (!staffId) return res.status(400).json({ error: 'Select a staff member to assign this task.' });

      const { data: staff } = await db
        .from('staff_profiles')
        .select('id, auth_user_id, first_name, last_name')
        .eq('id', staffId)
        .eq('organization_id', orgId)
        .maybeSingle();
      if (!staff) return res.status(404).json({ error: 'Staff member not found in workspace.' });

      const moduleKey = body.moduleKey && ALLOWED_STAFF_MODULES_SET.has(String(body.moduleKey))
        ? String(body.moduleKey)
        : null;
      let projectId: string | null = null;
      if (body.projectId && UUID_REGEX.test(String(body.projectId))) {
        const { data: proj } = await db
          .from('dsp_projects')
          .select('id')
          .eq('id', String(body.projectId))
          .eq('organization_id', orgId)
          .maybeSingle();
        if (proj) projectId = proj.id;
      }

      const priority = ['low', 'medium', 'high', 'urgent'].includes(body.priority)
        ? body.priority
        : 'medium';
      const dueAt = body.dueDate && !Number.isNaN(Date.parse(body.dueDate))
        ? new Date(body.dueDate).toISOString()
        : null;

      const { data: created, error } = await db
        .from('tasks_and_approvals')
        .insert({
          organization_id: orgId,
          item_kind: 'task',
          category: moduleKey || 'operations',
          title: title.slice(0, 220),
          description: String(body.description || '').trim().slice(0, 2000),
          assigned_to: staff.auth_user_id || null,
          assigned_staff_id: staff.id,
          project_id: projectId,
          module_key: moduleKey,
          due_at: dueAt,
          priority,
          status: 'pending',
          review_status: 'not_submitted',
        })
        .select('*')
        .single();

      if (error || !created) return res.status(400).json({ error: error?.message || 'Unable to create task.' });

      await recordStaffActivityLog(db, {
        organizationId: orgId,
        staffId: staff.id,
        actorUserId: req.user.id,
        action: 'TASK_ASSIGNED',
        moduleKey,
        projectId,
        entityType: 'tasks_and_approvals',
        entityId: created.id,
        summary: `Assigned task "${title}" (${priority}).`,
      });

      if (staff.auth_user_id) {
        try {
          await db.from('in_app_notifications').insert({
            organization_id: orgId,
            recipient_user_id: staff.auth_user_id,
            staff_id: staff.id,
            notification_type: 'task_assigned',
            title: `New task assigned: ${title.slice(0, 80)}`,
            body: moduleKey ? `Module: ${moduleKey}. Open My Tasks in your Execution Portal.` : 'Open My Tasks in your Execution Portal.',
            entity_type: 'tasks_and_approvals',
            entity_id: created.id,
          });
        } catch {
          // Optional
        }
      }

      const projectMap = await loadProjectNameMap(db, orgId);
      res.status(201).json(mapTaskRow(created, projectMap));
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/bi/staff-tasks/:taskId/review', requireAuth, async (req: any, res, next) => {
    try {
      const db = getDb(req);
      if (!db) return res.status(503).json({ error: 'Database unavailable.' });
      const orgId = getOrgId(req);
      const { taskId } = req.params;
      if (!orgId || !UUID_REGEX.test(orgId) || !UUID_REGEX.test(taskId)) {
        return res.status(400).json({ error: 'Invalid workspace or task ID.' });
      }
      if (!(await assertOrgAccess(req, res, orgId, ['staff.manage', 'team.manage', 'org.manage', 'okr.review', 'approvals.review']))) {
        return;
      }

      const decision = String(req.body?.decision || '');
      if (!['approved', 'changes_requested', 'rejected'].includes(decision)) {
        return res.status(400).json({ error: 'Decision must be approved, changes_requested, or rejected.' });
      }
      const feedback = String(req.body?.feedback || '').trim().slice(0, 1000);

      const { data: existing } = await db
        .from('tasks_and_approvals')
        .select('*')
        .eq('id', taskId)
        .eq('organization_id', orgId)
        .maybeSingle();
      if (!existing) return res.status(404).json({ error: 'Task not found.' });

      // Disallow self-approval on own task
      if (existing.assigned_to && existing.assigned_to === req.user.id) {
        return res.status(403).json({ error: 'You cannot approve your own submitted task.' });
      }

      const nextStatus =
        decision === 'approved'
          ? 'approved'
          : decision === 'changes_requested'
          ? 'changes_requested'
          : 'rejected';

      const { data: updated, error } = await db
        .from('tasks_and_approvals')
        .update({
          status: nextStatus,
          review_status: decision,
          review_feedback: feedback,
          reviewed_by: UUID_REGEX.test(req.user.id) ? req.user.id : null,
          reviewed_at: new Date().toISOString(),
        })
        .eq('id', taskId)
        .eq('organization_id', orgId)
        .select('*')
        .single();
      if (error || !updated) return res.status(400).json({ error: error?.message || 'Review failed.' });

      await recordStaffActivityLog(db, {
        organizationId: orgId,
        staffId: existing.assigned_staff_id || null,
        actorUserId: req.user.id,
        action: `TASK_${decision.toUpperCase()}`,
        moduleKey: existing.module_key || null,
        projectId: existing.project_id || null,
        entityType: 'tasks_and_approvals',
        entityId: taskId,
        summary: `Reviewed task "${existing.title}" as ${decision.replace(/_/g, ' ')}.`,
      });

      const projectMap = await loadProjectNameMap(db, orgId);
      res.json(mapTaskRow(updated, projectMap));
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/bi/deliverables/:id/review', requireAuth, async (req: any, res, next) => {
    try {
      const db = getDb(req);
      if (!db) return res.status(503).json({ error: 'Database unavailable.' });
      const orgId = getOrgId(req);
      const deliverableId = req.params.id;
      if (!orgId || !UUID_REGEX.test(orgId) || !UUID_REGEX.test(deliverableId)) {
        return res.status(400).json({ error: 'Invalid workspace or deliverable ID.' });
      }
      if (!(await assertOrgAccess(req, res, orgId, ['okr.review', 'deliverables.review', 'org.manage', 'approvals.review']))) {
        return;
      }

      const decision = String(req.body?.decision || '');
      if (!['approved', 'returned_for_correction'].includes(decision)) {
        return res.status(400).json({ error: 'Decision must be approved or returned_for_correction.' });
      }
      const feedback = String(req.body?.feedback || '').trim().slice(0, 1000);

      const { data: existing } = await db
        .from('daily_deliverables')
        .select('*')
        .eq('id', deliverableId)
        .eq('organization_id', orgId)
        .maybeSingle();
      if (!existing) return res.status(404).json({ error: 'Deliverable not found.' });

      if (existing.assigned_staff_id) {
        const { data: sp } = await db
          .from('staff_profiles')
          .select('auth_user_id')
          .eq('id', existing.assigned_staff_id)
          .eq('organization_id', orgId)
          .maybeSingle();
        if (sp?.auth_user_id === req.user.id) {
          return res.status(403).json({ error: 'Self-approval of your own deliverable is not allowed.' });
        }
      }

      const history = Array.isArray(existing.history_log) ? existing.history_log : [];
      history.push({
        at: new Date().toISOString(),
        actorId: req.user.id,
        action: decision,
        feedback,
      });

      const { data: updated, error } = await db
        .from('daily_deliverables')
        .update({
          review_status: decision,
          review_feedback: feedback,
          reviewed_by: UUID_REGEX.test(req.user.id) ? req.user.id : null,
          reviewed_at: new Date().toISOString(),
          history_log: history,
        })
        .eq('id', deliverableId)
        .eq('organization_id', orgId)
        .select('*')
        .single();
      if (error || !updated) return res.status(400).json({ error: error?.message || 'Review update failed.' });

      await recordStaffActivityLog(db, {
        organizationId: orgId,
        staffId: existing.assigned_staff_id || null,
        actorUserId: req.user.id,
        action: `DELIVERABLE_${decision.toUpperCase()}`,
        moduleKey: existing.module_key || null,
        projectId: existing.project_id || null,
        entityType: 'daily_deliverables',
        entityId: deliverableId,
        summary: `Deliverable "${existing.title}" marked ${decision.replace(/_/g, ' ')}.`,
      });

      res.json({ reviewed: true, id: deliverableId, reviewStatus: decision, reviewFeedback: feedback });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/bi/staff-invitation-requests', requireAuth, async (req: any, res, next) => {
    try {
      const db = getDb(req);
      if (!db) return res.status(503).json({ error: 'Database unavailable.' });
      const orgId = getOrgId(req);
      if (!orgId || !UUID_REGEX.test(orgId)) return res.status(400).json({ error: 'Select a workspace.' });
      if (!(await assertOrgAccess(req, res, orgId, ['staff.manage', 'team.manage', 'org.manage']))) {
        return;
      }

      const { data, error } = await db
        .from('staff_invitation_requests')
        .select('*')
        .eq('organization_id', orgId)
        .eq('status', 'pending')
        .order('created_at', { ascending: false })
        .limit(50);

      if (error) {
        if (isMissingTableError(error)) return res.json({ requests: [] });
        return res.status(400).json({ error: error.message });
      }
      res.json({ requests: data || [] });
    } catch (err) {
      next(err);
    }
  });

  app.patch('/api/bi/staff-invitation-requests/:requestId', requireAuth, async (req: any, res, next) => {
    try {
      const db = getDb(req);
      if (!db) return res.status(503).json({ error: 'Database unavailable.' });
      const orgId = getOrgId(req);
      const { requestId } = req.params;
      if (!orgId || !UUID_REGEX.test(orgId) || !UUID_REGEX.test(requestId)) {
        return res.status(400).json({ error: 'Invalid workspace or request ID.' });
      }
      if (!(await assertOrgAccess(req, res, orgId, ['staff.manage', 'team.manage', 'org.manage']))) {
        return;
      }
      const nextStatus = req.body?.status === 'fulfilled' ? 'fulfilled' : 'dismissed';
      const { error } = await db
        .from('staff_invitation_requests')
        .update({
          status: nextStatus,
          handled_by: UUID_REGEX.test(req.user.id) ? req.user.id : null,
          handled_at: new Date().toISOString(),
        })
        .eq('id', requestId)
        .eq('organization_id', orgId);

      if (error) return res.status(400).json({ error: error.message });
      res.json({ updated: true, status: nextStatus });
    } catch (err) {
      next(err);
    }
  });
}
