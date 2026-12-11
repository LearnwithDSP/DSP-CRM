-- =============================================================================
-- DSP SMART — PHASE 1: SECURITY, RLS POLICIES, TRIGGERS & IDEMPOTENT FUNCTIONS
-- Migration 006: Hardened Multi-Tenant RLS, Privilege Separation,
--                Auth-to-Profile Sync, Role Seeding & Idempotent Onboarding
-- Dependencies: 20261211000000_dsp_smart_phase1_foundation.sql
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. UPDATED TIMESTAMP TRIGGER
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;

DO $$
DECLARE
  tbl TEXT;
  tables_with_updated_at TEXT[] := ARRAY[
    'organizations',
    'organization_settings',
    'user_profiles',
    'platform_team_members',
    'organization_roles',
    'organization_members',
    'organization_invitations',
    'subscription_plans',
    'organization_subscriptions',
    'invoices',
    'payment_transactions',
    'onboarding_progress'
  ];
BEGIN
  FOREACH tbl IN ARRAY tables_with_updated_at LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_%I_updated_at ON public.%I;', tbl, tbl);
    EXECUTE format(
      'CREATE TRIGGER trg_%I_updated_at BEFORE UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();',
      tbl,
      tbl
    );
  END LOOP;
END $$;

-- -----------------------------------------------------------------------------
-- 2. AUTHORIZATION & TENANT ISOLATION HELPER FUNCTIONS (SECURITY DEFINER)
-- -----------------------------------------------------------------------------
-- Platform admin check: requires super_admin flag OR active platform_admin/super_admin row
-- in platform_team_members. Never trusts JWT raw_user_meta_data.
CREATE OR REPLACE FUNCTION public.is_platform_admin()
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(
    (
      SELECT up.is_platform_super_admin
          OR up.platform_role IN ('super_admin', 'platform_admin')
      FROM public.user_profiles up
      WHERE up.id = auth.uid()
        AND up.status = 'active'
    ),
    FALSE
  )
  OR EXISTS (
    SELECT 1
    FROM public.platform_team_members ptm
    WHERE ptm.user_id = auth.uid()
      AND ptm.is_active = TRUE
      AND ptm.platform_role IN ('super_admin', 'platform_admin')
  );
$$;

-- DSP Academy internal team check (strictly isolated from customer accounts)
CREATE OR REPLACE FUNCTION public.is_dsp_internal_team()
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.is_platform_admin()
  OR EXISTS (
    SELECT 1
    FROM public.platform_team_members ptm
    WHERE ptm.user_id = auth.uid()
      AND ptm.is_active = TRUE
  );
$$;

CREATE OR REPLACE FUNCTION public.is_org_member(target_org_id UUID)
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.organization_members om
    WHERE om.organization_id = target_org_id
      AND om.user_id = auth.uid()
      AND om.membership_status = 'active'
  );
$$;

CREATE OR REPLACE FUNCTION public.is_org_owner_or_admin(target_org_id UUID)
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.is_platform_admin()
  OR EXISTS (
    SELECT 1
    FROM public.organization_members om
    JOIN public.organization_roles r ON r.id = om.role_id
    WHERE om.organization_id = target_org_id
      AND om.user_id = auth.uid()
      AND om.membership_status = 'active'
      AND r.role_key IN ('org_owner', 'org_admin', 'client_owner', 'client_admin', 'agency_owner', 'agency_admin')
  );
$$;

CREATE OR REPLACE FUNCTION public.shares_active_organization(other_user_id UUID)
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.organization_members om_self
    JOIN public.organization_members om_other
      ON om_other.organization_id = om_self.organization_id
    WHERE om_self.user_id = auth.uid()
      AND om_self.membership_status = 'active'
      AND om_other.user_id = other_user_id
      AND om_other.membership_status = 'active'
  );
$$;

CREATE OR REPLACE FUNCTION public.can_access_org(target_org_id UUID)
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.is_platform_admin()
      OR public.is_org_member(target_org_id)
      OR public.is_assigned_agency_staff(target_org_id);
$$;

CREATE OR REPLACE FUNCTION public.has_org_permission(target_org_id UUID, perm_key TEXT)
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.is_platform_admin()
  OR EXISTS (
    SELECT 1
    FROM public.organization_members om
    JOIN public.organization_permissions op ON op.role_id = om.role_id
    WHERE om.organization_id = target_org_id
      AND om.user_id = auth.uid()
      AND om.membership_status = 'active'
      AND (op.permission_key = perm_key OR op.permission_key = '*')
  )
  OR (
    perm_key NOT IN ('org.manage', 'team.manage', 'billing.manage')
    AND public.is_assigned_agency_staff(target_org_id)
  );
$$;

-- -----------------------------------------------------------------------------
-- 3. ANTI-PRIVILEGE-ESCALATION & IMMUTABILITY TRIGGERS
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.prevent_profile_privilege_escalation()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  -- Allow trusted database migrations / service role (where auth.uid() IS NULL)
  IF auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF (NEW.is_platform_super_admin = TRUE OR NEW.platform_role <> 'customer') AND NOT public.is_platform_admin() THEN
      RAISE EXCEPTION 'Privilege escalation blocked: cannot create profile with platform administrator privileges.';
    END IF;
    RETURN NEW;
  END IF;

  -- Non-platform-admins can never promote themselves or change platform_role
  IF (NEW.is_platform_super_admin IS DISTINCT FROM OLD.is_platform_super_admin)
     OR (NEW.platform_role IS DISTINCT FROM OLD.platform_role) THEN
    IF NOT public.is_platform_admin() THEN
      RAISE EXCEPTION 'Privilege escalation blocked: customers cannot modify platform administrator privileges.';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_prevent_profile_escalation ON public.user_profiles;
CREATE TRIGGER trg_prevent_profile_escalation
  BEFORE INSERT OR UPDATE ON public.user_profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_profile_privilege_escalation();

CREATE OR REPLACE FUNCTION public.validate_org_member_security()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role_org_id UUID;
  v_target_role_key TEXT;
  v_actor_is_owner BOOLEAN;
