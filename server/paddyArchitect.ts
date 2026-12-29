import crypto from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  BrandCreativeAsset,
  CampaignBlueprintStatus,
  CampaignSectionKey,
  MetaExecutionCapabilities,
  OrganizationBrandProfile,
  PaddyAiBlueprintData,
  PaddyCampaignBlueprint,
  PaddyCampaignBrief,
  PaddyCampaignCreative,
  PaddyCreativeOverlayConfig,
  PaddyCreativeSpec,
  PaddyFollowUpQuestion,
} from '../src/types/dspSmart.ts';
import { getBrandProfileDb, listBrandAssetsDb, UUID_REGEX } from './paddyBrandRepo.ts';
import { normalizeEnvValue } from './dataStore.ts';
import {
  callOpenAiChatWithFallback,
  DEFAULT_PADDY_TEXT_MODEL,
  resolvePaddyTextModelConfig,
} from './openaiConfig.ts';
import { checkMutationAllowedAndQuotaLive, incrementUsageCounterLive } from './trialEngine.ts';
import { recordAuditLogDb } from './supabaseRepo.ts';
import {
  buildAndromedaReadinessReport,
  determineCreativePortfolioTarget,
} from './paddyAndromedaEngine.ts';

export { DEFAULT_PADDY_TEXT_MODEL };

export function resolvePaddyTextModel(): string {
  return resolvePaddyTextModelConfig().model;
}

export const ASPECT_RATIO_DIMENSIONS: Record<'1:1' | '4:5' | '9:16' | '1.91:1', string> = {
  '1:1': '1080x1080',
  '4:5': '1080x1350',
  '9:16': '1080x1920',
  '1.91:1': '1200x628',
};

export const ASPECT_RATIO_FORMAT: Record<
  '1:1' | '4:5' | '9:16' | '1.91:1',
  'single_image' | 'vertical_story_reel' | 'landscape_link'
> = {
  '1:1': 'single_image',
  '4:5': 'single_image',
  '9:16': 'vertical_story_reel',
  '1.91:1': 'landscape_link',
};

export interface OpenAiTextClient {
  generateJson(params: {
    systemInstruction: string;
    prompt: string;
    schema?: any;
  }): Promise<{
    data: any;
    modelUsed: string;
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
  }>;
}

export function createOpenAiTextClient(
  apiKey?: string,
  fetchImpl: typeof fetch = fetch
): OpenAiTextClient {
  const resolvedKey = normalizeEnvValue(apiKey ?? process.env.OPENAI_API_KEY);
  if (!resolvedKey) {
    const err: any = new Error(
      'Paddy AI requires OPENAI_API_KEY to be configured on the server.'
    );
    err.status = 503;
    throw err;
  }
  const modelConfig = resolvePaddyTextModelConfig();

  return {
    async generateJson({ systemInstruction, prompt }) {
      const { json, modelUsed } = await callOpenAiChatWithFallback({
        apiKey: resolvedKey,
        modelCandidates: modelConfig.candidates,
        messages: [
          { role: 'system', content: systemInstruction },
          { role: 'user', content: prompt },
        ],
        responseFormat: { type: 'json_object' },
        temperature: 0.25,
        timeoutMs: 45_000,
        fetchImpl,
      });

      const text = String(json?.choices?.[0]?.message?.content ?? '').trim();
      if (!text) {
        const emptyErr: any = new Error('Paddy received an empty response from OpenAI.');
        emptyErr.status = 502;
        throw emptyErr;
      }
      const cleaned = text.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
      let parsed: any;
      try {
        parsed = JSON.parse(cleaned);
      } catch {
        const parseErr: any = new Error('Paddy received invalid JSON from OpenAI.');
        parseErr.status = 502;
        throw parseErr;
      }
      const usage = json?.usage || {};
      const promptTokens = Number(usage.prompt_tokens || 0);
      const completionTokens = Number(usage.completion_tokens || 0);
      const totalTokens = Number(usage.total_tokens || promptTokens + completionTokens);
      return {
        data: parsed,
        modelUsed,
        promptTokens,
        completionTokens,
        totalTokens,
      };
    },
  };
}

export async function loadTenantStrategyContextDb(
  db: SupabaseClient,
  orgId: string
): Promise<{
  organization: any;
  brandProfile: OrganizationBrandProfile;
  assets: BrandCreativeAsset[];
  knowledgeDocs: Array<{ title: string; docType: string; content: string }>;
  adCampaignsCount: number;
  historicalCampaigns: Array<{
    name: string;
    objective: string;
    status: string;
    reportedSpendMinor: number;
    trackedConversions: number;
  }>;
  opportunitiesSummary: Array<{ title: string; stage: string; qualificationStatus?: string }>;
  crmOutcomeSummary: {
    totalOpportunities: number;
    qualifiedLeads: number;
    wonDeals: number;
    wonRevenueMinor: number;
  };
}> {
  const [orgRes, brandProfile, assets, docsRes, adsRes, oppsRes] = await Promise.all([
    db.from('organizations').select('id, name, industry, country_code, currency, timezone, website').eq('id', orgId).maybeSingle(),
    getBrandProfileDb(db, orgId),
    listBrandAssetsDb(db, orgId),
    db.from('ai_knowledge_documents').select('title, doc_type, content').eq('organization_id', orgId).limit(10),
    db
      .from('ad_campaigns')
      .select('id, campaign_name, objective, status, reported_spend_minor, tracked_conversions')
      .eq('organization_id', orgId)
      .limit(15),
    db
      .from('opportunities')
      .select('title, stage_name, qualification_status, estimated_value_minor')
      .eq('organization_id', orgId)
      .limit(50),
  ]);

  const oppRows = Array.isArray(oppsRes.data) ? oppsRes.data : [];
  let qualifiedLeads = 0;
  let wonDeals = 0;
  let wonRevenueMinor = 0;
  for (const o of oppRows) {
    if (o.qualification_status === 'qualified') qualifiedLeads += 1;
    const st = String(o.stage_name || '').toLowerCase();
    if (st.includes('won') || st.includes('converted')) {
      wonDeals += 1;
      wonRevenueMinor += Number(o.estimated_value_minor || 0);
    }
  }

  return {
    organization: orgRes.data || { id: orgId, name: brandProfile.businessName || 'Workspace' },
    brandProfile,
    assets,
    knowledgeDocs: (docsRes.data || []).map((d: any) => ({
      title: String(d.title || 'Document'),
      docType: String(d.doc_type || 'general'),
      content: String(d.content || '').slice(0, 800),
    })),
    adCampaignsCount: (adsRes.data || []).length,
    historicalCampaigns: (adsRes.data || []).map((c: any) => ({
      name: String(c.campaign_name || ''),
      objective: String(c.objective || ''),
      status: String(c.status || ''),
      reportedSpendMinor: Number(c.reported_spend_minor || 0),
      trackedConversions: Number(c.tracked_conversions || 0),
    })),
    opportunitiesSummary: oppRows.slice(0, 12).map((o: any) => ({
      title: String(o.title || ''),
      stage: String(o.stage_name || ''),
      qualificationStatus: o.qualification_status || undefined,
    })),
    crmOutcomeSummary: {
      totalOpportunities: oppRows.length,
      qualifiedLeads,
      wonDeals,
      wonRevenueMinor,
    },
  };
}

