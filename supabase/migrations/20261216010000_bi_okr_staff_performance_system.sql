-- =============================================================================
-- DSP SMART — BUSINESS INTELLIGENCE OKR, STAFF EXECUTION & PERFORMANCE SYSTEM
-- Additive, idempotent migration extending public.business_goals & team RBAC.
-- Safe to run multiple times without altering or dropping existing data.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. ADDITIVE EXTENSION TO EXISTING public.business_goals
-- -----------------------------------------------------------------------------
ALTER TABLE public.business_goals
  ADD COLUMN IF NOT EXISTS objective_statement TEXT,
  ADD COLUMN IF NOT EXISTS ai_execution_mode TEXT CHECK (ai_execution_mode IS NULL OR ai_execution_mode IN ('evidence_based', 'forecast')),
  ADD COLUMN IF NOT EXISTS ai_evidence_summary JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS ai_forecast_data JSONB,
  ADD COLUMN IF NOT EXISTS plan_status TEXT NOT NULL DEFAULT 'none' CHECK (plan_status IN ('none', 'draft', 'approved', 'paused')),
  ADD COLUMN IF NOT EXISTS plan_approved_by UUID,
  ADD COLUMN IF NOT EXISTS plan_approved_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS default_daily_success_threshold NUMERIC(5,2) NOT NULL DEFAULT 85.00
    CHECK (default_daily_success_threshold > 0 AND default_daily_success_threshold <= 100);

-- -----------------------------------------------------------------------------
-- 2. MULTI-TENANT STAFF PROFILES (NO PLAINTEXT PASSWORDS STORED HERE)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.staff_profiles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  auth_user_id UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  first_name TEXT NOT NULL CHECK (length(trim(first_name)) BETWEEN 1 AND 80),
  last_name TEXT NOT NULL CHECK (length(trim(last_name)) BETWEEN 1 AND 80),
  username TEXT NOT NULL CHECK (length(trim(username)) BETWEEN 2 AND 80),
  email TEXT NOT NULL CHECK (length(trim(email)) BETWEEN 3 AND 254),
  phone TEXT NOT NULL DEFAULT '',
  department TEXT NOT NULL DEFAULT 'Operations',
  job_title TEXT NOT NULL DEFAULT 'Team Member',
  staff_code TEXT,
  employment_status TEXT NOT NULL DEFAULT 'active' CHECK (employment_status IN ('active', 'invited', 'on_leave', 'deactivated')),
  role_key TEXT NOT NULL DEFAULT 'client_staff' CHECK (role_key IN ('client_owner', 'client_admin', 'client_manager', 'client_staff')),
  manager_staff_id UUID REFERENCES public.staff_profiles(id) ON DELETE SET NULL,
  start_date DATE,
  avatar_url TEXT,
  daily_success_threshold NUMERIC(5,2) NOT NULL DEFAULT 85.00 CHECK (daily_success_threshold > 0 AND daily_success_threshold <= 100),
  invite_status TEXT NOT NULL DEFAULT 'pending' CHECK (invite_status IN ('pending', 'invited', 'active', 'deactivated')),
  last_invited_at TIMESTAMPTZ,
  password_setup_required BOOLEAN NOT NULL DEFAULT TRUE,
  created_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT staff_profiles_id_org_unique UNIQUE (id, organization_id),
  CONSTRAINT staff_profiles_org_email_unique UNIQUE (organization_id, email),
  CONSTRAINT staff_profiles_org_username_unique UNIQUE (organization_id, username)
);

CREATE INDEX IF NOT EXISTS idx_staff_profiles_org_status ON public.staff_profiles (organization_id, employment_status);
CREATE INDEX IF NOT EXISTS idx_staff_profiles_auth_user ON public.staff_profiles (auth_user_id);

