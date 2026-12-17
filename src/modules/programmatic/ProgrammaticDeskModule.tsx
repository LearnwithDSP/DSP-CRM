import React, { useState } from 'react';
import {
  Radio,
  ShieldCheck,
  TrendingUp,
  Zap,
  Plus,
  Play,
  Pause,
  CheckCircle2,
  Cpu,
} from 'lucide-react';
import { useApp } from '../../contexts/AppContext';
import { apiRequest, formatMoneyMinor } from '../../services/apiClient';
import {
  PageHeader,
  StatCard,
  StatusLabel,
  ModalShell,
  EmptyState,
} from '../../components/ui/DataPrimitives';
import type {
  AdFormatKey,
  BiddingStrategy,
  CurrencyCode,
  ProgrammaticCampaign,
  SupplyRoute,
} from '../../types/dspSmart';

interface PreflightResult {
  decision: 'BID' | 'NO_BID';
  bidPriceMinor: number;
  currency: CurrencyCode;
  checks: { check: string; passed: boolean }[];
  note: string;
}

const FORMAT_OPTIONS: { key: AdFormatKey; label: string }[] = [
  { key: 'display', label: 'Display Banner' },
  { key: 'native', label: 'Native Card' },
  { key: 'in_app_display', label: 'In-App Display' },
  { key: 'in_app_video', label: 'In-App Video' },
  { key: 'web_video', label: 'Web Video' },
  { key: 'ctv', label: 'CTV / OTT' },
  { key: 'audio', label: 'Digital Audio' },
  { key: 'dooh', label: 'DOOH Screen' },
];

const MARKET_OPTIONS = ['NG', 'GH', 'KE', 'ZA', 'US', 'UK'];