export function detectMissingBriefQuestions(
  brief: Partial<PaddyCampaignBrief>,
  brand: OrganizationBrandProfile,
  assets: BrandCreativeAsset[]
): PaddyFollowUpQuestion[] {
  const questions: PaddyFollowUpQuestion[] = [];

  if (!brief.campaignGoal?.trim()) {
    questions.push({
      id: 'q_goal',
      fieldKey: 'campaignGoal',
      question: 'What primary outcome do you want from this Meta campaign (e.g. qualified consultation bookings, direct product purchases, WhatsApp inquiries, or awareness)?',
      whyNeeded: 'Determines the Meta campaign objective, optimization event, and funnel design.',
      required: true,
    });
  }
  if (!brief.productOrService?.trim() && brand.productsServices.length === 0) {
    questions.push({
      id: 'q_product',
      fieldKey: 'productOrService',
      question: 'Which specific product or service are we advertising in this campaign, and what is the verified offer?',
      whyNeeded: 'Paddy never invents products, prices, or claims that are not verified in your brief or Brand Profile.',
      required: true,
    });
  }
  if (!brief.targetLocation?.trim() && brand.locationsServiceAreas.length === 0) {
    questions.push({
      id: 'q_location',
      fieldKey: 'targetLocation',
      question: 'Which cities, states, or countries should this campaign target?',
      whyNeeded: 'Required to build accurate Meta geo-targeting and regional messaging.',
      required: true,
    });
  }
  if (!brief.destinationUrl?.trim() && !brand.website?.trim()) {
    questions.push({
      id: 'q_url',
      fieldKey: 'destinationUrl',
      question: 'What destination URL, booking page, or WhatsApp link should ads send users to?',
      whyNeeded: 'Every Meta ad creative in this publishing flow needs the advertiser’s own verified HTTPS destination. DSP SMART will not substitute a platform URL.',
      required: true,
    });
  }
  if (!brief.budgetAmount || Number(brief.budgetAmount) <= 0) {
    questions.push({
      id: 'q_budget',
      fieldKey: 'budgetAmount',
      question: 'What is your approved budget amount and whether it is a daily or lifetime budget?',
      whyNeeded: 'Controls ad set structure, pacing recommendations, and Meta budget limits.',
      required: true,
    });
  }
  if (!brand.usps.length && !brief.offerOrHook?.trim()) {
    questions.push({
      id: 'q_usp',
      fieldKey: 'offerOrHook',
      question: 'What verified benefit, proof point, or offer makes customers choose you over alternatives?',
      whyNeeded: 'Grounds ad copy and creative concepts in real, approved brand truths.',
      required: false,
    });
  }
  if (
    (!brief.selectedReferenceAssetIds || brief.selectedReferenceAssetIds.length === 0) &&
    assets.filter((a) => !['ai_generated', 'composited_final'].includes(a.assetRole)).length === 0
  ) {
    questions.push({
      id: 'q_assets',
      fieldKey: 'selectedReferenceAssetIds',
      question: 'Do you want to upload product photos, clinic/storefront photos, or logos before generating visuals?',
      whyNeeded: 'Reference images let Paddy preserve real products, people, packaging, and logos during image generation.',
      required: false,
    });
  }

  return questions;
}

export function normalizeBrief(
  raw: Partial<PaddyCampaignBrief>,
  brand: OrganizationBrandProfile,
  currencyFallback = 'NGN'
): PaddyCampaignBrief {
  const allowedFormats: Array<'1:1' | '4:5' | '9:16' | '1.91:1'> = ['1:1', '4:5', '9:16', '1.91:1'];
  const rawFormats = Array.isArray(raw.targetFormats)
    ? raw.targetFormats.filter((f): f is '1:1' | '4:5' | '9:16' | '1.91:1' =>
        allowedFormats.includes(f as any)
      )
    : [];

  return {
    campaignGoal: String(raw.campaignGoal || 'Lead Generation').trim(),
    productOrService: String(
      raw.productOrService || brand.productsServices[0]?.name || brand.businessName || 'Core Offer'
    ).trim(),
    targetLocation: String(
      raw.targetLocation || brand.locationsServiceAreas.join(', ') || 'Lagos, Nigeria'
    ).trim(),
    budgetAmount: Math.max(100, Number(raw.budgetAmount || 25000)),
    budgetType: raw.budgetType === 'lifetime' ? 'lifetime' : 'daily',
    currency: String(raw.currency || currencyFallback || 'NGN').toUpperCase(),
    durationDays: Math.max(1, Math.min(365, Number(raw.durationDays || 14))),
    startDate: raw.startDate ? String(raw.startDate).slice(0, 10) : undefined,
    endDate: raw.endDate ? String(raw.endDate).slice(0, 10) : undefined,
    offerOrHook: String(raw.offerOrHook || brand.usps[0] || '').trim(),
    ctaPreference: String(raw.ctaPreference || 'LEARN_MORE').trim(),
    destinationUrl: String(raw.destinationUrl || brand.website || '').trim(),
    landingPageNotes: raw.landingPageNotes ? String(raw.landingPageNotes).trim() : '',
    specialNotes: raw.specialNotes ? String(raw.specialNotes).trim() : '',
    specialAdCategory:
      raw.specialAdCategory &&
      ['NONE', 'HOUSING', 'EMPLOYMENT', 'CREDIT', 'ISSUES_ELECTIONS_POLITICS'].includes(raw.specialAdCategory)
        ? raw.specialAdCategory
        : 'NONE',
    funnelStage:
      raw.funnelStage &&
      ['awareness', 'consideration', 'conversion', 'retention', 'full_funnel'].includes(raw.funnelStage)
        ? raw.funnelStage
        : 'conversion',
    targetFormats: rawFormats.length > 0 ? rawFormats : ['1:1', '4:5', '9:16'],
    selectedReferenceAssetIds: Array.isArray(raw.selectedReferenceAssetIds)
      ? raw.selectedReferenceAssetIds.filter((id) => UUID_REGEX.test(id))
      : [],
  };
}

