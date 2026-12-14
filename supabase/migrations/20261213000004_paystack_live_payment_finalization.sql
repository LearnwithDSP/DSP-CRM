-- Atomic, idempotent Paystack subscription payment finalization.
-- Applied to the DSP CRM Supabase project as migration paystack_live_payment_finalization.
create or replace function public.finalize_paystack_subscription_payment(p_reference text,p_payment_record_id uuid,p_verified_amount bigint,p_verified_currency text,p_provider_transaction_id text,p_verified_metadata jsonb,p_provider_payload jsonb)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $fn$
declare
 v_payment public.payment_transactions%rowtype;
 v_plan public.subscription_plans%rowtype;
 v_org public.organizations%rowtype;
 v_sub public.organization_subscriptions%rowtype;
 v_existing public.organization_subscriptions%rowtype;
 v_invoice_id uuid;
 v_invoice_number text;
 v_now timestamptz := now();
 v_period_end timestamptz;
 v_cycle text;
 v_plan_key text;
 v_prev_status text;
 v_event_type text;
begin
 if coalesce(trim(p_reference),'')='' or p_payment_record_id is null then raise exception 'Payment reference and payment record ID are required'; end if;
 select * into v_payment from public.payment_transactions where provider='paystack' and provider_reference=p_reference and id=p_payment_record_id for update;
 if not found then raise exception 'Pending Paystack payment record not found'; end if;
 if v_payment.status='succeeded' then
  return jsonb_build_object('ok',true,'already_finalized',true,'payment_id',v_payment.id,'subscription_id',v_payment.subscription_id,'invoice_id',v_payment.invoice_id);
 end if;
 if v_payment.status not in ('pending','processing') then raise exception 'Payment is not eligible for successful finalization'; end if;
 if p_verified_amount<>v_payment.amount_minor or upper(coalesce(p_verified_currency,''))<>upper(v_payment.currency) then raise exception 'Verified Paystack amount or currency does not match the pending payment'; end if;
 v_plan_key := v_payment.raw_metadata->>'planKey';
 v_cycle := case when v_payment.raw_metadata->>'billingCycle'='annual' then 'annual' else 'monthly' end;
 if coalesce(p_verified_metadata->>'paymentRecordId','')<>v_payment.id::text
  or coalesce(p_verified_metadata->>'organizationId','')<>v_payment.organization_id::text
  or coalesce(p_verified_metadata->>'planKey','')<>coalesce(v_plan_key,'')
  or coalesce(p_verified_metadata->>'billingCycle','')<>v_cycle then raise exception 'Paystack metadata does not match the original checkout'; end if;
 select * into v_plan from public.subscription_plans where plan_key=v_plan_key and is_active=true and is_public=true for share;
 if not found then raise exception 'The purchased subscription plan is no longer available'; end if;
 if v_payment.amount_minor<>(case when v_cycle='annual' then coalesce(v_plan.annual_price_minor,v_plan.monthly_price_minor*10) else v_plan.monthly_price_minor end) then raise exception 'Pending payment amount no longer matches the plan price'; end if;
 select * into v_org from public.organizations where id=v_payment.organization_id for update;
 if not found then raise exception 'Workspace for this payment no longer exists'; end if;
 select * into v_existing from public.organization_subscriptions where organization_id=v_payment.organization_id and status in ('trial','active','past_due') order by updated_at desc limit 1 for update;
 v_prev_status:=coalesce(v_existing.status,'none');
 v_event_type:=case when v_prev_status='trial' then 'trial_converted' else 'plan_upgraded' end;
 v_period_end:=v_now+(case when v_cycle='annual' then interval '365 days' else interval '30 days' end);
 if v_existing.id is not null then
  update public.organization_subscriptions set plan_id=v_plan.id,status='active',billing_cycle=v_cycle,lifecycle_state='active',expiration_behavior=v_plan.expiration_behavior,trial_eligibility_verified=true,converted_at=coalesce(converted_at,v_now),current_period_start=v_now,current_period_end=v_period_end,seats_limit=coalesce((v_plan.limits->>'users')::integer,v_plan.max_seats,2),read_only_locked_at=null,cancel_at_period_end=false,auto_renew=true,plan_snapshot=jsonb_build_object('plan_key',v_plan.plan_key,'name',v_plan.name,'currency',v_plan.currency,'monthly_price_minor',v_plan.monthly_price_minor,'annual_price_minor',v_plan.annual_price_minor,'limits',v_plan.limits,'entitled_modules',v_plan.entitled_modules),metadata=coalesce(metadata,'{}'::jsonb)||jsonb_build_object('last_paystack_reference',p_reference),updated_at=v_now where id=v_existing.id returning * into v_sub;
 else
  insert into public.organization_subscriptions(organization_id,plan_id,status,billing_cycle,lifecycle_state,expiration_behavior,trial_eligibility_verified,converted_at,current_period_start,current_period_end,seats_limit,plan_snapshot,metadata)
  values(v_payment.organization_id,v_plan.id,'active',v_cycle,'active',v_plan.expiration_behavior,true,v_now,v_now,v_period_end,coalesce((v_plan.limits->>'users')::integer,v_plan.max_seats,2),jsonb_build_object('plan_key',v_plan.plan_key,'name',v_plan.name,'currency',v_plan.currency,'monthly_price_minor',v_plan.monthly_price_minor,'annual_price_minor',v_plan.annual_price_minor,'limits',v_plan.limits,'entitled_modules',v_plan.entitled_modules),jsonb_build_object('last_paystack_reference',p_reference)) returning * into v_sub;
 end if;
 v_invoice_number:='INV-DSP-'||upper(substr(replace(v_payment.id::text,'-',''),1,12));
 insert into public.invoices(organization_id,subscription_id,invoice_number,billing_cycle,status,currency,subtotal_minor,tax_minor,discount_minor,total_minor,amount_paid_minor,issued_at,due_at,paid_at,line_items,metadata)
 values(v_payment.organization_id,v_sub.id,v_invoice_number,v_cycle,'paid',v_payment.currency,v_payment.amount_minor,0,0,v_payment.amount_minor,v_payment.amount_minor,v_now,v_now,v_now,jsonb_build_array(jsonb_build_object('description',v_plan.name||' ('||v_cycle||') subscription','quantity',1,'unit_amount_minor',v_payment.amount_minor)),jsonb_build_object('provider','paystack','reference',p_reference,'provider_transaction_id',p_provider_transaction_id))
 on conflict(invoice_number) do update set status='paid',amount_paid_minor=excluded.amount_paid_minor,paid_at=coalesce(public.invoices.paid_at,excluded.paid_at) returning id into v_invoice_id;
 update public.payment_transactions set status='succeeded',subscription_id=v_sub.id,invoice_id=v_invoice_id,paid_at=v_now,idempotency_key=coalesce(idempotency_key,'paystack:'||p_reference),raw_metadata=coalesce(raw_metadata,'{}'::jsonb)||jsonb_build_object('provider_transaction_id',p_provider_transaction_id,'verified_currency',p_verified_currency,'verified_amount',p_verified_amount,'verified_at',v_now),updated_at=v_now where id=v_payment.id;
 update public.organizations set status='active',settings=coalesce(settings,'{}'::jsonb)||jsonb_build_object('monthlyValueMinor',case when v_cycle='annual' then round(v_payment.amount_minor::numeric/12)::bigint else v_payment.amount_minor end,'healthState','Active','healthNote',v_plan.name||' subscription active','entitledModules',to_jsonb(v_plan.entitled_modules)),updated_at=v_now where id=v_payment.organization_id;
 insert into public.subscription_events(organization_id,subscription_id,event_type,previous_status,new_status,previous_plan_id,new_plan_id,idempotency_key,payload)
 values(v_payment.organization_id,v_sub.id,v_event_type,v_prev_status,'active',v_existing.plan_id,v_plan.id,'paystack-payment:'||p_reference,jsonb_build_object('plan_key',v_plan.plan_key,'billing_cycle',v_cycle,'payment_reference',p_reference,'invoice_number',v_invoice_number,'details','Paystack payment verified; '||v_plan.name||' ('||v_cycle||') subscription activated.')) on conflict(idempotency_key) do nothing;
 return jsonb_build_object('ok',true,'already_finalized',false,'payment_id',v_payment.id,'subscription_id',v_sub.id,'invoice_id',v_invoice_id);
end;
$fn$;
revoke all on function public.finalize_paystack_subscription_payment(text,uuid,bigint,text,text,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.finalize_paystack_subscription_payment(text,uuid,bigint,text,text,jsonb,jsonb) to service_role;
