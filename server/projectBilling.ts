/** Validates a real calendar date in YYYY-MM-DD form (not merely a parseable date string). */
export function isValidDateOnly(value: string): boolean {
  if (!/^\\d{4}-\\d{2}-\\d{2}$/.test(value)) return false;
  const parsed = new Date(value + 'T00:00:00.000Z');
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export type ProjectBillingInterval = 'one_time' | 'monthly' | 'quarterly' | 'annual';

export interface ProjectBillingLineItem {
  serviceKey: string;
  description: string;
  quantity: number;
  unitAmountMinor: number;
}

export interface BulkDiscountTier {
  minimumServices: number;
  discountPercent: number;
}

export interface ProjectBillingQuoteInput {
  currency: string;
  billingInterval: ProjectBillingInterval;
  lineItems: ProjectBillingLineItem[];
  bulkDiscountTiers?: BulkDiscountTier[];
  manualDiscountMinor?: number;
  taxPercent?: number;
}

export interface ProjectBillingQuote {
  currency: string;
  billingInterval: ProjectBillingInterval;
  serviceCount: number;
  subtotalMinor: number;
  bulkDiscountPercent: number;
  bulkDiscountMinor: number;
  manualDiscountMinor: number;
  discountMinor: number;
  taxableMinor: number;
  taxMinor: number;
  totalMinor: number;
}

function assertSafeNonNegativeInteger(value: number, label: string): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error(`${label} must be a non-negative safe integer.`);
  }
}

function clampPercent(value: number, label: string): number {
  if (!Number.isFinite(value) || value < 0 || value > 100) {
    throw new Error(`${label} must be between 0 and 100.`);
  }
  return value;
}

/**
 * Calculates one billing period only. The returned snapshot can be stored on an
 * invoice; future recurring periods must be recalculated from the active contract.
 */
export function calculateProjectBillingQuote(input: ProjectBillingQuoteInput): ProjectBillingQuote {
  if (!input.currency || !/^[A-Z]{3}$/.test(input.currency)) {
    throw new Error('Currency must be a three-letter uppercase ISO code.');
  }
  if (!['one_time', 'monthly', 'quarterly', 'annual'].includes(input.billingInterval)) {
    throw new Error('Unsupported project billing interval.');
  }
  if (!Array.isArray(input.lineItems) || input.lineItems.length === 0 || input.lineItems.length > 50) {
    throw new Error('A quote must contain between 1 and 50 line items.');
  }

  let subtotalMinor = 0;
  const serviceKeys = new Set<string>();
  for (const [index, item] of input.lineItems.entries()) {
    if (!item.serviceKey?.trim() || !item.description?.trim()) {
      throw new Error(`Line item ${index + 1} requires a service key and description.`);
    }
    if (!Number.isSafeInteger(item.quantity) || item.quantity < 1 || item.quantity > 10000) {
      throw new Error(`Line item ${index + 1} quantity must be an integer from 1 to 10000.`);
    }
    assertSafeNonNegativeInteger(item.unitAmountMinor, `Line item ${index + 1} unit amount`);
    const lineTotal = item.quantity * item.unitAmountMinor;
    if (!Number.isSafeInteger(lineTotal) || !Number.isSafeInteger(subtotalMinor + lineTotal)) {
      throw new Error('Quote subtotal exceeds the safe monetary range.');
    }
    subtotalMinor += lineTotal;
    serviceKeys.add(item.serviceKey.trim().toLowerCase());
  }

  const tiers = [...(input.bulkDiscountTiers || [])].map((tier) => ({
    minimumServices: tier.minimumServices,
    discountPercent: clampPercent(tier.discountPercent, 'Bulk discount percentage'),
  }));
  for (const tier of tiers) {
    if (!Number.isSafeInteger(tier.minimumServices) || tier.minimumServices < 2) {
      throw new Error('Bulk discount minimumServices must be an integer of at least 2.');
    }
  }
  tiers.sort((a, b) => a.minimumServices - b.minimumServices);
  for (let i = 1; i < tiers.length; i += 1) {
    if (tiers[i].minimumServices === tiers[i - 1].minimumServices) {
      throw new Error('Bulk discount tiers cannot repeat a service threshold.');
    }
  }

  const serviceCount = serviceKeys.size;
  const eligibleTier = tiers.filter((tier) => serviceCount >= tier.minimumServices).at(-1);
  const bulkDiscountPercent = eligibleTier?.discountPercent || 0;
  const bulkDiscountMinor = Math.min(subtotalMinor, Math.round(subtotalMinor * bulkDiscountPercent / 100));

  const requestedManualDiscount = input.manualDiscountMinor ?? 0;
  assertSafeNonNegativeInteger(requestedManualDiscount, 'Manual discount');
  const manualDiscountMinor = Math.min(subtotalMinor - bulkDiscountMinor, requestedManualDiscount);
  const discountMinor = bulkDiscountMinor + manualDiscountMinor;
  const taxableMinor = subtotalMinor - discountMinor;
  const taxPercent = clampPercent(input.taxPercent ?? 0, 'Tax percentage');
  const taxMinor = Math.round(taxableMinor * taxPercent / 100);
  const totalMinor = taxableMinor + taxMinor;
  if (!Number.isSafeInteger(totalMinor)) throw new Error('Quote total exceeds the safe monetary range.');

  return {
    currency: input.currency,
    billingInterval: input.billingInterval,
    serviceCount,
    subtotalMinor,
    bulkDiscountPercent,
    bulkDiscountMinor,
    manualDiscountMinor,
    discountMinor,
    taxableMinor,
    taxMinor,
    totalMinor,
  };
}

/** Returns the next UTC billing date, clamping month-end dates (e.g. Jan 31 -> Feb 28). */
export function getNextProjectBillingDate(
  periodStart: string | Date,
  interval: Exclude<ProjectBillingInterval, 'one_time'>
): Date {
  const start = periodStart instanceof Date ? new Date(periodStart.getTime()) : new Date(periodStart);
  if (Number.isNaN(start.getTime())) throw new Error('A valid billing period start date is required.');
  const months = interval === 'monthly' ? 1 : interval === 'quarterly' ? 3 : 12;
  const year = start.getUTCFullYear();
  const month = start.getUTCMonth();
  const day = start.getUTCDate();
  const targetMonthStart = new Date(Date.UTC(year, month + months, 1));
  const lastDay = new Date(Date.UTC(targetMonthStart.getUTCFullYear(), targetMonthStart.getUTCMonth() + 1, 0)).getUTCDate();
  targetMonthStart.setUTCDate(Math.min(day, lastDay));
  targetMonthStart.setUTCHours(start.getUTCHours(), start.getUTCMinutes(), start.getUTCSeconds(), start.getUTCMilliseconds());
  return targetMonthStart;
}