function buildCreativeOverlayDefault(
  copy: { headline: string; primaryText: string; ctaLabel: string },
  brand: OrganizationBrandProfile
): PaddyCreativeOverlayConfig {
  return {
    showHeadline: true,
    showSubheadline: false,
    showCta: true,
    showLogo: Boolean(brand.primaryLogoAssetId || brand.secondaryLogoAssetId),
    showSafeZones: true,
    headlineText: copy.headline.slice(0, 60),
    subheadlineText: copy.primaryText.slice(0, 90),
    ctaText: copy.ctaLabel || 'Learn More',
    position: 'bottom',
    logoPosition: 'top_left',
    accentColor: brand.brandColors.primary || '#16834b',
    textColor: '#ffffff',
    scrimOpacity: 0.65,
  };
}

export function enforceSpecialAdCategoryCompliance(blueprint: PaddyAiBlueprintData, specialAdCategory: string): PaddyAiBlueprintData {
  if (!specialAdCategory || specialAdCategory === 'NONE') return blueprint;
  const adSets = (blueprint.audiences?.adSets || []).map((adSet) => ({
    ...adSet,
    targetingAutomationMode: 'original_manual_audience' as const,
    targeting: {
      ...adSet.targeting,
      ageMin: 18,
      ageMax: 65,
      genders: ['all' as const],
      demographics: [],
      lookalikeNote: 'Lookalike audiences disabled under Meta Special Ad Category rules.',
      specialAdCategoryComplianceNote: `Special Ad Category (${specialAdCategory}) enforced: age locked 18-65+, all genders, unrestricted Advantage+ audience expansion disabled, no zip/postal targeting, minimum 15-mile/25km radius.`,
    },
  }));
  return {
    ...blueprint,
    overview: {
      ...blueprint.overview,
      specialAdCategories: [specialAdCategory],
    },
    audiences: {
      ...blueprint.audiences,
      adSets,
    },
  };
}

export function computeCampaignApprovalHash(
  blueprint: Pick<
    PaddyCampaignBlueprint,
    'adAccountId' | 'briefInput' | 'aiBlueprint' | 'humanOverrides'
  >,
  creatives: PaddyCampaignCreative[]
): string {
  const selectedCreatives = creatives
    .filter((c) => c.status === 'approved' || c.status === 'selected_for_campaign' || c.selectedForCampaign)
    .map((c) => ({
      id: c.id,
      status: c.status,
      selectedForCampaign: c.selectedForCampaign,
      versionNumber: c.versionNumber,
      headline: c.headline,
      primaryText: c.primaryText,
      description: c.description,
      ctaType: c.ctaType,
      destinationUrl: c.destinationUrl,
      baseAssetId: c.baseAssetId,
      finalAssetId: c.finalAssetId,
      aspectRatio: c.aspectRatio,
    }))
    .sort((a, b) => a.id.localeCompare(b.id));

  const canonical = JSON.stringify({
    adAccountId: blueprint.adAccountId || null,
    briefInput: blueprint.briefInput,
    aiBlueprint: blueprint.aiBlueprint,
    humanOverrides: blueprint.humanOverrides,
    selectedCreatives,
  });
  return crypto.createHash('sha256').update(canonical).digest('hex');
}

export function mapBlueprintRow(
  row: any,
  creatives: PaddyCampaignCreative[] = []
): PaddyCampaignBlueprint {
  return {
    id: row.id,
    organizationId: row.organization_id,
    linkedAdCampaignId: row.linked_ad_campaign_id || null,
    adAccountId: row.ad_account_id || null,
    title: row.title,
    status: row.status as CampaignBlueprintStatus,
    briefInput: row.brief_input || {},
    followUpQuestions: Array.isArray(row.follow_up_questions) ? row.follow_up_questions : [],
    followUpAnswers: row.follow_up_answers || {},
    verifiedFactsUsed: Array.isArray(row.verified_facts_used) ? row.verified_facts_used : [],
    assumptionsNotes: Array.isArray(row.assumptions_notes) ? row.assumptions_notes : [],
    aiBlueprint: row.ai_blueprint || {},
    humanOverrides: row.human_overrides || {},
    sectionReviews: row.section_reviews || {},
    approvalHash: row.approval_hash || null,
    createdBy: row.created_by || null,
    reviewedBy: row.reviewed_by || null,
    modifiedBy: row.modified_by || null,
    approvedBy: row.approved_by || null,
    approvedAt: row.approved_at || null,
    launchAuthorizedBy: row.launch_authorized_by || null,
    launchAuthorizedAt: row.launch_authorized_at || null,
    idempotencyKey: row.idempotency_key || null,
    metaIds: row.meta_ids || {},
    launchResult: row.launch_result || null,
    creatives,
    createdAt: row.created_at || new Date().toISOString(),
    updatedAt: row.updated_at || row.created_at || new Date().toISOString(),
  };
}

