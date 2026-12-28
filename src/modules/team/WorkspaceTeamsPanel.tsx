import React, { useEffect, useMemo, useState } from 'react';
import { apiRequest } from '../../services/apiClient';
import { useApp } from '../../contexts/AppContext';
import { getComingSoonSections } from '../../utils/sectionAvailability';

type TeamMember = { userId: string; fullName: string; email: string; roleInTeam: string };
type TeamAccess = { id: string; module_key: string; project_id: string | null; projectName?: string | null; access_level: string; status: string };
type WorkspaceTeam = { id: string; name: string; description: string; members: TeamMember[]; accessAssignments: TeamAccess[] };
type TeamPayload = { teams: WorkspaceTeam[]; eligibleMembers: Array<{ userId: string; fullName: string; email: string }>; projects: Array<{ id: string; name: string }> };

const modules = [
  ['crm','CRM'],['marketing','Marketing'],['content','Content'],['ads','Advertising'],
  ['inbox','Unified Inbox'],['automation','Automations'],['engagement','Engagement'],
  ['reports','Reports'],['intelligence','Intelligence'],['finance','Finance'],
  ['contracts','Contracts'],['programmatic','Programmatic'],
] as const;

export const WorkspaceTeamsPanel: React.FC = () => {
  const { activeOrgId, hasPermission, showToast, workspace } = useApp();
  const comingSoonSections = useMemo(() => getComingSoonSections(workspace), [workspace]);
  const availableModules = useMemo(
    () => modules.filter(([key]) => !comingSoonSections.has(key as any)),
    [comingSoonSections]
  );
  const [teams, setTeams] = useState<WorkspaceTeam[]>([]);
  const [eligibleMembers, setEligibleMembers] = useState<TeamPayload['eligibleMembers']>([]);
  const [projects, setProjects] = useState<TeamPayload['projects']>([]);
  const [selectedTeamId, setSelectedTeamId] = useState('');
  const [teamName, setTeamName] = useState('');
  const [teamDescription, setTeamDescription] = useState('');
  const [selectedUserId, setSelectedUserId] = useState('');
  const [roleInTeam, setRoleInTeam] = useState<'lead'|'member'>('member');
  const [moduleKey, setModuleKey] = useState('crm');
  const [projectId, setProjectId] = useState('');
  const [accessLevel, setAccessLevel] = useState('viewer');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const selectedTeam = useMemo(() => teams.find((team) => team.id === selectedTeamId) || teams[0] || null, [teams, selectedTeamId]);

  const load = async () => {
    if (!activeOrgId || activeOrgId === 'all' || !hasPermission('team.manage')) {
      setTeams([]); setEligibleMembers([]); setProjects([]); setSelectedTeamId(''); return;
    }
    setLoading(true); setError('');
    try {
      const result = await apiRequest<TeamPayload>('/api/workspace-teams', { headers: { 'X-Organization-Id': activeOrgId } });
      setTeams(result.teams || []);
      setEligibleMembers(result.eligibleMembers || []);
      setProjects(result.projects || []);
      setSelectedTeamId((current) => result.teams?.some((team) => team.id === current) ? current : result.teams?.[0]?.id || '');
    } catch (e: any) {
      setError(e?.message || 'Unable to load workspace teams.');
    } finally { setLoading(false); }
  };

  useEffect(() => { void load(); }, [activeOrgId, hasPermission, workspace?.teamMembers.length]);

  useEffect(() => {
    if (comingSoonSections.has(moduleKey as any)) setModuleKey('crm');
  }, [comingSoonSections, moduleKey]);

  const createTeam = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!activeOrgId || activeOrgId === 'all' || teamName.trim().length < 2) return;
    setSaving(true); setError('');
    try {
      const created = await apiRequest<WorkspaceTeam>('/api/workspace-teams', {
        method: 'POST', headers: { 'X-Organization-Id': activeOrgId },
        body: JSON.stringify({ name: teamName.trim(), description: teamDescription.trim() }),
      });
      setTeamName(''); setTeamDescription(''); await load(); setSelectedTeamId(created.id);
      showToast('Workspace team created.');
    } catch (e: any) { setError(e?.message || 'Could not create team.'); }
    finally { setSaving(false); }
  };

  const addMember = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!activeOrgId || !selectedTeam || !selectedUserId) return;
    setSaving(true); setError('');
    try {
      await apiRequest(`/api/workspace-teams/${selectedTeam.id}/members`, {
        method: 'POST', headers: { 'X-Organization-Id': activeOrgId },
        body: JSON.stringify({ userId: selectedUserId, roleInTeam }),
      });
      setSelectedUserId(''); await load(); showToast('Member added to team.');
    } catch (e: any) { setError(e?.message || 'Could not add team member.'); }
    finally { setSaving(false); }
  };

  const removeMember = async (userId: string) => {
    if (!activeOrgId || !selectedTeam) return;
    setSaving(true); setError('');
    try {
      await apiRequest(`/api/workspace-teams/${selectedTeam.id}/members/${userId}`, {
        method: 'DELETE', headers: { 'X-Organization-Id': activeOrgId },
      });
      await load(); showToast('Member removed from team.');
    } catch (e: any) { setError(e?.message || 'Could not remove team member.'); }
    finally { setSaving(false); }
  };

  const grantAccess = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!activeOrgId || !selectedTeam) return;
    setSaving(true); setError('');
    try {
      await apiRequest(`/api/workspace-teams/${selectedTeam.id}/access`, {
        method: 'POST', headers: { 'X-Organization-Id': activeOrgId },
        body: JSON.stringify({ moduleKey, projectId: projectId || null, accessLevel }),
      });
      await load(); showToast('Team access assigned.');
    } catch (e: any) { setError(e?.message || 'Could not assign team access.'); }
    finally { setSaving(false); }
  };

  const updateAccess = async (assignmentId: string, status: 'active'|'suspended'|'revoked') => {
    if (!activeOrgId || !selectedTeam) return;
    setSaving(true); setError('');
    try {
      await apiRequest(`/api/workspace-teams/${selectedTeam.id}/access/${assignmentId}`, {
        method: 'PATCH', headers: { 'X-Organization-Id': activeOrgId },
        body: JSON.stringify({ status }),
      });
      await load(); showToast(status === 'revoked' ? 'Team access revoked.' : 'Team access updated.');
    } catch (e: any) { setError(e?.message || 'Could not update team access.'); }
    finally { setSaving(false); }
  };

  if (!activeOrgId || activeOrgId === 'all' || !hasPermission('team.manage')) return null;

  return (
    <section className="bg-white border border-[#e6ece8] rounded-[13px] p-4 mb-5">
      <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
        <div>
          <h3 className="text-[14px] font-bold text-[#15221b] m-0">Workspace teams & project access</h3>
          <p className="text-[11px] text-[#718078] mt-1">Create named teams, add existing workspace members, and grant module access at workspace or project level.</p>
        </div>
        <span className="text-[10px] rounded-full bg-[#f1faf4] px-2.5 py-1 text-[#17683c]">Team-based access</span>
      </div>

      <form onSubmit={createTeam} className="grid grid-cols-1 md:grid-cols-[1fr_1.5fr_auto] gap-2 mb-4">
        <input value={teamName} onChange={(e) => setTeamName(e.target.value)} minLength={2} maxLength={100} placeholder="New team name" className="border border-[#dfe7e1] rounded-lg px-3 py-2 text-xs" required />
        <input value={teamDescription} onChange={(e) => setTeamDescription(e.target.value)} maxLength={500} placeholder="Team purpose (optional)" className="border border-[#dfe7e1] rounded-lg px-3 py-2 text-xs" />
        <button disabled={saving || teamName.trim().length < 2} className="rounded-lg bg-[#16834b] text-white px-4 py-2 text-xs font-bold disabled:opacity-50">{saving ? 'Saving…' : 'Create team'}</button>
      </form>

      {loading ? <p className="text-xs text-[#718078] py-4">Loading teams…</p> : (
        <div className="grid grid-cols-1 lg:grid-cols-[240px_1fr] gap-4">
          <div className="border border-[#e8eee9] rounded-lg p-2">
            <p className="text-[10px] uppercase tracking-wide font-bold text-[#718078] px-2 py-1">Teams ({teams.length})</p>
            {teams.length ? teams.map((team) => (
              <button key={team.id} type="button" onClick={() => setSelectedTeamId(team.id)} className={`w-full text-left rounded-lg px-3 py-2.5 mb-1 ${selectedTeam?.id === team.id ? 'bg-[#eef8f1] border border-[#cce7d4]' : 'hover:bg-[#f7faf8] border border-transparent'}`}>
                <strong className="block text-xs text-[#15221b]">{team.name}</strong>
                <span className="block text-[10px] text-[#718078] mt-0.5">{team.members.length} members · {team.accessAssignments.length} access rules</span>
              </button>
            )) : <p className="text-xs text-[#718078] px-2 py-3">No teams created yet.</p>}
          </div>

          <div className="min-w-0">
            {selectedTeam ? (
              <>
                <div className="mb-3">
                  <h4 className="text-sm font-bold text-[#15221b]">{selectedTeam.name}</h4>
                  <p className="text-[11px] text-[#718078]">{selectedTeam.description || 'No team description.'}</p>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mb-4">
                  <form onSubmit={addMember} className="border border-[#e8eee9] rounded-lg p-3 space-y-2">
                    <h5 className="text-xs font-bold text-[#15221b]">Add workspace member</h5>
                    <select value={selectedUserId} onChange={(e) => setSelectedUserId(e.target.value)} className="w-full border rounded-lg px-2 py-2 text-xs">
                      <option value="">Select a member</option>
                      {eligibleMembers.filter((member) => !selectedTeam.members.some((item) => item.userId === member.userId)).map((member) => (
                        <option key={member.userId} value={member.userId}>{member.fullName} · {member.email}</option>
                      ))}
                    </select>
                    <select value={roleInTeam} onChange={(e) => setRoleInTeam(e.target.value as 'lead'|'member')} className="w-full border rounded-lg px-2 py-2 text-xs">
                      <option value="member">Team member</option><option value="lead">Team lead</option>
                    </select>
                    <button disabled={saving || !selectedUserId} className="w-full rounded-lg border border-[#16834b] text-[#17683c] px-3 py-2 text-xs font-bold disabled:opacity-50">Add member</button>
                  </form>

                  <form onSubmit={grantAccess} className="border border-[#e8eee9] rounded-lg p-3 space-y-2">
                    <h5 className="text-xs font-bold text-[#15221b]">Assign module & project access</h5>
                    <select value={moduleKey} onChange={(e) => setModuleKey(e.target.value)} className="w-full border rounded-lg px-2 py-2 text-xs">
                      {availableModules.map(([key,label]) => <option key={key} value={key}>{label}</option>)}
                    </select>
                    <select value={projectId} onChange={(e) => setProjectId(e.target.value)} className="w-full border rounded-lg px-2 py-2 text-xs">
                      <option value="">Entire workspace</option>
                      {projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
                    </select>
                    <select value={accessLevel} onChange={(e) => setAccessLevel(e.target.value)} className="w-full border rounded-lg px-2 py-2 text-xs">
                      <option value="viewer">Viewer</option><option value="contributor">Contributor</option><option value="operator">Operator</option><option value="manager">Manager</option>
                    </select>
                    <button disabled={saving} className="w-full rounded-lg bg-[#16834b] text-white px-3 py-2 text-xs font-bold disabled:opacity-50">Assign access</button>
                  </form>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div className="border border-[#e8eee9] rounded-lg p-3">
                    <h5 className="text-xs font-bold text-[#15221b] mb-2">Team members</h5>
                    {selectedTeam.members.length ? selectedTeam.members.map((member) => (
                      <div key={member.userId} className="flex items-center justify-between gap-2 py-2 border-b last:border-0 border-[#eef2ef]">
                        <div className="min-w-0"><strong className="block text-xs truncate">{member.fullName}</strong><span className="block text-[10px] text-[#718078] truncate">{member.email} · {member.roleInTeam}</span></div>
                        <button type="button" disabled={saving} onClick={() => void removeMember(member.userId)} className="text-[10px] text-[#a34444] underline">Remove</button>
                      </div>
                    )) : <p className="text-xs text-[#718078]">No members in this team.</p>}
                  </div>

                  <div className="border border-[#e8eee9] rounded-lg p-3">
                    <h5 className="text-xs font-bold text-[#15221b] mb-2">Access assignments</h5>
                    {selectedTeam.accessAssignments.length ? selectedTeam.accessAssignments.map((assignment) => (
                      <div key={assignment.id} className="py-2 border-b last:border-0 border-[#eef2ef]">
                        <div className="flex items-center justify-between gap-2">
                          <strong className="text-xs">{assignment.module_key} · {assignment.projectName || 'Entire workspace'}</strong>
                          <span className="text-[10px] text-[#718078]">{assignment.access_level} · {assignment.status}</span>
                        </div>
                        {assignment.status !== 'revoked' && <button type="button" disabled={saving} onClick={() => void updateAccess(assignment.id, 'revoked')} className="text-[10px] text-[#a34444] underline mt-1">Revoke access</button>}
                      </div>
                    )) : <p className="text-xs text-[#718078]">No access assignments yet.</p>}
                  </div>
                </div>
              </>
            ) : <p className="text-xs text-[#718078] py-5">Create a team to manage members and access.</p>}
          </div>
        </div>
      )}
      {error && <p role="alert" className="text-xs text-[#b34848] mt-3">{error}</p>}
    </section>
  );
};
