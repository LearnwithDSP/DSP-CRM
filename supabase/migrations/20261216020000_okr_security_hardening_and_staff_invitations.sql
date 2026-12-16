-- =============================================================================
-- DSP SMART — OKR SECURITY HARDENING, SALARY APPROVAL GOVERNANCE,
-- RELATIONAL INTEGRITY & STAFF ACCESS INVITATIONS
-- Additive, non-destructive, idempotent migration.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. ADDITIVE COMPOSITE UNIQUENESS KEYS FOR SAME-ORG FOREIGN KEYS
-- -----------------------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'okr_objectives_id_goal_org_unique'
      AND conrelid = 'public.okr_objectives'::regclass
  ) THEN
    ALTER TABLE public.okr_objectives
      ADD CONSTRAINT okr_objectives_id_goal_org_unique UNIQUE (id, goal_id, organization_id);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'okr_key_results_id_goal_org_unique'
      AND conrelid = 'public.okr_key_results'::regclass
  ) THEN
    ALTER TABLE public.okr_key_results
      ADD CONSTRAINT okr_key_results_id_goal_org_unique UNIQUE (id, goal_id, organization_id);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'daily_performance_reports_id_org_unique'
      AND conrelid = 'public.daily_performance_reports'::regclass
  ) THEN
    ALTER TABLE public.daily_performance_reports
      ADD CONSTRAINT daily_performance_reports_id_org_unique UNIQUE (id, organization_id);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'performance_appraisals_id_org_unique'
      AND conrelid = 'public.performance_appraisals'::regclass
  ) THEN
    ALTER TABLE public.performance_appraisals
      ADD CONSTRAINT performance_appraisals_id_org_unique UNIQUE (id, organization_id);
  END IF;
END $$;

