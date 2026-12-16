alter table public.email_campaign_plans
  add column if not exists recurrence_days integer[] not null default '{}',
  add column if not exists delivery_times time[] not null default '{}',
  add column if not exists recurrence_enabled boolean not null default false,
  add column if not exists paused_at timestamptz,
  add column if not exists last_dispatch_key text;

alter table public.email_campaign_plans
  drop constraint if exists email_campaign_plans_recurrence_days_check;
alter table public.email_campaign_plans
  add constraint email_campaign_plans_recurrence_days_check
  check (recurrence_days <@ array[0,1,2,3,4,5,6]::integer[]);

alter table public.email_campaign_plans
  drop constraint if exists email_campaign_plans_delivery_times_check;
alter table public.email_campaign_plans
  add constraint email_campaign_plans_delivery_times_check
  check (cardinality(delivery_times) <= 4);

create index if not exists email_campaign_plans_due_recurring_idx
  on public.email_campaign_plans(status, next_run_at)
  where status = 'scheduled' and recurrence_enabled = true;

create or replace function public.calculate_next_email_campaign_run(
  p_after timestamptz,
  p_timezone text,
  p_days integer[],
  p_times time[]
) returns timestamptz
language plpgsql immutable
set search_path = public, pg_temp
as $$
declare
  v_local timestamp;
  v_candidate timestamp;
  v_day integer;
  v_time time;
  v_best timestamptz;
  v_offset integer;
begin
  if p_after is null or coalesce(array_length(p_days,1),0)=0 or coalesce(array_length(p_times,1),0)=0 then
    return null;
  end if;
  v_local := p_after at time zone p_timezone;
  for v_offset in 0..14 loop
    v_candidate := date_trunc('day',v_local) + make_interval(days => v_offset);
    v_day := extract(dow from v_candidate)::integer;
    if v_day = any(p_days) then
      foreach v_time in array p_times loop
        if v_candidate::date + v_time > v_local then
          if v_best is null or ((v_candidate::date + v_time) at time zone p_timezone) < v_best then
            v_best := (v_candidate::date + v_time) at time zone p_timezone;
          end if;
        end if;
      end loop;
    end if;
    if v_best is not null then return v_best; end if;
  end loop;
  return null;
end;
$$;
revoke all on function public.calculate_next_email_campaign_run(timestamptz,text,integer[],time[]) from public,anon,authenticated;
grant execute on function public.calculate_next_email_campaign_run(timestamptz,text,integer[],time[]) to service_role;
