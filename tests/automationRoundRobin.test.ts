import assert from 'node:assert/strict';
import test from 'node:test';
import { selectRoundRobinAssignee } from '../server/automationActions.ts';

test('round-robin chooses each active member in a balanced rotation', () => {
  const members = ['10000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000002'];
  assert.equal(selectRoundRobinAssignee(members, []), members[0]);
  assert.equal(selectRoundRobinAssignee(members, [members[0]]), members[1]);
  assert.equal(selectRoundRobinAssignee(members, [members[0], members[1]]), members[0]);
  assert.equal(selectRoundRobinAssignee(members, [members[0], members[1], members[0]]), members[1]);
});

test('round-robin ignores inactive or malformed assignment identities', () => {
  const members = ['10000000-0000-4000-8000-000000000002'];
  assert.equal(
    selectRoundRobinAssignee(members, ['not-a-uuid', '10000000-0000-4000-8000-000000000001']),
    members[0]
  );
  assert.equal(selectRoundRobinAssignee([], []), null);
});
