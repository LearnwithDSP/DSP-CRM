-- Client service contracts and project-linked invoice support.
-- This migration is additive: SaaS subscription billing remains unchanged.

create table if not exists public.client_service_contracts (
  id uuid primary key default extensions.uuid_generate_v4(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  project_id uuid references public.dsp_projects(id) on delete set null,
  contract_number text not null unique,
  title text not null check (length(trim(title)) between 2 and 180),
  description text not null default '',
  status text not null default 'draft'
    check (status in ('draft','sent','active','paused','completed','cancelled','expired')),
  billing_interval text not null default 'one_time'
    check (billing_interval in ('one_time','monthly','quarterly','annual')),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  line_items jsonb not null default '[]'::jsonb
    check (jsonb_typeof(line_items) = 'array' and jsonb_array_length(line_items) between 1 and 50),
  subtotal_minor bigint not null default 0 check (subtotal_minor >= 0),
  bulk_discount_percent numeric(5,2) not null default 0 check (bulk_discount_percent between 0 and 100),
  bulk_discount_minor bigint not null default 0 check (bulk_discount_minor >= 0),
  manual_discount_minor bigint not null default 0 check (manual_discount_minor >= 0),
  discount_minor bigint not null default 0 check (discount_minor >= 0),
  tax_percent numeric(5,2) not null default 0 check (tax_percent between 0 and 100),
  tax_minor bigint not null default 0 check (tax_minor >= 0),
  total_minor bigint not null default 0 check (total_minor >= 0),
  starts_on date not null,
  ends_on date,
  next_invoice_on date,
  payment_terms_days integer not null default 7 check (payment_terms_days between 0 and 365),
  auto_renew boolean not null default false,
  renewal_notice_days integer not null default 30 check (renewal_notice_days between 0 and 365),
  accepted_at timestamptz,
  activated_at timestamptz,
  cancelled_at timestamptz,
  created_by uuid references public.user_profiles(id) on delete set null,
  updated_by uuid references public.user_profiles(id) on delete set null,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint client_service_contracts_dates_check check (ends_on is null or ends_on >= starts_on),
  constraint client_service_contracts_discount_check check (discount_minor = bulk_discount_minor + manual_discount_minor),
  constraint client_service_contracts_total_check check (total_minor = subtotal_minor - discount_minor + tax_minor)
);

create index if not exists client_service_contracts_org_status_idx
  on public.client_service_contracts (organization_id, status, created_at desc);
create index if not exists client_service_contracts_project_idx
  on public.client_service_contracts (project_id) where project_id is not null;
create index if not exists client_service_contracts_due_idx
  on public.client_service_contracts (next_invoice_on) where status = 'active' and next_invoice_on is not null;

alter table public.invoices
  add column if not exists contract_id uuid references public.client_service_contracts(id) on delete set null,
  add column if not exists project_id uuid references public.dsp_projects(id) on delete set null,
  add column if not exists contract_period_start date,
  add column if not exists contract_period_end date;

alter table public.invoices drop constraint if exists invoices_billing_cycle_check;
alter table public.invoices add constraint invoices_billing_cycle_check
  check (billing_cycle = any (array['trial','monthly','quarterly','annual','custom','one_time']));

create index if not exists invoices_contract_idx on public.invoices(contract_id, issued_at desc)
  where contract_id is not null;
create unique index if not exists invoices_contract_period_unique
  on public.invoices(contract_id, contract_period_start)
  where contract_id is not null and contract_period_start is not null;

alter table public.client_service_contracts enable row level security;

drop policy if exists "Tenant read client service contracts" on public.client_service_contracts;
create policy "Tenant read client service contracts"
  on public.client_service_contracts for select to authenticated
  using (
    is_dsp_internal_team()
    or has_org_permission(organization_id, 'billing.read')
    or has_org_permission(organization_id, 'finance.read')
    or has_org_permission(organization_id, 'billing.write')
    or has_org_permission(organization_id, 'finance.write')
    or is_org_owner_or_admin(organization_id)
  );

drop policy if exists "Tenant create client service contracts" on public.client_service_contracts;
create policy "Tenant create client service contracts"
  on public.client_service_contracts for insert to authenticated
  with check (
    has_org_permission(organization_id, 'billing.write')
    or has_org_permission(organization_id, 'finance.write')
    or is_org_owner_or_admin(organization_id)
  );

drop policy if exists "Tenant update client service contracts" on public.client_service_contracts;
create policy "Tenant update client service contracts"
  on public.client_service_contracts for update to authenticated
  using (
    has_org_permission(organization_id, 'billing.write')
    or has_org_permission(organization_id, 'finance.write')
    or is_org_owner_or_admin(organization_id)
  )
  with check (
    has_org_permission(organization_id, 'billing.write')
    or has_org_permission(organization_id, 'finance.write')
    or is_org_owner_or_admin(organization_id)
  );

drop policy if exists "Platform admin manage client service contracts" on public.client_service_contracts;
create policy "Platform admin manage client service contracts"
  on public.client_service_contracts for all to authenticated
  using (is_platform_admin())
  with check (is_platform_admin());

drop policy if exists "Tenant create contract invoices" on public.invoices;
create policy "Tenant create contract invoices"
  on public.invoices for insert to authenticated
  with check (
    contract_id is not null
    and (
      has_org_permission(organization_id, 'billing.write')
      or has_org_permission(organization_id, 'finance.write')
      or is_org_owner_or_admin(organization_id)
    )
  );

drop policy if exists "Tenant update contract invoices" on public.invoices;
create policy "Tenant update contract invoices"
  on public.invoices for update to authenticated
  using (
    contract_id is not null
    and (
      has_org_permission(organization_id, 'billing.write')
      or has_org_permission(organization_id, 'finance.write')
      or is_org_owner_or_admin(organization_id)
    )
  )
  with check (
    contract_id is not null
    and (
      has_org_permission(organization_id, 'billing.write')
      or has_org_permission(organization_id, 'finance.write')
      or is_org_owner_or_admin(organization_id)
    )
  );

revoke all on public.client_service_contracts from public, anon;
revoke all on public.invoices from public, anon;
grant select, insert, update on public.client_service_contracts to authenticated;
grant select, insert, update on public.invoices to authenticated;


-- Atomically issue one invoice for the next contract period and advance the
-- billing cursor. The unique contract-period index is a second idempotency guard.
create or replace function public.issue_client_contract_invoice(
  p_contract_id uuid,
  p_organization_id uuid,
  p_actor_id uuid
) returns uuid
language plpgsql
set search_path = public, extensions
as $$
declare
  v_contract public.client_service_contracts%rowtype;
  v_period_start date;
  v_next_period date;
  v_period_end date;
  v_due_date date;
  v_invoice_id uuid;
  v_invoice_number text;
  v_billing_cycle text;
  v_line_items jsonb;
begin
  if p_actor_id is null then
    raise exception 'An authenticated actor is required to issue an invoice.';
  end if;
  if auth.uid() is not null and auth.uid() <> p_actor_id then
    raise exception 'Invoice actor does not match the authenticated user.';
  end if;

  select * into v_contract
  from public.client_service_contracts
  where id = p_contract_id and organization_id = p_organization_id
  for update;

  if not found then
    raise exception 'Contract not found for this organization.';
  end if;
  if v_contract.status <> 'active' then
    raise exception 'Only active contracts can generate invoices.';
  end if;

  v_period_start := coalesce(v_contract.next_invoice_on, v_contract.starts_on);
  if v_period_start > current_date then
    raise exception 'The next billing period has not started yet.';
  end if;

  v_billing_cycle := v_contract.billing_interval;
  if v_billing_cycle = 'one_time' then
    v_period_end := coalesce(v_contract.ends_on, v_period_start);
    v_next_period := null;
  else
    v_next_period := case v_billing_cycle
      when 'monthly' then (v_period_start + interval '1 month')::date
      when 'quarterly' then (v_period_start + interval '3 months')::date
      when 'annual' then (v_period_start + interval '1 year')::date
    end;
    v_period_end := v_next_period - 1;
    if v_contract.ends_on is not null and v_period_end > v_contract.ends_on then
      v_period_end := v_contract.ends_on;
      v_next_period := null;
    end if;
  end if;

  v_due_date := v_period_start + v_contract.payment_terms_days;
  v_invoice_number := 'DSP-INV-' || to_char(current_date, 'YYYYMMDD') || '-' ||
    upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));

  v_line_items := v_contract.line_items || jsonb_build_array(
    jsonb_build_object(
      'type', 'totals',
      'subtotalMinor', v_contract.subtotal_minor,
      'bulkDiscountMinor', v_contract.bulk_discount_minor,
      'manualDiscountMinor', v_contract.manual_discount_minor,
      'discountMinor', v_contract.discount_minor,
      'taxPercent', v_contract.tax_percent,
      'taxMinor', v_contract.tax_minor,
      'totalMinor', v_contract.total_minor
    )
  );

  insert into public.invoices (
    organization_id, contract_id, project_id, invoice_number, billing_cycle,
    status, currency, subtotal_minor, tax_minor, discount_minor, total_minor,
    amount_paid_minor, period_start, period_end, contract_period_start,
    contract_period_end, due_at, line_items, metadata
  ) values (
    v_contract.organization_id, v_contract.id, v_contract.project_id,
    v_invoice_number, v_billing_cycle, 'open', v_contract.currency,
    v_contract.subtotal_minor, v_contract.tax_minor, v_contract.discount_minor,
    v_contract.total_minor, 0, v_period_start::timestamptz,
    ((v_period_end + 1)::timestamptz - interval '1 millisecond'), v_period_start, v_period_end,
    v_due_date::timestamptz, v_line_items,
    jsonb_build_object('source', 'client_service_contract', 'contractNumber', v_contract.contract_number,
      'issuedBy', p_actor_id)
  ) returning id into v_invoice_id;

  update public.client_service_contracts
  set next_invoice_on = v_next_period,
      status = case when v_billing_cycle = 'one_time' or v_next_period is null then 'completed' else status end,
      updated_by = p_actor_id,
      updated_at = now()
  where id = v_contract.id;

  return v_invoice_id;
end;
$$;

revoke all on function public.issue_client_contract_invoice(uuid, uuid, uuid) from public, anon;
grant execute on function public.issue_client_contract_invoice(uuid, uuid, uuid) to authenticated, service_role;
