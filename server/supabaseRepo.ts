import type { SupabaseClient } from '@supabase/supabase-js';
import {
  ALL_MODULES,
  CLIENT_MODULES,
  DEFAULT_PLATFORM_SETTINGS,
  ROLE_PERMISSIONS,
  resolveRolePermissions,
} from './dataStore.ts';
import {
  derivePermissionsFromAssignments,
  isAssignmentCurrentlyActive,
} from './staffPortalRoutes.ts';
import { resolveOrchestratorTextModelConfig } from './openaiConfig.ts';
import type {
  AdCampaign,
  AdFormatKey,
  AdminWorkspaceAccessLog,
  AgencyAssignment,
  AiChatMessage,
  AiConversation,
  AiExecutionLog,
  AuditLogEntry,
  BiddingStrategy,
  CommercialModel,
  ContentPost,
  CrmActivity,
  CrmContact,
  CurrencyCode,
  DataImportJob,
  DspProject,
  DspProjectTask,
  ExpirationBehavior,
  FinanceTransaction,
  InboxThread,
  IntegrationConnection,
  InvoiceRecord,
  MarketingCampaign,
  OpportunityRecord,
  Organization,
  OrganizationSubscriptionRecord,
  OrganizationUsageCounter,
  OrgMembership,
  PaymentTransactionRecord,
  PipelineStageName,
  PlatformAdminSettings,
  PlatformRoleKey,
  PlatformTeamMemberRecord,
  PlatformTeamRole,
  ProgrammaticCampaign,
  PublisherOrganization,
  PublisherPlacement,
  PublisherProperty,
  ScheduledReportConfig,
  StudentEnrollment,
  SubscriptionEventRecord,
  SubscriptionPlan,
  SupplyPartner,
  SupplyRoute,
  SystemDiagnostics,
  SystemDiagnosticTableStatus,
  TaskOrApproval,
  TrialLifecycleState,
  UserProfile,
  WorkflowRule,
} from '../src/types/dspSmart.ts';

export function isMissingTableError(error: any): boolean {
  if (!error) return false;
  const code = String(error.code || '');
  const msg = String(error.message || '').toLowerCase();
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    code === '42703' ||
    msg.includes('does not exist') ||
    msg.includes('could not find the table')
  );
}

export function isUuid(val: string | null | undefined): boolean {
  return typeof val === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val);
}

function asCurrency(c: unknown): CurrencyCode {
  return c === 'GHS' || c === 'KES' || c === 'ZAR' || c === 'USD' ? c : 'NGN';
}

function mapRoleKeyToTemplateKey(roleKey: string): string {
  const map: Record<string, string> = {
    client_owner: 'org_owner',
    agency_owner: 'org_owner',
    client_admin: 'org_admin',
    agency_admin: 'org_admin',
    client_manager: 'org_manager',
    client_staff: 'org_staff',
    client_marketing_manager: 'marketing_manager',
    agency_marketing_manager: 'marketing_manager',
    agency_account_manager: 'campaign_manager',
    client_sales_manager: 'campaign_manager',
    client_salesperson: 'analyst',
    agency_salesperson: 'analyst',
    client_content_manager: 'analyst',
    agency_content_manager: 'analyst',
    client_finance_officer: 'analyst',
    agency_finance_officer: 'analyst',
    client_viewer: 'viewer',
    publisher_owner: 'org_owner',
    publisher_manager: 'org_admin',
  };
  return map[roleKey] || roleKey;
}

export function normalizePlatformRole(raw: string | null | undefined): PlatformTeamRole | null {
  if (typeof raw !== 'string') return null;
  const normalized = raw.trim().toLowerCase();
  if (
    normalized === 'super_admin' ||
    normalized === 'platform_admin' ||
    normalized === 'dsp_operations' ||
    normalized === 'dsp_account_lead' ||
    normalized === 'dsp_support' ||
    normalized === 'dsp_finance'
  ) {
    return normalized;
  }
  return null;
}

function mapOrgRow(row: any): Organization {
  const settings = (row.settings && typeof row.settings === 'object' ? row.settings : {}) as Record<string, any>;
  const status = (row.status || 'active') as Organization['status'];
  const fallbackState: Organization['healthState'] =
    status === 'suspended' ? 'Attention' : status === 'trial' ? 'Trial' : 'Active';
  const defaultModules = row.organization_type === 'internal' ? ALL_MODULES : CLIENT_MODULES;
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    ownerUserId: row.owner_user_id || null,
    isAdditionalWorkspace: settings.additional_workspace === true,
    organizationType: (row.organization_type || 'client') as Organization['organizationType'],
    commercialModel: (row.commercial_model || 'self_service') as Organization['commercialModel'],
    status,
    industry: row.industry || 'General Business',
    countryCode: row.country || undefined,
    timezone: row.timezone || 'Africa/Lagos',
    currency: asCurrency(row.currency),
    monthlyValueMinor: Number(settings.monthlyValueMinor || 0),
    healthNote: String(settings.healthNote || (status === 'trial' ? 'Free trial workspace' : 'Live workspace')),
    healthState: (settings.healthState || fallbackState) as Organization['healthState'],
    entitledModules: Array.isArray(settings.entitledModules) ? settings.entitledModules : defaultModules,
    autonomyMode: (settings.autonomyMode || 'draft_and_approve') as Organization['autonomyMode'],
    createdAt: row.created_at || new Date().toISOString(),
  };
}

function mapPlanRow(row: any): SubscriptionPlan {
  const limits = (row.limits && typeof row.limits === 'object' ? row.limits : {}) as Record<string, any>;
  return {
    id: row.id,
    planKey: row.plan_key,
    name: row.name,
    monthlyPriceMinor: Number(row.monthly_price_minor || 0),
    annualPriceMinor: Number(row.annual_price_minor || 0),
    currency: asCurrency(row.currency),
    summary: row.description || '',
    trialEnabled: Boolean(row.trial_enabled),
    isTrialDefaultEligible: Boolean(row.is_trial_default_eligible),
    trialDaysDefault: Number(row.trial_days_default ?? 14),
    gracePeriodDays: Number(row.grace_period_days ?? 2),
    expirationBehavior: (row.expiration_behavior || 'read_only') as ExpirationBehavior,
    isPublic: row.is_public !== false,
    isActive: row.is_active !== false,
    limits: {
      users: Number(row.max_seats ?? limits.users ?? limits.seats ?? 5),
      contacts: Number(row.max_crm_contacts ?? limits.contacts ?? limits.crm_contacts ?? 1000),
      aiRequests: Number(row.max_ai_requests ?? limits.aiRequests ?? limits.ai_requests ?? 150),
      aiTokens: Number(limits.aiTokens ?? limits.ai_tokens ?? 250000),
      workflows: Number(row.max_workflows ?? limits.workflows ?? 3),
      adAccounts: Number(row.max_ad_accounts ?? limits.adAccounts ?? limits.ad_accounts ?? 2),
      socialAccounts: Number(limits.socialAccounts ?? limits.social_accounts ?? 2),
      goals: Number(limits.goals ?? 3),
      campaigns: Number(row.max_campaigns ?? limits.campaigns ?? 5),
      storageMb: Number(row.max_storage_mb ?? limits.storageMb ?? limits.storage_mb ?? 500),
    },
    entitledModules: Array.isArray(row.entitled_modules) ? row.entitled_modules : ['crm', 'ai', 'reports'],
    featureHighlights: Array.isArray(row.feature_entitlements) ? row.feature_entitlements : undefined,
  };
}

function mapSubscriptionRow(row: any, plansById: Map<string, SubscriptionPlan>): OrganizationSubscriptionRecord {
  const plan = plansById.get(row.plan_id);
  return {
    id: row.id,
    organizationId: row.organization_id,
    planId: row.plan_id,
    planKey: plan?.planKey || row.plan_snapshot?.plan_key || 'growth',
    planName: plan?.name || row.plan_snapshot?.name || 'Growth',
    status: row.status,
    billingCycle: row.billing_cycle || 'monthly',
    lifecycleState: (row.lifecycle_state || (row.status === 'trial' ? 'active_trial' : row.status)) as TrialLifecycleState,
    expirationBehavior: (row.expiration_behavior || 'read_only') as ExpirationBehavior,
    trialEligibilityVerified: Boolean(row.trial_eligibility_verified),
    trialStartsAt: row.trial_starts_at || null,
    trialEndsAt: row.trial_ends_at || null,
    trialGraceEndsAt: row.trial_grace_ends_at || null,
    currentPeriodStart: row.current_period_start || row.created_at,
    currentPeriodEnd: row.current_period_end || row.trial_ends_at || row.created_at,
    readOnlyLockedAt: row.read_only_locked_at || null,
    convertedAt: row.converted_at || null,
    cancelAtPeriodEnd: Boolean(row.cancel_at_period_end),
    seatsLimit: Number(row.seats_limit || plan?.limits.users || 2),
    updatedAt: row.updated_at || row.created_at,
  };
}

export async function recordAuditLogDb(
  supabase: SupabaseClient,
  params: {
    organizationId: string | null;
    actorUserId?: string | null;
    actorName: string;
    action: string;
    entityType: string;
    entityId?: string;
    details: string;
  }
) {
  try {
    await supabase.from('audit_logs').insert({
      organization_id: isUuid(params.organizationId) ? params.organizationId : null,
      actor_user_id: isUuid(params.actorUserId) ? params.actorUserId : null,
      action: params.action,
      entity_type: params.entityType,
      entity_id: params.entityId || null,
      details: { message: params.details, actorName: params.actorName },
    });
  } catch (err) {
    console.warn('Audit log write skipped:', err);
  }
}

