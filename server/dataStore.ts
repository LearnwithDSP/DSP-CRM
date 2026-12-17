import crypto from 'node:crypto';
import type {
  Organization,
  UserProfile,
  OrgMembership,
  AgencyAssignment,
  CrmContact,
  OpportunityRecord,
  CrmActivity,
  TaskOrApproval,
  MarketingCampaign,
  InboxThread,
  ContentPost,
  AdCampaign,
  WorkflowRule,
  IntegrationConnection,
  FinanceTransaction,
  StudentEnrollment,
  SubscriptionPlan,
  DataImportJob,
  AiExecutionLog,
  AuditLogEntry,
  PlatformRoleKey,
  ProgrammaticCampaign,
  PublisherOrganization,
  PublisherProperty,
  PublisherPlacement,
  SupplyPartner,
  PlatformAdminSettings,
  PlatformTeamMemberRecord,
  OrganizationSubscriptionRecord,
  SubscriptionEventRecord,
  InvoiceRecord,
  PaymentTransactionRecord,
  OrganizationUsageCounter,
  DspProject,
  AdminWorkspaceAccessLog,
} from '../src/types/dspSmart.ts';

export interface StoredUserRecord extends UserProfile {
  passwordHash: string; // scrypt "salt:hash"
}

export interface ServerDatabaseState {
  adminClaimed: boolean;
  users: StoredUserRecord[];
  platformTeamMembers: PlatformTeamMemberRecord[];
  platformSettings: PlatformAdminSettings;
  organizations: Organization[];
  memberships: OrgMembership[];
  agencyAssignments: AgencyAssignment[];
  contacts: CrmContact[];
  opportunities: OpportunityRecord[];
  activities: CrmActivity[];
  tasksAndApprovals: TaskOrApproval[];
  campaigns: MarketingCampaign[];
  inboxThreads: InboxThread[];
  contentPosts: ContentPost[];
  adCampaigns: AdCampaign[];
  workflows: WorkflowRule[];
  integrations: IntegrationConnection[];
  financeTransactions: FinanceTransaction[];
  students: StudentEnrollment[];
  subscriptionPlans: SubscriptionPlan[];
  subscriptions: OrganizationSubscriptionRecord[];
  subscriptionEvents: SubscriptionEventRecord[];
  invoices: InvoiceRecord[];
  paymentTransactions: PaymentTransactionRecord[];
  usageCounters: OrganizationUsageCounter[];
  dspProjects: DspProject[];
  adminWorkspaceAccessLogs: AdminWorkspaceAccessLog[];
  importJobs: DataImportJob[];
  aiExecutions: AiExecutionLog[];
  auditLogs: AuditLogEntry[];
  programmaticCampaigns: ProgrammaticCampaign[];
  publishers: PublisherOrganization[];
  publisherProperties: PublisherProperty[];
  publisherPlacements: PublisherPlacement[];
  supplyPartners: SupplyPartner[];
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, originalHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const original = Buffer.from(originalHex, 'hex');
  if (derived.length !== original.length) return false;
  return crypto.timingSafeEqual(derived, original);
}

export const ALL_MODULES = [
  'crm',
  'marketing',
  'content',
  'ads',
  'inbox',
  'programmatic',
  'publishers',
  'inventory',
  'supply',
  'ai',
  'automation',
  'students',
  'finance',
  'integrations',
  'imports',
  'reports',
];

export const CLIENT_MODULES = [
  'crm',
  'marketing',
  'content',
  'ads',
  'inbox',
  'programmatic',
  'ai',
  'automation',
  'finance',
  'integrations',
  'reports',
];

