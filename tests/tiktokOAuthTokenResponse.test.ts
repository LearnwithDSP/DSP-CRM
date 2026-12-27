import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeTikTokTokenResponse, oauthSuccessPage } from '../server/externalOAuth.ts';

test('reads TikTok current flat refresh-token responses and rotated refresh-token metadata', () => {
  const response = {
    access_token: 'access-token',
    refresh_token: 'refresh-token',
    expires_in: 7200,
    refresh_expires_in: 15552000,
    scope: 'user.info.basic,video.publish,video.upload',
    open_id: 'creator-open-id',
    token_type: 'Bearer',
  };

  assert.deepEqual(normalizeTikTokTokenResponse(response), response);
});

test('continues to accept a legacy nested token refresh data envelope', () => {
  const data = {
    access_token: 'access-token',
    refresh_token: 'refresh-token',
    expires_in: 7200,
    scope: 'user.info.basic,video.upload',
  };

  assert.deepEqual(normalizeTikTokTokenResponse({ data }), data);
});

test('safely rejects non-object token responses', () => {
  assert.deepEqual(normalizeTikTokTokenResponse(null), {});
  assert.deepEqual(normalizeTikTokTokenResponse('invalid'), {});
});

test('OAuth success page notifies its same-origin opener and closes the popup', () => {
  const html = oauthSuccessPage('tiktok_social', 'unit-test-nonce');
  assert.match(html, /dsp-smart-oauth-result/);
  assert.match(html, /<script nonce="unit-test-nonce">/);
  assert.match(html, /postMessage\(result, window\.location\.origin\)/);
  assert.match(html, /window\.close\(\)/);
  assert.match(html, /attempts < 4/);
  assert.match(html, /browser blocked automatic closing/);
  assert.match(html, /Return to DSP SMART/);
  assert.match(html, /"provider":"tiktok_social"/);
});
