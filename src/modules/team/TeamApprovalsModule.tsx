import React, { useState } from 'react';
import { Users, CheckCircle2, Clock, ShieldCheck, UserPlus, Copy, Check, Link2 } from 'lucide-react';
import { useApp } from '../../contexts/AppContext';
import { apiRequest } from '../../services/apiClient';
import { ModalShell, PageHeader, StatCard, StatusLabel } from '../../components/ui/DataPrimitives';
import { InlineQuotaNotice } from '../../components/billing/ContextualUpgradeBanner';
import { WorkspaceTeamsPanel } from './WorkspaceTeamsPanel';

export const TeamApprovalsModule: React.FC = () => {
  const {
    workspace,
    activeOrgId,
    hasPermission,
    openUpgradePrompt,
    refreshWorkspace,
    showToast,
  } = useApp();

  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteName, setInviteName] = useState('');
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<'client_admin' | 'client_manager' | 'client_staff'>('client_staff');
  const [inviting, setInviting] = useState(false);
  const [inviteUrl, setInviteUrl] = useState<string | null>(null);
  const [inviteExpiresAt, setInviteExpiresAt] = useState<string | null>(null);
  const [inviteCopied, setInviteCopied] = useState(false);

  const teamMembers = workspace?.teamMembers || [];
  const assignments = workspace?.agencyAssignments || [];
  const items = workspace?.tasksAndApprovals || [];
  const canApprove = hasPermission('approvals.review');
  const canManageTeam = hasPermission('team.manage');

  const pendingItems = items.filter((i) => i.status === 'pending');

  const handleUpdateStatus = async (
    id: string,
    status: 'approved' | 'rejected' | 'completed'
  ) => {
    try {
      await apiRequest(`/api/tasks/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      await refreshWorkspace();
      showToast(`Item marked ${status}.`);
    } catch (err: any) {
      showToast(err?.message || 'Unable to update item.');
    }
  };

  const handleInviteMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inviteName.trim() || !inviteEmail.trim()) return;
    setInviting(true);
    setInviteCopied(false);
    try {
      const targetOrgId = activeOrgId === 'all' ? '' : activeOrgId;
      if (!targetOrgId) throw new Error('Select one workspace before inviting a team member.');

      const parts = inviteName.trim().split(/\\s+/).filter(Boolean);
      const firstName = parts[0] || '';
      const lastName = parts.slice(1).join(' ') || 'Member';
      const email = inviteEmail.trim().toLowerCase();
      const usernameBase = email.split('@')[0].toLowerCase().replace(/[^a-z0-9._-]+/g, '').slice(0, 48) || 'team.member';
      const username = `${usernameBase}.${Date.now().toString(36)}`.slice(0, 64);

      // Provision through the same workspace staff directory used by Team setup,
      // then issue the existing hashed, one-time 72-hour access link.
      const staff = await apiRequest<{ id: string; fullName: string; email: string }>('/api/bi/staff', {
        method: 'POST',
        headers: { 'X-Organization-Id': targetOrgId },
        body: JSON.stringify({
          organizationId: targetOrgId,
          firstName,
          lastName,
          email,
          username,
          roleKey: inviteRole,
          department: 'Operations',
          jobTitle: inviteRole === 'client_admin' ? 'Workspace Admin' : inviteRole === 'client_manager' ? 'Manager' : 'Team Member',
          dailySuccessThreshold: 85,
        }),
      });

      const access = await apiRequest<{ invitation: { expiresAt?: string } | null; inviteUrl: string; expiresAt: string }>(
        `/api/bi/staff/${staff.id}/access-link`,
        {
          method: 'POST',
          headers: { 'X-Organization-Id': targetOrgId },
          body: JSON.stringify({ organizationId: targetOrgId, expiresInHours: 72 }),
        }
      );

      setInviteUrl(access.inviteUrl);
      setInviteExpiresAt(access.expiresAt);
      setInviteName('');
      setInviteEmail('');
      await refreshWorkspace();
      showToast('Team member provisioned. Copy the secure access link to share it.');
    } catch (err: any) {
      const msg = err?.message || 'Unable to invite team member.';
      showToast(msg);
      if (err?.upgradeRequired) {
        setInviteOpen(false);
        openUpgradePrompt({
          title: 'Workspace seat limit reached',
          message: msg,
          trigger: err?.upgradePrompt?.trigger || 'seats',
        });
      }
    } finally {
      setInviting(false);
    }
  };

  const copyInviteLink = async () => {
    if (!inviteUrl) return;
    try {
      await navigator.clipboard.writeText(inviteUrl);
      setInviteCopied(true);
      showToast('Secure team access link copied.');
    } catch {
      showToast('Copy failed. Select and copy the link manually.');
    }
  };

  const closeInviteModal = () => {
    setInviteOpen(false);
    setInviteUrl(null);
    setInviteExpiresAt(null);
    setInviteCopied(false);
  };

  return (
    <div>
      <PageHeader
        eyebrow="Governance & Delivery Accountability"
        title="Team & approvals"
        subtitle="Coordinate agency staff assignments, workspace team roles, and human-in-the-loop approval gates."
        actions={
          canManageTeam && activeOrgId !== 'all' ? (
            <button
              onClick={() => setInviteOpen(true)}
              className="px-3.5 py-2 rounded-lg bg-[#16834b] hover:bg-[#116d3e] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <UserPlus className="w-3.5 h-3.5" />
              Invite team member
            </button>
          ) : null
        }
      />

      <InlineQuotaNotice metric="seats" featureName="team seats" />
      <WorkspaceTeamsPanel />

      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 mb-5">
        <StatCard
          label="Workspace members"
          value={teamMembers.length}
          detail="Role-based permissions"
          icon={<Users className="w-4 h-4" />}
        />
        <StatCard
          label="Agency assignments"
          value={assignments.length}
          detail="Explicit client access grants"
          icon={<ShieldCheck className="w-4 h-4" />}
        />
        <StatCard
          label="Pending approvals"
          value={pendingItems.length}
          detail="Requires sign-off"
          icon={<Clock className="w-4 h-4" />}
          tone={pendingItems.length > 0 ? 'warning' : 'default'}
        />
        <StatCard
          label="Completed / approved"
          value={items.filter((i) => i.status === 'approved' || i.status === 'completed').length}
          detail="Audit-logged decisions"
          icon={<CheckCircle2 className="w-4 h-4" />}
        />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 mb-4">
        {/* Team & Agency Assignments */}
        <div className="bg-white border border-[#e6ece8] rounded-[13px] p-4 shadow-[0_10px_35px_rgba(23,49,34,0.04)]">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-[14px] font-bold text-[#15221b] m-0">
              Team & agency assignments
            </h3>
            <StatusLabel label="RBAC Active" tone="success" />
          </div>
          <div className="divide-y divide-[#eff3f0]">
            {teamMembers.map((m) => (
              <div key={m.id} className="py-2.5 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-8 h-8 rounded-full bg-[#d8f0e1] text-[#17633a] flex items-center justify-center font-extrabold text-xs shrink-0">
                    {m.avatarInitials}
                  </div>
                  <div className="min-w-0">
                    <strong className="text-xs text-[#15221b] block truncate">{m.fullName}</strong>
                    <span className="text-[11px] text-[#718078] block truncate">
                      {m.roleLabel} · {m.email}
                    </span>
                  </div>
                </div>
                <StatusLabel label={m.status} tone="success" />
              </div>
            ))}
            {assignments.map((asg) => (
              <div key={asg.id} className="py-2.5 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-8 h-8 rounded-full bg-[#eaf0fb] text-[#365e9a] flex items-center justify-center font-extrabold text-xs shrink-0">
                    {asg.staffName.slice(0, 2).toUpperCase()}
                  </div>
                  <div className="min-w-0">
                    <strong className="text-xs text-[#15221b] block truncate">
                      {asg.staffName}
                    </strong>
                    <span className="text-[11px] text-[#718078] block truncate">
                      Agency: {asg.assignmentRole} ({asg.relationshipType})
                    </span>
                  </div>
                </div>
                <StatusLabel label="Assigned" tone="neutral" />
              </div>
            ))}
          </div>
        </div>

        {/* Approval & Task Queue */}
        <div className="bg-white border border-[#e6ece8] rounded-[13px] p-4 shadow-[0_10px_35px_rgba(23,49,34,0.04)]">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-[14px] font-bold text-[#15221b] m-0">Approval & task queue</h3>
            <StatusLabel
              label={`${pendingItems.length} pending`}
              tone={pendingItems.length > 0 ? 'warning' : 'success'}
            />
          </div>
          {items.length === 0 ? (
            <p className="text-xs text-[#718078] py-4">No tasks or approvals in this queue.</p>
          ) : (
            <div className="divide-y divide-[#eff3f0]">
              {items.map((item) => {
                const isDone = item.status !== 'pending' && item.status !== 'in_progress';
                return (
                  <div key={item.id} className="py-3 flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <strong className="text-xs text-[#15221b] block">{item.title}</strong>
                      <p className="text-[11px] text-[#718078] m-0 mt-0.5">
                        {item.organizationName} · {item.category} · {item.description}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {!isDone ? (
                        item.itemKind === 'approval' ? (
                          canApprove ? (
                            <>
                              <button
                                onClick={() => handleUpdateStatus(item.id, 'approved')}
                                className="px-2.5 py-1 rounded-md bg-[#eaf5ee] border border-[#d4ebdc] text-[#17683c] text-[11px] font-bold hover:bg-[#dcefe3] cursor-pointer"
                              >
                                Approve
                              </button>
                              <button
                                onClick={() => handleUpdateStatus(item.id, 'rejected')}
                                className="px-2.5 py-1 rounded-md bg-white border border-[#e6ece8] text-[#b34848] text-[11px] font-semibold hover:bg-[#fff0f0] cursor-pointer"
                              >
                                Reject
                              </button>
                            </>
                          ) : (
                            <StatusLabel label="Awaiting reviewer" tone="warning" />
                          )
                        ) : (
                          <button
                            onClick={() => handleUpdateStatus(item.id, 'completed')}
                            className="px-2.5 py-1 rounded-md bg-[#eaf5ee] border border-[#d4ebdc] text-[#17683c] text-[11px] font-bold hover:bg-[#dcefe3] cursor-pointer"
                          >
                            Complete
                          </button>
                        )
                      ) : (
                        <StatusLabel
                          label={item.status}
                          tone={item.status === 'rejected' ? 'danger' : 'success'}
                        />
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      <div className="p-3.5 rounded-[10px] bg-[#f5f9f6] border border-dashed border-[#cddbd1] text-xs text-[#63736a]">
        Agency staff access requires explicit assignment. Client administrators manage their own workspace users and cannot grant cross-tenant or platform-level permissions.
      </div>

      <ModalShell
        isOpen={inviteOpen}
        title="Invite workspace team member"
        subtitle="Add a collaborator within your plan's seat allocation."
        onClose={closeInviteModal}
      >
        <form onSubmit={handleInviteMember} className="space-y-3">
          <div>
            <label className="block text-[11px] font-bold text-[#69776e] mb-1">Full name</label>
            <input
              required
              value={inviteName}
              onChange={(e) => setInviteName(e.target.value)}
              placeholder="e.g. Amina Bello"
              className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none focus:border-[#16834b]"
            />
          </div>
          <div>
            <label className="block text-[11px] font-bold text-[#69776e] mb-1">Work email</label>
            <input
              type="email"
              required
              value={inviteEmail}
              onChange={(e) => setInviteEmail(e.target.value)}
              placeholder="amina@company.com"
              className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none focus:border-[#16834b]"
            />
          </div>
          <div>
            <label className="block text-[11px] font-bold text-[#69776e] mb-1">Workspace role</label>
            <select
              value={inviteRole}
              onChange={(e) => setInviteRole(e.target.value as 'client_admin' | 'client_manager' | 'client_staff')}
              className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs"
            >
              <option value="client_admin">Workspace Admin</option>
              <option value="client_manager">Workspace Manager</option>
              <option value="client_staff">Team Member</option>
            </select>
          </div>
          {inviteUrl && (
            <div className="rounded-lg border border-[#cce7d4] bg-[#f1faf4] p-3 space-y-2">
              <div className="flex items-center gap-2 text-xs font-bold text-[#17683c]">
                <Link2 className="h-4 w-4" /> Secure team access link generated
              </div>
              <input readOnly value={inviteUrl} className="w-full rounded-md border border-[#dce9df] bg-white px-2.5 py-2 text-[11px] text-[#52635a]" onFocus={(event) => event.currentTarget.select()} />
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] text-[#647168]">One-time link · expires {inviteExpiresAt ? new Date(inviteExpiresAt).toLocaleString() : 'in 72 hours'}</span>
                <button type="button" onClick={() => void copyInviteLink()} className="inline-flex items-center gap-1.5 rounded-md bg-[#16834b] px-3 py-1.5 text-[11px] font-bold text-white">
                  {inviteCopied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  {inviteCopied ? 'Copied' : 'Copy link'}
                </button>
              </div>
              <p className="m-0 text-[10px] leading-5 text-[#647168]">After the member opens the link and completes sign-in, they appear in Workspace Teams and can be assigned to the appropriate named team.</p>
            </div>
          )}
          <div className="flex justify-end gap-2 pt-3 border-t border-[#e6ece8]">
            <button
              type="button"
              onClick={closeInviteModal}
              className="px-4 py-2 rounded-lg border border-[#e6ece8] text-xs font-semibold cursor-pointer"
            >
              {inviteUrl ? 'Done' : 'Cancel'}
            </button>
            <button
              type="submit"
              disabled={inviting}
              className="px-4 py-2 rounded-lg bg-[#16834b] hover:bg-[#116d3e] text-white text-xs font-bold cursor-pointer"
            >
              {inviting ? 'Creating link...' : inviteUrl ? 'Generate another link' : 'Create secure invite link'}
            </button>
          </div>
        </form>
      </ModalShell>
    </div>
  );
};
