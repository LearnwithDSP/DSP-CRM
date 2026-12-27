import crypto from 'node:crypto';
import type { Express, Request, Response, NextFunction } from 'express';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { UserProfile } from '../src/types/dspSmart.ts';
import { checkMutationAllowedAndQuotaLive, buildOrgBillingSummaryLive } from './trialEngine.ts';
import {
  canUserAccessOrganizationDb,
  getUserPermissionsForOrgDb,
  normalizePlatformRole,
  recordAuditLogDb,
} from './supabaseRepo.ts';
import {
  buildProviderOAuthDialogUrl,
  hashOAuthValue,
  mapMetaGraphOAuthError,
  MetaProviderConfigError,
  resolveProviderMetaConfig,
  type MetaProviderSlug,
  type ProviderMetaOAuthConfig,
} from './metaOAuthConfig.ts';

type AuthMiddleware = (req: any, res: Response, next: NextFunction) => any;
type OrgAuthorizer = (
  req: any,
  res: Response,
  orgId: string,
  permission?: string | string[]
) => Promise<boolean>;

export interface ProviderRoutesOptions {
  serviceDb: SupabaseClient | null;
  requireAuth: AuthMiddleware;
  assertOrgAccess: OrgAuthorizer;
  fetchImpl?: typeof fetch;
  canUserAccessOrg?: typeof canUserAccessOrganizationDb;
  getUserPermissionsForOrg?: typeof getUserPermissionsForOrgDb;
  recordAuditLog?: typeof recordAuditLogDb;
  stateSecret?: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STATE_TTL_MS = 10 * 60 * 1000;
const MAX_CODE_CACHE = 4000;
const META_SOCIAL_REQUIRED_SCOPES = [
  'pages_show_list',
  'pages_read_engagement',
  'pages_manage_posts',
  'instagram_basic',
  'instagram_content_publish',
];

function resolveActiveProviderOrg(req: any): { orgId: string; error?: string } {
  const header = typeof req.headers?.['x-organization-id'] === 'string'
    ? req.headers['x-organization-id'].trim()
    : '';
  const ctxOrg = typeof req.organizationId === 'string' ? req.organizationId.trim() : '';
  const query = typeof req.query?.organizationId === 'string' ? req.query.organizationId.trim() : '';
  const bodyOrg =
    req.body && typeof req.body === 'object' && typeof req.body.organizationId === 'string'
      ? req.body.organizationId.trim()
      : '';

  if (ctxOrg && header && ctxOrg.toLowerCase() !== header.toLowerCase()) {
    return { orgId: '', error: 'Workspace context mismatch.' };
  }
  const active = ctxOrg || header;
  if (!active || active === 'all' || !UUID.test(active)) {
    return { orgId: '', error: 'Select one active workspace.' };
  }
  if (query && query.toLowerCase() !== active.toLowerCase()) {
    return { orgId: '', error: 'Workspace context mismatch.' };
  }
  if (bodyOrg && bodyOrg.toLowerCase() !== active.toLowerCase()) {
    return { orgId: '', error: 'Workspace context mismatch.' };
  }
  return { orgId: active };
}

function activeOrg(req: Request): string {
  return resolveActiveProviderOrg(req).orgId;
}

function safeText(value: unknown, max = 500): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function parseProviderSlug(raw: unknown): MetaProviderSlug | null {
  if (raw === 'social' || raw === 'meta_social') return 'social';
  if (raw === 'whatsapp' || raw === 'whatsapp_business') return 'whatsapp';
  return null;
}

async function providerSecret(db: SupabaseClient, orgId: string, provider: string): Promise<string> {
  const { data, error } = await db.rpc('get_provider_secret', {
    p_organization_id: orgId,
    p_provider_key: provider,
  });
  if (error || typeof data !== 'string' || !data) throw new Error('Provider credentials are not connected.');
  return data;
}

async function saveConnection(
  db: SupabaseClient,
  orgId: string,
  provider: string,
  category: string,
  label: string,
  scopes: string[] = [],
  accountCount = 1,
  status: 'connected' | 'needs_setup' | 'expired' = 'connected',
  errorDetail: string | null = null
): Promise<void> {
  const { error } = await db.from('integration_connections').upsert({
    organization_id: orgId,
    provider_key: provider,
    category,
    status,
    account_label: label,
    account_count: Math.max(1, Math.floor(accountCount)),
    granted_scopes: scopes,
    token_expires_at: null,
    last_synced_at: new Date().toISOString(),
    error_detail: errorDetail,
  }, { onConflict: 'organization_id,provider_key' });
  if (error) throw new Error('Unable to save provider connection.');
}

async function readConnection(db: SupabaseClient, orgId: string, provider: string) {
  const { data } = await db.from('integration_connections')
    .select('id,provider_key,category,status,account_label,granted_scopes,token_expires_at,last_synced_at,error_detail')
    .eq('organization_id', orgId).eq('provider_key', provider).maybeSingle();
  return data || null;
}

function createSignedProviderState(provider: MetaProviderSlug, secret: string): string {
  const prefix = provider === 'whatsapp' ? 'wa' : 'so';
  const nonce = crypto.randomBytes(24).toString('base64url');
  const payload = `${prefix}.${nonce}`;
  const sig = crypto.createHmac('sha256', secret).update(payload).digest('base64url').slice(0, 24);
  return `${payload}.${sig}`;
}

function verifySignedProviderState(
  rawState: string,
  secret: string
): MetaProviderSlug | null {
  if (!/^(wa|so)\.[A-Za-z0-9_-]{20,64}\.[A-Za-z0-9_-]{16,32}$/.test(rawState)) {
    return null;
  }
  const [prefix, nonce, sig] = rawState.split('.');
  const payload = `${prefix}.${nonce}`;
  const expected = crypto.createHmac('sha256', secret).update(payload).digest('base64url').slice(0, 24);
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  return prefix === 'wa' ? 'whatsapp' : 'social';
}

export function registerProviderConnectionRoutes(
  app: Express,
  {
    serviceDb,
    requireAuth,
    assertOrgAccess,
    fetchImpl = fetch,
    canUserAccessOrg = canUserAccessOrganizationDb,
    getUserPermissionsForOrg = getUserPermissionsForOrgDb,
    recordAuditLog = recordAuditLogDb,
    stateSecret = process.env.SESSION_SIGNING_SECRET?.trim() ||
      process.env.META_APP_SECRET?.trim() ||
      crypto.randomBytes(32).toString('hex'),
  }: ProviderRoutesOptions
): void {
  const consumedCodeHashes = new Set<string>();

  const claimOneTimeAuthCode = (code: string): boolean => {
    const hash = hashOAuthValue(code);
    if (consumedCodeHashes.has(hash)) return false;
    if (consumedCodeHashes.size >= MAX_CODE_CACHE) {
      const oldest = consumedCodeHashes.values().next().value;
      if (oldest) consumedCodeHashes.delete(oldest);
    }
    consumedCodeHashes.add(hash);
    return true;
  };

  async function safeGraphJson<T>(
    url: string | URL,
    init?: RequestInit
  ): Promise<{ ok: boolean; status: number; payload: T | null }> {
    try {
      const response = await fetchImpl(url, {
        ...init,
        signal: AbortSignal.timeout(15000),
      });
      let payload: T | null = null;
      try {
        payload = (await response.json()) as T;
      } catch {
        payload = null;
      }
      return { ok: response.ok, status: response.status, payload };
    } catch {
      return { ok: false, status: 502, payload: null };
    }
  }

  async function discoverWhatsAppAssets(params: {
    config: ProviderMetaOAuthConfig;
    accessToken: string;
    sessionInfo?: Record<string, unknown>;
  }): Promise<{ wabaId: string; phoneNumberId: string; displayPhoneNumber: string | null; verifiedName: string | null } | { error: string; reason: string }> {
    const { config, accessToken, sessionInfo } = params;
    const proofValue = crypto.createHmac('sha256', config.appSecret).update(accessToken).digest('hex');

    let wabaId = safeText(
      sessionInfo?.waba_id || sessionInfo?.wabaId || sessionInfo?.whatsapp_business_account_id,
      100
    );
    let phoneNumberId = safeText(
      sessionInfo?.phone_number_id || sessionInfo?.phoneNumberId,
      100
    );

    if (!wabaId) {
      const debugUrl = new URL(`https://graph.facebook.com/${config.graphVersion}/debug_token`);
      debugUrl.searchParams.set('input_token', accessToken);
      debugUrl.searchParams.set('access_token', `${config.appId}|${config.appSecret}`);
      const debugRes = await safeGraphJson<{
        data?: {
          is_valid?: boolean;
          granular_scopes?: Array<{ scope?: string; target_ids?: string[] }>;
        };
      }>(debugUrl);
      const scopes = debugRes.payload?.data?.granular_scopes || [];
      const waScope = scopes.find(
        (s) =>
          (s.scope === 'whatsapp_business_management' || s.scope === 'whatsapp_business_messaging') &&
          Array.isArray(s.target_ids) &&
          s.target_ids.length > 0
      );
      if (waScope?.target_ids?.[0]) {
        wabaId = safeText(waScope.target_ids[0], 100);
      }
    }

    if (!wabaId) {
      return {
        reason: 'whatsapp_assets_missing',
        error: 'WhatsApp onboarding completed without returning a WhatsApp Business Account ID. Retry setup and select your WhatsApp Business Account.',
      };
    }

    const wabaUrl = new URL(`https://graph.facebook.com/${config.graphVersion}/${wabaId}/phone_numbers`);
    wabaUrl.searchParams.set('fields', 'id,display_phone_number,verified_name');
    wabaUrl.searchParams.set('access_token', accessToken);
    wabaUrl.searchParams.set('appsecret_proof', proofValue);
    const wabaRes = await safeGraphJson<{
      data?: Array<{ id?: string; display_phone_number?: string; verified_name?: string }>;
    }>(wabaUrl);
    const wabaPhones = Array.isArray(wabaRes.payload?.data) ? wabaRes.payload!.data : [];

    if (!phoneNumberId && wabaPhones.length > 0) {
      phoneNumberId = safeText(wabaPhones[0]?.id, 100);
    }

    if (!phoneNumberId) {
      return {
        reason: 'whatsapp_assets_missing',
        error: 'No WhatsApp Business phone number was found under the authorized WhatsApp Business Account.',
      };
    }

    if (!wabaRes.ok || !wabaPhones.some((phone) => phone.id === phoneNumberId)) {
      return {
        reason: 'whatsapp_phone_mismatch',
        error: 'The selected phone number does not belong to the authorized WhatsApp Business Account.',
      };
    }

    const phoneUrl = new URL(`https://graph.facebook.com/${config.graphVersion}/${phoneNumberId}`);
    phoneUrl.searchParams.set('fields', 'id,display_phone_number,verified_name');
    phoneUrl.searchParams.set('access_token', accessToken);
    phoneUrl.searchParams.set('appsecret_proof', proofValue);
    const phoneRes = await safeGraphJson<{
      id?: string;
      display_phone_number?: string;
      verified_name?: string;
    }>(phoneUrl);
    if (!phoneRes.ok || phoneRes.payload?.id !== phoneNumberId) {
      return {
        reason: 'whatsapp_phone_unverified',
        error: 'Unable to verify the WhatsApp phone number returned by Meta.',
      };
    }

    return {
      wabaId,
      phoneNumberId,
      displayPhoneNumber: phoneRes.payload.display_phone_number || null,
      verifiedName: phoneRes.payload.verified_name || null,
    };
  }

  async function finalizeProviderOAuthCode(params: {
    provider: MetaProviderSlug;
    orgId: string;
    actorUserId: string;
    actorName: string;
    code: string;
    config: ProviderMetaOAuthConfig;
    sessionInfo?: Record<string, unknown>;
  }): Promise<
    | { ok: true; payload: Record<string, unknown> }
    | { ok: false; status: number; code: string; reason: string; error: string }
  > {
    const { provider, orgId, actorUserId, actorName, code, config, sessionInfo } = params;
    const providerKey = provider === 'social' ? 'meta_social' : 'whatsapp_business';

    if (!serviceDb) {
      return {
        ok: false,
        status: 503,
        code: 'STORAGE_UNAVAILABLE',
        reason: 'server_not_configured',
        error: 'Secure provider storage is unavailable.',
      };
    }

    if (!claimOneTimeAuthCode(code)) {
      return {
        ok: false,
        status: 409,
        code: 'META_CODE_ALREADY_USED',
        reason: 'authorization_code_expired_or_used',
        error: 'This Meta authorization code was already processed. Start a new connection if needed.',
      };
    }

    const tokenUrl = new URL(`https://graph.facebook.com/${config.graphVersion}/oauth/access_token`);
    tokenUrl.searchParams.set('client_id', config.appId);
    tokenUrl.searchParams.set('client_secret', config.appSecret);
    tokenUrl.searchParams.set('redirect_uri', config.redirectUri);
    tokenUrl.searchParams.set('code', code);

    const tokenRes = await safeGraphJson<{
      access_token?: string;
      expires_in?: number;
      error?: { code?: number; error_subcode?: number; message?: string; type?: string };
    }>(tokenUrl, { method: 'GET' });

    if (!tokenRes.ok || !tokenRes.payload?.access_token) {
      const mapped = mapMetaGraphOAuthError(tokenRes.payload, config.redirectUri);
      console.error(
        `[Meta ${provider} OAuth] code exchange failed: code=${mapped.code} status=${tokenRes.status}`
      );
      return {
        ok: false,
        status: mapped.status,
        code: mapped.code,
        reason: mapped.reason,
        error: mapped.message,
      };
    }

    let accessToken = tokenRes.payload.access_token;
    let expiresIn = Number(tokenRes.payload.expires_in || 0);
    const proof = () => crypto.createHmac('sha256', config.appSecret).update(accessToken).digest('hex');

    if (provider === 'social') {
      const permissionsUrl = new URL(`https://graph.facebook.com/${config.graphVersion}/me/permissions`);
      permissionsUrl.searchParams.set('access_token', accessToken);
      permissionsUrl.searchParams.set('appsecret_proof', proof());
      const permissionsRes = await safeGraphJson<{
        data?: Array<{ permission?: string; status?: string }>;
      }>(permissionsUrl);
      const granted = (permissionsRes.payload?.data || [])
        .filter((item) => item.status === 'granted' && typeof item.permission === 'string')
        .map((item) => item.permission as string);
      if (!permissionsRes.ok || META_SOCIAL_REQUIRED_SCOPES.some((scope) => !granted.includes(scope))) {
        return {
          ok: false,
          status: 422,
          code: 'REQUIRED_PERMISSIONS_NOT_GRANTED',
          reason: 'required_permissions_not_granted',
          error:
            'Meta did not grant every required Facebook Page and Instagram publishing permission. Review the app permissions and try again.',
        };
      }

      const longUrl = new URL(`https://graph.facebook.com/${config.graphVersion}/oauth/access_token`);
      longUrl.searchParams.set('grant_type', 'fb_exchange_token');
      longUrl.searchParams.set('client_id', config.appId);
      longUrl.searchParams.set('client_secret', config.appSecret);
      longUrl.searchParams.set('fb_exchange_token', accessToken);
      const longRes = await safeGraphJson<{ access_token?: string; expires_in?: number }>(longUrl);
      if (longRes.ok && longRes.payload?.access_token) {
        accessToken = longRes.payload.access_token;
        expiresIn = Number(longRes.payload.expires_in || 0);
      }

      const pagesUrl = new URL(`https://graph.facebook.com/${config.graphVersion}/me/accounts`);
      pagesUrl.searchParams.set('fields', 'id,name,instagram_business_account{id,username}');
      pagesUrl.searchParams.set('limit', '100');
      pagesUrl.searchParams.set('access_token', accessToken);
      pagesUrl.searchParams.set('appsecret_proof', proof());
      const pagesRes = await safeGraphJson<{
        data?: Array<{ id?: string; name?: string; instagram_business_account?: { id?: string; username?: string } }>;
      }>(pagesUrl);
      if (!pagesRes.ok || !Array.isArray(pagesRes.payload?.data)) {
        return {
          ok: false,
          status: 422,
          code: 'META_PAGES_UNAVAILABLE',
          reason: 'pages_unavailable',
          error: 'Meta did not return accessible Facebook Pages. Confirm Page permissions and asset access.',
        };
      }

      const pageCount = pagesRes.payload.data.length;
      const instagramCount = pagesRes.payload.data.filter((page) => page.instagram_business_account?.id).length;
      const newSocialAccountCount = pageCount + instagramCount;
      const billingSummary = await buildOrgBillingSummaryLive(serviceDb, orgId);
      const socialMeter = billingSummary.meters.find((meter) => meter.metric === 'social_accounts');
      const { data: otherSocialConnections } = await serviceDb.from('integration_connections')
        .select('provider_key,account_count').eq('organization_id', orgId)
        .eq('category', 'social').eq('status', 'connected').neq('provider_key', providerKey);
      const otherSocialAccountCount = (otherSocialConnections || []).reduce(
        (sum: number, row: any) => sum + Math.max(1, Number(row.account_count || 1)), 0
      );
      if (socialMeter && otherSocialAccountCount + newSocialAccountCount > socialMeter.limit) {
        return {
          ok: false,
          status: 402,
          code: 'SOCIAL_ACCOUNT_LIMIT_REACHED',
          reason: 'social_account_limit_reached',
          error: `This plan allows ${socialMeter.limit} connected social accounts. This Meta connection would bring the workspace to ${otherSocialAccountCount + newSocialAccountCount}. Upgrade your plan to connect more.`,
        };
      }
      const socialStored = await serviceDb.rpc('store_provider_secret', {
        p_organization_id: orgId,
        p_provider_key: providerKey,
        p_secret: accessToken,
        p_name: `DSP CRM Meta Social ${orgId}`,
      });
      if (socialStored.error) {
        return {
          ok: false,
          status: 500,
          code: 'SECURE_STORAGE_FAILED',
          reason: 'secure_storage_failed',
          error: 'Unable to store Meta Social credentials securely.',
        };
      }
      await saveConnection(
        serviceDb,
        orgId,
        providerKey,
        'social',
        `${pageCount} Facebook Page(s) · ${instagramCount} Instagram account(s)`,
        META_SOCIAL_REQUIRED_SCOPES,
        newSocialAccountCount
      );
      await recordAuditLog(serviceDb, {
        organizationId: orgId,
        actorUserId,
        actorName,
        action: 'META_SOCIAL_CONNECTED',
        entityType: 'integration_connections',
        entityId: providerKey,
        details: `Connected Meta Social (${pageCount} pages, ${instagramCount} Instagram accounts).`,
      });
      return { ok: true, payload: { connected: true, pages: pageCount, instagramAccounts: instagramCount, expiresIn } };
    }

    const assets = await discoverWhatsAppAssets({ config, accessToken, sessionInfo });
    if ('error' in assets) {
      return {
        ok: false,
        status: 422,
        code: assets.reason.toUpperCase(),
        reason: assets.reason,
        error: assets.error,
      };
    }

    const whatsappStored = await serviceDb.rpc('store_provider_secret', {
      p_organization_id: orgId,
      p_provider_key: providerKey,
      p_secret: accessToken,
      p_name: `DSP CRM WhatsApp ${orgId}`,
    });
    if (whatsappStored.error) {
      return {
        ok: false,
        status: 500,
        code: 'SECURE_STORAGE_FAILED',
        reason: 'secure_storage_failed',
        error: 'Unable to store WhatsApp credentials securely.',
      };
    }

    const { error: mappingError } = await serviceDb.from('whatsapp_phone_number_mappings').upsert({
      phone_number_id: assets.phoneNumberId,
      waba_id: assets.wabaId,
      organization_id: orgId,
      display_phone_number: assets.displayPhoneNumber,
      updated_at: new Date().toISOString(),
    }, { onConflict: 'phone_number_id' });
    if (mappingError) {
      return {
        ok: false,
        status: 500,
        code: 'WHATSAPP_MAPPING_FAILED',
        reason: 'connection_record_failed',
        error: 'Unable to save WhatsApp phone-number mapping.',
      };
    }

    const subscribeUrl = `https://graph.facebook.com/${config.graphVersion}/${assets.wabaId}/subscribed_apps`;
    const subscribeRes = await safeGraphJson<Record<string, unknown>>(subscribeUrl, {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!subscribeRes.ok) {
      console.warn('[WhatsApp signup] App subscription request did not complete.');
    }

    await saveConnection(
      serviceDb,
      orgId,
      providerKey,
      'messaging',
      assets.displayPhoneNumber || assets.verifiedName || 'WhatsApp Business connected',
      ['whatsapp_business_management', 'whatsapp_business_messaging'],
      1,
      subscribeRes.ok ? 'connected' : 'needs_setup',
      subscribeRes.ok ? null : 'Meta did not subscribe this app to the WhatsApp Business Account. Complete the WhatsApp Webhooks setup in Meta and reconnect this number.'
    );
    await recordAuditLog(serviceDb, {
      organizationId: orgId,
      actorUserId,
      actorName,
      action: 'WHATSAPP_BUSINESS_CONNECTED',
      entityType: 'integration_connections',
      entityId: providerKey,
      details: `Connected WhatsApp Business (${assets.displayPhoneNumber || assets.phoneNumberId}).`,
    });

    return {
      ok: true,
      payload: {
        connected: true,
        phoneNumber: assets.displayPhoneNumber,
        wabaId: assets.wabaId,
        phoneNumberId: assets.phoneNumberId,
        webhookSubscribed: subscribeRes.ok,
      },
    };
  }

  app.delete('/api/provider-connections/meta-social', requireAuth, async (req: any, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const { orgId, error: orgError } = resolveActiveProviderOrg(req);
    if (!orgId) return res.status(400).json({ error: orgError || 'Select one active workspace.' });
    if (!(await assertOrgAccess(req, res, orgId, 'integrations.write'))) return;
    if (!serviceDb) return res.status(503).json({ error: 'Secure provider storage is unavailable.' });

    // Revoke the Meta user grant where possible. Local credentials are removed even
    // when Meta reports an expired token, so publishing cannot continue from DSP SMART.
    let accessToken = '';
    try {
      accessToken = await providerSecret(serviceDb, orgId, 'meta_social');
    } catch {
      // A missing or expired token must not prevent local disconnection.
    }

    let providerRevoked = false;
    if (accessToken) {
      const graphVersion = safeText(process.env.META_GRAPH_API_VERSION, 20) || 'v24.0';
      const revoke = await safeGraphJson<boolean | { success?: boolean }>(
        `https://graph.facebook.com/${graphVersion}/me/permissions`,
        { method: 'DELETE', headers: { Authorization: `Bearer ${accessToken}` } }
      );
      providerRevoked = revoke.ok && (
        revoke.payload === true ||
        (typeof revoke.payload === 'object' && revoke.payload?.success === true)
      );
    }

    const { error: deleteError } = await serviceDb.rpc('delete_provider_secret', {
      p_organization_id: orgId,
      p_provider_key: 'meta_social',
    });
    if (deleteError) {
      console.error('[Meta Social disconnect] secure token deletion failed');
      return res.status(503).json({ error: 'Meta could not be disconnected safely. The stored credential was not changed.' });
    }

    const { error: connectionError } = await serviceDb.from('integration_connections').upsert({
      organization_id: orgId,
      provider_key: 'meta_social',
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
      console.error('[Meta Social disconnect] connection status update failed');
      return res.status(503).json({ error: 'The Meta token was removed, but the connection status could not be updated. Refresh the page.' });
    }

    const actor = req.user as UserProfile | undefined;
    await recordAuditLog(serviceDb, {
      organizationId: orgId,
      actorUserId: actor?.id || 'system',
      actorName: actor?.fullName || 'Workspace User',
      action: 'META_SOCIAL_DISCONNECTED',
      entityType: 'integration_connections',
      entityId: 'meta_social',
      details: 'Disconnected the Meta Facebook and Instagram publishing connection.',
    });

    return res.json({
      disconnected: true,
      providerRevoked,
      message: providerRevoked
        ? 'Meta disconnected and provider permissions revoked.'
        : 'Meta disconnected in DSP SMART. Provider-side revocation could not be confirmed.',
    });
  });

  app.get('/api/provider-connections', requireAuth, async (req: any, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const { orgId, error: orgError } = resolveActiveProviderOrg(req);
    if (!orgId) return res.status(400).json({ error: orgError || 'Select one active workspace.' });
    if (!(await assertOrgAccess(req, res, orgId, ['integrations.read', 'integrations.write']))) return;
    if (!serviceDb) return res.status(503).json({ error: 'Secure provider storage is unavailable.' });
    const keys = ['meta_social', 'whatsapp_business', 'resend'];
    const rows = await Promise.all(keys.map((key) => readConnection(serviceDb, orgId, key)));
    let metaConfig: ProviderMetaOAuthConfig | null = null;
    let configError: string | null = null;
    try {
      metaConfig = resolveProviderMetaConfig('whatsapp', { requireSecret: false });
    } catch (err) {
      configError = err instanceof Error ? err.message : 'Meta configuration error.';
    }
    const hasSecret = Boolean(process.env.META_APP_SECRET?.trim());
    return res.json({
      connections: rows.filter(Boolean),
      configuration: {
        metaSocial: Boolean(metaConfig?.appId && metaConfig?.socialConfigId && hasSecret),
        whatsapp: Boolean(metaConfig?.appId && metaConfig?.whatsappConfigId && hasSecret),
        resend: true,
        redirectUri: metaConfig?.redirectUri || null,
        configError,
      },
    });
  });

  app.post('/api/integrations/whatsapp/send', requireAuth, async (req: any, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const orgId = activeOrg(req);
    if (!orgId) return res.status(400).json({ error: 'Select one active workspace.' });
    if (!(await assertOrgAccess(req, res, orgId, 'inbox.write'))) return;
    if (!serviceDb) return res.status(503).json({ error: 'Secure provider storage is unavailable.' });
    const threadId = safeText(req.body?.threadId, 64);
    const body = safeText(req.body?.body, 4096);
    if (!UUID.test(threadId) || !body) return res.status(400).json({ error: 'A conversation and message are required.' });
    const { data: thread } = await serviceDb.from('inbox_threads')
      .select('id,organization_id,channel,status,contact_id,external_thread_id')
      .eq('id', threadId).eq('organization_id', orgId).maybeSingle();
    if (!thread || thread.channel !== 'whatsapp') return res.status(404).json({ error: 'WhatsApp conversation not found.' });
    if (thread.status === 'opted_out') return res.status(422).json({ error: 'Contact has opted out. Outbound messaging is blocked.' });
    const { data: contact } = await serviceDb.from('contacts')
      .select('id,whatsapp_phone_e164,consent,consent_status')
      .eq('id', thread.contact_id).eq('organization_id', orgId).maybeSingle();
    if (!contact?.whatsapp_phone_e164) return res.status(422).json({ error: 'The contact has no WhatsApp phone number.' });
    if (contact.consent !== true && contact.consent_status !== 'opted_in') {
      return res.status(422).json({ error: 'WhatsApp consent is not recorded. Outbound messaging is blocked.' });
    }
    const { data: lastInbound } = await serviceDb.from('inbox_messages')
      .select('created_at').eq('thread_id', thread.id).eq('direction', 'inbound')
      .order('created_at', { ascending: false }).limit(1).maybeSingle();
    const lastInboundAt = lastInbound?.created_at ? new Date(lastInbound.created_at).getTime() : 0;
    if (!lastInboundAt || Date.now() - lastInboundAt > 24 * 60 * 60 * 1000) {
      return res.status(422).json({ error: 'The 24-hour WhatsApp customer-service window is closed. Use an approved WhatsApp template to re-open the conversation.' });
    }
    try {
      const token = await providerSecret(serviceDb, orgId, 'whatsapp_business');
      const phoneNumberIdFromThread = safeText(thread.external_thread_id, 300).split(':')[1] || '';
      const { data: mapping } = await serviceDb.from('whatsapp_phone_number_mappings')
        .select('phone_number_id').eq('organization_id', orgId)
        .eq('phone_number_id', phoneNumberIdFromThread).maybeSingle();
      if (!mapping?.phone_number_id) return res.status(409).json({ error: 'WhatsApp phone number mapping for this conversation is unavailable.' });
      const version = process.env.META_GRAPH_API_VERSION || 'v24.0';
      const response = await fetchImpl(`https://graph.facebook.com/${version}/${mapping.phone_number_id}/messages`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          recipient_type: 'individual',
          to: contact.whatsapp_phone_e164.replace(/[^0-9]/g, ''),
          type: 'text',
          text: { preview_url: false, body },
        }),
        signal: AbortSignal.timeout(15000),
      });
      const payload = await response.json() as { messages?: Array<{ id?: string }>; error?: { message?: string } };
      const providerId = payload.messages?.[0]?.id;
      if (!response.ok || !providerId) return res.status(502).json({ error: payload.error?.message || 'WhatsApp did not accept the message.' });
      const { data: saved, error } = await serviceDb.from('inbox_messages').insert({
        organization_id: orgId, thread_id: thread.id, direction: 'outbound',
        sender_name: req.user?.fullName || 'Workspace user', body,
        delivery_status: 'sent_to_provider', provider_message_id: providerId,
      }).select('*').single();
      if (error) return res.status(502).json({ error: 'Provider accepted the message but CRM could not record its delivery reference.' });
      await serviceDb.from('inbox_threads').update({ last_message_at: new Date().toISOString() }).eq('id', thread.id);
      return res.status(202).json({ accepted: true, message: saved });
    } catch (error) {
      console.error('[WhatsApp send]', error instanceof Error ? error.name : 'unknown');
      return res.status(503).json({ error: 'WhatsApp messaging is not fully connected for this workspace.' });
    }
  });

