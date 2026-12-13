import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  RefreshCw,
  Calendar,
  TrendingUp,
  Eye,
  Users,
  MousePointerClick,
  Percent,
  DollarSign,
  AlertCircle,
  Plug,
  Search,
  Sparkles,
  Layers,
  ShieldCheck,
} from 'lucide-react';
import { useApp } from '../../contexts/AppContext';
import { apiRequest } from '../../services/apiClient';
import { StatCard, StatusLabel, EmptyState } from '../../components/ui/DataPrimitives';
import type {
  ContinuousLearningInsights,
  MetaCampaignReportItem,
  MetaCreativePerformanceResponse,
  MetaDatePreset,
  MetaReportingResponse,
} from '../../types/dspSmart';

const DATE_PRESETS: { key: MetaDatePreset; label: string }[] = [
  { key: 'today', label: 'Today' },
  { key: 'yesterday', label: 'Yesterday' },
  { key: 'last_7d', label: 'Last 7 days' },
  { key: 'last_30d', label: 'Last 30 days' },
  { key: 'this_month', label: 'This month' },
  { key: 'custom', label: 'Custom range' },
];

function defaultCustomDates(): { since: string; until: string } {
  const now = new Date();
  const until = now.toISOString().slice(0, 10);
  const start = new Date(now.getTime() - 6 * 86_400_000).toISOString().slice(0, 10);
  return { since: start, until };
}

