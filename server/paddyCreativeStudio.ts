import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  BrandCreativeAsset,
  CreativeApprovalStatus,
  PaddyCampaignCreative,
  PaddyCreativeOverlayConfig,
  PaddyCreativeSpec,
} from '../src/types/dspSmart.ts';
import {
  getBrandProfileDb,
  loadAssetBinaryForOrgDb,
  loadMultipleReferenceAssetsForOrgDb,
  storeBrandAssetDb,
  UUID_REGEX,
} from './paddyBrandRepo.ts';
import {
  ASPECT_RATIO_DIMENSIONS,
  ASPECT_RATIO_FORMAT,
  mapCreativeRow,
  recordPaddyApprovalEventDb,
} from './paddyArchitect.ts';
import { normalizeEnvValue } from './dataStore.ts';
import {
  DEFAULT_OPENAI_IMAGE_MODEL,
  DEFAULT_OPENAI_IMAGE_PRO_MODEL,
  resolveOpenAiImageModelsConfig,
} from './openaiConfig.ts';
import { checkMutationAllowedAndQuotaLive, incrementUsageCounterLive } from './trialEngine.ts';
import { recordAuditLogDb } from './supabaseRepo.ts';

export const DEFAULT_IMAGE_MODEL = DEFAULT_OPENAI_IMAGE_MODEL;
export const DEFAULT_PRO_IMAGE_MODEL = DEFAULT_OPENAI_IMAGE_PRO_MODEL;

export interface OpenAiImageGenerator {
  generateImage(params: {
    prompt: string;
    aspectRatio: '1:1' | '4:5' | '9:16' | '1.91:1';
    qualityMode?: 'standard' | 'pro';
    referenceImages?: Array<{ id: string; mimeType: string; buffer: Buffer }>;
  }): Promise<{
    buffer: Buffer;
    mimeType: string;
    modelUsed: string;
    referenceAssetsUsed: string[];
  }>;
}

export function toOpenAiImageSize(
  ratio: '1:1' | '4:5' | '9:16' | '1.91:1'
): '1024x1024' | '1024x1536' | '1536x1024' {
  if (ratio === '4:5' || ratio === '9:16') return '1024x1536';
  if (ratio === '1.91:1') return '1536x1024';
  return '1024x1024';
}

export function createOpenAiImageGenerator(
  apiKey?: string,
  fetchImpl: typeof fetch = fetch
): OpenAiImageGenerator {
  const resolvedKey = normalizeEnvValue(apiKey ?? process.env.OPENAI_API_KEY);
  if (!resolvedKey) {
    const err: any = new Error(
      'Image generation requires OPENAI_API_KEY to be configured on the server.'
    );
    err.status = 503;
    throw err;
  }

  const { standardModel, proModel } = resolveOpenAiImageModelsConfig();

  return {
    async generateImage({ prompt, aspectRatio, qualityMode = 'standard', referenceImages = [] }) {
      const size = toOpenAiImageSize(aspectRatio);
      const hasRefs = referenceImages.length > 0;
      // Reference-image & edit workflows route through gpt-image-2.6-sunburst; standard text-to-image uses gpt-image-2.6-flare
      const model = hasRefs || qualityMode === 'pro' ? proModel : standardModel;
      const quality = qualityMode === 'pro' ? 'high' : 'medium';
      const referenceAssetsUsed: string[] = [];

      let response: Response;
      if (hasRefs) {
        const form = new FormData();
        form.append('model', model);
        form.append('prompt', prompt);
        form.append('size', size);
        form.append('quality', quality);
        form.append('input_fidelity', 'high');

        for (const [idx, ref] of referenceImages.slice(0, 16).entries()) {
          const mime = ref.mimeType || 'image/png';
          const ext = mime.includes('png') ? 'png' : mime.includes('webp') ? 'webp' : 'jpg';
          const blob = new Blob([new Uint8Array(ref.buffer)], { type: mime });
          form.append('image[]', blob, `reference_${idx + 1}.${ext}`);
          referenceAssetsUsed.push(ref.id);
        }

        response = await fetchImpl('https://api.openai.com/v1/images/edits', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${resolvedKey}`,
          },
          body: form,
          signal: AbortSignal.timeout(90_000),
        });
      } else {
        response = await fetchImpl('https://api.openai.com/v1/images/generations', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${resolvedKey}`,
          },
          body: JSON.stringify({
            model,
            prompt,
            n: 1,
            size,
            quality,
          }),
          signal: AbortSignal.timeout(90_000),
        });
      }

      if (!response.ok) {
        let errMsg = `OpenAI image generation request failed (${response.status}).`;
        try {
          const errJson: any = await response.json();
          if (errJson?.error?.message) errMsg = errJson.error.message;
        } catch {
          // ignore non-JSON error body
        }
        const mappedErr: any = new Error(errMsg);
        mappedErr.status = response.status >= 400 && response.status < 600 ? response.status : 502;
        throw mappedErr;
      }

      const json: any = await response.json();
      const b64 = json?.data?.[0]?.b64_json;
      if (typeof b64 !== 'string' || !b64.trim()) {
        const err: any = new Error('OpenAI image generation did not produce image bytes.');
        err.status = 422;
        throw err;
      }

      return {
        buffer: Buffer.from(b64, 'base64'),
        mimeType: 'image/png',
        modelUsed: model,
        referenceAssetsUsed,
      };
    },
  };
}

