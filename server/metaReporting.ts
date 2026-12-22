import crypto from 'node:crypto';
import type { Express, Response, NextFunction } from 'express';
import type { SupabaseClient } from '@supabase/supabase-js';
import { isValidSupabaseKey, normalizeEnvValue } from './dataStore.ts';
import { getMetaAccessToken } from './metaVault.ts';
import type {
  CreativeConceptArchetype,
  MetaAdCreativePerformanceItem,
  MetaCampaignReportItem,
  MetaCreativePerformanceResponse,
  MetaDatePreset,
  MetaReportingResponse,
  MetaReportingSummary,
} from '../src/types/dspSmart.ts';
import { classifyCreativePerformanceIntelligence } from './paddyAndromedaEngine.ts';

type AuthMiddleware = (req: any, res: Response, next: NextFunction) => any;
type OrgAuthorizer = (
  req: any,
  res: Response,
  orgId: string,
  permission?: string | string[]
) => Promise<boolean>;

export interface MetaReportingOptions {
  serviceDb: SupabaseClient | null;
  requireAuth: AuthMiddleware;
  assertOrgAccess: OrgAuthorizer;
  fetchImpl?: typeof fetch;
  rateLimit?: {
    windowMs?: number;
    maxRequests?: number;
  };
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_YYYY_MM_DD = /^\d{4}-\d{2}-\d{2}$/;
const ALLOWED_PRESETS: ReadonlySet<MetaDatePreset> = new Set([
  'today',
  'yesterday',
  'last_7d',
  'last_30d',
  'this_month',
  'custom',
]);
const ZERO_DECIMAL_CURRENCIES = new Set([
  'BIF',
  'CLP',
  'DJF',
  'GNF',
  'ISK',
  'JPY',
  'KMF',
  'KRW',
  'PYG',
  'RWF',
  'UGX',
  'VND',
  'VUV',
  'XAF',
  'XOF',
  'XPF',
]);
export const MAX_GRAPH_PAGES = 20;
const REPORTING_PERMISSIONS = ['integrations.read', 'ads.read', 'reports.read'];

class MetaReportingConfigError extends Error {
  code: string;
  constructor(code: string) {
    super('Meta integration is not properly configured on the server.');
    this.name = 'MetaReportingConfigError';
    this.code = code;
  }
}

class MetaGraphApiError extends Error {
  httpStatus: number;
  errorCode: string;
  markExpired: boolean;
  retryAfterSec?: number;
  constructor(
    httpStatus: number,
    errorCode: string,
    message: string,
    options: { markExpired?: boolean; retryAfterSec?: number } = {}
  ) {
    super(message);
    this.name = 'MetaGraphApiError';
    this.httpStatus = httpStatus;
    this.errorCode = errorCode;
    this.markExpired = Boolean(options.markExpired);
    this.retryAfterSec = options.retryAfterSec;
  }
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

function resolveReportingMetaConfig(): { appSecret: string; graphVersion: string } {
  const appSecret = normalizeEnvValue(process.env.META_APP_SECRET);
  const graphVersion = normalizeEnvValue(process.env.META_GRAPH_API_VERSION);
  if (!appSecret || isPlaceholderValue(appSecret)) {
    throw new MetaReportingConfigError('INVALID_OR_MISSING_META_APP_SECRET');
  }
  if (!graphVersion || isPlaceholderValue(graphVersion) || !/^v\d+\.\d+$/.test(graphVersion)) {
    throw new MetaReportingConfigError('INVALID_OR_MISSING_META_GRAPH_API_VERSION');
  }
  return { appSecret, graphVersion };
}

function hasValidServiceRole(serviceDb: SupabaseClient | null): serviceDb is SupabaseClient {
  if (!serviceDb) return false;
  return isValidSupabaseKey(normalizeEnvValue(process.env.SUPABASE_SERVICE_ROLE_KEY));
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
      return {
        allowed: false,
        retryAfterSec: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)),
      };
    }
    existing.count += 1;
    return { allowed: true, retryAfterSec: 0 };
  };
}

function resolveTrustedActiveWorkspaceOrgId(req: any): { orgId: string; error?: string } {
  if (
    req.body &&
    typeof req.body === 'object' &&
    Object.prototype.hasOwnProperty.call(req.body, 'organizationId') &&
    req.body.organizationId !== undefined
  ) {
    return { orgId: '', error: 'Workspace context must not be provided in the request body.' };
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
    return { orgId: '', error: 'Select a valid workspace to view Meta Ads reporting.' };
  }
  if (hasHeader && !headerOrg) {
    return { orgId: '', error: 'Select a valid workspace to view Meta Ads reporting.' };
  }
  if (ctxOrg && headerOrg && ctxOrg.toLowerCase() !== headerOrg.toLowerCase()) {
    return { orgId: '', error: 'Workspace context mismatch.' };
  }

  const activeOrg = ctxOrg || headerOrg;
  if (!activeOrg || activeOrg === 'all' || activeOrg === 'org-dsp' || !UUID_REGEX.test(activeOrg)) {
    return { orgId: '', error: 'Select a valid workspace to view Meta Ads reporting.' };
  }

  if (req.query?.organizationId !== undefined) {
    const queryOrg = req.query.organizationId.trim();
    if (!queryOrg || queryOrg.toLowerCase() !== activeOrg.toLowerCase()) {
      return { orgId: '', error: 'Workspace context mismatch.' };
    }
  }

  return { orgId: activeOrg };
}

