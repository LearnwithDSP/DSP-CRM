export interface MetaOAuthNotice {
  status: 'connected' | 'error';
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

const DEFAULT_META_OAUTH_ERROR_MESSAGE =
  'Unable to complete Meta Ads connection. Please try again.';

export function parseMetaOAuthCallbackSearch(search: string): MetaOAuthNotice | null {
  if (!search) return null;
  const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  const status = params.get('meta_oauth');
  if (status === 'connected') {
    return {
      status: 'connected',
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
