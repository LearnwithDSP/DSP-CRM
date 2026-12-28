# DSP SMART social sign-in setup

The client application is initially enabling Google sign-in using the existing Supabase Auth project. The provider catalog also includes Facebook, LinkedIn (OpenID Connect), and Microsoft (Azure), which remain hidden until their own OAuth credentials have been configured and tested. Email/password authentication remains available.

## 1. Supabase application redirect

In the **Patrick Paid** Supabase project (`uulppgpftsccuvwbtftq`), open **Authentication → URL Configuration** and add:

```text
https://app.dsp-smart.com.ng/auth/callback
```

For local development, add the exact local callback, normally `http://localhost:5173/auth/callback`. Keep the existing Site URL and email/password recovery redirects unchanged.

## 2. OAuth provider callback

For each identity provider, use this as its authorised redirect URI:

```text
https://uulppgpftsccuvwbtftq.supabase.co/auth/v1/callback
```

This provider-to-Supabase URL is different from the application redirect in Step 1.

## 3. Enable provider credentials in Supabase

Open **Authentication → Providers** and enable each provider only after its dedicated OAuth application and credentials are ready.

### Google

Create a dedicated **Web application** OAuth client in Google Cloud Console. Add the Supabase callback URL above to its authorised redirect URIs. Enable Google in Supabase and enter the dedicated client ID and secret.

Do not reuse the existing Vercel `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`: those belong to DSP SMART's Gmail mailbox integration. Keep the two OAuth clients separate.

### Facebook

Use the DSP SMART Meta app only if Facebook Login is configured with the required public-profile and email permissions. Add the Supabase callback URL to **Valid OAuth Redirect URIs**, then enter the Meta App ID and App Secret in Supabase. Public users require the Facebook app to be in Live mode; Development mode is limited to assigned app roles.

### LinkedIn

Create or select a LinkedIn developer app and request **Sign In with LinkedIn using OpenID Connect**. Add the Supabase callback URL to its authorised redirect URLs, then enable **LinkedIn (OIDC)** in Supabase and enter its client ID and secret. The Supabase provider identifier is `linkedin_oidc`.

### Microsoft

Register a Web application in Microsoft Entra ID and configure the Supabase callback URL as its redirect URI. Enable **Azure** in Supabase and enter the Entra client ID and secret. DSP SMART requests the `email` scope.

## 4. Acceptance checks

Test each enabled provider from the sign-in and registration screens:

1. Existing users return to their existing workspace.
2. First-time users provide a workspace name, select an industry, and accept the Terms and Privacy Policy.
3. The existing `/api/auth/me` onboarding bootstrap creates the workspace once and the user enters the dashboard.
4. Email/password sign-in, signup verification, and password recovery continue to work.

Supabase can automatically link OAuth identities that share the same verified email address. Do not create a second user table or a separate password store.

Keep provider client secrets in Supabase's provider settings. Never place them in Vite variables, source code, GitHub or the browser.
