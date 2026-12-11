import React from 'react';
import { BarChart3, Target, TrendingUp, CheckCircle2, Download, Sparkles } from 'lucide-react';
import { useApp } from '../../contexts/AppContext';
import { formatMoneyMinor } from '../../services/apiClient';
import { PageHeader, StatCard, StatusLabel } from '../../components/ui/DataPrimitives';

export const ReportsModule: React.FC = () => {
  const { workspace, activeOrganization, activeOrgId, openUpgradePrompt, showToast } = useApp();

  const opportunities = workspace?.opportunities || [];
  const ads = workspace?.adCampaigns || [];
  const txs = workspace?.financeTransactions || [];

  const wonDeals = opportunities.filter((o) => o.stageName === 'Won');
  const conversionPct =
    opportunities.length > 0 ? ((wonDeals.length / opportunities.length) * 100).toFixed(1) : '0.0';

  const totalAdSpendMinor = ads.reduce((s, a) => s + a.reportedSpendMinor, 0);
  const totalConversions = ads.reduce((s, a) => s + a.trackedConversions, 0);
  const costPerConvMinor =
    totalConversions > 0 ? Math.round(totalAdSpendMinor / totalConversions) : 0;

  const verifiedMinor = txs
    .filter((t) => t.status === 'verified' && t.transactionType !== 'refund')
    .reduce((s, t) => s + t.amountMinor, 0);

  // Source breakdown computed dynamically from workspace opportunities
  const sourceCounts = opportunities.reduce<Record<string, { count: number; valueMinor: number }>>(
    (acc, o) => {
      if (!acc[o.leadSource]) acc[o.leadSource] = { count: 0, valueMinor: 0 };
      acc[o.leadSource].count += 1;
      acc[o.leadSource].valueMinor += o.estimatedValueMinor;
      return acc;
    },
    {}
  );

  const handleExportCsv = () => {
    const header = 'Contact,Title,Source,Stage,ValueNGN,Owner\n';
    const body = opportunities
      .map(
        (o) =>
          `"${o.contactName}","${o.title}","${o.leadSource}","${o.stageName}",${
            o.estimatedValueMinor / 100
          },"${o.assignedOwnerName}"`
      )
      .join('\n');
    const blob = new Blob([header + body], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `dsp-smart-report-${activeOrgId}.csv`;
    link.click();
    URL.revokeObjectURL(url);
    showToast('Workspace pipeline report exported as CSV.');
  };

  const handleScheduledReportClick = () => {
    const isTrialOrRestricted =
      workspace?.billingSummary &&
      (workspace.billingSummary.lifecycleState !== 'active' ||
        workspace.billingSummary.isReadOnly);
    if (isTrialOrRestricted) {
      openUpgradePrompt({
        title: 'Scheduled multi-touch attribution reporting',
        message:
          'Automated weekly PDF executive briefings and cross-channel attribution exports are included when upgrading to an active paid plan.',
        trigger: 'advanced_reporting',
      });
      return;
    }
    showToast('Weekly executive attribution briefing scheduled.');
  };

  return (
    <div>
      <PageHeader
        eyebrow={`Attribution & Insights · ${
          activeOrgId === 'all' ? 'All Workspaces' : activeOrganization?.name || 'Workspace'
        }`}
        title="Reports & analytics"
        subtitle="Measure lead-to-customer conversion, acquisition cost, channel attribution, and verified revenue."
        actions={
          <>
            <button
              onClick={handleScheduledReportClick}
              className="px-3.5 py-2 rounded-lg bg-[#eaf5ee] hover:bg-[#d7eee0] text-[#17683c] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Sparkles className="w-3.5 h-3.5" />
              Schedule executive report
            </button>
            <button
              onClick={handleExportCsv}
              className="px-3.5 py-2 rounded-lg bg-white border border-[#e6ece8] hover:bg-[#f5f8f6] text-[#33453a] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              Export CSV
            </button>
          </>
        }
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 mb-5">
        <StatCard
          label="Lead-to-won rate"
          value={`${conversionPct}%`}
          detail={`${wonDeals.length} of ${opportunities.length} deals won`}
          icon={<TrendingUp className="w-4 h-4" />}
        />
        <StatCard
          label="Tracked cost / conversion"
          value={costPerConvMinor > 0 ? formatMoneyMinor(costPerConvMinor) : '—'}
          detail={`${totalConversions} tracked ad conversions`}
          icon={<Target className="w-4 h-4" />}
        />
        <StatCard
          label="Verified revenue"
          value={formatMoneyMinor(verifiedMinor)}
          detail="Authorized ledger view"
          icon={<CheckCircle2 className="w-4 h-4" />}
        />
        <StatCard
          label="Active lead channels"
          value={Object.keys(sourceCounts).length}
          detail="Attributed pipeline sources"
          icon={<BarChart3 className="w-4 h-4" />}
        />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-white border border-[#e6ece8] rounded-[13px] p-4 shadow-[0_10px_35px_rgba(23,49,34,0.04)]">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-[14px] font-bold text-[#15221b] m-0">Pipeline by lead source</h3>
            <StatusLabel label="Live workspace data" tone="success" />
          </div>
          {Object.keys(sourceCounts).length === 0 ? (
            <p className="text-xs text-[#718078] py-4">No opportunities recorded in this scope.</p>
          ) : (
            <div className="divide-y divide-[#eff3f0]">
              {Object.entries(sourceCounts).map(([src, stats]) => (
                <div key={src} className="py-2.5 flex items-center justify-between text-xs">
                  <div>
                    <strong className="text-[#15221b] block">{src}</strong>
                    <span className="text-[11px] text-[#718078] tabular-nums">
                      {stats.count} opportunities
                    </span>
                  </div>
                  <strong className="font-mono-num tabular-nums text-[#16834b]">
                    {formatMoneyMinor(stats.valueMinor)}
                  </strong>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="bg-white border border-[#e6ece8] rounded-[13px] p-4 shadow-[0_10px_35px_rgba(23,49,34,0.04)]">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-[14px] font-bold text-[#15221b] m-0">
              AI & operational telemetry
            </h3>
            <StatusLabel label="Policy tracked" tone="neutral" />
          </div>
          <div className="divide-y divide-[#eef2ef] text-xs">
            <div className="py-2.5 flex justify-between">
              <span className="text-[#52635a]">AI orchestrator requests logged</span>
              <strong className="font-mono-num tabular-nums">
                {workspace?.aiExecutions.length || 0}
              </strong>
            </div>
            <div className="py-2.5 flex justify-between">
              <span className="text-[#52635a]">Automated workflows active</span>
              <strong className="font-mono-num tabular-nums">
                {(workspace?.workflows || []).filter((w) => w.isActive).length}
              </strong>
            </div>
            <div className="py-2.5 flex justify-between">
              <span className="text-[#52635a]">Pending human approvals</span>
              <strong className="font-mono-num tabular-nums">
                {(workspace?.tasksAndApprovals || []).filter((t) => t.status === 'pending').length}
              </strong>
            </div>
            <div className="py-2.5 flex justify-between">
              <span className="text-[#52635a]">Data import jobs completed</span>
              <strong className="font-mono-num tabular-nums">
                {workspace?.importJobs.length || 0}
              </strong>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