BEGIN
  -- Ensure assigned role belongs strictly to the same organization (blocks cross-tenant role_id spoofing)
  SELECT r.organization_id, r.role_key INTO v_role_org_id, v_target_role_key
  FROM public.organization_roles r
  WHERE r.id = NEW.role_id;

  IF v_role_org_id IS NULL OR v_role_org_id <> NEW.organization_id THEN
    RAISE EXCEPTION 'Invalid role assignment: role_id (%) does not belong to organization (%).', NEW.role_id, NEW.organization_id;
  END IF;

  -- Allow service role / bootstrap RPCs when called without direct authenticated tampering
  IF auth.uid() IS NULL OR current_setting('dsp_smart.trusted_onboarding', TRUE) = '1' THEN
    RETURN NEW;
  END IF;

  -- Only existing org owners or platform admins can assign org_owner or is_primary_owner
  IF (v_target_role_key IN ('org_owner', 'client_owner', 'agency_owner') OR NEW.is_primary_owner = TRUE)
     AND NOT public.is_platform_admin() THEN
    SELECT EXISTS (
      SELECT 1
      FROM public.organization_members om
      JOIN public.organization_roles r ON r.id = om.role_id
      WHERE om.organization_id = NEW.organization_id
        AND om.user_id = auth.uid()
        AND om.membership_status = 'active'
        AND (om.is_primary_owner = TRUE OR r.role_key IN ('org_owner', 'client_owner', 'agency_owner'))
    ) INTO v_actor_is_owner;

    IF NOT v_actor_is_owner THEN
      RAISE EXCEPTION 'Privilege escalation blocked: only an Organisation Owner or Platform Admin can assign owner privileges.';
    END IF;
  END IF;

  -- Prevent ordinary users from changing their own role, primary owner flag, or suspended status
  IF TG_OP = 'UPDATE' AND NEW.user_id = auth.uid() AND NOT public.is_platform_admin() THEN
    IF (NEW.role_id IS DISTINCT FROM OLD.role_id)
       OR (NEW.is_primary_owner IS DISTINCT FROM OLD.is_primary_owner)
       OR (NEW.membership_status IS DISTINCT FROM OLD.membership_status) THEN
      IF NOT public.is_org_owner_or_admin(NEW.organization_id) THEN
        RAISE EXCEPTION 'Privilege escalation blocked: you cannot modify your own organization role or membership status.';
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_validate_org_member_security ON public.organization_members;
CREATE TRIGGER trg_validate_org_member_security
  BEFORE INSERT OR UPDATE ON public.organization_members
  FOR EACH ROW
  EXECUTE FUNCTION public.validate_org_member_security();

CREATE OR REPLACE FUNCTION public.protect_onboarding_milestones()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL
     OR current_setting('dsp_smart.trusted_onboarding', TRUE) = '1'
     OR public.is_platform_admin() THEN
    RETURN NEW;
  END IF;

  IF (NEW.organization_id IS DISTINCT FROM OLD.organization_id)
     OR (NEW.organization_created IS DISTINCT FROM OLD.organization_created)
     OR (NEW.workspace_initialized IS DISTINCT FROM OLD.workspace_initialized)
     OR (NEW.trial_activated IS DISTINCT FROM OLD.trial_activated) THEN
    RAISE EXCEPTION 'Protected onboarding milestones can only be modified by initialize_organization_onboarding().';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_onboarding_milestones ON public.onboarding_progress;
CREATE TRIGGER trg_protect_onboarding_milestones
  BEFORE UPDATE ON public.onboarding_progress
  FOR EACH ROW
  EXECUTE FUNCTION public.protect_onboarding_milestones();

-- Make audit_logs strictly append-only (no UPDATE or DELETE permitted)
CREATE OR REPLACE FUNCTION public.prevent_audit_log_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'Audit logs are immutable and cannot be modified or deleted.';
END;
$$;

DROP TRIGGER IF EXISTS trg_audit_logs_immutable_update ON public.audit_logs;
CREATE TRIGGER trg_audit_logs_immutable_update
  BEFORE UPDATE OR DELETE ON public.audit_logs
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_audit_log_mutation();

-- -----------------------------------------------------------------------------
-- 4. SUPABASE AUTH -> USER_PROFILES + ONBOARDING LINKAGE TRIGGER
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.handle_new_auth_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_email TEXT;
  v_full_name TEXT;
  v_initials TEXT;
BEGIN
  v_email := COALESCE(NULLIF(TRIM(COALESCE(NEW.email, '')), ''), NEW.id::TEXT || '@no-email.local');
  v_full_name := NULLIF(TRIM(COALESCE(NEW.raw_user_meta_data ->> 'full_name', '')), '');
  IF v_full_name IS NULL THEN
    v_full_name := NULLIF(split_part(v_email, '@', 1), '');
  END IF;
  v_full_name := COALESCE(v_full_name, 'Workspace User');

  v_initials := UPPER(LEFT(regexp_replace(v_full_name, '\s+', '', 'g'), 2));
  IF LENGTH(v_initials) = 0 THEN
    v_initials := 'U';
  END IF;

  -- Insert or sync profile safely; NEVER trust raw_user_meta_data for admin privileges
  INSERT INTO public.user_profiles (
    id,
    full_name,
    email,
    avatar_initials,
    is_platform_super_admin,
    platform_role,
    status,
    email_verified_at,
    last_sign_in_at
  )
  VALUES (
    NEW.id,
    v_full_name,
    v_email,
    v_initials,
    FALSE,
    'customer',
    'active',
    NEW.email_confirmed_at,
    NEW.last_sign_in_at
  )
  ON CONFLICT (id) DO UPDATE SET
    email = COALESCE(NULLIF(EXCLUDED.email, ''), public.user_profiles.email),
    email_verified_at = COALESCE(EXCLUDED.email_verified_at, public.user_profiles.email_verified_at),
    last_sign_in_at = COALESCE(EXCLUDED.last_sign_in_at, public.user_profiles.last_sign_in_at),
    updated_at = NOW();

  -- Idempotently initialize user's registration onboarding progress
  INSERT INTO public.onboarding_progress (
    user_id,
    idempotency_key,
    registration_completed,
    registration_completed_at,
    email_verified,
    email_verified_at,
    current_step
  )
  VALUES (
    NEW.id,
    'user-reg:' || NEW.id::TEXT,
    TRUE,
    COALESCE(NEW.created_at, NOW()),
    (NEW.email_confirmed_at IS NOT NULL),
    NEW.email_confirmed_at,
    CASE WHEN NEW.email_confirmed_at IS NOT NULL THEN 'business_details' ELSE 'email_verification' END
  )
  ON CONFLICT (idempotency_key) DO UPDATE SET
    email_verified = public.onboarding_progress.email_verified OR EXCLUDED.email_verified,
    email_verified_at = COALESCE(public.onboarding_progress.email_verified_at, EXCLUDED.email_verified_at),
    current_step = CASE
      WHEN public.onboarding_progress.onboarding_completed THEN 'completed'
      WHEN public.onboarding_progress.current_step = 'email_verification' AND EXCLUDED.email_verified THEN 'business_details'
      ELSE public.onboarding_progress.current_step
    END,
    updated_at = NOW();

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created_or_verified ON auth.users;
CREATE TRIGGER on_auth_user_created_or_verified
  AFTER INSERT OR UPDATE OF email_confirmed_at, last_sign_in_at ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_new_auth_user();

