-- =============================================================================
-- DSP CRM — INTELLIGENT AUTOMATION CENTRE & EXECUTION ENGINE MIGRATION
-- Self-contained, additive, idempotent migration. Safe to run in Supabase SQL Editor.
-- Creates base tables if absent AND adds any missing columns via ALTER TABLE ...
-- ADD COLUMN IF NOT EXISTS so pre-existing partial/legacy tables upgrade cleanly.
-- =============================================================================

DO $$
BEGIN
  IF to_regclass('public.organizations') IS NULL OR to_regclass('public.user_profiles') IS NULL THEN
    RAISE EXCEPTION 'Missing core DSP SMART tables (public.organizations / public.user_profiles). Verify you selected the DSP SMART Supabase project, or run the earlier core schema migrations (starting with 20261210000000_dsp_smart_core_multi_tenant.sql) first.';
  END IF;
END $$;

-- -----------------------------------------------------------------------------
-- 1. WORKFLOWS (BASE + EXTENDED COLUMNS)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.workflows (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'lead_management',
  trigger_event TEXT NOT NULL,
  definition JSONB NOT NULL DEFAULT '{}'::jsonb,
  version INT NOT NULL DEFAULT 1,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  execution_count INT NOT NULL DEFAULT 0,
  last_run_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.workflows
  ADD COLUMN IF NOT EXISTS category TEXT NOT NULL DEFAULT 'lead_management',
  ADD COLUMN IF NOT EXISTS trigger_event TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS definition JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS version INT NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS execution_count INT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS last_run_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS description TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'draft',
  ADD COLUMN IF NOT EXISTS active_version_id UUID,
  ADD COLUMN IF NOT EXISTS source_type TEXT NOT NULL DEFAULT 'manual',
  ADD COLUMN IF NOT EXISTS created_by UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.workflows'::regclass AND conname = 'workflows_status_check'
  ) THEN
    ALTER TABLE public.workflows
      ADD CONSTRAINT workflows_status_check
      CHECK (status IN ('draft', 'pending_approval', 'active', 'paused', 'archived', 'failed'));
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.workflows'::regclass AND conname = 'workflows_source_type_check'
  ) THEN
    ALTER TABLE public.workflows
      ADD CONSTRAINT workflows_source_type_check
      CHECK (source_type IN ('manual', 'paddy_copilot', 'template'));
  END IF;
END $$;

-- Sync legacy workflows status with existing is_active flag where still default 'draft'
UPDATE public.workflows
SET status = CASE WHEN is_active THEN 'active' ELSE 'paused' END
WHERE status = 'draft' AND (execution_count > 0 OR is_active = TRUE);

CREATE INDEX IF NOT EXISTS idx_workflows_org_active
  ON public.workflows (organization_id, is_active, trigger_event);

-- -----------------------------------------------------------------------------
-- 2. IMMUTABLE WORKFLOW VERSIONS
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.workflow_versions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  workflow_id UUID NOT NULL REFERENCES public.workflows(id) ON DELETE CASCADE,
  version_number INT NOT NULL DEFAULT 1 CHECK (version_number >= 1),
  definition JSONB NOT NULL DEFAULT '{}'::jsonb,
  trigger_event TEXT NOT NULL DEFAULT '',
  trigger_config JSONB NOT NULL DEFAULT '{}'::jsonb,
  change_summary TEXT NOT NULL DEFAULT '',
  is_published BOOLEAN NOT NULL DEFAULT FALSE,
  created_by UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  approved_by UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  approved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (workflow_id, version_number)
);

