export type OrganizationType = 'internal' | 'client' | 'publisher';
export type CommercialModel = 'internal' | 'agency_managed' | 'hybrid' | 'self_service' | 'publisher';
export type OrgStatus = 'active' | 'trial' | 'suspended' | 'archived';
export type CurrencyCode = 'NGN' | 'GHS' | 'KES' | 'ZAR' | 'USD';

export type PlatformRoleKey =
  | 'super_admin'
  | 'platform_admin'
  | 'agency_owner'
  | 'agency_admin'
  | 'agency_account_manager'
  | 'agency_marketing_manager'
  | 'agency_salesperson'
  | 'agency_content_manager'
  | 'agency_finance_officer'
  | 'client_owner'
  | 'client_admin'
  | 'client_marketing_manager'
  | 'client_sales_manager'
  | 'client_salesperson'
  | 'client_content_manager'
  | 'client_finance_officer'
  | 'client_viewer'
  | 'client_manager'
  | 'client_staff'
  | 'publisher_owner'
  | 'publisher_manager';

export interface UserProfile {
  id: string;
  fullName: string;
  email: string;
  avatarInitials: string;
  isPlatformSuperAdmin: boolean;
}

export interface Organization {
  id: string;
  name: string;
  slug: string;
  ownerUserId?: string | null;
  isAdditionalWorkspace?: boolean;
  organizationType: OrganizationType;
  commercialModel: CommercialModel;
  status: OrgStatus;
  industry: string;
  countryCode?: string;
  timezone: string;
  currency: CurrencyCode;
  monthlyValueMinor: number; // integer minor units (e.g., kobo/cents)
  healthNote: string;
  healthState: 'Active' | 'Review' | 'Trial' | 'Attention';
  entitledModules: string[];
  autonomyMode: 'suggest_only' | 'draft_and_approve' | 'execute_approved' | 'auto_routine';
  createdAt: string;
}

export interface OrgMembership {
  id: string;
  organizationId: string;
  userId: string;
  roleKey: PlatformRoleKey;
  roleLabel: string;
  permissions: string[];
  status: 'active' | 'invited' | 'suspended';
}

export interface AgencyAssignment {
  id: string;
  agencyOrgId: string;
  clientOrgId: string;
  staffUserId: string;
  staffName: string;
  assignmentRole: string;
  relationshipType: 'managed' | 'advisory' | 'hybrid';
  status: 'active' | 'revoked';
}

export type PipelineStageName =
  | 'New Lead'
  | 'Contacted'
  | 'Qualified'
  | 'Consultation/Demo'
  | 'Proposal Sent'
  | 'Negotiation'
  | 'Won'
  | 'Lost'
  | 'Nurturing';

export interface CrmContact {
  id: string;
  organizationId: string;
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  company: string;
  position: string;
  country: string;
  city: string;
  leadSource: string;
  tags: string[];
  assignedOwnerName: string;
  consentStatus: 'opted_in' | 'unsubscribed' | 'pending';
  notes: string;
  sourceSystem?: string;
  sourceRecordId?: string;
  createdAt: string;
}

export interface OpportunityRecord {
  id: string;
  organizationId: string;
  contactId: string;
  contactName: string;
  contactEmail: string;
  contactPhone: string;
  title: string;
  interestedProduct: string;
  leadSource: string;
  qualificationStatus: 'pending' | 'qualified' | 'disqualified';
  leadScore: number;
  assignedOwnerName: string;
  stageName: PipelineStageName;
  nextFollowUp: string;
  nextAction: string;
  estimatedValueMinor: number;
  currency: CurrencyCode;
  objections?: string;
  notes?: string;
  createdAt: string;
}

export interface CrmActivity {
  id: string;
  organizationId: string;
  contactId?: string;
  opportunityId?: string;
  actorName: string;
  activityType: 'call' | 'email' | 'whatsapp' | 'meeting' | 'note' | 'task' | 'follow_up' | 'status_change';
  title: string;
  details: string;
  createdAt: string;
}

export interface TaskOrApproval {
  id: string;
  organizationId: string;
  organizationName: string;
  itemKind: 'task' | 'approval';
  category: string;
  title: string;
  description: string;
  assignedToName: string;
  dueLabel: string;
  priority: 'low' | 'medium' | 'high' | 'urgent';
  status: 'pending' | 'in_progress' | 'approved' | 'rejected' | 'completed';
  createdAt: string;
}

export interface MarketingCampaign {
  id: string;
  organizationId: string;
  name: string;
  channel: 'email' | 'whatsapp' | 'multi_channel';
  status: 'draft' | 'pending_approval' | 'approved' | 'scheduled' | 'active' | 'paused' | 'completed';
  audienceSegment: string;
  subjectOrTemplate: string;
  bodyContent: string;
  sentCount: number;
  deliveredCount: number;
  clicksOrReplies: number;
  createdAt: string;
}

export interface InboxMessage {
  id: string;
  direction: 'inbound' | 'outbound';
  senderName: string;
  body: string;
  deliveryStatus: 'pending_provider' | 'queued' | 'sent' | 'delivered' | 'read' | 'failed' | 'received';
  createdAt: string;
}

export interface InboxThread {
  id: string;
  organizationId: string;
  contactName: string;
  channel: 'whatsapp' | 'email' | 'instagram' | 'facebook';
  preview: string;
  status: 'open' | 'pending' | 'resolved' | 'opted_out';
  assignedToName: string;
  timeLabel: string;
  messages: InboxMessage[];
}

export type ContentPostStatus =
  | 'draft'
  | 'awaiting_approval'
  | 'approved'
  | 'scheduled'
  | 'publishing'
  | 'published'
  | 'manual_required'
  | 'failed'
  | 'cancelled';

export type ContentCreativeSource = 'none' | 'uploaded' | 'library' | 'ai_generated';

export interface ContentPost {
  id: string;
  organizationId: string;
  organizationName: string;
  contentPlanId?: string | null;
  platform: 'instagram' | 'facebook' | 'linkedin' | 'tiktok' | 'youtube' | 'x' | 'threads' | 'pinterest';
  format: 'static' | 'carousel' | 'video' | 'short' | 'story' | 'article';
  title: string;
  topic?: string;
  objective?: string;
  caption: string;
  hashtags: string[];
  creativeDirection?: string;
  ctaText?: string;
  targetDate?: string | null;
  suggestedTime?: string | null;
  timezone?: string;
  scheduledFor?: string | null;
  dayLabel: string;
  status: ContentPostStatus;
  creativeSource?: ContentCreativeSource;
  mediaAssetId?: string | null;
  mediaAssetIds?: string[];
  mediaUrls?: string[];
  mediaMimeType?: string | null;
  mediaKind?: 'image' | 'video' | null;
  mediaFileName?: string | null;
  targetAccountId?: string | null;
  targetAccountLabel?: string | null;
  /** Connected destinations selected in the central Content Studio composer. */
  targetAccounts?: SocialChannelTarget[];
  externalPostId?: string | null;
  publishedAt?: string | null;
  cancelledAt?: string | null;
  publishAttempts?: number;
  lastPublishError?: string | null;
  publishStatusDetail?: string | null;
  createdAt?: string;
  updatedAt?: string;
}

export interface ContentPlan {
  id: string;
  organizationId: string;
  title: string;
  campaignTheme: string;
  objective: string;
  targetAudience: string;
  tone: string;
  style: string;
  productsServices: string;
  promotionsOffers: string;
  topicsToAvoid: string;
  platforms: Array<ContentPost['platform']>;
  formats: Array<ContentPost['format']>;
  startDate: string;
  endDate: string;
  daysOfWeek: string[];
  timezone: string;
  clarifyingAnswers?: Record<string, string>;
  brainstormNotes?: ContentBrainstormResult | null;
  status: 'draft' | 'active' | 'archived';
  createdAt: string;
  updatedAt: string;
}

export interface ContentBrainstormResult {
  summary: string;
  brandGroundingUsed: string[];
  clarifyingQuestions: Array<{ id: string; question: string; placeholder?: string }>;
  contentPillars: Array<{ name: string; angle: string; sampleTopics: string[] }>;
  recommendedPostingCadence: string;
  modelUsed?: string;
}

export interface SocialChannelTarget {
  /** Stable provider account identifier, scoped to the current workspace. */
  id: string;
  platform: 'facebook' | 'instagram' | 'tiktok';
  label: string;
  username?: string | null;
  pageId: string;
  instagramBusinessAccountId?: string | null;
  canPublishDirectly: boolean;
  canUploadDraft?: boolean;
  /** Formats that the current DSP SMART adapter can actually publish to this channel. */
  supportedFormats: Array<ContentPost['format']>;
}

export interface AdCampaign {
  id: string;
  organizationId: string;
  organizationName: string;
  platform: 'meta_ads' | 'google_ads' | 'tiktok_ads' | 'linkedin_ads';
  campaignName: string;
  objective: string;
  dailyBudgetMinor: number;
  reportedSpendMinor: number;
  currency: CurrencyCode;
  trackedConversions: number;
  status: 'proposal' | 'pending_approval' | 'approved' | 'active' | 'paused' | 'rejected';
}

