import React, { useEffect, useState } from 'react';
import { HelpCircle, Plus, Save, Trash2, Layers3, ShieldCheck } from 'lucide-react';
import { apiRequest } from '../../services/apiClient';

type Tier = { minQuantity: number; maxQuantity: number | null; discountPercent: number };
type Config = { enabled: boolean; currency: string; unitPriceMinor: number; minimumNetUnitPriceMinor: number; tiers: Tier[] };
const money = (minor: number, currency: string) => new Intl.NumberFormat('en-US', { style: 'currency', currency, maximumFractionDigits: 2 }).format(minor / 100);
const Help = ({ text }: { text: string }) => <span className="inline-flex align-middle ml-1 text-[#8a9890]" title={text} aria-label={text}><HelpCircle className="w-3.5 h-3.5" /></span>;
const field = "w-full rounded-lg border border-[#dfe7e1] bg-white px-3 py-2.5 text-sm text-[#18251e] outline-none focus:border-[#16834b] focus:ring-2 focus:ring-[#16834b]/10";
const empty: Config = { enabled: false, currency: 'NGN', unitPriceMinor: 0, minimumNetUnitPriceMinor: 0, tiers: [] };

export const PlatformAdminWorkspacePricingTab: React.FC<{ showToast: (msg: string) => void }> = ({ showToast }) => {
  const [config, setConfig] = useState<Config>(empty);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [configured, setConfigured] = useState(false);
  const [loadError, setLoadError] = useState('');
  useEffect(() => {
    let live = true;
    apiRequest<{ config: Config | null }>('/api/platform-admin/additional-workspace-pricing')
      .then((res) => { if (!live) return; if (res.config) { setConfig(res.config); setConfigured(true); } })
      .catch((err: any) => { if (live) setLoadError(err?.message || 'Unable to load pricing configuration.'); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, []);
  const patch = (key: keyof Config, value: any) => setConfig((old) => ({ ...old, [key]: value }));
  const patchTier = (index: number, key: keyof Tier, value: number | null) =>
    setConfig((old) => ({ ...old, tiers: old.tiers.map((t, i) => i === index ? { ...t, [key]: value } : t) }));
  const addTier = () => setConfig((old) => ({ ...old, tiers: [...old.tiers, { minQuantity: old.tiers.length ? Math.max(...old.tiers.map(t => t.maxQuantity ?? t.minQuantity)) + 1 : 5, maxQuantity: null, discountPercent: 0 }] }));
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setSaving(true);
    try {
      const saved = await apiRequest<{ config: Config }>('/api/platform-admin/additional-workspace-pricing', { method: 'PUT', body: JSON.stringify(config) });
      setConfig(saved.config); setConfigured(true); showToast('Additional workspace pricing saved and audit logged.');
    } catch (err: any) { showToast(err?.message || 'Could not save workspace pricing.'); }
    finally { setSaving(false); }
  };
  if (loading) return <div className="rounded-xl border border-[#e6ece8] bg-white p-8 text-sm text-[#718078]">Loading workspace pricing…</div>;
  if (loadError) return <div className="rounded-xl border border-[#f1caca] bg-white p-5 text-sm text-[#a43d3d]">{loadError}</div>;
  return <form onSubmit={save} className="space-y-5">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><div className="flex items-center gap-2 text-[#16834b] text-xs font-bold uppercase tracking-wider"><Layers3 className="w-4 h-4"/> Add-on commercial settings</div><h2 className="mt-1 text-xl font-bold text-[#15221b]">Additional workspace pricing</h2><p className="mt-1 max-w-3xl text-sm text-[#68776e]">Configure recurring fees for independently managed additional workspaces. The primary SaaS subscription is always billed separately and is never included in these discounts.</p></div>
      <span className={`rounded-full px-3 py-1.5 text-xs font-bold ${configured ? 'bg-[#eaf5ee] text-[#176b3e]' : 'bg-[#fff5df] text-[#8a5a10]'}`}>{configured ? 'Configuration saved' : 'Not configured'}</span>
    </div>
    <div className="rounded-xl border border-[#dce9df] bg-[#f6faf7] p-4 flex gap-3 text-sm text-[#385344]"><ShieldCheck className="w-5 h-5 shrink-0 text-[#16834b]"/><div><strong>Billing safeguards are enforced.</strong><p className="mt-1 mb-0 text-xs leading-5">Only active, paid additional workspaces count toward volume tiers. Removing a workspace affects the next renewal; paid access remains until the current period ends. This screen only configures pricing—it does not charge customers or change existing subscriptions.</p></div></div>
    <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
      <label className="block text-xs font-bold text-[#52635a]">Pricing status<Help text="Keep this disabled until the workspace billing checkout and renewal engine are fully implemented and verified."/><select className={field} value={config.enabled ? 'on' : 'off'} onChange={e => patch('enabled', e.target.value === 'on')}><option value="off">Disabled — setup only</option><option value="on">Enabled</option></select></label>
      <label className="block text-xs font-bold text-[#52635a]">Currency<Help text="Currency for additional workspace fees. This does not change the main SaaS plan currency."/><select className={field} value={config.currency} onChange={e => patch('currency', e.target.value)}>{['NGN','USD','GBP','EUR','GHS','KES','ZAR'].map(c => <option key={c}>{c}</option>)}</select></label>
      <label className="block text-xs font-bold text-[#52635a]">Standard monthly price<Help text="Recurring price for each additional workspace before volume discounts. Enter the amount in major currency units."/><input required min="0.01" step="0.01" type="number" className={field} value={config.unitPriceMinor / 100 || ''} onChange={e => patch('unitPriceMinor', Math.round(Number(e.target.value) * 100))}/></label>
      <label className="block text-xs font-bold text-[#52635a]">Minimum net monthly price<Help text="Lowest allowed price per additional workspace after any volume discount. Prevents discounts from reducing the fee below your floor."/><input required min="0" step="0.01" type="number" className={field} value={config.minimumNetUnitPriceMinor / 100 || ''} onChange={e => patch('minimumNetUnitPriceMinor', Math.round(Number(e.target.value) * 100))}/></label>
    </div>
    <section className="rounded-xl border border-[#e6ece8] bg-white overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#edf1ee] px-4 py-4"><div><h3 className="m-0 text-sm font-bold text-[#15221b]">Volume discount tiers</h3><p className="m-0 mt-1 text-xs text-[#718078]">Discounts apply only to qualifying additional workspaces, never the base subscription.</p></div><button type="button" onClick={addTier} className="inline-flex items-center gap-1.5 rounded-lg border border-[#dce7df] px-3 py-2 text-xs font-bold text-[#176b3e] hover:bg-[#f5faf6]"><Plus className="w-3.5 h-3.5"/> Add tier</button></div>
      {config.tiers.length === 0 ? <div className="p-8 text-center text-sm text-[#718078]">No discount tiers configured. Add your first tier when ready; there are no pre-filled commercial assumptions.</div> : <div className="divide-y divide-[#edf1ee]">{config.tiers.map((tier,i)=><div key={i} className="grid grid-cols-1 sm:grid-cols-[1fr_1fr_1fr_auto] gap-3 items-end p-4">
        <label className="block text-xs font-bold text-[#52635a]">Minimum quantity<Help text="First number of active, paid additional workspaces required for this tier."/><input type="number" min="1" step="1" required className={field} value={tier.minQuantity} onChange={e=>patchTier(i,'minQuantity',Number(e.target.value))}/></label>
        <label className="block text-xs font-bold text-[#52635a]">Maximum quantity<Help text="Last quantity included in this tier. Leave blank for no upper limit."/><input type="number" min={tier.minQuantity} step="1" className={field} placeholder="No limit" value={tier.maxQuantity ?? ''} onChange={e=>patchTier(i,'maxQuantity',e.target.value === '' ? null : Number(e.target.value))}/></label>
        <label className="block text-xs font-bold text-[#52635a]">Discount (%)<Help text="Percentage reduction applied to additional workspace fees in this quantity band."/><input type="number" min="0" max="100" step="0.01" required className={field} value={tier.discountPercent} onChange={e=>patchTier(i,'discountPercent',Number(e.target.value))}/></label>
        <button type="button" onClick={()=>patch('tiers',config.tiers.filter((_,j)=>j!==i))} aria-label="Remove tier" className="h-10 rounded-lg border border-[#f0dddd] px-3 text-[#a43d3d] hover:bg-[#fff7f7]"><Trash2 className="w-4 h-4"/></button>
      </div>)}</div>}
    </section>
    <div className="rounded-xl border border-[#e6ece8] bg-white p-4"><h3 className="m-0 text-sm font-bold text-[#15221b]">Pricing validation</h3><p className="mt-1 mb-0 text-xs text-[#718078]">The server validates tier overlaps, quantity ranges, discount percentages, currency and minimum-price protection before saving.</p><p className="mt-2 mb-0 text-xs text-[#52635a]">Current unit price: <strong>{money(config.unitPriceMinor,config.currency)}</strong> · Minimum net: <strong>{money(config.minimumNetUnitPriceMinor,config.currency)}</strong></p></div>
    <div className="flex justify-end"><button disabled={saving} type="submit" className="inline-flex items-center gap-2 rounded-lg bg-[#16834b] px-5 py-2.5 text-sm font-bold text-white hover:bg-[#116d3e] disabled:opacity-60"><Save className="w-4 h-4"/>{saving ? 'Saving…' : 'Save workspace pricing'}</button></div>
  </form>;
};
