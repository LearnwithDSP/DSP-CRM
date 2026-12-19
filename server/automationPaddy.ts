import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  AutomationDefinition,
  Organization,
  PaddyAutomationDraftResponse,
  UserProfile,
} from '../src/types/dspSmart.ts';
import {
  createOpenAiTextClient,
  loadTenantStrategyContextDb,
  type OpenAiTextClient,
} from './paddyArchitect.ts';
import {
  AUTOMATION_ACTION_CATALOG,
  AUTOMATION_TRIGGER_CATALOG,
  validateAutomationDefinition,
} from './automationCatalog.ts';
import { checkMutationAllowedAndQuotaLive, incrementUsageCounterLive } from './trialEngine.ts';
import { recordAuditLogDb } from './supabaseRepo.ts';

function sanitizeForPrompt(value: unknown, maxLen = 4000): string {
  const json = JSON.stringify(value ?? {});
  return json.length > maxLen ? `${json.slice(0, maxLen)}...` : json;
}

export async function draftWorkflowWithPaddy(params: {
  db: SupabaseClient;
  orgId: string;
  user: UserProfile;
  instruction: string;
  answers?: Record<string, string>;
  textClient?: OpenAiTextClient;
}): Promise<PaddyAutomationDraftResponse> {
  const { db, orgId, user, instruction, answers, textClient } = params;
  const trimmed = String(instruction || '').trim().slice(0, 2000);
  if (!trimmed || trimmed.length < 6) {
    const err: any = new Error('Describe the workflow goal you want Paddy to design.');
    err.status = 400;
    throw err;
  }

  const gate = await checkMutationAllowedAndQuotaLive(db, orgId, 'ai_requests', 1);
  if (!gate.allowed) {
    const err: any = new Error(gate.reason || 'AI quota reached for this workspace.');
    err.status = gate.statusCode;
    err.upgradeRequired = true;
    err.upgradePrompt = gate.upgradePrompt;
    throw err;
  }

  const [ctx, connectionsRes] = await Promise.all([
    loadTenantStrategyContextDb(db, orgId),
    db
      .from('integration_connections')
      .select('provider_key, status, account_label')
      .eq('organization_id', orgId),
  ]);

  const connectedProviders = (connectionsRes.data || [])
    .filter((c: any) => c.status === 'connected')
    .map((c: any) => c.provider_key);

  const client = textClient || createOpenAiTextClient();

  const systemInstruction = `You are Paddy AI, DSP CRM's Automation Copilot.
Convert the workspace user's plain-English automation goal into a structured, safe, executable workflow JSON.

STRICT RULES:
1. NEVER invent unsupported triggers, actions, or step types.
2. Only use triggers from: ${AUTOMATION_TRIGGER_CATALOG.map((t) => t.key).join(', ')}.
3. Only use step types: "condition", "delay", "action", "approval", "paddy_decision", "paddy_generate".
4. Only use actionKey values: ${AUTOMATION_ACTION_CATALOG.filter((a) => a.kind === 'action').map((a) => a.key).join(', ')}.
5. Never expose or invent credentials, API keys, or cross-tenant data.
6. Whenever an outbound customer message (send_email or send_whatsapp) uses AI-generated content or is customer-facing, recommend/include an "approval" step BEFORE dispatch unless the user explicitly requested fully automatic sending with approved templates.
7. If the user's request is ambiguous on a critical detail (e.g., missing delay length, target stage, or channel choice), still return a sensible editable draft AND set status="needs_clarification" with 1-3 concise clarifyingQuestions. Otherwise set status="ready".

Return valid JSON matching this exact structure:
{
  "status": "ready" | "needs_clarification",
  "name": "Short workflow name",
  "description": "1-2 sentence explanation of what it automates",
  "category": "lead_management" | "marketing" | "client_operations" | "finance",
  "summary": "Plain-English step-by-step summary",
  "clarifyingQuestions": ["string"],
  "warnings": ["string"],
  "definition": {
    "triggerEvent": "lead.created",
    "triggerFilters": [],
    "scheduleConfig": null,
    "steps": [
      {
        "id": "step_1",
        "type": "paddy_decision" | "paddy_generate" | "condition" | "delay" | "approval" | "action",
        "label": "Human readable step name",
        ...
      }
    ]
  }
}`;

  const userPrompt = `Workspace context:
- Business: ${ctx.brandProfile.businessName || ctx.organization?.name || 'Workspace'}
- Industry: ${ctx.brandProfile.industry || ctx.organization?.industry || 'General'}
- Tone: ${ctx.brandProfile.toneOfVoice || 'Professional and helpful'}
- Products/Services: ${ctx.brandProfile.productsServices.map((p) => p.name).join(', ') || 'Not specified'}
- Connected Providers: ${connectedProviders.join(', ') || 'None confirmed'}

User request:
${trimmed}
${answers && Object.keys(answers).length > 0 ? `\nClarification answers:\n${sanitizeForPrompt(answers, 1500)}` : ''}`;

  const result = await client.generateJson({ systemInstruction, prompt: userPrompt });
  await incrementUsageCounterLive(db, orgId, {
    aiRequests: 1,
    aiTokens: result.totalTokens || 0,
  });

  const raw = result.data || {};
  const rawDef = raw.definition && typeof raw.definition === 'object' ? raw.definition : {};
  rawDef.metadata = {
    ...(rawDef.metadata || {}),
    generatedByPaddy: true,
    copilotSummary: String(raw.summary || '').slice(0, 400),
  };

  const validation = validateAutomationDefinition(rawDef, { requireSteps: true });
  const warnings = Array.isArray(raw.warnings)
    ? raw.warnings.map((w: any) => String(w)).filter(Boolean)
    : [];

  for (const reqInt of validation.requiredIntegrations) {
    if (reqInt === 'whatsapp_business' && !connectedProviders.includes('whatsapp_business')) {
      warnings.push('This workflow sends WhatsApp messages, which requires an active WhatsApp Business connection.');
    }
  }
  if (!validation.valid) {
    warnings.push(...validation.errors);
  }

  await recordAuditLogDb(db, {
    organizationId: orgId,
    actorUserId: user.id,
    actorName: user.fullName,
    action: 'PADDY_AUTOMATION_DRAFTED',
    entityType: 'workflows',
    entityId: orgId,
    details: `Paddy Copilot drafted workflow "${String(raw.name || 'Untitled')}" (${result.modelUsed}).`,
  });

  return {
    status: raw.status === 'needs_clarification' ? 'needs_clarification' : 'ready',
    name: String(raw.name || 'Paddy Draft Workflow').trim().slice(0, 120),
    description: String(raw.description || raw.summary || '').trim().slice(0, 500),
    category: ['lead_management', 'marketing', 'client_operations', 'finance'].includes(raw.category)
      ? raw.category
      : 'lead_management',
    summary: String(raw.summary || validation.normalized.actionSummary || '').trim().slice(0, 500),
    clarifyingQuestions: Array.isArray(raw.clarifyingQuestions)
      ? raw.clarifyingQuestions.map((q: any) => String(q)).filter(Boolean).slice(0, 4)
      : [],
    warnings: Array.from(new Set(warnings)),
    requiredIntegrations: validation.requiredIntegrations,
    definition: validation.normalized,
    modelUsed: result.modelUsed,
  };
}

