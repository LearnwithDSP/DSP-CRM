ALTER TABLE public.crm_lead_segments
  ADD COLUMN IF NOT EXISTS segment_type text NOT NULL DEFAULT 'dynamic'
  CHECK (segment_type IN ('dynamic','manual'));

CREATE TABLE IF NOT EXISTS public.crm_lead_segment_members (
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  segment_id uuid NOT NULL REFERENCES public.crm_lead_segments(id) ON DELETE CASCADE,
  contact_id uuid NOT NULL REFERENCES public.contacts(id) ON DELETE CASCADE,
  added_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  added_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, segment_id, contact_id)
);
CREATE INDEX IF NOT EXISTS crm_lead_segment_members_contact_idx
  ON public.crm_lead_segment_members (organization_id, contact_id);
ALTER TABLE public.crm_lead_segment_members ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.crm_lead_segment_members FROM anon, authenticated;
GRANT SELECT, INSERT, DELETE ON public.crm_lead_segment_members TO service_role;
