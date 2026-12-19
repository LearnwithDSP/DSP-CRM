import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateLifecyclePure } from '../server/trialEngine.ts';

const settings = { defaultGracePeriodDays: 2, trialEndingSoonThresholdDays: 3 } as any;
const org = { organizationType: 'client', status: 'active' } as any;
const periodEnd = Date.parse('2026-12-20T12:00:00.000Z');

function pastDue(currentPeriodEnd = '2026-12-20T12:00:00.000Z') {
  return {
    status: 'past_due',
    currentPeriodEnd,
    trialGraceEndsAt: null,
    expirationBehavior: 'read_only',
  } as any;
}

test('past-due subscription remains writable during the two-day grace period', () => {
  const result = evaluateLifecyclePure(org, pastDue(), settings, periodEnd + 36 * 60 * 60 * 1000, 2);
  assert.equal(result.lifecycleState, 'grace_period');
  assert.equal(result.isReadOnly, false);
  assert.equal(result.graceDaysRemaining, 1);
});

test('past-due subscription becomes read-only after two full grace days', () => {
  const result = evaluateLifecyclePure(org, pastDue(), settings, periodEnd + 2 * 86400000 + 1, 2);
  assert.equal(result.lifecycleState, 'read_only');
  assert.equal(result.isReadOnly, true);
  assert.equal(result.graceDaysRemaining, 0);
});

test('past-due subscription does not start grace before the paid period ends', () => {
  const result = evaluateLifecyclePure(org, pastDue(), settings, periodEnd - 60_000, 2);
  assert.equal(result.lifecycleState, 'past_due');
  assert.equal(result.isReadOnly, false);
});
