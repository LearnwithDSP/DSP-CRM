const ADMIN_PORTAL_PREFIXES = ['/platform-admin', '/plaform-admin'] as const;

/**
 * Route matcher for the canonical admin entry and the historical misspelling
 * that has already been shared as a public URL.
 */
export function isPlatformAdminPortalPath(rawPath: string): boolean {
  const raw = String(rawPath || '').split(/[?#]/, 1)[0].toLowerCase();
  const path = raw.length > 1 && raw.endsWith('/') ? raw.slice(0, -1) : raw || '/';
  return path === '/admin-dashboard' || ADMIN_PORTAL_PREFIXES.some(
    (prefix) => path === prefix || path.startsWith(prefix + '/')
  );
}

export function canonicalPlatformAdminPortalPath(isAuthenticated: boolean): '/platform-admin' | '/admin-dashboard' {
  return isAuthenticated ? '/admin-dashboard' : '/platform-admin';
}
