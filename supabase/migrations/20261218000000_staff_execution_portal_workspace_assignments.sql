-- =============================================================================
-- DSP SMART — STAFF EXECUTION PORTAL, WORKSPACE ASSIGNMENTS & ACCESS CONTROL
-- Additive, idempotent migration. Safe to run in Supabase SQL Editor.
-- Preserves all existing tables, data, RLS policies, and Auth accounts.
-- Never drops tables or weakens tenant isolation.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. EXTEND public.staff_profiles SAFELY (suspended status + profile preferences)
-- -----------------------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'staff_profiles'
  ) THEN
    -- Add profile & preference columns safely
    ALTER TABLE public.staff_profiles
      ADD COLUMN IF NOT EXISTS bio TEXT NOT NULL DEFAULT '',
      ADD COLUMN IF NOT EXISTS timezone TEXT NOT NULL DEFAULT 'Africa/Lagos',
      ADD COLUMN IF NOT EXISTS notification_preferences JSONB NOT NULL DEFAULT '{"tasks":true,"deliverables":true,"reviews":true}'::jsonb,
      ADD COLUMN IF NOT EXISTS last_active_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS suspended_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS suspended_reason TEXT;

    -- Safely widen employment_status CHECK constraint to include 'suspended'
    ALTER TABLE public.staff_profiles
      DROP CONSTRAINT IF EXISTS staff_profiles_employment_status_check;
    ALTER TABLE public.staff_profiles
      ADD CONSTRAINT staff_profiles_employment_status_check
      CHECK (employment_status IN ('active', 'invited', 'on_leave', 'suspended', 'deactivated'));

    -- Safely widen invite_status CHECK constraint to include 'revoked' / 'expired'
    ALTER TABLE public.staff_profiles
      DROP CONSTRAINT IF EXISTS staff_profiles_invite_status_check;
    ALTER TABLE public.staff_profiles
      ADD CONSTRAINT staff_profiles_invite_status_check
      CHECK (invite_status IN ('pending', 'invited', 'active', 'expired', 'revoked', 'deactivated'));
  END IF;
END $$;

-- -----------------------------------------------------------------------------
-- 2. STAFF WORKSPACE & MODULE ASSIGNMENTS (ASSIGNMENT-DRIVEN ACCESS CONTROL)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.staff_workspace_assignments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  staff_id UUID NOT NULL,
  project_id UUID REFERENCES public.dsp_projects(id) ON DELETE SET NULL,
  module_key TEXT NOT NULL CHECK (
    module_key IN (
      'content', 'crm', 'engagement', 'marketing', 'ads', 'inbox',
      'automation', 'reports', 'intelligence', 'students',
      'programmatic', 'finance', 'contracts'
    )
  ),
  access_level TEXT NOT NULL DEFAULT 'contributor' CHECK (
    access_level IN ('viewer', 'contributor', 'operator', 'manager')
  ),
  capabilities TEXT[] NOT NULL DEFAULT ARRAY['view']::TEXT[],
  status TEXT NOT NULL DEFAULT 'active' CHECK (
    status IN ('active', 'suspended', 'revoked')
  ),
  starts_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ,
  notes TEXT NOT NULL DEFAULT '',
  assigned_by UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  revoked_by UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT staff_workspace_assignments_id_org_unique UNIQUE (id, organization_id),
  CONSTRAINT staff_workspace_assignments_staff_fk
    FOREIGN KEY (staff_id, organization_id)
    REFERENCES public.staff_profiles(id, organization_id) ON DELETE CASCADE
);

