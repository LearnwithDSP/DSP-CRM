-- Make Gmail thread upserts inferable by PostgREST/PostgreSQL.
-- A normal UNIQUE index still permits multiple NULL external_thread_id values,
-- while enforcing uniqueness for provider thread IDs.
DROP INDEX IF EXISTS public.inbox_threads_org_channel_external_uidx;

CREATE UNIQUE INDEX IF NOT EXISTS inbox_threads_org_channel_external_uidx
  ON public.inbox_threads (organization_id, channel, external_thread_id);

COMMENT ON INDEX public.inbox_threads_org_channel_external_uidx IS
  'Workspace-scoped provider thread identity; NULL external IDs remain distinct.';
