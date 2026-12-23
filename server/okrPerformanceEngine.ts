import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  BaselineStatus,
  BiAiExecutionMode,
  BiEvidenceSummary,
  BiForecastData,
  DailyDeliverable,
  DailyPerformanceReport,
  DailyScoreBreakdown,
  DeliverableExecutionStatus,
  OkrKpi,
  StaffProfileRecord,
} from '../src/types/dspSmart.ts';
import { createOpenAiTextClient, type OpenAiTextClient } from './paddyArchitect.ts';
import { resolveAvailableAiCompletionTokensLive } from './trialEngine.ts';

export const AI_FORECAST_LABEL = 'AI FORECAST — INSUFFICIENT HISTORICAL DATA';

function round2(n: number): number {
  return Math.round((Number.isFinite(n) ? n : 0) * 100) / 100;
}

export function clampPercent(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return round2(Math.max(0, Math.min(100, n)));
}

/**
 * Pure, deterministic weighted daily performance calculator.
 * - Deduplicates deliverables by id so duplicate submissions never double-count.
 * - Never counts unapproved/returned items in approvedPercentage.
 * - Missing/pending deliverables stay unreported unless explicitly submitted.
 */
export function calculateDailyPerformanceScores(
  deliverables: Array<{
    id: string;
    weightPoints: number;
    executionStatus: DeliverableExecutionStatus;
    reviewStatus?: string | null;
    completionRatio?: number | null;
  }>,
  expectedThreshold = 85
): DailyScoreBreakdown {
  const dedupedMap = new Map<
    string,
    {
      id: string;
      weightPoints: number;
      executionStatus: DeliverableExecutionStatus;
      reviewStatus: string;
      completionRatio: number;
    }
  >();

  for (const item of deliverables) {
    if (!item?.id) continue;
    const weight = Number(item.weightPoints);
    if (!Number.isFinite(weight) || weight <= 0) continue;
    dedupedMap.set(item.id, {
      id: item.id,
      weightPoints: weight,
      executionStatus: item.executionStatus || 'pending',
      reviewStatus: String(item.reviewStatus || 'unreported'),
      completionRatio: Number.isFinite(Number(item.completionRatio))
        ? Math.max(0, Math.min(1, Number(item.completionRatio)))
        : 0,
    });
  }

  const uniqueItems = Array.from(dedupedMap.values());
  const totalAssignedWeight = round2(
    uniqueItems.reduce((sum, item) => sum + item.weightPoints, 0)
  );

  let reportedEarned = 0;
  let verifiedEarned = 0;
  let approvedEarned = 0;

  let completedCount = 0;
  let partialCount = 0;
  let incompleteCount = 0;
  let blockedCount = 0;
  let awaitingReviewCount = 0;
  let approvedCount = 0;
  let returnedCount = 0;
  let anyReported = false;

  for (const item of uniqueItems) {
    let ratio = 0;
    if (item.executionStatus === 'completed') {
      ratio = 1;
      completedCount += 1;
      anyReported = true;
    } else if (item.executionStatus === 'partially_completed') {
      ratio = item.completionRatio > 0 ? item.completionRatio : 0.5;
      partialCount += 1;
      anyReported = true;
    } else if (item.executionStatus === 'blocked') {
      ratio = 0;
      blockedCount += 1;
      anyReported = true;
    } else if (item.executionStatus === 'not_completed') {
      ratio = 0;
      incompleteCount += 1;
      anyReported = true;
    } else {
      // pending
      ratio = 0;
      incompleteCount += 1;
    }

    const earnedWeight = item.weightPoints * ratio;
    reportedEarned += earnedWeight;

    if (item.reviewStatus === 'approved') {
      approvedCount += 1;
      verifiedEarned += earnedWeight;
      approvedEarned += earnedWeight;
    } else if (item.reviewStatus === 'submitted_for_review') {
      awaitingReviewCount += 1;
      verifiedEarned += earnedWeight;
    } else if (item.reviewStatus === 'returned_for_correction') {
      returnedCount += 1;
    }
  }

  const reportedPercentage =
    totalAssignedWeight > 0 ? clampPercent((reportedEarned / totalAssignedWeight) * 100) : 0;
  const verifiedPercentage =
    totalAssignedWeight > 0 ? clampPercent((verifiedEarned / totalAssignedWeight) * 100) : 0;
  const approvedPercentage =
    totalAssignedWeight > 0 ? clampPercent((approvedEarned / totalAssignedWeight) * 100) : 0;

  let outcome: DailyScoreBreakdown['outcome'] = 'unreported';
  if (totalAssignedWeight > 0 && anyReported) {
    if (approvedCount > 0 && approvedCount === uniqueItems.length) {
      outcome = approvedPercentage >= expectedThreshold ? 'target_achieved' : 'below_target';
    } else if (awaitingReviewCount > 0 || returnedCount > 0) {
      outcome = 'awaiting_review';
    } else {
      outcome = reportedPercentage >= expectedThreshold ? 'target_achieved' : 'below_target';
    }
  }

  return {
    totalAssignedWeight,
    reportedPercentage,
    verifiedPercentage,
    approvedPercentage,
    expectedThreshold: round2(expectedThreshold),
    outcome,
    completedCount,
    partialCount,
    incompleteCount,
    blockedCount,
    awaitingReviewCount,
    approvedCount,
    returnedCount,
  };
}

export interface LiveOrgMetrics {
  organizationName: string;
  currency: string;
  crmTotalContacts: number;
  crmTotalOpportunities: number;
  crmQualifiedOrWonLeads: number;
  crmWonDeals: number;
  crmWonValueMinor: number;
  crmOpenPipelineMinor: number;
  crmConversionPercent: number | null;
  financeVerifiedRevenueMinor: number;
  financeVerifiedCount: number;
  adsCount: number;
  adsActiveSpendMinor: number;
  adsReportedConversions: number;
  marketingCampaignsCount: number;
  contentTotalCount: number;
  contentPublishedCount: number;
  staffCount: number;
  goalsCount: number;
  brandContextSummary: string;
}

function dedupeById<T extends { id?: string | null }>(rows: T[] | null | undefined): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const row of rows || []) {
    const id = row?.id ? String(row.id) : '';
    if (id) {
      if (seen.has(id)) continue;
      seen.add(id);
    }
    out.push(row);
  }
  return out;
}

const FRESH_WINDOW_DAYS = 180;

function countRecentRows(rows: Array<{ created_at?: string | null; updated_at?: string | null }>): {
  withTimestamp: number;
  recentCount: number;
} {
  const cutoffMs = Date.now() - FRESH_WINDOW_DAYS * 24 * 60 * 60 * 1000;
  let withTimestamp = 0;
  let recentCount = 0;
  for (const r of rows) {
    const raw = r.updated_at || r.created_at;
    if (!raw) continue;
    const ms = new Date(raw).getTime();
    if (!Number.isFinite(ms)) continue;
    withTimestamp += 1;
    if (ms >= cutoffMs) recentCount += 1;
  }
  return { withTimestamp, recentCount };
}

