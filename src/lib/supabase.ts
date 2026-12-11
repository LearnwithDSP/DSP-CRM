import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const rawUrl = (import.meta.env.VITE_SUPABASE_URL || '').trim();
// Support standard VITE_SUPABASE_ANON_KEY and newer VITE_SUPABASE_PUBLISHABLE_KEY format
const rawAnonKey = (
  import.meta.env.VITE_SUPABASE_ANON_KEY ||
  import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
  ''
).trim();

const PLACEHOLDER_URL_PATTERNS = [
  'your-project-id',
  'your-project-ref',
  'your-dsp-smart-project',
  'example.supabase.co',
];

const PLACEHOLDER_KEY_PATTERNS = ['your-', 'MY_', '<'];

function isValidSupabaseUrl(url: string): boolean {
  if (!url) return false;
  if (!url.startsWith('https://')) return false;
  return !PLACEHOLDER_URL_PATTERNS.some((p) => url.includes(p));
}

function isValidPublicKey(key: string): boolean {
  if (!key || key.length < 20) return false;
  return !PLACEHOLDER_KEY_PATTERNS.some((p) => key.startsWith(p) || key.includes(p));
}

const missingEnvVars: string[] = [];
if (!isValidSupabaseUrl(rawUrl)) {
  missingEnvVars.push('VITE_SUPABASE_URL');
}
if (!isValidPublicKey(rawAnonKey)) {
  missingEnvVars.push('VITE_SUPABASE_ANON_KEY');
}

export const isSupabaseConfigured = missingEnvVars.length === 0;

export const supabaseConfigStatus = {
  configured: isSupabaseConfigured,
  missing: missingEnvVars,
};

export function getSupabaseConfigurationError(): string | null {
  if (isSupabaseConfigured) return null;
  return `Supabase frontend client is not configured. Missing or placeholder environment variable(s): ${missingEnvVars.join(', ')}.`;
}

export const supabase: SupabaseClient | null = isSupabaseConfigured
  ? createClient(rawUrl, rawAnonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
    })
  : null;