export function buildGroundedImagePrompt(params: {
  creative: PaddyCampaignCreative;
  brandProfile: Awaited<ReturnType<typeof getBrandProfileDb>>;
  instructionOverride?: string;
  editInstruction?: string;
  referenceLabels: string[];
}): string {
  const { creative, brandProfile, instructionOverride, editInstruction, referenceLabels } = params;
  const spec = creative.creativeSpec || ({} as Partial<PaddyCreativeSpec>);

  const refBlock =
    referenceLabels.length > 0
      ? `REFERENCE IDENTITY PRESERVATION (CRITICAL): Use the provided reference images faithfully (${referenceLabels.join(', ')}). Preserve product packaging, real person/staff likeness, clinic/location authenticity, and brand logo integrity without inventing distorted text or fake badges.`
      : 'No external reference image supplied; render authentic, realistic photography aligned with the brand guidelines.';

  const safeZoneBlock =
    creative.aspectRatio === '9:16'
      ? 'SAFE ZONES (9:16 Stories/Reels): Keep top 14% and bottom 22% visually uncluttered for Meta Stories/Reels UI and headline/CTA overlays.'
      : creative.aspectRatio === '4:5'
      ? 'SAFE ZONES (4:5 Feed): Reserve clean negative space in the lower 20% for typography/CTA overlay.'
      : 'SAFE ZONES: Leave clean balanced negative space along the lower edge for headline and CTA overlay. Do NOT bake garbled tiny paragraph text into the image.';

  const prohibitedBlock =
    brandProfile.prohibitedStyles.length > 0
      ? `AVOID: ${brandProfile.prohibitedStyles.join(', ')}.`
      : '';

  const basePrompt = instructionOverride?.trim() || creative.generationPrompt?.trim() || spec.visualConceptDescription || creative.conceptName;

  const lines = [
    `Brand: ${brandProfile.businessName || 'Client Brand'} (${brandProfile.industry || 'Commercial'}).`,
    `Visual Direction: ${basePrompt}`,
    spec.subjectFocus ? `Subject Focus: ${spec.subjectFocus}` : '',
    spec.environmentBackground ? `Environment: ${spec.environmentBackground}` : '',
    spec.lightingMood ? `Lighting & Mood: ${spec.lightingMood}` : '',
    spec.compositionFraming ? `Framing: ${spec.compositionFraming}` : '',
    `Brand Colors to harmonise subtly: Primary ${brandProfile.brandColors.primary}, Accent ${brandProfile.brandColors.accent}.`,
    brandProfile.photographyPreferences ? `Photography style: ${brandProfile.photographyPreferences}` : '',
    brandProfile.visualPreferences ? `Visual preferences: ${brandProfile.visualPreferences}` : '',
    refBlock,
    safeZoneBlock,
    prohibitedBlock,
    editInstruction ? `TARGETED REVISION INSTRUCTION: ${editInstruction.trim()}` : '',
  ].filter(Boolean);

  return lines.join('\n');
}

