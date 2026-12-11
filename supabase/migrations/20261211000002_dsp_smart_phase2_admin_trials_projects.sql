-- =============================================================================
-- DSP SMART — PHASE 2: SUPER ADMIN CONTROL CENTRE, DSP PROJECTS & TRIAL SYSTEM
-- Migration 007: Additive Plan/Subscription Extensions, Platform Settings,
--                DSP Projects, Usage Tracking & Audited Workspace Access Logs
-- Dependencies: 20261211000000_dsp_smart_phase1_foundation.sql
-- Safety: Non-destructive, idempotent, preserves all existing tables & data.
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- -----------------------------------------------------------------------------
-- 1. EXTEND CANONICAL SUBSCRIPTION PLANS & ORGANIZATION SUBSCRIPTIONS
--    (No duplicate subscription or billing tables created)
-- -----------------------------------------------------------------------------
ALTER TABLE public.subscription_plans
  ADD COLUMN IF NOT EXISTS is_trial_default_eligible BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS grace_period_days INT NOT NULL DEFAULT 3 CHECK (grace_period_days >= 0),
  ADD COLUMN IF NOT EXISTS expiration_behavior TEXT NOT NULL DEFAULT 'read_only',
  ADD COLUMN IF NOT EXISTS max_ai_requests INT NOT NULL DEFAULT 150 CHECK (max_ai_requests >= 0),
  ADD COLUMN IF NOT EXISTS max_seats INT NOT NULL DEFAULT 2 CHECK (max_seats >= 1),
  ADD COLUMN IF NOT EXISTS max_workflows INT NOT NULL DEFAULT 3 CHECK (max_workflows >= 0),
  ADD COLUMN IF NOT EXISTS max_crm_contacts INT NOT NULL DEFAULT 500 CHECK (max_crm_contacts >= 0),
  ADD COLUMN IF NOT EXISTS max_ad_accounts INT NOT NULL DEFAULT 2 CHECK (max_ad_accounts >= 0),
  ADD COLUMN IF NOT EXISTS max_campaigns INT NOT NULL DEFAULT 5 CHECK (max_campaigns >= 0),
  ADD COLUMN IF NOT EXISTS max_storage_mb INT NOT NULL DEFAULT 500 CHECK (max_storage_mb >= 0),
  ADD COLUMN IF NOT EXISTS feature_comparison JSONB NOT NULL DEFAULT '{}'::jsonb;

