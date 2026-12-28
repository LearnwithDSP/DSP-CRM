/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */
import React, { Suspense, useEffect, useState } from 'react';
import { LockKeyhole } from 'lucide-react';
import { AppProvider, useApp } from './contexts/AppContext';
import { AuthScreen } from './modules/auth/AuthScreen';
import { StaffInvitationOnboarding } from './modules/auth/StaffInvitationOnboarding';
import { SocialSignupWorkspaceSetup } from './modules/auth/SocialSignupWorkspaceSetup';
import { PublicHomepage } from './modules/marketing/PublicHomepage';
import { PublicSalesPage } from './modules/marketing/PublicSalesPage';
import { SalesThankYouPage } from './modules/marketing/SalesThankYouPage';
import { HelpCenter } from './modules/marketing/HelpCenter';
import { LegalPage } from './modules/marketing/LegalPage';
import { Sidebar, SECTION_LABELS } from './components/layout/Sidebar';
import { Topbar } from './components/layout/Topbar';
import { SectionGuide } from './components/layout/SectionGuide';
const CommandCentreModule = React.lazy(() => import('./modules/dashboard/CommandCentreModule').then((m) => ({ default: m.CommandCentreModule })));
const ClientWorkspacesModule = React.lazy(() => import('./modules/organizations/ClientWorkspacesModule').then((m) => ({ default: m.ClientWorkspacesModule })));
const CrmPipelineModule = React.lazy(() => import('./modules/crm/CrmPipelineModule').then((m) => ({ default: m.CrmPipelineModule })));
const LeadEngagementModule = React.lazy(() => import('./modules/crm/LeadEngagementModule').then((m) => ({ default: m.LeadEngagementModule })));
const EmailMarketingStudioModule = React.lazy(() => import('./modules/marketing/EmailMarketingStudioModule').then((m) => ({ default: m.EmailMarketingStudioModule })));
const BusinessIntelligenceModule = React.lazy(() => import('./modules/analytics/BusinessIntelligenceModule').then((m) => ({ default: m.BusinessIntelligenceModule })));
const StaffPortalModule = React.lazy(() => import('./modules/analytics/StaffPortalModule').then((m) => ({ default: m.StaffPortalModule })));
const MarketingCampaignsModule = React.lazy(() => import('./modules/marketing/MarketingCampaignsModule').then((m) => ({ default: m.MarketingCampaignsModule })));
const ContentStudioModule = React.lazy(() => import('./modules/content/ContentStudioModule').then((m) => ({ default: m.ContentStudioModule })));
const AdvertisingModule = React.lazy(() => import('./modules/ads/AdvertisingModule').then((m) => ({ default: m.AdvertisingModule })));
const UnifiedInboxModule = React.lazy(() => import('./modules/inbox/UnifiedInboxModule').then((m) => ({ default: m.UnifiedInboxModule })));
const AiBrainModule = React.lazy(() => import('./modules/ai/AiBrainModule').then((m) => ({ default: m.AiBrainModule })));
const AiVideoGenerationModule = React.lazy(() => import('./modules/ai/AiVideoGenerationModule').then((m) => ({ default: m.AiVideoGenerationModule })));
const AutomationModule = React.lazy(() => import('./modules/automation/AutomationModule').then((m) => ({ default: m.AutomationModule })));
const StudentsModule = React.lazy(() => import('./modules/students/StudentsModule').then((m) => ({ default: m.StudentsModule })));
const FinanceModule = React.lazy(() => import('./modules/finance/FinanceModule').then((m) => ({ default: m.FinanceModule })));
const ContractsModule = React.lazy(() => import('./modules/contracts/ContractsModule').then((m) => ({ default: m.ContractsModule })));
const IntegrationsModule = React.lazy(() => import('./modules/integrations/IntegrationsModule').then((m) => ({ default: m.IntegrationsModule })));
const DataImportModule = React.lazy(() => import('./modules/imports/DataImportModule').then((m) => ({ default: m.DataImportModule })));
const TeamApprovalsModule = React.lazy(() => import('./modules/team/TeamApprovalsModule').then((m) => ({ default: m.TeamApprovalsModule })));
const BillingModule = React.lazy(() => import('./modules/billing/BillingModule').then((m) => ({ default: m.BillingModule })));
const ReportsModule = React.lazy(() => import('./modules/analytics/ReportsModule').then((m) => ({ default: m.ReportsModule })));
const SettingsModule = React.lazy(() => import('./modules/settings/SettingsModule').then((m) => ({ default: m.SettingsModule })));
const ProgrammaticDeskModule = React.lazy(() => import('./modules/programmatic/ProgrammaticDeskModule').then((m) => ({ default: m.ProgrammaticDeskModule })));
const PublisherNetworkModule = React.lazy(() => import('./modules/programmatic/PublisherNetworkModule').then((m) => ({ default: m.PublisherNetworkModule })));
const AdInventoryModule = React.lazy(() => import('./modules/programmatic/AdInventoryModule').then((m) => ({ default: m.AdInventoryModule })));
const SupplyPartnersModule = React.lazy(() => import('./modules/programmatic/SupplyPartnersModule').then((m) => ({ default: m.SupplyPartnersModule })));
const PlatformAdminModule = React.lazy(() => import('./modules/platformAdmin/PlatformAdminModule').then((m) => ({ default: m.PlatformAdminModule })));
import {
  TrialAndUsageBanner,
  UpgradePromptModal,
} from './components/billing/ContextualUpgradeBanner';
import { ModalShell } from './components/ui/DataPrimitives';
import type { NavSectionKey } from './types/dspSmart';
import {
  APP_BASE_URL,
  PUBLIC_SITE_URL,
  isAppExperienceHost,
  resolveDomainSurfaceRedirect,
} from './utils/domainRouting';

