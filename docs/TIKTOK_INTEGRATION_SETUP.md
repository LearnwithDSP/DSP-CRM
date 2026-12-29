# TikTok integrations setup

DSP SMART keeps TikTok Social (organic posting) and TikTok Ads (advertiser management) as separate connections. Both are workspace-scoped. Provider access tokens are stored in Supabase Vault; they are not stored in the browser or in ordinary application columns.

## 1. TikTok Social / organic posting

In the TikTok for Developers portal:

1. Create or select a developer app.
2. Add Login Kit and the Content Posting API product.
3. Configure the Login Kit redirect URL to exactly match:
   `https://www.dsp-smart.com.ng/api/integrations/tiktok_social/oauth/callback`
   DSP SMART uses this verified custom production origin through `TIKTOK_REDIRECT_BASE_URL`; it does not change the existing Gmail or Meta OAuth origins.
4. Request the scopes `user.info.basic`, `video.publish`, and `video.upload`.
5. Add the production app origin to the app's allowed domains and complete the TikTok review flow.

Set these variables in the canonical Vercel project `dsp-crm` (Production; add Preview too only when testing):
- `TIKTOK_CLIENT_KEY`
- `TIKTOK_CLIENT_SECRET`
- `TIKTOK_REDIRECT_BASE_URL=https://www.dsp-smart.com.ng`

Do not set `TIKTOK_CONTENT_POSTING_AUDITED=true` until TikTok has approved the app's Content Posting API audit.

### Current posting behavior

- **Direct post** requires `video.publish`, a saved and approved video post, the creator's current privacy options, and explicit user consent at publish time.
- Before TikTok's audit is approved, DSP SMART allows only `SELF_ONLY` direct posting and atomically enforces TikTok's five-distinct-creators-per-24-hour app limit across workspaces.
- **Send as draft** requires `video.upload`. TikTok sends an inbox notification and the creator must finish editing and publish inside TikTok.
- Drafts are not reported as published. DSP SMART polls TikTok's publish status and records the provider response.
- TikTok may apply additional per-creator daily limits and draft-pending limits. The API response is surfaced when TikTok rejects an upload.
- Direct posting is video-only in this release; use MP4, QuickTime, or WebM. The creator's maximum video duration is returned by TikTok and should be respected.

TikTok's Direct Post API requires the user's latest creator settings to be displayed, and draft uploads must be completed by the creator inside TikTok. See the official [Content Posting API](https://developers.tiktok.com/docs/en/content-posting-api-get-started), [creator info reference](https://developers.tiktok.com/docs/en/content-posting-api-reference-query-creator-info), and [Content Sharing Guidelines](https://developers.tiktok.com/doc/content-sharing-guidelines/).

## 2. TikTok Ads / TikTok for Business

In the TikTok for Business developer portal:

1. Create or select a TikTok for Business developer app with Marketing API access.
2. Configure the advertiser redirect URL to exactly match:
   `https://app.dsp-smart.com.ng/api/integrations/tiktok_ads/oauth/callback`
3. Request the permissions needed for advertiser access, Smart+ campaign read/status management, and reporting.
4. Generate the app's **Advertiser authorization URL** after the redirect URL and permissions have been saved.

Set these variables in the canonical Vercel project `dsp-crm`:
- `TIKTOK_ADS_APP_ID`
- `TIKTOK_ADS_APP_SECRET`
- `TIKTOK_ADS_AUTH_URL` — the complete, pre-generated Advertiser authorization URL from TikTok for Business. Keep it server-side.
- `TIKTOK_ADS_REDIRECT_BASE_URL=https://app.dsp-smart.com.ng`

The advertiser opens the authorization URL and approves access. TikTok redirects to the registered callback with a one-time `auth_code`; DSP SMART exchanges it server-side for a long-term advertiser token and stores it in Vault.

### Current Ads capabilities

- Connect a TikTok for Business advertiser.
- Select an authorized advertiser account for the current workspace.
- List existing Upgraded Smart+ campaigns.
- Pause or resume supported campaigns.
- Retrieve daily campaign performance reports (up to 30 days per request).

Creating a new campaign, ad group, and ad is not included in this first integration slice. As of 29 December 2026, new campaign-creation work for Sales, App Promotion, and Lead Generation should target TikTok's Upgraded Smart+ API flow rather than starting a new legacy manual-flow implementation; TikTok's announced legacy endpoint restrictions take effect on 1 January 2027. TikTok's Upgraded Smart+ flow requires a coordinated campaign, ad-group, and ad-creative setup, including objective, budget, targeting, pixel/optimization details, creative identity/video, destination URL, and CTA. Advertiser eligibility for Upgraded Smart+ may also depend on TikTok account access. See the official [Upgraded Smart+ web campaign guide](https://business-api.tiktok.com/portal/docs/create-a-regular-upgraded-smart-web-campaign/v1.3), [campaign status API](https://business-api.tiktok.com/portal/docs/update-the-operation-statuses-of-upgraded-smart-campaigns/v1.3), and [reporting API](https://business-api.tiktok.com/portal/docs/run-a-synchronous-report/v2.0).

## 3. Production checklist

- Confirm migration `20261224200445_tiktok_content_posting_jobs.sql` is applied to the Supabase project actually connected to DSP SMART (project ref `uulppgpftsccuvwbtftq`).
- Add the TikTok callback base URL overrides above in Vercel Production, and register the exact callback URLs in their respective TikTok portals.
- Verify `dsp-smart.com.ng` in TikTok URL properties; the production app is served at `https://www.dsp-smart.com.ng`.
- Add the TikTok secrets only in Vercel Environment Variables. Never commit them or paste them into a chat.
- Connect TikTok Social and TikTok Ads separately in the workspace.
- Test draft delivery first with an authorized TikTok test creator.
- Do not enable public Direct Post until TikTok approves the Content Posting API audit.
- Test read-only advertiser reporting first; pause/resume only on a test advertiser campaign until advertiser permissions and the account's Smart+ eligibility are confirmed.
