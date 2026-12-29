import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import test from 'node:test';

process.env.NODE_ENV = 'test';

import { createApiApp } from '../server.ts';
import {
  derivePermissionsFromAssignments,
  isAssignmentCurrentlyActive,
  normalizeStaffCapabilitiesForLevel,
  sanitizeEvidenceItems,
  userHasStaffModuleCapability,
} from '../server/staffPortalRoutes.ts';
import type { UserProfile } from '../src/types/dspSmart.ts';

const ORG_A = '11111111-1111-4111-8111-111111111111';
const ORG_B = '22222222-2222-4222-8222-222222222222';

const USER_ADMIN_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
const USER_STAFF_A1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2';
const USER_STAFF_A2 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3';
const USER_SUSPENDED_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4';
const USER_ADMIN_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1';

const STAFF_A1_ID = '55555555-5555-4555-8555-555555555501';
const STAFF_A2_ID = '55555555-5555-4555-8555-555555555502';
const STAFF_SUSPENDED_A_ID = '55555555-5555-4555-8555-555555555503';
const STAFF_ACTIVATED_A_ID = '55555555-5555-4555-8555-555555555504';
const PROJECT_Q1_ID = '77777777-7777-4777-8777-777777777701';

const TASK_A1_ID = '88888888-8888-4888-8888-888888888801';
const TASK_A2_ID = '88888888-8888-4888-8888-888888888802';
const DELIVERABLE_A1_ID = '99999999-9999-4999-8999-999999999901';

function sha256Hex(raw: string): string {
  return crypto.createHash('sha256').update(raw).digest('hex');
}

