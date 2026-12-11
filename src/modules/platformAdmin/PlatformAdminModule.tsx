import React, { useCallback, useEffect, useState } from 'react';
import {
  ShieldCheck,
  ShieldAlert,
  LayoutDashboard,
  Briefcase,
  Building2,
  Users,
  CreditCard,
  Receipt,
  Megaphone,
  Sparkles,
  Plug,
  UserCog,
  BarChart3,
  FileSearch,
  Sliders,
  ArrowUpRight,
  RefreshCw,
  Lock,
  CheckCircle2,
  AlertTriangle,
} from 'lucide-react';
import { useApp } from '../../contexts/AppContext';
import { apiRequest, formatMoneyMinor } from '../../services/apiClient';
import { ModalShell, PageHeader, StatCard, StatusLabel } from '../../components/ui/DataPrimitives';
import { PlatformAdminProjectsTab } from './PlatformAdminProjectsTab';
import { PlatformAdminBillingTab } from './PlatformAdminBillingTab';
import type { AdminTabKey, PlatformAdminBootstrap } from './platformAdminTypes';
import type { PlatformTeamRole } from '../../types/dspSmart';

const ADMIN_TABS: { key: AdminTabKey; label: string; icon: React.ReactNode }[] = [
  { key: 'overview', label: 'Platform Overview', icon: <LayoutDashboard className="w-3.5 h-3.5" /> },
  { key: 'projects', label: 'DSP Projects', icon: <Briefcase className="w-3.5 h-3.5" /> },
  { key: 'organizations', label: 'Organisations', icon: <Building2 className="w-3.5 h-3.5" /> },
  { key: 'clients_users', label: 'Clients & Users', icon: <Users className="w-3.5 h-3.5" /> },
  { key: 'subscriptions', label: 'Subscriptions', icon: <CreditCard className="w-3.5 h-3.5" /> },
  { key: 'billing_revenue', label: 'Billing & Revenue', icon: <Receipt className="w-3.5 h-3.5" /> },
  { key: 'campaigns', label: 'Campaign Management', icon: <Megaphone className="w-3.5 h-3.5" /> },
  { key: 'ai_usage', label: 'AI Usage & Management', icon: <Sparkles className="w-3.5 h-3.5" /> },
  { key: 'integrations', label: 'Integrations', icon: <Plug className="w-3.5 h-3.5" /> },
  { key: 'team_permissions', label: 'Team & Permissions', icon: <UserCog className="w-3.5 h-3.5" /> },
  { key: 'analytics', label: 'Platform Analytics', icon: <BarChart3 className="w-3.5 h-3.5" /> },
  { key: 'security_audit', label: 'Security & Audit Logs', icon: <FileSearch className="w-3.5 h-3.5" /> },
  { key: 'settings', label: 'Platform Settings', icon: <Sliders className="w-3.5 h-3.5" /> },
];

