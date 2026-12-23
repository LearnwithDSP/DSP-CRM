import crypto from 'node:crypto';
import type { Express, Response, NextFunction } from 'express';
import type { SupabaseClient } from '@supabase/supabase-js';
import { buildOrgBillingSummaryLive, checkMutationAllowedAndQuotaLive } from './trialEngine.ts';

type AuthMiddleware = (req: any, res: Response, next: NextFunction) => any;
type OrgAuthorizer = (req: any, res: Response, orgId: string, permission?: string | string[]) => Promise<boolean>;
type ProviderKey = 'google_gmail' | 'tiktok_social' | 'tiktok_ads';
interface Options { serviceDb: SupabaseClient | null; requireAuth: AuthMiddleware; assertOrgAccess: OrgAuthorizer; fetchImpl?: typeof fetch; }
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PROVIDERS: Record<ProviderKey, { category: string; label: string }> = {
  google_gmail: { category: 'messaging', label: 'Gmail' },
  tiktok_social: { category: 'social', label: 'TikTok social' },
  tiktok_ads: { category: 'advertising', label: 'TikTok Ads' },
};
const sha256 = (value: string) => crypto.createHash('sha256').update(value).digest('hex');
const text = (value: unknown, max = 500) => typeof value === 'string' ? value.trim().slice(0, max) : '';

function baseUrl(): string {
  const raw = (process.env.APP_URL || process.env.FRONTEND_URL || '').trim();
  if (!raw) throw new Error('APP_URL must be configured before external OAuth can start.');
  const url = new URL(raw);
  if (url.protocol !== 'https:' && url.hostname !== 'localhost' && url.hostname !== '127.0.0.1') {
    throw new Error('OAuth application URL must use HTTPS.');
  }
  return url.origin;
}
function credentials(provider: ProviderKey) {
  if (provider === 'google_gmail') {
    return { clientId: text(process.env.GOOGLE_CLIENT_ID), clientSecret: text(process.env.GOOGLE_CLIENT_SECRET) };
  }
  if (provider === 'tiktok_social') {
    return { clientId: text(process.env.TIKTOK_CLIENT_KEY), clientSecret: text(process.env.TIKTOK_CLIENT_SECRET) };
  }
  return { clientId: text(process.env.TIKTOK_ADS_APP_ID), clientSecret: text(process.env.TIKTOK_ADS_APP_SECRET) };
}
function callbackUri(provider: ProviderKey): string {
  return baseUrl() + '/api/integrations/' + provider + '/oauth/callback';
}
function providerFrom(value: unknown): ProviderKey | null {
  return value === 'google_gmail' || value === 'tiktok_social' || value === 'tiktok_ads' ? value : null;
}
function oauthError(res: Response, message: string, status = 400) {
  return res.status(status).send(`<!doctype html><html><body><h2>Connection not completed</h2><p>${message.replace(/[<>&"]/g, '')}</p><p>You can close this window and return to DSP CRM.</p></body></html>`);
}
async function getExternalProviderQuotaError(
  serviceDb: SupabaseClient,
  orgId: string,
  provider: ProviderKey
): Promise<{ status: number; message: string } | null> {
  const category = PROVIDERS[provider].category;
  if (category !== 'social' && category !== 'advertising') return null;

  const metric = category === 'social' ? 'social_accounts' : 'ad_accounts';
  const { data: existing } = await serviceDb.from('integration_connections')
    .select('id,status')
    .eq('organization_id', orgId)
    .eq('provider_key', provider)
    .maybeSingle();

  // Reauthorising an already-connected provider does not consume another slot.
  if (existing?.status === 'connected') return null;

  const mutationGate = await checkMutationAllowedAndQuotaLive(serviceDb, orgId, metric, 1);
  if (!mutationGate.allowed) {
    return { status: mutationGate.statusCode, message: mutationGate.reason || 'The workspace has reached its connected-account allowance.' };
  }

  const summary = await buildOrgBillingSummaryLive(serviceDb, orgId);
  if (!summary.plan) return { status: 402, message: 'An active subscription is required before connecting another advertising or social account.' };
  const { count, error } = await serviceDb.from('integration_connections')
    .select('id', { count: 'exact', head: true })
    .eq('organization_id', orgId)
    .eq('category', category)
    .eq('status', 'connected');
  if (error) return { status: 503, message: 'Unable to verify the current connected-account allowance.' };

  const limit = category === 'social'
    ? Number(summary.plan.limits.socialAccounts || 0)
    : Number(summary.plan.limits.adAccounts || 0);
  if ((count || 0) >= limit) {
    return {
      status: 402,
      message: `Your ${summary.plan.name} package allows ${limit} connected ${category === 'social' ? 'social' : 'advertising'} account(s). Purchase an upgrade or remove an existing connection to continue.`,
    };
  }
  return null;
}

