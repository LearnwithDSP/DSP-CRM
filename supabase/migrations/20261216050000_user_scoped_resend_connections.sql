-- Each authenticated CRM user owns an independent Resend API credential.
-- API secrets are stored in Supabase Vault; the reference table contains no plaintext keys.
create table if not exists public.user_resend_connections (
  user_id uuid primary key references auth.users(id) on delete cascade,
  vault_secret_id uuid not null,
  sending_domain text not null,
  verified_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.user_resend_connections enable row level security;
revoke all on public.user_resend_connections from public, anon, authenticated;
grant all on public.user_resend_connections to service_role;

create or replace function public.store_user_resend_secret(p_user_id uuid,p_secret text)
returns uuid language plpgsql security definer set search_path=public,vault,pg_temp as $$
declare v_id uuid;
begin
  if auth.role() <> 'service_role' then raise exception 'service role required'; end if;
  if p_user_id is null or p_secret is null or p_secret !~ '^re_[A-Za-z0-9_]+$' then raise exception 'invalid Resend credential'; end if;
  select vault_secret_id into v_id from public.user_resend_connections where user_id=p_user_id for update;
  if v_id is null then
    v_id := vault.create_secret(p_secret,'DSP CRM user Resend credential','User-scoped Resend API key');
    -- A temporary reference row is not created here: the API route upserts the metadata
    -- after storing the key. Keep the Vault ID in a dedicated private reference table.
    insert into public.user_resend_secret_references(user_id,vault_secret_id)
      values(p_user_id,v_id)
      on conflict(user_id) do update set vault_secret_id=excluded.vault_secret_id,updated_at=now();
  else
    perform vault.update_secret(v_id,p_secret,'DSP CRM user Resend credential','User-scoped Resend API key');
  end if;
  return v_id;
end; $$;

create table if not exists public.user_resend_secret_references (
  user_id uuid primary key references auth.users(id) on delete cascade,
  vault_secret_id uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.user_resend_secret_references enable row level security;
revoke all on public.user_resend_secret_references from public,anon,authenticated;
grant all on public.user_resend_secret_references to service_role;

create or replace function public.get_user_resend_secret(p_user_id uuid)
returns text language plpgsql security definer set search_path=public,vault,pg_temp as $$
declare v_secret text;
begin
  if auth.role() <> 'service_role' then raise exception 'service role required'; end if;
  select ds.decrypted_secret into v_secret
  from public.user_resend_secret_references r
  join vault.decrypted_secrets ds on ds.id=r.vault_secret_id
  where r.user_id=p_user_id;
  return v_secret;
end; $$;
revoke all on function public.store_user_resend_secret(uuid,text) from public,anon,authenticated;
revoke all on function public.get_user_resend_secret(uuid) from public,anon,authenticated;
grant execute on function public.store_user_resend_secret(uuid,text) to service_role;
grant execute on function public.get_user_resend_secret(uuid) to service_role;