export function mapCreativeRow(row: any): PaddyCampaignCreative {
  return {
    id: row.id,
    organizationId: row.organization_id,
    campaignBlueprintId: row.campaign_blueprint_id,
    conceptKey: row.concept_key,
    conceptName: row.concept_name,
    creativeFormat: row.creative_format || 'single_image',
    intendedAudience: row.intended_audience || '',
    placementRecommendation: row.placement_recommendation || '',
    aspectRatio: row.aspect_ratio || '1:1',
    dimensions: row.dimensions || '1080x1080',
    creativeSpec: row.creative_spec || {},
    generationPrompt: row.generation_prompt || '',
    referenceAssetIds: Array.isArray(row.reference_asset_ids) ? row.reference_asset_ids : [],
    referenceAssetsUsed: Array.isArray(row.reference_assets_used) ? row.reference_assets_used : [],
    headline: row.headline || '',
    primaryText: row.primary_text || '',
    description: row.description || '',
    ctaType: row.cta_type || 'LEARN_MORE',
    ctaLabel: row.cta_label || 'Learn More',
    destinationUrl: row.destination_url || '',
    overlayConfig: row.overlay_config || {},
    baseAssetId: row.base_asset_id || null,
    baseAssetUrl: row.base_asset_id ? `/api/paddy/assets/${row.base_asset_id}/file` : null,
    finalAssetId: row.final_asset_id || null,
    finalAssetUrl: row.final_asset_id ? `/api/paddy/assets/${row.final_asset_id}/file` : null,
    versionNumber: Number(row.version_number || 1),
    status: row.status || 'generation_pending',
    selectedForCampaign: Boolean(row.selected_for_campaign),
    reviewComment: row.review_comment || null,
    approvedBy: row.approved_by || null,
    approvedAt: row.approved_at || null,
    metaImageHash: row.meta_image_hash || null,
    metaCreativeId: row.meta_creative_id || null,
    metaAdId: row.meta_ad_id || null,
    createdAt: row.created_at || new Date().toISOString(),
    updatedAt: row.updated_at || row.created_at || new Date().toISOString(),
  };
}

export async function recordPaddyApprovalEventDb(
  db: SupabaseClient,
  input: {
    organizationId: string;
    campaignBlueprintId?: string | null;
    creativeId?: string | null;
    actorUserId: string;
    actorName: string;
    eventType: string;
    details: string;
    metadata?: Record<string, any>;
  }
) {
  await db.from('paddy_approval_events').insert({
    organization_id: input.organizationId,
    campaign_blueprint_id: input.campaignBlueprintId || null,
    creative_id: input.creativeId || null,
    actor_user_id: UUID_REGEX.test(input.actorUserId) ? input.actorUserId : null,
    actor_name: input.actorName,
    event_type: input.eventType,
    details: input.details,
    metadata: input.metadata || {},
  });
}

