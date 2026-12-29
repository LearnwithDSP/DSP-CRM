import type { Express, NextFunction, Response } from 'express';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { CampaignSectionKey, UserProfile } from '../src/types/dspSmart.ts';
import { checkMutationAllowedAndQuotaLive } from './trialEngine.ts';
import {
  appendCreativeMemoryDb,
  deleteBrandAssetDb,
  getBrandProfileDb,
  listBrandAssetsDb,
  loadAssetBinaryForOrgDb,
  resolveTrustedActiveWorkspaceOrgId,
  storeBrandAssetDb,
  upsertBrandProfileDb,
  UUID_REGEX,
} from './paddyBrandRepo.ts';
import {
  createOpenAiTextClient,
  detectMissingBriefQuestions,
  generateCampaignBlueprintWithPaddy,
  getCampaignBlueprintByIdDb,
  listCampaignBlueprintsDb,
  loadTenantStrategyContextDb,
  type OpenAiTextClient,
} from './paddyArchitect.ts';
import {
  adaptCreativeFormatsDb,
  generateCreativeVisualDb,
  replaceCreativeWithUploadDb,
  reviewCreativeDb,
  saveCompositedCreativeAssetDb,
  updateCreativeCopyAndSpecDb,
  type OpenAiImageGenerator,
} from './paddyCreativeStudio.ts';
import {
  approveCampaignBlueprintDb,
  authorizeCampaignLaunchDb,
  fetchMetaCapabilitiesForOrg,
  publishApprovedCampaignToMetaDb,
  searchMetaTargetingInterests,
  updateBlueprintSectionDb,
} from './metaExecution.ts';
import {
  analyzeContinuousCampaignLearningDb,
  buildAndromedaReadinessReport,
} from './paddyAndromedaEngine.ts';
import { recordPaddyApprovalEventDb } from './paddyArchitect.ts';
import { enforceSharedApiRateLimit } from './sharedApiRateLimit.ts';

type AuthMiddleware = (req: any, res: Response, next: NextFunction) => any;
type OrgAuthorizer = (
  req: any,
  res: Response,
  orgId: string,
  permission?: string | string[]
) => Promise<boolean>;

export interface PaddyRoutesOptions {
  serviceDb: SupabaseClient | null;
  requireAuth: AuthMiddleware;
  assertOrgAccess: OrgAuthorizer;
  textClient?: OpenAiTextClient;
  imageGenerator?: OpenAiImageGenerator;
  fetchImpl?: typeof fetch;
}

const VALID_SECTION_KEYS = new Set<CampaignSectionKey>([
  'overview',
  'strategy',
  'conversion',
  'audiences',
  'budget',
  'placements',
  'creative_concepts',
  'ad_copy',
  'creatives',
  'tracking',
]);

function getDb(req: any, fallbackServiceDb: SupabaseClient | null): SupabaseClient | null {
  return fallbackServiceDb || req.dbClient || null;
}

function handleRouteError(res: Response, err: any, fallbackMessage: string) {
  const status = Number(err?.status) || 500;
  const payload: Record<string, any> = {
    error: err?.message || fallbackMessage,
  };
  if (err?.upgradeRequired) {
    payload.upgradeRequired = true;
    payload.upgradePrompt = err.upgradePrompt;
  }
  return res.status(status >= 400 && status < 600 ? status : 500).json(payload);
}

