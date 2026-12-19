-- Paddy AI Email Revenue & Conversion Studio
create table if not exists public.email_marketing_plans (
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null references public.organizations(id) on delete cascade,
 created_by uuid not null references auth.users(id) on delete cascade,
 name text not null,
 strategy_summary text not null default '',
 business_context jsonb not null default '{}'::jsonb,
 pillars jsonb not null default '[]'::jsonb,
 send_days integer[] not null default '{}',
 timezone text not null default 'Africa/Lagos',
 start_date date not null,
 end_date date not null,
 emails_per_week integer not null default 3 check (emails_per_week between 1 and 7),
 status text not null default 'active' check (status in ('draft','active','archived')),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 check (end_date >= start_date)
);
create index if not exists email_marketing_plans_org_idx
 on public.email_marketing_plans(organization_id,created_at desc);

create table if not exists public.email_marketing_topics (
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null references public.organizations(id) on delete cascade,
 plan_id uuid not null references public.email_marketing_plans(id) on delete cascade,
 send_date date not null,
 pillar text not null default '',
 topic text not null,
 purpose text not null default '',
 email_type text not null default 'nurture',
 audience_stage text not null default 'aware',
 angle text not null default '',
 subject_line text not null default '',
 subject_alternatives text[] not null default '{}',
 preview_text text not null default '',
 primary_cta text not null default '',
 proof_needed text[] not null default '{}',
 opening_hook text not null default '',
 body_text text not null default '',
 body_html text not null default '',
 cta_url text not null default '',
 personalization_notes jsonb not null default '[]'::jsonb,
 sales_rationale text not null default '',
 recommended_follow_up text not null default '',
 copy_status text not null default 'idea'
   check (copy_status in ('idea','draft','revision_requested','approved','rejected','linked_to_campaign')),
 approved_by uuid references auth.users(id) on delete set null,
 approved_at timestamptz,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
create index if not exists email_marketing_topics_plan_date_idx
 on public.email_marketing_topics(plan_id,send_date);
create index if not exists email_marketing_topics_org_status_idx
 on public.email_marketing_topics(organization_id,copy_status,send_date);

alter table public.email_campaign_plans
 add column if not exists source_topic_id uuid references public.email_marketing_topics(id) on delete set null;
create index if not exists email_campaign_plans_source_topic_idx
 on public.email_campaign_plans(source_topic_id) where source_topic_id is not null;

alter table public.email_marketing_plans enable row level security;
alter table public.email_marketing_topics enable row level security;
revoke all on public.email_marketing_plans from public,anon,authenticated;
revoke all on public.email_marketing_topics from public,anon,authenticated;
grant select,insert,update,delete on public.email_marketing_plans to service_role;
grant select,insert,update,delete on public.email_marketing_topics to service_role;
