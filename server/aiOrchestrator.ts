import type { SupabaseClient } from '@supabase/supabase-js';
import {
  isMissingTableError,
  isUuid,
  recordAuditLogDb,
} from './supabaseRepo.ts';
import { normalizeEnvValue } from './dataStore.ts';
import {
  callOpenAiChatWithFallback,
  resolveOrchestratorTextModelConfig,
} from './openaiConfig.ts';
import type { AiExecutionLog, Organization, UserProfile } from '../src/types/dspSmart.ts';

export const AI_AGENTS = [
  { key: 'orchestrator', name: 'Central Orchestrator', scope: 'Cross-functional routing & executive synthesis', approvalGated: false },
  { key: 'sales_intelligence', name: 'Sales Agent', scope: 'Lead scoring, follow-up priorities & objection insights', approvalGated: false },
  { key: 'marketing_strategist', name: 'Marketing Strategist', scope: 'Campaign planning, audience research & growth strategy', approvalGated: false },
  { key: 'audience_intelligence', name: 'Audience Intelligence Agent', scope: 'Consented first-party segments & exclusion logic', approvalGated: false },
  { key: 'media_planning', name: 'Media Planning Agent', scope: 'Channel mix, budget allocation & format planning', approvalGated: false },
  { key: 'programmatic_buying', name: 'Programmatic Buying Agent', scope: 'Inventory recommendations, CPM policy & pacing proposals', approvalGated: true },
  { key: 'meta_advertising', name: 'Meta Advertising Agent', scope: 'Meta Ads creative variants & campaign structure', approvalGated: true },
  { key: 'tiktok_advertising', name: 'TikTok Advertising Agent', scope: 'Short-form hook strategy & TikTok ad proposals', approvalGated: true },
  { key: 'google_ads', name: 'Google Ads Agent', scope: 'Search intent, keywords & conversion tracking diagnostics', approvalGated: true },
  { key: 'linkedin_advertising', name: 'LinkedIn Advertising Agent', scope: 'B2B lead gen targeting & account-based proposals', approvalGated: true },
  { key: 'content_creator', name: 'Content & Creative Agent', scope: 'Brand-aware posts, scripts, captions & ad copy', approvalGated: false },
  { key: 'email_whatsapp', name: 'Email & WhatsApp Agent', scope: 'Nurture sequences, templates & response drafts', approvalGated: false },
  { key: 'publisher_intelligence', name: 'Publisher Intelligence Agent', scope: 'Supply quality, brand safety & placement suitability', approvalGated: false },
  { key: 'campaign_optimization', name: 'Campaign Optimization Agent', scope: 'Pre-auction bid policy & attribution optimization', approvalGated: true },
  { key: 'student_success', name: 'Student Success Agent', scope: 'Cohort engagement, retention signals & learner support', approvalGated: false },
  { key: 'analytics_ops', name: 'Analytics & Operations Agent', scope: 'CPL/CPA/ROAS outcome attribution & bottleneck audit', approvalGated: false },
] as const;

export interface AiOrchestrationInput {
  supabase: SupabaseClient | null;
  user: UserProfile;
  scope: 'platform' | 'organization';
  organization: Organization | null;
  agentKey: string;
  prompt: string;
  conversationId?: string | null;
  apiKey?: string;
  fetchImpl?: typeof fetch;
}

export interface AiOrchestrationResult {
  execution: AiExecutionLog;
  conversationId: string | null;
  toolCalls: Array<{ name: string; summary: string }>;
  persistenceWarning?: string;
}

// Deterministic in-memory fallback is used by unit tests only. Production calls use
// the Supabase RPC backed by an atomic row update shared across all Vercel instances.
const testRateLimitBuckets = new Map<string, number[]>();
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX = 20;

export function checkAiRateLimit(key: string): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const prev = (testRateLimitBuckets.get(key) || []).filter((ts) => now - ts < RATE_LIMIT_WINDOW_MS);
  if (prev.length >= RATE_LIMIT_MAX) {
    const oldest = prev[0];
    const retryAfterSec = Math.max(1, Math.ceil((RATE_LIMIT_WINDOW_MS - (now - oldest)) / 1000));
    testRateLimitBuckets.set(key, prev);
    return { allowed: false, retryAfterSec };
  }
  prev.push(now);
  testRateLimitBuckets.set(key, prev);
  return { allowed: true, retryAfterSec: 0 };
}

