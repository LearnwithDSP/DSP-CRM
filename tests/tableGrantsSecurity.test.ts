import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

test('new CRM tables revoke broad default grants and expose only intended operations', async () => {
  const sql = await readFile(new URL('../supabase/migrations/20261215000005_harden_new_table_grants.sql', import.meta.url), 'utf8');
  for (const table of ['business_goals','business_goal_actions','contact_channel_consents','marketing_campaign_recipient_snapshots']) {
    assert.match(sql, new RegExp('revoke all privileges on table public\\\\.' + table + ' from anon, authenticated'));
  }
  assert.match(sql, /grant select, insert, update, delete on table public\\.business_goals to authenticated/);
  assert.match(sql, /grant select, insert, update on table public\\.contact_channel_consents to authenticated/);
  assert.match(sql, /grant select, insert on table public\\.marketing_campaign_recipient_snapshots to authenticated/);
  assert.match(sql, /grant update \\(eligibility_status, exclusion_reason\\)/);
});
