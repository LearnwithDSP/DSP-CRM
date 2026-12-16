import crypto from 'node:crypto';
import { normalizeEnvValue } from './dataStore.ts';

export type MetaProviderSlug = 'social' | 'whatsapp';

export interface ProviderMetaOAuthConfig {
  appId: string;
  appSecret: string;
  graphVersion: string;
  socialConfigId: string;
  whatsappConfigId: string;
  configId: string;
  appUrl: URL;
  redirectUri: string;
}

export class MetaProviderConfigError extends Error {
  status: number;
  code: string;
  constructor(code: string, message: string, status = 503) {
    super(message);
    this.name = 'MetaProviderConfigError';
    this.code = code;
    this.status = status;
  }
}

function isPlaceholder(value: string): boolean {
  const lower = value.toLowerCase();
  return (
    !value ||
    value.startsWith('MY_') ||
    value.startsWith('<') ||
    value.endsWith('>') ||
    lower.startsWith('your_') ||
    lower.startsWith('your-') ||
    lower.includes('placeholder') ||
    lower === 'changeme'
  );
}

export function resolveCanonicalAppUrl(env: Record<string, string | undefined> = process.env): URL {
  const raw = normalizeEnvValue(env.APP_URL) || normalizeEnvValue(env.FRONTEND_URL);
  if (!raw || isPlaceholder(raw)) {
    if (env.NODE_ENV === 'production') {
      throw new MetaProviderConfigError(
        'MISSING_APP_URL',
        'Server APP_URL must be configured before starting Meta or WhatsApp OAuth.'
      );
    }
    return new URL('http://localhost:3000');
  }

  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new MetaProviderConfigError(
      'INVALID_APP_URL',
      'Server APP_URL is invalid and cannot be used for Meta OAuth callbacks.'
    );
  }

  const isLocal = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
  if (parsed.protocol !== 'https:' && !isLocal) {
    throw new MetaProviderConfigError(
      'INSECURE_APP_URL',
      'Server APP_URL must use HTTPS in non-local environments.'
    );
  }

  return parsed;
}

export const PROVIDER_META_CALLBACK_PATH = '/api/integrations/meta/callback';

export function resolveProviderMetaConfig(
  provider: MetaProviderSlug,
  options: { requireSecret?: boolean; env?: Record<string, string | undefined> } = {}
): ProviderMetaOAuthConfig {
  const env = options.env || process.env;
  const appUrl = resolveCanonicalAppUrl(env);

  const rawAppId = normalizeEnvValue(env.META_APP_ID);
  const appId = rawAppId && !isPlaceholder(rawAppId) ? rawAppId : '2113773429266153';

  const appSecret = normalizeEnvValue(env.META_APP_SECRET);
  if (options.requireSecret && (!appSecret || isPlaceholder(appSecret))) {
    throw new MetaProviderConfigError(
      'MISSING_META_APP_SECRET',
      'META_APP_SECRET is not configured on the server.'
    );
  }

  const rawVersion = normalizeEnvValue(env.META_GRAPH_API_VERSION);
  const graphVersion = rawVersion && !isPlaceholder(rawVersion) ? rawVersion : 'v24.0';
  if (!/^v\d+\.\d+$/.test(graphVersion)) {
    throw new MetaProviderConfigError(
      'INVALID_META_GRAPH_API_VERSION',
      'META_GRAPH_API_VERSION must follow vNN.N format.'
    );
  }

  const rawSocialId = normalizeEnvValue(env.META_SOCIAL_LOGIN_CONFIG_ID);
  const socialConfigId = rawSocialId && !isPlaceholder(rawSocialId) ? rawSocialId : '990792557158192';

  const rawWhatsappId = normalizeEnvValue(env.META_WHATSAPP_CONFIG_ID);
  const whatsappConfigId = rawWhatsappId && !isPlaceholder(rawWhatsappId) ? rawWhatsappId : '993793650480476';

  const configId = provider === 'whatsapp' ? whatsappConfigId : socialConfigId;

  const overrideRedirect =
    (provider === 'whatsapp'
      ? normalizeEnvValue(env.META_WHATSAPP_REDIRECT_URI)
      : normalizeEnvValue(env.META_SOCIAL_REDIRECT_URI)) ||
    normalizeEnvValue(env.META_PROVIDER_REDIRECT_URI);

  let redirectUri = `${appUrl.origin}${PROVIDER_META_CALLBACK_PATH}`;
  if (overrideRedirect && !isPlaceholder(overrideRedirect)) {
    let parsedRedirect: URL;
    try {
      parsedRedirect = new URL(overrideRedirect);
    } catch {
      throw new MetaProviderConfigError(
        'INVALID_META_PROVIDER_REDIRECT_URI',
        'Configured Meta provider redirect URI is not a valid URL.'
      );
    }
    const isLocal = parsedRedirect.hostname === 'localhost' || parsedRedirect.hostname === '127.0.0.1';
    if (parsedRedirect.protocol !== 'https:' && !isLocal) {
      throw new MetaProviderConfigError(
        'INSECURE_META_PROVIDER_REDIRECT_URI',
        'Configured Meta provider redirect URI must use HTTPS.'
      );
    }
    if (parsedRedirect.origin !== appUrl.origin) {
      throw new MetaProviderConfigError(
        'META_PROVIDER_REDIRECT_ORIGIN_MISMATCH',
        'Configured Meta provider redirect URI origin must match APP_URL.'
      );
    }
    if (parsedRedirect.pathname !== PROVIDER_META_CALLBACK_PATH) {
      throw new MetaProviderConfigError(
        'META_PROVIDER_REDIRECT_PATH_INVALID',
        `Meta provider redirect URI path must be ${PROVIDER_META_CALLBACK_PATH}.`
      );
    }
    redirectUri = parsedRedirect.toString();
  }

  return {
    appId,
    appSecret,
    graphVersion,
    socialConfigId,
    whatsappConfigId,
    configId,
    appUrl,
    redirectUri,
  };
}