export async function fetchPlatformSettingsDb(supabase: SupabaseClient): Promise<PlatformAdminSettings> {
  const { data, error } = await supabase
    .from('platform_settings')
    .select('*')
    .eq('id', 'global')
    .maybeSingle();

  if (error || !data) {
    return { ...DEFAULT_PLATFORM_SETTINGS };
  }

  const lim = (data.trial_default_limits || {}) as Record<string, any>;
  const abuse = (data.trial_abuse_controls || {}) as Record<string, any>;

  let updatedBy = 'Platform Configuration';
  if (data.updated_by) {
    const { data: u } = await supabase
      .from('user_profiles')
      .select('full_name')
      .eq('id', data.updated_by)
      .maybeSingle();
    if (u?.full_name) updatedBy = u.full_name;
  }

  return {
    defaultTrialDays: Number(data.default_trial_days ?? 14),
    defaultTrialPlanKey: data.default_trial_plan_key || 'growth',
    trialEndingSoonThresholdDays: Number(data.trial_ending_soon_threshold_days ?? 3),
    defaultGracePeriodDays: Number(data.default_grace_period_days ?? 2),
    defaultExpirationBehavior: (data.default_expiration_behavior || 'read_only') as ExpirationBehavior,
    warningThresholds: Array.isArray(data.warning_thresholds) ? data.warning_thresholds : [50, 80, 100],
    trialDefaultLimits: {
      aiRequests: Number(lim.ai_requests ?? lim.aiRequests ?? 150),
      aiTokens: Number(lim.ai_tokens ?? lim.aiTokens ?? 250000),
      seats: Number(lim.seats ?? 2),
      workflows: Number(lim.workflows ?? 3),
      crmContacts: Number(lim.crm_contacts ?? lim.crmContacts ?? 500),
      adAccounts: Number(lim.ad_accounts ?? lim.adAccounts ?? 2),
      socialAccounts: Number(lim.social_accounts ?? lim.socialAccounts ?? 2),
      goals: Number(lim.goals ?? 3),
      campaigns: Number(lim.campaigns ?? 5),
      storageMb: Number(lim.storage_mb ?? lim.storageMb ?? 500),
    },
    trialDefaultModules: Array.isArray(data.trial_default_modules)
      ? data.trial_default_modules
      : DEFAULT_PLATFORM_SETTINGS.trialDefaultModules,
    trialAbuseControls: {
      oneTrialPerOrg: abuse.one_trial_per_org !== false,
      blockDuplicateEmailDomains: abuse.block_duplicate_email_domains !== false,
      requireVerifiedEmail: abuse.require_verified_email !== false,
      maxTrialsPerDomain: Number(abuse.max_trials_per_domain ?? 2),
    },
    liveAdSpendNotice: data.live_ad_spend_notice || DEFAULT_PLATFORM_SETTINGS.liveAdSpendNotice,
    updatedAt: data.updated_at || new Date().toISOString(),
    updatedBy,
  };
}

export async function fetchSubscriptionPlansDb(supabase: SupabaseClient): Promise<SubscriptionPlan[]> {
  const { data, error } = await supabase
    .from('subscription_plans')
    .select('*')
    .order('sort_order', { ascending: true });

  if (error || !data) return [];
  return data.map(mapPlanRow);
}

export async function fetchUsersMap(supabase: SupabaseClient): Promise<Map<string, UserProfile>> {
  const { data } = await supabase
    .from('user_profiles')
    .select('id, full_name, email, avatar_initials, is_platform_super_admin, platform_role, status');

  const map = new Map<string, UserProfile>();
  for (const row of data || []) {
    map.set(row.id, {
      id: row.id,
      fullName: row.full_name || row.email || 'User',
      email: row.email || '',
      avatarInitials: row.avatar_initials || 'U',
      isPlatformSuperAdmin: Boolean(
        (!row.status || String(row.status).trim().toLowerCase() === 'active') &&
          (row.is_platform_super_admin === true ||
            row.platform_role === 'super_admin' ||
            row.platform_role === 'platform_admin')
      ),
    });
  }
  return map;
}

export async function getAccessibleOrganizationsDb(
  supabase: SupabaseClient,
  user: UserProfile,
  isPlatformAdmin: boolean
): Promise<Organization[]> {
  if (isPlatformAdmin) {
    // A platform admin sees only their internal control workspace and paid add-on workspaces
    // that they own. A tenant membership/agency assignment elsewhere never grants visibility.
    const [orgsRes, membershipsRes] = await Promise.all([
      supabase.from('organizations').select('*').eq('owner_user_id', user.id)
        .is('deleted_at', null).neq('status', 'archived').order('created_at', { ascending: true }),
      supabase.from('organization_members').select('organization_id')
        .eq('user_id', user.id).eq('membership_status', 'active'),
    ]);
    const memberIds = new Set((membershipsRes.data || []).map((m) => m.organization_id));
    return (orgsRes.data || [])
      .filter((row: any) => memberIds.has(row.id) && (
        row.organization_type === 'internal' ||
        (row.settings && typeof row.settings === 'object' && row.settings.additional_workspace === true)
      ))
      .map(mapOrgRow);
  }

  const memRes = await supabase.from('organization_members').select('organization_id')
    .eq('user_id', user.id).eq('membership_status', 'active');
  const orgIds = new Set<string>();
  for (const m of memRes.data || []) orgIds.add(m.organization_id);

  const staffRes = await supabase.from('agency_staff_assignments').select('client_organization_id')
    .eq('staff_user_id', user.id).eq('status', 'active');
  for (const assignment of staffRes.data || []) orgIds.add(assignment.client_organization_id);

  // Exclude only organizations where the user's org-scoped staff profile was deactivated
  try {
    const deactivatedRes = await supabase
      .from('staff_profiles')
      .select('organization_id, employment_status')
      .eq('auth_user_id', user.id);
    if (!deactivatedRes.error && Array.isArray(deactivatedRes.data)) {
      for (const sp of deactivatedRes.data) {
        if ((sp.employment_status === 'deactivated' || sp.employment_status === 'suspended') && sp.organization_id) {
          orgIds.delete(sp.organization_id);
        }
      }
    }
  } catch {
    // Non-fatal in minimal test mocks without staff_profiles table
  }

  if (orgIds.size === 0) return [];
  const { data } = await supabase.from('organizations').select('*')
    .in('id', Array.from(orgIds)).is('deleted_at', null).neq('status', 'archived')
    .order('created_at', { ascending: true });
  return (data || []).map(mapOrgRow);
}

async function isOrgStaffDeactivated(
  supabase: SupabaseClient,
  userId: string,
  orgId: string
): Promise<boolean> {
  try {
    const { data, error } = await supabase
      .from('staff_profiles')
      .select('employment_status')
      .eq('organization_id', orgId)
      .eq('auth_user_id', userId)
      .maybeSingle();
    // A failed status lookup must not silently reactivate a staff account.
    if (error) return true;
    if (data && (data.employment_status === 'deactivated' || data.employment_status === 'suspended')) return true;
  } catch {
    return true;
  }
  return false;
}

const ORG_ADMIN_EQUIVALENT_ROLES = new Set([
  'org_owner',
  'org_admin',
  'client_owner',
  'client_admin',
  'agency_owner',
  'agency_admin',
]);

export async function canUserAccessOrganizationDb(
  supabase: SupabaseClient,
  user: UserProfile,
  orgId: string,
  isPlatformAdmin: boolean
): Promise<boolean> {
  if (!isUuid(orgId)) return false;
  const { data: targetOrg, error: orgErr } = await supabase
    .from('organizations')
    .select('status,settings,owner_user_id,organization_type,deleted_at')
    .eq('id', orgId)
    .maybeSingle();
  if (orgErr) return false;
  if (targetOrg && (targetOrg.deleted_at || targetOrg.status === 'archived')) {
    return false;
  }
  const orgSettings = targetOrg?.settings && typeof targetOrg.settings === 'object'
    ? targetOrg.settings as Record<string, unknown>
    : {};
  if (isPlatformAdmin && (
    targetOrg?.owner_user_id !== user.id ||
    (targetOrg?.organization_type !== 'internal' && orgSettings.additional_workspace !== true)
  )) return false;
  if (orgSettings.additional_workspace === true && targetOrg?.status !== 'active') return false;

  if (await isOrgStaffDeactivated(supabase, user.id, orgId)) {
    return false;
  }

  const [memRes, staffRes] = await Promise.all([
    supabase.from('organization_members').select('id')
      .eq('organization_id', orgId).eq('user_id', user.id)
      .eq('membership_status', 'active').maybeSingle(),
    supabase.from('agency_staff_assignments').select('id')
      .eq('client_organization_id', orgId).eq('staff_user_id', user.id)
      .eq('status', 'active').maybeSingle(),
  ]);
  if (memRes.error) return false;
  return isPlatformAdmin ? Boolean(memRes.data) : Boolean(memRes.data || staffRes.data);
}

