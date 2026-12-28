import assert from 'node:assert/strict';
import test from 'node:test';
import { canonicalPlatformAdminPortalPath, isPlatformAdminPortalPath } from '../src/utils/platformAdminRouting.ts';

test('recognises canonical and historical platform admin entry paths', () => {
  assert.equal(isPlatformAdminPortalPath('/platform-admin'), true);
  assert.equal(isPlatformAdminPortalPath('/plaform-admin'), true);
  assert.equal(isPlatformAdminPortalPath('/admin-dashboard'), true);
  assert.equal(isPlatformAdminPortalPath('/plaform-admin/security'), true);
  assert.equal(isPlatformAdminPortalPath('/workspace-dashboard'), false);
  assert.equal(isPlatformAdminPortalPath('/platform-administrator'), false);
});

test('uses separate canonical entry points before and after authentication', () => {
  assert.equal(canonicalPlatformAdminPortalPath(false), '/platform-admin');
  assert.equal(canonicalPlatformAdminPortalPath(true), '/admin-dashboard');
});
