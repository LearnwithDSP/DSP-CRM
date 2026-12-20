create or replace function public.delete_user_runway_secret(p_user_id uuid)
returns boolean language plpgsql security definer set search_path=public,vault,pg_temp as $$
declare v_id uuid;
begin
  if auth.role() <> 'service_role' then raise exception 'service role required'; end if;
  delete from public.user_runway_secret_references
    where user_id=p_user_id
    returning vault_secret_id into v_id;
  if v_id is not null then
    delete from vault.secrets where id=v_id;
  end if;
  return v_id is not null;
end; $$;
revoke all on function public.delete_user_runway_secret(uuid) from public,anon,authenticated;
grant execute on function public.delete_user_runway_secret(uuid) to service_role;