export async function generateCampaignBlueprintWithPaddy(params: {
  db: SupabaseClient;
  orgId: string;
  actor: { id: string; fullName: string };
  rawBrief: Partial<PaddyCampaignBrief>;
  followUpAnswers?: Record<string, string>;
  adAccountId?: string | null;
  availablePixels?: Array<{ id: string; name: string }>;
  availablePages?: Array<{ id: string; name: string }>;
  metaCapabilities?: MetaExecutionCapabilities | null;
  textClient?: OpenAiTextClient;
  verifyInterestsFn?: (interestNames: string[]) => Promise<Array<{ id?: string; name: string; verifiedWithMeta?: boolean }>>;
}): Promise<PaddyCampaignBlueprint> {
  const { db, orgId, actor, rawBrief, followUpAnswers = {} } = params;

  const gate = await checkMutationAllowedAndQuotaLive(db, orgId, 'ai_requests', 1);
  if (!gate.allowed) {
    const err: any = new Error(gate.reason || 'AI request limit reached.');
    err.status = gate.statusCode || 403;
    err.upgradeRequired = true;
    err.upgradePrompt = gate.upgradePrompt;
    throw err;
  }

  const ctx = await loadTenantStrategyContextDb(db, orgId);
  const brief = normalizeBrief(
    {
      ...rawBrief,
      ...(followUpAnswers.campaignGoal ? { campaignGoal: followUpAnswers.campaignGoal } : {}),
      ...(followUpAnswers.productOrService ? { productOrService: followUpAnswers.productOrService } : {}),
      ...(followUpAnswers.targetLocation ? { targetLocation: followUpAnswers.targetLocation } : {}),
      ...(followUpAnswers.destinationUrl ? { destinationUrl: followUpAnswers.destinationUrl } : {}),
      ...(followUpAnswers.offerOrHook ? { offerOrHook: followUpAnswers.offerOrHook } : {}),
      ...(followUpAnswers.budgetAmount ? { budgetAmount: Number(followUpAnswers.budgetAmount) } : {}),
    },
    ctx.brandProfile,
    ctx.organization.currency || 'NGN'
  );

  const portfolioTarget = determineCreativePortfolioTarget(brief, ctx.brandProfile, ctx.assets);
  const client = params.textClient ?? createOpenAiTextClient();

  const availableAssetsSummary = ctx.assets.map((a) => ({
    id: a.id,
    title: a.title,
    role: a.assetRole,
    category: a.category,
    aspectRatio: a.aspectRatio,
    tags: a.tags,
  }));

  const systemInstruction = `You are Paddy, the senior paid social strategist, Meta Marketing API campaign architect, and creative director inside DSP SMART.
STRICT GROUNDING & ANDROMEDA READINESS RULES:
1. Read ONLY the provided organization brand profile, knowledge documents, historical campaign/CRM outcomes, asset library, and campaign brief.
2. NEVER invent business facts, prices, discounts, percentages, clinical/results claims, awards, guarantees, or customer testimonials that are NOT explicitly verified in the brief or brand profile.
3. Explicitly separate VERIFIED FACTS USED from AI RECOMMENDATIONS / ASSUMPTIONS.
4. CREATIVE DIVERSITY REQUIREMENT: Generate ${portfolioTarget.recommendedConceptCount} genuinely DISTINCT creative concepts (NOT resizing one creative into multiple formats). Each concept must use a distinct archetype (${portfolioTarget.recommendedArchetypes.join(', ')}), distinct opening hook, distinct customer motivation, and distinct visual scene composition, paired with a matching adCopy variant.
5. ADVANTAGE+ & SIGNAL ALIGNMENT: For standard commercial categories, prefer Advantage+ Placements and Advantage+ Audience targeting suggestions (unless Special Ad Category requires strict manual targeting). Never claim revenue/ROAS optimization if only clicks or unverified Pixel leads exist.
6. NEVER claim direct integration with, control over, or measurement of Meta's proprietary Andromeda retrieval algorithm—prepare superior creative inputs and supported Meta Marketing API configurations.
7. Meta objective must be one of: OUTCOME_LEADS, OUTCOME_SALES, OUTCOME_TRAFFIC, OUTCOME_AWARENESS, OUTCOME_ENGAGEMENT.
8. Output STRICT JSON matching the requested schema.`;

  const prompt = JSON.stringify(
    {
      organization: ctx.organization,
      brandProfile: ctx.brandProfile,
      knowledgeDocuments: ctx.knowledgeDocs,
      historicalPerformance: {
        adCampaignsCount: ctx.adCampaignsCount,
        campaigns: ctx.historicalCampaigns,
        crmOutcomeSummary: ctx.crmOutcomeSummary,
      },
      creativeDiversityRequirement: portfolioTarget,
      availableAssets: availableAssetsSummary,
      metaCapabilities: {
        adAccountId: params.adAccountId || null,
        availablePixels: params.availablePixels || [],
        availablePages: params.availablePages || [],
        capiStatus: params.metaCapabilities?.capiStatus || 'pixel_only_or_unverified',
      },
      campaignBrief: brief,
      followUpAnswers,
      requiredOutputFormat: {
        verifiedFactsUsed: ['string list of exact verified facts from brief & brand profile'],
        assumptionsNotes: ['string list of AI assumptions / recommendations requiring human check'],
        aiBlueprint: {
          overview: {
            campaignName: 'string',
            metaObjective: 'OUTCOME_LEADS | OUTCOME_SALES | OUTCOME_TRAFFIC | OUTCOME_AWARENESS | OUTCOME_ENGAGEMENT',
            buyingType: 'AUCTION',
            specialAdCategories: ['string'],
            summary: 'string',
            factVsRecommendationNote: 'string',
          },
          strategy: {
            funnelArchitecture: 'string',
            positioningAngle: 'string',
            recommendedFormats: ['string'],
            kpiBenchmarks: [{ metric: 'string', target: 'string', rationale: 'string' }],
          },
          conversion: {
            conversionLocation: 'WEBSITE | MESSAGING | LEAD_FORM | APP',
            conversionEvent: 'LEAD | PURCHASE | COMPLETE_REGISTRATION | CONTACT | LINK_CLICK',
            pixelOrDatasetId: 'string or null (must match availablePixels if chosen)',
            pageId: 'string or null (must match availablePages if chosen)',
            attributionSetting: '7d_click_1d_view',
            landingPageCheck: 'string',
          },
          audiences: {
            personas: [
              {
                name: 'string',
                summary: 'string',
                painPoints: ['string'],
                motivations: ['string'],
                objections: ['string'],
                messagingAngle: 'string',
              },
            ],
            adSets: [
              {
                key: 'adset_1',
                name: 'string',
                funnelRole: 'Prospecting | Retargeting',
                budgetSharePercent: 100,
                dailyBudgetAmount: brief.budgetAmount,
                optimizationGoal: 'LEAD_GENERATION | OFFSITE_CONVERSIONS | LINK_CLICKS | REACH',
                billingEvent: 'IMPRESSIONS',
                bidStrategy: 'LOWEST_COST_WITHOUT_CAP',
                conversionEvent: 'LEAD',
                placementsMode: 'advantage_plus | manual',
                targetingAutomationMode:
                  brief.specialAdCategory === 'NONE'
                    ? 'advantage_plus_audience'
                    : 'original_manual_audience',
                publisherPlatforms: ['facebook', 'instagram'],
                facebookPositions: ['feed', 'facebook_reels', 'story'],
                instagramPositions: ['stream', 'reels', 'story'],
                targeting: {
                  geoLocations: [{ type: 'city | country', name: brief.targetLocation }],
                  ageMin: 22,
                  ageMax: 55,
                  genders: ['all'],
                  languages: ['English'],
                  interests: [{ name: 'string' }],
                  behaviors: ['string'],
                  demographics: ['string'],
                  customAudiencesNote: 'string',
                  lookalikeNote: 'string',
                  exclusions: ['string'],
                  broadVsDetailedRationale: 'string',
                  specialAdCategoryComplianceNote: 'string',
                },
              },
            ],
          },
          budget: {
            budgetLevel: 'CBO | ABO',
            budgetType: brief.budgetType,
            totalBudgetAmount: brief.budgetType === 'lifetime' ? brief.budgetAmount : brief.budgetAmount * brief.durationDays,
            dailyBudgetAmount: brief.budgetType === 'daily' ? brief.budgetAmount : Math.round(brief.budgetAmount / brief.durationDays),
            currency: brief.currency,
            durationDays: brief.durationDays,
            bidStrategy: 'LOWEST_COST_WITHOUT_CAP',
            scheduleNotes: 'string',
          },
          placements: {
            mode: 'advantage_plus | manual',
            rationale: 'string',
            selectedPlacements: ['Facebook Feed', 'Instagram Feed', 'Instagram Stories & Reels', 'Threads Feed'],
            includeThreadsFeed: true,
            advantagePlusCreativeEnhancements: true,
          },
          creativeConcepts: [
            {
              conceptKey: 'concept_1',
              conceptName: 'string',
              archetype: 'product_focused | problem_solution | lifestyle | educational | testimonial_verified | demonstration | offer_led_verified | brand_trust | founder_expert_led | customer_experience',
              hook: 'Distinct opening attention hook',
              customerMotivation: 'Specific buyer motivation',
              angle: 'string',
              intendedAudience: 'string',
              placementRecommendation: 'Meta Feed + Stories/Reels',
              recommendedAspectRatios: brief.targetFormats,
              recommendedReferenceAssetIds: ['ONLY valid UUIDs from availableAssets'],
              creativeSpec: {
                visualConceptDescription: 'string',
                subjectFocus: 'string',
                environmentBackground: 'string',
                lightingMood: 'string',
                colorPalette: ['#hex'],
                compositionFraming: 'string',
                aspectRatio: '1:1',
                dimensions: '1080x1080',
                referenceAssetsToPreserve: ['string'],
                brandElementsToInclude: ['string'],
                safeZonesForTextOverlay: 'string',
                textOverlayGuidance: 'string',
                adCopyAlignment: 'string',
                ctaAlignment: 'string',
                targetAudiencePersona: 'string',
                platformPlacementNotes: 'string',
              },
              generationPrompt: 'Detailed photorealistic or editorial image prompt preserving reference asset identity with clean safe zones for headline/CTA overlay.',
            },
          ],
          adCopy: {
            variants: [
              {
                conceptKey: 'concept_1',
                primaryText: 'string',
                headline: 'string (max 40 chars preferred)',
                description: 'string',
                ctaType: 'LEARN_MORE | SIGN_UP | BOOK_NOW | CONTACT_US | SHOP_NOW | WHATSAPP_MESSAGE',
                ctaLabel: 'string',
                destinationUrl: brief.destinationUrl || brandUrlFallback(ctx.brandProfile),
              },
            ],
          },
          tracking: {
            utmSource: 'meta',
            utmMedium: 'paid_social',
            utmCampaign: 'slug_campaign_name',
            utmContentTemplate: '{{ad.name}}',
            attributionReadiness: 'string',
            launchChecklist: ['string'],
          },
        },
      },
    },
    null,
    2
  );

  const aiResponse = await client.generateJson({ systemInstruction, prompt });
  const rawResult = aiResponse.data || {};
  let aiBlueprint: PaddyAiBlueprintData = rawResult.aiBlueprint || rawResult;

  // Validate asset references strictly belong to this org's asset library
  const validOrgAssetIds = new Set(ctx.assets.map((a) => a.id));
  const sanitizedConcepts = (Array.isArray(aiBlueprint.creativeConcepts) ? aiBlueprint.creativeConcepts : [])
    .slice(0, 5)
    .map((c, idx) => {
      const pickedRefs = Array.isArray(c.recommendedReferenceAssetIds)
        ? c.recommendedReferenceAssetIds.filter((id) => validOrgAssetIds.has(id))
        : [];
      const fallbackBriefRefs = brief.selectedReferenceAssetIds.filter((id) => validOrgAssetIds.has(id));
      const ratios = (Array.isArray(c.recommendedAspectRatios) ? c.recommendedAspectRatios : brief.targetFormats)
        .filter((r): r is '1:1' | '4:5' | '9:16' | '1.91:1' => ['1:1', '4:5', '9:16', '1.91:1'].includes(r));

      return {
        ...c,
        conceptKey: c.conceptKey || `concept_${idx + 1}`,
        conceptName: c.conceptName || `Concept ${idx + 1}`,
        archetype: c.archetype || portfolioTarget.recommendedArchetypes[idx] || 'brand_trust',
        hook: c.hook || c.angle || c.conceptName,
        customerMotivation: c.customerMotivation || c.creativeSpec?.targetAudiencePersona || '',
        recommendedAspectRatios: ratios.length > 0 ? ratios : brief.targetFormats,
        recommendedReferenceAssetIds: pickedRefs.length > 0 ? pickedRefs : fallbackBriefRefs,
      };
    });

  aiBlueprint = {
    ...aiBlueprint,
    overview: {
      campaignName: aiBlueprint.overview?.campaignName || `${brief.productOrService} — Meta Campaign`,
      metaObjective: aiBlueprint.overview?.metaObjective || 'OUTCOME_LEADS',
      buyingType: 'AUCTION',
      specialAdCategories:
        brief.specialAdCategory !== 'NONE'
          ? [brief.specialAdCategory]
          : Array.isArray(aiBlueprint.overview?.specialAdCategories)
          ? aiBlueprint.overview.specialAdCategories
          : [],
      summary: aiBlueprint.overview?.summary || `Campaign blueprint for ${brief.productOrService}.`,
      factVsRecommendationNote:
        aiBlueprint.overview?.factVsRecommendationNote ||
        'Verified brand & brief inputs separated from Paddy strategy recommendations.',
    },
    placements: {
      mode: aiBlueprint.placements?.mode === 'manual' ? 'manual' : 'advantage_plus',
      rationale: aiBlueprint.placements?.rationale || 'Advantage+ Placements enables automatic budget distribution across highest-converting placements.',
      selectedPlacements: (() => {
        const selected = Array.isArray(aiBlueprint.placements?.selectedPlacements)
          ? aiBlueprint.placements.selectedPlacements
          : ['Facebook Feed', 'Instagram Feed', 'Instagram Stories & Reels', 'Threads Feed'];
        if (aiBlueprint.placements?.mode !== 'manual') return selected;
        if (aiBlueprint.placements?.includeThreadsFeed === false) {
          return selected.filter((placement) => placement !== 'Threads Feed');
        }
        return Array.from(new Set([...selected, 'Threads Feed']));
      })(),
      includeThreadsFeed: aiBlueprint.placements?.includeThreadsFeed !== false,
      advantagePlusCreativeEnhancements:
        aiBlueprint.placements?.advantagePlusCreativeEnhancements ?? true,
    },
    audiences: {
      personas: Array.isArray(aiBlueprint.audiences?.personas) ? aiBlueprint.audiences.personas : [],
      adSets: (Array.isArray(aiBlueprint.audiences?.adSets) ? aiBlueprint.audiences.adSets : []).map((adSet) => ({
        ...adSet,
        targetingAutomationMode:
          brief.specialAdCategory !== 'NONE'
            ? 'original_manual_audience'
            : adSet.targetingAutomationMode || 'advantage_plus_audience',
      })),
    },
    creativeConcepts: sanitizedConcepts,
  };

  aiBlueprint = enforceSpecialAdCategoryCompliance(aiBlueprint, brief.specialAdCategory);

  // Enrich interests with Meta Graph Targeting Search if verifier provided
  if (params.verifyInterestsFn && Array.isArray(aiBlueprint.audiences?.adSets)) {
    const allInterestNames = Array.from(
      new Set(
        aiBlueprint.audiences.adSets.flatMap((a) =>
          (a.targeting?.interests || []).map((i) => (typeof i === 'string' ? i : i.name)).filter(Boolean)
        )
      )
    ).slice(0, 12);
    if (allInterestNames.length > 0) {
      try {
        const verifiedList = await params.verifyInterestsFn(allInterestNames);
        const byLower = new Map(verifiedList.map((v) => [v.name.toLowerCase(), v]));
        aiBlueprint.audiences.adSets = aiBlueprint.audiences.adSets.map((adSet) => ({
          ...adSet,
          targeting: {
            ...adSet.targeting,
            interests: (adSet.targeting?.interests || []).map((orig) => {
              const name = typeof orig === 'string' ? orig : orig.name;
              const match = byLower.get(name.toLowerCase());
              return match ? match : { name, verifiedWithMeta: false };
            }),
          },
        }));
      } catch {
        // Non-fatal: keep recommended interest names flagged as unverified
      }
    }
  }

  // Compute DSP SMART Andromeda Readiness & Ad Intelligence Assessment
  const previewCreatives = sanitizedConcepts.flatMap((concept) =>
    concept.recommendedAspectRatios.map(
      (ratio) =>
        ({
          id: `preview_${concept.conceptKey}_${ratio}`,
          organizationId: orgId,
          campaignBlueprintId: 'preview',
          conceptKey: concept.conceptKey,
          conceptName: `${concept.conceptName} (${ratio})`,
          creativeFormat: ASPECT_RATIO_FORMAT[ratio] || 'single_image',
          intendedAudience: concept.intendedAudience || '',
          placementRecommendation: '',
          aspectRatio: ratio,
          dimensions: ASPECT_RATIO_DIMENSIONS[ratio] || '1080x1080',
          creativeSpec: concept.creativeSpec,
          generationPrompt: concept.generationPrompt || '',
          referenceAssetIds: concept.recommendedReferenceAssetIds || [],
          referenceAssetsUsed: [],
          headline: '',
          primaryText: '',
          description: '',
          ctaType: 'LEARN_MORE',
          ctaLabel: 'Learn More',
          destinationUrl: '',
          overlayConfig: {} as any,
          baseAssetId: null,
          baseAssetUrl: null,
          finalAssetId: null,
          finalAssetUrl: null,
          versionNumber: 1,
          status: 'generation_pending',
          selectedForCampaign: false,
          reviewComment: null,
          approvedBy: null,
          approvedAt: null,
          metaImageHash: null,
          metaCreativeId: null,
          metaAdId: null,
          createdAt: '',
          updatedAt: '',
        }) satisfies PaddyCampaignCreative
    )
  );

  const effectiveCaps: MetaExecutionCapabilities = params.metaCapabilities || {
    connected: Boolean(params.adAccountId),
    adAccountId: params.adAccountId || null,
    adAccountLabel: null,
    currency: brief.currency,
    timezone: null,
    pixels: params.availablePixels || [],
    pages: params.availablePages || [],
    capiStatus: params.availablePixels?.length ? 'pixel_only_or_unverified' : 'not_configured',
    warnings: [],
  };

  aiBlueprint.andromedaReadiness = await buildAndromedaReadinessReport({
    db,
    orgId,
    brief,
    brandProfile: ctx.brandProfile,
    assets: ctx.assets,
    aiBlueprint,
    creatives: previewCreatives,
    caps: effectiveCaps,
  });

  const verifiedFactsUsed: string[] = Array.isArray(rawResult.verifiedFactsUsed)
    ? rawResult.verifiedFactsUsed.map(String)
    : [
        `Business: ${ctx.brandProfile.businessName || ctx.organization.name}`,
        `Offer / Product: ${brief.productOrService}`,
        `Target Location: ${brief.targetLocation}`,
      ];
  const assumptionsNotes: string[] = Array.isArray(rawResult.assumptionsNotes)
    ? rawResult.assumptionsNotes.map(String)
    : ['Audience interests, placements, and creative directions are AI recommendations awaiting human approval.'];

  const sectionReviews: Record<CampaignSectionKey, { status: 'ai_recommended' }> = {
    overview: { status: 'ai_recommended' },
    strategy: { status: 'ai_recommended' },
    conversion: { status: 'ai_recommended' },
    audiences: { status: 'ai_recommended' },
    budget: { status: 'ai_recommended' },
    placements: { status: 'ai_recommended' },
    creative_concepts: { status: 'ai_recommended' },
    ad_copy: { status: 'ai_recommended' },
    creatives: { status: 'ai_recommended' },
    tracking: { status: 'ai_recommended' },
  };

  const { data: bpRow, error: bpErr } = await db
    .from('paddy_campaign_blueprints')
    .insert({
      organization_id: orgId,
      ad_account_id: params.adAccountId || null,
      title: aiBlueprint.overview.campaignName,
      status: 'ready_for_review',
      brief_input: brief,
      follow_up_questions: detectMissingBriefQuestions(brief, ctx.brandProfile, ctx.assets),
      follow_up_answers: followUpAnswers,
      verified_facts_used: verifiedFactsUsed,
      assumptions_notes: assumptionsNotes,
      ai_blueprint: aiBlueprint,
      human_overrides: {},
      section_reviews: sectionReviews,
      created_by: UUID_REGEX.test(actor.id) ? actor.id : null,
    })
    .select('*')
    .single();

  if (bpErr || !bpRow) {
    throw new Error(bpErr?.message || 'Unable to save Paddy campaign blueprint.');
  }

  // Materialize initial creative studio slots for every concept x format
  const creativeInserts: any[] = [];
  const copyVariants = Array.isArray(aiBlueprint.adCopy?.variants) ? aiBlueprint.adCopy.variants : [];

  for (const concept of sanitizedConcepts) {
    const matchedCopy =
      copyVariants.find((v) => v.conceptKey === concept.conceptKey) || copyVariants[0] || {
        primaryText: `${ctx.brandProfile.businessName || brief.productOrService}: ${brief.offerOrHook || brief.campaignGoal}`,
        headline: brief.productOrService.slice(0, 40),
        description: ctx.brandProfile.usps[0] || '',
        ctaType: brief.ctaPreference || 'LEARN_MORE',
        ctaLabel: 'Learn More',
        destinationUrl: brief.destinationUrl || ctx.brandProfile.website || '',
      };

    for (const ratio of concept.recommendedAspectRatios) {
      const dims = ASPECT_RATIO_DIMENSIONS[ratio] || '1080x1080';
      const spec: PaddyCreativeSpec = {
        ...concept.creativeSpec,
        aspectRatio: ratio,
        dimensions: dims,
      };
      creativeInserts.push({
        organization_id: orgId,
        campaign_blueprint_id: bpRow.id,
        concept_key: concept.conceptKey,
        concept_name: `${concept.conceptName} (${ratio})`,
        creative_format: ASPECT_RATIO_FORMAT[ratio] || 'single_image',
        intended_audience: concept.intendedAudience || '',
        placement_recommendation:
          ratio === '9:16'
            ? 'Instagram & Facebook Stories / Reels'
            : ratio === '1.91:1'
            ? 'Facebook Link / Audience Network Landscape'
            : 'Facebook & Instagram Feed',
        aspect_ratio: ratio,
        dimensions: dims,
        creative_spec: spec,
        generation_prompt: concept.generationPrompt || '',
        reference_asset_ids: concept.recommendedReferenceAssetIds || [],
        reference_assets_used: [],
        headline: matchedCopy.headline || '',
        primary_text: matchedCopy.primaryText || '',
        description: matchedCopy.description || '',
        cta_type: matchedCopy.ctaType || 'LEARN_MORE',
        cta_label: matchedCopy.ctaLabel || 'Learn More',
        destination_url: matchedCopy.destinationUrl || brief.destinationUrl || ctx.brandProfile.website || '',
        overlay_config: buildCreativeOverlayDefault(
          {
            headline: matchedCopy.headline || concept.conceptName,
            primaryText: matchedCopy.primaryText || '',
            ctaLabel: matchedCopy.ctaLabel || 'Learn More',
          },
          ctx.brandProfile
        ),
        status: 'generation_pending',
        selected_for_campaign: false,
      });
    }
  }

  let createdCreatives: PaddyCampaignCreative[] = [];
  if (creativeInserts.length > 0) {
    const { data: creativeRows, error: crErr } = await db
      .from('paddy_campaign_creatives')
      .insert(creativeInserts)
      .select('*');
    if (crErr) {
      throw new Error(crErr.message || 'Blueprint saved, but unable to initialize creative slots.');
    }
    createdCreatives = (creativeRows || []).map(mapCreativeRow);
  }

  await Promise.all([
    incrementUsageCounterLive(db, orgId, {
      aiRequests: 1,
      aiTokens: aiResponse.totalTokens || 1200,
    }),
    recordPaddyApprovalEventDb(db, {
      organizationId: orgId,
      campaignBlueprintId: bpRow.id,
      actorUserId: actor.id,
      actorName: actor.fullName,
      eventType: 'BLUEPRINT_CREATED_BY_PADDY',
      details: `Paddy created campaign blueprint "${bpRow.title}" with ${createdCreatives.length} creative slots using ${aiResponse.modelUsed}.`,
      metadata: { modelUsed: aiResponse.modelUsed, totalTokens: aiResponse.totalTokens },
    }),
    recordAuditLogDb(db, {
      organizationId: orgId,
      actorUserId: actor.id,
      actorName: actor.fullName,
      action: 'PADDY_CAMPAIGN_PLANNED',
      entityType: 'paddy_campaign_blueprints',
      entityId: bpRow.id,
      details: `Paddy planned "${bpRow.title}" (${createdCreatives.length} creatives queued).`,
    }),
  ]);

  return mapBlueprintRow(bpRow, createdCreatives);
}

