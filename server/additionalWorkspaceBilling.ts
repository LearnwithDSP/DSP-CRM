export interface AdditionalWorkspaceDiscountTier {
  id: string;
  minQuantity: number;
  maxQuantity: number | null;
  discountPercent: number;
}

export interface AdditionalWorkspacePricingConfig {
  currency: string;
  unitPriceMinor: number;
  minimumNetUnitPriceMinor: number;
  tiers: AdditionalWorkspaceDiscountTier[];
}

export interface AdditionalWorkspaceQuote {
  currency: string;
  quantity: number;
  unitPriceMinor: number;
  discountPercent: number;
  discountPerWorkspaceMinor: number;
  netUnitPriceMinor: number;
  subtotalMinor: number;
  discountMinor: number;
  totalMinor: number;
  tierId: string | null;
}

function assertSafeMinor(value: number, label: string): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error(`${label} must be a non-negative safe integer in minor currency units.`);
  }
}

function validateTiers(tiers: AdditionalWorkspaceDiscountTier[]): void {
  const sorted = [...tiers].sort((a, b) => a.minQuantity - b.minQuantity);
  let previousMax = 0;
  for (const tier of sorted) {
    if (!tier.id.trim()) throw new Error('Every workspace discount tier needs an ID.');
    if (!Number.isSafeInteger(tier.minQuantity) || tier.minQuantity < 1) {
      throw new Error('Tier minimum quantity must be a positive integer.');
    }
    if (tier.maxQuantity !== null &&
        (!Number.isSafeInteger(tier.maxQuantity) || tier.maxQuantity < tier.minQuantity)) {
      throw new Error('Tier maximum quantity must be greater than or equal to its minimum.');
    }
    if (!Number.isFinite(tier.discountPercent) || tier.discountPercent < 0 || tier.discountPercent > 100) {
      throw new Error('Workspace discount must be between 0 and 100 percent.');
    }
    if (tier.minQuantity <= previousMax) throw new Error('Workspace discount tiers cannot overlap.');
    previousMax = tier.maxQuantity ?? Number.MAX_SAFE_INTEGER;
  }
}

/**
 * Prices only paid add-on workspaces. The main SaaS subscription is deliberately
 * outside this calculator and must never be included in quantity or discounts.
 */
export function calculateAdditionalWorkspaceQuote(
  config: AdditionalWorkspacePricingConfig,
  activePaidAdditionalWorkspaceCount: number
): AdditionalWorkspaceQuote {
  assertSafeMinor(config.unitPriceMinor, 'Workspace unit price');
  assertSafeMinor(config.minimumNetUnitPriceMinor, 'Minimum net workspace price');
  if (!config.currency.trim()) throw new Error('Currency is required.');
  if (!Number.isSafeInteger(activePaidAdditionalWorkspaceCount) || activePaidAdditionalWorkspaceCount < 0) {
    throw new Error('Active paid additional workspace count must be a non-negative integer.');
  }
  validateTiers(config.tiers);

  const quantity = activePaidAdditionalWorkspaceCount;
  const tier = [...config.tiers]
    .sort((a, b) => a.minQuantity - b.minQuantity)
    .find((item) => quantity >= item.minQuantity &&
      (item.maxQuantity === null || quantity <= item.maxQuantity)) || null;
  const discountPercent = tier?.discountPercent ?? 0;
  const requestedDiscountMinor = Math.round(config.unitPriceMinor * discountPercent / 100);
  const maxDiscountMinor = Math.max(0, config.unitPriceMinor - config.minimumNetUnitPriceMinor);
  const discountPerWorkspaceMinor = Math.min(requestedDiscountMinor, maxDiscountMinor);
  const netUnitPriceMinor = config.unitPriceMinor - discountPerWorkspaceMinor;
  const subtotalMinor = config.unitPriceMinor * quantity;
  const discountMinor = discountPerWorkspaceMinor * quantity;
  const totalMinor = netUnitPriceMinor * quantity;

  for (const [value, label] of [
    [subtotalMinor, 'Workspace subtotal'],
    [discountMinor, 'Workspace discount'],
    [totalMinor, 'Workspace total'],
  ] as const) assertSafeMinor(value, label);

  return {
    currency: config.currency,
    quantity,
    unitPriceMinor: config.unitPriceMinor,
    discountPercent,
    discountPerWorkspaceMinor,
    netUnitPriceMinor,
    subtotalMinor,
    discountMinor,
    totalMinor,
    tierId: tier?.id ?? null,
  };
}
