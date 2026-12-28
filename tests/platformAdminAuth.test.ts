import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createApiApp } from '../server.ts';
import { dbStore } from '../server/dataStore.ts';
import { resolvePlatformAdminAuthorization } from '../server/platformAdminAuth.ts';
import { isDspInternalTeamMember, isPlatformAdminUser } from '../server/trialEngine.ts';

const INTERNAL_ORG_ID = '11111111-1111-4111-8111-111111111111';
const SUSPENDED_INTERNAL_ORG_ID = '22222222-2222-4222-8222-222222222222';
const CLIENT_ORG_ID = '33333333-3333-4333-8333-333333333333';

const SUPER_ADMIN_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const PLATFORM_ADMIN_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const ORDINARY_USER_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const INACTIVE_TEAM_ID = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const DSP_OPS_ID = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const SUSPENDED_USER_ID = 'ffffffff-ffff-4fff-8fff-ffffffffffff';

type MockRecord = Record<string, any>;

interface MockDbState {
  usersByToken: Record<string, { id: string; email: string }>;
  profiles: MockRecord[];
  teamMembers: MockRecord[];
  organizations: MockRecord[];
  memberships: MockRecord[];
  rpcAdminByUser: Record<string, boolean>;
  assuranceByToken: Record<string, 'aal1' | 'aal2'>;
  userClientFailsTeamQuery?: boolean;
}

function createQueryBuilder(rows: MockRecord[]) {
  let filtered = [...rows];
  let isSingle = false;
  const builder: any = {
    select() {
      return builder;
    },
    eq(col: string, val: any) {
      filtered = filtered.filter((r) => r[col] === val);
      return builder;
    },
    neq(col: string, val: any) {
      filtered = filtered.filter((r) => r[col] !== val);
      return builder;
    },
    is(col: string, val: any) {
      filtered = filtered.filter((r) => (val === null ? r[col] == null : r[col] === val));
      return builder;
    },
    in(col: string, vals: any[]) {
      const set = new Set(vals);
      filtered = filtered.filter((r) => set.has(r[col]));
      return builder;
    },
    order() {
      return builder;
    },
    maybeSingle() {
      isSingle = true;
      return Promise.resolve({ data: filtered[0] ?? null, error: null });
    },
    single() {
      isSingle = true;
      return Promise.resolve({
        data: filtered[0] ?? null,
        error: filtered[0] ? null : { message: 'Not found' },
      });
    },
    then(resolve: any, reject: any) {
      return Promise.resolve({
        data: isSingle ? filtered[0] ?? null : filtered,
        error: null,
      }).then(resolve, reject);
    },
  };
  return builder;
}

function createMockSupabasePair(state: MockDbState) {
  const tableRows = (table: string): MockRecord[] => {
    switch (table) {
      case 'user_profiles':
        return state.profiles;
      case 'platform_team_members':
        return state.teamMembers;
      case 'organizations':
        return state.organizations;
      case 'organization_members':
        return state.memberships;
      case 'agency_staff_assignments':
      case 'staff_profiles':
      case 'platform_email_settings':
      case 'platform_provider_secret_references':
        return [];
      default:
        return [];
    }
  };

  const serviceClient = {
    auth: {
      async getUser(token: string) {
        const user = state.usersByToken[token];
        if (!user) return { data: { user: null }, error: { message: 'Invalid token' } };
        return { data: { user: { ...user, user_metadata: {} } }, error: null };
      },
      mfa: {
        async getAuthenticatorAssuranceLevel(token: string) {
          return {
            data: { currentLevel: state.assuranceByToken[token] || 'aal1', nextLevel: 'aal2' },
            error: null,
          };
        },
      },
    },
    from(table: string) {
      return createQueryBuilder(tableRows(table));
    },
    rpc(name: string) {
      if (name === 'is_platform_admin') {
        return Promise.resolve({ data: false, error: null });
      }
      return Promise.resolve({ data: null, error: { message: 'Unknown rpc' } });
    },
  } as unknown as SupabaseClient;

  const userClientFactory = (token: string): SupabaseClient => {
    const authUser = state.usersByToken[token];
    return {
      from(table: string) {
        if (table === 'platform_team_members' && state.userClientFailsTeamQuery) {
          const errBuilder: any = {
            select: () => errBuilder,
            eq: () => errBuilder,
            maybeSingle: () => Promise.resolve({ data: null, error: { message: 'RLS error' } }),
          };
          return errBuilder;
        }
        return createQueryBuilder(tableRows(table));
      },
      rpc(name: string) {
        if (name === 'is_platform_admin') {
          return Promise.resolve({
            data: authUser ? Boolean(state.rpcAdminByUser[authUser.id]) : false,
            error: null,
          });
        }
        return Promise.resolve({ data: null, error: null });
      },
    } as unknown as SupabaseClient;
  };

  return { serviceClient, userClientFactory };
}

