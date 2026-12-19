-- Gmail messages are imported idempotently per workspace. Provider IDs are scoped
-- by organization because different connected Gmail accounts may share data IDs.
create unique index if not exists inbox_messages_org_provider_message_uidx
  on public.inbox_messages (organization_id, provider_message_id)
  where provider_message_id is not null;

-- Gmail thread IDs must map to one email thread per workspace.
create unique index if not exists inbox_threads_org_channel_external_uidx
  on public.inbox_threads (organization_id, channel, external_thread_id)
  where external_thread_id is not null;
