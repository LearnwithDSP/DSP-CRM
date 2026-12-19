-- Allow the already-implemented Gmail and TikTok OAuth callbacks to store
-- provider credentials in Supabase Vault without weakening service-role access.
--
-- The original Vault function allowed only Meta, WhatsApp and Resend even though
-- the OAuth foundation migration expanded provider_secret_references. This
-- replacement keeps the same Vault-backed storage model and explicitly permits
-- only the six supported provider keys.

CREATE OR REPLACE FUNCTION public.store_provider_secret(
  p_organization_id uuid,
  p_provider_key text,
  p_secret text,
  p_name text DEFAULT NULL
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, vault, pg_temp
AS $$
DECLARE
  v_secret_id uuid;
  v_existing uuid;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service role required' USING ERRCODE = '42501';
  END IF;

  IF p_organization_id IS NULL
     OR p_provider_key IS NULL
     OR p_provider_key NOT IN (
       'meta_social',
       'whatsapp_business',
       'resend',
       'google_gmail',
       'tiktok_social',
       'tiktok_ads'
     )
     OR p_secret IS NULL
     OR length(trim(p_secret)) < 8 THEN
    RAISE EXCEPTION 'invalid provider secret' USING ERRCODE = '22023';
  END IF;

  SELECT vault_secret_id
    INTO v_existing
    FROM public.provider_secret_references
   WHERE organization_id = p_organization_id
     AND provider_key = p_provider_key
   FOR UPDATE;

  IF v_existing IS NOT NULL THEN
    PERFORM vault.update_secret(
      v_existing,
      p_secret,
      coalesce(p_name, p_provider_key),
      'DSP CRM provider credential'
    );
    v_secret_id := v_existing;

    UPDATE public.provider_secret_references
       SET updated_at = now()
     WHERE organization_id = p_organization_id
       AND provider_key = p_provider_key;
  ELSE
    v_secret_id := vault.create_secret(
      p_secret,
      coalesce(p_name, p_provider_key),
      'DSP CRM provider credential'
    );

    INSERT INTO public.provider_secret_references (
      organization_id,
      provider_key,
      vault_secret_id
    ) VALUES (
      p_organization_id,
      p_provider_key,
      v_secret_id
    );
  END IF;

  RETURN v_secret_id;
END;
$$;

REVOKE ALL ON FUNCTION public.store_provider_secret(uuid, text, text, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.store_provider_secret(uuid, text, text, text)
  TO service_role;
