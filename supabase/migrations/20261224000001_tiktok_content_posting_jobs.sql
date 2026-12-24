-- TikTok Content Posting API job records.
-- OAuth credentials remain in Supabase Vault; this table stores non-secret publish IDs and status only.

ALTER TABLE public.content_posts
  ADD COLUMN IF NOT EXISTS provider_publish_id text,
  ADD COLUMN IF NOT EXISTS provider_publish_mode text;

CREATE TABLE IF NOT EXISTS public.tiktok_publish_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  content_post_id uuid REFERENCES public.content_posts(id) ON DELETE SET NULL,
  created_by uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  publish_id text NOT NULL,
  publish_mode text NOT NULL CHECK (publish_mode IN ('direct', 'draft')),
  status text NOT NULL CHECK (status IN (
    'processing_upload',
    'processing_download',
    'send_to_user_inbox',
    'publish_complete',
    'failed'
  )),
  creator_open_id text,
  creator_username text,
  privacy_level text,
  external_post_id text,
  status_detail text,
  fail_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  UNIQUE (organization_id, publish_id)
);

CREATE INDEX IF NOT EXISTS idx_tiktok_publish_jobs_org_created
  ON public.tiktok_publish_jobs (organization_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_tiktok_publish_jobs_post
  ON public.tiktok_publish_jobs (organization_id, content_post_id);

ALTER TABLE public.tiktok_publish_jobs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.tiktok_publish_jobs FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.tiktok_publish_jobs TO service_role;

COMMENT ON TABLE public.tiktok_publish_jobs IS
  'Tenant-scoped TikTok publish/upload status. Provider tokens are never stored in this table.';

-- App-wide reservation ledger for TikTok's unaudited Direct Post five-user/24-hour cap.
-- The table is not tenant-scoped because TikTok applies this limit to the developer app,
-- across every workspace that uses the same TikTok client key.
CREATE TABLE IF NOT EXISTS public.tiktok_app_posting_creators (
  creator_open_id text PRIMARY KEY,
  last_reserved_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.tiktok_app_posting_creators ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.tiktok_app_posting_creators FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.tiktok_app_posting_creators TO service_role;

CREATE OR REPLACE FUNCTION public.reserve_tiktok_content_posting_creator(p_creator_open_id text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_creator text := trim(coalesce(p_creator_open_id, ''));
  v_active_count integer;
BEGIN
  IF v_creator = '' OR length(v_creator) > 200 THEN
    RAISE EXCEPTION 'A valid TikTok creator ID is required.';
  END IF;

  -- Serialize app-wide reservations so concurrent workspace requests cannot
  -- pass the cap check at the same time.
  PERFORM pg_advisory_xact_lock(hashtext('dsp-smart-tiktok-unaudited-creator-cap'));

  DELETE FROM public.tiktok_app_posting_creators
  WHERE last_reserved_at < now() - interval '24 hours';

  IF EXISTS (
    SELECT 1 FROM public.tiktok_app_posting_creators
    WHERE creator_open_id = v_creator
      AND last_reserved_at >= now() - interval '24 hours'
  ) THEN
    UPDATE public.tiktok_app_posting_creators
      SET last_reserved_at = now()
      WHERE creator_open_id = v_creator;
    RETURN true;
  END IF;

  SELECT count(*)::integer INTO v_active_count
  FROM public.tiktok_app_posting_creators
  WHERE last_reserved_at >= now() - interval '24 hours';

  IF v_active_count >= 5 THEN
    RETURN false;
  END IF;

  INSERT INTO public.tiktok_app_posting_creators (creator_open_id, last_reserved_at)
  VALUES (v_creator, now())
  ON CONFLICT (creator_open_id) DO UPDATE SET last_reserved_at = EXCLUDED.last_reserved_at;

  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.reserve_tiktok_content_posting_creator(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_tiktok_content_posting_creator(text) TO service_role;
