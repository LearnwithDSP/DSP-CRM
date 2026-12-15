-- Additional workspace recurring authorization storage and renewal ledger.
-- Authorization codes are AES-256-GCM encrypted by the application before persistence.
alter table public.additional_workspace_subscriptions
  add column if not exists last_renewal_attempt_at timestamptz,
  add column if not exists next_billing_at timestamptz,
  add column if not exists last_payment_failed_at timestamptz;

create table if not exists public.additional_workspace_payment_methods (
  id uuid primary key default gen_random_uuid(),
  additional_workspace_subscription_id uuid not null unique
    references public.additional_workspace_subscriptions(id) on delete restrict,
  billing_organization_id uuid not null references public.organizations(id) on delete restrict,
  authorization_ciphertext text not null,
  authorization_iv text not null,
  authorization_tag text not null,
  customer_email text not null,
  card_last4 text,
  card_brand text,
  reusable boolean not null default false check (reusable = true),
  consented_at timestamptz not null,
  consent_version text not null,
  status text not null default 'active' check (status in ('active','revoked','expired')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.additional_workspace_renewal_attempts (
  id uuid primary key default gen_random_uuid(),
  additional_workspace_subscription_id uuid not null
    references public.additional_workspace_subscriptions(id) on delete restrict,
  billing_organization_id uuid not null references public.organizations(id) on delete restrict,
  period_start timestamptz not null,
  period_end timestamptz not null,
  amount_minor bigint not null check (amount_minor > 0),
  currency text not null,
  provider_reference text not null unique,
  status text not null default 'pending' check (status in ('pending','succeeded','failed')),
  provider_transaction_id text,
  failure_reason text,
  created_at timestamptz not null default now(),
  processed_at timestamptz,
  constraint additional_workspace_renewal_period_valid check (period_end > period_start),
  constraint additional_workspace_renewal_once_per_period unique (additional_workspace_subscription_id, period_start)
);

create index if not exists idx_additional_workspace_due_renewals
  on public.additional_workspace_subscriptions(status, auto_renew, current_period_end);
create index if not exists idx_additional_workspace_renewal_pending
  on public.additional_workspace_renewal_attempts(status, created_at);

alter table public.additional_workspace_payment_methods enable row level security;
alter table public.additional_workspace_renewal_attempts enable row level security;
revoke all on public.additional_workspace_payment_methods from anon, authenticated;
revoke all on public.additional_workspace_renewal_attempts from anon, authenticated;
grant select, insert, update, delete on public.additional_workspace_payment_methods to service_role;
grant select, insert, update on public.additional_workspace_renewal_attempts to service_role;

create or replace function public.finalize_additional_workspace_renewal(
  p_attempt_id uuid,
  p_verified_amount bigint,
  p_verified_currency text,
  p_provider_transaction_id text
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_attempt public.additional_workspace_renewal_attempts%rowtype;
  v_addon public.additional_workspace_subscriptions%rowtype;
  v_next_end timestamptz;
  v_now timestamptz := now();
begin
  select * into v_attempt from public.additional_workspace_renewal_attempts
    where id = p_attempt_id for update;
  if not found then raise exception 'Workspace renewal attempt not found.'; end if;
  if v_attempt.status = 'succeeded' then
    return jsonb_build_object('ok', true, 'alreadyFinalized', true);
  end if;
  if v_attempt.status <> 'pending' then raise exception 'Workspace renewal attempt is not pending.'; end if;
  if v_attempt.amount_minor <> p_verified_amount
     or upper(v_attempt.currency) <> upper(p_verified_currency)
     or coalesce(p_provider_transaction_id, '') = '' then
    raise exception 'Verified renewal amount, currency or transaction ID is invalid.';
  end if;
  select * into v_addon from public.additional_workspace_subscriptions
    where id = v_attempt.additional_workspace_subscription_id for update;
  if not found or v_addon.status not in ('active','past_due') or not v_addon.auto_renew then
    raise exception 'Workspace subscription is not eligible for renewal.';
  end if;
  if v_addon.current_period_end is distinct from v_attempt.period_start then
    raise exception 'Workspace billing period changed after this renewal was scheduled.';
  end if;
  v_next_end := v_attempt.period_end;
  update public.additional_workspace_subscriptions
    set status = 'active',
        current_period_start = v_attempt.period_start,
        current_period_end = v_next_end,
        next_billing_at = v_next_end,
        last_payment_failed_at = null,
        updated_at = v_now
    where id = v_addon.id;
  update public.organizations set status = 'active', updated_at = v_now
    where id = v_addon.workspace_organization_id;
  update public.additional_workspace_renewal_attempts
    set status = 'succeeded', provider_transaction_id = p_provider_transaction_id, processed_at = v_now
    where id = v_attempt.id;
  return jsonb_build_object('ok', true, 'additionalWorkspaceSubscriptionId', v_addon.id,
    'workspaceOrganizationId', v_addon.workspace_organization_id, 'currentPeriodEnd', v_next_end);
end;
$$;
revoke all on function public.finalize_additional_workspace_renewal(uuid, bigint, text, text) from public, anon, authenticated;
grant execute on function public.finalize_additional_workspace_renewal(uuid, bigint, text, text) to service_role;
