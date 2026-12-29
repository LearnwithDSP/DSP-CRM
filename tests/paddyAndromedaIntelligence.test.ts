import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ASSESSMENT_LABEL,
  determineCreativePortfolioTarget,
  evaluateCreativeDiversity,
} from '../server/paddyAndromedaEngine.ts';
import {
  createStubOpenAiImageGenerator,
  createStubOpenAiTextClient,
  makePaddyTestHarness,
  ORG_OTHER,
  ORG_VISION,
  USER_APPROVER,
  USER_MARKETER,
  USER_OTHER_ORG,
} from './paddyTestHarness.ts';

function createAndromedaMetaFetchMock(options: {
  writeCalls?: Array<{ url: string; method: string; bodyText: string }>;
  includePixel?: boolean;
  includePurchaseRoas?: boolean;
} = {}) {
  const includePixel = options.includePixel ?? true;
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const urlStr = typeof input === 'string' ? input : input.toString();
    const method = (init?.method || 'GET').toUpperCase();

    if (method === 'GET') {
      if (urlStr.includes('/adspixels')) {
        return new Response(
          JSON.stringify({
            data: includePixel
              ? [
                  {
                    id: '9988776655',
                    name: 'Vision Planet Pixel',
                    last_fired_time: '2026-12-10T12:00:00Z',
                    is_unavailable: false,
                  },
                ]
              : [],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (urlStr.includes('/me/accounts')) {
        return new Response(
          JSON.stringify({ data: [{ id: '5544332211', name: 'Vision Planet Page' }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (urlStr.includes('/search?type=adinterest')) {
        return new Response(
          JSON.stringify({ data: [{ id: '6003139266461', name: 'Eye care' }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (urlStr.includes('/ads?')) {
        return new Response(
          JSON.stringify({
            data: [
              {
                id: 'meta_ad_vision_1',
                name: 'Specialist Trust Visual (1:1)',
                adset_id: 'meta_adset_1',
                campaign_id: 'meta_camp_1',
                effective_status: 'ACTIVE',
                creative: { id: 'meta_cr_vision_1', name: 'Creative 1' },
              },
              {
                id: 'meta_ad_vision_2',
                name: 'Fatigued Offer Ad',
                adset_id: 'meta_adset_1',
                campaign_id: 'meta_camp_1',
                effective_status: 'ACTIVE',
                creative: { id: 'meta_cr_vision_2', name: 'Creative 2' },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (urlStr.includes('/insights?') && urlStr.includes('breakdowns=publisher_platform')) {
        return new Response(
          JSON.stringify({
            data: [
              {
                ad_id: 'meta_ad_vision_1',
                publisher_platform: 'instagram',
                platform_position: 'reels',
                spend: '6500',
                impressions: '2100',
                ctr: '3.15',
                actions: [{ action_type: 'lead', value: '8' }],
              },
              {
                ad_id: 'meta_ad_vision_1',
                publisher_platform: 'facebook',
                platform_position: 'feed',
                spend: '5500',
                impressions: '2400',
                ctr: '1.85',
                actions: [{ action_type: 'lead', value: '4' }],
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (urlStr.includes('/insights?') && urlStr.includes('level=ad')) {
        return new Response(
          JSON.stringify({
            data: [
              {
                ad_id: 'meta_ad_vision_1',
                ad_name: 'Specialist Trust Visual (1:1)',
                adset_id: 'meta_adset_1',
                adset_name: 'Victoria Island Advantage+',
                campaign_id: 'meta_camp_1',
                campaign_name: 'Vision Consultation Campaign',
                spend: '12000',
                impressions: '4500',
                reach: '3000',
                frequency: '1.50',
                clicks: '130',
                inline_link_clicks: '112',
                ctr: '2.89',
                cpc: '92.31',
                cpm: '2666.67',
                actions: [
                  { action_type: 'link_click', value: '112' },
                  { action_type: 'lead', value: '12' },
                ],
              },
              {
                ad_id: 'meta_ad_vision_2',
                ad_name: 'Fatigued Offer Ad',
                adset_id: 'meta_adset_1',
                adset_name: 'Victoria Island Advantage+',
                campaign_id: 'meta_camp_1',
                campaign_name: 'Vision Consultation Campaign',
                spend: '18000',
                impressions: '6200',
                reach: '1350',
                frequency: '4.59',
                clicks: '44',
                inline_link_clicks: '38',
                ctr: '0.71',
                cpc: '409.09',
                cpm: '2903.23',
                actions: [{ action_type: 'link_click', value: '38' }],
                ...(options.includePurchaseRoas
                  ? { purchase_roas: [{ action_type: 'omni_purchase', value: '2.45' }] }
                  : {}),
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify({
          id: 'act_100200300400',
          account_id: '100200300400',
          name: 'Vision Planet Ad Account',
          currency: 'NGN',
          timezone_name: 'Africa/Lagos',
          account_status: 1,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    const bodyText =
      init?.body instanceof URLSearchParams
        ? init.body.toString()
        : init?.body instanceof FormData
        ? '[FormData binary adimage]'
        : String(init?.body || '');
    options.writeCalls?.push({ url: urlStr, method, bodyText });

    if (urlStr.endsWith('/campaigns')) {
      return new Response(JSON.stringify({ id: 'meta_camp_cbo_1' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (urlStr.endsWith('/adimages')) {
      return new Response(
        JSON.stringify({ images: { 'creative.png': { hash: 'meta_img_hash_andromeda' } } }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (urlStr.endsWith('/adsets')) {
      return new Response(JSON.stringify({ id: 'meta_adset_adv_1' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (urlStr.endsWith('/adcreatives')) {
      return new Response(JSON.stringify({ id: 'meta_cr_adv_1' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (urlStr.endsWith('/ads')) {
      return new Response(JSON.stringify({ id: 'meta_ad_adv_1' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response(JSON.stringify({ success: true }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;
}

test('Creative Diversity Engine scales portfolio size by budget tier and detects single-concept resize or duplicate hooks', () => {
  const brand: any = {
    verifiedFacts: { testimonials: 'Verified patient review' },
    productsServices: [{ name: 'LASIK' }],
    usps: ['Board-certified specialists'],
  };
  const starter = determineCreativePortfolioTarget({ budgetAmount: 20, currency: 'USD', budgetType: 'daily' }, brand, []);
  const growth = determineCreativePortfolioTarget({ budgetAmount: 55, currency: 'USD', budgetType: 'daily' }, brand, []);
  const scale = determineCreativePortfolioTarget({ budgetAmount: 160, currency: 'USD', budgetType: 'daily' }, brand, []);

  assert.equal(starter.recommendedConceptCount, 3);
  assert.equal(starter.budgetTier, 'starter_learning');
  assert.equal(growth.recommendedConceptCount, 4);
  assert.equal(growth.budgetTier, 'growth_testing');
  assert.equal(scale.recommendedConceptCount, 5);
  assert.equal(scale.budgetTier, 'scale_portfolio');

  // 1 concept resized across 3 ratios must be flagged as lacking creative diversity
  const singleConceptProfile = evaluateCreativeDiversity(
    { budgetAmount: 50, currency: 'USD' },
    brand,
    [],
    {
      creativeConcepts: [
        {
          conceptKey: 'only_one',
          conceptName: 'Resized Single Visual',
          archetype: 'brand_trust',
          hook: 'Trusted specialists near you',
          angle: 'Trust angle',
          intendedAudience: 'All',
          placementRecommendation: 'Feed',
          recommendedAspectRatios: ['1:1', '4:5', '9:16'],
          recommendedReferenceAssetIds: [],
          creativeSpec: { visualConceptDescription: 'Clinic room' } as any,
          generationPrompt: 'Clinic room photo',
        },
      ],
    } as any,
    [
      { aspectRatio: '1:1' } as any,
      { aspectRatio: '4:5' } as any,
      { aspectRatio: '9:16' } as any,
    ]
  );
  assert.equal(singleConceptProfile.diversityStatus, 'needs_expansion');
  assert.ok(singleConceptProfile.nearDuplicateWarnings.some((w) => w.includes('Resizing a single image')));

  // Near-duplicate hooks should trigger similarity warning
  const duplicateHookProfile = evaluateCreativeDiversity(
    { budgetAmount: 20, currency: 'USD' },
    brand,
    [],
    {
      creativeConcepts: [
        {
          conceptKey: 'c1',
          conceptName: 'Concept A',
          archetype: 'problem_solution',
          hook: 'Stop blurry vision headaches after long office laptop hours',
          angle: 'Headaches',
          intendedAudience: 'Adults',
          placementRecommendation: 'Feed',
          recommendedAspectRatios: ['1:1'],
          recommendedReferenceAssetIds: [],
          creativeSpec: { visualConceptDescription: 'Modern clinic reception daylight portrait' } as any,
          generationPrompt: 'Clinic photo',
        },
        {
          conceptKey: 'c2',
          conceptName: 'Concept B',
          archetype: 'educational',
          hook: 'Stop blurry vision headaches after long office laptop hours',
          angle: 'Headaches',
          intendedAudience: 'Adults',
          placementRecommendation: 'Feed',
          recommendedAspectRatios: ['1:1'],
          recommendedReferenceAssetIds: [],
          creativeSpec: { visualConceptDescription: 'Modern clinic reception daylight portrait' } as any,
          generationPrompt: 'Clinic photo',
        },
      ],
    } as any,
    []
  );
  assert.ok(duplicateHookProfile.nearDuplicateWarnings.some((w) => w.includes('overly similar')));
});

test('Andromeda Readiness Report enforces honest signal limitations, tenant CRM isolation, and non-Meta disclaimer', async () => {
  const harness = makePaddyTestHarness({
    textClient: createStubOpenAiTextClient(),
    imageGenerator: createStubOpenAiImageGenerator(),
    fetchImpl: createAndromedaMetaFetchMock({ includePixel: false }),
  });
  const baseUrl = await harness.start();

  try {
    // Seed CRM contacts & opportunities for BOTH ORG_VISION and ORG_OTHER to prove tenant isolation
    harness.serviceDb.__state.tables.contacts.push(
      { id: 'c-v1', organization_id: ORG_VISION, name: 'Patient A' },
      { id: 'c-v2', organization_id: ORG_VISION, name: 'Patient B' },
      { id: 'c-o1', organization_id: ORG_OTHER, name: 'Other Patient' }
    );
    harness.serviceDb.__state.tables.opportunities.push(
      {
        id: 'opp-v1',
        organization_id: ORG_VISION,
        title: 'Glaucoma Screen Lead',
        qualification_status: 'qualified',
        stage_name: 'Closed Won',
        estimated_value_minor: 5000000,
      },
      {
        id: 'opp-o1',
        organization_id: ORG_OTHER,
        title: 'Secret Competitor Deal',
        qualification_status: 'qualified',
        stage_name: 'Closed Won',
        estimated_value_minor: 99999900,
      }
    );

    const planRes = await fetch(`${baseUrl}/api/paddy/campaigns/plan`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer test-user-${USER_MARKETER}`,
        'X-Organization-Id': ORG_VISION,
      },
      body: JSON.stringify({
        brief: {
          objective: 'lead_generation',
          productOrService: 'Comprehensive Vision Exam',
          offerOrHook: 'Same-day retina diagnostics',
          targetLocation: 'Victoria Island, Lagos',
          budgetType: 'daily',
          budgetAmount: 80000, // Growth tier (~$51/day) -> expects 4 distinct concepts
          currency: 'NGN',
          destinationUrl: 'https://visionplanet.clinic/book',
          targetFormats: ['1:1', '9:16'],
        },
      }),
    });
    assert.equal(planRes.status, 201);
    const bp = await planRes.json();

    // Expect growth-tier 4 distinct creative concepts and default Advantage+ Audience
    assert.equal(bp.aiBlueprint.creativeConcepts.length, 4);
    assert.equal(bp.aiBlueprint.audiences.adSets[0].targetingAutomationMode, 'advantage_plus_audience');

    const report = bp.aiBlueprint.andromedaReadiness;
    assert.ok(report);
    assert.equal(report.assessmentLabel, ASSESSMENT_LABEL);
    assert.match(report.disclaimer, /does not access, measure, or control Meta’s proprietary Andromeda/i);
    assert.equal(report.dimensions.length, 10);
    assert.equal(report.creativeDiversity.recommendedConceptCount, 4);

    // Without Pixel connected on website objective -> honest click/landing-page-only limitation notice
    assert.equal(report.conversionSignals.pixelConfigured, false);
    assert.equal(report.conversionSignals.optimizationTier, 'landing_page_views_or_clicks');
    assert.match(report.conversionSignals.honestLimitationNotice, /No Meta Pixel or Dataset is connected/i);
    assert.equal(report.conversionSignals.funnelSignalLadder.length, 7);

    // Tenant CRM summary matches ONLY ORG_VISION (1 opp, 2 contacts, NOT ORG_OTHER's 99,999,900 deal)
    assert.equal(report.conversionSignals.crmSummary.totalContacts, 2);
    assert.equal(report.conversionSignals.crmSummary.totalOpportunities, 1);
    assert.equal(report.conversionSignals.crmSummary.wonRevenueMinor, 5000000);

    // Recompute endpoint refreshes live readiness and preserves approval gating
    const readinessRes = await fetch(`${baseUrl}/api/paddy/campaigns/${bp.id}/readiness`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer test-user-${USER_MARKETER}`,
        'X-Organization-Id': ORG_VISION,
      },
    });
    assert.equal(readinessRes.status, 200);
    const readinessJson = await readinessRes.json();
    assert.equal(readinessJson.readiness.dimensions.length, 10);
    assert.ok(readinessJson.readiness.recommendedActions.every((a: any) => a.requiresHumanApproval === true));
  } finally {
    await harness.stop();
  }
});

test('Meta execution emits Advantage+ Audience, CBO campaign budget, and Advantage+ Creative Standard Enhancements when enabled', async () => {
  const writeCalls: Array<{ url: string; method: string; bodyText: string }> = [];
  const harness = makePaddyTestHarness({
    textClient: createStubOpenAiTextClient(),
    imageGenerator: createStubOpenAiImageGenerator(),
    fetchImpl: createAndromedaMetaFetchMock({ writeCalls, includePixel: true }),
  });
  const baseUrl = await harness.start();

  try {
    const planRes = await fetch(`${baseUrl}/api/paddy/campaigns/plan`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer test-user-${USER_MARKETER}`,
        'X-Organization-Id': ORG_VISION,
      },
      body: JSON.stringify({
        brief: {
          objective: 'lead_generation',
          productOrService: 'LASIK Consultation',
          targetLocation: 'Lagos, Nigeria',
          budgetAmount: 35000,
          targetFormats: ['1:1'],
          specialAdCategory: 'NONE',
        },
      }),
    });
    assert.equal(planRes.status, 201);
    const bp = await planRes.json();

    // Switch budget section to CBO (Advantage+ Campaign Budget) before human approval
    const cboRes = await fetch(`${baseUrl}/api/paddy/campaigns/${bp.id}/sections/budget`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer test-user-${USER_MARKETER}`,
        'X-Organization-Id': ORG_VISION,
      },
      body: JSON.stringify({
        sectionData: {
          ...bp.aiBlueprint.budget,
          budgetLevel: 'CBO',
          dailyBudgetAmount: 35000,
        },
      }),
    });
    assert.equal(cboRes.status, 200);

    const creativeId = bp.creatives[0].id;
    await fetch(`${baseUrl}/api/paddy/creatives/${creativeId}/generate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer test-user-${USER_MARKETER}`,
        'X-Organization-Id': ORG_VISION,
      },
      body: JSON.stringify({}),
    });
    await fetch(`${baseUrl}/api/paddy/creatives/${creativeId}/review`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer test-user-${USER_APPROVER}`,
        'X-Organization-Id': ORG_VISION,
      },
      body: JSON.stringify({ decision: 'approve', selectedForCampaign: true }),
    });
    await fetch(`${baseUrl}/api/paddy/campaigns/${bp.id}/approve`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer test-user-${USER_APPROVER}`,
        'X-Organization-Id': ORG_VISION,
      },
      body: JSON.stringify({}),
    });
    await fetch(`${baseUrl}/api/paddy/campaigns/${bp.id}/authorize-launch`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer test-user-${USER_APPROVER}`,
        'X-Organization-Id': ORG_VISION,
      },
      body: JSON.stringify({ confirmedLaunchIntent: true }),
    });

    const pubRes = await fetch(`${baseUrl}/api/paddy/campaigns/${bp.id}/publish-meta`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer test-user-${USER_APPROVER}`,
        'X-Organization-Id': ORG_VISION,
      },
      body: JSON.stringify({ activateImmediately: false }),
    });
    assert.equal(pubRes.status, 200);

    const campCall = writeCalls.find((c) => c.url.endsWith('/campaigns'))!;
    const adSetCall = writeCalls.find((c) => c.url.endsWith('/adsets'))!;
    const creativeCall = writeCalls.find((c) => c.url.endsWith('/adcreatives'))!;

    // CBO sets daily_budget on Campaign and omits daily_budget from AdSet
    const campParams = new URLSearchParams(campCall.bodyText);
    assert.equal(campParams.get('daily_budget'), '3500000');
    assert.equal(campParams.get('bid_strategy'), 'LOWEST_COST_WITHOUT_CAP');

    const adSetParams = new URLSearchParams(adSetCall.bodyText);
    assert.equal(adSetParams.get('daily_budget'), null);
    const targetingObj = JSON.parse(adSetParams.get('targeting') || '{}');
    assert.deepEqual(targetingObj.targeting_automation, {
      advantage_audience: 1,
      individual_setting: { age: 1 },
    });

    // Advantage+ Creative Standard Enhancements opted-in on /adcreatives
    const creativeParams = new URLSearchParams(creativeCall.bodyText);
    const dof = JSON.parse(creativeParams.get('degrees_of_freedom_spec') || '{}');
    assert.equal(dof.creative_features_spec?.standard_enhancements?.enroll_status, 'OPT_IN');
  } finally {
    await harness.stop();
  }
});

test('Ad-level Creative Performance reporting and Continuous Learning honor tenant isolation, honest ROAS, fatigue detection, and human approval gate', async () => {
  const harness = makePaddyTestHarness({
    textClient: createStubOpenAiTextClient(),
    imageGenerator: createStubOpenAiImageGenerator(),
    fetchImpl: createAndromedaMetaFetchMock({ includePurchaseRoas: false }),
  });
  const baseUrl = await harness.start();

  try {
    // Seed a Paddy blueprint + creative linked to meta_ad_vision_1 in ORG_VISION, and a decoy in ORG_OTHER
    harness.serviceDb.__state.tables.paddy_campaign_blueprints.push(
      {
        id: 'aaaaaaaa-1111-4111-8111-111111111111',
        organization_id: ORG_VISION,
        title: 'Vision Consultation Campaign',
        status: 'live',
        ai_blueprint: {
          creativeConcepts: [{ conceptKey: 'concept_clinic_trust', archetype: 'brand_trust' }],
        },
      },
      {
        id: 'bbbbbbbb-2222-4222-8222-222222222222',
        organization_id: ORG_OTHER,
        title: 'Other Brand Campaign',
        status: 'live',
        ai_blueprint: {
          creativeConcepts: [{ conceptKey: 'other_secret', archetype: 'lifestyle' }],
        },
      }
    );
    harness.serviceDb.__state.tables.paddy_campaign_creatives.push(
      {
        id: 'cccccccc-1111-4111-8111-111111111111',
        organization_id: ORG_VISION,
        campaign_blueprint_id: 'aaaaaaaa-1111-4111-8111-111111111111',
        concept_key: 'concept_clinic_trust',
        concept_name: 'Specialist Trust Visual (1:1)',
        meta_ad_id: 'meta_ad_vision_1',
      },
      {
        id: 'dddddddd-2222-4222-8222-222222222222',
        organization_id: ORG_OTHER,
        campaign_blueprint_id: 'bbbbbbbb-2222-4222-8222-222222222222',
        concept_key: 'other_secret',
        concept_name: 'DO NOT LEAK OTHER ORG CREATIVE',
        meta_ad_id: 'meta_ad_vision_2',
      }
    );
    harness.serviceDb.__state.tables.opportunities.push({
      id: 'opp-v-qual',
      organization_id: ORG_VISION,
      title: 'Qualified OCT Booking',
      qualification_status: 'qualified',
      stage_name: 'Booked',
    });

    // Security checks: missing auth -> 401; missing workspace -> 400; cross-org -> 403
    const noAuth = await fetch(`${baseUrl}/api/integrations/meta/creatives-performance`);
    assert.equal(noAuth.status, 401);

    const noOrg = await fetch(`${baseUrl}/api/integrations/meta/creatives-performance`, {
      headers: { Authorization: `Bearer test-user-${USER_MARKETER}` },
    });
    assert.equal(noOrg.status, 400);

    const crossOrg = await fetch(`${baseUrl}/api/integrations/meta/creatives-performance`, {
      headers: {
        Authorization: `Bearer test-user-${USER_OTHER_ORG}`,
        'X-Organization-Id': ORG_VISION,
      },
    });
    assert.equal(crossOrg.status, 403);

    // Fetch ad-level creative performance for ORG_VISION
    const perfRes = await fetch(`${baseUrl}/api/integrations/meta/creatives-performance?datePreset=last_7d`, {
      headers: {
        Authorization: `Bearer test-user-${USER_MARKETER}`,
        'X-Organization-Id': ORG_VISION,
      },
    });
    assert.equal(perfRes.status, 200);
    const perf = await perfRes.json();

    assert.equal(perf.ads.length, 2);
    const healthyAd = perf.ads.find((a: any) => a.adId === 'meta_ad_vision_1');
    const fatiguedAd = perf.ads.find((a: any) => a.adId === 'meta_ad_vision_2');

    // Ad 1 linked to ORG_VISION Paddy concept, honest roas=null without purchase value, breakdown attached
    assert.equal(healthyAd.linkedConceptName, 'Specialist Trust Visual (1:1)');
    assert.equal(healthyAd.linkedArchetype, 'brand_trust');
    assert.equal(healthyAd.conversions, 12);
    assert.equal(healthyAd.costPerConversion, 1000);
    assert.equal(healthyAd.roas, null);
    assert.equal(healthyAd.fatigueStatus, 'healthy');
    assert.equal(healthyAd.placementBreakdown.length, 2);

    // Ad 2 flagged for fatigue risk and does NOT link ORG_OTHER's secret creative
    assert.equal(fatiguedAd.fatigueStatus, 'fatigue_risk');
    assert.equal(fatiguedAd.linkedConceptName, null);
    assert.equal(fatiguedAd.roas, null);
    assert.ok(perf.paddyIntelligence.fatigueWarnings.some((w: string) => w.includes('Fatigued Offer Ad')));
    assert.ok(perf.paddyIntelligence.dataLimitations.some((d: string) => d.includes('ROAS is omitted')));

    // Continuous Learning analysis strictly tenant-scoped & proposes human-gated actions only
    const analyzeRes = await fetch(`${baseUrl}/api/paddy/intelligence/analyze`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer test-user-${USER_MARKETER}`,
        'X-Organization-Id': ORG_VISION,
      },
      body: JSON.stringify({
        creativePerformance: perf.ads,
        currency: 'NGN',
      }),
    });
    assert.equal(analyzeRes.status, 200);
    const learnings = await analyzeRes.json();
    assert.equal(learnings.organizationId, ORG_VISION);
    assert.equal(learnings.campaignsAnalyzed, 1);
    assert.equal(learnings.crmQualifiedRatePercent, 100);
    assert.ok(learnings.proposedNextCampaignActions.length >= 1);
    assert.ok(learnings.proposedNextCampaignActions.every((a: any) => a.requiresHumanApproval === true));
  } finally {
    await harness.stop();
  }
});
