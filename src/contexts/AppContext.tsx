import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import { apiRequest, setApiToken, setApiOrgId } from '../services/apiClient';
import {
  supabase,
  isSupabaseConfigured,
  getSupabaseConfigurationError,
} from '../lib/supabase';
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
  OrgBillingSummary,
  AdminWorkspaceAccessLog,
  PlatformTeamRole,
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
  billingSummary?: OrgBillingSummary | null;
  auditedAccessSession?: AdminWorkspaceAccessLog | null;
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
  demoUsers: {
    email: string;
    fullName: string;
    isPlatformSuperAdmin: boolean;
    isPlatformAdmin?: boolean;
  }[];
}

export interface UpgradePromptContext {
  title: string;
  message: string;
  trigger: string;
}

interface AppContextValue {
  authStatus: AuthStatusInfo | null;
  user: UserProfile | null;
  platformRole: PlatformTeamRole | null;
  isPlatformAdmin: boolean;
  organizations: Organization[];
  activeOrgId: string;
  activeOrganization: Organization | null;
  workspace: WorkspaceSnapshot | null;
  agents: AiAgentMeta[];
  plans: SubscriptionPlan[];
  currentSection: NavSectionKey;
  loading: boolean;
  toastMessage: string | null;
  upgradePrompt: UpgradePromptContext | null;
  supabaseRecoveryMode: boolean;
  supabaseConfigError: string | null;
  setCurrentSection: (section: NavSectionKey) => void;
  openUpgradePrompt: (prompt: UpgradePromptContext | null) => void;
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
  ) => Promise<'authenticated' | 'verification_required'>;
  requestPasswordReset: (email: string) => Promise<void>;
  updateRecoveredPassword: (newPassword: string) => Promise<void>;
  resendVerificationEmail: (email: string) => Promise<void>;
  logout: () => void;
}

const AppContext = createContext<AppContextValue | null>(null);