export const ROLE_PERMISSIONS: Record<PlatformRoleKey, string[]> = {
  super_admin: ['*'],
  platform_admin: ['*'],
  agency_owner: ['*'],
  agency_admin: ['*'],
  agency_account_manager: ['crm.read', 'crm.write', 'marketing.read', 'marketing.write', 'content.read', 'content.write', 'ads.read', 'ads.write', 'inbox.read', 'inbox.write', 'ai.use', 'automation.read', 'automation.write', 'reports.read', 'team.read', 'approvals.review'],
  agency_marketing_manager: ['crm.read', 'marketing.read', 'marketing.write', 'content.read', 'content.write', 'ads.read', 'ads.write', 'ai.use', 'automation.read', 'reports.read'],
  agency_salesperson: ['crm.read', 'crm.write', 'inbox.read', 'inbox.write', 'ai.use', 'students.read'],
  agency_content_manager: ['content.read', 'content.write', 'ai.use', 'marketing.read'],
  agency_finance_officer: ['finance.read', 'finance.write', 'billing.read', 'reports.read'],
  client_owner: ['crm.read', 'crm.write', 'marketing.read', 'marketing.write', 'content.read', 'content.write', 'ads.read', 'ads.write', 'inbox.read', 'inbox.write', 'ai.use', 'automation.read', 'automation.write', 'automation.approve', 'integrations.read', 'integrations.write', 'finance.read', 'team.read', 'team.manage', 'approvals.review', 'org.manage', 'reports.read', 'billing.read', 'okr.read', 'okr.review', 'deliverables.read', 'deliverables.review', 'staff.read', 'staff.manage', 'appraisal.manage', 'salary.approve'],
  client_admin: ['crm.read', 'crm.write', 'marketing.read', 'marketing.write', 'content.read', 'content.write', 'ads.read', 'ads.write', 'inbox.read', 'inbox.write', 'ai.use', 'automation.read', 'automation.write', 'automation.approve', 'integrations.read', 'integrations.write', 'team.read', 'team.manage', 'approvals.review', 'org.manage', 'reports.read', 'okr.read', 'okr.review', 'deliverables.read', 'deliverables.review', 'staff.read', 'staff.manage', 'appraisal.manage'],
  client_manager: ['reports.read', 'okr.read', 'okr.review', 'deliverables.read', 'deliverables.review', 'staff.read', 'approvals.review', 'ai.use', 'automation.read', 'crm.read', 'content.read', 'marketing.read'],
  client_staff: ['okr.self', 'deliverables.self', 'reports.self'],
  client_marketing_manager: ['marketing.read', 'marketing.write', 'content.read', 'content.write', 'ads.read', 'ads.write', 'ai.use', 'automation.read', 'automation.write', 'reports.read', 'okr.self', 'deliverables.self', 'reports.self'],
  client_sales_manager: ['crm.read', 'crm.write', 'inbox.read', 'inbox.write', 'ai.use', 'automation.read', 'automation.write', 'reports.read', 'okr.read', 'okr.review', 'deliverables.read', 'deliverables.review', 'okr.self', 'deliverables.self', 'reports.self'],
  client_salesperson: ['crm.read', 'crm.write', 'inbox.read', 'inbox.write', 'ai.use', 'okr.self', 'deliverables.self', 'reports.self'],
  client_content_manager: ['content.read', 'content.write', 'ai.use', 'okr.self', 'deliverables.self', 'reports.self'],
  client_finance_officer: ['finance.read', 'finance.write', 'billing.read', 'reports.read', 'okr.self', 'deliverables.self', 'reports.self'],
  client_viewer: ['crm.read', 'reports.read', 'content.read', 'marketing.read', 'automation.read'],
  publisher_owner: ['publisher.read', 'publisher.write', 'inventory.write', 'finance.read', 'reports.read'],
  publisher_manager: ['publisher.read', 'publisher.write', 'inventory.write', 'reports.read'],
};

const TEMPLATE_ROLE_FALLBACKS: Record<string, PlatformRoleKey> = {
  org_owner: 'client_owner',
  org_admin: 'client_admin',
  org_manager: 'client_manager',
  org_staff: 'client_staff',
  marketing_manager: 'client_marketing_manager',
  campaign_manager: 'agency_account_manager',
  analyst: 'client_viewer',
  viewer: 'client_viewer',
};

const INTEGRATION_MANAGER_PERMISSIONS = [
  'crm.read',
  'marketing.read',
  'content.read',
  'ads.read',
  'inbox.read',
  'integrations.read',
  'integrations.write',
  'reports.read',
];

export function resolveRolePermissions(roleKey?: string | null): string[] {
  if (!roleKey) return [...ROLE_PERMISSIONS.client_viewer];
  if (roleKey in ROLE_PERMISSIONS) {
    return [...ROLE_PERMISSIONS[roleKey as PlatformRoleKey]];
  }
  const mappedKey = TEMPLATE_ROLE_FALLBACKS[roleKey];
  if (mappedKey) {
    return [...ROLE_PERMISSIONS[mappedKey]];
  }
  if (roleKey === 'integrations_manager' || roleKey === 'integration_manager') {
    return [...INTEGRATION_MANAGER_PERMISSIONS];
  }
  return [...ROLE_PERMISSIONS.client_viewer];
}

