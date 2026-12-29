import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import express from 'express';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import { registerWhatsAppWebhookRoutes } from '../server/whatsappWebhook.ts';

const VERIFY_TOKEN = 'test-whatsapp-verify-token';
const APP_SECRET = 'test-meta-app-secret';

async function withServer(run: (baseUrl: string, stored: any[], processed: string[]) => Promise<void>) {
  const stored: any[] = [];
  const processed: string[] = [];
  const serviceDb: any = {
    from(table: string) {
      assert.equal(table, 'whatsapp_webhook_events');
      return {
        insert: async (row: any) => {
          if (stored.some((item) => item.event_hash === row.event_hash)) {
            return { error: { code: '23505' } };
          }
          stored.push(row);
          return { error: null };
        },
        update: (_values: any) => ({
          eq: async (_column: string, _value: string) => ({ error: null }),
        }),
      };
    },
    rpc: async (name: string, args: any) => {
      assert.equal(name, 'process_whatsapp_webhook_event');
      processed.push(args.p_event_hash);
      return { data: { status: 'processed' }, error: null };
    },
  };
  const app = express();
  // Simulate deployments where Express query parsing is disabled. Meta's dotted
  // verification keys must still be read from the original request URL.
  app.set('query parser', false);
  registerWhatsAppWebhookRoutes(app, { serviceDb, verifyToken: VERIFY_TOKEN, appSecret: APP_SECRET });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address() as AddressInfo;
  try {
    await run(`http://127.0.0.1:${address.port}`, stored, processed);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((err) => err ? reject(err) : resolve()));
  }
}

test('WhatsApp webhook GET verifies Meta challenge even when Express query parsing is disabled', async () => {
  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=${VERIFY_TOKEN}&hub.challenge=challenge-123`);
    assert.equal(response.status, 200);
    assert.equal(await response.text(), 'challenge-123');
  });
});

test('WhatsApp webhook GET rejects an incorrect verify token with 403', async () => {
  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=challenge-123`);
    assert.equal(response.status, 403);
  });
});

test('WhatsApp webhook GET rejects missing verification parameters with 400', async () => {
  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/webhooks/whatsapp?hub.mode=subscribe`);
    assert.equal(response.status, 400);
  });
});

test('WhatsApp webhook POST validates signature and persists the raw event once', async () => {
  await withServer(async (baseUrl, stored, processed) => {
    const body = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ id: '123', changes: [] }] });
    const signature = `sha256=${crypto.createHmac('sha256', APP_SECRET).update(body).digest('hex')}`;
    const send = () => fetch(`${baseUrl}/api/webhooks/whatsapp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-hub-signature-256': signature },
      body,
    });
    assert.equal((await send()).status, 200);
    assert.equal((await send()).status, 200);
    assert.equal(stored.length, 1);
    assert.equal(stored[0].payload.object, 'whatsapp_business_account');
    assert.equal(processed.length, 2, 'both initial and duplicate deliveries may resume idempotent processing');
  });
});

test('WhatsApp webhook POST rejects an invalid signature', async () => {
  await withServer(async (baseUrl, stored) => {
    const response = await fetch(`${baseUrl}/api/webhooks/whatsapp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-hub-signature-256': `sha256=${'0'.repeat(64)}` },
      body: JSON.stringify({ object: 'whatsapp_business_account' }),
    });
    assert.equal(response.status, 401);
    assert.equal(stored.length, 0);
  });
});
