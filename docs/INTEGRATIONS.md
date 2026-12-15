# DSP SMART — External Integrations & Read-Only Migration Architecture

## 1. Per-Organization Integration Isolation
Every external provider connection (`integration_connections`) belongs to a single `organization_id`:
- **Social & Publishing**: Meta Business, Instagram, LinkedIn, TikTok, YouTube, X
- **Messaging & Email**: WhatsApp Business Cloud API, Resend / Amazon SES
- **Advertising**: Meta Ads, Google Ads, TikTok Ads, LinkedIn Ads
- **Analytics & Webhooks**: Google Analytics 4, Payment Webhooks (Paystack / Stripe)

### Security Guarantees
1. **Zero Browser-Exposed Provider Secrets**: OAuth tokens and API secrets are stored exclusively server-side (`process.env` or encrypted secret vault). The browser only receives connection status and non-secret display labels.
2. **Honest Provider Queueing**: Outbound inbox messages created before live provider webhooks/tokens are connected are saved with `deliveryStatus = 'pending_provider'` rather than fabricating delivery confirmations.
3. **Human Approval Gates**: New ad launches, budget changes, and bulk campaign broadcasts create a pending record in `tasks_and_approvals` requiring authorized reviewer sign-off.

## 2. AI Orchestration Layer
`server/aiOrchestrator.ts` and Paddy (`server/paddyArchitect.ts`, `server/paddyCreativeStudio.ts`) route requests exclusively through OpenAI using `OPENAI_API_KEY`:
1. Text orchestration & structured JSON planning via `https://api.openai.com/v1/chat/completions` (`OPENAI_PADDY_MODEL` → `OPENAI_MODEL` → `gpt-4o` for Paddy; `OPENAI_MODEL` / `gpt-4o-mini` for central orchestrator).
2. Creative visual generation & reference-image editing via `https://api.openai.com/v1/images/generations` (`gpt-image-2.6-flare`) and `https://api.openai.com/v1/images/edits` (`gpt-image-2.6-sunburst`).

Every prompt is enriched strictly with the **authorized active organization's** live metrics and constrained by `ai_autonomy_policies`. If `OPENAI_API_KEY` is not configured, the server returns an honest HTTP `503` instead of mocking AI outputs.

## 3. Data Import & Read-Only Supabase-to-Supabase Connector
DSP SMART does **not** reuse or mutate the earlier DSP Academy CRM Supabase project.
Instead, `/api/imports/supabase/inspect` and `/api/imports/supabase/execute` implement a strict read-only import pipeline:
- **SSRF Protection**: Rejects non-HTTPS URLs, private/loopback IPs (`localhost`, `127.0.0.1`, `10.*`, `192.168.*`, `172.16-31.*`, `169.254.169.254`), and requires `*.supabase.co` or `*.supabase.in`.
- **Non-Destructive Reads**: Executes `SELECT` queries only (`limit(5)` for preview, `limit(250)` per batch) using the transient read-only credential supplied in-memory.
- **Provenance & Deduplication**: Maps imported contacts with `source_system`, `source_table`, and `source_record_id` inside the target `organization_id` so re-runs skip duplicates cleanly.

## 4. Workspace Social, WhatsApp & Email Connections

The CRM uses separate provider identities and never reuses the Meta Ads connection for publishing or messaging:
- `meta_social`: Facebook Pages and linked Instagram Professional accounts.
- `whatsapp_business`: WhatsApp Cloud API business phone number.
- `resend`: workspace email delivery.

### Server environment
Configure these server-only variables in Vercel:
- `META_APP_ID`
- `META_APP_SECRET`
- `META_GRAPH_API_VERSION` (for example, the supported version currently used by the app)
- `META_SOCIAL_LOGIN_CONFIG_ID` (DSP SMART Social & Messaging configuration)
- `META_WHATSAPP_CONFIG_ID` (Tech Provider Meta-hosted Embedded Signup v4 configuration)

The app's confirmed non-secret configuration IDs are currently used as defaults for the DSP SMART Meta app. Explicit environment values override them. Never add `META_APP_SECRET`, provider access tokens, or Resend API keys to any `VITE_*` variable.

### Central Resend email service
DSP CRM owns one central Resend account and one verified sending subdomain. A platform administrator configures the API key and verified sending domain from the CRM email settings; the server validates the key against Resend's Domains API and the exact domain's verified status, then stores the key in Supabase Vault using the platform-level secret reference. The key is never returned to the browser and is not configured per organisation.

Each organisation configures its sender display name, local sender address and Reply-To address. The From address is generated server-side using the centrally verified sending domain; clients cannot supply an arbitrary From address. Organisations without their own domain can therefore send using the managed DSP CRM subdomain, while recipients see the organisation's sender name. The shared sending domain remains visible in the address and technical headers.

Daily and monthly quotas are enforced at both platform and organisation levels, using atomic quota reservations. Initial defaults are 100 platform sends/day, 3,000/month, 20 sends/organisation/day and 500/month; platform administrators can configure these values. Configure the server-only `PUBLIC_APP_URL` and a random `EMAIL_UNSUBSCRIBE_SECRET` of at least 32 characters in Vercel before enabling marketing sends. The unsubscribe signing secret must never be exposed to the browser. Email sender profiles, campaigns, recipients, suppression records and events are tenant-scoped. The central email service must be upgraded before broad production use if the Resend plan's limits change.

Marketing sends require recorded opt-in when a CRM contact is supplied and are blocked for addresses in the organisation suppression list. Transactional and marketing workflows must remain separately permissioned as campaign functionality expands. Resend webhook signature verification and event ingestion are required before delivery/bounce/complaint reporting is represented as live.

### WhatsApp onboarding
The WhatsApp Embedded Signup v4 flow uses the Tech Provider Meta-hosted configuration and Session Info Version 3. The browser returns the authorization code and signup session details to the authenticated server endpoint. The server exchanges the code, verifies the returned phone number, stores the credential in Vault, records the organization-to-phone-number mapping, and subscribes the WABA to the app webhook. The existing signed webhook receiver remains responsible for inbound event persistence.

Before external customer onboarding, Meta App Review / Advanced Access must be granted for the permissions required by the app. The Meta webhook must be configured to use `/api/webhooks/whatsapp` and the server's `WHATSAPP_WEBHOOK_VERIFY_TOKEN`.

### Operational notes
- The connection panel is tenant-scoped and requires `integrations.write`.
- Outbound WhatsApp is blocked unless the contact's consent is recorded as opted in.
- Free-form WhatsApp text messages are subject to Meta's customer-service window; approved templates are required outside that window. The current text-send endpoint must only be used within the permitted window.
- Provider credentials are never returned to the browser.
