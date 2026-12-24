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
