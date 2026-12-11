-- =============================================================================
-- DSP SMART — PHASE 1 MULTI-TENANT ARCHITECTURE & RLS VALIDATION SUITE
-- Run in Supabase SQL Editor or psql AFTER applying migrations 001..006.
-- Wrapped in BEGIN ... ROLLBACK so test fixtures leave zero residual rows.
-- =============================================================================

BEGIN;

-- 1. Verify RLS is enabled across all Phase 1 & multi-tenant tables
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
      'organizations', 'organization_settings', 'user_profiles',
      'platform_team_members', 'role_catalog_templates', 'organization_roles',
      'organization_permissions', 'organization_members', 'organization_invitations',
      'subscription_plans', 'organization_subscriptions', 'subscription_events',
      'invoices', 'payment_transactions', 'onboarding_progress', 'audit_logs',
      'webhook_events', 'contacts', 'opportunities', 'finance_transactions'
    );

  IF array_length(missing_rls, 1) > 0 THEN
    RAISE EXCEPTION 'RLS NOT enabled on: %', array_to_string(missing_rls, ', ');
  END IF;
END $$;

-- 2. Seed two test auth users (simulating Supabase Auth sign-ups)
DO $$
DECLARE
  v_user_a UUID := '11111111-1111-4111-8111-111111111111';
  v_user_b UUID := '22222222-2222-4222-8222-222222222222';
  v_user_c UUID := '33333333-3333-4333-8333-333333333333';
  v_dsp_admin UUID := '99999999-9999-4999-8999-999999999999';
  v_plan_id UUID;
  v_internal_org_id UUID;
  v_res_a1 JSONB;
  v_res_a2 JSONB;
  v_res_b1 JSONB;
  v_org_a UUID;
  v_org_b UUID;
  v_analyst_role_a UUID;
  v_token_hash TEXT := encode(digest('phase1-test-invite-token', 'sha256'), 'hex');
  v_count INT;
  v_escalated BOOLEAN := FALSE;
