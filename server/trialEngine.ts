import { dbStore, logAudit } from './dataStore.ts';
import type {
  ExpirationBehavior,
  InvoiceRecord,
  Organization,
  OrganizationSubscriptionRecord,
  OrganizationUsageCounter,
  OrgBillingSummary,
  PaymentTransactionRecord,
  PlatformTeamMemberRecord,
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
  if (isFlaggedSuperAdmin) return true;
  return dbStore.platformTeamMembers.some(
    (m) =>
      m.userId === userId &&
      m.isActive &&
      (m.platformRole === 'super_admin' || m.platformRole === 'platform_admin')
  );
}

export function isDspInternalTeamMember(userId: string, isFlaggedSuperAdmin?: boolean): boolean {
  if (isFlaggedSuperAdmin) return true;
  return dbStore.platformTeamMembers.some((m) => m.userId === userId && m.isActive);
}

export function getOrCreateUsageCounter(orgId: string): OrganizationUsageCounter {
  let counter = dbStore.usageCounters.find((u) => u.organizationId === orgId);
  const realContacts = dbStore.contacts.filter((c) => c.organizationId === orgId).length;
  const realSeats = Math.max(
    1,
    dbStore.memberships.filter((m) => m.organizationId === orgId && m.status === 'active').length
  );
  const realWorkflows = dbStore.workflows.filter(
    (w) => w.organizationId === orgId && w.isActive
  ).length;
  const realCampaigns =
    dbStore.campaigns.filter((c) => c.organizationId === orgId && c.status !== 'completed').length +
    dbStore.adCampaigns.filter((a) => a.organizationId === orgId && a.status !== 'rejected').length +
    dbStore.programmaticCampaigns.filter(
      (p) => p.organizationId === orgId && p.status !== 'completed'
    ).length;
  const realAdAccounts = dbStore.integrations.filter(
    (i) =>
      i.organizationId === orgId &&
      (i.category === 'advertising' || i.category === 'social') &&
      i.status === 'connected'
  ).length;

  const now = new Date();
  const periodStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
  const periodEnd = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)
  ).toISOString();

  if (!counter) {
    counter = {
      organizationId: orgId,
      periodStart,
      periodEnd,
      aiRequestsUsed: dbStore.aiExecutions.filter((a) => a.organizationId === orgId).length,
      aiTokensUsed: dbStore.aiExecutions.filter((a) => a.organizationId === orgId).length * 950,
      activeSeats: realSeats,
      connectedAdAccounts: realAdAccounts,
      activeCampaigns: realCampaigns,
      activeWorkflows: realWorkflows,
      crmContactsCount: realContacts,
      storageUsedMb: 12,
      updatedAt: now.toISOString(),
    };
    dbStore.usageCounters.push(counter);
  } else {
    counter.activeWorkflows = realWorkflows;
  }
  return counter;
}

