import React, { useState } from 'react';
import { Building2, Target, CreditCard, Sparkles, Plus, FileBarChart2, Users, Workflow, Mail, CalendarDays, ArrowUpRight, ChevronRight, CircleCheck, Activity } from 'lucide-react';
import { useApp } from '../../contexts/AppContext';
import { apiRequest, formatMoneyMinor } from '../../services/apiClient';
import { PageHeader, StatCard, StatusLabel, ModalShell } from '../../components/ui/DataPrimitives';
import type { CommercialModel, Organization } from '../../types/dspSmart';

export const CommandCentreModule: React.FC = () => {
  const {
    user,
    isPlatformAdmin,
    organizations,
    activeOrgId,
    activeOrganization,
    workspace,
    setCurrentSection,
    switchOrganization,
    refreshWorkspace,
    showToast,
  } = useApp();

  const [showCreateModal, setShowCreateModal] = useState(false);
  const [orgName, setOrgName] = useState('');
  const [industry, setIndustry] = useState('');
  const [commercialModel, setCommercialModel] = useState<CommercialModel>('agency_managed');
  const [monthlyValueNaira, setMonthlyValueNaira] = useState('0');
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
    <div className="dsp-signature-dashboard">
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

      {/* Executive metrics: only values returned by the active workspace are shown. */}
      <section className="dsp-dashboard-kpis" aria-label="Workspace overview metrics">
        <div className="dsp-dashboard-kpi">
          <div className="dsp-dashboard-kpi-top"><span>Accessible workspaces</span><span className="dsp-dashboard-icon"><Building2 size={16}/></span></div>
          <strong>{organizations.length}</strong>
          <small>{clientOrgs.length} client organizations</small>
        </div>
        <div className="dsp-dashboard-kpi">
          <div className="dsp-dashboard-kpi-top"><span>Managed pipeline</span><span className="dsp-dashboard-icon"><Target size={16}/></span></div>
          <strong>{formatMoneyMinor(totalPipelineMinor)}</strong>
          <small>{opportunities.length} active opportunities</small>
        </div>
        {isPlatformAdmin && workspace?.permissions.includes('*') && (
          <div className="dsp-dashboard-kpi">
            <div className="dsp-dashboard-kpi-top"><span>Verified revenue</span><span className="dsp-dashboard-icon"><CreditCard size={16}/></span></div>
            <strong>{formatMoneyMinor(verifiedRevenueMinor)}</strong>
            <small>Verified platform ledger</small>
          </div>
        )}
        <div className="dsp-dashboard-kpi">
          <div className="dsp-dashboard-kpi-top"><span>AI executions</span><span className="dsp-dashboard-icon"><Sparkles size={16}/></span></div>
          <strong>{aiCount}</strong>
          <small>Audit-logged executions</small>
        </div>
      </section>

      <section className="dsp-dashboard-actions" aria-label="Quick actions">
        <div className="dsp-dashboard-section-intro">
          <div><span className="dsp-dashboard-eyebrow">WORKSPACE SHORTCUTS</span><h2>Move work forward</h2></div>
          <span className="dsp-dashboard-muted">Jump into a key workflow</span>
        </div>
        <div className="dsp-dashboard-action-grid">
          {[
            { label: 'CRM & pipeline', note: 'Manage relationships', icon: Users, action: () => setCurrentSection('crm') },
            { label: 'Marketing campaigns', note: 'Plan and optimise', icon: Activity, action: () => setCurrentSection('marketing') },
            { label: 'Email studio', note: 'Build email campaigns', icon: Mail, action: () => setCurrentSection('email_marketing') },
            { label: 'Automations', note: 'Connect workflows', icon: Workflow, action: () => setCurrentSection('automation') },
            { label: 'Content studio', note: 'Plan social content', icon: CalendarDays, action: () => setCurrentSection('content') },
          ].map(({ label, note, icon: Icon, action }) => (
            <button key={label} type="button" onClick={action} className="dsp-dashboard-action">
              <span className="dsp-dashboard-action-icon"><Icon size={17}/></span>
              <span className="dsp-dashboard-action-copy"><strong>{label}</strong><small>{note}</small></span>
              <ChevronRight size={15} className="dsp-dashboard-action-arrow"/>
            </button>
          ))}
        </div>
      </section>

      <section className="dsp-dashboard-main-grid">
        <div className="dsp-dashboard-panel">
          <div className="dsp-dashboard-panel-head">
            <div><span className="dsp-dashboard-eyebrow">OPERATING STATUS</span><h2>Workspace health</h2><p>Live status across the workspaces you can access.</p></div>
            <span className="dsp-dashboard-count">{organizations.length} workspaces</span>
          </div>
          {organizations.length === 0 ? (
            <div className="dsp-dashboard-empty">No accessible workspaces are available for this account.</div>
          ) : (
            <div className="dsp-dashboard-workspace-list">
              {organizations.slice(0, 8).map((org) => {
                const tone = org.healthState === 'Review' ? 'warning' : org.healthState === 'Attention' ? 'danger' : org.healthState === 'Trial' ? 'warning' : 'success';
                return (
                  <button key={org.id} onClick={() => switchOrganization(org.id)} className="dsp-dashboard-workspace-row">
                    <span className="dsp-dashboard-org-mark">{org.name.slice(0, 1).toUpperCase()}</span>
                    <span className="dsp-dashboard-org-copy"><strong>{org.name}</strong><small>{org.healthNote || 'Workspace status'}</small></span>
                    <StatusLabel label={org.healthState} tone={tone}/>
                    <ChevronRight size={15} className="dsp-dashboard-action-arrow"/>
                  </button>
                );
              })}
            </div>
          )}
          {organizations.length > 8 && <button type="button" onClick={() => setCurrentSection('clients')} className="dsp-dashboard-panel-link">View all workspaces <ArrowUpRight size={14}/></button>}
        </div>

        <div className="dsp-dashboard-panel">
          <div className="dsp-dashboard-panel-head">
            <div><span className="dsp-dashboard-eyebrow">TEAM OPERATIONS</span><h2>Priority actions</h2><p>Items requiring attention or approval.</p></div>
            <span className="dsp-dashboard-count">{tasksAndApprovals.filter((t) => t.status === 'pending').length} pending</span>
          </div>
          {tasksAndApprovals.length === 0 ? (
            <div className="dsp-dashboard-empty"><CircleCheck size={20}/><span>You're all caught up. No priority tasks in this workspace.</span></div>
          ) : (
            <div className="dsp-dashboard-task-list">
              {tasksAndApprovals.slice(0, 6).map((item) => {
                const tone = item.status === 'approved' || item.status === 'completed' ? 'success' : item.priority === 'urgent' ? 'danger' : 'warning';
                return <div key={item.id} className="dsp-dashboard-task-row">
                  <span className={`dsp-dashboard-task-dot ${tone}`}/>
                  <span className="dsp-dashboard-task-copy"><strong>{item.title}</strong><small>{item.organizationName} · {item.category}</small></span>
                  <StatusLabel label={item.status === 'pending' ? item.dueLabel : item.status.replace('_', ' ')} tone={tone}/>
                </div>;
              })}
            </div>
          )}
          <button type="button" onClick={() => setCurrentSection('team')} className="dsp-dashboard-panel-link">Open team & approvals <ArrowUpRight size={14}/></button>
        </div>
      </section>

      <section className="dsp-dashboard-panel dsp-dashboard-ai-panel">
        <div className="dsp-dashboard-panel-head">
          <div><span className="dsp-dashboard-eyebrow">PADDY AI · OPERATIONAL GUIDANCE</span><h2>Growth opportunities to review</h2><p>Contextual prompts based on current workspace records. Review before taking action.</p></div>
          <span className="dsp-dashboard-ai-mark"><Sparkles size={17}/> Paddy AI</span>
        </div>
        <div className="dsp-dashboard-recommendations">
          {[
            [
            { title: 'Re-engage dormant pipeline leads', detail: `${opportunities.filter((o) => o.stageName === 'New Lead' || o.stageName === 'Contacted').length} leads are currently in early pipeline stages.`, action: 'Review CRM', section: 'crm' as const },
            { title: 'Resolve pending campaign and ad approvals', detail: `${tasksAndApprovals.filter((t) => t.itemKind === 'approval' && t.status === 'pending').length} approval items are awaiting a decision.`, action: 'Review approvals', section: 'team' as const },
            { title: 'Check channel consent and deliverability', detail: 'Review audience consent and connected-channel health before launching outreach.', action: 'Open integrations', section: 'integrations' as const },
          ].map((rec) => (
            <div key={rec.title} className="dsp-dashboard-recommendation">
              <span className="dsp-dashboard-recommendation-icon"><Sparkles size={15}/></span>
              <div><strong>{rec.title}</strong><p>{rec.detail}</p></div>
              <button type="button" onClick={() => setCurrentSection(rec.section)}>{rec.action}<ArrowUpRight size={14}/></button>
            </div>
          ))}
        </div>
      </section>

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
