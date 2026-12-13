-- =============================================================================
-- DSP SMART — PADDY AI CAMPAIGN ARCHITECT & AI CREATIVE STUDIO
-- Idempotent additive migration. Safe to run multiple times in Supabase SQL Editor.
-- Strictly enforces multi-tenant isolation via organization_id and public.can_access_org().
-- =============================================================================

-- 1. Organization Brand Identity & Persistent Creative Memory
CREATE TABLE IF NOT EXISTS public.organization_brand_profiles (
  organization_id UUID PRIMARY KEY REFERENCES public.organizations(id) ON DELETE CASCADE,
  business_name TEXT NOT NULL DEFAULT '',
  industry TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  website TEXT NOT NULL DEFAULT '',
  products_services JSONB NOT NULL DEFAULT '[]'::jsonb,
  locations_service_areas TEXT[] NOT NULL DEFAULT '{}'::text[],
  usps TEXT[] NOT NULL DEFAULT '{}'::text[],
  competitive_advantages TEXT[] NOT NULL DEFAULT '{}'::text[],
  target_customers TEXT NOT NULL DEFAULT '',
  brand_positioning TEXT NOT NULL DEFAULT '',
  business_objectives TEXT[] NOT NULL DEFAULT '{}'::text[],
  primary_logo_asset_id UUID NULL,
  secondary_logo_asset_id UUID NULL,
  brand_colors JSONB NOT NULL DEFAULT '{"primary":"#16834b","secondary":"#15221b","accent":"#42c67b","background":"#ffffff","text":"#15221b"}'::jsonb,
  brand_typography JSONB NOT NULL DEFAULT '{"headingFont":"Plus Jakarta Sans","bodyFont":"DM Sans","styleNotes":""}'::jsonb,
  brand_guidelines TEXT NOT NULL DEFAULT '',
  tone_of_voice TEXT NOT NULL DEFAULT '',
  visual_preferences TEXT NOT NULL DEFAULT '',
  photography_preferences TEXT NOT NULL DEFAULT '',
  prohibited_styles TEXT[] NOT NULL DEFAULT '{}'::text[],
  verified_facts JSONB NOT NULL DEFAULT '{}'::jsonb,
  creative_memory JSONB NOT NULL DEFAULT '{"preferredHooks":[],"preferredLayouts":[],"approvedNotes":[],"rejectedPatterns":[],"updatedAt":null}'::jsonb,
  approved_by UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  approved_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.organization_brand_profiles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Tenant read organization_brand_profiles" ON public.organization_brand_profiles;
CREATE POLICY "Tenant read organization_brand_profiles" ON public.organization_brand_profiles
  FOR SELECT TO authenticated
  USING (public.can_access_org(organization_id));

DROP POLICY IF EXISTS "Tenant write organization_brand_profiles" ON public.organization_brand_profiles;
CREATE POLICY "Tenant write organization_brand_profiles" ON public.organization_brand_profiles
  FOR ALL TO authenticated
  USING (
    public.has_org_permission(organization_id, 'ads.write')
    OR public.has_org_permission(organization_id, 'org.manage')
  )
  WITH CHECK (
    public.has_org_permission(organization_id, 'ads.write')
    OR public.has_org_permission(organization_id, 'org.manage')
  );

-- 2. Creative & Brand Asset Library (Strictly tenant-isolated)
CREATE TABLE IF NOT EXISTS public.brand_creative_assets (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  campaign_blueprint_id UUID NULL,
  creative_id UUID NULL,
  asset_role TEXT NOT NULL CHECK (asset_role IN (
    'product_photo',
    'service_photo',
    'staff_photo',
    'testimonial_photo',
    'spokesperson_photo',
    'logo_primary',
    'logo_secondary',
    'marketing_example',
    'reference_design',
    'packaging',
    'location_photo',
    'video',
    'ai_generated',
    'composited_final',
    'supporting_media'
  )),
  category TEXT NOT NULL DEFAULT 'general',
  tags TEXT[] NOT NULL DEFAULT '{}'::text[],
  title TEXT NOT NULL,
  file_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  file_size_bytes BIGINT NOT NULL DEFAULT 0,
  width INT NULL,
  height INT NULL,
  aspect_ratio TEXT NULL,
  storage_bucket TEXT NOT NULL DEFAULT 'paddy-brand-assets',
  storage_path TEXT NOT NULL,
  binary_data_base64 TEXT NULL,
  generation_prompt TEXT NULL,
  creative_spec JSONB NULL,
  reference_asset_ids UUID[] NOT NULL DEFAULT '{}'::uuid[],
  generation_provider TEXT NULL,
  generation_model TEXT NULL,
  parent_asset_id UUID NULL REFERENCES public.brand_creative_assets(id) ON DELETE SET NULL,
  version_number INT NOT NULL DEFAULT 1,
  approval_status TEXT NOT NULL DEFAULT 'draft' CHECK (approval_status IN (
    'draft',
    'generation_pending',
    'generated',
    'ready_for_review',
    'revision_requested',
    'approved',
    'rejected',
    'selected_for_campaign',
    'published'
  )),
  review_notes TEXT NULL,
  approved_by UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  approved_at TIMESTAMPTZ NULL,
  created_by UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_brand_assets_org ON public.brand_creative_assets(organization_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_brand_assets_blueprint ON public.brand_creative_assets(campaign_blueprint_id, created_at DESC);

ALTER TABLE public.brand_creative_assets ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Tenant read brand_creative_assets" ON public.brand_creative_assets;
CREATE POLICY "Tenant read brand_creative_assets" ON public.brand_creative_assets
  FOR SELECT TO authenticated
  USING (public.can_access_org(organization_id));

DROP POLICY IF EXISTS "Tenant write brand_creative_assets" ON public.brand_creative_assets;
CREATE POLICY "Tenant write brand_creative_assets" ON public.brand_creative_assets
  FOR ALL TO authenticated
  USING (
    public.has_org_permission(organization_id, 'ads.write')
    OR public.has_org_permission(organization_id, 'content.write')
    OR public.has_org_permission(organization_id, 'approvals.review')
    OR public.has_org_permission(organization_id, 'org.manage')
  )
  WITH CHECK (
    public.has_org_permission(organization_id, 'ads.write')
    OR public.has_org_permission(organization_id, 'content.write')
    OR public.has_org_permission(organization_id, 'approvals.review')
    OR public.has_org_permission(organization_id, 'org.manage')
  );

-- 3. Paddy AI Campaign Blueprints (10-section Strategy, Targeting, Budgets & Launch Gate)
CREATE TABLE IF NOT EXISTS public.paddy_campaign_blueprints (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  linked_ad_campaign_id UUID NULL REFERENCES public.ad_campaigns(id) ON DELETE SET NULL,
  ad_account_id TEXT NULL,
  title TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN (
    'draft',
    'ai_planning',
    'ready_for_review',
    'revision_requested',
    'approved',
    'ready_for_launch',
    'publishing',
    'live',
    'failed',
    'paused',
    'rejected'
  )),
  brief_input JSONB NOT NULL DEFAULT '{}'::jsonb,
  follow_up_questions JSONB NOT NULL DEFAULT '[]'::jsonb,
  follow_up_answers JSONB NOT NULL DEFAULT '{}'::jsonb,
  verified_facts_used JSONB NOT NULL DEFAULT '[]'::jsonb,
  assumptions_notes JSONB NOT NULL DEFAULT '[]'::jsonb,
  ai_blueprint JSONB NOT NULL DEFAULT '{}'::jsonb,
  human_overrides JSONB NOT NULL DEFAULT '{}'::jsonb,
  section_reviews JSONB NOT NULL DEFAULT '{}'::jsonb,
  approval_hash TEXT NULL,
  created_by UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  reviewed_by UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  modified_by UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  approved_by UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  approved_at TIMESTAMPTZ NULL,
  launch_authorized_by UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  launch_authorized_at TIMESTAMPTZ NULL,
  idempotency_key TEXT NULL,
  meta_ids JSONB NOT NULL DEFAULT '{}'::jsonb,
  launch_result JSONB NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_paddy_blueprints_org ON public.paddy_campaign_blueprints(organization_id, updated_at DESC);

ALTER TABLE public.paddy_campaign_blueprints ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Tenant read paddy_campaign_blueprints" ON public.paddy_campaign_blueprints;
CREATE POLICY "Tenant read paddy_campaign_blueprints" ON public.paddy_campaign_blueprints
  FOR SELECT TO authenticated
  USING (public.can_access_org(organization_id));

DROP POLICY IF EXISTS "Tenant write paddy_campaign_blueprints" ON public.paddy_campaign_blueprints;
CREATE POLICY "Tenant write paddy_campaign_blueprints" ON public.paddy_campaign_blueprints
  FOR ALL TO authenticated
  USING (
    public.has_org_permission(organization_id, 'ads.write')
    OR public.has_org_permission(organization_id, 'approvals.review')
  )
  WITH CHECK (
    public.has_org_permission(organization_id, 'ads.write')
    OR public.has_org_permission(organization_id, 'approvals.review')
  );

-- 4. Paddy Campaign Creatives (Per-concept, per-aspect-ratio placement creatives + 16-point spec)
CREATE TABLE IF NOT EXISTS public.paddy_campaign_creatives (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  campaign_blueprint_id UUID NOT NULL REFERENCES public.paddy_campaign_blueprints(id) ON DELETE CASCADE,
  concept_key TEXT NOT NULL,
  concept_name TEXT NOT NULL,
  creative_format TEXT NOT NULL DEFAULT 'single_image',
  intended_audience TEXT NOT NULL DEFAULT '',
  placement_recommendation TEXT NOT NULL DEFAULT '',
  aspect_ratio TEXT NOT NULL DEFAULT '1:1',
  dimensions TEXT NOT NULL DEFAULT '1080x1080',
  creative_spec JSONB NOT NULL DEFAULT '{}'::jsonb,
  generation_prompt TEXT NOT NULL DEFAULT '',
  reference_asset_ids UUID[] NOT NULL DEFAULT '{}'::uuid[],
  reference_assets_used UUID[] NOT NULL DEFAULT '{}'::uuid[],
  headline TEXT NOT NULL DEFAULT '',
  primary_text TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  cta_type TEXT NOT NULL DEFAULT 'LEARN_MORE',
  cta_label TEXT NOT NULL DEFAULT 'Learn More',
  destination_url TEXT NOT NULL DEFAULT '',
  overlay_config JSONB NOT NULL DEFAULT '{}'::jsonb,
  base_asset_id UUID NULL REFERENCES public.brand_creative_assets(id) ON DELETE SET NULL,
  final_asset_id UUID NULL REFERENCES public.brand_creative_assets(id) ON DELETE SET NULL,
  version_number INT NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'generation_pending' CHECK (status IN (
    'generation_pending',
    'generated',
    'ready_for_review',
    'revision_requested',
    'approved',
    'rejected',
    'selected_for_campaign',
    'published'
  )),
  selected_for_campaign BOOLEAN NOT NULL DEFAULT FALSE,
  review_comment TEXT NULL,
  approved_by UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  approved_at TIMESTAMPTZ NULL,
  meta_image_hash TEXT NULL,
  meta_creative_id TEXT NULL,
  meta_ad_id TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_paddy_creatives_blueprint ON public.paddy_campaign_creatives(campaign_blueprint_id, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_paddy_creatives_org ON public.paddy_campaign_creatives(organization_id, created_at DESC);

ALTER TABLE public.paddy_campaign_creatives ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Tenant read paddy_campaign_creatives" ON public.paddy_campaign_creatives;
CREATE POLICY "Tenant read paddy_campaign_creatives" ON public.paddy_campaign_creatives
  FOR SELECT TO authenticated
  USING (public.can_access_org(organization_id));

DROP POLICY IF EXISTS "Tenant write paddy_campaign_creatives" ON public.paddy_campaign_creatives;
CREATE POLICY "Tenant write paddy_campaign_creatives" ON public.paddy_campaign_creatives
  FOR ALL TO authenticated
  USING (
    public.has_org_permission(organization_id, 'ads.write')
    OR public.has_org_permission(organization_id, 'approvals.review')
  )
  WITH CHECK (
    public.has_org_permission(organization_id, 'ads.write')
    OR public.has_org_permission(organization_id, 'approvals.review')
  );

-- 5. Immutable Approval & Launch Event Trail
CREATE TABLE IF NOT EXISTS public.paddy_approval_events (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  campaign_blueprint_id UUID NULL REFERENCES public.paddy_campaign_blueprints(id) ON DELETE CASCADE,
  creative_id UUID NULL REFERENCES public.paddy_campaign_creatives(id) ON DELETE CASCADE,
  actor_user_id UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  actor_name TEXT NOT NULL,
  event_type TEXT NOT NULL,
  details TEXT NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_paddy_approval_events_bp ON public.paddy_approval_events(campaign_blueprint_id, created_at DESC);

ALTER TABLE public.paddy_approval_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Tenant read paddy_approval_events" ON public.paddy_approval_events;
CREATE POLICY "Tenant read paddy_approval_events" ON public.paddy_approval_events
  FOR SELECT TO authenticated
  USING (public.can_access_org(organization_id));

DROP POLICY IF EXISTS "Tenant insert paddy_approval_events" ON public.paddy_approval_events;
CREATE POLICY "Tenant insert paddy_approval_events" ON public.paddy_approval_events
  FOR INSERT TO authenticated
  WITH CHECK (public.can_access_org(organization_id));

-- 6. Updated-at triggers
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'set_updated_at') THEN
    DROP TRIGGER IF EXISTS trg_org_brand_profiles_updated_at ON public.organization_brand_profiles;
    CREATE TRIGGER trg_org_brand_profiles_updated_at
      BEFORE UPDATE ON public.organization_brand_profiles
      FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

    DROP TRIGGER IF EXISTS trg_brand_creative_assets_updated_at ON public.brand_creative_assets;
    CREATE TRIGGER trg_brand_creative_assets_updated_at
      BEFORE UPDATE ON public.brand_creative_assets
      FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

    DROP TRIGGER IF EXISTS trg_paddy_blueprints_updated_at ON public.paddy_campaign_blueprints;
    CREATE TRIGGER trg_paddy_blueprints_updated_at
      BEFORE UPDATE ON public.paddy_campaign_blueprints
      FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

    DROP TRIGGER IF EXISTS trg_paddy_creatives_updated_at ON public.paddy_campaign_creatives;
    CREATE TRIGGER trg_paddy_creatives_updated_at
      BEFORE UPDATE ON public.paddy_campaign_creatives
      FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
  END IF;
END $$;

-- 7. Private Supabase Storage Bucket + Per-Tenant Folder Policies
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'storage' AND table_name = 'buckets') THEN
    INSERT INTO storage.buckets (id, name, public)
    VALUES ('paddy-brand-assets', 'paddy-brand-assets', FALSE)
    ON CONFLICT (id) DO NOTHING;
  END IF;
END $$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'storage' AND table_name = 'objects') THEN
    DROP POLICY IF EXISTS "Paddy tenant read brand assets" ON storage.objects;
    CREATE POLICY "Paddy tenant read brand assets" ON storage.objects
      FOR SELECT TO authenticated
      USING (
        bucket_id = 'paddy-brand-assets'
        AND (storage.foldername(name))[1] ~* '^[0-9a-f-]{36}$'
        AND public.can_access_org(((storage.foldername(name))[1])::uuid)
      );

    DROP POLICY IF EXISTS "Paddy tenant write brand assets" ON storage.objects;
    CREATE POLICY "Paddy tenant write brand assets" ON storage.objects
      FOR INSERT TO authenticated
      WITH CHECK (
        bucket_id = 'paddy-brand-assets'
        AND (storage.foldername(name))[1] ~* '^[0-9a-f-]{36}$'
        AND (
          public.has_org_permission(((storage.foldername(name))[1])::uuid, 'ads.write')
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
          OR public.has_org_permission(((storage.foldername(name))[1])::uuid, 'org.manage')
        )
      );
  END IF;
END $$;
