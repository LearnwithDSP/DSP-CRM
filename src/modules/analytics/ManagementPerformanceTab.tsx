import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  RotateCcw,
  Sparkles,
  AlertTriangle,
  Eye,
  Clock,
} from 'lucide-react';
import { apiRequest } from '../../services/apiClient';
import type {
  DailyDeliverable,
  DailyPerformanceReport,
  DailyScoreBreakdown,
  StaffProfileRecord,
} from '../../types/dspSmart';
import { ModalShell, StatCard, StatusLabel } from '../../components/ui/DataPrimitives';

interface StaffSummaryRow {
  staff: StaffProfileRecord;
  todayScores: DailyScoreBreakdown;
  totalDeliverables: number;
  completedDeliverables: number;
  overdueCount: number;
  blockedCount: number;
  reportsCount: number;
  pendingReviewReportsCount: number;
  avgReportedScore: number;
  avgApprovedScore: number;
}

interface ManagementOverviewResponse {
  today: string;
  staffSummaries: StaffSummaryRow[];
  pendingReports: DailyPerformanceReport[];
  recentReports: DailyPerformanceReport[];
  blockedDeliverables: DailyDeliverable[];
  overdueDeliverables: DailyDeliverable[];
}

interface ManagementPerformanceTabProps {
  orgId: string;
  canReview: boolean;
  onNotify: (msg: string) => void;
}

