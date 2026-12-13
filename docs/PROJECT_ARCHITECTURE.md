# DSP SMART — Project Architecture

## Product Identity
**DSP SMART** is a Multi-Tenant Hybrid AI Growth and Business Operating System built for DSP Academy (internal), Agency Clients (managed and hybrid), and Independent SaaS Businesses (self-service).

## Directory Layout
- `server.ts`: Express backend server serving API routes (`/api/*`), OpenAI GPT orchestration (`server/aiOrchestrator.ts`, `server/paddyArchitect.ts`, `server/paddyCreativeStudio.ts`), server-side Supabase verification, and Data Import / Migration connector, plus Vite dev middleware or static production assets.
- `src/types/dspSmart.ts`: Strict TypeScript domain models across multi-tenancy, RBAC permissions, CRM, AI Brain, Marketing, Content Studio, Advertising, Automation, Students, Finance (minor units), Imports, and Billing.
- `src/contexts/AppContext.tsx`: Authenticated session, active organization workspace switcher, permission resolver, and backend API synchronization.
- `src/services/apiClient.ts`: Typed frontend API client attaching Bearer session tokens and active `X-Organization-Id` headers (verified server-side).
- `src/modules/`: Feature-isolated modules (`auth`, `dashboard`, `workspaces`, `crm`, `ai`, `marketing`, `content`, `ads`, `inbox`, `automation`, `students`, `finance`, `integrations`, `imports`, `team`, `billing`, `analytics`, `settings`).
- `supabase/migrations/`: Version-controlled additive PostgreSQL migrations for the **new DSP SMART Supabase project** (keeping the existing DSP Academy database untouched).

## Commercial Hybrid Model
1. **Internal (`internal`)**: DSP Academy's own operations (CRM, Coaching, Students, Marketing, Finance).
2. **Agency Managed (`agency_managed`)**: DSP Academy staff assigned via `agency_staff_assignments` execute CRM, campaigns, content, and ads; client logs in for visibility and approvals.
3. **Hybrid (`hybrid`)**: Client runs internal sales/CRM while contracting DSP Academy for specialized marketing/ads/content packages.
4. **Self-Service SaaS (`self_service`)**: External business signs up, chooses a subscription plan, and operates its own isolated workspace.