export async function getUserPermissionsForOrgDb(
  supabase: SupabaseClient,
  user: UserProfile,
  orgId: string,
  isPlatformAdmin: boolean
): Promise<string[]> {
  if (!isUuid(orgId)) return [];

  if (await isOrgStaffDeactivated(supabase, user.id, orgId)) {
    return [];
  }

  const { data: mem, error: memErr } = await supabase
    .from('organization_members')
    .select('role_id, organization_roles(role_key)')
    .eq('organization_id', orgId)
    .eq('user_id', user.id)
    .eq('membership_status', 'active')
    .maybeSingle();

  if (memErr) return [];

  if (mem) {
    const roleId = mem.role_id;
    const roleKeyRaw = (mem as any).organization_roles?.role_key as string | undefined;
    const { data: permRows } = await supabase
      .from('organization_permissions')
      .select('permission_key')
      .eq('role_id', roleId);

    const dbPerms = (permRows || [])
      .map((p) => String(p.permission_key || '').trim())
      .filter(Boolean);

    let effectivePerms = dbPerms.length > 0 ? dbPerms : resolveRolePermissions(roleKeyRaw);
    // Apply explicit per-user grants/revocations & active workspace assignments to non-owner workspace members.
    if (!roleKeyRaw || !ORG_ADMIN_EQUIVALENT_ROLES.has(roleKeyRaw)) {
      const { data: overrides } = await supabase
        .from('organization_member_permission_overrides')
        .select('permission_key,granted')
        .eq('organization_id', orgId)
        .eq('user_id', user.id);
      const grants = (overrides || []).filter((row: any) => row.granted).map((row: any) => String(row.permission_key));
      const revokes = new Set((overrides || []).filter((row: any) => !row.granted).map((row: any) => String(row.permission_key)));

      // Merge active, non-expired workspace & module assignments for this staff member
      const assignedPerms: string[] = [];
      try {
        const { data: staffRec } = await supabase
          .from('staff_profiles')
          .select('id, employment_status')
          .eq('organization_id', orgId)
          .eq('auth_user_id', user.id)
          .maybeSingle();
        if (staffRec && staffRec.employment_status !== 'deactivated' && staffRec.employment_status !== 'suspended') {
          const { data: assignRows, error: assignErr } = await supabase
            .from('staff_workspace_assignments')
            .select('module_key, access_level, capabilities, status, starts_at, expires_at, project_id')
            .eq('organization_id', orgId)
            .eq('staff_id', staffRec.id)
            .eq('status', 'active');
          if (!assignErr && Array.isArray(assignRows)) {
            const activeWorkspaceAssigns = assignRows.filter((row: any) => !row.project_id && isAssignmentCurrentlyActive(row));
            assignedPerms.push(...derivePermissionsFromAssignments(activeWorkspaceAssigns));
          }
        }
      } catch {
        // Optional table when migration has not yet been applied
      }

      // Team grants with no project_id are workspace-wide; project-scoped team
      // grants are checked separately by userHasStaffModuleCapability.
      try {
        const { data: teamMemberships, error: teamMembershipError } = await supabase
          .from('workspace_team_members')
          .select('team_id')
          .eq('organization_id', orgId)
          .eq('user_id', user.id);
        const teamIds = !teamMembershipError ? (teamMemberships || []).map((row: any) => row.team_id) : [];
        if (teamIds.length) {
          const { data: teamAssignments, error: teamAssignmentError } = await supabase
            .from('workspace_team_access_assignments')
            .select('module_key, access_level, capabilities, status, starts_at, expires_at, project_id')
            .eq('organization_id', orgId)
            .in('team_id', teamIds)
            .eq('status', 'active')
            .is('project_id', null);
          if (!teamAssignmentError && Array.isArray(teamAssignments)) {
            assignedPerms.push(...derivePermissionsFromAssignments(
              teamAssignments.filter((row: any) => isAssignmentCurrentlyActive(row))
            ));
          }
        }
      } catch {
        // Optional team tables; absence must not grant permissions.
      }

      const NEVER_ASSIGN_VIA_PORTAL = new Set([
        'org.manage',
        'team.manage',
        'staff.manage',
        'billing.manage',
        'salary.approve',
        'integrations.write',
      ]);
      const safeAssigned = assignedPerms.filter((p) => !NEVER_ASSIGN_VIA_PORTAL.has(p));

      effectivePerms = Array.from(
        new Set([
          ...effectivePerms.filter((permission) => !revokes.has(permission)),
          ...safeAssigned.filter((permission) => !revokes.has(permission)),
          ...grants,
        ])
      );
    }
    if (roleKeyRaw && ORG_ADMIN_EQUIVALENT_ROLES.has(roleKeyRaw)) {
      return Array.from(new Set([...effectivePerms, ...resolveRolePermissions(roleKeyRaw)]));
    }
    return effectivePerms;
  }

  if (isPlatformAdmin) return [];

  const { data: staff } = await supabase
    .from('agency_staff_assignments')
    .select('id')
    .eq('client_organization_id', orgId)
    .eq('staff_user_id', user.id)
    .eq('status', 'active')
    .maybeSingle();
  if (staff) return ROLE_PERMISSIONS.agency_account_manager;
  return [];
}

export async function ensureClientWorkspaceOnSignupDb(
  supabase: SupabaseClient,
  authUser: { id: string; email: string; fullName: string; organizationName?: string; industry?: string }
): Promise<{ createdOrgId?: string }> {
  // Never auto-create trial org if user already belongs to an organization
  const { data: existingMems } = await supabase
    .from('organization_members')
    .select('organization_id')
    .eq('user_id', authUser.id)
    .limit(1);

  if (existingMems && existingMems.length > 0) {
    return {};
  }

  const orgName = authUser.organizationName?.trim();
  if (!orgName) return {};

  // Upsert user_profiles safely if missing (anti-escalation trigger allows service role)
  await supabase.from('user_profiles').upsert(
    {
      id: authUser.id,
      full_name: authUser.fullName,
      email: authUser.email.toLowerCase(),
      avatar_initials:
        authUser.fullName
          .split(/\s+/)
          .slice(0, 2)
          .map((p) => p[0] || '')
          .join('')
          .toUpperCase() || 'U',
      status: 'active',
    },
    { onConflict: 'id', ignoreDuplicates: true }
  );

  const slugBase = orgName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '') || 'workspace';
  const slug = `${slugBase}-${Date.now().toString().slice(-4)}`;
  const settings = await fetchPlatformSettingsDb(supabase);

  const { data: orgRow, error: orgErr } = await supabase
    .from('organizations')
    .insert({
      name: orgName,
      slug,
      organization_type: 'client',
      commercial_model: 'self_service',
      status: 'trial',
      industry: authUser.industry || 'General Business',
      timezone: 'Africa/Lagos',
      currency: 'NGN',
      owner_user_id: authUser.id,
      billing_email: authUser.email.toLowerCase(),
      settings: {
        monthlyValueMinor: 0,
        healthNote: 'Self-service free trial workspace',
        healthState: 'Trial',
        entitledModules: settings.trialDefaultModules,
        autonomyMode: 'draft_and_approve',
      },
    })
    .select('*')
    .single();

  if (orgErr || !orgRow) {
    console.warn('Auto workspace bootstrap failed:', orgErr?.message);
    return {};
  }

  // Seed default roles via RPC if present
  try {
    await supabase.rpc('seed_default_organization_roles', { target_org_id: orgRow.id });
  } catch {
    // fallback handled below
  }

  let { data: ownerRole } = await supabase
    .from('organization_roles')
    .select('id')
    .eq('organization_id', orgRow.id)
    .eq('role_key', 'org_owner')
    .maybeSingle();

  if (!ownerRole) {
    const { data: createdRole } = await supabase
      .from('organization_roles')
      .insert({
        organization_id: orgRow.id,
        name: 'Organization Owner',
        role_key: 'org_owner',
        description: 'Primary owner of the workspace',
        is_system: true,
        scope: 'organization',
        hierarchy_level: 100,
      })
      .select('id')
      .single();
    ownerRole = createdRole;
  }

  if (ownerRole) {
    await supabase.from('organization_members').insert({
      organization_id: orgRow.id,
      user_id: authUser.id,
      role_id: ownerRole.id,
      membership_status: 'active',
      is_primary_owner: true,
    });
  }

  // Ensure the workspace owner is immediately represented in staff_profiles for BI / OKR assignment
  try {
    const cleanEmail = authUser.email.trim().toLowerCase();
    const parts = (authUser.fullName || cleanEmail.split('@')[0] || 'Workspace Owner').trim().split(/\s+/);
    const firstName = parts[0] || 'Workspace';
    const lastName = parts.slice(1).join(' ') || 'Owner';
    const baseUsername = cleanEmail.split('@')[0].replace(/[^a-z0-9._-]+/gi, '').toLowerCase().slice(0, 48) || 'owner';
    await supabase.from('staff_profiles').insert({
      organization_id: orgRow.id,
      auth_user_id: authUser.id,
      first_name: firstName,
      last_name: lastName,
      username: baseUsername,
      email: cleanEmail,
      department: 'Executive',
      job_title: 'Workspace Owner',
      employment_status: 'active',
      role_key: 'client_owner',
      invite_status: 'active',
      password_setup_required: false,
      created_by: authUser.id,
    });
  } catch {
    // Non-blocking if staff_profiles migration is pending
  }

  // Activate default free trial if eligible
  const { data: trialPlan } = await supabase
    .from('subscription_plans')
    .select('*')
    .eq('plan_key', settings.defaultTrialPlanKey)
    .eq('is_active', true)
    .maybeSingle();

  if (trialPlan && trialPlan.trial_enabled && settings.defaultTrialDays > 0) {
    const now = new Date();
    const days = Number(trialPlan.trial_days_default || settings.defaultTrialDays || 14);
    const graceDays = Number(trialPlan.grace_period_days ?? settings.defaultGracePeriodDays ?? 2);
    const trialEnds = new Date(now.getTime() + days * 86400000);
    const graceEnds = new Date(trialEnds.getTime() + graceDays * 86400000);

    const { data: subRow } = await supabase
      .from('organization_subscriptions')
      .insert({
        organization_id: orgRow.id,
        plan_id: trialPlan.id,
        status: 'trial',
        billing_cycle: 'trial',
        lifecycle_state: 'active_trial',
        expiration_behavior: trialPlan.expiration_behavior || settings.defaultExpirationBehavior,
        trial_eligibility_verified: true,
        trial_starts_at: now.toISOString(),
        trial_ends_at: trialEnds.toISOString(),
        trial_grace_ends_at: graceEnds.toISOString(),
        current_period_start: now.toISOString(),
        current_period_end: trialEnds.toISOString(),
        seats_limit: settings.trialDefaultLimits.seats,
      })
      .select('id')
      .maybeSingle();

    if (subRow) {
      await supabase.from('subscription_events').insert({
        organization_id: orgRow.id,
        subscription_id: subRow.id,
        event_type: 'trial_started',
        actor_user_id: authUser.id,
        new_status: 'trial',
        new_plan_id: trialPlan.id,
        payload: { days, plan_key: trialPlan.plan_key, details: `${days}-day free trial activated on registration.` },
      });
    }
  }

  await recordAuditLogDb(supabase, {
    organizationId: orgRow.id,
    actorUserId: authUser.id,
    actorName: authUser.fullName,
    action: 'SAAS_SIGNUP',
    entityType: 'organizations',
    entityId: orgRow.id,
    details: `Self-service workspace "${orgName}" created via signup.`,
  });

  return { createdOrgId: orgRow.id };
}

