import crypto from 'node:crypto';
import sharp from 'sharp';
import { abortR2MultipartUpload, completeR2MultipartUpload, createR2MultipartUpload, getR2ObjectRange, headR2Object, isR2Configured, R2_STORAGE_BUCKET, R2StorageError, signR2DownloadUrl, signR2UploadPart, putR2Object, deleteR2Object } from './r2Storage.ts';
import { scanStoredObject } from './malwareScanner.ts';
import type { Express, NextFunction, Response } from 'express';
import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  ContentBrainstormResult,
  ContentCreativeSource,
  ContentPlan,
  ContentPost,
  ContentPostStatus,
  SocialChannelTarget,
  UserProfile,
} from '../src/types/dspSmart.ts';
import {
  deleteBrandAssetDb,
  getBrandProfileDb,
  listBrandAssetsDb,
  loadAssetBinaryForOrgDb,
  detectMagicMimeType,
  PADDY_ASSET_BUCKET,
  resolveTrustedActiveWorkspaceOrgId,
  storeBrandAssetDb,
  UUID_REGEX,
} from './paddyBrandRepo.ts';
import {
  createOpenAiTextClient,
  loadTenantStrategyContextDb,
  type OpenAiTextClient,
} from './paddyArchitect.ts';
import {
  createOpenAiImageGenerator,
  type OpenAiImageGenerator,
} from './paddyCreativeStudio.ts';
import {
  isMissingTableError,
  recordAuditLogDb,
} from './supabaseRepo.ts';
import { userHasStaffModuleCapability } from './staffPortalRoutes.ts';
import { checkMutationAllowedAndQuotaLive, incrementUsageCounterLive } from './trialEngine.ts';
import { normalizeEnvValue } from './dataStore.ts';
import { consumeSharedRateLimit } from './sharedRateLimit.ts';
import { enforceSharedApiRateLimit } from './sharedApiRateLimit.ts';

export async function enforceContentUploadRateLimit(
  serviceDb: SupabaseClient | null,
  req: any,
  res: Response,
  orgId: string,
  action: string,
  windowSeconds: number,
  maxRequests: number,
  message: string
): Promise<boolean> {
  const userId = String(req.user?.id || '');
  if (!userId || !UUID_REGEX.test(orgId)) {
    res.status(401).json({ error: 'A verified user and workspace are required for media uploads.' });
    return false;
  }
  if (process.env.NODE_ENV !== 'production') return true;
  if (!serviceDb) {
    res.status(503).json({ error: 'Shared upload protection is unavailable. Please retry shortly.' });
    return false;
  }
  try {
    const decision = await consumeSharedRateLimit(
      serviceDb,
      `content-upload:${action}:${userId}:${orgId}`,
      windowSeconds,
      maxRequests
    );
    if (!decision.allowed) {
      res.setHeader('Retry-After', String(Math.max(1, decision.retryAfterSec)));
      res.status(429).json({ error: message });
      return false;
    }
    return true;
  } catch (error: any) {
    console.error('[content-upload-rate-limit] protection unavailable:', error?.message || 'unknown error');
    res.status(503).json({ error: 'Shared upload protection is temporarily unavailable. Please retry shortly.' });
    return false;
  }
}

type AuthMiddleware = (req: any, res: Response, next: NextFunction) => any;
type OrgAuthorizer = (
  req: any,
  res: Response,
  orgId: string,
  permission?: string | string[]
) => Promise<boolean>;

export interface ContentStudioRoutesOptions {
  serviceDb: SupabaseClient | null;
  requireAuth: AuthMiddleware;
  assertOrgAccess: OrgAuthorizer;
  textClient?: OpenAiTextClient;
  imageGenerator?: OpenAiImageGenerator;
  fetchImpl?: typeof fetch;
}

export const ALLOWED_CONTENT_PLATFORMS = new Set<ContentPost['platform']>([
  'instagram',
  'facebook',
  'linkedin',
  'tiktok',
  'youtube',
  'x',
  'threads',
  'pinterest',
]);

export const ALLOWED_CONTENT_FORMATS = new Set<ContentPost['format']>([
  'static',
  'carousel',
  'video',
  'short',
  'story',
  'article',
]);

export const ALLOWED_CONTENT_STATUSES = new Set<ContentPostStatus>([
  'draft',
  'awaiting_approval',
  'approved',
  'scheduled',
  'publishing',
  'published',
  'manual_required',
  'failed',
  'cancelled',
]);

const WEEKDAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

export function isValidIanaTimeZone(tz: string): boolean {
  if (!tz || typeof tz !== 'string') return false;
  try {
    Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

function getTimeZoneOffsetMs(utcMs: number, timeZone: string): number {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  const parts = formatter.formatToParts(new Date(utcMs));
  const map: Record<string, number> = {};
  for (const p of parts) {
    if (p.type !== 'literal') {
      map[p.type] = Number(p.value);
    }
  }
  const tzAsUtc = Date.UTC(
    map.year,
    (map.month || 1) - 1,
    map.day || 1,
    map.hour === 24 ? 0 : map.hour || 0,
    map.minute || 0,
    map.second || 0
  );
  const roundedUtc = Math.floor(utcMs / 1000) * 1000;
  return tzAsUtc - roundedUtc;
}

export function localDateTimeToUtcIso(
  dateStr: string,
  timeStr: string,
  timeZone: string
): string {
  const cleanDate = String(dateStr || '').trim();
  const cleanTime = String(timeStr || '09:00').trim();
  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(cleanDate);
  const timeMatch = /^(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(cleanTime);
  if (!dateMatch) {
    throw new Error('Date must use YYYY-MM-DD format.');
  }
  if (!timeMatch) {
    throw new Error('Time must use HH:mm format (24-hour).');
  }
  const tz = isValidIanaTimeZone(timeZone) ? timeZone : 'UTC';
  const year = Number(dateMatch[1]);
  const month = Number(dateMatch[2]);
  const day = Number(dateMatch[3]);
  const hour = Number(timeMatch[1]);
  const minute = Number(timeMatch[2]);
  const second = Number(timeMatch[3] || 0);

  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) {
    throw new Error('Invalid scheduled date or time.');
  }

  const intendedUtc = Date.UTC(year, month - 1, day, hour, minute, second);
  const pass1 = intendedUtc - getTimeZoneOffsetMs(intendedUtc, tz);
  const pass2 = intendedUtc - getTimeZoneOffsetMs(pass1, tz);
  return new Date(pass2).toISOString();
}

export function utcIsoToLocalParts(
  utcIso: string,
  timeZone: string
): { date: string; time: string } {
  const d = new Date(utcIso);
  if (Number.isNaN(d.getTime())) return { date: '', time: '' };
  const tz = isValidIanaTimeZone(timeZone) ? timeZone : 'UTC';
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  const map: Record<string, string> = {};
  for (const p of formatter.formatToParts(d)) {
    if (p.type !== 'literal') map[p.type] = p.value;
  }
  const hour = map.hour === '24' ? '00' : map.hour || '00';
  return {
    date: `${map.year}-${map.month}-${map.day}`,
    time: `${hour}:${map.minute || '00'}`,
  };
}

export function expandPlannedDates(
  startDate: string,
  endDate: string,
  daysOfWeek: string[],
  maxSlots = 45
): string[] {
  const sMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(startDate || '').trim());
  const eMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(endDate || '').trim());
  if (!sMatch || !eMatch) {
    throw new Error('Start date and end date must use YYYY-MM-DD format.');
  }

  const startMs = Date.UTC(Number(sMatch[1]), Number(sMatch[2]) - 1, Number(sMatch[3]));
  const endMs = Date.UTC(Number(eMatch[1]), Number(eMatch[2]) - 1, Number(eMatch[3]));
  if (endMs < startMs) {
    throw new Error('End date cannot be earlier than start date.');
  }

  const normalizedDays = new Set(
    (Array.isArray(daysOfWeek) ? daysOfWeek : [])
      .map((d) => String(d).trim().slice(0, 3).toLowerCase())
      .filter(Boolean)
  );

  const dates: string[] = [];
  const oneDayMs = 86_400_000;
  for (let ms = startMs; ms <= endMs && dates.length < maxSlots; ms += oneDayMs) {
    const dt = new Date(ms);
    const weekday = WEEKDAY_NAMES[dt.getUTCDay()].toLowerCase();
    if (normalizedDays.size === 0 || normalizedDays.has(weekday)) {
      dates.push(dt.toISOString().slice(0, 10));
    }
  }

  if (dates.length === 0) {
    throw new Error('No calendar dates match your selected date range and days of week.');
  }
  return dates;
}

export function validateMediaForPlatform(params: {
  platform: ContentPost['platform'];
  format: ContentPost['format'];
  mimeType: string;
  aspectRatio?: string | null;
}): string[] {
  const warnings: string[] = [];
  const isVideo = params.mimeType.startsWith('video/');

  if (!isVideo && (params.platform === 'tiktok' || params.platform === 'youtube')) {
    warnings.push(
      `${params.platform === 'tiktok' ? 'TikTok' : 'YouTube'} posts normally require MP4/MOV/WebM video (attached image will work only as a thumbnail or photo carousel note).`
    );
  }
  if (isVideo && (params.format === 'static' || params.format === 'article')) {
    warnings.push(
      `Video file uploaded for a "${params.format}" post format — consider updating the format to "video", "short", or "story".`
    );
  }
  if (
    !isVideo &&
    (params.format === 'story' || params.format === 'short') &&
    params.aspectRatio &&
    (params.aspectRatio === '1.91:1' || params.aspectRatio === '16:9')
  ) {
    warnings.push(
      `Landscape media (${params.aspectRatio}) detected for a vertical ${params.format}; 9:16 vertical framing performs better.`
    );
  }
  return warnings;
}

export function mapContentPlanRow(row: any): ContentPlan {
  return {
    id: row.id,
    organizationId: row.organization_id,
    title: row.title,
    campaignTheme: row.campaign_theme || '',
    objective: row.objective || '',
    targetAudience: row.target_audience || '',
    tone: row.tone || '',
    style: row.style || '',
    productsServices: row.products_services || '',
    promotionsOffers: row.promotions_offers || '',
    topicsToAvoid: row.topics_to_avoid || '',
    platforms: Array.isArray(row.platforms) ? row.platforms : ['instagram'],
    formats: Array.isArray(row.formats) ? row.formats : ['static'],
    startDate: String(row.start_date || '').slice(0, 10),
    endDate: String(row.end_date || '').slice(0, 10),
    daysOfWeek: Array.isArray(row.days_of_week) ? row.days_of_week : [],
    timezone: row.timezone || 'UTC',
    clarifyingAnswers: row.clarifying_answers || {},
    brainstormNotes: row.brainstorm_notes || null,
    status: row.status || 'draft',
    createdAt: row.created_at || new Date().toISOString(),
    updatedAt: row.updated_at || row.created_at || new Date().toISOString(),
  };
}

export function mapContentPostRow(row: any, orgName = 'Workspace'): ContentPost {
  const mediaAssetId = row.media_asset_id || null;
  const mediaAssetIds = Array.isArray(row.media_asset_ids) ? row.media_asset_ids : [];
  const mediaUrls =
    Array.isArray(row.media_urls) && row.media_urls.length > 0
      ? row.media_urls
      : mediaAssetId
      ? [`/api/content/media/${mediaAssetId}/file`]
      : [];

  return {
    id: row.id,
    organizationId: row.organization_id,
    organizationName: orgName,
    contentPlanId: row.content_plan_id || null,
    platform: row.platform,
    format: row.format,
    title: row.title,
    topic: row.topic || '',
    objective: row.objective || '',
    caption: row.caption || '',
    hashtags: Array.isArray(row.hashtags) ? row.hashtags : [],
    creativeDirection: row.creative_direction || '',
    ctaText: row.cta_text || '',
    targetDate: row.target_date ? String(row.target_date).slice(0, 10) : null,
    suggestedTime: row.suggested_time || null,
    timezone: row.timezone || 'UTC',
    scheduledFor: row.scheduled_for || null,
    dayLabel: row.target_date
      ? String(row.target_date).slice(0, 10)
      : row.scheduled_for
      ? String(row.scheduled_for).slice(0, 10)
      : String(row.created_at || '').slice(0, 10),
    status: row.status || 'draft',
    creativeSource: (row.creative_source as ContentCreativeSource) || (mediaAssetId ? 'uploaded' : 'none'),
    mediaAssetId,
    mediaAssetIds,
    mediaUrls,
    mediaMimeType: row.media_mime_type || null,
    mediaKind: row.media_kind || null,
    mediaFileName: row.media_file_name || null,
    targetAccountId: row.target_account_id || null,
    targetAccountLabel: row.target_account_label || null,
    targetAccounts: Array.isArray(row.target_accounts) ? row.target_accounts : [],
    externalPostId: row.external_post_id || null,
    publishedAt: row.published_at || null,
    cancelledAt: row.cancelled_at || null,
    publishAttempts: Number(row.publish_attempts || 0),
    lastPublishError: row.last_publish_error || null,
    publishStatusDetail: row.publish_status_detail || null,
    createdAt: row.created_at || new Date().toISOString(),
    updatedAt: row.updated_at || row.created_at || new Date().toISOString(),
  };
}

function getDb(req: any, fallbackServiceDb: SupabaseClient | null): SupabaseClient | null {
  return fallbackServiceDb || req.dbClient || null;
}

type ContentErrorCategory =
  | 'storage'
  | 'ai_provider'
  | 'quota'
  | 'permission'
  | 'validation'
  | 'server';

function handleError(
  res: Response,
  err: any,
  fallbackMessage: string,
  meta: { diagnosticId?: string; stage?: string } = {}
) {
  let status = Number(err?.status) || 0;
  let errorCategory: ContentErrorCategory = 'server';
  let retryable = Boolean(err?.retryable);
  let code = typeof err?.code === 'string' && err.code ? err.code : undefined;
  let stage = typeof err?.stage === 'string' && err.stage ? err.stage : meta.stage;
  let message = String(err?.message || fallbackMessage);

  if (err instanceof R2StorageError || err?.errorCategory === 'storage' || String(code || '').startsWith('R2_')) {
    errorCategory = 'storage';
    status = status >= 400 && status < 600 ? status : 502;
    stage = meta.stage || stage || 'r2_upload';
    retryable = err?.retryable !== false;
  } else if (err?.upgradeRequired || status === 402 || status === 429) {
    errorCategory = 'quota';
    status = status >= 400 && status < 600 ? status : 402;
    retryable = status === 429;
  } else if (status === 401 || status === 403) {
    errorCategory = 'permission';
    retryable = false;
  } else if (meta.stage === 'openai_image_generation') {
    errorCategory = 'ai_provider';
    if (status === 400 || status === 422) {
      errorCategory = 'validation';
      retryable = false;
    } else {
      status = status >= 500 && status < 600 ? status : 502;
      retryable = true;
      if (!/openai|ai|image|model/i.test(message)) {
        message = `AI image generation service failed: ${message}`;
      }
    }
  } else if (status === 400 || status === 413 || status === 415 || status === 422) {
    errorCategory = 'validation';
    retryable = false;
  } else if (meta.stage === 'r2_upload_and_asset_record' && err?.stage !== 'asset_record_insert') {
    errorCategory = 'storage';
    status = status >= 400 && status < 600 ? status : 502;
    retryable = true;
  }

  if (errorCategory === 'storage') {
    // Keep provider and signing details in server logs/admin diagnostics, never tenant API responses.
    status = 502;
    message = 'The media file could not be saved to your workspace. Please retry.';
    code = 'MEDIA_STORAGE_ERROR';
    stage = 'media_upload';
  }

  const finalStatus = status >= 400 && status < 600 ? status : 500;
  const payload: Record<string, any> = {
    error: message,
    errorCategory,
    retryable,
  };
  if (code) payload.code = code;
  if (stage) payload.stage = stage;
  if (meta.diagnosticId) payload.diagnosticId = meta.diagnosticId;
  if (errorCategory !== 'storage') {
    if (err?.providerCode) payload.providerCode = String(err.providerCode).slice(0, 100);
    if (Number.isFinite(Number(err?.httpStatusCode))) payload.providerHttpStatus = Number(err.httpStatusCode);
    if (err?.cloudflareRay) payload.cloudflareRay = String(err.cloudflareRay).slice(0, 120);
  }
  if (err?.upgradeRequired) {
    payload.upgradeRequired = true;
    payload.upgradePrompt = err.upgradePrompt;
  }
  return res.status(finalStatus).json(payload);
}

