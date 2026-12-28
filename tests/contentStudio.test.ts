import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import { createApiApp } from '../server.ts';
import {
  enforceContentUploadRateLimit,
  expandPlannedDates,
  localDateTimeToUtcIso,
  processDueContentPosts,
  resolveConnectedSocialTargets,
  utcIsoToLocalParts,
  validatePublishingMediaForTargets,
} from '../server/contentStudio.ts';
import type { OpenAiTextClient } from '../server/paddyArchitect.ts';
import type { OpenAiImageGenerator } from '../server/paddyCreativeStudio.ts';
import { setR2TestHooks } from '../server/r2Storage.ts';
import { formatContentStudioError } from '../src/modules/content/contentErrorHelper.ts';
import type { SocialChannelTarget, UserProfile } from '../src/types/dspSmart.ts';
import {
  ORG_OTHER,
  ORG_VISION,
  SAMPLE_PNG_BASE64,
  SECRET_VAULT_TOKEN,
  USER_MARKETER,
  USER_OTHER_ORG,
  USER_VIEWER,
} from './paddyTestHarness.ts';

// Minimal valid ftyp MP4 header bytes (>= 16 bytes) so detectMagicMimeType identifies video/mp4
const SAMPLE_MP4_BUFFER = Buffer.from([
  0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32, 0x00, 0x00, 0x00, 0x00,
  0x6d, 0x70, 0x34, 0x32, 0x69, 0x73, 0x6f, 0x6d,
]);
const SAMPLE_MP4_DATA_URL = `data:video/mp4;base64,${SAMPLE_MP4_BUFFER.toString('base64')}`;

// Minimal valid WebM EBML header bytes
const SAMPLE_WEBM_BUFFER = Buffer.from([
  0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01, 0x42, 0xf7, 0x81, 0x01,
  0x42, 0x82, 0x84, 0x77, 0x65, 0x62, 0x6d,
]);
const SAMPLE_WEBM_DATA_URL = `data:video/webm;base64,${SAMPLE_WEBM_BUFFER.toString('base64')}`;