DO $$
BEGIN
  ALTER TABLE public.subscription_plans
    ADD CONSTRAINT chk_subscription_plans_expiration_behavior
    CHECK (expiration_behavior IN ('read_only', 'grace_period', 'suspended'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

ALTER TABLE public.organization_subscriptions
  ADD COLUMN IF NOT EXISTS trial_grace_ends_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS expiration_behavior TEXT NOT NULL DEFAULT 'read_only',
  ADD COLUMN IF NOT EXISTS trial_eligibility_verified BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS lifecycle_state TEXT NOT NULL DEFAULT 'active',
  ADD COLUMN IF NOT EXISTS usage_warnings_sent JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS read_only_locked_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS converted_at TIMESTAMPTZ;

DO $$
BEGIN
  ALTER TABLE public.organization_subscriptions
    ADD CONSTRAINT chk_org_sub_expiration_behavior
    CHECK (expiration_behavior IN ('read_only', 'grace_period', 'suspended'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE public.organization_subscriptions
    ADD CONSTRAINT chk_org_sub_lifecycle_state
    CHECK (lifecycle_state IN (
      'active_trial',
      'trial_ending_soon',
      'trial_expired',
      'grace_period',
      'read_only',
      'active',
      'past_due',
      'cancelled'
    ));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- Expand subscription_events allowed types non-destructively for Phase 2 lifecycle
ALTER TABLE public.subscription_events
  DROP CONSTRAINT IF EXISTS subscription_events_event_type_check;

ALTER TABLE public.subscription_events
  ADD CONSTRAINT subscription_events_event_type_check
  CHECK (
    event_type IN (
      'trial_started',
      'trial_extended',
      'trial_converted',
      'trial_expired',
      'grace_period_started',
      'read_only_locked',
      'subscription_created',
      'subscription_activated',
      'plan_upgraded',
      'plan_downgraded',
      'renewed',
      'payment_succeeded',
      'payment_failed',
      'past_due',
      'cancel_scheduled',
      'cancelled',
      'reactivated'
    )
  );

-- -----------------------------------------------------------------------------
-- 2. PLATFORM-WIDE CONFIGURABLE SETTINGS & TRIAL POLICY
--    Super Admin controls default duration (initial default: 14 days), limits,
--    eligible trial plan, grace period, expiration behavior, and anti-abuse.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.platform_settings (
  id TEXT PRIMARY KEY DEFAULT 'global',
  default_trial_days INT NOT NULL DEFAULT 14 CHECK (default_trial_days >= 0),
  default_trial_plan_key TEXT NOT NULL DEFAULT 'growth',
  trial_ending_soon_threshold_days INT NOT NULL DEFAULT 3 CHECK (trial_ending_soon_threshold_days >= 1),
  default_grace_period_days INT NOT NULL DEFAULT 3 CHECK (default_grace_period_days >= 0),
  default_expiration_behavior TEXT NOT NULL DEFAULT 'read_only' CHECK (
    default_expiration_behavior IN ('read_only', 'grace_period', 'suspended')
  ),
  warning_thresholds INT[] NOT NULL DEFAULT ARRAY[50, 80, 100]::INT[],
  trial_default_limits JSONB NOT NULL DEFAULT jsonb_build_object(
    'ai_requests', 150,
    'ai_tokens', 250000,
    'seats', 2,
    'workflows', 3,
    'crm_contacts', 500,
    'ad_accounts', 2,
    'campaigns', 5,
    'storage_mb', 500
  ),
  trial_default_modules TEXT[] NOT NULL DEFAULT ARRAY[
    'crm', 'marketing', 'content', 'ads', 'inbox', 'ai', 'automation', 'integrations', 'reports'
  ]::TEXT[],
  trial_abuse_controls JSONB NOT NULL DEFAULT jsonb_build_object(
    'one_trial_per_org', TRUE,
    'block_duplicate_email_domains', TRUE,
    'require_verified_email', TRUE,
    'max_trials_per_domain', 2
  ),
  live_ad_spend_notice TEXT NOT NULL DEFAULT 'Live ad delivery requires external ad account authorization and separately funded media spend.',
  updated_by UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO public.platform_settings (id)
VALUES ('global')
ON CONFLICT (id) DO NOTHING;

-- -----------------------------------------------------------------------------
-- 3. USAGE COUNTERS & QUOTA TELEMETRY PER ORGANIZATION
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.organization_usage_counters (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  period_start TIMESTAMPTZ NOT NULL DEFAULT date_trunc('month', NOW()),
  period_end TIMESTAMPTZ NOT NULL DEFAULT (date_trunc('month', NOW()) + INTERVAL '1 month'),
  ai_requests_used INT NOT NULL DEFAULT 0 CHECK (ai_requests_used >= 0),
  ai_tokens_used BIGINT NOT NULL DEFAULT 0 CHECK (ai_tokens_used >= 0),
  active_seats INT NOT NULL DEFAULT 1 CHECK (active_seats >= 0),
  connected_ad_accounts INT NOT NULL DEFAULT 0 CHECK (connected_ad_accounts >= 0),
  active_campaigns INT NOT NULL DEFAULT 0 CHECK (active_campaigns >= 0),
  active_workflows INT NOT NULL DEFAULT 0 CHECK (active_workflows >= 0),
  crm_contacts_count INT NOT NULL DEFAULT 0 CHECK (crm_contacts_count >= 0),
  storage_used_mb NUMERIC(10, 2) NOT NULL DEFAULT 0 CHECK (storage_used_mb >= 0),
  last_warning_tier INT NOT NULL DEFAULT 0 CHECK (last_warning_tier IN (0, 50, 80, 100)),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (organization_id, period_start)
);

CREATE INDEX IF NOT EXISTS idx_usage_counters_org
  ON public.organization_usage_counters(organization_id, period_start DESC);

-- -----------------------------------------------------------------------------
-- 4. DSP PROJECTS (INTERNAL DSP ACADEMY & CLIENT-MANAGED PROJECTS)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.dsp_projects (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  organization_id UUID REFERENCES public.organizations(id) ON DELETE SET NULL,
  project_code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  project_type TEXT NOT NULL DEFAULT 'client_managed' CHECK (
    project_type IN ('internal_academy', 'client_managed', 'hybrid_retainer', 'programmatic_launch')
  ),
  status TEXT NOT NULL DEFAULT 'active' CHECK (
    status IN ('planning', 'active', 'in_review', 'paused', 'completed', 'archived')
  ),
  project_manager_id UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  services_delivered TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  linked_campaign_ids UUID[] NOT NULL DEFAULT ARRAY[]::UUID[],
  currency TEXT NOT NULL DEFAULT 'NGN',
  budget_minor BIGINT NOT NULL DEFAULT 0 CHECK (budget_minor >= 0),
  expenditure_minor BIGINT NOT NULL DEFAULT 0 CHECK (expenditure_minor >= 0),
  start_date DATE NOT NULL DEFAULT CURRENT_DATE,
  target_end_date DATE,
  performance_summary JSONB NOT NULL DEFAULT '{}'::jsonb,
  notes TEXT,
  created_by UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_dsp_projects_org_status
  ON public.dsp_projects(organization_id, status);
CREATE INDEX IF NOT EXISTS idx_dsp_projects_pm
  ON public.dsp_projects(project_manager_id) WHERE project_manager_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.dsp_project_assignments (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  project_id UUID NOT NULL REFERENCES public.dsp_projects(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.user_profiles(id) ON DELETE CASCADE,
  role_in_project TEXT NOT NULL DEFAULT 'specialist',
  assigned_by UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  assigned_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (project_id, user_id)
);

CREATE TABLE IF NOT EXISTS public.dsp_project_tasks (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  project_id UUID NOT NULL REFERENCES public.dsp_projects(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  milestone_name TEXT,
  description TEXT,
  assignee_id UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  due_date DATE,
  priority TEXT NOT NULL DEFAULT 'medium' CHECK (priority IN ('low', 'medium', 'high', 'urgent')),
  status TEXT NOT NULL DEFAULT 'todo' CHECK (status IN ('todo', 'in_progress', 'review', 'completed', 'blocked')),
  is_milestone BOOLEAN NOT NULL DEFAULT FALSE,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_dsp_project_tasks_project
  ON public.dsp_project_tasks(project_id, status);

-- -----------------------------------------------------------------------------
-- 5. AUDITED ADMINISTRATIVE WORKSPACE ACCESS SESSIONS (NO SILENT IMPERSONATION)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.admin_workspace_access_logs (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  admin_user_id UUID NOT NULL REFERENCES public.user_profiles(id) ON DELETE CASCADE,
  target_organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  project_id UUID REFERENCES public.dsp_projects(id) ON DELETE SET NULL,
  access_mode TEXT NOT NULL DEFAULT 'support_review' CHECK (
    access_mode IN ('support_review', 'project_delivery', 'compliance_audit')
  ),
  reason TEXT NOT NULL,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '2 hours'),
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_admin_access_logs_admin_org
  ON public.admin_workspace_access_logs(admin_user_id, target_organization_id, started_at DESC);
