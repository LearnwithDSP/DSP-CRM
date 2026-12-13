-- Tenant-safe WhatsApp inbound processing.
-- Only server-side service_role can map phone numbers or invoke the processor.

create table if not exists public.whatsapp_phone_number_mappings (
  phone_number_id text primary key,
  waba_id text,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  display_phone_number text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint whatsapp_phone_number_mappings_phone_number_id_nonempty check (length(trim(phone_number_id)) > 0)
);

create index if not exists whatsapp_phone_number_mappings_org_idx
  on public.whatsapp_phone_number_mappings (organization_id);

alter table public.whatsapp_phone_number_mappings enable row level security;
revoke all on table public.whatsapp_phone_number_mappings from anon, authenticated, public;
grant all on table public.whatsapp_phone_number_mappings to service_role;

alter table public.contacts add column if not exists whatsapp_phone_e164 text;
create unique index if not exists contacts_org_whatsapp_phone_e164_uidx
  on public.contacts (organization_id, whatsapp_phone_e164)
  where whatsapp_phone_e164 is not null;

create unique index if not exists inbox_threads_org_channel_external_uidx
  on public.inbox_threads (organization_id, channel, external_thread_id)
  where external_thread_id is not null;

create unique index if not exists inbox_messages_org_provider_message_uidx
  on public.inbox_messages (organization_id, provider_message_id)
  where provider_message_id is not null;

create or replace function public.process_whatsapp_webhook_event(p_event_hash text)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_event public.whatsapp_webhook_events%rowtype;
  v_entry jsonb;
  v_change jsonb;
  v_value jsonb;
  v_metadata jsonb;
  v_message jsonb;
  v_mapping public.whatsapp_phone_number_mappings%rowtype;
  v_phone_id text;
  v_waba_id text;
  v_sender text;
  v_phone_e164 text;
  v_profile_name text;
  v_message_id text;
  v_message_type text;
  v_body text;
  v_timestamp timestamptz;
  v_contact_id uuid;
  v_thread_id uuid;
  v_inserted integer := 0;
  v_seen integer := 0;