ALTER TABLE public.workflow_versions
  ADD COLUMN IF NOT EXISTS organization_id UUID REFERENCES public.organizations(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS workflow_id UUID REFERENCES public.workflows(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS version_number INT NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS definition JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS trigger_event TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS trigger_config JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS change_summary TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS is_published BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS created_by UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS approved_by UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS approved_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'workflow_versions' AND column_name = 'version'
  ) THEN
    EXECUTE 'UPDATE public.workflow_versions SET version_number = COALESCE(version, 1) WHERE version_number = 1 AND version IS NOT NULL';
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_workflow_versions_org_wf
  ON public.workflow_versions (organization_id, workflow_id, version_number DESC);

-- -----------------------------------------------------------------------------
-- 3. WORKFLOW EVENTS (CANONICAL TENANT EVENT OUTBOX)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.workflow_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL,
  entity_type TEXT NOT NULL DEFAULT '',
  entity_id TEXT NOT NULL DEFAULT '',
  idempotency_key TEXT NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  depth INT NOT NULL DEFAULT 0,
  root_event_id UUID,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processed', 'ignored', 'failed')),
  error_message TEXT,
  processed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (organization_id, idempotency_key)
);

ALTER TABLE public.workflow_events
  ADD COLUMN IF NOT EXISTS event_type TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS entity_type TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS entity_id TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS idempotency_key TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS depth INT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS root_event_id UUID,
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS error_message TEXT,
  ADD COLUMN IF NOT EXISTS processed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

CREATE INDEX IF NOT EXISTS idx_workflow_events_org_status
  ON public.workflow_events (organization_id, status, created_at DESC);

-- -----------------------------------------------------------------------------
-- 4. WORKFLOW EXECUTION LOGS (BASE + EXTENDED STATE & TRACE)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.workflow_execution_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  workflow_id UUID NOT NULL REFERENCES public.workflows(id) ON DELETE CASCADE,
  idempotency_key TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'succeeded', 'failed', 'cancelled')),
  error_message TEXT,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  finished_at TIMESTAMPTZ,
  UNIQUE (workflow_id, idempotency_key)
);