function buildBaseState(): MockDbState {
  return {
    usersByToken: {
      'tok-super': { id: SUPER_ADMIN_ID, email: 'super@dsp.test' },
      'tok-platform': { id: PLATFORM_ADMIN_ID, email: 'padmin@dsp.test' },
      'tok-user': { id: ORDINARY_USER_ID, email: 'user@client.test' },
      'tok-inactive': { id: INACTIVE_TEAM_ID, email: 'revoked@dsp.test' },
      'tok-ops': { id: DSP_OPS_ID, email: 'ops@dsp.test' },
      'tok-suspended': { id: SUSPENDED_USER_ID, email: 'suspended@dsp.test' },
    },
    profiles: [
      {
        id: SUPER_ADMIN_ID,
        full_name: 'DSP Super Admin',
        email: 'super@dsp.test',
        avatar_initials: 'SA',
        status: 'active',
        is_platform_super_admin: true,
        platform_role: 'super_admin',
      },
      {
        id: PLATFORM_ADMIN_ID,
        full_name: 'DSP Platform Admin',
        email: 'padmin@dsp.test',
        avatar_initials: 'PA',
        status: 'active',
        is_platform_super_admin: false,
        platform_role: 'customer',
      },
      {
        id: ORDINARY_USER_ID,
        full_name: 'Client User',
        email: 'user@client.test',
        avatar_initials: 'CU',
        status: 'active',
        is_platform_super_admin: false,
        platform_role: 'customer',
      },
      {
        id: INACTIVE_TEAM_ID,
        full_name: 'Revoked Admin',
        email: 'revoked@dsp.test',
        avatar_initials: 'RA',
        status: 'active',
        // Deliberately stale flag on user_profiles to verify inactive team row overrides it.
        is_platform_super_admin: true,
        platform_role: 'platform_admin',
      },
      {
        id: DSP_OPS_ID,
        full_name: 'DSP Ops Member',
        email: 'ops@dsp.test',
        avatar_initials: 'DO',
        status: 'active',
        is_platform_super_admin: false,
        platform_role: 'dsp_team',
      },
      {
        id: SUSPENDED_USER_ID,
        full_name: 'Suspended Admin',
        email: 'suspended@dsp.test',
        avatar_initials: 'SU',
        status: 'suspended',
        is_platform_super_admin: true,
        platform_role: 'super_admin',
      },
    ],
    teamMembers: [
      { user_id: PLATFORM_ADMIN_ID, platform_role: 'platform_admin', is_active: true },
      { user_id: INACTIVE_TEAM_ID, platform_role: 'platform_admin', is_active: false },
      { user_id: DSP_OPS_ID, platform_role: 'dsp_operations', is_active: true },
    ],
    organizations: [
      { id: INTERNAL_ORG_ID, name: 'DSP CRM', slug: 'dsp-crm-agency', organization_type: 'internal', status: 'active', owner_user_id: SUPER_ADMIN_ID, deleted_at: null, settings: {} },
      { id: SUSPENDED_INTERNAL_ORG_ID, name: 'Suspended Internal', slug: 'dsp-old', organization_type: 'internal', status: 'suspended', owner_user_id: SUPER_ADMIN_ID, deleted_at: null, settings: {} },
      { id: CLIENT_ORG_ID, name: 'Client Co', slug: 'client-co', organization_type: 'client', status: 'active', owner_user_id: ORDINARY_USER_ID, deleted_at: null, settings: {} },
    ],
    memberships: [
      { organization_id: INTERNAL_ORG_ID, user_id: SUPER_ADMIN_ID, membership_status: 'active' },
      { organization_id: SUSPENDED_INTERNAL_ORG_ID, user_id: SUPER_ADMIN_ID, membership_status: 'active' },
      { organization_id: CLIENT_ORG_ID, user_id: SUPER_ADMIN_ID, membership_status: 'active' },
      { organization_id: INTERNAL_ORG_ID, user_id: PLATFORM_ADMIN_ID, membership_status: 'active' },
      { organization_id: INTERNAL_ORG_ID, user_id: ORDINARY_USER_ID, membership_status: 'active' },
      { organization_id: INTERNAL_ORG_ID, user_id: INACTIVE_TEAM_ID, membership_status: 'active' },
      { organization_id: INTERNAL_ORG_ID, user_id: DSP_OPS_ID, membership_status: 'active' },
      { organization_id: INTERNAL_ORG_ID, user_id: SUSPENDED_USER_ID, membership_status: 'active' },
    ],
    rpcAdminByUser: {
      [SUPER_ADMIN_ID]: true,
      [INACTIVE_TEAM_ID]: true, // stale RPC response should still be overridden by is_active=false
    },
    assuranceByToken: {
      'tok-super': 'aal2',
      'tok-platform': 'aal2',
    },
    userClientFailsTeamQuery: true, // forces service-role fallback for platform_team_members
  };
}

