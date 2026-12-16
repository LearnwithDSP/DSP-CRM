create table if not exists public.email_campaign_plans (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  created_by uuid not null references auth.users(id) on delete cascade,
  name text not null,
  subject text not null,
  html_content text not null,
  audience_segment text not null default 'all',
  scheduled_at timestamptz,
  timezone text not null default 'Africa/Lagos',
  recurrence_days integer[] not null default '{}',
  delivery_times time[] not null default '{}',
  recurrence_enabled boolean not null default false,
  next_run_at timestamptz,
  status text not null default 'draft' check (status in ('draft','scheduled','sending','sent','paused','failed')),
  last_run_at timestamptz,
  paused_at timestamptz,
  last_dispatch_key text,
  sent_count integer not null default 0,
  failed_count integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists email_campaign_plans_due_idx on public.email_campaign_plans(status,next_run_at) where status='scheduled';
create index if not exists email_campaign_plans_org_idx on public.email_campaign_plans(organization_id,created_at desc);
alter table public.email_campaign_plans enable row level security;
revoke all on public.email_campaign_plans from public,anon,authenticated;
grant all on public.email_campaign_plans to service_role;

create table if not exists public.email_campaign_plan_runs (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references public.email_campaign_plans(id) on delete cascade,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  recipient_email text not null,
  contact_id uuid,
  provider_message_id text,
  status text not null check(status in ('sent','failed','skipped')),
  error_message text,
  sent_at timestamptz not null default now()
);
create index if not exists email_campaign_plan_runs_campaign_idx on public.email_campaign_plan_runs(campaign_id,sent_at desc);
alter table public.email_campaign_plan_runs enable row level security;
revoke all on public.email_campaign_plan_runs from public,anon,authenticated;
grant all on public.email_campaign_plan_runs to service_role;