  app.get('/api/provider-connections/meta-config', requireAuth, async (req: any, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const { orgId, error: orgError } = resolveActiveProviderOrg(req);
    if (!orgId) return res.status(400).json({ error: orgError || 'Select one active workspace.' });
    if (!(await assertOrgAccess(req, res, orgId, 'integrations.write'))) return;
    try {
      const cfg = resolveProviderMetaConfig('whatsapp', { requireSecret: false });
      return res.json({
        appId: cfg.appId,
        graphVersion: cfg.graphVersion,
        socialConfigId: cfg.socialConfigId,
        whatsappConfigId: cfg.whatsappConfigId,
        redirectUri: cfg.redirectUri,
        authMode: 'server_redirect',
      });
    } catch (err) {
      if (err instanceof MetaProviderConfigError) {
        return res.status(err.status).json({ error: err.message, code: err.code });
      }
      return res.status(500).json({ error: 'Unable to load Meta provider configuration.' });
    }
  });

  app.get('/api/integrations/meta/:provider/oauth/start', requireAuth, async (req: any, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const { orgId, error: orgError } = resolveActiveProviderOrg(req);
    const provider = parseProviderSlug(req.params.provider);
    if (!provider || !orgId) {
      return res.status(400).json({ error: orgError || 'Invalid provider or active workspace.' });
    }
    if (!(await assertOrgAccess(req, res, orgId, 'integrations.write'))) return;
    if (provider === 'social' && serviceDb) {
      const { data: existingSocial } = await serviceDb.from('integration_connections')
        .select('id,status').eq('organization_id', orgId).eq('provider_key', 'meta_social')
        .eq('status', 'connected').maybeSingle();
      if (!existingSocial) {
        const quota = await checkMutationAllowedAndQuotaLive(serviceDb, orgId, 'social_accounts', 1);
        if (!quota.allowed) return res.status(quota.statusCode).json({
          error: quota.reason, upgradeRequired: true, quota: quota.upgradePrompt,
        });
      }
    }
    if (!serviceDb) return res.status(503).json({ error: 'Secure provider storage is unavailable.' });
    if (!req.user?.id || !UUID.test(req.user.id)) {
      return res.status(401).json({ error: 'Authenticated workspace user required.' });
    }

    try {
      const config = resolveProviderMetaConfig(provider, { requireSecret: true });
      const rawState = createSignedProviderState(provider, stateSecret);
      const stateHash = hashOAuthValue(rawState);
      const expiresAt = new Date(Date.now() + STATE_TTL_MS).toISOString();

      const { error: stateError } = await serviceDb.from('meta_oauth_states').insert({
        state_hash: stateHash,
        user_id: req.user.id,
        organization_id: orgId,
        expires_at: expiresAt,
      });
      if (stateError) {
        return res.status(503).json({ error: 'Unable to initiate a secure Meta connection.' });
      }

      const authorizationUrl = buildProviderOAuthDialogUrl({
        config,
        provider,
        state: rawState,
      });

      return res.json({
        authorizationUrl,
        redirectUri: config.redirectUri,
        provider,
      });
    } catch (err) {
      if (err instanceof MetaProviderConfigError) {
        return res.status(err.status).json({ error: err.message, code: err.code });
      }
      console.error('[Meta provider OAuth start]', err instanceof Error ? err.name : 'unknown');
      return res.status(500).json({ error: 'Unable to start Meta OAuth.' });
    }
  });

