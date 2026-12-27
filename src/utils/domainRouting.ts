/**
 * Host-based separation between the public DSP SMART website and the app.
 * Both hosts may share one Vercel project; the browser entry point determines
 * which surface should handle a requested page.
 */
export const APP_BASE_URL = 'https://app.dsp-smart.com.ng';
export const PUBLIC_SITE_URL = 'https://dsp-smart.com.ng';

const APP_HOSTS = new Set([
  'app.dsp-smart.com.ng',
  'sandbox-app.dsp-smart.com.ng',
  'localhost',
  '127.0.0.1',
]);

const PUBLIC_PATHS = [
  '/',
  '/sale-pitch',
  '/thank-you',
  '/help',
  '/privacy-policy',
  '/terms-of-service',
];

export function isAppExperienceHost(hostname: string): boolean {
  const host = hostname.trim().toLowerCase();
  return APP_HOSTS.has(host) || host.endsWith('.vercel.app');
}

function isPublicPath(pathname: string): boolean {
  const rawPath = pathname.toLowerCase() || '/';
  const path = rawPath.length > 1 && rawPath.endsWith('/') ? rawPath.slice(0, -1) : rawPath;
  return PUBLIC_PATHS.some((route) =>
    route === '/'
      ? path === '/'
      : path === route || path.startsWith(`${route}/`)
  );
}

export function resolveDomainSurfaceRedirect(
  hostname: string,
  pathname: string,
  search = '',
  hash = ''
): string | null {
  const host = hostname.trim().toLowerCase();
  const rawPath = pathname.startsWith('/') ? pathname : `/${pathname}`;
  const path = rawPath.length > 1 && rawPath.endsWith('/') ? rawPath.slice(0, -1) : rawPath;
  const query = search.startsWith('?') ? search : search ? `?${search}` : '';
  const fragment = hash.startsWith('#') ? hash : hash ? `#${hash}` : '';
  const params = new URLSearchParams(query);
  const recoveryLink =
    params.get('type') === 'recovery' ||
    fragment.includes('type=recovery');
  const appModuleLink = params.has('module');

  if (isAppExperienceHost(host)) {
    // Marketing pages stay on the public site. The app root is handled by
    // App.tsx as login (signed out) or dashboard (signed in).
    if (path !== '/' && isPublicPath(path)) {
      return `${PUBLIC_SITE_URL}${path}${query}${fragment}`;
    }
    return null;
  }

  // All non-public application routes, auth callbacks and dashboard paths
  // must live on the app origin. Password recovery is also app-only.
  if (isPublicPath(path) && !(path === '/' && (recoveryLink || appModuleLink))) return null;
  return `${APP_BASE_URL}${path}${query}${fragment}`;
}
