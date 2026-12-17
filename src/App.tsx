/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */
import React, { useEffect, useState } from 'react';
import { AppProvider, useApp } from './contexts/AppContext';
import { AuthScreen } from './modules/auth/AuthScreen';
import { StaffInvitationOnboarding } from './modules/auth/StaffInvitationOnboarding';
import { PublicHomepage } from './modules/marketing/PublicHomepage';
import { HelpCenter } from './modules/marketing/HelpCenter';
import { Sidebar } from './components/layout/Sidebar';
import { Topbar } from './components/layout/Topbar';
import { CommandCentreModule } from './modules/dashboard/CommandCentreModule';
import { ClientWorkspacesModule } from './modules/organizations/ClientWorkspacesModule';
import { CrmPipelineModule } from './modules/crm/CrmPipelineModule';
import { LeadEngagementModule } from './modules/crm/LeadEngagementModule';
import { BusinessIntelligenceModule } from './modules/analytics/BusinessIntelligenceModule';
import { StaffPortalModule } from './modules/analytics/StaffPortalModule';
import { MarketingCampaignsModule } from './modules/marketing/MarketingCampaignsModule';
import { ContentStudioModule } from './modules/content/ContentStudioModule';
import { AdvertisingModule } from './modules/ads/AdvertisingModule';
import { UnifiedInboxModule } from './modules/inbox/UnifiedInboxModule';
import { AiBrainModule } from './modules/ai/AiBrainModule';
import { AutomationModule } from './modules/automation/AutomationModule';
import { StudentsModule } from './modules/students/StudentsModule';
import { FinanceModule } from './modules/finance/FinanceModule';
import { ContractsModule } from './modules/contracts/ContractsModule';
import { IntegrationsModule } from './modules/integrations/IntegrationsModule';
import { DataImportModule } from './modules/imports/DataImportModule';
import { TeamApprovalsModule } from './modules/team/TeamApprovalsModule';
import { BillingModule } from './modules/billing/BillingModule';
import { ReportsModule } from './modules/analytics/ReportsModule';
import { SettingsModule } from './modules/settings/SettingsModule';
import { ProgrammaticDeskModule } from './modules/programmatic/ProgrammaticDeskModule';
import { PublisherNetworkModule } from './modules/programmatic/PublisherNetworkModule';
import { AdInventoryModule } from './modules/programmatic/AdInventoryModule';
import { SupplyPartnersModule } from './modules/programmatic/SupplyPartnersModule';
import { PlatformAdminModule } from './modules/platformAdmin/PlatformAdminModule';
import {
  TrialAndUsageBanner,
  UpgradePromptModal,
} from './components/billing/ContextualUpgradeBanner';
import { ModalShell } from './components/ui/DataPrimitives';

type PublicView = 'home' | 'login' | 'register' | 'admin_login' | 'help';

function resolveInitialPublicView(): PublicView {
  if (typeof window === 'undefined') return 'home';
  const path = window.location.pathname.toLowerCase();
  if (path.startsWith('/help')) return 'help';
  if (path.startsWith('/platform-admin')) return 'admin_login';
  if (path.startsWith('/register') || path.startsWith('/signup')) return 'register';
  if (path.startsWith('/login') || path.startsWith('/signin') || path.startsWith('/upgrade')) {
    return 'login';
  }
  return 'home';
}

