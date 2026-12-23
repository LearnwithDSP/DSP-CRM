import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import test from 'node:test';

process.env.NODE_ENV = 'test';

import { createApiApp } from '../server.ts';
import { ensureClientWorkspaceOnSignupDb } from '../server/supabaseRepo.ts';
import type { UserProfile } from '../src/types/dspSmart.ts';

const ORG_A = '11111111-1111-4111-8111-111111111111';
const ORG_B = '22222222-2222-4222-8222-222222222222';

const USER_OWNER_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
const USER_LINKED_STAFF_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2';
const USER_MISSING_STAFF_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3';
const USER_UNLINKED_MATCH_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4';
const USER_DEACTIVATED_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa5';
const USER_MULTI_ORG = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa6';
const USER_OWNER_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1';
const USER_UNAUTHORIZED_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa7';
const USER_BEYOND_200 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaa205';

function createStaffVisibilityHarness(options?: { failStaffQuery?: boolean }) {
  const authUsers: any[] = [
    { id: USER_OWNER_A, email: 'owner@alpha.test', user_metadata: { full_name: 'Alpha Owner' } },
    { id: USER_LINKED_STAFF_A, email: 'linked@alpha.test', user_metadata: { full_name: 'Linked Staff' } },
    { id: USER_MISSING_STAFF_A, email: 'missing.staff@alpha.test', user_metadata: { full_name: 'Missing Staff' } },
    { id: USER_UNLINKED_MATCH_A, email: 'unlinked@alpha.test', user_metadata: { full_name: 'Unlinked Match' } },
    { id: USER_DEACTIVATED_A, email: 'former@alpha.test', user_metadata: { full_name: 'Former Staff' } },
    { id: USER_MULTI_ORG, email: 'shared@agency.test', user_metadata: { full_name: 'Shared Lead' } },
    { id: USER_OWNER_B, email: 'owner@beta.test', user_metadata: { full_name: 'Beta Owner' } },
    ...Array.from({ length: 205 }, (_, i) => ({
      id: `cccccccc-0000-4000-8000-${String(i + 1).padStart(12, '0')}`,
      email: `bulk.${i + 1}@example.test`,
      user_metadata: { full_name: `Bulk ${i + 1}` },
    })),
    { id: USER_BEYOND_200, email: 'page2.user@alpha.test', user_metadata: { full_name: 'Page Two' } },
  ];

  const tables: Record<string, any[]> = {
    organizations: [
      { id: ORG_A, name: 'Alpha Org', slug: 'alpha-org', status: 'active', owner_user_id: USER_OWNER_A },
      { id: ORG_B, name: 'Beta Org', slug: 'beta-org', status: 'active', owner_user_id: USER_OWNER_B },
    ],
    organization_roles: [
      { id: 'role-a-owner', organization_id: ORG_A, role_key: 'client_owner', name: 'Owner' },
      { id: 'role-a-admin', organization_id: ORG_A, role_key: 'client_admin', name: 'Admin' },
      { id: 'role-a-mgr', organization_id: ORG_A, role_key: 'client_manager', name: 'Manager' },
      { id: 'role-a-staff', organization_id: ORG_A, role_key: 'client_staff', name: 'Staff' },
      { id: 'role-b-owner', organization_id: ORG_B, role_key: 'client_owner', name: 'Owner' },
      { id: 'role-b-staff', organization_id: ORG_B, role_key: 'client_staff', name: 'Staff' },
    ],
    organization_members: [
      { id: 'm1', organization_id: ORG_A, user_id: USER_OWNER_A, role_id: 'role-a-owner', membership_status: 'active' },
      { id: 'm2', organization_id: ORG_A, user_id: USER_LINKED_STAFF_A, role_id: 'role-a-staff', membership_status: 'active' },
      { id: 'm3', organization_id: ORG_A, user_id: USER_MISSING_STAFF_A, role_id: 'role-a-mgr', membership_status: 'active' },
      { id: 'm4', organization_id: ORG_A, user_id: USER_UNLINKED_MATCH_A, role_id: 'role-a-staff', membership_status: 'active' },
      { id: 'm5', organization_id: ORG_A, user_id: USER_DEACTIVATED_A, role_id: 'role-a-staff', membership_status: 'suspended' },
      { id: 'm6', organization_id: ORG_A, user_id: USER_MULTI_ORG, role_id: 'role-a-owner', membership_status: 'active' },
      { id: 'm7', organization_id: ORG_B, user_id: USER_MULTI_ORG, role_id: 'role-b-staff', membership_status: 'active' },
      { id: 'm8', organization_id: ORG_B, user_id: USER_OWNER_B, role_id: 'role-b-owner', membership_status: 'active' },
    ],
    user_profiles: [
      { id: USER_OWNER_A, email: 'owner@alpha.test', full_name: 'Alpha Owner', status: 'active' },
      { id: USER_LINKED_STAFF_A, email: 'linked@alpha.test', full_name: 'Linked Staff', status: 'active' },
      { id: USER_MISSING_STAFF_A, email: 'missing.staff@alpha.test', full_name: 'Missing Staff', status: 'active' },
      { id: USER_UNLINKED_MATCH_A, email: 'unlinked@alpha.test', full_name: 'Unlinked Match', status: 'active' },
      { id: USER_DEACTIVATED_A, email: 'former@alpha.test', full_name: 'Former Staff', status: 'active' },
      { id: USER_MULTI_ORG, email: 'shared@agency.test', full_name: 'Shared Lead', status: 'active' },
      { id: USER_OWNER_B, email: 'owner@beta.test', full_name: 'Beta Owner', status: 'active' },
    ],
    staff_profiles: [
      {
        id: 'sp-owner-a',
        organization_id: ORG_A,
        auth_user_id: USER_OWNER_A,
        first_name: 'Alpha',
        last_name: 'Owner',
        username: 'alpha.owner',
        email: 'owner@alpha.test',
        phone: '',
        department: 'Executive',
        job_title: 'Workspace Owner',
        employment_status: 'active',
        role_key: 'client_owner',
        daily_success_threshold: 85,
        invite_status: 'active',
        password_setup_required: false,
        created_at: '2026-12-01T00:00:00.000Z',
      },
      {
        id: 'sp-linked-a',
        organization_id: ORG_A,
        auth_user_id: USER_LINKED_STAFF_A,
        first_name: 'Linked',
        last_name: 'Staff',
        username: 'linked.staff',
        email: 'linked@alpha.test',
        phone: '',
        department: 'Operations',
        job_title: 'Team Member',
        employment_status: 'active',
        role_key: 'client_staff',
        daily_success_threshold: 85,
        invite_status: 'active',
        password_setup_required: false,
        created_at: '2026-12-02T00:00:00.000Z',
      },
      {
        // Simulates legacy staff_profiles row missing auth_user_id while member exists in Org A
        id: 'sp-unlinked-match-a',
        organization_id: ORG_A,
        auth_user_id: null,
        first_name: 'Unlinked',
        last_name: 'Match',
        username: 'unlinked.match',
        email: 'unlinked@alpha.test',
        phone: '',
        department: 'Operations',
        job_title: 'Team Member',
        employment_status: 'invited',
        role_key: 'client_staff',
        daily_success_threshold: 85,
        invite_status: 'invited',
        password_setup_required: true,
        created_at: '2026-12-03T00:00:00.000Z',
      },
      {
        // Invited staff with NO active org membership yet must remain invited & unlinked
        id: 'sp-invited-only-a',
        organization_id: ORG_A,
        auth_user_id: null,
        first_name: 'Pending',
        last_name: 'Invite',
        username: 'pending.invite',
        email: 'pending.invite@alpha.test',
        phone: '',
        department: 'Sales',
        job_title: 'SDR',
        employment_status: 'invited',
        role_key: 'client_staff',
        daily_success_threshold: 85,
        invite_status: 'invited',
        password_setup_required: true,
        created_at: '2026-12-04T00:00:00.000Z',
      },
      {
        id: 'sp-deactivated-a',
        organization_id: ORG_A,
        auth_user_id: USER_DEACTIVATED_A,
        first_name: 'Former',
        last_name: 'Staff',
        username: 'former.staff',
        email: 'former@alpha.test',
        phone: '',
        department: 'Operations',
        job_title: 'Team Member',
        employment_status: 'deactivated',
        role_key: 'client_staff',
        daily_success_threshold: 85,
        invite_status: 'deactivated',
        password_setup_required: false,
        created_at: '2026-12-05T00:00:00.000Z',
      },
      {
        // Multi-org user has a separate Org B staff profile
        id: 'sp-multi-b',
        organization_id: ORG_B,
        auth_user_id: USER_MULTI_ORG,
        first_name: 'Shared',
        last_name: 'Lead',
        username: 'shared.lead',
        email: 'shared@agency.test',
        phone: '',
        department: 'Operations',
        job_title: 'Team Member',
        employment_status: 'active',
        role_key: 'client_staff',
        daily_success_threshold: 85,
        invite_status: 'active',
        password_setup_required: false,
        created_at: '2026-12-06T00:00:00.000Z',
      },
      {
        id: 'sp-owner-b',
        organization_id: ORG_B,
        auth_user_id: USER_OWNER_B,
        first_name: 'Beta',
        last_name: 'Owner',
        username: 'beta.owner',
        email: 'owner@beta.test',
        phone: '',
        department: 'Executive',
        job_title: 'Workspace Owner',
        employment_status: 'active',
        role_key: 'client_owner',
        daily_success_threshold: 85,
        invite_status: 'active',
        password_setup_required: false,
        created_at: '2026-12-07T00:00:00.000Z',
      },
    ],
    staff_access_invitations: [],
    business_goals: [],
    okr_objectives: [],
    okr_key_results: [],
    okr_kpis: [],
    daily_deliverables: [],
    in_app_notifications: [],
    organization_subscriptions: [
      { id: 'sub-a', organization_id: ORG_A, plan_id: 'plan-growth', status: 'active', lifecycle_state: 'active', seats_limit: 50 },
    ],
    subscription_plans: [
      { id: 'plan-growth', plan_key: 'growth', name: 'Growth', is_active: true, limits: { users: 50 } },
    ],
    organization_usage_counters: [],
    organization_invitations: [],
    organization_ai_credit_packs: [],
    audit_logs: [],
  };

  let createdAuthCalls = 0;

  class QueryBuilder {
    private table: string;
    private filters: Array<(r: any) => boolean> = [];
    private op: 'select' | 'insert' | 'update' | 'upsert' = 'select';
    private payload: any = null;
    private orderCol: string | null = null;
    private orderAsc = true;
    private maxLimit: number | null = null;

    constructor(table: string) {
      this.table = table;
    }

    select() { return this; }
    eq(col: string, val: any) {
      this.filters.push((r) => r[col] === val);
      return this;
    }
    neq(col: string, val: any) {
      this.filters.push((r) => r[col] !== val);
      return this;
    }
    ilike(col: string, val: any) {
      const target = String(val || '').trim().toLowerCase();
      this.filters.push((r) => String(r[col] || '').trim().toLowerCase() === target);
      return this;
    }
    in(col: string, vals: any[]) {
      const set = new Set(vals);
      this.filters.push((r) => set.has(r[col]));
      return this;
    }
    order(col: string, opts?: { ascending?: boolean }) {
      this.orderCol = col;
      this.orderAsc = opts?.ascending !== false;
      return this;
    }
    limit(n: number) {
      this.maxLimit = n;
      return this;
    }
    insert(data: any) {
      this.op = 'insert';
      this.payload = data;
      return this;
    }
    upsert(data: any) {
      this.op = 'upsert';
      this.payload = data;
      return this;
    }
    update(data: any) {
      this.op = 'update';
      this.payload = data;
      return this;
    }

    private run() {
      if (options?.failStaffQuery && this.table === 'staff_profiles') {
        return { data: null, error: { message: 'Simulated staff_profiles read failure', code: '42501' } };
      }

      if (!tables[this.table]) tables[this.table] = [];
      const arr = tables[this.table];

      if (this.op === 'insert' || this.op === 'upsert') {
        const items = Array.isArray(this.payload) ? this.payload : [this.payload];
        const out = items.map((item) => {
          const row = { id: item.id || crypto.randomUUID(), created_at: new Date().toISOString(), ...item };
          if (this.op === 'upsert') {
            const idx = arr.findIndex(
              (r) =>
                r.id === row.id ||
                (row.organization_id &&
                  row.user_id &&
                  r.organization_id === row.organization_id &&
                  r.user_id === row.user_id)
            );
            if (idx >= 0) {
              arr[idx] = { ...arr[idx], ...row };
              return arr[idx];
            }
          }
          arr.push(row);
          return row;
        });
        return { data: Array.isArray(this.payload) ? out : out[0], error: null };
      }

      const matched = arr.filter((r) => this.filters.every((fn) => fn(r)));
      if (this.op === 'update') {
        for (const r of matched) Object.assign(r, this.payload);
        return { data: matched, error: null };
      }

      let res = [...matched];
      if (this.orderCol) {
        const col = this.orderCol;
        const asc = this.orderAsc;
        res.sort((a, b) => String(a[col] || '').localeCompare(String(b[col] || '')) * (asc ? 1 : -1));
      }
      if (this.maxLimit !== null) res = res.slice(0, this.maxLimit);
      return { data: res, error: null };
    }

    maybeSingle() {
      const r = this.run();
      return Promise.resolve({ data: Array.isArray(r.data) ? r.data[0] || null : r.data, error: r.error });
    }
    single() {
      const r = this.run();
      if (r.error) return Promise.resolve({ data: null, error: r.error });
      const row = Array.isArray(r.data) ? r.data[0] || null : r.data;
      return Promise.resolve({ data: row, error: row ? null : { message: 'Row not found' } });
    }
    then(resolve: any, reject: any) {
      return Promise.resolve(this.run()).then(resolve, reject);
    }
  }

  const db: any = {
    from(table: string) {
      return new QueryBuilder(table);
    },
    rpc: async () => ({ data: null, error: { code: 'PGRST202', message: 'Could not find the function' } }),
    auth: {
      admin: {
        async listUsers({ page = 1, perPage = 200 } = {}) {
          const start = (page - 1) * perPage;
          return { data: { users: authUsers.slice(start, start + perPage) }, error: null };
        },
        async getUserById(uid: string) {
          const found = authUsers.find((u) => u.id === uid) || null;
          return { data: { user: found }, error: found ? null : { message: 'Not found' } };
        },
        async createUser(payload: any) {
          createdAuthCalls += 1;
          const user = { id: crypto.randomUUID(), email: payload.email, user_metadata: payload.user_metadata };
          authUsers.push(user);
          return { data: { user }, error: null };
        },
        async inviteUserByEmail(email: string, opts: any) {
          createdAuthCalls += 1;
          const user = { id: crypto.randomUUID(), email, user_metadata: opts?.data || {} };
          authUsers.push(user);
          return { data: { user }, error: null };
        },
      },
    },
  };

  const users: Record<string, { user: UserProfile; perms: Record<string, string[]> }> = {
    [USER_OWNER_A]: {
      user: { id: USER_OWNER_A, fullName: 'Alpha Owner', email: 'owner@alpha.test', avatarInitials: 'AO', isPlatformSuperAdmin: false },
      perms: { [ORG_A]: ['org.manage', 'team.manage', 'staff.read', 'staff.manage', 'okr.read', 'reports.read'] },
    },
    [USER_OWNER_B]: {
      user: { id: USER_OWNER_B, fullName: 'Beta Owner', email: 'owner@beta.test', avatarInitials: 'BO', isPlatformSuperAdmin: false },
      perms: { [ORG_B]: ['org.manage', 'team.manage', 'staff.read', 'staff.manage', 'okr.read', 'reports.read'] },
    },
    [USER_UNAUTHORIZED_A]: {
      user: { id: USER_UNAUTHORIZED_A, fullName: 'Basic Staff', email: 'basic@alpha.test', avatarInitials: 'BS', isPlatformSuperAdmin: false },
      perms: { [ORG_A]: ['okr.self', 'deliverables.self'] },
    },
  };

  const app = createApiApp({
    okr: {
      serviceDb: db,
      authAdminDb: db,
      requireAuth: (req: any, res, next) => {
        const uid = String(req.headers['x-test-user'] || '');
        const entry = users[uid];
        if (!entry) return res.status(401).json({ error: 'Authentication required.' });
        req.user = entry.user;
        req.isPlatformAdmin = false;
        next();
      },
      assertOrgAccess: async (req: any, res, orgId: string, requiredPerm?: string | string[]) => {
        const entry = users[req.user?.id];
        const perms = entry?.perms?.[orgId] || [];
        const needed = Array.isArray(requiredPerm) ? requiredPerm : requiredPerm ? [requiredPerm] : [];
        if (!perms.length || (needed.length > 0 && !needed.some((p) => perms.includes(p)))) {
          res.status(403).json({ error: 'Permission denied.' });
          return false;
        }
        return true;
      },
    },
  });

  const server = http.createServer(app);
  return {
    db,
    tables,
    getCreatedAuthCalls: () => createdAuthCalls,
    async start() {
      await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
      return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    },
    async stop() {
      await new Promise<void>((r, rej) => server.close((e) => (e ? rej(e) : r())));
    },
  };
}

