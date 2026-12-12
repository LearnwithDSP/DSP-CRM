import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import test from 'node:test';

import fs from 'node:fs';
import path from 'node:path';
import { createApiApp } from '../server.ts';
import {
  MAX_GRAPH_PAGES,
  extractMetaConversionMetrics,
  metaBudgetToMajor,
  resolveMetaDateRange,
  type MetaReportingOptions,
} from '../server/metaReporting.ts';
import type { MetaReportingResponse, UserProfile } from '../src/types/dspSmart.ts';

const ORG_VISION = '11111111-1111-4111-8111-111111111111';
const ORG_OTHER = '22222222-2222-4222-8222-222222222222';
const USER_ANALYST = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const USER_SALES = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const USER_OTHER_ORG = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

const SECRET_VAULT_TOKEN = 'EAAB_LIVE_VAULT_ACCESS_TOKEN_SECRET_XYZ';
const SECRET_APP_SECRET = 'meta_reporting_app_secret_never_disclose';
const VAULT_SECRET_UUID = '99999999-9999-4999-8999-999999999999';
const VISION_AD_ACCOUNT_ID = '100200300400';
const OTHER_AD_ACCOUNT_ID = '555666777888';

interface ConnectionRecord {
  id: string;
  organization_id: string;
  provider_key: string;
  category: string;
  status: string;
  external_account_id: string | null;
  account_label: string | null;
  last_synced_at: string | null;
  error_detail: string | null;
  vault_secret_id: string | null;
}

