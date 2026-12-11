import React, { useState } from 'react';
import { ArrowLeftRight, Server, Globe, AlertTriangle, Plus } from 'lucide-react';
import { useApp } from '../../contexts/AppContext';
import { apiRequest } from '../../services/apiClient';
import {
  PageHeader,
  StatCard,
  StatusLabel,
  ModalShell,
  EmptyState,
} from '../../components/ui/DataPrimitives';
import type { CurrencyCode, SupplyPartner } from '../../types/dspSmart';

export const SupplyPartnersModule: React.FC = () => {
  const { user, workspace, refreshWorkspace, showToast } = useApp();

  const [showCreate, setShowCreate] = useState(false);
  const [name, setName] = useState('');
  const [partnerType, setPartnerType] = useState<SupplyPartner['partnerType']>('ssp');
  const [integrationType, setIntegrationType] =
    useState<SupplyPartner['integrationType']>('openrtb_2_5');
  const [marketsText, setMarketsText] = useState('NG, GH, KE');
  const [currency, setCurrency] = useState<CurrencyCode>('USD');
  const [commercialTerms, setCommercialTerms] = useState('Net clearing CPM + transparent platform fee');
  const [timeoutMs, setTimeoutMs] = useState('120');
  const [qpsLimit, setQpsLimit] = useState('500');
  const [saving, setSaving] = useState(false);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  const partners = workspace?.supplyPartners || [];
  const isSuperAdmin = Boolean(user?.isPlatformSuperAdmin);

  const allMarkets = new Set<string>();
  partners.forEach((p) => p.markets.forEach((m) => allMarkets.add(m)));
  const alertsCount = partners.filter((p) => p.healthStatus !== 'healthy').length;
  const openRtbCount = partners.filter((p) => p.integrationType.startsWith('openrtb')).length;

  const handleAddPartner = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrMsg(null);
    setSaving(true);
    try {
      const markets = marketsText
        .split(',')
        .map((m) => m.trim().toUpperCase())
        .filter(Boolean);
      await apiRequest('/api/programmatic/supply-partners', {
        method: 'POST',
        body: JSON.stringify({
          name,
          partnerType,
          integrationType,
          markets,
          currency,
          commercialTerms,
          timeoutMs: Number(timeoutMs || 120),
          qpsLimit: Number(qpsLimit || 500),
        }),
      });
      await refreshWorkspace();
      setShowCreate(false);
      setName('');
      showToast('Supply partner adapter registered.');
    } catch (err: any) {
      setErrMsg(err?.message || 'Unable to add supply partner.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div>
      <PageHeader
        eyebrow="Exchange & Direct Supply"
        title="Supply partners"
        subtitle="Connect first-party publisher ad servers, African & global SSPs, and OpenRTB 2.5/2.6 exchanges with strict timeout, QPS, and contract boundaries."
        actions={
          isSuperAdmin ? (
            <button
              onClick={() => setShowCreate(true)}
              className="px-3.5 py-2 rounded-lg bg-[#16834b] hover:bg-[#116d3e] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              Add supply partner
            </button>
          ) : undefined
        }
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 mb-5">
        <StatCard
          label="Connected partners"
          value={partners.length}
          detail="Direct + SSP adapters"
          icon={<ArrowLeftRight className="w-4 h-4" />}
        />
        <StatCard
          label="OpenRTB adapters"
          value={openRtbCount}
          detail="OpenRTB 2.5 / 2.6 protocol"
          icon={<Server className="w-4 h-4" />}
        />
        <StatCard
          label="Markets enabled"
          value={allMarkets.size}
          detail={Array.from(allMarkets).join(', ') || 'Configured per partner'}
          icon={<Globe className="w-4 h-4" />}
        />
        <StatCard
          label="Partner alerts"
          value={alertsCount}
          detail={alertsCount > 0 ? 'Requires adapter setup or review' : 'All healthy'}
          icon={<AlertTriangle className="w-4 h-4" />}
          tone={alertsCount > 0 ? 'warning' : 'default'}
        />
      </div>

      {partners.length === 0 ? (
        <EmptyState
          title="No supply partners configured"
          description="Connect your first-party ad server or OpenRTB SSP adapters."
        />
      ) : (
        <div className="bg-white border border-[#e6ece8] rounded-[11px] overflow-x-auto mb-5">
          <table className="w-full border-collapse min-w-[820px]">
            <thead>
              <tr className="bg-[#f8faf8] text-[#77847c] text-[10px] uppercase tracking-[0.08em]">
                <th className="text-left px-4 py-3 font-extrabold">Supply partner</th>
                <th className="text-left px-4 py-3 font-extrabold">Protocol</th>
                <th className="text-left px-4 py-3 font-extrabold">Markets & currency</th>
                <th className="text-left px-4 py-3 font-extrabold">Timeout / QPS</th>
                <th className="text-left px-4 py-3 font-extrabold">Commercial terms</th>
                <th className="text-left px-4 py-3 font-extrabold">Health</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#edf1ee] text-xs">
              {partners.map((sp) => (
                <tr key={sp.id} className="hover:bg-[#fbfdfb]">
                  <td className="px-4 py-3">
                    <strong className="text-[#15221b] block">{sp.name}</strong>
                    <span className="text-[11px] text-[#718078] uppercase">
                      {sp.partnerType.replace(/_/g, ' ')}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <StatusLabel label={sp.integrationType.replace(/_/g, ' ')} tone="neutral" />
                  </td>
                  <td className="px-4 py-3 font-mono-num text-[#33453a]">
                    {sp.markets.join(', ')} · <strong>{sp.currency}</strong>
                  </td>
                  <td className="px-4 py-3 font-mono-num tabular-nums text-[#52635a]">
                    {sp.timeoutMs}ms · {sp.qpsLimit} QPS
                  </td>
                  <td className="px-4 py-3 text-[11px] text-[#52635a]">{sp.commercialTerms}</td>
                  <td className="px-4 py-3">
                    <StatusLabel
                      label={sp.healthStatus}
                      tone={
                        sp.healthStatus === 'healthy'
                          ? 'success'
                          : sp.healthStatus === 'attention'
                          ? 'warning'
                          : 'danger'
                      }
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-white border border-[#e6ece8] rounded-[13px] p-4">
          <h3 className="text-[14px] font-bold text-[#15221b] mt-0 mb-3">
            Adapter responsibilities
          </h3>
          <div className="divide-y divide-[#eef2ef] text-xs">
            {[
              ['Bid request & response mapping', 'Normalized OpenRTB 2.5 / 2.6'],
              ['Timeout & QPS throttling', 'Sub-120ms deterministic guard'],
              ['Win, billing & impression notices', 'Idempotent event matching'],
              ['Direct vs SSP clearing separation', 'Independent finance buckets'],
            ].map(([left, right]) => (
              <div key={left} className="py-2.5 flex justify-between gap-2">
                <span className="text-[#52635a]">{left}</span>
                <strong className="text-[#15221b]">{right}</strong>
              </div>
            ))}
          </div>
        </div>

        <div className="bg-white border border-[#e6ece8] rounded-[13px] p-4">
          <h3 className="text-[14px] font-bold text-[#15221b] mt-0 mb-2">
            Direct vs third-party supply boundary
          </h3>
          <p className="text-xs text-[#718078] leading-relaxed mb-3">
            First-party publishers onboard directly into DSP SMART with verified DNS/ads.txt records and receive publisher payouts directly. Third-party SSPs and exchanges supply broader open-market mobile, web, CTV, and DOOH inventory settled under partner agreements.
          </p>
          <div className="p-3 rounded-[10px] bg-[#f5f9f6] border border-dashed border-[#cddbd1] text-[11px] text-[#63736a]">
            Adapter secrets and bid endpoints are strictly server-side environment or vault configurations—never exposed to client browsers.
          </div>
        </div>
      </div>

      <ModalShell
        isOpen={showCreate}
        title="Register supply partner adapter"
        subtitle="Configure an OpenRTB exchange, SSP, video, or DOOH supply integration."
        onClose={() => setShowCreate(false)}
      >
        <form onSubmit={handleAddPartner} className="space-y-3">
          {errMsg && (
            <div className="p-2.5 rounded-lg bg-[#fff0f0] border border-[#f5c2c2] text-[#b34848] text-xs">
              {errMsg}
            </div>
          )}
          <div>
            <label className="block text-[11px] font-bold text-[#69776e] mb-1">Partner name</label>
            <input
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Pan-Africa Mobile SSP"
              className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none focus:border-[#16834b]"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-bold text-[#69776e] mb-1">Partner type</label>
              <select
                value={partnerType}
                onChange={(e) => setPartnerType(e.target.value as any)}
                className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none"
              >
                <option value="ssp">SSP</option>
                <option value="ad_exchange">Ad Exchange</option>
                <option value="programmatic_network">Programmatic Network</option>
                <option value="direct_publisher">Direct Publisher Server</option>
                <option value="video_provider">Video / CTV Provider</option>
                <option value="dooh_provider">DOOH Provider</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-bold text-[#69776e] mb-1">
                Integration protocol
              </label>
              <select
                value={integrationType}
                onChange={(e) => setIntegrationType(e.target.value as any)}
                className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none"
              >
                <option value="openrtb_2_5">OpenRTB 2.5</option>
                <option value="openrtb_2_6">OpenRTB 2.6</option>
                <option value="partner_api">Partner API</option>
                <option value="first_party_ad_server">First-Party Ad Server</option>
              </select>
            </div>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="col-span-2">
              <label className="block text-[11px] font-bold text-[#69776e] mb-1">
                Markets (comma-separated)
              </label>
              <input
                value={marketsText}
                onChange={(e) => setMarketsText(e.target.value)}
                placeholder="NG, GH, KE, ZA"
                className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none focus:border-[#16834b]"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-[#69776e] mb-1">Currency</label>
              <select
                value={currency}
                onChange={(e) => setCurrency(e.target.value as CurrencyCode)}
                className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none"
              >
                <option value="USD">USD ($)</option>
                <option value="NGN">NGN (₦)</option>
                <option value="GHS">GHS (GH₵)</option>
                <option value="KES">KES (KSh)</option>
                <option value="ZAR">ZAR (R)</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-bold text-[#69776e] mb-1">Timeout (ms)</label>
              <input
                type="number"
                min={30}
                value={timeoutMs}
                onChange={(e) => setTimeoutMs(e.target.value)}
                className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none focus:border-[#16834b]"
              />
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-[11px] font-bold text-[#69776e] mb-1">QPS limit</label>
              <input
                type="number"
                min={50}
                value={qpsLimit}
                onChange={(e) => setQpsLimit(e.target.value)}
                className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none focus:border-[#16834b]"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-[11px] font-bold text-[#69776e] mb-1">
                Commercial clearing terms
              </label>
              <input
                value={commercialTerms}
                onChange={(e) => setCommercialTerms(e.target.value)}
                className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none focus:border-[#16834b]"
              />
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
              {saving ? 'Registering...' : 'Register partner'}
            </button>
          </div>
        </form>
      </ModalShell>
    </div>
  );
};
