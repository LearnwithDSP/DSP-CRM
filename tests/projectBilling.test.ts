import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateProjectBillingQuote, getNextProjectBillingDate, isValidDateOnly } from '../server/projectBilling.ts';

const items = [
  { serviceKey: 'seo', description: 'SEO retainer', quantity: 1, unitAmountMinor: 10000000 },
  { serviceKey: 'content', description: 'Content production', quantity: 1, unitAmountMinor: 5000000 },
  { serviceKey: 'ads', description: 'Paid media management', quantity: 1, unitAmountMinor: 2500000 },
];

test('applies the highest eligible bulk discount to distinct services', () => {
  const quote = calculateProjectBillingQuote({
    currency: 'NGN',
    billingInterval: 'monthly',
    lineItems: items,
    bulkDiscountTiers: [
      { minimumServices: 2, discountPercent: 5 },
      { minimumServices: 3, discountPercent: 10 },
    ],
  });
  assert.equal(quote.serviceCount, 3);
  assert.equal(quote.subtotalMinor, 17500000);
  assert.equal(quote.bulkDiscountPercent, 10);
  assert.equal(quote.bulkDiscountMinor, 1750000);
  assert.equal(quote.totalMinor, 15750000);
});

test('caps manual discounts and calculates tax after all discounts', () => {
  const quote = calculateProjectBillingQuote({
    currency: 'NGN',
    billingInterval: 'one_time',
    lineItems: [{ serviceKey: 'web', description: 'Website', quantity: 1, unitAmountMinor: 10000 }],
    manualDiscountMinor: 12000,
    taxPercent: 7.5,
  });
  assert.equal(quote.discountMinor, 10000);
  assert.equal(quote.taxableMinor, 0);
  assert.equal(quote.taxMinor, 0);
  assert.equal(quote.totalMinor, 0);
});

test('counts distinct services, not duplicate line items, for bulk discounts', () => {
  const quote = calculateProjectBillingQuote({
    currency: 'USD',
    billingInterval: 'quarterly',
    lineItems: [
      { serviceKey: 'seo', description: 'SEO audit', quantity: 1, unitAmountMinor: 1000 },
      { serviceKey: 'seo', description: 'SEO support', quantity: 2, unitAmountMinor: 500 },
    ],
    bulkDiscountTiers: [{ minimumServices: 2, discountPercent: 20 }],
  });
  assert.equal(quote.serviceCount, 1);
  assert.equal(quote.bulkDiscountMinor, 0);
});

test('rejects malformed prices, duplicate discount thresholds and invalid tax', () => {
  assert.throws(() => calculateProjectBillingQuote({
    currency: 'NGN', billingInterval: 'monthly',
    lineItems: [{ serviceKey: 'x', description: 'X', quantity: 1, unitAmountMinor: -1 }],
  }), /non-negative safe integer/);
  assert.throws(() => calculateProjectBillingQuote({
    currency: 'NGN', billingInterval: 'monthly', lineItems: items,
    bulkDiscountTiers: [{ minimumServices: 2, discountPercent: 5 }, { minimumServices: 2, discountPercent: 8 }],
  }), /cannot repeat/);
  assert.throws(() => calculateProjectBillingQuote({
    currency: 'NGN', billingInterval: 'monthly', lineItems: items, taxPercent: 101,
  }), /between 0 and 100/);
});

test('advances monthly, quarterly and annual billing dates without month-end drift', () => {
  assert.equal(getNextProjectBillingDate('2026-01-31T10:15:00.000Z', 'monthly').toISOString(), '2026-02-28T10:15:00.000Z');
  assert.equal(getNextProjectBillingDate('2026-01-31T10:15:00.000Z', 'quarterly').toISOString(), '2026-04-30T10:15:00.000Z');
  assert.equal(getNextProjectBillingDate('2026-02-28T10:15:00.000Z', 'annual').toISOString(), '2027-02-28T10:15:00.000Z');
});

test('validates strict calendar dates for contracts', () => {
  assert.equal(isValidDateOnly('2026-12-15'), true);
  assert.equal(isValidDateOnly('2026-02-28'), true);
  assert.equal(isValidDateOnly('2026-02-31'), false);
  assert.equal(isValidDateOnly('15-12-2026'), false);
  assert.equal(isValidDateOnly('2026-2-5'), false);
});
