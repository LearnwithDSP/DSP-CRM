import crypto from 'node:crypto';
import type { Express, NextFunction, Response } from 'express';
import type { SupabaseClient } from '@supabase/supabase-js';
import { resolveTrustedActiveWorkspaceOrgId, UUID_REGEX, detectMagicMimeType, ALLOWED_VIDEO_MIME_TYPES } from './paddyBrandRepo.ts';
import { checkMutationAllowedAndQuotaLive, incrementUsageCounterLive } from './trialEngine.ts';
import { isR2Configured, putR2Object, R2_STORAGE_BUCKET } from './r2Storage.ts';
import { scanUploadedBuffer } from './malwareScanner.ts';
import { enforceSharedApiRateLimit } from './sharedApiRateLimit.ts';

type Auth = (req: any, res: Response, next: NextFunction) => any;
type Authorize = (req: any, res: Response, orgId: string, permission?: string | string[]) => Promise<boolean>;
type Options = { serviceDb: SupabaseClient | null; requireAuth: Auth; assertOrgAccess: Authorize; fetchImpl?: typeof fetch };
const RUNWAY_VERSION = '2024-11-06';
const MODELS = new Set(['seedance2_5_flash','seedance2_5']);
const RATIOS = new Set(['1280:720','720:1280']);
const DURATIONS = new Set([5,8,10]);
const safeMessage = (value: unknown) => String(value || '').slice(0, 1200);

async function validateRunwayKey(fetchImpl: typeof fetch, key: string): Promise<void> {
  const response = await fetchImpl('https://api.dev.runwayml.com/v1/tasks/00000000-0000-4000-8000-000000000000', {
    method: 'GET',
    headers: { Authorization: 'Bearer ' + key, 'X-Runway-Version': RUNWAY_VERSION },
    signal: AbortSignal.timeout(15000),
  });
  if (response.status === 401 || response.status === 403) throw new Error('Runway rejected this API key. Check that it was copied from the Developer Portal project API Keys page.');
  if (response.status === 404 || response.ok) return;
  // Do not return or log raw provider response bodies; they may contain identifiers
  // or request details that should stay on the server.
  throw new Error(`Runway API key validation failed (${response.status}). Check the key and project permissions in the Runway Developer Portal.`);
}

async function runwayRequest(fetchImpl: typeof fetch, path: string, key: string, init: RequestInit = {}) {
  const response = await fetchImpl('https://api.dev.runwayml.com/v1' + path, {
    ...init,
    headers: {
      Authorization: 'Bearer ' + key,
      'X-Runway-Version': RUNWAY_VERSION,
      'Content-Type': 'application/json',
      ...(init.headers || {}),
    },
    signal: init.signal || AbortSignal.timeout(45_000),
  });
  const payload: any = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = payload?.error || payload?.message || payload?.detail || `Runway API request failed (${response.status}).`;
    const error: any = new Error(typeof message === 'string' ? message : JSON.stringify(message));
    error.status = response.status === 401 || response.status === 403 ? 422 : 502;
    throw error;
  }
  return payload;
}

