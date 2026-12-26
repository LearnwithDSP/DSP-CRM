-- Security hardening for onboarding/trial provisioning and trigger function paths.
-- The caller-supplied p_trial_days remains for backwards compatibility but is ignored.
CREATE OR REPLACE FUNCTION public.initialize_organization_onboarding(p_idempotency_key text, p_org_name text, p_org_slug text, p_industry text DEFAULT NULL::text, p_country text DEFAULT 'Nigeria'::text, p_timezone text DEFAULT 'Africa/Lagos'::text, p_currency text DEFAULT 'NGN'::text, p_plan_key text DEFAULT NULL::text, p_trial_days integer DEFAULT NULL::integer, p_business_details jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_user_id UUID;
  v_user_email TEXT;
  v_email_verified_at TIMESTAMPTZ;
  v_email_domain TEXT;
  v_existing_onboarding RECORD;
  v_org_id UUID;
  v_owner_role_id UUID;
  v_plan public.subscription_plans%ROWTYPE;
  v_policy public.platform_settings%ROWTYPE;
  v_effective_trial_days INT := 0;
  v_max_trials_per_domain INT := 2;
  v_domain_trial_count INT := 0;
  v_require_verified_email BOOLEAN := TRUE;
  v_block_duplicate_email_domains BOOLEAN := TRUE;
  v_subscription_id UUID;
  v_trial_ends TIMESTAMPTZ;
  v_clean_slug TEXT;
BEGIN
  v_user_id := auth.uid();
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required to initialize an organization.';
  END IF;

  IF NULLIF(pg_catalog.btrim(COALESCE(p_idempotency_key, '')), '') IS NULL
     OR pg_catalog.length(pg_catalog.btrim(p_idempotency_key)) > 128 THEN
    RAISE EXCEPTION 'A valid idempotency_key of 1 to 128 characters is required.';
  END IF;

  IF NULLIF(pg_catalog.btrim(COALESCE(p_org_name, '')), '') IS NULL
     OR pg_catalog.length(pg_catalog.btrim(p_org_name)) < 2
     OR pg_catalog.length(pg_catalog.btrim(p_org_name)) > 120 THEN
    RAISE EXCEPTION 'Organization name must contain between 2 and 120 characters.';
  END IF;

  IF p_business_details IS NOT NULL
     AND pg_catalog.jsonb_typeof(p_business_details) <> 'object' THEN
    RAISE EXCEPTION 'business_details must be a JSON object.';
  END IF;

  IF p_business_details IS NOT NULL
     AND pg_catalog.octet_length(p_business_details::text) > 65536 THEN
    RAISE EXCEPTION 'business_details exceeds the 64 KB limit.';
  END IF;

  IF p_plan_key IS NOT NULL
     AND (NULLIF(pg_catalog.btrim(p_plan_key), '') IS NULL
          OR pg_catalog.length(pg_catalog.btrim(p_plan_key)) > 80) THEN
    RAISE EXCEPTION 'Invalid trial plan selection.';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext(v_user_id::TEXT || ':' || pg_catalog.btrim(p_idempotency_key))
  );
  PERFORM pg_catalog.set_config('dsp_smart.trusted_onboarding', '1', TRUE);

  SELECT *
    INTO v_existing_onboarding
    FROM public.onboarding_progress
   WHERE idempotency_key = pg_catalog.btrim(p_idempotency_key)
     AND user_id = v_user_id
     AND organization_id IS NOT NULL;

  IF FOUND THEN
    SELECT id
      INTO v_subscription_id
      FROM public.organization_subscriptions
     WHERE organization_id = v_existing_onboarding.organization_id
     ORDER BY created_at DESC
     LIMIT 1;

    RETURN pg_catalog.jsonb_build_object(
      'already_initialized', TRUE,
      'organization_id', v_existing_onboarding.organization_id,
      'subscription_id', v_subscription_id,
      'onboarding_id', v_existing_onboarding.id
    );
  END IF;

  SELECT up.email, up.email_verified_at
    INTO v_user_email, v_email_verified_at
    FROM public.user_profiles AS up
   WHERE up.id = v_user_id;

  IF v_user_email IS NULL THEN
    RAISE EXCEPTION 'Authenticated user profile not found.';
  END IF;

  SELECT ps.*
    INTO v_policy
    FROM public.platform_settings AS ps
   WHERE ps.id = 'global'
   FOR SHARE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Global platform trial policy is not configured.';
  END IF;

  -- p_trial_days remains in the signature for compatibility but is never trusted.
  -- Actual trial duration is bounded by BOTH the global policy and the selected plan.
  IF p_plan_key IS NOT NULL THEN
    SELECT sp.*
      INTO v_plan
      FROM public.subscription_plans AS sp
     WHERE sp.plan_key = pg_catalog.btrim(p_plan_key)
       AND sp.is_active = TRUE
       AND sp.is_public = TRUE
     FOR SHARE;

    IF NOT FOUND OR v_plan.trial_enabled IS DISTINCT FROM TRUE THEN
      RAISE EXCEPTION 'The selected plan is unavailable for a free trial.';
    END IF;

    IF v_plan.plan_key IS DISTINCT FROM pg_catalog.btrim(v_policy.default_trial_plan_key)
       AND v_plan.is_trial_default_eligible IS DISTINCT FROM TRUE THEN
      RAISE EXCEPTION 'The selected plan is not eligible for a free trial.';
    END IF;

    v_effective_trial_days := LEAST(
      GREATEST(COALESCE(v_policy.default_trial_days, 0), 0),
      GREATEST(COALESCE(v_plan.trial_days_default, 0), 0)
    );

    IF v_effective_trial_days > 0 THEN
      v_require_verified_email := COALESCE(
        (v_policy.trial_abuse_controls ->> 'require_verified_email')::BOOLEAN,
        TRUE
      );
      v_block_duplicate_email_domains := COALESCE(
        (v_policy.trial_abuse_controls ->> 'block_duplicate_email_domains')::BOOLEAN,
        TRUE
      );

      IF v_require_verified_email AND v_email_verified_at IS NULL THEN
        RAISE EXCEPTION 'Verify your email address before activating a free trial.';
      END IF;

      v_email_domain := pg_catalog.lower(
        NULLIF(pg_catalog.split_part(pg_catalog.btrim(v_user_email), '@', 2), '')
      );

      IF v_email_domain IS NULL THEN
        RAISE EXCEPTION 'A valid email domain is required to activate a free trial.';
      END IF;

      IF v_block_duplicate_email_domains THEN
        IF COALESCE(v_policy.trial_abuse_controls ->> 'max_trials_per_domain', '') ~ '^[0-9]{1,6}$' THEN
          v_max_trials_per_domain := GREATEST(
            (v_policy.trial_abuse_controls ->> 'max_trials_per_domain')::INT,
            1
          );
        END IF;

        PERFORM pg_catalog.pg_advisory_xact_lock(
          pg_catalog.hashtext('dsp-smart-trial-domain:' || v_email_domain)
        );

        SELECT COUNT(DISTINCT o.id)::INT
          INTO v_domain_trial_count
          FROM public.organization_subscriptions AS os
          JOIN public.organizations AS o
            ON o.id = os.organization_id
          JOIN public.user_profiles AS owner_profile
            ON owner_profile.id = o.owner_user_id
         WHERE os.trial_starts_at IS NOT NULL
           AND pg_catalog.lower(
                 pg_catalog.split_part(COALESCE(owner_profile.email, ''), '@', 2)
               ) = v_email_domain;

        IF v_domain_trial_count >= v_max_trials_per_domain THEN
          RAISE EXCEPTION 'This email domain has reached the configured free-trial limit.';
        END IF;
      END IF;
    END IF;
  END IF;

  v_clean_slug := pg_catalog.lower(
    pg_catalog.regexp_replace(
      pg_catalog.btrim(COALESCE(NULLIF(p_org_slug, ''), p_org_name)),
      '[^a-zA-Z0-9]+',
      '-',
      'g'
    )
  );
  v_clean_slug := pg_catalog.btrim(v_clean_slug, '-');
  v_clean_slug := pg_catalog.left(v_clean_slug, 72);

  IF pg_catalog.length(v_clean_slug) < 2 THEN
    v_clean_slug := 'org-' || pg_catalog.substr(pg_catalog.replace(v_user_id::TEXT, '-', ''), 1, 8);
  END IF;

  IF EXISTS (SELECT 1 FROM public.organizations WHERE slug = v_clean_slug) THEN
    v_clean_slug := pg_catalog.left(v_clean_slug, 63)
      || '-' || pg_catalog.encode(extensions.gen_random_bytes(3), 'hex');
  END IF;

  INSERT INTO public.organizations (
    name, slug, organization_type, commercial_model, status, industry,
    timezone, country, currency, owner_user_id, billing_email
  )
  VALUES (
    pg_catalog.btrim(p_org_name),
    v_clean_slug,
    'client',
    'self_service',
    CASE WHEN v_effective_trial_days > 0 THEN 'trial' ELSE 'active' END,
    p_industry,
    COALESCE(NULLIF(pg_catalog.btrim(p_timezone), ''), 'Africa/Lagos'),
    COALESCE(NULLIF(pg_catalog.btrim(p_country), ''), 'Nigeria'),
    COALESCE(NULLIF(pg_catalog.btrim(p_currency), ''), 'NGN'),
    v_user_id,
    v_user_email
  )
  RETURNING id INTO v_org_id;

  INSERT INTO public.organization_settings (
    organization_id, brand_name, billing_email, default_currency, default_timezone
  )
  VALUES (
    v_org_id,
    pg_catalog.btrim(p_org_name),
    v_user_email,
    COALESCE(NULLIF(pg_catalog.btrim(p_currency), ''), 'NGN'),
    COALESCE(NULLIF(pg_catalog.btrim(p_timezone), ''), 'Africa/Lagos')
  )
  ON CONFLICT (organization_id) DO NOTHING;

  PERFORM public.seed_default_organization_roles(v_org_id);

  SELECT id
    INTO v_owner_role_id
    FROM public.organization_roles
   WHERE organization_id = v_org_id
     AND role_key = 'org_owner'
   LIMIT 1;

  IF v_owner_role_id IS NULL THEN
    RAISE EXCEPTION 'Unable to provision the organization owner role.';
  END IF;

  INSERT INTO public.organization_members (
    organization_id, user_id, role_id, membership_status, is_primary_owner, joined_at
  )
  VALUES (v_org_id, v_user_id, v_owner_role_id, 'active', TRUE, pg_catalog.now());

  UPDATE public.user_profiles
     SET default_organization_id = COALESCE(default_organization_id, v_org_id),
         updated_at = pg_catalog.now()
   WHERE id = v_user_id;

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

  IF v_effective_trial_days > 0 THEN
    v_trial_ends := pg_catalog.now() + pg_catalog.make_interval(days => v_effective_trial_days);

    INSERT INTO public.organization_subscriptions (
      organization_id, plan_id, status, billing_cycle, trial_starts_at, trial_ends_at,
      current_period_start, current_period_end, plan_snapshot, idempotency_key,
      trial_eligibility_verified
    )
    VALUES (
      v_org_id,
      v_plan.id,
      'trial',
      'trial',
      pg_catalog.now(),
      v_trial_ends,
      pg_catalog.now(),
      v_trial_ends,
      pg_catalog.jsonb_build_object(
        'plan_key', v_plan.plan_key,
        'name', v_plan.name,
        'limits', v_plan.limits,
        'entitled_modules', v_plan.entitled_modules,
        'feature_entitlements', v_plan.feature_entitlements
      ),
      'sub-init:' || pg_catalog.btrim(p_idempotency_key),
      TRUE
    )
    ON CONFLICT (idempotency_key) DO NOTHING
    RETURNING id INTO v_subscription_id;

    IF v_subscription_id IS NULL THEN
      RAISE EXCEPTION 'Trial subscription could not be created for this onboarding request.';
    END IF;

    UPDATE public.organizations
       SET trial_activated_at = pg_catalog.now(),
           trial_ends_at = v_trial_ends
     WHERE id = v_org_id;

    INSERT INTO public.subscription_events (
      organization_id, subscription_id, event_type, actor_user_id, new_status,
      new_plan_id, idempotency_key, payload
    )
    VALUES (
      v_org_id,
      v_subscription_id,
      'trial_started',
      v_user_id,
      'trial',
      v_plan.id,
      'sub-evt-init:' || pg_catalog.btrim(p_idempotency_key),
      pg_catalog.jsonb_build_object('trial_days', v_effective_trial_days, 'plan_key', v_plan.plan_key)
    )
    ON CONFLICT (idempotency_key) DO NOTHING;
  END IF;

  INSERT INTO public.onboarding_progress (
    user_id, organization_id, idempotency_key, registration_completed,
    registration_completed_at, email_verified, email_verified_at,
    business_details_completed, business_details_completed_at,
    organization_created, organization_created_at, workspace_initialized,
    workspace_initialized_at, trial_activated, trial_activated_at,
    onboarding_completed, onboarding_completed_at, current_step, business_details
  )
  VALUES (
    v_user_id,
    v_org_id,
    pg_catalog.btrim(p_idempotency_key),
    TRUE,
    pg_catalog.now(),
    (v_email_verified_at IS NOT NULL),
    v_email_verified_at,
    TRUE,
    pg_catalog.now(),
    TRUE,
    pg_catalog.now(),
    TRUE,
    pg_catalog.now(),
    (v_subscription_id IS NOT NULL),
    CASE WHEN v_subscription_id IS NOT NULL THEN pg_catalog.now() ELSE NULL END,
    (v_subscription_id IS NOT NULL),
    CASE WHEN v_subscription_id IS NOT NULL THEN pg_catalog.now() ELSE NULL END,
    CASE WHEN v_subscription_id IS NOT NULL THEN 'completed' ELSE 'trial_activation' END,
    COALESCE(p_business_details, '{}'::jsonb)
  );

  IF v_subscription_id IS NOT NULL THEN
    UPDATE public.organizations
       SET onboarding_completed_at = pg_catalog.now()
     WHERE id = v_org_id;
  END IF;

  PERFORM public.record_audit_log(
    v_org_id,
    'ORGANIZATION_INITIALIZED',
    'organizations',
    v_org_id::TEXT,
    'onboarding',
    'info',
    pg_catalog.jsonb_build_object(
      'slug', v_clean_slug,
      'trial_activated', (v_subscription_id IS NOT NULL),
      'subscription_id', v_subscription_id,
      'trial_days', CASE WHEN v_subscription_id IS NOT NULL THEN v_effective_trial_days ELSE 0 END
    )
  );

  RETURN pg_catalog.jsonb_build_object(
    'already_initialized', FALSE,
    'organization_id', v_org_id,
    'subscription_id', v_subscription_id
  );
END;
$function$
;
CREATE OR REPLACE FUNCTION public.prevent_audit_log_mutation()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
BEGIN
  RAISE EXCEPTION 'Audit logs are immutable and cannot be modified or deleted.';
END;
$function$
;
CREATE OR REPLACE FUNCTION public.set_updated_at()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
BEGIN
  NEW.updated_at = pg_catalog.now();
  RETURN NEW;
END;
$function$
;