export function evaluateSubscriptionLifecycle(orgId: string, nowMs = Date.now()): {
  subscription: OrganizationSubscriptionRecord | null;
  lifecycleState: TrialLifecycleState;
  isReadOnly: boolean;
  daysRemaining: number | null;
  graceDaysRemaining: number | null;
} {
  const org = dbStore.organizations.find((o) => o.id === orgId);
  const sub = dbStore.subscriptions.find((s) => s.organizationId === orgId) || null;
  const settings = dbStore.platformSettings;

  if (!sub) {
    if (org?.organizationType === 'internal') {
      return {
        subscription: null,
        lifecycleState: 'active',
        isReadOnly: false,
        daysRemaining: null,
        graceDaysRemaining: null,
      };
    }
    return {
      subscription: null,
      lifecycleState: org?.status === 'suspended' ? 'cancelled' : 'no_subscription',
      isReadOnly: org?.status === 'suspended',
      daysRemaining: null,
      graceDaysRemaining: null,
    };
  }

  if (org?.status === 'suspended') {
    return {
      subscription: sub,
      lifecycleState: 'cancelled',
      isReadOnly: true,
      daysRemaining: 0,
      graceDaysRemaining: 0,
    };
  }

  if (sub.status === 'active') {
    if (sub.lifecycleState !== 'active') {
      sub.lifecycleState = 'active';
      sub.readOnlyLockedAt = null;
      sub.updatedAt = new Date(nowMs).toISOString();
    }
    return {
      subscription: sub,
      lifecycleState: 'active',
      isReadOnly: false,
      daysRemaining: null,
      graceDaysRemaining: null,
    };
  }

  if (sub.status === 'cancelled') {
    return {
      subscription: sub,
      lifecycleState: 'cancelled',
      isReadOnly: true,
      daysRemaining: 0,
      graceDaysRemaining: 0,
    };
  }

  if (sub.status === 'past_due') {
    return {
      subscription: sub,
      lifecycleState: 'past_due',
      isReadOnly: false,
      daysRemaining: 0,
      graceDaysRemaining: 0,
    };
  }

  // Trial lifecycle transition engine
  const trialEndsMs = sub.trialEndsAt ? Date.parse(sub.trialEndsAt) : nowMs;
  const graceEndsMs = sub.trialGraceEndsAt
    ? Date.parse(sub.trialGraceEndsAt)
    : trialEndsMs + settings.defaultGracePeriodDays * 86400000;

  let nextState: TrialLifecycleState = 'active_trial';
  let daysRemaining = Math.max(0, Math.ceil((trialEndsMs - nowMs) / 86400000));
  let graceDaysRemaining = 0;

  if (nowMs < trialEndsMs) {
    nextState =
      daysRemaining <= settings.trialEndingSoonThresholdDays
        ? 'trial_ending_soon'
        : 'active_trial';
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
      graceDaysRemaining = 0;
    } else {
      nextState = 'read_only';
      graceDaysRemaining = 0;
    }
  }

  if (sub.lifecycleState !== nextState) {
    const prev = sub.lifecycleState;
    sub.lifecycleState = nextState;
    sub.updatedAt = new Date(nowMs).toISOString();
    if ((nextState === 'read_only' || nextState === 'trial_expired') && !sub.readOnlyLockedAt) {
      sub.readOnlyLockedAt = new Date(nowMs).toISOString();
    }
    if (nextState === 'grace_period') {
      dbStore.subscriptionEvents.unshift({
        id: `sevt-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        organizationId: orgId,
        subscriptionId: sub.id,
        eventType: 'grace_period_started',
        actorName: 'Trial Lifecycle Engine',
        previousStatus: prev,
        newStatus: 'grace_period',
        planKey: sub.planKey,
        details: `Trial ended; grace period active until ${new Date(graceEndsMs).toISOString().slice(0, 10)}. All customer data preserved.`,
        createdAt: new Date(nowMs).toISOString(),
      });
    } else if (nextState === 'read_only' || nextState === 'trial_expired') {
      dbStore.subscriptionEvents.unshift({
        id: `sevt-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        organizationId: orgId,
        subscriptionId: sub.id,
        eventType: 'read_only_locked',
        actorName: 'Trial Lifecycle Engine',
        previousStatus: prev,
        newStatus: nextState,
        planKey: sub.planKey,
        details: 'Trial and grace window ended; workspace transitioned to read-only with 100% customer data preserved.',
        createdAt: new Date(nowMs).toISOString(),
      });
      if (org) {
        org.healthNote = 'Trial expired · Read-only (data preserved)';
        org.healthState = 'Attention';
      }
    }
  }

  return {
    subscription: sub,
    lifecycleState: nextState,
    isReadOnly: nextState === 'read_only' || nextState === 'trial_expired',
    daysRemaining,
    graceDaysRemaining,
  };
}

