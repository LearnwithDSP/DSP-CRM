create table if not exists public.additional_workspace_subscriptions (
  id uuid primary key default gen_random_uuid(),
  billing_organization_id uuid not null references public.organizations(id) on delete restrict,
  workspace_organization_id uuid not null unique references public.organizations(id) on delete restrict,
  status text not null default 'pending' check (status in ('pending','active','cancel_at_period_end','cancelled','past_due','failed')),
  currency text not null,
  unit_price_minor bigint not null check (unit_price_minor > 0),
  discount_percent numeric(5,2) not null default 0 check (discount_percent >= 0 and discount_percent <= 100),
  net_unit_price_minor bigint not null check (net_unit_price_minor > 0),
  current_period_start timestamptz,
  current_period_end timestamptz,
  auto_renew boolean not null default false,
  cancel_at_period_end boolean not null default false,
  cancelled_at timestamptz,
  price_snapshot jsonb not null default '{}'::jsonb,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint additional_workspace_period_valid check (
    (current_period_start is null and current_period_end is null) or
    (current_period_start is not null and current_period_end > current_period_start)
  )
);
create index if not exists idx_additional_workspace_billing_org
  on public.additional_workspace_subscriptions(billing_organization_id, status);
create index if not exists idx_additional_workspace_period_end
  on public.additional_workspace_subscriptions(status, current_period_end);
alter table public.additional_workspace_subscriptions enable row level security;
revoke all on public.additional_workspace_subscriptions from anon, authenticated;
grant select, insert, update on public.additional_workspace_subscriptions to service_role;

create or replace function public.finalize_additional_workspace_payment(
  p_reference text,
  p_payment_record_id uuid,
  p_verified_amount bigint,
  p_verified_currency text,
  p_provider_transaction_id text
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_payment public.payment_transactions%rowtype;
  v_addon public.additional_workspace_subscriptions%rowtype;
  v_metadata jsonb;
  v_now timestamptz := now();
begin
  select * into v_payment
  from public.payment_transactions
  where id = p_payment_record_id
    and provider = 'paystack'
    and provider_reference = p_reference
  for update;
  if not found then raise exception 'Matching additional workspace payment not found.'; end if;
  if v_payment.status = 'succeeded' then
    return jsonb_build_object('ok', true, 'alreadyFinalized', true);
  end if;
  if v_payment.status not in ('pending','processing') then
    raise exception 'Payment is not eligible for finalization.';
  end if;
  if v_payment.amount_minor <> p_verified_amount
     or upper(v_payment.currency) <> upper(p_verified_currency) then
    raise exception 'Verified payment amount or currency mismatch.';
  end if;
  v_metadata := coalesce(v_payment.raw_metadata, '{}'::jsonb);
  if v_metadata->>'purchaseType' <> 'additional_workspace'
     or nullif(v_metadata->>'additionalWorkspaceSubscriptionId','') is null
     or nullif(v_metadata->>'workspaceOrganizationId','') is null
     or coalesce(p_provider_transaction_id, '') = '' then
    raise exception 'Payment is not a complete additional workspace purchase.';
  end if;
  select * into v_addon
  from public.additional_workspace_subscriptions
  where id = (v_metadata->>'additionalWorkspaceSubscriptionId')::uuid
    and billing_organization_id = v_payment.organization_id
  for update;
  if not found then raise exception 'Pending additional workspace subscription not found.'; end if;
  if v_addon.status <> 'pending' then
    raise exception 'Additional workspace is not pending activation.';
  end if;
  if v_addon.net_unit_price_minor <> p_verified_amount
     or upper(v_addon.currency) <> upper(p_verified_currency) then
    raise exception 'Payment does not match the saved workspace price.';
  end if;
  update public.additional_workspace_subscriptions
    set status = 'active',
        current_period_start = v_now,
        current_period_end = v_now + interval '1 month',
        next_billing_at = v_now + interval '1 month',
        updated_at = v_now
    where id = v_addon.id;
  if (v_metadata->>'workspaceOrganizationId')::uuid <> v_addon.workspace_organization_id then
    raise exception 'Payment workspace does not match the pending subscription.';
  end if;
  update public.organizations
    set status = 'active', updated_at = v_now
    where id = v_addon.workspace_organization_id;
  update public.organization_members
    set membership_status = 'active',
        joined_at = v_now,
        is_primary_owner = true,
        updated_at = v_now
    where organization_id = v_addon.workspace_organization_id
      and user_id = v_addon.created_by
      and membership_status = 'invited';
  if not found then
    raise exception 'Pending workspace owner membership was not found.';
  end if;
  update public.payment_transactions
    set status = 'succeeded',
        paid_at = v_now,
        raw_metadata = coalesce(raw_metadata,'{}'::jsonb) ||
          jsonb_build_object('providerTransactionId', p_provider_transaction_id, 'finalizedAt', v_now)
    where id = v_payment.id;
  return jsonb_build_object(
    'ok', true,
    'additionalWorkspaceSubscriptionId', v_addon.id,
    'workspaceOrganizationId', v_addon.workspace_organization_id,
    'currentPeriodEnd', v_now + interval '1 month'
  );
end;
$$;
revoke all on function public.finalize_additional_workspace_payment(text, uuid, bigint, text, text) from public, anon, authenticated;
grant execute on function public.finalize_additional_workspace_payment(text, uuid, bigint, text, text) to service_role;