function formatCurrencyValue(value: number | null, currency: string | null): string {
  if (value === null || !Number.isFinite(value)) return '—';
  const code = (currency || 'USD').toUpperCase();
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: code,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(value);
  } catch {
    return `${code} ${value.toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;
  }
}

function formatInteger(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '—';
  return Math.round(value).toLocaleString('en-US');
}

function formatPercent(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '—';
  return `${value.toFixed(2)}%`;
}

function formatDateShort(iso: string | null): string {
  if (!iso) return '';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso.slice(0, 10);
  return dt.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function formatObjective(objective: string | null): string {
  if (!objective) return '—';
  return objective
    .replace(/^OUTCOME_/, '')
    .toLowerCase()
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function statusTone(
  effectiveStatus: string
): 'success' | 'warning' | 'danger' | 'neutral' {
  const upper = effectiveStatus.toUpperCase();
  if (upper === 'ACTIVE') return 'success';
  if (
    upper === 'PAUSED' ||
    upper === 'CAMPAIGN_PAUSED' ||
    upper === 'IN_PROCESS' ||
    upper === 'PENDING_REVIEW'
  ) {
    return 'warning';
  }
  if (upper === 'WITH_ISSUES' || upper === 'DISAPPROVED') return 'danger';
  return 'neutral';
}

function formatStatusLabel(effectiveStatus: string): string {
  return effectiveStatus
    .toLowerCase()
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export const MetaCampaignReportingPanel: React.FC = () => {
  const { activeOrgId, activeOrganization, workspace, hasPermission, setCurrentSection } =
    useApp();

  const initialDates = useMemo(() => defaultCustomDates(), []);
  const [preset, setPreset] = useState<MetaDatePreset>('last_30d');
  const [customSince, setCustomSince] = useState<string>(initialDates.since);
  const [customUntil, setCustomUntil] = useState<string>(initialDates.until);
  const [appliedCustom, setAppliedCustom] = useState<{ since: string; until: string }>(
    initialDates
  );

  const [reportTab, setReportTab] = useState<'campaigns' | 'creatives'>('campaigns');
  const [report, setReport] = useState<MetaReportingResponse | null>(null);
  const [creativeReport, setCreativeReport] = useState<MetaCreativePerformanceResponse | null>(null);
  const [loadingCreatives, setLoadingCreatives] = useState<boolean>(false);
  const [learningInsights, setLearningInsights] = useState<ContinuousLearningInsights | null>(null);
  const [analyzingLearnings, setAnalyzingLearnings] = useState<boolean>(false);
  const [loading, setLoading] = useState<boolean>(false);
  const [errorState, setErrorState] = useState<{ message: string; needsSetup?: boolean } | null>(
    null
  );
  const [searchQuery, setSearchQuery] = useState<string>('');

  const canViewReporting =
    hasPermission('integrations.read') ||
    hasPermission('ads.read') ||
    hasPermission('reports.read');

  const metaIntegration = useMemo(
    () => (workspace?.integrations || []).find((i) => i.providerKey === 'meta_ads'),
    [workspace?.integrations]
  );

  const fetchCampaignReport = useCallback(
    async (
      targetPreset: MetaDatePreset,
      customRange: { since: string; until: string }
    ) => {
      if (activeOrgId === 'all' || !canViewReporting) return;
      if (!metaIntegration || ['disconnected', 'needs_setup'].includes(metaIntegration.status)) {
        setReport(null);
        setErrorState(null);
        return;
      }

      setLoading(true);
      setErrorState(null);
      try {
        const params = new URLSearchParams();
        params.set('organizationId', activeOrgId);
        params.set('datePreset', targetPreset);
        if (targetPreset === 'custom') {
          params.set('since', customRange.since);
          params.set('until', customRange.until);
        }
        const data = await apiRequest<MetaReportingResponse>(
          `/api/integrations/meta/campaigns?${params.toString()}`
        );
        setReport(data);
      } catch (err: any) {
        const msg =
          err?.message || 'Unable to load live Meta Ads campaign performance right now.';
        const status = Number(err?.status || 0);
        const needsSetup = status === 409 || status === 401;
        setErrorState({ message: msg, needsSetup });
      } finally {
        setLoading(false);
      }
    },
    [activeOrgId, canViewReporting, metaIntegration]
  );

  const fetchCreativeReport = useCallback(
    async (
      targetPreset: MetaDatePreset,
      customRange: { since: string; until: string }
    ) => {
      if (activeOrgId === 'all' || !canViewReporting) return;
      if (!metaIntegration || ['disconnected', 'needs_setup'].includes(metaIntegration.status)) {
        setCreativeReport(null);
        return;
      }
      setLoadingCreatives(true);
      try {
        const params = new URLSearchParams();
        params.set('organizationId', activeOrgId);
        params.set('datePreset', targetPreset);
        if (targetPreset === 'custom') {
          params.set('since', customRange.since);
          params.set('until', customRange.until);
        }
        const data = await apiRequest<MetaCreativePerformanceResponse>(
          `/api/integrations/meta/creatives-performance?${params.toString()}`
        );
        setCreativeReport(data);
      } catch (err: any) {
        setErrorState({
          message: err?.message || 'Unable to retrieve Meta creative-level performance.',
          needsSetup: Number(err?.status || 0) === 409,
        });
      } finally {
        setLoadingCreatives(false);
      }
    },
    [activeOrgId, canViewReporting, metaIntegration]
  );

  useEffect(() => {
    const activeRange = preset === 'custom' ? appliedCustom : appliedCustom;
    void fetchCampaignReport(preset, activeRange);
    if (reportTab === 'creatives') {
      void fetchCreativeReport(preset, activeRange);
    }
  }, [preset, appliedCustom, reportTab, fetchCampaignReport, fetchCreativeReport]);

  const handleAnalyzeWithPaddy = async () => {
    if (!creativeReport) return;
    setAnalyzingLearnings(true);
    try {
      const insights = await apiRequest<ContinuousLearningInsights>('/api/paddy/intelligence/analyze', {
        method: 'POST',
        headers: { 'X-Organization-Id': activeOrgId },
        body: JSON.stringify({
          creativePerformance: creativeReport.ads,
          currency: creativeReport.currency || currency || 'NGN',
          useAi: true,
        }),
      });
      setLearningInsights(insights);
    } catch (err: any) {
      setErrorState({
        message: err?.message || 'Unable to run Paddy continuous learning analysis.',
      });
    } finally {
      setAnalyzingLearnings(false);
    }
  };

  const handleSelectPreset = (nextPreset: MetaDatePreset) => {
    setPreset(nextPreset);
    if (nextPreset === 'custom' && (!customSince || !customUntil)) {
      const defaults = defaultCustomDates();
      setCustomSince(defaults.since);
      setCustomUntil(defaults.until);
      setAppliedCustom(defaults);
    }
  };

  const handleApplyCustomRange = (e: React.FormEvent) => {
    e.preventDefault();
    if (!customSince || !customUntil) {
      setErrorState({ message: 'Select both a start date and an end date.' });
      return;
    }
    if (customSince > customUntil) {
      setErrorState({ message: 'Start date cannot be after end date.' });
      return;
    }
    setAppliedCustom({ since: customSince, until: customUntil });
  };

  const handleRefresh = () => {
    void fetchCampaignReport(preset, appliedCustom);
    if (reportTab === 'creatives') {
      void fetchCreativeReport(preset, appliedCustom);
    }
  };

  const filteredCampaigns: MetaCampaignReportItem[] = useMemo(() => {
    const rows = report?.campaigns || [];
    const q = searchQuery.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.id.toLowerCase().includes(q) ||
        (c.objective || '').toLowerCase().includes(q) ||
        c.effectiveStatus.toLowerCase().includes(q)
    );
  }, [report?.campaigns, searchQuery]);

  if (activeOrgId === 'all') {
    return (
      <EmptyState
        title="Select a workspace for Meta Ads reporting"
        description="Meta ad accounts are isolated per organization. Choose a specific client workspace from the top workspace switcher to load live campaign performance."
      />
    );
  }

  if (!canViewReporting) {
    return (
      <EmptyState
        title="Reporting permission required"
        description="Your role does not include advertising or reporting read permissions for this workspace."
      />
    );
  }

  if (!metaIntegration || ['disconnected', 'needs_setup'].includes(metaIntegration.status)) {
    return (
      <div className="bg-white border border-[#e6ece8] rounded-[13px] p-8 text-center">
        <div className="w-11 h-11 rounded-[12px] bg-[#f0f4f1] text-[#304b39] flex items-center justify-center mx-auto mb-3">
          <Plug className="w-5 h-5" />
        </div>
        <h3 className="text-sm font-bold text-[#15221b] m-0">
          Meta Ads is not connected for {activeOrganization?.name || 'this workspace'}
        </h3>
        <p className="text-xs text-[#718078] mt-1.5 max-w-md mx-auto">
          Connect your organization&apos;s Meta Business account and select an ad account in the Integration centre to view live campaign metrics.
        </p>
        <button
          type="button"
          onClick={() => setCurrentSection('integrations')}
          className="mt-4 px-4 py-2 rounded-lg bg-[#16834b] hover:bg-[#116d3e] text-white text-xs font-bold cursor-pointer"
        >
          Open Integration centre
        </button>
      </div>
    );
  }

  if (metaIntegration.status === 'expired') {
    return (
      <div className="bg-white border border-[#f5c2c2] rounded-[13px] p-8 text-center">
        <div className="w-11 h-11 rounded-[12px] bg-[#fff0f0] text-[#b34848] flex items-center justify-center mx-auto mb-3">
          <AlertCircle className="w-5 h-5" />
        </div>
        <h3 className="text-sm font-bold text-[#15221b] m-0">Meta Ads authorization expired</h3>
        <p className="text-xs text-[#718078] mt-1.5 max-w-md mx-auto">
          Your workspace&apos;s Meta authorization has expired or was revoked. Reconnect Meta Ads in Integrations to resume live reporting.
        </p>
        <button
          type="button"
          onClick={() => setCurrentSection('integrations')}
          className="mt-4 px-4 py-2 rounded-lg bg-[#16834b] hover:bg-[#116d3e] text-white text-xs font-bold cursor-pointer"
        >
          Reconnect Meta Ads
        </button>
      </div>
    );
  }

  const currency = report?.adAccount.currency || null;
  const activePresetLabel =
    DATE_PRESETS.find((p) => p.key === preset)?.label || 'Last 30 days';

  return (
    <div className="space-y-4 min-w-0 max-w-full box-border">
      {/* Controls & Account Context Bar */}
      <div className="bg-white border border-[#e6ece8] rounded-[13px] p-4 shadow-[0_10px_35px_rgba(23,49,34,0.04)]">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 pb-3 border-b border-[#eff3f0]">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-sm font-bold text-[#15221b] m-0">
                {report?.adAccount.name || metaIntegration.accountLabel || 'Meta Ad Account'}
              </h3>
              <StatusLabel label="Read-only live report" tone="success" />
              {report?.isTruncated && <StatusLabel label="Partial report" tone="warning" />}
              {currency && <StatusLabel label={currency} tone="neutral" />}
            </div>
            <p className="text-[11px] text-[#718078] mt-1 mb-0">
              {activeOrganization?.name || 'Workspace'}
              {report?.adAccount.accountId ? ` · act_${report.adAccount.accountId}` : ''}
              {report?.adAccount.timezone ? ` · ${report.adAccount.timezone}` : ''}
              {report?.fetchedAt
                ? ` · Synced ${new Date(report.fetchedAt).toLocaleTimeString([], {
                    hour: '2-digit',
                    minute: '2-digit',
                  })}`
                : ''}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0 self-start lg:self-auto">
            <div className="inline-flex rounded-lg border border-[#dce5df] bg-[#f7faf8] p-0.5">
              <button
                type="button"
                onClick={() => setReportTab('campaigns')}
                className={`px-3 py-1.5 rounded-md text-xs font-bold cursor-pointer transition-colors ${
                  reportTab === 'campaigns'
                    ? 'bg-white text-[#15221b] shadow-xs'
                    : 'text-[#647168] hover:text-[#15221b]'
                }`}
              >
                Campaign summary
              </button>
              <button
                type="button"
                onClick={() => setReportTab('creatives')}
                className={`px-3 py-1.5 rounded-md text-xs font-bold cursor-pointer transition-colors inline-flex items-center gap-1 ${
                  reportTab === 'creatives'
                    ? 'bg-white text-[#15221b] shadow-xs'
                    : 'text-[#647168] hover:text-[#15221b]'
                }`}
              >
                <Layers className="w-3.5 h-3.5" />
                Creative &amp; Ad performance
              </button>
            </div>
            <button
              type="button"
              onClick={handleRefresh}
              disabled={loading || loadingCreatives}
              className="px-3.5 py-2 rounded-lg border border-[#dce5df] bg-white hover:bg-[#f5f8f6] text-[#304b39] text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading || loadingCreatives ? 'animate-spin' : ''}`} />
              {loading || loadingCreatives ? 'Refreshing…' : 'Refresh data'}
            </button>
          </div>
        </div>

        {/* Date Filter Bar */}
        <div className="pt-3 flex flex-col xl:flex-row xl:items-center xl:justify-between gap-3">
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#647168] mr-1">
              <Calendar className="w-3.5 h-3.5" />
              Date range:
            </span>
            {DATE_PRESETS.map((item) => {
              const active = preset === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => handleSelectPreset(item.key)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                    active
                      ? 'bg-[#16834b] text-white'
                      : 'bg-[#f6f9f7] text-[#33453a] hover:bg-[#eaf2ed] border border-[#e3ebe6]'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </div>

          {preset === 'custom' && (
            <form
              onSubmit={handleApplyCustomRange}
              className="flex items-center gap-2 flex-wrap"
            >
              <label className="text-[11px] font-semibold text-[#647168] inline-flex items-center gap-1.5">
                From
                <input
                  type="date"
                  value={customSince}
                  onChange={(e) => setCustomSince(e.target.value)}
                  className="border border-[#dce5df] rounded-lg px-2.5 py-1 text-xs text-[#15221b] bg-white"
                  required
                />
              </label>
              <label className="text-[11px] font-semibold text-[#647168] inline-flex items-center gap-1.5">
                To
                <input
                  type="date"
                  value={customUntil}
                  onChange={(e) => setCustomUntil(e.target.value)}
                  className="border border-[#dce5df] rounded-lg px-2.5 py-1 text-xs text-[#15221b] bg-white"
                  required
                />
              </label>
              <button
                type="submit"
                disabled={loading}
                className="px-3 py-1.5 rounded-lg bg-[#16834b] hover:bg-[#116d3e] text-white text-xs font-bold disabled:opacity-50 cursor-pointer"
              >
                Apply range
              </button>
            </form>
          )}
        </div>
      </div>

      {/* Error State */}
      {errorState && (
        <div
          role="alert"
          className="bg-[#fff5f5] border border-[#f5c2c2] rounded-[13px] p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
        >
          <div className="flex items-start gap-2.5">
            <AlertCircle className="w-4 h-4 text-[#b34848] shrink-0 mt-0.5" />
            <div>
              <p className="text-xs font-bold text-[#991b1b] m-0">
                Unable to load Meta campaign data
              </p>
              <p className="text-xs text-[#7f1d1d] mt-0.5 mb-0">{errorState.message}</p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {errorState.needsSetup && (
              <button
                type="button"
                onClick={() => setCurrentSection('integrations')}
                className="px-3 py-1.5 rounded-lg bg-[#16834b] text-white text-xs font-bold cursor-pointer"
              >
                Open Integrations
              </button>
            )}
            <button
              type="button"
              onClick={handleRefresh}
              className="px-3 py-1.5 rounded-lg border border-[#e5b3b3] bg-white text-[#991b1b] text-xs font-bold cursor-pointer"
            >
              Retry
            </button>
          </div>
        </div>
      )}

      {/* Initial Loading Skeleton */}
      {loading && !report && !errorState && (
        <div className="space-y-4 min-w-0 max-w-full" aria-busy="true">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 min-w-0 max-w-full">
            {Array.from({ length: 6 }).map((_, idx) => (
              <div
                key={idx}
                className="bg-white border border-[#e6ece8] rounded-[13px] p-4 animate-pulse"
              >
                <div className="h-3 w-24 bg-[#e8eeea] rounded mb-3" />
                <div className="h-7 w-20 bg-[#dde6e0] rounded mb-2" />
                <div className="h-3 w-28 bg-[#eff3f0] rounded" />
              </div>
            ))}
          </div>
          <div className="bg-white border border-[#e6ece8] rounded-[13px] p-8 text-center text-xs text-[#718078]">
            Retrieving live Meta Ads campaigns and performance insights…
          </div>
        </div>
      )}

      {/* Loaded Report Content */}
      {report && (
        <>
          {reportTab === 'campaigns' && (
            <>
              {report.isTruncated && (
                <div
                  role="alert"
                  className="bg-[#fffbeb] border border-[#f5d08a] rounded-[13px] p-4 flex items-start gap-2.5"
                >
                  <AlertCircle className="w-4 h-4 text-[#b45309] shrink-0 mt-0.5" />
                  <div>
                    <p className="text-xs font-bold text-[#92400e] m-0">
                      Partial report: additional Meta pages were not loaded
                    </p>
                    <p className="text-xs text-[#78350f] mt-0.5 mb-0">
                      Meta returned more than {report.pagination.maxPages} pages of{' '}
                      {report.pagination.campaignsTruncated && report.pagination.insightsTruncated
                        ? 'campaigns and insights'
                        : report.pagination.campaignsTruncated
                        ? 'campaigns'
                        : 'campaign insights'}
                      . Displayed campaign rows and summary totals reflect only the retrieved pages and are incomplete. Narrow your date range to reduce volume.
                    </p>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 min-w-0 max-w-full">
                <StatCard
                  label="Total ad spend"
                  value={formatCurrencyValue(report.summary.totalSpend, currency)}
                  detail={
                    report.dateRange.preset === 'custom' &&
                    report.dateRange.since &&
                    report.dateRange.until
                      ? `${report.dateRange.since} → ${report.dateRange.until}`
                      : activePresetLabel
                  }
                  icon={<DollarSign className="w-4 h-4" />}
                />
                <StatCard
                  label="Total impressions"
                  value={formatInteger(report.summary.totalImpressions)}
                  detail={
                    report.summary.averageCpm !== null
                      ? `Avg CPM ${formatCurrencyValue(report.summary.averageCpm, currency)}`
                      : 'Delivered impressions'
                  }
                  icon={<Eye className="w-4 h-4" />}
                />
                <StatCard
                  label={report.summary.reachLabel || 'Aggregated campaign reach'}
                  value={formatInteger(report.summary.totalReach)}
                  detail="Sum across campaigns (may include overlap)"
                  icon={<Users className="w-4 h-4" />}
                />
                <StatCard
                  label="Total clicks"
                  value={formatInteger(report.summary.totalClicks)}
                  detail={
                    report.summary.totalLinkClicks !== null
                      ? `${formatInteger(report.summary.totalLinkClicks)} link clicks`
                      : 'All campaign clicks'
                  }
                  icon={<MousePointerClick className="w-4 h-4" />}
                />
                <StatCard
                  label="Average CTR"
                  value={formatPercent(report.summary.averageCtr)}
                  detail="Clicks / impressions"
                  icon={<Percent className="w-4 h-4" />}
                />
                <StatCard
                  label="Average CPC"
                  value={formatCurrencyValue(report.summary.averageCpc, currency)}
                  detail="Spend / total clicks"
                  icon={<TrendingUp className="w-4 h-4" />}
                />
              </div>

              {report.summary.totalConversions !== null && (
                <div className="bg-[#f5f9f6] border border-[#dce7df] rounded-[11px] px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
                  <span className="text-[#52635a]">
                    Tracked Meta conversions ({activePresetLabel}):{' '}
                    <strong className="text-[#15221b] font-mono-num tabular-nums">
                      {report.summary.totalConversions.toLocaleString('en-US', {
                        maximumFractionDigits: 2,
                      })}
                    </strong>
                  </span>
                  {report.summary.totalConversionValue !== null && (
                    <span className="text-[#52635a]">
                      Attributed conversion value:{' '}
                      <strong className="text-[#16834b] font-mono-num tabular-nums">
                        {formatCurrencyValue(report.summary.totalConversionValue, currency)}
                      </strong>
                    </span>
                  )}
                </div>
              )}

              {report.campaigns.length === 0 ? (
                <EmptyState
                  title="No Meta campaigns found for this ad account"
                  description="This ad account returned zero campaigns from Meta Marketing API. Once campaigns exist in Meta Ads Manager, they will appear here."
                />
              ) : (
                <div className="bg-white border border-[#e6ece8] rounded-[11px] overflow-hidden shadow-[0_10px_35px_rgba(23,49,34,0.04)]">
                  <div className="px-4 py-3 border-b border-[#eff3f0] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
                    <div>
                      <h4 className="text-xs font-bold text-[#15221b] m-0">
                        Campaign performance ({filteredCampaigns.length}
                        {filteredCampaigns.length !== report.campaigns.length
                          ? ` of ${report.campaigns.length}`
                          : ''}
                        )
                      </h4>
                      <p className="text-[11px] text-[#718078] m-0">
                        Live metrics retrieved directly from Meta Marketing API; unavailable metrics show as —.
                      </p>
                    </div>
                    <div className="relative w-full sm:w-64">
                      <Search className="w-3.5 h-3.5 text-[#718078] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="search"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder="Filter campaigns or status…"
                        className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-[#dce5df] text-xs text-[#15221b] outline-none focus:border-[#16834b]"
                      />
                    </div>
                  </div>

                  {filteredCampaigns.length === 0 ? (
                    <div className="p-8 text-center text-xs text-[#718078]">
                      No campaigns match &ldquo;{searchQuery.trim()}&rdquo;.
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full border-collapse min-w-[1040px]">
                        <thead>
                          <tr className="bg-[#f8faf8] text-[#77847c] text-[10px] uppercase tracking-[0.08em]">
                            <th className="text-left px-4 py-3 font-extrabold">Campaign</th>
                            <th className="text-left px-3 py-3 font-extrabold">Status</th>
                            <th className="text-left px-3 py-3 font-extrabold">Budget</th>
                            <th className="text-left px-3 py-3 font-extrabold">Schedule</th>
                            <th className="text-right px-3 py-3 font-extrabold">Spend</th>
                            <th className="text-right px-3 py-3 font-extrabold">Impressions</th>
                            <th className="text-right px-3 py-3 font-extrabold">Reach</th>
                            <th className="text-right px-3 py-3 font-extrabold">Clicks / Link</th>
                            <th className="text-right px-3 py-3 font-extrabold">CTR / CPC / CPM</th>
                            <th className="text-right px-4 py-3 font-extrabold">Conversions</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#edf1ee] text-xs">
                          {filteredCampaigns.map((c) => {
                            const scheduleLabel = c.startTime
                              ? `${formatDateShort(c.startTime)}${
                                  c.stopTime ? ` → ${formatDateShort(c.stopTime)}` : ' → Ongoing'
                                }`
                              : c.stopTime
                              ? `Ends ${formatDateShort(c.stopTime)}`
                              : '—';

                            return (
                              <tr key={c.id} className="hover:bg-[#fbfdfb]">
                                <td className="px-4 py-3 max-w-[260px]">
                                  <strong className="text-[#15221b] block truncate" title={c.name}>
                                    {c.name}
                                  </strong>
                                  <span className="text-[11px] text-[#718078] block truncate">
                                    {formatObjective(c.objective)} · ID {c.id}
                                  </span>
                                </td>
                                <td className="px-3 py-3">
                                  <StatusLabel
                                    label={formatStatusLabel(c.effectiveStatus)}
                                    tone={statusTone(c.effectiveStatus)}
                                  />
                                </td>
                                <td className="px-3 py-3 font-mono-num tabular-nums text-[#33453a]">
                                  {c.budgetAmount !== null ? (
                                    <>
                                      <span className="font-semibold block">
                                        {formatCurrencyValue(c.budgetAmount, currency)}
                                      </span>
                                      <span className="text-[10px] text-[#718078]">
                                        {c.budgetType === 'daily' ? 'Daily' : 'Lifetime'}
                                      </span>
                                    </>
                                  ) : (
                                    '—'
                                  )}
                                </td>
                                <td className="px-3 py-3 text-[11px] text-[#52635a] whitespace-nowrap">
                                  {scheduleLabel}
                                </td>
                                <td className="px-3 py-3 text-right font-mono-num tabular-nums font-bold text-[#15221b]">
                                  {formatCurrencyValue(c.spend, currency)}
                                </td>
                                <td className="px-3 py-3 text-right font-mono-num tabular-nums text-[#33453a]">
                                  {formatInteger(c.impressions)}
                                </td>
                                <td className="px-3 py-3 text-right font-mono-num tabular-nums text-[#33453a]">
                                  {formatInteger(c.reach)}
                                </td>
                                <td className="px-3 py-3 text-right font-mono-num tabular-nums">
                                  <span className="font-semibold text-[#15221b] block">
                                    {formatInteger(c.clicks)}
                                  </span>
                                  <span className="text-[10px] text-[#718078]">
                                    {c.linkClicks !== null
                                      ? `${formatInteger(c.linkClicks)} link`
                                      : '— link'}
                                  </span>
                                </td>
                                <td className="px-3 py-3 text-right font-mono-num tabular-nums whitespace-nowrap">
                                  <span className="font-semibold text-[#15221b] block">
                                    {formatPercent(c.ctr)}
                                  </span>
                                  <span className="text-[10px] text-[#718078]">
                                    {formatCurrencyValue(c.cpc, currency)} ·{' '}
                                    {formatCurrencyValue(c.cpm, currency)}
                                  </span>
                                </td>
                                <td className="px-4 py-3 text-right font-mono-num tabular-nums">
                                  {c.conversions !== null ? (
                                    <>
                                      <span className="font-semibold text-[#16834b] block">
                                        {c.conversions.toLocaleString('en-US', {
                                          maximumFractionDigits: 2,
                                        })}
                                      </span>
                                      {c.conversionValue !== null && (
                                        <span className="text-[10px] text-[#718078]">
                                          {formatCurrencyValue(c.conversionValue, currency)}
                                        </span>
                                      )}
                                    </>
                                  ) : (
                                    <span className="text-[#718078]">—</span>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}
            </>
          )}

          {reportTab === 'creatives' && (
            <div className="space-y-4">
              {loadingCreatives && !creativeReport ? (
                <div className="bg-white border border-[#e6ece8] rounded-[13px] p-8 text-center text-xs text-[#718078]">
                  Retrieving Ad-level creative delivery, frequency, placement breakdown, and Paddy links…
                </div>
              ) : creativeReport ? (
                <>
                  {/* Creative Intelligence Summary & Fatigue Diagnostics */}
                  <div className="bg-white border border-[#e6ece8] rounded-[13px] p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-[#eff3f0]">
                      <div>
                        <h4 className="text-xs font-bold text-[#15221b] m-0">
                          Creative Performance Intelligence &amp; Fatigue Detection
                        </h4>
                        <p className="text-[11px] text-[#718078] m-0 mt-0.5">
                          Compares live Meta Ad delivery, frequency saturation, and placement CTR alongside linked Paddy creative concepts.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={handleAnalyzeWithPaddy}
                        disabled={analyzingLearnings}
                        className="px-3.5 py-1.5 rounded-lg bg-[#16834b] hover:bg-[#116d3e] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                        {analyzingLearnings ? 'Analyzing with Paddy…' : 'Analyze Learnings with Paddy'}
                      </button>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                      <div className="p-3 rounded-lg bg-[#f6faf7] border border-[#dceadf]">
                        <div className="text-[10px] font-extrabold uppercase tracking-[0.08em] text-[#16834b] mb-1">
                          Outperforming Concepts
                        </div>
                        {creativeReport.paddyIntelligence.highPerformingConcepts.length > 0 ? (
                          <ul className="m-0 pl-4 space-y-1 text-[11px] text-[#33453a]">
                            {creativeReport.paddyIntelligence.highPerformingConcepts.map((item, i) => (
                              <li key={i}>{item}</li>
                            ))}
                          </ul>
                        ) : (
                          <p className="text-[11px] text-[#718078] m-0">No clear standout ad yet in this date range.</p>
                        )}
                      </div>

                      <div className="p-3 rounded-lg bg-[#fffaf0] border border-[#f2dca8]">
                        <div className="text-[10px] font-extrabold uppercase tracking-[0.08em] text-[#986019] mb-1">
                          Fatigue &amp; Underperforming Signals
                        </div>
                        {creativeReport.paddyIntelligence.fatigueWarnings.length +
                          creativeReport.paddyIntelligence.lowPerformingConcepts.length >
                        0 ? (
                          <ul className="m-0 pl-4 space-y-1 text-[11px] text-[#52635a]">
                            {creativeReport.paddyIntelligence.fatigueWarnings.map((item, i) => (
                              <li key={`f-${i}`}>{item}</li>
                            ))}
                            {creativeReport.paddyIntelligence.lowPerformingConcepts.map((item, i) => (
                              <li key={`l-${i}`}>{item}</li>
                            ))}
                          </ul>
                        ) : (
                          <p className="text-[11px] text-[#718078] m-0">No creative fatigue or low-response alerts triggered.</p>
                        )}
                      </div>

                      <div className="p-3 rounded-lg bg-[#f8faf8] border border-[#e6ece8]">
                        <div className="text-[10px] font-extrabold uppercase tracking-[0.08em] text-[#52635a] mb-1">
                          Placement &amp; Data Notes
                        </div>
                        <ul className="m-0 pl-4 space-y-1 text-[11px] text-[#52635a]">
                          {creativeReport.paddyIntelligence.placementInsights.map((item, i) => (
                            <li key={`p-${i}`}>{item}</li>
                          ))}
                          {creativeReport.paddyIntelligence.dataLimitations.map((item, i) => (
                            <li key={`d-${i}`} className="text-[#718078]">{item}</li>
                          ))}
                        </ul>
                      </div>
                    </div>
                  </div>

                  {/* Continuous Learning Proposals (Human-Approved Only) */}
                  {learningInsights && (
                    <div className="bg-white border border-[#cfe5d6] rounded-[13px] p-4 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#eff3f0]">
                        <div>
                          <div className="text-xs font-bold text-[#15221b] flex items-center gap-1.5">
                            <ShieldCheck className="w-4 h-4 text-[#16834b]" />
                            Paddy Closed-Loop Learning Summary
                          </div>
                          <div className="text-[11px] text-[#718078]">
                            Analyzed {learningInsights.campaignsAnalyzed} blueprint(s) · {learningInsights.adsAnalyzed} ad(s)
                            {learningInsights.crmQualifiedRatePercent !== null
                              ? ` · CRM Lead Qualification Rate: ${learningInsights.crmQualifiedRatePercent}%`
                              : ''}
                          </div>
                        </div>
                        <StatusLabel label="Proposals require human approval" tone="warning" />
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                        <div className="space-y-1.5">
                          <div className="text-[11px] font-bold text-[#15221b]">Audience, Placement &amp; CRM Findings</div>
                          <ul className="m-0 pl-4 space-y-1 text-[11px] text-[#52635a]">
                            {learningInsights.placementFindings.map((f, i) => (
                              <li key={`pf-${i}`}>{f}</li>
                            ))}
                            {learningInsights.audienceAndBudgetFindings.map((f, i) => (
                              <li key={`ab-${i}`}>{f}</li>
                            ))}
                          </ul>
                        </div>

                        <div className="space-y-1.5">
                          <div className="text-[11px] font-bold text-[#15221b]">Proposed Next Actions (Advisory Only)</div>
                          <div className="space-y-1.5">
                            {learningInsights.proposedNextCampaignActions.map((act, i) => (
                              <div key={i} className="p-2.5 rounded-lg bg-[#f8faf8] border border-[#e6ece8]">
                                <div className="text-[11px] font-bold text-[#15221b]">{act.title}</div>
                                <div className="text-[11px] text-[#52635a] mt-0.5">{act.rationale}</div>
                                <div className="text-[10px] text-[#986019] font-semibold mt-1">
                                  Section: {act.targetSection.replace(/_/g, ' ')} · Human review required before any live edit
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Ad-Level Performance Table */}
                  <div className="bg-white border border-[#e6ece8] rounded-[11px] overflow-hidden shadow-[0_10px_35px_rgba(23,49,34,0.04)]">
                    <div className="px-4 py-3 border-b border-[#eff3f0] flex items-center justify-between gap-2">
                      <div>
                        <h4 className="text-xs font-bold text-[#15221b] m-0">
                          Ad &amp; Creative-Level Delivery ({creativeReport.ads.length})
                        </h4>
                        <p className="text-[11px] text-[#718078] m-0">
                          ROAS appears only when real purchase value is returned by Meta; unavailable values display as —.
                        </p>
                      </div>
                    </div>
                    {creativeReport.ads.length === 0 ? (
                      <div className="p-8 text-center text-xs text-[#718078]">
                        No ads found for this ad account in the selected date range.
                      </div>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full border-collapse min-w-[1060px]">
                          <thead>
                            <tr className="bg-[#f8faf8] text-[#77847c] text-[10px] uppercase tracking-[0.08em]">
                              <th className="text-left px-4 py-3 font-extrabold">Ad / Linked Concept</th>
                              <th className="text-left px-3 py-3 font-extrabold">Fatigue State</th>
                              <th className="text-right px-3 py-3 font-extrabold">Spend</th>
                              <th className="text-right px-3 py-3 font-extrabold">Impr.</th>
                              <th className="text-right px-3 py-3 font-extrabold">Frequency</th>
                              <th className="text-right px-3 py-3 font-extrabold">CTR / CPC</th>
                              <th className="text-right px-3 py-3 font-extrabold">CPM</th>
                              <th className="text-right px-3 py-3 font-extrabold">Conv. / CPA</th>
                              <th className="text-right px-4 py-3 font-extrabold">ROAS</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[#edf1ee] text-xs">
                            {creativeReport.ads.map((ad) => (
                              <tr key={ad.adId} className="hover:bg-[#fbfdfb]">
                                <td className="px-4 py-3 max-w-[270px]">
                                  <strong className="text-[#15221b] block truncate" title={ad.adName}>
                                    {ad.adName}
                                  </strong>
                                  <span className="text-[11px] text-[#718078] block truncate">
                                    {ad.linkedConceptName
                                      ? `${ad.linkedConceptName}${ad.linkedArchetype ? ` (${ad.linkedArchetype.replace(/_/g, ' ')})` : ''}`
                                      : ad.campaignName || `Ad ID ${ad.adId}`}
                                  </span>
                                </td>
                                <td className="px-3 py-3">
                                  <StatusLabel
                                    label={ad.fatigueStatus.replace(/_/g, ' ')}
                                    tone={
                                      ad.fatigueStatus === 'healthy'
                                        ? 'success'
                                        : ad.fatigueStatus === 'fatigue_risk'
                                        ? 'danger'
                                        : ad.fatigueStatus === 'watch_frequency'
                                        ? 'warning'
                                        : 'neutral'
                                    }
                                  />
                                </td>
                                <td className="px-3 py-3 text-right font-mono-num tabular-nums font-bold text-[#15221b]">
                                  {formatCurrencyValue(ad.spend, currency)}
                                </td>
                                <td className="px-3 py-3 text-right font-mono-num tabular-nums text-[#33453a]">
                                  {formatInteger(ad.impressions)}
                                </td>
                                <td className="px-3 py-3 text-right font-mono-num tabular-nums text-[#33453a]">
                                  {ad.frequency !== null ? ad.frequency.toFixed(2) : '—'}
                                </td>
                                <td className="px-3 py-3 text-right font-mono-num tabular-nums">
                                  <span className="font-semibold text-[#15221b] block">{formatPercent(ad.ctr)}</span>
                                  <span className="text-[10px] text-[#718078]">{formatCurrencyValue(ad.cpc, currency)}</span>
                                </td>
                                <td className="px-3 py-3 text-right font-mono-num tabular-nums text-[#33453a]">
                                  {formatCurrencyValue(ad.cpm, currency)}
                                </td>
                                <td className="px-3 py-3 text-right font-mono-num tabular-nums">
                                  {ad.conversions !== null ? (
                                    <>
                                      <span className="font-semibold text-[#16834b] block">
                                        {ad.conversions.toLocaleString('en-US', { maximumFractionDigits: 2 })}
                                      </span>
                                      <span className="text-[10px] text-[#718078]">
                                        {ad.costPerConversion !== null
                                          ? `${formatCurrencyValue(ad.costPerConversion, currency)} CPA`
                                          : '—'}
                                      </span>
                                    </>
                                  ) : (
                                    <span className="text-[#718078]">—</span>
                                  )}
                                </td>
                                <td className="px-4 py-3 text-right font-mono-num tabular-nums font-semibold text-[#15221b]">
                                  {ad.roas !== null ? `${ad.roas.toFixed(2)}x` : '—'}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                </>
              ) : null}
            </div>
          )}
        </>
      )}
    </div>
  );
};
