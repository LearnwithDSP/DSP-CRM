import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  AlertTriangle,
  FileCheck2,
  Send,
  Target,
  Award,
  Paperclip,
  LayoutGrid,
  ListChecks,
  Briefcase,
  UserRound,
  ArrowUpRight,
  MessageSquare,
  Activity,
  ExternalLink,
  ShieldCheck,
} from 'lucide-react';
import { useApp } from '../../contexts/AppContext';
import { apiRequest } from '../../services/apiClient';
import type {
  DailyDeliverable,
  DailyPerformanceReport,
  DailyScoreBreakdown,
  DeliverableExecutionStatus,
  NavSectionKey,
  OkrKeyResult,
  PerformanceAppraisal,
  StaffActivityLogEntry,
  StaffPortalTask,
  StaffProfileRecord,
  StaffWorkspaceAssignment,
} from '../../types/dspSmart';
import { PageHeader, StatCard, StatusLabel } from '../../components/ui/DataPrimitives';

type PortalTab = 'overview' | 'tasks' | 'deliverables' | 'workspaces' | 'profile';

interface ModuleCatalogItem {
  key: string;
  label: string;
  description: string;
  sectionKey: string;
}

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

const MODULE_LABELS: Record<string, string> = {
  content: 'Content Studio',
  crm: 'CRM & Pipeline',
  engagement: 'Lead Engagement',
  marketing: 'Marketing Campaigns',
  ads: 'Advertising',
  inbox: 'Unified Inbox',
  automation: 'Automations',
  reports: 'Reports & Analytics',
  intelligence: 'Business Intelligence',
  students: 'Students & Coaching',
  programmatic: 'DSP Command Desk',
  finance: 'Media Finance',
  contracts: 'Contracts & Invoices',
};

