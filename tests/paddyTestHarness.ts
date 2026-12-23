import crypto from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { createApiApp } from '../server.ts';
import type { UserProfile } from '../src/types/dspSmart.ts';
import type { OpenAiTextClient } from '../server/paddyArchitect.ts';
import type { OpenAiImageGenerator } from '../server/paddyCreativeStudio.ts';

export const ORG_VISION = '11111111-1111-4111-8111-111111111111';
export const ORG_OTHER = '22222222-2222-4222-8222-222222222222';
export const USER_MARKETER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
export const USER_APPROVER = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
export const USER_VIEWER = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
export const USER_OTHER_ORG = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
export const USER_CONTENT_MANAGER = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';

export const VISION_AD_ACCOUNT_ID = '100200300400';
export const SECRET_VAULT_TOKEN = 'EAAB_PADDY_TEST_TOKEN_SECRET';
export const SECRET_APP_SECRET = 'paddy_test_meta_app_secret';

// Minimal valid 1x1 PNG (67 bytes)
export const SAMPLE_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

export function createInMemoryPaddyDb() {
  const tables: Record<string, any[]> = {
    organizations: [
      {
        id: ORG_VISION,
        name: 'Vision Planet Eye Clinic',
        industry: 'Healthcare & Ophthalmology',
        organization_type: 'client',
        commercial_model: 'agency_managed',
        status: 'active',
        currency: 'NGN',
        timezone: 'Africa/Lagos',
        website: 'https://visionplanet.clinic',
      },
      {
        id: ORG_OTHER,
        name: 'Other Skincare Brand',
        industry: 'Beauty & Wellness',
        organization_type: 'client',
        commercial_model: 'self_service',
        status: 'active',
        currency: 'NGN',
        timezone: 'Africa/Lagos',
        website: 'https://otherskin.test',
      },
    ],
    organization_brand_profiles: [],
    brand_creative_assets: [],
    paddy_campaign_blueprints: [],
    paddy_campaign_creatives: [],
    paddy_approval_events: [],
    ad_campaigns: [],
    ai_knowledge_documents: [],
    opportunities: [],
    audit_logs: [],
    organization_subscriptions: [
      {
        id: '44444444-4444-4444-8444-444444444444',
        organization_id: ORG_VISION,
        plan_id: 'plan_growth',
        plan_snapshot: { plan_key: 'growth', name: 'Growth' },
        status: 'active',
        billing_cycle: 'monthly',
        lifecycle_state: 'active',
        expiration_behavior: 'read_only',
        seats_limit: 10,
      },
      {
        id: '55555555-5555-4555-8555-555555555555',
        organization_id: ORG_OTHER,
        plan_id: 'plan_growth',
        plan_snapshot: { plan_key: 'growth', name: 'Growth' },
        status: 'active',
        billing_cycle: 'monthly',
        lifecycle_state: 'active',
        expiration_behavior: 'read_only',
        seats_limit: 10,
      },
    ],
    subscription_plans: [
      {
        id: 'plan_growth',
        plan_key: 'growth',
        name: 'Growth',
        is_active: true,
        limits: {
          aiRequests: 5000,
          aiTokens: 2000000,
          users: 15,
          workflows: 50,
          contacts: 25000,
          adAccounts: 10,
          campaigns: 100,
          storageMb: 5000,
        },
      },
    ],
    organization_usage_counters: [],
    platform_settings: [],
    subscription_events: [],
    invoices: [],
    contacts: [],
    organization_members: [],
    workflows: [],
    marketing_campaigns: [],
    programmatic_campaigns: [],
    integration_connections: [
      {
        id: '33333333-3333-4333-8333-333333333333',
        organization_id: ORG_VISION,
        provider_key: 'meta_ads',
        category: 'advertising',
        status: 'connected',
        external_account_id: VISION_AD_ACCOUNT_ID,
        account_label: 'Vision Planet Ad Account',
        vault_secret_id: '99999999-9999-4999-8999-999999999999',
        error_detail: null,
      },
    ],
  };

  const users = new Map<
    string,
    { id: string; fullName: string; email: string; orgs: Record<string, string[]> }
  >([
    [
      USER_MARKETER,
      {
        id: USER_MARKETER,
        fullName: 'Vision Marketer',
        email: 'marketer@vision.test',
        orgs: { [ORG_VISION]: ['ads.read', 'ads.write', 'ai.use', 'content.read', 'content.write', 'integrations.read'] },
      },
    ],
    [
      USER_APPROVER,
      {
        id: USER_APPROVER,
        fullName: 'Vision Clinical Approver',
        email: 'approver@vision.test',
        orgs: { [ORG_VISION]: ['ads.read', 'ads.write', 'approvals.review', 'org.manage', 'integrations.read', 'ai.use'] },
      },
    ],
    [
      USER_VIEWER,
      {
        id: USER_VIEWER,
        fullName: 'Vision ReadOnly Viewer',
        email: 'viewer@vision.test',
        orgs: { [ORG_VISION]: ['ads.read'] },
      },
    ],
    [
      USER_OTHER_ORG,
      {
        id: USER_OTHER_ORG,
        fullName: 'Other Org Admin',
        email: 'admin@other.test',
        orgs: { [ORG_OTHER]: ['*'] },
      },
    ],
    [
      USER_CONTENT_MANAGER,
      {
        id: USER_CONTENT_MANAGER,
        fullName: 'Vision Content Manager',
        email: 'content@vision.test',
        orgs: { [ORG_VISION]: ['content.read', 'content.write'] },
      },
    ],
  ]);

  function makeQuery(table: string) {
    const rows = (tables[table] ||= []);
    let mode: 'select' | 'insert' | 'upsert' | 'update' | 'delete' = 'select';
    let payload: any = null;
    let onConflictCol = 'id';
    const filters: Array<(r: any) => boolean> = [];
    let orderCol: string | null = null;
    let orderAsc = true;
    let maxRows: number | null = null;

    const execute = async (): Promise<{ data: any; count?: number; error: any }> => {
      if (mode === 'select') {
        let out = rows.filter((r) => filters.every((fn) => fn(r))).map((r) => ({ ...r }));
        const totalCount = out.length;
        if (orderCol) {
          out.sort((a, b) => {
            const av = a[orderCol!] ?? '';
            const bv = b[orderCol!] ?? '';
            return orderAsc ? String(av).localeCompare(String(bv)) : String(bv).localeCompare(String(av));
          });
        }
        if (maxRows !== null) out = out.slice(0, maxRows);
        return { data: out, count: totalCount, error: null };
      }

      if (mode === 'insert') {
        const list = Array.isArray(payload) ? payload : [payload];
        const inserted: any[] = [];
        for (const item of list) {
          const now = new Date().toISOString();
          const row = {
            id: item.id || crypto.randomUUID(),
            created_at: item.created_at || now,
            updated_at: item.updated_at || now,
            ...item,
          };
          rows.push(row);
          inserted.push({ ...row });
        }
        return { data: Array.isArray(payload) ? inserted : inserted[0], error: null };
      }

      if (mode === 'upsert') {
        const list = Array.isArray(payload) ? payload : [payload];
        const result: any[] = [];
        for (const item of list) {
          const keyVal = item[onConflictCol];
          const idx = rows.findIndex((r) => r[onConflictCol] === keyVal);
          const now = new Date().toISOString();
          if (idx >= 0) {
            rows[idx] = { ...rows[idx], ...item, updated_at: now };
            result.push({ ...rows[idx] });
          } else {
            const row = {
              id: item.id || crypto.randomUUID(),
              created_at: now,
              updated_at: now,
              ...item,
            };
            rows.push(row);
            result.push({ ...row });
          }
        }
        return { data: Array.isArray(payload) ? result : result[0], error: null };
      }

      if (mode === 'update') {
        const updated: any[] = [];
        const now = new Date().toISOString();
        for (const r of rows) {
          if (filters.every((fn) => fn(r))) {
            Object.assign(r, payload, { updated_at: now });
            updated.push({ ...r });
          }
        }
        return { data: updated, error: null };
      }

      if (mode === 'delete') {
        for (let i = rows.length - 1; i >= 0; i--) {
          if (filters.every((fn) => fn(rows[i]))) {
            rows.splice(i, 1);
          }
        }
        return { data: [], error: null };
      }

      return { data: [], error: null };
    };

    const builder: any = {
      select(_cols?: string) {
        return builder;
      },
      insert(data: any) {
        mode = 'insert';
        payload = data;
        return builder;
      },
      upsert(data: any, opts?: { onConflict?: string }) {
        mode = 'upsert';
        payload = data;
        if (opts?.onConflict) onConflictCol = opts.onConflict;
        return builder;
      },
      update(data: any) {
        mode = 'update';
        payload = data;
        return builder;
      },
      delete() {
        mode = 'delete';
        return builder;
      },
      eq(col: string, val: any) {
        filters.push((r) => r[col] === val);
        return builder;
      },
      neq(col: string, val: any) {
        filters.push((r) => r[col] !== val);
        return builder;
      },
      not(col: string, operator: string, val: any) {
        if (operator === 'is' && val === null) filters.push((r) => r[col] !== null && r[col] !== undefined);
        else if (operator === 'eq') filters.push((r) => r[col] !== val);
        else throw new Error(`Unsupported mock not() operator: ${operator}`);
        return builder;
      },
      in(col: string, vals: any[]) {
        filters.push((r) => vals.includes(r[col]));
        return builder;
      },
      is(col: string, val: any) {
        filters.push((r) => (r[col] ?? null) === val);
        return builder;
      },
      order(col: string, opts?: { ascending?: boolean }) {
        orderCol = col;
        orderAsc = opts?.ascending !== false;
        return builder;
      },
      limit(n: number) {
        maxRows = n;
        return builder;
      },
      maybeSingle: async () => {
        const res = await execute();
        const item = Array.isArray(res.data) ? res.data[0] || null : res.data || null;
        return { data: item, error: res.error };
      },
      single: async () => {
        const res = await execute();
        const item = Array.isArray(res.data) ? res.data[0] || null : res.data || null;
        if (!item) return { data: null, error: { message: 'Row not found' } };
        return { data: item, error: null };
      },
      then(resolve: any, reject: any) {
        return execute().then(resolve, reject);
      },
    };
    return builder;
  }

  return {
    __state: { tables, users },
    from(table: string) {
      return makeQuery(table);
    },
    rpc: async (fn: string, args: Record<string, any>) => {
      if (fn === 'get_meta_access_token') {
        const conn = tables.integration_connections.find(
          (c) => c.id === args.p_connection_id && c.status === 'connected'
        );
        if (!conn) return { data: null, error: { message: 'Token unavailable' } };
        return { data: SECRET_VAULT_TOKEN, error: null };
      }
      return { data: null, error: null };
    },
  } as any;
}

