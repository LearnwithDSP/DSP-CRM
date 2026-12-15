import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { FileSignature, Plus, RefreshCw, ReceiptText, CalendarDays, Pause, Play, Send, X } from 'lucide-react';
import { useApp } from '../../contexts/AppContext';
import { apiRequest, formatMoneyMinor } from '../../services/apiClient';
import { PageHeader, StatCard, StatusLabel } from '../../components/ui/DataPrimitives';

type ContractStatus = 'draft' | 'sent' | 'active' | 'paused' | 'completed' | 'cancelled' | 'expired';
type BillingInterval = 'one_time' | 'monthly' | 'quarterly' | 'annual';

interface ContractRow {
  id: string;
  organization_id: string;
  project_id: string | null;
  contract_number: string;
  title: string;
  description: string;
  status: ContractStatus;
  billing_interval: BillingInterval;
  currency: 'NGN' | 'GHS' | 'KES' | 'ZAR' | 'USD';
  line_items: { serviceKey: string; description: string; quantity: number; unitAmountMinor: number }[];
  subtotal_minor: number;
  discount_minor: number;
  tax_minor: number;
  total_minor: number;
  starts_on: string;
  ends_on: string | null;
  next_invoice_on: string | null;
  payment_terms_days: number;
  created_at: string;
}

interface InvoiceRow {
  id: string;
  invoice_number: string;
  status: string;
  currency: ContractRow['currency'];
  subtotal_minor: number;
  discount_minor: number;
  tax_minor: number;
  total_minor: number;
  amount_paid_minor: number;
  issued_at: string;
  due_at: string;
  contract_period_start: string | null;
  contract_period_end: string | null;
}

const today = () => new Date().toISOString().slice(0, 10);