export async function collectBiBusinessEvidence(
  db: SupabaseClient,
  orgId: string
): Promise<{ evidence: BiEvidenceSummary; metrics: LiveOrgMetrics }> {
  const [
    orgRes,
    brandRes,
    knowledgeRes,
    contactsRes,
    oppsRes,
    financeRes,
    marketingRes,
    adsRes,
    contentRes,
    goalsRes,
    staffRes,
  ] = await Promise.all([
    db.from('organizations').select('id, name, currency, industry').eq('id', orgId).maybeSingle(),
    db
      .from('organization_brand_profiles')
      .select('business_name, primary_offer, target_audience, primary_conversion_goal, country')
      .eq('organization_id', orgId)
      .maybeSingle(),
    db
      .from('ai_knowledge_documents')
      .select('id, title, category')
      .eq('organization_id', orgId)
      .limit(10),
    db.from('contacts').select('id, status, created_at, updated_at').eq('organization_id', orgId),
    db
      .from('opportunities')
      .select('id, stage_name, estimated_value_minor, lead_source, created_at, updated_at')
      .eq('organization_id', orgId),
    db
      .from('finance_transactions')
      .select('id, status, transaction_type, amount_minor, created_at')
      .eq('organization_id', orgId),
    db.from('marketing_campaigns').select('id, status, created_at').eq('organization_id', orgId),
    db
      .from('ad_campaigns')
      .select('id, status, reported_spend_minor, reported_conversions, created_at, updated_at')
      .eq('organization_id', orgId),
    db.from('content_posts').select('id, status, created_at, updated_at').eq('organization_id', orgId),
    db.from('business_goals').select('id, title, status').eq('organization_id', orgId),
    db
      .from('staff_profiles')
      .select('id, employment_status')
      .eq('organization_id', orgId)
      .neq('employment_status', 'deactivated'),
  ]);

  const erroredSources: Array<{ source: string; message: string }> = [];
  const checkErr = (source: string, err: any) => {
    if (err) {
      erroredSources.push({
        source,
        message: String(err.message || err.code || 'Query failed'),
      });
      return true;
    }
    return false;
  };

  checkErr('organizations', orgRes.error);
  checkErr('organization_brand_profiles', brandRes.error);
  checkErr('ai_knowledge_documents', knowledgeRes.error);
  const contactsErr = checkErr('contacts', contactsRes.error);
  const oppsErr = checkErr('opportunities', oppsRes.error);
  const financeErr = checkErr('finance_transactions', financeRes.error);
  const marketingErr = checkErr('marketing_campaigns', marketingRes.error);
  const adsErr = checkErr('ad_campaigns', adsRes.error);
  const contentErr = checkErr('content_posts', contentRes.error);
  checkErr('business_goals', goalsRes.error);
  checkErr('staff_profiles', staffRes.error);

  const org = orgRes.error ? null : (orgRes.data as any);
  const brand = brandRes.error ? null : (brandRes.data as any);
  const knowledge = knowledgeRes.error ? [] : dedupeById((knowledgeRes.data || []) as any[]);
  const contacts = contactsErr ? [] : dedupeById((contactsRes.data || []) as any[]);
  const opps = oppsErr ? [] : dedupeById((oppsRes.data || []) as any[]);
  const finance = financeErr ? [] : dedupeById((financeRes.data || []) as any[]);
  const marketing = marketingErr ? [] : dedupeById((marketingRes.data || []) as any[]);
  const ads = adsErr ? [] : dedupeById((adsRes.data || []) as any[]);
  const content = contentErr ? [] : dedupeById((contentRes.data || []) as any[]);
  const goals = goalsRes.error ? [] : dedupeById((goalsRes.data || []) as any[]);
  const staff = staffRes.error ? [] : dedupeById((staffRes.data || []) as any[]);

  const currency = String(org?.currency || 'NGN');
  const validOpps = opps.filter((o) => Boolean(String(o.stage_name || '').trim()));
  const wonOpps = validOpps.filter((o) => o.stage_name === 'Won');
  const openOpps = validOpps.filter((o) => !['Won', 'Lost'].includes(String(o.stage_name || '')));
  const qualifiedOrWon = validOpps.filter((o) =>
    ['Qualified', 'Consultation/Demo', 'Proposal Sent', 'Negotiation', 'Won'].includes(
      String(o.stage_name || '')
    )
  );
  const crmWonValueMinor = wonOpps.reduce(
    (s, o) => s + Math.max(0, Number(o.estimated_value_minor) || 0),
    0
  );
  const crmOpenPipelineMinor = openOpps.reduce(
    (s, o) => s + Math.max(0, Number(o.estimated_value_minor) || 0),
    0
  );
  const crmConversionPercent =
    validOpps.length > 0 ? round2((wonOpps.length / validOpps.length) * 100) : null;

  const verifiedFinance = finance.filter(
    (f) =>
      f.status === 'verified' &&
      f.transaction_type !== 'refund' &&
      Number.isFinite(Number(f.amount_minor)) &&
      Number(f.amount_minor) > 0
  );
  const financeVerifiedRevenueMinor = verifiedFinance.reduce(
    (s, f) => s + (Number(f.amount_minor) || 0),
    0
  );

  const validAds = ads.filter(
    (a) =>
      (Number(a.reported_spend_minor) || 0) > 0 || (Number(a.reported_conversions) || 0) > 0
  );
  const adsActiveSpendMinor = ads.reduce(
    (s, a) => s + Math.max(0, Number(a.reported_spend_minor) || 0),
    0
  );
  const adsReportedConversions = ads.reduce(
    (s, a) => s + Math.max(0, Number(a.reported_conversions) || 0),
    0
  );
  const contentPublishedCount = content.filter((c) => c.status === 'published').length;

  const modulesAnalyzed: string[] = [];
  const metricsAvailable: BiEvidenceSummary['metricsAvailable'] = [];
  const metricsUnavailable: string[] = [];
  const sourceStatus: NonNullable<BiEvidenceSummary['sourceStatus']> = [];
  let verifiedOperationalModules = 0;

  // 1. CRM & Pipeline independent evaluation
  const crmFreshness = countRecentRows([...contacts, ...validOpps]);
  const crmStale = crmFreshness.withTimestamp > 0 && crmFreshness.recentCount === 0;
  const crmTotal = contacts.length + validOpps.length;
  if (contactsErr && oppsErr) {
    sourceStatus.push({
      module: 'CRM & Pipeline',
      source: 'contacts, opportunities',
      status: 'error',
      recordCount: 0,
      detail: 'CRM queries failed; data unavailable rather than zero.',
    });
    metricsUnavailable.push('CRM & Pipeline (query failed — unavailable)');
  } else if (crmStale) {
    sourceStatus.push({
      module: 'CRM & Pipeline',
      source: 'contacts, opportunities',
      status: 'insufficient',
      recordCount: crmTotal,
      recentRecordCount: crmFreshness.recentCount,
      detail: `All ${crmTotal} CRM records are older than ${FRESH_WINDOW_DAYS} days.`,
    });
    metricsUnavailable.push(`CRM & Pipeline (records older than ${FRESH_WINDOW_DAYS} days)`);
  } else if (validOpps.length >= 1 || contacts.length >= 2) {
    verifiedOperationalModules += 1;
    modulesAnalyzed.push('CRM & Pipeline');
    metricsAvailable.push(
      { label: 'CRM Contacts', value: String(contacts.length), source: 'contacts' },
      { label: 'Pipeline Opportunities', value: String(validOpps.length), source: 'opportunities' },
      { label: 'Won Deals', value: String(wonOpps.length), source: 'opportunities' }
    );
    if (crmConversionPercent !== null) {
      metricsAvailable.push({
        label: 'Lead-to-Won Rate',
        value: `${crmConversionPercent}%`,
        source: 'opportunities',
      });
    }
    sourceStatus.push({
      module: 'CRM & Pipeline',
      source: 'contacts, opportunities',
      status: 'verified',
      recordCount: crmTotal,
      recentRecordCount: crmFreshness.withTimestamp > 0 ? crmFreshness.recentCount : crmTotal,
      detail: `${contacts.length} unique contacts and ${validOpps.length} pipeline opportunities verified.`,
    });
  } else {
    sourceStatus.push({
      module: 'CRM & Pipeline',
      source: 'contacts, opportunities',
      status: crmTotal === 0 ? 'empty' : 'insufficient',
      recordCount: crmTotal,
      detail: crmTotal === 0 ? 'No contacts or opportunities recorded.' : 'Insufficient CRM volume for baseline.',
    });
    metricsUnavailable.push('CRM & Pipeline (insufficient recorded contacts or opportunities yet)');
  }

  // 2. Finance independent evaluation
  const finFreshness = countRecentRows(verifiedFinance);
  const finStale = finFreshness.withTimestamp > 0 && finFreshness.recentCount === 0;
  if (financeErr) {
    sourceStatus.push({
      module: 'Finance',
      source: 'finance_transactions',
      status: 'error',
      recordCount: 0,
      detail: 'Finance query failed; data unavailable.',
    });
    metricsUnavailable.push('Verified Revenue (query failed — unavailable)');
  } else if (finStale) {
    sourceStatus.push({
      module: 'Finance',
      source: 'finance_transactions',
      status: 'insufficient',
      recordCount: verifiedFinance.length,
      recentRecordCount: 0,
      detail: `Verified transactions are older than ${FRESH_WINDOW_DAYS} days.`,
    });
    metricsUnavailable.push(`Verified Revenue (no transactions within ${FRESH_WINDOW_DAYS} days)`);
  } else if (verifiedFinance.length > 0 && financeVerifiedRevenueMinor > 0) {
    verifiedOperationalModules += 1;
    modulesAnalyzed.push('Finance');
    metricsAvailable.push({
      label: `Verified Revenue (${currency})`,
      value: String(round2(financeVerifiedRevenueMinor / 100)),
      source: 'finance_transactions',
    });
    sourceStatus.push({
      module: 'Finance',
      source: 'finance_transactions',
      status: 'verified',
      recordCount: verifiedFinance.length,
      recentRecordCount: finFreshness.withTimestamp > 0 ? finFreshness.recentCount : verifiedFinance.length,
      detail: `${verifiedFinance.length} positive verified transaction(s) recorded.`,
    });
  } else {
    sourceStatus.push({
      module: 'Finance',
      source: 'finance_transactions',
      status: 'empty',
      recordCount: 0,
      detail: 'No positive verified finance transactions recorded.',
    });
    metricsUnavailable.push('Verified Revenue (no verified finance transactions recorded yet)');
  }

  // 3. Paid Ads independent evaluation
  const adsFreshness = countRecentRows(validAds);
  const adsStale = adsFreshness.withTimestamp > 0 && adsFreshness.recentCount === 0;
  if (adsErr) {
    sourceStatus.push({
      module: 'Paid Advertising',
      source: 'ad_campaigns',
      status: 'error',
      recordCount: 0,
      detail: 'Ad campaigns query failed; data unavailable.',
    });
    metricsUnavailable.push('Paid Advertising (query failed — unavailable)');
  } else if (adsStale) {
    sourceStatus.push({
      module: 'Paid Advertising',
      source: 'ad_campaigns',
      status: 'insufficient',
      recordCount: validAds.length,
      recentRecordCount: 0,
      detail: `Tracked ad campaigns are older than ${FRESH_WINDOW_DAYS} days.`,
    });
    metricsUnavailable.push(`Paid Advertising (campaigns older than ${FRESH_WINDOW_DAYS} days)`);
  } else if (validAds.length > 0) {
    verifiedOperationalModules += 1;
    modulesAnalyzed.push('Paid Advertising');
    metricsAvailable.push({
      label: 'Tracked Ad Campaigns',
      value: `${validAds.length} campaigns (${adsReportedConversions} tracked conversions)`,
      source: 'ad_campaigns',
    });
    sourceStatus.push({
      module: 'Paid Advertising',
      source: 'ad_campaigns',
      status: 'verified',
      recordCount: validAds.length,
      recentRecordCount: adsFreshness.withTimestamp > 0 ? adsFreshness.recentCount : validAds.length,
      detail: `${validAds.length} campaign(s) with spend or conversion metrics.`,
    });
  } else {
    sourceStatus.push({
      module: 'Paid Advertising',
      source: 'ad_campaigns',
      status: ads.length === 0 ? 'empty' : 'insufficient',
      recordCount: ads.length,
      detail: ads.length === 0 ? 'No ad campaigns recorded.' : 'Ad campaigns have zero tracked spend and conversions.',
    });
    metricsUnavailable.push('Paid Advertising (no tracked ad campaigns with spend/conversions yet)');
  }

  // 4. Content & Marketing independent evaluation
  const cmRows = [...content, ...marketing];
  const cmFreshness = countRecentRows(cmRows);
  const cmStale = cmFreshness.withTimestamp > 0 && cmFreshness.recentCount === 0;
  if (contentErr && marketingErr) {
    sourceStatus.push({
      module: 'Content & Marketing',
      source: 'content_posts, marketing_campaigns',
      status: 'error',
      recordCount: 0,
      detail: 'Content & marketing queries failed; data unavailable.',
    });
    metricsUnavailable.push('Content & Marketing (query failed — unavailable)');
  } else if (cmStale) {
    sourceStatus.push({
      module: 'Content & Marketing',
      source: 'content_posts, marketing_campaigns',
      status: 'insufficient',
      recordCount: cmRows.length,
      recentRecordCount: 0,
      detail: `Content/marketing records are older than ${FRESH_WINDOW_DAYS} days.`,
    });
    metricsUnavailable.push(`Content & Marketing (activity older than ${FRESH_WINDOW_DAYS} days)`);
  } else if (content.length > 0 || marketing.length > 0) {
    verifiedOperationalModules += 1;
    modulesAnalyzed.push('Content & Marketing');
    metricsAvailable.push({
      label: 'Content & Marketing Activity',
      value: `${contentPublishedCount}/${content.length} published posts, ${marketing.length} campaigns`,
      source: 'content_posts / marketing_campaigns',
    });
    sourceStatus.push({
      module: 'Content & Marketing',
      source: 'content_posts, marketing_campaigns',
      status: 'verified',
      recordCount: cmRows.length,
      recentRecordCount: cmFreshness.withTimestamp > 0 ? cmFreshness.recentCount : cmRows.length,
      detail: `${content.length} content post(s) and ${marketing.length} marketing campaign(s) verified.`,
    });
  } else {
    sourceStatus.push({
      module: 'Content & Marketing',
      source: 'content_posts, marketing_campaigns',
      status: 'empty',
      recordCount: 0,
      detail: 'No content posts or marketing campaigns recorded.',
    });
    metricsUnavailable.push('Content & Marketing (no content posts or marketing campaigns recorded yet)');
  }

  if (brand || knowledge.length > 0) {
    modulesAnalyzed.push('Brand & Knowledge Base');
  }

  const operationalSignals =
    contacts.length +
    validOpps.length +
    verifiedFinance.length +
    validAds.length +
    content.length +
    marketing.length;
  const hasSufficientHistoricalData =
    verifiedOperationalModules >= 2 && operationalSignals >= 3;
  const evidenceMode: BiAiExecutionMode = hasSufficientHistoricalData
    ? 'evidence_based'
    : 'forecast';

  let modeReason = '';
  if (hasSufficientHistoricalData) {
    modeReason =
      erroredSources.length > 0
        ? `Evidence-based plan built from ${verifiedOperationalModules} verified modules (${operationalSignals} valid records); ${erroredSources.length} auxiliary source(s) failed to load and were excluded rather than zeroed.`
        : `Evidence-based plan verified across ${verifiedOperationalModules} independent workspace modules (${operationalSignals} valid records).`;
  } else if (erroredSources.length > 0 && verifiedOperationalModules < 2) {
    modeReason = `Forecast mode active because ${erroredSources.length} workspace data query failed (${erroredSources.map((s) => s.source).join(', ')}) and fewer than 2 verified operational modules passed freshness & quality checks.`;
  } else {
    modeReason = `Forecast mode active: only ${verifiedOperationalModules} operational module(s) met minimum quality and recency checks (at least 2 independent modules and 3 valid records required).`;
  }

  const brandParts: string[] = [];
  if (brand?.business_name) brandParts.push(`Brand: ${brand.business_name}`);
  if (org?.industry) brandParts.push(`Industry: ${org.industry}`);
  if (brand?.primary_offer) brandParts.push(`Primary offer: ${brand.primary_offer}`);
  if (brand?.target_audience) brandParts.push(`Audience: ${brand.target_audience}`);
  if (brand?.primary_conversion_goal) {
    brandParts.push(`Primary conversion goal: ${brand.primary_conversion_goal}`);
  }
  if (knowledge.length > 0) {
    brandParts.push(
      `Knowledge docs: ${knowledge.map((k) => `${k.title} (${k.category})`).join(', ')}`
    );
  }

  const evidence: BiEvidenceSummary = {
    evidenceMode,
    hasSufficientHistoricalData,
    modulesAnalyzed,
    metricsAvailable,
    metricsUnavailable,
    assumptionsMade: hasSufficientHistoricalData
      ? []
      : [
          'Workspace lacks sufficient verified historical records across multiple modules; baselines are marked unknown/forecast.',
          'Daily targets and weekly milestones are forward-looking projections requiring admin validation.',
        ],
    additionalInformationRequired: hasSufficientHistoricalData
      ? metricsUnavailable
      : [
          'Historical lead volume and conversion baseline from CRM or past campaigns',
          'Verified revenue / average deal size in Finance',
          'Available team capacity, budget allocation, and channel readiness',
          ...metricsUnavailable,
        ],
    forecastLabel: hasSufficientHistoricalData ? null : AI_FORECAST_LABEL,
    modeReason,
    erroredSources,
    sourceStatus,
  };

  return {
    evidence,
    metrics: {
      organizationName: String(org?.name || 'Workspace'),
      currency,
      crmTotalContacts: contacts.length,
      crmTotalOpportunities: validOpps.length,
      crmQualifiedOrWonLeads: qualifiedOrWon.length,
      crmWonDeals: wonOpps.length,
      crmWonValueMinor,
      crmOpenPipelineMinor,
      crmConversionPercent,
      financeVerifiedRevenueMinor,
      financeVerifiedCount: verifiedFinance.length,
      adsCount: validAds.length,
      adsActiveSpendMinor,
      adsReportedConversions,
      marketingCampaignsCount: marketing.length,
      contentTotalCount: content.length,
      contentPublishedCount,
      staffCount: staff.length,
      goalsCount: goals.length,
      brandContextSummary: brandParts.join(' | '),
    },
  };
}

