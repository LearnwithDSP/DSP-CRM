-- DSP SMART package enforcement and prepaid AI credit wallet.
-- Idempotent: existing AI credit packs and customer history are preserved.

create table if not exists public.ai_credit_packs (
  id uuid primary key default gen_random_uuid(),
  pack_key text not null unique,
  name text not null,
  description text not null default '',
  ai_requests integer not null check (ai_requests > 0),
  ai_tokens bigint not null check (ai_tokens > 0),
  price_minor bigint not null check (price_minor > 0),
  currency text not null default 'NGN',
  is_active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists ai_credit_packs_pack_key_uidx
  on public.ai_credit_packs(pack_key);

-- Preserve existing live pack prices/quantities; seed only missing packs.
insert into public.ai_credit_packs
  (pack_key,name,description,ai_requests,ai_tokens,price_minor,currency,is_active,sort_order)
values
  ('quick_boost','Quick AI Boost','For urgent, occasional AI tasks.',50,100000,500000,'NGN',true,10),
  ('growth_boost','Growth AI Boost','For busy workspaces with regular AI assistance needs.',200,500000,1500000,'NGN',true,20),
  ('professional_boost','Professional AI Boost','For teams handling larger research, planning and drafting tasks.',600,1500000,3500000,'NGN',true,30),
  ('enterprise_boost','Enterprise AI Boost','For high-volume, time-sensitive AI workloads.',1500,4000000,7500000,'NGN',true,40)
on conflict (pack_key) do nothing;

create table if not exists public.organization_ai_credit_wallets (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  available_ai_requests integer not null default 0 check (available_ai_requests >= 0),
  available_ai_tokens bigint not null default 0 check (available_ai_tokens >= 0),
  total_ai_requests_purchased bigint not null default 0 check (total_ai_requests_purchased >= 0),
  total_ai_tokens_purchased bigint not null default 0 check (total_ai_tokens_purchased >= 0),
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create table if not exists public.ai_credit_purchases (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  pack_id uuid not null references public.ai_credit_packs(id),
  payment_transaction_id uuid not null unique references public.payment_transactions(id),
  provider_reference text not null unique,
  purchased_by uuid references auth.users(id) on delete set null,
  pack_key text not null,
  pack_name text not null,
  ai_requests_granted integer not null check (ai_requests_granted > 0),
  ai_tokens_granted bigint not null check (ai_tokens_granted > 0),
  amount_minor bigint not null check (amount_minor > 0),
  currency text not null default 'NGN',
  status text not null default 'paid' check (status in ('paid','refunded','reversed')),
  paid_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create index if not exists ai_credit_purchases_org_paid_idx
  on public.ai_credit_purchases(organization_id, paid_at desc);

alter table public.ai_credit_packs enable row level security;
alter table public.organization_ai_credit_wallets enable row level security;
alter table public.ai_credit_purchases enable row level security;

drop policy if exists "Tenant read AI credit wallet" on public.organization_ai_credit_wallets;
create policy "Tenant read AI credit wallet"
  on public.organization_ai_credit_wallets for select to authenticated
  using (public.can_access_org(organization_id));

drop policy if exists "Tenant read AI credit purchases" on public.ai_credit_purchases;
create policy "Tenant read AI credit purchases"
  on public.ai_credit_purchases for select to authenticated
  using (public.can_access_org(organization_id));

drop policy if exists "Authenticated read active AI credit packs" on public.ai_credit_packs;
create policy "Authenticated read active AI credit packs"
  on public.ai_credit_packs for select to authenticated
  using (is_active = true);

-- The wallet is debited atomically, so two simultaneous AI jobs cannot spend
-- the same purchased credit balance.
create or replace function public.consume_ai_credit_wallet(
  p_organization_id uuid,
  p_ai_requests integer default 0,
  p_ai_tokens bigint default 0
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_wallet public.organization_ai_credit_wallets%rowtype;
begin
  if p_organization_id is null
     or coalesce(p_ai_requests,0) < 0
     or coalesce(p_ai_tokens,0) < 0 then
    raise exception 'Invalid AI credit consumption request';
  end if;

  if auth.role() <> 'service_role' and not public.can_access_org(p_organization_id) then
    raise exception 'Workspace access denied';
  end if;

  if coalesce(p_ai_requests,0) = 0 and coalesce(p_ai_tokens,0) = 0 then
    return jsonb_build_object('allowed',true,'available_ai_requests',0,'available_ai_tokens',0);
  end if;

  update public.organization_ai_credit_wallets
     set available_ai_requests = available_ai_requests - coalesce(p_ai_requests,0),
         available_ai_tokens = available_ai_tokens - coalesce(p_ai_tokens,0),
         updated_at = now()
   where organization_id = p_organization_id
     and available_ai_requests >= coalesce(p_ai_requests,0)
     and available_ai_tokens >= coalesce(p_ai_tokens,0)
  returning * into v_wallet;

  if not found then
    select * into v_wallet
      from public.organization_ai_credit_wallets
     where organization_id = p_organization_id;
    return jsonb_build_object(
      'allowed',false,
      'available_ai_requests',coalesce(v_wallet.available_ai_requests,0),
      'available_ai_tokens',coalesce(v_wallet.available_ai_tokens,0)
    );
  end if;

  return jsonb_build_object(
    'allowed',true,
    'available_ai_requests',v_wallet.available_ai_requests,
    'available_ai_tokens',v_wallet.available_ai_tokens
  );
end;
$function$;

-- This function is called only after the server verifies Paystack directly.
-- It independently re-checks the saved payment, original pack price, metadata,
-- and idempotency before crediting the customer's workspace wallet.
create or replace function public.finalize_ai_credit_topup(
  p_reference text,
  p_payment_record_id uuid,
  p_verified_amount bigint,
  p_verified_currency text,
  p_provider_transaction_id text,
  p_verified_metadata jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_payment public.payment_transactions%rowtype;
  v_pack public.ai_credit_packs%rowtype;
  v_purchase public.ai_credit_purchases%rowtype;
  v_pack_key text;
  v_org_id uuid;
begin
  if coalesce(trim(p_reference),'')='' or p_payment_record_id is null then
    raise exception 'Payment reference and payment record ID are required';
  end if;

  select * into v_payment
    from public.payment_transactions
   where id=p_payment_record_id
     and provider='paystack'
     and provider_reference=p_reference
   for update;
  if not found then raise exception 'Matching AI credit payment record was not found'; end if;

  select * into v_purchase
    from public.ai_credit_purchases
   where payment_transaction_id=v_payment.id;
  if found then
    return jsonb_build_object('ok',true,'already_finalized',true,'purchase_id',v_purchase.id);
  end if;

  if v_payment.status not in ('pending','processing') then
    raise exception 'Payment is not eligible for AI credit finalization';
  end if;
  if p_verified_amount <> v_payment.amount_minor
     or upper(coalesce(p_verified_currency,'')) <> upper(v_payment.currency) then
    raise exception 'Verified Paystack amount or currency does not match the original payment';
  end if;

  v_pack_key := v_payment.raw_metadata->>'packKey';
  v_org_id := v_payment.organization_id;

  if coalesce(v_payment.raw_metadata->>'purchaseType','') <> 'ai_credit_topup'
     or coalesce(p_verified_metadata->>'purchaseType','') <> 'ai_credit_topup'
     or coalesce(p_verified_metadata->>'paymentRecordId','') <> v_payment.id::text
     or coalesce(p_verified_metadata->>'organizationId','') <> v_org_id::text
     or coalesce(p_verified_metadata->>'packKey','') <> coalesce(v_pack_key,'') then
    raise exception 'Paystack AI credit metadata does not match the original checkout';
  end if;

  select * into v_pack from public.ai_credit_packs
   where pack_key=v_pack_key and is_active=true
   for share;
  if not found then raise exception 'The purchased AI credit pack is no longer available'; end if;
  if v_payment.amount_minor <> v_pack.price_minor
     or upper(v_payment.currency) <> upper(v_pack.currency) then
    raise exception 'Pending payment no longer matches the published AI credit pack price';
  end if;

  insert into public.ai_credit_purchases (
    organization_id,pack_id,payment_transaction_id,provider_reference,purchased_by,
    pack_key,pack_name,ai_requests_granted,ai_tokens_granted,amount_minor,currency,status,paid_at
  ) values (
    v_org_id,v_pack.id,v_payment.id,p_reference,
    nullif(v_payment.raw_metadata->>'initiatedBy','')::uuid,
    v_pack.pack_key,v_pack.name,v_pack.ai_requests,v_pack.ai_tokens,
    v_pack.price_minor,v_pack.currency,'paid',now()
  ) returning * into v_purchase;

  insert into public.organization_ai_credit_wallets (
    organization_id,available_ai_requests,available_ai_tokens,
    total_ai_requests_purchased,total_ai_tokens_purchased,updated_at
  ) values (
    v_org_id,v_pack.ai_requests,v_pack.ai_tokens,
    v_pack.ai_requests,v_pack.ai_tokens,now()
  )
  on conflict (organization_id) do update set
    available_ai_requests=public.organization_ai_credit_wallets.available_ai_requests + excluded.available_ai_requests,
    available_ai_tokens=public.organization_ai_credit_wallets.available_ai_tokens + excluded.available_ai_tokens,
    total_ai_requests_purchased=public.organization_ai_credit_wallets.total_ai_requests_purchased + excluded.total_ai_requests_purchased,
    total_ai_tokens_purchased=public.organization_ai_credit_wallets.total_ai_tokens_purchased + excluded.total_ai_tokens_purchased,
    updated_at=now();

  update public.payment_transactions
     set status='succeeded',
         paid_at=now(),
         idempotency_key=coalesce(idempotency_key,'paystack-ai-credit:'||p_reference),
         raw_metadata=coalesce(raw_metadata,'{}'::jsonb)||jsonb_build_object(
           'provider_transaction_id',p_provider_transaction_id,
           'verified_amount',p_verified_amount,
           'verified_currency',p_verified_currency,
           'verified_at',now(),
           'ai_credit_purchase_id',v_purchase.id
         ),
         updated_at=now()
   where id=v_payment.id;

  return jsonb_build_object(
    'ok',true,'already_finalized',false,'purchase_id',v_purchase.id,
    'ai_requests_granted',v_pack.ai_requests,'ai_tokens_granted',v_pack.ai_tokens
  );
end;
$function$;

grant execute on function public.consume_ai_credit_wallet(uuid,integer,bigint) to authenticated, service_role;
grant execute on function public.finalize_ai_credit_topup(text,uuid,bigint,text,text,jsonb) to service_role;

-- A workspace has one counter row per UTC billing month. This index protects
-- monthly reset logic and prevents duplicate month rows.
create unique index if not exists organization_usage_counters_org_period_uidx
  on public.organization_usage_counters(organization_id, period_start);

grant select on public.ai_credit_packs to authenticated, service_role;
grant select on public.organization_ai_credit_wallets to authenticated, service_role;
grant select on public.ai_credit_purchases to authenticated, service_role;
grant all on public.ai_credit_packs to service_role;
grant all on public.organization_ai_credit_wallets to service_role;
grant all on public.ai_credit_purchases to service_role;
