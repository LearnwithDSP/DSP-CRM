import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import test from 'node:test';

process.env.NODE_ENV = 'test';
process.env.APP_URL = 'https://crm.example.com';
process.env.META_APP_ID = '2113773429266153';
process.env.META_APP_SECRET = 'super_secret_meta_app_secret_should_never_leak';
process.env.META_WHATSAPP_CONFIG_ID = '993793650480476';
process.env.META_SOCIAL_LOGIN_CONFIG_ID = '990792557158192';
process.env.META_GRAPH_API_VERSION = 'v24.0';

import { createApiApp } from '../server.ts';
import type { UserProfile } from '../src/types/dspSmart.ts';

const ORG_A = '11111111-1111-4111-8111-111111111111';
const ORG_B = '22222222-2222-4222-8222-222222222222';
const USER_ADMIN = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const USER_VIEWER = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

const SAMPLE_WA_CODE = 'AQB_WHATSAPP_ONE_TIME_AUTH_CODE_XYZ_12345';
const SAMPLE_WA_TOKEN = 'EAAB_WHATSAPP_ACCESS_TOKEN_SECRET_999';

function createWhatsAppOAuthMockDb() {
  const oauthStates: any[] = [];
  const connections: any[] = [];
  const whatsappMappings: any[] = [];
  const vaultSecrets: any[] = [];
  const auditLogs: any[] = [];

  const users = new Map<string, any>([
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
  ]);

  const db: any = {
    __state: { oauthStates, connections, whatsappMappings, vaultSecrets, auditLogs },
    auth: {
      admin: {
        getUserById: async (id: string) => {
          const u = users.get(id);
          return u ? { data: { user: { id: u.id, email: u.email } }, error: null } : { data: { user: null }, error: { message: 'Not found' } };
        },
      },
    },
    from(table: string) {
      if (table === 'meta_oauth_states') {
        return {
          insert: async (payload: any) => {
            oauthStates.push({ ...payload, id: crypto.randomUUID(), consumed_at: null });
            return { error: null };
          },
        };
      }
      if (table === 'user_profiles') {
        let targetId = '';
        return {
          select() { return this; },
          eq(_c: string, v: string) { targetId = v; return this; },
          maybeSingle: async () => ({ data: users.get(targetId) || null, error: null }),
        };
      }
      if (table === 'integration_connections') {
        const filters: Record<string, any> = {};
        return {
          select() { return this; },
          eq(c: string, v: any) { filters[c] = v; return this; },
          maybeSingle: async () => {
            const found = connections.find(
              (r) =>
                (!filters.organization_id || r.organization_id === filters.organization_id) &&
                (!filters.provider_key || r.provider_key === filters.provider_key)
            );
            return { data: found || null, error: null };
          },
          upsert: async (payload: any) => {
            const idx = connections.findIndex(
              (r) => r.organization_id === payload.organization_id && r.provider_key === payload.provider_key
            );
            const row = { id: idx >= 0 ? connections[idx].id : crypto.randomUUID(), ...payload };
            if (idx >= 0) connections[idx] = row;
            else connections.push(row);
            return { error: null };
          },
        };
      }
      if (table === 'whatsapp_phone_number_mappings') {
        return {
          upsert: async (payload: any) => {
            const idx = whatsappMappings.findIndex((m) => m.phone_number_id === payload.phone_number_id);
            if (idx >= 0) whatsappMappings[idx] = payload;
            else whatsappMappings.push(payload);
            return { error: null };
          },
        };
      }
      return {
        select() { return this; },
        eq() { return this; },
        maybeSingle: async () => ({ data: null, error: null }),
        insert: async () => ({ error: null }),
      };
    },
    async rpc(name: string, args: any) {
      if (name === 'consume_meta_oauth_state') {
        const row = oauthStates.find(
          (s) => s.state_hash === args.p_state_hash && s.consumed_at === null && Date.parse(s.expires_at) > Date.now()
        );
        if (!row) return { data: [], error: null };
        row.consumed_at = new Date().toISOString();
        return { data: [{ user_id: row.user_id, organization_id: row.organization_id }], error: null };
      }
      if (name === 'store_provider_secret') {
        vaultSecrets.push(args);
        return { data: { stored: true }, error: null };
      }
      return { data: null, error: null };
    },
  };

  return { db, users };
}