export type MetaDatePreset =
  | 'today'
  | 'yesterday'
  | 'last_7d'
  | 'last_30d'
  | 'this_month'
  | 'custom';

export interface MetaCampaignReportItem {
  id: string;
  name: string;
  objective: string | null;
  effectiveStatus: string;
  configuredStatus: string | null;
  budgetType: 'daily' | 'lifetime' | null;
  budgetAmount: number | null;
  startTime: string | null;
  stopTime: string | null;
  spend: number | null;
  impressions: number | null;
  reach: number | null;
  clicks: number | null;
  linkClicks: number | null;
  ctr: number | null;
  cpc: number | null;
  cpm: number | null;
  conversions: number | null;
  conversionValue: number | null;
}

export interface MetaReportingSummary {
  totalSpend: number | null;
  totalImpressions: number | null;
  totalReach: number | null;
  reachScope: 'aggregated_campaign_reach';
  reachLabel: string;
  totalClicks: number | null;
  totalLinkClicks: number | null;
  averageCtr: number | null;
  averageCpc: number | null;
  averageCpm: number | null;
  totalConversions: number | null;
  totalConversionValue: number | null;
}

export interface MetaReportingPagination {
  maxPages: number;
  campaignsPagesFetched: number;
  insightsPagesFetched: number;
  campaignsTruncated: boolean;
  insightsTruncated: boolean;
}

export interface MetaReportingResponse {
  organizationId: string;
  adAccount: {
    accountId: string;
    name: string;
    currency: string | null;
    timezone: string | null;
  };
  dateRange: {
    preset: MetaDatePreset;
    since: string | null;
    until: string | null;
  };
  summary: MetaReportingSummary;
  campaigns: MetaCampaignReportItem[];
  isTruncated: boolean;
  pagination: MetaReportingPagination;
  fetchedAt: string;
}

// =============================================================================
// PROGRAMMATIC DSP, PUBLISHER NETWORK & SUPPLY PARTNER TYPES (v3.0)
// =============================================================================

export type SupplyRoute = 'direct' | 'exchange' | 'direct_and_exchange';
export type BiddingStrategy = 'fixed_cpm' | 'max_cpm' | 'manual' | 'rule_based';
export type AdFormatKey =
  | 'display'
  | 'native'
  | 'in_app_display'
  | 'in_app_video'
  | 'web_video'
  | 'ctv'
  | 'audio'
  | 'dooh';

export interface ProgrammaticCampaign {
  id: string;
  organizationId: string;
  organizationName: string;
  name: string;
  objective: string;
  supplyRoute: SupplyRoute;
  biddingStrategy: BiddingStrategy;
  bidCpmMinor: number;
  budgetCeilingMinor: number;
  dailyCapMinor: number;
  spentMinor: number;
  currency: CurrencyCode;
  targetCountries: string[];
  allowedFormats: AdFormatKey[];
  frequencyCapPerDay: number;
  impressionsDelivered: number;
  clicksRecorded: number;
  trackedConversions: number;
  brandSafetyTier: 'strict' | 'standard';
  status: 'draft' | 'pending_approval' | 'approved' | 'delivering' | 'paused' | 'completed';
  createdAt: string;
}

export interface PublisherOrganization {
  id: string;
  name: string;
  marketCountry: string;
  currency: CurrencyCode;
  contactEmail: string;
  verificationStatus: 'pending_verification' | 'under_review' | 'verified' | 'rejected';
  payoutStatus: 'on_hold' | 'ready' | 'suspended';
  accruedEarningsMinor: number;
  propertiesCount: number;
  createdAt: string;
}

export interface PublisherProperty {
  id: string;
  publisherId: string;
  publisherName: string;
  domainOrBundle: string;
  propertyType: 'website' | 'mobile_app' | 'video_channel' | 'dooh_screen';
  marketCountry: string;
  verificationMethod: 'dns_txt' | 'html_meta' | 'ads_txt_file' | 'app_store_id';
  verificationStatus: 'pending' | 'verified' | 'rejected';
  adsTxtVerified: boolean;
  supportedFormats: AdFormatKey[];
  eligibility: 'eligible' | 'review' | 'blocked';
}

export interface PublisherPlacement {
  id: string;
  propertyId: string;
  propertyDomain: string;
  publisherName: string;
  placementCode: string;
  name: string;
  format: AdFormatKey;
  dimensions: string;
  floorPriceMinor: number;
  currency: CurrencyCode;
  status: 'pending_review' | 'approved' | 'paused';
}

export interface SupplyPartner {
  id: string;
  name: string;
  partnerType: 'ssp' | 'ad_exchange' | 'programmatic_network' | 'direct_publisher' | 'video_provider' | 'dooh_provider';
  integrationType: 'openrtb_2_5' | 'openrtb_2_6' | 'partner_api' | 'first_party_ad_server';
  markets: string[];
  currency: CurrencyCode;
  supportedFormats: AdFormatKey[];
  commercialTerms: string;
  healthStatus: 'healthy' | 'attention' | 'disconnected';
  timeoutMs: number;
  qpsLimit: number;
}

export interface WorkflowRule {
  id: string;
  organizationId: string;
  organizationName: string;
  name: string;
  description?: string;
  category: 'lead_management' | 'marketing' | 'client_operations' | 'finance';
  triggerEvent: string;
  actionSummary: string;
  version: number;
  isActive: boolean;
  executionCount: number;
  lastRunLabel: string;
  status: 'Active' | 'Paused' | 'Failed' | 'Draft' | 'Pending Approval' | 'Archived';
  lifecycleStatus?: AutomationLifecycleStatus;
  sourceType?: 'manual' | 'paddy_copilot' | 'template';
  definition?: AutomationDefinition;
  activeVersionId?: string | null;
  updatedAt?: string;
}

export interface IntegrationConnection {
  id: string;
  organizationId: string;
  providerKey: string;
  name: string;
  category: 'social' | 'messaging' | 'advertising' | 'ai' | 'data_automation';
  description: string;
  status: 'connected' | 'disconnected' | 'needs_setup' | 'expired';
  accountLabel?: string;
  lastSyncedAt?: string;
}

export interface FinanceTransaction {
  id: string;
  organizationId: string;
  organizationName: string;
  payerOrSubject: string;
  transactionType:
    | 'payment'
    | 'invoice'
    | 'refund'
    | 'agency_retainer'
    | 'saas_subscription'
    | 'advertiser_media_funding'
    | 'media_spend_cost'
    | 'publisher_earnings'
    | 'platform_fee';
  ledgerBucket: 'saas_agency' | 'advertiser_wallet' | 'publisher_payable' | 'platform_fee';
  amountMinor: number;
  currency: CurrencyCode;
  channel: string;
  reference: string;
  status: 'pending' | 'verified' | 'matched' | 'rejected' | 'refunded';
  recordedAt: string;
}

export interface StudentEnrollment {
  id: string;
  organizationId: string;
  studentName: string;
  email: string;
  programTitle: string;
  cohort: string;
  coachName: string;
  progressPercent: number;
  attendancePercent: number;
  status: 'onboarding' | 'active' | 'paused' | 'completed';
  amountPaidMinor: number;
}

export type TrialLifecycleState =
  | 'active_trial'
  | 'trial_ending_soon'
  | 'trial_expired'
  | 'grace_period'
  | 'read_only'
  | 'active'
  | 'past_due'
  | 'cancelled'
  | 'no_subscription';

export type ExpirationBehavior = 'read_only' | 'grace_period' | 'suspended';

export interface SubscriptionPlan {
  id: string;
  planKey: string;
  name: string;
  monthlyPriceMinor: number;
  annualPriceMinor: number;
  currency: CurrencyCode;
  summary: string;
  trialEnabled: boolean;
  isTrialDefaultEligible: boolean;
  trialDaysDefault: number;
  gracePeriodDays: number;
  expirationBehavior: ExpirationBehavior;
  isPublic: boolean;
  isActive: boolean;
  limits: {
    users: number;
    contacts: number;
    aiRequests: number;
    aiTokens: number;
    workflows: number;
    adAccounts: number;
    socialAccounts: number;
    goals: number;
    campaigns: number;
    storageMb: number;
  };
  entitledModules: string[];
  featureHighlights?: string[];
}

export type UsageMetricKey =
  | 'ai_requests'
  | 'ai_tokens'
  | 'seats'
  | 'workflows'
  | 'crm_contacts'
  | 'ad_accounts'
  | 'social_accounts'
  | 'goals'
  | 'campaigns'
  | 'storage_mb';

export interface UsageMetricMeter {
  metric: UsageMetricKey;
  label: string;
  used: number;
  limit: number;
  percent: number;
  warningTier: 0 | 50 | 80 | 100;
  unit?: string;
  /** Original plan allowance before emergency credit top-ups. */
  baseLimit?: number;
  /** Additional one-off capacity granted outside the subscription plan. */
  bonusLimit?: number;
}