export async function syncLiveKpisFromDb(
  db: SupabaseClient,
  orgId: string
): Promise<{ syncedCount: number; updatedKpis: any[] }> {
  const { metrics } = await collectBiBusinessEvidence(db, orgId);
  const { data: kpis, error } = await db
    .from('okr_kpis')
    .select('*')
    .eq('organization_id', orgId);
  if (error || !kpis || kpis.length === 0) {
    return { syncedCount: 0, updatedKpis: [] };
  }

  const resolveMetricValue = (
    sourceType: string,
    queryKey: string | null
  ): number | null => {
    const key = String(queryKey || '').toLowerCase();
    if (sourceType === 'system_crm') {
      if (key === 'crm_total_contacts') return metrics.crmTotalContacts;
      if (key === 'crm_qualified_or_won_leads') return metrics.crmQualifiedOrWonLeads;
      if (key === 'crm_won_deals') return metrics.crmWonDeals;
      if (key === 'crm_won_value_minor') return round2(metrics.crmWonValueMinor / 100);
      return metrics.crmTotalOpportunities;
    }
    if (sourceType === 'system_finance') {
      return round2(metrics.financeVerifiedRevenueMinor / 100);
    }
    if (sourceType === 'system_ads') {
      if (key === 'ads_active_spend_minor') return round2(metrics.adsActiveSpendMinor / 100);
      return metrics.adsReportedConversions;
    }
    if (sourceType === 'system_content') {
      if (key === 'content_total_count') return metrics.contentTotalCount;
      return metrics.contentPublishedCount;
    }
    return null;
  };

  const nowIso = new Date().toISOString();
  const updatedKpis: any[] = [];
  const touchedKrIds = new Set<string>();

  for (const kpi of kpis as any[]) {
    if (kpi.measurement_source_type === 'manual_reported') continue;
    const liveVal = resolveMetricValue(
      kpi.measurement_source_type,
      kpi.measurement_query_key
    );
    if (liveVal === null) continue;

    const { data: updated } = await db
      .from('okr_kpis')
      .update({
        current_value: liveVal,
        last_synced_at: nowIso,
      })
      .eq('id', kpi.id)
      .eq('organization_id', orgId)
      .select('*')
      .maybeSingle();
    if (updated) {
      updatedKpis.push(updated);
      touchedKrIds.add(String(kpi.key_result_id));
    }
  }

  for (const krId of touchedKrIds) {
    const { data: krKpis } = await db
      .from('okr_kpis')
      .select('current_value, target_value')
      .eq('organization_id', orgId)
      .eq('key_result_id', krId);
    if (!krKpis || krKpis.length === 0) continue;
    const avgRatio =
      krKpis.reduce((sum, item: any) => {
        const target = Number(item.target_value) || 0;
        if (target <= 0) return sum;
        return sum + Math.min(1, Math.max(0, Number(item.current_value || 0) / target));
      }, 0) / krKpis.length;
    const progressPercent = clampPercent(avgRatio * 100);
    await db
      .from('okr_key_results')
      .update({
        progress_percent: progressPercent,
        status:
          progressPercent >= 100
            ? 'achieved'
            : progressPercent >= 60
            ? 'on_track'
            : 'at_risk',
      })
      .eq('id', krId)
      .eq('organization_id', orgId);
  }

  return { syncedCount: updatedKpis.length, updatedKpis };
}

