import React, { useEffect, useState } from 'react';
import { AlertTriangle, ArrowUpRight, Lock, ShieldCheck, Sparkles, Zap } from 'lucide-react';
import { useApp } from '../../contexts/AppContext';
import { apiRequest } from '../../services/apiClient';
import { ModalShell, StatusLabel } from '../ui/DataPrimitives';
import type { UsageMetricKey } from '../../types/dspSmart';

type EmergencyAiCreditStatus = {
  used: number;
  baseLimit: number;
  creditsGranted: number;
  totalLimit: number;
  remaining: number;
  baseTokenLimit: number;
  tokensUsed: number;
  tokensGranted: number;
  totalTokenLimit: number;
  tokensRemaining: number;
  canClaim: boolean;
  packClaimed: boolean;
};

export const TrialAndUsageBanner: React.FC = () => {
  const { workspace, setCurrentSection, user, activeOrganization, activeOrgId, showToast } = useApp();
  const bs = workspace?.billingSummary;
  const trialEndsAt = bs?.subscription?.trialEndsAt || null;
  const [remainingMs, setRemainingMs] = useState<number | null>(null);
  useEffect(() => {
    if (!trialEndsAt) { setRemainingMs(null); return; }
    const update = () => setRemainingMs(Math.max(0, Date.parse(trialEndsAt) - Date.now()));
    update();
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, [trialEndsAt]);
  const canUseAi = Boolean(
    user?.isPlatformSuperAdmin ||
    workspace?.permissions.includes('*') ||
    workspace?.permissions.includes('ai.use')
  );
  const [aiCreditStatus, setAiCreditStatus] = useState<EmergencyAiCreditStatus | null>(null);
  const [claimingAiCredits, setClaimingAiCredits] = useState(false);

  useEffect(() => {
    if (!canUseAi || !activeOrgId || activeOrgId === 'all') {
      setAiCreditStatus(null);
      return;
    }
    setAiCreditStatus(null);
    let cancelled = false;
    const headers = { 'X-Organization-Id': activeOrgId };
    apiRequest<EmergencyAiCreditStatus>('/api/billing/ai-credits/status', { headers })
      .then((status) => { if (!cancelled) setAiCreditStatus(status); })
      .catch(() => { if (!cancelled) setAiCreditStatus(null); });
    return () => { cancelled = true; };
  }, [activeOrgId, canUseAi]);

  const claimEmergencyAiCredits = async () => {
    if (!activeOrgId || activeOrgId === 'all' || claimingAiCredits) return;
    setClaimingAiCredits(true);
    const headers = { 'X-Organization-Id': activeOrgId };
    try {
      await apiRequest('/api/billing/ai-credits/emergency', {
        method: 'POST',
        headers,
        body: JSON.stringify({ reason: 'Urgent AI work' }),
      });
      const status = await apiRequest<EmergencyAiCreditStatus>('/api/billing/ai-credits/status', { headers });
      setAiCreditStatus(status);
      showToast('Emergency AI credits have been added to this workspace.');
    } catch (error: any) {
      showToast(error?.message || 'Emergency AI credits could not be claimed.');
      try {
        const status = await apiRequest<EmergencyAiCreditStatus>('/api/billing/ai-credits/status', { headers });
        setAiCreditStatus(status);
      } catch { /* Keep the last known status if the refresh also fails. */ }
    } finally {
      setClaimingAiCredits(false);
    }
  };

  const isAccountOwner = Boolean(user?.id && activeOrganization?.ownerUserId === user.id);
  const audited = workspace?.auditedAccessSession;

  return (
    <div className="space-y-2.5 mb-4">
      {audited && (
        <div className="rounded-[11px] px-4 py-2.5 bg-[#10251a] text-white flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-[#9ff63a] shrink-0" />
            <span>
              <strong>Audited administrative access active</strong> · Viewing{' '}
              {audited.targetOrganizationName} ({audited.accessMode.replace(/_/g, ' ')}) · Reason:{' '}
              {audited.reason}
            </span>
          </div>
          <button
            onClick={() => setCurrentSection('platform_admin')}
            className="px-3 py-1 rounded-md bg-[#1c3d2a] hover:bg-[#255138] text-[#9ff63a] font-bold text-[11px] cursor-pointer"
          >
            Return to Control Centre
          </button>
        </div>
      )}

      {aiCreditStatus && !bs?.isReadOnly && (aiCreditStatus.canClaim || aiCreditStatus.packClaimed) && (
        <div className="rounded-[14px] px-4 py-3.5 bg-white border border-[#dce7df] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#eaf5ee] text-[#16834b] flex items-center justify-center shrink-0">
              <Zap className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <strong className="block text-[14px] text-[#15221b]">
                {aiCreditStatus.packClaimed ? 'Emergency AI pack active' : 'Running low on AI credits?'}
              </strong>
              <span className="block text-[12px] text-[#647168] mt-0.5">
                {aiCreditStatus.packClaimed
                  ? `${aiCreditStatus.creditsGranted.toLocaleString()} extra requests and ${aiCreditStatus.tokensGranted.toLocaleString()} extra tokens are shared across this workspace. ${aiCreditStatus.remaining.toLocaleString()} requests and ${aiCreditStatus.tokensRemaining.toLocaleString()} tokens remain.`
                  : `You've used ${aiCreditStatus.used.toLocaleString()} of ${aiCreditStatus.baseLimit.toLocaleString()} included requests and ${aiCreditStatus.tokensUsed.toLocaleString()} of ${aiCreditStatus.baseTokenLimit.toLocaleString()} tokens. Claim one capped emergency pack for the workspace.`}
              </span>
            </div>
          </div>
          {aiCreditStatus.canClaim && (
            <button
              type="button"
              onClick={claimEmergencyAiCredits}
              disabled={claimingAiCredits}
              className="px-3.5 py-2 rounded-lg bg-[#16834b] hover:bg-[#116d3e] disabled:opacity-60 text-white text-[12px] font-bold inline-flex items-center gap-2 cursor-pointer shrink-0"
            >
              <Sparkles className="w-3.5 h-3.5" />
              {claimingAiCredits ? 'Adding credits…' : 'Get emergency AI credits'}
            </button>
          )}
        </div>
      )}

      {bs && bs.isReadOnly && (
        <div className="rounded-[11px] px-4 py-3 bg-[#fff4f4] border border-[#f2c6c6] text-[#7a2828] flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-start gap-2.5">
            <Lock className="w-4 h-4 text-[#b34848] shrink-0 mt-0.5" />
            <div>
              <strong className="block text-[#7a2828]">
                Free trial expired — Workspace is in Read-Only mode
              </strong>
              <span className="text-[11px] text-[#8f3d3d]">
                100% of your CRM leads, campaigns, analytics, and contacts remain safely preserved. Upgrade your plan to restore editing and publishing.
              </span>
            </div>
          </div>
          <button
            onClick={() => setCurrentSection('upgrade')}
            className="px-3.5 py-2 rounded-lg bg-[#16834b] hover:bg-[#116d3e] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer shrink-0"
          >
            Upgrade to restore access
            <ArrowUpRight className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {bs && isAccountOwner && trialEndsAt && !bs.isReadOnly &&
        (bs.lifecycleState === 'active_trial' || bs.lifecycleState === 'trial_ending_soon') && remainingMs !== null && (
          <div className="rounded-[14px] px-5 py-4 bg-[#10251a] text-white border border-[#234b35] shadow-[0_12px_32px_rgba(16,37,26,0.14)]">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="min-w-0">
                <div className="text-[10px] uppercase tracking-[0.16em] font-extrabold text-[#9ff63a] mb-1">Your free trial is running</div>
                <div className="text-sm font-bold text-white">Your DSP SMART workspace trial ends in</div>
                <div className="text-[11px] text-[#c7d8cd] mt-1">Upgrade before the countdown ends to keep creating, automating and publishing without interruption.</div>
              </div>
              <div className="flex items-end gap-2 sm:gap-3 tabular-nums">
                {[
                  { label: 'DAYS', value: Math.floor(remainingMs / 86400000) },
                  { label: 'HOURS', value: Math.floor((remainingMs % 86400000) / 3600000) },
                  { label: 'MIN', value: Math.floor((remainingMs % 3600000) / 60000) },
                  { label: 'SEC', value: Math.floor((remainingMs % 60000) / 1000) },
                ].map((part) => (
                  <div key={part.label} className="min-w-[48px] text-center">
                    <div className="text-[25px] sm:text-[30px] leading-none font-black tracking-tight">{String(part.value).padStart(2, '0')}</div>
                    <div className="text-[8px] tracking-[0.15em] text-[#9fb5a7] font-bold mt-1.5">{part.label}</div>
                  </div>
                ))}
              </div>
              <button onClick={() => setCurrentSection('upgrade')} className="px-4 py-2.5 rounded-lg bg-[#9ff63a] hover:bg-[#8ee32e] text-[#10251a] text-xs font-extrabold cursor-pointer shrink-0">
                Choose a plan
              </button>
            </div>
          </div>
        )}

      {bs && !bs.isReadOnly && bs.lifecycleState === 'grace_period' && (
        <div className="rounded-[11px] px-4 py-3 bg-[#fffaf0] border border-[#f2d69b] text-[#7c4d0c] flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 text-[#b67213] shrink-0 mt-0.5" />
            <div>
              <strong className="block">
                Trial grace period active ({bs.graceDaysRemaining ?? 0} day
                {(bs.graceDaysRemaining ?? 0) === 1 ? '' : 's'} remaining before read-only lock)
              </strong>
              <span className="text-[11px]">
                All workspace data stays intact if your trial closes, though new writes pause until you upgrade.
              </span>
            </div>
          </div>
          <button
            onClick={() => setCurrentSection('upgrade')}
            className="px-3.5 py-2 rounded-lg bg-[#16834b] hover:bg-[#116d3e] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer shrink-0"
          >
            Choose a paid plan
            <ArrowUpRight className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {bs &&
        !bs.isReadOnly &&
        (bs.lifecycleState === 'active_trial' || bs.lifecycleState === 'trial_ending_soon') && (
          <div className="rounded-[11px] px-4 py-2.5 bg-white border border-[#dce7df] flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-2.5">
              <StatusLabel
                label={
                  bs.lifecycleState === 'trial_ending_soon'
                    ? `Trial ending · ${bs.daysRemaining ?? 0}d left`
                    : `Free trial · ${bs.daysRemaining ?? 0}d left`
                }
                tone={bs.lifecycleState === 'trial_ending_soon' ? 'warning' : 'success'}
              />
              <span className="text-[#52635a]">
                Plan: <strong className="text-[#15221b]">{bs.plan?.name || 'Trial'}</strong>
                {bs.activeWarnings.length > 0 && (
                  <>
                    {' '}
                    · Usage alert:{' '}
                    {bs.activeWarnings
                      .slice(0, 2)
                      .map((w) => `${w.label} (${w.percent}%)`)
                      .join(', ')}
                  </>
                )}
              </span>
            </div>
            <button
              onClick={() => setCurrentSection('upgrade')}
              className="px-3 py-1.5 rounded-lg bg-[#eaf5ee] hover:bg-[#d7eee0] text-[#17683c] text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
            >
              Compare plans & upgrade
              <ArrowUpRight className="w-3 h-3" />
            </button>
          </div>
        )}
    </div>
  );
};

interface InlineQuotaNoticeProps {
  metric: UsageMetricKey;
  featureName?: string;
}

export const InlineQuotaNotice: React.FC<InlineQuotaNoticeProps> = ({ metric, featureName }) => {
  const { workspace, setCurrentSection } = useApp();
  const bs = workspace?.billingSummary;
  if (!bs) return null;

  const meter = bs.meters.find((m) => m.metric === metric);
  if (!meter) return null;
  if (!bs.isReadOnly && meter.warningTier < 50) return null;

  const isCritical = bs.isReadOnly || meter.warningTier >= 100;
  return (
    <div
      className={`rounded-[11px] px-4 py-2.5 mb-4 border text-xs flex flex-wrap items-center justify-between gap-3 ${
        isCritical
          ? 'bg-[#fff4f4] border-[#f2c6c6] text-[#7a2828]'
          : 'bg-[#fffaf0] border-[#f2d69b] text-[#7c4d0c]'
      }`}
    >
      <div className="flex items-center gap-2">
        <Sparkles className="w-4 h-4 shrink-0" />
        <span>
          {bs.isReadOnly
            ? `Workspace is read-only after trial expiry. Upgrade to continue using ${featureName || meter.label}.`
            : `${meter.label}: ${meter.used.toLocaleString()} / ${meter.limit.toLocaleString()} used (${meter.percent}% — ${meter.warningTier}% threshold reached).`}
        </span>
      </div>
      <button
        onClick={() => setCurrentSection('upgrade')}
        className="px-3 py-1.5 rounded-lg bg-[#16834b] hover:bg-[#116d3e] text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
      >
        Upgrade capacity
        <ArrowUpRight className="w-3 h-3" />
      </button>
    </div>
  );
};

export const UpgradePromptModal: React.FC = () => {
  const { upgradePrompt, openUpgradePrompt, setCurrentSection, workspace } = useApp();
  if (!upgradePrompt) return null;

  const bs = workspace?.billingSummary;

  return (
    <ModalShell
      isOpen={Boolean(upgradePrompt)}
      title={upgradePrompt.title}
      subtitle="DSP SMART Product-Led Upgrade Guidance"
      onClose={() => openUpgradePrompt(null)}
    >
      <div className="space-y-4 text-xs">
        <p className="text-[#33453a] leading-relaxed m-0">{upgradePrompt.message}</p>

        {bs && (
          <div className="p-3 rounded-lg bg-[#f8faf8] border border-[#e6ece8] space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[#718078]">Current plan</span>
              <strong className="text-[#15221b]">
                {bs.plan?.name || 'Trial'} ({bs.lifecycleState.replace(/_/g, ' ')})
              </strong>
            </div>
            {bs.daysRemaining !== null && (
              <div className="flex items-center justify-between">
                <span className="text-[#718078]">Trial days remaining</span>
                <strong className="tabular-nums text-[#15221b]">{bs.daysRemaining} days</strong>
              </div>
            )}
            <div className="text-[11px] text-[#16834b] font-semibold">
              All existing leads, campaigns, and CRM records stay preserved when upgrading.
            </div>
          </div>
        )}

        <div className="flex justify-end gap-2 pt-3 border-t border-[#e6ece8]">
          <button
            type="button"
            onClick={() => openUpgradePrompt(null)}
            className="px-4 py-2 rounded-lg border border-[#e6ece8] text-xs font-semibold cursor-pointer"
          >
            Continue viewing
          </button>
          <button
            type="button"
            onClick={() => {
              openUpgradePrompt(null);
              setCurrentSection('upgrade');
            }}
            className="px-4 py-2 rounded-lg bg-[#16834b] hover:bg-[#116d3e] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
          >
            Review plans & upgrade
            <ArrowUpRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </ModalShell>
  );
};
