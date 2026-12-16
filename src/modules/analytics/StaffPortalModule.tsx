import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  AlertTriangle,
  FileCheck2,
  Send,
  Target,
  Award,
  Paperclip,
} from 'lucide-react';
import { useApp } from '../../contexts/AppContext';
import { apiRequest } from '../../services/apiClient';
import type {
  DailyDeliverable,
  DailyPerformanceReport,
  DailyScoreBreakdown,
  DeliverableExecutionStatus,
  OkrKeyResult,
  PerformanceAppraisal,
  StaffProfileRecord,
} from '../../types/dspSmart';
import { PageHeader, StatCard, StatusLabel } from '../../components/ui/DataPrimitives';

interface StaffPortalPayload {
  staffProfile: StaffProfileRecord | null;
  targetDate: string;
  deliverables: DailyDeliverable[];
  todayScore: DailyScoreBreakdown;
  goals: Array<{ id: string; title: string; target_value: number; current_value: number; unit: string }>;
  keyResults: OkrKeyResult[];
  reports: DailyPerformanceReport[];
  appraisals: PerformanceAppraisal[];
}

export const StaffPortalModule: React.FC = () => {
  const { activeOrgId, activeOrganization, showToast } = useApp();
  const [selectedDate, setSelectedDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [data, setData] = useState<StaffPortalPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [notesDraft, setNotesDraft] = useState<Record<string, string>>({});
  const [blockerDraft, setBlockerDraft] = useState<Record<string, string>>({});
  const [ratioDraft, setRatioDraft] = useState<Record<string, number>>({});
  const [evidenceTitleDraft, setEvidenceTitleDraft] = useState<Record<string, string>>({});
  const [evidenceUrlDraft, setEvidenceUrlDraft] = useState<Record<string, string>>({});
  const [updatingId, setUpdatingId] = useState<string | null>(null);

  const [eodSummary, setEodSummary] = useState('');
  const [eodAssistance, setEodAssistance] = useState('');
  const [submittingReport, setSubmittingReport] = useState(false);

  const loadPortal = async () => {
    if (!activeOrgId || activeOrgId === 'all') return;
    setLoading(true);
    setError(null);
    try {
      const payload = await apiRequest<StaffPortalPayload>(
        `/api/bi/staff-portal/me?date=${encodeURIComponent(selectedDate)}`,
        { headers: { 'X-Organization-Id': activeOrgId } }
      );
      setData(payload);
    } catch (err: any) {
      setError(err?.message || 'Could not load your Execution Portal.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadPortal();
  }, [activeOrgId, selectedDate]);

  const updateDeliverable = async (
    deliv: DailyDeliverable,
    nextStatus: DeliverableExecutionStatus
  ) => {
    if (!activeOrgId || activeOrgId === 'all') return;
    setUpdatingId(deliv.id);
    setError(null);
    try {
      const evTitle = (evidenceTitleDraft[deliv.id] || '').trim();
      const evUrl = (evidenceUrlDraft[deliv.id] || '').trim();
      const evidenceItems = evTitle
        ? [...(deliv.evidenceItems || []), { title: evTitle, url: evUrl || undefined }]
        : deliv.evidenceItems;

      await apiRequest(`/api/bi/deliverables/${deliv.id}/report`, {
        method: 'PATCH',
        headers: { 'X-Organization-Id': activeOrgId },
        body: JSON.stringify({
          organizationId: activeOrgId,
          executionStatus: nextStatus,
          completionRatio:
            nextStatus === 'partially_completed' ? ratioDraft[deliv.id] ?? 0.5 : undefined,
          staffNotes: notesDraft[deliv.id] ?? deliv.staffNotes,
          blockerReason: blockerDraft[deliv.id] ?? deliv.blockerReason,
          evidenceItems,
        }),
      });
      await loadPortal();
      showToast(`Deliverable marked as ${nextStatus.replace('_', ' ')}.`);
    } catch (err: any) {
      setError(err?.message || 'Could not update deliverable.');
    } finally {
      setUpdatingId(null);
    }
  };

  const submitDailyReport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeOrgId || activeOrgId === 'all') return;
    setSubmittingReport(true);
    setError(null);
    try {
      await apiRequest('/api/bi/daily-reports', {
        method: 'POST',
        headers: { 'X-Organization-Id': activeOrgId },
        body: JSON.stringify({
          organizationId: activeOrgId,
          reportDate: selectedDate,
          summaryNotes: eodSummary,
          assistanceRequested: eodAssistance,
        }),
      });
      setEodSummary('');
      setEodAssistance('');
      await loadPortal();
      showToast('End-of-day weighted report submitted for manager review.');
    } catch (err: any) {
      setError(err?.message || 'Could not submit daily report.');
    } finally {
      setSubmittingReport(false);
    }
  };

  if (!activeOrgId || activeOrgId === 'all') {
    return (
      <div className="bg-white border border-[#e6ece8] rounded-xl p-8 text-center text-xs text-[#718078]">
        Select a specific workspace from the sidebar to access your Execution Portal.
      </div>
    );
  }

  const staff = data?.staffProfile || null;
  const deliverables = data?.deliverables || [];
  const dayDeliverables = deliverables.filter((d) => d.dueDate === selectedDate);
  const upcomingDeliverables = deliverables.filter((d) => d.dueDate > selectedDate);
  const score = data?.todayScore;
  const activeReportForDate = (data?.reports || []).find(
    (r) => r.reportDate === selectedDate && r.status !== 'superseded'
  );

  return (
    <div className="space-y-4">
      <PageHeader
        eyebrow={`My Execution Portal · ${activeOrganization?.name || 'Workspace'}`}
        title={staff ? `Welcome, ${staff.firstName}` : 'My Execution Portal'}
        subtitle="Track your assigned goals, complete weighted daily deliverables, attach proof of work, and submit your daily performance report."
        actions={
          <label className="text-xs font-semibold text-[#52635a] flex flex-col sm:flex-row sm:items-center gap-1.5 sm:gap-2 w-full sm:w-auto">
            <span>Execution date</span>
            <input
              type="date"
              value={selectedDate}
              onChange={(e) => setSelectedDate(e.target.value)}
              className="w-full sm:w-auto border border-[#dfe7e1] rounded-lg px-2.5 py-2 sm:py-1.5 text-xs bg-white"
            />
          </label>
        }
      />

      {error && (
        <div role="alert" className="rounded-lg border border-[#f2c9c9] bg-[#fff5f5] p-3 text-xs text-[#b34848]">
          {error}
        </div>
      )}

      {loading && !data ? (
        <p className="text-xs text-[#718078] py-6">Loading your assignments and daily deliverables…</p>
      ) : !staff ? (
        <div className="bg-white border border-[#e6ece8] rounded-xl p-8 text-center">
          <h3 className="text-sm font-bold text-[#15221b]">No Staff Execution Profile Linked</h3>
          <p className="text-xs text-[#718078] mt-1">
            Ask your workspace administrator to create and link your staff profile under Business Intelligence → Staff & Teams.
          </p>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
            <StatCard
              label="Reported weighted score"
              value={`${score?.reportedPercentage ?? 0}%`}
              detail={`Daily target: ${score?.expectedThreshold ?? staff.dailySuccessThreshold}%`}
              icon={<CheckCircle2 className="w-4 h-4" />}
            />
            <StatCard
              label="Approved score"
              value={activeReportForDate?.status === 'approved' ? `${score?.approvedPercentage ?? 0}%` : 'Pending'}
              detail={activeReportForDate ? `Report: ${activeReportForDate.status.replace(/_/g, ' ')}` : 'Not submitted yet'}
              icon={<FileCheck2 className="w-4 h-4" />}
            />
            <StatCard
              label="Today's deliverables"
              value={dayDeliverables.length}
              detail={`${score?.completedCount ?? 0} completed · ${score?.blockedCount ?? 0} blocked`}
              icon={<Clock className="w-4 h-4" />}
            />
            <StatCard
              label="Assigned Key Results"
              value={data?.keyResults.length ?? 0}
              detail={`${data?.goals.length ?? 0} active business goals`}
              icon={<Target className="w-4 h-4" />}
            />
          </div>

          {/* Today's Assigned Deliverables */}
          <section className="bg-white border border-[#e6ece8] rounded-xl p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
              <div>
                <h2 className="text-sm font-bold text-[#15221b]">
                  Deliverables for {selectedDate} ({dayDeliverables.length})
                </h2>
                <p className="text-[11px] text-[#718078]">
                  Mark completion directly or record partial progress, blockers, and proof of work.
                </p>
              </div>
              {score && (
                <StatusLabel
                  label={score.outcome.replace(/_/g, ' ')}
                  tone={
                    score.outcome === 'target_achieved'
                      ? 'success'
                      : score.outcome === 'below_target'
                      ? 'warning'
                      : 'neutral'
                  }
                />
              )}
            </div>

            {dayDeliverables.length === 0 ? (
              <p className="text-xs text-[#718078] py-4">
                No approved deliverables scheduled for {selectedDate}.
              </p>
            ) : (
              <div className="space-y-3">
                {dayDeliverables.map((d) => {
                  const locked = d.reviewStatus === 'approved';
                  const expanded = expandedId === d.id;
                  return (
                    <div key={d.id} className="rounded-xl border border-[#e6ece8] p-4 bg-[#fafcfb]">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="text-sm font-bold text-[#15221b]">{d.title}</h3>
                            <StatusLabel label={`${d.weightPoints} pts`} tone="neutral" />
                            {d.requiresEvidence && (
                              <StatusLabel label="Evidence required" tone="warning" />
                            )}
                          </div>
                          {d.expectedOutput && (
                            <p className="text-xs text-[#33453a] mt-1">
                              <b>Expected output:</b> {d.expectedOutput}
                            </p>
                          )}
                          {d.successCriteria.length > 0 && (
                            <ul className="list-disc pl-4 mt-1 text-[11px] text-[#647168] space-y-0.5">
                              {d.successCriteria.map((c, idx) => (
                                <li key={idx}>{c}</li>
                              ))}
                            </ul>
                          )}
                        </div>
                        <StatusLabel
                          label={`${d.executionStatus.replace(/_/g, ' ')} · ${d.reviewStatus.replace(/_/g, ' ')}`}
                          tone={
                            d.reviewStatus === 'approved' || d.executionStatus === 'completed'
                              ? 'success'
                              : d.executionStatus === 'blocked' || d.reviewStatus === 'returned_for_correction'
                              ? 'danger'
                              : 'neutral'
                          }
                        />
                      </div>

                      {d.reviewFeedback && (
                        <div className="mt-2 rounded bg-[#fffaf0] border border-[#f0d8a8] px-3 py-1.5 text-[11px] text-[#986019]">
                          <b>Manager feedback:</b> {d.reviewFeedback}
                        </div>
                      )}

                      {!locked && (
                        <div className="flex flex-col sm:flex-row flex-wrap items-stretch sm:items-center gap-2 mt-3 pt-2.5 border-t border-[#eef2ef]">
                          <button
                            type="button"
                            disabled={updatingId === d.id}
                            onClick={() => updateDeliverable(d, 'completed')}
                            className="w-full sm:w-auto rounded-lg bg-[#16834b] text-white px-3.5 py-2 sm:py-1.5 text-xs font-bold cursor-pointer disabled:opacity-50"
                          >
                            <CheckCircle2 className="inline w-3.5 h-3.5 mr-1" />
                            Mark completed
                          </button>
                          <button
                            type="button"
                            onClick={() => setExpandedId(expanded ? null : d.id)}
                            className="w-full sm:w-auto rounded-lg border border-[#dfe7e1] bg-white px-3.5 py-2 sm:py-1.5 text-xs font-semibold cursor-pointer"
                          >
                            <Paperclip className="inline w-3.5 h-3.5 mr-1" />
                            {expanded ? 'Hide details' : 'Partial / Blocker / Evidence'}
                          </button>
                        </div>
                      )}

                      {expanded && !locked && (
                        <div className="mt-3 pt-3 border-t border-[#e6ece8] grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                          <label className="font-semibold text-[#52635a]">
                            Completion notes
                            <textarea
                              rows={2}
                              value={notesDraft[d.id] ?? d.staffNotes}
                              onChange={(e) =>
                                setNotesDraft((n) => ({ ...n, [d.id]: e.target.value }))
                              }
                              className="block w-full mt-1 border border-[#dfe7e1] rounded-lg p-2 bg-white font-normal"
                            />
                          </label>
                          <label className="font-semibold text-[#52635a]">
                            Blocker reason (if blocked)
                            <textarea
                              rows={2}
                              value={blockerDraft[d.id] ?? d.blockerReason}
                              onChange={(e) =>
                                setBlockerDraft((b) => ({ ...b, [d.id]: e.target.value }))
                              }
                              className="block w-full mt-1 border border-[#dfe7e1] rounded-lg p-2 bg-white font-normal"
                            />
                          </label>
                          <label className="font-semibold text-[#52635a]">
                            Evidence title / proof label
                            <input
                              value={evidenceTitleDraft[d.id] || ''}
                              onChange={(e) =>
                                setEvidenceTitleDraft((ev) => ({ ...ev, [d.id]: e.target.value }))
                              }
                              placeholder="e.g. CRM outreach log or screenshot"
                              className="block w-full mt-1 border border-[#dfe7e1] rounded-lg p-2 bg-white font-normal"
                            />
                          </label>
                          <label className="font-semibold text-[#52635a]">
                            Evidence link (optional URL)
                            <input
                              value={evidenceUrlDraft[d.id] || ''}
                              onChange={(e) =>
                                setEvidenceUrlDraft((ev) => ({ ...ev, [d.id]: e.target.value }))
                              }
                              placeholder="https://..."
                              className="block w-full mt-1 border border-[#dfe7e1] rounded-lg p-2 bg-white font-normal"
                            />
                          </label>
                          <div className="md:col-span-2 flex flex-wrap items-center gap-2">
                            <label className="text-[11px] font-semibold text-[#52635a] flex items-center gap-1.5">
                              Partial ratio:
                              <input
                                type="number"
                                min={0.1}
                                max={0.9}
                                step={0.1}
                                value={ratioDraft[d.id] ?? 0.5}
                                onChange={(e) =>
                                  setRatioDraft((r) => ({ ...r, [d.id]: Number(e.target.value) }))
                                }
                                className="w-20 border border-[#dfe7e1] rounded px-2 py-1 bg-white"
                              />
                            </label>
                            <button
                              type="button"
                              disabled={updatingId === d.id}
                              onClick={() => updateDeliverable(d, 'partially_completed')}
                              className="rounded-lg border border-[#e6c280] bg-[#fffaf0] text-[#986019] px-3 py-1.5 text-xs font-bold cursor-pointer"
                            >
                              Save partial
                            </button>
                            <button
                              type="button"
                              disabled={updatingId === d.id}
                              onClick={() => updateDeliverable(d, 'blocked')}
                              className="rounded-lg border border-[#f2c9c9] bg-[#fff5f5] text-[#b34848] px-3 py-1.5 text-xs font-bold cursor-pointer"
                            >
                              <AlertTriangle className="inline w-3.5 h-3.5 mr-1" />
                              Report blocked
                            </button>
                            <button
                              type="button"
                              disabled={updatingId === d.id}
                              onClick={() => updateDeliverable(d, 'not_completed')}
                              className="rounded-lg border border-[#dfe7e1] bg-white px-3 py-1.5 text-xs font-semibold cursor-pointer"
                            >
                              Not completed
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* End-of-Day Weighted Report Submission */}
          {dayDeliverables.length > 0 && (
            <section className="bg-white border border-[#e6ece8] rounded-xl p-5">
              <h2 className="text-sm font-bold text-[#15221b] mb-1">
                End-of-Day Weighted Performance Report ({selectedDate})
              </h2>
              {activeReportForDate && activeReportForDate.status !== 'returned_for_correction' ? (
                <div className="rounded-lg bg-[#f5faf6] border border-[#dcebe1] p-4 text-xs text-[#33453a] mt-2">
                  <div className="font-bold text-[#15221b]">
                    Report #{activeReportForDate.revisionNumber} already {activeReportForDate.status.replace(/_/g, ' ')}
                  </div>
                  <p className="mt-1">
                    Reported score: <b>{activeReportForDate.reportedScore}%</b> · Approved score:{' '}
                    <b>
                      {activeReportForDate.approvedScore !== null
                        ? `${activeReportForDate.approvedScore}%`
                        : 'Awaiting manager approval'}
                    </b>
                  </p>
                  {activeReportForDate.reviewNotes && (
                    <p className="mt-1 text-[#52635a]">
                      <b>Manager note:</b> {activeReportForDate.reviewNotes}
                    </p>
                  )}
                </div>
              ) : (
                <form onSubmit={submitDailyReport} className="space-y-3 mt-3">
                  {activeReportForDate?.status === 'returned_for_correction' && (
                    <div className="rounded-lg bg-[#fffaf0] border border-[#f0d8a8] p-3 text-xs text-[#986019]">
                      <b>Returned for correction (Rev #{activeReportForDate.revisionNumber}):</b>{' '}
                      {activeReportForDate.reviewNotes || 'Please review your deliverables and resubmit.'}
                    </div>
                  )}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <label className="text-xs font-semibold text-[#52635a]">
                      Daily execution summary
                      <textarea
                        rows={2}
                        value={eodSummary}
                        onChange={(e) => setEodSummary(e.target.value)}
                        placeholder="Key wins completed today and links to outcomes."
                        className="block w-full mt-1 border border-[#dfe7e1] rounded-lg p-2 text-xs font-normal"
                      />
                    </label>
                    <label className="text-xs font-semibold text-[#52635a]">
                      Support / blocker escalation needed
                      <textarea
                        rows={2}
                        value={eodAssistance}
                        onChange={(e) => setEodAssistance(e.target.value)}
                        placeholder="Optional help needed from your manager or team."
                        className="block w-full mt-1 border border-[#dfe7e1] rounded-lg p-2 text-xs font-normal"
                      />
                    </label>
                  </div>
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                    <span className="text-xs text-[#647168]">
                      Calculated weighted score: <b>{score?.reportedPercentage ?? 0}%</b> (Target:{' '}
                      <b>{score?.expectedThreshold ?? staff.dailySuccessThreshold}%</b>)
                    </span>
                    <button
                      type="submit"
                      disabled={submittingReport}
                      className="w-full sm:w-auto rounded-lg bg-[#16834b] hover:bg-[#116d3e] text-white px-4 py-2.5 sm:py-2 text-xs font-bold cursor-pointer disabled:opacity-50"
                    >
                      <Send className="inline w-3.5 h-3.5 mr-1.5" />
                      {submittingReport
                        ? 'Submitting…'
                        : activeReportForDate?.status === 'returned_for_correction'
                        ? 'Submit corrected revision'
                        : 'Submit EOD report'}
                    </button>
                  </div>
                </form>
              )}
            </section>
          )}

          {/* My Appraisals & Upcoming Deliverables */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <section className="bg-white border border-[#e6ece8] rounded-xl p-5">
              <h3 className="text-sm font-bold text-[#15221b] mb-3">
                Upcoming Deliverables ({upcomingDeliverables.length})
              </h3>
              {upcomingDeliverables.length === 0 ? (
                <p className="text-xs text-[#718078]">No future deliverables queued yet.</p>
              ) : (
                <ul className="space-y-2 text-xs">
                  {upcomingDeliverables.slice(0, 6).map((d) => (
                    <li key={d.id} className="border-b border-[#eef2ef] pb-2 flex justify-between gap-2">
                      <span>{d.title}</span>
                      <span className="text-[#718078] shrink-0">{d.dueDate}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="bg-white border border-[#e6ece8] rounded-xl p-5">
              <h3 className="text-sm font-bold text-[#15221b] mb-3 flex items-center gap-1.5">
                <Award className="w-4 h-4 text-[#16834b]" />
                My Performance Appraisals ({data?.appraisals.length ?? 0})
              </h3>
              {!data?.appraisals.length ? (
                <p className="text-xs text-[#718078]">No finalized or shared appraisals yet.</p>
              ) : (
                <div className="space-y-2.5 text-xs">
                  {data.appraisals.map((a) => (
                    <div key={a.id} className="rounded-lg border border-[#e6ece8] p-3">
                      <div className="flex justify-between">
                        <strong className="text-[#15221b]">{a.periodLabel}</strong>
                        <StatusLabel label={`${a.overallRating}/5`} tone="success" />
                      </div>
                      <p className="text-[11px] text-[#647168] mt-1">
                        Approved Avg: {a.avgDailyApprovedScore}% · Completion: {a.deliverableCompletionRate}%
                      </p>
                      {a.managerNotes && <p className="text-[11px] text-[#33453a] mt-1">{a.managerNotes}</p>}
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        </>
      )}
    </div>
  );
};