export const PlatformAdminModule: React.FC = () => {
  const {
    user,
    platformRole,
    isPlatformAdmin,
    setCurrentSection,
    switchOrganization,
    showToast,
  } = useApp();

  const hasInternalAccess = Boolean(user?.isPlatformSuperAdmin || isPlatformAdmin || platformRole);

  const [activeTab, setActiveTab] = useState<AdminTabKey>('overview');
  const [data, setData] = useState<PlatformAdminBootstrap | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Filters
  const [orgSearch, setOrgSearch] = useState('');
  const [orgStatusFilter, setOrgStatusFilter] = useState('all');
  const [userSearch, setUserSearch] = useState('');
  const [campaignKindFilter, setCampaignKindFilter] = useState<'all' | 'paid_ad' | 'programmatic' | 'lifecycle'>('all');

  // Audited Workspace Access Modal
  const [accessModal, setAccessModal] = useState<{
    orgId: string;
    orgName: string;
    projectId?: string;
  } | null>(null);
  const [accessMode, setAccessMode] = useState<'support_review' | 'project_delivery' | 'compliance_audit'>('support_review');
  const [accessReason, setAccessReason] = useState('');
  const [openingAccess, setOpeningAccess] = useState(false);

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

  const handleOpenAuditedAccess = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!accessModal) return;
    setOpeningAccess(true);
    try {
      await apiRequest(`/api/platform-admin/organizations/${accessModal.orgId}/workspace-access`, {
        method: 'POST',
        body: JSON.stringify({
          reason: accessReason.trim(),
          accessMode,
          projectId: accessModal.projectId,
        }),
      });
      await switchOrganization(accessModal.orgId);
      setAccessModal(null);
      setAccessReason('');
      setCurrentSection('dashboard');
      showToast(`Audited ${accessMode.replace(/_/g, ' ')} session started for ${accessModal.orgName}.`);
    } catch (err: any) {
      showToast(err?.message || 'Unable to start audited workspace session.');
    } finally {
      setOpeningAccess(false);
    }
  };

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
      <div className="bg-white border border-[#e6ece8] rounded-[13px] p-8 text-center text-xs text-[#718078]">
        Loading DSP SMART Super Admin Control Centre…
      </div>
    );
  }

  if (errorMsg || !data) {
    return (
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
    );
  }

  const filteredOrgs = data.organizations.filter((o) => {
    const matchesQ =
      !orgSearch.trim() ||
      o.name.toLowerCase().includes(orgSearch.toLowerCase()) ||
      o.industry.toLowerCase().includes(orgSearch.toLowerCase());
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
        subtitle="Isolated administrative interface for tenant management, DSP Academy project delivery, configurable trials, revenue ledgers, AI quotas, and audited access."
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

      {/* Horizontal Admin Module Tabs */}
      <div className="bg-white border border-[#e6ece8] rounded-[12px] p-1.5 mb-5 flex flex-wrap gap-1">
        {ADMIN_TABS.map((tab) => {
          const isCurrent = activeTab === tab.key;
          const adminOnlyTab =
            tab.key === 'settings' || tab.key === 'team_permissions' || tab.key === 'subscriptions';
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
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* 1. PLATFORM OVERVIEW */}
      {activeTab === 'overview' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <StatCard
              label="Client organizations"
              value={data.overview.clientOrganizations}
              detail={`${data.overview.totalOrganizations} total incl. internal & publisher`}
              icon={<Building2 className="w-4 h-4" />}
            />
            <StatCard
              label="Active trials & paid"
              value={`${data.overview.activeTrials} trials · ${data.overview.activeSubscriptions} paid`}
              detail={`${data.overview.readOnlyExpiredTrials} read-only expired`}
              icon={<CreditCard className="w-4 h-4" />}
            />
            <StatCard
              label="Active DSP projects"
              value={data.overview.activeProjects}
              detail={`${data.overview.totalProjects} total projects tracked`}
              icon={<Briefcase className="w-4 h-4" />}
            />
            <StatCard
              label="Settled SaaS revenue"
              value={formatMoneyMinor(data.overview.totalPaidRevenueMinor)}
              detail={`${formatMoneyMinor(data.overview.openInvoicesMinor)} open invoices`}
              icon={<Receipt className="w-4 h-4" />}
            />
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
                  onClick={() => setActiveTab('projects')}
                  className="px-3 py-1.5 rounded-lg border border-[#e6ece8] bg-[#fafcfb] hover:bg-[#eaf5ee] text-xs font-semibold cursor-pointer"
                >
                  Manage DSP projects →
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
      {activeTab === 'projects' && (
        <PlatformAdminProjectsTab
          data={data}
          onRefresh={fetchBootstrap}
          onOpenAuditedAccess={(orgId, orgName, projectId) =>
            setAccessModal({ orgId, orgName, projectId })
          }
          showToast={showToast}
        />
      )}

      {/* 3. ORGANISATIONS */}
      {activeTab === 'organizations' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <input
              value={orgSearch}
              onChange={(e) => setOrgSearch(e.target.value)}
              placeholder="Search organizations or industries…"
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
                  <th className="text-left px-4 py-3 font-extrabold">Organisation</th>
                  <th className="text-left px-4 py-3 font-extrabold">Model & plan</th>
                  <th className="text-left px-4 py-3 font-extrabold">Footprint</th>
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
                        <strong className="text-[#15221b] block">{org.name}</strong>
                        <span className="text-[11px] text-[#718078]">
                          {org.industry} · {org.countryCode || 'NG'}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <span className="capitalize block text-[#15221b]">
                          {org.commercialModel.replace('_', ' ')}
                        </span>
                        <span className="text-[11px] text-[#718078]">
                          {bs.plan?.name || 'No plan'}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-[#52635a] tabular-nums">
                        {org.membersCount} seats · {org.leadsCount} deals · {org.campaignsCount} campaigns ·{' '}
                        {org.connectedIntegrations} integrations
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
                          <button
                            onClick={() =>
                              setAccessModal({ orgId: org.id, orgName: org.name })
                            }
                            className="px-2.5 py-1.5 rounded-md bg-[#eaf5ee] hover:bg-[#d8eee0] text-[#17683c] text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                          >
                            Audited View
                            <ArrowUpRight className="w-3 h-3" />
                          </button>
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

      {/* 4. CLIENTS & USERS */}
      {activeTab === 'clients_users' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-3">
            <input
              value={userSearch}
              onChange={(e) => setUserSearch(e.target.value)}
              placeholder="Search users by name or work email…"
              className="w-full sm:w-80 border border-[#e6ece8] rounded-lg px-3 py-2 text-xs bg-white outline-none focus:border-[#16834b]"
            />
            <span className="text-xs text-[#718078] tabular-nums">
              {filteredUsers.length} platform & tenant accounts
            </span>
          </div>

          <div className="bg-white border border-[#e6ece8] rounded-[11px] overflow-x-auto">
            <table className="w-full border-collapse min-w-[760px]">
              <thead>
                <tr className="bg-[#f8faf8] text-[#77847c] text-[10px] uppercase tracking-[0.08em]">
                  <th className="text-left px-4 py-3 font-extrabold">User</th>
                  <th className="text-left px-4 py-3 font-extrabold">Platform privilege</th>
                  <th className="text-left px-4 py-3 font-extrabold">Workspace memberships</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#edf1ee] text-xs">
                {filteredUsers.map((u) => (
                  <tr key={u.id}>
                    <td className="px-4 py-3">
                      <strong className="text-[#15221b] block">{u.fullName}</strong>
                      <span className="text-[11px] text-[#718078]">{u.email}</span>
                    </td>
                    <td className="px-4 py-3">
                      {u.isPlatformSuperAdmin || u.platformMember ? (
                        <StatusLabel
                          label={u.platformMember?.platformRole.replace(/_/g, ' ') || 'Super Admin'}
                          tone="success"
                        />
                      ) : (
                        <StatusLabel label="Tenant customer" tone="neutral" />
                      )}
                    </td>
                    <td className="px-4 py-3 text-[#52635a]">
                      {u.memberships.length === 0
                        ? 'No organization memberships'
                        : u.memberships
                            .map((m) => `${m.organizationName} (${m.roleLabel})`)
                            .join(' · ')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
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
      {activeTab === 'campaigns' && (
        <div className="space-y-4">
          <div className="p-3.5 rounded-[11px] bg-[#f4f8f5] border border-[#dce7df] text-xs text-[#3b5245] flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 text-[#16834b] shrink-0 mt-0.5" />
            <span>{data.settings.liveAdSpendNotice}</span>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex rounded-lg border border-[#e6ece8] bg-white p-0.5 text-xs">
              {(['all', 'paid_ad', 'programmatic', 'lifecycle'] as const).map((k) => (
                <button
                  key={k}
                  onClick={() => setCampaignKindFilter(k)}
                  className={`px-3 py-1.5 rounded-md font-semibold cursor-pointer ${
                    campaignKindFilter === k ? 'bg-[#16834b] text-white' : 'text-[#52635a]'
                  }`}
                >
                  {k === 'all' ? 'All campaigns' : k.replace('_', ' ')}
                </button>
              ))}
            </div>
            <span className="text-xs text-[#718078] tabular-nums">
              {filteredCampaigns.length} cross-tenant campaigns
            </span>
          </div>

          <div className="bg-white border border-[#e6ece8] rounded-[11px] overflow-x-auto">
            <table className="w-full border-collapse min-w-[780px]">
              <thead>
                <tr className="bg-[#f8faf8] text-[#77847c] text-[10px] uppercase tracking-[0.08em]">
                  <th className="text-left px-4 py-3 font-extrabold">Campaign</th>
                  <th className="text-left px-4 py-3 font-extrabold">Organization</th>
                  <th className="text-left px-4 py-3 font-extrabold">Category & channel</th>
                  <th className="text-left px-4 py-3 font-extrabold">Media spend / cap</th>
                  <th className="text-left px-4 py-3 font-extrabold">Conversions</th>
                  <th className="text-left px-4 py-3 font-extrabold">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#edf1ee] text-xs">
                {filteredCampaigns.map((c) => (
                  <tr key={c.id}>
                    <td className="px-4 py-3 font-bold text-[#15221b]">{c.name}</td>
                    <td className="px-4 py-3 text-[#52635a]">{c.organizationName}</td>
                    <td className="px-4 py-3 capitalize text-[#52635a]">
                      {c.kind.replace('_', ' ')} · {c.channel}
                    </td>
                    <td className="px-4 py-3 font-mono-num tabular-nums">
                      {c.budgetMinor > 0
                        ? `${formatMoneyMinor(c.spendMinor, c.currency)} / ${formatMoneyMinor(c.budgetMinor, c.currency)}`
                        : 'Lifecycle automation'}
                    </td>
                    <td className="px-4 py-3 font-mono-num tabular-nums font-semibold">
                      {c.conversions}
                    </td>
                    <td className="px-4 py-3">
                      <StatusLabel
                        label={c.status.replace('_', ' ')}
                        tone={
                          c.status === 'active' || c.status === 'delivering' || c.status === 'approved'
                            ? 'success'
                            : c.status === 'rejected'
                            ? 'danger'
                            : 'warning'
                        }
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 8. AI USAGE & MANAGEMENT */}
      {activeTab === 'ai_usage' && (
        <div className="space-y-5">
          <div className="bg-white border border-[#e6ece8] rounded-[11px] overflow-x-auto">
            <div className="px-4 py-3 border-b border-[#edf1ee] flex items-center justify-between">
              <h3 className="text-[14px] font-bold text-[#15221b] m-0">
                Organization AI request & token quotas
              </h3>
              <span className="text-[11px] text-[#718078]">
                Automated 50% / 80% / 100% consumption warnings
              </span>
            </div>
            <table className="w-full border-collapse min-w-[700px]">
              <thead>
                <tr className="bg-[#f8faf8] text-[#77847c] text-[10px] uppercase tracking-[0.08em]">
                  <th className="text-left px-4 py-3 font-extrabold">Organization</th>
                  <th className="text-left px-4 py-3 font-extrabold">AI requests used</th>
                  <th className="text-left px-4 py-3 font-extrabold">Tokens consumed</th>
                  <th className="text-left px-4 py-3 font-extrabold">Utilization</th>
                  <th className="text-left px-4 py-3 font-extrabold">Warning tier</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#edf1ee] text-xs">
                {data.aiUsageByOrg.map((row) => {
                  const pct =
                    row.requestLimit > 0 ? Math.min(100, Math.round((row.requestsUsed / row.requestLimit) * 100)) : 0;
                  return (
                    <tr key={row.organizationId}>
                      <td className="px-4 py-3 font-bold text-[#15221b]">{row.organizationName}</td>
                      <td className="px-4 py-3 font-mono-num tabular-nums">
                        {row.requestsUsed.toLocaleString()} / {row.requestLimit.toLocaleString()}
                      </td>
                      <td className="px-4 py-3 font-mono-num tabular-nums text-[#52635a]">
                        {row.tokensUsed.toLocaleString()}
                      </td>
                      <td className="px-4 py-3 w-48">
                        <div className="h-2 bg-[#edf1ee] rounded-full overflow-hidden">
                          <div
                            className={`h-full rounded-full ${
                              row.warningTier >= 100
                                ? 'bg-[#b34848]'
                                : row.warningTier >= 80
                                ? 'bg-[#d07e12]'
                                : 'bg-[#16834b]'
                            }`}
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <StatusLabel
                          label={row.warningTier > 0 ? `${row.warningTier}% alert` : 'Healthy'}
                          tone={
                            row.warningTier >= 100
                              ? 'danger'
                              : row.warningTier >= 50
                              ? 'warning'
                              : 'success'
                          }
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="bg-white border border-[#e6ece8] rounded-[11px] p-4">
            <h3 className="text-[14px] font-bold text-[#15221b] mb-3">Recent AI execution trace</h3>
            <div className="divide-y divide-[#eff3f0] text-xs">
              {data.aiExecutions.slice(0, 8).map((ex) => (
                <div key={ex.id} className="py-2.5 flex items-start justify-between gap-3">
                  <div>
                    <strong className="text-[#15221b] block">{ex.promptSummary}</strong>
                    <span className="text-[11px] text-[#718078]">
                      {ex.agentKey} · {ex.userName} · {ex.modelUsed}
                    </span>
                  </div>
                  <StatusLabel label={ex.approvalStatus.replace('_', ' ')} tone="neutral" />
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* 9. INTEGRATIONS */}
      {activeTab === 'integrations' && (
        <div className="space-y-4">
          <div className="p-4 rounded-[11px] bg-[#f8faf8] border border-[#dce7df] text-xs text-[#2b4235] space-y-1">
            <strong className="block text-[#15221b]">
              External Provider Authorization & Phase 2 Scope Notice
            </strong>
            <p className="m-0">
              {data.settings.liveAdSpendNotice} Meta / Facebook / Instagram / WhatsApp connector integrations remain intentionally deferred in Phase 2 until Phase 3 OAuth provisioning.
            </p>
          </div>

          <div className="bg-white border border-[#e6ece8] rounded-[11px] overflow-x-auto">
            <table className="w-full border-collapse min-w-[740px]">
              <thead>
                <tr className="bg-[#f8faf8] text-[#77847c] text-[10px] uppercase tracking-[0.08em]">
                  <th className="text-left px-4 py-3 font-extrabold">Provider</th>
                  <th className="text-left px-4 py-3 font-extrabold">Organization</th>
                  <th className="text-left px-4 py-3 font-extrabold">Category</th>
                  <th className="text-left px-4 py-3 font-extrabold">Account</th>
                  <th className="text-left px-4 py-3 font-extrabold">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#edf1ee] text-xs">
                {data.integrations.map((intg) => (
                  <tr key={intg.id}>
                    <td className="px-4 py-3 font-bold text-[#15221b]">{intg.name}</td>
                    <td className="px-4 py-3 text-[#52635a]">{intg.organizationName}</td>
                    <td className="px-4 py-3 capitalize text-[#52635a]">{intg.category}</td>
                    <td className="px-4 py-3 text-[#718078]">{intg.accountLabel || 'Not linked'}</td>
                    <td className="px-4 py-3">
                      <StatusLabel
                        label={intg.status.replace('_', ' ')}
                        tone={
                          intg.status === 'connected'
                            ? 'success'
                            : intg.status === 'needs_setup'
                            ? 'warning'
                            : 'neutral'
                        }
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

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
                Immutable platform & tenant audit log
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

      {/* 13. PLATFORM SETTINGS */}
      {activeTab === 'settings' && (
        <PlatformAdminBillingTab
          mode="settings"
          data={data}
          onRefresh={fetchBootstrap}
          showToast={showToast}
        />
      )}

      {/* Audited Workspace Access Modal */}
      <ModalShell
        isOpen={Boolean(accessModal)}
        title={`Open audited workspace: ${accessModal?.orgName || ''}`}
        subtitle="Administrative workspace access requires a declared reason and is permanently recorded in security audit logs."
        onClose={() => setAccessModal(null)}
      >
        <form onSubmit={handleOpenAuditedAccess} className="space-y-3">
          <div>
            <label className="block text-[11px] font-bold text-[#69776e] mb-1">Access mode</label>
            <select
              value={accessMode}
              onChange={(e) => setAccessMode(e.target.value as any)}
              className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs"
            >
              <option value="support_review">Support review</option>
              <option value="project_delivery">DSP Project delivery</option>
              <option value="compliance_audit">Compliance & security audit</option>
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-bold text-[#69776e] mb-1">
              Explicit audit reason (required)
            </label>
            <textarea
              required
              minLength={5}
              rows={3}
              value={accessReason}
              onChange={(e) => setAccessReason(e.target.value)}
              placeholder="e.g. Reviewing CRM conversion funnel and onboarding deliverables for Q1 retainer"
              className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none focus:border-[#16834b]"
            />
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-[#e6ece8]">
            <button
              type="button"
              onClick={() => setAccessModal(null)}
              className="px-4 py-2 rounded-lg border border-[#e6ece8] text-xs font-semibold cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={openingAccess || accessReason.trim().length < 5}
              className="px-4 py-2 rounded-lg bg-[#16834b] hover:bg-[#116d3e] text-white text-xs font-bold cursor-pointer disabled:opacity-60 inline-flex items-center gap-1.5"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              {openingAccess ? 'Logging & opening...' : 'Start audited session'}
            </button>
          </div>
        </form>
      </ModalShell>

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
