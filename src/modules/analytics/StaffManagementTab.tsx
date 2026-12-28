import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  UserPlus,
  KeyRound,
  UserCheck,
  UserX,
  Target,
  Link2,
  Copy,
  RotateCcw,
  Ban,
  Check,
  RefreshCw,
  AlertCircle,
  Briefcase,
  PauseCircle,
  ClipboardPlus,
  CheckCircle2,
  XCircle,
  Mail,
} from 'lucide-react';
import { apiRequest } from '../../services/apiClient';
import { useApp } from '../../contexts/AppContext';
import { getComingSoonSections } from '../../utils/sectionAvailability';
import type {
  StaffAccessInvitationSummary,
  StaffModuleKey,
  StaffPortalTask,
  StaffProfileRecord,
  StaffProjectSummary,
} from '../../types/dspSmart';
import { ModalShell, StatusLabel } from '../../components/ui/DataPrimitives';
import { StaffWorkspaceAccessModal } from './StaffWorkspaceAccessModal';

interface StaffInvitationRequestRow {
  id: string;
  staff_id?: string | null;
  requested_email: string;
  reason?: string | null;
  created_at: string;
}

const TASK_MODULE_OPTIONS: Array<{ key: StaffModuleKey; label: string }> = [
  { key: 'content', label: 'Content Studio' },
  { key: 'crm', label: 'CRM & Pipeline' },
  { key: 'engagement', label: 'Lead Engagement' },
  { key: 'marketing', label: 'Marketing Campaigns' },
  { key: 'ads', label: 'Advertising' },
  { key: 'inbox', label: 'Unified Inbox' },
  { key: 'automation', label: 'Automations' },
  { key: 'reports', label: 'Reports & Analytics' },
  { key: 'intelligence', label: 'Business Intelligence' },
  { key: 'programmatic', label: 'DSP Command Desk' },
  { key: 'finance', label: 'Media Finance' },
  { key: 'contracts', label: 'Contracts & Invoices' },
];

interface StaffReconcileCandidate {
  kind: 'link_existing_staff' | 'create_from_member';
  userId: string;
  staffId?: string;
  email: string;
  fullName: string;
  orgRoleKey: string;
  mappedStaffRoleKey: string;
}

interface StaffManagementTabProps {
  orgId: string;
  staff: StaffProfileRecord[];
  goals: Array<{ id: string; title: string }>;
  canManageStaff: boolean;
  summaryLoading?: boolean;
  summaryError?: string | null;
  onRefresh: () => Promise<void>;
  onNotify: (msg: string) => void;
}

