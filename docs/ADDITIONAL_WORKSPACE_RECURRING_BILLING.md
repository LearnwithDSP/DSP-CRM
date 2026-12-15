# Additional Workspace Recurring Billing

## Current implementation

- The initial workspace checkout requires explicit monthly-renewal consent and uses the Paystack card channel.
- A successful verification is eligible for recurring billing only when Paystack returns an authorization marked `reusable: true`.
- Reusable authorization codes are encrypted with AES-256-GCM before storage. Plaintext authorization codes are never written to the database.
- Monthly renewal attempts are idempotent per workspace billing period. The worker verifies each Paystack reference and extends access only through the database finalization function after amount and currency checks.
- A failed renewal after the paid period ends changes the add-on to `past_due` and archives the additional workspace. An uncertain network result remains pending for reconciliation; it is not blindly charged again.

## Required server secrets

Configure these only as server-side environment variables:

- `PAYSTACK_SECRET_KEY`: Paystack secret key.
- `PAYSTACK_AUTH_ENCRYPTION_KEY`: 32 random bytes encoded as 64 hexadecimal characters. Generate with `openssl rand -hex 32`. Back it up securely; losing it makes stored authorizations unusable.
- `PAYSTACK_RENEWAL_CRON_SECRET`: a long random secret sent as `X-Renewal-Cron-Secret` by the trusted scheduler.

Never expose these values through `VITE_*` variables or commit real values to Git.

## Renewal worker

The server exposes:

`POST /api/internal/billing/additional-workspace-renewals/run`

The caller must send the configured `X-Renewal-Cron-Secret` header. Schedule this endpoint at least daily using a trusted scheduler after the application has been deployed. The worker checks due subscriptions, creates a unique renewal attempt for the current billing period, requests a queued Paystack authorization charge, and verifies the reference. Pending references are reconciled on later runs.

## Important rollout controls

- Keep Platform Admin additional-workspace pricing disabled until the recurring billing migration is applied, server secrets are configured, and the scheduled worker is active.
- The recurring migration must be applied after `20261215160000_additional_workspace_subscriptions.sql`.
- Vercel is intentionally disconnected; no deployment or production migration is performed by this change.
- No automatic retry after a confirmed failed charge is currently implemented. The add-on is marked past due and access is suspended; a secure payment-method update/retry flow is a separate follow-up.
- Cancellation and payment-method replacement controls are also follow-up work before public launch.
