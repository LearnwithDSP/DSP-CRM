# DSP CRM security hardening — implementation notes

This document records the first additive application-layer security controls. It is not a certification or a claim that every OWASP control is already implemented.

## Implemented in this change

- Baseline response headers: MIME sniffing prevention, clickjacking protection, restrictive referrer policy, and a permissions policy.
- Cache-Control: no-store on API responses.
- HSTS on production responses. Enable only when the production domain is served exclusively over HTTPS.
- A dependency-free, per-process rate limiter with 429 and Retry-After responses.
- Rate limiting is currently attached to legacy /api/auth/login and /api/auth/claim-admin endpoints. Both endpoints already return 410 because Supabase Auth is the supported login path; this is defense-in-depth, not protection for Supabase hosted auth endpoints.

## Important limitations and next controls

1. Distributed rate limiting: the included in-memory limiter is per Node process and resets on restart. It is not sufficient as the only production control across multiple Vercel/serverless instances. Add a shared atomic Redis/Upstash limiter or configure Supabase Auth rate limits and CAPTCHA before relying on global brute-force protection.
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

## Staged platform-administrator MFA enforcement

- Added an authenticated `/api/auth/mfa/assurance` endpoint that asks Supabase Auth to evaluate the presented JWT and returns the current/next assurance level. It does not expose factor secrets.
- Added an AAL2 check to the server-side platform administrator middleware. It is activated only when `DSP_REQUIRE_PLATFORM_ADMIN_MFA=true` is set in the server environment.
- The flag is intentionally not enabled by this branch. The current login UI does not yet provide a complete TOTP enrollment/challenge/verification experience. Enabling the flag before administrator enrollment is completed could lock administrators out of platform controls.
- Before enabling: implement and test administrator TOTP enrollment, challenge and verify UI; ensure recovery procedures; enroll and verify all platform administrators; then set the flag and confirm privileged API requests with aal1 are denied and aal2 are allowed.
- The server checks AAL2 through Supabase Auth's MFA assurance API using the bearer JWT. It does not trust frontend state or user-editable metadata.