-- -----------------------------------------------------------------------------
-- 3. OKR OBJECTIVES, KEY RESULTS, KPIs & ASSIGNMENTS
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.okr_objectives (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  goal_id UUID NOT NULL,
  title TEXT NOT NULL CHECK (length(trim(title)) BETWEEN 2 AND 260),
  description TEXT NOT NULL DEFAULT '',
  timeframe_label TEXT NOT NULL DEFAULT '90 days',
  starts_on DATE,
  due_on DATE,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'at_risk', 'completed', 'paused')),
  ai_generated BOOLEAN NOT NULL DEFAULT FALSE,
  evidence_mode TEXT NOT NULL DEFAULT 'evidence_based' CHECK (evidence_mode IN ('evidence_based', 'forecast')),
  evidence_summary JSONB NOT NULL DEFAULT '{}'::jsonb,
  forecast_assumptions JSONB,
  approved_by UUID,
  approved_at TIMESTAMPTZ,
  created_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT okr_objectives_id_org_unique UNIQUE (id, organization_id),
  CONSTRAINT okr_objectives_org_goal_fk FOREIGN KEY (goal_id, organization_id)
    REFERENCES public.business_goals(id, organization_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_okr_objectives_org_goal ON public.okr_objectives (organization_id, goal_id);

CREATE TABLE IF NOT EXISTS public.okr_key_results (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  goal_id UUID NOT NULL,
  objective_id UUID NOT NULL,
  title TEXT NOT NULL CHECK (length(trim(title)) BETWEEN 2 AND 240),
  description TEXT NOT NULL DEFAULT '',
  baseline_value NUMERIC,
  baseline_status TEXT NOT NULL DEFAULT 'unknown' CHECK (baseline_status IN ('measured', 'unknown', 'forecast')),
  target_value NUMERIC NOT NULL,
  current_value NUMERIC NOT NULL DEFAULT 0,
  unit TEXT NOT NULL DEFAULT 'count',
  measurement_method TEXT NOT NULL DEFAULT '',
  data_source TEXT NOT NULL DEFAULT 'manual',
  reporting_frequency TEXT NOT NULL DEFAULT 'daily' CHECK (reporting_frequency IN ('daily', 'weekly', 'monthly')),
  starts_on DATE,
  due_on DATE,
  owner_staff_id UUID,
  supporting_staff_ids UUID[] NOT NULL DEFAULT ARRAY[]::UUID[],
  progress_percent NUMERIC(6,2) NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'on_track', 'at_risk', 'behind', 'achieved', 'paused')),
  plan_approval_status TEXT NOT NULL DEFAULT 'draft' CHECK (plan_approval_status IN ('draft', 'approved')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT okr_key_results_id_org_unique UNIQUE (id, organization_id),
  CONSTRAINT okr_key_results_obj_fk FOREIGN KEY (objective_id, organization_id)
    REFERENCES public.okr_objectives(id, organization_id) ON DELETE CASCADE,
  CONSTRAINT okr_key_results_owner_fk FOREIGN KEY (owner_staff_id, organization_id)
    REFERENCES public.staff_profiles(id, organization_id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_okr_krs_org_goal ON public.okr_key_results (organization_id, goal_id, objective_id);
CREATE INDEX IF NOT EXISTS idx_okr_krs_owner ON public.okr_key_results (owner_staff_id);

CREATE TABLE IF NOT EXISTS public.okr_kpis (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  goal_id UUID NOT NULL,
  key_result_id UUID NOT NULL,
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 2 AND 180),
  description TEXT NOT NULL DEFAULT '',
  unit TEXT NOT NULL DEFAULT 'count',
  baseline_value NUMERIC,
  baseline_status TEXT NOT NULL DEFAULT 'unknown' CHECK (baseline_status IN ('measured', 'unknown', 'forecast')),
  target_value NUMERIC NOT NULL,
  current_value NUMERIC NOT NULL DEFAULT 0,
  reporting_frequency TEXT NOT NULL DEFAULT 'daily' CHECK (reporting_frequency IN ('daily', 'weekly', 'monthly')),
  owner_staff_id UUID,
  measurement_source_type TEXT NOT NULL DEFAULT 'manual_reported'
    CHECK (measurement_source_type IN ('system_crm', 'system_finance', 'system_ads', 'system_content', 'manual_reported')),
  measurement_query_key TEXT,
  success_threshold NUMERIC NOT NULL DEFAULT 85,
  last_synced_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT okr_kpis_id_org_unique UNIQUE (id, organization_id),
  CONSTRAINT okr_kpis_kr_fk FOREIGN KEY (key_result_id, organization_id)
    REFERENCES public.okr_key_results(id, organization_id) ON DELETE CASCADE,
  CONSTRAINT okr_kpis_owner_fk FOREIGN KEY (owner_staff_id, organization_id)
    REFERENCES public.staff_profiles(id, organization_id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_okr_kpis_org_kr ON public.okr_kpis (organization_id, key_result_id);

CREATE TABLE IF NOT EXISTS public.okr_goal_assignments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  goal_id UUID NOT NULL,
  key_result_id UUID,
  staff_id UUID NOT NULL,
  assignment_role TEXT NOT NULL DEFAULT 'contributor' CHECK (assignment_role IN ('owner', 'contributor', 'reviewer')),
  assigned_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT okr_goal_assignments_unique UNIQUE (organization_id, goal_id, key_result_id, staff_id),
  CONSTRAINT okr_goal_assignments_goal_fk FOREIGN KEY (goal_id, organization_id)
    REFERENCES public.business_goals(id, organization_id) ON DELETE CASCADE,
  CONSTRAINT okr_goal_assignments_staff_fk FOREIGN KEY (staff_id, organization_id)
    REFERENCES public.staff_profiles(id, organization_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_okr_goal_assignments_staff ON public.okr_goal_assignments (organization_id, staff_id);

-- -----------------------------------------------------------------------------
-- 4. DAILY DELIVERABLES, SUCCESS CRITERIA & REPORTING
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.daily_deliverables (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  goal_id UUID NOT NULL,
  objective_id UUID,
  key_result_id UUID,
  kpi_id UUID,
  assigned_staff_id UUID,
  title TEXT NOT NULL CHECK (length(trim(title)) BETWEEN 2 AND 220),
  instructions TEXT NOT NULL DEFAULT '',
  expected_output TEXT NOT NULL DEFAULT '',
  success_criteria JSONB NOT NULL DEFAULT '[]'::jsonb,
  due_date DATE NOT NULL,
  due_time TEXT,
  priority TEXT NOT NULL DEFAULT 'medium' CHECK (priority IN ('low', 'medium', 'high', 'critical')),
  weight_points NUMERIC(6,2) NOT NULL DEFAULT 10.00 CHECK (weight_points > 0 AND weight_points <= 100),
  requires_evidence BOOLEAN NOT NULL DEFAULT FALSE,
  expected_kr_contribution TEXT NOT NULL DEFAULT '',
  plan_status TEXT NOT NULL DEFAULT 'draft' CHECK (plan_status IN ('draft', 'approved', 'archived')),
  execution_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (execution_status IN ('pending', 'completed', 'partially_completed', 'not_completed', 'blocked')),
  review_status TEXT NOT NULL DEFAULT 'unreported'
    CHECK (review_status IN ('unreported', 'submitted_for_review', 'approved', 'returned_for_correction')),
  completion_ratio NUMERIC(4,2) NOT NULL DEFAULT 0.00 CHECK (completion_ratio >= 0 AND completion_ratio <= 1),
  staff_notes TEXT NOT NULL DEFAULT '',
  blocker_reason TEXT NOT NULL DEFAULT '',
  clarification_request TEXT NOT NULL DEFAULT '',
  evidence_items JSONB NOT NULL DEFAULT '[]'::jsonb,
  submitted_by UUID,
  submitted_at TIMESTAMPTZ,
  reviewed_by UUID,
  reviewed_at TIMESTAMPTZ,
  review_feedback TEXT NOT NULL DEFAULT '',
  ai_generated BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT daily_deliverables_id_org_unique UNIQUE (id, organization_id),
  CONSTRAINT daily_deliverables_goal_fk FOREIGN KEY (goal_id, organization_id)
    REFERENCES public.business_goals(id, organization_id) ON DELETE CASCADE,
  CONSTRAINT daily_deliverables_staff_fk FOREIGN KEY (assigned_staff_id, organization_id)
    REFERENCES public.staff_profiles(id, organization_id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_daily_deliverables_org_staff_date
  ON public.daily_deliverables (organization_id, assigned_staff_id, due_date);
CREATE INDEX IF NOT EXISTS idx_daily_deliverables_org_goal
  ON public.daily_deliverables (organization_id, goal_id, due_date);

CREATE TABLE IF NOT EXISTS public.daily_performance_reports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  staff_id UUID NOT NULL,
  report_date DATE NOT NULL,
  expected_threshold NUMERIC(5,2) NOT NULL DEFAULT 85.00,
  total_assigned_weight NUMERIC(8,2) NOT NULL DEFAULT 0,
  reported_score NUMERIC(5,2) NOT NULL DEFAULT 0,
  verified_score NUMERIC(5,2),
  approved_score NUMERIC(5,2),
  deliverables_snapshot JSONB NOT NULL DEFAULT '[]'::jsonb,
  completed_count INT NOT NULL DEFAULT 0,
  partial_count INT NOT NULL DEFAULT 0,
  incomplete_count INT NOT NULL DEFAULT 0,
  blocked_count INT NOT NULL DEFAULT 0,
  summary_notes TEXT NOT NULL DEFAULT '',
  assistance_requested TEXT NOT NULL DEFAULT '',
  evidence_summary JSONB NOT NULL DEFAULT '[]'::jsonb,
  status TEXT NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted', 'approved', 'returned_for_correction', 'superseded')),
  revision_number INT NOT NULL DEFAULT 1,
  previous_report_id UUID REFERENCES public.daily_performance_reports(id) ON DELETE SET NULL,
  submitted_by UUID,
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  reviewed_by UUID,
  reviewed_at TIMESTAMPTZ,
  review_notes TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT daily_performance_reports_staff_fk FOREIGN KEY (staff_id, organization_id)
    REFERENCES public.staff_profiles(id, organization_id) ON DELETE CASCADE
);

-- Enforce only ONE non-superseded active report per staff & date (prevents accidental duplicate scoring)
CREATE UNIQUE INDEX IF NOT EXISTS idx_daily_reports_unique_active
  ON public.daily_performance_reports (organization_id, staff_id, report_date)
  WHERE status <> 'superseded';

CREATE INDEX IF NOT EXISTS idx_daily_reports_org_date
  ON public.daily_performance_reports (organization_id, report_date DESC, status);

CREATE TABLE IF NOT EXISTS public.deliverable_evidence_attachments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  deliverable_id UUID NOT NULL,
  staff_id UUID NOT NULL,
  attachment_type TEXT NOT NULL DEFAULT 'link' CHECK (attachment_type IN ('link', 'note', 'asset', 'metric_snapshot')),
  title TEXT NOT NULL,
  evidence_url TEXT,
  asset_id UUID REFERENCES public.brand_creative_assets(id) ON DELETE SET NULL,
  notes TEXT NOT NULL DEFAULT '',
  submitted_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT deliverable_evidence_deliv_fk FOREIGN KEY (deliverable_id, organization_id)
    REFERENCES public.daily_deliverables(id, organization_id) ON DELETE CASCADE
);

-- -----------------------------------------------------------------------------
-- 5. MANAGEMENT APPRAISALS & HUMAN-GATED SALARY REVIEW SUPPORT
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.performance_appraisals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  staff_id UUID NOT NULL,
  reviewer_user_id UUID,
  period_label TEXT NOT NULL,
  period_start DATE NOT NULL,
  period_end DATE NOT NULL,
  deliverable_completion_rate NUMERIC(5,2) NOT NULL DEFAULT 0,
  avg_daily_reported_score NUMERIC(5,2) NOT NULL DEFAULT 0,
  avg_daily_approved_score NUMERIC(5,2) NOT NULL DEFAULT 0,
  days_meeting_threshold INT NOT NULL DEFAULT 0,
  total_reporting_days INT NOT NULL DEFAULT 0,
  blocked_incidents INT NOT NULL DEFAULT 0,
  kr_contribution_summary JSONB NOT NULL DEFAULT '[]'::jsonb,
  kpi_summary JSONB NOT NULL DEFAULT '[]'::jsonb,
  quality_score NUMERIC(4,2) NOT NULL DEFAULT 0 CHECK (quality_score >= 0 AND quality_score <= 5),
  timeliness_score NUMERIC(4,2) NOT NULL DEFAULT 0 CHECK (timeliness_score >= 0 AND timeliness_score <= 5),
  consistency_score NUMERIC(4,2) NOT NULL DEFAULT 0 CHECK (consistency_score >= 0 AND consistency_score <= 5),
  initiative_score NUMERIC(4,2) NOT NULL DEFAULT 0 CHECK (initiative_score >= 0 AND initiative_score <= 5),
  collaboration_score NUMERIC(4,2) NOT NULL DEFAULT 0 CHECK (collaboration_score >= 0 AND collaboration_score <= 5),
  overall_rating NUMERIC(4,2) NOT NULL DEFAULT 0 CHECK (overall_rating >= 0 AND overall_rating <= 5),
  manager_notes TEXT NOT NULL DEFAULT '',
  recommended_action TEXT NOT NULL DEFAULT 'none' CHECK (recommended_action IN ('none', 'recognition', 'training_support', 'merit_review', 'pip_support')),
  salary_review_status TEXT NOT NULL DEFAULT 'not_applicable' CHECK (salary_review_status IN ('not_applicable', 'recommended_for_review', 'approved_by_human', 'deferred')),
  salary_review_notes TEXT NOT NULL DEFAULT '',
  ai_evidence_summary JSONB,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'shared_with_staff', 'finalized')),
  approved_by UUID,
  approved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT performance_appraisals_staff_fk FOREIGN KEY (staff_id, organization_id)
    REFERENCES public.staff_profiles(id, organization_id) ON DELETE CASCADE,
  CONSTRAINT performance_appraisals_period_valid CHECK (period_end >= period_start)
);

CREATE INDEX IF NOT EXISTS idx_performance_appraisals_org_staff
  ON public.performance_appraisals (organization_id, staff_id, period_end DESC);

-- -----------------------------------------------------------------------------
-- 6. IN-APP NOTIFICATIONS
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.in_app_notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  recipient_user_id UUID REFERENCES public.user_profiles(id) ON DELETE CASCADE,
  staff_id UUID REFERENCES public.staff_profiles(id) ON DELETE CASCADE,
  notification_type TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  entity_type TEXT,
  entity_id TEXT,
  is_read BOOLEAN NOT NULL DEFAULT FALSE,
  read_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_in_app_notifications_recipient
  ON public.in_app_notifications (organization_id, recipient_user_id, is_read, created_at DESC);

-- -----------------------------------------------------------------------------
-- 7. UPDATED-AT TRIGGERS & IMMUTABILITY SAFEGUARDS
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  tbl TEXT;
  tbl_list TEXT[] := ARRAY[
    'staff_profiles',
    'okr_objectives',
    'okr_key_results',
    'okr_kpis',
    'daily_deliverables',
    'daily_performance_reports',
    'performance_appraisals'
  ];
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'set_updated_at') THEN
    FOREACH tbl IN ARRAY tbl_list LOOP
      EXECUTE format('DROP TRIGGER IF EXISTS trg_%I_updated_at ON public.%I;', tbl, tbl);
      EXECUTE format(
        'CREATE TRIGGER trg_%I_updated_at BEFORE UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();',
        tbl, tbl
      );
    END LOOP;
  END IF;
