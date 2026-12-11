-- =============================================================================
-- DSP SMART — PHASE 3 MIGRATION: AI CONVERSATIONS, REPORT SCHEDULES & SEEDING
-- Idempotent additive migration. Safe to run in Supabase SQL Editor multiple times.
-- Preserves all existing tables, accounts, and immutable audit_logs.
-- =============================================================================

-- 1. AI Conversations (Supports strict dual scopes: 'platform' & 'organization')
CREATE TABLE IF NOT EXISTS public.ai_conversations (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  scope TEXT NOT NULL DEFAULT 'organization' CHECK (scope IN ('platform', 'organization')),
  organization_id UUID REFERENCES public.organizations(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.user_profiles(id) ON DELETE CASCADE,
  agent_key TEXT NOT NULL DEFAULT 'orchestrator',
  title TEXT NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_ai_conv_scope_org CHECK (
    (scope = 'platform' AND organization_id IS NULL)
    OR (scope = 'organization' AND organization_id IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS idx_ai_conversations_user ON public.ai_conversations(user_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_ai_conversations_org ON public.ai_conversations(organization_id, updated_at DESC);

ALTER TABLE public.ai_conversations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Platform admin manage platform ai_conversations" ON public.ai_conversations;
CREATE POLICY "Platform admin manage platform ai_conversations" ON public.ai_conversations
  FOR ALL TO authenticated
  USING (scope = 'platform' AND public.is_platform_admin())
  WITH CHECK (scope = 'platform' AND public.is_platform_admin());

DROP POLICY IF EXISTS "Tenant members manage org ai_conversations" ON public.ai_conversations;
CREATE POLICY "Tenant members manage org ai_conversations" ON public.ai_conversations
  FOR ALL TO authenticated
  USING (scope = 'organization' AND organization_id IS NOT NULL AND public.can_access_org(organization_id))
  WITH CHECK (scope = 'organization' AND organization_id IS NOT NULL AND public.can_access_org(organization_id));

-- 2. AI Messages (Stores real OpenAI prompt/completion tokens, USD cost, tool calls & proposals)
CREATE TABLE IF NOT EXISTS public.ai_messages (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  conversation_id UUID NOT NULL REFERENCES public.ai_conversations(id) ON DELETE CASCADE,
  scope TEXT NOT NULL DEFAULT 'organization' CHECK (scope IN ('platform', 'organization')),
  organization_id UUID REFERENCES public.organizations(id) ON DELETE CASCADE,
  user_id UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  role TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'system', 'tool')),
  agent_key TEXT NOT NULL DEFAULT 'orchestrator',
  content TEXT NOT NULL,
  model_used TEXT,
  prompt_tokens INT NOT NULL DEFAULT 0,
  completion_tokens INT NOT NULL DEFAULT 0,
  total_tokens INT NOT NULL DEFAULT 0,
  estimated_cost_usd NUMERIC(12,6) NOT NULL DEFAULT 0,
  tool_calls JSONB NOT NULL DEFAULT '[]'::jsonb,
  proposed_action JSONB,
  approval_status TEXT NOT NULL DEFAULT 'not_required' CHECK (
    approval_status IN ('not_required', 'pending', 'approved', 'rejected', 'executed', 'failed')
  ),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ai_messages_conv ON public.ai_messages(conversation_id, created_at ASC);

ALTER TABLE public.ai_messages ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Platform admin manage platform ai_messages" ON public.ai_messages;
CREATE POLICY "Platform admin manage platform ai_messages" ON public.ai_messages
  FOR ALL TO authenticated
  USING (scope = 'platform' AND public.is_platform_admin())
  WITH CHECK (scope = 'platform' AND public.is_platform_admin());

DROP POLICY IF EXISTS "Tenant members manage org ai_messages" ON public.ai_messages;
CREATE POLICY "Tenant members manage org ai_messages" ON public.ai_messages
  FOR ALL TO authenticated
  USING (scope = 'organization' AND organization_id IS NOT NULL AND public.can_access_org(organization_id))
  WITH CHECK (scope = 'organization' AND organization_id IS NOT NULL AND public.can_access_org(organization_id));

-- 3. Extend ai_tool_executions for platform scope + token/cost telemetry
ALTER TABLE public.ai_tool_executions
  ADD COLUMN IF NOT EXISTS conversation_id UUID REFERENCES public.ai_conversations(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS scope TEXT NOT NULL DEFAULT 'organization',
  ADD COLUMN IF NOT EXISTS model_used TEXT,
  ADD COLUMN IF NOT EXISTS prompt_tokens INT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS completion_tokens INT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS total_tokens INT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS estimated_cost_usd NUMERIC(12,6) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS error_message TEXT;

ALTER TABLE public.ai_tool_executions ALTER COLUMN organization_id DROP NOT NULL;

DO $$
BEGIN
  ALTER TABLE public.ai_tool_executions
    ADD CONSTRAINT chk_ai_exec_scope CHECK (scope IN ('platform', 'organization'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE public.ai_tool_executions
    ADD CONSTRAINT chk_ai_exec_scope_org CHECK (
      (scope = 'platform') OR (organization_id IS NOT NULL)
    );
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DROP POLICY IF EXISTS "Platform admin manage platform ai_tool_executions" ON public.ai_tool_executions;
CREATE POLICY "Platform admin manage platform ai_tool_executions" ON public.ai_tool_executions
  FOR ALL TO authenticated
  USING (scope = 'platform' AND public.is_platform_admin())
  WITH CHECK (scope = 'platform' AND public.is_platform_admin());

-- 4. Scheduled Executive Report Configurations (ReportsModule persistence)
CREATE TABLE IF NOT EXISTS public.scheduled_report_configs (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  created_by UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  report_type TEXT NOT NULL DEFAULT 'executive_summary',
  cadence TEXT NOT NULL DEFAULT 'weekly' CHECK (cadence IN ('daily', 'weekly', 'monthly')),
  recipient_email TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  last_sent_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_scheduled_reports_org ON public.scheduled_report_configs(organization_id, created_at DESC);

ALTER TABLE public.scheduled_report_configs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Tenant members manage scheduled_report_configs" ON public.scheduled_report_configs;
CREATE POLICY "Tenant members manage scheduled_report_configs" ON public.scheduled_report_configs
  FOR ALL TO authenticated
  USING (public.can_access_org(organization_id))
  WITH CHECK (public.can_access_org(organization_id));

-- 4b. Optional payer_or_subject descriptor on finance_transactions
ALTER TABLE public.finance_transactions
  ADD COLUMN IF NOT EXISTS payer_or_subject TEXT;

-- 5. Updated-at triggers (uses existing public.set_updated_at if present)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'set_updated_at') THEN
    DROP TRIGGER IF EXISTS trg_ai_conversations_updated_at ON public.ai_conversations;
    CREATE TRIGGER trg_ai_conversations_updated_at
      BEFORE UPDATE ON public.ai_conversations
      FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

    DROP TRIGGER IF EXISTS trg_scheduled_reports_updated_at ON public.scheduled_report_configs;
    CREATE TRIGGER trg_scheduled_reports_updated_at
      BEFORE UPDATE ON public.scheduled_report_configs
      FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
  END IF;
END $$;

-- 6. Idempotent Baseline Seed for Platform Settings & Standard Subscription Plans
INSERT INTO public.platform_settings (
  id, default_trial_days, default_trial_plan_key, trial_ending_soon_threshold_days,
  default_grace_period_days, default_expiration_behavior
)
VALUES ('global', 14, 'growth', 3, 3, 'read_only')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.subscription_plans (
  plan_key, name, description, monthly_price_minor, annual_price_minor, currency,
  trial_enabled, is_trial_default_eligible, trial_days_default, grace_period_days,
  expiration_behavior, max_ai_requests, max_seats, max_workflows, max_crm_contacts,
  max_ad_accounts, max_campaigns, max_storage_mb, limits, entitled_modules, is_active, is_public, sort_order
)
VALUES
  (
    'starter', 'Starter', 'Core CRM, lead capture, and foundational campaign reporting',
    2500000, 25000000, 'NGN', TRUE, FALSE, 14, 3, 'read_only',
    75, 3, 3, 1000, 1, 5, 500,
    '{"users":3,"contacts":1000,"aiRequests":75,"aiTokens":100000,"workflows":3,"adAccounts":1,"campaigns":5,"storageMb":500}'::jsonb,
    ARRAY['crm','marketing','reports']::TEXT[], TRUE, TRUE, 1
  ),
  (
    'growth', 'Growth', 'AI Brain strategist, Content Studio, Unified Inbox & Automations',
    7500000, 75000000, 'NGN', TRUE, TRUE, 14, 3, 'read_only',
    500, 10, 15, 10000, 4, 20, 2500,
    '{"users":10,"contacts":10000,"aiRequests":500,"aiTokens":500000,"workflows":15,"adAccounts":4,"campaigns":20,"storageMb":2500}'::jsonb,
    ARRAY['crm','marketing','content','ads','inbox','ai','automation','integrations','reports']::TEXT[], TRUE, TRUE, 2
  ),
  (
    'pro', 'Pro + Ads', 'Multi-account ads oversight, audience AI, finance & deep analytics',
    18000000, 180000000, 'NGN', TRUE, FALSE, 14, 5, 'grace_period',
    2000, 25, 50, 50000, 12, 60, 10000,
    '{"users":25,"contacts":50000,"aiRequests":2000,"aiTokens":2000000,"workflows":50,"adAccounts":12,"campaigns":60,"storageMb":10000}'::jsonb,
    ARRAY['crm','marketing','content','ads','inbox','programmatic','ai','automation','finance','integrations','reports']::TEXT[], TRUE, TRUE, 3
  ),
  (
    'programmatic_advertiser', 'Programmatic Advertiser', 'Direct + Exchange DSP buying controls, pacing & enterprise attribution',
    35000000, 350000000, 'NGN', FALSE, FALSE, 0, 7, 'grace_period',
    5000, 40, 100, 100000, 30, 150, 25000,
    '{"users":40,"contacts":100000,"aiRequests":5000,"aiTokens":5000000,"workflows":100,"adAccounts":30,"campaigns":150,"storageMb":25000}'::jsonb,
    ARRAY['crm','marketing','content','ads','inbox','programmatic','ai','automation','finance','integrations','reports']::TEXT[], TRUE, TRUE, 4
  )
ON CONFLICT (plan_key) DO NOTHING;
