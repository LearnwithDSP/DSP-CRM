import React, { useState } from 'react';
import { Briefcase, Plus, CheckCircle2, Clock, ArrowUpRight, Wallet } from 'lucide-react';
import { apiRequest, formatMoneyMinor } from '../../services/apiClient';
import { ModalShell, StatCard, StatusLabel } from '../../components/ui/DataPrimitives';
import type { DspProject } from '../../types/dspSmart';
import type { PlatformAdminBootstrap } from './platformAdminTypes';

interface ProjectsTabProps {
  data: PlatformAdminBootstrap;
  onRefresh: () => Promise<void>;
  onOpenAuditedAccess: (orgId: string, orgName: string, projectId?: string) => void;
  showToast: (msg: string) => void;
}

export const PlatformAdminProjectsTab: React.FC<ProjectsTabProps> = ({
  data,
  onRefresh,
  onOpenAuditedAccess,
  showToast,
}) => {
  const [filterType, setFilterType] = useState<string>('all');
  const [showCreate, setShowCreate] = useState(false);
  const [selectedProject, setSelectedProject] = useState<DspProject | null>(null);

  const [name, setName] = useState('');
  const [organizationId, setOrganizationId] = useState('org-dsp');
  const [projectType, setProjectType] = useState<DspProject['projectType']>('client_managed');
  const [projectManagerUserId, setProjectManagerUserId] = useState(data.users[0]?.id || 'usr-patrick');
  const [servicesText, setServicesText] = useState('Campaign Management, AI Growth Ops');
  const [budgetNaira, setBudgetNaira] = useState('1500000');
  const [targetEndDate, setTargetEndDate] = useState('2027-02-28');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);

  const [newTaskTitle, setNewTaskTitle] = useState('');
  const [newTaskIsMilestone, setNewTaskIsMilestone] = useState(false);

  const projects = data.projects.filter(
    (p) => filterType === 'all' || p.projectType === filterType
  );
  const totalBudgetMinor = data.projects.reduce((s, p) => s + p.budgetMinor, 0);
  const totalSpendMinor = data.projects.reduce((s, p) => s + p.expenditureMinor, 0);
  const totalTasks = data.projects.reduce((s, p) => s + p.tasks.length, 0);

  const handleCreateProject = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await apiRequest('/api/platform-admin/projects', {
        method: 'POST',
        body: JSON.stringify({
          name,
          organizationId,
          projectType,
          projectManagerUserId,
          servicesDelivered: servicesText
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
          budgetNaira: Number(budgetNaira || 0),
          targetEndDate,
          notes,
        }),
      });
      await onRefresh();
      setShowCreate(false);
      setName('');
      setNotes('');
      showToast('DSP Project created and logged.');
    } catch (err: any) {
      showToast(err?.message || 'Unable to create project.');
    } finally {
      setSaving(false);
    }
  };

  const handleStatusChange = async (projectId: string, status: DspProject['status']) => {
    try {
      await apiRequest(`/api/platform-admin/projects/${projectId}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      await onRefresh();
      showToast(`Project status updated to ${status.replace('_', ' ')}.`);
    } catch (err: any) {
      showToast(err?.message || 'Unable to update project.');
    }
  };

  const handleAddTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProject || !newTaskTitle.trim()) return;
    try {
      await apiRequest(`/api/platform-admin/projects/${selectedProject.id}/tasks`, {
        method: 'POST',
        body: JSON.stringify({
          title: newTaskTitle.trim(),
          isMilestone: newTaskIsMilestone,
          milestoneName: newTaskIsMilestone ? 'Project Milestone' : undefined,
        }),
      });
      setNewTaskTitle('');
      setNewTaskIsMilestone(false);
      await onRefresh();
      showToast('Project task added.');
    } catch (err: any) {
      showToast(err?.message || 'Unable to add task.');
    }
  };

  const handleToggleTask = async (projectId: string, taskId: string, currentStatus: string) => {
    const next = currentStatus === 'completed' ? 'in_progress' : 'completed';
    try {
      await apiRequest(`/api/platform-admin/projects/${projectId}/tasks/${taskId}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: next }),
      });
      await onRefresh();
    } catch (err: any) {
      showToast(err?.message || 'Unable to update task.');
    }
  };

  const activeProject = selectedProject
    ? data.projects.find((p) => p.id === selectedProject.id) || selectedProject
    : null;

  return (
    <div>
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 mb-5">
        <StatCard
          label="Total DSP projects"
          value={data.projects.length}
          detail={`${data.projects.filter((p) => p.status === 'active').length} active delivery`}
          icon={<Briefcase className="w-4 h-4" />}
        />
        <StatCard
          label="Allocated project budgets"
          value={formatMoneyMinor(totalBudgetMinor)}
          detail="Across internal & client scopes"
          icon={<Wallet className="w-4 h-4" />}
        />
        <StatCard
          label="Recorded expenditure"
          value={formatMoneyMinor(totalSpendMinor)}
          detail={`${totalBudgetMinor > 0 ? Math.round((totalSpendMinor / totalBudgetMinor) * 100) : 0}% of budget utilized`}
          icon={<CheckCircle2 className="w-4 h-4" />}
        />
        <StatCard
          label="Milestones & tasks"
          value={totalTasks}
          detail="Tracked across active projects"
          icon={<Clock className="w-4 h-4" />}
        />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div className="flex items-center gap-2">
          <select
            value={filterType}
            onChange={(e) => setFilterType(e.target.value)}
            className="border border-[#e6ece8] rounded-lg px-3 py-2 text-xs bg-white outline-none cursor-pointer"
          >
            <option value="all">All project types</option>
            <option value="internal_academy">Internal DSP Academy</option>
            <option value="client_managed">Client managed</option>
            <option value="hybrid_retainer">Hybrid retainer</option>
            <option value="programmatic_launch">Programmatic launch</option>
          </select>
        </div>

        <button
          onClick={() => setShowCreate(true)}
          className="px-3.5 py-2 rounded-lg bg-[#16834b] hover:bg-[#116d3e] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" />
          New DSP project
        </button>
      </div>

      <div className="bg-white border border-[#e6ece8] rounded-[11px] overflow-x-auto">
        <table className="w-full border-collapse min-w-[820px]">
          <thead>
            <tr className="bg-[#f8faf8] text-[#77847c] text-[10px] uppercase tracking-[0.08em]">
              <th className="text-left px-4 py-3 font-extrabold">Project & client</th>
              <th className="text-left px-4 py-3 font-extrabold">Type & PM</th>
              <th className="text-left px-4 py-3 font-extrabold">Services delivered</th>
              <th className="text-left px-4 py-3 font-extrabold">Budget / spend</th>
              <th className="text-left px-4 py-3 font-extrabold">Status</th>
              <th className="text-right px-4 py-3 font-extrabold">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#edf1ee] text-xs">
            {projects.map((p) => (
              <tr key={p.id} className="hover:bg-[#fbfdfb]">
                <td className="px-4 py-3">
                  <strong className="text-[#15221b] block">{p.name}</strong>
                  <span className="text-[11px] text-[#718078]">
                    {p.projectCode} · {p.organizationName}
                  </span>
                </td>
                <td className="px-4 py-3">
                  <span className="text-[#15221b] capitalize block">
                    {p.projectType.replace(/_/g, ' ')}
                  </span>
                  <span className="text-[11px] text-[#718078]">PM: {p.projectManagerName}</span>
                </td>
                <td className="px-4 py-3 text-[#52635a]">
                  <div className="max-w-[230px] truncate">{p.servicesDelivered.join(' · ')}</div>
                  <span className="text-[11px] text-[#16834b] font-semibold">
                    {p.performanceSummary.leadsGenerated} leads · {p.performanceSummary.roiLabel}
                  </span>
                </td>
                <td className="px-4 py-3 font-mono-num tabular-nums">
                  <strong className="text-[#15221b] block">
                    {formatMoneyMinor(p.expenditureMinor, p.currency)}
                  </strong>
                  <span className="text-[11px] text-[#718078]">
                    of {formatMoneyMinor(p.budgetMinor, p.currency)}
                  </span>
                </td>
                <td className="px-4 py-3">
                  <select
                    value={p.status}
                    onChange={(e) =>
                      handleStatusChange(p.id, e.target.value as DspProject['status'])
                    }
                    className="border border-[#e6ece8] rounded-md px-2 py-1 text-[11px] font-semibold bg-white cursor-pointer"
                  >
                    <option value="planning">Planning</option>
                    <option value="active">Active</option>
                    <option value="in_review">In review</option>
                    <option value="paused">Paused</option>
                    <option value="completed">Completed</option>
                  </select>
                </td>
                <td className="px-4 py-3 text-right">
                  <div className="inline-flex items-center gap-1.5">
                    <button
                      onClick={() => setSelectedProject(p)}
                      className="px-2.5 py-1.5 rounded-md border border-[#e6ece8] bg-white hover:bg-[#f5f8f6] text-[11px] font-semibold text-[#15221b] cursor-pointer"
                    >
                      Tasks ({p.tasks.length})
                    </button>
                    {p.organizationId && (
                      <button
                        onClick={() =>
                          onOpenAuditedAccess(p.organizationId!, p.organizationName, p.id)
                        }
                        className="px-2.5 py-1.5 rounded-md bg-[#eaf5ee] hover:bg-[#d8eee0] text-[#17683c] text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                      >
                        Workspace
                        <ArrowUpRight className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Create DSP Project Modal */}
      <ModalShell
        isOpen={showCreate}
        title="Create DSP project"
        subtitle="Launch an internal DSP Academy initiative or client-managed delivery project."
        onClose={() => setShowCreate(false)}
      >
        <form onSubmit={handleCreateProject} className="space-y-3">
          <div>
            <label className="block text-[11px] font-bold text-[#69776e] mb-1">Project name</label>
            <input
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Q1 Enterprise Programmatic Launch"
              className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none focus:border-[#16834b]"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-bold text-[#69776e] mb-1">
                Associated organization
              </label>
              <select
                value={organizationId}
                onChange={(e) => setOrganizationId(e.target.value)}
                className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none"
              >
                {data.organizations.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-bold text-[#69776e] mb-1">Project type</label>
              <select
                value={projectType}
                onChange={(e) => setProjectType(e.target.value as DspProject['projectType'])}
                className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none"
              >
                <option value="internal_academy">Internal DSP Academy</option>
                <option value="client_managed">Client managed</option>
                <option value="hybrid_retainer">Hybrid retainer</option>
                <option value="programmatic_launch">Programmatic launch</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-bold text-[#69776e] mb-1">
                Project manager
              </label>
              <select
                value={projectManagerUserId}
                onChange={(e) => setProjectManagerUserId(e.target.value)}
                className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none"
              >
                {data.platformTeam.map((tm) => (
                  <option key={tm.userId} value={tm.userId}>
                    {tm.fullName}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-bold text-[#69776e] mb-1">
                Budget (NGN)
              </label>
              <input
                type="number"
                min={0}
                value={budgetNaira}
                onChange={(e) => setBudgetNaira(e.target.value)}
                className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none"
              />
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-bold text-[#69776e] mb-1">
                Services delivered (comma separated)
              </label>
              <input
                value={servicesText}
                onChange={(e) => setServicesText(e.target.value)}
                className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-[#69776e] mb-1">
                Target completion date
              </label>
              <input
                type="date"
                value={targetEndDate}
                onChange={(e) => setTargetEndDate(e.target.value)}
                className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none"
              />
            </div>
          </div>
          <div>
            <label className="block text-[11px] font-bold text-[#69776e] mb-1">Notes</label>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none"
            />
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-[#e6ece8]">
            <button
              type="button"
              onClick={() => setShowCreate(false)}
              className="px-4 py-2 rounded-lg border border-[#e6ece8] text-xs font-semibold cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded-lg bg-[#16834b] hover:bg-[#116d3e] text-white text-xs font-bold cursor-pointer"
            >
              {saving ? 'Creating...' : 'Create project'}
            </button>
          </div>
        </form>
      </ModalShell>

      {/* Project Tasks & Milestones Drawer/Modal */}
      <ModalShell
        isOpen={Boolean(activeProject)}
        title={activeProject?.name || 'Project tasks'}
        subtitle={
          activeProject
            ? `${activeProject.projectCode} · ${activeProject.organizationName} · PM: ${activeProject.projectManagerName}`
            : ''
        }
        onClose={() => setSelectedProject(null)}
      >
        {activeProject && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3 p-3 rounded-lg bg-[#f8faf8] border border-[#e6ece8] text-xs">
              <div>
                <span className="text-[10px] uppercase font-bold text-[#718078] block">
                  Budget utilization
                </span>
                <strong className="font-mono-num tabular-nums text-[#15221b]">
                  {formatMoneyMinor(activeProject.expenditureMinor, activeProject.currency)} /{' '}
                  {formatMoneyMinor(activeProject.budgetMinor, activeProject.currency)}
                </strong>
              </div>
              <div>
                <span className="text-[10px] uppercase font-bold text-[#718078] block">
                  Performance
                </span>
                <strong className="text-[#16834b]">
                  {activeProject.performanceSummary.leadsGenerated} leads ·{' '}
                  {activeProject.performanceSummary.roiLabel}
                </strong>
              </div>
            </div>

            <form onSubmit={handleAddTask} className="flex flex-wrap gap-2">
              <input
                value={newTaskTitle}
                onChange={(e) => setNewTaskTitle(e.target.value)}
                placeholder="Add deliverable task or milestone…"
                className="flex-1 min-w-[200px] border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none focus:border-[#16834b]"
              />
              <label className="inline-flex items-center gap-1.5 text-xs text-[#52635a] px-2">
                <input
                  type="checkbox"
                  checked={newTaskIsMilestone}
                  onChange={(e) => setNewTaskIsMilestone(e.target.checked)}
                />
                Milestone
              </label>
              <button
                type="submit"
                className="px-3 py-2 rounded-lg bg-[#16834b] text-white text-xs font-bold cursor-pointer"
              >
                Add task
              </button>
            </form>

            <div className="divide-y divide-[#eef2ef]">
              {activeProject.tasks.length === 0 ? (
                <p className="text-xs text-[#718078] py-3">
                  No tasks logged yet for this project.
                </p>
              ) : (
                activeProject.tasks.map((t) => (
                  <div key={t.id} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                    <div>
                      <strong
                        className={`block ${
                          t.status === 'completed'
                            ? 'line-through text-[#718078]'
                            : 'text-[#15221b]'
                        }`}
                      >
                        {t.title}
                      </strong>
                      <span className="text-[11px] text-[#718078]">
                        {t.assigneeName} · Due {t.dueDate}
                        {t.isMilestone ? ' · Milestone' : ''}
                      </span>
                    </div>
                    <button
                      onClick={() => handleToggleTask(activeProject.id, t.id, t.status)}
                      className="cursor-pointer"
                    >
                      <StatusLabel
                        label={t.status.replace('_', ' ')}
                        tone={t.status === 'completed' ? 'success' : 'warning'}
                      />
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </ModalShell>
    </div>
  );
};
