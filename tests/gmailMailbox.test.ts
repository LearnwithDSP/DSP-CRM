import test from 'node:test';
import assert from 'node:assert/strict';
import { getValidGmailAccessToken } from '../server/gmailMailbox.ts';

test('Gmail token helper returns an unexpired access token without refreshing', async () => {
  const original = process.env.GOOGLE_CLIENT_ID;
  process.env.GOOGLE_CLIENT_ID = 'test-client';
  const db = {
    rpc: async () => ({ data: JSON.stringify({
      access_token: 'still-valid', refresh_token: 'refresh-value',
      expires_at: new Date(Date.now() + 10 * 60_000).toISOString(),
    }), error: null }),
  } as any;
  let called = false;
  try {
    const token = await getValidGmailAccessToken(db, '00000000-0000-4000-8000-000000000001', async () => {
      called = true;
      throw new Error('fetch should not be called');
    });
    assert.equal(token, 'still-valid');
    assert.equal(called, false);
  } finally {
    if (original === undefined) delete process.env.GOOGLE_CLIENT_ID;
    else process.env.GOOGLE_CLIENT_ID = original;
  }
});

test('Gmail token helper refreshes expiring tokens and preserves the refresh token', async () => {
  const oldId = process.env.GOOGLE_CLIENT_ID;
  const oldSecret = process.env.GOOGLE_CLIENT_SECRET;
  process.env.GOOGLE_CLIENT_ID = 'test-client';
  process.env.GOOGLE_CLIENT_SECRET = 'test-secret';
  const rpcCalls: Array<{ name: string; args: any }> = [];
  const db = {
    rpc: async (name: string, args: any) => {
      rpcCalls.push({ name, args });
      if (name === 'get_provider_secret') return { data: JSON.stringify({
        access_token: 'expired', refresh_token: 'keep-this-refresh-token',
        expires_at: new Date(Date.now() - 60_000).toISOString(), account_label: 'owner@example.com',
      }), error: null };
      return { data: null, error: null };
    },
    from: () => ({
      update: () => ({ eq: () => ({ eq: async () => ({ error: null }) }) }),
    }),
  } as any;
  try {
    const token = await getValidGmailAccessToken(db, '00000000-0000-4000-8000-000000000001', async (input, init) => {
      assert.equal(String(input), 'https://oauth2.googleapis.com/token');
      const form = init?.body as URLSearchParams;
      assert.equal(form.get('refresh_token'), 'keep-this-refresh-token');
      return new Response(JSON.stringify({ access_token: 'fresh-token', expires_in: 3600 }), { status: 200 });
    });
    assert.equal(token, 'fresh-token');
    const stored = rpcCalls.find((call) => call.name === 'store_provider_secret');
    assert.ok(stored);
    const saved = JSON.parse(stored!.args.p_secret);
    assert.equal(saved.access_token, 'fresh-token');
    assert.equal(saved.refresh_token, 'keep-this-refresh-token');
    assert.ok(Date.parse(saved.expires_at) > Date.now());
  } finally {
    if (oldId === undefined) delete process.env.GOOGLE_CLIENT_ID; else process.env.GOOGLE_CLIENT_ID = oldId;
    if (oldSecret === undefined) delete process.env.GOOGLE_CLIENT_SECRET; else process.env.GOOGLE_CLIENT_SECRET = oldSecret;
  }
});