export async function runPaddyDecisionStep(params: {
  db: SupabaseClient;
  orgId: string;
  instruction: string;
  allowedDecisions: string[];
  defaultDecision: string;
  context: Record<string, any>;
  dryRun?: boolean;
  textClient?: OpenAiTextClient;
}): Promise<{
  decision: string;
  confidence: number;
  reason: string;
  suggestedNextAction: string;
  recommendedTags: string[];
  recommendedPriority: 'low' | 'medium' | 'high';
  modelUsed: string;
}> {
  const { db, orgId, instruction, allowedDecisions, defaultDecision, context, dryRun, textClient } = params;
  const normalizedAllowed = allowedDecisions.length > 0 ? allowedDecisions : ['high_priority', 'standard_follow_up'];

  const gate = await checkMutationAllowedAndQuotaLive(db, orgId, 'ai_requests', 1);
  if (!gate.allowed) {
    throw new Error(gate.reason || 'AI request quota exceeded during Paddy decision step.');
  }

  const strategyCtx = await loadTenantStrategyContextDb(db, orgId);
  const client = textClient || createOpenAiTextClient();

  const systemInstruction = `You are Paddy AI executing an automated CRM workflow decision step for "${strategyCtx.brandProfile.businessName || strategyCtx.organization?.name || 'Workspace'}".
Choose exactly ONE decision from the allowedDecisions list based strictly on the workspace context and CRM trigger event data.
Return valid JSON only:
{
  "decision": "<one value from allowedDecisions>",
  "confidence": 0.0-1.0,
  "reason": "1-2 sentence explanation grounded in the input data",
  "suggestedNextAction": "Concrete recommended next step",
  "recommendedTags": ["tag1"],
  "recommendedPriority": "low" | "medium" | "high"
}`;

  const prompt = `Instruction: ${instruction}
Allowed decisions: ${JSON.stringify(normalizedAllowed)}
Fallback default decision: ${defaultDecision}
Mode: ${dryRun ? 'dry_run_simulation' : 'live_execution'}

Brand products/services: ${strategyCtx.brandProfile.productsServices.map((p) => p.name).join(', ') || 'General'}
Trigger & workflow context:
${sanitizeForPrompt(context.trigger || context, 3500)}`;

  const res = await client.generateJson({ systemInstruction, prompt });
  await incrementUsageCounterLive(db, orgId, {
    aiRequests: 1,
    aiTokens: res.totalTokens || 0,
  });

  const data = res.data || {};
  const rawDecision = String(data.decision || '').trim();
  const matchedDecision =
    normalizedAllowed.find((d) => d.toLowerCase() === rawDecision.toLowerCase()) ||
    defaultDecision ||
    normalizedAllowed[0];

  const confidenceNum = Number(data.confidence);
  const confidence = Number.isFinite(confidenceNum)
    ? Math.max(0, Math.min(1, Number(confidenceNum.toFixed(2))))
    : 0.75;

  const priority = ['low', 'medium', 'high'].includes(data.recommendedPriority)
    ? data.recommendedPriority
    : 'medium';

  return {
    decision: matchedDecision,
    confidence,
    reason: String(data.reason || 'Evaluated against workspace CRM context.').slice(0, 500),
    suggestedNextAction: String(data.suggestedNextAction || 'Proceed to next workflow step.').slice(0, 300),
    recommendedTags: Array.isArray(data.recommendedTags)
      ? data.recommendedTags.map((t: any) => String(t).slice(0, 40)).slice(0, 5)
      : [],
    recommendedPriority: priority,
    modelUsed: res.modelUsed,
  };
}