function createFakeReportingDb(initialConnections?: ConnectionRecord[]) {
  const connections: ConnectionRecord[] = initialConnections ?? [
    {
      id: '33333333-3333-4333-8333-333333333333',
      organization_id: ORG_VISION,
      provider_key: 'meta_ads',
      category: 'advertising',
      status: 'connected',
      external_account_id: VISION_AD_ACCOUNT_ID,
      account_label: 'Vision Planet Eye Clinic Ad Account',
      last_synced_at: null,
      error_detail: null,
      vault_secret_id: VAULT_SECRET_UUID,
    },
  ];

  const users = new Map<
    string,
    {
      id: string;
      fullName: string;
      email: string;
      orgs: Record<string, string[]>;
    }
  >([
    [
      USER_ANALYST,
      {
        id: USER_ANALYST,
        fullName: 'Vision Analyst',
        email: 'analyst@visionplanet.test',
        orgs: { [ORG_VISION]: ['ads.read', 'reports.read'] },
      },
    ],
    [
      USER_SALES,
      {
        id: USER_SALES,
        fullName: 'Vision Salesperson',
        email: 'sales@visionplanet.test',
        orgs: { [ORG_VISION]: ['crm.read', 'crm.write'] },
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

  const db: any = {
    __state: { connections, users },
    from(table: string) {
      if (table === 'integration_connections') {
        return {
          select() {
            const filters: Record<string, any> = {};
            return {
              eq(col: string, val: any) {
                filters[col] = val;
                return this;
              },
              maybeSingle: async () => {
                const found = connections.find((c) =>
                  Object.entries(filters).every(([k, v]) => (c as any)[k] === v)
                );
                return { data: found ? { ...found } : null, error: null };
              },
            };
          },
          update(patch: any) {
            const filters: Record<string, any> = {};
            const chain: any = {
              eq(col: string, val: any) {
                filters[col] = val;
                return chain;
              },
              then(resolve: any) {
                for (const row of connections) {
                  if (Object.entries(filters).every(([k, v]) => (row as any)[k] === v)) {
                    Object.assign(row, patch);
                  }
                }
                resolve({ error: null });
              },
            };
            return chain;
          },
        };
      }
      throw new Error(`Unexpected table ${table}`);
    },
    rpc: async (fn: string, args: Record<string, any>) => {
      if (fn === 'get_meta_access_token') {
        const conn = connections.find(
          (c) =>
            c.id === args.p_connection_id &&
            c.provider_key === 'meta_ads' &&
            c.status === 'connected'
        );
        if (!conn || !conn.vault_secret_id) {
          return { data: null, error: { message: 'Meta credential unavailable' } };
        }
        return { data: SECRET_VAULT_TOKEN, error: null };
      }
      throw new Error(`Unexpected rpc ${fn}`);
    },
  };

  return db;
}

function setReportingEnv() {
  process.env.SUPABASE_URL = 'https://example-project.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'sb_service_role_valid_test_key_0123456789abcdef';
  process.env.META_APP_SECRET = SECRET_APP_SECRET;
  process.env.META_GRAPH_API_VERSION = 'v21.0';
}

function makeReportingHarness(options: {
  connections?: ConnectionRecord[];
  fetchImpl?: typeof fetch;
  rateLimit?: MetaReportingOptions['rateLimit'];
} = {}) {
  const serviceDb = createFakeReportingDb(options.connections);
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
      avatarInitials: 'VA',
      isPlatformSuperAdmin: false,
    } satisfies UserProfile;
    if (typeof req.headers['x-test-req-org-id'] === 'string') {
      req.organizationId = req.headers['x-test-req-org-id'];
    }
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
      res.status(403).json({ error: 'Permission denied for Meta reporting.' });
      return false;
    }
    return true;
  };

  const app = createApiApp({
    metaOAuth: {
      serviceDb,
      requireAuth,
      assertOrgAccess: assertOrgAccess as any,
    },
    metaReporting: {
      serviceDb,
      requireAuth,
      assertOrgAccess,
      fetchImpl: options.fetchImpl,
      rateLimit: options.rateLimit ?? { windowMs: 60_000, maxRequests: 50 },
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

function assertNoSecretsInOutput(text: string) {
  const expectedProof = crypto
    .createHmac('sha256', SECRET_APP_SECRET)
    .update(SECRET_VAULT_TOKEN)
    .digest('hex');
  assert.ok(!text.includes(SECRET_VAULT_TOKEN), 'Meta access token leaked');
  assert.ok(!text.includes(SECRET_APP_SECRET), 'Meta app secret leaked');
  assert.ok(!text.includes(expectedProof), 'appsecret_proof leaked');
  assert.ok(!text.includes(VAULT_SECRET_UUID), 'Vault secret ID leaked');
  assert.ok(!text.includes('vault_secret_id'), 'vault_secret_id key leaked');
}

test('Successful Meta campaign & insights retrieval computes totals and handles missing metrics cleanly', async () => {
  setReportingEnv();
  const capturedUrls: string[] = [];

  const mockFetch = (async (input: any) => {
    const url = new URL(typeof input === 'string' ? input : input.toString());
    capturedUrls.push(url.toString());

    const expectedProof = crypto
      .createHmac('sha256', SECRET_APP_SECRET)
      .update(SECRET_VAULT_TOKEN)
      .digest('hex');
    assert.equal(url.searchParams.get('access_token'), SECRET_VAULT_TOKEN);
    assert.equal(url.searchParams.get('appsecret_proof'), expectedProof);
    assert.ok(url.pathname.includes(`/act_${VISION_AD_ACCOUNT_ID}`));

    if (url.pathname.endsWith(`/act_${VISION_AD_ACCOUNT_ID}`)) {
      return new Response(
        JSON.stringify({
          id: `act_${VISION_AD_ACCOUNT_ID}`,
          account_id: VISION_AD_ACCOUNT_ID,
          name: 'Vision Planet Eye Clinic Ad Account',
          currency: 'NGN',
          timezone_name: 'Africa/Lagos',
        }),
        { status: 200 }
      );
    }

    if (url.pathname.endsWith('/campaigns')) {
      return new Response(
        JSON.stringify({
          data: [
            {
              id: 'cmp_1',
              name: 'Cataract Screening Leads',
              objective: 'OUTCOME_LEADS',
              effective_status: 'ACTIVE',
              status: 'ACTIVE',
              daily_budget: '2500000',
              start_time: '2026-11-01T00:00:00+0100',
            },
            {
              id: 'cmp_2',
              name: 'LASIK Awareness',
              objective: 'OUTCOME_AWARENESS',
              effective_status: 'PAUSED',
              status: 'PAUSED',
              lifetime_budget: '15000000',
              start_time: '2026-10-01T00:00:00+0100',
              stop_time: '2026-12-31T23:59:59+0100',
            },
            {
              id: 'cmp_3',
              name: 'Unspent Draft Campaign',
              objective: 'OUTCOME_TRAFFIC',
              effective_status: 'PAUSED',
              status: 'PAUSED',
            },
          ],
        }),
        { status: 200 }
      );
    }

    if (url.pathname.endsWith('/insights')) {
      assert.equal(url.searchParams.get('date_preset'), 'last_30d');
      return new Response(
        JSON.stringify({
          data: [
            {
              campaign_id: 'cmp_1',
              campaign_name: 'Cataract Screening Leads',
              spend: '12000.50',
              impressions: '20000',
              reach: '14500',
              clicks: '500',
              inline_link_clicks: '380',
              ctr: '2.50',
              cpc: '24.00',
              cpm: '600.03',
              actions: [
                { action_type: 'lead', value: '42' },
                { action_type: 'offsite_conversion.fb_pixel_lead', value: '42' },
              ],
              action_values: [{ action_type: 'lead', value: '210000' }],
            },
            {
              campaign_id: 'cmp_2',
              campaign_name: 'LASIK Awareness',
              spend: '3000.00',
              impressions: '10000',
              reach: '8200',
              clicks: '100',
              ctr: '1.00',
              cpc: '30.00',
              cpm: '300.00',
            },
          ],
        }),
        { status: 200 }
      );
    }

    return new Response(JSON.stringify({ error: { message: 'Unexpected path' } }), { status: 404 });
  }) as typeof fetch;

  const harness = makeReportingHarness({ fetchImpl: mockFetch });
  const baseUrl = await harness.start();
  try {
    // Also verify browser-supplied adAccountId is completely ignored
    const res = await fetch(
      `${baseUrl}/api/integrations/meta/campaigns?organizationId=${ORG_VISION}&datePreset=last_30d&adAccountId=${OTHER_AD_ACCOUNT_ID}`,
      {
        headers: {
          Authorization: `Bearer test-user-${USER_ANALYST}`,
          'X-Organization-Id': ORG_VISION,
        },
      }
    );
    assert.equal(res.status, 200);
    const bodyText = await res.text();
    assertNoSecretsInOutput(bodyText);
    assert.ok(capturedUrls.every((u) => !u.includes(OTHER_AD_ACCOUNT_ID)));

    const data = JSON.parse(bodyText) as MetaReportingResponse;
    assert.equal(data.organizationId, ORG_VISION);
    assert.equal(data.adAccount.accountId, VISION_AD_ACCOUNT_ID);
    assert.equal(data.adAccount.currency, 'NGN');
    assert.equal(data.campaigns.length, 3);

    const cmp1 = data.campaigns.find((c) => c.id === 'cmp_1')!;
    assert.equal(cmp1.budgetType, 'daily');
    assert.equal(cmp1.budgetAmount, 25000);
    assert.equal(cmp1.spend, 12000.5);
    assert.equal(cmp1.linkClicks, 380);
    assert.equal(cmp1.conversions, 42); // Deduplicated lead family
    assert.equal(cmp1.conversionValue, 210000);

    const cmp2 = data.campaigns.find((c) => c.id === 'cmp_2')!;
    assert.equal(cmp2.budgetType, 'lifetime');
    assert.equal(cmp2.budgetAmount, 150000);
    assert.equal(cmp2.linkClicks, null);
    assert.equal(cmp2.conversions, null);

    const cmp3 = data.campaigns.find((c) => c.id === 'cmp_3')!;
    assert.equal(cmp3.spend, null);
    assert.equal(cmp3.impressions, null);
    assert.equal(cmp3.budgetAmount, null);

    assert.equal(data.summary.totalSpend, 15000.5);
    assert.equal(data.summary.totalImpressions, 30000);
    assert.equal(data.summary.totalReach, 22700);
    assert.equal(data.summary.reachScope, 'aggregated_campaign_reach');
    assert.equal(data.summary.reachLabel, 'Aggregated campaign reach');
    assert.equal(data.isTruncated, false);
    assert.deepEqual(data.pagination, {
      maxPages: MAX_GRAPH_PAGES,
      campaignsPagesFetched: 1,
      insightsPagesFetched: 1,
      campaignsTruncated: false,
      insightsTruncated: false,
    });
    assert.equal(data.summary.totalClicks, 600);
    assert.equal(data.summary.totalLinkClicks, 380);
    assert.equal(data.summary.averageCtr, 2);
    assert.equal(Number(data.summary.averageCpc?.toFixed(2)), 25);
    assert.equal(data.summary.totalConversions, 42);
  } finally {
    await harness.stop();
  }
});

test('Date filtering supports presets and custom ranges and rejects invalid ranges', async () => {
  setReportingEnv();
  const seenInsightParams: URLSearchParams[] = [];

  const mockFetch = (async (input: any) => {
    const url = new URL(typeof input === 'string' ? input : input.toString());
    if (url.pathname.endsWith(`/act_${VISION_AD_ACCOUNT_ID}`)) {
      return new Response(JSON.stringify({ id: `act_${VISION_AD_ACCOUNT_ID}`, currency: 'USD' }));
    }
    if (url.pathname.endsWith('/campaigns')) {
      return new Response(JSON.stringify({ data: [] }));
    }
    if (url.pathname.endsWith('/insights')) {
      seenInsightParams.push(url.searchParams);
      return new Response(JSON.stringify({ data: [] }));
    }
    return new Response(JSON.stringify({ data: [] }));
  }) as typeof fetch;

  const harness = makeReportingHarness({ fetchImpl: mockFetch });
  const baseUrl = await harness.start();
  try {
    for (const preset of ['today', 'yesterday', 'last_7d', 'last_30d', 'this_month'] as const) {
      const res = await fetch(
        `${baseUrl}/api/integrations/meta/campaigns?datePreset=${preset}`,
        {
          headers: {
            Authorization: `Bearer test-user-${USER_ANALYST}`,
            'X-Organization-Id': ORG_VISION,
          },
        }
      );
      assert.equal(res.status, 200);
      const last = seenInsightParams[seenInsightParams.length - 1];
      assert.equal(last.get('date_preset'), preset);
      assert.equal(last.get('time_range'), null);
    }

    const customRes = await fetch(
      `${baseUrl}/api/integrations/meta/campaigns?datePreset=custom&since=2026-11-01&until=2026-11-15`,
      {
        headers: {
          Authorization: `Bearer test-user-${USER_ANALYST}`,
          'X-Organization-Id': ORG_VISION,
        },
      }
    );
    assert.equal(customRes.status, 200);
    const customLast = seenInsightParams[seenInsightParams.length - 1];
    assert.equal(customLast.get('date_preset'), null);
    assert.deepEqual(JSON.parse(customLast.get('time_range') || '{}'), {
      since: '2026-11-01',
      until: '2026-11-15',
    });

    // Reject invalid calendar date & inverted range
    const badCalendar = await fetch(
      `${baseUrl}/api/integrations/meta/campaigns?datePreset=custom&since=2026-02-30&until=2026-03-01`,
      {
        headers: {
          Authorization: `Bearer test-user-${USER_ANALYST}`,
          'X-Organization-Id': ORG_VISION,
        },
      }
    );
    assert.equal(badCalendar.status, 400);

    const inverted = await fetch(
      `${baseUrl}/api/integrations/meta/campaigns?datePreset=custom&since=2026-11-20&until=2026-11-01`,
      {
        headers: {
          Authorization: `Bearer test-user-${USER_ANALYST}`,
          'X-Organization-Id': ORG_VISION,
        },
      }
    );
    assert.equal(inverted.status, 400);
  } finally {
    await harness.stop();
  }
});

test('Pagination follows paging.next across multiple pages and blocks untrusted hosts', async () => {
  setReportingEnv();
  const mockFetch = (async (input: any) => {
    const url = new URL(typeof input === 'string' ? input : input.toString());
    if (url.pathname.endsWith(`/act_${VISION_AD_ACCOUNT_ID}`)) {
      return new Response(JSON.stringify({ id: `act_${VISION_AD_ACCOUNT_ID}`, currency: 'USD' }));
    }
    if (url.pathname.endsWith('/campaigns')) {
      const cursor = url.searchParams.get('after');
      if (!cursor) {
        return new Response(
          JSON.stringify({
            data: [{ id: 'c1', name: 'Page 1 Campaign', effective_status: 'ACTIVE' }],
            paging: {
              next: `https://graph.facebook.com/v21.0/act_${VISION_AD_ACCOUNT_ID}/campaigns?after=page2`,
            },
          })
        );
      }
      return new Response(
        JSON.stringify({
          data: [{ id: 'c2', name: 'Page 2 Campaign', effective_status: 'ACTIVE' }],
        })
      );
    }
    if (url.pathname.endsWith('/insights')) {
      const cursor = url.searchParams.get('after');
      if (!cursor) {
        return new Response(
          JSON.stringify({
            data: [{ campaign_id: 'c1', spend: '10.00', impressions: '1000', reach: '800', clicks: '20' }],
            paging: {
              next: `https://graph.facebook.com/v21.0/act_${VISION_AD_ACCOUNT_ID}/insights?after=page2`,
            },
          })
        );
      }
      return new Response(
        JSON.stringify({
          data: [{ campaign_id: 'c2', spend: '15.00', impressions: '1500', reach: '1200', clicks: '30' }],
        })
      );
    }
    return new Response('{}', { status: 404 });
  }) as typeof fetch;

  const harness = makeReportingHarness({ fetchImpl: mockFetch });
  const baseUrl = await harness.start();
  try {
    const res = await fetch(`${baseUrl}/api/integrations/meta/campaigns`, {
      headers: {
        Authorization: `Bearer test-user-${USER_ANALYST}`,
        'X-Organization-Id': ORG_VISION,
      },
    });
    assert.equal(res.status, 200);
    const data = (await res.json()) as MetaReportingResponse;
    assert.equal(data.campaigns.length, 2);
    assert.equal(data.summary.totalSpend, 25);
    assert.equal(data.summary.totalImpressions, 2500);
    assert.equal(data.summary.totalClicks, 50);
    assert.equal(data.isTruncated, false);
    assert.deepEqual(data.pagination, {
      maxPages: MAX_GRAPH_PAGES,
      campaignsPagesFetched: 2,
      insightsPagesFetched: 2,
      campaignsTruncated: false,
      insightsTruncated: false,
    });
  } finally {
    await harness.stop();
  }

  // Untrusted paging.next host must be rejected
  const ssrfFetch = (async (input: any) => {
    const url = new URL(typeof input === 'string' ? input : input.toString());
    if (url.pathname.endsWith(`/act_${VISION_AD_ACCOUNT_ID}`)) {
      return new Response(JSON.stringify({ id: `act_${VISION_AD_ACCOUNT_ID}`, currency: 'USD' }));
    }
    if (url.pathname.endsWith('/campaigns')) {
      return new Response(
        JSON.stringify({
          data: [],
          paging: { next: 'https://evil.internal/steal-token' },
        })
      );
    }
    return new Response(JSON.stringify({ data: [] }));
  }) as typeof fetch;

  const h2 = makeReportingHarness({ fetchImpl: ssrfFetch });
  const u2 = await h2.start();
  try {
    const res = await fetch(`${u2}/api/integrations/meta/campaigns`, {
      headers: {
        Authorization: `Bearer test-user-${USER_ANALYST}`,
        'X-Organization-Id': ORG_VISION,
      },
    });
    assert.equal(res.status, 502);
  } finally {
    await h2.stop();
  }
});

test('Handles missing Meta connection, missing selected ad account, expired token, permission errors, and rate limiting safely', async () => {
  setReportingEnv();

  // 1. Missing Meta connection
  const hMissing = makeReportingHarness({ connections: [] });
  const uMissing = await hMissing.start();
  try {
    const res = await fetch(`${uMissing}/api/integrations/meta/campaigns`, {
      headers: {
        Authorization: `Bearer test-user-${USER_ANALYST}`,
        'X-Organization-Id': ORG_VISION,
      },
    });
    assert.equal(res.status, 409);
    const body = (await res.json()) as { code: string };
    assert.equal(body.code, 'META_NOT_CONNECTED');
  } finally {
    await hMissing.stop();
  }

  // 2. Missing selected ad account
  const hNoAccount = makeReportingHarness({
    connections: [
      {
        id: '33333333-3333-4333-8333-333333333333',
        organization_id: ORG_VISION,
        provider_key: 'meta_ads',
        category: 'advertising',
        status: 'connected',
        external_account_id: null,
        account_label: 'Meta user (select an ad account)',
        last_synced_at: null,
        error_detail: null,
        vault_secret_id: VAULT_SECRET_UUID,
      },
    ],
  });
  const uNoAccount = await hNoAccount.start();
  try {
    const res = await fetch(`${uNoAccount}/api/integrations/meta/campaigns`, {
      headers: {
        Authorization: `Bearer test-user-${USER_ANALYST}`,
        'X-Organization-Id': ORG_VISION,
      },
    });
    assert.equal(res.status, 409);
    const body = (await res.json()) as { code: string };
    assert.equal(body.code, 'META_AD_ACCOUNT_NOT_SELECTED');
  } finally {
    await hNoAccount.stop();
  }

  // 3. Expired token (code 190) -> marks connection expired, returns safe 401 without raw token/msg
  const expiredFetch = (async () =>
    new Response(
      JSON.stringify({
        error: {
          message: `Error validating access token ${SECRET_VAULT_TOKEN}`,
          type: 'OAuthException',
          code: 190,
          error_subcode: 463,
        },
      }),
      { status: 400 }
    )) as typeof fetch;
  const hExpired = makeReportingHarness({ fetchImpl: expiredFetch });
  const uExpired = await hExpired.start();
  try {
    const res = await fetch(`${uExpired}/api/integrations/meta/campaigns`, {
      headers: {
        Authorization: `Bearer test-user-${USER_ANALYST}`,
        'X-Organization-Id': ORG_VISION,
      },
    });
    assert.equal(res.status, 401);
    const txt = await res.text();
    assertNoSecretsInOutput(txt);
    assert.equal(JSON.parse(txt).code, 'META_TOKEN_EXPIRED');
    assert.equal(hExpired.serviceDb.__state.connections[0].status, 'expired');
  } finally {
    await hExpired.stop();
  }

  // 4. Meta permission error (code 200) -> 403 META_PERMISSION_DENIED
  const permFetch = (async () =>
    new Response(
      JSON.stringify({ error: { message: 'Permissions error', code: 200 } }),
      { status: 403 }
    )) as typeof fetch;
  const hPerm = makeReportingHarness({ fetchImpl: permFetch });
  const uPerm = await hPerm.start();
  try {
    const res = await fetch(`${uPerm}/api/integrations/meta/campaigns`, {
      headers: {
        Authorization: `Bearer test-user-${USER_ANALYST}`,
        'X-Organization-Id': ORG_VISION,
      },
    });
    assert.equal(res.status, 403);
    assert.equal((await res.json() as any).code, 'META_PERMISSION_DENIED');
  } finally {
    await hPerm.stop();
  }

  // 5. Upstream Meta rate limit (code 17) AND server-side route rate limit
  const metaRateFetch = (async () =>
    new Response(
      JSON.stringify({ error: { message: 'User request limit reached', code: 17 } }),
      { status: 400 }
    )) as typeof fetch;
  const hMetaRate = makeReportingHarness({ fetchImpl: metaRateFetch });
  const uMetaRate = await hMetaRate.start();
  try {
    const res = await fetch(`${uMetaRate}/api/integrations/meta/campaigns`, {
      headers: {
        Authorization: `Bearer test-user-${USER_ANALYST}`,
        'X-Organization-Id': ORG_VISION,
      },
    });
    assert.equal(res.status, 429);
    assert.equal((await res.json() as any).code, 'META_RATE_LIMITED');
  } finally {
    await hMetaRate.stop();
  }

  const okFetch = (async (input: any) => {
    const url = new URL(typeof input === 'string' ? input : input.toString());
    if (url.pathname.endsWith(`/act_${VISION_AD_ACCOUNT_ID}`)) {
      return new Response(JSON.stringify({ id: `act_${VISION_AD_ACCOUNT_ID}`, currency: 'USD' }));
    }
    return new Response(JSON.stringify({ data: [] }));
  }) as typeof fetch;
  const hRouteRate = makeReportingHarness({
    fetchImpl: okFetch,
    rateLimit: { windowMs: 60_000, maxRequests: 2 },
  });
  const uRouteRate = await hRouteRate.start();
  try {
    for (let i = 0; i < 2; i += 1) {
      const ok = await fetch(`${uRouteRate}/api/integrations/meta/campaigns`, {
        headers: {
          Authorization: `Bearer test-user-${USER_ANALYST}`,
          'X-Organization-Id': ORG_VISION,
        },
      });
      assert.equal(ok.status, 200);
    }
    const limited = await fetch(`${uRouteRate}/api/integrations/meta/campaigns`, {
      headers: {
        Authorization: `Bearer test-user-${USER_ANALYST}`,
        'X-Organization-Id': ORG_VISION,
      },
    });
    assert.equal(limited.status, 429);
    assert.ok(Number(limited.headers.get('retry-after')) >= 1);
  } finally {
    await hRouteRate.stop();
  }
});

test('Organisation isolation and permission enforcement block unauthorized and cross-tenant access', async () => {
  setReportingEnv();
  const harness = makeReportingHarness();
  const baseUrl = await harness.start();
  try {
    // Unauthenticated
    const unauth = await fetch(`${baseUrl}/api/integrations/meta/campaigns`);
    assert.equal(unauth.status, 401);

    // Cross-tenant attempt (Other Org admin requesting Vision Planet Eye Clinic)
    const crossOrg = await fetch(`${baseUrl}/api/integrations/meta/campaigns`, {
      headers: {
        Authorization: `Bearer test-user-${USER_OTHER_ORG}`,
        'X-Organization-Id': ORG_VISION,
      },
    });
    assert.equal(crossOrg.status, 403);

    // User lacking integrations.read / ads.read / reports.read
    const salesUser = await fetch(`${baseUrl}/api/integrations/meta/campaigns`, {
      headers: {
        Authorization: `Bearer test-user-${USER_SALES}`,
        'X-Organization-Id': ORG_VISION,
      },
    });
    assert.equal(salesUser.status, 403);

    // All workspaces selector disallowed
    const allScope = await fetch(`${baseUrl}/api/integrations/meta/campaigns`, {
      headers: {
        Authorization: `Bearer test-user-${USER_ANALYST}`,
        'X-Organization-Id': 'all',
      },
    });
    assert.equal(allScope.status, 400);

    // Header/query organisation mismatch -> 400
    const mismatchRes = await fetch(
      `${baseUrl}/api/integrations/meta/campaigns?organizationId=${ORG_OTHER}`,
      {
        headers: {
          Authorization: `Bearer test-user-${USER_ANALYST}`,
          'X-Organization-Id': ORG_VISION,
        },
      }
    );
    assert.equal(mismatchRes.status, 400);

    const crossHeaderMismatch = await fetch(
      `${baseUrl}/api/integrations/meta/campaigns?organizationId=${ORG_VISION}`,
      {
        headers: {
          Authorization: `Bearer test-user-${USER_OTHER_ORG}`,
          'X-Organization-Id': ORG_OTHER,
        },
      }
    );
    assert.equal(crossHeaderMismatch.status, 400);

    // Query-only ?organizationId=<uuid> without trusted active workspace context -> 400
    const queryOnly = await fetch(
      `${baseUrl}/api/integrations/meta/campaigns?organizationId=${ORG_VISION}`,
      {
        headers: {
          Authorization: `Bearer test-user-${USER_ANALYST}`,
        },
      }
    );
    assert.equal(queryOnly.status, 400);

    // Missing workspace context altogether -> 400
    const missingCtx = await fetch(`${baseUrl}/api/integrations/meta/campaigns`, {
      headers: {
        Authorization: `Bearer test-user-${USER_ANALYST}`,
      },
    });
    assert.equal(missingCtx.status, 400);

    // req.organizationId vs X-Organization-Id mismatch -> 400
    const ctxHeaderMismatch = await fetch(`${baseUrl}/api/integrations/meta/campaigns`, {
      headers: {
        Authorization: `Bearer test-user-${USER_ANALYST}`,
        'x-test-req-org-id': ORG_VISION,
        'X-Organization-Id': ORG_OTHER,
      },
    });
    assert.equal(ctxHeaderMismatch.status, 400);

    // Invalid workspace headers (org-dsp, malformed UUID, empty) -> 400
    for (const badOrg of ['org-dsp', 'not-a-uuid', '']) {
      const badCtx = await fetch(`${baseUrl}/api/integrations/meta/campaigns`, {
        headers: {
          Authorization: `Bearer test-user-${USER_ANALYST}`,
          'X-Organization-Id': badOrg,
        },
      });
      assert.equal(badCtx.status, 400);
    }

    // Query mismatch against trusted req.organizationId -> 400
    const ctxQueryMismatch = await fetch(
      `${baseUrl}/api/integrations/meta/campaigns?organizationId=${ORG_OTHER}`,
      {
        headers: {
          Authorization: `Bearer test-user-${USER_ANALYST}`,
          'x-test-req-org-id': ORG_VISION,
        },
      }
    );
    assert.equal(ctxQueryMismatch.status, 400);
  } finally {
    await harness.stop();
  }
});

test('Trusted active workspace context (req.organizationId / X-Organization-Id) and matching query succeed', async () => {
  setReportingEnv();
  const okFetch = (async (input: any) => {
    const url = new URL(typeof input === 'string' ? input : input.toString());
    if (url.pathname.endsWith(`/act_${VISION_AD_ACCOUNT_ID}`)) {
      return new Response(JSON.stringify({ id: `act_${VISION_AD_ACCOUNT_ID}`, currency: 'USD' }));
    }
    return new Response(JSON.stringify({ data: [] }));
  }) as typeof fetch;

  const harness = makeReportingHarness({ fetchImpl: okFetch });
  const baseUrl = await harness.start();
  try {
    // 1. Valid trusted X-Organization-Id header only -> 200
    const headerOnly = await fetch(`${baseUrl}/api/integrations/meta/campaigns`, {
      headers: {
        Authorization: `Bearer test-user-${USER_ANALYST}`,
        'X-Organization-Id': ORG_VISION,
      },
    });
    assert.equal(headerOnly.status, 200);

    // 2. Valid trusted req.organizationId context only -> 200
    const ctxOnly = await fetch(`${baseUrl}/api/integrations/meta/campaigns`, {
      headers: {
        Authorization: `Bearer test-user-${USER_ANALYST}`,
        'x-test-req-org-id': ORG_VISION,
      },
    });
    assert.equal(ctxOnly.status, 200);

    // 3. Matching req.organizationId, X-Organization-Id, and query ?organizationId -> 200
    const allMatch = await fetch(
      `${baseUrl}/api/integrations/meta/campaigns?organizationId=${ORG_VISION}`,
      {
        headers: {
          Authorization: `Bearer test-user-${USER_ANALYST}`,
          'x-test-req-org-id': ORG_VISION,
          'X-Organization-Id': ORG_VISION,
        },
      }
    );
    assert.equal(allMatch.status, 200);
  } finally {
    await harness.stop();
  }
});

test('Pagination exceeding 20 pages sets explicit isTruncated state and pagination metadata', async () => {
  setReportingEnv();
  const makePagedFetch = (truncateCampaigns: boolean, truncateInsights: boolean): typeof fetch =>
    (async (input: any) => {
      const url = new URL(typeof input === 'string' ? input : input.toString());
      if (url.pathname.endsWith(`/act_${VISION_AD_ACCOUNT_ID}`)) {
        return new Response(JSON.stringify({ id: `act_${VISION_AD_ACCOUNT_ID}`, currency: 'USD' }));
      }
      if (url.pathname.endsWith('/campaigns')) {
        const pageNum = Number(url.searchParams.get('after') || '1');
        const hasNext = truncateCampaigns ? pageNum <= MAX_GRAPH_PAGES : false;
        return new Response(
          JSON.stringify({
            data: [
              {
                id: `cmp_${pageNum}`,
                name: `Campaign Page ${pageNum}`,
                effective_status: 'ACTIVE',
              },
            ],
            ...(hasNext
              ? {
                  paging: {
                    next: `https://graph.facebook.com/v21.0/act_${VISION_AD_ACCOUNT_ID}/campaigns?after=${pageNum + 1}`,
                  },
                }
              : {}),
          })
        );
      }
      if (url.pathname.endsWith('/insights')) {
        const pageNum = Number(url.searchParams.get('after') || '1');
        const hasNext = truncateInsights ? pageNum <= MAX_GRAPH_PAGES : false;
        return new Response(
          JSON.stringify({
            data: [
              {
                campaign_id: `cmp_${pageNum}`,
                spend: '10.00',
                impressions: '100',
                reach: '80',
                clicks: '5',
              },
            ],
            ...(hasNext
              ? {
                  paging: {
                    next: `https://graph.facebook.com/v21.0/act_${VISION_AD_ACCOUNT_ID}/insights?after=${pageNum + 1}`,
                  },
                }
              : {}),
          })
        );
      }
      return new Response('{}', { status: 404 });
    }) as typeof fetch;

  const hCampaignsTrunc = makeReportingHarness({ fetchImpl: makePagedFetch(true, false) });
  const uCampaignsTrunc = await hCampaignsTrunc.start();
  try {
    const res = await fetch(`${uCampaignsTrunc}/api/integrations/meta/campaigns`, {
      headers: {
        Authorization: `Bearer test-user-${USER_ANALYST}`,
        'X-Organization-Id': ORG_VISION,
      },
    });
    assert.equal(res.status, 200);
    const data = (await res.json()) as MetaReportingResponse;
    assert.equal(data.isTruncated, true);
    assert.equal(data.campaigns.length, MAX_GRAPH_PAGES);
    assert.deepEqual(data.pagination, {
      maxPages: MAX_GRAPH_PAGES,
      campaignsPagesFetched: MAX_GRAPH_PAGES,
      insightsPagesFetched: 1,
      campaignsTruncated: true,
      insightsTruncated: false,
    });
  } finally {
    await hCampaignsTrunc.stop();
  }

  const hInsightsTrunc = makeReportingHarness({ fetchImpl: makePagedFetch(false, true) });
  const uInsightsTrunc = await hInsightsTrunc.start();
  try {
    const res = await fetch(`${uInsightsTrunc}/api/integrations/meta/campaigns`, {
      headers: {
        Authorization: `Bearer test-user-${USER_ANALYST}`,
        'X-Organization-Id': ORG_VISION,
      },
    });
    assert.equal(res.status, 200);
    const data = (await res.json()) as MetaReportingResponse;
    assert.equal(data.isTruncated, true);
    assert.deepEqual(data.pagination, {
      maxPages: MAX_GRAPH_PAGES,
      campaignsPagesFetched: 1,
      insightsPagesFetched: MAX_GRAPH_PAGES,
      campaignsTruncated: false,
      insightsTruncated: true,
    });
  } finally {
    await hInsightsTrunc.stop();
  }
});

test('Reporting permissions enforce active-organisation membership for integrations.read, ads.read, and reports.read', async () => {
  setReportingEnv();
  const okFetch = (async (input: any) => {
    const url = new URL(typeof input === 'string' ? input : input.toString());
    if (url.pathname.endsWith(`/act_${VISION_AD_ACCOUNT_ID}`)) {
      return new Response(JSON.stringify({ id: `act_${VISION_AD_ACCOUNT_ID}`, currency: 'USD' }));
    }
    return new Response(JSON.stringify({ data: [] }));
  }) as typeof fetch;

  const harness = makeReportingHarness({ fetchImpl: okFetch });
  const users = harness.serviceDb.__state.users;
  const userIntRead = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
  const userAdsRead = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
  const userRepRead = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
  const userMultiOrgRestricted = '12121212-1212-4121-8121-121212121212';

  users.set(userIntRead, {
    id: userIntRead,
    fullName: 'Integration Reader',
    email: 'int@vision.test',
    orgs: { [ORG_VISION]: ['integrations.read'] },
  });
  users.set(userAdsRead, {
    id: userAdsRead,
    fullName: 'Ads Reader',
    email: 'ads@vision.test',
    orgs: { [ORG_VISION]: ['ads.read'] },
  });
  users.set(userRepRead, {
    id: userRepRead,
    fullName: 'Reports Reader',
    email: 'rep@vision.test',
    orgs: { [ORG_VISION]: ['reports.read'] },
  });
  users.set(userMultiOrgRestricted, {
    id: userMultiOrgRestricted,
    fullName: 'Admin In Other Only',
    email: 'multi@vision.test',
    orgs: {
      [ORG_OTHER]: ['*'],
      [ORG_VISION]: ['crm.read'],
    },
  });

  const baseUrl = await harness.start();
  try {
    for (const uid of [userIntRead, userAdsRead, userRepRead]) {
      const okRes = await fetch(`${baseUrl}/api/integrations/meta/campaigns`, {
        headers: {
          Authorization: `Bearer test-user-${uid}`,
          'X-Organization-Id': ORG_VISION,
        },
      });
      assert.equal(okRes.status, 200);
    }

    // Admin in ORG_OTHER lacking reporting permissions in active ORG_VISION -> 403
    const deniedVision = await fetch(`${baseUrl}/api/integrations/meta/campaigns`, {
      headers: {
        Authorization: `Bearer test-user-${userMultiOrgRestricted}`,
        'X-Organization-Id': ORG_VISION,
      },
    });
    assert.equal(deniedVision.status, 403);

    // User with integrations.read in ORG_VISION cannot access ORG_OTHER -> 403
    const crossTenant = await fetch(`${baseUrl}/api/integrations/meta/campaigns`, {
      headers: {
        Authorization: `Bearer test-user-${userIntRead}`,
        'X-Organization-Id': ORG_OTHER,
      },
    });
    assert.equal(crossTenant.status, 403);
  } finally {
    await harness.stop();
  }
});

test('Reporting panel renders Aggregated campaign reach label and explicit partial-report warning', () => {
  const panelSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/modules/ads/MetaCampaignReportingPanel.tsx'),
    'utf8'
  );
  assert.ok(panelSource.includes('Aggregated campaign reach'));
  assert.ok(!panelSource.includes('label="Total reach"'));
  assert.ok(panelSource.includes('report.isTruncated'));
  assert.ok(panelSource.includes('Partial report'));
});

test('Pure helper validation for budget conversion, conversion deduplication, and date range parsing', () => {
  assert.equal(metaBudgetToMajor('250000', 'NGN'), 2500);
  assert.equal(metaBudgetToMajor('250000', 'JPY'), 250000);
  assert.equal(metaBudgetToMajor(undefined, 'USD'), null);

  const dedup = extractMetaConversionMetrics(
    [
      { action_type: 'omni_purchase', value: '5' },
      { action_type: 'purchase', value: '5' },
      { action_type: 'offsite_conversion.fb_pixel_purchase', value: '5' },
      { action_type: 'lead', value: '3' },
      { action_type: 'link_click', value: '120' },
    ],
    [{ action_type: 'omni_purchase', value: '500.5' }]
  );
  assert.equal(dedup.conversions, 8);
  assert.equal(dedup.conversionValue, 500.5);

  const invalidPreset = resolveMetaDateRange('lifetime', undefined, undefined);
  assert.ok(invalidPreset.error);
});

test('KPI metric cards enforce clamp typography, grid/flex containment, and full value visibility across small and extreme values', async () => {
  const { getKpiValueSizeClass } = await import('../src/components/ui/DataPrimitives.tsx');

  // Small values (e.g. Today preset)
  assert.equal(getKpiValueSizeClass('$0.00'), 'dsp-kpi-value--sm');
  assert.equal(getKpiValueSizeClass('2.50%'), 'dsp-kpi-value--sm');
  assert.equal(getKpiValueSizeClass('420'), 'dsp-kpi-value--sm');

  // Medium values
  assert.equal(getKpiValueSizeClass('NGN 15,000.50'), 'dsp-kpi-value--md');
  assert.equal(getKpiValueSizeClass('12,345,678'), 'dsp-kpi-value--sm');

  // Large values (e.g. Last 30 days / Custom range)
  assert.equal(getKpiValueSizeClass('NGN 125,450,890.50'), 'dsp-kpi-value--lg');
  assert.equal(getKpiValueSizeClass('NGN 15,000,000.50'), 'dsp-kpi-value--lg');
  assert.equal(getKpiValueSizeClass('NGN 1,125,450,890.50'), 'dsp-kpi-value--xl');

  // Extreme values
  assert.equal(getKpiValueSizeClass('NGN 999,999,999,999.99'), 'dsp-kpi-value--xl');
  assert.equal(getKpiValueSizeClass('NGN 999,999,999,999,999.99'), 'dsp-kpi-value--xxl');

  const cssSource = fs.readFileSync(path.resolve(process.cwd(), 'src/index.css'), 'utf8');
  assert.ok(cssSource.includes('.dsp-kpi-card'));
  assert.ok(cssSource.includes('.dsp-kpi-value'));
  assert.ok(cssSource.includes('clamp('));
  assert.ok(cssSource.includes('min-width: 0'));
  assert.ok(cssSource.includes('max-width: 100%'));
  assert.ok(cssSource.includes('box-sizing: border-box'));
  assert.ok(!cssSource.includes('text-overflow: ellipsis'));

  const dataPrimitivesSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/ui/DataPrimitives.tsx'),
    'utf8'
  );
  assert.ok(dataPrimitivesSource.includes('min-w-0'));
  assert.ok(dataPrimitivesSource.includes('max-w-full'));
  assert.ok(dataPrimitivesSource.includes('box-border'));
  assert.ok(dataPrimitivesSource.includes('h-full flex flex-col justify-between'));

  // Ensure the KPI value element never uses truncate / overflow-hidden / text-ellipsis
  const kpiValueLineMatch = dataPrimitivesSource.match(/className=\{`dsp-kpi-value[\s\S]*?>/);
  assert.ok(kpiValueLineMatch);
  assert.ok(!kpiValueLineMatch[0].includes('truncate'));
  assert.ok(!kpiValueLineMatch[0].includes('overflow-hidden'));
  assert.ok(!kpiValueLineMatch[0].includes('text-ellipsis'));

  const panelSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/modules/ads/MetaCampaignReportingPanel.tsx'),
    'utf8'
  );
  assert.ok(panelSource.includes('grid-cols-1 sm:grid-cols-2 lg:grid-cols-3'));
  assert.ok(!panelSource.includes('xl:grid-cols-6'));
});