async function invalidateBlueprintApprovalIfModified(
  db: SupabaseClient,
  orgId: string,
  blueprintId: string,
  actor: { id: string; fullName: string },
  reason: string
) {
  const { data: bp } = await db
    .from('paddy_campaign_blueprints')
    .select('id, status')
    .eq('id', blueprintId)
    .eq('organization_id', orgId)
    .maybeSingle();

  if (bp && ['approved', 'ready_for_launch'].includes(bp.status)) {
    await db
      .from('paddy_campaign_blueprints')
      .update({
        status: 'ready_for_review',
        approval_hash: null,
        approved_by: null,
        approved_at: null,
        launch_authorized_by: null,
        launch_authorized_at: null,
        modified_by: UUID_REGEX.test(actor.id) ? actor.id : null,
      })
      .eq('id', blueprintId)
      .eq('organization_id', orgId);

    await recordPaddyApprovalEventDb(db, {
      organizationId: orgId,
      campaignBlueprintId: blueprintId,
      actorUserId: actor.id,
      actorName: actor.fullName,
      eventType: 'APPROVAL_INVALIDATED_BY_EDIT',
      details: reason,
    });
  }
}

export async function generateCreativeVisualDb(params: {
  db: SupabaseClient;
  orgId: string;
  creativeId: string;
  actor: { id: string; fullName: string };
  promptOverride?: string;
  editInstruction?: string;
  referenceAssetIds?: string[];
  qualityMode?: 'standard' | 'pro';
  includeCurrentAsReference?: boolean;
  imageGenerator?: OpenAiImageGenerator;
}): Promise<{ creative: PaddyCampaignCreative; asset: BrandCreativeAsset; modelUsed: string }> {
  const { db, orgId, creativeId, actor } = params;
  if (!UUID_REGEX.test(creativeId)) {
    const err: any = new Error('Invalid creative ID.');
    err.status = 400;
    throw err;
  }

  const gate = await checkMutationAllowedAndQuotaLive(db, orgId, 'ai_requests', 1);
  if (!gate.allowed) {
    const err: any = new Error(gate.reason || 'AI request limit reached.');
    err.status = gate.statusCode || 403;
    err.upgradeRequired = true;
    err.upgradePrompt = gate.upgradePrompt;
    throw err;
  }

  const { data: creativeRow, error: crErr } = await db
    .from('paddy_campaign_creatives')
    .select('*')
    .eq('id', creativeId)
    .eq('organization_id', orgId)
    .maybeSingle();
  if (crErr || !creativeRow) {
    const err: any = new Error('Creative not found in active workspace.');
    err.status = 404;
    throw err;
  }

  const creative = mapCreativeRow(creativeRow);
  const brandProfile = await getBrandProfileDb(db, orgId);

  const requestedRefIds = Array.isArray(params.referenceAssetIds)
    ? params.referenceAssetIds.filter((id) => UUID_REGEX.test(id))
    : creative.referenceAssetIds;

  const refIdsToLoad = [...requestedRefIds];
  if (params.includeCurrentAsReference && creative.baseAssetId) {
    refIdsToLoad.unshift(creative.baseAssetId);
  }

  const loadedRefs = await loadMultipleReferenceAssetsForOrgDb(db, orgId, refIdsToLoad);
  const fullPrompt = buildGroundedImagePrompt({
    creative,
    brandProfile,
    instructionOverride: params.promptOverride,
    editInstruction: params.editInstruction,
    referenceLabels: loadedRefs.map((r) => `${r.asset.title} (${r.asset.assetRole})`),
  });

  const generator = params.imageGenerator ?? createOpenAiImageGenerator();
  const generated = await generator.generateImage({
    prompt: fullPrompt,
    aspectRatio: creative.aspectRatio,
    qualityMode: params.qualityMode || 'standard',
    referenceImages: loadedRefs.map((r) => ({
      id: r.asset.id,
      mimeType: r.asset.mimeType,
      buffer: r.buffer,
    })),
  });

  const nextVersion = creative.baseAssetId ? creative.versionNumber + 1 : creative.versionNumber;
  const storedAsset = await storeBrandAssetDb(db, {
    organizationId: orgId,
    actor,
    title: `${creative.conceptName} v${nextVersion}`,
    assetRole: 'ai_generated',
    category: 'ad_creative',
    tags: [creative.conceptKey, creative.aspectRatio, `v${nextVersion}`],
    fileName: `${creative.conceptKey}_${creative.aspectRatio.replace(':', 'x')}_v${nextVersion}.${generated.mimeType.includes('png') ? 'png' : 'jpg'}`,
    mimeTypeHint: generated.mimeType,
    dataBase64: generated.buffer.toString('base64'),
    campaignBlueprintId: creative.campaignBlueprintId,
    creativeId: creative.id,
    generationPrompt: fullPrompt,
    creativeSpec: creative.creativeSpec,
    referenceAssetIds: generated.referenceAssetsUsed,
    generationProvider: 'openai',
    generationModel: generated.modelUsed,
    parentAssetId: creative.baseAssetId,
    versionNumber: nextVersion,
    approvalStatus: 'generated',
  });

  const updatedPrompt = params.promptOverride?.trim() || creative.generationPrompt;
  const { data: updatedRow, error: updErr } = await db
    .from('paddy_campaign_creatives')
    .update({
      generation_prompt: updatedPrompt,
      reference_asset_ids: requestedRefIds,
      reference_assets_used: generated.referenceAssetsUsed,
      base_asset_id: storedAsset.id,
      final_asset_id: storedAsset.id,
      version_number: nextVersion,
      status: 'ready_for_review',
      approved_by: null,
      approved_at: null,
    })
    .eq('id', creative.id)
    .eq('organization_id', orgId)
    .select('*')
    .single();

  if (updErr || !updatedRow) {
    throw new Error(updErr?.message || 'Unable to update creative after image generation.');
  }

  await Promise.all([
    incrementUsageCounterLive(db, orgId, { aiRequests: 1, aiTokens: 1500 }),
    invalidateBlueprintApprovalIfModified(
      db,
      orgId,
      creative.campaignBlueprintId,
      actor,
      `Creative "${creative.conceptName}" was regenerated (v${nextVersion}); campaign approval reset.`
    ),
    recordPaddyApprovalEventDb(db, {
      organizationId: orgId,
      campaignBlueprintId: creative.campaignBlueprintId,
      creativeId: creative.id,
      actorUserId: actor.id,
      actorName: actor.fullName,
      eventType: params.editInstruction ? 'CREATIVE_IMAGE_EDITED' : 'CREATIVE_IMAGE_GENERATED',
      details: `Generated v${nextVersion} visual for "${creative.conceptName}" using ${generated.modelUsed} with ${generated.referenceAssetsUsed.length} reference asset(s).`,
      metadata: {
        modelUsed: generated.modelUsed,
        referenceAssetsUsed: generated.referenceAssetsUsed,
        assetId: storedAsset.id,
      },
    }),
  ]);

  return {
    creative: mapCreativeRow(updatedRow),
    asset: storedAsset,
    modelUsed: generated.modelUsed,
  };
}

