-- DSP SMART public Knowledge Base, administrator-authored guides and conversion leads.
create extension if not exists pgcrypto;

create table if not exists public.knowledge_base_categories (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  slug text not null unique,
  description text not null default '',
  icon text not null default 'book-open',
  sort_order integer not null default 0,
  is_published boolean not null default true,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.knowledge_base_articles (
  id uuid primary key default gen_random_uuid(),
  category_id uuid not null references public.knowledge_base_categories(id) on delete restrict,
  title text not null,
  slug text not null unique,
  excerpt text not null default '',
  content_markdown text not null default '',
  status text not null default 'draft' check (status in ('draft','published','archived')),
  funnel_stage text not null default 'middle' check (funnel_stage in ('middle','bottom')),
  meta_title text not null default '',
  meta_description text not null default '',
  word_count integer not null default 0,
  internal_links jsonb not null default '[]'::jsonb,
  cta_title text not null default 'Ready to simplify your work?',
  cta_description text not null default 'Tell us what you want to achieve and our team will help you find the right DSP SMART setup.',
  cta_button_label text not null default 'Talk to our team',
  cta_position text not null default 'after_value',
  generated_by text not null default 'manual',
  created_by uuid references auth.users(id) on delete set null,
  updated_by uuid references auth.users(id) on delete set null,
  published_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists knowledge_base_articles_category_status_idx
  on public.knowledge_base_articles(category_id,status,created_at desc);
create index if not exists knowledge_base_articles_updated_idx
  on public.knowledge_base_articles(updated_at desc);

create table if not exists public.knowledge_base_leads (
  id uuid primary key default gen_random_uuid(),
  article_id uuid references public.knowledge_base_articles(id) on delete set null,
  category_id uuid references public.knowledge_base_categories(id) on delete set null,
  full_name text not null,
  email text not null,
  whatsapp_number text not null,
  company_name text not null default '',
  role_or_business_type text not null default '',
  interest text not null default '',
  message text not null default '',
  consent_to_contact boolean not null default false,
  lead_status text not null default 'new' check (lead_status in ('new','contacted','qualified','converted','not_qualified')),
  source text not null default 'knowledge_base',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists knowledge_base_leads_status_created_idx
  on public.knowledge_base_leads(lead_status,created_at desc);
create index if not exists knowledge_base_leads_article_idx
  on public.knowledge_base_leads(article_id,created_at desc);

alter table public.knowledge_base_categories enable row level security;
alter table public.knowledge_base_articles enable row level security;
alter table public.knowledge_base_leads enable row level security;

drop policy if exists "Public can read published knowledge categories" on public.knowledge_base_categories;
create policy "Public can read published knowledge categories"
  on public.knowledge_base_categories for select to anon, authenticated
  using (is_published = true);

drop policy if exists "Public can read published knowledge articles" on public.knowledge_base_articles;
create policy "Public can read published knowledge articles"
  on public.knowledge_base_articles for select to anon, authenticated
  using (
    status = 'published'
    and exists (
      select 1 from public.knowledge_base_categories c
      where c.id = category_id and c.is_published = true
    )
  );

revoke all on public.knowledge_base_categories, public.knowledge_base_articles, public.knowledge_base_leads from anon, authenticated;
grant select on public.knowledge_base_categories, public.knowledge_base_articles to anon, authenticated;
grant all on public.knowledge_base_categories, public.knowledge_base_articles, public.knowledge_base_leads to service_role;
