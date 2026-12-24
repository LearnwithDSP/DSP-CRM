# Platform administrator MFA rollout

DSP SMART uses Supabase Auth TOTP factors for platform administrator step-up authentication. The Platform Admin overview includes an authenticator panel for enrollment, session verification, and backup-factor management.

## Enrollment procedure

1. Each active Platform Super Admin signs in normally and opens Platform Admin → Overview → Administrator sign-in protection.
2. Enroll an authenticator app on the primary device and verify the displayed one-time code.
3. Enroll a second authenticator on a separate device (for example, a dedicated backup phone or secured tablet) and verify it too.
4. Keep both devices available. The panel prevents removal when only two verified authenticators remain; to replace a device, first enroll and verify a third.
5. Confirm the panel reports at least two verified devices and that the current session reaches AAL2 after a successful code challenge.

Supabase Auth supports multiple TOTP factors (up to ten) but does not currently provide recovery codes. A second independently stored authenticator is therefore the recovery factor. See the [Supabase TOTP MFA guide](https://supabase.com/docs/guides/auth/auth-mfa/totp) and [JavaScript MFA API](https://supabase.com/docs/reference/javascript/auth-mfa).

## Enforce MFA

Do **not** enable enforcement until every active person with Platform Admin privileges has at least two verified TOTP factors.

After enrollment has been confirmed for all active administrators, set the server-only Production environment variable:

```dotenv
DSP_REQUIRE_PLATFORM_ADMIN_MFA=true
```

Redeploy the application after setting the variable. The server then requires AAL2 for every route protected by `requirePlatformAdmin`. If the Auth service is unavailable while enforcement is on, the server returns 503 rather than silently bypassing MFA.

## Recovery if a device is lost

- If one authenticator remains, sign in, verify with that factor, enroll and verify a replacement, confirm two verified factors are present, and only then remove the lost factor.
- If all enrolled factors are lost, a second active platform administrator must follow an identity-verified, audited recovery process using the Supabase Auth administrative console. Do not ask the user to send an authenticator secret, QR code, recovery key or OTP over chat.
- Record who authorized the recovery, the identity verification performed, affected account, reason, timestamp and factor revocation in the platform security audit log.
- Re-enroll two separate factors before restoring full privileged access.

## Rollback

If an administrator cannot complete enrollment and privileged operations are blocked, an authorized project owner may temporarily disable `DSP_REQUIRE_PLATFORM_ADMIN_MFA` through the Vercel Production environment settings and redeploy. Record the reason and re-enable enforcement once enrollment/recovery is complete. Never disable MFA as an unlogged routine workaround.