export interface GeneratedExecutionPlan {
  evidenceMode: BiAiExecutionMode;
  objective: {
    title: string;
    description: string;
    timeframeLabel: string;
  };
  keyResults: Array<{
    title: string;
    description: string;
    baselineValue: number | null;
    baselineStatus: BaselineStatus;
    targetValue: number;
    unit: string;
    measurementMethod: string;
    dataSource: string;
    reportingFrequency: 'daily' | 'weekly' | 'monthly';
    ownerStaffId: string | null;
  }>;
  kpis: Array<{
    keyResultIndex: number;
    name: string;
    description: string;
    unit: string;
    baselineValue: number | null;
    baselineStatus: BaselineStatus;
    targetValue: number;
    reportingFrequency: 'daily' | 'weekly' | 'monthly';
    measurementSourceType: OkrKpi['measurementSourceType'];
    measurementQueryKey: string;
    successThreshold: number;
    ownerStaffId: string | null;
  }>;
  dailyDeliverables: Array<{
    keyResultIndex: number;
    kpiIndex: number | null;
    assignedStaffId: string | null;
    title: string;
    instructions: string;
    expectedOutput: string;
    successCriteria: string[];
    dayOffset: number;
    dueTime: string;
    priority: 'low' | 'medium' | 'high' | 'critical';
    weightPoints: number;
    requiresEvidence: boolean;
    expectedKrContribution: string;
  }>;
  forecastData: BiForecastData | null;
  modelUsed: string;
}