-- Ensure columns exist if table was created earlier with a subset
ALTER TABLE public.staff_workspace_assignments
  ADD COLUMN IF NOT EXISTS project_id UUID REFERENCES public.dsp_projects(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS access_level TEXT NOT NULL DEFAULT 'contributor',
  ADD COLUMN IF NOT EXISTS capabilities TEXT[] NOT NULL DEFAULT ARRAY['view']::TEXT[],
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'active',
  ADD COLUMN IF NOT EXISTS starts_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS notes TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS assigned_by UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS revoked_by UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS revoked_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

CREATE INDEX IF NOT EXISTS idx_staff_ws_assign_org_staff_status
  ON public.staff_workspace_assignments (organization_id, staff_id, status);
CREATE INDEX IF NOT EXISTS idx_staff_ws_assign_org_module
  ON public.staff_workspace_assignments (organization_id, module_key, status);
CREATE INDEX IF NOT EXISTS idx_staff_ws_assign_project
  ON public.staff_workspace_assignments (project_id)
  WHERE project_id IS NOT NULL;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'set_updated_at') THEN
    DROP TRIGGER IF EXISTS trg_staff_ws_assignments_updated_at ON public.staff_workspace_assignments;
    CREATE TRIGGER trg_staff_ws_assignments_updated_at
      BEFORE UPDATE ON public.staff_workspace_assignments
      FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
  END IF;
END $$;

ALTER TABLE public.staff_workspace_assignments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS staff_ws_assignments_select ON public.staff_workspace_assignments;
CREATE POLICY staff_ws_assignments_select ON public.staff_workspace_assignments
  FOR SELECT TO authenticated
  USING (
    public.can_access_org(organization_id)
    AND (
      public.has_org_permission(organization_id, 'staff.manage')
      OR public.has_org_permission(organization_id, 'team.manage')
      OR public.has_org_permission(organization_id, 'org.manage')
      OR public.has_org_permission(organization_id, 'okr.review')
      OR (
        status = 'active'
        AND starts_at <= NOW()
        AND (expires_at IS NULL OR expires_at > NOW())
        AND EXISTS (
          SELECT 1 FROM public.staff_profiles sp
          WHERE sp.id = staff_workspace_assignments.staff_id
            AND sp.organization_id = staff_workspace_assignments.organization_id
            AND sp.auth_user_id = auth.uid()
            AND sp.employment_status NOT IN ('deactivated', 'suspended')
        )
      )
    )
  );

DROP POLICY IF EXISTS staff_ws_assignments_admin_write ON public.staff_workspace_assignments;
CREATE POLICY staff_ws_assignments_admin_write ON public.staff_workspace_assignments
  FOR ALL TO authenticated
  USING (
    public.has_org_permission(organization_id, 'staff.manage')
    OR public.has_org_permission(organization_id, 'team.manage')
    OR public.has_org_permission(organization_id, 'org.manage')
  )
  WITH CHECK (
    public.has_org_permission(organization_id, 'staff.manage')
    OR public.has_org_permission(organization_id, 'team.manage')
    OR public.has_org_permission(organization_id, 'org.manage')
  );

REVOKE ALL ON public.staff_workspace_assignments FROM anon, PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.staff_workspace_assignments TO authenticated;

