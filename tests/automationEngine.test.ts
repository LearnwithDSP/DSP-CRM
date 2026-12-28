import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import test from 'node:test';

process.env.NODE_ENV = 'test';
process.env.PUBLIC_APP_URL = 'https://app.dspsmart.test';
process.env.EMAIL_UNSUBSCRIBE_SECRET = 'test_unsubscribe_signing_secret_at_least_32_chars';
process.env.AUTOMATION_SCHEDULER_CRON_SECRET = 'test_automation_cron_secret_12345';

import { createApiApp } from '../server.ts';
import { emitWorkflowEvent } from '../server/automationEngine.ts';
import { ROLE_PERMISSIONS } from '../server/dataStore.ts';
import type { OpenAiTextClient } from '../server/paddyArchitect.ts';
import type { UserProfile } from '../src/types/dspSmart.ts';

const ORG_A = '11111111-1111-4111-8111-111111111111';
const ORG_B = '22222222-2222-4222-8222-222222222222';
const USER_ADMIN_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
const USER_VIEWER_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2';
const USER_OWNER_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1';

const CONTACT_A = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc1';
const CONTACT_OPTOUT = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc2';
const OPP_A = 'dddddddd-dddd-4ddd-8ddd-ddddddddddd1';
const THREAD_WA_A = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1';