END $$;

-- Prevent staff from silently modifying approved reports or self-modifying approved scores directly in SQL
CREATE OR REPLACE FUNCTION public.guard_approved_performance_records()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;

  IF NOT (
    public.has_org_permission(OLD.organization_id, 'org.manage')
    OR public.has_org_permission(OLD.organization_id, 'approvals.review')
    OR public.has_org_permission(OLD.organization_id, 'okr.review')
  ) THEN
    IF OLD.status IN ('approved', 'superseded') THEN
      RAISE EXCEPTION 'Approved or superseded performance reports cannot be edited by staff.';
    END IF;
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

-- -----------------------------------------------------------------------------
-- 8. ROW LEVEL SECURITY (STRICT MULTI-TENANT + ROLE SCOPING)
-- -----------------------------------------------------------------------------
ALTER TABLE public.staff_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.okr_objectives ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.okr_key_results ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.okr_kpis ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.okr_goal_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.daily_deliverables ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.daily_performance_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.deliverable_evidence_attachments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.performance_appraisals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.in_app_notifications ENABLE ROW LEVEL SECURITY;

-- Staff profiles: org members can read org roster; admins/team.manage can write
DROP POLICY IF EXISTS staff_profiles_select ON public.staff_profiles;
CREATE POLICY staff_profiles_select ON public.staff_profiles
  FOR SELECT TO authenticated
  USING (
    public.can_access_org(organization_id)
    AND (
      auth_user_id = auth.uid()
      OR public.has_org_permission(organization_id, 'team.manage')
      OR public.has_org_permission(organization_id, 'org.manage')
      OR public.has_org_permission(organization_id, 'okr.review')
      OR public.has_org_permission(organization_id, 'reports.read')
    )
  );

