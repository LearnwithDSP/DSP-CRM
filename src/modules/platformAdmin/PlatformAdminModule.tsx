import React, { useCallback, useEffect, useState } from 'react';
import {
  ShieldCheck,
  ShieldAlert,
  LayoutDashboard,
  Building2,
  Briefcase,
  CreditCard,
  Receipt,
  UserCog,
  BarChart3,
  FileSearch,
  Sliders,
  Layers3,
  ArrowUpRight,
  RefreshCw,
  Lock,
  CheckCircle2,
  AlertTriangle,
} from 'lucide-react';
import { useApp } from '../../contexts/AppContext';
import { apiRequest, formatMoneyMinor } from '../../services/apiClient';
import { ModalShell, PageHeader, StatCard, StatusLabel } from '../../components/ui/DataPrimitives';
import { PlatformAdminBillingTab } from './PlatformAdminBillingTab';
import { PlatformAdminWorkspacePricingTab } from './PlatformAdminWorkspacePricingTab';
import { KnowledgeBaseAdminTab } from './KnowledgeBaseAdminTab';
import { PlatformAdminSalesLeadsTab } from './PlatformAdminSalesLeadsTab';
import { PlatformAdminMfaPanel } from './PlatformAdminMfaPanel';
import type { AdminTabKey, PlatformAdminBootstrap } from './platformAdminTypes';
import type { PlatformTeamRole } from '../../types/dspSmart';

export const ADMIN_TABS: { key: AdminTabKey; label: string; icon: React.ReactNode }[] = [
  { key: 'overview', label: 'Platform Overview', icon: <LayoutDashboard className="w-3.5 h-3.5" /> },
  { key: 'organizations', label: 'Organisations', icon: <Building2 className="w-3.5 h-3.5" /> },
  { key: 'sales_leads', label: 'Sales Leads', icon: <UserCog className="w-3.5 h-3.5" /> },
  { key: 'subscriptions', label: 'Subscriptions', icon: <CreditCard className="w-3.5 h-3.5" /> },
  { key: 'billing_revenue', label: 'Billing & Revenue', icon: <Receipt className="w-3.5 h-3.5" /> },
  { key: 'workspace_pricing', label: 'Workspace Pricing', icon: <Layers3 className="w-3.5 h-3.5" /> },
  { key: 'team_permissions', label: 'Team & Permissions', icon: <UserCog className="w-3.5 h-3.5" /> },
  { key: 'analytics', label: 'Platform Analytics', icon: <BarChart3 className="w-3.5 h-3.5" /> },
  { key: 'security_audit', label: 'Security & Audit Logs', icon: <FileSearch className="w-3.5 h-3.5" /> },
  { key: 'settings', label: 'Platform Settings', icon: <Sliders className="w-3.5 h-3.5" /> },
  { key: 'knowledge_base', label: 'Knowledge Base', icon: <FileSearch className="w-3.5 h-3.5" /> },
];

export interface PlatformAdminModuleProps {
  activeTab?: AdminTabKey;
  onActiveTabChange?: (tab: AdminTabKey) => void;
  showTabNavigation?: boolean;
}

