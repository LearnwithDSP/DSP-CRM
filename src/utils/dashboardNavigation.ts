import type { UserProfile } from '../types/dspSmart';

export function dashboardPathForSection(
  profile: Pick<UserProfile, 'email' | 'fullName'> | null,
  section: string
): string {
  if (section === 'platform_admin') return '/admin-dashboard';
  if (section === 'upgrade') return '/upgrade';
  if (section === 'staff_portal') return '/staff-portal';

  // The admin dashboard URL is reserved for the Platform Admin module.
  // All regular workspace modules (including Content Studio) must use the
  // user's workspace dashboard path so the route handler does not force the
  // Platform Admin section back onto the screen.
  const localPart = (profile?.email || '').split('@')[0] || profile?.fullName || 'workspace';
  const username = localPart.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 48) || 'workspace';
  return `/${username}-dashboard`;
}
