import assert from 'node:assert/strict';
import test from 'node:test';

import { computeUsageMetersFromValues } from '../server/trialEngine.ts';

const settings = {
  trialDefaultLimits: {
    aiRequests: 15,
    aiTokens: 20000,
    seats: 2,
    workflows: 2,
    crmContacts: 100,
    adAccounts: 1,
    socialAccounts: 2,
    goals: 2,
    campaigns: 3,
    storageMb: 250,
  },
} as any;

const usage = {
  organizationId: '11111111-1111-4111-8111-111111111111',
  periodStart: '2026-12-01T00:00:00.000Z',
  periodEnd: '2027-01-01T00:00:00.000Z',
  aiRequestsUsed: 8,
  aiTokensUsed: 9000,
  activeSeats: 3,
  connectedAdAccounts: 2,
  connectedSocialAccounts: 4,
  activeGoals: 2,
  activeCampaigns: 4,
  activeWorkflows: 3,
  crmContactsCount: 120,
  storageUsedMb: 300,
  updatedAt: '2026-12-23T00:00:00.000Z',
} as any;

const plan = {
  limits: {
    aiRequests: 120,
    aiTokens: 150000,
    users: 8,
    workflows: 12,
    contacts: 5000,
    adAccounts: 5,
    socialAccounts: 6,
    goals: 10,
    campaigns: 25,
    storageMb: 3000,
  },
} as any;

function meterMap(rows: ReturnType<typeof computeUsageMetersFromValues>) {
  return new Map(rows.map((row) => [row.metric, row]));
}

test('paid subscription meters use the selected plan limits across all metered resources', () => {
  const meters = meterMap(
    computeUsageMetersFromValues(usage, plan, { status: 'active' } as any, settings)
  );

  const expected: Record<string, number> = {
    ai_requests: 120,
    ai_tokens: 150000,
    seats: 8,
    workflows: 12,
    crm_contacts: 5000,
    ad_accounts: 5,
    social_accounts: 6,
    goals: 10,
    campaigns: 25,
    storage_mb: 3000,
  };

  for (const [metric, limit] of Object.entries(expected)) {
    const row = meters.get(metric as any);
    assert.ok(row, `missing meter: ${metric}`);
    assert.equal(row.limit, limit, `${metric} should enforce its plan allowance`);
    assert.equal(row.baseLimit, limit, `${metric} should preserve its base package allowance`);
    assert.equal(row.bonusLimit, 0, `${metric} should begin without bonus allowance`);
  }
});

test('trial meters are capped by the platform trial defaults', () => {
  const meters = meterMap(
    computeUsageMetersFromValues(usage, plan, { status: 'trial' } as any, settings)
  );

  const expected: Record<string, number> = {
    ai_requests: 15,
    ai_tokens: 20000,
    seats: 2,
    workflows: 2,
    crm_contacts: 100,
    ad_accounts: 1,
    social_accounts: 2,
    goals: 2,
    campaigns: 3,
    storage_mb: 250,
  };

  for (const [metric, limit] of Object.entries(expected)) {
    assert.equal(meters.get(metric as any)?.limit, limit, `trial ${metric} cap`);
  }
});

test('unsubscribed workspaces fall back to bounded platform default allowances', () => {
  const meters = meterMap(computeUsageMetersFromValues(usage, null, null, settings));
  const expected: Record<string, number> = {
    ai_requests: 15,
    ai_tokens: 20000,
    seats: 2,
    workflows: 2,
    crm_contacts: 100,
    ad_accounts: 1,
    social_accounts: 2,
    goals: 2,
    campaigns: 3,
    storage_mb: 250,
  };

  for (const [metric, limit] of Object.entries(expected)) {
    assert.equal(meters.get(metric as any)?.limit, limit, `unsubscribed ${metric} default cap`);
  }
});