DROP POLICY IF EXISTS staff_profiles_write ON public.staff_profiles;
CREATE POLICY staff_profiles_write ON public.staff_profiles
  FOR ALL TO authenticated
  USING (public.has_org_permission(organization_id, 'team.manage') OR public.has_org_permission(organization_id, 'org.manage'))
  WITH CHECK (public.has_org_permission(organization_id, 'team.manage') OR public.has_org_permission(organization_id, 'org.manage'));

-- Objectives / KRs / KPIs / Goal assignments
DROP POLICY IF EXISTS okr_objectives_select ON public.okr_objectives;
CREATE POLICY okr_objectives_select ON public.okr_objectives
  FOR SELECT TO authenticated USING (public.can_access_org(organization_id));
DROP POLICY IF EXISTS okr_objectives_write ON public.okr_objectives;
CREATE POLICY okr_objectives_write ON public.okr_objectives
  FOR ALL TO authenticated
  USING (public.has_org_permission(organization_id, 'org.manage'))
  WITH CHECK (public.has_org_permission(organization_id, 'org.manage'));

DROP POLICY IF EXISTS okr_key_results_select ON public.okr_key_results;
CREATE POLICY okr_key_results_select ON public.okr_key_results
  FOR SELECT TO authenticated USING (public.can_access_org(organization_id));