const VALID_QUERY_KEYS = new Set([
  'crm_total_contacts',
  'crm_qualified_or_won_leads',
  'crm_won_deals',
  'crm_won_value_minor',
  'finance_verified_revenue_minor',
  'ads_active_spend_minor',
  'ads_reported_conversions',
  'content_published_count',
  'content_total_count',
  'manual',
]);

function normalizeSourceType(raw: string): OkrKpi['measurementSourceType'] {
  if (
    raw === 'system_crm' ||
    raw === 'system_finance' ||
    raw === 'system_ads' ||
    raw === 'system_content' ||
    raw === 'manual_reported'
  ) {
    return raw;
  }
  return 'manual_reported';
}

function normalizeStaffId(raw: unknown, allowedStaffIds: Set<string>, fallbackId: string | null): string | null {
  if (typeof raw === 'string' && allowedStaffIds.has(raw)) {
    return raw;
  }
  return fallbackId;
}

export async function generateGoalExecutionPlanAi(params: {
  db?: SupabaseClient;
  orgId?: string;
  goal: {
    id: string;
    title: string;
    description: string;
    target_value: number;
    current_value: number;
    unit: string;
    starts_on?: string | null;
    due_on?: string | null;
  };
  evidence: BiEvidenceSummary;
  metrics: LiveOrgMetrics;
  staffList: StaffProfileRecord[];
  userAssumptions?: string;
  textClient?: OpenAiTextClient;
}): Promise<GeneratedExecutionPlan> {
  const { goal, evidence, metrics, staffList, userAssumptions, textClient } = params;
  const activeStaff = staffList.filter((s) => s.employmentStatus !== 'deactivated');
  const allowedStaffIds = new Set(activeStaff.map((s) => s.id));
  const defaultStaffId = activeStaff[0]?.id || null;

  const client = textClient ?? createOpenAiTextClient();

  const staffContext = activeStaff.map((s) => ({
    id: s.id,
    name: s.fullName,
    department: s.department,
    jobTitle: s.jobTitle,
    roleKey: s.roleKey,
  }));

  const systemInstruction = `You are Paddy AI, an enterprise Operations & OKR Execution Architect for DSP SMART.
Return strictly valid JSON.
Critical rules:
1. NEVER invent historical metrics, baselines, revenue, or conversion rates when evidence is missing.
2. When evidenceMode is "forecast", every unknown baseline must have baselineStatus="unknown" or "forecast" and baselineValue=null, and forecastData MUST begin forecastLabel with "${AI_FORECAST_LABEL}".
3. Key Results must be outcome-oriented and measurable (2 to 4 Key Results).
4. Daily Deliverables MUST be concrete, specific, verifiable daily execution tasks with clear expectedOutput and at least 2 concrete successCriteria checks (NEVER vague tasks like "work on marketing" or "follow up on leads" without counts, targets, and concrete output).
5. Use only staff ids from the provided staffList (or null if no staff exist).
6. measurementSourceType must be one of: system_crm, system_finance, system_ads, system_content, manual_reported.
7. measurementQueryKey must be one of: crm_total_contacts, crm_qualified_or_won_leads, crm_won_deals, crm_won_value_minor, finance_verified_revenue_minor, ads_active_spend_minor, ads_reported_conversions, content_published_count, manual.`;

  const prompt = JSON.stringify({
    task: 'Generate a complete OKR Execution Plan (Objective, Key Results, KPIs, Daily Deliverables, and Forecast if data is insufficient).',
    goal: {
      title: goal.title,
      description: goal.description,
      targetValue: goal.target_value,
      currentValue: goal.current_value,
      unit: goal.unit,
      startsOn: goal.starts_on || null,
      dueOn: goal.due_on || null,
    },
    evidenceMode: evidence.evidenceMode,
    evidenceSummary: evidence,
    liveMetrics: metrics,
    userAssumptions: userAssumptions || null,
    staffList: staffContext,
    requiredJsonSchema: {
      objective: {
        title: 'string',
        description: 'string',
        timeframeLabel: 'string',
      },
      keyResults: [
        {
          title: 'string',
          description: 'string',
          baselineValue: 'number | null',
          baselineStatus: 'measured | unknown | forecast',
          targetValue: 'number',
          unit: 'string',
          measurementMethod: 'string',
          dataSource: 'string',
          reportingFrequency: 'daily | weekly | monthly',
          ownerStaffId: 'string | null',
        },
      ],
      kpis: [
        {
          keyResultIndex: 'number (0-based index into keyResults)',
          name: 'string',
          description: 'string',
          unit: 'string',
          baselineValue: 'number | null',
          baselineStatus: 'measured | unknown | forecast',
          targetValue: 'number',
          reportingFrequency: 'daily | weekly | monthly',
          measurementSourceType:
            'system_crm | system_finance | system_ads | system_content | manual_reported',
          measurementQueryKey: 'string',
          successThreshold: 'number (default 85)',
          ownerStaffId: 'string | null',
        },
      ],
      dailyDeliverables: [
        {
          keyResultIndex: 'number',
          kpiIndex: 'number | null',
          assignedStaffId: 'string | null',
          title: 'string (specific concrete action with volume/deliverable)',
          instructions: 'string',
          expectedOutput: 'string',
          successCriteria: ['string', 'string'],
          dayOffset: 'number (0 to 4)',
          dueTime: 'string (e.g. 17:00)',
          priority: 'low | medium | high | critical',
          weightPoints: 'number (1 to 100)',
          requiresEvidence: 'boolean',
          expectedKrContribution: 'string',
        },
      ],
      forecastData:
        evidence.evidenceMode === 'forecast'
          ? {
              forecastLabel: AI_FORECAST_LABEL,
              confidenceLevel: 'low | medium | high',
              proposedBaselineAssumptions: ['string'],
              expectedTargetRange: 'string',
              estimatedDailyActivityRequirements: ['string'],
              estimatedWeeklyMilestones: [{ week: 1, milestone: 'string', targetMetric: 'string' }],
              requiredResources: ['string'],
              majorRisks: ['string'],
              dataRequiredToImproveAccuracy: ['string'],
            }
          : null,
    },
  });

  const maxCompletionTokens = params.db && params.orgId
    ? await resolveAvailableAiCompletionTokensLive(params.db, params.orgId, systemInstruction, prompt, 8192)
    : undefined;
  const aiResult = await client.generateJson({ systemInstruction, prompt, maxCompletionTokens });
  const raw = aiResult.data || {};

  const objectiveTitle =
    typeof raw.objective?.title === 'string' && raw.objective.title.trim().length >= 3
      ? raw.objective.title.trim()
      : `Achieve ${goal.title} (${goal.target_value} ${goal.unit})`;
  const objectiveDescription =
    typeof raw.objective?.description === 'string' && raw.objective.description.trim()
      ? raw.objective.description.trim()
      : goal.description || `Structured execution roadmap toward ${goal.title}.`;
  const timeframeLabel =
    typeof raw.objective?.timeframeLabel === 'string' && raw.objective.timeframeLabel.trim()
      ? raw.objective.timeframeLabel.trim()
      : goal.due_on
      ? `Target by ${goal.due_on}`
      : '90 days';

  const rawKrs = Array.isArray(raw.keyResults) ? raw.keyResults : [];
  const keyResults = (rawKrs.length > 0
    ? rawKrs
    : [
        {
          title: `Deliver ${goal.target_value} ${goal.unit} toward ${goal.title}`,
          description: goal.description || 'Primary measurable business outcome.',
          baselineValue: evidence.hasSufficientHistoricalData ? goal.current_value : null,
          baselineStatus: evidence.hasSufficientHistoricalData ? 'measured' : 'unknown',
          targetValue: Number(goal.target_value) || 100,
          unit: goal.unit || 'count',
          measurementMethod: 'Verified CRM and workspace activity records',
          dataSource: 'CRM & Operational Reports',
          reportingFrequency: 'weekly',
          ownerStaffId: defaultStaffId,
        },
      ]
  )
    .slice(0, 5)
    .map((kr: any, idx: number) => {
      const fallbackStaff =
        activeStaff.length > 0 ? activeStaff[idx % activeStaff.length].id : null;
      const baselineStatus: BaselineStatus =
        kr.baselineStatus === 'measured' && evidence.hasSufficientHistoricalData
          ? 'measured'
          : kr.baselineStatus === 'forecast'
          ? 'forecast'
          : evidence.hasSufficientHistoricalData
          ? 'measured'
          : 'unknown';
      const baselineValue =
        baselineStatus === 'unknown' || kr.baselineValue === null || kr.baselineValue === undefined
          ? null
          : Number.isFinite(Number(kr.baselineValue))
          ? Number(kr.baselineValue)
          : null;
      const targetValue =
        Number.isFinite(Number(kr.targetValue)) && Number(kr.targetValue) !== 0
          ? Number(kr.targetValue)
          : Number(goal.target_value) || 100;

      return {
        title: String(kr.title || `Key Result ${idx + 1}`).trim().slice(0, 230),
        description: String(kr.description || '').trim(),
        baselineValue,
        baselineStatus,
        targetValue,
        unit: String(kr.unit || goal.unit || 'count').trim(),
        measurementMethod: String(kr.measurementMethod || 'Tracked execution KPIs').trim(),
        dataSource: String(kr.dataSource || 'Workspace telemetry').trim(),
        reportingFrequency:
          kr.reportingFrequency === 'daily' ||
          kr.reportingFrequency === 'weekly' ||
          kr.reportingFrequency === 'monthly'
            ? kr.reportingFrequency
            : 'weekly',
        ownerStaffId: normalizeStaffId(kr.ownerStaffId, allowedStaffIds, fallbackStaff),
      };
    });

  const rawKpis = Array.isArray(raw.kpis) ? raw.kpis : [];
  const kpis = (rawKpis.length > 0
    ? rawKpis
    : keyResults.map((kr: any, idx: number) => ({
        keyResultIndex: idx,
        name: `${kr.title} tracker`,
        description: kr.measurementMethod,
        unit: kr.unit,
        baselineValue: kr.baselineValue,
        baselineStatus: kr.baselineStatus,
        targetValue: kr.targetValue,
        reportingFrequency: 'daily',
        measurementSourceType: 'manual_reported',
        measurementQueryKey: 'manual',
        successThreshold: 85,
        ownerStaffId: kr.ownerStaffId,
      }))
  )
    .slice(0, 8)
    .map((kpi: any, idx: number) => {
      const krIdx =
        Number.isInteger(Number(kpi.keyResultIndex)) &&
        Number(kpi.keyResultIndex) >= 0 &&
        Number(kpi.keyResultIndex) < keyResults.length
          ? Number(kpi.keyResultIndex)
          : idx % keyResults.length;
      const parentKr = keyResults[krIdx];
      const sourceType = normalizeSourceType(String(kpi.measurementSourceType || 'manual_reported'));
      const queryKey = VALID_QUERY_KEYS.has(String(kpi.measurementQueryKey || ''))
        ? String(kpi.measurementQueryKey)
        : 'manual';
      const baselineStatus: BaselineStatus =
        kpi.baselineStatus === 'measured' && evidence.hasSufficientHistoricalData
          ? 'measured'
          : kpi.baselineStatus === 'forecast'
          ? 'forecast'
          : parentKr.baselineStatus;
      return {
        keyResultIndex: krIdx,
        name: String(kpi.name || `KPI ${idx + 1}`).trim().slice(0, 175),
        description: String(kpi.description || parentKr.measurementMethod).trim(),
        unit: String(kpi.unit || parentKr.unit || 'count').trim(),
        baselineValue:
          baselineStatus === 'unknown' || kpi.baselineValue === null || kpi.baselineValue === undefined
            ? null
            : Number.isFinite(Number(kpi.baselineValue))
            ? Number(kpi.baselineValue)
            : null,
        baselineStatus,
        targetValue:
          Number.isFinite(Number(kpi.targetValue)) && Number(kpi.targetValue) !== 0
            ? Number(kpi.targetValue)
            : parentKr.targetValue,
        reportingFrequency:
          kpi.reportingFrequency === 'daily' ||
          kpi.reportingFrequency === 'weekly' ||
          kpi.reportingFrequency === 'monthly'
            ? kpi.reportingFrequency
            : 'daily',
        measurementSourceType: sourceType,
        measurementQueryKey: queryKey,
        successThreshold:
          Number.isFinite(Number(kpi.successThreshold)) && Number(kpi.successThreshold) > 0
            ? Math.min(100, Number(kpi.successThreshold))
            : 85,
        ownerStaffId: normalizeStaffId(kpi.ownerStaffId, allowedStaffIds, parentKr.ownerStaffId),
      };
    });

  const rawDelivs = Array.isArray(raw.dailyDeliverables) ? raw.dailyDeliverables : [];
  const dailyDeliverables = (rawDelivs.length > 0
    ? rawDelivs
    : [
        {
          keyResultIndex: 0,
          kpiIndex: 0,
          assignedStaffId: defaultStaffId,
          title: `Complete 10 targeted outreach / execution steps for ${goal.title}`,
          instructions: 'Execute documented outreach and log verifiable activity in CRM.',
          expectedOutput: '10 completed records logged with timestamps and notes.',
          successCriteria: [
            'All 10 target activities completed and recorded before 17:00',
            'Evidence summary or CRM links attached',
          ],
          dayOffset: 0,
          dueTime: '17:00',
          priority: 'high',
          weightPoints: 40,
          requiresEvidence: true,
          expectedKrContribution: `Advances ${keyResults[0].title}`,
        },
        {
          keyResultIndex: 0,
          kpiIndex: 0,
          assignedStaffId: defaultStaffId,
          title: `Audit pipeline blockers and submit EOD metric summary`,
          instructions: 'Review active leads/deliverables and flag any blocked dependencies.',
          expectedOutput: 'Written blocker summary and updated KPI progress note.',
          successCriteria: [
            'Pipeline items updated to accurate current stage',
            'Any stalled items tagged with next action',
          ],
          dayOffset: 0,
          dueTime: '17:30',
          priority: 'medium',
          weightPoints: 30,
          requiresEvidence: false,
          expectedKrContribution: 'Protects conversion velocity',
        },
      ]
  )
    .slice(0, 14)
    .map((deliv: any, idx: number) => {
      const krIdx =
        Number.isInteger(Number(deliv.keyResultIndex)) &&
        Number(deliv.keyResultIndex) >= 0 &&
        Number(deliv.keyResultIndex) < keyResults.length
          ? Number(deliv.keyResultIndex)
          : idx % keyResults.length;
      const kpiIdx =
        deliv.kpiIndex !== null &&
        deliv.kpiIndex !== undefined &&
        Number(deliv.kpiIndex) >= 0 &&
        Number(deliv.kpiIndex) < kpis.length
          ? Number(deliv.kpiIndex)
          : kpis.findIndex((k: any) => k.keyResultIndex === krIdx);
      const fallbackStaff =
        activeStaff.length > 0
          ? activeStaff[idx % activeStaff.length].id
          : keyResults[krIdx].ownerStaffId;
      const criteria = Array.isArray(deliv.successCriteria)
        ? deliv.successCriteria.map((c: any) => String(c || '').trim()).filter(Boolean)
        : [];
      const weight =
        Number.isFinite(Number(deliv.weightPoints)) && Number(deliv.weightPoints) > 0
          ? Math.min(100, round2(Number(deliv.weightPoints)))
          : 25;

      return {
        keyResultIndex: krIdx,
        kpiIndex: kpiIdx >= 0 ? kpiIdx : null,
        assignedStaffId: normalizeStaffId(deliv.assignedStaffId, allowedStaffIds, fallbackStaff),
        title: String(deliv.title || `Daily deliverable ${idx + 1}`).trim().slice(0, 215),
        instructions: String(deliv.instructions || '').trim(),
        expectedOutput:
          String(deliv.expectedOutput || '').trim() ||
          'Completed deliverable record with verified outcome.',
        successCriteria:
          criteria.length > 0
            ? criteria
            : [
                'Measurable output matches target specification',
                'Completed and reported before end-of-day cutoff',
              ],
        dayOffset:
          Number.isInteger(Number(deliv.dayOffset)) && Number(deliv.dayOffset) >= 0
            ? Math.min(14, Number(deliv.dayOffset))
            : Math.floor(idx / 2),
        dueTime: typeof deliv.dueTime === 'string' && deliv.dueTime.trim() ? deliv.dueTime.trim() : '17:00',
        priority:
          deliv.priority === 'low' ||
          deliv.priority === 'medium' ||
          deliv.priority === 'high' ||
          deliv.priority === 'critical'
            ? deliv.priority
            : 'medium',
        weightPoints: weight,
        requiresEvidence: Boolean(deliv.requiresEvidence),
        expectedKrContribution:
          String(deliv.expectedKrContribution || '').trim() ||
          `Contributes to ${keyResults[krIdx].title}`,
      };
    });

  let forecastData: BiForecastData | null = null;
  if (evidence.evidenceMode === 'forecast') {
    const rawFc = raw.forecastData || {};
    forecastData = {
      forecastLabel: AI_FORECAST_LABEL,
      confidenceLevel:
        rawFc.confidenceLevel === 'high' || rawFc.confidenceLevel === 'medium'
          ? rawFc.confidenceLevel
          : 'low',
      proposedBaselineAssumptions: Array.isArray(rawFc.proposedBaselineAssumptions) &&
        rawFc.proposedBaselineAssumptions.length > 0
        ? rawFc.proposedBaselineAssumptions.map(String)
        : [
            'Baseline metrics unavailable in connected modules; initial assumptions require admin validation.',
          ],
      expectedTargetRange: String(
        rawFc.expectedTargetRange || `Projected target range centered on ${goal.target_value} ${goal.unit}`
      ),
      estimatedDailyActivityRequirements: Array.isArray(rawFc.estimatedDailyActivityRequirements) &&
        rawFc.estimatedDailyActivityRequirements.length > 0
        ? rawFc.estimatedDailyActivityRequirements.map(String)
        : ['Execute assigned daily weighted deliverables consistently against >= 85% daily score target.'],
      estimatedWeeklyMilestones: Array.isArray(rawFc.estimatedWeeklyMilestones) &&
        rawFc.estimatedWeeklyMilestones.length > 0
        ? rawFc.estimatedWeeklyMilestones.map((m: any, i: number) => ({
            week: Number(m.week) || i + 1,
            milestone: String(m.milestone || `Week ${i + 1} milestone`),
            targetMetric: String(m.targetMetric || 'TBD after baseline capture'),
          }))
        : [
            {
              week: 1,
              milestone: 'Establish baseline tracking and complete initial daily execution cadence',
              targetMetric: '100% KPI baseline instrumentation',
            },
          ],
      requiredResources: Array.isArray(rawFc.requiredResources) && rawFc.requiredResources.length > 0
        ? rawFc.requiredResources.map(String)
        : ['Assigned staff owners and connected tracking data sources'],
      majorRisks: Array.isArray(rawFc.majorRisks) && rawFc.majorRisks.length > 0
        ? rawFc.majorRisks.map(String)
        : ['Unverified baseline conversion rates until first 14 days of live execution telemetry'],
      dataRequiredToImproveAccuracy: Array.isArray(rawFc.dataRequiredToImproveAccuracy) &&
        rawFc.dataRequiredToImproveAccuracy.length > 0
        ? rawFc.dataRequiredToImproveAccuracy.map(String)
        : evidence.additionalInformationRequired,
    };
  }

  return {
    evidenceMode: evidence.evidenceMode,
    objective: {
      title: objectiveTitle,
      description: objectiveDescription,
      timeframeLabel,
    },
    keyResults,
    kpis,
    dailyDeliverables,
    forecastData,
    modelUsed: aiResult.modelUsed,
  };
}

