-- Cache per-request auth helper values in RLS expressions.
-- Supabase recommends wrapping auth.uid()/auth.jwt() in scalar SELECTs so
-- Postgres evaluates them once per statement rather than once per candidate row.
-- This migration changes no authorization logic, policy role, command or mode.

DO $$
DECLARE
  policy_row RECORD;
  using_expr TEXT;
  check_expr TEXT;
  alter_sql TEXT;
  changed_count INTEGER := 0;
BEGIN
  FOR policy_row IN
    SELECT schemaname, tablename, policyname, qual, with_check
    FROM pg_policies
    WHERE schemaname = 'public'
      AND (
        (
          COALESCE(qual, '') ~* 'auth\.(uid|jwt|role|email)\s*\('
          AND COALESCE(qual, '') !~* '\(\s*select\s+auth\.(uid|jwt|role|email)'
        )
        OR
        (
          COALESCE(with_check, '') ~* 'auth\.(uid|jwt|role|email)\s*\('
          AND COALESCE(with_check, '') !~* '\(\s*select\s+auth\.(uid|jwt|role|email)'
        )
      )
  LOOP
    using_expr := policy_row.qual;
    check_expr := policy_row.with_check;

    IF using_expr IS NOT NULL THEN
      using_expr := replace(using_expr, 'auth.uid()', '(select auth.uid())');
      using_expr := replace(using_expr, 'auth.jwt()', '(select auth.jwt())');
      using_expr := replace(using_expr, 'auth.role()', '(select auth.role())');
      using_expr := replace(using_expr, 'auth.email()', '(select auth.email())');
    END IF;

    IF check_expr IS NOT NULL THEN
      check_expr := replace(check_expr, 'auth.uid()', '(select auth.uid())');
      check_expr := replace(check_expr, 'auth.jwt()', '(select auth.jwt())');
      check_expr := replace(check_expr, 'auth.role()', '(select auth.role())');
      check_expr := replace(check_expr, 'auth.email()', '(select auth.email())');
    END IF;

    alter_sql := format('ALTER POLICY %I ON %I.%I',
      policy_row.policyname, policy_row.schemaname, policy_row.tablename);

    IF using_expr IS NOT NULL THEN
      alter_sql := alter_sql || format(' USING (%s)', using_expr);
    END IF;
    IF check_expr IS NOT NULL THEN
      alter_sql := alter_sql || format(' WITH CHECK (%s)', check_expr);
    END IF;

    EXECUTE alter_sql;
    changed_count := changed_count + 1;
  END LOOP;

  RAISE NOTICE 'Optimized % RLS policies by caching request auth context.', changed_count;
END $$;
