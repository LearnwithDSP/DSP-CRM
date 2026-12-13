import React, { useState } from 'react';
import { TrendingUp, Target, CreditCard, CheckCircle2, Plus, Sparkles, BookOpen } from 'lucide-react';
import { useApp } from '../../contexts/AppContext';
import { apiRequest, formatMoneyMinor } from '../../services/apiClient';
import { PageHeader, StatCard, StatusLabel, ModalShell, EmptyState } from '../../components/ui/DataPrimitives';
import { MetaCampaignReportingPanel } from './MetaCampaignReportingPanel';
import { PaddyCampaignWorkspace } from './PaddyCampaignWorkspace';
import { BrandKnowledgeAndAssetsPanel } from './BrandKnowledgeAndAssetsPanel';
import type { AdCampaign } from '../../types/dspSmart';

export const AdvertisingModule: React.FC = () => {
  const { activeOrgId, organizations, workspace, hasPermission, refreshWorkspace, showToast } =
    useApp();

  const [activeTab, setActiveTab] = useState<'paddy_studio' | 'brand_assets' | 'live_meta' | 'proposals'>('paddy_studio');
  const [showCreate, setShowCreate] = useState(false);
  const [targetOrgId, setTargetOrgId] = useState(
    activeOrgId === 'all' ? organizations[0]?.id || 'org-dsp' : activeOrgId
  );
  const [platform, setPlatform] = useState<AdCampaign['platform']>('meta_ads');
  const [campaignName, setCampaignName] = useState('');
  const [objective, setObjective] = useState('Lead Generation');
  const [dailyBudgetNaira, setDailyBudgetNaira] = useState('25000');
  const [saving, setSaving] = useState(false);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  const ads = workspace?.adCampaigns || [];
  const integrations = workspace?.integrations || [];
  const canWriteAds = hasPermission('ads.write');
  const canApprove = hasPermission('approvals.review');

  const totalSpendMinor = ads.reduce((s, a) => s + a.reportedSpendMinor, 0);
  const totalConversions = ads.reduce((s, a) => s + a.trackedConversions, 0);
  const activeAds = ads.filter((a) => a.status === 'active' || a.status === 'approved').length;

  const handleCreateProposal = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrMsg(null);
    setSaving(true);
    try {
      const orgToUse = activeOrgId === 'all' ? targetOrgId : activeOrgId;
      await apiRequest('/api/ads/campaigns', {
        method: 'POST',
        headers: { 'X-Organization-Id': orgToUse },
        body: JSON.stringify({
          organizationId: orgToUse,
          platform,
          campaignName,
          objective,
          dailyBudgetNaira: Number(dailyBudgetNaira || 0),
        }),
      });
      await refreshWorkspace();
      setShowCreate(false);
      setCampaignName('');
      showToast('Ad proposal submitted for human approval.');
    } catch (err: any) {
      setErrMsg(err?.message || 'Unable to create proposal.');
    } finally {
      setSaving(false);
    }
  };

  const handleApproveAd = async (id: string) => {
    try {
      await apiRequest(`/api/ads/campaigns/${id}/approve`, { method: 'PATCH' });
      await refreshWorkspace();
      showToast('Ad campaign proposal approved.');
    } catch (err: any) {
      showToast(err?.message || 'Approval failed.');
    }
  };

  const platformAccounts = [
    { key: 'meta_ads', label: 'Meta Ads', mark: 'M' },
    { key: 'google_ads', label: 'Google Ads', mark: 'G' },
    { key: 'tiktok_ads', label: 'TikTok Ads', mark: 'T' },
    { key: 'linkedin_ads', label: 'LinkedIn Ads', mark: 'in' },
  ];

  return (
    <div>
      <PageHeader
        eyebrow="Paid Acquisition & Paddy AI Studio"
        title="Advertising manager"
        subtitle="Architect full Meta campaigns and AI creatives with Paddy, enforce human approval, publish safely, and monitor live Meta Ads performance."
        actions={
          canWriteAds && activeTab === 'proposals' ? (
            <button
              onClick={() => {
                setTargetOrgId(
                  activeOrgId === 'all' ? organizations[0]?.id || 'org-dsp' : activeOrgId
                );
                setShowCreate(true);
              }}
              className="px-3.5 py-2 rounded-lg bg-[#16834b] hover:bg-[#116d3e] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              Campaign proposal
            </button>
          ) : undefined
        }
      />

      <div className="flex flex-wrap items-center gap-2 mb-5 border-b border-[#e6ece8] pb-3">
        <button
          type="button"
          onClick={() => setActiveTab('paddy_studio')}
          className={`px-3.5 py-2 rounded-lg text-xs font-bold cursor-pointer transition-colors inline-flex items-center gap-1.5 ${
            activeTab === 'paddy_studio'
              ? 'bg-[#16834b] text-white'
              : 'bg-white border border-[#e6ece8] text-[#33453a] hover:bg-[#f5f8f6]'
          }`}
        >
          <Sparkles className="w-3.5 h-3.5" />
          Paddy AI Campaign Studio
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('brand_assets')}
          className={`px-3.5 py-2 rounded-lg text-xs font-bold cursor-pointer transition-colors inline-flex items-center gap-1.5 ${
            activeTab === 'brand_assets'
              ? 'bg-[#16834b] text-white'
              : 'bg-white border border-[#e6ece8] text-[#33453a] hover:bg-[#f5f8f6]'
          }`}
        >
          <BookOpen className="w-3.5 h-3.5" />
          Brand &amp; Creative Assets
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('live_meta')}
          className={`px-3.5 py-2 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
            activeTab === 'live_meta'
              ? 'bg-[#16834b] text-white'
              : 'bg-white border border-[#e6ece8] text-[#33453a] hover:bg-[#f5f8f6]'
          }`}
        >
          Live Meta Ads reporting
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('proposals')}
          className={`px-3.5 py-2 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
            activeTab === 'proposals'
              ? 'bg-[#16834b] text-white'
              : 'bg-white border border-[#e6ece8] text-[#33453a] hover:bg-[#f5f8f6]'
          }`}
        >
          Ad proposals &amp; approvals ({ads.length})
        </button>
      </div>

      {activeTab === 'paddy_studio' ? (
        <PaddyCampaignWorkspace />
      ) : activeTab === 'brand_assets' ? (
        <BrandKnowledgeAndAssetsPanel />
      ) : activeTab === 'live_meta' ? (
        <MetaCampaignReportingPanel />
      ) : (
        <>
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 mb-5">
        <StatCard
          label="Total campaigns"
          value={ads.length}
          detail={`${activeAds} approved or active`}
          icon={<TrendingUp className="w-4 h-4" />}
        />
        <StatCard
          label="Pending approval"
          value={ads.filter((a) => a.status === 'pending_approval').length}
          detail="Human sign-off required"
          icon={<Target className="w-4 h-4" />}
          tone={ads.some((a) => a.status === 'pending_approval') ? 'warning' : 'default'}
        />
        <StatCard
          label="Tracked ad spend"
          value={formatMoneyMinor(totalSpendMinor)}
          detail="Synced period spend"
          icon={<CreditCard className="w-4 h-4" />}
        />
        <StatCard
          label="Tracked conversions"
          value={totalConversions}
          detail="Attributed leads & orders"
          icon={<CheckCircle2 className="w-4 h-4" />}
        />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 mb-4">
        <div className="bg-white border border-[#e6ece8] rounded-[13px] p-4">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-[14px] font-bold text-[#15221b] m-0">Platform accounts</h3>
            <span className="text-[11px] text-[#718078]">Workspace connections</span>
          </div>
          <div className="divide-y divide-[#eff3f0]">
            {platformAccounts.map((pa) => {
              const found = integrations.find((i) => i.providerKey === pa.key);
              const connected = found?.status === 'connected';
              return (
                <div key={pa.key} className="py-2.5 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <div className="w-9 h-9 rounded-[10px] bg-[#f0f4f1] text-[#304b39] flex items-center justify-center font-black text-xs">
                      {pa.mark}
                    </div>
                    <div>
                      <strong className="text-xs text-[#15221b] block">{pa.label}</strong>
                      <span className="text-[11px] text-[#718078]">
                        {found?.accountLabel || 'Not linked to workspace'}
                      </span>
                    </div>
                  </div>
                  <StatusLabel
                    label={connected ? 'Connected' : 'Setup needed'}
                    tone={connected ? 'success' : 'warning'}
                  />
                </div>
              );
            })}
          </div>
        </div>

        <div className="bg-white border border-[#e6ece8] rounded-[13px] p-4">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-[14px] font-bold text-[#15221b] m-0">
              Approval and safety controls
            </h3>
            <StatusLabel label="Human approval" tone="warning" />
          </div>
          <div className="divide-y divide-[#eef2ef] text-xs mb-3">
            <div className="py-2.5 flex justify-between">
              <span className="text-[#52635a]">New campaign launch</span>
              <strong className="text-[#a96a12]">Approval required</strong>
            </div>
            <div className="py-2.5 flex justify-between">
              <span className="text-[#52635a]">Budget increases</span>
              <strong className="text-[#a96a12]">Approval required</strong>
            </div>
            <div className="py-2.5 flex justify-between">
              <span className="text-[#52635a]">Pause underperforming campaign</span>
              <strong className="text-[#15221b]">Policy controlled</strong>
            </div>
            <div className="py-2.5 flex justify-between">
              <span className="text-[#52635a]">Performance diagnostics</span>
              <strong className="text-[#16834b]">AI permitted</strong>
            </div>
          </div>
          <p className="text-[11px] text-[#718078] m-0">
            Ad budgets belong to the client. DSP SMART records authorized spend and never deploys live budget changes without approval.
          </p>
        </div>
      </div>

      {ads.length === 0 ? (
        <EmptyState
          title="No ad campaigns in this workspace"
          description="Submit an advertising proposal for client or agency sign-off."
        />
      ) : (
        <div className="bg-white border border-[#e6ece8] rounded-[11px] overflow-x-auto">
          <table className="w-full border-collapse min-w-[700px]">
            <thead>
              <tr className="bg-[#f8faf8] text-[#77847c] text-[10px] uppercase tracking-[0.08em]">
                <th className="text-left px-4 py-3 font-extrabold">Campaign</th>
                <th className="text-left px-4 py-3 font-extrabold">Workspace</th>
                <th className="text-left px-4 py-3 font-extrabold">Platform</th>
                <th className="text-left px-4 py-3 font-extrabold">Daily budget</th>
                <th className="text-left px-4 py-3 font-extrabold">Reported spend</th>
                <th className="text-left px-4 py-3 font-extrabold">Status</th>
                <th className="text-right px-4 py-3 font-extrabold">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#edf1ee] text-xs">
              {ads.map((ad) => (
                <tr key={ad.id} className="hover:bg-[#fbfdfb]">
                  <td className="px-4 py-3">
                    <strong className="text-[#15221b] block">{ad.campaignName}</strong>
                    <span className="text-[11px] text-[#718078]">{ad.objective}</span>
                  </td>
                  <td className="px-4 py-3 text-[#52635a]">{ad.organizationName}</td>
                  <td className="px-4 py-3 uppercase font-semibold text-[#33453a]">
                    {ad.platform.replace('_ads', '')}
                  </td>
                  <td className="px-4 py-3 font-mono-num tabular-nums">
                    {formatMoneyMinor(ad.dailyBudgetMinor, ad.currency)}
                  </td>
                  <td className="px-4 py-3 font-mono-num tabular-nums font-bold text-[#15221b]">
                    {formatMoneyMinor(ad.reportedSpendMinor, ad.currency)}
                  </td>
                  <td className="px-4 py-3">
                    <StatusLabel
                      label={ad.status.replace('_', ' ')}
                      tone={
                        ad.status === 'active' || ad.status === 'approved'
                          ? 'success'
                          : ad.status === 'pending_approval'
                          ? 'warning'
                          : 'neutral'
                      }
                    />
                  </td>
                  <td className="px-4 py-3 text-right">
                    {ad.status === 'pending_approval' && canApprove ? (
                      <button
                        onClick={() => handleApproveAd(ad.id)}
                        className="px-3 py-1 rounded-md bg-[#eaf5ee] border border-[#d4ebdc] text-[#17683c] text-[11px] font-bold hover:bg-[#dcefe3] cursor-pointer"
                      >
                        Approve
                      </button>
                    ) : (
                      <span className="text-[11px] text-[#718078]">Logged</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
        </>
      )}

      <ModalShell
        isOpen={showCreate}
        title="New advertising proposal"
        subtitle="Define objective, platform, and daily budget for human sign-off."
        onClose={() => setShowCreate(false)}
      >
        <form onSubmit={handleCreateProposal} className="space-y-3">
          {errMsg && (
            <div className="p-2.5 rounded-lg bg-[#fff0f0] border border-[#f5c2c2] text-[#b34848] text-xs">
              {errMsg}
            </div>
          )}
          {activeOrgId === 'all' && (
            <div>
              <label className="block text-[11px] font-bold text-[#69776e] mb-1">Workspace</label>
              <select
                value={targetOrgId}
                onChange={(e) => setTargetOrgId(e.target.value)}
                className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none"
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
              <label className="block text-[11px] font-bold text-[#69776e] mb-1">Platform</label>
              <select
                value={platform}
                onChange={(e) => setPlatform(e.target.value as AdCampaign['platform'])}
                className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none"
              >
                <option value="meta_ads">Meta Ads</option>
                <option value="google_ads">Google Ads</option>
                <option value="tiktok_ads">TikTok Ads</option>
                <option value="linkedin_ads">LinkedIn Ads</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-bold text-[#69776e] mb-1">
                Daily budget (NGN)
              </label>
              <input
                type="number"
                min={1000}
                value={dailyBudgetNaira}
                onChange={(e) => setDailyBudgetNaira(e.target.value)}
                className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none focus:border-[#16834b]"
              />
            </div>
          </div>
          <div>
            <label className="block text-[11px] font-bold text-[#69776e] mb-1">Campaign name</label>
            <input
              required
              value={campaignName}
              onChange={(e) => setCampaignName(e.target.value)}
              placeholder="e.g. Lagos Executive Leads Q1"
              className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none focus:border-[#16834b]"
            />
          </div>
          <div>
            <label className="block text-[11px] font-bold text-[#69776e] mb-1">Objective</label>
            <input
              value={objective}
              onChange={(e) => setObjective(e.target.value)}
              className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none focus:border-[#16834b]"
            />
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-[#e6ece8]">
            <button
              type="button"
              onClick={() => setShowCreate(false)}
              className="px-4 py-2 rounded-lg border border-[#e6ece8] text-xs font-semibold text-[#33453a] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded-lg bg-[#16834b] hover:bg-[#116d3e] text-white text-xs font-bold disabled:opacity-60 cursor-pointer"
            >
              {saving ? 'Submitting...' : 'Submit proposal'}
            </button>
          </div>
        </form>
      </ModalShell>
    </div>
  );
};
