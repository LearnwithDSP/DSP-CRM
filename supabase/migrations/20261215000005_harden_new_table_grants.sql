-- Supabase default table grants are broad. Restrict the new tables to the
-- exact operations needed by authenticated CRM users; RLS remains the
-- organization-level row boundary.
revoke all privileges on table public.business_goals from anon, authenticated;
revoke all privileges on table public.business_goal_actions from anon, authenticated;
revoke all privileges on table public.contact_channel_consents from anon, authenticated;
revoke all privileges on table public.marketing_campaign_recipient_snapshots from anon, authenticated;

grant select, insert, update, delete on table public.business_goals to authenticated;
grant select, insert, update, delete on table public.business_goal_actions to authenticated;

grant select, insert, update on table public.contact_channel_consents to authenticated;

grant select, insert on table public.marketing_campaign_recipient_snapshots to authenticated;
grant update (eligibility_status, exclusion_reason)
  on table public.marketing_campaign_recipient_snapshots to authenticated;