export async function runPaddyGenerateStep(params: {
  db: SupabaseClient;
  orgId: string;
  outputFormat: 'email' | 'whatsapp' | 'task_summary' | 'internal_note';
  instruction: string;
  tone?: string;
  useBrandContext?: boolean;
  context: Record<string, any>;
  textClient?: OpenAiTextClient;
}): Promise<{
  subject: string;
  body: string;
  bodyHtml: string;
  modelUsed: string;
}> {
  const { db, orgId, outputFormat, instruction, tone, useBrandContext = true, context, textClient } = params;

  const gate = await checkMutationAllowedAndQuotaLive(db, orgId, 'ai_requests', 1);
  if (!gate.allowed) {
    throw new Error(gate.reason || 'AI request quota exceeded during Paddy content generation step.');
  }

  const strategyCtx = useBrandContext ? await loadTenantStrategyContextDb(db, orgId) : null;
  const client = textClient || createOpenAiTextClient();

  const systemInstruction = `You are Paddy AI generating ${outputFormat} content for a DSP CRM workflow.
Stay 100% faithful to verified brand facts, products, and CRM event details. Never invent fake prices, discounts, or policies.
Return valid JSON only:
{
  "subject": "Concise subject or title (<= 120 chars)",
  "body": "Plain text message body ready for ${outputFormat}",
  "bodyHtml": "Clean semantic HTML paragraph markup if format is email, otherwise same as body"
}`;

  const prompt = `Output format: ${outputFormat}
Tone: ${tone || strategyCtx?.brandProfile.toneOfVoice || 'Professional, warm, and clear'}
Instruction: ${instruction}
${
  strategyCtx
    ? `Organization: ${strategyCtx.brandProfile.businessName || strategyCtx.organization?.name}
USPs: ${strategyCtx.brandProfile.usps.join('; ') || 'Not listed'}
Knowledge excerpts: ${strategyCtx.knowledgeDocs.slice(0, 3).map((d) => `${d.title}: ${d.content.slice(0, 220)}`).join(' | ') || 'None'}`
    : ''
}
CRM Trigger Context:
${sanitizeForPrompt(context.trigger || context, 2500)}`;

  const res = await client.generateJson({ systemInstruction, prompt });
  await incrementUsageCounterLive(db, orgId, {
    aiRequests: 1,
    aiTokens: res.totalTokens || 0,
  });

  const data = res.data || {};
  const body = String(data.body || '').trim();
  const subject = String(data.subject || 'Follow-up from our team').trim().slice(0, 160);
  const bodyHtml = String(
    data.bodyHtml ||
      (body
        ? body
            .split(/\n{2,}/)
            .map((p: string) => `<p>${p.replace(/</g, '&lt;').replace(/>/g, '&gt;')}</p>`)
            .join('')
        : '<p>Thank you for connecting with us.</p>')
  );

  return {
    subject,
    body: body || 'Thank you for connecting with us.',
    bodyHtml,
    modelUsed: res.modelUsed,
  };
}

