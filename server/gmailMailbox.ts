import type { Express, Response, NextFunction } from 'express';
import type { SupabaseClient } from '@supabase/supabase-js';

type Auth = (req: any, res: Response, next: NextFunction) => any;
type Authorize = (req: any, res: Response, orgId: string, permission?: string | string[]) => Promise<boolean>;
type GmailTokenBundle = { access_token?: string; refresh_token?: string; expires_at?: string | null; account_label?: string; scopes?: string[] };

const clean = (value: unknown, max = 300) => typeof value === 'string' ? value.trim().slice(0, max) : '';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const GMAIL_READ = 'https://www.googleapis.com/auth/gmail.readonly';

async function readTokenBundle(db: SupabaseClient, orgId: string): Promise<GmailTokenBundle> {
  const { data, error } = await db.rpc('get_provider_secret', {
    p_organization_id: orgId,
    p_provider_key: 'google_gmail',
  });
  if (error || typeof data !== 'string' || !data) throw new Error('Gmail is not connected to this workspace.');
  try {
    const parsed = JSON.parse(data) as GmailTokenBundle;
    if (!parsed.access_token || !parsed.refresh_token) throw new Error('Gmail must be reconnected to restore secure token refresh.');
    return parsed;
  } catch {
    throw new Error('Stored Gmail credentials are invalid. Reconnect Gmail securely.');
  }
}

export async function getValidGmailAccessToken(
  db: SupabaseClient,
  orgId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  const bundle = await readTokenBundle(db, orgId);
  const expiresAt = bundle.expires_at ? Date.parse(bundle.expires_at) : 0;
  if (expiresAt > Date.now() + 90_000) return bundle.access_token!;

  const clientId = clean(process.env.GOOGLE_CLIENT_ID, 500);
  const clientSecret = clean(process.env.GOOGLE_CLIENT_SECRET, 500);
  if (!clientId || !clientSecret) throw new Error('Gmail OAuth credentials are not configured on the server.');
  const response = await fetchImpl('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: bundle.refresh_token!,
      grant_type: 'refresh_token',
    }),
    signal: AbortSignal.timeout(15000),
  });
  const payload = await response.json() as { access_token?: string; expires_in?: number; error?: string };
  if (!response.ok || !payload.access_token) {
    throw new Error(payload.error === 'invalid_grant'
      ? 'Gmail authorization has expired or been revoked. Reconnect Gmail.'
      : 'Google could not refresh Gmail authorization. Please retry or reconnect Gmail.');
  }

  const nextBundle: GmailTokenBundle = {
    ...bundle,
    access_token: payload.access_token,
    // Google commonly omits refresh_token on refresh; retain the existing one.
    refresh_token: bundle.refresh_token,
    expires_at: payload.expires_in
      ? new Date(Date.now() + Number(payload.expires_in) * 1000).toISOString()
      : null,
  };
  const { error: saveError } = await db.rpc('store_provider_secret', {
    p_organization_id: orgId,
    p_provider_key: 'google_gmail',
    p_secret: JSON.stringify(nextBundle),
    p_name: `dsp-crm-google_gmail-${orgId}`,
  });
  if (saveError) throw new Error('Gmail token refreshed but secure storage could not be updated. Retry safely.');
  await db.from('integration_connections').update({
    token_expires_at: nextBundle.expires_at,
    status: 'connected',
    error_detail: null,
  }).eq('organization_id', orgId).eq('provider_key', 'google_gmail');
  return payload.access_token;
}