export const StaffPortalModule: React.FC = () => {
  const { activeOrgId, activeOrganization, setCurrentSection, showToast } = useApp();
  const [activeTab, setActiveTab] = useState<PortalTab>('overview');
  const [selectedDate, setSelectedDate] = useState(() => new Date().toISOString().slice(0, 10));

  const [data, setData] = useState<StaffPortalPayload | null>(null);
  const [assignments, setAssignments] = useState<StaffWorkspaceAssignment[]>([]);
  const [moduleCatalog, setModuleCatalog] = useState<ModuleCatalogItem[]>([]);
  const [tasks, setTasks] = useState<StaffPortalTask[]>([]);
  const [activityLogs, setActivityLogs] = useState<StaffActivityLogEntry[]>([]);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Deliverable draft states
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [notesDraft, setNotesDraft] = useState<Record<string, string>>({});
  const [blockerDraft, setBlockerDraft] = useState<Record<string, string>>({});
  const [ratioDraft, setRatioDraft] = useState<Record<string, number>>({});
  const [evidenceTitleDraft, setEvidenceTitleDraft] = useState<Record<string, string>>({});
  const [evidenceUrlDraft, setEvidenceUrlDraft] = useState<Record<string, string>>({});
  const [updatingId, setUpdatingId] = useState<string | null>(null);

  // EOD report states
  const [eodSummary, setEodSummary] = useState('');
  const [eodAssistance, setEodAssistance] = useState('');
  const [submittingReport, setSubmittingReport] = useState(false);

  // Task interaction states
  const [expandedTaskId, setExpandedTaskId] = useState<string | null>(null);
  const [taskNoteDraft, setTaskNoteDraft] = useState<Record<string, string>>({});
  const [taskEvTitleDraft, setTaskEvTitleDraft] = useState<Record<string, string>>({});
  const [taskEvUrlDraft, setTaskEvUrlDraft] = useState<Record<string, string>>({});
  const [taskCommentDraft, setTaskCommentDraft] = useState<Record<string, string>>({});
  const [updatingTaskId, setUpdatingTaskId] = useState<string | null>(null);

  // Profile form state
  const [phoneDraft, setPhoneDraft] = useState('');
  const [bioDraft, setBioDraft] = useState('');
  const [timezoneDraft, setTimezoneDraft] = useState('Africa/Lagos');
  const [notifTasks, setNotifTasks] = useState(true);
  const [notifDeliverables, setNotifDeliverables] = useState(true);
  const [notifReviews, setNotifReviews] = useState(true);
  const [savingProfile, setSavingProfile] = useState(false);

  const loadPortal = useCallback(async () => {
    if (!activeOrgId || activeOrgId === 'all') return;
    setLoading(true);
    setError(null);
    const headers = { 'X-Organization-Id': activeOrgId };
    try {
      const [portalRes, wsRes, taskRes, actRes] = await Promise.all([
        apiRequest<StaffPortalPayload>(
          `/api/bi/staff-portal/me?date=${encodeURIComponent(selectedDate)}`,
          { headers }
        ),
        apiRequest<{
          assignments: StaffWorkspaceAssignment[];
          moduleCatalog: ModuleCatalogItem[];
        }>('/api/staff-portal/workspaces', { headers }).catch(() => ({
          assignments: [],
          moduleCatalog: [],
        })),
        apiRequest<{ tasks: StaffPortalTask[] }>('/api/staff-portal/tasks', { headers }).catch(() => ({
          tasks: [],
        })),
        apiRequest<{ logs: StaffActivityLogEntry[] }>('/api/staff-portal/activity', { headers }).catch(() => ({
          logs: [],
        })),
      ]);

      setData(portalRes);
      setAssignments(Array.isArray(wsRes?.assignments) ? wsRes.assignments : []);
      setModuleCatalog(Array.isArray(wsRes?.moduleCatalog) ? wsRes.moduleCatalog : []);
      setTasks(Array.isArray(taskRes?.tasks) ? taskRes.tasks : []);
      setActivityLogs(Array.isArray(actRes?.logs) ? actRes.logs : []);

      if (portalRes.staffProfile) {
        setPhoneDraft(portalRes.staffProfile.phone || '');
        setBioDraft(portalRes.staffProfile.bio || '');
        setTimezoneDraft(portalRes.staffProfile.timezone || 'Africa/Lagos');
        const np = portalRes.staffProfile.notificationPreferences || {};
        setNotifTasks(np.tasks !== false);
        setNotifDeliverables(np.deliverables !== false);
        setNotifReviews(np.reviews !== false);
      }
    } catch (err: any) {
      setError(err?.message || 'Could not load your Execution Portal.');
    } finally {
      setLoading(false);
    }
  }, [activeOrgId, selectedDate]);

  useEffect(() => {
    void loadPortal();
  }, [loadPortal]);

  const openAssignedModule = (moduleKey: string) => {
    const mapped = moduleCatalog.find((m) => m.key === moduleKey)?.sectionKey || moduleKey;
    setCurrentSection(mapped as NavSectionKey);
  };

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
      showToast(`Deliverable marked as ${nextStatus.replace(/_/g, ' ')}.`);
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

  const updateTask = async (
    task: StaffPortalTask,
    nextStatus: 'in_progress' | 'ready_for_review' | 'completed'
  ) => {
    if (!activeOrgId || activeOrgId === 'all') return;
    setUpdatingTaskId(task.id);
    setError(null);
    try {
      const evTitle = (taskEvTitleDraft[task.id] || '').trim();
      const evUrl = (taskEvUrlDraft[task.id] || '').trim();
      const evidenceItems = evTitle
        ? [...(task.evidenceItems || []), { title: evTitle, url: evUrl || undefined }]
        : task.evidenceItems;

      await apiRequest(`/api/staff-portal/tasks/${task.id}`, {
        method: 'PATCH',
        headers: { 'X-Organization-Id': activeOrgId },
        body: JSON.stringify({
          status: nextStatus,
          staffNotes: taskNoteDraft[task.id] ?? task.staffNotes,
          evidenceItems,
        }),
      });
      setTaskEvTitleDraft((prev) => ({ ...prev, [task.id]: '' }));
      setTaskEvUrlDraft((prev) => ({ ...prev, [task.id]: '' }));
      await loadPortal();
      showToast(`Task moved to ${nextStatus.replace(/_/g, ' ')}.`);
    } catch (err: any) {
      setError(err?.message || 'Could not update task.');
    } finally {
      setUpdatingTaskId(null);
    }
  };

  const addTaskComment = async (taskId: string) => {
    const body = (taskCommentDraft[taskId] || '').trim();
    if (!body || !activeOrgId || activeOrgId === 'all') return;
    setUpdatingTaskId(taskId);
    setError(null);
    try {
      await apiRequest(`/api/staff-portal/tasks/${taskId}/comments`, {
        method: 'POST',
        headers: { 'X-Organization-Id': activeOrgId },
        body: JSON.stringify({ body }),
      });
      setTaskCommentDraft((prev) => ({ ...prev, [taskId]: '' }));
      await loadPortal();
      showToast('Comment added.');
    } catch (err: any) {
      setError(err?.message || 'Unable to post comment.');
    } finally {
      setUpdatingTaskId(null);
    }
  };

  const saveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeOrgId || activeOrgId === 'all') return;
    setSavingProfile(true);
    setError(null);
    try {
      await apiRequest('/api/staff-portal/profile', {
        method: 'PATCH',
        headers: { 'X-Organization-Id': activeOrgId },
        body: JSON.stringify({
          phone: phoneDraft,
          bio: bioDraft,
          timezone: timezoneDraft,
          notificationPreferences: {
            tasks: notifTasks,
            deliverables: notifDeliverables,
            reviews: notifReviews,
          },
        }),
      });
      await loadPortal();
      showToast('Profile preferences saved.');
    } catch (err: any) {
      setError(err?.message || 'Unable to update profile.');
    } finally {
      setSavingProfile(false);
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
  const openTasks = tasks.filter((t) => ['pending', 'in_progress', 'changes_requested'].includes(t.status));
  const pendingReviewTasks = tasks.filter((t) => t.status === 'ready_for_review' || t.status === 'completed');

  const tabs: Array<{ id: PortalTab; label: string; icon: React.ReactNode; count?: number }> = [
    { id: 'overview', label: 'My Overview', icon: <LayoutGrid className="w-3.5 h-3.5" /> },
    { id: 'tasks', label: 'My Tasks', icon: <ListChecks className="w-3.5 h-3.5" />, count: openTasks.length },
    { id: 'deliverables', label: 'Daily Deliverables', icon: <FileCheck2 className="w-3.5 h-3.5" />, count: dayDeliverables.length },
    { id: 'workspaces', label: 'Assigned Workspaces', icon: <Briefcase className="w-3.5 h-3.5" />, count: assignments.length },
    { id: 'profile', label: 'My Profile', icon: <UserRound className="w-3.5 h-3.5" /> },
  ];

  return (
    <div className="space-y-4">
      <PageHeader
        eyebrow={`Staff Execution Portal · ${activeOrganization?.name || 'Workspace'}`}
        title={staff ? `Welcome, ${staff.firstName}` : 'My Execution Portal'}
        subtitle="Complete your assigned tasks and daily deliverables, open authorized workspace modules, and track review feedback."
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

      {/* Portal Section Navigation */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1 border-b border-[#e6ece8]">
        {tabs.map((tab) => {
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`shrink-0 inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                isActive
                  ? 'bg-[#10251a] text-white'
                  : 'bg-white text-[#52635a] border border-[#e6ece8] hover:bg-[#f5faf6]'
              }`}
            >
              {tab.icon}
              <span>{tab.label}</span>
              {tab.count !== undefined && tab.count > 0 && (
                <span
                  className={`text-[10px] font-bold tabular-nums px-1.5 py-0.2 rounded ${
                    isActive ? 'bg-[#2a523c] text-[#d6f5e1]' : 'bg-[#eef5f0] text-[#16834b]'
                  }`}
                >
                  {tab.count}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {error && (
        <div role="alert" className="rounded-lg border border-[#f2c9c9] bg-[#fff5f5] p-3 text-xs text-[#b34848]">
          {error}
        </div>
      )}

      {loading && !data ? (
        <div className="bg-white border border-[#e6ece8] rounded-xl p-8 text-xs text-[#718078]">
          Loading your Execution Portal…
        </div>
      ) : !staff ? (
        <div className="bg-white border border-[#e6ece8] rounded-xl p-8 text-center">
          <h3 className="text-sm font-bold text-[#15221b]">No Staff Execution Profile Linked</h3>
          <p className="text-xs text-[#718078] mt-1">
            Ask your workspace administrator to create and link your staff profile under Business Intelligence → Staff & Teams.
          </p>
        </div>
      ) : (
        <>
          {/* 1. OVERVIEW TAB */}
          {activeTab === 'overview' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
                <StatCard
                  label="Reported weighted score"
                  value={`${score?.reportedPercentage ?? 0}%`}
                  detail={`Daily target: ${score?.expectedThreshold ?? staff.dailySuccessThreshold}%`}
                  icon={<CheckCircle2 className="w-4 h-4" />}
                />
                <StatCard
                  label="Open assigned tasks"
                  value={openTasks.length}
                  detail={`${pendingReviewTasks.length} awaiting manager review`}
                  icon={<ListChecks className="w-4 h-4" />}
                />
                <StatCard
                  label="Today's deliverables"
                  value={dayDeliverables.length}
                  detail={`${score?.completedCount ?? 0} completed · ${score?.blockedCount ?? 0} blocked`}
                  icon={<Clock className="w-4 h-4" />}
                />
                <StatCard
                  label="Assigned workspaces"
                  value={assignments.length}
                  detail={`${data?.keyResults.length ?? 0} assigned Key Results`}
                  icon={<Briefcase className="w-4 h-4" />}
                />
              </div>

              {/* Assigned Workspace Quick Launch */}
              <section className="bg-white border border-[#e6ece8] rounded-xl p-5">
                <div className="flex items-center justify-between gap-2 mb-3">
                  <div>
                    <h2 className="text-sm font-bold text-[#15221b]">My Assigned Workspaces</h2>
                    <p className="text-[11px] text-[#718078]">
                      Open the live DSP CRM modules assigned to you by your administrator.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveTab('workspaces')}
                    className="text-xs font-semibold text-[#16834b] hover:underline cursor-pointer"
                  >
                    View all →
                  </button>
                </div>
                {assignments.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-[#dfe7e1] p-5 text-center text-xs text-[#718078]">
                    No workspace modules assigned yet. Your administrator can assign modules like Content Studio, CRM, or Campaigns to your profile.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                    {assignments.slice(0, 6).map((a) => (
                      <div key={a.id} className="rounded-xl border border-[#e6ece8] bg-[#fafcfb] p-4 flex flex-col justify-between gap-3">
                        <div>
                          <div className="flex items-center justify-between gap-2">
                            <strong className="text-sm text-[#15221b]">
                              {MODULE_LABELS[a.moduleKey] || a.moduleKey}
                            </strong>
                            <span className="text-[10px] font-bold uppercase tracking-wide text-[#16834b]">
                              {a.accessLevel}
                            </span>
                          </div>
                          {a.projectName && (
                            <p className="text-[11px] text-[#52635a] mt-1">
                              Project: {a.projectName}
                            </p>
                          )}
                          <p className="text-[11px] text-[#718078] mt-1">
                            {a.capabilities.map((c) => c.replace(/_/g, ' ')).join(' · ')}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => openAssignedModule(a.moduleKey)}
                          className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#16834b] hover:bg-[#116d3e] text-white px-3 py-2 text-xs font-bold cursor-pointer"
                        >
                          Open module
                          <ArrowUpRight className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <section className="bg-white border border-[#e6ece8] rounded-xl p-5">
                  <div className="flex items-center justify-between mb-3">
                    <h3 className="text-sm font-bold text-[#15221b]">Priority Tasks ({openTasks.length})</h3>
                    <button
                      type="button"
                      onClick={() => setActiveTab('tasks')}
                      className="text-xs font-semibold text-[#16834b] hover:underline cursor-pointer"
                    >
                      Open My Tasks →
                    </button>
                  </div>
                  {openTasks.length === 0 ? (
                    <p className="text-xs text-[#718078] py-3">All assigned tasks are up to date.</p>
                  ) : (
                    <div className="space-y-2">
                      {openTasks.slice(0, 5).map((t) => (
                        <div key={t.id} className="flex items-center justify-between gap-2 border-b border-[#eef2ef] pb-2 text-xs">
                          <div className="min-w-0">
                            <div className="font-semibold text-[#15221b] truncate">{t.title}</div>
                            <div className="text-[11px] text-[#718078]">
                              {t.moduleKey ? MODULE_LABELS[t.moduleKey] || t.moduleKey : 'General'} · {t.priority}
                            </div>
                          </div>
                          <StatusLabel
                            label={t.status.replace(/_/g, ' ')}
                            tone={t.status === 'changes_requested' ? 'danger' : 'neutral'}
                          />
                        </div>
                      ))}
                    </div>
                  )}
                </section>

                <section className="bg-white border border-[#e6ece8] rounded-xl p-5">
                  <h3 className="text-sm font-bold text-[#15221b] mb-3 flex items-center gap-1.5">
                    <Activity className="w-4 h-4 text-[#16834b]" />
                    Recent Execution Activity
                  </h3>
                  {activityLogs.length === 0 ? (
                    <p className="text-xs text-[#718078] py-3">Your recent updates and submissions will appear here.</p>
                  ) : (
                    <ul className="space-y-2 text-xs">
                      {activityLogs.slice(0, 6).map((log) => (
                        <li key={log.id} className="border-b border-[#eef2ef] pb-2">
                          <div className="text-[#15221b]">{log.summary}</div>
                          <div className="text-[10px] text-[#718078] tabular-nums mt-0.5">
                            {new Date(log.createdAt).toLocaleString()}
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              </div>
            </div>
          )}

          {/* 2. MY TASKS TAB */}
          {activeTab === 'tasks' && (
            <section className="bg-white border border-[#e6ece8] rounded-xl p-5 space-y-4">
              <div>
                <h2 className="text-sm font-bold text-[#15221b]">My Assigned Tasks ({tasks.length})</h2>
                <p className="text-[11px] text-[#718078]">
                  Track work, attach evidence links, submit tasks for review, or jump directly into the assigned module.
                </p>
              </div>
              {tasks.length === 0 ? (
                <div className="rounded-lg border border-dashed border-[#dfe7e1] p-6 text-center text-xs text-[#718078]">
                  No tasks assigned to you yet.
                </div>
              ) : (
                <div className="space-y-3">
                  {tasks.map((task) => {
                    const locked = task.status === 'approved';
                    const isExpanded = expandedTaskId === task.id;
                    return (
                      <div key={task.id} className="rounded-xl border border-[#e6ece8] bg-[#fafcfb] p-4">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <h3 className="text-sm font-bold text-[#15221b]">{task.title}</h3>
                              <span className="text-[10px] font-bold uppercase text-[#52635a]">
                                {task.priority}
                              </span>
                              {task.moduleKey && (
                                <span className="text-[10px] font-semibold text-[#16834b]">
                                  {MODULE_LABELS[task.moduleKey] || task.moduleKey}
                                </span>
                              )}
                            </div>
                            {task.description && (
                              <p className="text-xs text-[#52635a] mt-1">{task.description}</p>
                            )}
                            <div className="text-[11px] text-[#718078] mt-1 tabular-nums">
                              {task.projectName ? `Project: ${task.projectName} · ` : ''}
                              {task.dueAt ? `Due ${new Date(task.dueAt).toLocaleDateString()}` : 'No deadline set'}
                            </div>
                          </div>
                          <StatusLabel
                            label={task.status.replace(/_/g, ' ')}
                            tone={
                              task.status === 'approved' || task.status === 'completed'
                                ? 'success'
                                : task.status === 'changes_requested' || task.status === 'rejected'
                                ? 'danger'
                                : task.status === 'ready_for_review'
                                ? 'warning'
                                : 'neutral'
                            }
                          />
                        </div>

                        {task.reviewFeedback && (
                          <div className="mt-2 rounded bg-[#fffaf0] border border-[#f0d8a8] px-3 py-1.5 text-[11px] text-[#986019]">
                            <b>Manager feedback:</b> {task.reviewFeedback}
                          </div>
                        )}

                        {task.evidenceItems.length > 0 && (
                          <div className="mt-2 flex flex-wrap gap-2">
                            {task.evidenceItems.map((ev, i) => (
                              <span key={i} className="inline-flex items-center gap-1 rounded border border-[#dfe7e1] bg-white px-2 py-0.5 text-[11px] text-[#15221b]">
                                <Paperclip className="w-3 h-3 text-[#16834b]" />
                                {ev.url ? (
                                  <a href={ev.url} target="_blank" rel="noopener noreferrer" className="text-[#16834b] hover:underline inline-flex items-center gap-0.5">
                                    {ev.title}
                                    <ExternalLink className="w-2.5 h-2.5" />
                                  </a>
                                ) : (
                                  ev.title
                                )}
                              </span>
                            ))}
                          </div>
                        )}

                        <div className="flex flex-wrap items-center gap-2 mt-3 pt-2.5 border-t border-[#eef2ef]">
                          {task.moduleKey && (
                            <button
                              type="button"
                              onClick={() => openAssignedModule(task.moduleKey!)}
                              className="inline-flex items-center gap-1 rounded-lg border border-[#cfe8d7] bg-[#f4fbf6] text-[#16834b] px-3 py-1.5 text-xs font-semibold cursor-pointer"
                            >
                              Open {MODULE_LABELS[task.moduleKey] || task.moduleKey}
                              <ArrowUpRight className="w-3 h-3" />
                            </button>
                          )}
                          {!locked && (
                            <>
                              {task.status === 'pending' && (
                                <button
                                  type="button"
                                  disabled={updatingTaskId === task.id}
                                  onClick={() => void updateTask(task, 'in_progress')}
                                  className="rounded-lg border border-[#dfe7e1] bg-white hover:bg-[#f7faf8] px-3 py-1.5 text-xs font-semibold cursor-pointer disabled:opacity-50"
                                >
                                  Start work
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={updatingTaskId === task.id}
                                onClick={() => void updateTask(task, 'ready_for_review')}
                                className="rounded-lg bg-[#16834b] hover:bg-[#116d3e] text-white px-3 py-1.5 text-xs font-bold cursor-pointer disabled:opacity-50"
                              >
                                Submit for review
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            onClick={() => setExpandedTaskId(isExpanded ? null : task.id)}
                            className="inline-flex items-center gap-1 rounded-lg border border-[#dfe7e1] bg-white px-3 py-1.5 text-xs font-semibold cursor-pointer"
                          >
                            <MessageSquare className="w-3 h-3" />
                            {isExpanded ? 'Hide details' : `Notes & Comments (${task.comments.length})`}
                          </button>
                        </div>

                        {isExpanded && (
                          <div className="mt-3 pt-3 border-t border-[#e6ece8] space-y-3 text-xs">
                            {!locked && (
                              <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                                <input
                                  value={taskNoteDraft[task.id] ?? task.staffNotes}
                                  onChange={(e) => setTaskNoteDraft((p) => ({ ...p, [task.id]: e.target.value }))}
                                  placeholder="Progress notes"
                                  className="border border-[#dfe7e1] rounded-lg px-2.5 py-2 bg-white"
                                />
                                <input
                                  value={taskEvTitleDraft[task.id] || ''}
                                  onChange={(e) => setTaskEvTitleDraft((p) => ({ ...p, [task.id]: e.target.value }))}
                                  placeholder="Evidence title (optional)"
                                  className="border border-[#dfe7e1] rounded-lg px-2.5 py-2 bg-white"
                                />
                                <input
                                  value={taskEvUrlDraft[task.id] || ''}
                                  onChange={(e) => setTaskEvUrlDraft((p) => ({ ...p, [task.id]: e.target.value }))}
                                  placeholder="https:// link (optional)"
                                  className="border border-[#dfe7e1] rounded-lg px-2.5 py-2 bg-white"
                                />
                              </div>
                            )}

                            <div className="space-y-1.5">
                              {task.comments.map((c) => (
                                <div key={c.id} className="rounded-lg bg-white border border-[#eef2ef] px-3 py-2">
                                  <div className="font-bold text-[#15221b] text-[11px]">{c.authorName}</div>
                                  <div className="text-[#52635a] mt-0.5">{c.body}</div>
                                </div>
                              ))}
                              <div className="flex gap-2">
                                <input
                                  value={taskCommentDraft[task.id] || ''}
                                  onChange={(e) => setTaskCommentDraft((p) => ({ ...p, [task.id]: e.target.value }))}
                                  placeholder="Add a comment or update…"
                                  className="flex-1 border border-[#dfe7e1] rounded-lg px-3 py-1.5 bg-white"
                                />
                                <button
                                  type="button"
                                  disabled={updatingTaskId === task.id}
                                  onClick={() => void addTaskComment(task.id)}
                                  className="rounded-lg bg-[#10251a] text-white px-3 py-1.5 font-semibold cursor-pointer disabled:opacity-50"
                                >
                                  Post
                                </button>
                              </div>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          )}

          {/* 3. DAILY DELIVERABLES TAB */}
          {activeTab === 'deliverables' && (
            <div className="space-y-4">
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
                                <span className="text-[11px] font-semibold tabular-nums text-[#52635a]">{d.weightPoints} pts</span>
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
                                onClick={() => void updateDeliverable(d, 'completed')}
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
                                  onChange={(e) => setNotesDraft((n) => ({ ...n, [d.id]: e.target.value }))}
                                  className="block w-full mt-1 border border-[#dfe7e1] rounded-lg p-2 bg-white font-normal"
                                />
                              </label>
                              <label className="font-semibold text-[#52635a]">
                                Blocker reason (if blocked)
                                <textarea
                                  rows={2}
                                  value={blockerDraft[d.id] ?? d.blockerReason}
                                  onChange={(e) => setBlockerDraft((b) => ({ ...b, [d.id]: e.target.value }))}
                                  className="block w-full mt-1 border border-[#dfe7e1] rounded-lg p-2 bg-white font-normal"
                                />
                              </label>
                              <label className="font-semibold text-[#52635a]">
                                Evidence title / proof label
                                <input
                                  value={evidenceTitleDraft[d.id] || ''}
                                  onChange={(e) => setEvidenceTitleDraft((ev) => ({ ...ev, [d.id]: e.target.value }))}
                                  placeholder="e.g. Content calendar draft link"
                                  className="block w-full mt-1 border border-[#dfe7e1] rounded-lg p-2 bg-white font-normal"
                                />
                              </label>
                              <label className="font-semibold text-[#52635a]">
                                Evidence link (https://)
                                <input
                                  value={evidenceUrlDraft[d.id] || ''}
                                  onChange={(e) => setEvidenceUrlDraft((ev) => ({ ...ev, [d.id]: e.target.value }))}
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
                                    onChange={(e) => setRatioDraft((r) => ({ ...r, [d.id]: Number(e.target.value) }))}
                                    className="w-20 border border-[#dfe7e1] rounded px-2 py-1 bg-white"
                                  />
                                </label>
                                <button
                                  type="button"
                                  disabled={updatingId === d.id}
                                  onClick={() => void updateDeliverable(d, 'partially_completed')}
                                  className="rounded-lg border border-[#e6c280] bg-[#fffaf0] text-[#986019] px-3 py-1.5 text-xs font-bold cursor-pointer"
                                >
                                  Save partial
                                </button>
                                <button
                                  type="button"
                                  disabled={updatingId === d.id}
                                  onClick={() => void updateDeliverable(d, 'blocked')}
                                  className="rounded-lg border border-[#f2c9c9] bg-[#fff5f5] text-[#b34848] px-3 py-1.5 text-xs font-bold cursor-pointer"
                                >
                                  <AlertTriangle className="inline w-3.5 h-3.5 mr-1" />
                                  Report blocked
                                </button>
                                <button
                                  type="button"
                                  disabled={updatingId === d.id}
                                  onClick={() => void updateDeliverable(d, 'not_completed')}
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
                        Reported score: <b className="tabular-nums">{activeReportForDate.reportedScore}%</b> · Approved score:{' '}
                        <b className="tabular-nums">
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
                        <span className="text-xs text-[#647168] tabular-nums">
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
                          <span className="text-[#718078] shrink-0 tabular-nums">{d.dueDate}</span>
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
                          <p className="text-[11px] text-[#647168] mt-1 tabular-nums">
                            Approved Avg: {a.avgDailyApprovedScore}% · Completion: {a.deliverableCompletionRate}%
                          </p>
                          {a.managerNotes && <p className="text-[11px] text-[#33453a] mt-1">{a.managerNotes}</p>}
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              </div>
            </div>
          )}

          {/* 4. ASSIGNED WORKSPACES TAB */}
          {activeTab === 'workspaces' && (
            <section className="bg-white border border-[#e6ece8] rounded-xl p-5 space-y-4">
              <div>
                <h2 className="text-sm font-bold text-[#15221b]">My Assigned Workspaces & Modules ({assignments.length})</h2>
                <p className="text-[11px] text-[#718078]">
                  Only active, authorized modules assigned to your role appear here. Access changes take effect immediately.
                </p>
              </div>
              {assignments.length === 0 ? (
                <div className="rounded-lg border border-dashed border-[#dfe7e1] p-8 text-center text-xs text-[#718078]">
                  You do not have any active module assignments yet. Ask your workspace administrator to grant access from Business Intelligence → Staff & Teams → Workspace Access.
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {assignments.map((a) => {
                    const meta = moduleCatalog.find((m) => m.key === a.moduleKey);
                    return (
                      <div key={a.id} className="rounded-xl border border-[#e6ece8] bg-[#fafcfb] p-4 space-y-3">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <h3 className="text-sm font-bold text-[#15221b]">
                              {meta?.label || MODULE_LABELS[a.moduleKey] || a.moduleKey}
                            </h3>
                            <p className="text-[11px] text-[#718078] mt-0.5">
                              {meta?.description || 'Assigned workspace module.'}
                            </p>
                          </div>
                          <StatusLabel label={a.accessLevel} tone="success" />
                        </div>
                        <div className="text-[11px] text-[#52635a] space-y-1">
                          <div>
                            <b>Scope:</b> {a.projectName ? `Project · ${a.projectName}` : `Workspace · ${activeOrganization?.name || 'Active workspace'}`}
                          </div>
                          <div>
                            <b>Allowed actions:</b> {a.capabilities.map((c) => c.replace(/_/g, ' ')).join(', ')}
                          </div>
                          {a.expiresAt && (
                            <div className="tabular-nums">
                              <b>Access expires:</b> {new Date(a.expiresAt).toLocaleDateString()}
                            </div>
                          )}
                          {a.notes && (
                            <div>
                              <b>Note:</b> {a.notes}
                            </div>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => openAssignedModule(a.moduleKey)}
                          className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#16834b] hover:bg-[#116d3e] text-white px-3.5 py-2 text-xs font-bold cursor-pointer"
                        >
                          Open {meta?.label || MODULE_LABELS[a.moduleKey] || a.moduleKey}
                          <ArrowUpRight className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          )}

          {/* 5. MY PROFILE TAB */}
          {activeTab === 'profile' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <section className="bg-white border border-[#e6ece8] rounded-xl p-5 space-y-3 text-xs">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-[#16834b]" />
                  <h2 className="text-sm font-bold text-[#15221b]">Workspace Role & Account</h2>
                </div>
                <p className="text-[11px] text-[#718078]">
                  Role assignments, employment status, and workspace targets are managed by your administrator.
                </p>
                <div className="grid grid-cols-2 gap-3 pt-2">
                  <div>
                    <div className="text-[10px] uppercase text-[#718078] font-bold">Full name</div>
                    <div className="font-semibold text-[#15221b] mt-0.5">{staff.fullName}</div>
                  </div>
                  <div>
                    <div className="text-[10px] uppercase text-[#718078] font-bold">Work email</div>
                    <div className="font-semibold text-[#15221b] mt-0.5 break-all">{staff.email}</div>
                  </div>
                  <div>
                    <div className="text-[10px] uppercase text-[#718078] font-bold">Job title</div>
                    <div className="font-semibold text-[#15221b] mt-0.5">{staff.jobTitle}</div>
                  </div>
                  <div>
                    <div className="text-[10px] uppercase text-[#718078] font-bold">Department</div>
                    <div className="font-semibold text-[#15221b] mt-0.5">{staff.department}</div>
                  </div>
                  <div>
                    <div className="text-[10px] uppercase text-[#718078] font-bold">Daily target</div>
                    <div className="font-semibold text-[#15221b] tabular-nums mt-0.5">{staff.dailySuccessThreshold}%</div>
                  </div>
                  <div>
                    <div className="text-[10px] uppercase text-[#718078] font-bold">Account status</div>
                    <div className="mt-0.5">
                      <StatusLabel label={staff.employmentStatus} tone={staff.employmentStatus === 'active' ? 'success' : 'warning'} />
                    </div>
                  </div>
                </div>
              </section>

              <section className="bg-white border border-[#e6ece8] rounded-xl p-5">
                <h2 className="text-sm font-bold text-[#15221b] mb-3">Personal Preferences</h2>
                <form onSubmit={saveProfile} className="space-y-3 text-xs">
                  <label className="block font-semibold text-[#52635a]">
                    Phone number
                    <input
                      value={phoneDraft}
                      onChange={(e) => setPhoneDraft(e.target.value)}
                      placeholder="+234 ..."
                      className="block w-full mt-1 border border-[#dfe7e1] rounded-lg px-3 py-2 bg-white font-normal"
                    />
                  </label>
                  <label className="block font-semibold text-[#52635a]">
                    Time zone
                    <input
                      value={timezoneDraft}
                      onChange={(e) => setTimezoneDraft(e.target.value)}
                      className="block w-full mt-1 border border-[#dfe7e1] rounded-lg px-3 py-2 bg-white font-normal"
                    />
                  </label>
                  <label className="block font-semibold text-[#52635a]">
                    Short bio / role focus
                    <textarea
                      rows={2}
                      value={bioDraft}
                      onChange={(e) => setBioDraft(e.target.value)}
                      className="block w-full mt-1 border border-[#dfe7e1] rounded-lg px-3 py-2 bg-white font-normal"
                    />
                  </label>
                  <div className="space-y-1.5 pt-1">
                    <div className="font-semibold text-[#52635a]">Notifications</div>
                    {[
                      { label: 'Task assignments & comments', val: notifTasks, set: setNotifTasks },
                      { label: 'Daily deliverable reminders', val: notifDeliverables, set: setNotifDeliverables },
                      { label: 'Manager review feedback', val: notifReviews, set: setNotifReviews },
                    ].map((item) => (
                      <label key={item.label} className="flex items-center gap-2 font-normal text-[#33453a] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={item.val}
                          onChange={(e) => item.set(e.target.checked)}
                        />
                        {item.label}
                      </label>
                    ))}
                  </div>
                  <button
                    type="submit"
                    disabled={savingProfile}
                    className="rounded-lg bg-[#16834b] hover:bg-[#116d3e] text-white px-4 py-2 text-xs font-bold cursor-pointer disabled:opacity-50"
                  >
                    {savingProfile ? 'Saving…' : 'Save preferences'}
                  </button>
                </form>
              </section>
            </div>
          )}
        </>
      )}
    </div>
  );
};