function resolveInitialSectionFromPath(): NavSectionKey {
  if (typeof window === 'undefined') return 'dashboard';
  const path = window.location.pathname.toLowerCase();
  if (path.startsWith('/platform-admin')) return 'platform_admin';
  if (path.startsWith('/upgrade')) return 'upgrade';
  return 'dashboard';
}

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [authStatus, setAuthStatus] = useState<AuthStatusInfo | null>(null);
  const [user, setUser] = useState<UserProfile | null>(null);
  const [platformRole, setPlatformRole] = useState<PlatformTeamRole | null>(null);
  const [isPlatformAdmin, setIsPlatformAdmin] = useState<boolean>(false);
  const [organizations, setOrganizations] = useState<Organization[]>([]);
  const [activeOrgId, setActiveOrgId] = useState<string>('org-dsp');
  const [workspace, setWorkspace] = useState<WorkspaceSnapshot | null>(null);
  const [agents, setAgents] = useState<AiAgentMeta[]>([]);
  const [plans, setPlans] = useState<SubscriptionPlan[]>([]);
  const [currentSection, setCurrentSectionState] = useState<NavSectionKey>(resolveInitialSectionFromPath);
  const [loading, setLoading] = useState<boolean>(true);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [upgradePrompt, setUpgradePrompt] = useState<UpgradePromptContext | null>(null);
  const [supabaseRecoveryMode, setSupabaseRecoveryMode] = useState<boolean>(false);
  const hydrationPromiseRef = useRef<{ token: string; promise: Promise<void> } | null>(null);

  const setCurrentSection = useCallback((section: NavSectionKey) => {
    setCurrentSectionState(section);
    if (typeof window !== 'undefined') {
      const targetPath =
        section === 'platform_admin'
          ? '/platform-admin'
          : section === 'upgrade'
          ? '/upgrade'
          : '/';
      if (window.location.pathname !== targetPath) {
        window.history.pushState({}, '', targetPath);
      }
    }
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onPopState = () => {
      setCurrentSectionState(resolveInitialSectionFromPath());
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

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
      if (!preferredOrgId && hydrationPromiseRef.current?.token === token) {
        return hydrationPromiseRef.current.promise;
      }

      const run = (async () => {
        setApiToken(token);
        const me = await apiRequest<{
          user: UserProfile;
          platformRole: PlatformTeamRole | null;
          isPlatformAdmin: boolean;
          organizations: Organization[];
          agents: AiAgentMeta[];
          plans: SubscriptionPlan[];
        }>('/api/auth/me');

        setUser(me.user);
        setPlatformRole(me.platformRole || null);
        setIsPlatformAdmin(Boolean(me.isPlatformAdmin || me.user.isPlatformSuperAdmin));
        setOrganizations(me.organizations);
        setAgents(me.agents);
        setPlans(me.plans);

        const canBootstrapWorkspace =
          me.organizations.length > 0 || me.isPlatformAdmin || me.user.isPlatformSuperAdmin;

        if (canBootstrapWorkspace) {
          const initialOrg =
            preferredOrgId && me.organizations.some((o) => o.id === preferredOrgId)
              ? preferredOrgId
              : me.organizations[0]?.id || 'org-dsp';

          await loadWorkspaceData(initialOrg);
        } else {
          setWorkspace(null);
        }
      })();

      hydrationPromiseRef.current = { token, promise: run };
      try {
        await run;
      } finally {
        if (hydrationPromiseRef.current?.promise === run) {
          hydrationPromiseRef.current = null;
        }
      }
    },
    [loadWorkspaceData]
  );

  useEffect(() => {
    if (!isSupabaseConfigured || !supabase) return;

    const urlSignalsRecovery =
      typeof window !== 'undefined' &&
      (window.location.hash.includes('type=recovery') ||
        window.location.search.includes('type=recovery'));
    if (urlSignalsRecovery) {
      setSupabaseRecoveryMode(true);
    }

    supabase.auth.getSession().then(({ data }) => {
      const token = data.session?.access_token;
      if (token && !urlSignalsRecovery) {
        hydrateAfterAuth(token).catch(() => {
          setApiToken(null);
        });
      }
    });

    const { data: listener } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'PASSWORD_RECOVERY') {
        setSupabaseRecoveryMode(true);
        return;
      }
      if ((event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED') && session?.access_token) {
        setApiToken(session.access_token);
        if (event === 'SIGNED_IN' && !urlSignalsRecovery) {
          hydrateAfterAuth(session.access_token).catch(() => {});
        }
      }
      if (event === 'SIGNED_OUT') {
        hydrationPromiseRef.current = null;
        setApiToken(null);
        setUser(null);
        setPlatformRole(null);
        setIsPlatformAdmin(false);
        setWorkspace(null);
        setOrganizations([]);
      }
    });

    return () => {
      listener.subscription.unsubscribe();
    };
  }, [hydrateAfterAuth]);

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
    if (isSupabaseConfigured && supabase) {
      const { data, error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
      if (!error && data.session?.access_token) {
        await hydrateAfterAuth(data.session.access_token);
        showToast('Signed in via Supabase Auth.');
        return;
      }
      if (error) {
        const isInvalidCreds = error.message.toLowerCase().includes('invalid login credentials');
        if (!isInvalidCreds || !authStatus?.adminClaimed) {
          throw new Error(isInvalidCreds ? 'Invalid email or password.' : error.message);
        }
      }
    }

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
  ): Promise<'authenticated' | 'verification_required'> => {
    if (isSupabaseConfigured && supabase) {
      const { data, error } = await supabase.auth.signUp({
        email: payload.email,
        password: payload.password,
        options: {
          emailRedirectTo: typeof window !== 'undefined' ? window.location.origin : undefined,
          data: {
            full_name: payload.fullName,
            organization_name: payload.organizationName,
          },
        },
      });
      if (error) {
        throw new Error(error.message);
      }
      if (!data.session) {
        if (onBeforeHydrate) await onBeforeHydrate();
        showToast('Verification link sent to your work email.');
        return 'verification_required';
      }
      if (onBeforeHydrate) await onBeforeHydrate();
      await hydrateAfterAuth(data.session.access_token);
      await loadAuthStatus();
      showToast(`Workspace "${payload.organizationName}" ready.`);
      return 'authenticated';
    }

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
    return 'authenticated';
  };

  const requestPasswordReset = async (email: string) => {
    if (!isSupabaseConfigured || !supabase) {
      throw new Error(
        getSupabaseConfigurationError() ||
          'Password recovery email requires Supabase Auth configuration.'
      );
    }
    const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
      redirectTo: typeof window !== 'undefined' ? `${window.location.origin}?type=recovery` : undefined,
    });
    if (error) throw new Error(error.message);
    showToast('Password recovery link sent to your email.');
  };

  const updateRecoveredPassword = async (newPassword: string) => {
    if (!isSupabaseConfigured || !supabase) {
      throw new Error('Supabase Auth is not configured.');
    }
    const { data, error } = await supabase.auth.updateUser({ password: newPassword });
    if (error) throw new Error(error.message);
    setSupabaseRecoveryMode(false);
    if (typeof window !== 'undefined' && (window.location.hash || window.location.search)) {
      window.history.replaceState({}, document.title, window.location.pathname);
    }
    const sessionRes = await supabase.auth.getSession();
    const token = sessionRes.data.session?.access_token;
    if (token && data.user) {
      await hydrateAfterAuth(token);
    }
    showToast('Password updated successfully.');
  };

  const resendVerificationEmail = async (email: string) => {
    if (!isSupabaseConfigured || !supabase) {
      throw new Error('Supabase Auth is not configured.');
    }
    const { error } = await supabase.auth.resend({
      type: 'signup',
      email: email.trim(),
      options: {
        emailRedirectTo: typeof window !== 'undefined' ? window.location.origin : undefined,
      },
    });
    if (error) throw new Error(error.message);
    showToast('Verification email resent.');
  };

  const logout = () => {
    void supabase?.auth.signOut();
    setApiToken(null);
    setUser(null);
    setPlatformRole(null);
    setIsPlatformAdmin(false);
    setWorkspace(null);
    setOrganizations([]);
    setSupabaseRecoveryMode(false);
    setUpgradePrompt(null);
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
        platformRole,
        isPlatformAdmin,
        organizations,
        activeOrgId,
        activeOrganization,
        workspace,
        agents,
        plans,
        currentSection,
        loading,
        toastMessage,
        upgradePrompt,
        supabaseRecoveryMode,
        supabaseConfigError: getSupabaseConfigurationError(),
        setCurrentSection,
        openUpgradePrompt: setUpgradePrompt,
        switchOrganization,
        refreshWorkspace,
        hasPermission,
        showToast,
        claimAdmin,
        login,
        registerSaas,
        requestPasswordReset,
        updateRecoveredPassword,
        resendVerificationEmail,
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
