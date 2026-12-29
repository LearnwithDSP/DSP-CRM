import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Briefcase, Plus, Ban, CheckCircle2, PauseCircle, Activity } from 'lucide-react';
import { apiRequest } from '../../services/apiClient';
import { useApp } from '../../contexts/AppContext';
import { getComingSoonSections } from '../../utils/sectionAvailability';
import { ModalShell, StatusLabel } from '../../components/ui/DataPrimitives';
import type {
  StaffAccessLevel,
  StaffActivityLogEntry,
  StaffModuleKey,
  StaffProfileRecord,
  StaffProjectSummary,
  StaffWorkspaceAssignment,
} from '../../types/dspSmart';

const ALL_MODULES: Array<{ key: StaffModuleKey; label: string }> = [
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

const ACCESS_LEVEL_DESCRIPTIONS: Record<StaffAccessLevel, string> = {
  viewer: 'Read-only access. Can open the assigned module and view permitted records.',
  contributor: 'Can create and edit work, then submit it for review. Cannot approve or publish.',
  operator: 'Can create, edit, reply and export. Cannot approve, publish or delete.',
  manager: 'Full module-level management, including approvals, publishing and deletion.',
};

interface StaffWorkspaceAccessModalProps {
  orgId: string;
  staff: StaffProfileRecord | null;
  onClose: () => void;
  onNotify: (msg: string) => void;
}

export const StaffWorkspaceAccessModal: React.FC<StaffWorkspaceAccessModalProps> = ({
  orgId,
  staff,
  onClose,
  onNotify,
}) => {
  const { workspace } = useApp();
  const comingSoonSections = useMemo(() => getComingSoonSections(workspace), [workspace]);
  const availableModules = useMemo(() => ALL_MODULES.filter((module) => !comingSoonSections.has(module.key as any)), [comingSoonSections]);
  const [assignments, setAssignments] = useState<StaffWorkspaceAssignment[]>([]);
  const [projects, setProjects] = useState<StaffProjectSummary[]>([]);
  const [logs, setLogs] = useState<StaffActivityLogEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<'access' | 'activity'>('access');

  // New assignment form
  const [selectedModuleKeys, setSelectedModuleKeys] = useState<StaffModuleKey[]>(['content']);
  const [projectId, setProjectId] = useState('');
  const [newProjectName, setNewProjectName] = useState('');
  const [accessLevel, setAccessLevel] = useState<StaffAccessLevel>('contributor');
  const [levelDrafts, setLevelDrafts] = useState<Record<string, StaffAccessLevel>>({});
  const [savingAssignmentId, setSavingAssignmentId] = useState<string | null>(null);
  const [expiresAt, setExpiresAt] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);

  const loadData = useCallback(async () => {
    if (!staff || !orgId) return;
    setLoading(true);
    setError(null);
    const headers = { 'X-Organization-Id': orgId };
    try {
      const [assignRes, projRes, logRes] = await Promise.all([
        apiRequest<{ assignments: StaffWorkspaceAssignment[] }>(
          `/api/bi/staff/${staff.id}/workspace-assignments`,
          { headers }
        ),
        apiRequest<{ projects: StaffProjectSummary[] }>('/api/bi/projects', { headers }).catch(() => ({ projects: [] })),
        apiRequest<{ logs: StaffActivityLogEntry[] }>(`/api/bi/staff/${staff.id}/activity`, { headers }).catch(() => ({ logs: [] })),
      ]);
      setAssignments(Array.isArray(assignRes?.assignments) ? assignRes.assignments : []);
      setProjects(Array.isArray(projRes?.projects) ? projRes.projects : []);
      setLogs(Array.isArray(logRes?.logs) ? logRes.logs : []);
    } catch (err: any) {
      setError(err?.message || 'Unable to load workspace access settings.');
    } finally {
      setLoading(false);
    }
  }, [orgId, staff]);

  useEffect(() => {
    if (staff) {
      setView('access');
      setSelectedModuleKeys(['content']);
      setAccessLevel('contributor');
      setProjectId('');
      setNewProjectName('');
      setExpiresAt('');
      setNotes('');
      setLevelDrafts({});
      void loadData();
    }
  }, [staff, loadData]);

  const handleLevelChange = (lvl: StaffAccessLevel) => setAccessLevel(lvl);

  const toggleModule = (key: StaffModuleKey) => {
    setSelectedModuleKeys((previous) =>
      previous.includes(key)
        ? previous.filter((module) => module !== key)
        : [...previous, key]
    );
  };

  const handleGrantAccess = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!staff) return;
    if (selectedModuleKeys.length === 0) {
      setError('Select at least one module to assign.');
      return;
    }
    setSaving(true);
    setError(null);
    const headers = { 'X-Organization-Id': orgId };
    try {
      let resolvedProjectId = projectId || undefined;
      if (newProjectName.trim()) {
        const createdProj = await apiRequest<StaffProjectSummary>('/api/bi/projects', {
          method: 'POST',
          headers,
          body: JSON.stringify({ name: newProjectName.trim() }),
        });
        resolvedProjectId = createdProj.id;
        setNewProjectName('');
      }

      await apiRequest(`/api/bi/staff/${staff.id}/workspace-assignments`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          moduleKeys: selectedModuleKeys,
          projectId: resolvedProjectId,
          accessLevel,
          expiresAt: expiresAt ? new Date(`${expiresAt}T23:59:59Z`).toISOString() : undefined,
          notes: notes.trim(),
        }),
      });
      const assignedLabels = selectedModuleKeys
        .map((key) => ALL_MODULES.find((module) => module.key === key)?.label || key)
        .join(', ');
      setSelectedModuleKeys([]);
      setNotes('');
      setExpiresAt('');
      await loadData();
      onNotify(`Assigned ${accessLevel} access to ${assignedLabels} for ${staff.fullName}.`);
    } catch (err: any) {
      setError(err?.message || 'Unable to grant module access.');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveAccessLevel = async (assignment: StaffWorkspaceAssignment) => {
    const nextLevel = levelDrafts[assignment.id] || assignment.accessLevel;
    if (nextLevel === assignment.accessLevel) return;
    setSavingAssignmentId(assignment.id);
    setError(null);
    try {
      await apiRequest(
        `/api/bi/staff/${assignment.staffId}/workspace-assignments/${assignment.id}`,
        {
          method: 'PATCH',
          headers: { 'X-Organization-Id': orgId },
          body: JSON.stringify({ accessLevel: nextLevel }),
        }
      );
      await loadData();
      onNotify(`${ALL_MODULES.find((module) => module.key === assignment.moduleKey)?.label || assignment.moduleKey} access updated to ${nextLevel}.`);
    } catch (err: any) {
      setError(err?.message || 'Could not update access level.');
    } finally {
      setSavingAssignmentId(null);
    }
  };

  const handleStatusChange = async (assignmentId: string, nextStatus: 'active' | 'suspended' | 'revoked') => {
    if (!staff) return;
    setError(null);
    try {
      await apiRequest(`/api/bi/staff/${staff.id}/workspace-assignments/${assignmentId}`, {
        method: 'PATCH',
        headers: { 'X-Organization-Id': orgId },
        body: JSON.stringify({ status: nextStatus }),
      });
      await loadData();
      onNotify(`Assignment marked ${nextStatus}.`);
    } catch (err: any) {
      setError(err?.message || 'Could not update assignment.');
    }
  };

  return (
    <ModalShell
      isOpen={Boolean(staff)}
      title={staff ? `Workspace & Module Access · ${staff.fullName}` : 'Workspace Access'}
      subtitle="Grant scoped access to real DSP CRM modules and projects. Changes apply immediately."
      onClose={onClose}
    >
      {!staff ? null : (
        <div className="space-y-4 text-xs">
          <div className="flex items-center gap-1.5 border-b border-[#eef2ef] pb-2">
            <button
              type="button"
              onClick={() => setView('access')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-semibold cursor-pointer ${
                view === 'access' ? 'bg-[#10251a] text-white' : 'bg-[#f7faf8] text-[#52635a]'
              }`}
            >
              <Briefcase className="w-3.5 h-3.5" />
              Assignments ({assignments.filter((a) => a.status === 'active').length})
            </button>
            <button
              type="button"
              onClick={() => setView('activity')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-semibold cursor-pointer ${
                view === 'activity' ? 'bg-[#10251a] text-white' : 'bg-[#f7faf8] text-[#52635a]'
              }`}
            >
              <Activity className="w-3.5 h-3.5" />
              Activity Log ({logs.length})
            </button>
          </div>

          {error && (
            <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-2.5 text-rose-900">
              {error}
            </div>
          )}

          {view === 'activity' ? (
            <div className="max-h-72 overflow-y-auto space-y-2">
              {logs.length === 0 ? (
                <p className="text-[#718078] py-4 text-center">No recorded staff activity yet.</p>
              ) : (
                logs.map((log) => (
                  <div key={log.id} className="rounded-lg border border-[#eef2ef] p-2.5">
                    <div className="font-semibold text-[#15221b]">{log.summary}</div>
                    <div className="text-[10px] text-[#718078] tabular-nums mt-0.5">
                      {log.action} · {new Date(log.createdAt).toLocaleString()}
                    </div>
                  </div>
                ))
              )}
            </div>
          ) : (
            <>
              <form onSubmit={handleGrantAccess} className="rounded-xl border border-[#dcebe1] bg-[#f5faf6] p-3.5 space-y-3">
                <div className="font-bold text-[#15221b] flex items-center gap-1.5">
                  <Plus className="w-3.5 h-3.5 text-[#16834b]" />
                  Assign staff to work areas
                </div>
                <div>
                  <div className="flex items-center justify-between gap-2 mb-2">
                    <label className="font-semibold text-[#52635a]">Select one or more modules</label>
                    <div className="flex items-center gap-2">
                      <span className="text-[10px] text-[#16834b] font-bold">{selectedModuleKeys.length} selected</span>
                      <button type="button" onClick={() => setSelectedModuleKeys(availableModules.map((module) => module.key))} className="text-[10px] font-semibold text-[#52635a] underline">Select all</button>
                      <button type="button" onClick={() => setSelectedModuleKeys([])} className="text-[10px] font-semibold text-[#52635a] underline">Clear</button>
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {availableModules.map((module) => {
                      const checked = selectedModuleKeys.includes(module.key);
                      return (
                        <label
                          key={module.key}
                          className={`flex items-center gap-2.5 rounded-lg border px-3 py-2.5 cursor-pointer transition-colors ${
                            checked ? 'border-[#16834b] bg-white ring-1 ring-[#16834b]/15' : 'border-[#dfe7e1] bg-white hover:border-[#b8c9bd]'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleModule(module.key)}
                            className="h-4 w-4 accent-[#16834b]"
                          />
                          <span className="font-semibold text-[#26372d]">{module.label}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <label className="font-semibold text-[#52635a]">
                    Access level for selected modules
                    <select
                      value={accessLevel}
                      onChange={(event) => handleLevelChange(event.target.value as StaffAccessLevel)}
                      className="block w-full mt-1 border border-[#dfe7e1] rounded-lg p-2 bg-white font-normal"
                    >
                      <option value="viewer">Viewer · Read-only</option>
                      <option value="contributor">Contributor · Create and submit</option>
                      <option value="operator">Operator · Execute and reply</option>
                      <option value="manager">Manager · Approve and publish</option>
                    </select>
                  </label>
                  <div className="rounded-lg border border-[#dfe7e1] bg-white p-3 text-[11px] leading-relaxed text-[#52635a]">
                    <div className="font-bold text-[#15221b] mb-1">{accessLevel.charAt(0).toUpperCase() + accessLevel.slice(1)} permissions</div>
                    {ACCESS_LEVEL_DESCRIPTIONS[accessLevel]}
                    <div className="mt-1 text-[10px] text-[#718078]">This level will apply to every checked module. You can change an individual module's level later.</div>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <label className="font-semibold text-[#52635a]">
                    Project scope (optional)
                    <select
                      value={projectId}
                      onChange={(event) => setProjectId(event.target.value)}
                      className="block w-full mt-1 border border-[#dfe7e1] rounded-lg p-2 bg-white font-normal"
                    >
                      <option value="">Entire active workspace</option>
                      {projects.map((project) => (
                        <option key={project.id} value={project.id}>{project.name}</option>
                      ))}
                    </select>
                  </label>
                  <label className="font-semibold text-[#52635a]">
                    Or create new project
                    <input
                      value={newProjectName}
                      onChange={(event) => setNewProjectName(event.target.value)}
                      placeholder="e.g. Q1 Brand Campaign"
                      className="block w-full mt-1 border border-[#dfe7e1] rounded-lg p-2 bg-white font-normal"
                    />
                  </label>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <label className="font-semibold text-[#52635a]">
                    Expiration date (optional)
                    <input
                      type="date"
                      value={expiresAt}
                      onChange={(event) => setExpiresAt(event.target.value)}
                      className="block w-full mt-1 border border-[#dfe7e1] rounded-lg p-2 bg-white font-normal"
                    />
                  </label>
                  <label className="font-semibold text-[#52635a]">
                    Notes (optional)
                    <input
                      value={notes}
                      onChange={(event) => setNotes(event.target.value)}
                      placeholder="e.g. Draft social posts only"
                      className="block w-full mt-1 border border-[#dfe7e1] rounded-lg p-2 bg-white font-normal"
                    />
                  </label>
                </div>

                <button
                  type="submit"
                  disabled={saving || selectedModuleKeys.length === 0}
                  className="w-full rounded-lg bg-[#16834b] hover:bg-[#116d3e] text-white px-4 py-2 font-bold disabled:opacity-50 cursor-pointer"
                >
                  {saving ? 'Saving assignments…' : `Assign ${selectedModuleKeys.length || ''} selected module${selectedModuleKeys.length === 1 ? '' : 's'}`}
                </button>
              </form>

              <div className="space-y-2 max-h-60 overflow-y-auto">
                {loading ? (
                  <p className="text-[#718078] py-3 text-center">Loading assignments…</p>
                ) : assignments.length === 0 ? (
                  <p className="text-[#718078] py-3 text-center">No modules assigned yet.</p>
                ) : (
                  assignments.map((a) => (
                    <div key={a.id} className="rounded-lg border border-[#e6ece8] bg-white p-3 flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="font-bold text-[#15221b] flex flex-wrap items-center gap-2">
                          {ALL_MODULES.find((module) => module.key === a.moduleKey)?.label || a.moduleKey}
                          <StatusLabel
                            label={`${a.accessLevel} · ${a.status}`}
                            tone={a.status === 'active' ? 'success' : a.status === 'suspended' ? 'warning' : 'danger'}
                          />
                        </div>
                        <div className="text-[10px] text-[#718078] mt-0.5">
                          {a.projectName ? `Project: ${a.projectName} · ` : 'Workspace-wide · '}
                          {a.capabilities.map((capability) => capability.replace(/_/g, ' ')).join(', ')}
                          {a.expiresAt ? ` · Expires ${new Date(a.expiresAt).toLocaleDateString()}` : ''}
                        </div>
                        <div className="mt-2 flex flex-wrap items-center gap-2">
                          <label className="text-[10px] font-semibold text-[#52635a]">
                            Access level
                            <select
                              value={levelDrafts[a.id] || a.accessLevel}
                              onChange={(event) => setLevelDrafts((previous) => ({ ...previous, [a.id]: event.target.value as StaffAccessLevel }))}
                              className="ml-1 border border-[#dfe7e1] rounded-md px-2 py-1 text-[10px] bg-white"
                            >
                              <option value="viewer">Viewer</option>
                              <option value="contributor">Contributor</option>
                              <option value="operator">Operator</option>
                              <option value="manager">Manager</option>
                            </select>
                          </label>
                          <button
                            type="button"
                            disabled={savingAssignmentId === a.id || (levelDrafts[a.id] || a.accessLevel) === a.accessLevel}
                            onClick={() => void handleSaveAccessLevel(a)}
                            className="rounded-md border border-[#16834b] bg-[#eff8f1] text-[#16834b] px-2 py-1 text-[10px] font-bold disabled:opacity-40 cursor-pointer"
                          >
                            {savingAssignmentId === a.id ? 'Saving…' : 'Save level'}
                          </button>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5">
                        {a.status === 'active' && (
                          <button
                            type="button"
                            onClick={() => void handleStatusChange(a.id, 'suspended')}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded border border-amber-200 bg-amber-50 text-amber-800 text-[10px] font-semibold cursor-pointer"
                          >
                            <PauseCircle className="w-3 h-3" />
                            Suspend
                          </button>
                        )}
                        {a.status === 'suspended' && (
                          <button
                            type="button"
                            onClick={() => void handleStatusChange(a.id, 'active')}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[#cfe8d7] bg-[#f4fbf6] text-[#16834b] text-[10px] font-semibold cursor-pointer"
                          >
                            <CheckCircle2 className="w-3 h-3" />
                            Restore
                          </button>
                        )}
                        {a.status !== 'revoked' && (
                          <button
                            type="button"
                            onClick={() => void handleStatusChange(a.id, 'revoked')}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded border border-rose-200 bg-rose-50 text-rose-800 text-[10px] font-semibold cursor-pointer"
                          >
                            <Ban className="w-3 h-3" />
                            Revoke
                          </button>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </>
          )}
        </div>
      )}
    </ModalShell>
  );
};
