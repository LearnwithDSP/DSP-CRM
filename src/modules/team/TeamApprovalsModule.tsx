import React from 'react';
import { Users, CheckCircle2, Clock, ShieldCheck } from 'lucide-react';
import { useApp } from '../../contexts/AppContext';
import { apiRequest } from '../../services/apiClient';
import { PageHeader, StatCard, StatusLabel } from '../../components/ui/DataPrimitives';

export const TeamApprovalsModule: React.FC = () => {
  const { workspace, hasPermission, refreshWorkspace, showToast } = useApp();

  const teamMembers = workspace?.teamMembers || [];
  const assignments = workspace?.agencyAssignments || [];
  const items = workspace?.tasksAndApprovals || [];
  const canApprove = hasPermission('approvals.review');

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

  return (
    <div>
      <PageHeader
        eyebrow="Governance & Delivery Accountability"
        title="Team & approvals"
        subtitle="Coordinate agency staff assignments, workspace team roles, and human-in-the-loop approval gates."
      />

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
    </div>
  );
};
