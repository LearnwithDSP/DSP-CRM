# DSP SMART — Database Schema & Multi-Tenant Isolation

## Separation Guarantee
- DSP SMART uses a dedicated, separate Supabase PostgreSQL project configured via `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `VITE_SUPABASE_URL`, and `VITE_SUPABASE_ANON_KEY`.
- The existing DSP Academy Supabase project (`20261028000000_dsp_crm_init.sql`) is untouched and treated strictly as a read-only external import source inside the Data Import & Migration Centre.

## Migration Order
1. `supabase/migrations/20261210000000_dsp_smart_core_multi_tenant.sql`
2. `supabase/migrations/20261210000001_dsp_smart_rls_security.sql`
3. `supabase/migrations/20261210000002_dsp_smart_programmatic_dsp.sql`
4. `supabase/migrations/20261210000003_dsp_smart_programmatic_rls.sql`
5. `supabase/migrations/20261211000000_dsp_smart_phase1_foundation.sql`
6. `supabase/migrations/20261211000001_dsp_smart_phase1_rls_and_functions.sql`

Verification script: `supabase/tests/phase1_multi_tenant_verification.sql` (transactional `BEGIN ... ROLLBACK` test suite).

## Core Domains & Phase 1 SaaS Architecture
1. **Organisation Management**: `organizations`, `organization_settings` (1:1 independent brand/locale/security/feature flags), `organization_members`.
2. **User Management & Platform Privilege Separation**: `user_profiles` (1:1 linked to `auth.users.id` via `handle_new_auth_user()` trigger; serves as canonical profiles table without duplication), `platform_team_members` (isolates Platform Super Admin and DSP Academy internal staff from customer org roles), `organization_invitations` (pending invite deduplication + `accept_organization_invitation()`).
3. **RBAC**: `role_catalog_templates` (`org_owner`, `org_admin`, `marketing_manager`, `campaign_manager`, `analyst`, `viewer`), `organization_roles`, `organization_permissions`, seeded idempotently via `seed_default_organization_roles()`.
4. **Configurable Subscriptions & Billing**: `subscription_plans` (configurable pricing, intervals, trial defaults, and feature entitlements), `organization_subscriptions` (enforced one live trial/active/past_due subscription per org), `subscription_events`, `invoices`, `payment_transactions` (all amounts in integer minor units `BIGINT`).
5. **Idempotent Onboarding**: `onboarding_progress` + `initialize_organization_onboarding()` RPC (`idempotency_key` + advisory lock prevent duplicate organizations or duplicate trial activations).
6. **Agency Management**: `agency_client_relationships`, `agency_staff_assignments`, `client_service_packages`, `client_service_deliverables`.
7. **CRM, AI, Marketing, Programmatic DSP & Finance**: `contacts`, `pipeline_stages`, `opportunities`, `crm_activities`, `tasks_and_approvals`, `ai_autonomy_policies`, `ai_knowledge_documents`, `ai_tool_executions`, `marketing_campaigns`, `inbox_threads`, `inbox_messages`, `content_posts`, `ad_campaigns`, `workflows`, `workflow_execution_logs`, `integration_connections`, `data_import_jobs`, `finance_transactions`, `student_programs`, `student_enrollments`, `publisher_organizations`, `publisher_properties`, `publisher_placements`, `supply_partners`, `programmatic_campaigns`, `programmatic_creatives`, `advertiser_media_wallets`, `media_ledger_entries`.
8. **Immutable Audit & Monitoring**: `audit_logs` (append-only `BEFORE UPDATE OR DELETE` protection trigger), `webhook_events` (platform-admin restricted).

