export interface WorkspaceDiscountTier {
  id?: string;
  minQuantity: number;
  maxQuantity: number | null;
  discountPercent: number;
}
export interface WorkspacePricingConfig {
  enabled: boolean;
  currency: string;
  unitPriceMinor: number;
  minimumNetUnitPriceMinor: number;
  tiers: WorkspaceDiscountTier[];
}
export interface WorkspaceCheckoutQuote {
  currency: string;
  quantity: number;
  tier: WorkspaceDiscountTier | null;
  discountPercent: number;
  unitPriceMinor: number;
  netUnitPriceMinor: number;
  totalMinor: number;
}
export function quoteAdditionalWorkspace(config: WorkspacePricingConfig, activePaidCount: number): WorkspaceCheckoutQuote {
  if (!config.enabled) throw new Error('Additional workspace purchases are temporarily unavailable.');
  if (!Number.isSafeInteger(activePaidCount) || activePaidCount < 0) throw new Error('Invalid active workspace count.');
  if (!Number.isSafeInteger(config.unitPriceMinor) || config.unitPriceMinor <= 0) throw new Error('Workspace price is not configured.');
  if (!Number.isSafeInteger(config.minimumNetUnitPriceMinor) || config.minimumNetUnitPriceMinor < 0 ||
      config.minimumNetUnitPriceMinor > config.unitPriceMinor) throw new Error('Workspace minimum price is invalid.');
  if (!config.currency || !/^[A-Z]{3}$/.test(config.currency)) throw new Error('Workspace currency is invalid.');
  const tiers = [...config.tiers].sort((a,b)=>a.minQuantity-b.minQuantity);
  let previousMax = 0;
  for (const tier of tiers) {
    if (!Number.isSafeInteger(tier.minQuantity) || tier.minQuantity < 1 ||
        (tier.maxQuantity !== null && (!Number.isSafeInteger(tier.maxQuantity) || tier.maxQuantity < tier.minQuantity)) ||
        !Number.isFinite(tier.discountPercent) || tier.discountPercent < 0 || tier.discountPercent > 100 ||
        tier.minQuantity <= previousMax) throw new Error('Workspace discount tiers are invalid or overlapping.');
    previousMax = tier.maxQuantity ?? Number.MAX_SAFE_INTEGER;
  }
  const quantity = activePaidCount + 1;
  const tier = tiers.find(t => quantity >= t.minQuantity && (t.maxQuantity === null || quantity <= t.maxQuantity)) || null;
  const discountPercent = tier?.discountPercent ?? 0;
  const discountMinor = Math.min(Math.round(config.unitPriceMinor * discountPercent / 100),
    Math.max(0, config.unitPriceMinor - config.minimumNetUnitPriceMinor));
  const netUnitPriceMinor = config.unitPriceMinor - discountMinor;
  if (!Number.isSafeInteger(netUnitPriceMinor) || !Number.isSafeInteger(netUnitPriceMinor * quantity)) {
    throw new Error('Workspace checkout amount exceeds safe currency limits.');
  }
  return { currency: config.currency, quantity, tier, discountPercent, unitPriceMinor: config.unitPriceMinor, netUnitPriceMinor, totalMinor: netUnitPriceMinor };
}
