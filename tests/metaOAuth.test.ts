import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import test from 'node:test';

process.env.NODE_ENV = 'test';

import { createApiApp, createVaultServiceRoleClient } from '../server.ts';
import type { MetaOAuthOptions } from '../server/metaOAuth.ts';
import {
  parseMetaOAuthCallbackSearch,
  stripMetaOAuthQueryParams,
} from '../src/modules/integrations/metaOAuthFeedback.ts';
import type { UserProfile } from '../src/types/dspSmart.ts';

const ORG_A = '11111111-1111-4111-8111-111111111111';
const ORG_B = '22222222-2222-4222-8222-222222222222';
const USER_ADMIN = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const USER_VIEWER = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const USER_OUTSIDER = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

const TEST_SHORT_TOKEN = 'EAAB_SHORT_LIVE_SECRET_TOKEN_123456';
const TEST_LONG_TOKEN = 'EAAB_LONG_LIVED_VAULT_SECRET_987654';
const TEST_APP_SECRET = 'meta_super_secret_app_secret_do_not_leak';
const TEST_AUTH_CODE = 'AQB_REAL_META_OAUTH_CODE_XYZ_99999';

interface OAuthStateRow {
  id: string;
  state_hash: string;
  user_id: string;
  organization_id: string;
  created_at: string;
  expires_at: string;
  consumed_at: string | null;
}

interface IntegrationConnectionRow {
  id: string;
  organization_id: string;
  provider_key: string;
  category: string;
  account_label: string | null;
  status: string;
  granted_scopes: string[] | null;
  token_expires_at: string | null;
  last_synced_at: string | null;
  error_detail: string | null;
  created_at: string;
  vault_secret_id: string | null;
  external_account_id: string | null;
}

