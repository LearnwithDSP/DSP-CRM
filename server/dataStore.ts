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

const ALL_MODULES = [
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

const CLIENT_MODULES = [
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
  agency_account_manager: ['crm.read', 'crm.write', 'marketing.read', 'marketing.write', 'content.read', 'content.write', 'ads.read', 'ads.write', 'inbox.read', 'inbox.write', 'ai.use', 'reports.read', 'team.read', 'approvals.review'],
  agency_marketing_manager: ['crm.read', 'marketing.read', 'marketing.write', 'content.read', 'content.write', 'ads.read', 'ads.write', 'ai.use', 'reports.read'],
  agency_salesperson: ['crm.read', 'crm.write', 'inbox.read', 'inbox.write', 'ai.use', 'students.read'],
  agency_content_manager: ['content.read', 'content.write', 'ai.use', 'marketing.read'],
  agency_finance_officer: ['finance.read', 'finance.write', 'billing.read', 'reports.read'],
  client_owner: ['crm.read', 'crm.write', 'marketing.read', 'marketing.write', 'content.read', 'content.write', 'ads.read', 'ads.write', 'inbox.read', 'inbox.write', 'ai.use', 'automation.read', 'finance.read', 'team.read', 'team.manage', 'approvals.review', 'org.manage', 'reports.read', 'billing.read'],
  client_admin: ['crm.read', 'crm.write', 'marketing.read', 'marketing.write', 'content.read', 'content.write', 'ads.read', 'ads.write', 'inbox.read', 'inbox.write', 'ai.use', 'team.read', 'team.manage', 'approvals.review', 'reports.read'],
  client_marketing_manager: ['marketing.read', 'marketing.write', 'content.read', 'content.write', 'ads.read', 'ads.write', 'ai.use', 'reports.read'],
  client_sales_manager: ['crm.read', 'crm.write', 'inbox.read', 'inbox.write', 'ai.use', 'reports.read'],
  client_salesperson: ['crm.read', 'crm.write', 'inbox.read', 'inbox.write', 'ai.use'],
  client_content_manager: ['content.read', 'content.write', 'ai.use'],
  client_finance_officer: ['finance.read', 'finance.write', 'billing.read', 'reports.read'],
  client_viewer: ['crm.read', 'reports.read', 'content.read', 'marketing.read'],
  publisher_owner: ['publisher.read', 'publisher.write', 'inventory.write', 'finance.read', 'reports.read'],
  publisher_manager: ['publisher.read', 'publisher.write', 'inventory.write', 'reports.read'],
};

const createInitialState = (): ServerDatabaseState => {
  const adminEnv = process.env.ADMIN_PASSCODE?.trim();
  const initialOwnerPasswordHash = adminEnv ? hashPassword(adminEnv) : '';

  return {
    adminClaimed: Boolean(adminEnv),
    platformSettings: {
      defaultTrialDays: 14,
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
        campaigns: 5,
        storageMb: 500,
      },
      trialDefaultModules: [
        'crm',
        'marketing',
        'content',
        'ads',
        'inbox',
        'ai',
        'automation',
        'integrations',
        'reports',
      ],
      trialAbuseControls: {
        oneTrialPerOrg: true,
        blockDuplicateEmailDomains: true,
        requireVerifiedEmail: true,
        maxTrialsPerDomain: 2,
      },
      liveAdSpendNotice:
        'Live advertising delivery requires external ad account authorization and separately funded media spend.',
      updatedAt: '2026-12-10T08:00:00Z',
      updatedBy: 'Patrick Ezeji',
    },
    platformTeamMembers: [
      {
        id: 'ptm-1',
        userId: 'usr-patrick',
        fullName: 'Patrick Ezeji',
        email: 'patrick@dspacademy.org',
        avatarInitials: 'PE',
        platformRole: 'super_admin',
        department: 'Executive & Platform Engineering',
        isActive: true,
        grantedBy: 'System Bootstrap',
        grantedAt: '2026-01-10T09:00:00Z',
      },
      {
        id: 'ptm-2',
        userId: 'usr-tomi',
        fullName: 'Tomi Okafor',
        email: 'tomi@dspacademy.org',
        avatarInitials: 'TO',
        platformRole: 'dsp_account_lead',
        department: 'DSP Academy Client Delivery',
        isActive: true,
        grantedBy: 'Patrick Ezeji',
        grantedAt: '2026-02-01T10:00:00Z',
      },
      {
        id: 'ptm-3',
        userId: 'usr-amaka',
        fullName: 'Amaka Nwosu',
        email: 'amaka@dspacademy.org',
        avatarInitials: 'AN',
        platformRole: 'dsp_operations',
        department: 'Creative & Growth Operations',
        isActive: true,
        grantedBy: 'Patrick Ezeji',
        grantedAt: '2026-02-01T10:00:00Z',
      },
    ],
    users: [
      {
        id: 'usr-patrick',
        fullName: 'Patrick Ezeji',
        email: 'patrick@dspacademy.org',
        avatarInitials: 'PE',
        isPlatformSuperAdmin: true,
        passwordHash: initialOwnerPasswordHash,
      },
      {
        id: 'usr-tomi',
        fullName: 'Tomi Okafor',
        email: 'tomi@dspacademy.org',
        avatarInitials: 'TO',
        isPlatformSuperAdmin: false,
        passwordHash: initialOwnerPasswordHash,
      },
      {
        id: 'usr-amaka',
        fullName: 'Amaka Nwosu',
        email: 'amaka@dspacademy.org',
        avatarInitials: 'AN',
        isPlatformSuperAdmin: false,
        passwordHash: initialOwnerPasswordHash,
      },
      {
        id: 'usr-northstar-client',
        fullName: 'Chidi Obi (Northstar Owner)',
        email: 'chidi@northstarrealty.ng',
        avatarInitials: 'CO',
        isPlatformSuperAdmin: false,
        passwordHash: initialOwnerPasswordHash,
      },
      {
        id: 'usr-apex-owner',
        fullName: 'Seyi Balogun (Apex Owner)',
        email: 'seyi@apexconsult.ng',
        avatarInitials: 'SB',
        isPlatformSuperAdmin: false,
        passwordHash: initialOwnerPasswordHash,
      },
    ],
    organizations: [
      {
        id: 'org-dsp',
        name: 'DSP Academy',
        slug: 'dsp-academy',
        organizationType: 'internal',
        commercialModel: 'internal',
        status: 'active',
        industry: 'EdTech & Executive Coaching',
        timezone: 'Africa/Lagos',
        currency: 'NGN',
        monthlyValueMinor: 0,
        healthNote: 'Internal agency & academy flagship',
        healthState: 'Active',
        entitledModules: ALL_MODULES,
        autonomyMode: 'draft_and_approve',
        createdAt: '2026-01-10T09:00:00Z',
      },
      {
        id: 'org-northstar',
        name: 'Northstar Realty',
        slug: 'northstar-realty',
        organizationType: 'client',
        commercialModel: 'agency_managed',
        status: 'active',
        industry: 'Real Estate',
        timezone: 'Africa/Lagos',
        currency: 'NGN',
        monthlyValueMinor: 85000000, // ₦850,000
        healthNote: 'Campaigns on track',
        healthState: 'Active',
        entitledModules: CLIENT_MODULES,
        autonomyMode: 'draft_and_approve',
        createdAt: '2026-03-14T10:00:00Z',
      },
      {
        id: 'org-kora',
        name: 'Kora Wellness',
        slug: 'kora-wellness',
        organizationType: 'client',
        commercialModel: 'hybrid',
        status: 'active',
        industry: 'Health & Wellness',
        timezone: 'Africa/Lagos',
        currency: 'NGN',
        monthlyValueMinor: 42000000, // ₦420,000
        healthNote: 'Approval needed',
        healthState: 'Review',
        entitledModules: CLIENT_MODULES,
        autonomyMode: 'suggest_only',
        createdAt: '2026-05-02T11:30:00Z',
      },
      {
        id: 'org-apex',
        name: 'Apex Consult',
        slug: 'apex-consult',
        organizationType: 'client',
        commercialModel: 'self_service',
        status: 'trial',
        industry: 'Professional Services',
        timezone: 'Africa/Lagos',
        currency: 'NGN',
        monthlyValueMinor: 0,
        healthNote: 'Trial onboarding',
        healthState: 'Trial',
        entitledModules: ['crm', 'ai', 'marketing', 'reports'],
        autonomyMode: 'draft_and_approve',
        createdAt: '2026-12-01T08:00:00Z',
      },
      {
        id: 'org-shurefire',
        name: 'Shurefire Global',
        slug: 'shurefire-global',
        organizationType: 'client',
        commercialModel: 'agency_managed',
        status: 'active',
        industry: 'Marketplace',
        timezone: 'Africa/Lagos',
        currency: 'NGN',
        monthlyValueMinor: 65000000, // ₦650,000
        healthNote: 'Strong lead growth',
        healthState: 'Active',
        entitledModules: CLIENT_MODULES,
        autonomyMode: 'draft_and_approve',
        createdAt: '2026-06-19T14:00:00Z',
      },
      {
        id: 'org-vision',
        name: 'Vision Planet',
        slug: 'vision-planet',
        organizationType: 'client',
        commercialModel: 'hybrid',
        status: 'active',
        industry: 'Healthcare',
        timezone: 'Africa/Lagos',
        currency: 'NGN',
        monthlyValueMinor: 50000000, // ₦500,000
        healthNote: 'Integration expired',
        healthState: 'Attention',
        entitledModules: CLIENT_MODULES,
        autonomyMode: 'suggest_only',
        createdAt: '2026-08-22T12:00:00Z',
      },
    ],
    memberships: [
      { id: 'mem-1', organizationId: 'org-dsp', userId: 'usr-patrick', roleKey: 'super_admin', roleLabel: 'Platform Owner', permissions: ['*'], status: 'active' },
      { id: 'mem-2', organizationId: 'org-dsp', userId: 'usr-tomi', roleKey: 'agency_account_manager', roleLabel: 'Account Manager', permissions: ROLE_PERMISSIONS.agency_account_manager, status: 'active' },
      { id: 'mem-3', organizationId: 'org-dsp', userId: 'usr-amaka', roleKey: 'agency_content_manager', roleLabel: 'Content Strategist', permissions: ROLE_PERMISSIONS.agency_content_manager, status: 'active' },
      { id: 'mem-4', organizationId: 'org-northstar', userId: 'usr-northstar-client', roleKey: 'client_owner', roleLabel: 'Client Owner', permissions: ROLE_PERMISSIONS.client_owner, status: 'active' },
      { id: 'mem-5', organizationId: 'org-apex', userId: 'usr-apex-owner', roleKey: 'client_owner', roleLabel: 'Client Owner', permissions: ROLE_PERMISSIONS.client_owner, status: 'active' },
    ],
    agencyAssignments: [
      { id: 'asg-1', agencyOrgId: 'org-dsp', clientOrgId: 'org-northstar', staffUserId: 'usr-tomi', staffName: 'Tomi Okafor', assignmentRole: 'Account Manager', relationshipType: 'managed', status: 'active' },
      { id: 'asg-2', agencyOrgId: 'org-dsp', clientOrgId: 'org-kora', staffUserId: 'usr-amaka', staffName: 'Amaka Nwosu', assignmentRole: 'Content Strategist', relationshipType: 'hybrid', status: 'active' },
      { id: 'asg-3', agencyOrgId: 'org-dsp', clientOrgId: 'org-shurefire', staffUserId: 'usr-tomi', staffName: 'Tomi Okafor', assignmentRole: 'Account Manager', relationshipType: 'managed', status: 'active' },
      { id: 'asg-4', agencyOrgId: 'org-dsp', clientOrgId: 'org-vision', staffUserId: 'usr-amaka', staffName: 'Amaka Nwosu', assignmentRole: 'Growth Lead', relationshipType: 'hybrid', status: 'active' },
    ],
    contacts: [
      { id: 'ct-dsp-1', organizationId: 'org-dsp', firstName: 'Adaobi', lastName: 'S.', email: 'adaobi@example.com', phone: '+234 803 291 4482', company: 'Adaobi Logistics', position: 'Principal Consultant', country: 'Nigeria', city: 'Lagos', leadSource: 'Website', tags: ['AI-Cohort', 'High-Fit'], assignedOwnerName: 'Tomi Okafor', consentStatus: 'opted_in', notes: 'Looking to automate client onboarding.', createdAt: '2026-12-07T09:15:00Z' },
      { id: 'ct-dsp-2', organizationId: 'org-dsp', firstName: 'Emeka', lastName: 'Okafor', email: 'emeka@example.com', phone: '+234 802 884 1904', company: 'Okafor Media', position: 'Founder', country: 'Nigeria', city: 'Enugu', leadSource: 'Facebook', tags: ['Enrolled'], assignedOwnerName: 'Patrick Ezeji', consentStatus: 'opted_in', notes: 'Paid full tuition for Q4 cohort.', createdAt: '2026-12-03T10:00:00Z' },
      { id: 'ct-ns-1', organizationId: 'org-northstar', firstName: 'Maya', lastName: 'Homes Group', email: 'acquisitions@mayahomes.ng', phone: '+234 809 441 2210', company: 'Maya Homes', position: 'Acquisitions Lead', country: 'Nigeria', city: 'Abuja', leadSource: 'Website', tags: ['3BR-Lekki'], assignedOwnerName: 'Patrick Ezeji', consentStatus: 'opted_in', notes: 'Interested in Ikoyi & Lekki Phase 1 listings.', createdAt: '2026-12-10T08:15:00Z' },
      { id: 'ct-ns-2', organizationId: 'org-northstar', firstName: 'Bright', lastName: 'Properties', email: 'bright@properties.ng', phone: '+234 812 119 4500', company: 'Bright Properties', position: 'Managing Partner', country: 'Nigeria', city: 'Lagos', leadSource: 'Referral', tags: ['Investor'], assignedOwnerName: 'Tomi Okafor', consentStatus: 'opted_in', notes: 'Corporate bulk unit enquiry.', createdAt: '2026-12-09T14:20:00Z' },
      { id: 'ct-kr-1', organizationId: 'org-kora', firstName: 'Tunde', lastName: 'Adebayo', email: 'tunde.a@gmail.com', phone: '+234 815 990 1122', company: 'Self', position: 'Executive', country: 'Nigeria', city: 'Lagos', leadSource: 'WhatsApp', tags: ['Nutrition-Plan'], assignedOwnerName: 'Amaka Nwosu', consentStatus: 'opted_in', notes: 'Requested 12-week corporate wellness package.', createdAt: '2026-12-08T11:00:00Z' },
    ],
    opportunities: [
      { id: 'opp-dsp-1', organizationId: 'org-dsp', contactId: 'ct-dsp-1', contactName: 'Adaobi S.', contactEmail: 'adaobi@example.com', contactPhone: '+234 803 291 4482', title: 'AI & Automation Coaching Cohort', interestedProduct: 'AI & Automation Coaching', leadSource: 'Website', qualificationStatus: 'qualified', leadScore: 88, assignedOwnerName: 'Tomi Okafor', stageName: 'Qualified', nextFollowUp: '2026-12-11', nextAction: 'Send curriculum & payment link', estimatedValueMinor: 35000000, currency: 'NGN', notes: 'High urgency for December cohort.', createdAt: '2026-12-07T09:15:00Z' },
      { id: 'opp-dsp-2', organizationId: 'org-dsp', contactId: 'ct-dsp-2', contactName: 'Emeka Okafor', contactEmail: 'emeka@example.com', contactPhone: '+234 802 884 1904', title: 'Digital Marketing Mastery', interestedProduct: 'Digital Marketing', leadSource: 'Facebook', qualificationStatus: 'qualified', leadScore: 95, assignedOwnerName: 'Patrick Ezeji', stageName: 'Won', nextFollowUp: '2026-12-12', nextAction: 'Cohort onboarding call', estimatedValueMinor: 25000000, currency: 'NGN', createdAt: '2026-12-03T10:00:00Z' },
      { id: 'opp-ns-1', organizationId: 'org-northstar', contactId: 'ct-ns-1', contactName: 'Maya Homes', contactEmail: 'acquisitions@mayahomes.ng', contactPhone: '+234 809 441 2210', title: '3-Bedroom Apartment Purchase', interestedProduct: 'Lekki Phase 1 Luxury Unit', leadSource: 'Website', qualificationStatus: 'pending', leadScore: 76, assignedOwnerName: 'Patrick Ezeji', stageName: 'New Lead', nextFollowUp: '2026-12-10', nextAction: 'Send floorplan & schedule viewing', estimatedValueMinor: 85000000, currency: 'NGN', createdAt: '2026-12-10T08:15:00Z' },
      { id: 'opp-ns-2', organizationId: 'org-northstar', contactId: 'ct-ns-2', contactName: 'Bright Properties', contactEmail: 'bright@properties.ng', contactPhone: '+234 812 119 4500', title: 'Commercial Plot Acquisition', interestedProduct: 'Victoria Island Commercial Lot', leadSource: 'Referral', qualificationStatus: 'qualified', leadScore: 91, assignedOwnerName: 'Tomi Okafor', stageName: 'Proposal Sent', nextFollowUp: '2026-12-11', nextAction: 'Review legal terms with partner', estimatedValueMinor: 120000000, currency: 'NGN', createdAt: '2026-12-09T14:20:00Z' },
      { id: 'opp-kr-1', organizationId: 'org-kora', contactId: 'ct-kr-1', contactName: 'Tunde Adebayo', contactEmail: 'tunde.a@gmail.com', contactPhone: '+234 815 990 1122', title: 'Executive Wellness Package', interestedProduct: '12-Week Metabolic Program', leadSource: 'WhatsApp', qualificationStatus: 'qualified', leadScore: 82, assignedOwnerName: 'Amaka Nwosu', stageName: 'Contacted', nextFollowUp: '2026-12-11', nextAction: 'Confirm clinic assessment date', estimatedValueMinor: 42000000, currency: 'NGN', createdAt: '2026-12-08T11:00:00Z' },
    ],
    activities: [
      { id: 'act-1', organizationId: 'org-dsp', contactId: 'ct-dsp-1', opportunityId: 'opp-dsp-1', actorName: 'Tomi Okafor', activityType: 'call', title: 'Discovery call completed', details: 'Confirmed automation goals and budget readiness.', createdAt: '2026-12-10T16:15:00Z' },
      { id: 'act-2', organizationId: 'org-northstar', contactId: 'ct-ns-2', opportunityId: 'opp-ns-2', actorName: 'Tomi Okafor', activityType: 'email', title: 'Proposal PDF delivered', details: 'Sent commercial terms and payment milestones.', createdAt: '2026-12-10T14:00:00Z' },
    ],
    tasksAndApprovals: [
      { id: 'ta-1', organizationId: 'org-northstar', organizationName: 'Northstar Realty', itemKind: 'approval', category: 'Advertising', title: 'Approve Northstar Meta campaign launch', description: '₦1,250,000 monthly property lead generation budget proposal.', assignedToName: 'Patrick Ezeji', dueLabel: 'Due today', priority: 'high', status: 'pending', createdAt: '2026-12-10T09:00:00Z' },
      { id: 'ta-2', organizationId: 'org-vision', organizationName: 'Vision Planet', itemKind: 'task', category: 'Integration', title: 'Reconnect Meta Business account', description: 'OAuth access token expired; client admin re-authorization needed.', assignedToName: 'Amaka Nwosu', dueLabel: 'Urgent', priority: 'urgent', status: 'pending', createdAt: '2026-12-10T10:30:00Z' },
      { id: 'ta-3', organizationId: 'org-kora', organizationName: 'Kora Wellness', itemKind: 'approval', category: 'Content', title: 'Review 3 scheduled Instagram posts', description: 'Hydration & metabolic reset carousel series awaiting client sign-off.', assignedToName: 'Amaka Nwosu', dueLabel: 'Client approval', priority: 'medium', status: 'pending', createdAt: '2026-12-10T11:00:00Z' },
      { id: 'ta-4', organizationId: 'org-dsp', organizationName: 'DSP Academy', itemKind: 'task', category: 'Sales', title: 'Follow up 12 new masterclass leads', description: 'Assign qualification calls for December AI cohort.', assignedToName: 'Tomi Okafor', dueLabel: 'Today 4:00 PM', priority: 'high', status: 'pending', createdAt: '2026-12-10T12:00:00Z' },
    ],
    campaigns: [
      { id: 'cmp-1', organizationId: 'org-dsp', name: 'DSP December AI Cohort Nurture', channel: 'email', status: 'active', audienceSegment: 'Qualified Masterclass Leads', subjectOrTemplate: 'Your AI Workflow Seat for December', bodyContent: 'Hello {{first_name}}, here is the full curriculum breakdown for our upcoming cohort.', sentCount: 8420, deliveredCount: 8116, clicksOrReplies: 1240, createdAt: '2026-12-01T10:00:00Z' },
      { id: 'cmp-2', organizationId: 'org-northstar', name: 'Northstar Lekki Phase 1 Launch', channel: 'whatsapp', status: 'active', audienceSegment: 'High-Net-Worth Diaspora Leads', subjectOrTemplate: 'property_launch_approved_v2', bodyContent: 'Approved WhatsApp Business template: New 3BR luxury units available for private viewing.', sentCount: 1240, deliveredCount: 1221, clicksOrReplies: 318, createdAt: '2026-12-04T09:00:00Z' },
      { id: 'cmp-3', organizationId: 'org-kora', name: 'Kora Wellness Welcome Sequence', channel: 'email', status: 'draft', audienceSegment: 'New Newsletter Opt-ins', subjectOrTemplate: 'Welcome to Kora Metabolic Reset', bodyContent: '4-step automated onboarding sequence.', sentCount: 0, deliveredCount: 0, clicksOrReplies: 0, createdAt: '2026-12-09T15:00:00Z' },
    ],
    inboxThreads: [
      {
        id: 'thr-1',
        organizationId: 'org-northstar',
        contactName: 'Maya Homes',
        channel: 'whatsapp',
        preview: 'Is the 3-bedroom apartment still available?',
        status: 'open',
        assignedToName: 'Patrick Ezeji',
        timeLabel: '2m',
        messages: [
          { id: 'msg-1', direction: 'inbound', senderName: 'Maya Homes', body: 'Hello, I saw your property advert. Is the 3-bedroom apartment still available?', deliveryStatus: 'received', createdAt: '2026-12-10T20:30:00Z' },
          { id: 'msg-2', direction: 'outbound', senderName: 'Patrick Ezeji', body: 'Thanks for reaching out. Yes, it is currently available. Would you like the full details and viewing options?', deliveryStatus: 'delivered', createdAt: '2026-12-10T20:33:00Z' },
        ],
      },
      {
        id: 'thr-2',
        organizationId: 'org-dsp',
        contactName: 'Amina Bello',
        channel: 'email',
        preview: 'Requesting syllabus and installment dates',
        status: 'open',
        assignedToName: 'Tomi Okafor',
        timeLabel: '18m',
        messages: [
          { id: 'msg-3', direction: 'inbound', senderName: 'Amina Bello', body: 'Hi DSP team, please share the syllabus and installment options for AI & Automation Coaching.', deliveryStatus: 'received', createdAt: '2026-12-10T20:15:00Z' },
        ],
      },
      {
        id: 'thr-3',
        organizationId: 'org-kora',
        contactName: 'Tunde Adebayo',
        channel: 'whatsapp',
        preview: 'Can we confirm Tuesday morning consultation?',
        status: 'open',
        assignedToName: 'Amaka Nwosu',
        timeLabel: '3h',
        messages: [
          { id: 'msg-4', direction: 'inbound', senderName: 'Tunde Adebayo', body: 'Can we confirm Tuesday morning for my metabolic check-in?', deliveryStatus: 'received', createdAt: '2026-12-10T17:30:00Z' },
        ],
      },
    ],
    contentPosts: [
      { id: 'cnt-1', organizationId: 'org-northstar', organizationName: 'Northstar Realty', platform: 'instagram', format: 'carousel', title: '5 ways to prepare your home for sale', caption: 'Maximize property valuation before listing in Lagos.', hashtags: ['#LagosRealEstate', '#NorthstarRealty'], dayLabel: 'Mon 7', status: 'awaiting_approval' },
      { id: 'cnt-2', organizationId: 'org-dsp', organizationName: 'DSP Academy', platform: 'linkedin', format: 'static', title: 'Why AI operations beat manual follow-ups', caption: 'How multi-tenant workflows convert 3x more inbound enquiries.', hashtags: ['#DSPSmart', '#AIAgents'], dayLabel: 'Wed 9', status: 'scheduled' },
      { id: 'cnt-3', organizationId: 'org-kora', organizationName: 'Kora Wellness', platform: 'instagram', format: 'static', title: 'Wellness Wednesday: Hydration & Focus', caption: 'Simple morning habits for sustained energy.', hashtags: ['#KoraWellness'], dayLabel: 'Fri 11', status: 'awaiting_approval' },
      { id: 'cnt-4', organizationId: 'org-dsp', organizationName: 'DSP Academy', platform: 'tiktok', format: 'video', title: 'Live demo: 60-second CRM automation', caption: 'Watch a lead go from ad form to WhatsApp reply automatically.', hashtags: ['#Automation', '#TechAfrica'], dayLabel: 'Fri 11', status: 'published' },
    ],
    adCampaigns: [
      { id: 'ad-1', organizationId: 'org-northstar', organizationName: 'Northstar Realty', platform: 'meta_ads', campaignName: 'Property Lead Generation — Lekki', objective: 'Lead Generation', dailyBudgetMinor: 4500000, reportedSpendMinor: 125000000, currency: 'NGN', trackedConversions: 164, status: 'active' },
      { id: 'ad-2', organizationId: 'org-dsp', organizationName: 'DSP Academy', platform: 'google_ads', campaignName: 'December Cohort Enrollment Search', objective: 'Conversions', dailyBudgetMinor: 3000000, reportedSpendMinor: 84000000, currency: 'NGN', trackedConversions: 142, status: 'active' },
      { id: 'ad-3', organizationId: 'org-kora', organizationName: 'Kora Wellness', platform: 'meta_ads', campaignName: 'Wellness Awareness & Consultation', objective: 'Traffic & Leads', dailyBudgetMinor: 2000000, reportedSpendMinor: 42000000, currency: 'NGN', trackedConversions: 86, status: 'pending_approval' },
    ],
    workflows: [
      { id: 'wf-1', organizationId: 'org-dsp', organizationName: 'DSP Academy', name: 'New lead instant qualification & task', category: 'lead_management', triggerEvent: 'Lead created', actionSummary: 'Deduplicate -> Assign owner -> Score fit -> Create follow-up task', version: 3, isActive: true, executionCount: 2480, lastRunLabel: '4 min ago', status: 'Active' },
      { id: 'wf-2', organizationId: 'org-northstar', organizationName: 'Northstar Realty', name: 'Abandoned enquiry 24h nurture', category: 'marketing', triggerEvent: 'No reply for 24h', actionSummary: 'Check opt-in consent -> Draft WhatsApp follow-up -> Notify rep', version: 2, isActive: true, executionCount: 1420, lastRunLabel: '22 min ago', status: 'Active' },
      { id: 'wf-3', organizationId: 'org-dsp', organizationName: 'DSP Academy', name: 'Verified payment student onboarding', category: 'client_operations', triggerEvent: 'Finance payment verified', actionSummary: 'Mark Won -> Create enrollment -> Assign coach -> Notify ops', version: 4, isActive: true, executionCount: 412, lastRunLabel: '1 hour ago', status: 'Active' },
      { id: 'wf-4', organizationId: 'org-kora', organizationName: 'Kora Wellness', name: 'Weekly client performance digest', category: 'client_operations', triggerEvent: 'Every Monday 9:00 AM', actionSummary: 'Compile attribution report -> Send to client owner', version: 1, isActive: false, executionCount: 18, lastRunLabel: 'Failed · 9:12 AM', status: 'Failed' },
    ],
    integrations: [
      { id: 'int-1', organizationId: 'org-dsp', providerKey: 'meta_business', name: 'Meta Business', category: 'social', description: 'Facebook, Instagram and lead forms', status: 'connected', accountLabel: '@dspacademy', lastSyncedAt: '10m ago' },
      { id: 'int-2', organizationId: 'org-dsp', providerKey: 'whatsapp_business', name: 'WhatsApp Business', category: 'messaging', description: 'Official Cloud API templates & inbox', status: 'connected', accountLabel: '+234 803 291 4482', lastSyncedAt: '2m ago' },
      { id: 'int-3', organizationId: 'org-dsp', providerKey: 'google_ads', name: 'Google Ads', category: 'advertising', description: 'Search & YouTube conversion sync', status: 'connected', accountLabel: 'DSP-ADS-442', lastSyncedAt: '1h ago' },
      { id: 'int-4', organizationId: 'org-dsp', providerKey: 'resend_email', name: 'Email Provider (Resend / SES)', category: 'messaging', description: 'Transactional & campaign delivery', status: 'connected', accountLabel: 'mail.dspacademy.org', lastSyncedAt: '15m ago' },
      { id: 'int-5', organizationId: 'org-dsp', providerKey: 'linkedin', name: 'LinkedIn Pages', category: 'social', description: 'Company page posts & lead gen forms', status: 'needs_setup' },
      { id: 'int-6', organizationId: 'org-vision', providerKey: 'meta_business', name: 'Meta Business', category: 'social', description: 'Facebook & Instagram connection', status: 'expired', accountLabel: '@visionplanet' },
    ],
    financeTransactions: [
      { id: 'fin-1', organizationId: 'org-dsp', organizationName: 'DSP Academy', payerOrSubject: 'Emeka Okafor — Digital Marketing', transactionType: 'payment', ledgerBucket: 'saas_agency', amountMinor: 25000000, currency: 'NGN', channel: 'Bank Transfer', reference: 'GTB-DSP-99214', status: 'verified', recordedAt: '2026-12-09 14:20' },
      { id: 'fin-2', organizationId: 'org-northstar', organizationName: 'Northstar Realty', payerOrSubject: 'Agency Retainer — Dec 2026', transactionType: 'agency_retainer', ledgerBucket: 'saas_agency', amountMinor: 85000000, currency: 'NGN', channel: 'Bank Transfer', reference: 'ZEN-NS-88201', status: 'verified', recordedAt: '2026-12-01 09:00' },
      { id: 'fin-3', organizationId: 'org-northstar', organizationName: 'Northstar Realty', payerOrSubject: 'Prepaid Media Wallet Deposit — Lagos Property Buyers', transactionType: 'advertiser_media_funding', ledgerBucket: 'advertiser_wallet', amountMinor: 400000000, currency: 'NGN', channel: 'Bank Transfer', reference: 'ADV-00041', status: 'verified', recordedAt: '2026-12-02 10:15' },
      { id: 'fin-4', organizationId: 'org-northstar', organizationName: 'Northstar Realty', payerOrSubject: 'Partner Exchange A — Programmatic Media Supply', transactionType: 'media_spend_cost', ledgerBucket: 'advertiser_wallet', amountMinor: 112000000, currency: 'NGN', channel: 'SSP Settlement', reference: 'SUP-00018', status: 'matched', recordedAt: '2026-12-08 18:00' },
      { id: 'fin-5', organizationId: 'org-dsp', organizationName: 'Naija Business Daily', payerOrSubject: 'Direct Publisher Accrued Revenue Share', transactionType: 'publisher_earnings', ledgerBucket: 'publisher_payable', amountMinor: 62000000, currency: 'NGN', channel: 'Publisher Ledger', reference: 'PUB-00128', status: 'pending', recordedAt: '2026-12-09 09:30' },
      { id: 'fin-6', organizationId: 'org-northstar', organizationName: 'DSP SMART Platform', payerOrSubject: 'Programmatic Platform Take Rate Fee', transactionType: 'platform_fee', ledgerBucket: 'platform_fee', amountMinor: 24000000, currency: 'NGN', channel: 'Internal Ledger', reference: 'FEE-00092', status: 'verified', recordedAt: '2026-12-09 12:00' },
      { id: 'fin-7', organizationId: 'org-kora', organizationName: 'Kora Wellness', payerOrSubject: 'Hybrid Scale Retainer — Dec 2026', transactionType: 'agency_retainer', ledgerBucket: 'saas_agency', amountMinor: 42000000, currency: 'NGN', channel: 'Paystack', reference: 'PSTK-KW-44120', status: 'verified', recordedAt: '2026-12-05 11:30' },
      { id: 'fin-8', organizationId: 'org-shurefire', organizationName: 'Shurefire Global', payerOrSubject: 'Agency Growth Invoice #1042', transactionType: 'invoice', ledgerBucket: 'saas_agency', amountMinor: 65000000, currency: 'NGN', channel: 'Bank Transfer', reference: 'INV-SF-1042', status: 'pending', recordedAt: '2026-12-08 16:00' },
    ],
    students: [
      { id: 'stu-1', organizationId: 'org-dsp', studentName: 'Emeka Okafor', email: 'emeka@example.com', programTitle: 'Digital Marketing', cohort: 'Cohort 2026-Q4', coachName: 'Patrick Ezeji', progressPercent: 52, attendancePercent: 94, status: 'active', amountPaidMinor: 25000000 },
      { id: 'stu-2', organizationId: 'org-dsp', studentName: 'Blessing Adeyemi', email: 'blessing@adeyemi.ng', programTitle: 'AI & Automation Coaching', cohort: 'Cohort 2026-Q4', coachName: 'Tomi Okafor', progressPercent: 81, attendancePercent: 100, status: 'active', amountPaidMinor: 35000000 },
    ],
    subscriptionPlans: [
      {
        id: 'plan-starter',
        planKey: 'starter',
        name: 'Starter',
        monthlyPriceMinor: 2500000,
        annualPriceMinor: 25000000,
        currency: 'NGN',
        summary: 'Core CRM, lead capture, and foundational campaign reporting',
        trialEnabled: true,
        isTrialDefaultEligible: false,
        trialDaysDefault: 14,
        gracePeriodDays: 3,
        expirationBehavior: 'read_only',
        isPublic: true,
        isActive: true,
        limits: {
          users: 3,
          contacts: 1000,
          aiRequests: 75,
          aiTokens: 100000,
          workflows: 3,
          adAccounts: 1,
          campaigns: 5,
          storageMb: 500,
        },
        entitledModules: ['crm', 'marketing', 'reports'],
        featureHighlights: ['CRM & Pipeline', 'Basic Marketing Drafts', 'Standard Reporting'],
      },
      {
        id: 'plan-growth',
        planKey: 'growth',
        name: 'Growth',
        monthlyPriceMinor: 7500000,
        annualPriceMinor: 75000000,
        currency: 'NGN',
        summary: 'AI Brain strategist, Content Studio, Unified Inbox & Automations',
        trialEnabled: true,
        isTrialDefaultEligible: true,
        trialDaysDefault: 14,
        gracePeriodDays: 3,
        expirationBehavior: 'read_only',
        isPublic: true,
        isActive: true,
        limits: {
          users: 10,
          contacts: 10000,
          aiRequests: 500,
          aiTokens: 500000,
          workflows: 15,
          adAccounts: 4,
          campaigns: 20,
          storageMb: 2500,
        },
        entitledModules: ['crm', 'marketing', 'content', 'ads', 'inbox', 'ai', 'automation', 'integrations', 'reports'],
        featureHighlights: ['DSP AI Brain Operator', 'Content Studio & Inbox', 'Workflow Automations'],
      },
      {
        id: 'plan-pro',
        planKey: 'pro',
        name: 'Pro + Ads',
        monthlyPriceMinor: 18000000,
        annualPriceMinor: 180000000,
        currency: 'NGN',
        summary: 'Multi-account ads oversight, audience AI, finance & deep analytics',
        trialEnabled: true,
        isTrialDefaultEligible: false,
        trialDaysDefault: 14,
        gracePeriodDays: 5,
        expirationBehavior: 'grace_period',
        isPublic: true,
        isActive: true,
        limits: {
          users: 25,
          contacts: 50000,
          aiRequests: 2000,
          aiTokens: 2000000,
          workflows: 50,
          adAccounts: 12,
          campaigns: 60,
          storageMb: 10000,
        },
        entitledModules: CLIENT_MODULES,
        featureHighlights: ['Multi-Account Ad Oversight', 'Attribution & Media Finance', 'Priority AI Throughput'],
      },
      {
        id: 'plan-programmatic',
        planKey: 'programmatic_advertiser',
        name: 'Programmatic Advertiser',
        monthlyPriceMinor: 35000000,
        annualPriceMinor: 350000000,
        currency: 'NGN',
        summary: 'Direct + Exchange DSP buying controls, pacing & enterprise attribution',
        trialEnabled: false,
        isTrialDefaultEligible: false,
        trialDaysDefault: 0,
        gracePeriodDays: 7,
        expirationBehavior: 'grace_period',
        isPublic: true,
        isActive: true,
        limits: {
          users: 40,
          contacts: 100000,
          aiRequests: 5000,
          aiTokens: 5000000,
          workflows: 100,
          adAccounts: 30,
          campaigns: 150,
          storageMb: 25000,
        },
        entitledModules: CLIENT_MODULES,
        featureHighlights: ['Programmatic DSP Desk', 'Custom Supply Governance', 'Dedicated SLA Support'],
      },
    ],
    subscriptions: [
      {
        id: 'sub-northstar',
        organizationId: 'org-northstar',
        planId: 'plan-programmatic',
        planKey: 'programmatic_advertiser',
        planName: 'Programmatic Advertiser',
        status: 'active',
        billingCycle: 'monthly',
        lifecycleState: 'active',
        expirationBehavior: 'grace_period',
        trialEligibilityVerified: true,
        trialStartsAt: null,
        trialEndsAt: null,
        trialGraceEndsAt: null,
        currentPeriodStart: '2026-12-01T00:00:00Z',
        currentPeriodEnd: '2026-12-31T23:59:59Z',
        readOnlyLockedAt: null,
        convertedAt: '2026-03-14T10:00:00Z',
        cancelAtPeriodEnd: false,
        seatsLimit: 40,
        updatedAt: '2026-12-01T09:00:00Z',
      },
      {
        id: 'sub-kora',
        organizationId: 'org-kora',
        planId: 'plan-pro',
        planKey: 'pro',
        planName: 'Pro + Ads',
        status: 'active',
        billingCycle: 'monthly',
        lifecycleState: 'active',
        expirationBehavior: 'grace_period',
        trialEligibilityVerified: true,
        trialStartsAt: null,
        trialEndsAt: null,
        trialGraceEndsAt: null,
        currentPeriodStart: '2026-12-05T00:00:00Z',
        currentPeriodEnd: '2027-01-04T23:59:59Z',
        readOnlyLockedAt: null,
        convertedAt: '2026-05-02T11:30:00Z',
        cancelAtPeriodEnd: false,
        seatsLimit: 25,
        updatedAt: '2026-12-05T11:30:00Z',
      },
      {
        id: 'sub-apex',
        organizationId: 'org-apex',
        planId: 'plan-growth',
        planKey: 'growth',
        planName: 'Growth',
        status: 'trial',
        billingCycle: 'trial',
        lifecycleState: 'active_trial',
        expirationBehavior: 'read_only',
        trialEligibilityVerified: true,
        trialStartsAt: new Date(Date.now() - 4 * 86400000).toISOString(),
        trialEndsAt: new Date(Date.now() + 10 * 86400000).toISOString(),
        trialGraceEndsAt: new Date(Date.now() + 13 * 86400000).toISOString(),
        currentPeriodStart: new Date(Date.now() - 4 * 86400000).toISOString(),
        currentPeriodEnd: new Date(Date.now() + 10 * 86400000).toISOString(),
        readOnlyLockedAt: null,
        convertedAt: null,
        cancelAtPeriodEnd: false,
        seatsLimit: 2,
        updatedAt: new Date(Date.now() - 4 * 86400000).toISOString(),
      },
      {
        id: 'sub-shurefire',
        organizationId: 'org-shurefire',
        planId: 'plan-pro',
        planKey: 'pro',
        planName: 'Pro + Ads',
        status: 'active',
        billingCycle: 'monthly',
        lifecycleState: 'active',
        expirationBehavior: 'grace_period',
        trialEligibilityVerified: true,
        trialStartsAt: null,
        trialEndsAt: null,
        trialGraceEndsAt: null,
        currentPeriodStart: '2026-12-01T00:00:00Z',
        currentPeriodEnd: '2026-12-31T23:59:59Z',
        readOnlyLockedAt: null,
        convertedAt: '2026-06-19T14:00:00Z',
        cancelAtPeriodEnd: false,
        seatsLimit: 25,
        updatedAt: '2026-12-01T09:00:00Z',
      },
      {
        id: 'sub-vision',
        organizationId: 'org-vision',
        planId: 'plan-pro',
        planKey: 'pro',
        planName: 'Pro + Ads',
        status: 'past_due',
        billingCycle: 'monthly',
        lifecycleState: 'past_due',
        expirationBehavior: 'grace_period',
        trialEligibilityVerified: true,
        trialStartsAt: null,
        trialEndsAt: null,
        trialGraceEndsAt: null,
        currentPeriodStart: '2026-11-22T00:00:00Z',
        currentPeriodEnd: '2026-12-22T23:59:59Z',
        readOnlyLockedAt: null,
        convertedAt: '2026-08-22T12:00:00Z',
        cancelAtPeriodEnd: false,
        seatsLimit: 25,
        updatedAt: '2026-12-08T10:00:00Z',
      },
    ],
    subscriptionEvents: [
      {
        id: 'sevt-1',
        organizationId: 'org-apex',
        subscriptionId: 'sub-apex',
        eventType: 'trial_started',
        actorName: 'Seyi Balogun (Apex Owner)',
        newStatus: 'trial',
        planKey: 'growth',
        details: '14-day configurable free trial started on Growth plan.',
        createdAt: new Date(Date.now() - 4 * 86400000).toISOString(),
      },
      {
        id: 'sevt-2',
        organizationId: 'org-northstar',
        subscriptionId: 'sub-northstar',
        eventType: 'payment_succeeded',
        actorName: 'Billing Engine',
        newStatus: 'active',
        planKey: 'programmatic_advertiser',
        details: 'Monthly subscription invoice INV-DSP-100201 settled.',
        createdAt: '2026-12-01T09:00:00Z',
      },
    ],
    invoices: [
      {
        id: 'inv-1',
        organizationId: 'org-northstar',
        organizationName: 'Northstar Realty',
        subscriptionId: 'sub-northstar',
        invoiceNumber: 'INV-DSP-100201',
        billingCycle: 'monthly',
        status: 'paid',
        currency: 'NGN',
        subtotalMinor: 35000000,
        taxMinor: 0,
        discountMinor: 0,
        totalMinor: 35000000,
        amountPaidMinor: 35000000,
        issuedAt: '2026-12-01T09:00:00Z',
        dueAt: '2026-12-01T09:00:00Z',
        paidAt: '2026-12-01T09:05:00Z',
        description: 'Programmatic Advertiser — December 2026',
      },
      {
        id: 'inv-2',
        organizationId: 'org-kora',
        organizationName: 'Kora Wellness',
        subscriptionId: 'sub-kora',
        invoiceNumber: 'INV-DSP-100214',
        billingCycle: 'monthly',
        status: 'paid',
        currency: 'NGN',
        subtotalMinor: 18000000,
        taxMinor: 0,
        discountMinor: 0,
        totalMinor: 18000000,
        amountPaidMinor: 18000000,
        issuedAt: '2026-12-05T11:30:00Z',
        dueAt: '2026-12-05T11:30:00Z',
        paidAt: '2026-12-05T11:32:00Z',
        description: 'Pro + Ads — December 2026',
      },
      {
        id: 'inv-3',
        organizationId: 'org-shurefire',
        organizationName: 'Shurefire Global',
        subscriptionId: 'sub-shurefire',
        invoiceNumber: 'INV-DSP-100229',
        billingCycle: 'monthly',
        status: 'open',
        currency: 'NGN',
        subtotalMinor: 18000000,
        taxMinor: 0,
        discountMinor: 0,
        totalMinor: 18000000,
        amountPaidMinor: 0,
        issuedAt: '2026-12-08T16:00:00Z',
        dueAt: '2026-12-15T16:00:00Z',
        paidAt: null,
        description: 'Pro + Ads — December 2026',
      },
    ],
    paymentTransactions: [
      {
        id: 'pay-1',
        organizationId: 'org-northstar',
        organizationName: 'Northstar Realty',
        subscriptionId: 'sub-northstar',
        invoiceId: 'inv-1',
        provider: 'paystack',
        providerReference: 'PSTK-SUB-100201',
        paymentMethod: 'Bank Transfer',
        currency: 'NGN',
        amountMinor: 35000000,
        status: 'succeeded',
        paidAt: '2026-12-01T09:05:00Z',
        createdAt: '2026-12-01T09:00:00Z',
      },
      {
        id: 'pay-2',
        organizationId: 'org-kora',
        organizationName: 'Kora Wellness',
        subscriptionId: 'sub-kora',
        invoiceId: 'inv-2',
        provider: 'paystack',
        providerReference: 'PSTK-SUB-100214',
        paymentMethod: 'Card',
        currency: 'NGN',
        amountMinor: 18000000,
        status: 'succeeded',
        paidAt: '2026-12-05T11:32:00Z',
        createdAt: '2026-12-05T11:30:00Z',
      },
    ],
    usageCounters: [
      {
        organizationId: 'org-apex',
        periodStart: '2026-12-01T00:00:00Z',
        periodEnd: '2027-01-01T00:00:00Z',
        aiRequestsUsed: 84, // 56% of 150 trial AI limit -> triggers 50% usage warning out of the box
        aiTokensUsed: 128000,
        activeSeats: 1,
        connectedAdAccounts: 1,
        activeCampaigns: 2,
        activeWorkflows: 2,
        crmContactsCount: 48,
        storageUsedMb: 64,
        updatedAt: '2026-12-10T12:00:00Z',
      },
      {
        organizationId: 'org-northstar',
        periodStart: '2026-12-01T00:00:00Z',
        periodEnd: '2027-01-01T00:00:00Z',
        aiRequestsUsed: 312,
        aiTokensUsed: 420000,
        activeSeats: 4,
        connectedAdAccounts: 3,
        activeCampaigns: 5,
        activeWorkflows: 3,
        crmContactsCount: 215,
        storageUsedMb: 410,
        updatedAt: '2026-12-10T12:00:00Z',
      },
    ],
    dspProjects: [
      {
        id: 'prj-1',
        organizationId: 'org-northstar',
        organizationName: 'Northstar Realty',
        projectCode: 'DSP-PRJ-101',
        name: 'Lekki & Ikoyi Luxury Acquisition Funnel',
        projectType: 'client_managed',
        status: 'active',
        projectManagerUserId: 'usr-tomi',
        projectManagerName: 'Tomi Okafor',
        assignedTeam: [
          { userId: 'usr-tomi', fullName: 'Tomi Okafor', roleInProject: 'Project Manager' },
          { userId: 'usr-patrick', fullName: 'Patrick Ezeji', roleInProject: 'Growth Architect' },
        ],
        servicesDelivered: ['Programmatic Display & Native', 'CRM Qualification', 'WhatsApp Nurture'],
        linkedCampaignCount: 2,
        currency: 'NGN',
        budgetMinor: 400000000,
        expenditureMinor: 182000000,
        startDate: '2026-12-01',
        targetEndDate: '2027-01-31',
        performanceSummary: {
          leadsGenerated: 164,
          roiLabel: '3.4x pipeline ROI',
          deliverablesCompleted: 4,
          deliverablesTotal: 6,
        },
        notes: 'Flagship real estate managed growth engagement.',
        tasks: [
          {
            id: 'ptsk-1',
            projectId: 'prj-1',
            title: 'Approve Lekki Phase 1 Native Creative Variations',
            milestoneName: 'Phase 1 Creative Sign-off',
            description: 'Finalize 3 native card headlines for high-intent diaspora buyers.',
            assigneeName: 'Tomi Okafor',
            dueDate: '2026-12-14',
            priority: 'high',
            status: 'in_progress',
            isMilestone: true,
            createdAt: '2026-12-02T09:00:00Z',
          },
          {
            id: 'ptsk-2',
            projectId: 'prj-1',
            title: 'Weekly Diaspora Pipeline Attribution Audit',
            milestoneName: 'Attribution Sync',
            description: 'Reconcile CRM closed-won property viewings against programmatic impressions.',
            assigneeName: 'Patrick Ezeji',
            dueDate: '2026-12-18',
            priority: 'medium',
            status: 'todo',
            isMilestone: false,
            createdAt: '2026-12-05T10:00:00Z',
          },
        ],
        createdAt: '2026-12-01T09:00:00Z',
      },
      {
        id: 'prj-2',
        organizationId: 'org-dsp',
        organizationName: 'DSP Academy',
        projectCode: 'DSP-INT-202',
        name: 'December AI & Automation Cohort Enrollment Drive',
        projectType: 'internal_academy',
        status: 'active',
        projectManagerUserId: 'usr-patrick',
        projectManagerName: 'Patrick Ezeji',
        assignedTeam: [
          { userId: 'usr-patrick', fullName: 'Patrick Ezeji', roleInProject: 'Sponsor & Lead' },
          { userId: 'usr-amaka', fullName: 'Amaka Nwosu', roleInProject: 'Content Lead' },
        ],
        servicesDelivered: ['Search & Social Acquisition', 'Cohort Onboarding Automation', 'Coaching Portal'],
        linkedCampaignCount: 3,
        currency: 'NGN',
        budgetMinor: 120000000,
        expenditureMinor: 86000000,
        startDate: '2026-11-15',
        targetEndDate: '2026-12-20',
        performanceSummary: {
          leadsGenerated: 142,
          roiLabel: '4.1x tuition return',
          deliverablesCompleted: 5,
          deliverablesTotal: 6,
        },
        notes: 'Internal DSP Academy Q4 cohort growth initiative.',
        tasks: [
          {
            id: 'ptsk-3',
            projectId: 'prj-2',
            title: 'Finalize Executive Masterclass Replay Sequence',
            milestoneName: 'Cohort Launch',
            description: 'Connect email & WhatsApp follow-up triggers for qualified applicants.',
            assigneeName: 'Amaka Nwosu',
            dueDate: '2026-12-13',
            priority: 'urgent',
            status: 'review',
            isMilestone: true,
            createdAt: '2026-12-04T11:00:00Z',
          },
        ],
        createdAt: '2026-11-15T09:00:00Z',
      },
      {
        id: 'prj-3',
        organizationId: 'org-kora',
        organizationName: 'Kora Wellness',
        projectCode: 'DSP-HYB-109',
        name: 'New Year Metabolic Reset Hybrid Launch',
        projectType: 'hybrid_retainer',
        status: 'in_review',
        projectManagerUserId: 'usr-amaka',
        projectManagerName: 'Amaka Nwosu',
        assignedTeam: [
          { userId: 'usr-amaka', fullName: 'Amaka Nwosu', roleInProject: 'Project Manager' },
        ],
        servicesDelivered: ['Content Studio Production', 'Programmatic Awareness', 'Client Approval Desk'],
        linkedCampaignCount: 2,
        currency: 'NGN',
        budgetMinor: 250000000,
        expenditureMinor: 74000000,
        startDate: '2026-12-03',
        targetEndDate: '2027-02-01',
        performanceSummary: {
          leadsGenerated: 86,
          roiLabel: '2.6x consultation bookings',
          deliverablesCompleted: 3,
          deliverablesTotal: 5,
        },
        notes: 'Hybrid delivery with client-side content approval.',
        tasks: [],
        createdAt: '2026-12-03T10:00:00Z',
      },
    ],
    adminWorkspaceAccessLogs: [],
    importJobs: [],
    aiExecutions: [
      { id: 'ai-log-1', organizationId: 'org-dsp', userId: 'usr-patrick', userName: 'Patrick Ezeji', agentKey: 'sales_intelligence', promptSummary: 'Identify top priority follow-ups for December cohort', responseText: 'Adaobi S. (Score 88) is qualified and awaiting syllabus + payment link. Prioritize follow-up today.', approvalStatus: 'not_required', modelUsed: 'gemini-4-hydrogen', createdAt: '2026-12-10T18:10:00Z' },
    ],
    auditLogs: [
      { id: 'aud-1', organizationId: 'org-dsp', actorName: 'System', action: 'PLATFORM_BOOT', entityType: 'organization', details: 'DSP SMART v3.0 Hybrid AI Growth & Programmatic DSP initialized.', createdAt: '2026-12-10T08:00:00Z' },
    ],
    programmaticCampaigns: [
      {
        id: 'prg-1',
        organizationId: 'org-northstar',
        organizationName: 'Northstar Realty',
        name: 'Lagos Property Buyers — Lekki & Ikoyi',
        objective: 'High-intent luxury real estate leads',
        supplyRoute: 'direct_and_exchange',
        biddingStrategy: 'max_cpm',
        bidCpmMinor: 194000, // ₦1,940 CPM
        budgetCeilingMinor: 400000000, // ₦4.0M
        dailyCapMinor: 25000000,
        spentMinor: 182000000, // ₦1.82M
        currency: 'NGN',
        targetCountries: ['NG'],
        allowedFormats: ['display', 'native'],
        frequencyCapPerDay: 3,
        impressionsDelivered: 938144,
        clicksRecorded: 14820,
        trackedConversions: 412,
        brandSafetyTier: 'strict',
        status: 'delivering',
        createdAt: '2026-12-02T09:00:00Z',
      },
      {
        id: 'prg-2',
        organizationId: 'org-kora',
        organizationName: 'Kora Wellness',
        name: 'New Year Metabolic Reset',
        objective: 'Consultation bookings via verified African publishers',
        supplyRoute: 'direct',
        biddingStrategy: 'fixed_cpm',
        bidCpmMinor: 165000,
        budgetCeilingMinor: 250000000, // ₦2.5M
        dailyCapMinor: 15000000,
        spentMinor: 74000000, // ₦740k
        currency: 'NGN',
        targetCountries: ['NG', 'GH'],
        allowedFormats: ['display', 'native', 'web_video'],
        frequencyCapPerDay: 4,
        impressionsDelivered: 448484,
        clicksRecorded: 6910,
        trackedConversions: 184,
        brandSafetyTier: 'strict',
        status: 'delivering',
        createdAt: '2026-12-04T11:00:00Z',
      },
      {
        id: 'prg-3',
        organizationId: 'org-dsp',
        organizationName: 'DSP Academy',
        name: 'SME Growth & AI Cohort Reach',
        objective: 'Executive masterclass registrations',
        supplyRoute: 'exchange',
        biddingStrategy: 'rule_based',
        bidCpmMinor: 145000,
        budgetCeilingMinor: 120000000, // ₦1.2M
        dailyCapMinor: 8000000,
        spentMinor: 86000000, // ₦860k
        currency: 'NGN',
        targetCountries: ['NG', 'KE'],
        allowedFormats: ['display', 'native'],
        frequencyCapPerDay: 3,
        impressionsDelivered: 593103,
        clicksRecorded: 8112,
        trackedConversions: 129,
        brandSafetyTier: 'strict',
        status: 'pending_approval',
        createdAt: '2026-12-06T14:30:00Z',
      },
    ],
    publishers: [
      {
        id: 'pub-1',
        name: 'Naija Business Daily',
        marketCountry: 'Nigeria',
        currency: 'NGN',
        contactEmail: 'adops@naijabizdaily.example',
        verificationStatus: 'verified',
        payoutStatus: 'ready',
        accruedEarningsMinor: 62000000,
        propertiesCount: 4,
        createdAt: '2026-10-12T08:00:00Z',
      },
      {
        id: 'pub-2',
        name: 'Accra City Guide',
        marketCountry: 'Ghana',
        currency: 'GHS',
        contactEmail: 'revenue@accracityguide.example',
        verificationStatus: 'under_review',
        payoutStatus: 'on_hold',
        accruedEarningsMinor: 0,
        propertiesCount: 2,
        createdAt: '2026-12-01T10:00:00Z',
      },
      {
        id: 'pub-3',
        name: 'East Africa Tech',
        marketCountry: 'Kenya',
        currency: 'KES',
        contactEmail: 'monetization@eastafricatech.example',
        verificationStatus: 'verified',
        payoutStatus: 'ready',
        accruedEarningsMinor: 14500000,
        propertiesCount: 3,
        createdAt: '2026-11-05T12:00:00Z',
      },
    ],
    publisherProperties: [
      {
        id: 'prop-1',
        publisherId: 'pub-1',
        publisherName: 'Naija Business Daily',
        domainOrBundle: 'naijabizdaily.example',
        propertyType: 'website',
        marketCountry: 'Nigeria',
        verificationMethod: 'dns_txt',
        verificationStatus: 'verified',
        adsTxtVerified: true,
        supportedFormats: ['display', 'native'],
        eligibility: 'eligible',
      },
      {
        id: 'prop-2',
        publisherId: 'pub-2',
        publisherName: 'Accra City Guide',
        domainOrBundle: 'accracityguide.example',
        propertyType: 'website',
        marketCountry: 'Ghana',
        verificationMethod: 'html_meta',
        verificationStatus: 'pending',
        adsTxtVerified: false,
        supportedFormats: ['display', 'web_video'],
        eligibility: 'review',
      },
      {
        id: 'prop-3',
        publisherId: 'pub-3',
        publisherName: 'East Africa Tech',
        domainOrBundle: 'eastafricatech.example',
        propertyType: 'website',
        marketCountry: 'Kenya',
        verificationMethod: 'ads_txt_file',
        verificationStatus: 'verified',
        adsTxtVerified: true,
        supportedFormats: ['native', 'web_video', 'display'],
        eligibility: 'eligible',
      },
    ],
    publisherPlacements: [
      {
        id: 'plc-1',
        propertyId: 'prop-1',
        propertyDomain: 'naijabizdaily.example',
        publisherName: 'Naija Business Daily',
        placementCode: 'nbd_header_728x90',
        name: 'Business Homepage Leaderboard',
        format: 'display',
        dimensions: '728x90',
        floorPriceMinor: 120000, // ₦1,200 CPM floor
        currency: 'NGN',
        status: 'approved',
      },
      {
        id: 'plc-2',
        propertyId: 'prop-1',
        propertyDomain: 'naijabizdaily.example',
        publisherName: 'Naija Business Daily',
        placementCode: 'nbd_in_article_native',
        name: 'Markets In-Article Native Card',
        format: 'native',
        dimensions: 'fluid',
        floorPriceMinor: 150000,
        currency: 'NGN',
        status: 'approved',
      },
      {
        id: 'plc-3',
        propertyId: 'prop-2',
        propertyDomain: 'accracityguide.example',
        publisherName: 'Accra City Guide',
        placementCode: 'acg_mpu_300x250',
        name: 'City Events Sidebar MPU',
        format: 'display',
        dimensions: '300x250',
        floorPriceMinor: 1800, // GH₵18 CPM floor
        currency: 'GHS',
        status: 'pending_review',
      },
      {
        id: 'plc-4',
        propertyId: 'prop-3',
        propertyDomain: 'eastafricatech.example',
        publisherName: 'East Africa Tech',
        placementCode: 'eat_preroll_16x9',
        name: 'Tech Brief Pre-Roll Video',
        format: 'web_video',
        dimensions: '640x360',
        floorPriceMinor: 45000, // KSh 450 CPM floor
        currency: 'KES',
        status: 'approved',
      },
    ],
    supplyPartners: [
      {
        id: 'sup-1',
        name: 'Partner Exchange A',
        partnerType: 'ad_exchange',
        integrationType: 'openrtb_2_5',
        markets: ['NG', 'GH'],
        currency: 'NGN',
        supportedFormats: ['display', 'native', 'in_app_display'],
        commercialTerms: 'CPM Auction · 12% supply tech fee',
        healthStatus: 'healthy',
        timeoutMs: 120,
        qpsLimit: 1200,
      },
      {
        id: 'sup-2',
        name: 'Partner Network B',
        partnerType: 'ssp',
        integrationType: 'partner_api',
        markets: ['NG', 'KE'],
        currency: 'USD',
        supportedFormats: ['display', 'in_app_video', 'web_video'],
        commercialTerms: 'Net media cost + transparent fee pass-through',
        healthStatus: 'attention',
        timeoutMs: 150,
        qpsLimit: 600,
      },
      {
        id: 'sup-3',
        name: 'DSP SMART Direct Publisher Network',
        partnerType: 'direct_publisher',
        integrationType: 'first_party_ad_server',
        markets: ['NG', 'GH', 'KE', 'ZA'],
        currency: 'NGN',
        supportedFormats: ['display', 'native', 'web_video'],
        commercialTerms: '70% verified publisher payout / 30% platform share',
        healthStatus: 'healthy',
        timeoutMs: 80,
        qpsLimit: 2500,
      },
    ],
  };
};

