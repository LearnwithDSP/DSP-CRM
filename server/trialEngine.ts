import type { SupabaseClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';
import { dbStore, logAudit } from './dataStore.ts';
import {
  fetchPlatformSettingsDb,
  fetchSubscriptionPlansDb,
  isUuid,
  recordAuditLogDb,
} from './supabaseRepo.ts';
import { resolvePlatformAdminAuthorization } from './platformAdminAuth.ts';
import type {
  ExpirationBehavior,
  InvoiceRecord,
  Organization,
  OrganizationSubscriptionRecord,
  OrganizationUsageCounter,
  OrgBillingSummary,
  PaymentTransactionRecord,
  PlatformAdminSettings,
  PlatformTeamMemberRecord,
  SubscriptionEventRecord,
  SubscriptionPlan,
  TrialLifecycleState,
  UsageMetricKey,
  UsageMetricMeter,
} from '../src/types/dspSmart.ts';

const FREE_EMAIL_DOMAINS = new Set([
  'gmail.com',
  'yahoo.com',
  'hotmail.com',
  'outlook.com',
  'icloud.com',
  'proton.me',
  'protonmail.com',
]);

export function isPlatformAdminUser(userId: string, isFlaggedSuperAdmin?: boolean): boolean {
  const member = dbStore.platformTeamMembers.find((m) => m.userId === userId);
  return resolvePlatformAdminAuthorization({
    profile: { is_platform_super_admin: Boolean(isFlaggedSuperAdmin) },
    teamMember: member
      ? { platform_role: member.platformRole, is_active: member.isActive }
      : null,
  }).isPlatformAdmin;
}

export function getAiCreditMeterLimit(includedLimit: number, used: number, walletRemaining: number): number {
  const included = Math.max(0, Number(includedLimit) || 0);
  const consumed = Math.max(0, Number(used) || 0);
  const remaining = Math.max(0, Number(walletRemaining) || 0);
  return Math.max(included, consumed) + remaining;
}

export function isDspInternalTeamMember(userId: string, isFlaggedSuperAdmin?: boolean): boolean {
  const member = dbStore.platformTeamMembers.find((m) => m.userId === userId);
  return resolvePlatformAdminAuthorization({
    profile: { is_platform_super_admin: Boolean(isFlaggedSuperAdmin) },
    teamMember: member
      ? { platform_role: member.platformRole, is_active: member.isActive }
      : null,
  }).isDspInternalTeam;
}

export function computeUsageMetersFromValues(
  usage: OrganizationUsageCounter,
  plan: SubscriptionPlan | null,
  sub: OrganizationSubscriptionRecord | null,
  settings: PlatformAdminSettings
): UsageMetricMeter[] {
  const isTrial = sub?.status === 'trial';

  const limits = {
    ai_requests: isTrial
      ? Math.min(plan?.limits.aiRequests ?? settings.trialDefaultLimits.aiRequests, settings.trialDefaultLimits.aiRequests)
      : plan?.limits.aiRequests ?? settings.trialDefaultLimits.aiRequests,
    ai_tokens: isTrial
      ? Math.min(plan?.limits.aiTokens ?? settings.trialDefaultLimits.aiTokens, settings.trialDefaultLimits.aiTokens)
      : plan?.limits.aiTokens ?? settings.trialDefaultLimits.aiTokens,
    seats: isTrial
      ? settings.trialDefaultLimits.seats
      : plan?.limits.users ?? settings.trialDefaultLimits.seats,
    workflows: isTrial
      ? Math.min(plan?.limits.workflows ?? settings.trialDefaultLimits.workflows, settings.trialDefaultLimits.workflows)
      : plan?.limits.workflows ?? settings.trialDefaultLimits.workflows,
    crm_contacts: isTrial
      ? Math.min(plan?.limits.contacts ?? settings.trialDefaultLimits.crmContacts, settings.trialDefaultLimits.crmContacts)
      : plan?.limits.contacts ?? settings.trialDefaultLimits.crmContacts,
    ad_accounts: isTrial
      ? settings.trialDefaultLimits.adAccounts
      : plan?.limits.adAccounts ?? settings.trialDefaultLimits.adAccounts,
    social_accounts: isTrial
      ? Math.min(plan?.limits.socialAccounts ?? settings.trialDefaultLimits.socialAccounts ?? 2, settings.trialDefaultLimits.socialAccounts ?? 2)
      : plan?.limits.socialAccounts ?? settings.trialDefaultLimits.socialAccounts ?? 2,
    goals: isTrial
      ? Math.min(plan?.limits.goals ?? settings.trialDefaultLimits.goals ?? 3, settings.trialDefaultLimits.goals ?? 3)
      : plan?.limits.goals ?? settings.trialDefaultLimits.goals ?? 3,
    campaigns: isTrial
      ? settings.trialDefaultLimits.campaigns
      : plan?.limits.campaigns ?? settings.trialDefaultLimits.campaigns,
    storage_mb: isTrial
      ? settings.trialDefaultLimits.storageMb
      : plan?.limits.storageMb ?? settings.trialDefaultLimits.storageMb,
  };

  const raw: { metric: UsageMetricKey; label: string; used: number; limit: number; unit?: string }[] = [
    { metric: 'ai_requests', label: 'AI Brain requests', used: usage.aiRequestsUsed, limit: limits.ai_requests, unit: 'req' },
    { metric: 'ai_tokens', label: 'AI token allowance', used: usage.aiTokensUsed, limit: limits.ai_tokens, unit: 'tokens' },
    { metric: 'seats', label: 'Team seats', used: usage.activeSeats, limit: limits.seats, unit: 'seats' },
    { metric: 'campaigns', label: 'Active campaigns', used: usage.activeCampaigns, limit: limits.campaigns, unit: 'campaigns' },
    { metric: 'workflows', label: 'Automation workflows', used: usage.activeWorkflows, limit: limits.workflows, unit: 'flows' },
    { metric: 'crm_contacts', label: 'CRM contacts', used: usage.crmContactsCount, limit: limits.crm_contacts, unit: 'contacts' },
    { metric: 'ad_accounts', label: 'Connected ad accounts', used: usage.connectedAdAccounts, limit: limits.ad_accounts, unit: 'accounts' },
    { metric: 'social_accounts', label: 'Connected social accounts', used: usage.connectedSocialAccounts, limit: limits.social_accounts, unit: 'accounts' },
    { metric: 'goals', label: 'Business goals', used: usage.activeGoals, limit: limits.goals, unit: 'goals' },
    { metric: 'storage_mb', label: 'Asset storage', used: Math.ceil(usage.storageUsedMb), limit: limits.storage_mb, unit: 'MB' },
  ];

  return raw.map((item) => {
    const pct = item.limit > 0 ? Math.min(100, Math.round((item.used / item.limit) * 100)) : item.used > 0 ? 100 : 0;
    const warningTier: 0 | 50 | 80 | 100 =
      pct >= 100 ? 100 : pct >= 80 ? 80 : pct >= 50 ? 50 : 0;
    return {
      metric: item.metric,
      label: item.label,
      used: item.used,
      limit: item.limit,
      percent: pct,
      warningTier,
      unit: item.unit,
    };
  });
}

export function evaluateLifecyclePure(
  org: Pick<Organization, 'organizationType' | 'status' | 'commercialModel'> | null,
  sub: OrganizationSubscriptionRecord | null,
  settings: PlatformAdminSettings,
  nowMs = Date.now(),
  gracePeriodDays?: number
): {
  lifecycleState: TrialLifecycleState;
  isReadOnly: boolean;
  daysRemaining: number | null;
  graceDaysRemaining: number | null;
} {
  if (!sub) {
    if (org?.organizationType === 'internal' || org?.commercialModel === 'agency_managed' || org?.commercialModel === 'hybrid') {
      // Internal workspaces and contract-managed/hybrid client workspaces are
      // governed by their separate operating agreement, not a self-service plan.
      return { lifecycleState: 'active', isReadOnly: false, daysRemaining: null, graceDaysRemaining: null };
    }
    return {
      lifecycleState: org?.status === 'suspended' ? 'cancelled' : 'no_subscription',
      // Self-service customer workspaces without a paid plan or eligible trial
      // retain read access to their records but cannot continue making changes.
      isReadOnly: true,
      daysRemaining: null,
      graceDaysRemaining: null,
    };
  }

  if (org?.status === 'suspended') {
    return { lifecycleState: 'cancelled', isReadOnly: true, daysRemaining: 0, graceDaysRemaining: 0 };
  }
  if (sub.status === 'active') {
    const periodEndMs = Date.parse(sub.currentPeriodEnd || '');
    if (Number.isFinite(periodEndMs) && nowMs >= periodEndMs) {
      const graceDays = Math.max(0, Math.floor(gracePeriodDays ?? settings.defaultGracePeriodDays));
      const graceEndsMs = periodEndMs + graceDays * 86400000;
      if (graceDays > 0 && nowMs < graceEndsMs) {
        return {
          lifecycleState: 'grace_period',
          isReadOnly: false,
          daysRemaining: 0,
          graceDaysRemaining: Math.max(1, Math.ceil((graceEndsMs - nowMs) / 86400000)),
        };
      }
      return { lifecycleState: 'read_only', isReadOnly: true, daysRemaining: 0, graceDaysRemaining: 0 };
    }
    return { lifecycleState: 'active', isReadOnly: false, daysRemaining: null, graceDaysRemaining: null };
  }
  if (sub.status === 'cancelled') {
    return { lifecycleState: 'cancelled', isReadOnly: true, daysRemaining: 0, graceDaysRemaining: 0 };
  }
  if (sub.status === 'past_due') {
    const graceDays = Math.max(0, Math.floor(gracePeriodDays ?? settings.defaultGracePeriodDays));
    const periodEndMs = Date.parse(sub.currentPeriodEnd || '');
    const graceStartsMs = Number.isFinite(periodEndMs) ? periodEndMs : nowMs;
    const graceEndsMs = graceStartsMs + graceDays * 86400000;
    if (nowMs < graceStartsMs) {
      return { lifecycleState: 'past_due', isReadOnly: false, daysRemaining: 0, graceDaysRemaining: graceDays };
    }
    if (graceDays > 0 && nowMs < graceEndsMs) {
      return {
        lifecycleState: 'grace_period',
        isReadOnly: false,
        daysRemaining: 0,
        graceDaysRemaining: Math.max(1, Math.ceil((graceEndsMs - nowMs) / 86400000)),
      };
    }
    return { lifecycleState: 'read_only', isReadOnly: true, daysRemaining: 0, graceDaysRemaining: 0 };
  }

  const trialEndsMs = sub.trialEndsAt ? Date.parse(sub.trialEndsAt) : nowMs;
  const graceEndsMs = sub.trialGraceEndsAt
    ? Date.parse(sub.trialGraceEndsAt)
    : trialEndsMs + settings.defaultGracePeriodDays * 86400000;

  let nextState: TrialLifecycleState = 'active_trial';
  let daysRemaining = Math.max(0, Math.ceil((trialEndsMs - nowMs) / 86400000));
  let graceDaysRemaining = 0;

  if (nowMs < trialEndsMs) {
    nextState =
      daysRemaining <= settings.trialEndingSoonThresholdDays ? 'trial_ending_soon' : 'active_trial';
  } else {
    daysRemaining = 0;
    const hasGraceWindow =
      (sub.expirationBehavior === 'grace_period' || settings.defaultGracePeriodDays > 0) &&
      nowMs < graceEndsMs;
    if (hasGraceWindow) {
      nextState = 'grace_period';
      graceDaysRemaining = Math.max(1, Math.ceil((graceEndsMs - nowMs) / 86400000));
    } else if (sub.expirationBehavior === 'suspended') {
      nextState = 'trial_expired';
    } else {
      nextState = 'read_only';
    }
  }

  return {
    lifecycleState: nextState,
    isReadOnly: nextState === 'read_only' || nextState === 'trial_expired',
    daysRemaining,
    graceDaysRemaining,
  };
}

// =============================================================================
// LIVE SUPABASE POSTGRESQL TRIAL, USAGE & BILLING OPERATIONS
// =============================================================================

async function fetchLiveUsageCounter(supabase: SupabaseClient, orgId: string): Promise<OrganizationUsageCounter> {
  const now = new Date();
  const periodStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
  const periodEnd = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)).toISOString();

  const [counterRes, contactsCount, seatsCount, workflowsCount, campaignsCount, adsCount, progCount, adAccountsCount, socialAccountsCount, goalsCount, storageAssetsRes] =
    await Promise.all([
      supabase
        .from('organization_usage_counters')
        .select('*')
        .eq('organization_id', orgId)
        .eq('period_start', periodStart)
        .maybeSingle(),
      supabase.from('contacts').select('*', { count: 'exact', head: true }).eq('organization_id', orgId),
      supabase
        .from('organization_members')
        .select('*', { count: 'exact', head: true })
        .eq('organization_id', orgId)
        .eq('membership_status', 'active'),
      supabase
        .from('workflows')
        .select('*', { count: 'exact', head: true })
        .eq('organization_id', orgId)
        .eq('is_active', true),
      supabase
        .from('marketing_campaigns')
        .select('*', { count: 'exact', head: true })
        .eq('organization_id', orgId)
        .neq('status', 'completed'),
      supabase
        .from('ad_campaigns')
        .select('*', { count: 'exact', head: true })
        .eq('organization_id', orgId)
        .neq('status', 'rejected'),
      supabase
        .from('programmatic_campaigns')
        .select('*', { count: 'exact', head: true })
        .eq('organization_id', orgId)
        .neq('status', 'completed'),
      supabase
        .from('integration_connections')
        .select('*', { count: 'exact', head: true })
        .eq('organization_id', orgId)
        .eq('category', 'advertising')
        .eq('status', 'connected')
        .not('external_account_id', 'is', null),
      supabase.from('integration_connections').select('account_count')
        .eq('organization_id', orgId).eq('category', 'social').eq('status', 'connected'),
      supabase.from('business_goals').select('*', { count: 'exact', head: true }).eq('organization_id', orgId),
      supabase.from('brand_creative_assets').select('file_size_bytes').eq('organization_id', orgId),
    ]);

  const row = counterRes.data;
  const activeCampaigns = (campaignsCount.count || 0) + (adsCount.count || 0) + (progCount.count || 0);

  return {
    organizationId: orgId,
    periodStart: row?.period_start || periodStart,
    periodEnd: row?.period_end || periodEnd,
    aiRequestsUsed: Number(row?.ai_requests_used || 0),
    aiTokensUsed: Number(row?.ai_tokens_used || 0),
    activeSeats: Math.max(seatsCount.count || 0, Number(row?.active_seats || 0)),
    connectedAdAccounts: adAccountsCount.count || 0,
    connectedSocialAccounts: (socialAccountsCount.data || []).reduce((sum: number, row: any) => sum + Math.max(1, Number(row.account_count || 1)), 0),
    activeGoals: goalsCount.count || 0,
    activeCampaigns,
    activeWorkflows: workflowsCount.count || 0,
    crmContactsCount: contactsCount.count || 0,
    storageUsedMb: Math.max(
      Number(row?.storage_used_mb || 0),
      (storageAssetsRes.data || []).reduce((sum: number, asset: any) => sum + Number(asset.file_size_bytes || 0), 0) / (1024 * 1024)
    ),
    updatedAt: row?.updated_at || now.toISOString(),
  };
}