test('resolvePlatformAdminAuthorization handles all role and revocation states accurately', () => {
  assert.deepEqual(
    resolvePlatformAdminAuthorization({
      profile: { status: 'active', is_platform_super_admin: true, platform_role: 'super_admin' },
      teamMember: null,
    }),
    {
      isPlatformAdmin: true,
      isSuperAdmin: true,
      isDspInternalTeam: true,
      platformRole: 'super_admin',
      deniedReason: null,
    }
  );

  assert.deepEqual(
    resolvePlatformAdminAuthorization({
      profile: { status: 'active', is_platform_super_admin: false, platform_role: 'customer' },
      teamMember: { platform_role: 'platform_admin', is_active: true },
    }),
    {
      isPlatformAdmin: true,
      isSuperAdmin: false,
      isDspInternalTeam: true,
      platformRole: 'platform_admin',
      deniedReason: null,
    }
  );

  assert.equal(
    resolvePlatformAdminAuthorization({
      profile: { status: 'active', is_platform_super_admin: false, platform_role: 'customer' },
      teamMember: null,
    }).isPlatformAdmin,
    false
  );

  const revoked = resolvePlatformAdminAuthorization({
    profile: { status: 'active', is_platform_super_admin: true, platform_role: 'super_admin' },
    teamMember: { platform_role: 'super_admin', is_active: false },
    rpcIsPlatformAdmin: true,
  });
  assert.equal(revoked.isPlatformAdmin, false);
  assert.equal(revoked.isSuperAdmin, false);
  assert.equal(revoked.isDspInternalTeam, false);
  assert.equal(revoked.deniedReason, 'revoked_team_member');

  const suspended = resolvePlatformAdminAuthorization({
    profile: { status: 'suspended', is_platform_super_admin: true, platform_role: 'super_admin' },
    teamMember: { platform_role: 'super_admin', is_active: true },
    rpcIsPlatformAdmin: true,
  });
  assert.equal(suspended.isPlatformAdmin, false);
  assert.equal(suspended.deniedReason, 'inactive_profile');

  const ops = resolvePlatformAdminAuthorization({
    profile: { status: 'active', is_platform_super_admin: false, platform_role: 'dsp_team' },
    teamMember: { platform_role: 'dsp_operations', is_active: true },
  });
  assert.equal(ops.isPlatformAdmin, false);
  assert.equal(ops.isDspInternalTeam, true);
  assert.equal(ops.platformRole, 'dsp_operations');
});