export async function adaptCreativeFormatsDb(params: {
  db: SupabaseClient;
  orgId: string;
  sourceCreativeId: string;
  targetRatios: Array<'1:1' | '4:5' | '9:16' | '1.91:1'>;
  actor: { id: string; fullName: string };
  imageGenerator?: OpenAiImageGenerator;
}): Promise<PaddyCampaignCreative[]> {
  const { db, orgId, sourceCreativeId, targetRatios, actor } = params;
  const { data: sourceRow } = await db
    .from('paddy_campaign_creatives')
    .select('*')
    .eq('id', sourceCreativeId)
    .eq('organization_id', orgId)
    .maybeSingle();
  if (!sourceRow) {
    const err: any = new Error('Source creative not found.');
    err.status = 404;
    throw err;
  }

  const source = mapCreativeRow(sourceRow);
  const validRatios = targetRatios.filter(
    (r): r is '1:1' | '4:5' | '9:16' | '1.91:1' =>
      ['1:1', '4:5', '9:16', '1.91:1'].includes(r) && r !== source.aspectRatio
  );

  const createdList: PaddyCampaignCreative[] = [];
  for (const ratio of validRatios) {
    const dims = ASPECT_RATIO_DIMENSIONS[ratio];
    const adaptedSpec: PaddyCreativeSpec = {
      ...source.creativeSpec,
      aspectRatio: ratio,
      dimensions: dims,
    };

    const { data: slotRow, error: insErr } = await db
      .from('paddy_campaign_creatives')
      .insert({
        organization_id: orgId,
        campaign_blueprint_id: source.campaignBlueprintId,
        concept_key: source.conceptKey,
        concept_name: `${source.conceptName.replace(/\s*\([^)]+\)$/, '')} (${ratio})`,
        creative_format: ASPECT_RATIO_FORMAT[ratio],
        intended_audience: source.intendedAudience,
        placement_recommendation:
          ratio === '9:16'
            ? 'Instagram & Facebook Stories / Reels'
            : ratio === '1.91:1'
            ? 'Facebook Link / Audience Network Landscape'
            : 'Facebook & Instagram Feed',
        aspect_ratio: ratio,
        dimensions: dims,
        creative_spec: adaptedSpec,
        generation_prompt: source.generationPrompt,
        reference_asset_ids: source.baseAssetId
          ? Array.from(new Set([source.baseAssetId, ...source.referenceAssetIds]))
          : source.referenceAssetIds,
        headline: source.headline,
        primary_text: source.primaryText,
        description: source.description,
        cta_type: source.ctaType,
        cta_label: source.ctaLabel,
        destination_url: source.destinationUrl,
        overlay_config: source.overlayConfig,
        status: 'generation_pending',
      })
      .select('*')
      .single();

    if (insErr || !slotRow) continue;

    if (source.baseAssetId) {
      const res = await generateCreativeVisualDb({
        db,
        orgId,
        creativeId: slotRow.id,
        actor,
        editInstruction: `Adapt this creative composition seamlessly for ${ratio} (${dims}) Meta placement while keeping the exact brand subject, lighting, and visual identity consistent.`,
        referenceAssetIds: slotRow.reference_asset_ids,
        imageGenerator: params.imageGenerator,
      });
      createdList.push(res.creative);
    } else {
      createdList.push(mapCreativeRow(slotRow));
    }
  }

  return createdList;
}

