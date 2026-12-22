export interface MetaOAuthNotice {
  status: 'connected' | 'error';
  provider?: 'ads' | 'social' | 'whatsapp';
  message: string;
}

const SAFE_META_OAUTH_ERROR_MESSAGES: Record<string, string> = {
  authorization_denied: 'Meta Ads authorization was cancelled or declined.',
  invalid_state: 'Meta connection verification failed. Please start the connection again.',
  expired_or_replayed_state: 'Meta connection session expired or was already used. Please try again.',
  missing_authorization_code: 'Meta did not return a valid authorization code. Please try again.',
  initiating_user_unavailable: 'Your account session could not be verified for this Meta connection.',
  workspace_access_changed: 'Workspace permissions changed before Meta authorization completed.',
  token_exchange_failed: 'Meta authorization could not be completed. Please try again.',
  redirect_uri_mismatch:
    'Meta rejected the verification code because the OAuth callback redirect URI did not match your Meta App Dashboard configuration.',
  authorization_code_expired_or_used:
    'This Meta authorization code expired or was already used. Please start a fresh connection.',
  token_lifecycle_exchange_failed: 'Meta token verification did not complete. Please try again.',
  required_permissions_not_granted:
    'Required Meta Ads permissions (ads_read and ads_management) were not granted.',
  identity_verification_failed: 'Unable to verify your Meta account identity. Please try again.',
  connection_record_failed: 'Unable to save the workspace Meta connection. Please try again.',
  secure_storage_failed: 'Unable to securely store Meta credentials on the server.',
  server_not_configured: 'Meta Ads integration is not fully configured on the server.',
  rate_limited: 'Too many Meta connection attempts. Please wait a moment and try again.',
  callback_failed: 'Unable to complete Meta Ads connection. Please try again.',
};

const SAFE_PROVIDER_OAUTH_ERROR_MESSAGES: Record<string, string> = {
  authorization_denied: 'Meta authorization was cancelled or declined.',
  invalid_state: 'Meta connection verification failed. Please start the connection again.',
  expired_or_replayed_state: 'Meta connection session expired or was already used. Please try again.',
  missing_authorization_code: 'Meta did not return a valid authorization code. Please try again.',
  redirect_uri_mismatch:
    'Meta rejected the verification code because the OAuth callback redirect_uri did not match your Meta App Dashboard Valid OAuth Redirect URIs.',
  authorization_code_expired_or_used:
    'This Meta authorization code expired or was already used. Please start a fresh connection.',
  required_permissions_not_granted:
    'Meta did not grant all required permissions. Please review the permission prompts and try again.',
  whatsapp_assets_missing:
    'WhatsApp onboarding finished without returning a WhatsApp Business Account and phone number.',
  whatsapp_phone_mismatch:
    'The selected phone number does not belong to the authorized WhatsApp Business Account.',
  whatsapp_phone_unverified:
    'Unable to verify the WhatsApp Business phone number returned by Meta.',
  workspace_access_changed: 'Workspace permissions changed before Meta authorization completed.',
  server_not_configured: 'Meta provider integration is not fully configured on the server.',
  secure_storage_failed: 'Unable to securely store provider credentials on the server.',
  token_exchange_failed: 'Meta authorization-code exchange failed. Please retry the connection.',
  callback_failed: 'Unable to complete Meta connection. Please try again.',
};

const DEFAULT_META_OAUTH_ERROR_MESSAGE =
  'Unable to complete Meta Ads connection. Please try again.';

export function parseMetaOAuthCallbackSearch(search: string): MetaOAuthNotice | null {
  if (!search) return null;
  const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  const status = params.get('meta_oauth');
  if (status === 'connected') {
    return {
      status: 'connected',
      provider: 'ads',
      message: 'Meta Ads connected. Load and select an ad account for this workspace.',
    };
  }
  if (status === 'error') {
    const rawReason = (params.get('reason') || '').trim();
    const mappedMessage = Object.prototype.hasOwnProperty.call(
      SAFE_META_OAUTH_ERROR_MESSAGES,
      rawReason
    )
      ? SAFE_META_OAUTH_ERROR_MESSAGES[rawReason]
      : DEFAULT_META_OAUTH_ERROR_MESSAGE;
    return {
      status: 'error',
      provider: 'ads',
      message: mappedMessage,
    };
  }
  return null;
}

export function stripMetaOAuthQueryParams(locationLike: {
  pathname: string;
  search: string;
  hash?: string;
}): string {
  const params = new URLSearchParams(
    locationLike.search.startsWith('?') ? locationLike.search.slice(1) : locationLike.search
  );
  params.delete('meta_oauth');
  params.delete('reason');
  const nextQuery = params.toString();
  return `${locationLike.pathname}${nextQuery ? `?${nextQuery}` : ''}${locationLike.hash || ''}`;
}

export function parseProviderOAuthCallbackSearch(search: string): MetaOAuthNotice | null {
  if (!search) return null;
  const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  const status = params.get('meta_provider_oauth');
  const rawProvider = params.get('provider');
  const provider: 'social' | 'whatsapp' = rawProvider === 'social' ? 'social' : 'whatsapp';
  if (status === 'connected') {
    return {
      status: 'connected',
      provider,
      message:
        provider === 'social'
          ? 'Meta social publishing account connected for this workspace.'
          : 'WhatsApp Business connected for this workspace.',
    };
  }
  if (status === 'error') {
    const rawReason = (params.get('reason') || '').trim();
    const mappedMessage = Object.prototype.hasOwnProperty.call(
      SAFE_PROVIDER_OAUTH_ERROR_MESSAGES,
      rawReason
    )
      ? SAFE_PROVIDER_OAUTH_ERROR_MESSAGES[rawReason]
      : 'Unable to complete Meta provider connection. Please try again.';
    return {
      status: 'error',
      provider,
      message: mappedMessage,
    };
  }
  return null;
}

export function stripProviderOAuthQueryParams(locationLike: {
  pathname: string;
  search: string;
  hash?: string;
}): string {
  const params = new URLSearchParams(
    locationLike.search.startsWith('?') ? locationLike.search.slice(1) : locationLike.search
  );
  params.delete('meta_provider_oauth');
  params.delete('provider');
  params.delete('reason');
  const nextQuery = params.toString();
  return `${locationLike.pathname}${nextQuery ? `?${nextQuery}` : ''}${locationLike.hash || ''}`;
}
