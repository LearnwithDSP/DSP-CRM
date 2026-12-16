-- =============================================================================
-- DSP SMART — INTEGRATIONS.WRITE AUTHORIZATION & STAFF RECONCILIATION FIX
-- Additive, idempotent migration. Safe to run multiple times without altering
-- or dropping existing production data or Auth accounts.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. REPAIR public.has_org_permission(target_org_id, perm_key)
-- Fixes missing 'integrations.read' / 'integrations.write' and OKR/staff keys in
-- the non-platform-admin owner/admin fallback branch, adds agency_owner /
-- agency_admin coverage, and keeps salary.approve owner-only.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.has_org_permission(target_org_id uuid, perm_key text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT (
    public.is_platform_admin()
    AND public.is_platform_admin_workspace_member(target_org_id)
    AND EXISTS (
      SELECT 1
      FROM public.organization_members om
      JOIN public.organization_roles r ON r.id = om.role_id
      WHERE om.organization_id = target_org_id
        AND om.user_id = auth.uid()
        AND om.membership_status = 'active'
        AND NOT EXISTS (
          SELECT 1
          FROM public.staff_profiles sp
          WHERE sp.organization_id = target_org_id
            AND sp.auth_user_id = auth.uid()
            AND sp.employment_status = 'deactivated'
        )
        AND (
          EXISTS (
            SELECT 1 FROM public.organization_permissions op
            WHERE op.role_id = om.role_id
              AND (op.permission_key = perm_key OR op.permission_key = '*')
          )
          OR (
            r.role_key IN ('org_owner', 'org_admin', 'client_owner', 'client_admin', 'agency_owner', 'agency_admin')
            AND perm_key = ANY (ARRAY[
              'crm.read','crm.write','marketing.read','marketing.write',
              'content.read','content.write','ads.read','ads.write',
              'inbox.read','inbox.write','ai.use','automation.read',
              'integrations.read','integrations.write',
              'finance.read','team.read','team.manage','approvals.review',
              'staff.read','staff.manage','okr.read','okr.review',
              'deliverables.read','deliverables.review','appraisal.manage',
              'org.manage','reports.read','billing.read'
            ]::text[])
          )
          OR (
            r.role_key IN ('org_owner', 'client_owner', 'agency_owner')
            AND perm_key = 'salary.approve'
          )
        )
    )
  )
  OR (
    NOT public.is_platform_admin()
    AND EXISTS (
      SELECT 1
      FROM public.organization_members om
      JOIN public.organization_roles r ON r.id = om.role_id
      WHERE om.organization_id = target_org_id
        AND om.user_id = auth.uid()
        AND om.membership_status = 'active'
        AND NOT EXISTS (
          SELECT 1
          FROM public.staff_profiles sp
          WHERE sp.organization_id = target_org_id
            AND sp.auth_user_id = auth.uid()
            AND sp.employment_status = 'deactivated'
        )
        AND (
          EXISTS (
            SELECT 1 FROM public.organization_permissions op
            WHERE op.role_id = om.role_id
              AND (op.permission_key = perm_key OR op.permission_key = '*')
          )
          OR (
            r.role_key IN ('org_owner', 'org_admin', 'client_owner', 'client_admin', 'agency_owner', 'agency_admin')
            AND perm_key = ANY (ARRAY[
              'crm.read','crm.write','marketing.read','marketing.write',
              'content.read','content.write','ads.read','ads.write',
              'inbox.read','inbox.write','ai.use','automation.read',
              'integrations.read','integrations.write',
              'finance.read','team.read','team.manage','approvals.review',
              'staff.read','staff.manage','okr.read','okr.review',
              'deliverables.read','deliverables.review','appraisal.manage',
              'org.manage','reports.read','billing.read'
            ]::text[])
          )
          OR (
            r.role_key IN ('org_owner', 'client_owner', 'agency_owner')
            AND perm_key = 'salary.approve'
          )
        )
    )
  )
  OR (
    NOT public.is_platform_admin()
    AND perm_key NOT IN ('org.manage', 'team.manage', 'billing.manage', 'staff.manage', 'salary.approve')
    AND public.is_assigned_agency_staff(target_org_id)
  );
$function$;

-- -----------------------------------------------------------------------------
-- 2. BACKFILL integrations.read / integrations.write & staff.read / staff.manage
--    ON ROLE CATALOG TEMPLATES AND EXISTING ORGANIZATION ROLES
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  v_role RECORD;
  v_perm TEXT;
  v_admin_perms TEXT[] := ARRAY[
    'integrations.read',
    'integrations.write',
    'staff.read',
    'staff.manage',
    'okr.read',
    'okr.review',
    'deliverables.read',
    'deliverables.review',
    'appraisal.manage'
  ];
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'role_catalog_templates'
  ) THEN
    UPDATE public.role_catalog_templates
    SET default_permissions = ARRAY(
      SELECT DISTINCT perm
      FROM unnest(COALESCE(default_permissions, ARRAY[]::TEXT[]) || v_admin_perms) AS perm
    )
    WHERE role_key IN ('org_owner', 'org_admin', 'client_owner', 'client_admin', 'agency_owner', 'agency_admin');
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'organization_roles'
  ) AND EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'organization_permissions'
  ) THEN
    FOR v_role IN
      SELECT id, organization_id, role_key
      FROM public.organization_roles
      WHERE role_key IN ('org_owner', 'org_admin', 'client_owner', 'client_admin', 'agency_owner', 'agency_admin')
    LOOP
      FOREACH v_perm IN ARRAY v_admin_perms
      LOOP
        INSERT INTO public.organization_permissions (organization_id, role_id, permission_key)
        VALUES (v_role.organization_id, v_role.id, v_perm)
        ON CONFLICT (role_id, permission_key) DO NOTHING;
      END LOOP;
    END LOOP;
  END IF;
