-- Secure per-user Runway API credentials and track AI video generation tasks.
create table if not exists public.user_runway_connections (
  user_id uuid primary key references auth.users(id) on delete cascade,
  project_label text,
  connected_at timestamptz not null default now(),
  last_validated_at timestamptz not null default now(),
  credit_balance numeric,
  updated_at timestamptz not null default now()
);
alter table public.user_runway_connections enable row level security;
revoke all on public.user_runway_connections from public, anon, authenticated;
grant all on public.user_runway_connections to service_role;

create table if not exists public.user_runway_secret_references (
  user_id uuid primary key references auth.users(id) on delete cascade,
  vault_secret_id uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.user_runway_secret_references enable row level security;
revoke all on public.user_runway_secret_references from public, anon, authenticated;
grant all on public.user_runway_secret_references to service_role;

create or replace function public.store_user_runway_secret(p_user_id uuid, p_secret text)
returns uuid language plpgsql security definer set search_path=public,vault,pg_temp as $$
declare v_id uuid;
begin
  if auth.role() <> 'service_role' then raise exception 'service role required'; end if;
  if p_user_id is null or p_secret is null or length(p_secret) < 20 then raise exception 'invalid Runway credential'; end if;
  select vault_secret_id into v_id from public.user_runway_secret_references where user_id=p_user_id for update;
  if v_id is null then
    v_id := vault.create_secret(p_secret,'DSP SMART user Runway API credential','User-scoped Runway Developer API key');
    insert into public.user_runway_secret_references(user_id,vault_secret_id)
      values(p_user_id,v_id)
      on conflict(user_id) do update set vault_secret_id=excluded.vault_secret_id,updated_at=now();
  else
    perform vault.update_secret(v_id,p_secret,'DSP SMART user Runway API credential','User-scoped Runway Developer API key');
  end if;
  return v_id;
end; $$;

create or replace function public.get_user_runway_secret(p_user_id uuid)
returns text language plpgsql security definer set search_path=public,vault,pg_temp as $$
declare v_secret text;
begin
  if auth.role() <> 'service_role' then raise exception 'service role required'; end if;
  select ds.decrypted_secret into v_secret
  from public.user_runway_secret_references r
  join vault.decrypted_secrets ds on ds.id=r.vault_secret_id
  where r.user_id=p_user_id;
  return v_secret;
end; $$;

create or replace function public.delete_user_runway_secret(p_user_id uuid)
returns boolean language plpgsql security definer set search_path=public,vault,pg_temp as $$
declare v_id uuid;
begin
  if auth.role() <> 'service_role' then raise exception 'service role required'; end if;
  delete from public.user_runway_secret_references where user_id=p_user_id returning vault_secret_id into v_id;
  if v_id is not null then delete from vault.secrets where id=v_id; end if;
  return v_id is not null;
end; $$;

revoke all on function public.store_user_runway_secret(uuid,text) from public,anon,authenticated;
revoke all on function public.get_user_runway_secret(uuid) from public,anon,authenticated;
revoke all on function public.delete_user_runway_secret(uuid) from public,anon,authenticated;
grant execute on function public.store_user_runway_secret(uuid,text) to service_role;
grant execute on function public.get_user_runway_secret(uuid) to service_role;
grant execute on function public.delete_user_runway_secret(uuid) to service_role;

create table if not exists public.ai_video_generations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  created_by uuid not null references auth.users(id) on delete cascade,
  provider text not null default 'runway',
  provider_task_id text not null unique,
  model text not null,
  prompt text not null,
  aspect_ratio text not null,
  duration_seconds integer not null,
  status text not null default 'PENDING' check (status in ('PENDING','RUNNING','SUCCEEDED','FAILED','CANCELED')),
  output_url text,
  asset_id uuid references public.brand_creative_assets(id) on delete set null,
  error_message text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists ai_video_generations_org_created_idx on public.ai_video_generations(organization_id, created_at desc);
alter table public.ai_video_generations enable row level security;
revoke all on public.ai_video_generations from public, anon, authenticated;
grant all on public.ai_video_generations to service_role;

-- The resumable Content Studio upload path is migrated to R2 multipart uploads.
alter table public.content_media_upload_sessions
  add column if not exists r2_upload_id text;