DROP POLICY IF EXISTS okr_key_results_write ON public.okr_key_results;
CREATE POLICY okr_key_results_write ON public.okr_key_results
  FOR ALL TO authenticated
  USING (public.has_org_permission(organization_id, 'org.manage'))
  WITH CHECK (public.has_org_permission(organization_id, 'org.manage'));

DROP POLICY IF EXISTS okr_kpis_select ON public.okr_kpis;
CREATE POLICY okr_kpis_select ON public.okr_kpis
  FOR SELECT TO authenticated USING (public.can_access_org(organization_id));
DROP POLICY IF EXISTS okr_kpis_write ON public.okr_kpis;
CREATE POLICY okr_kpis_write ON public.okr_kpis
  FOR ALL TO authenticated
  USING (public.has_org_permission(organization_id, 'org.manage'))
  WITH CHECK (public.has_org_permission(organization_id, 'org.manage'));

DROP POLICY IF EXISTS okr_goal_assignments_select ON public.okr_goal_assignments;
CREATE POLICY okr_goal_assignments_select ON public.okr_goal_assignments
  FOR SELECT TO authenticated USING (public.can_access_org(organization_id));
DROP POLICY IF EXISTS okr_goal_assignments_write ON public.okr_goal_assignments;
CREATE POLICY okr_goal_assignments_write ON public.okr_goal_assignments
  FOR ALL TO authenticated
  USING (public.has_org_permission(organization_id, 'org.manage') OR public.has_org_permission(organization_id, 'team.manage'))
  WITH CHECK (public.has_org_permission(organization_id, 'org.manage') OR public.has_org_permission(organization_id, 'team.manage'));

