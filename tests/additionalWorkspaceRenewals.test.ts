import test from 'node:test';
import assert from 'node:assert/strict';
import { addOneCalendarMonth, makeWorkspaceRenewalReference } from '../server/additionalWorkspaceRenewals.ts';

test('adds one calendar month and clamps month-end dates', () => {
  assert.equal(addOneCalendarMonth(new Date('2026-01-31T10:15:00.000Z')).toISOString(), '2026-02-28T10:15:00.000Z');
  assert.equal(addOneCalendarMonth(new Date('2024-01-31T10:15:00.000Z')).toISOString(), '2024-02-29T10:15:00.000Z');
});

test('preserves time when advancing a monthly billing period', () => {
  assert.equal(addOneCalendarMonth(new Date('2026-03-15T08:30:45.123Z')).toISOString(), '2026-04-15T08:30:45.123Z');
});

test('creates a safe unique-reference prefix', () => {
  assert.match(makeWorkspaceRenewalReference('a-123'), /^DSP-WS-RENEW-a123-/);
  assert.throws(() => makeWorkspaceRenewalReference('---'));
});