export const DEFAULT_PLATFORM_SETTINGS: PlatformAdminSettings = {
  defaultTrialDays: 7,
  defaultTrialPlanKey: 'growth',
  trialEndingSoonThresholdDays: 3,
  defaultGracePeriodDays: 3,
  defaultExpirationBehavior: 'read_only',
  warningThresholds: [50, 80, 100],
  trialDefaultLimits: {
    aiRequests: 150,
    aiTokens: 250000,
    seats: 2,
    workflows: 3,
    crmContacts: 500,
    adAccounts: 2,
    socialAccounts: 2,
    goals: 3,
    campaigns: 5,
    storageMb: 500,
  },
  trialDefaultModules: [
    'crm','marketing','content','ads','inbox','programmatic','ai','automation',
    'finance','integrations','reports','students','contracts','imports','team',
    'billing','clients','engagement','intelligence','publishers','inventory','supply',
  ],
  trialAbuseControls: {
    oneTrialPerOrg: true,
    blockDuplicateEmailDomains: true,
    requireVerifiedEmail: true,
    maxTrialsPerDomain: 2,
  },
  liveAdSpendNotice:
    'Live advertising delivery requires external ad account authorization and separately funded media spend.',
  updatedAt: new Date().toISOString(),
  updatedBy: 'Platform Configuration',
};

