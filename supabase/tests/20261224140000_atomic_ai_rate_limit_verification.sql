-- Read-only verification for the shared atomic AI rate-limit migration.
DO $$
DECLARE
  v_rls BOOLEAN;
  v_fn SECURITY DEFINER;
  v_public_exec BOOLEAN;
  v_service_exec BOOLEAN;
BEGIN
  SELECT c.relrowsecurity INTO v_rls
  FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname='public' AND c.relname='rate_limit_buckets';

  IF v_rls IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'RLS is not enabled on rate_limit_buckets.';
  END IF;

  SELECT p.prosecdef INTO v_fn
  FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
  WHERE n.nspname='public' AND p.proname='consume_rate_limit_bucket'
    AND pg_get_function_identity_arguments(p.oid)='p_bucket_key text, p_window_seconds integer, p_max_requests integer';

  IF v_fn IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'consume_rate_limit_bucket is not SECURITY DEFINER or is missing.';
  END IF;

  SELECT has_function_privilege('anon', 'public.consume_rate_limit_bucket(text,integer,integer)', 'EXECUTE')
      OR has_function_privilege('authenticated', 'public.consume_rate_limit_bucket(text,integer,integer)', 'EXECUTE')
    INTO v_public_exec;

  IF v_public_exec THEN
    RAISE EXCEPTION 'Untrusted roles can execute consume_rate_limit_bucket.';
  END IF;

  SELECT has_function_privilege('service_role', 'public.consume_rate_limit_bucket(text,integer,integer)', 'EXECUTE')
    INTO v_service_exec;

  IF NOT v_service_exec THEN
    RAISE EXCEPTION 'service_role cannot execute consume_rate_limit_bucket.';
  END IF;
END $$;