export function registerExternalOAuthRoutes(app: Express, { serviceDb, requireAuth, assertOrgAccess, fetchImpl = fetch }: Options): void {
  app.get('/api/integrations/:provider/oauth/start', requireAuth, async (req: any, res: Response) => {
    try {
      if (!serviceDb) return res.status(503).json({ error: 'Secure provider storage is unavailable.' });
      const provider = providerFrom(req.params.provider);
      if (!provider) return res.status(404).json({ error: 'Unknown integration provider.' });
      const orgId = text(req.headers['x-organization-id']);
      if (!UUID.test(orgId)) return res.status(400).json({ error: 'Select one active workspace.' });
      if (!(await assertOrgAccess(req, res, orgId, 'integrations.write'))) return;
      const lifecycleGate = await checkMutationAllowedAndQuotaLive(serviceDb, orgId);
      if (!lifecycleGate.allowed) return res.status(lifecycleGate.statusCode).json({ error: lifecycleGate.reason, upgradeRequired: true });
      const quotaError = await getExternalProviderQuotaError(serviceDb, orgId, provider);
      if (quotaError) return res.status(quotaError.status).json({
        error: quotaError.message,
        upgradeRequired: true,
        code: 'CONNECTED_ACCOUNT_LIMIT_REACHED',
      });
      const config = credentials(provider);
      if (!config.clientId || !config.clientSecret) {
        return res.status(503).json({ error: `${PROVIDERS[provider].label} OAuth credentials are not configured on the server yet.` });
      }
      const redirectUri = callbackUri(provider);
      const state = crypto.randomBytes(32).toString('base64url');
      const verifier = provider === 'google_gmail' ? crypto.randomBytes(48).toString('base64url') : null;
      const { error: stateError } = await serviceDb.from('integration_oauth_states').insert({
        state_hash: sha256(state), organization_id: orgId, user_id: req.user.id,
        provider_key: provider, redirect_uri: redirectUri,
        code_verifier: verifier, expires_at: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
      });
      if (stateError) return res.status(503).json({ error: 'Unable to create a secure authorization session.' });

      const url = new URL(provider === 'google_gmail'
        ? 'https://accounts.google.com/o/oauth2/v2/auth'
        : provider === 'tiktok_social'
          ? 'https://www.tiktok.com/v2/auth/authorize/'
          : 'https://business-api.tiktok.com/portal/auth');
      if (provider === 'google_gmail') {
        url.searchParams.set('client_id', config.clientId);
        url.searchParams.set('redirect_uri', redirectUri);
        url.searchParams.set('response_type', 'code');
        url.searchParams.set('scope', 'openid email https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.send');
        url.searchParams.set('access_type', 'offline');
        url.searchParams.set('prompt', 'consent');
        url.searchParams.set('state', state);
        if (verifier) {
          const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
          url.searchParams.set('code_challenge', challenge);
          url.searchParams.set('code_challenge_method', 'S256');
        }
      } else if (provider === 'tiktok_social') {
        url.searchParams.set('client_key', config.clientId);
        url.searchParams.set('redirect_uri', redirectUri);
        url.searchParams.set('response_type', 'code');
        url.searchParams.set('scope', 'user.info.basic,video.publish,video.upload');
        url.searchParams.set('state', state);
      } else {
        url.searchParams.set('app_id', config.clientId);
        url.searchParams.set('state', state);
      }
      return res.json({ authorizationUrl: url.toString(), redirectUri, provider, status: 'authorization_required' });
    } catch (error: any) {
      return res.status(400).json({ error: error?.message || 'Unable to start provider authorization.' });
    }
  });

  app.get('/api/integrations/:provider/oauth/callback', async (req: any, res: Response) => {
    try {
      if (!serviceDb) return oauthError(res, 'Secure provider storage is unavailable.', 503);
      const provider = providerFrom(req.params.provider);
      if (!provider) return oauthError(res, 'Unknown integration provider.', 404);
      if (text(req.query.error)) return oauthError(res, 'The provider declined or cancelled authorization.');
      const code = text(req.query.code, 4000);
      const state = text(req.query.state, 500);
      if (!code || !state || state.length < 32) return oauthError(res, 'The authorization response is incomplete.');
      const { data: claimed, error: claimError } = await serviceDb.rpc('claim_integration_oauth_state', { p_state_hash: sha256(state) });
      const session = Array.isArray(claimed) ? claimed[0] : claimed;
      if (claimError || !session || session.provider_key !== provider || !UUID.test(session.organization_id) || !UUID.test(session.user_id)) {
        return oauthError(res, 'Authorization state is invalid, expired, or already used.');
      }
      const redirectUri = callbackUri(provider);
      if (session.redirect_uri !== redirectUri) return oauthError(res, 'The registered callback URL does not match this authorization.');

      const lifecycleGate = await checkMutationAllowedAndQuotaLive(serviceDb, session.organization_id);
      if (!lifecycleGate.allowed) return oauthError(res, lifecycleGate.reason || 'This workspace must renew its subscription before connecting providers.', lifecycleGate.statusCode);
      const quotaError = await getExternalProviderQuotaError(serviceDb, session.organization_id, provider);
      if (quotaError) return oauthError(res, quotaError.message, quotaError.status);

      if (provider === 'google_gmail') {
        // OAuth callbacks are unauthenticated browser redirects. Re-check the initiating
        // user's active workspace membership before accepting or storing Gmail tokens.
        const { data: activeMembership, error: membershipError } = await serviceDb
          .from('organization_members')
          .select('id')
          .eq('organization_id', session.organization_id)
          .eq('user_id', session.user_id)
          .eq('membership_status', 'active')
          .maybeSingle();
        if (membershipError || !activeMembership) {
          return oauthError(res, 'The initiating user no longer has active access to this workspace.', 403);
        }
      }

      const config = credentials(provider);
      if (!config.clientId || !config.clientSecret) return oauthError(res, 'Provider credentials are not configured.', 503);

      let accessToken = '';
      let refreshToken = '';
      let expiresAt: string | null = null;
      let accountLabel = '';
      let scopes: string[] = [];
      if (provider === 'google_gmail') {
        const body = new URLSearchParams({
          code, client_id: config.clientId, client_secret: config.clientSecret,
          redirect_uri: redirectUri, grant_type: 'authorization_code',
          ...(session.code_verifier ? { code_verifier: session.code_verifier } : {}),
        });
        const tokenRes = await fetchImpl('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body, signal: AbortSignal.timeout(15000) });
        const token = await tokenRes.json() as any;
        if (!tokenRes.ok || !token.access_token) return oauthError(res, 'Google did not grant Gmail access.');
        accessToken = token.access_token; refreshToken = token.refresh_token || '';
        expiresAt = token.expires_in ? new Date(Date.now() + Number(token.expires_in) * 1000).toISOString() : null;
        scopes = String(token.scope || '').split(/\s+/).filter(Boolean);
        const requiredGmailScopes = [
          'https://www.googleapis.com/auth/gmail.readonly',
          'https://www.googleapis.com/auth/gmail.send',
        ];
        if (!requiredGmailScopes.every((scope) => scopes.includes(scope))) {
          return oauthError(res, 'Google did not grant all required Gmail permissions. No connection was activated.', 403);
        }
        const profileRes = await fetchImpl('https://www.googleapis.com/oauth2/v2/userinfo', { headers: { Authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(15000) });
        const profile = await profileRes.json() as any;
        if (!profileRes.ok || !profile.email) return oauthError(res, 'Unable to verify the authorized Google account.');
        accountLabel = profile.email;
      } else if (provider === 'tiktok_social') {
        const tokenRes = await fetchImpl('https://open.tiktokapis.com/v2/oauth/token/', {
          method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ client_key: config.clientId, client_secret: config.clientSecret, code, grant_type: 'authorization_code', redirect_uri: redirectUri }),
          signal: AbortSignal.timeout(15000),
        });
        const token = await tokenRes.json() as any;
        if (!tokenRes.ok || !token.data?.access_token) return oauthError(res, 'TikTok did not grant social publishing access.');
        accessToken = token.data.access_token; refreshToken = token.data.refresh_token || '';
        expiresAt = token.data.expires_in ? new Date(Date.now() + Number(token.data.expires_in) * 1000).toISOString() : null;
        scopes = String(token.data.scope || '').split(',').filter(Boolean);
        const profileRes = await fetchImpl('https://open.tiktokapis.com/v2/user/info/?fields=open_id,display_name', { headers: { Authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(15000) });
        const profile = await profileRes.json() as any;
        if (!profileRes.ok || !profile.data?.user?.open_id) return oauthError(res, 'Unable to verify the authorized TikTok account.');
        accountLabel = profile.data.user.display_name || profile.data.user.open_id;
      } else {
        return oauthError(res, 'TikTok Ads authorization requires the advertiser-specific authorization flow and has not been enabled in this release.', 501);
      }
      const stored = await serviceDb.rpc('store_provider_secret', {
        p_organization_id: session.organization_id, p_provider_key: provider,
        p_secret: JSON.stringify({ access_token: accessToken, refresh_token: refreshToken, expires_at: expiresAt, account_label: accountLabel, scopes }),
        p_name: `dsp-crm-${provider}-${session.organization_id}`,
      });
      if (stored.error) return oauthError(res, 'Secure token storage failed. No connection was activated.', 503);
      const { error: connectionError } = await serviceDb.from('integration_connections').upsert({
        organization_id: session.organization_id, provider_key: provider, category: PROVIDERS[provider].category,
        status: 'connected', account_label: accountLabel, granted_scopes: scopes,
        token_expires_at: expiresAt, last_synced_at: new Date().toISOString(), error_detail: null,
      }, { onConflict: 'organization_id,provider_key' });
      if (connectionError) return oauthError(res, 'The provider was authorized but the CRM connection record could not be saved.', 503);
      return res.send('<!doctype html><html><body><h2>Account connected</h2><p>You can close this window and return to DSP CRM.</p></body></html>');
    } catch {
      return oauthError(res, 'The provider authorization could not be completed safely.', 500);
    }
  });

  app.get('/api/integrations/external/status', requireAuth, async (req: any, res: Response) => {
    if (!serviceDb) return res.status(503).json({ error: 'Secure provider storage is unavailable.' });
    const orgId = text(req.headers['x-organization-id']);
    if (!UUID.test(orgId)) return res.status(400).json({ error: 'Select one active workspace.' });
    if (!(await assertOrgAccess(req, res, orgId, 'integrations.read'))) return;
    const { data, error } = await serviceDb.from('integration_connections')
      .select('id,provider_key,category,status,account_label,granted_scopes,token_expires_at,last_synced_at')
      .eq('organization_id', orgId).in('provider_key', ['google_gmail','tiktok_social','tiktok_ads']);
    if (error) return res.status(503).json({ error: 'Unable to read integration status.' });
    const tiktokCredentials = credentials('tiktok_social');
    let tiktokRedirectUri: string | null = null;
    try {
      tiktokRedirectUri = callbackUri('tiktok_social');
    } catch {
      // Missing APP_URL is reported through the configuration flag below.
    }
    return res.json({
      connections: data || [],
      configuration: {
        tiktokSocial: Boolean(tiktokCredentials.clientId && tiktokCredentials.clientSecret && tiktokRedirectUri),
        tiktokRedirectUri,
      },
    });
  });
}
