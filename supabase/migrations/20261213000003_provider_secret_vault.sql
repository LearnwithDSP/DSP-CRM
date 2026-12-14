-- Provider-specific credentials are kept in Supabase Vault; the public connection
-- row contains only a reference. All functions are service-role only.
create table if not exists public.provider_secret_references (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  provider_key text not null check (provider_key in ('meta_social','whatsapp_business','resend')),
  vault_secret_id uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, provider_key)
);

alter table public.provider_secret_references enable row level security;
revoke all on public.provider_secret_references from anon, authenticated, public;
grant all on public.provider_secret_references to service_role;

create or replace function public.store_provider_secret(
  p_organization_id uuid,
  p_provider_key text,
  p_secret text,
  p_name text default null
) returns uuid
language plpgsql
security definer
set search_path = public, vault, pg_temp
as $$
declare
  v_secret_id uuid;
  v_existing uuid;
begin
  if auth.role() <> 'service_role' then
    raise exception 'service role required';
  end if;
  if p_provider_key not in ('meta_social','whatsapp_business','resend')
     or p_secret is null or length(trim(p_secret)) < 8 then
    raise exception 'invalid provider secret';
  end if;

  select vault_secret_id into v_existing
  from public.provider_secret_references
  where organization_id = p_organization_id and provider_key = p_provider_key
  for update;

  if v_existing is not null then
    perform vault.update_secret(v_existing, p_secret, coalesce(p_name,p_provider_key), 'DSP CRM provider credential');
    v_secret_id := v_existing;
    update public.provider_secret_references
      set updated_at = now()
      where organization_id = p_organization_id and provider_key = p_provider_key;
  else
    v_secret_id := vault.create_secret(p_secret, coalesce(p_name,p_provider_key), 'DSP CRM provider credential');
    insert into public.provider_secret_references(organization_id,provider_key,vault_secret_id)
    values(p_organization_id,p_provider_key,v_secret_id);
  end if;
  return v_secret_id;
end;
$$;

create or replace function public.get_provider_secret(p_organization_id uuid,p_provider_key text)
returns text
language plpgsql
security definer
set search_path = public, vault, pg_temp
as $$
declare v_secret text;
begin
  if auth.role() <> 'service_role' then raise exception 'service role required'; end if;
  select ds.decrypted_secret into v_secret
  from public.provider_secret_references r
  join vault.decrypted_secrets ds on ds.id = r.vault_secret_id
  where r.organization_id = p_organization_id and r.provider_key = p_provider_key;
  return v_secret;
end;
$$;

create or replace function public.delete_provider_secret(p_organization_id uuid,p_provider_key text)
returns void
language plpgsql
security definer
set search_path = public, vault, pg_temp
as $$
declare v_secret_id uuid;
begin
  if auth.role() <> 'service_role' then raise exception 'service role required'; end if;
  delete from public.provider_secret_references
   where organization_id = p_organization_id and provider_key = p_provider_key
   returning vault_secret_id into v_secret_id;
  if v_secret_id is not null then perform vault.update_secret(v_secret_id, 'REVOKED', 'revoked provider credential', 'Revoked by DSP CRM'); end if;
end;
$$;

revoke all on function public.store_provider_secret(uuid,text,text,text) from public,anon,authenticated;
revoke all on function public.get_provider_secret(uuid,text) from public,anon,authenticated;
revoke all on function public.delete_provider_secret(uuid,text) from public,anon,authenticated;
grant execute on function public.store_provider_secret(uuid,text,text,text) to service_role;
grant execute on function public.get_provider_secret(uuid,text) to service_role;
grant execute on function public.delete_provider_secret(uuid,text) to service_role;

alter table public.integration_connections
  drop constraint if exists integration_connections_provider_key_check;