async function fetchConnectedMetaSocialChannels(
  db: SupabaseClient,
  orgId: string,
  fetchImpl: typeof fetch = fetch
): Promise<{
  connected: boolean;
  channels: SocialChannelTarget[];
  pageTokenMap: Map<string, string>;
  igTokenMap: Map<string, { pageId: string; pageToken: string }>;
  note?: string;
}> {
  const empty = {
    connected: false,
    channels: [] as SocialChannelTarget[],
    pageTokenMap: new Map<string, string>(),
    igTokenMap: new Map<string, { pageId: string; pageToken: string }>(),
  };

  try {
    const { data: connRow } = await db
      .from('integration_connections')
      .select('status, account_label')
      .eq('organization_id', orgId)
      .eq('provider_key', 'meta_social')
      .maybeSingle();

    if (!connRow || connRow.status !== 'connected') {
      return {
        ...empty,
        note: 'Meta Social (Facebook Pages & Instagram Business) is not connected for this workspace.',
      };
    }

    const { data: secretToken, error: secretErr } = await db.rpc('get_provider_secret', {
      p_organization_id: orgId,
      p_provider_key: 'meta_social',
    });

    if (secretErr || typeof secretToken !== 'string' || !secretToken.trim()) {
      return {
        ...empty,
        connected: true,
        note: 'Meta Social connection exists, but secure access credentials were not available.',
      };
    }

    const version = normalizeEnvValue(process.env.META_GRAPH_API_VERSION) || 'v24.0';
    const appSecret = normalizeEnvValue(process.env.META_APP_SECRET);
    const url = new URL(`https://graph.facebook.com/${version}/me/accounts`);
    url.searchParams.set('fields', 'id,name,access_token,instagram_business_account{id,username}');
    url.searchParams.set('limit', '100');
    url.searchParams.set('access_token', secretToken);
    if (appSecret) {
      const proof = crypto.createHmac('sha256', appSecret).update(secretToken).digest('hex');
      url.searchParams.set('appsecret_proof', proof);
    }

    const resp = await fetchImpl(url.toString(), { signal: AbortSignal.timeout(12_000) });
    const json: any = await resp.json().catch(() => null);
    if (!resp.ok || !Array.isArray(json?.data)) {
      return {
        ...empty,
        connected: true,
        note: json?.error?.message || 'Unable to fetch connected Facebook Pages / Instagram accounts from Meta.',
      };
    }

    const channels: SocialChannelTarget[] = [];
    const pageTokenMap = new Map<string, string>();
    const igTokenMap = new Map<string, { pageId: string; pageToken: string }>();

    for (const page of json.data) {
      if (!page?.id) continue;
      const pageToken = String(page.access_token || secretToken);
      pageTokenMap.set(page.id, pageToken);
      channels.push({
        id: `fb:${page.id}`,
        platform: 'facebook',
        label: `Facebook Page · ${page.name || page.id}`,
        pageId: page.id,
        canPublishDirectly: true,
        supportedFormats: ['static', 'carousel', 'video', 'article'],
      });
      if (page.instagram_business_account?.id) {
        const igId = String(page.instagram_business_account.id);
        const igUser = page.instagram_business_account.username
          ? `@${page.instagram_business_account.username}`
          : igId;
        igTokenMap.set(igId, { pageId: page.id, pageToken });
        channels.push({
          id: `ig:${igId}`,
          platform: 'instagram',
          label: `Instagram Business · ${igUser}`,
          username: page.instagram_business_account.username || null,
          pageId: page.id,
          instagramBusinessAccountId: igId,
          canPublishDirectly: true,
          supportedFormats: ['static', 'carousel', 'video', 'short'],
        });
      }
    }

    return {
      connected: true,
      channels,
      pageTokenMap,
      igTokenMap,
      note:
        channels.length === 0
          ? 'Meta Social is connected, but no Facebook Pages or Instagram Business accounts were returned.'
          : undefined,
    };
  } catch (err: any) {
    return {
      ...empty,
      note: err?.message || 'Could not query connected Meta Social channels.',
    };
  }
}

async function fetchConnectedSocialPublishingChannels(
  db: SupabaseClient,
  orgId: string,
  fetchImpl: typeof fetch = fetch
): Promise<{ metaSocialConnected: boolean; channels: SocialChannelTarget[]; note: string | null }> {
  const meta = await fetchConnectedMetaSocialChannels(db, orgId, fetchImpl);
  const channels: SocialChannelTarget[] = [...meta.channels];
  let tiktokNote: string | null = null;

  const { data: tiktokConnection, error: tiktokConnectionError } = await db
    .from('integration_connections')
    .select('status, account_label, granted_scopes')
    .eq('organization_id', orgId)
    .eq('provider_key', 'tiktok_social')
    .maybeSingle();

  if (tiktokConnectionError) {
    tiktokNote = 'TikTok connection status could not be verified.';
  } else if (tiktokConnection?.status === 'connected') {
    const granted = Array.isArray(tiktokConnection.granted_scopes)
      ? tiktokConnection.granted_scopes.map((scope: unknown) => String(scope))
      : [];
    const hasProfile = granted.includes('user.info.basic');
    const canPublishDirectly = granted.includes('video.publish');
    const canUploadDraft = granted.includes('video.upload');

    // Confirm that the workspace still has a Vault credential. Tokens never leave this server.
    const { data: secret, error: secretError } = await db.rpc('get_provider_secret', {
      p_organization_id: orgId,
      p_provider_key: 'tiktok_social',
    });
    if (secretError || typeof secret !== 'string' || !secret.trim()) {
      tiktokNote = 'TikTok is marked connected, but its secure credential is unavailable. Reconnect it in Connected Channels.';
    } else if (!hasProfile || (!canPublishDirectly && !canUploadDraft)) {
      tiktokNote = 'TikTok is connected but does not have the profile and publishing permissions required by Content Studio.';
    } else {
      channels.push({
        id: `tt:${orgId}`,
        platform: 'tiktok',
        label: `TikTok · ${String(tiktokConnection.account_label || 'Connected account')}`,
        username: null,
        pageId: '',
        canPublishDirectly,
        canUploadDraft,
        supportedFormats: ['video', 'short'],
      });
    }
  }

  const notes = [meta.note, tiktokNote].filter(Boolean);
  return {
    metaSocialConnected: meta.connected,
    channels,
    note: channels.length ? null : notes.join(' ' ) || 'No supported social publishing accounts are connected to this workspace.',
  };
}

export function resolveConnectedSocialTargets(
  requested: unknown,
  connectedChannels: SocialChannelTarget[],
  format: ContentPost['format']
): { targets: SocialChannelTarget[]; error?: string } {
  if (!Array.isArray(requested) || requested.length === 0) {
    return { targets: [], error: 'Select at least one connected social account before saving this post.' };
  }
  if (requested.length > 20) {
    return { targets: [], error: 'A post can target up to 20 connected social accounts.' };
  }

  const seen = new Set<string>();
  const targets: SocialChannelTarget[] = [];
  for (const candidate of requested) {
    const id = candidate && typeof candidate === 'object' ? String((candidate as any).id || '').trim() : '';
    const platform = candidate && typeof candidate === 'object' ? String((candidate as any).platform || '') : '';
    if (!id || !ALLOWED_CONTENT_PLATFORMS.has(platform as ContentPost['platform'])) {
      return { targets: [], error: 'One of the selected social accounts is invalid. Refresh the connected account list and try again.' };
    }
    if (seen.has(id)) continue;
    const channel = connectedChannels.find((item) => item.id === id && item.platform === platform);
    if (!channel) {
      return { targets: [], error: 'One or more selected social accounts are no longer connected to this workspace. Refresh the account list and try again.' };
    }
    if (!channel.supportedFormats.includes(format)) {
      return { targets: [], error: `${channel.label} does not support the ${format} format in DSP SMART. Choose a format supported by every selected account.` };
    }
    seen.add(id);
    targets.push(channel);
  }

  return targets.length
    ? { targets }
    : { targets: [], error: 'Select at least one connected social account before saving this post.' };
}

export function validatePublishingMediaForTargets(params: {
  channels: SocialChannelTarget[];
  format: ContentPost['format'];
  mimeType?: string | null;
  mediaAssetIds?: string[];
}): string | null {
  const { channels, format, mimeType, mediaAssetIds = [] } = params;
  const type = String(mimeType || '').toLowerCase();
  const hasImage = type.startsWith('image/');
  const hasVideo = type.startsWith('video/');

  if (format === 'carousel' && (mediaAssetIds.length < 2 || mediaAssetIds.length > 10)) {
    return 'A carousel needs 2–10 image slides before it can be submitted for publishing.';
  }
  if (format === 'static' && channels.some((channel) => channel.platform === 'facebook' || channel.platform === 'instagram') && !hasImage) {
    return 'A static image post needs an image creative. Upload or select an image before submitting it.';
  }
  if ((format === 'video' || format === 'short') && !hasVideo) {
    return 'The selected video format needs an MP4, MOV or WebM video creative. Upload a video before submitting it.';
  }
  if (channels.some((channel) => channel.platform === 'tiktok') && !hasVideo) {
    return 'TikTok publishing in DSP SMART currently supports video posts only. Attach a supported video file before submitting.';
  }
  if (channels.some((channel) => channel.platform === 'instagram') && format === 'carousel' && !hasImage) {
    return 'Instagram carousels require image slides. Upload image slides before submitting.';
  }
  return null;
}

async function cleanupOrphanContentMediaAsset(
  db: SupabaseClient,
  orgId: string,
  oldAssetId: string | null | undefined,
  newAssetId: string | null | undefined,
  actor: { id: string; fullName: string }
): Promise<void> {
  if (!oldAssetId || oldAssetId === newAssetId || !UUID_REGEX.test(oldAssetId)) return;

  const { data: assetRow } = await db
    .from('brand_creative_assets')
    .select('id, category')
    .eq('id', oldAssetId)
    .eq('organization_id', orgId)
    .maybeSingle();

  if (!assetRow || assetRow.category !== 'content_post_upload') {
    // Only automatically remove private exclusive uploads from Content Studio, never shared library assets
    return;
  }

  const [postsUsingRes, creativesUsingRes, profileUsingRes] = await Promise.all([
    db
      .from('content_posts')
      .select('id')
      .eq('organization_id', orgId)
      .eq('media_asset_id', oldAssetId)
      .limit(1),
    db
      .from('paddy_campaign_creatives')
      .select('id')
      .eq('organization_id', orgId)
      .or(`base_asset_id.eq.${oldAssetId},final_asset_id.eq.${oldAssetId}`)
      .limit(1),
    db
      .from('organization_brand_profiles')
      .select('organization_id')
      .eq('organization_id', orgId)
      .or(`primary_logo_asset_id.eq.${oldAssetId},secondary_logo_asset_id.eq.${oldAssetId}`)
      .limit(1),
  ]);

  if (
    (postsUsingRes.data && postsUsingRes.data.length > 0) ||
    (creativesUsingRes.data && creativesUsingRes.data.length > 0) ||
    (profileUsingRes.data && profileUsingRes.data.length > 0)
  ) {
    return;
  }

  await deleteBrandAssetDb(db, orgId, oldAssetId, actor).catch(() => {});
}

function buildHashtagsArray(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw
      .map((t) => String(t).trim())
      .filter(Boolean)
      .map((t) => (t.startsWith('#') ? t : `#${t.replace(/\s+/g, '')}`))
      .slice(0, 30);
  }
  if (typeof raw === 'string') {
    return raw
      .split(/[\s,]+/)
      .map((t) => t.trim())
      .filter(Boolean)
      .map((t) => (t.startsWith('#') ? t : `#${t}`))
      .slice(0, 30);
  }
  return [];
}

function computePublishReadinessNote(params: {
  platform: ContentPost['platform'];
  metaConnected: boolean;
  targetAccountId?: string | null;
  targetAccountLabel?: string | null;
}): string {
  const { platform, metaConnected, targetAccountId, targetAccountLabel } = params;
  if (platform === 'tiktok') {
    return `TikTok is connected to ${targetAccountLabel || 'the selected creator account'}. When the scheduled item is due, open it in Content Studio to confirm creator settings and submit the video using TikTok's authorized publishing flow.`;
  }
  if (platform === 'facebook' || platform === 'instagram') {
    if (metaConnected && targetAccountId) {
      return `Scheduled for automated Meta Social publishing to ${targetAccountLabel || targetAccountId}.`;
    }
    if (metaConnected) {
      return 'Meta Social is connected, but no target Page or Instagram account was selected. Select a channel or handle manually when due.';
    }
    return `Meta Social is not connected for ${platform}. When due, this post will be marked "Manual action needed" with copy & download ready.`;
  }
  return `Direct auto-publishing is not configured for ${platform}. When scheduled time arrives, this post will be flagged "Manual action needed" (never falsely marked published).`;
}

export interface ProcessDueContentResult {
  checked: number;
  published: number;
  manualRequired: number;
  failed: number;
  skipped: number;
  outcomes: Array<{
    postId: string;
    status: ContentPostStatus;
    detail: string;
    externalPostId?: string | null;
  }>;
}

/**
 * Meta's Instagram Content Publishing API currently accepts JPEG images only.
 * Brand assets are normalized to WebP inside DSP SMART, so convert the bytes
 * only for the temporary Instagram delivery copy; the stored creative remains unchanged.
 */
export async function normalizeInstagramImageForPublishing(buffer: Buffer): Promise<Buffer> {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw new Error('Instagram image source is empty.');
  }
  const jpeg = await sharp(buffer, { failOn: 'error', limitInputPixels: 40_000_000 })
    .rotate()
    .flatten({ background: '#ffffff' })
    .jpeg({ quality: 90, mozjpeg: true })
    .toBuffer();
  if (jpeg.length < 4 || jpeg[0] !== 0xff || jpeg[1] !== 0xd8 || jpeg[2] !== 0xff) {
    throw new Error('Instagram image could not be converted to JPEG.');
  }
  return jpeg;
}

async function createTemporaryInstagramImageSource(
  organizationId: string,
  buffer: Buffer
): Promise<{ signedUrl: string; storagePath: string }> {
  const jpeg = await normalizeInstagramImageForPublishing(buffer);
  const storagePath = `${organizationId}/instagram-publish/${crypto.randomUUID()}.jpg`;
  await putR2Object(storagePath, jpeg, 'image/jpeg');
  try {
    const signedUrl = await signR2DownloadUrl(storagePath, 3600);
    if (!/^https:\/\//i.test(signedUrl)) {
      throw new Error('Temporary Instagram media URL is not HTTPS.');
    }
    return { signedUrl, storagePath };
  } catch (error) {
    await deleteR2Object(storagePath).catch(() => {});
    throw error;
  }
}

