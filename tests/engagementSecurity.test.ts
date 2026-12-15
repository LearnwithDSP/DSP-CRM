import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const consentMigration = new URL('../supabase/migrations/20261215000003_channel_consent_and_campaign_snapshots.sql', import.meta.url);
const goalsMigration = new URL('../supabase/migrations/20261215000002_business_goals_and_actions.sql', import.meta.url);
const serverFile = new URL('../server.ts', import.meta.url);

test('channel consent migration enforces explicit channel choices and evidence-ready records', async () => {
  const sql = await readFile(consentMigration, 'utf8');
  assert.match(sql, /channel text not null check \(channel in \('email','whatsapp'\)\)/);
  assert.match(sql, /consent_status text not null check \(consent_status in \('opted_in','opted_out','pending'\)\)/);
  assert.match(sql, /unique \(organization_id, contact_id, channel\)/);
  assert.match(sql, /foreign key \(contact_id, organization_id\)\s+references public\.contacts\(id, organization_id\)/);
  assert.match(sql, /alter table public\.contact_channel_consents enable row level security/);
  assert.match(sql, /has_org_permission\(organization_id, 'marketing\.write'\)/);
});

test('campaign recipient snapshots cannot reference another organization’s campaign or contact', async () => {
  const sql = await readFile(consentMigration, 'utf8');
  assert.match(sql, /foreign key \(campaign_id, organization_id\)\s+references public\.marketing_campaigns\(id, organization_id\)/);
  assert.match(sql, /foreign key \(contact_id, organization_id\)\s+references public\.contacts\(id, organization_id\)/);
  assert.match(sql, /eligibility_status text not null check/);
  assert.match(sql, /alter table public\.marketing_campaign_recipient_snapshots enable row level security/);
  assert.match(sql, /check \(status in \('draft','pending_approval','approved','scheduled','active','paused','completed'\)\)/);
});

test('goal action updates preserve the parent goal tenant boundary', async () => {
  const sql = await readFile(goalsMigration, 'utf8');
  assert.match(sql, /foreign key \(goal_id, organization_id\)\s+references public\.business_goals\(id, organization_id\)/);
  assert.match(sql, /create policy business_goal_actions_org_update[\s\S]*?with check \([\s\S]*?g\.organization_id = business_goal_actions\.organization_id/);
});

test('campaign scheduling is approval-gated and explicitly does not dispatch messages', async () => {
  const source = await readFile(serverFile, 'utf8');
  const start = source.indexOf("app.post('/api/marketing/campaigns/:id/schedule'");
  assert.notEqual(start, -1, 'schedule route exists');
  const route = source.slice(start, start + 9000);
  assert.match(route, /campaign\.status !== 'approved'/);
  assert.match(route, /consent_status', 'opted_in'/);
  assert.match(route, /email_suppressions/);
  assert.match(route, /dispatchEnabled: false/);
  assert.match(route, /Provider dispatch is not enabled yet/);
});

test('schedule-time snapshot revalidation has narrowly scoped update privileges', async () => {
  const migration = await readFile(new URL('../supabase/migrations/20261215000004_campaign_snapshot_revalidation_rls.sql', import.meta.url), 'utf8');
  assert.match(migration, /for update[\s\S]*?has_org_permission\(organization_id, 'marketing\.write'\)/);
  assert.match(migration, /grant update \(eligibility_status, exclusion_reason\)/);
});

test('campaign creation cleans up the campaign when audience reads or approval-task creation fail', async () => {
  const source = await readFile(serverFile, 'utf8');
  const campaignStart = source.indexOf("app.post('/api/marketing/campaigns'");
  const scheduleStart = source.indexOf("app.get('/api/marketing/campaigns/:id/recipients'");
  const route = source.slice(campaignStart, scheduleStart);
  assert.match(route, /if \(contactsError\)[\s\S]*?marketing_campaigns'\)\.delete\(\)/);
  assert.match(route, /if \(consentError\)[\s\S]*?marketing_campaigns'\)\.delete\(\)/);
  assert.match(route, /if \(suppressionError\)[\s\S]*?marketing_campaigns'\)\.delete\(\)/);
  assert.match(route, /approvalTaskError[\s\S]*?marketing_campaigns'\)\.delete\(\)/);
  assert.match(route, /Campaign was not saved because its approval task could not be created/);
});

test('schedule-time checks invalidate changed or invalid recipient details before scheduling', async () => {
  const source = await readFile(serverFile, 'utf8');
  const start = source.indexOf("app.post('/api/marketing/campaigns/:id/schedule'");
  const end = source.indexOf("app.post('/api/inbox/threads/:id/messages'", start);
  const route = source.slice(start, end);
  assert.match(route, /from\('contacts'\)\.select\('id,email,phone,whatsapp,whatsapp_phone_e164'\)/);
  assert.match(route, /currentValue !== snapshotValue/);
  assert.match(route, /Recipient detail changed after audience snapshot/i);
  assert.match(route, /Current recipient detail is invalid/);
  assert.match(route, /eligibility_status: eligibility/);
});


test('WhatsApp E.164 validation accepts optional plus prefixes and rejects malformed numbers', async () => {
  const source = await readFile(serverFile, 'utf8');
  const start = source.indexOf("app.post('/api/marketing/campaigns/:id/schedule'");
  const end = source.indexOf("app.post('/api/inbox/threads/:id/messages'", start);
  const route = source.slice(start, end);
  assert.equal(route.split("!/^\\+?[1-9]\\d{7,14}$/.test(currentValue)").length - 1, 2);
  const isValidE164 = /^\+?[1-9]\d{7,14}$/;
  assert.equal(isValidE164.test('+14155552671'), true);
  assert.equal(isValidE164.test('14155552671'), true);
  assert.equal(isValidE164.test('+0123456789'), false);
  assert.equal(isValidE164.test('+123'), false);
});
