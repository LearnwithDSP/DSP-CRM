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
} from 'lucide-react';
import { apiRequest } from '../../services/apiClient';
import type { StaffAccessInvitationSummary, StaffProfileRecord } from '../../types/dspSmart';
import { ModalShell, StatusLabel } from '../../components/ui/DataPrimitives';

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
  const [directStaff, setDirectStaff] = useState<StaffProfileRecord[] | null>(null);
  const [staffLoading, setStaffLoading] = useState(false);
  const [staffLoadError, setStaffLoadError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'invited' | 'deactivated'>('all');
  const [candidates, setCandidates] = useState<StaffReconcileCandidate[]>([]);
  const [reconciling, setReconciling] = useState(false);

  const [createOpen, setCreateOpen] = useState(false);
  const [assignTarget, setAssignTarget] = useState<StaffProfileRecord | null>(null);
  const [assignGoalId, setAssignGoalId] = useState(goals[0]?.id || '');
  const [assignRole, setAssignRole] = useState<'owner' | 'contributor' | 'reviewer'>('contributor');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [linkTarget, setLinkTarget] = useState<StaffProfileRecord | null>(null);
  const [linkLoading, setLinkLoading] = useState(false);
  const [linkSummary, setLinkSummary] = useState<StaffAccessInvitationSummary | null>(null);
  const [generatedUrl, setGeneratedUrl] = useState<string | null>(null);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [linkError, setLinkError] = useState<string | null>(null);

  const loadDirectory = useCallback(async () => {
    if (!orgId) return;
    setStaffLoading(true);
    setStaffLoadError(null);
    try {
      const [rows, candidateRes] = await Promise.all([
        apiRequest<StaffProfileRecord[]>('/api/bi/staff', {
          headers: { 'X-Organization-Id': orgId },
        }),
        canManageStaff
          ? apiRequest<{ candidates: StaffReconcileCandidate[] }>(
              '/api/bi/staff/reconcile/candidates',
              { headers: { 'X-Organization-Id': orgId } }
            ).catch(() => ({ candidates: [] }))
          : Promise.resolve({ candidates: [] }),
      ]);
      setDirectStaff(Array.isArray(rows) ? rows : []);
      setCandidates(Array.isArray(candidateRes?.candidates) ? candidateRes.candidates : []);
    } catch (err: any) {
      setStaffLoadError(err?.message || 'Unable to load workspace staff directory.');
    } finally {
      setStaffLoading(false);
    }
  }, [orgId, canManageStaff]);

  useEffect(() => {
    setDirectStaff(null);
    setCandidates([]);
    void loadDirectory();
  }, [loadDirectory]);

  const effectiveStaff = directStaff !== null ? directStaff : staff;

  const statusCounts = useMemo(() => {
    const counts = { all: effectiveStaff.length, active: 0, invited: 0, deactivated: 0 };
    for (const s of effectiveStaff) {
      if (s.employmentStatus === 'deactivated') counts.deactivated += 1;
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
    if (statusFilter === 'invited') {
      return effectiveStaff.filter((s) => s.employmentStatus === 'invited');
    }
    return effectiveStaff.filter(
      (s) => s.employmentStatus !== 'deactivated' && s.employmentStatus !== 'invited'
    );
  }, [effectiveStaff, statusFilter]);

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

  const handleToggleStatus = async (member: StaffProfileRecord) => {
    const nextStatus = member.employmentStatus === 'deactivated' ? 'active' : 'deactivated';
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
          : `${member.fullName} reactivated.`
      );
    } catch (err: any) {
      onNotify(err?.message || 'Failed to update staff status.');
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

  const openAccessLinkModal = async (member: StaffProfileRecord) => {
    setLinkTarget(member);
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
                            : m.employmentStatus === 'invited'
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
                            Assign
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
                          <button
                            type="button"
                            onClick={() => handleToggleStatus(m)}
                            className="px-2 py-1 rounded border border-[#dfe7e1] hover:bg-[#f7faf8] text-[11px] font-semibold cursor-pointer"
                          >
                            {m.employmentStatus === 'deactivated' ? (
                              <>
                                <UserCheck className="inline w-3 h-3 mr-1" />
                                Activate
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
                disabled={linkLoading || linkTarget?.employmentStatus === 'deactivated'}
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
    </div>
  );
};
