import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertCircle,
  CheckCircle2,
  Clock,
  Copy,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Trash2,
  Workflow,
  Zap,
} from 'lucide-react';
import { useApp } from '../../contexts/AppContext';
import { apiRequest } from '../../services/apiClient';
import { EmptyState, PageHeader, StatCard, StatusLabel } from '../../components/ui/DataPrimitives';
import { InlineQuotaNotice } from '../../components/billing/ContextualUpgradeBanner';
import {
  AutomationWorkflowBuilder,
  type AutomationCatalogPayload,
} from './AutomationWorkflowBuilder';
import { AutomationExecutionDrawer } from './AutomationExecutionDrawer';
import type {
  AutomationApprovalRecord,
  AutomationDefinition,
  AutomationExecutionRecord,
  AutomationOverviewMetrics,
  AutomationTemplateItem,
  AutomationWorkflowRecord,
} from '../../types/dspSmart';

type TabKey = 'workflows' | 'approvals' | 'executions' | 'templates';

interface CatalogApiResponse extends AutomationCatalogPayload {
  templates: AutomationTemplateItem[];
}

interface PaddyRecommendation {
  title: string;
  rationale: string;
  estimatedImpact: string;
  category: 'lead_management' | 'marketing' | 'client_operations' | 'finance';
  definition: AutomationDefinition;
}

function lifecycleTone(status: string): 'success' | 'warning' | 'danger' | 'neutral' {
  if (status === 'active' || status === 'succeeded' || status === 'approved') return 'success';
  if (
    status === 'pending_approval' ||
    status === 'pending' ||
    status === 'waiting_delay' ||
    status === 'waiting_approval' ||
    status === 'running' ||
    status === 'queued'
  ) {
    return 'warning';
  }
  if (status === 'failed' || status === 'dead_lettered' || status === 'rejected') return 'danger';
  return 'neutral';
}

function formatShortDate(iso?: string | null): string {
  if (!iso) return '—';
  return String(iso).slice(0, 16).replace('T', ' ');
}

