-- Keep contract table privileges minimal for authenticated users.
revoke all on public.client_service_contracts from authenticated;
grant select, insert, update on public.client_service_contracts to authenticated;
