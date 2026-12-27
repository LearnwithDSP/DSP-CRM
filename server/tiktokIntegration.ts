import type { Express, Response, NextFunction } from 'express';
import type { SupabaseClient } from '@supabase/supabase-js';
import { loadAssetBinaryForOrgDb } from './paddyBrandRepo.ts';
import { normalizeTikTokTokenResponse } from './externalOAuth.ts';

type AuthMiddleware = (req: any, res: Response, next: NextFunction) => any;
type OrgAuthorizer = (req: any, res: Response, orgId: string, permission?: string | string[]) => Promise<boolean>;

interface TikTokRoutesOptions {
  serviceDb: SupabaseClient | null;
  requireAuth: AuthMiddleware;
  assertOrgAccess: OrgAuthorizer;
  fetchImpl?: typeof fetch;
}

interface TikTokTokenBundle {
  access_token: string;
  refresh_token?: string;
  expires_at?: string | null;
  refresh_expires_at?: string | null;
  token_type?: string;
  open_id?: string;
  account_label?: string;
  scopes?: string[];
}

interface TikTokApiEnvelope<T> {
  data?: T;
  error?: { code?: string; message?: string; log_id?: string };
}

interface TikTokCreatorInfo {
  creator_open_id?: string;
  creator_avatar_url?: string;
  creator_username?: string;
  creator_nickname?: string;
  privacy_level_options?: string[];
  comment_disabled?: boolean;
  duet_disabled?: boolean;
  stitch_disabled?: boolean;
  max_video_post_duration_sec?: number;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_VIDEO_BYTES = 500 * 1024 * 1024;
const MAX_CHUNK_BYTES = 64 * 1024 * 1024;
const MIN_CHUNK_BYTES = 5 * 1024 * 1024;

function safeText(value: unknown, max = 500): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function resolveWorkspace(req: any): { orgId: string; error?: string } {
  const header = safeText(req.headers?.['x-organization-id'], 100);
  const context = safeText(req.organizationId, 100);
  if (header && context && header.toLowerCase() !== context.toLowerCase()) {
    return { orgId: '', error: 'Workspace context mismatch.' };
  }
  const orgId = context || header;
  if (!UUID.test(orgId) || orgId === 'all') return { orgId: '', error: 'Select one active workspace.' };
  return { orgId };
}

function parseJsonBundle(raw: unknown): TikTokTokenBundle | null {
  if (typeof raw !== 'string' || !raw) return null;
  try {
    const value = JSON.parse(raw) as TikTokTokenBundle;
    return value && typeof value.access_token === 'string' && value.access_token ? value : null;
  } catch {
    return null;
  }
}

async function providerBundle(
  db: SupabaseClient,
  orgId: string,
  provider: 'tiktok_social' | 'tiktok_ads',
  fetchImpl: typeof fetch
): Promise<TikTokTokenBundle> {
  const { data: connection, error: connectionError } = await db
    .from('integration_connections')
    .select('status,account_label,external_account_id,granted_scopes')
    .eq('organization_id', orgId)
    .eq('provider_key', provider)
    .maybeSingle();
  if (connectionError || connection?.status !== 'connected') {
    throw new Error(provider === 'tiktok_social'
      ? 'Connect a TikTok account to this workspace first.'
      : 'Connect a TikTok advertiser account to this workspace first.');
  }

  const { data: stored, error: secretError } = await db.rpc('get_provider_secret', {
    p_organization_id: orgId,
    p_provider_key: provider,
  });
  if (secretError) throw new Error('Secure TikTok credentials are unavailable. Reconnect the account.');
  let bundle = parseJsonBundle(stored);
  if (!bundle) throw new Error('TikTok credentials are unavailable or invalid. Reconnect the account.');

  if (provider === 'tiktok_social') {
    const expiry = bundle.expires_at ? Date.parse(bundle.expires_at) : Number.NaN;
    const needsRefresh = Number.isFinite(expiry) && expiry <= Date.now() + 5 * 60 * 1000;
    if (needsRefresh) {
      if (!bundle.refresh_token) throw new Error('The TikTok access token expired. Reconnect the TikTok account.');
      const clientKey = safeText(process.env.TIKTOK_CLIENT_KEY);
      const clientSecret = safeText(process.env.TIKTOK_CLIENT_SECRET);
      if (!clientKey || !clientSecret) throw new Error('TikTok OAuth credentials are not configured on the server.');
      const refreshRes = await fetchImpl('https://open.tiktokapis.com/v2/oauth/token/', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_key: clientKey,
          client_secret: clientSecret,
          grant_type: 'refresh_token',
          refresh_token: bundle.refresh_token,
        }),
        signal: AbortSignal.timeout(15000),
      });
      const refreshPayload = await refreshRes.json().catch(() => null) as unknown;
      // Current TikTok OAuth returns flat token fields; retain compatibility with
      // the older nested { data: { ... } } envelope used by earlier integrations.
      const refresh = normalizeTikTokTokenResponse(refreshPayload);
      const nextAccessToken = safeText(refresh.access_token, 4000);
      if (!refreshRes.ok || !nextAccessToken) {
        console.warn('[TikTok Social] access-token refresh was rejected', {
          status: refreshRes.status,
          error: safeText(refresh.error, 100) || undefined,
          errorDescription: safeText(refresh.error_description, 240) || undefined,
          logId: safeText(refresh.log_id, 100) || undefined,
        });
        throw new Error('TikTok could not refresh the social access token. Reconnect the TikTok account.');
      }
      const scopeValue = refresh.scope;
      const refreshedScopes = Array.isArray(scopeValue)
        ? scopeValue.map((scope) => safeText(scope, 120)).filter(Boolean)
        : typeof scopeValue === 'string'
          ? scopeValue.split(',').map((scope) => safeText(scope, 120)).filter(Boolean)
          : bundle.scopes || [];
      bundle = {
        ...bundle,
        access_token: nextAccessToken,
        refresh_token: safeText(refresh.refresh_token, 4000) || bundle.refresh_token,
        expires_at: Number(refresh.expires_in) > 0
          ? new Date(Date.now() + Number(refresh.expires_in) * 1000).toISOString()
          : bundle.expires_at || null,
        refresh_expires_at: Number(refresh.refresh_expires_in) > 0
          ? new Date(Date.now() + Number(refresh.refresh_expires_in) * 1000).toISOString()
          : bundle.refresh_expires_at || null,
        open_id: safeText(refresh.open_id, 200) || bundle.open_id,
        token_type: safeText(refresh.token_type, 40) || bundle.token_type || 'Bearer',
        scopes: refreshedScopes,
      };
      const { error: saveError } = await db.rpc('store_provider_secret', {
        p_organization_id: orgId,
        p_provider_key: provider,
        p_secret: JSON.stringify(bundle),
        p_name: `dsp-crm-${provider}-${orgId}`,
      });
      if (saveError) throw new Error('The refreshed TikTok credentials could not be saved securely.');
      const { error: connectionUpdateError } = await db.from('integration_connections').update({
        token_expires_at: bundle.expires_at || null,
        granted_scopes: bundle.scopes || [],
        last_synced_at: new Date().toISOString(),
        error_detail: null,
      }).eq('organization_id', orgId).eq('provider_key', provider);
      if (connectionUpdateError) {
        console.warn('[TikTok Social] refreshed token saved but connection metadata could not be updated');
      }
    }
  }

  return bundle;
}

