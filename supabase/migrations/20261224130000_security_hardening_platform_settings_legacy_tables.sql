-- DSP SMART production security hardening.
-- Production inventory confirmed these are the only remaining legacy/global
-- authenticated-wide policies in the live public schema. Other legacy tables
-- from the initial single-workspace schema have already been removed.
--
-- Server-side service_role operations continue to work. Direct authenticated
-- access to these non-tenant/global tables is limited to platform admins.

DROP POLICY IF EXISTS "Authenticated read platform_settings" ON public.platform_settings;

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
