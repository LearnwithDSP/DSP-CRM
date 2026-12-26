-- Rollback-only verification for onboarding free-trial policy enforcement.
-- Run after 20261226194050_harden_onboarding_trial_policy_and_function_search_paths.sql.
BEGIN;

DO $test$
DECLARE
  v_domain TEXT := 'trial-policy-' || pg_catalog.replace(pg_catalog.gen_random_uuid()::TEXT, '-', '') || '.example.test';
  v_user_one UUID := pg_catalog.gen_random_uuid();
  v_user_two UUID := pg_catalog.gen_random_uuid();
  v_user_three UUID := pg_catalog.gen_random_uuid();
  v_unverified_user UUID := pg_catalog.gen_random_uuid();
  v_ineligible_plan_user UUID := pg_catalog.gen_random_uuid();
  v_result JSONB;
  v_org_id UUID;
  v_trial_starts TIMESTAMPTZ;
  v_trial_ends TIMESTAMPTZ;
  v_eligible_verified BOOLEAN;
  v_rejected BOOLEAN;
BEGIN
  INSERT INTO auth.users (
    id, email, encrypted_password, email_confirmed_at, raw_user_meta_data, created_at, updated_at
  )
  VALUES
    (v_user_one, 'one@' || v_domain, 'x', pg_catalog.now(), '{"full_name":"Trial QA One"}'::jsonb, pg_catalog.now(), pg_catalog.now()),
    (v_user_two, 'two@' || v_domain, 'x', pg_catalog.now(), '{"full_name":"Trial QA Two"}'::jsonb, pg_catalog.now(), pg_catalog.now()),
    (v_user_three, 'three@' || v_domain, 'x', pg_catalog.now(), '{"full_name":"Trial QA Three"}'::jsonb, pg_catalog.now(), pg_catalog.now()),
    (v_unverified_user, 'unverified@' || v_domain || '.unverified', 'x', NULL, '{"full_name":"Trial QA Unverified"}'::jsonb, pg_catalog.now(), pg_catalog.now()),
    (v_ineligible_plan_user, 'plan-check@' || v_domain || '.plan', 'x', pg_catalog.now(), '{"full_name":"Trial QA Plan Check"}'::jsonb, pg_catalog.now(), pg_catalog.now());

  -- A caller requesting 3,650 trial days receives only the configured 7 days.
  PERFORM pg_catalog.set_config('request.jwt.claim.sub', v_user_one::TEXT, TRUE);
  PERFORM pg_catalog.set_config('request.jwt.claim.role', 'authenticated', TRUE);
  PERFORM pg_catalog.set_config('request.jwt.claims',
    pg_catalog.jsonb_build_object('sub', v_user_one, 'role', 'authenticated')::TEXT, TRUE);

  v_result := public.initialize_organization_onboarding(
    'trial-policy-test-one', 'Trial Policy QA One', 'trial-policy-qa-one',
    'Technology', 'Nigeria', 'Africa/Lagos', 'NGN', 'growth', 3650, '{}'::jsonb
  );
  v_org_id := (v_result ->> 'organization_id')::UUID;

  SELECT trial_starts_at, trial_ends_at, trial_eligibility_verified
    INTO v_trial_starts, v_trial_ends, v_eligible_verified
    FROM public.organization_subscriptions
   WHERE organization_id = v_org_id;

  IF v_trial_starts IS NULL OR v_trial_ends IS NULL OR NOT v_eligible_verified THEN
    RAISE EXCEPTION 'Expected a verified trial subscription for the first test user.';
  END IF;
  IF pg_catalog.abs(pg_catalog.extract(EPOCH FROM (v_trial_ends - v_trial_starts)) - 604800) > 1 THEN
    RAISE EXCEPTION 'Caller-supplied trial duration was not constrained to the configured 7 days.';
  END IF;

  -- A second verified user on the same domain is allowed by the configured limit of two.
  PERFORM pg_catalog.set_config('request.jwt.claim.sub', v_user_two::TEXT, TRUE);
  PERFORM pg_catalog.set_config('request.jwt.claims',
    pg_catalog.jsonb_build_object('sub', v_user_two, 'role', 'authenticated')::TEXT, TRUE);

  v_result := public.initialize_organization_onboarding(
    'trial-policy-test-two', 'Trial Policy QA Two', 'trial-policy-qa-two',
    'Technology', 'Nigeria', 'Africa/Lagos', 'NGN', 'growth', 3650, '{}'::jsonb
  );

  -- A third verified user on that domain must be rejected.
  PERFORM pg_catalog.set_config('request.jwt.claim.sub', v_user_three::TEXT, TRUE);
  PERFORM pg_catalog.set_config('request.jwt.claims',
    pg_catalog.jsonb_build_object('sub', v_user_three, 'role', 'authenticated')::TEXT, TRUE);

  v_rejected := FALSE;
  BEGIN
    PERFORM public.initialize_organization_onboarding(
      'trial-policy-test-three', 'Trial Policy QA Three', 'trial-policy-qa-three',
      'Technology', 'Nigeria', 'Africa/Lagos', 'NGN', 'growth', 3650, '{}'::jsonb
    );
  EXCEPTION WHEN OTHERS THEN
    v_rejected := pg_catalog.position('email domain has reached' IN SQLERRM) > 0;
  END;
  IF NOT v_rejected THEN
    RAISE EXCEPTION 'Expected the third trial on one email domain to be rejected.';
  END IF;

  -- Unverified email addresses cannot activate a trial while the policy requires verification.
  PERFORM pg_catalog.set_config('request.jwt.claim.sub', v_unverified_user::TEXT, TRUE);
  PERFORM pg_catalog.set_config('request.jwt.claims',
    pg_catalog.jsonb_build_object('sub', v_unverified_user, 'role', 'authenticated')::TEXT, TRUE);

  v_rejected := FALSE;
  BEGIN
    PERFORM public.initialize_organization_onboarding(
      'trial-policy-test-unverified', 'Trial Policy QA Unverified', 'trial-policy-qa-unverified',
      'Technology', 'Nigeria', 'Africa/Lagos', 'NGN', 'growth', 3650, '{}'::jsonb
    );
  EXCEPTION WHEN OTHERS THEN
    v_rejected := pg_catalog.position('Verify your email address' IN SQLERRM) > 0;
  END;
  IF NOT v_rejected THEN
    RAISE EXCEPTION 'Expected an unverified email address to be rejected for a free trial.';
  END IF;

  -- The Pro plan is not marked as trial eligible and must not be selectable for a free trial.
  PERFORM pg_catalog.set_config('request.jwt.claim.sub', v_ineligible_plan_user::TEXT, TRUE);
  PERFORM pg_catalog.set_config('request.jwt.claims',
    pg_catalog.jsonb_build_object('sub', v_ineligible_plan_user, 'role', 'authenticated')::TEXT, TRUE);

  v_rejected := FALSE;
  BEGIN
    PERFORM public.initialize_organization_onboarding(
      'trial-policy-test-ineligible-plan', 'Trial Policy QA Ineligible Plan', 'trial-policy-qa-ineligible-plan',
      'Technology', 'Nigeria', 'Africa/Lagos', 'NGN', 'pro', 3650, '{}'::jsonb
    );
  EXCEPTION WHEN OTHERS THEN
    v_rejected := pg_catalog.position('not eligible for a free trial' IN SQLERRM) > 0;
  END;
  IF NOT v_rejected THEN
    RAISE EXCEPTION 'Expected a non-eligible plan to be rejected for a free trial.';
  END IF;
END;
$test$;

ROLLBACK;