// In-memory store (backed by Supabase when SUPABASE_URL & SUPABASE_SECRET_KEY are configured)
export const dbStore: ServerDatabaseState = createInitialState();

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
    return dbStore.organizations;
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
  if (user.isPlatformSuperAdmin) return true;
  if (hasActiveAuditedWorkspaceAccess(user.id, orgId)) return true;
  const isMember = dbStore.memberships.some(
    (m) => m.userId === user.id && m.organizationId === orgId && m.status === 'active'
  );
  if (isMember) return true;
  return dbStore.agencyAssignments.some(
    (a) => a.staffUserId === user.id && a.clientOrgId === orgId && a.status === 'active'
  );
}

export function getUserPermissionsForOrganization(user: UserProfile, orgId: string): string[] {
  if (user.isPlatformSuperAdmin) return ['*'];
  if (hasActiveAuditedWorkspaceAccess(user.id, orgId)) {
    return ROLE_PERMISSIONS.agency_account_manager;
  }
  const membership = dbStore.memberships.find(
    (m) => m.userId === user.id && m.organizationId === orgId && m.status === 'active'
  );
  if (membership) return membership.permissions;
  const assigned = dbStore.agencyAssignments.find(
    (a) => a.staffUserId === user.id && a.clientOrgId === orgId && a.status === 'active'
  );
  if (assigned) return ROLE_PERMISSIONS.agency_account_manager;
  return [];
}
