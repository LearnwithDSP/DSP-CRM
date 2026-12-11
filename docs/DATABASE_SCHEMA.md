# DSP SMART — Database Schema & Multi-Tenant Isolation

## Separation Guarantee
- DSP SMART uses a dedicated, separate Supabase PostgreSQL project configured via `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, and `SUPABASE_SECRET_KEY`.
- The existing DSP Academy Supabase project (`20261028000000_dsp_crm_init.sql`) is untouched and treated strictly as a read-only external import source inside the Data Import & Migration Centre.

## Core Domains (`supabase/migrations/20261210000000_dsp_smart_core_multi_tenant.sql`)
1. **Identity & Organizations**: `organizations`, `user_profiles`, `organization_roles`, `organization_permissions`, `organization_members`, `organization_invitations`.
2. **Agency Management**: `agency_client_relationships`, `agency_staff_assignments`, `client_service_packages`, `client_service_deliverables`.
3. **SaaS Subscriptions**: `subscription_plans`, `organization_subscriptions`.
4. **CRM & Pipeline**: `contacts` (with `source_system` / `source_table` / `source_record_id` provenance), `pipeline_stages`, `opportunities`, `crm_activities`, `tasks_and_approvals`.
5. **AI Brain**: `ai_autonomy_policies`, `ai_knowledge_documents`, `ai_tool_executions`.
6. **Marketing, Inbox, Content, Ads**: `marketing_campaigns`, `inbox_threads`, `inbox_messages`, `content_posts`, `ad_campaigns`.
7. **Automations, Integrations, Imports**: `workflows`, `workflow_execution_logs`, `integration_connections`, `data_import_jobs`.
8. **Finance & Student Operations**: `finance_transactions` (integer minor units `amount_minor` `BIGINT`), `student_programs`, `student_enrollments`.
9. **Audit & Reliability**: `audit_logs`, `webhook_events`.

## Programmatic DSP & Publisher Network (`supabase/migrations/20261210000002_dsp_smart_programmatic_dsp.sql`)
1. **Publisher Supply**: `publisher_organizations`, `publisher_properties` (DNS/HTML/`ads.txt`/App Store verification), `publisher_placements` (format, dimensions, floor CPM).
2. **SSP & Exchange Adapters**: `supply_partners` (OpenRTB 2.5/2.6, Partner API, timeout/QPS guards).
3. **DSP Demand**: `programmatic_campaigns` (hard budget ceilings, pacing caps, geo/format targeting), `programmatic_creatives`.
4. **Media Ledgers**: `advertiser_media_wallets`, `media_ledger_entries` (separated `advertiser_wallet`, `publisher_payable`, `platform_fee`, `saas_agency` buckets).

## Security & Isolation (`supabase/migrations/20261210000001_dsp_smart_rls_security.sql` & `20261210000003_dsp_smart_programmatic_rls.sql`)
- Strict RLS policies (`can_access_organization` and `can_access_publisher`) guarantee advertisers cannot inspect private publisher payouts or other tenant records, and publishers cannot inspect advertiser campaign budgets.

