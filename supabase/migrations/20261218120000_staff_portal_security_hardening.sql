-- DSP CRM staff portal security hardening.
-- Applied to the connected DSP CRM Supabase project; retained here for source control.

REVOKE ALL PRIVILEGES ON TABLE public.staff_workspace_assignments FROM anon, PUBLIC, authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.staff_workspace_assignments TO authenticated;

REVOKE ALL PRIVILEGES ON TABLE public.staff_invitation_requests FROM anon, PUBLIC, authenticated;
GRANT SELECT, UPDATE ON TABLE public.staff_invitation_requests TO authenticated;

REVOKE ALL PRIVILEGES ON TABLE public.staff_activity_logs FROM anon, PUBLIC, authenticated;
GRANT SELECT, INSERT ON TABLE public.staff_activity_logs TO authenticated;

DROP POLICY IF EXISTS staff_activity_logs_insert ON public.staff_activity_logs;
CREATE POLICY staff_activity_logs_insert ON public.staff_activity_logs
  FOR INSERT TO authenticated
  WITH CHECK (
    public.can_access_org(organization_id)
    AND actor_user_id = auth.uid()
    AND (
      public.has_org_permission(organization_id, 'staff.manage')
      OR public.has_org_permission(organization_id, 'team.manage')
      OR public.has_org_permission(organization_id, 'org.manage')
      OR EXISTS (
        SELECT 1 FROM public.staff_profiles sp
        WHERE sp.id = staff_activity_logs.staff_id
          AND sp.organization_id = staff_activity_logs.organization_id
          AND sp.auth_user_id = auth.uid()
          AND sp.employment_status = 'active'
      )
    )
  );

CREATE OR REPLACE FUNCTION public.is_assigned_agency_staff(target_client_org_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $function$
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
      AND NOT EXISTS (
        SELECT 1 FROM public.staff_profiles sp
        WHERE sp.organization_id = target_client_org_id
          AND sp.auth_user_id = auth.uid()
          AND sp.employment_status IN ('deactivated', 'suspended')
      )
  );
$function$;
REVOKE ALL ON FUNCTION public.is_assigned_agency_staff(uuid) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_assigned_agency_staff(uuid) TO authenticated, service_role;

-- Replace the final agency-staff grant path in has_org_permission with an
-- explicit denylist including integrations.write; suspension is checked by
-- is_assigned_agency_staff above.
CREATE OR REPLACE FUNCTION public.has_org_permission(target_org_id uuid, perm_key text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $function$
  SELECT (
    public.is_platform_admin()
    AND public.is_platform_admin_workspace_member(target_org_id)
    AND EXISTS (
      SELECT 1 FROM public.organization_members om
      JOIN public.organization_roles r ON r.id = om.role_id
      WHERE om.organization_id = target_org_id AND om.user_id = auth.uid()
        AND om.membership_status = 'active'
        AND NOT EXISTS (SELECT 1 FROM public.staff_profiles sp
          WHERE sp.organization_id = target_org_id AND sp.auth_user_id = auth.uid()
            AND sp.employment_status IN ('deactivated','suspended'))
        AND (
          EXISTS (SELECT 1 FROM public.organization_permissions op
            WHERE op.role_id = om.role_id AND (op.permission_key = perm_key OR op.permission_key = '*'))
          OR (r.role_key IN ('org_owner','org_admin','client_owner','client_admin','agency_owner','agency_admin')
            AND perm_key = ANY(ARRAY[
              'crm.read','crm.write','marketing.read','marketing.write','content.read','content.write',
              'ads.read','ads.write','inbox.read','inbox.write','ai.use','automation.read',
              'integrations.read','integrations.write','finance.read','team.read','team.manage',
              'approvals.review','staff.read','staff.manage','okr.read','okr.review',
              'deliverables.read','deliverables.review','appraisal.manage','org.manage','reports.read','billing.read'
            ]::text[]))
          OR (r.role_key IN ('org_owner','client_owner','agency_owner') AND perm_key = 'salary.approve')
        )
    )
  )
  OR (
    NOT public.is_platform_admin()
    AND EXISTS (
      SELECT 1 FROM public.organization_members om
      JOIN public.organization_roles r ON r.id = om.role_id
      WHERE om.organization_id = target_org_id AND om.user_id = auth.uid()
        AND om.membership_status = 'active'
        AND NOT EXISTS (SELECT 1 FROM public.staff_profiles sp
          WHERE sp.organization_id = target_org_id AND sp.auth_user_id = auth.uid()
            AND sp.employment_status IN ('deactivated','suspended'))
        AND (
          EXISTS (SELECT 1 FROM public.organization_permissions op
            WHERE op.role_id = om.role_id AND (op.permission_key = perm_key OR op.permission_key = '*'))
          OR (r.role_key IN ('org_owner','org_admin','client_owner','client_admin','agency_owner','agency_admin')
            AND perm_key = ANY(ARRAY[
              'crm.read','crm.write','marketing.read','marketing.write','content.read','content.write',
              'ads.read','ads.write','inbox.read','inbox.write','ai.use','automation.read',
              'integrations.read','integrations.write','finance.read','team.read','team.manage',
              'approvals.review','staff.read','staff.manage','okr.read','okr.review',
              'deliverables.read','deliverables.review','appraisal.manage','org.manage','reports.read','billing.read'
            ]::text[]))
          OR (r.role_key IN ('org_owner','client_owner','agency_owner') AND perm_key = 'salary.approve')
          OR (
            perm_key NOT IN ('org.manage','team.manage','billing.manage','staff.manage','salary.approve','integrations.write')
            AND EXISTS (
              SELECT 1 FROM public.staff_workspace_assignments swa
              JOIN public.staff_profiles sp ON sp.id = swa.staff_id AND sp.organization_id = swa.organization_id
              WHERE swa.organization_id = target_org_id AND sp.auth_user_id = auth.uid()
                AND sp.employment_status = 'active' AND swa.status = 'active'
                AND swa.starts_at <= NOW() AND (swa.expires_at IS NULL OR swa.expires_at > NOW())
                AND (
                  (swa.module_key = split_part(perm_key,'.',1) AND split_part(perm_key,'.',2) = 'read')
                  OR (swa.module_key = split_part(perm_key,'.',1) AND split_part(perm_key,'.',2) = 'write'
                    AND swa.access_level IN ('contributor','operator','manager')
                    AND ('create' = ANY(swa.capabilities) OR 'edit' = ANY(swa.capabilities)
                      OR 'submit_for_review' = ANY(swa.capabilities) OR 'reply' = ANY(swa.capabilities)
                      OR 'manage' = ANY(swa.capabilities)))
                )
            )
          )
        )
    )
  )
  OR (
    NOT public.is_platform_admin()
    AND perm_key NOT IN ('org.manage','team.manage','billing.manage','staff.manage','salary.approve','integrations.write')
    AND public.is_assigned_agency_staff(target_org_id)
  );
$function$;
REVOKE ALL ON FUNCTION public.has_org_permission(uuid,text) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.has_org_permission(uuid,text) TO authenticated, service_role;