begin
  select * into v_event
  from public.whatsapp_webhook_events
  where event_hash = p_event_hash
  for update;

  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;

  if v_event.processed_at is not null then
    return jsonb_build_object('status', 'already_processed');
  end if;

  if v_event.object <> 'whatsapp_business_account' then
    update public.whatsapp_webhook_events
      set processed_at = now(), processing_error = null
      where event_hash = p_event_hash;
    return jsonb_build_object('status', 'ignored_object');
  end if;

  for v_entry in select value from jsonb_array_elements(coalesce(v_event.payload->'entry', '[]'::jsonb))
  loop
    v_waba_id := v_entry->>'id';
    for v_change in select value from jsonb_array_elements(coalesce(v_entry->'changes', '[]'::jsonb))
    loop
      if v_change->>'field' <> 'messages' then
        continue;
      end if;

      v_value := v_change->'value';
      v_metadata := v_value->'metadata';
      v_phone_id := v_metadata->>'phone_number_id';

      select * into v_mapping
      from public.whatsapp_phone_number_mappings
      where phone_number_id = v_phone_id
        and (waba_id is null or waba_id = v_waba_id);

      if not found then
        update public.whatsapp_webhook_events
          set processing_error = 'No organization mapping configured for WhatsApp phone_number_id: ' || coalesce(v_phone_id, 'missing')
          where event_hash = p_event_hash;
        return jsonb_build_object('status', 'unmapped_phone_number', 'phone_number_id', v_phone_id);
      end if;

      for v_message in select value from jsonb_array_elements(coalesce(v_value->'messages', '[]'::jsonb))
      loop
        v_seen := v_seen + 1;
        v_sender := regexp_replace(coalesce(v_message->>'from', ''), '[^0-9]', '', 'g');
        v_message_id := v_message->>'id';
        v_message_type := coalesce(v_message->>'type', 'unknown');

        if v_sender = '' or v_message_id is null then
          continue;
        end if;

        v_phone_e164 := '+' || v_sender;
        v_profile_name := nullif(v_value->'contacts'->0->'profile'->>'name', '');

        v_body := case
          when v_message_type = 'text' then coalesce(v_message->'text'->>'body', '[Text message]')
          when v_message_type = 'button' then coalesce(v_message->'button'->>'text', '[Button reply]')
          when v_message_type = 'interactive' then coalesce(v_message->'interactive'->'button_reply'->>'title', v_message->'interactive'->'list_reply'->>'title', '[Interactive reply]')
          else '[' || v_message_type || ' message]'
        end;

        v_timestamp := case
          when coalesce(v_message->>'timestamp', '') ~ '^[0-9]+$'
            then to_timestamp((v_message->>'timestamp')::double precision)
          else now()
        end;

        select id into v_contact_id
        from public.contacts
        where organization_id = v_mapping.organization_id
          and whatsapp_phone_e164 = v_phone_e164
        limit 1;

        if v_contact_id is null then
          insert into public.contacts (
            organization_id, full_name, first_name, last_name, phone, whatsapp,
            whatsapp_phone_e164, source, lead_source, consent, consent_status,
            source_system, source_table, source_record_id
          )
          values (
            v_mapping.organization_id,
            coalesce(v_profile_name, v_phone_e164),
            coalesce(v_profile_name, v_phone_e164),
            '',
            v_phone_e164,
            v_phone_e164,
            v_phone_e164,
            'WhatsApp',
            'WhatsApp',
            false,
            'unknown',
            'whatsapp',
            'whatsapp_messages',
            v_message_id
          )
          on conflict (organization_id, whatsapp_phone_e164)
            where whatsapp_phone_e164 is not null
          do update set
            full_name = case
              when excluded.full_name <> excluded.whatsapp_phone_e164 then excluded.full_name
              else public.contacts.full_name
            end,
            updated_at = now()
          returning id into v_contact_id;
        elsif v_profile_name is not null then
          update public.contacts
          set full_name = v_profile_name, updated_at = now()
          where id = v_contact_id
            and (full_name is null or full_name = phone);
        end if;

        insert into public.inbox_threads (
          organization_id, contact_id, channel, external_thread_id,
          subject, status, last_message_at
        )
        values (
          v_mapping.organization_id,
          v_contact_id,
          'whatsapp',
          'wa:' || v_phone_id || ':' || v_sender,
          'WhatsApp conversation',
          'open',
          v_timestamp
        )
        on conflict (organization_id, channel, external_thread_id)
          where external_thread_id is not null
        do update set
          contact_id = coalesce(public.inbox_threads.contact_id, excluded.contact_id),
          last_message_at = greatest(public.inbox_threads.last_message_at, excluded.last_message_at)
        returning id into v_thread_id;

        insert into public.inbox_messages (
          organization_id, thread_id, direction, sender_name, body,
          delivery_status, provider_message_id, created_at
        )
        values (
          v_mapping.organization_id, v_thread_id, 'inbound',
          coalesce(v_profile_name, v_phone_e164), v_body,
          'received', v_message_id, v_timestamp
        )
        on conflict (organization_id, provider_message_id)
          where provider_message_id is not null
        do nothing;

        if found then
          v_inserted := v_inserted + 1;
        end if;
      end loop;
    end loop;
  end loop;

  update public.whatsapp_webhook_events
    set processed_at = now(), processing_error = null
    where event_hash = p_event_hash;

  return jsonb_build_object('status', 'processed', 'messages_seen', v_seen, 'messages_inserted', v_inserted);
end;
$$;

revoke all on function public.process_whatsapp_webhook_event(text) from public, anon, authenticated;
grant execute on function public.process_whatsapp_webhook_event(text) to service_role;