function isValidCalendarDate(dateStr: string): boolean {
  if (!DATE_YYYY_MM_DD.test(dateStr)) return false;
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

export function resolveMetaDateRange(
  rawPreset: unknown,
  rawSince: unknown,
  rawUntil: unknown
): {
  preset: MetaDatePreset;
  since: string | null;
  until: string | null;
  error?: string;
} {
  const presetStr =
    typeof rawPreset === 'string' && rawPreset.trim() ? rawPreset.trim() : 'last_30d';
  if (!ALLOWED_PRESETS.has(presetStr as MetaDatePreset)) {
    return { preset: 'last_30d', since: null, until: null, error: 'Unsupported date range preset.' };
  }
  const preset = presetStr as MetaDatePreset;
  if (preset !== 'custom') {
    return { preset, since: null, until: null };
  }

  const since = typeof rawSince === 'string' ? rawSince.trim() : '';
  const until = typeof rawUntil === 'string' ? rawUntil.trim() : '';
  if (!isValidCalendarDate(since) || !isValidCalendarDate(until)) {
    return {
      preset,
      since: null,
      until: null,
      error: 'Custom date range requires valid YYYY-MM-DD start and end dates.',
    };
  }
  if (since > until) {
    return {
      preset,
      since: null,
      until: null,
      error: 'Custom start date cannot be after end date.',
    };
  }
  return { preset, since, until };
}

export function parseOptionalNumber(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === '') return null;
  const num = typeof raw === 'number' ? raw : Number(raw);
  return Number.isFinite(num) ? num : null;
}

export function metaBudgetToMajor(rawBudget: unknown, currency: string | null): number | null {
  const numeric = parseOptionalNumber(rawBudget);
  if (numeric === null) return null;
  const divisor =
    currency && ZERO_DECIMAL_CURRENCIES.has(currency.toUpperCase()) ? 1 : 100;
  return Number((numeric / divisor).toFixed(2));
}

interface MetaActionEntry {
  action_type?: string;
  value?: string | number;
}

function pickFirstActionFamilyValue(
  map: Map<string, number>,
  priorityKeys: string[]
): number | null {
  for (const key of priorityKeys) {
    const val = map.get(key);
    if (val !== undefined) return val;
  }
  return null;
}

export function extractMetaConversionMetrics(
  actions?: MetaActionEntry[],
  actionValues?: MetaActionEntry[]
): { conversions: number | null; conversionValue: number | null } {
  const buildMap = (entries?: MetaActionEntry[]) => {
    const map = new Map<string, number>();
    if (!Array.isArray(entries)) return map;
    for (const item of entries) {
      if (typeof item?.action_type !== 'string') continue;
      const val = parseOptionalNumber(item.value);
      if (val === null) continue;
      map.set(item.action_type, (map.get(item.action_type) || 0) + val);
    }
    return map;
  };

  const countMap = buildMap(actions);
  const valueMap = buildMap(actionValues);

  const sumConversionFamilies = (map: Map<string, number>): number | null => {
    if (map.size === 0) return null;
    const families: string[][] = [
      ['omni_purchase', 'purchase', 'offsite_conversion.fb_pixel_purchase'],
      ['lead', 'onsite_conversion.lead_grouped', 'offsite_conversion.fb_pixel_lead'],
      ['complete_registration', 'offsite_conversion.fb_pixel_complete_registration'],
      ['submit_application'],
      ['schedule'],
      ['contact'],
      ['offsite_conversion.fb_pixel_custom'],
    ];
    let total = 0;
    let foundAny = false;
    for (const family of families) {
      const val = pickFirstActionFamilyValue(map, family);
      if (val !== null) {
        total += val;
        foundAny = true;
      }
    }
    return foundAny ? Number(total.toFixed(2)) : null;
  };

  return {
    conversions: sumConversionFamilies(countMap),
    conversionValue: sumConversionFamilies(valueMap),
  };
}

function extractLinkClicks(
  inlineLinkClicks: unknown,
  actions?: MetaActionEntry[]
): number | null {
  const direct = parseOptionalNumber(inlineLinkClicks);
  if (direct !== null) return direct;
  if (Array.isArray(actions)) {
    const entry = actions.find((item) => item?.action_type === 'link_click');
    if (entry) return parseOptionalNumber(entry.value);
  }
  return null;
}

function classifyMetaGraphError(status: number, payload: any): MetaGraphApiError {
  const errObj = payload?.error && typeof payload.error === 'object' ? payload.error : {};
  const code = Number(errObj.code);
  const subcode = Number(errObj.error_subcode);

  // Expired, revoked, or invalid OAuth token
  if (status === 401 || code === 190 || subcode === 463 || subcode === 458) {
    return new MetaGraphApiError(
      401,
      'META_TOKEN_EXPIRED',
      'Your Meta Ads authorization has expired or been revoked. Please reconnect Meta Ads in Integrations.',
      { markExpired: true }
    );
  }

  // Missing permissions / unauthorized ad account access
  if (status === 403 || code === 10 || code === 200 || code === 294) {
    return new MetaGraphApiError(
      403,
      'META_PERMISSION_DENIED',
      'The connected Meta account lacks permission to read campaigns or insights for this ad account. Verify ads_read permission and reconnect.'
    );
  }

  // Meta API rate limiting
  if (
    status === 429 ||
    code === 4 ||
    code === 17 ||
    code === 32 ||
    code === 613 ||
    code === 80004
  ) {
    return new MetaGraphApiError(
      429,
      'META_RATE_LIMITED',
      'Meta Ads API rate limit reached. Please wait a moment and try again.',
      { retryAfterSec: 60 }
    );
  }

  return new MetaGraphApiError(
    502,
    'META_API_ERROR',
    'Meta Marketing API could not return campaign reporting data.'
  );
}

async function fetchMetaGraphJson<T>(
  fetchFn: typeof fetch,
  url: URL,
  label: string
): Promise<T> {
  let response: globalThis.Response;
  try {
    response = await fetchFn(url, {
      method: 'GET',
      signal: AbortSignal.timeout(15000),
    });
  } catch (err) {
    console.error(
      `Meta Graph API request (${label}) failed:`,
      err instanceof Error ? err.name : 'unknown'
    );
    throw new MetaGraphApiError(
      502,
      'META_NETWORK_ERROR',
      'Unable to reach Meta Marketing API right now. Please try again shortly.'
    );
  }

  let payload: any = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }

  if (!response.ok || !payload || payload.error) {
    console.error(`Meta Graph API (${label}) error status=${response.status}`);
    throw classifyMetaGraphError(response.status, payload);
  }

  return payload as T;
}