export function computeUsageMeters(
  orgId: string,
  plan: SubscriptionPlan | null,
  sub: OrganizationSubscriptionRecord | null
): UsageMetricMeter[] {
  const usage = getOrCreateUsageCounter(orgId);
  const settings = dbStore.platformSettings;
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
    { metric: 'storage_mb', label: 'Asset storage', used: Math.ceil(usage.storageUsedMb), limit: limits.storage_mb, unit: 'MB' },
  ];

  return raw.map((item) => {
    const pct = item.limit > 0 ? Math.min(100, Math.round((item.used / item.limit) * 100)) : 0;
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

export function checkTrialEligibility(orgId: string, requestorEmail?: string): {
  eligible: boolean;
  reason: string;
} {
  const org = dbStore.organizations.find((o) => o.id === orgId);
  if (!org) return { eligible: false, reason: 'Organization not found.' };
  if (org.organizationType === 'internal') {
    return { eligible: false, reason: 'Internal DSP Academy organization does not use customer trials.' };
  }

  const settings = dbStore.platformSettings;
  if (settings.defaultTrialDays <= 0) {
    return { eligible: false, reason: 'Free trials are currently paused by platform configuration.' };
  }

  const defaultPlan = dbStore.subscriptionPlans.find(
    (p) => p.planKey === settings.defaultTrialPlanKey && p.isActive && p.trialEnabled
  );
  if (!defaultPlan) {
    return { eligible: false, reason: 'No active trial-eligible subscription plan is currently configured.' };
  }

  const existingSub = dbStore.subscriptions.find((s) => s.organizationId === orgId);
  if (settings.trialAbuseControls.oneTrialPerOrg && existingSub?.trialStartsAt) {
    return {
      eligible: false,
      reason: 'This organization has already activated its one-time free trial.',
    };
  }

  if (settings.trialAbuseControls.blockDuplicateEmailDomains && requestorEmail) {
    const domain = requestorEmail.split('@')[1]?.toLowerCase() || '';
    if (domain && !FREE_EMAIL_DOMAINS.has(domain)) {
      const domainTrials = dbStore.subscriptions.filter((s) => {
        if (!s.trialStartsAt || s.organizationId === orgId) return false;
        const memberIds = new Set(
          dbStore.memberships.filter((m) => m.organizationId === s.organizationId).map((m) => m.userId)
        );
        return dbStore.users.some(
          (u) => memberIds.has(u.id) && u.email.toLowerCase().endsWith(`@${domain}`)
        );
      }).length;
      if (domainTrials >= settings.trialAbuseControls.maxTrialsPerDomain) {
        return {
          eligible: false,
          reason: `Trial limit reached for domain "@${domain}" (${domainTrials}/${settings.trialAbuseControls.maxTrialsPerDomain}). Contact DSP Academy for an enterprise review.`,
        };
      }
    }
  }

  return { eligible: true, reason: 'Eligible for configurable free trial.' };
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

  const ownerMem = dbStore.memberships.find((m) => m.organizationId === orgId);
  const ownerUser = ownerMem ? dbStore.users.find((u) => u.id === ownerMem.userId) : undefined;
  const eligibility = checkTrialEligibility(orgId, ownerUser?.email);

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
    trialEligible: eligibility.eligible,
    trialEligibilityReason: eligibility.reason,
    meters,
    highestWarningTier,
    activeWarnings,
    liveAdSpendNotice: dbStore.platformSettings.liveAdSpendNotice,
    recentEvents: dbStore.subscriptionEvents
      .filter((e) => e.organizationId === orgId)
      .slice(0, 10),
    invoices: dbStore.invoices.filter((inv) => inv.organizationId === orgId).slice(0, 10),
  };
}

export function checkMutationAllowedAndQuota(
  orgId: string,
  metric?: UsageMetricKey,
  increment = 1
): {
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
} {
  const org = dbStore.organizations.find((o) => o.id === orgId);
  if (!org) {
    return { allowed: false, statusCode: 404, reason: 'Organization not found.' };
  }
  if (org.status === 'suspended') {
    return {
      allowed: false,
      statusCode: 403,
      reason: 'This organization is currently suspended by platform administration.',
    };
  }

  const lifecycle = evaluateSubscriptionLifecycle(orgId);
  if (lifecycle.isReadOnly) {
    return {
      allowed: false,
      statusCode: 402,
      reason:
        'Your free trial has expired and this workspace is in read-only mode. All your CRM leads, campaigns, and history are safely preserved—upgrade your plan to restore write access.',
      upgradePrompt: {
        trigger: 'trial_expired_read_only',
        warningTier: 100,
        lifecycleState: lifecycle.lifecycleState,
      },
    };
  }

  if (metric && lifecycle.subscription) {
    const plan =
      dbStore.subscriptionPlans.find(
        (p) => p.id === lifecycle.subscription!.planId || p.planKey === lifecycle.subscription!.planKey
      ) || null;
    const meters = computeUsageMeters(orgId, plan, lifecycle.subscription);
    const targetMeter = meters.find((m) => m.metric === metric);
    if (targetMeter && targetMeter.limit > 0 && targetMeter.used + increment > targetMeter.limit) {
      return {
        allowed: false,
        statusCode: 402,
        reason: `You have reached your ${targetMeter.label.toLowerCase()} limit (${targetMeter.used}/${targetMeter.limit}). Upgrade your plan to continue without interruption.`,
        upgradePrompt: {
          trigger: `${metric}_limit_reached`,
          currentUsed: targetMeter.used,
          limit: targetMeter.limit,
          warningTier: 100,
          lifecycleState: lifecycle.lifecycleState,
        },
      };
    }
  }

  return { allowed: true, statusCode: 200 };
}

export function incrementUsageCounter(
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
  const counter = getOrCreateUsageCounter(orgId);
  if (delta.aiRequests) counter.aiRequestsUsed += delta.aiRequests;
  if (delta.aiTokens) counter.aiTokensUsed += delta.aiTokens;
  if (delta.seats) counter.activeSeats += delta.seats;
  if (delta.adAccounts) counter.connectedAdAccounts += delta.adAccounts;
  if (delta.campaigns) counter.activeCampaigns += delta.campaigns;
  if (delta.workflows) counter.activeWorkflows += delta.workflows;
  if (delta.crmContacts) counter.crmContactsCount += delta.crmContacts;
  if (delta.storageMb) counter.storageUsedMb += delta.storageMb;
  counter.updatedAt = new Date().toISOString();
}

export function activateTrialForOrganization(params: {
  orgId: string;
  actorName: string;
  planKey?: string;
  overrideDays?: number;
  bypassAbuseCheck?: boolean;
  requestorEmail?: string;
}): { ok: boolean; error?: string; subscription?: OrganizationSubscriptionRecord } {
  const { orgId, actorName, planKey, overrideDays, bypassAbuseCheck, requestorEmail } = params;
  const org = dbStore.organizations.find((o) => o.id === orgId);
  if (!org) return { ok: false, error: 'Organization not found.' };

  if (!bypassAbuseCheck) {
    const elig = checkTrialEligibility(orgId, requestorEmail);
    if (!elig.eligible) return { ok: false, error: elig.reason };
  }

  const settings = dbStore.platformSettings;
  const chosenPlanKey = planKey || settings.defaultTrialPlanKey;
  const plan = dbStore.subscriptionPlans.find((p) => p.planKey === chosenPlanKey && p.isActive);
  if (!plan || !plan.trialEnabled) {
    return { ok: false, error: 'Selected subscription plan is not configured for free trials.' };
  }

  const days =
    overrideDays !== undefined
      ? overrideDays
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

  let sub = dbStore.subscriptions.find((s) => s.organizationId === orgId);
  if (!sub) {
    sub = {
      id: `sub-${Date.now()}`,
      organizationId: orgId,
      planId: plan.id,
      planKey: plan.planKey,
      planName: plan.name,
      status: 'trial',
      billingCycle: 'trial',
      lifecycleState: days <= settings.trialEndingSoonThresholdDays ? 'trial_ending_soon' : 'active_trial',
      expirationBehavior: plan.expirationBehavior || settings.defaultExpirationBehavior,
      trialEligibilityVerified: true,
      trialStartsAt: now.toISOString(),
      trialEndsAt: trialEnds.toISOString(),
      trialGraceEndsAt: graceEnds.toISOString(),
      currentPeriodStart: now.toISOString(),
      currentPeriodEnd: trialEnds.toISOString(),
      readOnlyLockedAt: null,
      convertedAt: null,
      cancelAtPeriodEnd: false,
      seatsLimit: settings.trialDefaultLimits.seats,
      updatedAt: now.toISOString(),
    };
    dbStore.subscriptions.push(sub);
  } else {
    sub.planId = plan.id;
    sub.planKey = plan.planKey;
    sub.planName = plan.name;
    sub.status = 'trial';
    sub.billingCycle = 'trial';
    sub.lifecycleState =
      days <= settings.trialEndingSoonThresholdDays ? 'trial_ending_soon' : 'active_trial';
    sub.trialStartsAt = now.toISOString();
    sub.trialEndsAt = trialEnds.toISOString();
    sub.trialGraceEndsAt = graceEnds.toISOString();
    sub.currentPeriodStart = now.toISOString();
    sub.currentPeriodEnd = trialEnds.toISOString();
    sub.readOnlyLockedAt = null;
    sub.updatedAt = now.toISOString();
  }

  org.status = 'trial';
  org.healthState = 'Trial';
  org.healthNote = `${days}-day trial active (${plan.name})`;
  org.entitledModules = Array.from(
    new Set([...plan.entitledModules, ...settings.trialDefaultModules].filter((m) =>
      plan.entitledModules.includes(m)
    ))
  );

  dbStore.subscriptionEvents.unshift({
    id: `sevt-${Date.now()}`,
    organizationId: orgId,
    subscriptionId: sub.id,
    eventType: 'trial_started',
    actorName,
    newStatus: 'trial',
    planKey: plan.planKey,
    details: `${days}-day configurable free trial started on ${plan.name} (grace ${graceDays}d, expiry mode: ${sub.expirationBehavior}).`,
    createdAt: now.toISOString(),
  });

  logAudit(
    orgId,
    actorName,
    'TRIAL_ACTIVATED',
    'organization_subscriptions',
    `Activated ${days}-day free trial on ${plan.name} for ${org.name}`,
    sub.id
  );

  return { ok: true, subscription: sub };
}

export function upgradeOrChangeSubscription(params: {
  orgId: string;
  planKey: string;
  billingCycle: 'monthly' | 'annual';
  actorName: string;
  paymentMethod?: string;
  isAdminOverride?: boolean;
}): {
  ok: boolean;
  error?: string;
  subscription?: OrganizationSubscriptionRecord;
  invoice?: InvoiceRecord;
  payment?: PaymentTransactionRecord;
} {
  const { orgId, planKey, billingCycle, actorName, paymentMethod, isAdminOverride } = params;
  const org = dbStore.organizations.find((o) => o.id === orgId);
  if (!org) return { ok: false, error: 'Organization not found.' };

  const plan = dbStore.subscriptionPlans.find((p) => p.planKey === planKey && p.isActive);
  if (!plan) return { ok: false, error: 'Requested subscription plan was not found or is inactive.' };

  const now = new Date();
  const periodDays = billingCycle === 'annual' ? 365 : 30;
  const periodEnd = new Date(now.getTime() + periodDays * 86400000);
  const priceMinor =
    billingCycle === 'annual'
      ? plan.annualPriceMinor || plan.monthlyPriceMinor * 10
      : plan.monthlyPriceMinor;

  let sub = dbStore.subscriptions.find((s) => s.organizationId === orgId);
  const wasTrial = sub?.status === 'trial';
  const prevStatus = sub?.status || 'none';

  if (!sub) {
    sub = {
      id: `sub-${Date.now()}`,
      organizationId: orgId,
      planId: plan.id,
      planKey: plan.planKey,
      planName: plan.name,
      status: 'active',
      billingCycle,
      lifecycleState: 'active',
      expirationBehavior: plan.expirationBehavior,
      trialEligibilityVerified: true,
      trialStartsAt: null,
      trialEndsAt: null,
      trialGraceEndsAt: null,
      currentPeriodStart: now.toISOString(),
      currentPeriodEnd: periodEnd.toISOString(),
      readOnlyLockedAt: null,
      convertedAt: now.toISOString(),
      cancelAtPeriodEnd: false,
      seatsLimit: plan.limits.users,
      updatedAt: now.toISOString(),
    };
    dbStore.subscriptions.push(sub);
  } else {
    sub.planId = plan.id;
    sub.planKey = plan.planKey;
    sub.planName = plan.name;
    sub.status = 'active';
    sub.billingCycle = billingCycle;
    sub.lifecycleState = 'active';
    sub.readOnlyLockedAt = null;
    sub.convertedAt = sub.convertedAt || now.toISOString();
    sub.currentPeriodStart = now.toISOString();
    sub.currentPeriodEnd = periodEnd.toISOString();
    sub.seatsLimit = plan.limits.users;
    sub.updatedAt = now.toISOString();
  }

  // Restore active workspace access & sync plan entitlements
  org.status = 'active';
  org.healthState = 'Active';
  org.healthNote = `${plan.name} subscription active`;
  org.monthlyValueMinor = billingCycle === 'annual' ? Math.round(priceMinor / 12) : priceMinor;
  org.entitledModules = Array.from(new Set(plan.entitledModules));

  const invNumber = `INV-DSP-${Math.floor(100000 + Math.random() * 899999)}`;
  const invoice: InvoiceRecord = {
    id: `inv-${Date.now()}`,
    organizationId: orgId,
    organizationName: org.name,
    subscriptionId: sub.id,
    invoiceNumber: invNumber,
    billingCycle,
    status: 'paid',
    currency: plan.currency,
    subtotalMinor: priceMinor,
    taxMinor: 0,
    discountMinor: 0,
    totalMinor: priceMinor,
    amountPaidMinor: priceMinor,
    issuedAt: now.toISOString(),
    dueAt: now.toISOString(),
    paidAt: now.toISOString(),
    description: `${plan.name} (${billingCycle}) subscription activation`,
  };
  dbStore.invoices.unshift(invoice);

  const payment: PaymentTransactionRecord = {
    id: `pay-${Date.now()}`,
    organizationId: orgId,
    organizationName: org.name,
    subscriptionId: sub.id,
    invoiceId: invoice.id,
    provider: isAdminOverride ? 'admin_billing' : 'paystack',
    providerReference: `DSP-PAY-${Date.now().toString().slice(-6)}`,
    paymentMethod: paymentMethod || (isAdminOverride ? 'Manual / Admin Assignment' : 'Card / Transfer'),
    currency: plan.currency,
    amountMinor: priceMinor,
    status: 'succeeded',
    paidAt: now.toISOString(),
    createdAt: now.toISOString(),
  };
  dbStore.paymentTransactions.unshift(payment);

  // Also keep Finance ledger in sync
  dbStore.financeTransactions.unshift({
    id: `fin-${Date.now()}`,
    organizationId: orgId,
    organizationName: org.name,
    payerOrSubject: `${org.name} — ${plan.name} (${billingCycle})`,
    transactionType: 'saas_subscription',
    ledgerBucket: 'saas_agency',
    amountMinor: priceMinor,
    currency: plan.currency,
    channel: payment.paymentMethod,
    reference: invNumber,
    status: 'verified',
    recordedAt: now.toISOString().replace('T', ' ').slice(0, 16),
  });

  dbStore.subscriptionEvents.unshift({
    id: `sevt-${Date.now()}`,
    organizationId: orgId,
    subscriptionId: sub.id,
    eventType: wasTrial ? 'trial_converted' : 'plan_upgraded',
    actorName,
    previousStatus: prevStatus,
    newStatus: 'active',
    planKey: plan.planKey,
    details: `${wasTrial ? 'Converted trial' : 'Upgraded plan'} to ${plan.name} (${billingCycle}); invoice ${invNumber} settled and write access confirmed.`,
    createdAt: now.toISOString(),
  });

  logAudit(
    orgId,
    actorName,
    wasTrial ? 'TRIAL_CONVERTED' : 'SUBSCRIPTION_UPGRADED',
    'organization_subscriptions',
    `${org.name} -> ${plan.name} (${billingCycle}), invoice ${invNumber}`,
    sub.id
  );

  return { ok: true, subscription: sub, invoice, payment };
}

export function sanitizePlatformTeamMember(m: PlatformTeamMemberRecord): PlatformTeamMemberRecord {
  return { ...m };
}
