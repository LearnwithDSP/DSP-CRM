alter table public.platform_email_settings add column if not exists monthly_limit integer not null default 3000 check(monthly_limit>0);
alter table public.platform_email_settings add column if not exists default_org_monthly_limit integer not null default 500 check(default_org_monthly_limit>0);
create table if not exists public.email_usage_monthly (
 organization_id uuid not null references public.organizations(id) on delete cascade,
 usage_month date not null default date_trunc('month',now() at time zone 'utc')::date,
 reserved integer not null default 0 check(reserved>=0),
 sent integer not null default 0 check(sent>=0),
 failed integer not null default 0 check(failed>=0),
 primary key(organization_id,usage_month)
);
alter table public.email_usage_monthly enable row level security;
revoke all on public.email_usage_monthly from public,anon,authenticated;
grant all on public.email_usage_monthly to service_role;
create table if not exists public.email_platform_usage_monthly (
 usage_month date primary key default date_trunc('month',now() at time zone 'utc')::date,
 reserved integer not null default 0 check(reserved>=0),
 sent integer not null default 0 check(sent>=0),
 failed integer not null default 0 check(failed>=0)
);
alter table public.email_platform_usage_monthly enable row level security;
revoke all on public.email_platform_usage_monthly from public,anon,authenticated;
grant all on public.email_platform_usage_monthly to service_role;
alter table public.email_quota_reservations add column if not exists usage_month date not null default date_trunc('month',now() at time zone 'utc')::date;
create or replace function public.reserve_email_quota(p_organization_id uuid,p_org_daily_limit integer,p_platform_daily_limit integer,p_org_monthly_limit integer,p_platform_monthly_limit integer)
returns uuid language plpgsql security definer set search_path=public,pg_temp as $$
declare v_date date := (now() at time zone 'utc')::date; v_month date := date_trunc('month',now() at time zone 'utc')::date; v_id uuid;
begin
 if auth.role() <> 'service_role' then raise exception 'service role required'; end if;
 if least(p_org_daily_limit,p_platform_daily_limit,p_org_monthly_limit,p_platform_monthly_limit)<1 then raise exception 'email quota unavailable'; end if;
 insert into public.email_usage_daily(organization_id,usage_date) values(p_organization_id,v_date) on conflict do nothing;
 update public.email_usage_daily set reserved=reserved+1 where organization_id=p_organization_id and usage_date=v_date and sent+reserved<p_org_daily_limit;
 if not found then raise exception 'organisation daily email quota reached'; end if;
 insert into public.email_platform_usage_daily(usage_date) values(v_date) on conflict do nothing;
 update public.email_platform_usage_daily set reserved=reserved+1 where usage_date=v_date and sent+reserved<p_platform_daily_limit;
 if not found then raise exception 'platform daily email quota reached'; end if;
 insert into public.email_usage_monthly(organization_id,usage_month) values(p_organization_id,v_month) on conflict do nothing;
 update public.email_usage_monthly set reserved=reserved+1 where organization_id=p_organization_id and usage_month=v_month and sent+reserved<p_org_monthly_limit;
 if not found then raise exception 'organisation monthly email quota reached'; end if;
 insert into public.email_platform_usage_monthly(usage_month) values(v_month) on conflict do nothing;
 update public.email_platform_usage_monthly set reserved=reserved+1 where usage_month=v_month and sent+reserved<p_platform_monthly_limit;
 if not found then raise exception 'platform monthly email quota reached'; end if;
 insert into public.email_quota_reservations(organization_id,usage_date,usage_month) values(p_organization_id,v_date,v_month) returning id into v_id;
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
 update public.email_usage_daily set reserved=greatest(0,reserved-1),sent=sent+case when p_status='sent' then 1 else 0 end,failed=failed+case when p_status='failed' then 1 else 0 end where organization_id=v.organization_id and usage_date=v.usage_date;
 update public.email_platform_usage_daily set reserved=greatest(0,reserved-1),sent=sent+case when p_status='sent' then 1 else 0 end,failed=failed+case when p_status='failed' then 1 else 0 end where usage_date=v.usage_date;
 update public.email_usage_monthly set reserved=greatest(0,reserved-1),sent=sent+case when p_status='sent' then 1 else 0 end,failed=failed+case when p_status='failed' then 1 else 0 end where organization_id=v.organization_id and usage_month=v.usage_month;
 update public.email_platform_usage_monthly set reserved=greatest(0,reserved-1),sent=sent+case when p_status='sent' then 1 else 0 end,failed=failed+case when p_status='failed' then 1 else 0 end where usage_month=v.usage_month;
end; $$;
revoke all on function public.reserve_email_quota(uuid,integer,integer,integer,integer) from public,anon,authenticated;
grant execute on function public.reserve_email_quota(uuid,integer,integer,integer,integer) to service_role;