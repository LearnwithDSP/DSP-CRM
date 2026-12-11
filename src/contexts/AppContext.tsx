import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { apiRequest, setApiToken, setApiOrgId } from '../services/apiClient';
import type {
  UserProfile,
  Organization,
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
  NavSectionKey,
  ProgrammaticCampaign,
  PublisherOrganization,
  PublisherProperty,
  PublisherPlacement,
  SupplyPartner,
} from '../types/dspSmart';

export interface AiAgentMeta {
  key: string;
  name: string;
  scope: string;
  approvalGated: boolean;
}

export interface WorkspaceSnapshot {
  activeOrganizationId: string;
  permissions: string[];
  organizations: Organization[];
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
  programmaticCampaigns: ProgrammaticCampaign[];
  publishers: PublisherOrganization[];
  publisherProperties: PublisherProperty[];
  publisherPlacements: PublisherPlacement[];
  supplyPartners: SupplyPartner[];
  importJobs: DataImportJob[];
  agencyAssignments: AgencyAssignment[];
  aiExecutions: AiExecutionLog[];
  teamMembers: (OrgMembership & { fullName: string; email: string; avatarInitials: string })[];
  auditLogs: AuditLogEntry[];
}

interface AuthStatusInfo {
  adminClaimed: boolean;
  supabaseConfigured: boolean;
  aiConfigured: boolean;
  demoUsers: { email: string; fullName: string; isPlatformSuperAdmin: boolean }[];
}

interface AppContextValue {
  authStatus: AuthStatusInfo | null;
  user: UserProfile | null;
  organizations: Organization[];
  activeOrgId: string;
  activeOrganization: Organization | null;
  workspace: WorkspaceSnapshot | null;
  agents: AiAgentMeta[];
  plans: SubscriptionPlan[];
  currentSection: NavSectionKey;
  loading: boolean;
  toastMessage: string | null;
  setCurrentSection: (section: NavSectionKey) => void;
  switchOrganization: (orgId: string) => Promise<void>;
  refreshWorkspace: () => Promise<void>;
  hasPermission: (perm: string) => boolean;
  showToast: (msg: string) => void;
  claimAdmin: (fullName: string, password: string) => Promise<void>;
  login: (email: string, password: string) => Promise<void>;
  registerSaas: (
    payload: {
      fullName: string;
      email: string;
      password: string;
      organizationName: string;
      industry: string;
    },
    onBeforeHydrate?: () => Promise<void>
  ) => Promise<void>;
  logout: () => void;
}

const AppContext = createContext<AppContextValue | null>(null);

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [authStatus, setAuthStatus] = useState<AuthStatusInfo | null>(null);
  const [user, setUser] = useState<UserProfile | null>(null);
  const [organizations, setOrganizations] = useState<Organization[]>([]);
  const [activeOrgId, setActiveOrgId] = useState<string>('org-dsp');
  const [workspace, setWorkspace] = useState<WorkspaceSnapshot | null>(null);
  const [agents, setAgents] = useState<AiAgentMeta[]>([]);
  const [plans, setPlans] = useState<SubscriptionPlan[]>([]);
  const [currentSection, setCurrentSection] = useState<NavSectionKey>('dashboard');
  const [loading, setLoading] = useState<boolean>(true);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    setTimeout(() => {
      setToastMessage((prev) => (prev === msg ? null : prev));
    }, 3200);
  }, []);

  const loadAuthStatus = useCallback(async () => {
    try {
      const status = await apiRequest<AuthStatusInfo>('/api/auth/status');
      setAuthStatus(status);
    } catch (err) {
      console.error('Failed to check auth status:', err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAuthStatus();
  }, [loadAuthStatus]);

  const loadWorkspaceData = useCallback(async (orgId: string) => {
    setApiOrgId(orgId);
    const data = await apiRequest<WorkspaceSnapshot>(`/api/workspace/${orgId}/bootstrap`);
    setWorkspace(data);
    setOrganizations(data.organizations);
    setActiveOrgId(orgId);
  }, []);

  const hydrateAfterAuth = useCallback(
    async (token: string, preferredOrgId?: string) => {
      setApiToken(token);
      const me = await apiRequest<{
        user: UserProfile;
        organizations: Organization[];
        agents: AiAgentMeta[];
        plans: SubscriptionPlan[];
      }>('/api/auth/me');

      setUser(me.user);
      setOrganizations(me.organizations);
      setAgents(me.agents);
      setPlans(me.plans);

      const initialOrg =
        preferredOrgId && me.organizations.some((o) => o.id === preferredOrgId)
          ? preferredOrgId
          : me.organizations[0]?.id || 'org-dsp';

      await loadWorkspaceData(initialOrg);
    },
    [loadWorkspaceData]
  );

  const claimAdmin = async (fullName: string, password: string) => {
    const res = await apiRequest<{ token: string; user: UserProfile }>('/api/auth/claim-admin', {
      method: 'POST',
      body: JSON.stringify({ fullName, password }),
    });
    await hydrateAfterAuth(res.token, 'org-dsp');
    await loadAuthStatus();
    showToast(`Welcome to DSP SMART, ${res.user.fullName}.`);
  };

  const login = async (email: string, password: string) => {
    const res = await apiRequest<{ token: string; user: UserProfile }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
    await hydrateAfterAuth(res.token);
    showToast(`Signed in as ${res.user.fullName}.`);
  };

  const registerSaas = async (
    payload: {
      fullName: string;
      email: string;
      password: string;
      organizationName: string;
      industry: string;
    },
    onBeforeHydrate?: () => Promise<void>
  ) => {
    const res = await apiRequest<{ token: string; user: UserProfile; defaultOrgId: string }>(
      '/api/auth/register',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
    if (onBeforeHydrate) {
      await onBeforeHydrate();
    }
    await hydrateAfterAuth(res.token, res.defaultOrgId);
    await loadAuthStatus();
    showToast(`Workspace "${payload.organizationName}" created.`);
  };

  const logout = () => {
    setApiToken(null);
    setUser(null);
    setWorkspace(null);
    setOrganizations([]);
    setCurrentSection('dashboard');
    showToast('Signed out safely.');
  };

  const switchOrganization = async (orgId: string) => {
    await loadWorkspaceData(orgId);
    const label =
      orgId === 'all'
        ? 'Agency Overview (All Clients)'
        : organizations.find((o) => o.id === orgId)?.name || 'Workspace';
    showToast(`Switched workspace to ${label}`);
  };

  const refreshWorkspace = async () => {
    if (!user) return;
    await loadWorkspaceData(activeOrgId);
  };

  const hasPermission = (perm: string) => {
    if (!workspace) return false;
    if (workspace.permissions.includes('*')) return true;
    return workspace.permissions.includes(perm);
  };

  const activeOrganization =
    activeOrgId === 'all'
      ? null
      : organizations.find((o) => o.id === activeOrgId) || organizations[0] || null;

  return (
    <AppContext.Provider
      value={{
        authStatus,
        user,
        organizations,
        activeOrgId,
        activeOrganization,
        workspace,
        agents,
        plans,
        currentSection,
        loading,
        toastMessage,
        setCurrentSection,
        switchOrganization,
        refreshWorkspace,
        hasPermission,
        showToast,
        claimAdmin,
        login,
        registerSaas,
        logout,
      }}
    >
      {children}
    </AppContext.Provider>
  );
};

export const useApp = () => {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
};