  app.get('/api/integrations/meta/callback', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');

    const rawState = typeof req.query.state === 'string' ? req.query.state : '';
    const provider = verifySignedProviderState(rawState, stateSecret) || 'whatsapp';

    let fallbackAppUrl: URL;
    try {
      fallbackAppUrl = resolveProviderMetaConfig(provider, { requireSecret: false }).appUrl;
    } catch {
      fallbackAppUrl = new URL('http://localhost:3000');
    }

    const finish = (status: 'connected' | 'error', reason?: string) => {
      const target = new URL('/', fallbackAppUrl);
      target.searchParams.set('meta_provider_oauth', status);
      target.searchParams.set('provider', provider);
      if (reason) target.searchParams.set('reason', reason);
      return res.redirect(303, target.toString());
    };

    try {
      if (!serviceDb) return finish('error', 'server_not_configured');
      const verifiedProvider = verifySignedProviderState(rawState, stateSecret);
      if (!verifiedProvider) return finish('error', 'invalid_state');

      let config: ProviderMetaOAuthConfig;
      try {
        config = resolveProviderMetaConfig(verifiedProvider, { requireSecret: true });
      } catch {
        return finish('error', 'server_not_configured');
      }

      const stateHash = hashOAuthValue(rawState);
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
      if (!UUID.test(userId) || !UUID.test(orgId)) {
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

      const [authUserRes, profileRes] = await Promise.all([
        serviceDb.auth.admin.getUserById(userId),
        serviceDb
          .from('user_profiles')
          .select('id, full_name, email, avatar_initials, status, is_platform_super_admin, platform_role')
          .eq('id', userId)
          .maybeSingle(),
      ]);
      if (
        authUserRes.error ||
        !authUserRes.data?.user ||
        profileRes.error ||
        !profileRes.data ||
        (profileRes.data.status && profileRes.data.status !== 'active')
      ) {
        return finish('error', 'initiating_user_unavailable');
      }

      const profile = profileRes.data;
      const profileRole = normalizePlatformRole(profile.platform_role);
      const isPlatformAdmin = Boolean(
        profile.is_platform_super_admin ||
          profileRole === 'super_admin' ||
          profileRole === 'platform_admin'
      );
      const user: UserProfile = {
        id: userId,
        fullName: profile.full_name || authUserRes.data.user.email || 'Workspace User',
        email: profile.email || authUserRes.data.user.email || '',
        avatarInitials: profile.avatar_initials || 'U',
        isPlatformSuperAdmin: isPlatformAdmin,
      };
      const allowed = await canUserAccessOrg(serviceDb, user, orgId, isPlatformAdmin);
      const permissions = allowed
        ? await getUserPermissionsForOrg(serviceDb, user, orgId, isPlatformAdmin)
        : [];
      if (!allowed || (!permissions.includes('*') && !permissions.includes('integrations.write'))) {
        return finish('error', 'workspace_access_changed');
      }

      const outcome = await finalizeProviderOAuthCode({
        provider: verifiedProvider,
        orgId,
        actorUserId: userId,
        actorName: user.fullName,
        code,
        config,
      });
      if (!outcome.ok) {
        return finish('error', outcome.reason);
      }

      return finish('connected');
    } catch (error) {
      console.error('[Meta provider callback]', error instanceof Error ? error.name : 'unknown');
      return finish('error', 'callback_failed');
    }
  });

