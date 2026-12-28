# Platform administrator MFA and recovery

DSP SMART requires a verified Supabase Auth TOTP session (AAL2) for every Platform Admin API request. The separate Platform Admin portal also requires at least two verified authenticator devices before it displays platform data or controls.

## First-time administrator setup

1. Open the Platform Admin entry page and sign in with the authorised platform-admin account.
2. The control centre remains locked while security setup is incomplete.
3. Enrol an authenticator app on the primary device, then enter the current one-time code to verify it.
4. Enrol and verify a second authenticator on a separate device. Keep it somewhere separate from the primary device.
5. Once two devices are verified and the current session is AAL2, the control centre unlocks.
6. After a future sign-in or session refresh, verify a current code again when asked. Server APIs continue to enforce AAL2 even if the browser UI is bypassed.

Supabase Auth supports multiple TOTP factors (up to ten) but does not currently provide recovery codes. The second authenticator is the backup. See the [Supabase TOTP MFA guide](https://supabase.com/docs/guides/auth/auth-mfa/totp) and [JavaScript MFA API](https://supabase.com/docs/reference/javascript/auth-mfa).

## Replacing a device

- If one verified authenticator remains, sign in, verify with it, enrol and verify a replacement, confirm two verified devices are present, and only then remove the lost factor.
- The UI prevents removing a factor while only two verified devices remain. Add and verify a replacement before removing an existing factor.
- Never share a QR code, setup secret, recovery key or one-time code in chat or email.

## Recovery if all factors are lost

A second active platform administrator must follow an identity-verified and audited recovery process through the Supabase Auth administrative console. Record who authorised the recovery, the identity checks performed, affected account, reason, timestamp and factor revocation in the platform security audit log. Re-enrol and verify two separate factors before restoring full privileged access.

There is no application environment-variable bypass for this requirement. If all authenticators are lost, use the audited recovery procedure; do not disable the server-side check as a routine workaround.
