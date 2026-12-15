import assert from 'node:assert/strict';
import test from 'node:test';
import {
  callOpenAiChatWithFallback,
  classifyOpenAiHttpError,
  resolveOpenAiImageModelsConfig,
  resolveOrchestratorTextModelConfig,
  resolvePaddyTextModelConfig,
  validateOpenAiChatModel,
} from '../server/openaiConfig.ts';
import { runAiOrchestrator } from '../server/aiOrchestrator.ts';
import type { Organization, UserProfile } from '../src/types/dspSmart.ts';

function withEnv(vars: Record<string, string | undefined>, fn: () => void | Promise<void>) {
  const previous: Record<string, string | undefined> = {};
  for (const key of Object.keys(vars)) {
    previous[key] = process.env[key];
    if (vars[key] === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = vars[key];
    }
  }
  const restore = () => {
    for (const key of Object.keys(vars)) {
      if (previous[key] === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = previous[key];
      }
    }
  };
  try {
    const res = fn();
    if (res && typeof (res as Promise<void>).then === 'function') {
      return (res as Promise<void>).finally(restore);
    }
    restore();
    return res;
  } catch (err) {
    restore();
    throw err;
  }
}

test('validateOpenAiChatModel rejects non-existent gpt-6+, non-chat models, placeholders, and whitespace', () => {
  assert.equal(validateOpenAiChatModel('gpt-6').valid, false);
  assert.equal(validateOpenAiChatModel('gpt-6-turbo').valid, false);
  assert.equal(validateOpenAiChatModel('gpt-7').valid, false);
  assert.equal(validateOpenAiChatModel('gpt-image-2.6-flare').valid, false);
  assert.equal(validateOpenAiChatModel('gemini-2.5-pro').valid, false);
  assert.equal(validateOpenAiChatModel('placeholder').valid, false);
  assert.equal(validateOpenAiChatModel('gpt-4o invalid').valid, false);

  assert.equal(validateOpenAiChatModel('gpt-4o').valid, true);
  assert.equal(validateOpenAiChatModel('gpt-4o-mini').valid, true);
  assert.equal(validateOpenAiChatModel('gpt-4.1').valid, true);
  assert.equal(validateOpenAiChatModel('o4-mini').valid, true);
});

test('resolveOrchestratorTextModelConfig & resolvePaddyTextModelConfig sanitize gpt-6 to safe fallbacks without warning leakage', () => {
  withEnv(
    {
      OPENAI_MODEL: 'gpt-6',
      OPENAI_PADDY_MODEL: 'gpt-6',
      OPENAI_IMAGE_MODEL: 'gpt-image-2.6-flare',
      OPENAI_IMAGE_PRO_MODEL: 'gpt-image-2.6-sunburst',
    },
    () => {
      const orchCfg = resolveOrchestratorTextModelConfig();
      assert.equal(orchCfg.model, 'gpt-4o-mini');
      assert.ok(!orchCfg.candidates.includes('gpt-6'));
      assert.equal(orchCfg.rejectedInputs.length, 1);
      assert.equal(orchCfg.rejectedInputs[0].envKey, 'OPENAI_MODEL');
      assert.equal(orchCfg.rejectedInputs[0].value, 'gpt-6');

      const paddyCfg = resolvePaddyTextModelConfig();
      assert.equal(paddyCfg.model, 'gpt-4o');
      assert.ok(!paddyCfg.candidates.includes('gpt-6'));
      assert.equal(paddyCfg.rejectedInputs.length, 2);

      const imgCfg = resolveOpenAiImageModelsConfig();
      assert.equal(imgCfg.standardModel, 'gpt-image-2.6-flare');
      assert.equal(imgCfg.proModel, 'gpt-image-2.6-sunburst');
    }
  );
});