export async function explainAutomationExecutionWithPaddy(params: {
  db: SupabaseClient;
  orgId: string;
  execution: any;
  steps: any[];
  actionLogs: any[];
  workflowName: string;
  textClient?: OpenAiTextClient;
}): Promise<{
  summary: string;
  rootCause: string;
  remediationSteps: string[];
  safeToRetry: boolean;
  modelUsed: string;
}> {
  const { db, orgId, execution, steps, actionLogs, workflowName, textClient } = params;

  const gate = await checkMutationAllowedAndQuotaLive(db, orgId, 'ai_requests', 1);
  if (!gate.allowed) {
    const err: any = new Error(gate.reason || 'AI request quota exceeded.');
    err.status = gate.statusCode;
    err.upgradeRequired = true;
    err.upgradePrompt = gate.upgradePrompt;
    throw err;
  }

  const client = textClient || createOpenAiTextClient();

  const systemInstruction = `You are Paddy AI, troubleshooting a DSP CRM workflow execution trace.
Explain clearly in plain business + operational language why the execution is in its current state (succeeded, waiting, or failed), whether it is safe to retry, and concrete remediation steps.
Return valid JSON:
{
  "summary": "1-2 sentence overview",
  "rootCause": "Clear explanation of what happened or failed",
  "remediationSteps": ["Actionable step 1", "Actionable step 2"],
  "safeToRetry": true | false
}`;

  const prompt = `Workflow: ${workflowName}
Execution status: ${execution.status}
Trigger event: ${execution.trigger_event || execution.triggerEvent}
Error message: ${execution.error_message || execution.errorMessage || 'None'}
Steps trace: ${sanitizeForPrompt(
    steps.map((s) => ({
      stepId: s.step_id || s.stepId,
      type: s.step_type || s.stepType,
      label: s.step_label || s.stepLabel,
      status: s.status,
      error: s.error_message || s.errorMessage,
    })),
    2500
  )}
Action logs: ${sanitizeForPrompt(
    actionLogs.map((a) => ({
      actionType: a.action_type || a.actionType,
      status: a.status,
      error: a.error_message || a.errorMessage,
    })),
    1500
  )}`;

  const res = await client.generateJson({ systemInstruction, prompt });
  await incrementUsageCounterLive(db, orgId, {
    aiRequests: 1,
    aiTokens: res.totalTokens || 0,
  });

  const data = res.data || {};
  return {
    summary: String(data.summary || 'Execution trace reviewed by Paddy AI.'),
    rootCause: String(data.rootCause || execution.error_message || 'No blocking error reported.'),
    remediationSteps: Array.isArray(data.remediationSteps)
      ? data.remediationSteps.map((r: any) => String(r)).slice(0, 5)
      : [],
    safeToRetry: Boolean(data.safeToRetry),
    modelUsed: res.modelUsed,
  };
}

