import type { SupabaseClient } from '@supabase/supabase-js';

export interface MetaCredentialMetadata {
  accountLabel?: string | null;
  grantedScopes?: string[];
  tokenExpiresAt?: string | null;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function assertValidConnectionId(connectionId: string): void {
  if (!UUID_REGEX.test(connectionId)) {
    throw new Error('Invalid Meta integration connection reference.');
  }
}

/**
 * Server-only Vault access. Call only with the service-role Supabase client
 * after the HTTP handler has authenticated the user and authorised the org.
 * Never return the token or Vault secret ID from an API route or include it in logs.
 */
export async function storeMetaAccessToken(
  db: SupabaseClient,
  connectionId: string,
  accessToken: string,
  metadata: MetaCredentialMetadata = {}
): Promise<void> {
  assertValidConnectionId(connectionId);
  if (typeof accessToken !== 'string' || !accessToken.trim()) {
    throw new Error('Invalid Meta access token.');
  }
  const { error } = await db.rpc('store_meta_access_token', {
    p_connection_id: connectionId,
    p_access_token: accessToken,
    p_account_label: metadata.accountLabel ?? null,
    p_granted_scopes: metadata.grantedScopes ?? [],
    p_token_expires_at: metadata.tokenExpiresAt ?? null,
  });
  if (error) throw new Error('Unable to securely store Meta credentials.');
}

export async function getMetaAccessToken(
  db: SupabaseClient,
  connectionId: string
): Promise<string> {
  assertValidConnectionId(connectionId);
  const { data, error } = await db.rpc('get_meta_access_token', {
    p_connection_id: connectionId,
  });
  if (error || typeof data !== 'string' || !data) {
    throw new Error('Meta credentials are unavailable. Reconnect the Meta account.');
  }
  return data;
}

export async function deleteMetaAccessToken(
  db: SupabaseClient,
  connectionId: string
): Promise<void> {
  assertValidConnectionId(connectionId);
  const { error } = await db.rpc('delete_meta_access_token', {
    p_connection_id: connectionId,
  });
  if (error) throw new Error('Unable to securely remove Meta credentials.');
}