const DspSmartShell: React.FC = () => {
  const {
    user,
    loading,
    currentSection,
    setCurrentSection,
    hasPermission,
    toastMessage,
    activeOrganization,
    supabaseRecoveryMode,
    workspace,
  } = useApp();

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [globalSearch, setGlobalSearch] = useState('');
  const [quickActionOpen, setQuickActionOpen] = useState(false);
  const [publicView, setPublicView] = useState<PublicView>(resolveInitialPublicView);
  const [isStaffInviteRoute, setIsStaffInviteRoute] = useState<boolean>(() =>
    typeof window !== 'undefined' && window.location.pathname.toLowerCase().startsWith('/staff-invite')
  );

  const sectionPermissions: Record<string, string[]> = {
    dashboard: ['reports.read','org.manage','dashboard.read'], clients: ['org.manage','clients.read'],
    crm: ['crm.read','crm.write'], engagement: ['marketing.read','marketing.write'],
    intelligence: ['reports.read','okr.read','okr.review','org.manage'], marketing: ['marketing.read','marketing.write'],
    content: ['content.read','content.write'], ads: ['ads.read','ads.write'], inbox: ['inbox.read','inbox.reply'],
    programmatic: ['programmatic.read','programmatic.write'], publishers: ['publishers.read','publishers.write'],
    inventory: ['inventory.read','inventory.write'], supply: ['supply.read','supply.write'], ai: ['ai.use'],
    automation: ['automation.read','automation.write'], students: ['students.read','students.write'],
    finance: ['finance.read','finance.write'], contracts: ['contracts.read','contracts.write'],
    integrations: ['integrations.read','integrations.write'], imports: ['imports.write','crm.write'],
    team: ['team.manage','staff.manage','approvals.review'], billing: ['billing.read','org.manage'],
    reports: ['reports.read'], settings: ['org.manage','settings.manage'],
  };
  const sectionAllowed = (section: string) =>
    section === 'staff_portal' || section === 'upgrade' || Boolean(user?.isPlatformSuperAdmin) ||
    (sectionPermissions[section] || []).some((permission) => hasPermission(permission));


  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onPopState = () => {
      setPublicView(resolveInitialPublicView());
      setIsStaffInviteRoute(window.location.pathname.toLowerCase().startsWith('/staff-invite'));
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  useEffect(() => {
    if (!user) {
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
      if (loginOrCallbackPath || path === '/' || path === '/platform-admin') {
        const targetPath = currentSection === 'upgrade'
          ? '/upgrade'
          : currentSection === 'platform_admin' || user.isPlatformSuperAdmin
          ? '/admin-dashboard'
          : dashboardPath;
        if (path !== targetPath) window.history.replaceState({}, '', targetPath);
      }
    }
  }, [user, currentSection]);

  useEffect(() => {
    if (
      user &&
      currentSection === 'dashboard' &&
      hasPermission('okr.self') &&
      !hasPermission('reports.read') &&
      !hasPermission('crm.read') &&
      !hasPermission('org.manage') &&
      !user.isPlatformSuperAdmin
    ) {
      setCurrentSection('staff_portal');
    }
  }, [user, currentSection, hasPermission, setCurrentSection]);

  useEffect(() => {
    if (user && currentSection !== 'staff_portal' && !sectionAllowed(currentSection)) {
      setCurrentSection('staff_portal');
    }
  }, [user, currentSection, workspace?.permissions.join('|')]);

  const navigatePublic = (view: PublicView, targetPath: string) => {
    window.scrollTo({ top: 0 });
    if (typeof window !== 'undefined' && window.location.pathname !== targetPath) {
      window.history.pushState({}, '', targetPath);
    }
    if (view !== 'admin_login' && currentSection === 'platform_admin') {
      setCurrentSection('dashboard');
    }
    setPublicView(view);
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

  if (publicView === 'help') return <HelpCenter />;

  if (supabaseRecoveryMode) {
    return (
      <AuthScreen
        key="recovery"
        initialMode="login"
        onBackToHome={() => navigatePublic('home', '/')}
      />
    );
  }

  if (!user) {
    if (publicView === 'home') {
      return (
        <PublicHomepage
          onLogin={() => navigatePublic('login', '/login')}
          onStartTrial={() => navigatePublic('register', '/register')}
        />
      );
    }
    return (
      <AuthScreen
        key={publicView}
        initialMode={publicView === 'register' ? 'register' : 'login'}
        isPlatformAdminPortal={publicView === 'admin_login'}
        onBackToHome={() => navigatePublic('home', '/')}
      />
    );
  }

  const renderSection = () => {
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
      case 'automation':
        return <AutomationModule />;
      case 'students':
        return <StudentsModule />;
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
    <div className="min-h-screen flex bg-[#f5f8f6] text-[#15221b]">
      <Sidebar isOpen={mobileMenuOpen} onCloseMobile={() => setMobileMenuOpen(false)} />

      <main className="flex-1 md:ml-[258px] min-w-0 flex flex-col">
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
        />

        <div className="p-4 md:p-[28px_30px_50px] max-w-[1500px] w-full mx-auto">
          {currentSection !== 'platform_admin' && <TrialAndUsageBanner />}
          {renderSection()}
        </div>
      </main>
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