async function publishPostToMetaSocial(params: {
  db: SupabaseClient;
  post: any;
  metaChannels: Awaited<ReturnType<typeof fetchConnectedMetaSocialChannels>>;
  fetchImpl: typeof fetch;
}): Promise<{
  outcome: 'published' | 'manual_required' | 'failed';
  detail: string;
  externalPostId?: string | null;
}> {
  const { db, post, metaChannels, fetchImpl } = params;
  const platform = String(post.platform) as ContentPost['platform'];
  const version = normalizeEnvValue(process.env.META_GRAPH_API_VERSION) || 'v24.0';

  if (platform === 'tiktok') {
    return {
      outcome: 'manual_required',
      detail: 'TikTok is connected. Open this scheduled item in Content Studio and use the TikTok publishing panel to confirm creator settings, consent and send the video.',
    };
  }
  if (platform !== 'facebook' && platform !== 'instagram') {
    return {
      outcome: 'manual_required',
      detail: `Automated publishing for ${platform} is not connected; please download creative & publish manually.`,
    };
  }

  if (!metaChannels.connected || metaChannels.channels.length === 0) {
    return {
      outcome: 'manual_required',
      detail: metaChannels.note || `Meta Social is not connected for this workspace. Connect Meta Social or publish manually.`,
    };
  }

  const captionBody = [
    String(post.caption || '').trim() || String(post.title || '').trim(),
    Array.isArray(post.hashtags) && post.hashtags.length > 0 ? post.hashtags.join(' ') : '',
  ]
    .filter(Boolean)
    .join('\n\n');

  if (String(post.format || '').toLowerCase() === 'carousel') {
    const slideIds: string[] = Array.isArray(post.media_asset_ids) ? post.media_asset_ids.map(String) : [];
    if (slideIds.length < 2 || slideIds.length > 10 || new Set(slideIds).size !== slideIds.length) {
      return { outcome: 'manual_required', detail: 'A carousel requires 2–10 unique image slides. Reopen the post and correct its slide selection.' };
    }

    const requestedId = String(post.target_account_id || '').replace(/^(fb|ig):/, '');
    if (!requestedId) {
      return { outcome: 'manual_required', detail: 'Select the exact Facebook Page or Instagram Business account before scheduling this carousel.' };
    }

    const selectedChannel = metaChannels.channels.find((c) =>
      platform === 'facebook'
        ? c.platform === 'facebook' && c.pageId === requestedId
        : c.platform === 'instagram' && c.instagramBusinessAccountId === requestedId
    );
    if (!selectedChannel) {
      return { outcome: 'manual_required', detail: 'The selected social account is no longer connected or authorized. Select a connected account and schedule again.' };
    }

    const loadedSlides: Array<{ asset: any; buffer: Buffer }> = [];
    for (const assetId of slideIds) {
      const loaded = await loadAssetBinaryForOrgDb(db, post.organization_id, assetId);
      if (!loaded || !String(loaded.asset.mimeType || '').startsWith('image/')) {
        return { outcome: 'manual_required', detail: 'One or more carousel slides are missing or are not images. No partial carousel was published.' };
      }
      loadedSlides.push(loaded);
    }

    if (platform === 'facebook') {
      const pageToken = metaChannels.pageTokenMap.get(selectedChannel.pageId);
      if (!pageToken) return { outcome: 'manual_required', detail: 'Facebook Page publishing token is unavailable.' };

      const attachedMedia: Array<{ media_fbid: string }> = [];
      for (let index = 0; index < loadedSlides.length; index += 1) {
        const slide = loadedSlides[index];
        const form = new FormData();
        form.append('access_token', pageToken);
        form.append('published', 'false');
        form.append('source', new Blob([new Uint8Array(slide.buffer)], { type: slide.asset.mimeType }), slide.asset.fileName || `slide-${index + 1}.jpg`);
        const uploadRes = await fetchImpl(`https://graph.facebook.com/${version}/${selectedChannel.pageId}/photos`, {
          method: 'POST', body: form, signal: AbortSignal.timeout(45_000),
        });
        const uploadJson: any = await uploadRes.json().catch(() => null);
        if (!uploadRes.ok || !uploadJson?.id) {
          return { outcome: 'failed', detail: uploadJson?.error?.message || `Facebook carousel slide ${index + 1} upload failed (${uploadRes.status}). No feed post was created.` };
        }
        attachedMedia.push({ media_fbid: String(uploadJson.id) });
      }

      const feedRes = await fetchImpl(`https://graph.facebook.com/${version}/${selectedChannel.pageId}/feed`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: captionBody, attached_media: JSON.stringify(attachedMedia), access_token: pageToken }),
        signal: AbortSignal.timeout(45_000),
      });
      const feedJson: any = await feedRes.json().catch(() => null);
      if (!feedRes.ok || !feedJson?.id) {
        return { outcome: 'failed', detail: feedJson?.error?.message || `Facebook carousel publish failed (${feedRes.status}). Uploaded slide media remains unpublished.` };
      }
      return { outcome: 'published', externalPostId: String(feedJson.id), detail: `Published ${loadedSlides.length}-slide carousel to ${selectedChannel.label} in the saved slide order.` };
    }

    const igId = selectedChannel.instagramBusinessAccountId;
    if (!igId) return { outcome: 'manual_required', detail: 'The selected Instagram Business account is unavailable.' };
    const igTokenInfo = metaChannels.igTokenMap.get(igId);
    if (!igTokenInfo) return { outcome: 'manual_required', detail: 'Instagram publishing token is unavailable.' };

    const childIds: string[] = [];
    const temporaryImagePaths: string[] = [];
    try {
      for (let index = 0; index < loadedSlides.length; index += 1) {
        const slide = loadedSlides[index];
        let signedUrl: string | null = null;
        try {
          // Instagram fetches media itself and accepts JPEG images only. Build
          // a short-lived JPEG copy in primary object storage instead of giving
          // Meta a private R2/Supabase object or an unsupported WebP URL.
          const temporaryImage = await createTemporaryInstagramImageSource(post.organization_id, slide.buffer);
          temporaryImagePaths.push(temporaryImage.storagePath);
          signedUrl = temporaryImage.signedUrl;
        } catch (error: any) {
          console.error('[content-studio] Instagram carousel media URL preparation failed.', {
            postId: post.id,
            organizationId: post.organization_id,
            slideNumber: index + 1,
            storageBucket: slide.asset.storageBucket || null,
            errorName: error?.name || 'Error',
            errorMessage: String(error?.message || 'Unable to prepare temporary image URL.').slice(0, 240),
          });
        }
        if (!signedUrl) return { outcome: 'manual_required', detail: `Instagram could not prepare a temporary public JPEG URL for carousel slide ${index + 1}. No carousel was published.` };

        const childRes = await fetchImpl(`https://graph.facebook.com/${version}/${igId}/media`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ image_url: signedUrl, is_carousel_item: true, access_token: igTokenInfo.pageToken }),
          signal: AbortSignal.timeout(45_000),
        });
        const childJson: any = await childRes.json().catch(() => null);
        if (!childRes.ok || !childJson?.id) return { outcome: 'failed', detail: childJson?.error?.message || `Instagram carousel slide ${index + 1} container failed (${childRes.status}).` };
        childIds.push(String(childJson.id));
      }

      const parentRes = await fetchImpl(`https://graph.facebook.com/${version}/${igId}/media`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ media_type: 'CAROUSEL', children: childIds.join(','), caption: captionBody, access_token: igTokenInfo.pageToken }),
        signal: AbortSignal.timeout(45_000),
      });
      const parentJson: any = await parentRes.json().catch(() => null);
      if (!parentRes.ok || !parentJson?.id) return { outcome: 'failed', detail: parentJson?.error?.message || `Instagram carousel container creation failed (${parentRes.status}).` };

      const publishRes = await fetchImpl(`https://graph.facebook.com/${version}/${igId}/media_publish`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ creation_id: parentJson.id, access_token: igTokenInfo.pageToken }),
        signal: AbortSignal.timeout(45_000),
      });
      const publishJson: any = await publishRes.json().catch(() => null);
      if (!publishRes.ok || !publishJson?.id) return { outcome: 'failed', detail: publishJson?.error?.message || `Instagram carousel publish failed (${publishRes.status}).` };
      return { outcome: 'published', externalPostId: String(publishJson.id), detail: `Published ${loadedSlides.length}-slide carousel to ${selectedChannel.label} in the saved slide order.` };
    } finally {
      // Meta has completed the media_publish request before these signed
      // delivery copies are removed. Originals in the creative library remain untouched.
      await Promise.all(temporaryImagePaths.map((path) =>
        deleteR2Object(path).catch((error: any) => {
          console.warn('[content-studio] Temporary Instagram image cleanup failed.', {
            postId: post.id,
            errorName: error?.name || 'Error',
          });
        })
      ));
    }
  }

  let loadedMedia: { asset: any; buffer: Buffer } | null = null;
  if (post.media_asset_id) {
    loadedMedia = await loadAssetBinaryForOrgDb(db, post.organization_id, post.media_asset_id);
  }

  if (platform === 'facebook') {
    const requestedId = String(post.target_account_id || '').replace(/^fb:/, '');
    const selectedChannel =
      metaChannels.channels.find((c) => c.platform === 'facebook' && c.pageId === requestedId) ||
      metaChannels.channels.find((c) => c.platform === 'facebook');

    if (!selectedChannel) {
      return {
        outcome: 'manual_required',
        detail: 'No authorized Facebook Page found on the connected Meta Social token.',
      };
    }

    const pageToken = metaChannels.pageTokenMap.get(selectedChannel.pageId);
    if (!pageToken) {
      return {
        outcome: 'manual_required',
        detail: 'Facebook Page publishing token is unavailable.',
      };
    }

    if (loadedMedia && loadedMedia.asset.mimeType.startsWith('image/')) {
      const form = new FormData();
      form.append('access_token', pageToken);
      form.append('caption', captionBody);
      form.append('published', 'true');
      form.append(
        'source',
        new Blob([new Uint8Array(loadedMedia.buffer)], { type: loadedMedia.asset.mimeType }),
        loadedMedia.asset.fileName || 'creative.png'
      );
      const res = await fetchImpl(`https://graph.facebook.com/${version}/${selectedChannel.pageId}/photos`, {
        method: 'POST',
        body: form,
        signal: AbortSignal.timeout(30_000),
      });
      const json: any = await res.json().catch(() => null);
      if (!res.ok || !json?.id) {
        return {
          outcome: 'failed',
          detail: json?.error?.message || `Facebook Page photo publish failed (${res.status}).`,
        };
      }
      return {
        outcome: 'published',
        externalPostId: String(json.post_id || json.id),
        detail: `Published photo post to ${selectedChannel.label}.`,
      };
    }

    if (loadedMedia && loadedMedia.asset.mimeType.startsWith('video/')) {
      const form = new FormData();
      form.append('access_token', pageToken);
      form.append('description', captionBody);
      form.append(
        'source',
        new Blob([new Uint8Array(loadedMedia.buffer)], { type: loadedMedia.asset.mimeType }),
        loadedMedia.asset.fileName || 'creative.mp4'
      );
      const res = await fetchImpl(`https://graph.facebook.com/${version}/${selectedChannel.pageId}/videos`, {
        method: 'POST',
        body: form,
        signal: AbortSignal.timeout(60_000),
      });
      const json: any = await res.json().catch(() => null);
      if (!res.ok || !json?.id) {
        return {
          outcome: 'failed',
          detail: json?.error?.message || `Facebook Page video publish failed (${res.status}).`,
        };
      }
      return {
        outcome: 'published',
        externalPostId: String(json.id),
        detail: `Published video post to ${selectedChannel.label}.`,
      };
    }

    // Text-only Page feed post
    const feedRes = await fetchImpl(`https://graph.facebook.com/${version}/${selectedChannel.pageId}/feed`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: captionBody,
        access_token: pageToken,
      }),
      signal: AbortSignal.timeout(20_000),
    });
    const feedJson: any = await feedRes.json().catch(() => null);
    if (!feedRes.ok || !feedJson?.id) {
      return {
        outcome: 'failed',
        detail: feedJson?.error?.message || `Facebook Page feed publish failed (${feedRes.status}).`,
      };
    }
    return {
      outcome: 'published',
      externalPostId: String(feedJson.id),
      detail: `Published post to ${selectedChannel.label}.`,
    };
  }

  // Instagram Business publishing requires attached media AND a publicly fetchable signed URL
  const requestedIgId = String(post.target_account_id || '').replace(/^ig:/, '');
  const selectedIg =
    metaChannels.channels.find(
      (c) => c.platform === 'instagram' && c.instagramBusinessAccountId === requestedIgId
    ) || metaChannels.channels.find((c) => c.platform === 'instagram');

  if (!selectedIg?.instagramBusinessAccountId) {
    return {
      outcome: 'manual_required',
      detail: 'No connected Instagram Business account was found on your Facebook Pages.',
    };
  }
  if (!loadedMedia) {
    return {
      outcome: 'manual_required',
      detail: 'Instagram Business publishing requires an image or video attachment. Attach media or publish manually.',
    };
  }

  const igTokenInfo = metaChannels.igTokenMap.get(selectedIg.instagramBusinessAccountId);
  if (!igTokenInfo) {
    return {
      outcome: 'manual_required',
      detail: 'Instagram publishing token is unavailable.',
    };
  }

  const isVideo = loadedMedia.asset.mimeType.startsWith('video/');
  let signedPublicUrl: string | null = null;
  let temporaryImagePath: string | null = null;
  try {
    if (isVideo) {
      // Reels can use the original video object URL.
      if (loadedMedia.asset.storageBucket === R2_STORAGE_BUCKET) {
        signedPublicUrl = await signR2DownloadUrl(loadedMedia.asset.storagePath, 3600);
      } else {
        const storageApi = (db as any).storage;
        if (storageApi && typeof storageApi.from === 'function') {
          const { data: signedData } = await storageApi
            .from(loadedMedia.asset.storageBucket || PADDY_ASSET_BUCKET)
            .createSignedUrl(loadedMedia.asset.storagePath, 3600);
          if (signedData?.signedUrl && /^https:\/\//i.test(signedData.signedUrl)) signedPublicUrl = signedData.signedUrl;
        }
      }
    } else {
      // Static image assets are normalized to WebP in the library, but the
      // Instagram Content Publishing API only accepts JPEG image media.
      const temporaryImage = await createTemporaryInstagramImageSource(post.organization_id, loadedMedia.buffer);
      signedPublicUrl = temporaryImage.signedUrl;
      temporaryImagePath = temporaryImage.storagePath;
    }
  } catch (error: any) {
    console.error('[content-studio] Instagram media URL preparation failed.', {
      postId: post.id,
      organizationId: post.organization_id,
      storageBucket: loadedMedia.asset.storageBucket || null,
      isVideo,
      errorName: error?.name || 'Error',
      errorMessage: String(error?.message || 'Unable to prepare temporary media URL.').slice(0, 240),
    });
  }

  if (!signedPublicUrl) {
    if (temporaryImagePath) await deleteR2Object(temporaryImagePath).catch(() => {});
    return {
      outcome: 'manual_required',
      detail: isVideo
        ? 'Instagram could not obtain a temporary HTTPS URL for the video. Download it and publish manually via Instagram.'
        : 'Instagram could not prepare a temporary public JPEG URL for the image. No media was published.',
    };
  }

  try {
    const containerPayload: Record<string, any> = {
      caption: captionBody,
      access_token: igTokenInfo.pageToken,
    };
    if (isVideo) {
      containerPayload.media_type = 'REELS';
      containerPayload.video_url = signedPublicUrl;
    } else {
      containerPayload.image_url = signedPublicUrl;
    }

    const containerRes = await fetchImpl(
      `https://graph.facebook.com/${version}/${selectedIg.instagramBusinessAccountId}/media`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(containerPayload),
        signal: AbortSignal.timeout(30_000),
      }
    );
    const containerJson: any = await containerRes.json().catch(() => null);
    if (!containerRes.ok || !containerJson?.id) {
      return {
        outcome: 'failed',
        detail: containerJson?.error?.message || `Instagram media container creation failed (${containerRes.status}).`,
      };
    }

    const publishRes = await fetchImpl(
      `https://graph.facebook.com/${version}/${selectedIg.instagramBusinessAccountId}/media_publish`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          creation_id: containerJson.id,
          access_token: igTokenInfo.pageToken,
        }),
        signal: AbortSignal.timeout(30_000),
      }
    );
    const publishJson: any = await publishRes.json().catch(() => null);
    if (!publishRes.ok || !publishJson?.id) {
      return {
        outcome: 'failed',
        detail: publishJson?.error?.message || `Instagram media publish failed (${publishRes.status}).`,
      };
    }

    return {
      outcome: 'published',
      externalPostId: String(publishJson.id),
      detail: `Published to ${selectedIg.label}.`,
    };
  } finally {
    if (temporaryImagePath) {
      await deleteR2Object(temporaryImagePath).catch((error: any) => {
        console.warn('[content-studio] Temporary Instagram image cleanup failed.', {
          postId: post.id,
          errorName: error?.name || 'Error',
        });
      });
    }
  }
}

export async function processDueContentPosts(params: {
  db: SupabaseClient;
  orgId?: string;
  actor?: { id: string; fullName: string };
  nowIso?: string;
  fetchImpl?: typeof fetch;
}): Promise<ProcessDueContentResult> {
  const { db, orgId, actor, nowIso = new Date().toISOString(), fetchImpl = fetch } = params;

  let query = db
    .from('content_posts')
    .select('*')
    .eq('status', 'scheduled')
    .lte('scheduled_for', nowIso)
    .order('scheduled_for', { ascending: true })
    .limit(50);

  if (orgId && UUID_REGEX.test(orgId)) {
    query = query.eq('organization_id', orgId);
  }

  const { data: dueRows, error } = await query;
  if (error) {
    throw new Error(error.message || 'Unable to query scheduled content posts.');
  }

  const rows = dueRows || [];
  const result: ProcessDueContentResult = {
    checked: rows.length,
    published: 0,
    manualRequired: 0,
    failed: 0,
    skipped: 0,
    outcomes: [],
  };

  const metaChannelsCache = new Map<string, Awaited<ReturnType<typeof fetchConnectedMetaSocialChannels>>>();

  for (const row of rows) {
    const idemKey = `post:${row.id}:${row.scheduled_for || row.updated_at || 'due'}`;

    // Idempotency guard: if this exact scheduled instance already has a log, skip
    const { data: existingLog, error: logCheckErr } = await db
      .from('content_publish_logs')
      .select('id, outcome, detail, external_post_id')
      .eq('content_post_id', row.id)
      .eq('idempotency_key', idemKey)
      .maybeSingle();

    if (!logCheckErr && existingLog) {
      result.skipped += 1;
      result.outcomes.push({ postId: row.id, status: row.status, detail: `Skipped: an idempotency log already exists (${existingLog.outcome}).`, externalPostId: existingLog.external_post_id || null });
      continue;
    }

    // Atomic conditional claim so concurrent scheduler runs cannot double-publish
    const { data: claimed, error: claimError } = await db
      .from('content_posts')
      .update({
        status: 'publishing',
        idempotency_key: idemKey,
        updated_at: new Date().toISOString(),
      })
      .eq('id', row.id)
      .eq('status', 'scheduled')
      .select('*')
      .maybeSingle();

    if (!claimed) {
      result.skipped += 1;
      const reason = claimError?.message || 'Conditional claim returned no row; the post may have changed status or database update access was denied.';
      result.outcomes.push({ postId: row.id, status: row.status, detail: `Skipped before publishing: ${reason}`, externalPostId: null });
      continue;
    }

    let metaChannels = metaChannelsCache.get(claimed.organization_id);
    if (!metaChannels) {
      metaChannels = await fetchConnectedMetaSocialChannels(db, claimed.organization_id, fetchImpl);
      metaChannelsCache.set(claimed.organization_id, metaChannels);
    }

    let outcomeResult: {
      outcome: 'published' | 'manual_required' | 'failed';
      detail: string;
      externalPostId?: string | null;
    };
    try {
      outcomeResult = await publishPostToMetaSocial({
        db,
        post: claimed,
        metaChannels,
        fetchImpl,
      });
    } catch (err: any) {
      outcomeResult = {
        outcome: 'failed',
        detail: err?.message || 'Unexpected publishing error.',
      };
    }

    const nextStatus: ContentPostStatus =
      outcomeResult.outcome === 'published'
        ? 'published'
        : outcomeResult.outcome === 'manual_required'
        ? 'manual_required'
        : 'failed';

    const attempts = Number(claimed.publish_attempts || 0) + 1;
    await db
      .from('content_posts')
      .update({
        status: nextStatus,
        external_post_id: outcomeResult.externalPostId || claimed.external_post_id || null,
        published_at: nextStatus === 'published' ? new Date().toISOString() : null,
        publish_attempts: attempts,
        last_publish_error: nextStatus === 'failed' ? outcomeResult.detail : null,
        publish_status_detail: outcomeResult.detail,
        updated_at: new Date().toISOString(),
      })
      .eq('id', claimed.id)
      .eq('organization_id', claimed.organization_id);

    await db
      .from('content_publish_logs')
      .insert({
        organization_id: claimed.organization_id,
        content_post_id: claimed.id,
        idempotency_key: idemKey,
        platform: claimed.platform,
        target_account_id: claimed.target_account_id || null,
        outcome: outcomeResult.outcome,
        external_post_id: outcomeResult.externalPostId || null,
        detail: outcomeResult.detail,
        triggered_by: actor && UUID_REGEX.test(actor.id) ? actor.id : null,
      })
      .then(() => {}, () => {});

    if (actor) {
      await recordAuditLogDb(db, {
        organizationId: claimed.organization_id,
        actorUserId: actor.id,
        actorName: actor.fullName,
        action:
          nextStatus === 'published'
            ? 'CONTENT_PUBLISHED'
            : nextStatus === 'manual_required'
            ? 'CONTENT_MANUAL_ACTION_REQUIRED'
            : 'CONTENT_PUBLISH_FAILED',
        entityType: 'content_posts',
        entityId: claimed.id,
        details: outcomeResult.detail,
      });
    }

    if (nextStatus === 'published') result.published += 1;
    else if (nextStatus === 'manual_required') result.manualRequired += 1;
    else result.failed += 1;

    result.outcomes.push({
      postId: claimed.id,
      status: nextStatus,
      detail: outcomeResult.detail,
      externalPostId: outcomeResult.externalPostId || null,
    });
  }

  return result;
}

