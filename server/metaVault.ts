import type { SupabaseClient } from '@supabase/supabase-js';

export interface MetaCredentialMetadata {
  accountLabel?: string | null;
  grantedScopes?: string[];
  tokenExpiresAt?: string | null;
}

/**
 * Server-only Vault access. Call only with the service-role Supabase client
 * after the HTTP handler has authenticated the user and authorised the org.
 * Never return the token from an API route or include it in logs.
 */
export async function storeMetaAccessToken(
  db: SupabaseClient,
  connectionId: string,
  accessToken: string,
  metadata: MetaCredentialMetadata = {}
): Promise<void> {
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
  const { error } = await db.rpc('delete_meta_access_token', {
    p_connection_id: connectionId,
  });
  if (error) throw new Error('Unable to securely remove Meta credentials.');
}