export const ManagementPerformanceTab: React.FC<ManagementPerformanceTabProps> = ({
  orgId,
  canReview,
  onNotify,
}) => {
  const [data, setData] = useState<ManagementOverviewResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [reviewNotesDrafts, setReviewNotesDrafts] = useState<Record<string, string>>({});
  const [reviewingId, setReviewingId] = useState<string | null>(null);
  const [selectedStaffProfile, setSelectedStaffProfile] = useState<{
    staff: StaffProfileRecord;
    deliverables: DailyDeliverable[];
    reports: DailyPerformanceReport[];
  } | null>(null);
  const [aiInsights, setAiInsights] = useState<{
    summary: string;
    topBottlenecks: string[];
    teamSupportRecommendations: string[];
    modelUsed: string;
  } | null>(null);
  const [aiLoading, setAiLoading] = useState(false);

  const loadOverview = async () => {
    setLoading(true);
    try {
      const res = await apiRequest<ManagementOverviewResponse>('/api/bi/management/overview', {
        headers: { 'X-Organization-Id': orgId },
      });
      setData(res);
    } catch (err: any) {
      onNotify(err?.message || 'Could not load management performance overview.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (orgId && orgId !== 'all') {
      loadOverview();
    }
  }, [orgId]);

  const handleReviewReport = async (
    reportId: string,
    action: 'approve' | 'return_for_correction'
  ) => {
    setReviewingId(reportId);
    try {
      await apiRequest(`/api/bi/daily-reports/${reportId}/review`, {
        method: 'POST',
        headers: { 'X-Organization-Id': orgId },
        body: JSON.stringify({
          organizationId: orgId,
          action,
          reviewNotes: reviewNotesDrafts[reportId] || '',
        }),
      });
      await loadOverview();
      onNotify(
        action === 'approve'
          ? 'Daily report verified and approved.'
          : 'Daily report returned to staff for correction.'
      );
    } catch (err: any) {
      onNotify(err?.message || 'Could not submit report review.');
    } finally {
      setReviewingId(null);
    }
  };

  const openStaffDrilldown = async (staffId: string) => {
    try {
      const detail = await apiRequest<any>(`/api/bi/management/staff/${staffId}`, {
        headers: { 'X-Organization-Id': orgId },
      });
      setSelectedStaffProfile(detail);
    } catch (err: any) {
      onNotify(err?.message || 'Could not load individual staff profile.');
    }
  };

  const generateAiPatternInsights = async () => {
    setAiLoading(true);
    try {
      const insights = await apiRequest<any>('/api/bi/management/ai-insights', {
        method: 'POST',
        headers: { 'X-Organization-Id': orgId },
        body: JSON.stringify({ organizationId: orgId }),
      });
      setAiInsights(insights);
    } catch (err: any) {
      onNotify(err?.message || 'Could not analyze team patterns.');
    } finally {
      setAiLoading(false);
    }
  };

  if (loading && !data) {
    return <p className="text-xs text-[#718078] py-6">Loading management monitor…</p>;
  }

  const summaries = data?.staffSummaries || [];
  const pendingReports = data?.pendingReports || [];
  const blocked = data?.blockedDeliverables || [];
  const overdue = data?.overdueDeliverables || [];
  const staffById = new Map(summaries.map((s) => [s.staff.id, s.staff]));

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
        <StatCard
          label="Active team members"
          value={summaries.length}
          detail="Scoped to selected workspace"
        />
        <StatCard
          label="Reports awaiting review"
          value={pendingReports.length}
          detail={pendingReports.length > 0 ? 'Manager verification needed' : 'All reports reviewed'}
          tone={pendingReports.length > 0 ? 'warning' : 'default'}
        />
        <StatCard
          label="Blocked deliverables"
          value={blocked.length}
          detail="Reported with active blockers"
          tone={blocked.length > 0 ? 'danger' : 'default'}
        />
        <StatCard
          label="Overdue items"
          value={overdue.length}
          detail="Past due date and unapproved"
          tone={overdue.length > 0 ? 'warning' : 'default'}
        />
      </div>

      {/* Pending Review Queue */}
      <section className="bg-white border border-[#e6ece8] rounded-xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <div>
            <h2 className="text-sm font-bold text-[#15221b]">
              Daily Reports Pending Review ({pendingReports.length})
            </h2>
            <p className="text-[11px] text-[#718078]">
              Reported scores remain provisional until reviewed and approved by a manager or admin.
            </p>
          </div>
        </div>

        {pendingReports.length === 0 ? (
          <p className="text-xs text-[#718078] py-3">
            No daily reports are currently waiting for manager approval.
          </p>
        ) : (
          <div className="space-y-3">
            {pendingReports.map((rep) => {
              const member = staffById.get(rep.staffId);
              return (
                <div key={rep.id} className="rounded-lg border border-[#e6ece8] p-4 bg-[#fafcfb]">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="text-sm font-bold text-[#15221b]">
                        {member?.fullName || 'Staff Member'} · {rep.reportDate} (Rev #{rep.revisionNumber})
                      </div>
                      <div className="text-[11px] text-[#647168] mt-0.5">
                        Reported: <b>{rep.reportedScore}%</b> · Target: <b>{rep.expectedThreshold}%</b> · Completed:{' '}
                        {rep.completedCount} · Partial: {rep.partialCount} · Blocked: {rep.blockedCount}
                      </div>
                    </div>
                    <StatusLabel
                      label={rep.reportedScore >= rep.expectedThreshold ? 'Above threshold' : 'Below threshold'}
                      tone={rep.reportedScore >= rep.expectedThreshold ? 'success' : 'warning'}
                    />
                  </div>
                  {rep.summaryNotes && (
                    <p className="text-xs text-[#33453a] mt-2 bg-white rounded p-2.5 border border-[#eef2ef]">
                      {rep.summaryNotes}
                    </p>
                  )}
                  {rep.assistanceRequested && (
                    <p className="text-xs text-[#986019] mt-1.5">
                      <b>Support requested:</b> {rep.assistanceRequested}
                    </p>
                  )}
                  {canReview && (
                    <div className="flex flex-col sm:flex-row gap-2 mt-3">
                      <input
                        value={reviewNotesDrafts[rep.id] || ''}
                        onChange={(e) =>
                          setReviewNotesDrafts((d) => ({ ...d, [rep.id]: e.target.value }))
                        }
                        placeholder="Manager feedback or verification note…"
                        className="flex-1 border border-[#dfe7e1] rounded-lg px-3 py-1.5 text-xs bg-white"
                      />
                      <button
                        type="button"
                        disabled={reviewingId === rep.id}
                        onClick={() => handleReviewReport(rep.id, 'approve')}
                        className="rounded-lg bg-[#16834b] text-white px-3 py-1.5 text-xs font-bold cursor-pointer disabled:opacity-50"
                      >
                        <CheckCircle2 className="inline w-3.5 h-3.5 mr-1" />
                        Approve score
                      </button>
                      <button
                        type="button"
                        disabled={reviewingId === rep.id}
                        onClick={() => handleReviewReport(rep.id, 'return_for_correction')}
                        className="rounded-lg border border-[#e6c280] bg-[#fffaf0] text-[#986019] px-3 py-1.5 text-xs font-bold cursor-pointer disabled:opacity-50"
                      >
                        <RotateCcw className="inline w-3.5 h-3.5 mr-1" />
                        Return for correction
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Staff Performance Overview Table */}
      <section className="bg-white border border-[#e6ece8] rounded-xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <h2 className="text-sm font-bold text-[#15221b]">Staff Execution Scorecard</h2>
          <button
            type="button"
            onClick={generateAiPatternInsights}
            disabled={aiLoading}
            className="rounded-lg border border-[#dcebe1] bg-[#f5faf6] px-3 py-1.5 text-xs font-bold text-[#16834b] cursor-pointer disabled:opacity-50"
          >
            <Sparkles className="inline w-3.5 h-3.5 mr-1" />
            {aiLoading ? 'Analyzing patterns…' : 'Analyze team patterns with Paddy AI'}
          </button>
        </div>

        {aiInsights && (
          <div className="mb-4 rounded-lg border border-[#dcebe1] bg-[#f5faf6] p-4 text-xs text-[#33453a] space-y-2">
            <div className="font-bold text-[#15221b]">
              Paddy AI Team Performance Insights ({aiInsights.modelUsed})
            </div>
            <p>{aiInsights.summary}</p>
            {aiInsights.topBottlenecks.length > 0 && (
              <div>
                <b>Observed bottlenecks:</b>
                <ul className="list-disc pl-4 mt-0.5">
                  {aiInsights.topBottlenecks.map((b, i) => (
                    <li key={i}>{b}</li>
                  ))}
                </ul>
              </div>
            )}
            {aiInsights.teamSupportRecommendations.length > 0 && (
              <div>
                <b>Support actions:</b>
                <ul className="list-disc pl-4 mt-0.5">
                  {aiInsights.teamSupportRecommendations.map((r, i) => (
                    <li key={i}>{r}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-[#eef2ef] text-[11px] text-[#718078]">
                <th className="py-2 pr-3">Staff</th>
                <th className="py-2 pr-3">Today Reported / Approved</th>
                <th className="py-2 pr-3">Avg Reported</th>
                <th className="py-2 pr-3">Avg Approved</th>
                <th className="py-2 pr-3">Alerts</th>
                <th className="py-2 text-right">Drill-down</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#eef2ef]">
              {summaries.map((row) => (
                <tr key={row.staff.id}>
                  <td className="py-3 pr-3">
                    <div className="font-bold text-[#15221b]">{row.staff.fullName}</div>
                    <div className="text-[11px] text-[#718078]">
                      {row.staff.department} · Target {row.staff.dailySuccessThreshold}%
                    </div>
                  </td>
                  <td className="py-3 pr-3 tabular-nums">
                    <b>{row.todayScores.reportedPercentage}%</b> /{' '}
                    <span className="text-[#16834b] font-bold">{row.todayScores.approvedPercentage}%</span>
                  </td>
                  <td className="py-3 pr-3 tabular-nums">{row.avgReportedScore}%</td>
                  <td className="py-3 pr-3 tabular-nums font-bold text-[#16834b]">
                    {row.avgApprovedScore}%
                  </td>
                  <td className="py-3 pr-3">
                    <div className="flex flex-wrap gap-1">
                      {row.blockedCount > 0 && (
                        <StatusLabel label={`${row.blockedCount} blocked`} tone="danger" />
                      )}
                      {row.overdueCount > 0 && (
                        <StatusLabel label={`${row.overdueCount} overdue`} tone="warning" />
                      )}
                      {row.blockedCount === 0 && row.overdueCount === 0 && (
                        <StatusLabel label="Clear" tone="success" />
                      )}
                    </div>
                  </td>
                  <td className="py-3 text-right">
                    <button
                      type="button"
                      onClick={() => openStaffDrilldown(row.staff.id)}
                      className="rounded border border-[#dfe7e1] px-2.5 py-1 text-[11px] font-semibold hover:bg-[#f7faf8] cursor-pointer"
                    >
                      <Eye className="inline w-3 h-3 mr-1" />
                      Profile
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Blockers & Overdue Alerts */}
      {(blocked.length > 0 || overdue.length > 0) && (
        <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="bg-white border border-[#f2c9c9] rounded-xl p-4">
            <h3 className="text-xs font-bold text-[#b34848] mb-2 flex items-center gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5" />
              Blocked Deliverables ({blocked.length})
            </h3>
            <ul className="space-y-1.5 text-xs">
              {blocked.map((d) => (
                <li key={d.id} className="border-b border-[#f8e7e7] pb-1.5">
                  <div className="font-semibold text-[#15221b]">{d.title}</div>
                  <div className="text-[11px] text-[#718078]">
                    {staffById.get(d.assignedStaffId || '')?.fullName || 'Unassigned'} ·{' '}
                    {d.blockerReason || 'No blocker note'}
                  </div>
                </li>
              ))}
            </ul>
          </div>
          <div className="bg-white border border-[#f0d8a8] rounded-xl p-4">
            <h3 className="text-xs font-bold text-[#986019] mb-2 flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5" />
              Overdue Deliverables ({overdue.length})
            </h3>
            <ul className="space-y-1.5 text-xs">
              {overdue.map((d) => (
                <li key={d.id} className="border-b border-[#f8efd9] pb-1.5">
                  <div className="font-semibold text-[#15221b]">{d.title}</div>
                  <div className="text-[11px] text-[#718078]">
                    Due {d.dueDate} · {staffById.get(d.assignedStaffId || '')?.fullName || 'Unassigned'}
                  </div>
                </li>
              ))}
            </ul>
          </div>
        </section>
      )}

      {/* Individual Staff Drill-Down Modal */}
      <ModalShell
        isOpen={Boolean(selectedStaffProfile)}
        title={selectedStaffProfile?.staff.fullName || 'Staff performance'}
        subtitle={`${selectedStaffProfile?.staff.jobTitle || ''} · ${selectedStaffProfile?.staff.department || ''}`}
        onClose={() => setSelectedStaffProfile(null)}
      >
        {selectedStaffProfile && (
          <div className="space-y-4 text-xs">
            <div>
              <h4 className="font-bold text-[#15221b] mb-2">
                Recent Daily Score Trend ({selectedStaffProfile.reports.length} reports)
              </h4>
              {selectedStaffProfile.reports.length === 0 ? (
                <p className="text-[#718078]">No daily reports submitted yet.</p>
              ) : (
                <div className="space-y-2">
                  {selectedStaffProfile.reports.slice(0, 10).map((rep) => (
                    <div key={rep.id} className="border border-[#e6ece8] rounded-lg p-2.5">
                      <div className="flex items-center justify-between mb-1">
                        <span className="font-semibold">{rep.reportDate}</span>
                        <StatusLabel
                          label={rep.status.replace(/_/g, ' ')}
                          tone={
                            rep.status === 'approved'
                              ? 'success'
                              : rep.status === 'returned_for_correction'
                              ? 'warning'
                              : 'neutral'
                          }
                        />
                      </div>
                      <div className="text-[11px] text-[#647168] mb-1">
                        Reported: <b>{rep.reportedScore}%</b> · Approved:{' '}
                        <b>{rep.approvedScore !== null ? `${rep.approvedScore}%` : 'Pending'}</b>
                      </div>
                      <div className="h-1.5 rounded-full bg-[#edf2ee] overflow-hidden">
                        <div
                          className="h-full bg-[#16834b]"
                          style={{ width: `${Math.min(100, rep.approvedScore ?? rep.reportedScore)}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </ModalShell>
    </div>
  );
};
