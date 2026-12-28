import assert from 'node:assert/strict';
import test from 'node:test';
import { isAppExperienceHost, resolveDomainSurfaceRedirect } from '../src/utils/domainRouting.ts';

test('public website root and public content remain on the public domain', () => {
  assert.equal(resolveDomainSurfaceRedirect('dsp-smart.com.ng', '/', ''), null);
  assert.equal(resolveDomainSurfaceRedirect('www.dsp-smart.com.ng', '/privacy-policy', ''), null);
  assert.equal(resolveDomainSurfaceRedirect('dsp-smart.com.ng', '/sale-pitch', '?src=campaign'), null);
});

test('login, registration and dashboard routes move from public domain to app domain', () => {
  assert.equal(resolveDomainSurfaceRedirect('dsp-smart.com.ng', '/login', ''), 'https://app.dsp-smart.com.ng/login');
  assert.equal(resolveDomainSurfaceRedirect('www.dsp-smart.com.ng', '/register', ''), 'https://app.dsp-smart.com.ng/register');
  assert.equal(resolveDomainSurfaceRedirect('dsp-smart.com.ng', '/patrick-dashboard', '?module=content'), 'https://app.dsp-smart.com.ng/patrick-dashboard?module=content');
  assert.equal(resolveDomainSurfaceRedirect('dsp-smart.com.ng', '/auth/callback', '?code=abc'), 'https://app.dsp-smart.com.ng/auth/callback?code=abc');
});

test('app domain keeps authentication and dashboard routes in the app', () => {
  assert.equal(isAppExperienceHost('app.dsp-smart.com.ng'), true);
  assert.equal(isAppExperienceHost('sandbox-app.dsp-smart.com.ng'), true);
  assert.equal(resolveDomainSurfaceRedirect('app.dsp-smart.com.ng', '/login', ''), null);
  assert.equal(resolveDomainSurfaceRedirect('app.dsp-smart.com.ng', '/auth/callback', ''), null);
  assert.equal(resolveDomainSurfaceRedirect('app.dsp-smart.com.ng', '/patrick-dashboard', ''), null);
});

test('app domain keeps public and legal pages local so authenticated users retain the dashboard shortcut', () => {
  assert.equal(resolveDomainSurfaceRedirect('app.dsp-smart.com.ng', '/help', ''), null);
  assert.equal(resolveDomainSurfaceRedirect('app.dsp-smart.com.ng', '/privacy-policy', ''), null);
  assert.equal(resolveDomainSurfaceRedirect('app.dsp-smart.com.ng', '/terms-of-service', ''), null);
});

test('platform admin typo route is routed to the protected app surface', () => {
  assert.equal(resolveDomainSurfaceRedirect('dsp-smart.com.ng', '/plaform-admin', ''), 'https://app.dsp-smart.com.ng/plaform-admin');
  assert.equal(resolveDomainSurfaceRedirect('app.dsp-smart.com.ng', '/plaform-admin', ''), null);
});

test('dashboard module deep links from the public host are routed to the app origin', () => {
  assert.equal(
    resolveDomainSurfaceRedirect('dsp-smart.com.ng', '/', '?module=content'),
    'https://app.dsp-smart.com.ng/?module=content'
  );
});

test('password recovery requests from the public host are routed to the app origin', () => {
  assert.equal(resolveDomainSurfaceRedirect('dsp-smart.com.ng', '/', '?type=recovery'), 'https://app.dsp-smart.com.ng/?type=recovery');
});
