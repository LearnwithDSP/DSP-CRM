-- DSP SMART strict subscription snapshots and prepaid AI credit wallets.
-- This migration is already applied to the connected production Supabase project.
-- Wallet mutations are service-role-only; customer clients cannot write balances.

create table if not exists public.ai_credit_packs (
  id uuid primary key default gen_random_uuid(),
  pack_key text not null unique,
  name text not null,
  description text not null default '',
  ai_requests integer not null check (ai_requests > 0),
  ai_tokens bigint not null check (ai_tokens > 0),
  price_minor bigint not null check (price_minor > 0),
  currency text not null default 'NGN' check (currency in ('NGN','GHS','KES','ZAR','USD')),
  is_active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.organization_ai_credit_wallets (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  ai_requests_remaining bigint not null default 0 check (ai_requests_remaining >= 0),
  ai_tokens_remaining bigint not null default 0 check (ai_tokens_remaining >= 0),
  total_ai_requests_purchased bigint not null default 0 check (total_ai_requests_purchased >= 0),
  total_ai_tokens_purchased bigint not null default 0 check (total_ai_tokens_purchased >= 0),
  updated_at timestamptz not null default now()
);

create table if not exists public.organization_ai_credit_ledger (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  payment_transaction_id uuid unique references public.payment_transactions(id) on delete set null,
  event_key text unique,
  event_type text not null check (event_type in ('purchase','consumption','refund','admin_adjustment')),
  ai_requests_delta bigint not null default 0,
  ai_tokens_delta bigint not null default 0,
  description text not null default '',
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

alter table public.ai_credit_packs enable row level security;
alter table public.organization_ai_credit_wallets enable row level security;
alter table public.organization_ai_credit_ledger enable row level security;

revoke all on public.ai_credit_packs from anon, authenticated;
revoke all on public.organization_ai_credit_wallets from anon, authenticated;
revoke all on public.organization_ai_credit_ledger from anon, authenticated;
grant all on public.ai_credit_packs to service_role;
grant all on public.organization_ai_credit_wallets to service_role;
grant all on public.organization_ai_credit_ledger to service_role;

insert into public.ai_credit_packs
  (pack_key,name,description,ai_requests,ai_tokens,price_minor,currency,is_active,sort_order)
values
  ('quick_boost','Quick AI Boost','For urgent, occasional AI tasks.',50,100000,500000,'NGN',true,10),
  ('growth_boost','Growth AI Boost','For busy workspaces with regular AI assistance needs.',200,500000,1500000,'NGN',true,20),
  ('professional_boost','Professional AI Boost','For teams handling larger research, planning and drafting tasks.',600,1500000,3500000,'NGN',true,30),
  ('enterprise_boost','Enterprise AI Boost','For high-volume, time-sensitive AI workloads.',1500,4000000,7500000,'NGN',true,40)
on conflict (pack_key) do nothing;

-- Freeze the currently configured package for subscriptions that predate plan snapshots.
update public.organization_subscriptions s
set plan_snapshot = jsonb_build_object(
  'plan_key', p.plan_key,
  'name', p.name,
  'currency', p.currency,
  'monthly_price_minor', p.monthly_price_minor,
  'annual_price_minor', p.annual_price_minor,
  'limits', p.limits,
  'entitled_modules', p.entitled_modules
)
from public.subscription_plans p
where s.plan_id = p.id
  and (s.plan_snapshot is null or s.plan_snapshot = '{}'::jsonb);

create or replace function public.grant_ai_credit_purchase(
  p_payment_record_id uuid,
  p_reference text,
  p_verified_amount bigint,
  p_verified_currency text,
  p_provider_transaction_id text
) returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $function$
declare
  v_payment public.payment_transactions%rowtype;
  v_meta jsonb;
  v_requests bigint;
  v_tokens bigint;
  v_pack_name text;
  v_wallet public.organization_ai_credit_wallets%rowtype;
  v_existing public.organization_ai_credit_ledger%rowtype;
begin
  if p_payment_record_id is null or coalesce(trim(p_reference),'') = '' then
    raise exception 'Payment record and reference are required';
  end if;

  select * into v_payment
  from public.payment_transactions
  where id = p_payment_record_id
    and provider = 'paystack'
    and provider_reference = p_reference
  for update;

  if not found then raise exception 'Matching Paystack AI credit payment not found'; end if;

  select * into v_existing
  from public.organization_ai_credit_ledger
  where payment_transaction_id = v_payment.id
    and event_type = 'purchase';

  if found then
    select * into v_wallet from public.organization_ai_credit_wallets
    where organization_id = v_payment.organization_id;
    return jsonb_build_object(
      'ok', true, 'already_granted', true,
      'ai_requests_remaining', coalesce(v_wallet.ai_requests_remaining,0),
      'ai_tokens_remaining', coalesce(v_wallet.ai_tokens_remaining,0)
    );
  end if;

  if v_payment.status not in ('pending','processing') then
    raise exception 'Payment is not eligible for AI credit finalization';
  end if;

  if p_verified_amount <> v_payment.amount_minor
     or upper(coalesce(p_verified_currency,'')) <> upper(v_payment.currency) then
    raise exception 'Verified Paystack amount or currency does not match the AI credit purchase';
  end if;

  v_meta := coalesce(v_payment.raw_metadata,'{}'::jsonb);
  if v_meta->>'purchaseType' <> 'ai_credit_topup' then
    raise exception 'Payment is not an AI credit top-up';
  end if;

  v_requests := greatest(0, coalesce((v_meta->>'aiRequests')::bigint,0));
  v_tokens := greatest(0, coalesce((v_meta->>'aiTokens')::bigint,0));
  v_pack_name := coalesce(v_meta->>'packName','DSP SMART AI Credits');
  if v_requests <= 0 or v_tokens <= 0 then raise exception 'AI credit pack is invalid'; end if;

  update public.payment_transactions
  set status = 'succeeded',
      paid_at = now(),
      idempotency_key = coalesce(idempotency_key,'ai-credit:'||p_reference),
      raw_metadata = v_meta || jsonb_build_object(
        'provider_transaction_id',p_provider_transaction_id,
        'verified_currency',p_verified_currency,
        'verified_amount',p_verified_amount,
        'verified_at',now()
      ),
      updated_at = now()
  where id = v_payment.id;

  insert into public.organization_ai_credit_wallets(organization_id)
  values (v_payment.organization_id)
  on conflict (organization_id) do nothing;

  update public.organization_ai_credit_wallets
  set ai_requests_remaining = ai_requests_remaining + v_requests,
      ai_tokens_remaining = ai_tokens_remaining + v_tokens,
      total_ai_requests_purchased = total_ai_requests_purchased + v_requests,
      total_ai_tokens_purchased = total_ai_tokens_purchased + v_tokens,
      updated_at = now()
  where organization_id = v_payment.organization_id
  returning * into v_wallet;

  insert into public.organization_ai_credit_ledger(
    organization_id,payment_transaction_id,event_type,ai_requests_delta,ai_tokens_delta,description
  ) values (
    v_payment.organization_id,v_payment.id,'purchase',v_requests,v_tokens,
    v_pack_name||' purchased via Paystack'
  );

  return jsonb_build_object(
    'ok',true,'already_granted',false,
    'ai_requests_remaining',v_wallet.ai_requests_remaining,
    'ai_tokens_remaining',v_wallet.ai_tokens_remaining
  );
end;
$function$;

revoke all on function public.grant_ai_credit_purchase(uuid,text,bigint,text,text) from public, anon, authenticated;
grant execute on function public.grant_ai_credit_purchase(uuid,text,bigint,text,text) to service_role;

create or replace function public.consume_ai_credit_overage(
  p_organization_id uuid,
  p_ai_requests bigint,
  p_ai_tokens bigint,
  p_event_key text,
  p_description text default 'AI usage above included subscription allowance'
) returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $function$
declare
  v_wallet public.organization_ai_credit_wallets%rowtype;
  v_existing public.organization_ai_credit_ledger%rowtype;
begin
  if p_organization_id is null or coalesce(trim(p_event_key),'') = '' then
    raise exception 'Organization and AI usage event key are required';
  end if;
  if p_ai_requests < 0 or p_ai_tokens < 0 then
    raise exception 'AI credit consumption cannot be negative';
  end if;

  select * into v_existing from public.organization_ai_credit_ledger where event_key = p_event_key;
  if found then
    select * into v_wallet from public.organization_ai_credit_wallets where organization_id = p_organization_id;
    return jsonb_build_object('ok',true,'already_consumed',true,
      'ai_requests_remaining',coalesce(v_wallet.ai_requests_remaining,0),
      'ai_tokens_remaining',coalesce(v_wallet.ai_tokens_remaining,0));
  end if;

  insert into public.organization_ai_credit_wallets(organization_id)
  values (p_organization_id)
  on conflict (organization_id) do nothing;

  update public.organization_ai_credit_wallets
  set ai_requests_remaining = ai_requests_remaining - p_ai_requests,
      ai_tokens_remaining = ai_tokens_remaining - p_ai_tokens,
      updated_at = now()
  where organization_id = p_organization_id
    and ai_requests_remaining >= p_ai_requests
    and ai_tokens_remaining >= p_ai_tokens
  returning * into v_wallet;

  if not found then
    return jsonb_build_object('ok',false,'reason','Insufficient purchased AI credits');
  end if;

  if p_ai_requests > 0 or p_ai_tokens > 0 then
    insert into public.organization_ai_credit_ledger(
      organization_id,event_key,event_type,ai_requests_delta,ai_tokens_delta,description
    ) values (
      p_organization_id,p_event_key,'consumption',-p_ai_requests,-p_ai_tokens,p_description
    );
  end if;

  return jsonb_build_object('ok',true,'already_consumed',false,
    'ai_requests_remaining',v_wallet.ai_requests_remaining,
    'ai_tokens_remaining',v_wallet.ai_tokens_remaining);
end;
$function$;

revoke all on function public.consume_ai_credit_overage(uuid,bigint,bigint,text,text) from public, anon, authenticated;
grant execute on function public.consume_ai_credit_overage(uuid,bigint,bigint,text,text) to service_role;