export async function incrementUsageCounterLive(
  supabase: SupabaseClient | null,
  orgId: string,
  delta: Partial<{
    aiRequests: number;
    aiTokens: number;
    seats: number;
    adAccounts: number;
    campaigns: number;
    workflows: number;
    crmContacts: number;
    storageMb: number;
  }>
) {
  if (!supabase || !isUuid(orgId)) {
    incrementUsageCounter(orgId, delta);
    return;
  }

  const now = new Date();
  const periodStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
  const periodEnd = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)).toISOString();

  // Consume purchased credits only for usage above the subscription's included
  // monthly allowances. A wallet balance rolls forward until it is used.
  if ((delta.aiRequests || 0) > 0 || (delta.aiTokens || 0) > 0) {
    const [beforeUsage, billingSummary, orgRes] = await Promise.all([
      fetchLiveUsageCounter(supabase, orgId),
      buildOrgBillingSummaryLive(supabase, orgId),
      supabase.from('organizations').select('organization_type,commercial_model').eq('id', orgId).maybeSingle(),
    ]);
    if (orgRes.data?.organization_type !== 'internal' && billingSummary.plan) {
      const baseRequests = Math.max(0, Number(billingSummary.plan.limits.aiRequests || 0));
      const baseTokens = Math.max(0, Number(billingSummary.plan.limits.aiTokens || 0));
      const nextRequests = beforeUsage.aiRequestsUsed + Number(delta.aiRequests || 0);
      const nextTokens = beforeUsage.aiTokensUsed + Number(delta.aiTokens || 0);
      const requestOverage = Math.max(0, nextRequests - baseRequests) - Math.max(0, beforeUsage.aiRequestsUsed - baseRequests);
      const tokenOverage = Math.max(0, nextTokens - baseTokens) - Math.max(0, beforeUsage.aiTokensUsed - baseTokens);
      if (requestOverage > 0 || tokenOverage > 0) {
        const { data: consumed, error: consumeError } = await supabase.rpc('consume_ai_credit_overage', {
          p_organization_id: orgId,
          p_ai_requests: requestOverage,
          p_ai_tokens: tokenOverage,
          p_event_key: `ai-usage:${orgId}:${periodStart}:${randomUUID()}`,
          p_description: 'AI usage above the included monthly subscription allowance',
        });
        if (consumeError || consumed?.ok !== true) {
          // The pre-flight quota check blocks normal over-consumption. This branch
          // primarily handles two requests racing for the last purchased credits.
          console.error('[billing.ai-credits] Unable to settle AI overage credits', {
            organizationId: orgId,
            requestOverage,
            tokenOverage,
            error: consumeError?.message || consumed?.reason || 'Insufficient purchased AI credits',
          });
        }
      }
    }
  }

  const { data: existing } = await supabase
    .from('organization_usage_counters')
    .select('*')
    .eq('organization_id', orgId)
    .eq('period_start', periodStart)
    .maybeSingle();

  if (existing) {
    await supabase
      .from('organization_usage_counters')
      .update({
        ai_requests_used: Number(existing.ai_requests_used || 0) + (delta.aiRequests || 0),
        ai_tokens_used: Number(existing.ai_tokens_used || 0) + (delta.aiTokens || 0),
        active_seats: Number(existing.active_seats || 0) + (delta.seats || 0),
        connected_ad_accounts: Number(existing.connected_ad_accounts || 0) + (delta.adAccounts || 0),
        active_campaigns: Number(existing.active_campaigns || 0) + (delta.campaigns || 0),
        active_workflows: Number(existing.active_workflows || 0) + (delta.workflows || 0),
        crm_contacts_count: Number(existing.crm_contacts_count || 0) + (delta.crmContacts || 0),
        storage_used_mb: Number(existing.storage_used_mb || 0) + (delta.storageMb || 0),
        updated_at: now.toISOString(),
      })
      .eq('id', existing.id);
  } else {
    await supabase.from('organization_usage_counters').upsert({
      organization_id: orgId,
      period_start: periodStart,
      period_end: periodEnd,
      ai_requests_used: delta.aiRequests || 0,
      ai_tokens_used: delta.aiTokens || 0,
      active_seats: delta.seats || 0,
      connected_ad_accounts: delta.adAccounts || 0,
      active_campaigns: delta.campaigns || 0,
      active_workflows: delta.workflows || 0,
      crm_contacts_count: delta.crmContacts || 0,
      storage_used_mb: delta.storageMb || 0,
    }, { onConflict: 'organization_id,period_start', ignoreDuplicates: true });
  }
}

