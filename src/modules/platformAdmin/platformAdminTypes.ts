import type {
  AdminWorkspaceAccessLog,
  AiExecutionLog,
  AuditLogEntry,
  CurrencyCode,
  DspProject,
  IntegrationConnection,
  InvoiceRecord,
  Organization,
  OrgBillingSummary,
  OrgMembership,
  PaymentTransactionRecord,
  PlatformAdminSettings,
  PlatformTeamMemberRecord,
  SubscriptionEventRecord,
  SubscriptionPlan,
  UserProfile,
} from '../../types/dspSmart';

export type AdminTabKey =
  | 'overview'
  | 'organizations'
  | 'sales_leads'
  | 'subscriptions'
  | 'billing_revenue'
  | 'workspace_pricing'
  | 'team_permissions'
  | 'analytics'
  | 'security_audit'
  | 'settings'
  | 'knowledge_base';

export interface PlatformAdminBootstrap {
  isPlatformAdmin: boolean;
  overview: {
    totalOrganizations: number;
    clientOrganizations: number;
    activeSubscriptions: number;
    activeTrials: number;
    readOnlyExpiredTrials: number;
    totalUsers: number;
    totalProjects: number;
    activeProjects: number;
    totalPaidRevenueMinor: number;
    openInvoicesMinor: number;
    totalCampaigns: number;
    totalAiExecutions: number;
    auditedAccessSessions: number;
  };
  organizations: (Organization & {
    ownerName: string;
    ownerEmail: string;
    managedWorkspaceCount: number;
    membersCount: number;
    leadsCount: number;
    campaignsCount: number;
    connectedIntegrations: number;
    billingSummary: OrgBillingSummary;
  })[];
  users: (UserProfile & {
    memberships: (OrgMembership & { organizationName: string })[];
    platformMember: PlatformTeamMemberRecord | null;
  })[];
  projects: DspProject[];
  plans: SubscriptionPlan[];
  subscriptionEvents: SubscriptionEventRecord[];
  invoices: InvoiceRecord[];
  paymentTransactions: PaymentTransactionRecord[];
  campaigns: {
    id: string;
    kind: 'paid_ad' | 'programmatic' | 'lifecycle';
    organizationId: string;
    organizationName: string;
    name: string;
    channel: string;
    status: string;
    spendMinor: number;
    budgetMinor: number;
    currency: CurrencyCode;
    conversions: number;
  }[];
  aiExecutions: AiExecutionLog[];
  aiUsageByOrg: {
    organizationId: string;
    organizationName: string;
    requestsUsed: number;
    tokensUsed: number;
    estimatedCostUsd?: number;
    requestLimit: number;
    warningTier: 0 | 50 | 80 | 100;
  }[];
  integrations: (IntegrationConnection & { organizationName: string })[];
  platformTeam: PlatformTeamMemberRecord[];
  auditLogs: AuditLogEntry[];
  adminWorkspaceAccessLogs: AdminWorkspaceAccessLog[];
  settings: PlatformAdminSettings;
  systemDiagnostics?: import('../../types/dspSmart').SystemDiagnostics;
}