function createContentStudioMockDb() {
  const bucketStorage = new Map<string, Buffer>();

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
        timezone: 'America/New_York',
        website: 'https://otherskin.test',
      },
    ],
    organization_brand_profiles: [
      {
        id: '77777777-7777-4777-8777-777777777777',
        organization_id: ORG_VISION,
        business_name: 'Vision Planet Eye Clinic',
        industry: 'Healthcare & Ophthalmology',
        description: 'Specialist ophthalmology and OCT diagnostics clinic in Victoria Island, Lagos.',
        products_services: [{ name: 'Comprehensive OCT Eye Checkup', offer: 'Same-day consultation' }],
        locations_service_areas: ['Victoria Island, Lagos'],
        usps: ['Board-certified specialists', 'Non-invasive OCT scan'],
        competitive_advantages: ['Zero 3-hour queues'],
        target_customers: 'Lagos professionals aged 25-54',
        brand_positioning: 'Clinical clarity without hospital friction',
        tone_of_voice: 'Warm, clinically authoritative, concise',
        visual_preferences: 'Clean emerald & daylight architectural framing',
        prohibited_styles: ['Fake miracle claims', 'Guaranteed cure language'],
      },
    ],
    ai_knowledge_documents: [
      {
        id: '88888888-8888-4888-8888-888888888888',
        organization_id: ORG_VISION,
        title: 'Clinic Editorial Compliance',
        doc_type: 'policy',
        content: 'Always focus on early detection and specialist screening.',
      },
    ],
    brand_creative_assets: [],
    paddy_campaign_creatives: [],
    content_plans: [],
    content_posts: [],
    content_publish_logs: [],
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
    organization_roles: [
      { id: 'role-vision-content-manager', organization_id: ORG_VISION, role_key: 'client_content_manager', name: 'Content Manager' },
      { id: 'role-other-owner', organization_id: ORG_OTHER, role_key: 'client_owner', name: 'Owner' },
    ],
    organization_members: [
      { id: 'member-vision-marketer', organization_id: ORG_VISION, user_id: USER_MARKETER, role_id: 'role-vision-content-manager', membership_status: 'active' },
      { id: 'member-other-owner', organization_id: ORG_OTHER, user_id: USER_OTHER_ORG, role_id: 'role-other-owner', membership_status: 'active' },
    ],
    integration_connections: [],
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
        orgs: { [ORG_VISION]: ['content.read', 'content.write', 'approvals.review', 'ai.use'] },
      },
    ],
    [
      USER_VIEWER,
      {
        id: USER_VIEWER,
        fullName: 'Vision Viewer',
        email: 'viewer@vision.test',
        orgs: { [ORG_VISION]: ['content.read'] },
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
  ]);

  function parseOrClause(expr: string): (row: any) => boolean {
    const parts = expr.split(',').map((s) => s.trim()).filter(Boolean);
    return (row: any) =>
      parts.some((part) => {
        const [col, op, val] = part.split('.');
        if (op === 'eq') return row[col] === val;
        return false;
      });
  }

  function makeQuery(table: string) {
    const rows = (tables[table] ||= []);
    let mode: 'select' | 'insert' | 'upsert' | 'update' | 'delete' = 'select';
    let payload: any = null;
    let onConflictCol = 'id';
    const filters: Array<(r: any) => boolean> = [];
    const orderClauses: Array<{ col: string; asc: boolean }> = [];
    let maxRows: number | null = null;

    const execute = async (): Promise<{ data: any; count?: number; error: any }> => {
      if (mode === 'select') {
        let out = rows.filter((r) => filters.every((fn) => fn(r))).map((r) => ({ ...r }));
        const totalCount = out.length;
        if (orderClauses.length > 0) {
          out.sort((a, b) => {
            for (const ord of orderClauses) {
              const av = a[ord.col] ?? '';
              const bv = b[ord.col] ?? '';
              const cmp = ord.asc
                ? String(av).localeCompare(String(bv))
                : String(bv).localeCompare(String(av));
              if (cmp !== 0) return cmp;
            }
            return 0;
          });
        }
        if (maxRows !== null) out = out.slice(0, maxRows);
        return { data: out, count: totalCount, error: null };
      }

      if (mode === 'insert') {
        const list = Array.isArray(payload) ? payload : [payload];
        const inserted: any[] = [];
        for (const item of list) {
          if (table === 'content_publish_logs') {
            const dup = rows.find(
              (r) => r.content_post_id === item.content_post_id && r.idempotency_key === item.idempotency_key
            );
            if (dup) {
              return { data: null, error: { message: 'duplicate key value violates unique constraint' } };
            }
          }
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
      lte(col: string, val: any) {
        filters.push((r) => {
          const cv = r[col];
          if (cv === null || cv === undefined) return false;
          return String(cv) <= String(val);
        });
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
      or(expr: string) {
        filters.push(parseOrClause(expr));
        return builder;
      },
      order(col: string, opts?: { ascending?: boolean }) {
        orderClauses.push({ col, asc: opts?.ascending !== false });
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
    __state: { tables, users, bucketStorage },
    from(table: string) {
      return makeQuery(table);
    },
    storage: {
      from(_bucket: string) {
        return {
          upload: async (path: string, buf: Buffer) => {
            bucketStorage.set(path, Buffer.from(buf));
            return { data: { path }, error: null };
          },
          download: async (path: string) => {
            const buf = bucketStorage.get(path);
            if (!buf) return { data: null, error: { message: 'Not found' } };
            return {
              data: new Blob([new Uint8Array(buf)]),
              error: null,
            };
          },
          remove: async (paths: string[]) => {
            for (const p of paths) bucketStorage.delete(p);
            return { data: paths, error: null };
          },
          createSignedUrl: async (path: string) => {
            return {
              data: { signedUrl: `https://signed.supabase.test/storage/v1/object/sign/paddy-brand-assets/${encodeURIComponent(path)}?token=abc` },
              error: null,
            };
          },
        };
      },
    },
    rpc: async (fn: string, args: Record<string, any>) => {
      if (fn === 'get_provider_secret') {
        const conn = tables.integration_connections.find(
          (c) =>
            c.organization_id === args.p_organization_id &&
            c.provider_key === args.p_provider_key &&
            c.status === 'connected'
        );
        if (!conn) return { data: null, error: { message: 'No connected provider token' } };
        return { data: SECRET_VAULT_TOKEN, error: null };
      }
      return { data: null, error: null };
    },
  } as any;
}

function createContentStubTextClient(capturedPrompts: string[]): OpenAiTextClient {
  return {
    async generateJson({ prompt }) {
      capturedPrompts.push(prompt);
      const parsed = JSON.parse(prompt);

      if (parsed.campaignInputs) {
        return {
          modelUsed: 'gpt-4o',
          promptTokens: 320,
          completionTokens: 410,
          totalTokens: 730,
          data: {
            summary: `Editorial plan grounded in ${parsed.brandProfile?.businessName || 'Workspace'} preventive eye care expertise.`,
            brandGroundingUsed: [
              parsed.brandProfile?.businessName,
              'Comprehensive OCT Eye Checkup',
              'Warm, clinically authoritative, concise',
            ],
            clarifyingQuestions: [
              { id: 'q1', question: 'Are there priority doctors or equipment dates to spotlight?', placeholder: 'Dr. Adeyemi Tuesday slots' },
            ],
            contentPillars: [
              {
                name: 'Preventive OCT Clarity',
                angle: 'Educate professionals on 15-minute non-invasive eye screenings.',
                sampleTopics: ['Why screen fatigue warrants OCT imaging', 'Same-day consultation walkthrough'],
              },
            ],
            recommendedPostingCadence: '3 high-trust posts weekly (Mon, Wed, Fri morning WAT).',
          },
        };
      }

      const dates: string[] = parsed.campaignBrief?.targetDates || [];
      return {
        modelUsed: 'gpt-4o',
        promptTokens: 500,
        completionTokens: 900,
        totalTokens: 1400,
        data: {
          planTitle: parsed.campaignBrief?.title || 'Preventive Eye Care Plan',
          posts: dates.map((d, idx) => ({
            targetDate: d,
            platform: idx % 2 === 0 ? 'instagram' : 'facebook',
            format: idx % 2 === 0 ? 'carousel' : 'static',
            title: `Preventive Screening Spotlight Day ${idx + 1}`,
            topic: 'Digital Eye Strain & OCT Checkups',
            objective: parsed.campaignBrief?.objective || 'Qualified clinic consultations',
            caption: `Book your comprehensive OCT eye checkup in Victoria Island — no 3-hour queues.`,
            hashtags: ['#VisionPlanet', '#EyeHealthLagos'],
            creativeDirection: 'Clean emerald & daylight architectural framing (optional attachment).',
            ctaText: 'Book Consultation',
            suggestedTime: '09:30',
          })),
        },
      };
    },
  };
}

function createContentStubImageGenerator(): OpenAiImageGenerator {
  return {
    async generateImage() {
      return {
        buffer: Buffer.from(SAMPLE_PNG_BASE64, 'base64'),
        mimeType: 'image/png',
        modelUsed: 'gpt-image-2.6-flare',
        referenceAssetsUsed: [],
      };
    },
  };
}

function makeContentTestHarness(options: {
  fetchImpl?: typeof fetch;
  capturedPrompts?: string[];
} = {}) {
  process.env.SUPABASE_URL = 'https://example-project.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'sb_service_role_valid_test_key_0123456789abcdef';
  process.env.CONTENT_SCHEDULER_CRON_SECRET = 'cron-secret-test-123';

  const serviceDb = createContentStudioMockDb();
  const dbUsers = serviceDb.__state.users;
  const capturedPrompts = options.capturedPrompts ?? [];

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
    contentStudio: {
      serviceDb,
      requireAuth,
      assertOrgAccess,
      textClient: createContentStubTextClient(capturedPrompts),
      imageGenerator: createContentStubImageGenerator(),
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
      await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    },
  };
}

test('Content Studio destination selection only accepts live channels and shared supported formats', () => {
  const facebook: SocialChannelTarget = {
    id: 'fb:page-1',
    platform: 'facebook',
    label: 'Facebook Page · DSP SMART',
    pageId: 'page-1',
    canPublishDirectly: true,
    supportedFormats: ['static', 'carousel', 'video', 'article'],
  };
  const instagram: SocialChannelTarget = {
    id: 'ig:instagram-1',
    platform: 'instagram',
    label: 'Instagram Business · @dsp-smart',
    pageId: 'page-1',
    instagramBusinessAccountId: 'instagram-1',
    canPublishDirectly: true,
    supportedFormats: ['static', 'carousel', 'video', 'short'],
  };
  const tiktok: SocialChannelTarget = {
    id: 'tt:org-1',
    platform: 'tiktok',
    label: 'TikTok · dsp-smart',
    pageId: '',
    canPublishDirectly: true,
    canUploadDraft: true,
    supportedFormats: ['video', 'short'],
  };

  const metaSelection = resolveConnectedSocialTargets(
    [
      { id: facebook.id, platform: facebook.platform, label: facebook.label },
      { id: instagram.id, platform: instagram.platform, label: instagram.label },
    ],
    [facebook, instagram, tiktok],
    'carousel'
  );
  assert.equal(metaSelection.error, undefined);
  assert.deepEqual(metaSelection.targets.map((target) => target.id), [facebook.id, instagram.id]);

  const mixedSelection = resolveConnectedSocialTargets(
    [
      { id: facebook.id, platform: facebook.platform, label: facebook.label },
      { id: tiktok.id, platform: tiktok.platform, label: tiktok.label },
    ],
    [facebook, instagram, tiktok],
    'carousel'
  );
  assert.match(mixedSelection.error || '', /does not support the carousel format/);

  const unsupportedAccount = resolveConnectedSocialTargets(
    [{ id: 'li:page-1', platform: 'linkedin', label: 'LinkedIn Page' }],
    [facebook, instagram, tiktok],
    'static'
  );
  assert.match(unsupportedAccount.error || '', /no longer connected/);
});

test('Content Studio blocks unsupported media combinations before connected-channel approval or scheduling', () => {
  const tiktok: SocialChannelTarget = {
    id: 'tt:org-1',
    platform: 'tiktok',
    label: 'TikTok · dsp-smart',
    pageId: '',
    canPublishDirectly: true,
    canUploadDraft: true,
    supportedFormats: ['video', 'short'],
  };
  const instagram: SocialChannelTarget = {
    id: 'ig:instagram-1',
    platform: 'instagram',
    label: 'Instagram Business · @dsp-smart',
    pageId: 'page-1',
    instagramBusinessAccountId: 'instagram-1',
    canPublishDirectly: true,
    supportedFormats: ['static', 'carousel', 'video', 'short'],
  };

  assert.equal(
    validatePublishingMediaForTargets({ channels: [tiktok], format: 'video', mimeType: 'video/mp4' }),
    null
  );
  assert.match(
    validatePublishingMediaForTargets({ channels: [tiktok], format: 'video', mimeType: 'image/jpeg' }) || '',
    /video creative/
  );
  assert.match(
    validatePublishingMediaForTargets({ channels: [instagram], format: 'static', mimeType: null }) || '',
    /needs an image creative/
  );
  assert.match(
    validatePublishingMediaForTargets({ channels: [instagram], format: 'carousel', mimeType: 'image/jpeg', mediaAssetIds: ['one'] }) || '',
    /2–10 image slides/
  );
});

test('Timezone conversion & weekday slot expansion are deterministic across IANA timezones', () => {
  // Africa/Lagos is UTC+1 year-round -> 09:30 local == 08:30:00.000Z
  const lagosUtc = localDateTimeToUtcIso('2026-12-21', '09:30', 'Africa/Lagos');
  assert.equal(lagosUtc, '2026-12-21T08:30:00.000Z');
  assert.deepEqual(utcIsoToLocalParts(lagosUtc, 'Africa/Lagos'), {
    date: '2026-12-21',
    time: '09:30',
  });

  // 2026-12-21 is Mon, 23 is Wed, 25 is Fri, 28 is Mon
  const dates = expandPlannedDates('2026-12-21', '2026-12-28', ['Mon', 'Wed', 'Fri']);
  assert.deepEqual(dates, ['2026-12-21', '2026-12-23', '2026-12-25', '2026-12-28']);
});

test('Content Studio end-to-end: brainstorm, unscheduled multi-day plan, optional creative upload/Range streaming/cleanup, approve, move date in-place, schedule, and tenant isolation', async () => {
  const capturedPrompts: string[] = [];
  const mockMetaFetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input.toString();
    if (url.includes('/me/accounts')) {
      return new Response(JSON.stringify({
        data: [{
          id: '5544332211',
          name: 'Vision Planet Page',
          access_token: 'PAGE_ACCESS_TOKEN_1',
          instagram_business_account: { id: '17841400001', username: 'visionplanet.clinic' },
        }],
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return new Response(JSON.stringify({ error: { message: 'Unexpected Meta URL' } }), { status: 400 });
  }) as typeof fetch;
  const harness = makeContentTestHarness({ capturedPrompts, fetchImpl: mockMetaFetch });
  const baseUrl = await harness.start();
  harness.serviceDb.__state.tables.integration_connections.push({
    id: '33333333-3333-4333-8333-333333333330',
    organization_id: ORG_VISION,
    provider_key: 'meta_social',
    category: 'social',
    status: 'connected',
    external_account_id: '5544332211',
    account_label: 'Vision Planet Social',
  });

  const headers = {
    'Content-Type': 'application/json',
    Authorization: `Bearer test-user-${USER_MARKETER}`,
    'X-Organization-Id': ORG_VISION,
  };

  try {
    // 1. Brainstorm is grounded in workspace Brand Profile & Knowledge Docs
    const brainstormRes = await fetch(`${baseUrl}/api/content/brainstorm`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        campaignTheme: 'December Digital Eye Strain Checkup',
        objective: 'Book qualified clinic consultations',
        platforms: ['instagram', 'facebook'],
        formats: ['carousel', 'static'],
      }),
    });
    assert.equal(brainstormRes.status, 200);
    const brainstormJson = await brainstormRes.json();
    assert.match(brainstormJson.summary, /Vision Planet Eye Clinic/);
    assert.ok(Array.isArray(brainstormJson.clarifyingQuestions) && brainstormJson.clarifyingQuestions.length > 0);
    assert.match(capturedPrompts[0], /Zero 3-hour queues/);

    // 2. Generate Multi-Day Content Plan -> NEVER auto-schedules, creative stays optional ('none')
    const genRes = await fetch(`${baseUrl}/api/content/plans/generate`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        title: 'Holiday Eye Health Week',
        campaignTheme: 'Digital Eye Strain & OCT Checkups',
        objective: 'Consultations',
        platforms: ['instagram', 'facebook'],
        formats: ['carousel', 'static'],
        startDate: '2026-12-21',
        endDate: '2026-12-25',
        daysOfWeek: ['Mon', 'Wed', 'Fri'],
        timezone: 'Africa/Lagos',
      }),
    });
    assert.equal(genRes.status, 201);
    const genJson = await genRes.json();
    assert.equal(genJson.posts.length, 3);
    for (const p of genJson.posts) {
      assert.equal(p.status, 'awaiting_approval');
      assert.equal(p.scheduledFor, null);
      assert.equal(p.creativeSource, 'none');
      assert.equal(p.mediaAssetId, null);
    }

    const [post1, post2, post3] = genJson.posts;

    // Use a connected Facebook Page and text format so the no-creative scheduling
    // case remains valid under the connected-destination publishing rules.
    const preparePost1 = await fetch(`${baseUrl}/api/content/posts/${post1.id}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({
        platform: 'facebook',
        format: 'article',
        targetAccounts: [{
          id: 'fb:5544332211',
          platform: 'facebook',
          label: 'Facebook Page · Vision Planet Page',
        }],
      }),
    });
    assert.equal(preparePost1.status, 200);

    // 3. Individual scheduling rejects unapproved post (422)
    const unapprovedSched = await fetch(`${baseUrl}/api/content/posts/${post1.id}/schedule`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({
        scheduledDate: '2026-12-21',
        scheduledTime: '09:30',
        timezone: 'Africa/Lagos',
      }),
    });
    assert.equal(unapprovedSched.status, 422);

    // 4. Approve post1 WITH NO creative (verifies creatives are strictly optional) and schedule it
    const approve1Res = await fetch(`${baseUrl}/api/content/posts/${post1.id}/approve`, {
      method: 'POST',
      headers,
    });
    assert.equal(approve1Res.status, 200);
    assert.equal((await approve1Res.json()).status, 'approved');

    const sched1Res = await fetch(`${baseUrl}/api/content/posts/${post1.id}/schedule`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({
        scheduledDate: '2026-12-21',
        scheduledTime: '09:30',
        timezone: 'Africa/Lagos',
        targetAccounts: [{
          id: 'fb:5544332211',
          platform: 'facebook',
          label: 'Facebook Page · Vision Planet Page',
        }],
      }),
    });
    assert.equal(sched1Res.status, 200);
    const sched1Json = await sched1Res.json();
    assert.equal(sched1Json.post.status, 'scheduled');
    assert.equal(sched1Json.post.scheduledFor, '2026-12-21T08:30:00.000Z');
    assert.equal(sched1Json.post.creativeSource, 'none');

    // 5. Move date in place via PATCH without creating duplicate rows
    const moveRes = await fetch(`${baseUrl}/api/content/posts/${post1.id}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({
        targetDate: '2026-12-22',
        caption: 'Updated Tuesday clinical slot caption.',
      }),
    });
    assert.equal(moveRes.status, 200);
    const moved = (await moveRes.json()).post;
    assert.equal(moved.id, post1.id);
    assert.equal(moved.targetDate, '2026-12-22');
    assert.equal(moved.scheduledFor, '2026-12-22T08:30:00.000Z');
    assert.equal(harness.serviceDb.__state.tables.content_posts.length, 3);

    // 6. Optional Creative Option A: Upload MP4 video, stream via HTTP 206 Range, replace with PNG & check orphan cleanup
    const invalidSigRes = await fetch(`${baseUrl}/api/content/media/upload`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        postId: post2.id,
        fileName: 'fake.png',
        mimeType: 'image/png',
        dataBase64: Buffer.from('not-actually-an-image-script').toString('base64'),
      }),
    });
    assert.equal(invalidSigRes.status, 400);

    const mp4UploadRes = await fetch(`${baseUrl}/api/content/media/upload`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        postId: post2.id,
        fileName: 'clinic-reel.mp4',
        mimeType: 'video/mp4',
        dataBase64: SAMPLE_MP4_DATA_URL,
        saveToLibrary: false,
      }),
    });
    assert.equal(mp4UploadRes.status, 201);
    const mp4Json = await mp4UploadRes.json();
    assert.equal(mp4Json.asset.mimeType, 'video/mp4');
    assert.equal(mp4Json.post.creativeSource, 'uploaded');
    assert.equal(mp4Json.post.mediaKind, 'video');
    const mp4AssetId = mp4Json.asset.id;

    // Range streaming check (HTTP 206 Partial Content)
    const rangeRes = await fetch(`${baseUrl}/api/content/media/${mp4AssetId}/file`, {
      headers: {
        Authorization: `Bearer test-user-${USER_MARKETER}`,
        'X-Organization-Id': ORG_VISION,
        Range: 'bytes=0-11',
      },
    });
    assert.equal(rangeRes.status, 206);
    assert.equal(rangeRes.headers.get('content-range'), `bytes 0-11/${SAMPLE_MP4_BUFFER.length}`);
    const rangeBytes = Buffer.from(await rangeRes.arrayBuffer());
    assert.equal(rangeBytes.length, 12);

    // Replace exclusive post upload with PNG -> old exclusive MP4 asset should be cleaned up automatically
    const pngReplaceRes = await fetch(`${baseUrl}/api/content/media/upload`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        postId: post2.id,
        fileName: 'banner.png',
        mimeType: 'image/png',
        dataBase64: `data:image/png;base64,${SAMPLE_PNG_BASE64}`,
        saveToLibrary: true,
      }),
    });
    assert.equal(pngReplaceRes.status, 201);
    const pngJson = await pngReplaceRes.json();
    assert.equal(pngJson.asset.mimeType, 'image/webp');
    assert.ok(
      !harness.serviceDb.__state.tables.brand_creative_assets.some((a: any) => a.id === mp4AssetId),
      'Exclusive replaced upload should be cleaned up when no longer referenced'
    );

    // Verify WebM upload works as well
    const webmRes = await fetch(`${baseUrl}/api/content/media/upload`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        fileName: 'walkthrough.webm',
        mimeType: 'video/webm',
        dataBase64: SAMPLE_WEBM_DATA_URL,
        saveToLibrary: true,
      }),
    });
    assert.equal(webmRes.status, 201);

    // 7. Optional Creative Option C: Paddy AI creative generation on post3
    const aiGenRes = await fetch(`${baseUrl}/api/content/posts/${post3.id}/generate-creative`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ qualityMode: 'standard', aspectRatio: '1:1' }),
    });
    assert.equal(aiGenRes.status, 200);
    const aiGenJson = await aiGenRes.json();
    assert.equal(aiGenJson.post.creativeSource, 'ai_generated');
    assert.equal(aiGenJson.modelUsed, 'gpt-image-2.6-flare');

    // 8. Batch approve post2 & post3, then cancel/unschedule post1
    const batchRes = await fetch(`${baseUrl}/api/content/posts/batch-approve`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ postIds: [post2.id, post3.id] }),
    });
    assert.equal(batchRes.status, 200);
    assert.equal((await batchRes.json()).approvedCount, 2);

    const unschedRes = await fetch(`${baseUrl}/api/content/posts/${post1.id}/cancel-schedule`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ mode: 'unschedule' }),
    });
    assert.equal(unschedRes.status, 200);
    const unschedJson = await unschedRes.json();
    assert.equal(unschedJson.status, 'approved');
    assert.equal(unschedJson.scheduledFor, null);

    // 9. Tenant isolation & RBAC checks
    const crossTenantPostRes = await fetch(`${baseUrl}/api/content/posts/${post2.id}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer test-user-${USER_OTHER_ORG}`,
        'X-Organization-Id': ORG_OTHER,
      },
      body: JSON.stringify({ title: 'Cross-tenant hijack attempt' }),
    });
    assert.equal(crossTenantPostRes.status, 404);

    const crossTenantMediaRes = await fetch(`${baseUrl}/api/content/media/${pngJson.asset.id}/file`, {
      headers: {
        Authorization: `Bearer test-user-${USER_OTHER_ORG}`,
        'X-Organization-Id': ORG_OTHER,
      },
    });
    assert.equal(crossTenantMediaRes.status, 404);

    const viewerBlockedRes = await fetch(`${baseUrl}/api/content/posts`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer test-user-${USER_VIEWER}`,
        'X-Organization-Id': ORG_VISION,
      },
      body: JSON.stringify({ title: 'Viewer Cannot Create', platform: 'instagram' }),
    });
    assert.equal(viewerBlockedRes.status, 403);
  } finally {
    await harness.stop();
  }
});

test('Due-post scheduler executes honestly: marks disconnected channels as manual_required, publishes connected Facebook posts once with idempotency, and guards published posts from edits', async () => {
  const graphPublishCalls: Array<{ url: string; method: string }> = [];

  const mockMetaFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const urlStr = typeof input === 'string' ? input : input.toString();
    const method = (init?.method || 'GET').toUpperCase();

    if (urlStr.includes('/me/accounts')) {
      return new Response(
        JSON.stringify({
          data: [
            {
              id: '5544332211',
              name: 'Vision Planet Page',
              access_token: 'PAGE_ACCESS_TOKEN_1',
              instagram_business_account: {
                id: '17841400001',
                username: 'visionplanet.clinic',
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (urlStr.includes('/5544332211/feed') || urlStr.includes('/5544332211/photos')) {
      graphPublishCalls.push({ url: urlStr, method });
      return new Response(
        JSON.stringify({ id: '5544332211_987654321' }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    return new Response(JSON.stringify({ error: { message: 'Unexpected URL' } }), { status: 400 });
  }) as typeof fetch;

  const harness = makeContentTestHarness({ fetchImpl: mockMetaFetch });
  const baseUrl = await harness.start();

  const headers = {
    'Content-Type': 'application/json',
    Authorization: `Bearer test-user-${USER_MARKETER}`,
    'X-Organization-Id': ORG_VISION,
  };

  try {
    // 1. Create a LinkedIn post (unsupported auto-publish) and schedule it in the past
    const liCreate = await fetch(`${baseUrl}/api/content/posts`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        platform: 'linkedin',
        format: 'article',
        title: 'Clinic Executive Eye Health Brief',
        caption: 'Why annual retina exams protect executive productivity.',
      }),
    });
    const liPost = await liCreate.json();
    await fetch(`${baseUrl}/api/content/posts/${liPost.id}/approve`, { method: 'POST', headers });

    // This is a legacy manual-only LinkedIn item already in the calendar.
    // New posts cannot choose LinkedIn in the connected-account composer.
    const legacyLinkedInRow = harness.serviceDb.__state.tables.content_posts.find(
      (row: any) => row.id === liPost.id
    );
    assert.ok(legacyLinkedInRow);
    Object.assign(legacyLinkedInRow, {
      status: 'scheduled',
      scheduled_for: '2026-12-01T08:00:00.000Z',
      target_date: '2026-12-01',
      suggested_time: '08:00',
      timezone: 'UTC',
      target_account_id: null,
      target_account_label: null,
      target_accounts: [],
    });

    // Process due posts while LinkedIn is scheduled -> must NEVER falsely mark as 'published'
    const firstWorkerRes = await processDueContentPosts({
      db: harness.serviceDb,
      orgId: ORG_VISION,
      nowIso: '2026-12-15T12:00:00.000Z',
      fetchImpl: mockMetaFetch,
    });
    assert.equal(firstWorkerRes.checked, 1);
    assert.equal(firstWorkerRes.published, 0);
    assert.equal(firstWorkerRes.manualRequired, 1);
    assert.equal(firstWorkerRes.outcomes[0].status, 'manual_required');

    // User manually confirms LinkedIn publication
    const confirmManualRes = await fetch(`${baseUrl}/api/content/posts/${liPost.id}/mark-manual-published`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ externalPostId: 'https://linkedin.com/feed/update/urn:li:share:123' }),
    });
    assert.equal(confirmManualRes.status, 200);
    assert.equal((await confirmManualRes.json()).status, 'published');

    // Editing a published post must be rejected (409)
    const editPublishedRes = await fetch(`${baseUrl}/api/content/posts/${liPost.id}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ title: 'Should not modify published post' }),
    });
    assert.equal(editPublishedRes.status, 409);

    // 2. Connect Meta Social and create + approve + schedule a Facebook Page post with uploaded image
    harness.serviceDb.__state.tables.integration_connections.push({
      id: '33333333-3333-4333-8333-333333333334',
      organization_id: ORG_VISION,
      provider_key: 'meta_social',
      category: 'social',
      status: 'connected',
      external_account_id: '5544332211',
      account_label: 'Vision Planet Social',
    });

    const fbCreate = await fetch(`${baseUrl}/api/content/posts`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        platform: 'facebook',
        format: 'static',
        title: 'Vision Planet Saturday Hours',
        caption: 'Saturday clinic appointments open 9am–3pm.',
      }),
    });
    const fbPost = await fbCreate.json();

    await fetch(`${baseUrl}/api/content/media/upload`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        postId: fbPost.id,
        fileName: 'hours.png',
        mimeType: 'image/png',
        dataBase64: `data:image/png;base64,${SAMPLE_PNG_BASE64}`,
      }),
    });
    await fetch(`${baseUrl}/api/content/posts/${fbPost.id}/approve`, { method: 'POST', headers });
    await fetch(`${baseUrl}/api/content/posts/${fbPost.id}/schedule`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({
        scheduledDate: '2026-12-10',
        scheduledTime: '09:00',
        timezone: 'Africa/Lagos',
        targetAccounts: [{
          id: 'fb:5544332211',
          platform: 'facebook',
          label: 'Facebook Page · Vision Planet Page',
        }],
        targetAccountId: 'fb:5544332211',
        targetAccountLabel: 'Facebook Page · Vision Planet Page',
      }),
    });

    // Trigger via cron endpoint with valid secret
    const cronUnauthorized = await fetch(`${baseUrl}/api/internal/content/scheduler/run`, {
      method: 'POST',
      headers: { 'x-content-cron-secret': 'wrong-secret' },
    });
    assert.equal(cronUnauthorized.status, 401);

    const cronAuthorized = await fetch(`${baseUrl}/api/internal/content/scheduler/run`, {
      method: 'POST',
      headers: { 'x-content-cron-secret': 'cron-secret-test-123' },
    });
    assert.equal(cronAuthorized.status, 200);
    const cronJson = await cronAuthorized.json();
    assert.equal(cronJson.published, 1);
    assert.equal(graphPublishCalls.length, 1);
    assert.match(graphPublishCalls[0].url, /5544332211\/photos/);

    // Verify re-running worker is idempotent and does NOT double-publish
    const secondRun = await fetch(`${baseUrl}/api/internal/content/scheduler/run`, {
      method: 'POST',
      headers: { 'x-content-cron-secret': 'cron-secret-test-123' },
    });
    assert.equal(secondRun.status, 200);
    const secondJson = await secondRun.json();
    assert.equal(secondJson.published, 0);
    assert.equal(graphPublishCalls.length, 1);

    const logRows = harness.serviceDb.__state.tables.content_publish_logs;
    assert.equal(logRows.filter((l: any) => l.content_post_id === fbPost.id).length, 1);
    assert.equal(logRows.find((l: any) => l.content_post_id === fbPost.id)?.external_post_id, '5544332211_987654321');
  } finally {
    await harness.stop();
  }
});

