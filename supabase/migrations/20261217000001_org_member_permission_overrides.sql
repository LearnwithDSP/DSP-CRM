-- Explicit per-user module permission grants and revocations within a workspace.
create table if not exists public.organization_member_permission_overrides (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  permission_key text not null,
  granted boolean not null default true,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (organization_id, user_id, permission_key)
);
create index if not exists organization_member_permission_overrides_user_idx
  on public.organization_member_permission_overrides(organization_id,user_id);
alter table public.organization_member_permission_overrides enable row level security;
revoke all on public.organization_member_permission_overrides from public, anon, authenticated;
grant all on public.organization_member_permission_overrides to service_role;