export interface OrganizationUsageCounter {
  organizationId: string;
  periodStart: string;
  periodEnd: string;
  aiRequestsUsed: number;
  aiTokensUsed: number;
  activeSeats: number;
  connectedAdAccounts: number;
  connectedSocialAccounts: number;
  activeGoals: number;
  activeCampaigns: number;
  activeWorkflows: number;
  crmContactsCount: number;
  storageUsedMb: number;
  updatedAt: string;
}

export interface OrganizationSubscriptionRecord {
  id: string;
  organizationId: string;
  planId: string;
  planKey: string;
  planName: string;
  status: 'trial' | 'active' | 'past_due' | 'cancelled';
  billingCycle: 'trial' | 'monthly' | 'annual' | 'custom';
  lifecycleState: TrialLifecycleState;
  expirationBehavior: ExpirationBehavior;
  trialEligibilityVerified: boolean;
  trialStartsAt: string | null;
  trialEndsAt: string | null;
  trialGraceEndsAt: string | null;
  currentPeriodStart: string;
  currentPeriodEnd: string;
  readOnlyLockedAt: string | null;
  convertedAt: string | null;
  cancelAtPeriodEnd: boolean;
  seatsLimit: number;
  updatedAt: string;
}

export interface SubscriptionEventRecord {
  id: string;
  organizationId: string;
  subscriptionId: string;
  eventType:
    | 'trial_started'
    | 'trial_extended'
    | 'trial_converted'
    | 'trial_expired'
    | 'grace_period_started'
    | 'read_only_locked'
    | 'subscription_created'
    | 'subscription_activated'
    | 'plan_upgraded'
    | 'plan_downgraded'
    | 'renewed'
    | 'payment_succeeded'
    | 'payment_failed'
    | 'past_due'
    | 'cancel_scheduled'
    | 'cancelled'
    | 'reactivated';
  actorName: string;
  previousStatus?: string;
  newStatus?: string;
  planKey?: string;
  details: string;
  createdAt: string;
}

export interface InvoiceRecord {
  id: string;
  organizationId: string;
  organizationName: string;
  subscriptionId?: string;
  contractId?: string;
  projectId?: string;
  invoiceNumber: string;
  billingCycle: 'trial' | 'monthly' | 'quarterly' | 'annual' | 'custom' | 'one_time';
  status: 'draft' | 'open' | 'paid' | 'void' | 'uncollectible' | 'refunded';
  currency: CurrencyCode;
  subtotalMinor: number;
  taxMinor: number;
  discountMinor: number;
  totalMinor: number;
  amountPaidMinor: number;
  issuedAt: string;
  dueAt: string;
  paidAt: string | null;
  description: string;
}

export interface PaymentTransactionRecord {
  id: string;
  organizationId: string;
  organizationName: string;
  subscriptionId?: string;
  invoiceId?: string;
  provider: string;
  providerReference: string;
  paymentMethod: string;
  currency: CurrencyCode;
  amountMinor: number;
  status: 'pending' | 'processing' | 'succeeded' | 'failed' | 'refunded' | 'disputed';
  paidAt: string | null;
  createdAt: string;
}

export interface PlatformAdminSettings {
  defaultTrialDays: number;
  defaultTrialPlanKey: string;
  trialEndingSoonThresholdDays: number;
  defaultGracePeriodDays: number;
  defaultExpirationBehavior: ExpirationBehavior;
  warningThresholds: number[];
  trialDefaultLimits: {
    aiRequests: number;
    aiTokens: number;
    seats: number;
    workflows: number;
    crmContacts: number;
    adAccounts: number;
    socialAccounts: number;
    goals: number;
    campaigns: number;
    storageMb: number;
  };
  trialDefaultModules: string[];
  trialAbuseControls: {
    oneTrialPerOrg: boolean;
    blockDuplicateEmailDomains: boolean;
    requireVerifiedEmail: boolean;
    maxTrialsPerDomain: number;
  };
  liveAdSpendNotice: string;
  updatedAt: string;
  updatedBy: string;
}

export type PlatformTeamRole =
  | 'super_admin'
  | 'platform_admin'
  | 'dsp_operations'
  | 'dsp_account_lead'
  | 'dsp_support'
  | 'dsp_finance';

export interface PlatformTeamMemberRecord {
  id: string;
  userId: string;
  fullName: string;
  email: string;
  avatarInitials: string;
  platformRole: PlatformTeamRole;
  department: string;
  isActive: boolean;
  grantedBy: string;
  grantedAt: string;
}

export interface DspProjectTask {
  id: string;
  projectId: string;
  title: string;
  milestoneName?: string;
  description: string;
  assigneeName: string;
  dueDate: string;
  priority: 'low' | 'medium' | 'high' | 'urgent';
  status: 'todo' | 'in_progress' | 'review' | 'completed' | 'blocked';
  isMilestone: boolean;
  createdAt: string;
}

export interface DspProject {
  id: string;
  organizationId: string | null;
  organizationName: string;
  projectCode: string;
  name: string;
  projectType: 'internal_academy' | 'client_managed' | 'hybrid_retainer' | 'programmatic_launch';
  status: 'planning' | 'active' | 'in_review' | 'paused' | 'completed' | 'archived';
  projectManagerUserId: string;
  projectManagerName: string;
  assignedTeam: { userId: string; fullName: string; roleInProject: string }[];
  servicesDelivered: string[];
  linkedCampaignCount: number;
  currency: CurrencyCode;
  budgetMinor: number;
  expenditureMinor: number;
  startDate: string;
  targetEndDate: string;
  performanceSummary: {
    leadsGenerated: number;
    roiLabel: string;
    deliverablesCompleted: number;
    deliverablesTotal: number;
  };
  notes: string;
  tasks: DspProjectTask[];
  createdAt: string;
}

export interface AdminWorkspaceAccessLog {
  id: string;
  adminUserId: string;
  adminName: string;
  targetOrganizationId: string;
  targetOrganizationName: string;
  projectId?: string | null;
  accessMode: 'support_review' | 'project_delivery' | 'compliance_audit';
  reason: string;
  startedAt: string;
  expiresAt: string;
  revokedAt: string | null;
}

export interface OrgBillingSummary {
  organizationId: string;
  organizationName: string;
  subscription: OrganizationSubscriptionRecord | null;
  plan: SubscriptionPlan | null;
  lifecycleState: TrialLifecycleState;
  isReadOnly: boolean;
  dataPreserved: boolean;
  daysRemaining: number | null;
  graceDaysRemaining: number | null;
  trialEligible: boolean;
  trialEligibilityReason: string;
  meters: UsageMetricMeter[];
  highestWarningTier: 0 | 50 | 80 | 100;
  activeWarnings: UsageMetricMeter[];
  liveAdSpendNotice: string;
  recentEvents: SubscriptionEventRecord[];
  invoices: InvoiceRecord[];
}

export interface DataImportJob {
  id: string;
  destinationOrgId: string;
  sourceType: 'csv' | 'json' | 'supabase_connector';
  sourceLabel: string;
  targetTable: string;
  behavior: 'insert_new' | 'skip_duplicates' | 'update_matched';
  status: 'completed' | 'failed' | 'rolled_back';
  totalRows: number;
  insertedRows: number;
  skippedDuplicates: number;
  failedRows: number;
  createdAt: string;
}

export interface AiExecutionLog {
  id: string;
  conversationId?: string | null;
  scope?: 'platform' | 'organization';
  organizationId: string | null;
  userId: string;
  userName: string;
  agentKey: string;
  promptSummary: string;
  responseText: string;
  proposedAction?: {
    toolName: string;
    description: string;
    requiresApproval: boolean;
    payload: Record<string, unknown>;
  };
  approvalStatus: 'not_required' | 'pending' | 'approved' | 'rejected' | 'executed' | 'failed';
  modelUsed: string;
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
  estimatedCostUsd?: number;
  errorMessage?: string | null;
  createdAt: string;
}

export interface AiConversation {
  id: string;
  scope: 'platform' | 'organization';
  organizationId: string | null;
  userId: string;
  agentKey: string;
  title: string;
  createdAt: string;
  updatedAt: string;
}

export interface AiChatMessage {
  id: string;
  conversationId: string;
  scope: 'platform' | 'organization';
  organizationId: string | null;
  userId?: string | null;
  role: 'user' | 'assistant' | 'system' | 'tool';
  agentKey: string;
  content: string;
  modelUsed?: string | null;
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
  estimatedCostUsd?: number;
  toolCalls?: Array<{ name: string; summary: string }>;
  proposedAction?: {
    toolName: string;
    description: string;
    requiresApproval: boolean;
    payload: Record<string, unknown>;
  } | null;
  approvalStatus?: 'not_required' | 'pending' | 'approved' | 'rejected' | 'executed' | 'failed';
  createdAt: string;
}

