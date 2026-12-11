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
7. `supabase/migrations/20261211000002_dsp_smart_phase2_admin_trials_projects.sql`
8. `supabase/migrations/20261211000003_dsp_smart_phase2_rls_and_rpcs.sql`

Verification scripts (transactional `BEGIN ... ROLLBACK`):
- `supabase/tests/phase1_multi_tenant_verification.sql`
- `supabase/tests/phase2_admin_trial_verification.sql`

## Core Domains & Phase 1–2 SaaS Architecture
1. **Organisation Management**: `organizations`, `organization_settings` (1:1 independent brand/locale/security/feature flags), `organization_members`.
2. **User Management & Platform Privilege Separation**: `user_profiles` (1:1 linked to `auth.users.id` via `handle_new_auth_user()` trigger; serves as canonical profiles table without duplication), `platform_team_members` (isolates Platform Super Admin and DSP Academy internal staff from customer org roles), `organization_invitations` (pending invite deduplication + `accept_organization_invitation()`).
3. **RBAC**: `role_catalog_templates` (`org_owner`, `org_admin`, `marketing_manager`, `campaign_manager`, `analyst`, `viewer`), `organization_roles`, `organization_permissions`, seeded idempotently via `seed_default_organization_roles()`.
4. **Configurable Subscriptions, Trials & Usage Metering**: `subscription_plans` (configurable pricing, intervals, trial eligibility/defaults, and limits), `organization_subscriptions` (enforced one live trial/active/past_due subscription per org + `lifecycle_state`, `trial_grace_ends_at`, `read_only_locked_at`), `organization_usage_counters` (50%/80%/100% consumption tracking), `platform_settings` (Super Admin configurable default trial days, limits, anti-abuse, and expiry behavior), `subscription_events`, `invoices`, `payment_transactions` (all amounts in integer minor units `BIGINT`).
5. **DSP Academy Project Governance & Audited Support Access**: `dsp_projects`, `dsp_project_assignments`, `dsp_project_tasks`, and `admin_workspace_access_logs` (explicit, time-bounded, reason-required workspace access sessions).
6. **Idempotent Onboarding**: `onboarding_progress` + `initialize_organization_onboarding()` RPC (`idempotency_key` + advisory lock prevent duplicate organizations or duplicate trial activations).
7. **Agency Management**: `agency_client_relationships`, `agency_staff_assignments`, `client_service_packages`, `client_service_deliverables`.
8. **CRM, AI, Marketing, Programmatic DSP & Finance**: `contacts`, `pipeline_stages`, `opportunities`, `crm_activities`, `tasks_and_approvals`, `ai_autonomy_policies`, `ai_knowledge_documents`, `ai_tool_executions`, `marketing_campaigns`, `inbox_threads`, `inbox_messages`, `content_posts`, `ad_campaigns`, `workflows`, `workflow_execution_logs`, `integration_connections`, `data_import_jobs`, `finance_transactions`, `student_programs`, `student_enrollments`, `publisher_organizations`, `publisher_properties`, `publisher_placements`, `supply_partners`, `programmatic_campaigns`, `programmatic_creatives`, `advertiser_media_wallets`, `media_ledger_entries`.
9. **Immutable Audit & Monitoring**: `audit_logs` (append-only `BEFORE UPDATE OR DELETE` protection trigger), `webhook_events` (platform-admin restricted).

