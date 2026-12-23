import { normalizeEnvValue } from './dataStore.ts';

export const DEFAULT_OPENAI_TEXT_MODEL = 'gpt-4o-mini';
export const DEFAULT_PADDY_TEXT_MODEL = 'gpt-4o';
export const DEFAULT_OPENAI_IMAGE_MODEL = 'gpt-image-2.6-flare';
export const DEFAULT_OPENAI_IMAGE_PRO_MODEL = 'gpt-image-2.6-sunburst';

const FALLBACK_ORCHESTRATOR_MODELS = ['gpt-4o-mini', 'gpt-4o', 'gpt-4.1-mini'] as const;
const FALLBACK_PADDY_MODELS = ['gpt-4o', 'gpt-4o-mini', 'gpt-4.1'] as const;

const INVALID_PLACEHOLDER_VALUES = new Set([
  'none',
  'null',
  'undefined',
  'changeme',
  'placeholder',
  'default',
  'auto',
  'openai',
]);

const warnedInvalidModels = new Set<string>();

function warnOnce(key: string, message: string): void {
  if (process.env.NODE_ENV === 'test') return;
  if (warnedInvalidModels.has(key)) return;
  warnedInvalidModels.add(key);
  console.warn(message);
}

export function validateOpenAiChatModel(rawCandidate: string | undefined | null): {
  valid: boolean;
  normalized: string;
  reason?: string;
} {
  const normalized = normalizeEnvValue(rawCandidate);
  if (!normalized) {
    return { valid: false, normalized: '', reason: 'Model name is empty.' };
  }
  const lower = normalized.toLowerCase();

  if (INVALID_PLACEHOLDER_VALUES.has(lower)) {
    return { valid: false, normalized, reason: `Placeholder model "${normalized}" is not valid.` };
  }
  if (!/^[a-z0-9][a-z0-9._:-]{1,99}$/i.test(normalized)) {
    return {
      valid: false,
      normalized,
      reason: `Configured model "${normalized}" contains invalid characters or whitespace.`,
    };
  }
  if (/^gpt-(?:[6-9]|\d{2,})(?:[.-]|$)/i.test(lower)) {
    return {
      valid: false,
      normalized,
      reason: `Model "${normalized}" does not exist as a supported OpenAI chat model.`,
    };
  }
  if (/^(gemini|claude|llama|mistral|grok|deepseek|qwen)-?/i.test(lower)) {
    return {
      valid: false,
      normalized,
      reason: `Non-OpenAI model "${normalized}" cannot be sent to OpenAI Chat Completions.`,
    };
  }
  if (
    /^(gpt-image|dall-e|whisper|tts-|text-embedding|omni-moderation|sora)/i.test(lower) ||
    /(transcribe|tts|realtime|audio-preview)$/i.test(lower)
  ) {
    return {
      valid: false,
      normalized,
      reason: `Model "${normalized}" is not a Chat Completions text model.`,
    };
  }
  if (
    !/^(gpt-|o[1-9]|chatgpt-)/i.test(lower)
  ) {
    return {
      valid: false,
      normalized,
      reason: `Unrecognized OpenAI chat model prefix "${normalized}".`,
    };
  }

  return { valid: true, normalized };
}

export function validateOpenAiImageModel(rawCandidate: string | undefined | null): {
  valid: boolean;
  normalized: string;
  reason?: string;
} {
  const normalized = normalizeEnvValue(rawCandidate);
  if (!normalized) return { valid: false, normalized: '', reason: 'Image model is empty.' };
  if (!/^[a-z0-9][a-z0-9._:-]{1,99}$/i.test(normalized)) {
    return { valid: false, normalized, reason: `Invalid image model identifier "${normalized}".` };
  }
  if (/^(gemini|imagen|dall-e-1)/i.test(normalized)) {
    return { valid: false, normalized, reason: `Unsupported image model "${normalized}".` };
  }
  return { valid: true, normalized };
}

export interface ResolvedModelConfig {
  model: string;
  candidates: string[];
  rejectedInputs: Array<{ envKey: string; value: string; reason: string }>;
  warning?: string;
}

