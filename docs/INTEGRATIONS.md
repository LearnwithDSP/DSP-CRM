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
`server/aiOrchestrator.ts` routes requests through:
1. `GEMINI_API_KEY` via `@google/genai` (`gemini-4-hydrogen`, `User-Agent: 'aistudio-build'`), or
2. `OPENAI_API_KEY` if configured.

Every prompt is enriched strictly with the **authorized active organization's** live metrics and constrained by `ai_autonomy_policies`. If no provider key is configured, the server returns an honest HTTP `503` instead of mocking AI outputs.

## 3. Data Import & Read-Only Supabase-to-Supabase Connector
DSP SMART does **not** reuse or mutate the earlier DSP Academy CRM Supabase project.
Instead, `/api/imports/supabase/inspect` and `/api/imports/supabase/execute` implement a strict read-only import pipeline:
- **SSRF Protection**: Rejects non-HTTPS URLs, private/loopback IPs (`localhost`, `127.0.0.1`, `10.*`, `192.168.*`, `172.16-31.*`, `169.254.169.254`), and requires `*.supabase.co` or `*.supabase.in`.
- **Non-Destructive Reads**: Executes `SELECT` queries only (`limit(5)` for preview, `limit(250)` per batch) using the transient read-only credential supplied in-memory.
- **Provenance & Deduplication**: Maps imported contacts with `source_system`, `source_table`, and `source_record_id` inside the target `organization_id` so re-runs skip duplicates cleanly.