export function normalizeEnvValue(raw?: string | null): string {
  let value = (raw || '').trim();
  if (
    value.length >= 2 &&
    ((value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'")))
  ) {
    value = value.slice(1, -1).trim();
  }
  return value;
}

const PLACEHOLDER_URL_PATTERNS = [
  'your-project-id',
  'your-project-ref',
  'your-dsp-smart-project',
  'example.supabase.co',
  'placeholder',
];

export function isValidSupabaseUrl(rawUrl?: string | null): boolean {
  const url = normalizeEnvValue(rawUrl);
  if (!url) return false;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' || !parsed.hostname) return false;
  } catch {
    return false;
  }
  const lower = url.toLowerCase();
  return !PLACEHOLDER_URL_PATTERNS.some((p) => lower.includes(p));
}

export function isValidSupabaseKey(rawKey?: string | null): boolean {
  const key = normalizeEnvValue(rawKey);
  if (!key || key.length < 20) return false;
  const lower = key.toLowerCase();
  if (
    lower.startsWith('your-') ||
    lower.startsWith('your_') ||
    key.startsWith('MY_') ||
    key.startsWith('<') ||
    key.endsWith('>') ||
    lower === 'changeme' ||
    lower.includes('your-anon-key') ||
    lower.includes('your-publishable-key') ||
    lower.includes('your-service-role') ||
    lower.includes('placeholder')
  ) {
    return false;
  }
  return true;
}

export function resolveSupabaseServerConfig(env: Record<string, string | undefined> = process.env) {
  const urlCandidates = [env.SUPABASE_URL, env.VITE_SUPABASE_URL].map(normalizeEnvValue);
  const url = urlCandidates.find((candidate) => isValidSupabaseUrl(candidate)) || '';

  const serviceCandidates = [env.SUPABASE_SERVICE_ROLE_KEY, env.SUPABASE_SECRET_KEY].map(
    normalizeEnvValue
  );
  const serviceRoleKey = serviceCandidates.find((candidate) => isValidSupabaseKey(candidate)) || '';

  const anonCandidates = [
    env.SUPABASE_ANON_KEY,
    env.SUPABASE_PUBLISHABLE_KEY,
    env.VITE_SUPABASE_ANON_KEY,
    env.VITE_SUPABASE_PUBLISHABLE_KEY,
  ].map(normalizeEnvValue);
  const anonKey = anonCandidates.find((candidate) => isValidSupabaseKey(candidate)) || '';

  const isConfigured = Boolean(url && (serviceRoleKey || anonKey));

  return {
    url,
    serviceRoleKey,
    anonKey,
    isConfigured,
  };
}

const createEmptyState = (): ServerDatabaseState => {
  const hasSupabase = resolveSupabaseServerConfig(process.env).isConfigured;

  return {
    adminClaimed: hasSupabase || Boolean(normalizeEnvValue(process.env.ADMIN_PASSCODE)),
    platformSettings: { ...DEFAULT_PLATFORM_SETTINGS },
    platformTeamMembers: [],
    users: [],
    organizations: [],
    memberships: [],
    agencyAssignments: [],
    contacts: [],
    opportunities: [],
    activities: [],
    tasksAndApprovals: [],
    campaigns: [],
    inboxThreads: [],
    contentPosts: [],
    adCampaigns: [],
    workflows: [],
    integrations: [],
    financeTransactions: [],
    students: [],
    subscriptionPlans: [],
    subscriptions: [],
    subscriptionEvents: [],
    invoices: [],
    paymentTransactions: [],
    usageCounters: [],
    dspProjects: [],
    adminWorkspaceAccessLogs: [],
    importJobs: [],
    aiExecutions: [],
    auditLogs: [],
    programmaticCampaigns: [],
    publishers: [],
    publisherProperties: [],
    publisherPlacements: [],
    supplyPartners: [],
  };
};

// Empty fallback container only; live records are always read from & persisted to Supabase PostgreSQL.
export const dbStore: ServerDatabaseState = createEmptyState();

export function logAudit(
  organizationId: string | null,
  actorName: string,
  action: string,
  entityType: string,
  details: string,
  entityId?: string
) {
  dbStore.auditLogs.unshift({
    id: `aud-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    organizationId,
    actorName,
    action,
    entityType,
    entityId,
    details,
    createdAt: new Date().toISOString(),
  });
  if (dbStore.auditLogs.length > 200) {
    dbStore.auditLogs.length = 200;
  }
}

export function getAccessibleOrganizationsForUser(user: UserProfile): Organization[] {
  if (user.isPlatformSuperAdmin) {
    return dbStore.organizations.filter((org) =>
      org.ownerUserId === user.id && (org.organizationType === 'internal' || org.isAdditionalWorkspace === true) &&
      dbStore.memberships.some((m) => m.userId === user.id && m.organizationId === org.id && m.status === 'active')
    );
  }
  const memberOrgIds = new Set(
    dbStore.memberships
      .filter((m) => m.userId === user.id && m.status === 'active')
      .map((m) => m.organizationId)
  );
  const assignedClientIds = new Set(
    dbStore.agencyAssignments
      .filter((a) => a.staffUserId === user.id && a.status === 'active')
      .map((a) => a.clientOrgId)
  );
  return dbStore.organizations.filter(
    (org) => memberOrgIds.has(org.id) || assignedClientIds.has(org.id)
  );
}

export function hasActiveAuditedWorkspaceAccess(userId: string, orgId: string): boolean {
  const now = Date.now();
  return dbStore.adminWorkspaceAccessLogs.some(
    (log) =>
      log.adminUserId === userId &&
      log.targetOrganizationId === orgId &&
      !log.revokedAt &&
      Date.parse(log.expiresAt) > now
  );
}

export function canUserAccessOrganization(user: UserProfile, orgId: string): boolean {
  if (user.isPlatformSuperAdmin) {
    const org = dbStore.organizations.find((item) => item.id === orgId);
    return Boolean(org && org.ownerUserId === user.id && (org.organizationType === 'internal' || org.isAdditionalWorkspace === true) &&
      dbStore.memberships.some((m) => m.userId === user.id && m.organizationId === orgId && m.status === 'active'));
  }
  const isMember = dbStore.memberships.some(
    (m) => m.userId === user.id && m.organizationId === orgId && m.status === 'active'
  );
  if (isMember) return true;
  return dbStore.agencyAssignments.some(
    (a) => a.staffUserId === user.id && a.clientOrgId === orgId && a.status === 'active'
  );
}

export function getUserPermissionsForOrganization(user: UserProfile, orgId: string): string[] {
  const membership = dbStore.memberships.find(
    (m) => m.userId === user.id && m.organizationId === orgId && m.status === 'active'
  );
  if (membership) return membership.permissions;
  if (user.isPlatformSuperAdmin) return [];
  const assigned = dbStore.agencyAssignments.find(
    (a) => a.staffUserId === user.id && a.clientOrgId === orgId && a.status === 'active'
  );
  if (assigned) return ROLE_PERMISSIONS.agency_account_manager;
  return [];
}
