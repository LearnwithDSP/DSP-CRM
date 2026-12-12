import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export function normalizeSupabaseEnvValue(raw?: string | null): string {
  let value = (raw || '').trim();
  if (
    value.length >= 2 &&
    ((value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'")))
  ) {
    value = value.slice(1, -1).trim();
  }
  return value;
}

const PLACEHOLDER_URL_PATTERNS = [
  'your-project-id',
  'your-project-ref',
  'your-dsp-smart-project',
  'example.supabase.co',
  'placeholder',
];

export function isValidSupabaseUrl(rawUrl?: string | null): boolean {
  const url = normalizeSupabaseEnvValue(rawUrl);
  if (!url) return false;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' || !parsed.hostname) return false;
  } catch {
    return false;
  }
  const lower = url.toLowerCase();
  return !PLACEHOLDER_URL_PATTERNS.some((p) => lower.includes(p));
}

export function isValidSupabaseKey(rawKey?: string | null): boolean {
  const key = normalizeSupabaseEnvValue(rawKey);
  if (!key || key.length < 20) return false;
  const lower = key.toLowerCase();
  if (
    lower.startsWith('your-') ||
    lower.startsWith('your_') ||
    key.startsWith('MY_') ||
    key.startsWith('<') ||
    key.endsWith('>') ||
    lower === 'changeme' ||
    lower.includes('your-anon-key') ||
    lower.includes('your-publishable-key') ||
    lower.includes('your-service-role') ||
    lower.includes('placeholder')
  ) {
    return false;
  }
  return true;
}

export function resolveSupabaseClientConfig(env: {
  VITE_SUPABASE_URL?: string;
  VITE_SUPABASE_ANON_KEY?: string;
  VITE_SUPABASE_PUBLISHABLE_KEY?: string;
}) {
  const url = normalizeSupabaseEnvValue(env.VITE_SUPABASE_URL);
  const anonKey =
    normalizeSupabaseEnvValue(env.VITE_SUPABASE_ANON_KEY) ||
    normalizeSupabaseEnvValue(env.VITE_SUPABASE_PUBLISHABLE_KEY);

  const missing: string[] = [];
  if (!isValidSupabaseUrl(url)) {
    missing.push('VITE_SUPABASE_URL');
  }
  if (!isValidSupabaseKey(anonKey)) {
    missing.push('VITE_SUPABASE_ANON_KEY');
  }

  return {
    url,
    anonKey,
    configured: missing.length === 0,
    missing,
  };
}

const resolvedConfig = resolveSupabaseClientConfig({
  VITE_SUPABASE_URL: import.meta.env.VITE_SUPABASE_URL,
  VITE_SUPABASE_ANON_KEY: import.meta.env.VITE_SUPABASE_ANON_KEY,
  VITE_SUPABASE_PUBLISHABLE_KEY: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY,
});

export const isSupabaseConfigured = resolvedConfig.configured;

export const supabaseConfigStatus = {
  configured: resolvedConfig.configured,
  missing: resolvedConfig.missing,
};

export function getSupabaseConfigurationError(): string | null {
  if (isSupabaseConfigured) return null;
  return `Supabase frontend client is not configured. Missing or invalid environment variable(s): ${resolvedConfig.missing.join(', ')} (or VITE_SUPABASE_PUBLISHABLE_KEY).`;
}

export const supabase: SupabaseClient | null = isSupabaseConfigured
  ? createClient(resolvedConfig.url, resolvedConfig.anonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
    })
  : null;
