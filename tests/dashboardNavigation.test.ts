import assert from 'node:assert/strict';
import test from 'node:test';
import { dashboardPathForSection } from '../src/utils/dashboardNavigation.ts';

test('platform-admin route is reserved for the platform-admin section', () => {
  const admin = { email: 'stanleypatrick380@gmail.com', fullName: 'Patrick', isPlatformSuperAdmin: true };
  assert.equal(dashboardPathForSection(admin, 'platform_admin'), '/admin-dashboard');
  assert.equal(dashboardPathForSection(admin, 'content'), '/stanleypatrick380-dashboard');
  assert.equal(dashboardPathForSection(admin, 'crm'), '/stanleypatrick380-dashboard');
});

test('workspace sections keep their normal dashboard route for customers', () => {
  const customer = { email: 'ramonbisola1@gmail.com', fullName: 'Ramon Bisola', isPlatformSuperAdmin: false };
  assert.equal(dashboardPathForSection(customer, 'content'), '/ramonbisola1-dashboard');
  assert.equal(dashboardPathForSection(customer, 'staff_portal'), '/staff-portal');
  assert.equal(dashboardPathForSection(customer, 'upgrade'), '/upgrade');
});

test('profiles without email still receive a stable workspace route', () => {
  assert.equal(dashboardPathForSection({ email: '', fullName: 'New Workspace Owner' }, 'content'), '/new-workspace-owner-dashboard');
});
