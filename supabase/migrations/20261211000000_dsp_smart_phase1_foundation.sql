-- =============================================================================
-- DSP SMART — PHASE 1: DATABASE FOUNDATION & MULTI-TENANT SAAS ARCHITECTURE
-- Migration 005: Additive Multi-Tenant, RBAC, Subscriptions, Billing,
--                Onboarding & Audit Foundation
-- Dependencies: 20261210000000_dsp_smart_core_multi_tenant.sql
-- Safety: Non-destructive, idempotent, preserves all existing tables & data.
--         Leaves 20261028000000_dsp_crm_init.sql untouched.
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- -----------------------------------------------------------------------------
-- 1. ORGANISATION MANAGEMENT EXTENSIONS & INDEPENDENT SETTINGS
-- -----------------------------------------------------------------------------
ALTER TABLE public.organizations
  ADD COLUMN IF NOT EXISTS owner_user_id UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS billing_email TEXT,
  ADD COLUMN IF NOT EXISTS trial_activated_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS trial_ends_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS onboarding_completed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_organizations_type_status
  ON public.organizations(organization_type, status);
CREATE INDEX IF NOT EXISTS idx_organizations_owner
  ON public.organizations(owner_user_id) WHERE owner_user_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.organization_settings (
  organization_id UUID PRIMARY KEY REFERENCES public.organizations(id) ON DELETE CASCADE,
  brand_name TEXT,
  support_email TEXT,
  billing_email TEXT,
  default_currency TEXT NOT NULL DEFAULT 'NGN',
  default_timezone TEXT NOT NULL DEFAULT 'Africa/Lagos',
  default_locale TEXT NOT NULL DEFAULT 'en-NG',
  date_format TEXT NOT NULL DEFAULT 'YYYY-MM-DD',
  trial_eligible BOOLEAN NOT NULL DEFAULT TRUE,
  allow_member_invites BOOLEAN NOT NULL DEFAULT TRUE,
  require_mfa_for_admins BOOLEAN NOT NULL DEFAULT FALSE,
  allowed_email_domains TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  feature_flags JSONB NOT NULL DEFAULT '{}'::jsonb,
  notification_settings JSONB NOT NULL DEFAULT '{}'::jsonb,
  security_settings JSONB NOT NULL DEFAULT '{}'::jsonb,
  branding_config JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- -----------------------------------------------------------------------------
-- 2. USER PROFILES, PLATFORM PRIVILEGE SEPARATION & INVITATIONS
--    Note: public.user_profiles (1:1 with auth.users.id) is the canonical
--    profile table; public.organization_invitations is the canonical invite
--    table. No duplicate profile/invitation tables are created.
-- -----------------------------------------------------------------------------
ALTER TABLE public.user_profiles
  ADD COLUMN IF NOT EXISTS avatar_url TEXT,
  ADD COLUMN IF NOT EXISTS job_title TEXT,
  ADD COLUMN IF NOT EXISTS timezone TEXT NOT NULL DEFAULT 'Africa/Lagos',
  ADD COLUMN IF NOT EXISTS locale TEXT NOT NULL DEFAULT 'en-NG',
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'active',
  ADD COLUMN IF NOT EXISTS platform_role TEXT NOT NULL DEFAULT 'customer',
  ADD COLUMN IF NOT EXISTS default_organization_id UUID REFERENCES public.organizations(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS email_verified_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS last_sign_in_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS metadata JSONB NOT NULL DEFAULT '{}'::jsonb;

DO $$
BEGIN
  ALTER TABLE public.user_profiles
    ADD CONSTRAINT chk_user_profiles_status
    CHECK (status IN ('active', 'invited', 'suspended', 'deactivated'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE public.user_profiles
    ADD CONSTRAINT chk_user_profiles_platform_role
    CHECK (platform_role IN ('customer', 'dsp_team', 'platform_admin', 'super_admin'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE INDEX IF NOT EXISTS idx_user_profiles_default_org
  ON public.user_profiles(default_organization_id) WHERE default_organization_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_user_profiles_platform_role
  ON public.user_profiles(platform_role) WHERE platform_role <> 'customer';

-- Strict separation of platform-level team & super-admin access from customer org roles
CREATE TABLE IF NOT EXISTS public.platform_team_members (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL UNIQUE REFERENCES public.user_profiles(id) ON DELETE CASCADE,
  platform_role TEXT NOT NULL CHECK (
    platform_role IN (
      'super_admin',
      'platform_admin',
      'dsp_operations',
      'dsp_account_lead',
      'dsp_support',
      'dsp_finance'
    )
  ),
  department TEXT NOT NULL DEFAULT 'DSP Academy Platform Team',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  granted_by UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  granted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  revoked_at TIMESTAMPTZ,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_platform_team_active
  ON public.platform_team_members(user_id, platform_role) WHERE is_active = TRUE;

-- -----------------------------------------------------------------------------
-- 3. ROLES, PERMISSIONS, MEMBERSHIPS & INVITATIONS
-- -----------------------------------------------------------------------------
ALTER TABLE public.organization_roles
  ADD COLUMN IF NOT EXISTS scope TEXT NOT NULL DEFAULT 'organization',
  ADD COLUMN IF NOT EXISTS hierarchy_level INT NOT NULL DEFAULT 50,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

DO $$
BEGIN
  ALTER TABLE public.organization_roles
    ADD CONSTRAINT chk_organization_roles_scope
    CHECK (scope IN ('organization'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- Standard system role blueprint catalog (used to seed every new organization)
CREATE TABLE IF NOT EXISTS public.role_catalog_templates (
  role_key TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL,
  hierarchy_level INT NOT NULL,
  default_permissions TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  is_assignable_to_customers BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO public.role_catalog_templates (role_key, name, description, hierarchy_level, default_permissions, is_assignable_to_customers)
VALUES
  (
    'org_owner',
    'Organisation Owner',
    'Full administrative, billing, security, and team ownership within the organisation.',
    100,
    ARRAY['*'],
    TRUE
  ),
  (
    'org_admin',
    'Organisation Admin',
    'Manages organisation settings, team members, workspaces, campaigns, and CRM operations.',
    90,
    ARRAY[
      'org.manage', 'team.read', 'team.manage', 'billing.read',
      'crm.read', 'crm.write', 'marketing.read', 'marketing.write',
      'content.read', 'content.write', 'ads.read', 'ads.write',
      'inbox.read', 'inbox.write', 'ai.use', 'automation.read',
      'automation.write', 'integrations.read', 'integrations.write',
      'imports.read', 'imports.write', 'finance.read', 'reports.read',
      'approvals.review'
    ],
    TRUE
  ),
  (
    'marketing_manager',
    'Marketing Manager',
    'Leads marketing automation, content calendars, omnichannel campaigns, and performance reporting.',
    70,
    ARRAY[
      'crm.read', 'crm.write', 'marketing.read', 'marketing.write',
      'content.read', 'content.write', 'ads.read', 'ads.write',
      'inbox.read', 'inbox.write', 'ai.use', 'automation.read',
      'reports.read', 'approvals.review', 'team.read'
    ],
    TRUE
  ),
  (
    'campaign_manager',
    'Campaign Manager',
    'Plans, builds, and optimises programmatic and paid media campaigns within approved budgets.',
    60,
    ARRAY[
      'ads.read', 'ads.write', 'marketing.read', 'marketing.write',
      'content.read', 'ai.use', 'reports.read', 'crm.read'
    ],
    TRUE
  ),
  (
    'analyst',
    'Analyst',
    'Read-only access to cross-channel analytics, campaign performance, and attribution reports.',
    40,
    ARRAY[
      'crm.read', 'marketing.read', 'content.read', 'ads.read',
      'reports.read', 'finance.read'
    ],
    TRUE
  ),
  (
    'viewer',
    'Viewer',
    'Read-only stakeholder access to approved dashboards, content, and reports.',
    20,
    ARRAY[
      'crm.read', 'marketing.read', 'content.read', 'ads.read', 'reports.read'
    ],
    TRUE
  )
ON CONFLICT (role_key) DO UPDATE SET
  name = EXCLUDED.name,
  description = EXCLUDED.description,
  hierarchy_level = EXCLUDED.hierarchy_level,
  default_permissions = EXCLUDED.default_permissions,
  is_assignable_to_customers = EXCLUDED.is_assignable_to_customers;

ALTER TABLE public.organization_members
  ADD COLUMN IF NOT EXISTS is_primary_owner BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS invited_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS suspended_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS suspended_reason TEXT,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

CREATE INDEX IF NOT EXISTS idx_org_members_user_active
  ON public.organization_members(user_id, organization_id)
  WHERE membership_status = 'active';
CREATE INDEX IF NOT EXISTS idx_org_members_role
  ON public.organization_members(role_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_org_members_single_primary_owner
  ON public.organization_members(organization_id)
  WHERE is_primary_owner = TRUE AND membership_status = 'active';

ALTER TABLE public.organization_invitations
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS accepted_by UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS revoked_by UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS revoked_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

DO $$
BEGIN
  ALTER TABLE public.organization_invitations
    ADD CONSTRAINT chk_org_invitations_status
    CHECK (status IN ('pending', 'accepted', 'revoked', 'expired'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE INDEX IF NOT EXISTS idx_org_invitations_org_status
  ON public.organization_invitations(organization_id, status);
CREATE INDEX IF NOT EXISTS idx_org_invitations_email
  ON public.organization_invitations(lower(email), status);
CREATE UNIQUE INDEX IF NOT EXISTS idx_org_invitations_unique_pending
  ON public.organization_invitations(organization_id, lower(email))
  WHERE status = 'pending';

-- -----------------------------------------------------------------------------
-- 4. SAAS SUBSCRIPTION ARCHITECTURE (CONFIGURABLE PLANS, TRIALS & BILLING)
--    No final pricing or hardcoded trial length is enforced by schema.
-- -----------------------------------------------------------------------------
ALTER TABLE public.subscription_plans
  ADD COLUMN IF NOT EXISTS description TEXT,
  ADD COLUMN IF NOT EXISTS annual_price_minor BIGINT CHECK (annual_price_minor IS NULL OR annual_price_minor >= 0),
  ADD COLUMN IF NOT EXISTS billing_intervals TEXT[] NOT NULL DEFAULT ARRAY['monthly', 'annual']::TEXT[],
  ADD COLUMN IF NOT EXISTS trial_days_default INT CHECK (trial_days_default IS NULL OR trial_days_default >= 0),
  ADD COLUMN IF NOT EXISTS trial_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS feature_entitlements JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS sort_order INT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS is_public BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

ALTER TABLE public.organization_subscriptions
  ADD COLUMN IF NOT EXISTS billing_cycle TEXT NOT NULL DEFAULT 'trial',
  ADD COLUMN IF NOT EXISTS trial_starts_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS trial_ends_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS cancel_at_period_end BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS cancellation_reason TEXT,
  ADD COLUMN IF NOT EXISTS auto_renew BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS seats_limit INT,
  ADD COLUMN IF NOT EXISTS plan_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS idempotency_key TEXT,
  ADD COLUMN IF NOT EXISTS metadata JSONB NOT NULL DEFAULT '{}'::jsonb;

DO $$
BEGIN
  ALTER TABLE public.organization_subscriptions
    ADD CONSTRAINT chk_org_subscriptions_billing_cycle
    CHECK (billing_cycle IN ('trial', 'monthly', 'annual', 'custom'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE public.organization_subscriptions
    ADD CONSTRAINT uq_org_subscriptions_idempotency
    UNIQUE (idempotency_key);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- Enforce at most one active/trial/past_due subscription per organization
CREATE UNIQUE INDEX IF NOT EXISTS idx_org_subscriptions_one_live_per_org
  ON public.organization_subscriptions(organization_id)
  WHERE status IN ('trial', 'active', 'past_due');

CREATE INDEX IF NOT EXISTS idx_org_subscriptions_status_end
  ON public.organization_subscriptions(status, current_period_end);

CREATE TABLE IF NOT EXISTS public.subscription_events (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  subscription_id UUID NOT NULL REFERENCES public.organization_subscriptions(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL CHECK (
    event_type IN (
      'trial_started',
      'trial_extended',
      'trial_converted',
      'trial_expired',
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
  ),
  actor_user_id UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  previous_status TEXT,
  new_status TEXT,
  previous_plan_id UUID REFERENCES public.subscription_plans(id) ON DELETE SET NULL,
  new_plan_id UUID REFERENCES public.subscription_plans(id) ON DELETE SET NULL,
  idempotency_key TEXT UNIQUE,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_subscription_events_org_created
  ON public.subscription_events(organization_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_subscription_events_sub
  ON public.subscription_events(subscription_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.invoices (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  subscription_id UUID REFERENCES public.organization_subscriptions(id) ON DELETE SET NULL,
  invoice_number TEXT NOT NULL UNIQUE,
  billing_cycle TEXT NOT NULL DEFAULT 'monthly' CHECK (billing_cycle IN ('trial', 'monthly', 'annual', 'custom', 'one_time')),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('draft', 'open', 'paid', 'void', 'uncollectible', 'refunded')),
  currency TEXT NOT NULL DEFAULT 'NGN',
  subtotal_minor BIGINT NOT NULL DEFAULT 0 CHECK (subtotal_minor >= 0),
  tax_minor BIGINT NOT NULL DEFAULT 0 CHECK (tax_minor >= 0),
  discount_minor BIGINT NOT NULL DEFAULT 0 CHECK (discount_minor >= 0),
  total_minor BIGINT NOT NULL DEFAULT 0 CHECK (total_minor >= 0),
  amount_paid_minor BIGINT NOT NULL DEFAULT 0 CHECK (amount_paid_minor >= 0),
  period_start TIMESTAMPTZ,
  period_end TIMESTAMPTZ,
  issued_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  due_at TIMESTAMPTZ,
  paid_at TIMESTAMPTZ,
  external_invoice_id TEXT,
  hosted_invoice_url TEXT,
  line_items JSONB NOT NULL DEFAULT '[]'::jsonb,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_invoices_org_status
  ON public.invoices(organization_id, status, issued_at DESC);

CREATE TABLE IF NOT EXISTS public.payment_transactions (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  subscription_id UUID REFERENCES public.organization_subscriptions(id) ON DELETE SET NULL,
  invoice_id UUID REFERENCES public.invoices(id) ON DELETE SET NULL,
  provider TEXT NOT NULL DEFAULT 'manual',
  provider_reference TEXT NOT NULL UNIQUE,
  payment_method TEXT,
  currency TEXT NOT NULL DEFAULT 'NGN',
  amount_minor BIGINT NOT NULL CHECK (amount_minor >= 0),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'succeeded', 'failed', 'refunded', 'disputed')),
  failure_code TEXT,
  failure_reason TEXT,
  paid_at TIMESTAMPTZ,
  refunded_at TIMESTAMPTZ,
  idempotency_key TEXT UNIQUE,
  raw_metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_payment_tx_org_created
  ON public.payment_transactions(organization_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_payment_tx_invoice
  ON public.payment_transactions(invoice_id) WHERE invoice_id IS NOT NULL;

-- -----------------------------------------------------------------------------
-- 5. IDEMPOTENT ONBOARDING PROGRESS TRACKING
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.onboarding_progress (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL REFERENCES public.user_profiles(id) ON DELETE CASCADE,
  organization_id UUID REFERENCES public.organizations(id) ON DELETE SET NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  registration_completed BOOLEAN NOT NULL DEFAULT FALSE,
  registration_completed_at TIMESTAMPTZ,
  email_verified BOOLEAN NOT NULL DEFAULT FALSE,
  email_verified_at TIMESTAMPTZ,
  business_details_completed BOOLEAN NOT NULL DEFAULT FALSE,
  business_details_completed_at TIMESTAMPTZ,
  organization_created BOOLEAN NOT NULL DEFAULT FALSE,
  organization_created_at TIMESTAMPTZ,
  workspace_initialized BOOLEAN NOT NULL DEFAULT FALSE,
  workspace_initialized_at TIMESTAMPTZ,
  trial_activated BOOLEAN NOT NULL DEFAULT FALSE,
  trial_activated_at TIMESTAMPTZ,
  onboarding_completed BOOLEAN NOT NULL DEFAULT FALSE,
  onboarding_completed_at TIMESTAMPTZ,
  current_step TEXT NOT NULL DEFAULT 'registration' CHECK (
    current_step IN (
      'registration',
      'email_verification',
      'business_details',
      'organization_creation',
      'workspace_initialization',
      'trial_activation',
      'completed'
    )
  ),
  business_details JSONB NOT NULL DEFAULT '{}'::jsonb,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_onboarding_one_per_org
  ON public.onboarding_progress(organization_id)
  WHERE organization_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_onboarding_user
  ON public.onboarding_progress(user_id, created_at DESC);

-- -----------------------------------------------------------------------------
-- 6. AUDIT LOGGING ENHANCEMENTS & PERFORMANCE INDEXES
-- -----------------------------------------------------------------------------
ALTER TABLE public.audit_logs
  ADD COLUMN IF NOT EXISTS actor_email TEXT,
  ADD COLUMN IF NOT EXISTS actor_role TEXT,
  ADD COLUMN IF NOT EXISTS event_category TEXT NOT NULL DEFAULT 'general',
  ADD COLUMN IF NOT EXISTS severity TEXT NOT NULL DEFAULT 'info',
  ADD COLUMN IF NOT EXISTS ip_address INET,
  ADD COLUMN IF NOT EXISTS user_agent TEXT,
  ADD COLUMN IF NOT EXISTS request_id TEXT;

DO $$
BEGIN
  ALTER TABLE public.audit_logs
    ADD CONSTRAINT chk_audit_logs_category
    CHECK (event_category IN ('auth', 'organization', 'membership', 'role', 'subscription', 'billing', 'onboarding', 'security', 'admin', 'crm', 'ai', 'general'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE public.audit_logs
    ADD CONSTRAINT chk_audit_logs_severity
    CHECK (severity IN ('info', 'warning', 'critical'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE INDEX IF NOT EXISTS idx_audit_logs_org_created
  ON public.audit_logs(organization_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_actor_created
  ON public.audit_logs(actor_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_category_action
  ON public.audit_logs(event_category, action, created_at DESC);