export interface ScheduledReportConfig {
  id: string;
  organizationId: string;
  reportType: string;
  cadence: 'daily' | 'weekly' | 'monthly';
  recipientEmail: string;
  isActive: boolean;
  lastSentAt?: string | null;
  createdAt: string;
}

export interface SystemDiagnosticTableStatus {
  table: string;
  exists: boolean;
  rowCount: number | null;
  error?: string;
}

export interface SystemDiagnostics {
  checkedAt: string;
  supabaseConfigured: boolean;
  serviceRoleConfigured: boolean;
  databaseConnected: boolean;
  openaiConfigured: boolean;
  openaiModel: string;
  missingTables: string[];
  migrationRequired: boolean;
  tables: SystemDiagnosticTableStatus[];
  rateLimitPolicy: string;
}

export interface AuditLogEntry {
  id: string;
  organizationId: string | null;
  actorName: string;
  action: string;
  entityType: string;
  entityId?: string;
  details: string;
  createdAt: string;
}

export type NavSectionKey =
  | 'contracts'
  | 'dashboard'
  | 'clients'
  | 'crm'
  | 'engagement'
  | 'email_marketing'
  | 'intelligence'
  | 'staff_portal'
  | 'marketing'
  | 'content'
  | 'ads'
  | 'inbox'
  | 'programmatic'
  | 'publishers'
  | 'inventory'
  | 'supply'
  | 'ai'
  | 'ai_video'
  | 'automation'
  | 'students'
  | 'finance'
  | 'integrations'
  | 'imports'
  | 'team'
  | 'billing'
  | 'upgrade'
  | 'reports'
  | 'settings'
  | 'platform_admin';

// =============================================================================
// PADDY AI CAMPAIGN ARCHITECT & CREATIVE STUDIO TYPES
// =============================================================================

export type BrandAssetRole =
  | 'product_photo'
  | 'service_photo'
  | 'staff_photo'
  | 'testimonial_photo'
  | 'spokesperson_photo'
  | 'logo_primary'
  | 'logo_secondary'
  | 'marketing_example'
  | 'reference_design'
  | 'packaging'
  | 'location_photo'
  | 'video'
  | 'ai_generated'
  | 'composited_final'
  | 'supporting_media';

export type CreativeApprovalStatus =
  | 'draft'
  | 'generation_pending'
  | 'generated'
  | 'ready_for_review'
  | 'revision_requested'
  | 'approved'
  | 'rejected'
  | 'selected_for_campaign'
  | 'published';

export type CampaignBlueprintStatus =
  | 'draft'
  | 'ai_planning'
  | 'ready_for_review'
  | 'revision_requested'
  | 'approved'
  | 'ready_for_launch'
  | 'publishing'
  | 'live'
  | 'failed'
  | 'paused'
  | 'rejected';

export interface BrandProductService {
  id: string;
  name: string;
  description: string;
  priceLabel?: string;
  category?: string;
  url?: string;
  keyBenefits?: string[];
}

export interface BrandColorPalette {
  primary: string;
  secondary: string;
  accent: string;
  background: string;
  text: string;
}

export interface BrandTypography {
  headingFont: string;
  bodyFont: string;
  styleNotes?: string;
}

export interface BrandCreativeMemory {
  preferredHooks: string[];
  preferredLayouts: string[];
  approvedNotes: string[];
  rejectedPatterns: string[];
  updatedAt: string | null;
}

export interface OrganizationBrandProfile {
  organizationId: string;
  businessName: string;
  industry: string;
  description: string;
  website: string;
  productsServices: BrandProductService[];
  locationsServiceAreas: string[];
  usps: string[];
  competitiveAdvantages: string[];
  targetCustomers: string;
  brandPositioning: string;
  businessObjectives: string[];
  primaryLogoAssetId: string | null;
  secondaryLogoAssetId: string | null;
  brandColors: BrandColorPalette;
  brandTypography: BrandTypography;
  brandGuidelines: string;
  toneOfVoice: string;
  visualPreferences: string;
  photographyPreferences: string;
  prohibitedStyles: string[];
  verifiedFacts: Record<string, string | string[]>;
  creativeMemory: BrandCreativeMemory;
  approvedBy: string | null;
  approvedAt: string | null;
  updatedAt: string;
}