  app.post('/api/integrations/meta/:provider/complete', requireAuth, async (req: any, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const { orgId, error: orgError } = resolveActiveProviderOrg(req);
    const provider = parseProviderSlug(req.params.provider);
    if (!provider || !orgId) {
      return res.status(400).json({ error: orgError || 'Invalid provider or workspace.' });
    }
    if (!(await assertOrgAccess(req, res, orgId, 'integrations.write'))) return;
    if (!serviceDb) return res.status(503).json({ error: 'Secure provider storage is unavailable.' });

    const code = safeText(req.body?.code, 4096);
    if (code.length < 10 || /[\s\r\n\0]/.test(code)) {
      return res.status(400).json({ error: 'Meta authorization code is invalid.' });
    }

    let config: ProviderMetaOAuthConfig;
    try {
      config = resolveProviderMetaConfig(provider, { requireSecret: true });
    } catch (err) {
      if (err instanceof MetaProviderConfigError) {
        return res.status(err.status).json({ error: err.message, code: err.code });
      }
      return res.status(503).json({ error: 'Meta OAuth configuration is incomplete.' });
    }

    const suppliedRedirectUri = safeText(req.body?.redirectUri, 1000);
    if (suppliedRedirectUri && suppliedRedirectUri !== config.redirectUri) {
      return res.status(400).json({
        error: `Redirect URI mismatch. Expected canonical callback URL ${config.redirectUri}.`,
        code: 'META_REDIRECT_URI_MISMATCH',
      });
    }

    try {
      const sessionInfo =
        req.body?.sessionInfo && typeof req.body.sessionInfo === 'object'
          ? (req.body.sessionInfo as Record<string, unknown>)
          : undefined;
      const actor = req.user as UserProfile | undefined;
      const outcome = await finalizeProviderOAuthCode({
        provider,
        orgId,
        actorUserId: actor?.id || 'system',
        actorName: actor?.fullName || 'Workspace User',
        code,
        config,
        sessionInfo,
      });
      if (!outcome.ok) {
        return res.status(outcome.status).json({
          error: outcome.error,
          code: outcome.code,
          reason: outcome.reason,
        });
      }
      return res.json(outcome.payload);
    } catch (error) {
      console.error('[Meta provider completion]', error instanceof Error ? error.name : 'unknown');
      return res.status(502).json({ error: 'Meta authorization was received, but the provider connection could not be completed.' });
    }
  });
}