export async function buildOrgBillingSummaryLive(
  supabase: SupabaseClient | null,
  orgId: string
): Promise<OrgBillingSummary> {
  if (!supabase || !isUuid(orgId)) {
    return buildOrgBillingSummary(orgId);
  }

  const [orgRes, subRes, plans, settings, usage, eventsRes, invoicesRes, walletRes] = await Promise.all([
    supabase.from('organizations').select('id, name, organization_type, commercial_model, status, owner_user_id, billing_email').eq('id', orgId).maybeSingle(),
    supabase
      .from('organization_subscriptions')
      .select('*')
      .eq('organization_id', orgId)
      .order('updated_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
    fetchSubscriptionPlansDb(supabase),
    fetchPlatformSettingsDb(supabase),
    fetchLiveUsageCounter(supabase, orgId),
    supabase
      .from('subscription_events')
      .select('*')
      .eq('organization_id', orgId)
      .order('created_at', { ascending: false })
      .limit(10),
    supabase
      .from('invoices')
      .select('*')
      .eq('organization_id', orgId)
      .order('issued_at', { ascending: false })
      .limit(10),
    supabase.from('organization_ai_credit_wallets')
      .select('ai_requests_remaining,ai_tokens_remaining,total_ai_requests_purchased,total_ai_tokens_purchased')
      .eq('organization_id', orgId).maybeSingle(),
  ]);

  const org = orgRes.data;
  const planById = new Map(plans.map((p) => [p.id, p]));
  const subRow = subRes.data;
  const livePlan = subRow ? planById.get(subRow.plan_id) || plans.find((p) => p.planKey === subRow.plan_snapshot?.plan_key) || null : null;
  const snapshot = subRow?.plan_snapshot && typeof subRow.plan_snapshot === 'object' ? subRow.plan_snapshot : {};
  const snapshotLimits = snapshot.limits && typeof snapshot.limits === 'object' ? snapshot.limits : {};
  const plan = livePlan
    ? {
        ...livePlan,
        planKey: String(snapshot.plan_key || livePlan.planKey),
        name: String(snapshot.name || livePlan.name),
        currency: (snapshot.currency || livePlan.currency) as SubscriptionPlan['currency'],
        monthlyPriceMinor: Number(snapshot.monthly_price_minor ?? livePlan.monthlyPriceMinor),
        annualPriceMinor: Number(snapshot.annual_price_minor ?? livePlan.annualPriceMinor),
        limits: { ...livePlan.limits, ...snapshotLimits },
        entitledModules: Array.isArray(snapshot.entitled_modules) ? snapshot.entitled_modules : livePlan.entitledModules,
      }
    : null;

  const sub: OrganizationSubscriptionRecord | null = subRow
    ? {
        id: subRow.id,
        organizationId: subRow.organization_id,
        planId: subRow.plan_id,
        planKey: plan?.planKey || subRow.plan_snapshot?.plan_key || 'growth',
        planName: plan?.name || subRow.plan_snapshot?.name || 'Growth',
        status: subRow.status,
        billingCycle: subRow.billing_cycle || 'monthly',
        lifecycleState: (subRow.lifecycle_state || 'active') as TrialLifecycleState,
        expirationBehavior: (subRow.expiration_behavior || 'read_only') as ExpirationBehavior,
        trialEligibilityVerified: Boolean(subRow.trial_eligibility_verified),
        trialStartsAt: subRow.trial_starts_at || null,
        trialEndsAt: subRow.trial_ends_at || null,
        trialGraceEndsAt: subRow.trial_grace_ends_at || null,
        currentPeriodStart: subRow.current_period_start || subRow.created_at,
        currentPeriodEnd: subRow.current_period_end || subRow.trial_ends_at || subRow.created_at,
        readOnlyLockedAt: subRow.read_only_locked_at || null,
        convertedAt: subRow.converted_at || null,
        cancelAtPeriodEnd: Boolean(subRow.cancel_at_period_end),
        seatsLimit: Number(subRow.seats_limit || plan?.limits.users || 2),
        updatedAt: subRow.updated_at || subRow.created_at,
      }
    : null;

  const lifecycleNow = Date.now();
  const periodEndMs = sub ? Date.parse(sub.currentPeriodEnd || '') : Number.NaN;
  const subscriptionStatusChanged = Boolean(
    sub && sub.status === 'active' && Number.isFinite(periodEndMs) && lifecycleNow >= periodEndMs
  );
  if (subscriptionStatusChanged && sub) {
    sub.status = sub.cancelAtPeriodEnd ? 'cancelled' : 'past_due';
  }

  const lifecycle = evaluateLifecyclePure(
    org ? { organizationType: org.organization_type, status: org.status, commercialModel: org.commercial_model } : null,
    sub,
    settings,
    lifecycleNow,
    plan?.gracePeriodDays ?? settings.defaultGracePeriodDays
  );

  // Persist both natural lifecycle transitions and expired paid subscriptions.
  if (sub && (sub.lifecycleState !== lifecycle.lifecycleState || subscriptionStatusChanged)) {
    sub.lifecycleState = lifecycle.lifecycleState;
    await supabase
      .from('organization_subscriptions')
      .update({
        status: sub.status,
        lifecycle_state: lifecycle.lifecycleState,
        read_only_locked_at: lifecycle.isReadOnly && !sub.readOnlyLockedAt ? new Date().toISOString() : sub.readOnlyLockedAt,
        updated_at: new Date().toISOString(),
      })
      .eq('id', sub.id);
  }

  const walletRow = walletRes.data;
  const aiCreditWallet = {
    aiRequestsRemaining: Number(walletRow?.ai_requests_remaining || 0),
    aiTokensRemaining: Number(walletRow?.ai_tokens_remaining || 0),
    totalAiRequestsPurchased: Number(walletRow?.total_ai_requests_purchased || 0),
    totalAiTokensPurchased: Number(walletRow?.total_ai_tokens_purchased || 0),
  };
  const meters = computeUsageMetersFromValues(usage, plan, sub, settings);
  // Keep the meter's remaining amount equal to unused included allowance plus
  // the live wallet balance. Once included usage is exhausted, do not subtract
  // paid overage a second time from the already-debited wallet balance.
  for (const meter of meters) {
    if (meter.metric === 'ai_requests') {
      meter.limit = Math.max(meter.limit, meter.used) + aiCreditWallet.aiRequestsRemaining;
    }
    if (meter.metric === 'ai_tokens') {
      meter.limit = Math.max(meter.limit, meter.used) + aiCreditWallet.aiTokensRemaining;
    }
    meter.percent = meter.limit > 0 ? Math.min(100, Math.round((meter.used / meter.limit) * 100)) : meter.used > 0 ? 100 : 0;
    meter.warningTier = meter.percent >= 100 ? 100 : meter.percent >= 80 ? 80 : meter.percent >= 50 ? 50 : 0;
  }
  const activeWarnings = meters.filter((m) => m.warningTier >= 50);
  const highestWarningTier = activeWarnings.reduce<0 | 50 | 80 | 100>(
    (max, m) => (m.warningTier > max ? m.warningTier : max),
    0
  );

  let trialEligible = true;
  let trialEligibilityReason = 'Eligible for configurable free trial.';
  if (!org) {
    trialEligible = false;
    trialEligibilityReason = 'Organization not found.';
  } else if (org.organization_type === 'internal') {
    trialEligible = false;
    trialEligibilityReason = 'Internal DSP Academy organization does not use customer trials.';
  } else if (settings.defaultTrialDays <= 0) {
    trialEligible = false;
    trialEligibilityReason = 'Free trials are currently paused by platform configuration.';
  } else if (settings.trialAbuseControls.oneTrialPerOrg && sub?.trialStartsAt) {
    trialEligible = false;
    trialEligibilityReason = 'This organization has already activated its one-time free trial.';
  }

  const recentEvents: SubscriptionEventRecord[] = (eventsRes.data || []).map((e: any) => ({
    id: e.id,
    organizationId: e.organization_id,
    subscriptionId: e.subscription_id,
    eventType: e.event_type,
    actorName: 'Billing Engine',
    previousStatus: e.previous_status || undefined,
    newStatus: e.new_status || undefined,
    planKey: e.payload?.plan_key,
    details: e.payload?.details || e.event_type,
    createdAt: e.created_at,
  }));

  const invoices: InvoiceRecord[] = (invoicesRes.data || []).map((i: any) => ({
    id: i.id,
    organizationId: i.organization_id,
    organizationName: org?.name || 'Workspace',
    subscriptionId: i.subscription_id || undefined,
    invoiceNumber: i.invoice_number,
    billingCycle: i.billing_cycle || 'monthly',
    status: i.status,
    currency: (i.currency || 'NGN') as InvoiceRecord['currency'],
    subtotalMinor: Number(i.subtotal_minor || 0),
    taxMinor: Number(i.tax_minor || 0),
    discountMinor: Number(i.discount_minor || 0),
    totalMinor: Number(i.total_minor || 0),
    amountPaidMinor: Number(i.amount_paid_minor || 0),
    issuedAt: i.issued_at,
    dueAt: i.due_at || i.issued_at,
    paidAt: i.paid_at || null,
    description: i.description || i.invoice_number,
  }));

  return {
    organizationId: orgId,
    organizationName: org?.name || 'Workspace',
    subscription: sub,
    plan,
    aiCreditWallet,
    lifecycleState: lifecycle.lifecycleState,
    isReadOnly: lifecycle.isReadOnly,
    dataPreserved: true,
    daysRemaining: lifecycle.daysRemaining,
    graceDaysRemaining: lifecycle.graceDaysRemaining,
    trialEligible,
    trialEligibilityReason,
    meters,
    highestWarningTier,
    activeWarnings,
    liveAdSpendNotice: settings.liveAdSpendNotice,
    recentEvents,
    invoices,
  };
}

export async function resolveAvailableAiCompletionTokensLive(
  supabase: SupabaseClient,
  orgId: string,
  systemInstruction: string,
  prompt: string,
  maximumCompletionTokens = 4096
): Promise<number> {
  const summary = await buildOrgBillingSummaryLive(supabase, orgId);
  const meter = summary.meters.find((item) => item.metric === 'ai_tokens');
  if (!meter) {
    const err: any = new Error('The workspace AI token allowance could not be verified.');
    err.status = 503;
    throw err;
  }
  const remaining = Math.max(0, meter.limit - meter.used);
  const promptEstimate = Math.ceil((systemInstruction.length + prompt.length) / 3.3 * 1.25);
  const available = Math.min(maximumCompletionTokens, Math.floor(remaining - promptEstimate));
  if (available < 128) {
    const err: any = new Error('This AI task would exceed the remaining workspace token allowance. Buy an additional AI credit pack or wait for the next monthly allowance.');
    err.status = 402;
    err.code = 'AI_TOKEN_LIMIT_REACHED';
    err.upgradeRequired = true;
    throw err;
  }
  return available;
}

export async function checkMutationAllowedAndQuotaLive(
  supabase: SupabaseClient | null,
  orgId: string,
  metric?: UsageMetricKey,
  increment = 1
): Promise<{
  allowed: boolean;
  statusCode: number;
  reason?: string;
  upgradePrompt?: {
    trigger: string;
    currentUsed?: number;
    limit?: number;
    warningTier: 0 | 50 | 80 | 100;
    lifecycleState: TrialLifecycleState;
  };
}> {
  if (!supabase || !isUuid(orgId)) {
    return checkMutationAllowedAndQuota(orgId, metric, increment);
  }

  const summary = await buildOrgBillingSummaryLive(supabase, orgId);
  if (summary.lifecycleState === 'cancelled' && summary.isReadOnly) {
    return {
      allowed: false,
      statusCode: 403,
      reason: 'This organization subscription is cancelled or suspended.',
    };
  }
  if (summary.isReadOnly) {
    return {
      allowed: false,
      statusCode: 402,
      reason:
        'Your subscription has expired or is cancelled and this workspace is in read-only mode. Your CRM leads, campaigns, and history are safely preserved—renew your plan to restore write access.',
      upgradePrompt: {
        trigger: 'subscription_expired_read_only',
        warningTier: 100,
        lifecycleState: summary.lifecycleState,
      },
    };
  }

  if (metric && summary.subscription) {
    const targetMeter = summary.meters.find((m) => m.metric === metric);
    if (targetMeter && targetMeter.used + increment > targetMeter.limit) {
      return {
        allowed: false,
        statusCode: 402,
        reason: `You have reached your ${targetMeter.label.toLowerCase()} limit (${targetMeter.used}/${targetMeter.limit}). Upgrade your plan to continue without interruption.`,
        upgradePrompt: {
          trigger: `${metric}_limit_reached`,
          currentUsed: targetMeter.used,
          limit: targetMeter.limit,
          warningTier: 100,
          lifecycleState: summary.lifecycleState,
        },
      };
    }
  }

  return { allowed: true, statusCode: 200 };
}

export async function activateTrialLive(
  supabase: SupabaseClient | null,
  params: {
    orgId: string;
    actorUserId?: string;
    actorName: string;
    planKey?: string;
    overrideDays?: number;
    bypassAbuseCheck?: boolean;
    requestorEmail?: string;
  }
): Promise<{ ok: boolean; error?: string; subscription?: OrganizationSubscriptionRecord }> {
  if (!supabase || !isUuid(params.orgId)) {
    return activateTrialForOrganization(params);
  }

  const summary = await buildOrgBillingSummaryLive(supabase, params.orgId);
  if (!params.bypassAbuseCheck && !summary.trialEligible) {
    return { ok: false, error: summary.trialEligibilityReason };
  }

  const settings = await fetchPlatformSettingsDb(supabase);
  const plans = await fetchSubscriptionPlansDb(supabase);
  const chosenPlanKey = params.planKey || settings.defaultTrialPlanKey;
  const plan = plans.find((p) => p.planKey === chosenPlanKey && p.isActive);
  if (!plan || !plan.trialEnabled) {
    return { ok: false, error: 'Selected subscription plan is not configured for free trials.' };
  }

  const days =
    params.overrideDays !== undefined
      ? params.overrideDays
      : plan.trialDaysDefault > 0
      ? plan.trialDaysDefault
      : settings.defaultTrialDays;
  if (!days || days <= 0) {
    return { ok: false, error: 'Trial duration is disabled or set to 0 days.' };
  }

  const now = new Date();
  const trialEnds = new Date(now.getTime() + days * 86400000);
  const graceDays = plan.gracePeriodDays ?? settings.defaultGracePeriodDays;
  const graceEnds = new Date(trialEnds.getTime() + graceDays * 86400000);
  const lifecycleState: TrialLifecycleState =
    days <= settings.trialEndingSoonThresholdDays ? 'trial_ending_soon' : 'active_trial';

  const { data: existingSub } = await supabase
    .from('organization_subscriptions')
    .select('id')
    .eq('organization_id', params.orgId)
    .maybeSingle();

  let subRow: any;
  if (existingSub) {
    const { data, error } = await supabase
      .from('organization_subscriptions')
      .update({
        plan_id: plan.id,
        status: 'trial',
        billing_cycle: 'trial',
        lifecycle_state: lifecycleState,
        expiration_behavior: plan.expirationBehavior || settings.defaultExpirationBehavior,
        trial_eligibility_verified: true,
        trial_starts_at: now.toISOString(),
        trial_ends_at: trialEnds.toISOString(),
        trial_grace_ends_at: graceEnds.toISOString(),
        current_period_start: now.toISOString(),
        current_period_end: trialEnds.toISOString(),
        read_only_locked_at: null,
        seats_limit: settings.trialDefaultLimits.seats,
        plan_snapshot: {
          plan_key: plan.planKey, name: plan.name, currency: plan.currency,
          monthly_price_minor: plan.monthlyPriceMinor, annual_price_minor: plan.annualPriceMinor,
          limits: plan.limits, entitled_modules: plan.entitledModules,
        },
      })
      .eq('id', existingSub.id)
      .select('*')
      .single();
    if (error) return { ok: false, error: error.message };
    subRow = data;
  } else {
    const { data, error } = await supabase
      .from('organization_subscriptions')
      .insert({
        organization_id: params.orgId,
        plan_id: plan.id,
        status: 'trial',
        billing_cycle: 'trial',
        lifecycle_state: lifecycleState,
        expiration_behavior: plan.expirationBehavior || settings.defaultExpirationBehavior,
        trial_eligibility_verified: true,
        trial_starts_at: now.toISOString(),
        trial_ends_at: trialEnds.toISOString(),
        trial_grace_ends_at: graceEnds.toISOString(),
        current_period_start: now.toISOString(),
        current_period_end: trialEnds.toISOString(),
        seats_limit: settings.trialDefaultLimits.seats,
        plan_snapshot: {
          plan_key: plan.planKey, name: plan.name, currency: plan.currency,
          monthly_price_minor: plan.monthlyPriceMinor, annual_price_minor: plan.annualPriceMinor,
          limits: plan.limits, entitled_modules: plan.entitledModules,
        },
      })
      .select('*')
      .single();
    if (error) return { ok: false, error: error.message };
    subRow = data;
  }

  await supabase
    .from('organizations')
    .update({
      status: 'trial',
      trial_activated_at: now.toISOString(),
      trial_ends_at: trialEnds.toISOString(),
      settings: {
        healthNote: `${days}-day trial active (${plan.name})`,
        healthState: 'Trial',
        entitledModules: plan.entitledModules,
      },
    })
    .eq('id', params.orgId);

  await supabase.from('subscription_events').insert({
    organization_id: params.orgId,
    subscription_id: subRow.id,
    event_type: 'trial_started',
    actor_user_id: isUuid(params.actorUserId) ? params.actorUserId : null,
    new_status: 'trial',
    new_plan_id: plan.id,
    payload: {
      plan_key: plan.planKey,
      details: `${days}-day configurable free trial started on ${plan.name} (grace ${graceDays}d).`,
    },
  });

  await recordAuditLogDb(supabase, {
    organizationId: params.orgId,
    actorUserId: params.actorUserId,
    actorName: params.actorName,
    action: 'TRIAL_ACTIVATED',
    entityType: 'organization_subscriptions',
    entityId: subRow.id,
    details: `Activated ${days}-day free trial on ${plan.name}`,
  });

  return {
    ok: true,
    subscription: {
      id: subRow.id,
      organizationId: params.orgId,
      planId: plan.id,
      planKey: plan.planKey,
      planName: plan.name,
      status: 'trial',
      billingCycle: 'trial',
      lifecycleState,
      expirationBehavior: subRow.expiration_behavior,
      trialEligibilityVerified: true,
      trialStartsAt: subRow.trial_starts_at,
      trialEndsAt: subRow.trial_ends_at,
      trialGraceEndsAt: subRow.trial_grace_ends_at,
      currentPeriodStart: subRow.current_period_start,
      currentPeriodEnd: subRow.current_period_end,
      readOnlyLockedAt: null,
      convertedAt: null,
      cancelAtPeriodEnd: false,
      seatsLimit: subRow.seats_limit,
      updatedAt: subRow.updated_at,
    },
  };
}

export async function upgradeSubscriptionLive(
  supabase: SupabaseClient | null,
  params: {
    orgId: string;
    planKey: string;
    billingCycle: 'monthly' | 'annual';
    actorUserId?: string;
    actorName: string;
    paymentMethod?: string;
    isAdminOverride?: boolean;
  }
): Promise<{
  ok: boolean;
  error?: string;
  subscription?: OrganizationSubscriptionRecord;
  invoice?: InvoiceRecord;
  payment?: PaymentTransactionRecord;
}> {
  if (!supabase || !isUuid(params.orgId)) {
    return upgradeOrChangeSubscription(params);
  }

  const plans = await fetchSubscriptionPlansDb(supabase);
  const plan = plans.find((p) => p.planKey === params.planKey && p.isActive);
  if (!plan) return { ok: false, error: 'Requested subscription plan was not found or is inactive.' };

  const { data: orgRow } = await supabase.from('organizations').select('*').eq('id', params.orgId).maybeSingle();
  if (!orgRow) return { ok: false, error: 'Organization not found.' };

  const now = new Date();
  const periodDays = params.billingCycle === 'annual' ? 365 : 30;
  const periodEnd = new Date(now.getTime() + periodDays * 86400000);
  const priceMinor =
    params.billingCycle === 'annual'
      ? plan.annualPriceMinor || plan.monthlyPriceMinor * 10
      : plan.monthlyPriceMinor;

  const { data: existingSub } = await supabase
    .from('organization_subscriptions')
    .select('*')
    .eq('organization_id', params.orgId)
    .maybeSingle();

  const wasTrial = existingSub?.status === 'trial';
  const prevStatus = existingSub?.status || 'none';

  let subRow: any;
  if (existingSub) {
    const { data, error } = await supabase
      .from('organization_subscriptions')
      .update({
        plan_id: plan.id,
        status: 'active',
        billing_cycle: params.billingCycle,
        lifecycle_state: 'active',
        read_only_locked_at: null,
        converted_at: existingSub.converted_at || now.toISOString(),
        current_period_start: now.toISOString(),
        current_period_end: periodEnd.toISOString(),
        seats_limit: plan.limits.users,
        plan_snapshot: {
          plan_key: plan.planKey, name: plan.name, currency: plan.currency,
          monthly_price_minor: plan.monthlyPriceMinor, annual_price_minor: plan.annualPriceMinor,
          limits: plan.limits, entitled_modules: plan.entitledModules,
        },
      })
      .eq('id', existingSub.id)
      .select('*')
      .single();
    if (error) return { ok: false, error: error.message };
    subRow = data;
  } else {
    const { data, error } = await supabase
      .from('organization_subscriptions')
      .insert({
        organization_id: params.orgId,
        plan_id: plan.id,
        status: 'active',
        billing_cycle: params.billingCycle,
        lifecycle_state: 'active',
        expiration_behavior: plan.expirationBehavior,
        trial_eligibility_verified: true,
        converted_at: now.toISOString(),
        current_period_start: now.toISOString(),
        current_period_end: periodEnd.toISOString(),
        seats_limit: plan.limits.users,
        plan_snapshot: {
          plan_key: plan.planKey, name: plan.name, currency: plan.currency,
          monthly_price_minor: plan.monthlyPriceMinor, annual_price_minor: plan.annualPriceMinor,
          limits: plan.limits, entitled_modules: plan.entitledModules,
        },
      })
      .select('*')
      .single();
    if (error) return { ok: false, error: error.message };
    subRow = data;
  }

  const prevSettings = (orgRow.settings && typeof orgRow.settings === 'object' ? orgRow.settings : {}) as Record<string, any>;
  await supabase
    .from('organizations')
    .update({
      status: 'active',
      settings: {
        ...prevSettings,
        monthlyValueMinor: params.billingCycle === 'annual' ? Math.round(priceMinor / 12) : priceMinor,
        healthState: 'Active',
        healthNote: `${plan.name} subscription active`,
        entitledModules: plan.entitledModules,
      },
    })
    .eq('id', params.orgId);

  const invNumber = `INV-DSP-${Date.now().toString().slice(-6)}`;
  const { data: invRow } = await supabase
    .from('invoices')
    .insert({
      organization_id: params.orgId,
      subscription_id: subRow.id,
      invoice_number: invNumber,
      billing_cycle: params.billingCycle,
      status: 'paid',
      currency: plan.currency,
      subtotal_minor: priceMinor,
      tax_minor: 0,
      discount_minor: 0,
      total_minor: priceMinor,
      amount_paid_minor: priceMinor,
      issued_at: now.toISOString(),
      due_at: now.toISOString(),
      paid_at: now.toISOString(),
      description: `${plan.name} (${params.billingCycle}) subscription activation`,
    })
    .select('*')
    .maybeSingle();

  const payMethod = params.paymentMethod || (params.isAdminOverride ? 'Manual / Admin Assignment' : 'Card / Transfer');
  const { data: payRow } = await supabase
    .from('payment_transactions')
    .insert({
      organization_id: params.orgId,
      subscription_id: subRow.id,
      invoice_id: invRow?.id || null,
      provider: params.isAdminOverride ? 'admin_billing' : 'paystack',
      provider_reference: `DSP-PAY-${Date.now().toString().slice(-6)}`,
      payment_method: payMethod,
      currency: plan.currency,
      amount_minor: priceMinor,
      status: 'succeeded',
      paid_at: now.toISOString(),
    })
    .select('*')
    .maybeSingle();

  await supabase.from('finance_transactions').insert({
    organization_id: params.orgId,
    transaction_type: 'saas_subscription',
    amount_minor: priceMinor,
    currency: plan.currency,
    channel: payMethod,
    reference: invNumber,
    status: 'verified',
    verified_by: isUuid(params.actorUserId) ? params.actorUserId : null,
    verified_at: now.toISOString(),
  });

  await supabase.from('subscription_events').insert({
    organization_id: params.orgId,
    subscription_id: subRow.id,
    event_type: wasTrial ? 'trial_converted' : 'plan_upgraded',
    actor_user_id: isUuid(params.actorUserId) ? params.actorUserId : null,
    previous_status: prevStatus,
    new_status: 'active',
    new_plan_id: plan.id,
    payload: {
      plan_key: plan.planKey,
      details: `${wasTrial ? 'Converted trial' : 'Upgraded plan'} to ${plan.name} (${params.billingCycle}); invoice ${invNumber} settled.`,
    },
  });

  await recordAuditLogDb(supabase, {
    organizationId: params.orgId,
    actorUserId: params.actorUserId,
    actorName: params.actorName,
    action: wasTrial ? 'TRIAL_CONVERTED' : 'SUBSCRIPTION_UPGRADED',
    entityType: 'organization_subscriptions',
    entityId: subRow.id,
    details: `${orgRow.name} -> ${plan.name} (${params.billingCycle}), invoice ${invNumber}`,
  });

  return {
    ok: true,
    subscription: {
      id: subRow.id,
      organizationId: params.orgId,
      planId: plan.id,
      planKey: plan.planKey,
      planName: plan.name,
      status: 'active',
      billingCycle: params.billingCycle,
      lifecycleState: 'active',
      expirationBehavior: subRow.expiration_behavior,
      trialEligibilityVerified: true,
      trialStartsAt: subRow.trial_starts_at,
      trialEndsAt: subRow.trial_ends_at,
      trialGraceEndsAt: subRow.trial_grace_ends_at,
      currentPeriodStart: subRow.current_period_start,
      currentPeriodEnd: subRow.current_period_end,
      readOnlyLockedAt: null,
      convertedAt: subRow.converted_at,
      cancelAtPeriodEnd: false,
      seatsLimit: plan.limits.users,
      updatedAt: subRow.updated_at,
    },
    invoice: invRow
      ? {
          id: invRow.id,
          organizationId: params.orgId,
          organizationName: orgRow.name,
          subscriptionId: subRow.id,
          invoiceNumber: invRow.invoice_number,
          billingCycle: params.billingCycle,
          status: 'paid',
          currency: plan.currency,
          subtotalMinor: priceMinor,
          taxMinor: 0,
          discountMinor: 0,
          totalMinor: priceMinor,
          amountPaidMinor: priceMinor,
          issuedAt: invRow.issued_at,
          dueAt: invRow.due_at,
          paidAt: invRow.paid_at,
          description: invRow.description,
        }
      : undefined,
    payment: payRow
      ? {
          id: payRow.id,
          organizationId: params.orgId,
          organizationName: orgRow.name,
          subscriptionId: subRow.id,
          invoiceId: invRow?.id,
          provider: payRow.provider,
          providerReference: payRow.provider_reference,
          paymentMethod: payMethod,
          currency: plan.currency,
          amountMinor: priceMinor,
          status: 'succeeded',
          paidAt: payRow.paid_at,
          createdAt: payRow.created_at,
        }
      : undefined,
  };
}

// =============================================================================
// FALLBACK IN-MEMORY HELPERS (ONLY USED IF SUPABASE IS NOT CONFIGURED)
// =============================================================================

export function getOrCreateUsageCounter(orgId: string): OrganizationUsageCounter {
  let counter = dbStore.usageCounters.find((u) => u.organizationId === orgId);
  const now = new Date();
  const periodStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
  const periodEnd = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)).toISOString();

  if (!counter) {
    counter = {
      organizationId: orgId,
      periodStart,
      periodEnd,
      aiRequestsUsed: dbStore.aiExecutions.filter((a) => a.organizationId === orgId).length,
      aiTokensUsed: 0,
      activeSeats: dbStore.memberships.filter((m) => m.organizationId === orgId && m.status === 'active').length,
      connectedAdAccounts: 0,
      connectedSocialAccounts: 0,
      activeGoals: 0,
      activeCampaigns: 0,
      activeWorkflows: dbStore.workflows.filter((w) => w.organizationId === orgId && w.isActive).length,
      crmContactsCount: dbStore.contacts.filter((c) => c.organizationId === orgId).length,
      storageUsedMb: 0,
      updatedAt: now.toISOString(),
    };
    dbStore.usageCounters.push(counter);
  }
  return counter;
}

