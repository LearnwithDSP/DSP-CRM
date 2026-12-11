-- =============================================================================
-- DSP SMART — PHASE 2 VERIFICATION SUITE (SUPER ADMIN, PROJECTS, TRIALS)
-- Run in Supabase SQL Editor or psql AFTER applying Phase 1 & Phase 2 migrations.
-- Wrapped in BEGIN ... ROLLBACK so all test fixtures leave zero residual rows.
-- =============================================================================

BEGIN;

-- 1. Verify RLS is enabled across all Phase 2 tables
DO $$
DECLARE
  missing_rls TEXT[];
BEGIN
  SELECT array_agg(c.relname ORDER BY c.relname)
  INTO missing_rls
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relkind = 'r'
    AND c.relrowsecurity = FALSE
    AND c.relname IN (
      'platform_settings',
      'organization_usage_counters',
      'dsp_projects',
      'dsp_project_assignments',
      'dsp_project_tasks',
      'admin_workspace_access_logs'
    );

  IF missing_rls IS NOT NULL AND array_length(missing_rls, 1) > 0 THEN
    RAISE EXCEPTION 'RLS NOT ENABLED on Phase 2 tables: %', missing_rls;
  END IF;
END $$;

-- 2. Verify Trial Lifecycle, Usage Thresholds (50/80/100%) & Super Admin Isolation
DO $$
DECLARE
  v_admin_id UUID := gen_random_uuid();
  v_user_a UUID := gen_random_uuid();
  v_user_b UUID := gen_random_uuid();
  v_org_a UUID;
  v_plan_id UUID;
  v_trial_res JSONB;
  v_usage_res JSONB;
  v_lifecycle_res JSONB;
  v_project_id UUID;
  v_can_read_project BOOLEAN;
BEGIN
  -- Seed auth users
  INSERT INTO auth.users (id, email, encrypted_password, email_confirmed_at, raw_user_meta_data, created_at, updated_at)
  VALUES
    (v_admin_id, 'phase2-admin@dspsmart.test', 'x', NOW(), '{"full_name":"Platform Admin"}', NOW(), NOW()),
    (v_user_a, 'phase2-owner-a@tenant.test', 'x', NOW(), '{"full_name":"Tenant A Owner"}', NOW(), NOW()),
    (v_user_b, 'phase2-owner-b@tenant.test', 'x', NOW(), '{"full_name":"Tenant B Owner"}', NOW(), NOW());

  UPDATE public.user_profiles
  SET is_platform_super_admin = TRUE, platform_role = 'super_admin'
  WHERE id = v_admin_id;

  -- Seed configurable Growth trial plan
  INSERT INTO public.subscription_plans (
    plan_key, name, monthly_price_minor, currency, trial_days_default, trial_enabled,
    is_trial_default_eligible, max_ai_requests, max_seats, max_workflows, max_crm_contacts, limits, entitled_modules
  )
  VALUES (
    'phase2_growth_test', 'Phase 2 Growth Test', 7500000, 'NGN', 14, TRUE,
    TRUE, 100, 2, 3, 500, '{"users":2,"contacts":500,"aiTokens":250000,"workflows":3}'::jsonb, ARRAY['crm','ai','reports']
  )
  ON CONFLICT (plan_key) DO UPDATE SET max_ai_requests = 100, max_seats = 2
  RETURNING id INTO v_plan_id;

  -- User A initializes Org A
  PERFORM set_config('request.jwt.claim.sub', v_user_a::TEXT, TRUE);
  PERFORM set_config('request.jwt.claim.role', 'authenticated', TRUE);
  PERFORM public.initialize_organization_onboarding('phase2-init-a', 'Phase 2 Tenant A', 'phase2-tenant-a');
  SELECT organization_id INTO v_org_a FROM public.onboarding_progress WHERE idempotency_key = 'phase2-init-a';

  -- Activate configurable trial
  v_trial_res := public.activate_organization_trial(v_org_a, 'phase2_growth_test', 14);
  IF v_trial_res ->> 'lifecycle_state' <> 'active_trial' THEN
    RAISE EXCEPTION 'Expected active_trial, got: %', v_trial_res;
  END IF;

  -- Simulate 80% AI usage warning
  UPDATE public.organization_usage_counters
  SET ai_requests_used = 80
  WHERE organization_id = v_org_a;

  v_usage_res := public.check_org_entitlement_and_usage(v_org_a, 'ai_requests', 0);
  IF (v_usage_res ->> 'warning_tier')::INT <> 80 OR NOT (v_usage_res ->> 'allowed')::BOOLEAN THEN
    RAISE EXCEPTION 'Expected 80%% warning tier while still allowed, got: %', v_usage_res;
  END IF;

  -- Simulate trial expiry past grace period -> read_only while preserving data
  UPDATE public.organization_subscriptions
  SET trial_ends_at = NOW() - INTERVAL '5 days',
      trial_grace_ends_at = NOW() - INTERVAL '1 day'
  WHERE organization_id = v_org_a;

  v_lifecycle_res := public.evaluate_trial_lifecycle(v_org_a);
  IF v_lifecycle_res ->> 'lifecycle_state' <> 'read_only' THEN
    RAISE EXCEPTION 'Expected read_only after grace expiry, got: %', v_lifecycle_res;
  END IF;

  -- Platform Admin creates internal DSP Project
  PERFORM set_config('request.jwt.claim.sub', v_admin_id::TEXT, TRUE);
  INSERT INTO public.dsp_projects (project_code, name, project_type, status, budget_minor)
  VALUES ('DSP-INTERNAL-TEST', 'Internal Platform Ops Test', 'internal_academy', 'active', 1000000)
  RETURNING id INTO v_project_id;

  -- Unrelated customer User B must NOT see internal DSP Project
  PERFORM set_config('request.jwt.claim.sub', v_user_b::TEXT, TRUE);
  SET LOCAL ROLE authenticated;
  SELECT EXISTS (SELECT 1 FROM public.dsp_projects WHERE id = v_project_id) INTO v_can_read_project;
  RESET ROLE;

  IF v_can_read_project THEN
    RAISE EXCEPTION 'ISOLATION FAILURE: Ordinary customer User B could read internal DSP project!';
  END IF;
END $$;

ROLLBACK;
