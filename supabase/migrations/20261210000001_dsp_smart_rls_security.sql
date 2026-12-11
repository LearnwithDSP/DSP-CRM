-- =============================================================================
-- DSP SMART — MULTI-TENANT ROW LEVEL SECURITY & AUTHORIZATION FUNCTIONS
-- Migration 002: Tenant Isolation, Agency Assignment Verification & Audit Protection
-- =============================================================================

-- Helper: Check if authenticated user is a Platform Super Admin
CREATE OR REPLACE FUNCTION public.is_platform_admin()
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(
    (SELECT is_platform_super_admin FROM public.user_profiles WHERE id = auth.uid()),
    FALSE
  );
$$;

-- Helper: Check direct active membership in an organization
CREATE OR REPLACE FUNCTION public.is_org_member(target_org_id UUID)
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.organization_members om
    WHERE om.organization_id = target_org_id
      AND om.user_id = auth.uid()
      AND om.membership_status = 'active'
  );
$$;

-- Helper: Check authorized agency staff assignment to a client organization
CREATE OR REPLACE FUNCTION public.is_assigned_agency_staff(target_client_org_id UUID)
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.agency_staff_assignments asa
    JOIN public.agency_client_relationships acr
      ON acr.client_organization_id = asa.client_organization_id
     AND acr.agency_organization_id = asa.agency_organization_id
    WHERE asa.client_organization_id = target_client_org_id
      AND asa.staff_user_id = auth.uid()
      AND asa.status = 'active'
      AND acr.status = 'active'
  );
$$;

-- Helper: Combined tenant read/access gate
CREATE OR REPLACE FUNCTION public.can_access_org(target_org_id UUID)
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.is_platform_admin()
      OR public.is_org_member(target_org_id)
      OR public.is_assigned_agency_staff(target_org_id);
$$;

-- Helper: Check specific permission key inside an organization
CREATE OR REPLACE FUNCTION public.has_org_permission(target_org_id UUID, perm_key TEXT)
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.is_platform_admin()
  OR EXISTS (
    SELECT 1
    FROM public.organization_members om
    JOIN public.organization_permissions op ON op.role_id = om.role_id
    WHERE om.organization_id = target_org_id
      AND om.user_id = auth.uid()
      AND om.membership_status = 'active'
      AND (op.permission_key = perm_key OR op.permission_key = '*')
  )
  OR public.is_assigned_agency_staff(target_org_id);
$$;

-- Enable RLS across ALL tenant-owned tables
ALTER TABLE public.organizations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organization_roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organization_permissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organization_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organization_invitations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agency_client_relationships ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agency_staff_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.client_service_packages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.client_service_deliverables ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subscription_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organization_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.contacts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pipeline_stages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.opportunities ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crm_activities ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tasks_and_approvals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_autonomy_policies ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_knowledge_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_tool_executions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.marketing_campaigns ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inbox_threads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inbox_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.content_posts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ad_campaigns ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workflows ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workflow_execution_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.integration_connections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.data_import_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.finance_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.student_programs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.student_enrollments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.webhook_events ENABLE ROW LEVEL SECURITY;

-- User profile policies (users can view/edit their own profile, never escalate is_platform_super_admin)
DROP POLICY IF EXISTS "Users read own profile or shared org members" ON public.user_profiles;
CREATE POLICY "Users read own profile or shared org members" ON public.user_profiles
  FOR SELECT TO authenticated
  USING (id = auth.uid() OR public.is_platform_admin());

DROP POLICY IF EXISTS "Users update own profile safely" ON public.user_profiles;
CREATE POLICY "Users update own profile safely" ON public.user_profiles
  FOR UPDATE TO authenticated
  USING (id = auth.uid())
  WITH CHECK (id = auth.uid() AND is_platform_super_admin = (SELECT up.is_platform_super_admin FROM public.user_profiles up WHERE up.id = auth.uid()));

-- Organizations
DROP POLICY IF EXISTS "Users read accessible organizations" ON public.organizations;
CREATE POLICY "Users read accessible organizations" ON public.organizations
  FOR SELECT TO authenticated
  USING (public.can_access_org(id));

DROP POLICY IF EXISTS "Admins update accessible organizations" ON public.organizations;
CREATE POLICY "Admins update accessible organizations" ON public.organizations
  FOR UPDATE TO authenticated
  USING (public.has_org_permission(id, 'org.manage'))
  WITH CHECK (public.has_org_permission(id, 'org.manage'));