export async function runSystemDiagnosticsDb(
  supabase: SupabaseClient | null,
  isServiceRoleConfigured: boolean
): Promise<SystemDiagnostics> {
  const tablesToCheck = [
    'organizations',
    'user_profiles',
    'platform_team_members',
    'platform_settings',
    'subscription_plans',
    'organization_subscriptions',
    'organization_usage_counters',
    'invoices',
    'payment_transactions',
    'dsp_projects',
    'contacts',
    'opportunities',
    'marketing_campaigns',
    'ad_campaigns',
    'programmatic_campaigns',
    'publisher_organizations',
    'ai_tool_executions',
    'ai_conversations',
    'ai_messages',
    'scheduled_report_configs',
    'audit_logs',
  ];

  const openaiConfigured = Boolean(process.env.OPENAI_API_KEY?.trim());
  const openaiModel = resolveOrchestratorTextModelConfig().model;

  if (!supabase) {
    return {
      checkedAt: new Date().toISOString(),
      supabaseConfigured: false,
      serviceRoleConfigured: false,
      databaseConnected: false,
      openaiConfigured,
      openaiModel,
      missingTables: tablesToCheck,
      migrationRequired: true,
      tables: tablesToCheck.map((t) => ({ table: t, exists: false, rowCount: null, error: 'Supabase not configured' })),
      rateLimitPolicy: '20 AI requests / minute per user & organization',
    };
  }

  const results: SystemDiagnosticTableStatus[] = await Promise.all(
    tablesToCheck.map(async (table) => {
      const { count, error } = await supabase.from(table).select('*', { count: 'exact', head: true });
      if (error) {
        return {
          table,
          exists: !isMissingTableError(error),
          rowCount: null,
          error: error.message,
        };
      }
      return { table, exists: true, rowCount: count ?? 0 };
    })
  );

  const missingTables = results.filter((r) => !r.exists).map((r) => r.table);
  const databaseConnected = results.some((r) => r.exists);

  return {
    checkedAt: new Date().toISOString(),
    supabaseConfigured: true,
    serviceRoleConfigured: isServiceRoleConfigured,
    databaseConnected,
    openaiConfigured,
    openaiModel,
    missingTables,
    migrationRequired: missingTables.length > 0,
    tables: results,
    rateLimitPolicy: '20 AI requests / minute per user & organization',
  };
}

