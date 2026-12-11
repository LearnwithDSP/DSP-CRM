import React, { useState } from 'react';
import { Building2, Target, CreditCard, Sparkles, Plus, FileBarChart2 } from 'lucide-react';
import { useApp } from '../../contexts/AppContext';
import { apiRequest, formatMoneyMinor } from '../../services/apiClient';
import { PageHeader, StatCard, StatusLabel, ModalShell } from '../../components/ui/DataPrimitives';
import type { CommercialModel, Organization } from '../../types/dspSmart';

export const CommandCentreModule: React.FC = () => {
  const {
    user,
    organizations,
    activeOrgId,
    activeOrganization,
    workspace,
    setCurrentSection,
    switchOrganization,
    refreshWorkspace,
    showToast,
  } = useApp();

  const [period, setPeriod] = useState<'30d' | '7d' | 'quarter'>('30d');
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [orgName, setOrgName] = useState('');
  const [industry, setIndustry] = useState('');
  const [commercialModel, setCommercialModel] = useState<CommercialModel>('agency_managed');
  const [monthlyValueNaira, setMonthlyValueNaira] = useState('450000');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const clientOrgs = organizations.filter((o) => o.organizationType === 'client');
  const opportunities = workspace?.opportunities || [];
  const totalPipelineMinor = opportunities
    .filter((o) => o.stageName !== 'Lost')
    .reduce((sum, o) => sum + o.estimatedValueMinor, 0);

  const verifiedRevenueMinor = (workspace?.financeTransactions || [])
    .filter((t) => t.status === 'verified' && t.transactionType !== 'refund')
    .reduce((sum, t) => sum + t.amountMinor, 0);

  const aiCount = workspace?.aiExecutions.length || 0;
  const tasksAndApprovals = workspace?.tasksAndApprovals || [];

  const barSets: Record<'30d' | '7d' | 'quarter', number[]> = {
    '30d': [35, 48, 42, 62, 55, 76, 68, 88, 72, 95, 82, 100],
    '7d': [44, 58, 52, 71, 66, 84, 79, 92],
    quarter: [28, 39, 51, 46, 63, 74, 69, 81, 78, 89, 94, 100],
  };

  const bars = barSets[period];

  const handleCreateWorkspace = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSubmitting(true);
    try {
      const created = await apiRequest<Organization>('/api/workspaces', {
        method: 'POST',
        body: JSON.stringify({
          name: orgName,
          industry,
          commercialModel,
          monthlyValueNaira: Number(monthlyValueNaira || 0),
        }),
      });
      await refreshWorkspace();
      setShowCreateModal(false);
      setOrgName('');
      setIndustry('');
      showToast(`Created workspace "${created.name}".`);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Unable to create workspace.');
    } finally {
      setSubmitting(false);
    }
  };

  const firstName = user?.fullName.split(' ')[0] || 'Operator';
  const scopeLabel =
    activeOrgId === 'all' ? 'All Workspaces' : activeOrganization?.name || 'Active Workspace';

  return (
    <div>
      <PageHeader
        eyebrow={`DSP SMART / ${scopeLabel}`}
        title={`Good day, ${firstName}`}
        subtitle="Here is the live growth, revenue, and operations pulse across your authorized workspace."
        actions={
          <>
            {user?.isPlatformSuperAdmin && (
              <button
                onClick={() => setShowCreateModal(true)}
                className="px-3.5 py-2 rounded-lg bg-[#16834b] hover:bg-[#116d3e] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                Add client
              </button>
            )}
            <button
              onClick={() => setCurrentSection('reports')}
              className="px-3.5 py-2 rounded-lg bg-white border border-[#e6ece8] hover:bg-[#f5f8f6] text-[#33453a] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
            >
              <FileBarChart2 className="w-3.5 h-3.5" />
              Analytics report
            </button>
          </>
        }
      />

      {/* KPI Row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 mb-5">
        <StatCard
          label="Accessible workspaces"
          value={organizations.length}
          detail={`${clientOrgs.length} client organizations`}
          icon={<Building2 className="w-4 h-4" />}
        />
        <StatCard
          label="Managed pipeline"
          value={formatMoneyMinor(totalPipelineMinor)}
          detail={`${opportunities.length} active opportunities`}
          icon={<Target className="w-4 h-4" />}
        />
        <StatCard
          label="Verified revenue"
          value={formatMoneyMinor(verifiedRevenueMinor)}
          detail="Confirmed workspace ledger"
          icon={<CreditCard className="w-4 h-4" />}
        />
        <StatCard
          label="AI brain executions"
          value={aiCount}
          detail="Audit-logged & policy gated"
          icon={<Sparkles className="w-4 h-4" />}
        />
      </div>

      {/* Main Chart + Workspace Health */}
      <div className="grid grid-cols-1 lg:grid-cols-[1.55fr_1fr] gap-4 mb-4">
        <div className="bg-white border border-[#e6ece8] rounded-[13px] p-4 shadow-[0_10px_35px_rgba(23,49,34,0.04)] min-w-0">
          <div className="flex items-center justify-between gap-3 mb-4">
            <div>
              <h3 className="text-[14px] font-bold text-[#15221b] m-0">Business performance</h3>
              <p className="text-[11px] text-[#718078] m-0">
                Revenue & pipeline velocity across selected scope
              </p>
            </div>
            <select
              value={period}
              onChange={(e) => setPeriod(e.target.value as '30d' | '7d' | 'quarter')}
              className="border border-[#e6ece8] bg-white rounded-lg px-2.5 py-1.5 text-[11px] font-semibold text-[#33453a] outline-none cursor-pointer"
            >
              <option value="30d">Last 30 days</option>
              <option value="7d">Last 7 days</option>
              <option value="quarter">This quarter</option>
            </select>
          </div>

          <div
            className="h-[190px] flex items-end gap-2.5 px-2 pt-3 pb-6 border-b border-[#e6ece8]"
            style={{
              backgroundImage:
                'repeating-linear-gradient(to bottom, transparent 0, transparent 46px, #eff3f0 47px)',
            }}
          >
            {bars.map((h, idx) => (
              <div
                key={idx}
                className="h-full flex-1 flex items-end relative"
              >
                <div
                  className={`w-full rounded-t-[5px] transition-all ${
                    idx % 3 === 1 ? 'bg-[#16834b]' : 'bg-[#bfe6ce]'
                  }`}
                  style={{ height: `${h}%` }}
                />
                <span className="absolute -bottom-5 left-0 right-0 text-center text-[10px] text-[#89968e] tabular-nums">
                  {period === '7d' ? `D${idx + 1}` : `W${(idx % 4) + 1}`}
                </span>
              </div>
            ))}
          </div>

          <div className="flex items-center gap-5 mt-3 text-[11px] text-[#718078]">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-[#16834b]" />
              Collected revenue
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-[#bfe6ce]" />
              Pipeline value
            </span>
          </div>
        </div>

        <div className="bg-white border border-[#e6ece8] rounded-[13px] p-4 shadow-[0_10px_35px_rgba(23,49,34,0.04)] min-w-0">
          <div className="flex items-center justify-between gap-2 mb-3">
            <h3 className="text-[14px] font-bold text-[#15221b] m-0">Workspace health</h3>
            <span className="text-[11px] text-[#718078] tabular-nums">
              {organizations.length} total
            </span>
          </div>
          <div className="divide-y divide-[#eff3f0]">
            {organizations.slice(0, 6).map((org) => {
              const tone =
                org.healthState === 'Review'
                  ? 'warning'
                  : org.healthState === 'Attention'
                  ? 'danger'
                  : org.healthState === 'Trial'
                  ? 'warning'
                  : 'success';
              return (
                <button
                  key={org.id}
                  onClick={() => switchOrganization(org.id)}
                  className="w-full py-2.5 flex items-center justify-between gap-3 text-left hover:bg-[#fafcfb] transition-colors cursor-pointer"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-8 h-8 rounded-[9px] bg-[#edf6f0] text-[#17683c] flex items-center justify-center font-extrabold text-[11px] shrink-0">
                      {org.name.slice(0, 1).toUpperCase()}
                    </div>
                    <div className="min-w-0">
                      <strong className="text-[12px] text-[#15221b] block truncate">
                        {org.name}
                      </strong>
                      <span className="text-[11px] text-[#718078] block truncate">
                        {org.healthNote}
                      </span>
                    </div>
                  </div>
                  <StatusLabel label={org.healthState} tone={tone} />
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Priority Actions & AI Recommendations */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-white border border-[#e6ece8] rounded-[13px] p-4 shadow-[0_10px_35px_rgba(23,49,34,0.04)]">
          <div className="flex items-center justify-between gap-2 mb-3">
            <h3 className="text-[14px] font-bold text-[#15221b] m-0">Priority actions</h3>
            <button
              onClick={() => setCurrentSection('team')}
              className="px-2.5 py-1 rounded-md border border-[#e6ece8] text-[11px] font-semibold text-[#33453a] hover:bg-[#f5f8f6] cursor-pointer"
            >
              View all
            </button>
          </div>
          {tasksAndApprovals.length === 0 ? (
            <p className="text-xs text-[#718078] py-4">No priority tasks in this workspace.</p>
          ) : (
            <div className="divide-y divide-[#eff3f0]">
              {tasksAndApprovals.slice(0, 5).map((item) => {
                const tone =
                  item.status === 'approved' || item.status === 'completed'
                    ? 'success'
                    : item.priority === 'urgent'
                    ? 'danger'
                    : 'warning';
                return (
                  <div key={item.id} className="py-2.5 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <strong className="text-[12px] text-[#15221b] block truncate">
                        {item.title}
                      </strong>
                      <span className="text-[11px] text-[#718078]">
                        {item.organizationName} · {item.category}
                      </span>
                    </div>
                    <StatusLabel
                      label={
                        item.status === 'pending'
                          ? item.dueLabel
                          : item.status.replace('_', ' ')
                      }
                      tone={tone}
                    />
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="bg-white border border-[#e6ece8] rounded-[13px] p-4 shadow-[0_10px_35px_rgba(23,49,34,0.04)]">
          <div className="flex items-center justify-between gap-2 mb-3">
            <h3 className="text-[14px] font-bold text-[#15221b] m-0">
              AI growth recommendations
            </h3>
            <StatusLabel label="DSP AI" tone="success" />
          </div>
          <div className="divide-y divide-[#eff3f0]">
            {[
              {
                title: 'Re-engage dormant pipeline leads',
                detail: `${
                  opportunities.filter((o) => o.stageName === 'New Lead' || o.stageName === 'Contacted').length
                } active leads ready for structured follow-up.`,
              },
              {
                title: 'Review pending campaign & ad approvals',
                detail: `${
                  tasksAndApprovals.filter((t) => t.itemKind === 'approval' && t.status === 'pending').length
                } high-impact items awaiting human sign-off.`,
              },
              {
                title: 'Audit channel consent & deliverability',
                detail: 'Ensure WhatsApp & email sequences only target opted-in contacts.',
              },
            ].map((rec) => (
              <div key={rec.title} className="py-2.5 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <strong className="text-[12px] text-[#15221b] block">{rec.title}</strong>
                  <span className="text-[11px] text-[#718078] block">{rec.detail}</span>
                </div>
                <button
                  onClick={() => setCurrentSection('ai')}
                  className="px-3 py-1.5 rounded-lg bg-[#eaf5ee] border border-[#d4ebdc] text-[#17683c] text-[11px] font-bold hover:bg-[#dcefe3] shrink-0 cursor-pointer"
                >
                  Open AI
                </button>
              </div>
            ))}
          </div>
        </div>
      </div>

      <ModalShell
        isOpen={showCreateModal}
        title="Create client workspace"
        subtitle="Provision an isolated multi-tenant organization with configurable agency/SaaS model."
        onClose={() => setShowCreateModal(false)}
      >
        <form onSubmit={handleCreateWorkspace} className="space-y-3">
          {errorMsg && (
            <div className="p-2.5 rounded-lg bg-[#fff0f0] border border-[#f5c2c2] text-[#b34848] text-xs">
              {errorMsg}
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-bold text-[#69776e] mb-1">
                Organization name
              </label>
              <input
                required
                value={orgName}
                onChange={(e) => setOrgName(e.target.value)}
                placeholder="e.g. Crestline Logistics"
                className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none focus:border-[#16834b]"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-[#69776e] mb-1">Industry</label>
              <input
                value={industry}
                onChange={(e) => setIndustry(e.target.value)}
                placeholder="e.g. Logistics & Supply"
                className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none focus:border-[#16834b]"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-[#69776e] mb-1">
                Commercial model
              </label>
              <select
                value={commercialModel}
                onChange={(e) => setCommercialModel(e.target.value as CommercialModel)}
                className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none focus:border-[#16834b]"
              >
                <option value="agency_managed">Agency managed</option>
                <option value="hybrid">Hybrid (Shared)</option>
                <option value="self_service">Self-service SaaS</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-bold text-[#69776e] mb-1">
                Monthly value (NGN)
              </label>
              <input
                type="number"
                min={0}
                value={monthlyValueNaira}
                onChange={(e) => setMonthlyValueNaira(e.target.value)}
                className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none focus:border-[#16834b]"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-[#e6ece8]">
            <button
              type="button"
              onClick={() => setShowCreateModal(false)}
              className="px-4 py-2 rounded-lg border border-[#e6ece8] text-xs font-semibold text-[#33453a] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-2 rounded-lg bg-[#16834b] hover:bg-[#116d3e] text-white text-xs font-bold disabled:opacity-60 cursor-pointer"
            >
              {submitting ? 'Creating...' : 'Create workspace'}
            </button>
          </div>
        </form>
      </ModalShell>
    </div>
  );
};
