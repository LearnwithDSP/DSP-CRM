import React from 'react';
import {
  LayoutGrid,
  Building2,
  Target,
  Send,
  FileText,
  FileSignature,
  TrendingUp,
  Mail,
  Sparkles,
  RefreshCw,
  Plug,
  Users,
  CreditCard,
  BarChart3,
  BrainCircuit,
  MessageCircle,
  Settings,
  GraduationCap,
  Database,
  LogOut,
  Radio,
  Globe2,
  Layers,
  ArrowLeftRight,
  Wallet,
  ShieldCheck,
  ClipboardCheck,
  Clapperboard,
} from 'lucide-react';
import { useApp } from '../../contexts/AppContext';
import type { NavSectionKey } from '../../types/dspSmart';
import { HelpTip } from '../ui/HelpTip';

interface SidebarProps {
  isOpen: boolean;
  onCloseMobile: () => void;
}

export const SECTION_LABELS: Record<NavSectionKey, string> = {
  contracts: 'Client contracts & invoices',
  dashboard: 'Command centre',
  clients: 'Client workspaces',
  crm: 'CRM & pipeline',
  engagement: 'Lead engagement',
  email_marketing: 'Email Marketing Studio',
  intelligence: 'Business intelligence',
  staff_portal: 'My execution portal',
  marketing: 'Marketing campaigns',
  content: 'Content studio',
  ads: 'Advertising',
  inbox: 'Unified inbox',
  programmatic: 'DSP command desk',
  publishers: 'Publisher network',
  inventory: 'Ad inventory',
  supply: 'Supply partners',
  ai: 'DSP AI Brain',
  ai_video: 'AI Video Generation',
  automation: 'Automations',
  students: 'Students & coaching',
  finance: 'Media finance',
  integrations: 'Integrations',
  imports: 'Data import & sync',
  team: 'Team & approvals',
  billing: 'Plans & billing',
  upgrade: 'Upgrade & trial',
  reports: 'Reports & analytics',
  settings: 'Settings',
  platform_admin: 'Platform Control Centre',
};

