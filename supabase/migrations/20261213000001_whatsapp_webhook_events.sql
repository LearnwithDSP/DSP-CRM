-- Durable, idempotent inbox for signed WhatsApp Cloud API webhook deliveries.
create table if not exists public.whatsapp_webhook_events (
  event_hash text primary key check (event_hash ~ '^[a-f0-9]{64}$'),
  object text not null default 'unknown',
  payload jsonb not null,
  received_at timestamptz not null default now(),
  processed_at timestamptz,
  processing_error text
);

create index if not exists whatsapp_webhook_events_received_at_idx
  on public.whatsapp_webhook_events (received_at desc);

alter table public.whatsapp_webhook_events enable row level security;
revoke all on table public.whatsapp_webhook_events from anon, authenticated;
grant all on table public.whatsapp_webhook_events to service_role;
