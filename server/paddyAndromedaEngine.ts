import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  AdvantagePlusEvaluation,
  AndromedaReadinessDimension,
  AndromedaReadinessReport,
  BrandCreativeAsset,
  ContinuousLearningInsights,
  ConversionSignalAssessment,
  CreativeConceptArchetype,
  CreativeDiversityProfile,
  MetaAdCreativePerformanceItem,
  MetaExecutionCapabilities,
  OrganizationBrandProfile,
  PaddyAiBlueprintData,
  PaddyCampaignBlueprint,
  PaddyCampaignBrief,
  PaddyCampaignCreative,
} from '../src/types/dspSmart.ts';
import type { OpenAiTextClient } from './paddyArchitect.ts';

export const ASSESSMENT_LABEL =
  'DSP SMART — Andromeda Readiness & Ad Intelligence Assessment (Internal Readiness Metric)';

export const ASSESSMENT_DISCLAIMER =
  'Internal DSP SMART readiness evaluation only. DSP SMART does not access, measure, or control Meta’s proprietary Andromeda retrieval engine; this report prepares diverse creatives, conversion signals, and supported Advantage+ inputs for Meta delivery.';

export interface BudgetDiversityTarget {
  recommendedConceptCount: number;
  budgetTier: 'starter_learning' | 'growth_testing' | 'scale_portfolio';
  scalingRationale: string;
  recommendedArchetypes: CreativeConceptArchetype[];
}

function normalizeApproxUsdDailyBudget(amount: number, currency: string): number {
  const code = (currency || 'USD').toUpperCase();
  if (code === 'NGN') return amount / 1550;
  if (code === 'GHS') return amount / 15;
  if (code === 'KES') return amount / 130;
  if (code === 'ZAR') return amount / 18;
  if (code === 'GBP') return amount * 1.27;
  if (code === 'EUR') return amount * 1.08;
  return amount;
}

export function determineCreativePortfolioTarget(
  brief: Partial<PaddyCampaignBrief>,
  brandProfile: OrganizationBrandProfile,
  assets: BrandCreativeAsset[]
): BudgetDiversityTarget {
  const rawBudget = Math.max(0, Number(brief.budgetAmount || 0));
  const days = Math.max(1, Number(brief.durationDays || 14));
  const dailyNative = brief.budgetType === 'lifetime' ? rawBudget / days : rawBudget;
  const approxDailyUsd = normalizeApproxUsdDailyBudget(dailyNative, brief.currency || 'USD');

  const hasTestimonials =
    assets.some((a) => a.assetRole === 'testimonial_photo') ||
    Boolean(brandProfile.verifiedFacts?.testimonials);
  const hasVerifiedOffer = Boolean(brief.offerOrHook?.trim());
  const hasExpertOrStaff = assets.some((a) =>
    ['staff_photo', 'spokesperson_photo'].includes(a.assetRole)
  );

  const candidatePool: CreativeConceptArchetype[] = [
    'problem_solution',
    'product_focused',
    'educational',
    'brand_trust',
    'lifestyle',
    'demonstration',
    'customer_experience',
    ...(hasExpertOrStaff ? (['founder_expert_led'] as CreativeConceptArchetype[]) : []),
    ...(hasVerifiedOffer ? (['offer_led_verified'] as CreativeConceptArchetype[]) : []),
    ...(hasTestimonials ? (['testimonial_verified'] as CreativeConceptArchetype[]) : []),
  ];

  if (approxDailyUsd >= 120) {
    return {
      recommendedConceptCount: 5,
      budgetTier: 'scale_portfolio',
      scalingRationale:
        'Scale daily budget supports 5 distinct creative concepts to avoid delivery saturation and feed broad retrieval across placements.',
      recommendedArchetypes: candidatePool.slice(0, 5),
    };
  }
  if (approxDailyUsd >= 30) {
    return {
      recommendedConceptCount: 4,
      budgetTier: 'growth_testing',
      scalingRationale:
        'Growth testing budget supports 4 genuinely different creative concepts without starving Meta ad-set learning conversion volume.',
      recommendedArchetypes: candidatePool.slice(0, 4),
    };
  }
  return {
    recommendedConceptCount: 3,
    budgetTier: 'starter_learning',
    scalingRationale:
      'Focused learning budget supports 3 distinct concepts (different hooks, visuals, and angles) while concentrating impressions for statistical learning.',
    recommendedArchetypes: candidatePool.slice(0, 3),
  };
}

function normalizeTokenSet(value: string): Set<string> {
  return new Set(
    (value || '')
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length > 3)
  );
}

function jaccardSimilarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const item of a) {
    if (b.has(item)) inter += 1;
  }
  const union = a.size + b.size - inter;
  return union > 0 ? inter / union : 0;
}

