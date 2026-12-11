import crypto from 'node:crypto';
import type { Express, Response, NextFunction } from 'express';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { UserProfile } from '../src/types/dspSmart.ts';
import { getMetaAccessToken, storeMetaAccessToken } from './metaVault.ts';

type AuthMiddleware = (req: any, res: Response, next: NextFunction) => any;
type OrgAuthorizer = (req: any, res: Response, orgId: string, permission?: string) => Promise<boolean>;

interface MetaOAuthOptions {
  serviceDb: SupabaseClient | null;
  requireAuth: AuthMiddleware;
  assertOrgAccess: OrgAuthorizer;
}

const STATE_TTL_MS = 10 * 60 * 1000;
const REQUIRED_SCOPES = ['ads_read', 'ads_management'];
function requiredEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing server configuration: ${name}`);
  return value;
}

function publicAppUrl(): URL {
  const raw = process.env.APP_URL?.trim() || process.env.FRONTEND_URL?.trim();
  if (!raw) throw new Error('APP_URL is not configured.');
  const url = new URL(raw);
  if (url.protocol !== 'https:' && url.hostname !== 'localhost') {
    throw new Error('APP_URL must use HTTPS.');
  }
  return url;
}

function graphVersion(): string {
  const value = requiredEnv('META_GRAPH_API_VERSION');
  if (!/^v\d+\.\d+$/.test(value)) throw new Error('META_GRAPH_API_VERSION must look like vNN.N.');
  return value;
}

export function registerMetaOAuthRoutes(
  app: Express,
  { serviceDb, requireAuth, assertOrgAccess }: MetaOAuthOptions
): void {
  // Start: authenticated user + tenant permission, then issue a short-lived one-time state.
  app.get('/api/integrations/meta/oauth/start', requireAuth, async (req: any, res, next) => {
    try {
      if (!serviceDb || !process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() && !process.env.SUPABASE_SECRET_KEY?.trim()) {
        return res.status(503).json({ error: 'Secure server-side credential storage is not configured.' });
      }
      const orgId = String(req.query.organizationId || req.headers['x-organization-id'] || '');
      if (!orgId || orgId === 'all' || !/^[0-9a-f-]{36}$/i.test(orgId)) {
        return res.status(400).json({ error: 'Select a valid workspace before connecting Meta.' });
      }
      if (!(await assertOrgAccess(req, res, orgId, 'integrations.write'))) return;

      const appId = requiredEnv('META_APP_ID');
      const redirectUri = requiredEnv('META_REDIRECT_URI');
      const loginConfigId = requiredEnv('META_LOGIN_CONFIG_ID');
      const version = graphVersion();
      const callback = new URL(redirectUri);
      const appOrigin = publicAppUrl();
      if (callback.origin !== appOrigin.origin) {
        return res.status(500).json({ error: 'Meta redirect URI must use the configured application origin.' });
      }
      if (callback.protocol !== 'https:' && callback.hostname !== 'localhost') {
        return res.status(500).json({ error: 'Meta redirect URI must use HTTPS.' });
      }
      if (callback.pathname !== '/api/meta/oauth/callback') {
        return res.status(500).json({ error: 'META_REDIRECT_URI must point to /api/meta/oauth/callback.' });
      }

      const rawState = crypto.randomBytes(32).toString('base64url');
      const stateHash = crypto.createHash('sha256').update(rawState).digest('hex');
      const expiresAt = new Date(Date.now() + STATE_TTL_MS).toISOString();
      const { error: stateError } = await serviceDb.from('meta_oauth_states').insert({
        state_hash: stateHash,
        user_id: req.user.id,
        organization_id: orgId,
        expires_at: expiresAt,
      });
      if (stateError) {
        console.error('Meta OAuth state creation failed:', stateError.code);
        return res.status(503).json({ error: 'Unable to start a secure Meta connection. Check the OAuth-state migration.' });
      }

      const authUrl = new URL(`https://www.facebook.com/${version}/dialog/oauth`);
      authUrl.searchParams.set('client_id', appId);
      authUrl.searchParams.set('redirect_uri', redirectUri);
      authUrl.searchParams.set('response_type', 'code');
      authUrl.searchParams.set('config_id', loginConfigId);
      authUrl.searchParams.set('state', rawState);
      authUrl.searchParams.set('override_default_response_type', 'true');
      return res.json({ authorizationUrl: authUrl.toString() });
    } catch (error) {
      next(error);
    }
  });

  // Callback is intentionally unauthenticated at HTTP level: Meta redirects the browser here.
  // The one-time state restores identity/tenant context and is atomically consumed before code exchange.
  app.get('/api/meta/oauth/callback', async (req, res) => {
    const appUrl = (() => {
      try { return publicAppUrl(); } catch { return new URL('https://dsp-crm-theta.vercel.app'); }
    })();
    const finish = (status: 'connected' | 'error', reason?: string) => {
      const target = new URL('/', appUrl);
      target.searchParams.set('meta_oauth', status);
      if (reason) target.searchParams.set('reason', reason);
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Referrer-Policy', 'no-referrer');
      return res.redirect(303, target.toString());
    };

    try {
      if (!serviceDb) return finish('error', 'server_not_configured');
      const rawState = typeof req.query.state === 'string' ? req.query.state : '';
      if (!/^[A-Za-z0-9_-]{40,100}$/.test(rawState)) return finish('error', 'invalid_state');
      const stateHash = crypto.createHash('sha256').update(rawState).digest('hex');
      const { data: consumed, error: consumeError } = await serviceDb.rpc('consume_meta_oauth_state', {
        p_state_hash: stateHash,
      });
      if (consumeError || !Array.isArray(consumed) || consumed.length !== 1) {
        return finish('error', 'expired_or_replayed_state');
      }
      const { user_id: userId, organization_id: orgId } = consumed[0] as {
        user_id: string; organization_id: string;
      };

      if (typeof req.query.error === 'string' || typeof req.query.error_description === 'string') {
        return finish('error', 'authorization_denied');
      }
      const code = typeof req.query.code === 'string' ? req.query.code : '';
      if (!code || code.length > 4096) return finish('error', 'missing_authorization_code');

      // Revalidate the initiating account and current tenant permissions; state alone is not authority.
      const [authUserRes, profileRes] = await Promise.all([
        serviceDb.auth.admin.getUserById(userId),
        serviceDb.from('user_profiles')
          .select('id, full_name, email, avatar_initials, status, is_platform_super_admin')
          .eq('id', userId).maybeSingle(),
      ]);
      if (authUserRes.error || !authUserRes.data.user || profileRes.error || !profileRes.data ||
          (profileRes.data.status && profileRes.data.status !== 'active')) {
        return finish('error', 'initiating_user_unavailable');
      }
      const profile = profileRes.data;
      const user: UserProfile = {
        id: userId,
        fullName: profile.full_name || authUserRes.data.user.email || 'Workspace User',
        email: profile.email || authUserRes.data.user.email || '',
        avatarInitials: profile.avatar_initials || 'U',
        isPlatformSuperAdmin: Boolean(profile.is_platform_super_admin),
      };
      const { canUserAccessOrganizationDb, getUserPermissionsForOrgDb, recordAuditLogDb } = await import('./supabaseRepo.ts');
      const allowed = await canUserAccessOrganizationDb(serviceDb, user, orgId, Boolean(profile.is_platform_super_admin));
      const permissions = allowed
        ? await getUserPermissionsForOrgDb(serviceDb, user, orgId, Boolean(profile.is_platform_super_admin))
        : [];
      if (!allowed || (!permissions.includes('*') && !permissions.includes('integrations.write'))) {
        return finish('error', 'workspace_access_changed');
      }

      const appId = requiredEnv('META_APP_ID');
      const appSecret = requiredEnv('META_APP_SECRET');
      const redirectUri = requiredEnv('META_REDIRECT_URI');
      const version = graphVersion();
      const tokenUrl = new URL(`https://graph.facebook.com/${version}/oauth/access_token`);
      tokenUrl.searchParams.set('client_id', appId);
      tokenUrl.searchParams.set('client_secret', appSecret);
      tokenUrl.searchParams.set('redirect_uri', redirectUri);
      tokenUrl.searchParams.set('code', code);

      const tokenResponse = await fetch(tokenUrl, { method: 'GET', signal: AbortSignal.timeout(15000) });
      const tokenPayload = await tokenResponse.json() as {
        access_token?: string; token_type?: string; expires_in?: number; error?: { message?: string };
      };
      if (!tokenResponse.ok || !tokenPayload.access_token || !Number.isFinite(tokenPayload.expires_in)) {
        console.error('Meta authorization-code exchange failed; HTTP status:', tokenResponse.status);
        return finish('error', 'token_exchange_failed');
      }

      // Exchange for a longer-lived user token; fail closed rather than silently keeping a short-lived token.
      const longUrl = new URL(`https://graph.facebook.com/${version}/oauth/access_token`);
      longUrl.searchParams.set('grant_type', 'fb_exchange_token');
      longUrl.searchParams.set('client_id', appId);
      longUrl.searchParams.set('client_secret', appSecret);
      longUrl.searchParams.set('fb_exchange_token', tokenPayload.access_token);
      const longResponse = await fetch(longUrl, { method: 'GET', signal: AbortSignal.timeout(15000) });
      const longPayload = await longResponse.json() as { access_token?: string; expires_in?: number; error?: { message?: string } };
      if (!longResponse.ok || !longPayload.access_token || !Number.isFinite(longPayload.expires_in)) {
        console.error('Meta long-lived token exchange failed; HTTP status:', longResponse.status);
        return finish('error', 'token_lifecycle_exchange_failed');
      }

      const appSecretProof = crypto.createHmac('sha256', appSecret).update(longPayload.access_token).digest('hex');
      const permissionsUrl = new URL(`https://graph.facebook.com/${version}/me/permissions`);
      permissionsUrl.searchParams.set('access_token', longPayload.access_token);
      permissionsUrl.searchParams.set('appsecret_proof', appSecretProof);
      const permissionsResponse = await fetch(permissionsUrl, { signal: AbortSignal.timeout(15000) });
      const permissionsPayload = await permissionsResponse.json() as {
        data?: Array<{ permission?: string; status?: string }>;
        error?: { message?: string };
      };
      const grantedScopes = (permissionsPayload.data || [])
        .filter((item) => item.status === 'granted' && typeof item.permission === 'string')
        .map((item) => item.permission as string);
      if (!permissionsResponse.ok || REQUIRED_SCOPES.some((scope) => !grantedScopes.includes(scope))) {
        console.error('Meta permissions validation failed; HTTP status:', permissionsResponse.status);
        return finish('error', 'required_permissions_not_granted');
      }

      const meUrl = new URL(`https://graph.facebook.com/${version}/me`);
      meUrl.searchParams.set('fields', 'id,name');
      meUrl.searchParams.set('access_token', longPayload.access_token);
      meUrl.searchParams.set('appsecret_proof', appSecretProof);
      const meResponse = await fetch(meUrl, { signal: AbortSignal.timeout(15000) });
      const me = await meResponse.json() as { id?: string; name?: string; error?: { message?: string } };
      if (!meResponse.ok || !me.id) {
        console.error('Meta identity verification failed; HTTP status:', meResponse.status);
        return finish('error', 'identity_verification_failed');
      }

      const { data: connection, error: connectionError } = await serviceDb
        .from('integration_connections')
        .upsert({
          organization_id: orgId,
          provider_key: 'meta_ads',
          category: 'advertising',
          status: 'needs_setup',
          account_label: `Meta user: ${String(me.name || me.id).slice(0, 120)} (select an ad account)`,
          granted_scopes: grantedScopes,
          token_expires_at: new Date(Date.now() + Number(longPayload.expires_in) * 1000).toISOString(),
          error_detail: null,
        }, { onConflict: 'organization_id,provider_key' })
        .select('id')
        .single();
      if (connectionError || !connection) {
        console.error('Meta integration row upsert failed:', connectionError?.code);
        return finish('error', 'connection_record_failed');
      }

      try {
        await storeMetaAccessToken(serviceDb, connection.id, longPayload.access_token, {
          accountLabel: `Meta user: ${String(me.name || me.id).slice(0, 120)} (select an ad account)`,
          grantedScopes,
          tokenExpiresAt: new Date(Date.now() + Number(longPayload.expires_in) * 1000).toISOString(),
        });
      } catch {
        await serviceDb.from('integration_connections').update({
          status: 'error', error_detail: 'Secure credential storage failed.',
        }).eq('id', connection.id);
        return finish('error', 'secure_storage_failed');
      }

      await recordAuditLogDb(serviceDb, {
        organizationId: orgId,
        actorUserId: userId,
        actorName: user.fullName,
        action: 'META_ADS_CONNECTED',
        entityType: 'integration_connections',
        entityId: connection.id,
        details: 'Meta Marketing API authorisation completed; ad account selection pending.',
      });
      return finish('connected');
    } catch (error) {
      console.error('Meta OAuth callback failed; error type:', error instanceof Error ? error.name : 'unknown');
      return finish('error', 'callback_failed');
    }
  });
  // List only the Meta ad accounts the authorised user can access.
  app.get('/api/integrations/meta/ad-accounts', requireAuth, async (req: any, res, next) => {
    try {
      if (!serviceDb) return res.status(503).json({ error: 'Secure Meta connection is not configured.' });
      const orgId = String(req.query.organizationId || req.headers['x-organization-id'] || '');
      if (!orgId || orgId === 'all' || !/^[0-9a-f-]{36}$/i.test(orgId)) {
        return res.status(400).json({ error: 'Select a valid workspace.' });
      }
      if (!(await assertOrgAccess(req, res, orgId, 'integrations.write'))) return;
      const { data: connection, error } = await serviceDb.from('integration_connections')
        .select('id, external_account_id, status')
        .eq('organization_id', orgId).eq('provider_key', 'meta_ads')
        .maybeSingle();
      if (error || !connection || !['connected', 'needs_setup'].includes(connection.status)) {
        return res.status(409).json({ error: 'Connect a Meta account before selecting an ad account.' });
      }
      const accessToken = await getMetaAccessToken(serviceDb, connection.id);
      const appSecret = requiredEnv('META_APP_SECRET');
      const version = graphVersion();
      const proof = crypto.createHmac('sha256', appSecret).update(accessToken).digest('hex');
      const url = new URL(`https://graph.facebook.com/${version}/me/adaccounts`);
      url.searchParams.set('fields', 'id,account_id,name,currency,timezone_name,account_status');
      url.searchParams.set('limit', '100');
      url.searchParams.set('access_token', accessToken);
      url.searchParams.set('appsecret_proof', proof);
      const response = await fetch(url, { signal: AbortSignal.timeout(15000) });
      const payload = await response.json() as {
        data?: Array<{ id?: string; account_id?: string; name?: string; currency?: string; timezone_name?: string; account_status?: number }>;
      };
      if (!response.ok || !Array.isArray(payload.data)) {
        return res.status(502).json({ error: 'Meta could not return ad accounts for this connection.' });
      }
      const accounts = payload.data
        .filter((account) => account.id && (account.account_id || account.id.startsWith('act_')) && account.account_status === 1)
        .map((account) => ({
          accountId: String(account.account_id || account.id!.replace(/^act_/, '')),
          name: String(account.name || account.account_id || account.id),
          currency: account.currency || null,
          timezone: account.timezone_name || null,
          status: typeof account.account_status === 'number' ? account.account_status : null,
          selected: String(account.account_id || account.id!.replace(/^act_/, '')) === connection.external_account_id,
        }));
      return res.json({ accounts });
    } catch (error) {
      next(error);
    }
  });

  // Validate the selected account against Meta itself before saving it to this tenant's integration.
  app.post('/api/integrations/meta/ad-accounts/select', requireAuth, async (req: any, res, next) => {
    try {
      if (!serviceDb) return res.status(503).json({ error: 'Secure Meta connection is not configured.' });
      const orgId = String(req.headers['x-organization-id'] || req.body?.organizationId || '');
      const accountId = String(req.body?.accountId || '');
      if (!orgId || orgId === 'all' || !/^[0-9a-f-]{36}$/i.test(orgId)) {
        return res.status(400).json({ error: 'Select a valid workspace.' });
      }
      if (!/^\\d{5,30}$/.test(accountId)) return res.status(400).json({ error: 'Invalid Meta ad account ID.' });
      if (!(await assertOrgAccess(req, res, orgId, 'integrations.write'))) return;
      const { data: connection, error } = await serviceDb.from('integration_connections')
        .select('id').eq('organization_id', orgId).eq('provider_key', 'meta_ads').maybeSingle();
      if (error || !connection) return res.status(409).json({ error: 'Connect a Meta account first.' });

      const accessToken = await getMetaAccessToken(serviceDb, connection.id);
      const appSecret = requiredEnv('META_APP_SECRET');
      const version = graphVersion();
      const proof = crypto.createHmac('sha256', appSecret).update(accessToken).digest('hex');
      const url = new URL(`https://graph.facebook.com/${version}/act_${accountId}`);
      url.searchParams.set('fields', 'id,account_id,name,currency,timezone_name,account_status');
      url.searchParams.set('access_token', accessToken);
      url.searchParams.set('appsecret_proof', proof);
      const response = await fetch(url, { signal: AbortSignal.timeout(15000) });
      const account = await response.json() as {
        id?: string; account_id?: string; name?: string; currency?: string; timezone_name?: string; account_status?: number;
      };
      if (!response.ok || !account.id || account.account_status !== 1 || String(account.account_id || account.id.replace(/^act_/, '')) !== accountId) {
        return res.status(403).json({ error: 'This ad account is not accessible with the authorised Meta connection.' });
      }

      const label = String(account.name || accountId).slice(0, 160);
      const { error: updateError } = await serviceDb.from('integration_connections').update({
        external_account_id: accountId,
        account_label: label,
        status: 'connected',
        error_detail: null,
      }).eq('id', connection.id).eq('organization_id', orgId);
      if (updateError) return res.status(500).json({ error: 'Unable to save the selected Meta ad account.' });
      const actor = req.user as UserProfile;
      const { recordAuditLogDb } = await import('./supabaseRepo.ts');
      await recordAuditLogDb(serviceDb, {
        organizationId: orgId,
        actorUserId: actor.id,
        actorName: actor.fullName,
        action: 'META_AD_ACCOUNT_SELECTED',
        entityType: 'integration_connections',
        entityId: connection.id,
        details: `Selected Meta ad account ${accountId} (${label}).`,
      });
      return res.json({
        selected: true,
        account: { accountId, name: label, currency: account.currency || null, timezone: account.timezone_name || null },
      });
    } catch (error) {
      next(error);
    }
  });

}
