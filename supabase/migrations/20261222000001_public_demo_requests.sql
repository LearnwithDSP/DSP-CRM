create table if not exists public.public_demo_requests (
  id uuid primary key default gen_random_uuid(),
  full_name text not null check (char_length(full_name) between 2 and 120),
  phone text not null check (char_length(phone) between 7 and 32),
  email text not null check (char_length(email) between 3 and 254),
  source text not null default 'website',
  status text not null default 'new' check (status in ('new', 'contacted', 'qualified', 'closed')),
  created_at timestamptz not null default now()
);

create index if not exists public_demo_requests_created_at_idx
  on public.public_demo_requests (created_at desc);

create index if not exists public_demo_requests_status_idx
  on public.public_demo_requests (status, created_at desc);

alter table public.public_demo_requests enable row level security;

-- No anon/authenticated policies: only the server service-role client may write/read enquiries.
revoke all on table public.public_demo_requests from anon, authenticated;
grant all on table public.public_demo_requests to service_role;
