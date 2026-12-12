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
  status: 'draft' | 'pending_approval' | 'scheduled' | 'active' | 'paused' | 'completed';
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

export interface ContentPost {
  id: string;
  organizationId: string;
  organizationName: string;
  platform: 'instagram' | 'facebook' | 'linkedin' | 'tiktok' | 'youtube' | 'x' | 'threads' | 'pinterest';
  format: 'static' | 'carousel' | 'video' | 'short' | 'story' | 'article';
  title: string;
  caption: string;
  hashtags: string[];
  dayLabel: string;
  status: 'draft' | 'awaiting_approval' | 'approved' | 'scheduled' | 'published' | 'manual_required';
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
  category: 'lead_management' | 'marketing' | 'client_operations' | 'finance';
  triggerEvent: string;
  actionSummary: string;
  version: number;
  isActive: boolean;
  executionCount: number;
  lastRunLabel: string;
  status: 'Active' | 'Paused' | 'Failed';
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
}

export interface OrganizationUsageCounter {
  organizationId: string;
  periodStart: string;
  periodEnd: string;
  aiRequestsUsed: number;
  aiTokensUsed: number;
  activeSeats: number;
  connectedAdAccounts: number;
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
  invoiceNumber: string;
  billingCycle: 'trial' | 'monthly' | 'annual' | 'custom' | 'one_time';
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
  geminiConfigured: boolean;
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
  | 'dashboard'
  | 'clients'
  | 'crm'
  | 'marketing'
  | 'content'
  | 'ads'
  | 'inbox'
  | 'programmatic'
  | 'publishers'
  | 'inventory'
  | 'supply'
  | 'ai'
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