export async function saveCompositedCreativeAssetDb(params: {
  db: SupabaseClient;
  orgId: string;
  creativeId: string;
  dataBase64: string;
  mimeTypeHint?: string;
  overlayConfig?: Partial<PaddyCreativeOverlayConfig>;
  actor: { id: string; fullName: string };
}): Promise<{ creative: PaddyCampaignCreative; asset: BrandCreativeAsset }> {
  const { db, orgId, creativeId, dataBase64, mimeTypeHint, overlayConfig, actor } = params;
  const { data: creativeRow } = await db
    .from('paddy_campaign_creatives')
    .select('*')
    .eq('id', creativeId)
    .eq('organization_id', orgId)
    .maybeSingle();
  if (!creativeRow) {
    const err: any = new Error('Creative not found in active workspace.');
    err.status = 404;
    throw err;
  }

  const creative = mapCreativeRow(creativeRow);
  const nextOverlay = overlayConfig
    ? { ...creative.overlayConfig, ...overlayConfig }
    : creative.overlayConfig;

  const asset = await storeBrandAssetDb(db, {
    organizationId: orgId,
    actor,
    title: `${creative.conceptName} Final Composited v${creative.versionNumber}`,
    assetRole: 'composited_final',
    category: 'ad_creative_final',
    tags: [creative.conceptKey, creative.aspectRatio, 'composited'],
    fileName: `${creative.conceptKey}_${creative.aspectRatio.replace(':', 'x')}_final.png`,
    mimeTypeHint: mimeTypeHint || 'image/png',
    dataBase64,
    campaignBlueprintId: creative.campaignBlueprintId,
    creativeId: creative.id,
    parentAssetId: creative.baseAssetId,
    versionNumber: creative.versionNumber,
    approvalStatus: 'ready_for_review',
  });

  const { data: updatedRow, error: updErr } = await db
    .from('paddy_campaign_creatives')
    .update({
      overlay_config: nextOverlay,
      final_asset_id: asset.id,
      status: 'ready_for_review',
      approved_by: null,
      approved_at: null,
    })
    .eq('id', creative.id)
    .eq('organization_id', orgId)
    .select('*')
    .single();
  if (updErr || !updatedRow) {
    throw new Error(updErr?.message || 'Unable to save composited creative asset.');
  }

  await invalidateBlueprintApprovalIfModified(
    db,
    orgId,
    creative.campaignBlueprintId,
    actor,
    `Composited final overlay saved for "${creative.conceptName}"; campaign approval reset.`
  );

  return { creative: mapCreativeRow(updatedRow), asset };
}