-- -----------------------------------------------------------------------------
-- 2. SAFE, PRE-CHECKED COMPOSITE SAME-ORG FOREIGN KEY HARDENING
-- -----------------------------------------------------------------------------
DO $$
BEGIN
  -- okr_key_results -> business_goals(id, organization_id)
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'okr_key_results_goal_org_fk' AND conrelid = 'public.okr_key_results'::regclass
  ) AND NOT EXISTS (
    SELECT 1 FROM public.okr_key_results kr
    WHERE NOT EXISTS (
      SELECT 1 FROM public.business_goals g WHERE g.id = kr.goal_id AND g.organization_id = kr.organization_id
    )
  ) THEN
    ALTER TABLE public.okr_key_results
      ADD CONSTRAINT okr_key_results_goal_org_fk
      FOREIGN KEY (goal_id, organization_id) REFERENCES public.business_goals(id, organization_id) ON DELETE CASCADE;
  END IF;

  -- okr_key_results -> okr_objectives(id, goal_id, organization_id)
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'okr_key_results_obj_goal_org_fk' AND conrelid = 'public.okr_key_results'::regclass
  ) AND NOT EXISTS (
    SELECT 1 FROM public.okr_key_results kr
    WHERE NOT EXISTS (
      SELECT 1 FROM public.okr_objectives o
      WHERE o.id = kr.objective_id AND o.goal_id = kr.goal_id AND o.organization_id = kr.organization_id
    )
  ) THEN
    ALTER TABLE public.okr_key_results
      ADD CONSTRAINT okr_key_results_obj_goal_org_fk
      FOREIGN KEY (objective_id, goal_id, organization_id) REFERENCES public.okr_objectives(id, goal_id, organization_id) ON DELETE CASCADE;
  END IF;

  -- okr_kpis -> business_goals(id, organization_id)
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'okr_kpis_goal_org_fk' AND conrelid = 'public.okr_kpis'::regclass
  ) AND NOT EXISTS (
    SELECT 1 FROM public.okr_kpis k
    WHERE NOT EXISTS (
      SELECT 1 FROM public.business_goals g WHERE g.id = k.goal_id AND g.organization_id = k.organization_id
    )
  ) THEN
    ALTER TABLE public.okr_kpis
      ADD CONSTRAINT okr_kpis_goal_org_fk
      FOREIGN KEY (goal_id, organization_id) REFERENCES public.business_goals(id, organization_id) ON DELETE CASCADE;
  END IF;

  -- okr_kpis -> okr_key_results(id, goal_id, organization_id)
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'okr_kpis_kr_goal_org_fk' AND conrelid = 'public.okr_kpis'::regclass
  ) AND NOT EXISTS (
    SELECT 1 FROM public.okr_kpis k
    WHERE NOT EXISTS (
      SELECT 1 FROM public.okr_key_results kr
      WHERE kr.id = k.key_result_id AND kr.goal_id = k.goal_id AND kr.organization_id = k.organization_id
    )
  ) THEN
    ALTER TABLE public.okr_kpis
      ADD CONSTRAINT okr_kpis_kr_goal_org_fk
      FOREIGN KEY (key_result_id, goal_id, organization_id) REFERENCES public.okr_key_results(id, goal_id, organization_id) ON DELETE CASCADE;
  END IF;

  -- okr_goal_assignments -> okr_key_results(id, organization_id)
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'okr_goal_assignments_kr_org_fk' AND conrelid = 'public.okr_goal_assignments'::regclass
  ) AND NOT EXISTS (
    SELECT 1 FROM public.okr_goal_assignments a
    WHERE a.key_result_id IS NOT NULL
      AND NOT EXISTS (
        SELECT 1 FROM public.okr_key_results kr
        WHERE kr.id = a.key_result_id AND kr.organization_id = a.organization_id
      )
  ) THEN
    ALTER TABLE public.okr_goal_assignments
      ADD CONSTRAINT okr_goal_assignments_kr_org_fk
      FOREIGN KEY (key_result_id, organization_id) REFERENCES public.okr_key_results(id, organization_id) ON DELETE CASCADE;
  END IF;

  -- daily_deliverables -> objective / key_result / kpi same-org FKs
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'daily_deliverables_obj_org_fk' AND conrelid = 'public.daily_deliverables'::regclass
  ) AND NOT EXISTS (
    SELECT 1 FROM public.daily_deliverables d
    WHERE d.objective_id IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM public.okr_objectives o WHERE o.id = d.objective_id AND o.organization_id = d.organization_id)
  ) THEN
    ALTER TABLE public.daily_deliverables
      ADD CONSTRAINT daily_deliverables_obj_org_fk
      FOREIGN KEY (objective_id, organization_id) REFERENCES public.okr_objectives(id, organization_id) ON DELETE SET NULL;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'daily_deliverables_kr_org_fk' AND conrelid = 'public.daily_deliverables'::regclass
  ) AND NOT EXISTS (
    SELECT 1 FROM public.daily_deliverables d
    WHERE d.key_result_id IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM public.okr_key_results kr WHERE kr.id = d.key_result_id AND kr.organization_id = d.organization_id)
  ) THEN
    ALTER TABLE public.daily_deliverables
      ADD CONSTRAINT daily_deliverables_kr_org_fk
      FOREIGN KEY (key_result_id, organization_id) REFERENCES public.okr_key_results(id, organization_id) ON DELETE SET NULL;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'daily_deliverables_kpi_org_fk' AND conrelid = 'public.daily_deliverables'::regclass
  ) AND NOT EXISTS (
    SELECT 1 FROM public.daily_deliverables d
    WHERE d.kpi_id IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM public.okr_kpis k WHERE k.id = d.kpi_id AND k.organization_id = d.organization_id)
  ) THEN
    ALTER TABLE public.daily_deliverables
      ADD CONSTRAINT daily_deliverables_kpi_org_fk
      FOREIGN KEY (kpi_id, organization_id) REFERENCES public.okr_kpis(id, organization_id) ON DELETE SET NULL;
  END IF;

  -- deliverable_evidence_attachments -> staff_profiles(id, organization_id)
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'deliverable_evidence_staff_org_fk' AND conrelid = 'public.deliverable_evidence_attachments'::regclass
  ) AND NOT EXISTS (
    SELECT 1 FROM public.deliverable_evidence_attachments e
    WHERE NOT EXISTS (SELECT 1 FROM public.staff_profiles sp WHERE sp.id = e.staff_id AND sp.organization_id = e.organization_id)
  ) THEN
    ALTER TABLE public.deliverable_evidence_attachments
      ADD CONSTRAINT deliverable_evidence_staff_org_fk
      FOREIGN KEY (staff_id, organization_id) REFERENCES public.staff_profiles(id, organization_id) ON DELETE CASCADE;
  END IF;

  -- staff_profiles.manager_staff_id same-org composite FK
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'staff_profiles_manager_org_fk' AND conrelid = 'public.staff_profiles'::regclass
  ) AND NOT EXISTS (
    SELECT 1 FROM public.staff_profiles sp
    WHERE sp.manager_staff_id IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM public.staff_profiles mgr WHERE mgr.id = sp.manager_staff_id AND mgr.organization_id = sp.organization_id)
  ) THEN
    ALTER TABLE public.staff_profiles
      ADD CONSTRAINT staff_profiles_manager_org_fk
      FOREIGN KEY (manager_staff_id, organization_id) REFERENCES public.staff_profiles(id, organization_id) ON DELETE SET NULL;
  END IF;

  -- daily_performance_reports.previous_report_id same-org composite FK
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'daily_reports_previous_org_fk' AND conrelid = 'public.daily_performance_reports'::regclass
  ) AND NOT EXISTS (
    SELECT 1 FROM public.daily_performance_reports r
    WHERE r.previous_report_id IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM public.daily_performance_reports prev WHERE prev.id = r.previous_report_id AND prev.organization_id = r.organization_id)
  ) THEN
    ALTER TABLE public.daily_performance_reports
      ADD CONSTRAINT daily_reports_previous_org_fk
      FOREIGN KEY (previous_report_id, organization_id) REFERENCES public.daily_performance_reports(id, organization_id) ON DELETE SET NULL;
  END IF;