function createAutomationMemoryDb() {
  const tables: Record<string, any[]> = {
    organizations: [
      {
        id: ORG_A,
        name: 'Acme Growth Ltd',
        industry: 'B2B SaaS',
        timezone: 'Africa/Lagos',
        currency: 'NGN',
        owner_user_id: USER_ADMIN_A,
      },
      {
        id: ORG_B,
        name: 'Beta Retail Ltd',
        industry: 'Retail',
        timezone: 'Africa/Lagos',
        currency: 'NGN',
        owner_user_id: USER_OWNER_B,
      },
    ],
    user_profiles: [
      { id: USER_ADMIN_A, full_name: 'Ada Admin', email: 'ada@acme.test', is_platform_super_admin: false },
      { id: USER_VIEWER_A, full_name: 'Victor Viewer', email: 'victor@acme.test', is_platform_super_admin: false },
      { id: USER_OWNER_B, full_name: 'Bola Beta', email: 'bola@beta.test', is_platform_super_admin: false },
    ],
    organization_roles: [
      { id: 'role_admin', organization_id: ORG_A, role_key: 'client_admin' },
      { id: 'role_viewer', role_key: 'client_viewer' },
    ],
    organization_members: [
      {
        organization_id: ORG_A,
        user_id: USER_ADMIN_A,
        membership_status: 'active',
        role_id: 'role_admin',
        user_profiles: { id: USER_ADMIN_A, full_name: 'Ada Admin', email: 'ada@acme.test' },
        organization_roles: { role_key: 'client_admin' },
      },
      {
        organization_id: ORG_A,
        user_id: USER_VIEWER_A,
        membership_status: 'active',
        role_id: 'role_viewer',
        user_profiles: { id: USER_VIEWER_A, full_name: 'Victor Viewer', email: 'victor@acme.test' },
        organization_roles: { role_key: 'client_viewer' },
      },
      {
        organization_id: ORG_B,
        user_id: USER_OWNER_B,
        membership_status: 'active',
        role_id: 'role_admin',
        user_profiles: { id: USER_OWNER_B, full_name: 'Bola Beta', email: 'bola@beta.test' },
        organization_roles: { role_key: 'client_admin' },
      },
    ],
    organization_subscriptions: [
      {
        id: 'sub_a',
        organization_id: ORG_A,
        plan_id: 'plan_growth',
        status: 'active',
        lifecycle_state: 'paid_active',
        expiration_behavior: 'read_only',
        subscription_plans: {
          id: 'plan_growth',
          plan_key: 'growth',
          name: 'Growth',
          max_ai_requests: 500,
          max_ai_tokens: 1000000,
          max_workflows: 25,
          max_crm_contacts: 5000,
          max_seats: 10,
          max_ad_accounts: 5,
          max_campaigns: 25,
          max_storage_mb: 1000,
        },
      },
      {
        id: 'sub_b',
        organization_id: ORG_B,
        plan_id: 'plan_growth',
        status: 'active',
        lifecycle_state: 'paid_active',
        expiration_behavior: 'read_only',
        subscription_plans: {
          id: 'plan_growth',
          plan_key: 'growth',
          name: 'Growth',
          max_ai_requests: 500,
          max_ai_tokens: 1000000,
          max_workflows: 25,
          max_crm_contacts: 5000,
          max_seats: 10,
          max_ad_accounts: 5,
          max_campaigns: 25,
          max_storage_mb: 1000,
        },
      },
    ],
    organization_usage_counters: [
      {
        id: 'usage_a',
        organization_id: ORG_A,
        period_start: '2026-12-01',
        period_end: '2027-01-01',
        ai_requests_used: 0,
        ai_tokens_used: 0,
        active_workflows: 0,
        crm_contacts_count: 2,
      },
    ],
    brand_profiles: [
      {
        organization_id: ORG_A,
        business_name: 'Acme Growth Ltd',
        industry: 'B2B SaaS',
        tone_of_voice: 'Clear, helpful, consultative',
        products_services: [{ name: 'Growth OS Retainer', description: 'End-to-end CRM & paid acquisition' }],
        usps: ['Fast 14-day onboarding', 'Full-funnel revenue reporting'],
      },
    ],
    knowledge_documents: [
      { organization_id: ORG_A, title: 'Onboarding SLA', content: 'All qualified leads receive a response within 2 hours.' },
    ],
    integration_connections: [
      { organization_id: ORG_A, provider_key: 'whatsapp_business', status: 'connected', account_label: '+234 800 123 4567' },
    ],
    whatsapp_phone_number_mappings: [
      { organization_id: ORG_A, phone_number_id: '99887766' },
    ],
    email_sender_profiles: [
      { organization_id: ORG_A, sender_name: 'Acme Growth', sender_email: 'hello@mail.dspsmart.test', reply_to_email: 'sales@acme.test' },
    ],
    platform_email_settings: [
      {
        id: true,
        sending_domain: 'mail.dspsmart.test',
        daily_limit: 500,
        default_org_daily_limit: 100,
        monthly_limit: 10000,
        default_org_monthly_limit: 2000,
        verified_at: '2026-12-01T00:00:00.000Z',
      },
    ],
    email_suppressions: [],
    email_campaign_recipients: [],
    contacts: [
      {
        id: CONTACT_A,
        organization_id: ORG_A,
        first_name: 'Chidi',
        last_name: 'Okafor',
        email: 'chidi@prospect.test',
        phone: '+2348011112222',
        whatsapp_phone_e164: '+2348011112222',
        consent: true,
        consent_status: 'opted_in',
        assigned_owner_id: USER_ADMIN_A,
        notes: 'Initial CRM note',
      },
      {
        id: CONTACT_OPTOUT,
        organization_id: ORG_A,
        first_name: 'Opted',
        last_name: 'Out',
        email: 'optout@prospect.test',
        phone: '+2348099998888',
        consent: false,
        consent_status: 'opted_out',
        assigned_owner_id: USER_ADMIN_A,
      },
    ],
    opportunities: [
      {
        id: OPP_A,
        organization_id: ORG_A,
        contact_id: CONTACT_A,
        title: 'Enterprise CRM Rollout',
        interested_product: 'Growth OS Retainer',
        lead_source: 'Meta Ads',
        stage_name: 'New Lead',
        estimated_value_minor: 50000000, // 500,000 Naira
        assigned_to: USER_ADMIN_A,
        created_at: new Date().toISOString(),
        contacts: { first_name: 'Chidi', last_name: 'Okafor', email: 'chidi@prospect.test', phone: '+2348011112222' },
      },
    ],
    inbox_threads: [
      {
        id: THREAD_WA_A,
        organization_id: ORG_A,
        channel: 'whatsapp',
        status: 'open',
        contact_id: CONTACT_A,
        external_thread_id: 'wa:99887766:2348011112222',
        last_message_at: new Date().toISOString(),
      },
    ],
    inbox_messages: [
      {
        id: crypto.randomUUID(),
        organization_id: ORG_A,
        thread_id: THREAD_WA_A,
        direction: 'inbound',
        body: 'Hi, I would like pricing details please.',
        created_at: new Date().toISOString(),
      },
    ],
    tasks_and_approvals: [],
    crm_activities: [],
    in_app_notifications: [],
    audit_logs: [],
    workflows: [],
    workflow_versions: [],
    workflow_events: [],
    workflow_execution_logs: [],
    workflow_execution_steps: [],
    workflow_jobs: [],
    workflow_approvals: [],
    workflow_schedules: [],
    workflow_dead_letters: [],
    workflow_action_logs: [],
  };

  function getTable(name: string) {
    if (!tables[name]) tables[name] = [];
    return tables[name];
  }

  function applyFilters(rows: any[], filters: Array<(r: any) => boolean>) {
    return rows.filter((r) => filters.every((fn) => fn(r)));
  }

  function createQueryBuilder(tableName: string) {
    const filters: Array<(r: any) => boolean> = [];
    let orderCol: string | null = null;
    let orderAsc = true;
    let limitNum: number | null = null;
    let mode: 'select' | 'insert' | 'update' | 'upsert' | 'delete' = 'select';
    let payloadData: any = null;
    let onConflictCols: string[] = [];
    let headOnly = false;

    const builder: any = {
      select(_cols?: string, opts?: { count?: string; head?: boolean }) {
        if (opts?.head) headOnly = true;
        return builder;
      },
      insert(rows: any) {
        mode = 'insert';
        payloadData = Array.isArray(rows) ? rows : [rows];
        return builder;
      },
      update(patch: Record<string, any>) {
        mode = 'update';
        payloadData = patch;
        return builder;
      },
      upsert(rows: any, opts?: { onConflict?: string }) {
        mode = 'upsert';
        payloadData = Array.isArray(rows) ? rows : [rows];
        onConflictCols = (opts?.onConflict || '').split(',').map((s) => s.trim()).filter(Boolean);
        return builder;
      },
      delete() {
        mode = 'delete';
        return builder;
      },
      eq(col: string, val: any) {
        filters.push((r) => r?.[col] === val);
        return builder;
      },
      neq(col: string, val: any) {
        filters.push((r) => r?.[col] !== val);
        return builder;
      },
      in(col: string, vals: any[]) {
        filters.push((r) => vals.includes(r?.[col]));
        return builder;
      },
      ilike(col: string, val: string) {
        const needle = String(val || '').toLowerCase();
        filters.push((r) => String(r?.[col] || '').toLowerCase() === needle);
        return builder;
      },
      lte(col: string, val: any) {
        filters.push((r) => (r?.[col] ?? '') <= val);
        return builder;
      },
      gte(col: string, val: any) {
        filters.push((r) => (r?.[col] ?? '') >= val);
        return builder;
      },
      lt(col: string, val: any) {
        filters.push((r) => (r?.[col] ?? '') < val);
        return builder;
      },
      gt(col: string, val: any) {
        filters.push((r) => (r?.[col] ?? '') > val);
        return builder;
      },
      is(col: string, val: any) {
        filters.push((r) => r?.[col] === val);
        return builder;
      },
      not(col: string, op: string, val: any) {
        if (op === 'is' && val === null) {
          filters.push((r) => r?.[col] !== null && r?.[col] !== undefined);
        } else if (op === 'eq') {
          filters.push((r) => r?.[col] !== val);
        } else {
          filters.push((r) => r?.[col] !== val);
        }
        return builder;
      },
      or(expr: string) {
        // Handle lease check: lock_token.is.null,lease_expires_at.lt.<iso>
        const parts = expr.split(',');
        filters.push((r) =>
          parts.some((p) => {
            if (p.endsWith('.is.null')) {
              const col = p.replace('.is.null', '');
              return r?.[col] === null || r?.[col] === undefined;
            }
            const ltMatch = p.match(/^([^.]+)\.lt\.(.+)$/);
            if (ltMatch) {
              const [, col, iso] = ltMatch;
              return r?.[col] && String(r[col]) < iso;
            }
            return true;
          })
        );
        return builder;
      },
      order(col: string, opts?: { ascending?: boolean }) {
        orderCol = col;
        orderAsc = opts?.ascending !== false;
        return builder;
      },
      limit(n: number) {
        limitNum = n;
        return builder;
      },
      async maybeSingle() {
        const res = await builder._execute();
        if (res.error) return res;
        return { data: res.data?.[0] ?? null, error: null, count: res.count };
      },
      async single() {
        const res = await builder._execute();
        if (res.error) return res;
        if (!res.data || res.data.length === 0) {
          return { data: null, error: { message: `No row returned for ${tableName}` } };
        }
        return { data: res.data[0], error: null };
      },
      then(resolve: any, reject: any) {
        return builder._execute().then(resolve, reject);
      },
      async _execute() {
        const tbl = getTable(tableName);
        const now = new Date().toISOString();

        if (mode === 'insert') {
          const inserted = payloadData.map((row: any) => {
            const copy = {
              id: row.id || crypto.randomUUID(),
              created_at: row.created_at || now,
              updated_at: row.updated_at || now,
              ...row,
            };
            if (tableName === 'workflow_events') {
              const dup = tbl.find(
                (e) => e.organization_id === copy.organization_id && e.idempotency_key === copy.idempotency_key
              );
              if (dup) throw new Error('duplicate key workflow_events');
            }
            tbl.push(copy);
            return copy;
          });
          return { data: inserted, error: null, count: inserted.length };
        }

        if (mode === 'upsert') {
          const out: any[] = [];
          for (const row of payloadData) {
            const matchIdx =
              onConflictCols.length > 0
                ? tbl.findIndex((existing) => onConflictCols.every((c) => existing[c] === row[c]))
                : -1;
            if (matchIdx >= 0) {
              tbl[matchIdx] = { ...tbl[matchIdx], ...row, updated_at: now };
              out.push(tbl[matchIdx]);
            } else {
              const created = {
                id: row.id || crypto.randomUUID(),
                created_at: row.created_at || now,
                updated_at: row.updated_at || now,
                ...row,
              };
              tbl.push(created);
              out.push(created);
            }
          }
          return { data: out, error: null, count: out.length };
        }

        if (mode === 'update') {
          const matched = applyFilters(tbl, filters);
          for (const r of matched) {
            Object.assign(r, payloadData, { updated_at: now });
          }
          return { data: matched, error: null, count: matched.length };
        }

        if (mode === 'delete') {
          const toKeep = tbl.filter((r) => !filters.every((fn) => fn(r)));
          const removed = tbl.filter((r) => filters.every((fn) => fn(r)));
          tables[tableName] = toKeep;
          return { data: removed, error: null, count: removed.length };
        }

        // select
        let matched = applyFilters(tbl, filters).map((r) => ({ ...r }));
        if (orderCol) {
          matched.sort((a, b) => {
            const av = a[orderCol!] ?? '';
            const bv = b[orderCol!] ?? '';
            if (av < bv) return orderAsc ? -1 : 1;
            if (av > bv) return orderAsc ? 1 : -1;
            return 0;
          });
        }
        const total = matched.length;
        if (limitNum !== null) matched = matched.slice(0, limitNum);
        return { data: headOnly ? null : matched, error: null, count: total };
      },
    };
    return builder;
  }

  return {
    tables,
    from: (table: string) => createQueryBuilder(table),
    async rpc(fnName: string, args: Record<string, any>) {
      if (fnName === 'reserve_email_quota') {
        return { data: crypto.randomUUID(), error: null };
      }
      if (fnName === 'finish_email_quota') {
        return { data: true, error: null };
      }
      if (fnName === 'get_platform_provider_secret') {
        return { data: 're_test_key_123', error: null };
      }
      if (fnName === 'get_provider_secret') {
        if (args.p_provider_key === 'whatsapp_business') {
          return { data: 'wa_test_token_123', error: null };
        }
        return { data: null, error: null };
      }
      if (fnName === 'increment_organization_usage') {
        return { data: true, error: null };
      }
      return { data: null, error: null };
    },
  };
}