export function createStubOpenAiTextClient(capturedPrompts?: string[]): OpenAiTextClient {
  return {
    async generateJson({ prompt }) {
      capturedPrompts?.push(prompt);
      const parsedPrompt = JSON.parse(prompt);
      const availableAssetId = parsedPrompt.availableAssets?.[0]?.id;
      const refIds = availableAssetId ? [availableAssetId] : [];
      const ratios = parsedPrompt.campaignBrief?.targetFormats || ['1:1', '9:16'];
      return {
        modelUsed: 'gpt-4o',
        promptTokens: 450,
        completionTokens: 820,
        totalTokens: 1270,
        data: {
          verifiedFactsUsed: [
            `Organization: ${parsedPrompt.organization?.name}`,
            `Offer: ${parsedPrompt.campaignBrief?.productOrService}`,
          ],
          assumptionsNotes: [
            'Targeting interests and initial CTR benchmarks are Paddy recommendations awaiting human review.',
          ],
          aiBlueprint: {
            overview: {
              campaignName: `${parsedPrompt.campaignBrief?.productOrService || 'Campaign'} — Paddy Plan`,
              metaObjective: 'OUTCOME_LEADS',
              buyingType: 'AUCTION',
              specialAdCategories:
                parsedPrompt.campaignBrief?.specialAdCategory &&
                parsedPrompt.campaignBrief.specialAdCategory !== 'NONE'
                  ? [parsedPrompt.campaignBrief.specialAdCategory]
                  : [],
              summary: 'Full-funnel consultation acquisition plan grounded in workspace brand assets.',
              factVsRecommendationNote: 'Verified facts separated from AI proposals.',
            },
            strategy: {
              funnelArchitecture: 'Prospecting Lead Ads + Warm clinic retargeting.',
              positioningAngle: 'Trusted specialist consultation.',
              recommendedFormats: ['Single image 1:1', 'Stories/Reels 9:16'],
              kpiBenchmarks: [{ metric: 'CPL', target: '₦3,200', rationale: 'Healthcare lead benchmark' }],
            },
            conversion: {
              conversionLocation: 'WEBSITE',
              conversionEvent: 'LEAD',
              pixelOrDatasetId: parsedPrompt.metaCapabilities?.availablePixels?.[0]?.id || null,
              pageId: parsedPrompt.metaCapabilities?.availablePages?.[0]?.id || null,
              attributionSetting: '7d_click_1d_view',
              landingPageCheck: 'Destination URL verified.',
            },
            audiences: {
              personas: [
                {
                  name: 'Lagos Working Professionals',
                  summary: 'Adults 25-54 seeking trusted eye care.',
                  painPoints: ['Eye strain', 'Long waiting rooms'],
                  motivations: ['Same-day diagnostics'],
                  objections: ['Hidden consultation fees'],
                  messagingAngle: 'Clear specialist care in Victoria Island.',
                },
              ],
              adSets: [
                {
                  key: 'adset_prospecting',
                  name: 'Lagos Core Prospecting',
                  funnelRole: 'Prospecting',
                  budgetSharePercent: 100,
                  dailyBudgetAmount: parsedPrompt.campaignBrief?.budgetAmount || 25000,
                  optimizationGoal: 'LEAD_GENERATION',
                  billingEvent: 'IMPRESSIONS',
                  bidStrategy: 'LOWEST_COST_WITHOUT_CAP',
                  conversionEvent: 'LEAD',
                  placementsMode: 'advantage_plus',
                  publisherPlatforms: ['facebook', 'instagram'],
                  facebookPositions: ['feed', 'story'],
                  instagramPositions: ['stream', 'reels', 'story'],
                  targeting: {
                    geoLocations: [{ type: 'city', name: parsedPrompt.campaignBrief?.targetLocation || 'Lagos, Nigeria' }],
                    ageMin: 25,
                    ageMax: 54,
                    genders: ['all'],
                    languages: ['English'],
                    interests: [{ name: 'Eye care' }],
                    behaviors: [],
                    demographics: [],
                    customAudiencesNote: 'Exclude recent converters.',
                    lookalikeNote: 'Optional 1% patient list lookalike.',
                    exclusions: ['Existing booked leads (30d)'],
                    broadVsDetailedRationale: 'Balanced interest + geo.',
                    specialAdCategoryComplianceNote: 'Standard commercial category.',
                  },
                },
              ],
            },
            budget: {
              budgetLevel: 'ABO',
              budgetType: parsedPrompt.campaignBrief?.budgetType || 'daily',
              totalBudgetAmount: 350000,
              dailyBudgetAmount: parsedPrompt.campaignBrief?.budgetAmount || 25000,
              currency: parsedPrompt.campaignBrief?.currency || 'NGN',
              durationDays: parsedPrompt.campaignBrief?.durationDays || 14,
              bidStrategy: 'LOWEST_COST_WITHOUT_CAP',
              scheduleNotes: 'Continuous 14-day run.',
            },
            placements: {
              mode: 'advantage_plus',
              rationale: 'Maximizes delivery efficiency across Feed, Stories, and Reels.',
              selectedPlacements: ['Facebook Feed', 'Instagram Feed', 'Instagram Stories & Reels'],
            },
            creativeConcepts: (() => {
              const targetCount = Math.max(
                1,
                Math.min(5, Number(parsedPrompt.creativeDiversityRequirement?.recommendedConceptCount || 3))
              );
              const catalog = [
                {
                  conceptKey: 'concept_clinic_trust',
                  conceptName: 'Specialist Trust Visual',
                  archetype: 'brand_trust',
                  hook: 'Board-certified eye specialists using clinical OCT diagnostics.',
                  customerMotivation: 'Trust & clinical safety before booking an appointment',
                  angle: 'Highlight real brand identity with calm clinical daylight.',
                  intendedAudience: 'Lagos Working Professionals',
                  placementRecommendation: 'Meta Feed & Stories',
                  visualConceptDescription: 'Clean clinical editorial portrait with safe lower headline band.',
                  subjectFocus: 'Optometrist consultation and diagnostic room',
                  environmentBackground: 'Modern bright consultation room',
                  lightingMood: 'Soft natural daylight',
                  generationPrompt: 'Editorial photograph of modern specialist clinic reception, soft daylight, clean negative space at bottom.',
                  primaryText: 'Book your comprehensive specialist checkup in Victoria Island.',
                  headline: 'Book Your Checkup Today',
                  description: 'Fast, thorough consultation.',
                },
                {
                  conceptKey: 'concept_problem_solution',
                  conceptName: 'Digital Eye Strain Relief',
                  archetype: 'problem_solution',
                  hook: 'Persistent headaches after screen hours? Check your retina clarity.',
                  customerMotivation: 'Immediate relief from blurry vision and digital eye fatigue',
                  angle: 'Address daily screen strain and offer same-day specialist screening.',
                  intendedAudience: 'Screen-heavy office professionals',
                  placementRecommendation: 'Instagram Reels & Feed',
                  visualConceptDescription: 'Warm lifestyle desk scene showing focused work transitioning to clear eye comfort.',
                  subjectFocus: 'Professional working comfortably after eye care',
                  environmentBackground: 'Contemporary Lagos office workspace',
                  lightingMood: 'Warm morning sunlight',
                  generationPrompt: 'Authentic lifestyle photograph of working adult comfortably reading laptop screen in airy modern office, upper composition.',
                  primaryText: 'Blurry screens and afternoon headaches are worth checking properly. Same-day screening available.',
                  headline: 'Relieve Digital Eye Strain',
                  description: 'Same-day diagnostic slots.',
                },
                {
                  conceptKey: 'concept_educational',
                  conceptName: 'Early Detection Matters',
                  archetype: 'educational',
                  hook: 'Why 80% of early vision loss has zero warning signs without OCT.',
                  customerMotivation: 'Proactive preventive health and clarity',
                  angle: 'Educate prospects on modern non-invasive retina imaging.',
                  intendedAudience: 'Health-conscious adults 30-55',
                  placementRecommendation: 'Facebook & Instagram Feed',
                  visualConceptDescription: 'Minimalist split diagnostic educational graphic frame showcasing OCT precision.',
                  subjectFocus: 'Diagnostic imaging console close-up',
                  environmentBackground: 'Sleek diagnostic suite',
                  lightingMood: 'Crisp studio medical lighting',
                  generationPrompt: 'Clean minimalist photograph of precision optical imaging equipment in tidy clinic suite, generous top/bottom safe zones.',
                  primaryText: 'Early eye checks catch silent optic nerve changes years before symptoms appear.',
                  headline: 'See What Standard Exams Miss',
                  description: 'Non-invasive 15-minute scan.',
                },
                {
                  conceptKey: 'concept_demonstration',
                  conceptName: '15-Minute Visit Walkthrough',
                  archetype: 'demonstration',
                  hook: 'Walk in, complete your 3-step checkup, leave with clarity.',
                  customerMotivation: 'Predictable speed and zero waiting-room friction',
                  angle: 'Show how effortless and streamlined an appointment actually is.',
                  intendedAudience: 'Busy executives and parents',
                  placementRecommendation: 'Stories & Reels 9:16',
                  visualConceptDescription: 'Step-by-step clean clinic journey frame with crisp welcoming reception lighting.',
                  subjectFocus: 'Welcoming specialist greeting patient',
                  environmentBackground: 'Calm boutique clinic corridor',
                  lightingMood: 'Bright natural architectural daylight',
                  generationPrompt: 'Candid editorial photo of friendly medical coordinator welcoming visitor in minimalist reception lounge.',
                  primaryText: 'No 3-hour queues. Complete your guided vision assessment in one streamlined visit.',
                  headline: '3-Step Express Eye Checkup',
                  description: 'Predictable scheduled appointments.',
                },
                {
                  conceptKey: 'concept_offer_priority',
                  conceptName: 'Priority Consultation Package',
                  archetype: 'offer_led_verified',
                  hook: 'Priority Victoria Island scheduling open this week.',
                  customerMotivation: 'Clear verified value and immediate booking convenience',
                  angle: 'Present verified booking offer clearly without hype.',
                  intendedAudience: 'High-intent local searchers',
                  placementRecommendation: 'All Advantage+ Placements',
                  visualConceptDescription: 'Bold high-contrast architectural storefront visual anchored by brand colors.',
                  subjectFocus: 'Clinic signage & consultation desk',
                  environmentBackground: 'Victoria Island clinic interior',
                  lightingMood: 'Balanced editorial daylight',
                  generationPrompt: 'High-contrast architectural interior photograph of boutique healthcare reception with clear bottom typography margin.',
                  primaryText: 'Reserve your scheduled Victoria Island eye consultation online in under 60 seconds.',
                  headline: 'Reserve Priority Slot Now',
                  description: 'Transparent booking online.',
                },
              ];

              return catalog.slice(0, targetCount).map((item) => ({
                conceptKey: item.conceptKey,
                conceptName: item.conceptName,
                archetype: item.archetype,
                hook: item.hook,
                customerMotivation: item.customerMotivation,
                angle: item.angle,
                intendedAudience: item.intendedAudience,
                placementRecommendation: item.placementRecommendation,
                recommendedAspectRatios: ratios,
                recommendedReferenceAssetIds: refIds,
                creativeSpec: {
                  visualConceptDescription: item.visualConceptDescription,
                  subjectFocus: item.subjectFocus,
                  environmentBackground: item.environmentBackground,
                  lightingMood: item.lightingMood,
                  colorPalette: ['#16834b', '#ffffff'],
                  compositionFraming: 'Center-upper subject with lower safe zone',
                  aspectRatio: ratios[0],
                  dimensions: '1080x1080',
                  referenceAssetsToPreserve: refIds,
                  brandElementsToInclude: ['Primary Logo'],
                  safeZonesForTextOverlay: 'Bottom 22% unobstructed',
                  textOverlayGuidance: 'Short 5-word headline + CTA pill',
                  adCopyAlignment: 'Matches consultation offer',
                  ctaAlignment: 'Book Now',
                  targetAudiencePersona: item.intendedAudience,
                  platformPlacementNotes: 'Supports 1:1, 4:5, and 9:16 adaptation',
                },
                generationPrompt: item.generationPrompt,
              }));
            })(),
            adCopy: {
              variants: [
                {
                  conceptKey: 'concept_clinic_trust',
                  primaryText: 'Book your comprehensive specialist checkup in Victoria Island.',
                  headline: 'Book Your Checkup Today',
                  description: 'Fast, thorough consultation.',
                  ctaType: 'BOOK_NOW',
                  ctaLabel: 'Book Now',
                  destinationUrl: parsedPrompt.campaignBrief?.destinationUrl || 'https://visionplanet.clinic/book',
                },
                {
                  conceptKey: 'concept_problem_solution',
                  primaryText: 'Blurry screens and afternoon headaches are worth checking properly. Same-day screening available.',
                  headline: 'Relieve Digital Eye Strain',
                  description: 'Same-day diagnostic slots.',
                  ctaType: 'BOOK_NOW',
                  ctaLabel: 'Book Now',
                  destinationUrl: parsedPrompt.campaignBrief?.destinationUrl || 'https://visionplanet.clinic/book',
                },
                {
                  conceptKey: 'concept_educational',
                  primaryText: 'Early eye checks catch silent optic nerve changes years before symptoms appear.',
                  headline: 'See What Standard Exams Miss',
                  description: 'Non-invasive 15-minute scan.',
                  ctaType: 'BOOK_NOW',
                  ctaLabel: 'Book Now',
                  destinationUrl: parsedPrompt.campaignBrief?.destinationUrl || 'https://visionplanet.clinic/book',
                },
                {
                  conceptKey: 'concept_demonstration',
                  primaryText: 'No 3-hour queues. Complete your guided vision assessment in one streamlined visit.',
                  headline: '3-Step Express Eye Checkup',
                  description: 'Predictable scheduled appointments.',
                  ctaType: 'BOOK_NOW',
                  ctaLabel: 'Book Now',
                  destinationUrl: parsedPrompt.campaignBrief?.destinationUrl || 'https://visionplanet.clinic/book',
                },
                {
                  conceptKey: 'concept_offer_priority',
                  primaryText: 'Reserve your scheduled Victoria Island eye consultation online in under 60 seconds.',
                  headline: 'Reserve Priority Slot Now',
                  description: 'Transparent booking online.',
                  ctaType: 'BOOK_NOW',
                  ctaLabel: 'Book Now',
                  destinationUrl: parsedPrompt.campaignBrief?.destinationUrl || 'https://visionplanet.clinic/book',
                },
              ],
            },
            tracking: {
              utmSource: 'meta',
              utmMedium: 'paid_social',
              utmCampaign: 'vision_checkup_q1',
              utmContentTemplate: '{{ad.name}}',
              attributionReadiness: 'Pixel verified',
              launchChecklist: ['Confirm Page ID', 'Approve creatives'],
            },
          },
        },
      };
    },
  };
}