export async function generateManagementInsightsAi(params: {
  db?: SupabaseClient;
  orgId?: string;
  orgName: string;
  goalsSummary: any[];
  staffPerformanceSummary: any[];
  recentReports: DailyPerformanceReport[];
  textClient?: OpenAiTextClient;
}): Promise<{
  summary: string;
  topBottlenecks: string[];
  teamSupportRecommendations: string[];
  modelUsed: string;
}> {
  const client = params.textClient ?? createOpenAiTextClient();
  const systemInstruction = `You are Paddy AI, an analytical management advisor inside DSP SMART.
Analyze ONLY the verified performance figures provided.
Rules:
1. Be constructive, objective, and grounded strictly in the supplied metrics.
2. NEVER accuse staff of misconduct without explicit evidence, NEVER fabricate metrics, and NEVER recommend automated salary deductions or employment termination.
3. Highlight patterns across approved daily scores, blocked deliverables, overdue deliverables, and KR attainment.
4. Return strictly valid JSON with keys: summary (string), topBottlenecks (string[]), teamSupportRecommendations (string[]).`;

  const prompt = JSON.stringify({
    organization: params.orgName,
    goals: params.goalsSummary,
    staffPerformance: params.staffPerformanceSummary,
    recentReportsCount: params.recentReports.length,
    recentBlockedTotal: params.recentReports.reduce((s, r) => s + (r.blockedCount || 0), 0),
  });

  const maxCompletionTokens = params.db && params.orgId
    ? await resolveAvailableAiCompletionTokensLive(params.db, params.orgId, systemInstruction, prompt, 3072)
    : undefined;
  const res = await client.generateJson({ systemInstruction, prompt, maxCompletionTokens });
  const data = res.data || {};
  return {
    summary: String(data.summary || 'Performance pattern analysis completed from verified workspace records.'),
    topBottlenecks: Array.isArray(data.topBottlenecks) ? data.topBottlenecks.map(String) : [],
    teamSupportRecommendations: Array.isArray(data.teamSupportRecommendations)
      ? data.teamSupportRecommendations.map(String)
      : [],
    modelUsed: res.modelUsed,
  };
}