function createPortalHarness() {
  const acceptedToken = 'tok_accepted_already_used_1234567890';
  const expiredToken = 'tok_expired_invitation_1234567890';
  const revokedToken = 'tok_revoked_invitation_1234567890';
  const suspendedToken = 'tok_suspended_invitation_1234567890';
  const validToken = 'tok_valid_pending_invite_1234567890';

  const tables: Record<string, any[]> = {
    organizations: [
      { id: ORG_A, name: 'Alpha Studio', slug: 'alpha-studio', status: 'active', owner_user_id: USER_ADMIN_A },
      { id: ORG_B, name: 'Beta Studio', slug: 'beta-studio', status: 'active', owner_user_id: USER_ADMIN_B },
    ],
    organization_roles: [
      { id: 'role-a-owner', organization_id: ORG_A, role_key: 'client_owner', name: 'Owner' },
      { id: 'role-a-staff', organization_id: ORG_A, role_key: 'client_staff', name: 'Staff' },
      { id: 'role-b-owner', organization_id: ORG_B, role_key: 'client_owner', name: 'Owner' },
    ],
    organization_members: [
      { id: 'm-a-admin', organization_id: ORG_A, user_id: USER_ADMIN_A, role_id: 'role-a-owner', membership_status: 'active', organization_roles: { role_key: 'client_owner' } },
      { id: 'm-a-s1', organization_id: ORG_A, user_id: USER_STAFF_A1, role_id: 'role-a-staff', membership_status: 'active', organization_roles: { role_key: 'client_staff' } },
      { id: 'm-a-s2', organization_id: ORG_A, user_id: USER_STAFF_A2, role_id: 'role-a-staff', membership_status: 'active', organization_roles: { role_key: 'client_staff' } },
      { id: 'm-a-susp', organization_id: ORG_A, user_id: USER_SUSPENDED_A, role_id: 'role-a-staff', membership_status: 'active', organization_roles: { role_key: 'client_staff' } },
      { id: 'm-b-admin', organization_id: ORG_B, user_id: USER_ADMIN_B, role_id: 'role-b-owner', membership_status: 'active', organization_roles: { role_key: 'client_owner' } },
    ],
    staff_profiles: [
      {
        id: STAFF_A1_ID,
        organization_id: ORG_A,
        auth_user_id: USER_STAFF_A1,
        first_name: 'Ada',
        last_name: 'One',
        username: 'ada.one',
        email: 'ada@alpha.test',
        phone: '',
        department: 'Content',
        job_title: 'Content Specialist',
        employment_status: 'active',
        invite_status: 'active',
        role_key: 'client_staff',
        daily_success_threshold: 85,
        created_at: '2026-12-01T00:00:00.000Z',
      },
      {
        id: STAFF_A2_ID,
        organization_id: ORG_A,
        auth_user_id: USER_STAFF_A2,
        first_name: 'Bola',
        last_name: 'Two',
        username: 'bola.two',
        email: 'bola@alpha.test',
        phone: '',
        department: 'Sales',
        job_title: 'SDR',
        employment_status: 'active',
        invite_status: 'active',
        role_key: 'client_staff',
        daily_success_threshold: 85,
        created_at: '2026-12-01T00:00:00.000Z',
      },
      {
        id: STAFF_SUSPENDED_A_ID,
        organization_id: ORG_A,
        auth_user_id: USER_SUSPENDED_A,
        first_name: 'Suspended',
        last_name: 'User',
        username: 'susp.user',
        email: 'suspended@alpha.test',
        phone: '',
        department: 'Ops',
        job_title: 'Analyst',
        employment_status: 'suspended',
        invite_status: 'active',
        role_key: 'client_staff',
        daily_success_threshold: 85,
        created_at: '2026-12-01T00:00:00.000Z',
      },
      {
        id: STAFF_ACTIVATED_A_ID,
        organization_id: ORG_A,
        auth_user_id: USER_STAFF_A1,
        first_name: 'Ada',
        last_name: 'One',
        username: 'ada.one',
        email: 'ada@alpha.test',
        phone: '',
        department: 'Content',
        job_title: 'Content Specialist',
        employment_status: 'active',
        invite_status: 'active',
        role_key: 'client_staff',
        daily_success_threshold: 85,
        created_at: '2026-12-01T00:00:00.000Z',
      },
    ],
    dsp_projects: [
      { id: PROJECT_Q1_ID, organization_id: ORG_A, project_code: 'Q1-LAUNCH', name: 'Q1 Launch Campaign', status: 'active' },
    ],
    staff_workspace_assignments: [],
    staff_access_invitations: [
      {
        id: 'inv-accepted',
        organization_id: ORG_A,
        staff_id: STAFF_A1_ID,
        invited_email: 'ada@alpha.test',
        token_hash: sha256Hex(acceptedToken),
        status: 'accepted',
        expires_at: new Date(Date.now() + 86400_000).toISOString(),
        accepted_at: new Date(Date.now() - 3600_000).toISOString(),
      },
      {
        id: 'inv-expired',
        organization_id: ORG_A,
        staff_id: STAFF_A2_ID,
        invited_email: 'bola@alpha.test',
        token_hash: sha256Hex(expiredToken),
        status: 'pending',
        expires_at: new Date(Date.now() - 3600_000).toISOString(),
      },
      {
        id: 'inv-revoked',
        organization_id: ORG_A,
        staff_id: STAFF_A2_ID,
        invited_email: 'bola@alpha.test',
        token_hash: sha256Hex(revokedToken),
        status: 'revoked',
        expires_at: new Date(Date.now() + 86400_000).toISOString(),
      },
      {
        id: 'inv-suspended',
        organization_id: ORG_A,
        staff_id: STAFF_SUSPENDED_A_ID,
        invited_email: 'suspended@alpha.test',
        token_hash: sha256Hex(suspendedToken),
        status: 'pending',
        expires_at: new Date(Date.now() + 86400_000).toISOString(),
      },
      {
        id: 'inv-valid',
        organization_id: ORG_A,
        staff_id: STAFF_A2_ID,
        invited_email: 'bola@alpha.test',
        token_hash: sha256Hex(validToken),
        status: 'pending',
        expires_at: new Date(Date.now() + 86400_000).toISOString(),
      },
    ],
    staff_invitation_requests: [],
    staff_activity_logs: [],
    tasks_and_approvals: [
      {
        id: TASK_A1_ID,
        organization_id: ORG_A,
        item_kind: 'task',
        category: 'content',
        title: 'Draft launch post',
        description: 'Write hero copy',
        assigned_to: USER_STAFF_A1,
        assigned_staff_id: STAFF_A1_ID,
        project_id: PROJECT_Q1_ID,
        module_key: 'content',
        priority: 'medium',
        status: 'pending',
        review_status: 'not_submitted',
        created_at: '2026-12-10T00:00:00.000Z',
      },
      {
        id: TASK_A2_ID,
        organization_id: ORG_A,
        item_kind: 'task',
        category: 'crm',
        title: 'Qualify inbound leads',
        description: 'Private task for Staff 2',
        assigned_to: USER_STAFF_A2,
        assigned_staff_id: STAFF_A2_ID,
        project_id: null,
        module_key: 'crm',
        priority: 'high',
        status: 'pending',
        review_status: 'not_submitted',
        created_at: '2026-12-10T00:00:00.000Z',
      },
    ],
    daily_deliverables: [
      {
        id: DELIVERABLE_A1_ID,
        organization_id: ORG_A,
        assigned_staff_id: STAFF_A1_ID,
        title: 'Publish 2 social reels',
        history_log: [],
        review_status: 'pending_review',
      },
    ],
    in_app_notifications: [],
    audit_logs: [],
  };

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
      if (!tables[this.table]) tables[this.table] = [];
      const arr = tables[this.table];

      if (this.op === 'insert' || this.op === 'upsert') {
        const items = Array.isArray(this.payload) ? this.payload : [this.payload];
        const out = items.map((item) => {
          const row = { id: item.id || crypto.randomUUID(), created_at: new Date().toISOString(), ...item };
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
    auth: {
      admin: {
        async listUsers() {
          return { data: { users: [] }, error: null };
        },
        async getUserById(uid: string) {
          const entry = users[uid];
          return { data: { user: entry ? { id: uid, email: entry.user.email } : null }, error: null };
        },
      },
      async getUser(jwt: string) {
        const entry = users[jwt];
        if (!entry) return { data: { user: null }, error: { message: 'Invalid token' } };
        return { data: { user: { id: entry.user.id, email: entry.user.email } }, error: null };
      },
    },
  };

  const users: Record<string, { user: UserProfile; perms: Record<string, string[]> }> = {
    [USER_ADMIN_A]: {
      user: { id: USER_ADMIN_A, fullName: 'Alpha Owner', email: 'owner@alpha.test', avatarInitials: 'AO', isPlatformSuperAdmin: false },
      perms: { [ORG_A]: ['org.manage', 'team.manage', 'staff.manage', 'staff.read', 'okr.review', 'approvals.review'] },
    },
    [USER_STAFF_A1]: {
      user: { id: USER_STAFF_A1, fullName: 'Ada One', email: 'ada@alpha.test', avatarInitials: 'A1', isPlatformSuperAdmin: false },
      perms: { [ORG_A]: ['okr.self', 'deliverables.self', 'okr.review'] },
    },
    [USER_STAFF_A2]: {
      user: { id: USER_STAFF_A2, fullName: 'Bola Two', email: 'bola@alpha.test', avatarInitials: 'B2', isPlatformSuperAdmin: false },
      perms: { [ORG_A]: ['okr.self', 'deliverables.self'] },
    },
    [USER_SUSPENDED_A]: {
      user: { id: USER_SUSPENDED_A, fullName: 'Suspended User', email: 'suspended@alpha.test', avatarInitials: 'SU', isPlatformSuperAdmin: false },
      perms: { [ORG_A]: ['okr.self', 'deliverables.self'] },
    },
    [USER_ADMIN_B]: {
      user: { id: USER_ADMIN_B, fullName: 'Beta Owner', email: 'owner@beta.test', avatarInitials: 'BO', isPlatformSuperAdmin: false },
      perms: { [ORG_B]: ['org.manage', 'team.manage', 'staff.manage'] },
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
    tokens: { acceptedToken, expiredToken, revokedToken, suspendedToken, validToken },
    async start() {
      await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
      return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    },
    async stop() {
      await new Promise<void>((r, rej) => server.close((e) => (e ? rej(e) : r())));
    },
  };
}

test('Invitation validation distinguishes already-activated accounts, expired, revoked, suspended, and neutral re-request', async () => {
  const harness = createPortalHarness();
  const baseUrl = await harness.start();
  try {
    // Already-used invite for active staff returns account_already_activated (not generic dead end)
    const usedRes = await fetch(
      `${baseUrl}/api/staff-invitations/validate?token=${encodeURIComponent(harness.tokens.acceptedToken)}`
    );
    assert.equal(usedRes.status, 410);
    const usedJson = (await usedRes.json()) as any;
    assert.equal(usedJson.status, 'account_already_activated');
    assert.equal(usedJson.canOpenPortal, false);
    assert.equal(usedJson.staffEmail, 'ada@alpha.test');

    // Matching Bearer JWT on already-activated invite offers direct portal opening
    const usedAuthRes = await fetch(
      `${baseUrl}/api/staff-invitations/validate?token=${encodeURIComponent(harness.tokens.acceptedToken)}`,
      { headers: { Authorization: `Bearer ${USER_STAFF_A1}` } }
    );
    assert.equal(usedAuthRes.status, 410);
    const usedAuthJson = (await usedAuthRes.json()) as any;
    assert.equal(usedAuthJson.status, 'account_already_activated');
    assert.equal(usedAuthJson.canOpenPortal, true);
    assert.equal(usedAuthJson.organizationId, ORG_A);

    // Expired, revoked, and suspended states are distinguished explicitly
    const expiredRes = await fetch(
      `${baseUrl}/api/staff-invitations/validate?token=${encodeURIComponent(harness.tokens.expiredToken)}`
    );
    assert.equal(expiredRes.status, 410);
    assert.equal(((await expiredRes.json()) as any).status, 'expired');

    const revokedRes = await fetch(
      `${baseUrl}/api/staff-invitations/validate?token=${encodeURIComponent(harness.tokens.revokedToken)}`
    );
    assert.equal(revokedRes.status, 410);
    assert.equal(((await revokedRes.json()) as any).status, 'revoked');

    const suspendedRes = await fetch(
      `${baseUrl}/api/staff-invitations/validate?token=${encodeURIComponent(harness.tokens.suspendedToken)}`
    );
    assert.equal(suspendedRes.status, 403);
    assert.equal(((await suspendedRes.json()) as any).status, 'suspended');

    // Neutral request-new endpoint prevents account enumeration
    const reqExisting = await fetch(`${baseUrl}/api/staff-invitations/request-new`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'bola@alpha.test', reason: 'Link expired' }),
    });
    const reqUnknown = await fetch(`${baseUrl}/api/staff-invitations/request-new`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'nobody@unknown.test', reason: 'Testing' }),
    });
    assert.equal(reqExisting.status, 200);
    assert.equal(reqUnknown.status, 200);
    const existingBody = (await reqExisting.json()) as any;
    const unknownBody = (await reqUnknown.json()) as any;
    assert.equal(existingBody.message, unknownBody.message);
    assert.equal(harness.tables.staff_invitation_requests.length, 1);
  } finally {
    await harness.stop();
  }
});