-- Daily Deliverables: managers/admins access org; staff only see/update deliverables assigned to their own staff profile
DROP POLICY IF EXISTS daily_deliverables_select ON public.daily_deliverables;
CREATE POLICY daily_deliverables_select ON public.daily_deliverables
  FOR SELECT TO authenticated
  USING (
    public.has_org_permission(organization_id, 'org.manage')
    OR public.has_org_permission(organization_id, 'okr.review')
    OR public.has_org_permission(organization_id, 'reports.read')
    OR EXISTS (
      SELECT 1 FROM public.staff_profiles sp
      WHERE sp.id = daily_deliverables.assigned_staff_id
        AND sp.organization_id = daily_deliverables.organization_id
        AND sp.auth_user_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS daily_deliverables_admin_write ON public.daily_deliverables;
CREATE POLICY daily_deliverables_admin_write ON public.daily_deliverables
  FOR ALL TO authenticated
  USING (public.has_org_permission(organization_id, 'org.manage') OR public.has_org_permission(organization_id, 'okr.review'))
  WITH CHECK (public.has_org_permission(organization_id, 'org.manage') OR public.has_org_permission(organization_id, 'okr.review'));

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
    )
  )
  WITH CHECK (
    plan_status = 'approved'
    AND EXISTS (
      SELECT 1 FROM public.staff_profiles sp
      WHERE sp.id = daily_deliverables.assigned_staff_id
        AND sp.organization_id = daily_deliverables.organization_id
        AND sp.auth_user_id = auth.uid()
    )
  );

