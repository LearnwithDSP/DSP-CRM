-- Audit history must survive account deletion without being rewritten.
-- Keep actor_user_id as a historical UUID, not a live FK to user_profiles.
-- This prevents the immutable-audit trigger from blocking Supabase Auth user deletion.
ALTER TABLE public.audit_logs
  DROP CONSTRAINT IF EXISTS audit_logs_actor_user_id_fkey;
