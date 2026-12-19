create table if not exists public.crm_lead_segments (
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null references public.organizations(id) on delete cascade,
 name text not null check (char_length(trim(name)) between 2 and 100),
 description text not null default '',
 conditions jsonb not null default '[]'::jsonb check (jsonb_typeof(conditions)='array'),
 match_mode text not null default 'all' check (match_mode in ('all','any')),
 created_by uuid references auth.users(id) on delete set null,
 updated_by uuid references auth.users(id) on delete set null,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 unique(organization_id,name)
);
create index if not exists crm_lead_segments_org_updated_idx on public.crm_lead_segments(organization_id,updated_at desc);
alter table public.crm_lead_segments enable row level security;
revoke all on public.crm_lead_segments from anon,authenticated;
grant select,insert,update,delete on public.crm_lead_segments to service_role;
