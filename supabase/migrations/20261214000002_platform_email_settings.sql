create table if not exists public.platform_email_settings (
  id boolean primary key default true check(id=true),
  sending_domain text,
  daily_limit integer not null default 100 check(daily_limit>0),
  default_org_daily_limit integer not null default 20 check(default_org_daily_limit>0),
  verified_at timestamptz,
  updated_at timestamptz not null default now()
);
alter table public.platform_email_settings enable row level security;
revoke all on public.platform_email_settings from public,anon,authenticated;
grant all on public.platform_email_settings to service_role;
insert into public.platform_email_settings(id) values(true) on conflict(id) do nothing;