export async function replaceCreativeWithUploadDb(params: {
  db: SupabaseClient;
  orgId: string;
  creativeId: string;
  dataBase64: string;
  fileName?: string;
  mimeTypeHint?: string;
  actor: { id: string; fullName: string };
}): Promise<{ creative: PaddyCampaignCreative; asset: BrandCreativeAsset }> {
  const { db, orgId, creativeId, dataBase64, fileName, mimeTypeHint, actor } = params;
  const { data: creativeRow } = await db
    .from('paddy_campaign_creatives')
    .select('*')
    .eq('id', creativeId)
    .eq('organization_id', orgId)
    .maybeSingle();
  if (!creativeRow) {
    const err: any = new Error('Creative not found in active workspace.');
    err.status = 404;
    throw err;
  }

  const creative = mapCreativeRow(creativeRow);
  const nextVersion = creative.versionNumber + 1;
  const asset = await storeBrandAssetDb(db, {
    organizationId: orgId,
    actor,
    title: `${creative.conceptName} Manual Upload v${nextVersion}`,
    assetRole: 'marketing_example',
    category: 'ad_creative_manual',
    tags: [creative.conceptKey, creative.aspectRatio, 'manual_replacement'],
    fileName: fileName || `${creative.conceptKey}_manual_v${nextVersion}.png`,
    mimeTypeHint,
    dataBase64,
    campaignBlueprintId: creative.campaignBlueprintId,
    creativeId: creative.id,
    parentAssetId: creative.baseAssetId,
    versionNumber: nextVersion,
    approvalStatus: 'ready_for_review',
  });

  const { data: updatedRow, error: updErr } = await db
    .from('paddy_campaign_creatives')
    .update({
      base_asset_id: asset.id,
      final_asset_id: asset.id,
      version_number: nextVersion,
      status: 'ready_for_review',
      approved_by: null,
      approved_at: null,
    })
    .eq('id', creative.id)
    .eq('organization_id', orgId)
    .select('*')
    .single();
  if (updErr || !updatedRow) {
    throw new Error(updErr?.message || 'Unable to replace creative asset.');
  }

  await invalidateBlueprintApprovalIfModified(
    db,
    orgId,
    creative.campaignBlueprintId,
    actor,
    `Creative "${creative.conceptName}" replaced with uploaded asset; campaign approval reset.`
  );

  return { creative: mapCreativeRow(updatedRow), asset };
}