export function registerGmailMailboxRoutes(
  app: Express,
  options: { serviceDb: SupabaseClient | null; requireAuth: Auth; assertOrgAccess: Authorize; fetchImpl?: typeof fetch },
): void {
  const { serviceDb, requireAuth, assertOrgAccess, fetchImpl = fetch } = options;

  app.get('/api/integrations/google_gmail/mailbox/messages', requireAuth, async (req: any, res: Response) => {
    if (!serviceDb) return res.status(503).json({ error: 'Secure Gmail storage is unavailable.' });
    const orgId = clean(req.headers['x-organization-id'], 64);
    if (!UUID.test(orgId)) return res.status(400).json({ error: 'Select one active workspace.' });
    if (!(await assertOrgAccess(req, res, orgId, 'inbox.read'))) return;

    const query = clean(req.query.q, 500);
    const maxResults = Math.max(1, Math.min(50, Number(req.query.maxResults) || 20));
    try {
      const { data: connection, error: connectionError } = await serviceDb.from('integration_connections')
        .select('status,granted_scopes').eq('organization_id', orgId).eq('provider_key', 'google_gmail').maybeSingle();
      if (connectionError || connection?.status !== 'connected') {
        return res.status(409).json({ error: 'Connect Gmail before opening its mailbox.' });
      }
      const scopes = Array.isArray(connection.granted_scopes) ? connection.granted_scopes : [];
      if (!scopes.includes(GMAIL_READ)) return res.status(403).json({ error: 'The connected Gmail account has not granted read access.' });

      const accessToken = await getValidGmailAccessToken(serviceDb, orgId, fetchImpl);
      const listUrl = new URL('https://gmail.googleapis.com/gmail/v1/users/me/messages');
      listUrl.searchParams.set('maxResults', String(maxResults));
      if (query) listUrl.searchParams.set('q', query);
      const listRes = await fetchImpl(listUrl, {
        headers: { Authorization: `Bearer ${accessToken}` },
        signal: AbortSignal.timeout(15000),
      });
      const listPayload = await listRes.json() as { messages?: Array<{ id: string; threadId: string }>; nextPageToken?: string; resultSizeEstimate?: number; error?: { message?: string } };
      if (!listRes.ok) {
        if (listRes.status === 401 || listRes.status === 403) {
          await serviceDb.from('integration_connections').update({ status: 'error', error_detail: 'Gmail API access was rejected; reconnect may be required.' })
            .eq('organization_id', orgId).eq('provider_key', 'google_gmail');
        }
        return res.status(listRes.status === 401 || listRes.status === 403 ? 409 : 502)
          .json({ error: 'Google could not retrieve Gmail messages. Reconnect if authorization was revoked.' });
      }

      const messages = await Promise.all((listPayload.messages || []).slice(0, maxResults).map(async (item) => {
        const detailUrl = `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(item.id)}?format=metadata&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Subject&metadataHeaders=Date`;
        const detailRes = await fetchImpl(detailUrl, {
          headers: { Authorization: `Bearer ${accessToken}` },
          signal: AbortSignal.timeout(15000),
        });
        if (!detailRes.ok) return null;
        const detail = await detailRes.json() as { id: string; threadId: string; snippet?: string; internalDate?: string; payload?: { headers?: Array<{ name: string; value: string }> }; labelIds?: string[] };
        const headers = detail.payload?.headers || [];
        const header = (name: string) => headers.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value || '';
        return {
          id: detail.id,
          threadId: detail.threadId,
          from: header('From'),
          to: header('To'),
          subject: header('Subject'),
          date: header('Date'),
          internalDate: detail.internalDate || null,
          snippet: detail.snippet || '',
          labels: detail.labelIds || [],
        };
      }));
      return res.setHeader('Cache-Control', 'no-store').json({
        messages: messages.filter(Boolean),
        nextPageToken: listPayload.nextPageToken || null,
        resultSizeEstimate: Number(listPayload.resultSizeEstimate || 0),
      });
    } catch (error: any) {
      return res.status(409).json({ error: error?.message || 'Unable to open Gmail mailbox.' });
    }
  });
  app.post('/api/integrations/google_gmail/mailbox/sync', requireAuth, async (req: any, res: Response) => {
    if (!serviceDb) return res.status(503).json({ error: 'Secure Gmail storage is unavailable.' });
    const orgId = clean(req.headers['x-organization-id'], 64);
    if (!UUID.test(orgId)) return res.status(400).json({ error: 'Select one active workspace.' });
    if (!(await assertOrgAccess(req, res, orgId, 'inbox.read'))) return;
    try {
      const { data: connection } = await serviceDb.from('integration_connections')
        .select('status,granted_scopes').eq('organization_id', orgId).eq('provider_key', 'google_gmail').maybeSingle();
      if (connection?.status !== 'connected' || !Array.isArray(connection.granted_scopes) ||
          !connection.granted_scopes.includes(GMAIL_READ)) {
        return res.status(409).json({ error: 'A connected Gmail account with read permission is required.' });
      }
      const token = await getValidGmailAccessToken(serviceDb, orgId, fetchImpl);
      const listUrl = new URL('https://gmail.googleapis.com/gmail/v1/users/me/threads');
      listUrl.searchParams.set('maxResults', String(Math.max(1, Math.min(25, Number(req.body?.maxResults) || 20))));
      listUrl.searchParams.set('q', clean(req.body?.q, 300) || 'in:inbox');
      const listRes = await fetchImpl(listUrl, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(15000) });
      const list = await listRes.json() as { threads?: Array<{ id: string }> };
      if (!listRes.ok) return res.status(502).json({ error: 'Google could not list Gmail conversations.' });

      const gmailAccount = clean((await readTokenBundle(serviceDb, orgId)).account_label, 200).toLowerCase();
      if (!gmailAccount) return res.status(409).json({ error: 'The connected Gmail account identity could not be verified.' });
      let imported = 0, skipped = 0;
      for (const item of list.threads || []) {
        const threadRes = await fetchImpl(`https://gmail.googleapis.com/gmail/v1/users/me/threads/${encodeURIComponent(item.id)}?format=full`, {
          headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(15000),
        });
        if (!threadRes.ok) { skipped++; continue; }
        const raw = await threadRes.json() as any;
        const rawMessages = Array.isArray(raw.messages) ? raw.messages : [];
        if (!rawMessages.length) { skipped++; continue; }
        const getHeader = (message: any, name: string) =>
          (message.payload?.headers || []).find((h: any) => String(h.name).toLowerCase() === name.toLowerCase())?.value || '';
        const decodePart = (part: any): string => {
          if (part?.body?.data) return Buffer.from(String(part.body.data).replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
          for (const child of part?.parts || []) {
            const found = decodePart(child);
            if (found) return found;
          }
          return '';
        };
        const first = rawMessages[0];
        const subject = clean(getHeader(first, 'Subject'), 500) || '(No subject)';
        const sender = clean(getHeader(first, 'From'), 250) || 'Gmail contact';
        const { data: thread, error: threadError } = await serviceDb.from('inbox_threads').upsert({
          organization_id: orgId, channel: 'email', external_thread_id: String(raw.id || item.id),
          subject, status: 'open', last_message_at: new Date(Number(rawMessages[rawMessages.length - 1].internalDate || Date.now())).toISOString(),
        }, { onConflict: 'organization_id,channel,external_thread_id' }).select('id').single();
        if (threadError || !thread) {
          console.error('[gmail-sync] Failed to upsert inbox thread', {
            organizationId: orgId,
            providerThreadId: clean(raw.id || item.id, 200),
            code: threadError?.code || null,
            message: threadError?.message || 'No thread returned',
          });
          skipped++;
          continue;
        }

        for (const message of rawMessages) {
          const messageId = clean(message.id, 200);
          if (!messageId) continue;
          const { data: existing } = await serviceDb.from('inbox_messages').select('id')
            .eq('organization_id', orgId).eq('provider_message_id', messageId).maybeSingle();
          if (existing) continue;
          const from = clean(getHeader(message, 'From'), 250) || sender;
          const plainBody = decodePart(message.payload) || clean(message.snippet, 4000);
          const inserted = await serviceDb.from('inbox_messages').insert({
            organization_id: orgId, thread_id: thread.id,
            direction: from.toLowerCase().includes(gmailAccount) ? 'outbound' : 'inbound',
            sender_name: from, body: plainBody || '(Message content unavailable)',
            delivery_status: 'received', provider_message_id: messageId,
          });
          if (!inserted.error) imported++;
        }
      }
      return res.setHeader('Cache-Control', 'no-store').json({ success: true, importedMessages: imported, skippedThreads: skipped });
    } catch (error: any) {
      return res.status(409).json({ error: error?.message || 'Gmail synchronisation failed.' });
    }
  });

  app.post('/api/integrations/google_gmail/mailbox/threads/:threadId/reply', requireAuth, async (req: any, res: Response) => {
    if (!serviceDb) return res.status(503).json({ error: 'Secure Gmail storage is unavailable.' });
    const orgId = clean(req.headers['x-organization-id'], 64);
    if (!UUID.test(orgId)) return res.status(400).json({ error: 'Select one active workspace.' });
    if (!(await assertOrgAccess(req, res, orgId, 'inbox.write'))) return;
    const body = typeof req.body?.body === 'string' ? req.body.body.trim() : '';
    if (!body || body.length > 12000) return res.status(400).json({ error: 'A reply between 1 and 12,000 characters is required.' });
    try {
      const { data: thread, error: threadError } = await serviceDb.from('inbox_threads').select('*')
        .eq('id', clean(req.params.threadId, 64)).eq('organization_id', orgId).eq('channel', 'email').maybeSingle();
      if (threadError || !thread) return res.status(404).json({ error: 'Gmail conversation was not found in this workspace.' });
      if (thread.status === 'opted_out') return res.status(422).json({ error: 'Contact has opted out. Outbound messaging is blocked.' });
      const { data: connection } = await serviceDb.from('integration_connections').select('status,granted_scopes')
        .eq('organization_id', orgId).eq('provider_key', 'google_gmail').maybeSingle();
      if (connection?.status !== 'connected' || !Array.isArray(connection.granted_scopes) ||
          !connection.granted_scopes.includes('https://www.googleapis.com/auth/gmail.send')) {
        return res.status(409).json({ error: 'Gmail send permission is not connected.' });
      }
      const bundle = await readTokenBundle(serviceDb, orgId);
      const token = await getValidGmailAccessToken(serviceDb, orgId, fetchImpl);
      const gmailThreadRes = await fetchImpl(`https://gmail.googleapis.com/gmail/v1/users/me/threads/${encodeURIComponent(thread.external_thread_id)}?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Message-ID&metadataHeaders=References`, {
        headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(15000),
      });
      if (!gmailThreadRes.ok) return res.status(502).json({ error: 'Unable to retrieve Gmail reply headers.' });
      const gmailThread = await gmailThreadRes.json() as any;
      const last = (gmailThread.messages || []).slice(-1)[0];
      const headers = last?.payload?.headers || [];
      const header = (name: string) => headers.find((h: any) => String(h.name).toLowerCase() === name.toLowerCase())?.value || '';
      const to = clean(header('From'), 250);
      const subject = clean(thread.subject, 500);
      if (!to || !bundle.account_label || /[\\r\\n]/.test(to) || /[\\r\\n]/.test(bundle.account_label)) return res.status(422).json({ error: 'Gmail recipient or sender identity could not be verified.' });
      const messageId = header('Message-ID');
      const references = [header('References'), messageId].filter(Boolean).join(' ');
      const mime = [
        `From: ${bundle.account_label}`, `To: ${to}`,
        `Subject: ${/^re:/i.test(subject) ? subject : `Re: ${subject}`}`,
        ...(messageId ? [`In-Reply-To: ${messageId}`] : []),
        ...(references ? [`References: ${references}`] : []),
        'MIME-Version: 1.0', 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: 8bit', '', body,
      ].join('\r\n');
      const encoded = Buffer.from(mime, 'utf8').toString('base64url');
      const sendRes = await fetchImpl('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
        method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ raw: encoded, threadId: thread.external_thread_id }), signal: AbortSignal.timeout(20000),
      });
      const sent = await sendRes.json() as { id?: string; error?: any };
      if (!sendRes.ok || !sent.id) return res.status(502).json({ error: 'Gmail did not confirm delivery acceptance. No sent status was recorded.' });
      const { data: saved, error: saveError } = await serviceDb.from('inbox_messages').insert({
        organization_id: orgId, thread_id: thread.id, direction: 'outbound',
        sender_name: bundle.account_label, body, delivery_status: 'sent', provider_message_id: sent.id,
      }).select('*').single();
      if (saveError || !saved) return res.status(502).json({ error: 'Gmail accepted the reply, but CRM could not save its delivery reference. Check Gmail before retrying.' });
      await serviceDb.from('inbox_threads').update({ last_message_at: new Date().toISOString() }).eq('id', thread.id).eq('organization_id', orgId);
      return res.status(202).json({ accepted: true, message: saved });
    } catch (error: any) {
      return res.status(409).json({ error: error?.message || 'Unable to send Gmail reply.' });
    }
  });

}
