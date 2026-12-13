import crypto from 'node:crypto';
import express, { type Express, type Request, type Response } from 'express';
import type { SupabaseClient } from '@supabase/supabase-js';

export interface WhatsAppWebhookOptions {
  serviceDb: SupabaseClient | null;
  verifyToken?: string;
  appSecret?: string;
}

function safeEqualText(left: string, right: string): boolean {
  const a = Buffer.from(left, 'utf8');
  const b = Buffer.from(right, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function isValidWhatsAppSignature(rawBody: Buffer, signature: string | undefined, appSecret: string): boolean {
  if (!signature || !/^sha256=[a-f0-9]{64}$/i.test(signature) || !appSecret) return false;
  const expected = `sha256=${crypto.createHmac('sha256', appSecret).update(rawBody).digest('hex')}`;
  return safeEqualText(signature.toLowerCase(), expected.toLowerCase());
}

export function registerWhatsAppWebhookRoutes(app: Express, options: WhatsAppWebhookOptions): void {
  const verifyToken = options.verifyToken ?? process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN ?? '';
  const appSecret = options.appSecret ?? process.env.META_APP_SECRET ?? '';

  // Register before express.json(): Meta's POST signature must be checked against the exact raw bytes.
  app.get('/api/webhooks/whatsapp', (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const mode = req.query['hub.mode'];
    const token = req.query['hub.verify_token'];
    const challenge = req.query['hub.challenge'];
    if (mode !== 'subscribe' || typeof token !== 'string' || typeof challenge !== 'string') {
      return res.sendStatus(400);
    }
    if (!verifyToken || !safeEqualText(token, verifyToken)) return res.sendStatus(403);
    return res.status(200).type('text/plain').send(challenge);
  });

  app.post(
    '/api/webhooks/whatsapp',
    express.raw({ type: 'application/json', limit: '2mb' }),
    async (req: Request, res: Response) => {
      res.setHeader('Cache-Control', 'no-store');
      if (!appSecret || !options.serviceDb) {
        return res.status(503).json({ error: 'WhatsApp webhook storage is not configured.' });
      }
      if (!Buffer.isBuffer(req.body)) return res.sendStatus(400);
      if (!isValidWhatsAppSignature(req.body, req.header('x-hub-signature-256'), appSecret)) {
        return res.sendStatus(401);
      }

      let payload: Record<string, unknown>;
      try {
        payload = JSON.parse(req.body.toString('utf8')) as Record<string, unknown>;
        if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return res.sendStatus(400);
      } catch {
        return res.sendStatus(400);
      }

      const eventHash = crypto.createHash('sha256').update(req.body).digest('hex');
      const { error } = await options.serviceDb
        .from('whatsapp_webhook_events')
        .insert({
          event_hash: eventHash,
          object: typeof payload.object === 'string' ? payload.object : 'unknown',
          payload,
        });

      // A repeated delivery of the same signed payload is acknowledged but can still
      // resume processing if the earlier attempt stored the event but failed downstream.
      if (error && error.code !== '23505') {
        console.error('WhatsApp webhook persistence failed:', error.code || 'unknown');
        return res.status(503).json({ error: 'Unable to persist WhatsApp webhook event.' });
      }

      const { data: processingResult, error: processingError } = await options.serviceDb.rpc(
        'process_whatsapp_webhook_event',
        { p_event_hash: eventHash }
      );

      if (processingError) {
        console.error('WhatsApp webhook processing failed:', processingError.code || 'unknown');
        await options.serviceDb
          .from('whatsapp_webhook_events')
          .update({ processing_error: 'Inbound message processing failed.' })
          .eq('event_hash', eventHash);
      } else if (
        processingResult &&
        typeof processingResult === 'object' &&
        (processingResult as Record<string, unknown>).status === 'unmapped_phone_number'
      ) {
        // Keep the event unprocessed so it can be retried after an administrator maps the number.
        console.warn('WhatsApp webhook received for an unmapped phone number.');
      }

      // The signed event is durable; acknowledge Meta even if tenant mapping or processing
      // needs operator attention. Duplicate deliveries can safely retry the processor.
      return res.sendStatus(200);
    }
  );
}
