export const SOCIAL_AUTH_OPTIONS = [
  { provider: 'google', label: 'Google', mark: 'G', enabled: true },
  { provider: 'facebook', label: 'Facebook', mark: 'f', enabled: false },
  { provider: 'linkedin_oidc', label: 'LinkedIn', mark: 'in', enabled: false },
  { provider: 'azure', label: 'Microsoft', mark: 'M', enabled: false },
] as const;

export type SocialAuthProvider = (typeof SOCIAL_AUTH_OPTIONS)[number]['provider'];

export function getSocialAuthRedirectUrl(origin: string): string {
  let parsed: URL;
  try { parsed = new URL(origin); }
  catch { throw new Error('A valid application origin is required for social sign-in.'); }

  const isLocalhost = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
  if (parsed.protocol !== 'https:' && !isLocalhost) {
    throw new Error('Social sign-in requires a secure HTTPS application URL.');
  }
  return new URL('/auth/callback', parsed.origin).toString();
}

export function getSocialAuthScopes(provider: SocialAuthProvider): string | undefined {
  return provider === 'azure' ? 'email' : undefined;
}