export function evaluateCreativeDiversity(
  brief: Partial<PaddyCampaignBrief>,
  brandProfile: OrganizationBrandProfile,
  assets: BrandCreativeAsset[],
  aiBlueprint: PaddyAiBlueprintData,
  creatives: PaddyCampaignCreative[]
): CreativeDiversityProfile {
  const portfolioTarget = determineCreativePortfolioTarget(brief, brandProfile, assets);
  const concepts = Array.isArray(aiBlueprint.creativeConcepts) ? aiBlueprint.creativeConcepts : [];

  const archetypes = Array.from(
    new Set(
      concepts
        .map((c) => c.archetype)
        .filter((a): a is CreativeConceptArchetype => Boolean(a))
    )
  );
  const uniqueHooksCount = new Set(
    concepts.map((c) => (c.hook || c.angle || c.conceptName || '').trim().toLowerCase()).filter(Boolean)
  ).size;
  const uniqueVisualDirectionsCount = new Set(
    concepts
      .map((c) => (c.creativeSpec?.visualConceptDescription || c.generationPrompt || '').trim().toLowerCase())
      .filter(Boolean)
  ).size;
  const uniqueFormatsCount = new Set(
    creatives.length > 0
      ? creatives.map((c) => c.aspectRatio)
      : concepts.flatMap((c) => c.recommendedAspectRatios || [])
  ).size;

  const warnings: string[] = [];
  if (concepts.length < 2) {
    warnings.push(
      'Only 1 creative concept exists. Resizing a single image across aspect ratios does not provide creative diversity for Meta delivery.'
    );
  } else if (concepts.length < portfolioTarget.recommendedConceptCount) {
    warnings.push(
      `Current blueprint has ${concepts.length} concept(s), below the ${portfolioTarget.recommendedConceptCount} diverse concepts recommended for this budget tier.`
    );
  }

  // Near-duplicate check across concept hooks & visual prompts
  for (let i = 0; i < concepts.length; i += 1) {
    for (let j = i + 1; j < concepts.length; j += 1) {
      const hookSim = jaccardSimilarity(
        normalizeTokenSet(`${concepts[i].hook || ''} ${concepts[i].angle || ''}`),
        normalizeTokenSet(`${concepts[j].hook || ''} ${concepts[j].angle || ''}`)
      );
      const visSim = jaccardSimilarity(
        normalizeTokenSet(concepts[i].creativeSpec?.visualConceptDescription || concepts[i].generationPrompt || ''),
        normalizeTokenSet(concepts[j].creativeSpec?.visualConceptDescription || concepts[j].generationPrompt || '')
      );
      if (hookSim >= 0.72 || visSim >= 0.75) {
        warnings.push(
          `Concepts "${concepts[i].conceptName}" and "${concepts[j].conceptName}" are overly similar; differentiate visual scene, motivation, or hook.`
        );
      }
    }
  }

  const diversityStatus: CreativeDiversityProfile['diversityStatus'] =
    concepts.length >= portfolioTarget.recommendedConceptCount && warnings.length === 0 && uniqueHooksCount >= 3
      ? 'strong'
      : concepts.length >= 2
      ? 'moderate'
      : 'needs_expansion';

  return {
    recommendedConceptCount: portfolioTarget.recommendedConceptCount,
    budgetTier: portfolioTarget.budgetTier,
    scalingRationale: portfolioTarget.scalingRationale,
    archetypesCovered: archetypes,
    uniqueHooksCount,
    uniqueVisualDirectionsCount,
    uniqueFormatsCount,
    nearDuplicateWarnings: warnings,
    diversityStatus,
  };
}

export function evaluateAdvantagePlusSuitability(
  brief: Partial<PaddyCampaignBrief>,
  aiBlueprint: PaddyAiBlueprintData,
  caps: MetaExecutionCapabilities | null
): AdvantagePlusEvaluation {
  const specialCategory = brief.specialAdCategory || 'NONE';
  const isSpecial = specialCategory !== 'NONE';
  const objective = (aiBlueprint.overview?.metaObjective || 'OUTCOME_LEADS').toUpperCase();
  const hasStrongConversionSignal = Boolean(
    aiBlueprint.conversion?.pixelOrDatasetId || (caps?.pixels && caps.pixels.length > 0)
  );
  const dailyBudget = Number(aiBlueprint.budget?.dailyBudgetAmount || brief.budgetAmount || 0);
  const approxDailyUsd = normalizeApproxUsdDailyBudget(dailyBudget, brief.currency || 'USD');
  const adSetCount = Math.max(1, aiBlueprint.audiences?.adSets?.length || 1);

  const advantagePlusAudienceRecommended = !isSpecial;
  const advantagePlusPlacementsRecommended = objective !== 'OUTCOME_AWARENESS' || true;
  const advantagePlusCampaignBudgetRecommended = adSetCount > 1 && approxDailyUsd >= 25;
  const advantagePlusCreativeEnhancementsRecommended = true;

  const comparisonRows: AdvantagePlusEvaluation['comparisonRows'] = [
    {
      capability: 'Audience Targeting',
      automatedOption: 'Advantage+ Audience (Meta expands from targeting suggestions to higher-converting users)',
      manualOption: 'Original Manual Audience (strict age, gender, and detailed interest constraints)',
      recommended: isSpecial ? 'manual' : 'automated',
      rationale: isSpecial
        ? `Special Ad Category (${specialCategory}) disables unrestricted Advantage+ expansion and locks age 18–65+ / all genders.`
        : 'Broad / Advantage+ Audience pairs effectively with diverse creative hooks when Meta has clear geo and conversion signals.',
    },
    {
      capability: 'Placements',
      automatedOption: 'Advantage+ Placements (Facebook Feed, Instagram Feed, Stories, Reels, Audience Network)',
      manualOption: 'Manual Placement Selection (restricted to specific feeds or Reels only)',
      recommended: aiBlueprint.placements?.mode === 'manual' && !advantagePlusPlacementsRecommended ? 'manual' : 'automated',
      rationale:
        'Advantage+ Placements lets delivery shift impressions to whichever surface (Feed, Reels, Stories) converts at lower cost, provided 1:1, 4:5, and 9:16 assets are supplied.',
    },
    {
      capability: 'Budget Allocation',
      automatedOption: 'Advantage+ Campaign Budget / CBO (Meta allocates spend dynamically across ad sets)',
      manualOption: 'Ad Set Budget Optimization / ABO (fixed budget per ad set)',
      recommended: adSetCount <= 1 ? 'manual' : advantagePlusCampaignBudgetRecommended ? 'automated' : 'hybrid',
      rationale:
        adSetCount <= 1
          ? 'Single consolidated ad set simplifies learning without splitting budget across thin audiences.'
          : 'CBO automatically rewards stronger audience/creative pockets when multiple ad sets run in parallel.',
    },
    {
      capability: 'Creative Enhancements',
      automatedOption: 'Advantage+ Creative Standard Enhancements (safe brightness/aspect adjustments where opted-in)',
      manualOption: 'Strict manual asset rendering only',
      recommended: 'hybrid',
      rationale:
        'Allow non-destructive standard enhancements while protecting brand-locked logo & safe-zone composited finals via human review.',
    },
    {
      capability: 'Bidding Strategy',
      automatedOption: hasStrongConversionSignal ? 'Highest Volume (Lowest Cost without cap)' : 'Maximize Landing Page Views / Link Clicks',
      manualOption: 'Cost Cap / Bid Cap (strict CPA ceiling)',
      recommended: 'automated',
      rationale:
        approxDailyUsd < 100
          ? 'Lowest Cost / Highest Volume avoids under-delivery during initial learning before setting strict Cost Caps.'
          : 'Start with Highest Volume or transition to Cost Per Result Goal once 50+ weekly conversions stabilize.',
    },
  ];

  const specialAdCategoryImpact = isSpecial
    ? `Meta Special Ad Category (${specialCategory}) active: Advantage+ unrestricted audience expansion is disabled; age is locked 18–65+, gender is all, lookalikes are disabled, and geo requires minimum 15-mile/25km radius.`
    : 'Standard commercial category: eligible for Advantage+ Audience suggestions, broad delivery, custom/retargeting exclusions, and lookalikes.';

  const audienceMixSummary =
    aiBlueprint.audiences?.adSets
      ?.map((a) => `${a.name} (${a.targetingAutomationMode === 'advantage_plus_audience' ? 'Advantage+ Audience' : 'Manual'})`)
      .join(' · ') || 'Single consolidated audience set';

  return {
    advantagePlusAudienceRecommended,
    advantagePlusAudienceMode: advantagePlusAudienceRecommended
      ? 'advantage_plus_audience'
      : 'original_manual_audience',
    advantagePlusPlacementsRecommended,
    advantagePlusCampaignBudgetRecommended,
    advantagePlusCreativeEnhancementsRecommended,
    automatedBiddingStrategy: 'LOWEST_COST_WITHOUT_CAP',
    comparisonRows,
    specialAdCategoryImpact,
    audienceMixSummary,
  };
}