test('WhatsApp & Meta Social OAuth uses identical canonical redirect_uri, enforces single-use code/state, and maps Graph 100/36008 cleanly without secret leakage', async () => {
  const { db, users } = createWhatsAppOAuthMockDb();
  const tokenExchangeRequests: URL[] = [];
  let simulateMismatchError = false;

  const mockFetch = (async (input: string | URL) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith('/oauth/access_token')) {
      tokenExchangeRequests.push(url);
      if (simulateMismatchError) {
        return new Response(
          JSON.stringify({
            error: {
              message:
                'Error validating verification code. Please make sure your redirect_uri is identical to the one you used in the OAuth dialog request',
              type: 'OAuthException',
              code: 100,
              error_subcode: 36008,
            },
          }),
          { status: 400 }
        );
      }
      return new Response(JSON.stringify({ access_token: SAMPLE_WA_TOKEN, expires_in: 5184000 }), { status: 200 });
    }
    if (url.pathname.endsWith('/debug_token')) {
      return new Response(
        JSON.stringify({
          data: {
            is_valid: true,
            granular_scopes: [
              { scope: 'whatsapp_business_management', target_ids: ['waba_123456'] },
            ],
          },
        }),
        { status: 200 }
      );
    }
    if (url.pathname.endsWith('/waba_123456/phone_numbers')) {
      return new Response(
        JSON.stringify({
          data: [{ id: 'pn_987654', display_phone_number: '+234 800 000 0000', verified_name: 'Alpha Growth' }],
        }),
        { status: 200 }
      );
    }
    if (url.pathname.endsWith('/pn_987654')) {
      return new Response(
        JSON.stringify({ id: 'pn_987654', display_phone_number: '+234 800 000 0000', verified_name: 'Alpha Growth' }),
        { status: 200 }
      );
    }
    if (url.pathname.endsWith('/waba_123456/subscribed_apps')) {
      return new Response(JSON.stringify({ success: true }), { status: 200 });
    }
    return new Response(JSON.stringify({ error: { message: 'Unexpected test call' } }), { status: 404 });
  }) as typeof fetch;

  const userMap: Record<string, UserProfile> = {
    [USER_ADMIN]: { id: USER_ADMIN, fullName: 'Org A Admin', email: 'admin@orga.test', avatarInitials: 'OA', isPlatformSuperAdmin: false },
    [USER_VIEWER]: { id: USER_VIEWER, fullName: 'Org A Viewer', email: 'viewer@orga.test', avatarInitials: 'OV', isPlatformSuperAdmin: false },
  };

  const app = createApiApp({
    providerConnections: {
      serviceDb: db,
      fetchImpl: mockFetch,
      stateSecret: 'test_state_secret_1234567890',
      requireAuth: (req: any, res, next) => {
        const uid = String(req.headers['x-test-user'] || '');
        if (!userMap[uid]) return res.status(401).json({ error: 'Unauthorized' });
        req.user = userMap[uid];
        next();
      },
      assertOrgAccess: async (req: any, res, orgId: string, perm?: string | string[]) => {
        const u = users.get(req.user?.id);
        const perms = u?.orgs?.[orgId] || [];
        const required = Array.isArray(perm) ? perm : perm ? [perm] : [];
        if (!perms.length || (required.length > 0 && !required.some((p) => perms.includes(p)))) {
          res.status(403).json({ error: 'Forbidden' });
          return false;
        }
        return true;
      },
      canUserAccessOrg: async (_db, user, orgId) => Boolean(users.get(user.id)?.orgs?.[orgId]),
      getUserPermissionsForOrg: async (_db, user, orgId) => users.get(user.id)?.orgs?.[orgId] || [],
      recordAuditLog: async (_db, entry) => {
        db.__state.auditLogs.push(entry);
      },
    },
  });

  const server = http.createServer(app);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  try {
    // 1. Server returns canonical redirectUri without exposing META_APP_SECRET
    const cfgRes = await fetch(`${baseUrl}/api/provider-connections/meta-config`, {
      headers: { 'x-test-user': USER_ADMIN, 'X-Organization-Id': ORG_A },
    });
    assert.equal(cfgRes.status, 200);
    const cfgText = await cfgRes.text();
    assert.equal(cfgText.includes(process.env.META_APP_SECRET!), false);
    const cfg = JSON.parse(cfgText);
    assert.equal(cfg.redirectUri, 'https://crm.example.com/api/integrations/meta/callback');

    // 2. Permission check: viewer without integrations.write gets 403 on write routes
    const viewerStart = await fetch(
      `${baseUrl}/api/integrations/meta/whatsapp/oauth/start?organizationId=${ORG_A}`,
      { headers: { 'x-test-user': USER_VIEWER, 'X-Organization-Id': ORG_A } }
    );
    assert.equal(viewerStart.status, 403);

    // Admin can read provider connections
    const adminList = await fetch(`${baseUrl}/api/provider-connections`, {
      headers: { 'x-test-user': USER_ADMIN, 'X-Organization-Id': ORG_A },
    });
    assert.equal(adminList.status, 200);

    // 3. Cross-workspace check: Org B rejected for Org A admin
    const crossOrgStart = await fetch(
      `${baseUrl}/api/integrations/meta/whatsapp/oauth/start?organizationId=${ORG_B}`,
      { headers: { 'x-test-user': USER_ADMIN, 'X-Organization-Id': ORG_B } }
    );
    assert.equal(crossOrgStart.status, 403);

    // 4. Start generates Facebook dialog URL with exact canonical redirect_uri & one-time state
    const startRes = await fetch(
      `${baseUrl}/api/integrations/meta/whatsapp/oauth/start?organizationId=${ORG_A}`,
      { headers: { 'x-test-user': USER_ADMIN, 'X-Organization-Id': ORG_A } }
    );
    assert.equal(startRes.status, 200);
    const start = await startRes.json();
    const authUrl = new URL(start.authorizationUrl);
    assert.equal(authUrl.searchParams.get('redirect_uri'), cfg.redirectUri);
    assert.equal(authUrl.searchParams.get('config_id'), '993793650480476');
    const state = authUrl.searchParams.get('state')!;
    assert.ok(state.startsWith('wa.'));

    // 5. Callback exchanges code with the EXACT same canonical redirect_uri and persists connection
    const cbRes = await fetch(
      `${baseUrl}/api/integrations/meta/callback?code=${encodeURIComponent(SAMPLE_WA_CODE)}&state=${encodeURIComponent(state)}`,
      { redirect: 'manual' }
    );
    assert.equal(cbRes.status, 303);
    const loc = cbRes.headers.get('location')!;
    assert.ok(loc.includes('meta_provider_oauth=connected'));
    assert.ok(loc.includes('provider=whatsapp'));
    assert.equal(tokenExchangeRequests.length, 1);
    assert.equal(tokenExchangeRequests[0].searchParams.get('redirect_uri'), cfg.redirectUri);
    assert.equal(db.__state.connections.length, 1);
    assert.equal(db.__state.whatsappMappings[0].phone_number_id, 'pn_987654');

    // 6. Replaying same state or reusing same single-use code is blocked
    const replayCb = await fetch(
      `${baseUrl}/api/integrations/meta/callback?code=AQB_ANOTHER_CODE_123456&state=${encodeURIComponent(state)}`,
      { redirect: 'manual' }
    );
    assert.equal(replayCb.status, 303);
    assert.ok(replayCb.headers.get('location')!.includes('reason=expired_or_replayed_state'));

    const duplicateCodeRes = await fetch(`${baseUrl}/api/integrations/meta/whatsapp/complete`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-test-user': USER_ADMIN,
        'X-Organization-Id': ORG_A,
      },
      body: JSON.stringify({ code: SAMPLE_WA_CODE, redirectUri: cfg.redirectUri }),
    });
    assert.equal(duplicateCodeRes.status, 409);

    // 7. Mismatched client redirectUri is rejected before calling Meta Graph
    const beforeCalls = tokenExchangeRequests.length;
    const mismatchUriRes = await fetch(`${baseUrl}/api/integrations/meta/whatsapp/complete`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-test-user': USER_ADMIN,
        'X-Organization-Id': ORG_A,
      },
      body: JSON.stringify({
        code: 'AQB_FRESH_CODE_MISMATCH_TEST_1',
        redirectUri: 'https://evil.example.com/callback',
      }),
    });
    assert.equal(mismatchUriRes.status, 400);
    assert.equal(tokenExchangeRequests.length, beforeCalls);

    // 8. Graph OAuthException 100 / subcode 36008 surfaces clean diagnostic without exposing code/secret
    simulateMismatchError = true;
    const rawCode2 = 'AQB_FRESH_CODE_FOR_GRAPH_36008_TEST';
    const graph36008Res = await fetch(`${baseUrl}/api/integrations/meta/whatsapp/complete`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-test-user': USER_ADMIN,
        'X-Organization-Id': ORG_A,
      },
      body: JSON.stringify({ code: rawCode2, redirectUri: cfg.redirectUri }),
    });
    assert.equal(graph36008Res.status, 422);
    const bodyText = await graph36008Res.text();
    const parsedErr = JSON.parse(bodyText);
    assert.equal(parsedErr.code, 'META_REDIRECT_URI_MISMATCH');
    assert.ok(parsedErr.error.includes(cfg.redirectUri));
    assert.equal(bodyText.includes(rawCode2), false);
    assert.equal(bodyText.includes(process.env.META_APP_SECRET!), false);
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
  }
});