export interface BrandCreativeAsset {
  id: string;
  organizationId: string;
  campaignBlueprintId: string | null;
  creativeId: string | null;
  assetRole: BrandAssetRole;
  category: string;
  tags: string[];
  title: string;
  fileName: string;
  mimeType: string;
  fileSizeBytes: number;
  width: number | null;
  height: number | null;
  aspectRatio: string | null;
  /** Logical storage marker (for example "r2-primary" or a legacy Supabase bucket). */
  storageBucket?: string | null;
  storagePath: string;
  fileUrl: string;
  generationPrompt: string | null;
  creativeSpec: PaddyCreativeSpec | null;
  referenceAssetIds: string[];
  generationProvider: string | null;
  generationModel: string | null;
  parentAssetId: string | null;
  versionNumber: number;
  approvalStatus: CreativeApprovalStatus;
  reviewNotes: string | null;
  approvedBy: string | null;
  approvedAt: string | null;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PaddyCampaignBrief {
  campaignGoal: string;
  productOrService: string;
  targetLocation: string;
  budgetAmount: number;
  budgetType: 'daily' | 'lifetime';
  currency: string;
  durationDays: number;
  startDate?: string;
  endDate?: string;
  offerOrHook: string;
  ctaPreference: string;
  destinationUrl: string;
  landingPageNotes?: string;
  specialNotes?: string;
  specialAdCategory: 'NONE' | 'HOUSING' | 'EMPLOYMENT' | 'CREDIT' | 'ISSUES_ELECTIONS_POLITICS';
  funnelStage: 'awareness' | 'consideration' | 'conversion' | 'retention' | 'full_funnel';
  targetFormats: Array<'1:1' | '4:5' | '9:16' | '1.91:1'>;
  selectedReferenceAssetIds: string[];
}

export interface PaddyFollowUpQuestion {
  id: string;
  question: string;
  whyNeeded: string;
  fieldKey: string;
  required: boolean;
}

export interface PaddyAudiencePersona {
  name: string;
  summary: string;
  painPoints: string[];
  motivations: string[];
  objections: string[];
  messagingAngle: string;
}

export interface PaddyMetaTargetingSpec {
  geoLocations: Array<{ type: 'country' | 'region' | 'city'; name: string; key?: string; radiusKm?: number }>;
  ageMin: number;
  ageMax: number;
  genders: Array<'all' | 'male' | 'female'>;
  languages: string[];
  interests: Array<{ id?: string; name: string; verifiedWithMeta?: boolean }>;
  behaviors: string[];
  demographics: string[];
  customAudiencesNote: string;
  lookalikeNote: string;
  exclusions: string[];
  broadVsDetailedRationale: string;
  specialAdCategoryComplianceNote: string;
}

export interface PaddyAdSetPlan {
  key: string;
  name: string;
  funnelRole: string;
  budgetSharePercent: number;
  dailyBudgetAmount: number;
  optimizationGoal: string;
  billingEvent: 'IMPRESSIONS' | 'LINK_CLICKS';
  bidStrategy: string;
  conversionEvent: string;
  placementsMode: 'advantage_plus' | 'manual';
  targetingAutomationMode?: 'advantage_plus_audience' | 'original_manual_audience';
  publisherPlatforms: Array<'facebook' | 'instagram' | 'audience_network' | 'messenger'>;
  facebookPositions: string[];
  instagramPositions: string[];
  targeting: PaddyMetaTargetingSpec;
}

export interface PaddyCreativeSpec {
  visualConceptDescription: string;
  subjectFocus: string;
  environmentBackground: string;
  lightingMood: string;
  colorPalette: string[];
  compositionFraming: string;
  aspectRatio: '1:1' | '4:5' | '9:16' | '1.91:1';
  dimensions: string;
  referenceAssetsToPreserve: string[];
  brandElementsToInclude: string[];
  safeZonesForTextOverlay: string;
  textOverlayGuidance: string;
  adCopyAlignment: string;
  ctaAlignment: string;
  targetAudiencePersona: string;
  platformPlacementNotes: string;
}

export interface PaddyCreativeOverlayConfig {
  showHeadline: boolean;
  showSubheadline: boolean;
  showCta: boolean;
  showLogo: boolean;
  showSafeZones: boolean;
  headlineText: string;
  subheadlineText: string;
  ctaText: string;
  position: 'bottom' | 'top' | 'center_lower';
  logoPosition: 'top_left' | 'top_right' | 'bottom_right';
  accentColor: string;
  textColor: string;
  scrimOpacity: number;
}

export interface PaddyCampaignCreative {
  id: string;
  organizationId: string;
  campaignBlueprintId: string;
  conceptKey: string;
  conceptName: string;
  creativeFormat: 'single_image' | 'vertical_story_reel' | 'landscape_link' | 'carousel_card';
  intendedAudience: string;
  placementRecommendation: string;
  aspectRatio: '1:1' | '4:5' | '9:16' | '1.91:1';
  dimensions: string;
  creativeSpec: PaddyCreativeSpec;
  generationPrompt: string;
  referenceAssetIds: string[];
  referenceAssetsUsed: string[];
  headline: string;
  primaryText: string;
  description: string;
  ctaType: string;
  ctaLabel: string;
  destinationUrl: string;
  overlayConfig: PaddyCreativeOverlayConfig;
  baseAssetId: string | null;
  baseAssetUrl: string | null;
  finalAssetId: string | null;
  finalAssetUrl: string | null;
  versionNumber: number;
  status: CreativeApprovalStatus;
  selectedForCampaign: boolean;
  reviewComment: string | null;
  approvedBy: string | null;
  approvedAt: string | null;
  metaImageHash: string | null;
  metaCreativeId: string | null;
  metaAdId: string | null;
  createdAt: string;
  updatedAt: string;
}

export type CampaignSectionKey =
  | 'overview'
  | 'strategy'
  | 'conversion'
  | 'audiences'
  | 'budget'
  | 'placements'
  | 'creative_concepts'
  | 'ad_copy'
  | 'creatives'
  | 'tracking';

export interface PaddySectionReviewState {
  status: 'ai_recommended' | 'human_edited' | 'approved' | 'revision_requested';
  note?: string;
  updatedBy?: string;
  updatedAt?: string;
}

export interface PaddyAiBlueprintData {
  overview: {
    campaignName: string;
    metaObjective: string;
    buyingType: 'AUCTION';
    specialAdCategories: string[];
    summary: string;
    factVsRecommendationNote: string;
  };
  strategy: {
    funnelArchitecture: string;
    positioningAngle: string;
    recommendedFormats: string[];
    kpiBenchmarks: Array<{ metric: string; target: string; rationale: string }>;
  };
  conversion: {
    conversionLocation: 'WEBSITE' | 'MESSAGING' | 'LEAD_FORM' | 'APP';
    conversionEvent: string;
    pixelOrDatasetId: string | null;
    pageId: string | null;
    attributionSetting: string;
    landingPageCheck: string;
  };
  audiences: {
    personas: PaddyAudiencePersona[];
    adSets: PaddyAdSetPlan[];
  };
  budget: {
    budgetLevel: 'CBO' | 'ABO';
    budgetType: 'daily' | 'lifetime';
    totalBudgetAmount: number;
    dailyBudgetAmount: number;
    currency: string;
    durationDays: number;
    bidStrategy: string;
    scheduleNotes: string;
  };
  placements: {
    mode: 'advantage_plus' | 'manual';
    rationale: string;
    selectedPlacements: string[];
    advantagePlusCreativeEnhancements?: boolean;
  };
  creativeConcepts: Array<{
    conceptKey: string;
    conceptName: string;
    archetype?: CreativeConceptArchetype;
    hook?: string;
    customerMotivation?: string;
    angle: string;
    intendedAudience: string;
    placementRecommendation: string;
    recommendedAspectRatios: Array<'1:1' | '4:5' | '9:16' | '1.91:1'>;
    recommendedReferenceAssetIds: string[];
    creativeSpec: PaddyCreativeSpec;
    generationPrompt: string;
  }>;
  adCopy: {
    variants: Array<{
      conceptKey: string;
      primaryText: string;
      headline: string;
      description: string;
      ctaType: string;
      ctaLabel: string;
      destinationUrl: string;
    }>;
  };
  tracking: {
    utmSource: string;
    utmMedium: string;
    utmCampaign: string;
    utmContentTemplate: string;
    attributionReadiness: string;
    launchChecklist: string[];
  };
  andromedaReadiness?: AndromedaReadinessReport;
}

export interface PaddyCampaignBlueprint {
  id: string;
  organizationId: string;
  linkedAdCampaignId: string | null;
  adAccountId: string | null;
  title: string;
  status: CampaignBlueprintStatus;
  briefInput: PaddyCampaignBrief;
  followUpQuestions: PaddyFollowUpQuestion[];
  followUpAnswers: Record<string, string>;
  verifiedFactsUsed: string[];
  assumptionsNotes: string[];
  aiBlueprint: PaddyAiBlueprintData;
  humanOverrides: Record<string, any>;
  sectionReviews: Partial<Record<CampaignSectionKey, PaddySectionReviewState>>;
  approvalHash: string | null;
  createdBy: string | null;
  reviewedBy: string | null;
  modifiedBy: string | null;
  approvedBy: string | null;
  approvedAt: string | null;
  launchAuthorizedBy: string | null;
  launchAuthorizedAt: string | null;
  idempotencyKey: string | null;
  metaIds: {
    campaignId?: string;
    adSetIds?: string[];
    creativeIds?: string[];
    adIds?: string[];
    imageHashes?: Record<string, string>;
  };
  launchResult: {
    status?: string;
    message?: string;
    launchedAt?: string;
    activatedAt?: string;
    steps?: Array<{ step: string; status: 'ok' | 'failed' | 'rolled_back'; detail: string }>;
  } | null;
  creatives: PaddyCampaignCreative[];
  createdAt: string;
  updatedAt: string;
}

export interface PaddyApprovalEvent {
  id: string;
  organizationId: string;
  campaignBlueprintId: string | null;
  creativeId: string | null;
  actorUserId: string | null;
  actorName: string;
  eventType: string;
  details: string;
  metadata: Record<string, any>;
  createdAt: string;
}

export interface MetaExecutionCapabilities {
  connected: boolean;
  adAccountId: string | null;
  adAccountLabel: string | null;
  currency: string | null;
  timezone: string | null;
  pixels: Array<{
    id: string;
    name: string;
    lastFiredTime?: string | null;
    isUnavailable?: boolean;
    creationTime?: string | null;
    dataUseSetting?: string | null;
  }>;
  pages: Array<{ id: string; name: string }>;
  capiStatus?: 'detected' | 'pixel_only_or_unverified' | 'not_configured';
  warnings: string[];
}

// =============================================================================
// DSP SMART — ANDROMEDA READINESS & AD INTELLIGENCE ENGINE TYPES
// =============================================================================

export type CreativeConceptArchetype =
  | 'product_focused'
  | 'problem_solution'
  | 'lifestyle'
  | 'educational'
  | 'testimonial_verified'
  | 'demonstration'
  | 'offer_led_verified'
  | 'brand_trust'
  | 'founder_expert_led'
  | 'customer_experience';

export interface CreativeDiversityProfile {
  recommendedConceptCount: number;
  budgetTier: 'starter_learning' | 'growth_testing' | 'scale_portfolio';
  scalingRationale: string;
  archetypesCovered: CreativeConceptArchetype[];
  uniqueHooksCount: number;
  uniqueVisualDirectionsCount: number;
  uniqueFormatsCount: number;
  nearDuplicateWarnings: string[];
  diversityStatus: 'strong' | 'moderate' | 'needs_expansion';
}

export interface AdvantagePlusEvaluation {
  advantagePlusAudienceRecommended: boolean;
  advantagePlusAudienceMode: 'advantage_plus_audience' | 'original_manual_audience';
  advantagePlusPlacementsRecommended: boolean;
  advantagePlusCampaignBudgetRecommended: boolean;
  advantagePlusCreativeEnhancementsRecommended: boolean;
  automatedBiddingStrategy: string;
  comparisonRows: Array<{
    capability: string;
    automatedOption: string;
    manualOption: string;
    recommended: 'automated' | 'manual' | 'hybrid';
    rationale: string;
  }>;
  specialAdCategoryImpact: string;
  audienceMixSummary: string;
}

export type OptimizationEventTier =
  | 'actual_revenue_value'
  | 'qualified_crm_purchase'
  | 'qualified_appointment_or_lead'
  | 'standard_pixel_lead'
  | 'landing_page_views_or_clicks'
  | 'impressions_awareness';

export interface ConversionSignalAssessment {
  pixelConfigured: boolean;
  pixelId: string | null;
  conversionsApiStatus: 'verified_active' | 'unverified_or_pixel_only' | 'missing';
  datasetConfigured: boolean;
  deduplicationReadiness: 'ready' | 'needs_event_id_setup' | 'not_applicable';
  landingPageStatus: 'verified_url_present' | 'missing_or_unverified';
  crmIntegrationStatus: 'active_with_outcomes' | 'connected_no_attributed_leads' | 'not_used';
  crmSummary: {
    totalContacts: number;
    totalOpportunities: number;
    qualifiedLeads: number;
    wonDealsCount: number;
    wonRevenueMinor: number;
    currency: string;
  };
  funnelSignalLadder: Array<{
    level: 'impressions' | 'clicks' | 'leads' | 'qualified_leads' | 'appointments' | 'purchases' | 'actual_revenue';
    label: string;
    available: boolean;
    evidence: string;
  }>;
  recommendedOptimizationEvent: string;
  optimizationTier: OptimizationEventTier;
  honestLimitationNotice: string;
  actionItems: string[];
}

export type AndromedaDimensionKey =
  | 'creative_diversity'
  | 'creative_asset_quality'
  | 'meaningful_concepts_count'
  | 'audience_strategy'
  | 'advantage_plus_suitability'
  | 'conversion_tracking_readiness'
  | 'campaign_objective_alignment'
  | 'budget_suitability'
  | 'placement_compatibility'
  | 'measurement_readiness';

export interface AndromedaReadinessDimension {
  key: AndromedaDimensionKey;
  label: string;
  status: 'ready' | 'needs_improvement' | 'missing';
  scoreOutOf10: number;
  summary: string;
  reason: string;
  recommendedAction: string;
}

export interface AndromedaReadinessReport {
  assessmentLabel: string;
  disclaimer: string;
  generatedAt: string;
  internalReadinessPercent: number;
  overallStatus: 'ready' | 'needs_improvement' | 'incomplete';
  creativeDiversity: CreativeDiversityProfile;
  advantagePlus: AdvantagePlusEvaluation;
  conversionSignals: ConversionSignalAssessment;
  dimensions: AndromedaReadinessDimension[];
  whatIsReady: string[];
  whatNeedsImprovement: string[];
  whatIsMissing: string[];
  recommendedActions: Array<{
    priority: 'high' | 'medium' | 'low';
    action: string;
    reason: string;
    requiresHumanApproval: boolean;
  }>;
}

export interface MetaAdCreativePerformanceItem {
  adId: string;
  adName: string;
  adSetId: string | null;
  adSetName: string | null;
  campaignId: string | null;
  campaignName: string | null;
  effectiveStatus: string;
  spend: number | null;
  impressions: number | null;
  reach: number | null;
  frequency: number | null;
  linkClicks: number | null;
  ctr: number | null;
  cpc: number | null;
  cpm: number | null;
  conversions: number | null;
  costPerConversion: number | null;
  conversionValue: number | null;
  roas: number | null;
  placementBreakdown?: Array<{
    publisherPlatform: string;
    platformPosition: string;
    spend: number | null;
    impressions: number | null;
    ctr: number | null;
    conversions: number | null;
  }>;
  linkedPaddyCreativeId: string | null;
  linkedBlueprintId: string | null;
  linkedConceptKey: string | null;
  linkedConceptName: string | null;
  linkedArchetype: CreativeConceptArchetype | null;
  linkedAssetId: string | null;
  fatigueStatus: 'healthy' | 'watch_frequency' | 'fatigue_risk' | 'insufficient_data';
  fatigueReason: string | null;
}

export interface MetaCreativePerformanceResponse {
  organizationId: string;
  adAccountId: string;
  currency: string | null;
  dateRange: { preset: MetaDatePreset; since: string | null; until: string | null };
  isTruncated: boolean;
  ads: MetaAdCreativePerformanceItem[];
  paddyIntelligence: {
    highPerformingConcepts: string[];
    lowPerformingConcepts: string[];
    fatigueWarnings: string[];
    placementInsights: string[];
    dataLimitations: string[];
  };
  fetchedAt: string;
}

export interface ContinuousLearningInsights {
  organizationId: string;
  analyzedAt: string;
  campaignsAnalyzed: number;
  adsAnalyzed: number;
  crmQualifiedRatePercent: number | null;
  winningConcepts: Array<{ title: string; evidence: string }>;
  underperformingPatterns: Array<{ title: string; evidence: string }>;
  placementFindings: string[];
  audienceAndBudgetFindings: string[];
  proposedNextCampaignActions: Array<{
    title: string;
    rationale: string;
    targetSection: string;
    requiresHumanApproval: true;
  }>;
  modelUsed: string;
}

// =============================================================================
// BUSINESS INTELLIGENCE: OKR EXECUTION, STAFF PORTAL & PERFORMANCE APPRAISALS
// =============================================================================

export type BiAiExecutionMode = 'evidence_based' | 'forecast';
export type BaselineStatus = 'measured' | 'unknown' | 'forecast';
export type DeliverableExecutionStatus =
  | 'pending'
  | 'completed'
  | 'partially_completed'
  | 'not_completed'
  | 'blocked';
export type DeliverableReviewStatus =
  | 'unreported'
  | 'submitted_for_review'
  | 'approved'
  | 'returned_for_correction';

export type StaffModuleKey =
  | 'content'
  | 'crm'
  | 'engagement'
  | 'marketing'
  | 'ads'
  | 'inbox'
  | 'automation'
  | 'reports'
  | 'intelligence'
  | 'students'
  | 'programmatic'
  | 'finance'
  | 'contracts';

export type StaffAccessLevel = 'viewer' | 'contributor' | 'operator' | 'manager';

export type StaffCapability =
  | 'view'
  | 'create'
  | 'edit'
  | 'submit_for_review'
  | 'approve'
  | 'publish'
  | 'delete'
  | 'export'
  | 'reply'
  | 'manage';

export interface StaffWorkspaceAssignment {
  id: string;
  organizationId: string;
  staffId: string;
  projectId: string | null;
  projectName?: string | null;
  moduleKey: StaffModuleKey;
  accessLevel: StaffAccessLevel;
  capabilities: StaffCapability[];
  status: 'active' | 'suspended' | 'revoked';
  startsAt: string;
  expiresAt: string | null;
  notes: string;
  assignedBy: string | null;
  revokedAt: string | null;
  createdAt: string;
  updatedAt?: string;
}

export interface StaffProjectSummary {
  id: string;
  organizationId: string | null;
  projectCode: string;
  name: string;
  projectType: string;
  status: string;
  startDate: string | null;
  targetEndDate: string | null;
}

export interface StaffTaskComment {
  id: string;
  authorId: string;
  authorName: string;
  body: string;
  createdAt: string;
}

export interface StaffPortalTask {
  id: string;
  organizationId: string;
  itemKind: 'task' | 'approval';
  category: string;
  title: string;
  description: string;
  assignedTo: string | null;
  assignedStaffId: string | null;
  projectId: string | null;
  projectName?: string | null;
  moduleKey: StaffModuleKey | null;
  linkedDeliverableId: string | null;
  relatedEntityType: string | null;
  relatedEntityId: string | null;
  dueAt: string | null;
  priority: 'low' | 'medium' | 'high' | 'urgent';
  status: 'pending' | 'in_progress' | 'ready_for_review' | 'changes_requested' | 'approved' | 'rejected' | 'completed';
  reviewStatus: string;
  staffNotes: string;
  reviewFeedback: string;
  evidenceItems: Array<{ title: string; url?: string; notes?: string }>;
  comments: StaffTaskComment[];
  submittedAt: string | null;
  reviewedAt: string | null;
  createdAt: string;
}

export interface StaffActivityLogEntry {
  id: string;
  organizationId: string;
  staffId: string | null;
  actorUserId: string | null;
  action: string;
  moduleKey: string | null;
  projectId: string | null;
  entityType: string | null;
  entityId: string | null;
  summary: string;
  metadata?: Record<string, unknown>;
  createdAt: string;
}

export interface StaffProfileRecord {
  id: string;
  organizationId: string;
  authUserId: string | null;
  firstName: string;
  lastName: string;
  fullName: string;
  username: string;
  email: string;
  phone: string;
  department: string;
  jobTitle: string;
  staffCode: string | null;
  employmentStatus: 'active' | 'invited' | 'on_leave' | 'suspended' | 'deactivated';
  roleKey: 'client_owner' | 'client_admin' | 'client_manager' | 'client_staff';
  managerStaffId: string | null;
  startDate: string | null;
  avatarUrl: string | null;
  dailySuccessThreshold: number;
  inviteStatus: 'pending' | 'invited' | 'active' | 'expired' | 'revoked' | 'deactivated';
  lastInvitedAt: string | null;
  passwordSetupRequired: boolean;
  bio?: string;
  timezone?: string;
  notificationPreferences?: { tasks?: boolean; deliverables?: boolean; reviews?: boolean };
  lastActiveAt?: string | null;
  suspendedAt?: string | null;
  suspendedReason?: string | null;
  createdAt: string;
}

export interface BiEvidenceSummary {
  evidenceMode: BiAiExecutionMode;
  hasSufficientHistoricalData: boolean;
  modulesAnalyzed: string[];
  metricsAvailable: Array<{ label: string; value: string; source: string }>;
  metricsUnavailable: string[];
  assumptionsMade: string[];
  additionalInformationRequired: string[];
  forecastLabel?: string | null;
  modeReason?: string;
  erroredSources?: Array<{ source: string; message: string }>;
  sourceStatus?: Array<{
    module: string;
    source: string;
    status: 'verified' | 'insufficient' | 'empty' | 'error';
    recordCount: number;
    recentRecordCount?: number;
    detail: string;
  }>;
}

export interface BiForecastData {
  forecastLabel: string;
  confidenceLevel: 'low' | 'medium' | 'high';
  proposedBaselineAssumptions: string[];
  expectedTargetRange: string;
  estimatedDailyActivityRequirements: string[];
  estimatedWeeklyMilestones: Array<{ week: number; milestone: string; targetMetric: string }>;
  requiredResources: string[];
  majorRisks: string[];
  dataRequiredToImproveAccuracy: string[];
}

export interface OkrObjective {
  id: string;
  organizationId: string;
  goalId: string;
  title: string;
  description: string;
  timeframeLabel: string;
  startsOn: string | null;
  dueOn: string | null;
  status: 'draft' | 'active' | 'at_risk' | 'completed' | 'paused';
  aiGenerated: boolean;
  evidenceMode: BiAiExecutionMode;
  evidenceSummary: BiEvidenceSummary;
  forecastAssumptions: BiForecastData | null;
  approvedBy: string | null;
  approvedAt: string | null;
  createdAt: string;
}

export interface OkrKeyResult {
  id: string;
  organizationId: string;
  goalId: string;
  objectiveId: string;
  title: string;
  description: string;
  baselineValue: number | null;
  baselineStatus: BaselineStatus;
  targetValue: number;
  currentValue: number;
  unit: string;
  measurementMethod: string;
  dataSource: string;
  reportingFrequency: 'daily' | 'weekly' | 'monthly';
  startsOn: string | null;
  dueOn: string | null;
  ownerStaffId: string | null;
  supportingStaffIds: string[];
  progressPercent: number;
  status: 'draft' | 'on_track' | 'at_risk' | 'behind' | 'achieved' | 'paused';
  planApprovalStatus: 'draft' | 'approved';
}

export interface OkrKpi {
  id: string;
  organizationId: string;
  goalId: string;
  keyResultId: string;
  name: string;
  description: string;
  unit: string;
  baselineValue: number | null;
  baselineStatus: BaselineStatus;
  targetValue: number;
  currentValue: number;
  reportingFrequency: 'daily' | 'weekly' | 'monthly';
  ownerStaffId: string | null;
  measurementSourceType: 'system_crm' | 'system_finance' | 'system_ads' | 'system_content' | 'manual_reported';
  measurementQueryKey: string | null;
  successThreshold: number;
  lastSyncedAt: string | null;
}

export interface DailyDeliverable {
  id: string;
  organizationId: string;
  goalId: string;
  objectiveId: string | null;
  keyResultId: string | null;
  kpiId: string | null;
  assignedStaffId: string | null;
  title: string;
  instructions: string;
  expectedOutput: string;
  successCriteria: string[];
  dueDate: string;
  dueTime: string | null;
  priority: 'low' | 'medium' | 'high' | 'critical';
  weightPoints: number;
  requiresEvidence: boolean;
  expectedKrContribution: string;
  planStatus: 'draft' | 'approved' | 'archived';
  executionStatus: DeliverableExecutionStatus;
  reviewStatus: DeliverableReviewStatus;
  completionRatio: number;
  staffNotes: string;
  blockerReason: string;
  clarificationRequest: string;
  evidenceItems: Array<{ title: string; url?: string; notes?: string }>;
  submittedAt: string | null;
  reviewedAt: string | null;
  reviewFeedback: string;
  aiGenerated: boolean;
}

export interface DailyScoreBreakdown {
  totalAssignedWeight: number;
  reportedPercentage: number;
  verifiedPercentage: number;
  approvedPercentage: number;
  expectedThreshold: number;
  outcome: 'target_achieved' | 'below_target' | 'unreported' | 'awaiting_review';
  completedCount: number;
  partialCount: number;
  incompleteCount: number;
  blockedCount: number;
  awaitingReviewCount: number;
  approvedCount: number;
  returnedCount: number;
}

export interface DailyPerformanceReport {
  id: string;
  organizationId: string;
  staffId: string;
  reportDate: string;
  expectedThreshold: number;
  totalAssignedWeight: number;
  reportedScore: number;
  verifiedScore: number | null;
  approvedScore: number | null;
  deliverablesSnapshot: Array<{
    deliverableId: string;
    title: string;
    weightPoints: number;
    executionStatus: DeliverableExecutionStatus;
    reviewStatus: DeliverableReviewStatus;
    completionRatio: number;
    blockerReason?: string;
  }>;
  completedCount: number;
  partialCount: number;
  incompleteCount: number;
  blockedCount: number;
  summaryNotes: string;
  assistanceRequested: string;
  evidenceSummary: Array<{ deliverableTitle: string; itemsCount: number }>;
  status: 'submitted' | 'approved' | 'returned_for_correction' | 'superseded';
  revisionNumber: number;
  previousReportId: string | null;
  submittedAt: string;
  reviewedBy: string | null;
  reviewedAt: string | null;
  reviewNotes: string;
}

export interface PerformanceAppraisal {
  id: string;
  organizationId: string;
  staffId: string;
  reviewerUserId: string | null;
  periodLabel: string;
  periodStart: string;
  periodEnd: string;
  deliverableCompletionRate: number;
  avgDailyReportedScore: number;
  avgDailyApprovedScore: number;
  daysMeetingThreshold: number;
  totalReportingDays: number;
  blockedIncidents: number;
  krContributionSummary: Array<{ title: string; progressPercent: number; status: string }>;
  kpiSummary: Array<{ name: string; currentValue: number; targetValue: number; unit: string; sourceType: string }>;
  qualityScore: number;
  timelinessScore: number;
  consistencyScore: number;
  initiativeScore: number;
  collaborationScore: number;
  overallRating: number;
  managerNotes: string;
  recommendedAction: 'none' | 'recognition' | 'training_support' | 'merit_review' | 'pip_support';
  salaryReviewStatus: 'not_applicable' | 'recommended_for_review' | 'approved_by_human' | 'deferred';
  salaryReviewNotes: string;
  aiEvidenceSummary: Record<string, any> | null;
  status: 'draft' | 'shared_with_staff' | 'finalized';
  approvedBy: string | null;
  approvedAt: string | null;
  createdAt: string;
}

export interface AppraisalSalaryDecision {
  id: string;
  organizationId: string;
  appraisalId: string;
  staffId: string;
  decision: 'approved' | 'rejected' | 'deferred';
  decidedBy: string;
  decidedAt: string;
  notes: string;
}

export interface StaffAccessInvitationSummary {
  id: string;
  staffId: string;
  organizationId: string;
  email: string;
  status: 'pending' | 'accepted' | 'revoked' | 'expired';
  expiresAt: string;
  lastGeneratedAt: string;
  acceptedAt: string | null;
  revokedAt: string | null;
}

export interface InAppNotification {
  id: string;
  organizationId: string;
  recipientUserId: string | null;
  staffId: string | null;
  notificationType: string;
  title: string;
  body: string;
  entityType: string | null;
  entityId: string | null;
  isRead: boolean;
  readAt: string | null;
  createdAt: string;
}

// =============================================================================
// INTELLIGENT AUTOMATION CENTRE & PADDY AI ORCHESTRATION TYPES
// =============================================================================

export type AutomationLifecycleStatus =
  | 'draft'
  | 'pending_approval'
  | 'active'
  | 'paused'
  | 'archived'
  | 'failed';

export type AutomationTriggerKey =
  | 'lead.created'
  | 'contact.created'
  | 'contact.updated'
  | 'contact.tagged'
  | 'lead.qualification_changed'
  | 'opportunity.created'
  | 'opportunity.stage_changed'
  | 'opportunity.won'
  | 'opportunity.lost'
  | 'whatsapp.message_received'
  | 'email.sent'
  | 'task.created'
  | 'task.completed'
  | 'approval.reviewed'
  | 'staff.invitation_created'
  | 'staff.member_joined'
  | 'staff.task_assigned'
  | 'business.project_created'
  | 'finance.invoice_overdue'
  | 'schedule.recurring'
  | 'manual.triggered';

export type AutomationActionKey =
  | 'create_task'
  | 'update_opportunity_stage'
  | 'update_contact'
  | 'log_crm_activity'
  | 'assign_owner'
  | 'notify_team'
  | 'send_email'
  | 'send_whatsapp';

export type AutomationConditionOperator =
  | 'equals'
  | 'not_equals'
  | 'contains'
  | 'not_contains'
  | 'greater_than'
  | 'less_than'
  | 'exists'
  | 'not_exists'
  | 'in_list';

export interface AutomationConditionRule {
  field: string;
  operator: AutomationConditionOperator;
  value?: string | number | boolean | string[];
}

export interface AutomationStepBase {
  id: string;
  type: 'condition' | 'delay' | 'action' | 'approval' | 'paddy_decision' | 'paddy_generate';
  label: string;
  description?: string;
}

export interface AutomationConditionStep extends AutomationStepBase {
  type: 'condition';
  matchMode: 'all' | 'any';
  rules: AutomationConditionRule[];
  trueSteps: AutomationStep[];
  falseSteps: AutomationStep[];
}

export interface AutomationDelayStep extends AutomationStepBase {
  type: 'delay';
  durationValue: number;
  durationUnit: 'minutes' | 'hours' | 'days';
}

export interface AutomationActionStep extends AutomationStepBase {
  type: 'action';
  actionKey: AutomationActionKey;
  config: Record<string, any>;
}

export interface AutomationApprovalStep extends AutomationStepBase {
  type: 'approval';
  approvalTitle: string;
  approvalSummary?: string;
  approverRole?: string;
  expiresHours?: number;
}

export interface AutomationPaddyDecisionStep extends AutomationStepBase {
  type: 'paddy_decision';
  instruction: string;
  allowedDecisions: string[];
  defaultDecision?: string;
  trueDecisionValue?: string;
  trueSteps?: AutomationStep[];
  falseSteps?: AutomationStep[];
}

export interface AutomationPaddyGenerateStep extends AutomationStepBase {
  type: 'paddy_generate';
  outputFormat: 'email' | 'whatsapp' | 'task_summary' | 'internal_note';
  instruction: string;
  tone?: string;
  useBrandContext?: boolean;
}

export type AutomationStep =
  | AutomationConditionStep
  | AutomationDelayStep
  | AutomationActionStep
  | AutomationApprovalStep
  | AutomationPaddyDecisionStep
  | AutomationPaddyGenerateStep;

export interface AutomationScheduleConfig {
  scheduleType: 'interval' | 'daily' | 'weekly' | 'monthly';
  intervalMinutes?: number;
  timeOfDay?: string; // HH:MM
  dayOfWeek?: number; // 0-6
  dayOfMonth?: number; // 1-28
  timezone?: string;
}

export interface AutomationDefinition {
  triggerEvent: AutomationTriggerKey | string;
  triggerLabel?: string;
  triggerFilters?: AutomationConditionRule[];
  scheduleConfig?: AutomationScheduleConfig | null;
  actionSummary?: string;
  steps: AutomationStep[];
  metadata?: {
    generatedByPaddy?: boolean;
    copilotSummary?: string;
    requiredIntegrations?: string[];
    warnings?: string[];
    sourceTemplateId?: string;
    libraryCategory?: AutomationLibraryCategory;
  };
}

export type AutomationLibraryCategory =
  | 'lead_management'
  | 'sales_pipeline'
  | 'customer_engagement'
  | 'email_automation'
  | 'whatsapp_automation'
  | 'marketing'
  | 'team_operations'
  | 'finance'
  | 'client_operations'
  | 'reporting_notifications'
  | 'ai_powered'
  | 'custom_workflows';

export type AutomationSetupComplexity = 'simple' | 'moderate' | 'advanced';

export interface AutomationLibraryCategoryMeta {
  key: AutomationLibraryCategory;
  label: string;
  description: string;
}

export interface AutomationTemplateConfigurableField {
  key: string;
  label: string;
  type: 'text' | 'textarea' | 'number' | 'select' | 'boolean';
  helperText?: string;
  defaultValue?: string | number | boolean;
  options?: Array<{ value: string; label: string }>;
  stepId?: string;
  configKey?: string;
  target?: 'schedule_time' | 'schedule_day_of_week' | 'schedule_day_of_month' | 'schedule_timezone' | 'delay_value' | 'delay_unit' | 'condition_value' | 'action_config';
}

export interface AutomationWorkflowRecord {
  id: string;
  organizationId: string;
  organizationName: string;
  name: string;
  description: string;
  category: 'lead_management' | 'marketing' | 'client_operations' | 'finance';
  triggerEvent: string;
  status: AutomationLifecycleStatus;
  isActive: boolean;
  version: number;
  activeVersionId: string | null;
  sourceType: 'manual' | 'paddy_copilot' | 'template';
  actionSummary: string;
  executionCount: number;
  lastRunAt: string | null;
  lastRunLabel: string;
  definition: AutomationDefinition;
  schedule?: {
    id: string;
    scheduleType: string;
    timezone: string;
    nextRunAt: string;
    lastRunAt: string | null;
    isActive: boolean;
  } | null;
  pendingApprovalCount?: number;
  createdAt: string;
  updatedAt: string;
}

export interface AutomationExecutionStepRecord {
  id: string;
  executionId: string;
  workflowId: string;
  stepId: string;
  stepType: string;
  stepLabel: string;
  sequenceIndex: number;
  status: 'pending' | 'running' | 'waiting_delay' | 'waiting_approval' | 'succeeded' | 'skipped' | 'failed' | 'cancelled';
  inputPayload: Record<string, any>;
  outputPayload: Record<string, any>;
  errorMessage: string | null;
  attemptCount: number;
  durationMs: number | null;
  startedAt: string;
  finishedAt: string | null;
}

export interface AutomationExecutionRecord {
  id: string;
  organizationId: string;
  workflowId: string;
  workflowName?: string;
  workflowVersionId: string | null;
  eventId: string | null;
  triggerEvent: string;
  triggerPayload: Record<string, any>;
  status: 'queued' | 'running' | 'waiting_delay' | 'waiting_approval' | 'succeeded' | 'failed' | 'cancelled' | 'dead_lettered';
  currentStepId: string | null;
  nextRunAt: string | null;
  attemptCount: number;
  approvalStatus: string;
  pausedReason: string | null;
  errorMessage: string | null;
  durationMs: number | null;
  dryRun: boolean;
  startedAt: string;
  finishedAt: string | null;
  steps?: AutomationExecutionStepRecord[];
}

export interface AutomationApprovalRecord {
  id: string;
  organizationId: string;
  workflowId: string;
  workflowName?: string;
  executionId: string | null;
  stepId: string | null;
  approvalType: 'step_execution' | 'workflow_activation';
  title: string;
  summary: string;
  proposedPayload: Record<string, any>;
  status: 'pending' | 'approved' | 'rejected' | 'expired';
  requestedBy: string | null;
  reviewedBy: string | null;
  reviewNotes: string | null;
  expiresAt: string | null;
  reviewedAt: string | null;
  createdAt: string;
}

export interface AutomationOverviewMetrics {
  activeWorkflows: number;
  totalWorkflows: number;
  pausedWorkflows?: number;
  draftWorkflows?: number;
  executions7d: number;
  executionsToday?: number;
  succeededExecutions7d?: number;
  successRate7d: number;
  avgDurationMs?: number | null;
  pendingApprovals: number;
  failedExecutions: number;
  scheduledJobsPending: number;
  popularTemplates?: Array<{ templateId: string; name: string; count: number }>;
  activityByCategory?: Array<{ category: string; workflows: number; runs: number }>;
}

export interface AutomationCatalogTrigger {
  key: AutomationTriggerKey;
  label: string;
  category: 'crm' | 'messaging' | 'operations' | 'schedule';
  description: string;
  sampleFields: string[];
}

export interface AutomationCatalogAction {
  key: AutomationActionKey | 'delay' | 'condition' | 'approval' | 'paddy_decision' | 'paddy_generate';
  kind: 'action' | 'logic' | 'timing' | 'approval' | 'ai';
  label: string;
  description: string;
  requiresIntegration?: string;
  defaultConfig: Record<string, any>;
}

export interface AutomationTemplateItem {
  id: string;
  name: string;
  category: 'lead_management' | 'marketing' | 'client_operations' | 'finance';
  libraryCategory?: AutomationLibraryCategory;
  description: string;
  businessProblem?: string;
  expectedOutcome?: string;
  requiredIntegrations: string[];
  requiredPermissions?: string[];
  usesPaddyAi?: boolean;
  requiresApproval?: boolean;
  complexity?: AutomationSetupComplexity;
  activationRequirements?: string[];
  featured?: boolean;
  tags?: string[];
  addedAt?: string;
  configurableFields?: AutomationTemplateConfigurableField[];
  definition: AutomationDefinition;
  // Computed per-workspace by GET /api/automations/library
  readyToUse?: boolean;
  missingIntegrations?: string[];
  usageCount?: number;
}

export interface AutomationLibraryResponse {
  templates: AutomationTemplateItem[];
  categories: Array<AutomationLibraryCategoryMeta & { count: number }>;
  totalTemplates: number;
  featuredTemplateIds: string[];
  popularTemplates: Array<{ templateId: string; name: string; count: number }>;
  workspaceTimezone: string;
  integrations: {
    resend: { connected: boolean; label: string | null };
    whatsapp_business: { connected: boolean; label: string | null };
    meta_social: { connected: boolean; label: string | null };
  };
  subscription: {
    workflowsAllowed: boolean;
    limit?: number | null;
    currentCount?: number | null;
    reason?: string | null;
  };
}

export interface PaddyAutomationDraftResponse {
  status: 'ready' | 'needs_clarification';
  name: string;
  description: string;
  category: 'lead_management' | 'marketing' | 'client_operations' | 'finance';
  summary: string;
  clarifyingQuestions: string[];
  warnings: string[];
  requiredIntegrations: string[];
  definition: AutomationDefinition;
  modelUsed?: string;
}

export interface PaddyAutomationRecommendation {
  title: string;
  reason: string;
  prompt: string;
  triggerEvent: string;
  category: 'lead_management' | 'marketing' | 'client_operations' | 'finance';
}