export async function inspectConversionSignalsDb(params: {
  db: SupabaseClient;
  orgId: string;
  brief: Partial<PaddyCampaignBrief>;
  aiBlueprint: PaddyAiBlueprintData;
  caps: MetaExecutionCapabilities | null;
  currency: string;
}): Promise<ConversionSignalAssessment> {
  const { db, orgId, brief, aiBlueprint, caps, currency } = params;

  const pixelId =
    aiBlueprint.conversion?.pixelOrDatasetId || caps?.pixels?.[0]?.id || null;
  const matchedPixel = caps?.pixels?.find((p) => p.id === pixelId) || caps?.pixels?.[0] || null;
  const pixelConfigured = Boolean(pixelId);

  const capiStatus: ConversionSignalAssessment['conversionsApiStatus'] = !pixelConfigured
    ? 'missing'
    : caps?.capiStatus === 'detected'
    ? 'verified_active'
    : 'unverified_or_pixel_only';

  const destUrl = (brief.destinationUrl || '').trim();
  const hasValidUrl = /^https?:\/\/[^ "]+$/i.test(destUrl);

  // Query tenant CRM contacts & opportunities safely within organization_id
  let totalContacts = 0;
  let totalOpportunities = 0;
  let qualifiedLeads = 0;
  let wonDealsCount = 0;
  let wonRevenueMinor = 0;

  try {
    const [contactsCountRes, oppsRes] = await Promise.all([
      db.from('contacts').select('*', { count: 'exact', head: true }).eq('organization_id', orgId),
      db
        .from('opportunities')
        .select('id, stage_name, qualification_status, estimated_value_minor, lead_source, campaign_attribution')
        .eq('organization_id', orgId)
        .limit(250),
    ]);
    totalContacts = Number(contactsCountRes.count || 0);
    const opps = Array.isArray(oppsRes.data) ? oppsRes.data : [];
    totalOpportunities = opps.length;
    for (const opp of opps) {
      if (opp.qualification_status === 'qualified') {
        qualifiedLeads += 1;
      }
      const stageLower = String(opp.stage_name || '').toLowerCase();
      if (stageLower.includes('won') || stageLower.includes('closed won') || stageLower.includes('converted')) {
        wonDealsCount += 1;
        wonRevenueMinor += Number(opp.estimated_value_minor || 0);
      }
    }
  } catch {
    // Graceful non-fatal fallback if CRM tables unavailable in test context
  }

  const crmIntegrationStatus: ConversionSignalAssessment['crmIntegrationStatus'] =
    wonDealsCount > 0 || qualifiedLeads > 0
      ? 'active_with_outcomes'
      : totalContacts > 0 || totalOpportunities > 0
      ? 'connected_no_attributed_leads'
      : 'not_used';

  const objective = (aiBlueprint.overview?.metaObjective || 'OUTCOME_LEADS').toUpperCase();
  const convLoc = aiBlueprint.conversion?.conversionLocation || 'WEBSITE';
  const convEvent = (aiBlueprint.conversion?.conversionEvent || 'LEAD').toUpperCase();

  let optimizationTier: ConversionSignalAssessment['optimizationTier'] = 'landing_page_views_or_clicks';
  let recommendedOptimizationEvent = 'LANDING_PAGE_VIEWS';

  if (objective === 'OUTCOME_SALES' && pixelConfigured && wonRevenueMinor > 0 && convEvent === 'PURCHASE') {
    optimizationTier = 'actual_revenue_value';
    recommendedOptimizationEvent = 'OFFSITE_CONVERSIONS (Purchase with Value)';
  } else if (objective === 'OUTCOME_SALES' && pixelConfigured) {
    optimizationTier = 'qualified_crm_purchase';
    recommendedOptimizationEvent = 'OFFSITE_CONVERSIONS (Purchase)';
  } else if ((objective === 'OUTCOME_LEADS' || convLoc === 'LEAD_FORM') && qualifiedLeads > 0 && capiStatus === 'verified_active') {
    optimizationTier = 'qualified_appointment_or_lead';
    recommendedOptimizationEvent = 'LEAD (CRM-qualified CAPI Conversion Lead)';
  } else if (pixelConfigured || convLoc === 'LEAD_FORM') {
    optimizationTier = 'standard_pixel_lead';
    recommendedOptimizationEvent = convLoc === 'LEAD_FORM' ? 'LEAD_GENERATION (Instant Form)' : `OFFSITE_CONVERSIONS (${convEvent})`;
  } else if (objective === 'OUTCOME_AWARENESS') {
    optimizationTier = 'impressions_awareness';
    recommendedOptimizationEvent = 'REACH';
  }

  let honestLimitationNotice = '';
  if (!pixelConfigured && convLoc === 'WEBSITE') {
    honestLimitationNotice =
      'No Meta Pixel or Dataset is connected. Campaign cannot legitimately optimize for website conversions, leads, or purchases—only link clicks or landing page views can be measured until a Pixel/CAPI dataset is attached.';
  } else if (capiStatus !== 'verified_active') {
    honestLimitationNotice =
      'Meta Pixel is selected, but Conversions API (CAPI) server-side events and event_id deduplication are not yet verified active in Meta Business Manager. Do not claim closed-loop revenue optimization until Purchase/Qualified Lead CAPI events are firing.';
  } else if (crmIntegrationStatus !== 'active_with_outcomes') {
    honestLimitationNotice =
      'Browser/server tracking exists, but CRM qualified-lead or won-revenue outcomes are not yet linked for this campaign—lead volume should not be confused with qualified revenue.';
  } else {
    honestLimitationNotice =
      'Pixel, dataset, and CRM pipeline outcomes are present; continue verifying event_id deduplication between browser Pixel and CAPI.';
  }

  const funnelSignalLadder: ConversionSignalAssessment['funnelSignalLadder'] = [
    {
      level: 'impressions',
      label: 'Impressions & Reach',
      available: true,
      evidence: 'Always available from Meta delivery reporting.',
    },
    {
      level: 'clicks',
      label: 'Link Clicks & Landing Page Views',
      available: hasValidUrl || convLoc !== 'WEBSITE',
      evidence: hasValidUrl ? `Verified destination URL: ${destUrl}` : 'Destination URL missing or invalid.',
    },
    {
      level: 'leads',
      label: 'Standard Leads / Instant Form Submissions',
      available: pixelConfigured || convLoc === 'LEAD_FORM' || convLoc === 'MESSAGING',
      evidence: pixelConfigured
        ? `Meta Pixel ${pixelId}${matchedPixel?.lastFiredTime ? ` (last fired ${matchedPixel.lastFiredTime.slice(0, 10)})` : ''}`
        : convLoc === 'LEAD_FORM'
        ? 'Native Meta Instant Form lead signal'
        : 'Requires Pixel or Instant Form',
    },
    {
      level: 'qualified_leads',
      label: 'CRM Qualified Leads',
      available: qualifiedLeads > 0,
      evidence:
        qualifiedLeads > 0
          ? `${qualifiedLeads} qualified opportunities recorded in tenant CRM.`
          : 'No qualified CRM opportunities recorded yet.',
    },
    {
      level: 'appointments',
      label: 'Booked Appointments / Consultations',
      available: convEvent === 'SCHEDULE' || qualifiedLeads > 0,
      evidence:
        convEvent === 'SCHEDULE'
          ? 'Schedule / appointment conversion event selected.'
          : 'Map booking confirmation thank-you event or CRM appointment stage.',
    },
    {
      level: 'purchases',
      label: 'Completed Purchases',
      available: (convEvent === 'PURCHASE' && pixelConfigured) || wonDealsCount > 0,
      evidence:
        wonDealsCount > 0
          ? `${wonDealsCount} won deals in CRM.`
          : 'Requires Purchase event with value parameter or closed-won CRM sync.',
    },
    {
      level: 'actual_revenue',
      label: 'Actual Revenue / Value Optimization',
      available: wonRevenueMinor > 0 && pixelConfigured && capiStatus === 'verified_active',
      evidence:
        wonRevenueMinor > 0 && capiStatus === 'verified_active'
          ? `CRM won value tracked (${currency} ${(wonRevenueMinor / 100).toLocaleString()}).`
          : 'Not verified end-to-end; avoid claiming ROAS/revenue optimization yet.',
    },
  ];

  const actionItems: string[] = [];
  if (!pixelConfigured && convLoc === 'WEBSITE') {
    actionItems.push('Connect or select a Meta Pixel / Dataset ID in Section 3 (Conversion) before launching website conversion ads.');
  }
  if (pixelConfigured && capiStatus !== 'verified_active') {
    actionItems.push('Configure Meta Conversions API (server-side events) with shared event_id deduplication in Meta Events Manager.');
  }
  if (!hasValidUrl && convLoc === 'WEBSITE') {
    actionItems.push('Provide a live HTTPS landing page URL with functional booking/checkout confirmation tracking.');
  }
  if (crmIntegrationStatus !== 'active_with_outcomes') {
    actionItems.push('Ensure Meta UTM parameters (utm_campaign / utm_content) write lead source into DSP SMART CRM opportunities so lead quality is measurable.');
  }

  return {
    pixelConfigured,
    pixelId,
    conversionsApiStatus: capiStatus,
    datasetConfigured: pixelConfigured,
    deduplicationReadiness: !pixelConfigured
      ? 'not_applicable'
      : capiStatus === 'verified_active'
      ? 'ready'
      : 'needs_event_id_setup',
    landingPageStatus: hasValidUrl ? 'verified_url_present' : 'missing_or_unverified',
    crmIntegrationStatus,
    crmSummary: {
      totalContacts,
      totalOpportunities,
      qualifiedLeads,
      wonDealsCount,
      wonRevenueMinor,
      currency,
    },
    funnelSignalLadder,
    recommendedOptimizationEvent,
    optimizationTier,
    honestLimitationNotice,
    actionItems,
  };
}

export async function buildAndromedaReadinessReport(params: {
  db: SupabaseClient;
  orgId: string;
  brief: Partial<PaddyCampaignBrief>;
  brandProfile: OrganizationBrandProfile;
  assets: BrandCreativeAsset[];
  aiBlueprint: PaddyAiBlueprintData;
  creatives: PaddyCampaignCreative[];
  caps: MetaExecutionCapabilities | null;
}): Promise<AndromedaReadinessReport> {
  const { db, orgId, brief, brandProfile, assets, aiBlueprint, creatives, caps } = params;

  const creativeDiversity = evaluateCreativeDiversity(brief, brandProfile, assets, aiBlueprint, creatives);
  const advantagePlus = evaluateAdvantagePlusSuitability(brief, aiBlueprint, caps);
  const conversionSignals = await inspectConversionSignalsDb({
    db,
    orgId,
    brief,
    aiBlueprint,
    caps,
    currency: brief.currency || aiBlueprint.budget?.currency || 'NGN',
  });

  const conceptsCount = (aiBlueprint.creativeConcepts || []).length;
  const generatedCreatives = creatives.filter((c) => Boolean(c.finalAssetId || c.baseAssetId));
  const approvedCreatives = creatives.filter((c) =>
    ['approved', 'selected_for_campaign', 'published'].includes(c.status)
  );
  const refAssetsCount = assets.filter((a) => !['ai_generated', 'composited_final'].includes(a.assetRole)).length;
  const uniqueRatios = new Set(creatives.map((c) => c.aspectRatio));
  const adSets = aiBlueprint.audiences?.adSets || [];
  const hasDailyBudget = Number(aiBlueprint.budget?.dailyBudgetAmount || 0) > 0;
  const hasPageId = Boolean(aiBlueprint.conversion?.pageId || caps?.pages?.length);
  const hasUtms = Boolean(aiBlueprint.tracking?.utmSource && aiBlueprint.tracking?.utmCampaign);

  const dimensions: AndromedaReadinessDimension[] = [
    {
      key: 'creative_diversity',
      label: '1. Creative Diversity',
      status:
        creativeDiversity.diversityStatus === 'strong'
          ? 'ready'
          : creativeDiversity.diversityStatus === 'moderate'
          ? 'needs_improvement'
          : 'missing',
      scoreOutOf10:
        creativeDiversity.diversityStatus === 'strong' ? 9 : creativeDiversity.diversityStatus === 'moderate' ? 6 : 3,
      summary: `${creativeDiversity.uniqueHooksCount} distinct hooks across ${creativeDiversity.archetypesCovered.length || conceptsCount} messaging angles.`,
      reason:
        creativeDiversity.nearDuplicateWarnings[0] ||
        'Meta automated retrieval performs strongest when distinct buyer motivations, visuals, and hooks reach separate audience pockets.',
      recommendedAction:
        creativeDiversity.diversityStatus === 'strong'
          ? 'Keep each concept visually and verbally distinct during production.'
          : 'Add or differentiate creative concepts with distinct customer motivations instead of resizing one concept.',
    },
    {
      key: 'creative_asset_quality',
      label: '2. Creative Asset Quality & Brand Grounding',
      status:
        generatedCreatives.length > 0 && refAssetsCount > 0
          ? 'ready'
          : generatedCreatives.length > 0 || refAssetsCount > 0
          ? 'needs_improvement'
          : 'missing',
      scoreOutOf10:
        generatedCreatives.length === creatives.length && creatives.length > 0 && refAssetsCount > 0
          ? 9
          : generatedCreatives.length > 0 || refAssetsCount > 0
          ? 6
          : 2,
      summary: `${generatedCreatives.length}/${creatives.length || conceptsCount} creative visuals produced · ${refAssetsCount} brand reference asset(s) uploaded.`,
      reason: 'Real brand/product reference images preserve authenticity and prevent generic synthetic ad fatigue.',
      recommendedAction:
        refAssetsCount === 0
          ? 'Upload real product, clinic/location, staff, and logo assets in Brand & Creative Assets.'
          : generatedCreatives.length < creatives.length
          ? 'Generate visuals (and apply Safe-Zone Overlays) for pending creative slots in Creative Studio.'
          : 'Review generated assets and approve selected finals.',
    },
    {
      key: 'meaningful_concepts_count',
      label: '3. Meaningful Creative Concept Volume',
      status:
        conceptsCount >= creativeDiversity.recommendedConceptCount
          ? 'ready'
          : conceptsCount >= 2
          ? 'needs_improvement'
          : 'missing',
      scoreOutOf10:
        conceptsCount >= creativeDiversity.recommendedConceptCount ? 9 : conceptsCount >= 2 ? 6 : 2,
      summary: `${conceptsCount} concepts planned vs ${creativeDiversity.recommendedConceptCount} recommended for ${creativeDiversity.budgetTier.replace(/_/g, ' ')}.`,
      reason: creativeDiversity.scalingRationale,
      recommendedAction:
        conceptsCount >= creativeDiversity.recommendedConceptCount
          ? 'Portfolio count matches campaign budget and expected learning volume.'
          : `Expand concept portfolio toward ${creativeDiversity.recommendedConceptCount} distinct angles before scaling spend.`,
    },
    {
      key: 'audience_strategy',
      label: '4. Audience Strategy & Exclusions',
      status: adSets.length > 0 && adSets.every((a) => (a.targeting?.geoLocations || []).length > 0) ? 'ready' : 'needs_improvement',
      scoreOutOf10: adSets.length > 0 && adSets.some((a) => (a.targeting?.exclusions || []).length > 0) ? 9 : 7,
      summary: `${adSets.length} ad set(s) · ${advantagePlus.audienceMixSummary}.`,
      reason: advantagePlus.specialAdCategoryImpact,
      recommendedAction:
        adSets.some((a) => (a.targeting?.exclusions || []).length > 0)
          ? 'Verify recent converter/customer exclusions inside Meta Audiences before launch.'
          : 'Add converter/existing customer exclusions so acquisition spend targets net-new prospects.',
    },
    {
      key: 'advantage_plus_suitability',
      label: '5. Advantage+ Suitability',
      status:
        aiBlueprint.placements?.mode === 'advantage_plus' ||
        adSets.some((a) => a.targetingAutomationMode === 'advantage_plus_audience')
          ? 'ready'
          : 'needs_improvement',
      scoreOutOf10:
        aiBlueprint.placements?.mode === 'advantage_plus' &&
        (!advantagePlus.advantagePlusAudienceRecommended ||
          adSets.some((a) => a.targetingAutomationMode === 'advantage_plus_audience'))
          ? 9
          : 7,
      summary: `Audience: ${advantagePlus.advantagePlusAudienceMode.replace(/_/g, ' ')} · Placements: ${aiBlueprint.placements?.mode === 'advantage_plus' ? 'Advantage+' : 'Manual'}.`,
      reason: advantagePlus.comparisonRows[0].rationale,
      recommendedAction:
        advantagePlus.advantagePlusAudienceRecommended &&
        !adSets.some((a) => a.targetingAutomationMode === 'advantage_plus_audience')
          ? 'Consider enabling Advantage+ Audience on non-restricted ad sets alongside broad conversion optimization.'
          : 'Automation configuration aligns with current Special Ad Category and creative inputs.',
    },
    {
      key: 'conversion_tracking_readiness',
      label: '6. Conversion Signal & CAPI Readiness',
      status:
        conversionSignals.pixelConfigured && conversionSignals.conversionsApiStatus === 'verified_active'
          ? 'ready'
          : conversionSignals.pixelConfigured || aiBlueprint.conversion?.conversionLocation === 'LEAD_FORM'
          ? 'needs_improvement'
          : 'missing',
      scoreOutOf10:
        conversionSignals.pixelConfigured && conversionSignals.conversionsApiStatus === 'verified_active'
          ? 9
          : conversionSignals.pixelConfigured
          ? 6
          : 2,
      summary: conversionSignals.pixelConfigured
        ? `Pixel ${conversionSignals.pixelId} · CAPI: ${conversionSignals.conversionsApiStatus.replace(/_/g, ' ')}.`
        : 'No Meta Pixel or Dataset linked.',
      reason: conversionSignals.honestLimitationNotice,
      recommendedAction:
        conversionSignals.actionItems[0] || 'Keep Pixel and CAPI event_id deduplication monitored after launch.',
    },
    {
      key: 'campaign_objective_alignment',
      label: '7. Campaign Objective Alignment',
      status:
        aiBlueprint.overview?.metaObjective &&
        hasPageId &&
        !(aiBlueprint.overview.metaObjective === 'OUTCOME_SALES' && !conversionSignals.pixelConfigured)
          ? 'ready'
          : 'needs_improvement',
      scoreOutOf10:
        aiBlueprint.overview?.metaObjective === 'OUTCOME_SALES' && !conversionSignals.pixelConfigured ? 4 : 9,
      summary: `Objective: ${aiBlueprint.overview?.metaObjective || 'Unset'} → Optimizing for ${conversionSignals.recommendedOptimizationEvent}.`,
      reason:
        aiBlueprint.overview?.metaObjective === 'OUTCOME_SALES' && !conversionSignals.pixelConfigured
          ? 'Sales objective without a Pixel/Purchase signal forces delivery toward low-intent link clicks.'
          : 'Meta campaign objective, ad set optimization goal, and CTA align cleanly.',
      recommendedAction:
        !hasPageId
          ? 'Select a verified Facebook Page in Section 3 (Conversion) before Meta execution.'
          : 'Confirm optimization event matches highest verified signal available.',
    },
    {
      key: 'budget_suitability',
      label: '8. Budget & Learning Suitability',
      status: hasDailyBudget ? 'ready' : 'missing',
      scoreOutOf10: hasDailyBudget ? (adSets.length <= 2 ? 9 : 7) : 2,
      summary: `${aiBlueprint.budget?.currency || 'NGN'} ${aiBlueprint.budget?.dailyBudgetAmount || 0}/day (${aiBlueprint.budget?.budgetLevel || 'ABO'}) across ${adSets.length} ad set(s).`,
      reason: 'Consolidating budget avoids starving Meta’s ~50 conversions/week learning threshold across fragmented ad sets.',
      recommendedAction:
        adSets.length > 2
          ? 'Consider consolidating ad sets or enabling CBO (Advantage+ Campaign Budget) to avoid fragmented spend.'
          : 'Budget concentration supports steady Meta learning.',
    },
    {
      key: 'placement_compatibility',
      label: '9. Placement Aspect-Ratio Coverage',
      status:
        uniqueRatios.has('1:1') && (uniqueRatios.has('9:16') || uniqueRatios.has('4:5'))
          ? 'ready'
          : uniqueRatios.size > 0
          ? 'needs_improvement'
          : 'missing',
      scoreOutOf10:
        uniqueRatios.has('1:1') && uniqueRatios.has('4:5') && uniqueRatios.has('9:16')
          ? 10
          : uniqueRatios.size >= 2
          ? 7
          : 4,
      summary: `Formats queued: ${Array.from(uniqueRatios).join(', ') || 'None'}.`,
      reason: 'Supplying native 1:1/4:5 Feed and 9:16 Stories/Reels ratios lets Advantage+ Placements avoid awkward cropping.',
      recommendedAction:
        !uniqueRatios.has('9:16')
          ? 'Adapt top-performing creative concepts to 9:16 vertical format for Stories & Reels inventory.'
          : 'Placement ratios cover Feed and Vertical Stories/Reels.',
    },
    {
      key: 'measurement_readiness',
      label: '10. Measurement, UTMs & CRM Feedback Readiness',
      status:
        hasUtms && conversionSignals.crmIntegrationStatus === 'active_with_outcomes'
          ? 'ready'
          : hasUtms
          ? 'needs_improvement'
          : 'missing',
      scoreOutOf10:
        hasUtms && conversionSignals.crmIntegrationStatus === 'active_with_outcomes' ? 9 : hasUtms ? 7 : 3,
      summary: `UTMs: ${hasUtms ? 'Configured' : 'Missing'} · CRM outcomes: ${conversionSignals.crmIntegrationStatus.replace(/_/g, ' ')}.`,
      reason:
        'Connecting Meta UTM attribution to DSP SMART CRM qualified leads & won revenue ensures Paddy learns from real business profit rather than vanity CTR.',
      recommendedAction:
        conversionSignals.crmIntegrationStatus === 'active_with_outcomes'
          ? `Ready for closed-loop evaluation (${approvedCreatives.length} creative(s) approved).`
          : 'Tag incoming leads from Meta UTMs inside CRM Opportunities so qualified-lead rates feed back to Paddy.',
    },
  ];

  const totalPoints = dimensions.reduce((sum, d) => sum + d.scoreOutOf10, 0);
  const internalReadinessPercent = Math.round((totalPoints / (dimensions.length * 10)) * 100);

  const whatIsReady = dimensions.filter((d) => d.status === 'ready').map((d) => `${d.label}: ${d.summary}`);
  const whatNeedsImprovement = dimensions
    .filter((d) => d.status === 'needs_improvement')
    .map((d) => `${d.label}: ${d.summary}`);
  const whatIsMissing = dimensions.filter((d) => d.status === 'missing').map((d) => `${d.label}: ${d.summary}`);

  const recommendedActions: AndromedaReadinessReport['recommendedActions'] = dimensions
    .filter((d) => d.status !== 'ready')
    .map((d) => ({
      priority: d.status === 'missing' ? 'high' : 'medium',
      action: d.recommendedAction,
      reason: d.reason,
      requiresHumanApproval: true,
    }));

  return {
    assessmentLabel: ASSESSMENT_LABEL,
    disclaimer: ASSESSMENT_DISCLAIMER,
    generatedAt: new Date().toISOString(),
    internalReadinessPercent,
    overallStatus:
      whatIsMissing.length > 0 ? 'incomplete' : whatNeedsImprovement.length > 0 ? 'needs_improvement' : 'ready',
    creativeDiversity,
    advantagePlus,
    conversionSignals,
    dimensions,
    whatIsReady,
    whatNeedsImprovement,
    whatIsMissing,
    recommendedActions,
  };
}

export function classifyCreativePerformanceIntelligence(
  ads: MetaAdCreativePerformanceItem[],
  currency: string | null
): {
  highPerformingConcepts: string[];
  lowPerformingConcepts: string[];
  fatigueWarnings: string[];
  placementInsights: string[];
  dataLimitations: string[];
} {
  const highPerformingConcepts: string[] = [];
  const lowPerformingConcepts: string[] = [];
  const fatigueWarnings: string[] = [];
  const placementInsights: string[] = [];
  const dataLimitations: string[] = [];

  if (ads.length === 0) {
    dataLimitations.push('No ad-level performance records returned for the selected date range.');
    return { highPerformingConcepts, lowPerformingConcepts, fatigueWarnings, placementInsights, dataLimitations };
  }

  const withSpend = ads.filter((a) => (a.spend ?? 0) > 0);
  if (withSpend.length === 0) {
    dataLimitations.push('Ads returned zero spend in this date range.');
  }

  const hasConversions = withSpend.some((a) => (a.conversions ?? 0) > 0);
  const hasPurchaseValue = withSpend.some((a) => (a.conversionValue ?? 0) > 0);
  if (!hasPurchaseValue) {
    dataLimitations.push('Purchase conversion value unavailable in this range; ROAS is omitted rather than estimated.');
  }

  const avgCtrValues = withSpend.map((a) => a.ctr).filter((v): v is number => v !== null);
  const avgCtr =
    avgCtrValues.length > 0 ? avgCtrValues.reduce((s, v) => s + v, 0) / avgCtrValues.length : null;

  for (const ad of withSpend) {
    const label = ad.linkedConceptName || ad.adName;
    if (ad.fatigueStatus === 'fatigue_risk') {
      fatigueWarnings.push(`${label}: ${ad.fatigueReason || `High frequency (${ad.frequency?.toFixed(2)})`}.`);
    } else if (ad.fatigueStatus === 'watch_frequency') {
      fatigueWarnings.push(`${label}: Watch frequency (${ad.frequency?.toFixed(2)}).`);
    }

    if (hasConversions && (ad.conversions ?? 0) > 0 && ad.costPerConversion !== null) {
      highPerformingConcepts.push(
        `${label}: ${ad.conversions} conversion(s) at ${currency || ''} ${ad.costPerConversion.toFixed(2)} CPA${ad.roas !== null ? ` · ${ad.roas.toFixed(2)}x ROAS` : ''}.`
      );
    } else if (avgCtr !== null && ad.ctr !== null && ad.ctr >= avgCtr * 1.25 && (ad.impressions ?? 0) >= 500) {
      highPerformingConcepts.push(
        `${label}: Above-account CTR (${ad.ctr.toFixed(2)}% vs ${avgCtr.toFixed(2)}% avg) with ${(ad.linkClicks ?? 0)} link clicks.`
      );
    }

    if ((ad.impressions ?? 0) >= 1000 && ((hasConversions && (ad.conversions ?? 0) === 0 && (ad.spend ?? 0) > 0) || (avgCtr !== null && ad.ctr !== null && ad.ctr < avgCtr * 0.55))) {
      lowPerformingConcepts.push(
        `${label}: High impressions (${ad.impressions}) with low conversion/engagement response (CTR ${ad.ctr?.toFixed(2) ?? '—'}%).`
      );
    }

    if (Array.isArray(ad.placementBreakdown) && ad.placementBreakdown.length > 1) {
      const sortedPlacements = [...ad.placementBreakdown].sort((a, b) => (b.ctr ?? 0) - (a.ctr ?? 0));
      const top = sortedPlacements[0];
      if (top && top.ctr !== null) {
        placementInsights.push(
          `${label}: Strongest engagement on ${top.publisherPlatform} ${top.platformPosition} (${top.ctr.toFixed(2)}% CTR).`
        );
      }
    }
  }

  return {
    highPerformingConcepts: Array.from(new Set(highPerformingConcepts)).slice(0, 8),
    lowPerformingConcepts: Array.from(new Set(lowPerformingConcepts)).slice(0, 8),
    fatigueWarnings: Array.from(new Set(fatigueWarnings)).slice(0, 8),
    placementInsights: Array.from(new Set(placementInsights)).slice(0, 8),
    dataLimitations: Array.from(new Set(dataLimitations)),
  };
}

export async function analyzeContinuousCampaignLearningDb(params: {
  db: SupabaseClient;
  orgId: string;
  creativePerformance?: MetaAdCreativePerformanceItem[];
  currency?: string | null;
  textClient?: OpenAiTextClient;
}): Promise<ContinuousLearningInsights> {
  const { db, orgId, creativePerformance = [], currency = 'NGN', textClient } = params;

  const [blueprintsRes, oppsRes, brandProfileRes] = await Promise.all([
    db
      .from('paddy_campaign_blueprints')
      .select('id, title, status, ai_blueprint, created_at')
      .eq('organization_id', orgId)
      .order('created_at', { ascending: false })
      .limit(12),
    db
      .from('opportunities')
      .select('id, title, qualification_status, stage_name, estimated_value_minor, lead_source, campaign_attribution')
      .eq('organization_id', orgId)
      .limit(200),
    db
      .from('organization_brand_profiles')
      .select('business_name, creative_memory')
      .eq('organization_id', orgId)
      .maybeSingle(),
  ]);

  const blueprints = Array.isArray(blueprintsRes.data) ? blueprintsRes.data : [];
  const opps = Array.isArray(oppsRes.data) ? oppsRes.data : [];
  const qualifiedCount = opps.filter((o: any) => o.qualification_status === 'qualified').length;
  const crmQualifiedRatePercent =
    opps.length > 0 ? Number(((qualifiedCount / opps.length) * 100).toFixed(1)) : null;

  const perfSummary = classifyCreativePerformanceIntelligence(creativePerformance, currency);

  if (textClient) {
    const prompt = JSON.stringify({
      organizationId: orgId,
      pastBlueprintsCount: blueprints.length,
      blueprintTitles: blueprints.map((b: any) => ({ title: b.title, status: b.status })),
      crmOutcomeSummary: {
        totalOpportunities: opps.length,
        qualifiedCount,
        crmQualifiedRatePercent,
      },
      creativePerformanceCount: creativePerformance.length,
      creativePerformanceSummary: perfSummary,
      topAds: creativePerformance.slice(0, 12).map((a) => ({
        adName: a.adName,
        conceptName: a.linkedConceptName,
        archetype: a.linkedArchetype,
        spend: a.spend,
        impressions: a.impressions,
        frequency: a.frequency,
        ctr: a.ctr,
        cpc: a.cpc,
        conversions: a.conversions,
        costPerConversion: a.costPerConversion,
        roas: a.roas,
        fatigueStatus: a.fatigueStatus,
      })),
      existingBrandMemory: brandProfileRes.data?.creative_memory || {},
      rules: [
        'Strictly use ONLY the supplied organization data.',
        'Never invent metrics or claim ROAS when purchase values are absent.',
        'Every proposed next campaign action MUST require human approval.',
        'Output strict JSON matching ContinuousLearningInsights fields: winningConcepts, underperformingPatterns, placementFindings, audienceAndBudgetFindings, proposedNextCampaignActions.',
      ],
    });

    const aiRes = await textClient.generateJson({
      systemInstruction:
        'You are Paddy, DSP SMART continuous campaign learning analyst. Output evidence-backed recommendations strictly requiring human approval.',
      prompt,
    });
    const d = aiRes.data || {};
    return {
      organizationId: orgId,
      analyzedAt: new Date().toISOString(),
      campaignsAnalyzed: blueprints.length,
      adsAnalyzed: creativePerformance.length,
      crmQualifiedRatePercent,
      winningConcepts: Array.isArray(d.winningConcepts) ? d.winningConcepts : [],
      underperformingPatterns: Array.isArray(d.underperformingPatterns) ? d.underperformingPatterns : [],
      placementFindings: Array.isArray(d.placementFindings) ? d.placementFindings.map(String) : perfSummary.placementInsights,
      audienceAndBudgetFindings: Array.isArray(d.audienceAndBudgetFindings) ? d.audienceAndBudgetFindings.map(String) : [],
      proposedNextCampaignActions: (Array.isArray(d.proposedNextCampaignActions) ? d.proposedNextCampaignActions : []).map(
        (act: any) => ({
          title: String(act?.title || 'Review creative concept rotation'),
          rationale: String(act?.rationale || 'Grounded in ad-level delivery and CRM lead quality.'),
          targetSection: String(act?.targetSection || 'creative_concepts'),
          requiresHumanApproval: true as const,
        })
      ),
      modelUsed: aiRes.modelUsed,
    };
  }

  return {
    organizationId: orgId,
    analyzedAt: new Date().toISOString(),
    campaignsAnalyzed: blueprints.length,
    adsAnalyzed: creativePerformance.length,
    crmQualifiedRatePercent,
    winningConcepts: perfSummary.highPerformingConcepts.map((ev) => ({
      title: 'Outperforming Creative Concept',
      evidence: ev,
    })),
    underperformingPatterns: [
      ...perfSummary.lowPerformingConcepts.map((ev) => ({
        title: 'Low Response Creative Pattern',
        evidence: ev,
      })),
      ...perfSummary.fatigueWarnings.map((ev) => ({
        title: 'Creative Fatigue Alert',
        evidence: ev,
      })),
    ],
    placementFindings:
      perfSummary.placementInsights.length > 0
        ? perfSummary.placementInsights
        : ['Collect placement breakdown impressions across Feed, Stories, and Reels before locking manual placement exclusions.'],
    audienceAndBudgetFindings: [
      crmQualifiedRatePercent !== null
        ? `Workspace CRM lead qualification rate is ${crmQualifiedRatePercent}% across ${opps.length} tracked opportunities.`
        : 'Link CRM opportunity qualification outcomes via Meta UTM campaign tags to evaluate lead quality beyond ad clicks.',
      ...perfSummary.dataLimitations,
    ],
    proposedNextCampaignActions: [
      {
        title:
          perfSummary.fatigueWarnings.length > 0
            ? 'Replace fatigued creative concepts with fresh diverse hooks'
            : 'Expand creative diversity portfolio with contrasting customer motivations',
        rationale:
          perfSummary.fatigueWarnings[0] ||
          'Maintaining distinct creative archetypes prevents premature delivery saturation.',
        targetSection: 'creative_concepts',
        requiresHumanApproval: true,
      },
    ],
    modelUsed: 'deterministic-signal-analyzer',
  };
}
