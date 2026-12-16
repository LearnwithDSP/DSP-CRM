import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import test from 'node:test';

process.env.NODE_ENV = 'test';
process.env.APP_URL = 'https://crm.example.com';

import { createApiApp } from '../server.ts';
import type { UserProfile } from '../src/types/dspSmart.ts';

const ORG_A = '11111111-1111-4111-8111-111111111111';
const ORG_B = '22222222-2222-4222-8222-222222222222';
const ADMIN_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const STAFF_NEW_ID = '51111111-1111-4111-8111-111111111111';
const STAFF_EXISTING_ID = '52222222-2222-4222-8222-222222222222';
const EXISTING_USER_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const OTHER_SIGNED_IN_ID = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';

function createInvitationTestHarness() {
  const authUsersMap = new Map<string, any>([
    [
      EXISTING_USER_ID,
      {
        id: EXISTING_USER_ID,
        email: 'existing.multi@alpha.test',
        email_confirmed_at: '2026-11-01T00:00:00.000Z',
        last_sign_in_at: '2026-12-10T00:00:00.000Z',
        user_metadata: { full_name: 'Existing Multi' },
      },
    ],
    [
      OTHER_SIGNED_IN_ID,
      {
        id: OTHER_SIGNED_IN_ID,
        email: 'someone.else@alpha.test',
        email_confirmed_at: '2026-11-01T00:00:00.000Z',
        last_sign_in_at: '2026-12-10T00:00:00.000Z',
        user_metadata: { full_name: 'Someone Else' },
      },
    ],
  ]);

  const tables: Record<string, any[]> = {
    organizations: [
      { id: ORG_A, name: 'Alpha Growth Ltd', status: 'active' },
      { id: ORG_B, name: 'Beta Retail Co', status: 'active' },
    ],
    staff_profiles: [
      {
        id: STAFF_NEW_ID,
        organization_id: ORG_A,
        auth_user_id: null,
        first_name: 'Kemi',
        last_name: 'Ade',
        username: 'kemi.ade',
        email: 'kemi@alpha.test',
        phone: '',
        department: 'Growth',
        job_title: 'Growth Associate',
        employment_status: 'invited',
        role_key: 'client_staff',
        manager_staff_id: null,
        daily_success_threshold: 85,
        invite_status: 'invited',
        password_setup_required: true,
        created_at: '2026-12-15T00:00:00.000Z',
      },
      {
        id: STAFF_EXISTING_ID,
        organization_id: ORG_A,
        auth_user_id: null,
        first_name: 'Existing',
        last_name: 'Multi',
        username: 'existing.multi',
        email: 'existing.multi@alpha.test',
        phone: '',
        department: 'Ops',
        job_title: 'Ops Specialist',
        employment_status: 'invited',
        role_key: 'client_staff',
        manager_staff_id: null,
        daily_success_threshold: 85,
        invite_status: 'invited',
        password_setup_required: false,
        created_at: '2026-12-15T00:00:00.000Z',
      },
    ],
    staff_access_invitations: [],
    user_profiles: [
      { id: EXISTING_USER_ID, email: 'existing.multi@alpha.test', full_name: 'Existing Multi', status: 'active' },
      { id: OTHER_SIGNED_IN_ID, email: 'someone.else@alpha.test', full_name: 'Someone Else', status: 'active' },
    ],
    organization_roles: [
      { id: 'r_staff_a', organization_id: ORG_A, role_key: 'client_staff', name: 'Staff' },
    ],
    organization_members: [],
    audit_logs: [],
  };

  class QueryBuilder {
    private table: string;
    private filters: Array<(row: any) => boolean> = [];
    private op: 'select' | 'insert' | 'update' | 'upsert' = 'select';
    private payload: any = null;
    private orderCol: string | null = null;
    private orderAsc = true;
    private maxLimit: number | null = null;

    constructor(table: string) {
      this.table = table;
    }
    select() { return this; }
    eq(col: string, val: any) { this.filters.push((r) => r[col] === val); return this; }
    order(col: string, opts?: { ascending?: boolean }) {
      this.orderCol = col;
      this.orderAsc = opts?.ascending !== false;
      return this;
    }
    limit(n: number) { this.maxLimit = n; return this; }
    insert(data: any) { this.op = 'insert'; this.payload = data; return this; }
    upsert(data: any) { this.op = 'upsert'; this.payload = data; return this; }
    update(data: any) { this.op = 'update'; this.payload = data; return this; }

    private run() {
      if (!tables[this.table]) tables[this.table] = [];
      const arr = tables[this.table];

      if (this.op === 'insert' || this.op === 'upsert') {
        const items = Array.isArray(this.payload) ? this.payload : [this.payload];
        const out = items.map((item) => {
          const row = { id: item.id || crypto.randomUUID(), created_at: new Date().toISOString(), ...item };
          if (this.op === 'upsert') {
            const idx = arr.findIndex((r) => r.id === row.id || (row.organization_id && row.user_id && r.organization_id === row.organization_id && r.user_id === row.user_id));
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
      const row = Array.isArray(r.data) ? r.data[0] || null : r.data;
      return Promise.resolve({ data: row, error: row ? null : { message: 'Not found' } });
    }
    then(resolve: any, reject: any) {
      return Promise.resolve(this.run()).then(resolve, reject);
    }
  }

  const db: any = {
    from(table: string) {
      return new QueryBuilder(table);
    },
    async rpc() {
      return { data: null, error: null };
    },
    auth: {
      async getUser(jwt: string) {
        const u = authUsersMap.get(jwt);
        return u ? { data: { user: u }, error: null } : { data: { user: null }, error: { message: 'Invalid token' } };
      },
      admin: {
        async getUserById(id: string) {
          const u = authUsersMap.get(id);
          return u ? { data: { user: u }, error: null } : { data: { user: null }, error: { message: 'Not found' } };
        },
        async listUsers() {
          return { data: { users: Array.from(authUsersMap.values()) }, error: null };
        },
        async createUser(params: any) {
          const dup = Array.from(authUsersMap.values()).find((u) => u.email === params.email);
          if (dup) return { data: { user: null }, error: { message: 'User already exists' } };
          const id = crypto.randomUUID();
          const u = {
            id,
            email: params.email,
            email_confirmed_at: new Date().toISOString(),
            last_sign_in_at: null,
            user_metadata: params.user_metadata || {},
          };
          authUsersMap.set(id, u);
          return { data: { user: u }, error: null };
        },
        async updateUserById(id: string, params: any) {
          const u = authUsersMap.get(id);
          if (!u) return { data: { user: null }, error: { message: 'Not found' } };
          Object.assign(u, params);
          return { data: { user: u }, error: null };
        },
      },
    },
  };

  const callerProfiles: Record<string, { user: UserProfile; perms: Record<string, string[]> }> = {
    [ADMIN_A]: {
      user: { id: ADMIN_A, fullName: 'Alpha Admin', email: 'admin@alpha.test', avatarInitials: 'AA', isPlatformSuperAdmin: false },
      perms: { [ORG_A]: ['org.manage', 'staff.manage', 'staff.read'] },
    },
    [EXISTING_USER_ID]: {
      user: { id: EXISTING_USER_ID, fullName: 'Existing Multi', email: 'existing.multi@alpha.test', avatarInitials: 'EM', isPlatformSuperAdmin: false },
      perms: { [ORG_B]: ['okr.self'] },
    },
    [OTHER_SIGNED_IN_ID]: {
      user: { id: OTHER_SIGNED_IN_ID, fullName: 'Someone Else', email: 'someone.else@alpha.test', avatarInitials: 'SE', isPlatformSuperAdmin: false },
      perms: { [ORG_A]: ['okr.self'] },
    },
  };

  const app = createApiApp({
    okr: {
      serviceDb: db,
      authAdminDb: db,
      requireAuth: (req: any, res, next) => {
        const uid = String(req.headers['x-test-user'] || '');
        if (!callerProfiles[uid]) return res.status(401).json({ error: 'Unauthorized' });
        req.user = callerProfiles[uid].user;
        next();
      },
      assertOrgAccess: async (req: any, res, orgId: string, perm?: string | string[]) => {
        const uid = req.user?.id;
        const p = callerProfiles[uid]?.perms[orgId] || [];
        const required = Array.isArray(perm) ? perm : perm ? [perm] : [];
        if (!p.length || (required.length > 0 && !required.some((r) => p.includes(r)))) {
          res.status(403).json({ error: 'Forbidden' });
          return false;
        }
        return true;
      },
    },
  });

  return { app, db, tables, authUsersMap };
}

async function startServer(app: any) {
  const server = http.createServer(app);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const addr = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    close: () => new Promise<void>((r) => server.close(() => r())),
  };
}

test('Unique staff dashboard access links: hashed storage, regeneration/revocation, mismatch refusal, atomic consumption, and existing-account protection', async () => {
  const { app, tables, authUsersMap } = createInvitationTestHarness();
  const srv = await startServer(app);

  try {
    // 1. Non-admin cannot generate an access link
    const forbiddenGen = await fetch(`${srv.baseUrl}/api/bi/staff/${STAFF_NEW_ID}/access-link`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-test-user': OTHER_SIGNED_IN_ID,
        'X-Organization-Id': ORG_A,
      },
      body: JSON.stringify({ organizationId: ORG_A }),
    });
    assert.equal(forbiddenGen.status, 403);

    // 2. Admin generates link #1 -> returns one-time /staff-invite?token=... URL and hashes token in DB
    const gen1Res = await fetch(`${srv.baseUrl}/api/bi/staff/${STAFF_NEW_ID}/access-link`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-test-user': ADMIN_A,
        'X-Organization-Id': ORG_A,
      },
      body: JSON.stringify({ organizationId: ORG_A, expiresInHours: 48 }),
    });
    assert.equal(gen1Res.status, 201);
    const gen1 = await gen1Res.json();
    assert.ok(gen1.inviteUrl.startsWith('https://crm.example.com/staff-invite?token='));
    const token1 = new URL(gen1.inviteUrl).searchParams.get('token')!;
    assert.ok(token1 && token1.length >= 24);
    assert.equal(tables.staff_access_invitations.length, 1);
    assert.match(tables.staff_access_invitations[0].token_hash, /^[a-f0-9]{64}$/);
    assert.equal(tables.staff_access_invitations[0].token_hash.includes(token1), false);

    // 3. GET /api/bi/staff and GET access-link NEVER return raw token or token_hash
    const staffListRes = await fetch(`${srv.baseUrl}/api/bi/staff?organizationId=${ORG_A}`, {
      headers: { 'x-test-user': ADMIN_A, 'X-Organization-Id': ORG_A },
    });
    const staffListText = await staffListRes.text();
    assert.equal(staffListText.includes(token1), false);
    assert.equal(staffListText.includes(tables.staff_access_invitations[0].token_hash), false);

    const statusRes = await fetch(`${srv.baseUrl}/api/bi/staff/${STAFF_NEW_ID}/access-link`, {
      headers: { 'x-test-user': ADMIN_A, 'X-Organization-Id': ORG_A },
    });
    const statusText = await statusRes.text();
    assert.equal(statusText.includes(token1), false);
    assert.equal(statusText.includes('tokenHash'), false);

    // 4. Regenerating revokes token1 immediately and issues token2
    const gen2Res = await fetch(`${srv.baseUrl}/api/bi/staff/${STAFF_NEW_ID}/access-link`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-test-user': ADMIN_A,
        'X-Organization-Id': ORG_A,
      },
      body: JSON.stringify({ organizationId: ORG_A }),
    });
    assert.equal(gen2Res.status, 201);
    const gen2 = await gen2Res.json();
    const token2 = new URL(gen2.inviteUrl).searchParams.get('token')!;
    assert.notEqual(token1, token2);

    const oldValidate = await fetch(
      `${srv.baseUrl}/api/staff-invitations/validate?token=${encodeURIComponent(token1)}`
    );
    assert.equal(oldValidate.status, 410);

    // 5. Explicit revocation invalidates token2; then generate token3
    const revokeRes = await fetch(
      `${srv.baseUrl}/api/bi/staff/${STAFF_NEW_ID}/access-link/revoke`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-test-user': ADMIN_A, 'X-Organization-Id': ORG_A },
        body: JSON.stringify({ organizationId: ORG_A }),
      }
    );
    assert.equal(revokeRes.status, 200);
    const revValidate = await fetch(
      `${srv.baseUrl}/api/staff-invitations/validate?token=${encodeURIComponent(token2)}`
    );
    assert.equal(revValidate.status, 410);

    const gen3Res = await fetch(`${srv.baseUrl}/api/bi/staff/${STAFF_NEW_ID}/access-link`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-test-user': ADMIN_A,
        'X-Organization-Id': ORG_A,
      },
      body: JSON.stringify({ organizationId: ORG_A }),
    });
    const gen3 = await gen3Res.json();
    const token3 = new URL(gen3.inviteUrl).searchParams.get('token')!;

    // 6. Malformed & expired token validation checks
    const badValidate = await fetch(`${srv.baseUrl}/api/staff-invitations/validate?token=bad`);
    assert.equal(badValidate.status, 400);

    const latestRow = tables.staff_access_invitations[tables.staff_access_invitations.length - 1];
    const savedExpiry = latestRow.expires_at;
    latestRow.expires_at = '2020-01-01T00:00:00.000Z';
    const expValidate = await fetch(
      `${srv.baseUrl}/api/staff-invitations/validate?token=${encodeURIComponent(token3)}`
    );
    assert.equal(expValidate.status, 410);
    // Restore pending status for valid completion test
    latestRow.status = 'pending';
    latestRow.expires_at = savedExpiry;

    // 7. Valid token returns safe onboarding details
    const okValidate = await fetch(
      `${srv.baseUrl}/api/staff-invitations/validate?token=${encodeURIComponent(token3)}`
    );
    assert.equal(okValidate.status, 200);
    const okJson = await okValidate.json();
    assert.equal(okJson.valid, true);
    assert.equal(okJson.invitation.email, 'kemi@alpha.test');
    assert.equal(okJson.invitation.organizationId, ORG_A);

    // 8. Mismatched signed-in user CANNOT claim another staff member's invite
    const mismatchClaim = await fetch(`${srv.baseUrl}/api/staff-invitations/accept`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-user': OTHER_SIGNED_IN_ID },
      body: JSON.stringify({ token: token3 }),
    });
    assert.equal(mismatchClaim.status, 403);

    // 9. Password setup completes onboarding atomically, creates Auth user, activates staff, and redirects to /staff-portal
    const completeRes = await fetch(`${srv.baseUrl}/api/staff-invitations/complete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: token3, password: 'StrongStaffPassword!123' }),
    });
    assert.equal(completeRes.status, 200);
    const completeJson = await completeRes.json();
    assert.equal(completeJson.accepted, true);
    assert.equal(completeJson.redirectPath, '/staff-portal');

    const kemiStaff = tables.staff_profiles.find((s) => s.id === STAFF_NEW_ID);
    assert.equal(kemiStaff.employment_status, 'active');
    assert.equal(kemiStaff.invite_status, 'active');
    assert.equal(kemiStaff.password_setup_required, false);
    assert.ok(kemiStaff.auth_user_id);
    assert.ok(tables.organization_members.some((m) => m.organization_id === ORG_A && m.user_id === kemiStaff.auth_user_id));

    // 10. One-time consumption: reusing token3 fails with 410
    const replayRes = await fetch(`${srv.baseUrl}/api/staff-invitations/complete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: token3, password: 'AnotherPassword!123' }),
    });
    assert.equal(replayRes.status, 410);

    // 11. Existing Auth account (multi-org) cannot have its password overwritten via complete; must sign in & accept
    const existingGen = await fetch(`${srv.baseUrl}/api/bi/staff/${STAFF_EXISTING_ID}/access-link`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-user': ADMIN_A, 'X-Organization-Id': ORG_A },
      body: JSON.stringify({ organizationId: ORG_A }),
    });
    const existingUrl = (await existingGen.json()).inviteUrl;
    const existingToken = new URL(existingUrl).searchParams.get('token')!;

    const overwriteAttempt = await fetch(`${srv.baseUrl}/api/staff-invitations/complete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: existingToken, password: 'AttemptOverwrite!999' }),
    });
    assert.equal(overwriteAttempt.status, 409);
    const overwriteJson = await overwriteAttempt.json();
    assert.equal(overwriteJson.requiresSignIn, true);

    const authCountBefore = authUsersMap.size;
    const acceptExistingRes = await fetch(`${srv.baseUrl}/api/staff-invitations/accept`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-user': EXISTING_USER_ID },
      body: JSON.stringify({ token: existingToken }),
    });
    assert.equal(acceptExistingRes.status, 200);
    assert.equal(authUsersMap.size, authCountBefore); // No duplicate Auth user created
    assert.ok(tables.organization_members.some((m) => m.organization_id === ORG_A && m.user_id === EXISTING_USER_ID));
  } finally {
    await srv.close();
  }
});