test('Staff directory reconciles unlinked org members, surfaces and enrolls missing Auth members safely, and isolates tenants', async () => {
  const harness = createStaffVisibilityHarness();
  const baseUrl = await harness.start();
  try {
    // 1. Initial GET /api/bi/staff auto-links sp-unlinked-match-a (whose email matches active org member)
    //    while keeping sp-invited-only-a invited/unlinked, and never leaking Org B users.
    const initialRes = await fetch(`${baseUrl}/api/bi/staff`, {
      headers: { 'x-test-user': USER_OWNER_A, 'X-Organization-Id': ORG_A },
    });
    assert.equal(initialRes.status, 200);
    const initialStaff = (await initialRes.json()) as any[];
    assert.ok(initialStaff.some((s) => s.email === 'owner@alpha.test' && s.employmentStatus === 'active'));
    assert.ok(initialStaff.some((s) => s.email === 'linked@alpha.test' && s.employmentStatus === 'active'));
    const autoLinked = initialStaff.find((s) => s.email === 'unlinked@alpha.test');
    assert.equal(autoLinked?.authUserId, USER_UNLINKED_MATCH_A);
    assert.equal(autoLinked?.employmentStatus, 'active');
    const stillInvited = initialStaff.find((s) => s.email === 'pending.invite@alpha.test');
    assert.equal(stillInvited?.authUserId, null);
    assert.equal(stillInvited?.employmentStatus, 'invited');
    assert.equal(initialStaff.some((s) => s.email === 'owner@beta.test'), false);

    // Active-only filter excludes invited & deactivated rows
    const activeOnlyRes = await fetch(`${baseUrl}/api/bi/staff?status=active`, {
      headers: { 'x-test-user': USER_OWNER_A, 'X-Organization-Id': ORG_A },
    });
    assert.equal(activeOnlyRes.status, 200);
    const activeOnly = (await activeOnlyRes.json()) as any[];
    assert.equal(activeOnly.some((s) => s.email === 'pending.invite@alpha.test'), false);
    assert.equal(activeOnly.some((s) => s.email === 'former@alpha.test'), false);

    // 2. Inspect reconciliation candidates in Org A: USER_MISSING_STAFF_A & USER_MULTI_ORG (missing in Org A only)
    const candRes = await fetch(`${baseUrl}/api/bi/staff/reconcile/candidates`, {
      headers: { 'x-test-user': USER_OWNER_A, 'X-Organization-Id': ORG_A },
    });
    assert.equal(candRes.status, 200);
    const candJson = (await candRes.json()) as { candidates: any[]; missingMemberCount: number };
    assert.equal(candJson.missingMemberCount, 2);
    assert.ok(candJson.candidates.some((c) => c.userId === USER_MISSING_STAFF_A && c.mappedStaffRoleKey === 'client_manager'));
    assert.ok(candJson.candidates.some((c) => c.userId === USER_MULTI_ORG && c.mappedStaffRoleKey === 'client_owner'));
    // Org B owner must NOT appear in Org A candidates, and deactivated user must NOT appear
    assert.equal(candJson.candidates.some((c) => c.userId === USER_OWNER_B), false);
    assert.equal(candJson.candidates.some((c) => c.userId === USER_DEACTIVATED_A), false);

    // 3. Reconcile active members into Org A Staff Directory without creating Auth accounts or duplicates
    const authCallsBefore = harness.getCreatedAuthCalls();
    const recRes = await fetch(`${baseUrl}/api/bi/staff/reconcile`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-test-user': USER_OWNER_A,
        'X-Organization-Id': ORG_A,
      },
      body: JSON.stringify({ organizationId: ORG_A }),
    });
    assert.equal(recRes.status, 200);
    const recJson = (await recRes.json()) as { createdCount: number; staff: any[] };
    assert.equal(recJson.createdCount, 2);
    assert.equal(harness.getCreatedAuthCalls(), authCallsBefore);

    const enrolledManager = recJson.staff.find((s) => s.authUserId === USER_MISSING_STAFF_A);
    assert.equal(enrolledManager?.roleKey, 'client_manager');
    assert.equal(enrolledManager?.employmentStatus, 'active');

    // Multi-org user now has client_owner in Org A while still client_staff in Org B
    const multiInOrgA = recJson.staff.find((s) => s.authUserId === USER_MULTI_ORG);
    assert.equal(multiInOrgA?.roleKey, 'client_owner');

    const orgBStaffRes = await fetch(`${baseUrl}/api/bi/staff`, {
      headers: { 'x-test-user': USER_OWNER_B, 'X-Organization-Id': ORG_B },
    });
    assert.equal(orgBStaffRes.status, 200);
    const orgBStaff = (await orgBStaffRes.json()) as any[];
    const multiInOrgB = orgBStaff.find((s) => s.authUserId === USER_MULTI_ORG);
    assert.equal(multiInOrgB?.roleKey, 'client_staff');

    // 4. Repeat reconciliation is strictly idempotent (zero duplicates, deactivated remains deactivated)
    const repeatRec = await fetch(`${baseUrl}/api/bi/staff/reconcile`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-test-user': USER_OWNER_A,
        'X-Organization-Id': ORG_A,
      },
      body: JSON.stringify({ organizationId: ORG_A }),
    });
    assert.equal(repeatRec.status, 200);
    const repeatJson = (await repeatRec.json()) as { createdCount: number; linkedCount: number; staff: any[] };
    assert.equal(repeatJson.createdCount, 0);
    assert.equal(repeatJson.linkedCount, 0);
    const deactivatedRow = repeatJson.staff.find((s) => s.authUserId === USER_DEACTIVATED_A);
    assert.equal(deactivatedRow?.employmentStatus, 'deactivated');

    // 5. Cross-org denial & header mismatch protection
    const crossOrgStaff = await fetch(`${baseUrl}/api/bi/staff`, {
      headers: { 'x-test-user': USER_OWNER_B, 'X-Organization-Id': ORG_A },
    });
    assert.equal(crossOrgStaff.status, 403);

    const mismatchRes = await fetch(`${baseUrl}/api/bi/staff?organizationId=${ORG_B}`, {
      headers: { 'x-test-user': USER_OWNER_A, 'X-Organization-Id': ORG_A },
    });
    assert.equal(mismatchRes.status, 400);

    // 6. Unauthorized staff cannot read/reconcile directory
    const unauthCand = await fetch(`${baseUrl}/api/bi/staff/reconcile/candidates`, {
      headers: { 'x-test-user': USER_UNAUTHORIZED_A, 'X-Organization-Id': ORG_A },
    });
    assert.equal(unauthCand.status, 403);

    // 7. POST /api/bi/staff finds existing Auth user on page 2 (>200 users) without creating duplicate Auth account
    const callsBeforePage2 = harness.getCreatedAuthCalls();
    const createPage2 = await fetch(`${baseUrl}/api/bi/staff`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-test-user': USER_OWNER_A,
        'X-Organization-Id': ORG_A,
      },
      body: JSON.stringify({
        organizationId: ORG_A,
        firstName: 'Page',
        lastName: 'Two',
        email: 'PAGE2.USER@ALPHA.TEST',
        username: 'page.two',
        roleKey: 'client_staff',
      }),
    });
    assert.equal(createPage2.status, 201);
    const createdPage2 = (await createPage2.json()) as any;
    assert.equal(createdPage2.authUserId, USER_BEYOND_200);
    assert.equal(harness.getCreatedAuthCalls(), callsBeforePage2);

    // 8. ensureClientWorkspaceOnSignupDb provisions active owner staff_profiles record on workspace signup
    const signupOwnerId = 'dddddddd-dddd-4ddd-8ddd-ddddddddddd1';
    const createdOrg = await ensureClientWorkspaceOnSignupDb(harness.db, {
      id: signupOwnerId,
      email: 'new.owner@gamma.test',
      fullName: 'Gamma Founder',
      organizationName: 'Gamma Ventures',
    });
    assert.ok(createdOrg?.createdOrgId);
    const ownerStaffInGamma = harness.tables.staff_profiles.find(
      (s) => s.organization_id === createdOrg!.createdOrgId && s.auth_user_id === signupOwnerId
    );
    assert.equal(ownerStaffInGamma?.employment_status, 'active');
    assert.equal(ownerStaffInGamma?.role_key, 'client_owner');
  } finally {
    await harness.stop();
  }
});

test('GET /api/bi/staff and /api/bi/okr/workspace-summary return explicit errors instead of silent empty arrays when DB fails', async () => {
  const harness = createStaffVisibilityHarness({ failStaffQuery: true });
  const baseUrl = await harness.start();
  try {
    const staffRes = await fetch(`${baseUrl}/api/bi/staff`, {
      headers: { 'x-test-user': USER_OWNER_A, 'X-Organization-Id': ORG_A },
    });
    assert.equal(staffRes.status >= 400, true);
    const staffErr = (await staffRes.json()) as { error: string };
    assert.ok(staffErr.error.includes('Simulated staff_profiles read failure'));

    const summaryRes = await fetch(`${baseUrl}/api/bi/okr/workspace-summary`, {
      headers: { 'x-test-user': USER_OWNER_A, 'X-Organization-Id': ORG_A },
    });
    assert.equal(summaryRes.status, 503);
    const summaryErr = (await summaryRes.json()) as { error: string };
    assert.ok(summaryErr.error.includes('Simulated staff_profiles read failure'));
  } finally {
    await harness.stop();
  }
});
