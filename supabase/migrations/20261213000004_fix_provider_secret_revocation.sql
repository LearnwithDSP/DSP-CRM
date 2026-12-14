-- Revoke a provider credential in-place before dropping its workspace reference.
-- Supabase Vault does not expose a delete_secret function in this project.
create or replace function public.delete_provider_secret(p_organization_id uuid,p_provider_key text)
returns void language plpgsql security definer set search_path = public, vault, pg_temp as $$
declare v_secret_id uuid;
begin
  if auth.role() <> 'service_role' then raise exception 'service role required'; end if;
  delete from public.provider_secret_references
   where organization_id=p_organization_id and provider_key=p_provider_key
   returning vault_secret_id into v_secret_id;
  if v_secret_id is not null then
    perform vault.update_secret(v_secret_id, 'REVOKED', 'revoked provider credential', 'Revoked by DSP CRM');
  end if;
end; $$;
revoke all on function public.delete_provider_secret(uuid,text) from public,anon,authenticated;
grant execute on function public.delete_provider_secret(uuid,text) to service_role;