ALTER TABLE public.workflow_execution_logs
  ADD COLUMN IF NOT EXISTS idempotency_key TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'queued',
  ADD COLUMN IF NOT EXISTS error_message TEXT,
  ADD COLUMN IF NOT EXISTS started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ADD COLUMN IF NOT EXISTS finished_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS workflow_version_id UUID REFERENCES public.workflow_versions(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS event_id UUID REFERENCES public.workflow_events(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS trigger_event TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS trigger_payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS context_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS current_step_id TEXT,
  ADD COLUMN IF NOT EXISTS next_run_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS attempt_count INT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS approval_status TEXT NOT NULL DEFAULT 'not_required',
  ADD COLUMN IF NOT EXISTS paused_reason TEXT,
  ADD COLUMN IF NOT EXISTS duration_ms INT,
  ADD COLUMN IF NOT EXISTS dry_run BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS parent_execution_id UUID REFERENCES public.workflow_execution_logs(id) ON DELETE SET NULL;

DO $$
DECLARE
  cname TEXT;
BEGIN
  SELECT c.conname INTO cname
  FROM pg_constraint c
  WHERE c.conrelid = 'public.workflow_execution_logs'::regclass
    AND c.contype = 'c'
    AND pg_get_constraintdef(c.oid) ILIKE '%status%'
    AND pg_get_constraintdef(c.oid) NOT ILIKE '%approval_status%'
  LIMIT 1;
  IF cname IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.workflow_execution_logs DROP CONSTRAINT %I', cname);
  END IF;
  ALTER TABLE public.workflow_execution_logs
    ADD CONSTRAINT workflow_execution_logs_status_check
    CHECK (status IN ('queued', 'running', 'waiting_delay', 'waiting_approval', 'succeeded', 'failed', 'cancelled', 'dead_lettered'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE INDEX IF NOT EXISTS idx_workflow_exec_org_started
  ON public.workflow_execution_logs (organization_id, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_workflow_exec_wf_started
  ON public.workflow_execution_logs (workflow_id, started_at DESC);

-- -----------------------------------------------------------------------------
-- 5. WORKFLOW EXECUTION STEPS (STEP-BY-STEP TRACE)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.workflow_execution_steps (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  execution_id UUID NOT NULL REFERENCES public.workflow_execution_logs(id) ON DELETE CASCADE,
  workflow_id UUID NOT NULL REFERENCES public.workflows(id) ON DELETE CASCADE,
  step_id TEXT NOT NULL,
  step_type TEXT NOT NULL,
  step_label TEXT NOT NULL DEFAULT '',
  sequence_index INT NOT NULL DEFAULT 0,
  status TEXT NOT NULL CHECK (status IN ('pending', 'running', 'waiting_delay', 'waiting_approval', 'succeeded', 'skipped', 'failed', 'cancelled')),
  input_payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  output_payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  error_message TEXT,
  idempotency_key TEXT NOT NULL,
  attempt_count INT NOT NULL DEFAULT 0,
  max_attempts INT NOT NULL DEFAULT 3,
  duration_ms INT,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  finished_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (execution_id, step_id, sequence_index)
);

ALTER TABLE public.workflow_execution_steps
  ADD COLUMN IF NOT EXISTS step_id TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS step_type TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS step_label TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS sequence_index INT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS input_payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS output_payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS error_message TEXT,
  ADD COLUMN IF NOT EXISTS idempotency_key TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS attempt_count INT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS max_attempts INT NOT NULL DEFAULT 3,
  ADD COLUMN IF NOT EXISTS duration_ms INT,
  ADD COLUMN IF NOT EXISTS started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ADD COLUMN IF NOT EXISTS finished_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

CREATE INDEX IF NOT EXISTS idx_workflow_steps_exec
  ON public.workflow_execution_steps (organization_id, execution_id, sequence_index ASC);

-- -----------------------------------------------------------------------------
-- 6. WORKFLOW JOBS (DURABLE DELAY, RETRY & LEASE-LOCKED EXECUTION QUEUE)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.workflow_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  execution_id UUID NOT NULL REFERENCES public.workflow_execution_logs(id) ON DELETE CASCADE,
  workflow_id UUID NOT NULL REFERENCES public.workflows(id) ON DELETE CASCADE,
  workflow_version_id UUID REFERENCES public.workflow_versions(id) ON DELETE SET NULL,
  step_id TEXT,
  job_type TEXT NOT NULL CHECK (job_type IN ('execute_execution', 'resume_step', 'scheduled_trigger', 'retry_step')),
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'locked', 'completed', 'failed', 'cancelled', 'dead_lettered')),
  run_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  locked_at TIMESTAMPTZ,
  lock_token TEXT,
  lease_expires_at TIMESTAMPTZ,
  attempts INT NOT NULL DEFAULT 0,
  max_attempts INT NOT NULL DEFAULT 4,
  last_error TEXT,
  idempotency_key TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (organization_id, idempotency_key)
);

ALTER TABLE public.workflow_jobs
  ADD COLUMN IF NOT EXISTS workflow_version_id UUID REFERENCES public.workflow_versions(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS step_id TEXT,
  ADD COLUMN IF NOT EXISTS job_type TEXT NOT NULL DEFAULT 'execute_execution',
  ADD COLUMN IF NOT EXISTS payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'queued',
  ADD COLUMN IF NOT EXISTS run_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ADD COLUMN IF NOT EXISTS locked_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS lock_token TEXT,
  ADD COLUMN IF NOT EXISTS lease_expires_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS attempts INT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS max_attempts INT NOT NULL DEFAULT 4,
  ADD COLUMN IF NOT EXISTS last_error TEXT,
  ADD COLUMN IF NOT EXISTS idempotency_key TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

CREATE INDEX IF NOT EXISTS idx_workflow_jobs_due
  ON public.workflow_jobs (status, run_at ASC)
  WHERE status IN ('queued', 'locked');

-- -----------------------------------------------------------------------------
-- 7. WORKFLOW APPROVALS (HUMAN APPROVAL GATES & PADDY DRAFT REVIEWS)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.workflow_approvals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  workflow_id UUID NOT NULL REFERENCES public.workflows(id) ON DELETE CASCADE,
  execution_id UUID REFERENCES public.workflow_execution_logs(id) ON DELETE CASCADE,
  step_id TEXT,
  approval_type TEXT NOT NULL CHECK (approval_type IN ('step_execution', 'workflow_activation')),
  title TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  proposed_payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'expired')),
  requested_by UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  reviewed_by UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  review_notes TEXT,
  expires_at TIMESTAMPTZ,
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.workflow_approvals
  ADD COLUMN IF NOT EXISTS execution_id UUID REFERENCES public.workflow_execution_logs(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS step_id TEXT,
  ADD COLUMN IF NOT EXISTS approval_type TEXT NOT NULL DEFAULT 'step_execution',
  ADD COLUMN IF NOT EXISTS title TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS summary TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS proposed_payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS requested_by UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS reviewed_by UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS review_notes TEXT,
  ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

CREATE INDEX IF NOT EXISTS idx_workflow_approvals_org_status
  ON public.workflow_approvals (organization_id, status, created_at DESC);

-- -----------------------------------------------------------------------------
-- 8. WORKFLOW SCHEDULES (DURABLE ORG-TIMEZONE RECURRING TRIGGERS)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.workflow_schedules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  workflow_id UUID NOT NULL REFERENCES public.workflows(id) ON DELETE CASCADE,
  workflow_version_id UUID REFERENCES public.workflow_versions(id) ON DELETE SET NULL,
  schedule_type TEXT NOT NULL CHECK (schedule_type IN ('interval', 'daily', 'weekly', 'monthly')),
  schedule_config JSONB NOT NULL DEFAULT '{}'::jsonb,
  timezone TEXT NOT NULL DEFAULT 'Africa/Lagos',
  next_run_at TIMESTAMPTZ NOT NULL,
  last_run_at TIMESTAMPTZ,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (workflow_id)
);

ALTER TABLE public.workflow_schedules
  ADD COLUMN IF NOT EXISTS workflow_version_id UUID REFERENCES public.workflow_versions(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS schedule_type TEXT NOT NULL DEFAULT 'daily',
  ADD COLUMN IF NOT EXISTS schedule_config JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS timezone TEXT NOT NULL DEFAULT 'Africa/Lagos',
  ADD COLUMN IF NOT EXISTS next_run_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ADD COLUMN IF NOT EXISTS last_run_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

CREATE INDEX IF NOT EXISTS idx_workflow_schedules_due
  ON public.workflow_schedules (is_active, next_run_at ASC)
  WHERE is_active = TRUE;

-- -----------------------------------------------------------------------------
-- 9. WORKFLOW DEAD LETTERS & ACTION IDEMPOTENCY LOGS
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.workflow_dead_letters (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  execution_id UUID NOT NULL REFERENCES public.workflow_execution_logs(id) ON DELETE CASCADE,
  workflow_id UUID NOT NULL REFERENCES public.workflows(id) ON DELETE CASCADE,
  job_id UUID REFERENCES public.workflow_jobs(id) ON DELETE SET NULL,
  step_id TEXT,
  failure_reason TEXT NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  retry_count INT NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'retried', 'dismissed')),
  retried_by UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  retried_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.workflow_dead_letters
  ADD COLUMN IF NOT EXISTS job_id UUID REFERENCES public.workflow_jobs(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS step_id TEXT,
  ADD COLUMN IF NOT EXISTS failure_reason TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS retry_count INT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'open',
  ADD COLUMN IF NOT EXISTS retried_by UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS retried_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

CREATE INDEX IF NOT EXISTS idx_workflow_dead_letters_org
  ON public.workflow_dead_letters (organization_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS public.workflow_action_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  execution_id UUID NOT NULL REFERENCES public.workflow_execution_logs(id) ON DELETE CASCADE,
  step_id TEXT NOT NULL,
  action_type TEXT NOT NULL,
  target_entity_type TEXT,
  target_entity_id TEXT,
  provider_key TEXT,
  idempotency_key TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('succeeded', 'failed', 'blocked', 'skipped', 'dry_run')),
  request_summary JSONB NOT NULL DEFAULT '{}'::jsonb,
  response_summary JSONB NOT NULL DEFAULT '{}'::jsonb,
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (organization_id, idempotency_key)
);

ALTER TABLE public.workflow_action_logs
  ADD COLUMN IF NOT EXISTS step_id TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS action_type TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS target_entity_type TEXT,
  ADD COLUMN IF NOT EXISTS target_entity_id TEXT,
  ADD COLUMN IF NOT EXISTS provider_key TEXT,
  ADD COLUMN IF NOT EXISTS idempotency_key TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'succeeded',
  ADD COLUMN IF NOT EXISTS request_summary JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS response_summary JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS error_message TEXT,
  ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

CREATE INDEX IF NOT EXISTS idx_workflow_action_logs_exec
  ON public.workflow_action_logs (organization_id, execution_id, created_at ASC);

-- -----------------------------------------------------------------------------
-- 10. UPDATED-AT TRIGGERS
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  tbl TEXT;
  tbl_list TEXT[] := ARRAY['workflows', 'workflow_jobs', 'workflow_schedules'];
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

-- -----------------------------------------------------------------------------
-- 11. ROW-LEVEL SECURITY & PERMISSION HARDENING
-- -----------------------------------------------------------------------------
ALTER TABLE public.workflows ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workflow_execution_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workflow_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workflow_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workflow_execution_steps ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workflow_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workflow_approvals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workflow_schedules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workflow_dead_letters ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workflow_action_logs ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.workflows FROM PUBLIC, anon;
REVOKE ALL ON public.workflow_execution_logs FROM PUBLIC, anon;
REVOKE ALL ON public.workflow_versions FROM PUBLIC, anon;
REVOKE ALL ON public.workflow_events FROM PUBLIC, anon;
REVOKE ALL ON public.workflow_execution_steps FROM PUBLIC, anon;
REVOKE ALL ON public.workflow_jobs FROM PUBLIC, anon;
REVOKE ALL ON public.workflow_approvals FROM PUBLIC, anon;
REVOKE ALL ON public.workflow_schedules FROM PUBLIC, anon;
REVOKE ALL ON public.workflow_dead_letters FROM PUBLIC, anon;
REVOKE ALL ON public.workflow_action_logs FROM PUBLIC, anon;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.workflows TO authenticated;
GRANT SELECT ON public.workflow_execution_logs TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.workflow_versions TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.workflow_events TO authenticated;
GRANT SELECT ON public.workflow_execution_steps TO authenticated;
GRANT SELECT ON public.workflow_jobs TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.workflow_approvals TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.workflow_schedules TO authenticated;
GRANT SELECT, UPDATE ON public.workflow_dead_letters TO authenticated;
GRANT SELECT ON public.workflow_action_logs TO authenticated;

-- Workflows policies (allow automation.read / org access for SELECT, automation.write / org.manage for mutation)
DROP POLICY IF EXISTS "Tenant manage workflows" ON public.workflows;
DROP POLICY IF EXISTS "Tenant select workflows" ON public.workflows;
DROP POLICY IF EXISTS "Tenant write workflows" ON public.workflows;
CREATE POLICY "Tenant select workflows" ON public.workflows
  FOR SELECT TO authenticated
  USING (public.can_access_org(organization_id));

CREATE POLICY "Tenant write workflows" ON public.workflows
  FOR ALL TO authenticated
  USING (public.can_access_org(organization_id))
  WITH CHECK (
    public.has_org_permission(organization_id, 'automation.write')
    OR public.has_org_permission(organization_id, 'org.manage')
  );

DROP POLICY IF EXISTS "Tenant read workflow_execution_logs" ON public.workflow_execution_logs;
CREATE POLICY "Tenant read workflow_execution_logs" ON public.workflow_execution_logs
  FOR SELECT TO authenticated
  USING (public.can_access_org(organization_id));

DROP POLICY IF EXISTS "Tenant manage workflow_versions" ON public.workflow_versions;
CREATE POLICY "Tenant manage workflow_versions" ON public.workflow_versions
  FOR ALL TO authenticated
  USING (public.can_access_org(organization_id))
  WITH CHECK (
    public.has_org_permission(organization_id, 'automation.write')
    OR public.has_org_permission(organization_id, 'org.manage')
  );

DROP POLICY IF EXISTS "Tenant read workflow_events" ON public.workflow_events;
CREATE POLICY "Tenant read workflow_events" ON public.workflow_events
  FOR SELECT TO authenticated
  USING (public.can_access_org(organization_id));

DROP POLICY IF EXISTS "Tenant read workflow_execution_steps" ON public.workflow_execution_steps;
CREATE POLICY "Tenant read workflow_execution_steps" ON public.workflow_execution_steps
  FOR SELECT TO authenticated
  USING (public.can_access_org(organization_id));

DROP POLICY IF EXISTS "Tenant read workflow_jobs" ON public.workflow_jobs;
CREATE POLICY "Tenant read workflow_jobs" ON public.workflow_jobs
  FOR SELECT TO authenticated
  USING (public.can_access_org(organization_id));

DROP POLICY IF EXISTS "Tenant manage workflow_approvals" ON public.workflow_approvals;
CREATE POLICY "Tenant manage workflow_approvals" ON public.workflow_approvals
  FOR ALL TO authenticated
  USING (public.can_access_org(organization_id))
  WITH CHECK (
    public.has_org_permission(organization_id, 'approvals.review')
    OR public.has_org_permission(organization_id, 'automation.approve')
    OR public.has_org_permission(organization_id, 'automation.write')
    OR public.has_org_permission(organization_id, 'org.manage')
  );

DROP POLICY IF EXISTS "Tenant manage workflow_schedules" ON public.workflow_schedules;
CREATE POLICY "Tenant manage workflow_schedules" ON public.workflow_schedules
  FOR ALL TO authenticated
  USING (public.can_access_org(organization_id))
  WITH CHECK (
    public.has_org_permission(organization_id, 'automation.write')
    OR public.has_org_permission(organization_id, 'org.manage')
  );

DROP POLICY IF EXISTS "Tenant read workflow_dead_letters" ON public.workflow_dead_letters;
CREATE POLICY "Tenant read workflow_dead_letters" ON public.workflow_dead_letters
  FOR SELECT TO authenticated
  USING (public.can_access_org(organization_id));

DROP POLICY IF EXISTS "Tenant read workflow_action_logs" ON public.workflow_action_logs;
CREATE POLICY "Tenant read workflow_action_logs" ON public.workflow_action_logs
  FOR SELECT TO authenticated
  USING (public.can_access_org(organization_id));

-- -----------------------------------------------------------------------------
-- 12. SEED AUTOMATION PERMISSIONS ON ROLE TEMPLATES & EXISTING ORG ROLES
-- -----------------------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'role_catalog_templates'
  ) THEN
    UPDATE public.role_catalog_templates
    SET default_permissions = ARRAY(
      SELECT DISTINCT perm
      FROM unnest(COALESCE(default_permissions, ARRAY[]::TEXT[]) || ARRAY['automation.read', 'automation.write', 'automation.approve']) AS perm
    )
    WHERE role_key IN ('client_owner', 'client_admin', 'org_owner', 'org_admin', 'agency_owner', 'agency_admin');
  END IF;
END $$;

INSERT INTO public.organization_permissions (organization_id, role_id, permission_key)
SELECT r.organization_id, r.id, p.perm
FROM public.organization_roles r
CROSS JOIN (
  VALUES ('automation.read'), ('automation.write'), ('automation.approve')
) AS p(perm)
WHERE r.role_key IN ('client_owner', 'client_admin', 'org_owner', 'org_admin', 'agency_owner', 'agency_admin')
ON CONFLICT (role_id, permission_key) DO NOTHING;

INSERT INTO public.organization_permissions (organization_id, role_id, permission_key)
SELECT r.organization_id, r.id, p.perm
FROM public.organization_roles r
CROSS JOIN (
  VALUES ('automation.read'), ('automation.write')
) AS p(perm)
WHERE r.role_key IN ('agency_account_manager', 'client_marketing_manager', 'client_sales_manager')
ON CONFLICT (role_id, permission_key) DO NOTHING;

INSERT INTO public.organization_permissions (organization_id, role_id, permission_key)
SELECT r.organization_id, r.id, 'automation.read'
FROM public.organization_roles r
WHERE r.role_key IN ('client_manager', 'client_viewer', 'org_manager')
ON CONFLICT (role_id, permission_key) DO NOTHING;
