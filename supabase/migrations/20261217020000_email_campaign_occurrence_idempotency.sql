alter table public.email_campaign_plan_runs
  add column if not exists scheduled_for timestamptz,
  add column if not exists attempt_count integer not null default 1,
  add column if not exists updated_at timestamptz not null default now();

create unique index if not exists email_campaign_plan_runs_occurrence_recipient_uidx
  on public.email_campaign_plan_runs(campaign_id, scheduled_for, lower(recipient_email))
  where scheduled_for is not null;

create index if not exists email_campaign_plan_runs_org_status_idx
  on public.email_campaign_plan_runs(organization_id, status, sent_at desc);

create or replace function public.pause_email_campaign_plan(p_campaign_id uuid, p_organization_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare v_updated integer;
begin
  update public.email_campaign_plans
     set status='paused', paused_at=now(), updated_at=now()
   where id=p_campaign_id and organization_id=p_organization_id
     and status in ('scheduled','draft','failed');
  get diagnostics v_updated = row_count;
  return v_updated=1;
end;
$$;
revoke all on function public.pause_email_campaign_plan(uuid,uuid) from public,anon,authenticated;
grant execute on function public.pause_email_campaign_plan(uuid,uuid) to service_role;

create or replace function public.resume_email_campaign_plan(p_campaign_id uuid, p_organization_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare v_campaign public.email_campaign_plans%rowtype;
declare v_next timestamptz;
begin
  select * into v_campaign from public.email_campaign_plans
   where id=p_campaign_id and organization_id=p_organization_id
   for update;
  if not found or v_campaign.status <> 'paused' then return false; end if;
  if v_campaign.recurrence_enabled then
    v_next := public.calculate_next_email_campaign_run(now(),v_campaign.timezone,v_campaign.recurrence_days,v_campaign.delivery_times);
  else
    v_next := greatest(coalesce(v_campaign.scheduled_at,now()),now());
  end if;
  if v_next is null then return false; end if;
  update public.email_campaign_plans
     set status='scheduled', paused_at=null, next_run_at=v_next, updated_at=now()
   where id=p_campaign_id and organization_id=p_organization_id;
  return true;
end;
$$;
revoke all on function public.resume_email_campaign_plan(uuid,uuid) from public,anon,authenticated;
grant execute on function public.resume_email_campaign_plan(uuid,uuid) to service_role;
