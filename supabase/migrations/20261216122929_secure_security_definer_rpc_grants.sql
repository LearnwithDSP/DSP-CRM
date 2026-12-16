-- =============================================================================
-- DSP CRM — SECURITY DEFINER RPC EXECUTE GRANT HARDENING
-- Restrict privileged RPCs to the trusted server role, keep only explicitly
-- user-scoped/auth-checked helpers available to authenticated callers, and
-- remove implicit PUBLIC/anon function execution for future public-schema RPCs.
-- =============================================================================

-- Prevent future public-schema functions from inheriting client EXECUTE grants.
-- PostgreSQL grants EXECUTE to PUBLIC globally; Supabase also applies schema-level
-- defaults to anon/authenticated. New client-facing functions must be granted
-- explicitly after their authorization model has been reviewed.
ALTER DEFAULT PRIVILEGES FOR ROLE postgres
  REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE EXECUTE ON FUNCTIONS FROM anon, authenticated;

-- ---------------------------------------------------------------------------
-- User-scoped functions that deliberately remain callable by authenticated
-- users. Their implementations derive/validate the caller using auth.uid().
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.accept_organization_invitation(text)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.accept_organization_invitation(text)
  TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.initialize_organization_onboarding(
  text, text, text, text, text, text, text, text, integer, jsonb
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.initialize_organization_onboarding(
  text, text, text, text, text, text, text, text, integer, jsonb
) TO authenticated, service_role;

-- RLS authorization helpers. These return caller-scoped booleans and are
-- referenced by policies; anon/PUBLIC must not be able to invoke them.
REVOKE ALL ON FUNCTION public.can_access_org(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_access_org(uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.can_access_publisher(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_access_publisher(uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.has_org_permission(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.has_org_permission(uuid, text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.is_assigned_agency_staff(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_assigned_agency_staff(uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.is_dsp_internal_team() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_dsp_internal_team() TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.is_org_member(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_org_member(uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.is_org_owner_or_admin(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_org_owner_or_admin(uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.is_platform_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_platform_admin() TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.is_platform_admin_workspace_member(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_platform_admin_workspace_member(uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.shares_active_organization(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.shares_active_organization(uuid) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Privileged business-operation RPCs. The Express API authenticates the user,
-- validates tenant membership/permissions, then calls these through the
-- server-only service-role database client. They must not be exposed as
-- callable PostgREST RPCs to anon or authenticated clients.
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.activate_organization_trial(uuid, text, integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.activate_organization_trial(uuid, text, integer)
  TO service_role;

REVOKE ALL ON FUNCTION public.approve_appraisal_salary_tx(uuid, uuid, uuid, text, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.approve_appraisal_salary_tx(uuid, uuid, uuid, text, text)
  TO service_role;

REVOKE ALL ON FUNCTION public.check_org_entitlement_and_usage(uuid, text, integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_org_entitlement_and_usage(uuid, text, integer)
  TO service_role;

REVOKE ALL ON FUNCTION public.consume_staff_access_invitation(text, uuid, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_staff_access_invitation(text, uuid, text)
  TO service_role;

REVOKE ALL ON FUNCTION public.evaluate_trial_lifecycle(uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.evaluate_trial_lifecycle(uuid)
  TO service_role;

REVOKE ALL ON FUNCTION public.provision_staff_member_tx(
  uuid, uuid, text, text, text, text, text, text, text, text, text, text, uuid, date, numeric, text, uuid
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.provision_staff_member_tx(
  uuid, uuid, text, text, text, text, text, text, text, text, text, text, uuid, date, numeric, text, uuid
) TO service_role;

REVOKE ALL ON FUNCTION public.reconcile_org_staff_profiles(uuid, uuid, boolean)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reconcile_org_staff_profiles(uuid, uuid, boolean)
  TO service_role;

REVOKE ALL ON FUNCTION public.supersede_returned_daily_report(uuid, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.supersede_returned_daily_report(uuid, uuid)
  TO service_role;

-- ---------------------------------------------------------------------------
-- Trigger-only SECURITY DEFINER functions. PostgreSQL checks EXECUTE when a
-- trigger is created; callers do not need direct EXECUTE rights to fire it.
-- Remove direct RPC exposure from every API role.
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.guard_approved_performance_records()
  FROM PUBLIC, anon, authenticated, service_role;

REVOKE ALL ON FUNCTION public.guard_finalized_appraisals()
  FROM PUBLIC, anon, authenticated, service_role;

REVOKE ALL ON FUNCTION public.handle_new_auth_user()
  FROM PUBLIC, anon, authenticated, service_role;

REVOKE ALL ON FUNCTION public.prevent_profile_privilege_escalation()
  FROM PUBLIC, anon, authenticated, service_role;

REVOKE ALL ON FUNCTION public.protect_onboarding_milestones()
  FROM PUBLIC, anon, authenticated, service_role;

REVOKE ALL ON FUNCTION public.validate_org_member_security()
  FROM PUBLIC, anon, authenticated, service_role;

-- Existing triggers remain installed; this assertion makes the migration fail
-- rather than silently accepting a missing trigger protection layer.
DO $$
DECLARE
  v_missing text[];
BEGIN
  SELECT array_agg(required.trigger_name)
  INTO v_missing
  FROM (VALUES
    ('trg_guard_daily_reports'),
    ('trg_guard_finalized_appraisals'),
    ('on_auth_user_created_or_verified'),
    ('trg_prevent_profile_escalation'),
    ('trg_protect_onboarding_milestones'),
    ('trg_validate_org_member_security')
  ) AS required(trigger_name)
  WHERE NOT EXISTS (
    SELECT 1
    FROM pg_trigger t
    JOIN pg_class c ON c.oid = t.tgrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname IN ('public', 'auth')
      AND t.tgname = required.trigger_name
      AND NOT t.tgisinternal
  );

  IF v_missing IS NOT NULL THEN
    RAISE EXCEPTION 'Expected security trigger(s) missing: %', array_to_string(v_missing, ', ');
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
