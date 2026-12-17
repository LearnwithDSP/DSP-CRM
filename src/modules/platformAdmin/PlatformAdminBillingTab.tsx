import React, { useState } from 'react';
import { CreditCard, Sliders, Plus, CheckCircle2, Clock } from 'lucide-react';
import { apiRequest, formatMoneyMinor } from '../../services/apiClient';
import { ModalShell, StatCard, StatusLabel } from '../../components/ui/DataPrimitives';
import type { ExpirationBehavior, SubscriptionPlan } from '../../types/dspSmart';
import type { PlatformAdminBootstrap } from './platformAdminTypes';

interface BillingTabProps {
  mode: 'subscriptions' | 'billing_revenue' | 'settings';
  data: PlatformAdminBootstrap;
  onRefresh: () => Promise<void>;
  showToast: (msg: string) => void;
}

export const PlatformAdminBillingTab: React.FC<BillingTabProps> = ({
  mode,
  data,
  onRefresh,
  showToast,
}) => {
  const [editingPlan, setEditingPlan] = useState<SubscriptionPlan | null>(null);
  const [planPriceNaira, setPlanPriceNaira] = useState('');
  const [planTrialDays, setPlanTrialDays] = useState('7');
  const [planTrialEnabled, setPlanTrialEnabled] = useState(true);
  const [planDefaultTrial, setPlanDefaultTrial] = useState(false);
  const [planLimits, setPlanLimits] = useState({ users: 3, contacts: 1000, aiRequests: 75, aiTokens: 100000, workflows: 3, adAccounts: 1, socialAccounts: 2, goals: 3, campaigns: 5, storageMb: 500 });

  const [showNewPlan, setShowNewPlan] = useState(false);
  const [newPlanKey, setNewPlanKey] = useState('');
  const [newPlanName, setNewPlanName] = useState('');
  const [newPlanPriceNaira, setNewPlanPriceNaira] = useState('50000');

  // Platform settings editor state
  const [trialDays, setTrialDays] = useState(String(data.settings.defaultTrialDays));
  const [defaultPlanKey, setDefaultPlanKey] = useState(data.settings.defaultTrialPlanKey);
  const [endingSoonDays, setEndingSoonDays] = useState(
    String(data.settings.trialEndingSoonThresholdDays)
  );
  const [graceDays, setGraceDays] = useState(String(data.settings.defaultGracePeriodDays));
  const [expirationBehavior, setExpirationBehavior] = useState<ExpirationBehavior>(
    data.settings.defaultExpirationBehavior
  );
  const [aiRequestsLimit, setAiRequestsLimit] = useState(
    String(data.settings.trialDefaultLimits.aiRequests)
  );
  const [seatsLimit, setSeatsLimit] = useState(String(data.settings.trialDefaultLimits.seats));
  const [workflowsLimit, setWorkflowsLimit] = useState(
    String(data.settings.trialDefaultLimits.workflows)
  );
  const [contactsLimit, setContactsLimit] = useState(
    String(data.settings.trialDefaultLimits.crmContacts)
  );
  const [campaignsLimit, setCampaignsLimit] = useState(
    String(data.settings.trialDefaultLimits.campaigns)
  );
  const [socialAccountsLimit, setSocialAccountsLimit] = useState(String(data.settings.trialDefaultLimits.socialAccounts));
  const [goalsLimit, setGoalsLimit] = useState(String(data.settings.trialDefaultLimits.goals));
  const [oneTrialPerOrg, setOneTrialPerOrg] = useState(
    data.settings.trialAbuseControls.oneTrialPerOrg
  );
  const [blockDuplicateDomains, setBlockDuplicateDomains] = useState(
    data.settings.trialAbuseControls.blockDuplicateEmailDomains
  );
  const [savingSettings, setSavingSettings] = useState(false);

  const openEditPlan = (p: SubscriptionPlan) => {
    setEditingPlan(p);
    setPlanPriceNaira(String(Math.round(p.monthlyPriceMinor / 100)));
    setPlanTrialDays(String(p.trialDaysDefault));
    setPlanTrialEnabled(p.trialEnabled);
    setPlanDefaultTrial(p.isTrialDefaultEligible);
    setPlanLimits({ ...p.limits });
  };

  const handleSavePlan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingPlan) return;
    try {
      await apiRequest(`/api/platform-admin/plans/${editingPlan.planKey}`, {
        method: 'PATCH',
        body: JSON.stringify({
          monthlyPriceNaira: Number(planPriceNaira || 0),
          trialDaysDefault: Number(planTrialDays || 0),
          trialEnabled: planTrialEnabled,
          isTrialDefaultEligible: planDefaultTrial,
          limits: planLimits,
        }),
      });
      await onRefresh();
      setEditingPlan(null);
      showToast(`Updated ${editingPlan.name} plan configuration.`);
    } catch (err: any) {
      showToast(err?.message || 'Unable to update plan.');
    }
  };

  const handleCreatePlan = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/platform-admin/plans', {
        method: 'POST',
        body: JSON.stringify({
          planKey: newPlanKey,
          name: newPlanName,
          monthlyPriceNaira: Number(newPlanPriceNaira || 0),
          trialEnabled: true,
        }),
      });
      await onRefresh();
      setShowNewPlan(false);
      setNewPlanKey('');
      setNewPlanName('');
      showToast('New configurable subscription plan created.');
    } catch (err: any) {
      showToast(err?.message || 'Unable to create plan.');
    }
  };

  const handleLifecycleTransition = async (orgId: string, targetState: string) => {
    try {
      await apiRequest(`/api/platform-admin/trials/${orgId}/simulate-lifecycle`, {
        method: 'POST',
        body: JSON.stringify({ targetState }),
      });
      await onRefresh();
      showToast(`Trial lifecycle transitioned to ${targetState.replace(/_/g, ' ')}.`);
    } catch (err: any) {
      showToast(err?.message || 'Failed to update trial lifecycle.');
    }
  };

  const handleExtendTrial = async (orgId: string) => {
    try {
      await apiRequest(`/api/platform-admin/subscriptions/${orgId}`, {
        method: 'PATCH',
        body: JSON.stringify({ action: 'extend_trial', extendDays: 7 }),
      });
      await onRefresh();
      showToast('Trial extended by 7 days.');
    } catch (err: any) {
      showToast(err?.message || 'Failed to extend trial.');
    }
  };

  const handleActivateTrial = async (orgId: string) => {
    try {
      await apiRequest(`/api/platform-admin/trials/${orgId}/activate`, {
        method: 'POST',
        body: JSON.stringify({}),
      });
      await onRefresh();
      showToast('Free trial activated for organization.');
    } catch (err: any) {
      showToast(err?.message || 'Unable to activate trial.');
    }
  };

  const handleSaveGlobalSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    try {
      await apiRequest('/api/platform-admin/settings', {
        method: 'PATCH',
        body: JSON.stringify({
          defaultTrialDays: Number(trialDays || 14),
          defaultTrialPlanKey: defaultPlanKey,
          trialEndingSoonThresholdDays: Number(endingSoonDays || 3),
          defaultGracePeriodDays: Number(graceDays || 3),
          defaultExpirationBehavior: expirationBehavior,
          trialDefaultLimits: {
            aiRequests: Number(aiRequestsLimit || 150),
            seats: Number(seatsLimit || 2),
            workflows: Number(workflowsLimit || 3),
            crmContacts: Number(contactsLimit || 500),
            campaigns: Number(campaignsLimit || 5),
            socialAccounts: Number(socialAccountsLimit || 2),
            goals: Number(goalsLimit || 3),
          },
          trialAbuseControls: {
            oneTrialPerOrg,
            blockDuplicateEmailDomains: blockDuplicateDomains,
          },
        }),
      });
      await onRefresh();
      showToast('Global platform trial & entitlement policy saved.');
    } catch (err: any) {
      showToast(err?.message || 'Unable to save platform settings.');
    } finally {
      setSavingSettings(false);
    }
  };

  if (mode === 'billing_revenue') {
    return (
      <div className="space-y-5">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <StatCard
            label="Settled subscription revenue"
            value={formatMoneyMinor(data.overview.totalPaidRevenueMinor)}
            detail={`${data.paymentTransactions.filter((p) => p.status === 'succeeded').length} verified payments`}
            icon={<CreditCard className="w-4 h-4" />}
          />
          <StatCard
            label="Open invoices"
            value={formatMoneyMinor(data.overview.openInvoicesMinor)}
            detail={`${data.invoices.filter((i) => i.status === 'open').length} awaiting payment`}
            icon={<Clock className="w-4 h-4" />}
            tone={data.overview.openInvoicesMinor > 0 ? 'warning' : 'default'}
          />
          <StatCard
            label="Active paying tenants"
            value={data.overview.activeSubscriptions}
            detail="Computed strictly from subscription ledger"
            icon={<CheckCircle2 className="w-4 h-4" />}
          />
        </div>

        <div className="bg-white border border-[#e6ece8] rounded-[11px] overflow-x-auto">
          <div className="px-4 py-3 border-b border-[#edf1ee] flex items-center justify-between">
            <h3 className="text-[14px] font-bold text-[#15221b] m-0">Platform SaaS invoices</h3>
            <span className="text-[11px] text-[#718078]">
              Separated from client advertiser media spend wallets
            </span>
          </div>
          <table className="w-full border-collapse min-w-[700px]">
            <thead>
              <tr className="bg-[#f8faf8] text-[#77847c] text-[10px] uppercase tracking-[0.08em]">
                <th className="text-left px-4 py-3 font-extrabold">Invoice</th>
                <th className="text-left px-4 py-3 font-extrabold">Organization</th>
                <th className="text-left px-4 py-3 font-extrabold">Description</th>
                <th className="text-left px-4 py-3 font-extrabold">Total</th>
                <th className="text-left px-4 py-3 font-extrabold">Status</th>
                <th className="text-left px-4 py-3 font-extrabold">Issued</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#edf1ee] text-xs">
              {data.invoices.map((inv) => (
                <tr key={inv.id}>
                  <td className="px-4 py-3 font-mono-num font-bold text-[#15221b]">
                    {inv.invoiceNumber}
                  </td>
                  <td className="px-4 py-3 font-semibold">{inv.organizationName}</td>
                  <td className="px-4 py-3 text-[#52635a]">{inv.description}</td>
                  <td className="px-4 py-3 font-mono-num tabular-nums font-bold">
                    {formatMoneyMinor(inv.totalMinor, inv.currency)}
                  </td>
                  <td className="px-4 py-3">
                    <StatusLabel
                      label={inv.status.toUpperCase()}
                      tone={inv.status === 'paid' ? 'success' : 'warning'}
                    />
                  </td>
                  <td className="px-4 py-3 text-[#718078] tabular-nums">
                    {inv.issuedAt.slice(0, 10)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="bg-white border border-[#e6ece8] rounded-[11px] overflow-x-auto">
          <div className="px-4 py-3 border-b border-[#edf1ee]">
            <h3 className="text-[14px] font-bold text-[#15221b] m-0">Payment transactions</h3>
          </div>
          <table className="w-full border-collapse min-w-[680px]">
            <thead>
              <tr className="bg-[#f8faf8] text-[#77847c] text-[10px] uppercase tracking-[0.08em]">
                <th className="text-left px-4 py-3 font-extrabold">Reference</th>
                <th className="text-left px-4 py-3 font-extrabold">Organization</th>
                <th className="text-left px-4 py-3 font-extrabold">Provider / method</th>
                <th className="text-left px-4 py-3 font-extrabold">Amount</th>
                <th className="text-left px-4 py-3 font-extrabold">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#edf1ee] text-xs">
              {data.paymentTransactions.map((tx) => (
                <tr key={tx.id}>
                  <td className="px-4 py-3 font-mono-num font-semibold text-[#15221b]">
                    {tx.providerReference}
                  </td>
                  <td className="px-4 py-3">{tx.organizationName}</td>
                  <td className="px-4 py-3 text-[#52635a]">
                    {tx.provider} · {tx.paymentMethod}
                  </td>
                  <td className="px-4 py-3 font-mono-num tabular-nums font-bold text-[#16834b]">
                    {formatMoneyMinor(tx.amountMinor, tx.currency)}
                  </td>
                  <td className="px-4 py-3">
                    <StatusLabel
                      label={tx.status.toUpperCase()}
                      tone={tx.status === 'succeeded' ? 'success' : 'warning'}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  if (mode === 'settings') {
    return (
      <form
        onSubmit={handleSaveGlobalSettings}
        className="bg-white border border-[#e6ece8] rounded-[13px] p-5 space-y-5"
      >
        <div className="flex items-start justify-between gap-4 border-b border-[#edf1ee] pb-4">
          <div>
            <h3 className="text-[15px] font-bold text-[#15221b] m-0">
              Configurable Free Trial & Platform Entitlement Policy
            </h3>
            <p className="text-xs text-[#718078] mt-1 m-0">
              All trial lengths, plan eligibility, AI quotas, seat caps, and expiration rules are dynamically controlled here without code changes.
            </p>
          </div>
          <Sliders className="w-4 h-4 text-[#16834b] shrink-0" />
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div>
            <label className="block text-[11px] font-bold text-[#69776e] mb-1">
              Default trial duration (days)
            </label>
            <input
              type="number"
              min={0}
              value={trialDays}
              onChange={(e) => setTrialDays(e.target.value)}
              className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs tabular-nums"
            />
          </div>
          <div>
            <label className="block text-[11px] font-bold text-[#69776e] mb-1">
              Default trial-eligible plan
            </label>
            <select
              value={defaultPlanKey}
              onChange={(e) => setDefaultPlanKey(e.target.value)}
              className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs"
            >
              {data.plans.map((p) => (
                <option key={p.planKey} value={p.planKey}>
                  {p.name} ({p.planKey})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-bold text-[#69776e] mb-1">
              Ending-soon warning threshold (days)
            </label>
            <input
              type="number"
              min={1}
              value={endingSoonDays}
              onChange={(e) => setEndingSoonDays(e.target.value)}
              className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs tabular-nums"
            />
          </div>
          <div>
            <label className="block text-[11px] font-bold text-[#69776e] mb-1">
              Grace period after expiry (days)
            </label>
            <input
              type="number"
              min={0}
              value={graceDays}
              onChange={(e) => setGraceDays(e.target.value)}
              className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs tabular-nums"
            />
          </div>
          <div>
            <label className="block text-[11px] font-bold text-[#69776e] mb-1">
              Expiration behavior
            </label>
            <select
              value={expirationBehavior}
              onChange={(e) => setExpirationBehavior(e.target.value as ExpirationBehavior)}
              className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs"
            >
              <option value="read_only">Transition to Read-Only (Preserve data)</option>
              <option value="grace_period">Grace Period then Read-Only</option>
              <option value="suspended">Immediate Lock Until Upgrade</option>
            </select>
          </div>
        </div>

        <div className="border-t border-[#edf1ee] pt-4">
          <h4 className="text-xs font-extrabold uppercase tracking-[0.06em] text-[#52635a] mb-3">
            Trial quota limits (warnings fire at 50%, 80%, 100%)
          </h4>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            <div>
              <label className="block text-[11px] font-bold text-[#69776e] mb-1">AI requests</label>
              <input
                type="number"
                min={0}
                value={aiRequestsLimit}
                onChange={(e) => setAiRequestsLimit(e.target.value)}
                className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs tabular-nums"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-[#69776e] mb-1">
                Team seats (default 2)
              </label>
              <input
                type="number"
                min={1}
                value={seatsLimit}
                onChange={(e) => setSeatsLimit(e.target.value)}
                className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs tabular-nums"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-[#69776e] mb-1">
                Active workflows
              </label>
              <input
                type="number"
                min={0}
                value={workflowsLimit}
                onChange={(e) => setWorkflowsLimit(e.target.value)}
                className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs tabular-nums"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-[#69776e] mb-1">
                CRM contacts
              </label>
              <input
                type="number"
                min={0}
                value={contactsLimit}
                onChange={(e) => setContactsLimit(e.target.value)}
                className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs tabular-nums"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-[#69776e] mb-1">Social accounts</label>
              <input type="number" min={0} value={socialAccountsLimit} onChange={(e) => setSocialAccountsLimit(e.target.value)} className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs tabular-nums" />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-[#69776e] mb-1">Business goals</label>
              <input type="number" min={0} value={goalsLimit} onChange={(e) => setGoalsLimit(e.target.value)} className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs tabular-nums" />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-[#69776e] mb-1">
                Active campaigns
              </label>
              <input
                type="number"
                min={0}
                value={campaignsLimit}
                onChange={(e) => setCampaignsLimit(e.target.value)}
                className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs tabular-nums"
              />
            </div>
          </div>
        </div>

        <div className="border-t border-[#edf1ee] pt-4 flex flex-wrap gap-6 text-xs">
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={oneTrialPerOrg}
              onChange={(e) => setOneTrialPerOrg(e.target.checked)}
            />
            Enforce maximum 1 free trial per organization (anti-abuse)
          </label>
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={blockDuplicateDomains}
              onChange={(e) => setBlockDuplicateDomains(e.target.checked)}
            />
            Cap repeat corporate domain trial signups
          </label>
        </div>

        <div className="flex justify-between items-center pt-3 border-t border-[#edf1ee]">
          <span className="text-[11px] text-[#718078]">
            Last updated by {data.settings.updatedBy} · {data.settings.updatedAt.slice(0, 10)}
          </span>
          <button
            type="submit"
            disabled={savingSettings}
            className="px-4 py-2 rounded-lg bg-[#16834b] hover:bg-[#116d3e] text-white text-xs font-bold cursor-pointer"
          >
            {savingSettings ? 'Saving policy...' : 'Save global trial policy'}
          </button>
        </div>
      </form>
    );
  }

  // mode === 'subscriptions'
  return (
    <div className="space-y-5">
      <div className="bg-white border border-[#e6ece8] rounded-[11px] p-4">
        <div className="flex items-center justify-between mb-3">
          <div>
            <h3 className="text-[14px] font-bold text-[#15221b] m-0">
              Configurable subscription plans
            </h3>
            <p className="text-[11px] text-[#718078] m-0">
              Pricing, trial eligibility, and module quotas are editable here by Super Admins.
            </p>
          </div>
          <button
            onClick={() => setShowNewPlan(true)}
            className="px-3 py-1.5 rounded-lg bg-[#16834b] text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            New plan
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
          {data.plans.map((p) => (
            <div key={p.id} className="border border-[#e6ece8] rounded-[10px] p-3.5 bg-[#fbfdfb]">
              <div className="flex items-center justify-between gap-2 mb-1">
                <strong className="text-xs text-[#15221b]">{p.name}</strong>
                {p.isTrialDefaultEligible ? (
                  <StatusLabel label="Default Trial" tone="success" />
                ) : p.trialEnabled ? (
                  <StatusLabel label={`${p.trialDaysDefault}d trial`} tone="neutral" />
                ) : (
                  <StatusLabel label="Paid only" tone="neutral" />
                )}
              </div>
              <div className="text-lg font-extrabold font-mono-num tabular-nums text-[#16834b] my-1">
                {formatMoneyMinor(p.monthlyPriceMinor, p.currency)}
                <span className="text-[11px] text-[#718078] font-normal"> / mo</span>
              </div>
              <p className="text-[11px] text-[#718078] mb-2 min-h-[32px]">{p.summary}</p>
              <div className="text-[11px] text-[#52635a] space-y-0.5 mb-3 tabular-nums">
                <div>
                  {p.limits.users} seats · {p.limits.aiRequests} AI req · {p.limits.workflows} flows
                </div>
                <div>{p.limits.contacts.toLocaleString()} contacts</div>
              </div>
              <button
                onClick={() => openEditPlan(p)}
                className="w-full py-1.5 rounded-md border border-[#e6ece8] bg-white hover:bg-[#eaf5ee] text-xs font-semibold text-[#15221b] cursor-pointer"
              >
                Configure plan
              </button>
            </div>
          ))}
        </div>
      </div>

      {/* Organization Subscription & Trial Lifecycle Management */}
      <div className="bg-white border border-[#e6ece8] rounded-[11px] overflow-x-auto">
        <div className="px-4 py-3 border-b border-[#edf1ee] flex items-center justify-between">
          <h3 className="text-[14px] font-bold text-[#15221b] m-0">
            Tenant subscriptions & trial lifecycle governance
          </h3>
          <span className="text-[11px] text-[#718078]">
            Manage active plans, trial extensions, and read-only expiry states
          </span>
        </div>
        <table className="w-full border-collapse min-w-[780px]">
          <thead>
            <tr className="bg-[#f8faf8] text-[#77847c] text-[10px] uppercase tracking-[0.08em]">
              <th className="text-left px-4 py-3 font-extrabold">Organization</th>
              <th className="text-left px-4 py-3 font-extrabold">Plan</th>
              <th className="text-left px-4 py-3 font-extrabold">Lifecycle state</th>
              <th className="text-left px-4 py-3 font-extrabold">Trial / period end</th>
              <th className="text-right px-4 py-3 font-extrabold">Controls</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#edf1ee] text-xs">
            {data.organizations
              .filter((o) => o.organizationType !== 'internal')
              .map((org) => {
                const bs = org.billingSummary;
                const stateTone =
                  bs.lifecycleState === 'active' || bs.lifecycleState === 'active_trial'
                    ? 'success'
                    : bs.lifecycleState === 'read_only' || bs.lifecycleState === 'cancelled'
                    ? 'danger'
                    : 'warning';
                return (
                  <tr key={org.id}>
                    <td className="px-4 py-3 font-bold text-[#15221b]">{org.name}</td>
                    <td className="px-4 py-3">{bs.plan?.name || 'No plan'}</td>
                    <td className="px-4 py-3">
                      <StatusLabel
                        label={bs.lifecycleState.replace(/_/g, ' ').toUpperCase()}
                        tone={stateTone}
                      />
                    </td>
                    <td className="px-4 py-3 text-[#718078] tabular-nums">
                      {bs.daysRemaining !== null
                        ? `${bs.daysRemaining}d remaining`
                        : bs.subscription?.currentPeriodEnd.slice(0, 10) || '—'}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex flex-wrap gap-1.5 justify-end">
                        {!bs.subscription ? (
                          <button
                            onClick={() => handleActivateTrial(org.id)}
                            className="px-2.5 py-1 rounded bg-[#eaf5ee] text-[#17683c] text-[11px] font-bold cursor-pointer"
                          >
                            Start trial
                          </button>
                        ) : (
                          <>
                            <button
                              onClick={() => handleExtendTrial(org.id)}
                              className="px-2.5 py-1 rounded border border-[#e6ece8] bg-white hover:bg-[#f5f8f6] text-[11px] font-semibold cursor-pointer"
                            >
                              +7d trial
                            </button>
                            <select
                              value=""
                              onChange={(e) => {
                                if (e.target.value) handleLifecycleTransition(org.id, e.target.value);
                              }}
                              className="border border-[#e6ece8] rounded px-2 py-1 text-[11px] bg-white cursor-pointer"
                            >
                              <option value="">Test lifecycle...</option>
                              <option value="active_trial">Active trial</option>
                              <option value="trial_ending_soon">Ending soon (2d)</option>
                              <option value="grace_period">Grace period</option>
                              <option value="read_only">Expired (Read-only)</option>
                            </select>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
          </tbody>
        </table>
      </div>

      {/* Edit Plan Modal */}
      <ModalShell
        isOpen={Boolean(editingPlan)}
        title={`Configure ${editingPlan?.name || 'Plan'}`}
        subtitle="Adjust commercial pricing and trial policy dynamically."
        onClose={() => setEditingPlan(null)}
      >
        <form onSubmit={handleSavePlan} className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-bold text-[#69776e] mb-1">
                Monthly price (NGN)
              </label>
              <input
                type="number"
                min={0}
                value={planPriceNaira}
                onChange={(e) => setPlanPriceNaira(e.target.value)}
                className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs tabular-nums"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-[#69776e] mb-1">
                Default trial days
              </label>
              <input
                type="number"
                min={0}
                value={planTrialDays}
                onChange={(e) => setPlanTrialDays(e.target.value)}
                className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs tabular-nums"
              />
            </div>
          </div>
          <div className="border border-[#e6ece8] rounded-lg p-3">
            <div className="text-[11px] font-extrabold uppercase tracking-wide text-[#52635a] mb-2">Included capacity</div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {([
                ['users','Team seats'],['contacts','CRM contacts'],['aiRequests','AI requests / month'],
                ['aiTokens','AI tokens / month'],['workflows','Active workflows'],['adAccounts','Ad accounts'],
                ['socialAccounts','Social accounts'],['goals','Business goals'],['campaigns','Campaigns'],['storageMb','Storage (MB)'],
              ] as const).map(([key,label]) => (
                <label key={key} className="text-[10px] font-bold text-[#69776e]">{label}
                  <input type="number" min={0} value={planLimits[key]} onChange={(e) => setPlanLimits((current) => ({ ...current, [key]: Number(e.target.value) }))} className="mt-1 w-full border border-[#e6ece8] rounded-lg px-2.5 py-2 text-xs tabular-nums" />
                </label>
              ))}
            </div>
          </div>
          <label className="flex items-center gap-2 text-xs cursor-pointer">
            <input
              type="checkbox"
              checked={planTrialEnabled}
              onChange={(e) => setPlanTrialEnabled(e.target.checked)}
            />
            Allow free trials on this plan
          </label>
          <label className="flex items-center gap-2 text-xs cursor-pointer">
            <input
              type="checkbox"
              checked={planDefaultTrial}
              onChange={(e) => setPlanDefaultTrial(e.target.checked)}
            />
            Set as default new-signup trial plan
          </label>
          <div className="flex justify-end gap-2 pt-3 border-t border-[#e6ece8]">
            <button
              type="button"
              onClick={() => setEditingPlan(null)}
              className="px-4 py-2 rounded-lg border border-[#e6ece8] text-xs font-semibold cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-4 py-2 rounded-lg bg-[#16834b] text-white text-xs font-bold cursor-pointer"
            >
              Save plan
            </button>
          </div>
        </form>
      </ModalShell>

      {/* New Plan Modal */}
      <ModalShell
        isOpen={showNewPlan}
        title="Create subscription plan"
        subtitle="Define a new commercial tier and default limits."
        onClose={() => setShowNewPlan(false)}
      >
        <form onSubmit={handleCreatePlan} className="space-y-3">
          <div>
            <label className="block text-[11px] font-bold text-[#69776e] mb-1">Plan key</label>
            <input
              required
              value={newPlanKey}
              onChange={(e) => setNewPlanKey(e.target.value)}
              placeholder="e.g. agency_scale"
              className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs"
            />
          </div>
          <div>
            <label className="block text-[11px] font-bold text-[#69776e] mb-1">Display name</label>
            <input
              required
              value={newPlanName}
              onChange={(e) => setNewPlanName(e.target.value)}
              placeholder="e.g. Agency Scale"
              className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs"
            />
          </div>
          <div>
            <label className="block text-[11px] font-bold text-[#69776e] mb-1">
              Monthly price (NGN)
            </label>
            <input
              type="number"
              min={0}
              value={newPlanPriceNaira}
              onChange={(e) => setNewPlanPriceNaira(e.target.value)}
              className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs"
            />
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-[#e6ece8]">
            <button
              type="button"
              onClick={() => setShowNewPlan(false)}
              className="px-4 py-2 rounded-lg border border-[#e6ece8] text-xs font-semibold cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-4 py-2 rounded-lg bg-[#16834b] text-white text-xs font-bold cursor-pointer"
            >
              Create plan
            </button>
          </div>
        </form>
      </ModalShell>
    </div>
  );
};
