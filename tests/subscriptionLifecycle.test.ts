import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateLifecyclePure } from '../server/trialEngine.ts';

const settings = { defaultGracePeriodDays: 2, trialEndingSoonThresholdDays: 3 } as any;
const org = { organizationType: 'client', commercialModel: 'self_service', status: 'active' } as any;
const periodEnd = Date.parse('2026-12-20T12:00:00.000Z');

function pastDue(currentPeriodEnd = '2026-12-20T12:00:00.000Z') {
  return {
    status: 'past_due',
    currentPeriodEnd,
    trialGraceEndsAt: null,
    expirationBehavior: 'read_only',
  } as any;
}


function active(currentPeriodEnd = '2026-12-20T12:00:00.000Z') {
  return {
    status: 'active',
    currentPeriodEnd,
    trialGraceEndsAt: null,
    expirationBehavior: 'read_only',
  } as any;
}

test('active subscription enters the two-day grace period after its billing period ends', () => {
  const result = evaluateLifecyclePure(org, active(), settings, periodEnd + 36 * 60 * 60 * 1000, 2);
  assert.equal(result.lifecycleState, 'grace_period');
  assert.equal(result.isReadOnly, false);
  assert.equal(result.graceDaysRemaining, 1);
});

test('active subscription becomes read-only after its two-day grace period', () => {
  const result = evaluateLifecyclePure(org, active(), settings, periodEnd + 2 * 86400000 + 1, 2);
  assert.equal(result.lifecycleState, 'read_only');
  assert.equal(result.isReadOnly, true);
});

test('active subscription remains active before its paid period ends', () => {
  const result = evaluateLifecyclePure(org, active(), settings, periodEnd - 60_000, 2);
  assert.equal(result.lifecycleState, 'active');
  assert.equal(result.isReadOnly, false);
});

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

test('self-service workspace without a subscription is read-only', () => {
  const result = evaluateLifecyclePure(org, null, settings, Date.parse('2026-12-23T12:00:00.000Z'));
  assert.equal(result.lifecycleState, 'no_subscription');
  assert.equal(result.isReadOnly, true);
});

test('internal workspace without a SaaS subscription remains active', () => {
  const result = evaluateLifecyclePure({ organizationType: 'internal', commercialModel: 'internal', status: 'active' } as any, null, settings);
  assert.equal(result.lifecycleState, 'active');
  assert.equal(result.isReadOnly, false);
});

test('hybrid and agency-managed workspaces remain active without a primary SaaS plan', () => {
  for (const commercialModel of ['hybrid', 'agency_managed']) {
    const result = evaluateLifecyclePure({ organizationType: 'client', commercialModel, status: 'active' } as any, null, settings);
    assert.equal(result.lifecycleState, 'active');
    assert.equal(result.isReadOnly, false);
  }
});