export async function fetchWorkspaceDataDb(
  supabase: SupabaseClient,
  orgId: string,
  user: UserProfile,
  isPlatformAdmin: boolean,
  canReadFinance: boolean,
  permissions: string[] = canReadFinance ? ['*'] : []
) {
  const can = (...keys: string[]) => permissions.includes('*') || keys.some(key => permissions.includes(key));
  const empty: any = Promise.resolve({ data: [] as any[] });
  const isAll = orgId === 'all';
  const usersMap = await fetchUsersMap(supabase);
  const orgs = await getAccessibleOrganizationsDb(supabase, user, isPlatformAdmin);
  const orgNames = new Map(orgs.map((o) => [o.id, o.name]));

  const scoped = <T>(q: any): any => (isAll ? q : q.eq('organization_id', orgId));

  const [
    contactsRes,
    oppsRes,
    actsRes,
    tasksRes,
    campaignsRes,
    threadsRes,
    msgsRes,
    postsRes,
    adsRes,
    workflowsRes,
    integrationsRes,
    financeRes,
    mediaLedgerRes,
    studentsRes,
    programsRes,
    progCampsRes,
    pubsRes,
    propsRes,
    placesRes,
    supplyRes,
    importsRes,
    aiExecsRes,
    asgRes,
    memsRes,
    auditRes,
    accessRes,
  ] = await Promise.all([
    can('crm.read','crm.write') ? scoped(supabase.from('contacts').select('*').order('created_at', { ascending: false })) : empty,
    can('crm.read','crm.write') ? scoped(supabase.from('opportunities').select('*').order('created_at', { ascending: false })) : empty,
    can('crm.read','crm.write') ? scoped(supabase.from('crm_activities').select('*').order('created_at', { ascending: false }).limit(80)) : empty,
    can('org.manage','team.manage','staff.manage','okr.review','reports.read') ? scoped(supabase.from('tasks_and_approvals').select('*').order('created_at', { ascending: false })) : permissions.includes('okr.self') ? scoped(supabase.from('tasks_and_approvals').select('*').eq('assigned_to', user.id).order('created_at', { ascending: false })) : empty,
    can('marketing.read','marketing.write') ? scoped(supabase.from('marketing_campaigns').select('*').order('created_at', { ascending: false })) : empty,
    can('inbox.read','inbox.reply') ? scoped(supabase.from('inbox_threads').select('*').order('last_message_at', { ascending: false })) : empty,
    can('inbox.read','inbox.reply') ? scoped(supabase.from('inbox_messages').select('*').order('created_at', { ascending: true })) : empty,
    can('content.read','content.write') ? scoped(supabase.from('content_posts').select('*').order('created_at', { ascending: false })) : empty,
    can('ads.read','ads.write') ? scoped(supabase.from('ad_campaigns').select('*').order('created_at', { ascending: false })) : empty,
    can('automation.read','automation.write') ? scoped(supabase.from('workflows').select('*').order('created_at', { ascending: false })) : empty,
    can('integrations.read','integrations.write') ? scoped(supabase.from('integration_connections').select('*').order('created_at', { ascending: false })) : empty,
    canReadFinance && can('finance.read','finance.write') ? scoped(supabase.from('finance_transactions').select('*').order('created_at', { ascending: false })) : empty,
    canReadFinance && can('finance.read','finance.write') ? scoped(supabase.from('media_ledger_entries').select('*').order('created_at', { ascending: false })) : empty,
    can('students.read','students.write') ? scoped(supabase.from('student_enrollments').select('*').order('enrolled_at', { ascending: false })) : empty,
    can('students.read','students.write') ? scoped(supabase.from('student_programs').select('*')) : empty,
    can('programmatic.read','programmatic.write') ? scoped(supabase.from('programmatic_campaigns').select('*').order('created_at', { ascending: false })) : empty,
    can('publishers.read','publishers.write') ? scoped(supabase.from('publisher_organizations').select('*').order('created_at', { ascending: false })) : empty,
    can('publishers.read','publishers.write','inventory.read','inventory.write') ? scoped(supabase.from('publisher_properties').select('*').order('created_at', { ascending: false })) : empty,
    can('publishers.read','publishers.write','inventory.read','inventory.write') ? scoped(supabase.from('publisher_placements').select('*').order('created_at', { ascending: false })) : empty,
    can('supply.read','supply.write') ? scoped(supabase.from('supply_partners').select('*').order('created_at', { ascending: false })) : empty,
    can('imports.write','crm.write') ? (isAll
      ? supabase.from('data_import_jobs').select('*')
      : supabase.from('data_import_jobs').select('*').eq('destination_organization_id', orgId)
    ).order('created_at', { ascending: false }) : empty,
    can('ai.use') ? (isAll
      ? supabase.from('ai_tool_executions').select('*')
      : supabase.from('ai_tool_executions').select('*').eq('organization_id', orgId)
    ).order('created_at', { ascending: false }).limit(50) : empty,
    can('org.manage','team.manage','staff.manage') ? (isAll
      ? supabase.from('agency_staff_assignments').select('*')
      : supabase.from('agency_staff_assignments').select('*').or(`client_organization_id.eq.${orgId},agency_organization_id.eq.${orgId}`)) : empty,
    can('org.manage','team.manage','staff.manage') ? (isAll
      ? supabase.from('organization_members').select('*, organization_roles(role_key, name)')
      : supabase.from('organization_members').select('*, organization_roles(role_key, name)').eq('organization_id', orgId)) : empty,
    can('org.manage','settings.manage') ? (isAll
      ? supabase.from('audit_logs').select('*')
      : supabase.from('audit_logs').select('*').eq('organization_id', orgId)
    ).order('created_at', { ascending: false }).limit(40) : empty,
    isPlatformAdmin && !isAll
      ? supabase.from('admin_workspace_access_logs').select('*').eq('admin_user_id', user.id).eq('target_organization_id', orgId).is('revoked_at', null).gt('expires_at', new Date().toISOString()).order('started_at', { ascending: false }).limit(1).maybeSingle()
      : Promise.resolve({ data: null }),
  ]);

  const contacts: CrmContact[] = (contactsRes.data || []).map((c: any) => ({
    id: c.id,
    organizationId: c.organization_id,
    firstName: c.first_name || '',
    lastName: c.last_name || '',
    email: c.email || '',
    phone: c.phone || '',
    company: c.company || '',
    position: c.position || '',
    country: c.country || 'Nigeria',
    city: c.city || '',
    leadSource: c.lead_source || 'Website',
    tags: Array.isArray(c.tags) ? c.tags : [],
    assignedOwnerName: usersMap.get(c.assigned_owner_id)?.fullName || 'Unassigned',
    consentStatus: c.consent_status || 'opted_in',
    notes: c.notes || '',
    sourceSystem: c.source_system || undefined,
    sourceRecordId: c.source_record_id || undefined,
    createdAt: c.created_at,
  }));
  const contactById = new Map(contacts.map((c) => [c.id, c]));

  const opportunities: OpportunityRecord[] = (oppsRes.data || []).map((o: any) => {
    const ct = contactById.get(o.contact_id);
    return {
      id: o.id,
      organizationId: o.organization_id,
      contactId: o.contact_id,
      contactName: ct ? `${ct.firstName} ${ct.lastName}`.trim() || ct.email : o.title,
      contactEmail: ct?.email || '',
      contactPhone: ct?.phone || '',
      title: o.title,
      interestedProduct: o.interested_product || o.title,
      leadSource: o.lead_source || 'Website',
      qualificationStatus: o.qualification_status || 'pending',
      leadScore: Number(o.lead_score ?? 50),
      assignedOwnerName: usersMap.get(o.assigned_to)?.fullName || 'Unassigned',
      stageName: (o.stage_name || 'New Lead') as PipelineStageName,
      nextFollowUp: o.next_follow_up ? String(o.next_follow_up).slice(0, 10) : '',
      nextAction: o.next_action || '',
      estimatedValueMinor: Number(o.estimated_value_minor || 0),
      currency: asCurrency(o.currency),
      objections: o.objections || undefined,
      notes: o.notes || undefined,
      createdAt: o.created_at,
    };
  });

  const activities: CrmActivity[] = (actsRes.data || []).map((a: any) => ({
    id: a.id,
    organizationId: a.organization_id,
    contactId: a.contact_id || undefined,
    opportunityId: a.opportunity_id || undefined,
    actorName: usersMap.get(a.actor_id)?.fullName || 'Team Member',
    activityType: a.activity_type,
    title: a.title,
    details: a.details || '',
    createdAt: a.created_at,
  }));

  const tasksAndApprovals: TaskOrApproval[] = (tasksRes.data || []).map((t: any) => ({
    id: t.id,
    organizationId: t.organization_id,
    organizationName: orgNames.get(t.organization_id) || 'Workspace',
    itemKind: t.item_kind,
    category: t.category,
    title: t.title,
    description: t.description || '',
    assignedToName: usersMap.get(t.assigned_to)?.fullName || 'Unassigned',
    dueLabel: t.due_at ? String(t.due_at).slice(0, 10) : 'No due date',
    priority: t.priority,
    status: t.status,
    createdAt: t.created_at,
  }));

  const campaigns: MarketingCampaign[] = (campaignsRes.data || []).map((c: any) => ({
    id: c.id,
    organizationId: c.organization_id,
    name: c.name,
    channel: c.channel,
    status: c.status,
    audienceSegment: c.audience_segment || 'Opted-in Contacts',
    subjectOrTemplate: c.subject_or_template || '',
    bodyContent: c.body_content || '',
    sentCount: Number(c.sent_count || 0),
    deliveredCount: Number(c.delivered_count || 0),
    clicksOrReplies: Number(c.replies_or_clicks || 0),
    createdAt: c.created_at,
  }));

  const msgsByThread = new Map<string, any[]>();
  for (const m of msgsRes.data || []) {
    const arr = msgsByThread.get(m.thread_id) || [];
    arr.push({
      id: m.id,
      direction: m.direction,
      senderName: m.sender_name,
      body: m.body,
      deliveryStatus: m.delivery_status,
      createdAt: m.created_at,
    });
    msgsByThread.set(m.thread_id, arr);
  }

  const inboxThreads: InboxThread[] = (threadsRes.data || []).map((t: any) => {
    const ct = contactById.get(t.contact_id);
    const msgs = msgsByThread.get(t.id) || [];
    const last = msgs[msgs.length - 1];
    return {
      id: t.id,
      organizationId: t.organization_id,
      contactName: ct ? `${ct.firstName} ${ct.lastName}`.trim() : t.subject || 'Contact',
      channel: t.channel,
      preview: last?.body?.slice(0, 60) || t.subject || 'Conversation thread',
      status: t.status,
      assignedToName: usersMap.get(t.assigned_to)?.fullName || 'Unassigned',
      timeLabel: t.last_message_at ? String(t.last_message_at).slice(0, 10) : '',
      messages: msgs,
    };
  });

  const contentPosts: ContentPost[] = (postsRes.data || []).map((p: any) => ({
    id: p.id,
    organizationId: p.organization_id,
    organizationName: orgNames.get(p.organization_id) || 'Workspace',
    contentPlanId: p.content_plan_id || null,
    platform: p.platform,
    format: p.format,
    title: p.title,
    topic: p.topic || '',
    objective: p.objective || '',
    caption: p.caption || '',
    hashtags: Array.isArray(p.hashtags) ? p.hashtags : [],
    creativeDirection: p.creative_direction || '',
    ctaText: p.cta_text || '',
    targetDate: p.target_date ? String(p.target_date).slice(0, 10) : null,
    suggestedTime: p.suggested_time || null,
    timezone: p.timezone || 'UTC',
    scheduledFor: p.scheduled_for || null,
    dayLabel: p.target_date
      ? String(p.target_date).slice(0, 10)
      : p.scheduled_for
      ? String(p.scheduled_for).slice(0, 10)
      : String(p.created_at || '').slice(0, 10),
    status: p.status,
    creativeSource: p.creative_source || (p.media_asset_id ? 'uploaded' : 'none'),
    mediaAssetId: p.media_asset_id || null,
    mediaUrls: Array.isArray(p.media_urls) ? p.media_urls : p.media_asset_id ? [`/api/content/media/${p.media_asset_id}/file`] : [],
    mediaMimeType: p.media_mime_type || null,
    mediaKind: p.media_kind || null,
    mediaFileName: p.media_file_name || null,
    targetAccountId: p.target_account_id || null,
    targetAccountLabel: p.target_account_label || null,
    externalPostId: p.external_post_id || null,
    publishedAt: p.published_at || null,
    cancelledAt: p.cancelled_at || null,
    publishAttempts: Number(p.publish_attempts || 0),
    lastPublishError: p.last_publish_error || null,
    publishStatusDetail: p.publish_status_detail || null,
    createdAt: p.created_at || undefined,
    updatedAt: p.updated_at || p.created_at || undefined,
  }));

  const adCampaigns: AdCampaign[] = (adsRes.data || []).map((a: any) => ({
    id: a.id,
    organizationId: a.organization_id,
    organizationName: orgNames.get(a.organization_id) || 'Workspace',
    platform: a.platform,
    campaignName: a.campaign_name,
    objective: a.objective,
    dailyBudgetMinor: Number(a.daily_budget_minor || 0),
    reportedSpendMinor: Number(a.reported_spend_minor || 0),
    currency: asCurrency(a.currency),
    trackedConversions: Number(a.tracked_conversions || 0),
    status: a.status,
  }));

  const workflows: WorkflowRule[] = (workflowsRes.data || []).map((w: any) => {
    const def = (w.definition && typeof w.definition === 'object' ? w.definition : {}) as Record<string, any>;
    const lifecycle = String(w.status || (w.is_active ? 'active' : 'paused'));
    const statusLabel: WorkflowRule['status'] =
      lifecycle === 'active'
        ? 'Active'
        : lifecycle === 'failed'
        ? 'Failed'
        : lifecycle === 'pending_approval'
        ? 'Pending Approval'
        : lifecycle === 'draft'
        ? 'Draft'
        : lifecycle === 'archived'
        ? 'Archived'
        : 'Paused';
    return {
      id: w.id,
      organizationId: w.organization_id,
      organizationName: orgNames.get(w.organization_id) || 'Workspace',
      name: w.name,
      description: w.description || '',
      category: w.category || 'lead_management',
      triggerEvent: w.trigger_event,
      actionSummary: String(def.actionSummary || w.trigger_event),
      definition: def,
      version: Number(w.version || 1),
      isActive: Boolean(w.is_active),
      executionCount: Number(w.execution_count || 0),
      lastRunLabel: w.last_run_at ? String(w.last_run_at).slice(0, 16).replace('T', ' ') : 'Not yet run',
      status: statusLabel,
      lifecycleStatus: lifecycle as any,
      sourceType: w.source_type || 'manual',
      activeVersionId: w.active_version_id || null,
      updatedAt: w.updated_at || w.created_at,
    };
  });

  const integrations: IntegrationConnection[] = (integrationsRes.data || []).map((i: any) => ({
    id: i.id,
    organizationId: i.organization_id,
    providerKey: i.provider_key,
    name: i.provider_key.replace(/_/g, ' ').replace(/\b\w/g, (c: string) => c.toUpperCase()),
    category: i.category,
    description: i.error_detail || `${i.provider_key} workspace connector`,
    status: i.status,
    accountLabel: i.account_label || undefined,
    lastSyncedAt: i.last_synced_at ? String(i.last_synced_at).slice(0, 16).replace('T', ' ') : undefined,
  }));

  const financeTransactions: FinanceTransaction[] = [
    ...(financeRes.data || []).map((f: any) => ({
      id: f.id,
      organizationId: f.organization_id,
      organizationName: orgNames.get(f.organization_id) || 'Workspace',
      payerOrSubject: f.payer_or_subject || `${f.channel} · ${f.reference}`,
      transactionType: f.transaction_type,
      ledgerBucket: 'saas_agency' as const,
      amountMinor: Number(f.amount_minor || 0),
      currency: asCurrency(f.currency),
      channel: f.channel,
      reference: f.reference,
      status: f.status,
      recordedAt: String(f.created_at || '').slice(0, 16).replace('T', ' '),
    })),
    ...(mediaLedgerRes.data || []).map((m: any) => {
      const txType =
        m.ledger_bucket === 'advertiser_wallet'
          ? 'advertiser_media_funding'
          : m.ledger_bucket === 'media_spend_cost'
          ? 'media_spend_cost'
          : m.ledger_bucket === 'publisher_payable'
          ? 'publisher_earnings'
          : 'platform_fee';
      return {
        id: m.id,
        organizationId: m.organization_id,
        organizationName: orgNames.get(m.organization_id) || 'Workspace',
        payerOrSubject: m.reference,
        transactionType: txType as FinanceTransaction['transactionType'],
        ledgerBucket: m.ledger_bucket === 'media_spend_cost' ? 'advertiser_wallet' : m.ledger_bucket,
        amountMinor: Number(m.amount_minor || 0),
        currency: asCurrency(m.currency),
        channel: 'Programmatic Ledger',
        reference: m.reference,
        status: m.status,
        recordedAt: String(m.created_at || '').slice(0, 16).replace('T', ' '),
      };
    }),
  ];

  const programsMap = new Map<string, any>((programsRes.data || []).map((p: any) => [String(p.id), p]));
  const students: StudentEnrollment[] = (studentsRes.data || []).map((s: any) => {
    const ct = contactById.get(s.contact_id);
    const prog = programsMap.get(s.program_id);
    return {
      id: s.id,
      organizationId: s.organization_id,
      studentName: ct ? `${ct.firstName} ${ct.lastName}`.trim() : 'Student',
      email: ct?.email || '',
      programTitle: prog?.title || 'Program',
      cohort: s.cohort,
      coachName: usersMap.get(s.coach_user_id)?.fullName || 'Coach',
      progressPercent: Number(s.progress_percent || 0),
      attendancePercent: Number(s.attendance_percent || 0),
      status: s.status,
      amountPaidMinor: Number(prog?.price_minor || 0),
    };
  });

  const programmaticCampaigns: ProgrammaticCampaign[] = (progCampsRes.data || []).map((p: any) => ({
    id: p.id,
    organizationId: p.organization_id,
    organizationName: orgNames.get(p.organization_id) || 'Workspace',
    name: p.name,
    objective: p.objective,
    supplyRoute: p.supply_route as SupplyRoute,
    biddingStrategy: p.bidding_strategy as BiddingStrategy,
    bidCpmMinor: Number(p.bid_cpm_minor || 0),
    budgetCeilingMinor: Number(p.budget_ceiling_minor || 0),
    dailyCapMinor: Number(p.daily_cap_minor || 0),
    spentMinor: Number(p.spent_minor || 0),
    currency: asCurrency(p.currency),
    targetCountries: Array.isArray(p.target_countries) ? p.target_countries : ['NG'],
    allowedFormats: (Array.isArray(p.allowed_formats) ? p.allowed_formats : ['display']) as AdFormatKey[],
    frequencyCapPerDay: Number(p.frequency_cap_per_day || 3),
    impressionsDelivered: 0,
    clicksRecorded: 0,
    trackedConversions: 0,
    brandSafetyTier: p.brand_safety_tier || 'strict',
    status: p.status,
    createdAt: p.created_at,
  }));

  const propCountsByPub = new Map<string, number>();
  for (const pr of propsRes.data || []) {
    propCountsByPub.set(pr.publisher_id, (propCountsByPub.get(pr.publisher_id) || 0) + 1);
  }
  const pubMap = new Map<string, any>((pubsRes.data || []).map((p: any): [string, any] => [p.id, p]));
  const propMap = new Map<string, any>((propsRes.data || []).map((pr: any): [string, any] => [pr.id, pr]));

  const publishers: PublisherOrganization[] = (pubsRes.data || []).map((p: any) => ({
    id: p.id,
    name: p.name,
    marketCountry: p.market_country || 'Nigeria',
    currency: asCurrency(p.currency),
    contactEmail: isPlatformAdmin ? p.contact_email : '',
    verificationStatus: p.verification_status,
    payoutStatus: p.payout_status,
    accruedEarningsMinor: isPlatformAdmin ? Number(p.accrued_earnings_minor || 0) : 0,
    propertiesCount: propCountsByPub.get(p.id) || 0,
    createdAt: p.created_at,
  }));

  const publisherProperties: PublisherProperty[] = (propsRes.data || []).map((pr: any) => ({
    id: pr.id,
    publisherId: pr.publisher_id,
    publisherName: pubMap.get(pr.publisher_id)?.name || 'Publisher',
    domainOrBundle: pr.domain_or_bundle,
    propertyType: pr.property_type,
    marketCountry: pr.market_country || 'Nigeria',
    verificationMethod: pr.verification_method,
    verificationStatus: pr.verification_status,
    adsTxtVerified: Boolean(pr.ads_txt_verified),
    supportedFormats: (Array.isArray(pr.supported_formats) ? pr.supported_formats : ['display']) as AdFormatKey[],
    eligibility: pr.eligibility,
  }));

  const publisherPlacements: PublisherPlacement[] = (placesRes.data || []).map((pl: any) => {
    const pr = propMap.get(pl.property_id);
    const pu = pubMap.get(pl.publisher_id);
    return {
      id: pl.id,
      propertyId: pl.property_id,
      propertyDomain: pr?.domain_or_bundle || '',
      publisherName: pu?.name || 'Publisher',
      placementCode: pl.placement_code,
      name: pl.name,
      format: pl.format as AdFormatKey,
      dimensions: pl.dimensions || '300x250',
      floorPriceMinor: Number(pl.floor_price_minor || 0),
      currency: asCurrency(pl.currency),
      status: pl.status,
    };
  });

  const supplyPartners: SupplyPartner[] = (supplyRes.data || []).map((s: any) => ({
    id: s.id,
    name: s.name,
    partnerType: s.partner_type,
    integrationType: s.integration_type,
    markets: Array.isArray(s.markets) ? s.markets : ['NG'],
    currency: asCurrency(s.currency),
    supportedFormats: (Array.isArray(s.supported_formats) ? s.supported_formats : ['display']) as AdFormatKey[],
    commercialTerms: isPlatformAdmin ? s.commercial_terms || '' : 'Configured on platform',
    healthStatus: s.health_status,
    timeoutMs: Number(s.timeout_ms || 120),
    qpsLimit: Number(s.qps_limit || 500),
  }));

  const importJobs: DataImportJob[] = (importsRes.data || []).map((j: any) => ({
    id: j.id,
    destinationOrgId: j.destination_organization_id,
    sourceType: j.source_type,
    sourceLabel: j.source_label,
    targetTable: j.target_table,
    behavior: j.import_behavior,
    status: j.status,
    totalRows: Number(j.total_rows || 0),
    insertedRows: Number(j.inserted_rows || 0),
    skippedDuplicates: Number(j.skipped_duplicates || 0),
    failedRows: Number(j.failed_rows || 0),
    createdAt: j.created_at,
  }));

  const aiExecutions: AiExecutionLog[] = (aiExecsRes.data || []).map((e: any) => ({
    id: e.id,
    conversationId: e.conversation_id || null,
    scope: e.scope || 'organization',
    organizationId: e.organization_id || null,
    userId: e.user_id || '',
    userName: usersMap.get(e.user_id)?.fullName || 'Workspace User',
    agentKey: e.agent_key,
    promptSummary: e.prompt_summary,
    responseText: e.result_summary || '',
    proposedAction: e.tool_name
      ? {
          toolName: e.tool_name,
          description: e.proposed_payload?.description || e.tool_name,
          requiresApproval: Boolean(e.approval_required),
          payload: e.proposed_payload || {},
        }
      : undefined,
    approvalStatus: e.approval_status,
    modelUsed: e.model_used || 'gpt-4o-mini',
    promptTokens: Number(e.prompt_tokens || 0),
    completionTokens: Number(e.completion_tokens || 0),
    totalTokens: Number(e.total_tokens ?? e.tokens_used ?? 0),
    estimatedCostUsd: Number(e.estimated_cost_usd || 0),
    errorMessage: e.error_message || null,
    createdAt: e.created_at,
  }));

  const agencyAssignments: AgencyAssignment[] = (asgRes.data || []).map((a: any) => ({
    id: a.id,
    agencyOrgId: a.agency_organization_id,
    clientOrgId: a.client_organization_id,
    staffUserId: a.staff_user_id,
    staffName: usersMap.get(a.staff_user_id)?.fullName || 'DSP Team',
    assignmentRole: a.assignment_role,
    relationshipType: 'managed',
    status: a.status,
  }));

  const teamMembers = (memsRes.data || []).map((m: any) => {
    const u = usersMap.get(m.user_id);
    const rk = (m.organization_roles?.role_key || 'client_viewer') as PlatformRoleKey;
    return {
      id: m.id,
      organizationId: m.organization_id,
      userId: m.user_id,
      roleKey: rk,
      roleLabel: m.organization_roles?.name || rk.replace(/_/g, ' '),
      permissions: ROLE_PERMISSIONS[rk] || ROLE_PERMISSIONS.client_viewer,
      status: m.membership_status,
      fullName: u?.fullName || 'Team Member',
      email: u?.email || '',
      avatarInitials: u?.avatarInitials || 'TM',
    };
  });

  const auditLogs: AuditLogEntry[] = (auditRes.data || []).map((a: any) => {
    return {
      id: a.id,
      organizationId: a.organization_id || null,
      actorName: usersMap.get(a.actor_user_id)?.fullName || 'System',
      action: a.action,
      entityType: a.entity_type,
      details: a.action,
      createdAt: a.created_at,
    };
  });

  const auditedAccessSession: AdminWorkspaceAccessLog | null = accessRes.data
    ? {
        id: accessRes.data.id,
        adminUserId: accessRes.data.admin_user_id,
        adminName: usersMap.get(accessRes.data.admin_user_id)?.fullName || user.fullName,
        targetOrganizationId: accessRes.data.target_organization_id,
        targetOrganizationName: orgNames.get(accessRes.data.target_organization_id) || 'Workspace',
        projectId: accessRes.data.project_id || null,
        accessMode: accessRes.data.access_mode,
        reason: accessRes.data.reason,
        startedAt: accessRes.data.started_at,
        expiresAt: accessRes.data.expires_at,
        revokedAt: accessRes.data.revoked_at,
      }
    : null;

  return {
    organizations: orgs,
    auditedAccessSession,
    contacts,
    opportunities,
    activities,
    tasksAndApprovals,
    campaigns,
    inboxThreads,
    contentPosts,
    adCampaigns,
    workflows,
    integrations,
    financeTransactions,
    students,
    programmaticCampaigns,
    publishers,
    publisherProperties,
    publisherPlacements,
    supplyPartners,
    importJobs,
    aiExecutions,
    agencyAssignments,
    teamMembers,
    auditLogs,
  };
}