function buildChatModelResolution(
  entries: Array<{ envKey: string; rawValue: string | undefined }>,
  defaultChain: readonly string[]
): ResolvedModelConfig {
  const validFromEnv: string[] = [];
  const rejectedInputs: Array<{ envKey: string; value: string; reason: string }> = [];

  for (const entry of entries) {
    const raw = normalizeEnvValue(entry.rawValue);
    if (!raw) continue;
    const check = validateOpenAiChatModel(raw);
    if (check.valid) {
      if (!validFromEnv.includes(check.normalized)) {
        validFromEnv.push(check.normalized);
      }
    } else {
      const reason = check.reason || `Invalid model "${raw}".`;
      rejectedInputs.push({ envKey: entry.envKey, value: raw, reason });
      warnOnce(
        `${entry.envKey}:${raw}`,
        `[OpenAI Config] Ignoring invalid ${entry.envKey}="${raw}" (${reason}). Falling back to ${defaultChain[0]}.`
      );
    }
  }

  const candidates = Array.from(new Set([...validFromEnv, ...defaultChain]));
  const model = candidates[0] || defaultChain[0];
  const warning =
    rejectedInputs.length > 0
      ? `Invalid model configuration overridden (${rejectedInputs
          .map((r) => `${r.envKey}="${r.value}"`)
          .join(', ')}); using "${model}".`
      : undefined;

  return { model, candidates, rejectedInputs, warning };
}

export function resolveOrchestratorTextModelConfig(): ResolvedModelConfig {
  return buildChatModelResolution(
    [{ envKey: 'OPENAI_MODEL', rawValue: process.env.OPENAI_MODEL }],
    FALLBACK_ORCHESTRATOR_MODELS
  );
}

export function resolvePaddyTextModelConfig(): ResolvedModelConfig {
  return buildChatModelResolution(
    [
      { envKey: 'OPENAI_PADDY_MODEL', rawValue: process.env.OPENAI_PADDY_MODEL },
      { envKey: 'OPENAI_MODEL', rawValue: process.env.OPENAI_MODEL },
    ],
    FALLBACK_PADDY_MODELS
  );
}

export function resolveOpenAiImageModelsConfig(): {
  standardModel: string;
  proModel: string;
  rejectedInputs: Array<{ envKey: string; value: string; reason: string }>;
} {
  const rejectedInputs: Array<{ envKey: string; value: string; reason: string }> = [];

  const stdRaw = normalizeEnvValue(process.env.OPENAI_IMAGE_MODEL);
  let standardModel = DEFAULT_OPENAI_IMAGE_MODEL;
  if (stdRaw) {
    const check = validateOpenAiImageModel(stdRaw);
    if (check.valid) standardModel = check.normalized;
    else rejectedInputs.push({ envKey: 'OPENAI_IMAGE_MODEL', value: stdRaw, reason: check.reason || 'Invalid image model' });
  }

  const proRaw = normalizeEnvValue(process.env.OPENAI_IMAGE_PRO_MODEL);
  let proModel = DEFAULT_OPENAI_IMAGE_PRO_MODEL;
  if (proRaw) {
    const check = validateOpenAiImageModel(proRaw);
    if (check.valid) proModel = check.normalized;
    else rejectedInputs.push({ envKey: 'OPENAI_IMAGE_PRO_MODEL', value: proRaw, reason: check.reason || 'Invalid pro image model' });
  }

  return { standardModel, proModel, rejectedInputs };
}

export function isModelNotFoundResponse(status: number, bodyText: string): boolean {
  if (status === 404) return true;
  const lower = bodyText.toLowerCase();
  return (
    lower.includes('model_not_found') ||
    (lower.includes('does not exist') && lower.includes('model')) ||
    lower.includes('do not have access to it')
  );
}

