-- DSP SMART: secure Meta credential storage through Supabase Vault.
-- Apply only after reviewing this migration in the feature branch.
-- No access token is stored in a public application column.

ALTER TABLE public.integration_connections
  ADD COLUMN IF NOT EXISTS vault_secret_id uuid;

CREATE INDEX IF NOT EXISTS idx_integration_connections_meta_vault_secret
  ON public.integration_connections (vault_secret_id)
  WHERE vault_secret_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.store_meta_access_token(
  p_connection_id uuid,
  p_access_token text,
  p_account_label text DEFAULT NULL,
  p_granted_scopes text[] DEFAULT ARRAY[]::text[],
  p_token_expires_at timestamptz DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, vault, auth
AS $$
DECLARE
  v_secret_id uuid;
  v_existing_secret_id uuid;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service role required' USING ERRCODE = '42501';
  END IF;

  IF p_connection_id IS NULL OR NULLIF(btrim(p_access_token), '') IS NULL THEN
    RAISE EXCEPTION 'connection and access token are required' USING ERRCODE = '22023';
  END IF;

  SELECT vault_secret_id
    INTO v_existing_secret_id
    FROM public.integration_connections
   WHERE id = p_connection_id
     AND provider_key = 'meta_ads'
     AND category = 'advertising'
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Meta integration connection not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_existing_secret_id IS NULL THEN
    v_secret_id := vault.create_secret(
      p_access_token,
      'dsp-smart-meta-' || p_connection_id::text,
      'DSP SMART Meta Marketing API credential; connection=' || p_connection_id::text,
      NULL
    );
  ELSE
    PERFORM vault.update_secret(
      v_existing_secret_id,
      p_access_token,
      'dsp-smart-meta-' || p_connection_id::text,
      'DSP SMART Meta Marketing API credential; connection=' || p_connection_id::text,
      NULL
    );
    v_secret_id := v_existing_secret_id;
  END IF;

  UPDATE public.integration_connections
     SET vault_secret_id = v_secret_id,
         account_label = COALESCE(NULLIF(btrim(p_account_label), ''), account_label),
         granted_scopes = COALESCE(p_granted_scopes, ARRAY[]::text[]),
         token_expires_at = p_token_expires_at,
         status = 'connected',
         error_detail = NULL
   WHERE id = p_connection_id;

  RETURN v_secret_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_meta_access_token(p_connection_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, vault, auth
AS $$
DECLARE
  v_token text;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service role required' USING ERRCODE = '42501';
  END IF;

  SELECT ds.decrypted_secret
    INTO v_token
    FROM public.integration_connections AS ic
    JOIN vault.decrypted_secrets AS ds
      ON ds.id = ic.vault_secret_id
   WHERE ic.id = p_connection_id
     AND ic.provider_key = 'meta_ads'
     AND ic.category = 'advertising'
     AND ic.status = 'connected';

  IF v_token IS NULL THEN
    RAISE EXCEPTION 'Meta credential unavailable' USING ERRCODE = 'P0002';
  END IF;

  RETURN v_token;
END;
$$;

CREATE OR REPLACE FUNCTION public.delete_meta_access_token(p_connection_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, vault, auth
AS $$
DECLARE
  v_secret_id uuid;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service role required' USING ERRCODE = '42501';
  END IF;

  SELECT vault_secret_id
    INTO v_secret_id
    FROM public.integration_connections
   WHERE id = p_connection_id
     AND provider_key = 'meta_ads'
     AND category = 'advertising'
   FOR UPDATE;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  UPDATE public.integration_connections
     SET vault_secret_id = NULL,
         status = 'disconnected',
         account_label = NULL,
         granted_scopes = ARRAY[]::text[],
         token_expires_at = NULL,
         last_synced_at = NULL,
         error_detail = NULL
   WHERE id = p_connection_id;

  IF v_secret_id IS NOT NULL THEN
    DELETE FROM vault.secrets WHERE id = v_secret_id;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.store_meta_access_token(uuid, text, text, text[], timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_meta_access_token(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.delete_meta_access_token(uuid) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.store_meta_access_token(uuid, text, text, text[], timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public.get_meta_access_token(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.delete_meta_access_token(uuid) TO service_role;

COMMENT ON COLUMN public.integration_connections.vault_secret_id IS
  'Supabase Vault secret identifier only; never stores plaintext credentials.';