interface PaginatedMetaResult<T> {
  items: T[];
  pagesFetched: number;
  isTruncated: boolean;
}

async function fetchAllMetaPages<T>(
  fetchFn: typeof fetch,
  initialUrl: URL,
  accessToken: string,
  appSecretProof: string,
  label: string
): Promise<PaginatedMetaResult<T>> {
  const results: T[] = [];
  let nextUrl: URL | null = initialUrl;
  let pagesFetched = 0;

  for (let page = 0; page < MAX_GRAPH_PAGES && nextUrl; page += 1) {
    const payload = await fetchMetaGraphJson<{
      data?: T[];
      paging?: { next?: string };
    }>(fetchFn, nextUrl, `${label}_page_${page + 1}`);
    pagesFetched += 1;

    if (Array.isArray(payload.data)) {
      results.push(...payload.data);
    }

    const rawNext = payload.paging?.next;
    if (typeof rawNext === 'string' && rawNext.trim()) {
      let parsedNext: URL;
      try {
        parsedNext = new URL(rawNext);
      } catch {
        throw new MetaGraphApiError(
          502,
          'META_API_ERROR',
          'Meta Marketing API returned an invalid pagination link.'
        );
      }
      if (parsedNext.protocol !== 'https:' || parsedNext.hostname !== 'graph.facebook.com') {
        throw new MetaGraphApiError(
          502,
          'META_API_ERROR',
          'Meta Marketing API returned an untrusted pagination host.'
        );
      }
      if (!parsedNext.searchParams.has('access_token')) {
        parsedNext.searchParams.set('access_token', accessToken);
      }
      if (!parsedNext.searchParams.has('appsecret_proof')) {
        parsedNext.searchParams.set('appsecret_proof', appSecretProof);
      }
      nextUrl = parsedNext;
    } else {
      nextUrl = null;
    }
  }

  return {
    items: results,
    pagesFetched,
    isTruncated: nextUrl !== null,
  };
}

interface RawMetaCampaignRow {
  id?: string;
  name?: string;
  objective?: string;
  effective_status?: string;
  status?: string;
  daily_budget?: string;
  lifetime_budget?: string;
  start_time?: string;
  stop_time?: string;
}

interface RawMetaInsightRow {
  campaign_id?: string;
  campaign_name?: string;
  adset_id?: string;
  adset_name?: string;
  ad_id?: string;
  ad_name?: string;
  publisher_platform?: string;
  platform_position?: string;
  spend?: string;
  impressions?: string;
  reach?: string;
  frequency?: string;
  clicks?: string;
  inline_link_clicks?: string;
  ctr?: string;
  cpc?: string;
  cpm?: string;
  actions?: MetaActionEntry[];
  action_values?: MetaActionEntry[];
  cost_per_action_type?: MetaActionEntry[];
  purchase_roas?: MetaActionEntry[];
}

interface RawMetaAdRow {
  id?: string;
  name?: string;
  adset_id?: string;
  campaign_id?: string;
  effective_status?: string;
  status?: string;
  creative?: {
    id?: string;
    name?: string;
    image_hash?: string;
  };
}

function sumOptional(values: (number | null)[]): number | null {
  let sum = 0;
  let hasAny = false;
  for (const val of values) {
    if (val !== null && Number.isFinite(val)) {
      sum += val;
      hasAny = true;
    }
  }
  return hasAny ? Number(sum.toFixed(4)) : null;
}

export function buildMetaReportingSummary(
  campaigns: MetaCampaignReportItem[]
): MetaReportingSummary {
  if (campaigns.length === 0) {
    return {
      totalSpend: 0,
      totalImpressions: 0,
      totalReach: 0,
      reachScope: 'aggregated_campaign_reach',
      reachLabel: 'Aggregated campaign reach',
      totalClicks: 0,
      totalLinkClicks: null,
      averageCtr: null,
      averageCpc: null,
      averageCpm: null,
      totalConversions: null,
      totalConversionValue: null,
    };
  }

  const totalSpend = sumOptional(campaigns.map((c) => c.spend));
  const totalImpressions = sumOptional(campaigns.map((c) => c.impressions));
  const totalReach = sumOptional(campaigns.map((c) => c.reach));
  const totalClicks = sumOptional(campaigns.map((c) => c.clicks));
  const totalLinkClicks = sumOptional(campaigns.map((c) => c.linkClicks));
  const totalConversions = sumOptional(campaigns.map((c) => c.conversions));
  const totalConversionValue = sumOptional(campaigns.map((c) => c.conversionValue));

  const averageCtr =
    totalImpressions !== null && totalImpressions > 0 && totalClicks !== null
      ? Number(((totalClicks / totalImpressions) * 100).toFixed(4))
      : null;

  const averageCpc =
    totalClicks !== null && totalClicks > 0 && totalSpend !== null
      ? Number((totalSpend / totalClicks).toFixed(4))
      : null;

  const averageCpm =
    totalImpressions !== null && totalImpressions > 0 && totalSpend !== null
      ? Number(((totalSpend / totalImpressions) * 1000).toFixed(4))
      : null;

  return {
    totalSpend: totalSpend !== null ? Number(totalSpend.toFixed(2)) : 0,
    totalImpressions: totalImpressions !== null ? Math.round(totalImpressions) : 0,
    totalReach: totalReach !== null ? Math.round(totalReach) : 0,
    reachScope: 'aggregated_campaign_reach',
    reachLabel: 'Aggregated campaign reach',
    totalClicks: totalClicks !== null ? Math.round(totalClicks) : 0,
    totalLinkClicks: totalLinkClicks !== null ? Math.round(totalLinkClicks) : null,
    averageCtr,
    averageCpc,
    averageCpm,
    totalConversions:
      totalConversions !== null ? Number(totalConversions.toFixed(2)) : null,
    totalConversionValue:
      totalConversionValue !== null ? Number(totalConversionValue.toFixed(2)) : null,
  };
}

