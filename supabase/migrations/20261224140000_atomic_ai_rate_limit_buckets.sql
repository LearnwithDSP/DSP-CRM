-- Globally shared atomic rate-limit buckets for expensive AI orchestration.
-- The table is intentionally invisible to authenticated/anon roles. Only the
-- service-role backend may execute the SECURITY DEFINER consume function.

CREATE TABLE IF NOT EXISTS public.rate_limit_buckets (
  bucket_key_hash TEXT PRIMARY KEY,
  window_started_at TIMESTAMPTZ NOT NULL,
  hit_count INTEGER NOT NULL CHECK (hit_count >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS rate_limit_buckets_updated_at_idx
  ON public.rate_limit_buckets (updated_at);

ALTER TABLE public.rate_limit_buckets ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.rate_limit_buckets FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.rate_limit_buckets TO service_role;

CREATE OR REPLACE FUNCTION public.consume_rate_limit_bucket(
  p_bucket_key TEXT,
  p_window_seconds INTEGER,
  p_max_requests INTEGER
)
RETURNS TABLE(allowed BOOLEAN, retry_after_seconds INTEGER, remaining_requests INTEGER)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_key_hash TEXT;
  v_now TIMESTAMPTZ := clock_timestamp();
  v_window_started_at TIMESTAMPTZ;
  v_hit_count INTEGER;
  v_expired BOOLEAN;
  v_retry_after INTEGER;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'service role required' USING ERRCODE = '42501';
  END IF;

  IF p_bucket_key IS NULL OR length(p_bucket_key) < 1 OR length(p_bucket_key) > 512 THEN
    RAISE EXCEPTION 'invalid rate-limit key';
  END IF;
  IF p_window_seconds IS NULL OR p_window_seconds < 1 OR p_window_seconds > 86400 THEN
    RAISE EXCEPTION 'invalid rate-limit window';
  END IF;
  IF p_max_requests IS NULL OR p_max_requests < 1 OR p_max_requests > 100000 THEN
    RAISE EXCEPTION 'invalid rate-limit maximum';
  END IF;

  -- Store only a SHA-256 key fingerprint, never the raw user/organization key.
  v_key_hash := encode(sha256(convert_to(p_bucket_key, 'UTF8')), 'hex');

  INSERT INTO public.rate_limit_buckets AS current_bucket
    (bucket_key_hash, window_started_at, hit_count, updated_at)
  VALUES (v_key_hash, v_now, 1, v_now)
  ON CONFLICT (bucket_key_hash) DO UPDATE
    SET window_started_at = CASE
          WHEN current_bucket.window_started_at + make_interval(secs => p_window_seconds) <= v_now
            THEN v_now
          ELSE current_bucket.window_started_at
        END,
        hit_count = CASE
          WHEN current_bucket.window_started_at + make_interval(secs => p_window_seconds) <= v_now
            THEN 1
          ELSE current_bucket.hit_count + 1
        END,
        updated_at = v_now
  RETURNING current_bucket.window_started_at, current_bucket.hit_count
    INTO v_window_started_at, v_hit_count;

  v_expired := v_window_started_at + make_interval(secs => p_window_seconds) <= v_now;
  v_retry_after := CASE
    WHEN v_expired THEN 0
    ELSE GREATEST(0, CEIL(EXTRACT(EPOCH FROM (v_window_started_at + make_interval(secs => p_window_seconds) - v_now)))::INTEGER)
  END;

  RETURN QUERY
  SELECT
    v_hit_count <= p_max_requests,
    v_retry_after,
    GREATEST(0, p_max_requests - v_hit_count);
END;
$$;

REVOKE ALL ON FUNCTION public.consume_rate_limit_bucket(TEXT, INTEGER, INTEGER)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_rate_limit_bucket(TEXT, INTEGER, INTEGER)
  TO service_role;