export const ContractsModule: React.FC = () => {
  const { activeOrgId, activeOrganization, hasPermission, showToast } = useApp();
  const canRead = hasPermission('finance.read') || hasPermission('billing.read') || hasPermission('*');
  const canWrite = hasPermission('finance.write') || hasPermission('billing.write') || hasPermission('*');
  const [contracts, setContracts] = useState<ContractRow[]>([]);
  const [invoiceMap, setInvoiceMap] = useState<Record<string, InvoiceRow[]>>({});
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [billingInterval, setBillingInterval] = useState<BillingInterval>('monthly');
  const [currency, setCurrency] = useState<ContractRow['currency']>(activeOrganization?.currency || 'NGN');
  const [startsOn, setStartsOn] = useState(today());
  const [endsOn, setEndsOn] = useState('');
  const [paymentTermsDays, setPaymentTermsDays] = useState('7');
  const [taxPercent, setTaxPercent] = useState('0');
  const [autoRenew, setAutoRenew] = useState(true);
  const [servicesText, setServicesText] = useState('');

  const loadContracts = useCallback(async () => {
    if (!activeOrgId || activeOrgId === 'all' || !canRead) {
      setContracts([]);
      return;
    }
    setLoading(true);
    setError('');
    try {
      const result = await apiRequest<{ contracts: ContractRow[] }>('/api/client-contracts', {
        headers: { 'X-Organization-Id': activeOrgId },
      });
      setContracts(result.contracts || []);
    } catch (err: any) {
      setError(err?.message || 'Unable to load client contracts.');
    } finally {
      setLoading(false);
    }
  }, [activeOrgId, canRead]);

  useEffect(() => { void loadContracts(); }, [loadContracts]);

  const totals = useMemo(() => ({
    active: contracts.filter((item) => item.status === 'active').length,
    draft: contracts.filter((item) => item.status === 'draft' || item.status === 'sent').length,
    value: contracts.filter((item) => item.status === 'active').reduce((sum, item) => sum + Number(item.total_minor || 0), 0),
  }), [contracts]);

  const parseServices = () => servicesText.split('\n').map((line) => line.trim()).filter(Boolean).map((line, index) => {
    const [rawName, rawAmount] = line.split('|').map((part) => part.trim());
    const amount = Number(rawAmount);
    if (!rawName || !rawAmount || !Number.isFinite(amount) || amount < 0) {
      throw new Error(`Line ${index + 1}: use Service name | Amount (e.g. SEO Retainer | 250000).`);
    }
    return {
      serviceKey: rawName.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, ''),
      description: rawName,
      quantity: 1,
      unitAmountMinor: Math.round(amount * 100),
    };
  });

  const createContract = async (event: React.FormEvent) => {
    event.preventDefault();
    setError('');
    if (!activeOrgId || activeOrgId === 'all') {
      setError('Select one client workspace before creating a contract.');
      return;
    }
    setSaving(true);
    try {
      const lineItems = parseServices();
      const result = await apiRequest<{ contract: ContractRow }>('/api/client-contracts', {
        method: 'POST',
        headers: { 'X-Organization-Id': activeOrgId },
        body: JSON.stringify({
          organizationId: activeOrgId,
          title, description, billingInterval, currency, startsOn,
          endsOn: endsOn || null,
          paymentTermsDays: Number(paymentTermsDays),
          taxPercent: Number(taxPercent),
          autoRenew,
          bulkDiscountTiers: [{ minimumServices: 2, discountPercent: 5 }, { minimumServices: 3, discountPercent: 10 }],
          lineItems,
        }),
      });
      setContracts((current) => [result.contract, ...current]);
      setShowCreate(false);
      setTitle('');
      setDescription('');
      setServicesText('');
      showToast('Draft client contract created. Review it before activation.');
    } catch (err: any) {
      setError(err?.message || 'Unable to create contract.');
    } finally {
      setSaving(false);
    }
  };

  const changeStatus = async (contract: ContractRow, status: ContractStatus) => {
    try {
      const result = await apiRequest<{ contract: ContractRow }>(`/api/client-contracts/${contract.id}/status`, {
        method: 'PATCH',
        headers: { 'X-Organization-Id': activeOrgId },
        body: JSON.stringify({ organizationId: activeOrgId, status }),
      });
      setContracts((current) => current.map((item) => item.id === contract.id ? result.contract : item));
      showToast(`Contract ${status}.`);
    } catch (err: any) {
      showToast(err?.message || 'Unable to update contract.');
    }
  };

  const loadInvoices = async (contractId: string) => {
    try {
      const result = await apiRequest<{ invoices: InvoiceRow[] }>(`/api/client-contracts/${contractId}/invoices`, {
        headers: { 'X-Organization-Id': activeOrgId },
      });
      setInvoiceMap((current) => ({ ...current, [contractId]: result.invoices || [] }));
    } catch (err: any) {
      showToast(err?.message || 'Unable to load invoice history.');
    }
  };

  const issueInvoice = async (contract: ContractRow) => {
    try {
      const result = await apiRequest<{ invoice: InvoiceRow }>(`/api/client-contracts/${contract.id}/invoices`, {
        method: 'POST',
        headers: { 'X-Organization-Id': activeOrgId },
        body: JSON.stringify({ organizationId: activeOrgId }),
      });
      setInvoiceMap((current) => ({ ...current, [contract.id]: [result.invoice, ...(current[contract.id] || [])] }));
      await loadContracts();
      showToast(`Invoice ${result.invoice.invoice_number} issued.`);
      setExpandedId(contract.id);
    } catch (err: any) {
      showToast(err?.message || 'Unable to issue invoice.');
    }
  };

  if (!canRead) {
    return <div className="bg-white border border-[#e6ece8] rounded-xl p-8 text-center">
      <FileSignature className="w-8 h-8 mx-auto mb-2 text-[#8b9a90]" />
      <h2 className="text-base font-bold text-[#15221b]">Billing permission required</h2>
      <p className="text-sm text-[#718078]">Your workspace role does not have permission to view contracts and invoices.</p>
    </div>;
  }

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Client commercial operations"
        title="Contracts & invoices"
        subtitle="Manage service agreements, recurring retainers, agreed discounts and client invoices separately from SaaS subscriptions."
        actions={<div className="flex gap-2">
          <button onClick={() => void loadContracts()} className="px-3 py-2 rounded-lg border border-[#dce6df] bg-white text-[#385344] text-xs font-bold flex items-center gap-2"><RefreshCw className="w-3.5 h-3.5" /> Refresh</button>
          {canWrite && <button onClick={() => { setCurrency(activeOrganization?.currency || 'NGN'); setShowCreate(true); }} className="px-3.5 py-2 rounded-lg bg-[#16834b] text-white text-xs font-bold flex items-center gap-2"><Plus className="w-3.5 h-3.5" /> New contract</button>}
        </div>}
      />
      {activeOrgId === 'all' && <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">Select an individual client workspace to manage its contracts.</div>}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <StatCard label="Active contracts" value={String(totals.active)} detail="Currently delivering" icon={<FileSignature className="w-4 h-4" />} />
        <StatCard label="Awaiting activation" value={String(totals.draft)} detail="Draft or sent for approval" icon={<CalendarDays className="w-4 h-4" />} />
        <StatCard label="Active contract value" value={formatMoneyMinor(totals.value, activeOrganization?.currency || 'NGN')} detail="Sum of current contract totals" icon={<ReceiptText className="w-4 h-4" />} />
      </div>

      {error && <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>}

      {showCreate && <form onSubmit={createContract} className="bg-white border border-[#dce6df] rounded-xl p-5 space-y-4">
        <div className="flex items-center justify-between">
          <div><h2 className="font-bold text-[#15221b]">Create service contract</h2><p className="text-xs text-[#718078] mt-1">This saves a draft agreement. It does not charge the client.</p></div>
          <button type="button" onClick={() => setShowCreate(false)} className="p-2 text-[#718078]"><X className="w-4 h-4" /></button>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <label className="text-xs font-semibold text-[#52635a]">Contract title<input required minLength={2} maxLength={180} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Growth Marketing Retainer" className="mt-1 w-full rounded-lg border border-[#dce6df] p-2.5 text-sm text-[#15221b]" /></label>
          <label className="text-xs font-semibold text-[#52635a]">Billing frequency<select value={billingInterval} onChange={(e) => setBillingInterval(e.target.value as BillingInterval)} className="mt-1 w-full rounded-lg border border-[#dce6df] p-2.5 text-sm text-[#15221b]"><option value="one_time">One-time</option><option value="monthly">Monthly</option><option value="quarterly">Quarterly</option><option value="annual">Annually</option></select></label>
          <label className="text-xs font-semibold text-[#52635a]">Currency<select value={currency} onChange={(e) => setCurrency(e.target.value as ContractRow['currency'])} className="mt-1 w-full rounded-lg border border-[#dce6df] p-2.5 text-sm text-[#15221b]">{['NGN','GHS','KES','ZAR','USD'].map((code) => <option key={code}>{code}</option>)}</select></label>
          <label className="text-xs font-semibold text-[#52635a]">Start date<input required type="date" value={startsOn} onChange={(e) => setStartsOn(e.target.value)} className="mt-1 w-full rounded-lg border border-[#dce6df] p-2.5 text-sm text-[#15221b]" /></label>
          <label className="text-xs font-semibold text-[#52635a]">End date (optional)<input type="date" min={startsOn} value={endsOn} onChange={(e) => setEndsOn(e.target.value)} className="mt-1 w-full rounded-lg border border-[#dce6df] p-2.5 text-sm text-[#15221b]" /></label>
          <label className="text-xs font-semibold text-[#52635a]">Payment terms (days)<input type="number" min="0" max="365" value={paymentTermsDays} onChange={(e) => setPaymentTermsDays(e.target.value)} className="mt-1 w-full rounded-lg border border-[#dce6df] p-2.5 text-sm text-[#15221b]" /></label>
          <label className="text-xs font-semibold text-[#52635a]">Tax (%)<input type="number" min="0" max="100" step="0.01" value={taxPercent} onChange={(e) => setTaxPercent(e.target.value)} className="mt-1 w-full rounded-lg border border-[#dce6df] p-2.5 text-sm text-[#15221b]" /></label>
          <label className="text-xs font-semibold text-[#52635a] md:col-span-2">Description<textarea rows={2} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Scope, deliverables and commercial notes..." className="mt-1 w-full rounded-lg border border-[#dce6df] p-2.5 text-sm text-[#15221b]" /></label>
        </div>
        <label className="block text-xs font-semibold text-[#52635a]">Services and prices <span className="font-normal text-[#87958c]">— enter one service per line: Name | Amount in major currency units</span>
          <textarea required rows={4} value={servicesText} onChange={(e) => setServicesText(e.target.value)} placeholder={'SEO Retainer | 250000\nContent Production | 150000\nPaid Advertising Management | 100000'} className="mt-1 w-full rounded-lg border border-[#dce6df] p-3 text-sm text-[#15221b] font-mono" />
        </label>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <label className="text-xs text-[#52635a] flex items-center gap-2"><input type="checkbox" checked={autoRenew} onChange={(e) => setAutoRenew(e.target.checked)} /> Mark this contract for auto-renewal (automation will be enabled in the next billing phase)</label>
          <button disabled={saving} className="px-4 py-2.5 rounded-lg bg-[#16834b] text-white text-xs font-bold disabled:opacity-50">{saving ? 'Saving...' : 'Save draft contract'}</button>
        </div>
      </form>}

      <div className="bg-white border border-[#e6ece8] rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-[#edf1ee] flex items-center justify-between"><h2 className="text-sm font-bold text-[#15221b]">Client agreements</h2><span className="text-xs text-[#718078]">{contracts.length} contracts</span></div>
        {loading ? <div className="p-8 text-center text-sm text-[#718078]">Loading contracts...</div> : contracts.length === 0 ? <div className="p-10 text-center"><FileSignature className="w-8 h-8 mx-auto text-[#aab7ae] mb-2" /><p className="font-semibold text-sm text-[#34483b]">No contracts yet</p><p className="text-xs text-[#718078] mt-1">Create a service agreement to start tracking retainers and invoices.</p></div> :
          <div className="divide-y divide-[#edf1ee]">{contracts.map((contract) => <div key={contract.id} className="p-4">
            <div className="flex flex-col lg:flex-row lg:items-center gap-3 justify-between">
              <div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><h3 className="font-bold text-sm text-[#15221b]">{contract.title}</h3><StatusLabel label={contract.status} tone={contract.status === 'active' ? 'success' : contract.status === 'draft' || contract.status === 'sent' ? 'warning' : 'neutral'} /></div><p className="text-[11px] text-[#718078] mt-1">{contract.contract_number} · {contract.billing_interval.replace('_', ' ')} · Starts {contract.starts_on}</p><p className="text-xs text-[#52635a] mt-2">{formatMoneyMinor(contract.total_minor, contract.currency)} <span className="text-[#8b9990]">per billing period · {contract.line_items.length} service lines</span></p></div>
              <div className="flex flex-wrap gap-2">
                {canWrite && contract.status === 'draft' && <button onClick={() => void changeStatus(contract, 'active')} className="px-3 py-2 rounded-lg bg-[#eaf5ee] text-[#17683c] text-xs font-bold flex items-center gap-1.5"><Play className="w-3.5 h-3.5" /> Activate</button>}
                {canWrite && contract.status === 'active' && <><button onClick={() => void issueInvoice(contract)} className="px-3 py-2 rounded-lg bg-[#16834b] text-white text-xs font-bold flex items-center gap-1.5"><ReceiptText className="w-3.5 h-3.5" /> Issue invoice</button><button onClick={() => void changeStatus(contract, 'paused')} className="px-3 py-2 rounded-lg border border-[#dce6df] text-[#52635a] text-xs font-bold flex items-center gap-1.5"><Pause className="w-3.5 h-3.5" /> Pause</button></>}
                {canWrite && contract.status === 'paused' && <button onClick={() => void changeStatus(contract, 'active')} className="px-3 py-2 rounded-lg bg-[#eaf5ee] text-[#17683c] text-xs font-bold flex items-center gap-1.5"><Play className="w-3.5 h-3.5" /> Resume</button>}
                <button onClick={() => { const next = expandedId === contract.id ? null : contract.id; setExpandedId(next); if (next) void loadInvoices(contract.id); }} className="px-3 py-2 rounded-lg border border-[#dce6df] text-[#52635a] text-xs font-bold">Details & invoices</button>
              </div>
            </div>
            {expandedId === contract.id && <div className="mt-4 rounded-lg bg-[#f8faf8] border border-[#edf1ee] p-3">
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs mb-3"><div><span className="block text-[#87958c]">Subtotal</span><strong>{formatMoneyMinor(contract.subtotal_minor, contract.currency)}</strong></div><div><span className="block text-[#87958c]">Discount</span><strong>{formatMoneyMinor(contract.discount_minor, contract.currency)}</strong></div><div><span className="block text-[#87958c]">Tax</span><strong>{formatMoneyMinor(contract.tax_minor, contract.currency)}</strong></div><div><span className="block text-[#87958c]">Next invoice</span><strong>{contract.next_invoice_on || 'No further billing'}</strong></div></div>
              <h4 className="text-xs font-bold text-[#34483b] mb-2">Invoice history</h4>
              {(invoiceMap[contract.id] || []).length === 0 ? <p className="text-xs text-[#87958c]">No invoices loaded or issued yet.</p> : <div className="space-y-2">{invoiceMap[contract.id].map((invoice) => <div key={invoice.id} className="bg-white border border-[#e6ece8] rounded-lg p-3 flex flex-wrap items-center justify-between gap-2"><div><strong className="text-xs text-[#15221b]">{invoice.invoice_number}</strong><p className="text-[10px] text-[#87958c] mt-1">Due {invoice.due_at ? new Date(invoice.due_at).toLocaleDateString() : '—'} · {invoice.contract_period_start || '—'} to {invoice.contract_period_end || '—'}</p></div><div className="text-right"><strong className="text-xs">{formatMoneyMinor(invoice.total_minor, invoice.currency)}</strong><p className="text-[10px] text-[#718078] mt-1">{invoice.status} · Paid {formatMoneyMinor(invoice.amount_paid_minor, invoice.currency)}</p></div></div>)}</div>}
            </div>}
          </div>)}</div>}
      </div>
      <p className="text-[11px] text-[#87958c]">Invoices are issued from an active contract and retain a snapshot of the agreed prices, discounts and tax. Payment collection and automatic scheduled renewals are the next integration layer.</p>
    </div>
  );
};
