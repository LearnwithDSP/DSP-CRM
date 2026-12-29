import React, { useEffect, useRef, useState } from 'react';
import {
  Sparkles,
  CheckCircle2,
  RefreshCw,
  AlertTriangle,
  Plus,
  Save,
  ShieldCheck,
  Database,
} from 'lucide-react';
import { apiRequest } from '../../services/apiClient';
import type {
  BiEvidenceSummary,
  BiForecastData,
  DailyDeliverable,
  OkrKeyResult,
  OkrKpi,
  OkrObjective,
  StaffProfileRecord,
} from '../../types/dspSmart';
import { StatusLabel } from '../../components/ui/DataPrimitives';
import { HelpTip } from '../../components/ui/HelpTip';

interface BusinessGoalLite {
  id: string;
  title: string;
  description: string;
  target_value: number;
  current_value: number;
  unit: string;
  due_on: string | null;
  status: string;
  plan_status?: string;
  ai_execution_mode?: string | null;
  ai_evidence_summary?: BiEvidenceSummary;
  ai_forecast_data?: BiForecastData | null;
  default_daily_success_threshold?: number;
}

interface OkrPlannerTabProps {
  orgId: string;
  goals: BusinessGoalLite[];
  objectives: OkrObjective[];
  keyResults: OkrKeyResult[];
  kpis: OkrKpi[];
  deliverables: DailyDeliverable[];
  staff: StaffProfileRecord[];
  canManagePlans: boolean;
  initialGoalId?: string | null;
  onRefresh: () => Promise<void>;
  onNotify: (msg: string) => void;
}

