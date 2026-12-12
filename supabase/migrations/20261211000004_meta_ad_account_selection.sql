-- Persist the selected Meta ad account identifier separately from OAuth identity.
ALTER TABLE public.integration_connections
  ADD COLUMN IF NOT EXISTS external_account_id text;

CREATE INDEX IF NOT EXISTS idx_integration_connections_meta_external_account
  ON public.integration_connections (organization_id, external_account_id)
  WHERE provider_key = 'meta_ads' AND external_account_id IS NOT NULL;

COMMENT ON COLUMN public.integration_connections.external_account_id IS
  'Selected Meta ad account ID (not a credential); scoped to the owning organisation.';