function createHarness() {
  const memDb = createAutomationMemoryDb();

  const users: Record<string, UserProfile> = {
    [USER_ADMIN_A]: {
      id: USER_ADMIN_A,
      fullName: 'Ada Admin',
      email: 'ada@acme.test',
      avatarInitials: 'AA',
      isPlatformSuperAdmin: false,
    },
    [USER_VIEWER_A]: {
      id: USER_VIEWER_A,
      fullName: 'Victor Viewer',
      email: 'victor@acme.test',
      avatarInitials: 'VV',
      isPlatformSuperAdmin: false,
    },
    [USER_OWNER_B]: {
      id: USER_OWNER_B,
      fullName: 'Bola Beta',
      email: 'bola@beta.test',
      avatarInitials: 'BB',
      isPlatformSuperAdmin: false,
    },
  };

  let emailMode: 'ok' | 'transient_503' = 'ok';
  const sentEmails: Array<{ to: string[]; subject: string; html: string }> = [];
  const sentWhatsApps: Array<{ to: string; body: string }> = [];

  const mockFetch: typeof fetch = async (input: any, init?: RequestInit) => {
    const url = String(input);
    if (url.includes('api.resend.com/emails')) {
      if (emailMode === 'transient_503') {
        return new Response(JSON.stringify({ message: 'Resend temporary outage 503' }), {
          status: 503,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      const parsed = JSON.parse(String(init?.body || '{}'));
      sentEmails.push(parsed);
      return new Response(JSON.stringify({ id: `re_msg_${sentEmails.length}` }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url.includes('graph.facebook.com')) {
      const parsed = JSON.parse(String(init?.body || '{}'));
      sentWhatsApps.push({ to: parsed.to, body: parsed.text?.body || '' });
      return new Response(JSON.stringify({ messages: [{ id: `wamid_${sentWhatsApps.length}` }] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response(JSON.stringify({ error: 'Unexpected external fetch' }), { status: 500 });
  };

  let paddyDraftBehavior: 'ready' | 'clarify' | 'invalid_trigger' = 'ready';
  const mockTextClient: OpenAiTextClient = {
    async generateJson({ systemInstruction, prompt }) {
      const tokenMeta = { promptTokens: 50, completionTokens: 60, totalTokens: 110 };
      if (systemInstruction.includes('Automation Copilot')) {
        if (paddyDraftBehavior === 'clarify') {
          return {
            modelUsed: 'gpt-5-mini-test',
            ...tokenMeta,
            data: {
              status: 'needs_clarification',
              name: 'Lead Nurturing Sequence',
              description: 'Starter lead follow-up draft',
              category: 'lead_management',
              summary: 'Follow up on new leads after confirming wait time.',
              clarifyingQuestions: ['How many hours should we wait before sending the follow-up?'],
              warnings: [],
              definition: {
                triggerEvent: 'lead.created',
                steps: [
                  {
                    id: 's1',
                    type: 'action',
                    label: 'Create follow-up task',
                    actionKey: 'create_task',
                    config: { title: 'Call {{trigger.contactName}}', priority: 'high', dueHours: 24 },
                  },
                ],
              },
            },
          };
        }
        if (paddyDraftBehavior === 'invalid_trigger') {
          return {
            modelUsed: 'gpt-5-mini-test',
            ...tokenMeta,
            data: {
              status: 'ready',
              name: 'Sanitized Draft',
              category: 'lead_management',
              summary: 'Sanitized test',
              definition: {
                triggerEvent: 'hacked.unsupported_trigger',
                steps: [
                  {
                    id: 's1',
                    type: 'action',
                    label: 'Create task',
                    actionKey: 'create_task',
                    config: { title: 'Follow up' },
                  },
                ],
              },
            },
          };
        }
        return {
          modelUsed: 'gpt-5-mini-test',
          ...tokenMeta,
          data: {
            status: 'ready',
            name: 'High-Value Lead Welcome',
            description: 'Sends personalized welcome email and creates call task',
            category: 'lead_management',
            summary: '1. Paddy drafts welcome email · 2. Sends via Resend · 3. Creates follow-up task',
            clarifyingQuestions: [],
            warnings: [],
            definition: {
              triggerEvent: 'lead.created',
              triggerFilters: [],
              steps: [
                {
                  id: 'pgen_1',
                  type: 'paddy_generate',
                  label: 'Draft welcome note',
                  outputFormat: 'email',
                  instruction: 'Welcome new B2B lead and highlight 14-day onboarding SLA.',
                },
                {
                  id: 'act_email',
                  type: 'action',
                  label: 'Send welcome email',
                  actionKey: 'send_email',
                  config: { usePaddyDraftFromStepId: 'pgen_1', subject: 'Welcome', bodyHtml: '<p>Hi</p>' },
                },
              ],
            },
          },
        };
      }

      if (systemInstruction.includes('workflow decision step')) {
        const highValue = prompt.includes('500000');
        return {
          modelUsed: 'gpt-5-mini-test',
          ...tokenMeta,
          data: {
            decision: highValue ? 'high_priority' : 'nurture',
            confidence: 0.92,
            reason: 'Deal value exceeds priority threshold and matches Growth OS Retainer.',
            suggestedNextAction: 'Assign senior account lead and schedule discovery call.',
            recommendedTags: ['enterprise', 'fast-track'],
            recommendedPriority: 'high',
          },
        };
      }

      if (systemInstruction.includes('generating')) {
        return {
          modelUsed: 'gpt-5-mini-test',
          ...tokenMeta,
          data: {
            subject: 'Welcome to Acme Growth — Next Steps for Chidi',
            body: 'Hi Chidi, thanks for reaching out regarding Growth OS Retainer. Our team responds within 2 hours.',
            bodyHtml: '<p>Hi Chidi, thanks for reaching out regarding <strong>Growth OS Retainer</strong>. Our team responds within 2 hours.</p>',
          },
        };
      }

      if (systemInstruction.includes('troubleshooting')) {
        return {
          modelUsed: 'gpt-5-mini-test',
          ...tokenMeta,
          data: {
            summary: 'Email provider returned temporary 503 outage.',
            rootCause: 'Resend API returned HTTP 503 during send_email step.',
            remediationSteps: ['Confirm Resend status page is healthy.', 'Click Retry from failed step.'],
            safeToRetry: true,
          },
        };
      }

      // Workspace recommendations
      return {
        modelUsed: 'gpt-5-mini-test',
        ...tokenMeta,
        data: {
          recommendations: [
            {
              title: 'Instant Lead Response & SLA Task',
              reason: 'Automatically sends a branded welcome email and logs a 2-hour task.',
              triggerEvent: 'lead.created',
              prompt: 'When a new lead is created, send a welcome email and create a call task.',
            },
          ],
        },
      };
    },
  };

  const requireAuth = (req: any, res: any, next: any) => {
    const uid = String(req.headers['x-test-user-id'] || '');
    if (!uid || !users[uid]) return res.status(401).json({ error: 'Unauthorized' });
    req.user = users[uid];
    req.dbClient = memDb as any;
    next();
  };

  const assertOrgAccess = async (req: any, res: any, orgId: string, permission?: string | string[]) => {
    const uid = req.user?.id;
    const member = memDb.tables.organization_members.find(
      (m) => m.organization_id === orgId && m.user_id === uid && m.membership_status === 'active'
    );
    if (!member) {
      res.status(403).json({ error: 'You do not have access to this workspace.' });
      return false;
    }
    if (permission) {
      const roleKey = String(member.organization_roles?.role_key || 'client_viewer') as keyof typeof ROLE_PERMISSIONS;
      const perms = ROLE_PERMISSIONS[roleKey] || [];
      const requiredList = Array.isArray(permission) ? permission : [permission];
      const ok = perms.includes('*') || requiredList.some((p) => perms.includes(p));
      if (!ok) {
        res.status(403).json({ error: `Permission denied: missing ${requiredList.join(' or ')}.` });
        return false;
      }
    }
    return true;
  };

  const app = createApiApp({
    automation: {
      serviceDb: memDb as any,
      requireAuth,
      assertOrgAccess,
      textClient: mockTextClient,
      fetchImpl: mockFetch,
    },
  });

  const server = http.createServer(app);
  return {
    memDb,
    mockTextClient,
    mockFetch,
    sentEmails,
    sentWhatsApps,
    setEmailMode(m: 'ok' | 'transient_503') {
      emailMode = m;
    },
    setPaddyDraftBehavior(b: 'ready' | 'clarify' | 'invalid_trigger') {
      paddyDraftBehavior = b;
    },
    async start() {
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
      const addr = server.address() as AddressInfo;
      return `http://127.0.0.1:${addr.port}`;
    },
    async stop() {
      await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
    },
  };
}

async function apiCall(
  baseUrl: string,
  path: string,
  opts: { method?: string; userId?: string; orgId?: string; body?: any } = {}
) {
  const res = await fetch(`${baseUrl}${path}`, {
    method: opts.method || 'GET',
    headers: {
      'Content-Type': 'application/json',
      'x-test-user-id': opts.userId || USER_ADMIN_A,
      'x-organization-id': opts.orgId || ORG_A,
    },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, data: json };
}

test('Automation Engine: CRUD, immutable versioning, RBAC & multi-tenant isolation', async () => {
  const h = createHarness();
  const baseUrl = await h.start();
  try {
    // 1. Viewer cannot create workflow
    const forbiddenCreate = await apiCall(baseUrl, '/api/automations/workflows', {
      method: 'POST',
      userId: USER_VIEWER_A,
      body: {
        name: 'Viewer Blocked',
        definition: {
          triggerEvent: 'lead.created',
          steps: [{ id: 's1', type: 'action', label: 'Task', actionKey: 'create_task', config: { title: 'Test' } }],
        },
      },
    });
    assert.equal(forbiddenCreate.status, 403);

    // 2. Admin creates workflow -> creates v1 in workflow_versions
    const created = await apiCall(baseUrl, '/api/automations/workflows', {
      method: 'POST',
      body: {
        name: 'Lead Triage v1',
        description: 'Creates task on new lead',
        category: 'lead_management',
        definition: {
          triggerEvent: 'lead.created',
          steps: [
            {
              id: 's1',
              type: 'action',
              label: 'Create task',
              actionKey: 'create_task',
              config: { title: 'Call {{trigger.contactName}}', priority: 'high' },
            },
          ],
        },
      },
    });
    assert.equal(created.status, 201);
    const wfId = created.data.workflow.id;
    assert.equal(created.data.workflow.version, 1);
    assert.equal(created.data.workflow.status, 'draft');

    // 3. Updating workflow creates v2 snapshot
    const updated = await apiCall(baseUrl, `/api/automations/workflows/${wfId}`, {
      method: 'PUT',
      body: {
        name: 'Lead Triage Updated',
        changeSummary: 'Added CRM activity step',
        definition: {
          triggerEvent: 'lead.created',
          steps: [
            {
              id: 's1',
              type: 'action',
              label: 'Create task',
              actionKey: 'create_task',
              config: { title: 'Call {{trigger.contactName}}', priority: 'urgent' },
            },
            {
              id: 's2',
              type: 'action',
              label: 'Log note',
              actionKey: 'log_crm_activity',
              config: { activityType: 'note', title: 'Triaged lead', details: 'Auto-triaged' },
            },
          ],
        },
      },
    });
    assert.equal(updated.status, 200);
    assert.equal(updated.data.workflow.version, 2);

    const versions = await apiCall(baseUrl, `/api/automations/workflows/${wfId}/versions`);
    assert.equal(versions.status, 200);
    assert.equal(versions.data.versions.length, 2);

    // 4. Org B cannot access or mutate Org A workflow
    const crossTenantGet = await apiCall(baseUrl, `/api/automations/workflows/${wfId}/versions`, {
      userId: USER_OWNER_B,
      orgId: ORG_B,
    });
    assert.equal(crossTenantGet.status, 200);
    assert.equal(crossTenantGet.data.versions.length, 0);

    const crossTenantPut = await apiCall(baseUrl, `/api/automations/workflows/${wfId}`, {
      method: 'PUT',
      userId: USER_OWNER_B,
      orgId: ORG_B,
      body: { name: 'Hijacked' },
    });
    assert.equal(crossTenantPut.status, 404);
  } finally {
    await h.stop();
  }
});

test('Paddy AI Copilot: NL drafting, clarifying questions, invalid trigger sanitization & activation approval gate', async () => {
  const h = createHarness();
  const baseUrl = await h.start();
  try {
    // Clarifying flow
    h.setPaddyDraftBehavior('clarify');
    const clarifyRes = await apiCall(baseUrl, '/api/automations/paddy/draft', {
      method: 'POST',
      body: { instruction: 'Follow up with new leads automatically' },
    });
    assert.equal(clarifyRes.status, 200);
    assert.equal(clarifyRes.data.draft.status, 'needs_clarification');
    assert.ok(clarifyRes.data.draft.clarifyingQuestions.length >= 1);

    // Invalid LLM trigger sanitization
    h.setPaddyDraftBehavior('invalid_trigger');
    const sanitizedRes = await apiCall(baseUrl, '/api/automations/paddy/draft', {
      method: 'POST',
      body: { instruction: 'Run something custom on webhook' },
    });
    assert.equal(sanitizedRes.status, 200);
    assert.ok(sanitizedRes.data.draft.warnings.length >= 1);

    // Ready Paddy Copilot draft -> saved -> activate without confirmReview submits to Approvals (202)
    h.setPaddyDraftBehavior('ready');
    const draftRes = await apiCall(baseUrl, '/api/automations/paddy/draft', {
      method: 'POST',
      body: { instruction: 'Welcome new leads with a personalized email' },
    });
    assert.equal(draftRes.status, 200);
    const d = draftRes.data.draft;
    assert.equal(d.status, 'ready');

    const saved = await apiCall(baseUrl, '/api/automations/workflows', {
      method: 'POST',
      body: {
        name: d.name,
        description: d.description,
        category: d.category,
        sourceType: 'paddy_copilot',
        definition: d.definition,
      },
    });
    assert.equal(saved.status, 201);
    const wfId = saved.data.workflow.id;

    // Activate without confirmReview -> 202 pendingApproval
    const pendingActivate = await apiCall(baseUrl, `/api/automations/workflows/${wfId}/activate`, {
      method: 'POST',
      body: {},
    });
    assert.equal(pendingActivate.status, 202);
    assert.equal(pendingActivate.data.pendingApproval, true);
    assert.equal(h.memDb.tables.workflow_approvals.length, 1);

    // Activate with reviewer confirmation -> active
    const confirmedActivate = await apiCall(baseUrl, `/api/automations/workflows/${wfId}/activate`, {
      method: 'POST',
      body: { confirmReview: true },
    });
    assert.equal(confirmedActivate.status, 200);
    assert.equal(confirmedActivate.data.workflow.isActive, true);

    // Viewer denied Paddy draft (missing automation.write)
    const viewerDraft = await apiCall(baseUrl, '/api/automations/paddy/draft', {
      method: 'POST',
      userId: USER_VIEWER_A,
      body: { instruction: 'Draft an automation' },
    });
    assert.equal(viewerDraft.status, 403);
  } finally {
    await h.stop();
  }
});

test('Execution Engine: CRM trigger, condition branching, Paddy AI decision + generate, dry-run & idempotent email', async () => {
  const h = createHarness();
  const baseUrl = await h.start();
  try {
    const createRes = await apiCall(baseUrl, '/api/automations/workflows', {
      method: 'POST',
      body: {
        name: 'Enterprise Lead Orchestrator',
        definition: {
          triggerEvent: 'lead.created',
          triggerFilters: [{ field: 'leadSource', operator: 'equals', value: 'Meta Ads' }],
          steps: [
            {
              id: 'cond_val',
              type: 'condition',
              label: 'High Value Filter',
              matchMode: 'all',
              rules: [{ field: 'estimatedValueNaira', operator: 'greater_than', value: 100000 }],
              trueSteps: [
                {
                  id: 'pdec_1',
                  type: 'paddy_decision',
                  label: 'Paddy Lead Scorer',
                  instruction: 'Score enterprise lead priority',
                  allowedDecisions: ['high_priority', 'nurture'],
                  trueDecisionValue: 'high_priority',
                  trueSteps: [
                    {
                      id: 'pgen_email',
                      type: 'paddy_generate',
                      label: 'Paddy Draft Welcome',
                      outputFormat: 'email',
                      instruction: 'Welcome enterprise lead warmly',
                    },
                    {
                      id: 'act_send_email',
                      type: 'action',
                      label: 'Send Personalized Email',
                      actionKey: 'send_email',
                      config: { usePaddyDraftFromStepId: 'pgen_email', subject: 'Fallback', bodyHtml: '<p>Fallback</p>' },
                    },
                  ],
                  falseSteps: [],
                },
              ],
              falseSteps: [
                {
                  id: 'act_low_task',
                  type: 'action',
                  label: 'Low Value Follow Up',
                  actionKey: 'create_task',
                  config: { title: 'Standard follow up' },
                },
              ],
            },
          ],
        },
      },
    });
    assert.equal(createRes.status, 201);
    const wfId = createRes.data.workflow.id;

    const actRes = await apiCall(baseUrl, `/api/automations/workflows/${wfId}/activate`, {
      method: 'POST',
      body: { confirmReview: true },
    });
    assert.equal(actRes.status, 200);

    // 1. Dry-run test must trace steps WITHOUT sending external Resend email
    const dryRes = await apiCall(baseUrl, `/api/automations/workflows/${wfId}/test`, {
      method: 'POST',
      body: {},
    });
    assert.equal(dryRes.status, 200);
    assert.equal(dryRes.data.execution.dryRun, true);
    assert.equal(dryRes.data.execution.status, 'succeeded');
    assert.equal(h.sentEmails.length, 0);

    // 2. Non-matching trigger filter (Website instead of Meta Ads) -> skips cleanly
    const ignoredEmit = await emitWorkflowEvent({
      db: h.memDb as any,
      orgId: ORG_A,
      eventType: 'lead.created',
      entityType: 'opportunities',
      entityId: OPP_A,
      idempotencyKey: 'lead.created:ignored_website',
      payload: {
        contactId: CONTACT_A,
        opportunityId: OPP_A,
        leadSource: 'Website',
        estimatedValueNaira: 500000,
      },
      textClient: h.mockTextClient,
      fetchImpl: h.mockFetch,
    });
    assert.equal(ignoredEmit.executionsCreated.length, 0);

    // 3. Matching live event fires Paddy decision -> Paddy generate -> Resend email!
    const liveEmit = await emitWorkflowEvent({
      db: h.memDb as any,
      orgId: ORG_A,
      eventType: 'lead.created',
      entityType: 'opportunities',
      entityId: OPP_A,
      idempotencyKey: 'lead.created:live_1',
      payload: {
        contactId: CONTACT_A,
        opportunityId: OPP_A,
        firstName: 'Chidi',
        contactName: 'Chidi Okafor',
        email: 'chidi@prospect.test',
        leadSource: 'Meta Ads',
        estimatedValueNaira: 500000,
      },
      textClient: h.mockTextClient,
      fetchImpl: h.mockFetch,
    });
    assert.equal(liveEmit.executionsCreated.length, 1);
    assert.equal(h.sentEmails.length, 1);
    assert.equal(h.sentEmails[0].to[0], 'chidi@prospect.test');
    assert.match(h.sentEmails[0].subject, /Welcome to Acme Growth/);
    assert.match(h.sentEmails[0].html, /Unsubscribe/);

    // 4. Duplicate event with same idempotencyKey is deduplicated
    const dupEmit = await emitWorkflowEvent({
      db: h.memDb as any,
      orgId: ORG_A,
      eventType: 'lead.created',
      entityType: 'opportunities',
      entityId: OPP_A,
      idempotencyKey: 'lead.created:live_1',
      payload: { contactId: CONTACT_A },
      textClient: h.mockTextClient,
      fetchImpl: h.mockFetch,
    });
    assert.equal(dupEmit.deduplicated, true);
    assert.equal(h.sentEmails.length, 1);
  } finally {
    await h.stop();
  }
});

test('Durable Delay & Human Approval Gate: pauses cleanly, resumes via worker & approval review', async () => {
  const h = createHarness();
  const baseUrl = await h.start();
  try {
    const createRes = await apiCall(baseUrl, '/api/automations/workflows', {
      method: 'POST',
      body: {
        name: 'Delayed Approval Follow-Up',
        definition: {
          triggerEvent: 'opportunity.stage_changed',
          steps: [
            {
              id: 'wait_1',
              type: 'delay',
              label: 'Wait 1 hour',
              durationValue: 1,
              durationUnit: 'hours',
            },
            {
              id: 'gate_1',
              type: 'approval',
              label: 'Manager Sign-Off',
              approvalTitle: 'Approve WhatsApp message to {{trigger.contactName}}',
              approvalSummary: 'Ensure offer matches pipeline stage',
              expiresHours: 24,
            },
            {
              id: 'wa_1',
              type: 'action',
              label: 'Send WhatsApp Reply',
              actionKey: 'send_whatsapp',
              config: { body: 'Hi {{trigger.firstName}}, quick check-in on your proposal!' },
            },
          ],
        },
      },
    });
    const wfId = createRes.data.workflow.id;
    await apiCall(baseUrl, `/api/automations/workflows/${wfId}/activate`, { method: 'POST', body: {} });

    const emitRes = await emitWorkflowEvent({
      db: h.memDb as any,
      orgId: ORG_A,
      eventType: 'opportunity.stage_changed',
      entityType: 'opportunities',
      entityId: OPP_A,
      idempotencyKey: 'stage_changed:delay_test',
      payload: {
        contactId: CONTACT_A,
        opportunityId: OPP_A,
        firstName: 'Chidi',
        contactName: 'Chidi Okafor',
        stageName: 'Proposal Sent',
      },
      textClient: h.mockTextClient,
      fetchImpl: h.mockFetch,
    });
    const execId = emitRes.executionsCreated[0];
    assert.ok(execId);

    // Paused in waiting_delay with durable resume_step job in workflow_jobs
    let exec = h.memDb.tables.workflow_execution_logs.find((e) => e.id === execId);
    assert.equal(exec.status, 'waiting_delay');
    const queuedDelayJobs = h.memDb.tables.workflow_jobs.filter(
      (j) => j.execution_id === execId && j.status === 'queued' && j.job_type === 'resume_step'
    );
    assert.equal(queuedDelayJobs.length, 1);

    // Fast-forward durable job run_at to past (simulating server restart + elapsed delay)
    queuedDelayJobs[0].run_at = new Date(Date.now() - 5000).toISOString();

    const workerRes = await apiCall(baseUrl, '/api/automations/worker/process', { method: 'POST' });
    assert.equal(workerRes.status, 200);
    assert.equal(workerRes.data.jobsProcessed, 1);

    // Now paused in waiting_approval with workflow_approvals + mirrored tasks_and_approvals
    exec = h.memDb.tables.workflow_execution_logs.find((e) => e.id === execId);
    assert.equal(exec.status, 'waiting_approval');
    assert.equal(h.memDb.tables.workflow_approvals.length, 1);
    assert.equal(h.memDb.tables.tasks_and_approvals.length, 1);
    const approvalId = h.memDb.tables.workflow_approvals[0].id;

    // Viewer cannot approve
    const viewerApprove = await apiCall(baseUrl, `/api/automations/approvals/${approvalId}/review`, {
      method: 'POST',
      userId: USER_VIEWER_A,
      body: { decision: 'approved' },
    });
    assert.equal(viewerApprove.status, 403);

    // Admin approves -> resumes and sends real WhatsApp message!
    const approveRes = await apiCall(baseUrl, `/api/automations/approvals/${approvalId}/review`, {
      method: 'POST',
      body: { decision: 'approved', notes: 'Looks good to send.' },
    });
    assert.equal(approveRes.status, 200);
    assert.equal(approveRes.data.resumedExecutionStatus, 'succeeded');
    assert.equal(h.sentWhatsApps.length, 1);
    assert.match(h.sentWhatsApps[0].body, /Hi Chidi/);
  } finally {
    await h.stop();
  }
});

test('Retries, Backoff, Dead-Lettering, Manual Retry without Duplicate Side-Effects & Paddy Explain', async () => {
  const h = createHarness();
  const baseUrl = await h.start();
  try {
    h.setEmailMode('transient_503');

    const createRes = await apiCall(baseUrl, '/api/automations/workflows', {
      method: 'POST',
      body: {
        name: 'Resilient Email Outreach',
        definition: {
          triggerEvent: 'lead.created',
          steps: [
            {
              id: 'task_before',
              type: 'action',
              label: 'Log Follow-Up Task',
              actionKey: 'create_task',
              config: { title: 'Prepare deck for {{trigger.contactName}}' },
            },
            {
              id: 'email_flaky',
              type: 'action',
              label: 'Send Intro Email',
              actionKey: 'send_email',
              config: { subject: 'Hello {{trigger.firstName}}', bodyHtml: '<p>Welcome!</p>' },
            },
          ],
        },
      },
    });
    const wfId = createRes.data.workflow.id;
    await apiCall(baseUrl, `/api/automations/workflows/${wfId}/activate`, { method: 'POST', body: {} });

    const emitRes = await emitWorkflowEvent({
      db: h.memDb as any,
      orgId: ORG_A,
      eventType: 'lead.created',
      entityType: 'opportunities',
      entityId: OPP_A,
      idempotencyKey: 'lead.created:retry_dlq',
      payload: {
        contactId: CONTACT_A,
        opportunityId: OPP_A,
        firstName: 'Chidi',
        contactName: 'Chidi Okafor',
        email: 'chidi@prospect.test',
      },
      textClient: h.mockTextClient,
      fetchImpl: h.mockFetch,
    });
    const execId = emitRes.executionsCreated[0];
    assert.equal(h.memDb.tables.tasks_and_approvals.length, 1);

    // Trigger attempts 2 & 3 -> should dead-letter cleanly
    for (let i = 0; i < 3; i++) {
      const dueJob = h.memDb.tables.workflow_jobs.find((j) => j.execution_id === execId && j.status === 'queued');
      if (dueJob) {
        dueJob.run_at = new Date(Date.now() - 1000).toISOString();
        await apiCall(baseUrl, '/api/automations/worker/process', { method: 'POST' });
      }
    }

    const failedExec = h.memDb.tables.workflow_execution_logs.find((e) => e.id === execId);
    assert.equal(failedExec.status, 'dead_lettered');
    assert.equal(h.memDb.tables.workflow_dead_letters.length, 1);

    // Ask Paddy to diagnose failed run
    const explainRes = await apiCall(baseUrl, `/api/automations/executions/${execId}/paddy-explain`, {
      method: 'POST',
    });
    assert.equal(explainRes.status, 200);
    assert.equal(explainRes.data.explanation.safeToRetry, true);
    assert.match(explainRes.data.explanation.rootCause, /503/);

    // Provider recovers -> manual retry completes run WITHOUT duplicating task_before!
    h.setEmailMode('ok');
    const retryRes = await apiCall(baseUrl, `/api/automations/executions/${execId}/retry`, {
      method: 'POST',
    });
    assert.equal(retryRes.status, 200);
    assert.equal(retryRes.data.execution.status, 'succeeded');
    assert.equal(h.sentEmails.length, 1);
    // Task was already succeeded in step 1 -> idempotency prevents a duplicate 2nd task!
    assert.equal(h.memDb.tables.tasks_and_approvals.length, 1);
  } finally {
    await h.stop();
  }
});

test('Recurring Schedule & Outbound Opt-Out Blocking', async () => {
  const h = createHarness();
  const baseUrl = await h.start();
  try {
    // 1. Recurring schedule workflow
    const schedWf = await apiCall(baseUrl, '/api/automations/workflows', {
      method: 'POST',
      body: {
        name: 'Weekly Pipeline Digest',
        definition: {
          triggerEvent: 'schedule.recurring',
          scheduleConfig: {
            scheduleType: 'weekly',
            dayOfWeek: 1,
            timeOfDay: '09:00',
            timezone: 'Africa/Lagos',
          },
          steps: [
            {
              id: 'notify_1',
              type: 'action',
              label: 'Notify Team',
              actionKey: 'notify_team',
              config: { title: 'Weekly Digest', body: 'Review active pipeline deals.' },
            },
          ],
        },
      },
    });
    assert.equal(schedWf.status, 201);
    await apiCall(baseUrl, `/api/automations/workflows/${schedWf.data.workflow.id}/activate`, {
      method: 'POST',
      body: {},
    });

    assert.equal(h.memDb.tables.workflow_schedules.length, 1);
    const oldNextRun = new Date(Date.now() - 60_000).toISOString();
    h.memDb.tables.workflow_schedules[0].next_run_at = oldNextRun;

    const workerRes = await apiCall(baseUrl, '/api/automations/worker/process', { method: 'POST' });
    assert.equal(workerRes.status, 200);
    assert.equal(workerRes.data.schedulesTriggered, 1);
    assert.ok(h.memDb.tables.workflow_schedules[0].next_run_at > oldNextRun);
    assert.ok(h.memDb.tables.in_app_notifications.length >= 1);

    // 2. Opted-out contact email must be blocked before calling Resend
    const emailWf = await apiCall(baseUrl, '/api/automations/workflows', {
      method: 'POST',
      body: {
        name: 'Email Follow Up',
        definition: {
          triggerEvent: 'manual.triggered',
          steps: [
            {
              id: 'send_blocked',
              type: 'action',
              label: 'Send Email',
              actionKey: 'send_email',
              config: { subject: 'Follow up', bodyHtml: '<p>Hi</p>' },
            },
          ],
        },
      },
    });
    await apiCall(baseUrl, `/api/automations/workflows/${emailWf.data.workflow.id}/activate`, {
      method: 'POST',
      body: {},
    });
    const runOptOut = await apiCall(baseUrl, `/api/automations/workflows/${emailWf.data.workflow.id}/run`, {
      method: 'POST',
      body: {
        triggerPayload: {
          contactId: CONTACT_OPTOUT,
          email: 'optout@prospect.test',
        },
      },
    });
    assert.equal(runOptOut.status, 200);
    assert.equal(h.sentEmails.length, 0);
  } finally {
    await h.stop();
  }
});
