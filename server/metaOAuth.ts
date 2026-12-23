import crypto from 'node:crypto';
import type { Express, Response, NextFunction } from 'express';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { UserProfile } from '../src/types/dspSmart.ts';
import {
  deleteMetaAccessToken,
  getMetaAccessToken,
  storeMetaAccessToken,
} from './metaVault.ts';
import { isValidSupabaseKey, normalizeEnvValue } from './dataStore.ts';
import { mapMetaGraphOAuthError } from './metaOAuthConfig.ts';
import { resolvePlatformAdminAuthorization } from './platformAdminAuth.ts';
import { buildOrgBillingSummaryLive, checkMutationAllowedAndQuotaLive } from './trialEngine.ts';
import {
  canUserAccessOrganizationDb,
  getUserPermissionsForOrgDb,
  recordAuditLogDb,
} from './supabaseRepo.ts';

type AuthMiddleware = (req: any, res: Response, next: NextFunction) => any;
type OrgAuthorizer = (
  req: any,
  res: Response,
  orgId: string,
  permission?: string | string[]
) => Promise<boolean>;

export interface MetaOAuthRateLimitConfig {
  windowMs?: number;
  startMax?: number;
  callbackMax?: number;
  adAccountsMax?: number;
}

export interface MetaOAuthOptions {
  serviceDb: SupabaseClient | null;
  requireAuth: AuthMiddleware;
  assertOrgAccess: OrgAuthorizer;
  rateLimit?: MetaOAuthRateLimitConfig;
  fetchImpl?: typeof fetch;
  canUserAccessOrg?: typeof canUserAccessOrganizationDb;
  getUserPermissionsForOrg?: typeof getUserPermissionsForOrgDb;
  recordAuditLog?: typeof recordAuditLogDb;
  checkMutationAllowed?: typeof checkMutationAllowedAndQuotaLive;
  getBillingSummary?: typeof buildOrgBillingSummaryLive;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STATE_TTL_MS = 10 * 60 * 1000;
const REQUIRED_SCOPES = ['ads_read', 'ads_management'];

class MetaConfigError extends Error {
  status = 503;
  code: string;
  constructor(code: string) {
    super('Meta integration is not properly configured on the server.');
    this.name = 'MetaConfigError';
    this.code = code;
  }
}

interface MetaOAuthConfig {
  appId: string;
  appSecret: string;
  redirectUri: string;
  loginConfigId: string;
  graphVersion: string;
  appUrl: URL;
}

function isPlaceholderValue(val: string): boolean {
  const lower = val.toLowerCase();
  return (
    !val ||
    val.startsWith('MY_') ||
    val.startsWith('<') ||
    val.endsWith('>') ||
    lower.startsWith('your_') ||
    lower.startsWith('your-') ||
    lower.includes('placeholder') ||
    lower === 'changeme'
  );
}

function readRequiredMetaVar(name: string, options: { allowWhitespace?: boolean } = {}): string {
  const value = normalizeEnvValue(process.env[name]);
  if (!value || isPlaceholderValue(value) || (!options.allowWhitespace && /\s/.test(value))) {
    throw new MetaConfigError(`INVALID_OR_MISSING_${name}`);
  }
  return value;
}

function resolvePublicAppUrl(): URL {
  const raw =
    normalizeEnvValue(process.env.APP_URL) ||
    normalizeEnvValue(process.env.FRONTEND_URL);
  if (!raw || isPlaceholderValue(raw)) {
    throw new MetaConfigError('MISSING_APP_URL');
  }
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new MetaConfigError('INVALID_APP_URL');
  }
  const isLocal = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
  if (url.protocol !== 'https:' && !isLocal) {
    throw new MetaConfigError('INSECURE_APP_URL');
  }
  return url;
}

function safeRedirectFallbackUrl(): URL {
  try {
    return resolvePublicAppUrl();
  } catch {
    return new URL('https://dsp-crm-theta.vercel.app');
  }
}

function resolveMetaOAuthConfig(options: { requireSecret?: boolean } = {}): MetaOAuthConfig {
  const appId = readRequiredMetaVar('META_APP_ID');
  const appSecret = options.requireSecret ? readRequiredMetaVar('META_APP_SECRET', { allowWhitespace: true }) : '';
  const redirectUri = readRequiredMetaVar('META_REDIRECT_URI');
  const loginConfigId = readRequiredMetaVar('META_LOGIN_CONFIG_ID');
  const version = readRequiredMetaVar('META_GRAPH_API_VERSION');

  if (!/^v\d+\.\d+$/.test(version)) {
    throw new MetaConfigError('INVALID_META_GRAPH_API_VERSION');
  }

  const appUrl = resolvePublicAppUrl();
  let callback: URL;
  try {
    callback = new URL(redirectUri);
  } catch {
    throw new MetaConfigError('INVALID_META_REDIRECT_URI');
  }

  const isLocal = callback.hostname === 'localhost' || callback.hostname === '127.0.0.1';
  if (callback.protocol !== 'https:' && !isLocal) {
    throw new MetaConfigError('INSECURE_META_REDIRECT_URI');
  }
  if (callback.origin !== appUrl.origin) {
    throw new MetaConfigError('META_REDIRECT_URI_ORIGIN_MISMATCH');
  }
  if (callback.pathname !== '/api/meta/oauth/callback') {
    throw new MetaConfigError('META_REDIRECT_URI_PATH_INVALID');
  }

  return {
    appId,
    appSecret,
    redirectUri,
    loginConfigId,
    graphVersion: version,
    appUrl,
  };
}