export async function updateCreativeCopyAndSpecDb(params: {
  db: SupabaseClient;
  orgId: string;
  creativeId: string;
  patch: {
    conceptName?: string;
    generationPrompt?: string;
    headline?: string;
    primaryText?: string;
    description?: string;
    ctaType?: string;
    ctaLabel?: string;
    destinationUrl?: string;
    overlayConfig?: Partial<PaddyCreativeOverlayConfig>;
    referenceAssetIds?: string[];
    selectedForCampaign?: boolean;
  };
  actor: { id: string; fullName: string };
}): Promise<PaddyCampaignCreative> {
  const { db, orgId, creativeId, patch, actor } = params;
  const { data: creativeRow } = await db
    .from('paddy_campaign_creatives')
    .select('*')
    .eq('id', creativeId)
    .eq('organization_id', orgId)
    .maybeSingle();
  if (!creativeRow) {
    const err: any = new Error('Creative not found in active workspace.');
    err.status = 404;
    throw err;
  }

  const current = mapCreativeRow(creativeRow);
  const copyOrMediaChanged =
    patch.headline !== undefined ||
    patch.primaryText !== undefined ||
    patch.description !== undefined ||
    patch.ctaType !== undefined ||
    patch.destinationUrl !== undefined ||
    patch.selectedForCampaign !== undefined;

  const nextStatus: CreativeApprovalStatus =
    copyOrMediaChanged && (current.status === 'approved' || current.status === 'selected_for_campaign')
      ? 'ready_for_review'
      : current.status;

  const { data: updated, error } = await db
    .from('paddy_campaign_creatives')
    .update({
      concept_name: patch.conceptName !== undefined ? patch.conceptName.trim() : current.conceptName,
      generation_prompt:
        patch.generationPrompt !== undefined ? patch.generationPrompt : current.generationPrompt,
      headline: patch.headline !== undefined ? patch.headline : current.headline,
      primary_text: patch.primaryText !== undefined ? patch.primaryText : current.primaryText,
      description: patch.description !== undefined ? patch.description : current.description,
      cta_type: patch.ctaType !== undefined ? patch.ctaType : current.ctaType,
      cta_label: patch.ctaLabel !== undefined ? patch.ctaLabel : current.ctaLabel,
      destination_url:
        patch.destinationUrl !== undefined ? patch.destinationUrl : current.destinationUrl,
      overlay_config: patch.overlayConfig
        ? { ...current.overlayConfig, ...patch.overlayConfig }
        : current.overlayConfig,
      reference_asset_ids: Array.isArray(patch.referenceAssetIds)
        ? patch.referenceAssetIds.filter((id) => UUID_REGEX.test(id))
        : current.referenceAssetIds,
      selected_for_campaign:
        patch.selectedForCampaign !== undefined
          ? Boolean(patch.selectedForCampaign)
          : current.selectedForCampaign,
      status: nextStatus,
      ...(nextStatus === 'ready_for_review' ? { approved_by: null, approved_at: null } : {}),
    })
    .eq('id', creativeId)
    .eq('organization_id', orgId)
    .select('*')
    .single();

  if (error || !updated) {
    throw new Error(error?.message || 'Unable to update creative.');
  }

  if (copyOrMediaChanged) {
    await invalidateBlueprintApprovalIfModified(
      db,
      orgId,
      current.campaignBlueprintId,
      actor,
      `Creative "${current.conceptName}" was modified; campaign approval reset.`
    );
  }

  return mapCreativeRow(updated);
}