export async function fetchAllPlatformAdminRowsDb(supabase: SupabaseClient) {
  const [
    orgsRes,
    usersMap,
    profilesRes,
    memsRes,
    teamRes,
    plans,
    subsRes,
    subEventsRes,
    invoicesRes,
    paymentsRes,
    usageRes,
    projectsRes,
    accessLogsRes,
    oppsRes,
    campaignsRes,
    adsRes,
    progRes,
    integrationsRes,
    aiExecRes,
    auditRes,
    settings,
  ] = await Promise.all([
    supabase.from('organizations').select('*').is('deleted_at', null).order('created_at', { ascending: false }),
    fetchUsersMap(supabase),
    supabase.from('user_profiles').select('id,full_name,email,avatar_initials,is_platform_super_admin,platform_role,status,created_at').order('created_at', { ascending: false }),
    supabase.from('organization_members').select('*, organization_roles(role_key, name)'),
    supabase.from('platform_team_members').select('*').order('granted_at', { ascending: false }),
    fetchSubscriptionPlansDb(supabase),
    supabase.from('organization_subscriptions').select('*').order('updated_at', { ascending: false }),
    supabase.from('subscription_events').select('id,organization_id,subscription_id,event_type,actor_user_id,previous_status,new_status,previous_plan_id,new_plan_id,payload,created_at').order('created_at', { ascending: false }).limit(60),
    supabase.from('invoices').select('id,organization_id,subscription_id,contract_id,invoice_number,billing_cycle,status,currency,subtotal_minor,tax_minor,discount_minor,total_minor,amount_paid_minor,issued_at,due_at,paid_at,description').not('subscription_id', 'is', null).is('contract_id', null).order('issued_at', { ascending: false }),
    supabase.from('payment_transactions').select('id,organization_id,subscription_id,invoice_id,provider,provider_reference,payment_method,currency,amount_minor,status,paid_at,created_at').order('created_at', { ascending: false }),
    supabase.from('organization_usage_counters').select('*'),
    supabase.from('dsp_projects').select('organization_id,status'),
    supabase.from('admin_workspace_access_logs').select('*').order('started_at', { ascending: false }).limit(100),
    supabase.from('opportunities').select('organization_id'),
    supabase.from('marketing_campaigns').select('organization_id'),
    supabase.from('ad_campaigns').select('organization_id'),
    supabase.from('programmatic_campaigns').select('organization_id'),
    supabase.from('integration_connections').select('organization_id,status'),
    supabase.from('ai_tool_executions').select('organization_id'),
    supabase.from('audit_logs').select('id,organization_id,actor_user_id,action,entity_type,created_at,event_category,severity').is('organization_id', null).order('created_at', { ascending: false }).limit(100),
    fetchPlatformSettingsDb(supabase),
  ]);

  const organizations = (orgsRes.data || []).map(mapOrgRow);
  const orgNames = new Map(organizations.map((o) => [o.id, o.name]));
  const plansById = new Map(plans.map((p) => [p.id, p]));

  const platformTeam: PlatformTeamMemberRecord[] = (teamRes.data || []).map((t: any) => {
    const u = usersMap.get(t.user_id);
    return {
      id: t.id,
      userId: t.user_id,
      fullName: u?.fullName || 'Platform User',
      email: u?.email || '',
      avatarInitials: u?.avatarInitials || 'PU',
      platformRole: t.platform_role,
      department: t.department || 'Platform Operations',
      isActive: Boolean(t.is_active),
      grantedBy: usersMap.get(t.granted_by)?.fullName || 'System',
      grantedAt: t.granted_at,
    };
  });

  const memberships: (OrgMembership & { organizationName: string })[] = (memsRes.data || []).map((m: any) => {
    const rk = (m.organization_roles?.role_key || 'client_viewer') as PlatformRoleKey;
    return {
      id: m.id,
      organizationId: m.organization_id,
      organizationName: orgNames.get(m.organization_id) || m.organization_id,
      userId: m.user_id,
      roleKey: rk,
      roleLabel: m.organization_roles?.name || rk.replace(/_/g, ' '),
      permissions: ROLE_PERMISSIONS[rk] || ROLE_PERMISSIONS.client_viewer,
      status: m.membership_status,
    };
  });

  const subscriptions = (subsRes.data || []).map((s: any) => mapSubscriptionRow(s, plansById));
  const subEvents: SubscriptionEventRecord[] = (subEventsRes.data || []).map((e: any) => ({
    id: e.id,
    organizationId: e.organization_id,
    subscriptionId: e.subscription_id,
    eventType: e.event_type,
    actorName: usersMap.get(e.actor_user_id)?.fullName || 'Billing Engine',
    previousStatus: e.previous_status || undefined,
    newStatus: e.new_status || undefined,
    planKey: e.payload?.plan_key || plansById.get(e.new_plan_id)?.planKey,
    details: e.payload?.details || e.event_type,
    createdAt: e.created_at,
  }));

  const invoices: InvoiceRecord[] = (invoicesRes.data || []).map((i: any) => ({
    id: i.id,
    organizationId: i.organization_id,
    organizationName: orgNames.get(i.organization_id) || 'Workspace',
    subscriptionId: i.subscription_id || undefined,
    invoiceNumber: i.invoice_number,
    billingCycle: i.billing_cycle || 'monthly',
    status: i.status,
    currency: asCurrency(i.currency),
    subtotalMinor: Number(i.subtotal_minor || 0),
    taxMinor: Number(i.tax_minor || 0),
    discountMinor: Number(i.discount_minor || 0),
    totalMinor: Number(i.total_minor || 0),
    amountPaidMinor: Number(i.amount_paid_minor || 0),
    issuedAt: i.issued_at,
    dueAt: i.due_at || i.issued_at,
    paidAt: i.paid_at || null,
    description: i.description || i.invoice_number,
  }));

  const paymentTransactions: PaymentTransactionRecord[] = (paymentsRes.data || []).map((p: any) => ({
    id: p.id,
    organizationId: p.organization_id,
    organizationName: orgNames.get(p.organization_id) || 'Workspace',
    subscriptionId: p.subscription_id || undefined,
    invoiceId: p.invoice_id || undefined,
    provider: p.provider || 'paystack',
    providerReference: p.provider_reference || p.id,
    paymentMethod: p.payment_method || 'Card',
    currency: asCurrency(p.currency),
    amountMinor: Number(p.amount_minor || 0),
    status: p.status,
    paidAt: p.paid_at || null,
    createdAt: p.created_at,
  }));

  const projects: DspProject[] = [];
  const projectCountsByOrg = new Map<string, number>();
  for (const row of projectsRes.data || []) {
    if (row.organization_id) {
      projectCountsByOrg.set(row.organization_id, (projectCountsByOrg.get(row.organization_id) || 0) + 1);
    }
  }

  const adminWorkspaceAccessLogs: AdminWorkspaceAccessLog[] = (accessLogsRes.data || []).map((l: any) => ({
    id: l.id,
    adminUserId: l.admin_user_id,
    adminName: usersMap.get(l.admin_user_id)?.fullName || 'Platform Admin',
    targetOrganizationId: l.target_organization_id,
    targetOrganizationName: orgNames.get(l.target_organization_id) || 'Workspace',
    projectId: l.project_id || null,
    accessMode: l.access_mode,
    reason: l.reason,
    startedAt: l.started_at,
    expiresAt: l.expires_at,
    revokedAt: l.revoked_at,
  }));

  const usageCounters: OrganizationUsageCounter[] = (usageRes.data || []).map((u: any) => ({
    organizationId: u.organization_id,
    periodStart: u.period_start,
    periodEnd: u.period_end,
    aiRequestsUsed: Number(u.ai_requests_used || 0),
    aiTokensUsed: Number(u.ai_tokens_used || 0),
    activeSeats: Number(u.active_seats || 0),
    connectedAdAccounts: Number(u.connected_ad_accounts || 0),
    connectedSocialAccounts: 0,
    activeGoals: 0,
    activeCampaigns: Number(u.active_campaigns || 0),
    activeWorkflows: Number(u.active_workflows || 0),
    crmContactsCount: Number(u.crm_contacts_count || 0),
    storageUsedMb: Number(u.storage_used_mb || 0),
    updatedAt: u.updated_at,
  }));

  const aiExecutions: AiExecutionLog[] = [];
  const integrations: (IntegrationConnection & { organizationName: string })[] = [];

  const auditLogs: AuditLogEntry[] = (auditRes.data || []).map((a: any) => {
    const det = a.details && typeof a.details === 'object' ? a.details : {};
    return {
      id: a.id,
      organizationId: a.organization_id || null,
      actorName: usersMap.get(a.actor_user_id)?.fullName || 'System',
      action: a.action,
      entityType: a.entity_type,
      details: a.action,
      createdAt: a.created_at,
    };
  });

  const users = (profilesRes.data || []).map((u: any) => {
    const teamMember = platformTeam.find((p) => p.userId === u.id) || null;
    const isActiveProfile = !u.status || String(u.status).trim().toLowerCase() === 'active';
    const isRevokedTeam = Boolean(teamMember && teamMember.isActive === false);
    const hasActiveAdminTeam = Boolean(
      teamMember &&
        teamMember.isActive === true &&
        (teamMember.platformRole === 'super_admin' || teamMember.platformRole === 'platform_admin')
    );
    return {
      id: u.id,
      fullName: u.full_name || u.email || 'User',
      email: u.email || '',
      avatarInitials: u.avatar_initials || 'U',
      isPlatformSuperAdmin: Boolean(
        isActiveProfile &&
          !isRevokedTeam &&
          (u.is_platform_super_admin === true ||
            u.platform_role === 'super_admin' ||
            u.platform_role === 'platform_admin' ||
            hasActiveAdminTeam)
      ),
      memberships: memberships.filter((m) => m.userId === u.id),
      platformMember: teamMember,
    };
  });

  return {
    organizations,
    users,
    memberships,
    platformTeam,
    plans,
    subscriptions,
    subEvents,
    invoices,
    paymentTransactions,
    usageCounters,
    projects,
    projectCountsByOrg,
    adminWorkspaceAccessLogs,
    oppsRaw: oppsRes.data || [],
    campaignsRaw: campaignsRes.data || [],
    adsRaw: adsRes.data || [],
    progRaw: progRes.data || [],
    integrations,
    aiExecutions,
    auditLogs,
    settings,
  };
}

