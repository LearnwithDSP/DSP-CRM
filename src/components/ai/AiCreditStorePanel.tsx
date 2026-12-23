import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Coins, Loader2, RefreshCw, ShieldCheck, Sparkles, Zap } from 'lucide-react';
import { useApp } from '../../contexts/AppContext';
import { apiRequest, formatMoneyMinor } from '../../services/apiClient';

type AiCreditPack = {
  id: string;
  pack_key: string;
  name: string;
  description: string;
  ai_requests: number;
  ai_tokens: number;
  price_minor: number;
  currency: string;
};

type AiCreditWallet = {
  available_ai_requests: number;
  available_ai_tokens: number;
  total_ai_requests_purchased: number;
  total_ai_tokens_purchased: number;
};

export const AiCreditStorePanel: React.FC<{ compact?: boolean; refreshKey?: number }> = ({
  compact = false,
  refreshKey = 0,
}) => {
  const { activeOrgId, activeOrganization, hasPermission, showToast } = useApp();
  const [packs, setPacks] = useState<AiCreditPack[]>([]);
  const [wallet, setWallet] = useState<AiCreditWallet>({
    available_ai_requests: 0,
    available_ai_tokens: 0,
    total_ai_requests_purchased: 0,
    total_ai_tokens_purchased: 0,
  });
  const [loading, setLoading] = useState(true);
  const [purchasing, setPurchasing] = useState<string | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    if (!activeOrgId || activeOrgId === 'all') {
      setPacks([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError('');
    try {
      const result = await apiRequest<{ packs: AiCreditPack[]; wallet: AiCreditWallet }>(
        '/api/billing/ai-credits',
        { headers: { 'X-Organization-Id': activeOrgId } }
      );
      setPacks(result.packs || []);
      setWallet(result.wallet || {
        available_ai_requests: 0,
        available_ai_tokens: 0,
        total_ai_requests_purchased: 0,
        total_ai_tokens_purchased: 0,
      });
    } catch (err: any) {
      setError(err?.message || 'Unable to load AI credit packs.');
    } finally {
      setLoading(false);
    }
  }, [activeOrgId]);

  useEffect(() => { void load(); }, [load, refreshKey]);

  const purchase = async (pack: AiCreditPack) => {
    if (!hasPermission('ai.use') && !hasPermission('content.write')) {
      setError('Your workspace role does not allow AI credit purchases.');
      return;
    }
    if (!activeOrgId || activeOrgId === 'all') {
      setError('Select one workspace before purchasing AI credits.');
      return;
    }
    setPurchasing(pack.pack_key);
    setError('');
    try {
      const result = await apiRequest<{ authorizationUrl: string; reference: string }>(
        '/api/billing/ai-credits/initialize',
        {
          method: 'POST',
          headers: { 'X-Organization-Id': activeOrgId },
          body: JSON.stringify({ organizationId: activeOrgId, packKey: pack.pack_key }),
        }
      );
      if (!result.authorizationUrl || !result.authorizationUrl.startsWith('https://')) {
        throw new Error('Paystack did not return a secure checkout URL.');
      }
      showToast('Opening secure checkout for AI credits…');
      window.location.assign(result.authorizationUrl);
    } catch (err: any) {
      setError(err?.message || 'Unable to start AI credit checkout.');
      setPurchasing(null);
    }
  };

  const cardClass = 'rounded-2xl border border-[#e4ebe6] bg-white p-4 shadow-[0_8px_26px_rgba(20,48,31,0.045)]';
  const number = (v: number) => Number(v || 0).toLocaleString('en-US');

  return (
    <section className={compact ? 'space-y-3' : 'space-y-4'}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-[#17683c]">
            <Coins className="h-4 w-4" />
            <span className="text-[11px] font-bold uppercase tracking-[0.12em]">AI credit wallet</span>
          </div>
          <h2 className="mt-1 text-lg font-bold tracking-tight text-[#17251d]">Top up when you need more AI</h2>
          <p className="mt-1 max-w-2xl text-xs leading-5 text-[#65746b]">
            Included package allowances are used first. Purchased credits cover eligible AI requests and tokens after your included allowance is reached.
          </p>
        </div>
        <button type="button" onClick={() => void load()} disabled={loading} className="inline-flex items-center gap-1.5 rounded-lg border border-[#dfe8e2] bg-white px-3 py-2 text-xs font-semibold text-[#425248] hover:bg-[#f7faf8] disabled:opacity-50">
          <RefreshCw className={'h-3.5 w-3.5 ' + (loading ? 'animate-spin' : '')} /> Refresh
        </button>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className={cardClass}>
          <div className="text-[11px] font-semibold text-[#728077]">Available additional AI requests</div>
          <div className="mt-1 text-2xl font-bold tracking-tight text-[#17251d] tabular-nums">{loading ? '—' : number(wallet.available_ai_requests)}</div>
          <div className="mt-1 text-[11px] text-[#16834b]">Purchased workspace balance</div>
        </div>
        <div className={cardClass}>
          <div className="text-[11px] font-semibold text-[#728077]">Available additional AI tokens</div>
          <div className="mt-1 text-2xl font-bold tracking-tight text-[#17251d] tabular-nums">{loading ? '—' : number(wallet.available_ai_tokens)}</div>
          <div className="mt-1 text-[11px] text-[#16834b]">Purchased processing allowance</div>
        </div>
      </div>

      {error && <div role="alert" className="rounded-xl border border-[#f0d1d1] bg-[#fff7f7] px-3 py-2.5 text-xs text-[#a13636]">{error}</div>}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {loading && packs.length === 0 ? (
          <div className="col-span-full flex items-center gap-2 rounded-xl border border-dashed border-[#dce7df] bg-[#fbfdfb] p-5 text-xs text-[#718078]">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading available AI credit packs…
          </div>
        ) : packs.map((pack, index) => (
          <article key={pack.id} className={'rounded-2xl border bg-white shadow-[0_8px_26px_rgba(20,48,31,0.045)] ' + (compact ? 'p-3' : 'p-4') + ' ' + (index === 1 ? 'border-[#9acdad] ring-1 ring-[#e2f2e7]' : 'border-[#e4ebe6]')}>
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-bold text-[#18281e]">{pack.name}</span>
              {index === 1 && <span className="rounded-full bg-[#eaf5ee] px-2 py-1 text-[9px] font-bold uppercase tracking-wide text-[#17683c]">Popular</span>}
            </div>
            <p className="mt-1 min-h-[34px] text-[11px] leading-4 text-[#718078]">{pack.description}</p>
            <div className="mt-3 space-y-2 rounded-xl bg-[#f7faf8] p-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#33453a]"><Zap className="h-3.5 w-3.5 text-[#16834b]" /> {number(pack.ai_requests)} AI requests</div>
              <div className="flex items-center gap-2 text-xs font-semibold text-[#33453a]"><Sparkles className="h-3.5 w-3.5 text-[#16834b]" /> {number(pack.ai_tokens)} AI tokens</div>
            </div>
            <div className="mt-3 text-xl font-extrabold tracking-tight text-[#17251d]">{formatMoneyMinor(pack.price_minor, pack.currency as any)}</div>
            <button type="button" onClick={() => void purchase(pack)} disabled={Boolean(purchasing) || loading || !hasPermission('ai.use')} className="mt-3 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#16834b] px-3 py-2.5 text-xs font-bold text-white transition hover:bg-[#116d3e] disabled:cursor-not-allowed disabled:opacity-55">
              {purchasing === pack.pack_key ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
              {purchasing === pack.pack_key ? 'Opening checkout…' : 'Buy AI credits'}
            </button>
          </article>
        ))}
      </div>

      <div className="flex items-start gap-2 rounded-xl border border-[#e3ece6] bg-[#f7faf8] p-3">
        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#16834b]" />
        <p className="m-0 text-[10px] leading-4 text-[#65746b]">
          Credits are added only after Paystack confirms payment. They belong to {activeOrganization?.name || 'this workspace'} and are shared according to workspace permissions. Manual platform operations do not consume AI credits.
        </p>
      </div>
    </section>
  );
};
