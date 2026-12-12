# Meta Marketing API security foundation

This branch adds a server-side credential storage foundation. It does not yet implement OAuth or contact Meta.

## Security controls
- Tokens are stored in Supabase Vault, not in ordinary application columns.
- The public integration row stores only a Vault secret UUID.
- Narrow SECURITY DEFINER database functions enforce auth.role() = 'service_role'.
- Function execution is revoked from PUBLIC, anon, and authenticated, and granted only to service_role.
- The token retrieval function is bound to an existing meta_ads advertising connection.
- The existing workspace mapper maps only safe integration metadata to the browser; never add decrypted tokens or Vault values to client payloads.
- Authenticate the user and verify organisation membership plus integrations.write before server-side service-role operations.
- Never log OAuth codes, access tokens, App Secret, appsecret_proof, or decrypted Vault values.

## Migration
Review and apply supabase/migrations/20261211000002_meta_vault_credentials.sql to the intended Supabase project. It does not create OAuth connections or enable Meta sync.

## Server-only Vercel environment variables
- META_APP_ID
- META_APP_SECRET
- META_REDIRECT_URI
- META_LOGIN_CONFIG_ID
- META_GRAPH_API_VERSION
- APP_URL (canonical public app origin, e.g. `https://dsp-crm-theta.vercel.app`)

Do not use VITE_ prefixes. Enter secrets only in Vercel's encrypted environment-variable settings, never source control, browser code, SQL literals, or chat.

## Remaining work before activation
The current branch implements OAuth state/replay protection, callback handling, code exchange, long-lived token exchange, permission verification, Vault storage, audit events, and ad-account discovery/selection. Graph API campaign insights sync, token revocation/refresh lifecycle, rate limits, automated tests, and app-review requirements remain to be implemented and reviewed before production use.
