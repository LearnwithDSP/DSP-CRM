const ADMIN_PORTAL_PREFIXES = ['/platform-admin', '/plaform-admin'] as const;

/**
 * Route matcher for the canonical admin entry and the historical misspelling
 * that has already been shared as a public URL.
 */
export function isPlatformAdminPortalPath(rawPath: string): boolean {
  const path = String(rawPath || '').split(/[?#]/, 1)[0].toLowerCase().replace(/\\/+$/, '') || '/';
  return path === '/admin-dashboard' || ADMIN_PORTAL_PREFIXES.some(
    (prefix) => path === prefix || path.startsWith(prefix + '/')
  );
}

export function canonicalPlatformAdminPortalPath(isAuthenticated: boolean): '/platform-admin' | '/admin-dashboard' {
  return isAuthenticated ? '/admin-dashboard' : '/platform-admin';
}