END $$;

-- -----------------------------------------------------------------------------
-- 3. IMMUTABLE HUMAN SALARY APPROVAL LOG TABLE
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.appraisal_salary_approvals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  appraisal_id UUID NOT NULL,
  staff_id UUID NOT NULL,
  decision TEXT NOT NULL CHECK (decision IN ('approved', 'rejected', 'deferred')),
  decided_by UUID NOT NULL REFERENCES public.user_profiles(id) ON DELETE RESTRICT,
  decided_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  notes TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT appraisal_salary_approvals_appraisal_fk
    FOREIGN KEY (appraisal_id, organization_id)
    REFERENCES public.performance_appraisals(id, organization_id) ON DELETE CASCADE,
  CONSTRAINT appraisal_salary_approvals_staff_fk
    FOREIGN KEY (staff_id, organization_id)
    REFERENCES public.staff_profiles(id, organization_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_appraisal_salary_approvals_org_appraisal
  ON public.appraisal_salary_approvals (organization_id, appraisal_id, decided_at DESC);

ALTER TABLE public.appraisal_salary_approvals ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS appraisal_salary_approvals_select ON public.appraisal_salary_approvals;
CREATE POLICY appraisal_salary_approvals_select ON public.appraisal_salary_approvals
  FOR SELECT TO authenticated
  USING (
    public.has_org_permission(organization_id, 'salary.approve')
    OR public.has_org_permission(organization_id, 'appraisal.manage')
    OR public.has_org_permission(organization_id, 'org.manage')
  );

DROP POLICY IF EXISTS appraisal_salary_approvals_insert ON public.appraisal_salary_approvals;
CREATE POLICY appraisal_salary_approvals_insert ON public.appraisal_salary_approvals
  FOR INSERT TO authenticated
  WITH CHECK (
    decided_by = auth.uid()
    AND public.has_org_permission(organization_id, 'salary.approve')
    AND NOT EXISTS (
      SELECT 1 FROM public.staff_profiles sp
      WHERE sp.id = appraisal_salary_approvals.staff_id
        AND sp.organization_id = appraisal_salary_approvals.organization_id
        AND sp.auth_user_id = auth.uid()
    )
  );

REVOKE ALL ON public.appraisal_salary_approvals FROM anon, PUBLIC;
GRANT SELECT, INSERT ON public.appraisal_salary_approvals TO authenticated;

-- -----------------------------------------------------------------------------
-- 4. UNIQUE STAFF ACCESS INVITATIONS TABLE (HASHED TOKENS ONLY, ONE-TIME USE)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.staff_access_invitations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  staff_id UUID NOT NULL,
  email TEXT NOT NULL CHECK (length(trim(email)) BETWEEN 3 AND 254),
  token_hash TEXT NOT NULL UNIQUE CHECK (token_hash ~ '^[a-f0-9]{64}$'),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'revoked', 'expired')),
  expires_at TIMESTAMPTZ NOT NULL,
  accepted_at TIMESTAMPTZ,
  accepted_by_user_id UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  revoked_at TIMESTAMPTZ,
  revoked_by UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  created_by UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  last_generated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT staff_access_invitations_staff_fk
    FOREIGN KEY (staff_id, organization_id)
    REFERENCES public.staff_profiles(id, organization_id) ON DELETE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_staff_access_invitations_one_pending
  ON public.staff_access_invitations (organization_id, staff_id)
  WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS idx_staff_access_invitations_lookup
  ON public.staff_access_invitations (token_hash, status);