type PublicView = 'home' | 'sales_pitch' | 'login' | 'register' | 'admin_login' | 'thank_you' | 'help' | 'privacy' | 'terms';

function resolveInitialPublicView(): PublicView {
  if (typeof window === 'undefined') return 'home';
  const path = window.location.pathname.toLowerCase();
  if (path === '/' && isAppExperienceHost(window.location.hostname)) return 'login';
  if (path.startsWith('/help')) return 'help';
  if (path.startsWith('/privacy-policy')) return 'privacy';
  if (path.startsWith('/terms-of-service')) return 'terms';
  if (path === '/sale-pitch' || path.startsWith('/sale-pitch/')) return 'sales_pitch';
  if (path.startsWith('/platform-admin') || path.startsWith('/plaform-admin') || path === '/admin-dashboard') return 'admin_login';
  if (path.startsWith('/thank-you')) return 'thank_you';
  if (path.startsWith('/register') || path.startsWith('/signup')) return 'register';
  if (path.startsWith('/login') || path.startsWith('/signin') || path.startsWith('/upgrade')) {
    return 'login';
  }
  return 'home';
}

const DspSmartShell: React.FC = () => {
  const {
    user,
    organizations,
    loading,
    currentSection,
    setCurrentSection,
    hasPermission,
    isPlatformAdmin,
    toastMessage,
    activeOrganization,
    supabaseRecoveryMode,
    workspace,
  } = useApp();

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [globalSearch, setGlobalSearch] = useState('');
  const [quickActionOpen, setQuickActionOpen] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const [publicView, setPublicView] = useState<PublicView>(resolveInitialPublicView);
  const [isStaffInviteRoute, setIsStaffInviteRoute] = useState<boolean>(() =>
    typeof window !== 'undefined' && window.location.pathname.toLowerCase().startsWith('/staff-invite')
  );

  const sectionPermissions: Record<string, string[]> = {
    dashboard: ['reports.read','org.manage','dashboard.read'], clients: ['org.manage','clients.read'],
    crm: ['crm.read','crm.write'], engagement: ['engagement.read','engagement.write','crm.read','crm.write','marketing.read','marketing.write'], email_marketing: ['marketing.read','marketing.write'],
    intelligence: ['reports.read','okr.read','okr.review','org.manage'], marketing: ['marketing.read','marketing.write'],
    content: ['content.read','content.write'], ads: ['ads.read','ads.write'], inbox: ['inbox.read','inbox.write','inbox.reply'],
    programmatic: ['programmatic.read','programmatic.write'], publishers: ['publishers.read','publishers.write'],
    inventory: ['inventory.read','inventory.write'], supply: ['supply.read','supply.write'], ai: ['ai.use'], ai_video: ['ai.use','content.read','content.write'],
    automation: ['automation.read','automation.write'],
    finance: ['finance.read','finance.write'], contracts: ['contracts.read','contracts.write'],
    integrations: ['integrations.read','integrations.write'], imports: ['imports.write','crm.write'],
    team: ['team.manage','staff.manage','approvals.review'], billing: ['billing.read','org.manage'],
    reports: ['reports.read'], settings: ['org.manage','settings.manage'],
  };
  const sectionAllowed = (section: string) =>
    section === 'staff_portal' || section === 'upgrade' || Boolean(user?.isPlatformSuperAdmin || isPlatformAdmin) ||
    (sectionPermissions[section] || []).some((permission) => hasPermission(permission));


  useEffect(() => {
    if (typeof window === 'undefined') return;
    const redirect = resolveDomainSurfaceRedirect(
      window.location.hostname,
      window.location.pathname,
      window.location.search,
      window.location.hash
    );
    if (redirect) {
      window.location.replace(redirect);
      return;
    }
    const onPopState = () => {
      setPublicView(resolveInitialPublicView());
      setIsStaffInviteRoute(window.location.pathname.toLowerCase().startsWith('/staff-invite'));
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  useEffect(() => {
    if (!user) {
      const path = typeof window !== 'undefined' ? window.location.pathname.toLowerCase() : '';
      const isRecoveryLink = typeof window !== 'undefined' && (
        new URLSearchParams(window.location.search).get('type') === 'recovery' ||
        window.location.hash.includes('type=recovery')
      );
      if (typeof window !== 'undefined' && path === '/' && isAppExperienceHost(window.location.hostname) && !isRecoveryLink) {
        window.history.replaceState({}, '', '/login');
        setPublicView('login');
        return;
      }
      if (path === '/admin-dashboard') {
        window.history.replaceState({}, '', '/platform-admin');
        setPublicView('admin_login');
        return;
      }
      setPublicView(resolveInitialPublicView());
      return;
    }
    if (typeof window !== 'undefined') {
      const path = window.location.pathname.toLowerCase();
      const loginOrCallbackPath =
        path.startsWith('/auth/callback') ||
        path.startsWith('/login') ||
        path.startsWith('/signin') ||
        path.startsWith('/register') ||
        path.startsWith('/signup');
      const dashboardSlug =
        (user.email || '').split('@')[0] || user.fullName || 'workspace';
      const dashboardPath = user.isPlatformSuperAdmin
        ? '/admin-dashboard'
        : `/${dashboardSlug.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 48) || 'workspace'}-dashboard`;
      const requestedModule = new URLSearchParams(window.location.search).get('module');
      const allowedModules = new Set([
        'dashboard', 'clients', 'crm', 'engagement', 'email_marketing', 'intelligence', 'staff_portal',
        'marketing', 'content', 'ads', 'inbox', 'programmatic', 'publishers',
        'inventory', 'supply', 'ai', 'ai_video', 'automation', 'finance',
        'contracts', 'integrations', 'imports', 'team', 'billing', 'upgrade',
        'reports', 'settings', 'platform_admin',
      ]);
      if (path === '/' && requestedModule && allowedModules.has(requestedModule)) {
        setPublicView('home');
        if (sectionAllowed(requestedModule)) setCurrentSection(requestedModule as any);
        return;
      }
      const isRecoveryLink =
        new URLSearchParams(window.location.search).get('type') === 'recovery' ||
        window.location.hash.includes('type=recovery');
      if (path === '/' && isAppExperienceHost(window.location.hostname) && !isRecoveryLink) {
        const dashboardSlug =
          (user.email || '').split('@')[0] || user.fullName || 'workspace';
        const appLandingPath = user.isPlatformSuperAdmin || isPlatformAdmin
          ? '/admin-dashboard'
          : `/${dashboardSlug.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 48) || 'workspace'}-dashboard`;
        setPublicView('home');
        setCurrentSection(user.isPlatformSuperAdmin || isPlatformAdmin ? 'platform_admin' : 'dashboard');
        window.history.replaceState({}, '', appLandingPath);
        return;
      }
      if (path === '/admin-dashboard') {
        if (user.isPlatformSuperAdmin || isPlatformAdmin) {
          setPublicView('home');
          if (currentSection !== 'platform_admin') setCurrentSection('platform_admin');
        } else {
          window.history.replaceState({}, '', dashboardPath);
        }
        return;
      }
      if (path === '/') { setPublicView('home'); return; }
      if ((path === '/platform-admin' || path === '/plaform-admin') && (user.isPlatformSuperAdmin || isPlatformAdmin)) {
        if (currentSection !== 'platform_admin') setCurrentSection('platform_admin');
        window.history.replaceState({}, '', '/admin-dashboard');
        return;
      }
      if (loginOrCallbackPath || path === '/platform-admin' || path === '/plaform-admin') {
        const targetPath = currentSection === 'upgrade'
          ? '/upgrade'
          : currentSection === 'platform_admin' || user.isPlatformSuperAdmin || isPlatformAdmin
          ? '/admin-dashboard'
          : dashboardPath;
        if (path !== targetPath) window.history.replaceState({}, '', targetPath);
      }
    }
  }, [user, currentSection, isPlatformAdmin]);

  useEffect(() => {
    if (
      user &&
      currentSection === 'dashboard' &&
      hasPermission('okr.self') &&
      !hasPermission('reports.read') &&
      !hasPermission('org.manage') &&
      !hasPermission('team.manage') &&
      !hasPermission('staff.manage') &&
      !user.isPlatformSuperAdmin
    ) {
      setCurrentSection('staff_portal');
    }
  }, [user, currentSection, hasPermission, setCurrentSection]);

  useEffect(() => {
    // Auth identity arrives before the workspace bootstrap request finishes.
    // Until permissions are hydrated, hasPermission() is intentionally false;
    // do not redirect a legitimate deep-linked module (e.g. Content Studio)
    // to the staff portal during that brief startup window.
    if (!user || !workspace) return;
    if (currentSection !== 'staff_portal' && !sectionAllowed(currentSection)) {
      setCurrentSection('staff_portal');
    }
  }, [user, isPlatformAdmin, currentSection, workspace, workspace?.permissions.join('|')]);

  const navigatePublic = (view: PublicView, targetPath: string) => {
    if (typeof window !== 'undefined') {
      if (view === 'home' && isAppExperienceHost(window.location.hostname)) {
        window.location.assign(`${PUBLIC_SITE_URL}${targetPath}`);
        return;
      }
      if ((view === 'login' || view === 'register' || view === 'admin_login') && !isAppExperienceHost(window.location.hostname)) {
        window.location.assign(`${APP_BASE_URL}${targetPath}`);
        return;
      }
    }
    window.scrollTo({ top: 0 });
    if (typeof window !== 'undefined' && window.location.pathname !== targetPath) {
      window.history.pushState({}, '', targetPath);
    }
    if (view !== 'admin_login' && currentSection === 'platform_admin') {
      setCurrentSection('dashboard');
    }
    setPublicView(view);
  };

  const isComingSoonLocked = (section: string) => {
    if (section === 'ai_video') return true;
    if (section === 'programmatic') {
      const live = (workspace?.programmaticCampaigns || []).some((c) => c.status === 'delivering');
      const pending = (workspace?.programmaticCampaigns || []).some((c) => c.status === 'pending_approval');
      return !live && !pending;
    }
    if (section === 'publishers') return !(workspace?.publisherProperties || []).some((p) => p.verificationStatus === 'verified' && p.eligibility === 'eligible');
    if (section === 'inventory') return !(workspace?.publisherPlacements || []).some((p) => p.status === 'approved');
    if (section === 'supply') return !(workspace?.supplyPartners || []).some((p) => p.healthStatus === 'healthy');
    return false;
  };

  const withDashboardAvatar = (content: React.ReactNode) => user ? (
    <>
      <button type="button" onClick={goToDashboard} title="Return to your DSP SMART dashboard" aria-label="Return to your DSP SMART dashboard" className="fixed top-4 right-4 z-[100] h-10 min-w-10 rounded-full border border-[#cfe5d6] bg-white/95 px-2.5 text-[#17683c] shadow-lg backdrop-blur flex items-center justify-center font-extrabold text-xs hover:bg-[#eaf5ee] cursor-pointer">
        {user.avatarInitials || String(user.fullName || 'U').slice(0, 2).toUpperCase()}
      </button>
      {content}
    </>
  ) : content;

  const goToDashboard = () => {
    if (!user) return;
    const target: NavSectionKey = user.isPlatformSuperAdmin || isPlatformAdmin
      ? 'platform_admin'
      : (workspace?.permissions.includes('*') || workspace?.permissions.some((p) => ['reports.read', 'org.manage', 'dashboard.read'].includes(p)))
        ? 'dashboard' : 'staff_portal';
    const slug = (user.email || '').split('@')[0] || 'workspace';
    const path = target === 'dashboard'
      ? `/${slug.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 48) || 'workspace'}-dashboard`
      : target === 'staff_portal' ? '/staff-portal' : '/admin-dashboard';
    if (!isAppExperienceHost(window.location.hostname)) {
      window.location.assign(`${APP_BASE_URL}${path}`);
      return;
    }
    setCurrentSection(target);
    window.history.pushState({}, '', path);
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-[#031009] flex items-center justify-center">
        <div className="text-center">
          <div className="w-10 h-10 rounded-[11px] bg-[#9ff63a] text-[#06160a] font-black text-lg flex items-center justify-center mx-auto mb-3">
            D
          </div>
          <p className="text-xs font-semibold text-[#9eb7a6]">Initializing DSP SMART...</p>
        </div>
      </div>
    );
  }

  if (isStaffInviteRoute) {
    return <StaffInvitationOnboarding onDone={() => setIsStaffInviteRoute(false)} />;
  }

  if (publicView === 'sales_pitch') {
    return withDashboardAvatar(
      <PublicSalesPage
        onLogin={() => { window.location.assign(`${APP_BASE_URL}/login`); }}
        onStartTrial={() => { window.location.assign(`${APP_BASE_URL}/register`); }}
        isAuthenticated={Boolean(user)}
        onDashboard={user ? goToDashboard : undefined}
      />
    );
  }
  if (publicView === 'thank_you') return withDashboardAvatar(<SalesThankYouPage />);
  if (publicView === 'help') return withDashboardAvatar(<HelpCenter />);
  if (publicView === 'privacy') return withDashboardAvatar(<LegalPage kind="privacy" onBack={() => navigatePublic('home', '/')} />);
  if (publicView === 'terms') return withDashboardAvatar(<LegalPage kind="terms" onBack={() => navigatePublic('home', '/')} />);

  if (user && organizations.length === 0 && !isPlatformAdmin && !user.isPlatformSuperAdmin && currentSection !== 'staff_portal') {
    return <SocialSignupWorkspaceSetup />;
  }

  if (supabaseRecoveryMode) {
    return (
      <AuthScreen
        key="recovery"
        initialMode="login"
        onBackToHome={() => { window.location.assign(`${PUBLIC_SITE_URL}/`); }}
      />
    );
  }

  if (user && typeof window !== 'undefined' && window.location.pathname === '/' && !new URLSearchParams(window.location.search).has('module')) {
    return withDashboardAvatar(
      <PublicHomepage
        onLogin={() => setCurrentSection(user.isPlatformSuperAdmin || isPlatformAdmin ? 'platform_admin' : 'dashboard')}
        onStartTrial={() => setCurrentSection('dashboard')}
        isAuthenticated
        onDashboard={goToDashboard}
      />
    );
  }

  if (!user) {
    if (publicView === 'home') {
      return (
        <PublicHomepage
          onLogin={() => { window.location.assign(`${APP_BASE_URL}/login`); }}
          onStartTrial={() => { window.location.assign(`${APP_BASE_URL}/register`); }}
        />
      );
    }
    return (
      <AuthScreen
        key={publicView}
        initialMode={publicView === 'register' ? 'register' : 'login'}
        isPlatformAdminPortal={publicView === 'admin_login'}
        onBackToHome={() => { window.location.assign(`${PUBLIC_SITE_URL}/`); }}
      />
    );
  }

  const renderSection = () => {
    if (isComingSoonLocked(currentSection)) {
      return (
        <section className="min-h-[420px] flex items-center justify-center rounded-2xl border border-[#e4ebe6] bg-white p-8 text-center shadow-sm">
          <div className="max-w-md">
            <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl border border-[#e8dfc5] bg-[#faf6e9] text-[#8a6a22]"><LockKeyhole className="h-6 w-6" /></div>
            <div className="mb-2 text-[11px] font-extrabold uppercase tracking-[0.16em] text-[#98772b]">Coming Soon · Locked</div>
            <h2 className="m-0 text-xl font-bold text-[#15221b]">{SECTION_LABELS[currentSection] || 'This feature'}</h2>
            <p className="mt-2 text-sm leading-6 text-[#718078]">This module is not available yet. It will remain locked until it is ready for use. Your workspace data and existing settings are not affected.</p>
          </div>
        </section>
      );
    }
    if (!sectionAllowed(currentSection)) return <StaffPortalModule />;
    switch (currentSection) {
      case 'dashboard':
        return <CommandCentreModule />;
      case 'clients':
        return <ClientWorkspacesModule />;
      case 'crm':
        return <CrmPipelineModule />;
      case 'engagement':
        return <LeadEngagementModule />;
      case 'email_marketing':
        return <EmailMarketingStudioModule />;
      case 'intelligence':
        return <BusinessIntelligenceModule />;
      case 'staff_portal':
        return <StaffPortalModule />;
      case 'marketing':
        return <MarketingCampaignsModule />;
      case 'content':
        return <ContentStudioModule />;
      case 'ads':
        return <AdvertisingModule />;
      case 'inbox':
        return <UnifiedInboxModule />;
      case 'programmatic':
        return <ProgrammaticDeskModule />;
      case 'publishers':
        return <PublisherNetworkModule />;
      case 'inventory':
        return <AdInventoryModule />;
      case 'supply':
        return <SupplyPartnersModule />;
      case 'ai':
        return <AiBrainModule />;
      case 'ai_video':
        return <AiVideoGenerationModule />;
      case 'automation':
        return <AutomationModule />;
      case 'finance':
        return <FinanceModule />;
      case 'contracts':
        return <ContractsModule />;
      case 'integrations':
        return <IntegrationsModule />;
      case 'imports':
        return <DataImportModule />;
      case 'team':
        return <TeamApprovalsModule />;
      case 'billing':
      case 'upgrade':
        return <BillingModule />;
      case 'reports':
        return <ReportsModule />;
      case 'settings':
        return <SettingsModule />;
      case 'platform_admin':
        return <PlatformAdminModule />;
      default:
        return <CommandCentreModule />;
    }
  };

  return (
    <div className="min-h-screen flex bg-[#f7f9f7] text-[#15221b]">
      <Sidebar isOpen={mobileMenuOpen} onCloseMobile={() => setMobileMenuOpen(false)} />

      <main className="flex-1 md:ml-[272px] min-w-0 flex flex-col">
        <Topbar
          onToggleMobileMenu={() => setMobileMenuOpen((prev) => !prev)}
          globalSearch={globalSearch}
          onGlobalSearchChange={(q) => {
            setGlobalSearch(q);
            if (q.trim() && currentSection === 'dashboard') {
              setCurrentSection('crm');
            }
          }}
          onOpenQuickAction={() => setQuickActionOpen(true)}
          onToggleGuide={() => setGuideOpen((open) => !open)}
          guideOpen={guideOpen}
        />

        <div className="dsp-workspace-content p-4 md:p-[30px_34px_54px] max-w-[1600px] w-full mx-auto">
          {currentSection !== 'platform_admin' && <TrialAndUsageBanner />}
          <Suspense fallback={<div className="min-h-[420px] rounded-xl border border-[#e6ece8] bg-white p-6 animate-pulse"><div className="h-5 w-48 rounded bg-[#edf2ee]"/><div className="mt-4 h-3 w-72 max-w-full rounded bg-[#f1f4f2]"/><div className="mt-8 grid grid-cols-1 gap-4 sm:grid-cols-3"><div className="h-28 rounded-lg bg-[#f1f4f2]"/><div className="h-28 rounded-lg bg-[#f1f4f2]"/><div className="h-28 rounded-lg bg-[#f1f4f2]"/></div></div>}>{renderSection()}</Suspense>
        </div>
      </main>
      {guideOpen && (
        <div className="fixed inset-0 z-30 md:static md:z-auto md:w-[370px] md:shrink-0 md:h-screen md:sticky md:top-0">
          <button type="button" aria-label="Close section guide overlay" onClick={() => setGuideOpen(false)} className="absolute inset-0 bg-black/25 md:hidden" />
          <div className="absolute right-0 top-0 bottom-0 w-[min(420px,100vw)] md:static md:w-full md:h-screen md:border-l md:border-[#e6ece8]">
            <SectionGuide section={currentSection} availableSections={Object.keys(sectionPermissions).filter(sectionAllowed) as NavSectionKey[]} onNavigate={(section) => setCurrentSection(section)} onClose={() => setGuideOpen(false)} />
          </div>
        </div>
      )}
      <UpgradePromptModal />

      <ModalShell
        isOpen={quickActionOpen}
        title="Quick workspace action"
        subtitle={`Jump directly to a workflow in ${activeOrganization?.name || 'All Workspaces'}`}
        onClose={() => setQuickActionOpen(false)}
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {[
            { label: 'Capture CRM Lead', section: 'crm' as const },
            { label: 'Ask DSP AI Brain', section: 'ai' as const },
            { label: 'Draft Marketing Campaign', section: 'marketing' as const },
            { label: 'Create Social Content', section: 'content' as const },
            { label: 'Propose Ad Campaign', section: 'ads' as const },
            { label: 'Propose Programmatic Campaign', section: 'programmatic' as const },
            { label: 'Import CSV / Supabase Data', section: 'imports' as const },
          ].map((act) => (
            <button
              key={act.label}
              onClick={() => {
                setCurrentSection(act.section);
                setQuickActionOpen(false);
              }}
              className="p-3 rounded-lg border border-[#e6ece8] bg-[#fafcfb] hover:bg-[#eaf5ee] hover:border-[#9bd4b1] text-left text-xs font-bold text-[#15221b] cursor-pointer"
            >
              {act.label} →
            </button>
          ))}
        </div>
      </ModalShell>

      {toastMessage && (
        <div className="fixed right-5 bottom-5 bg-[#143a25] text-white px-4 py-3 rounded-[9px] shadow-lg z-50 text-xs font-medium max-w-sm">
          {toastMessage}
        </div>
      )}
    </div>
  );
};

export default function App() {
  return (
    <AppProvider>
      <DspSmartShell />
    </AppProvider>
  );
}