function hasValidServiceRole(serviceDb: SupabaseClient | null): serviceDb is SupabaseClient {
  if (!serviceDb) return false;
  const key = normalizeEnvValue(process.env.SUPABASE_SERVICE_ROLE_KEY);
  return isValidSupabaseKey(key);
}

function createRateLimiter(windowMs: number, maxRequests: number) {
  const hits = new Map<string, { count: number; resetAt: number }>();

  return (key: string): { allowed: boolean; retryAfterSec: number } => {
    const now = Date.now();
    if (hits.size > 1000) {
      for (const [k, entry] of hits.entries()) {
        if (entry.resetAt <= now) hits.delete(k);
      }
    }
    const existing = hits.get(key);
    if (!existing || existing.resetAt <= now) {
      hits.set(key, { count: 1, resetAt: now + windowMs });
      return { allowed: true, retryAfterSec: 0 };
    }
    if (existing.count >= maxRequests) {
      const retryAfterSec = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
      return { allowed: false, retryAfterSec };
    }
    existing.count += 1;
    return { allowed: true, retryAfterSec: 0 };
  };
}

function hasBodyOrganizationId(req: any): boolean {
  return Boolean(
    req.body &&
      typeof req.body === 'object' &&
      Object.prototype.hasOwnProperty.call(req.body, 'organizationId') &&
      req.body.organizationId !== undefined
  );
}

function resolveTrustedActiveWorkspaceOrgId(
  req: any,
  missingMessage = 'Select a valid workspace.'
): { orgId: string; error?: string } {
  if (hasBodyOrganizationId(req)) {
    return {
      orgId: '',
      error: 'Workspace organizationId must come from active workspace context, not the request body.',
    };
  }
  if (req.organizationId !== undefined && typeof req.organizationId !== 'string') {
    return { orgId: '', error: 'Invalid workspace context.' };
  }
  if (
    req.headers?.['x-organization-id'] !== undefined &&
    typeof req.headers['x-organization-id'] !== 'string'
  ) {
    return { orgId: '', error: 'Invalid workspace header.' };
  }
  if (req.query?.organizationId !== undefined && typeof req.query.organizationId !== 'string') {
    return { orgId: '', error: 'Invalid workspace query parameter.' };
  }

  const hasCtx = req.organizationId !== undefined;
  const hasHeader = req.headers?.['x-organization-id'] !== undefined;
  const ctxOrg = hasCtx ? req.organizationId.trim() : '';
  const headerOrg = hasHeader ? req.headers['x-organization-id'].trim() : '';

  if (hasCtx && !ctxOrg) {
    return { orgId: '', error: missingMessage };
  }
  if (hasHeader && !headerOrg) {
    return { orgId: '', error: missingMessage };
  }
  if (ctxOrg && headerOrg && ctxOrg.toLowerCase() !== headerOrg.toLowerCase()) {
    return { orgId: '', error: 'Workspace context mismatch.' };
  }

  const activeOrg = ctxOrg || headerOrg;
  if (!activeOrg || activeOrg === 'all' || activeOrg === 'org-dsp' || !UUID_REGEX.test(activeOrg)) {
    return { orgId: '', error: missingMessage };
  }

  if (req.query?.organizationId !== undefined) {
    const queryOrg = req.query.organizationId.trim();
    if (!queryOrg || queryOrg.toLowerCase() !== activeOrg.toLowerCase()) {
      return { orgId: '', error: 'Workspace context mismatch.' };
    }
  }

  return { orgId: activeOrg };
}

async function safeFetchJson<T>(
  fetchFn: typeof fetch,
  url: URL,
  label: string
): Promise<{ ok: boolean; status: number; payload: T | null }> {
  try {
    const response = await fetchFn(url, { method: 'GET', signal: AbortSignal.timeout(15000) });
    let payload: T | null = null;
    try {
      payload = (await response.json()) as T;
    } catch {
      payload = null;
    }
    return { ok: response.ok, status: response.status, payload };
  } catch (err) {
    console.error(`Meta Graph API request (${label}) network error:`, err instanceof Error ? err.name : 'unknown');
    return { ok: false, status: 502, payload: null };
  }
}

function isTokenExpired(tokenExpiresAt: unknown): boolean {
  if (typeof tokenExpiresAt !== 'string' || !tokenExpiresAt.trim()) return false;
  const parsed = Date.parse(tokenExpiresAt);
  return Number.isFinite(parsed) && parsed <= Date.now();
}