export async function reviewCreativeDb(params: {
  db: SupabaseClient;
  orgId: string;
  creativeId: string;
  decision: 'approve' | 'reject' | 'request_revision';
  selectedForCampaign?: boolean;
  comment?: string;
  actor: { id: string; fullName: string };
}): Promise<PaddyCampaignCreative> {
  const { db, orgId, creativeId, decision, comment, actor } = params;
  const { data: creativeRow } = await db
    .from('paddy_campaign_creatives')
    .select('*')
    .eq('id', creativeId)
    .eq('organization_id', orgId)
    .maybeSingle();
  if (!creativeRow) {
    const err: any = new Error('Creative not found.');
    err.status = 404;
    throw err;
  }
  const current = mapCreativeRow(creativeRow);

  if (decision === 'approve' && !current.finalAssetId && !current.baseAssetId) {
    const err: any = new Error(
      'Cannot approve a creative before an image asset has been generated or uploaded.'
    );
    err.status = 400;
    throw err;
  }

  // Verify the asset still belongs to this organization
  if (decision === 'approve') {
    const assetId = current.finalAssetId || current.baseAssetId;
    if (assetId) {
      const loaded = await loadAssetBinaryForOrgDb(db, orgId, assetId);
      if (!loaded) {
        const err: any = new Error('Creative asset binary is missing or inaccessible.');
        err.status = 400;
        throw err;
      }
    }
  }

  const nextSelected =
    decision === 'reject'
      ? false
      : params.selectedForCampaign !== undefined
      ? Boolean(params.selectedForCampaign)
      : decision === 'approve'
      ? true
      : current.selectedForCampaign;

  const nextStatus: CreativeApprovalStatus =
    decision === 'approve'
      ? nextSelected
        ? 'selected_for_campaign'
        : 'approved'
      : decision === 'reject'
      ? 'rejected'
      : 'revision_requested';

  const { data: updated, error } = await db
    .from('paddy_campaign_creatives')
    .update({
      status: nextStatus,
      selected_for_campaign: nextSelected,
      review_comment: comment ? String(comment).trim().slice(0, 1000) : current.reviewComment,
      approved_by: decision === 'approve' && UUID_REGEX.test(actor.id) ? actor.id : null,
      approved_at: decision === 'approve' ? new Date().toISOString() : null,
    })
    .eq('id', creativeId)
    .eq('organization_id', orgId)
    .select('*')
    .single();

  if (error || !updated) {
    throw new Error(error?.message || 'Unable to update creative review.');
  }

  if (decision !== 'approve') {
    await invalidateBlueprintApprovalIfModified(
      db,
      orgId,
      current.campaignBlueprintId,
      actor,
      `Creative "${current.conceptName}" marked ${nextStatus}; campaign approval reset.`
    );
  }

  await Promise.all([
    recordPaddyApprovalEventDb(db, {
      organizationId: orgId,
      campaignBlueprintId: current.campaignBlueprintId,
      creativeId: current.id,
      actorUserId: actor.id,
      actorName: actor.fullName,
      eventType: `CREATIVE_${decision.toUpperCase()}`,
      details: `${actor.fullName} set creative "${current.conceptName}" to ${nextStatus}${comment ? `: ${comment}` : ''}.`,
    }),
    recordAuditLogDb(db, {
      organizationId: orgId,
      actorUserId: actor.id,
      actorName: actor.fullName,
      action: `PADDY_CREATIVE_${decision.toUpperCase()}`,
      entityType: 'paddy_campaign_creatives',
      entityId: current.id,
      details: `${current.conceptName} -> ${nextStatus}`,
    }),
  ]);

  return mapCreativeRow(updated);
}
