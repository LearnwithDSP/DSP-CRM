-- Read-only catalog verification for the atomic AI rate-limit migration.
DO $$
DECLARE
  v_rls BOOLEAN;
  v_security_definer BOOLEAN;
  v_anon_exec BOOLEAN;
  v_auth_exec BOOLEAN;
  v_service_exec BOOLEAN;
BEGIN
  SELECT c.relrowsecurity INTO v_rls
  FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname='public' AND c.relname='rate_limit_buckets';
  IF v_rls IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'RLS is not enabled on public.rate_limit_buckets.';
  END IF;

  SELECT p.prosecdef INTO v_security_definer
  FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
  WHERE n.nspname='public' AND p.proname='consume_rate_limit_bucket'
    AND pg_get_function_identity_arguments(p.oid)='p_bucket_key text, p_window_seconds integer, p_max_requests integer';
  IF v_security_definer IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'consume_rate_limit_bucket is missing or not SECURITY DEFINER.';
  END IF;

  SELECT has_function_privilege('anon', 'public.consume_rate_limit_bucket(text,integer,integer)', 'EXECUTE'),
         has_function_privilege('authenticated', 'public.consume_rate_limit_bucket(text,integer,integer)', 'EXECUTE'),
         has_function_privilege('service_role', 'public.consume_rate_limit_bucket(text,integer,integer)', 'EXECUTE')
    INTO v_anon_exec, v_auth_exec, v_service_exec;

  IF v_anon_exec OR v_auth_exec OR NOT v_service_exec THEN
    RAISE EXCEPTION 'Unexpected consume_rate_limit_bucket execute grants (anon %, authenticated %, service_role %).',
      v_anon_exec, v_auth_exec, v_service_exec;
  END IF;
END $$;