export async function suggestAutomationsForOrg(params: {
  db: SupabaseClient;
  orgId: string;
  textClient?: OpenAiTextClient;
}): Promise<
  Array<{
    title: string;
    reason: string;
    prompt: string;
    triggerEvent: string;
    category: 'lead_management' | 'marketing' | 'client_operations' | 'finance';
  }>
> {
  const { db, orgId, textClient } = params;
  const gate = await checkMutationAllowedAndQuotaLive(db, orgId, 'ai_requests', 1);
  if (!gate.allowed) {
    const err: any = new Error(gate.reason || 'AI request quota exceeded.');
    err.status = gate.statusCode;
    throw err;
  }

  const [ctx, existingRes] = await Promise.all([
    loadTenantStrategyContextDb(db, orgId),
    db.from('workflows').select('name, trigger_event, is_active').eq('organization_id', orgId).limit(20),
  ]);

  const client = textClient || createOpenAiTextClient();
  const systemInstruction = `You are Paddy AI recommending 3 practical, high-impact CRM automations tailored to this organization's pipeline and current workflows.
Only reference supported triggers: ${AUTOMATION_TRIGGER_CATALOG.map((t) => t.key).join(', ')}.
Return valid JSON:
{
  "recommendations": [
    {
      "title": "Short title",
      "reason": "Why this matters for this workspace",
      "prompt": "Natural-language prompt the user can send directly to Paddy Copilot to build it",
      "triggerEvent": "lead.created",
      "category": "lead_management" | "marketing" | "client_operations" | "finance"
    }
  ]
}`;

  const prompt = `Organization: ${ctx.brandProfile.businessName || ctx.organization?.name}
Industry: ${ctx.brandProfile.industry || 'General'}
CRM Opportunities: ${ctx.crmOutcomeSummary.totalOpportunities} total, ${ctx.crmOutcomeSummary.qualifiedLeads} qualified, ${ctx.crmOutcomeSummary.wonDeals} won
Existing workflows: ${sanitizeForPrompt(existingRes.data || [], 1200)}`;

  const res = await client.generateJson({ systemInstruction, prompt });
  await incrementUsageCounterLive(db, orgId, {
    aiRequests: 1,
    aiTokens: res.totalTokens || 0,
  });

  const validTriggers = new Set(AUTOMATION_TRIGGER_CATALOG.map((t) => t.key));
  const recs = Array.isArray(res.data?.recommendations) ? res.data.recommendations : [];
  return recs.slice(0, 4).map((r: any) => ({
    title: String(r.title || 'Recommended Workflow').slice(0, 120),
    reason: String(r.reason || '').slice(0, 300),
    prompt: String(r.prompt || r.title || '').slice(0, 400),
    triggerEvent: validTriggers.has(r.triggerEvent) ? String(r.triggerEvent) : 'lead.created',
    category: ['lead_management', 'marketing', 'client_operations', 'finance'].includes(r.category)
      ? r.category
      : 'lead_management',
  }));
}
