import React, { useEffect, useState } from 'react';
import {
  CreditCard,
  Layers,
  CheckCircle2,
  Clock,
  ShieldCheck,
  Sparkles,
  ArrowUpRight,
  AlertTriangle,
  Lock,
} from 'lucide-react';
import { useApp } from '../../contexts/AppContext';
import { apiRequest, formatMoneyMinor } from '../../services/apiClient';
import { PageHeader, StatCard, StatusLabel } from '../../components/ui/DataPrimitives';
import type { AiCreditPack, AiCreditWallet, SubscriptionPlan } from '../../types/dspSmart';
import { AiOptionalUsageNotice } from '../../components/ai/AiOptionalUsageNotice';

export const BillingModule: React.FC = () => {
  const {
    organizations,
    activeOrganization,
    activeOrgId,
    plans,
    workspace,
    user,
    currentSection,
    refreshWorkspace,
    showToast,
  } = useApp();

  const [billingCycle, setBillingCycle] = useState<'monthly' | 'annual'>('monthly');
  const [upgradingKey, setUpgradingKey] = useState<string | null>(null);
  const [activatingTrial, setActivatingTrial] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState('Corporate Card / Paystack Checkout');
  const [additionalWorkspaceName, setAdditionalWorkspaceName] = useState('');
  const [creatingAdditionalWorkspace, setCreatingAdditionalWorkspace] = useState(false);
  const [automaticRenewalConsent, setAutomaticRenewalConsent] = useState(false);
  const [additionalSubscriptions, setAdditionalSubscriptions] = useState<Array<any>>([]);
  const [loadingAdditionalSubscriptions, setLoadingAdditionalSubscriptions] = useState(false);
  const [cancellingSubscriptionId, setCancellingSubscriptionId] = useState<string | null>(null);
  const [aiCreditPacks, setAiCreditPacks] = useState<AiCreditPack[]>([]);
  const [aiCreditWallet, setAiCreditWallet] = useState<AiCreditWallet | null>(null);
  const [loadingAiCredits, setLoadingAiCredits] = useState(false);
  const [buyingAiCreditPack, setBuyingAiCreditPack] = useState<string | null>(null);
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('workspace_payment') !== 'paystack') return;
    const reference = params.get('reference') || params.get('trxref');
    let active = true;
    (async () => {
      try {
        if (!reference) throw new Error('Paystack returned without a workspace payment reference.');
        const verification = await apiRequest<{ autoRenewalEnabled?: boolean; renewalMessage?: string }>('/api/billing/additional-workspaces/verify', {
          method: 'POST', body: JSON.stringify({ reference }),
        });
        if (!active) return;
        await refreshWorkspace();
        showToast(verification.autoRenewalEnabled ? 'Payment verified. Monthly automatic renewal is enabled.' : (verification.renewalMessage || 'Payment verified. Workspace access is active; renewal will require manual payment.'));
      } catch (err: any) {
        if (active) showToast(err?.message || 'Workspace payment is not yet verified. Your workspace remains pending until confirmation.');
      } finally {
        if (active) {
          params.delete('workspace_payment'); params.delete('reference'); params.delete('trxref');
          const query = params.toString();
          window.history.replaceState({}, '', window.location.pathname + (query ? `?${query}` : '') + window.location.hash);
        }
      }
    })();
    return () => { active = false; };
  }, [refreshWorkspace, showToast]);
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('payment') !== 'paystack') return;
    const reference = params.get('reference') || params.get('trxref');
    if (!reference) {
      showToast('Paystack returned without a payment reference. Contact support before retrying payment.');
      return;
    }
    let active = true;
    (async () => {
      try {
        const verification = await apiRequest<{ finalized?: { purchaseType?: string } }>('/api/billing/paystack/verify', {
          method: 'POST',
          body: JSON.stringify({ reference }),
        });
        if (!active) return;
        await refreshWorkspace();
        showToast(verification.finalized?.purchaseType === 'ai_credit_topup'
          ? 'AI credits added to this workspace. Your additional balance is ready to use.'
          : 'Payment verified. Your workspace subscription is now active.');
      } catch (err: any) {
        if (active) showToast(err?.message || 'We could not verify the Paystack payment yet. Your payment will be checked again by the secure webhook.');
      } finally {
        if (active) {
          params.delete('payment');
          params.delete('reference');
          params.delete('trxref');
          const query = params.toString();
          window.history.replaceState({}, '', window.location.pathname + (query ? `?${query}` : '') + window.location.hash);
        }
      }
    })();
    return () => { active = false; };
  }, [refreshWorkspace, showToast]);


  const bs = workspace?.billingSummary;
  const targetOrgId =
    activeOrgId === 'all'
      ? organizations.find((o) => o.organizationType === 'client')?.id || organizations[0]?.id || 'org-dsp'
      : activeOrgId;

  useEffect(() => {
    if (!targetOrgId || targetOrgId === 'all' || targetOrgId === 'org-dsp') {
      setAiCreditPacks([]);
      setAiCreditWallet(null);
      return;
    }
    let live = true;
    setLoadingAiCredits(true);
    apiRequest<{ packs: AiCreditPack[]; wallet: AiCreditWallet }>('/api/billing/ai-credits', {
      headers: { 'X-Organization-Id': targetOrgId },
    })
      .then((result) => {
        if (!live) return;
        setAiCreditPacks(result.packs || []);
        setAiCreditWallet(result.wallet || {
          aiRequestsRemaining: 0, aiTokensRemaining: 0,
          totalAiRequestsPurchased: 0, totalAiTokensPurchased: 0,
        });
      })
      .catch((err: any) => {
        if (live) showToast(err?.message || 'Unable to load AI credit balance.');
      })
      .finally(() => { if (live) setLoadingAiCredits(false); });
    return () => { live = false; };
  }, [targetOrgId, currentSection]);

  useEffect(() => {
    if (!targetOrgId || targetOrgId === 'all') { setAdditionalSubscriptions([]); return; }
    let live = true;
    setLoadingAdditionalSubscriptions(true);
    apiRequest<{ subscriptions: any[] }>('/api/billing/additional-workspaces', { headers: { 'X-Organization-Id': targetOrgId } })
      .then((result) => { if (live) setAdditionalSubscriptions(result.subscriptions || []); })
      .catch((err: any) => { if (live) showToast(err?.message || 'Unable to load additional workspace subscriptions.'); })
      .finally(() => { if (live) setLoadingAdditionalSubscriptions(false); });
    return () => { live = false; };
  }, [targetOrgId, currentSection]);

  const handleCancelWorkspaceRenewal = async (subscriptionId: string) => {
    if (!window.confirm('Cancel automatic renewal for this workspace? It will remain accessible until the current paid period ends.')) return;
    setCancellingSubscriptionId(subscriptionId);
    try {
      const result = await apiRequest<{ message: string }>('/api/billing/additional-workspaces/' + subscriptionId + '/cancel-renewal', {
        method: 'POST', headers: { 'X-Organization-Id': targetOrgId }, body: JSON.stringify({ organizationId: targetOrgId }),
      });
      const refreshed = await apiRequest<{ subscriptions: any[] }>('/api/billing/additional-workspaces', { headers: { 'X-Organization-Id': targetOrgId } });
      setAdditionalSubscriptions(refreshed.subscriptions || []);
      showToast(result.message || 'Automatic renewal cancelled.');
    } catch (err: any) { showToast(err?.message || 'Unable to cancel automatic renewal.'); }
    finally { setCancellingSubscriptionId(null); }
  };

  const clientOrgs = organizations.filter((o) => o.organizationType === 'client');
  const saasOrgs = clientOrgs.filter((o) => o.commercialModel === 'self_service');
  const agencyOrgs = clientOrgs.filter((o) => o.commercialModel === 'agency_managed');
  const hybridOrgs = clientOrgs.filter((o) => o.commercialModel === 'hybrid');
  const totalMonthlyMinor = clientOrgs.reduce((s, o) => s + o.monthlyValueMinor, 0);

  const handleUpgrade = async (plan: SubscriptionPlan) => {
    setUpgradingKey(plan.planKey);
    try {
      const checkout = await apiRequest<{ authorizationUrl: string; reference: string }>('/api/billing/paystack/initialize', {
        method: 'POST',
        headers: { 'X-Organization-Id': targetOrgId },
        body: JSON.stringify({
          organizationId: targetOrgId,
          planKey: plan.planKey,
          billingCycle,
        }),
      });
      if (!checkout.authorizationUrl || !checkout.authorizationUrl.startsWith('https://')) {
        throw new Error('Paystack did not return a valid checkout URL.');
      }
      showToast('Redirecting to secure Paystack checkout…');
      window.location.assign(checkout.authorizationUrl);
    } catch (err: any) {
      showToast(err?.message || 'Unable to process plan upgrade.');
    } finally {
      setUpgradingKey(null);
    }
  };

  const handleAddWorkspace = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!additionalWorkspaceName.trim()) return;
    setCreatingAdditionalWorkspace(true);
    try {
      const checkout = await apiRequest<{ authorizationUrl: string; reference: string }>('/api/billing/additional-workspaces/initialize', {
        method: 'POST',
        headers: { 'X-Organization-Id': targetOrgId },
        body: JSON.stringify({ organizationId: targetOrgId, workspaceName: additionalWorkspaceName.trim(), autoRenewConsent: automaticRenewalConsent }),
      });
      if (!checkout.authorizationUrl?.startsWith('https://')) throw new Error('Paystack did not return a valid checkout URL.');
      showToast('Opening secure Paystack checkout for your additional workspace…');
      window.location.assign(checkout.authorizationUrl);
    } catch (err: any) {
      showToast(err?.message || 'Unable to start additional workspace checkout.');
      setCreatingAdditionalWorkspace(false);
    }
  };

  const handleBuyAiCredits = async (pack: AiCreditPack) => {
    if (!targetOrgId || targetOrgId === 'all') return;
    setBuyingAiCreditPack(pack.id);
    try {
      const checkout = await apiRequest<{ authorizationUrl: string }>('/api/billing/ai-credits/initialize', {
        method: 'POST',
        headers: { 'X-Organization-Id': targetOrgId },
        body: JSON.stringify({ organizationId: targetOrgId, packId: pack.id }),
      });
      if (!checkout.authorizationUrl?.startsWith('https://')) {
        throw new Error('Paystack did not return a valid AI credit checkout URL.');
      }
      showToast('Opening secure Paystack checkout for additional AI credits…');
      window.location.assign(checkout.authorizationUrl);
    } catch (err: any) {
      showToast(err?.message || 'Unable to start AI credit checkout.');
      setBuyingAiCreditPack(null);
    }
  };

  const handleActivateTrial = async () => {
    setActivatingTrial(true);
    try {
      await apiRequest('/api/billing/trial/activate', {
        method: 'POST',
        headers: { 'X-Organization-Id': targetOrgId },
        body: JSON.stringify({ organizationId: targetOrgId }),
      });
      await refreshWorkspace();
      showToast('Configurable free trial activated for this workspace.');
    } catch (err: any) {
      showToast(err?.message || 'Unable to activate trial.');
    } finally {
      setActivatingTrial(false);
    }
  };

  const isUpgradeFocus = currentSection === 'upgrade';
  const publicPlans = plans.filter((p) => p.isActive && p.isPublic);

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow={isUpgradeFocus ? 'Product-Led Upgrade & Entitlements' : 'Plans, Trials & Billing'}
        title={isUpgradeFocus ? 'Upgrade workspace plan' : 'Plans & billing'}
        subtitle={
          bs
            ? `Manage ${bs.organizationName} subscription lifecycle, usage quotas, plan comparisons, and canonical SaaS invoices.`
            : 'Track SaaS subscription plans, configurable free trials, and commercial entitlements.'
        }
        actions={
          <div className="inline-flex rounded-lg border border-[#e6ece8] bg-white p-0.5 text-xs">
            <button
              onClick={() => setBillingCycle('monthly')}
              className={`px-3 py-1.5 rounded-md font-semibold cursor-pointer ${
                billingCycle === 'monthly' ? 'bg-[#16834b] text-white' : 'text-[#52635a]'
              }`}
            >
              Monthly
            </button>
            <button
              onClick={() => setBillingCycle('annual')}
              className={`px-3 py-1.5 rounded-md font-semibold cursor-pointer ${
                billingCycle === 'annual' ? 'bg-[#16834b] text-white' : 'text-[#52635a]'
              }`}
            >
              Annual
            </button>
          </div>
        }
      />

      <AiOptionalUsageNotice compact />

      {/* Current Subscription & Trial Lifecycle Overview */}
      {bs && (
        <div className="bg-white border border-[#e6ece8] rounded-[13px] p-5 shadow-[0_10px_35px_rgba(23,49,34,0.04)]">
          <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-[#edf1ee]">
            <div>
              <div className="flex flex-wrap items-center gap-2 mb-1">
                <strong className="text-[16px] text-[#15221b]">
                  {bs.organizationName} · {bs.plan?.name || 'No active plan'}
                </strong>
                <StatusLabel
                  label={bs.lifecycleState.replace(/_/g, ' ').toUpperCase()}
                  tone={
                    bs.lifecycleState === 'active' || bs.lifecycleState === 'active_trial'
                      ? 'success'
                      : bs.isReadOnly
                      ? 'danger'
                      : 'warning'
                  }
                />
              </div>
              <p className="text-xs text-[#69776e] m-0">
                {bs.subscription?.trialStartsAt && (
                  <span className="tabular-nums">
                    Trial started {bs.subscription.trialStartsAt.slice(0, 10)} · Ends{' '}
                    {bs.subscription.trialEndsAt?.slice(0, 10) || '—'} ·{' '}
                  </span>
                )}
                {bs.daysRemaining !== null
                  ? `${bs.daysRemaining} day${bs.daysRemaining === 1 ? '' : 's'} remaining`
                  : bs.subscription?.currentPeriodEnd
                  ? `Current period ends ${bs.subscription.currentPeriodEnd.slice(0, 10)}`
                  : 'No active subscription cycle'}
              </p>
            </div>

            {bs.trialEligible && !bs.subscription && (
              <button
                onClick={handleActivateTrial}
                disabled={activatingTrial}
                className="px-4 py-2 rounded-lg bg-[#16834b] hover:bg-[#116d3e] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5" />
                {activatingTrial ? 'Activating trial...' : 'Activate Free Trial'}
              </button>
            )}
          </div>

          {bs.isReadOnly && (
            <div className="mt-4 p-3.5 rounded-[10px] bg-[#fff4f4] border border-[#f2c6c6] text-xs text-[#7a2828] flex items-start gap-2.5">
              <Lock className="w-4 h-4 text-[#b34848] shrink-0 mt-0.5" />
              <div>
                <strong className="block">Read-Only Mode Active — All Customer Data Preserved</strong>
                <span>
                  Your leads, CRM pipeline, campaign history, and uploaded files remain intact. Select any plan below to immediately restore write access.
                </span>
              </div>
            </div>
          )}

          {/* Live Usage Meters */}
          <div className="mt-4">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-xs font-extrabold uppercase tracking-[0.07em] text-[#52635a] m-0">
                Workspace usage & quota warnings (50% · 80% · 100%)
              </h3>
              <span className="text-[11px] text-[#718078]">Live tracked consumption</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {bs.meters.map((m) => (
                <div
                  key={m.metric}
                  className="p-3 rounded-[10px] border border-[#e6ece8] bg-[#fbfdfb]"
                >
                  <div className="flex items-center justify-between gap-2 mb-1.5 text-xs">
                    <span className="font-semibold text-[#15221b]">{m.label}</span>
                    {m.warningTier >= 50 && (
                      <StatusLabel
                        label={`${m.warningTier}%`}
                        tone={m.warningTier >= 100 ? 'danger' : 'warning'}
                      />
                    )}
                  </div>
                  <div className="text-sm font-extrabold font-mono-num tabular-nums text-[#15221b] mb-2">
                    {m.used.toLocaleString()}{' '}
                    <span className="text-[11px] font-normal text-[#718078]">
                      / {m.limit.toLocaleString()} {m.unit || ''}
                    </span>
                  </div>
                  <div className="h-1.5 bg-[#e6ece8] rounded-full overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all ${
                        m.warningTier >= 100
                          ? 'bg-[#b34848]'
                          : m.warningTier >= 80
                          ? 'bg-[#d07e12]'
                          : m.warningTier >= 50
                          ? 'bg-[#caa018]'
                          : 'bg-[#16834b]'
                      }`}
                      style={{ width: `${Math.min(100, m.percent)}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Prepaid AI Credits */}
      <section className="rounded-2xl border border-[#dcebe1] bg-white p-5 shadow-[0_8px_28px_rgba(21,42,29,0.045)] space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="text-[11px] font-bold uppercase tracking-[0.12em] text-[#16834b]">Optional AI capacity</div>
            <h2 className="mt-1 text-lg font-extrabold text-[#15221b]">Need more AI right now?</h2>
            <p className="mt-1 max-w-2xl text-sm leading-6 text-[#69776e]">
              Buy additional prepaid AI credits for this workspace without changing its subscription package. Purchased credits remain available until used.
            </p>
          </div>
          <StatusLabel label="Pay-as-needed top-up" tone="success" />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="rounded-xl border border-[#e6ece8] bg-[#f8fbf9] p-4">
            <div className="text-xs font-semibold text-[#718078]">Extra AI requests remaining</div>
            <div className="mt-1 text-2xl font-extrabold font-mono-num text-[#15221b]">{(aiCreditWallet?.aiRequestsRemaining ?? bs?.aiCreditWallet?.aiRequestsRemaining ?? 0).toLocaleString()}</div>
          </div>
          <div className="rounded-xl border border-[#e6ece8] bg-[#f8fbf9] p-4">
            <div className="text-xs font-semibold text-[#718078]">Extra AI tokens remaining</div>
            <div className="mt-1 text-2xl font-extrabold font-mono-num text-[#15221b]">{(aiCreditWallet?.aiTokensRemaining ?? bs?.aiCreditWallet?.aiTokensRemaining ?? 0).toLocaleString()}</div>
          </div>
        </div>
        {loadingAiCredits ? (
          <div className="rounded-xl border border-dashed border-[#dfe8e2] p-5 text-sm text-[#718078]">Loading available AI credit packs…</div>
        ) : aiCreditPacks.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[#dfe8e2] p-5 text-sm text-[#718078]">AI credit packs are not available for this workspace right now.</div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
            {aiCreditPacks.map((pack) => (
              <article key={pack.id} className="rounded-xl border border-[#e6ece8] bg-white p-4 flex flex-col justify-between gap-3 transition-all duration-200 hover:-translate-y-0.5 hover:border-[#b7d8c3] hover:shadow-[0_12px_28px_rgba(23,49,34,0.08)]">
                <div>
                  <div className="text-sm font-bold text-[#15221b]">{pack.name}</div>
                  <p className="mt-1 min-h-[38px] text-xs leading-5 text-[#718078]">{pack.description}</p>
                  <div className="mt-3 text-xl font-extrabold font-mono-num text-[#16834b]">{formatMoneyMinor(pack.priceMinor, pack.currency)}</div>
                  <div className="mt-3 space-y-1 text-xs text-[#52635a]">
                    <div className="flex justify-between gap-2"><span>Additional requests</span><strong className="font-mono-num">{pack.aiRequests.toLocaleString()}</strong></div>
                    <div className="flex justify-between gap-2"><span>Additional tokens</span><strong className="font-mono-num">{pack.aiTokens.toLocaleString()}</strong></div>
                  </div>
                </div>
                <button type="button" onClick={() => void handleBuyAiCredits(pack)}
                  disabled={buyingAiCreditPack !== null || !bs?.plan || bs.isReadOnly}
                  className="w-full rounded-lg bg-[#16834b] px-3 py-2.5 text-xs font-bold text-white transition-colors hover:bg-[#116d3e] disabled:cursor-not-allowed disabled:opacity-50">
                  {buyingAiCreditPack === pack.id ? 'Opening checkout…' : 'Buy extra AI credits'}
                </button>
              </article>
            ))}
          </div>
        )}
        <p className="m-0 text-[11px] leading-5 text-[#829087]">
          AI credits supplement the package allowance; they are not unlimited OpenAI tokens. Paddy AI remains optional, and manual work does not consume AI credits. Purchases are added only after Paystack verifies payment.
        </p>
      </section>

      {/* Additional independently billed workspaces */}
      <section className="rounded-[13px] border border-[#e6ece8] bg-white p-5 shadow-[0_10px_35px_rgba(23,49,34,0.04)]">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.08em] text-[#16834b]"><Layers className="h-4 w-4"/> Workspace add-ons</div>
            <h3 className="mt-1 mb-1 text-[16px] font-bold text-[#15221b]">Add another business workspace</h3>
            <p className="m-0 max-w-2xl text-xs leading-5 text-[#718078]">Each additional workspace is managed independently and billed separately from your main DSP CRM subscription. Volume discounts, when configured, apply only to additional workspaces.</p>
          </div>
          <span className="rounded-full bg-[#fff5df] px-3 py-1.5 text-[11px] font-bold text-[#8a5a10]">Monthly add-on · automatic renewal available</span>
        </div>
        <form onSubmit={handleAddWorkspace} className="mt-4 flex flex-col gap-3">
          <label className="block flex-1 text-xs font-semibold text-[#52635a]">
            New workspace name
            <span className="ml-1 inline-flex align-middle text-[#8a9890]" title="This creates a separate workspace under your account. It stays inaccessible until Paystack confirms payment."><span aria-hidden="true">?</span></span>
            <input required minLength={2} maxLength={80} value={additionalWorkspaceName} onChange={e=>setAdditionalWorkspaceName(e.target.value)}
              placeholder="e.g. Vision Planet Eye Clinic" className="mt-1.5 w-full rounded-lg border border-[#dfe7e1] bg-white px-3 py-2.5 text-sm text-[#18251e] outline-none focus:border-[#16834b] focus:ring-2 focus:ring-[#16834b]/10"/>
          </label>
          <label className="flex items-start gap-2 text-xs leading-5 text-[#52635a]">
            <input type="checkbox" required checked={automaticRenewalConsent} onChange={e => setAutomaticRenewalConsent(e.target.checked)} className="mt-0.5 accent-[#16834b]"/>
            <span>I authorize DSP Academy to charge my saved reusable Paystack card authorization monthly for this additional workspace until I request cancellation. I understand the renewal amount follows the disclosed workspace price and applicable configured discount.</span>
          </label>
          <div className="flex justify-end">
          <button type="submit" disabled={creatingAdditionalWorkspace || !additionalWorkspaceName.trim() || !automaticRenewalConsent}
            className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#16834b] px-5 py-2.5 text-sm font-bold text-white hover:bg-[#116d3e] disabled:cursor-not-allowed disabled:opacity-60">
            <Layers className="h-4 w-4"/>{creatingAdditionalWorkspace ? 'Preparing checkout…' : 'Add workspace'}
          </button>
          </div>
        </form>
        <p className="mt-3 mb-0 text-[11px] leading-5 text-[#7b8980]">Payment is processed by DSP Academy through Paystack. The workspace remains unavailable until payment is independently verified. Automatic renewal is enabled only when Paystack confirms a reusable card authorization. Client payments and client invoices are not collected through this feature.</p>
      </section>

      <section className="rounded-[13px] border border-[#e6ece8] bg-white p-5 shadow-[0_10px_35px_rgba(23,49,34,0.04)]">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.08em] text-[#16834b]"><CreditCard className="h-4 w-4"/> Subscription management</div>
            <h3 className="mt-1 mb-1 text-[16px] font-bold text-[#15221b]">Your additional workspaces</h3>
            <p className="m-0 max-w-2xl text-xs leading-5 text-[#718078]">Review renewal dates, billing status and saved card details. Cancelling renewal does not remove access before the paid period ends.</p>
          </div>
          <span className="inline-flex items-center gap-1 text-[11px] text-[#718078]" title="Only the primary account owner can manage workspace subscriptions."><ShieldCheck className="h-3.5 w-3.5"/> Owner-managed</span>
        </div>
        {loadingAdditionalSubscriptions ? <p className="mt-4 text-sm text-[#718078]">Loading subscriptions…</p> : additionalSubscriptions.length === 0 ? <div className="mt-4 rounded-lg border border-dashed border-[#dfe7e1] p-5 text-center text-xs text-[#718078]">No additional workspace subscriptions yet.</div> : <div className="mt-4 space-y-3">
          {additionalSubscriptions.map((item) => {
            const active = item.status === 'active' && item.auto_renew;
            const cancelled = item.status === 'cancel_at_period_end' || item.status === 'cancelled';
            const statusTone = active ? 'bg-[#eaf5ee] text-[#176b3e]' : cancelled ? 'bg-[#f1f3f2] text-[#65736a]' : 'bg-[#fff5df] text-[#8a5a10]';
            return <div key={item.id} className="rounded-xl border border-[#e6ece8] p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div><div className="font-bold text-sm text-[#15221b]">{item.workspaceName}</div><div className="mt-1 text-[11px] text-[#718078]">Monthly workspace add-on · {item.currency} {(Number(item.net_unit_price_minor || 0) / 100).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</div></div>
                <span className={'rounded-full px-2.5 py-1 text-[10px] font-bold ' + statusTone}>{String(item.status || 'unknown').replace(/_/g, ' ')}</span>
              </div>
              <div className="mt-3 grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="rounded-lg bg-[#f8faf8] p-3"><div className="text-[10px] uppercase tracking-wide text-[#87948c]">Paid through</div><div className="mt-1 text-xs font-semibold text-[#25382c]">{item.current_period_end ? new Date(item.current_period_end).toLocaleDateString() : 'Not active'}</div></div>
                <div className="rounded-lg bg-[#f8faf8] p-3"><div className="text-[10px] uppercase tracking-wide text-[#87948c]">Next renewal</div><div className="mt-1 text-xs font-semibold text-[#25382c]">{item.auto_renew && item.next_billing_at ? new Date(item.next_billing_at).toLocaleDateString() : 'No automatic renewal'}</div></div>
                <div className="rounded-lg bg-[#f8faf8] p-3"><div className="text-[10px] uppercase tracking-wide text-[#87948c]">Saved card</div><div className="mt-1 text-xs font-semibold text-[#25382c]">{item.paymentMethod?.status === 'active' && item.paymentMethod?.card_last4 ? (item.paymentMethod.card_brand || 'Card') + ' •••• ' + item.paymentMethod.card_last4 : 'No active reusable card'}</div></div>
              </div>
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                <p className="m-0 text-[11px] text-[#718078]">{cancelled ? 'Automatic renewal is cancelled. Access remains until the paid-through date.' : item.auto_renew ? 'Automatic monthly renewal is enabled.' : 'Automatic renewal is not enabled for this workspace.'}</p>
                {active && <button type="button" disabled={cancellingSubscriptionId === item.id} onClick={() => handleCancelWorkspaceRenewal(item.id)} className="rounded-lg border border-[#e8caca] px-3 py-2 text-xs font-bold text-[#a43d3d] hover:bg-[#fff7f7] disabled:opacity-60">{cancellingSubscriptionId === item.id ? 'Cancelling…' : 'Cancel renewal'}</button>}
              </div>
            </div>;
          })}
        </div>}
        <p className="mt-3 mb-0 text-[11px] leading-5 text-[#7b8980]">Card replacement is not offered in this screen yet. A replacement flow must securely collect and verify a new reusable Paystack authorization without charging you twice. Contact support if your saved card needs to be replaced.</p>
      </section>

      {/* Configurable Plan Comparison & Upgrade Cards */}
      <div className="bg-white border border-[#e6ece8] rounded-[13px] p-5 shadow-[0_10px_35px_rgba(23,49,34,0.04)]">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div>
            <h3 className="text-[15px] font-bold text-[#15221b] m-0">
              Compare subscription tiers & upgrade
            </h3>
            <p className="text-xs text-[#718078] m-0 mt-0.5">
              Every subscription includes access to the full DSP SMART toolkit. Your plan determines capacity, usage allowances and team scale.
            </p>
          </div>
          <select
            value={paymentMethod}
            onChange={(e) => setPaymentMethod(e.target.value)}
            className="border border-[#e6ece8] rounded-lg px-3 py-1.5 text-xs bg-white"
          >
            <option value="Corporate Card / Paystack Checkout">Corporate Card / Paystack</option>
            <option value="Bank Transfer Reconciliation">Bank Transfer Reconciliation</option>
            <option value="Direct Agency Retainer Billing">Agency Retainer Billing</option>
          </select>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4 mb-5">
          {publicPlans.map((pl) => {
            const isCurrent = bs?.plan?.planKey === pl.planKey && bs?.lifecycleState === 'active';
            const displayPriceMinor =
              billingCycle === 'annual' ? pl.annualPriceMinor : pl.monthlyPriceMinor;
            return (
              <div
                key={pl.id}
                className={`rounded-[12px] border p-4 flex flex-col justify-between ${
                  isCurrent
                    ? 'border-[#16834b] bg-[#f4fbf6]'
                    : 'border-[#e6ece8] bg-white'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <strong className="text-[14px] text-[#15221b]">{pl.name}</strong>
                    {isCurrent ? (
                      <StatusLabel label="Active plan" tone="success" />
                    ) : pl.isTrialDefaultEligible ? (
                      <StatusLabel label={`${pl.trialDaysDefault}d trial`} tone="neutral" />
                    ) : null}
                  </div>
                  <div className="text-xl font-extrabold font-mono-num tabular-nums text-[#16834b] my-2">
                    {displayPriceMinor === 0
                      ? 'Custom'
                      : formatMoneyMinor(displayPriceMinor, pl.currency)}
                    {displayPriceMinor > 0 && (
                      <span className="text-xs font-normal text-[#718078]">
                        {' '}
                        / {billingCycle === 'annual' ? 'yr' : 'mo'}
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-[#69776e] mb-3 min-h-[32px]">{pl.summary}</p>
                  <ul className="space-y-1.5 text-[11px] text-[#33453a] mb-4 list-none p-0 m-0">
                    <li className="flex items-center gap-1.5">
                      <CheckCircle2 className="w-3.5 h-3.5 text-[#16834b] shrink-0" />
                      <span className="tabular-nums">{pl.limits.users} team seats</span>
                    </li>
                    <li className="flex items-center gap-1.5">
                      <CheckCircle2 className="w-3.5 h-3.5 text-[#16834b] shrink-0" />
                      <span className="tabular-nums">
                        {pl.limits.aiRequests.toLocaleString()} AI requests / mo
                      </span>
                    </li>
                    <li className="flex items-center gap-1.5">
                      <CheckCircle2 className="w-3.5 h-3.5 text-[#16834b] shrink-0" />
                      <span className="tabular-nums">
                        {pl.limits.contacts.toLocaleString()} CRM contacts
                      </span>
                    </li>
                    <li className="flex items-center gap-1.5">
                      <CheckCircle2 className="w-3.5 h-3.5 text-[#16834b] shrink-0" />
                      <span className="tabular-nums">
                        {pl.limits.workflows} workflows · {pl.limits.campaigns} campaigns
                      </span>
                    </li>
                    <li className="flex items-center gap-1.5">
                      <CheckCircle2 className="w-3.5 h-3.5 text-[#16834b] shrink-0" />
                      <span className="tabular-nums">{pl.limits.socialAccounts} social accounts · {pl.limits.adAccounts} ad accounts</span>
                    </li>
                    <li className="flex items-center gap-1.5">
                      <CheckCircle2 className="w-3.5 h-3.5 text-[#16834b] shrink-0" />
                      <span className="tabular-nums">{pl.limits.goals} business goals</span>
                    </li>
                  </ul>
                </div>

                <button
                  disabled={isCurrent || upgradingKey === pl.planKey}
                  onClick={() => handleUpgrade(pl)}
                  className={`w-full py-2 rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer ${
                    isCurrent
                      ? 'bg-[#e6ece8] text-[#69776e] cursor-default'
                      : 'bg-[#16834b] hover:bg-[#116d3e] text-white'
                  }`}
                >
                  {isCurrent
                    ? 'Current plan'
                    : upgradingKey === pl.planKey
                    ? 'Activating...'
                    : bs?.isReadOnly
                    ? 'Restore & upgrade'
                    : 'Select plan'}
                  {!isCurrent && <ArrowUpRight className="w-3.5 h-3.5" />}
                </button>
              </div>
            );
          })}
        </div>

        {/* Comparison Matrix */}
        <div className="overflow-x-auto border border-[#edf1ee] rounded-[10px]">
          <table className="w-full border-collapse min-w-[680px] text-xs">
            <thead>
              <tr className="bg-[#f8faf8] text-[#77847c] text-[10px] uppercase tracking-[0.08em]">
                <th className="text-left px-4 py-2.5 font-extrabold">Capability / Limit</th>
                {publicPlans.map((p) => (
                  <th key={p.id} className="text-left px-4 py-2.5 font-extrabold">
                    {p.name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#edf1ee]">
              {[
                { label: 'Team seats', get: (p: SubscriptionPlan) => p.limits.users.toLocaleString() },
                { label: 'AI requests / mo', get: (p: SubscriptionPlan) => p.limits.aiRequests.toLocaleString() },
                { label: 'CRM contacts', get: (p: SubscriptionPlan) => p.limits.contacts.toLocaleString() },
                { label: 'Automation workflows', get: (p: SubscriptionPlan) => p.limits.workflows.toLocaleString() },
                { label: 'Active campaigns', get: (p: SubscriptionPlan) => p.limits.campaigns.toLocaleString() },
                { label: 'Connected social accounts', get: (p: SubscriptionPlan) => p.limits.socialAccounts.toLocaleString() },
                { label: 'Connected ad accounts', get: (p: SubscriptionPlan) => p.limits.adAccounts.toLocaleString() },
                { label: 'Business goals', get: (p: SubscriptionPlan) => p.limits.goals.toLocaleString() },
                { label: 'Storage quota', get: (p: SubscriptionPlan) => `${p.limits.storageMb.toLocaleString()} MB` },
              ].map((row) => (
                <tr key={row.label}>
                  <td className="px-4 py-2.5 font-semibold text-[#15221b]">{row.label}</td>
                  {publicPlans.map((p) => (
                    <td key={p.id} className="px-4 py-2.5 font-mono-num tabular-nums text-[#52635a]">
                      {row.get(p)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Live Ad Spend Separation Notice */}
      {bs?.liveAdSpendNotice && (
        <div className="p-3.5 rounded-[11px] bg-[#f4f8f5] border border-[#dce7df] text-xs text-[#2f493b] flex items-start gap-2.5">
          <AlertTriangle className="w-4 h-4 text-[#16834b] shrink-0 mt-0.5" />
          <span>{bs.liveAdSpendNotice}</span>
        </div>
      )}

      {/* Workspace Invoices & Recent Subscription Events */}
      {bs && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="bg-white border border-[#e6ece8] rounded-[13px] p-4">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-[14px] font-bold text-[#15221b] m-0">Workspace SaaS invoices</h3>
              <StatusLabel label={`${bs.invoices.length} records`} tone="neutral" />
            </div>
            {bs.invoices.length === 0 ? (
              <p className="text-xs text-[#718078] py-3">
                No invoices issued yet during free trial period.
              </p>
            ) : (
              <div className="divide-y divide-[#eff3f0] text-xs">
                {bs.invoices.map((inv) => (
                  <div key={inv.id} className="py-2.5 flex items-center justify-between gap-3">
                    <div>
                      <strong className="font-mono-num text-[#15221b] block">
                        {inv.invoiceNumber}
                      </strong>
                      <span className="text-[11px] text-[#718078]">
                        {inv.description} · {inv.issuedAt.slice(0, 10)}
                      </span>
                    </div>
                    <div className="text-right">
                      <strong className="font-mono-num tabular-nums block text-[#15221b]">
                        {formatMoneyMinor(inv.totalMinor, inv.currency)}
                      </strong>
                      <StatusLabel
                        label={inv.status.toUpperCase()}
                        tone={inv.status === 'paid' ? 'success' : 'warning'}
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="bg-white border border-[#e6ece8] rounded-[13px] p-4">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-[14px] font-bold text-[#15221b] m-0">
                Subscription lifecycle audit
              </h3>
              <ShieldCheck className="w-4 h-4 text-[#16834b]" />
            </div>
            <div className="divide-y divide-[#eff3f0] text-xs">
              {bs.recentEvents.length === 0 ? (
                <p className="text-xs text-[#718078] py-3">No subscription lifecycle events yet.</p>
              ) : (
                bs.recentEvents.slice(0, 6).map((ev) => (
                  <div key={ev.id} className="py-2.5 flex items-start justify-between gap-3">
                    <div>
                      <strong className="text-[#15221b] capitalize block">
                        {ev.eventType.replace(/_/g, ' ')}
                      </strong>
                      <span className="text-[11px] text-[#718078]">{ev.details}</span>
                    </div>
                    <span className="text-[10px] text-[#839188] tabular-nums shrink-0">
                      {ev.createdAt.slice(0, 10)}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Agency Multi-Workspace Commercial Summary (for Super Admin / Multi-Org users) */}
      {(user?.isPlatformSuperAdmin || organizations.length > 1) && (
        <div className="space-y-4 pt-2">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <StatCard
              label="Client commercial value"
              value={formatMoneyMinor(totalMonthlyMinor)}
              detail="Across authorized client accounts"
              icon={<CreditCard className="w-4 h-4" />}
            />
            <StatCard
              label="Agency managed accounts"
              value={agencyOrgs.length}
              detail="DSP Academy delivery"
              icon={<Clock className="w-4 h-4" />}
            />
            <StatCard
              label="Hybrid & self-service"
              value={hybridOrgs.length + saasOrgs.length}
              detail={`${hybridOrgs.length} hybrid · ${saasOrgs.length} self-serve`}
              icon={<Layers className="w-4 h-4" />}
            />
          </div>

          <div className="bg-white border border-[#e6ece8] rounded-[11px] overflow-x-auto">
            <table className="w-full border-collapse min-w-[680px]">
              <thead>
                <tr className="bg-[#f8faf8] text-[#77847c] text-[10px] uppercase tracking-[0.08em]">
                  <th className="text-left px-4 py-3 font-extrabold">Organization</th>
                  <th className="text-left px-4 py-3 font-extrabold">Commercial model</th>
                  <th className="text-left px-4 py-3 font-extrabold">Monthly billing</th>
                  <th className="text-left px-4 py-3 font-extrabold">Modules</th>
                  <th className="text-left px-4 py-3 font-extrabold">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#edf1ee] text-xs">
                {organizations.map((org) => (
                  <tr
                    key={org.id}
                    className={
                      activeOrganization?.id === org.id ? 'bg-[#f4fbf6]' : 'hover:bg-[#fbfdfb]'
                    }
                  >
                    <td className="px-4 py-3 font-bold text-[#15221b]">{org.name}</td>
                    <td className="px-4 py-3 capitalize text-[#33453a]">
                      {org.commercialModel.replace('_', ' ')}
                    </td>
                    <td className="px-4 py-3 font-mono-num tabular-nums font-bold text-[#15221b]">
                      {org.organizationType === 'internal'
                        ? 'Internal'
                        : formatMoneyMinor(org.monthlyValueMinor, org.currency)}
                    </td>
                    <td className="px-4 py-3 text-[#718078] tabular-nums">
                      {org.entitledModules.length} active
                    </td>
                    <td className="px-4 py-3">
                      <StatusLabel
                        label={org.status}
                        tone={org.status === 'active' ? 'success' : 'warning'}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