export function registerContentStudioRoutes(
  app: Express,
  options: ContentStudioRoutesOptions
): void {
  const {
    serviceDb,
    requireAuth,
    assertOrgAccess,
    textClient,
    imageGenerator,
    fetchImpl = fetch,
  } = options;

  // ---------------------------------------------------------------------------
  // 1. CONTEXT, PLANS & CONNECTED SOCIAL CHANNELS
  // ---------------------------------------------------------------------------
  app.get('/api/content/context', requireAuth, async (req: any, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const db = getDb(req, serviceDb);
      if (!db) return res.status(503).json({ error: 'Database not configured.' });

      const { orgId, error } = resolveTrustedActiveWorkspaceOrgId(req);
      if (error) return res.status(400).json({ error });
      if (!(await assertOrgAccess(req, res, orgId, ['content.read', 'content.write', 'approvals.review', 'org.manage']))) return;

      const projectIdFilter =
        typeof req.query?.projectId === 'string' && UUID_REGEX.test(req.query.projectId.trim())
          ? req.query.projectId.trim()
          : null;

      let postsQuery = db
        .from('content_posts')
        .select('*')
        .eq('organization_id', orgId)
        .order('target_date', { ascending: true, nullsFirst: false })
        .order('created_at', { ascending: false })
        .limit(200);
      if (projectIdFilter) {
        postsQuery = postsQuery.eq('project_id', projectIdFilter);
      }

      const [orgRes, brandProfile, assets, plansRes, postsRes, metaChannels] = await Promise.all([
        db.from('organizations').select('id, name, timezone, industry, website').eq('id', orgId).maybeSingle(),
        getBrandProfileDb(db, orgId).catch(() => null),
        listBrandAssetsDb(db, orgId).catch(() => []),
        db
          .from('content_plans')
          .select('*')
          .eq('organization_id', orgId)
          .order('created_at', { ascending: false })
          .limit(25),
        postsQuery,
        fetchConnectedSocialPublishingChannels(db, orgId, fetchImpl),
      ]);

      const orgName = orgRes.data?.name || 'Workspace';
      const defaultTimezone = isValidIanaTimeZone(orgRes.data?.timezone || '')
        ? orgRes.data!.timezone
        : 'Africa/Lagos';

      return res.json({
        organization: {
          id: orgId,
          name: orgName,
          timezone: defaultTimezone,
          industry: orgRes.data?.industry || brandProfile?.industry || '',
          website: orgRes.data?.website || brandProfile?.website || '',
        },
        brandProfile,
        assets,
        plans: plansRes.error && isMissingTableError(plansRes.error) ? [] : (plansRes.data || []).map(mapContentPlanRow),
        posts: (postsRes.data || []).map((p: any) => mapContentPostRow(p, orgName)),
        connectedChannels: {
          metaSocialConnected: metaChannels.metaSocialConnected,
          channels: metaChannels.channels,
          note: metaChannels.note || null,
        },
      });
    } catch (err) {
      return handleError(res, err, 'Unable to load Content Studio workspace context.');
    }
  });

  // ---------------------------------------------------------------------------
  // 2. BRAND-GROUNDED PADDY AI BRAINSTORM & MULTI-DAY PLAN GENERATION
  // ---------------------------------------------------------------------------
  app.post('/api/content/brainstorm', requireAuth, async (req: any, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const db = getDb(req, serviceDb);
      if (!db) return res.status(503).json({ error: 'Database not configured.' });

      const { orgId, error } = resolveTrustedActiveWorkspaceOrgId(req);
      if (error) return res.status(400).json({ error });
      if (!(await assertOrgAccess(req, res, orgId, ['content.write', 'org.manage']))) return;
      if (!(await enforceSharedApiRateLimit(serviceDb, req, res, {
        scope: 'content-brainstorm',
        organizationId: orgId,
        windowSeconds: 600,
        maxRequests: 10,
        message: 'Paddy content brainstorming is temporarily rate-limited. Please wait before requesting another brainstorm.',
      }))) return;

      const gate = await checkMutationAllowedAndQuotaLive(db, orgId, 'ai_requests', 1);
      if (!gate.allowed) {
        return res.status(gate.statusCode).json({
          error: gate.reason,
          upgradeRequired: true,
          upgradePrompt: gate.upgradePrompt,
        });
      }

      const body = req.body || {};
      const ctx = await loadTenantStrategyContextDb(db, orgId);
      const client = textClient ?? createOpenAiTextClient();

      const systemInstruction = `You are Paddy, the senior content strategist and social editorial director for DSP SMART.
STRICT GROUNDING RULES:
1. Ground every recommendation strictly in the provided organization's verified Brand Profile, knowledge documents, and user campaign instructions.
2. NEVER invent product features, discounts, testimonials, prices, or brand claims not supplied in the brief or brand profile.
3. Ask sharp, practical clarifying questions ONLY when details would materially improve the multi-day content calendar.
4. Respect any "topicsToAvoid" strictly.
5. Output STRICT JSON matching the requested schema.`;

      const prompt = JSON.stringify(
        {
          organization: ctx.organization,
          brandProfile: ctx.brandProfile,
          knowledgeDocuments: ctx.knowledgeDocs,
          availableAssetsCount: ctx.assets.length,
          campaignInputs: {
            campaignTheme: String(body.campaignTheme || '').trim(),
            objective: String(body.objective || '').trim(),
            targetAudience: String(body.targetAudience || ctx.brandProfile.targetCustomers || '').trim(),
            tone: String(body.tone || ctx.brandProfile.toneOfVoice || '').trim(),
            style: String(body.style || ctx.brandProfile.visualPreferences || '').trim(),
            productsServices: String(body.productsServices || '').trim(),
            promotionsOffers: String(body.promotionsOffers || '').trim(),
            topicsToAvoid: String(body.topicsToAvoid || '').trim(),
            platforms: Array.isArray(body.platforms) ? body.platforms : ['instagram'],
            formats: Array.isArray(body.formats) ? body.formats : ['static', 'carousel'],
            startDate: body.startDate || '',
            endDate: body.endDate || '',
            daysOfWeek: Array.isArray(body.daysOfWeek) ? body.daysOfWeek : ['Mon', 'Wed', 'Fri'],
            clarifyingAnswers: body.clarifyingAnswers || {},
          },
          requiredOutputFormat: {
            summary: '2-3 sentence strategic editorial thesis grounded in the brand.',
            brandGroundingUsed: ['exact brand profile facts / products / tone used'],
            clarifyingQuestions: [
              { id: 'q1', question: 'Concise practical question for the user', placeholder: 'Example answer' },
            ],
            contentPillars: [
              {
                name: 'Pillar title',
                angle: 'Editorial angle and value proposition',
                sampleTopics: ['3-5 specific post topics grounded in the brand'],
              },
            ],
            recommendedPostingCadence: 'Practical cadence summary for selected dates/platforms.',
          },
        },
        null,
        2
      );

      const aiResponse = await client.generateJson({ systemInstruction, prompt });
      const raw = aiResponse.data || {};
      const result: ContentBrainstormResult = {
        summary: String(raw.summary || `Editorial strategy for ${ctx.brandProfile.businessName || ctx.organization.name}.`),
        brandGroundingUsed: Array.isArray(raw.brandGroundingUsed) ? raw.brandGroundingUsed.map(String) : [],
        clarifyingQuestions: Array.isArray(raw.clarifyingQuestions)
          ? raw.clarifyingQuestions.slice(0, 5).map((q: any, idx: number) => ({
              id: String(q.id || `q_${idx + 1}`),
              question: String(q.question || ''),
              placeholder: q.placeholder ? String(q.placeholder) : '',
            }))
          : [],
        contentPillars: Array.isArray(raw.contentPillars)
          ? raw.contentPillars.slice(0, 6).map((p: any) => ({
              name: String(p.name || 'Content Pillar'),
              angle: String(p.angle || ''),
              sampleTopics: Array.isArray(p.sampleTopics) ? p.sampleTopics.map(String) : [],
            }))
          : [],
        recommendedPostingCadence: String(raw.recommendedPostingCadence || ''),
        modelUsed: aiResponse.modelUsed,
      };

      await incrementUsageCounterLive(db, orgId, {
        aiRequests: 1,
        aiTokens: aiResponse.totalTokens || 900,
      });

      return res.json(result);
    } catch (err) {
      return handleError(res, err, 'Paddy brainstorm failed.');
    }
  });

  app.post('/api/content/plans/generate', requireAuth, async (req: any, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const db = getDb(req, serviceDb);
      if (!db) return res.status(503).json({ error: 'Database not configured.' });

      const { orgId, error } = resolveTrustedActiveWorkspaceOrgId(req);
      if (error) return res.status(400).json({ error });
      if (!(await assertOrgAccess(req, res, orgId, ['content.write', 'org.manage']))) return;
      if (!(await enforceSharedApiRateLimit(serviceDb, req, res, {
        scope: 'content-plan-generate',
        organizationId: orgId,
        windowSeconds: 600,
        maxRequests: 6,
        message: 'Content plan generation is temporarily rate-limited. Please wait before generating another plan.',
      }))) return;

      const gate = await checkMutationAllowedAndQuotaLive(db, orgId, 'ai_requests', 1);
      if (!gate.allowed) {
        return res.status(gate.statusCode).json({
          error: gate.reason,
          upgradeRequired: true,
          upgradePrompt: gate.upgradePrompt,
        });
      }

      const body = req.body || {};
      const ctx = await loadTenantStrategyContextDb(db, orgId);
      const platforms: Array<ContentPost['platform']> = (
        Array.isArray(body.platforms) ? body.platforms : ['instagram']
      ).filter((p: any) => ALLOWED_CONTENT_PLATFORMS.has(p));
      if (platforms.length === 0) platforms.push('instagram');

      const formats: Array<ContentPost['format']> = (
        Array.isArray(body.formats) ? body.formats : ['static', 'carousel']
      ).filter((f: any) => ALLOWED_CONTENT_FORMATS.has(f));
      if (formats.length === 0) formats.push('static');

      const daysOfWeek = Array.isArray(body.daysOfWeek) && body.daysOfWeek.length > 0
        ? body.daysOfWeek.map(String)
        : ['Mon', 'Wed', 'Fri'];
      const startDate = String(body.startDate || '').slice(0, 10);
      const endDate = String(body.endDate || '').slice(0, 10);
      const plannedDates = expandPlannedDates(startDate, endDate, daysOfWeek);

      const requestedTz = String(body.timezone || ctx.organization?.timezone || 'Africa/Lagos').trim();
      const timezone = isValidIanaTimeZone(requestedTz) ? requestedTz : 'UTC';
      const initialStatus: ContentPostStatus =
        body.initialStatus === 'draft' ? 'draft' : 'awaiting_approval';

      const client = textClient ?? createOpenAiTextClient();
      const systemInstruction = `You are Paddy, senior social editorial planner in DSP SMART.
STRICT RULES:
1. Generate exactly one content plan slot for EACH date requested in targetDates (${plannedDates.length} posts total, max 45).
2. Ground every post strictly in the provided organization's Brand Profile, knowledge documents, and user campaign instructions. NEVER invent unverified claims or fake promotions.
3. Rotate across selected platforms (${platforms.join(', ')}) and formats (${formats.join(', ')}).
4. Strictly avoid topics listed in topicsToAvoid.
5. Output STRICT JSON with a "posts" array containing: targetDate (YYYY-MM-DD from targetDates), platform, format, title, topic, objective, caption, hashtags (array of 3-8 tags), creativeDirection, ctaText, suggestedTime (HH:mm 24h format).`;

      const prompt = JSON.stringify(
        {
          organization: ctx.organization,
          brandProfile: ctx.brandProfile,
          knowledgeDocuments: ctx.knowledgeDocs,
          campaignBrief: {
            title: String(body.title || body.campaignTheme || 'Multi-day Content Plan').trim(),
            campaignTheme: String(body.campaignTheme || '').trim(),
            objective: String(body.objective || 'Brand awareness & qualified leads').trim(),
            targetAudience: String(body.targetAudience || ctx.brandProfile.targetCustomers || '').trim(),
            tone: String(body.tone || ctx.brandProfile.toneOfVoice || '').trim(),
            style: String(body.style || ctx.brandProfile.visualPreferences || '').trim(),
            productsServices: String(body.productsServices || '').trim(),
            promotionsOffers: String(body.promotionsOffers || '').trim(),
            topicsToAvoid: String(body.topicsToAvoid || '').trim(),
            clarifyingAnswers: body.clarifyingAnswers || {},
            brainstormSummary: body.brainstormNotes?.summary || '',
            platforms,
            formats,
            targetDates: plannedDates,
            timezone,
          },
          requiredOutputFormat: {
            planTitle: 'string',
            posts: [
              {
                targetDate: plannedDates[0],
                platform: platforms[0],
                format: formats[0],
                title: 'Short scannable post title',
                topic: 'Core topic / pillar',
                objective: 'Specific post goal',
                caption: 'Complete ready-to-review social caption tailored to the platform',
                hashtags: ['#BrandTag', '#IndustryTag'],
                creativeDirection: 'Clear visual or video shooting/design note (creative stays optional)',
                ctaText: 'Verified CTA',
                suggestedTime: '09:00',
              },
            ],
          },
        },
        null,
        2
      );

      const aiResponse = await client.generateJson({ systemInstruction, prompt });
      const raw = aiResponse.data || {};
      const actor = req.user as UserProfile;

      // Save content plan record
      const planTitle = String(raw.planTitle || body.title || body.campaignTheme || 'Multi-day Content Plan').trim().slice(0, 180);
      const { data: planRow, error: planErr } = await db
        .from('content_plans')
        .insert({
          organization_id: orgId,
          title: planTitle,
          campaign_theme: String(body.campaignTheme || '').trim(),
          objective: String(body.objective || '').trim(),
          target_audience: String(body.targetAudience || '').trim(),
          tone: String(body.tone || '').trim(),
          style: String(body.style || '').trim(),
          products_services: String(body.productsServices || '').trim(),
          promotions_offers: String(body.promotionsOffers || '').trim(),
          topics_to_avoid: String(body.topicsToAvoid || '').trim(),
          platforms,
          formats,
          start_date: startDate,
          end_date: endDate,
          days_of_week: daysOfWeek,
          timezone,
          clarifying_answers: body.clarifyingAnswers || {},
          brainstorm_notes: body.brainstormNotes || {},
          status: 'active',
          created_by: UUID_REGEX.test(actor.id) ? actor.id : null,
        })
        .select('*')
        .single();

      if (planErr && !isMissingTableError(planErr)) {
        throw new Error(planErr.message || 'Unable to save content plan.');
      }

      const rawPosts: any[] = Array.isArray(raw.posts) ? raw.posts : [];
      const postInserts = plannedDates.map((dateStr, idx) => {
        const aiItem = rawPosts[idx] || {};
        const plat: ContentPost['platform'] = ALLOWED_CONTENT_PLATFORMS.has(aiItem.platform)
          ? aiItem.platform
          : platforms[idx % platforms.length];
        const fmt: ContentPost['format'] = ALLOWED_CONTENT_FORMATS.has(aiItem.format)
          ? aiItem.format
          : formats[idx % formats.length];
        const suggestedTime =
          typeof aiItem.suggestedTime === 'string' && /^\d{2}:\d{2}$/.test(aiItem.suggestedTime)
            ? aiItem.suggestedTime
            : '09:00';

        return {
          organization_id: orgId,
          content_plan_id: planRow?.id || null,
          platform: plat,
          format: fmt,
          title: String(aiItem.title || `${planTitle} — Day ${idx + 1}`).trim().slice(0, 180),
          topic: String(aiItem.topic || '').trim().slice(0, 240),
          objective: String(aiItem.objective || body.objective || '').trim().slice(0, 240),
          caption: String(aiItem.caption || '').trim(),
          hashtags: buildHashtagsArray(aiItem.hashtags),
          creative_direction: String(aiItem.creativeDirection || '').trim(),
          cta_text: String(aiItem.ctaText || '').trim().slice(0, 140),
          target_date: dateStr,
          suggested_time: suggestedTime,
          timezone,
          scheduled_for: null, // CRITICAL: AI plans NEVER auto-schedule!
          creative_source: 'none', // CRITICAL: creative attachment/generation is strictly optional!
          media_urls: [],
          status: initialStatus,
          created_by: UUID_REGEX.test(actor.id) ? actor.id : null,
        };
      });

      const { data: insertedRows, error: insertErr } = await db
        .from('content_posts')
        .insert(postInserts)
        .select('*');

      if (insertErr || !insertedRows) {
        throw new Error(insertErr?.message || 'Unable to save generated content posts.');
      }

      await Promise.all([
        incrementUsageCounterLive(db, orgId, {
          aiRequests: 1,
          aiTokens: aiResponse.totalTokens || 1500,
        }),
        recordAuditLogDb(db, {
          organizationId: orgId,
          actorUserId: actor.id,
          actorName: actor.fullName,
          action: 'CONTENT_PLAN_GENERATED',
          entityType: 'content_plans',
          entityId: planRow?.id || insertedRows[0]?.id,
          details: `Generated ${insertedRows.length} planned content post(s) for ${startDate} to ${endDate} (not auto-scheduled).`,
        }),
      ]);

      return res.status(201).json({
        plan: planRow ? mapContentPlanRow(planRow) : null,
        posts: insertedRows.map((p: any) =>
          mapContentPostRow(p, ctx.organization?.name || 'Workspace')
        ),
        modelUsed: aiResponse.modelUsed,
      });
    } catch (err) {
      return handleError(res, err, 'Failed to generate multi-day content plan.');
    }
  });

  // ---------------------------------------------------------------------------
  // 3. CONTENT POSTS CRUD, APPROVAL & DATE MOVEMENT
  // ---------------------------------------------------------------------------
  app.get('/api/content/posts', requireAuth, async (req: any, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const db = getDb(req, serviceDb);
      if (!db) return res.status(503).json({ error: 'Database not configured.' });

      const { orgId, error } = resolveTrustedActiveWorkspaceOrgId(req);
      if (error) return res.status(400).json({ error });
      if (!(await assertOrgAccess(req, res, orgId, ['content.read', 'content.write', 'approvals.review', 'org.manage']))) return;

      const { data: orgRow } = await db.from('organizations').select('name').eq('id', orgId).maybeSingle();
      let q = db
        .from('content_posts')
        .select('*')
        .eq('organization_id', orgId)
        .order('target_date', { ascending: true, nullsFirst: false })
        .order('created_at', { ascending: false })
        .limit(200);

      if (typeof req.query?.status === 'string' && ALLOWED_CONTENT_STATUSES.has(req.query.status as ContentPostStatus)) {
        q = q.eq('status', req.query.status);
      }
      const { data: rows, error: listErr } = await q;
      if (listErr) return res.status(400).json({ error: listErr.message });

      return res.json({
        posts: (rows || []).map((r: any) => mapContentPostRow(r, orgRow?.name || 'Workspace')),
      });
    } catch (err) {
      return handleError(res, err, 'Unable to load content posts.');
    }
  });

  app.post('/api/content/posts', requireAuth, async (req: any, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const db = getDb(req, serviceDb);
      if (!db) return res.status(503).json({ error: 'Supabase not configured.' });

      // Backward-compatible: accept trusted header/context, or fall back if tests/legacy UI omit body rule
      const headerOrg = String(req.headers?.['x-organization-id'] || '').trim();
      const bodyOrg = typeof req.body?.organizationId === 'string' ? req.body.organizationId.trim() : '';
      const orgId = headerOrg && headerOrg !== 'all' ? headerOrg : bodyOrg;

      if (!orgId || orgId === 'all' || !UUID_REGEX.test(orgId)) {
        return res.status(400).json({ error: 'Select a specific workspace.' });
      }
      if (headerOrg && bodyOrg && headerOrg.toLowerCase() !== bodyOrg.toLowerCase()) {
        return res.status(400).json({ error: 'Workspace context mismatch.' });
      }
      if (!(await assertOrgAccess(req, res, orgId, ['content.write', 'org.manage']))) return;
      const body = req.body || {};
      const requestedProjectId = typeof body.projectId === 'string' && UUID_REGEX.test(body.projectId) ? body.projectId : null;
      if (body.projectId && !requestedProjectId) return res.status(400).json({ error: 'Invalid project ID.' });
      if (requestedProjectId) {
        const { data: project, error: projectError } = await db.from('dsp_projects').select('id')
          .eq('id', requestedProjectId).eq('organization_id', orgId).maybeSingle();
        if (projectError || !project) return res.status(404).json({ error: 'Project not found in active workspace.' });
      }
      const createCap = await userHasStaffModuleCapability(db, orgId, req.user.id, 'content', 'create', requestedProjectId);
      if (createCap.enforced && !createCap.allowed) return res.status(403).json({ error: 'Your Content Studio assignment does not allow creating posts in this project.' });

      const gate = await checkMutationAllowedAndQuotaLive(db, orgId);
      if (!gate.allowed) {
        return res.status(gate.statusCode).json({
          error: gate.reason,
          upgradeRequired: true,
          upgradePrompt: gate.upgradePrompt,
        });
      }

      const title = String(body.title || '').trim();
      let platform = body.platform as ContentPost['platform'];
      const format = (body.format || 'static') as ContentPost['format'];
      if (!title || !ALLOWED_CONTENT_PLATFORMS.has(platform)) {
        return res.status(400).json({ error: 'Valid title and platform are required.' });
      }
      if (!ALLOWED_CONTENT_FORMATS.has(format)) {
        return res.status(400).json({ error: 'Unsupported content format.' });
      }

      let selectedTargets: SocialChannelTarget[] = [];
      if (Array.isArray(body.targetAccounts) && body.targetAccounts.length > 0) {
        const liveChannels = await fetchConnectedSocialPublishingChannels(db, orgId, fetchImpl);
        const selection = resolveConnectedSocialTargets(body.targetAccounts, liveChannels.channels, format);
        if (selection.error) return res.status(400).json({ error: selection.error });
        selectedTargets = selection.targets;
        platform = selectedTargets[0].platform;
      } else if (Array.isArray(body.targetAccounts) && body.status !== 'draft') {
        return res.status(400).json({ error: 'Select at least one connected social account before sending this post for approval.' });
      }

      const targetDate =
        typeof body.targetDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.targetDate)
          ? body.targetDate
          : typeof body.dayLabel === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.dayLabel)
          ? body.dayLabel
          : null;

      const mediaAssetIds: string[] = Array.isArray(body.mediaAssetIds) ? body.mediaAssetIds.map(String) : [];
      if (format === 'carousel' && mediaAssetIds.length > 0 && (mediaAssetIds.length < 2 || mediaAssetIds.length > 10 || mediaAssetIds.some((id) => !UUID_REGEX.test(id)))) return res.status(400).json({ error: 'A carousel must contain 2–10 valid slide asset IDs in the intended order.' });
      if (format === 'carousel' && mediaAssetIds.length > 0) {
        const { data: slides, error: slidesError } = await db.from('brand_creative_assets')
          .select('id, mime_type, file_name').eq('organization_id', orgId).in('id', mediaAssetIds);
        if (slidesError || !Array.isArray(slides) || slides.length !== mediaAssetIds.length || slides.some((asset: any) => !String(asset.mime_type || '').startsWith('image/'))) {
          return res.status(400).json({ error: 'One or more selected carousel images are unavailable in this workspace.' });
        }
      }
      let mediaAssetId: string | null = null;
      let mediaMimeType: string | null = null;
      let mediaKind: 'image' | 'video' | null = null;
      let mediaFileName: string | null = null;
      let creativeSource: ContentCreativeSource = 'none';
      let mediaUrls: string[] = [];

      if (format === 'carousel' && mediaAssetIds.length > 0) {
        const { data: firstAsset } = await db.from('brand_creative_assets')
          .select('id, mime_type, file_name').eq('id', mediaAssetIds[0]).eq('organization_id', orgId).maybeSingle();
        if (firstAsset) {
          mediaAssetId = firstAsset.id;
          mediaMimeType = firstAsset.mime_type;
          mediaKind = 'image';
          mediaFileName = firstAsset.file_name;
          creativeSource = 'library';
          mediaUrls = mediaAssetIds.map((id) => `/api/content/media/${id}/file`);
        }
      }

      if (typeof body.mediaAssetId === 'string' && UUID_REGEX.test(body.mediaAssetId) && format !== 'carousel') {
        const { data: asset } = await db
          .from('brand_creative_assets')
          .select('id, mime_type, file_name')
          .eq('id', body.mediaAssetId)
          .eq('organization_id', orgId)
          .maybeSingle();
        if (!asset) {
          return res.status(404).json({ error: 'Selected media asset not found in active workspace.' });
        }
        mediaAssetId = asset.id;
        mediaMimeType = asset.mime_type;
        mediaKind = String(asset.mime_type || '').startsWith('video/') ? 'video' : 'image';
        mediaFileName = asset.file_name;
        creativeSource = body.creativeSource === 'uploaded' || body.creativeSource === 'ai_generated' ? body.creativeSource : 'library';
        mediaUrls = [`/api/content/media/${asset.id}/file`];
      }

      const initialStatus: ContentPostStatus =
        body.status === 'draft' ? 'draft' : 'awaiting_approval';
      if (initialStatus !== 'draft' && selectedTargets.length) {
        const mediaError = validatePublishingMediaForTargets({
          channels: selectedTargets,
          format,
          mimeType: mediaMimeType,
          mediaAssetIds,
        });
        if (mediaError) return res.status(400).json({ error: mediaError });
      }
      const tz = isValidIanaTimeZone(String(body.timezone || ''))
        ? String(body.timezone)
        : 'UTC';

      const actor = req.user as UserProfile;
      const { data: post, error: insertErr } = await db
        .from('content_posts')
        .insert({
          organization_id: orgId,
          project_id: requestedProjectId,
          content_plan_id:
            typeof body.contentPlanId === 'string' && UUID_REGEX.test(body.contentPlanId)
              ? body.contentPlanId
              : null,
          platform,
          format,
          title,
          topic: String(body.topic || '').trim(),
          objective: String(body.objective || '').trim(),
          caption: String(body.caption || ''),
          hashtags: buildHashtagsArray(body.hashtags),
          creative_direction: String(body.creativeDirection || '').trim(),
          cta_text: String(body.ctaText || '').trim(),
          target_date: targetDate,
          suggested_time:
            typeof body.suggestedTime === 'string' && /^\d{2}:\d{2}$/.test(body.suggestedTime)
              ? body.suggestedTime
              : '09:00',
          timezone: tz,
          scheduled_for: null,
          creative_source: creativeSource,
          media_asset_id: mediaAssetId,
          media_asset_ids: mediaAssetIds,
          media_urls: mediaUrls,
          media_mime_type: mediaMimeType,
          media_kind: mediaKind,
          media_file_name: mediaFileName,
          target_account_id: selectedTargets[0]?.id || null,
          target_account_label: selectedTargets[0]?.label || null,
          target_accounts: selectedTargets,
          status: initialStatus,
          created_by: UUID_REGEX.test(actor.id) ? actor.id : null,
        })
        .select('*')
        .single();

      if (insertErr || !post) {
        return res.status(400).json({ error: insertErr?.message || 'Failed to save content post.' });
      }

      await recordAuditLogDb(db, {
        organizationId: orgId,
        actorUserId: actor.id,
        actorName: actor.fullName,
        action: 'CONTENT_CREATED',
        entityType: 'content_posts',
        entityId: post.id,
        details: `${post.platform} ${post.format}: ${post.title}`,
      });

      const { data: orgRow } = await db.from('organizations').select('name').eq('id', orgId).maybeSingle();
      return res.status(201).json(mapContentPostRow(post, orgRow?.name || 'Workspace'));
    } catch (err) {
      return handleError(res, err, 'Failed to create content post.');
    }
  });

  app.patch('/api/content/posts/:id', requireAuth, async (req: any, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const db = getDb(req, serviceDb);
      if (!db) return res.status(503).json({ error: 'Database not configured.' });

      const { orgId, error } = resolveTrustedActiveWorkspaceOrgId(req);
      if (error) return res.status(400).json({ error });
      if (!(await assertOrgAccess(req, res, orgId, ['content.write', 'approvals.review', 'org.manage']))) return;
      const postId = String(req.params.id || '');
      if (!UUID_REGEX.test(postId)) return res.status(400).json({ error: 'Invalid post ID.' });

      const { data: existing } = await db
        .from('content_posts')
        .select('*')
        .eq('id', postId)
        .eq('organization_id', orgId)
        .maybeSingle();

      if (!existing) return res.status(404).json({ error: 'Content post not found in active workspace.' });
      const editCap = await userHasStaffModuleCapability(db, orgId, req.user.id, 'content', 'edit', existing.project_id || null);
      if (editCap.enforced && !editCap.allowed) return res.status(403).json({ error: 'Your Content Studio assignment does not allow editing this project.' });
      if (existing.status === 'published') {
        return res.status(409).json({ error: 'Already published posts cannot be modified.' });
      }

      const body = req.body || {};
      const patch: Record<string, any> = {
        updated_at: new Date().toISOString(),
      };

      if (body.title !== undefined) {
        const t = String(body.title || '').trim();
        if (!t) return res.status(400).json({ error: 'Post title cannot be empty.' });
        patch.title = t.slice(0, 180);
      }
      if (body.platform !== undefined) {
        if (!ALLOWED_CONTENT_PLATFORMS.has(body.platform)) {
          return res.status(400).json({ error: 'Invalid social platform.' });
        }
        patch.platform = body.platform;
      }
      if (body.format !== undefined) {
        if (!ALLOWED_CONTENT_FORMATS.has(body.format)) {
          return res.status(400).json({ error: 'Invalid content format.' });
        }
        patch.format = body.format;
      }
      if (body.topic !== undefined) patch.topic = String(body.topic || '').trim();
      if (body.objective !== undefined) patch.objective = String(body.objective || '').trim();
      if (body.caption !== undefined) patch.caption = String(body.caption || '');
      if (body.hashtags !== undefined) patch.hashtags = buildHashtagsArray(body.hashtags);
      if (body.creativeDirection !== undefined) patch.creative_direction = String(body.creativeDirection || '').trim();
      if (body.ctaText !== undefined) patch.cta_text = String(body.ctaText || '').trim();

      if (body.targetDate !== undefined) {
        if (body.targetDate === null || body.targetDate === '') {
          patch.target_date = null;
        } else if (/^\d{4}-\d{2}-\d{2}$/.test(String(body.targetDate))) {
          patch.target_date = String(body.targetDate);
          if (existing.status === 'scheduled' && existing.scheduled_for) {
            const tz = isValidIanaTimeZone(String(body.timezone || existing.timezone || 'UTC'))
              ? String(body.timezone || existing.timezone || 'UTC')
              : 'UTC';
            const localTime = utcIsoToLocalParts(existing.scheduled_for, tz).time || existing.suggested_time || '09:00';
            patch.scheduled_for = localDateTimeToUtcIso(patch.target_date, localTime, tz);
            patch.idempotency_key = null;
          }
        } else {
          return res.status(400).json({ error: 'targetDate must use YYYY-MM-DD format.' });
        }
      }
      if (body.suggestedTime !== undefined) {
        patch.suggested_time =
          body.suggestedTime && /^\d{2}:\d{2}$/.test(String(body.suggestedTime))
            ? String(body.suggestedTime)
            : null;
      }
      if (body.timezone !== undefined && isValidIanaTimeZone(String(body.timezone))) {
        patch.timezone = String(body.timezone);
      }

      if (body.status !== undefined && (body.status === 'draft' || body.status === 'awaiting_approval')) {
        patch.status = body.status;
      }

      if (body.mediaAssetIds !== undefined) {
        if (!Array.isArray(body.mediaAssetIds) || body.mediaAssetIds.length < 2 || body.mediaAssetIds.length > 10 || body.mediaAssetIds.some((id: any) => typeof id !== 'string' || !UUID_REGEX.test(id))) return res.status(400).json({ error: 'A carousel must contain 2–10 valid slide asset IDs in order.' });
        const { data: slideAssets, error: slideError } = await db.from('brand_creative_assets').select('id, mime_type').eq('organization_id', orgId).in('id', body.mediaAssetIds);
        if (slideError || !Array.isArray(slideAssets) || slideAssets.length !== body.mediaAssetIds.length || slideAssets.some((asset: any) => !String(asset.mime_type || '').startsWith('image/'))) return res.status(400).json({ error: 'Every carousel slide must be an existing image in this workspace.' });
        const { data: firstSlide } = await db.from('brand_creative_assets')
          .select('id, mime_type, file_name')
          .eq('id', body.mediaAssetIds[0])
          .eq('organization_id', orgId)
          .maybeSingle();
        if (!firstSlide) return res.status(404).json({ error: 'First carousel slide is unavailable in this workspace.' });
        patch.media_asset_ids = body.mediaAssetIds;
        patch.media_asset_id = firstSlide.id;
        patch.media_urls = body.mediaAssetIds.map((id: string) => `/api/content/media/${id}/file`);
        patch.media_mime_type = firstSlide.mime_type;
        patch.media_kind = 'image';
        patch.media_file_name = firstSlide.file_name;
        patch.creative_source = 'library';
      }

      if (body.targetAccounts !== undefined) {
        if (!Array.isArray(body.targetAccounts)) return res.status(400).json({ error: 'Publishing account selection must be a list.' });
        if (body.targetAccounts.length === 0) {
          if (body.status !== 'draft' && existing.status !== 'draft') {
            return res.status(400).json({ error: 'Select at least one connected social account before saving this post.' });
          }
          patch.target_accounts = [];
          patch.target_account_id = null;
          patch.target_account_label = null;
        } else {
          const liveChannels = await fetchConnectedSocialPublishingChannels(db, orgId, fetchImpl);
          const currentFormat = (patch.format || existing.format) as ContentPost['format'];
          const selection = resolveConnectedSocialTargets(body.targetAccounts, liveChannels.channels, currentFormat);
          if (selection.error) return res.status(400).json({ error: selection.error });
          patch.target_accounts = selection.targets;
          patch.target_account_id = selection.targets[0].id;
          patch.target_account_label = selection.targets[0].label;
          patch.platform = selection.targets[0].platform;
        }
      }

      let previousMediaToCleanup: string | null = null;
      let nextMediaId: string | null = existing.media_asset_id || null;
      let platformWarnings: string[] = [];

      if (body.removeCreative === true || body.creativeSource === 'none' || body.mediaAssetId === null) {
        previousMediaToCleanup = existing.media_asset_id || null;
        nextMediaId = null;
        patch.creative_source = 'none';
        patch.media_asset_id = null;
        patch.media_asset_ids = [];
        patch.media_urls = [];
        patch.media_mime_type = null;
        patch.media_kind = null;
        patch.media_file_name = null;
      } else if (typeof body.mediaAssetId === 'string') {
        if (!UUID_REGEX.test(body.mediaAssetId)) {
          return res.status(400).json({ error: 'Invalid media asset ID.' });
        }
        const { data: asset } = await db
          .from('brand_creative_assets')
          .select('id, mime_type, file_name, aspect_ratio')
          .eq('id', body.mediaAssetId)
          .eq('organization_id', orgId)
          .maybeSingle();

        if (!asset) {
          return res.status(404).json({ error: 'Selected media asset does not belong to this workspace.' });
        }

        previousMediaToCleanup = existing.media_asset_id || null;
        nextMediaId = asset.id;
        const kind = String(asset.mime_type || '').startsWith('video/') ? 'video' : 'image';
        patch.creative_source =
          body.creativeSource === 'uploaded' || body.creativeSource === 'ai_generated'
            ? body.creativeSource
            : 'library';
        patch.media_asset_id = asset.id;
        patch.media_asset_ids = [];
        patch.media_urls = [`/api/content/media/${asset.id}/file`];
        patch.media_mime_type = asset.mime_type;
        patch.media_kind = kind;
        patch.media_file_name = asset.file_name;

        platformWarnings = validateMediaForPlatform({
          platform: (patch.platform || existing.platform) as ContentPost['platform'],
          format: (patch.format || existing.format) as ContentPost['format'],
          mimeType: asset.mime_type,
          aspectRatio: asset.aspect_ratio,
        });
      }

            const nextStatus = (patch.status || existing.status) as ContentPostStatus;
      const nextTargets = Array.isArray(patch.target_accounts)
        ? patch.target_accounts as SocialChannelTarget[]
        : Array.isArray(existing.target_accounts)
          ? existing.target_accounts as SocialChannelTarget[]
          : [];
      if (nextStatus !== 'draft' && nextTargets.length) {
        const mediaError = validatePublishingMediaForTargets({
          channels: nextTargets,
          format: (patch.format || existing.format) as ContentPost['format'],
          mimeType: patch.media_mime_type !== undefined ? patch.media_mime_type : existing.media_mime_type,
          mediaAssetIds: Array.isArray(patch.media_asset_ids)
            ? patch.media_asset_ids.map(String)
            : Array.isArray(existing.media_asset_ids)
              ? existing.media_asset_ids.map(String)
              : [],
        });
        if (mediaError) return res.status(400).json({ error: mediaError });
      }

const { data: updated, error: updateErr } = await db
        .from('content_posts')
        .update(patch)
        .eq('id', postId)
        .eq('organization_id', orgId)
        .select('*')
        .single();

      if (updateErr || !updated) {
        return res.status(400).json({ error: updateErr?.message || 'Unable to update content post.' });
      }

      const actor = req.user as UserProfile;
      if (previousMediaToCleanup) {
        await cleanupOrphanContentMediaAsset(db, orgId, previousMediaToCleanup, nextMediaId, actor);
      }

      const { data: orgRow } = await db.from('organizations').select('name').eq('id', orgId).maybeSingle();
      return res.json({
        post: mapContentPostRow(updated, orgRow?.name || 'Workspace'),
        platformWarnings,
      });
    } catch (err) {
      return handleError(res, err, 'Failed to update content post.');
    }
  });

  app.post('/api/content/posts/:id/approve', requireAuth, async (req: any, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const db = getDb(req, serviceDb);
      if (!db) return res.status(503).json({ error: 'Database not configured.' });

      const { orgId, error } = resolveTrustedActiveWorkspaceOrgId(req);
      if (error) return res.status(400).json({ error });
      if (!(await assertOrgAccess(req, res, orgId, ['content.write', 'approvals.review', 'org.manage']))) return;
      const postId = String(req.params.id || '');
      if (!UUID_REGEX.test(postId)) return res.status(400).json({ error: 'Invalid post ID.' });

      const { data: existing } = await db
        .from('content_posts')
        .select('*')
        .eq('id', postId)
        .eq('organization_id', orgId)
        .maybeSingle();
      if (!existing) return res.status(404).json({ error: 'Content post not found in active workspace.' });
      const approveCap = await userHasStaffModuleCapability(db, orgId, req.user.id, 'content', 'approve', existing.project_id || null);
      if (approveCap.enforced && !approveCap.allowed) return res.status(403).json({ error: 'Your Content Studio assignment does not allow approving this project.' });
      if (existing.status === 'published') {
        return res.status(409).json({ error: 'Post is already published.' });
      }

      const actor = req.user as UserProfile;
      const now = new Date().toISOString();
      const { data: updated, error: updErr } = await db
        .from('content_posts')
        .update({
          status: 'approved',
          approved_by: UUID_REGEX.test(actor.id) ? actor.id : null,
          approved_at: now,
          updated_at: now,
        })
        .eq('id', postId)
        .eq('organization_id', orgId)
        .select('*')
        .single();

      if (updErr || !updated) return res.status(400).json({ error: updErr?.message || 'Approval failed.' });

      await recordAuditLogDb(db, {
        organizationId: orgId,
        actorUserId: actor.id,
        actorName: actor.fullName,
        action: 'CONTENT_APPROVED',
        entityType: 'content_posts',
        entityId: postId,
        details: `Approved post "${updated.title}".`,
      });

      const { data: orgRow } = await db.from('organizations').select('name').eq('id', orgId).maybeSingle();
      return res.json(mapContentPostRow(updated, orgRow?.name || 'Workspace'));
    } catch (err) {
      return handleError(res, err, 'Failed to approve content post.');
    }
  });

  app.post('/api/content/posts/batch-approve', requireAuth, async (req: any, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const db = getDb(req, serviceDb);
      if (!db) return res.status(503).json({ error: 'Database not configured.' });

      const { orgId, error } = resolveTrustedActiveWorkspaceOrgId(req);
      if (error) return res.status(400).json({ error });
      if (!(await assertOrgAccess(req, res, orgId, ['content.write', 'approvals.review', 'org.manage']))) return;
      const rawIds = Array.isArray(req.body?.postIds) ? req.body.postIds : [];
      const postIds = rawIds.filter((id: any) => typeof id === 'string' && UUID_REGEX.test(id));
      if (postIds.length === 0) {
        return res.status(400).json({ error: 'Select at least one post to approve.' });
      }

      const { data: candidatePosts, error: candidateError } = await db.from('content_posts')
        .select('id, project_id').eq('organization_id', orgId).in('id', postIds)
        .in('status', ['draft', 'awaiting_approval']);
      if (candidateError) return res.status(400).json({ error: candidateError.message });
      const permittedIds: string[] = [];
      for (const post of candidatePosts || []) {
        const cap = await userHasStaffModuleCapability(db, orgId, req.user.id, 'content', 'approve', post.project_id || null);
        if (!cap.enforced || cap.allowed) permittedIds.push(post.id);
      }
      if (permittedIds.length !== postIds.length) {
        return res.status(403).json({ error: 'You do not have approval access to every selected project. No posts were changed.' });
      }

      const actor = req.user as UserProfile;
      const now = new Date().toISOString();
      const { data: updatedRows, error: updErr } = await db
        .from('content_posts')
        .update({
          status: 'approved',
          approved_by: UUID_REGEX.test(actor.id) ? actor.id : null,
          approved_at: now,
          updated_at: now,
        })
        .eq('organization_id', orgId)
        .in('id', permittedIds)
        .in('status', ['draft', 'awaiting_approval'])
        .select('*');

      if (updErr) return res.status(400).json({ error: updErr.message || 'Batch approval failed.' });

      await recordAuditLogDb(db, {
        organizationId: orgId,
        actorUserId: actor.id,
        actorName: actor.fullName,
        action: 'CONTENT_BATCH_APPROVED',
        entityType: 'content_posts',
        entityId: postIds[0],
        details: `Batch approved ${(updatedRows || []).length} content post(s).`,
      });

      const { data: orgRow } = await db.from('organizations').select('name').eq('id', orgId).maybeSingle();
      return res.json({
        approvedCount: (updatedRows || []).length,
        posts: (updatedRows || []).map((p: any) => mapContentPostRow(p, orgRow?.name || 'Workspace')),
      });
    } catch (err) {
      return handleError(res, err, 'Batch approval failed.');
    }
  });

  app.delete('/api/content/posts/:id', requireAuth, async (req: any, res) => {
    try {
      const db = getDb(req, serviceDb);
      if (!db) return res.status(503).json({ error: 'Database not configured.' });

      const { orgId, error } = resolveTrustedActiveWorkspaceOrgId(req);
      if (error) return res.status(400).json({ error });
      if (!(await assertOrgAccess(req, res, orgId, ['content.write', 'org.manage']))) return;
      const postId = String(req.params.id || '');
      if (!UUID_REGEX.test(postId)) return res.status(400).json({ error: 'Invalid post ID.' });

      const { data: existing } = await db
        .from('content_posts')
        .select('id, title, media_asset_id, project_id')
        .eq('id', postId)
        .eq('organization_id', orgId)
        .maybeSingle();
      if (!existing) return res.status(404).json({ error: 'Content post not found.' });
      const deleteCap = await userHasStaffModuleCapability(db, orgId, req.user.id, 'content', 'delete', existing.project_id || null);
      if (deleteCap.enforced && !deleteCap.allowed) return res.status(403).json({ error: 'Your Content Studio assignment does not allow deleting this project.' });

      const { error: delErr } = await db
        .from('content_posts')
        .delete()
        .eq('id', postId)
        .eq('organization_id', orgId);
      if (delErr) return res.status(400).json({ error: delErr.message });

      const actor = req.user as UserProfile;
      await cleanupOrphanContentMediaAsset(db, orgId, existing.media_asset_id, null, actor);

      await recordAuditLogDb(db, {
        organizationId: orgId,
        actorUserId: actor.id,
        actorName: actor.fullName,
        action: 'CONTENT_DELETED',
        entityType: 'content_posts',
        entityId: postId,
        details: `Deleted post "${existing.title}".`,
      });

      return res.json({ deleted: true, id: postId });
    } catch (err) {
      return handleError(res, err, 'Unable to delete content post.');
    }
  });

  // ---------------------------------------------------------------------------
  // 4. OPTIONAL CREATIVE WORKFLOWS: UPLOAD IMAGE/VIDEO, PICK EXISTING, OR AI IMAGE
  // ---------------------------------------------------------------------------
  app.get('/api/content/media-library', requireAuth, async (req: any, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const db = getDb(req, serviceDb);
      if (!db) return res.status(503).json({ error: 'Database not configured.' });

      const { orgId, error } = resolveTrustedActiveWorkspaceOrgId(req);
      if (error) return res.status(400).json({ error });
      if (!(await assertOrgAccess(req, res, orgId, ['content.read', 'content.write', 'approvals.review', 'org.manage']))) return;

      const assets = await listBrandAssetsDb(db, orgId);
      return res.json({
        assets: assets.map((a) => ({
          ...a,
          fileUrl: `/api/content/media/${a.id}/file`,
        })),
      });
    } catch (err) {
      return handleError(res, err, 'Unable to load workspace media library.');
    }
  });

  app.post('/api/content/media/migrate-legacy-to-r2', requireAuth, async (req: any, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const db = getDb(req, serviceDb);
      if (!db) return res.status(503).json({ error: 'Database not configured.' });
      const { orgId, error } = resolveTrustedActiveWorkspaceOrgId(req);
      if (error) return res.status(400).json({ error });
      if (!(await assertOrgAccess(req, res, orgId, 'org.manage'))) return;
      if (!isR2Configured()) return res.status(503).json({ error: 'Media storage is not configured.' });
      const { data: rows, error: listError } = await db.from('brand_creative_assets')
        .select('id,storage_bucket,storage_path,mime_type,file_name')
        .eq('organization_id', orgId).order('created_at', { ascending: true }).limit(1000);
      if (listError) throw new Error('Unable to list workspace media assets for migration.');
      const legacy = (rows || []).filter((row: any) => row.storage_bucket !== R2_STORAGE_BUCKET);
      const results: Array<{ assetId: string; status: 'migrated' | 'failed'; message?: string }> = [];
      for (const row of legacy) {
        let destination = '';
        try {
          const loaded = await loadAssetBinaryForOrgDb(db, orgId, row.id);
          if (!loaded?.buffer?.length) throw new Error('Original media could not be read from its existing storage.');
          const mime = loaded.asset.mimeType || row.mime_type || 'application/octet-stream';
          const extension = mime.includes('video') ? 'mp4' : mime.includes('png') ? 'png' : mime.includes('jpeg') ? 'jpg' : mime.includes('webp') ? 'webp' : 'bin';
          destination = `${orgId}/migrated-assets/${row.id}.${extension}`;
          await putR2Object(destination, loaded.buffer, mime);
          const { error: updateError } = await db.from('brand_creative_assets').update({
            storage_bucket: R2_STORAGE_BUCKET, storage_path: destination,
            binary_data_base64: null, updated_at: new Date().toISOString(),
          }).eq('id', row.id).eq('organization_id', orgId);
          if (updateError) {
            await deleteR2Object(destination).catch(() => {});
            throw new Error('R2 copy succeeded but the media record could not be updated.');
          }
          results.push({ assetId: row.id, status: 'migrated' });
        } catch (assetError: any) {
          results.push({ assetId: row.id, status: 'failed', message: String(assetError?.message || 'Migration failed.').slice(0, 300) });
        }
      }
      return res.json({
        totalLegacyAssets: legacy.length,
        migrated: results.filter((item) => item.status === 'migrated').length,
        failed: results.filter((item) => item.status === 'failed').length,
        results,
        legacyObjectsPreserved: true,
      });
    } catch (err: any) {
      return handleError(res, err, 'Unable to migrate legacy workspace media to the configured storage provider.');
    }
  });

  const R2_VIDEO_PART_SIZE = 8 * 1024 * 1024;

  app.post('/api/content/media/upload/init', requireAuth, async (req: any, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const db = getDb(req, serviceDb);
      if (!db) return res.status(503).json({ error: 'Database not configured.' });
      const { orgId, error } = resolveTrustedActiveWorkspaceOrgId(req);
      if (error) return res.status(400).json({ error });
      if (!(await assertOrgAccess(req, res, orgId, ['content.write', 'org.manage']))) return;
      if (!(await enforceContentUploadRateLimit(
        serviceDb, req, res, orgId, 'init', 600, 5,
        'Too many video upload sessions were started. Please wait before starting another upload.'
      ))) return;
      if (!isR2Configured()) return res.status(503).json({ error: 'Media storage is not configured for resumable video uploads.' });
      const { postId, fileName, mimeType, fileSizeBytes, saveToLibrary } = req.body || {};
      const size = Number(fileSizeBytes);
      const allowedTypes = new Set(['video/mp4', 'video/quicktime', 'video/webm']);
      if (!Number.isSafeInteger(size) || size < 1 || size > 500 * 1024 * 1024) {
        return res.status(413).json({ error: 'Video must be no larger than 500 MB.' });
      }
      if (!allowedTypes.has(String(mimeType || '').toLowerCase())) {
        return res.status(415).json({ error: 'Unsupported video format. Use MP4, MOV or WebM.' });
      }
      if (postId && !UUID_REGEX.test(String(postId))) return res.status(400).json({ error: 'Invalid post ID.' });
      if (postId) {
        const { data: post } = await db.from('content_posts').select('id')
          .eq('id', String(postId)).eq('organization_id', orgId).maybeSingle();
        if (!post) return res.status(404).json({ error: 'Content post not found in active workspace.' });
      }
      const sizeMb = Math.max(0.01, size / (1024 * 1024));
      const gate = await checkMutationAllowedAndQuotaLive(db, orgId, 'storage_mb', sizeMb);
      if (!gate.allowed) return res.status(gate.statusCode).json({
        error: gate.reason, upgradeRequired: true, quota: gate.upgradePrompt,
      });
      const actor = req.user as UserProfile;
      const { count: openUploads, error: openUploadsError } = await db
        .from('content_media_upload_sessions')
        .select('id', { count: 'exact', head: true })
        .eq('organization_id', orgId)
        .eq('created_by', actor.id)
        .eq('status', 'uploading')
        .gt('expires_at', new Date().toISOString());
      if (openUploadsError) throw new Error('Unable to verify existing upload sessions. Please retry.');
      if ((openUploads || 0) >= 3) {
        return res.status(409).json({ error: 'You already have three video uploads in progress. Finish or cancel one before starting another.' });
      }
      const uploadId = crypto.randomUUID();
      const safeName = String(fileName || 'video').replace(/[^a-zA-Z0-9._-]+/g, '_').slice(-120) || 'video';
      const storagePath = `${orgId}/video/${uploadId}_${safeName}`;
      const r2UploadId = await createR2MultipartUpload(storagePath, String(mimeType).toLowerCase());
      const { error: insertErr } = await db.from('content_media_upload_sessions').insert({
        id: uploadId, organization_id: orgId, post_id: postId || null,
        created_by: actor.id, file_name: safeName, mime_type: String(mimeType).toLowerCase(),
        expected_size_bytes: size, storage_bucket: R2_STORAGE_BUCKET, storage_path: storagePath,
        r2_upload_id: r2UploadId, save_to_library: saveToLibrary !== false, status: 'uploading',
      });
      if (insertErr) {
        await abortR2MultipartUpload(storagePath, r2UploadId).catch(() => {});
        throw new Error(insertErr.message || 'Unable to create upload session.');
      }
      return res.status(201).json({
        uploadId, storagePath, bucket: R2_STORAGE_BUCKET, partSizeBytes: R2_VIDEO_PART_SIZE,
        totalParts: Math.ceil(size / R2_VIDEO_PART_SIZE),
      });
    } catch (err: any) {
      return handleError(res, err, 'Unable to initialise the video upload.');
    }
  });

  app.post('/api/content/media/upload/part-url', requireAuth, async (req: any, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const db = getDb(req, serviceDb);
      if (!db) return res.status(503).json({ error: 'Database not configured.' });
      const { orgId, error } = resolveTrustedActiveWorkspaceOrgId(req);
      if (error) return res.status(400).json({ error });
      if (!(await assertOrgAccess(req, res, orgId, ['content.write', 'org.manage']))) return;
      const uploadId = String(req.body?.uploadId || '');
      const partNumber = Number(req.body?.partNumber);
      if (!UUID_REGEX.test(uploadId)) return res.status(400).json({ error: 'Invalid upload session.' });
      const { data: session, error: sessionError } = await db.from('content_media_upload_sessions')
        .select('id,storage_path,r2_upload_id,expected_size_bytes,status')
        .eq('id', uploadId).eq('organization_id', orgId).maybeSingle();
      if (sessionError || !session || session.status !== 'uploading' || !session.r2_upload_id) {
        return res.status(404).json({ error: 'Active media upload session was not found.' });
      }
      if (!(await enforceContentUploadRateLimit(
        serviceDb, req, res, orgId, `part:${uploadId}`, 600, 120,
        'Too many upload-part links were requested. Please wait before retrying the upload.'
      ))) return;
      const totalParts = Math.ceil(Number(session.expected_size_bytes) / R2_VIDEO_PART_SIZE);
      if (!Number.isInteger(partNumber) || partNumber < 1 || partNumber > totalParts) {
        return res.status(400).json({ error: 'Invalid video upload part number.' });
      }
      const url = await signR2UploadPart(session.storage_path, session.r2_upload_id, partNumber, 900);
      return res.json({ url, partNumber, expiresIn: 900 });
    } catch (err: any) {
      return handleError(res, err, 'Unable to authorize this video upload part.');
    }
  });

  app.post('/api/content/media/upload/abort', requireAuth, async (req: any, res) => {
    const db = getDb(req, serviceDb);
    if (!db) return res.status(503).json({ error: 'Database not configured.' });
    const { orgId, error } = resolveTrustedActiveWorkspaceOrgId(req);
    if (error) return res.status(400).json({ error });
    if (!(await assertOrgAccess(req, res, orgId, ['content.write', 'org.manage']))) return;
    const uploadId = String(req.body?.uploadId || '');
    if (!UUID_REGEX.test(uploadId)) return res.status(400).json({ error: 'Invalid upload session.' });
    if (!(await enforceContentUploadRateLimit(
      serviceDb, req, res, orgId, 'abort', 600, 20,
      'Too many upload cancellation requests. Please wait before trying again.'
    ))) return;
    const { data: session } = await db.from('content_media_upload_sessions')
      .select('id,storage_path,r2_upload_id,status').eq('id', uploadId).eq('organization_id', orgId).maybeSingle();
    if (!session) return res.json({ aborted: true });
    if (session.r2_upload_id && session.status === 'uploading') {
      await abortR2MultipartUpload(session.storage_path, session.r2_upload_id).catch(() => {});
      await db.from('content_media_upload_sessions').update({ status: 'failed' }).eq('id', uploadId).eq('organization_id', orgId);
    }
    return res.json({ aborted: true });
  });

  app.post('/api/content/media/upload/finalize', requireAuth, async (req: any, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const db = getDb(req, serviceDb);
      if (!db) return res.status(503).json({ error: 'Database not configured.' });
      const { orgId, error } = resolveTrustedActiveWorkspaceOrgId(req);
      if (error) return res.status(400).json({ error });
      if (!(await assertOrgAccess(req, res, orgId, ['content.write', 'org.manage']))) return;
      if (!(await enforceContentUploadRateLimit(
        serviceDb, req, res, orgId, 'finalize', 600, 10,
        'Too many media finalization attempts. Please wait before trying again.'
      ))) return;
      const uploadId = String(req.body?.uploadId || '');
      if (!UUID_REGEX.test(uploadId)) return res.status(400).json({ error: 'Invalid upload session.' });
      const { data: session, error: sessionErr } = await db.from('content_media_upload_sessions')
        .select('*').eq('id', uploadId).eq('organization_id', orgId).eq('status', 'uploading').maybeSingle();
      if (sessionErr || !session || !session.r2_upload_id) return res.status(404).json({ error: 'Active media upload session not found. Please restart the video upload.' });
      if (new Date(session.expires_at).getTime() < Date.now()) return res.status(410).json({ error: 'Upload session expired. Please upload again.' });
      const expectedParts = Math.ceil(Number(session.expected_size_bytes) / R2_VIDEO_PART_SIZE);
      const submitted = Array.isArray(req.body?.parts) ? req.body.parts : [];
      if (submitted.length !== expectedParts) return res.status(409).json({ error: 'Video upload is incomplete. Upload every part before finalizing.' });
      const parts = submitted.map((part: any) => ({ PartNumber: Number(part.PartNumber), ETag: String(part.ETag || '') }))
        .sort((a: any, b: any) => a.PartNumber - b.PartNumber);
      if (parts.some((part: any, index: number) => part.PartNumber !== index + 1 || !/^".+"$/.test(part.ETag))) {
        return res.status(400).json({ error: 'Video upload parts are invalid. Restart the upload and try again.' });
      }
      await completeR2MultipartUpload(session.storage_path, session.r2_upload_id, parts);
      const storedObject = await headR2Object(session.storage_path);
      const actualSize = Number(storedObject.ContentLength || 0);
      if (!actualSize || actualSize !== Number(session.expected_size_bytes)) {
        await deleteR2Object(session.storage_path).catch(() => {});
        await db.from('content_media_upload_sessions').update({ status: 'failed' }).eq('id', uploadId).eq('organization_id', orgId);
        return res.status(409).json({ error: 'Uploaded file size does not match the upload request. Please retry.' });
      }

      // Inspect the actual object header, not the browser-supplied MIME label.
      // Only a small range is read so 500 MB uploads are not buffered in Vercel.
      let detectedMime: string | null = null;
      try {
        const fileHeader = await getR2ObjectRange(session.storage_path, 4096);
        detectedMime = detectMagicMimeType(fileHeader);
        if (detectedMime !== String(session.mime_type || '').toLowerCase()) {
          const invalidFile: any = new Error('Uploaded video signature does not match the selected file format. Please upload a valid MP4, MOV or WebM file.');
          invalidFile.status = 415;
          throw invalidFile;
        }
        await scanStoredObject(session.storage_path, detectedMime);
      } catch (scanError) {
        await deleteR2Object(session.storage_path).catch(() => {});
        await db.from('content_media_upload_sessions').update({ status: 'failed' }).eq('id', uploadId).eq('organization_id', orgId);
        throw scanError;
      }

      const actor = req.user as UserProfile;
      const assetId = crypto.randomUUID();
      const assetPath = session.storage_path;
      const sizeMb = Math.max(0.1, Number((actualSize / (1024 * 1024)).toFixed(2)));
      const row = {
        id: assetId, organization_id: orgId, asset_role: 'video',
        category: session.save_to_library ? 'content_library' : 'content_post_upload',
        tags: ['content_studio'], title: String(session.file_name).slice(0, 180),
        file_name: String(session.file_name), mime_type: session.mime_type, file_size_bytes: actualSize,
        storage_bucket: R2_STORAGE_BUCKET, storage_path: assetPath,
        binary_data_base64: null, approval_status: 'approved', created_by: actor.id,
      };
      const { data: assetRow, error: assetErr } = await db.from('brand_creative_assets').insert(row).select('*').single();
      if (assetErr || !assetRow) throw new Error(assetErr?.message || 'Unable to save media metadata.');
      let updatedPost: ContentPost | null = null;
      let platformWarnings: string[] = [];
      if (session.post_id) {
        const { data: post } = await db.from('content_posts').select('*')
          .eq('id', session.post_id).eq('organization_id', orgId).maybeSingle();
        if (post) {
          const previousAssetId = post.media_asset_id || null;
          const fileUrl = `/api/content/media/${assetId}/file`;
          const { data: patched, error: patchErr } = await db.from('content_posts').update({
            creative_source: 'uploaded', media_asset_id: assetId, media_urls: [fileUrl],
            media_mime_type: session.mime_type, media_kind: 'video',
            media_file_name: session.file_name, updated_at: new Date().toISOString(),
          }).eq('id', post.id).eq('organization_id', orgId).select('*').single();
          if (patchErr || !patched) throw new Error(patchErr?.message || 'Video saved but could not attach to post.');
          await cleanupOrphanContentMediaAsset(db, orgId, previousAssetId, assetId, actor);
          platformWarnings = validateMediaForPlatform({ platform: post.platform, format: post.format, mimeType: session.mime_type, aspectRatio: null });
          const { data: orgRow } = await db.from('organizations').select('name').eq('id', orgId).maybeSingle();
          updatedPost = mapContentPostRow(patched, orgRow?.name || 'Workspace');
        }
      }
      await incrementUsageCounterLive(db, orgId, { storageMb: sizeMb });
      await db.from('content_media_upload_sessions').update({ status: 'finalized', finalized_asset_id: assetId }).eq('id', uploadId);
      const asset = {
        id: assetRow.id, organizationId: orgId, campaignBlueprintId: null, creativeId: null,
        assetRole: 'video', category: assetRow.category, tags: assetRow.tags || [],
        title: assetRow.title, fileName: session.file_name, mimeType: session.mime_type,
        fileSizeBytes: actualSize, width: null, height: null, aspectRatio: null,
        storagePath: assetPath, fileUrl: `/api/content/media/${assetId}/file`,
        generationPrompt: null, creativeSpec: null, referenceAssetIds: [],
        generationProvider: null, generationModel: null, parentAssetId: null,
        versionNumber: 1, approvalStatus: 'approved', reviewNotes: null, approvedBy: null,
        approvedAt: null, createdBy: actor.id, createdAt: assetRow.created_at, updatedAt: assetRow.updated_at,
      };
      return res.status(201).json({ asset, post: updatedPost, platformWarnings });
    } catch (err: any) {
      return handleError(res, err, 'Unable to finalise the video upload.');
    }
  });

  app.post('/api/content/media/upload', requireAuth, async (req: any, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const db = getDb(req, serviceDb);
      if (!db) return res.status(503).json({ error: 'Database not configured.' });

      const { orgId, error } = resolveTrustedActiveWorkspaceOrgId(req);
      if (error) return res.status(400).json({ error });
      if (!(await assertOrgAccess(req, res, orgId, ['content.write', 'org.manage']))) return;
      if (!(await enforceContentUploadRateLimit(
        serviceDb, req, res, orgId, 'direct', 600, 10,
        'Too many direct media uploads. Please wait before uploading more files.'
      ))) return;

      const { postId, title, fileName, mimeType, dataBase64, saveToLibrary } = req.body || {};
      if (!dataBase64 || typeof dataBase64 !== 'string') {
        return res.status(400).json({ error: 'Media file data (dataBase64) is required.' });
      }
      const estimatedUploadMb = Math.max(0.01, (dataBase64.length * 0.75) / (1024 * 1024));
      const uploadStorageGate = await checkMutationAllowedAndQuotaLive(db, orgId, 'storage_mb', estimatedUploadMb);
      if (!uploadStorageGate.allowed) return res.status(uploadStorageGate.statusCode).json({
        error: uploadStorageGate.reason, upgradeRequired: true, quota: uploadStorageGate.upgradePrompt,
      });

      let existingPost: any = null;
      if (postId !== undefined && postId !== null) {
        if (!UUID_REGEX.test(String(postId))) {
          return res.status(400).json({ error: 'Invalid post ID.' });
        }
        const { data: foundPost } = await db
          .from('content_posts')
          .select('*')
          .eq('id', String(postId))
          .eq('organization_id', orgId)
          .maybeSingle();
        if (!foundPost) {
          return res.status(404).json({ error: 'Content post not found in active workspace.' });
        }
        existingPost = foundPost;
      }

      const actor = req.user as UserProfile;
      const isVideoHint = String(mimeType || '').startsWith('video/') || String(dataBase64).startsWith('data:video/');
      const category = saveToLibrary ? 'content_library' : 'content_post_upload';

      const stored = await storeBrandAssetDb(db, {
        organizationId: orgId,
        actor,
        title: String(title || existingPost?.title || fileName || 'Content Media').trim().slice(0, 180),
        assetRole: isVideoHint ? 'video' : 'supporting_media',
        category,
        tags: ['content_studio'],
        fileName: fileName ? String(fileName) : undefined,
        mimeTypeHint: mimeType ? String(mimeType) : undefined,
        dataBase64,
        approvalStatus: 'approved',
      });

      const mediaKind: 'image' | 'video' = stored.mimeType.startsWith('video/') ? 'video' : 'image';
      const fileUrl = `/api/content/media/${stored.id}/file`;
      let updatedPost: ContentPost | null = null;
      let platformWarnings: string[] = [];

      if (existingPost) {
        const previousAssetId = existingPost.media_asset_id || null;
        const { data: patchedRow, error: patchErr } = await db
          .from('content_posts')
          .update({
            creative_source: 'uploaded',
            media_asset_id: stored.id,
            media_urls: [fileUrl],
            media_mime_type: stored.mimeType,
            media_kind: mediaKind,
            media_file_name: stored.fileName,
            updated_at: new Date().toISOString(),
          })
          .eq('id', existingPost.id)
          .eq('organization_id', orgId)
          .select('*')
          .single();

        if (patchErr || !patchedRow) {
          await cleanupOrphanContentMediaAsset(db, orgId, stored.id, null, actor);
          return res.status(400).json({
            error: patchErr?.message || 'Uploaded media, but failed to attach to post.',
            errorCategory: 'server',
            stage: 'content_post_update',
          });
        }

        await cleanupOrphanContentMediaAsset(db, orgId, previousAssetId, stored.id, actor);
        platformWarnings = validateMediaForPlatform({
          platform: existingPost.platform,
          format: existingPost.format,
          mimeType: stored.mimeType,
          aspectRatio: stored.aspectRatio,
        });
        const { data: orgRow } = await db.from('organizations').select('name').eq('id', orgId).maybeSingle();
        updatedPost = mapContentPostRow(patchedRow, orgRow?.name || 'Workspace');
      }

      return res.status(201).json({
        asset: { ...stored, fileUrl },
        post: updatedPost,
        platformWarnings,
      });
    } catch (err: any) {
      if (!(err instanceof R2StorageError) && err?.errorCategory !== 'storage' && !err?.status && err?.message) {
        err.status = 400;
      }
      return handleError(res, err, 'Media upload failed.');
    }
  });

  app.get('/api/content/media/:id/file', requireAuth, async (req: any, res) => {
    try {
      const db = getDb(req, serviceDb);
      if (!db) return res.status(503).json({ error: 'Database not configured.' });

      const { orgId, error } = resolveTrustedActiveWorkspaceOrgId(req);
      if (error) return res.status(400).json({ error });
      if (!(await assertOrgAccess(req, res, orgId, ['content.read', 'content.write', 'approvals.review', 'org.manage']))) return;

      const loaded = await loadAssetBinaryForOrgDb(db, orgId, String(req.params.id || ''));
      if (!loaded) {
        return res.status(404).json({ error: 'Media asset not found in active workspace.' });
      }

      const totalLength = loaded.buffer.length;
      res.setHeader('Content-Type', loaded.asset.mimeType);
      res.setHeader('Content-Disposition', `inline; filename="${loaded.asset.fileName}"`);
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'private, max-age=300');

      // HTTP Range support for HTML5 <video> streaming & seeking
      const rangeHeader = req.headers?.range;
      if (typeof rangeHeader === 'string' && rangeHeader.startsWith('bytes=')) {
        const parts = rangeHeader.replace(/^bytes=/, '').split('-');
        const start = parts[0] ? Number.parseInt(parts[0], 10) : 0;
        const end = parts[1] ? Math.min(totalLength - 1, Number.parseInt(parts[1], 10)) : totalLength - 1;
        if (
          Number.isNaN(start) ||
          Number.isNaN(end) ||
          start < 0 ||
          start >= totalLength ||
          end < start
        ) {
          res.setHeader('Content-Range', `bytes */${totalLength}`);
          return res.status(416).end();
        }
        const chunk = loaded.buffer.subarray(start, end + 1);
        res.status(206);
        res.setHeader('Content-Range', `bytes ${start}-${end}/${totalLength}`);
        res.setHeader('Content-Length', String(chunk.length));
        return res.send(chunk);
      }

      res.setHeader('Content-Length', String(totalLength));
      return res.send(loaded.buffer);
    } catch (err) {
      return handleError(res, err, 'Unable to load media file.');
    }
  });

  app.post('/api/content/posts/:id/generate-creative', requireAuth, async (req: any, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const diagnosticId = crypto.randomUUID();
    let diagnosticStage = 'request_received';
    res.setHeader('X-Diagnostic-Id', diagnosticId);
    try {
      const db = getDb(req, serviceDb);
      if (!db) return res.status(503).json({ error: 'Database not configured.' });

      const { orgId, error } = resolveTrustedActiveWorkspaceOrgId(req);
      if (error) return res.status(400).json({ error });
      // Platform-admin status is established by the server authentication middleware.
      // A platform admin may generate creatives in the selected workspace without being a
      // workspace member; the post lookup below remains strictly scoped to this orgId.
      // Non-platform users continue through the normal workspace membership + RBAC checks.
      if (!req.isPlatformAdmin) {
        if (!(await assertOrgAccess(req, res, orgId, ['content.write', 'org.manage']))) return;
      }
      if (!(await enforceSharedApiRateLimit(serviceDb, req, res, {
        scope: 'content-creative-generate',
        organizationId: orgId,
        windowSeconds: 600,
        maxRequests: 5,
        message: 'AI creative generation is temporarily rate-limited. Please wait before generating another creative.',
      }))) return;

      const postId = String(req.params.id || '');
      if (!UUID_REGEX.test(postId)) return res.status(400).json({ error: 'Invalid post ID.' });

      const { data: post } = await db
        .from('content_posts')
        .select('*')
        .eq('id', postId)
        .eq('organization_id', orgId)
        .maybeSingle();
      if (!post) return res.status(404).json({ error: 'Content post not found in active workspace.' });
      if (['video', 'short', 'story'].includes(String(post.format || '').toLowerCase())) {
        return res.status(400).json({ error: 'Paddy AI image generation is not available for video, short, story, or reel formats. Upload a file or choose one from the workspace library.' });
      }

      const gate = await checkMutationAllowedAndQuotaLive(db, orgId, 'ai_requests', 1);
      if (!gate.allowed) {
        return res.status(gate.statusCode).json({
          error: gate.reason,
          upgradeRequired: true,
          upgradePrompt: gate.upgradePrompt,
        });
      }

      const brand = await getBrandProfileDb(db, orgId);
      const customPrompt = String(req.body?.prompt || '').trim();
      const qualityMode = req.body?.qualityMode === 'pro' ? 'pro' : 'standard';
      const rawRatio = String(req.body?.aspectRatio || '');
      const aspectRatio: '1:1' | '4:5' | '9:16' | '1.91:1' =
        rawRatio === '4:5' || rawRatio === '9:16' || rawRatio === '1.91:1'
          ? rawRatio
          : post.format === 'story' || post.format === 'short'
          ? '9:16'
          : '1:1';

      const prompt = [
        `Brand: ${brand.businessName || 'Workspace Brand'} (${brand.industry || 'Commercial'})`,
        `Platform & Format: ${post.platform} ${post.format}`,
        `Post Topic: ${post.title}`,
        customPrompt || post.creative_direction || `Editorial social media visual aligned with caption: ${String(post.caption || '').slice(0, 260)}`,
        brand.visualPreferences ? `Brand Visual Guidelines: ${brand.visualPreferences}` : '',
        brand.prohibitedStyles.length > 0 ? `Avoid: ${brand.prohibitedStyles.join(', ')}` : '',
        'Clean high-impact composition without garbled text baked into the visual.',
      ]
        .filter(Boolean)
        .join('\n');

      diagnosticStage = 'openai_image_generation';
      const generator = imageGenerator ?? createOpenAiImageGenerator();
      const generated = await generator.generateImage({
        prompt,
        aspectRatio,
        qualityMode,
      });

      diagnosticStage = 'storage_quota_check';
      const generatedStorageMb = Math.max(0.01, generated.buffer.length / (1024 * 1024));
      const generatedStorageGate = await checkMutationAllowedAndQuotaLive(db, orgId, 'storage_mb', generatedStorageMb);
      if (!generatedStorageGate.allowed) return res.status(generatedStorageGate.statusCode).json({
        error: generatedStorageGate.reason, upgradeRequired: true, quota: generatedStorageGate.upgradePrompt,
      });
      diagnosticStage = 'r2_upload_and_asset_record';
      const actor = req.user as UserProfile;
      const stored = await storeBrandAssetDb(db, {
        organizationId: orgId,
        actor,
        title: `${post.title} — Paddy Visual`,
        assetRole: 'ai_generated',
        category: 'content_post_ai',
        tags: ['content_studio', post.platform],
        fileName: `paddy_post_${post.id.slice(0, 8)}.png`,
        mimeTypeHint: generated.mimeType,
        dataBase64: generated.buffer.toString('base64'),
        generationPrompt: prompt,
        generationProvider: 'openai',
        generationModel: generated.modelUsed,
        approvalStatus: 'generated',
      });

      diagnosticStage = 'content_post_update';
      const previousAssetId = post.media_asset_id || null;
      const fileUrl = `/api/content/media/${stored.id}/file`;
      const { data: updated, error: updErr } = await db
        .from('content_posts')
        .update({
          creative_source: 'ai_generated',
          media_asset_id: stored.id,
          media_urls: [fileUrl],
          media_mime_type: stored.mimeType,
          media_kind: 'image',
          media_file_name: stored.fileName,
          updated_at: new Date().toISOString(),
        })
        .eq('id', post.id)
        .eq('organization_id', orgId)
        .select('*')
        .single();

      if (updErr || !updated) {
        // Keep media assets and post records consistent if linking fails.
        await cleanupOrphanContentMediaAsset(db, orgId, stored.id, null, actor);
        return res.status(400).json({
          error: updErr?.message || 'Generated creative, but could not link to post. Your existing post draft is unchanged.',
          errorCategory: 'server',
          stage: 'content_post_update',
          diagnosticId,
          retryable: true,
        });
      }

      diagnosticStage = 'post_generation_cleanup_and_usage';
      await cleanupOrphanContentMediaAsset(db, orgId, previousAssetId, stored.id, actor);
      await incrementUsageCounterLive(db, orgId, { aiRequests: 1, aiTokens: 600 });

      const { data: orgRow } = await db.from('organizations').select('name').eq('id', orgId).maybeSingle();
      return res.json({
        asset: { ...stored, fileUrl },
        post: mapContentPostRow(updated, orgRow?.name || 'Workspace'),
        modelUsed: generated.modelUsed,
      });
    } catch (err: any) {
      const awsMeta = err?.$metadata || {};
      // Never log credentials, request headers, prompts, image bytes, object keys, or user data.
      console.error('[content-studio.generate-creative] diagnostic failure', JSON.stringify({
        diagnosticId,
        stage: diagnosticStage,
        errorName: String(err?.name || 'Error').slice(0, 100),
        errorMessage: String(err?.message || 'Unknown error').slice(0, 500),
        errorCategory: String(err?.errorCategory || '').slice(0, 40) || null,
        status: Number.isFinite(Number(err?.status)) ? Number(err.status) : null,
        providerCode: String(err?.providerCode || err?.Code || err?.code || err?.codeName || '').slice(0, 120) || null,
        httpStatusCode: Number.isFinite(Number(err?.httpStatusCode ?? awsMeta?.httpStatusCode))
          ? Number(err?.httpStatusCode ?? awsMeta?.httpStatusCode)
          : null,
        providerRequestId: String(err?.providerRequestId || awsMeta?.requestId || awsMeta?.extendedRequestId || '').slice(0, 160) || null,
        cloudflareRay: String(err?.cloudflareRay || '').slice(0, 120) || null,
        forcePathStyle: typeof err?.forcePathStyle === 'boolean' ? err.forcePathStyle : null,
        endpointHost: err?.endpointHost ? String(err.endpointHost).slice(0, 160) : null,
        usesEuJurisdiction: typeof err?.usesEuJurisdiction === 'boolean' ? err.usesEuJurisdiction : null,
      }));
      return handleError(res, err, 'Optional Paddy AI creative generation failed.', {
        diagnosticId,
        stage: diagnosticStage,
      });
    }
  });

  // ---------------------------------------------------------------------------
  // 5. INDIVIDUAL SCHEDULING, RESCHEDULING, CANCELLATION & PUBLISHING ENGINE
  // ---------------------------------------------------------------------------
  app.patch('/api/content/posts/:id/schedule', requireAuth, async (req: any, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const db = getDb(req, serviceDb);
      if (!db) return res.status(503).json({ error: 'Database not configured.' });

      const { orgId, error } = resolveTrustedActiveWorkspaceOrgId(req);
      if (error) return res.status(400).json({ error });
      if (!(await assertOrgAccess(req, res, orgId, ['content.write', 'approvals.review', 'org.manage']))) return;
      const postId = String(req.params.id || '');
      if (!UUID_REGEX.test(postId)) return res.status(400).json({ error: 'Invalid post ID.' });

      const { data: existing } = await db
        .from('content_posts')
        .select('*')
        .eq('id', postId)
        .eq('organization_id', orgId)
        .maybeSingle();

      if (!existing) return res.status(404).json({ error: 'Content post not found in active workspace.' });
      if (!['approved', 'scheduled', 'manual_required', 'failed'].includes(existing.status)) {
        return res.status(422).json({
          error: 'Approve this post before scheduling it on the publishing calendar.',
        });
      }
      const pubCap = await userHasStaffModuleCapability(db, orgId, req.user.id, 'content', 'publish', existing.project_id || null);
      if (pubCap.enforced && !pubCap.allowed) return res.status(403).json({ error: 'Your Content Studio assignment does not allow publishing this project.' });

      const body = req.body || {};
      const scheduledDate = String(body.scheduledDate || existing.target_date || '').trim();
      const scheduledTime = String(body.scheduledTime || existing.suggested_time || '09:00').trim();
      const timezone = String(body.timezone || existing.timezone || 'UTC').trim();
      if (!isValidIanaTimeZone(timezone)) {
        return res.status(400).json({ error: `Invalid IANA timezone "${timezone}".` });
      }

      const scheduledForUtc = localDateTimeToUtcIso(scheduledDate, scheduledTime, timezone);
      const nextPlatform = (
        body.platform && ALLOWED_CONTENT_PLATFORMS.has(body.platform)
          ? body.platform
          : existing.platform
      ) as ContentPost['platform'];

      const requestedTargets = Array.isArray(body.targetAccounts)
        ? body.targetAccounts.filter((target: any) => target && typeof target.id === 'string' && ALLOWED_CONTENT_PLATFORMS.has(target.platform))
        : [];
      const targets = requestedTargets.length
        ? requestedTargets.map((target: any) => ({ platform: target.platform as ContentPost['platform'], id: String(target.id).trim(), label: String(target.label || target.id).trim() }))
        : [{ platform: nextPlatform, id: body.targetAccountId ? String(body.targetAccountId).trim() : existing.target_account_id || null, label: body.targetAccountLabel ? String(body.targetAccountLabel).trim() : existing.target_account_label || null }];
      if (requestedTargets.length && targets.some((target: any) => !target.id)) return res.status(400).json({ error: 'Each selected social account must have a valid account ID.' });
      const uniqueTargets = Array.from(new Map(targets.map((target: any) => [target.id, target])).values()) as Array<{ platform: ContentPost['platform']; id: string | null; label: string | null }>;
      const socialChannels = await fetchConnectedSocialPublishingChannels(db, orgId, fetchImpl);
      if (!requestedTargets.length) {
        return res.status(400).json({ error: 'Select at least one connected social account before scheduling this post.' });
      }
      const authorizedTargets = new Map(socialChannels.channels.map((channel) => [channel.id, channel]));
      const selectedChannels: SocialChannelTarget[] = [];
      for (const target of uniqueTargets) {
        const authorized = authorizedTargets.get(String(target.id));
        if (!authorized || authorized.platform !== target.platform || authorized.label !== target.label) {
          return res.status(403).json({ error: 'One or more selected social accounts are no longer connected to this workspace. Refresh the channel list and try again.' });
        }
        if (!authorized.supportedFormats.includes(existing.format as ContentPost['format'])) {
          return res.status(400).json({ error: `${authorized.label} does not support the ${existing.format} format. Choose a compatible format before scheduling.` });
        }
        selectedChannels.push(authorized);
      }
      const mediaError = validatePublishingMediaForTargets({
        channels: selectedChannels,
        format: existing.format as ContentPost['format'],
        mimeType: existing.media_mime_type,
        mediaAssetIds: Array.isArray(existing.media_asset_ids) ? existing.media_asset_ids.map(String) : [],
      });
      if (mediaError) return res.status(400).json({ error: mediaError });

      const now = new Date().toISOString();
      const scheduledRows: any[] = [];
      for (let index = 0; index < uniqueTargets.length; index += 1) {
        const target = uniqueTargets[index];
        const selectedChannel = selectedChannels.find((channel) => channel.id === target.id)!;
        const targetReadiness = computePublishReadinessNote({ platform: target.platform, metaConnected: socialChannels.metaSocialConnected, targetAccountId: target.id, targetAccountLabel: target.label });
        if (index === 0) {
          const { data: updatedRow, error: updateError } = await db.from('content_posts').update({ platform: target.platform, target_date: scheduledDate, suggested_time: scheduledTime, timezone, scheduled_for: scheduledForUtc, target_account_id: target.id, target_account_label: target.label, target_accounts: [selectedChannel], status: 'scheduled', cancelled_at: null, last_publish_error: null, idempotency_key: null, publish_status_detail: targetReadiness, updated_at: now }).eq('id', postId).eq('organization_id', orgId).select('*').single();
          if (updateError || !updatedRow) return res.status(400).json({ error: updateError?.message || 'Unable to schedule content post.' });
          scheduledRows.push(updatedRow);
        } else {
          const { id: _oldId, created_at: _oldCreatedAt, ...copy } = existing;
          const { data: duplicate, error: insertError } = await db.from('content_posts').insert({ ...copy, platform: target.platform, target_date: scheduledDate, suggested_time: scheduledTime, timezone, scheduled_for: scheduledForUtc, target_account_id: target.id, target_account_label: target.label, target_accounts: [selectedChannel], status: 'scheduled', cancelled_at: null, external_post_id: null, published_at: null, publish_attempts: 0, last_publish_error: null, idempotency_key: null, publish_status_detail: targetReadiness, created_at: now, updated_at: now }).select('*').single();
          if (insertError || !duplicate) return res.status(400).json({ error: insertError?.message || 'Unable to create scheduled copy for selected account.' });
          scheduledRows.push(duplicate);
        }
      }
      const updated = scheduledRows[0];
      const readinessNote = uniqueTargets.length > 1 ? 'Scheduled to ' + uniqueTargets.length + ' selected social accounts. ' + scheduledRows.map((row) => row.publish_status_detail).join(' ') : String(updated.publish_status_detail || '');

      const actor = req.user as UserProfile;
      await recordAuditLogDb(db, {
        organizationId: orgId,
        actorUserId: actor.id,
        actorName: actor.fullName,
        action: 'CONTENT_SCHEDULED',
        entityType: 'content_posts',
        entityId: postId,
        details: `Scheduled "${updated.title}" to ${scheduledRows.length} account(s) for ${scheduledDate} ${scheduledTime} (${timezone} -> ${scheduledForUtc}).`,
      });

      const { data: orgRow } = await db.from('organizations').select('name').eq('id', orgId).maybeSingle();
      return res.json({
        post: mapContentPostRow(updated, orgRow?.name || 'Workspace'),
        posts: scheduledRows.map((row) => mapContentPostRow(row, orgRow?.name || 'Workspace')),
        readinessNote,
      });
    } catch (err: any) {
      if (!err?.status && err?.message) err.status = 400;
      return handleError(res, err, 'Failed to schedule post.');
    }
  });

  app.post('/api/content/posts/:id/cancel-schedule', requireAuth, async (req: any, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const db = getDb(req, serviceDb);
      if (!db) return res.status(503).json({ error: 'Database not configured.' });

      const { orgId, error } = resolveTrustedActiveWorkspaceOrgId(req);
      if (error) return res.status(400).json({ error });
      if (!(await assertOrgAccess(req, res, orgId, ['content.write', 'approvals.review', 'org.manage']))) return;

      const postId = String(req.params.id || '');
      if (!UUID_REGEX.test(postId)) return res.status(400).json({ error: 'Invalid post ID.' });

      const { data: existing } = await db
        .from('content_posts')
        .select('*')
        .eq('id', postId)
        .eq('organization_id', orgId)
        .maybeSingle();
      if (!existing) return res.status(404).json({ error: 'Content post not found.' });
      if (existing.status === 'published') {
        return res.status(409).json({ error: 'Published posts cannot be cancelled.' });
      }

      const mode = req.body?.mode === 'cancel' ? 'cancel' : 'unschedule';
      const now = new Date().toISOString();
      const nextStatus: ContentPostStatus = mode === 'cancel' ? 'cancelled' : 'approved';

      const { data: updated, error: updErr } = await db
        .from('content_posts')
        .update({
          status: nextStatus,
          scheduled_for: null,
          cancelled_at: mode === 'cancel' ? now : null,
          idempotency_key: null,
          publish_status_detail:
            mode === 'cancel'
              ? 'Schedule cancelled by user.'
              : 'Removed from publishing queue; remains approved in calendar.',
          updated_at: now,
        })
        .eq('id', postId)
        .eq('organization_id', orgId)
        .select('*')
        .single();

      if (updErr || !updated) {
        return res.status(400).json({ error: updErr?.message || 'Unable to update schedule.' });
      }

      const { data: orgRow } = await db.from('organizations').select('name').eq('id', orgId).maybeSingle();
      return res.json(mapContentPostRow(updated, orgRow?.name || 'Workspace'));
    } catch (err) {
      return handleError(res, err, 'Failed to cancel post schedule.');
    }
  });

  app.post('/api/content/posts/:id/mark-manual-published', requireAuth, async (req: any, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const db = getDb(req, serviceDb);
      if (!db) return res.status(503).json({ error: 'Database not configured.' });

      const { orgId, error } = resolveTrustedActiveWorkspaceOrgId(req);
      if (error) return res.status(400).json({ error });
      if (!(await assertOrgAccess(req, res, orgId, ['content.write', 'approvals.review', 'org.manage']))) return;

      const postId = String(req.params.id || '');
      if (!UUID_REGEX.test(postId)) return res.status(400).json({ error: 'Invalid post ID.' });

      const { data: existing } = await db
        .from('content_posts')
        .select('*')
        .eq('id', postId)
        .eq('organization_id', orgId)
        .maybeSingle();
      if (!existing) return res.status(404).json({ error: 'Content post not found.' });

      const now = new Date().toISOString();
      const externalUrlOrId = req.body?.externalPostId ? String(req.body.externalPostId).trim().slice(0, 300) : null;
      const actor = req.user as UserProfile;

      const { data: updated, error: updErr } = await db
        .from('content_posts')
        .update({
          status: 'published',
          external_post_id: externalUrlOrId || existing.external_post_id || null,
          published_at: now,
          publish_status_detail: `Confirmed manually published by ${actor.fullName}.`,
          updated_at: now,
        })
        .eq('id', postId)
        .eq('organization_id', orgId)
        .select('*')
        .single();

      if (updErr || !updated) {
        return res.status(400).json({ error: updErr?.message || 'Unable to confirm manual publish.' });
      }

      await recordAuditLogDb(db, {
        organizationId: orgId,
        actorUserId: actor.id,
        actorName: actor.fullName,
        action: 'CONTENT_CONFIRMED_MANUAL_PUBLISH',
        entityType: 'content_posts',
        entityId: postId,
        details: `Confirmed manual publication of "${updated.title}".`,
      });

      const { data: orgRow } = await db.from('organizations').select('name').eq('id', orgId).maybeSingle();
      return res.json(mapContentPostRow(updated, orgRow?.name || 'Workspace'));
    } catch (err) {
      return handleError(res, err, 'Failed to confirm manual publish.');
    }
  });

  app.post('/api/content/scheduler/process', requireAuth, async (req: any, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const db = getDb(req, serviceDb);
      if (!db) return res.status(503).json({ error: 'Database not configured.' });

      const { orgId, error } = resolveTrustedActiveWorkspaceOrgId(req);
      if (error) return res.status(400).json({ error });
      if (!(await assertOrgAccess(req, res, orgId, ['content.write', 'approvals.review', 'org.manage']))) return;

      const result = await processDueContentPosts({
        db,
        orgId,
        actor: req.user as UserProfile,
        fetchImpl,
      });

      return res.json(result);
    } catch (err) {
      return handleError(res, err, 'Scheduled content processor failed.');
    }
  });

  app.all('/api/internal/content/scheduler/run', async (req: any, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      if (req.method !== 'GET' && req.method !== 'POST') {
        return res.status(405).json({ error: 'Method not allowed.' });
      }
      const configuredSecret =
        normalizeEnvValue(process.env.CONTENT_SCHEDULER_CRON_SECRET) ||
        normalizeEnvValue(process.env.CRON_SECRET) ||
        normalizeEnvValue(process.env.PAYSTACK_RENEWAL_CRON_SECRET);
      const authorization = String(req.headers?.authorization || '');
      const bearerSecret = authorization.startsWith('Bearer ') ? authorization.slice(7).trim() : '';
      const headerSecret = normalizeEnvValue(req.headers?.['x-content-cron-secret']) || bearerSecret;

      if (!configuredSecret || !headerSecret || headerSecret !== configuredSecret) {
        return res.status(401).json({ error: 'Unauthorized scheduler execution trigger.' });
      }
      if (!serviceDb) {
        return res.status(503).json({ error: 'Service database client not configured.' });
      }

      const result = await processDueContentPosts({
        db: serviceDb,
        fetchImpl,
      });
      return res.json(result);
    } catch (err) {
      return handleError(res, err, 'Cron scheduler run failed.');
    }
  });
}