async function tiktokJson<T>(
  fetchImpl: typeof fetch,
  url: string,
  token: string,
  body?: Record<string, unknown>
): Promise<T> {
  const response = await fetchImpl(url, {
    method: body ? 'POST' : 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body ? { 'Content-Type': 'application/json; charset=UTF-8' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(30000),
  });
  const payload = await response.json().catch(() => null) as TikTokApiEnvelope<T> | null;
  if (!response.ok || !payload || payload.error?.code && payload.error.code !== 'ok') {
    const message = safeText(payload?.error?.message, 300) || `TikTok API request failed (${response.status}).`;
    throw new Error(message);
  }
  return (payload.data || {}) as T;
}

async function queryCreatorInfo(fetchImpl: typeof fetch, accessToken: string): Promise<TikTokCreatorInfo> {
  return tiktokJson<TikTokCreatorInfo>(
    fetchImpl,
    'https://open.tiktokapis.com/v2/post/publish/creator_info/query/',
    accessToken,
    {}
  );
}

function chunkPlan(size: number): { chunkSize: number; count: number } {
  if (size <= MAX_CHUNK_BYTES) return { chunkSize: size, count: 1 };
  let count = Math.ceil(size / MAX_CHUNK_BYTES);
  while (count < 10000) {
    const chunkSize = Math.ceil(size / count);
    const lastChunk = size - chunkSize * (count - 1);
    if (chunkSize <= MAX_CHUNK_BYTES && lastChunk >= MIN_CHUNK_BYTES) return { chunkSize, count };
    count += 1;
  }
  throw new Error('This video is too large to transfer to TikTok.');
}

async function uploadVideoToTikTok(params: {
  fetchImpl: typeof fetch;
  accessToken: string;
  buffer: Buffer;
  mimeType: string;
  caption: string;
  mode: 'direct' | 'draft';
  creatorInfo?: TikTokCreatorInfo;
  privacyLevel?: string;
  disableComment?: boolean;
  disableDuet?: boolean;
  disableStitch?: boolean;
  brandContentToggle?: boolean;
  brandOrganicToggle?: boolean;
  isAigc?: boolean;
}): Promise<{ publishId: string; initialStatus: string }> {
  const {
    fetchImpl, accessToken, buffer, mimeType, caption, mode, creatorInfo,
    privacyLevel, disableComment, disableDuet, disableStitch,
    brandContentToggle, brandOrganicToggle, isAigc,
  } = params;
  const size = buffer.byteLength;
  if (!size || size > MAX_VIDEO_BYTES) throw new Error('TikTok video must be between 1 byte and 500 MB.');
  if (!['video/mp4', 'video/quicktime', 'video/webm'].includes(mimeType.toLowerCase())) throw new Error('TikTok accepts MP4, QuickTime or WebM video files for this upload route.');

  const { chunkSize, count } = chunkPlan(size);
  const sourceInfo = { source: 'FILE_UPLOAD', video_size: size, chunk_size: chunkSize, total_chunk_count: count };
  const endpoint = mode === 'direct'
    ? 'https://open.tiktokapis.com/v2/post/publish/video/init/'
    : 'https://open.tiktokapis.com/v2/post/publish/inbox/video/init/';
  const postInfo = mode === 'direct'
    ? {
        title: caption.slice(0, 2200),
        privacy_level: privacyLevel,
        disable_comment: Boolean(disableComment),
        disable_duet: Boolean(disableDuet),
        disable_stitch: Boolean(disableStitch),
        brand_content_toggle: Boolean(brandContentToggle),
        brand_organic_toggle: Boolean(brandOrganicToggle),
        is_aigc: Boolean(isAigc),
      }
    : undefined;

  const initRes = await fetchImpl(endpoint, {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json; charset=UTF-8' },
    body: JSON.stringify(mode === 'direct' ? { post_info: postInfo, source_info: sourceInfo } : { source_info: sourceInfo }),
    signal: AbortSignal.timeout(30000),
  });
  const initPayload = await initRes.json().catch(() => null) as any;
  const publishId = safeText(initPayload?.data?.publish_id, 64);
  const uploadUrl = safeText(initPayload?.data?.upload_url, 2000);
  if (!initRes.ok || initPayload?.error?.code !== 'ok' || !publishId || !uploadUrl) {
    throw new Error(safeText(initPayload?.error?.message, 300) || `TikTok could not initialize the video upload (${initRes.status}).`);
  }

  for (let part = 0; part < count; part += 1) {
    const start = part * chunkSize;
    const endExclusive = Math.min(size, start + chunkSize);
    const chunk = buffer.subarray(start, endExclusive);
    // Copy into a plain Uint8Array backed by ArrayBuffer so Node Buffer's
    // ArrayBufferLike generic does not violate the Fetch BodyInit type.
    const bodyBytes = new Uint8Array(chunk.byteLength);
    bodyBytes.set(chunk);
    const last = part === count - 1;
    const uploadRes = await fetchImpl(uploadUrl, {
      method: 'PUT',
      headers: {
        'Content-Type': mimeType,
        'Content-Range': `bytes ${start}-${endExclusive - 1}/${size}`,
      },
      body: bodyBytes,
      signal: AbortSignal.timeout(120000),
    });
    if (!(uploadRes.ok && (last ? uploadRes.status === 201 || uploadRes.status === 200 : uploadRes.status === 206 || uploadRes.status === 200))) {
      throw new Error(`TikTok rejected upload chunk ${part + 1} of ${count} (${uploadRes.status}).`);
    }
  }

  return { publishId, initialStatus: mode === 'direct' ? 'processing_upload' : 'processing_upload' };
}

export function registerTikTokIntegrationRoutes(
  app: Express,
  { serviceDb, requireAuth, assertOrgAccess, fetchImpl = fetch }: TikTokRoutesOptions
): void {
  app.get('/api/integrations/tiktok_social/creator-info', requireAuth, async (req: any, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      if (!serviceDb) return res.status(503).json({ error: 'Secure provider storage is unavailable.' });
      const { orgId, error } = resolveWorkspace(req);
      if (error) return res.status(400).json({ error });
      if (!(await assertOrgAccess(req, res, orgId, 'content.write'))) return;
      const bundle = await providerBundle(serviceDb, orgId, 'tiktok_social', fetchImpl);
      const scopes = bundle.scopes || [];
      if (!scopes.includes('user.info.basic')) {
        return res.status(403).json({ error: 'Reconnect TikTok and grant the user.info.basic permission to load creator settings.' });
      }
      const profile = await tiktokJson<any>(
        fetchImpl,
        'https://open.tiktokapis.com/v2/user/info/?fields=open_id,display_name,avatar_url',
        bundle.access_token
      );
      const canDirectPublish = scopes.includes('video.publish');
      const canUploadDraft = scopes.includes('video.upload');
      // TikTok's creator-info endpoint itself requires video.publish. Draft-only
      // connections use the profile endpoint and do not request direct-post metadata.
      const info = canDirectPublish ? await queryCreatorInfo(fetchImpl, bundle.access_token) : null;
      return res.json({
        canDirectPublish,
        canUploadDraft,
        creator: {
          openId: info?.creator_open_id || profile?.user?.open_id || bundle.open_id || null,
          username: info?.creator_username || profile?.user?.username || null,
          nickname: info?.creator_nickname || profile?.user?.display_name || bundle.account_label || 'TikTok creator',
          avatarUrl: info?.creator_avatar_url || profile?.user?.avatar_url || null,
          privacyOptions: info?.privacy_level_options || [],
          commentDisabled: Boolean(info?.comment_disabled),
          duetDisabled: Boolean(info?.duet_disabled),
          stitchDisabled: Boolean(info?.stitch_disabled),
          maxVideoDurationSeconds: info?.max_video_post_duration_sec || null,
        },
        audited: process.env.TIKTOK_CONTENT_POSTING_AUDITED?.trim().toLowerCase() === 'true',
      });
    } catch (error: any) {
      return res.status(502).json({ error: error?.message || 'Unable to retrieve TikTok creator settings.' });
    }
  });

  app.post('/api/content/tiktok/publish', requireAuth, async (req: any, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      if (!serviceDb) return res.status(503).json({ error: 'Secure provider storage is unavailable.' });
      const { orgId, error } = resolveWorkspace(req);
      if (error) return res.status(400).json({ error });
      if (!(await assertOrgAccess(req, res, orgId, 'content.write'))) return;

      const postId = safeText(req.body?.postId, 100);
      const mode = req.body?.mode === 'draft' ? 'draft' : 'direct';
      if (!UUID.test(postId)) return res.status(400).json({ error: 'Save the TikTok post before publishing.' });
      if (req.body?.consent !== true) return res.status(400).json({ error: 'Explicit consent is required before sending this video to TikTok.' });

      const { data: post, error: postError } = await serviceDb.from('content_posts')
        .select('id,organization_id,platform,status,title,caption,hashtags,media_asset_id')
        .eq('id', postId).eq('organization_id', orgId).maybeSingle();
      if (postError || !post) return res.status(404).json({ error: 'The selected TikTok post was not found in this workspace.' });
      if (post.platform !== 'tiktok') return res.status(400).json({ error: 'Only TikTok posts can be sent through this action.' });
      if (!['approved', 'scheduled', 'manual_required'].includes(String(post.status))) {
        return res.status(409).json({ error: 'Approve this post before publishing it to TikTok.' });
      }
      if (!post.media_asset_id) return res.status(400).json({ error: 'Attach a video before publishing to TikTok.' });

      const loaded = await loadAssetBinaryForOrgDb(serviceDb, orgId, String(post.media_asset_id));
      if (!loaded || !loaded.asset.mimeType.startsWith('video/')) {
        return res.status(400).json({ error: 'The selected TikTok creative is missing or is not a video. Choose an MP4 or supported video file.' });
      }

      const bundle = await providerBundle(serviceDb, orgId, 'tiktok_social', fetchImpl);
      const scopes = bundle.scopes || [];
      if (mode === 'direct' && !scopes.includes('video.publish')) {
        return res.status(403).json({ error: 'This TikTok account has not granted video.publish. Reconnect and approve direct publishing.' });
      }
      if (mode === 'draft' && !scopes.includes('video.upload')) {
        return res.status(403).json({ error: 'This TikTok account has not granted video.upload. Reconnect and approve draft uploads.' });
      }

      let creatorInfo: TikTokCreatorInfo | undefined;
      let privacyLevel: string | undefined;
      const disableComment = req.body?.disableComment === true;
      const disableDuet = req.body?.disableDuet === true;
      const disableStitch = req.body?.disableStitch === true;
      const brandContentToggle = req.body?.brandContentToggle === true;
      const brandOrganicToggle = req.body?.brandOrganicToggle === true;
      if (mode === 'direct') {
        creatorInfo = await queryCreatorInfo(fetchImpl, bundle.access_token);
        privacyLevel = safeText(req.body?.privacyLevel, 50);
        const privacyOptions = creatorInfo.privacy_level_options || [];
        if (!privacyLevel || !privacyOptions.includes(privacyLevel)) {
          return res.status(422).json({ error: 'Choose a privacy option returned by TikTok for this creator.' });
        }
        if (process.env.TIKTOK_CONTENT_POSTING_AUDITED?.trim().toLowerCase() !== 'true') {
          if (privacyLevel !== 'SELF_ONLY') {
            return res.status(403).json({ error: 'This TikTok app has not passed the Content Posting API audit. Direct posts are currently restricted to SELF_ONLY.' });
          }
          const creatorOpenId = safeText(creatorInfo.creator_open_id || bundle.open_id, 200);
          if (!creatorOpenId) {
            return res.status(502).json({ error: 'TikTok did not return a creator ID. Refresh creator settings before publishing.' });
          }
          const { data: slotReserved, error: capCheckError } = await serviceDb.rpc(
            'reserve_tiktok_content_posting_creator',
            { p_creator_open_id: creatorOpenId }
          );
          if (capCheckError) {
            return res.status(503).json({ error: 'DSP SMART could not verify TikTok’s unaudited app posting limit. Please try again later.' });
          }
          if (slotReserved !== true) {
            return res.status(429).json({ error: 'This TikTok app has reached its unaudited limit of five different posting accounts in a rolling 24-hour period. Try again after the limit resets.' });
          }
        }
        if (creatorInfo.comment_disabled && !disableComment) {
          return res.status(422).json({ error: 'TikTok has disabled comments for this creator account.' });
        }
        if (creatorInfo.duet_disabled && !disableDuet) {
          return res.status(422).json({ error: 'TikTok has disabled Duet for this creator account.' });
        }
        if (creatorInfo.stitch_disabled && !disableStitch) {
          return res.status(422).json({ error: 'TikTok has disabled Stitch for this creator account.' });
        }
        if (req.body?.commercialContent === true && !brandContentToggle && !brandOrganicToggle) {
          return res.status(422).json({ error: 'Select whether this commercial post promotes your own brand, a third party, or both.' });
        }
        if (brandContentToggle && privacyLevel === 'SELF_ONLY') {
          return res.status(422).json({ error: 'Branded content cannot be posted with private-only visibility. Select a public or friends privacy option after TikTok audit.' });
        }
      }

      const caption = [
        safeText(post.caption, 2200) || safeText(post.title, 2200),
        Array.isArray(post.hashtags) ? post.hashtags.map((tag: unknown) => safeText(tag, 80)).filter(Boolean).join(' ') : '',
      ].filter(Boolean).join('\n\n').slice(0, 2200);

      const posted = await uploadVideoToTikTok({
        fetchImpl,
        accessToken: bundle.access_token,
        buffer: loaded.buffer,
        mimeType: loaded.asset.mimeType,
        caption,
        mode,
        creatorInfo,
        privacyLevel,
        disableComment,
        disableDuet,
        disableStitch,
        brandContentToggle,
        brandOrganicToggle,
        isAigc: req.body?.isAigc === true,
      });

      const initialStatus = mode === 'direct' ? 'processing_upload' : 'processing_upload';
      const { data: job, error: jobError } = await serviceDb.from('tiktok_publish_jobs').insert({
        organization_id: orgId,
        content_post_id: post.id,
        created_by: req.user.id,
        publish_id: posted.publishId,
        publish_mode: mode,
        status: initialStatus,
        creator_open_id: bundle.open_id || creatorInfo?.creator_open_id || null,
        creator_username: creatorInfo?.creator_username || bundle.account_label || null,
        privacy_level: privacyLevel || null,
        status_detail: mode === 'draft' ? 'TikTok is processing the upload. The user will need to open the TikTok inbox notification to finish publishing.' : 'TikTok is processing the direct post.',
      }).select('id').single();
      if (jobError || !job) return res.status(503).json({ error: 'TikTok received the upload but DSP SMART could not save the publishing status. Contact support with the TikTok publish ID.' });

      await serviceDb.from('content_posts').update({
        status: 'publishing',
        provider_publish_id: posted.publishId,
        provider_publish_mode: mode,
        publish_status_detail: mode === 'draft'
          ? 'TikTok draft upload is processing. The user must finish the post in TikTok.'
          : 'TikTok direct post is processing.',
        updated_at: new Date().toISOString(),
      }).eq('id', post.id).eq('organization_id', orgId);

      return res.status(202).json({
        jobId: job.id,
        publishId: posted.publishId,
        mode,
        status: initialStatus,
        message: mode === 'draft'
          ? 'Video sent to TikTok for draft delivery. Open the TikTok inbox notification to edit and publish it.'
          : 'Video sent to TikTok. It may take a few minutes to process before it appears on the profile.',
      });
    } catch (error: any) {
      return res.status(502).json({ error: error?.message || 'TikTok could not publish this video.' });
    }
  });

  app.get('/api/content/tiktok/publish-status/:jobId', requireAuth, async (req: any, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      if (!serviceDb) return res.status(503).json({ error: 'Secure provider storage is unavailable.' });
      const { orgId, error } = resolveWorkspace(req);
      if (error) return res.status(400).json({ error });
      if (!(await assertOrgAccess(req, res, orgId, ['content.read', 'content.write']))) return;
      const jobId = safeText(req.params.jobId, 100);
      if (!UUID.test(jobId)) return res.status(400).json({ error: 'Invalid TikTok publish job.' });
      const { data: job, error: jobError } = await serviceDb.from('tiktok_publish_jobs')
        .select('*').eq('id', jobId).eq('organization_id', orgId).maybeSingle();
      if (jobError || !job) return res.status(404).json({ error: 'TikTok publish job was not found.' });

      const bundle = await providerBundle(serviceDb, orgId, 'tiktok_social', fetchImpl);
      const status = await tiktokJson<any>(
        fetchImpl,
        'https://open.tiktokapis.com/v2/post/publish/status/fetch/',
        bundle.access_token,
        { publish_id: job.publish_id }
      );
      const providerStatus = safeText(status?.status, 50).toUpperCase();
      let jobStatus = String(job.status);
      let contentStatus = 'publishing';
      let detail = 'TikTok is processing the video.';
      let externalPostId: string | null = null;
      if (providerStatus === 'PUBLISH_COMPLETE') {
        jobStatus = 'publish_complete';
        contentStatus = 'published';
        detail = 'TikTok confirms that this video has been published.';
        const availableIds = status.publicaly_available_post_id;
        if (Array.isArray(availableIds) && availableIds.length) externalPostId = String(availableIds[0]);
      } else if (providerStatus === 'SEND_TO_USER_INBOX') {
        jobStatus = 'send_to_user_inbox';
        contentStatus = 'manual_required';
        detail = 'TikTok has delivered the draft to the creator inbox. Open TikTok and finish publishing the video there.';
      } else if (providerStatus === 'FAILED') {
        jobStatus = 'failed';
        contentStatus = 'failed';
        detail = safeText(status.fail_reason, 300) || 'TikTok could not complete the post.';
      } else if (providerStatus === 'PROCESSING_UPLOAD' || providerStatus === 'PROCESSING_DOWNLOAD') {
        jobStatus = providerStatus.toLowerCase();
        detail = 'TikTok is still processing the video upload.';
      }

      await serviceDb.from('tiktok_publish_jobs').update({
        status: jobStatus,
        status_detail: detail,
        external_post_id: externalPostId,
        fail_reason: jobStatus === 'failed' ? detail : null,
        updated_at: new Date().toISOString(),
        completed_at: ['publish_complete', 'send_to_user_inbox', 'failed'].includes(jobStatus) ? new Date().toISOString() : null,
      }).eq('id', job.id).eq('organization_id', orgId);
      if (job.content_post_id) {
        await serviceDb.from('content_posts').update({
          status: contentStatus,
          external_post_id: externalPostId || job.publish_id,
          publish_status_detail: detail,
          last_publish_error: contentStatus === 'failed' ? detail : null,
          published_at: contentStatus === 'published' ? new Date().toISOString() : null,
          updated_at: new Date().toISOString(),
        }).eq('id', job.content_post_id).eq('organization_id', orgId);
      }
      return res.json({
        jobId: job.id,
        status: jobStatus,
        contentStatus,
        detail,
        externalPostId,
        mode: job.publish_mode,
      });
    } catch (error: any) {
      return res.status(502).json({ error: error?.message || 'Unable to retrieve TikTok publish status.' });
    }
  });

  app.get('/api/integrations/tiktok_ads/advertisers', requireAuth, async (req: any, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      if (!serviceDb) return res.status(503).json({ error: 'Secure provider storage is unavailable.' });
      const { orgId, error } = resolveWorkspace(req);
      if (error) return res.status(400).json({ error });
      if (!(await assertOrgAccess(req, res, orgId, ['integrations.read', 'integrations.write']))) return;
      const bundle = await providerBundle(serviceDb, orgId, 'tiktok_ads', fetchImpl);
      const { data: connection } = await serviceDb.from('integration_connections').select('external_account_id')
        .eq('organization_id', orgId).eq('provider_key', 'tiktok_ads').maybeSingle();
      const ids = Array.isArray((bundle as any).advertiser_ids) ? (bundle as any).advertiser_ids.map((id: unknown) => String(id)) : [];
      return res.json({
        advertisers: ids.map((id: string) => ({ advertiserId: id, selected: id === connection?.external_account_id })),
        selectedAdvertiserId: connection?.external_account_id || null,
      });
    } catch (error: any) {
      return res.status(502).json({ error: error?.message || 'Unable to retrieve TikTok advertiser accounts.' });
    }
  });

  app.post('/api/integrations/tiktok_ads/advertisers/select', requireAuth, async (req: any, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      if (!serviceDb) return res.status(503).json({ error: 'Secure provider storage is unavailable.' });
      const { orgId, error } = resolveWorkspace(req);
      if (error) return res.status(400).json({ error });
      if (!(await assertOrgAccess(req, res, orgId, 'integrations.write'))) return;
      const advertiserId = safeText(req.body?.advertiserId, 100);
      const bundle = await providerBundle(serviceDb, orgId, 'tiktok_ads', fetchImpl);
      const ids = Array.isArray((bundle as any).advertiser_ids) ? (bundle as any).advertiser_ids.map((id: unknown) => String(id)) : [];
      if (!advertiserId || !ids.includes(advertiserId)) return res.status(403).json({ error: 'That advertiser is not authorized for this workspace.' });
      const { error: updateError } = await serviceDb.from('integration_connections').update({
        external_account_id: advertiserId,
        account_label: `TikTok advertiser ${advertiserId}`,
        last_synced_at: new Date().toISOString(),
      }).eq('organization_id', orgId).eq('provider_key', 'tiktok_ads');
      if (updateError) return res.status(503).json({ error: 'Unable to save the selected TikTok advertiser.' });
      return res.json({ selectedAdvertiserId: advertiserId });
    } catch (error: any) {
      return res.status(502).json({ error: error?.message || 'Unable to select the TikTok advertiser.' });
    }
  });

  app.get('/api/integrations/tiktok_ads/campaigns', requireAuth, async (req: any, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      if (!serviceDb) return res.status(503).json({ error: 'Secure provider storage is unavailable.' });
      const { orgId, error } = resolveWorkspace(req);
      if (error) return res.status(400).json({ error });
      if (!(await assertOrgAccess(req, res, orgId, ['integrations.read', 'ads.read']))) return;
      const bundle = await providerBundle(serviceDb, orgId, 'tiktok_ads', fetchImpl);
      const { data: connection } = await serviceDb.from('integration_connections').select('external_account_id')
        .eq('organization_id', orgId).eq('provider_key', 'tiktok_ads').maybeSingle();
      const advertiserId = safeText(req.query.advertiserId, 100) || safeText(connection?.external_account_id, 100);
      const ids = Array.isArray((bundle as any).advertiser_ids) ? (bundle as any).advertiser_ids.map((id: unknown) => String(id)) : [];
      if (!ids.includes(advertiserId)) return res.status(400).json({ error: 'Select an authorized TikTok advertiser account first.' });
      const url = new URL('https://business-api.tiktok.com/open_api/v1.3/smart_plus/campaign/get/');
      url.searchParams.set('advertiser_id', advertiserId);
      url.searchParams.set('page', '1');
      url.searchParams.set('page_size', '100');
      const response = await fetchImpl(url, {
        headers: { 'Access-Token': bundle.access_token },
        signal: AbortSignal.timeout(30000),
      });
      const payload = await response.json().catch(() => null) as any;
      if (!response.ok || payload?.code !== 0) return res.status(502).json({ error: safeText(payload?.message, 300) || 'TikTok campaign retrieval failed.' });
      return res.json({ campaigns: payload?.data?.list || [], pageInfo: payload?.data?.page_info || null });
    } catch (error: any) {
      return res.status(502).json({ error: error?.message || 'Unable to retrieve TikTok campaigns.' });
    }
  });

  app.post('/api/integrations/tiktok_ads/campaigns/status', requireAuth, async (req: any, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      if (!serviceDb) return res.status(503).json({ error: 'Secure provider storage is unavailable.' });
      const { orgId, error } = resolveWorkspace(req);
      if (error) return res.status(400).json({ error });
      if (!(await assertOrgAccess(req, res, orgId, 'ads.write'))) return;

      const operationStatus = req.body?.operationStatus === 'DISABLE'
        ? 'DISABLE'
        : req.body?.operationStatus === 'ENABLE'
          ? 'ENABLE'
          : null;
      const campaignIds = Array.isArray(req.body?.campaignIds)
        ? Array.from(new Set(req.body.campaignIds.map((id: unknown) => safeText(id, 100)).filter(Boolean)))
        : [];
      if (!operationStatus) return res.status(400).json({ error: 'Choose ENABLE or DISABLE. Campaign deletion is not available here.' });
      if (!campaignIds.length || campaignIds.length > 20) return res.status(400).json({ error: 'Select between 1 and 20 campaign IDs.' });

      const bundle = await providerBundle(serviceDb, orgId, 'tiktok_ads', fetchImpl);
      const { data: connection } = await serviceDb.from('integration_connections').select('external_account_id')
        .eq('organization_id', orgId).eq('provider_key', 'tiktok_ads').maybeSingle();
      const advertiserId = safeText(req.body?.advertiserId, 100) || safeText(connection?.external_account_id, 100);
      const ids = Array.isArray((bundle as any).advertiser_ids) ? (bundle as any).advertiser_ids.map((id: unknown) => String(id)) : [];
      if (!ids.includes(advertiserId)) return res.status(403).json({ error: 'That advertiser is not authorized for this workspace.' });

      const response = await fetchImpl('https://business-api.tiktok.com/open_api/v1.3/smart_plus/campaign/status/update/', {
        method: 'POST',
        headers: {
          'Access-Token': bundle.access_token,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ advertiser_id: advertiserId, campaign_ids: campaignIds, operation_status: operationStatus }),
        signal: AbortSignal.timeout(30000),
      });
      const payload = await response.json().catch(() => null) as any;
      if (!response.ok || payload?.code !== 0) {
        return res.status(502).json({ error: safeText(payload?.message, 300) || 'TikTok could not update the campaign status.' });
      }
      return res.json({ updated: campaignIds, operationStatus, requestId: safeText(payload?.request_id, 120) || null });
    } catch (error: any) {
      return res.status(502).json({ error: error?.message || 'Unable to update TikTok campaign status.' });
    }
  });

  app.get('/api/integrations/tiktok_ads/report', requireAuth, async (req: any, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      if (!serviceDb) return res.status(503).json({ error: 'Secure provider storage is unavailable.' });
      const { orgId, error } = resolveWorkspace(req);
      if (error) return res.status(400).json({ error });
      if (!(await assertOrgAccess(req, res, orgId, ['integrations.read', 'ads.read']))) return;
      const bundle = await providerBundle(serviceDb, orgId, 'tiktok_ads', fetchImpl);
      const { data: connection } = await serviceDb.from('integration_connections').select('external_account_id')
        .eq('organization_id', orgId).eq('provider_key', 'tiktok_ads').maybeSingle();
      const advertiserId = safeText(req.query.advertiserId, 100) || safeText(connection?.external_account_id, 100);
      const ids = Array.isArray((bundle as any).advertiser_ids) ? (bundle as any).advertiser_ids.map((id: unknown) => String(id)) : [];
      if (!ids.includes(advertiserId)) return res.status(400).json({ error: 'Select an authorized TikTok advertiser account first.' });
      const datePattern = /^\d{4}-\d{2}-\d{2}$/;
      const endDate = safeText(req.query.endDate, 10);
      const startDate = safeText(req.query.startDate, 10);
      if (!datePattern.test(startDate) || !datePattern.test(endDate) || startDate > endDate) {
        return res.status(400).json({ error: 'Provide a valid TikTok reporting date range.' });
      }
      const start = new Date(`${startDate}T00:00:00.000Z`).getTime();
      const end = new Date(`${endDate}T00:00:00.000Z`).getTime();
      const days = Math.floor((end - start) / 86400000) + 1;
      if (!Number.isFinite(start) || !Number.isFinite(end) || days > 30) {
        return res.status(400).json({ error: 'TikTok daily campaign reports support a maximum 30-day date range.' });
      }
      const response = await fetchImpl('https://business-api.tiktok.com/open_api/v2.0/report/integrated/get/', {
        method: 'POST',
        headers: {
          'Access-Token': bundle.access_token,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          advertiser_ids: [advertiserId],
          dimensions: ['campaign_id', 'stat_time_day'],
          metrics: ['campaign_name', 'spend', 'impressions', 'clicks', 'reach', 'conversion', 'cost_per_conversion', 'ctr'],
          start_date: startDate,
          end_date: endDate,
          query_in_utc0: true,
        }),
        signal: AbortSignal.timeout(30000),
      });
      const payload = await response.json().catch(() => null) as any;
      if (!response.ok || payload?.code !== 0) return res.status(502).json({ error: safeText(payload?.message, 300) || 'TikTok reporting request failed.' });
      return res.json({ rows: payload?.data?.list || [], pageInfo: payload?.data?.page_info || null });
    } catch (error: any) {
      return res.status(502).json({ error: error?.message || 'Unable to retrieve TikTok Ads reporting.' });
    }
  });
}
