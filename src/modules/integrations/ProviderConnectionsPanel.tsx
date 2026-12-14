import React, { useEffect, useState } from 'react';
import { Activity, ArrowUpRight, CheckCircle2, Facebook, Instagram, Mail, MessageCircle, RefreshCw, ShieldCheck, Sparkles, Unplug } from 'lucide-react';
import { apiRequest } from '../../services/apiClient';

type Connection = {
  id: string;
  provider_key: string;
  category: string;
  status: string;
  account_label: string | null;
  granted_scopes?: string[];
  last_synced_at?: string | null;
};

type Props = {
  area: 'social' | 'crm';
  organizationId: string;
  canManage: boolean;
  showToast: (message: string) => void;
};

declare global {
  interface Window {
    FB?: {
      init: (options: Record<string, unknown>) => void;
      login: (callback: (response: any) => void, options: Record<string, unknown>) => void;
    };
  }
}

const providerMeta = {
  meta_social: { title: 'Meta social publishing', description: 'Facebook Pages and Instagram Professional accounts', icon: 'meta' },
  whatsapp_business: { title: 'WhatsApp Business', description: 'Business messaging, inbox sync and customer conversations', icon: 'whatsapp' },
  resend: { title: 'Resend email', description: 'Campaign delivery, transactional email and delivery events', icon: 'email' },
};

