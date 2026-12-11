# DSP SMART — Row Level Security & Authorization Model

## Non-Negotiable Security Principles
1. **Server-Side & Database Enforcement**: Client-provided `organization_id` headers are never trusted alone. Backend routes and PostgreSQL RLS policies verify active membership in `organization_members` or active assignment in `agency_staff_assignments` + `agency_client_relationships`.
2. **No Metadata Auth**: Never read user-editable `auth.users.raw_user_meta_data` inside authorization checks.
3. **Complete Update Policies**: Every RLS `UPDATE` policy enforces both `USING` and `WITH CHECK` to prevent cross-tenant row reassignment.
4. **Secret Isolation**: `SUPABASE_SERVICE_ROLE_KEY` (or legacy `SUPABASE_SECRET_KEY`), `OPENAI_API_KEY`, `GEMINI_API_KEY`, and `SESSION_SIGNING_SECRET` remain strictly in server-side `process.env`. Only `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` (or `VITE_SUPABASE_PUBLISHABLE_KEY`) are exposed to browser bundles.
5. **Platform vs Organisation Privilege Separation**: `platform_team_members` and `user_profiles.platform_role` are strictly isolated from `organization_roles`. Triggers (`prevent_profile_privilege_escalation`, `validate_org_member_security`, `protect_onboarding_milestones`) block self-elevation, cross-tenant `role_id` assignment, and unauthorized milestone tampering.
6. **Immutable Audit Trail**: `audit_logs` enforces an append-only `BEFORE UPDATE OR DELETE` trigger so security and billing audit records cannot be altered or purged.
7. **AI & Human Approval Gates**: High-impact actions (ad campaign launches, budget increases, bulk unapproved sends, refunds, permission changes) create pending approval items in `tasks_and_approvals` and `ai_tool_executions` rather than executing autonomously.
8. **Financial Precision**: All money values across SaaS billing (`invoices`, `payment_transactions`, `subscription_plans`) and media/CRM ledgers are stored and calculated in integer minor units (`BIGINT`) to prevent floating-point drift.
