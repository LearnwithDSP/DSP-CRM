# DSP CRM security hardening — implementation notes

This document records the first additive application-layer security controls. It is not a certification or a claim that every OWASP control is already implemented.

## Implemented in this change

- Baseline response headers: MIME sniffing prevention, clickjacking protection, restrictive referrer policy, and a permissions policy.
- Cache-Control: no-store on API responses.
- HSTS on production responses. Enable only when the production domain is served exclusively over HTTPS.
- A dependency-free, per-process rate limiter with 429 and Retry-After responses.
- Rate limiting is currently attached to legacy /api/auth/login and /api/auth/claim-admin endpoints. Both endpoints already return 410 because Supabase Auth is the supported login path; this is defense-in-depth, not protection for Supabase hosted auth endpoints.

## Shared production request limits

The following expensive authenticated actions consume atomic Supabase-backed buckets through `consume_rate_limit_bucket`. Keys are user/workspace scoped and stored only as SHA-256 fingerprints in the database:

- AI orchestration: 20 requests per user/workspace per minute.
- Paystack checkout initialization: 5 per user/workspace per minute.
- Paystack transaction verification: 12 per user/workspace per minute.
- Additional-workspace checkout initialization: 5 per billing owner/workspace per 10 minutes.
- Additional-workspace payment verification: 12 per billing owner/workspace per minute.
- CSV imports: 5 per user/workspace per 5 minutes.
- Platform-admin Supabase source inspection: 10 per admin per minute.
- Platform-admin Supabase source import execution: 3 per admin per 10 minutes.
- Public demo requests: edge limit of 8 per source IP per 10 minutes in Vercel Firewall.

The shared limiter fails closed with HTTP 503 if its service-role database client or atomic RPC is unavailable. Exceeded limits return HTTP 429 with a `Retry-After` header. Subscription usage meters and plan entitlements are separate and are not changed by these request limits.

Vercel Bot Protection is enabled in log-only mode. It observes suspicious automation without challenging or blocking customers until traffic has been reviewed. The active Hobby Firewall rate-limit rule allowance is already occupied by the public demo form rule; do not remove it to make room for another path-specific rule.

## Important limitations and next controls

1. Supabase Auth abuse protection: configure an Auth CAPTCHA provider (hCaptcha or Turnstile) for sign-up, sign-in, and password recovery, then add the CAPTCHA widget/token to the UI. Supabase Auth rate limits remain an additional independent layer.
2. Distributed rate limiting: application-level controls for AI, payments, and bulk imports use the shared atomic Supabase RPC, not a per-instance counter. Keep new high-cost routes on this shared mechanism.

2. Authentication source: Supabase Auth remains authoritative when configured. Do not add a local-password fallback to production.
3. MFA/passkeys: enforce MFA for platform administrators and privileged workspace roles through Supabase Auth assurance-level checks and a staged WebAuthn/passkey rollout. Do not trust a frontend-only MFA indicator.
4. Authorization: keep role and permission checks server-side on every privileged API route. Never accept role names, platform-admin flags or permission arrays from request bodies or user-editable metadata.
5. Database: retain RLS and tenant-scoped policies. Review every security-definer function, role-changing RPC, and update policy with USING plus WITH CHECK.
6. Sessions: keep JWT validation delegated to Supabase Auth getUser; never decode a JWT and trust its claims without signature verification. Revoke sessions after suspected compromise and privileged-role changes.
7. OAuth: use exact redirect URIs, one-time state, PKCE where supported, issuer/audience validation and server-side token storage.
8. Infrastructure: audit DNS, subdomains, deployment permissions, secrets, redirect destinations and CDN cache-key behavior.

## Operational rollout

- Run tests, type checking and production build.
- Review headers against the app's actual hosting/CDN behavior.
- Configure a shared rate-limit backend before production reliance.
- Configure Supabase Auth password policy, rate limits, CAPTCHA and MFA policy.
- Validate admin and workspace-role changes with negative authorization tests.
- Keep this branch isolated until reviewed and merged. No deployment or production database migration is part of this change.

## Platform administrator portal isolation and MFA enforcement

- The canonical unauthenticated entry is `/platform-admin`. The previously shared misspelling `/plaform-admin` is recognised as an alias and redirects to the canonical path.
- An authenticated platform administrator is moved to `/admin-dashboard`, which renders a dedicated full-screen control-centre shell with its own navigation and identity controls. It does not render the customer Sidebar, Topbar, workspace shortcuts or workspace dashboard.
- The UI gate checks the active Supabase Auth assurance level and requires at least two verified TOTP factors (primary and separate backup) before mounting the platform data module.
- Every API route protected by `requirePlatformAdmin` independently checks the bearer token's Supabase Auth assurance level and requires AAL2. Frontend state or a client-supplied role cannot satisfy this check.
- The authenticated MFA status endpoint exposes only assurance status and reports platform-admin enforcement as required. It never returns authenticator secrets or factor setup material.
- Platform API authorization continues to require a platform-admin identity and an active internal DSP workspace. Customer workspace roles cannot grant platform-level access.
- The admin entry alias test, server-side AAL1-denial/AAL2-allow tests, ordinary-user denial tests, TypeScript check and production build are part of the PR validation.

