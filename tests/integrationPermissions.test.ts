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
const USER_INTEGRATIONS_MGR = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa6';
const USER_AGENCY_ADMIN = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa7';
const USER_MULTI_ORG = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa8';
const USER_SUSPENDED_ADMIN = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa9';
const USER_DEACTIVATED_STAFF = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa10';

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
    [
      USER_INTEGRATIONS_MGR,
      {
        id: USER_INTEGRATIONS_MGR,
        fullName: 'Org A Integrations Manager',
        email: 'integrations@orga.test',
        avatarInitials: 'IM',
        isPlatformSuperAdmin: false,
      },
    ],
    [
      USER_AGENCY_ADMIN,
      {
        id: USER_AGENCY_ADMIN,
        fullName: 'Org A Agency Admin',
        email: 'agency-admin@orga.test',
        avatarInitials: 'AA',
        isPlatformSuperAdmin: false,
      },
    ],
    [
      USER_MULTI_ORG,
      {
        id: USER_MULTI_ORG,
        fullName: 'Multi Org User',
        email: 'multi@example.test',
        avatarInitials: 'MO',
        isPlatformSuperAdmin: false,
      },
    ],
    [
      USER_SUSPENDED_ADMIN,
      {
        id: USER_SUSPENDED_ADMIN,
        fullName: 'Suspended Admin',
        email: 'suspended@orga.test',
        avatarInitials: 'SA',
        isPlatformSuperAdmin: false,
      },
    ],
    [
      USER_DEACTIVATED_STAFF,
      {
        id: USER_DEACTIVATED_STAFF,
        fullName: 'Deactivated Staff Admin',
        email: 'deactivated@orga.test',
        avatarInitials: 'DA',
        isPlatformSuperAdmin: false,
      },
    ],
  ]);

  const organizations = [
    {
      id: ORG_A,
      name: 'Alpha Organization',
      status: 'active',
      settings: {},
      owner_user_id: USER_CLIENT_OWNER,
      organization_type: 'client',
      deleted_at: null,
    },
    {
      id: ORG_B,
      name: 'Beta Organization',
      status: 'active',
      settings: {},
      owner_user_id: USER_ORG_B_OWNER,
      organization_type: 'client',
      deleted_at: null,
    },
  ];

  const staffProfiles = [
    {
      id: 'staff-deactivated-a',
      organization_id: ORG_A,
      auth_user_id: USER_DEACTIVATED_STAFF,
      employment_status: 'deactivated',
    },
  ];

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
    {
      organization_id: ORG_A,
      user_id: USER_INTEGRATIONS_MGR,
      role_id: 'role-a-integrations-mgr',
      membership_status: 'active',
      role_key: 'integrations_manager',
      permissions: [],
    },
    {
      organization_id: ORG_A,
      user_id: USER_AGENCY_ADMIN,
      role_id: 'role-a-agency-admin',
      membership_status: 'active',
      role_key: 'agency_admin',
      permissions: [],
    },
    {
      organization_id: ORG_A,
      user_id: USER_MULTI_ORG,
      role_id: 'role-a-multi-owner',
      membership_status: 'active',
      role_key: 'org_owner',
      permissions: [],
    },
    {
      organization_id: ORG_B,
      user_id: USER_MULTI_ORG,
      role_id: 'role-b-multi-staff',
      membership_status: 'active',
      role_key: 'client_salesperson',
      permissions: ['crm.read', 'crm.write'],
    },
    {
      organization_id: ORG_A,
      user_id: USER_SUSPENDED_ADMIN,
      role_id: 'role-a-suspended',
      membership_status: 'suspended',
      role_key: 'client_admin',
      permissions: [],
    },
    {
      organization_id: ORG_A,
      user_id: USER_DEACTIVATED_STAFF,
      role_id: 'role-a-deactivated',
      membership_status: 'active',
      role_key: 'client_admin',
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
      if (table === 'organizations') {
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
            const match = organizations.find((o) =>
              Object.entries(filters).every(([k, v]) => (o as any)[k] === v)
            );
            return { data: match ? { ...match } : null, error: null };
          },
        };
      }

      if (table === 'staff_profiles') {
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
            const match = staffProfiles.find((s) =>
              Object.entries(filters).every(([k, v]) => (s as any)[k] === v)
            );
            return { data: match ? { ...match } : null, error: null };
          },
        };
      }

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
          then(resolve: any) {
            const matched = members.filter((m) => Object.entries(filters).every(([k, v]) => (m as any)[k] === v));
            resolve({ data: matched, count: matched.length, error: null });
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

      if (table === 'organization_member_permission_overrides') {
        return {
          select() { return this; },
          eq() { return this; },
          then(resolve: any) { resolve({ data: [], error: null }); },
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
        const filters: Array<(c: any) => boolean> = [];
        return {
          select() {
            return this;
          },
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

      if (
        table === 'provider_oauth_states' ||
        table === 'email_sender_profiles' ||
        table === 'whatsapp_phone_mappings'
      ) {
        return {
          select() {
            return this;
          },
          eq() {
            return this;
          },
          order() {
            return this;
          },
          insert: async (payload: any) => {
            oauthStates.push(payload);
            return { error: null };
          },
          then(resolve: any) {
            resolve({ data: [], error: null });
          },
        };
      }

      const billingTables = new Set([
        'organization_subscriptions', 'subscription_plans', 'platform_settings',
        'organization_usage_counters', 'contacts', 'workflows', 'marketing_campaigns',
        'ad_campaigns', 'programmatic_campaigns', 'business_goals', 'brand_creative_assets',
        'subscription_events', 'invoices', 'organization_ai_credit_wallets',
      ]);
      if (billingTables.has(table)) {
        const rows: any[] = [];
        const filters: Array<(row: any) => boolean> = [];
        let maxRows: number | null = null;
        let orderBy: string | null = null;
        let ascending = true;
        const query: any = {
          select() { return query; },
          eq(col: string, val: any) { filters.push((row) => row[col] === val); return query; },
          neq(col: string, val: any) { filters.push((row) => row[col] !== val); return query; },
          not(col: string, operator: string, val: any) {
            if (operator === 'is' && val === null) filters.push((row) => row[col] !== null && row[col] !== undefined);
            else if (operator === 'eq') filters.push((row) => row[col] !== val);
            return query;
          },
          in(col: string, vals: any[]) { filters.push((row) => vals.includes(row[col])); return query; },
          order(col: string, opts?: { ascending?: boolean }) { orderBy = col; ascending = opts?.ascending !== false; return query; },
          limit(n: number) { maxRows = n; return query; },
          maybeSingle: async () => ({ data: null, error: null }),
          then(resolve: any) {
            let data = rows.filter((row) => filters.every((fn) => fn(row)));
            const count = data.length;
            if (orderBy) data = [...data].sort((a, b) => String(a[orderBy!] ?? '').localeCompare(String(b[orderBy!] ?? '')) * (ascending ? 1 : -1));
            if (maxRows !== null) data = data.slice(0, maxRows);
            resolve({ data, count, error: null });
          },
        };
        return query;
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
      checkMutationAllowed: async () => ({ allowed: true, statusCode: 200 }),
      getBillingSummary: async () => ({ meters: [{ metric: 'ad_accounts', limit: 100 }, { metric: 'social_accounts', limit: 100 }] } as any),
      fetchImpl: fetchMock,
      rateLimit: { windowMs: 60_000, startMax: 50, callbackMax: 50 },
    },
    providerConnections: {
      serviceDb: supabase,
      requireAuth,
      assertOrgAccess,
      canUserAccessOrg: canUserAccessOrganizationDb,
      getUserPermissionsForOrg: getUserPermissionsForOrgDb,
      recordAuditLog: async () => {},
      checkMutationAllowed: async () => ({ allowed: true, statusCode: 200 }),
      getBillingSummary: async () => ({ meters: [{ metric: 'ad_accounts', limit: 100 }, { metric: 'social_accounts', limit: 100 }] } as any),
      fetchImpl: fetchMock,
      stateSecret: 'integration_test_state_secret_123456',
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

test('integrations_manager, agency_admin, multi-org roles, provider connections (Meta Social & WhatsApp), and suspended/deactivated enforcement work securely', async () => {
  const harness = makeIntegrationAuthHarness();
  const baseUrl = await harness.start();
  try {
    // 1. integrations_manager and agency_admin can start Meta Ads, Meta Social & WhatsApp OAuth
    for (const userId of [USER_INTEGRATIONS_MGR, USER_AGENCY_ADMIN]) {
      const adsStart = await fetch(`${baseUrl}/api/integrations/meta/oauth/start?organizationId=${ORG_A}`, {
        headers: {
          Authorization: `Bearer test-user-${userId}`,
          'X-Organization-Id': ORG_A,
        },
      });
      assert.equal(adsStart.status, 200);

      const socialStart = await fetch(
        `${baseUrl}/api/integrations/meta/meta_social/oauth/start?organizationId=${ORG_A}`,
        {
          headers: {
            Authorization: `Bearer test-user-${userId}`,
            'X-Organization-Id': ORG_A,
          },
        }
      );
      assert.equal(socialStart.status, 200);

      const waStart = await fetch(
        `${baseUrl}/api/integrations/meta/whatsapp/oauth/start?organizationId=${ORG_A}`,
        {
          headers: {
            Authorization: `Bearer test-user-${userId}`,
            'X-Organization-Id': ORG_A,
          },
        }
      );
      assert.equal(waStart.status, 200);
    }

    // 2. Multi-org user: org_owner in Org A (allowed) vs client_salesperson in Org B (denied 403)
    const multiAllowed = await fetch(
      `${baseUrl}/api/integrations/meta/meta_social/oauth/start?organizationId=${ORG_A}`,
      {
        headers: {
          Authorization: `Bearer test-user-${USER_MULTI_ORG}`,
          'X-Organization-Id': ORG_A,
        },
      }
    );
    assert.equal(multiAllowed.status, 200);

    const multiDeniedOrgB = await fetch(
      `${baseUrl}/api/integrations/meta/meta_social/oauth/start?organizationId=${ORG_B}`,
      {
        headers: {
          Authorization: `Bearer test-user-${USER_MULTI_ORG}`,
          'X-Organization-Id': ORG_B,
        },
      }
    );
    assert.equal(multiDeniedOrgB.status, 403);

    // 3. Org header / query mismatch rejected with 400 before Meta OAuth start
    const mismatchRes = await fetch(
      `${baseUrl}/api/integrations/meta/meta_social/oauth/start?organizationId=${ORG_B}`,
      {
        headers: {
          Authorization: `Bearer test-user-${USER_CLIENT_OWNER}`,
          'X-Organization-Id': ORG_A,
        },
      }
    );
    assert.equal(mismatchRes.status, 400);

    // 4. Suspended membership & deactivated staff profile are denied even if role_key is client_admin
    for (const blockedUserId of [USER_SUSPENDED_ADMIN, USER_DEACTIVATED_STAFF]) {
      assert.equal(
        await canUserAccessOrganizationDb(harness.supabase, harness.users.get(blockedUserId)!, ORG_A, false),
        false
      );
      const blockedRes = await fetch(
        `${baseUrl}/api/integrations/meta/oauth/start?organizationId=${ORG_A}`,
        {
          headers: {
            Authorization: `Bearer test-user-${blockedUserId}`,
            'X-Organization-Id': ORG_A,
          },
        }
      );
      assert.equal(blockedRes.status, 403);
    }
  } finally {
    await harness.stop();
  }
});
