-- Read-only verification for the production legacy/global RLS hardening migration.
DO $$
DECLARE
  v_open_policies TEXT;
BEGIN
  SELECT string_agg(format('%I.%I: %I', schemaname, tablename, policyname), ', ')
    INTO v_open_policies
  FROM pg_policies
  WHERE schemaname = 'public'
    AND tablename IN ('platform_settings', 'programs', 'profiles')
    AND roles @> ARRAY['authenticated']::name[]
    AND (
      lower(trim(coalesce(qual, ''))) IN ('true', '(true)')
      OR lower(trim(coalesce(with_check, ''))) IN ('true', '(true)')
    );

  IF v_open_policies IS NOT NULL THEN
    RAISE EXCEPTION 'Unrestricted authenticated policies remain: %', v_open_policies;
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'platform_settings'
      AND policyname = 'Authenticated read platform_settings'
  ) THEN
    RAISE EXCEPTION 'Global platform_settings authenticated-read policy still exists.';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'programs'
      AND policyname = 'Platform admins manage legacy programs'
      AND coalesce(qual, '') ILIKE '%is_platform_admin%'
      AND coalesce(with_check, '') ILIKE '%is_platform_admin%'
  ) THEN
    RAISE EXCEPTION 'Legacy programs are not restricted to platform admins.';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'profiles'
      AND policyname = 'Platform admins manage legacy profiles'
      AND coalesce(qual, '') ILIKE '%is_platform_admin%'
      AND coalesce(with_check, '') ILIKE '%is_platform_admin%'
  ) THEN
    RAISE EXCEPTION 'Legacy profiles are not restricted to platform admins.';
  END IF;
END $$;
