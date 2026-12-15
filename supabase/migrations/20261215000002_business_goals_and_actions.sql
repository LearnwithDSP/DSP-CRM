-- Project-scoped business goals and execution actions.
-- RLS follows the CRM's existing organization authorization helpers.

create table if not exists public.business_goals (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  title text not null check (length(trim(title)) between 2 and 180),
  description text not null default '',
  metric_key text not null default 'custom',
  baseline_value numeric not null default 0,
  target_value numeric not null,
  current_value numeric not null default 0,
  unit text not null default 'count',
  starts_on date,
  due_on date,
  status text not null default 'active' check (status in ('draft','active','at_risk','completed','paused','cancelled')),
  owner_id uuid,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint business_goals_id_org_unique unique (id, organization_id),
  constraint business_goals_target_nonzero check (target_value <> 0),
  constraint business_goals_dates_valid check (starts_on is null or due_on is null or due_on >= starts_on)
);

create index if not exists business_goals_org_status_due_idx
  on public.business_goals (organization_id, status, due_on);

create table if not exists public.business_goal_actions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  goal_id uuid not null,
  title text not null check (length(trim(title)) between 2 and 180),
  description text not null default '',
  owner_id uuid,
  due_on date,
  expected_outcome text not null default '',
  actual_result text not null default '',
  status text not null default 'planned' check (status in ('planned','in_progress','blocked','completed','cancelled')),
  completed_at timestamptz,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint business_goal_actions_org_goal_fk
    foreign key (goal_id, organization_id)
    references public.business_goals(id, organization_id)
    on delete cascade
);

create index if not exists business_goal_actions_org_goal_status_idx
  on public.business_goal_actions (organization_id, goal_id, status, due_on);

alter table public.business_goals enable row level security;
alter table public.business_goal_actions enable row level security;

drop policy if exists business_goals_org_select on public.business_goals;
create policy business_goals_org_select on public.business_goals
  for select using (public.can_access_org(organization_id));

drop policy if exists business_goals_org_insert on public.business_goals;
create policy business_goals_org_insert on public.business_goals
  for insert with check (public.has_org_permission(organization_id, 'org.manage'));

drop policy if exists business_goals_org_update on public.business_goals;
create policy business_goals_org_update on public.business_goals
  for update using (public.has_org_permission(organization_id, 'org.manage'))
  with check (public.has_org_permission(organization_id, 'org.manage'));

drop policy if exists business_goals_org_delete on public.business_goals;
create policy business_goals_org_delete on public.business_goals
  for delete using (public.has_org_permission(organization_id, 'org.manage'));

drop policy if exists business_goal_actions_org_select on public.business_goal_actions;
create policy business_goal_actions_org_select on public.business_goal_actions
  for select using (public.can_access_org(organization_id));

drop policy if exists business_goal_actions_org_insert on public.business_goal_actions;
create policy business_goal_actions_org_insert on public.business_goal_actions
  for insert with check (
    public.has_org_permission(organization_id, 'org.manage')
    and exists (
      select 1 from public.business_goals g
      where g.id = goal_id and g.organization_id = business_goal_actions.organization_id
    )
  );

drop policy if exists business_goal_actions_org_update on public.business_goal_actions;
create policy business_goal_actions_org_update on public.business_goal_actions
  for update using (public.has_org_permission(organization_id, 'org.manage'))
  with check (
    public.has_org_permission(organization_id, 'org.manage')
    and exists (
      select 1 from public.business_goals g
      where g.id = goal_id and g.organization_id = business_goal_actions.organization_id
    )
  );

drop policy if exists business_goal_actions_org_delete on public.business_goal_actions;
create policy business_goal_actions_org_delete on public.business_goal_actions
  for delete using (public.has_org_permission(organization_id, 'org.manage'));

grant select, insert, update, delete on public.business_goals to authenticated;
grant select, insert, update, delete on public.business_goal_actions to authenticated;