export function buildProviderOAuthDialogUrl(params: {
  config: ProviderMetaOAuthConfig;
  provider: MetaProviderSlug;
  state: string;
}): string {
  const { config, provider, state } = params;
  const authUrl = new URL(`https://www.facebook.com/${config.graphVersion}/dialog/oauth`);
  authUrl.searchParams.set('client_id', config.appId);
  authUrl.searchParams.set('redirect_uri', config.redirectUri);
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set('config_id', config.configId);
  authUrl.searchParams.set('state', state);
  authUrl.searchParams.set('override_default_response_type', 'true');
  if (provider === 'whatsapp') {
    authUrl.searchParams.set('extras', JSON.stringify({ sessionInfoVersion: 3 }));
  }
  return authUrl.toString();
}

export interface MappedMetaOAuthError {
  status: number;
  code: string;
  reason: string;
  message: string;
}

export function mapMetaGraphOAuthError(
  payload: { error?: { code?: number; error_subcode?: number; message?: string; type?: string } } | null | undefined,
  redirectUri: string
): MappedMetaOAuthError {
  const err = payload?.error;
  const graphCode = Number(err?.code || 0);
  const subcode = Number(err?.error_subcode || 0);
  const rawMsg = String(err?.message || '');

  if (
    (graphCode === 100 && subcode === 36008) ||
    /redirect_uri.*identical|error validating verification code/i.test(rawMsg)
  ) {
    return {
      status: 422,
      code: 'META_REDIRECT_URI_MISMATCH',
      reason: 'redirect_uri_mismatch',
      message: `Meta rejected the OAuth verification code because the callback redirect_uri did not match (${redirectUri}). Verify that this exact URL is added to Valid OAuth Redirect URIs in your Meta App Dashboard.`,
    };
  }

  if (
    subcode === 36009 ||
    /already been used|authorization code has expired|code has expired/i.test(rawMsg)
  ) {
    return {
      status: 422,
      code: 'META_CODE_EXPIRED_OR_USED',
      reason: 'authorization_code_expired_or_used',
      message: 'This Meta authorization code expired or was already used. Start a fresh connection.',
    };
  }

  return {
    status: 422,
    code: 'META_TOKEN_EXCHANGE_FAILED',
    reason: 'token_exchange_failed',
    message: 'Meta authorization-code exchange failed. Please verify Meta App configuration and try again.',
  };
}

export function hashOAuthValue(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}