export async function checkSharedAiRateLimit(
  supabase: SupabaseClient | null,
  key: string
): Promise<{ allowed: boolean; retryAfterSec: number }> {
  if (process.env.NODE_ENV !== 'production') return checkAiRateLimit(key);
  if (!supabase) {
    const error: any = new Error('Shared AI request protection is unavailable. Please retry shortly.');
    error.status = 503;
    throw error;
  }
  const { data, error } = await supabase.rpc('consume_rate_limit_bucket', {
    p_bucket_key: key,
    p_window_seconds: 60,
    p_max_requests: RATE_LIMIT_MAX,
  });
  const row = Array.isArray(data) ? data[0] : data;
  if (error || !row || typeof row.allowed !== 'boolean') {
    console.error('[ai-rate-limit] shared limiter unavailable:', error?.message || 'invalid response');
    const failure: any = new Error('Shared AI request protection is unavailable. Please retry shortly.');
    failure.status = 503;
    throw failure;
  }
  return {
    allowed: row.allowed,
    retryAfterSec: Math.max(0, Number(row.retry_after_seconds || 0)),
  };
}

export function estimateOpenAiCostUsd(model: string, promptTokens: number, completionTokens: number): number {
  const lower = model.toLowerCase();
  let inputPerMillion = 0.15;
  let outputPerMillion = 0.6;
  if (lower.includes('gpt-4o') && !lower.includes('mini')) {
    inputPerMillion = 2.5;
    outputPerMillion = 10.0;
  } else if (lower.includes('gpt-4.1') && !lower.includes('mini') && !lower.includes('nano')) {
    inputPerMillion = 2.0;
    outputPerMillion = 8.0;
  } else if (lower.includes('o3-mini') || lower.includes('o4-mini')) {
    inputPerMillion = 1.1;
    outputPerMillion = 4.4;
  }
  const usd = (promptTokens / 1_000_000) * inputPerMillion + (completionTokens / 1_000_000) * outputPerMillion;
  return Number(usd.toFixed(6));
}

async function loadOrganizationContextSnapshot(supabase: SupabaseClient | null, org: Organization) {
  if (!supabase || !isUuid(org.id)) {
    return {
      organizationName: org.name,
      industry: org.industry,
      commercialModel: org.commercialModel,
      autonomyMode: org.autonomyMode,
      currency: org.currency,
      dataNote: 'No workspace records exist yet.',
    };
  }

  const [oppsRes, campRes, adsRes, progRes, tasksRes, finRes, knowledgeRes, propsRes, goalsRes] = await Promise.all([
    supabase.from('opportunities').select('title, stage_name, lead_score, next_action, estimated_value_minor').eq('organization_id', org.id).limit(12),
    supabase.from('marketing_campaigns').select('name, channel, status, sent_count, delivered_count, replies_or_clicks').eq('organization_id', org.id).limit(10),
    supabase.from('ad_campaigns').select('campaign_name, platform, reported_spend_minor, daily_budget_minor, tracked_conversions, status').eq('organization_id', org.id).limit(10),
    supabase.from('programmatic_campaigns').select('name, supply_route, bidding_strategy, budget_ceiling_minor, spent_minor, status').eq('organization_id', org.id).limit(10),
    supabase.from('tasks_and_approvals').select('title, item_kind, category, status, priority').eq('organization_id', org.id).eq('status', 'pending').limit(15),
    supabase.from('finance_transactions').select('transaction_type, amount_minor, currency, status').eq('organization_id', org.id).eq('status', 'verified'),
    supabase.from('ai_knowledge_documents').select('title, doc_type, content').eq('organization_id', org.id).limit(6),
    supabase.from('publisher_properties').select('domain_or_bundle, market_country, supported_formats').eq('eligibility', 'eligible').limit(10),
    supabase.from('business_goals').select('title, target_value, current_value, unit, due_on, status, business_goal_actions(title, status)').eq('organization_id', org.id).limit(12),
  ]);

  const verifiedRevenueMajor =
    (finRes.data || []).reduce((sum: number, f: any) => sum + Number(f.amount_minor || 0), 0) / 100;

  return {
    organizationId: org.id,
    organizationName: org.name,
    industry: org.industry,
    commercialModel: org.commercialModel,
    autonomyMode: org.autonomyMode,
    currency: org.currency,
    opportunitiesCount: (oppsRes.data || []).length,
    opportunitiesSample: (oppsRes.data || []).map((o: any) => ({
      title: o.title,
      stage: o.stage_name,
      score: o.lead_score,
      nextAction: o.next_action,
      estimatedValue: Number(o.estimated_value_minor || 0) / 100,
    })),
    marketingCampaigns: campRes.data || [],
    adCampaigns: (adsRes.data || []).map((a: any) => ({
      name: a.campaign_name,
      platform: a.platform,
      spend: Number(a.reported_spend_minor || 0) / 100,
      dailyBudget: Number(a.daily_budget_minor || 0) / 100,
      conversions: a.tracked_conversions,
      status: a.status,
    })),
    programmaticCampaigns: (progRes.data || []).map((p: any) => ({
      name: p.name,
      supplyRoute: p.supply_route,
      biddingStrategy: p.bidding_strategy,
      budgetCeiling: Number(p.budget_ceiling_minor || 0) / 100,
      spent: Number(p.spent_minor || 0) / 100,
      status: p.status,
    })),
    pendingApprovalsAndTasks: tasksRes.data || [],
    verifiedRevenueMajor,
    businessGoals: !goalsRes.error ? goalsRes.data || [] : [],
    knowledgeDocs: (knowledgeRes.data || []).map((k: any) => ({
      title: k.title,
      type: k.doc_type,
      excerpt: String(k.content || '').slice(0, 400),
    })),
    eligiblePublisherProperties: propsRes.data || [],
  };
}

