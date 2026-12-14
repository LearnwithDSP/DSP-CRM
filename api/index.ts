import type { IncomingMessage, ServerResponse } from 'node:http';
import { createApiApp } from '../server.ts';

// Paystack webhook signature validation requires the untouched request bytes.
// Disable Vercel's automatic body parsing so Express's express.raw() can read them.
export const config = {
  api: {
    bodyParser: false,
  },
};

const app = createApiApp();

export default function handler(req: IncomingMessage, res: ServerResponse) {
  return app(req as any, res as any);
}