export const Sidebar: React.FC<SidebarProps> = ({ isOpen, onCloseMobile }) => {
  const {
    user,
    platformRole,
    isPlatformAdmin,
    organizations,
    activeOrgId,
    activeOrganization,
    workspace,
    currentSection,
    setCurrentSection,
    switchOrganization,
    hasPermission,
    logout,
  } = useApp();

  const openInboxCount = workspace?.inboxThreads.filter((t) => t.status === 'open').length || 0;
  const liveProgrammaticCount = (workspace?.programmaticCampaigns || []).filter((c) => c.status === 'delivering').length;
  const pendingProgrammaticCount = (workspace?.programmaticCampaigns || []).filter((c) => c.status === 'pending_approval').length;
  const verifiedPublisherCount = (workspace?.publisherProperties || []).filter((p) => p.verificationStatus === 'verified' && p.eligibility === 'eligible').length;
  const livePlacementCount = (workspace?.publisherPlacements || []).filter((p) => p.status === 'approved').length;
  const healthySupplyCount = (workspace?.supplyPartners || []).filter((p) => p.healthStatus === 'healthy').length;
  const pendingApprovals = workspace?.tasksAndApprovals.filter((t) => t.status === 'pending').length || 0;
  const billingSummary = workspace?.billingSummary;
  const showPlatformAdminLink = Boolean(
    (user?.isPlatformSuperAdmin || isPlatformAdmin || platformRole) &&
    activeOrganization?.organizationType === 'internal'
  );

  const isEntitled = (moduleKey: string) => {
    if (user?.isPlatformSuperAdmin || isPlatformAdmin) return true;
    if (activeOrgId === 'all') return true;
    if (!activeOrganization) return true;
    return activeOrganization.entitledModules.includes(moduleKey);
  };

  const sectionHelp: Partial<Record<NavSectionKey, string>> = {
    dashboard: 'Your high-level workspace overview, priorities and recent activity.',
    clients: 'Manage client workspaces and their account-level information.',
    crm: 'Manage contacts, lead records, opportunities and sales pipeline stages.',
    engagement: 'Prepare and review email and WhatsApp follow-up campaigns for lead segments.',
    email_marketing: 'Build email strategy, develop persuasive copy, approve campaigns and connect delivery automation.',
    marketing: 'Plan and monitor marketing campaigns across your connected channels.',
    content: 'Create, review, approve and schedule project content.',
    ads: 'Manage advertising campaigns, budgets and performance.',
    inbox: 'View and respond to customer conversations from connected channels.',
    intelligence: 'Connect business goals to performance, delivery and evidence-based decisions.',
    staff_portal: 'Your assigned daily deliverables, weighted performance scores and goal progress.',
    ai: 'Work with Paddy AI across supported project workflows.',
    ai_video: 'Generate video with your connected Runway Developer API project.',
    automation: 'Build and monitor rules that automate repeatable work.',
    finance: 'Review project financial activity, transactions and balances.',
    contracts: 'Manage client service agreements, recurring retainers and invoices.',
    reports: 'Explore detailed performance and attribution reports.',
    integrations: 'Connect external platforms and manage their permissions.',
    settings: 'Configure workspace preferences, users and project settings.',
    programmatic: 'Plan and monitor programmatic media buying campaigns.',
    publishers: 'Manage publisher partners, properties and verification.',
    inventory: 'Review available ad placements and inventory.',
    supply: 'Manage exchanges, supply partners and delivery connections.',
    students: 'Track learner records, coaching and education delivery.',
    imports: 'Bring existing records into the workspace and review import jobs.',
    team: 'Manage team responsibilities, pending tasks and approvals.',
    billing: 'Review subscription plans, invoices and billing status.',
    upgrade: 'Review available plan options and restore restricted workspace access.',
    platform_admin: 'Manage platform-level operations, organizations and governance.',
  };

  const isAdminOrManager = Boolean(
    user?.isPlatformSuperAdmin ||
      isPlatformAdmin ||
      hasPermission('*') ||
      hasPermission('org.manage') ||
      hasPermission('team.manage') ||
      hasPermission('staff.manage') ||
      hasPermission('billing.read')
  );
  const isPureStaff = Boolean(!isAdminOrManager && hasPermission('okr.self') && !hasPermission('reports.read'));
  const canOpen = (permissions: string[]) => Boolean(
    user?.isPlatformSuperAdmin || isPlatformAdmin || permissions.some((permission) => hasPermission(permission))
  );

  const navGroups: {
    title: string;
    items: {
      key: NavSectionKey;
      label: string;
      icon: React.ReactNode;
      badge?: number;
      status?: string;
      visible?: boolean;
    }[];
  }[] = [
    {
      title: 'Overview',
      items: [
        { key: 'dashboard', label: 'Command centre', icon: <LayoutGrid className="w-4 h-4" />, visible: canOpen(['reports.read','org.manage','dashboard.read']) },
        {
          key: 'staff_portal',
          label: 'My execution portal',
          icon: <ClipboardCheck className="w-4 h-4" />,
          visible: Boolean(
            hasPermission('okr.self') ||
              hasPermission('org.manage') ||
              hasPermission('okr.review') ||
              hasPermission('reports.read')
          ),
        },
        {
          key: 'clients',
          label: 'Client workspaces',
          icon: <Building2 className="w-4 h-4" />,
          badge: organizations.length,
          visible: !isPlatformAdmin && !isPureStaff && organizations.length > 1,
        },
      ],
    },
    {
      title: 'Growth engine',
      items: [
        { key: 'crm', label: 'CRM & pipeline', icon: <Target className="w-4 h-4" />, visible: canOpen(['crm.read','crm.write']) && isEntitled('crm') },
        { key: 'engagement', label: 'Lead engagement', icon: <MessageCircle className="w-4 h-4" />, visible: canOpen(['engagement.read','engagement.write','crm.read','crm.write','marketing.read','marketing.write']) && isEntitled('crm') },
        { key: 'email_marketing', label: 'Email Marketing Studio', icon: <Mail className="w-4 h-4" />, visible: canOpen(['marketing.read','marketing.write']) && isEntitled('marketing') },
        { key: 'marketing', label: 'Marketing campaigns', icon: <Send className="w-4 h-4" />, visible: canOpen(['marketing.read','marketing.write']) && isEntitled('marketing') },
        { key: 'content', label: 'Content studio', icon: <FileText className="w-4 h-4" />, visible: canOpen(['content.read','content.write']) && isEntitled('content') },
        { key: 'ai_video', label: 'AI Video Generation', icon: <Clapperboard className="w-4 h-4" />, visible: canOpen(['ai.use','content.read','content.write']) && isEntitled('content') },
        { key: 'ads', label: 'Advertising', icon: <TrendingUp className="w-4 h-4" />, visible: canOpen(['ads.read','ads.write']) && isEntitled('ads') },
        {
          key: 'inbox',
          label: 'Unified inbox',
          icon: <Mail className="w-4 h-4" />,
          badge: openInboxCount > 0 ? openInboxCount : undefined,
          visible: canOpen(['inbox.read','inbox.write','inbox.reply']) && isEntitled('inbox'),
        },
      ],
    },
    {
      title: 'Programmatic advertising',
      items: [
        { key: 'programmatic', label: 'DSP command desk', icon: <Radio className="w-4 h-4" />, status: liveProgrammaticCount > 0 ? undefined : pendingProgrammaticCount > 0 ? 'Awaiting approval' : 'Coming soon', visible: canOpen(['programmatic.read','programmatic.write']) && isEntitled('programmatic') },
        { key: 'publishers', label: 'Publisher network', icon: <Globe2 className="w-4 h-4" />, status: verifiedPublisherCount > 0 ? undefined : 'Coming soon', visible: !isPureStaff && Boolean(user?.isPlatformSuperAdmin || isEntitled('publishers')) },
        { key: 'inventory', label: 'Ad inventory', icon: <Layers className="w-4 h-4" />, status: livePlacementCount > 0 ? undefined : 'Coming soon', visible: !isPureStaff && Boolean(user?.isPlatformSuperAdmin || isEntitled('inventory')) },
        { key: 'supply', label: 'Supply partners', icon: <ArrowLeftRight className="w-4 h-4" />, status: healthySupplyCount > 0 ? undefined : 'Coming soon', visible: !isPureStaff && Boolean(user?.isPlatformSuperAdmin || isEntitled('supply')) },
      ],
    },
    {
      title: 'Intelligence & operations',
      items: [
        { key: 'ai', label: 'DSP AI Brain', icon: <Sparkles className="w-4 h-4" />, visible: canOpen(['ai.use']) && isEntitled('ai') },
        { key: 'automation', label: 'Automations', icon: <RefreshCw className="w-4 h-4" />, visible: canOpen(['automation.read','automation.write']) && isEntitled('automation') },
        { key: 'students', label: 'Students & coaching', icon: <GraduationCap className="w-4 h-4" />, visible: !isPureStaff && isEntitled('students') },
        { key: 'integrations', label: 'Integrations', icon: <Plug className="w-4 h-4" />, visible: canOpen(['integrations.read','integrations.write']) && isEntitled('integrations') },
        { key: 'imports', label: 'Data import & sync', icon: <Database className="w-4 h-4" />, visible: !isPureStaff && Boolean(user?.isPlatformSuperAdmin || isEntitled('imports')) },
        {
          key: 'team',
          label: 'Team & approvals',
          icon: <Users className="w-4 h-4" />,
          badge: pendingApprovals > 0 ? pendingApprovals : undefined,
          visible: !isPureStaff,
        },
      ],
    },
    {
      title: 'Business management',
      items: [
        {
          key: 'upgrade',
          label: billingSummary?.isReadOnly
            ? 'Restore workspace'
            : billingSummary?.daysRemaining !== null && billingSummary?.daysRemaining !== undefined
            ? `Upgrade (${billingSummary.daysRemaining}d left)`
            : 'Upgrade plan',
          icon: <CreditCard className="w-4 h-4" />,
          visible:
            !isPureStaff &&
            Boolean(
              billingSummary &&
                (billingSummary.isReadOnly ||
                  billingSummary.lifecycleState === 'active_trial' ||
                  billingSummary.lifecycleState === 'trial_ending_soon' ||
                  billingSummary.lifecycleState === 'grace_period')
            ),
        },
        { key: 'contracts', label: 'Contracts & invoices', icon: <FileSignature className="w-4 h-4" />, visible: canOpen(['contracts.read','contracts.write','finance.read','billing.read']) && !isPureStaff && isEntitled('finance') },
        { key: 'billing', label: (hasPermission('ai.use') || hasPermission('content.write')) && !hasPermission('billing.read') && !hasPermission('org.manage') ? 'AI credits' : 'Plans & billing', icon: <CreditCard className="w-4 h-4" />, visible: canOpen(['billing.read','org.manage','ai.use','content.write']) && (!isPureStaff || hasPermission('ai.use') || hasPermission('content.write')) },
        { key: 'finance', label: 'Media finance', icon: <Wallet className="w-4 h-4" />, visible: canOpen(['finance.read','finance.write']) && !isPureStaff && isEntitled('finance') },
        { key: 'intelligence', label: 'Business intelligence', icon: <BrainCircuit className="w-4 h-4" />, visible: canOpen(['reports.read','okr.read','okr.review']) && isEntitled('reports') },
        { key: 'reports', label: 'Reports & analytics', icon: <BarChart3 className="w-4 h-4" />, visible: canOpen(['reports.read']) && isEntitled('reports') },
        { key: 'settings', label: 'Settings', icon: <Settings className="w-4 h-4" />, visible: canOpen(['org.manage','settings.manage']) && !isPureStaff },
      ],
    },
    {
      title: 'Platform governance',
      items: [
        {
          key: 'platform_admin',
          label: 'Platform Control Centre',
          icon: <ShieldCheck className="w-4 h-4" />,
          visible: showPlatformAdminLink,
        },
      ],
    },
  ];

  return (
    <>
      {isOpen && (
        <div
          className="fixed inset-0 bg-black/40 z-30 md:hidden"
          onClick={onCloseMobile}
        />
      )}

      <aside
        className={`w-[258px] bg-[#10251a] text-[#dce9df] p-[20px_14px] flex flex-col fixed inset-y-0 left-0 z-40 overflow-y-auto transition-transform duration-200 ${
          isOpen ? 'translate-x-0' : '-translate-x-full md:translate-x-0'
        }`}
      >
        {/* Brand */}
        <div className="flex items-center gap-[11px] px-[10px] pt-[3px] pb-[20px] border-b border-[#294033]">
          <div className="w-[37px] h-[37px] rounded-[11px] bg-linear-to-br from-[#36c477] to-[#11733f] flex items-center justify-center text-white font-black text-[17px] shrink-0">
            D
          </div>
          <div>
            <strong className="text-[16px] tracking-[0.5px] text-white block leading-tight">
              DSP SMART
            </strong>
            <small className="block text-[#9eb5a5] text-[10px] tracking-[1.5px] mt-[1px] uppercase">
              Growth Operating System
            </small>
          </div>
        </div>

        {/* Workspace Switcher */}
        <div className="my-[16px] mx-[3px] p-[11px] bg-[#1b3627] border border-[#31513c] rounded-[12px]">
          <label className="block text-[10px] text-[#9fb6a5] uppercase tracking-[1px] mb-[7px] font-bold">
            Active workspace
          </label>
          <select
            value={activeOrgId}
            onChange={(e) => {
              const nextOrg = organizations.find((org) => org.id === e.target.value);
              switchOrganization(e.target.value);
              if (currentSection === 'platform_admin' && nextOrg?.organizationType !== 'internal') {
                setCurrentSection('dashboard');
              }
            }}
            className="w-full bg-[#10251a] text-white border border-[#3b5b46] p-[8px_9px] rounded-[8px] text-[12px] outline-none cursor-pointer"
          >
            {organizations.map((org) => (
              <option key={org.id} value={org.id}>
                {org.name} · {org.organizationType === 'internal' ? 'Internal' : org.commercialModel.replace('_', ' ')}
              </option>
            ))}
          </select>
        </div>

        {/* Navigation Groups */}
        <nav className="flex-1 space-y-2">
          {navGroups.map((grp) => {
            const visibleItems = grp.items.filter((i) => i.visible !== false);
            if (visibleItems.length === 0) return null;
            return (
              <div key={grp.title} className="my-2">
                <div className="px-[11px] py-[6px] text-[#829d8b] text-[10px] uppercase tracking-[1.3px] font-bold">
                  {grp.title}
                </div>
                <div className="space-y-0.5">
                  {visibleItems.map((item) => {
                    const isActive = currentSection === item.key;
                    return (
                      <button
                        key={item.key}
                        onClick={() => {
                          setCurrentSection(item.key);
                          onCloseMobile();
                        }}
                        className={`w-full border-0 text-left px-[11px] py-[9px] rounded-[8px] flex items-center gap-[11px] text-[13px] transition-colors cursor-pointer ${
                          isActive
                            ? 'bg-[#254b34] text-white font-semibold shadow-[inset_3px_0_#48d084]'
                            : 'bg-transparent text-[#c6d7cb] hover:bg-[#254b34]/60 hover:text-white'
                        }`}
                      >
                        <span className="w-[17px] flex items-center justify-center opacity-95 shrink-0">
                          {item.icon}
                        </span>
                        <span className="truncate">{item.label}</span>
                        {item.status && <span className="ml-auto shrink-0 rounded-full border border-[#d3b76b]/30 bg-[#8b6a25]/20 px-1.5 py-0.5 text-[8px] font-bold uppercase tracking-wide text-[#f2d58b]">{item.status}</span>}
                        {sectionHelp[item.key] && <span className="ml-auto shrink-0" onClick={(event) => event.stopPropagation()}><HelpTip title={item.label}>{sectionHelp[item.key]}</HelpTip></span>}
                        {item.badge !== undefined && (
                          <span className="ml-auto bg-[#bdebd0] text-[#155b35] rounded-full px-[7px] py-[1px] text-[10px] font-extrabold tabular-nums">
                            {item.badge}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </nav>

        {/* Bottom User Profile & Sign Out */}
        <div className="mt-4 border-t border-[#294033] pt-3 px-2 text-[#9fb5a5] text-[11px]">
          <div className="text-[10px] text-[#829d8b] mb-2">DSP SMART v3.0 · Production Build</div>
          <div className="flex items-center justify-between gap-2 text-white">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-full bg-[#d8f0e1] text-[#17633a] flex items-center justify-center font-extrabold text-xs shrink-0">
                {user?.avatarInitials || 'U'}
              </div>
              <div className="min-w-0">
                <strong className="text-[12px] block truncate">{user?.fullName}</strong>
                <div className="text-[10px] text-[#9fb5a5] truncate">
                  {user?.isPlatformSuperAdmin ? 'Super administrator' : 'Workspace member'}
                </div>
              </div>
            </div>
            <button
              onClick={logout}
              title="Sign out"
              className="p-1.5 rounded-md hover:bg-[#254b34] text-[#9fb5a5] hover:text-white cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </aside>
    </>
  );
};
