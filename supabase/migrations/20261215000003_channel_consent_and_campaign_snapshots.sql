-- Explicit channel-level consent and auditable campaign audience snapshots.
-- Composite tenant keys prevent cross-organization references even if an API check regresses.
create unique index if not exists contacts_id_organization_id_uidx
  on public.contacts (id, organization_id);
create unique index if not exists marketing_campaigns_id_organization_id_uidx
  on public.marketing_campaigns (id, organization_id);

-- The approval workflow needs a durable approved-but-not-yet-scheduled state.
alter table public.marketing_campaigns
  drop constraint if exists marketing_campaigns_status_check;
alter table public.marketing_campaigns
  add constraint marketing_campaigns_status_check
  check (status in ('draft','pending_approval','approved','scheduled','active','paused','completed'));

create table if not exists public.contact_channel_consents (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  contact_id uuid not null,
  channel text not null check (channel in ('email','whatsapp')),
  consent_status text not null check (consent_status in ('opted_in','opted_out','pending')),
  consent_source text not null default 'manual',
  evidence_reference text,
  captured_at timestamptz not null default now(),
  revoked_at timestamptz,
  created_by uuid,
  updated_at timestamptz not null default now(),
  constraint contact_channel_consents_unique unique (organization_id, contact_id, channel),
  constraint contact_channel_consents_id_org_unique unique (id, organization_id),
  constraint contact_channel_consents_contact_org_fk foreign key (contact_id, organization_id)
    references public.contacts(id, organization_id) on delete cascade
);
create index if not exists contact_channel_consents_lookup_idx
  on public.contact_channel_consents (organization_id, channel, consent_status);

create table if not exists public.marketing_campaign_recipient_snapshots (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  campaign_id uuid not null references public.marketing_campaigns(id) on delete cascade,
  contact_id uuid not null,
  channel text not null check (channel in ('email','whatsapp')),
  recipient_value text,
  eligibility_status text not null check (eligibility_status in ('eligible','missing_detail','no_channel_consent','suppressed','invalid_detail')),
  exclusion_reason text,
  consent_record_id uuid,
  created_at timestamptz not null default now(),
  constraint marketing_campaign_recipient_snapshots_unique unique (campaign_id, contact_id),
  constraint marketing_campaign_recipient_snapshots_campaign_org_fk
    foreign key (campaign_id, organization_id)
    references public.marketing_campaigns(id, organization_id) on delete cascade,
  constraint marketing_campaign_recipient_snapshots_contact_org_fk
    foreign key (contact_id, organization_id)
    references public.contacts(id, organization_id) on delete cascade,
  constraint marketing_campaign_recipient_snapshots_consent_org_fk
    foreign key (consent_record_id, organization_id)
    references public.contact_channel_consents(id, organization_id)
);
create index if not exists marketing_campaign_recipient_snapshots_campaign_idx
  on public.marketing_campaign_recipient_snapshots (organization_id, campaign_id, eligibility_status);

alter table public.contact_channel_consents enable row level security;
alter table public.marketing_campaign_recipient_snapshots enable row level security;

drop policy if exists contact_channel_consents_select on public.contact_channel_consents;
create policy contact_channel_consents_select on public.contact_channel_consents
  for select using (public.can_access_org(organization_id));
drop policy if exists contact_channel_consents_insert on public.contact_channel_consents;
create policy contact_channel_consents_insert on public.contact_channel_consents
  for insert with check (public.has_org_permission(organization_id, 'marketing.write'));
drop policy if exists contact_channel_consents_update on public.contact_channel_consents;
create policy contact_channel_consents_update on public.contact_channel_consents
  for update using (public.has_org_permission(organization_id, 'marketing.write'))
  with check (public.has_org_permission(organization_id, 'marketing.write'));

drop policy if exists marketing_campaign_recipient_snapshots_select on public.marketing_campaign_recipient_snapshots;
create policy marketing_campaign_recipient_snapshots_select on public.marketing_campaign_recipient_snapshots
  for select using (public.can_access_org(organization_id));
drop policy if exists marketing_campaign_recipient_snapshots_insert on public.marketing_campaign_recipient_snapshots;
create policy marketing_campaign_recipient_snapshots_insert on public.marketing_campaign_recipient_snapshots
  for insert with check (public.has_org_permission(organization_id, 'marketing.write'));

grant select, insert, update on public.contact_channel_consents to authenticated;
grant select, insert on public.marketing_campaign_recipient_snapshots to authenticated;
