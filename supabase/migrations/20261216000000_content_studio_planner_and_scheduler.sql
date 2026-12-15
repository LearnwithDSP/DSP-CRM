-- =============================================================================
-- DSP SMART — CONTENT STUDIO PLANNER, OPTIONAL CREATIVE ATTACHMENTS & SCHEDULER
-- Idempotent additive migration. Safe to rerun in Supabase SQL Editor.
-- Strictly tenant-isolated via organization_id, can_access_org(), and has_org_permission().
-- =============================================================================

-- 1. Content Plans (Brand-grounded brainstorming + multi-day plan history)
CREATE TABLE IF NOT EXISTS public.content_plans (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  campaign_theme TEXT NOT NULL DEFAULT '',
  objective TEXT NOT NULL DEFAULT '',
  target_audience TEXT NOT NULL DEFAULT '',
  tone TEXT NOT NULL DEFAULT '',
  style TEXT NOT NULL DEFAULT '',
  products_services TEXT NOT NULL DEFAULT '',
  promotions_offers TEXT NOT NULL DEFAULT '',
  topics_to_avoid TEXT NOT NULL DEFAULT '',
  platforms TEXT[] NOT NULL DEFAULT ARRAY['instagram']::text[],
  formats TEXT[] NOT NULL DEFAULT ARRAY['static']::text[],
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  days_of_week TEXT[] NOT NULL DEFAULT ARRAY['Mon','Wed','Fri']::text[],
  timezone TEXT NOT NULL DEFAULT 'UTC',
  clarifying_answers JSONB NOT NULL DEFAULT '{}'::jsonb,
  brainstorm_notes JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'archived')),
  created_by UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_content_plans_org ON public.content_plans(organization_id, created_at DESC);

ALTER TABLE public.content_plans ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Tenant read content_plans" ON public.content_plans;
CREATE POLICY "Tenant read content_plans" ON public.content_plans
  FOR SELECT TO authenticated
  USING (public.can_access_org(organization_id));

DROP POLICY IF EXISTS "Tenant write content_plans" ON public.content_plans;
CREATE POLICY "Tenant write content_plans" ON public.content_plans
  FOR ALL TO authenticated
  USING (
    public.has_org_permission(organization_id, 'content.write')
    OR public.has_org_permission(organization_id, 'approvals.review')
    OR public.has_org_permission(organization_id, 'org.manage')
  )
  WITH CHECK (
    public.has_org_permission(organization_id, 'content.write')
    OR public.has_org_permission(organization_id, 'approvals.review')
    OR public.has_org_permission(organization_id, 'org.manage')
  );