export function evaluateSubscriptionLifecycle(orgId: string, nowMs = Date.now()) {
  const org = dbStore.organizations.find((o) => o.id === orgId) || null;
  const sub = dbStore.subscriptions.find((s) => s.organizationId === orgId) || null;
  const pure = evaluateLifecyclePure(org, sub, dbStore.platformSettings, nowMs);
  return { subscription: sub, ...pure };
}

export function computeUsageMeters(
  orgId: string,
  plan: SubscriptionPlan | null,
  sub: OrganizationSubscriptionRecord | null
): UsageMetricMeter[] {
  return computeUsageMetersFromValues(getOrCreateUsageCounter(orgId), plan, sub, dbStore.platformSettings);
}

export function buildOrgBillingSummary(orgId: string): OrgBillingSummary {
  const org = dbStore.organizations.find((o) => o.id === orgId);
  const lifecycle = evaluateSubscriptionLifecycle(orgId);
  const sub = lifecycle.subscription;
  const plan = sub
    ? dbStore.subscriptionPlans.find((p) => p.id === sub.planId || p.planKey === sub.planKey) || null
    : null;
  const meters = computeUsageMeters(orgId, plan, sub);
  const activeWarnings = meters.filter((m) => m.warningTier >= 50);
  const highestWarningTier = activeWarnings.reduce<0 | 50 | 80 | 100>(
    (max, m) => (m.warningTier > max ? m.warningTier : max),
    0
  );

  return {
    organizationId: orgId,
    organizationName: org?.name || 'Workspace',
    subscription: sub,
    plan,
    lifecycleState: lifecycle.lifecycleState,
    isReadOnly: lifecycle.isReadOnly,
    dataPreserved: true,
    daysRemaining: lifecycle.daysRemaining,
    graceDaysRemaining: lifecycle.graceDaysRemaining,
    trialEligible: Boolean(org && org.organizationType !== 'internal' && !sub?.trialStartsAt),
    trialEligibilityReason: 'Configurable free trial availability.',
    meters,
    highestWarningTier,
    activeWarnings,
    liveAdSpendNotice: dbStore.platformSettings.liveAdSpendNotice,
    recentEvents: dbStore.subscriptionEvents.filter((e) => e.organizationId === orgId).slice(0, 10),
    invoices: dbStore.invoices.filter((inv) => inv.organizationId === orgId).slice(0, 10),
  };
}