export function classifyOpenAiHttpError(status: number, rawBody: string, modelAttempted: string): Error & {
  status: number;
  code?: string;
} {
  let providerMessage = '';
  let providerCode = '';
  try {
    const parsed = JSON.parse(rawBody);
    providerMessage = String(parsed?.error?.message || '').trim();
    providerCode = String(parsed?.error?.code || '').trim();
  } catch {
    providerMessage = rawBody.trim().slice(0, 260);
  }

  let friendly = providerMessage || `OpenAI request failed (${status}).`;
  if (status === 401 || status === 403) {
    friendly = 'OpenAI authentication failed. Check that the server OPENAI_API_KEY is valid and active.';
  } else if (isModelNotFoundResponse(status, rawBody)) {
    friendly = `OpenAI model "${modelAttempted}" is unavailable for this API account (${providerCode || 'model_not_found'}).`;
  } else if (status === 429) {
    friendly = providerMessage
      ? `OpenAI rate or quota limit reached: ${providerMessage}`
      : 'OpenAI rate or quota limit reached. Try again shortly.';
  } else if (status >= 500) {
    friendly = `OpenAI service is temporarily unavailable (${status}). Try again shortly.`;
  }

  const err: any = new Error(friendly);
  err.status = status >= 400 && status < 600 ? status : 502;
  if (providerCode) err.code = providerCode;
  return err;
}

export async function callOpenAiChatWithFallback(params: {
  apiKey: string;
  modelCandidates: string[];
  messages: any[];
  tools?: any[];
  toolChoice?: any;
  responseFormat?: { type: string };
  maxCompletionTokens?: number;
  temperature?: number;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}): Promise<{
  json: any;
  modelUsed: string;
  fallbackTriggered: boolean;
  warnings: string[];
}> {
  const {
    apiKey,
    modelCandidates,
    messages,
    tools,
    toolChoice,
    responseFormat,
    maxCompletionTokens,
    temperature = 0.2,
    timeoutMs = 45_000,
    fetchImpl = fetch,
  } = params;

  const candidates = Array.from(new Set(modelCandidates.filter(Boolean)));
  if (candidates.length === 0) {
    candidates.push(DEFAULT_OPENAI_TEXT_MODEL);
  }

  const warnings: string[] = [];
  let lastError: (Error & { status?: number }) | null = null;

  for (let i = 0; i < candidates.length; i++) {
    const candidateModel = candidates[i];
    const bodyPayload: Record<string, any> = {
      model: candidateModel,
      messages,
      temperature,
    };
    if (Number.isFinite(Number(maxCompletionTokens)) && Number(maxCompletionTokens) > 0) {
      bodyPayload.max_tokens = Math.max(64, Math.floor(Number(maxCompletionTokens)));
    }
    if (tools && tools.length > 0) {
      bodyPayload.tools = tools;
      bodyPayload.tool_choice = toolChoice ?? 'auto';
    } else if (responseFormat) {
      bodyPayload.response_format = responseFormat;
    }

    let response: Response;
    try {
      response = await fetchImpl('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify(bodyPayload),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (fetchErr: any) {
      const isTimeout =
        fetchErr?.name === 'TimeoutError' ||
        fetchErr?.name === 'AbortError' ||
        String(fetchErr?.message || '').toLowerCase().includes('timed out');
      const wrapped: any = new Error(
        isTimeout
          ? 'OpenAI request timed out. Please try again.'
          : `Unable to reach OpenAI API: ${fetchErr?.message || 'network error'}`
      );
      wrapped.status = isTimeout ? 504 : 502;
      throw wrapped;
    }

    if (!response.ok) {
      const errBody = await response.text().catch(() => '');
      const isMissingModel = isModelNotFoundResponse(response.status, errBody);
      lastError = classifyOpenAiHttpError(response.status, errBody, candidateModel);

      if (isMissingModel && i < candidates.length - 1) {
        const msg = `Model "${candidateModel}" returned model_not_found; retried with "${candidates[i + 1]}".`;
        warnings.push(msg);
        warnOnce(`runtime:${candidateModel}`, `[OpenAI Fallback] ${msg}`);
        continue;
      }
      throw lastError;
    }

    const json: any = await response.json().catch(() => null);
    if (!json || typeof json !== 'object') {
      const parseErr: any = new Error('OpenAI returned a malformed JSON response.');
      parseErr.status = 502;
      throw parseErr;
    }

    return {
      json,
      modelUsed: String(json.model || candidateModel),
      fallbackTriggered: i > 0,
      warnings,
    };
  }

  throw lastError || new Error('OpenAI chat request failed.');
}
