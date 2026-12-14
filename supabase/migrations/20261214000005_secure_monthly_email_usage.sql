grant all on public.email_usage_monthly,public.email_platform_usage_monthly to service_role;
revoke all on public.email_usage_monthly,public.email_platform_usage_monthly from public,anon,authenticated;
revoke all on function public.reserve_email_quota(uuid,integer,integer) from public,anon,authenticated,service_role;
grant execute on function public.reserve_email_quota(uuid,integer,integer,integer,integer) to service_role;