test('Workspace assignment permission derivation & capability gating enforce least privilege', async () => {
  const harness = createPortalHarness();

  // Expired, suspended, revoked assignments produce zero permissions
  const permsNone = derivePermissionsFromAssignments([
    { module_key: 'content', access_level: 'manager', capabilities: ['view', 'publish'], status: 'revoked' },
    { module_key: 'crm', access_level: 'contributor', capabilities: ['view', 'create'], status: 'suspended' },
    {
      module_key: 'ads',
      access_level: 'operator',
      capabilities: ['view', 'edit'],
      status: 'active',
      expires_at: new Date(Date.now() - 60_000).toISOString(),
    },
  ]);
  assert.deepEqual(permsNone, []);

  // Viewer grants read-only (never write/approve/publish/admin)
  const viewerPerms = derivePermissionsFromAssignments([
    { module_key: 'content', access_level: 'viewer', capabilities: ['view', 'publish'], status: 'active' },
  ]);
  assert.ok(viewerPerms.includes('content.read'));
  assert.equal(viewerPerms.includes('content.write'), false);
  assert.equal(viewerPerms.includes('org.manage'), false);
  assert.equal(viewerPerms.includes('billing.manage'), false);
  assert.equal(viewerPerms.includes('staff.manage'), false);
  assert.equal(viewerPerms.includes('integrations.write'), false);

  // Access levels are hard capability ceilings, even when a stored row contains
  // capabilities copied from a higher level.
  const allCapabilities = ['view', 'create', 'edit', 'submit_for_review', 'approve', 'publish', 'delete', 'export', 'reply', 'manage'];
  assert.deepEqual(normalizeStaffCapabilitiesForLevel('viewer', allCapabilities), ['view']);
  const contributorCapabilities = normalizeStaffCapabilitiesForLevel('contributor', allCapabilities);
  const operatorCapabilities = normalizeStaffCapabilitiesForLevel('operator', allCapabilities);
  const managerCapabilities = normalizeStaffCapabilitiesForLevel('manager', allCapabilities);
  assert.equal(contributorCapabilities.includes('approve'), false);
  assert.equal(contributorCapabilities.includes('publish'), false);
  assert.equal(operatorCapabilities.includes('reply'), true);
  assert.equal(operatorCapabilities.includes('export'), true);
  assert.equal(operatorCapabilities.includes('approve'), false);
  assert.equal(operatorCapabilities.includes('publish'), false);
  assert.equal(operatorCapabilities.includes('delete'), false);
  assert.equal(managerCapabilities.includes('approve'), true);
  assert.equal(managerCapabilities.includes('publish'), true);
  assert.equal(managerCapabilities.includes('delete'), true);

  const viewerAdsPerms = derivePermissionsFromAssignments([
    { module_key: 'ads', access_level: 'viewer', capabilities: allCapabilities, status: 'active' },
  ]);
  assert.ok(viewerAdsPerms.includes('ads.read'));
  assert.equal(viewerAdsPerms.includes('ads.write'), false);
  assert.equal(viewerAdsPerms.includes('ads.approve'), false);
  assert.equal(viewerAdsPerms.includes('ads.publish'), false);
  assert.equal(viewerAdsPerms.includes('ads.delete'), false);

  const contributorPerms = derivePermissionsFromAssignments([
    { module_key: 'content', access_level: 'contributor', capabilities: allCapabilities, status: 'active' },
  ]);
  assert.equal(contributorPerms.includes('content.write'), true);
  assert.equal(contributorPerms.includes('content.approve'), false);
  assert.equal(contributorPerms.includes('content.publish'), false);
  assert.equal(contributorPerms.includes('content.delete'), false);

  const operatorPerms = derivePermissionsFromAssignments([
    { module_key: 'inbox', access_level: 'operator', capabilities: allCapabilities, status: 'active' },
  ]);
  assert.equal(operatorPerms.includes('inbox.write'), true);
  assert.equal(operatorPerms.includes('inbox.publish'), false);
  assert.equal(operatorPerms.includes('inbox.delete'), false);

  const managerPerms = derivePermissionsFromAssignments([
    { module_key: 'ads', access_level: 'manager', capabilities: ['view'], status: 'active' },
  ]);
  assert.equal(managerPerms.includes('ads.publish'), false);
  assert.equal(managerPerms.includes('ads.delete'), false);

  // Active assignment grants contributor capabilities, denies approve/publish
  assert.equal(isAssignmentCurrentlyActive({ status: 'active', expires_at: null }), true);
  harness.tables.staff_workspace_assignments.push({
    id: 'a-contrib',
    organization_id: ORG_A,
    staff_id: STAFF_A1_ID,
    module_key: 'content',
    access_level: 'contributor',
    capabilities: ['view', 'create', 'edit', 'submit_for_review'],
    status: 'active',
  });

  const canCreate = await userHasStaffModuleCapability(harness.db, ORG_A, USER_STAFF_A1, 'content', 'create');
  const canPublish = await userHasStaffModuleCapability(harness.db, ORG_A, USER_STAFF_A1, 'content', 'publish');
  assert.equal(canCreate.enforced, true);
  assert.equal(canCreate.allowed, true);
  assert.equal(canPublish.enforced, true);
  assert.equal(canPublish.allowed, false);

  // Suspended staff is immediately blocked
  const suspendedCheck = await userHasStaffModuleCapability(harness.db, ORG_A, USER_SUSPENDED_A, 'content', 'view');
  assert.equal(suspendedCheck.enforced, true);
  assert.equal(suspendedCheck.allowed, false);

  // Privileged org owner bypasses execution-staff gating
  const ownerCheck = await userHasStaffModuleCapability(harness.db, ORG_A, USER_ADMIN_A, 'content', 'publish');
  assert.equal(ownerCheck.enforced, false);
  assert.equal(ownerCheck.allowed, true);
});

