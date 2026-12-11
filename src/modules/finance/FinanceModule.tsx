import React, { useState } from 'react';
import { Wallet, TrendingUp, Globe2, ShieldAlert, Plus, CheckCircle2 } from 'lucide-react';
import { useApp } from '../../contexts/AppContext';
import { apiRequest, formatMoneyMinor } from '../../services/apiClient';
import { PageHeader, StatCard, StatusLabel, ModalShell, EmptyState } from '../../components/ui/DataPrimitives';
import type { CurrencyCode, FinanceTransaction } from '../../types/dspSmart';

export const FinanceModule: React.FC = () => {
  const { activeOrgId, organizations, workspace, hasPermission, refreshWorkspace, showToast } =
    useApp();

  const [bucketFilter, setBucketFilter] = useState<'all' | FinanceTransaction['ledgerBucket']>('all');
  const [showCreate, setShowCreate] = useState(false);
  const [targetOrgId, setTargetOrgId] = useState(
    activeOrgId === 'all' ? organizations[0]?.id || 'org-dsp' : activeOrgId
  );
  const [payerOrSubject, setPayerOrSubject] = useState('');
  const [transactionType, setTransactionType] = useState<FinanceTransaction['transactionType']>('advertiser_media_funding');
  const [ledgerBucket, setLedgerBucket] = useState<FinanceTransaction['ledgerBucket']>('advertiser_wallet');
  const [currency, setCurrency] = useState<CurrencyCode>('NGN');
  const [amountNaira, setAmountNaira] = useState('500000');
  const [channel, setChannel] = useState('Bank Transfer');
  const [reference, setReference] = useState('');
  const [saving, setSaving] = useState(false);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  const canReadFinance = hasPermission('finance.read');
  const canWriteFinance = hasPermission('finance.write');
  const txs = workspace?.financeTransactions || [];

  if (!canReadFinance) {
    return (
      <div>
        <PageHeader
          eyebrow="Access Restricted"
          title="Media finance & settlements"
          subtitle="Financial ledgers require finance.read authorization in this workspace."
        />
        <div className="bg-white border border-[#e6ece8] rounded-[13px] p-8 text-center">
          <ShieldAlert className="w-8 h-8 text-[#a96a12] mx-auto mb-2" />
          <h3 className="text-sm font-bold text-[#15221b]">Permission required</h3>
          <p className="text-xs text-[#718078] mt-1">
            Your current role does not include financial ledger visibility.
          </p>
        </div>
      </div>
    );
  }

  // Strictly separate ledger buckets & never mix currencies! Display primary NGN ledger totals cleanly.
  const sumBucketNgn = (bucket: FinanceTransaction['ledgerBucket'], typeFilter?: FinanceTransaction['transactionType']) =>
    txs
      .filter(
        (t) =>
          t.currency === 'NGN' &&
          t.ledgerBucket === bucket &&
          (!typeFilter || t.transactionType === typeFilter)
      )
      .reduce((s, t) => s + t.amountMinor, 0);

  const advertiserWalletFunding = sumBucketNgn('advertiser_wallet', 'advertiser_media_funding');
  const validatedMediaSpend = sumBucketNgn('advertiser_wallet', 'media_spend_cost');
  const publisherPayable = sumBucketNgn('publisher_payable');
  const saasAndPlatformRevenue =
    sumBucketNgn('saas_agency') + sumBucketNgn('platform_fee');

  const filteredTxs =
    bucketFilter === 'all' ? txs : txs.filter((t) => t.ledgerBucket === bucketFilter);

  const handleRecordTx = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrMsg(null);
    setSaving(true);
    try {
      const orgToUse = activeOrgId === 'all' ? targetOrgId : activeOrgId;
      await apiRequest('/api/finance/transactions', {
        method: 'POST',
        headers: { 'X-Organization-Id': orgToUse },
        body: JSON.stringify({
          organizationId: orgToUse,
          payerOrSubject,
          transactionType,
          ledgerBucket,
          currency,
          amountNaira: Number(amountNaira || 0),
          channel,
          reference,
        }),
      });
      await refreshWorkspace();
      setShowCreate(false);
      setPayerOrSubject('');
      setReference('');
      showToast('Ledger entry recorded as pending verification.');
    } catch (err: any) {
      setErrMsg(err?.message || 'Unable to record transaction.');
    } finally {
      setSaving(false);
    }
  };

  const handleVerify = async (id: string) => {
    try {
      await apiRequest(`/api/finance/transactions/${id}/verify`, { method: 'PATCH' });
      await refreshWorkspace();
      showToast('Ledger entry verified.');
    } catch (err: any) {
      showToast(err?.message || 'Verification failed.');
    }
  };

  return (
    <div>
      <PageHeader
        eyebrow="Separated Multi-Currency Ledgers"
        title="Media finance & settlements"
        subtitle="Separate advertiser prepaid media budgets, supply partner costs, publisher payable earnings, platform fees, and agency/SaaS revenue."
        actions={
          canWriteFinance ? (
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
              Record transaction
            </button>
          ) : undefined
        }
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 mb-5">
        <StatCard
          label="Advertiser media funding"
          value={formatMoneyMinor(advertiserWalletFunding, 'NGN')}
          detail="Escrowed prepaid wallet (NGN)"
          icon={<Wallet className="w-4 h-4" />}
        />
        <StatCard
          label="Validated media spend"
          value={formatMoneyMinor(validatedMediaSpend, 'NGN')}
          detail="Matched SSP & direct supply"
          icon={<TrendingUp className="w-4 h-4" />}
        />
        <StatCard
          label="Publisher payable"
          value={formatMoneyMinor(publisherPayable, 'NGN')}
          detail="Subject to IVT & settlement check"
          icon={<Globe2 className="w-4 h-4" />}
          tone={publisherPayable > 0 ? 'warning' : 'default'}
        />
        <StatCard
          label="Platform & agency revenue"
          value={formatMoneyMinor(saasAndPlatformRevenue, 'NGN')}
          detail="Isolated from media cash"
          icon={<CheckCircle2 className="w-4 h-4" />}
        />
      </div>

      {/* Ledger Bucket Filter */}
      <div className="flex flex-wrap items-center gap-2 mb-4">
        {[
          { key: 'all', label: 'All ledger entries' },
          { key: 'advertiser_wallet', label: 'Advertiser media wallet' },
          { key: 'publisher_payable', label: 'Publisher payable' },
          { key: 'platform_fee', label: 'Platform fees' },
          { key: 'saas_agency', label: 'SaaS & agency retainers' },
        ].map((tab) => (
          <button
            key={tab.key}
            onClick={() => setBucketFilter(tab.key as any)}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer ${
              bucketFilter === tab.key
                ? 'bg-[#16834b] text-white border-[#16834b]'
                : 'bg-white text-[#52635a] border-[#e6ece8] hover:bg-[#f5f8f6]'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {filteredTxs.length === 0 ? (
        <EmptyState
          title="No ledger entries match this filter"
          description="Record advertiser funding, agency retainers, or settlement entries."
        />
      ) : (
        <div className="bg-white border border-[#e6ece8] rounded-[11px] overflow-x-auto mb-4">
          <table className="w-full border-collapse min-w-[760px]">
            <thead>
              <tr className="bg-[#f8faf8] text-[#77847c] text-[10px] uppercase tracking-[0.08em]">
                <th className="text-left px-4 py-3 font-extrabold">Reference</th>
                <th className="text-left px-4 py-3 font-extrabold">Party & description</th>
                <th className="text-left px-4 py-3 font-extrabold">Ledger bucket</th>
                <th className="text-left px-4 py-3 font-extrabold">Amount</th>
                <th className="text-left px-4 py-3 font-extrabold">Currency</th>
                <th className="text-left px-4 py-3 font-extrabold">Status</th>
                <th className="text-right px-4 py-3 font-extrabold">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#edf1ee] text-xs">
              {filteredTxs.map((tx) => (
                <tr key={tx.id} className="hover:bg-[#fbfdfb]">
                  <td className="px-4 py-3 font-mono-num text-[11px] font-semibold text-[#15221b]">
                    {tx.reference}
                  </td>
                  <td className="px-4 py-3">
                    <strong className="text-[#15221b] block">{tx.payerOrSubject}</strong>
                    <span className="text-[11px] text-[#718078]">
                      {tx.organizationName} · {tx.channel}
                    </span>
                  </td>
                  <td className="px-4 py-3 capitalize text-[#33453a]">
                    {tx.ledgerBucket.replace('_', ' ')}
                  </td>
                  <td className="px-4 py-3 font-mono-num tabular-nums font-bold text-[#15221b]">
                    {formatMoneyMinor(tx.amountMinor, tx.currency)}
                  </td>
                  <td className="px-4 py-3 font-mono-num text-[#52635a]">{tx.currency}</td>
                  <td className="px-4 py-3">
                    <StatusLabel
                      label={tx.status}
                      tone={
                        tx.status === 'verified' || tx.status === 'matched'
                          ? 'success'
                          : tx.status === 'pending'
                          ? 'warning'
                          : 'danger'
                      }
                    />
                  </td>
                  <td className="px-4 py-3 text-right">
                    {tx.status === 'pending' && canWriteFinance ? (
                      <button
                        onClick={() => handleVerify(tx.id)}
                        className="px-3 py-1 rounded-md bg-[#eaf5ee] border border-[#d4ebdc] text-[#17683c] text-[11px] font-bold hover:bg-[#dcefe3] cursor-pointer"
                      >
                        Verify
                      </button>
                    ) : (
                      <span className="text-[11px] text-[#718078]">Reconciled</span>
                    )}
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
            Reconciliation checks
          </h3>
          <div className="divide-y divide-[#eef2ef] text-xs">
            {[
              'Advertiser funding vs campaign budget ledger',
              'Validated impressions vs billable media spend',
              'Supply partner invoice vs bid & win logs',
              'Publisher revenue share vs verified delivery & IVT deductions',
              'Multi-currency conversion rate & timestamp audit',
            ].map((chk) => (
              <div key={chk} className="py-2 flex justify-between">
                <span className="text-[#52635a]">{chk}</span>
                <strong className="text-[#16834b]">Match required</strong>
              </div>
            ))}
          </div>
        </div>

        <div className="bg-white border border-[#e6ece8] rounded-[13px] p-4">
          <h3 className="text-[14px] font-bold text-[#15221b] mt-0 mb-2">
            Accounting separation policy
          </h3>
          <p className="text-xs text-[#718078] leading-relaxed mb-3">
            DSP SMART never combines advertiser media budgets, third-party supply costs, publisher payable earnings, DSP SMART platform fees, or agency retainers into a single cash figure. Different currencies (NGN, GHS, KES, ZAR, USD) are never summed without an explicit conversion rate and timestamp.
          </p>
          <div className="p-3 rounded-[10px] bg-[#f5f9f6] border border-dashed border-[#cddbd1] text-[11px] text-[#63736a]">
            All monetary values are persisted as immutable integer minor units (`amount_minor`). Payouts require verified payment-provider confirmation and authorized approval.
          </div>
        </div>
      </div>

      <ModalShell
        isOpen={showCreate}
        title="Record financial transaction"
        subtitle="Capture separated SaaS, agency, advertiser wallet, or settlement ledger entries."
        onClose={() => setShowCreate(false)}
      >
        <form onSubmit={handleRecordTx} className="space-y-3">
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
          <div>
            <label className="block text-[11px] font-bold text-[#69776e] mb-1">
              Party / description
            </label>
            <input
              required
              value={payerOrSubject}
              onChange={(e) => setPayerOrSubject(e.target.value)}
              placeholder="e.g. Northstar Realty · Prepaid Media Deposit"
              className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none focus:border-[#16834b]"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-bold text-[#69776e] mb-1">
                Ledger bucket
              </label>
              <select
                value={ledgerBucket}
                onChange={(e) => setLedgerBucket(e.target.value as any)}
                className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none"
              >
                <option value="advertiser_wallet">Advertiser media wallet</option>
                <option value="saas_agency">SaaS & agency revenue</option>
                <option value="publisher_payable">Publisher payable</option>
                <option value="platform_fee">Platform fee</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-bold text-[#69776e] mb-1">
                Transaction type
              </label>
              <select
                value={transactionType}
                onChange={(e) => setTransactionType(e.target.value as any)}
                className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none"
              >
                <option value="advertiser_media_funding">Advertiser funding</option>
                <option value="media_spend_cost">Supply / media cost</option>
                <option value="publisher_earnings">Publisher earnings</option>
                <option value="platform_fee">Platform fee</option>
                <option value="agency_retainer">Agency retainer</option>
                <option value="saas_subscription">SaaS subscription</option>
                <option value="payment">Payment</option>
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
            <div>
              <label className="block text-[11px] font-bold text-[#69776e] mb-1">
                Amount ({currency})
              </label>
              <input
                type="number"
                required
                min={1}
                value={amountNaira}
                onChange={(e) => setAmountNaira(e.target.value)}
                className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none focus:border-[#16834b]"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-[#69776e] mb-1">Channel</label>
              <select
                value={channel}
                onChange={(e) => setChannel(e.target.value)}
                className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none"
              >
                <option value="Bank Transfer">Bank Transfer</option>
                <option value="Paystack">Paystack</option>
                <option value="SSP Settlement">SSP Settlement</option>
                <option value="Stripe">Stripe</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-bold text-[#69776e] mb-1">
                Transaction reference
              </label>
              <input
                required
                value={reference}
                onChange={(e) => setReference(e.target.value)}
                placeholder="e.g. ADV-00042"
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
              {saving ? 'Recording...' : 'Record ledger entry'}
            </button>
          </div>
        </form>
      </ModalShell>
    </div>
  );
};
