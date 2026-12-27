import crypto from 'node:crypto';
import type { Express, Response, NextFunction } from 'express';
import type { SupabaseClient } from '@supabase/supabase-js';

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

function baseUrl(provider: ProviderKey): string {
  const providerOverride = provider === 'tiktok_social'
    ? process.env.TIKTOK_REDIRECT_BASE_URL
    : provider === 'tiktok_ads'
      ? process.env.TIKTOK_ADS_REDIRECT_BASE_URL
      : '';
  const raw = (providerOverride || process.env.APP_URL || process.env.FRONTEND_URL || '').trim();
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
export function externalOAuthRedirectUri(provider: ProviderKey): string {
  return baseUrl(provider) + '/api/integrations/' + provider + '/oauth/callback';
}
function callbackUri(provider: ProviderKey): string {
  return externalOAuthRedirectUri(provider);
}
function providerFrom(value: unknown): ProviderKey | null {
  return value === 'google_gmail' || value === 'tiktok_social' || value === 'tiktok_ads' ? value : null;
}
function oauthError(res: Response, message: string, status = 400) {
  return res.status(status).send(`<!doctype html><html><body><h2>Connection not completed</h2><p>${message.replace(/[<>&"]/g, '')}</p><p>You can close this window and return to DSP CRM.</p></body></html>`);
}

export function normalizeTikTokTokenResponse(response: unknown): Record<string, unknown> {
  if (!response || typeof response !== 'object' || Array.isArray(response)) return {};
  const payload = response as Record<string, unknown>;
  const nested = payload.data;
  // TikTok's documented OAuth response is flat. Accept a data envelope too for
  // compatibility with gateways or older test fixtures.
  if (nested && typeof nested === 'object' && !Array.isArray(nested)) {
    return nested as Record<string, unknown>;
  }
  return payload;
}

export function oauthSuccessPage(provider: ProviderKey, nonce: string): string {
  const message = JSON.stringify({ type: 'dsp-smart-oauth-result', provider, status: 'connected' });
  return `<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body>
    <h2>Account connected</h2>
    <p id="status" role="status">Returning to DSP SMART…</p>
    <p><a id="return-link" href="/" style="display:none">Return to DSP SMART</a></p>
    <script nonce="${nonce}">
      (() => {
        const result = ${message};
        const status = document.getElementById('status');
        const returnLink = document.getElementById('return-link');
        const opener = window.opener;

        if (!opener || opener.closed) {
          status.textContent = 'Your TikTok account is connected. Return to the DSP SMART tab; you can close this window.';
          returnLink.style.display = 'inline';
          return;
        }

        try {
          // Only a connection result is sent; OAuth tokens never leave the server.
          opener.postMessage(result, window.location.origin);
          try { opener.focus(); } catch { /* Focus can be blocked by the browser. */ }

          let attempts = 0;
          const closePopup = () => {
            attempts += 1;
            try { window.close(); } catch { /* Some browsers block scripted closing. */ }
            if (!window.closed && attempts < 4) {
              window.setTimeout(closePopup, 300);
            } else if (!window.closed) {
              status.textContent = 'Your account is connected. Return to the DSP SMART tab; your browser blocked automatic closing.';
              returnLink.style.display = 'inline';
            }
          };
          window.setTimeout(closePopup, 100);
        } catch {
          status.textContent = 'Your account is connected. Return to the DSP SMART tab; you can close this window.';
          returnLink.style.display = 'inline';
        }
      })();
    </script>
  </body></html>`;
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
      const config = credentials(provider);
      if (!config.clientId || !config.clientSecret) {
        return res.status(503).json({ error: `${PROVIDERS[provider].label} OAuth credentials are not configured on the server yet.` });
      }
      if (provider === 'tiktok_ads' && !text(process.env.TIKTOK_ADS_AUTH_URL, 4000)) {
        return res.status(503).json({ error: 'Configure the pre-generated TikTok advertiser authorization URL in TIKTOK_ADS_AUTH_URL before connecting an advertiser.' });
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
          : text(process.env.TIKTOK_ADS_AUTH_URL, 4000));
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
        // TikTok for Business creates an advertiser authorization URL in the developer portal.
        // The callback URL is registered there; DSP SMART appends a one-time, tenant-bound state.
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
      const code = text(req.query.auth_code || req.query.code, 4000);
      const state = text(req.query.state, 500);
      if (!code || !state || state.length < 32) return oauthError(res, 'The authorization response is incomplete.');
      const { data: claimed, error: claimError } = await serviceDb.rpc('claim_integration_oauth_state', { p_state_hash: sha256(state) });
      const session = Array.isArray(claimed) ? claimed[0] : claimed;
      if (claimError || !session || session.provider_key !== provider || !UUID.test(session.organization_id) || !UUID.test(session.user_id)) {
        return oauthError(res, 'Authorization state is invalid, expired, or already used.');
      }
      const redirectUri = callbackUri(provider);
      if (session.redirect_uri !== redirectUri) return oauthError(res, 'The registered callback URL does not match this authorization.');

      // The one-time state has been claimed. Re-check the initiating user's active
      // workspace membership before exchanging or storing any provider token.
      // This applies to Gmail, TikTok Social and TikTok Ads alike.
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

      const config = credentials(provider);
      if (!config.clientId || !config.clientSecret) return oauthError(res, 'Provider credentials are not configured.', 503);

      let accessToken = '';
      let refreshToken = '';
      let expiresAt: string | null = null;
      let accountLabel = '';
      let scopes: string[] = [];
      let advertiserIds: string[] = [];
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
        const tokenResponse = await tokenRes.json() as unknown;
        const token = normalizeTikTokTokenResponse(tokenResponse);
        if (!tokenRes.ok || !text(token.access_token, 4000)) {
          console.error('[TikTok Social OAuth] user token exchange failed:', {
            status: tokenRes.status,
            error: text(token.error, 100) || undefined,
            errorDescription: text(token.error_description, 240) || undefined,
            logId: text(token.log_id, 100) || undefined,
          });
          return oauthError(res, 'TikTok did not grant social publishing access.');
        }
        accessToken = text(token.access_token, 4000);
        refreshToken = text(token.refresh_token, 4000);
        expiresAt = token.expires_in ? new Date(Date.now() + Number(token.expires_in) * 1000).toISOString() : null;
        scopes = String(token.scope || '').split(',').map((scope: string) => scope.trim()).filter(Boolean);
        const hasProfileScope = scopes.includes('user.info.basic');
        const hasPostingScope = scopes.includes('video.publish') || scopes.includes('video.upload');
        if (!hasProfileScope || !hasPostingScope) {
          return oauthError(res, 'TikTok must grant user.info.basic and at least one posting permission (video.publish or video.upload). Reconnect and approve the requested permissions.', 403);
        }
        const profileRes = await fetchImpl('https://open.tiktokapis.com/v2/user/info/?fields=open_id,display_name', { headers: { Authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(15000) });
        const profile = await profileRes.json() as any;
        if (!profileRes.ok || !profile.data?.user?.open_id) return oauthError(res, 'Unable to verify the authorized TikTok account.');
        accountLabel = profile.data.user.display_name || profile.data.user.open_id;
      } else {
        const adsTokenRes = await fetchImpl('https://business-api.tiktok.com/open_api/v2.0/oauth2/access_token/', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            app_id: config.clientId,
            secret: config.clientSecret,
            auth_code: code,
            is_long_term: true,
            return_advertiser_ids: true,
          }),
          signal: AbortSignal.timeout(20000),
        });
        const adsToken = await adsTokenRes.json() as any;
        if (!adsTokenRes.ok || Number(adsToken?.code) !== 0 || !adsToken?.data?.access_token) {
          console.error('[TikTok Ads OAuth] advertiser token exchange failed:', {
            status: adsTokenRes.status,
            code: adsToken?.code,
            message: text(adsToken?.message, 180),
          });
          return oauthError(res, 'TikTok for Business did not grant advertiser access. Confirm the advertiser authorization and app permissions, then try again.');
        }
        accessToken = String(adsToken.data.access_token);
        refreshToken = String(adsToken.data.refresh_token || '');
        expiresAt = adsToken.data.expires_in
          ? new Date(Date.now() + Number(adsToken.data.expires_in) * 1000).toISOString()
          : null;
        advertiserIds = Array.isArray(adsToken.data.advertiser_ids)
          ? adsToken.data.advertiser_ids.map((id: unknown) => String(id)).filter(Boolean)
          : [];
        if (!advertiserIds.length) {
          return oauthError(res, 'TikTok authorized the app but returned no accessible advertiser accounts. Grant the app access to at least one advertiser account and reconnect.', 403);
        }
        accountLabel = `TikTok Ads · ${advertiserIds.length} advertiser account(s)`;
      }
      const stored = await serviceDb.rpc('store_provider_secret', {
        p_organization_id: session.organization_id, p_provider_key: provider,
        p_secret: JSON.stringify({ access_token: accessToken, refresh_token: refreshToken, expires_at: expiresAt, account_label: accountLabel, scopes, ...(provider === 'tiktok_ads' ? { advertiser_ids: advertiserIds } : {}) }),
        p_name: `dsp-crm-${provider}-${session.organization_id}`,
      });
      if (stored.error) return oauthError(res, 'Secure token storage failed. No connection was activated.', 503);
      const { error: connectionError } = await serviceDb.from('integration_connections').upsert({
        organization_id: session.organization_id, provider_key: provider, category: PROVIDERS[provider].category,
        status: 'connected',
        account_label: accountLabel,
        external_account_id: provider === 'tiktok_ads' ? advertiserIds[0] || null : null,
        granted_scopes: scopes,
        token_expires_at: expiresAt,
        last_synced_at: new Date().toISOString(),
        error_detail: null,
      }, { onConflict: 'organization_id,provider_key' });
      if (connectionError) return oauthError(res, 'The provider was authorized but the CRM connection record could not be saved.', 503);
      // Keep the app-wide strict CSP. Authorize only this one-time callback script
      // with a cryptographically random nonce so the browser can run the popup handoff.
      const scriptNonce = crypto.randomBytes(24).toString('base64');
      const existingCspHeader = res.getHeader('Content-Security-Policy');
      const existingCsp = typeof existingCspHeader === 'string' ? existingCspHeader : "default-src 'self'; object-src 'none'; base-uri 'self'";
      const nonceSuffix = " 'nonce-" + scriptNonce + "'";
      const nonceCsp = /(^|;\s*)script-src\b/.test(existingCsp)
        ? existingCsp.replace(/(^|;\s*)script-src([^;]*)/, "$1script-src$2" + nonceSuffix)
        : existingCsp + "; script-src 'self'" + nonceSuffix;
      res.setHeader('Content-Security-Policy', nonceCsp);
      return res.type('html').send(oauthSuccessPage(provider, scriptNonce));
    } catch {
      return oauthError(res, 'The provider authorization could not be completed safely.', 500);
    }
  });

  app.delete('/api/integrations/tiktok_social/connection', requireAuth, async (req: any, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!serviceDb) return res.status(503).json({ error: 'Secure provider storage is unavailable.' });
    const orgId = text(req.headers['x-organization-id']);
    if (!UUID.test(orgId)) return res.status(400).json({ error: 'Select one active workspace.' });
    if (!(await assertOrgAccess(req, res, orgId, 'integrations.write'))) return;

    // Read the access token only on the server so the provider can revoke this app grant.
    let accessToken = '';
    try {
      const { data, error } = await serviceDb.rpc('get_provider_secret', {
        p_organization_id: orgId,
        p_provider_key: 'tiktok_social',
      });
      if (!error && typeof data === 'string' && data) {
        try {
          const secret = JSON.parse(data) as Record<string, unknown>;
          accessToken = text(secret.access_token, 4000);
        } catch {
          // Older installations may have stored a raw token string.
          accessToken = text(data, 4000);
        }
      }
    } catch {
      // A missing or expired token must not prevent local disconnection.
    }

    let providerRevoked = false;
    const config = credentials('tiktok_social');
    if (accessToken && config.clientId && config.clientSecret) {
      try {
        const revokeRes = await fetchImpl('https://open.tiktokapis.com/v2/oauth/revoke/', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Cache-Control': 'no-cache' },
          body: new URLSearchParams({
            client_key: config.clientId,
            client_secret: config.clientSecret,
            token: accessToken,
          }),
          signal: AbortSignal.timeout(15000),
        });
        let revokePayload: Record<string, unknown> = {};
        try {
          revokePayload = await revokeRes.json() as Record<string, unknown>;
        } catch {
          // TikTok documents an empty JSON response on successful revocation.
        }
        providerRevoked = revokeRes.ok && !text(revokePayload.error, 120);
      } catch {
        providerRevoked = false;
      }
    }

    const { error: deleteError } = await serviceDb.rpc('delete_provider_secret', {
      p_organization_id: orgId,
      p_provider_key: 'tiktok_social',
    });
    if (deleteError) {
      console.error('[TikTok Social disconnect] secure token deletion failed');
      return res.status(503).json({ error: 'TikTok could not be disconnected safely. The stored credential was not changed.' });
    }

    const { error: connectionError } = await serviceDb.from('integration_connections').upsert({
      organization_id: orgId,
      provider_key: 'tiktok_social',
      category: 'social',
      status: 'disconnected',
      account_label: null,
      account_count: 0,
      external_account_id: null,
      granted_scopes: [],
      token_expires_at: null,
      last_synced_at: new Date().toISOString(),
      error_detail: null,
    }, { onConflict: 'organization_id,provider_key' });
    if (connectionError) {
      console.error('[TikTok Social disconnect] connection status update failed');
      return res.status(503).json({ error: 'The TikTok token was removed, but the connection status could not be updated. Refresh the page.' });
    }

    return res.json({
      disconnected: true,
      providerRevoked,
      message: providerRevoked
        ? 'TikTok disconnected and provider access revoked.'
        : 'TikTok disconnected in DSP SMART. Provider-side revocation could not be confirmed.',
    });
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
    const tiktokAdsCredentials = credentials('tiktok_ads');
    let tiktokRedirectUri: string | null = null;
    let tiktokAdsRedirectUri: string | null = null;
    try { tiktokRedirectUri = callbackUri('tiktok_social'); } catch { /* APP_URL is missing. */ }
    try { tiktokAdsRedirectUri = callbackUri('tiktok_ads'); } catch { /* APP_URL is missing. */ }
    return res.json({
      connections: data || [],
      configuration: {
        tiktokSocial: Boolean(tiktokCredentials.clientId && tiktokCredentials.clientSecret && tiktokRedirectUri),
        tiktokRedirectUri,
        tiktokAds: Boolean(tiktokAdsCredentials.clientId && tiktokAdsCredentials.clientSecret && tiktokAdsRedirectUri),
        tiktokAdsRedirectUri,
        tiktokAdsAuthorizationUrl: Boolean(text(process.env.TIKTOK_ADS_AUTH_URL, 4000)),
      },
    });
  });
}
