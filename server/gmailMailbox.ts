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
}