function createFakeServiceDb() {
  const oauthStates: OAuthStateRow[] = [];
  const connections: IntegrationConnectionRow[] = [];
  const vaultSecrets = new Map<string, string>();
  const platformTeamMembers = new Map<string, { platform_role: string; is_active: boolean }>();
  const auditLogs: any[] = [];
  const users = new Map<
    string,
    {
      id: string;
      email: string;
      full_name: string;
      avatar_initials: string;
      status: string;
      is_platform_super_admin: boolean;
      platform_role: string;
      orgs: Record<string, string[]>;
    }
  >([
    [
      USER_ADMIN,
      {
        id: USER_ADMIN,
        email: 'admin@orga.test',
        full_name: 'Org A Admin',
        avatar_initials: 'OA',
        status: 'active',
        is_platform_super_admin: false,
        platform_role: 'customer',
        orgs: { [ORG_A]: ['integrations.read', 'integrations.write'] },
      },
    ],
    [
      USER_VIEWER,
      {
        id: USER_VIEWER,
        email: 'viewer@orga.test',
        full_name: 'Org A Viewer',
        avatar_initials: 'OV',
        status: 'active',
        is_platform_super_admin: false,
        platform_role: 'customer',
        orgs: { [ORG_A]: ['integrations.read'] },
      },
    ],
    [
      USER_OUTSIDER,
      {
        id: USER_OUTSIDER,
        email: 'outsider@orgb.test',
        full_name: 'Org B Admin',
        avatar_initials: 'OB',
        status: 'active',
        is_platform_super_admin: false,
        platform_role: 'customer',
        orgs: { [ORG_B]: ['integrations.read', 'integrations.write'] },
      },
    ],
  ]);

  let failVaultStore = false;

  const db: any = {
    __state: {
      oauthStates,
      connections,
      vaultSecrets,
      platformTeamMembers,
      auditLogs,
      users,
      setFailVaultStore: (val: boolean) => {
        failVaultStore = val;
      },
    },
    auth: {
      admin: {
        getUserById: async (id: string) => {
          const u = users.get(id);
          if (!u) return { data: { user: null }, error: { message: 'User not found' } };
          return { data: { user: { id: u.id, email: u.email } }, error: null };
        },
      },
    },
    from(table: string) {
      if (table === 'meta_oauth_states') {
        return {
          insert: async (payload: any) => {
            if (!/^[a-f0-9]{64}$/.test(payload.state_hash)) {
              return { error: { code: '23514', message: 'meta_oauth_state_hash_format' } };
            }
            const createdAt = new Date().toISOString();
            if (Date.parse(payload.expires_at) <= Date.parse(createdAt)) {
              return { error: { code: '23514', message: 'meta_oauth_state_expiry' } };
            }
            if (oauthStates.some((r) => r.state_hash === payload.state_hash)) {
              return { error: { code: '23505', message: 'duplicate state_hash' } };
            }
            oauthStates.push({
              id: crypto.randomUUID(),
              state_hash: payload.state_hash,
              user_id: payload.user_id,
              organization_id: payload.organization_id,
              created_at: createdAt,
              expires_at: payload.expires_at,
              consumed_at: null,
            });
            return { error: null };
          },
        };
      }

      if (table === 'user_profiles') {
        let eqId = '';
        return {
          select() {
            return this;
          },
          eq(col: string, val: string) {
            if (col === 'id') eqId = val;
            return this;
          },
          maybeSingle: async () => {
            const u = users.get(eqId) || null;
            return { data: u, error: null };
          },
        };
      }

      if (table === 'platform_team_members') {
        let eqUserId = '';
        return {
          select() {
            return this;
          },
          eq(col: string, val: string) {
            if (col === 'user_id') eqUserId = val;
            return this;
          },
          maybeSingle: async () => {
            const m = platformTeamMembers.get(eqUserId) || null;
            return { data: m, error: null };
          },
        };
      }

      if (table === 'integration_connections') {
        return {
          upsert(payload: any, opts?: { onConflict?: string }) {
            let existing = connections.find(
              (c) =>
                c.organization_id === payload.organization_id &&
                c.provider_key === payload.provider_key
            );
            if (!existing || opts?.onConflict !== 'organization_id,provider_key') {
              existing = {
                id: crypto.randomUUID(),
                organization_id: payload.organization_id,
                provider_key: payload.provider_key,
                category: payload.category,
                account_label: payload.account_label ?? null,
                status: payload.status,
                granted_scopes: payload.granted_scopes ?? null,
                token_expires_at: payload.token_expires_at ?? null,
                last_synced_at: null,
                error_detail: payload.error_detail ?? null,
                created_at: new Date().toISOString(),
                vault_secret_id: null,
                external_account_id: payload.external_account_id ?? null,
              };
              connections.push(existing);
            } else {
              Object.assign(existing, payload);
            }
            return {
              select() {
                return {
                  single: async () => ({ data: { id: existing!.id }, error: null }),
                };
              },
            };
          },
          select() {
            const filters: Array<(c: any) => boolean> = [];
            return {
              eq(col: string, val: any) {
                filters.push((c) => (c as any)[col] === val);
                return this;
              },
              not(col: string, operator: string, val: any) {
                if (operator === 'is' && val === null) {
                  filters.push((c) => (c as any)[col] !== null && (c as any)[col] !== undefined);
                } else {
                  filters.push((c) => (c as any)[col] !== val);
                }
                return this;
              },
              maybeSingle: async () => {
                const match = connections.find((c) => filters.every((fn) => fn(c)));
                return { data: match ? { ...match } : null, error: null };
              },
              then(resolve: any) {
                const matched = connections.filter((c) => filters.every((fn) => fn(c)));
                resolve({ data: matched, count: matched.length, error: null });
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

      if (table === 'audit_logs') {
        return {
          insert: async (row: any) => {
            auditLogs.push(row);
            return { error: null };
          },
        };
      }

      const billingTables = new Set([
        'organizations',
        'organization_members',
        'organization_subscriptions',
        'subscription_plans',
        'platform_settings',
        'organization_usage_counters',
        'contacts',
        'workflows',
        'marketing_campaigns',
        'ad_campaigns',
        'programmatic_campaigns',
        'business_goals',
        'brand_creative_assets',
        'subscription_events',
        'invoices',
      ]);
      if (billingTables.has(table)) {
        const query: any = {
          select() { return query; },
          eq() { return query; },
          neq() { return query; },
          not() { return query; },
          in() { return query; },
          order() { return query; },
          limit() { return query; },
          maybeSingle: async () => ({ data: null, error: null }),
          then(resolve: any) {
            resolve({ data: [], count: 0, error: null });
          },
        };
        return query;
      }

      throw new Error(`Unexpected table access in test mock: ${table}`);
    },
    rpc: async (fn: string, args: Record<string, any>) => {
      if (fn === 'consume_meta_oauth_state') {
        const hash = args.p_state_hash;
        if (typeof hash !== 'string' || !/^[a-f0-9]{64}$/.test(hash)) {
          return { data: [], error: null };
        }
        const now = Date.now();
        const row = oauthStates.find(
          (s) => s.state_hash === hash && s.consumed_at === null && Date.parse(s.expires_at) > now
        );
        if (!row) return { data: [], error: null };
        row.consumed_at = new Date().toISOString();
        return {
          data: [{ user_id: row.user_id, organization_id: row.organization_id }],
          error: null,
        };
      }

      if (fn === 'store_meta_access_token') {
        if (failVaultStore) {
          return { data: null, error: { message: 'Vault unavailable' } };
        }
        const conn = connections.find(
          (c) =>
            c.id === args.p_connection_id &&
            c.provider_key === 'meta_ads' &&
            c.category === 'advertising'
        );
        if (!conn) return { data: null, error: { message: 'Meta integration connection not found' } };
        const secretId = conn.vault_secret_id || crypto.randomUUID();
        vaultSecrets.set(secretId, args.p_access_token);
        conn.vault_secret_id = secretId;
        conn.account_label = args.p_account_label || conn.account_label;
        conn.granted_scopes = args.p_granted_scopes || [];
        conn.token_expires_at = args.p_token_expires_at || null;
        conn.status = 'connected';
        conn.error_detail = null;
        return { data: secretId, error: null };
      }

      if (fn === 'get_meta_access_token') {
        const conn = connections.find(
          (c) =>
            c.id === args.p_connection_id &&
            c.provider_key === 'meta_ads' &&
            c.category === 'advertising' &&
            c.status === 'connected'
        );
        if (!conn || !conn.vault_secret_id) {
          return { data: null, error: { message: 'Meta credential unavailable' } };
        }
        const token = vaultSecrets.get(conn.vault_secret_id);
        if (!token) return { data: null, error: { message: 'Meta credential unavailable' } };
        return { data: token, error: null };
      }

      if (fn === 'delete_meta_access_token') {
        const conn = connections.find(
          (c) =>
            c.id === args.p_connection_id &&
            c.provider_key === 'meta_ads' &&
            c.category === 'advertising'
        );
        if (conn) {
          if (conn.vault_secret_id) vaultSecrets.delete(conn.vault_secret_id);
          conn.vault_secret_id = null;
          conn.status = 'disconnected';
          conn.account_label = null;
          conn.granted_scopes = [];
          conn.token_expires_at = null;
          conn.last_synced_at = null;
          conn.error_detail = null;
        }
        return { data: null, error: null };
      }

      throw new Error(`Unexpected RPC call in test mock: ${fn}`);
    },
  };

  return db;
}

function setValidMetaEnv() {
  process.env.SUPABASE_URL = 'https://example-project.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'sb_service_role_valid_test_key_0123456789abcdef';
  process.env.APP_URL = 'https://dsp-crm-theta.vercel.app';
  process.env.META_APP_ID = '2113773429266153';
  process.env.META_APP_SECRET = TEST_APP_SECRET;
  process.env.META_REDIRECT_URI = 'https://dsp-crm-theta.vercel.app/api/meta/oauth/callback';
  process.env.META_LOGIN_CONFIG_ID = '1146949838314086';
  process.env.META_GRAPH_API_VERSION = 'v21.0';
}

function makeTestHarness(overrides: {
  serviceDb?: any;
  fetchImpl?: typeof fetch;
  rateLimit?: MetaOAuthOptions['rateLimit'];
  checkMutationAllowed?: MetaOAuthOptions['checkMutationAllowed'];
  getBillingSummary?: MetaOAuthOptions['getBillingSummary'];
} = {}) {
  const fallbackDb = createFakeServiceDb();
  const serviceDb = overrides.serviceDb !== undefined ? overrides.serviceDb : fallbackDb;
  const dbUsers = serviceDb?.__state?.users ?? fallbackDb.__state.users;

  const requireAuth = (req: any, res: any, next: any) => {
    const auth = req.headers.authorization || '';
    const userId = auth.startsWith('Bearer test-user-') ? auth.slice('Bearer test-user-'.length).trim() : '';
    const record = dbUsers?.get(userId);
    if (!userId || !record) {
      return res.status(401).json({ error: 'Authentication required.' });
    }
    req.user = {
      id: record.id,
      fullName: record.full_name,
      email: record.email,
      avatarInitials: record.avatar_initials,
      isPlatformSuperAdmin: record.is_platform_super_admin,
    } satisfies UserProfile;
    if (typeof req.headers['x-test-req-org-id'] === 'string') {
      req.organizationId = req.headers['x-test-req-org-id'];
    }
    next();
  };

  const assertOrgAccess = async (req: any, res: any, orgId: string, permission?: string | string[]) => {
    const record = dbUsers?.get(req.user?.id);
    const perms: string[] | undefined = record?.orgs?.[orgId];
    if (!perms) {
      res.status(403).json({ error: 'Access denied for this workspace.' });
      return false;
    }
    const required = Array.isArray(permission) ? permission : permission ? [permission] : [];
    if (required.length && !perms.includes('*') && !required.some((item) => perms.includes(item))) {
      res.status(403).json({ error: `Permission denied: missing "${required.join(' or ')}".` });
      return false;
    }
    return true;
  };

  const canUserAccessOrg = async (_db: any, user: UserProfile, orgId: string) => {
    const record = dbUsers?.get(user.id);
    return Boolean(record?.orgs?.[orgId]);
  };

  const getUserPermissionsForOrg = async (_db: any, user: UserProfile, orgId: string) => {
    const record = dbUsers?.get(user.id);
    return record?.orgs?.[orgId] || [];
  };

  const recordAuditLog = async (db: any, entry: any) => {
    await db.from('audit_logs').insert(entry);
  };

  const app = createApiApp({
    metaOAuth: {
      serviceDb,
      requireAuth,
      assertOrgAccess,
      canUserAccessOrg,
      getUserPermissionsForOrg,
      recordAuditLog,
      checkMutationAllowed: overrides.checkMutationAllowed ?? (async () => ({ allowed: true, statusCode: 200 })),
      getBillingSummary: overrides.getBillingSummary ?? (async () => ({ meters: [{ metric: 'ad_accounts', limit: 10 }] } as any)),
      fetchImpl: overrides.fetchImpl,
      rateLimit: overrides.rateLimit ?? { windowMs: 60_000, startMax: 50, callbackMax: 50 },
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

function createMetaGraphFetchMock(options: {
  shortFail?: boolean;
  longFail?: boolean;
  missingScope?: boolean;
  adAccounts?: Array<{
    id: string;
    account_id: string;
    name: string;
    currency: string;
    timezone_name: string;
    account_status: number;
  }>;
} = {}): typeof fetch {
  const accounts = options.adAccounts ?? [
    {
      id: 'act_100200300400',
      account_id: '100200300400',
      name: 'DSP Growth Primary Ad Account',
      currency: 'USD',
      timezone_name: 'Africa/Lagos',
      account_status: 1,
    },
    {
      id: 'act_999888777666',
      account_id: '999888777666',
      name: 'Disabled Ad Account',
      currency: 'NGN',
      timezone_name: 'Africa/Lagos',
      account_status: 2,
    },
  ];

  return (async (input: any) => {
    const url = new URL(typeof input === 'string' ? input : input.toString());
    if (url.pathname.endsWith('/oauth/access_token')) {
      if (url.searchParams.get('grant_type') === 'fb_exchange_token') {
        if (options.longFail) {
          return new Response(JSON.stringify({ error: { message: 'Invalid exchange token' } }), { status: 400 });
        }
        return new Response(
          JSON.stringify({ access_token: TEST_LONG_TOKEN, expires_in: 5184000 }),
          { status: 200 }
        );
      }
      if (options.shortFail) {
        return new Response(JSON.stringify({ error: { message: 'Code invalid' } }), { status: 400 });
      }
      return new Response(
        JSON.stringify({ access_token: TEST_SHORT_TOKEN, token_type: 'bearer', expires_in: 3600 }),
        { status: 200 }
      );
    }

    if (url.pathname.endsWith('/me/permissions')) {
      const proof = url.searchParams.get('appsecret_proof');
      const expectedProof = crypto.createHmac('sha256', TEST_APP_SECRET).update(TEST_LONG_TOKEN).digest('hex');
      assert.equal(proof, expectedProof, 'Graph API /me/permissions call must include valid appsecret_proof');
      const data = options.missingScope
        ? [{ permission: 'ads_read', status: 'granted' }, { permission: 'ads_management', status: 'declined' }]
        : [{ permission: 'ads_read', status: 'granted' }, { permission: 'ads_management', status: 'granted' }];
      return new Response(JSON.stringify({ data }), { status: 200 });
    }

    if (url.pathname.endsWith('/me')) {
      return new Response(JSON.stringify({ id: '9988776655', name: 'Stanley Patrick' }), { status: 200 });
    }

    if (url.pathname.endsWith('/me/adaccounts')) {
      return new Response(JSON.stringify({ data: accounts }), { status: 200 });
    }

    if (url.pathname.includes('/act_')) {
      const requestedId = url.pathname.split('/act_')[1];
      const found = accounts.find((a) => a.account_id === requestedId);
      if (!found) {
        return new Response(JSON.stringify({ error: { message: 'Unsupported get request' } }), { status: 403 });
      }
      return new Response(JSON.stringify(found), { status: 200 });
    }

    return new Response(JSON.stringify({ error: { message: 'Unhandled mock URL' } }), { status: 404 });
  }) as typeof fetch;
}

function assertNoSecretsInText(payloadText: string, vaultIds: string[] = []) {
  assert.ok(!payloadText.includes(TEST_SHORT_TOKEN), 'Short-lived token must never appear in response');
  assert.ok(!payloadText.includes(TEST_LONG_TOKEN), 'Long-lived access token must never appear in response');
  assert.ok(!payloadText.includes(TEST_APP_SECRET), 'Meta app secret must never appear in response');
  assert.ok(!payloadText.includes(TEST_AUTH_CODE), 'OAuth code must never appear in response');
  assert.ok(!payloadText.includes('vault_secret_id'), 'vault_secret_id field must never appear in response');
  for (const vid of vaultIds) {
    assert.ok(!payloadText.includes(vid), 'Vault secret UUID must never appear in response');
  }
}

test('createVaultServiceRoleClient requires SUPABASE_SERVICE_ROLE_KEY and refuses anon-key fallback', () => {
  const clientMissingService = createVaultServiceRoleClient({
    SUPABASE_URL: 'https://example-project.supabase.co',
    SUPABASE_ANON_KEY: 'sb_anon_key_valid_length_1234567890',
    VITE_SUPABASE_ANON_KEY: 'sb_anon_key_valid_length_1234567890',
  });
  assert.equal(clientMissingService, null);

  const clientPlaceholderService = createVaultServiceRoleClient({
    SUPABASE_URL: 'https://example-project.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY: 'your-service-role-key-placeholder',
    SUPABASE_ANON_KEY: 'sb_anon_key_valid_length_1234567890',
  });
  assert.equal(clientPlaceholderService, null);

  const validClient = createVaultServiceRoleClient({
    SUPABASE_URL: 'https://example-project.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY: 'sb_service_role_valid_test_key_0123456789abcdef',
  });
  assert.notEqual(validClient, null);
});

test('Missing SUPABASE_SERVICE_ROLE_KEY fails safely across Meta endpoints', async () => {
  setValidMetaEnv();
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  const harness = makeTestHarness({ serviceDb: null });
  const baseUrl = await harness.start();
  try {
    // 1. Authenticated endpoints fail safely with 503
    const fakeDb = createFakeServiceDb();
    // Re-create harness with serviceDb present in object but SUPABASE_SERVICE_ROLE_KEY missing from env
    const harnessMissingKey = makeTestHarness({ serviceDb: fakeDb });
    const url2 = await harnessMissingKey.start();
    try {
      const startRes = await fetch(`${url2}/api/integrations/meta/oauth/start?organizationId=${ORG_A}`, {
        headers: { Authorization: `Bearer test-user-${USER_ADMIN}`, 'X-Organization-Id': ORG_A },
      });
      assert.equal(startRes.status, 503);

      const cbRes = await fetch(`${url2}/api/meta/oauth/callback?state=${'a'.repeat(43)}&code=${TEST_AUTH_CODE}`, {
        redirect: 'manual',
      });
      assert.equal(cbRes.status, 303);
      assert.match(cbRes.headers.get('location') || '', /\?meta_oauth=error&reason=server_not_configured$/);
    } finally {
      await harnessMissingKey.stop();
    }

    const startResNull = await fetch(`${baseUrl}/api/integrations/meta/oauth/start?organizationId=${ORG_A}`, {
      headers: { Authorization: `Bearer test-user-${USER_ADMIN}`, 'X-Organization-Id': ORG_A },
    });
    assert.equal(startResNull.status, 503);
  } finally {
    await harness.stop();
  }
});

test('Missing or invalid Meta environment variables fail safely without exposing secrets', async () => {
  setValidMetaEnv();
  const harness = makeTestHarness({ fetchImpl: createMetaGraphFetchMock() });
  const baseUrl = await harness.start();
  try {
    // Missing META_APP_ID
    delete process.env.META_APP_ID;
    const missingAppIdRes = await fetch(`${baseUrl}/api/integrations/meta/oauth/start?organizationId=${ORG_A}`, {
      headers: { Authorization: `Bearer test-user-${USER_ADMIN}`, 'X-Organization-Id': ORG_A },
    });
    assert.equal(missingAppIdRes.status, 503);
    const body1 = await missingAppIdRes.text();
    assert.ok(!body1.includes('META_APP_ID'), 'Should not leak env var names to clients');

    // Invalid META_GRAPH_API_VERSION
    setValidMetaEnv();
    process.env.META_GRAPH_API_VERSION = '21.0';
    const badVersionRes = await fetch(`${baseUrl}/api/integrations/meta/oauth/start?organizationId=${ORG_A}`, {
      headers: { Authorization: `Bearer test-user-${USER_ADMIN}`, 'X-Organization-Id': ORG_A },
    });
    assert.equal(badVersionRes.status, 503);

    // Mismatched META_REDIRECT_URI origin
    setValidMetaEnv();
    process.env.META_REDIRECT_URI = 'https://evil.example.com/api/meta/oauth/callback';
    const badOriginRes = await fetch(`${baseUrl}/api/integrations/meta/oauth/start?organizationId=${ORG_A}`, {
      headers: { Authorization: `Bearer test-user-${USER_ADMIN}`, 'X-Organization-Id': ORG_A },
    });
    assert.equal(badOriginRes.status, 503);

    // Callback fails safely with server_not_configured
    const cbRes = await fetch(`${baseUrl}/api/meta/oauth/callback?state=${'a'.repeat(43)}&code=${TEST_AUTH_CODE}`, {
      redirect: 'manual',
    });
    assert.equal(cbRes.status, 303);
    assert.match(cbRes.headers.get('location') || '', /reason=server_not_configured$/);
  } finally {
    await harness.stop();
  }
});

test('Authorization, permissions, and organization isolation (including rejecting req.body.organizationId)', async () => {
  setValidMetaEnv();
  const harness = makeTestHarness({ fetchImpl: createMetaGraphFetchMock() });
  const baseUrl = await harness.start();
  try {
    // Unauthenticated user -> 401
    const unauth = await fetch(`${baseUrl}/api/integrations/meta/oauth/start?organizationId=${ORG_A}`);
    assert.equal(unauth.status, 401);

    // User lacking integrations.write -> 403
    const viewerStart = await fetch(`${baseUrl}/api/integrations/meta/oauth/start?organizationId=${ORG_A}`, {
      headers: { Authorization: `Bearer test-user-${USER_VIEWER}`, 'X-Organization-Id': ORG_A },
    });
    assert.equal(viewerStart.status, 403);

    // Cross-tenant access attempt (Org B user targeting Org A) -> 403
    const outsiderStart = await fetch(`${baseUrl}/api/integrations/meta/oauth/start?organizationId=${ORG_A}`, {
      headers: { Authorization: `Bearer test-user-${USER_OUTSIDER}`, 'X-Organization-Id': ORG_A },
    });
    assert.equal(outsiderStart.status, 403);

    // Mismatched query vs header org -> 400 on oauth/start and ad-accounts
    const mismatchStart = await fetch(`${baseUrl}/api/integrations/meta/oauth/start?organizationId=${ORG_B}`, {
      headers: { Authorization: `Bearer test-user-${USER_ADMIN}`, 'X-Organization-Id': ORG_A },
    });
    assert.equal(mismatchStart.status, 400);

    const mismatchAccounts = await fetch(`${baseUrl}/api/integrations/meta/ad-accounts?organizationId=${ORG_B}`, {
      headers: { Authorization: `Bearer test-user-${USER_ADMIN}`, 'X-Organization-Id': ORG_A },
    });
    assert.equal(mismatchAccounts.status, 400);

    const placeholderMismatch = await fetch(`${baseUrl}/api/integrations/meta/oauth/start?organizationId=${ORG_A}`, {
      headers: { Authorization: `Bearer test-user-${USER_ADMIN}`, 'X-Organization-Id': 'org-dsp' },
    });
    assert.equal(placeholderMismatch.status, 400);

    // Select without X-Organization-Id header, even if req.body.organizationId is provided -> 400
    const missingHeaderSelect = await fetch(`${baseUrl}/api/integrations/meta/ad-accounts/select`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer test-user-${USER_ADMIN}`,
      },
      body: JSON.stringify({ accountId: '100200300400', organizationId: ORG_A }),
    });
    assert.equal(missingHeaderSelect.status, 400);

    // Select with matching X-Organization-Id AND body.organizationId -> 400 (body-supplied org IDs rejected)
    const bodyOrgSelect = await fetch(`${baseUrl}/api/integrations/meta/ad-accounts/select`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer test-user-${USER_ADMIN}`,
        'X-Organization-Id': ORG_A,
      },
      body: JSON.stringify({ accountId: '100200300400', organizationId: ORG_A }),
    });
    assert.equal(bodyOrgSelect.status, 400);

    // Select with query mismatch -> 400
    const queryMismatchSelect = await fetch(
      `${baseUrl}/api/integrations/meta/ad-accounts/select?organizationId=${ORG_B}`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer test-user-${USER_ADMIN}`,
          'X-Organization-Id': ORG_A,
        },
        body: JSON.stringify({ accountId: '100200300400' }),
      }
    );
    assert.equal(queryMismatchSelect.status, 400);

    // Select with invalid/all/org-dsp org header -> 400
    for (const badOrg of ['all', 'org-dsp', 'not-a-uuid']) {
      const badOrgSelect = await fetch(`${baseUrl}/api/integrations/meta/ad-accounts/select`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer test-user-${USER_ADMIN}`,
          'X-Organization-Id': badOrg,
        },
        body: JSON.stringify({ accountId: '100200300400' }),
      });
      assert.equal(badOrgSelect.status, 400);
    }

    // Query-only ?organizationId=<uuid> without trusted header/context -> 400 on oauth/start, ad-accounts, and select
    const queryOnlyStart = await fetch(`${baseUrl}/api/integrations/meta/oauth/start?organizationId=${ORG_A}`, {
      headers: { Authorization: `Bearer test-user-${USER_ADMIN}` },
    });
    assert.equal(queryOnlyStart.status, 400);

    const queryOnlyAccounts = await fetch(`${baseUrl}/api/integrations/meta/ad-accounts?organizationId=${ORG_A}`, {
      headers: { Authorization: `Bearer test-user-${USER_ADMIN}` },
    });
    assert.equal(queryOnlyAccounts.status, 400);

    const queryOnlySelect = await fetch(
      `${baseUrl}/api/integrations/meta/ad-accounts/select?organizationId=${ORG_A}`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer test-user-${USER_ADMIN}`,
        },
        body: JSON.stringify({ accountId: '100200300400' }),
      }
    );
    assert.equal(queryOnlySelect.status, 400);

    // Missing both header/context and query -> 400 on oauth/start, ad-accounts, and select
    const missingStart = await fetch(`${baseUrl}/api/integrations/meta/oauth/start`, {
      headers: { Authorization: `Bearer test-user-${USER_ADMIN}` },
    });
    assert.equal(missingStart.status, 400);

    const missingAccounts = await fetch(`${baseUrl}/api/integrations/meta/ad-accounts`, {
      headers: { Authorization: `Bearer test-user-${USER_ADMIN}` },
    });
    assert.equal(missingAccounts.status, 400);

    // req.organizationId context vs X-Organization-Id mismatch -> 400 across all Meta OAuth routes
    for (const [pathUrl, method] of [
      [`/api/integrations/meta/oauth/start`, 'GET'],
      [`/api/integrations/meta/ad-accounts`, 'GET'],
      [`/api/integrations/meta/ad-accounts/select`, 'POST'],
    ] as const) {
      const ctxMismatch = await fetch(`${baseUrl}${pathUrl}`, {
        method,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer test-user-${USER_ADMIN}`,
          'x-test-req-org-id': ORG_A,
          'X-Organization-Id': ORG_B,
        },
        ...(method === 'POST' ? { body: JSON.stringify({ accountId: '100200300400' }) } : {}),
      });
      assert.equal(ctxMismatch.status, 400);

      for (const badOrg of ['all', 'org-dsp', 'not-a-uuid', '']) {
        const badHeader = await fetch(`${baseUrl}${pathUrl}`, {
          method,
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer test-user-${USER_ADMIN}`,
            'X-Organization-Id': badOrg,
          },
          ...(method === 'POST' ? { body: JSON.stringify({ accountId: '100200300400' }) } : {}),
        });
        assert.equal(badHeader.status, 400);
      }
    }

    // Trusted req.organizationId context alone succeeds on oauth/start (200) and matching context + header succeeds
    const ctxOnlyStart = await fetch(`${baseUrl}/api/integrations/meta/oauth/start`, {
      headers: {
        Authorization: `Bearer test-user-${USER_ADMIN}`,
        'x-test-req-org-id': ORG_A,
      },
    });
    assert.equal(ctxOnlyStart.status, 200);

    const matchingAllStart = await fetch(`${baseUrl}/api/integrations/meta/oauth/start?organizationId=${ORG_A}`, {
      headers: {
        Authorization: `Bearer test-user-${USER_ADMIN}`,
        'x-test-req-org-id': ORG_A,
        'X-Organization-Id': ORG_A,
      },
    });
    assert.equal(matchingAllStart.status, 200);

    // Header-only (without query param) succeeds on oauth/start -> 200
    const headerOnlyStart = await fetch(`${baseUrl}/api/integrations/meta/oauth/start`, {
      headers: {
        Authorization: `Bearer test-user-${USER_ADMIN}`,
        'X-Organization-Id': ORG_A,
      },
    });
    assert.equal(headerOnlyStart.status, 200);
  } finally {
    await harness.stop();
  }
});

test('Full Meta OAuth lifecycle: state hashing, one-time consumption, expiry, Vault storage, ad-account list & selection', async () => {
  setValidMetaEnv();
  const harness = makeTestHarness({ fetchImpl: createMetaGraphFetchMock() });
  const baseUrl = await harness.start();
  try {
    // 1. Start OAuth flow
    const startRes = await fetch(`${baseUrl}/api/integrations/meta/oauth/start?organizationId=${ORG_A}`, {
      headers: { Authorization: `Bearer test-user-${USER_ADMIN}`, 'X-Organization-Id': ORG_A },
    });
    assert.equal(startRes.status, 200);
    const startJson = (await startRes.json()) as { authorizationUrl: string };
    assert.ok(startJson.authorizationUrl.startsWith('https://www.facebook.com/v21.0/dialog/oauth'));
    const authUrl = new URL(startJson.authorizationUrl);
    const rawState = authUrl.searchParams.get('state') || '';
    assert.ok(rawState.length >= 40);

    // Verify only SHA-256 hash is stored in meta_oauth_states (never raw state)
    assert.equal(harness.serviceDb.__state.oauthStates.length, 1);
    const storedState = harness.serviceDb.__state.oauthStates[0];
    const expectedHash = crypto.createHash('sha256').update(rawState).digest('hex');
    assert.equal(storedState.state_hash, expectedHash);
    assert.notEqual(storedState.state_hash, rawState);
    assert.equal(storedState.consumed_at, null);

    // 2. Callback rejects malformed state
    const badStateCb = await fetch(`${baseUrl}/api/meta/oauth/callback?state=short&code=${TEST_AUTH_CODE}`, {
      redirect: 'manual',
    });
    assert.equal(badStateCb.status, 303);
    assert.match(badStateCb.headers.get('location') || '', /reason=invalid_state$/);

    // 3. Successful callback exchanges code, stores token in Vault ONLY, redirects safely
    const cbRes = await fetch(
      `${baseUrl}/api/meta/oauth/callback?state=${encodeURIComponent(rawState)}&code=${encodeURIComponent(TEST_AUTH_CODE)}`,
      { redirect: 'manual' }
    );
    assert.equal(cbRes.status, 303);
    assert.equal(cbRes.headers.get('cache-control'), 'no-store');
    assert.equal(cbRes.headers.get('referrer-policy'), 'no-referrer');
    const cbLocation = cbRes.headers.get('location') || '';
    assert.equal(cbLocation, 'https://dsp-crm-theta.vercel.app/?meta_oauth=connected');
    assertNoSecretsInText(cbLocation);

    // Verify state consumed once and Vault holds the long-lived token
    assert.ok(storedState.consumed_at !== null);
    assert.equal(harness.serviceDb.__state.connections.length, 1);
    const conn = harness.serviceDb.__state.connections[0];
    assert.equal(conn.organization_id, ORG_A);
    assert.equal(conn.provider_key, 'meta_ads');
    assert.equal(conn.category, 'advertising');
    assert.equal(conn.status, 'connected');
    assert.ok(conn.vault_secret_id);
    assert.equal(harness.serviceDb.__state.vaultSecrets.get(conn.vault_secret_id), TEST_LONG_TOKEN);
    assert.equal(harness.serviceDb.__state.auditLogs[0].action, 'META_ADS_CONNECTED');

    // 4. Replay of same state is rejected
    const replayCb = await fetch(
      `${baseUrl}/api/meta/oauth/callback?state=${encodeURIComponent(rawState)}&code=${encodeURIComponent(TEST_AUTH_CODE)}`,
      { redirect: 'manual' }
    );
    assert.equal(replayCb.status, 303);
    assert.match(replayCb.headers.get('location') || '', /reason=expired_or_replayed_state$/);

    // 5. Retrieve ad accounts -> only active accounts, expected shape, zero tokens/vault IDs
    const listRes = await fetch(`${baseUrl}/api/integrations/meta/ad-accounts?organizationId=${ORG_A}`, {
      headers: { Authorization: `Bearer test-user-${USER_ADMIN}`, 'X-Organization-Id': ORG_A },
    });
    assert.equal(listRes.status, 200);
    const listText = await listRes.text();
    assertNoSecretsInText(listText, [conn.vault_secret_id]);
    const listJson = JSON.parse(listText) as { accounts: any[] };
    assert.deepEqual(listJson.accounts, [
      {
        accountId: '100200300400',
        name: 'DSP Growth Primary Ad Account',
        currency: 'USD',
        timezone: 'Africa/Lagos',
        selected: false,
      },
    ]);

    // 6. Reject select when body includes organizationId pointing to ORG_B while X-Organization-Id is ORG_A
    const rejectedSelect = await fetch(`${baseUrl}/api/integrations/meta/ad-accounts/select`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer test-user-${USER_ADMIN}`,
        'X-Organization-Id': ORG_A,
      },
      body: JSON.stringify({ accountId: '100200300400', organizationId: ORG_B }),
    });
    assert.equal(rejectedSelect.status, 400);
    assert.equal(conn.external_account_id, null);

    // 6b. Select using trusted X-Organization-Id header ONLY persists selection on ORG_A's connection
    const selectRes = await fetch(`${baseUrl}/api/integrations/meta/ad-accounts/select`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer test-user-${USER_ADMIN}`,
        'X-Organization-Id': ORG_A,
      },
      body: JSON.stringify({ accountId: '100200300400' }),
    });
    assert.equal(selectRes.status, 200);
    const selectText = await selectRes.text();
    assertNoSecretsInText(selectText, [conn.vault_secret_id]);
    const selectJson = JSON.parse(selectText);
    assert.equal(selectJson.selected, true);
    assert.equal(selectJson.account.accountId, '100200300400');
    assert.equal(conn.external_account_id, '100200300400');
    assert.equal(conn.account_label, 'DSP Growth Primary Ad Account');

    // 7. Listing accounts again now marks selected: true
    const listAfterRes = await fetch(`${baseUrl}/api/integrations/meta/ad-accounts?organizationId=${ORG_A}`, {
      headers: { Authorization: `Bearer test-user-${USER_ADMIN}`, 'X-Organization-Id': ORG_A },
    });
    const listAfterJson = (await listAfterRes.json()) as { accounts: any[] };
    assert.equal(listAfterJson.accounts[0].selected, true);
  } finally {
    await harness.stop();
  }
});

test('OAuth callback failure paths (expired state, denied, missing code, revoked access, Meta errors, Vault failure)', async () => {
  setValidMetaEnv();

  // Helper to issue a fresh rawState for a given harness
  async function issueState(baseUrl: string) {
    const res = await fetch(`${baseUrl}/api/integrations/meta/oauth/start?organizationId=${ORG_A}`, {
      headers: { Authorization: `Bearer test-user-${USER_ADMIN}`, 'X-Organization-Id': ORG_A },
    });
    const { authorizationUrl } = (await res.json()) as { authorizationUrl: string };
    return new URL(authorizationUrl).searchParams.get('state')!;
  }

  // A. Expired state, authorization_denied, missing_code, revoked user access
  const h1 = makeTestHarness({ fetchImpl: createMetaGraphFetchMock() });
  const u1 = await h1.start();
  try {
    // Expired state
    const sExpired = await issueState(u1);
    h1.serviceDb.__state.oauthStates[0].expires_at = new Date(Date.now() - 10_000).toISOString();
    const expiredRes = await fetch(`${u1}/api/meta/oauth/callback?state=${sExpired}&code=${TEST_AUTH_CODE}`, {
      redirect: 'manual',
    });
    assert.match(expiredRes.headers.get('location') || '', /reason=expired_or_replayed_state$/);

    // Denied authorization
    const sDenied = await issueState(u1);
    const deniedRes = await fetch(`${u1}/api/meta/oauth/callback?state=${sDenied}&error=access_denied`, {
      redirect: 'manual',
    });
    assert.match(deniedRes.headers.get('location') || '', /reason=authorization_denied$/);

    // Missing code
    const sNoCode = await issueState(u1);
    const noCodeRes = await fetch(`${u1}/api/meta/oauth/callback?state=${sNoCode}`, { redirect: 'manual' });
    assert.match(noCodeRes.headers.get('location') || '', /reason=missing_authorization_code$/);

    // Revoked user permission before callback completes
    const sRevoked = await issueState(u1);
    h1.serviceDb.__state.users.get(USER_ADMIN)!.orgs[ORG_A] = ['integrations.read'];
    const revokedRes = await fetch(`${u1}/api/meta/oauth/callback?state=${sRevoked}&code=${TEST_AUTH_CODE}`, {
      redirect: 'manual',
    });
    assert.match(revokedRes.headers.get('location') || '', /reason=workspace_access_changed$/);
    h1.serviceDb.__state.users.get(USER_ADMIN)!.orgs[ORG_A] = ['integrations.read', 'integrations.write'];
  } finally {
    await h1.stop();
  }

  // B. Missing required Meta scopes & Vault failure
  const h2 = makeTestHarness({ fetchImpl: createMetaGraphFetchMock({ missingScope: true }) });
  const u2 = await h2.start();
  try {
    const sScope = await issueState(u2);
    const scopeRes = await fetch(`${u2}/api/meta/oauth/callback?state=${sScope}&code=${TEST_AUTH_CODE}`, {
      redirect: 'manual',
    });
    assert.match(scopeRes.headers.get('location') || '', /reason=required_permissions_not_granted$/);
  } finally {
    await h2.stop();
  }

  const h3 = makeTestHarness({ fetchImpl: createMetaGraphFetchMock() });
  h3.serviceDb.__state.setFailVaultStore(true);
  const u3 = await h3.start();
  try {
    const sVault = await issueState(u3);
    const vaultRes = await fetch(`${u3}/api/meta/oauth/callback?state=${sVault}&code=${TEST_AUTH_CODE}`, {
      redirect: 'manual',
    });
    assert.match(vaultRes.headers.get('location') || '', /reason=secure_storage_failed$/);
    assert.equal(h3.serviceDb.__state.connections[0].status, 'error');
  } finally {
    await h3.stop();
  }
});

test('Rate limiting enforces HTTP 429 on OAuth initiation and callback endpoints', async () => {
  setValidMetaEnv();
  const harness = makeTestHarness({
    fetchImpl: createMetaGraphFetchMock(),
    rateLimit: { windowMs: 60_000, startMax: 2, callbackMax: 2 },
  });
  const baseUrl = await harness.start();
  try {
    for (let i = 0; i < 2; i += 1) {
      const ok = await fetch(`${baseUrl}/api/integrations/meta/oauth/start?organizationId=${ORG_A}`, {
        headers: { Authorization: `Bearer test-user-${USER_ADMIN}`, 'X-Organization-Id': ORG_A },
      });
      assert.equal(ok.status, 200);
    }
    const limitedStart = await fetch(`${baseUrl}/api/integrations/meta/oauth/start?organizationId=${ORG_A}`, {
      headers: { Authorization: `Bearer test-user-${USER_ADMIN}`, 'X-Organization-Id': ORG_A },
    });
    assert.equal(limitedStart.status, 429);
    assert.ok(Number(limitedStart.headers.get('retry-after')) >= 1);

    for (let i = 0; i < 2; i += 1) {
      const okCb = await fetch(`${baseUrl}/api/meta/oauth/callback?state=invalid`, { redirect: 'manual' });
      assert.equal(okCb.status, 303);
    }
    const limitedCb = await fetch(`${baseUrl}/api/meta/oauth/callback?state=invalid`, { redirect: 'manual' });
    assert.equal(limitedCb.status, 429);
    assert.ok(Number(limitedCb.headers.get('retry-after')) >= 1);
  } finally {
    await harness.stop();
  }
});

test('Frontend Meta OAuth feedback parser uses safe allowlist and strips query params', () => {
  const connected = parseMetaOAuthCallbackSearch('?meta_oauth=connected');
  assert.equal(connected?.status, 'connected');
  assert.ok(connected?.message.includes('Meta Ads connected'));

  const knownErr = parseMetaOAuthCallbackSearch('?meta_oauth=error&reason=authorization_denied');
  assert.equal(knownErr?.status, 'error');
  assert.ok(knownErr?.message.includes('cancelled or declined'));

  const maliciousReason = parseMetaOAuthCallbackSearch(
    '?meta_oauth=error&reason=<script>EAAB_TOKEN</script>'
  );
  assert.equal(maliciousReason?.status, 'error');
  assert.ok(!maliciousReason?.message.includes('EAAB_TOKEN'));
  assert.ok(!maliciousReason?.message.includes('<script>'));

  const cleaned = stripMetaOAuthQueryParams({
    pathname: '/',
    search: '?meta_oauth=connected&foo=bar&reason=ignored',
    hash: '#top',
  });
  assert.equal(cleaned, '/?foo=bar#top');

  const redirectErr = parseMetaOAuthCallbackSearch('?meta_oauth=error&reason=redirect_uri_mismatch');
  assert.equal(redirectErr?.status, 'error');
  assert.ok(redirectErr?.message.includes('redirect URI'));

  const expiredCodeErr = parseMetaOAuthCallbackSearch(
    '?meta_oauth=error&reason=authorization_code_expired_or_used'
  );
  assert.equal(expiredCodeErr?.status, 'error');
  assert.ok(expiredCodeErr?.message.includes('expired or was already used'));
});

test('Reconciliation hardening: revoked platform_team_members rejected in callback and redirect_uri mismatch mapped safely', async () => {
  setValidMetaEnv();

  // 1. Revoked platform_team_members row overrides stale user_profiles.is_platform_super_admin
  const h1 = makeTestHarness({ fetchImpl: createMetaGraphFetchMock() });
  const baseUrl1 = await h1.start();
  try {
    h1.serviceDb.__state.users.get(USER_OUTSIDER)!.is_platform_super_admin = true;
    h1.serviceDb.__state.users.get(USER_OUTSIDER)!.platform_role = 'super_admin';
    h1.serviceDb.__state.platformTeamMembers.set(USER_OUTSIDER, {
      platform_role: 'super_admin',
      is_active: false,
    });
    const rawState = crypto.randomBytes(32).toString('base64url');
    const stateHash = crypto.createHash('sha256').update(rawState).digest('hex');
    await h1.serviceDb.from('meta_oauth_states').insert({
      state_hash: stateHash,
      user_id: USER_OUTSIDER,
      organization_id: ORG_A,
      expires_at: new Date(Date.now() + 60_000).toISOString(),
    });
    const cbRes = await fetch(
      `${baseUrl1}/api/meta/oauth/callback?state=${encodeURIComponent(rawState)}&code=${encodeURIComponent(TEST_AUTH_CODE)}`,
      { redirect: 'manual' }
    );
    assert.equal(cbRes.status, 303);
    assert.match(cbRes.headers.get('location') || '', /reason=workspace_access_changed$/);
  } finally {
    await h1.stop();
  }

  // 2. Meta redirect_uri mismatch error mapped to safe allowlisted reason
  const h2 = makeTestHarness({
    fetchImpl: async (input) => {
      const url = input instanceof URL ? input : new URL(String(input));
      if (url.pathname.endsWith('/oauth/access_token')) {
        return new Response(
          JSON.stringify({
            error: {
              code: 100,
              error_subcode: 36008,
              message: `Error validating verification code. ${TEST_APP_SECRET}`,
            },
          }),
          { status: 400, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('{}', { status: 404 });
    },
  });
  const baseUrl2 = await h2.start();
  try {
    const startRes = await fetch(`${baseUrl2}/api/integrations/meta/oauth/start?organizationId=${ORG_A}`, {
      headers: { Authorization: `Bearer test-user-${USER_ADMIN}`, 'X-Organization-Id': ORG_A },
    });
    const { authorizationUrl } = (await startRes.json()) as { authorizationUrl: string };
    const state = new URL(authorizationUrl).searchParams.get('state')!;
    const cbRes = await fetch(
      `${baseUrl2}/api/meta/oauth/callback?state=${encodeURIComponent(state)}&code=${encodeURIComponent(TEST_AUTH_CODE)}`,
      { redirect: 'manual' }
    );
    const location = cbRes.headers.get('location') || '';
    assert.match(location, /reason=redirect_uri_mismatch$/);
    assert.ok(!location.includes(TEST_APP_SECRET));
  } finally {
    await h2.stop();
  }
});

test('Token expiration, Graph 401/429 handling, and rate limiting on ad-account endpoints', async () => {
  setValidMetaEnv();
  let mode: 'ok' | 'expired' | 'rate_limited' = 'ok';

  const harness = makeTestHarness({
    rateLimit: { windowMs: 60_000, adAccountsMax: 5 },
    fetchImpl: async (input) => {
      const url = input instanceof URL ? input : new URL(String(input));
      if (url.pathname.endsWith('/me/adaccounts') || url.pathname.endsWith('/act_123456789')) {
        if (mode === 'expired') {
          return new Response(
            JSON.stringify({ error: { code: 190, error_subcode: 463, message: 'Session expired' } }),
            { status: 401, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (mode === 'rate_limited') {
          return new Response(
            JSON.stringify({ error: { code: 17, message: 'User request limit reached' } }),
            { status: 429, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(JSON.stringify({ data: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('{}', { status: 404 });
    },
  });

  const baseUrl = await harness.start();
  try {
    const connId = crypto.randomUUID();
    const secretId = crypto.randomUUID();
    harness.serviceDb.__state.vaultSecrets.set(secretId, TEST_LONG_TOKEN);
    harness.serviceDb.__state.connections.push({
      id: connId,
      organization_id: ORG_A,
      provider_key: 'meta_ads',
      category: 'advertising',
      account_label: 'Org A Meta',
      status: 'connected',
      granted_scopes: ['ads_read', 'ads_management'],
      token_expires_at: new Date(Date.now() - 60_000).toISOString(),
      last_synced_at: null,
      error_detail: null,
      created_at: new Date().toISOString(),
      vault_secret_id: secretId,
      external_account_id: null,
    });

    // 1. Expired token_expires_at blocks discovery without calling Meta and flips status to expired
    const expList = await fetch(`${baseUrl}/api/integrations/meta/ad-accounts?organizationId=${ORG_A}`, {
      headers: { Authorization: `Bearer test-user-${USER_ADMIN}`, 'X-Organization-Id': ORG_A },
    });
    assert.equal(expList.status, 409);
    const expListJson = (await expList.json()) as { code?: string };
    assert.equal(expListJson.code, 'META_TOKEN_EXPIRED');
    assert.equal(harness.serviceDb.__state.connections[0].status, 'expired');

    // 2. Expired token_expires_at blocks selection too
    harness.serviceDb.__state.connections[0].status = 'connected';
    const expSelect = await fetch(`${baseUrl}/api/integrations/meta/ad-accounts/select`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer test-user-${USER_ADMIN}`,
        'X-Organization-Id': ORG_A,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ accountId: '123456789' }),
    });
    assert.equal(expSelect.status, 409);
    assert.equal(harness.serviceDb.__state.connections[0].status, 'expired');

    // 3. Valid expiry date, but Meta returns 429 rate limit
    harness.serviceDb.__state.connections[0].status = 'connected';
    harness.serviceDb.__state.connections[0].token_expires_at = new Date(Date.now() + 86_400_000).toISOString();
    mode = 'rate_limited';
    const rlRes = await fetch(`${baseUrl}/api/integrations/meta/ad-accounts?organizationId=${ORG_A}`, {
      headers: { Authorization: `Bearer test-user-${USER_ADMIN}`, 'X-Organization-Id': ORG_A },
    });
    assert.equal(rlRes.status, 429);
    assert.equal(rlRes.headers.get('retry-after'), '60');

    // 4. Meta returns 401/code 190 -> marks connection expired
    mode = 'expired';
    const graphExpRes = await fetch(`${baseUrl}/api/integrations/meta/ad-accounts?organizationId=${ORG_A}`, {
      headers: { Authorization: `Bearer test-user-${USER_ADMIN}`, 'X-Organization-Id': ORG_A },
    });
    assert.equal(graphExpRes.status, 401);
    assert.equal(harness.serviceDb.__state.connections[0].status, 'expired');

    // 5. Endpoint rate limiting enforces 429 after adAccountsMax (5)
    mode = 'ok';
    harness.serviceDb.__state.connections[0].status = 'connected';
    const ok5 = await fetch(`${baseUrl}/api/integrations/meta/ad-accounts?organizationId=${ORG_A}`, {
      headers: { Authorization: `Bearer test-user-${USER_ADMIN}`, 'X-Organization-Id': ORG_A },
    });
    // Call 1..4 already hit checkAdAccountsLimit (expList, rlRes, graphExpRes, wait: expSelect uses separate key!)
    assert.equal(ok5.status, 200);
    const okExtra = await fetch(`${baseUrl}/api/integrations/meta/ad-accounts?organizationId=${ORG_A}`, {
      headers: { Authorization: `Bearer test-user-${USER_ADMIN}`, 'X-Organization-Id': ORG_A },
    });
    assert.equal(okExtra.status, 200);
    const limited = await fetch(`${baseUrl}/api/integrations/meta/ad-accounts?organizationId=${ORG_A}`, {
      headers: { Authorization: `Bearer test-user-${USER_ADMIN}`, 'X-Organization-Id': ORG_A },
    });
    assert.equal(limited.status, 429);
  } finally {
    await harness.stop();
  }
});