test('local fallback isPlatformAdminUser and isDspInternalTeamMember respect inactive revocation', () => {
  const prev = [...dbStore.platformTeamMembers];
  try {
    dbStore.platformTeamMembers.splice(0, dbStore.platformTeamMembers.length, {
      id: 'ptm-revoked-test',
      userId: 'user-revoked-local',
      fullName: 'Revoked Local',
      email: 'revoked-local@dsp.test',
      avatarInitials: 'RL',
      platformRole: 'super_admin',
      department: 'DSP',
      isActive: false,
      grantedBy: '',
      grantedAt: new Date().toISOString(),
    });
    assert.equal(isPlatformAdminUser('user-revoked-local', true), false);
    assert.equal(isDspInternalTeamMember('user-revoked-local', true), false);
    assert.equal(isPlatformAdminUser('user-super-local', true), true);
  } finally {
    dbStore.platformTeamMembers.splice(0, dbStore.platformTeamMembers.length, ...prev);
  }
});

test('platform admin endpoints enforce consistent authentication, roles, revocation, and internal workspace scope', async () => {
  const state = buildBaseState();
  const { serviceClient, userClientFactory } = createMockSupabasePair(state);
  const app = createApiApp({
    platformAuth: {
      supabaseClient: serviceClient,
      userClientFactory,
    },
  });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const call = (path: string, method: string, token?: string, orgId?: string) => {
    const headers: Record<string, string> = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    if (orgId) headers['X-Organization-Id'] = orgId;
    return fetch(`${baseUrl}${path}`, { method, headers });
  };

  try {
    // Public health endpoints must not disclose provider, model or infrastructure configuration.
    const healthResponse = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthResponse.status, 200);
    const healthPayload = await healthResponse.json() as Record<string, unknown>;
    assert.deepEqual(Object.keys(healthPayload).sort(), ['product', 'status']);
    assert.equal(healthPayload.status, 'ok');

    const authStatusResponse = await fetch(`${baseUrl}/api/auth/status`);
    assert.equal(authStatusResponse.status, 200);
    const authStatusPayload = await authStatusResponse.json() as Record<string, unknown>;
    assert.deepEqual(Object.keys(authStatusPayload), ['adminClaimed']);

    // 1. Unauthenticated requests -> 401
    for (const [method, path] of [
      ['POST', '/api/platform-admin/r2-diagnostics'],
      ['POST', '/api/platform-admin/storage-diagnostics'],
      ['GET', '/api/platform-admin/bootstrap'],
      ['GET', '/api/platform-admin/email-provider'],
    ] as const) {
      const unauth = await call(path, method);
      assert.equal(unauth.status, 401, `${method} ${path} must return 401 without token`);
    }

    // Invalid token -> 401
    const badTok = await call('/api/platform-admin/r2-diagnostics', 'POST', 'invalid-tok', INTERNAL_ORG_ID);
    assert.equal(badTok.status, 401);
    const badStorageDiagTok = await call('/api/platform-admin/storage-diagnostics', 'POST', 'invalid-tok', INTERNAL_ORG_ID);
    assert.equal(badStorageDiagTok.status, 401);

    // Platform admin credentials alone are insufficient: AAL1 is denied.
    state.assuranceByToken['tok-super'] = 'aal1';
    const aal1Diag = await call('/api/platform-admin/r2-diagnostics', 'POST', 'tok-super', INTERNAL_ORG_ID);
    assert.equal(aal1Diag.status, 403);
    assert.equal((await aal1Diag.json()).code, 'PLATFORM_ADMIN_MFA_REQUIRED');

    // A verified AAL2 administrator session with active internal workspace is allowed.
    state.assuranceByToken['tok-super'] = 'aal2';
    const superDiag = await call('/api/platform-admin/r2-diagnostics', 'POST', 'tok-super', INTERNAL_ORG_ID);
    assert.equal(superDiag.status, 200);
    const superEmail = await call('/api/platform-admin/email-provider', 'GET', 'tok-super', INTERNAL_ORG_ID);
    assert.equal(superEmail.status, 200);

    // 3. Valid Super Admin missing X-Organization-Id (or using client/suspended org) -> 403
    const missingOrg = await call('/api/platform-admin/r2-diagnostics', 'POST', 'tok-super');
    assert.equal(missingOrg.status, 403);
    assert.match((await missingOrg.json()).error, /internal DSP CRM workspace/i);

    const nonUuidOrg = await call('/api/platform-admin/bootstrap', 'GET', 'tok-super', 'org-dsp');
    assert.equal(nonUuidOrg.status, 403);

    const clientOrg = await call('/api/platform-admin/r2-diagnostics', 'POST', 'tok-super', CLIENT_ORG_ID);
    assert.equal(clientOrg.status, 403);

    const suspendedOrg = await call('/api/platform-admin/r2-diagnostics', 'POST', 'tok-super', SUSPENDED_INTERNAL_ORG_ID);
    assert.equal(suspendedOrg.status, 403);

    // 4. Valid Platform Admin via platform_team_members (even when userClient team query fails -> service fallback)
    state.assuranceByToken['tok-platform'] = 'aal1';
    const padminAal1 = await call('/api/platform-admin/r2-diagnostics', 'POST', 'tok-platform', INTERNAL_ORG_ID);
    assert.equal(padminAal1.status, 403);
    assert.equal((await padminAal1.json()).code, 'PLATFORM_ADMIN_MFA_REQUIRED');
    state.assuranceByToken['tok-platform'] = 'aal2';
    const padminDiag = await call('/api/platform-admin/r2-diagnostics', 'POST', 'tok-platform', INTERNAL_ORG_ID);
    assert.equal(padminDiag.status, 200);
    const padminEmail = await call('/api/platform-admin/email-provider', 'GET', 'tok-platform', INTERNAL_ORG_ID);
    assert.equal(padminEmail.status, 200);

    // 5. Ordinary user denied -> 403 across all endpoints
    for (const [method, path] of [
      ['POST', '/api/platform-admin/r2-diagnostics'],
      ['POST', '/api/platform-admin/storage-diagnostics'],
      ['GET', '/api/platform-admin/bootstrap'],
      ['GET', '/api/platform-admin/email-provider'],
    ] as const) {
      const res = await call(path, method, 'tok-user', INTERNAL_ORG_ID);
      assert.equal(res.status, 403, `ordinary user must get 403 on ${method} ${path}`);
    }

    // 6. Inactive team member denied -> 403 even with stale profile/RPC flags
    for (const [method, path] of [
      ['POST', '/api/platform-admin/r2-diagnostics'],
      ['POST', '/api/platform-admin/storage-diagnostics'],
      ['GET', '/api/platform-admin/bootstrap'],
      ['GET', '/api/platform-admin/email-provider'],
    ] as const) {
      const res = await call(path, method, 'tok-inactive', INTERNAL_ORG_ID);
      assert.equal(res.status, 403, `inactive team member must get 403 on ${method} ${path}`);
    }

    // 7. Non-admin DSP internal team member (dsp_operations) denied -> 403
    const opsRes = await call('/api/platform-admin/r2-diagnostics', 'POST', 'tok-ops', INTERNAL_ORG_ID);
    assert.equal(opsRes.status, 403);

    // 8. Suspended profile denied -> 403 even with super_admin flags
    const suspRes = await call('/api/platform-admin/r2-diagnostics', 'POST', 'tok-suspended', INTERNAL_ORG_ID);
    assert.equal(suspRes.status, 403);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