export function registerAiVideoRoutes(app: Express, options: Options): void {
  const { serviceDb, requireAuth, assertOrgAccess } = options;
  const fetchImpl = options.fetchImpl || fetch;
  const dbOrFail = (res: Response) => {
    if (!serviceDb) res.status(503).json({ error: 'AI Video service is unavailable.' });
    return serviceDb;
  };
  const resolveOrg = async (req: any, res: Response, permission: string | string[]) => {
    const { orgId, error } = resolveTrustedActiveWorkspaceOrgId(req);
    if (error) { res.status(400).json({ error }); return null; }
    if (!(await assertOrgAccess(req, res, orgId, permission))) return null;
    return orgId;
  };
  const runwayKey = async (db: SupabaseClient, userId: string) => {
    const { data, error } = await db.rpc('get_user_runway_secret', { p_user_id: userId });
    if (error || typeof data !== 'string' || !data) throw new Error('Connect your Runway Developer API key before generating video.');
    return data;
  };

  app.get('/api/ai-video/connection', requireAuth, async (req: any, res) => {
    const db = dbOrFail(res); if (!db) return;
    const userId = String(req.user?.id || '');
    if (!UUID_REGEX.test(userId)) return res.status(401).json({ error: 'Authentication required.' });
    const { data, error } = await db.from('user_runway_connections')
      .select('project_label,connected_at,last_validated_at,credit_balance')
      .eq('user_id', userId).maybeSingle();
    if (error) return res.status(503).json({ error: 'Could not load Runway connection status.' });
    return res.setHeader('Cache-Control', 'no-store').json({ connected: Boolean(data), connection: data || null });
  });

  app.post('/api/ai-video/connect', requireAuth, async (req: any, res) => {
    const db = dbOrFail(res); if (!db) return;
    const orgId = await resolveOrg(req, res, 'ai.use'); if (!orgId) return;
    if (!(await enforceSharedApiRateLimit(serviceDb, req, res, {
      scope: 'ai-video-connect',
      organizationId: orgId,
      windowSeconds: 3600,
      maxRequests: 5,
      message: 'Video-provider connection checks are temporarily rate-limited. Please wait before trying another API key.',
    }))) return;
    const userId = String(req.user?.id || '');
    const apiKey = String(req.body?.apiKey || '').trim();
    const projectLabel = String(req.body?.projectLabel || 'DSP SMART Video Studio').trim().slice(0, 120);
    if (!UUID_REGEX.test(userId)) return res.status(401).json({ error: 'Authentication required.' });
    if (!/^key_[A-Za-z0-9_-]{20,}$/.test(apiKey)) return res.status(400).json({ error: 'Enter the full Runway Developer API key beginning with key_. Copy it from your project API Keys page.' });
    try {
      await validateRunwayKey(fetchImpl, apiKey);
      const { error: storeError } = await db.rpc('store_user_runway_secret', { p_user_id: userId, p_secret: apiKey });
      if (storeError) throw new Error('Runway key could not be stored securely in Supabase Vault.');
      const { error: upsertError } = await db.from('user_runway_connections').upsert({
        user_id: userId, project_label: projectLabel, last_validated_at: new Date().toISOString(),
        credit_balance: null,
        updated_at: new Date().toISOString(),
      }, { onConflict: 'user_id' });
      if (upsertError) throw new Error('Runway key was validated but connection details could not be saved.');
      return res.setHeader('Cache-Control', 'no-store').json({
        connected: true, creditBalance: null,
        tier: null,
      });
    } catch (error: any) {
      return res.status(error?.status || 422).json({ error: error?.message || 'Runway connection could not be verified.' });
    }
  });

  app.delete('/api/ai-video/connection', requireAuth, async (req: any, res) => {
    const db = dbOrFail(res); if (!db) return;
    const userId = String(req.user?.id || '');
    if (!UUID_REGEX.test(userId)) return res.status(401).json({ error: 'Authentication required.' });
    const { error: vaultError } = await db.rpc('delete_user_runway_secret', { p_user_id: userId });
    if (vaultError) return res.status(503).json({ error: 'Runway credential could not be revoked from Vault.' });
    const { error } = await db.from('user_runway_connections').delete().eq('user_id', userId);
    if (error) return res.status(503).json({ error: 'Runway connection metadata could not be removed.' });
    return res.json({ disconnected: true });
  });

  app.get('/api/ai-video/generations', requireAuth, async (req: any, res) => {
    const db = dbOrFail(res); if (!db) return;
    const orgId = await resolveOrg(req, res, ['content.read','content.write']); if (!orgId) return;
    const userId = String(req.user?.id || '');
    const { data, error } = await db.from('ai_video_generations')
      .select('id,provider_task_id,model,prompt,aspect_ratio,duration_seconds,status,output_url,asset_id,error_message,created_at,updated_at')
      .eq('organization_id', orgId).eq('created_by', userId).order('created_at', { ascending: false }).limit(50);
    if (error) return res.status(503).json({ error: 'Could not load video generation history.' });
    return res.setHeader('Cache-Control', 'no-store').json({ generations: data || [] });
  });

  app.post('/api/ai-video/generate', requireAuth, async (req: any, res) => {
    const db = dbOrFail(res); if (!db) return;
    const orgId = await resolveOrg(req, res, 'ai.use'); if (!orgId) return;
    if (!(await assertOrgAccess(req, res, orgId, 'content.write'))) return;
    if (!(await enforceSharedApiRateLimit(serviceDb, req, res, {
      scope: 'ai-video-generate',
      organizationId: orgId,
      windowSeconds: 3600,
      maxRequests: 3,
      message: 'Video generation is temporarily rate-limited to protect your workspace and provider credits. Please wait before starting another video.',
    }))) return;
    const userId = String(req.user?.id || '');
    if (!UUID_REGEX.test(userId)) return res.status(401).json({ error: 'Authentication required.' });
    if (!isR2Configured()) return res.status(503).json({ error: 'A supported media storage provider must be configured before generating videos so completed files can be stored securely.' });
    const prompt = String(req.body?.prompt || '').trim();
    const model = String(req.body?.model || 'seedance2_5_flash');
    const ratio = String(req.body?.ratio || '1280:720');
    const duration = Number(req.body?.duration || 5);
    if (prompt.length < 12 || prompt.length > 1000) return res.status(400).json({ error: 'Write a specific video prompt between 12 and 1,000 characters.' });
    if (!MODELS.has(model)) return res.status(400).json({ error: 'Choose a supported Runway video model.' });
    if (!RATIOS.has(ratio)) return res.status(400).json({ error: 'Choose a supported landscape or portrait aspect ratio.' });
    if (!DURATIONS.has(duration)) return res.status(400).json({ error: 'Choose a supported 5, 8 or 10 second duration.' });
    try {
      const key = await runwayKey(db, userId);
      const task = await runwayRequest(fetchImpl, '/text_to_video', key, {
        method: 'POST', body: JSON.stringify({ model, promptText: prompt, ratio, duration }),
      });
      const taskId = String(task?.id || '');
      if (!taskId) throw new Error('Runway did not return a generation task ID.');
      const { data, error } = await db.from('ai_video_generations').insert({
        organization_id: orgId, created_by: userId, provider: 'runway', provider_task_id: taskId,
        model, prompt, aspect_ratio: ratio, duration_seconds: duration, status: 'PENDING',
      }).select('id,provider_task_id,model,prompt,aspect_ratio,duration_seconds,status,created_at').single();
      if (error || !data) throw new Error('The video task started, but its history record could not be saved. Keep this task ID: ' + taskId);
      return res.status(201).json({ generation: data });
    } catch (error: any) {
      return res.status(error?.status || 502).json({ error: error?.message || 'Could not start video generation.' });
    }
  });

  app.get('/api/ai-video/generations/:id', requireAuth, async (req: any, res) => {
    const db = dbOrFail(res); if (!db) return;
    const orgId = await resolveOrg(req, res, ['content.read','content.write']); if (!orgId) return;
    const userId = String(req.user?.id || '');
    const id = String(req.params.id || '');
    if (!UUID_REGEX.test(id)) return res.status(400).json({ error: 'Invalid generation ID.' });
    const { data: row, error } = await db.from('ai_video_generations').select('*')
      .eq('id', id).eq('organization_id', orgId).eq('created_by', userId).maybeSingle();
    if (error || !row) return res.status(404).json({ error: 'Video generation was not found in this workspace.' });
    if (row.status === 'SUCCEEDED' || row.status === 'FAILED' || row.status === 'CANCELED') {
      return res.setHeader('Cache-Control', 'no-store').json({ generation: row });
    }
    try {
      const key = await runwayKey(db, userId);
      const task = await runwayRequest(fetchImpl, '/tasks/' + encodeURIComponent(row.provider_task_id), key, { method: 'GET', headers: {} });
      const providerStatus = String(task?.status || 'PENDING').toUpperCase();
      const status = providerStatus === 'CANCELLED' ? 'CANCELED' : providerStatus;
      if (status === 'FAILED' || status === 'CANCELED') {
        const message = safeMessage(task?.failure || task?.error || 'Runway video generation did not complete.');
        await db.from('ai_video_generations').update({ status, error_message: message, updated_at: new Date().toISOString() }).eq('id', id);
        return res.json({ generation: { ...row, status, error_message: message } });
      }
      if (status !== 'SUCCEEDED') {
        await db.from('ai_video_generations').update({ status: status === 'RUNNING' ? 'RUNNING' : 'PENDING', updated_at: new Date().toISOString() }).eq('id', id);
        return res.json({ generation: { ...row, status: status === 'RUNNING' ? 'RUNNING' : 'PENDING' } });
      }
      const outputUrl = Array.isArray(task?.output) ? String(task.output[0] || '') : String(task?.output || '');
      if (!/^https:\/\//i.test(outputUrl)) throw new Error('Runway marked the task complete but did not return a valid HTTPS output URL.');
      const outputResponse = await fetchImpl(outputUrl, { signal: AbortSignal.timeout(90_000) });
      if (!outputResponse.ok) throw new Error('The completed video could not be downloaded from Runway.');
      const buffer = Buffer.from(await outputResponse.arrayBuffer());
      if (!buffer.length || buffer.length > 500 * 1024 * 1024) throw new Error('The generated video is empty or exceeds the 500 MB storage limit.');
      const sizeMb = Math.max(0.01, buffer.length / (1024 * 1024));
      const gate = await checkMutationAllowedAndQuotaLive(db, orgId, 'storage_mb', sizeMb);
      if (!gate.allowed) throw new Error(gate.reason || 'Workspace storage allowance is insufficient for this generated video.');
      const detectedMime = detectMagicMimeType(buffer);
      if (!detectedMime || !ALLOWED_VIDEO_MIME_TYPES.has(detectedMime)) {
        throw new Error('Generated video was rejected because its file signature is not a supported video format.');
      }
      const responseMimeType = outputResponse.headers.get('content-type')?.split(';')[0] || '';
      if (responseMimeType.startsWith('video/') && responseMimeType !== detectedMime) {
        throw new Error('Generated video content type did not match the actual file signature.');
      }
      const mimeType = detectedMime;
      await scanUploadedBuffer(buffer, mimeType);
      const extension = mimeType === 'video/webm' ? 'webm' : mimeType === 'video/quicktime' ? 'mov' : 'mp4';
      const assetId = crypto.randomUUID();
      const storagePath = orgId + '/ai-video/' + assetId + '.' + extension;
      await putR2Object(storagePath, buffer, mimeType);
      const assetName = 'Paddy AI Video ' + new Date().toISOString().replace(/[:.]/g, '-');
      const { data: asset, error: assetError } = await db.from('brand_creative_assets').insert({
        id: assetId, organization_id: orgId, asset_role: 'video', category: 'content_library',
        tags: ['ai_video','content_studio'], title: assetName, file_name: assetId + '.' + extension,
        mime_type: mimeType, file_size_bytes: buffer.length, storage_bucket: R2_STORAGE_BUCKET,
        storage_path: storagePath, binary_data_base64: null, approval_status: 'approved', created_by: userId,
      }).select('id,title,file_name,mime_type,file_size_bytes,storage_bucket,storage_path').single();
      if (assetError || !asset) {
        await import('./r2Storage.ts').then(({ deleteR2Object }) => deleteR2Object(storagePath)).catch(() => {});
        throw new Error('Video file was stored, but the media-library record could not be saved.');
      }
      await incrementUsageCounterLive(db, orgId, { storageMb: sizeMb });
      const { data: updated, error: updateError } = await db.from('ai_video_generations').update({
        status: 'SUCCEEDED', output_url: outputUrl, asset_id: assetId, updated_at: new Date().toISOString(),
      }).eq('id', id).select('*').single();
      if (updateError || !updated) throw new Error('Video was saved to the media library, but generation history could not be updated.');
      return res.setHeader('Cache-Control', 'no-store').json({ generation: updated, asset });
    } catch (error: any) {
      const storageFailure = error?.errorCategory === 'storage' ||
        String(error?.code || '').startsWith('R2_') ||
        /cloudflare r2|backblaze b2|media storage|object storage/i.test(String(error?.message || ''));
      return res.status(storageFailure ? 502 : (error?.status || 502)).json({
        error: storageFailure
          ? 'The generated video could not be saved to your workspace media library. Please retry.'
          : (error?.message || 'Could not refresh video generation status.'),
      });
    }
  });
}
