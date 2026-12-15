-- Central, platform-managed Resend infrastructure and tenant-isolated email settings.
create table if not exists public.platform_provider_secret_references (
  provider_key text primary key check (provider_key = 'resend'),
  vault_secret_id uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.platform_provider_secret_references enable row level security;
revoke all on public.platform_provider_secret_references from public, anon, authenticated;
grant all on public.platform_provider_secret_references to service_role;

create or replace function public.store_platform_provider_secret(p_provider_key text,p_secret text,p_name text default null)
returns uuid language plpgsql security definer set search_path=public,vault,pg_temp as $$
declare v_id uuid;
begin
  if auth.role() <> 'service_role' then raise exception 'service role required'; end if;
  if p_provider_key <> 'resend' or p_secret is null or length(trim(p_secret)) < 8 then raise exception 'invalid platform secret'; end if;
  select vault_secret_id into v_id from public.platform_provider_secret_references where provider_key=p_provider_key for update;
  if v_id is null then
    v_id := vault.create_secret(p_secret,coalesce(p_name,'DSP CRM Resend'),'DSP CRM central email provider');
    insert into public.platform_provider_secret_references(provider_key,vault_secret_id) values(p_provider_key,v_id);
  else
    perform vault.update_secret(v_id,p_secret,coalesce(p_name,'DSP CRM Resend'),'DSP CRM central email provider');
    update public.platform_provider_secret_references set updated_at=now() where provider_key=p_provider_key;
  end if;
  return v_id;
end; $$;

create or replace function public.get_platform_provider_secret(p_provider_key text)
returns text language plpgsql security definer set search_path=public,vault,pg_temp as $$
declare v_secret text;
begin
  if auth.role() <> 'service_role' then raise exception 'service role required'; end if;
  select ds.decrypted_secret into v_secret from public.platform_provider_secret_references r
  join vault.decrypted_secrets ds on ds.id=r.vault_secret_id where r.provider_key=p_provider_key;
  return v_secret;
end; $$;
revoke all on function public.store_platform_provider_secret(text,text,text) from public,anon,authenticated;
revoke all on function public.get_platform_provider_secret(text) from public,anon,authenticated;
grant execute on function public.store_platform_provider_secret(text,text,text) to service_role;
grant execute on function public.get_platform_provider_secret(text) to service_role;

create table if not exists public.email_sender_profiles (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  sender_name text not null,
  sender_email text not null,
  reply_to_email text,
  signature_html text,
  footer_text text,
  tracking_clicks boolean not null default false,
  tracking_opens boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.email_sender_profiles enable row level security;
drop policy if exists email_sender_profiles_org_read on public.email_sender_profiles;
create policy email_sender_profiles_org_read on public.email_sender_profiles for select to authenticated
using (exists(select 1 from public.organization_members m where m.organization_id=email_sender_profiles.organization_id and m.user_id=(select auth.uid()) and m.membership_status='active'));
drop policy if exists email_sender_profiles_org_insert on public.email_sender_profiles;
create policy email_sender_profiles_org_insert on public.email_sender_profiles for insert to authenticated
with check (exists(select 1 from public.organization_members m where m.organization_id=email_sender_profiles.organization_id and m.user_id=(select auth.uid()) and m.membership_status='active'));
drop policy if exists email_sender_profiles_org_update on public.email_sender_profiles;
create policy email_sender_profiles_org_update on public.email_sender_profiles for update to authenticated
using (exists(select 1 from public.organization_members m where m.organization_id=email_sender_profiles.organization_id and m.user_id=(select auth.uid()) and m.membership_status='active'))
with check (exists(select 1 from public.organization_members m where m.organization_id=email_sender_profiles.organization_id and m.user_id=(select auth.uid()) and m.membership_status='active'));
grant select,insert,update on public.email_sender_profiles to authenticated;
grant all on public.email_sender_profiles to service_role;

create table if not exists public.email_usage_daily (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  usage_date date not null default (now() at time zone 'utc')::date,
  reserved integer not null default 0 check(reserved>=0),
  sent integer not null default 0 check(sent>=0),
  failed integer not null default 0 check(failed>=0),
  primary key(organization_id,usage_date)
);
alter table public.email_usage_daily enable row level security;
drop policy if exists email_usage_daily_org_read on public.email_usage_daily;
create policy email_usage_daily_org_read on public.email_usage_daily for select to authenticated
using (exists(select 1 from public.organization_members m where m.organization_id=email_usage_daily.organization_id and m.user_id=(select auth.uid()) and m.membership_status='active'));
grant select on public.email_usage_daily to authenticated;
grant all on public.email_usage_daily to service_role;

create table if not exists public.email_platform_usage_daily (
  usage_date date primary key default (now() at time zone 'utc')::date,
  reserved integer not null default 0 check(reserved>=0),
  sent integer not null default 0 check(sent>=0),
  failed integer not null default 0 check(failed>=0)
);
alter table public.email_platform_usage_daily enable row level security;
revoke all on public.email_platform_usage_daily from public,anon,authenticated;
grant all on public.email_platform_usage_daily to service_role;

create table if not exists public.email_quota_reservations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  usage_date date not null default (now() at time zone 'utc')::date,
  status text not null default 'reserved' check(status in ('reserved','sent','failed','released')),
  created_at timestamptz not null default now(),
  completed_at timestamptz
);
alter table public.email_quota_reservations enable row level security;
revoke all on public.email_quota_reservations from public,anon,authenticated;
grant all on public.email_quota_reservations to service_role;

create or replace function public.reserve_email_quota(p_organization_id uuid,p_org_daily_limit integer,p_platform_daily_limit integer)
returns uuid language plpgsql security definer set search_path=public,pg_temp as $$
declare v_date date := (now() at time zone 'utc')::date; v_id uuid;
begin
  if auth.role() <> 'service_role' then raise exception 'service role required'; end if;
  if p_org_daily_limit<1 or p_platform_daily_limit<1 then raise exception 'email quota unavailable'; end if;
  insert into public.email_usage_daily(organization_id,usage_date) values(p_organization_id,v_date) on conflict do nothing;
  update public.email_usage_daily set reserved=reserved+1
   where organization_id=p_organization_id and usage_date=v_date and sent+reserved<p_org_daily_limit;
  if not found then raise exception 'organisation daily email quota reached'; end if;
  insert into public.email_platform_usage_daily(usage_date) values(v_date) on conflict do nothing;
  update public.email_platform_usage_daily set reserved=reserved+1
   where usage_date=v_date and sent+reserved<p_platform_daily_limit;
  if not found then
    update public.email_usage_daily set reserved=greatest(0,reserved-1) where organization_id=p_organization_id and usage_date=v_date;
    raise exception 'platform daily email quota reached';
  end if;
  insert into public.email_quota_reservations(organization_id,usage_date) values(p_organization_id,v_date) returning id into v_id;
  return v_id;
end; $$;

create or replace function public.finish_email_quota(p_reservation_id uuid,p_status text)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare v public.email_quota_reservations%rowtype;
begin
  if auth.role() <> 'service_role' then raise exception 'service role required'; end if;
  if p_status not in ('sent','failed','released') then raise exception 'invalid quota status'; end if;
  select * into v from public.email_quota_reservations where id=p_reservation_id for update;
  if not found or v.status<>'reserved' then return; end if;
  update public.email_quota_reservations set status=p_status,completed_at=now() where id=p_reservation_id;
  update public.email_usage_daily set reserved=greatest(0,reserved-1),sent=sent+case when p_status='sent' then 1 else 0 end,failed=failed+case when p_status='failed' then 1 else 0 end
   where organization_id=v.organization_id and usage_date=v.usage_date;
  update public.email_platform_usage_daily set reserved=greatest(0,reserved-1),sent=sent+case when p_status='sent' then 1 else 0 end,failed=failed+case when p_status='failed' then 1 else 0 end
   where usage_date=v.usage_date;
end; $$;
revoke all on function public.reserve_email_quota(uuid,integer,integer) from public,anon,authenticated;
revoke all on function public.finish_email_quota(uuid,text) from public,anon,authenticated;
grant execute on function public.reserve_email_quota(uuid,integer,integer) to service_role;
grant execute on function public.finish_email_quota(uuid,text) to service_role;

create table if not exists public.email_campaigns (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  name text not null,
  subject text not null,
  html_content text not null,
  status text not null default 'draft' check(status in ('draft','scheduled','sending','sent','partially_sent','failed','cancelled')),
  scheduled_at timestamptz,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.email_campaigns enable row level security;
drop policy if exists email_campaigns_org_all on public.email_campaigns;
create policy email_campaigns_org_all on public.email_campaigns for all to authenticated
using (exists(select 1 from public.organization_members m where m.organization_id=email_campaigns.organization_id and m.user_id=(select auth.uid()) and m.membership_status='active'))
with check (exists(select 1 from public.organization_members m where m.organization_id=email_campaigns.organization_id and m.user_id=(select auth.uid()) and m.membership_status='active'));
grant select,insert,update,delete on public.email_campaigns to authenticated;
grant all on public.email_campaigns to service_role;

create table if not exists public.email_campaign_recipients (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  campaign_id uuid references public.email_campaigns(id) on delete cascade,
  contact_id uuid references public.contacts(id) on delete set null,
  email text not null,
  provider_message_id text,
  status text not null default 'queued' check(status in ('queued','sent','delivered','bounced','complained','opened','clicked','failed','unsubscribed')),
  error_detail text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.email_campaign_recipients enable row level security;
drop policy if exists email_campaign_recipients_org_read on public.email_campaign_recipients;
create policy email_campaign_recipients_org_read on public.email_campaign_recipients for select to authenticated
using (exists(select 1 from public.organization_members m where m.organization_id=email_campaign_recipients.organization_id and m.user_id=(select auth.uid()) and m.membership_status='active'));
grant select on public.email_campaign_recipients to authenticated;
grant all on public.email_campaign_recipients to service_role;

create table if not exists public.email_suppressions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  email text not null,
  reason text not null check(reason in ('unsubscribe','hard_bounce','complaint','manual')),
  source text not null default 'crm',
  created_at timestamptz not null default now(),
  unique(organization_id,email)
);
alter table public.email_suppressions enable row level security;
drop policy if exists email_suppressions_org_read on public.email_suppressions;
create policy email_suppressions_org_read on public.email_suppressions for select to authenticated
using (exists(select 1 from public.organization_members m where m.organization_id=email_suppressions.organization_id and m.user_id=(select auth.uid()) and m.membership_status='active'));
grant select on public.email_suppressions to authenticated;
grant all on public.email_suppressions to service_role;

create table if not exists public.email_events (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid references public.organizations(id) on delete cascade,
  campaign_id uuid references public.email_campaigns(id) on delete set null,
  recipient_id uuid references public.email_campaign_recipients(id) on delete set null,
  provider_message_id text,
  event_type text not null,
  payload jsonb not null default '{}'::jsonb,
  occurred_at timestamptz not null default now()
);
alter table public.email_events enable row level security;
drop policy if exists email_events_org_read on public.email_events;
create policy email_events_org_read on public.email_events for select to authenticated
using (organization_id is not null and exists(select 1 from public.organization_members m where m.organization_id=email_events.organization_id and m.user_id=(select auth.uid()) and m.membership_status='active'));
grant select on public.email_events to authenticated;
grant all on public.email_events to service_role;

create index if not exists email_campaigns_org_created_idx on public.email_campaigns(organization_id,created_at desc);
create index if not exists email_recipients_org_created_idx on public.email_campaign_recipients(organization_id,created_at desc);
create index if not exists email_events_provider_message_idx on public.email_events(provider_message_id);
