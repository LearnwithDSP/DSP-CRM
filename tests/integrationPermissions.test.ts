import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import test from 'node:test';

process.env.NODE_ENV = 'test';

import { createApiApp } from '../server.ts';
import {
  ROLE_PERMISSIONS,
  resolveRolePermissions,
} from '../server/dataStore.ts';
import {
  canUserAccessOrganizationDb,
  getUserPermissionsForOrgDb,
} from '../server/supabaseRepo.ts';
import type { UserProfile } from '../src/types/dspSmart.ts';

const ORG_A = '11111111-1111-4111-8111-111111111111';
const ORG_B = '22222222-2222-4222-8222-222222222222';

const USER_CLIENT_OWNER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
const USER_CLIENT_ADMIN = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2';
const USER_ORG_ADMIN_STALE_PERMS = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3';
const USER_CLIENT_SALESPERSON = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4';
const USER_CLIENT_VIEWER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa5';
const USER_ORG_B_OWNER = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1';

interface MockMemberRecord {
  organization_id: string;
  user_id: string;
  role_id: string;
  membership_status: 'active' | 'invited' | 'suspended';
  role_key: string;
  permissions: string[];
}

function createPermissionTestDb() {
  const users = new Map<string, UserProfile>([
    [
      USER_CLIENT_OWNER,
      {
        id: USER_CLIENT_OWNER,
        fullName: 'Org A Client Owner',
        email: 'owner@orga.test',
        avatarInitials: 'CO',
        isPlatformSuperAdmin: false,
      },
    ],
    [
      USER_CLIENT_ADMIN,
      {
        id: USER_CLIENT_ADMIN,
        fullName: 'Org A Client Admin',
        email: 'admin@orga.test',
        avatarInitials: 'CA',
        isPlatformSuperAdmin: false,
      },
    ],
    [
      USER_ORG_ADMIN_STALE_PERMS,
      {
        id: USER_ORG_ADMIN_STALE_PERMS,
        fullName: 'Org A Legacy Admin',
        email: 'legacy-admin@orga.test',
        avatarInitials: 'LA',
        isPlatformSuperAdmin: false,
      },
    ],
    [
      USER_CLIENT_SALESPERSON,
      {
        id: USER_CLIENT_SALESPERSON,
        fullName: 'Org A Salesperson',
        email: 'sales@orga.test',
        avatarInitials: 'SP',
        isPlatformSuperAdmin: false,
      },
    ],
    [
      USER_CLIENT_VIEWER,
      {
        id: USER_CLIENT_VIEWER,
        fullName: 'Org A Viewer',
        email: 'viewer@orga.test',
        avatarInitials: 'VW',
        isPlatformSuperAdmin: false,
      },
    ],
    [
      USER_ORG_B_OWNER,
      {
        id: USER_ORG_B_OWNER,
        fullName: 'Org B Owner',
        email: 'owner@orgb.test',
        avatarInitials: 'BO',
        isPlatformSuperAdmin: false,
      },
    ],
  ]);

  const members: MockMemberRecord[] = [
    {
      organization_id: ORG_A,
      user_id: USER_CLIENT_OWNER,
      role_id: 'role-a-client-owner',
      membership_status: 'active',
      role_key: 'client_owner',
      permissions: [], // tests fallback when organization_permissions is empty
    },
    {
      organization_id: ORG_A,
      user_id: USER_CLIENT_ADMIN,
      role_id: 'role-a-client-admin',
      membership_status: 'active',
      role_key: 'client_admin',
      permissions: [], // tests fallback when organization_permissions is empty
    },
    {
      organization_id: ORG_A,
      user_id: USER_ORG_ADMIN_STALE_PERMS,
      role_id: 'role-a-org-admin-stale',
      membership_status: 'active',
      role_key: 'org_admin',
      // Simulates pre-existing DB rows seeded before integrations.* were added
      permissions: ['crm.read', 'crm.write', 'org.manage', 'team.manage'],
    },
    {
      organization_id: ORG_A,
      user_id: USER_CLIENT_SALESPERSON,
      role_id: 'role-a-salesperson',
      membership_status: 'active',
      role_key: 'client_salesperson',
      permissions: ['crm.read', 'crm.write', 'inbox.read', 'inbox.write', 'ai.use'],
    },
    {
      organization_id: ORG_A,
      user_id: USER_CLIENT_VIEWER,
      role_id: 'role-a-viewer',
      membership_status: 'active',
      role_key: 'client_viewer',
      permissions: [], // empty fallback for restricted viewer role
    },
    {
      organization_id: ORG_B,
      user_id: USER_ORG_B_OWNER,
      role_id: 'role-b-client-owner',
      membership_status: 'active',
      role_key: 'client_owner',
      permissions: [],
    },
  ];

const CONN_META_A = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc1';

  const oauthStates: any[] = [];
  const auditLogs: any[] = [];
  const connections = [
    {
      id: CONN_META_A,
      organization_id: ORG_A,
      provider_key: 'meta_ads',
      category: 'advertising',
      status: 'connected',
      external_account_id: '100200300400',
      account_label: 'Org A Primary Ad Account',
      vault_secret_id: 'vault-secret-a',
    },
  ];

  const supabase: any = {
    from(table: string) {
      if (table === 'organization_members') {
        const filters: Record<string, any> = {};
        return {
          select() {
            return this;
          },
          eq(col: string, val: any) {
            filters[col] = val;
            return this;
          },
          maybeSingle: async () => {
            const match = members.find(
              (m) =>
                (!filters.organization_id || m.organization_id === filters.organization_id) &&
                (!filters.user_id || m.user_id === filters.user_id) &&
                (!filters.membership_status || m.membership_status === filters.membership_status)
            );
            if (!match) return { data: null, error: null };
            return {
              data: {
                id: `mem-${match.user_id}`,
                role_id: match.role_id,
                organization_roles: { role_key: match.role_key },
              },
              error: null,
            };
          },
        };
      }

      if (table === 'organization_permissions') {
        const filters: Record<string, any> = {};
        return {
          select() {
            return this;
          },
          eq(col: string, val: any) {
            filters[col] = val;
            return this;
          },
          then(resolve: any) {
            const match = members.find((m) => m.role_id === filters.role_id);
            const rows = (match?.permissions || []).map((permission_key) => ({ permission_key }));
            resolve({ data: rows, error: null });
          },
        };
      }

      if (table === 'agency_staff_assignments' || table === 'admin_workspace_access_logs') {
        return {
          select() {
            return this;
          },
          eq() {
            return this;
          },
          is() {
            return this;
          },
          gt() {
            return this;
          },
          maybeSingle: async () => ({ data: null, error: null }),
        };
      }

      if (table === 'meta_oauth_states') {
        return {
          insert: async (payload: any) => {
            oauthStates.push(payload);
            return { error: null };
          },
        };
      }

      if (table === 'integration_connections') {
        const filters: Record<string, any> = {};
        return {
          select() {
            return this;
          },
          eq(col: string, val: any) {
            filters[col] = val;
            return this;
          },
          maybeSingle: async () => {
            const match = connections.find((c) =>
              Object.entries(filters).every(([k, v]) => (c as any)[k] === v)
            );
            return { data: match ? { ...match } : null, error: null };
          },
          update(patch: any) {
            const updateFilters: Record<string, any> = {};
            const chain: any = {
              eq(col: string, val: any) {
                updateFilters[col] = val;
                return chain;
              },
              then(resolve: any) {
                for (const c of connections) {
                  if (Object.entries(updateFilters).every(([k, v]) => (c as any)[k] === v)) {
                    Object.assign(c, patch);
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

      throw new Error(`Unexpected table query: ${table}`);
    },
    rpc: async (fn: string, args: Record<string, any>) => {
      if (fn === 'get_meta_access_token') {
        if (args.p_connection_id === CONN_META_A) {
          return { data: 'EAAB_TEST_META_TOKEN_ORG_A', error: null };
        }
        return { data: null, error: { message: 'Meta credential unavailable' } };
      }
      throw new Error(`Unexpected RPC call: ${fn}`);
    },
  };

  return { supabase, users, members, oauthStates, connections, auditLogs };
}

function makeIntegrationAuthHarness() {
  process.env.SUPABASE_URL = 'https://example-project.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'sb_service_role_valid_test_key_0123456789abcdef';
  process.env.APP_URL = 'https://dsp-crm-theta.vercel.app';
  process.env.META_APP_ID = '2113773429266153';
  process.env.META_APP_SECRET = 'meta_test_secret_1234567890';
  process.env.META_REDIRECT_URI = 'https://dsp-crm-theta.vercel.app/api/meta/oauth/callback';
  process.env.META_LOGIN_CONFIG_ID = '1146949838314086';
  process.env.META_GRAPH_API_VERSION = 'v21.0';

  const { supabase, users, oauthStates, connections } = createPermissionTestDb();

  const requireAuth = (req: any, res: any, next: any) => {
    const auth = req.headers.authorization || '';
    const userId = auth.startsWith('Bearer test-user-') ? auth.slice('Bearer test-user-'.length).trim() : '';
    const user = users.get(userId);
    if (!user) {
      return res.status(401).json({ error: 'Authentication required.' });
    }
    req.user = user;
    next();
  };

  const assertOrgAccess = async (
    req: any,
    res: any,
    orgId: string,
    requiredPerm?: string | string[]
  ) => {
    const user: UserProfile | undefined = req.user;
    if (!user) {
      res.status(401).json({ error: 'Authentication required.' });
      return false;
    }
    const allowed = await canUserAccessOrganizationDb(supabase, user, orgId, false);
    if (!allowed) {
      res.status(403).json({
        error: 'Access denied: you are not an active member or assigned agency staff for this workspace.',
      });
      return false;
    }
    const requiredList = Array.isArray(requiredPerm)
      ? requiredPerm
      : requiredPerm
      ? [requiredPerm]
      : [];
    if (requiredList.length > 0) {
      const perms = await getUserPermissionsForOrgDb(supabase, user, orgId, false);
      if (!perms.includes('*') && !requiredList.some((p) => perms.includes(p))) {
        res.status(403).json({
          error: `Permission denied: missing "${requiredList.join(' or ')}" authorization.`,
        });
        return false;
      }
    }
    return true;
  };

  const fetchMock: typeof fetch = (async (input: any) => {
    const url = new URL(typeof input === 'string' ? input : input.toString());
    if (url.pathname.endsWith('/act_100200300400')) {
      return new Response(
        JSON.stringify({
          id: 'act_100200300400',
          account_id: '100200300400',
          name: 'Org A Primary Ad Account',
          currency: 'NGN',
          timezone_name: 'Africa/Lagos',
          account_status: 1,
        }),
        { status: 200 }
      );
    }
    return new Response(JSON.stringify({ error: { message: 'Unhandled mock URL' } }), { status: 404 });
  }) as typeof fetch;

  const app = createApiApp({
    metaOAuth: {
      serviceDb: supabase,
      requireAuth,
      assertOrgAccess,
      canUserAccessOrg: canUserAccessOrganizationDb,
      getUserPermissionsForOrg: getUserPermissionsForOrgDb,
      recordAuditLog: async () => {},
      fetchImpl: fetchMock,
      rateLimit: { windowMs: 60_000, startMax: 50, callbackMax: 50 },
    },
  });

  const server = http.createServer(app);
  return {
    supabase,
    users,
    oauthStates,
    connections,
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

test('ROLE_PERMISSIONS and resolveRolePermissions grant integrations.read and integrations.write to client_owner and client_admin without elevating restricted roles', () => {
  for (const role of ['client_owner', 'client_admin'] as const) {
    assert.ok(ROLE_PERMISSIONS[role].includes('integrations.read'), `${role} must include integrations.read`);
    assert.ok(ROLE_PERMISSIONS[role].includes('integrations.write'), `${role} must include integrations.write`);
    assert.ok(ROLE_PERMISSIONS[role].includes('crm.read'), `${role} must include crm.read`);
    assert.ok(ROLE_PERMISSIONS[role].includes('crm.write'), `${role} must include crm.write`);
  }

  for (const mappedAdminRole of ['org_owner', 'org_admin', 'client_owner', 'client_admin']) {
    const perms = resolveRolePermissions(mappedAdminRole);
    assert.ok(perms.includes('integrations.read'), `${mappedAdminRole} must resolve integrations.read`);
    assert.ok(perms.includes('integrations.write'), `${mappedAdminRole} must resolve integrations.write`);
  }

  for (const restrictedRole of ['client_viewer', 'client_salesperson', 'viewer', 'analyst', 'unknown_role']) {
    const perms = resolveRolePermissions(restrictedRole);
    assert.ok(!perms.includes('integrations.write'), `${restrictedRole} must NOT resolve integrations.write`);
    assert.ok(!perms.includes('*'), `${restrictedRole} must NOT resolve wildcard permissions`);
  }
});

test('client_owner and client_admin access CRM and integration write endpoints without integrations.write denial (empty fallback and legacy org_admin rows)', async () => {
  const harness = makeIntegrationAuthHarness();
  const baseUrl = await harness.start();
  try {
    // 1. client_owner permissions & Meta integration write routes
    const ownerUser = harness.users.get(USER_CLIENT_OWNER)!;
    const ownerPerms = await getUserPermissionsForOrgDb(harness.supabase, ownerUser, ORG_A, false);
    assert.ok(ownerPerms.includes('crm.read'));
    assert.ok(ownerPerms.includes('crm.write'));
    assert.ok(ownerPerms.includes('integrations.read'));
    assert.ok(ownerPerms.includes('integrations.write'));

    const ownerStart = await fetch(`${baseUrl}/api/integrations/meta/oauth/start?organizationId=${ORG_A}`, {
      headers: {
        Authorization: `Bearer test-user-${USER_CLIENT_OWNER}`,
        'X-Organization-Id': ORG_A,
      },
    });
    assert.equal(ownerStart.status, 200);

    const ownerSelect = await fetch(`${baseUrl}/api/integrations/meta/ad-accounts/select`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer test-user-${USER_CLIENT_OWNER}`,
        'X-Organization-Id': ORG_A,
      },
      body: JSON.stringify({ accountId: '100200300400' }),
    });
    assert.equal(ownerSelect.status, 200);

    // 2. client_admin permissions & Meta integration write routes
    const adminUser = harness.users.get(USER_CLIENT_ADMIN)!;
    const adminPerms = await getUserPermissionsForOrgDb(harness.supabase, adminUser, ORG_A, false);
    assert.ok(adminPerms.includes('crm.read'));
    assert.ok(adminPerms.includes('crm.write'));
    assert.ok(adminPerms.includes('integrations.read'));
    assert.ok(adminPerms.includes('integrations.write'));

    const adminStart = await fetch(`${baseUrl}/api/integrations/meta/oauth/start?organizationId=${ORG_A}`, {
      headers: {
        Authorization: `Bearer test-user-${USER_CLIENT_ADMIN}`,
        'X-Organization-Id': ORG_A,
      },
    });
    assert.equal(adminStart.status, 200);

    const adminSelect = await fetch(`${baseUrl}/api/integrations/meta/ad-accounts/select`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer test-user-${USER_CLIENT_ADMIN}`,
        'X-Organization-Id': ORG_A,
      },
      body: JSON.stringify({ accountId: '100200300400' }),
    });
    assert.equal(adminSelect.status, 200);

    // 3. Pre-existing org_admin whose organization_permissions lacked integrations.* still receives integrations.write
    const legacyAdminUser = harness.users.get(USER_ORG_ADMIN_STALE_PERMS)!;
    const legacyAdminPerms = await getUserPermissionsForOrgDb(
      harness.supabase,
      legacyAdminUser,
      ORG_A,
      false
    );
    assert.ok(legacyAdminPerms.includes('integrations.read'));
    assert.ok(legacyAdminPerms.includes('integrations.write'));

    const legacyAdminStart = await fetch(
      `${baseUrl}/api/integrations/meta/oauth/start?organizationId=${ORG_A}`,
      {
        headers: {
          Authorization: `Bearer test-user-${USER_ORG_ADMIN_STALE_PERMS}`,
          'X-Organization-Id': ORG_A,
        },
      }
    );
    assert.equal(legacyAdminStart.status, 200);
  } finally {
    await harness.stop();
  }
});

test('Restricted org users without integrations.write remain denied on integration write operations', async () => {
  const harness = makeIntegrationAuthHarness();
  const baseUrl = await harness.start();
  try {
    for (const restrictedId of [USER_CLIENT_SALESPERSON, USER_CLIENT_VIEWER]) {
      const user = harness.users.get(restrictedId)!;
      const perms = await getUserPermissionsForOrgDb(harness.supabase, user, ORG_A, false);
      assert.ok(!perms.includes('integrations.write'), `${restrictedId} must not have integrations.write`);

      const startRes = await fetch(`${baseUrl}/api/integrations/meta/oauth/start?organizationId=${ORG_A}`, {
        headers: {
          Authorization: `Bearer test-user-${restrictedId}`,
          'X-Organization-Id': ORG_A,
        },
      });
      assert.equal(startRes.status, 403);
      const startJson = (await startRes.json()) as { error: string };
      assert.equal(startJson.error, 'Permission denied: missing "integrations.write" authorization.');

      const selectRes = await fetch(`${baseUrl}/api/integrations/meta/ad-accounts/select`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer test-user-${restrictedId}`,
          'X-Organization-Id': ORG_A,
        },
        body: JSON.stringify({ accountId: '100200300400' }),
      });
      assert.equal(selectRes.status, 403);
      const selectJson = (await selectRes.json()) as { error: string };
      assert.equal(selectJson.error, 'Permission denied: missing "integrations.write" authorization.');
    }
  } finally {
    await harness.stop();
  }
});

test('Tenant isolation blocks Org A client_owner/client_admin from Org B integrations and vice versa', async () => {
  const harness = makeIntegrationAuthHarness();
  const baseUrl = await harness.start();
  try {
    // Org A client_owner cannot access or write Org B integrations
    const ownerA = harness.users.get(USER_CLIENT_OWNER)!;
    assert.equal(await canUserAccessOrganizationDb(harness.supabase, ownerA, ORG_B, false), false);
    assert.deepEqual(await getUserPermissionsForOrgDb(harness.supabase, ownerA, ORG_B, false), []);

    const crossTenantStart = await fetch(
      `${baseUrl}/api/integrations/meta/oauth/start?organizationId=${ORG_B}`,
      {
        headers: {
          Authorization: `Bearer test-user-${USER_CLIENT_OWNER}`,
          'X-Organization-Id': ORG_B,
        },
      }
    );
    assert.equal(crossTenantStart.status, 403);

    // Org B client_owner cannot access or write Org A integrations
    const ownerB = harness.users.get(USER_ORG_B_OWNER)!;
    assert.equal(await canUserAccessOrganizationDb(harness.supabase, ownerB, ORG_A, false), false);
    assert.deepEqual(await getUserPermissionsForOrgDb(harness.supabase, ownerB, ORG_A, false), []);

    const reverseCrossTenantStart = await fetch(
      `${baseUrl}/api/integrations/meta/oauth/start?organizationId=${ORG_A}`,
      {
        headers: {
          Authorization: `Bearer test-user-${USER_ORG_B_OWNER}`,
          'X-Organization-Id': ORG_A,
        },
      }
    );
    assert.equal(reverseCrossTenantStart.status, 403);

    const reverseCrossTenantSelect = await fetch(`${baseUrl}/api/integrations/meta/ad-accounts/select`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer test-user-${USER_ORG_B_OWNER}`,
        'X-Organization-Id': ORG_A,
      },
      body: JSON.stringify({ accountId: '100200300400' }),
    });
    assert.equal(reverseCrossTenantSelect.status, 403);
  } finally {
    await harness.stop();
  }
});