-- -----------------------------------------------------------------------------
-- 5. SEED DEFAULT ROLES & IDEMPOTENT ONBOARDING / AUDIT FUNCTIONS
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.seed_default_organization_roles(target_org_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_tpl RECORD;
  v_role_id UUID;
  v_perm TEXT;
BEGIN
  FOR v_tpl IN
    SELECT role_key, name, description, hierarchy_level, default_permissions
    FROM public.role_catalog_templates
    WHERE is_assignable_to_customers = TRUE
  LOOP
    INSERT INTO public.organization_roles (
      organization_id,
      name,
      role_key,
      description,
      is_system,
      scope,
      hierarchy_level
    )
    VALUES (
      target_org_id,
      v_tpl.name,
      v_tpl.role_key,
      v_tpl.description,
      TRUE,
      'organization',
      v_tpl.hierarchy_level
    )
    ON CONFLICT (organization_id, role_key) DO UPDATE SET
      name = EXCLUDED.name,
      description = EXCLUDED.description,
      hierarchy_level = EXCLUDED.hierarchy_level
    RETURNING id INTO v_role_id;

    FOREACH v_perm IN ARRAY v_tpl.default_permissions LOOP
      INSERT INTO public.organization_permissions (organization_id, role_id, permission_key)
      VALUES (target_org_id, v_role_id, v_perm)
      ON CONFLICT (role_id, permission_key) DO NOTHING;
    END LOOP;
  END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION public.record_audit_log(
  p_organization_id UUID,
  p_action TEXT,
  p_entity_type TEXT,
  p_entity_id TEXT DEFAULT NULL,
  p_event_category TEXT DEFAULT 'general',
  p_severity TEXT DEFAULT 'info',
  p_details JSONB DEFAULT '{}'::jsonb
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor_id UUID;
  v_actor_email TEXT;
  v_log_id UUID;
BEGIN
  v_actor_id := auth.uid();
  IF v_actor_id IS NOT NULL THEN
    SELECT email INTO v_actor_email FROM public.user_profiles WHERE id = v_actor_id;
  END IF;

  INSERT INTO public.audit_logs (
    organization_id,
    actor_user_id,
    actor_email,
    action,
    entity_type,
    entity_id,
    event_category,
    severity,
    details
  )
  VALUES (
    p_organization_id,
    v_actor_id,
    v_actor_email,
    p_action,
    p_entity_type,
    p_entity_id,
    p_event_category,
    p_severity,
    COALESCE(p_details, '{}'::jsonb)
  )
  RETURNING id INTO v_log_id;

  RETURN v_log_id;
END;
$$;

-- Idempotent organization + workspace + optional trial subscription bootstrap
CREATE OR REPLACE FUNCTION public.initialize_organization_onboarding(
  p_idempotency_key TEXT,
  p_org_name TEXT,
  p_org_slug TEXT,
  p_industry TEXT DEFAULT NULL,
  p_country TEXT DEFAULT 'Nigeria',
  p_timezone TEXT DEFAULT 'Africa/Lagos',
  p_currency TEXT DEFAULT 'NGN',
  p_plan_key TEXT DEFAULT NULL,
  p_trial_days INT DEFAULT NULL,
  p_business_details JSONB DEFAULT '{}'::jsonb
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID;
  v_user_email TEXT;
  v_existing_onboarding RECORD;
  v_org_id UUID;
  v_owner_role_id UUID;
  v_plan RECORD;
  v_effective_trial_days INT;
  v_subscription_id UUID;
  v_trial_ends TIMESTAMPTZ;
  v_clean_slug TEXT;
BEGIN
  v_user_id := auth.uid();
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required to initialize an organization.';
  END IF;

  IF NULLIF(TRIM(COALESCE(p_idempotency_key, '')), '') IS NULL THEN
    RAISE EXCEPTION 'idempotency_key is required.';
  END IF;

  -- Serialize concurrent calls with the same idempotency_key
  PERFORM pg_advisory_xact_lock(hashtext(p_idempotency_key));
  PERFORM set_config('dsp_smart.trusted_onboarding', '1', TRUE);

  -- Check for prior execution with this idempotency_key
  SELECT * INTO v_existing_onboarding
  FROM public.onboarding_progress
  WHERE idempotency_key = p_idempotency_key
    AND user_id = v_user_id
    AND organization_id IS NOT NULL;

  IF FOUND THEN
    SELECT id INTO v_subscription_id
    FROM public.organization_subscriptions
    WHERE organization_id = v_existing_onboarding.organization_id
    ORDER BY created_at DESC
    LIMIT 1;

    RETURN jsonb_build_object(
      'already_initialized', TRUE,
      'organization_id', v_existing_onboarding.organization_id,
      'subscription_id', v_subscription_id,
      'onboarding_id', v_existing_onboarding.id
    );
  END IF;

  SELECT email INTO v_user_email FROM public.user_profiles WHERE id = v_user_id;
  IF v_user_email IS NULL THEN
    RAISE EXCEPTION 'User profile not found for authenticated user.';
  END IF;

  v_clean_slug := LOWER(regexp_replace(TRIM(COALESCE(p_org_slug, p_org_name)), '[^a-zA-Z0-9]+', '-', 'g'));
  v_clean_slug := TRIM(BOTH '-' FROM v_clean_slug);
  IF LENGTH(v_clean_slug) < 2 THEN
    v_clean_slug := 'org-' || substr(replace(v_user_id::TEXT, '-', ''), 1, 8);
  END IF;

  -- Append short suffix only if slug is already claimed by another org
  IF EXISTS (SELECT 1 FROM public.organizations WHERE slug = v_clean_slug) THEN
    v_clean_slug := v_clean_slug || '-' || substr(encode(gen_random_bytes(3), 'hex'), 1, 6);
  END IF;

  -- 1. Create Organization (always 'client' + 'self_service'; never 'internal')
  INSERT INTO public.organizations (
    name,
    slug,
    organization_type,
    commercial_model,
    status,
    industry,
    timezone,
    country,
    currency,
    owner_user_id,
    billing_email
  )
  VALUES (
    TRIM(p_org_name),
    v_clean_slug,
    'client',
    'self_service',
    CASE WHEN p_plan_key IS NOT NULL THEN 'trial' ELSE 'active' END,
    p_industry,
    COALESCE(NULLIF(TRIM(p_timezone), ''), 'Africa/Lagos'),
    COALESCE(NULLIF(TRIM(p_country), ''), 'Nigeria'),
    COALESCE(NULLIF(TRIM(p_currency), ''), 'NGN'),
    v_user_id,
    v_user_email
  )
  RETURNING id INTO v_org_id;

  -- 2. Create independent organization_settings
  INSERT INTO public.organization_settings (
    organization_id,
    brand_name,
    billing_email,
    default_currency,
    default_timezone
  )
  VALUES (
    v_org_id,
    TRIM(p_org_name),
    v_user_email,
    COALESCE(NULLIF(TRIM(p_currency), ''), 'NGN'),
    COALESCE(NULLIF(TRIM(p_timezone), ''), 'Africa/Lagos')
  )
  ON CONFLICT (organization_id) DO NOTHING;

  -- 3. Seed standard system roles & permissions
  PERFORM public.seed_default_organization_roles(v_org_id);

  SELECT id INTO v_owner_role_id
  FROM public.organization_roles
  WHERE organization_id = v_org_id AND role_key = 'org_owner'
  LIMIT 1;

  -- 4. Assign creator as active primary Organisation Owner
  INSERT INTO public.organization_members (
    organization_id,
    user_id,
    role_id,
    membership_status,
    is_primary_owner,
    joined_at
  )
  VALUES (
    v_org_id,
    v_user_id,
    v_owner_role_id,
    'active',
    TRUE,
    NOW()
  );

  -- Set default_organization_id if user doesn't have one yet
  UPDATE public.user_profiles
  SET default_organization_id = COALESCE(default_organization_id, v_org_id),
      updated_at = NOW()
  WHERE id = v_user_id;

  -- 5. Seed default AI autonomy policy & starter pipeline stages
  INSERT INTO public.ai_autonomy_policies (organization_id)
  VALUES (v_org_id)
  ON CONFLICT (organization_id) DO NOTHING;

  INSERT INTO public.pipeline_stages (organization_id, name, sort_order, is_terminal, outcome_type)
  VALUES
    (v_org_id, 'New Lead', 1, FALSE, 'open'),
    (v_org_id, 'Contacted', 2, FALSE, 'open'),
    (v_org_id, 'Qualified', 3, FALSE, 'open'),
    (v_org_id, 'Proposal Sent', 4, FALSE, 'open'),
    (v_org_id, 'Won', 5, TRUE, 'won'),
    (v_org_id, 'Lost', 6, TRUE, 'lost')
  ON CONFLICT (organization_id, name) DO NOTHING;

  -- 6. Optionally activate configurable trial subscription when a plan & duration exist
  IF p_plan_key IS NOT NULL THEN
    SELECT * INTO v_plan
    FROM public.subscription_plans
    WHERE plan_key = p_plan_key AND is_active = TRUE
    LIMIT 1;

    IF FOUND AND v_plan.trial_enabled THEN
      v_effective_trial_days := COALESCE(p_trial_days, v_plan.trial_days_default);
      IF v_effective_trial_days IS NOT NULL AND v_effective_trial_days > 0 THEN
        v_trial_ends := NOW() + make_interval(days => v_effective_trial_days);

        INSERT INTO public.organization_subscriptions (
          organization_id,
          plan_id,
          status,
          billing_cycle,
          trial_starts_at,
          trial_ends_at,
          current_period_start,
          current_period_end,
          plan_snapshot,
          idempotency_key
        )
        VALUES (
          v_org_id,
          v_plan.id,
          'trial',
          'trial',
          NOW(),
          v_trial_ends,
          NOW(),
          v_trial_ends,
          jsonb_build_object(
            'plan_key', v_plan.plan_key,
            'name', v_plan.name,
            'limits', v_plan.limits,
            'entitled_modules', v_plan.entitled_modules,
            'feature_entitlements', v_plan.feature_entitlements
          ),
          'sub-init:' || p_idempotency_key
        )
        ON CONFLICT (idempotency_key) DO NOTHING
        RETURNING id INTO v_subscription_id;

        IF v_subscription_id IS NOT NULL THEN
          UPDATE public.organizations
          SET trial_activated_at = NOW(),
              trial_ends_at = v_trial_ends
          WHERE id = v_org_id;

          INSERT INTO public.subscription_events (
            organization_id,
            subscription_id,
            event_type,
            actor_user_id,
            new_status,
            new_plan_id,
            idempotency_key,
            payload
          )
          VALUES (
            v_org_id,
            v_subscription_id,
            'trial_started',
            v_user_id,
            'trial',
            v_plan.id,
            'sub-evt-init:' || p_idempotency_key,
            jsonb_build_object('trial_days', v_effective_trial_days, 'plan_key', v_plan.plan_key)
          )
          ON CONFLICT (idempotency_key) DO NOTHING;
        END IF;
      END IF;
    END IF;
  END IF;

  -- 7. Record onboarding_progress idempotently
  INSERT INTO public.onboarding_progress (
    user_id,
    organization_id,
    idempotency_key,
    registration_completed,
    registration_completed_at,
    email_verified,
    email_verified_at,
    business_details_completed,
    business_details_completed_at,
    organization_created,
    organization_created_at,
    workspace_initialized,
    workspace_initialized_at,
    trial_activated,
    trial_activated_at,
    onboarding_completed,
    onboarding_completed_at,
    current_step,
    business_details
  )
  VALUES (
    v_user_id,
    v_org_id,
    p_idempotency_key,
    TRUE,
    NOW(),
    EXISTS (SELECT 1 FROM public.user_profiles WHERE id = v_user_id AND email_verified_at IS NOT NULL),
    (SELECT email_verified_at FROM public.user_profiles WHERE id = v_user_id),
    TRUE,
    NOW(),
    TRUE,
    NOW(),
    TRUE,
    NOW(),
    (v_subscription_id IS NOT NULL),
    CASE WHEN v_subscription_id IS NOT NULL THEN NOW() ELSE NULL END,
    (v_subscription_id IS NOT NULL),
    CASE WHEN v_subscription_id IS NOT NULL THEN NOW() ELSE NULL END,
    CASE WHEN v_subscription_id IS NOT NULL THEN 'completed' ELSE 'trial_activation' END,
    COALESCE(p_business_details, '{}'::jsonb)
  );

  IF v_subscription_id IS NOT NULL THEN
    UPDATE public.organizations
    SET onboarding_completed_at = NOW()
    WHERE id = v_org_id;
  END IF;

  -- 8. Write audit log entry
  PERFORM public.record_audit_log(
    v_org_id,
    'ORGANIZATION_INITIALIZED',
    'organizations',
    v_org_id::TEXT,
    'onboarding',
    'info',
    jsonb_build_object(
      'slug', v_clean_slug,
      'trial_activated', (v_subscription_id IS NOT NULL),
      'subscription_id', v_subscription_id
    )
  );

  RETURN jsonb_build_object(
    'already_initialized', FALSE,
    'organization_id', v_org_id,
    'subscription_id', v_subscription_id
  );
END;
$$;

-- Secure invitation acceptance RPC
CREATE OR REPLACE FUNCTION public.accept_organization_invitation(p_token_hash TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID;
  v_user_email TEXT;
  v_invite RECORD;
BEGIN
  v_user_id := auth.uid();
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required to accept an invitation.';
  END IF;

  SELECT email INTO v_user_email FROM public.user_profiles WHERE id = v_user_id;
  IF v_user_email IS NULL THEN
    RAISE EXCEPTION 'Authenticated user profile not found.';
  END IF;

  SELECT * INTO v_invite
  FROM public.organization_invitations
  WHERE token_hash = p_token_hash
    AND status = 'pending'
    AND expires_at > NOW()
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invitation is invalid, expired, or has already been processed.';
  END IF;

  IF lower(v_invite.email) <> lower(v_user_email) THEN
    RAISE EXCEPTION 'Invitation email does not match the signed-in user account.';
  END IF;

  PERFORM set_config('dsp_smart.trusted_onboarding', '1', TRUE);

  INSERT INTO public.organization_members (
    organization_id,
    user_id,
    role_id,
    membership_status,
    invited_by,
    invited_at,
    joined_at
  )
  VALUES (
    v_invite.organization_id,
    v_user_id,
    v_invite.role_id,
    'active',
    v_invite.invited_by,
    v_invite.created_at,
    NOW()
  )
  ON CONFLICT (organization_id, user_id) DO UPDATE SET
    role_id = EXCLUDED.role_id,
    membership_status = 'active',
    joined_at = COALESCE(public.organization_members.joined_at, NOW()),
    updated_at = NOW();

  UPDATE public.organization_invitations
  SET status = 'accepted',
      accepted_at = NOW(),
      accepted_by = v_user_id,
      updated_at = NOW()
  WHERE id = v_invite.id;

  PERFORM public.record_audit_log(
    v_invite.organization_id,
    'INVITATION_ACCEPTED',
    'organization_invitations',
    v_invite.id::TEXT,
    'membership',
    'info',
    jsonb_build_object('user_id', v_user_id, 'role_id', v_invite.role_id)
  );

  RETURN jsonb_build_object(
    'accepted', TRUE,
    'organization_id', v_invite.organization_id,
    'role_id', v_invite.role_id
  );
END;
$$;

-- -----------------------------------------------------------------------------
-- 6. ENABLE ROW LEVEL SECURITY ACROSS ALL TABLES & COMPLETE ALL POLICIES
-- -----------------------------------------------------------------------------
ALTER TABLE public.organization_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_team_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.role_catalog_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subscription_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.onboarding_progress ENABLE ROW LEVEL SECURITY;

-- User Profiles: read self, shared active org members, or platform admin; never escalate privileges
DROP POLICY IF EXISTS "Users read own profile or shared org members" ON public.user_profiles;
CREATE POLICY "Users read own profile or shared org members" ON public.user_profiles
  FOR SELECT TO authenticated
  USING (
    id = auth.uid()
    OR public.is_platform_admin()
    OR public.shares_active_organization(id)
  );

DROP POLICY IF EXISTS "Users insert own profile safely" ON public.user_profiles;
CREATE POLICY "Users insert own profile safely" ON public.user_profiles
  FOR INSERT TO authenticated
  WITH CHECK (
    id = auth.uid()
    AND is_platform_super_admin = FALSE
    AND platform_role = 'customer'
  );

DROP POLICY IF EXISTS "Users update own profile safely" ON public.user_profiles;
CREATE POLICY "Users update own profile safely" ON public.user_profiles
  FOR UPDATE TO authenticated
  USING (id = auth.uid() OR public.is_platform_admin())
  WITH CHECK (
    id = auth.uid()
    OR public.is_platform_admin()
  );

-- Platform Team Members: strictly isolated from ordinary customer accounts
DROP POLICY IF EXISTS "Platform team read self or admin" ON public.platform_team_members;
CREATE POLICY "Platform team read self or admin" ON public.platform_team_members
  FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR public.is_platform_admin());

DROP POLICY IF EXISTS "Platform admins manage platform team" ON public.platform_team_members;
CREATE POLICY "Platform admins manage platform team" ON public.platform_team_members
  FOR ALL TO authenticated
  USING (public.is_platform_admin())
  WITH CHECK (public.is_platform_admin());

-- Role Catalog Templates
DROP POLICY IF EXISTS "Authenticated users read customer role catalog" ON public.role_catalog_templates;
CREATE POLICY "Authenticated users read customer role catalog" ON public.role_catalog_templates
  FOR SELECT TO authenticated
  USING (is_assignable_to_customers = TRUE OR public.is_platform_admin());

DROP POLICY IF EXISTS "Platform admins manage role catalog" ON public.role_catalog_templates;
CREATE POLICY "Platform admins manage role catalog" ON public.role_catalog_templates
  FOR ALL TO authenticated
  USING (public.is_platform_admin())
  WITH CHECK (public.is_platform_admin());

-- Organizations & Organization Settings
DROP POLICY IF EXISTS "Users read accessible organizations" ON public.organizations;
CREATE POLICY "Users read accessible organizations" ON public.organizations
  FOR SELECT TO authenticated
  USING (
    (organization_type = 'internal' AND (public.is_dsp_internal_team() OR public.is_org_member(id)))
    OR (organization_type <> 'internal' AND public.can_access_org(id))
  );

DROP POLICY IF EXISTS "Admins update accessible organizations" ON public.organizations;
CREATE POLICY "Admins update accessible organizations" ON public.organizations
  FOR UPDATE TO authenticated
  USING (public.has_org_permission(id, 'org.manage'))
  WITH CHECK (public.has_org_permission(id, 'org.manage'));

DROP POLICY IF EXISTS "Tenant read organization_settings" ON public.organization_settings;
CREATE POLICY "Tenant read organization_settings" ON public.organization_settings
  FOR SELECT TO authenticated
  USING (public.can_access_org(organization_id));

DROP POLICY IF EXISTS "Tenant manage organization_settings" ON public.organization_settings;
CREATE POLICY "Tenant manage organization_settings" ON public.organization_settings
  FOR ALL TO authenticated
  USING (public.has_org_permission(organization_id, 'org.manage'))
  WITH CHECK (public.has_org_permission(organization_id, 'org.manage'));

-- Organization Roles, Permissions, Members & Invitations
DROP POLICY IF EXISTS "Tenant read organization_roles" ON public.organization_roles;
CREATE POLICY "Tenant read organization_roles" ON public.organization_roles
  FOR SELECT TO authenticated
  USING (public.can_access_org(organization_id));

DROP POLICY IF EXISTS "Tenant manage organization_roles" ON public.organization_roles;
CREATE POLICY "Tenant manage organization_roles" ON public.organization_roles
  FOR ALL TO authenticated
  USING (
    public.has_org_permission(organization_id, 'team.manage')
    OR public.has_org_permission(organization_id, 'org.manage')
  )
  WITH CHECK (
    public.has_org_permission(organization_id, 'team.manage')
    OR public.has_org_permission(organization_id, 'org.manage')
  );

DROP POLICY IF EXISTS "Tenant read organization_permissions" ON public.organization_permissions;
CREATE POLICY "Tenant read organization_permissions" ON public.organization_permissions
  FOR SELECT TO authenticated
  USING (public.can_access_org(organization_id));

DROP POLICY IF EXISTS "Tenant manage organization_permissions" ON public.organization_permissions;
CREATE POLICY "Tenant manage organization_permissions" ON public.organization_permissions
  FOR ALL TO authenticated
  USING (
    public.has_org_permission(organization_id, 'team.manage')
    OR public.has_org_permission(organization_id, 'org.manage')
  )
  WITH CHECK (
    public.has_org_permission(organization_id, 'team.manage')
    OR public.has_org_permission(organization_id, 'org.manage')
  );

DROP POLICY IF EXISTS "Members read org memberships" ON public.organization_members;
CREATE POLICY "Members read org memberships" ON public.organization_members
  FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR public.can_access_org(organization_id));

DROP POLICY IF EXISTS "Admins manage org memberships" ON public.organization_members;
CREATE POLICY "Admins manage org memberships" ON public.organization_members
  FOR ALL TO authenticated
  USING (public.has_org_permission(organization_id, 'team.manage'))
  WITH CHECK (public.has_org_permission(organization_id, 'team.manage'));

DROP POLICY IF EXISTS "Tenant or invitee read invitations" ON public.organization_invitations;
CREATE POLICY "Tenant or invitee read invitations" ON public.organization_invitations
  FOR SELECT TO authenticated
  USING (
    public.has_org_permission(organization_id, 'team.manage')
    OR (
      status = 'pending'
      AND expires_at > NOW()
      AND lower(email) = lower(COALESCE(auth.jwt() ->> 'email', ''))
    )
  );

DROP POLICY IF EXISTS "Admins manage invitations" ON public.organization_invitations;
CREATE POLICY "Admins manage invitations" ON public.organization_invitations
  FOR ALL TO authenticated
  USING (public.has_org_permission(organization_id, 'team.manage'))
  WITH CHECK (public.has_org_permission(organization_id, 'team.manage'));

-- Agency Relationships & Client Packages (protected from unrelated customers)
DROP POLICY IF EXISTS "Agency or client read relationships" ON public.agency_client_relationships;
CREATE POLICY "Agency or client read relationships" ON public.agency_client_relationships
  FOR SELECT TO authenticated
  USING (
    public.is_dsp_internal_team()
    OR public.is_org_member(client_organization_id)
    OR public.is_org_member(agency_organization_id)
  );

DROP POLICY IF EXISTS "Platform admin manage agency relationships" ON public.agency_client_relationships;
CREATE POLICY "Platform admin manage agency relationships" ON public.agency_client_relationships
  FOR ALL TO authenticated
  USING (public.is_platform_admin())
  WITH CHECK (public.is_platform_admin());

DROP POLICY IF EXISTS "Staff or admin read agency assignments" ON public.agency_staff_assignments;
CREATE POLICY "Staff or admin read agency assignments" ON public.agency_staff_assignments
  FOR SELECT TO authenticated
  USING (
    staff_user_id = auth.uid()
    OR public.is_dsp_internal_team()
    OR public.is_org_owner_or_admin(client_organization_id)
  );

DROP POLICY IF EXISTS "Platform admin manage agency assignments" ON public.agency_staff_assignments;
CREATE POLICY "Platform admin manage agency assignments" ON public.agency_staff_assignments
  FOR ALL TO authenticated
  USING (public.is_platform_admin())
  WITH CHECK (public.is_platform_admin());

DROP POLICY IF EXISTS "Tenant read service packages" ON public.client_service_packages;
CREATE POLICY "Tenant read service packages" ON public.client_service_packages
  FOR SELECT TO authenticated
  USING (public.can_access_org(client_organization_id));

DROP POLICY IF EXISTS "Platform admin manage service packages" ON public.client_service_packages;
CREATE POLICY "Platform admin manage service packages" ON public.client_service_packages
  FOR ALL TO authenticated
  USING (public.is_platform_admin())
  WITH CHECK (public.is_platform_admin());

DROP POLICY IF EXISTS "Tenant read service deliverables" ON public.client_service_deliverables;
CREATE POLICY "Tenant read service deliverables" ON public.client_service_deliverables
  FOR SELECT TO authenticated
  USING (public.can_access_org(client_organization_id));

DROP POLICY IF EXISTS "Tenant update service deliverables" ON public.client_service_deliverables;
CREATE POLICY "Tenant update service deliverables" ON public.client_service_deliverables
  FOR ALL TO authenticated
  USING (public.can_access_org(client_organization_id))
  WITH CHECK (public.can_access_org(client_organization_id));

-- Subscriptions, Events, Invoices & Payment Transactions
DROP POLICY IF EXISTS "Public read active subscription plans" ON public.subscription_plans;
CREATE POLICY "Public read active subscription plans" ON public.subscription_plans
  FOR SELECT TO authenticated
  USING ((is_active = TRUE AND is_public = TRUE) OR public.is_platform_admin());

DROP POLICY IF EXISTS "Platform admin manage subscription plans" ON public.subscription_plans;
CREATE POLICY "Platform admin manage subscription plans" ON public.subscription_plans
  FOR ALL TO authenticated
  USING (public.is_platform_admin())
  WITH CHECK (public.is_platform_admin());

DROP POLICY IF EXISTS "Tenant billing read organization_subscriptions" ON public.organization_subscriptions;
CREATE POLICY "Tenant billing read organization_subscriptions" ON public.organization_subscriptions
  FOR SELECT TO authenticated
  USING (
    public.has_org_permission(organization_id, 'billing.read')
    OR public.has_org_permission(organization_id, 'finance.read')
    OR public.is_org_owner_or_admin(organization_id)
  );

DROP POLICY IF EXISTS "Platform admin manage organization_subscriptions" ON public.organization_subscriptions;
CREATE POLICY "Platform admin manage organization_subscriptions" ON public.organization_subscriptions
  FOR ALL TO authenticated
  USING (public.is_platform_admin())
  WITH CHECK (public.is_platform_admin());

DROP POLICY IF EXISTS "Tenant billing read subscription_events" ON public.subscription_events;
CREATE POLICY "Tenant billing read subscription_events" ON public.subscription_events
  FOR SELECT TO authenticated
  USING (
    public.has_org_permission(organization_id, 'billing.read')
    OR public.has_org_permission(organization_id, 'finance.read')
    OR public.is_org_owner_or_admin(organization_id)
  );

DROP POLICY IF EXISTS "Platform admin write subscription_events" ON public.subscription_events;
CREATE POLICY "Platform admin write subscription_events" ON public.subscription_events
  FOR INSERT TO authenticated
  WITH CHECK (public.is_platform_admin());

DROP POLICY IF EXISTS "Tenant billing read invoices" ON public.invoices;
CREATE POLICY "Tenant billing read invoices" ON public.invoices
  FOR SELECT TO authenticated
  USING (
    public.has_org_permission(organization_id, 'billing.read')
    OR public.has_org_permission(organization_id, 'finance.read')
    OR public.is_org_owner_or_admin(organization_id)
  );

DROP POLICY IF EXISTS "Platform admin manage invoices" ON public.invoices;
CREATE POLICY "Platform admin manage invoices" ON public.invoices
  FOR ALL TO authenticated
  USING (public.is_platform_admin())
  WITH CHECK (public.is_platform_admin());

DROP POLICY IF EXISTS "Tenant billing read payment_transactions" ON public.payment_transactions;
CREATE POLICY "Tenant billing read payment_transactions" ON public.payment_transactions
  FOR SELECT TO authenticated
  USING (
    public.has_org_permission(organization_id, 'billing.read')
    OR public.has_org_permission(organization_id, 'finance.read')
    OR public.is_org_owner_or_admin(organization_id)
  );

DROP POLICY IF EXISTS "Platform admin manage payment_transactions" ON public.payment_transactions;
CREATE POLICY "Platform admin manage payment_transactions" ON public.payment_transactions
  FOR ALL TO authenticated
  USING (public.is_platform_admin())
  WITH CHECK (public.is_platform_admin());

-- Onboarding Progress (user owns their own pre-org onboarding; org admins can inspect org onboarding)
DROP POLICY IF EXISTS "Users read own or org onboarding_progress" ON public.onboarding_progress;
CREATE POLICY "Users read own or org onboarding_progress" ON public.onboarding_progress
  FOR SELECT TO authenticated
  USING (
    user_id = auth.uid()
    OR (organization_id IS NOT NULL AND public.is_org_owner_or_admin(organization_id))
    OR public.is_platform_admin()
  );

DROP POLICY IF EXISTS "Users insert own onboarding_progress" ON public.onboarding_progress;
CREATE POLICY "Users insert own onboarding_progress" ON public.onboarding_progress
  FOR INSERT TO authenticated
  WITH CHECK (user_id = auth.uid() OR public.is_platform_admin());

DROP POLICY IF EXISTS "Users update own onboarding_progress" ON public.onboarding_progress;
CREATE POLICY "Users update own onboarding_progress" ON public.onboarding_progress
  FOR UPDATE TO authenticated
  USING (user_id = auth.uid() OR public.is_platform_admin())
  WITH CHECK (user_id = auth.uid() OR public.is_platform_admin());

-- Remaining Operational Tables missing write/select policies in Migration 002
DROP POLICY IF EXISTS "Tenant manage pipeline_stages" ON public.pipeline_stages;
CREATE POLICY "Tenant manage pipeline_stages" ON public.pipeline_stages
  FOR ALL TO authenticated
  USING (public.can_access_org(organization_id))
  WITH CHECK (public.has_org_permission(organization_id, 'org.manage') OR public.has_org_permission(organization_id, 'crm.write'));

DROP POLICY IF EXISTS "Tenant read ai_autonomy_policies" ON public.ai_autonomy_policies;
CREATE POLICY "Tenant read ai_autonomy_policies" ON public.ai_autonomy_policies
  FOR SELECT TO authenticated
  USING (public.can_access_org(organization_id));

DROP POLICY IF EXISTS "Tenant manage ai_autonomy_policies" ON public.ai_autonomy_policies;
CREATE POLICY "Tenant manage ai_autonomy_policies" ON public.ai_autonomy_policies
  FOR ALL TO authenticated
  USING (public.has_org_permission(organization_id, 'org.manage'))
  WITH CHECK (public.has_org_permission(organization_id, 'org.manage'));

DROP POLICY IF EXISTS "Tenant manage ai_knowledge_documents" ON public.ai_knowledge_documents;
CREATE POLICY "Tenant manage ai_knowledge_documents" ON public.ai_knowledge_documents
  FOR ALL TO authenticated
  USING (public.can_access_org(organization_id))
  WITH CHECK (public.can_access_org(organization_id));

DROP POLICY IF EXISTS "Tenant manage inbox_threads" ON public.inbox_threads;
CREATE POLICY "Tenant manage inbox_threads" ON public.inbox_threads
  FOR ALL TO authenticated
  USING (public.can_access_org(organization_id))
  WITH CHECK (public.has_org_permission(organization_id, 'inbox.write'));

DROP POLICY IF EXISTS "Tenant manage inbox_messages" ON public.inbox_messages;
CREATE POLICY "Tenant manage inbox_messages" ON public.inbox_messages
  FOR ALL TO authenticated
  USING (public.can_access_org(organization_id))
  WITH CHECK (public.has_org_permission(organization_id, 'inbox.write'));

DROP POLICY IF EXISTS "Tenant manage workflows" ON public.workflows;
CREATE POLICY "Tenant manage workflows" ON public.workflows
  FOR ALL TO authenticated
  USING (public.can_access_org(organization_id))
  WITH CHECK (public.has_org_permission(organization_id, 'automation.write') OR public.has_org_permission(organization_id, 'org.manage'));

DROP POLICY IF EXISTS "Tenant read workflow_execution_logs" ON public.workflow_execution_logs;
CREATE POLICY "Tenant read workflow_execution_logs" ON public.workflow_execution_logs
  FOR SELECT TO authenticated
  USING (public.can_access_org(organization_id));

DROP POLICY IF EXISTS "Tenant manage integration_connections" ON public.integration_connections;
CREATE POLICY "Tenant manage integration_connections" ON public.integration_connections
  FOR ALL TO authenticated
  USING (public.can_access_org(organization_id))
  WITH CHECK (public.has_org_permission(organization_id, 'integrations.write') OR public.has_org_permission(organization_id, 'org.manage'));

DROP POLICY IF EXISTS "Tenant manage data_import_jobs" ON public.data_import_jobs;
CREATE POLICY "Tenant manage data_import_jobs" ON public.data_import_jobs
  FOR ALL TO authenticated
  USING (public.can_access_org(destination_organization_id))
  WITH CHECK (public.has_org_permission(destination_organization_id, 'imports.write') OR public.has_org_permission(destination_organization_id, 'org.manage'));

DROP POLICY IF EXISTS "Tenant manage student_programs" ON public.student_programs;
CREATE POLICY "Tenant manage student_programs" ON public.student_programs
  FOR ALL TO authenticated
  USING (public.can_access_org(organization_id))
  WITH CHECK (public.has_org_permission(organization_id, 'org.manage'));

DROP POLICY IF EXISTS "Tenant manage student_enrollments" ON public.student_enrollments;
CREATE POLICY "Tenant manage student_enrollments" ON public.student_enrollments
  FOR ALL TO authenticated
  USING (public.can_access_org(organization_id))
  WITH CHECK (public.has_org_permission(organization_id, 'crm.write'));

-- Webhook Events: strictly platform admin only (never exposed to customers)
DROP POLICY IF EXISTS "Platform admin only webhook_events" ON public.webhook_events;
CREATE POLICY "Platform admin only webhook_events" ON public.webhook_events
  FOR ALL TO authenticated
  USING (public.is_platform_admin())
  WITH CHECK (public.is_platform_admin());

-- Audit Logs: organization-scoped read (or platform-wide read for platform admin), append-only insert
DROP POLICY IF EXISTS "Tenant select audit_logs" ON public.audit_logs;
CREATE POLICY "Tenant select audit_logs" ON public.audit_logs
  FOR SELECT TO authenticated
  USING (
    (organization_id IS NULL AND public.is_platform_admin())
    OR (organization_id IS NOT NULL AND public.can_access_org(organization_id))
  );

DROP POLICY IF EXISTS "Tenant insert audit_logs" ON public.audit_logs;
CREATE POLICY "Tenant insert audit_logs" ON public.audit_logs
  FOR INSERT TO authenticated
  WITH CHECK (
    (organization_id IS NULL AND public.is_platform_admin())
    OR (organization_id IS NOT NULL AND public.can_access_org(organization_id))
  );

-- Remove legacy single-tenant USING(true) policies on contacts & opportunities if present
DROP POLICY IF EXISTS "Authenticated users can view contacts" ON public.contacts;
DROP POLICY IF EXISTS "Authenticated users can insert contacts" ON public.contacts;
DROP POLICY IF EXISTS "Authenticated users can update contacts" ON public.contacts;
DROP POLICY IF EXISTS "Authenticated users can view opportunities" ON public.opportunities;
DROP POLICY IF EXISTS "Authenticated users can insert opportunities" ON public.opportunities;
DROP POLICY IF EXISTS "Authenticated users can update opportunities" ON public.opportunities;