export function computeAppraisalMetricsFromRecords(params: {
  deliverables: Array<{ executionStatus: DeliverableExecutionStatus; dueDate: string }>;
  reports: Array<{
    reportDate: string;
    reportedScore: number;
    approvedScore: number | null;
    expectedThreshold: number;
    blockedCount: number;
    status: string;
  }>;
  periodStart: string;
  periodEnd: string;
}): {
  deliverableCompletionRate: number;
  avgDailyReportedScore: number;
  avgDailyApprovedScore: number;
  daysMeetingThreshold: number;
  totalReportingDays: number;
  blockedIncidents: number;
} {
  const inRangeDelivs = params.deliverables.filter(
    (d) => d.dueDate >= params.periodStart && d.dueDate <= params.periodEnd
  );
  const completedCount = inRangeDelivs.filter((d) => d.executionStatus === 'completed').length;
  const deliverableCompletionRate =
    inRangeDelivs.length > 0 ? clampPercent((completedCount / inRangeDelivs.length) * 100) : 0;

  const activeReports = params.reports.filter(
    (r) =>
      r.status !== 'superseded' &&
      r.reportDate >= params.periodStart &&
      r.reportDate <= params.periodEnd
  );
  const totalReportingDays = activeReports.length;
  const avgDailyReportedScore =
    totalReportingDays > 0
      ? round2(
          activeReports.reduce((s, r) => s + Number(r.reportedScore || 0), 0) /
            totalReportingDays
        )
      : 0;

  const approvedReports = activeReports.filter(
    (r) => r.status === 'approved' && r.approvedScore !== null && r.approvedScore !== undefined
  );
  const avgDailyApprovedScore =
    approvedReports.length > 0
      ? round2(
          approvedReports.reduce((s, r) => s + Number(r.approvedScore || 0), 0) /
            approvedReports.length
        )
      : 0;

  const daysMeetingThreshold = approvedReports.filter(
    (r) => Number(r.approvedScore || 0) >= Number(r.expectedThreshold || 85)
  ).length;
  const blockedIncidents = activeReports.reduce((s, r) => s + Number(r.blockedCount || 0), 0);

  return {
    deliverableCompletionRate,
    avgDailyReportedScore,
    avgDailyApprovedScore,
    daysMeetingThreshold,
    totalReportingDays,
    blockedIncidents,
  };
}

export async function regeneratePlanSectionAi(params: {
  section: 'objective' | 'key_result' | 'deliverables' | 'forecast_assumptions';
  goal: {
    id: string;
    title: string;
    description: string;
    target_value: number;
    current_value: number;
    unit: string;
    starts_on?: string | null;
    due_on?: string | null;
  };
  evidence: BiEvidenceSummary;
  metrics: LiveOrgMetrics;
  staffList: StaffProfileRecord[];
  guidance?: string;
  textClient?: OpenAiTextClient;
}): Promise<{
  section: 'objective' | 'key_result' | 'deliverables' | 'forecast_assumptions';
  plan: GeneratedExecutionPlan;
}> {
  const plan = await generateGoalExecutionPlanAi({
    goal: params.goal,
    evidence: params.evidence,
    metrics: params.metrics,
    staffList: params.staffList,
    userAssumptions: params.guidance
      ? `Focus regeneration on section "${params.section}". Admin guidance: ${params.guidance}`
      : `Focus regeneration on section "${params.section}".`,
    textClient: params.textClient,
  });
  return { section: params.section, plan };
}

