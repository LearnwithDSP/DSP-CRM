-- Gmail and TikTok OAuth foundation for DSP CRM.
-- This migration only creates secure server-side state storage and expands provider keys.
-- It does not connect any provider or contain credentials.

ALTER TABLE public.provider_secret_references
  DROP CONSTRAINT IF EXISTS provider_secret_references_provider_key_check;

ALTER TABLE public.provider_secret_references
  ADD CONSTRAINT provider_secret_references_provider_key_check
  CHECK (provider_key IN (
    'meta_social',
    'whatsapp_business',
    'resend',
    'google_gmail',
    'tiktok_social',
    'tiktok_ads'
  ));

-- OAuth state is hashed before storage. Raw state and provider tokens never enter
-- browser-readable tables. Only service_role may access this table.
CREATE TABLE IF NOT EXISTS public.integration_oauth_states (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  state_hash text NOT NULL UNIQUE CHECK (length(state_hash) = 64),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  provider_key text NOT NULL CHECK (provider_key IN ('google_gmail','tiktok_social','tiktok_ads')),
  redirect_uri text NOT NULL,
  code_verifier text,
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (expires_at > created_at)
);

CREATE INDEX IF NOT EXISTS idx_integration_oauth_states_expiry
  ON public.integration_oauth_states (expires_at)
  WHERE consumed_at IS NULL;

ALTER TABLE public.integration_oauth_states ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.integration_oauth_states FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.integration_oauth_states TO service_role;

-- Atomic one-time state claim. A state can be consumed once only, and expired
-- or already-consumed states return no row.
CREATE OR REPLACE FUNCTION public.claim_integration_oauth_state(p_state_hash text)
RETURNS TABLE (
  organization_id uuid,
  user_id uuid,
  provider_key text,
  redirect_uri text,
  code_verifier text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $$
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service role required' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  UPDATE public.integration_oauth_states AS s
     SET consumed_at = now()
   WHERE s.state_hash = p_state_hash
     AND s.consumed_at IS NULL
     AND s.expires_at > now()
  RETURNING s.organization_id, s.user_id, s.provider_key, s.redirect_uri, s.code_verifier;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_integration_oauth_state(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_integration_oauth_state(text) TO service_role;

COMMENT ON TABLE public.integration_oauth_states IS
  'One-time, short-lived OAuth state records for Gmail and TikTok; service-role access only.';