function brandUrlFallback(brand: OrganizationBrandProfile): string {
  return brand.website || '';
}

export async function listCampaignBlueprintsDb(
  db: SupabaseClient,
  orgId: string
): Promise<PaddyCampaignBlueprint[]> {
  const { data: bpRows, error } = await db
    .from('paddy_campaign_blueprints')
    .select('*')
    .eq('organization_id', orgId)
    .order('updated_at', { ascending: false })
    .limit(50);
  if (error) throw new Error(error.message || 'Unable to load Paddy campaign blueprints.');
  if (!bpRows || bpRows.length === 0) return [];

  const bpIds = bpRows.map((b: any) => b.id);
  const { data: creativeRows } = await db
    .from('paddy_campaign_creatives')
    .select('*')
    .eq('organization_id', orgId)
    .in('campaign_blueprint_id', bpIds)
    .order('created_at', { ascending: true });

  const byBp = new Map<string, PaddyCampaignCreative[]>();
  for (const row of creativeRows || []) {
    const mapped = mapCreativeRow(row);
    const list = byBp.get(mapped.campaignBlueprintId) || [];
    list.push(mapped);
    byBp.set(mapped.campaignBlueprintId, list);
  }

  return bpRows.map((bp: any) => mapBlueprintRow(bp, byBp.get(bp.id) || []));
}

export async function getCampaignBlueprintByIdDb(
  db: SupabaseClient,
  orgId: string,
  blueprintId: string
): Promise<PaddyCampaignBlueprint | null> {
  if (!UUID_REGEX.test(blueprintId)) return null;
  const { data: bpRow, error } = await db
    .from('paddy_campaign_blueprints')
    .select('*')
    .eq('id', blueprintId)
    .eq('organization_id', orgId)
    .maybeSingle();
  if (error || !bpRow) return null;

  const { data: creativeRows } = await db
    .from('paddy_campaign_creatives')
    .select('*')
    .eq('campaign_blueprint_id', blueprintId)
    .eq('organization_id', orgId)
    .order('created_at', { ascending: true });

  return mapBlueprintRow(bpRow, (creativeRows || []).map(mapCreativeRow));
}
