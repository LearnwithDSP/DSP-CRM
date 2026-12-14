import crypto from 'node:crypto';
import type { Express, Request, Response, NextFunction } from 'express';
import type { SupabaseClient } from '@supabase/supabase-js';

type AuthMiddleware = (req: any, res: Response, next: NextFunction) => any;
type OrgAuthorizer = (req: any, res: Response, orgId: string, permission?: string) => Promise<boolean>;

interface ProviderRoutesOptions {
  serviceDb: SupabaseClient | null;
  requireAuth: AuthMiddleware;
  assertOrgAccess: OrgAuthorizer;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function activeOrg(req: Request): string {
  const header = req.header('x-organization-id') || '';
  const query = typeof req.query.organizationId === 'string' ? req.query.organizationId : '';
  if (!header || header === 'all' || !UUID.test(header) || (query && query !== header)) return '';
  return header;
}

function safeText(value: unknown, max = 500): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

async function providerSecret(db: SupabaseClient, orgId: string, provider: string): Promise<string> {
  const { data, error } = await db.rpc('get_provider_secret', {
    p_organization_id: orgId,
    p_provider_key: provider,
  });
  if (error || typeof data !== 'string' || !data) throw new Error('Provider credentials are not connected.');
  return data;
}

async function saveConnection(
  db: SupabaseClient,
  orgId: string,
  provider: string,
  category: string,
  label: string,
  scopes: string[] = []
): Promise<void> {
  const { error } = await db.from('integration_connections').upsert({
    organization_id: orgId,
    provider_key: provider,
    category,
    status: 'connected',
    account_label: label,
    granted_scopes: scopes,
    token_expires_at: null,
    last_synced_at: new Date().toISOString(),
    error_detail: null,
  }, { onConflict: 'organization_id,provider_key' });
  if (error) throw new Error('Unable to save provider connection.');
}

async function readConnection(db: SupabaseClient, orgId: string, provider: string) {
  const { data } = await db.from('integration_connections')
    .select('id,provider_key,category,status,account_label,granted_scopes,token_expires_at,last_synced_at,error_detail')
    .eq('organization_id', orgId).eq('provider_key', provider).maybeSingle();
  return data || null;
}

export function registerProviderConnectionRoutes(
  app: Express,
  { serviceDb, requireAuth, assertOrgAccess }: ProviderRoutesOptions
): void {
  app.get('/api/provider-connections', requireAuth, async (req: any, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const orgId = activeOrg(req);
    if (!orgId) return res.status(400).json({ error: 'Select one active workspace.' });
    if (!(await assertOrgAccess(req, res, orgId, 'integrations.write'))) return;
    if (!serviceDb) return res.status(503).json({ error: 'Secure provider storage is unavailable.' });
    const keys = ['meta_social', 'whatsapp_business', 'resend'];
    const rows = await Promise.all(keys.map((key) => readConnection(serviceDb, orgId, key)));
    return res.json({
      connections: rows.filter(Boolean),
      configuration: {
        metaSocial: Boolean(process.env.META_APP_ID || '2113773429266153') && Boolean(process.env.META_SOCIAL_LOGIN_CONFIG_ID || '990792557158192'),
        whatsapp: Boolean(process.env.META_APP_ID || '2113773429266153') && Boolean(process.env.META_WHATSAPP_CONFIG_ID || '993793650480476'),
        resend: true,
      },
    });
  });

  app.post('/api/integrations/resend/connect', requireAuth, async (req: any, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const orgId = activeOrg(req);
    if (!orgId) return res.status(400).json({ error: 'Select one active workspace.' });
    if (!(await assertOrgAccess(req, res, orgId, 'integrations.write'))) return;
    if (!serviceDb) return res.status(503).json({ error: 'Secure provider storage is unavailable.' });
    const apiKey = safeText(req.body?.apiKey, 300);
    if (!/^re_[A-Za-z0-9_]+$/.test(apiKey)) return res.status(400).json({ error: 'Enter a valid Resend API key.' });
    try {
      const check = await fetch('https://api.resend.com/domains', {
        headers: { Authorization: `Bearer ${apiKey}` },
        signal: AbortSignal.timeout(12000),
      });
      if (!check.ok) return res.status(422).json({ error: 'Resend rejected this API key. Check that it is active and has the required permissions.' });
      const payload = await check.json() as { data?: Array<{ name?: string; status?: string }> };
      const domains = Array.isArray(payload.data) ? payload.data : [];
      const verified = domains.filter((d) => d.status === 'verified');
      const stored = await serviceDb.rpc('store_provider_secret', {
        p_organization_id: orgId,
        p_provider_key: 'resend',
        p_secret: apiKey,
        p_name: `DSP CRM Resend ${orgId}`,
      });
      if (stored.error) throw new Error('Secure Resend credential storage failed.');
      await saveConnection(serviceDb, orgId, 'resend', 'messaging', verified[0]?.name || 'Resend connected', []);
      return res.json({ connected: true, verifiedDomains: verified.map((d) => d.name).filter(Boolean) });
    } catch (error) {
      console.error('[Resend connect]', error instanceof Error ? error.name : 'unknown');
      return res.status(502).json({ error: 'Unable to verify or securely save the Resend connection.' });
    }
  });

  app.post('/api/integrations/resend/send', requireAuth, async (req: any, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const orgId = activeOrg(req);
    if (!orgId) return res.status(400).json({ error: 'Select one active workspace.' });
    if (!(await assertOrgAccess(req, res, orgId, 'crm.write'))) return;
    if (!serviceDb) return res.status(503).json({ error: 'Secure provider storage is unavailable.' });
    const to = safeText(req.body?.to, 254).toLowerCase();
    const from = safeText(req.body?.from, 254);
    const subject = safeText(req.body?.subject, 180);
    const html = safeText(req.body?.html, 50000);
    const contactId = safeText(req.body?.contactId, 64);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to) || !subject || !html || !from) {
      return res.status(400).json({ error: 'A valid recipient, verified sender, subject and email body are required.' });
    }
    if (contactId) {
      const { data: contact } = await serviceDb.from('contacts')
        .select('id,email,consent_status,consent')
        .eq('id', contactId).eq('organization_id', orgId).maybeSingle();
      if (!contact || String(contact.email || '').toLowerCase() !== to ||
          (contact.consent !== true && contact.consent_status !== 'opted_in')) {
        return res.status(422).json({ error: 'This contact has not granted email marketing consent. Sending is blocked.' });
      }
    }
    try {
      const key = await providerSecret(serviceDb, orgId, 'resend');
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from, to: [to], subject, html }),
        signal: AbortSignal.timeout(15000),
      });
      const result = await response.json() as { id?: string; message?: string };
      if (!response.ok || !result.id) return res.status(response.status === 429 ? 429 : 502).json({ error: result.message || 'Resend could not accept the email.' });
      return res.status(202).json({ accepted: true, providerMessageId: result.id, status: 'accepted_by_provider' });
    } catch (error) {
      console.error('[Resend send]', error instanceof Error ? error.name : 'unknown');
      return res.status(503).json({ error: 'Email could not be sent. Check the provider connection and sender domain.' });
    }
  });

  app.post('/api/integrations/whatsapp/send', requireAuth, async (req: any, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const orgId = activeOrg(req);
    if (!orgId) return res.status(400).json({ error: 'Select one active workspace.' });
    if (!(await assertOrgAccess(req, res, orgId, 'inbox.write'))) return;
    if (!serviceDb) return res.status(503).json({ error: 'Secure provider storage is unavailable.' });
    const threadId = safeText(req.body?.threadId, 64);
    const body = safeText(req.body?.body, 4096);
    if (!UUID.test(threadId) || !body) return res.status(400).json({ error: 'A conversation and message are required.' });
    const { data: thread } = await serviceDb.from('inbox_threads')
      .select('id,organization_id,channel,status,contact_id,external_thread_id')
      .eq('id', threadId).eq('organization_id', orgId).maybeSingle();
    if (!thread || thread.channel !== 'whatsapp') return res.status(404).json({ error: 'WhatsApp conversation not found.' });
    if (thread.status === 'opted_out') return res.status(422).json({ error: 'Contact has opted out. Outbound messaging is blocked.' });
    const { data: contact } = await serviceDb.from('contacts')
      .select('id,whatsapp_phone_e164,consent,consent_status')
      .eq('id', thread.contact_id).eq('organization_id', orgId).maybeSingle();
    if (!contact?.whatsapp_phone_e164) return res.status(422).json({ error: 'The contact has no WhatsApp phone number.' });
    if (contact.consent !== true && contact.consent_status !== 'opted_in') {
      return res.status(422).json({ error: 'WhatsApp consent is not recorded. Outbound messaging is blocked.' });
    }
    const { data: lastInbound } = await serviceDb.from('inbox_messages')
      .select('created_at').eq('thread_id', thread.id).eq('direction', 'inbound')
      .order('created_at', { ascending: false }).limit(1).maybeSingle();
    const lastInboundAt = lastInbound?.created_at ? new Date(lastInbound.created_at).getTime() : 0;
    if (!lastInboundAt || Date.now() - lastInboundAt > 24 * 60 * 60 * 1000) {
      return res.status(422).json({ error: 'The 24-hour WhatsApp customer-service window is closed. Use an approved WhatsApp template to re-open the conversation.' });
    }
    try {
      const token = await providerSecret(serviceDb, orgId, 'whatsapp_business');
      const phoneNumberIdFromThread = safeText(thread.external_thread_id, 300).split(':')[1] || '';
      const { data: mapping } = await serviceDb.from('whatsapp_phone_number_mappings')
        .select('phone_number_id').eq('organization_id', orgId)
        .eq('phone_number_id', phoneNumberIdFromThread).maybeSingle();
      if (!mapping?.phone_number_id) return res.status(409).json({ error: 'WhatsApp phone number mapping for this conversation is unavailable.' });
      const version = process.env.META_GRAPH_API_VERSION || 'v24.0';
      const response = await fetch(`https://graph.facebook.com/${version}/${mapping.phone_number_id}/messages`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          recipient_type: 'individual',
          to: contact.whatsapp_phone_e164.replace(/[^0-9]/g, ''),
          type: 'text',
          text: { preview_url: false, body },
        }),
        signal: AbortSignal.timeout(15000),
      });
      const payload = await response.json() as { messages?: Array<{ id?: string }>; error?: { message?: string } };
      const providerId = payload.messages?.[0]?.id;
      if (!response.ok || !providerId) return res.status(502).json({ error: payload.error?.message || 'WhatsApp did not accept the message.' });
      const { data: saved, error } = await serviceDb.from('inbox_messages').insert({
        organization_id: orgId, thread_id: thread.id, direction: 'outbound',
        sender_name: req.user?.fullName || 'Workspace user', body,
        delivery_status: 'sent_to_provider', provider_message_id: providerId,
      }).select('*').single();
      if (error) return res.status(502).json({ error: 'Provider accepted the message but CRM could not record its delivery reference.' });
      await serviceDb.from('inbox_threads').update({ last_message_at: new Date().toISOString() }).eq('id', thread.id);
      return res.status(202).json({ accepted: true, message: saved });
    } catch (error) {
      console.error('[WhatsApp send]', error instanceof Error ? error.name : 'unknown');
      return res.status(503).json({ error: 'WhatsApp messaging is not fully connected for this workspace.' });
    }
  });
  app.get('/api/provider-connections/meta-config', requireAuth, async (req: any, res: Response) => {
    const orgId = activeOrg(req);
    if (!orgId) return res.status(400).json({ error: 'Select one active workspace.' });
    if (!(await assertOrgAccess(req, res, orgId, 'integrations.write'))) return;
    const appId = process.env.META_APP_ID || '2113773429266153';
    return res.json({
      appId,
      socialConfigId: process.env.META_SOCIAL_LOGIN_CONFIG_ID || '990792557158192',
      whatsappConfigId: process.env.META_WHATSAPP_CONFIG_ID || '993793650480476',
    });
  });

  app.post('/api/integrations/meta/:provider/complete', requireAuth, async (req: any, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const orgId = activeOrg(req);
    const provider = req.params.provider === 'social' ? 'meta_social' : req.params.provider === 'whatsapp' ? 'whatsapp_business' : '';
    if (!provider || !orgId) return res.status(400).json({ error: 'Invalid provider or workspace.' });
    if (!(await assertOrgAccess(req, res, orgId, 'integrations.write'))) return;
    if (!serviceDb) return res.status(503).json({ error: 'Secure provider storage is unavailable.' });
    const code = safeText(req.body?.code, 4096);
    if (code.length < 10 || /[\s\r\n\0]/.test(code)) return res.status(400).json({ error: 'Meta authorization code is invalid.' });
    const appId = process.env.META_APP_ID || '2113773429266153';
    const appSecret = process.env.META_APP_SECRET || '';
    const version = process.env.META_GRAPH_API_VERSION || 'v24.0';
    if (!appSecret) return res.status(503).json({ error: 'META_APP_SECRET is not configured on the server.' });
    try {
      const tokenUrl = new URL(`https://graph.facebook.com/${version}/oauth/access_token`);
      tokenUrl.searchParams.set('client_id', appId);
      tokenUrl.searchParams.set('client_secret', appSecret);
      tokenUrl.searchParams.set('code', code);
      const tokenResponse = await fetch(tokenUrl, { signal: AbortSignal.timeout(15000) });
      const tokenPayload = await tokenResponse.json() as { access_token?: string; expires_in?: number; error?: { message?: string } };
      if (!tokenResponse.ok || !tokenPayload.access_token) return res.status(422).json({ error: tokenPayload.error?.message || 'Meta authorization-code exchange failed.' });
      let accessToken = tokenPayload.access_token;
      let expiresIn = Number(tokenPayload.expires_in || 0);
      const proof = () => crypto.createHmac('sha256', appSecret).update(accessToken).digest('hex');

      if (provider === 'meta_social') {
        const permissionsUrl = new URL(`https://graph.facebook.com/${version}/me/permissions`);
        permissionsUrl.searchParams.set('access_token', accessToken);
        permissionsUrl.searchParams.set('appsecret_proof', proof());
        const permissionsResponse = await fetch(permissionsUrl, { signal: AbortSignal.timeout(15000) });
        const permissionsPayload = await permissionsResponse.json() as { data?: Array<{ permission?: string; status?: string }> };
        const required = ['pages_show_list','pages_read_engagement','pages_manage_posts','instagram_basic','instagram_content_publish'];
        const granted = (permissionsPayload.data || []).filter((item) => item.status === 'granted').map((item) => item.permission);
        if (!permissionsResponse.ok || required.some((scope) => !granted.includes(scope))) {
          return res.status(422).json({ error: 'Meta did not grant every required Facebook Page and Instagram publishing permission. Review the app permissions and try again.' });
        }
        const longUrl = new URL(`https://graph.facebook.com/${version}/oauth/access_token`);
        longUrl.searchParams.set('grant_type', 'fb_exchange_token');
        longUrl.searchParams.set('client_id', appId);
        longUrl.searchParams.set('client_secret', appSecret);
        longUrl.searchParams.set('fb_exchange_token', accessToken);
        const longResponse = await fetch(longUrl, { signal: AbortSignal.timeout(15000) });
        const longPayload = await longResponse.json() as { access_token?: string; expires_in?: number };
        if (longResponse.ok && longPayload.access_token) {
          accessToken = longPayload.access_token;
          expiresIn = Number(longPayload.expires_in || 0);
        }
        const pagesUrl = new URL(`https://graph.facebook.com/${version}/me/accounts`);
        pagesUrl.searchParams.set('fields', 'id,name,instagram_business_account{id,username}');
        pagesUrl.searchParams.set('limit', '100');
        pagesUrl.searchParams.set('access_token', accessToken);
        pagesUrl.searchParams.set('appsecret_proof', proof());
        const pagesResponse = await fetch(pagesUrl, { signal: AbortSignal.timeout(15000) });
        const pagesPayload = await pagesResponse.json() as { data?: Array<{ id?: string; name?: string; instagram_business_account?: { id?: string; username?: string } }> };
        if (!pagesResponse.ok || !Array.isArray(pagesPayload.data)) return res.status(422).json({ error: 'Meta did not return accessible Facebook Pages. Confirm Page permissions and asset access.' });
        const pageCount = pagesPayload.data.length;
        const instagramCount = pagesPayload.data.filter((page) => page.instagram_business_account?.id).length;
        const socialStored = await serviceDb.rpc('store_provider_secret', {
          p_organization_id: orgId, p_provider_key: provider, p_secret: accessToken, p_name: `DSP CRM Meta Social ${orgId}`,
        });
        if (socialStored.error) throw new Error('Secure Meta Social credential storage failed.');
        await saveConnection(serviceDb, orgId, provider, 'social', `${pageCount} Facebook Page(s) · ${instagramCount} Instagram account(s)`, ['pages_show_list','pages_read_engagement','pages_manage_posts','instagram_basic','instagram_content_publish']);
        return res.json({ connected: true, pages: pageCount, instagramAccounts: instagramCount, expiresIn });
      }

      const sessionInfo = req.body?.sessionInfo && typeof req.body.sessionInfo === 'object' ? req.body.sessionInfo as Record<string, unknown> : {};
      const wabaId = safeText(sessionInfo.waba_id || sessionInfo.wabaId || sessionInfo.whatsapp_business_account_id, 100);
      const phoneNumberId = safeText(sessionInfo.phone_number_id || sessionInfo.phoneNumberId, 100);
      if (!wabaId || !phoneNumberId) return res.status(422).json({ error: 'WhatsApp signup completed without the WABA and phone-number details. Retry onboarding and allow the Meta signup window to finish.' });
      const proofValue = proof();
      const phoneUrl = new URL(`https://graph.facebook.com/${version}/${phoneNumberId}`);
      phoneUrl.searchParams.set('fields', 'id,display_phone_number,verified_name');
      phoneUrl.searchParams.set('access_token', accessToken);
      phoneUrl.searchParams.set('appsecret_proof', proofValue);
      const phoneResponse = await fetch(phoneUrl, { signal: AbortSignal.timeout(15000) });
      const phonePayload = await phoneResponse.json() as { id?: string; display_phone_number?: string; verified_name?: string };
      if (!phoneResponse.ok || phonePayload.id !== phoneNumberId) return res.status(422).json({ error: 'Unable to verify the WhatsApp phone number returned by Meta.' });
      const wabaUrl = new URL(`https://graph.facebook.com/${version}/${wabaId}/phone_numbers`);
      wabaUrl.searchParams.set('fields', 'id');
      wabaUrl.searchParams.set('access_token', accessToken);
      wabaUrl.searchParams.set('appsecret_proof', proofValue);
      const wabaResponse = await fetch(wabaUrl, { signal: AbortSignal.timeout(15000) });
      const wabaPayload = await wabaResponse.json() as { data?: Array<{ id?: string }> };
      if (!wabaResponse.ok || !wabaPayload.data?.some((phone) => phone.id === phoneNumberId)) {
        return res.status(422).json({ error: 'The selected phone number does not belong to the WhatsApp Business Account returned by signup.' });
      }
      const whatsappStored = await serviceDb.rpc('store_provider_secret', {
        p_organization_id: orgId, p_provider_key: provider, p_secret: accessToken, p_name: `DSP CRM WhatsApp ${orgId}`,
      });
      if (whatsappStored.error) throw new Error('Secure WhatsApp credential storage failed.');
      const { error: mappingError } = await serviceDb.from('whatsapp_phone_number_mappings').upsert({
        phone_number_id: phoneNumberId, waba_id: wabaId, organization_id: orgId,
        display_phone_number: phonePayload.display_phone_number || null, updated_at: new Date().toISOString(),
      }, { onConflict: 'phone_number_id' });
      if (mappingError) throw new Error('Unable to save WhatsApp phone-number mapping.');
      const subscribeUrl = `https://graph.facebook.com/${version}/${wabaId}/subscribed_apps`;
      const subscribeResponse = await fetch(subscribeUrl, {
        method: 'POST',
        headers: { Authorization: `Bearer ${accessToken}` },
        signal: AbortSignal.timeout(15000),
      });
      if (!subscribeResponse.ok) console.warn('[WhatsApp signup] App subscription request did not complete.');
      await saveConnection(serviceDb, orgId, provider, 'messaging', phonePayload.display_phone_number || phonePayload.verified_name || 'WhatsApp Business connected', ['whatsapp_business_management','whatsapp_business_messaging']);
      return res.json({ connected: true, phoneNumber: phonePayload.display_phone_number || null, webhookSubscribed: subscribeResponse.ok });
    } catch (error) {
      console.error('[Meta provider completion]', error instanceof Error ? error.name : 'unknown');
      return res.status(502).json({ error: 'Meta authorization was received, but the provider connection could not be completed.' });
    }
  });

}
