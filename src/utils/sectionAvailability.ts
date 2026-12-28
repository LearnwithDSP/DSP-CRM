import type { WorkspaceSnapshot } from '../contexts/AppContext';

export type ComingSoonSectionKey = 'programmatic' | 'publishers' | 'inventory' | 'supply';

/**
 * Keep dashboard availability in one place so the sidebar and route guard
 * make the same decision. "Awaiting approval" is deliberately not locked.
 */
export function getComingSoonSections(workspace: WorkspaceSnapshot | null | undefined): Set<ComingSoonSectionKey> {
  const sections = new Set<ComingSoonSectionKey>();
  const liveProgrammaticCount = (workspace?.programmaticCampaigns || []).filter((item) => item.status === 'delivering').length;
  const pendingProgrammaticCount = (workspace?.programmaticCampaigns || []).filter((item) => item.status === 'pending_approval').length;
  const verifiedPublisherCount = (workspace?.publisherProperties || []).filter(
    (item) => item.verificationStatus === 'verified' && item.eligibility === 'eligible'
  ).length;
  const approvedPlacementCount = (workspace?.publisherPlacements || []).filter((item) => item.status === 'approved').length;
  const healthySupplyCount = (workspace?.supplyPartners || []).filter((item) => item.healthStatus === 'healthy').length;

  if (liveProgrammaticCount === 0 && pendingProgrammaticCount === 0) sections.add('programmatic');
  if (verifiedPublisherCount === 0) sections.add('publishers');
  if (approvedPlacementCount === 0) sections.add('inventory');
  if (healthySupplyCount === 0) sections.add('supply');
  return sections;
}

export function isComingSoonSection(section: string, workspace: WorkspaceSnapshot | null | undefined): boolean {
  return getComingSoonSections(workspace).has(section as ComingSoonSectionKey);
}
