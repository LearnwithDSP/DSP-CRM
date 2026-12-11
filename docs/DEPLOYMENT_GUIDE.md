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
Set the following in your server environment (never commit `.env` or secret keys):
- `SUPABASE_URL`: New DSP SMART Supabase project URL
- `SUPABASE_PUBLISHABLE_KEY`: New DSP SMART anon/publishable key
- `SUPABASE_SECRET_KEY`: New DSP SMART service-role secret (server-only)
- `VITE_SUPABASE_URL` & `VITE_SUPABASE_PUBLISHABLE_KEY`: Browser public Supabase config
- `GEMINI_API_KEY`: Server-side Google Gemini API key for DSP AI Brain
- `OPENAI_API_KEY`: Optional OpenAI fallback key (server-side)
- `SESSION_SIGNING_SECRET`: Random 32+ byte secret for HMAC session tokens
- `APP_URL` / `APP_BASE_URL`: Hosted HTTPS origin

## 3. Build, Verify & Run
```bash
npm install
npm run lint     # tsc --noEmit
npm run build    # vite build -> dist/
npm run start    # tsx/node server.ts serving API + dist/ on PORT (default 3000)
```

## 4. First-Run Initialization
1. Open the deployed URL.
2. When no platform administrator password has been claimed yet, the first-run **Claim Platform Owner Access** form creates/secures the initial super-admin credentials (`POST /api/auth/claim-admin`) and permanently locks itself.
3. Optional: Use **Data Import Centre → Read-Only Supabase Source Connector** to safely copy legacy contacts into an isolated DSP SMART workspace without altering the old database.
