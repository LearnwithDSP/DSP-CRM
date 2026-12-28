import type { Express, NextFunction, Response } from 'express';
import type { SupabaseClient } from '@supabase/supabase-js';
import { recordAuditLogDb } from './supabaseRepo.ts';

type Auth = (req: any, res: Response, next: NextFunction) => any;
type Authorize = (req: any, res: Response, orgId: string, permission?: string | string[]) => Promise<boolean>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MODULES = new Set(['content','crm','engagement','marketing','ads','inbox','automation','reports','intelligence','students','programmatic','finance','contracts']);
const LEVELS = new Set(['viewer','contributor','operator','manager']);
const CAPS = new Set(['view','create','edit','submit_for_review','approve','publish','delete','export','reply','manage']);
const DEFAULT_CAPS: Record<string, string[]> = {
  viewer: ['view'],
  contributor: ['view','create','edit','submit_for_review'],
  operator: ['view','create','edit','submit_for_review','reply','export'],
  manager: ['view','create','edit','submit_for_review','approve','publish','delete','export','reply','manage'],
};

const clean = (value: unknown, max = 300) => typeof value === 'string' ? value.trim().slice(0, max) : '';

export function registerWorkspaceTeamRoutes(
  app: Express,
  options: { serviceDb: SupabaseClient | null; requireAuth: Auth; assertOrgAccess: Authorize },
): void {
  const { serviceDb, requireAuth, assertOrgAccess } = options;

  app.get('/api/workspace-teams', requireAuth, async (req: any, res: Response, next: NextFunction) => {
    try {
      const orgId = clean(req.header('x-organization-id'), 64);
      if (!UUID.test(orgId)) return res.status(400).json({ error: 'Select one active workspace.' });
      if (!(await assertOrgAccess(req, res, orgId, ['team.manage', 'staff.manage', 'org.manage']))) return;
      if (!serviceDb) return res.status(503).json({ error: 'Team service unavailable.' });

      const { data: teams, error: teamError } = await serviceDb.from('workspace_teams')
        .select('*').eq('organization_id', orgId).eq('status', 'active').order('name');
      if (teamError) throw teamError;
      const teamIds = (teams || []).map((team: any) => team.id);
      const [memberRes, accessRes, orgMemberRes, projectRes] = await Promise.all([
        teamIds.length ? serviceDb.from('workspace_team_members').select('*').eq('organization_id', orgId).in('team_id', teamIds) : Promise.resolve({ data: [], error: null }),
        teamIds.length ? serviceDb.from('workspace_team_access_assignments').select('*').eq('organization_id', orgId).in('team_id', teamIds).order('created_at', { ascending: false }) : Promise.resolve({ data: [], error: null }),
        serviceDb.from('organization_members').select('user_id').eq('organization_id', orgId).eq('membership_status', 'active'),
        serviceDb.from('dsp_projects').select('id,name').eq('organization_id', orgId).neq('status', 'archived').order('name'),
      ]);
      if (memberRes.error || accessRes.error || orgMemberRes.error || projectRes.error) {
        throw memberRes.error || accessRes.error || orgMemberRes.error || projectRes.error;
      }
      const userIds = Array.from(new Set((orgMemberRes.data || []).map((row: any) => row.user_id)));
      const { data: profiles, error: profileError } = userIds.length
        ? await serviceDb.from('user_profiles').select('id,full_name,email').in('id', userIds)
        : { data: [], error: null };
      if (profileError) throw profileError;
      const profileMap = new Map((profiles || []).map((row: any) => [row.id, row]));
      const projectMap = new Map((projectRes.data || []).map((row: any) => [row.id, row.name]));
      const membersByTeam = new Map<string, any[]>();
      for (const row of memberRes.data || []) {
        const profile: any = profileMap.get(row.user_id) || {};
        const bucket = membersByTeam.get(row.team_id) || [];
        bucket.push({ userId: row.user_id, fullName: profile.full_name || profile.email || 'Workspace member', email: profile.email || '', roleInTeam: row.role_in_team, addedAt: row.created_at });
        membersByTeam.set(row.team_id, bucket);
      }
      const accessByTeam = new Map<string, any[]>();
      for (const row of accessRes.data || []) {
        const bucket = accessByTeam.get(row.team_id) || [];
        bucket.push({ ...row, projectName: row.project_id ? projectMap.get(row.project_id) || null : null });
        accessByTeam.set(row.team_id, bucket);
      }
      const eligibleMembers = (orgMemberRes.data || []).map((row: any) => {
        const profile: any = profileMap.get(row.user_id) || {};
        return { userId: row.user_id, fullName: profile.full_name || profile.email || 'Workspace member', email: profile.email || '' };
      }).filter((row: any) => row.email);
      return res.json({
        teams: (teams || []).map((team: any) => ({
          ...team,
          members: membersByTeam.get(team.id) || [],
          accessAssignments: accessByTeam.get(team.id) || [],
        })),
        eligibleMembers,
        projects: projectRes.data || [],
      });
    } catch (error) { next(error); }
  });

  app.post('/api/workspace-teams', requireAuth, async (req: any, res: Response, next: NextFunction) => {
    try {
      const orgId = clean(req.header('x-organization-id'), 64);
      if (!UUID.test(orgId)) return res.status(400).json({ error: 'Select one active workspace.' });
      if (!(await assertOrgAccess(req, res, orgId, ['team.manage', 'staff.manage', 'org.manage']))) return;
      if (!serviceDb) return res.status(503).json({ error: 'Team service unavailable.' });
      const name = clean(req.body?.name, 100);
      if (name.length < 2) return res.status(400).json({ error: 'Team name must contain at least 2 characters.' });
      const { data, error } = await serviceDb.from('workspace_teams').insert({
        organization_id: orgId,
        name,
        description: clean(req.body?.description, 500),
        created_by: req.user?.id || null,
      }).select('*').single();
      if (error) return res.status(error.code === '23505' ? 409 : 400).json({ error: error.code === '23505' ? 'A team with this name already exists.' : error.message });
      await recordAuditLogDb(serviceDb, { organizationId: orgId, actorUserId: req.user?.id, actorName: req.user?.fullName, action: 'WORKSPACE_TEAM_CREATED', entityType: 'workspace_teams', entityId: data.id, details: `Created team ${name}.` });
      return res.status(201).json(data);
    } catch (error) { next(error); }
  });

  app.post('/api/workspace-teams/:teamId/members', requireAuth, async (req: any, res: Response, next: NextFunction) => {
    try {
      const orgId = clean(req.header('x-organization-id'), 64);
      const teamId = clean(req.params.teamId, 64);
      if (!UUID.test(orgId) || !UUID.test(teamId)) return res.status(400).json({ error: 'Invalid workspace or team.' });
      if (!(await assertOrgAccess(req, res, orgId, ['team.manage', 'staff.manage', 'org.manage']))) return;
      if (!serviceDb) return res.status(503).json({ error: 'Team service unavailable.' });
      const { data: team } = await serviceDb.from('workspace_teams').select('id').eq('id', teamId).eq('organization_id', orgId).eq('status', 'active').maybeSingle();
      if (!team) return res.status(404).json({ error: 'Team not found in this workspace.' });
      const rawIds = Array.isArray(req.body?.userIds) ? req.body.userIds : [req.body?.userId];
      const userIds: string[] = Array.from(new Set<string>(rawIds.filter((id: unknown): id is string => typeof id === 'string' && UUID.test(id)))).slice(0, 100);
      if (!userIds.length) return res.status(400).json({ error: 'Select at least one active workspace member.' });
      const { data: memberships, error: membershipError } = await serviceDb.from('organization_members').select('user_id')
        .eq('organization_id', orgId).eq('membership_status', 'active').in('user_id', userIds);
      if (membershipError || !memberships || memberships.length !== userIds.length) return res.status(422).json({ error: 'Every team member must already belong to this workspace.' });
      const roleInTeam = req.body?.roleInTeam === 'lead' ? 'lead' : 'member';
      const rows = userIds.map((userId: string) => ({ organization_id: orgId, team_id: teamId, user_id: userId, role_in_team: roleInTeam, created_by: req.user?.id || null }));
      const { error } = await serviceDb.from('workspace_team_members').upsert(rows, { onConflict: 'organization_id,team_id,user_id' });
      if (error) return res.status(400).json({ error: error.message });
      await recordAuditLogDb(serviceDb, { organizationId: orgId, actorUserId: req.user?.id, actorName: req.user?.fullName, action: 'WORKSPACE_TEAM_MEMBERS_ADDED', entityType: 'workspace_teams', entityId: teamId, details: `Added ${userIds.length} member(s) to team ${teamId}.` });
      return res.json({ added: userIds.length });
    } catch (error) { next(error); }
  });

  app.delete('/api/workspace-teams/:teamId/members/:userId', requireAuth, async (req: any, res: Response, next: NextFunction) => {
    try {
      const orgId = clean(req.header('x-organization-id'), 64);
      const teamId = clean(req.params.teamId, 64);
      const userId = clean(req.params.userId, 64);
      if (!UUID.test(orgId) || !UUID.test(teamId) || !UUID.test(userId)) return res.status(400).json({ error: 'Invalid workspace, team, or member.' });
      if (!(await assertOrgAccess(req, res, orgId, ['team.manage', 'staff.manage', 'org.manage']))) return;
      if (!serviceDb) return res.status(503).json({ error: 'Team service unavailable.' });
      const { error } = await serviceDb.from('workspace_team_members').delete().eq('organization_id', orgId).eq('team_id', teamId).eq('user_id', userId);
      if (error) return res.status(400).json({ error: error.message });
      return res.json({ ok: true });
    } catch (error) { next(error); }
  });

  app.post('/api/workspace-teams/:teamId/access', requireAuth, async (req: any, res: Response, next: NextFunction) => {
    try {
      const orgId = clean(req.header('x-organization-id'), 64);
      const teamId = clean(req.params.teamId, 64);
      if (!UUID.test(orgId) || !UUID.test(teamId)) return res.status(400).json({ error: 'Invalid workspace or team.' });
      if (!(await assertOrgAccess(req, res, orgId, ['team.manage', 'staff.manage', 'org.manage']))) return;
      if (!serviceDb) return res.status(503).json({ error: 'Team service unavailable.' });
      const { data: team } = await serviceDb.from('workspace_teams').select('id').eq('id', teamId).eq('organization_id', orgId).eq('status', 'active').maybeSingle();
      if (!team) return res.status(404).json({ error: 'Team not found in this workspace.' });
      const moduleKey = clean(req.body?.moduleKey, 40);
      if (!MODULES.has(moduleKey)) return res.status(400).json({ error: 'Select a valid application module.' });
      const accessLevel = LEVELS.has(req.body?.accessLevel) ? req.body.accessLevel : 'viewer';
      const rawCaps = Array.isArray(req.body?.capabilities) ? req.body.capabilities : DEFAULT_CAPS[accessLevel];
      const allowedForLevel = new Set(DEFAULT_CAPS[accessLevel]);
      const capabilities = Array.from(new Set(rawCaps
        .map((cap: unknown) => clean(cap, 40))
        .filter((cap: string) => CAPS.has(cap) && allowedForLevel.has(cap))));
      if (!capabilities.length) capabilities.push('view');
      const projectId = clean(req.body?.projectId, 64) || null;
      if (projectId) {
        if (!UUID.test(projectId)) return res.status(400).json({ error: 'Invalid project.' });
        const { data: project } = await serviceDb.from('dsp_projects').select('id').eq('id', projectId).eq('organization_id', orgId).maybeSingle();
        if (!project) return res.status(404).json({ error: 'Project not found in this workspace.' });
      }
      const startsAt = req.body?.startsAt && !Number.isNaN(Date.parse(req.body.startsAt)) ? new Date(req.body.startsAt).toISOString() : new Date().toISOString();
      const expiresAt = req.body?.expiresAt && !Number.isNaN(Date.parse(req.body.expiresAt)) ? new Date(req.body.expiresAt).toISOString() : null;
      if (expiresAt && Date.parse(expiresAt) <= Date.parse(startsAt)) return res.status(400).json({ error: 'Expiration must be after the start date.' });
      const { data, error } = await serviceDb.from('workspace_team_access_assignments').insert({
        organization_id: orgId, team_id: teamId, project_id: projectId, module_key: moduleKey,
        access_level: accessLevel, capabilities, status: 'active', starts_at: startsAt,
        expires_at: expiresAt, notes: clean(req.body?.notes, 500), assigned_by: req.user?.id || null,
      }).select('*').single();
      if (error) return res.status(400).json({ error: error.message });
      await recordAuditLogDb(serviceDb, { organizationId: orgId, actorUserId: req.user?.id, actorName: req.user?.fullName, action: 'WORKSPACE_TEAM_ACCESS_GRANTED', entityType: 'workspace_team_access_assignments', entityId: data.id, details: `Granted ${accessLevel} ${moduleKey} access to team ${teamId}.` });
      return res.status(201).json(data);
    } catch (error) { next(error); }
  });

  app.patch('/api/workspace-teams/:teamId/access/:assignmentId', requireAuth, async (req: any, res: Response, next: NextFunction) => {
    try {
      const orgId = clean(req.header('x-organization-id'), 64);
      const teamId = clean(req.params.teamId, 64);
      const assignmentId = clean(req.params.assignmentId, 64);
      if (!UUID.test(orgId) || !UUID.test(teamId) || !UUID.test(assignmentId)) return res.status(400).json({ error: 'Invalid workspace, team, or assignment.' });
      if (!(await assertOrgAccess(req, res, orgId, ['team.manage', 'staff.manage', 'org.manage']))) return;
      if (!serviceDb) return res.status(503).json({ error: 'Team service unavailable.' });
      const status = req.body?.status;
      if (!['active','suspended','revoked'].includes(status)) return res.status(400).json({ error: 'Invalid access status.' });
      const patch: Record<string, any> = { status, updated_at: new Date().toISOString() };
      if (status === 'revoked') { patch.revoked_at = new Date().toISOString(); patch.revoked_by = req.user?.id || null; }
      const { data, error } = await serviceDb.from('workspace_team_access_assignments').update(patch)
        .eq('id', assignmentId).eq('team_id', teamId).eq('organization_id', orgId).select('*').single();
      if (error || !data) return res.status(400).json({ error: error?.message || 'Unable to update team access.' });
      return res.json(data);
    } catch (error) { next(error); }
  });
}