export function checkMutationAllowedAndQuota(orgId: string, metric?: UsageMetricKey, increment = 1) {
  const org = dbStore.organizations.find((o) => o.id === orgId);
  if (!org) return { allowed: false, statusCode: 404, reason: 'Organization not found.' };
  const summary = buildOrgBillingSummary(orgId);
  if (summary.isReadOnly) {
    return {
      allowed: false,
      statusCode: 402,
      reason: 'Workspace is in read-only mode.',
      upgradePrompt: {
        trigger: 'trial_expired_read_only',
        warningTier: 100 as const,
        lifecycleState: summary.lifecycleState,
      },
    };
  }
  if (metric && summary.subscription) {
    const targetMeter = summary.meters.find((m) => m.metric === metric);
    if (targetMeter && targetMeter.limit > 0 && targetMeter.used + increment > targetMeter.limit) {
      return {
        allowed: false,
        statusCode: 402,
        reason: `Reached ${targetMeter.label.toLowerCase()} limit.`,
        upgradePrompt: {
          trigger: `${metric}_limit_reached`,
          currentUsed: targetMeter.used,
          limit: targetMeter.limit,
          warningTier: 100 as const,
          lifecycleState: summary.lifecycleState,
        },
      };
    }
  }
  return { allowed: true, statusCode: 200 };
}