async function loadPlatformContextSnapshot(supabase: SupabaseClient | null) {
  if (!supabase) {
    return { note: 'Supabase database not connected.' };
  }

  const [orgsRes, subsRes, invoicesRes, paymentsRes, projectsRes, aiRes, oppsRes] = await Promise.all([
    supabase.from('organizations').select('id, name, organization_type, commercial_model, status, currency, created_at').is('deleted_at', null),
    supabase.from('organization_subscriptions').select('organization_id, status, lifecycle_state, billing_cycle, trial_ends_at'),
    supabase.from('invoices').select('organization_id, status, total_minor, amount_paid_minor, currency'),
    supabase.from('payment_transactions').select('organization_id, status, amount_minor, currency'),
    supabase.from('dsp_projects').select('id, name, project_type, status, budget_minor, expenditure_minor, currency'),
    supabase.from('ai_tool_executions').select('organization_id, model_used, tokens_used, total_tokens, estimated_cost_usd, created_at').order('created_at', { ascending: false }).limit(50),
    supabase.from('opportunities').select('id', { count: 'exact', head: true }),
  ]);

  const paidRevenueMinor = (paymentsRes.data || [])
    .filter((p: any) => p.status === 'succeeded')
    .reduce((sum: number, p: any) => sum + Number(p.amount_minor || 0), 0);
  const openInvoicesMinor = (invoicesRes.data || [])
    .filter((i: any) => i.status === 'open')
    .reduce((sum: number, i: any) => sum + Math.max(0, Number(i.total_minor || 0) - Number(i.amount_paid_minor || 0)), 0);

  return {
    scope: 'platform_super_admin',
    totalOrganizations: (orgsRes.data || []).length,
    organizations: (orgsRes.data || []).map((o: any) => ({
      id: o.id,
      name: o.name,
      type: o.organization_type,
      commercialModel: o.commercial_model,
      status: o.status,
      currency: o.currency,
    })),
    subscriptionsSummary: {
      total: (subsRes.data || []).length,
      activePaid: (subsRes.data || []).filter((s: any) => s.status === 'active').length,
      activeTrials: (subsRes.data || []).filter((s: any) => s.status === 'trial').length,
      pastDue: (subsRes.data || []).filter((s: any) => s.status === 'past_due').length,
      readOnlyLocked: (subsRes.data || []).filter((s: any) => s.lifecycle_state === 'read_only').length,
    },
    revenueSummary: {
      paidRevenueMinor,
      paidRevenueMajor: paidRevenueMinor / 100,
      openInvoicesMinor,
      openInvoicesMajor: openInvoicesMinor / 100,
      currency: 'NGN',
    },
    projectsSummary: {
      total: (projectsRes.data || []).length,
      active: (projectsRes.data || []).filter((p: any) => p.status === 'active' || p.status === 'in_review').length,
      projects: (projectsRes.data || []).slice(0, 10),
    },
    crmTotalOpportunities: oppsRes.count || 0,
    recentAiExecutionsCount: (aiRes.data || []).length,
    recentAiTokensTotal: (aiRes.data || []).reduce(
      (s: number, e: any) => s + Number(e.total_tokens ?? e.tokens_used ?? 0),
      0
    ),
    recentAiEstimatedCostUsd: Number(
      (aiRes.data || []).reduce((s: number, e: any) => s + Number(e.estimated_cost_usd || 0), 0).toFixed(6)
    ),
  };
}