export const AutomationModule: React.FC = () => {
  const { activeOrganization, openUpgradePrompt, refreshWorkspace, showToast, hasPermission } = useApp();
  const activeOrgId = activeOrganization?.id || '';
  const isSingleOrg = Boolean(activeOrgId && activeOrgId !== 'all');

  const canWrite = hasPermission('automation.write') || hasPermission('*');
  const canApprove =
    hasPermission('automation.approve') ||
    hasPermission('approvals.review') ||
    hasPermission('org.manage') ||
    hasPermission('*');
  const canUseAi = hasPermission('ai.use') || hasPermission('*');

  const [tab, setTab] = useState<TabKey>('workflows');
  const [loading, setLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [overview, setOverview] = useState<AutomationOverviewMetrics | null>(null);
  const [catalog, setCatalog] = useState<CatalogApiResponse | null>(null);
  const [workflows, setWorkflows] = useState<AutomationWorkflowRecord[]>([]);
  const [executions, setExecutions] = useState<AutomationExecutionRecord[]>([]);
  const [approvals, setApprovals] = useState<AutomationApprovalRecord[]>([]);

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [execStatusFilter, setExecStatusFilter] = useState<string>('all');

  const [builderMode, setBuilderMode] = useState<{
    open: boolean;
    workflow: AutomationWorkflowRecord | null;
    template: {
      name: string;
      description: string;
      category: 'lead_management' | 'marketing' | 'client_operations' | 'finance';
      sourceType: 'manual' | 'paddy_copilot' | 'template';
      definition: AutomationDefinition;
    } | null;
    openPaddy: boolean;
  }>({ open: false, workflow: null, template: null, openPaddy: false });

  const [drawerExecution, setDrawerExecution] = useState<AutomationExecutionRecord | null>(null);
  const [drawerActionLogs, setDrawerActionLogs] = useState<any[]>([]);
  const [drawerLoading, setDrawerLoading] = useState<boolean>(false);

  const [busyId, setBusyId] = useState<string | null>(null);
  const [processingWorker, setProcessingWorker] = useState<boolean>(false);
  const [recommendations, setRecommendations] = useState<PaddyRecommendation[]>([]);
  const [loadingRecs, setLoadingRecs] = useState<boolean>(false);
  const [reviewNotes, setReviewNotes] = useState<Record<string, string>>({});

  const loadAutomationData = useCallback(async () => {
    if (!isSingleOrg) {
      setLoading(false);
      setLoadError(null);
      return;
    }
    setLoading(true);
    setLoadError(null);
    try {
      const [catRes, ovRes, wfRes, exRes, appRes] = await Promise.all([
        apiRequest<CatalogApiResponse>('/api/automations/catalog'),
        apiRequest<AutomationOverviewMetrics>('/api/automations/overview'),
        apiRequest<{ workflows: AutomationWorkflowRecord[] }>('/api/automations/workflows'),
        apiRequest<{ executions: AutomationExecutionRecord[] }>('/api/automations/executions'),
        apiRequest<{ approvals: AutomationApprovalRecord[] }>('/api/automations/approvals'),
      ]);
      setCatalog(catRes);
      setOverview(ovRes);
      setWorkflows(wfRes.workflows || []);
      setExecutions(exRes.executions || []);
      setApprovals(appRes.approvals || []);
    } catch (err: any) {
      setLoadError(err?.message || 'Unable to load workspace automations.');
    } finally {
      setLoading(false);
    }
  }, [isSingleOrg]);

  useEffect(() => {
    void loadAutomationData();
  }, [loadAutomationData, activeOrgId]);

  const inspectExecution = useCallback(
    async (execId: string) => {
      setDrawerLoading(true);
      try {
        const res = await apiRequest<{ execution: AutomationExecutionRecord; actionLogs: any[] }>(
          `/api/automations/executions/${execId}`
        );
        setDrawerExecution(res.execution);
        setDrawerActionLogs(res.actionLogs || []);
      } catch (err: any) {
        showToast(err?.message || 'Unable to load execution trace.');
      } finally {
        setDrawerLoading(false);
      }
    },
    [showToast]
  );

  const handleToggleLifecycle = async (wf: AutomationWorkflowRecord) => {
    setBusyId(wf.id);
    try {
      if (wf.isActive) {
        await apiRequest(`/api/automations/workflows/${wf.id}/pause`, { method: 'POST' });
        showToast(`"${wf.name}" paused.`);
      } else {
        const res = await apiRequest<{ pendingApproval?: boolean; message?: string; workflow?: AutomationWorkflowRecord }>(
          `/api/automations/workflows/${wf.id}/activate`,
          {
            method: 'POST',
            body: JSON.stringify({ confirmReview: wf.sourceType === 'paddy_copilot' }),
          }
        );
        if (res.pendingApproval) {
          showToast(res.message || 'Submitted to Approvals queue before activation.');
        } else {
          showToast(`"${wf.name}" is now active.`);
        }
      }
      await Promise.all([loadAutomationData(), refreshWorkspace()]);
    } catch (err: any) {
      const msg = err?.message || 'Unable to update workflow state.';
      showToast(msg);
      if (err?.upgradeRequired) {
        openUpgradePrompt({
          title: 'Workflow limit reached',
          message: msg,
          trigger: err?.upgradePrompt?.trigger || 'workflows',
        });
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleRunNow = async (wf: AutomationWorkflowRecord) => {
    setBusyId(wf.id);
    try {
      const res = await apiRequest<{ execution: AutomationExecutionRecord }>(
        `/api/automations/workflows/${wf.id}/run`,
        {
          method: 'POST',
          body: JSON.stringify({
            triggerPayload: {
              triggeredBy: 'Manual run from Automation Centre',
            },
          }),
        }
      );
      showToast(`Run started (${res.execution?.status?.replace(/_/g, ' ') || 'queued'}).`);
      await loadAutomationData();
      if (res.execution?.id) {
        await inspectExecution(res.execution.id);
      }
    } catch (err: any) {
      showToast(err?.message || 'Unable to run workflow.');
    } finally {
      setBusyId(null);
    }
  };

  const handleDuplicate = async (wf: AutomationWorkflowRecord) => {
    setBusyId(wf.id);
    try {
      const res = await apiRequest<{ workflow: AutomationWorkflowRecord }>(
        `/api/automations/workflows/${wf.id}/duplicate`,
        { method: 'POST' }
      );
      showToast(`Cloned "${res.workflow.name}".`);
      await loadAutomationData();
    } catch (err: any) {
      showToast(err?.message || 'Unable to duplicate workflow.');
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (wf: AutomationWorkflowRecord) => {
    setBusyId(wf.id);
    try {
      const res = await apiRequest<{ archived: boolean }>(`/api/automations/workflows/${wf.id}`, {
        method: 'DELETE',
      });
      showToast(res.archived ? `Archived "${wf.name}".` : `Deleted "${wf.name}".`);
      await Promise.all([loadAutomationData(), refreshWorkspace()]);
    } catch (err: any) {
      showToast(err?.message || 'Unable to remove workflow.');
    } finally {
      setBusyId(null);
    }
  };

  const handleReviewApproval = async (approval: AutomationApprovalRecord, decision: 'approved' | 'rejected') => {
    setBusyId(approval.id);
    try {
      const res = await apiRequest<{ resumedExecutionStatus?: string }>(
        `/api/automations/approvals/${approval.id}/review`,
        {
          method: 'POST',
          body: JSON.stringify({
            decision,
            notes: reviewNotes[approval.id] || undefined,
          }),
        }
      );
      showToast(
        decision === 'approved'
          ? `Approved${res.resumedExecutionStatus ? ` · Execution ${res.resumedExecutionStatus}` : ''}.`
          : 'Rejected and halted cleanly.'
      );
      await Promise.all([loadAutomationData(), refreshWorkspace()]);
    } catch (err: any) {
      showToast(err?.message || 'Unable to submit approval review.');
    } finally {
      setBusyId(null);
    }
  };

  const handleProcessQueue = async () => {
    setProcessingWorker(true);
    try {
      const res = await apiRequest<{ processedJobs: number; triggeredSchedules: number }>(
        '/api/automations/worker/process',
        { method: 'POST' }
      );
      showToast(
        `Processed ${res.processedJobs} due job${res.processedJobs === 1 ? '' : 's'} and ${res.triggeredSchedules} schedule${res.triggeredSchedules === 1 ? '' : 's'}.`
      );
      await loadAutomationData();
    } catch (err: any) {
      showToast(err?.message || 'Unable to process scheduled jobs.');
    } finally {
      setProcessingWorker(false);
    }
  };

  const handleLoadRecommendations = async () => {
    setLoadingRecs(true);
    try {
      const res = await apiRequest<{ recommendations: PaddyRecommendation[] }>(
        '/api/automations/paddy/recommendations',
        { method: 'POST', body: JSON.stringify({}) }
      );
      setRecommendations(res.recommendations || []);
      if (!res.recommendations?.length) {
        showToast('No additional workflow recommendations right now.');
      }
    } catch (err: any) {
      const msg = err?.message || 'Unable to fetch Paddy recommendations.';
      showToast(msg);
      if (err?.upgradeRequired) {
        openUpgradePrompt({
          title: 'AI request quota reached',
          message: msg,
          trigger: err?.upgradePrompt?.trigger || 'ai_requests',
        });
      }
    } finally {
      setLoadingRecs(false);
    }
  };

  const filteredWorkflows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return workflows.filter((wf) => {
      if (statusFilter !== 'all' && wf.status !== statusFilter) return false;
      if (!q) return true;
      return (
        wf.name.toLowerCase().includes(q) ||
        wf.triggerEvent.toLowerCase().includes(q) ||
        wf.actionSummary.toLowerCase().includes(q)
      );
    });
  }, [workflows, searchQuery, statusFilter]);

  const filteredExecutions = useMemo(() => {
    if (execStatusFilter === 'all') return executions;
    return executions.filter((ex) => ex.status === execStatusFilter);
  }, [executions, execStatusFilter]);

  const pendingApprovalsList = useMemo(
    () => approvals.filter((a) => a.status === 'pending'),
    [approvals]
  );

  if (!isSingleOrg) {
    return (
      <div>
        <PageHeader
          eyebrow="Automation Centre"
          title="Workflow orchestration"
          subtitle="Select a single client workspace to inspect, test, and run event-driven automations."
        />
        <EmptyState
          title="Select a workspace first"
          description="Automation workflows, approvals, and execution logs are strictly scoped to one workspace at a time."
        />
      </div>
    );
  }

  if (builderMode.open && catalog) {
    return (
      <>
        <AutomationWorkflowBuilder
          initialWorkflow={builderMode.workflow}
          initialTemplate={builderMode.template}
          openPaddyInitially={builderMode.openPaddy}
          catalog={catalog}
          canWrite={canWrite}
          canUseAi={canUseAi}
          onBack={() => setBuilderMode({ open: false, workflow: null, template: null, openPaddy: false })}
          onSaved={async () => {
            await Promise.all([loadAutomationData(), refreshWorkspace()]);
          }}
          onInspectExecution={inspectExecution}
          onToast={showToast}
          onUpgradeRequired={(msg, trigger) =>
            openUpgradePrompt({ title: 'Upgrade plan', message: msg, trigger: trigger || 'workflows' })
          }
        />
        <AutomationExecutionDrawer
          execution={drawerExecution}
          actionLogs={drawerActionLogs}
          loading={drawerLoading}
          canWrite={canWrite}
          canUseAi={canUseAi}
          onClose={() => setDrawerExecution(null)}
          onUpdated={async (execId) => {
            await inspectExecution(execId);
            await loadAutomationData();
          }}
          onToast={showToast}
        />
      </>
    );
  }

  const triggerLabelMap = new Map<string, string>(
    (catalog?.triggers || []).map((t) => [t.key, t.label])
  );

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Event & Schedule Orchestration"
        title="Automation Centre"
        subtitle="Automate CRM follow-ups, pipeline handoffs, WhatsApp & email sequences, and Paddy AI decisions with full trace logs."
        actions={
          <>
            {canWrite && (
              <button
                type="button"
                onClick={handleProcessQueue}
                disabled={processingWorker}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#e6ece8] bg-white hover:bg-[#f4f8f5] text-xs font-bold text-[#15221b] cursor-pointer disabled:opacity-60 whitespace-nowrap shrink-0"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${processingWorker ? 'animate-spin' : ''}`} />
                Run Due Jobs
              </button>
            )}
            {canWrite && canUseAi && (
              <button
                type="button"
                onClick={() =>
                  setBuilderMode({ open: true, workflow: null, template: null, openPaddy: true })
                }
                disabled={!catalog}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#cfe5d8] bg-[#f4faf6] hover:bg-[#eaf5ee] text-xs font-bold text-[#17683c] cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <Sparkles className="w-3.5 h-3.5" />
                Ask Paddy to Build
              </button>
            )}
            {canWrite && (
              <button
                type="button"
                onClick={() =>
                  setBuilderMode({ open: true, workflow: null, template: null, openPaddy: false })
                }
                disabled={!catalog}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#16834b] hover:bg-[#116d3e] text-white text-xs font-bold cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                New Workflow
              </button>
            )}
          </>
        }
      />

      <InlineQuotaNotice metric="workflows" featureName="automation workflows" />

      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <StatCard
          label="Active workflows"
          value={overview?.activeWorkflows ?? workflows.filter((w) => w.isActive).length}
          detail={`${overview?.totalWorkflows ?? workflows.length} configured in workspace`}
          icon={<Workflow className="w-4 h-4" />}
        />
        <StatCard
          label="Live runs (7 days)"
          value={(overview?.executions7d ?? 0).toLocaleString()}
          detail={`${overview?.successRate7d ?? 100}% completion rate`}
          icon={<CheckCircle2 className="w-4 h-4" />}
        />
        <StatCard
          label="Pending approvals"
          value={overview?.pendingApprovals ?? pendingApprovalsList.length}
          detail="Human-in-the-loop checkpoints"
          tone={(overview?.pendingApprovals ?? 0) > 0 ? 'warning' : 'default'}
          icon={<ShieldCheck className="w-4 h-4" />}
        />
        <StatCard
          label="Attention needed"
          value={overview?.failedExecutions ?? 0}
          detail={`${overview?.scheduledJobsPending ?? 0} scheduled jobs queued`}
          tone={(overview?.failedExecutions ?? 0) > 0 ? 'danger' : 'default'}
          icon={<AlertCircle className="w-4 h-4" />}
        />
      </div>

      {loadError && (
        <div className="rounded-[13px] border border-[#f2d0d0] bg-[#fff5f5] p-4 flex items-center justify-between gap-3 text-xs text-[#9c3232]">
          <span>{loadError}</span>
          <button
            type="button"
            onClick={() => void loadAutomationData()}
            className="px-3 py-1.5 rounded-lg border border-[#e7bcbc] bg-white font-bold cursor-pointer shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      {/* Navigation Tabs & Filters */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-[#f0f4f1] border border-[#e6ece8]">
          {(
            [
              { key: 'workflows', label: `Workflows (${workflows.length})` },
              { key: 'approvals', label: `Approvals (${pendingApprovalsList.length})` },
              { key: 'executions', label: `Execution Logs (${executions.length})` },
              { key: 'templates', label: `Templates (${catalog?.templates.length || 0})` },
            ] as Array<{ key: TabKey; label: string }>
          ).map((item) => (
            <button
              key={item.key}
              type="button"
              onClick={() => setTab(item.key)}
              className={`px-3 py-1.5 rounded-md text-xs font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                tab === item.key
                  ? 'bg-white text-[#15221b] shadow-sm'
                  : 'text-[#647168] hover:text-[#15221b]'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        {tab === 'workflows' && (
          <div className="flex items-center gap-2 flex-wrap">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#718078] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search workflows..."
                className="pl-8 pr-3 py-1.5 rounded-lg border border-[#e6ece8] bg-white text-xs text-[#15221b] w-52 focus:outline-none focus:border-[#16834b]"
              />
            </div>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="px-2.5 py-1.5 rounded-lg border border-[#e6ece8] bg-white text-xs text-[#15221b]"
            >
              <option value="all">All states</option>
              <option value="active">Active</option>
              <option value="draft">Draft</option>
              <option value="paused">Paused</option>
              <option value="pending_approval">Pending approval</option>
              <option value="archived">Archived</option>
            </select>
          </div>
        )}

        {tab === 'executions' && (
          <div className="flex items-center gap-2">
            <select
              value={execStatusFilter}
              onChange={(e) => setExecStatusFilter(e.target.value)}
              className="px-2.5 py-1.5 rounded-lg border border-[#e6ece8] bg-white text-xs text-[#15221b]"
            >
              <option value="all">All statuses</option>
              <option value="succeeded">Succeeded</option>
              <option value="waiting_delay">Waiting delay</option>
              <option value="waiting_approval">Waiting approval</option>
              <option value="failed">Failed</option>
              <option value="dead_lettered">Dead-lettered</option>
              <option value="cancelled">Cancelled</option>
            </select>
          </div>
        )}
      </div>

      {/* Tab 1: Workflows Table */}
      {tab === 'workflows' && (
        <>
          {loading ? (
            <div className="bg-white border border-[#e6ece8] rounded-[13px] divide-y divide-[#edf1ee]">
              {[1, 2, 3].map((i) => (
                <div key={i} className="h-14 px-5 py-3 animate-pulse bg-[#fafcfa]" />
              ))}
            </div>
          ) : filteredWorkflows.length === 0 ? (
            <EmptyState
              title={workflows.length === 0 ? 'No workflows configured yet' : 'No matching workflows'}
              description={
                workflows.length === 0
                  ? 'Start from a proven CRM template or ask Paddy AI to draft an automation tailored to your workspace.'
                  : 'Try clearing your search query or status filter.'
              }
              actionLabel={canWrite && workflows.length === 0 ? 'Browse Templates' : undefined}
              onAction={canWrite && workflows.length === 0 ? () => setTab('templates') : undefined}
            />
          ) : (
            <div className="bg-white border border-[#e6ece8] rounded-[13px] overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full min-w-[820px] border-collapse">
                  <thead>
                    <tr className="bg-[#f8faf8] border-b border-[#edf1ee] text-left text-[11px] font-bold text-[#647168]">
                      <th className="px-4 py-3">Workflow</th>
                      <th className="px-4 py-3">Trigger</th>
                      <th className="px-4 py-3 text-right">Runs</th>
                      <th className="px-4 py-3">Last run</th>
                      <th className="px-4 py-3">State</th>
                      <th className="px-4 py-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#edf1ee] text-xs">
                    {filteredWorkflows.map((wf) => (
                      <tr key={wf.id} className="hover:bg-[#fbfdfb]">
                        <td className="px-4 py-3">
                          <div className="font-bold text-[#15221b]">{wf.name}</div>
                          <div className="text-[11px] text-[#718078] mt-0.5 flex items-center gap-1.5 flex-wrap">
                            <span>{wf.actionSummary || `${wf.definition.steps.length} steps`}</span>
                            <span aria-hidden="true">·</span>
                            <span className="tabular-nums">v{wf.version}</span>
                            <span aria-hidden="true">·</span>
                            <span>
                              {wf.sourceType === 'paddy_copilot'
                                ? 'Paddy AI'
                                : wf.sourceType === 'template'
                                ? 'Template'
                                : 'Manual'}
                            </span>
                          </div>
                        </td>
                        <td className="px-4 py-3 text-[#33453a]">
                          {triggerLabelMap.get(wf.triggerEvent) || wf.triggerEvent}
                          {wf.schedule?.nextRunAt && wf.isActive && (
                            <div className="text-[11px] text-[#718078] tabular-nums">
                              Next: {formatShortDate(wf.schedule.nextRunAt)}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-[#15221b]">
                          {wf.executionCount}
                        </td>
                        <td className="px-4 py-3 text-[#718078] tabular-nums">{wf.lastRunLabel}</td>
                        <td className="px-4 py-3">
                          <StatusLabel
                            label={wf.status.replace(/_/g, ' ')}
                            tone={lifecycleTone(wf.status)}
                          />
                        </td>
                        <td className="px-4 py-3 text-right">
                          <div className="inline-flex items-center gap-1.5 justify-end">
                            <button
                              type="button"
                              onClick={() =>
                                setBuilderMode({
                                  open: true,
                                  workflow: wf,
                                  template: null,
                                  openPaddy: false,
                                })
                              }
                              className="px-2.5 py-1.5 rounded-md border border-[#e6ece8] bg-white hover:bg-[#f4f8f5] text-[11px] font-bold text-[#15221b] cursor-pointer"
                            >
                              Open
                            </button>
                            {canWrite && (
                              <>
                                <button
                                  type="button"
                                  disabled={busyId === wf.id || wf.status === 'archived'}
                                  onClick={() => void handleToggleLifecycle(wf)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-[#e6ece8] bg-white hover:bg-[#f4f8f5] text-[11px] font-bold text-[#15221b] cursor-pointer disabled:opacity-40"
                                >
                                  {wf.isActive ? (
                                    <>
                                      <Pause className="w-3 h-3" /> Pause
                                    </>
                                  ) : (
                                    <>
                                      <Play className="w-3 h-3" /> Activate
                                    </>
                                  )}
                                </button>
                                <button
                                  type="button"
                                  disabled={busyId === wf.id || wf.status === 'archived'}
                                  onClick={() => void handleRunNow(wf)}
                                  title="Trigger immediate workflow run"
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-[#dce7df] bg-[#f8fbf9] hover:bg-[#eaf5ee] text-[11px] font-bold text-[#17683c] cursor-pointer disabled:opacity-40"
                                >
                                  <Zap className="w-3 h-3" /> Run
                                </button>
                                <button
                                  type="button"
                                  disabled={busyId === wf.id}
                                  onClick={() => void handleDuplicate(wf)}
                                  title="Duplicate workflow"
                                  className="p-1.5 rounded-md border border-[#e6ece8] bg-white hover:bg-[#f4f8f5] text-[#52635a] cursor-pointer disabled:opacity-40"
                                >
                                  <Copy className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  disabled={busyId === wf.id}
                                  onClick={() => void handleDelete(wf)}
                                  title={wf.executionCount > 0 ? 'Archive workflow' : 'Delete draft'}
                                  className="p-1.5 rounded-md border border-[#f2d6d6] bg-white hover:bg-[#fff5f5] text-[#b34848] cursor-pointer disabled:opacity-40"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}

      {/* Tab 2: Human Approvals Queue */}
      {tab === 'approvals' && (
        <div className="space-y-3">
          {approvals.length === 0 ? (
            <EmptyState
              title="No automation approvals pending"
              description="Human-in-the-loop checkpoints from approval steps and Paddy AI draft activations will appear here."
            />
          ) : (
            <div className="bg-white border border-[#e6ece8] rounded-[13px] divide-y divide-[#edf1ee]">
              {approvals.map((app) => (
                <div key={app.id} className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-bold text-[#15221b]">{app.title}</span>
                      <StatusLabel label={app.status} tone={lifecycleTone(app.status)} />
                    </div>
                    <div className="text-xs text-[#52635a]">{app.summary}</div>
                    <div className="text-[11px] text-[#718078] flex items-center gap-2 flex-wrap tabular-nums">
                      <span>{app.workflowName || 'Workflow'}</span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {app.approvalType === 'workflow_activation' ? 'Activation Review' : 'Step Execution Gate'}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>Requested {formatShortDate(app.createdAt)}</span>
                      {app.expiresAt && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>Expires {formatShortDate(app.expiresAt)}</span>
                        </>
                      )}
                    </div>
                  </div>

                  {app.status === 'pending' ? (
                    canApprove ? (
                      <div className="flex items-center gap-2 flex-wrap shrink-0">
                        <input
                          type="text"
                          value={reviewNotes[app.id] || ''}
                          onChange={(e) =>
                            setReviewNotes((prev) => ({ ...prev, [app.id]: e.target.value }))
                          }
                          placeholder="Optional review note"
                          className="px-2.5 py-1.5 rounded-lg border border-[#e6ece8] text-xs w-44"
                        />
                        <button
                          type="button"
                          disabled={busyId === app.id}
                          onClick={() => void handleReviewApproval(app, 'approved')}
                          className="px-3 py-1.5 rounded-lg bg-[#16834b] hover:bg-[#116d3e] text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                        >
                          Approve
                        </button>
                        <button
                          type="button"
                          disabled={busyId === app.id}
                          onClick={() => void handleReviewApproval(app, 'rejected')}
                          className="px-3 py-1.5 rounded-lg border border-[#f2d0d0] bg-white hover:bg-[#fff5f5] text-[#b34848] text-xs font-bold cursor-pointer disabled:opacity-50"
                        >
                          Reject
                        </button>
                      </div>
                    ) : (
                      <span className="text-[11px] font-semibold text-[#718078]">
                        Requires approval sign-off role
                      </span>
                    )
                  ) : (
                    <div className="text-[11px] text-[#718078] tabular-nums shrink-0">
                      Reviewed {formatShortDate(app.reviewedAt)}
                      {app.reviewNotes ? ` · "${app.reviewNotes}"` : ''}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Tab 3: Execution History */}
      {tab === 'executions' && (
        <>
          {filteredExecutions.length === 0 ? (
            <EmptyState
              title="No execution runs yet"
              description="Run a dry-run test from any workflow or activate an automation to record real step-by-step traces here."
            />
          ) : (
            <div className="bg-white border border-[#e6ece8] rounded-[13px] overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full min-w-[760px] border-collapse">
                  <thead>
                    <tr className="bg-[#f8faf8] border-b border-[#edf1ee] text-left text-[11px] font-bold text-[#647168]">
                      <th className="px-4 py-3">Workflow</th>
                      <th className="px-4 py-3">Trigger</th>
                      <th className="px-4 py-3">Mode</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-4 py-3 text-right">Duration</th>
                      <th className="px-4 py-3">Started</th>
                      <th className="px-4 py-3 text-right">Trace</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#edf1ee] text-xs">
                    {filteredExecutions.map((ex) => (
                      <tr key={ex.id} className="hover:bg-[#fbfdfb]">
                        <td className="px-4 py-3 font-bold text-[#15221b]">
                          {ex.workflowName || 'Workflow'}
                        </td>
                        <td className="px-4 py-3 text-[#33453a]">
                          {triggerLabelMap.get(ex.triggerEvent) || ex.triggerEvent}
                        </td>
                        <td className="px-4 py-3 text-[#52635a]">
                          {ex.dryRun ? 'Dry run' : 'Live'}
                        </td>
                        <td className="px-4 py-3">
                          <StatusLabel
                            label={ex.status.replace(/_/g, ' ')}
                            tone={lifecycleTone(ex.status)}
                          />
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-[#52635a]">
                          {ex.durationMs !== null ? `${ex.durationMs}ms` : '—'}
                        </td>
                        <td className="px-4 py-3 text-[#718078] tabular-nums">
                          {formatShortDate(ex.startedAt)}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <button
                            type="button"
                            onClick={() => void inspectExecution(ex.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-[#e6ece8] bg-white hover:bg-[#f4f8f5] text-[11px] font-bold text-[#15221b] cursor-pointer"
                          >
                            <Activity className="w-3 h-3" /> Inspect
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}

      {/* Tab 4: Pre-built Templates + Paddy Workspace Recommendations */}
      {tab === 'templates' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {(catalog?.templates || []).map((tpl) => (
              <div
                key={tpl.id}
                className="bg-white border border-[#e6ece8] rounded-[13px] p-5 flex flex-col justify-between gap-4"
              >
                <div className="space-y-2">
                  <div className="text-[11px] font-bold text-[#16834b]">
                    {tpl.category.replace(/_/g, ' ')}
                    {tpl.requiredIntegrations.length > 0 && ` · Requires ${tpl.requiredIntegrations.join(', ')}`}
                  </div>
                  <h3 className="text-sm font-extrabold text-[#15221b] m-0">{tpl.name}</h3>
                  <p className="text-xs text-[#52635a] m-0 leading-relaxed">{tpl.description}</p>
                </div>
                <div className="flex items-center justify-between pt-3 border-t border-[#edf1ee] text-[11px] text-[#718078]">
                  <span className="tabular-nums">{tpl.definition.steps.length} steps</span>
                  {canWrite && (
                    <button
                      type="button"
                      onClick={() =>
                        setBuilderMode({
                          open: true,
                          workflow: null,
                          template: {
                            name: tpl.name,
                            description: tpl.description,
                            category: tpl.category,
                            sourceType: 'template',
                            definition: tpl.definition,
                          },
                          openPaddy: false,
                        })
                      }
                      className="px-3 py-1.5 rounded-lg border border-[#dce7df] bg-[#f8fbf9] hover:bg-[#eaf5ee] text-xs font-bold text-[#17683c] cursor-pointer"
                    >
                      Use Template
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>

          {canUseAi && (
            <div className="bg-white border border-[#e6ece8] rounded-[13px] p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-extrabold text-[#15221b] m-0 flex items-center gap-2">
                    <Sparkles className="w-4 h-4 text-[#16834b]" />
                    Paddy AI Workspace Recommendations
                  </h3>
                  <p className="text-xs text-[#718078] m-0 mt-1">
                    Analyze your brand profile, CRM pipeline activity, and connected channels to suggest tailored workflows.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={loadingRecs}
                  onClick={() => void handleLoadRecommendations()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#16834b] hover:bg-[#116d3e] text-white text-xs font-bold cursor-pointer disabled:opacity-60"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  {loadingRecs ? 'Analyzing workspace...' : 'Suggest Workflows'}
                </button>
              </div>

              {recommendations.length > 0 && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2 border-t border-[#edf1ee]">
                  {recommendations.map((rec, idx) => (
                    <div
                      key={idx}
                      className="rounded-xl border border-[#e6ece8] bg-[#fafcfa] p-4 flex flex-col justify-between gap-3"
                    >
                      <div className="space-y-1.5">
                        <div className="text-[11px] font-bold text-[#16834b]">
                          {rec.category.replace(/_/g, ' ')} · {rec.estimatedImpact}
                        </div>
                        <h4 className="text-xs font-extrabold text-[#15221b] m-0">{rec.title}</h4>
                        <p className="text-xs text-[#52635a] m-0 leading-relaxed">{rec.rationale}</p>
                      </div>
                      {canWrite && (
                        <button
                          type="button"
                          onClick={() =>
                            setBuilderMode({
                              open: true,
                              workflow: null,
                              template: {
                                name: rec.title,
                                description: rec.rationale,
                                category: rec.category,
                                sourceType: 'paddy_copilot',
                                definition: rec.definition,
                              },
                              openPaddy: false,
                            })
                          }
                          className="self-start px-3 py-1.5 rounded-lg border border-[#cfe5d8] bg-white hover:bg-[#eaf5ee] text-xs font-bold text-[#17683c] cursor-pointer"
                        >
                          Open in Builder
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      <AutomationExecutionDrawer
        execution={drawerExecution}
        actionLogs={drawerActionLogs}
        loading={drawerLoading}
        canWrite={canWrite}
        canUseAi={canUseAi}
        onClose={() => setDrawerExecution(null)}
        onUpdated={async (execId) => {
          await inspectExecution(execId);
          await loadAutomationData();
        }}
        onToast={showToast}
      />
    </div>
  );
};