test('Staff portal endpoints enforce tenant isolation, task ownership, escalation blocking, safe URLs, and no self-approval', async () => {
  const harness = createPortalHarness();
  const baseUrl = await harness.start();
  try {
    // 1. Admin grants content contributor assignment to Staff A1
    const grantRes = await fetch(`${baseUrl}/api/bi/staff/${STAFF_A1_ID}/workspace-assignments`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-test-user': USER_ADMIN_A,
        'X-Organization-Id': ORG_A,
      },
      body: JSON.stringify({
        moduleKey: 'content',
        projectId: PROJECT_Q1_ID,
        accessLevel: 'contributor',
      }),
    });
    assert.equal(grantRes.status, 201);
    const createdAssignment = (await grantRes.json()) as any;
    assert.equal(createdAssignment.moduleKey, 'content');
    assert.equal(createdAssignment.projectName, 'Q1 Launch Campaign');

    // One save assigns multiple module/work areas to the same staff profile.
    const bulkGrantRes = await fetch(`${baseUrl}/api/bi/staff/${STAFF_A1_ID}/workspace-assignments`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-test-user': USER_ADMIN_A,
        'X-Organization-Id': ORG_A,
      },
      body: JSON.stringify({
        moduleKeys: ['crm', 'ads', 'inbox'],
        accessLevel: 'operator',
      }),
    });
    assert.equal(bulkGrantRes.status, 200);
    const bulkGrant = (await bulkGrantRes.json()) as any;
    assert.equal(bulkGrant.assignments.length, 3);
    assert.deepEqual(
      bulkGrant.assignments.map((assignment: any) => assignment.moduleKey).sort(),
      ['ads', 'crm', 'inbox']
    );
    assert.ok(bulkGrant.assignments.every((assignment: any) => assignment.accessLevel === 'operator'));
    assert.ok(bulkGrant.assignments.every((assignment: any) => assignment.capabilities.includes('reply')));
    assert.ok(bulkGrant.assignments.every((assignment: any) => assignment.capabilities.includes('export')));
    assert.ok(bulkGrant.assignments.every((assignment: any) => !assignment.capabilities.includes('publish')));

    const adsAssignment = bulkGrant.assignments.find((assignment: any) => assignment.moduleKey === 'ads');
    const changeAdsLevel = await fetch(
      `${baseUrl}/api/bi/staff/${STAFF_A1_ID}/workspace-assignments/${adsAssignment.id}`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'x-test-user': USER_ADMIN_A,
          'X-Organization-Id': ORG_A,
        },
        body: JSON.stringify({ accessLevel: 'viewer' }),
      }
    );
    assert.equal(changeAdsLevel.status, 200);
    const viewerAds = (await changeAdsLevel.json()) as any;
    assert.equal(viewerAds.accessLevel, 'viewer');
    assert.deepEqual(viewerAds.capabilities, ['view']);

    const crmAssignment = bulkGrant.assignments.find((assignment: any) => assignment.moduleKey === 'crm');
    const changeCrmLevel = await fetch(
      `${baseUrl}/api/bi/staff/${STAFF_A1_ID}/workspace-assignments/${crmAssignment.id}`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'x-test-user': USER_ADMIN_A,
          'X-Organization-Id': ORG_A,
        },
        body: JSON.stringify({ accessLevel: 'manager' }),
      }
    );
    assert.equal(changeCrmLevel.status, 200);
    const managerCrm = (await changeCrmLevel.json()) as any;
    assert.equal(managerCrm.accessLevel, 'manager');
    assert.ok(managerCrm.capabilities.includes('publish'));
    assert.ok(managerCrm.capabilities.includes('approve'));

    const adsWrite = await userHasStaffModuleCapability(harness.db, ORG_A, USER_STAFF_A1, 'ads', 'create');
    const crmPublish = await userHasStaffModuleCapability(harness.db, ORG_A, USER_STAFF_A1, 'crm', 'publish');
    const inboxReply = await userHasStaffModuleCapability(harness.db, ORG_A, USER_STAFF_A1, 'inbox', 'reply');
    assert.equal(adsWrite.allowed, false);
    assert.equal(crmPublish.allowed, true);
    assert.equal(inboxReply.allowed, true);

    // The dedicated login endpoint accepts only active staff profiles.
    const accessStatusRes = await fetch(`${baseUrl}/api/staff-portal/access-status`, {
      headers: { 'x-test-user': USER_STAFF_A1 },
    });
    assert.equal(accessStatusRes.status, 200);
    const accessStatus = (await accessStatusRes.json()) as any;
    assert.equal(accessStatus.active, true);
    assert.equal(accessStatus.organizationId, ORG_A);

    const nonStaffAccessRes = await fetch(`${baseUrl}/api/staff-portal/access-status`, {
      headers: { 'x-test-user': USER_ADMIN_A },
    });
    assert.equal(nonStaffAccessRes.status, 403);

    const suspendedAccessRes = await fetch(`${baseUrl}/api/staff-portal/access-status`, {
      headers: { 'x-test-user': USER_SUSPENDED_A },
    });
    assert.equal(suspendedAccessRes.status, 403);

    // 2. Staff A1 sees assignment and ONLY own task
    const wsRes = await fetch(`${baseUrl}/api/staff-portal/workspaces`, {
      headers: { 'x-test-user': USER_STAFF_A1, 'X-Organization-Id': ORG_A },
    });
    assert.equal(wsRes.status, 200);
    const wsJson = (await wsRes.json()) as any;
    assert.equal(wsJson.assignments.length, 4);
    assert.deepEqual(
      wsJson.assignments.map((assignment: any) => assignment.moduleKey).sort(),
      ['ads', 'content', 'crm', 'inbox']
    );

    const tasksRes = await fetch(`${baseUrl}/api/staff-portal/tasks`, {
      headers: { 'x-test-user': USER_STAFF_A1, 'X-Organization-Id': ORG_A },
    });
    assert.equal(tasksRes.status, 200);
    const tasksJson = (await tasksRes.json()) as any;
    assert.deepEqual(tasksJson.tasks.map((t: any) => t.id), [TASK_A1_ID]);

    // 3. Suspended staff immediately gets 403
    const suspRes = await fetch(`${baseUrl}/api/staff-portal/workspaces`, {
      headers: { 'x-test-user': USER_SUSPENDED_A, 'X-Organization-Id': ORG_A },
    });
    assert.equal(suspRes.status, 403);

    // 4. Staff A1 cannot mutate Staff A2's task (403)
    const crossTask = await fetch(`${baseUrl}/api/staff-portal/tasks/${TASK_A2_ID}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'x-test-user': USER_STAFF_A1,
        'X-Organization-Id': ORG_A,
      },
      body: JSON.stringify({ status: 'in_progress' }),
    });
    assert.equal(crossTask.status, 403);

    // 5. Direct privilege escalation on own task is blocked (403)
    const escalateRes = await fetch(`${baseUrl}/api/staff-portal/tasks/${TASK_A1_ID}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'x-test-user': USER_STAFF_A1,
        'X-Organization-Id': ORG_A,
      },
      body: JSON.stringify({ status: 'ready_for_review', reviewStatus: 'approved', priority: 'low' }),
    });
    assert.equal(escalateRes.status, 403);

    // 6. Unsafe javascript: evidence URL is rejected (400)
    assert.throws(() => sanitizeEvidenceItems([{ title: 'Bad', url: 'javascript:alert(1)' }]));
    const badEvidence = await fetch(`${baseUrl}/api/staff-portal/tasks/${TASK_A1_ID}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'x-test-user': USER_STAFF_A1,
        'X-Organization-Id': ORG_A,
      },
      body: JSON.stringify({ evidenceItems: [{ title: 'XSS', url: 'javascript:alert(1)' }] }),
    });
    assert.equal(badEvidence.status, 400);

    // 7. Valid update & self-approval block
    const okUpdate = await fetch(`${baseUrl}/api/staff-portal/tasks/${TASK_A1_ID}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'x-test-user': USER_STAFF_A1,
        'X-Organization-Id': ORG_A,
      },
      body: JSON.stringify({
        status: 'ready_for_review',
        staffNotes: 'Draft uploaded for review',
        evidenceItems: [{ title: 'Doc', url: 'https://example.com/draft' }],
      }),
    });
    assert.equal(okUpdate.status, 200);

    const selfApproveTask = await fetch(`${baseUrl}/api/bi/staff-tasks/${TASK_A1_ID}/review`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-test-user': USER_STAFF_A1,
        'X-Organization-Id': ORG_A,
      },
      body: JSON.stringify({ decision: 'approved' }),
    });
    assert.equal(selfApproveTask.status, 403);

    const selfApproveDeliv = await fetch(`${baseUrl}/api/bi/deliverables/${DELIVERABLE_A1_ID}/review`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-test-user': USER_STAFF_A1,
        'X-Organization-Id': ORG_A,
      },
      body: JSON.stringify({ decision: 'approved' }),
    });
    assert.equal(selfApproveDeliv.status, 403);

    // 8. Cross-org denial (Org B admin cannot access Org A staff portal/admin)
    const crossOrg = await fetch(`${baseUrl}/api/bi/staff/${STAFF_A1_ID}/workspace-assignments`, {
      headers: { 'x-test-user': USER_ADMIN_B, 'X-Organization-Id': ORG_A },
    });
    assert.equal(crossOrg.status, 403);

    // 9. Soft revoke every assigned module immediately removes all access
    for (const assignment of wsJson.assignments) {
      const revokeRes = await fetch(
        `${baseUrl}/api/bi/staff/${STAFF_A1_ID}/workspace-assignments/${assignment.id}`,
        {
          method: 'DELETE',
          headers: { 'x-test-user': USER_ADMIN_A, 'X-Organization-Id': ORG_A },
        }
      );
      assert.equal(revokeRes.status, 200);
    }
    const wsAfter = await fetch(`${baseUrl}/api/staff-portal/workspaces`, {
      headers: { 'x-test-user': USER_STAFF_A1, 'X-Organization-Id': ORG_A },
    });
    assert.equal(((await wsAfter.json()) as any).assignments.length, 0);
  } finally {
    await harness.stop();
  }
});