-- -----------------------------------------------------------------------------
-- 3. EXTEND EXISTING tasks_and_approvals, daily_deliverables & content_posts
--    (NO DUPLICATE MODULES — LINKS REAL EXISTING TABLES CLEANLY)
-- -----------------------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'tasks_and_approvals') THEN
    ALTER TABLE public.tasks_and_approvals
      ADD COLUMN IF NOT EXISTS project_id UUID REFERENCES public.dsp_projects(id) ON DELETE SET NULL,
      ADD COLUMN IF NOT EXISTS module_key TEXT,
      ADD COLUMN IF NOT EXISTS assigned_staff_id UUID,
      ADD COLUMN IF NOT EXISTS linked_deliverable_id UUID,
      ADD COLUMN IF NOT EXISTS evidence_items JSONB NOT NULL DEFAULT '[]'::jsonb,
      ADD COLUMN IF NOT EXISTS staff_notes TEXT NOT NULL DEFAULT '',
      ADD COLUMN IF NOT EXISTS review_feedback TEXT NOT NULL DEFAULT '',
      ADD COLUMN IF NOT EXISTS review_status TEXT NOT NULL DEFAULT 'not_submitted',
      ADD COLUMN IF NOT EXISTS submitted_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS task_comments JSONB NOT NULL DEFAULT '[]'::jsonb,
      ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

    -- Safely widen status check to include 'ready_for_review' and 'changes_requested'
    ALTER TABLE public.tasks_and_approvals
      DROP CONSTRAINT IF EXISTS tasks_and_approvals_status_check;
    ALTER TABLE public.tasks_and_approvals
      ADD CONSTRAINT tasks_and_approvals_status_check
      CHECK (status IN ('pending', 'in_progress', 'ready_for_review', 'changes_requested', 'approved', 'rejected', 'completed'));
  END IF;

  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'daily_deliverables') THEN
    ALTER TABLE public.daily_deliverables
      ADD COLUMN IF NOT EXISTS project_id UUID REFERENCES public.dsp_projects(id) ON DELETE SET NULL,
      ADD COLUMN IF NOT EXISTS module_key TEXT,
      ADD COLUMN IF NOT EXISTS workspace_assignment_id UUID REFERENCES public.staff_workspace_assignments(id) ON DELETE SET NULL,
      ADD COLUMN IF NOT EXISTS linked_task_id UUID,
      ADD COLUMN IF NOT EXISTS linked_entity_type TEXT,
      ADD COLUMN IF NOT EXISTS linked_entity_id TEXT,
      ADD COLUMN IF NOT EXISTS resubmission_count INT NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS history_log JSONB NOT NULL DEFAULT '[]'::jsonb;
  END IF;

  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'content_posts') THEN
    ALTER TABLE public.content_posts
      ADD COLUMN IF NOT EXISTS project_id UUID REFERENCES public.dsp_projects(id) ON DELETE SET NULL,
      ADD COLUMN IF NOT EXISTS created_by_staff_id UUID,
      ADD COLUMN IF NOT EXISTS submitted_for_review_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS submitted_by_user_id UUID,
      ADD COLUMN IF NOT EXISTS review_feedback TEXT NOT NULL DEFAULT '';
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_tasks_org_assigned_staff
  ON public.tasks_and_approvals (organization_id, assigned_staff_id, status)
  WHERE assigned_staff_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_daily_deliv_org_module
  ON public.daily_deliverables (organization_id, module_key)
  WHERE module_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_content_posts_org_project
  ON public.content_posts (organization_id, project_id)
  WHERE project_id IS NOT NULL;

-- -----------------------------------------------------------------------------
-- 4. SAFE INVITATION RE-REQUEST QUEUE (ZERO ACCOUNT ENUMERATION)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.staff_invitation_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID REFERENCES public.organizations(id) ON DELETE CASCADE,
  staff_id UUID,
  email TEXT NOT NULL CHECK (length(trim(email)) BETWEEN 3 AND 254),
  reason TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'fulfilled', 'dismissed')),
  ip_hash TEXT,
  handled_by UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  handled_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_staff_invite_requests_org_status
  ON public.staff_invitation_requests (organization_id, status, created_at DESC);

ALTER TABLE public.staff_invitation_requests ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS staff_invite_requests_admin_all ON public.staff_invitation_requests;
CREATE POLICY staff_invite_requests_admin_all ON public.staff_invitation_requests
  FOR ALL TO authenticated
  USING (
    organization_id IS NOT NULL
    AND (
      public.has_org_permission(organization_id, 'staff.manage')
      OR public.has_org_permission(organization_id, 'team.manage')
      OR public.has_org_permission(organization_id, 'org.manage')
    )
  )
  WITH CHECK (
    organization_id IS NOT NULL
    AND (
      public.has_org_permission(organization_id, 'staff.manage')
      OR public.has_org_permission(organization_id, 'team.manage')
      OR public.has_org_permission(organization_id, 'org.manage')
    )
  );

REVOKE ALL ON public.staff_invitation_requests FROM anon, PUBLIC;
GRANT SELECT, UPDATE ON public.staff_invitation_requests TO authenticated;

-- -----------------------------------------------------------------------------
-- 5. IMMUTABLE STAFF EXECUTION ACTIVITY LOGS
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.staff_activity_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  staff_id UUID,
  actor_user_id UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  module_key TEXT,
  project_id UUID REFERENCES public.dsp_projects(id) ON DELETE SET NULL,
  entity_type TEXT,
  entity_id TEXT,
  summary TEXT NOT NULL DEFAULT '',
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_staff_activity_logs_org_staff
  ON public.staff_activity_logs (organization_id, staff_id, created_at DESC);