CREATE INDEX IF NOT EXISTS idx_staff_access_invitations_staff_history
  ON public.staff_access_invitations (organization_id, staff_id, created_at DESC);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'set_updated_at') THEN
    DROP TRIGGER IF EXISTS trg_staff_access_invitations_updated_at ON public.staff_access_invitations;
    CREATE TRIGGER trg_staff_access_invitations_updated_at
      BEFORE UPDATE ON public.staff_access_invitations
      FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
  END IF;
END $$;

ALTER TABLE public.staff_access_invitations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS staff_access_invitations_admin_all ON public.staff_access_invitations;
CREATE POLICY staff_access_invitations_admin_all ON public.staff_access_invitations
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

REVOKE ALL ON public.staff_access_invitations FROM anon, PUBLIC;
GRANT SELECT, INSERT, UPDATE ON public.staff_access_invitations TO authenticated;

-- -----------------------------------------------------------------------------
-- 5. SEED salary.approve PERMISSION FOR OWNER ROLES ONLY
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  v_owner_role RECORD;
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'role_catalog_templates') THEN
    UPDATE public.role_catalog_templates
    SET default_permissions = ARRAY(
      SELECT DISTINCT perm
      FROM unnest(COALESCE(default_permissions, ARRAY[]::TEXT[]) || ARRAY['salary.approve']) AS perm
    )
    WHERE role_key = 'org_owner';
  END IF;

  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'organization_roles') THEN
    FOR v_owner_role IN
      SELECT id, organization_id
      FROM public.organization_roles
      WHERE role_key IN ('org_owner', 'client_owner', 'agency_owner')
    LOOP
      INSERT INTO public.organization_permissions (organization_id, role_id, permission_key)
      VALUES (v_owner_role.organization_id, v_owner_role.id, 'salary.approve')
      ON CONFLICT (role_id, permission_key) DO NOTHING;
    END LOOP;
  END IF;
END $$;

-- -----------------------------------------------------------------------------
-- 6. HARDENED PERFORMANCE & APPRAISAL IMMUTABILITY TRIGGERS
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.guard_approved_performance_records()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_jwt_role TEXT := COALESCE(current_setting('request.jwt.claim.role', true), '');
  v_is_trusted_service BOOLEAN := (
    (v_jwt_role = 'service_role' OR current_user IN ('service_role', 'supabase_admin'))
    AND COALESCE(current_setting('app.trusted_okr_mutation', true), '') = 'on'
  );
  v_is_verified_service_role BOOLEAN := (
    v_jwt_role = 'service_role' OR current_user IN ('service_role', 'supabase_admin')
  );
BEGIN
  -- Approved and superseded daily reports are permanently immutable
  IF OLD.status IN ('approved', 'superseded') THEN
    RAISE EXCEPTION 'Approved or superseded performance reports cannot be modified.';
  END IF;

  -- Allow explicit trusted SECURITY DEFINER RPCs or verified backend service_role client
  IF v_is_trusted_service OR v_is_verified_service_role THEN
    RETURN NEW;
  END IF;

  -- Standard callers must have a verified auth.uid() AND active reviewer permission
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Unauthenticated performance report modifications are prohibited.';
  END IF;

  IF NOT (
    public.has_org_permission(OLD.organization_id, 'org.manage')
    OR public.has_org_permission(OLD.organization_id, 'approvals.review')
    OR public.has_org_permission(OLD.organization_id, 'okr.review')
  ) THEN
    IF NEW.approved_score IS DISTINCT FROM OLD.approved_score
       OR NEW.verified_score IS DISTINCT FROM OLD.verified_score
       OR NEW.reviewed_by IS DISTINCT FROM OLD.reviewed_by
       OR NEW.status IN ('approved', 'returned_for_correction') THEN
      RAISE EXCEPTION 'Only authorized managers or administrators can approve or score reports.';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_daily_reports ON public.daily_performance_reports;
