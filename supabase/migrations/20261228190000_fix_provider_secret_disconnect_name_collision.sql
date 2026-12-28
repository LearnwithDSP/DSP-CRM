-- Supabase Vault enforces a global unique index on vault.secrets.name.
-- Reusing the same literal name for every revoked credential makes the second
-- disconnect fail with a unique-constraint violation. Keep the existing
-- per-secret name and replace only the encrypted payload with a revocation marker.
CREATE OR REPLACE FUNCTION public.delete_provider_secret(
  p_organization_id uuid,
  p_provider_key text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, vault, pg_temp
AS $$
DECLARE
  v_secret_id uuid;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service role required' USING ERRCODE = '42501';
  END IF;

  DELETE FROM public.provider_secret_references
   WHERE organization_id = p_organization_id
     AND provider_key = p_provider_key
  RETURNING vault_secret_id INTO v_secret_id;

  IF v_secret_id IS NOT NULL THEN
    PERFORM vault.update_secret(
      v_secret_id,
      'REVOKED',
      NULL,
      'Revoked by DSP SMART'
    );
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.delete_provider_secret(uuid, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.delete_provider_secret(uuid, text)
  TO service_role;
