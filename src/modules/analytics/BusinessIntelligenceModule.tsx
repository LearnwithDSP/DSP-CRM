import React, { useCallback, useEffect, useState } from 'react';
import {
  Target,
  Users,
  TrendingUp,
  Wallet,
  CheckCircle2,
  Clock3,
  Sparkles,
  ArrowUpRight,
  CircleAlert,
  ClipboardCheck,
  Award,
  Layers,
} from 'lucide-react';
import { useApp } from '../../contexts/AppContext';
import { apiRequest, formatMoneyMinor } from '../../services/apiClient';
import type {
  AiExecutionLog,
  BiEvidenceSummary,
  BiForecastData,
  DailyDeliverable,
  OkrKeyResult,
  OkrKpi,
  OkrObjective,
  StaffProfileRecord,
} from '../../types/dspSmart';
import { PageHeader, StatCard, StatusLabel } from '../../components/ui/DataPrimitives';
import { HelpTip } from '../../components/ui/HelpTip';
import { AiOptionalUsageNotice } from '../../components/ai/AiOptionalUsageNotice';
import { OkrPlannerTab } from './OkrPlannerTab';
import { StaffManagementTab } from './StaffManagementTab';
import { ManagementPerformanceTab } from './ManagementPerformanceTab';
import { AppraisalsTab } from './AppraisalsTab';

type BusinessGoalAction = {
  id: string;
  title: string;
  description: string;
  expected_outcome: string;
  actual_result: string;
  status: 'planned' | 'in_progress' | 'blocked' | 'completed' | 'cancelled';
  due_on: string | null;
};
type BusinessGoal = {
  id: string;
  title: string;
  description: string;
  metric_key: string;
  baseline_value: number;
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
  business_goal_actions: BusinessGoalAction[];
};

type BiTab = 'overview' | 'okr_planner' | 'staff' | 'monitor' | 'appraisals';

interface WorkspaceOkrSummary {
  canManagePlans: boolean;
  canReviewPerformance: boolean;
  canManageStaff: boolean;
  canApproveSalary?: boolean;
  myStaffProfile: StaffProfileRecord | null;
  objectives: OkrObjective[];
  keyResults: OkrKeyResult[];
  kpis: OkrKpi[];
  deliverables: DailyDeliverable[];
  staff: StaffProfileRecord[];
}