export function registerMetaReportingRoutes(
  app: Express,
  {
    serviceDb,
    requireAuth,
    assertOrgAccess,
    fetchImpl = fetch,
    rateLimit,
  }: MetaReportingOptions
): void {
  const checkLimit = createRateLimiter(
    rateLimit?.windowMs ?? 60_000,
    rateLimit?.maxRequests ?? 30
  );

  app.get('/api/integrations/meta/campaigns', requireAuth, async (req: any, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const rateKey = `meta_campaigns:${req.user?.id || 'anon'}:${req.ip || 'unknown'}`;
      const rate = checkLimit(rateKey);
      if (!rate.allowed) {
        res.setHeader('Retry-After', String(rate.retryAfterSec));
        return res.status(429).json({
          error: 'Too many Meta reporting requests. Please wait a moment and try again.',
          code: 'RATE_LIMITED',
        });
      }

      if (!hasValidServiceRole(serviceDb)) {
        return res.status(503).json({
          error: 'Secure server-side credential storage is not configured.',
          code: 'SERVER_NOT_CONFIGURED',
        });
      }

      if (!req.user?.id || !UUID_REGEX.test(req.user.id)) {
        return res.status(401).json({ error: 'Authentication required.' });
      }

      const { orgId, error: orgError } = resolveTrustedActiveWorkspaceOrgId(req);
      if (orgError) {
        return res.status(400).json({ error: orgError });
      }

      if (!(await assertOrgAccess(req, res, orgId, REPORTING_PERMISSIONS))) return;

      const dateRange = resolveMetaDateRange(
        req.query?.datePreset,
        req.query?.since,
        req.query?.until
      );
      if (dateRange.error) {
        return res.status(400).json({ error: dateRange.error });
      }

      const config = resolveReportingMetaConfig();

      const { data: connection, error: connErr } = await serviceDb
        .from('integration_connections')
        .select('id, status, external_account_id, account_label, token_expires_at')
        .eq('organization_id', orgId)
        .eq('provider_key', 'meta_ads')
        .maybeSingle();

      if (connErr) {
        return res.status(500).json({ error: 'Unable to load workspace Meta integration state.' });
      }
      if (!connection || connection.status === 'disconnected' || connection.status === 'needs_setup') {
        return res.status(409).json({
          error: 'Meta Ads is not connected for this workspace. Connect Meta Ads in Integrations first.',
          code: 'META_NOT_CONNECTED',
        });
      }
      const isCampaignTokenExpired =
        typeof connection.token_expires_at === 'string' &&
        Number.isFinite(Date.parse(connection.token_expires_at)) &&
        Date.parse(connection.token_expires_at) <= Date.now();
      if (connection.status === 'expired' || isCampaignTokenExpired) {
        if (connection.status !== 'expired') {
          try {
            await serviceDb
              .from('integration_connections')
              .update({
                status: 'expired',
                error_detail: 'Meta authorization expired or was revoked. Reconnect Meta Ads.',
              })
              .eq('id', connection.id)
              .eq('organization_id', orgId);
          } catch {
            // Ignore non-fatal status update failure
          }
        }
        return res.status(409).json({
          error: 'Your Meta Ads authorization has expired. Please reconnect Meta Ads in Integrations.',
          code: 'META_TOKEN_EXPIRED',
        });
      }
      if (connection.status !== 'connected') {
        return res.status(409).json({
          error: 'Meta Ads connection requires attention in Integrations before reporting can load.',
          code: 'META_CONNECTION_UNAVAILABLE',
        });
      }

      const adAccountId =
        typeof connection.external_account_id === 'string'
          ? connection.external_account_id.trim()
          : '';
      if (!/^\d{5,30}$/.test(adAccountId)) {
        return res.status(409).json({
          error: 'No Meta ad account has been selected for this workspace. Select an ad account in Integrations.',
          code: 'META_AD_ACCOUNT_NOT_SELECTED',
        });
      }

      let accessToken: string;
      try {
        accessToken = await getMetaAccessToken(serviceDb, connection.id);
      } catch {
        return res.status(409).json({
          error: 'Meta credentials are unavailable. Please reconnect Meta Ads in Integrations.',
          code: 'META_TOKEN_UNAVAILABLE',
        });
      }

      const appSecretProof = crypto
        .createHmac('sha256', config.appSecret)
        .update(accessToken)
        .digest('hex');

      try {
        // 1. Resolve ad account currency & timezone
        const accountUrl = new URL(
          `https://graph.facebook.com/${config.graphVersion}/act_${adAccountId}`
        );
        accountUrl.searchParams.set('fields', 'id,account_id,name,currency,timezone_name');
        accountUrl.searchParams.set('access_token', accessToken);
        accountUrl.searchParams.set('appsecret_proof', appSecretProof);

        const accountMeta = await fetchMetaGraphJson<{
          id?: string;
          account_id?: string;
          name?: string;
          currency?: string;
          timezone_name?: string;
        }>(fetchImpl, accountUrl, 'ad_account');

        const accountCurrency = accountMeta.currency || null;

        // 2. Fetch paginated campaigns
        const campaignsUrl = new URL(
          `https://graph.facebook.com/${config.graphVersion}/act_${adAccountId}/campaigns`
        );
        campaignsUrl.searchParams.set(
          'fields',
          'id,name,objective,effective_status,status,daily_budget,lifetime_budget,start_time,stop_time'
        );
        campaignsUrl.searchParams.set('limit', '100');
        campaignsUrl.searchParams.set('access_token', accessToken);
        campaignsUrl.searchParams.set('appsecret_proof', appSecretProof);

        const campaignsPage = await fetchAllMetaPages<RawMetaCampaignRow>(
          fetchImpl,
          campaignsUrl,
          accessToken,
          appSecretProof,
          'campaigns'
        );
        const rawCampaigns = campaignsPage.items;

        // 3. Fetch paginated campaign-level insights for the requested date filter
        const insightsUrl = new URL(
          `https://graph.facebook.com/${config.graphVersion}/act_${adAccountId}/insights`
        );
        insightsUrl.searchParams.set('level', 'campaign');
        insightsUrl.searchParams.set(
          'fields',
          'campaign_id,campaign_name,spend,impressions,reach,clicks,inline_link_clicks,ctr,cpc,cpm,actions,action_values'
        );
        insightsUrl.searchParams.set('limit', '100');
        if (dateRange.preset === 'custom' && dateRange.since && dateRange.until) {
          insightsUrl.searchParams.set(
            'time_range',
            JSON.stringify({ since: dateRange.since, until: dateRange.until })
          );
        } else {
          insightsUrl.searchParams.set('date_preset', dateRange.preset);
        }
        insightsUrl.searchParams.set('access_token', accessToken);
        insightsUrl.searchParams.set('appsecret_proof', appSecretProof);

        const insightsPage = await fetchAllMetaPages<RawMetaInsightRow>(
          fetchImpl,
          insightsUrl,
          accessToken,
          appSecretProof,
          'insights'
        );
        const rawInsights = insightsPage.items;

        const insightsByCampaignId = new Map<string, RawMetaInsightRow>();
        for (const row of rawInsights) {
          if (typeof row.campaign_id === 'string' && row.campaign_id) {
            insightsByCampaignId.set(row.campaign_id, row);
          }
        }

        const seenCampaignIds = new Set<string>();
        const combinedCampaigns: MetaCampaignReportItem[] = [];

        const mapCampaign = (
          campaign: RawMetaCampaignRow | null,
          insight: RawMetaInsightRow | undefined,
          fallbackId: string
        ): MetaCampaignReportItem => {
          const dailyMajor = metaBudgetToMajor(campaign?.daily_budget, accountCurrency);
          const lifetimeMajor = metaBudgetToMajor(campaign?.lifetime_budget, accountCurrency);
          const budgetType: 'daily' | 'lifetime' | null =
            dailyMajor !== null ? 'daily' : lifetimeMajor !== null ? 'lifetime' : null;
          const budgetAmount = dailyMajor !== null ? dailyMajor : lifetimeMajor;

          const { conversions, conversionValue } = extractMetaConversionMetrics(
            insight?.actions,
            insight?.action_values
          );

          return {
            id: campaign?.id || fallbackId,
            name: campaign?.name || insight?.campaign_name || `Campaign ${fallbackId}`,
            objective: campaign?.objective || null,
            effectiveStatus: campaign?.effective_status || campaign?.status || 'UNKNOWN',
            configuredStatus: campaign?.status || null,
            budgetType,
            budgetAmount,
            startTime: campaign?.start_time || null,
            stopTime: campaign?.stop_time || null,
            spend: parseOptionalNumber(insight?.spend),
            impressions: parseOptionalNumber(insight?.impressions),
            reach: parseOptionalNumber(insight?.reach),
            clicks: parseOptionalNumber(insight?.clicks),
            linkClicks: extractLinkClicks(insight?.inline_link_clicks, insight?.actions),
            ctr: parseOptionalNumber(insight?.ctr),
            cpc: parseOptionalNumber(insight?.cpc),
            cpm: parseOptionalNumber(insight?.cpm),
            conversions,
            conversionValue,
          };
        };

        for (const camp of rawCampaigns) {
          if (!camp.id) continue;
          seenCampaignIds.add(camp.id);
          combinedCampaigns.push(
            mapCampaign(camp, insightsByCampaignId.get(camp.id), camp.id)
          );
        }

        for (const [campId, insight] of insightsByCampaignId.entries()) {
          if (!seenCampaignIds.has(campId)) {
            combinedCampaigns.push(mapCampaign(null, insight, campId));
          }
        }

        // Order by spend descending (keeping campaigns without spend after active spenders)
        combinedCampaigns.sort((a, b) => (b.spend ?? -1) - (a.spend ?? -1));

        const nowIso = new Date().toISOString();
        try {
          await serviceDb
            .from('integration_connections')
            .update({ last_synced_at: nowIso, error_detail: null })
            .eq('id', connection.id)
            .eq('organization_id', orgId);
        } catch {
          // Non-fatal timestamp update failure
        }

        const isTruncated = campaignsPage.isTruncated || insightsPage.isTruncated;
        const responseBody: MetaReportingResponse = {
          organizationId: orgId,
          adAccount: {
            accountId: adAccountId,
            name: String(accountMeta.name || connection.account_label || `act_${adAccountId}`),
            currency: accountCurrency,
            timezone: accountMeta.timezone_name || null,
          },
          dateRange: {
            preset: dateRange.preset,
            since: dateRange.since,
            until: dateRange.until,
          },
          summary: buildMetaReportingSummary(combinedCampaigns),
          campaigns: combinedCampaigns,
          isTruncated,
          pagination: {
            maxPages: MAX_GRAPH_PAGES,
            campaignsPagesFetched: campaignsPage.pagesFetched,
            insightsPagesFetched: insightsPage.pagesFetched,
            campaignsTruncated: campaignsPage.isTruncated,
            insightsTruncated: insightsPage.isTruncated,
          },
          fetchedAt: nowIso,
        };

        return res.json(responseBody);
      } catch (err) {
        if (err instanceof MetaGraphApiError) {
          if (err.markExpired) {
            try {
              await serviceDb
                .from('integration_connections')
                .update({
                  status: 'expired',
                  error_detail: 'Meta authorization expired or was revoked. Reconnect Meta Ads.',
                })
                .eq('id', connection.id)
                .eq('organization_id', orgId);
            } catch {
              // Ignore non-fatal status update failure
            }
          }
          if (err.retryAfterSec) {
            res.setHeader('Retry-After', String(err.retryAfterSec));
          }
          return res.status(err.httpStatus).json({
            error: err.message,
            code: err.errorCode,
          });
        }
        throw err;
      }
    } catch (error) {
      if (error instanceof MetaReportingConfigError) {
        console.error('Meta reporting config error:', error.code);
        return res.status(503).json({
          error: error.message,
          code: 'SERVER_NOT_CONFIGURED',
        });
      }
      console.error(
        'Meta reporting unexpected error:',
        error instanceof Error ? error.name : 'unknown'
      );
      return res.status(500).json({
        error: 'Unable to retrieve Meta Ads reporting data.',
        code: 'META_REPORTING_FAILED',
      });
    }
  });

  app.get('/api/integrations/meta/creatives-performance', requireAuth, async (req: any, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const rateKey = `meta_creatives_perf:${req.user?.id || 'anon'}:${req.ip || 'unknown'}`;
      const rate = checkLimit(rateKey);
      if (!rate.allowed) {
        res.setHeader('Retry-After', String(rate.retryAfterSec));
        return res.status(429).json({
          error: 'Too many Meta reporting requests. Please wait a moment and try again.',
          code: 'RATE_LIMITED',
        });
      }

      if (!hasValidServiceRole(serviceDb)) {
        return res.status(503).json({
          error: 'Secure server-side credential storage is not configured.',
          code: 'SERVER_NOT_CONFIGURED',
        });
      }

      if (!req.user?.id || !UUID_REGEX.test(req.user.id)) {
        return res.status(401).json({ error: 'Authentication required.' });
      }

      const { orgId, error: orgError } = resolveTrustedActiveWorkspaceOrgId(req);
      if (orgError) {
        return res.status(400).json({ error: orgError });
      }

      if (!(await assertOrgAccess(req, res, orgId, REPORTING_PERMISSIONS))) return;

      const dateRange = resolveMetaDateRange(
        req.query?.datePreset,
        req.query?.since,
        req.query?.until
      );
      if (dateRange.error) {
        return res.status(400).json({ error: dateRange.error });
      }

      const config = resolveReportingMetaConfig();

      const { data: connection, error: connErr } = await serviceDb
        .from('integration_connections')
        .select('id, status, external_account_id, account_label, token_expires_at')
        .eq('organization_id', orgId)
        .eq('provider_key', 'meta_ads')
        .maybeSingle();

      if (connErr) {
        return res.status(500).json({ error: 'Unable to load workspace Meta integration state.' });
      }
      if (!connection) {
        return res.status(409).json({
          error: 'Meta Ads is not connected for this workspace. Connect Meta Ads in Integrations first.',
          code: 'META_NOT_CONNECTED',
        });
      }
      const isCreativesTokenExpired =
        typeof connection.token_expires_at === 'string' &&
        Number.isFinite(Date.parse(connection.token_expires_at)) &&
        Date.parse(connection.token_expires_at) <= Date.now();
      if (connection.status === 'expired' || isCreativesTokenExpired) {
        if (connection.status !== 'expired') {
          try {
            await serviceDb
              .from('integration_connections')
              .update({
                status: 'expired',
                error_detail: 'Meta authorization expired or was revoked. Reconnect Meta Ads.',
              })
              .eq('id', connection.id)
              .eq('organization_id', orgId);
          } catch {
            // Ignore non-fatal status update failure
          }
        }
        return res.status(409).json({
          error: 'Your Meta Ads authorization has expired. Please reconnect Meta Ads in Integrations.',
          code: 'META_TOKEN_EXPIRED',
        });
      }
      if (!connection || connection.status !== 'connected') {
        return res.status(409).json({
          error: 'Meta Ads is not connected for this workspace. Connect Meta Ads in Integrations first.',
          code: 'META_NOT_CONNECTED',
        });
      }

      const adAccountId =
        typeof connection.external_account_id === 'string'
          ? connection.external_account_id.trim()
          : '';
      if (!/^\d{5,30}$/.test(adAccountId)) {
        return res.status(409).json({
          error: 'No Meta ad account has been selected for this workspace. Select an ad account in Integrations.',
          code: 'META_AD_ACCOUNT_NOT_SELECTED',
        });
      }

      let accessToken: string;
      try {
        accessToken = await getMetaAccessToken(serviceDb, connection.id);
      } catch {
        return res.status(409).json({
          error: 'Meta credentials are unavailable. Please reconnect Meta Ads in Integrations.',
          code: 'META_TOKEN_UNAVAILABLE',
        });
      }

      const appSecretProof = crypto
        .createHmac('sha256', config.appSecret)
        .update(accessToken)
        .digest('hex');

      try {
        const accountUrl = new URL(
          `https://graph.facebook.com/${config.graphVersion}/act_${adAccountId}`
        );
        accountUrl.searchParams.set('fields', 'id,account_id,name,currency,timezone_name');
        accountUrl.searchParams.set('access_token', accessToken);
        accountUrl.searchParams.set('appsecret_proof', appSecretProof);

        const accountMeta = await fetchMetaGraphJson<{ currency?: string }>(
          fetchImpl,
          accountUrl,
          'ad_account_creatives'
        );
        const accountCurrency = accountMeta.currency || null;

        const adsUrl = new URL(
          `https://graph.facebook.com/${config.graphVersion}/act_${adAccountId}/ads`
        );
        adsUrl.searchParams.set(
          'fields',
          'id,name,adset_id,campaign_id,effective_status,status,creative{id,name,image_hash}'
        );
        adsUrl.searchParams.set('limit', '100');
        adsUrl.searchParams.set('access_token', accessToken);
        adsUrl.searchParams.set('appsecret_proof', appSecretProof);

        const adInsightsUrl = new URL(
          `https://graph.facebook.com/${config.graphVersion}/act_${adAccountId}/insights`
        );
        adInsightsUrl.searchParams.set('level', 'ad');
        adInsightsUrl.searchParams.set(
          'fields',
          'ad_id,ad_name,adset_id,adset_name,campaign_id,campaign_name,spend,impressions,reach,frequency,clicks,inline_link_clicks,ctr,cpc,cpm,actions,action_values,cost_per_action_type,purchase_roas'
        );
        adInsightsUrl.searchParams.set('limit', '100');
        if (dateRange.preset === 'custom' && dateRange.since && dateRange.until) {
          adInsightsUrl.searchParams.set(
            'time_range',
            JSON.stringify({ since: dateRange.since, until: dateRange.until })
          );
        } else {
          adInsightsUrl.searchParams.set('date_preset', dateRange.preset);
        }
        adInsightsUrl.searchParams.set('access_token', accessToken);
        adInsightsUrl.searchParams.set('appsecret_proof', appSecretProof);

        const includeBreakdowns = req.query?.includeBreakdowns !== '0';

        const [adsPage, adInsightsPage] = await Promise.all([
          fetchAllMetaPages<RawMetaAdRow>(fetchImpl, adsUrl, accessToken, appSecretProof, 'ads'),
          fetchAllMetaPages<RawMetaInsightRow>(
            fetchImpl,
            adInsightsUrl,
            accessToken,
            appSecretProof,
            'ad_insights'
          ),
        ]);

        // Optional placement breakdowns (non-fatal if Meta omits or rejects breakdowns)
        const breakdownByAdId = new Map<
          string,
          Array<{
            publisherPlatform: string;
            platformPosition: string;
            spend: number | null;
            impressions: number | null;
            ctr: number | null;
            conversions: number | null;
          }>
        >();

        if (includeBreakdowns) {
          try {
            const breakdownUrl = new URL(
              `https://graph.facebook.com/${config.graphVersion}/act_${adAccountId}/insights`
            );
            breakdownUrl.searchParams.set('level', 'ad');
            breakdownUrl.searchParams.set('breakdowns', 'publisher_platform,platform_position');
            breakdownUrl.searchParams.set('fields', 'ad_id,spend,impressions,ctr,actions');
            breakdownUrl.searchParams.set('limit', '100');
            if (dateRange.preset === 'custom' && dateRange.since && dateRange.until) {
              breakdownUrl.searchParams.set(
                'time_range',
                JSON.stringify({ since: dateRange.since, until: dateRange.until })
              );
            } else {
              breakdownUrl.searchParams.set('date_preset', dateRange.preset);
            }
            breakdownUrl.searchParams.set('access_token', accessToken);
            breakdownUrl.searchParams.set('appsecret_proof', appSecretProof);

            const bdPage = await fetchAllMetaPages<RawMetaInsightRow>(
              fetchImpl,
              breakdownUrl,
              accessToken,
              appSecretProof,
              'ad_placement_breakdown'
            );
            for (const row of bdPage.items) {
              if (!row.ad_id) continue;
              const list = breakdownByAdId.get(row.ad_id) || [];
              const { conversions } = extractMetaConversionMetrics(row.actions, undefined);
              list.push({
                publisherPlatform: String(row.publisher_platform || 'unknown'),
                platformPosition: String(row.platform_position || 'unknown'),
                spend: parseOptionalNumber(row.spend),
                impressions: parseOptionalNumber(row.impressions),
                ctr: parseOptionalNumber(row.ctr),
                conversions,
              });
              breakdownByAdId.set(row.ad_id, list);
            }
          } catch {
            // Non-fatal if breakdown edge unavailable
          }
        }

        // Cross-link to workspace-isolated Paddy creatives & concept archetypes
        const paddyByMetaAdId = new Map<string, any>();
        const paddyByMetaCreativeId = new Map<string, any>();
        const archetypeByBlueprintAndConcept = new Map<string, CreativeConceptArchetype>();
        try {
          const [paddyCreativesRes, paddyBlueprintsRes] = await Promise.all([
            serviceDb
              .from('paddy_campaign_creatives')
              .select('id, campaign_blueprint_id, concept_key, concept_name, final_asset_id, base_asset_id, meta_ad_id, meta_creative_id')
              .eq('organization_id', orgId)
              .limit(200),
            serviceDb
              .from('paddy_campaign_blueprints')
              .select('id, ai_blueprint')
              .eq('organization_id', orgId)
              .limit(50),
          ]);
          for (const bp of paddyBlueprintsRes.data || []) {
            const concepts = bp.ai_blueprint?.creativeConcepts || [];
            for (const c of concepts) {
              if (c?.conceptKey && c?.archetype) {
                archetypeByBlueprintAndConcept.set(`${bp.id}:${c.conceptKey}`, c.archetype);
              }
            }
          }
          for (const pc of paddyCreativesRes.data || []) {
            if (pc.meta_ad_id) paddyByMetaAdId.set(String(pc.meta_ad_id), pc);
            if (pc.meta_creative_id) paddyByMetaCreativeId.set(String(pc.meta_creative_id), pc);
          }
        } catch {
          // Graceful skip if Paddy tables not present in mocked reporting DB
        }

        const insightsByAdId = new Map<string, RawMetaInsightRow>();
        for (const row of adInsightsPage.items) {
          if (row.ad_id) insightsByAdId.set(row.ad_id, row);
        }

        const seenAdIds = new Set<string>();
        const items: MetaAdCreativePerformanceItem[] = [];

        const mapAdItem = (
          adRow: RawMetaAdRow | null,
          insight: RawMetaInsightRow | undefined,
          fallbackAdId: string
        ): MetaAdCreativePerformanceItem => {
          const adId = adRow?.id || fallbackAdId;
          const spend = parseOptionalNumber(insight?.spend);
          const impressions = parseOptionalNumber(insight?.impressions);
          const reach = parseOptionalNumber(insight?.reach);
          const frequency =
            parseOptionalNumber(insight?.frequency) ??
            (impressions !== null && reach !== null && reach > 0
              ? Number((impressions / reach).toFixed(2))
              : null);
          const ctr = parseOptionalNumber(insight?.ctr);
          const cpc = parseOptionalNumber(insight?.cpc);
          const cpm = parseOptionalNumber(insight?.cpm);
          const linkClicks = extractLinkClicks(insight?.inline_link_clicks, insight?.actions);

          const { conversions, conversionValue } = extractMetaConversionMetrics(
            insight?.actions,
            insight?.action_values
          );
          const costPerConversion =
            spend !== null && conversions !== null && conversions > 0
              ? Number((spend / conversions).toFixed(2))
              : null;

          // Honest ROAS: ONLY compute from Meta purchase_roas or real purchase action_values
          let roas: number | null = null;
          if (Array.isArray(insight?.purchase_roas) && insight.purchase_roas.length > 0) {
            const pRoas = parseOptionalNumber(insight.purchase_roas[0]?.value);
            if (pRoas !== null && pRoas >= 0) {
              roas = Number(pRoas.toFixed(2));
            }
          } else if (Array.isArray(insight?.action_values)) {
            const purchaseValEntry = insight.action_values.find((av) =>
              ['omni_purchase', 'purchase', 'offsite_conversion.fb_pixel_purchase'].includes(
                String(av?.action_type || '')
              )
            );
            const purchaseValue = parseOptionalNumber(purchaseValEntry?.value);
            if (purchaseValue !== null && purchaseValue > 0 && spend !== null && spend > 0) {
              roas = Number((purchaseValue / spend).toFixed(2));
            }
          }

          let fatigueStatus: MetaAdCreativePerformanceItem['fatigueStatus'] = 'insufficient_data';
          let fatigueReason: string | null = null;
          if (frequency !== null && (impressions ?? 0) >= 300) {
            if (frequency >= 4.0 || (frequency >= 3.0 && ctr !== null && ctr < 1.0)) {
              fatigueStatus = 'fatigue_risk';
              fatigueReason =
                ctr !== null && ctr < 1.0
                  ? `Frequency ${frequency.toFixed(2)} with depressed CTR (${ctr.toFixed(2)}%) indicates creative fatigue.`
                  : `High delivery frequency (${frequency.toFixed(2)}). Prepare fresh hook/visual concept.`;
            } else if (frequency >= 2.6) {
              fatigueStatus = 'watch_frequency';
              fatigueReason = `Frequency ${frequency.toFixed(2)} approaching saturation threshold.`;
            } else {
              fatigueStatus = 'healthy';
            }
          }

          const paddyMatch =
            paddyByMetaAdId.get(adId) ||
            (adRow?.creative?.id ? paddyByMetaCreativeId.get(String(adRow.creative.id)) : undefined);

          const linkedArchetype = paddyMatch
            ? archetypeByBlueprintAndConcept.get(
                `${paddyMatch.campaign_blueprint_id}:${paddyMatch.concept_key}`
              ) || null
            : null;

          return {
            adId,
            adName: adRow?.name || insight?.ad_name || `Ad ${adId}`,
            adSetId: adRow?.adset_id || insight?.adset_id || null,
            adSetName: insight?.adset_name || null,
            campaignId: adRow?.campaign_id || insight?.campaign_id || null,
            campaignName: insight?.campaign_name || null,
            effectiveStatus: adRow?.effective_status || adRow?.status || 'UNKNOWN',
            spend,
            impressions,
            reach,
            frequency,
            linkClicks,
            ctr,
            cpc,
            cpm,
            conversions,
            costPerConversion,
            conversionValue,
            roas,
            placementBreakdown: breakdownByAdId.get(adId),
            linkedPaddyCreativeId: paddyMatch?.id || null,
            linkedBlueprintId: paddyMatch?.campaign_blueprint_id || null,
            linkedConceptKey: paddyMatch?.concept_key || null,
            linkedConceptName: paddyMatch?.concept_name || null,
            linkedArchetype,
            linkedAssetId: paddyMatch?.final_asset_id || paddyMatch?.base_asset_id || null,
            fatigueStatus,
            fatigueReason,
          };
        };

        for (const adRow of adsPage.items) {
          if (!adRow.id) continue;
          seenAdIds.add(adRow.id);
          items.push(mapAdItem(adRow, insightsByAdId.get(adRow.id), adRow.id));
        }

        for (const [adId, insight] of insightsByAdId.entries()) {
          if (!seenAdIds.has(adId)) {
            items.push(mapAdItem(null, insight, adId));
          }
        }

        items.sort((a, b) => (b.spend ?? -1) - (a.spend ?? -1));

        const responsePayload: MetaCreativePerformanceResponse = {
          organizationId: orgId,
          adAccountId,
          currency: accountCurrency,
          dateRange: {
            preset: dateRange.preset,
            since: dateRange.since,
            until: dateRange.until,
          },
          isTruncated: adsPage.isTruncated || adInsightsPage.isTruncated,
          ads: items,
          paddyIntelligence: classifyCreativePerformanceIntelligence(items, accountCurrency),
          fetchedAt: new Date().toISOString(),
        };

        return res.json(responsePayload);
      } catch (err) {
        if (err instanceof MetaGraphApiError) {
          if (err.markExpired) {
            try {
              await serviceDb
                .from('integration_connections')
                .update({
                  status: 'expired',
                  error_detail: 'Meta authorization expired or was revoked. Reconnect Meta Ads.',
                })
                .eq('id', connection.id)
                .eq('organization_id', orgId);
            } catch {
              // Ignore non-fatal status update failure
            }
          }
          if (err.retryAfterSec) {
            res.setHeader('Retry-After', String(err.retryAfterSec));
          }
          return res.status(err.httpStatus).json({
            error: err.message,
            code: err.errorCode,
          });
        }
        throw err;
      }
    } catch (error) {
      if (error instanceof MetaReportingConfigError) {
        return res.status(503).json({
          error: error.message,
          code: 'SERVER_NOT_CONFIGURED',
        });
      }
      console.error(
        'Meta creative performance unexpected error:',
        error instanceof Error ? error.name : 'unknown'
      );
      return res.status(500).json({
        error: 'Unable to retrieve Meta creative performance data.',
        code: 'META_CREATIVE_REPORTING_FAILED',
      });
    }
  });
}
