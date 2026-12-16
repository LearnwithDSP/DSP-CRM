import React, { useState } from 'react';
import { UserPlus, KeyRound, UserCheck, UserX, Target } from 'lucide-react';
import { apiRequest } from '../../services/apiClient';
import type { StaffProfileRecord } from '../../types/dspSmart';
import { ModalShell, StatusLabel } from '../../components/ui/DataPrimitives';

interface StaffManagementTabProps {
  orgId: string;
  staff: StaffProfileRecord[];
  goals: Array<{ id: string; title: string }>;
  canManageStaff: boolean;
  onRefresh: () => Promise<void>;
  onNotify: (msg: string) => void;
}

export const StaffManagementTab: React.FC<StaffManagementTabProps> = ({
  orgId,
  staff,
  goals,
  canManageStaff,
  onRefresh,
  onNotify,
}) => {
  const [createOpen, setCreateOpen] = useState(false);
  const [assignTarget, setAssignTarget] = useState<StaffProfileRecord | null>(null);
  const [assignGoalId, setAssignGoalId] = useState(goals[0]?.id || '');
  const [assignRole, setAssignRole] = useState<'owner' | 'contributor' | 'reviewer'>('contributor');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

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
      await onRefresh();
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
      await onRefresh();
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

  return (
    <div className="space-y-4">
      <section className="bg-white border border-[#e6ece8] rounded-xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div>
            <h2 className="text-sm font-bold text-[#15221b]">
              Workspace Staff & Execution Roles ({staff.length})
            </h2>
            <p className="text-[11px] text-[#718078] mt-0.5">
              Staff accounts are provisioned through Supabase Auth inside this tenant only. Passwords are never stored in application tables.
            </p>
          </div>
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

        {staff.length === 0 ? (
          <div className="rounded-lg border border-dashed border-[#dfe7e1] p-6 text-center text-xs text-[#718078]">
            No staff profiles added yet in this workspace.
          </div>
        ) : (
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
                {staff.map((m) => (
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
    </div>
  );
};