function getToolDefinitions(scope: 'platform' | 'organization') {
  if (scope === 'platform') {
    return [
      {
        type: 'function' as const,
        function: {
          name: 'get_platform_overview',
          description: 'Read live cross-tenant organization counts, subscription totals, revenue, and project counts from PostgreSQL.',
          parameters: { type: 'object', properties: {} },
        },
      },
      {
        type: 'function' as const,
        function: {
          name: 'list_organizations',
          description: 'List organizations registered on DSP SMART filtered optionally by status.',
          parameters: {
            type: 'object',
            properties: {
              status: { type: 'string', enum: ['all', 'active', 'trial', 'suspended'] },
            },
          },
        },
      },
      {
        type: 'function' as const,
        function: {
          name: 'get_billing_and_trials',
          description: 'Fetch live paid invoices, open invoices, payment transactions, and trial lifecycle breakdown.',
          parameters: { type: 'object', properties: {} },
        },
      },
      {
        type: 'function' as const,
        function: {
          name: 'get_ai_usage_summary',
          description: 'Fetch live OpenAI execution count, total tokens, and estimated USD cost across the platform.',
          parameters: { type: 'object', properties: {} },
        },
      },
    ];
  }

  return [
    {
      type: 'function' as const,
      function: {
        name: 'get_crm_pipeline',
        description: 'Fetch live CRM opportunities and pipeline stage breakdown for the active workspace only.',
        parameters: { type: 'object', properties: {} },
      },
    },
    {
      type: 'function' as const,
      function: {
        name: 'get_campaign_metrics',
        description: 'Fetch live marketing, paid ad, and programmatic campaigns for the active workspace.',
        parameters: { type: 'object', properties: {} },
      },
    },
    {
      type: 'function' as const,
      function: {
        name: 'get_pending_approvals',
        description: 'Fetch pending human-in-the-loop approvals and tasks in the active workspace.',
        parameters: { type: 'object', properties: {} },
      },
    },
    {
      type: 'function' as const,
      function: {
        name: 'get_business_goals',
        description: 'Fetch active business goals and execution actions recorded for the workspace.',
        parameters: { type: 'object', properties: {} },
      },
    },
  ];
}

async function executeReadTool(
  toolName: string,
  args: Record<string, any>,
  supabase: SupabaseClient | null,
  scope: 'platform' | 'organization',
  org: Organization | null
): Promise<{ result: unknown; summary: string }> {
  if (!supabase) {
    return { result: { error: 'Database unavailable' }, summary: `${toolName}: DB unavailable` };
  }

  if (scope === 'platform') {
    if (toolName === 'get_platform_overview') {
      const snap = await loadPlatformContextSnapshot(supabase);
      return { result: snap, summary: `Loaded live platform snapshot (${(snap as any).totalOrganizations ?? 0} orgs)` };
    }
    if (toolName === 'list_organizations') {
      let q = supabase.from('organizations').select('id, name, organization_type, commercial_model, status, currency, created_at').is('deleted_at', null);
      if (args.status && args.status !== 'all') q = q.eq('status', args.status);
      const { data } = await q.limit(30);
      return { result: data || [], summary: `Listed ${(data || []).length} organization(s)` };
    }
    if (toolName === 'get_billing_and_trials') {
      const [subs, invs, pays] = await Promise.all([
        supabase.from('organization_subscriptions').select('organization_id, status, lifecycle_state, trial_ends_at'),
        supabase.from('invoices').select('invoice_number, status, total_minor, amount_paid_minor, currency').limit(20),
        supabase.from('payment_transactions').select('provider, status, amount_minor, currency, paid_at').limit(20),
      ]);
      return {
        result: { subscriptions: subs.data || [], invoices: invs.data || [], payments: pays.data || [] },
        summary: `Read ${(subs.data || []).length} subscriptions, ${(invs.data || []).length} invoices`,
      };
    }
    if (toolName === 'get_ai_usage_summary') {
      const { data } = await supabase
        .from('ai_tool_executions')
        .select('agent_key, model_used, total_tokens, tokens_used, estimated_cost_usd, created_at')
        .order('created_at', { ascending: false })
        .limit(50);
      const rows = data || [];
      return {
        result: {
          executionsSampled: rows.length,
          totalTokens: rows.reduce((s: number, r: any) => s + Number(r.total_tokens ?? r.tokens_used ?? 0), 0),
          totalEstimatedUsd: Number(rows.reduce((s: number, r: any) => s + Number(r.estimated_cost_usd || 0), 0).toFixed(6)),
          recent: rows.slice(0, 10),
        },
        summary: `Audited ${rows.length} recent AI execution(s)`,
      };
    }
  } else if (org && isUuid(org.id)) {
    if (toolName === 'get_crm_pipeline') {
      const { data } = await supabase
        .from('opportunities')
        .select('title, stage_name, lead_score, estimated_value_minor, next_action, qualification_status')
        .eq('organization_id', org.id)
        .limit(25);
      return { result: data || [], summary: `Read ${(data || []).length} CRM opportunity record(s)` };
    }
    if (toolName === 'get_campaign_metrics') {
      const [m, a, p] = await Promise.all([
        supabase.from('marketing_campaigns').select('name, channel, status, sent_count, delivered_count').eq('organization_id', org.id),
        supabase.from('ad_campaigns').select('campaign_name, platform, status, reported_spend_minor, tracked_conversions').eq('organization_id', org.id),
        supabase.from('programmatic_campaigns').select('name, supply_route, status, budget_ceiling_minor, spent_minor').eq('organization_id', org.id),
      ]);
      return {
        result: { marketing: m.data || [], paidAds: a.data || [], programmatic: p.data || [] },
        summary: `Read ${(m.data || []).length + (a.data || []).length + (p.data || []).length} campaign(s)`,
      };
    }
    if (toolName === 'get_pending_approvals') {
      const { data } = await supabase
        .from('tasks_and_approvals')
        .select('title, item_kind, category, priority, status, due_at')
        .eq('organization_id', org.id)
        .eq('status', 'pending');
      return { result: data || [], summary: `Found ${(data || []).length} pending task/approval item(s)` };
    }
    if (toolName === 'get_business_goals') {
      const { data, error } = await supabase
        .from('business_goals')
        .select('title, target_value, current_value, unit, due_on, status, business_goal_actions(title, status)')
        .eq('organization_id', org.id);
      if (error && isMissingTableError(error)) {
        return { result: [], summary: 'Business goals table unavailable' };
      }
      return { result: data || [], summary: `Read ${(data || []).length} business goal(s)` };
    }
  }

  return { result: { note: 'Unknown tool' }, summary: `${toolName}: ignored` };
}