export const BusinessIntelligenceModule: React.FC = () => {
  const { workspace, activeOrganization, activeOrgId, setCurrentSection, hasPermission, showToast } =
    useApp();
  const [activeTab, setActiveTab] = useState<BiTab>('overview');
  const [plannerGoalId, setPlannerGoalId] = useState<string | null>(null);
  const [okrSummary, setOkrSummary] = useState<WorkspaceOkrSummary | null>(null);
  const [okrLoading, setOkrLoading] = useState(false);
  const [okrError, setOkrError] = useState<string | null>(null);

  const [goals, setGoals] = useState<BusinessGoal[]>([]);
  const [goalsLoading, setGoalsLoading] = useState(false);
  const [goalsError, setGoalsError] = useState<string | null>(null);
  const [showGoalForm, setShowGoalForm] = useState(false);
  const [goalTitle, setGoalTitle] = useState('');
  const [goalDescription, setGoalDescription] = useState('');
  const [goalTarget, setGoalTarget] = useState('');
  const [goalUnit, setGoalUnit] = useState('count');
  const [goalDue, setGoalDue] = useState('');
  const [savingGoal, setSavingGoal] = useState(false);
  const [actionDrafts, setActionDrafts] = useState<Record<string, string>>({});
  const [progressDrafts, setProgressDrafts] = useState<Record<string, string>>({});
  const [aiAnalysis, setAiAnalysis] = useState('');
  const [aiModelUsed, setAiModelUsed] = useState<string | null>(null);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const canManageGoals = hasPermission('org.manage');

  useEffect(() => {
    setAiAnalysis('');
    setAiModelUsed(null);
    setAiError(null);
  }, [activeOrgId]);

  const loadBiData = useCallback(async () => {
    if (!activeOrgId || activeOrgId === 'all') {
      setGoals([]);
      setOkrSummary(null);
      setOkrError(null);
      return;
    }
    setGoalsLoading(true);
    setGoalsError(null);
    setOkrLoading(true);
    setOkrError(null);
    try {
      const [goalsRes, summaryRes] = await Promise.allSettled([
        hasPermission('reports.read')
          ? apiRequest<BusinessGoal[]>('/api/business-intelligence/goals', {
              headers: { 'X-Organization-Id': activeOrgId },
            })
          : Promise.resolve([]),
        apiRequest<WorkspaceOkrSummary>('/api/bi/okr/workspace-summary', {
          headers: { 'X-Organization-Id': activeOrgId },
        }),
      ]);

      if (goalsRes.status === 'fulfilled') {
        setGoals(goalsRes.value || []);
      } else {
        setGoalsError(goalsRes.reason?.message || 'Could not load business goals.');
      }

      if (summaryRes.status === 'fulfilled') {
        setOkrSummary(summaryRes.value);
      } else {
        setOkrSummary(null);
        setOkrError(
          summaryRes.reason?.message || 'Could not load workspace execution summary and staff directory.'
        );
      }
    } catch (error: any) {
      setGoalsError(error?.message || 'Could not load business goals.');
    } finally {
      setGoalsLoading(false);
      setOkrLoading(false);
    }
  }, [activeOrgId, hasPermission]);

  useEffect(() => {
    loadBiData();
  }, [loadBiData]);

  const createGoal = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!activeOrgId || activeOrgId === 'all') return;
    setSavingGoal(true);
    setGoalsError(null);
    try {
      const created = await apiRequest<BusinessGoal>('/api/business-intelligence/goals', {
        method: 'POST',
        headers: { 'X-Organization-Id': activeOrgId },
        body: JSON.stringify({
          organizationId: activeOrgId,
          title: goalTitle,
          description: goalDescription,
          targetValue: Number(goalTarget),
          unit: goalUnit,
          dueOn: goalDue || null,
        }),
      });
      setGoals((current) => [...current, created]);
      setGoalTitle('');
      setGoalDescription('');
      setGoalTarget('');
      setGoalDue('');
      setGoalUnit('count');
      setShowGoalForm(false);
      showToast('Business goal created.');
    } catch (error: any) {
      setGoalsError(error?.message || 'Could not create the goal.');
    } finally {
      setSavingGoal(false);
    }
  };

  const updateGoalProgress = async (goal: BusinessGoal) => {
    if (!activeOrgId || activeOrgId === 'all') return;
    const raw = progressDrafts[goal.id] ?? String(goal.current_value);
    const currentValue = Number(raw);
    if (!Number.isFinite(currentValue)) {
      setGoalsError('Enter a valid progress value.');
      return;
    }
    try {
      const updated = await apiRequest<BusinessGoal>('/api/business-intelligence/goals/' + goal.id, {
        method: 'PATCH',
        headers: { 'X-Organization-Id': activeOrgId },
        body: JSON.stringify({ organizationId: activeOrgId, currentValue }),
      });
      setGoals((items) => items.map((item) => (item.id === goal.id ? updated : item)));
      setProgressDrafts((items) => ({ ...items, [goal.id]: String(updated.current_value) }));
      showToast('Goal progress updated.');
    } catch (error: any) {
      setGoalsError(error?.message || 'Could not update goal progress.');
    }
  };

  const addGoalAction = async (goalId: string) => {
    const title = (actionDrafts[goalId] || '').trim();
    if (!title || !activeOrgId || activeOrgId === 'all') return;
    try {
      const action = await apiRequest<BusinessGoalAction>(
        `/api/business-intelligence/goals/${goalId}/actions`,
        {
          method: 'POST',
          headers: { 'X-Organization-Id': activeOrgId },
          body: JSON.stringify({ organizationId: activeOrgId, title }),
        }
      );
      setGoals((current) =>
        current.map((goal) =>
          goal.id === goalId
            ? { ...goal, business_goal_actions: [...(goal.business_goal_actions || []), action] }
            : goal
        )
      );
      setActionDrafts((current) => ({ ...current, [goalId]: '' }));
    } catch (error: any) {
      setGoalsError(error?.message || 'Could not add this action.');
    }
  };

  const updateGoalAction = async (
    goalId: string,
    actionId: string,
    status: BusinessGoalAction['status']
  ) => {
    if (!activeOrgId || activeOrgId === 'all') return;
    try {
      const updated = await apiRequest<BusinessGoalAction>(
        `/api/business-intelligence/goals/${goalId}/actions/${actionId}`,
        {
          method: 'PATCH',
          headers: { 'X-Organization-Id': activeOrgId },
          body: JSON.stringify({ organizationId: activeOrgId, status }),
        }
      );
      setGoals((current) =>
        current.map((goal) =>
          goal.id === goalId
            ? {
                ...goal,
                business_goal_actions: goal.business_goal_actions.map((item) =>
                  item.id === actionId ? updated : item
                ),
              }
            : goal
        )
      );
    } catch (error: any) {
      setGoalsError(error?.message || 'Could not update this action.');
    }
  };

  const opportunities = workspace?.opportunities || [];
  const tasks = workspace?.tasksAndApprovals || [];
  const campaigns = workspace?.campaigns || [];
  const ads = workspace?.adCampaigns || [];
  const won = opportunities.filter((item) => item.stageName === 'Won');
  const open = opportunities.filter((item) => !['Won', 'Lost'].includes(item.stageName));
  const revenue = (workspace?.financeTransactions || [])
    .filter((item) => item.status === 'verified' && item.transactionType !== 'refund')
    .reduce((sum, item) => sum + item.amountMinor, 0);
  const spend = ads.reduce((sum, item) => sum + item.reportedSpendMinor, 0);
  const conversion = opportunities.length ? ((won.length / opportunities.length) * 100).toFixed(1) : '0.0';
  const completedTasks = tasks.filter((item) => item.status === 'completed' || item.status === 'approved').length;
  const pendingTasks = tasks.filter((item) => item.status === 'pending' || item.status === 'in_progress').length;
  const sourceStats = opportunities.reduce<Record<string, number>>((acc, item) => {
    acc[item.leadSource] = (acc[item.leadSource] || 0) + 1;
    return acc;
  }, {});
  const bestSource = Object.entries(sourceStats).sort((a, b) => b[1] - a[1])[0];
  const moneyAvailable = Boolean(activeOrganization && activeOrgId !== 'all');
  const projectCurrency = activeOrganization?.currency || 'NGN';

  const runPaddyAnalysis = async () => {
    if (!activeOrgId || activeOrgId === 'all') {
      setAiError('Select one project to analyze its performance.');
      return;
    }
    if (!hasPermission('ai.use')) {
      setAiError('You do not have permission to use Paddy AI in this project.');
      return;
    }
    setAiLoading(true);
    setAiError(null);
    try {
      const evidence = {
        opportunities: opportunities.length,
        openOpportunities: open.length,
        wonOpportunities: won.length,
        leadToWonRatePercent: Number(conversion),
        openPipelineValueMinor: moneyAvailable
          ? open.reduce((sum, item) => sum + item.estimatedValueMinor, 0)
          : null,
        verifiedRevenueMinor: moneyAvailable ? revenue : null,
        currency: moneyAvailable ? projectCurrency : null,
        trackedAdSpendMinor: moneyAvailable ? spend : null,
        campaignCount: campaigns.length,
        completedDeliverables: completedTasks,
        pendingOrInProgressItems: pendingTasks,
        opportunityCountsByLeadSource: sourceStats,
        goalCount: goals.length,
        goals: goals.map((goal) => ({
          title: goal.title,
          current: goal.current_value,
          target: goal.target_value,
          unit: goal.unit,
          dueOn: goal.due_on,
          status: goal.status,
        })),
      };
      const result = await apiRequest<AiExecutionLog>('/api/ai/orchestrate', {
        method: 'POST',
        headers: { 'X-Organization-Id': activeOrgId },
        body: JSON.stringify({
          organizationId: activeOrgId,
          agentKey: 'analytics_ops',
          prompt:
            'Analyze this project using only the evidence supplied below and the verified project context available to you. Separate observed facts from hypotheses. Identify what is working, what needs attention, likely bottlenecks, and up to five prioritized next actions. Cite the exact supplied metric behind each observation. Do not invent targets, attribution, revenue, or missing integration data. If evidence is insufficient, say so. Return concise Markdown with headings. Evidence: ' +
            JSON.stringify(evidence),
        }),
      });
      if (!result.responseText?.trim()) throw new Error('Paddy AI returned no analysis.');
      setAiAnalysis(result.responseText.trim());
      setAiModelUsed(result.modelUsed || null);
      showToast('Paddy AI completed the project analysis.');
    } catch (error: any) {
      setAiError(error?.message || 'Paddy AI could not analyze this project.');
    } finally {
      setAiLoading(false);
    }
  };

  const singleOrgSelected = Boolean(activeOrgId && activeOrgId !== 'all');
  const canReview = Boolean(
    okrSummary?.canReviewPerformance || hasPermission('okr.review') || hasPermission('org.manage')
  );
  const canManageStaff = Boolean(
    okrSummary?.canManageStaff || hasPermission('staff.manage') || hasPermission('org.manage')
  );

  return (
    <div>
      <PageHeader
        eyebrow={`Business performance · ${
          activeOrgId === 'all' ? 'Agency overview' : activeOrganization?.name || 'Project'
        }`}
        title="Business intelligence"
        subtitle="Record business goals, OKRs, staff deliverables and performance manually. Paddy AI is optional for deeper analysis and recommendations."
        actions={
          <>
            <button
              onClick={() => setCurrentSection('staff_portal')}
              className="rounded-lg border border-[#dcebe1] bg-[#f5faf6] px-3 py-2 text-xs font-bold text-[#16834b] cursor-pointer"
            >
              <ClipboardCheck className="inline w-3.5 h-3.5 mr-1" />
              My execution portal
            </button>
            <button
              onClick={runPaddyAnalysis}
              disabled={aiLoading}
              className="rounded-lg bg-[#16834b] disabled:opacity-50 px-3 py-2 text-xs font-bold text-white cursor-pointer"
            >
              <Sparkles className="inline w-3.5 h-3.5 mr-1" />
              {aiLoading ? 'Analyzing…' : 'Analyze with Paddy AI'}
            </button>
            <button
              onClick={() => setCurrentSection('reports')}
              className="rounded-lg border border-[#e2e9e4] bg-white px-3 py-2 text-xs font-semibold text-[#33453a] cursor-pointer"
            >
              Detailed reports <ArrowUpRight className="inline w-3.5 h-3.5 ml-1" />
            </button>
          </>
        }
      />

      <AiOptionalUsageNotice compact className="mb-4" />

      {/* Unified BI Execution Tabs */}
      {singleOrgSelected && (
        <div className="flex flex-wrap gap-1.5 mb-5 border-b border-[#e6ece8] pb-3">
          {(
            [
              { id: 'overview', label: 'Overview & Goals', icon: <Target className="w-3.5 h-3.5" /> },
              { id: 'okr_planner', label: 'OKR & Execution Planner', icon: <Layers className="w-3.5 h-3.5" /> },
              { id: 'staff', label: 'Staff & Teams', icon: <Users className="w-3.5 h-3.5" /> },
              { id: 'monitor', label: 'Management Monitor', icon: <ClipboardCheck className="w-3.5 h-3.5" /> },
              { id: 'appraisals', label: 'Appraisals & Compensation', icon: <Award className="w-3.5 h-3.5" /> },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-bold transition-colors cursor-pointer ${
                activeTab === tab.id
                  ? 'bg-[#10251a] text-white'
                  : 'bg-white border border-[#e6ece8] text-[#52635a] hover:bg-[#f7faf8]'
              }`}
            >
              {tab.icon}
              {tab.label}
            </button>
          ))}
        </div>
      )}

      {singleOrgSelected && okrError && activeTab !== 'staff' && (
        <div
          role="alert"
          className="mb-4 rounded-xl border border-[#f2c9c9] bg-[#fff5f5] px-4 py-3 flex flex-wrap items-center justify-between gap-2"
        >
          <p className="text-xs text-[#a13636]">{okrError}</p>
          <button
            type="button"
            onClick={() => void loadBiData()}
            className="text-xs font-bold text-[#16834b] hover:underline cursor-pointer"
          >
            Retry
          </button>
        </div>
      )}

      {singleOrgSelected && (
        <div
          className={activeTab === 'okr_planner' ? 'block' : 'hidden'}
          aria-hidden={activeTab !== 'okr_planner'}
        >
          <OkrPlannerTab
            orgId={activeOrgId}
            goals={goals}
            objectives={okrSummary?.objectives || []}
            keyResults={okrSummary?.keyResults || []}
            kpis={okrSummary?.kpis || []}
            deliverables={okrSummary?.deliverables || []}
            staff={okrSummary?.staff || []}
            canManagePlans={Boolean(okrSummary?.canManagePlans || canManageGoals)}
            initialGoalId={plannerGoalId}
            onRefresh={loadBiData}
            onNotify={showToast}
          />
        </div>
      )}

      {singleOrgSelected && activeTab === 'staff' && (
        <StaffManagementTab
          orgId={activeOrgId}
          staff={okrSummary?.staff || []}
          goals={goals}
          canManageStaff={canManageStaff}
          summaryLoading={okrLoading}
          summaryError={okrError}
          onRefresh={loadBiData}
          onNotify={showToast}
        />
      )}

      {singleOrgSelected && activeTab === 'monitor' && (
        <ManagementPerformanceTab
          orgId={activeOrgId}
          canReview={canReview}
          onNotify={showToast}
        />
      )}

      {singleOrgSelected && activeTab === 'appraisals' && (
        <AppraisalsTab
          orgId={activeOrgId}
          staff={okrSummary?.staff || []}
          canManageAppraisals={Boolean(
            hasPermission('appraisal.manage') || hasPermission('org.manage') || canReview
          )}
          canApproveSalary={Boolean(okrSummary?.canApproveSalary || hasPermission('salary.approve'))}
          onNotify={showToast}
        />
      )}

      {(!singleOrgSelected || activeTab === 'overview') && (
        <>
          <section className="bg-white border border-[#e6ece8] rounded-xl p-5 mb-4">
            <div className="flex items-start justify-between gap-3 mb-4">
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-sm font-bold text-[#15221b]">Business goals & execution</h2>
                  <HelpTip title="Goals and execution">
                    Set measurable targets for this project, break them into AI-structured OKRs and weighted daily deliverables, and track progress against actual results.
                  </HelpTip>
                </div>
                <p className="text-[11px] text-[#718078] mt-1">
                  Track the outcomes that matter, then turn strategy into assigned work.
                </p>
              </div>
              {canManageGoals && (
                <button
                  onClick={() => setShowGoalForm((value) => !value)}
                  className="shrink-0 rounded-lg bg-[#16834b] px-3 py-2 text-xs font-bold text-white cursor-pointer"
                >
                  {showGoalForm ? 'Close' : 'New goal'}
                </button>
              )}
            </div>

            {showGoalForm && (
              <form
                onSubmit={createGoal}
                className="grid grid-cols-1 md:grid-cols-2 gap-3 rounded-lg bg-[#f7faf8] border border-[#e6ece8] p-4 mb-4"
              >
                <label className="text-xs font-semibold text-[#52635a] md:col-span-2">
                  Goal title
                  <input
                    required
                    minLength={2}
                    maxLength={180}
                    value={goalTitle}
                    onChange={(e) => setGoalTitle(e.target.value)}
                    placeholder="e.g. Generate 150 qualified leads"
                    className="block w-full mt-1 border border-[#dfe7e1] rounded-lg p-2.5 bg-white text-sm font-normal"
                  />
                </label>
                <label className="text-xs font-semibold text-[#52635a]">
                  Target value
                  <input
                    required
                    type="number"
                    step="any"
                    value={goalTarget}
                    onChange={(e) => setGoalTarget(e.target.value)}
                    placeholder="150"
                    className="block w-full mt-1 border border-[#dfe7e1] rounded-lg p-2.5 bg-white text-sm font-normal"
                  />
                </label>
                <label className="text-xs font-semibold text-[#52635a]">
                  Unit
                  <select
                    value={goalUnit}
                    onChange={(e) => setGoalUnit(e.target.value)}
                    className="block w-full mt-1 border border-[#dfe7e1] rounded-lg p-2.5 bg-white text-sm font-normal"
                  >
                    <option value="count">Count</option>
                    <option value="NGN">NGN</option>
                    <option value="USD">USD</option>
                    <option value="percent">Percent</option>
                    <option value="customers">Customers</option>
                    <option value="leads">Leads</option>
                  </select>
                </label>
                <label className="text-xs font-semibold text-[#52635a]">
                  Target date
                  <input
                    type="date"
                    value={goalDue}
                    onChange={(e) => setGoalDue(e.target.value)}
                    className="block w-full mt-1 border border-[#dfe7e1] rounded-lg p-2.5 bg-white text-sm font-normal"
                  />
                </label>
                <label className="text-xs font-semibold text-[#52635a] md:col-span-2">
                  Description
                  <textarea
                    rows={2}
                    value={goalDescription}
                    onChange={(e) => setGoalDescription(e.target.value)}
                    placeholder="Why this goal matters and what success means."
                    className="block w-full mt-1 border border-[#dfe7e1] rounded-lg p-2.5 bg-white text-sm font-normal"
                  />
                </label>
                <div className="md:col-span-2 flex justify-end">
                  <button
                    disabled={savingGoal}
                    className="rounded-lg bg-[#16834b] disabled:opacity-50 px-4 py-2.5 text-xs font-bold text-white cursor-pointer"
                  >
                    {savingGoal ? 'Saving…' : 'Create goal'}
                  </button>
                </div>
              </form>
            )}

            {goalsError && (
              <p role="alert" className="text-xs text-[#b34848] mb-3">
                {goalsError}
              </p>
            )}
            {goalsLoading ? (
              <p className="text-xs text-[#718078] py-4">Loading project goals…</p>
            ) : goals.length === 0 ? (
              <div className="rounded-lg border border-dashed border-[#dfe7e1] p-5 text-center">
                <p className="text-xs font-semibold text-[#52635a]">
                  No business goals have been set for this project.
                </p>
                <p className="text-[11px] text-[#829087] mt-1">
                  {canManageGoals
                    ? 'Create the first measurable goal to start tracking execution.'
                    : 'A workspace administrator can create and assign goals here.'}
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {goals.map((goal) => {
                  const progress =
                    goal.target_value !== 0
                      ? Math.max(0, Math.min(100, (goal.current_value / goal.target_value) * 100))
                      : 0;
                  return (
                    <div key={goal.id} className="rounded-lg border border-[#e6ece8] p-4">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <h3 className="text-sm font-bold text-[#15221b]">{goal.title}</h3>
                          {goal.description && (
                            <p className="text-[11px] text-[#718078] mt-1">{goal.description}</p>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          {singleOrgSelected && (
                            <button
                              type="button"
                              onClick={() => {
                                setPlannerGoalId(goal.id);
                                setActiveTab('okr_planner');
                              }}
                              className="rounded-lg border border-[#dcebe1] bg-[#f5faf6] hover:bg-[#eaf5ee] px-2.5 py-1 text-[11px] font-bold text-[#16834b] cursor-pointer"
                            >
                              <Sparkles className="inline w-3 h-3 mr-1" />
                              {goal.plan_status === 'approved'
                                ? 'View OKR Execution Plan'
                                : goal.plan_status === 'draft'
                                ? 'Review Draft OKR Plan'
                                : 'Generate AI Execution Plan'}
                            </button>
                          )}
                          <StatusLabel
                            label={goal.status.replace('_', ' ')}
                            tone={
                              goal.status === 'completed'
                                ? 'success'
                                : goal.status === 'at_risk'
                                ? 'warning'
                                : 'neutral'
                            }
                          />
                        </div>
                      </div>
                      <div className="flex justify-between text-[11px] text-[#647168] mt-4 mb-1">
                        <span>Progress</span>
                        <strong className="tabular-nums">
                          {goal.current_value} / {goal.target_value} {goal.unit}
                        </strong>
                      </div>
                      <div className="h-2 rounded-full bg-[#edf2ee] overflow-hidden">
                        <div
                          className="h-full rounded-full bg-[#16834b]"
                          style={{ width: progress + '%' }}
                        />
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-[#829087] mt-1">
                        <span>{progress.toFixed(0)}% complete</span>
                        <span>
                          {goal.due_on
                            ? 'Due ' + new Date(goal.due_on + 'T00:00:00').toLocaleDateString()
                            : 'No due date'}
                        </span>
                      </div>
                      {canManageGoals && (
                        <div className="flex items-center gap-2 mt-3">
                          <label className="text-[10px] text-[#718078]">Update actual</label>
                          <input
                            type="number"
                            step="any"
                            aria-label={'Current progress for ' + goal.title}
                            value={progressDrafts[goal.id] ?? String(goal.current_value)}
                            onChange={(e) =>
                              setProgressDrafts((items) => ({
                                ...items,
                                [goal.id]: e.target.value,
                              }))
                            }
                            className="w-28 border border-[#dfe7e1] rounded-md px-2 py-1.5 text-xs"
                          />
                          <button
                            onClick={() => updateGoalProgress(goal)}
                            className="rounded-md border border-[#dfe7e1] px-2.5 py-1.5 text-[10px] font-semibold cursor-pointer"
                          >
                            Save progress
                          </button>
                        </div>
                      )}
                      <div className="mt-4 pt-3 border-t border-[#eef2ef]">
                        <div className="text-[11px] font-bold text-[#52635a] mb-2">
                          Execution actions ({(goal.business_goal_actions || []).length})
                        </div>
                        {(goal.business_goal_actions || []).map((action) => (
                          <div key={action.id} className="flex items-center justify-between gap-2 py-1.5">
                            <span className="text-xs text-[#52635a]">{action.title}</span>
                            {canManageGoals ? (
                              <select
                                aria-label={'Update ' + action.title}
                                value={action.status}
                                onChange={(e) =>
                                  updateGoalAction(
                                    goal.id,
                                    action.id,
                                    e.target.value as BusinessGoalAction['status']
                                  )
                                }
                                className="text-[10px] border border-[#e6ece8] rounded-md p-1.5 bg-white"
                              >
                                <option value="planned">Planned</option>
                                <option value="in_progress">In progress</option>
                                <option value="blocked">Blocked</option>
                                <option value="completed">Completed</option>
                                <option value="cancelled">Cancelled</option>
                              </select>
                            ) : (
                              <StatusLabel label={action.status.replace('_', ' ')} />
                            )}
                          </div>
                        ))}
                        {canManageGoals && (
                          <div className="flex gap-2 mt-2">
                            <input
                              value={actionDrafts[goal.id] || ''}
                              onChange={(e) =>
                                setActionDrafts((current) => ({
                                  ...current,
                                  [goal.id]: e.target.value,
                                }))
                              }
                              placeholder="Add an execution action…"
                              className="min-w-0 flex-1 border border-[#dfe7e1] rounded-lg p-2 text-xs"
                            />
                            <button
                              onClick={() => addGoalAction(goal.id)}
                              disabled={!(actionDrafts[goal.id] || '').trim()}
                              className="rounded-lg border border-[#dfe7e1] px-3 text-xs font-semibold disabled:opacity-40 cursor-pointer"
                            >
                              Add
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          <div className="flex items-center gap-2 text-xs text-[#718078] mb-4">
            Live workspace snapshot{' '}
            <HelpTip title="Live workspace snapshot">
              These measures are calculated from data currently loaded for the selected workspace. Missing integrations are not treated as zero-performance evidence.
            </HelpTip>
            <StatusLabel label="Connected data" tone="success" />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3 mb-5">
            <StatCard
              label="Opportunities"
              value={opportunities.length}
              detail={`${open.length} currently open`}
              icon={<Users className="w-4 h-4" />}
            />
            <StatCard
              label="Won opportunities"
              value={won.length}
              detail={`${conversion}% lead-to-won rate`}
              icon={<Target className="w-4 h-4" />}
            />
            <StatCard
              label="Verified revenue"
              value={moneyAvailable ? formatMoneyMinor(revenue, projectCurrency) : 'Multiple currencies'}
              detail="Verified finance transactions only"
              icon={<Wallet className="w-4 h-4" />}
            />
            <StatCard
              label="Completed deliverables"
              value={completedTasks}
              detail={`${pendingTasks} pending or in progress`}
              icon={<CheckCircle2 className="w-4 h-4" />}
            />
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            <section className="bg-white border border-[#e6ece8] rounded-xl p-5">
              <div className="flex items-center gap-2 mb-4">
                <h2 className="text-sm font-bold text-[#15221b]">Business performance</h2>
                <HelpTip title="Performance overview">
                  A concise view of sales pipeline, acquisition spending and campaign activity recorded in this workspace.
                </HelpTip>
              </div>
              <div className="divide-y divide-[#eef2ef]">
                <div className="py-3 flex items-center justify-between">
                  <span className="text-xs text-[#647168]">Open pipeline value</span>
                  <strong className="text-sm">
                    {moneyAvailable
                      ? formatMoneyMinor(
                          open.reduce((sum, item) => sum + item.estimatedValueMinor, 0),
                          projectCurrency
                        )
                      : 'Multiple currencies'}
                  </strong>
                </div>
                <div className="py-3 flex items-center justify-between">
                  <span className="text-xs text-[#647168]">Tracked advertising spend</span>
                  <strong className="text-sm">
                    {moneyAvailable ? formatMoneyMinor(spend, projectCurrency) : 'Multiple currencies'}
                  </strong>
                </div>
                <div className="py-3 flex items-center justify-between">
                  <span className="text-xs text-[#647168]">Marketing campaigns</span>
                  <strong className="text-sm">{campaigns.length}</strong>
                </div>
                <div className="py-3 flex items-center justify-between">
                  <span className="text-xs text-[#647168]">Lead-to-won conversion</span>
                  <strong className="text-sm">{conversion}%</strong>
                </div>
              </div>
            </section>

            <section className="bg-white border border-[#e6ece8] rounded-xl p-5">
              <div className="flex items-center gap-2 mb-4">
                <h2 className="text-sm font-bold text-[#15221b]">Execution & priorities</h2>
                <HelpTip title="Execution health">
                  Task counts show the operational work currently recorded. Use this to identify pending work and delivery bottlenecks.
                </HelpTip>
              </div>
              <div className="flex gap-3 items-start py-2">
                <CheckCircle2 className="w-4 h-4 text-[#16834b] mt-0.5" />
                <div>
                  <strong className="text-xs text-[#15221b]">
                    {completedTasks} completed deliverables
                  </strong>
                  <p className="text-[11px] text-[#718078] mt-0.5">
                    Tasks marked completed or approvals marked approved.
                  </p>
                </div>
              </div>
              <div className="flex gap-3 items-start py-2">
                <Clock3 className="w-4 h-4 text-[#b7791f] mt-0.5" />
                <div>
                  <strong className="text-xs text-[#15221b]">
                    {pendingTasks} items need attention
                  </strong>
                  <p className="text-[11px] text-[#718078] mt-0.5">
                    Pending or in-progress tasks and approvals.
                  </p>
                </div>
              </div>
              {bestSource ? (
                <div className="flex gap-3 items-start py-2">
                  <TrendingUp className="w-4 h-4 text-[#16834b] mt-0.5" />
                  <div>
                    <strong className="text-xs text-[#15221b]">
                      {bestSource[0]} is the largest recorded lead source
                    </strong>
                    <p className="text-[11px] text-[#718078] mt-0.5">
                      {bestSource[1]} opportunities are attributed to this source. Volume alone does not establish lead quality.
                    </p>
                  </div>
                </div>
              ) : (
                <div className="flex gap-3 items-start py-2">
                  <CircleAlert className="w-4 h-4 text-[#718078] mt-0.5" />
                  <p className="text-[11px] text-[#718078]">
                    No lead-source data is available yet for this workspace.
                  </p>
                </div>
              )}
            </section>

            <section className="xl:col-span-2 rounded-xl border border-[#dcebe1] bg-[#f5faf6] p-5">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                <div className="flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-[#16834b]" />
                  <h2 className="text-sm font-bold text-[#15221b]">Paddy AI · Decision support</h2>
                  <HelpTip title="AI decision support">
                    Recommendations should be generated from project data, cite the metrics behind each observation and clearly separate measured facts from hypotheses.
                  </HelpTip>
                </div>
                {aiModelUsed && (
                  <span className="text-[11px] font-medium text-[#52635a]">
                    Model: {aiModelUsed}
                  </span>
                )}
              </div>
              {aiError && (
                <div
                  role="alert"
                  className="mb-3 rounded-lg border border-[#f2c9c9] bg-[#fff5f5] p-3 flex flex-wrap items-center justify-between gap-2"
                >
                  <p className="text-xs text-[#a13636]">{aiError}</p>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={runPaddyAnalysis}
                      disabled={aiLoading}
                      className="text-[11px] font-semibold text-[#16834b] hover:underline"
                    >
                      Retry
                    </button>
                    <button
                      type="button"
                      onClick={() => setAiError(null)}
                      className="text-[11px] text-[#718078] hover:underline"
                    >
                      Dismiss
                    </button>
                  </div>
                </div>
              )}
              {aiAnalysis ? (
                <div className="prose prose-sm max-w-none text-xs leading-relaxed text-[#52635a] whitespace-pre-wrap">
                  {aiAnalysis}
                </div>
              ) : (
                <p className="text-xs leading-relaxed text-[#52635a]">
                  Run Paddy AI to interpret the selected project&apos;s CRM, finance, advertising, campaign and delivery evidence. Recommendations are generated on request, not assumed from empty metrics.
                </p>
              )}
              <div className="mt-3 flex flex-wrap gap-2">
                <StatusLabel label="CRM snapshot" tone="success" />
                <StatusLabel label="Finance snapshot" tone="success" />
                <StatusLabel
                  label={aiAnalysis ? 'AI analysis generated' : 'AI analysis not yet run'}
                  tone={aiAnalysis ? 'success' : 'neutral'}
                />
              </div>
            </section>
          </div>
        </>
      )}
    </div>
  );
};

