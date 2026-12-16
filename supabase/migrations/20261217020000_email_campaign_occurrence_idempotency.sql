alter table public.email_campaign_plans
  add column if not exists recurrence_enabled boolean not null default false,
  add column if not exists delivery_times time[] not null default '{}',
  add column if not exists paused_at timestamptz,
  add column if not exists audience_contact_ids uuid[] not null default '{}';

alter table public.email_campaign_plan_runs
  add column if not exists scheduled_for timestamptz,
  add column if not exists attempt_count integer not null default 1,
  add column if not exists updated_at timestamptz not null default now();

create unique index if not exists email_campaign_plan_runs_occurrence_recipient_uidx
  on public.email_campaign_plan_runs(campaign_id, scheduled_for, lower(recipient_email))
  where scheduled_for is not null;

create index if not exists email_campaign_plan_runs_org_status_idx
  on public.email_campaign_plan_runs(organization_id, status, sent_at desc);

create or replace function public.calculate_next_email_campaign_run(
  p_after timestamptz,
  p_timezone text,
  p_days integer[],
  p_times time[]
) returns timestamptz
language plpgsql
stable
set search_path = public, pg_temp
as $$
declare
  v_local_date date;
  v_candidate timestamptz;
  v_best timestamptz := null;
  v_day integer;
  v_time time;
  v_i integer;
begin
  if coalesce(array_length(p_days,1),0)=0 or coalesce(array_length(p_times,1),0)=0 then
    return null;
  end if;
  if not exists(select 1 from pg_timezone_names where name=p_timezone) then
    raise exception 'Invalid timezone';
  end if;
  v_local_date := (p_after at time zone p_timezone)::date;
  for v_i in 0..13 loop
    foreach v_day in array p_days loop
      if extract(isodow from (v_local_date+v_i))::integer=v_day then
        foreach v_time in array p_times loop
          v_candidate := ((v_local_date+v_i)::timestamp + v_time) at time zone p_timezone;
          if v_candidate > p_after and (v_best is null or v_candidate < v_best) then
            v_best := v_candidate;
          end if;
        end loop;
      end if;
    end loop;
  end loop;
  return v_best;
end;
$$;
revoke all on function public.calculate_next_email_campaign_run(timestamptz,text,integer[],time[]) from public,anon,authenticated;
grant execute on function public.calculate_next_email_campaign_run(timestamptz,text,integer[],time[]) to service_role;

create or replace function public.pause_email_campaign_plan(p_campaign_id uuid, p_organization_id uuid)
returns boolean language plpgsql security definer set search_path=public,pg_temp as $$
declare v_updated integer;
begin
  update public.email_campaign_plans set status='paused',paused_at=now(),updated_at=now()
   where id=p_campaign_id and organization_id=p_organization_id and status in ('scheduled','draft','failed');
  get diagnostics v_updated=row_count;
  return v_updated=1;
end; $$;
revoke all on function public.pause_email_campaign_plan(uuid,uuid) from public,anon,authenticated;
grant execute on function public.pause_email_campaign_plan(uuid,uuid) to service_role;

create or replace function public.resume_email_campaign_plan(p_campaign_id uuid, p_organization_id uuid)
returns boolean language plpgsql security definer set search_path=public,pg_temp as $$
declare v_campaign public.email_campaign_plans%rowtype; v_next timestamptz;
begin
  select * into v_campaign from public.email_campaign_plans where id=p_campaign_id and organization_id=p_organization_id for update;
  if not found or v_campaign.status<>'paused' then return false; end if;
  if v_campaign.recurrence_enabled then
    v_next:=public.calculate_next_email_campaign_run(now(),v_campaign.timezone,v_campaign.recurrence_days,v_campaign.delivery_times);
  else
    v_next:=greatest(coalesce(v_campaign.scheduled_at,now()),now());
  end if;
  if v_next is null then return false; end if;
  update public.email_campaign_plans set status='scheduled',paused_at=null,next_run_at=v_next,updated_at=now()
   where id=p_campaign_id and organization_id=p_organization_id;
  return true;
end; $$;
revoke all on function public.resume_email_campaign_plan(uuid,uuid) from public,anon,authenticated;
grant execute on function public.resume_email_campaign_plan(uuid,uuid) to service_role;