export const ProgrammaticDeskModule: React.FC = () => {
  const { activeOrgId, organizations, workspace, hasPermission, refreshWorkspace, showToast } =
    useApp();

  const [showCreate, setShowCreate] = useState(false);
  const [targetOrgId, setTargetOrgId] = useState(
    activeOrgId === 'all' ? organizations[0]?.id || 'org-dsp' : activeOrgId
  );
  const [name, setName] = useState('');
  const [objective, setObjective] = useState('Qualified enquiries & brand reach');
  const [supplyRoute, setSupplyRoute] = useState<SupplyRoute>('direct_and_exchange');
  const [biddingStrategy, setBiddingStrategy] = useState<BiddingStrategy>('fixed_cpm');
  const [currency, setCurrency] = useState<CurrencyCode>('NGN');
  const [bidCpmMajor, setBidCpmMajor] = useState('2200');
  const [budgetCeilingMajor, setBudgetCeilingMajor] = useState('1500000');
  const [dailyCapMajor, setDailyCapMajor] = useState('150000');
  const [frequencyCapPerDay, setFrequencyCapPerDay] = useState('3');
  const [targetCountries, setTargetCountries] = useState<string[]>(['NG']);
  const [allowedFormats, setAllowedFormats] = useState<AdFormatKey[]>(['display', 'native']);
  const [saving, setSaving] = useState(false);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  // OpenRTB Preflight Simulator state
  const [preflightCampaign, setPreflightCampaign] = useState<ProgrammaticCampaign | null>(null);
  const [pfCountry, setPfCountry] = useState('NG');
  const [pfFormat, setPfFormat] = useState<AdFormatKey>('display');
  const [pfFloorMajor, setPfFloorMajor] = useState('1500');
  const [pfVerified, setPfVerified] = useState(true);
  const [pfRunning, setPfRunning] = useState(false);
  const [pfResult, setPfResult] = useState<PreflightResult | null>(null);

  const campaigns = workspace?.programmaticCampaigns || [];
  const verifiedProps = (workspace?.publisherProperties || []).filter(
    (p) => p.verificationStatus === 'verified' && p.eligibility === 'eligible'
  );
  const healthySupply = (workspace?.supplyPartners || []).filter(
    (s) => s.healthStatus === 'healthy'
  );

  const canWriteAds = hasPermission('ads.write');
  const canApprove = hasPermission('approvals.review');

  // Keep currency separation strict for top summary: sum NGN campaigns cleanly
  const ngnCampaigns = campaigns.filter((c) => c.currency === 'NGN');
  const totalBudgetNgnMinor = ngnCampaigns.reduce((s, c) => s + c.budgetCeilingMinor, 0);
  const totalSpentNgnMinor = ngnCampaigns.reduce((s, c) => s + c.spentMinor, 0);
  const deliveringCount = campaigns.filter(
    (c) => c.status === 'delivering' || c.status === 'approved'
  ).length;
  const pendingCount = campaigns.filter((c) => c.status === 'pending_approval').length;
  const distinctCurrencies = Array.from(new Set(campaigns.map((c) => c.currency)));

  const toggleCountry = (code: string) => {
    setTargetCountries((prev) =>
      prev.includes(code) ? (prev.length > 1 ? prev.filter((c) => c !== code) : prev) : [...prev, code]
    );
  };

  const toggleFormat = (fmt: AdFormatKey) => {
    setAllowedFormats((prev) =>
      prev.includes(fmt) ? (prev.length > 1 ? prev.filter((f) => f !== fmt) : prev) : [...prev, fmt]
    );
  };

  const handleCreateCampaign = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrMsg(null);
    setSaving(true);
    try {
      const orgToUse = activeOrgId === 'all' ? targetOrgId : activeOrgId;
      await apiRequest('/api/programmatic/campaigns', {
        method: 'POST',
        headers: { 'X-Organization-Id': orgToUse },
        body: JSON.stringify({
          organizationId: orgToUse,
          name,
          objective,
          supplyRoute,
          biddingStrategy,
          currency,
          bidCpmMajor: Number(bidCpmMajor || 0),
          budgetCeilingMajor: Number(budgetCeilingMajor || 0),
          dailyCapMajor: Number(dailyCapMajor || 0),
          frequencyCapPerDay: Number(frequencyCapPerDay || 3),
          targetCountries,
          allowedFormats,
        }),
      });
      await refreshWorkspace();
      setShowCreate(false);
      setName('');
      showToast('Programmatic campaign submitted for approval.');
    } catch (err: any) {
      setErrMsg(err?.message || 'Unable to create programmatic campaign.');
    } finally {
      setSaving(false);
    }
  };

  const handleApprove = async (id: string) => {
    try {
      await apiRequest(`/api/programmatic/campaigns/${id}/approve`, { method: 'PATCH' });
      await refreshWorkspace();
      showToast('Programmatic campaign approved and set to delivering.');
    } catch (err: any) {
      showToast(err?.message || 'Approval failed.');
    }
  };

  const handleToggleStatus = async (camp: ProgrammaticCampaign) => {
    const nextStatus = camp.status === 'delivering' ? 'paused' : 'delivering';
    try {
      await apiRequest(`/api/programmatic/campaigns/${camp.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus }),
      });
      await refreshWorkspace();
      showToast(`Campaign ${nextStatus === 'delivering' ? 'resumed' : 'paused'}.`);
    } catch (err: any) {
      showToast(err?.message || 'Unable to update delivery status.');
    }
  };

  const openPreflightFor = (camp: ProgrammaticCampaign) => {
    setPreflightCampaign(camp);
    setPfCountry(camp.targetCountries[0] || 'NG');
    setPfFormat(camp.allowedFormats[0] || 'display');
    setPfFloorMajor(String(Math.max(500, Math.round(camp.bidCpmMinor / 100) - 400)));
    setPfVerified(true);
    setPfResult(null);
  };

  const runPreflight = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!preflightCampaign) return;
    setPfRunning(true);
    try {
      const res = await apiRequest<PreflightResult>('/api/programmatic/openrtb/preflight', {
        method: 'POST',
        body: JSON.stringify({
          campaignId: preflightCampaign.id,
          bidFloorMajor: Number(pfFloorMajor || 0),
          country: pfCountry,
          format: pfFormat,
          placementVerified: pfVerified,
        }),
      });
      setPfResult(res);
    } catch (err: any) {
      showToast(err?.message || 'Preflight simulation failed.');
    } finally {
      setPfRunning(false);
    }
  };

  return (
    <div>
      <PageHeader
        eyebrow="Programmatic DSP Engine"
        title="DSP command desk"
        subtitle="Buy verified first-party publisher inventory and OpenRTB exchange supply with deterministic budget ceilings and zero LLM latency in live bidding."
        actions={
          <div className="flex items-center gap-2 flex-wrap">
            {campaigns.length > 0 && (
              <button
                onClick={() => openPreflightFor(campaigns[0])}
                className="px-3.5 py-2 rounded-lg border border-[#e6ece8] bg-white hover:bg-[#f5f8f6] text-[#15221b] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <Cpu className="w-3.5 h-3.5 text-[#16834b]" />
                OpenRTB preflight check
              </button>
            )}
            {canWriteAds && (
              <button
                onClick={() => {
                  const defaultOrg =
                    activeOrgId === 'all' ? organizations[0]?.id || 'org-dsp' : activeOrgId;
                  setTargetOrgId(defaultOrg);
                  const found = organizations.find((o) => o.id === defaultOrg);
                  setCurrency(found?.currency || 'NGN');
                  setShowCreate(true);
                }}
                className="px-3.5 py-2 rounded-lg bg-[#16834b] hover:bg-[#116d3e] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                New media campaign
              </button>
            )}
          </div>
        }
      />

      {deliveringCount === 0 && (
        <div className="mb-5 flex items-start gap-3 rounded-xl border border-[#eadcb6] bg-[#fffaf0] p-4">
          <span className="mt-0.5 rounded-lg bg-[#f5e9c9] p-2 text-[#8a6724]"><Radio className="h-4 w-4"/></span>
          <div>
            <p className="text-sm font-extrabold text-[#5d471c]">{pendingCount > 0 ? 'Programmatic campaigns are awaiting approval' : 'Programmatic advertising — coming soon'}</p>
            <p className="mt-1 text-xs leading-5 text-[#786640]">{pendingCount > 0 ? 'Campaigns have been submitted, but none is currently delivering. Delivery begins only after the required human approval and eligible publisher or exchange supply are in place.' : 'The campaign workspace and deterministic OpenRTB preflight tools are available, but there is no live campaign delivery yet. Publisher verification, eligible inventory, healthy supply connections and campaign approval are required before ads can run.'}</p>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 mb-5">
        <StatCard
          label="NGN media ceiling / spend"
          value={`${formatMoneyMinor(totalSpentNgnMinor, 'NGN')} / ${formatMoneyMinor(totalBudgetNgnMinor, 'NGN')}`}
          detail={
            distinctCurrencies.length > 1
              ? `Separated currencies: ${distinctCurrencies.join(', ')}`
              : 'Hard ceiling enforced before bidding'
          }
          icon={<TrendingUp className="w-4 h-4" />}
        />
        <StatCard
          label="Active programmatic campaigns"
          value={deliveringCount}
          detail={`${pendingCount} awaiting human approval`}
          icon={<Radio className="w-4 h-4" />}
          tone={pendingCount > 0 ? 'warning' : 'default'}
        />
        <StatCard
          label="Verified publisher properties"
          value={verifiedProps.length}
          detail="DNS / ads.txt verified & eligible"
          icon={<ShieldCheck className="w-4 h-4" />}
        />
        <StatCard
          label="Supply connections"
          value={`${healthySupply.length} / ${(workspace?.supplyPartners || []).length}`}
          detail="Direct ad server & OpenRTB 2.5"
          icon={<Zap className="w-4 h-4" />}
        />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 mb-5">
        {/* Campaign Delivery Pulse */}
        <div className="bg-white border border-[#e6ece8] rounded-[13px] p-4">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-[14px] font-bold text-[#15221b] m-0">Campaign delivery pulse</h3>
            <span className="text-[11px] text-[#718078]">Budget utilization & CTR</span>
          </div>
          {campaigns.length === 0 ? (
            <p className="text-xs text-[#718078] py-4">
              No programmatic campaigns configured for this workspace yet.
            </p>
          ) : (
            <div className="space-y-3.5">
              {campaigns.slice(0, 4).map((c) => {
                const pct =
                  c.budgetCeilingMinor > 0
                    ? Math.min(100, Math.round((c.spentMinor / c.budgetCeilingMinor) * 100))
                    : 0;
                const ctr =
                  c.impressionsDelivered > 0
                    ? ((c.clicksRecorded / c.impressionsDelivered) * 100).toFixed(2)
                    : '0.00';
                return (
                  <div key={c.id} className="p-3 rounded-[10px] border border-[#eef2ef] bg-[#fafcfb]">
                    <div className="flex items-center justify-between gap-2 mb-1.5">
                      <strong className="text-xs text-[#15221b] truncate">{c.name}</strong>
                      <StatusLabel
                        label={c.status.replace('_', ' ')}
                        tone={
                          c.status === 'delivering' || c.status === 'approved'
                            ? 'success'
                            : c.status === 'pending_approval'
                            ? 'warning'
                            : 'neutral'
                        }
                      />
                    </div>
                    <div className="h-1.5 rounded-full bg-[#e6ece8] overflow-hidden mb-2">
                      <div
                        className="h-full bg-[#16834b] rounded-full"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#647168] font-mono-num tabular-nums">
                      <span>
                        {formatMoneyMinor(c.spentMinor, c.currency)} /{' '}
                        {formatMoneyMinor(c.budgetCeilingMinor, c.currency)} ({pct}%)
                      </span>
                      <span>
                        {c.impressionsDelivered.toLocaleString()} imp · {c.clicksRecorded.toLocaleString()} clk ({ctr}% CTR)
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Deterministic Bidding & Safety Controls */}
        <div className="bg-white border border-[#e6ece8] rounded-[13px] p-4">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-[14px] font-bold text-[#15221b] m-0">
              Deterministic bidding & safety controls
            </h3>
            <StatusLabel label="Zero LLM on bid path" tone="success" />
          </div>
          <div className="divide-y divide-[#eef2ef] text-xs mb-3">
            <div className="py-2.5 flex justify-between gap-2">
              <span className="text-[#52635a]">Hard budget ceiling</span>
              <strong className="text-[#16834b]">Enforced pre-bid</strong>
            </div>
            <div className="py-2.5 flex justify-between gap-2">
              <span className="text-[#52635a]">Daily spend pacing guard</span>
              <strong className="text-[#15221b]">Active (Minor units)</strong>
            </div>
            <div className="py-2.5 flex justify-between gap-2">
              <span className="text-[#52635a]">Invalid traffic (IVT) & bot filter</span>
              <strong className="text-[#16834b]">Pre-billable check</strong>
            </div>
            <div className="py-2.5 flex justify-between gap-2">
              <span className="text-[#52635a]">Verified property policy</span>
              <strong className="text-[#a96a12]">Unverified blocked</strong>
            </div>
            <div className="py-2.5 flex justify-between gap-2">
              <span className="text-[#52635a]">AI Media Planner role</span>
              <strong className="text-[#15221b]">Proposal & analytics only</strong>
            </div>
          </div>
          <p className="text-[11px] text-[#718078] m-0 leading-relaxed">
            Live OpenRTB bid evaluation executes deterministic in-memory policy checks (status, remaining wallet balance, geo, format, floor price, and verified publisher ownership). AI assists before launch and post-delivery without touching live auction latency.
          </p>
        </div>
      </div>

      {campaigns.length === 0 ? (
        <EmptyState
          title="No programmatic DSP campaigns in this workspace"
          description="Create a programmatic campaign with a strict budget ceiling, target countries, and supply route."
          actionLabel={canWriteAds ? 'Create media campaign' : undefined}
          onAction={canWriteAds ? () => setShowCreate(true) : undefined}
        />
      ) : (
        <div className="bg-white border border-[#e6ece8] rounded-[11px] overflow-x-auto">
          <table className="w-full border-collapse min-w-[860px]">
            <thead>
              <tr className="bg-[#f8faf8] text-[#77847c] text-[10px] uppercase tracking-[0.08em]">
                <th className="text-left px-4 py-3 font-extrabold">Campaign</th>
                <th className="text-left px-4 py-3 font-extrabold">Supply & strategy</th>
                <th className="text-left px-4 py-3 font-extrabold">Markets & formats</th>
                <th className="text-left px-4 py-3 font-extrabold">Bid CPM</th>
                <th className="text-left px-4 py-3 font-extrabold">Spent / ceiling</th>
                <th className="text-left px-4 py-3 font-extrabold">Status</th>
                <th className="text-right px-4 py-3 font-extrabold">Controls</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#edf1ee] text-xs">
              {campaigns.map((camp) => (
                <tr key={camp.id} className="hover:bg-[#fbfdfb]">
                  <td className="px-4 py-3">
                    <strong className="text-[#15221b] block">{camp.name}</strong>
                    <span className="text-[11px] text-[#718078]">
                      {camp.organizationName} · {camp.objective}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <span className="font-semibold text-[#33453a] block capitalize">
                      {camp.supplyRoute.replace(/_/g, ' ')}
                    </span>
                    <span className="text-[11px] text-[#718078]">
                      {camp.biddingStrategy.replace('_', ' ')} · Cap {camp.frequencyCapPerDay}/day
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <span className="font-mono-num text-[11px] font-bold text-[#15221b] block">
                      {camp.targetCountries.join(', ')}
                    </span>
                    <span className="text-[11px] text-[#718078]">
                      {camp.allowedFormats.map((f) => f.replace('_', ' ')).join(', ')}
                    </span>
                  </td>
                  <td className="px-4 py-3 font-mono-num tabular-nums font-semibold text-[#15221b]">
                    {formatMoneyMinor(camp.bidCpmMinor, camp.currency)}
                  </td>
                  <td className="px-4 py-3 font-mono-num tabular-nums">
                    <strong className="text-[#15221b] block">
                      {formatMoneyMinor(camp.spentMinor, camp.currency)}
                    </strong>
                    <span className="text-[11px] text-[#718078]">
                      of {formatMoneyMinor(camp.budgetCeilingMinor, camp.currency)}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <StatusLabel
                      label={camp.status.replace('_', ' ')}
                      tone={
                        camp.status === 'delivering' || camp.status === 'approved'
                          ? 'success'
                          : camp.status === 'pending_approval'
                          ? 'warning'
                          : 'neutral'
                      }
                    />
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        onClick={() => openPreflightFor(camp)}
                        className="px-2.5 py-1 rounded-md border border-[#e6ece8] bg-white hover:bg-[#f5f8f6] text-[#33453a] text-[11px] font-semibold cursor-pointer"
                        title="Run deterministic OpenRTB preflight check"
                      >
                        Preflight
                      </button>
                      {camp.status === 'pending_approval' && canApprove ? (
                        <button
                          onClick={() => handleApprove(camp.id)}
                          className="px-2.5 py-1 rounded-md bg-[#eaf5ee] border border-[#d4ebdc] text-[#17683c] text-[11px] font-bold hover:bg-[#dcefe3] inline-flex items-center gap-1 cursor-pointer"
                        >
                          <CheckCircle2 className="w-3 h-3" />
                          Approve
                        </button>
                      ) : (camp.status === 'delivering' || camp.status === 'paused') &&
                        canWriteAds ? (
                        <button
                          onClick={() => handleToggleStatus(camp)}
                          className="px-2.5 py-1 rounded-md border border-[#e6ece8] bg-[#fafcfb] hover:bg-[#f0f4f1] text-[#15221b] text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                        >
                          {camp.status === 'delivering' ? (
                            <>
                              <Pause className="w-3 h-3" />
                              Pause
                            </>
                          ) : (
                            <>
                              <Play className="w-3 h-3" />
                              Resume
                            </>
                          )}
                        </button>
                      ) : null}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Create Programmatic Campaign Modal */}
      <ModalShell
        isOpen={showCreate}
        title="New programmatic media campaign"
        subtitle="Configure supply route, CPM ceiling, markets, and formats for approval."
        onClose={() => setShowCreate(false)}
      >
        <form onSubmit={handleCreateCampaign} className="space-y-3">
          {errMsg && (
            <div className="p-2.5 rounded-lg bg-[#fff0f0] border border-[#f5c2c2] text-[#b34848] text-xs">
              {errMsg}
            </div>
          )}
          {activeOrgId === 'all' && (
            <div>
              <label className="block text-[11px] font-bold text-[#69776e] mb-1">
                Advertiser workspace
              </label>
              <select
                value={targetOrgId}
                onChange={(e) => {
                  setTargetOrgId(e.target.value);
                  const found = organizations.find((o) => o.id === e.target.value);
                  if (found) setCurrency(found.currency);
                }}
                className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none"
              >
                {organizations.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name} ({o.currency})
                  </option>
                ))}
              </select>
            </div>
          )}
          <div>
            <label className="block text-[11px] font-bold text-[#69776e] mb-1">Campaign name</label>
            <input
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Lagos Fintech & SME OpenRTB Display"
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
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-[11px] font-bold text-[#69776e] mb-1">Supply route</label>
              <select
                value={supplyRoute}
                onChange={(e) => setSupplyRoute(e.target.value as SupplyRoute)}
                className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none"
              >
                <option value="direct_and_exchange">Direct + Exchange</option>
                <option value="direct">Direct Publishers Only</option>
                <option value="exchange">OpenRTB Exchange Only</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-bold text-[#69776e] mb-1">
                Bidding strategy
              </label>
              <select
                value={biddingStrategy}
                onChange={(e) => setBiddingStrategy(e.target.value as BiddingStrategy)}
                className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none"
              >
                <option value="fixed_cpm">Fixed CPM</option>
                <option value="max_cpm">Max CPM Cap</option>
                <option value="rule_based">Rule-Based Pacing</option>
                <option value="manual">Manual</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-bold text-[#69776e] mb-1">Currency</label>
              <select
                value={currency}
                onChange={(e) => setCurrency(e.target.value as CurrencyCode)}
                className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none"
              >
                <option value="NGN">NGN (₦)</option>
                <option value="GHS">GHS (GH₵)</option>
                <option value="KES">KES (KSh)</option>
                <option value="ZAR">ZAR (R)</option>
                <option value="USD">USD ($)</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div>
              <label className="block text-[11px] font-bold text-[#69776e] mb-1">
                Max Bid CPM ({currency})
              </label>
              <input
                type="number"
                required
                min={10}
                value={bidCpmMajor}
                onChange={(e) => setBidCpmMajor(e.target.value)}
                className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none focus:border-[#16834b]"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-[#69776e] mb-1">
                Total Ceiling ({currency})
              </label>
              <input
                type="number"
                required
                min={100}
                value={budgetCeilingMajor}
                onChange={(e) => setBudgetCeilingMajor(e.target.value)}
                className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none focus:border-[#16834b]"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-[#69776e] mb-1">
                Daily Cap ({currency})
              </label>
              <input
                type="number"
                required
                min={100}
                value={dailyCapMajor}
                onChange={(e) => setDailyCapMajor(e.target.value)}
                className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none focus:border-[#16834b]"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-[#69776e] mb-1">Freq cap / day</label>
              <input
                type="number"
                min={1}
                max={20}
                value={frequencyCapPerDay}
                onChange={(e) => setFrequencyCapPerDay(e.target.value)}
                className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none focus:border-[#16834b]"
              />
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-bold text-[#69776e] mb-1.5">Target markets</label>
            <div className="flex flex-wrap gap-1.5">
              {MARKET_OPTIONS.map((m) => (
                <button
                  type="button"
                  key={m}
                  onClick={() => toggleCountry(m)}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-bold border cursor-pointer ${
                    targetCountries.includes(m)
                      ? 'bg-[#eaf5ee] border-[#16834b] text-[#17683c]'
                      : 'bg-white border-[#e6ece8] text-[#52635a]'
                  }`}
                >
                  {m}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-bold text-[#69776e] mb-1.5">Allowed formats</label>
            <div className="flex flex-wrap gap-1.5">
              {FORMAT_OPTIONS.map((f) => (
                <button
                  type="button"
                  key={f.key}
                  onClick={() => toggleFormat(f.key)}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-semibold border cursor-pointer ${
                    allowedFormats.includes(f.key)
                      ? 'bg-[#eaf5ee] border-[#16834b] text-[#17683c]'
                      : 'bg-white border-[#e6ece8] text-[#52635a]'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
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
              {saving ? 'Submitting...' : 'Submit for approval'}
            </button>
          </div>
        </form>
      </ModalShell>

      {/* OpenRTB Deterministic Preflight Simulator */}
      <ModalShell
        isOpen={Boolean(preflightCampaign)}
        title="OpenRTB deterministic preflight check"
        subtitle={
          preflightCampaign
            ? `Evaluate real-time bid eligibility for "${preflightCampaign.name}" without LLM inference.`
            : undefined
        }
        onClose={() => setPreflightCampaign(null)}
      >
        {preflightCampaign && (
          <form onSubmit={runPreflight} className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-bold text-[#69776e] mb-1">
                  Request country
                </label>
                <select
                  value={pfCountry}
                  onChange={(e) => setPfCountry(e.target.value)}
                  className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none"
                >
                  {MARKET_OPTIONS.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-bold text-[#69776e] mb-1">
                  Placement format
                </label>
                <select
                  value={pfFormat}
                  onChange={(e) => setPfFormat(e.target.value as AdFormatKey)}
                  className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none"
                >
                  {FORMAT_OPTIONS.map((f) => (
                    <option key={f.key} value={f.key}>
                      {f.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-bold text-[#69776e] mb-1">
                  Supply bid floor ({preflightCampaign.currency})
                </label>
                <input
                  type="number"
                  min={0}
                  value={pfFloorMajor}
                  onChange={(e) => setPfFloorMajor(e.target.value)}
                  className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none focus:border-[#16834b]"
                />
              </div>
            </div>

            <label className="flex items-center gap-2 text-xs text-[#33453a] cursor-pointer">
              <input
                type="checkbox"
                checked={pfVerified}
                onChange={(e) => setPfVerified(e.target.checked)}
                className="accent-[#16834b]"
              />
              Publisher domain/app ownership & ads.txt verified
            </label>

            <button
              type="submit"
              disabled={pfRunning}
              className="w-full py-2.5 rounded-lg bg-[#16834b] hover:bg-[#116d3e] text-white text-xs font-bold cursor-pointer"
            >
              {pfRunning ? 'Evaluating rules...' : 'Simulate OpenRTB bid decision'}
            </button>

            {pfResult && (
              <div className="p-3.5 rounded-[11px] border border-[#e6ece8] bg-[#fafcfb] space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-[#15221b]">Bidder decision</span>
                  <StatusLabel
                    label={
                      pfResult.decision === 'BID'
                        ? `BID · ${formatMoneyMinor(pfResult.bidPriceMinor, pfResult.currency)} CPM`
                        : 'NO_BID'
                    }
                    tone={pfResult.decision === 'BID' ? 'success' : 'danger'}
                  />
                </div>
                <div className="divide-y divide-[#eef2ef] text-xs">
                  {pfResult.checks.map((chk) => (
                    <div key={chk.check} className="py-1.5 flex items-center justify-between gap-2">
                      <span className="text-[#52635a]">{chk.check}</span>
                      <StatusLabel
                        label={chk.passed ? 'Pass' : 'Blocked'}
                        tone={chk.passed ? 'success' : 'danger'}
                      />
                    </div>
                  ))}
                </div>
                <p className="text-[11px] text-[#718078] m-0">{pfResult.note}</p>
              </div>
            )}
          </form>
        )}
      </ModalShell>
    </div>
  );
};