-- 2. Extend public.content_posts additively
ALTER TABLE public.content_posts
  ADD COLUMN IF NOT EXISTS content_plan_id UUID REFERENCES public.content_plans(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS topic TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS objective TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS creative_direction TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS cta_text TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS target_date DATE NULL,
  ADD COLUMN IF NOT EXISTS suggested_time TEXT NULL,
  ADD COLUMN IF NOT EXISTS timezone TEXT NOT NULL DEFAULT 'UTC',
  ADD COLUMN IF NOT EXISTS creative_source TEXT NOT NULL DEFAULT 'none' CHECK (creative_source IN ('none', 'uploaded', 'library', 'ai_generated')),
  ADD COLUMN IF NOT EXISTS media_asset_id UUID REFERENCES public.brand_creative_assets(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS media_mime_type TEXT NULL,
  ADD COLUMN IF NOT EXISTS media_kind TEXT NULL CHECK (media_kind IS NULL OR media_kind IN ('image', 'video')),
  ADD COLUMN IF NOT EXISTS media_file_name TEXT NULL,
  ADD COLUMN IF NOT EXISTS target_account_id TEXT NULL,
  ADD COLUMN IF NOT EXISTS target_account_label TEXT NULL,
  ADD COLUMN IF NOT EXISTS approved_by UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS approved_at TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS published_at TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS publish_attempts INT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS last_publish_error TEXT NULL,
  ADD COLUMN IF NOT EXISTS publish_status_detail TEXT NULL,
  ADD COLUMN IF NOT EXISTS idempotency_key TEXT NULL,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

-- Replace status CHECK constraint on public.content_posts safely to allow publishing & cancelled
DO $$
DECLARE
  c RECORD;
BEGIN
  FOR c IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.content_posts'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) ILIKE '%awaiting_approval%'
  LOOP
    EXECUTE format('ALTER TABLE public.content_posts DROP CONSTRAINT IF EXISTS %I', c.conname);
  END LOOP;

  ALTER TABLE public.content_posts
    ADD CONSTRAINT content_posts_status_check
    CHECK (status IN (
      'draft',
      'awaiting_approval',
      'approved',
      'scheduled',
      'publishing',
      'published',
      'manual_required',
      'failed',
      'cancelled'
    ));
END $$;

CREATE INDEX IF NOT EXISTS idx_content_posts_org_schedule
  ON public.content_posts(organization_id, status, scheduled_for);
CREATE INDEX IF NOT EXISTS idx_content_posts_due_queue
  ON public.content_posts(status, scheduled_for)
  WHERE status = 'scheduled';
CREATE INDEX IF NOT EXISTS idx_content_posts_plan
  ON public.content_posts(content_plan_id)
  WHERE content_plan_id IS NOT NULL;

ALTER TABLE public.content_posts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Tenant read content_posts" ON public.content_posts;
CREATE POLICY "Tenant read content_posts" ON public.content_posts
  FOR SELECT TO authenticated
  USING (public.can_access_org(organization_id));

DROP POLICY IF EXISTS "Tenant write content_posts" ON public.content_posts;
CREATE POLICY "Tenant write content_posts" ON public.content_posts
  FOR ALL TO authenticated
  USING (
    public.has_org_permission(organization_id, 'content.write')
    OR public.has_org_permission(organization_id, 'approvals.review')
    OR public.has_org_permission(organization_id, 'org.manage')
  )
  WITH CHECK (
    public.has_org_permission(organization_id, 'content.write')
    OR public.has_org_permission(organization_id, 'approvals.review')
    OR public.has_org_permission(organization_id, 'org.manage')
  );

-- 3. Content Publish Logs (Idempotency & Honest Publishing Audit Trail)
CREATE TABLE IF NOT EXISTS public.content_publish_logs (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  content_post_id UUID NOT NULL REFERENCES public.content_posts(id) ON DELETE CASCADE,
  idempotency_key TEXT NOT NULL,
  platform TEXT NOT NULL,
  target_account_id TEXT NULL,
  outcome TEXT NOT NULL CHECK (outcome IN ('published', 'manual_required', 'failed')),
  external_post_id TEXT NULL,
  detail TEXT NOT NULL DEFAULT '',
  triggered_by UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (content_post_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_content_publish_logs_post
  ON public.content_publish_logs(content_post_id, created_at DESC);

ALTER TABLE public.content_publish_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Tenant read content_publish_logs" ON public.content_publish_logs;
CREATE POLICY "Tenant read content_publish_logs" ON public.content_publish_logs
  FOR SELECT TO authenticated
  USING (public.can_access_org(organization_id));

DROP POLICY IF EXISTS "Tenant write content_publish_logs" ON public.content_publish_logs;
CREATE POLICY "Tenant write content_publish_logs" ON public.content_publish_logs
  FOR ALL TO authenticated
  USING (
    public.has_org_permission(organization_id, 'content.write')
    OR public.has_org_permission(organization_id, 'approvals.review')
    OR public.has_org_permission(organization_id, 'org.manage')
  )
  WITH CHECK (
    public.has_org_permission(organization_id, 'content.write')
    OR public.has_org_permission(organization_id, 'approvals.review')
    OR public.has_org_permission(organization_id, 'org.manage')
  );

-- 4. Updated-at triggers
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'set_updated_at') THEN
    DROP TRIGGER IF EXISTS trg_content_plans_updated_at ON public.content_plans;
    CREATE TRIGGER trg_content_plans_updated_at
      BEFORE UPDATE ON public.content_plans
      FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

    DROP TRIGGER IF EXISTS trg_content_posts_updated_at ON public.content_posts;
    CREATE TRIGGER trg_content_posts_updated_at
      BEFORE UPDATE ON public.content_posts
      FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
  END IF;
END $$;

-- 5. Allow content.write roles inside private paddy-brand-assets storage bucket
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'storage' AND table_name = 'objects') THEN
    DROP POLICY IF EXISTS "Paddy tenant write brand assets" ON storage.objects;
    CREATE POLICY "Paddy tenant write brand assets" ON storage.objects
      FOR INSERT TO authenticated
      WITH CHECK (
        bucket_id = 'paddy-brand-assets'
        AND (storage.foldername(name))[1] ~* '^[0-9a-f-]{36}$'
        AND (
          public.has_org_permission(((storage.foldername(name))[1])::uuid, 'ads.write')
          OR public.has_org_permission(((storage.foldername(name))[1])::uuid, 'content.write')
          OR public.has_org_permission(((storage.foldername(name))[1])::uuid, 'org.manage')
        )
      );

    DROP POLICY IF EXISTS "Paddy tenant delete brand assets" ON storage.objects;
    CREATE POLICY "Paddy tenant delete brand assets" ON storage.objects
      FOR DELETE TO authenticated
      USING (
        bucket_id = 'paddy-brand-assets'
        AND (storage.foldername(name))[1] ~* '^[0-9a-f-]{36}$'
        AND (
          public.has_org_permission(((storage.foldername(name))[1])::uuid, 'ads.write')
          OR public.has_org_permission(((storage.foldername(name))[1])::uuid, 'content.write')
          OR public.has_org_permission(((storage.foldername(name))[1])::uuid, 'org.manage')
        )
      );
  END IF;
END $$;
