import React, { useEffect, useState } from 'react';
import { Award, Plus, ShieldCheck, Send } from 'lucide-react';
import { apiRequest } from '../../services/apiClient';
import type { PerformanceAppraisal, StaffProfileRecord } from '../../types/dspSmart';
import { ModalShell, StatusLabel } from '../../components/ui/DataPrimitives';

interface AppraisalsTabProps {
  orgId: string;
  staff: StaffProfileRecord[];
  canManageAppraisals: boolean;
  canApproveSalary: boolean;
  onNotify: (msg: string) => void;
}

export const AppraisalsTab: React.FC<AppraisalsTabProps> = ({
  orgId,
  staff,
  canManageAppraisals,
  canApproveSalary,
  onNotify,
}) => {
  const [appraisals, setAppraisals] = useState<PerformanceAppraisal[]>([]);
  const [loading, setLoading] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [decisionNotes, setDecisionNotes] = useState<Record<string, string>>({});

  const today = new Date().toISOString().slice(0, 10);
  const monthStart = `${today.slice(0, 8)}01`;

  const [form, setForm] = useState({
    staffId: staff[0]?.id || '',
    periodLabel: 'Monthly Performance Review',
    periodStart: monthStart,
    periodEnd: today,
    qualityScore: 4,
    timelinessScore: 4,
    consistencyScore: 4,
    initiativeScore: 4,
    collaborationScore: 4,
    managerNotes: '',
    recommendedAction: 'none' as PerformanceAppraisal['recommendedAction'],
    salaryReviewStatus: 'not_applicable' as PerformanceAppraisal['salaryReviewStatus'],
    salaryReviewNotes: '',
  });

  const loadAppraisals = async () => {
    setLoading(true);
    try {
      const rows = await apiRequest<PerformanceAppraisal[]>('/api/bi/appraisals', {
        headers: { 'X-Organization-Id': orgId },
      });
      setAppraisals(rows || []);
    } catch (err: any) {
      onNotify(err?.message || 'Could not load appraisals.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (orgId && orgId !== 'all') loadAppraisals();
  }, [orgId]);

  const handleCreateAppraisal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManageAppraisals) return;
    setSaving(true);
    try {
      await apiRequest('/api/bi/appraisals', {
        method: 'POST',
        headers: { 'X-Organization-Id': orgId },
        body: JSON.stringify({ organizationId: orgId, ...form }),
      });
      setCreateOpen(false);
      await loadAppraisals();
      onNotify('Performance appraisal created from verified workspace evidence.');
    } catch (err: any) {
      onNotify(err?.message || 'Could not create appraisal.');
    } finally {
      setSaving(false);
    }
  };

  const updateAppraisalStatus = async (
    appraisal: PerformanceAppraisal,
    patch: Partial<PerformanceAppraisal>
  ) => {
    try {
      await apiRequest(`/api/bi/appraisals/${appraisal.id}`, {
        method: 'PATCH',
        headers: { 'X-Organization-Id': orgId },
        body: JSON.stringify({ organizationId: orgId, ...patch }),
      });
      await loadAppraisals();
      onNotify('Appraisal updated.');
    } catch (err: any) {
      onNotify(err?.message || 'Could not update appraisal.');
    }
  };

  const submitSalaryDecision = async (
    appraisal: PerformanceAppraisal,
    decision: 'approved' | 'rejected' | 'deferred'
  ) => {
    try {
      await apiRequest(`/api/bi/appraisals/${appraisal.id}/salary-decision`, {
        method: 'POST',
        headers: { 'X-Organization-Id': orgId },
        body: JSON.stringify({
          organizationId: orgId,
          decision,
          notes: (decisionNotes[appraisal.id] || '').trim(),
        }),
      });
      await loadAppraisals();
      onNotify(
        decision === 'approved'
          ? 'Human salary review approval recorded.'
          : `Salary review marked as ${decision}.`
      );
    } catch (err: any) {
      onNotify(err?.message || 'Could not record salary review decision.');
    }
  };

  const staffById = new Map(staff.map((s) => [s.id, s]));

  return (
    <div className="space-y-4">
      <section className="bg-white border border-[#e6ece8] rounded-xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div>
            <h2 className="text-sm font-bold text-[#15221b]">
              Evidence-Based Performance Appraisals & Human-Gated Compensation Support
            </h2>
            <p className="text-[11px] text-[#718078] mt-0.5">
              Aggregates approved daily weighted scores, deliverable completion, KR progress, and KPI outcomes. Salary review actions strictly require explicit human approval.
            </p>
          </div>
          {canManageAppraisals && staff.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setForm((f) => ({ ...f, staffId: f.staffId || staff[0]?.id || '' }));
                setCreateOpen(true);
              }}
              className="rounded-lg bg-[#16834b] hover:bg-[#116d3e] text-white px-3.5 py-2 text-xs font-bold cursor-pointer"
            >
              <Plus className="inline w-3.5 h-3.5 mr-1.5" />
              New appraisal
            </button>
          )}
        </div>

        {loading && appraisals.length === 0 ? (
          <p className="text-xs text-[#718078] py-4">Loading appraisals…</p>
        ) : appraisals.length === 0 ? (
          <div className="rounded-lg border border-dashed border-[#dfe7e1] p-6 text-center text-xs text-[#718078]">
            No appraisals created yet. Create an appraisal to snapshot verified staff execution data over a selected review period.
          </div>
        ) : (
          <div className="space-y-3">
            {appraisals.map((a) => {
              const member = staffById.get(a.staffId);
              return (
                <div key={a.id} className="rounded-xl border border-[#e6ece8] p-4 bg-[#fafcfb]">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <Award className="w-4 h-4 text-[#16834b]" />
                        <h3 className="text-sm font-bold text-[#15221b]">
                          {member?.fullName || 'Staff Member'} — {a.periodLabel}
                        </h3>
                      </div>
                      <div className="text-[11px] text-[#718078] mt-0.5">
                        {a.periodStart} to {a.periodEnd} · Overall Rating:{' '}
                        <b className="text-[#15221b]">{a.overallRating}/5</b>
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      <StatusLabel
                        label={a.status.replace(/_/g, ' ')}
                        tone={a.status === 'finalized' ? 'success' : a.status === 'shared_with_staff' ? 'warning' : 'neutral'}
                      />
                      <StatusLabel
                        label={`Salary: ${a.salaryReviewStatus.replace(/_/g, ' ')}`}
                        tone={a.salaryReviewStatus === 'approved_by_human' ? 'success' : 'neutral'}
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 mt-3 text-[11px]">
                    <div className="bg-white border border-[#e6ece8] rounded p-2">
                      <span className="text-[#718078] block">Completion rate</span>
                      <b className="text-[#15221b] text-xs">{a.deliverableCompletionRate}%</b>
                    </div>
                    <div className="bg-white border border-[#e6ece8] rounded p-2">
                      <span className="text-[#718078] block">Avg reported</span>
                      <b className="text-[#15221b] text-xs">{a.avgDailyReportedScore}%</b>
                    </div>
                    <div className="bg-white border border-[#e6ece8] rounded p-2">
                      <span className="text-[#718078] block">Avg approved</span>
                      <b className="text-[#16834b] text-xs">{a.avgDailyApprovedScore}%</b>
                    </div>
                    <div className="bg-white border border-[#e6ece8] rounded p-2">
                      <span className="text-[#718078] block">Days met target</span>
                      <b className="text-[#15221b] text-xs">
                        {a.daysMeetingThreshold} / {a.totalReportingDays}
                      </b>
                    </div>
                    <div className="bg-white border border-[#e6ece8] rounded p-2">
                      <span className="text-[#718078] block">Blocked incidents</span>
                      <b className="text-[#15221b] text-xs">{a.blockedIncidents}</b>
                    </div>
                  </div>

                  {a.managerNotes && (
                    <p className="text-xs text-[#33453a] mt-3 bg-white border border-[#eef2ef] rounded p-2.5">
                      {a.managerNotes}
                    </p>
                  )}

                  {(canManageAppraisals || canApproveSalary) && (
                    <div className="space-y-2 mt-3 pt-2.5 border-t border-[#eef2ef]">
                      {a.salaryReviewStatus === 'recommended_for_review' &&
                        a.status !== 'finalized' &&
                        (canApproveSalary ? (
                          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-lg border border-[#dcebe1] bg-[#f5faf6] p-2.5">
                            <input
                              value={decisionNotes[a.id] || ''}
                              onChange={(e) =>
                                setDecisionNotes((prev) => ({ ...prev, [a.id]: e.target.value }))
                              }
                              placeholder="Optional compensation decision note…"
                              className="min-w-0 flex-1 rounded-md border border-[#dfe7e1] bg-white px-2.5 py-1.5 text-[11px]"
                            />
                            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                onClick={() => void submitSalaryDecision(a, 'approved')}
                                className="rounded-lg bg-[#16834b] text-white px-3 py-1.5 text-[11px] font-bold cursor-pointer"
                              >
                                <ShieldCheck className="inline w-3.5 h-3.5 mr-1" />
                                Approve salary review
                              </button>
                              <button
                                type="button"
                                onClick={() => void submitSalaryDecision(a, 'deferred')}
                                className="rounded-lg border border-[#dfe7e1] bg-white px-2.5 py-1.5 text-[11px] font-semibold cursor-pointer"
                              >
                                Defer
                              </button>
                              <button
                                type="button"
                                onClick={() => void submitSalaryDecision(a, 'rejected')}
                                className="rounded-lg border border-[#f2c9c9] bg-[#fff5f5] text-[#b34848] px-2.5 py-1.5 text-[11px] font-semibold cursor-pointer"
                              >
                                Reject
                              </button>
                            </div>
                          </div>
                        ) : (
                          <p className="text-[11px] text-[#718078]">
                            Pending human compensation approval (requires organization owner / salary.approve permission).
                          </p>
                        ))}

                      {canManageAppraisals && a.status !== 'finalized' && (
                        <div className="flex flex-wrap items-center justify-end gap-2">
                          {a.status === 'draft' && (
                            <button
                              type="button"
                              onClick={() => updateAppraisalStatus(a, { status: 'shared_with_staff' })}
                              className="rounded-lg border border-[#dfe7e1] bg-white px-3 py-1.5 text-[11px] font-semibold cursor-pointer"
                            >
                              <Send className="inline w-3 h-3 mr-1" />
                              Share with staff
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => updateAppraisalStatus(a, { status: 'finalized' })}
                            className="rounded-lg bg-[#10251a] text-white px-3 py-1.5 text-[11px] font-bold cursor-pointer"
                          >
                            Finalize appraisal
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      <ModalShell
        isOpen={createOpen}
        title="Create performance appraisal"
        subtitle="System calculates approved daily scores, deliverable completion, and KR progress automatically from verified records."
        onClose={() => setCreateOpen(false)}
      >
        <form onSubmit={handleCreateAppraisal} className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="text-xs font-semibold text-[#52635a]">
              Staff member
              <select
                required
                value={form.staffId}
                onChange={(e) => setForm({ ...form, staffId: e.target.value })}
                className="block w-full mt-1 border border-[#dfe7e1] rounded-lg p-2 text-xs bg-white"
              >
                {staff.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.fullName} ({s.department})
                  </option>
                ))}
              </select>
            </label>
            <label className="text-xs font-semibold text-[#52635a]">
              Period label
              <input
                required
                value={form.periodLabel}
                onChange={(e) => setForm({ ...form, periodLabel: e.target.value })}
                className="block w-full mt-1 border border-[#dfe7e1] rounded-lg p-2 text-xs"
              />
            </label>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <label className="text-xs font-semibold text-[#52635a]">
              Period start
              <input
                required
                type="date"
                value={form.periodStart}
                onChange={(e) => setForm({ ...form, periodStart: e.target.value })}
                className="block w-full mt-1 border border-[#dfe7e1] rounded-lg p-2 text-xs"
              />
            </label>
            <label className="text-xs font-semibold text-[#52635a]">
              Period end
              <input
                required
                type="date"
                value={form.periodEnd}
                onChange={(e) => setForm({ ...form, periodEnd: e.target.value })}
                className="block w-full mt-1 border border-[#dfe7e1] rounded-lg p-2 text-xs"
              />
            </label>
          </div>
          <div className="grid grid-cols-5 gap-2">
            {(
              [
                ['qualityScore', 'Quality'],
                ['timelinessScore', 'Timeliness'],
                ['consistencyScore', 'Consistency'],
                ['initiativeScore', 'Initiative'],
                ['collaborationScore', 'Collab'],
              ] as const
            ).map(([key, label]) => (
              <label key={key} className="text-[11px] font-semibold text-[#52635a]">
                {label} (0-5)
                <input
                  type="number"
                  step="0.5"
                  min={0}
                  max={5}
                  value={form[key]}
                  onChange={(e) => setForm({ ...form, [key]: Number(e.target.value) })}
                  className="block w-full mt-1 border border-[#dfe7e1] rounded-md p-1.5 text-xs"
                />
              </label>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-3">
            <label className="text-xs font-semibold text-[#52635a]">
              Recommended action
              <select
                value={form.recommendedAction}
                onChange={(e) => setForm({ ...form, recommendedAction: e.target.value as any })}
                className="block w-full mt-1 border border-[#dfe7e1] rounded-lg p-2 text-xs bg-white"
              >
                <option value="none">None</option>
                <option value="recognition">Recognition</option>
                <option value="training_support">Training & Support</option>
                <option value="merit_review">Merit Review</option>
                <option value="pip_support">Structured Coaching Support</option>
              </select>
            </label>
            <label className="text-xs font-semibold text-[#52635a]">
              Human salary review proposal
              <select
                value={form.salaryReviewStatus}
                onChange={(e) => setForm({ ...form, salaryReviewStatus: e.target.value as any })}
                className="block w-full mt-1 border border-[#dfe7e1] rounded-lg p-2 text-xs bg-white"
              >
                <option value="not_applicable">Not applicable</option>
                <option value="recommended_for_review">Recommend for human review</option>
                <option value="deferred">Deferred</option>
              </select>
            </label>
          </div>
          <label className="text-xs font-semibold text-[#52635a] block">
            Manager review notes
            <textarea
              rows={3}
              value={form.managerNotes}
              onChange={(e) => setForm({ ...form, managerNotes: e.target.value })}
              placeholder="Summarize verified wins, blockers faced, and coaching plan."
              className="block w-full mt-1 border border-[#dfe7e1] rounded-lg p-2 text-xs"
            />
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setCreateOpen(false)}
              className="rounded-lg border border-[#dfe7e1] px-4 py-2 text-xs font-semibold"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-lg bg-[#16834b] text-white px-4 py-2 text-xs font-bold disabled:opacity-50"
            >
              {saving ? 'Computing metrics…' : 'Create appraisal'}
            </button>
          </div>
        </form>
      </ModalShell>
    </div>
  );
};