test('generate-creative falls back to private Supabase Storage when R2 returns AccessDenied', async () => {
  const harness = makeContentTestHarness();
  const baseUrl = await harness.start();
  try {
    const headers = {
      'Content-Type': 'application/json',
      Authorization: `Bearer test-user-${USER_MARKETER}`,
      'X-Organization-Id': ORG_VISION,
    };

    const createRes = await fetch(`${baseUrl}/api/content/posts`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        platform: 'instagram',
        format: 'static',
        title: 'Eye Screening Week',
        caption: 'Original draft caption must stay intact.',
        targetDate: '2026-12-20',
      }),
    });
    assert.equal(createRes.status, 201);
    const createdPost = await createRes.json();

    const assetsBefore = harness.serviceDb.__state.tables.brand_creative_assets.length;
    const usageBefore = harness.serviceDb.__state.tables.organization_usage_counters[0]?.ai_requests_used || 0;

    setR2TestHooks({
      onPutObject: () => {
        const err: any = new Error('Access Denied');
        err.name = 'AccessDenied';
        err.Code = 'AccessDenied';
        err.$metadata = { httpStatusCode: 403, requestId: 'r2-test-req-403' };
        throw err;
      },
    });

    const genRes = await fetch(`${baseUrl}/api/content/posts/${createdPost.id}/generate-creative`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ prompt: 'Modern clinic consultation visual', aspectRatio: '1:1' }),
    });
    assert.equal(genRes.status, 200, 'An R2 AccessDenied should recover through private Supabase Storage.');
    const generated = await genRes.json();
    assert.ok(generated.asset?.id);
    assert.equal(generated.post.creativeSource, 'ai_generated');
    assert.equal(generated.modelUsed, 'gpt-image-2.6-flare');

    const savedAsset = harness.serviceDb.__state.tables.brand_creative_assets.find(
      (row: any) => row.id === generated.asset.id
    );
    assert.ok(savedAsset);
    assert.equal(savedAsset.storage_bucket, 'paddy-brand-assets');
    assert.equal(harness.serviceDb.__state.bucketStorage.has(savedAsset.storage_path), true);
    assert.equal(harness.serviceDb.__state.tables.brand_creative_assets.length, assetsBefore + 1);

    const mediaFile = await fetch(`${baseUrl}/api/content/media/${generated.asset.id}/file`, { headers });
    assert.equal(mediaFile.status, 200);
    assert.match(mediaFile.headers.get('content-type') || '', /image\/webp/);
    assert.ok((await mediaFile.arrayBuffer()).byteLength > 0);

    const postAfter = harness.serviceDb.__state.tables.content_posts.find((p: any) => p.id === createdPost.id);
    assert.equal(postAfter.caption, 'Original draft caption must stay intact.');
    assert.equal(postAfter.media_asset_id, generated.asset.id);
    assert.equal(postAfter.creative_source, 'ai_generated');

    const usageAfter = harness.serviceDb.__state.tables.organization_usage_counters[0]?.ai_requests_used || 0;
    assert.ok(usageAfter >= usageBefore);

    // Cross-org / viewer auth remains strictly enforced
    const viewerRes = await fetch(`${baseUrl}/api/content/posts/${createdPost.id}/generate-creative`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer test-user-${USER_VIEWER}`,
        'X-Organization-Id': ORG_VISION,
      },
      body: JSON.stringify({ prompt: 'Should be forbidden' }),
    });
    assert.equal(viewerRes.status, 403);

    const otherOrgRes = await fetch(`${baseUrl}/api/content/posts/${createdPost.id}/generate-creative`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer test-user-${USER_OTHER_ORG}`,
        'X-Organization-Id': ORG_OTHER,
      },
      body: JSON.stringify({ prompt: 'Cross tenant denied' }),
    });
    assert.equal(otherOrgRes.status, 404);
  } finally {
    setR2TestHooks(null);
    await harness.stop();
  }
});

