export type ContentErrorCategory =
  | 'permission'
  | 'quota'
  | 'ai_provider'
  | 'storage'
  | 'validation'
  | 'server';

export interface FormattedContentError {
  category: ContentErrorCategory;
  title: string;
  message: string;
  retryable: boolean;
  stage?: string;
  code?: string;
  diagnosticId?: string;
}

const GENERIC_UNHELPFUL_MESSAGES = new Set([
  'content cannot be generated.',
  'content cannot be generated',
  'internal server error',
  'internal server error.',
  'request failed',
]);

function pickSafeString(val: unknown): string | undefined {
  if (typeof val !== 'string') return undefined;
  const trimmed = val.trim();
  return trimmed.length > 0 ? trimmed.slice(0, 400) : undefined;
}

export function formatContentStudioError(
  err: any,
  context: 'image' | 'carousel' | 'text' | 'upload' | 'general' = 'general'
): FormattedContentError {
  const payload = (err && typeof err === 'object' ? err.payload : null) || {};
  const status = Number(err?.status ?? payload?.status ?? 0);
  const rawCategory = pickSafeString(payload?.errorCategory);
  const stage = pickSafeString(payload?.stage);
  const code = pickSafeString(payload?.code);
  const diagnosticId = pickSafeString(payload?.diagnosticId);
  const rawMessage =
    pickSafeString(payload?.error) ||
    pickSafeString(err?.message) ||
    '';

  const isStorage =
    rawCategory === 'storage' ||
    stage === 'r2_upload' ||
    stage === 'r2_upload_and_asset_record' ||
    Boolean(code && code.startsWith('R2_')) ||
    /cloudflare r2|media storage|r2 storage|putobject/i.test(rawMessage);

  const isQuota =
    !isStorage &&
    (rawCategory === 'quota' ||
      Boolean(err?.upgradeRequired || payload?.upgradeRequired) ||
      status === 402 ||
      status === 429 ||
      /quota|usage limit|upgrade required|credits/i.test(rawMessage));

  const isPermission =
    !isStorage &&
    !isQuota &&
    (rawCategory === 'permission' || status === 401 || status === 403);

  const isAiProvider =
    !isStorage &&
    !isQuota &&
    !isPermission &&
    (rawCategory === 'ai_provider' ||
      stage === 'openai_image_generation' ||
      /openai|ai image generation|model.*unavailable/i.test(rawMessage));

  const isValidation =
    !isStorage &&
    !isQuota &&
    !isPermission &&
    !isAiProvider &&
    (rawCategory === 'validation' ||
      status === 400 ||
      status === 413 ||
      status === 415 ||
      status === 422);

  const normalizedLower = rawMessage.trim().toLowerCase();
  const hasUsefulMessage =
    rawMessage.length > 0 && !GENERIC_UNHELPFUL_MESSAGES.has(normalizedLower);

  const draftSafetyNote =
    context === 'image' || context === 'carousel'
      ? ' Your existing post text and draft are saved.'
      : '';

  if (isStorage) {
    return {
      category: 'storage',
      title: 'Media storage error',
      message: hasUsefulMessage
        ? rawMessage
        : `The file could not be saved to Cloudflare R2 media storage.${draftSafetyNote} Retry in a moment or upload manually.`,
      retryable: payload?.retryable !== false,
      stage,
      code,
      diagnosticId,
    };
  }

  if (isQuota) {
    return {
      category: 'quota',
      title: 'Usage limit reached',
      message: hasUsefulMessage
        ? rawMessage
        : 'Your workspace has reached its current plan allowance for this action. Check billing or try again after your quota resets.',
      retryable: status === 429,
      stage,
      code,
      diagnosticId,
    };
  }

  if (isPermission) {
    return {
      category: 'permission',
      title: status === 401 ? 'Sign-in required' : 'Permission denied',
      message: hasUsefulMessage
        ? rawMessage
        : 'You do not have permission to perform this action in the selected workspace.',
      retryable: false,
      stage,
      code,
      diagnosticId,
    };
  }

  if (isAiProvider) {
    return {
      category: 'ai_provider',
      title: 'AI generation service error',
      message: hasUsefulMessage
        ? rawMessage
        : `The AI generation service is temporarily unavailable.${draftSafetyNote} Please try again.`,
      retryable: true,
      stage,
      code,
      diagnosticId,
    };
  }

  if (isValidation) {
    return {
      category: 'validation',
      title: 'Action could not be completed',
      message: hasUsefulMessage
        ? rawMessage
        : 'Check your post details and selected options, then try again.',
      retryable: false,
      stage,
      code,
      diagnosticId,
    };
  }

  const fallbackByContext: Record<typeof context, string> = {
    image: `Image generation failed due to a server error.${draftSafetyNote} Please retry.`,
    carousel: `Carousel image generation failed due to a server error.${draftSafetyNote} Completed slides remain in your library.`,
    text: 'Paddy AI could not generate your text right now. Please try again.',
    upload: 'Media upload failed. Check your file and try again.',
    general: 'The request failed unexpectedly. Please try again.',
  };

  return {
    category: 'server',
    title: 'Generation failed',
    message: hasUsefulMessage ? rawMessage : fallbackByContext[context],
    retryable: payload?.retryable !== false,
    stage,
    code,
    diagnosticId,
  };
}
