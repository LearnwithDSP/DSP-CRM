-- =============================================================================
-- DSP SMART v3.0 — Programmatic & Publisher Isolation RLS Security Policies
-- =============================================================================

ALTER TABLE public.publisher_organizations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.publisher_properties ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.publisher_placements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.supply_partners ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.programmatic_campaigns ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.programmatic_creatives ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.advertiser_media_wallets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.media_ledger_entries ENABLE ROW LEVEL SECURITY;

-- Helper: check if current user belongs to a publisher org
CREATE OR REPLACE FUNCTION public.can_access_publisher(pub_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.is_platform_admin(auth.uid()) OR EXISTS (
    SELECT 1
    FROM public.publisher_organizations p
    WHERE p.id = pub_id
      AND p.organization_id IS NOT NULL
      AND public.is_org_member(p.organization_id, auth.uid())
  );
$$;

-- Publisher organizations: only owning publisher org members or platform admins (advertisers CANNOT view publisher-private records)
CREATE POLICY pub_org_access ON public.publisher_organizations
  FOR ALL
  USING (public.can_access_publisher(id))
  WITH CHECK (public.is_platform_admin(auth.uid()) OR (organization_id IS NOT NULL AND public.is_org_member(organization_id, auth.uid())));

CREATE POLICY pub_props_access ON public.publisher_properties
  FOR ALL
  USING (public.can_access_publisher(publisher_id))
  WITH CHECK (public.can_access_publisher(publisher_id));

CREATE POLICY pub_placements_access ON public.publisher_placements
  FOR ALL
  USING (public.can_access_publisher(publisher_id) OR status = 'approved')
  WITH CHECK (public.can_access_publisher(publisher_id));

-- Supply partners: managed strictly by platform administrators
CREATE POLICY supply_partners_admin_only ON public.supply_partners
  FOR ALL
  USING (public.is_platform_admin(auth.uid()))
  WITH CHECK (public.is_platform_admin(auth.uid()));

-- Programmatic campaigns & creatives: strictly isolated per advertiser organization (publishers CANNOT view advertiser campaigns)
CREATE POLICY prog_campaigns_tenant ON public.programmatic_campaigns
  FOR ALL
  USING (public.can_access_org(organization_id))
  WITH CHECK (public.has_org_permission(organization_id, 'ads.write'));

CREATE POLICY prog_creatives_tenant ON public.programmatic_creatives
  FOR ALL
  USING (public.can_access_org(organization_id))
  WITH CHECK (public.has_org_permission(organization_id, 'ads.write'));

-- Advertiser wallets & media ledger: financial permission scoped per org
CREATE POLICY adv_wallets_tenant ON public.advertiser_media_wallets
  FOR ALL
  USING (public.has_org_permission(organization_id, 'finance.read'))
  WITH CHECK (public.has_org_permission(organization_id, 'finance.write'));

CREATE POLICY media_ledger_tenant ON public.media_ledger_entries
  FOR ALL
  USING (
    public.has_org_permission(organization_id, 'finance.read')
    OR (publisher_id IS NOT NULL AND public.can_access_publisher(publisher_id))
  )
  WITH CHECK (public.has_org_permission(organization_id, 'finance.write'));
