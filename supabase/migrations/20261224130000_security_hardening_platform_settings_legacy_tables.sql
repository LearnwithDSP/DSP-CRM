-- DSP SMART security hardening
-- The original single-workspace schema created broad authenticated policies.
-- These legacy tables have no organization_id and are not used by current
-- customer-facing workspace modules. Keep any remaining direct access restricted
-- to platform administrators; server-side service_role operations continue to work.

-- Platform-wide trial and anti-abuse configuration is not customer-readable.
-- The existing Platform Admin FOR ALL policy continues to permit authorized admins.
DROP POLICY IF EXISTS "Authenticated read platform_settings" ON public.platform_settings;

-- Legacy global tables inherited from the original single-workspace CRM schema.
-- They do not carry tenant ownership, so they must never be readable or mutable
-- by every authenticated customer account.
DROP POLICY IF EXISTS "Authenticated users can view programs" ON public.programs;
DROP POLICY IF EXISTS "Platform admins manage legacy programs" ON public.programs;
CREATE POLICY "Platform admins manage legacy programs"
  ON public.programs FOR ALL TO authenticated
  USING (public.is_platform_admin())
  WITH CHECK (public.is_platform_admin());

DROP POLICY IF EXISTS "Authenticated users can view profiles" ON public.profiles;
DROP POLICY IF EXISTS "Platform admins manage legacy profiles" ON public.profiles;
CREATE POLICY "Platform admins manage legacy profiles"
  ON public.profiles FOR ALL TO authenticated
  USING (public.is_platform_admin())
  WITH CHECK (public.is_platform_admin());

DROP POLICY IF EXISTS "Authenticated users can view tasks" ON public.tasks;
DROP POLICY IF EXISTS "Authenticated users can modify tasks" ON public.tasks;
DROP POLICY IF EXISTS "Platform admins manage legacy tasks" ON public.tasks;
CREATE POLICY "Platform admins manage legacy tasks"
  ON public.tasks FOR ALL TO authenticated
  USING (public.is_platform_admin())
  WITH CHECK (public.is_platform_admin());

DROP POLICY IF EXISTS "Authenticated users can view activities" ON public.activities;
DROP POLICY IF EXISTS "Authenticated users can record activities" ON public.activities;
DROP POLICY IF EXISTS "Platform admins manage legacy activities" ON public.activities;
CREATE POLICY "Platform admins manage legacy activities"
  ON public.activities FOR ALL TO authenticated
  USING (public.is_platform_admin())
  WITH CHECK (public.is_platform_admin());

DROP POLICY IF EXISTS "Staff can view students" ON public.enrollments;
DROP POLICY IF EXISTS "Platform admins manage legacy enrollments" ON public.enrollments;
CREATE POLICY "Platform admins manage legacy enrollments"
  ON public.enrollments FOR ALL TO authenticated
  USING (public.is_platform_admin())
  WITH CHECK (public.is_platform_admin());

DROP POLICY IF EXISTS "Staff can view sessions" ON public.coaching_sessions;
DROP POLICY IF EXISTS "Staff can modify sessions" ON public.coaching_sessions;
DROP POLICY IF EXISTS "Platform admins manage legacy coaching sessions" ON public.coaching_sessions;
CREATE POLICY "Platform admins manage legacy coaching sessions"
  ON public.coaching_sessions FOR ALL TO authenticated
  USING (public.is_platform_admin())
  WITH CHECK (public.is_platform_admin());

DROP POLICY IF EXISTS "Finance staff can view payments" ON public.payments;
DROP POLICY IF EXISTS "Finance staff can insert/update payments" ON public.payments;
DROP POLICY IF EXISTS "Platform admins manage legacy payments" ON public.payments;
CREATE POLICY "Platform admins manage legacy payments"
  ON public.payments FOR ALL TO authenticated
  USING (public.is_platform_admin())
  WITH CHECK (public.is_platform_admin());