export const ProviderConnectionsPanel: React.FC<Props> = ({ area, organizationId, canManage, showToast }) => {
  const [connections, setConnections] = useState<Connection[]>([]);
  const [configuration, setConfiguration] = useState({ metaSocial: false, whatsapp: false, resend: true });
  const [loading, setLoading] = useState(false);
  const [apiKey, setApiKey] = useState('');
  const [showResendForm, setShowResendForm] = useState(false);
  const [savingResend, setSavingResend] = useState(false);
  const [connectingMeta, setConnectingMeta] = useState(false);

  const load = async () => {
    if (!organizationId || organizationId === 'all') return;
    setLoading(true);
    try {
      const result = await apiRequest<{ connections: Connection[]; configuration: typeof configuration }>(
        '/api/provider-connections',
        { headers: { 'X-Organization-Id': organizationId } }
      );
      setConnections(result.connections || []);
      setConfiguration(result.configuration || configuration);
    } catch (error: any) {
      showToast(error?.message || 'Unable to load provider connections.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void load(); }, [organizationId]);

  const connected = (key: string) => connections.find((item) => item.provider_key === key && item.status === 'connected');

  const connectResend = async (event: React.FormEvent) => {
    event.preventDefault();
    setSavingResend(true);
    try {
      const result = await apiRequest<{ connected: boolean; verifiedDomains: string[] }>(
        '/api/integrations/resend/connect',
        { method: 'POST', headers: { 'X-Organization-Id': organizationId }, body: JSON.stringify({ apiKey }) }
      );
      setApiKey('');
      setShowResendForm(false);
      showToast(result.verifiedDomains.length ? `Resend connected · ${result.verifiedDomains.length} verified domain(s).` : 'Resend connected. Verify a sending domain before sending campaigns.');
      await load();
    } catch (error: any) {
      showToast(error?.message || 'Resend connection failed.');
    } finally {
      setSavingResend(false);
    }
  };

  const startMeta = async (provider: 'social' | 'whatsapp') => {
    const isReady = provider === 'social' ? configuration.metaSocial : configuration.whatsapp;
    if (!isReady) {
      showToast('Meta configuration is not yet available on the server. The administrator needs to add the matching configuration ID.');
      return;
    }
    setConnectingMeta(true);
    try {
      const sdk = await new Promise<void>((resolve, reject) => {
        if (window.FB) return resolve();
        const existing = document.querySelector('script[data-meta-sdk="true"]');
        if (existing) {
          const timer = window.setInterval(() => { if (window.FB) { window.clearInterval(timer); resolve(); } }, 100);
          window.setTimeout(() => { window.clearInterval(timer); reject(new Error('Meta SDK did not load.')); }, 10000);
          return;
        }
        const script = document.createElement('script');
        script.src = 'https://connect.facebook.net/en_US/sdk.js';
        script.async = true;
        script.defer = true;
        script.crossOrigin = 'anonymous';
        script.dataset.metaSdk = 'true';
        script.onload = () => resolve();
        script.onerror = () => reject(new Error('Unable to load Meta login.'));
        document.head.appendChild(script);
      });
      void sdk;
      const cfg = await apiRequest<{ appId: string; socialConfigId: string; whatsappConfigId: string }>(
        '/api/provider-connections/meta-config',
        { headers: { 'X-Organization-Id': organizationId } }
      );
      window.FB?.init({ appId: cfg.appId, cookie: true, xfbml: false, version: 'v24.0' });
      let signupSessionInfo: Record<string, unknown> | null = null;
      const captureSignup = (event: MessageEvent) => {
        if (event.origin !== 'https://www.facebook.com' || typeof event.data !== 'string') return;
        try {
          const message = JSON.parse(event.data);
          if (message?.type === 'WA_EMBEDDED_SIGNUP' && message?.data && typeof message.data === 'object') {
            signupSessionInfo = message.data as Record<string, unknown>;
          }
        } catch { /* Ignore unrelated Meta SDK messages. */ }
      };
      if (provider === 'whatsapp') window.addEventListener('message', captureSignup);
      window.FB?.login((response: any) => {
        setConnectingMeta(false);
        if (!response?.authResponse?.code) {
          window.removeEventListener('message', captureSignup);
          showToast('Meta authorization was cancelled or did not return an authorization code.');
          return;
        }
        showToast('Meta authorization code received. Finalizing the secure connection…');
        window.setTimeout(() => {
          window.removeEventListener('message', captureSignup);
          void apiRequest('/api/integrations/meta/' + provider + '/complete', {
            method: 'POST',
            headers: { 'X-Organization-Id': organizationId },
            body: JSON.stringify({ code: response.authResponse.code, sessionInfo: signupSessionInfo }),
          }).then(async () => {
            showToast(provider === 'social' ? 'Meta social account connected.' : 'WhatsApp Business connected.');
            await load();
          }).catch((error: any) => showToast(error?.message || 'Meta connection could not be completed.'));
        }, provider === 'whatsapp' ? 650 : 0);
      }, {
        config_id: provider === 'social' ? cfg.socialConfigId : cfg.whatsappConfigId,
        response_type: 'code',
        override_default_response_type: true,
        extras: provider === 'whatsapp' ? { sessionInfoVersion: 3 } : {},
      });
    } catch (error: any) {
      setConnectingMeta(false);
      showToast(error?.message || 'Unable to start Meta authorization.');
    }
  };

  if (organizationId === 'all') {
    return <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-800">Choose an individual workspace to manage its provider connections.</div>;
  }

  const items = area === 'social'
    ? [{ key: 'meta_social', title: providerMeta.meta_social.title, description: providerMeta.meta_social.description, icon: 'meta' }]
    : [
        { key: 'whatsapp_business', title: providerMeta.whatsapp_business.title, description: providerMeta.whatsapp_business.description, icon: 'whatsapp' },
        { key: 'resend', title: providerMeta.resend.title, description: providerMeta.resend.description, icon: 'email' },
      ];

  const iconFor = (icon: string) => icon === 'whatsapp' ? <MessageCircle className="h-5 w-5" /> : icon === 'email' ? <Mail className="h-5 w-5" /> : <><Facebook className="h-5 w-5" /><Instagram className="h-4 w-4 -ml-1" /></>;

  return (
    <section className="relative mb-6 overflow-hidden rounded-2xl border border-[#e4ebe6] bg-white shadow-[0_16px_50px_rgba(17,45,29,.06)]">
      <div className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-[#16834b] via-[#55b88a] to-[#d6efe0]" />
      <div className="flex flex-col gap-3 border-b border-[#edf2ee] px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-[.16em] text-[#16834b]"><Sparkles className="h-3.5 w-3.5" /> Connected workspace</div>
          <h3 className="mt-1 text-[15px] font-bold tracking-tight text-[#17271d]">{area === 'social' ? 'Publishing destinations' : 'Customer communication'}</h3>
          <p className="mt-1 text-xs text-[#75847a]">{area === 'social' ? 'Connect the channels your team publishes to.' : 'Bring messaging and email delivery into one workspace.'}</p>
        </div>
        <button onClick={() => void load()} disabled={loading} className="inline-flex items-center justify-center gap-2 rounded-xl border border-[#e1e9e3] px-3 py-2 text-xs font-semibold text-[#43564a] transition hover:bg-[#f7faf8] disabled:opacity-50">
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh status
        </button>
      </div>
      <div className={`grid gap-3 p-4 ${items.length === 1 ? 'grid-cols-1' : 'grid-cols-1 lg:grid-cols-2'}`}>
        {items.map((item) => {
          const connection = connected(item.key);
          const isResend = item.key === 'resend';
          const configured = isResend || (item.key === 'meta_social' ? configuration.metaSocial : configuration.whatsapp);
          return (
            <article key={item.key} className="group rounded-xl border border-[#e9efeb] bg-[#fbfdfb] p-4 transition hover:border-[#cbded1] hover:shadow-[0_8px_24px_rgba(25,70,42,.06)]">
              <div className="flex items-start justify-between gap-3">
                <div className="flex h-10 w-10 items-center justify-center gap-0.5 rounded-xl bg-[#edf5ef] text-[#1b7043]">{iconFor(item.icon)}</div>
                <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[10px] font-bold ${connection ? 'bg-emerald-50 text-emerald-700' : 'bg-[#f2f4f2] text-[#78847b]'}`}>
                  <span className={`h-1.5 w-1.5 rounded-full ${connection ? 'bg-emerald-500' : 'bg-[#aab4ad]'}`} /> {connection ? 'Connected' : 'Not connected'}
                </span>
              </div>
              <h4 className="mt-3 text-sm font-bold text-[#1b2b20]">{item.title}</h4>
              <p className="mt-1 min-h-8 text-xs leading-5 text-[#78867d]">{item.description}</p>
              {connection && <div className="mt-3 flex items-center gap-2 rounded-lg border border-emerald-100 bg-emerald-50/70 px-3 py-2 text-[11px] text-emerald-800"><CheckCircle2 className="h-3.5 w-3.5 shrink-0" /><span className="truncate">{connection.account_label || 'Provider connected'}</span></div>}
              {!connection && <div className="mt-3 flex items-center gap-2 rounded-lg border border-[#e9efeb] bg-white px-3 py-2 text-[11px] text-[#77857b]"><ShieldCheck className="h-3.5 w-3.5 shrink-0" /> Credentials are stored server-side</div>}
              {isResend && showResendForm && <form onSubmit={connectResend} className="mt-3 space-y-2">
                <label className="block text-[10px] font-bold uppercase tracking-wide text-[#65746a]">Resend API key</label>
                <input type="password" autoComplete="off" value={apiKey} onChange={(e) => setApiKey(e.target.value)} placeholder="re_••••••••••••••••" className="w-full rounded-lg border border-[#dce6df] bg-white px-3 py-2.5 text-xs outline-none focus:border-[#16834b]" />
                <p className="text-[10px] leading-4 text-[#829087]">The key is verified with Resend and stored in the encrypted server-side vault. It is never returned to the browser.</p>
                <div className="flex gap-2"><button type="submit" disabled={!apiKey || savingResend} className="rounded-lg bg-[#16834b] px-3 py-2 text-[11px] font-bold text-white disabled:opacity-50">{savingResend ? 'Verifying…' : 'Verify & connect'}</button><button type="button" onClick={() => { setShowResendForm(false); setApiKey(''); }} className="rounded-lg border border-[#e1e9e3] px-3 py-2 text-[11px] font-semibold text-[#59695f]">Cancel</button></div>
              </form>}
              {!isResend && !connection && <p className="mt-3 text-[10px] leading-4 text-[#89958d]">{configured ? 'Meta Login for Business configuration detected.' : 'Meta configuration ID must be added to the server environment.'}</p>}
              <div className="mt-4 flex flex-wrap items-center gap-2">
                {isResend ? <button onClick={() => setShowResendForm((v) => !v)} disabled={!canManage} className="inline-flex items-center gap-1.5 rounded-lg bg-[#172d20] px-3 py-2 text-[11px] font-bold text-white transition hover:bg-[#244b34] disabled:opacity-40">{connection ? 'Update connection' : 'Connect Resend'} <ArrowUpRight className="h-3.5 w-3.5" /></button> : <button onClick={() => void startMeta(item.key === 'meta_social' ? 'social' : 'whatsapp')} disabled={!canManage || connectingMeta || !configured} className="inline-flex items-center gap-1.5 rounded-lg bg-[#1877f2] px-3 py-2 text-[11px] font-bold text-white transition hover:bg-[#1266d6] disabled:opacity-40">{connectingMeta ? 'Opening Meta…' : connection ? 'Reconnect account' : 'Connect with Meta'} <ArrowUpRight className="h-3.5 w-3.5" /></button>}
                {connection && <span className="inline-flex items-center gap-1 text-[10px] text-[#839087]"><Activity className="h-3 w-3" /> {connection.last_synced_at ? `Updated ${new Date(connection.last_synced_at).toLocaleDateString()}` : 'Status synced'}</span>}
              </div>
            </article>
          );
        })}
      </div>
      <div className="flex items-center gap-2 border-t border-[#edf2ee] bg-[#fafcfb] px-5 py-3 text-[10px] text-[#7c8a80]"><ShieldCheck className="h-3.5 w-3.5 text-[#16834b]" /> Workspace-isolated connections · Encrypted credentials · Role-based access</div>
    </section>
  );
};
