# DSP SMART — Custom signup verification email

## Supabase email template
In Supabase Dashboard → Authentication → Email Templates → Confirm signup:
- Subject: **One step away from your DSP SMART workspace — verify your email**
- Sender name: **DSP SMART** (configure in Auth SMTP / sender settings).
- Paste the contents of `confirm-signup.html` as the confirmation email body.

The template uses Supabase's `{{ .ConfirmationURL }}` for both the CTA and visible copy/paste fallback. Do not hard-code a URL or construct a token URL yourself.

## URL configuration
In Supabase Dashboard → Authentication → URL Configuration:
- Site URL: `https://dsp-crm-theta.vercel.app`
- Allowed Redirect URL: `https://dsp-crm-theta.vercel.app/auth/callback`
- Also allow the exact local callback URL used for development, e.g. `http://localhost:5173/auth/callback`.

## Flow and production notes
1. Signup and resend request redirect to `/auth/callback`.
2. Supabase validates the one-time link and returns the browser to that callback.
3. The configured Supabase client detects the session; the existing auth listener hydrates the user and workspace.
4. Authenticated users are sent to the dashboard root.
5. If an email client blocks the CTA, the user can copy the visible full URL and paste it into the browser.

Configure custom SMTP with a verified sending domain before launch. Publish SPF, DKIM and DMARC records, and test Gmail, Outlook and Apple Mail. The repository template does not itself change Supabase dashboard settings; sender identity, template activation, Site URL and redirect allow-list must be configured there.
