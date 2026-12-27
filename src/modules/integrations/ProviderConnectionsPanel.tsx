import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  Facebook,
  Instagram,
  Mail,
  Video,
  MessageCircle,
  RefreshCw,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { apiRequest } from '../../services/apiClient';
import { useApp } from '../../contexts/AppContext';

type Connection = {
  id?: string;
  provider_key: string;
  category: string;
  status: string;
  account_label: string | null;
  granted_scopes?: string[];
  last_synced_at?: string | null;
  error_detail?: string | null;
};

type Props = {
  area: 'social' | 'crm';
  organizationId: string;
  canManage: boolean;
  showToast: (message: string) => void;
};

const providerMeta = {
  meta_social: {
    title: 'Meta social publishing',
    description: 'Facebook Pages and Instagram Professional accounts',
    icon: 'meta',
  },
  tiktok_social: {
    title: 'TikTok publishing',
    description: 'Connect your TikTok profile to authorize video publishing and uploads.',
    icon: 'tiktok',
  },
  whatsapp_business: {
    title: 'WhatsApp Business',
    description: 'Business messaging, inbox sync and customer conversations',
    icon: 'whatsapp',
  },
  resend: {
    title: 'Resend email',
    description: 'Connect your own Resend account to send email from your verified domain.',
    icon: 'email',
  },
};