export function registerPaddyRoutes(app: Express, options: PaddyRoutesOptions): void {
  const {
    serviceDb,
    requireAuth,
    assertOrgAccess,
    textClient,
    imageGenerator,
    fetchImpl = fetch,
  } = options;

  // ---------------------------------------------------------------------------
  // PHASE A: BRAND IDENTITY, KNOWLEDGE & PERSISTENT MEMORY
  // ---------------------------------------------------------------------------
  app.get('/api/paddy/brand-profile', requireAuth, async (req: any, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const db = getDb(req, serviceDb);
      if (!db) return res.status(503).json({ error: 'Database is not configured.' });

      const { orgId, error } = resolveTrustedActiveWorkspaceOrgId(req);
      if (error) return res.status(400).json({ error });
      if (!(await assertOrgAccess(req, res, orgId, ['ads.read', 'org.manage', 'content.read']))) return;

      const profile = await getBrandProfileDb(db, orgId);
      return res.json(profile);
    } catch (err) {
      return handleRouteError(res, err, 'Unable to load brand profile.');
    }
  });

  app.put('/api/paddy/brand-profile', requireAuth, async (req: any, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const db = getDb(req, serviceDb);
      if (!db) return res.status(503).json({ error: 'Database is not configured.' });

      const { orgId, error } = resolveTrustedActiveWorkspaceOrgId(req);
      if (error) return res.status(400).json({ error });
      if (!(await assertOrgAccess(req, res, orgId, ['ads.write', 'content.write', 'org.manage']))) return;

      const actor = req.user as UserProfile;
      const saved = await upsertBrandProfileDb(db, orgId, req.body || {}, actor);
      return res.json(saved);
    } catch (err) {
      return handleRouteError(res, err, 'Unable to save brand profile.');
    }
  });

  app.post('/api/paddy/brand-profile/memory', requireAuth, async (req: any, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const db = getDb(req, serviceDb);
      if (!db) return res.status(503).json({ error: 'Database is not configured.' });

      const { orgId, error } = resolveTrustedActiveWorkspaceOrgId(req);
      if (error) return res.status(400).json({ error });
      if (!(await assertOrgAccess(req, res, orgId, ['ads.write', 'approvals.review', 'org.manage']))) return;

      const actor = req.user as UserProfile;
      const saved = await appendCreativeMemoryDb(db, orgId, req.body || {}, actor);
      return res.json(saved);
    } catch (err) {
      return handleRouteError(res, err, 'Unable to update Paddy brand memory.');
    }
  });

  // ---------------------------------------------------------------------------
  // PHASE A: CREATIVE & BRAND ASSET LIBRARY (TENANT-ISOLATED)
  // ---------------------------------------------------------------------------
  app.get('/api/paddy/assets', requireAuth, async (req: any, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const db = getDb(req, serviceDb);
      if (!db) return res.status(503).json({ error: 'Database is not configured.' });

      const { orgId, error } = resolveTrustedActiveWorkspaceOrgId(req);
      if (error) return res.status(400).json({ error });
      if (!(await assertOrgAccess(req, res, orgId, ['ads.read', 'content.read', 'org.manage']))) return;

      const assets = await listBrandAssetsDb(db, orgId, {
        role: typeof req.query?.role === 'string' ? req.query.role : undefined,
        campaignBlueprintId:
          typeof req.query?.campaignBlueprintId === 'string'
            ? req.query.campaignBlueprintId
            : undefined,
        creativeId: typeof req.query?.creativeId === 'string' ? req.query.creativeId : undefined,
      });
      return res.json({ assets });
    } catch (err) {
      return handleRouteError(res, err, 'Unable to load brand assets.');
    }
  });

  app.post('/api/paddy/assets/upload', requireAuth, async (req: any, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const db = getDb(req, serviceDb);
      if (!db) return res.status(503).json({ error: 'Database is not configured.' });

      const { orgId, error } = resolveTrustedActiveWorkspaceOrgId(req);
      if (error) return res.status(400).json({ error });
      if (!(await assertOrgAccess(req, res, orgId, ['ads.write', 'content.write', 'org.manage']))) return;

      const { title, assetRole, category, tags, fileName, mimeType, dataBase64, campaignBlueprintId } =
        req.body || {};

      if (!title || !assetRole || !dataBase64) {
        return res.status(400).json({ error: 'Asset title, assetRole, and file data are required.' });
      }

      const estimatedMb = Math.max(0.01, (String(dataBase64).length * 0.75) / (1024 * 1024));
      const storageGate = await checkMutationAllowedAndQuotaLive(db, orgId, 'storage_mb', estimatedMb);
      if (!storageGate.allowed) return res.status(storageGate.statusCode).json({
        error: storageGate.reason, upgradeRequired: true, quota: storageGate.upgradePrompt,
      });
      const actor = req.user as UserProfile;
      const stored = await storeBrandAssetDb(db, {
        organizationId: orgId,
        actor,
        title: String(title),
        assetRole,
        category,
        tags: Array.isArray(tags) ? tags : [],
        fileName,
        mimeTypeHint: mimeType,
        dataBase64,
        campaignBlueprintId,
        approvalStatus: 'approved',
      });
      return res.status(201).json(stored);
    } catch (err: any) {
      if (!err?.status && err?.message) {
        err.status = 400;
      }
      return handleRouteError(res, err, 'Asset upload failed.');
    }
  });

  app.get('/api/paddy/assets/:id/file', requireAuth, async (req: any, res) => {
    res.setHeader('Cache-Control', 'private, max-age=300');
    try {
      const db = getDb(req, serviceDb);
      if (!db) return res.status(503).json({ error: 'Database is not configured.' });

      const { orgId, error } = resolveTrustedActiveWorkspaceOrgId(req);
      if (error) return res.status(400).json({ error });
      if (!(await assertOrgAccess(req, res, orgId, ['ads.read', 'content.read', 'approvals.review', 'org.manage']))) return;

      const loaded = await loadAssetBinaryForOrgDb(db, orgId, req.params.id);
      if (!loaded) {
        return res.status(404).json({ error: 'Asset not found in active workspace.' });
      }
      res.setHeader('Content-Type', loaded.asset.mimeType);
      res.setHeader('Content-Disposition', `inline; filename="${loaded.asset.fileName}"`);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      return res.send(loaded.buffer);
    } catch (err) {
      return handleRouteError(res, err, 'Unable to load asset binary.');
    }
  });

  app.delete('/api/paddy/assets/:id', requireAuth, async (req: any, res) => {
    try {
      const db = getDb(req, serviceDb);
      if (!db) return res.status(503).json({ error: 'Database is not configured.' });

      const { orgId, error } = resolveTrustedActiveWorkspaceOrgId(req);
      if (error) return res.status(400).json({ error });
      if (!(await assertOrgAccess(req, res, orgId, ['ads.write', 'content.write', 'org.manage']))) return;

      const actor = req.user as UserProfile;
      const deleted = await deleteBrandAssetDb(db, orgId, req.params.id, actor);
      if (!deleted) return res.status(404).json({ error: 'Asset not found.' });
      return res.json({ deleted: true });
    } catch (err) {
      return handleRouteError(res, err, 'Unable to delete asset.');
    }
  });

  // ---------------------------------------------------------------------------
  // META CAPABILITIES & TARGETING SEARCH (READ-ONLY)
  // ---------------------------------------------------------------------------
  app.get('/api/integrations/meta/capabilities', requireAuth, async (req: any, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const db = getDb(req, serviceDb);
      if (!db) return res.status(503).json({ error: 'Database is not configured.' });

      const { orgId, error } = resolveTrustedActiveWorkspaceOrgId(req);
      if (error) return res.status(400).json({ error });
      if (!(await assertOrgAccess(req, res, orgId, ['ads.read', 'integrations.read']))) return;

      const caps = await fetchMetaCapabilitiesForOrg(db, orgId, fetchImpl);
      return res.json(caps);
    } catch (err) {
      return handleRouteError(res, err, 'Unable to retrieve Meta capabilities.');
    }
  });

  app.get('/api/integrations/meta/interests', requireAuth, async (req: any, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const db = getDb(req, serviceDb);
      if (!db) return res.status(503).json({ error: 'Database is not configured.' });

      const { orgId, error } = resolveTrustedActiveWorkspaceOrgId(req);
      if (error) return res.status(400).json({ error });
      if (!(await assertOrgAccess(req, res, orgId, ['ads.read', 'ads.write']))) return;

      const q = typeof req.query?.q === 'string' ? req.query.q.trim() : '';
      if (!q) return res.json({ interests: [] });

      const interests = await searchMetaTargetingInterests(db, orgId, [q], fetchImpl);
      return res.json({ interests });
    } catch (err) {
      return handleRouteError(res, err, 'Unable to search Meta targeting interests.');
    }
  });

  // ---------------------------------------------------------------------------
  // PHASE B: PADDY AI CAMPAIGN ARCHITECT
  // ---------------------------------------------------------------------------
  app.get('/api/paddy/campaigns', requireAuth, async (req: any, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const db = getDb(req, serviceDb);
      if (!db) return res.status(503).json({ error: 'Database is not configured.' });

      const { orgId, error } = resolveTrustedActiveWorkspaceOrgId(req);
      if (error) return res.status(400).json({ error });
      if (!(await assertOrgAccess(req, res, orgId, ['ads.read', 'approvals.review']))) return;

      const blueprints = await listCampaignBlueprintsDb(db, orgId);
      return res.json({ blueprints });
    } catch (err) {
      return handleRouteError(res, err, 'Unable to load Paddy campaign blueprints.');
    }
  });

  app.get('/api/paddy/campaigns/:id', requireAuth, async (req: any, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const db = getDb(req, serviceDb);
      if (!db) return res.status(503).json({ error: 'Database is not configured.' });

      const { orgId, error } = resolveTrustedActiveWorkspaceOrgId(req);
      if (error) return res.status(400).json({ error });
      if (!(await assertOrgAccess(req, res, orgId, ['ads.read', 'approvals.review']))) return;

      const blueprint = await getCampaignBlueprintByIdDb(db, orgId, req.params.id);
      if (!blueprint) return res.status(404).json({ error: 'Campaign blueprint not found.' });
      return res.json(blueprint);
    } catch (err) {
      return handleRouteError(res, err, 'Unable to load campaign blueprint.');
    }
  });

  app.get('/api/paddy/campaigns/:id/events', requireAuth, async (req: any, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const db = getDb(req, serviceDb);
      if (!db) return res.status(503).json({ error: 'Database is not configured.' });

      const { orgId, error } = resolveTrustedActiveWorkspaceOrgId(req);
      if (error) return res.status(400).json({ error });
      if (!(await assertOrgAccess(req, res, orgId, ['ads.read', 'approvals.review']))) return;

      if (!UUID_REGEX.test(req.params.id)) {
        return res.status(400).json({ error: 'Invalid campaign blueprint ID.' });
      }
      const { data, error: qErr } = await db
        .from('paddy_approval_events')
        .select('*')
        .eq('organization_id', orgId)
        .eq('campaign_blueprint_id', req.params.id)
        .order('created_at', { ascending: false })
        .limit(100);
      if (qErr) return res.status(400).json({ error: qErr.message });

      const events = (data || []).map((r: any) => ({
        id: r.id,
        organizationId: r.organization_id,
        campaignBlueprintId: r.campaign_blueprint_id,
        creativeId: r.creative_id,
        actorUserId: r.actor_user_id,
        actorName: r.actor_name,
        eventType: r.event_type,
        details: r.details,
        metadata: r.metadata || {},
        createdAt: r.created_at,
      }));
      return res.json({ events });
    } catch (err) {
      return handleRouteError(res, err, 'Unable to load approval events.');
    }
  });

  app.post('/api/paddy/campaigns/brief-check', requireAuth, async (req: any, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const db = getDb(req, serviceDb);
      if (!db) return res.status(503).json({ error: 'Database is not configured.' });

      const { orgId, error } = resolveTrustedActiveWorkspaceOrgId(req);
      if (error) return res.status(400).json({ error });
      if (!(await assertOrgAccess(req, res, orgId, ['ads.write', 'ai.use']))) return;
      if (!(await enforceSharedApiRateLimit(serviceDb, req, res, {
        scope: 'paddy-brief-check',
        organizationId: orgId,
        windowSeconds: 600,
        maxRequests: 20,
        message: 'Campaign brief checks are temporarily rate-limited. Please wait before checking another brief.',
      }))) return;

      const ctx = await loadTenantStrategyContextDb(db, orgId);
      const questions = detectMissingBriefQuestions(req.body?.brief || {}, ctx.brandProfile, ctx.assets);
      return res.json({
        readyToPlan: questions.filter((q) => q.required).length === 0,
        questions,
        brandSummary: {
          businessName: ctx.brandProfile.businessName,
          productsCount: ctx.brandProfile.productsServices.length,
          uspsCount: ctx.brandProfile.usps.length,
          assetsCount: ctx.assets.length,
        },
      });
    } catch (err) {
      return handleRouteError(res, err, 'Unable to inspect campaign brief.');
    }
  });

  app.post('/api/paddy/campaigns/plan', requireAuth, async (req: any, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const db = getDb(req, serviceDb);
      if (!db) return res.status(503).json({ error: 'Database is not configured.' });

      const { orgId, error } = resolveTrustedActiveWorkspaceOrgId(req);
      if (error) return res.status(400).json({ error });
      if (!(await assertOrgAccess(req, res, orgId, ['ads.write']))) return;
      if (!(await enforceSharedApiRateLimit(serviceDb, req, res, {
        scope: 'paddy-campaign-plan',
        organizationId: orgId,
        windowSeconds: 300,
        maxRequests: 8,
        message: 'Paddy campaign planning is temporarily rate-limited for this user. Please wait before generating another plan.',
      }))) return;

      const actor = req.user as UserProfile;
      const caps = await fetchMetaCapabilitiesForOrg(db, orgId, fetchImpl);
      const blueprint = await generateCampaignBlueprintWithPaddy({
        db,
        orgId,
        actor,
        rawBrief: req.body?.brief || {},
        followUpAnswers: req.body?.followUpAnswers || {},
        adAccountId: caps.adAccountId,
        availablePixels: caps.pixels,
        availablePages: caps.pages,
        metaCapabilities: caps,
        textClient,
        verifyInterestsFn: caps.connected
          ? (names) => searchMetaTargetingInterests(db, orgId, names, fetchImpl)
          : undefined,
      });
      return res.status(201).json(blueprint);
    } catch (err) {
      return handleRouteError(res, err, 'Paddy could not generate the campaign blueprint.');
    }
  });

  app.patch('/api/paddy/campaigns/:id/sections/:sectionKey', requireAuth, async (req: any, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const db = getDb(req, serviceDb);
      if (!db) return res.status(503).json({ error: 'Database is not configured.' });

      const { orgId, error } = resolveTrustedActiveWorkspaceOrgId(req);
      if (error) return res.status(400).json({ error });
      if (!(await assertOrgAccess(req, res, orgId, ['ads.write', 'approvals.review']))) return;

      const sectionKey = req.params.sectionKey as CampaignSectionKey;
      if (!VALID_SECTION_KEYS.has(sectionKey)) {
        return res.status(400).json({ error: 'Unsupported campaign review section.' });
      }

      const actor = req.user as UserProfile;
      const updated = await updateBlueprintSectionDb({
        db,
        orgId,
        blueprintId: req.params.id,
        sectionKey,
        sectionData: req.body?.sectionData,
        reviewStatus: req.body?.reviewStatus,
        note: req.body?.note,
        adAccountId: req.body?.adAccountId,
        actor,
      });
      return res.json(updated);
    } catch (err) {
      return handleRouteError(res, err, 'Unable to save campaign section updates.');
    }
  });

  // ---------------------------------------------------------------------------
  // PHASE C: PADDY AI CREATIVE STUDIO
  // ---------------------------------------------------------------------------
  app.post('/api/paddy/creatives/:creativeId/generate', requireAuth, async (req: any, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const db = getDb(req, serviceDb);
      if (!db) return res.status(503).json({ error: 'Database is not configured.' });

      const { orgId, error } = resolveTrustedActiveWorkspaceOrgId(req);
      if (error) return res.status(400).json({ error });
      if (!(await assertOrgAccess(req, res, orgId, ['ads.write']))) return;
      if (!(await enforceSharedApiRateLimit(serviceDb, req, res, {
        scope: 'paddy-creative-generate',
        organizationId: orgId,
        windowSeconds: 600,
        maxRequests: 5,
        message: 'Creative generation is temporarily rate-limited. Please wait before generating more images.',
      }))) return;

      const actor = req.user as UserProfile;
      const result = await generateCreativeVisualDb({
        db,
        orgId,
        creativeId: req.params.creativeId,
        actor,
        promptOverride: req.body?.promptOverride,
        referenceAssetIds: req.body?.referenceAssetIds,
        qualityMode: req.body?.qualityMode === 'pro' ? 'pro' : 'standard',
        imageGenerator,
      });
      return res.json(result);
    } catch (err) {
      return handleRouteError(res, err, 'Creative image generation failed.');
    }
  });

  app.post('/api/paddy/creatives/:creativeId/edit', requireAuth, async (req: any, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const db = getDb(req, serviceDb);
      if (!db) return res.status(503).json({ error: 'Database is not configured.' });

      const { orgId, error } = resolveTrustedActiveWorkspaceOrgId(req);
      if (error) return res.status(400).json({ error });
      if (!(await assertOrgAccess(req, res, orgId, ['ads.write']))) return;
      if (!(await enforceSharedApiRateLimit(serviceDb, req, res, {
        scope: 'paddy-creative-edit',
        organizationId: orgId,
        windowSeconds: 600,
        maxRequests: 5,
        message: 'Creative editing is temporarily rate-limited. Please wait before requesting another AI edit.',
      }))) return;

      const editInstruction = typeof req.body?.editInstruction === 'string' ? req.body.editInstruction.trim() : '';
      if (!editInstruction) {
        return res.status(400).json({ error: 'Provide an edit instruction for Paddy.' });
      }

      const actor = req.user as UserProfile;
      const result = await generateCreativeVisualDb({
        db,
        orgId,
        creativeId: req.params.creativeId,
        actor,
        editInstruction,
        referenceAssetIds: req.body?.referenceAssetIds,
        includeCurrentAsReference: true,
        qualityMode: req.body?.qualityMode === 'pro' ? 'pro' : 'standard',
        imageGenerator,
      });
      return res.json(result);
    } catch (err) {
      return handleRouteError(res, err, 'Creative image editing failed.');
    }
  });

  app.post('/api/paddy/creatives/:creativeId/adapt-formats', requireAuth, async (req: any, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const db = getDb(req, serviceDb);
      if (!db) return res.status(503).json({ error: 'Database is not configured.' });

      const { orgId, error } = resolveTrustedActiveWorkspaceOrgId(req);
      if (error) return res.status(400).json({ error });
      if (!(await assertOrgAccess(req, res, orgId, ['ads.write']))) return;
      if (!(await enforceSharedApiRateLimit(serviceDb, req, res, {
        scope: 'paddy-creative-adapt',
        organizationId: orgId,
        windowSeconds: 600,
        maxRequests: 8,
        message: 'Creative format adaptation is temporarily rate-limited. Please wait before adapting more creatives.',
      }))) return;

      const targetRatios = Array.isArray(req.body?.targetRatios) ? req.body.targetRatios : [];
      if (targetRatios.length === 0) {
        return res.status(400).json({ error: 'Select one or more target aspect ratios to adapt.' });
      }

      const actor = req.user as UserProfile;
      const adapted = await adaptCreativeFormatsDb({
        db,
        orgId,
        sourceCreativeId: req.params.creativeId,
        targetRatios,
        actor,
        imageGenerator,
      });
      return res.status(201).json({ creatives: adapted });
    } catch (err) {
      return handleRouteError(res, err, 'Unable to adapt creative formats.');
    }
  });

  app.post('/api/paddy/creatives/:creativeId/composited', requireAuth, async (req: any, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const db = getDb(req, serviceDb);
      if (!db) return res.status(503).json({ error: 'Database is not configured.' });

      const { orgId, error } = resolveTrustedActiveWorkspaceOrgId(req);
      if (error) return res.status(400).json({ error });
      if (!(await assertOrgAccess(req, res, orgId, ['ads.write']))) return;

      const { dataBase64, mimeType, overlayConfig } = req.body || {};
      if (!dataBase64) return res.status(400).json({ error: 'Composited image payload is required.' });

      const actor = req.user as UserProfile;
      const result = await saveCompositedCreativeAssetDb({
        db,
        orgId,
        creativeId: req.params.creativeId,
        dataBase64,
        mimeTypeHint: mimeType,
        overlayConfig,
        actor,
      });
      return res.json(result);
    } catch (err) {
      return handleRouteError(res, err, 'Unable to save composited creative.');
    }
  });

  app.post('/api/paddy/creatives/:creativeId/replace-upload', requireAuth, async (req: any, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const db = getDb(req, serviceDb);
      if (!db) return res.status(503).json({ error: 'Database is not configured.' });

      const { orgId, error } = resolveTrustedActiveWorkspaceOrgId(req);
      if (error) return res.status(400).json({ error });
      if (!(await assertOrgAccess(req, res, orgId, ['ads.write']))) return;

      const { dataBase64, fileName, mimeType } = req.body || {};
      if (!dataBase64 || typeof dataBase64 !== 'string') return res.status(400).json({ error: 'Uploaded replacement image is required.' });
      const replacementStorageMb = Math.max(0.01, (dataBase64.length * 0.75) / (1024 * 1024));
      const replacementStorageGate = await checkMutationAllowedAndQuotaLive(db, orgId, 'storage_mb', replacementStorageMb);
      if (!replacementStorageGate.allowed) return res.status(replacementStorageGate.statusCode).json({
        error: replacementStorageGate.reason, upgradeRequired: true, quota: replacementStorageGate.upgradePrompt,
      });

      const actor = req.user as UserProfile;
      const result = await replaceCreativeWithUploadDb({
        db,
        orgId,
        creativeId: req.params.creativeId,
        dataBase64,
        fileName,
        mimeTypeHint: mimeType,
        actor,
      });
      return res.json(result);
    } catch (err) {
      return handleRouteError(res, err, 'Unable to replace creative asset.');
    }
  });

  app.patch('/api/paddy/creatives/:creativeId', requireAuth, async (req: any, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const db = getDb(req, serviceDb);
      if (!db) return res.status(503).json({ error: 'Database is not configured.' });

      const { orgId, error } = resolveTrustedActiveWorkspaceOrgId(req);
      if (error) return res.status(400).json({ error });
      if (!(await assertOrgAccess(req, res, orgId, ['ads.write', 'approvals.review']))) return;

      const actor = req.user as UserProfile;
      const updated = await updateCreativeCopyAndSpecDb({
        db,
        orgId,
        creativeId: req.params.creativeId,
        patch: req.body || {},
        actor,
      });
      return res.json(updated);
    } catch (err) {
      return handleRouteError(res, err, 'Unable to update creative.');
    }
  });

  // ---------------------------------------------------------------------------
  // PHASE D & E: HUMAN REVIEW, APPROVAL GATE, LAUNCH AUTHORISATION & META EXECUTION
  // ---------------------------------------------------------------------------
  app.post('/api/paddy/creatives/:creativeId/review', requireAuth, async (req: any, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const db = getDb(req, serviceDb);
      if (!db) return res.status(503).json({ error: 'Database is not configured.' });

      const { orgId, error } = resolveTrustedActiveWorkspaceOrgId(req);
      if (error) return res.status(400).json({ error });
      if (!(await assertOrgAccess(req, res, orgId, ['approvals.review']))) return;

      const { decision, selectedForCampaign, comment } = req.body || {};
      if (!['approve', 'reject', 'request_revision'].includes(decision)) {
        return res.status(400).json({ error: 'Decision must be approve, reject, or request_revision.' });
      }

      const actor = req.user as UserProfile;
      const updated = await reviewCreativeDb({
        db,
        orgId,
        creativeId: req.params.creativeId,
        decision,
        selectedForCampaign,
        comment,
        actor,
      });
      return res.json(updated);
    } catch (err) {
      return handleRouteError(res, err, 'Creative review failed.');
    }
  });

  app.post('/api/paddy/campaigns/:id/approve', requireAuth, async (req: any, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const db = getDb(req, serviceDb);
      if (!db) return res.status(503).json({ error: 'Database is not configured.' });

      const { orgId, error } = resolveTrustedActiveWorkspaceOrgId(req);
      if (error) return res.status(400).json({ error });
      if (!(await assertOrgAccess(req, res, orgId, ['approvals.review']))) return;

      const actor = req.user as UserProfile;
      const updated = await approveCampaignBlueprintDb({
        db,
        orgId,
        blueprintId: req.params.id,
        actor,
        comment: req.body?.comment,
      });
      return res.json(updated);
    } catch (err) {
      return handleRouteError(res, err, 'Campaign approval failed.');
    }
  });

  app.post('/api/paddy/campaigns/:id/authorize-launch', requireAuth, async (req: any, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const db = getDb(req, serviceDb);
      if (!db) return res.status(503).json({ error: 'Database is not configured.' });

      const { orgId, error } = resolveTrustedActiveWorkspaceOrgId(req);
      if (error) return res.status(400).json({ error });
      if (!(await assertOrgAccess(req, res, orgId, ['approvals.review']))) return;

      const actor = req.user as UserProfile;
      const updated = await authorizeCampaignLaunchDb({
        db,
        orgId,
        blueprintId: req.params.id,
        confirmedLaunchIntent: Boolean(req.body?.confirmedLaunchIntent),
        actor,
      });
      return res.json(updated);
    } catch (err) {
      return handleRouteError(res, err, 'Launch authorization failed.');
    }
  });

  app.post('/api/paddy/campaigns/:id/publish-meta', requireAuth, async (req: any, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const db = getDb(req, serviceDb);
      if (!db) return res.status(503).json({ error: 'Database is not configured.' });

      const { orgId, error } = resolveTrustedActiveWorkspaceOrgId(req);
      if (error) return res.status(400).json({ error });
      if (!(await assertOrgAccess(req, res, orgId, 'ads.write'))) return;
      if (!(await assertOrgAccess(req, res, orgId, 'approvals.review'))) return;
      if (!(await enforceSharedApiRateLimit(serviceDb, req, res, {
        scope: 'paddy-meta-publish',
        organizationId: orgId,
        windowSeconds: 600,
        maxRequests: 4,
        message: 'Meta campaign publishing is temporarily rate-limited. Please inspect the existing launch status before retrying.',
      }))) return;

      const actor = req.user as UserProfile;
      const result = await publishApprovedCampaignToMetaDb({
        serviceDb: db,
        orgId,
        blueprintId: req.params.id,
        activateImmediately: Boolean(req.body?.activateImmediately),
        actor,
        fetchImpl,
      });
      return res.json(result);
    } catch (err) {
      return handleRouteError(res, err, 'Meta campaign execution failed.');
    }
  });

  // ---------------------------------------------------------------------------
  // DSP SMART — ANDROMEDA READINESS & CONTINUOUS CAMPAIGN LEARNING
  // ---------------------------------------------------------------------------
  app.post('/api/paddy/campaigns/:id/readiness', requireAuth, async (req: any, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const db = getDb(req, serviceDb);
      if (!db) return res.status(503).json({ error: 'Database is not configured.' });

      const { orgId, error } = resolveTrustedActiveWorkspaceOrgId(req);
      if (error) return res.status(400).json({ error });
      if (!(await assertOrgAccess(req, res, orgId, ['ads.read', 'approvals.review']))) return;

      const blueprint = await getCampaignBlueprintByIdDb(db, orgId, req.params.id);
      if (!blueprint) return res.status(404).json({ error: 'Campaign blueprint not found.' });

      const [brandProfile, assets, caps] = await Promise.all([
        getBrandProfileDb(db, orgId),
        listBrandAssetsDb(db, orgId),
        fetchMetaCapabilitiesForOrg(db, orgId, fetchImpl),
      ]);

      const readiness = await buildAndromedaReadinessReport({
        db,
        orgId,
        brief: blueprint.briefInput,
        brandProfile,
        assets,
        aiBlueprint: blueprint.aiBlueprint,
        creatives: blueprint.creatives,
        caps,
      });

      // Only persist onto ai_blueprint when blueprint is not approval-locked so approval_hash stays intact
      if (!['approved', 'ready_for_launch', 'publishing', 'live'].includes(blueprint.status)) {
        const nextAiBlueprint = { ...blueprint.aiBlueprint, andromedaReadiness: readiness };
        await db
          .from('paddy_campaign_blueprints')
          .update({ ai_blueprint: nextAiBlueprint })
          .eq('id', blueprint.id)
          .eq('organization_id', orgId);
      }

      return res.json({ readiness });
    } catch (err) {
      return handleRouteError(res, err, 'Unable to compute DSP SMART Andromeda Readiness report.');
    }
  });

  app.post('/api/paddy/intelligence/analyze', requireAuth, async (req: any, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const db = getDb(req, serviceDb);
      if (!db) return res.status(503).json({ error: 'Database is not configured.' });

      const { orgId, error } = resolveTrustedActiveWorkspaceOrgId(req);
      if (error) return res.status(400).json({ error });
      if (!(await assertOrgAccess(req, res, orgId, ['ads.read', 'reports.read', 'approvals.review']))) return;
      if (!(await enforceSharedApiRateLimit(serviceDb, req, res, {
        scope: 'paddy-continuous-analysis',
        organizationId: orgId,
        windowSeconds: 600,
        maxRequests: 12,
        message: 'Campaign analysis is temporarily rate-limited. Please wait before requesting another analysis.',
      }))) return;

      const creativePerformance = Array.isArray(req.body?.creativePerformance)
        ? req.body.creativePerformance
        : [];
      const currency = typeof req.body?.currency === 'string' ? req.body.currency : 'NGN';
      const wantsAi = Boolean(req.body?.useAi ?? req.body?.useOpenAi);
      const effectiveTextClient = wantsAi
        ? textClient ?? (process.env.OPENAI_API_KEY?.trim() ? createOpenAiTextClient() : undefined)
        : undefined;

      const insights = await analyzeContinuousCampaignLearningDb({
        db,
        orgId,
        creativePerformance,
        currency,
        textClient: effectiveTextClient,
      });

      const actor = req.user as UserProfile;
      await recordPaddyApprovalEventDb(db, {
        organizationId: orgId,
        actorUserId: actor.id,
        actorName: actor.fullName,
        eventType: 'PADDY_CONTINUOUS_LEARNING_ANALYZED',
        details: `Analyzed ${insights.campaignsAnalyzed} campaign(s) and ${insights.adsAnalyzed} ad(s); generated ${insights.proposedNextCampaignActions.length} human-gated optimization proposal(s).`,
      });

      return res.json(insights);
    } catch (err) {
      return handleRouteError(res, err, 'Unable to analyze continuous campaign learning.');
    }
  });
}