CREATE TRIGGER trg_guard_daily_reports
  BEFORE UPDATE ON public.daily_performance_reports
  FOR EACH ROW EXECUTE FUNCTION public.guard_approved_performance_records();

CREATE OR REPLACE FUNCTION public.guard_finalized_appraisals()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_jwt_role TEXT := COALESCE(current_setting('request.jwt.claim.role', true), '');
  v_is_verified_service_role BOOLEAN := (
    v_jwt_role = 'service_role' OR current_user IN ('service_role', 'supabase_admin')
  );
  v_trusted_salary_rpc BOOLEAN := COALESCE(current_setting('app.trusted_salary_approval', true), '') = 'on';
  v_staff_auth_user UUID;
BEGIN
  IF OLD.status = 'finalized' THEN
    RAISE EXCEPTION 'Finalized appraisals are locked and cannot be edited.';
  END IF;

  IF NOT v_trusted_salary_rpc THEN
    IF (NEW.salary_review_status = 'approved_by_human' AND OLD.salary_review_status IS DISTINCT FROM 'approved_by_human')
       OR (NEW.approved_by IS DISTINCT FROM OLD.approved_by AND NEW.salary_review_status = 'approved_by_human') THEN
      IF NOT v_is_verified_service_role THEN
        IF auth.uid() IS NULL OR NOT public.has_org_permission(OLD.organization_id, 'salary.approve') THEN
          RAISE EXCEPTION 'Explicit salary.approve permission is required for salary approval.';
        END IF;
        SELECT auth_user_id INTO v_staff_auth_user
        FROM public.staff_profiles
        WHERE id = OLD.staff_id AND organization_id = OLD.organization_id;
        IF v_staff_auth_user = auth.uid() THEN
          RAISE EXCEPTION 'Self-approval of salary decisions is prohibited.';
        END IF;
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_finalized_appraisals ON public.performance_appraisals;
CREATE TRIGGER trg_guard_finalized_appraisals
  BEFORE UPDATE ON public.performance_appraisals
  FOR EACH ROW EXECUTE FUNCTION public.guard_finalized_appraisals();

-- -----------------------------------------------------------------------------
-- 7. ATOMIC SERVER-SIDE TRANSACTIONAL RPCS
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.provision_staff_member_tx(
  p_organization_id UUID,
  p_auth_user_id UUID,
  p_first_name TEXT,
  p_last_name TEXT,
  p_username TEXT,
  p_email TEXT,
  p_phone TEXT DEFAULT '',
  p_department TEXT DEFAULT 'Operations',
  p_job_title TEXT DEFAULT 'Team Member',
  p_staff_code TEXT DEFAULT NULL,
  p_employment_status TEXT DEFAULT 'active',
  p_role_key TEXT DEFAULT 'client_staff',
  p_manager_staff_id UUID DEFAULT NULL,
  p_start_date DATE DEFAULT NULL,
  p_daily_success_threshold NUMERIC DEFAULT 85,
  p_invite_status TEXT DEFAULT 'pending',
  p_created_by UUID DEFAULT NULL
)
RETURNS public.staff_profiles
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role_id UUID;
  v_initials TEXT;
  v_existing public.staff_profiles%ROWTYPE;
  v_created public.staff_profiles%ROWTYPE;
  v_clean_email TEXT := lower(trim(COALESCE(p_email, '')));
  v_clean_username TEXT := lower(trim(COALESCE(p_username, '')));