-- Organization Members & Roles
DROP POLICY IF EXISTS "Members read org memberships" ON public.organization_members;
CREATE POLICY "Members read org memberships" ON public.organization_members
  FOR SELECT TO authenticated
  USING (public.can_access_org(organization_id));

DROP POLICY IF EXISTS "Admins manage org memberships" ON public.organization_members;
CREATE POLICY "Admins manage org memberships" ON public.organization_members
  FOR ALL TO authenticated
  USING (public.has_org_permission(organization_id, 'team.manage'))
  WITH CHECK (public.has_org_permission(organization_id, 'team.manage'));

-- Standard tenant-isolated policy macro applied to core operational tables
DROP POLICY IF EXISTS "Tenant select contacts" ON public.contacts;
CREATE POLICY "Tenant select contacts" ON public.contacts FOR SELECT TO authenticated USING (public.can_access_org(organization_id));
DROP POLICY IF EXISTS "Tenant insert contacts" ON public.contacts;
CREATE POLICY "Tenant insert contacts" ON public.contacts FOR INSERT TO authenticated WITH CHECK (public.has_org_permission(organization_id, 'crm.write'));
DROP POLICY IF EXISTS "Tenant update contacts" ON public.contacts;
CREATE POLICY "Tenant update contacts" ON public.contacts FOR UPDATE TO authenticated USING (public.has_org_permission(organization_id, 'crm.write')) WITH CHECK (public.has_org_permission(organization_id, 'crm.write'));

DROP POLICY IF EXISTS "Tenant select opportunities" ON public.opportunities;
CREATE POLICY "Tenant select opportunities" ON public.opportunities FOR SELECT TO authenticated USING (public.can_access_org(organization_id));
DROP POLICY IF EXISTS "Tenant insert opportunities" ON public.opportunities;
CREATE POLICY "Tenant insert opportunities" ON public.opportunities FOR INSERT TO authenticated WITH CHECK (public.has_org_permission(organization_id, 'crm.write'));
DROP POLICY IF EXISTS "Tenant update opportunities" ON public.opportunities;
CREATE POLICY "Tenant update opportunities" ON public.opportunities FOR UPDATE TO authenticated USING (public.has_org_permission(organization_id, 'crm.write')) WITH CHECK (public.has_org_permission(organization_id, 'crm.write'));

DROP POLICY IF EXISTS "Tenant select activities" ON public.crm_activities;
CREATE POLICY "Tenant select activities" ON public.crm_activities FOR SELECT TO authenticated USING (public.can_access_org(organization_id));
DROP POLICY IF EXISTS "Tenant insert activities" ON public.crm_activities;
CREATE POLICY "Tenant insert activities" ON public.crm_activities FOR INSERT TO authenticated WITH CHECK (public.has_org_permission(organization_id, 'crm.write'));

DROP POLICY IF EXISTS "Tenant select tasks_approvals" ON public.tasks_and_approvals;
CREATE POLICY "Tenant select tasks_approvals" ON public.tasks_and_approvals FOR SELECT TO authenticated USING (public.can_access_org(organization_id));
DROP POLICY IF EXISTS "Tenant modify tasks_approvals" ON public.tasks_and_approvals;
CREATE POLICY "Tenant modify tasks_approvals" ON public.tasks_and_approvals FOR ALL TO authenticated USING (public.can_access_org(organization_id)) WITH CHECK (public.can_access_org(organization_id));

DROP POLICY IF EXISTS "Tenant select ai_executions" ON public.ai_tool_executions;
CREATE POLICY "Tenant select ai_executions" ON public.ai_tool_executions FOR SELECT TO authenticated USING (public.can_access_org(organization_id));
DROP POLICY IF EXISTS "Tenant insert ai_executions" ON public.ai_tool_executions;
CREATE POLICY "Tenant insert ai_executions" ON public.ai_tool_executions FOR INSERT TO authenticated WITH CHECK (public.can_access_org(organization_id));

