import React, { useState } from 'react';
import { Target, Users, CreditCard, TrendingUp, Plus, Upload, Search, Clock } from 'lucide-react';
import { useApp } from '../../contexts/AppContext';
import { apiRequest, formatMoneyMinor } from '../../services/apiClient';
import { PageHeader, StatCard, StatusLabel, ModalShell, EmptyState } from '../../components/ui/DataPrimitives';
import { InlineQuotaNotice } from '../../components/billing/ContextualUpgradeBanner';
import type { OpportunityRecord, PipelineStageName } from '../../types/dspSmart';

const PIPELINE_STAGES: PipelineStageName[] = [
  'New Lead',
  'Contacted',
  'Qualified',
  'Consultation/Demo',
  'Proposal Sent',
  'Negotiation',
  'Won',
];

export const CrmPipelineModule: React.FC = () => {
  const {
    activeOrgId,
    organizations,
    workspace,
    hasPermission,
    setCurrentSection,
    openUpgradePrompt,
    refreshWorkspace,
    showToast,
  } = useApp();

  const [viewMode, setViewMode] = useState<'kanban' | 'table'>('kanban');
  const [search, setSearch] = useState('');
  const [sourceFilter, setSourceFilter] = useState('all');
  const [showAddModal, setShowAddModal] = useState(false);
  const [selectedOpp, setSelectedOpp] = useState<OpportunityRecord | null>(null);

  // Add form state
  const [targetOrgId, setTargetOrgId] = useState(
    activeOrgId === 'all' ? organizations[0]?.id || 'org-dsp' : activeOrgId
  );
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [company, setCompany] = useState('');
  const [leadSource, setLeadSource] = useState('Website');
  const [interestedProduct, setInterestedProduct] = useState('');
  const [estimatedValueNaira, setEstimatedValueNaira] = useState('450000');
  const [nextAction, setNextAction] = useState('Initial qualification call');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  const opportunities = workspace?.opportunities || [];
  const contacts = workspace?.contacts || [];
  const activities = workspace?.activities || [];

  const filteredOpps = opportunities.filter((o) => {
    const matchesSearch =
      !search.trim() ||
      o.contactName.toLowerCase().includes(search.toLowerCase()) ||
      o.title.toLowerCase().includes(search.toLowerCase()) ||
      o.contactEmail.toLowerCase().includes(search.toLowerCase());
    const matchesSource = sourceFilter === 'all' || o.leadSource === sourceFilter;
    return matchesSearch && matchesSource;
  });

  const openOpps = opportunities.filter((o) => o.stageName !== 'Won' && o.stageName !== 'Lost');
  const wonCount = opportunities.filter((o) => o.stageName === 'Won').length;
  const pipelineMinor = openOpps.reduce((s, o) => s + o.estimatedValueMinor, 0);
  const conversionPct =
    opportunities.length > 0 ? ((wonCount / opportunities.length) * 100).toFixed(1) : '0.0';

  const canWriteCrm = hasPermission('crm.write');

  const handleStageChange = async (oppId: string, newStage: PipelineStageName) => {
    try {
      await apiRequest(`/api/crm/opportunities/${oppId}/stage`, {
        method: 'PATCH',
        body: JSON.stringify({ stageName: newStage }),
      });
      await refreshWorkspace();
      showToast(`Moved opportunity to ${newStage}.`);
    } catch (err: any) {
      const msg = err?.message || 'Unable to update stage.';
      showToast(msg);
      if (err?.upgradeRequired) {
        openUpgradePrompt({
          title: 'Upgrade required to edit CRM pipeline',
          message: msg,
          trigger: err?.upgradePrompt?.trigger || 'read_only',
        });
      }
    }
  };

  const handleCreateLead = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrMsg(null);
    setSaving(true);
    try {
      const orgToUse = activeOrgId === 'all' ? targetOrgId : activeOrgId;
      await apiRequest('/api/crm/opportunities', {
        method: 'POST',
        headers: { 'X-Organization-Id': orgToUse },
        body: JSON.stringify({
          organizationId: orgToUse,
          firstName,
          lastName,
          email,
          phone,
          company,
          leadSource,
          interestedProduct,
          estimatedValueNaira: Number(estimatedValueNaira || 0),
          nextAction,
          notes,
        }),
      });
      await refreshWorkspace();
      setShowAddModal(false);
      setFirstName('');
      setLastName('');
      setEmail('');
      setPhone('');
      setCompany('');
      setInterestedProduct('');
      setNotes('');
      showToast('Lead & opportunity added to CRM.');
    } catch (err: any) {
      const msg = err?.message || 'Failed to add lead.';
      setErrMsg(msg);
      if (err?.upgradeRequired) {
        openUpgradePrompt({
          title: 'CRM contact limit or read-only trial reached',
          message: msg,
          trigger: err?.upgradePrompt?.trigger || 'crm_contacts',
        });
      }
    } finally {
      setSaving(false);
    }
  };

  const uniqueSources = Array.from(new Set(opportunities.map((o) => o.leadSource)));

  return (
    <div>
      <PageHeader
        eyebrow="Revenue & Lead Ownership"
        title="CRM & sales pipeline"
        subtitle="Manage contacts, duplicate-safe lead capture, opportunities, and next follow-up actions."
        actions={
          <>
            {canWriteCrm && (
              <button
                onClick={() => {
                  setTargetOrgId(
                    activeOrgId === 'all' ? organizations[0]?.id || 'org-dsp' : activeOrgId
                  );
                  setShowAddModal(true);
                }}
                className="px-3.5 py-2 rounded-lg bg-[#16834b] hover:bg-[#116d3e] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                Add lead
              </button>
            )}
            <button
              onClick={() => setCurrentSection('imports')}
              className="px-3.5 py-2 rounded-lg bg-white border border-[#e6ece8] hover:bg-[#f5f8f6] text-[#33453a] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Upload className="w-3.5 h-3.5" />
              Import contacts
            </button>
          </>
        }
      />

      <InlineQuotaNotice metric="crm_contacts" featureName="CRM contacts" />

      <section className="mb-5 rounded-[13px] border border-[#e6ece8] bg-white p-4">
        <h3 className="m-0 text-sm font-bold text-[#15221b]">Communication &amp; email marketing</h3>
        <p className="mb-3 mt-1 text-xs text-[#718078]">Manage customer conversations and campaign delivery from your sales workspace.</p>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <div className="rounded-lg border border-[#edf1ee] bg-[#fafcfb] p-3">
            <div className="flex items-center justify-between gap-2"><strong className="text-xs text-[#24382c]">WhatsApp Business</strong><span className="rounded-full bg-[#fff7e8] px-2 py-1 text-[10px] font-bold text-[#94651d]">Setup required</span></div>
            <p className="mb-0 mt-2 text-[11px] leading-5 text-[#718078]">Inbound webhook receiver is installed. Business account authorization, phone-number registration and outbound messaging setup remain to be completed.</p>
          </div>
          <div className="rounded-lg border border-[#edf1ee] bg-[#fafcfb] p-3">
            <div className="flex items-center justify-between gap-2"><strong className="text-xs text-[#24382c]">Email marketing</strong><span className="rounded-full bg-[#fff7e8] px-2 py-1 text-[10px] font-bold text-[#94651d]">Setup required</span></div>
            <p className="mb-0 mt-2 text-[11px] leading-5 text-[#718078]">Email delivery provider connection will be managed here, including campaign sending and delivery performance.</p>
          </div>
        </div>
      </section>

      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 mb-5">
        <StatCard
          label="Open opportunities"
          value={openOpps.length}
          detail={`${contacts.length} total contacts in scope`}
          icon={<Target className="w-4 h-4" />}
        />
        <StatCard
          label="Qualified & late stage"
          value={
            opportunities.filter((o) =>
              ['Qualified', 'Consultation/Demo', 'Proposal Sent', 'Negotiation'].includes(o.stageName)
            ).length
          }
          detail="Active sales follow-ups"
          icon={<Users className="w-4 h-4" />}
        />
        <StatCard
          label="Pipeline value"
          value={formatMoneyMinor(pipelineMinor)}
          detail="Excluding lost deals"
          icon={<CreditCard className="w-4 h-4" />}
        />
        <StatCard
          label="Win rate"
          value={`${conversionPct}%`}
          detail={`${wonCount} closed won`}
          icon={<TrendingUp className="w-4 h-4" />}
        />
      </div>

      {/* Filters + View Toggle */}
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative min-w-[220px]">
            <Search className="w-3.5 h-3.5 text-[#718078] absolute left-3 top-2.5 pointer-events-none" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search leads, deals, emails…"
              className="w-full border border-[#e6ece8] rounded-lg pl-8 pr-3 py-2 text-xs bg-white outline-none focus:border-[#16834b]"
            />
          </div>
          <select
            value={sourceFilter}
            onChange={(e) => setSourceFilter(e.target.value)}
            className="border border-[#e6ece8] rounded-lg px-3 py-2 text-xs bg-white outline-none cursor-pointer"
          >
            <option value="all">All lead sources</option>
            {uniqueSources.map((src) => (
              <option key={src} value={src}>
                {src}
              </option>
            ))}
          </select>
        </div>

        <div className="inline-flex rounded-lg border border-[#e6ece8] bg-white p-0.5">
          <button
            onClick={() => setViewMode('kanban')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md cursor-pointer ${
              viewMode === 'kanban' ? 'bg-[#16834b] text-white' : 'text-[#52635a]'
            }`}
          >
            Pipeline board
          </button>
          <button
            onClick={() => setViewMode('table')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md cursor-pointer ${
              viewMode === 'table' ? 'bg-[#16834b] text-white' : 'text-[#52635a]'
            }`}
          >
            List view ({filteredOpps.length})
          </button>
        </div>
      </div>

      {filteredOpps.length === 0 ? (
        <EmptyState
          title="No opportunities match this filter"
          description="Add a new lead or import contacts into this workspace to start tracking your pipeline."
          actionLabel={canWriteCrm ? 'Add first lead' : undefined}
          onAction={canWriteCrm ? () => setShowAddModal(true) : undefined}
        />
      ) : viewMode === 'kanban' ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7 gap-3 overflow-x-auto pb-2">
          {PIPELINE_STAGES.map((stage) => {
            const colOpps = filteredOpps.filter((o) => o.stageName === stage);
            return (
              <div
                key={stage}
                className="bg-[#edf2ee] rounded-[11px] p-2.5 min-h-[260px] min-w-[200px]"
              >
                <div className="flex items-center justify-between text-[11px] font-extrabold text-[#15221b] mb-2.5 px-0.5">
                  <span className="truncate">{stage}</span>
                  <span className="px-2 py-0.5 rounded-full bg-white text-[#52635a] text-[10px] tabular-nums">
                    {colOpps.length}
                  </span>
                </div>
                <div className="space-y-2">
                  {colOpps.map((opp) => (
                    <div
                      key={opp.id}
                      onClick={() => setSelectedOpp(opp)}
                      className="bg-white border border-[#e5ece7] rounded-[9px] p-2.5 shadow-xs hover:border-[#9bd4b1] transition-colors cursor-pointer"
                    >
                      <strong className="text-[12px] text-[#15221b] block truncate">
                        {opp.contactName}
                      </strong>
                      <p className="text-[11px] text-[#718078] mt-0.5 mb-2 truncate">
                        {opp.title}
                      </p>
                      <div className="flex items-center justify-between text-[10px] text-[#16834b] font-bold font-mono-num tabular-nums mb-2">
                        <span>{formatMoneyMinor(opp.estimatedValueMinor, opp.currency)}</span>
                        <span className="text-[#87948c] font-sans font-normal">
                          {opp.leadSource}
                        </span>
                      </div>
                      {canWriteCrm && (
                        <select
                          value={opp.stageName}
                          onClick={(e) => e.stopPropagation()}
                          onChange={(e) =>
                            handleStageChange(opp.id, e.target.value as PipelineStageName)
                          }
                          className="w-full text-[10px] border border-[#e6ece8] rounded px-1.5 py-1 bg-[#fafcfb] text-[#33453a] cursor-pointer"
                        >
                          {PIPELINE_STAGES.map((st) => (
                            <option key={st} value={st}>
                              {st}
                            </option>
                          ))}
                        </select>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="bg-white border border-[#e6ece8] rounded-[11px] overflow-x-auto">
          <table className="w-full border-collapse min-w-[760px]">
            <thead>
              <tr className="bg-[#f8faf8] text-[#77847c] text-[10px] uppercase tracking-[0.08em]">
                <th className="text-left px-4 py-3 font-extrabold">Contact & deal</th>
                <th className="text-left px-4 py-3 font-extrabold">Source</th>
                <th className="text-left px-4 py-3 font-extrabold">Stage</th>
                <th className="text-left px-4 py-3 font-extrabold">Value</th>
                <th className="text-left px-4 py-3 font-extrabold">Next action</th>
                <th className="text-left px-4 py-3 font-extrabold">Owner</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#edf1ee] text-xs">
              {filteredOpps.map((opp) => (
                <tr
                  key={opp.id}
                  onClick={() => setSelectedOpp(opp)}
                  className="hover:bg-[#fbfdfb] cursor-pointer"
                >
                  <td className="px-4 py-3">
                    <strong className="text-[#15221b] block">{opp.contactName}</strong>
                    <span className="text-[11px] text-[#718078]">{opp.title}</span>
                  </td>
                  <td className="px-4 py-3 text-[#52635a]">{opp.leadSource}</td>
                  <td className="px-4 py-3">
                    <StatusLabel
                      label={opp.stageName}
                      tone={
                        opp.stageName === 'Won'
                          ? 'success'
                          : opp.stageName === 'Proposal Sent' || opp.stageName === 'Negotiation'
                          ? 'warning'
                          : 'neutral'
                      }
                    />
                  </td>
                  <td className="px-4 py-3 font-mono-num tabular-nums font-bold text-[#15221b]">
                    {formatMoneyMinor(opp.estimatedValueMinor, opp.currency)}
                  </td>
                  <td className="px-4 py-3 text-[#52635a]">
                    <span className="inline-flex items-center gap-1">
                      <Clock className="w-3 h-3 text-[#718078]" />
                      {opp.nextAction}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-[#52635a]">{opp.assignedOwnerName}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="mt-4 p-3.5 rounded-[10px] bg-[#f5f9f6] border border-dashed border-[#cddbd1] text-xs text-[#63736a]">
        Duplicate prevention is scoped per organization by normalized email and phone. One contact can hold multiple opportunities and enrollments cleanly.
      </div>

      {/* Add Lead Modal */}
      <ModalShell
        isOpen={showAddModal}
        title="Add lead & opportunity"
        subtitle="Capture a prospect with automatic organization-scoped deduplication."
        onClose={() => setShowAddModal(false)}
      >
        <form onSubmit={handleCreateLead} className="space-y-3">
          {errMsg && (
            <div className="p-2.5 rounded-lg bg-[#fff0f0] border border-[#f5c2c2] text-[#b34848] text-xs">
              {errMsg}
            </div>
          )}
          {activeOrgId === 'all' && (
            <div>
              <label className="block text-[11px] font-bold text-[#69776e] mb-1">
                Destination workspace
              </label>
              <select
                value={targetOrgId}
                onChange={(e) => setTargetOrgId(e.target.value)}
                className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none focus:border-[#16834b]"
              >
                {organizations.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-bold text-[#69776e] mb-1">First name</label>
              <input
                required
                value={firstName}
                onChange={(e) => setFirstName(e.target.value)}
                placeholder="e.g. Chinedu"
                className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none focus:border-[#16834b]"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-[#69776e] mb-1">Last name</label>
              <input
                value={lastName}
                onChange={(e) => setLastName(e.target.value)}
                placeholder="e.g. Okafor"
                className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none focus:border-[#16834b]"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-[#69776e] mb-1">Email</label>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="lead@company.com"
                className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none focus:border-[#16834b]"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-[#69776e] mb-1">Phone</label>
              <input
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+234 800 000 0000"
                className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none focus:border-[#16834b]"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-[#69776e] mb-1">
                Interested offer / deal title
              </label>
              <input
                value={interestedProduct}
                onChange={(e) => setInterestedProduct(e.target.value)}
                placeholder="e.g. Executive Coaching Retainer"
                className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none focus:border-[#16834b]"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-[#69776e] mb-1">
                Estimated value (NGN)
              </label>
              <input
                type="number"
                min={0}
                value={estimatedValueNaira}
                onChange={(e) => setEstimatedValueNaira(e.target.value)}
                className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none focus:border-[#16834b]"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-[#69776e] mb-1">Lead source</label>
              <select
                value={leadSource}
                onChange={(e) => setLeadSource(e.target.value)}
                className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none focus:border-[#16834b]"
              >
                <option value="Website">Website</option>
                <option value="WhatsApp">WhatsApp</option>
                <option value="Meta Ads">Meta Ads</option>
                <option value="Referral">Referral</option>
                <option value="Instagram">Instagram</option>
                <option value="Google Search">Google Search</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-bold text-[#69776e] mb-1">Next action</label>
              <input
                value={nextAction}
                onChange={(e) => setNextAction(e.target.value)}
                className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none focus:border-[#16834b]"
              />
            </div>
          </div>
          <div>
            <label className="block text-[11px] font-bold text-[#69776e] mb-1">Notes</label>
            <textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              rows={2}
              className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none focus:border-[#16834b]"
            />
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-[#e6ece8]">
            <button
              type="button"
              onClick={() => setShowAddModal(false)}
              className="px-4 py-2 rounded-lg border border-[#e6ece8] text-xs font-semibold text-[#33453a] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded-lg bg-[#16834b] hover:bg-[#116d3e] text-white text-xs font-bold disabled:opacity-60 cursor-pointer"
            >
              {saving ? 'Saving...' : 'Save lead'}
            </button>
          </div>
        </form>
      </ModalShell>

      {/* Opportunity Detail Modal */}
      <ModalShell
        isOpen={Boolean(selectedOpp)}
        title={selectedOpp?.contactName || 'Opportunity'}
        subtitle={selectedOpp ? `${selectedOpp.title} · ${selectedOpp.stageName}` : ''}
        onClose={() => setSelectedOpp(null)}
      >
        {selectedOpp && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3 bg-[#f8faf8] border border-[#e6ece8] rounded-lg p-3 text-xs">
              <div>
                <span className="text-[#718078] block text-[10px] uppercase font-bold">Email</span>
                <span className="text-[#15221b]">{selectedOpp.contactEmail || '—'}</span>
              </div>
              <div>
                <span className="text-[#718078] block text-[10px] uppercase font-bold">Phone</span>
                <span className="text-[#15221b] tabular-nums">{selectedOpp.contactPhone || '—'}</span>
              </div>
              <div>
                <span className="text-[#718078] block text-[10px] uppercase font-bold">Value</span>
                <span className="text-[#16834b] font-bold font-mono-num tabular-nums">
                  {formatMoneyMinor(selectedOpp.estimatedValueMinor, selectedOpp.currency)}
                </span>
              </div>
              <div>
                <span className="text-[#718078] block text-[10px] uppercase font-bold">
                  Next follow-up
                </span>
                <span className="text-[#15221b] tabular-nums">{selectedOpp.nextFollowUp}</span>
              </div>
            </div>

            {canWriteCrm && (
              <div>
                <label className="block text-[11px] font-bold text-[#69776e] mb-1">
                  Update pipeline stage
                </label>
                <select
                  value={selectedOpp.stageName}
                  onChange={async (e) => {
                    const nextStage = e.target.value as PipelineStageName;
                    await handleStageChange(selectedOpp.id, nextStage);
                    setSelectedOpp({ ...selectedOpp, stageName: nextStage });
                  }}
                  className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none focus:border-[#16834b]"
                >
                  {PIPELINE_STAGES.map((st) => (
                    <option key={st} value={st}>
                      {st}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <h4 className="text-xs font-bold text-[#15221b] mb-2">Recent activity log</h4>
              <div className="space-y-2 max-h-[180px] overflow-y-auto">
                {activities
                  .filter((a) => a.opportunityId === selectedOpp.id || a.contactId === selectedOpp.contactId)
                  .map((act) => (
                    <div
                      key={act.id}
                      className="p-2.5 rounded-lg border border-[#e6ece8] bg-white text-xs"
                    >
                      <div className="flex justify-between">
                        <strong className="text-[#15221b]">{act.title}</strong>
                        <span className="text-[10px] text-[#718078]">{act.actorName}</span>
                      </div>
                      <p className="text-[11px] text-[#718078] mt-0.5">{act.details}</p>
                    </div>
                  ))}
              </div>
            </div>
          </div>
        )}
      </ModalShell>
    </div>
  );
};