ALTER TABLE public.staff_activity_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS staff_activity_logs_select ON public.staff_activity_logs;
CREATE POLICY staff_activity_logs_select ON public.staff_activity_logs
  FOR SELECT TO authenticated
  USING (
    public.can_access_org(organization_id)
    AND (
      public.has_org_permission(organization_id, 'staff.manage')
      OR public.has_org_permission(organization_id, 'team.manage')
      OR public.has_org_permission(organization_id, 'org.manage')
      OR public.has_org_permission(organization_id, 'okr.review')
      OR EXISTS (
        SELECT 1 FROM public.staff_profiles sp
        WHERE sp.id = staff_activity_logs.staff_id
          AND sp.organization_id = staff_activity_logs.organization_id
          AND sp.auth_user_id = auth.uid()
          AND sp.employment_status NOT IN ('deactivated', 'suspended')
      )
    )
  );

DROP POLICY IF EXISTS staff_activity_logs_insert ON public.staff_activity_logs;
CREATE POLICY staff_activity_logs_insert ON public.staff_activity_logs
  FOR INSERT TO authenticated
  WITH CHECK (
    public.can_access_org(organization_id)
    AND actor_user_id = auth.uid()
  );

REVOKE ALL ON public.staff_activity_logs FROM anon, PUBLIC;
GRANT SELECT, INSERT ON public.staff_activity_logs TO authenticated;