BEGIN
  -- Create configurable test plan (without hardcoding commercial terms)
  INSERT INTO public.subscription_plans (
    plan_key, name, description, monthly_price_minor, annual_price_minor,
    currency, trial_days_default, trial_enabled, limits, entitled_modules
  )
  VALUES (
    'phase1_test_starter', 'Test Configurable Plan', 'Verification fixture',
    0, 0, 'NGN', 14, TRUE,
    '{"users": 5, "contacts": 1000}'::jsonb,
    ARRAY['crm', 'marketing', 'reports']
  )
  ON CONFLICT (plan_key) DO UPDATE SET is_active = TRUE
  RETURNING id INTO v_plan_id;

  -- Create internal DSP Academy org fixture
  INSERT INTO public.organizations (name, slug, organization_type, commercial_model, status)
  VALUES ('DSP Academy Internal Test', 'dsp-internal-test', 'internal', 'internal', 'active')
  RETURNING id INTO v_internal_org_id;

  -- Simulate auth.users inserts -> triggers handle_new_auth_user()
  INSERT INTO auth.users (id, email, raw_user_meta_data, email_confirmed_at, created_at)
  VALUES
    (v_user_a, 'owner-a@org-a.test', '{"full_name":"Owner Alpha","is_platform_super_admin":true}'::jsonb, NOW(), NOW()),
    (v_user_b, 'owner-b@org-b.test', '{"full_name":"Owner Beta"}'::jsonb, NOW(), NOW()),
    (v_user_c, 'analyst-a@org-a.test', '{"full_name":"Analyst Gamma"}'::jsonb, NOW(), NOW()),
    (v_dsp_admin, 'admin@dsp-internal.test', '{"full_name":"DSP Platform Admin"}'::jsonb, NOW(), NOW());

  -- Verify trigger ignored spoofed is_platform_super_admin metadata on User A
  IF EXISTS (
    SELECT 1 FROM public.user_profiles
    WHERE id = v_user_a AND (is_platform_super_admin = TRUE OR platform_role <> 'customer')
  ) THEN
    RAISE EXCEPTION 'SECURITY FAILURE: handle_new_auth_user trusted user metadata for admin privileges!';
  END IF;

  -- Elevate DSP Platform Admin explicitly via server/migration context
  UPDATE public.user_profiles
  SET is_platform_super_admin = TRUE, platform_role = 'super_admin'
  WHERE id = v_dsp_admin;

  INSERT INTO public.platform_team_members (user_id, platform_role)
  VALUES (v_dsp_admin, 'super_admin');

  -- 3. Test Org A onboarding + idempotency as User A
  PERFORM set_config('request.jwt.claim.sub', v_user_a::TEXT, TRUE);
  PERFORM set_config('request.jwt.claim.email', 'owner-a@org-a.test', TRUE);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_user_a, 'email', 'owner-a@org-a.test', 'role', 'authenticated')::TEXT, TRUE);

  v_res_a1 := public.initialize_organization_onboarding(
    'idem-org-a-001', 'Alpha Growth Ltd', 'alpha-growth', 'Retail', 'Nigeria', 'Africa/Lagos', 'NGN', 'phase1_test_starter', NULL, '{"size":"10-50"}'::jsonb
  );
  v_res_a2 := public.initialize_organization_onboarding(
    'idem-org-a-001', 'Alpha Growth Ltd', 'alpha-growth', 'Retail', 'Nigeria', 'Africa/Lagos', 'NGN', 'phase1_test_starter', NULL, '{"size":"10-50"}'::jsonb
  );

  IF (v_res_a1 ->> 'already_initialized')::BOOLEAN IS NOT FALSE OR (v_res_a2 ->> 'already_initialized')::BOOLEAN IS NOT TRUE THEN
    RAISE EXCEPTION 'Idempotency failure on initialize_organization_onboarding: % / %', v_res_a1, v_res_a2;
  END IF;
  IF (v_res_a1 ->> 'organization_id') <> (v_res_a2 ->> 'organization_id') THEN
    RAISE EXCEPTION 'Duplicate organization created on retry!';
  END IF;

  v_org_a := (v_res_a1 ->> 'organization_id')::UUID;

  -- Verify exactly one subscription was created for Org A
  SELECT COUNT(*) INTO v_count FROM public.organization_subscriptions WHERE organization_id = v_org_a;
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'Expected 1 subscription for Org A, got %', v_count;
  END IF;

  -- Invite User C as Analyst in Org A and accept invitation
  SELECT id INTO v_analyst_role_a
  FROM public.organization_roles
  WHERE organization_id = v_org_a AND role_key = 'analyst';

  INSERT INTO public.organization_invitations (organization_id, email, role_id, token_hash, expires_at, invited_by)
  VALUES (v_org_a, 'analyst-a@org-a.test', v_analyst_role_a, v_token_hash, NOW() + INTERVAL '7 days', v_user_a);

  -- 4. Test Org B onboarding as User B
  PERFORM set_config('request.jwt.claim.sub', v_user_b::TEXT, TRUE);
  PERFORM set_config('request.jwt.claim.email', 'owner-b@org-b.test', TRUE);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_user_b, 'email', 'owner-b@org-b.test', 'role', 'authenticated')::TEXT, TRUE);

  v_res_b1 := public.initialize_organization_onboarding(
    'idem-org-b-001', 'Beta Ventures', 'beta-ventures', 'Fintech', 'Nigeria', 'Africa/Lagos', 'NGN', 'phase1_test_starter', 14, '{}'::jsonb
  );
  v_org_b := (v_res_b1 ->> 'organization_id')::UUID;

  -- User C accepts invitation to Org A
  PERFORM set_config('request.jwt.claim.sub', v_user_c::TEXT, TRUE);
  PERFORM set_config('request.jwt.claim.email', 'analyst-a@org-a.test', TRUE);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_user_c, 'email', 'analyst-a@org-a.test', 'role', 'authenticated')::TEXT, TRUE);
  PERFORM public.accept_organization_invitation(v_token_hash);

  -- 5. Enforce RLS as authenticated User A
  PERFORM set_config('request.jwt.claim.sub', v_user_a::TEXT, TRUE);
  PERFORM set_config('request.jwt.claim.email', 'owner-a@org-a.test', TRUE);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_user_a, 'email', 'owner-a@org-a.test', 'role', 'authenticated')::TEXT, TRUE);
  EXECUTE 'SET LOCAL ROLE authenticated';

  -- Cross-tenant isolation: User A must NOT see Org B or internal DSP org
  SELECT COUNT(*) INTO v_count FROM public.organizations WHERE id IN (v_org_b, v_internal_org_id);
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'TENANT ISOLATION FAILURE: User A could read Org B or internal org!';
  END IF;

  SELECT COUNT(*) INTO v_count FROM public.organization_settings WHERE organization_id = v_org_b;
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'TENANT ISOLATION FAILURE: User A could read Org B settings!';
  END IF;

  SELECT COUNT(*) INTO v_count FROM public.organization_subscriptions WHERE organization_id = v_org_b;
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'TENANT ISOLATION FAILURE: User A could read Org B subscriptions!';
  END IF;

  -- Platform internal isolation: User A must NOT see platform_team_members
  SELECT COUNT(*) INTO v_count FROM public.platform_team_members;
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'PLATFORM ISOLATION FAILURE: Customer User A could read platform_team_members!';
  END IF;

  -- Privilege escalation check: User A must NOT be able to set is_platform_super_admin = TRUE
  BEGIN
    UPDATE public.user_profiles SET is_platform_super_admin = TRUE WHERE id = v_user_a;
    v_escalated := TRUE;
  EXCEPTION WHEN OTHERS THEN
    v_escalated := FALSE;
  END;

  IF v_escalated THEN
    RAISE EXCEPTION 'PRIVILEGE ESCALATION FAILURE: Customer User A promoted self to super admin!';
  END IF;

  -- Audit log immutability check (authenticated role: RLS blocks DELETE/UPDATE -> 0 rows affected)
  DELETE FROM public.audit_logs WHERE organization_id = v_org_a;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'AUDIT INTEGRITY FAILURE: Authenticated user deleted % audit rows!', v_count;
  END IF;

  UPDATE public.audit_logs SET action = 'TAMPERED' WHERE organization_id = v_org_a;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'AUDIT INTEGRITY FAILURE: Authenticated user updated % audit rows!', v_count;
  END IF;

  -- Analyst (User C) role separation check: cannot manage Org A roles or view Org B
  EXECUTE 'RESET ROLE';
  PERFORM set_config('request.jwt.claim.sub', v_user_c::TEXT, TRUE);
  PERFORM set_config('request.jwt.claim.email', 'analyst-a@org-a.test', TRUE);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_user_c, 'email', 'analyst-a@org-a.test', 'role', 'authenticated')::TEXT, TRUE);
  EXECUTE 'SET LOCAL ROLE authenticated';

  SELECT COUNT(*) INTO v_count FROM public.organizations WHERE id = v_org_a;
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'ROLE SEPARATION FAILURE: Accepted Analyst User C could not read Org A!';
  END IF;

  SELECT COUNT(*) INTO v_count FROM public.organizations WHERE id = v_org_b;
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'TENANT ISOLATION FAILURE: Analyst User C could read Org B!';
  END IF;

  BEGIN
    INSERT INTO public.organization_invitations (organization_id, email, role_id, token_hash, expires_at)
    VALUES (v_org_a, 'unauthorized@org-a.test', v_analyst_role_a, encode(digest('unauth', 'sha256'), 'hex'), NOW() + INTERVAL '1 day');
    v_escalated := TRUE;
  EXCEPTION WHEN OTHERS THEN
    v_escalated := FALSE;
  END;

  IF v_escalated THEN
    RAISE EXCEPTION 'RBAC FAILURE: Analyst User C was able to invite users without team.manage!';
  END IF;

  -- Audit log trigger immutability check under privileged role (bypassing RLS)
  EXECUTE 'RESET ROLE';
  BEGIN
    DELETE FROM public.audit_logs WHERE organization_id = v_org_a;
    v_escalated := TRUE;
  EXCEPTION WHEN OTHERS THEN
    v_escalated := FALSE;
  END;

  IF v_escalated THEN
    RAISE EXCEPTION 'AUDIT INTEGRITY FAILURE: Audit logs were mutable under privileged role!';
  END IF;

  RAISE NOTICE 'ALL PHASE 1 MULTI-TENANT, RLS, IDEMPOTENCY, AND SECURITY CHECKS PASSED.';
END $$;

ROLLBACK;
