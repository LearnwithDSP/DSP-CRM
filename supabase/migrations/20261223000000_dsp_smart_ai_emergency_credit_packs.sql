-- DSP SMART: strict usage enforcement support and emergency AI credit packs
-- Additive migration. Existing plans, counters, subscriptions and tenant data are preserved.

ALTER TABLE public.platform_settings
  ADD COLUMN IF NOT EXISTS urgent_ai_credit_pack_size INT NOT NULL DEFAULT 10
  CHECK (urgent_ai_credit_pack_size BETWEEN 1 AND 50),
  ADD COLUMN IF NOT EXISTS urgent_ai_token_pack_size BIGINT NOT NULL DEFAULT 20000
  CHECK (urgent_ai_token_pack_size BETWEEN 1000 AND 1000000);

CREATE TABLE IF NOT EXISTS public.organization_ai_credit_packs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  period_start DATE NOT NULL,
  credits_granted INT NOT NULL CHECK (credits_granted BETWEEN 1 AND 50),
  tokens_granted BIGINT NOT NULL DEFAULT 20000 CHECK (tokens_granted BETWEEN 1000 AND 1000000),
  requested_by UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  request_reason TEXT NOT NULL DEFAULT 'Urgent AI work',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_org_ai_credit_pack_period UNIQUE (organization_id, period_start)
);

CREATE INDEX IF NOT EXISTS idx_org_ai_credit_packs_org_period
  ON public.organization_ai_credit_packs (organization_id, period_start DESC);

ALTER TABLE public.organization_ai_credit_packs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS organization_ai_credit_packs_select_workspace_member
  ON public.organization_ai_credit_packs;

CREATE POLICY organization_ai_credit_packs_select_workspace_member
  ON public.organization_ai_credit_packs
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.organization_members AS om
      WHERE om.organization_id = organization_ai_credit_packs.organization_id
        AND om.user_id = auth.uid()
        AND om.membership_status = 'active'
    )
    OR EXISTS (
      SELECT 1
      FROM public.agency_staff_assignments AS asa
      WHERE asa.client_organization_id = organization_ai_credit_packs.organization_id
        AND asa.staff_user_id = auth.uid()
        AND asa.status = 'active'
    )
  );

REVOKE ALL ON TABLE public.organization_ai_credit_packs FROM PUBLIC, anon;
GRANT SELECT ON TABLE public.organization_ai_credit_packs TO authenticated;
GRANT ALL ON TABLE public.organization_ai_credit_packs TO service_role;

COMMENT ON TABLE public.organization_ai_credit_packs IS
  'One capped emergency AI credit pack per organization per UTC calendar month. Grants are created only by authenticated server routes and audited.';
COMMENT ON COLUMN public.platform_settings.urgent_ai_credit_pack_size IS
  'Number of additional AI request credits in the emergency pack; capped between 1 and 50.';
COMMENT ON COLUMN public.platform_settings.urgent_ai_token_pack_size IS
  'Number of additional AI tokens in the emergency pack; capped between 1,000 and 1,000,000.';
