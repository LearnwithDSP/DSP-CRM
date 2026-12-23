import React, { useEffect, useState } from 'react';
import { Sparkles, RefreshCw, Clock, Cpu, ArrowUpRight, CreditCard } from 'lucide-react';
import { useApp } from '../../contexts/AppContext';
import { apiRequest, formatMoneyMinor } from '../../services/apiClient';
import { PageHeader, StatCard, StatusLabel } from '../../components/ui/DataPrimitives';
import { InlineQuotaNotice } from '../../components/billing/ContextualUpgradeBanner';
import { AiOptionalUsageNotice } from '../../components/ai/AiOptionalUsageNotice';
import type { AiCreditPack, AiCreditWallet, AiExecutionLog } from '../../types/dspSmart';

export const AiBrainModule: React.FC = () => {
  const {
    activeOrgId,
    activeOrganization,
    workspace,
    agents,
    hasPermission,
    setCurrentSection,
    openUpgradePrompt,
    refreshWorkspace,
    showToast,
  } = useApp();

  const [selectedAgent, setSelectedAgent] = useState<string>('orchestrator');
  const [prompt, setPrompt] = useState('');
  const [running, setRunning] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [latestResult, setLatestResult] = useState<AiExecutionLog | null>(null);
  const [creditPacks, setCreditPacks] = useState<AiCreditPack[]>([]);
  const [creditWallet, setCreditWallet] = useState<AiCreditWallet | null>(null);
  const [loadingCredits, setLoadingCredits] = useState(false);
  const [buyingPackId, setBuyingPackId] = useState<string | null>(null);

  const executions = workspace?.aiExecutions || [];
  const canUseAi = hasPermission('ai.use');
  const pendingApprovalCount = executions.filter((e) => e.approvalStatus === 'pending').length;

  useEffect(() => {
    if (!canUseAi || !activeOrgId || activeOrgId === 'all' || activeOrgId === 'org-dsp') {
      setCreditPacks([]);
      setCreditWallet(null);
      return;
    }
    let live = true;
    setLoadingCredits(true);
    apiRequest<{ packs: AiCreditPack[]; wallet: AiCreditWallet }>('/api/billing/ai-credits', {
      headers: { 'X-Organization-Id': activeOrgId },
    })
      .then((result) => {
        if (!live) return;
        setCreditPacks(result.packs || []);
        setCreditWallet(result.wallet || null);
      })
      .catch(() => {
        if (live) {
          setCreditPacks([]);
          setCreditWallet(null);
        }
      })
      .finally(() => { if (live) setLoadingCredits(false); });
    return () => { live = false; };
  }, [activeOrgId, canUseAi]);

  const handleRunOrchestrator = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!prompt.trim()) return;
    setErrorMsg(null);
    setRunning(true);
    try {
      const targetOrgId = activeOrgId === 'all' ? 'org-dsp' : activeOrgId;
      const res = await apiRequest<AiExecutionLog>('/api/ai/orchestrate', {
        method: 'POST',
        headers: { 'X-Organization-Id': targetOrgId },
        body: JSON.stringify({
          organizationId: targetOrgId,
          agentKey: selectedAgent,
          prompt: prompt.trim(),
        }),
      });
      setLatestResult(res);
      setPrompt('');
      await refreshWorkspace();
      showToast(
        res.proposedAction?.requiresApproval
          ? 'AI proposal logged and queued for human approval.'
          : 'AI Brain response ready.'
      );
    } catch (err: any) {
      const msg = err?.message || 'AI Brain execution failed.';
      setErrorMsg(msg);
      if (err?.upgradeRequired) {
        openUpgradePrompt({
          title: 'AI request quota or trial lock reached',
          message: msg,
          trigger: err?.upgradePrompt?.trigger || 'ai_requests',
        });
      }
    } finally {
      setRunning(false);
    }
  };

  const handleBuyAiCredits = async (pack: AiCreditPack) => {
    if (!activeOrgId || activeOrgId === 'all' || activeOrgId === 'org-dsp') return;
    setBuyingPackId(pack.id);
    try {
      const checkout = await apiRequest<{ authorizationUrl: string }>('/api/billing/ai-credits/initialize', {
        method: 'POST',
        headers: { 'X-Organization-Id': activeOrgId },
        body: JSON.stringify({ organizationId: activeOrgId, packId: pack.id }),
      });
      if (!checkout.authorizationUrl?.startsWith('https://')) throw new Error('Secure payment checkout is unavailable.');
      showToast('Opening secure checkout for additional AI credits…');
      window.location.assign(checkout.authorizationUrl);
    } catch (err: any) {
      showToast(err?.message || 'Unable to start AI credit checkout.');
      setBuyingPackId(null);
    }
  };

  const scopeLabel =
    activeOrgId === 'all' ? 'DSP ACADEMY AGENCY' : (activeOrganization?.name || 'WORKSPACE').toUpperCase();

  return (
    <div>
      <PageHeader
        eyebrow="Central Growth Intelligence"
        title="DSP AI Brain"
        subtitle="Cross-functional AI operator for sales intelligence, marketing strategy, content creation, and client operations."
        actions={
          <div className="flex items-center gap-2">
            <button
              onClick={() => setCurrentSection('ads')}
              className="px-3.5 py-2 rounded-lg bg-[#16834b] hover:bg-[#116d3e] text-white text-xs font-bold cursor-pointer whitespace-nowrap inline-flex items-center gap-1.5"
            >
              <Sparkles className="w-3.5 h-3.5" />
              Open Paddy Ad Studio
            </button>
            <button
              onClick={() => setCurrentSection('settings')}
              className="px-3.5 py-2 rounded-lg bg-white border border-[#e6ece8] hover:bg-[#f5f8f6] text-[#33453a] text-xs font-bold cursor-pointer whitespace-nowrap"
            >
              Autonomy policy
            </button>
          </div>
        }
      />

      <AiOptionalUsageNotice className="mb-4" />
      <InlineQuotaNotice metric="ai_requests" featureName="DSP AI Brain" />
      {canUseAi && activeOrgId !== 'all' && activeOrgId !== 'org-dsp' && (
        <section className="mb-4 rounded-2xl border border-[#dcebe1] bg-white p-4 md:p-5 shadow-[0_5px_22px_rgba(21,42,29,0.035)]">
          <div className="flex flex-wrap items-start justify-between gap-3 mb-3">
            <div>
              <div className="text-[11px] uppercase tracking-[0.1em] font-extrabold text-[#16834b]">Extra AI capacity</div>
              <h3 className="mt-1 text-base font-extrabold text-[#15221b]">Need more AI for an important task?</h3>
              <p className="mt-1 text-xs leading-5 text-[#718078]">Purchase a prepaid top-up for this workspace. It adds to the package allowance and carries forward until used.</p>
            </div>
            <div className="rounded-xl bg-[#f5faf6] border border-[#e3eee6] px-3 py-2 text-right">
              <div className="text-[10px] font-bold text-[#758279]">EXTRA REQUESTS</div>
              <div className="text-lg font-extrabold font-mono-num text-[#17683c]">{(creditWallet?.aiRequestsRemaining || 0).toLocaleString()}</div>
            </div>
          </div>
          {loadingCredits ? (
            <div className="text-xs text-[#718078] py-3">Loading AI credit packs…</div>
          ) : creditPacks.length ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-2.5">
              {creditPacks.map((pack) => (
                <article key={pack.id} className="rounded-xl border border-[#e6ece8] bg-[#fbfdfb] p-3 flex flex-col justify-between gap-2 transition-all duration-200 hover:-translate-y-0.5 hover:border-[#b7d8c3] hover:shadow-md">
                  <div>
                    <strong className="text-xs text-[#15221b]">{pack.name}</strong>
                    <div className="mt-1 text-[11px] text-[#718078]">{pack.aiRequests.toLocaleString()} requests · {pack.aiTokens.toLocaleString()} tokens</div>
                    <div className="mt-2 text-base font-extrabold font-mono-num text-[#16834b]">{formatMoneyMinor(pack.priceMinor, pack.currency)}</div>
                  </div>
                  <button type="button" onClick={() => void handleBuyAiCredits(pack)} disabled={buyingPackId !== null}
                    className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#16834b] hover:bg-[#116d3e] px-3 py-2 text-[11px] font-bold text-white disabled:opacity-50">
                    <CreditCard className="h-3.5 w-3.5"/>
                    {buyingPackId === pack.id ? 'Opening…' : 'Buy top-up'}
                  </button>
                </article>
              ))}
            </div>
          ) : (
            <p className="m-0 py-2 text-xs text-[#718078]">Additional AI packs are not available for this workspace.</p>
          )}
          <p className="mt-3 mb-0 text-[10px] leading-5 text-[#829087]">Use extra AI credits for important work only. Manual entry, uploads, editing and regular workspace operations do not consume AI credits.</p>
        </section>
      )}

      {/* Hero AI Prompt Card */}
      <div
        className="rounded-[15px] p-5 md:p-6 text-white mb-5"
        style={{ background: 'linear-gradient(120deg, #102a1c, #1b5835)' }}
      >
        <div className="flex items-start justify-between gap-4">
          <div className="flex-1 min-w-0">
            <div className="text-[10px] uppercase tracking-[0.14em] text-[#80dfa8] font-extrabold">
              CENTRAL INTELLIGENCE / {scopeLabel}
            </div>
            <h2 className="text-xl font-bold mt-1 mb-1.5 text-white">What should we grow today?</h2>
            <p className="text-xs text-[#c2d9ca] max-w-2xl m-0">
              DSP AI reads only the authorized tenant context, prepares drafts or strategies, and routes high-impact actions through your workspace approval rules.
            </p>
          </div>
          <div className="hidden sm:flex w-[64px] h-[64px] rounded-full border border-[#5fa77b] bg-white/10 items-center justify-center shrink-0">
            <Sparkles className="w-7 h-7 text-[#80dfa8]" />
          </div>
        </div>

        <form onSubmit={handleRunOrchestrator} className="mt-4 space-y-2.5">
          <div className="flex flex-col sm:flex-row gap-2.5">
            <select
              value={selectedAgent}
              onChange={(e) => setSelectedAgent(e.target.value)}
              className="border border-[#4b7359] bg-[#173d28] text-white rounded-[9px] px-3 py-2.5 text-xs outline-none cursor-pointer"
            >
              {agents.map((ag) => (
                <option key={ag.key} value={ag.key}>
                  {ag.name}
                </option>
              ))}
            </select>
            <input
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              disabled={!canUseAi || running}
              placeholder="e.g. Review open pipeline deals and draft the top 3 follow-up priorities…"
              className="flex-1 min-w-0 border border-[#4b7359] bg-[#173d28] text-white placeholder:text-[#a6c3b0] rounded-[9px] px-3.5 py-2.5 text-xs outline-none focus:border-[#80dfa8]"
            />
            <button
              type="submit"
              disabled={!canUseAi || running || !prompt.trim()}
              className="px-4 py-2.5 rounded-[9px] bg-[#42c67b] hover:bg-[#35b26b] text-[#0b2b18] text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap"
            >
              {running ? 'Thinking...' : 'Ask DSP AI'}
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>
          {errorMsg && (
            <div className="p-2.5 rounded-lg bg-[#fff0f0] text-[#b34848] text-xs font-medium">
              {errorMsg}
            </div>
          )}
        </form>
      </div>

      {latestResult && (
        <div className="bg-white border border-[#9bd4b1] rounded-[13px] p-4 mb-5 shadow-[0_10px_35px_rgba(23,49,34,0.06)]">
          <div className="flex items-center justify-between gap-2 mb-2">
            <div className="flex items-center gap-2">
              <StatusLabel label={`Agent: ${latestResult.agentKey}`} tone="success" />
              <span className="text-[11px] text-[#718078] font-mono-num">
                Model: {latestResult.modelUsed}
              </span>
            </div>
            {latestResult.proposedAction?.requiresApproval && (
              <StatusLabel label="Approval queued" tone="warning" />
            )}
          </div>
          <div className="text-xs text-[#15221b] whitespace-pre-wrap leading-relaxed">
            {latestResult.responseText}
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 mb-5">
        <StatCard
          label="AI executions"
          value={executions.length}
          detail="Audit-logged in workspace"
          icon={<Sparkles className="w-4 h-4" />}
        />
        <StatCard
          label="Specialist agents"
          value={agents.length}
          detail="Role & tenant scoped"
          icon={<Cpu className="w-4 h-4" />}
        />
        <StatCard
          label="Approval requests"
          value={pendingApprovalCount}
          detail="Awaiting human review"
          icon={<Clock className="w-4 h-4" />}
          tone={pendingApprovalCount > 0 ? 'warning' : 'default'}
        />
        <StatCard
          label="Autonomy posture"
          value={activeOrganization?.autonomyMode.replace(/_/g, ' ') || 'Draft & approve'}
          detail="Server-enforced policy"
          icon={<RefreshCw className="w-4 h-4" />}
        />
      </div>

      {/* Specialist Agents Grid */}
      <div className="bg-white border border-[#e6ece8] rounded-[13px] p-4 mb-4">
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-[14px] font-bold text-[#15221b] m-0">Specialist AI agents</h3>
          <span className="text-[11px] text-[#718078]">Select an agent to route your prompt</span>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
          {agents.map((ag) => {
            const isSelected = selectedAgent === ag.key;
            return (
              <div
                key={ag.key}
                onClick={() => setSelectedAgent(ag.key)}
                className={`border rounded-[11px] p-3.5 cursor-pointer transition-colors ${
                  isSelected
                    ? 'border-[#16834b] bg-[#f5fbf7]'
                    : 'border-[#e6ece8] bg-white hover:bg-[#fafcfb]'
                }`}
              >
                <div className="flex items-center justify-between mb-2">
                  <div className="w-8 h-8 rounded-[9px] bg-[#eaf5ee] text-[#16834b] flex items-center justify-center">
                    <Sparkles className="w-4 h-4" />
                  </div>
                  <StatusLabel
                    label={ag.approvalGated ? 'Approval gated' : 'Enabled'}
                    tone={ag.approvalGated ? 'warning' : 'success'}
                  />
                </div>
                <strong className="text-xs text-[#15221b] block mb-1">{ag.name}</strong>
                <p className="text-[11px] text-[#718078] m-0 leading-snug">{ag.scope}</p>
              </div>
            );
          })}
        </div>
      </div>

      {/* Execution History + Autonomy Policy */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-white border border-[#e6ece8] rounded-[13px] p-4">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-[14px] font-bold text-[#15221b] m-0">Recent AI executions</h3>
            <StatusLabel label="Audit logged" tone="neutral" />
          </div>
          {executions.length === 0 ? (
            <p className="text-xs text-[#718078] py-4">
              No AI executions yet in this workspace. Ask DSP AI above to begin.
            </p>
          ) : (
            <div className="divide-y divide-[#eff3f0]">
              {executions.slice(0, 5).map((ex) => (
                <div key={ex.id} className="py-2.5 flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <strong className="text-xs text-[#15221b] block truncate">
                      {ex.promptSummary}
                    </strong>
                    <span className="text-[11px] text-[#718078]">
                      {ex.agentKey} · {ex.userName} · <span className="font-mono-num">{ex.modelUsed}</span>
                    </span>
                  </div>
                  <StatusLabel
                    label={ex.approvalStatus.replace('_', ' ')}
                    tone={ex.approvalStatus === 'pending' ? 'warning' : 'success'}
                  />
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="bg-white border border-[#e6ece8] rounded-[13px] p-4">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-[14px] font-bold text-[#15221b] m-0">Autonomy policy</h3>
            <StatusLabel label="Controlled" tone="success" />
          </div>
          <div className="divide-y divide-[#eef2ef] text-xs">
            <div className="py-2.5 flex justify-between">
              <span className="text-[#52635a]">Read & analyze authorized tenant data</span>
              <strong className="text-[#16834b]">Allowed</strong>
            </div>
            <div className="py-2.5 flex justify-between">
              <span className="text-[#52635a]">Draft copy, replies, and playbooks</span>
              <strong className="text-[#16834b]">Allowed</strong>
            </div>
            <div className="py-2.5 flex justify-between">
              <span className="text-[#52635a]">Publish social posts & bulk campaigns</span>
              <strong className="text-[#a96a12]">Approval required</strong>
            </div>
            <div className="py-2.5 flex justify-between">
              <span className="text-[#52635a]">Launch ads or change budgets</span>
              <strong className="text-[#a96a12]">Approval required</strong>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