function classifyMetaGraphStatus(
  status: number,
  payload: any
): 'expired' | 'rate_limited' | 'other' {
  const errObj = payload?.error && typeof payload.error === 'object' ? payload.error : {};
  const code = Number(errObj.code);
  const subcode = Number(errObj.error_subcode);
  if (status === 401 || code === 190 || subcode === 463 || subcode === 458) {
    return 'expired';
  }
  if (
    status === 429 ||
    code === 4 ||
    code === 17 ||
    code === 32 ||
    code === 613 ||
    code === 80004
  ) {
    return 'rate_limited';
  }
  return 'other';
}

async function markMetaConnectionExpired(
  serviceDb: SupabaseClient,
  connectionId: string,
  orgId: string
): Promise<void> {
  try {
    await serviceDb
      .from('integration_connections')
      .update({
        status: 'expired',
        error_detail: 'Meta authorization expired or was revoked. Reconnect Meta Ads.',
      })
      .eq('id', connectionId)
      .eq('organization_id', orgId);
  } catch {
    // Non-fatal status update failure
  }
}

export function registerMetaOAuthRoutes(
  app: Express,
  {
    serviceDb,
    requireAuth,
    assertOrgAccess,
    rateLimit,
    fetchImpl = fetch,
    canUserAccessOrg = canUserAccessOrganizationDb,
    getUserPermissionsForOrg = getUserPermissionsForOrgDb,
    recordAuditLog = recordAuditLogDb,
    checkMutationAllowed = checkMutationAllowedAndQuotaLive,
    getBillingSummary = buildOrgBillingSummaryLive,
  }: MetaOAuthOptions
): void {
  const windowMs = rateLimit?.windowMs ?? 60_000;
  const checkStartLimit = createRateLimiter(windowMs, rateLimit?.startMax ?? 10);
  const checkCallbackLimit = createRateLimiter(windowMs, rateLimit?.callbackMax ?? 20);
  const checkAdAccountsLimit = createRateLimiter(windowMs, rateLimit?.adAccountsMax ?? 30);

  // Start: authenticated user + tenant permission, then issue a short-lived one-time state.
  app.get('/api/integrations/meta/oauth/start', requireAuth, async (req: any, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const rateKey = `start:${req.user?.id || 'anon'}:${req.ip || 'unknown'}`;
      const rate = checkStartLimit(rateKey);
      if (!rate.allowed) {
        res.setHeader('Retry-After', String(rate.retryAfterSec));
        return res.status(429).json({ error: 'Too many Meta OAuth initiation requests. Please try again shortly.' });
      }

      if (!hasValidServiceRole(serviceDb)) {
        return res.status(503).json({ error: 'Secure server-side credential storage is not configured.' });
      }

      if (!req.user?.id || !UUID_REGEX.test(req.user.id)) {
        return res.status(401).json({ error: 'Authenticated workspace user required.' });
      }

      const { orgId, error: orgError } = resolveTrustedActiveWorkspaceOrgId(
        req,
        'Select a valid workspace before continuing.'
      );
      if (orgError) {
        return res.status(400).json({ error: orgError });
      }
      if (!(await assertOrgAccess(req, res, orgId, 'integrations.write'))) return;
      const lifecycleGate = await checkMutationAllowed(serviceDb, orgId);
      if (!lifecycleGate.allowed) {
        return res.status(lifecycleGate.statusCode).json({ error: lifecycleGate.reason, upgradeRequired: true });
      }

      const config = resolveMetaOAuthConfig({ requireSecret: true });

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
        console.error('Meta OAuth state creation failed:', stateError.code || 'unknown');
        return res.status(503).json({ error: 'Unable to start a secure Meta connection.' });
      }

      const authUrl = new URL(`https://www.facebook.com/${config.graphVersion}/dialog/oauth`);
      authUrl.searchParams.set('client_id', config.appId);
      authUrl.searchParams.set('redirect_uri', config.redirectUri);
      authUrl.searchParams.set('response_type', 'code');
      authUrl.searchParams.set('config_id', config.loginConfigId);
      authUrl.searchParams.set('state', rawState);
      authUrl.searchParams.set('override_default_response_type', 'true');
      return res.json({ authorizationUrl: authUrl.toString() });
    } catch (error) {
      if (error instanceof MetaConfigError) {
        console.error('Meta OAuth start config error:', error.code);
        return res.status(503).json({ error: error.message });
      }
      console.error('Meta OAuth start failed:', error instanceof Error ? error.name : 'unknown');
      return res.status(500).json({ error: 'Unable to initiate Meta authorization.' });
    }
  });

  // Callback is intentionally unauthenticated at HTTP level: Meta redirects the browser here.
  // The one-time state restores identity/tenant context and is atomically consumed before code exchange.
  app.get('/api/meta/oauth/callback', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');

    const rate = checkCallbackLimit(`callback:${req.ip || 'unknown'}`);
    if (!rate.allowed) {
      res.setHeader('Retry-After', String(rate.retryAfterSec));
      return res.status(429).json({ error: 'Too many Meta OAuth callback requests. Please try again shortly.' });
    }

    const appUrl = safeRedirectFallbackUrl();
    const finish = (status: 'connected' | 'error', reason?: string) => {
      const target = new URL('/', appUrl);
      target.searchParams.set('meta_oauth', status);
      if (reason) target.searchParams.set('reason', reason);
      return res.redirect(303, target.toString());
    };

    try {
      if (!hasValidServiceRole(serviceDb)) {
        return finish('error', 'server_not_configured');
      }

      let config: MetaOAuthConfig;
      try {
        config = resolveMetaOAuthConfig({ requireSecret: true });
      } catch (cfgErr) {
        if (cfgErr instanceof MetaConfigError) {
          console.error('Meta OAuth callback config error:', cfgErr.code);
        }
        return finish('error', 'server_not_configured');
      }

      const rawState = typeof req.query.state === 'string' ? req.query.state : '';
      if (!/^[A-Za-z0-9_-]{40,100}$/.test(rawState)) {
        return finish('error', 'invalid_state');
      }
      const stateHash = crypto.createHash('sha256').update(rawState).digest('hex');
      const { data: consumed, error: consumeError } = await serviceDb.rpc('consume_meta_oauth_state', {
        p_state_hash: stateHash,
      });
      if (consumeError || !Array.isArray(consumed) || consumed.length !== 1) {
        return finish('error', 'expired_or_replayed_state');
      }
      const { user_id: userId, organization_id: orgId } = consumed[0] as {
        user_id: string;
        organization_id: string;
      };
      if (!UUID_REGEX.test(userId) || !UUID_REGEX.test(orgId)) {
        return finish('error', 'invalid_state');
      }

      if (
        req.query.error !== undefined ||
        req.query.error_description !== undefined ||
        req.query.error_reason !== undefined
      ) {
        return finish('error', 'authorization_denied');
      }
      const code = typeof req.query.code === 'string' ? req.query.code : '';
      if (!code || code.length < 10 || code.length > 4096 || /[\s\r\n\0]/.test(code)) {
        return finish('error', 'missing_authorization_code');
      }

      // Revalidate the initiating account and current tenant permissions; state alone is not authority.
      const [authUserRes, profileRes, teamMemberRes] = await Promise.all([
        serviceDb.auth.admin.getUserById(userId),
        serviceDb
          .from('user_profiles')
          .select('id, full_name, email, avatar_initials, status, is_platform_super_admin, platform_role')
          .eq('id', userId)
          .maybeSingle(),
        serviceDb
          .from('platform_team_members')
          .select('platform_role, is_active')
          .eq('user_id', userId)
          .maybeSingle(),
      ]);
      if (
        authUserRes.error ||
        !authUserRes.data?.user ||
        profileRes.error ||
        !profileRes.data ||
        teamMemberRes.error ||
        (profileRes.data.status && profileRes.data.status !== 'active')
      ) {
        return finish('error', 'initiating_user_unavailable');
      }
      const profile = profileRes.data;
      const resolvedAuth = resolvePlatformAdminAuthorization({
        profile,
        teamMember: teamMemberRes.data,
      });
      const isPlatformAdmin = resolvedAuth.isPlatformAdmin;
      const user: UserProfile = {
        id: userId,
        fullName: profile.full_name || authUserRes.data.user.email || 'Workspace User',
        email: profile.email || authUserRes.data.user.email || '',
        avatarInitials: profile.avatar_initials || 'U',
        isPlatformSuperAdmin: resolvedAuth.isSuperAdmin,
      };
      const allowed = await canUserAccessOrg(serviceDb, user, orgId, isPlatformAdmin);
      const permissions = allowed
        ? await getUserPermissionsForOrg(serviceDb, user, orgId, isPlatformAdmin)
        : [];
      if (!allowed || (!permissions.includes('*') && !permissions.includes('integrations.write'))) {
        return finish('error', 'workspace_access_changed');
      }

      const tokenUrl = new URL(`https://graph.facebook.com/${config.graphVersion}/oauth/access_token`);
      tokenUrl.searchParams.set('client_id', config.appId);
      tokenUrl.searchParams.set('client_secret', config.appSecret);
      tokenUrl.searchParams.set('redirect_uri', config.redirectUri);
      tokenUrl.searchParams.set('code', code);

      const tokenRes = await safeFetchJson<{
        access_token?: string;
        token_type?: string;
        expires_in?: number;
        error?: { code?: number; error_subcode?: number; message?: string; type?: string };
      }>(
        fetchImpl,
        tokenUrl,
        'code_exchange'
      );
      if (!tokenRes.ok || typeof tokenRes.payload?.access_token !== 'string' || !tokenRes.payload.access_token) {
        const mapped = mapMetaGraphOAuthError(tokenRes.payload, config.redirectUri);
        console.error('Meta authorization-code exchange failed; HTTP status:', tokenRes.status, 'code:', mapped.code);
        return finish('error', mapped.reason);
      }

      // Exchange for a longer-lived user token; fail closed rather than silently keeping a short-lived token.
      const longUrl = new URL(`https://graph.facebook.com/${config.graphVersion}/oauth/access_token`);
      longUrl.searchParams.set('grant_type', 'fb_exchange_token');
      longUrl.searchParams.set('client_id', config.appId);
      longUrl.searchParams.set('client_secret', config.appSecret);
      longUrl.searchParams.set('fb_exchange_token', tokenRes.payload.access_token);
      const longRes = await safeFetchJson<{ access_token?: string; expires_in?: number }>(
        fetchImpl,
        longUrl,
        'long_lived_exchange'
      );
      const longAccessToken = longRes.payload?.access_token;
      const longExpiresIn = Number(longRes.payload?.expires_in);
      if (
        !longRes.ok ||
        typeof longAccessToken !== 'string' ||
        !longAccessToken ||
        !Number.isFinite(longExpiresIn) ||
        longExpiresIn <= 0
      ) {
        console.error('Meta long-lived token exchange failed; HTTP status:', longRes.status);
        return finish('error', 'token_lifecycle_exchange_failed');
      }

      const appSecretProof = crypto.createHmac('sha256', config.appSecret).update(longAccessToken).digest('hex');
      const permissionsUrl = new URL(`https://graph.facebook.com/${config.graphVersion}/me/permissions`);
      permissionsUrl.searchParams.set('access_token', longAccessToken);
      permissionsUrl.searchParams.set('appsecret_proof', appSecretProof);
      const permissionsRes = await safeFetchJson<{
        data?: Array<{ permission?: string; status?: string }>;
      }>(fetchImpl, permissionsUrl, 'permissions');
      const grantedScopes = (permissionsRes.payload?.data || [])
        .filter((item) => item.status === 'granted' && typeof item.permission === 'string')
        .map((item) => item.permission as string);
      if (!permissionsRes.ok || REQUIRED_SCOPES.some((scope) => !grantedScopes.includes(scope))) {
        console.error('Meta permissions validation failed; HTTP status:', permissionsRes.status);
        return finish('error', 'required_permissions_not_granted');
      }

      const meUrl = new URL(`https://graph.facebook.com/${config.graphVersion}/me`);
      meUrl.searchParams.set('fields', 'id,name');
      meUrl.searchParams.set('access_token', longAccessToken);
      meUrl.searchParams.set('appsecret_proof', appSecretProof);
      const meRes = await safeFetchJson<{ id?: string; name?: string }>(fetchImpl, meUrl, 'identity');
      if (!meRes.ok || !meRes.payload?.id) {
        console.error('Meta identity verification failed; HTTP status:', meRes.status);
        return finish('error', 'identity_verification_failed');
      }

      const tokenExpiresAt = new Date(Date.now() + longExpiresIn * 1000).toISOString();
      const pendingLabel = `Meta user: ${String(meRes.payload.name || meRes.payload.id).slice(0, 120)} (select an ad account)`;

      const { data: connection, error: connectionError } = await serviceDb
        .from('integration_connections')
        .upsert(
          {
            organization_id: orgId,
            provider_key: 'meta_ads',
            category: 'advertising',
            status: 'needs_setup',
            external_account_id: null,
            account_label: pendingLabel,
            granted_scopes: grantedScopes,
            token_expires_at: tokenExpiresAt,
            error_detail: null,
          },
          { onConflict: 'organization_id,provider_key' }
        )
        .select('id')
        .single();
      if (connectionError || !connection?.id) {
        console.error('Meta integration row upsert failed:', connectionError?.code || 'unknown');
        return finish('error', 'connection_record_failed');
      }

      try {
        await storeMetaAccessToken(serviceDb, connection.id, longAccessToken, {
          accountLabel: pendingLabel,
          grantedScopes,
          tokenExpiresAt,
        });
      } catch {
        await serviceDb
          .from('integration_connections')
          .update({
            status: 'error',
            error_detail: 'Secure credential storage failed.',
          })
          .eq('id', connection.id)
          .eq('organization_id', orgId);
        return finish('error', 'secure_storage_failed');
      }

      await recordAuditLog(serviceDb, {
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
  app.get('/api/integrations/meta/ad-accounts', requireAuth, async (req: any, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const rateKey = `ad_accounts_list:${req.user?.id || 'anon'}:${req.ip || 'unknown'}`;
      const rate = checkAdAccountsLimit(rateKey);
      if (!rate.allowed) {
        res.setHeader('Retry-After', String(rate.retryAfterSec));
        return res.status(429).json({
          error: 'Too many Meta ad account requests. Please wait a moment and try again.',
          code: 'RATE_LIMITED',
        });
      }
      if (!hasValidServiceRole(serviceDb)) {
        return res.status(503).json({ error: 'Secure Meta connection is not configured.' });
      }
      const { orgId, error: orgError } = resolveTrustedActiveWorkspaceOrgId(
        req,
        'Select a valid workspace before continuing.'
      );
      if (orgError) {
        return res.status(400).json({ error: orgError });
      }
      if (!(await assertOrgAccess(req, res, orgId, 'integrations.write'))) return;
      const lifecycleGate = await checkMutationAllowed(serviceDb, orgId);
      if (!lifecycleGate.allowed) {
        return res.status(lifecycleGate.statusCode).json({ error: lifecycleGate.reason, upgradeRequired: true });
      }

      const config = resolveMetaOAuthConfig({ requireSecret: true });

      const { data: connection, error } = await serviceDb
        .from('integration_connections')
        .select('id, external_account_id, status, token_expires_at')
        .eq('organization_id', orgId)
        .eq('provider_key', 'meta_ads')
        .maybeSingle();
      if (error || !connection) {
        return res.status(409).json({ error: 'Connect a Meta account before selecting an ad account.' });
      }
      if (connection.status === 'expired' || isTokenExpired(connection.token_expires_at)) {
        if (connection.status !== 'expired') {
          await markMetaConnectionExpired(serviceDb, connection.id, orgId);
        }
        return res.status(409).json({
          error: 'Your Meta Ads authorization has expired. Please reconnect Meta Ads in Integrations.',
          code: 'META_TOKEN_EXPIRED',
        });
      }
      if (connection.status !== 'connected') {
        return res.status(409).json({ error: 'Connect a Meta account before selecting an ad account.' });
      }

      let accessToken: string;
      try {
        accessToken = await getMetaAccessToken(serviceDb, connection.id);
      } catch {
        return res.status(409).json({ error: 'Meta credentials are unavailable. Reconnect the Meta account.' });
      }

      const proof = crypto.createHmac('sha256', config.appSecret).update(accessToken).digest('hex');
      const url = new URL(`https://graph.facebook.com/${config.graphVersion}/me/adaccounts`);
      url.searchParams.set('fields', 'id,account_id,name,currency,timezone_name,account_status');
      url.searchParams.set('limit', '100');
      url.searchParams.set('access_token', accessToken);
      url.searchParams.set('appsecret_proof', proof);
      const response = await safeFetchJson<{
        data?: Array<{
          id?: string;
          account_id?: string;
          name?: string;
          currency?: string;
          timezone_name?: string;
          account_status?: number;
        }>;
        error?: { code?: number; error_subcode?: number; message?: string };
      }>(fetchImpl, url, 'list_adaccounts');
      if (!response.ok || !Array.isArray(response.payload?.data)) {
        const failureKind = classifyMetaGraphStatus(response.status, response.payload);
        if (failureKind === 'expired') {
          await markMetaConnectionExpired(serviceDb, connection.id, orgId);
          return res.status(401).json({
            error: 'Your Meta Ads authorization has expired or been revoked. Please reconnect Meta Ads in Integrations.',
            code: 'META_TOKEN_EXPIRED',
          });
        }
        if (failureKind === 'rate_limited') {
          res.setHeader('Retry-After', '60');
          return res.status(429).json({
            error: 'Meta Ads API rate limit reached. Please wait a moment and try again.',
            code: 'META_RATE_LIMITED',
          });
        }
        return res.status(502).json({ error: 'Meta could not return ad accounts for this connection.' });
      }
      const accounts = response.payload.data
        .filter((account) => account.id && (account.account_id || account.id.startsWith('act_')) && account.account_status === 1)
        .map((account) => {
          const normalizedId = String(account.account_id || account.id!.replace(/^act_/, ''));
          return {
            accountId: normalizedId,
            name: String(account.name || normalizedId),
            currency: account.currency || null,
            timezone: account.timezone_name || null,
            selected: normalizedId === connection.external_account_id,
          };
        });
      return res.json({ accounts });
    } catch (error) {
      if (error instanceof MetaConfigError) {
        console.error('Meta ad-accounts config error:', error.code);
        return res.status(503).json({ error: error.message });
      }
      console.error('Meta ad-accounts error:', error instanceof Error ? error.name : 'unknown');
      return res.status(500).json({ error: 'Unable to retrieve Meta ad accounts.' });
    }
  });

  // Validate the selected account against Meta itself before saving it to this tenant's integration.
  app.post('/api/integrations/meta/ad-accounts/select', requireAuth, async (req: any, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const rateKey = `ad_accounts_select:${req.user?.id || 'anon'}:${req.ip || 'unknown'}`;
      const rate = checkAdAccountsLimit(rateKey);
      if (!rate.allowed) {
        res.setHeader('Retry-After', String(rate.retryAfterSec));
        return res.status(429).json({
          error: 'Too many Meta ad account selection requests. Please wait a moment and try again.',
          code: 'RATE_LIMITED',
        });
      }
      if (!hasValidServiceRole(serviceDb)) {
        return res.status(503).json({ error: 'Secure Meta connection is not configured.' });
      }
      // Resolve exclusively from trusted active organization context / header; reject body-supplied or mismatched org IDs.
      const { orgId, error: orgError } = resolveTrustedActiveWorkspaceOrgId(
        req,
        'Select a valid workspace.'
      );
      if (orgError) {
        return res.status(400).json({ error: orgError });
      }
      const accountId = typeof req.body?.accountId === 'string' ? req.body.accountId.trim() : '';
      if (!/^\d{5,30}$/.test(accountId)) {
        return res.status(400).json({ error: 'Invalid Meta ad account ID.' });
      }
      if (!(await assertOrgAccess(req, res, orgId, 'integrations.write'))) return;
      const lifecycleGate = await checkMutationAllowed(serviceDb, orgId);
      if (!lifecycleGate.allowed) {
        return res.status(lifecycleGate.statusCode).json({ error: lifecycleGate.reason, upgradeRequired: true });
      }

      const config = resolveMetaOAuthConfig({ requireSecret: true });

      const { data: connection, error } = await serviceDb
        .from('integration_connections')
        .select('id, status, external_account_id, token_expires_at')
        .eq('organization_id', orgId)
        .eq('provider_key', 'meta_ads')
        .maybeSingle();
      if (error || !connection) {
        return res.status(409).json({ error: 'Connect a Meta account first.' });
      }
      if (connection.status === 'expired' || isTokenExpired(connection.token_expires_at)) {
        if (connection.status !== 'expired') {
          await markMetaConnectionExpired(serviceDb, connection.id, orgId);
        }
        return res.status(409).json({
          error: 'Your Meta Ads authorization has expired. Please reconnect Meta Ads in Integrations.',
          code: 'META_TOKEN_EXPIRED',
        });
      }
      if (connection.status !== 'connected') {
        return res.status(409).json({ error: 'Connect a Meta account first.' });
      }
      if (!connection.external_account_id) {
        const summary = await getBillingSummary(serviceDb, orgId);
        const adMeter = summary.meters.find((meter) => meter.metric === 'ad_accounts');
        const { count: selectedAccounts, error: countError } = await serviceDb.from('integration_connections')
          .select('id', { count: 'exact', head: true }).eq('organization_id', orgId)
          .eq('category', 'advertising').eq('status', 'connected').not('external_account_id', 'is', null);
        if (countError) return res.status(503).json({ error: 'Unable to verify the current ad-account allowance.' });
        if (adMeter && (selectedAccounts || 0) >= adMeter.limit) {
          return res.status(402).json({
            error: `This plan allows ${adMeter.limit} connected advertising accounts. Upgrade your plan to add another.`,
            upgradeRequired: true,
            quota: { trigger: 'ad_accounts_limit_reached', currentUsed: selectedAccounts || 0, limit: adMeter.limit, warningTier: 100 },
          });
        }
      }

      let accessToken: string;
      try {
        accessToken = await getMetaAccessToken(serviceDb, connection.id);
      } catch {
        return res.status(409).json({ error: 'Meta credentials are unavailable. Reconnect the Meta account.' });
      }

      const proof = crypto.createHmac('sha256', config.appSecret).update(accessToken).digest('hex');
      const url = new URL(`https://graph.facebook.com/${config.graphVersion}/act_${accountId}`);
      url.searchParams.set('fields', 'id,account_id,name,currency,timezone_name,account_status');
      url.searchParams.set('access_token', accessToken);
      url.searchParams.set('appsecret_proof', proof);
      const response = await safeFetchJson<{
        id?: string;
        account_id?: string;
        name?: string;
        currency?: string;
        timezone_name?: string;
        account_status?: number;
        error?: { code?: number; error_subcode?: number; message?: string };
      }>(fetchImpl, url, 'verify_adaccount');
      if (!response.ok) {
        const failureKind = classifyMetaGraphStatus(response.status, response.payload);
        if (failureKind === 'expired') {
          await markMetaConnectionExpired(serviceDb, connection.id, orgId);
          return res.status(401).json({
            error: 'Your Meta Ads authorization has expired or been revoked. Please reconnect Meta Ads in Integrations.',
            code: 'META_TOKEN_EXPIRED',
          });
        }
        if (failureKind === 'rate_limited') {
          res.setHeader('Retry-After', '60');
          return res.status(429).json({
            error: 'Meta Ads API rate limit reached. Please wait a moment and try again.',
            code: 'META_RATE_LIMITED',
          });
        }
      }
      const account = response.payload;
      if (
        !response.ok ||
        !account?.id ||
        account.account_status !== 1 ||
        String(account.account_id || account.id.replace(/^act_/, '')) !== accountId
      ) {
        return res.status(403).json({ error: 'This ad account is not accessible with the authorised Meta connection.' });
      }

      const label = String(account.name || accountId).slice(0, 160);
      const { error: updateError } = await serviceDb
        .from('integration_connections')
        .update({
          external_account_id: accountId,
          account_label: label,
          status: 'connected',
          last_synced_at: new Date().toISOString(),
          error_detail: null,
        })
        .eq('id', connection.id)
        .eq('organization_id', orgId);
      if (updateError) {
        return res.status(500).json({ error: 'Unable to save the selected Meta ad account.' });
      }

      const actor = req.user as UserProfile;
      await recordAuditLog(serviceDb, {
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
        account: {
          accountId,
          name: label,
          currency: account.currency || null,
          timezone: account.timezone_name || null,
        },
      });
    } catch (error) {
      if (error instanceof MetaConfigError) {
        console.error('Meta ad-account select config error:', error.code);
        return res.status(503).json({ error: error.message });
      }
      console.error('Meta ad-account select error:', error instanceof Error ? error.name : 'unknown');
      return res.status(500).json({ error: 'Unable to select Meta ad account.' });
    }
  });

  // Disconnect Meta Ads: best-effort remote revocation, Vault secret deletion, clear ad-account link, and audit log.
  app.post('/api/integrations/meta/disconnect', requireAuth, async (req: any, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const rateKey = `meta_disconnect:${req.user?.id || 'anon'}:${req.ip || 'unknown'}`;
      const rate = checkAdAccountsLimit(rateKey);
      if (!rate.allowed) {
        res.setHeader('Retry-After', String(rate.retryAfterSec));
        return res.status(429).json({
          error: 'Too many disconnect requests. Please wait a moment and try again.',
          code: 'RATE_LIMITED',
        });
      }
      if (!hasValidServiceRole(serviceDb)) {
        return res.status(503).json({ error: 'Secure Meta connection is not configured.' });
      }
      const { orgId, error: orgError } = resolveTrustedActiveWorkspaceOrgId(
        req,
        'Select a valid workspace.'
      );
      if (orgError) {
        return res.status(400).json({ error: orgError });
      }
      if (!(await assertOrgAccess(req, res, orgId, 'integrations.write'))) return;

      const { data: connection, error } = await serviceDb
        .from('integration_connections')
        .select('id, status')
        .eq('organization_id', orgId)
        .eq('provider_key', 'meta_ads')
        .maybeSingle();
      if (error) {
        return res.status(500).json({ error: 'Unable to load workspace Meta connection.' });
      }
      if (!connection) {
        return res.json({ disconnected: true, alreadyDisconnected: true });
      }

      // Best-effort remote permission revocation on Meta; never block local Vault cleanup if unavailable.
      let remoteRevocation: 'revoked' | 'skipped' | 'failed' = 'skipped';
      if (connection.status === 'connected') {
        const appSecret = normalizeEnvValue(process.env.META_APP_SECRET);
        const graphVersion = normalizeEnvValue(process.env.META_GRAPH_API_VERSION);
        if (
          appSecret &&
          !isPlaceholderValue(appSecret) &&
          graphVersion &&
          /^v\d+\.\d+$/.test(graphVersion)
        ) {
          try {
            const accessToken = await getMetaAccessToken(serviceDb, connection.id);
            const proof = crypto.createHmac('sha256', appSecret).update(accessToken).digest('hex');
            const revokeUrl = new URL(`https://graph.facebook.com/${graphVersion}/me/permissions`);
            revokeUrl.searchParams.set('access_token', accessToken);
            revokeUrl.searchParams.set('appsecret_proof', proof);
            const revokeRes = await fetchImpl(revokeUrl, {
              method: 'DELETE',
              signal: AbortSignal.timeout(5000),
            });
            remoteRevocation = revokeRes.ok ? 'revoked' : 'failed';
          } catch {
            remoteRevocation = 'failed';
          }
        }
      }

      try {
        await deleteMetaAccessToken(serviceDb, connection.id);
      } catch {
        return res.status(503).json({
          error: 'Unable to securely remove Meta credentials from Vault.',
        });
      }

      // Clear selected ad-account reference so stale account IDs never persist after disconnect.
      const { error: clearError } = await serviceDb
        .from('integration_connections')
        .update({
          external_account_id: null,
          status: 'disconnected',
          error_detail: null,
        })
        .eq('id', connection.id)
        .eq('organization_id', orgId);
      if (clearError) {
        return res.status(500).json({ error: 'Unable to finalize Meta disconnection.' });
      }

      const actor = req.user as UserProfile;
      await recordAuditLog(serviceDb, {
        organizationId: orgId,
        actorUserId: actor.id,
        actorName: actor.fullName,
        action: 'META_ADS_DISCONNECTED',
        entityType: 'integration_connections',
        entityId: connection.id,
        details: `Meta Ads disconnected and Vault credential deleted (remote revocation: ${remoteRevocation}).`,
      });

      return res.json({ disconnected: true, remoteRevocation });
    } catch (error) {
      console.error('Meta disconnect error:', error instanceof Error ? error.name : 'unknown');
      return res.status(500).json({ error: 'Unable to disconnect Meta Ads.' });
    }
  });
}
