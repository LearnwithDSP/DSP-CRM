-- DSP SMART: multi-provider social account and scheduled publishing foundation.
-- This migration is committed to the feature branch only; it is not applied to production.

CREATE SCHEMA IF NOT EXISTS private;
REVOKE ALL ON SCHEMA private FROM PUBLIC, anon, authenticated;

CREATE TABLE IF NOT EXISTS public.social_publishing_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  provider_key text NOT NULL CHECK (provider_key IN (
    'instagram', 'facebook', 'linkedin', 'tiktok', 'youtube', 'x', 'pinterest', 'threads'
  )),
  provider_account_id text NOT NULL,
  account_label text NOT NULL,
  account_type text NOT NULL DEFAULT 'unknown'
    CHECK (account_type IN ('personal', 'page', 'business', 'channel', 'profile', 'unknown')),
  status text NOT NULL DEFAULT 'connected'
    CHECK (status IN ('connected', 'expired', 'revoked', 'error', 'disconnected')),
  granted_scopes text[] NOT NULL DEFAULT ARRAY[]::text[],
  token_expires_at timestamptz,
  last_verified_at timestamptz,
  last_error text,
  provider_metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_by uuid REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT social_publishing_accounts_identity_unique
    UNIQUE (organization_id, provider_key, provider_account_id)
);

CREATE INDEX IF NOT EXISTS idx_social_accounts_org_provider
  ON public.social_publishing_accounts (organization_id, provider_key, status);

CREATE TABLE IF NOT EXISTS private.social_publishing_credentials (
  account_id uuid PRIMARY KEY
    REFERENCES public.social_publishing_accounts(id) ON DELETE CASCADE,
  vault_secret_id uuid NOT NULL UNIQUE,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.social_publish_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  content_post_id uuid NOT NULL REFERENCES public.content_posts(id) ON DELETE CASCADE,
  social_account_id uuid NOT NULL REFERENCES public.social_publishing_accounts(id) ON DELETE CASCADE,
  scheduled_for timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'scheduled'
    CHECK (status IN ('scheduled', 'processing', 'published', 'failed', 'cancelled')),
  attempt_count integer NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  last_attempt_at timestamptz,
  published_at timestamptz,
  provider_post_id text,
  idempotency_key text NOT NULL DEFAULT gen_random_uuid()::text UNIQUE,
  last_error text,
  provider_result jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_by uuid REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT social_publish_jobs_post_account_unique
    UNIQUE (content_post_id, social_account_id)
);

CREATE INDEX IF NOT EXISTS idx_social_publish_jobs_due
  ON public.social_publish_jobs (scheduled_for, status)
  WHERE status IN ('scheduled', 'failed');

CREATE INDEX IF NOT EXISTS idx_social_publish_jobs_org
  ON public.social_publish_jobs (organization_id, created_at DESC);

ALTER TABLE public.social_publishing_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.social_publish_jobs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Tenant read social publishing accounts" ON public.social_publishing_accounts;
CREATE POLICY "Tenant read social publishing accounts"
  ON public.social_publishing_accounts FOR SELECT TO authenticated
  USING (public.can_access_org(organization_id));

DROP POLICY IF EXISTS "Tenant manage social publishing accounts" ON public.social_publishing_accounts;
CREATE POLICY "Tenant manage social publishing accounts"
  ON public.social_publishing_accounts FOR ALL TO authenticated
  USING (public.has_org_permission(organization_id, 'integrations.write'))
  WITH CHECK (public.has_org_permission(organization_id, 'integrations.write'));

DROP POLICY IF EXISTS "Tenant read social publish jobs" ON public.social_publish_jobs;
CREATE POLICY "Tenant read social publish jobs"
  ON public.social_publish_jobs FOR SELECT TO authenticated
  USING (public.can_access_org(organization_id));

DROP POLICY IF EXISTS "Tenant create social publish jobs" ON public.social_publish_jobs;
CREATE POLICY "Tenant create social publish jobs"
  ON public.social_publish_jobs FOR INSERT TO authenticated
  WITH CHECK (public.has_org_permission(organization_id, 'content.write'));

DROP POLICY IF EXISTS "Tenant update social publish jobs" ON public.social_publish_jobs;
CREATE POLICY "Tenant update social publish jobs"
  ON public.social_publish_jobs FOR UPDATE TO authenticated
  USING (public.has_org_permission(organization_id, 'content.write'))
  WITH CHECK (public.has_org_permission(organization_id, 'content.write'));

