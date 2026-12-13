# Meta Social Connection Security Plan

Status: implementation design; not production-ready.

## App configuration

- Meta app: DSP SMART
- Facebook Login for Business configuration: `990792557158192`
- Intended channels: Facebook Pages, Instagram professional accounts, WhatsApp Business, Threads.
- Existing Meta Ads OAuth remains separate and must not be modified by this work.

## Critical authorization decision

The current Meta Login for Business configuration was created with **System-user access token** selected and a non-expiring token option. Do not treat this as an ordinary Facebook user OAuth flow.

Meta's System Users documentation states that system users do not log in through Facebook OAuth; system-user tokens are generated through Business Management APIs. For a partner SaaS acting for customer-owned Business Managers, Meta documents the Business On Behalf Of (OBO) flow. That flow has partner/client Business Manager prerequisites, a client-admin user token, a partner Business Manager admin system-user token, app/permission requirements, and client asset assignment.

Therefore:
- Do not point the existing `/api/meta/oauth/start` route at configuration `990792557158192`.
- Do not reuse `META_LOGIN_CONFIG_ID` for social onboarding.
- Do not assume a non-expiring token is safer. Prefer expiring tokens where Meta permits; never-expiring tokens increase the impact of credential leakage.
- Before implementing the OBO flow, verify DSP Academy's partner Business Manager, Tech Provider eligibility/approval, app ownership, client Business Manager prerequisites, and Meta's current access requirements.
- If OBO is not available/approved for the app, create a separate customer-authorized user-token Business Login configuration and use that supported flow for customer onboarding. Do not silently change the existing configuration.

## Separation of concerns

- Keep `provider_key=meta_ads` and existing advertising OAuth routes unchanged.
- Use distinct social providers/records for `facebook` and `instagram`; do not store social tokens in the existing Meta Ads connection row.
- WhatsApp Embedded Signup and Threads OAuth are separate authorization integrations. The Facebook Login for Business configuration ID does not authorize them automatically.

## Proposed server-side flow

1. Authenticated DSP SMART user selects an active workspace. Resolve the organization from trusted server context and require `integrations.write`; never accept organization ID from the request body.
2. Create a cryptographically random, single-use state with a short expiry. Store only its SHA-256 hash alongside user ID, organization ID, intended provider, and expiry. Consume atomically on callback.
3. Use a dedicated social configuration environment variable (for example `META_SOCIAL_LOGIN_CONFIG_ID`) only after the supported token model is confirmed. Keep callback URI exact-match, HTTPS-only, and same-origin.
4. Exchange authorization code server-side. Never expose app secret or access tokens to the browser, logs, analytics, error messages, or client-visible JSON.
5. Verify token/app identity and granted scopes with Meta; verify returned business/page/Instagram assets are actually accessible to the authorizing customer.
6. Persist account metadata in an organization-scoped table. Store credentials only in Supabase Vault through service-role-only RPCs. Never return Vault IDs or token material to the client.
7. Provide disconnect/revoke, token health checks, least-privilege scopes, audit events, rate limits, and reauthorization handling.
8. Publish only after verifying the specific provider's supported media format, account type, permissions, and access level. Use idempotent jobs and a server-side worker; never claim scheduled publishing works without a running worker.

## Current codebase findings

- `server/metaOAuth.ts` is an advertising integration. It requires `ads_read` and `ads_management`, writes `provider_key=meta_ads`, and expects the existing callback path `/api/meta/oauth/callback`.
- `server/metaVault.ts` provides server-only Vault access for the advertising connection.
- `feat/ai-social-content-calendar` contains an unmerged social-account/job schema foundation and Vault RPC migration. That migration has not been applied to production.
- The social migration and worker must be reviewed/tested before any database deployment.
- No production deploy, merge, or database migration is authorized by this plan.

## Meta references reviewed

- Business On Behalf Of: https://developers.facebook.com/docs/business-management-apis/business-manager/guides/on-behalf-of/
- System Users: https://developers.facebook.com/docs/business-management-apis/system-users/
- Install Apps and Generate Tokens: https://developers.facebook.com/docs/business-management-apis/system-users/install-apps-and-generate-tokens

## Release gates

Do not call this integration live until all are true:
- Meta confirms the app/business eligibility and required access level.
- Correct supported authorization model is implemented and tested with a separate test business.
- Facebook Page and Instagram professional account discovery is verified.
- Tokens are stored in Vault and cannot be read by browser/client roles.
- Disconnect/revoke and audit paths are tested.
- Publishing and webhook flows pass tests with Meta test assets.
- Migration and worker are reviewed, approved, and deployed separately.
