import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import { createApiApp } from '../server.ts';
import {
  AI_FORECAST_LABEL,
  calculateDailyPerformanceScores,
  collectBiBusinessEvidence,
  computeAppraisalMetricsFromRecords,
  generateGoalExecutionPlanAi,
} from '../server/okrPerformanceEngine.ts';
import type { OpenAiTextClient } from '../server/paddyArchitect.ts';
import type { UserProfile } from '../src/types/dspSmart.ts';

const ORG_A = '11111111-1111-4111-8111-111111111111';
const ORG_B = '22222222-2222-4222-8222-222222222222';
const USER_ADMIN_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const USER_MANAGER_A = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const USER_STAFF_A = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const USER_STAFF_A2 = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const USER_ADMIN_B = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';

function createOkrMockDb(seedRichData = true) {
  const tables: Record<string, any[]> = {
    organizations: [
      { id: ORG_A, name: 'Alpha Growth Ltd', industry: 'SaaS', currency: 'NGN', status: 'active' },
      { id: ORG_B, name: 'Beta Retail Co', industry: 'Retail', currency: 'USD', status: 'active' },
    ],
    organization_brand_profiles: [],
    ai_knowledge_documents: [],
    contacts: seedRichData
      ? [
          { id: 'c1', organization_id: ORG_A, status: 'active' },
          { id: 'c2', organization_id: ORG_A, status: 'active' },
        ]
      : [],
    opportunities: seedRichData
      ? [
          { id: 'o1', organization_id: ORG_A, stage_name: 'Won', estimated_value_minor: 50000000 },
          { id: 'o2', organization_id: ORG_A, stage_name: 'Qualified', estimated_value_minor: 25000000 },
        ]
      : [],
    finance_transactions: seedRichData
      ? [
          {
            id: 'f1',
            organization_id: ORG_A,
            status: 'verified',
            transaction_type: 'revenue',
            amount_minor: 50000000,
          },
        ]
      : [],
    marketing_campaigns: [],
    ad_campaigns: seedRichData
      ? [
          {
            id: 'a1',
            organization_id: ORG_A,
            status: 'active',
            reported_spend_minor: 10000000,
            reported_conversions: 12,
          },
        ]
      : [],
    content_posts: seedRichData
      ? [{ id: 'p1', organization_id: ORG_A, status: 'published' }]
      : [],
    business_goals: [
      {
        id: '91111111-1111-4111-8111-111111111111',
        organization_id: ORG_A,
        title: 'Reach 100 Qualified Leads',
        description: 'Scale outbound + Meta lead funnel',
        metric_key: 'leads',
        baseline_value: 2,
        target_value: 100,
        current_value: 2,
        unit: 'leads',
        starts_on: '2026-12-16',
        due_on: '2027-01-31',
        status: 'active',
        plan_status: 'none',
        default_daily_success_threshold: 85,
        business_goal_actions: [],
      },
    ],
    business_goal_actions: [],
    staff_profiles: [
      {
        id: '51111111-1111-4111-8111-111111111111',
        organization_id: ORG_A,
        auth_user_id: USER_MANAGER_A,
        first_name: 'Amaka',
        last_name: 'Obi',
        username: 'amaka.obi',
        email: 'amaka@alpha.test',
        phone: '',
        department: 'Growth',
        job_title: 'Growth Manager',
        employment_status: 'active',
        role_key: 'client_manager',
        manager_staff_id: null,
        daily_success_threshold: 85,
        invite_status: 'active',
        password_setup_required: false,
        created_at: '2026-12-01T00:00:00.000Z',
      },
      {
        id: '52222222-2222-4222-8222-222222222222',
        organization_id: ORG_A,
        auth_user_id: USER_STAFF_A,
        first_name: 'Tunde',
        last_name: 'Bello',
        username: 'tunde.bello',
        email: 'tunde@alpha.test',
        phone: '',
        department: 'Sales',
        job_title: 'SDR',
        employment_status: 'active',
        role_key: 'client_staff',
        manager_staff_id: '51111111-1111-4111-8111-111111111111',
        daily_success_threshold: 85,
        invite_status: 'active',
        password_setup_required: false,
        created_at: '2026-12-02T00:00:00.000Z',
      },
      {
        id: '53333333-3333-4333-8333-333333333333',
        organization_id: ORG_A,
        auth_user_id: USER_STAFF_A2,
        first_name: 'Chidi',
        last_name: 'Nwosu',
        username: 'chidi.nwosu',
        email: 'chidi@alpha.test',
        phone: '',
        department: 'Sales',
        job_title: 'SDR',
        employment_status: 'active',
        role_key: 'client_staff',
        manager_staff_id: '51111111-1111-4111-8111-111111111111',
        daily_success_threshold: 85,
        invite_status: 'active',
        password_setup_required: false,
        created_at: '2026-12-03T00:00:00.000Z',
      },
      {
        id: '59999999-9999-4999-8999-999999999999',
        organization_id: ORG_B,
        auth_user_id: USER_ADMIN_B,
        first_name: 'Beta',
        last_name: 'Owner',
        username: 'beta.owner',
        email: 'owner@beta.test',
        phone: '',
        department: 'Executive',
        job_title: 'Owner',
        employment_status: 'active',
        role_key: 'client_owner',
        manager_staff_id: null,
        daily_success_threshold: 85,
        invite_status: 'active',
        password_setup_required: false,
        created_at: '2026-12-01T00:00:00.000Z',
      },
    ],
    okr_objectives: [],
    okr_key_results: [],
    okr_kpis: [],
    okr_goal_assignments: [],
    daily_deliverables: [],
    daily_performance_reports: [],
    deliverable_evidence_attachments: [],
    performance_appraisals: [],
    appraisal_salary_approvals: [],
    staff_access_invitations: [],
    in_app_notifications: [],
    user_profiles: [],
    organization_members: [
      { organization_id: ORG_A, user_id: USER_ADMIN_A, role_id: 'r_owner', membership_status: 'active' },
      { organization_id: ORG_A, user_id: USER_MANAGER_A, role_id: 'r_mgr', membership_status: 'active' },
      { organization_id: ORG_A, user_id: USER_STAFF_A, role_id: 'r_staff', membership_status: 'active' },
      { organization_id: ORG_A, user_id: USER_STAFF_A2, role_id: 'r_staff', membership_status: 'active' },
      { organization_id: ORG_B, user_id: USER_ADMIN_B, role_id: 'r_owner', membership_status: 'active' },
    ],
    roles: [
      {
        id: 'r_owner',
        key: 'org_owner',
        permissions: [
          'org.manage',
          'team.manage',
          'staff.read',
          'staff.manage',
          'okr.read',
          'okr.review',
          'reports.read',
          'appraisal.manage',
          'salary.approve',
          'approvals.review',
          'ai.use',
        ],
      },
      {
        id: 'r_mgr',
        key: 'org_manager',
        permissions: [
          'reports.read',
          'okr.read',
          'okr.review',
          'deliverables.read',
          'deliverables.review',
          'staff.read',
          'appraisal.manage',
          'approvals.review',
          'ai.use',
        ],
      },
      {
        id: 'r_staff',
        key: 'org_staff',
        permissions: ['okr.self', 'deliverables.self', 'reports.self'],
      },
    ],
    organization_roles: [
      { id: 'r_owner', organization_id: ORG_A, role_key: 'org_owner', name: 'Owner' },
      { id: 'r_admin', organization_id: ORG_A, role_key: 'org_admin', name: 'Admin' },
      { id: 'r_mgr', organization_id: ORG_A, role_key: 'org_manager', name: 'Manager' },
      { id: 'r_staff', organization_id: ORG_A, role_key: 'org_staff', name: 'Staff' },
    ],
    organization_permissions: [
      ...[
        'org.manage',
        'team.manage',
        'staff.read',
        'staff.manage',
        'okr.read',
        'okr.review',
        'reports.read',
        'appraisal.manage',
        'salary.approve',
        'approvals.review',
        'ai.use',
      ].map((permission_key) => ({ role_id: 'r_owner', permission_key })),
      ...[
        'reports.read',
        'okr.read',
        'okr.review',
        'deliverables.read',
        'deliverables.review',
        'staff.read',
        'appraisal.manage',
        'approvals.review',
        'ai.use',
      ].map((permission_key) => ({ role_id: 'r_mgr', permission_key })),
      ...['okr.self', 'deliverables.self', 'reports.self'].map((permission_key) => ({
        role_id: 'r_staff',
        permission_key,
      })),
    ],
    organization_subscriptions: [
      {
        id: 'sub_a',
        organization_id: ORG_A,
        plan_id: 'plan_growth',
        status: 'active',
        lifecycle_state: 'active',
        expiration_behavior: 'read_only',
        seats_limit: 25,
      },
    ],
    subscription_plans: [
      {
        id: 'plan_growth',
        plan_key: 'growth',
        name: 'Growth',
        is_active: true,
        limits: { aiRequests: 5000, users: 25 },
      },
    ],
    organization_usage_counters: [],
    platform_settings: [],
    audit_logs: [],
  };

  const authInvites: any[] = [];
  const authCreatedUsers: any[] = [];
  const authDeletedUsers: any[] = [];
  const authResets: any[] = [];
  const authBans: any[] = [];

  class QueryBuilder {
    private table: string;
    private filters: Array<(row: any) => boolean> = [];
    private op: 'select' | 'insert' | 'update' | 'upsert' | 'delete' = 'select';
    private payload: any = null;
    private orderCol: string | null = null;
    private orderAsc = true;
    private maxLimit: number | null = null;

    constructor(table: string) {
      this.table = table;
    }

    select() {
      return this;
    }
    eq(col: string, val: any) {
      this.filters.push((r) => r[col] === val);
      return this;
    }
    neq(col: string, val: any) {
      this.filters.push((r) => r[col] !== val);
      return this;
    }
    not(col: string, operator: string, val: any) {
      if (operator === 'is' && val === null) this.filters.push((r) => r[col] !== null && r[col] !== undefined);
      else if (operator === 'eq') this.filters.push((r) => r[col] !== val);
      else throw new Error(`Unsupported mock not() operator: ${operator}`);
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
    delete() {
      this.op = 'delete';
      return this;
    }

    private run() {
      if (!tables[this.table]) tables[this.table] = [];
      const arr = tables[this.table];

      if (this.op === 'insert' || this.op === 'upsert') {
        const items = Array.isArray(this.payload) ? this.payload : [this.payload];
        const out = items.map((item) => {
          const row = {
            id: item.id || crypto.randomUUID(),
            created_at: item.created_at || new Date().toISOString(),
            ...item,
          };
          if (this.op === 'upsert') {
            const idx = arr.findIndex((r) => r.id === row.id);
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
        for (const r of matched) {
          Object.assign(r, this.payload);
        }
        return { data: matched, error: null };
      }

      if (this.op === 'delete') {
        tables[this.table] = arr.filter((r) => !this.filters.every((fn) => fn(r)));
        return { data: matched, error: null };
      }

      let res = [...matched];
      if (this.orderCol) {
        const col = this.orderCol;
        const asc = this.orderAsc;
        res.sort((a, b) =>
          String(a[col] || '').localeCompare(String(b[col] || '')) * (asc ? 1 : -1)
        );
      }
      if (this.maxLimit !== null) {
        res = res.slice(0, this.maxLimit);
      }
      return { data: res, error: null };
    }

    maybeSingle() {
      const r = this.run();
      if (Array.isArray(r.data)) {
        return Promise.resolve({ data: r.data[0] || null, error: r.error });
      }
      return Promise.resolve(r);
    }

    single() {
      const r = this.run();
      const row = Array.isArray(r.data) ? r.data[0] || null : r.data;
      return Promise.resolve({
        data: row,
        error: row ? null : { message: 'Row not found' },
      });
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
      admin: {
        async inviteUserByEmail(email: string, opts: any) {
          const id = crypto.randomUUID();
          authInvites.push({ email, opts, id });
          return { data: { user: { id, email } }, error: null };
        },
        async createUser(params: any) {
          const id = crypto.randomUUID();
          authCreatedUsers.push({
            id,
            email: params.email,
            hasPassword: Boolean(params.password),
          });
          return { data: { user: { id, email: params.email } }, error: null };
        },
        async generateLink(params: any) {
          authResets.push(params);
          return { data: { properties: { action_link: 'https://auth.example/reset' } }, error: null };
        },
        async updateUserById(userId: string, params: any) {
          authBans.push({ userId, params });
          return { data: { user: { id: userId } }, error: null };
        },
        async deleteUser(userId: string) {
          authDeletedUsers.push(userId);
          return { data: {}, error: null };
        },
      },
    },
  };

  return { db, tables, authInvites, authCreatedUsers, authDeletedUsers, authResets, authBans };
}

function createHarness(seedRichData = true) {
  const { db, tables, authInvites, authCreatedUsers, authResets, authBans } =
    createOkrMockDb(seedRichData);

  const userProfiles: Record<string, { user: UserProfile; perms: Record<string, string[]> }> = {
    [USER_ADMIN_A]: {
      user: {
        id: USER_ADMIN_A,
        fullName: 'Alpha Admin',
        email: 'admin@alpha.test',
        avatarInitials: 'AA',
        isPlatformSuperAdmin: false,
      },
      perms: {
        [ORG_A]: [
          'org.manage',
          'team.manage',
          'staff.read',
          'staff.manage',
          'okr.read',
          'okr.review',
          'reports.read',
          'appraisal.manage',
          'salary.approve',
          'approvals.review',
          'ai.use',
        ],
      },
    },
    [USER_MANAGER_A]: {
      user: {
        id: USER_MANAGER_A,
        fullName: 'Amaka Obi',
        email: 'amaka@alpha.test',
        avatarInitials: 'AO',
        isPlatformSuperAdmin: false,
      },
      perms: {
        [ORG_A]: [
          'reports.read',
          'okr.read',
          'okr.review',
          'deliverables.read',
          'deliverables.review',
          'staff.read',
          'appraisal.manage',
          'approvals.review',
          'ai.use',
        ],
      },
    },
    [USER_STAFF_A]: {
      user: {
        id: USER_STAFF_A,
        fullName: 'Tunde Bello',
        email: 'tunde@alpha.test',
        avatarInitials: 'TB',
        isPlatformSuperAdmin: false,
      },
      perms: {
        [ORG_A]: ['okr.self', 'deliverables.self', 'reports.self'],
      },
    },
    [USER_STAFF_A2]: {
      user: {
        id: USER_STAFF_A2,
        fullName: 'Chidi Nwosu',
        email: 'chidi@alpha.test',
        avatarInitials: 'CN',
        isPlatformSuperAdmin: false,
      },
      perms: {
        [ORG_A]: ['okr.self', 'deliverables.self', 'reports.self'],
      },
    },
    [USER_ADMIN_B]: {
      user: {
        id: USER_ADMIN_B,
        fullName: 'Beta Admin',
        email: 'admin@beta.test',
        avatarInitials: 'BA',
        isPlatformSuperAdmin: false,
      },
      perms: {
        [ORG_B]: ['org.manage', 'staff.read', 'staff.manage', 'okr.read', 'reports.read'],
      },
    },
  };

  const requireAuth = (req: any, res: any, next: any) => {
    const auth = String(req.headers.authorization || '');
    const uid = auth.replace(/^Bearer\s+/i, '').trim();
    if (!uid || !userProfiles[uid]) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
    req.user = userProfiles[uid].user;
    req.isPlatformAdmin = false;
    req.dbClient = db;
    next();
  };

  const assertOrgAccess = async (
    req: any,
    res: any,
    orgId: string,
    requiredPerm?: string | string[]
  ) => {
    const profile = userProfiles[req.user?.id];
    const perms = profile?.perms?.[orgId];
    if (!perms) {
      res.status(403).json({ error: 'Workspace access denied.' });
      return false;
    }
    if (!requiredPerm) return true;
    const needed = Array.isArray(requiredPerm) ? requiredPerm : [requiredPerm];
    if (!needed.some((p) => perms.includes(p))) {
      res.status(403).json({ error: 'Insufficient permission.' });
      return false;
    }
    return true;
  };

  const mockAiClient: OpenAiTextClient = {
    async generateJson({ prompt }) {
      const parsedPrompt = JSON.parse(prompt);
      const isForecast = parsedPrompt.evidenceMode === 'forecast';
      return {
        modelUsed: 'gpt-4o',
        promptTokens: 400,
        completionTokens: 320,
        totalTokens: 720,
        data: {
          objective: {
            title: 'Build predictable outbound & paid acquisition funnel to reach 100 qualified leads',
            description: 'Combine structured SDR outreach and verified CRM qualification.',
            timeframeLabel: 'Q1 Execution',
          },
          keyResults: [
            {
              title: 'Generate 100 qualified CRM pipeline opportunities',
              description: 'Measured via qualified CRM stage progression',
              baselineValue: isForecast ? null : 2,
              baselineStatus: isForecast ? 'unknown' : 'measured',
              targetValue: 100,
              unit: 'leads',
              measurementMethod: 'Count of Qualified/Won opportunities in DSP CRM',
              dataSource: 'CRM Opportunities',
              reportingFrequency: 'weekly',
              ownerStaffId: '52222222-2222-4222-8222-222222222222',
            },
          ],
          kpis: [
            {
              keyResultIndex: 0,
              name: 'CRM Total Contacts',
              description: 'Synced directly from workspace CRM contacts',
              unit: 'contacts',
              baselineValue: isForecast ? null : 2,
              baselineStatus: isForecast ? 'unknown' : 'measured',
              targetValue: 200,
              reportingFrequency: 'daily',
              measurementSourceType: 'system_crm',
              measurementQueryKey: 'crm_total_contacts',
              successThreshold: 85,
              ownerStaffId: '52222222-2222-4222-8222-222222222222',
            },
            {
              keyResultIndex: 0,
              name: 'Manual Outbound Discovery Calls',
              description: 'Calls logged manually by SDR',
              unit: 'calls',
              baselineValue: null,
              baselineStatus: 'unknown',
              targetValue: 25,
              reportingFrequency: 'daily',
              measurementSourceType: 'manual_reported',
              measurementQueryKey: 'manual',
              successThreshold: 85,
              ownerStaffId: '52222222-2222-4222-8222-222222222222',
            },
          ],
          dailyDeliverables: [
            {
              keyResultIndex: 0,
              kpiIndex: 0,
              assignedStaffId: '52222222-2222-4222-8222-222222222222',
              title: 'Publish 25 personalized outbound emails and log CRM responses',
              instructions: 'Send targeted outreach using approved offer messaging.',
              expectedOutput: '25 sent records logged with prospect status in CRM',
              successCriteria: [
                'All 25 outbound emails personalized and dispatched before 16:00',
                'CRM sheet or URL attached as evidence',
              ],
              dayOffset: 0,
              dueTime: '17:00',
              priority: 'high',
              weightPoints: 60,
              requiresEvidence: true,
              expectedKrContribution: 'Builds top-of-funnel qualified leads',
            },
            {
              keyResultIndex: 0,
              kpiIndex: 1,
              assignedStaffId: '52222222-2222-4222-8222-222222222222',
              title: 'Complete 10 discovery follow-up calls and update CRM stage notes',
              instructions: 'Call inbound and warm prospects.',
              expectedOutput: '10 completed call summaries in CRM',
              successCriteria: [
                '10 call outcomes documented',
                'Next action dates assigned for qualified leads',
              ],
              dayOffset: 0,
              dueTime: '17:30',
              priority: 'medium',
              weightPoints: 40,
              requiresEvidence: false,
              expectedKrContribution: 'Converts warm leads into Qualified stage',
            },
          ],
          forecastData: isForecast
            ? {
                forecastLabel: AI_FORECAST_LABEL,
                confidenceLevel: 'low',
                proposedBaselineAssumptions: ['Assumes 10% reply-to-lead conversion'],
                expectedTargetRange: '80 to 110 leads over 45 days',
                estimatedDailyActivityRequirements: ['25 outbound touches + 10 calls/day'],
                estimatedWeeklyMilestones: [
                  { week: 1, milestone: 'Validate outreach cadence', targetMetric: '15 leads' },
                ],
                requiredResources: ['1 dedicated SDR', 'CRM lead list'],
                majorRisks: ['Insufficient baseline reply rate data'],
                dataRequiredToImproveAccuracy: ['First 14 days of CRM conversion telemetry'],
              }
            : null,
        },
      };
    },
  };

  const app = createApiApp({
    okr: {
      serviceDb: db,
      authAdminDb: db,
      requireAuth,
      assertOrgAccess,
      textClient: mockAiClient,
    },
  });

  return { app, db, tables, authInvites, authCreatedUsers, authResets, authBans };
}

async function startTestServer(app: any) {
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;
  return {
    baseUrl,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

async function reqJson(
  baseUrl: string,
  path: string,
  opts: { method?: string; userId: string; orgId?: string; body?: any }
) {
  const res = await fetch(`${baseUrl}${path}`, {
    method: opts.method || 'GET',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${opts.userId}`,
      ...(opts.orgId ? { 'X-Organization-Id': opts.orgId } : {}),
    },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json };
}

test('calculateDailyPerformanceScores computes exact weighted reported/verified/approved scores without double counting or auto-failing missing reports', () => {
  // Missing / unreported deliverables stay unreported
  const emptyDay = calculateDailyPerformanceScores(
    [{ id: 'd1', weightPoints: 50, executionStatus: 'pending', reviewStatus: 'unreported' }],
    85
  );
  assert.equal(emptyDay.outcome, 'unreported');
  assert.equal(emptyDay.reportedPercentage, 0);
  assert.equal(emptyDay.approvedPercentage, 0);

  // Mixed completion + partial + blocked + duplicate id deduplication
  const mixed = calculateDailyPerformanceScores(
    [
      {
        id: 'd1',
        weightPoints: 60,
        executionStatus: 'completed',
        reviewStatus: 'approved',
        completionRatio: 1,
      },
      {
        // Duplicate id should not double-count
        id: 'd1',
        weightPoints: 60,
        executionStatus: 'completed',
        reviewStatus: 'approved',
        completionRatio: 1,
      },
      {
        id: 'd2',
        weightPoints: 40,
        executionStatus: 'partially_completed',
        reviewStatus: 'submitted_for_review',
        completionRatio: 0.5,
      },
      {
        id: 'd3',
        weightPoints: 20,
        executionStatus: 'blocked',
        reviewStatus: 'returned_for_correction',
        completionRatio: 0,
      },
    ],
    80
  );

  // Total weight = 60 + 40 + 20 = 120
  // Reported earned = 60*1 + 40*0.5 + 20*0 = 80 => 66.67%
  // Approved earned = 60*1 = 60 => 50% (pending/returned items NOT counted in approvedPercentage)
  assert.equal(mixed.totalAssignedWeight, 120);
  assert.equal(mixed.reportedPercentage, 66.67);
  assert.equal(mixed.approvedPercentage, 50);
  assert.equal(mixed.blockedCount, 1);
  assert.equal(mixed.completedCount, 1);
  assert.equal(mixed.partialCount, 1);
  assert.equal(mixed.returnedCount, 1);
});

test('collectBiBusinessEvidence & generateGoalExecutionPlanAi switch cleanly between Forecast Mode and Evidence-Based Mode', async () => {
  const emptyHarness = createOkrMockDb(false);
  const { evidence: emptyEv, metrics: emptyMetrics } = await collectBiBusinessEvidence(
    emptyHarness.db,
    ORG_A
  );
  assert.equal(emptyEv.hasSufficientHistoricalData, false);
  assert.equal(emptyEv.evidenceMode, 'forecast');
  assert.equal(emptyEv.forecastLabel, AI_FORECAST_LABEL);

  const forecastPlan = await generateGoalExecutionPlanAi({
    goal: emptyHarness.tables.business_goals[0],
    evidence: emptyEv,
    metrics: emptyMetrics,
    staffList: [],
    textClient: {
      async generateJson() {
        return {
          modelUsed: 'gpt-4o',
          promptTokens: 100,
          completionTokens: 100,
          totalTokens: 200,
          data: {
            objective: { title: 'Launch acquisition baseline', description: 'Test', timeframeLabel: '30 days' },
            keyResults: [
              {
                title: 'Reach 50 qualified leads',
                baselineStatus: 'unknown',
                baselineValue: null,
                targetValue: 50,
                unit: 'leads',
                measurementMethod: 'CRM count',
                dataSource: 'CRM',
              },
            ],
            kpis: [],
            dailyDeliverables: [],
            forecastData: { forecastLabel: AI_FORECAST_LABEL, confidenceLevel: 'low' },
          },
        };
      },
    },
  });
  assert.equal(forecastPlan.evidenceMode, 'forecast');
  assert.equal(forecastPlan.keyResults[0].baselineStatus, 'unknown');
  assert.equal(forecastPlan.keyResults[0].baselineValue, null);
  assert.equal(forecastPlan.forecastData?.forecastLabel, AI_FORECAST_LABEL);

  const richHarness = createOkrMockDb(true);
  const { evidence: richEv } = await collectBiBusinessEvidence(richHarness.db, ORG_A);
  assert.equal(richEv.hasSufficientHistoricalData, true);
  assert.equal(richEv.evidenceMode, 'evidence_based');
  assert.ok(richEv.modulesAnalyzed.includes('CRM & Pipeline'));
  assert.ok(richEv.modulesAnalyzed.includes('Finance'));
});

test('End-to-end BI OKR workflow: plan draft/approve gate, staff auth provisioning, multi-tenant isolation, weighted reporting, manager review/revisions, and human-gated appraisals', async () => {
  const { app, tables, authInvites, authResets, authBans } = createHarness(true);
  const srv = await startTestServer(app);
  try {
    const goalId = tables.business_goals[0].id;

    // 1. Admin generates AI OKR plan -> starts in DRAFT
    const genRes = await reqJson(srv.baseUrl, `/api/bi/goals/${goalId}/generate-plan`, {
      method: 'POST',
      userId: USER_ADMIN_A,
      orgId: ORG_A,
      body: { organizationId: ORG_A },
    });
    assert.equal(genRes.status, 201);
    assert.equal(genRes.json.objective.status, 'draft');
    assert.equal(genRes.json.dailyDeliverables.length, 2);
    assert.equal(genRes.json.dailyDeliverables[0].planStatus, 'draft');

    // 2. Staff portal hides unapproved DRAFT deliverables
    const staffBeforeApprove = await reqJson(
      srv.baseUrl,
      '/api/bi/staff-portal/me?date=2026-12-16',
      { userId: USER_STAFF_A, orgId: ORG_A }
    );
    assert.equal(staffBeforeApprove.status, 200);
    assert.equal(staffBeforeApprove.json.deliverables.length, 0);

    // 3. Cross-tenant assignment rejected with 400
    const badEdit = await reqJson(srv.baseUrl, `/api/bi/goals/${goalId}/plan`, {
      method: 'PUT',
      userId: USER_ADMIN_A,
      orgId: ORG_A,
      body: {
        organizationId: ORG_A,
        deliverables: [
          {
            id: genRes.json.dailyDeliverables[0].id,
            title: 'Cross org attempt',
            assignedStaffId: '59999999-9999-4999-8999-999999999999', // ORG_B staff!
          },
        ],
      },
    });
    assert.equal(badEdit.status, 400);

    // 4. Live KPI sync updates system_crm KPI without touching manual_reported KPI
    const syncRes = await reqJson(srv.baseUrl, '/api/bi/kpis/sync-live', {
      method: 'POST',
      userId: USER_ADMIN_A,
      orgId: ORG_A,
      body: { organizationId: ORG_A },
    });
    assert.equal(syncRes.status, 200);
    assert.equal(syncRes.json.syncedCount, 1);
    assert.equal(syncRes.json.updatedKpis[0].measurementSourceType, 'system_crm');
    assert.equal(syncRes.json.updatedKpis[0].currentValue, 2);

    // 5. Pure staff cannot approve plan (403)
    const staffApproveAttempt = await reqJson(srv.baseUrl, `/api/bi/goals/${goalId}/approve-plan`, {
      method: 'POST',
      userId: USER_STAFF_A,
      orgId: ORG_A,
      body: { organizationId: ORG_A },
    });
    assert.equal(staffApproveAttempt.status, 403);

    // 6. Admin approves plan -> deliverables become active & staff receives notification
    const approveRes = await reqJson(srv.baseUrl, `/api/bi/goals/${goalId}/approve-plan`, {
      method: 'POST',
      userId: USER_ADMIN_A,
      orgId: ORG_A,
      body: { organizationId: ORG_A },
    });
    assert.equal(approveRes.status, 200);
    assert.equal(approveRes.json.approved, true);
    assert.ok(tables.in_app_notifications.some((n) => n.recipient_user_id === USER_STAFF_A));

    // 7. Staff portal now sees approved deliverables
    const staffPortal = await reqJson(
      srv.baseUrl,
      '/api/bi/staff-portal/me?date=2026-12-16',
      { userId: USER_STAFF_A, orgId: ORG_A }
    );
    assert.equal(staffPortal.status, 200);
    assert.equal(staffPortal.json.deliverables.length, 2);
    const deliv1 = staffPortal.json.deliverables.find((d: any) => d.requiresEvidence);
    const deliv2 = staffPortal.json.deliverables.find((d: any) => !d.requiresEvidence);

    // 8. Other staff (STAFF_A2) and Org B admin CANNOT access STAFF_A's deliverables or Org A staff roster
    const crossStaffUpdate = await reqJson(
      srv.baseUrl,
      `/api/bi/deliverables/${deliv1.id}/report`,
      {
        method: 'PATCH',
        userId: USER_STAFF_A2,
        orgId: ORG_A,
        body: { organizationId: ORG_A, executionStatus: 'completed' },
      }
    );
    assert.equal(crossStaffUpdate.status, 403);

    const orgBIsolation = await reqJson(srv.baseUrl, '/api/bi/staff', {
      userId: USER_ADMIN_B,
      orgId: ORG_A,
    });
    assert.equal(orgBIsolation.status, 403);

    const staffRosterBlocked = await reqJson(srv.baseUrl, '/api/bi/staff', {
      userId: USER_STAFF_A,
      orgId: ORG_A,
    });
    assert.equal(staffRosterBlocked.status, 403);

    // 9. Deliverable requiring evidence blocks completion without evidence (400)
    const missingEvidence = await reqJson(
      srv.baseUrl,
      `/api/bi/deliverables/${deliv1.id}/report`,
      {
        method: 'PATCH',
        userId: USER_STAFF_A,
        orgId: ORG_A,
        body: { organizationId: ORG_A, executionStatus: 'completed' },
      }
    );
    assert.equal(missingEvidence.status, 400);

    // Staff cannot tamper with reviewStatus
    const tamperReview = await reqJson(
      srv.baseUrl,
      `/api/bi/deliverables/${deliv2.id}/report`,
      {
        method: 'PATCH',
        userId: USER_STAFF_A,
        orgId: ORG_A,
        body: { organizationId: ORG_A, executionStatus: 'completed', reviewStatus: 'approved' },
      }
    );
    assert.equal(tamperReview.status, 403);

    // Staff reports deliv1 completed WITH evidence, and deliv2 partially completed (50%)
    const ok1 = await reqJson(srv.baseUrl, `/api/bi/deliverables/${deliv1.id}/report`, {
      method: 'PATCH',
      userId: USER_STAFF_A,
      orgId: ORG_A,
      body: {
        organizationId: ORG_A,
        executionStatus: 'completed',
        evidenceItems: [{ title: 'CRM Outreach Log', url: 'https://crm.example/log1' }],
      },
    });
    assert.equal(ok1.status, 200);

    const ok2 = await reqJson(srv.baseUrl, `/api/bi/deliverables/${deliv2.id}/report`, {
      method: 'PATCH',
      userId: USER_STAFF_A,
      orgId: ORG_A,
      body: {
        organizationId: ORG_A,
        executionStatus: 'partially_completed',
        completionRatio: 0.5,
      },
    });
    assert.equal(ok2.status, 200);

    // 10. Submit daily report -> weighted score (60*1 + 40*0.5)/100 = 80%
    const rep1 = await reqJson(srv.baseUrl, '/api/bi/daily-reports', {
      method: 'POST',
      userId: USER_STAFF_A,
      orgId: ORG_A,
      body: {
        organizationId: ORG_A,
        reportDate: '2026-12-16',
        summaryNotes: 'Completed 25 outbound emails and 5 discovery calls.',
      },
    });
    assert.equal(rep1.status, 201);
    assert.equal(rep1.json.reportedScore, 80);
    assert.equal(rep1.json.approvedScore, null);
    assert.equal(rep1.json.revisionNumber, 1);

    // Duplicate active submission blocked (409)
    const dupRep = await reqJson(srv.baseUrl, '/api/bi/daily-reports', {
      method: 'POST',
      userId: USER_STAFF_A,
      orgId: ORG_A,
      body: { organizationId: ORG_A, reportDate: '2026-12-16' },
    });
    assert.equal(dupRep.status, 409);

    // Pure staff cannot approve their own report (403)
    const selfApprove = await reqJson(
      srv.baseUrl,
      `/api/bi/daily-reports/${rep1.json.id}/review`,
      {
        method: 'POST',
        userId: USER_STAFF_A,
        orgId: ORG_A,
        body: { organizationId: ORG_A, action: 'approve' },
      }
    );
    assert.equal(selfApprove.status, 403);

    // 11. Manager returns report for correction -> staff updates deliv2 to completed -> resubmits Rev #2
    const retRes = await reqJson(
      srv.baseUrl,
      `/api/bi/daily-reports/${rep1.json.id}/review`,
      {
        method: 'POST',
        userId: USER_MANAGER_A,
        orgId: ORG_A,
        body: {
          organizationId: ORG_A,
          action: 'return_for_correction',
          reviewNotes: 'Please finish remaining 5 calls.',
        },
      }
    );
    assert.equal(retRes.status, 200);
    assert.equal(retRes.json.status, 'returned_for_correction');

    await reqJson(srv.baseUrl, `/api/bi/deliverables/${deliv2.id}/report`, {
      method: 'PATCH',
      userId: USER_STAFF_A,
      orgId: ORG_A,
      body: { organizationId: ORG_A, executionStatus: 'completed' },
    });

    const rep2 = await reqJson(srv.baseUrl, '/api/bi/daily-reports', {
      method: 'POST',
      userId: USER_STAFF_A,
      orgId: ORG_A,
      body: {
        organizationId: ORG_A,
        reportDate: '2026-12-16',
        summaryNotes: 'All 10 discovery calls completed.',
      },
    });
    assert.equal(rep2.status, 201);
    assert.equal(rep2.json.revisionNumber, 2);
    assert.equal(rep2.json.previousReportId, rep1.json.id);
    assert.equal(rep2.json.reportedScore, 100);

    // Manager approves Rev #2 -> approvedScore becomes 100, deliverable becomes immutable to staff
    const approveRep2 = await reqJson(
      srv.baseUrl,
      `/api/bi/daily-reports/${rep2.json.id}/review`,
      {
        method: 'POST',
        userId: USER_MANAGER_A,
        orgId: ORG_A,
        body: { organizationId: ORG_A, action: 'approve', reviewNotes: 'Great execution.' },
      }
    );
    assert.equal(approveRep2.status, 200);
    assert.equal(approveRep2.json.status, 'approved');
    assert.equal(approveRep2.json.approvedScore, 100);

    const lockedEdit = await reqJson(srv.baseUrl, `/api/bi/deliverables/${deliv1.id}/report`, {
      method: 'PATCH',
      userId: USER_STAFF_A,
      orgId: ORG_A,
      body: { organizationId: ORG_A, executionStatus: 'blocked' },
    });
    assert.equal(lockedEdit.status, 409);

    // 12. Staff provisioning via Supabase Auth (no plaintext password stored), password reset, deactivate
    const newStaffRes = await reqJson(srv.baseUrl, '/api/bi/staff', {
      method: 'POST',
      userId: USER_ADMIN_A,
      orgId: ORG_A,
      body: {
        organizationId: ORG_A,
        firstName: 'Ngozi',
        lastName: 'Eze',
        username: 'ngozi.eze',
        email: 'ngozi@alpha.test',
        department: 'Content',
        jobTitle: 'Content Strategist',
        roleKey: 'client_staff',
        dailySuccessThreshold: 85,
      },
    });
    assert.equal(newStaffRes.status, 201);
    assert.equal(authInvites.length, 1);
    const storedNgozi = tables.staff_profiles.find((s) => s.id === newStaffRes.json.id);
    assert.equal('password' in storedNgozi, false);
    assert.equal('initialPassword' in storedNgozi, false);

    const resetRes = await reqJson(
      srv.baseUrl,
      `/api/bi/staff/${newStaffRes.json.id}/password-reset`,
      { method: 'POST', userId: USER_ADMIN_A, orgId: ORG_A, body: { organizationId: ORG_A } }
    );
    assert.equal(resetRes.status, 200);
    assert.equal(authResets.length, 1);

    const deactRes = await reqJson(srv.baseUrl, `/api/bi/staff/${newStaffRes.json.id}`, {
      method: 'PATCH',
      userId: USER_ADMIN_A,
      orgId: ORG_A,
      body: { organizationId: ORG_A, employmentStatus: 'deactivated' },
    });
    assert.equal(deactRes.status, 200);
    assert.equal(deactRes.json.employmentStatus, 'deactivated');
    // Tenant deactivation MUST NOT issue a global Supabase Auth ban
    assert.equal(authBans.length, 0);

    // Duplicate email & username in same workspace are rejected BEFORE Auth creation
    const dupEmailRes = await reqJson(srv.baseUrl, '/api/bi/staff', {
      method: 'POST',
      userId: USER_ADMIN_A,
      orgId: ORG_A,
      body: {
        organizationId: ORG_A,
        firstName: 'Duplicate',
        lastName: 'User',
        username: 'unique.handle',
        email: 'ngozi@alpha.test',
        department: 'Content',
        jobTitle: 'Writer',
        roleKey: 'client_staff',
      },
    });
    assert.equal(dupEmailRes.status, 409);

    // 13. Appraisal creation from real metrics + strict salary.approve separation + finalized lock
    const appRes = await reqJson(srv.baseUrl, '/api/bi/appraisals', {
      method: 'POST',
      userId: USER_ADMIN_A,
      orgId: ORG_A,
      body: {
        organizationId: ORG_A,
        staffId: '52222222-2222-4222-8222-222222222222',
        periodLabel: 'December 2026 Review',
        periodStart: '2026-12-01',
        periodEnd: '2026-12-31',
        qualityScore: 5,
        timelinessScore: 4,
        consistencyScore: 5,
        initiativeScore: 4,
        collaborationScore: 5,
        recommendedAction: 'merit_review',
        salaryReviewStatus: 'recommended_for_review',
        managerNotes: 'Hit 100% approved score on Rev #2.',
      },
    });
    assert.equal(appRes.status, 201);
    assert.equal(appRes.json.avgDailyApprovedScore, 100);
    assert.equal(appRes.json.daysMeetingThreshold, 1);
    assert.equal(appRes.json.salaryReviewStatus, 'recommended_for_review');

    // Direct PATCH cannot set approved_by_human anymore
    const bypassSalaryPatch = await reqJson(srv.baseUrl, `/api/bi/appraisals/${appRes.json.id}`, {
      method: 'PATCH',
      userId: USER_ADMIN_A,
      orgId: ORG_A,
      body: { organizationId: ORG_A, salaryReviewStatus: 'approved_by_human' },
    });
    assert.equal(bypassSalaryPatch.status, 403);

    // Manager with appraisal.manage (but without salary.approve) cannot decide salary review
    const mgrSalaryRes = await reqJson(
      srv.baseUrl,
      `/api/bi/appraisals/${appRes.json.id}/salary-decision`,
      {
        method: 'POST',
        userId: USER_MANAGER_A,
        orgId: ORG_A,
        body: { organizationId: ORG_A, decision: 'approved', notes: 'Attempt without salary.approve' },
      }
    );
    assert.equal(mgrSalaryRes.status, 403);

    // Owner with explicit salary.approve records immutable human salary approval
    const ownerSalaryRes = await reqJson(
      srv.baseUrl,
      `/api/bi/appraisals/${appRes.json.id}/salary-decision`,
      {
        method: 'POST',
        userId: USER_ADMIN_A,
        orgId: ORG_A,
        body: { organizationId: ORG_A, decision: 'approved', notes: 'Approved by owner for Q1 merit' },
      }
    );
    assert.equal(ownerSalaryRes.status, 200);
    assert.equal(ownerSalaryRes.json.salaryReviewStatus, 'approved_by_human');
    assert.equal(tables.appraisal_salary_approvals.length, 1);

    // Finalizing appraisal succeeds, then subsequent modifications return 409
    const finalizeRes = await reqJson(srv.baseUrl, `/api/bi/appraisals/${appRes.json.id}`, {
      method: 'PATCH',
      userId: USER_ADMIN_A,
      orgId: ORG_A,
      body: { organizationId: ORG_A, status: 'finalized' },
    });
    assert.equal(finalizeRes.status, 200);
    assert.equal(finalizeRes.json.status, 'finalized');

    const postFinalizeEdit = await reqJson(srv.baseUrl, `/api/bi/appraisals/${appRes.json.id}`, {
      method: 'PATCH',
      userId: USER_ADMIN_A,
      orgId: ORG_A,
      body: { organizationId: ORG_A, managerNotes: 'Tampering after finalization' },
    });
    assert.equal(postFinalizeEdit.status, 409);

    // Notifications read-all scopes to active org and returns count
    const notifReadAllRes = await reqJson(srv.baseUrl, '/api/notifications/read-all', {
      method: 'POST',
      userId: USER_STAFF_A,
      orgId: ORG_A,
      body: {},
    });
    assert.equal(notifReadAllRes.status, 200);
    assert.equal(notifReadAllRes.json.updated, true);
    assert.equal(typeof notifReadAllRes.json.count, 'number');

    // Pure unit check on computeAppraisalMetricsFromRecords
    const agg = computeAppraisalMetricsFromRecords({
      deliverables: [
        { executionStatus: 'completed', dueDate: '2026-12-16' },
        { executionStatus: 'pending', dueDate: '2026-12-17' },
      ],
      reports: [
        {
          reportDate: '2026-12-16',
          reportedScore: 100,
          approvedScore: 100,
          expectedThreshold: 85,
          blockedCount: 0,
          status: 'approved',
        },
      ],
      periodStart: '2026-12-01',
      periodEnd: '2026-12-31',
    });
    assert.equal(agg.deliverableCompletionRate, 50);
    assert.equal(agg.avgDailyApprovedScore, 100);
  } finally {
    await srv.close();
  }
});

test('Workspace administrators can add additional daily deliverables independently of AI plan editing', async () => {
  const { app, tables } = createHarness(true);
  const srv = await startTestServer(app);
  try {
    const goalId = tables.business_goals[0].id;
    const assignedStaffId = '52222222-2222-4222-8222-222222222222';

    const generated = await reqJson(srv.baseUrl, `/api/bi/goals/${goalId}/generate-plan`, {
      method: 'POST',
      userId: USER_ADMIN_A,
      orgId: ORG_A,
      body: { organizationId: ORG_A },
    });
    assert.equal(generated.status, 201);

    const addWhileDraft = await reqJson(srv.baseUrl, `/api/bi/goals/${goalId}/deliverables`, {
      method: 'POST',
      userId: USER_ADMIN_A,
      orgId: ORG_A,
      body: {
        organizationId: ORG_A,
        title: 'Prepare an extra lead quality summary',
        assignedStaffId,
        objectiveId: generated.json.objective.id,
        keyResultId: generated.json.keyResults[0].id,
        dueDate: '2026-12-16',
        dueTime: '15:30',
        priority: 'high',
        weightPoints: 15,
        instructions: 'Review the latest leads and document quality issues.',
        expectedOutput: 'A short lead quality summary with next actions.',
        successCriteria: ['All new leads reviewed', 'Risks and follow-ups documented'],
        expectedKrContribution: 'Improves lead qualification quality.',
        requiresEvidence: true,
      },
    });
    assert.equal(addWhileDraft.status, 201);
    assert.equal(addWhileDraft.json.deliverable.planStatus, 'draft');
    assert.equal(addWhileDraft.json.deliverable.aiGenerated, false);
    assert.equal(addWhileDraft.json.deliverable.assignedStaffId, assignedStaffId);
    assert.equal(addWhileDraft.json.deliverable.dueTime, '15:30');
    assert.equal(addWhileDraft.json.visibleToStaff, false);
    assert.ok(addWhileDraft.json.releaseCondition);

    const unauthorizedCreate = await reqJson(srv.baseUrl, `/api/bi/goals/${goalId}/deliverables`, {
      method: 'POST',
      userId: USER_STAFF_A,
      orgId: ORG_A,
      body: {
        organizationId: ORG_A,
        title: 'Unauthorized additional deliverable',
        assignedStaffId,
        dueDate: '2026-12-16',
      },
    });
    assert.equal(unauthorizedCreate.status, 403);

    const crossWorkspaceStaff = await reqJson(srv.baseUrl, `/api/bi/goals/${goalId}/deliverables`, {
      method: 'POST',
      userId: USER_ADMIN_A,
      orgId: ORG_A,
      body: {
        organizationId: ORG_A,
        title: 'Wrong workspace staff assignment',
        assignedStaffId: '59999999-9999-4999-8999-999999999999',
        dueDate: '2026-12-16',
      },
    });
    assert.equal(crossWorkspaceStaff.status, 404);

    const invalidDueDate = await reqJson(srv.baseUrl, `/api/bi/goals/${goalId}/deliverables`, {
      method: 'POST',
      userId: USER_ADMIN_A,
      orgId: ORG_A,
      body: {
        organizationId: ORG_A,
        title: 'Invalid due date deliverable',
        assignedStaffId,
        dueDate: '2026-02-30',
      },
    });
    assert.equal(invalidDueDate.status, 400);

    const beforeApproval = await reqJson(
      srv.baseUrl,
      '/api/bi/staff-portal/me?date=2026-12-16',
      { userId: USER_STAFF_A, orgId: ORG_A }
    );
    assert.equal(beforeApproval.status, 200);
    assert.equal(beforeApproval.json.deliverables.length, 0);

    const approve = await reqJson(srv.baseUrl, `/api/bi/goals/${goalId}/approve-plan`, {
      method: 'POST',
      userId: USER_ADMIN_A,
      orgId: ORG_A,
      body: { organizationId: ORG_A },
    });
    assert.equal(approve.status, 200);

    const afterApproval = await reqJson(
      srv.baseUrl,
      '/api/bi/staff-portal/me?date=2026-12-16',
      { userId: USER_STAFF_A, orgId: ORG_A }
    );
    assert.equal(afterApproval.status, 200);
    assert.equal(afterApproval.json.deliverables.length, 3);
    assert.ok(afterApproval.json.deliverables.some((deliverable: any) =>
      deliverable.title === 'Prepare an extra lead quality summary'
    ));

    const addAfterApproval = await reqJson(srv.baseUrl, `/api/bi/goals/${goalId}/deliverables`, {
      method: 'POST',
      userId: USER_ADMIN_A,
      orgId: ORG_A,
      body: {
        organizationId: ORG_A,
        title: 'Add a same-day follow-up deliverable',
        assignedStaffId,
        dueDate: '2026-12-16',
        dueTime: '16:00',
        priority: 'medium',
        weightPoints: 5,
      },
    });
    assert.equal(addAfterApproval.status, 201);
    assert.equal(addAfterApproval.json.deliverable.planStatus, 'approved');
    assert.equal(addAfterApproval.json.visibleToStaff, true);
    assert.ok(tables.in_app_notifications.some((notification: any) =>
      notification.recipient_user_id === USER_STAFF_A &&
      notification.entity_id === addAfterApproval.json.deliverable.id
    ));

    const immediatelyVisible = await reqJson(
      srv.baseUrl,
      '/api/bi/staff-portal/me?date=2026-12-16',
      { userId: USER_STAFF_A, orgId: ORG_A }
    );
    assert.equal(immediatelyVisible.status, 200);
    assert.equal(immediatelyVisible.json.deliverables.length, 4);
    assert.ok(immediatelyVisible.json.deliverables.some((deliverable: any) =>
      deliverable.id === addAfterApproval.json.deliverable.id
    ));
  } finally {
    await srv.close();
  }
});

test('AI evidence engine surfaces database query errors honestly instead of silently treating them as zero', async () => {
  const failingDb: any = {
    from(table: string) {
      const chain: any = {
        select() { return chain; },
        eq() { return chain; },
        neq() { return chain; },
        limit() { return chain; },
        maybeSingle: async () => ({ data: null, error: { message: `${table} failed` } }),
        then(resolve: any) {
          return Promise.resolve({ data: null, error: { message: `${table} query error` } }).then(resolve);
        },
      };
      return chain;
    },
  };
  const { evidence } = await collectBiBusinessEvidence(failingDb, ORG_A);
  assert.equal(evidence.evidenceMode, 'forecast');
  assert.ok((evidence.erroredSources || []).length >= 4);
  assert.ok((evidence.sourceStatus || []).every((s) => s.status === 'error'));
});

test('Staff provisioning rolls back freshly created Auth user if DB insertion fails', async () => {
  const { db, authDeletedUsers } = createOkrMockDb(true);
  const origFrom = db.from.bind(db);
  const failDb: any = {
    ...db,
    from(table: string) {
      const qb = origFrom(table);
      if (table === 'staff_profiles') {
        const origInsert = qb.insert.bind(qb);
        qb.insert = (data: any) => {
          const inner = origInsert(data);
          inner.single = async () => ({ data: null, error: { message: 'Simulated DB insert constraint failure' } });
          return inner;
        };
      }
      return qb;
    },
  };

  const authUsers: Record<string, { user: UserProfile; perms: Record<string, string[]> }> = {
    [USER_ADMIN_A]: {
      user: {
        id: USER_ADMIN_A,
        fullName: 'Alpha Admin',
        email: 'admin@alpha.test',
        avatarInitials: 'AA',
        isPlatformSuperAdmin: false,
      },
      perms: { [ORG_A]: ['org.manage', 'staff.manage', 'team.manage'] },
    },
  };

  const app = createApiApp({
    okr: {
      serviceDb: failDb,
      authAdminDb: failDb,
      requireAuth: (req: any, res, next) => {
        const uid = String(req.headers['x-test-user'] || '');
        if (!authUsers[uid]) return res.status(401).json({ error: 'Unauthorized' });
        req.user = authUsers[uid].user;
        next();
      },
      assertOrgAccess: async (req: any, res, orgId: string, perm?: string | string[]) => {
        const uid = req.user?.id;
        const p = authUsers[uid]?.perms[orgId] || [];
        const required = Array.isArray(perm) ? perm : perm ? [perm] : [];
        if (!p.length || (required.length > 0 && !required.some((r) => p.includes(r)))) {
          res.status(403).json({ error: 'Forbidden' });
          return false;
        }
        return true;
      },
    },
  });

  const server = http.createServer(app);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    const res = await fetch(`${baseUrl}/api/bi/staff`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-test-user': USER_ADMIN_A,
        'X-Organization-Id': ORG_A,
      },
      body: JSON.stringify({
        organizationId: ORG_A,
        firstName: 'Rollback',
        lastName: 'Tester',
        username: 'rollback.tester',
        email: 'rollback@alpha.test',
        department: 'Ops',
        jobTitle: 'Analyst',
        roleKey: 'client_staff',
      }),
    });
    assert.equal(res.status, 400);
    assert.equal(authDeletedUsers.length, 1);
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
  }
});