END $$;

-- -----------------------------------------------------------------------------
-- 3. ADDITIVE STAFF RECONCILIATION INDEXES & ORG-SCOPED RECONCILIATION FUNCTION
-- -----------------------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'staff_profiles'
  ) THEN
    IF NOT EXISTS (
      SELECT 1 FROM pg_indexes
      WHERE schemaname = 'public' AND indexname = 'idx_staff_profiles_org_email_lower'
    ) THEN
      IF NOT EXISTS (
        SELECT 1
        FROM public.staff_profiles
        GROUP BY organization_id, lower(trim(email))
        HAVING COUNT(*) > 1
      ) THEN
        CREATE UNIQUE INDEX idx_staff_profiles_org_email_lower
          ON public.staff_profiles (organization_id, lower(trim(email)));
      ELSE
        CREATE INDEX idx_staff_profiles_org_email_lower
          ON public.staff_profiles (organization_id, lower(trim(email)));
      END IF;
    END IF;
  END IF;
END $$;

-- Strictly org-scoped helper RPC to safely link unlinked staff_profiles (auth_user_id IS NULL)
-- matching verified active organization_members or accepted staff_access_invitations in the SAME org,
-- and optionally enroll missing active organization_members when requested by an authorized org admin.
CREATE OR REPLACE FUNCTION public.reconcile_org_staff_profiles(
  p_organization_id UUID,
  p_actor_user_id UUID DEFAULT NULL,
  p_include_active_members BOOLEAN DEFAULT FALSE
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_jwt_role TEXT := COALESCE(current_setting('request.jwt.claim.role', true), '');
  v_is_service BOOLEAN := (v_jwt_role = 'service_role' OR current_user IN ('service_role', 'supabase_admin'));
  v_linked_count INTEGER := 0;
  v_created_count INTEGER := 0;
  v_row RECORD;
  v_member RECORD;
  v_candidate_uid UUID;
  v_first_name TEXT;
  v_last_name TEXT;
  v_base_username TEXT;
  v_username TEXT;
  v_suffix INTEGER;
  v_staff_role TEXT;
BEGIN
  IF p_organization_id IS NULL THEN
    RAISE EXCEPTION 'organization_id is required.';
  END IF;

  IF NOT v_is_service THEN
    IF auth.uid() IS NULL THEN
      RAISE EXCEPTION 'Authentication required.';
    END IF;
    IF NOT (
      public.has_org_permission(p_organization_id, 'staff.manage')
      OR public.has_org_permission(p_organization_id, 'team.manage')
      OR public.has_org_permission(p_organization_id, 'org.manage')
    ) THEN
      RAISE EXCEPTION 'Permission denied for workspace staff reconciliation.';
    END IF;
  END IF;

  -- Step A: Safely link unlinked non-deactivated staff_profiles in this organization
  FOR v_row IN
    SELECT sp.id, sp.email, sp.employment_status
    FROM public.staff_profiles sp
    WHERE sp.organization_id = p_organization_id
      AND sp.auth_user_id IS NULL
      AND sp.employment_status <> 'deactivated'
      AND sp.invite_status <> 'deactivated'
  LOOP
    v_candidate_uid := NULL;

    SELECT om.user_id INTO v_candidate_uid
    FROM public.organization_members om
    JOIN public.user_profiles up ON up.id = om.user_id
    WHERE om.organization_id = p_organization_id
      AND om.membership_status = 'active'
      AND lower(trim(up.email)) = lower(trim(v_row.email))
    LIMIT 1;

    IF v_candidate_uid IS NULL THEN
      SELECT sai.accepted_user_id INTO v_candidate_uid
      FROM public.staff_access_invitations sai
      WHERE sai.organization_id = p_organization_id
        AND sai.staff_id = v_row.id
        AND sai.status = 'accepted'
        AND sai.accepted_user_id IS NOT NULL
      LIMIT 1;
    END IF;

    IF v_candidate_uid IS NOT NULL AND NOT EXISTS (
      SELECT 1
      FROM public.staff_profiles existing_sp
      WHERE existing_sp.organization_id = p_organization_id
        AND existing_sp.auth_user_id = v_candidate_uid
    ) THEN
      UPDATE public.staff_profiles
      SET
        auth_user_id = v_candidate_uid,
        invite_status = 'active',
        password_setup_required = FALSE,
        employment_status = CASE
          WHEN employment_status = 'invited' THEN 'active'
          ELSE employment_status
        END,
        updated_at = NOW()
      WHERE id = v_row.id
        AND organization_id = p_organization_id;
      v_linked_count := v_linked_count + 1;
    END IF;
  END LOOP;

  -- Step B: Optionally create staff_profiles for verified active organization_members missing a row in THIS org
  IF p_include_active_members THEN
    FOR v_member IN
      SELECT
        om.user_id,
        up.email,
        up.full_name,
        COALESCE(r.role_key, 'client_staff') AS role_key
      FROM public.organization_members om
      JOIN public.user_profiles up ON up.id = om.user_id
      LEFT JOIN public.organization_roles r ON r.id = om.role_id
      WHERE om.organization_id = p_organization_id
        AND om.membership_status = 'active'
        AND up.email IS NOT NULL
        AND length(trim(up.email)) >= 3
        AND NOT EXISTS (
          SELECT 1
          FROM public.staff_profiles sp
          WHERE sp.organization_id = p_organization_id
            AND (sp.auth_user_id = om.user_id OR lower(trim(sp.email)) = lower(trim(up.email)))
        )
    LOOP
      v_staff_role := CASE
        WHEN v_member.role_key IN ('org_owner', 'client_owner', 'agency_owner') THEN 'client_owner'
        WHEN v_member.role_key IN ('org_admin', 'client_admin', 'agency_admin') THEN 'client_admin'
        WHEN v_member.role_key IN ('org_manager', 'client_manager', 'team_lead') THEN 'client_manager'
        ELSE 'client_staff'
      END;

      v_first_name := COALESCE(NULLIF(split_part(trim(COALESCE(v_member.full_name, '')), ' ', 1), ''), split_part(lower(trim(v_member.email)), '@', 1), 'Team');
      v_last_name := COALESCE(NULLIF(trim(regexp_replace(trim(COALESCE(v_member.full_name, '')), '^\S+\s*', '')), ''), 'Member');
      v_first_name := left(v_first_name, 80);
      v_last_name := left(v_last_name, 80);

      v_base_username := left(regexp_replace(lower(v_first_name || '.' || v_last_name), '[^a-z0-9._-]+', '', 'g'), 56);
      IF length(v_base_username) < 2 THEN
        v_base_username := 'staff.member';
      END IF;
      v_username := v_base_username;
      v_suffix := 2;
      WHILE EXISTS (
        SELECT 1 FROM public.staff_profiles sp
        WHERE sp.organization_id = p_organization_id
          AND lower(sp.username) = lower(v_username)
      ) LOOP
        v_username := left(v_base_username, 50) || '.' || v_suffix::text;
        v_suffix := v_suffix + 1;
      END LOOP;

      INSERT INTO public.staff_profiles (
        organization_id,
        auth_user_id,
        first_name,
        last_name,
        username,
        email,
        phone,
        department,
        job_title,
        employment_status,
        role_key,
        daily_success_threshold,
        invite_status,
        password_setup_required,
        created_by
      ) VALUES (
        p_organization_id,
        v_member.user_id,
        v_first_name,
        v_last_name,
        v_username,
        lower(trim(v_member.email)),
        '',
        CASE WHEN v_staff_role = 'client_owner' THEN 'Executive' ELSE 'Operations' END,
        CASE
          WHEN v_staff_role = 'client_owner' THEN 'Workspace Owner'
          WHEN v_staff_role = 'client_admin' THEN 'Workspace Admin'
          WHEN v_staff_role = 'client_manager' THEN 'Manager'
          ELSE 'Team Member'
        END,
        'active',
        v_staff_role,
        85.00,
        'active',
        FALSE,
        p_actor_user_id
      )
      ON CONFLICT DO NOTHING;

      v_created_count := v_created_count + 1;
    END LOOP;
  END IF;

  RETURN jsonb_build_object(
    'linkedCount', v_linked_count,
    'createdCount', v_created_count
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.reconcile_org_staff_profiles(UUID, UUID, BOOLEAN) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.reconcile_org_staff_profiles(UUID, UUID, BOOLEAN) TO authenticated, service_role;

-- Safe, idempotent backfill: link any unlinked active org staff_profiles rows to their
-- verified active organization_members in the SAME organization (without touching invited rows
-- lacking an active org membership, and without altering deactivated staff).
DO $$
DECLARE
  v_org RECORD;
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'organizations'
  ) AND EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'staff_profiles'
  ) THEN
    FOR v_org IN SELECT id FROM public.organizations WHERE deleted_at IS NULL LOOP
      PERFORM public.reconcile_org_staff_profiles(v_org.id, NULL, FALSE);
    END LOOP;
  END IF;
END $$;