test('Paddy AI text generation (context, brainstorm, plan) succeeds independently when R2 is unavailable or failing', async () => {
  const harness = makeContentTestHarness();
  const baseUrl = await harness.start();
  try {
    setR2TestHooks({
      isConfiguredOverride: false,
      onPutObject: () => {
        const err: any = new Error('Access Denied');
        err.Code = 'AccessDenied';
        err.$metadata = { httpStatusCode: 403 };
        throw err;
      },
    });

    const headers = {
      'Content-Type': 'application/json',
      Authorization: `Bearer test-user-${USER_MARKETER}`,
      'X-Organization-Id': ORG_VISION,
    };

    const ctxRes = await fetch(`${baseUrl}/api/content/context`, { headers });
    assert.equal(ctxRes.status, 200);

    const brainstormRes = await fetch(`${baseUrl}/api/content/brainstorm`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ campaignTheme: 'Healthy Vision Awareness' }),
    });
    assert.equal(brainstormRes.status, 200);
    const brainstorm = await brainstormRes.json();
    assert.ok(brainstorm.summary);

    const planRes = await fetch(`${baseUrl}/api/content/plans/generate`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        title: 'No-R2 Plan Test',
        campaignTheme: 'Healthy Vision Awareness',
        startDate: '2026-12-07',
        endDate: '2026-12-11',
        daysOfWeek: ['Mon', 'Wed'],
        platforms: ['instagram'],
        formats: ['static'],
      }),
    });
    assert.equal(planRes.status, 201);
    const planJson = await planRes.json();
    assert.ok(planJson.posts.length >= 1);
  } finally {
    setR2TestHooks(null);
    await harness.stop();
  }
});

