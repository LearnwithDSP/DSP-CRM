# Gmail and TikTok integrations — implementation plan

Status: preparation only. No provider credentials or app registrations have been supplied.

## Scope

This work is for DSP CRM only. It must not modify or reuse the Davejoe project, DSP SMART, or existing Meta/WhatsApp OAuth implementation.

### Gmail
- Connect a Google account per authorized CRM workspace/user.
- Support inbox listing, message/thread viewing, reply and send through Gmail.
- Make Gmail available to Unified Inbox and authorized CRM follow-up workflows.
- Keep Resend as the separate provider for bulk/marketing email campaigns.
- Do not use Gmail for bulk campaigns.
- Start with least-privilege Gmail scopes: `gmail.readonly` and `gmail.send`. Add `gmail.modify` only if a specific approved feature requires mailbox state changes.
- Support disconnect/revocation, token refresh, and clear authorization-expired states.
- Do not claim realtime inbox sync unless Google Pub/Sub watch infrastructure is configured and verified. Initial sync can be on-demand/polling.

### TikTok
Treat these as two independent integrations:
1. TikTok social publishing (TikTok Login Kit and Content Posting API).
2. TikTok Ads (TikTok for Business / Marketing API).

Social publishing should support authorized account discovery, publishing where TikTok has approved the app and scopes, and status synchronization. Ads should support advertiser-account authorization, campaign/ad-group/ad management subject to granted API access, and reporting. High-impact campaign changes should require CRM approval controls.

Existing TikTok content-format/platform labels and the `tiktok_ads` campaign data-model value are not proof that either provider API is connected.

## Security requirements

- OAuth tokens and client secrets remain server-side. Never put them in frontend code, source control, logs, or chat.
- Use separate OAuth clients/credentials and callback registrations for Google Gmail, TikTok social, and TikTok Ads.
- Bind OAuth state to the authenticated user, organization, provider, expiry, and one-time nonce; reject replay, mismatched organization, provider, or redirect.
- Use exact redirect URI matching and validate provider callback responses.
- Store refresh/access tokens encrypted in the server-side secret store (Supabase Vault where supported); do not store plaintext tokens in browser storage.
- Enforce organization membership and integration permissions on every API request.
- Only mark a connection connected after successful token exchange and provider identity/account verification.
- Handle revoked/expired credentials as disconnected or reauthorization-required; never silently downgrade to a fake connected state.
- Audit connect, disconnect, send, publish, and ad-management actions.
- Do not automatically send customer messages or launch/change paid campaigns without the configured approval policy and explicit authorization.

## Provider app setup required

### Google Cloud
1. Create/select a Google Cloud project owned by the organization.
2. Enable the Gmail API.
3. Configure the OAuth consent screen and authorized test users as applicable.
4. Create an OAuth 2.0 Web application client.
5. Register the exact callback URL supplied by the deployed CRM implementation. Do not guess or use a wildcard redirect.
6. Keep the client secret in the deployment secret manager, not GitHub.

Requested scopes should be limited to Gmail read and send initially. Google may require verification for production use of restricted Gmail scopes; complete the applicable Google verification/security assessment before public rollout.

### TikTok social
1. Create a TikTok for Developers app.
2. Add Login Kit and Content Posting API products.
3. Request only the scopes required by the selected posting flow (for example basic profile access and the applicable video upload/publish scopes).
4. Configure the exact callback URL supplied by the CRM implementation.
5. Complete TikTok review/audit requirements. Unreviewed clients may have posting restrictions.

### TikTok Ads
1. Create a TikTok for Business developer app.
2. Request Marketing API access and required permissions.
3. Configure the exact callback URL supplied by the CRM implementation.
4. Authorize the intended advertiser account(s).
5. Keep Ads credentials separate from TikTok social credentials.

## Configuration inventory (names are placeholders until implementation confirms them)

- Google OAuth client ID and client secret.
- Google OAuth callback URL.
- TikTok social app client key/secret and callback URL.
- TikTok Ads app client key/secret and callback URL.
- Public CRM application base URL.
- Supabase service-role access and Vault functions required for secure token storage.

Do not add real values to this document or commit secrets.

## Release and acceptance gates

- Work on the feature branch only; do not change main.
- Add automated tests for state validation, tenant isolation, callback replay rejection, token expiry/refresh handling, and provider status transitions.
- Add integration tests with mocked provider responses; do not claim live provider connectivity without credentials and a real authorized test account.
- Verify inbox read/send and thread behavior with an authorized Gmail test account.
- Verify TikTok social publishing with an approved test app/account and verify TikTok Ads access with an authorized advertiser account.
- User reviews and merges the GitHub PR. Do not use Vercel or deploy any preview/production build before the user merges.