GRANT SELECT, INSERT, UPDATE, DELETE ON public.social_publishing_accounts TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.social_publish_jobs TO authenticated;
GRANT ALL ON public.social_publishing_accounts TO service_role;
GRANT ALL ON public.social_publish_jobs TO service_role;
GRANT ALL ON private.social_publishing_credentials TO service_role;

CREATE OR REPLACE FUNCTION public.store_social_account_credentials(
  p_account_id uuid,
  p_credentials jsonb
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private, vault, auth
AS $$
DECLARE
  v_secret_id uuid;
  v_payload text;
BEGIN
  IF COALESCE(auth.jwt() ->> 'role', current_setting('request.jwt.claim.role', true)) <> 'service_role' THEN
    RAISE EXCEPTION 'service role required' USING ERRCODE = '42501';
  END IF;
  IF p_account_id IS NULL OR p_credentials IS NULL OR jsonb_typeof(p_credentials) <> 'object' THEN
    RAISE EXCEPTION 'account and credential object are required' USING ERRCODE = '22023';
  END IF;
  v_payload := p_credentials::text;
  SELECT vault_secret_id INTO v_secret_id
    FROM private.social_publishing_credentials
   WHERE account_id = p_account_id
   FOR UPDATE;
  IF NOT EXISTS (SELECT 1 FROM public.social_publishing_accounts WHERE id = p_account_id) THEN
    RAISE EXCEPTION 'social publishing account not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_secret_id IS NULL THEN
    v_secret_id := vault.create_secret(v_payload, 'dsp-social-' || p_account_id::text,
      'DSP SMART social publishing credentials; account=' || p_account_id::text, NULL);
    INSERT INTO private.social_publishing_credentials(account_id, vault_secret_id)
    VALUES (p_account_id, v_secret_id);
  ELSE
    PERFORM vault.update_secret(v_secret_id, v_payload, 'dsp-social-' || p_account_id::text,
      'DSP SMART social publishing credentials; account=' || p_account_id::text, NULL);
    UPDATE private.social_publishing_credentials SET updated_at = now() WHERE account_id = p_account_id;
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_social_account_credentials(p_account_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private, vault, auth
AS $$
DECLARE
  v_payload text;
BEGIN
  IF COALESCE(auth.jwt() ->> 'role', current_setting('request.jwt.claim.role', true)) <> 'service_role' THEN
    RAISE EXCEPTION 'service role required' USING ERRCODE = '42501';
  END IF;
  SELECT ds.decrypted_secret INTO v_payload
    FROM private.social_publishing_credentials c
    JOIN vault.decrypted_secrets ds ON ds.id = c.vault_secret_id
    JOIN public.social_publishing_accounts a ON a.id = c.account_id
   WHERE c.account_id = p_account_id AND a.status = 'connected';
  IF v_payload IS NULL THEN
    RAISE EXCEPTION 'social account credentials unavailable' USING ERRCODE = 'P0002';
  END IF;
  RETURN v_payload::jsonb;
END;
$$;

CREATE OR REPLACE FUNCTION public.delete_social_account_credentials(p_account_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private, vault, auth
AS $$
DECLARE
  v_secret_id uuid;
BEGIN
  IF COALESCE(auth.jwt() ->> 'role', current_setting('request.jwt.claim.role', true)) <> 'service_role' THEN
    RAISE EXCEPTION 'service role required' USING ERRCODE = '42501';
  END IF;
  SELECT vault_secret_id INTO v_secret_id
    FROM private.social_publishing_credentials
   WHERE account_id = p_account_id
   FOR UPDATE;
  DELETE FROM private.social_publishing_credentials WHERE account_id = p_account_id;
  IF v_secret_id IS NOT NULL THEN
    DELETE FROM vault.secrets WHERE id = v_secret_id;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.store_social_account_credentials(uuid, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_social_account_credentials(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.delete_social_account_credentials(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.store_social_account_credentials(uuid, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.get_social_account_credentials(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.delete_social_account_credentials(uuid) TO service_role;

COMMENT ON TABLE public.social_publishing_accounts IS
  'Organisation-scoped social identities. OAuth credentials are stored separately in Supabase Vault.';
COMMENT ON TABLE public.social_publish_jobs IS
  'Per-account publishing queue with idempotency and retry metadata; workers must use provider adapters.';