test('callOpenAiChatWithFallback recovers automatically when first valid candidate returns HTTP 404 model_not_found', async () => {
  const attemptedModels: string[] = [];

  const mockFetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body || '{}'));
    attemptedModels.push(body.model);

    if (body.model === 'gpt-4.1-mini') {
      return new Response(
        JSON.stringify({
          error: {
            message: "The model 'gpt-4.1-mini' does not exist or you do not have access to it.",
            type: 'invalid_request_error',
            code: 'model_not_found',
          },
        }),
        { status: 404, headers: { 'Content-Type': 'application/json' } }
      );
    }

    return new Response(
      JSON.stringify({
        model: body.model,
        usage: { prompt_tokens: 120, completion_tokens: 60, total_tokens: 180 },
        choices: [
          {
            message: {
              content: JSON.stringify({
                analysis: 'Recovered using accessible fallback model.',
                recommendedActions: ['Review Q1 leads'],
                proposesHighImpactTool: false,
              }),
            },
          },
        ],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as typeof fetch;

  const result = await callOpenAiChatWithFallback({
    apiKey: 'sk-test-secret-key-do-not-leak',
    modelCandidates: ['gpt-4.1-mini', 'gpt-4o-mini', 'gpt-4o'],
    messages: [{ role: 'user', content: 'Analyze pipeline' }],
    fetchImpl: mockFetch,
  });

  assert.deepEqual(attemptedModels, ['gpt-4.1-mini', 'gpt-4o-mini']);
  assert.equal(result.modelUsed, 'gpt-4o-mini');
  assert.equal(result.fallbackTriggered, true);
  assert.equal(result.warnings.length, 1);
});

test('classifyOpenAiHttpError produces clear user-safe diagnostics without exposing credentials', () => {
  const err401 = classifyOpenAiHttpError(401, '{"error":{"message":"Incorrect API key provided: sk-12345"}}', 'gpt-4o');
  assert.equal(err401.status, 401);
  assert.ok(!err401.message.includes('sk-12345'));

  const err429 = classifyOpenAiHttpError(429, '{"error":{"message":"Quota exceeded"}}', 'gpt-4o-mini');
  assert.equal(err429.status, 429);
  assert.match(err429.message, /rate or quota/i);
});

test('runAiOrchestrator executes Business Intelligence analysis cleanly even if OPENAI_MODEL=gpt-6 and preserves empty-data honesty', async () => {
  await withEnv({ OPENAI_MODEL: 'gpt-6' }, async () => {
    const modelsSentToApi: string[] = [];
    let capturedPromptPayload = '';

    const mockFetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body || '{}'));
      modelsSentToApi.push(body.model);
      capturedPromptPayload = JSON.stringify(body.messages);

      return new Response(
        JSON.stringify({
          model: 'gpt-4o-mini',
          usage: { prompt_tokens: 210, completion_tokens: 95, total_tokens: 305 },
          choices: [
            {
              message: {
                content: JSON.stringify({
                  analysis:
                    'No ad campaigns or verified revenue records exist yet in this workspace. Track your first lead conversions before optimizing ROAS.',
                  recommendedActions: [
                    'Add your first qualified opportunity in DSP CRM.',
                    'Define a monthly revenue goal in Business Intelligence.',
                  ],
                  proposesHighImpactTool: false,
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    const testOrg: Organization = {
      id: 'org-non-uuid-demo',
      name: 'Empty Workspace Co',
      slug: 'empty-workspace-co',
      industry: 'Retail',
      organizationType: 'client',
      commercialModel: 'self_service',
      autonomyMode: 'draft_and_approve',
      status: 'active',
      currency: 'NGN',
      timezone: 'Africa/Lagos',
      monthlyValueMinor: 0,
      healthNote: 'Active workspace',
      healthState: 'Active',
      entitledModules: ['analytics', 'content', 'crm'],
      createdAt: '2026-01-01T00:00:00.000Z',
    };

    const testUser: UserProfile = {
      id: 'user-1',
      fullName: 'BI Operator',
      email: 'bi@example.test',
      avatarInitials: 'BO',
      isPlatformSuperAdmin: false,
    };

    const res = await runAiOrchestrator({
      supabase: null,
      user: testUser,
      scope: 'organization',
      organization: testOrg,
      agentKey: 'analytics_ops',
      prompt: 'Audit current funnel bottlenecks, verified revenue, and business goals.',
      apiKey: 'sk-mock-bi-key',
      fetchImpl: mockFetch,
    });

    assert.deepEqual(modelsSentToApi, ['gpt-4o-mini']);
    assert.ok(!modelsSentToApi.includes('gpt-6'));
    assert.equal(res.execution.modelUsed, 'gpt-4o-mini');
    assert.equal(res.execution.totalTokens, 305);
    assert.match(capturedPromptPayload, /No workspace records exist yet/);
    assert.match(res.execution.responseText, /No ad campaigns or verified revenue records exist yet/i);
  });
});
