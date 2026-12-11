-- =============================================================================
-- DSP SMART — PHASE 2: RLS POLICIES, TRIAL LIFECYCLE & ENTITLEMENT RPCs
-- Migration 008: Hardened Super Admin Isolation, Project Governance,
--                Configurable Trial Activation, Lifecycle Transitions,
--                Usage Warnings & Audited Workspace Access
-- Dependencies: 20261211000001_dsp_smart_phase1_rls_and_functions.sql,
--               20261211000002_dsp_smart_phase2_admin_trials_projects.sql
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. ATTACH UPDATED_AT TRIGGERS TO PHASE 2 TABLES
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  tbl TEXT;
  phase2_tables TEXT[] := ARRAY[
    'platform_settings',
    'organization_usage_counters',
    'dsp_projects',
    'dsp_project_tasks'
  ];
BEGIN
  FOREACH tbl IN ARRAY phase2_tables LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_%I_updated_at ON public.%I;', tbl, tbl);
    EXECUTE format(
      'CREATE TRIGGER trg_%I_updated_at BEFORE UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();',
      tbl,
      tbl
    );
  END LOOP;
END $$;

-- -----------------------------------------------------------------------------
-- 2. TRIAL ELIGIBILITY, ACTIVATION & LIFECYCLE FUNCTIONS
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.evaluate_trial_lifecycle(target_org_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_sub RECORD;
  v_settings RECORD;
  v_now TIMESTAMPTZ := NOW();
  v_new_lifecycle TEXT;
  v_grace_ends TIMESTAMPTZ;
  v_days_remaining INT := 0;
BEGIN
  SELECT * INTO v_settings FROM public.platform_settings WHERE id = 'global';
  SELECT * INTO v_sub
  FROM public.organization_subscriptions
  WHERE organization_id = target_org_id
    AND status IN ('trial', 'active', 'past_due', 'cancelled')
  ORDER BY created_at DESC
  LIMIT 1
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'organization_id', target_org_id,
      'has_subscription', FALSE,
      'lifecycle_state', 'no_subscription',
      'is_read_only', FALSE
    );
  END IF;

  IF v_sub.status = 'active' THEN
    UPDATE public.organization_subscriptions
    SET lifecycle_state = 'active',
        read_only_locked_at = NULL
    WHERE id = v_sub.id AND lifecycle_state IS DISTINCT FROM 'active';

    RETURN jsonb_build_object(
      'organization_id', target_org_id,
      'subscription_id', v_sub.id,
      'status', v_sub.status,
      'lifecycle_state', 'active',
      'is_read_only', FALSE
    );
  END IF;

  IF v_sub.status = 'trial' AND v_sub.trial_ends_at IS NOT NULL THEN
    v_days_remaining := GREATEST(0, CEIL(EXTRACT(EPOCH FROM (v_sub.trial_ends_at - v_now)) / 86400.0)::INT);
    v_grace_ends := COALESCE(
      v_sub.trial_grace_ends_at,
      v_sub.trial_ends_at + make_interval(days => COALESCE(v_settings.default_grace_period_days, 3))
    );

    IF v_now < v_sub.trial_ends_at THEN
      IF v_days_remaining <= COALESCE(v_settings.trial_ending_soon_threshold_days, 3) THEN
        v_new_lifecycle := 'trial_ending_soon';
      ELSE
        v_new_lifecycle := 'active_trial';
      END IF;
    ELSIF v_sub.expiration_behavior = 'grace_period' AND v_now < v_grace_ends THEN
      v_new_lifecycle := 'grace_period';
    ELSIF v_now < v_grace_ends AND COALESCE(v_settings.default_grace_period_days, 0) > 0 THEN
      v_new_lifecycle := 'grace_period';
    ELSE
      v_new_lifecycle := 'read_only';
    END IF;

    IF v_new_lifecycle IS DISTINCT FROM v_sub.lifecycle_state THEN
      UPDATE public.organization_subscriptions
      SET lifecycle_state = v_new_lifecycle,
          trial_grace_ends_at = v_grace_ends,
          read_only_locked_at = CASE WHEN v_new_lifecycle = 'read_only' THEN COALESCE(read_only_locked_at, v_now) ELSE NULL END
      WHERE id = v_sub.id;

      IF v_new_lifecycle = 'grace_period' THEN
        INSERT INTO public.subscription_events (organization_id, subscription_id, event_type, previous_status, new_status, payload)
        VALUES (target_org_id, v_sub.id, 'grace_period_started', v_sub.lifecycle_state, 'grace_period', jsonb_build_object('grace_ends_at', v_grace_ends));
      ELSIF v_new_lifecycle = 'read_only' THEN
        INSERT INTO public.subscription_events (organization_id, subscription_id, event_type, previous_status, new_status, payload)
        VALUES (target_org_id, v_sub.id, 'read_only_locked', v_sub.lifecycle_state, 'read_only', jsonb_build_object('data_preserved', TRUE));
      END IF;
    END IF;

    RETURN jsonb_build_object(
      'organization_id', target_org_id,
      'subscription_id', v_sub.id,
      'status', v_sub.status,
      'lifecycle_state', v_new_lifecycle,
      'trial_ends_at', v_sub.trial_ends_at,
      'grace_ends_at', v_grace_ends,
      'days_remaining', v_days_remaining,
      'is_read_only', (v_new_lifecycle IN ('read_only', 'trial_expired')),
      'data_preserved', TRUE
    );
  END IF;

  RETURN jsonb_build_object(
    'organization_id', target_org_id,
    'subscription_id', v_sub.id,
    'status', v_sub.status,
    'lifecycle_state', v_sub.lifecycle_state,
    'is_read_only', (v_sub.lifecycle_state IN ('read_only', 'trial_expired', 'cancelled'))
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.activate_organization_trial(
  target_org_id UUID,
  p_plan_key TEXT DEFAULT NULL,
  p_override_days INT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_org RECORD;
  v_settings RECORD;
  v_plan RECORD;
  v_trial_days INT;
  v_trial_ends TIMESTAMPTZ;
  v_grace_ends TIMESTAMPTZ;
  v_sub_id UUID;
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.has_org_permission(target_org_id, 'org.manage') THEN
    RAISE EXCEPTION 'Authorization denied: org.manage or platform admin privilege required to activate a trial.';
  END IF;

  SELECT * INTO v_org FROM public.organizations WHERE id = target_org_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Organization not found.';
  END IF;

  SELECT * INTO v_settings FROM public.platform_settings WHERE id = 'global';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Platform trial settings are not configured.';
  END IF;

  -- Check single-trial anti-abuse & eligibility unless bypassed by platform admin
  IF EXISTS (
    SELECT 1 FROM public.organization_subscriptions
    WHERE organization_id = target_org_id
      AND (trial_starts_at IS NOT NULL OR status IN ('trial', 'active'))
  ) AND NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'Trial eligibility check failed: organization has already used or replaced its trial.';
  END IF;

  SELECT * INTO v_plan
  FROM public.subscription_plans
  WHERE plan_key = COALESCE(p_plan_key, v_settings.default_trial_plan_key)
    AND is_active = TRUE
    AND trial_enabled = TRUE
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Configured trial plan is missing or disabled.';
  END IF;

  v_trial_days := COALESCE(p_override_days, v_plan.trial_days_default, v_settings.default_trial_days);
  IF v_trial_days IS NULL OR v_trial_days <= 0 THEN
    RAISE EXCEPTION 'Trial duration is not configured or disabled.';
  END IF;

  v_trial_ends := NOW() + make_interval(days => v_trial_days);
  v_grace_ends := v_trial_ends + make_interval(days => COALESCE(v_plan.grace_period_days, v_settings.default_grace_period_days, 3));

  INSERT INTO public.organization_subscriptions (
    organization_id,
    plan_id,
    status,
    billing_cycle,
    trial_starts_at,
    trial_ends_at,
    trial_grace_ends_at,
    expiration_behavior,
    trial_eligibility_verified,
    lifecycle_state,
    current_period_start,
    current_period_end,
    seats_limit,
    plan_snapshot
  )
  VALUES (
    target_org_id,
    v_plan.id,
    'trial',
    'trial',
    NOW(),
    v_trial_ends,
    v_grace_ends,
    COALESCE(v_plan.expiration_behavior, v_settings.default_expiration_behavior, 'read_only'),
    TRUE,
    'active_trial',
    NOW(),
    v_trial_ends,
    v_plan.max_seats,
    jsonb_build_object(
      'plan_key', v_plan.plan_key,
      'name', v_plan.name,
      'limits', v_plan.limits,
      'entitled_modules', v_plan.entitled_modules
    )
  )
  RETURNING id INTO v_sub_id;

  UPDATE public.organizations
  SET status = 'trial',
      trial_activated_at = NOW(),
      trial_ends_at = v_trial_ends
  WHERE id = target_org_id;

  INSERT INTO public.organization_usage_counters (organization_id, active_seats)
  VALUES (target_org_id, 1)
  ON CONFLICT (organization_id, period_start) DO NOTHING;

  INSERT INTO public.subscription_events (
    organization_id, subscription_id, event_type, actor_user_id, new_status, new_plan_id, payload
  )
  VALUES (
    target_org_id,
    v_sub_id,
    'trial_started',
    auth.uid(),
    'trial',
    v_plan.id,
    jsonb_build_object('trial_days', v_trial_days, 'plan_key', v_plan.plan_key, 'grace_ends_at', v_grace_ends)
  );

  PERFORM public.record_audit_log(
    target_org_id,
    'TRIAL_ACTIVATED',
    'organization_subscriptions',
    v_sub_id::TEXT,
    'subscription',
    'info',
    jsonb_build_object('plan_key', v_plan.plan_key, 'trial_days', v_trial_days)
  );

  RETURN jsonb_build_object(
    'subscription_id', v_sub_id,
    'plan_key', v_plan.plan_key,
    'trial_days', v_trial_days,
    'trial_ends_at', v_trial_ends,
    'grace_ends_at', v_grace_ends,
    'lifecycle_state', 'active_trial'
  );
END;
$$;

-- Check entitlement + usage ratio & emit 50/80/100 warning thresholds
CREATE OR REPLACE FUNCTION public.check_org_entitlement_and_usage(
  target_org_id UUID,
  p_metric TEXT,
  p_increment INT DEFAULT 0
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_lifecycle JSONB;
  v_sub RECORD;
  v_plan RECORD;
  v_usage RECORD;
  v_limit INT := 0;
  v_used INT := 0;
  v_pct INT := 0;
  v_warning_tier INT := 0;
BEGIN
  v_lifecycle := public.evaluate_trial_lifecycle(target_org_id);
  IF COALESCE((v_lifecycle ->> 'is_read_only')::BOOLEAN, FALSE) THEN
    RETURN jsonb_build_object(
      'allowed', FALSE,
      'reason', 'Trial expired and account is in read-only mode. Your data is preserved; upgrade to restore write access.',
      'lifecycle', v_lifecycle,
      'warning_tier', 100
    );
  END IF;

  SELECT * INTO v_sub
  FROM public.organization_subscriptions
  WHERE organization_id = target_org_id
    AND status IN ('trial', 'active')
  ORDER BY created_at DESC
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('allowed', TRUE, 'warning_tier', 0, 'lifecycle', v_lifecycle);
  END IF;

  SELECT * INTO v_plan FROM public.subscription_plans WHERE id = v_sub.plan_id;
  SELECT * INTO v_usage
  FROM public.organization_usage_counters
  WHERE organization_id = target_org_id
  ORDER BY period_start DESC
  LIMIT 1;

  v_limit := CASE p_metric
    WHEN 'ai_requests' THEN COALESCE(v_plan.max_ai_requests, 150)
    WHEN 'seats' THEN COALESCE(v_plan.max_seats, 2)
    WHEN 'workflows' THEN COALESCE(v_plan.max_workflows, 3)
    WHEN 'crm_contacts' THEN COALESCE(v_plan.max_crm_contacts, 500)
    WHEN 'ad_accounts' THEN COALESCE(v_plan.max_ad_accounts, 2)
    WHEN 'campaigns' THEN COALESCE(v_plan.max_campaigns, 5)
    WHEN 'storage_mb' THEN COALESCE(v_plan.max_storage_mb, 500)
    ELSE 0
  END;

  IF v_usage IS NOT NULL THEN
    v_used := CASE p_metric
      WHEN 'ai_requests' THEN v_usage.ai_requests_used
      WHEN 'seats' THEN v_usage.active_seats
      WHEN 'workflows' THEN v_usage.active_workflows
      WHEN 'crm_contacts' THEN v_usage.crm_contacts_count
      WHEN 'ad_accounts' THEN v_usage.connected_ad_accounts
      WHEN 'campaigns' THEN v_usage.active_campaigns
      WHEN 'storage_mb' THEN CEIL(v_usage.storage_used_mb)::INT
      ELSE 0
    END;
  END IF;

  IF v_limit > 0 THEN
    v_pct := LEAST(100, ROUND(((v_used + GREATEST(0, p_increment))::NUMERIC / v_limit::NUMERIC) * 100)::INT);
    IF v_pct >= 100 THEN v_warning_tier := 100;
    ELSIF v_pct >= 80 THEN v_warning_tier := 80;
    ELSIF v_pct >= 50 THEN v_warning_tier := 50;
    END IF;
  END IF;

  IF v_limit > 0 AND (v_used + GREATEST(0, p_increment)) > v_limit THEN
    RETURN jsonb_build_object(
      'allowed', FALSE,
      'reason', format('Usage limit reached for %s (%s / %s). Upgrade your plan to unlock additional capacity.', p_metric, v_used, v_limit),
      'used', v_used,
      'limit', v_limit,
      'percent', 100,
      'warning_tier', 100,
      'lifecycle', v_lifecycle
    );
  END IF;

  RETURN jsonb_build_object(
    'allowed', TRUE,
    'used', v_used,
    'limit', v_limit,
    'percent', v_pct,
    'warning_tier', v_warning_tier,
    'lifecycle', v_lifecycle
  );
END;
$$;

-- Audited Administrative Workspace Access (no silent impersonation)
CREATE OR REPLACE FUNCTION public.start_audited_admin_workspace_access(
  target_org_id UUID,
  p_reason TEXT,
  p_access_mode TEXT DEFAULT 'support_review',
  p_project_id UUID DEFAULT NULL
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_session_id UUID;
BEGIN
  IF NOT public.is_dsp_internal_team() THEN
    RAISE EXCEPTION 'Access denied: only authorized DSP SMART platform or operations team members may initiate audited workspace access.';
  END IF;

  IF NULLIF(TRIM(COALESCE(p_reason, '')), '') IS NULL THEN
    RAISE EXCEPTION 'An explicit reason is required for audited administrative workspace access.';
  END IF;

  INSERT INTO public.admin_workspace_access_logs (
    admin_user_id,
    target_organization_id,
    project_id,
    access_mode,
    reason
  )
  VALUES (
    auth.uid(),
    target_org_id,
    p_project_id,
    COALESCE(p_access_mode, 'support_review'),
    TRIM(p_reason)
  )
  RETURNING id INTO v_session_id;

  PERFORM public.record_audit_log(
    target_org_id,
    'ADMIN_WORKSPACE_ACCESS_GRANTED',
    'admin_workspace_access_logs',
    v_session_id::TEXT,
    'security',
    'warning',
    jsonb_build_object('reason', TRIM(p_reason), 'access_mode', p_access_mode, 'project_id', p_project_id)
  );

  RETURN v_session_id;
END;
$$;

-- -----------------------------------------------------------------------------
-- 3. ENABLE ROW LEVEL SECURITY & DEFINE POLICIES FOR PHASE 2 TABLES
-- -----------------------------------------------------------------------------
ALTER TABLE public.platform_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organization_usage_counters ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.dsp_projects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.dsp_project_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.dsp_project_tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_workspace_access_logs ENABLE ROW LEVEL SECURITY;

-- Platform settings: Super Admins manage; authenticated org owners can read non-sensitive trial defaults
DROP POLICY IF EXISTS "Authenticated read platform_settings" ON public.platform_settings;
CREATE POLICY "Authenticated read platform_settings" ON public.platform_settings
  FOR SELECT TO authenticated
  USING (TRUE);

DROP POLICY IF EXISTS "Platform admin manage platform_settings" ON public.platform_settings;
CREATE POLICY "Platform admin manage platform_settings" ON public.platform_settings
  FOR ALL TO authenticated
  USING (public.is_platform_admin())
  WITH CHECK (public.is_platform_admin());

-- Usage counters: tenant members read own org usage; platform admins manage
DROP POLICY IF EXISTS "Tenant read organization_usage_counters" ON public.organization_usage_counters;
CREATE POLICY "Tenant read organization_usage_counters" ON public.organization_usage_counters
  FOR SELECT TO authenticated
  USING (public.can_access_org(organization_id));

DROP POLICY IF EXISTS "Platform admin manage organization_usage_counters" ON public.organization_usage_counters;
CREATE POLICY "Platform admin manage organization_usage_counters" ON public.organization_usage_counters
  FOR ALL TO authenticated
  USING (public.is_platform_admin())
  WITH CHECK (public.is_platform_admin());

-- DSP Projects: strictly internal platform/DSP team OR read-only for linked client org members
DROP POLICY IF EXISTS "DSP team or client org read dsp_projects" ON public.dsp_projects;
CREATE POLICY "DSP team or client org read dsp_projects" ON public.dsp_projects
  FOR SELECT TO authenticated
  USING (
    public.is_dsp_internal_team()
    OR (organization_id IS NOT NULL AND public.is_org_member(organization_id))
  );

DROP POLICY IF EXISTS "Platform admin manage dsp_projects" ON public.dsp_projects;
CREATE POLICY "Platform admin manage dsp_projects" ON public.dsp_projects
  FOR ALL TO authenticated
  USING (public.is_dsp_internal_team())
  WITH CHECK (public.is_dsp_internal_team());

DROP POLICY IF EXISTS "DSP team read dsp_project_assignments" ON public.dsp_project_assignments;
CREATE POLICY "DSP team read dsp_project_assignments" ON public.dsp_project_assignments
  FOR SELECT TO authenticated
  USING (public.is_dsp_internal_team() OR user_id = auth.uid());

DROP POLICY IF EXISTS "Platform admin manage dsp_project_assignments" ON public.dsp_project_assignments;
CREATE POLICY "Platform admin manage dsp_project_assignments" ON public.dsp_project_assignments
  FOR ALL TO authenticated
  USING (public.is_dsp_internal_team())
  WITH CHECK (public.is_dsp_internal_team());

DROP POLICY IF EXISTS "DSP team or client read dsp_project_tasks" ON public.dsp_project_tasks;
CREATE POLICY "DSP team or client read dsp_project_tasks" ON public.dsp_project_tasks
  FOR SELECT TO authenticated
  USING (
    public.is_dsp_internal_team()
    OR EXISTS (
      SELECT 1 FROM public.dsp_projects p
      WHERE p.id = project_id
        AND p.organization_id IS NOT NULL
        AND public.is_org_member(p.organization_id)
    )
  );

DROP POLICY IF EXISTS "DSP team manage dsp_project_tasks" ON public.dsp_project_tasks;
CREATE POLICY "DSP team manage dsp_project_tasks" ON public.dsp_project_tasks
  FOR ALL TO authenticated
  USING (public.is_dsp_internal_team())
  WITH CHECK (public.is_dsp_internal_team());

-- Audited Admin Workspace Access Logs: Platform Admins read all; org owners can inspect access to their own org
DROP POLICY IF EXISTS "Platform admin or org owner read admin_workspace_access_logs" ON public.admin_workspace_access_logs;
CREATE POLICY "Platform admin or org owner read admin_workspace_access_logs" ON public.admin_workspace_access_logs
  FOR SELECT TO authenticated
  USING (
    public.is_platform_admin()
    OR public.is_org_owner_or_admin(target_organization_id)
  );

DROP POLICY IF EXISTS "DSP internal team insert admin_workspace_access_logs" ON public.admin_workspace_access_logs;
CREATE POLICY "DSP internal team insert admin_workspace_access_logs" ON public.admin_workspace_access_logs
  FOR INSERT TO authenticated
  WITH CHECK (public.is_dsp_internal_team() AND admin_user_id = auth.uid());