-- -----------------------------------------------------------------------------
-- 6. HARDEN public.has_org_permission TO DENY BOTH 'deactivated' & 'suspended'
--    AND GRANT ACTIVE ASSIGNMENT-BASED MODULE PERMISSIONS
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
            AND sp.employment_status IN ('deactivated', 'suspended')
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
            AND sp.employment_status IN ('deactivated', 'suspended')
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
          OR (
            perm_key NOT IN ('org.manage', 'team.manage', 'billing.manage', 'staff.manage', 'salary.approve', 'integrations.write')
            AND EXISTS (
              SELECT 1
              FROM public.staff_workspace_assignments swa
              JOIN public.staff_profiles sp ON sp.id = swa.staff_id AND sp.organization_id = swa.organization_id
              WHERE swa.organization_id = target_org_id
                AND sp.auth_user_id = auth.uid()
                AND sp.employment_status NOT IN ('deactivated', 'suspended')
                AND swa.status = 'active'
                AND swa.starts_at <= NOW()
                AND (swa.expires_at IS NULL OR swa.expires_at > NOW())
                AND (
                  (swa.module_key = split_part(perm_key, '.', 1) AND split_part(perm_key, '.', 2) = 'read')
                  OR (
                    swa.module_key = split_part(perm_key, '.', 1)
                    AND split_part(perm_key, '.', 2) = 'write'
                    AND swa.access_level IN ('contributor', 'operator', 'manager')
                    AND (
                      'create' = ANY(swa.capabilities)
                      OR 'edit' = ANY(swa.capabilities)
                      OR 'submit_for_review' = ANY(swa.capabilities)
                      OR 'reply' = ANY(swa.capabilities)
                      OR 'manage' = ANY(swa.capabilities)
                    )
                  )
                )
            )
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

REVOKE ALL ON FUNCTION public.has_org_permission(uuid, text) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.has_org_permission(uuid, text) TO authenticated, service_role;

-- Update consume_staff_access_invitation to block 'suspended' staff too
CREATE OR REPLACE FUNCTION public.consume_staff_access_invitation(
  p_token_hash TEXT,
  p_user_id UUID,
  p_user_email TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_invite public.staff_access_invitations%ROWTYPE;
  v_staff public.staff_profiles%ROWTYPE;
  v_role_id UUID;
  v_initials TEXT;
  v_clean_email TEXT := lower(trim(COALESCE(p_user_email, '')));
BEGIN
  IF NULLIF(trim(COALESCE(p_token_hash, '')), '') IS NULL OR p_user_id IS NULL OR v_clean_email = '' THEN
    RAISE EXCEPTION 'Valid token, authenticated user ID, and verified email are required.';
  END IF;

  SELECT * INTO v_invite
  FROM public.staff_access_invitations
  WHERE token_hash = p_token_hash
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Staff access link is invalid.';
  END IF;

  IF v_invite.status <> 'pending' THEN
    RAISE EXCEPTION 'This staff access link has already been %.', v_invite.status;
  END IF;

  IF v_invite.expires_at <= NOW() THEN
    UPDATE public.staff_access_invitations
    SET status = 'expired', updated_at = NOW()
    WHERE id = v_invite.id;
    RAISE EXCEPTION 'This staff access link has expired.';
  END IF;

  SELECT * INTO v_staff
  FROM public.staff_profiles
  WHERE id = v_invite.staff_id
    AND organization_id = v_invite.organization_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Associated staff profile was not found.';
  END IF;

  IF v_staff.employment_status IN ('deactivated', 'suspended') THEN
    RAISE EXCEPTION 'This staff profile has been % for this workspace.', v_staff.employment_status;
  END IF;

  IF lower(trim(v_invite.email)) <> v_clean_email OR lower(trim(v_staff.email)) <> v_clean_email THEN
    RAISE EXCEPTION 'Signed-in account email does not match the invited staff email.';
  END IF;

  v_initials := upper(substr(trim(v_staff.first_name), 1, 1) || substr(trim(v_staff.last_name), 1, 1));
  IF length(v_initials) = 0 THEN v_initials := 'ST'; END IF;

  INSERT INTO public.user_profiles (id, email, full_name, avatar_initials, status)
  VALUES (
    p_user_id,
    v_clean_email,
    trim(v_staff.first_name || ' ' || v_staff.last_name),
    v_initials,
    'active'
  )
  ON CONFLICT (id) DO UPDATE SET
    email = EXCLUDED.email,
    full_name = EXCLUDED.full_name,
    updated_at = NOW();

  SELECT id INTO v_role_id
  FROM public.organization_roles
  WHERE organization_id = v_invite.organization_id
    AND role_key = v_staff.role_key
  LIMIT 1;

  IF v_role_id IS NULL THEN
    SELECT id INTO v_role_id
    FROM public.organization_roles
    WHERE organization_id = v_invite.organization_id
      AND role_key = CASE v_staff.role_key
        WHEN 'client_owner' THEN 'org_owner'
        WHEN 'client_admin' THEN 'org_admin'
        WHEN 'client_manager' THEN 'org_manager'
        ELSE 'org_staff'
      END
    LIMIT 1;
  END IF;

  IF v_role_id IS NULL THEN
    RAISE EXCEPTION 'Workspace role configuration is incomplete.';
  END IF;

  INSERT INTO public.organization_members (
    organization_id, user_id, role_id, membership_status, joined_at
  )
  VALUES (
    v_invite.organization_id, p_user_id, v_role_id, 'active', NOW()
  )
  ON CONFLICT (organization_id, user_id) DO UPDATE SET
    role_id = EXCLUDED.role_id,
    membership_status = 'active',
    joined_at = COALESCE(public.organization_members.joined_at, NOW()),
    updated_at = NOW();

  UPDATE public.staff_profiles
  SET auth_user_id = p_user_id,
      employment_status = CASE WHEN employment_status = 'invited' THEN 'active' ELSE employment_status END,
      invite_status = 'active',
      password_setup_required = FALSE,
      last_active_at = NOW(),
      updated_at = NOW()
  WHERE id = v_staff.id
    AND organization_id = v_invite.organization_id;

  UPDATE public.staff_access_invitations
  SET status = 'accepted',
      accepted_at = NOW(),
      accepted_by_user_id = p_user_id,
      updated_at = NOW()
  WHERE id = v_invite.id;

  RETURN jsonb_build_object(
    'accepted', TRUE,
    'organization_id', v_invite.organization_id,
    'staff_id', v_staff.id,
    'role_key', v_staff.role_key
  );
END;
$$;

REVOKE ALL ON FUNCTION public.consume_staff_access_invitation(TEXT, UUID, TEXT) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.consume_staff_access_invitation(TEXT, UUID, TEXT) TO service_role;