BEGIN
  IF p_organization_id IS NULL OR p_auth_user_id IS NULL THEN
    RAISE EXCEPTION 'organization_id and auth_user_id are required.';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext(p_organization_id::TEXT || ':' || v_clean_email));

  SELECT * INTO v_existing
  FROM public.staff_profiles
  WHERE organization_id = p_organization_id
    AND lower(email) = v_clean_email
  LIMIT 1;

  IF FOUND THEN
    RETURN v_existing;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.staff_profiles
    WHERE organization_id = p_organization_id
      AND lower(username) = v_clean_username
  ) THEN
    RAISE EXCEPTION 'Username "%" is already in use in this workspace.', v_clean_username;
  END IF;

  v_initials := upper(substr(trim(p_first_name), 1, 1) || substr(trim(p_last_name), 1, 1));
  IF length(v_initials) = 0 THEN v_initials := 'ST'; END IF;

  INSERT INTO public.user_profiles (id, email, full_name, avatar_initials, status)
  VALUES (
    p_auth_user_id,
    v_clean_email,
    trim(p_first_name || ' ' || p_last_name),
    v_initials,
    'active'
  )
  ON CONFLICT (id) DO UPDATE SET
    email = EXCLUDED.email,
    full_name = EXCLUDED.full_name,
    updated_at = NOW();

  SELECT id INTO v_role_id
  FROM public.organization_roles
  WHERE organization_id = p_organization_id
    AND role_key = p_role_key
  LIMIT 1;

  IF v_role_id IS NULL THEN
    SELECT id INTO v_role_id
    FROM public.organization_roles
    WHERE organization_id = p_organization_id
      AND role_key = CASE p_role_key
        WHEN 'client_owner' THEN 'org_owner'
        WHEN 'client_admin' THEN 'org_admin'
        WHEN 'client_manager' THEN 'org_manager'
        ELSE 'org_staff'
      END
    LIMIT 1;
  END IF;

  IF v_role_id IS NULL THEN
    RAISE EXCEPTION 'Organization role "%" is not configured for this workspace.', p_role_key;
  END IF;

  INSERT INTO public.organization_members (
    organization_id, user_id, role_id, membership_status, joined_at
  )
  VALUES (
    p_organization_id, p_auth_user_id, v_role_id, 'active', NOW()
  )
  ON CONFLICT (organization_id, user_id) DO UPDATE SET
    role_id = EXCLUDED.role_id,
    membership_status = 'active',
    updated_at = NOW();

  INSERT INTO public.staff_profiles (
    organization_id, auth_user_id, first_name, last_name, username, email, phone,
    department, job_title, staff_code, employment_status, role_key, manager_staff_id,
    start_date, daily_success_threshold, invite_status, last_invited_at,
    password_setup_required, created_by
  )
  VALUES (
    p_organization_id, p_auth_user_id, trim(p_first_name), trim(p_last_name),
    v_clean_username, v_clean_email, COALESCE(trim(p_phone), ''),
    COALESCE(NULLIF(trim(p_department), ''), 'Operations'),
    COALESCE(NULLIF(trim(p_job_title), ''), 'Team Member'),
    NULLIF(trim(COALESCE(p_staff_code, '')), ''),
    p_employment_status, p_role_key, p_manager_staff_id, p_start_date,
    p_daily_success_threshold, p_invite_status,
    CASE WHEN p_invite_status = 'invited' THEN NOW() ELSE NULL END,
    TRUE, p_created_by
  )
  RETURNING * INTO v_created;

  RETURN v_created;
END;
$$;

CREATE OR REPLACE FUNCTION public.supersede_returned_daily_report(
  p_organization_id UUID,
  p_report_id UUID
)
RETURNS public.daily_performance_reports
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_updated public.daily_performance_reports%ROWTYPE;
BEGIN
  PERFORM set_config('app.trusted_okr_mutation', 'on', TRUE);

  UPDATE public.daily_performance_reports
  SET status = 'superseded',
      updated_at = NOW()
  WHERE id = p_report_id
    AND organization_id = p_organization_id
    AND status = 'returned_for_correction'
  RETURNING * INTO v_updated;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Only reports returned for correction can be superseded.';
  END IF;

  RETURN v_updated;
END;
$$;

