import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import { dashboardPathForSection } from '../utils/dashboardNavigation';
import { isComingSoonSection } from '../utils/sectionAvailability';
import { isPlatformAdminPortalPath } from '../utils/platformAdminRouting';
import { apiRequest, setApiToken, setApiOrgId } from '../services/apiClient';
import {
  supabase,
  isSupabaseConfigured,
  getSupabaseConfigurationError,
} from '../lib/supabase';
import {
  parseMetaOAuthCallbackSearch,
  parseProviderOAuthCallbackSearch,
  stripMetaOAuthQueryParams,
  stripProviderOAuthQueryParams,
  type MetaOAuthNotice,
} from '../modules/integrations/metaOAuthFeedback';
import { getSocialAuthRedirectUrl, getSocialAuthScopes, type SocialAuthProvider } from '../modules/auth/socialAuth';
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
  metaOAuthNotice: MetaOAuthNotice | null;
  dismissMetaOAuthNotice: () => void;
  setCurrentSection: (section: NavSectionKey) => void;
  openUpgradePrompt: (prompt: UpgradePromptContext | null) => void;
  switchOrganization: (orgId: string) => Promise<void>;
  refreshWorkspace: () => Promise<void>;
  hydrateWithToken: (token: string, preferredOrgId?: string) => Promise<void>;
  hasPermission: (perm: string) => boolean;
  showToast: (msg: string) => void;
  login: (email: string, password: string) => Promise<void>;
  startSocialSignIn: (provider: SocialAuthProvider) => Promise<void>;
  completeSocialSignup: (payload: { organizationName: string; industry: string }) => Promise<void>;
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
  if (isPlatformAdminPortalPath(path)) return 'platform_admin';
  if (path.startsWith('/upgrade')) return 'upgrade';
  if (path.startsWith('/staff-portal')) return 'staff_portal';
  const routeSections: Array<[string, NavSectionKey]> = [
    ['/clients', 'clients'], ['/crm', 'crm'], ['/engagement', 'engagement'],
    ['/intelligence', 'intelligence'], ['/marketing', 'marketing'], ['/content', 'content'],
    ['/ads', 'ads'], ['/inbox', 'inbox'], ['/programmatic', 'programmatic'],
    ['/publishers', 'publishers'], ['/inventory', 'inventory'], ['/supply', 'supply'],
    ['/ai', 'ai'], ['/automation', 'automation'],
    ['/finance', 'finance'], ['/contracts', 'contracts'], ['/integrations', 'integrations'],
    ['/imports', 'imports'], ['/team', 'team'], ['/billing', 'billing'],
    ['/reports', 'reports'], ['/settings', 'settings'], ['/dashboard', 'dashboard'],
  ];
  const matched = routeSections.find(([prefix]) => path === prefix || path.startsWith(`${prefix}/`));
  return matched?.[1] || 'dashboard';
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
  const [authStatusReady, setAuthStatusReady] = useState<boolean>(false);
  const [sessionReady, setSessionReady] = useState<boolean>(
    () => !isSupabaseConfigured || !supabase
  );
  const loading = !(authStatusReady && sessionReady);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [upgradePrompt, setUpgradePrompt] = useState<UpgradePromptContext | null>(null);
  const [supabaseRecoveryMode, setSupabaseRecoveryMode] = useState<boolean>(false);
  const [metaOAuthNotice, setMetaOAuthNotice] = useState<MetaOAuthNotice | null>(null);
  const hydrationPromiseRef = useRef<{ token: string; promise: Promise<void> } | null>(null);

  const setCurrentSection = useCallback((section: NavSectionKey) => {
    const blocked = section === 'students' || Boolean(workspace && isComingSoonSection(section, workspace));
    const safeSection: NavSectionKey = blocked ? 'dashboard' : section;
    setCurrentSectionState(safeSection);
    if (typeof window !== 'undefined') {
      if (window.location.pathname.toLowerCase().startsWith('/staff-invite')) return;
      const targetPath = dashboardPathForSection(user, safeSection);
      if (window.location.pathname !== targetPath) {
        window.history.pushState({}, '', targetPath);
      }
    }
  }, [user, isPlatformAdmin, workspace]);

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
      setAuthStatusReady(true);
    }
  }, []);

  useEffect(() => {
    loadAuthStatus();
  }, [loadAuthStatus]);

  useEffect(() => {
    if (typeof window === 'undefined' || loading || !user) return;
    const providerNotice = parseProviderOAuthCallbackSearch(window.location.search);
    if (providerNotice) {
      const cleanedUrl = stripProviderOAuthQueryParams(window.location);
      window.history.replaceState({}, document.title, cleanedUrl);
      setMetaOAuthNotice(providerNotice);
      setCurrentSectionState(providerNotice.provider === 'social' ? 'content' : 'crm');
      showToast(providerNotice.message);
      return;
    }
    const notice = parseMetaOAuthCallbackSearch(window.location.search);
    if (!notice) return;
    const cleanedUrl = stripMetaOAuthQueryParams(window.location);
    window.history.replaceState({}, document.title, cleanedUrl);
    setMetaOAuthNotice(notice);
    setCurrentSectionState('integrations');
    showToast(notice.message);
  }, [loading, user, showToast]);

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

        const isPlatformAdminSession = Boolean(me.isPlatformAdmin || me.user.isPlatformSuperAdmin);
        const canBootstrapWorkspace = me.organizations.length > 0;

        if (canBootstrapWorkspace) {
          const preferredOrg = preferredOrgId
            ? me.organizations.find((org) => org.id === preferredOrgId)
            : undefined;
          const internalAdminWorkspace = isPlatformAdminSession
            ? me.organizations.find((org) => org.organizationType === 'internal' && org.status === 'active')
            : undefined;
          const initialOrg = isPlatformAdminSession
            ? internalAdminWorkspace?.id
            : preferredOrg?.id || me.organizations[0]?.id;

          if (initialOrg) {
            await loadWorkspaceData(initialOrg);
          } else {
            // A platform administrator must never fall back into a customer tenant.
            setApiOrgId('');
            setActiveOrgId('');
            setWorkspace(null);
          }
        } else {
          setWorkspace(null);
          if (isPlatformAdminSession) {
            setApiOrgId('');
            setActiveOrgId('');
          }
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
    if (!isSupabaseConfigured || !supabase) {
      setSessionReady(true);
      return;
    }

    let cancelled = false;

    const urlSignalsRecovery =
      typeof window !== 'undefined' &&
      (window.location.hash.includes('type=recovery') ||
        window.location.search.includes('type=recovery'));
    if (urlSignalsRecovery) {
      setSupabaseRecoveryMode(true);
    }

    supabase.auth
      .getSession()
      .then(async ({ data }) => {
        const token = data.session?.access_token;
        const isStaffLoginRoute = typeof window !== 'undefined' &&
          window.location.pathname.toLowerCase().startsWith('/staff-login');
        if (token && !urlSignalsRecovery && !cancelled && !isStaffLoginRoute) {
          try {
            await hydrateAfterAuth(token);
          } catch {
            if (!cancelled) {
              setApiToken(null);
              setUser(null);
            }
          }
        }
      })
      .catch(() => {
        // Ignore session lookup errors and allow unauthenticated view to render
      })
      .finally(() => {
        if (!cancelled) {
          setSessionReady(true);
        }
      });

    const { data: listener } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'PASSWORD_RECOVERY') {
        setSupabaseRecoveryMode(true);
        return;
      }
      if ((event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED') && session?.access_token) {
        setApiToken(session.access_token);
        if (event === 'SIGNED_IN' && session.user?.id && typeof window !== 'undefined') {
          try { window.localStorage.setItem(`dsp-smart:last-activity:${session.user.id}`, String(Date.now())); } catch { /* Storage may be unavailable. */ }
        }
        const isStaffLoginRoute = typeof window !== 'undefined' &&
          window.location.pathname.toLowerCase().startsWith('/staff-login');
        if (event === 'SIGNED_IN' && !urlSignalsRecovery && !isStaffLoginRoute) {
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
      cancelled = true;
      listener.subscription.unsubscribe();
    };
  }, [hydrateAfterAuth]);

  const login = async (email: string, password: string) => {
    if (!isSupabaseConfigured || !supabase) {
      throw new Error(
        getSupabaseConfigurationError() ||
          'Supabase Auth is not configured for this environment.'
      );
    }

    const { data, error } = await supabase.auth.signInWithPassword({
      email: email.trim(),
      password,
    });
    if (error) {
      const isInvalidCreds = error.message.toLowerCase().includes('invalid login credentials');
      throw new Error(isInvalidCreds ? 'Invalid email or password.' : error.message);
    }
    if (!data.session?.access_token) {
      throw new Error('Unable to establish an authenticated Supabase session.');
    }
    if (typeof window !== 'undefined' && data.user?.id) {
      try { window.localStorage.setItem(`dsp-smart:last-activity:${data.user.id}`, String(Date.now())); } catch { /* Storage may be unavailable. */ }
    }

    await hydrateAfterAuth(data.session.access_token);
    showToast('Welcome back.');
  };

  const startSocialSignIn = async (provider: SocialAuthProvider) => {
    if (!isSupabaseConfigured || !supabase) {
      throw new Error(getSupabaseConfigurationError() || 'Social sign-in is not configured for this environment.');
    }
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    const redirectTo = getSocialAuthRedirectUrl(origin);
    const scopes = getSocialAuthScopes(provider);
    const { error } = await supabase.auth.signInWithOAuth({
      provider,
      options: { redirectTo, ...(scopes ? { scopes } : {}) },
    });
    if (error) {
      const message = error.message || 'Unable to start social sign-in.';
      if (/unsupported provider|provider .* not enabled|provider is not enabled/i.test(message)) {
        throw new Error(provider + ' sign-in has not been enabled in Supabase yet. Please use email sign-in for now.');
      }
      throw new Error(message);
    }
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
    if (!isSupabaseConfigured || !supabase) {
      throw new Error(
        getSupabaseConfigurationError() ||
          'Supabase Auth is not configured for this environment.'
      );
    }

    const { data, error } = await supabase.auth.signUp({
      email: payload.email,
      password: payload.password,
      options: {
        emailRedirectTo: typeof window !== 'undefined' ? `${window.location.origin}/auth/callback` : undefined,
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
  };

  const completeSocialSignup = async (payload: { organizationName: string; industry: string }) => {
    if (!isSupabaseConfigured || !supabase) throw new Error('Supabase Auth is not configured.');
    const organizationName = String(payload.organizationName || '').trim().slice(0, 120);
    const industry = String(payload.industry || 'General Business').trim().slice(0, 140) || 'General Business';
    if (organizationName.length < 2) throw new Error('Workspace name must contain at least 2 characters.');
    const { error } = await supabase.auth.updateUser({ data: { organization_name: organizationName, industry } });
    if (error) throw new Error(error.message || 'Unable to save your workspace details.');
    const { data, error: refreshError } = await supabase.auth.refreshSession();
    const token = data.session?.access_token;
    if (refreshError || !token) throw new Error('Your social account was connected, but its session could not be refreshed. Please sign in again.');
    await hydrateAfterAuth(token);
    await loadAuthStatus();
    showToast('Workspace "' + organizationName + '" is ready.');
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
        emailRedirectTo: typeof window !== 'undefined' ? `${window.location.origin}/auth/callback` : undefined,
      },
    });
    if (error) throw new Error(error.message);
    showToast('Verification email resent.');
  };

  const logout = () => {
    const leavingStaffPortal = typeof window !== 'undefined' &&
      (window.location.pathname.toLowerCase() === '/staff-portal' ||
        window.location.pathname.toLowerCase().startsWith('/staff-portal/'));
    if (leavingStaffPortal) {
      window.history.replaceState({}, document.title, '/staff-login');
    }
    hydrationPromiseRef.current = null;
    if (typeof window !== 'undefined' && user?.id) {
      try { window.localStorage.removeItem(`dsp-smart:last-activity:${user.id}`); } catch { /* Storage may be unavailable. */ }
    }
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

  // Protect unattended sessions without interrupting active work in another tab.
  // Thirty minutes balances shared-device protection with normal business workflows.
  const IDLE_SESSION_TIMEOUT_MS = 30 * 60 * 1000;
  const logoutRef = useRef(logout);
  logoutRef.current = logout;

  useEffect(() => {
    if (typeof window === 'undefined' || !user?.id) return;

    const storageKey = `dsp-smart:last-activity:${user.id}`;
    let lastActivityAt = 0;
    let lastBroadcastAt = 0;
    let idleTimer: number | null = null;

    try {
      const saved = Number(window.localStorage.getItem(storageKey));
      lastActivityAt = Number.isFinite(saved) && saved > 0 ? saved : Date.now();
    } catch {
      lastActivityAt = Date.now();
    }

    const stopTimer = () => {
      if (idleTimer) window.clearTimeout(idleTimer);
      idleTimer = null;
    };

    const checkExpiry = () => {
      const remaining = IDLE_SESSION_TIMEOUT_MS - (Date.now() - lastActivityAt);
      if (remaining <= 0) {
        stopTimer();
        logoutRef.current();
        return;
      }
      stopTimer();
      idleTimer = window.setTimeout(checkExpiry, remaining);
    };

    const recordActivity = () => {
      const now = Date.now();
      if (now - lastActivityAt >= IDLE_SESSION_TIMEOUT_MS) {
        stopTimer();
        logoutRef.current();
        return;
      }
      lastActivityAt = now;
      checkExpiry();
      if (lastActivityAt - lastBroadcastAt < 5000) return;
      lastBroadcastAt = lastActivityAt;
      try { window.localStorage.setItem(storageKey, String(lastActivityAt)); } catch { /* Storage may be unavailable. */ }
    };

    const onStorage = (event: StorageEvent) => {
      if (event.key !== storageKey || !event.newValue) return;
      const remoteActivity = Number(event.newValue);
      if (Number.isFinite(remoteActivity) && remoteActivity > lastActivityAt) {
        lastActivityAt = remoteActivity;
        checkExpiry();
      }
    };

    const onVisibilityChange = () => {
      if (document.visibilityState !== 'visible') return;
      checkExpiry();
      if (Date.now() - lastActivityAt < IDLE_SESSION_TIMEOUT_MS) recordActivity();
    };

    const activityEvents: Array<keyof WindowEventMap> = [
      'pointerdown', 'keydown', 'touchstart', 'wheel', 'scroll',
    ];
    activityEvents.forEach((eventName) => window.addEventListener(eventName, recordActivity, { passive: true }));
    window.addEventListener('storage', onStorage);
    document.addEventListener('visibilitychange', onVisibilityChange);

    // A stale timestamp is checked immediately, including after a sleeping laptop wakes.
    checkExpiry();

    return () => {
      stopTimer();
      activityEvents.forEach((eventName) => window.removeEventListener(eventName, recordActivity));
      window.removeEventListener('storage', onStorage);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [user?.id]);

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
        metaOAuthNotice,
        dismissMetaOAuthNotice: () => setMetaOAuthNotice(null),
        setCurrentSection,
        openUpgradePrompt: setUpgradePrompt,
        switchOrganization,
        refreshWorkspace,
        hydrateWithToken: hydrateAfterAuth,
        hasPermission,
        showToast,
        login,
        startSocialSignIn,
        completeSocialSignup,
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