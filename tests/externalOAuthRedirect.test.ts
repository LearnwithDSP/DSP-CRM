import assert from 'node:assert/strict';
import test from 'node:test';
import { externalOAuthRedirectUri } from '../server/externalOAuth.ts';

function withEnv(values: Record<string, string | undefined>, run: () => void) {
  const previous = Object.fromEntries(Object.keys(values).map((key) => [key, process.env[key]]));
  try {
    for (const [key, value] of Object.entries(values)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    run();
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

test('TikTok Social and Ads can use the verified custom domain without changing Gmail OAuth', () => {
  withEnv({
    APP_URL: 'https://dsp-crm-theta.vercel.app',
    FRONTEND_URL: undefined,
    TIKTOK_REDIRECT_BASE_URL: 'https://www.dsp-smart.com.ng',
    TIKTOK_ADS_REDIRECT_BASE_URL: 'https://www.dsp-smart.com.ng',
  }, () => {
    assert.equal(
      externalOAuthRedirectUri('tiktok_social'),
      'https://www.dsp-smart.com.ng/api/integrations/tiktok_social/oauth/callback',
    );
    assert.equal(
      externalOAuthRedirectUri('tiktok_ads'),
      'https://www.dsp-smart.com.ng/api/integrations/tiktok_ads/oauth/callback',
    );
    assert.equal(
      externalOAuthRedirectUri('google_gmail'),
      'https://dsp-crm-theta.vercel.app/api/integrations/google_gmail/oauth/callback',
    );
  });
});

test('TikTok callback origins reject non-HTTPS production URLs', () => {
  withEnv({
    APP_URL: 'https://dsp-crm-theta.vercel.app',
    TIKTOK_REDIRECT_BASE_URL: 'http://www.dsp-smart.com.ng',
  }, () => {
    assert.throws(
      () => externalOAuthRedirectUri('tiktok_social'),
      /OAuth application URL must use HTTPS/,
    );
  });
});
