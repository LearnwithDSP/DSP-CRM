-- Durable approval and dispatch audit trail for Paddy AI email campaigns.
alter table public.email_campaign_plans
  add column if not exists approval_status text not null default 'pending'
    check (approval_status in ('pending','approved','rejected','revoked')),
  add column if not exists approved_by uuid references auth.users(id),
  add column if not exists approved_at timestamptz,
  add column if not exists approval_note text,
  add column if not exists dispatch_lock_until timestamptz,
  add column if not exists dispatch_attempts integer not null default 0;

alter table public.email_campaign_plan_runs
  drop constraint if exists email_campaign_plan_runs_status_check;
alter table public.email_campaign_plan_runs
  add constraint email_campaign_plan_runs_status_check
  check (status in ('queued','sending','sent','delivered','bounced','complained','failed','skipped','suppressed'));

create table if not exists public.email_campaign_plan_approvals (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references public.email_campaign_plans(id) on delete cascade,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  actor_user_id uuid not null references auth.users(id),
  action text not null check (action in ('approved','rejected','revoked')),
  note text,
  created_at timestamptz not null default now()
);
create index if not exists email_campaign_plan_approvals_campaign_idx
  on public.email_campaign_plan_approvals(campaign_id,created_at desc);
alter table public.email_campaign_plan_approvals enable row level security;
revoke all on public.email_campaign_plan_approvals from public,anon,authenticated;
grant all on public.email_campaign_plan_approvals to service_role;

create table if not exists public.email_campaign_webhook_events (
  id uuid primary key default gen_random_uuid(),
  provider text not null default 'resend',
  provider_event_id text not null,
  provider_message_id text,
  event_type text not null,
  payload jsonb not null default '{}'::jsonb,
  received_at timestamptz not null default now(),
  unique(provider,provider_event_id)
);
alter table public.email_campaign_webhook_events enable row level security;
revoke all on public.email_campaign_webhook_events from public,anon,authenticated;
grant all on public.email_campaign_webhook_events to service_role;

create index if not exists email_campaign_plan_runs_provider_idx
  on public.email_campaign_plan_runs(provider_message_id) where provider_message_id is not null;
