-- Platform administrators have platform-governance authority, not implicit tenant-workspace access.
-- Tenant access must always come from an active membership or explicit agency assignment.

CREATE OR REPLACE FUNCTION public.is_platform_admin_workspace_member(target_org_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM public.organizations o
    JOIN public.organization_members om
      ON om.organization_id = o.id
     AND om.user_id = auth.uid()
     AND om.membership_status = 'active'
    WHERE o.id = target_org_id
      AND o.owner_user_id = auth.uid()
      AND o.deleted_at IS NULL
      AND (
        (o.organization_type = 'internal' AND o.status = 'active')
        OR (
          o.settings ->> 'additional_workspace' = 'true'
          AND o.status = 'active'
        )
      )
  );
$function$;

CREATE OR REPLACE FUNCTION public.can_access_org(target_org_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT CASE
    WHEN public.is_platform_admin()
      THEN public.is_platform_admin_workspace_member(target_org_id)
    ELSE public.is_org_member(target_org_id)
      OR public.is_assigned_agency_staff(target_org_id)
  END;
$function$;

CREATE OR REPLACE FUNCTION public.is_org_owner_or_admin(target_org_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT CASE
    WHEN public.is_platform_admin()
      THEN public.is_platform_admin_workspace_member(target_org_id)
        AND EXISTS (
          SELECT 1
          FROM public.organization_members om
          JOIN public.organization_roles r ON r.id = om.role_id
          WHERE om.organization_id = target_org_id
            AND om.user_id = auth.uid()
            AND om.membership_status = 'active'
            AND r.role_key IN ('org_owner', 'org_admin', 'client_owner', 'client_admin', 'agency_owner', 'agency_admin')
        )
    ELSE EXISTS (
      SELECT 1
      FROM public.organization_members om
      JOIN public.organization_roles r ON r.id = om.role_id
      WHERE om.organization_id = target_org_id
        AND om.user_id = auth.uid()
        AND om.membership_status = 'active'
        AND r.role_key IN ('org_owner', 'org_admin', 'client_owner', 'client_admin', 'agency_owner', 'agency_admin')
    )
  END;
$function$;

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
        AND (
          EXISTS (
            SELECT 1 FROM public.organization_permissions op
            WHERE op.role_id = om.role_id
              AND (op.permission_key = perm_key OR op.permission_key = '*')
          )
          OR (
            r.role_key IN ('org_owner', 'org_admin', 'client_owner', 'client_admin')
            AND perm_key = ANY (ARRAY[
              'crm.read','crm.write','marketing.read','marketing.write',
              'content.read','content.write','ads.read','ads.write',
              'inbox.read','inbox.write','ai.use','automation.read',
              'integrations.read','integrations.write',
              'integrations.read','integrations.write',
              'finance.read','team.read','team.manage','approvals.review',
              'org.manage','reports.read','billing.read'
            ]::text[])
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
        AND (
          EXISTS (
            SELECT 1 FROM public.organization_permissions op
            WHERE op.role_id = om.role_id
              AND (op.permission_key = perm_key OR op.permission_key = '*')
          )
          OR (
            r.role_key IN ('org_owner', 'org_admin', 'client_owner', 'client_admin')
            AND perm_key = ANY (ARRAY[
              'crm.read','crm.write','marketing.read','marketing.write',
              'content.read','content.write','ads.read','ads.write',
              'inbox.read','inbox.write','ai.use','automation.read',
              'finance.read','team.read','team.manage','approvals.review',
              'org.manage','reports.read','billing.read'
            ]::text[])
          )
        )
    )
  )
  OR (
    NOT public.is_platform_admin()
    AND perm_key NOT IN ('org.manage', 'team.manage', 'billing.manage')
    AND public.is_assigned_agency_staff(target_org_id)
  );
$function$;

-- The platform admin may read only their own/shared profile records through the client API.
DROP POLICY IF EXISTS "Users read own profile or shared org members" ON public.user_profiles;
CREATE OR REPLACE FUNCTION public.shares_active_organization(other_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM public.organization_members om_self
    JOIN public.organization_members om_other
      ON om_other.organization_id = om_self.organization_id
    WHERE om_self.user_id = auth.uid()
      AND om_self.membership_status = 'active'
      AND om_other.user_id = other_user_id
      AND om_other.membership_status = 'active'
      AND (
        NOT public.is_platform_admin()
        OR public.is_platform_admin_workspace_member(om_self.organization_id)
      )
  );
$function$;

DROP POLICY IF EXISTS "Users read own profile or shared org members" ON public.user_profiles;
CREATE POLICY "Users read own profile or shared org members"
ON public.user_profiles FOR SELECT TO authenticated
USING (id = auth.uid() OR public.shares_active_organization(id));

DROP POLICY IF EXISTS "Users update own profile safely" ON public.user_profiles;
CREATE POLICY "Users update own profile safely"
ON public.user_profiles FOR UPDATE TO authenticated
USING (id = auth.uid())
WITH CHECK (id = auth.uid());

-- Internal organization visibility is membership-based, not platform-role-based.
DROP POLICY IF EXISTS "Users read accessible organizations" ON public.organizations;
CREATE POLICY "Users read accessible organizations"
ON public.organizations FOR SELECT TO authenticated
USING (
  (organization_type = 'internal' AND (
    (public.is_platform_admin() AND public.is_platform_admin_workspace_member(id))
    OR (NOT public.is_platform_admin() AND public.is_org_member(id))
  ))
  OR (organization_type <> 'internal' AND public.can_access_org(id))
);

-- Platform admins retain account governance but cannot read or mutate tenant contracts/packages.
DROP POLICY IF EXISTS "Platform admin manage client service contracts" ON public.client_service_contracts;
DROP POLICY IF EXISTS "Tenant read client service contracts" ON public.client_service_contracts;
CREATE POLICY "Tenant read client service contracts"
ON public.client_service_contracts FOR SELECT TO authenticated
USING (
  public.has_org_permission(organization_id, 'billing.read')
  OR public.has_org_permission(organization_id, 'finance.read')
  OR public.has_org_permission(organization_id, 'billing.write')
  OR public.has_org_permission(organization_id, 'finance.write')
  OR public.is_org_owner_or_admin(organization_id)
);
DROP POLICY IF EXISTS "Platform admin manage service packages" ON public.client_service_packages;

-- These are tenant-issued documents, not platform subscription invoices.
DROP POLICY IF EXISTS "Platform admin manage invoices" ON public.invoices;

-- Keep platform-wide audit entries visible to platform admins, but tenant logs remain tenant-scoped.
DROP POLICY IF EXISTS "Tenant select audit_logs" ON public.audit_logs;
CREATE POLICY "Tenant select audit_logs"
ON public.audit_logs FOR SELECT TO authenticated
USING (
  (organization_id IS NULL AND public.is_platform_admin())
  OR (organization_id IS NOT NULL AND public.can_access_org(organization_id))
);

-- Onboarding records remain private to their user and organization administrators.
DROP POLICY IF EXISTS "Users insert own onboarding_progress" ON public.onboarding_progress;
CREATE POLICY "Users insert own onboarding_progress"
ON public.onboarding_progress FOR INSERT TO authenticated
WITH CHECK (
  user_id = auth.uid()
  OR (organization_id IS NOT NULL AND public.is_org_owner_or_admin(organization_id))
);
DROP POLICY IF EXISTS "Users read own or org onboarding_progress" ON public.onboarding_progress;
CREATE POLICY "Users read own or org onboarding_progress"
ON public.onboarding_progress FOR SELECT TO authenticated
USING (
  user_id = auth.uid()
  OR (organization_id IS NOT NULL AND public.is_org_owner_or_admin(organization_id))
);
DROP POLICY IF EXISTS "Users update own onboarding_progress" ON public.onboarding_progress;
CREATE POLICY "Users update own onboarding_progress"
ON public.onboarding_progress FOR UPDATE TO authenticated
USING (
  user_id = auth.uid()
  OR (organization_id IS NOT NULL AND public.is_org_owner_or_admin(organization_id))
)
WITH CHECK (
  user_id = auth.uid()
  OR (organization_id IS NOT NULL AND public.is_org_owner_or_admin(organization_id))
);

-- DSP project records and their operational details are accessible only through their own organization.
DROP POLICY IF EXISTS "DSP team or client org read dsp_projects" ON public.dsp_projects;
DROP POLICY IF EXISTS "Platform admin manage dsp_projects" ON public.dsp_projects;
CREATE POLICY "Tenant members read dsp_projects"
ON public.dsp_projects FOR SELECT TO authenticated
USING (organization_id IS NOT NULL AND public.can_access_org(organization_id));
CREATE POLICY "Tenant admins manage dsp_projects"
ON public.dsp_projects FOR ALL TO authenticated
USING (organization_id IS NOT NULL AND public.has_org_permission(organization_id, 'org.manage'))
WITH CHECK (organization_id IS NOT NULL AND public.has_org_permission(organization_id, 'org.manage'));

DROP POLICY IF EXISTS "DSP team or client read dsp_project_tasks" ON public.dsp_project_tasks;
DROP POLICY IF EXISTS "DSP team manage dsp_project_tasks" ON public.dsp_project_tasks;
CREATE POLICY "Tenant members read dsp_project_tasks"
ON public.dsp_project_tasks FOR SELECT TO authenticated
USING (
  EXISTS (
    SELECT 1 FROM public.dsp_projects p
    WHERE p.id = dsp_project_tasks.project_id
      AND p.organization_id IS NOT NULL
      AND public.can_access_org(p.organization_id)
  )
);
CREATE POLICY "Tenant admins manage dsp_project_tasks"
ON public.dsp_project_tasks FOR ALL TO authenticated
USING (
  EXISTS (
    SELECT 1 FROM public.dsp_projects p
    WHERE p.id = dsp_project_tasks.project_id
      AND p.organization_id IS NOT NULL
      AND public.has_org_permission(p.organization_id, 'org.manage')
  )
)
WITH CHECK (
  EXISTS (
    SELECT 1 FROM public.dsp_projects p
    WHERE p.id = dsp_project_tasks.project_id
      AND p.organization_id IS NOT NULL
      AND public.has_org_permission(p.organization_id, 'org.manage')
  )
);

DROP POLICY IF EXISTS "DSP team read dsp_project_assignments" ON public.dsp_project_assignments;
DROP POLICY IF EXISTS "Platform admin manage dsp_project_assignments" ON public.dsp_project_assignments;
CREATE POLICY "Tenant members read dsp_project_assignments"
ON public.dsp_project_assignments FOR SELECT TO authenticated
USING (
  (user_id = auth.uid() AND NOT public.is_platform_admin())
  OR EXISTS (
    SELECT 1 FROM public.dsp_projects p
    WHERE p.id = dsp_project_assignments.project_id
      AND p.organization_id IS NOT NULL
      AND public.can_access_org(p.organization_id)
  )
);
CREATE POLICY "Tenant admins manage dsp_project_assignments"
ON public.dsp_project_assignments FOR ALL TO authenticated
USING (
  EXISTS (
    SELECT 1 FROM public.dsp_projects p
    WHERE p.id = dsp_project_assignments.project_id
      AND p.organization_id IS NOT NULL
      AND public.has_org_permission(p.organization_id, 'org.manage')
  )
)
WITH CHECK (
  EXISTS (
    SELECT 1 FROM public.dsp_projects p
    WHERE p.id = dsp_project_assignments.project_id
      AND p.organization_id IS NOT NULL
      AND public.has_org_permission(p.organization_id, 'org.manage')
  )
);

-- Existing platform billing, plans, pricing, usage, platform-team and platform audit policies
-- intentionally remain in place for the Platform Admin Control Centre.