export function createStubOpenAiImageGenerator(
  calls?: Array<{ prompt: string; aspectRatio: string; referenceIds: string[] }>
): OpenAiImageGenerator {
  return {
    async generateImage({ prompt, aspectRatio, qualityMode, referenceImages = [] }) {
      calls?.push({
        prompt,
        aspectRatio,
        referenceIds: referenceImages.map((r) => r.id),
      });
      const usePro = qualityMode === 'pro' || referenceImages.length > 0;
      return {
        buffer: Buffer.from(SAMPLE_PNG_BASE64, 'base64'),
        mimeType: 'image/png',
        modelUsed: usePro ? 'gpt-image-2.6-sunburst' : 'gpt-image-2.6-flare',
        referenceAssetsUsed: referenceImages.map((r) => r.id),
      };
    },
  };
}

export function makePaddyTestHarness(options: {
  textClient?: OpenAiTextClient;
  imageGenerator?: OpenAiImageGenerator;
  fetchImpl?: typeof fetch;
} = {}) {
  process.env.META_APP_SECRET = SECRET_APP_SECRET;
  process.env.META_GRAPH_API_VERSION = 'v21.0';
  process.env.SUPABASE_URL = 'https://example-project.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'sb_service_role_valid_test_key_0123456789abcdef';

  const serviceDb = createInMemoryPaddyDb();
  const dbUsers = serviceDb.__state.users;

  const requireAuth = (req: any, res: any, next: any) => {
    const auth = req.headers.authorization || '';
    const userId = auth.startsWith('Bearer test-user-')
      ? auth.slice('Bearer test-user-'.length).trim()
      : '';
    const record = dbUsers.get(userId);
    if (!userId || !record) {
      return res.status(401).json({ error: 'Authentication required.' });
    }
    req.user = {
      id: record.id,
      fullName: record.fullName,
      email: record.email,
      avatarInitials: 'TU',
      isPlatformSuperAdmin: false,
    } satisfies UserProfile;
    next();
  };

  const assertOrgAccess = async (
    req: any,
    res: any,
    orgId: string,
    permission?: string | string[]
  ) => {
    const record = dbUsers.get(req.user?.id);
    const perms: string[] | undefined = record?.orgs?.[orgId];
    if (!perms) {
      res.status(403).json({ error: 'Access denied for this workspace.' });
      return false;
    }
    const required = Array.isArray(permission) ? permission : permission ? [permission] : [];
    if (required.length > 0 && !perms.includes('*') && !required.some((p) => perms.includes(p))) {
      res.status(403).json({ error: `Permission denied: missing ${required.join(' or ')}.` });
      return false;
    }
    return true;
  };

  const app = createApiApp({
    metaReporting: {
      serviceDb,
      requireAuth,
      assertOrgAccess,
      fetchImpl: options.fetchImpl,
    },
    paddy: {
      serviceDb,
      requireAuth,
      assertOrgAccess,
      textClient: options.textClient ?? createStubOpenAiTextClient(),
      imageGenerator: options.imageGenerator ?? createStubOpenAiImageGenerator(),
      fetchImpl: options.fetchImpl,
    },
  });

  const server = http.createServer(app);
  return {
    serviceDb,
    async start() {
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
      const addr = server.address() as AddressInfo;
      return `http://127.0.0.1:${addr.port}`;
    },
    async stop() {
      await new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve()))
      );
    },
  };
}
