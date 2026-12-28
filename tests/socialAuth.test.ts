import assert from 'node:assert/strict';
import test from 'node:test';
import { SOCIAL_AUTH_OPTIONS, getSocialAuthRedirectUrl, getSocialAuthScopes } from '../src/modules/auth/socialAuth.ts';

test('social authentication exposes Google, Facebook, LinkedIn OIDC and Microsoft Azure', () => {
  assert.deepEqual(SOCIAL_AUTH_OPTIONS.filter((option) => option.enabled).map((option) => option.provider), ['google']);
  assert.deepEqual(SOCIAL_AUTH_OPTIONS.map((option) => option.provider), ['google', 'facebook', 'linkedin_oidc', 'azure']);
});

test('social auth redirects to the application callback and preserves its origin', () => {
  assert.equal(getSocialAuthRedirectUrl('https://app.dsp-smart.com.ng'), 'https://app.dsp-smart.com.ng/auth/callback');
  assert.equal(getSocialAuthRedirectUrl('http://localhost:5173'), 'http://localhost:5173/auth/callback');
});

test('social auth rejects insecure non-local callback origins and malformed URLs', () => {
  assert.throws(() => getSocialAuthRedirectUrl('http://app.dsp-smart.com.ng'), /HTTPS/);
  assert.throws(() => getSocialAuthRedirectUrl('not a URL'), /valid application origin/);
});

test('Microsoft Azure requests the email scope; other providers use their defaults', () => {
  assert.equal(getSocialAuthScopes('azure'), 'email');
  assert.equal(getSocialAuthScopes('google'), undefined);
  assert.equal(getSocialAuthScopes('facebook'), undefined);
  assert.equal(getSocialAuthScopes('linkedin_oidc'), undefined);
});