export const ProviderConnectionsPanel: React.FC<Props> = ({
  area,
  organizationId,
  canManage,
  showToast,
}) => {
  const { metaOAuthNotice, dismissMetaOAuthNotice, hasPermission } = useApp();
  const canViewConnections =
    canManage || hasPermission('integrations.read') || hasPermission('integrations.write');
  const canManageEmailProfile = hasPermission('crm.write');
  const [connections, setConnections] = useState<Connection[]>([]);
  const [configuration, setConfiguration] = useState<{
    metaSocial: boolean;
    whatsapp: boolean;
    resend: boolean;
    tiktokSocial?: boolean;
    tiktokRedirectUri?: string | null;
    redirectUri?: string | null;
    configError?: string | null;
  }>({ metaSocial: false, whatsapp: false, resend: true, tiktokSocial: false, tiktokRedirectUri: null, redirectUri: null, configError: null });
  const [loading, setLoading] = useState(false);
  const [emailConfig, setEmailConfig] = useState<any>({
    profile: null,
    platform: { configured: false },
    usage: { sent: 0, reserved: 0, failed: 0 },
  });
  const [senderName, setSenderName] = useState('');
  const [senderLocalPart, setSenderLocalPart] = useState('');
  const [replyToEmail, setReplyToEmail] = useState('');
  const [savingSender, setSavingSender] = useState(false);
  const [resendApiKey, setResendApiKey] = useState('');
  const [resendDomain, setResendDomain] = useState('');
  const [resendConnection, setResendConnection] = useState<{connected:boolean;sendingDomain:string|null}>({connected:false,sendingDomain:null});
  const [savingResend, setSavingResend] = useState(false);
  const [connectingProvider, setConnectingProvider] = useState<'social' | 'whatsapp' | 'tiktok' | null>(null);
  const [oauthError, setOauthError] = useState<string | null>(null);
  const tiktokPopupRef = useRef<Window | null>(null);
  const [disconnectingProvider, setDisconnectingProvider] = useState<'meta_social' | 'tiktok_social' | null>(null);
  const tiktokPopupPollRef = useRef<number | null>(null);

  const stopTikTokPopupPolling = () => {
    if (tiktokPopupPollRef.current !== null) {
      window.clearInterval(tiktokPopupPollRef.current);
      tiktokPopupPollRef.current = null;
    }
  };

  const load = async () => {
    if (!organizationId || organizationId === 'all') return;
    if (!canViewConnections && !(area === 'crm' && canManageEmailProfile)) return;
    setLoading(true);
    try {
      if (canViewConnections) {
        const result = await apiRequest<{
          connections: Connection[];
          configuration: typeof configuration;
        }>('/api/provider-connections', { headers: { 'X-Organization-Id': organizationId } });
        let externalConnections: Connection[] = [];
        let externalConfiguration: { tiktokSocial?: boolean; tiktokRedirectUri?: string | null } = {};
        if (area === 'social') {
          const external = await apiRequest<{
            connections: Connection[];
            configuration?: { tiktokSocial?: boolean; tiktokRedirectUri?: string | null };
          }>('/api/integrations/external/status', { headers: { 'X-Organization-Id': organizationId } });
          externalConnections = (external.connections || []).filter((item) => item.provider_key === 'tiktok_social');
          externalConfiguration = external.configuration || {};
        }
        setConnections([
          ...(result.connections || []).filter((item) => item.provider_key !== 'resend'),
          ...externalConnections,
        ]);
        setConfiguration({ ...(result.configuration || configuration), ...externalConfiguration });
      }
      if (area === 'crm' && canManageEmailProfile) {
        const [email, resend] = await Promise.all([
          apiRequest<any>('/api/email/sender-profile', { headers: { 'X-Organization-Id': organizationId } }),
          apiRequest<any>('/api/email/resend-connection'),
        ]);
        setEmailConfig(email);
        setSenderName(email.profile?.sender_name || '');
        setSenderLocalPart(email.profile?.sender_email?.split('@')[0] || '');
        setReplyToEmail(email.profile?.reply_to_email || '');
        setResendConnection({connected:Boolean(resend.connected),sendingDomain:resend.sendingDomain||null});
        setResendDomain(resend.sendingDomain||'');
      }
    } catch (error: any) {
      showToast(error?.message || 'Unable to load provider connections.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [organizationId, canViewConnections, canManageEmailProfile]);

  useEffect(() => {
    const handleOAuthMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (event.source !== tiktokPopupRef.current) return;
      const result = event.data;
      if (result?.type !== 'dsp-smart-oauth-result' || result.provider !== 'tiktok_social') return;

      stopTikTokPopupPolling();
      tiktokPopupRef.current = null;
      setConnectingProvider(null);
      if (result.status === 'connected') {
        showToast('TikTok account connected successfully.');
        void load();
      } else {
        const message = typeof result.message === 'string' ? result.message : 'TikTok connection was not completed.';
        setOauthError(message);
        showToast(message);
      }
    };

    window.addEventListener('message', handleOAuthMessage);
    return () => {
      window.removeEventListener('message', handleOAuthMessage);
      stopTikTokPopupPolling();
    };
  }, [organizationId, canViewConnections, canManageEmailProfile, area, showToast]);

  const connectionFor = (key: string) =>
    connections.find((item) => item.provider_key === key);

  const saveSenderProfile = async (event: React.FormEvent) => {
    event.preventDefault();
    setSavingSender(true);
    try {
      await apiRequest('/api/email/sender-profile', {
        method: 'PUT',
        headers: { 'X-Organization-Id': organizationId },
        body: JSON.stringify({ senderName, senderLocalPart, replyToEmail }),
      });
      showToast('Organisation email sender identity saved.');
      await load();
    } catch (error: any) {
      showToast(error?.message || 'Unable to save sender identity.');
    } finally {
      setSavingSender(false);
    }
  };

  const saveResendConnection = async (event: React.FormEvent) => {
    event.preventDefault();
    setSavingResend(true);
    try {
      const result = await apiRequest<any>('/api/email/resend-connection', {
        method: 'PUT',
        body: JSON.stringify({ apiKey: resendApiKey, sendingDomain: resendDomain }),
      });
      setResendApiKey('');
      setResendConnection({connected:Boolean(result.connected),sendingDomain:result.sendingDomain||null});
      showToast(`Your Resend account is connected for ${result.sendingDomain}.`);
      await load();
    } catch (error:any) {
      showToast(error?.message || 'Unable to connect your Resend account.');
    } finally {
      setSavingResend(false);
    }
  };

  const startTikTok = async () => {
    if (connectingProvider) return;
    if (!configuration.tiktokSocial) {
      const msg = 'TikTok is not ready: configure TIKTOK_CLIENT_KEY and TIKTOK_CLIENT_SECRET in the server environment, then register the callback URL shown on this card in your TikTok developer app.';
      setOauthError(msg);
      showToast(msg);
      return;
    }

    setConnectingProvider('tiktok');
    setOauthError(null);
    let popup: Window | null = null;
    try {
      // Open synchronously from the button click so the browser does not block the OAuth popup.
      popup = window.open('about:blank', 'dsp-smart-tiktok-oauth', 'popup,width=560,height=760');
      if (!popup) throw new Error('Please allow pop-ups for DSP SMART, then try connecting TikTok again.');
      tiktokPopupRef.current = popup;
      stopTikTokPopupPolling();
      tiktokPopupPollRef.current = window.setInterval(() => {
        const currentPopup = tiktokPopupRef.current;
        if (!currentPopup || !currentPopup.closed) return;
        stopTikTokPopupPolling();
        tiktokPopupRef.current = null;
        setConnectingProvider(null);
        showToast('TikTok authorization finished. Refreshing the connected account status.');
        void load();
      }, 500);

      const start = await apiRequest<{ authorizationUrl: string }>('/api/integrations/tiktok_social/oauth/start', {
        headers: { 'X-Organization-Id': organizationId },
      });
      if (!start.authorizationUrl || !start.authorizationUrl.startsWith('https://www.tiktok.com/v2/auth/authorize/')) {
        throw new Error('TikTok returned an invalid authorization destination.');
      }
      popup.location.href = start.authorizationUrl;
      popup.focus();
    } catch (error: any) {
      stopTikTokPopupPolling();
      if (popup && !popup.closed) popup.close();
      tiktokPopupRef.current = null;
      const msg = error?.message || 'Unable to start TikTok authorization.';
      setOauthError(msg);
      showToast(msg);
      setConnectingProvider(null);
    }
  };

  const disconnectSocial = async (provider: 'meta_social' | 'tiktok_social') => {
    if (!canManage || disconnectingProvider) return;
    const providerLabel = provider === 'meta_social' ? 'Facebook and Instagram' : 'TikTok';
    const confirmed = window.confirm(
      `Disconnect ${providerLabel} from this workspace? DSP SMART will remove its saved access and stop publishing to this account.`
    );
    if (!confirmed) return;

    setDisconnectingProvider(provider);
    setOauthError(null);
    try {
      const endpoint = provider === 'meta_social'
        ? '/api/provider-connections/meta-social'
        : '/api/integrations/tiktok_social/connection';
      const result = await apiRequest<{ disconnected: boolean; providerRevoked?: boolean; message?: string }>(
        endpoint,
        {
          method: 'DELETE',
          headers: { 'X-Organization-Id': organizationId },
        }
      );
      if (!result?.disconnected) throw new Error('DSP SMART did not confirm the disconnection.');
      await load();
      showToast(result.message || `${providerLabel} disconnected from this workspace.`);
    } catch (error: any) {
      const message = error?.message || `Unable to disconnect ${providerLabel}.`;
      setOauthError(message);
      showToast(message);
    } finally {
      setDisconnectingProvider(null);
    }
  };

  const startMeta = async (provider: 'social' | 'whatsapp') => {
    if (connectingProvider) return;
    const isReady = provider === 'social' ? configuration.metaSocial : configuration.whatsapp;
    if (!isReady) {
      const msg =
        configuration.configError ||
        'Meta server configuration (META_APP_SECRET / Config ID / APP_URL) is incomplete.';
      setOauthError(msg);
      showToast(msg);
      return;
    }

    setConnectingProvider(provider);
    setOauthError(null);
    try {
      // Obtain server-approved OAuth configuration & canonical redirect_uri
      const cfg = await apiRequest<{
        appId: string;
        redirectUri: string;
        socialConfigId: string;
        whatsappConfigId: string;
      }>('/api/provider-connections/meta-config', {
        headers: { 'X-Organization-Id': organizationId },
      });
      if (!cfg?.redirectUri) {
        throw new Error('Server did not return a canonical Meta OAuth redirect URI.');
      }

      const start = await apiRequest<{
        authorizationUrl: string;
        redirectUri: string;
      }>(
        `/api/integrations/meta/${provider}/oauth/start?organizationId=${encodeURIComponent(organizationId)}`,
        {
          headers: { 'X-Organization-Id': organizationId },
        }
      );

      if (
        !start.authorizationUrl ||
        !start.authorizationUrl.startsWith('https://www.facebook.com/') ||
        start.redirectUri !== cfg.redirectUri
      ) {
        throw new Error('Server returned an inconsistent Meta authorization destination.');
      }

      window.location.assign(start.authorizationUrl);
    } catch (error: any) {
      const msg = error?.message || 'Unable to start Meta authorization.';
      setOauthError(msg);
      showToast(msg);
      setConnectingProvider(null);
    }
  };

  if (organizationId === 'all') {
    return (
      <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-800">
        Choose an individual workspace to manage its provider connections.
      </div>
    );
  }

  const items =
    area === 'social'
      ? [
          {
            key: 'meta_social',
            title: providerMeta.meta_social.title,
            description: providerMeta.meta_social.description,
            icon: 'meta',
          },
          {
            key: 'tiktok_social',
            title: providerMeta.tiktok_social.title,
            description: providerMeta.tiktok_social.description,
            icon: 'tiktok',
          },
        ]
      : [
          {
            key: 'whatsapp_business',
            title: providerMeta.whatsapp_business.title,
            description: providerMeta.whatsapp_business.description,
            icon: 'whatsapp',
          },
          {
            key: 'resend',
            title: providerMeta.resend.title,
            description: providerMeta.resend.description,
            icon: 'email',
          },
        ];

  const iconFor = (icon: string) =>
    icon === 'whatsapp' ? (
      <MessageCircle className="h-5 w-5" />
    ) : icon === 'tiktok' ? (
      <Video className="h-5 w-5" />
    ) : icon === 'email' ? (
      <Mail className="h-5 w-5" />
    ) : (
      <>
        <Facebook className="h-5 w-5" />
        <Instagram className="h-4 w-4 -ml-1" />
      </>
    );

  const relevantNotice =
    metaOAuthNotice &&
    ((area === 'social' && metaOAuthNotice.provider === 'social') ||
      (area === 'crm' && metaOAuthNotice.provider === 'whatsapp'))
      ? metaOAuthNotice
      : null;

  return (
    <section className="relative mb-6 overflow-hidden rounded-2xl border border-[#e4ebe6] bg-white shadow-[0_16px_50px_rgba(17,45,29,.06)]">
      <div className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-[#16834b] via-[#55b88a] to-[#d6efe0]" />
      <div className="flex flex-col gap-3 border-b border-[#edf2ee] px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-[.16em] text-[#16834b]">
            <Sparkles className="h-3.5 w-3.5" /> Connected workspace
          </div>
          <h3 className="mt-1 text-[15px] font-bold tracking-tight text-[#17271d]">
            {area === 'social' ? 'Publishing destinations' : 'Customer communication'}
          </h3>
          <p className="mt-1 text-xs text-[#75847a]">
            {area === 'social'
              ? 'Connect the channels your team publishes to.'
              : 'Bring messaging and email delivery into one workspace.'}
          </p>
        </div>
        <button
          onClick={() => void load()}
          disabled={loading}
          className="inline-flex items-center justify-center gap-2 rounded-xl border border-[#e1e9e3] px-3 py-2 text-xs font-semibold text-[#43564a] transition hover:bg-[#f7faf8] disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh status
        </button>
      </div>

      {(relevantNotice || oauthError) && (
        <div className="px-4 pt-4">
          {relevantNotice && (
            <div
              role="status"
              className={`rounded-xl border p-3 text-xs flex items-center justify-between gap-3 ${
                relevantNotice.status === 'connected'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                  : 'border-rose-200 bg-rose-50 text-rose-900'
              }`}
            >
              <div className="flex items-center gap-2">
                {relevantNotice.status === 'connected' ? (
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                ) : (
                  <AlertTriangle className="h-4 w-4 shrink-0" />
                )}
                <span>{relevantNotice.message}</span>
              </div>
              <button
                type="button"
                onClick={dismissMetaOAuthNotice}
                className="shrink-0 font-semibold underline cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          )}
          {oauthError && (
            <div
              role="alert"
              className="mt-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-900 flex items-center justify-between gap-3"
            >
              <span>{oauthError}</span>
              <button
                type="button"
                onClick={() => setOauthError(null)}
                className="shrink-0 font-semibold underline cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          )}
        </div>
      )}

      <div className={`grid gap-3 p-4 ${items.length === 1 ? 'grid-cols-1' : 'grid-cols-1 lg:grid-cols-2'}`}>
        {items.map((item) => {
          const isResend = item.key === 'resend';
          const connection = isResend
            ? emailConfig.platform?.configured
              ? ({ account_label: 'DSP CRM shared email service', status: 'connected' } as Connection)
              : undefined
            : connectionFor(item.key);
          const configured = isResend
            || (item.key === 'meta_social' ? configuration.metaSocial
            : item.key === 'tiktok_social' ? Boolean(configuration.tiktokSocial)
            : configuration.whatsapp);
          const providerSlug = item.key === 'meta_social' ? 'social' : item.key === 'tiktok_social' ? 'tiktok' : 'whatsapp';
          const isConnecting = connectingProvider === providerSlug;
          const isConnected = isResend ? Boolean(emailConfig.platform?.configured) : connection?.status === 'connected';
          const isDisconnected = connection?.status === 'disconnected';
          const needsSetup = connection?.status === 'needs_setup';
          const connectionLabel = isConnected
            ? 'Connected'
            : needsSetup
              ? 'Setup required'
              : isDisconnected
                ? 'Not connected'
                : connection
                  ? 'Reconnect required'
                  : 'Not connected';

          return (
            <article
              key={item.key}
              className="group rounded-xl border border-[#e9efeb] bg-[#fbfdfb] p-4 transition hover:border-[#cbded1] hover:shadow-[0_8px_24px_rgba(25,70,42,.06)]"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex h-10 w-10 items-center justify-center gap-0.5 rounded-xl bg-[#edf5ef] text-[#1b7043]">
                  {iconFor(item.icon)}
                </div>
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[10px] font-bold ${
                    isConnected ? 'bg-emerald-50 text-emerald-700' : needsSetup ? 'bg-amber-50 text-amber-800' : connection ? 'bg-rose-50 text-rose-700' : 'bg-[#f2f4f2] text-[#78847b]'
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      isConnected ? 'bg-emerald-500' : needsSetup ? 'bg-amber-500' : connection ? 'bg-rose-500' : 'bg-[#aab4ad]'
                    }`}
                  />{' '}
                  {connectionLabel}
                </span>
              </div>
              <h4 className="mt-3 text-sm font-bold text-[#1b2b20]">{item.title}</h4>
              <p className="mt-1 min-h-8 text-xs leading-5 text-[#78867d]">{item.description}</p>
              {isConnected && (
                <div className="mt-3 flex items-center gap-2 rounded-lg border border-emerald-100 bg-emerald-50/70 px-3 py-2 text-[11px] text-emerald-800">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">{connection?.account_label || 'Provider connected'}</span>
                </div>
              )}
              {needsSetup && (
                <div role="status" className="mt-3 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] leading-4 text-amber-900">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>{connection?.error_detail || 'Meta accepted the account but has not completed the WhatsApp app subscription. Complete Meta Webhooks setup, then reconnect.'}</span>
                </div>
              )}
              {!connection && (
                <div className="mt-3 flex items-center gap-2 rounded-lg border border-[#e9efeb] bg-white px-3 py-2 text-[11px] text-[#77857b]">
                  <ShieldCheck className="h-3.5 w-3.5 shrink-0" /> Credentials are stored server-side
                </div>
              )}

              {isResend && (
                <form onSubmit={saveResendConnection} className="mb-4 space-y-2 rounded-xl border border-[#dce6df] bg-white p-3">
                  <div className="text-[10px] font-bold uppercase tracking-wide text-[#245c3b]">
                    Your personal Resend connection
                  </div>
                  <p className="text-[11px] leading-4 text-[#68776d]">
                    Each DSP CRM user connects their own Resend account. Your API key is encrypted in Supabase Vault and is never shared with other users.
                  </p>
                  <a href="https://resend.com/signup" target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#16834b] underline">
                    Create a Resend account <span aria-hidden="true">↗</span>
                  </a>
                  <input
                    type="password"
                    autoComplete="new-password"
                    value={resendApiKey}
                    onChange={(e) => setResendApiKey(e.target.value)}
                    placeholder="Your Resend API key (re_…)"
                    className="w-full rounded-lg border border-[#dce6df] bg-white px-3 py-2.5 text-xs outline-none focus:border-[#16834b]"
                  />
                  <input
                    value={resendDomain}
                    onChange={(e) => setResendDomain(e.target.value)}
                    placeholder="Your verified sending domain, e.g. mail.example.com"
                    className="w-full rounded-lg border border-[#dce6df] bg-white px-3 py-2.5 text-xs outline-none focus:border-[#16834b]"
                  />
                  <button type="submit" disabled={!resendApiKey.trim() || !resendDomain.trim() || savingResend} className="rounded-lg bg-[#14532d] px-3 py-2 text-[11px] font-bold text-white disabled:opacity-50">
                    {savingResend ? 'Verifying and securely saving…' : resendConnection.connected ? 'Update my Resend connection' : 'Connect my Resend account'}
                  </button>
                  {resendConnection.connected && (
                    <p className="text-[10px] font-medium text-emerald-700">Connected · {resendConnection.sendingDomain}</p>
                  )}
                </form>
              )}

              {isResend && (
                <form onSubmit={saveSenderProfile} className="mt-3 space-y-2">
                  {!emailConfig.platform?.configured && (
                    <p className="rounded-lg bg-amber-50 p-3 text-[11px] text-amber-800">
                      Connect your own Resend account above before configuring your sender identity.
                    </p>
                  )}
                  <label className="block text-[10px] font-bold uppercase tracking-wide text-[#65746a]">
                    Sender / business name
                  </label>
                  <input
                    value={senderName}
                    onChange={(e) => setSenderName(e.target.value)}
                    placeholder="ABC Enterprises"
                    maxLength={100}
                    className="w-full rounded-lg border border-[#dce6df] bg-white px-3 py-2.5 text-xs outline-none focus:border-[#16834b]"
                  />
                  <label className="block text-[10px] font-bold uppercase tracking-wide text-[#65746a]">
                    Sender email name
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      value={senderLocalPart}
                      onChange={(e) => setSenderLocalPart(e.target.value)}
                      placeholder="hello"
                      maxLength={64}
                      className="min-w-0 flex-1 rounded-lg border border-[#dce6df] bg-white px-3 py-2.5 text-xs outline-none focus:border-[#16834b]"
                    />
                    <span className="text-[11px] text-[#65746a]">
                      @{emailConfig.platform?.sendingDomain || 'your-verified-domain'}
                    </span>
                  </div>
                  <label className="block text-[10px] font-bold uppercase tracking-wide text-[#65746a]">
                    Reply-to email
                  </label>
                  <input
                    type="email"
                    value={replyToEmail}
                    onChange={(e) => setReplyToEmail(e.target.value)}
                    placeholder="hello@yourbusiness.com"
                    className="w-full rounded-lg border border-[#dce6df] bg-white px-3 py-2.5 text-xs outline-none focus:border-[#16834b]"
                  />
                  <p className="text-[10px] leading-4 text-[#829087]">
                    Messages are sent through your own Resend account and verified sending domain.
                  </p>
                  <button
                    type="submit"
                    disabled={
                      !canManage ||
                      !resendConnection.connected ||
                      savingSender ||
                      !senderName.trim() ||
                      !senderLocalPart.trim()
                    }
                    className="rounded-lg bg-[#16834b] px-3 py-2 text-[11px] font-bold text-white disabled:opacity-50"
                  >
                    {savingSender ? 'Saving…' : 'Save sender identity'}
                  </button>
                  {emailConfig.profile && (
                    <p className="text-[10px] text-emerald-700">
                      Active sender: {emailConfig.profile.sender_email}
                    </p>
                  )}
                </form>
              )}

              {!isResend && (
                <div className="mt-3 text-[10px] leading-4 text-[#89958d] space-y-1">
                  {item.key === 'tiktok_social' ? (
                    <>
                      <p>
                        {configured
                          ? 'TikTok OAuth is configured. The workspace owner must authorize the profile.'
                          : 'Missing TIKTOK_CLIENT_KEY / TIKTOK_CLIENT_SECRET in Vercel Production.'}
                      </p>
                      {configuration.tiktokRedirectUri && (
                        <p className="font-mono text-[10px] text-[#52635a] break-all">
                          Register this callback in TikTok: {configuration.tiktokRedirectUri}
                        </p>
                      )}
                    </>
                  ) : (
                    <>
                      <p>
                        {configured
                          ? 'Server-controlled Meta OAuth redirect flow ready.'
                          : configuration.configError ||
                            'META_APP_SECRET and Meta Configuration IDs must be configured on the server.'}
                      </p>
                      {configuration.redirectUri && (
                        <p className="font-mono text-[10px] text-[#52635a] break-all">
                          Callback URI: {configuration.redirectUri}
                        </p>
                      )}
                    </>
                  )}
                </div>
              )}

              <div className="mt-4 flex flex-wrap items-center gap-2">
                {!isResend && (
                  <>
                    <button
                      type="button"
                      onClick={() => item.key === 'tiktok_social' ? void startTikTok() : void startMeta(providerSlug as 'social' | 'whatsapp')}
                      disabled={!canManage || Boolean(connectingProvider) || disconnectingProvider === item.key || !configured}
                      className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-[11px] font-bold text-white transition disabled:opacity-40 cursor-pointer ${item.key === 'tiktok_social' ? 'bg-black hover:bg-[#222]' : 'bg-[#1877f2] hover:bg-[#1266d6]'}`}
                    >
                      {isConnecting
                        ? item.key === 'tiktok_social' ? 'Redirecting to TikTok…' : 'Redirecting to Meta…'
                        : isConnected
                          ? 'Reconnect account'
                          : item.key === 'tiktok_social' ? 'Connect with TikTok' : 'Connect with Meta'}{' '}
                      <ArrowUpRight className="h-3.5 w-3.5" />
                    </button>
                    {isConnected && (item.key === 'meta_social' || item.key === 'tiktok_social') && (
                      <button
                        type="button"
                        onClick={() => void disconnectSocial(item.key as 'meta_social' | 'tiktok_social')}
                        disabled={!canManage || disconnectingProvider !== null}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-white px-3 py-2 text-[11px] font-semibold text-rose-700 transition hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {disconnectingProvider === item.key ? 'Disconnecting…' : 'Disconnect'}
                      </button>
                    )}
                  </>
                )}
                {connection && isConnected && (
                  <span className="inline-flex items-center gap-1 text-[10px] text-[#839087]">
                    <Activity className="h-3 w-3" />{' '}
                    {connection.last_synced_at
                      ? `Updated ${new Date(connection.last_synced_at).toLocaleDateString()}`
                      : 'Status synced'}
                  </span>
                )}
              </div>
            </article>
          );
        })}
      </div>
      <div className="flex items-center gap-2 border-t border-[#edf2ee] bg-[#fafcfb] px-5 py-3 text-[10px] text-[#7c8a80]">
        <ShieldCheck className="h-3.5 w-3.5 text-[#16834b]" /> Workspace-isolated connections · Encrypted credentials · Role-based access
      </div>
    </section>
  );
};
