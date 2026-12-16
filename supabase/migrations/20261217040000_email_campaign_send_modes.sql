alter table public.email_campaign_plans
 add column if not exists send_immediately boolean not null default false;
