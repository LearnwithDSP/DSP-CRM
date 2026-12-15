import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateAdditionalWorkspaceQuote } from '../server/additionalWorkspaceBilling.ts';

const config = {
  currency: 'NGN',
  unitPriceMinor: 1000000,
  minimumNetUnitPriceMinor: 800000,
  tiers: [
    { id: 'tier-5-9', minQuantity: 5, maxQuantity: 9, discountPercent: 5 },
    { id: 'tier-10-14', minQuantity: 10, maxQuantity: 14, discountPercent: 10 },
    { id: 'tier-15-plus', minQuantity: 15, maxQuantity: null, discountPercent: 25 },
  ],
};

test('does not discount fewer than five paid additional workspaces', () => {
  const quote = calculateAdditionalWorkspaceQuote(config, 4);
  assert.equal(quote.discountPercent, 0);
  assert.equal(quote.totalMinor, 4000000);
});

test('applies the configured volume tier only to additional workspaces', () => {
  const quote = calculateAdditionalWorkspaceQuote(config, 5);
  assert.equal(quote.quantity, 5);
  assert.equal(quote.discountPercent, 5);
  assert.equal(quote.discountMinor, 250000);
  assert.equal(quote.totalMinor, 4750000);
});

test('uses the matching tier at its inclusive boundary', () => {
  assert.equal(calculateAdditionalWorkspaceQuote(config, 10).discountPercent, 10);
  assert.equal(calculateAdditionalWorkspaceQuote(config, 14).discountPercent, 10);
  assert.equal(calculateAdditionalWorkspaceQuote(config, 15).discountPercent, 25);
});

test('enforces the minimum net price per additional workspace', () => {
  const quote = calculateAdditionalWorkspaceQuote(config, 15);
  assert.equal(quote.netUnitPriceMinor, 800000);
  assert.equal(quote.totalMinor, 12000000);
});

test('zero paid add-ons produce a zero total and no tier discount', () => {
  const quote = calculateAdditionalWorkspaceQuote(config, 0);
  assert.equal(quote.totalMinor, 0);
  assert.equal(quote.tierId, null);
});

test('rejects overlapping or invalid discount tiers', () => {
  assert.throws(() => calculateAdditionalWorkspaceQuote({
    ...config,
    tiers: [
      { id: 'a', minQuantity: 5, maxQuantity: 10, discountPercent: 5 },
      { id: 'b', minQuantity: 10, maxQuantity: null, discountPercent: 10 },
    ],
  }, 10), /cannot overlap/);
});

test('rejects invalid quantity and unsafe currency arithmetic', () => {
  assert.throws(() => calculateAdditionalWorkspaceQuote(config, -1), /non-negative integer/);
  assert.throws(() => calculateAdditionalWorkspaceQuote({
    ...config, unitPriceMinor: Number.MAX_SAFE_INTEGER,
  }, 2), /safe integer/);
});