export const StaffManagementTab: React.FC<StaffManagementTabProps> = ({
  orgId,
  staff,
  goals,
  canManageStaff,
  summaryLoading = false,
  summaryError = null,
  onRefresh,
  onNotify,
}) => {
  const { workspace } = useApp();
  const comingSoonSections = useMemo(() => getComingSoonSections(workspace), [workspace]);
  const availableTaskModuleOptions = useMemo(
    () => TASK_MODULE_OPTIONS.filter((module) => !comingSoonSections.has(module.key as any)),
    [comingSoonSections]
  );
  const [directStaff, setDirectStaff] = useState<StaffProfileRecord[] | null>(null);
  const [staffLoading, setStaffLoading] = useState(false);
  const [staffLoadError, setStaffLoadError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'invited' | 'suspended' | 'deactivated'>('all');
  const [candidates, setCandidates] = useState<StaffReconcileCandidate[]>([]);
  const [reconciling, setReconciling] = useState(false);

  const [inviteRequests, setInviteRequests] = useState<StaffInvitationRequestRow[]>([]);
  const [projects, setProjects] = useState<StaffProjectSummary[]>([]);
  const [staffTasks, setStaffTasks] = useState<StaffPortalTask[]>([]);
  const [accessTarget, setAccessTarget] = useState<StaffProfileRecord | null>(null);
  const [taskTarget, setTaskTarget] = useState<StaffProfileRecord | null>(null);
  const [taskForm, setTaskForm] = useState({
    title: '',
    description: '',
    moduleKey: '' as '' | StaffModuleKey,
    projectId: '',
    priority: 'medium' as 'low' | 'medium' | 'high' | 'urgent',
    dueDate: '',
  });
  const [reviewingTaskId, setReviewingTaskId] = useState<string | null>(null);
  const [reviewFeedback, setReviewFeedback] = useState<Record<string, string>>({});

  const [createOpen, setCreateOpen] = useState(false);
  const [assignTarget, setAssignTarget] = useState<StaffProfileRecord | null>(null);
  const [assignGoalId, setAssignGoalId] = useState(goals[0]?.id || '');
  const [assignRole, setAssignRole] = useState<'owner' | 'contributor' | 'reviewer'>('contributor');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [linkTarget, setLinkTarget] = useState<StaffProfileRecord | null>(null);
  const [linkRequestIdToFulfill, setLinkRequestIdToFulfill] = useState<string | null>(null);
  const [linkLoading, setLinkLoading] = useState(false);
  const [linkSummary, setLinkSummary] = useState<StaffAccessInvitationSummary | null>(null);
  const [generatedUrl, setGeneratedUrl] = useState<string | null>(null);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [linkError, setLinkError] = useState<string | null>(null);

  const loadDirectory = useCallback(async () => {
    if (!orgId) return;
    setStaffLoading(true);
    setStaffLoadError(null);
    const headers = { 'X-Organization-Id': orgId };
    try {
      const [rows, candidateRes, requestRes, projRes, taskRes] = await Promise.all([
        apiRequest<StaffProfileRecord[]>('/api/bi/staff', { headers }),
        canManageStaff
          ? apiRequest<{ candidates: StaffReconcileCandidate[] }>(
              '/api/bi/staff/reconcile/candidates',
              { headers }
            ).catch(() => ({ candidates: [] }))
          : Promise.resolve({ candidates: [] }),
        canManageStaff
          ? apiRequest<{ requests: StaffInvitationRequestRow[] }>(
              '/api/bi/staff-invitation-requests',
              { headers }
            ).catch(() => ({ requests: [] }))
          : Promise.resolve({ requests: [] }),
        canManageStaff
          ? apiRequest<{ projects: StaffProjectSummary[] }>('/api/bi/projects', { headers }).catch(
              () => ({ projects: [] })
            )
          : Promise.resolve({ projects: [] }),
        canManageStaff
          ? apiRequest<{ tasks: StaffPortalTask[] }>('/api/bi/staff-tasks', { headers }).catch(
              () => ({ tasks: [] })
            )
          : Promise.resolve({ tasks: [] }),
      ]);
      setDirectStaff(Array.isArray(rows) ? rows : []);
      setCandidates(Array.isArray(candidateRes?.candidates) ? candidateRes.candidates : []);
      setInviteRequests(Array.isArray(requestRes?.requests) ? requestRes.requests : []);
      setProjects(Array.isArray(projRes?.projects) ? projRes.projects : []);
      setStaffTasks(Array.isArray(taskRes?.tasks) ? taskRes.tasks : []);
    } catch (err: any) {
      setStaffLoadError(err?.message || 'Unable to load workspace staff directory.');
    } finally {
      setStaffLoading(false);
    }
  }, [orgId, canManageStaff]);

  useEffect(() => {
    setDirectStaff(null);
    setCandidates([]);
    setInviteRequests([]);
    setStaffTasks([]);
    void loadDirectory();
  }, [loadDirectory]);

  const effectiveStaff = directStaff !== null ? directStaff : staff;

  const statusCounts = useMemo(() => {
    const counts = { all: effectiveStaff.length, active: 0, invited: 0, suspended: 0, deactivated: 0 };
    for (const s of effectiveStaff) {
      if (s.employmentStatus === 'deactivated') counts.deactivated += 1;
      else if (s.employmentStatus === 'suspended') counts.suspended += 1;
      else if (s.employmentStatus === 'invited') counts.invited += 1;
      else counts.active += 1;
    }
    return counts;
  }, [effectiveStaff]);

  const visibleStaff = useMemo(() => {
    if (statusFilter === 'all') return effectiveStaff;
    if (statusFilter === 'deactivated') {
      return effectiveStaff.filter((s) => s.employmentStatus === 'deactivated');
    }
    if (statusFilter === 'suspended') {
      return effectiveStaff.filter((s) => s.employmentStatus === 'suspended');
    }
    if (statusFilter === 'invited') {
      return effectiveStaff.filter((s) => s.employmentStatus === 'invited');
    }
    return effectiveStaff.filter(
      (s) =>
        s.employmentStatus !== 'deactivated' &&
        s.employmentStatus !== 'suspended' &&
        s.employmentStatus !== 'invited'
    );
  }, [effectiveStaff, statusFilter]);

  const submittedTasks = useMemo(
    () =>
      staffTasks.filter(
        (t) =>
          t.reviewStatus === 'pending_review' ||
          t.reviewStatus === 'submitted_for_review' ||
          t.status === 'ready_for_review'
      ),
    [staffTasks]
  );

  const staffNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of effectiveStaff) map.set(s.id, s.fullName);
    return map;
  }, [effectiveStaff]);

  const refreshAll = useCallback(async () => {
    await Promise.all([loadDirectory(), onRefresh()]);
  }, [loadDirectory, onRefresh]);

  const handleReconcileStaff = async () => {
    if (!canManageStaff) return;
    setReconciling(true);
    setStaffLoadError(null);
    try {
      const res = await apiRequest<{
        linkedCount: number;
        createdCount: number;
        totalReconciled: number;
        staff: StaffProfileRecord[];
      }>('/api/bi/staff/reconcile', {
        method: 'POST',
        headers: { 'X-Organization-Id': orgId },
        body: JSON.stringify({ organizationId: orgId }),
      });
      setDirectStaff(Array.isArray(res.staff) ? res.staff : []);
      setCandidates([]);
      await onRefresh();
      onNotify(
        `Staff directory synchronized: linked ${res.linkedCount}, enrolled ${res.createdCount} active workspace user(s).`
      );
    } catch (err: any) {
      setStaffLoadError(err?.message || 'Unable to synchronize workspace staff members.');
    } finally {
      setReconciling(false);
    }
  };

  const [form, setForm] = useState({
    firstName: '',
    lastName: '',
    username: '',
    email: '',
    phone: '',
    department: 'Growth & Operations',
    jobTitle: '',
    roleKey: 'client_staff' as StaffProfileRecord['roleKey'],
    managerStaffId: '',
    dailySuccessThreshold: 85,
    initialPassword: '',
  });

  const handleCreateStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManageStaff) return;
    setSaving(true);
    setError(null);
    try {
      await apiRequest('/api/bi/staff', {
        method: 'POST',
        headers: { 'X-Organization-Id': orgId },
        body: JSON.stringify({
          organizationId: orgId,
          ...form,
          managerStaffId: form.managerStaffId || null,
          initialPassword: form.initialPassword.trim() || undefined,
        }),
      });
      setCreateOpen(false);
      setForm({
        firstName: '',
        lastName: '',
        username: '',
        email: '',
        phone: '',
        department: 'Growth & Operations',
        jobTitle: '',
        roleKey: 'client_staff',
        managerStaffId: '',
        dailySuccessThreshold: 85,
        initialPassword: '',
      });
      await refreshAll();
      onNotify('Staff member created and provisioned securely.');
    } catch (err: any) {
      setError(err?.message || 'Could not create staff account.');
    } finally {
      setSaving(false);
    }
  };

  const handleSetStatus = async (
    member: StaffProfileRecord,
    nextStatus: 'active' | 'suspended' | 'deactivated'
  ) => {
    try {
      await apiRequest(`/api/bi/staff/${member.id}`, {
        method: 'PATCH',
        headers: { 'X-Organization-Id': orgId },
        body: JSON.stringify({ organizationId: orgId, employmentStatus: nextStatus }),
      });
      await refreshAll();
      onNotify(
        nextStatus === 'deactivated'
          ? `${member.fullName} deactivated.`
          : nextStatus === 'suspended'
          ? `${member.fullName} suspended — access blocked immediately.`
          : `${member.fullName} reactivated.`
      );
    } catch (err: any) {
      onNotify(err?.message || 'Failed to update staff status.');
    }
  };

  const handleToggleStatus = (member: StaffProfileRecord) => {
    const nextStatus =
      member.employmentStatus === 'deactivated' || member.employmentStatus === 'suspended'
        ? 'active'
        : 'deactivated';
    void handleSetStatus(member, nextStatus);
  };

  const handleDismissInviteRequest = async (
    requestId: string,
    status: 'fulfilled' | 'dismissed' = 'dismissed'
  ) => {
    try {
      await apiRequest(`/api/bi/staff-invitation-requests/${requestId}`, {
        method: 'PATCH',
        headers: { 'X-Organization-Id': orgId },
        body: JSON.stringify({ status }),
      });
      setInviteRequests((prev) => prev.filter((r) => r.id !== requestId));
      onNotify(status === 'fulfilled' ? 'Access link request marked fulfilled.' : 'Request dismissed.');
    } catch (err: any) {
      onNotify(err?.message || 'Could not update request.');
    }
  };

  const handleAssignTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!taskTarget || !taskForm.title.trim()) return;
    setSaving(true);
    try {
      await apiRequest('/api/bi/staff-tasks', {
        method: 'POST',
        headers: { 'X-Organization-Id': orgId },
        body: JSON.stringify({
          assignedStaffId: taskTarget.id,
          title: taskForm.title.trim(),
          description: taskForm.description.trim(),
          moduleKey: taskForm.moduleKey || undefined,
          projectId: taskForm.projectId || undefined,
          priority: taskForm.priority,
          dueDate: taskForm.dueDate || undefined,
        }),
      });
      const targetName = taskTarget.fullName;
      setTaskTarget(null);
      setTaskForm({
        title: '',
        description: '',
        moduleKey: '',
        projectId: '',
        priority: 'medium',
        dueDate: '',
      });
      await loadDirectory();
      onNotify(`Task assigned to ${targetName}.`);
    } catch (err: any) {
      onNotify(err?.message || 'Could not assign task.');
    } finally {
      setSaving(false);
    }
  };

  const handleReviewTask = async (
    taskId: string,
    decision: 'approved' | 'changes_requested' | 'rejected'
  ) => {
    setReviewingTaskId(taskId);
    try {
      await apiRequest(`/api/bi/staff-tasks/${taskId}/review`, {
        method: 'POST',
        headers: { 'X-Organization-Id': orgId },
        body: JSON.stringify({
          decision,
          feedback: (reviewFeedback[taskId] || '').trim(),
        }),
      });
      setReviewFeedback((prev) => {
        const next = { ...prev };
        delete next[taskId];
        return next;
      });
      await loadDirectory();
      onNotify(`Task marked ${decision.replace(/_/g, ' ')}.`);
    } catch (err: any) {
      onNotify(err?.message || 'Could not submit review decision.');
    } finally {
      setReviewingTaskId(null);
    }
  };

  const handlePasswordReset = async (member: StaffProfileRecord) => {
    try {
      await apiRequest(`/api/bi/staff/${member.id}/password-reset`, {
        method: 'POST',
        headers: { 'X-Organization-Id': orgId },
        body: JSON.stringify({ organizationId: orgId }),
      });
      onNotify(`Password reset instructions triggered for ${member.email}.`);
    } catch (err: any) {
      onNotify(err?.message || 'Could not trigger password reset.');
    }
  };

  const handleAssignGoal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!assignTarget || !assignGoalId) return;
    setSaving(true);
    try {
      await apiRequest(`/api/bi/staff/${assignTarget.id}/assign`, {
        method: 'POST',
        headers: { 'X-Organization-Id': orgId },
        body: JSON.stringify({
          organizationId: orgId,
          goalId: assignGoalId,
          role: assignRole,
        }),
      });
      setAssignTarget(null);
      await onRefresh();
      onNotify(`Assigned ${assignTarget.fullName} to business goal.`);
    } catch (err: any) {
      onNotify(err?.message || 'Could not assign staff to goal.');
    } finally {
      setSaving(false);
    }
  };

  const openAccessLinkModal = async (member: StaffProfileRecord, requestId?: string) => {
    setLinkTarget(member);
    setLinkRequestIdToFulfill(requestId || null);
    setLinkSummary(null);
    setGeneratedUrl(null);
    setCopiedUrl(false);
    setLinkError(null);
    setLinkLoading(true);
    try {
      const res = await apiRequest<{ invitation: StaffAccessInvitationSummary | null }>(
        `/api/bi/staff/${member.id}/access-link`,
        { headers: { 'X-Organization-Id': orgId } }
      );
      setLinkSummary(res.invitation || null);
    } catch (err: any) {
      setLinkError(err?.message || 'Unable to inspect access link status.');
    } finally {
      setLinkLoading(false);
    }
  };

  const handleGenerateAccessLink = async () => {
    if (!linkTarget) return;
    setLinkLoading(true);
    setLinkError(null);
    setCopiedUrl(false);
    try {
      const res = await apiRequest<{
        invitation: StaffAccessInvitationSummary;
        inviteUrl: string;
        expiresAt: string;
      }>(`/api/bi/staff/${linkTarget.id}/access-link`, {
        method: 'POST',
        headers: { 'X-Organization-Id': orgId },
        body: JSON.stringify({ organizationId: orgId, expiresInHours: 72 }),
      });
      setLinkSummary(res.invitation);
      setGeneratedUrl(res.inviteUrl);
      if (linkRequestIdToFulfill) {
        await apiRequest(`/api/bi/staff-invitation-requests/${linkRequestIdToFulfill}`, {
          method: 'PATCH',
          headers: { 'X-Organization-Id': orgId },
          body: JSON.stringify({ status: 'fulfilled' }),
        }).catch(() => undefined);
        setInviteRequests((prev) => prev.filter((r) => r.id !== linkRequestIdToFulfill));
        setLinkRequestIdToFulfill(null);
      }
      await onRefresh();
      onNotify(`One-time access link generated for ${linkTarget.fullName}.`);
    } catch (err: any) {
      setLinkError(err?.message || 'Unable to generate access link.');
    } finally {
      setLinkLoading(false);
    }
  };

  const handleRevokeAccessLink = async () => {
    if (!linkTarget) return;
    setLinkLoading(true);
    setLinkError(null);
    try {
      await apiRequest(`/api/bi/staff/${linkTarget.id}/access-link/revoke`, {
        method: 'POST',
        headers: { 'X-Organization-Id': orgId },
        body: JSON.stringify({ organizationId: orgId }),
      });
      setGeneratedUrl(null);
      const res = await apiRequest<{ invitation: StaffAccessInvitationSummary | null }>(
        `/api/bi/staff/${linkTarget.id}/access-link`,
        { headers: { 'X-Organization-Id': orgId } }
      );
      setLinkSummary(res.invitation || null);
      await onRefresh();
      onNotify(`Pending access link revoked for ${linkTarget.fullName}.`);
    } catch (err: any) {
      setLinkError(err?.message || 'Unable to revoke access link.');
    } finally {
      setLinkLoading(false);
    }
  };

  const handleCopyInviteUrl = async () => {
    if (!generatedUrl) return;
    try {
      await navigator.clipboard.writeText(generatedUrl);
      setCopiedUrl(true);
      onNotify('Access link copied to clipboard.');
    } catch {
      onNotify('Copy failed — select and copy the link manually.');
    }
  };

  const displayError = staffLoadError || summaryError;
  const isLoading = (staffLoading || summaryLoading) && directStaff === null;

  return (
    <div className="space-y-4">
      <section className="bg-white border border-[#e6ece8] rounded-xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div>
            <h2 className="text-sm font-bold text-[#15221b]">
              Workspace Staff & Execution Roles ({statusCounts.active} Active · {effectiveStaff.length} Total)
            </h2>
            <p className="text-[11px] text-[#718078] mt-0.5">
              Staff accounts are provisioned through Supabase Auth inside this tenant only. Passwords are never stored in application tables.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void refreshAll()}
              disabled={staffLoading}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#dfe7e1] bg-white hover:bg-[#f7faf8] text-[#33453a] px-3 py-2 text-xs font-semibold disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${staffLoading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
            {canManageStaff && (
              <button
                type="button"
                onClick={() => setCreateOpen(true)}
                className="rounded-lg bg-[#16834b] hover:bg-[#116d3e] text-white px-3.5 py-2 text-xs font-bold cursor-pointer"
              >
                <UserPlus className="inline w-3.5 h-3.5 mr-1.5" />
                Add staff member
              </button>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 mb-4">
          {(
            [
              { id: 'all', label: `All (${statusCounts.all})` },
              { id: 'active', label: `Active (${statusCounts.active})` },
              { id: 'invited', label: `Invited (${statusCounts.invited})` },
              { id: 'suspended', label: `Suspended (${statusCounts.suspended})` },
              { id: 'deactivated', label: `Deactivated (${statusCounts.deactivated})` },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setStatusFilter(tab.id)}
              className={`rounded-lg px-3 py-1.5 text-[11px] font-semibold cursor-pointer ${
                statusFilter === tab.id
                  ? 'bg-[#10251a] text-white'
                  : 'bg-[#f7faf8] text-[#52635a] border border-[#e6ece8] hover:bg-[#eef5f0]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {canManageStaff && inviteRequests.length > 0 && (
          <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50/70 p-3.5 space-y-2.5">
            <div className="flex items-center gap-2 text-xs font-bold text-amber-900">
              <Mail className="w-4 h-4 shrink-0" />
              Pending Access Link Requests ({inviteRequests.length})
            </div>
            <div className="space-y-2">
              {inviteRequests.map((req) => {
                const matched = effectiveStaff.find(
                  (s) =>
                    (req.staff_id && s.id === req.staff_id) ||
                    s.email.toLowerCase() === String(req.requested_email || '').toLowerCase()
                );
                return (
                  <div
                    key={req.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200/80 bg-white px-3 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-[#15221b] truncate">
                        {matched ? `${matched.fullName} · ` : ''}
                        {req.requested_email}
                      </div>
                      <div className="text-[11px] text-[#718078]">
                        {req.reason ? `"${req.reason}" · ` : ''}
                        Requested {new Date(req.created_at).toLocaleString()}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {matched && (
                        <button
                          type="button"
                          onClick={() => void openAccessLinkModal(matched, req.id)}
                          className="rounded-lg bg-[#16834b] hover:bg-[#116d3e] text-white px-2.5 py-1.5 text-[11px] font-bold cursor-pointer"
                        >
                          Issue new link
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => void handleDismissInviteRequest(req.id, 'dismissed')}
                        className="rounded-lg border border-[#dfe7e1] bg-white hover:bg-[#f7faf8] text-[#52635a] px-2.5 py-1.5 text-[11px] font-semibold cursor-pointer"
                      >
                        Dismiss
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {canManageStaff && candidates.length > 0 && (
          <div className="mb-4 rounded-xl border border-[#dcebe1] bg-[#f5faf6] p-3.5 flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs text-[#15221b]">
              <div className="font-bold">
                {candidates.length} active workspace {candidates.length === 1 ? 'member' : 'members'} from Supabase Auth not yet listed in Active Staff
              </div>
              <p className="text-[11px] text-[#52635a] mt-0.5">
                {candidates
                  .slice(0, 3)
                  .map((c) => c.email)
                  .join(', ')}
                {candidates.length > 3 ? ` +${candidates.length - 3} more` : ''}
              </p>
            </div>
            <button
              type="button"
              disabled={reconciling}
              onClick={() => void handleReconcileStaff()}
              className="rounded-lg bg-[#16834b] hover:bg-[#116d3e] text-white px-3.5 py-2 text-xs font-bold disabled:opacity-50 cursor-pointer"
            >
              {reconciling ? 'Synchronizing…' : 'Sync active workspace members'}
            </button>
          </div>
        )}

        {displayError && (
          <div
            role="alert"
            className="mb-4 rounded-lg border border-[#f2c9c9] bg-[#fff5f5] p-3 flex flex-wrap items-center justify-between gap-2"
          >
            <div className="flex items-center gap-2 text-xs text-[#a13636]">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{displayError}</span>
            </div>
            <button
              type="button"
              onClick={() => void refreshAll()}
              className="text-xs font-bold text-[#16834b] hover:underline cursor-pointer"
            >
              Retry
            </button>
          </div>
        )}

        {isLoading ? (
          <div className="rounded-lg border border-[#eef2ef] p-6 text-center text-xs text-[#718078]">
            Loading workspace staff directory…
          </div>
        ) : visibleStaff.length === 0 && !displayError ? (
          <div className="rounded-lg border border-dashed border-[#dfe7e1] p-6 text-center text-xs text-[#718078]">
            {effectiveStaff.length === 0
              ? 'No staff profiles added yet in this workspace.'
              : `No ${statusFilter} staff profiles in this workspace.`}
          </div>
        ) : visibleStaff.length === 0 ? null : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[#eef2ef] text-[11px] text-[#718078]">
                  <th className="py-2.5 pr-3">Staff Member</th>
                  <th className="py-2.5 pr-3">Department / Role</th>
                  <th className="py-2.5 pr-3">Access Role</th>
                  <th className="py-2.5 pr-3">Daily Target</th>
                  <th className="py-2.5 pr-3">Account Status</th>
                  {canManageStaff && <th className="py-2.5 text-right">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#eef2ef]">
                {visibleStaff.map((m) => (
                  <tr key={m.id}>
                    <td className="py-3 pr-3">
                      <div className="font-bold text-[#15221b]">{m.fullName}</div>
                      <div className="text-[11px] text-[#718078]">
                        @{m.username} · {m.email}
                      </div>
                    </td>
                    <td className="py-3 pr-3">
                      <div className="text-[#15221b] font-medium">{m.jobTitle}</div>
                      <div className="text-[11px] text-[#718078]">{m.department}</div>
                    </td>
                    <td className="py-3 pr-3">
                      <StatusLabel
                        label={m.roleKey.replace('client_', '').toUpperCase()}
                        tone={m.roleKey === 'client_staff' ? 'neutral' : 'success'}
                      />
                    </td>
                    <td className="py-3 pr-3 font-bold tabular-nums text-[#15221b]">
                      {m.dailySuccessThreshold}%
                    </td>
                    <td className="py-3 pr-3">
                      <StatusLabel
                        label={`${m.employmentStatus} (${m.inviteStatus})`}
                        tone={
                          m.employmentStatus === 'deactivated'
                            ? 'danger'
                            : m.employmentStatus === 'invited' || m.employmentStatus === 'suspended'
                            ? 'warning'
                            : 'success'
                        }
                      />
                    </td>
                    {canManageStaff && (
                      <td className="py-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setAccessTarget(m)}
                            title="Manage module & project access and view activity log"
                            className="px-2 py-1 rounded border border-[#dcebe1] bg-white text-[#15221b] hover:bg-[#f5faf6] text-[11px] font-semibold cursor-pointer"
                          >
                            <Briefcase className="inline w-3 h-3 mr-1 text-[#16834b]" />
                            Workspace Access
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setTaskTarget(m);
                              setTaskForm({
                                title: '',
                                description: '',
                                moduleKey: '',
                                projectId: '',
                                priority: 'medium',
                                dueDate: '',
                              });
                            }}
                            title="Assign an execution task to this staff member"
                            className="px-2 py-1 rounded border border-[#dfe7e1] hover:bg-[#f7faf8] text-[11px] font-semibold cursor-pointer"
                          >
                            <ClipboardPlus className="inline w-3 h-3 mr-1" />
                            Assign Task
                          </button>
                          <button
                            type="button"
                            onClick={() => void openAccessLinkModal(m)}
                            title="Generate or manage unique staff onboarding link"
                            className="px-2 py-1 rounded border border-[#dcebe1] bg-[#f5faf6] text-[#16834b] hover:bg-[#eaf5ee] text-[11px] font-semibold cursor-pointer"
                          >
                            <Link2 className="inline w-3 h-3 mr-1" />
                            Access Link
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setAssignTarget(m);
                              setAssignGoalId(goals[0]?.id || '');
                            }}
                            title="Assign to Goal / OKR"
                            className="px-2 py-1 rounded border border-[#dfe7e1] hover:bg-[#f7faf8] text-[11px] font-semibold cursor-pointer"
                          >
                            <Target className="inline w-3 h-3 mr-1" />
                            Goal
                          </button>
                          <button
                            type="button"
                            onClick={() => handlePasswordReset(m)}
                            title="Send password reset"
                            className="px-2 py-1 rounded border border-[#dfe7e1] hover:bg-[#f7faf8] text-[11px] font-semibold cursor-pointer"
                          >
                            <KeyRound className="inline w-3 h-3 mr-1" />
                            Reset
                          </button>
                          {m.employmentStatus !== 'deactivated' &&
                            m.employmentStatus !== 'suspended' && (
                              <button
                                type="button"
                                onClick={() => void handleSetStatus(m, 'suspended')}
                                title="Temporarily suspend access immediately"
                                className="px-2 py-1 rounded border border-amber-200 bg-amber-50 hover:bg-amber-100 text-amber-800 text-[11px] font-semibold cursor-pointer"
                              >
                                <PauseCircle className="inline w-3 h-3 mr-1" />
                                Suspend
                              </button>
                            )}
                          <button
                            type="button"
                            onClick={() => handleToggleStatus(m)}
                            className="px-2 py-1 rounded border border-[#dfe7e1] hover:bg-[#f7faf8] text-[11px] font-semibold cursor-pointer"
                          >
                            {m.employmentStatus === 'deactivated' ||
                            m.employmentStatus === 'suspended' ? (
                              <>
                                <UserCheck className="inline w-3 h-3 mr-1" />
                                Reactivate
                              </>
                            ) : (
                              <>
                                <UserX className="inline w-3 h-3 mr-1" />
                                Deactivate
                              </>
                            )}
                          </button>
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {canManageStaff && submittedTasks.length > 0 && (
        <section className="bg-white border border-[#e6ece8] rounded-xl p-5">
          <div className="mb-3">
            <h3 className="text-sm font-bold text-[#15221b]">
              Submitted Tasks Awaiting Review ({submittedTasks.length})
            </h3>
            <p className="text-[11px] text-[#718078] mt-0.5">
              Review work submitted from staff execution portals with optional feedback.
            </p>
          </div>
          <div className="space-y-3">
            {submittedTasks.map((task) => {
              const assignee = task.assignedStaffId
                ? staffNameById.get(task.assignedStaffId) || 'Assigned staff'
                : 'Unassigned';
              return (
                <div
                  key={task.id}
                  className="rounded-lg border border-[#e6ece8] bg-[#fafcfb] p-3.5 space-y-2.5 text-xs"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="font-bold text-[#15221b]">{task.title}</div>
                      <div className="text-[11px] text-[#718078] mt-0.5">
                        {assignee}
                        {task.moduleKey ? ` · ${task.moduleKey}` : ''}
                        {task.projectName ? ` · ${task.projectName}` : ''}
                        {task.submittedAt
                          ? ` · Submitted ${new Date(task.submittedAt).toLocaleString()}`
                          : ''}
                      </div>
                    </div>
                    <StatusLabel label={task.status.replace(/_/g, ' ')} tone="warning" />
                  </div>
                  {task.staffNotes && (
                    <p className="text-[11px] text-[#33453a] bg-white border border-[#eef2ef] rounded-md p-2">
                      {task.staffNotes}
                    </p>
                  )}
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      value={reviewFeedback[task.id] || ''}
                      onChange={(e) =>
                        setReviewFeedback((prev) => ({ ...prev, [task.id]: e.target.value }))
                      }
                      placeholder="Optional review feedback…"
                      className="min-w-[200px] flex-1 rounded-lg border border-[#dfe7e1] bg-white px-2.5 py-1.5 text-xs"
                    />
                    <button
                      type="button"
                      disabled={reviewingTaskId === task.id}
                      onClick={() => void handleReviewTask(task.id, 'approved')}
                      className="inline-flex items-center gap-1 rounded-lg bg-[#16834b] hover:bg-[#116d3e] text-white px-3 py-1.5 text-[11px] font-bold disabled:opacity-50 cursor-pointer"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Approve
                    </button>
                    <button
                      type="button"
                      disabled={reviewingTaskId === task.id}
                      onClick={() => void handleReviewTask(task.id, 'changes_requested')}
                      className="inline-flex items-center gap-1 rounded-lg border border-amber-200 bg-amber-50 text-amber-800 px-3 py-1.5 text-[11px] font-semibold disabled:opacity-50 cursor-pointer"
                    >
                      Request changes
                    </button>
                    <button
                      type="button"
                      disabled={reviewingTaskId === task.id}
                      onClick={() => void handleReviewTask(task.id, 'rejected')}
                      className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 text-rose-800 px-3 py-1.5 text-[11px] font-semibold disabled:opacity-50 cursor-pointer"
                    >
                      <XCircle className="w-3.5 h-3.5" />
                      Reject
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      <ModalShell
        isOpen={createOpen}
        title="Add workspace staff member"
        subtitle="Creates a tenant-scoped staff profile and provisions a Supabase Auth user."
        onClose={() => setCreateOpen(false)}
      >
        <form onSubmit={handleCreateStaff} className="space-y-3">
          {error && <p className="text-xs text-[#b34848]">{error}</p>}
          <div className="grid grid-cols-2 gap-3">
            <label className="text-xs font-semibold text-[#52635a]">
              First name
              <input
                required
                value={form.firstName}
                onChange={(e) => setForm({ ...form, firstName: e.target.value })}
                className="block w-full mt-1 border border-[#dfe7e1] rounded-lg p-2 text-xs"
              />
            </label>
            <label className="text-xs font-semibold text-[#52635a]">
              Last name
              <input
                required
                value={form.lastName}
                onChange={(e) => setForm({ ...form, lastName: e.target.value })}
                className="block w-full mt-1 border border-[#dfe7e1] rounded-lg p-2 text-xs"
              />
            </label>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <label className="text-xs font-semibold text-[#52635a]">
              Work email
              <input
                required
                type="email"
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
                className="block w-full mt-1 border border-[#dfe7e1] rounded-lg p-2 text-xs"
              />
            </label>
            <label className="text-xs font-semibold text-[#52635a]">
              Username
              <input
                required
                value={form.username}
                onChange={(e) => setForm({ ...form, username: e.target.value })}
                placeholder="ada.okafor"
                className="block w-full mt-1 border border-[#dfe7e1] rounded-lg p-2 text-xs"
              />
            </label>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <label className="text-xs font-semibold text-[#52635a]">
              Department
              <input
                required
                value={form.department}
                onChange={(e) => setForm({ ...form, department: e.target.value })}
                className="block w-full mt-1 border border-[#dfe7e1] rounded-lg p-2 text-xs"
              />
            </label>
            <label className="text-xs font-semibold text-[#52635a]">
              Job title
              <input
                required
                value={form.jobTitle}
                onChange={(e) => setForm({ ...form, jobTitle: e.target.value })}
                placeholder="Growth Specialist"
                className="block w-full mt-1 border border-[#dfe7e1] rounded-lg p-2 text-xs"
              />
            </label>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <label className="text-xs font-semibold text-[#52635a]">
              Role
              <select
                value={form.roleKey}
                onChange={(e) => setForm({ ...form, roleKey: e.target.value as any })}
                className="block w-full mt-1 border border-[#dfe7e1] rounded-lg p-2 text-xs bg-white"
              >
                <option value="client_staff">Staff</option>
                <option value="client_manager">Manager</option>
                <option value="client_admin">Admin</option>
                <option value="client_owner">Owner</option>
              </select>
            </label>
            <label className="text-xs font-semibold text-[#52635a]">
              Manager
              <select
                value={form.managerStaffId}
                onChange={(e) => setForm({ ...form, managerStaffId: e.target.value })}
                className="block w-full mt-1 border border-[#dfe7e1] rounded-lg p-2 text-xs bg-white"
              >
                <option value="">None</option>
                {staff.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.fullName}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-xs font-semibold text-[#52635a]">
              Daily target (%)
              <input
                type="number"
                min={1}
                max={100}
                value={form.dailySuccessThreshold}
                onChange={(e) =>
                  setForm({ ...form, dailySuccessThreshold: Number(e.target.value) })
                }
                className="block w-full mt-1 border border-[#dfe7e1] rounded-lg p-2 text-xs"
              />
            </label>
          </div>
          <label className="text-xs font-semibold text-[#52635a] block">
            Optional temporary initial password (leave blank to send email invite)
            <input
              type="password"
              minLength={8}
              value={form.initialPassword}
              onChange={(e) => setForm({ ...form, initialPassword: e.target.value })}
              placeholder="Optional min 8 chars (passed directly to Supabase Auth)"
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
              {saving ? 'Provisioning…' : 'Create staff account'}
            </button>
          </div>
        </form>
      </ModalShell>

      <ModalShell
        isOpen={Boolean(assignTarget)}
        title={`Assign ${assignTarget?.fullName || 'staff'} to business goal`}
        onClose={() => setAssignTarget(null)}
      >
        <form onSubmit={handleAssignGoal} className="space-y-3">
          <label className="text-xs font-semibold text-[#52635a] block">
            Business goal
            <select
              required
              value={assignGoalId}
              onChange={(e) => setAssignGoalId(e.target.value)}
              className="block w-full mt-1 border border-[#dfe7e1] rounded-lg p-2 text-xs bg-white"
            >
              {goals.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.title}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs font-semibold text-[#52635a] block">
            Assignment role
            <select
              value={assignRole}
              onChange={(e) => setAssignRole(e.target.value as any)}
              className="block w-full mt-1 border border-[#dfe7e1] rounded-lg p-2 text-xs bg-white"
            >
              <option value="contributor">Contributor</option>
              <option value="owner">Goal / KR Owner</option>
              <option value="reviewer">Reviewer</option>
            </select>
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setAssignTarget(null)}
              className="rounded-lg border border-[#dfe7e1] px-4 py-2 text-xs font-semibold"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-lg bg-[#16834b] text-white px-4 py-2 text-xs font-bold"
            >
              Confirm assignment
            </button>
          </div>
        </form>
      </ModalShell>

      <ModalShell
        isOpen={Boolean(linkTarget)}
        title={`Staff Access Link · ${linkTarget?.fullName || ''}`}
        subtitle="Generate a single-use, time-limited onboarding link for this staff member's Execution Portal."
        onClose={() => {
          setLinkTarget(null);
          setGeneratedUrl(null);
          setLinkError(null);
        }}
      >
        <div className="space-y-3 text-xs">
          {linkError && (
            <p role="alert" className="rounded-lg border border-[#f2c9c9] bg-[#fff5f5] p-2.5 text-[#b34848]">
              {linkError}
            </p>
          )}

          {linkLoading && !linkSummary && !generatedUrl ? (
            <p className="text-[#718078]">Checking access link status…</p>
          ) : (
            <div className="rounded-lg border border-[#e6ece8] bg-[#fafcfb] p-3 space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-[#52635a]">Latest link status</span>
                <StatusLabel
                  label={linkSummary ? linkSummary.status : 'none issued'}
                  tone={
                    linkSummary?.status === 'pending'
                      ? 'warning'
                      : linkSummary?.status === 'accepted'
                      ? 'success'
                      : linkSummary?.status === 'revoked' || linkSummary?.status === 'expired'
                      ? 'danger'
                      : 'neutral'
                  }
                />
              </div>
              {linkSummary?.expiresAt && (
                <div className="text-[11px] text-[#718078]">
                  Expires: {new Date(linkSummary.expiresAt).toLocaleString()}
                </div>
              )}
              {linkSummary?.acceptedAt && (
                <div className="text-[11px] text-[#16834b]">
                  Accepted: {new Date(linkSummary.acceptedAt).toLocaleString()}
                </div>
              )}
              {linkSummary?.revokedAt && (
                <div className="text-[11px] text-[#b34848]">
                  Revoked: {new Date(linkSummary.revokedAt).toLocaleString()}
                </div>
              )}
            </div>
          )}

          {generatedUrl && (
            <div className="rounded-lg border border-[#b7e2c7] bg-[#eefaf2] p-3 space-y-2">
              <div className="font-bold text-[#14532d]">
                Copy this one-time access link now
              </div>
              <p className="text-[11px] text-[#166534]">
                For security, the raw token is hashed in the database and will not be shown again once you close this dialog.
              </p>
              <div className="flex items-center gap-2">
                <input
                  readOnly
                  value={generatedUrl}
                  aria-label="One-time staff access URL"
                  className="min-w-0 flex-1 rounded-md border border-[#b7e2c7] bg-white px-2.5 py-2 text-[11px] font-mono text-[#15221b]"
                />
                <button
                  type="button"
                  onClick={() => void handleCopyInviteUrl()}
                  className="shrink-0 inline-flex items-center gap-1 rounded-md bg-[#16834b] text-white px-3 py-2 text-[11px] font-bold cursor-pointer"
                >
                  {copiedUrl ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  {copiedUrl ? 'Copied' : 'Copy'}
                </button>
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#eef2ef]">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={
                  linkLoading ||
                  linkTarget?.employmentStatus === 'deactivated' ||
                  linkTarget?.employmentStatus === 'suspended'
                }
                onClick={() => void handleGenerateAccessLink()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#16834b] hover:bg-[#116d3e] text-white px-3.5 py-2 text-xs font-bold disabled:opacity-40 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                {linkSummary?.status === 'pending' ? 'Regenerate link' : 'Generate access link'}
              </button>
              {linkSummary?.status === 'pending' && (
                <button
                  type="button"
                  disabled={linkLoading}
                  onClick={() => void handleRevokeAccessLink()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#f2c9c9] bg-[#fff5f5] text-[#b34848] px-3 py-2 text-xs font-semibold disabled:opacity-40 cursor-pointer"
                >
                  <Ban className="w-3.5 h-3.5" />
                  Revoke active link
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={() => {
                setLinkTarget(null);
                setLinkRequestIdToFulfill(null);
                setGeneratedUrl(null);
                setLinkError(null);
              }}
              className="rounded-lg border border-[#dfe7e1] px-4 py-2 text-xs font-semibold cursor-pointer"
            >
              Close
            </button>
          </div>
        </div>
      </ModalShell>

      <ModalShell
        isOpen={Boolean(taskTarget)}
        title={`Assign task · ${taskTarget?.fullName || ''}`}
        subtitle="Creates a scoped execution task visible immediately in the staff member's portal."
        onClose={() => setTaskTarget(null)}
      >
        <form onSubmit={handleAssignTask} className="space-y-3 text-xs">
          <label className="block font-semibold text-[#52635a]">
            Task title
            <input
              required
              value={taskForm.title}
              onChange={(e) => setTaskForm({ ...taskForm, title: e.target.value })}
              placeholder="e.g. Draft 3 Q1 launch posts"
              className="block w-full mt-1 border border-[#dfe7e1] rounded-lg p-2 bg-white font-normal"
            />
          </label>
          <label className="block font-semibold text-[#52635a]">
            Instructions / description
            <textarea
              rows={3}
              value={taskForm.description}
              onChange={(e) => setTaskForm({ ...taskForm, description: e.target.value })}
              placeholder="Deliverable details, brand voice notes, or acceptance criteria…"
              className="block w-full mt-1 border border-[#dfe7e1] rounded-lg p-2 bg-white font-normal"
            />
          </label>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="block font-semibold text-[#52635a]">
              Linked module (optional)
              <select
                value={taskForm.moduleKey}
                onChange={(e) =>
                  setTaskForm({ ...taskForm, moduleKey: e.target.value as '' | StaffModuleKey })
                }
                className="block w-full mt-1 border border-[#dfe7e1] rounded-lg p-2 bg-white font-normal"
              >
                <option value="">General operations</option>
                {availableTaskModuleOptions.map((m) => (
                  <option key={m.key} value={m.key}>
                    {m.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="block font-semibold text-[#52635a]">
              Project (optional)
              <select
                value={taskForm.projectId}
                onChange={(e) => setTaskForm({ ...taskForm, projectId: e.target.value })}
                className="block w-full mt-1 border border-[#dfe7e1] rounded-lg p-2 bg-white font-normal"
              >
                <option value="">No project scope</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <label className="block font-semibold text-[#52635a]">
              Priority
              <select
                value={taskForm.priority}
                onChange={(e) =>
                  setTaskForm({
                    ...taskForm,
                    priority: e.target.value as 'low' | 'medium' | 'high' | 'urgent',
                  })
                }
                className="block w-full mt-1 border border-[#dfe7e1] rounded-lg p-2 bg-white font-normal"
              >
                <option value="low">Low</option>
                <option value="medium">Medium</option>
                <option value="high">High</option>
                <option value="urgent">Urgent</option>
              </select>
            </label>
            <label className="block font-semibold text-[#52635a]">
              Due date (optional)
              <input
                type="date"
                value={taskForm.dueDate}
                onChange={(e) => setTaskForm({ ...taskForm, dueDate: e.target.value })}
                className="block w-full mt-1 border border-[#dfe7e1] rounded-lg p-2 bg-white font-normal"
              />
            </label>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setTaskTarget(null)}
              className="rounded-lg border border-[#dfe7e1] px-4 py-2 font-semibold cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-lg bg-[#16834b] hover:bg-[#116d3e] text-white px-4 py-2 font-bold disabled:opacity-50 cursor-pointer"
            >
              {saving ? 'Assigning…' : 'Assign task'}
            </button>
          </div>
        </form>
      </ModalShell>

      <StaffWorkspaceAccessModal
        orgId={orgId}
        staff={accessTarget}
        onClose={() => setAccessTarget(null)}
        onNotify={(msg) => {
          onNotify(msg);
          void loadDirectory();
        }}
      />
    </div>
  );
};