test('storeBrandAssetDb rolls back R2 object when DB asset record insert fails', async () => {
  const harness = makeContentTestHarness();
  const baseUrl = await harness.start();
  const deletedKeys: string[] = [];
  const uploadedKeys: string[] = [];
  try {
    setR2TestHooks({
      onPutObject: (key) => { uploadedKeys.push(key); },
      onDeleteObject: (key) => { deletedKeys.push(key); },
    });

    const origFrom = harness.serviceDb.from.bind(harness.serviceDb);
    harness.serviceDb.from = (table: string) => {
      const qb = origFrom(table);
      if (table === 'brand_creative_assets') {
        qb.insert = () => ({
          select: () => ({
            single: async () => ({ data: null, error: { code: '23505', message: 'Simulated DB insert failure' } }),
          }),
        });
      }
      return qb;
    };

    const res = await fetch(`${baseUrl}/api/content/media/upload`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer test-user-${USER_MARKETER}`,
        'X-Organization-Id': ORG_VISION,
      },
      body: JSON.stringify({
        fileName: 'rollback.png',
        mimeType: 'image/png',
        dataBase64: `data:image/png;base64,${SAMPLE_PNG_BASE64}`,
      }),
    });
    assert.equal(res.status, 500);
    assert.equal(uploadedKeys.length, 1);
    assert.deepEqual(deletedKeys, uploadedKeys, 'Uploaded R2 object must be deleted when DB insert fails');
  } finally {
    setR2TestHooks(null);
    await harness.stop();
  }
});

test('formatContentStudioError categorizes storage, permission, quota, and AI provider errors cleanly', () => {
  const storageErr = formatContentStudioError(
    {
      status: 502,
      message: 'Media storage (Cloudflare R2) denied the upload request.',
      payload: {
        errorCategory: 'storage',
        stage: 'r2_upload_and_asset_record',
        code: 'R2_ACCESS_DENIED',
        diagnosticId: 'diag-1',
        retryable: true,
      },
    },
    'image'
  );
  assert.equal(storageErr.category, 'storage');
  assert.equal(storageErr.title, 'Media storage error');
  assert.equal(storageErr.retryable, true);
  assert.equal(storageErr.diagnosticId, 'diag-1');
  assert.match(storageErr.message, /workspace media library/i);
  assert.doesNotMatch(storageErr.message, /Cloudflare|Backblaze|\bR2\b|\bB2\b/i);

  const permErr = formatContentStudioError({ status: 403, message: 'Missing content.write role.' }, 'image');
  assert.equal(permErr.category, 'permission');
  assert.equal(permErr.retryable, false);

  const quotaErr = formatContentStudioError({ status: 402, upgradeRequired: true, message: 'Monthly AI limit reached.' }, 'image');
  assert.equal(quotaErr.category, 'quota');
  assert.equal(quotaErr.retryable, false);

  const aiErr = formatContentStudioError(
    { status: 502, message: 'Content cannot be generated.', payload: { errorCategory: 'ai_provider', stage: 'openai_image_generation' } },
    'image'
  );
  assert.equal(aiErr.category, 'ai_provider');
  assert.notEqual(aiErr.message, 'Content cannot be generated.');
  assert.equal(aiErr.retryable, true);
});


test('content upload limiter uses a shared atomic bucket for the authenticated user and workspace', async () => {
  const previous = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  const calls: Array<{ name: string; args: any }> = [];
  const headers: Record<string, string> = {};
  let responseStatus = 200;
  let responseBody: any = null;
  const res: any = {
    setHeader: (name: string, value: string) => { headers[name] = value; },
    status: (status: number) => { responseStatus = status; return res; },
    json: (body: any) => { responseBody = body; return res; },
  };
  try {
    const serviceDb: any = {
      rpc: async (name: string, args: any) => {
        calls.push({ name, args });
        return { data: [{ allowed: true, retry_after_seconds: 0, remaining_requests: 4 }], error: null };
      },
    };
    const allowed = await enforceContentUploadRateLimit(
      serviceDb,
      { user: { id: USER_MARKETER } },
      res,
      ORG_VISION,
      'init',
      600,
      5,
      'limited'
    );
    assert.equal(allowed, true);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].name, 'consume_rate_limit_bucket');
    assert.equal(calls[0].args.p_bucket_key, `content-upload:init:${USER_MARKETER}:${ORG_VISION}`);
    assert.equal(calls[0].args.p_window_seconds, 600);
    assert.equal(calls[0].args.p_max_requests, 5);
    assert.equal(responseStatus, 200);
    assert.equal(responseBody, null);
  } finally {
    if (previous === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = previous;
  }
});

test('content upload limiter rejects excessive requests with Retry-After', async () => {
  const previous = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  const headers: Record<string, string> = {};
  let responseStatus = 200;
  let responseBody: any = null;
  const res: any = {
    setHeader: (name: string, value: string) => { headers[name] = value; },
    status: (status: number) => { responseStatus = status; return res; },
    json: (body: any) => { responseBody = body; return res; },
  };
  try {
    const serviceDb: any = {
      rpc: async () => ({ data: [{ allowed: false, retry_after_seconds: 37, remaining_requests: 0 }], error: null }),
    };
    const allowed = await enforceContentUploadRateLimit(
      serviceDb, { user: { id: USER_MARKETER } }, res, ORG_VISION,
      'direct', 600, 10, 'Too many uploads.'
    );
    assert.equal(allowed, false);
    assert.equal(responseStatus, 429);
    assert.equal(headers['Retry-After'], '37');
    assert.equal(responseBody.error, 'Too many uploads.');
  } finally {
    if (previous === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = previous;
  }
});

test('content upload limiter fails closed when shared storage is unavailable', async () => {
  const previous = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  let responseStatus = 200;
  let responseBody: any = null;
  const res: any = {
    setHeader: () => {},
    status: (status: number) => { responseStatus = status; return res; },
    json: (body: any) => { responseBody = body; return res; },
  };
  try {
    const allowed = await enforceContentUploadRateLimit(
      null, { user: { id: USER_MARKETER } }, res, ORG_VISION,
      'finalize', 600, 10, 'Too many uploads.'
    );
    assert.equal(allowed, false);
    assert.equal(responseStatus, 503);
    assert.match(responseBody.error, /protection/i);
  } finally {
    if (previous === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = previous;
  }
});