test('Meta disconnect enforces auth/workspace isolation, revokes best-effort, deletes Vault secret, clears ad account, and writes audit log', async () => {
  setValidMetaEnv();
  let remoteRevokeCalled = false;
  let shouldFailRevoke = false;

  const harness = makeTestHarness({
    fetchImpl: async (input, init) => {
      const url = input instanceof URL ? input : new URL(String(input));
      if (url.pathname.endsWith('/me/permissions') && init?.method === 'DELETE') {
        remoteRevokeCalled = true;
        return new Response(shouldFailRevoke ? '{"error":{"message":"down"}}' : '{"success":true}', {
          status: shouldFailRevoke ? 500 : 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('{}', { status: 404 });
    },
  });

  const baseUrl = await harness.start();
  try {
    const connId = crypto.randomUUID();
    const secretId = crypto.randomUUID();
    harness.serviceDb.__state.vaultSecrets.set(secretId, TEST_LONG_TOKEN);
    harness.serviceDb.__state.connections.push({
      id: connId,
      organization_id: ORG_A,
      provider_key: 'meta_ads',
      category: 'advertising',
      account_label: 'Primary Ad Account',
      status: 'connected',
      granted_scopes: ['ads_read', 'ads_management'],
      token_expires_at: new Date(Date.now() + 86_400_000).toISOString(),
      last_synced_at: new Date().toISOString(),
      error_detail: null,
      created_at: new Date().toISOString(),
      vault_secret_id: secretId,
      external_account_id: '123456789',
    });

    // Reject unauthenticated
    const unauth = await fetch(`${baseUrl}/api/integrations/meta/disconnect`, { method: 'POST' });
    assert.equal(unauth.status, 401);

    // Reject body-supplied organizationId
    const bodyOrg = await fetch(`${baseUrl}/api/integrations/meta/disconnect`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer test-user-${USER_ADMIN}`,
        'X-Organization-Id': ORG_A,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ organizationId: ORG_B }),
    });
    assert.equal(bodyOrg.status, 400);

    // Reject viewer without integrations.write
    const viewer = await fetch(`${baseUrl}/api/integrations/meta/disconnect`, {
      method: 'POST',
      headers: { Authorization: `Bearer test-user-${USER_VIEWER}`, 'X-Organization-Id': ORG_A },
    });
    assert.equal(viewer.status, 403);

    // Reject cross-workspace outsider
    const outsider = await fetch(`${baseUrl}/api/integrations/meta/disconnect`, {
      method: 'POST',
      headers: { Authorization: `Bearer test-user-${USER_OUTSIDER}`, 'X-Organization-Id': ORG_A },
    });
    assert.equal(outsider.status, 403);

    // Vault secret must still be intact
    assert.equal(harness.serviceDb.__state.vaultSecrets.size, 1);
    assert.equal(harness.serviceDb.__state.connections[0].status, 'connected');

    // Authorized disconnect succeeds even when remote revoke fails
    shouldFailRevoke = true;
    const ok = await fetch(`${baseUrl}/api/integrations/meta/disconnect`, {
      method: 'POST',
      headers: { Authorization: `Bearer test-user-${USER_ADMIN}`, 'X-Organization-Id': ORG_A },
    });
    assert.equal(ok.status, 200);
    const json = (await ok.json()) as { disconnected: boolean; remoteRevocation: string };
    assert.equal(json.disconnected, true);
    assert.equal(json.remoteRevocation, 'failed');
    assert.equal(remoteRevokeCalled, true);

    // Vault secret deleted, external_account_id cleared, status disconnected, audit logged
    assert.equal(harness.serviceDb.__state.vaultSecrets.size, 0);
    assert.equal(harness.serviceDb.__state.connections[0].vault_secret_id, null);
    assert.equal(harness.serviceDb.__state.connections[0].external_account_id, null);
    assert.equal(harness.serviceDb.__state.connections[0].status, 'disconnected');
    assert.ok(
      harness.serviceDb.__state.auditLogs.some((l: any) => l.action === 'META_ADS_DISCONNECTED')
    );
  } finally {
    await harness.stop();
  }
});


test('Meta OAuth start is blocked when the workspace subscription is read-only', async () => {
  setValidMetaEnv();
  const harness = makeTestHarness({
    checkMutationAllowed: async () => ({
      allowed: false,
      statusCode: 402,
      reason: 'Subscription expired; workspace is read-only.',
    }),
  });
  const baseUrl = await harness.start();
  try {
    const response = await fetch(`${baseUrl}/api/integrations/meta/oauth/start?organizationId=${ORG_A}`, {
      headers: {
        Authorization: `Bearer test-user-${USER_ADMIN}`,
        'X-Organization-Id': ORG_A,
      },
    });
    assert.equal(response.status, 402);
    const payload = await response.json() as { error: string };
    assert.equal(payload.error, 'Subscription expired; workspace is read-only.');
    assert.equal(harness.serviceDb.__state.oauthStates.length, 0);
  } finally {
    await harness.stop();
  }
});