-- Daily Performance Reports: staff read/insert own; managers review all in org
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
    )
  );

DROP POLICY IF EXISTS daily_reports_manager_update ON public.daily_performance_reports;
CREATE POLICY daily_reports_manager_update ON public.daily_performance_reports
  FOR UPDATE TO authenticated
  USING (public.has_org_permission(organization_id, 'org.manage') OR public.has_org_permission(organization_id, 'okr.review'))
  WITH CHECK (public.has_org_permission(organization_id, 'org.manage') OR public.has_org_permission(organization_id, 'okr.review'));

-- Deliverable Evidence Attachments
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
    )
  );

-- Performance Appraisals: managers write; staff can only view shared/finalized appraisals about themselves
DROP POLICY IF EXISTS performance_appraisals_select ON public.performance_appraisals;
CREATE POLICY performance_appraisals_select ON public.performance_appraisals
  FOR SELECT TO authenticated
  USING (
    public.has_org_permission(organization_id, 'org.manage')
    OR public.has_org_permission(organization_id, 'approvals.review')
    OR (
      status IN ('shared_with_staff', 'finalized')
      AND EXISTS (
        SELECT 1 FROM public.staff_profiles sp
        WHERE sp.id = performance_appraisals.staff_id
          AND sp.organization_id = performance_appraisals.organization_id
          AND sp.auth_user_id = auth.uid()
      )
    )
  );

DROP POLICY IF EXISTS performance_appraisals_write ON public.performance_appraisals;
CREATE POLICY performance_appraisals_write ON public.performance_appraisals
  FOR ALL TO authenticated
  USING (public.has_org_permission(organization_id, 'org.manage') OR public.has_org_permission(organization_id, 'approvals.review'))
  WITH CHECK (public.has_org_permission(organization_id, 'org.manage') OR public.has_org_permission(organization_id, 'approvals.review'));

-- In-App Notifications
DROP POLICY IF EXISTS in_app_notifications_select ON public.in_app_notifications;
CREATE POLICY in_app_notifications_select ON public.in_app_notifications
  FOR SELECT TO authenticated
  USING (
    public.can_access_org(organization_id)
    AND (
      recipient_user_id = auth.uid()
      OR public.has_org_permission(organization_id, 'org.manage')
    )
  );

DROP POLICY IF EXISTS in_app_notifications_update ON public.in_app_notifications;
CREATE POLICY in_app_notifications_update ON public.in_app_notifications
  FOR UPDATE TO authenticated
  USING (recipient_user_id = auth.uid() AND public.can_access_org(organization_id))
  WITH CHECK (recipient_user_id = auth.uid() AND public.can_access_org(organization_id));

-- Least-privilege grants (revoke anon/public, grant scoped ops to authenticated)
REVOKE ALL ON public.staff_profiles FROM anon, PUBLIC;
REVOKE ALL ON public.okr_objectives FROM anon, PUBLIC;
REVOKE ALL ON public.okr_key_results FROM anon, PUBLIC;
REVOKE ALL ON public.okr_kpis FROM anon, PUBLIC;
REVOKE ALL ON public.okr_goal_assignments FROM anon, PUBLIC;
REVOKE ALL ON public.daily_deliverables FROM anon, PUBLIC;
REVOKE ALL ON public.daily_performance_reports FROM anon, PUBLIC;
REVOKE ALL ON public.deliverable_evidence_attachments FROM anon, PUBLIC;
REVOKE ALL ON public.performance_appraisals FROM anon, PUBLIC;
REVOKE ALL ON public.in_app_notifications FROM anon, PUBLIC;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.staff_profiles TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.okr_objectives TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.okr_key_results TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.okr_kpis TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.okr_goal_assignments TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.daily_deliverables TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.daily_performance_reports TO authenticated;
GRANT SELECT, INSERT ON public.deliverable_evidence_attachments TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.performance_appraisals TO authenticated;
GRANT SELECT, UPDATE ON public.in_app_notifications TO authenticated;
