# DSP SMART — Deployment & Environment Setup Guide

## 1. Create a Separate Supabase Project for DSP SMART
DSP SMART requires its own dedicated Supabase project (separate from the earlier DSP Academy CRM database).
1. Create a new Supabase project in the Supabase Dashboard.
2. Open the SQL Editor and apply the DSP SMART migrations in order:
   - `supabase/migrations/20261210000000_dsp_smart_core_multi_tenant.sql`
   - `supabase/migrations/20261210000001_dsp_smart_rls_security.sql`
3. Verify RLS is enabled on every tenant-scoped table (`audit_logs`, `contacts`, `opportunities`, `finance_transactions`, etc.).
4. Leave `supabase/migrations/20261028000000_dsp_crm_init.sql` untouched in version control.

## 2. Required Environment Variables
Set the following in `.env.local` for local development (never commit `.env` or `.env.local`) and in Vercel Project Settings for Development, Preview, and Production:

### Frontend (Browser-Safe `VITE_*` variables)
- `VITE_SUPABASE_URL`: DSP SMART Supabase Project URL
- `VITE_SUPABASE_ANON_KEY`: DSP SMART Supabase anon/publishable key (also supports `VITE_SUPABASE_PUBLISHABLE_KEY` alias)

### Backend / Serverless (Server-Only — never prefix with `VITE_`)
- `SUPABASE_URL`: DSP SMART Supabase Project URL
- `SUPABASE_SERVICE_ROLE_KEY`: DSP SMART Supabase service-role secret key (also supports `SUPABASE_SECRET_KEY` alias)
- `SUPABASE_ANON_KEY`: Optional server-side Supabase anon key (also supports `SUPABASE_PUBLISHABLE_KEY` alias)
- `OPENAI_API_KEY`: OpenAI API key for server-side DSP AI Brain & Paddy Creative Studio
- `OPENAI_MODEL`: Default OpenAI chat model (`gpt-4o-mini`)
- `OPENAI_PADDY_MODEL`: Optional override for Paddy Architect (`gpt-4o`)
- `OPENAI_IMAGE_MODEL` / `OPENAI_IMAGE_PRO_MODEL`: OpenAI GPT Image models (`gpt-image-2.6-flare` / `gpt-image-2.6-sunburst`)
- `APP_URL`: Deployed public origin (used for CORS and callback URLs)
- `FRONTEND_URL`: Frontend origin allowed by backend CORS (typically matches `APP_URL`)
- `SESSION_SIGNING_SECRET`: Random 32+ byte secret for HMAC session tokens across Vercel serverless invocations

## 3. Supabase Authentication Settings (Manual Dashboard Setup)
In **Supabase Dashboard → Authentication → URL Configuration**:
1. Set **Site URL** to your production domain (e.g., `https://your-app.vercel.app`) or `http://localhost:3000` during local testing.
2. Add the following to **Redirect URLs**:
   - `http://localhost:3000/**`
   - `https://*.vercel.app/**` (for Vercel Preview deployments, or your exact preview URLs)
   - `https://your-production-domain/**`

## 4. Vercel Deployment & Serverless API Routing
- `api/index.ts` exports the Express API app (`createApiApp()`) as a Vercel Node.js serverless function.
- `vercel.json` routes `/api/(.*)` to `/api` and `/((?!api/).*)` to `/index.html` so SPA routes and API endpoints operate cleanly together.

## 5. Build, Verify & Run
```bash
npm install
npm run lint     # tsc --noEmit
npm run build    # vite build -> dist/
npm run start    # tsx/node server.ts serving API + dist/ on PORT (default 3000)
```

## 6. First-Run Initialization
1. Open the deployed URL.
2. When no platform administrator password has been claimed yet, the first-run **Claim Platform Owner Access** form creates/secures the initial super-admin credentials (`POST /api/auth/claim-admin`) and permanently locks itself.
3. Optional: Use **Data Import Centre → Read-Only Supabase Source Connector** to safely copy legacy contacts into an isolated DSP SMART workspace without altering the old database.