export async function fetchAiConversationsDb(
  supabase: SupabaseClient,
  params: { scope: 'platform' | 'organization'; organizationId?: string | null; userId: string }
): Promise<AiConversation[]> {
  let query = supabase
    .from('ai_conversations')
    .select('*')
    .eq('scope', params.scope)
    .eq('user_id', params.userId)
    .order('updated_at', { ascending: false })
    .limit(25);

  if (params.scope === 'organization' && params.organizationId) {
    query = query.eq('organization_id', params.organizationId);
  }

  const { data, error } = await query;
  if (error) {
    if (isMissingTableError(error)) return [];
    throw error;
  }
  return (data || []).map((r: any) => ({
    id: r.id,
    scope: r.scope,
    organizationId: r.organization_id || null,
    userId: r.user_id,
    agentKey: r.agent_key,
    title: r.title,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));
}

export async function fetchAiMessagesDb(
  supabase: SupabaseClient,
  conversationId: string
): Promise<AiChatMessage[]> {
  const { data, error } = await supabase
    .from('ai_messages')
    .select('*')
    .eq('conversation_id', conversationId)
    .order('created_at', { ascending: true });

  if (error) {
    if (isMissingTableError(error)) return [];
    throw error;
  }
  return (data || []).map((r: any) => ({
    id: r.id,
    conversationId: r.conversation_id,
    scope: r.scope,
    organizationId: r.organization_id || null,
    userId: r.user_id || null,
    role: r.role,
    agentKey: r.agent_key,
    content: r.content,
    modelUsed: r.model_used || null,
    promptTokens: Number(r.prompt_tokens || 0),
    completionTokens: Number(r.completion_tokens || 0),
    totalTokens: Number(r.total_tokens || 0),
    estimatedCostUsd: Number(r.estimated_cost_usd || 0),
    toolCalls: Array.isArray(r.tool_calls) ? r.tool_calls : [],
    proposedAction: r.proposed_action || null,
    approvalStatus: r.approval_status || 'not_required',
    createdAt: r.created_at,
  }));
}

export async function fetchScheduledReportsDb(
  supabase: SupabaseClient,
  orgId: string
): Promise<{ reports: ScheduledReportConfig[]; migrationRequired?: boolean }> {
  let q = supabase.from('scheduled_report_configs').select('*').order('created_at', { ascending: false });
  if (orgId !== 'all' && isUuid(orgId)) {
    q = q.eq('organization_id', orgId);
  }
  const { data, error } = await q;
  if (error) {
    if (isMissingTableError(error)) return { reports: [], migrationRequired: true };
    throw error;
  }
  return {
    reports: (data || []).map((r: any) => ({
      id: r.id,
      organizationId: r.organization_id,
      reportType: r.report_type,
      cadence: r.cadence,
      recipientEmail: r.recipient_email,
      isActive: Boolean(r.is_active),
      lastSentAt: r.last_sent_at || null,
      createdAt: r.created_at,
    })),
  };
}

export async function resolveOrgRoleId(
  supabase: SupabaseClient,
  orgId: string,
  roleKey: string
): Promise<string | null> {
  const mappedKey = mapRoleKeyToTemplateKey(roleKey);
  const candidateKeys = mappedKey === roleKey ? [mappedKey] : [roleKey, mappedKey];

  for (const key of candidateKeys) {
    const { data: exact } = await supabase
      .from('organization_roles')
      .select('id')
      .eq('organization_id', orgId)
      .eq('role_key', key)
      .maybeSingle();
    if (exact?.id) return exact.id;
  }

  try {
    await supabase.rpc('seed_default_organization_roles', { target_org_id: orgId });
  } catch {
    // ignore if RPC missing in mock
  }

  for (const key of candidateKeys) {
    const { data: seeded } = await supabase
      .from('organization_roles')
      .select('id')
      .eq('organization_id', orgId)
      .eq('role_key', key)
      .maybeSingle();
    if (seeded?.id) return seeded.id;
  }

  const hierarchyLevel =
    mappedKey === 'org_owner'
      ? 100
      : mappedKey === 'org_admin'
      ? 90
      : mappedKey === 'org_manager'
      ? 70
      : 20;

  const { data: created } = await supabase
    .from('organization_roles')
    .insert({
      organization_id: orgId,
      name: mappedKey.replace(/_/g, ' '),
      role_key: mappedKey,
      is_system: true,
      scope: 'organization',
      hierarchy_level: hierarchyLevel,
    })
    .select('id')
    .maybeSingle();

  return created?.id || null;
}