export function incrementUsageCounter(orgId: string, delta: Record<string, number | undefined>) {
  const counter = getOrCreateUsageCounter(orgId);
  if (delta.aiRequests) counter.aiRequestsUsed += delta.aiRequests;
  if (delta.aiTokens) counter.aiTokensUsed += delta.aiTokens;
  if (delta.seats) counter.activeSeats += delta.seats;
  if (delta.campaigns) counter.activeCampaigns += delta.campaigns;
  if (delta.workflows) counter.activeWorkflows += delta.workflows;
  if (delta.crmContacts) counter.crmContactsCount += delta.crmContacts;
  counter.updatedAt = new Date().toISOString();
}

export function activateTrialForOrganization(params: {
  orgId: string;
  actorName: string;
  planKey?: string;
  overrideDays?: number;
  bypassAbuseCheck?: boolean;
  requestorEmail?: string;
}) {
  const org = dbStore.organizations.find((o) => o.id === params.orgId);
  if (!org) return { ok: false, error: 'Organization not found.' };
  logAudit(params.orgId, params.actorName, 'TRIAL_ACTIVATED', 'organization_subscriptions', `Trial requested for ${org.name}`, params.orgId);
  return { ok: false, error: 'Database persistence is required to activate trials.' };
}

export function upgradeOrChangeSubscription(_params: {
  orgId: string;
  planKey: string;
  billingCycle: 'monthly' | 'annual';
  actorName: string;
  paymentMethod?: string;
  isAdminOverride?: boolean;
}) {
  return { ok: false, error: 'Database persistence is required to process subscription upgrades.' };
}

export function sanitizePlatformTeamMember(m: PlatformTeamMemberRecord): PlatformTeamMemberRecord {
  return { ...m };
}