CREATE OR REPLACE FUNCTION public.approve_appraisal_salary_tx(
  p_organization_id UUID,
  p_appraisal_id UUID,
  p_decided_by UUID,
  p_decision TEXT,
  p_notes TEXT DEFAULT ''
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_appraisal public.performance_appraisals%ROWTYPE;
  v_staff public.staff_profiles%ROWTYPE;
  v_approval public.appraisal_salary_approvals%ROWTYPE;
  v_next_salary_status TEXT;
BEGIN
  IF p_decision NOT IN ('approved', 'rejected', 'deferred') THEN
    RAISE EXCEPTION 'Invalid salary decision.';
  END IF;

  SELECT * INTO v_appraisal
  FROM public.performance_appraisals
  WHERE id = p_appraisal_id
    AND organization_id = p_organization_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Appraisal not found in workspace.';
  END IF;

  IF v_appraisal.status = 'finalized' THEN
    RAISE EXCEPTION 'Finalized appraisals cannot receive new salary approval changes.';
  END IF;

  SELECT * INTO v_staff
  FROM public.staff_profiles
  WHERE id = v_appraisal.staff_id
    AND organization_id = p_organization_id;

  IF FOUND AND v_staff.auth_user_id = p_decided_by THEN
    RAISE EXCEPTION 'Self-approval of salary decisions is prohibited.';
  END IF;

  v_next_salary_status := CASE p_decision
    WHEN 'approved' THEN 'approved_by_human'
    WHEN 'rejected' THEN 'not_applicable'
    ELSE 'deferred'
  END;

  PERFORM set_config('app.trusted_salary_approval', 'on', TRUE);

  INSERT INTO public.appraisal_salary_approvals (
    organization_id, appraisal_id, staff_id, decision, decided_by, decided_at, notes
  )
  VALUES (
    p_organization_id, p_appraisal_id, v_appraisal.staff_id, p_decision,
    p_decided_by, NOW(), COALESCE(trim(p_notes), '')
  )
  RETURNING * INTO v_approval;

  UPDATE public.performance_appraisals
  SET salary_review_status = v_next_salary_status,
      salary_review_notes = COALESCE(NULLIF(trim(p_notes), ''), salary_review_notes),
      approved_by = CASE WHEN p_decision = 'approved' THEN p_decided_by ELSE approved_by END,
      approved_at = CASE WHEN p_decision = 'approved' THEN NOW() ELSE approved_at END,
      updated_at = NOW()
  WHERE id = p_appraisal_id
    AND organization_id = p_organization_id
  RETURNING * INTO v_appraisal;

  RETURN jsonb_build_object(
    'appraisal', to_jsonb(v_appraisal),
    'approval', to_jsonb(v_approval)
  );
END;
$$;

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

  IF v_staff.employment_status = 'deactivated' THEN
    RAISE EXCEPTION 'This staff profile has been deactivated for this workspace.';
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

-- -----------------------------------------------------------------------------
-- 8. HARDEN EXISTING RLS POLICIES AGAINST DEACTIVATED ORG STAFF
-- -----------------------------------------------------------------------------
DROP POLICY IF EXISTS staff_profiles_select ON public.staff_profiles;
CREATE POLICY staff_profiles_select ON public.staff_profiles
  FOR SELECT TO authenticated
  USING (
    public.can_access_org(organization_id)
    AND (
      (auth_user_id = auth.uid() AND employment_status <> 'deactivated')
      OR public.has_org_permission(organization_id, 'team.manage')
      OR public.has_org_permission(organization_id, 'org.manage')
      OR public.has_org_permission(organization_id, 'okr.review')
      OR public.has_org_permission(organization_id, 'reports.read')
    )
  );

DROP POLICY IF EXISTS daily_deliverables_select ON public.daily_deliverables;
CREATE POLICY daily_deliverables_select ON public.daily_deliverables
  FOR SELECT TO authenticated
  USING (
    public.has_org_permission(organization_id, 'org.manage')
    OR public.has_org_permission(organization_id, 'okr.review')
    OR public.has_org_permission(organization_id, 'reports.read')
    OR (
      plan_status = 'approved'
      AND EXISTS (
        SELECT 1 FROM public.staff_profiles sp
        WHERE sp.id = daily_deliverables.assigned_staff_id
          AND sp.organization_id = daily_deliverables.organization_id
          AND sp.auth_user_id = auth.uid()
          AND sp.employment_status <> 'deactivated'
          AND public.can_access_org(sp.organization_id)
      )
    )
  );

DROP POLICY IF EXISTS daily_deliverables_staff_update ON public.daily_deliverables;
CREATE POLICY daily_deliverables_staff_update ON public.daily_deliverables
  FOR UPDATE TO authenticated
  USING (
    plan_status = 'approved'
    AND EXISTS (
      SELECT 1 FROM public.staff_profiles sp
      WHERE sp.id = daily_deliverables.assigned_staff_id
        AND sp.organization_id = daily_deliverables.organization_id
        AND sp.auth_user_id = auth.uid()
        AND sp.employment_status <> 'deactivated'
        AND public.can_access_org(sp.organization_id)
    )
  )
  WITH CHECK (
    plan_status = 'approved'
    AND EXISTS (
      SELECT 1 FROM public.staff_profiles sp
      WHERE sp.id = daily_deliverables.assigned_staff_id
        AND sp.organization_id = daily_deliverables.organization_id
        AND sp.auth_user_id = auth.uid()
        AND sp.employment_status <> 'deactivated'
        AND public.can_access_org(sp.organization_id)
    )
  );

DROP POLICY IF EXISTS daily_reports_select ON public.daily_performance_reports;
CREATE POLICY daily_reports_select ON public.daily_performance_reports
  FOR SELECT TO authenticated
  USING (
    public.has_org_permission(organization_id, 'org.manage')
    OR public.has_org_permission(organization_id, 'okr.review')
    OR public.has_org_permission(organization_id, 'reports.read')
    OR EXISTS (
      SELECT 1 FROM public.staff_profiles sp
      WHERE sp.id = daily_performance_reports.staff_id
        AND sp.organization_id = daily_performance_reports.organization_id
        AND sp.auth_user_id = auth.uid()
        AND sp.employment_status <> 'deactivated'
        AND public.can_access_org(sp.organization_id)
    )
  );

DROP POLICY IF EXISTS daily_reports_insert ON public.daily_performance_reports;
CREATE POLICY daily_reports_insert ON public.daily_performance_reports
  FOR INSERT TO authenticated
  WITH CHECK (
    public.has_org_permission(organization_id, 'org.manage')
    OR EXISTS (
      SELECT 1 FROM public.staff_profiles sp
      WHERE sp.id = daily_performance_reports.staff_id
        AND sp.organization_id = daily_performance_reports.organization_id
        AND sp.auth_user_id = auth.uid()
        AND sp.employment_status <> 'deactivated'
        AND public.can_access_org(sp.organization_id)
    )
  );

DROP POLICY IF EXISTS deliverable_evidence_select ON public.deliverable_evidence_attachments;
CREATE POLICY deliverable_evidence_select ON public.deliverable_evidence_attachments
  FOR SELECT TO authenticated
  USING (
    public.has_org_permission(organization_id, 'org.manage')
    OR public.has_org_permission(organization_id, 'okr.review')
    OR EXISTS (
      SELECT 1 FROM public.staff_profiles sp
      WHERE sp.id = deliverable_evidence_attachments.staff_id
        AND sp.organization_id = deliverable_evidence_attachments.organization_id
        AND sp.auth_user_id = auth.uid()
        AND sp.employment_status <> 'deactivated'
        AND public.can_access_org(sp.organization_id)
    )
  );

DROP POLICY IF EXISTS deliverable_evidence_insert ON public.deliverable_evidence_attachments;
CREATE POLICY deliverable_evidence_insert ON public.deliverable_evidence_attachments
  FOR INSERT TO authenticated
  WITH CHECK (
    public.has_org_permission(organization_id, 'org.manage')
    OR EXISTS (
      SELECT 1 FROM public.staff_profiles sp
      WHERE sp.id = deliverable_evidence_attachments.staff_id
        AND sp.organization_id = deliverable_evidence_attachments.organization_id
        AND sp.auth_user_id = auth.uid()
        AND sp.employment_status <> 'deactivated'
        AND public.can_access_org(sp.organization_id)
    )
  );

DROP POLICY IF EXISTS performance_appraisals_select ON public.performance_appraisals;
CREATE POLICY performance_appraisals_select ON public.performance_appraisals
  FOR SELECT TO authenticated
  USING (
    public.has_org_permission(organization_id, 'org.manage')
    OR public.has_org_permission(organization_id, 'appraisal.manage')
    OR public.has_org_permission(organization_id, 'approvals.review')
    OR (
      status IN ('shared_with_staff', 'finalized')
      AND EXISTS (
        SELECT 1 FROM public.staff_profiles sp
        WHERE sp.id = performance_appraisals.staff_id
          AND sp.organization_id = performance_appraisals.organization_id
          AND sp.auth_user_id = auth.uid()
          AND sp.employment_status <> 'deactivated'
          AND public.can_access_org(sp.organization_id)
      )
    )
  );