export const OkrPlannerTab: React.FC<OkrPlannerTabProps> = ({
  orgId,
  goals,
  objectives,
  keyResults,
  kpis,
  deliverables,
  staff,
  canManagePlans,
  initialGoalId,
  onRefresh,
  onNotify,
}) => {
  const [selectedGoalId, setSelectedGoalId] = useState<string>(initialGoalId || goals[0]?.id || '');
  const [assumptionsInput, setAssumptionsInput] = useState('');
  const [generating, setGenerating] = useState(false);
  const [regeneratingSection, setRegeneratingSection] = useState<string | null>(null);
  const [savingPlan, setSavingPlan] = useState(false);
  const [approvingPlan, setApprovingPlan] = useState(false);
  const [syncingKpis, setSyncingKpis] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [showAdditionalDeliverableForm, setShowAdditionalDeliverableForm] = useState(false);
  const [savingAdditionalDeliverable, setSavingAdditionalDeliverable] = useState(false);
  const [additionalDeliverable, setAdditionalDeliverable] = useState({
    title: '',
    assignedStaffId: staff.find((member) => member.employmentStatus === 'active')?.id || '',
    dueDate: new Date().toISOString().slice(0, 10),
    dueTime: '17:00',
    priority: 'medium' as DailyDeliverable['priority'],
    weightPoints: 10,
    keyResultId: '',
    instructions: '',
    expectedOutput: '',
    successCriteriaText: '',
    expectedKrContribution: '',
    requiresEvidence: false,
  });

  useEffect(() => {
    if (initialGoalId && goals.some((g) => g.id === initialGoalId)) {
      setSelectedGoalId(initialGoalId);
    } else if (!selectedGoalId && goals[0]?.id) {
      setSelectedGoalId(goals[0].id);
    }
  }, [initialGoalId, goals, selectedGoalId]);

  const selectedGoal = goals.find((g) => g.id === selectedGoalId) || goals[0] || null;
  const activeObj = objectives.find((o) => o.goalId === selectedGoal?.id) || null;
  const goalKrs = keyResults.filter((kr) => kr.goalId === selectedGoal?.id);
  const goalKpis = kpis.filter((k) => k.goalId === selectedGoal?.id);
  const goalDeliverables = deliverables.filter((d) => d.goalId === selectedGoal?.id);

  // Editable local draft mirrors
  const [editObjective, setEditObjective] = useState<OkrObjective | null>(activeObj);
  const [editKrs, setEditKrs] = useState<OkrKeyResult[]>(goalKrs);
  const [editKpis, setEditKpis] = useState<OkrKpi[]>(goalKpis);
  const [editDeliverables, setEditDeliverables] = useState<DailyDeliverable[]>(goalDeliverables);
  const [thresholdDraft, setThresholdDraft] = useState<number>(
    Number(selectedGoal?.default_daily_success_threshold ?? 85)
  );
  const [planSaveState, setPlanSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [planSavedAt, setPlanSavedAt] = useState<string | null>(null);
  const lastPlanSnapshotRef = useRef<string | null>(null);
  const planAutosaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const planAutosaveBusyRef = useRef(false);
  const additionalDraftHydratedKeyRef = useRef<string | null>(null);
  const clearAdditionalDraftRef = useRef(false);
  const additionalDraftStorageKey = `dsp-smart:additional-deliverable-draft:${orgId}:${selectedGoal?.id || selectedGoalId || 'new'}`;

  useEffect(() => {
    setEditObjective(activeObj);
    setEditKrs(goalKrs);
    setEditKpis(goalKpis);
    setEditDeliverables(goalDeliverables);
    setThresholdDraft(Number(selectedGoal?.default_daily_success_threshold ?? 85));
    lastPlanSnapshotRef.current = JSON.stringify({
      goalId: selectedGoal?.id || '',
      threshold: Number(selectedGoal?.default_daily_success_threshold ?? 85),
      objective: activeObj,
      keyResults: goalKrs,
      kpis: goalKpis,
      deliverables: goalDeliverables,
    });
    setPlanSaveState('idle');
  }, [selectedGoal?.id, objectives, keyResults, kpis, deliverables]);

  const currentPlanSnapshot = JSON.stringify({
    goalId: selectedGoal?.id || '',
    threshold: thresholdDraft,
    objective: editObjective,
    keyResults: editKrs,
    kpis: editKpis,
    deliverables: editDeliverables,
  });

  useEffect(() => {
    if (!canManagePlans || !selectedGoal || !activeObj) return;
    if (currentPlanSnapshot === lastPlanSnapshotRef.current) return;
    // The full-plan endpoint inserts new records without returning their IDs.
    // Do not auto-submit transient client-only rows; those remain in the manual
    // deliverable composer until the administrator explicitly saves them.
    if (
      editDeliverables.some((item) => !item.id) ||
      editKrs.some((item) => !item.id) ||
      editKpis.some((item) => !item.id)
    ) {
      return;
    }

    if (planAutosaveTimerRef.current) clearTimeout(planAutosaveTimerRef.current);
    const snapshot = currentPlanSnapshot;
    let cancelled = false;
    const persist = async () => {
      if (cancelled) return;
      // Serialize writes. If another save is still running, retry this latest
      // snapshot instead of silently dropping the subsequent edit.
      if (planAutosaveBusyRef.current) {
        planAutosaveTimerRef.current = setTimeout(persist, 300);
        return;
      }
      if (snapshot === lastPlanSnapshotRef.current) return;

      planAutosaveBusyRef.current = true;
      setPlanSaveState('saving');
      try {
        const payload = JSON.parse(snapshot) as {
          goalId: string;
          threshold: number;
          objective: OkrObjective | null;
          keyResults: OkrKeyResult[];
          kpis: OkrKpi[];
          deliverables: DailyDeliverable[];
        };
        await apiRequest('/api/bi/goals/' + payload.goalId + '/plan', {
          method: 'PUT',
          headers: { 'X-Organization-Id': orgId },
          body: JSON.stringify({
            organizationId: orgId,
            defaultDailySuccessThreshold: payload.threshold,
            objective: payload.objective,
            keyResults: payload.keyResults,
            kpis: payload.kpis,
            deliverables: payload.deliverables,
          }),
        });
        lastPlanSnapshotRef.current = snapshot;
        setPlanSaveState('saved');
        setPlanSavedAt(new Date().toISOString());
        setErrorMsg(null);
      } catch (err: any) {
        setPlanSaveState('error');
        setErrorMsg(err?.message || 'Auto-save failed. Use Save edits to retry.');
      } finally {
        planAutosaveBusyRef.current = false;
      }
    };

    planAutosaveTimerRef.current = setTimeout(persist, 850);
    return () => {
      cancelled = true;
      if (planAutosaveTimerRef.current) clearTimeout(planAutosaveTimerRef.current);
    };
  }, [currentPlanSnapshot, canManagePlans, selectedGoal?.id, activeObj?.id, editDeliverables, editKrs, editKpis, orgId]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    additionalDraftHydratedKeyRef.current = null;
    try {
      const raw = window.sessionStorage.getItem(additionalDraftStorageKey);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          setAdditionalDeliverable((current) => ({ ...current, ...parsed }));
          setShowAdditionalDeliverableForm(true);
        } else {
          setShowAdditionalDeliverableForm(false);
        }
      } else {
        setShowAdditionalDeliverableForm(false);
        setAdditionalDeliverable((current) => ({
          ...current,
          title: '',
          instructions: '',
          expectedOutput: '',
          successCriteriaText: '',
          expectedKrContribution: '',
          keyResultId: '',
          requiresEvidence: false,
        }));
      }
    } catch {
      window.sessionStorage.removeItem(additionalDraftStorageKey);
      setShowAdditionalDeliverableForm(false);
    }
    additionalDraftHydratedKeyRef.current = additionalDraftStorageKey;
  }, [additionalDraftStorageKey]);

  useEffect(() => {
    if (typeof window === 'undefined' || additionalDraftHydratedKeyRef.current !== additionalDraftStorageKey) return;
    if (clearAdditionalDraftRef.current) {
      window.sessionStorage.removeItem(additionalDraftStorageKey);
      clearAdditionalDraftRef.current = false;
      return;
    }
    const hasDraftContent = Boolean(
      additionalDeliverable.title.trim() ||
      additionalDeliverable.instructions.trim() ||
      additionalDeliverable.expectedOutput.trim() ||
      additionalDeliverable.successCriteriaText.trim() ||
      additionalDeliverable.expectedKrContribution.trim() ||
      additionalDeliverable.keyResultId ||
      additionalDeliverable.requiresEvidence
    );
    try {
      if (hasDraftContent) {
        window.sessionStorage.setItem(additionalDraftStorageKey, JSON.stringify(additionalDeliverable));
      } else {
        window.sessionStorage.removeItem(additionalDraftStorageKey);
      }
    } catch {
      setErrorMsg('This browser could not retain the deliverable draft. Please use Save and assign before leaving.');
    }
  }, [additionalDraftStorageKey, additionalDeliverable]);

  const discardAdditionalDeliverableDraft = () => {
    clearAdditionalDraftRef.current = true;
    if (typeof window !== 'undefined') {
      window.sessionStorage.removeItem(additionalDraftStorageKey);
    }
    setAdditionalDeliverable({
      title: '',
      assignedStaffId: staff.find((member) => member.employmentStatus === 'active')?.id || '',
      dueDate: new Date().toISOString().slice(0, 10),
      dueTime: '17:00',
      priority: 'medium',
      weightPoints: 10,
      keyResultId: '',
      instructions: '',
      expectedOutput: '',
      successCriteriaText: '',
      expectedKrContribution: '',
      requiresEvidence: false,
    });
    setShowAdditionalDeliverableForm(false);
  };

  const handleGeneratePlan = async () => {
    if (!selectedGoal || !canManagePlans) return;
    setGenerating(true);
    setErrorMsg(null);
    try {
      await apiRequest(`/api/bi/goals/${selectedGoal.id}/generate-plan`, {
        method: 'POST',
        headers: { 'X-Organization-Id': orgId },
        body: JSON.stringify({
          organizationId: orgId,
          userAssumptions: assumptionsInput.trim() || undefined,
        }),
      });
      await onRefresh();
      onNotify('Paddy AI generated an editable draft OKR execution plan.');
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to generate AI execution plan.');
    } finally {
      setGenerating(false);
    }
  };

  const handleRegenerateSection = async (
    section: 'objective' | 'key_result' | 'deliverables' | 'forecast_assumptions'
  ) => {
    if (!selectedGoal || !canManagePlans) return;
    setRegeneratingSection(section);
    setErrorMsg(null);
    try {
      await apiRequest(`/api/bi/goals/${selectedGoal.id}/regenerate-section`, {
        method: 'POST',
        headers: { 'X-Organization-Id': orgId },
        body: JSON.stringify({
          organizationId: orgId,
          section,
          guidance: assumptionsInput.trim() || undefined,
        }),
      });
      await onRefresh();
      onNotify(`Regenerated ${section.replace('_', ' ')} section.`);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Could not regenerate section.');
    } finally {
      setRegeneratingSection(null);
    }
  };

  const handleSavePlan = async () => {
    if (!selectedGoal || !canManagePlans) return;
    setSavingPlan(true);
    setErrorMsg(null);
    try {
      await apiRequest(`/api/bi/goals/${selectedGoal.id}/plan`, {
        method: 'PUT',
        headers: { 'X-Organization-Id': orgId },
        body: JSON.stringify({
          organizationId: orgId,
          defaultDailySuccessThreshold: thresholdDraft,
          objective: editObjective,
          keyResults: editKrs,
          kpis: editKpis,
          deliverables: editDeliverables,
        }),
      });
      await onRefresh();
      onNotify('Execution plan edits saved.');
    } catch (err: any) {
      setErrorMsg(err?.message || 'Could not save execution plan.');
    } finally {
      setSavingPlan(false);
    }
  };

  const handleApprovePlan = async () => {
    if (!selectedGoal || !canManagePlans) return;
    setApprovingPlan(true);
    setErrorMsg(null);
    try {
      await apiRequest(`/api/bi/goals/${selectedGoal.id}/plan`, {
        method: 'PUT',
        headers: { 'X-Organization-Id': orgId },
        body: JSON.stringify({
          organizationId: orgId,
          defaultDailySuccessThreshold: thresholdDraft,
          objective: editObjective,
          keyResults: editKrs,
          kpis: editKpis,
          deliverables: editDeliverables,
        }),
      });
      await apiRequest(`/api/bi/goals/${selectedGoal.id}/approve-plan`, {
        method: 'POST',
        headers: { 'X-Organization-Id': orgId },
        body: JSON.stringify({ organizationId: orgId }),
      });
      await onRefresh();
      onNotify('Plan approved and daily deliverables pushed to assigned staff portals.');
    } catch (err: any) {
      setErrorMsg(err?.message || 'Could not approve execution plan.');
    } finally {
      setApprovingPlan(false);
    }
  };

  const handleSyncLiveKpis = async () => {
    setSyncingKpis(true);
    setErrorMsg(null);
    try {
      const res = await apiRequest<{ syncedCount: number }>('/api/bi/kpis/sync-live', {
        method: 'POST',
        headers: { 'X-Organization-Id': orgId },
        body: JSON.stringify({ organizationId: orgId }),
      });
      await onRefresh();
      onNotify(`Synced ${res.syncedCount} live system KPIs from CRM, Finance, Ads, and Content.`);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Could not sync live KPIs.');
    } finally {
      setSyncingKpis(false);
    }
  };

  const handleCreateAdditionalDeliverable = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!selectedGoal || !canManagePlans) return;
    if (!additionalDeliverable.title.trim() || !additionalDeliverable.assignedStaffId || !additionalDeliverable.dueDate) {
      setErrorMsg('Enter a title, choose a staff member and select a due date.');
      return;
    }

    setSavingAdditionalDeliverable(true);
    setErrorMsg(null);
    try {
      const result = await apiRequest<{
        deliverable: DailyDeliverable;
        visibleToStaff: boolean;
        releaseCondition: string | null;
      }>('/api/bi/goals/' + selectedGoal.id + '/deliverables', {
        method: 'POST',
        headers: { 'X-Organization-Id': orgId },
        body: JSON.stringify({
          title: additionalDeliverable.title.trim(),
          assignedStaffId: additionalDeliverable.assignedStaffId,
          objectiveId: activeObj?.id || undefined,
          keyResultId: additionalDeliverable.keyResultId || undefined,
          dueDate: additionalDeliverable.dueDate,
          dueTime: additionalDeliverable.dueTime || undefined,
          priority: additionalDeliverable.priority,
          weightPoints: additionalDeliverable.weightPoints,
          instructions: additionalDeliverable.instructions.trim(),
          expectedOutput: additionalDeliverable.expectedOutput.trim(),
          successCriteria: additionalDeliverable.successCriteriaText
            .split('\n')
            .map((criterion) => criterion.trim())
            .filter(Boolean),
          expectedKrContribution: additionalDeliverable.expectedKrContribution.trim(),
          requiresEvidence: additionalDeliverable.requiresEvidence,
        }),
      });

      await onRefresh();
      clearAdditionalDraftRef.current = true;
      if (typeof window !== 'undefined') {
        window.sessionStorage.removeItem(additionalDraftStorageKey);
      }
      setAdditionalDeliverable({
        title: '',
        assignedStaffId: staff.find((member) => member.employmentStatus === 'active')?.id || '',
        dueDate: new Date().toISOString().slice(0, 10),
        dueTime: '17:00',
        priority: 'medium',
        weightPoints: 10,
        keyResultId: '',
        instructions: '',
        expectedOutput: '',
        successCriteriaText: '',
        expectedKrContribution: '',
        requiresEvidence: false,
      });
      setShowAdditionalDeliverableForm(false);
      const assignedName = staff.find((member) => member.id === additionalDeliverable.assignedStaffId)?.fullName || 'staff';
      onNotify(result.visibleToStaff
        ? 'Additional daily deliverable assigned to ' + assignedName + '.'
        : 'Additional deliverable saved as a draft. Approve the goal plan to release it to staff.');
    } catch (err: any) {
      setErrorMsg(err?.message || 'Could not create the additional daily deliverable.');
    } finally {
      setSavingAdditionalDeliverable(false);
    }
  };

  if (goals.length === 0) {
    return (
      <div className="bg-white border border-[#e6ece8] rounded-xl p-8 text-center">
        <h3 className="text-sm font-bold text-[#15221b]">Create a Business Goal first</h3>
        <p className="text-xs text-[#718078] mt-1">
          Switch to Overview & Goals to add a business goal, then generate an AI OKR execution roadmap here.
        </p>
      </div>
    );
  }

  const evidence = activeObj?.evidenceSummary || selectedGoal?.ai_evidence_summary;
  const forecast = activeObj?.forecastAssumptions || selectedGoal?.ai_forecast_data;
  const isForecast = activeObj?.evidenceMode === 'forecast' || selectedGoal?.ai_execution_mode === 'forecast';
  const planApproved = selectedGoal?.plan_status === 'approved';

  return (
    <div className="space-y-4">
      {/* Top Goal Selector & AI Trigger */}
      <section className="bg-white border border-[#e6ece8] rounded-xl p-5">
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
          <div className="flex-1 grid grid-cols-1 md:grid-cols-2 gap-3">
            <label className="text-xs font-semibold text-[#52635a]">
              Selected business goal
              <select
                value={selectedGoal?.id || ''}
                onChange={(e) => setSelectedGoalId(e.target.value)}
                className="block w-full mt-1 border border-[#dfe7e1] rounded-lg p-2.5 text-sm bg-white"
              >
                {goals.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.title} ({g.current_value} / {g.target_value} {g.unit})
                  </option>
                ))}
              </select>
            </label>
            <label className="text-xs font-semibold text-[#52635a]">
              Optional context / forecast assumptions
              <input
                value={assumptionsInput}
                onChange={(e) => setAssumptionsInput(e.target.value)}
                placeholder="e.g. 2 sales reps, N500k monthly ad budget, launch in Lagos"
                className="block w-full mt-1 border border-[#dfe7e1] rounded-lg p-2.5 text-sm bg-white"
              />
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleSyncLiveKpis}
              disabled={syncingKpis}
              className="rounded-lg border border-[#dfe7e1] bg-white hover:bg-[#f7faf8] px-3 py-2 text-xs font-semibold text-[#15221b] cursor-pointer disabled:opacity-50"
            >
              <Database className="inline w-3.5 h-3.5 mr-1.5" />
              {syncingKpis ? 'Syncing…' : 'Sync live KPIs'}
            </button>
            {canManagePlans && (
              <button
                type="button"
                onClick={handleGeneratePlan}
                disabled={generating}
                className="rounded-lg bg-[#16834b] hover:bg-[#116d3e] text-white px-4 py-2 text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                <Sparkles className="inline w-3.5 h-3.5 mr-1.5" />
                {generating ? 'Designing OKR plan…' : activeObj ? 'Regenerate draft plan' : 'Generate AI OKR plan'}
              </button>
            )}
          </div>
        </div>

        {errorMsg && (
          <p role="alert" className="text-xs text-[#b34848] mt-3">
            {errorMsg}
          </p>
        )}

        {selectedGoal && (
          <div className="mt-4 pt-3 border-t border-[#eef2ef] flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <StatusLabel
                label={
                  planApproved
                    ? 'Plan approved & active'
                    : selectedGoal.plan_status === 'draft'
                    ? 'Draft awaiting approval'
                    : 'No AI plan yet'
                }
                tone={planApproved ? 'success' : selectedGoal.plan_status === 'draft' ? 'warning' : 'neutral'}
              />
              {isForecast && (
                <StatusLabel
                  label="AI FORECAST — INSUFFICIENT HISTORICAL DATA"
                  tone="warning"
                />
              )}
              {evidence && !isForecast && (
                <StatusLabel label="Evidence-based analysis" tone="success" />
              )}
            </div>
            {canManagePlans && activeObj && (
              <div className="flex items-center gap-2">
                <span className="text-[10px] text-[#718078]" aria-live="polite">
                  {planSaveState === 'saving'
                    ? 'Auto-saving…'
                    : planSaveState === 'saved'
                      ? 'Auto-saved' + (planSavedAt ? ' · ' + new Date(planSavedAt).toLocaleTimeString() : '')
                      : planSaveState === 'error'
                        ? 'Auto-save failed · use Save edits'
                        : 'Changes auto-save'}
                </span>
                <button
                  type="button"
                  onClick={handleSavePlan}
                  disabled={savingPlan}
                  className="rounded-lg border border-[#dfe7e1] bg-white px-3 py-1.5 text-xs font-semibold text-[#15221b] cursor-pointer disabled:opacity-50"
                >
                  <Save className="inline w-3.5 h-3.5 mr-1" />
                  {savingPlan ? 'Saving…' : 'Save edits'}
                </button>
                <button
                  type="button"
                  onClick={handleApprovePlan}
                  disabled={approvingPlan}
                  className="rounded-lg bg-[#10251a] hover:bg-[#193827] text-white px-3.5 py-1.5 text-xs font-bold cursor-pointer disabled:opacity-50"
                >
                  <ShieldCheck className="inline w-3.5 h-3.5 mr-1" />
                  {approvingPlan ? 'Activating…' : planApproved ? 'Re-approve & notify staff' : 'Approve & assign to staff'}
                </button>
              </div>
            )}
          </div>
        )}
      </section>

      {/* Evidence & Forecast Mode Banner */}
      {(evidence || forecast) && (
        <section
          className={`rounded-xl border p-5 ${
            isForecast ? 'bg-[#fffaf0] border-[#f0d8a8]' : 'bg-[#f5faf6] border-[#dcebe1]'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
            <div className="flex items-center gap-2">
              {isForecast ? (
                <AlertTriangle className="w-4 h-4 text-[#a96a12]" />
              ) : (
                <CheckCircle2 className="w-4 h-4 text-[#16834b]" />
              )}
              <h3 className="text-sm font-bold text-[#15221b]">
                {isForecast
                  ? forecast?.forecastLabel || 'AI FORECAST — INSUFFICIENT HISTORICAL DATA'
                  : 'Verified Multi-Module Evidence Basis'}
              </h3>
            </div>
            {canManagePlans && isForecast && (
              <button
                type="button"
                onClick={() => handleRegenerateSection('forecast_assumptions')}
                disabled={regeneratingSection === 'forecast_assumptions'}
                className="text-xs font-semibold text-[#16834b] hover:underline cursor-pointer"
              >
                <RefreshCw className="inline w-3 h-3 mr-1" />
                Refine forecast assumptions
              </button>
            )}
          </div>

          {evidence?.modeReason && (
            <p className="text-xs text-[#33453a] mb-2">{evidence.modeReason}</p>
          )}

          {evidence?.erroredSources && evidence.erroredSources.length > 0 && (
            <div className="rounded-lg border border-[#f2c9c9] bg-[#fff5f5] p-2.5 text-[11px] text-[#991b1b] mb-2.5">
              <b>Unavailable analytics sources (not treated as zero):</b>{' '}
              {evidence.erroredSources.map((s) => `${s.source} (${s.message})`).join('; ')}. Retry KPI sync or check workspace data access before relying on automated baselines.
            </div>
          )}

          {evidence?.sourceStatus && evidence.sourceStatus.length > 0 && (
            <div className="flex flex-wrap gap-1.5 mb-2.5">
              {evidence.sourceStatus.map((entry) => (
                <StatusLabel
                  key={entry.module}
                  label={`${entry.module}: ${
                    entry.status === 'verified'
                      ? 'Verified data'
                      : entry.status === 'error'
                      ? 'Query failed'
                      : entry.status === 'insufficient'
                      ? 'Insufficient/stale'
                      : 'No records'
                  }`}
                  tone={
                    entry.status === 'verified'
                      ? 'success'
                      : entry.status === 'error'
                      ? 'danger'
                      : entry.status === 'insufficient'
                      ? 'warning'
                      : 'neutral'
                  }
                />
              ))}
            </div>
          )}

          {evidence?.metricsAvailable && evidence.metricsAvailable.length > 0 && (
            <div className="flex flex-wrap gap-2 mb-2">
              {evidence.metricsAvailable.map((m, i) => (
                <span
                  key={i}
                  className="text-[11px] bg-white border border-[#e6ece8] rounded-md px-2.5 py-1 text-[#33453a]"
                >
                  <b>{m.label}:</b> {m.value}
                </span>
              ))}
            </div>
          )}

          {forecast && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mt-3 text-xs text-[#52635a]">
              <div>
                <div className="font-bold text-[#15221b] mb-1">
                  Proposed Assumptions ({forecast.confidenceLevel} confidence)
                </div>
                <ul className="list-disc pl-4 space-y-0.5">
                  {forecast.proposedBaselineAssumptions.map((a, idx) => (
                    <li key={idx}>{a}</li>
                  ))}
                </ul>
                <div className="font-bold text-[#15221b] mt-2 mb-1">
                  Data Required to Improve Accuracy
                </div>
                <ul className="list-disc pl-4 space-y-0.5">
                  {forecast.dataRequiredToImproveAccuracy.map((d, idx) => (
                    <li key={idx}>{d}</li>
                  ))}
                </ul>
              </div>
              <div>
                <div className="font-bold text-[#15221b] mb-1">Estimated Weekly Milestones</div>
                <ul className="space-y-1">
                  {forecast.estimatedWeeklyMilestones.map((m, idx) => (
                    <li key={idx} className="bg-white/80 rounded px-2 py-1 border border-[#eadbbf]">
                      <b>Week {m.week}:</b> {m.milestone} ({m.targetMetric})
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          )}
        </section>
      )}

      {/* Editable Objective */}
      {editObjective && (
        <section className="bg-white border border-[#e6ece8] rounded-xl p-5">
          <div className="flex items-center justify-between gap-2 mb-3">
            <div className="flex items-center gap-2">
              <h3 className="text-sm font-bold text-[#15221b]">Strategic Objective</h3>
              <HelpTip title="Editable Objective">
                Refine the AI-proposed objective statement, timeframe, and default daily success threshold before assigning work to staff.
              </HelpTip>
            </div>
            {canManagePlans && (
              <button
                type="button"
                onClick={() => handleRegenerateSection('objective')}
                disabled={regeneratingSection === 'objective'}
                className="text-xs font-semibold text-[#16834b] hover:underline cursor-pointer"
              >
                <RefreshCw className="inline w-3 h-3 mr-1" />
                {regeneratingSection === 'objective' ? 'Regenerating…' : 'Regenerate objective'}
              </button>
            )}
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <label className="text-xs font-semibold text-[#52635a] md:col-span-2">
              Objective statement
              <input
                disabled={!canManagePlans}
                value={editObjective.title}
                onChange={(e) => setEditObjective({ ...editObjective, title: e.target.value })}
                className="block w-full mt-1 border border-[#dfe7e1] rounded-lg p-2 text-sm"
              />
            </label>
            <label className="text-xs font-semibold text-[#52635a]">
              Default daily threshold (%)
              <input
                disabled={!canManagePlans}
                type="number"
                min={1}
                max={100}
                value={thresholdDraft}
                onChange={(e) => setThresholdDraft(Number(e.target.value))}
                className="block w-full mt-1 border border-[#dfe7e1] rounded-lg p-2 text-sm"
              />
            </label>
            <label className="text-xs font-semibold text-[#52635a] md:col-span-3">
              Strategic rationale
              <textarea
                disabled={!canManagePlans}
                rows={2}
                value={editObjective.description}
                onChange={(e) => setEditObjective({ ...editObjective, description: e.target.value })}
                className="block w-full mt-1 border border-[#dfe7e1] rounded-lg p-2 text-sm"
              />
            </label>
          </div>
        </section>
      )}

      {/* Key Results & KPIs */}
      {editKrs.length > 0 && (
        <section className="bg-white border border-[#e6ece8] rounded-xl p-5">
          <div className="flex items-center justify-between gap-2 mb-3">
            <h3 className="text-sm font-bold text-[#15221b]">
              Key Results ({editKrs.length}) & Linked KPIs ({editKpis.length})
            </h3>
            {canManagePlans && (
              <button
                type="button"
                onClick={() => handleRegenerateSection('key_result')}
                disabled={regeneratingSection === 'key_result'}
                className="text-xs font-semibold text-[#16834b] hover:underline cursor-pointer"
              >
                <RefreshCw className="inline w-3 h-3 mr-1" />
                {regeneratingSection === 'key_result' ? 'Regenerating…' : 'Regenerate KRs & KPIs'}
              </button>
            )}
          </div>
          <div className="space-y-3">
            {editKrs.map((kr, idx) => {
              const linkedKpis = editKpis.filter((k) => k.keyResultId === kr.id);
              return (
                <div key={kr.id} className="rounded-lg border border-[#e6ece8] p-4 bg-[#fafcfb]">
                  <div className="grid grid-cols-1 md:grid-cols-4 gap-2.5 items-end">
                    <label className="text-[11px] font-semibold text-[#52635a] md:col-span-2">
                      KR {idx + 1} title
                      <input
                        disabled={!canManagePlans}
                        value={kr.title}
                        onChange={(e) =>
                          setEditKrs((list) =>
                            list.map((item) => (item.id === kr.id ? { ...item, title: e.target.value } : item))
                          )
                        }
                        className="block w-full mt-1 border border-[#dfe7e1] rounded-md p-2 text-xs bg-white"
                      />
                    </label>
                    <label className="text-[11px] font-semibold text-[#52635a]">
                      Target ({kr.unit})
                      <input
                        disabled={!canManagePlans}
                        type="number"
                        value={kr.targetValue}
                        onChange={(e) =>
                          setEditKrs((list) =>
                            list.map((item) =>
                              item.id === kr.id ? { ...item, targetValue: Number(e.target.value) } : item
                            )
                          )
                        }
                        className="block w-full mt-1 border border-[#dfe7e1] rounded-md p-2 text-xs bg-white"
                      />
                    </label>
                    <label className="text-[11px] font-semibold text-[#52635a]">
                      KR Owner
                      <select
                        disabled={!canManagePlans}
                        value={kr.ownerStaffId || ''}
                        onChange={(e) =>
                          setEditKrs((list) =>
                            list.map((item) =>
                              item.id === kr.id ? { ...item, ownerStaffId: e.target.value || null } : item
                            )
                          )
                        }
                        className="block w-full mt-1 border border-[#dfe7e1] rounded-md p-2 text-xs bg-white"
                      >
                        <option value="">Unassigned</option>
                        {staff.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.fullName} ({s.department})
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 mt-2 text-[11px] text-[#718078]">
                    <StatusLabel
                      label={`Baseline: ${kr.baselineStatus}${kr.baselineValue !== null ? ` (${kr.baselineValue})` : ''}`}
                      tone={kr.baselineStatus === 'measured' ? 'success' : 'warning'}
                    />
                    <span>Current: {kr.currentValue} {kr.unit}</span>
                    <span>•</span>
                    <span>Method: {kr.measurementMethod}</span>
                  </div>

                  {linkedKpis.length > 0 && (
                    <div className="mt-3 pt-2.5 border-t border-[#e6ece8] grid grid-cols-1 md:grid-cols-2 gap-2">
                      {linkedKpis.map((kpi) => (
                        <div key={kpi.id} className="bg-white border border-[#e6ece8] rounded-md p-2.5 text-xs">
                          <div className="flex items-center justify-between gap-2">
                            <strong className="text-[#15221b]">{kpi.name}</strong>
                            <StatusLabel
                              label={kpi.measurementSourceType.replace('system_', 'Live: ')}
                              tone={kpi.measurementSourceType === 'manual_reported' ? 'neutral' : 'success'}
                            />
                          </div>
                          <div className="text-[11px] text-[#647168] mt-1">
                            Current: <b>{kpi.currentValue}</b> / Target: <b>{kpi.targetValue} {kpi.unit}</b>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Daily Weighted Deliverables */}
      <section className="bg-white border border-[#e6ece8] rounded-xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <div>
            <h3 className="text-sm font-bold text-[#15221b]">
              Weighted Daily Deliverables & Success Criteria ({editDeliverables.length})
            </h3>
            <p className="text-[11px] text-[#718078]">
              Staff receive these concrete daily tasks in their Execution Portal once the plan is approved.
            </p>
          </div>
          {canManagePlans && (
            <div className="flex flex-wrap items-center gap-2">
              {activeObj && (
                <button
                  type="button"
                  onClick={() => handleRegenerateSection('deliverables')}
                  disabled={regeneratingSection === 'deliverables'}
                  className="text-xs font-semibold text-[#16834b] hover:underline cursor-pointer"
                >
                  <RefreshCw className="inline w-3 h-3 mr-1" />
                  {regeneratingSection === 'deliverables' ? 'Regenerating…' : 'Regenerate deliverables'}
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowAdditionalDeliverableForm((open) => !open)}
                className="rounded-lg bg-[#16834b] hover:bg-[#116d3e] text-white px-3 py-2 text-xs font-bold cursor-pointer"
              >
                <Plus className="inline w-3.5 h-3.5 mr-1" />
                {showAdditionalDeliverableForm ? 'Close form' : 'Add additional daily deliverable'}
              </button>
            </div>
          )}
        </div>

        {showAdditionalDeliverableForm && canManagePlans && (
          <form
            onSubmit={handleCreateAdditionalDeliverable}
            className="mb-4 rounded-xl border border-[#b9d9c4] bg-[#f5faf6] p-4 space-y-3"
          >
            <div>
              <h4 className="text-sm font-bold text-[#15221b]">Create an additional daily deliverable</h4>
              <p className="text-[11px] text-[#647168] mt-1">
                Your unfinished entries are automatically retained in this browser when you switch tabs. Click Save and assign to create the deliverable in the workspace.
                {planApproved
                  ? ' It will appear in the staff member’s Execution Portal as soon as it is saved.'
                  : ' It will remain a draft until this goal plan is approved.'}
              </p>
              {(additionalDeliverable.title.trim() ||
                additionalDeliverable.instructions.trim() ||
                additionalDeliverable.expectedOutput.trim() ||
                additionalDeliverable.successCriteriaText.trim()) && (
                <p className="mt-1 text-[10px] font-semibold text-[#16834b]" role="status">
                  <span className="inline-flex items-center gap-1"><Save className="w-3 h-3"/> Draft retained on this browser</span>
                </p>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
              <label className="text-[11px] font-semibold text-[#52635a] md:col-span-6">
                Deliverable title *
                <input
                  required
                  minLength={2}
                  maxLength={220}
                  value={additionalDeliverable.title}
                  onChange={(event) => setAdditionalDeliverable((draft) => ({ ...draft, title: event.target.value }))}
                  placeholder="e.g. Prepare and publish the extra campaign report"
                  className="block w-full mt-1 border border-[#dfe7e1] rounded-lg p-2.5 text-xs bg-white"
                />
              </label>
              <label className="text-[11px] font-semibold text-[#52635a] md:col-span-3">
                Assign to staff *
                <select
                  required
                  value={additionalDeliverable.assignedStaffId}
                  onChange={(event) => setAdditionalDeliverable((draft) => ({ ...draft, assignedStaffId: event.target.value }))}
                  className="block w-full mt-1 border border-[#dfe7e1] rounded-lg p-2.5 text-xs bg-white"
                >
                  <option value="">Choose staff member</option>
                  {staff.filter((member) => member.employmentStatus === 'active').map((member) => (
                    <option key={member.id} value={member.id}>{member.fullName} · {member.jobTitle}</option>
                  ))}
                </select>
              </label>
              <label className="text-[11px] font-semibold text-[#52635a] md:col-span-3">
                Due date *
                <input
                  required
                  type="date"
                  value={additionalDeliverable.dueDate}
                  onChange={(event) => setAdditionalDeliverable((draft) => ({ ...draft, dueDate: event.target.value }))}
                  className="block w-full mt-1 border border-[#dfe7e1] rounded-lg p-2.5 text-xs bg-white"
                />
              </label>

              <label className="text-[11px] font-semibold text-[#52635a] md:col-span-3">
                Due time
                <input
                  type="time"
                  value={additionalDeliverable.dueTime}
                  onChange={(event) => setAdditionalDeliverable((draft) => ({ ...draft, dueTime: event.target.value }))}
                  className="block w-full mt-1 border border-[#dfe7e1] rounded-lg p-2.5 text-xs bg-white"
                />
              </label>
              <label className="text-[11px] font-semibold text-[#52635a] md:col-span-3">
                Priority
                <select
                  value={additionalDeliverable.priority}
                  onChange={(event) => setAdditionalDeliverable((draft) => ({ ...draft, priority: event.target.value as DailyDeliverable['priority'] }))}
                  className="block w-full mt-1 border border-[#dfe7e1] rounded-lg p-2.5 text-xs bg-white"
                >
                  <option value="low">Low</option>
                  <option value="medium">Medium</option>
                  <option value="high">High</option>
                  <option value="critical">Critical</option>
                </select>
              </label>
              <label className="text-[11px] font-semibold text-[#52635a] md:col-span-3">
                Weight points (1–100)
                <input
                  required
                  type="number"
                  min={1}
                  max={100}
                  step="0.5"
                  value={additionalDeliverable.weightPoints}
                  onChange={(event) => setAdditionalDeliverable((draft) => ({ ...draft, weightPoints: Number(event.target.value) }))}
                  className="block w-full mt-1 border border-[#dfe7e1] rounded-lg p-2.5 text-xs bg-white"
                />
              </label>
              <label className="text-[11px] font-semibold text-[#52635a] md:col-span-3">
                Related Key Result (optional)
                <select
                  value={additionalDeliverable.keyResultId}
                  onChange={(event) => setAdditionalDeliverable((draft) => ({ ...draft, keyResultId: event.target.value }))}
                  className="block w-full mt-1 border border-[#dfe7e1] rounded-lg p-2.5 text-xs bg-white"
                >
                  <option value="">No linked Key Result</option>
                  {editKrs.map((keyResult) => (
                    <option key={keyResult.id} value={keyResult.id}>{keyResult.title}</option>
                  ))}
                </select>
              </label>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <label className="text-[11px] font-semibold text-[#52635a]">
                Instructions
                <textarea
                  rows={2}
                  maxLength={3000}
                  value={additionalDeliverable.instructions}
                  onChange={(event) => setAdditionalDeliverable((draft) => ({ ...draft, instructions: event.target.value }))}
                  placeholder="Explain exactly what the staff member should do."
                  className="block w-full mt-1 border border-[#dfe7e1] rounded-lg p-2.5 text-xs bg-white"
                />
              </label>
              <label className="text-[11px] font-semibold text-[#52635a]">
                Expected output
                <textarea
                  rows={2}
                  maxLength={1000}
                  value={additionalDeliverable.expectedOutput}
                  onChange={(event) => setAdditionalDeliverable((draft) => ({ ...draft, expectedOutput: event.target.value }))}
                  placeholder="Describe what must be delivered."
                  className="block w-full mt-1 border border-[#dfe7e1] rounded-lg p-2.5 text-xs bg-white"
                />
              </label>
              <label className="text-[11px] font-semibold text-[#52635a]">
                Success criteria (one per line)
                <textarea
                  rows={3}
                  value={additionalDeliverable.successCriteriaText}
                  onChange={(event) => setAdditionalDeliverable((draft) => ({ ...draft, successCriteriaText: event.target.value }))}
                  placeholder="Submitted before the deadline&#10;Includes all required evidence&#10;Meets the agreed quality standard"
                  className="block w-full mt-1 border border-[#dfe7e1] rounded-lg p-2.5 text-xs bg-white"
                />
              </label>
              <div className="space-y-2">
                <label className="text-[11px] font-semibold text-[#52635a] block">
                  Expected contribution to the Key Result
                  <textarea
                    rows={2}
                    maxLength={500}
                    value={additionalDeliverable.expectedKrContribution}
                    onChange={(event) => setAdditionalDeliverable((draft) => ({ ...draft, expectedKrContribution: event.target.value }))}
                    placeholder="Explain how this output contributes to the goal."
                    className="block w-full mt-1 border border-[#dfe7e1] rounded-lg p-2.5 text-xs bg-white"
                  />
                </label>
                <label className="inline-flex items-center gap-2 text-[11px] font-semibold text-[#52635a]">
                  <input
                    type="checkbox"
                    checked={additionalDeliverable.requiresEvidence}
                    onChange={(event) => setAdditionalDeliverable((draft) => ({ ...draft, requiresEvidence: event.target.checked }))}
                    className="h-4 w-4 accent-[#16834b]"
                  />
                  Require evidence before completion
                </label>
              </div>
            </div>

            <div className="flex flex-wrap justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={discardAdditionalDeliverableDraft}
                disabled={savingAdditionalDeliverable}
                className="rounded-lg border border-[#dfe7e1] bg-white px-3.5 py-2 text-xs font-semibold text-[#52635a] cursor-pointer"
              >
                Discard draft
              </button>
              <button
                type="submit"
                disabled={savingAdditionalDeliverable || !additionalDeliverable.title.trim() || !additionalDeliverable.assignedStaffId || !staff.some((member) => member.employmentStatus === 'active')}
                className="rounded-lg bg-[#16834b] hover:bg-[#116d3e] text-white px-4 py-2 text-xs font-bold disabled:opacity-50 cursor-pointer"
              >
                {savingAdditionalDeliverable ? 'Saving deliverable…' : 'Save and assign deliverable'}
              </button>
            </div>
          </form>
        )}

        {editDeliverables.length === 0 ? (
          <p className="text-xs text-[#718078] py-4">
            Generate an AI execution plan or add deliverables manually to assign daily work.
          </p>
        ) : (
          <div className="space-y-2.5">
            {editDeliverables.map((d, idx) => (
              <div key={d.id || `new-${idx}`} className="rounded-lg border border-[#e6ece8] p-3.5">
                <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-end">
                  <label className="text-[11px] font-semibold text-[#52635a] md:col-span-5">
                    Deliverable title
                    <input
                      disabled={!canManagePlans}
                      value={d.title}
                      onChange={(e) =>
                        setEditDeliverables((items) =>
                          items.map((x, i) => (i === idx ? { ...x, title: e.target.value } : x))
                        )
                      }
                      className="block w-full mt-1 border border-[#dfe7e1] rounded-md p-2 text-xs"
                    />
                  </label>
                  <label className="text-[11px] font-semibold text-[#52635a] md:col-span-3">
                    Assigned staff
                    <select
                      disabled={!canManagePlans}
                      value={d.assignedStaffId || ''}
                      onChange={(e) =>
                        setEditDeliverables((items) =>
                          items.map((x, i) =>
                            i === idx ? { ...x, assignedStaffId: e.target.value || null } : x
                          )
                        )
                      }
                      className="block w-full mt-1 border border-[#dfe7e1] rounded-md p-2 text-xs bg-white"
                    >
                      <option value="">Unassigned</option>
                      {staff.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.fullName}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="text-[11px] font-semibold text-[#52635a] md:col-span-2">
                    Due date
                    <input
                      disabled={!canManagePlans}
                      type="date"
                      value={d.dueDate}
                      onChange={(e) =>
                        setEditDeliverables((items) =>
                          items.map((x, i) => (i === idx ? { ...x, dueDate: e.target.value } : x))
                        )
                      }
                      className="block w-full mt-1 border border-[#dfe7e1] rounded-md p-2 text-xs"
                    />
                  </label>
                  <label className="text-[11px] font-semibold text-[#52635a] md:col-span-2">
                    Weight pts
                    <input
                      disabled={!canManagePlans}
                      type="number"
                      min={1}
                      max={100}
                      value={d.weightPoints}
                      onChange={(e) =>
                        setEditDeliverables((items) =>
                          items.map((x, i) =>
                            i === idx ? { ...x, weightPoints: Number(e.target.value) } : x
                          )
                        )
                      }
                      className="block w-full mt-1 border border-[#dfe7e1] rounded-md p-2 text-xs"
                    />
                  </label>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 mt-2">
                  <label className="text-[11px] font-semibold text-[#52635a]">
                    Expected output
                    <input
                      disabled={!canManagePlans}
                      value={d.expectedOutput}
                      onChange={(e) =>
                        setEditDeliverables((items) =>
                          items.map((x, i) => (i === idx ? { ...x, expectedOutput: e.target.value } : x))
                        )
                      }
                      className="block w-full mt-1 border border-[#dfe7e1] rounded-md p-2 text-xs"
                    />
                  </label>
                  <label className="text-[11px] font-semibold text-[#52635a]">
                    Success criteria (comma-separated)
                    <input
                      disabled={!canManagePlans}
                      value={d.successCriteria.join('; ')}
                      onChange={(e) =>
                        setEditDeliverables((items) =>
                          items.map((x, i) =>
                            i === idx
                              ? {
                                  ...x,
                                  successCriteria: e.target.value
                                    .split(';')
                                    .map((s) => s.trim())
                                    .filter(Boolean),
                                }
                              : x
                          )
                        )
                      }
                      className="block w-full mt-1 border border-[#dfe7e1] rounded-md p-2 text-xs"
                    />
                  </label>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 mt-2 text-[11px] text-[#647168]">
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      disabled={!canManagePlans}
                      checked={d.requiresEvidence}
                      onChange={(e) =>
                        setEditDeliverables((items) =>
                          items.map((x, i) =>
                            i === idx ? { ...x, requiresEvidence: e.target.checked } : x
                          )
                        )
                      }
                    />
                    Require evidence attachment before completion
                  </label>
                  <StatusLabel
                    label={`${d.planStatus} · ${d.executionStatus.replace('_', ' ')}`}
                    tone={d.planStatus === 'approved' ? 'success' : 'neutral'}
                  />
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