export const PlatformAdminModule: React.FC<PlatformAdminModuleProps> = ({
  activeTab: controlledActiveTab,
  onActiveTabChange,
  showTabNavigation = true,
}) => {
  const {
    user,
    platformRole,
    isPlatformAdmin,
    setCurrentSection,
    showToast,
  } = useApp();

  const hasInternalAccess = Boolean(user?.isPlatformSuperAdmin || isPlatformAdmin);

  const [localActiveTab, setLocalActiveTab] = useState<AdminTabKey>('overview');
  const activeTab = controlledActiveTab ?? localActiveTab;
  const setActiveTab = (tab: AdminTabKey) => {
    if (onActiveTabChange) onActiveTabChange(tab);
    else setLocalActiveTab(tab);
  };
  const [data, setData] = useState<PlatformAdminBootstrap | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [r2Diagnostic, setR2Diagnostic] = useState<Record<string, any> | null>(null);
  const [r2DiagnosticLoading, setR2DiagnosticLoading] = useState(false);
  const [r2DiagnosticError, setR2DiagnosticError] = useState<string | null>(null);
  const [browserUploadStatus, setBrowserUploadStatus] = useState<{ provider?: 'r2' | 'backblaze-b2'; verified: boolean; ruleCount: number } | null>(null);
  const [browserUploadLoading, setBrowserUploadLoading] = useState(false);
  const [browserUploadError, setBrowserUploadError] = useState<string | null>(null);

  // Filters
  const [orgSearch, setOrgSearch] = useState('');
  const [orgStatusFilter, setOrgStatusFilter] = useState('all');
  const [userSearch, setUserSearch] = useState('');
  const [campaignKindFilter, setCampaignKindFilter] = useState<'all' | 'paid_ad' | 'programmatic' | 'lifecycle'>('all');

  // Organisation status management (no tenant workspace switching)
  // Suspend / Reactivate Org Modal
  const [statusModal, setStatusModal] = useState<{
    orgId: string;
    orgName: string;
    targetStatus: 'active' | 'suspended';
  } | null>(null);
  const [statusReason, setStatusReason] = useState('');

  // Team Member Form
  const [newTeamEmail, setNewTeamEmail] = useState('');
  const [newTeamName, setNewTeamName] = useState('');
  const [newTeamRole, setNewTeamRole] = useState<PlatformTeamRole>('dsp_operations');
  const [newTeamDept, setNewTeamDept] = useState('DSP Academy Operations');

  const fetchBootstrap = useCallback(async () => {
    if (!hasInternalAccess) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await apiRequest<PlatformAdminBootstrap>('/api/platform-admin/bootstrap');
      setData(res);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Unable to load Platform Admin Control Centre.');
    } finally {
      setLoading(false);
    }
  }, [hasInternalAccess]);

  useEffect(() => {
    void fetchBootstrap();
  }, [fetchBootstrap]);

  const runR2Diagnostics = async () => {
    setR2DiagnosticLoading(true);
    setR2DiagnosticError(null);
    setR2Diagnostic(null);
    try {
      const report = await apiRequest<Record<string, any>>('/api/platform-admin/storage-diagnostics', {
        method: 'POST',
        body: JSON.stringify({}),
      });
      setR2Diagnostic(report);
    } catch (err: any) {
      setR2DiagnosticError(
        err?.status === 401
          ? 'Your admin session has expired. Sign out and sign in again, then retry.'
          : err?.status === 403
          ? 'Your account is signed in but does not have platform-admin permission.'
          : err?.message || 'Object storage diagnostics could not be completed.'
      );
    } finally {
      setR2DiagnosticLoading(false);
    }
  };
  const configureBrowserUploadAccess = async () => {
    setBrowserUploadLoading(true);
    setBrowserUploadError(null);
    try {
      const status = await apiRequest<{ provider?: 'r2' | 'backblaze-b2'; verified: boolean; ruleCount: number }>(
        '/api/platform-admin/browser-upload-access/configure',
        { method: 'POST', body: JSON.stringify({}) }
      );
      setBrowserUploadStatus(status);
      if (!status.verified) throw new Error('Browser upload access was changed but could not be verified.');
      showToast('Browser upload access configured and verified.');
    } catch (err: any) {
      setBrowserUploadError(err?.message || 'Unable to configure browser upload access.');
      setBrowserUploadStatus(null);
    } finally {
      setBrowserUploadLoading(false);
    }
  };


  if (!hasInternalAccess) {
    return (
      <div className="max-w-xl mx-auto my-12 bg-white border border-[#e6ece8] rounded-[14px] p-8 text-center shadow-[0_10px_35px_rgba(23,49,34,0.05)]">
        <div className="w-12 h-12 rounded-full bg-[#fff1f1] text-[#b34848] flex items-center justify-center mx-auto mb-4">
          <ShieldAlert className="w-6 h-6" />
        </div>
        <div className="text-[11px] font-extrabold uppercase tracking-[0.12em] text-[#b34848] mb-1">
          403 · Access Restricted
        </div>
        <h2 className="text-xl font-bold text-[#15221b] mb-2">
          Platform Administration Restricted
        </h2>
        <p className="text-xs text-[#69776e] leading-relaxed mb-5">
          The Super Admin Control Centre (/platform-admin) is isolated exclusively for authorized DSP Academy platform administrators. Customer accounts and workspace roles cannot grant platform-level privileges.
        </p>
        <button
          onClick={() => setCurrentSection('dashboard')}
          className="px-4 py-2 rounded-lg bg-[#16834b] hover:bg-[#116d3e] text-white text-xs font-bold cursor-pointer"
        >
          Return to workspace
        </button>
      </div>
    );
  }

  const handleConfirmStatusChange = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!statusModal) return;
    try {
      await apiRequest(`/api/platform-admin/organizations/${statusModal.orgId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({
          status: statusModal.targetStatus,
          reason: statusReason.trim() || `Status updated by ${user?.fullName}`,
        }),
      });
      setStatusModal(null);
      setStatusReason('');
      await fetchBootstrap();
      showToast(`Organization marked ${statusModal.targetStatus}.`);
    } catch (err: any) {
      showToast(err?.message || 'Failed to update organization status.');
    }
  };

  const handleAddPlatformTeam = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTeamEmail.trim()) return;
    try {
      await apiRequest('/api/platform-admin/team', {
        method: 'POST',
        body: JSON.stringify({
          email: newTeamEmail.trim(),
          fullName: newTeamName.trim() || undefined,
          platformRole: newTeamRole,
          department: newTeamDept.trim(),
        }),
      });
      setNewTeamEmail('');
      setNewTeamName('');
      await fetchBootstrap();
      showToast('Platform team role granted and logged.');
    } catch (err: any) {
      showToast(err?.message || 'Unable to update platform team.');
    }
  };

  const handleTogglePlatformMember = async (id: string, isActive: boolean) => {
    try {
      await apiRequest(`/api/platform-admin/team/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: !isActive }),
      });
      await fetchBootstrap();
      showToast(`Platform team member ${!isActive ? 'activated' : 'deactivated'}.`);
    } catch (err: any) {
      showToast(err?.message || 'Unable to update member status.');
    }
  };

  if (loading && !data) {
    return (
      <div className="space-y-4">
        <PlatformAdminMfaPanel isPlatformAdmin={hasInternalAccess} />
        <div className="bg-white border border-[#e6ece8] rounded-[13px] p-8 text-center text-xs text-[#718078]">
          Loading DSP SMART Super Admin Control Centre…
        </div>
      </div>
    );
  }

  if (errorMsg || !data) {
    return (
      <div className="space-y-4">
        <PlatformAdminMfaPanel
          isPlatformAdmin={hasInternalAccess}
          onVerified={() => void fetchBootstrap()}
        />
        <div className="bg-white border border-[#f5c2c2] rounded-[13px] p-6 text-xs text-[#b34848]">
          <strong className="block mb-1">Control Centre Error</strong>
          <p className="m-0 mb-3">{errorMsg || 'Unable to load platform administration records.'}</p>
          <button
            onClick={() => void fetchBootstrap()}
            className="px-3 py-1.5 rounded-lg bg-[#16834b] text-white font-bold cursor-pointer"
          >
            Retry
          </button>
        </div>
      </div>
    );
  }

  const filteredOrgs = data.organizations.filter((o) => {
    const matchesQ =
      !orgSearch.trim() ||
      o.name.toLowerCase().includes(orgSearch.toLowerCase()) ||
      o.industry.toLowerCase().includes(orgSearch.toLowerCase()) ||
      o.ownerName.toLowerCase().includes(orgSearch.toLowerCase()) ||
      o.ownerEmail.toLowerCase().includes(orgSearch.toLowerCase());
    const matchesStatus =
      orgStatusFilter === 'all' ||
      o.status === orgStatusFilter ||
      o.billingSummary.lifecycleState === orgStatusFilter;
    return matchesQ && matchesStatus;
  });

  const filteredUsers = data.users.filter(
    (u) =>
      !userSearch.trim() ||
      u.fullName.toLowerCase().includes(userSearch.toLowerCase()) ||
      u.email.toLowerCase().includes(userSearch.toLowerCase())
  );

  const filteredCampaigns = data.campaigns.filter(
    (c) => campaignKindFilter === 'all' || c.kind === campaignKindFilter
  );

  const lifecycleCounts = data.organizations
    .filter((o) => o.organizationType !== 'internal')
    .reduce<Record<string, number>>((acc, org) => {
      const st = org.billingSummary.lifecycleState;
      acc[st] = (acc[st] || 0) + 1;
      return acc;
    }, {});

  return (
    <div>
      <PageHeader
        eyebrow={`DSP Academy Platform Governance · ${data.isPlatformAdmin ? 'Super Admin' : 'DSP Operations'}`}
        title="Platform Control Centre"
        subtitle="Platform governance for organisations, subscriptions, entitlements, usage, revenue and account security. Customer workspaces remain private."
        actions={
          <>
            <button
              onClick={() => void fetchBootstrap()}
              className="px-3.5 py-2 rounded-lg bg-white border border-[#e6ece8] hover:bg-[#f5f8f6] text-[#33453a] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Refresh
            </button>
            <button
              onClick={() => setCurrentSection('dashboard')}
              className="px-3.5 py-2 rounded-lg bg-[#10251a] hover:bg-[#193827] text-white text-xs font-bold cursor-pointer"
            >
              Exit Admin View
            </button>
          </>
        }
      />

      {showTabNavigation && (
        <div className="bg-white border border-[#e6ece8] rounded-[12px] p-1.5 mb-5 flex flex-wrap gap-1">
          {ADMIN_TABS.map((tab) => {
            const isCurrent = activeTab === tab.key;
            const adminOnlyTab =
              tab.key === 'sales_leads' || tab.key === 'settings' || tab.key === 'team_permissions' || tab.key === 'subscriptions' || tab.key === 'workspace_pricing' || tab.key === 'knowledge_base';
            if (adminOnlyTab && !data.isPlatformAdmin) return null;
            return (
              <button
                key={tab.key}
                onClick={() => setActiveTab(tab.key)}
                className={`px-3 py-2 rounded-[8px] text-[12px] font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                  isCurrent
                    ? 'bg-[#16834b] text-white'
                    : 'text-[#52635a] hover:bg-[#f5f8f6] hover:text-[#15221b]'
                }`}
              >
                {tab.icon}
                <span>{tab.key === 'organizations' ? `Organisations (${data.organizations.length})` : tab.label}</span>
              </button>
            );
          })}
        </div>
  
  
      )}
      
      {/* 1. PLATFORM OVERVIEW */}
      {activeTab === 'overview' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <StatCard
              label="Customer accounts"
              value={data.overview.clientOrganizations}
              detail={`${data.overview.totalOrganizations} first-level accounts`}
              icon={<Building2 className="w-4 h-4" />}
            />
            <StatCard
              label="Active trials & paid"
              value={`${data.overview.activeTrials} trials · ${data.overview.activeSubscriptions} paid`}
              detail={`${data.overview.readOnlyExpiredTrials} read-only expired`}
              icon={<CreditCard className="w-4 h-4" />}
            />
            <StatCard
              label="Active customer workspaces"
              value={data.overview.activeProjects}
              detail={`${data.overview.totalProjects} paid and trial workspaces`}
              icon={<Briefcase className="w-4 h-4" />}
            />
            <StatCard
              label="Settled SaaS revenue"
              value={formatMoneyMinor(data.overview.totalPaidRevenueMinor)}
              detail={`${formatMoneyMinor(data.overview.openInvoicesMinor)} open invoices`}
              icon={<Receipt className="w-4 h-4" />}
            />
          </div>

          <PlatformAdminMfaPanel
            isPlatformAdmin={Boolean(data.isPlatformAdmin || user?.isPlatformSuperAdmin || isPlatformAdmin)}
            onVerified={() => void fetchBootstrap()}
          />

          <div className="bg-white border border-[#e6ece8] rounded-[13px] p-4 space-y-3 mb-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-[14px] font-bold text-[#15221b] m-0">Browser upload access</h3>
                <p className="text-[11px] text-[#718078] mt-1 mb-0">Configure and verify the secure browser permissions needed for direct media uploads. Existing unrelated access rules are preserved.</p>
              </div>
              <button type="button" onClick={() => void configureBrowserUploadAccess()} disabled={browserUploadLoading}
                className="px-3.5 py-2 rounded-lg bg-[#10251a] hover:bg-[#193827] disabled:opacity-60 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer">
                <ShieldCheck className={`w-3.5 h-3.5 ${browserUploadLoading ? 'animate-pulse' : ''}`} />
                {browserUploadLoading ? 'Configuring…' : 'Configure & verify'}
              </button>
            </div>
            {browserUploadStatus?.verified && (
              <div role="status" className="rounded-lg border border-[#d5eadb] bg-[#f5fbf6] p-3 text-xs text-[#22643b]">
                Browser upload permissions are configured and verified for {browserUploadStatus.provider === 'backblaze-b2' ? 'Backblaze B2' : 'Cloudflare R2'}. {browserUploadStatus.ruleCount} rule(s) are present.
              </div>
            )}
            {browserUploadError && <div role="alert" className="rounded-lg border border-[#f5c2c2] bg-[#fff7f7] p-3 text-xs text-[#9d3434]">{browserUploadError}</div>}
          </div>

          <div className="bg-white border border-[#e6ece8] rounded-[13px] p-4 space-y-3 mb-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-[14px] font-bold text-[#15221b] m-0">Object storage health</h3>
                <p className="text-[11px] text-[#718078] mt-1 mb-0">Secure server-side checks for upload, read, list and delete permissions on the active storage provider.</p>
              </div>
              <button type="button" onClick={() => void runR2Diagnostics()} disabled={r2DiagnosticLoading}
                className="px-3.5 py-2 rounded-lg bg-[#16834b] hover:bg-[#116d3e] disabled:opacity-60 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer">
                <RefreshCw className={`w-3.5 h-3.5 ${r2DiagnosticLoading ? 'animate-spin' : ''}`} />
                {r2DiagnosticLoading ? 'Checking storage…' : 'Run storage health check'}
              </button>
            </div>
            {r2DiagnosticError && <div role="alert" className="rounded-lg border border-[#f5c2c2] bg-[#fff7f7] p-3 text-xs text-[#9d3434]">{r2DiagnosticError}</div>}
            {r2Diagnostic && <pre className="max-h-96 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-[#101b15] p-3 text-[11px] leading-relaxed text-[#d7eadc]">{JSON.stringify(r2Diagnostic, null, 2)}</pre>}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="bg-white border border-[#e6ece8] rounded-[13px] p-4">
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-[14px] font-bold text-[#15221b] m-0">
                  Trial policy & tenant lifecycle snapshot
                </h3>
                <StatusLabel
                  label={`${data.settings.defaultTrialDays}d default trial`}
                  tone="success"
                />
              </div>
              <div className="space-y-2.5 text-xs">
                {[
                  { key: 'active', label: 'Converted / Paid Active', tone: 'success' as const },
                  { key: 'active_trial', label: 'Active Free Trial', tone: 'success' as const },
                  { key: 'trial_ending_soon', label: 'Trial Ending Soon', tone: 'warning' as const },
                  { key: 'grace_period', label: 'Grace Period', tone: 'warning' as const },
                  { key: 'read_only', label: 'Expired (Read-Only Preserved)', tone: 'danger' as const },
                ].map((row) => (
                  <div
                    key={row.key}
                    className="flex items-center justify-between py-1.5 border-b border-[#f0f4f1] last:border-0"
                  >
                    <span className="text-[#52635a]">{row.label}</span>
                    <div className="flex items-center gap-2">
                      <StatusLabel label={String(lifecycleCounts[row.key] || 0)} tone={row.tone} />
                    </div>
                  </div>
                ))}
              </div>
              <div className="mt-4 pt-3 border-t border-[#edf1ee] flex flex-wrap gap-2">
                <button
                  onClick={() => setActiveTab('organizations')}
                  className="px-3 py-1.5 rounded-lg border border-[#e6ece8] bg-[#fafcfb] hover:bg-[#eaf5ee] text-xs font-semibold cursor-pointer"
                >
                  View customer organisations →
                </button>
                {data.isPlatformAdmin && (
                  <button
                    onClick={() => setActiveTab('settings')}
                    className="px-3 py-1.5 rounded-lg border border-[#e6ece8] bg-[#fafcfb] hover:bg-[#eaf5ee] text-xs font-semibold cursor-pointer"
                  >
                    Configure trial policy →
                  </button>
                )}
              </div>
            </div>

            <div className="bg-white border border-[#e6ece8] rounded-[13px] p-4">
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-[14px] font-bold text-[#15221b] m-0">
                  Recent governance & security events
                </h3>
                <button
                  onClick={() => setActiveTab('security_audit')}
                  className="text-[11px] font-bold text-[#16834b] cursor-pointer"
                >
                  View all logs
                </button>
              </div>
              <div className="divide-y divide-[#eff3f0] text-xs">
                {data.auditLogs.slice(0, 6).map((log) => (
                  <div key={log.id} className="py-2 flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <strong className="text-[#15221b] block truncate">{log.action}</strong>
                      <span className="text-[11px] text-[#718078] block truncate">
                        {log.actorName} · {log.details}
                      </span>
                    </div>
                    <span className="text-[10px] text-[#839188] tabular-nums shrink-0">
                      {log.createdAt.slice(0, 10)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 2. DSP PROJECTS */}


      {/* 3. ORGANISATIONS */}
      {activeTab === 'organizations' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <input
              value={orgSearch}
              onChange={(e) => setOrgSearch(e.target.value)}
              placeholder="Search account owners or organisations…"
              className="w-full sm:w-72 border border-[#e6ece8] rounded-lg px-3 py-2 text-xs bg-white outline-none focus:border-[#16834b]"
            />
            <select
              value={orgStatusFilter}
              onChange={(e) => setOrgStatusFilter(e.target.value)}
              className="border border-[#e6ece8] rounded-lg px-3 py-2 text-xs bg-white cursor-pointer"
            >
              <option value="all">All states</option>
              <option value="active">Active</option>
              <option value="active_trial">Active trial</option>
              <option value="trial_ending_soon">Trial ending soon</option>
              <option value="grace_period">Grace period</option>
              <option value="read_only">Read-only expired</option>
              <option value="suspended">Suspended</option>
            </select>
          </div>

          <div className="bg-white border border-[#e6ece8] rounded-[11px] overflow-x-auto">
            <table className="w-full border-collapse min-w-[860px]">
              <thead>
                <tr className="bg-[#f8faf8] text-[#77847c] text-[10px] uppercase tracking-[0.08em]">
                  <th className="text-left px-4 py-3 font-extrabold">Account owner</th>
                  <th className="text-left px-4 py-3 font-extrabold">Organisation & plan</th>
                  <th className="text-left px-4 py-3 font-extrabold">Projects managed</th>
                  <th className="text-left px-4 py-3 font-extrabold">Trial / billing state</th>
                  <th className="text-left px-4 py-3 font-extrabold">Org status</th>
                  <th className="text-right px-4 py-3 font-extrabold">Admin actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#edf1ee] text-xs">
                {filteredOrgs.map((org) => {
                  const bs = org.billingSummary;
                  return (
                    <tr key={org.id} className="hover:bg-[#fbfdfb]">
                      <td className="px-4 py-3">
                        <strong className="text-[#15221b] block">{org.ownerName} ({org.managedWorkspaceCount} projects)</strong>
                        <span className="text-[11px] text-[#718078]">{org.ownerEmail}</span>
                      </td>
                      <td className="px-4 py-3">
                        <span className="capitalize block text-[#15221b]">
                          {org.name}
                        </span>
                        <span className="text-[11px] text-[#718078]">
                          {bs.plan?.name || 'No plan'}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-[#52635a] tabular-nums">
                        <strong className="text-[#15221b]">{org.managedWorkspaceCount}</strong> workspaces
                      </td>
                      <td className="px-4 py-3">
                        <StatusLabel
                          label={bs.lifecycleState.replace(/_/g, ' ')}
                          tone={
                            bs.lifecycleState === 'active' || bs.lifecycleState === 'active_trial'
                              ? 'success'
                              : bs.lifecycleState === 'read_only'
                              ? 'danger'
                              : 'warning'
                          }
                        />
                        {bs.daysRemaining !== null && (
                          <div className="text-[10px] text-[#718078] mt-1 tabular-nums">
                            {bs.daysRemaining}d remaining
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <StatusLabel
                          label={org.status}
                          tone={
                            org.status === 'active'
                              ? 'success'
                              : org.status === 'suspended'
                              ? 'danger'
                              : 'warning'
                          }
                        />
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          
                          {data.isPlatformAdmin && org.organizationType !== 'internal' && (
                            <button
                              onClick={() =>
                                setStatusModal({
                                  orgId: org.id,
                                  orgName: org.name,
                                  targetStatus: org.status === 'suspended' ? 'active' : 'suspended',
                                })
                              }
                              className={`px-2.5 py-1.5 rounded-md border text-[11px] font-semibold cursor-pointer ${
                                org.status === 'suspended'
                                  ? 'border-[#bdebd0] text-[#16834b] bg-white hover:bg-[#eaf5ee]'
                                  : 'border-[#f5c2c2] text-[#b34848] bg-white hover:bg-[#fff0f0]'
                              }`}
                            >
                              {org.status === 'suspended' ? 'Reactivate' : 'Suspend'}
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {activeTab === 'sales_leads' && data.isPlatformAdmin && (
        <PlatformAdminSalesLeadsTab />
      )}

      {/* 5. SUBSCRIPTIONS */}
      {activeTab === 'subscriptions' && (
        <PlatformAdminBillingTab
          mode="subscriptions"
          data={data}
          onRefresh={fetchBootstrap}
          showToast={showToast}
        />
      )}

      {/* 6. BILLING & REVENUE */}
      {activeTab === 'billing_revenue' && (
        <PlatformAdminBillingTab
          mode="billing_revenue"
          data={data}
          onRefresh={fetchBootstrap}
          showToast={showToast}
        />
      )}

      {/* 7. CAMPAIGN MANAGEMENT */}


      {/* 8. AI USAGE & MANAGEMENT */}


      {/* 9. INTEGRATIONS */}


      {/* 10. TEAM & PERMISSIONS */}
      {activeTab === 'team_permissions' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <div className="lg:col-span-2 bg-white border border-[#e6ece8] rounded-[11px] overflow-x-auto">
            <div className="px-4 py-3 border-b border-[#edf1ee] flex items-center justify-between">
              <h3 className="text-[14px] font-bold text-[#15221b] m-0">
                DSP Academy platform team & roles
              </h3>
              <StatusLabel label="Isolated from tenant registration" tone="success" />
            </div>
            <table className="w-full border-collapse">
              <thead>
                <tr className="bg-[#f8faf8] text-[#77847c] text-[10px] uppercase tracking-[0.08em]">
                  <th className="text-left px-4 py-3 font-extrabold">Member</th>
                  <th className="text-left px-4 py-3 font-extrabold">Platform role</th>
                  <th className="text-left px-4 py-3 font-extrabold">Department</th>
                  <th className="text-right px-4 py-3 font-extrabold">Access</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#edf1ee] text-xs">
                {data.platformTeam.map((tm) => (
                  <tr key={tm.id}>
                    <td className="px-4 py-3">
                      <strong className="text-[#15221b] block">{tm.fullName}</strong>
                      <span className="text-[11px] text-[#718078]">{tm.email}</span>
                    </td>
                    <td className="px-4 py-3">
                      <StatusLabel label={tm.platformRole.replace(/_/g, ' ')} tone="success" />
                    </td>
                    <td className="px-4 py-3 text-[#52635a]">{tm.department}</td>
                    <td className="px-4 py-3 text-right">
                      <button
                        onClick={() => handleTogglePlatformMember(tm.id, tm.isActive)}
                        className="px-2.5 py-1 rounded border border-[#e6ece8] bg-white hover:bg-[#f5f8f6] text-[11px] font-semibold cursor-pointer"
                      >
                        {tm.isActive ? 'Deactivate' : 'Reactivate'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <form
            onSubmit={handleAddPlatformTeam}
            className="bg-white border border-[#e6ece8] rounded-[11px] p-4 space-y-3 h-fit"
          >
            <h3 className="text-[14px] font-bold text-[#15221b] m-0">
              Grant platform team access
            </h3>
            <p className="text-[11px] text-[#718078] m-0">
              Only existing Super Admins can grant or modify platform-level privileges.
            </p>
            <div>
              <label className="block text-[11px] font-bold text-[#69776e] mb-1">Work email</label>
              <input
                type="email"
                required
                value={newTeamEmail}
                onChange={(e) => setNewTeamEmail(e.target.value)}
                placeholder="ops@dspacademy.ng"
                className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-[#69776e] mb-1">Full name</label>
              <input
                value={newTeamName}
                onChange={(e) => setNewTeamName(e.target.value)}
                placeholder="Platform specialist name"
                className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-[#69776e] mb-1">Platform role</label>
              <select
                value={newTeamRole}
                onChange={(e) => setNewTeamRole(e.target.value as PlatformTeamRole)}
                className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs"
              >
                <option value="dsp_operations">DSP Operations</option>
                <option value="dsp_account_lead">DSP Account Lead</option>
                <option value="dsp_support">DSP Support</option>
                <option value="dsp_finance">DSP Finance</option>
                <option value="platform_admin">Platform Admin</option>
                <option value="super_admin">Super Admin</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-bold text-[#69776e] mb-1">Department</label>
              <input
                value={newTeamDept}
                onChange={(e) => setNewTeamDept(e.target.value)}
                className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs"
              />
            </div>
            <button
              type="submit"
              className="w-full py-2 rounded-lg bg-[#16834b] hover:bg-[#116d3e] text-white text-xs font-bold cursor-pointer"
            >
              Grant platform access
            </button>
          </form>
        </div>
      )}

      {/* 11. PLATFORM ANALYTICS */}
      {activeTab === 'analytics' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="bg-white border border-[#e6ece8] rounded-[13px] p-4 space-y-3">
            <h3 className="text-[14px] font-bold text-[#15221b] m-0">
              Commercial model distribution
            </h3>
            {(['agency_managed', 'hybrid', 'self_service', 'publisher'] as const).map((model) => {
              const count = data.organizations.filter((o) => o.commercialModel === model).length;
              const pct =
                data.organizations.length > 0
                  ? Math.round((count / data.organizations.length) * 100)
                  : 0;
              return (
                <div key={model} className="text-xs">
                  <div className="flex justify-between mb-1">
                    <span className="capitalize text-[#15221b]">{model.replace('_', ' ')}</span>
                    <strong className="font-mono-num tabular-nums">
                      {count} orgs ({pct}%)
                    </strong>
                  </div>
                  <div className="h-2 bg-[#edf1ee] rounded-full overflow-hidden">
                    <div className="h-full bg-[#16834b] rounded-full" style={{ width: `${pct}%` }} />
                  </div>
                </div>
              );
            })}
          </div>

          <div className="bg-white border border-[#e6ece8] rounded-[13px] p-4 space-y-3">
            <h3 className="text-[14px] font-bold text-[#15221b] m-0">
              DSP Project delivery performance
            </h3>
            <div className="divide-y divide-[#eff3f0] text-xs">
              {data.projects.map((p) => (
                <div key={p.id} className="py-2.5 flex items-center justify-between gap-3">
                  <div>
                    <strong className="text-[#15221b] block">{p.name}</strong>
                    <span className="text-[11px] text-[#718078]">
                      {p.performanceSummary.deliverablesCompleted}/{p.performanceSummary.deliverablesTotal} deliverables ·{' '}
                      {p.performanceSummary.leadsGenerated} leads
                    </span>
                  </div>
                  <span className="font-bold text-[#16834b]">{p.performanceSummary.roiLabel}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* 12. SECURITY & AUDIT LOGS */}
      {activeTab === 'security_audit' && (
        <div className="space-y-5">
          <div className="bg-white border border-[#e6ece8] rounded-[11px] overflow-x-auto">
            <div className="px-4 py-3 border-b border-[#edf1ee] flex items-center justify-between">
              <div>
                <h3 className="text-[14px] font-bold text-[#15221b] m-0">
                  Audited administrative workspace access sessions
                </h3>
                <p className="text-[11px] text-[#718078] m-0">
                  No silent impersonation: every admin visit into a client workspace logs actor, mode, reason, and time window.
                </p>
              </div>
              <Lock className="w-4 h-4 text-[#16834b]" />
            </div>
            <table className="w-full border-collapse min-w-[720px]">
              <thead>
                <tr className="bg-[#f8faf8] text-[#77847c] text-[10px] uppercase tracking-[0.08em]">
                  <th className="text-left px-4 py-3 font-extrabold">Admin</th>
                  <th className="text-left px-4 py-3 font-extrabold">Target organisation</th>
                  <th className="text-left px-4 py-3 font-extrabold">Mode</th>
                  <th className="text-left px-4 py-3 font-extrabold">Declared reason</th>
                  <th className="text-left px-4 py-3 font-extrabold">Timestamp</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#edf1ee] text-xs">
                {data.adminWorkspaceAccessLogs.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-5 text-center text-[#718078]">
                      No audited workspace support sessions recorded yet.
                    </td>
                  </tr>
                ) : (
                  data.adminWorkspaceAccessLogs.map((sess) => (
                    <tr key={sess.id}>
                      <td className="px-4 py-3 font-bold text-[#15221b]">{sess.adminName}</td>
                      <td className="px-4 py-3">{sess.targetOrganizationName}</td>
                      <td className="px-4 py-3">
                        <StatusLabel label={sess.accessMode.replace(/_/g, ' ')} tone="warning" />
                      </td>
                      <td className="px-4 py-3 text-[#52635a]">{sess.reason}</td>
                      <td className="px-4 py-3 text-[#718078] tabular-nums">
                        {sess.startedAt.replace('T', ' ').slice(0, 16)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <div className="bg-white border border-[#e6ece8] rounded-[11px] overflow-x-auto">
            <div className="px-4 py-3 border-b border-[#edf1ee] flex items-center justify-between">
              <h3 className="text-[14px] font-bold text-[#15221b] m-0">
                Platform governance audit log
              </h3>
              <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#16834b]">
                <CheckCircle2 className="w-3.5 h-3.5" />
                Append-only ledger
              </span>
            </div>
            <table className="w-full border-collapse min-w-[740px]">
              <thead>
                <tr className="bg-[#f8faf8] text-[#77847c] text-[10px] uppercase tracking-[0.08em]">
                  <th className="text-left px-4 py-3 font-extrabold">Action</th>
                  <th className="text-left px-4 py-3 font-extrabold">Actor</th>
                  <th className="text-left px-4 py-3 font-extrabold">Entity</th>
                  <th className="text-left px-4 py-3 font-extrabold">Details</th>
                  <th className="text-left px-4 py-3 font-extrabold">Recorded</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#edf1ee] text-xs">
                {data.auditLogs.slice(0, 30).map((log) => (
                  <tr key={log.id}>
                    <td className="px-4 py-2.5 font-mono-num font-bold text-[#15221b]">
                      {log.action}
                    </td>
                    <td className="px-4 py-2.5 text-[#33453a]">{log.actorName}</td>
                    <td className="px-4 py-2.5 text-[#718078]">{log.entityType}</td>
                    <td className="px-4 py-2.5 text-[#52635a]">{log.details}</td>
                    <td className="px-4 py-2.5 text-[#718078] tabular-nums">
                      {log.createdAt.replace('T', ' ').slice(0, 16)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {activeTab === 'workspace_pricing' && (
        <PlatformAdminWorkspacePricingTab showToast={showToast} />
      )}

      {/* 13. PLATFORM SETTINGS */}
      {activeTab === 'settings' && (
        <PlatformAdminBillingTab
          mode="settings"
          data={data}
          onRefresh={fetchBootstrap}
          showToast={showToast}
        />
      )}

      {activeTab === 'knowledge_base' && data.isPlatformAdmin && (
        <KnowledgeBaseAdminTab />
      )}

      {/* Organization Suspend / Reactivate Modal */}
      <ModalShell
        isOpen={Boolean(statusModal)}
        title={`${statusModal?.targetStatus === 'suspended' ? 'Suspend' : 'Reactivate'} ${statusModal?.orgName || ''}`}
        subtitle="Organization status changes immediately update workspace access and write an immutable audit entry."
        onClose={() => setStatusModal(null)}
      >
        <form onSubmit={handleConfirmStatusChange} className="space-y-3">
          <div>
            <label className="block text-[11px] font-bold text-[#69776e] mb-1">
              Administrative reason
            </label>
            <input
              required
              value={statusReason}
              onChange={(e) => setStatusReason(e.target.value)}
              placeholder="Enter compliance or billing reason"
              className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none focus:border-[#16834b]"
            />
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-[#e6ece8]">
            <button
              type="button"
              onClick={() => setStatusModal(null)}
              className="px-4 py-2 rounded-lg border border-[#e6ece8] text-xs font-semibold cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-4 py-2 rounded-lg bg-[#16834b] text-white text-xs font-bold cursor-pointer"
            >
              Confirm update
            </button>
          </div>
        </form>
      </ModalShell>
    </div>
  );
};