DROP POLICY IF EXISTS "Tenant select campaigns" ON public.marketing_campaigns;
CREATE POLICY "Tenant select campaigns" ON public.marketing_campaigns FOR SELECT TO authenticated USING (public.can_access_org(organization_id));
DROP POLICY IF EXISTS "Tenant modify campaigns" ON public.marketing_campaigns;
CREATE POLICY "Tenant modify campaigns" ON public.marketing_campaigns FOR ALL TO authenticated USING (public.has_org_permission(organization_id, 'marketing.write')) WITH CHECK (public.has_org_permission(organization_id, 'marketing.write'));

DROP POLICY IF EXISTS "Tenant select inbox_threads" ON public.inbox_threads;
CREATE POLICY "Tenant select inbox_threads" ON public.inbox_threads FOR SELECT TO authenticated USING (public.can_access_org(organization_id));
DROP POLICY IF EXISTS "Tenant select inbox_messages" ON public.inbox_messages;
CREATE POLICY "Tenant select inbox_messages" ON public.inbox_messages FOR SELECT TO authenticated USING (public.can_access_org(organization_id));

DROP POLICY IF EXISTS "Tenant select content_posts" ON public.content_posts;
CREATE POLICY "Tenant select content_posts" ON public.content_posts FOR SELECT TO authenticated USING (public.can_access_org(organization_id));
DROP POLICY IF EXISTS "Tenant modify content_posts" ON public.content_posts;
CREATE POLICY "Tenant modify content_posts" ON public.content_posts FOR ALL TO authenticated USING (public.has_org_permission(organization_id, 'content.write')) WITH CHECK (public.has_org_permission(organization_id, 'content.write'));

DROP POLICY IF EXISTS "Tenant select ad_campaigns" ON public.ad_campaigns;
CREATE POLICY "Tenant select ad_campaigns" ON public.ad_campaigns FOR SELECT TO authenticated USING (public.can_access_org(organization_id));
DROP POLICY IF EXISTS "Tenant modify ad_campaigns" ON public.ad_campaigns;
CREATE POLICY "Tenant modify ad_campaigns" ON public.ad_campaigns FOR ALL TO authenticated USING (public.has_org_permission(organization_id, 'ads.write')) WITH CHECK (public.has_org_permission(organization_id, 'ads.write'));

DROP POLICY IF EXISTS "Tenant select workflows" ON public.workflows;
CREATE POLICY "Tenant select workflows" ON public.workflows FOR SELECT TO authenticated USING (public.can_access_org(organization_id));
DROP POLICY IF EXISTS "Tenant select integrations" ON public.integration_connections;
CREATE POLICY "Tenant select integrations" ON public.integration_connections FOR SELECT TO authenticated USING (public.can_access_org(organization_id));
DROP POLICY IF EXISTS "Tenant select imports" ON public.data_import_jobs;
CREATE POLICY "Tenant select imports" ON public.data_import_jobs FOR SELECT TO authenticated USING (public.can_access_org(destination_organization_id));

-- Financial transactions strictly gated by finance permission
DROP POLICY IF EXISTS "Tenant select finance" ON public.finance_transactions;
CREATE POLICY "Tenant select finance" ON public.finance_transactions FOR SELECT TO authenticated USING (public.has_org_permission(organization_id, 'finance.read'));
DROP POLICY IF EXISTS "Tenant insert finance" ON public.finance_transactions;
CREATE POLICY "Tenant insert finance" ON public.finance_transactions FOR INSERT TO authenticated WITH CHECK (public.has_org_permission(organization_id, 'finance.write'));

DROP POLICY IF EXISTS "Tenant select student_programs" ON public.student_programs;
CREATE POLICY "Tenant select student_programs" ON public.student_programs FOR SELECT TO authenticated USING (public.can_access_org(organization_id));
DROP POLICY IF EXISTS "Tenant select student_enrollments" ON public.student_enrollments;
CREATE POLICY "Tenant select student_enrollments" ON public.student_enrollments FOR SELECT TO authenticated USING (public.can_access_org(organization_id));

DROP POLICY IF EXISTS "Tenant select audit_logs" ON public.audit_logs;
CREATE POLICY "Tenant select audit_logs" ON public.audit_logs FOR SELECT TO authenticated USING (organization_id IS NULL AND public.is_platform_admin() OR public.can_access_org(organization_id));
DROP POLICY IF EXISTS "Public read active subscription plans" ON public.subscription_plans;
CREATE POLICY "Public read active subscription plans" ON public.subscription_plans FOR SELECT TO authenticated USING (is_active = TRUE);
