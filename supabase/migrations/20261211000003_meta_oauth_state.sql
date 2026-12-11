-- One-time, server-only OAuth state store. The raw state is never persisted.
CREATE TABLE IF NOT EXISTS public.meta_oauth_states (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  state_hash text NOT NULL UNIQUE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  CONSTRAINT meta_oauth_state_hash_format CHECK (state_hash ~ '^[a-f0-9]{64}$'),
  CONSTRAINT meta_oauth_state_expiry CHECK (expires_at > created_at)
);

CREATE INDEX IF NOT EXISTS idx_meta_oauth_states_expiry
  ON public.meta_oauth_states (expires_at);

ALTER TABLE public.meta_oauth_states ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.meta_oauth_states FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.meta_oauth_states TO service_role;

CREATE OR REPLACE FUNCTION public.consume_meta_oauth_state(p_state_hash text)
RETURNS TABLE(user_id uuid, organization_id uuid)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $$
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service role required' USING ERRCODE = '42501';
  END IF;
  IF p_state_hash IS NULL OR p_state_hash !~ '^[a-f0-9]{64}$' THEN
    RETURN;
  END IF;

  RETURN QUERY
  UPDATE public.meta_oauth_states s
     SET consumed_at = now()
   WHERE s.state_hash = p_state_hash
     AND s.consumed_at IS NULL
     AND s.expires_at > now()
  RETURNING s.user_id, s.organization_id;
END;
$$;

REVOKE ALL ON FUNCTION public.consume_meta_oauth_state(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_meta_oauth_state(text) TO service_role;

COMMENT ON TABLE public.meta_oauth_states IS
  'Server-only one-time OAuth state records. Only SHA-256 state hashes are stored.';
