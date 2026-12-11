import { GoogleGenAI, Type } from '@google/genai';
import { dbStore, logAudit } from './dataStore.ts';
import type { Organization, UserProfile, AiExecutionLog } from '../src/types/dspSmart.ts';

const GEMINI_MODEL = 'gemini-4-hydrogen';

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
  user: UserProfile;
  organization: Organization;
  agentKey: string;
  prompt: string;
}

export async function runAiOrchestrator(input: AiOrchestrationInput): Promise<AiExecutionLog> {
  const { user, organization, agentKey, prompt } = input;

  // Build strictly tenant-isolated context (NEVER mix records from other organizations!)
  const orgLeads = dbStore.opportunities.filter((o) => o.organizationId === organization.id);
  const orgCampaigns = dbStore.campaigns.filter((c) => c.organizationId === organization.id);
  const orgAds = dbStore.adCampaigns.filter((a) => a.organizationId === organization.id);
  const orgProgrammatic = dbStore.programmaticCampaigns.filter((p) => p.organizationId === organization.id);
  const orgTasks = dbStore.tasksAndApprovals.filter((t) => t.organizationId === organization.id);
  const orgFinance = dbStore.financeTransactions.filter((f) => f.organizationId === organization.id);
  const eligibleInventorySummary = dbStore.publisherProperties
    .filter((p) => p.eligibility === 'eligible')
    .map((p) => ({ domain: p.domainOrBundle, market: p.marketCountry, formats: p.supportedFormats }));

  const contextSnapshot = {
    organizationName: organization.name,
    industry: organization.industry,
    commercialModel: organization.commercialModel,
    autonomyMode: organization.autonomyMode,
    currency: organization.currency,
    openOpportunitiesCount: orgLeads.length,
    opportunitiesSample: orgLeads.slice(0, 8).map((l) => ({
      contact: l.contactName,
      title: l.title,
      stage: l.stageName,
      score: l.leadScore,
      nextAction: l.nextAction,
      estimatedValue: l.estimatedValueMinor / 100,
    })),
    campaignsCount: orgCampaigns.length,
    campaigns: orgCampaigns.slice(0, 5).map((c) => ({ name: c.name, channel: c.channel, status: c.status, sent: c.sentCount })),
    adCampaigns: orgAds.map((a) => ({ name: a.campaignName, platform: a.platform, spend: a.reportedSpendMinor / 100, status: a.status })),
    programmaticCampaigns: orgProgrammatic.map((p) => ({
      name: p.name,
      supplyRoute: p.supplyRoute,
      biddingStrategy: p.biddingStrategy,
      budgetCeiling: p.budgetCeilingMinor / 100,
      spent: p.spentMinor / 100,
      impressions: p.impressionsDelivered,
      conversions: p.trackedConversions,
      status: p.status,
    })),
    verifiedEligiblePublishersSample: eligibleInventorySummary,
    pendingTasksAndApprovals: orgTasks.filter((t) => t.status === 'pending').map((t) => t.title),
    verifiedRevenueMajor: orgFinance.filter((f) => f.status === 'verified').reduce((s, f) => s + f.amountMinor, 0) / 100,
  };

  const agentInfo = AI_AGENTS.find((a) => a.key === agentKey) || AI_AGENTS[0];

  const systemInstruction = `You are the DSP SMART ${agentInfo.name} operating strictly inside the "${organization.name}" workspace (${organization.industry}).
You MUST NEVER invent metrics, reach figures, or publisher inventory not present in the provided workspace snapshot, and NEVER reference data outside this workspace.
Do not infer sensitive personal attributes or claim live auction bidding happens via LLM. AI prepares strategy and prevalidated policy proposals only.
Respect the workspace autonomy policy ("${organization.autonomyMode}").
If the user asks to launch an ad or programmatic campaign, change ad budgets, approve supply partners, send bulk unapproved marketing, issue a refund, or modify access permissions, you must mark requiresApproval = true and specify the toolName so a human approval item is created.
Return structured JSON matching the response schema.`;

  const geminiKey = process.env.GEMINI_API_KEY?.trim();
  const openaiKey = process.env.OPENAI_API_KEY?.trim();

  if (!geminiKey && !openaiKey) {
    throw new Error(
      'No server-side AI provider key is configured. Add GEMINI_API_KEY or OPENAI_API_KEY in Settings > Secrets to enable live DSP AI Brain execution.'
    );
  }

  let parsedOutput: {
    analysis: string;
    recommendedActions: string[];
    proposesHighImpactTool: boolean;
    toolName?: string;
    toolDescription?: string;
  };
  let modelUsed = GEMINI_MODEL;

  if (geminiKey) {
    const ai = new GoogleGenAI({
      apiKey: geminiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });

    const response = await ai.models.generateContent({
      model: GEMINI_MODEL,
      contents: `Workspace Context JSON:\n${JSON.stringify(contextSnapshot, null, 2)}\n\nUser Request:\n${prompt}`,
      config: {
        systemInstruction,
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            analysis: {
              type: Type.STRING,
              description: 'Concise, grounded operational answer based strictly on workspace context.',
            },
            recommendedActions: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
              description: 'Concrete, prioritized next steps for the team.',
            },
            proposesHighImpactTool: {
              type: Type.BOOLEAN,
              description: 'True if request involves launching ads, increasing budgets, bulk sending, refunds, or deleting data.',
            },
            toolName: {
              type: Type.STRING,
              description: 'Optional proposed tool identifier such as create_ad_proposal, draft_campaign, or create_follow_up_task.',
            },
            toolDescription: {
              type: Type.STRING,
              description: 'Human-readable summary of proposed tool action.',
            },
          },
          required: ['analysis', 'recommendedActions', 'proposesHighImpactTool'],
        },
      },
    });

    const rawText = (response.text ?? '{}').trim();
    parsedOutput = JSON.parse(rawText);
  } else {
    modelUsed = 'gpt-4o-mini';
    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${openaiKey}`,
      },
      body: JSON.stringify({
        model: modelUsed,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: systemInstruction },
          {
            role: 'user',
            content: `Workspace Context JSON:\n${JSON.stringify(contextSnapshot)}\n\nUser Request:\n${prompt}\n\nRespond as JSON with keys: analysis, recommendedActions (string[]), proposesHighImpactTool (boolean), toolName (string), toolDescription (string).`,
          },
        ],
      }),
    });
    if (!res.ok) {
      const errBody = await res.text();
      throw new Error(`OpenAI API error (${res.status}): ${errBody}`);
    }
    const json: any = await res.json();
    parsedOutput = JSON.parse(json.choices?.[0]?.message?.content || '{}');
  }

  const requiresApproval =
    Boolean(parsedOutput.proposesHighImpactTool) ||
    agentInfo.approvalGated ||
    organization.autonomyMode === 'suggest_only' ||
    organization.autonomyMode === 'draft_and_approve';

  const executionId = `ai-${Date.now()}`;
  const formattedText = [
    parsedOutput.analysis,
    ...(parsedOutput.recommendedActions?.length
      ? ['', 'Recommended next steps:', ...parsedOutput.recommendedActions.map((a, i) => `${i + 1}. ${a}`)]
      : []),
  ].join('\n');

  const logEntry: AiExecutionLog = {
    id: executionId,
    organizationId: organization.id,
    userId: user.id,
    userName: user.fullName,
    agentKey: agentInfo.key,
    promptSummary: prompt.slice(0, 140),
    responseText: formattedText,
    proposedAction: parsedOutput.toolName
      ? {
          toolName: parsedOutput.toolName,
          description: parsedOutput.toolDescription || parsedOutput.toolName,
          requiresApproval,
          payload: { agentKey: agentInfo.key, organizationId: organization.id },
        }
      : undefined,
    approvalStatus: parsedOutput.toolName
      ? requiresApproval
        ? 'pending'
        : 'executed'
      : 'not_required',
    modelUsed,
    createdAt: new Date().toISOString(),
  };

  dbStore.aiExecutions.unshift(logEntry);

  // If high-impact or approval gated, create an approval queue item in Tasks & Approvals
  if (parsedOutput.toolName && requiresApproval) {
    dbStore.tasksAndApprovals.unshift({
      id: `ta-ai-${Date.now()}`,
      organizationId: organization.id,
      organizationName: organization.name,
      itemKind: 'approval',
      category: 'AI Brain Proposal',
      title: `AI Proposal: ${parsedOutput.toolDescription || parsedOutput.toolName}`,
      description: `Proposed by ${agentInfo.name} on prompt "${prompt.slice(0, 80)}"`,
      assignedToName: user.fullName,
      dueLabel: 'Awaiting review',
      priority: 'high',
      status: 'pending',
      createdAt: new Date().toISOString(),
    });
  }

  logAudit(
    organization.id,
    user.fullName,
    'AI_ORCHESTRATION',
    'ai_tool_executions',
    `Executed ${agentInfo.name} (${modelUsed})`,
    executionId
  );

  return logEntry;
}
