-- Read-only verification for 20261224130000_security_hardening_platform_settings_legacy_tables.sql
DO $$
DECLARE
  v_open_policies TEXT;
BEGIN
  SELECT string_agg(format('%I.%I: %I', schemaname, tablename, policyname), ', ')
    INTO v_open_policies
  FROM pg_policies
  WHERE schemaname = 'public'
    AND tablename IN ('programs','profiles','tasks','activities','enrollments','coaching_sessions','payments')
    AND roles @> ARRAY['authenticated']::name[]
    AND (
      COALESCE(qual, '') ~* '^\s*\(*\s*true\s*\)*\s*$'
      OR COALESCE(with_check, '') ~* '^\s*\(*\s*true\s*\)*\s*$'
    );

  IF v_open_policies IS NOT NULL THEN
    RAISE EXCEPTION 'Legacy authenticated-wide policies remain: %', v_open_policies;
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
      AND tablename = 'coaching_sessions'
      AND policyname = 'Platform admins manage legacy coaching sessions'
      AND COALESCE(qual, '') ILIKE '%is_platform_admin%'
      AND COALESCE(with_check, '') ILIKE '%is_platform_admin%'
  ) THEN
    RAISE EXCEPTION 'Coaching-session admin-only policy is missing.';
  END IF;
END $$;
