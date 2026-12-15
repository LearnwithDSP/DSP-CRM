-- Allow the schedule-time revalidation route to mark previously eligible
-- recipients as excluded without granting broad snapshot mutation rights.
drop policy if exists marketing_campaign_recipient_snapshots_update
  on public.marketing_campaign_recipient_snapshots;

create policy marketing_campaign_recipient_snapshots_update
  on public.marketing_campaign_recipient_snapshots
  for update
  using (public.has_org_permission(organization_id, 'marketing.write'))
  with check (public.has_org_permission(organization_id, 'marketing.write'));

grant update (eligibility_status, exclusion_reason)
  on public.marketing_campaign_recipient_snapshots to authenticated;
