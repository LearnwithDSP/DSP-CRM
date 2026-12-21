import type { PlatformTeamRole } from '../src/types/dspSmart.ts';

export type ProfilePlatformRole = 'customer' | 'dsp_team' | 'platform_admin' | 'super_admin';

export interface PlatformProfileAuthRow {
  status?: string | null;
  is_platform_super_admin?: boolean | null;
  platform_role?: string | null;
}

export interface PlatformTeamAuthRow {
  platform_role?: string | null;
  is_active?: boolean | null;
}

export interface ResolvedPlatformAuth {
  isPlatformAdmin: boolean;
  isSuperAdmin: boolean;
  isDspInternalTeam: boolean;
  platformRole: PlatformTeamRole | null;
  deniedReason: 'inactive_profile' | 'revoked_team_member' | 'not_authorized' | null;
}

const VALID_TEAM_ROLES = new Set<PlatformTeamRole>([
  'super_admin',
  'platform_admin',
  'dsp_operations',
  'dsp_account_lead',
  'dsp_support',
  'dsp_finance',
]);

const VALID_PROFILE_ROLES = new Set<ProfilePlatformRole>([
  'customer',
  'dsp_team',
  'platform_admin',
  'super_admin',
]);

export function normalizePlatformTeamRole(raw: string | null | undefined): PlatformTeamRole | null {
  if (typeof raw !== 'string') return null;
  const normalized = raw.trim().toLowerCase() as PlatformTeamRole;
  return VALID_TEAM_ROLES.has(normalized) ? normalized : null;
}

export function normalizeProfilePlatformRole(raw: string | null | undefined): ProfilePlatformRole | null {
  if (typeof raw !== 'string') return null;
  const normalized = raw.trim().toLowerCase() as ProfilePlatformRole;
  return VALID_PROFILE_ROLES.has(normalized) ? normalized : null;
}

/**
 * Single fail-closed resolver for platform-admin and DSP internal-team access.
 *
 * Rules:
 * - Never trusts client headers, request bodies, or JWT user_metadata.
 * - Rejects non-active user_profiles (e.g. suspended/deactivated/invited).
 * - Treats an explicit platform_team_members row with is_active === false as
 *   revoked, even if stale flags remain on user_profiles or the SQL RPC.
 * - Allows Super Admins defined on user_profiles when no revoked team row exists.
 * - Allows Platform Admins defined on user_profiles or an active platform_team_members row.
 * - Never grants platform-admin access to ordinary customers or non-admin DSP team roles.
 */
export function resolvePlatformAdminAuthorization(input: {
  profile: PlatformProfileAuthRow | null | undefined;
  teamMember: PlatformTeamAuthRow | null | undefined;
  rpcIsPlatformAdmin?: boolean;
}): ResolvedPlatformAuth {
  const { profile, teamMember, rpcIsPlatformAdmin = false } = input;

  if (profile?.status && profile.status.trim().toLowerCase() !== 'active') {
    return {
      isPlatformAdmin: false,
      isSuperAdmin: false,
      isDspInternalTeam: false,
      platformRole: null,
      deniedReason: 'inactive_profile',
    };
  }

  if (teamMember && teamMember.is_active === false) {
    return {
      isPlatformAdmin: false,
      isSuperAdmin: false,
      isDspInternalTeam: false,
      platformRole: null,
      deniedReason: 'revoked_team_member',
    };
  }

  const profileRole = normalizeProfilePlatformRole(profile?.platform_role);
  const teamRole =
    teamMember && teamMember.is_active === true
      ? normalizePlatformTeamRole(teamMember.platform_role)
      : null;

  const qualifiesViaProfile = Boolean(
    profile?.is_platform_super_admin === true ||
      profileRole === 'super_admin' ||
      profileRole === 'platform_admin'
  );
  const qualifiesViaTeam = teamRole === 'super_admin' || teamRole === 'platform_admin';

  const isPlatformAdmin = Boolean(qualifiesViaProfile || qualifiesViaTeam || rpcIsPlatformAdmin);
  const isSuperAdmin = Boolean(
    profile?.is_platform_super_admin === true ||
      profileRole === 'super_admin' ||
      teamRole === 'super_admin'
  );

  let platformRole: PlatformTeamRole | null = null;
  if (teamRole) {
    platformRole = teamRole;
  } else if (profileRole === 'super_admin' || profileRole === 'platform_admin') {
    platformRole = profileRole;
  } else if (isSuperAdmin) {
    platformRole = 'super_admin';
  } else if (rpcIsPlatformAdmin) {
    platformRole = 'platform_admin';
  }

  const isDspInternalTeam = Boolean(isPlatformAdmin || teamRole);

  return {
    isPlatformAdmin,
    isSuperAdmin,
    isDspInternalTeam,
    platformRole,
    deniedReason: isPlatformAdmin ? null : 'not_authorized',
  };
}