export async function runAiOrchestrator(input: AiOrchestrationInput): Promise<AiOrchestrationResult> {
  const { supabase, user, scope, organization, agentKey, prompt } = input;

  if (scope === 'organization' && !organization) {
    throw new Error('Organization workspace is required for organization-scoped AI execution.');
  }

  const rateKey = `ai-orchestrator:${user.id}:${scope}:${organization?.id || 'platform'}`;
  const rateCheck = await checkSharedAiRateLimit(supabase, rateKey);
  if (!rateCheck.allowed) {
    const err: any = new Error(`AI rate limit exceeded. Please wait ${rateCheck.retryAfterSec}s before sending another request.`);
    err.status = 429;
    throw err;
  }

  const openaiKey = normalizeEnvValue(input.apiKey ?? process.env.OPENAI_API_KEY);

  if (!openaiKey) {
    const err: any = new Error(
      'OPENAI_API_KEY is not configured on the server. Add OPENAI_API_KEY in environment variables to enable the DSP SMART GPT AI Brain.'
    );
    err.status = 503;
    throw err;
  }

  const agentInfo = AI_AGENTS.find((a) => a.key === agentKey) || AI_AGENTS[0];
  const contextSnapshot =
    scope === 'platform'
      ? await loadPlatformContextSnapshot(supabase)
      : await loadOrganizationContextSnapshot(supabase, organization!);

  // Load recent conversation history if conversationId provided
  let conversationId = input.conversationId || null;
  const priorMessages: Array<{ role: 'user' | 'assistant'; content: string }> = [];
  let persistenceWarning: string | undefined;

  if (supabase && conversationId && isUuid(conversationId)) {
    const { data: histRows, error: histErr } = await supabase
      .from('ai_messages')
      .select('role, content')
      .eq('conversation_id', conversationId)
      .in('role', ['user', 'assistant'])
      .order('created_at', { ascending: true })
      .limit(12);
    if (histErr && isMissingTableError(histErr)) {
      persistenceWarning = 'Phase 3 SQL migration pending: run 20261212000000_dsp_smart_ai_brain_and_notifications.sql in Supabase SQL Editor to persist multi-turn AI conversation threads.';
      conversationId = null;
    } else if (histRows) {
      for (const h of histRows) {
        priorMessages.push({ role: h.role as 'user' | 'assistant', content: String(h.content || '') });
      }
    }
  } else if (supabase && !conversationId) {
    const { data: convRow, error: convErr } = await supabase
      .from('ai_conversations')
      .insert({
        scope,
        organization_id: scope === 'organization' && organization && isUuid(organization.id) ? organization.id : null,
        user_id: user.id,
        agent_key: agentInfo.key,
        title: prompt.slice(0, 72),
      })
      .select('id')
      .maybeSingle();

    if (convErr) {
      if (isMissingTableError(convErr)) {
        persistenceWarning = 'Phase 3 SQL migration pending: run 20261212000000_dsp_smart_ai_brain_and_notifications.sql in Supabase SQL Editor to persist multi-turn AI conversation threads.';
      }
    } else if (convRow?.id) {
      conversationId = convRow.id;
    }
  }

  const baseSystemInstruction =
    scope === 'platform'
      ? `You are the DSP SMART Platform Executive AI Copilot (${agentInfo.name}) assisting an authorized Platform Administrator.
You have access to live cross-tenant platform tools backed by Supabase PostgreSQL.
STRICT RULES:
1. NEVER invent or fabricate revenue, organization counts, customer names, campaign metrics, or trial counts. If a metric is 0 or a table is empty, state that honestly and clearly.
2. Call the provided read tools when you need current platform figures, billing totals, or AI usage summaries.
3. High-impact mutations (suspending orgs, changing plans, refunds, launching campaigns) require explicit human confirmation and must be flagged with proposesHighImpactTool=true.
4. Always respond in structured JSON with keys: analysis (string), recommendedActions (string[]), proposesHighImpactTool (boolean), toolName (string optional), toolDescription (string optional).`
      : `You are the DSP SMART ${agentInfo.name} operating strictly inside the "${organization!.name}" workspace (${organization!.industry}).
STRICT RULES:
1. NEVER invent metrics, reach figures, revenue, or publisher inventory not present in the provided workspace snapshot or read tool outputs. If records are empty (0 leads/campaigns/revenue), tell the user honestly and propose concrete onboarding steps.
2. NEVER reference data from any other workspace or organization.
3. Respect the workspace autonomy policy ("${organization!.autonomyMode}").
4. If the user asks to launch an ad or programmatic campaign, change budgets, approve supply partners, send bulk marketing, issue a refund, or modify access permissions, set proposesHighImpactTool=true and specify toolName and toolDescription so a human approval task is created.
5. Always respond in structured JSON with keys: analysis (string), recommendedActions (string[]), proposesHighImpactTool (boolean), toolName (string optional), toolDescription (string optional).`;

  const systemInstruction = agentInfo.key === 'email_whatsapp' && scope === 'organization'
    ? baseSystemInstruction + `

EMAIL AND WHATSAPP COPYWRITING MODE:
You are a senior direct-response lifecycle email copywriter, not a strategy analyst.
Produce the actual finished message requested by the user. The analysis field MUST contain the complete, usable copy, not a summary, plan, generic advice, or recommended actions.
For email: begin with "Subject: ..." then a short, specific preview line and the complete email body with natural paragraphs, a relevant opening, concrete value, one clear call to action, and an appropriate sign-off. For WhatsApp: produce the actual conversational message, concise and natural.
Use only the supplied workspace brand profile, industry, products/services, audience and knowledge context. Address the user's exact objective and requested offer, audience, occasion, and tone. Do not make up discounts, dates, prices, customer outcomes, product features, guarantees, or facts. If a necessary fact is missing, use a clear [PLACEHOLDER] rather than inventing it. Avoid generic openings like "I hope this email finds you well", vague marketing filler, and claims that do not match the brief.
Keep recommendedActions empty unless the user explicitly asks for strategy. Return the exact required JSON structure.`
    : baseSystemInstruction;

  let parsedOutput: {
    analysis: string;
    recommendedActions: string[];
    proposesHighImpactTool: boolean;
    toolName?: string;
    toolDescription?: string;
  } = { analysis: '', recommendedActions: [], proposesHighImpactTool: false };

  const modelConfig = resolveOrchestratorTextModelConfig();
  let modelUsed = modelConfig.model;
  let activeModelCandidates = [...modelConfig.candidates];
  let promptTokens = 0;
  let completionTokens = 0;
  let totalTokens = 0;
  let estimatedCostUsd = 0;
  const toolCallsMade: Array<{ name: string; summary: string }> = [];

  const tools = getToolDefinitions(scope);
  const messages: any[] = [
    { role: 'system', content: systemInstruction },
    ...priorMessages,
    {
      role: 'user',
      content: `Live ${scope === 'platform' ? 'Platform' : 'Workspace'} Snapshot JSON:\n${JSON.stringify(contextSnapshot)}\n\nUser Request:\n${prompt}\n\nRespond ONLY with valid JSON containing: analysis, recommendedActions (array of strings), proposesHighImpactTool (boolean), toolName (optional string), toolDescription (optional string).`,
    },
  ];

  for (let round = 0; round < 3; round++) {
    const isFinalRound = round === 2;
    const callRes = await callOpenAiChatWithFallback({
      apiKey: openaiKey,
      modelCandidates: activeModelCandidates,
      messages,
      tools: !isFinalRound ? tools : undefined,
      toolChoice: !isFinalRound ? 'auto' : undefined,
      responseFormat: isFinalRound ? { type: 'json_object' } : undefined,
      temperature: 0.2,
      timeoutMs: 45_000,
      fetchImpl: input.fetchImpl,
    });

    const json: any = callRes.json;
    modelUsed = callRes.modelUsed;
    activeModelCandidates = [
      modelUsed,
      ...activeModelCandidates.filter((m) => m !== modelUsed),
    ];

    if (json.usage) {
      promptTokens += Number(json.usage.prompt_tokens || 0);
      completionTokens += Number(json.usage.completion_tokens || 0);
      totalTokens += Number(json.usage.total_tokens || 0);
    }

    const choiceMsg = json.choices?.[0]?.message;
    if (!choiceMsg) {
      const emptyErr: any = new Error('OpenAI returned an empty response.');
      emptyErr.status = 502;
      throw emptyErr;
    }

    if (Array.isArray(choiceMsg.tool_calls) && choiceMsg.tool_calls.length > 0 && !isFinalRound) {
      messages.push(choiceMsg);
      for (const tc of choiceMsg.tool_calls) {
        const fnName = tc.function?.name || '';
        let parsedArgs: Record<string, any> = {};
        try {
          parsedArgs = tc.function?.arguments ? JSON.parse(tc.function.arguments) : {};
        } catch {
          parsedArgs = {};
        }
        const exec = await executeReadTool(fnName, parsedArgs, supabase, scope, organization);
        toolCallsMade.push({ name: fnName, summary: exec.summary });
        messages.push({
          role: 'tool',
          tool_call_id: tc.id,
          content: JSON.stringify(exec.result),
        });
      }
      continue;
    }

    const rawContent = String(choiceMsg.content || '{}').trim();
    try {
      const cleaned = rawContent.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
      parsedOutput = JSON.parse(cleaned);
    } catch {
      parsedOutput = {
        analysis: rawContent,
        recommendedActions: [],
        proposesHighImpactTool: false,
      };
    }
    break;
  }

  if (totalTokens === 0) totalTokens = promptTokens + completionTokens;
  estimatedCostUsd = estimateOpenAiCostUsd(modelUsed, promptTokens, completionTokens);

  const requiresApproval =
    Boolean(parsedOutput.proposesHighImpactTool) ||
    agentInfo.approvalGated ||
    (organization ? organization.autonomyMode === 'suggest_only' || organization.autonomyMode === 'draft_and_approve' : true);

  const formattedText = [
    parsedOutput.analysis || 'No analysis generated.',
    ...(Array.isArray(parsedOutput.recommendedActions) && parsedOutput.recommendedActions.length > 0
      ? ['', 'Recommended next steps:', ...parsedOutput.recommendedActions.map((a, i) => `${i + 1}. ${a}`)]
      : []),
  ].join('\n');

  const approvalStatus: AiExecutionLog['approvalStatus'] = parsedOutput.toolName
    ? requiresApproval
      ? 'pending'
      : 'executed'
    : 'not_required';

  const proposedAction = parsedOutput.toolName
    ? {
        toolName: parsedOutput.toolName,
        description: parsedOutput.toolDescription || parsedOutput.toolName,
        requiresApproval,
        payload: { agentKey: agentInfo.key, organizationId: organization?.id || null, scope },
      }
    : undefined;

  let executionId = `ai-${Date.now()}`;
  const createdAt = new Date().toISOString();

  if (supabase) {
    // Persist user & assistant messages if conversationId exists
    if (conversationId) {
      await supabase.from('ai_messages').insert([
        {
          conversation_id: conversationId,
          scope,
          organization_id: scope === 'organization' && organization && isUuid(organization.id) ? organization.id : null,
          user_id: isUuid(user.id) ? user.id : null,
          role: 'user',
          agent_key: agentInfo.key,
          content: prompt,
        },
        {
          conversation_id: conversationId,
          scope,
          organization_id: scope === 'organization' && organization && isUuid(organization.id) ? organization.id : null,
          user_id: isUuid(user.id) ? user.id : null,
          role: 'assistant',
          agent_key: agentInfo.key,
          content: formattedText,
          model_used: modelUsed,
          prompt_tokens: promptTokens,
          completion_tokens: completionTokens,
          total_tokens: totalTokens,
          estimated_cost_usd: estimatedCostUsd,
          tool_calls: toolCallsMade,
          proposed_action: proposedAction || null,
          approval_status: approvalStatus,
        },
      ]);
      await supabase.from('ai_conversations').update({ updated_at: createdAt }).eq('id', conversationId);
    }

    // Persist execution log (handles both migrated and pre-migration schema gracefully)
    const execInsertFull = {
      organization_id: scope === 'organization' && organization && isUuid(organization.id) ? organization.id : null,
      user_id: isUuid(user.id) ? user.id : null,
      agent_key: agentInfo.key,
      prompt_summary: prompt.slice(0, 180),
      tool_name: parsedOutput.toolName || null,
      proposed_payload: proposedAction?.payload || {},
      approval_required: Boolean(proposedAction && requiresApproval),
      approval_status: approvalStatus,
      result_summary: formattedText,
      tokens_used: totalTokens,
      conversation_id: conversationId,
      scope,
      model_used: modelUsed,
      prompt_tokens: promptTokens,
      completion_tokens: completionTokens,
      total_tokens: totalTokens,
      estimated_cost_usd: estimatedCostUsd,
    };

    const { data: execRow, error: execErr } = await supabase
      .from('ai_tool_executions')
      .insert(execInsertFull)
      .select('id, created_at')
      .maybeSingle();

    if (execErr && isMissingTableError(execErr) && scope === 'organization' && organization && isUuid(organization.id)) {
      // Fallback insert without Phase 3 extended columns
      const { data: baseRow } = await supabase
        .from('ai_tool_executions')
        .insert({
          organization_id: organization.id,
          user_id: isUuid(user.id) ? user.id : null,
          agent_key: agentInfo.key,
          prompt_summary: prompt.slice(0, 180),
          tool_name: parsedOutput.toolName || null,
          proposed_payload: proposedAction?.payload || {},
          approval_required: Boolean(proposedAction && requiresApproval),
          approval_status: approvalStatus,
          result_summary: formattedText,
          tokens_used: totalTokens,
        })
        .select('id, created_at')
        .maybeSingle();
      if (baseRow?.id) executionId = baseRow.id;
    } else if (execRow?.id) {
      executionId = execRow.id;
    }

    if (scope === 'organization' && organization && isUuid(organization.id) && parsedOutput.toolName && requiresApproval) {
      await supabase.from('tasks_and_approvals').insert({
        organization_id: organization.id,
        item_kind: 'approval',
        category: 'AI Brain Proposal',
        title: `AI Proposal: ${parsedOutput.toolDescription || parsedOutput.toolName}`,
        description: `Proposed by ${agentInfo.name} (${modelUsed}) on prompt "${prompt.slice(0, 100)}"`,
        assigned_to: isUuid(user.id) ? user.id : null,
        priority: 'high',
        status: 'pending',
      });
    }

    await recordAuditLogDb(supabase, {
      organizationId: organization?.id || null,
      actorUserId: user.id,
      actorName: user.fullName,
      action: scope === 'platform' ? 'PLATFORM_AI_ORCHESTRATION' : 'AI_ORCHESTRATION',
      entityType: 'ai_tool_executions',
      entityId: executionId,
      details: `Executed ${agentInfo.name} via ${modelUsed} (${totalTokens} tokens, $${estimatedCostUsd.toFixed(5)})`,
    });
  }

  const execution: AiExecutionLog = {
    id: executionId,
    conversationId,
    scope,
    organizationId: organization?.id || null,
    userId: user.id,
    userName: user.fullName,
    agentKey: agentInfo.key,
    promptSummary: prompt.slice(0, 140),
    responseText: formattedText,
    proposedAction,
    approvalStatus,
    modelUsed,
    promptTokens,
    completionTokens,
    totalTokens,
    estimatedCostUsd,
    createdAt,
  };

  return {
    execution,
    conversationId,
    toolCalls: toolCallsMade,
    persistenceWarning,
  };
}
