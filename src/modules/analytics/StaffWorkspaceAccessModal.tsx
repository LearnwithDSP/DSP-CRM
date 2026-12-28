import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Briefcase, Plus, Ban, CheckCircle2, PauseCircle, Activity } from 'lucide-react';
import { apiRequest } from '../../services/apiClient';
import { useApp } from '../../contexts/AppContext';
import { getComingSoonSections } from '../../utils/sectionAvailability';
import { ModalShell, StatusLabel } from '../../components/ui/DataPrimitives';
import type {
  StaffAccessLevel,
  StaffActivityLogEntry,
  StaffCapability,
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

const LEVEL_CAPS: Record<StaffAccessLevel, StaffCapability[]> = {
  viewer: ['view'],
  contributor: ['view', 'create', 'edit', 'submit_for_review'],
  operator: ['view', 'create', 'edit', 'submit_for_review', 'reply', 'export'],
  manager: ['view', 'create', 'edit', 'submit_for_review', 'approve', 'publish', 'delete', 'export', 'reply', 'manage'],
};

const ALL_CAPS: StaffCapability[] = [
  'view',
  'create',
  'edit',
  'submit_for_review',
  'approve',
  'publish',
  'delete',
  'export',
  'reply',
  'manage',
];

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
  const [moduleKey, setModuleKey] = useState<StaffModuleKey>('content');
  const [projectId, setProjectId] = useState('');
  const [newProjectName, setNewProjectName] = useState('');
  const [accessLevel, setAccessLevel] = useState<StaffAccessLevel>('contributor');
  const [capabilities, setCapabilities] = useState<StaffCapability[]>(LEVEL_CAPS.contributor);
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
    if (comingSoonSections.has(moduleKey as any)) setModuleKey('content');
  }, [comingSoonSections, moduleKey]);

  useEffect(() => {
    if (staff) {
      setView('access');
      void loadData();
    }
  }, [staff, loadData]);

  const handleLevelChange = (lvl: StaffAccessLevel) => {
    setAccessLevel(lvl);
    setCapabilities(LEVEL_CAPS[lvl]);
  };

  const toggleCap = (cap: StaffCapability) => {
    setCapabilities((prev) =>
      prev.includes(cap) ? prev.filter((c) => c !== cap) : [...prev, cap]
    );
  };

  const handleGrantAccess = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!staff) return;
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
          moduleKey,
          projectId: resolvedProjectId,
          accessLevel,
          capabilities: capabilities.length > 0 ? capabilities : ['view'],
          expiresAt: expiresAt ? new Date(`${expiresAt}T23:59:59Z`).toISOString() : undefined,
          notes: notes.trim(),
        }),
      });
      setNotes('');
      setExpiresAt('');
      await loadData();
      onNotify(`Assigned ${accessLevel} access to ${ALL_MODULES.find((m) => m.key === moduleKey)?.label || moduleKey} for ${staff.fullName}.`);
    } catch (err: any) {
      setError(err?.message || 'Unable to grant module access.');
    } finally {
      setSaving(false);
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
                  Grant module access
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <label className="font-semibold text-[#52635a]">
                    Module
                    <select
                      value={moduleKey}
                      onChange={(e) => setModuleKey(e.target.value as StaffModuleKey)}
                      className="block w-full mt-1 border border-[#dfe7e1] rounded-lg p-2 bg-white font-normal"
                    >
                      {availableModules.map((m) => (
                        <option key={m.key} value={m.key}>
                          {m.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="font-semibold text-[#52635a]">
                    Access level
                    <select
                      value={accessLevel}
                      onChange={(e) => handleLevelChange(e.target.value as StaffAccessLevel)}
                      className="block w-full mt-1 border border-[#dfe7e1] rounded-lg p-2 bg-white font-normal"
                    >
                      <option value="viewer">Viewer (read-only)</option>
                      <option value="contributor">Contributor (create & submit)</option>
                      <option value="operator">Operator (execute & reply)</option>
                      <option value="manager">Manager (approve & publish)</option>
                    </select>
                  </label>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <label className="font-semibold text-[#52635a]">
                    Project scope (optional)
                    <select
                      value={projectId}
                      onChange={(e) => setProjectId(e.target.value)}
                      className="block w-full mt-1 border border-[#dfe7e1] rounded-lg p-2 bg-white font-normal"
                    >
                      <option value="">Entire active workspace</option>
                      {projects.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="font-semibold text-[#52635a]">
                    Or create new project
                    <input
                      value={newProjectName}
                      onChange={(e) => setNewProjectName(e.target.value)}
                      placeholder="e.g. Q1 Brand Campaign"
                      className="block w-full mt-1 border border-[#dfe7e1] rounded-lg p-2 bg-white font-normal"
                    />
                  </label>
                </div>

                <div>
                  <div className="font-semibold text-[#52635a] mb-1">Granular capabilities</div>
                  <div className="flex flex-wrap gap-1.5">
                    {ALL_CAPS.map((cap) => {
                      const active = capabilities.includes(cap);
                      return (
                        <button
                          key={cap}
                          type="button"
                          onClick={() => toggleCap(cap)}
                          className={`px-2 py-1 rounded border text-[10px] font-semibold cursor-pointer ${
                            active
                              ? 'bg-[#16834b] border-[#16834b] text-white'
                              : 'bg-white border-[#dfe7e1] text-[#52635a]'
                          }`}
                        >
                          {cap.replace(/_/g, ' ')}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <label className="font-semibold text-[#52635a]">
                    Expiration date (optional)
                    <input
                      type="date"
                      value={expiresAt}
                      onChange={(e) => setExpiresAt(e.target.value)}
                      className="block w-full mt-1 border border-[#dfe7e1] rounded-lg p-2 bg-white font-normal"
                    />
                  </label>
                  <label className="font-semibold text-[#52635a]">
                    Notes (optional)
                    <input
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      placeholder="e.g. Draft social posts only"
                      className="block w-full mt-1 border border-[#dfe7e1] rounded-lg p-2 bg-white font-normal"
                    />
                  </label>
                </div>

                <button
                  type="submit"
                  disabled={saving}
                  className="w-full rounded-lg bg-[#16834b] hover:bg-[#116d3e] text-white px-4 py-2 font-bold disabled:opacity-50 cursor-pointer"
                >
                  {saving ? 'Assigning…' : 'Grant workspace access'}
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
                      <div>
                        <div className="font-bold text-[#15221b] flex items-center gap-2">
                          {ALL_MODULES.find((m) => m.key === a.moduleKey)?.label || a.moduleKey}
                          <StatusLabel
                            label={`${a.accessLevel} · ${a.status}`}
                            tone={a.status === 'active' ? 'success' : a.status === 'suspended' ? 'warning' : 'danger'}
                          />
                        </div>
                        <div className="text-[10px] text-[#718078] mt-0.5">
                          {a.projectName ? `Project: ${a.projectName} · ` : 'Workspace-wide · '}
                          {a.capabilities.map((c) => c.replace(/_/g, ' ')).join(', ')}
                          {a.expiresAt ? ` · Expires ${new Date(a.expiresAt).toLocaleDateString()}` : ''}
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
