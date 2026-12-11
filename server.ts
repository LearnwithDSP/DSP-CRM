import 'dotenv/config';
import express, { Request, Response, NextFunction } from 'express';
import crypto from 'node:crypto';
import path from 'node:path';
import { createClient } from '@supabase/supabase-js';
import {
  dbStore,
  hashPassword,
  verifyPassword,
  logAudit,
  getAccessibleOrganizationsForUser,
  canUserAccessOrganization,
  getUserPermissionsForOrganization,
  ROLE_PERMISSIONS,
} from './server/dataStore';
import { runAiOrchestrator, AI_AGENTS } from './server/aiOrchestrator';
import type {
  UserProfile,
  PipelineStageName,
  CommercialModel,
  CurrencyCode,
  SupplyRoute,
  BiddingStrategy,
  AdFormatKey,
} from './src/types/dspSmart';

const PORT = Number(process.env.PORT) || 3000;
const SIGNING_SECRET =
  process.env.SESSION_SIGNING_SECRET?.trim() || crypto.randomBytes(32).toString('hex');

const SUPABASE_URL = process.env.SUPABASE_URL?.trim() || '';
const SUPABASE_SERVICE_ROLE_KEY =
  process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ||
  process.env.SUPABASE_SECRET_KEY?.trim() ||
  '';
const SUPABASE_ANON_KEY =
  process.env.SUPABASE_ANON_KEY?.trim() ||
  process.env.SUPABASE_PUBLISHABLE_KEY?.trim() ||
  '';

const isSupabaseServerConfigured = Boolean(
  SUPABASE_URL &&
    SUPABASE_URL.startsWith('https://') &&
    !SUPABASE_URL.includes('your-dsp-smart-project') &&
    !SUPABASE_URL.includes('your-project-ref') &&
    !SUPABASE_URL.includes('your-project-id') &&
    (SUPABASE_SERVICE_ROLE_KEY || SUPABASE_ANON_KEY)
);

const supabaseServer = isSupabaseServerConfigured
  ? createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY || SUPABASE_ANON_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    })
  : null;

function buildAllowedOrigins(): Set<string> {
  const origins = new Set<string>(['http://localhost:3000', 'http://127.0.0.1:3000']);
  const candidates = [
    process.env.APP_URL,
    process.env.FRONTEND_URL,
    process.env.APP_BASE_URL,
    process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : undefined,
  ];
  for (const raw of candidates) {
    const val = raw?.trim();
    if (!val || val.startsWith('MY_')) continue;
    try {
      const parsed = new URL(val);
      origins.add(parsed.origin);
    } catch {
      // Ignore malformed origin placeholders
    }
  }
  return origins;
}

interface TokenPayload {
  sub: string;
  email: string;
  exp: number;
}

function signSessionToken(user: UserProfile): string {
  const payload: TokenPayload = {
    sub: user.id,
    email: user.email,
    exp: Date.now() + 1000 * 60 * 60 * 12, // 12 hours
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', SIGNING_SECRET)
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

function verifySessionToken(token: string): TokenPayload | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  const expected = crypto
    .createHmac('sha256', SIGNING_SECRET)
    .update(encoded)
    .digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as TokenPayload;
    if (!parsed.sub || Date.now() > parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}

interface AuthedRequest extends Request {
  user?: UserProfile;
}

async function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!token) {
    return res.status(401).json({ error: 'Authentication required.' });
  }

  // 1. Check local HMAC session token
  const localPayload = verifySessionToken(token);
  if (localPayload) {
    const foundUser = dbStore.users.find((u) => u.id === localPayload.sub);
    if (!foundUser) {
      return res.status(401).json({ error: 'Session user not found.' });
    }
    const { passwordHash: _, ...safeUser } = foundUser;
    req.user = safeUser;
    return next();
  }

  // 2. Fallback: verify Supabase Auth JWT if configured
  if (supabaseServer) {
    try {
      const { data, error } = await supabaseServer.auth.getUser(token);
      if (!error && data.user) {
        let localUser = dbStore.users.find((u) => u.email.toLowerCase() === data.user.email?.toLowerCase());
        if (!localUser) {
          localUser = {
            id: data.user.id,
            fullName: (data.user.user_metadata?.full_name as string) || data.user.email || 'Workspace User',
            email: data.user.email || '',
            avatarInitials: ((data.user.email || 'U').slice(0, 2)).toUpperCase(),
            isPlatformSuperAdmin: false,
            passwordHash: '',
          };
          dbStore.users.push(localUser);
        }
        const { passwordHash: _, ...safeUser } = localUser;
        req.user = safeUser;
        return next();
      }
    } catch {
      // fall through to 401
    }
  }

  return res.status(401).json({ error: 'Invalid or expired authentication token.' });
}

function assertOrgAccess(req: AuthedRequest, res: Response, orgId: string, requiredPerm?: string): boolean {
  const user = req.user;
  if (!user) {
    res.status(401).json({ error: 'Authentication required.' });
    return false;
  }
  if (orgId === 'all') {
    if (!user.isPlatformSuperAdmin) {
      res.status(403).json({ error: 'Agency-wide cross-tenant view requires platform administrator privileges.' });
      return false;
    }
    return true;
  }
  if (!canUserAccessOrganization(user, orgId)) {
    res.status(403).json({ error: 'Access denied: you are not an active member or assigned agency staff for this workspace.' });
    return false;
  }
  if (requiredPerm) {
    const perms = getUserPermissionsForOrganization(user, orgId);
    if (!perms.includes('*') && !perms.includes(requiredPerm)) {
      res.status(403).json({ error: `Permission denied: missing "${requiredPerm}" authorization.` });
      return false;
    }
  }
  return true;
}

// Strict SSRF validation for Supabase-to-Supabase source connector
function validateSafeSupabaseSourceUrl(rawUrl: string): URL {
  const parsed = new URL(rawUrl.trim());
  if (parsed.protocol !== 'https:') {
    throw new Error('Source project URL must use HTTPS.');
  }
  const host = parsed.hostname.toLowerCase();
  const blockedHosts = ['localhost', '127.0.0.1', '::1', '0.0.0.0', '169.254.169.254'];
  if (
    blockedHosts.includes(host) ||
    host.startsWith('10.') ||
    host.startsWith('192.168.') ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
  ) {
    throw new Error('Private or loopback network hosts are blocked.');
  }
  if (!host.endsWith('.supabase.co') && !host.endsWith('.supabase.in')) {
    throw new Error('Only verified Supabase project hosts (*.supabase.co / *.supabase.in) are permitted.');
  }
  return parsed;
}

export function createApiApp(): express.Express {
  const app = express();
  const allowedOrigins = buildAllowedOrigins();

  app.set('trust proxy', 1);
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');

    const origin = req.headers.origin;
    if (origin && allowedOrigins.has(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,PUT,DELETE,OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Organization-Id');
    }
    if (req.method === 'OPTIONS') {
      return res.sendStatus(204);
    }
    next();
  });
  app.use(express.json({ limit: '4mb' }));

  // ---------------------------------------------------------------------------
  // PUBLIC HEALTH & AUTH ENDPOINTS
  // ---------------------------------------------------------------------------
  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      product: 'DSP SMART',
      supabaseConfigured: isSupabaseServerConfigured,
      aiProviders: {
        gemini: Boolean(process.env.GEMINI_API_KEY?.trim()),
        openai: Boolean(process.env.OPENAI_API_KEY?.trim()),
      },
    });
  });

  app.get('/api/auth/status', (_req, res) => {
    res.json({
      adminClaimed: dbStore.adminClaimed,
      supabaseConfigured: isSupabaseServerConfigured,
      aiConfigured: Boolean(process.env.GEMINI_API_KEY?.trim() || process.env.OPENAI_API_KEY?.trim()),
      demoUsers: dbStore.users.map((u) => ({
        email: u.email,
        fullName: u.fullName,
        isPlatformSuperAdmin: u.isPlatformSuperAdmin,
      })),
    });
  });

  // One-time first-run admin setup/claim route (locks itself once claimed or when ADMIN_PASSCODE is set)
  app.post('/api/auth/claim-admin', (req, res) => {
    if (dbStore.adminClaimed) {
      return res.status(409).json({ error: 'Platform administrator access has already been claimed. Please sign in.' });
    }
    const { password, fullName } = req.body || {};
    if (typeof password !== 'string' || password.length < 8) {
      return res.status(400).json({ error: 'Choose an administrator password of at least 8 characters.' });
    }
    const hash = hashPassword(password);
    dbStore.users.forEach((u) => {
      u.passwordHash = hash;
    });
    if (typeof fullName === 'string' && fullName.trim().length > 1) {
      const owner = dbStore.users[0];
      owner.fullName = fullName.trim();
      owner.avatarInitials = fullName
        .trim()
        .split(/\s+/)
        .slice(0, 2)
        .map((p) => p[0])
        .join('')
        .toUpperCase();
    }
    dbStore.adminClaimed = true;

    const owner = dbStore.users[0];
    const { passwordHash: _, ...safeUser } = owner;
    const token = signSessionToken(safeUser);
    logAudit(null, safeUser.fullName, 'ADMIN_CLAIMED', 'user_profiles', 'Initial platform administrator credentials claimed.', safeUser.id);
    return res.json({ token, user: safeUser });
  });

  app.post('/api/auth/login', (req, res) => {
    const { email, password } = req.body || {};
    if (!dbStore.adminClaimed) {
      return res.status(412).json({ error: 'Initial administrator setup is required before signing in.' });
    }
    if (typeof email !== 'string' || typeof password !== 'string') {
      return res.status(400).json({ error: 'Email and password are required.' });
    }
    const user = dbStore.users.find((u) => u.email.toLowerCase() === email.trim().toLowerCase());
    if (!user || !user.passwordHash || !verifyPassword(password, user.passwordHash)) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }
    const { passwordHash: _, ...safeUser } = user;
    const token = signSessionToken(safeUser);
    logAudit(null, safeUser.fullName, 'USER_LOGIN', 'user_profiles', 'Authenticated via email & password.', safeUser.id);
    return res.json({ token, user: safeUser });
  });

  // Self-service SaaS registration: creates user + new isolated client organization
  app.post('/api/auth/register', (req, res) => {
    const { fullName, email, password, organizationName, industry } = req.body || {};
    if (
      typeof fullName !== 'string' ||
      typeof email !== 'string' ||
      typeof password !== 'string' ||
      typeof organizationName !== 'string'
    ) {
      return res.status(400).json({ error: 'Full name, email, password, and organization name are required.' });
    }
    if (password.length < 8) {
      return res.status(400).json({ error: 'Password must be at least 8 characters.' });
    }
    const normalizedEmail = email.trim().toLowerCase();
    if (dbStore.users.some((u) => u.email.toLowerCase() === normalizedEmail)) {
      return res.status(409).json({ error: 'An account with this email already exists.' });
    }

    const userId = `usr-${Date.now()}`;
    const orgId = `org-${Date.now()}`;
    const initials = fullName
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((x) => x[0])
      .join('')
      .toUpperCase();

    const newUser = {
      id: userId,
      fullName: fullName.trim(),
      email: normalizedEmail,
      avatarInitials: initials || 'U',
      isPlatformSuperAdmin: false,
      passwordHash: hashPassword(password),
    };
    dbStore.users.push(newUser);

    const slug = organizationName
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '');

    dbStore.organizations.push({
      id: orgId,
      name: organizationName.trim(),
      slug: `${slug || 'workspace'}-${Date.now().toString().slice(-4)}`,
      organizationType: 'client',
      commercialModel: 'self_service',
      status: 'trial',
      industry: (industry || 'General Business').trim(),
      timezone: 'Africa/Lagos',
      currency: 'NGN',
      monthlyValueMinor: 0,
      healthNote: 'Self-service trial workspace',
      healthState: 'Trial',
      entitledModules: ['crm', 'marketing', 'content', 'ai', 'reports'],
      autonomyMode: 'draft_and_approve',
      createdAt: new Date().toISOString(),
    });

    dbStore.memberships.push({
      id: `mem-${Date.now()}`,
      organizationId: orgId,
      userId,
      roleKey: 'client_owner',
      roleLabel: 'Client Owner',
      permissions: ROLE_PERMISSIONS.client_owner,
      status: 'active',
    });

    const { passwordHash: _, ...safeUser } = newUser;
    const token = signSessionToken(safeUser);
    logAudit(orgId, safeUser.fullName, 'SAAS_SIGNUP', 'organizations', `Self-service workspace "${organizationName}" registered.`, orgId);
    return res.status(201).json({ token, user: safeUser, defaultOrgId: orgId });
  });

  // ---------------------------------------------------------------------------
  // PROTECTED MULTI-TENANT ROUTES
  // ---------------------------------------------------------------------------
  app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const accessibleOrgs = getAccessibleOrganizationsForUser(user);
    const memberships = dbStore.memberships.filter((m) => m.userId === user.id);
    const assignments = dbStore.agencyAssignments.filter((a) => a.staffUserId === user.id && a.status === 'active');
    res.json({
      user,
      organizations: accessibleOrgs,
      memberships,
      assignments,
      agents: AI_AGENTS,
      plans: dbStore.subscriptionPlans,
    });
  });

  app.get('/api/workspace/:orgId/bootstrap', requireAuth, (req: AuthedRequest, res) => {
    const orgId = String(req.params.orgId);
    if (!assertOrgAccess(req, res, orgId)) return;

    const user = req.user!;
    const isAll = orgId === 'all';
    const filterByOrg = <T extends { organizationId: string }>(items: T[]) =>
      isAll ? items : items.filter((item) => item.organizationId === orgId);

    const permissions = isAll
      ? ['*']
      : getUserPermissionsForOrganization(user, orgId);

    const canReadFinance = permissions.includes('*') || permissions.includes('finance.read');

    res.json({
      activeOrganizationId: orgId,
      permissions,
      organizations: getAccessibleOrganizationsForUser(user),
      contacts: filterByOrg(dbStore.contacts),
      opportunities: filterByOrg(dbStore.opportunities),
      activities: filterByOrg(dbStore.activities),
      tasksAndApprovals: filterByOrg(dbStore.tasksAndApprovals),
      campaigns: filterByOrg(dbStore.campaigns),
      inboxThreads: filterByOrg(dbStore.inboxThreads),
      contentPosts: filterByOrg(dbStore.contentPosts),
      adCampaigns: filterByOrg(dbStore.adCampaigns),
      workflows: filterByOrg(dbStore.workflows),
      integrations: filterByOrg(dbStore.integrations),
      financeTransactions: canReadFinance ? filterByOrg(dbStore.financeTransactions) : [],
      students: filterByOrg(dbStore.students),
      programmaticCampaigns: filterByOrg(dbStore.programmaticCampaigns),
      publishers: user.isPlatformSuperAdmin
        ? dbStore.publishers
        : dbStore.publishers.map((p) => ({ ...p, accruedEarningsMinor: 0, contactEmail: '' })),
      publisherProperties: dbStore.publisherProperties,
      publisherPlacements: dbStore.publisherPlacements,
      supplyPartners: user.isPlatformSuperAdmin
        ? dbStore.supplyPartners
        : dbStore.supplyPartners.map((s) => ({ ...s, commercialTerms: 'Configured on platform' })),
      importJobs: isAll
        ? dbStore.importJobs
        : dbStore.importJobs.filter((j) => j.destinationOrgId === orgId),
      aiExecutions: filterByOrg(dbStore.aiExecutions),
      agencyAssignments: isAll
        ? dbStore.agencyAssignments
        : dbStore.agencyAssignments.filter((a) => a.clientOrgId === orgId || a.agencyOrgId === orgId),
      teamMembers: dbStore.memberships
        .filter((m) => isAll || m.organizationId === orgId)
        .map((m) => {
          const u = dbStore.users.find((usr) => usr.id === m.userId);
          return {
            ...m,
            fullName: u?.fullName || 'Team Member',
            email: u?.email || '',
            avatarInitials: u?.avatarInitials || 'TM',
          };
        }),
      auditLogs: dbStore.auditLogs.filter((a) => isAll || a.organizationId === orgId || a.organizationId === null).slice(0, 40),
    });
  });

  // Create new client workspace (Agency Admin / Super Admin)
  app.post('/api/workspaces', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    if (!user.isPlatformSuperAdmin) {
      return res.status(403).json({ error: 'Only platform or agency owners can create new client workspaces.' });
    }
    const { name, industry, commercialModel, monthlyValueNaira } = req.body || {};
    if (typeof name !== 'string' || !name.trim()) {
      return res.status(400).json({ error: 'Organization name is required.' });
    }
    const model: CommercialModel = ['agency_managed', 'hybrid', 'self_service'].includes(commercialModel)
      ? commercialModel
      : 'agency_managed';

    const orgId = `org-${Date.now()}`;
    const monthlyValueMinor = Math.max(0, Math.round(Number(monthlyValueNaira || 0) * 100));
    const newOrg = {
      id: orgId,
      name: name.trim(),
      slug: `${name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${Date.now().toString().slice(-4)}`,
      organizationType: 'client' as const,
      commercialModel: model,
      status: model === 'self_service' ? ('trial' as const) : ('active' as const),
      industry: (industry || 'General Business').trim(),
      timezone: 'Africa/Lagos',
      currency: 'NGN' as const,
      monthlyValueMinor,
      healthNote: 'Workspace initialized',
      healthState: model === 'self_service' ? ('Trial' as const) : ('Active' as const),
      entitledModules: ['crm', 'marketing', 'content', 'ads', 'inbox', 'ai', 'automation', 'finance', 'integrations', 'reports'],
      autonomyMode: 'draft_and_approve' as const,
      createdAt: new Date().toISOString(),
    };
    dbStore.organizations.push(newOrg);

    if (model !== 'self_service') {
      dbStore.agencyAssignments.push({
        id: `asg-${Date.now()}`,
        agencyOrgId: 'org-dsp',
        clientOrgId: orgId,
        staffUserId: user.id,
        staffName: user.fullName,
        assignmentRole: 'Account Manager',
        relationshipType: model === 'hybrid' ? 'hybrid' : 'managed',
        status: 'active',
      });
    }

    logAudit(orgId, user.fullName, 'WORKSPACE_CREATED', 'organizations', `Created ${model} workspace "${newOrg.name}".`, orgId);
    res.status(201).json(newOrg);
  });

  // CRM: Create contact + optional opportunity with duplicate check
  app.post('/api/crm/opportunities', requireAuth, (req: AuthedRequest, res) => {
    const orgId = String(req.headers['x-organization-id'] || req.body?.organizationId || '');
    if (!orgId || orgId === 'all') {
      return res.status(400).json({ error: 'Select a specific workspace before creating a CRM record.' });
    }
    if (!assertOrgAccess(req, res, orgId, 'crm.write')) return;

    const { firstName, lastName, email, phone, company, leadSource, interestedProduct, estimatedValueNaira, nextAction, notes } = req.body || {};
    if (!firstName || (!email && !phone)) {
      return res.status(400).json({ error: 'First name and at least an email or phone number are required.' });
    }

    const normEmail = (email || '').trim().toLowerCase();
    const normPhone = (phone || '').replace(/\s+/g, '');

    // Deduplicate contact inside active organization ONLY
    let contact = dbStore.contacts.find(
      (c) =>
        c.organizationId === orgId &&
        ((normEmail && c.email.toLowerCase() === normEmail) ||
          (normPhone && c.phone.replace(/\s+/g, '') === normPhone))
    );

    if (!contact) {
      contact = {
        id: `ct-${Date.now()}`,
        organizationId: orgId,
        firstName: String(firstName).trim(),
        lastName: String(lastName || '').trim(),
        email: normEmail,
        phone: String(phone || '').trim(),
        company: String(company || '').trim(),
        position: 'Decision Maker',
        country: 'Nigeria',
        city: 'Lagos',
        leadSource: String(leadSource || 'Website'),
        tags: [],
        assignedOwnerName: req.user!.fullName,
        consentStatus: 'opted_in',
        notes: String(notes || ''),
        createdAt: new Date().toISOString(),
      };
      dbStore.contacts.unshift(contact);
    }

    const oppId = `opp-${Date.now()}`;
    const valueMinor = Math.max(0, Math.round(Number(estimatedValueNaira || 0) * 100));
    const opportunity = {
      id: oppId,
      organizationId: orgId,
      contactId: contact.id,
      contactName: `${contact.firstName} ${contact.lastName}`.trim(),
      contactEmail: contact.email,
      contactPhone: contact.phone,
      title: String(interestedProduct || 'Growth Engagement'),
      interestedProduct: String(interestedProduct || 'Growth Engagement'),
      leadSource: String(leadSource || 'Website'),
      qualificationStatus: 'pending' as const,
      leadScore: 72,
      assignedOwnerName: req.user!.fullName,
      stageName: 'New Lead' as PipelineStageName,
      nextFollowUp: new Date(Date.now() + 86400000).toISOString().split('T')[0],
      nextAction: String(nextAction || 'Initial qualification call'),
      estimatedValueMinor: valueMinor,
      currency: 'NGN' as const,
      notes: String(notes || ''),
      createdAt: new Date().toISOString(),
    };
    dbStore.opportunities.unshift(opportunity);

    dbStore.activities.unshift({
      id: `act-${Date.now()}`,
      organizationId: orgId,
      contactId: contact.id,
      opportunityId: oppId,
      actorName: req.user!.fullName,
      activityType: 'note',
      title: 'Lead & opportunity created',
      details: `${opportunity.contactName} · ${opportunity.title}`,
      createdAt: new Date().toISOString(),
    });

    logAudit(orgId, req.user!.fullName, 'OPPORTUNITY_CREATED', 'opportunities', `Created lead for ${opportunity.contactName}`, oppId);
    res.status(201).json({ contact, opportunity });
  });

  app.patch('/api/crm/opportunities/:id/stage', requireAuth, (req: AuthedRequest, res) => {
    const opp = dbStore.opportunities.find((o) => o.id === req.params.id);
    if (!opp) return res.status(404).json({ error: 'Opportunity not found.' });
    if (!assertOrgAccess(req, res, opp.organizationId, 'crm.write')) return;

    const { stageName, nextAction } = req.body || {};
    const validStages: PipelineStageName[] = [
      'New Lead',
      'Contacted',
      'Qualified',
      'Consultation/Demo',
      'Proposal Sent',
      'Negotiation',
      'Won',
      'Lost',
      'Nurturing',
    ];
    if (!validStages.includes(stageName)) {
      return res.status(400).json({ error: 'Invalid pipeline stage.' });
    }
    const prev = opp.stageName;
    opp.stageName = stageName;
    if (nextAction) opp.nextAction = String(nextAction);

    dbStore.activities.unshift({
      id: `act-${Date.now()}`,
      organizationId: opp.organizationId,
      contactId: opp.contactId,
      opportunityId: opp.id,
      actorName: req.user!.fullName,
      activityType: 'status_change',
      title: `Stage changed: ${prev} -> ${stageName}`,
      details: `Updated by ${req.user!.fullName}`,
      createdAt: new Date().toISOString(),
    });

    logAudit(opp.organizationId, req.user!.fullName, 'STAGE_UPDATED', 'opportunities', `${opp.contactName}: ${prev} -> ${stageName}`, opp.id);
    res.json(opp);
  });

  // Tasks & Approvals
  app.patch('/api/tasks/:id', requireAuth, (req: AuthedRequest, res) => {
    const item = dbStore.tasksAndApprovals.find((t) => t.id === req.params.id);
    if (!item) return res.status(404).json({ error: 'Item not found.' });
    if (!assertOrgAccess(req, res, item.organizationId)) return;

    const { status } = req.body || {};
    if (!['pending', 'in_progress', 'approved', 'rejected', 'completed'].includes(status)) {
      return res.status(400).json({ error: 'Invalid status.' });
    }
    if (item.itemKind === 'approval' && ['approved', 'rejected'].includes(status)) {
      const perms = getUserPermissionsForOrganization(req.user!, item.organizationId);
      if (!perms.includes('*') && !perms.includes('approvals.review')) {
        return res.status(403).json({ error: 'You do not have approval sign-off permissions for this workspace.' });
      }
    }
    item.status = status;
    logAudit(item.organizationId, req.user!.fullName, `TASK_${status.toUpperCase()}`, 'tasks_and_approvals', item.title, item.id);
    res.json(item);
  });

  // Marketing Campaigns
  app.post('/api/marketing/campaigns', requireAuth, (req: AuthedRequest, res) => {
    const orgId = String(req.headers['x-organization-id'] || req.body?.organizationId || '');
    if (!orgId || orgId === 'all') return res.status(400).json({ error: 'Select a specific workspace.' });
    if (!assertOrgAccess(req, res, orgId, 'marketing.write')) return;

    const { name, channel, audienceSegment, subjectOrTemplate, bodyContent } = req.body || {};
    if (!name || !channel) return res.status(400).json({ error: 'Campaign name and channel are required.' });

    const campaign = {
      id: `cmp-${Date.now()}`,
      organizationId: orgId,
      name: String(name).trim(),
      channel: channel as 'email' | 'whatsapp' | 'multi_channel',
      status: 'pending_approval' as const,
      audienceSegment: String(audienceSegment || 'Opted-in Contacts'),
      subjectOrTemplate: String(subjectOrTemplate || ''),
      bodyContent: String(bodyContent || ''),
      sentCount: 0,
      deliveredCount: 0,
      clicksOrReplies: 0,
      createdAt: new Date().toISOString(),
    };
    dbStore.campaigns.unshift(campaign);

    const org = dbStore.organizations.find((o) => o.id === orgId);
    dbStore.tasksAndApprovals.unshift({
      id: `ta-cmp-${Date.now()}`,
      organizationId: orgId,
      organizationName: org?.name || 'Workspace',
      itemKind: 'approval',
      category: 'Marketing',
      title: `Approve ${campaign.channel.toUpperCase()} campaign: ${campaign.name}`,
      description: `Consent-checked audience: ${campaign.audienceSegment}. Requires approval before provider dispatch.`,
      assignedToName: req.user!.fullName,
      dueLabel: 'Pending sign-off',
      priority: 'high',
      status: 'pending',
      createdAt: new Date().toISOString(),
    });

    logAudit(orgId, req.user!.fullName, 'CAMPAIGN_DRAFTED', 'marketing_campaigns', campaign.name, campaign.id);
    res.status(201).json(campaign);
  });

  // Unified Inbox message recording (never fakes external delivery when provider unconfigured)
  app.post('/api/inbox/threads/:id/messages', requireAuth, (req: AuthedRequest, res) => {
    const thread = dbStore.inboxThreads.find((t) => t.id === req.params.id);
    if (!thread) return res.status(404).json({ error: 'Conversation thread not found.' });
    if (!assertOrgAccess(req, res, thread.organizationId, 'inbox.write')) return;

    const { body } = req.body || {};
    if (typeof body !== 'string' || !body.trim()) {
      return res.status(400).json({ error: 'Message body is required.' });
    }
    if (thread.status === 'opted_out') {
      return res.status(422).json({ error: 'Contact has opted out. Outbound messaging is blocked.' });
    }

    const msg = {
      id: `msg-${Date.now()}`,
      direction: 'outbound' as const,
      senderName: req.user!.fullName,
      body: body.trim(),
      deliveryStatus: 'pending_provider' as const,
      createdAt: new Date().toISOString(),
    };
    thread.messages.push(msg);
    thread.preview = body.trim().slice(0, 60);
    thread.timeLabel = 'Just now';

    logAudit(thread.organizationId, req.user!.fullName, 'INBOX_MESSAGE_QUEUED', 'inbox_messages', `Queued ${thread.channel} message (awaiting provider API dispatch)`, msg.id);
    res.status(201).json({
      message: msg,
      providerNotice: 'Saved to thread as pending_provider. Live external dispatch activates once provider webhook/token credentials are configured in Integrations.',
    });
  });

  // Content Studio
  app.post('/api/content/posts', requireAuth, (req: AuthedRequest, res) => {
    const orgId = String(req.headers['x-organization-id'] || req.body?.organizationId || '');
    if (!orgId || orgId === 'all') return res.status(400).json({ error: 'Select a specific workspace.' });
    if (!assertOrgAccess(req, res, orgId, 'content.write')) return;

    const { platform, format, title, caption, dayLabel } = req.body || {};
    if (!title || !platform) return res.status(400).json({ error: 'Title and platform are required.' });
    const org = dbStore.organizations.find((o) => o.id === orgId);

    const post = {
      id: `cnt-${Date.now()}`,
      organizationId: orgId,
      organizationName: org?.name || 'Workspace',
      platform,
      format: format || 'static',
      title: String(title).trim(),
      caption: String(caption || ''),
      hashtags: [],
      dayLabel: String(dayLabel || 'Fri 11'),
      status: 'awaiting_approval' as const,
    };
    dbStore.contentPosts.unshift(post);
    logAudit(orgId, req.user!.fullName, 'CONTENT_CREATED', 'content_posts', `${post.platform} ${post.format}: ${post.title}`, post.id);
    res.status(201).json(post);
  });

  // Advertising proposals (human approval gate enforced)
  app.post('/api/ads/campaigns', requireAuth, (req: AuthedRequest, res) => {
    const orgId = String(req.headers['x-organization-id'] || req.body?.organizationId || '');
    if (!orgId || orgId === 'all') return res.status(400).json({ error: 'Select a specific workspace.' });
    if (!assertOrgAccess(req, res, orgId, 'ads.write')) return;

    const { platform, campaignName, objective, dailyBudgetNaira } = req.body || {};
    if (!campaignName || !platform) return res.status(400).json({ error: 'Campaign name and platform are required.' });
    const org = dbStore.organizations.find((o) => o.id === orgId);

    const ad = {
      id: `ad-${Date.now()}`,
      organizationId: orgId,
      organizationName: org?.name || 'Workspace',
      platform,
      campaignName: String(campaignName).trim(),
      objective: String(objective || 'Lead Generation'),
      dailyBudgetMinor: Math.max(0, Math.round(Number(dailyBudgetNaira || 10000) * 100)),
      reportedSpendMinor: 0,
      currency: 'NGN' as const,
      trackedConversions: 0,
      status: 'pending_approval' as const,
    };
    dbStore.adCampaigns.unshift(ad);

    dbStore.tasksAndApprovals.unshift({
      id: `ta-ad-${Date.now()}`,
      organizationId: orgId,
      organizationName: org?.name || 'Workspace',
      itemKind: 'approval',
      category: 'Advertising',
      title: `Approve ad proposal: ${ad.campaignName}`,
      description: `Platform: ${ad.platform} · Daily budget: ₦${(ad.dailyBudgetMinor / 100).toLocaleString()}`,
      assignedToName: req.user!.fullName,
      dueLabel: 'Requires approval',
      priority: 'high',
      status: 'pending',
      createdAt: new Date().toISOString(),
    });

    logAudit(orgId, req.user!.fullName, 'AD_PROPOSAL_CREATED', 'ad_campaigns', ad.campaignName, ad.id);
    res.status(201).json(ad);
  });

  app.patch('/api/ads/campaigns/:id/approve', requireAuth, (req: AuthedRequest, res) => {
    const ad = dbStore.adCampaigns.find((a) => a.id === req.params.id);
    if (!ad) return res.status(404).json({ error: 'Ad campaign not found.' });
    if (!assertOrgAccess(req, res, ad.organizationId, 'approvals.review')) return;

    ad.status = 'approved';
    logAudit(ad.organizationId, req.user!.fullName, 'AD_PROPOSAL_APPROVED', 'ad_campaigns', ad.campaignName, ad.id);
    res.json(ad);
  });

  // Central AI Brain Orchestrator
  app.post('/api/ai/orchestrate', requireAuth, async (req: AuthedRequest, res) => {
    const orgId = String(req.headers['x-organization-id'] || req.body?.organizationId || '');
    const targetOrgId = orgId === 'all' ? 'org-dsp' : orgId;
    if (!targetOrgId || !assertOrgAccess(req, res, targetOrgId, 'ai.use')) return;

    const org = dbStore.organizations.find((o) => o.id === targetOrgId);
    if (!org) return res.status(404).json({ error: 'Workspace not found.' });

    const { agentKey, prompt } = req.body || {};
    if (typeof prompt !== 'string' || !prompt.trim()) {
      return res.status(400).json({ error: 'Please provide a prompt for DSP AI Brain.' });
    }

    try {
      const execution = await runAiOrchestrator({
        user: req.user!,
        organization: org,
        agentKey: String(agentKey || 'orchestrator'),
        prompt: prompt.trim(),
      });
      res.json(execution);
    } catch (err: any) {
      res.status(503).json({ error: err?.message || 'AI execution failed.' });
    }
  });

  // Automations
  app.post('/api/automations/:id/toggle', requireAuth, (req: AuthedRequest, res) => {
    const wf = dbStore.workflows.find((w) => w.id === req.params.id);
    if (!wf) return res.status(404).json({ error: 'Workflow not found.' });
    if (!assertOrgAccess(req, res, wf.organizationId)) return;
    wf.isActive = !wf.isActive;
    wf.status = wf.isActive ? 'Active' : 'Paused';
    logAudit(wf.organizationId, req.user!.fullName, 'WORKFLOW_TOGGLED', 'workflows', `${wf.name} -> ${wf.status}`, wf.id);
    res.json(wf);
  });

  // ---------------------------------------------------------------------------
  // PROGRAMMATIC DSP, PUBLISHER NETWORK, INVENTORY & SUPPLY PARTNERS (v3.0)
  // ---------------------------------------------------------------------------
  app.post('/api/programmatic/campaigns', requireAuth, (req: AuthedRequest, res) => {
    const orgId = String(req.headers['x-organization-id'] || req.body?.organizationId || '');
    if (!orgId || orgId === 'all') return res.status(400).json({ error: 'Select a specific advertiser workspace.' });
    if (!assertOrgAccess(req, res, orgId, 'ads.write')) return;

    const {
      name,
      objective,
      supplyRoute,
      biddingStrategy,
      bidCpmMajor,
      budgetCeilingMajor,
      dailyCapMajor,
      currency,
      targetCountries,
      allowedFormats,
      frequencyCapPerDay,
    } = req.body || {};

    if (!name || !budgetCeilingMajor || !bidCpmMajor) {
      return res.status(400).json({ error: 'Campaign name, budget ceiling, and CPM bid are required.' });
    }
    const org = dbStore.organizations.find((o) => o.id === orgId);
    const validCurrency: CurrencyCode = ['NGN', 'GHS', 'KES', 'ZAR', 'USD'].includes(currency)
      ? currency
      : org?.currency || 'NGN';
    const budgetCeilingMinor = Math.max(10000, Math.round(Number(budgetCeilingMajor) * 100));
    const dailyCapMinor = Math.min(
      budgetCeilingMinor,
      Math.max(10000, Math.round(Number(dailyCapMajor || budgetCeilingMajor / 10) * 100))
    );
    const bidCpmMinor = Math.max(1000, Math.round(Number(bidCpmMajor) * 100));

    const campaign = {
      id: `prg-${Date.now()}`,
      organizationId: orgId,
      organizationName: org?.name || 'Workspace',
      name: String(name).trim(),
      objective: String(objective || 'Qualified enquiries & conversions'),
      supplyRoute: (['direct', 'exchange', 'direct_and_exchange'].includes(supplyRoute)
        ? supplyRoute
        : 'direct_and_exchange') as SupplyRoute,
      biddingStrategy: (['fixed_cpm', 'max_cpm', 'manual', 'rule_based'].includes(biddingStrategy)
        ? biddingStrategy
        : 'fixed_cpm') as BiddingStrategy,
      bidCpmMinor,
      budgetCeilingMinor,
      dailyCapMinor,
      spentMinor: 0,
      currency: validCurrency,
      targetCountries: Array.isArray(targetCountries) && targetCountries.length > 0 ? targetCountries : ['NG'],
      allowedFormats: (Array.isArray(allowedFormats) && allowedFormats.length > 0
        ? allowedFormats
        : ['display', 'native']) as AdFormatKey[],
      frequencyCapPerDay: Math.max(1, Number(frequencyCapPerDay || 3)),
      impressionsDelivered: 0,
      clicksRecorded: 0,
      trackedConversions: 0,
      brandSafetyTier: 'strict' as const,
      status: 'pending_approval' as const,
      createdAt: new Date().toISOString(),
    };
    dbStore.programmaticCampaigns.unshift(campaign);

    dbStore.tasksAndApprovals.unshift({
      id: `ta-prg-${Date.now()}`,
      organizationId: orgId,
      organizationName: org?.name || 'Workspace',
      itemKind: 'approval',
      category: 'Programmatic DSP',
      title: `Approve programmatic campaign: ${campaign.name}`,
      description: `Ceiling: ${validCurrency} ${(budgetCeilingMinor / 100).toLocaleString()} · Max CPM: ${(bidCpmMinor / 100).toLocaleString()} · Route: ${campaign.supplyRoute}`,
      assignedToName: req.user!.fullName,
      dueLabel: 'Launch gate',
      priority: 'high',
      status: 'pending',
      createdAt: new Date().toISOString(),
    });

    logAudit(orgId, req.user!.fullName, 'PROGRAMMATIC_CAMPAIGN_PROPOSED', 'programmatic_campaigns', campaign.name, campaign.id);
    res.status(201).json(campaign);
  });

  app.patch('/api/programmatic/campaigns/:id/approve', requireAuth, (req: AuthedRequest, res) => {
    const camp = dbStore.programmaticCampaigns.find((c) => c.id === req.params.id);
    if (!camp) return res.status(404).json({ error: 'Programmatic campaign not found.' });
    if (!assertOrgAccess(req, res, camp.organizationId, 'approvals.review')) return;
    camp.status = 'delivering';
    logAudit(camp.organizationId, req.user!.fullName, 'PROGRAMMATIC_CAMPAIGN_APPROVED', 'programmatic_campaigns', camp.name, camp.id);
    res.json(camp);
  });

  app.patch('/api/programmatic/campaigns/:id/status', requireAuth, (req: AuthedRequest, res) => {
    const camp = dbStore.programmaticCampaigns.find((c) => c.id === req.params.id);
    if (!camp) return res.status(404).json({ error: 'Programmatic campaign not found.' });
    if (!assertOrgAccess(req, res, camp.organizationId, 'ads.write')) return;
    const { status } = req.body || {};
    if (camp.status === 'pending_approval') {
      return res.status(422).json({ error: 'Campaign requires approval before delivery toggle.' });
    }
    if (status === 'paused' || status === 'delivering') {
      camp.status = status;
    }
    logAudit(camp.organizationId, req.user!.fullName, 'PROGRAMMATIC_CAMPAIGN_STATUS', 'programmatic_campaigns', `${camp.name} -> ${camp.status}`, camp.id);
    res.json(camp);
  });

  // Deterministic, non-AI OpenRTB preflight decision simulator (demonstrates sub-ms policy rules without calling LLM)
  app.post('/api/programmatic/openrtb/preflight', requireAuth, (req: AuthedRequest, res) => {
    const { campaignId, bidFloorMajor, country, format, placementVerified } = req.body || {};
    const camp = dbStore.programmaticCampaigns.find((c) => c.id === campaignId);
    if (!camp) return res.status(404).json({ error: 'Campaign not found.' });
    if (!assertOrgAccess(req, res, camp.organizationId)) return;

    const floorMinor = Math.round(Number(bidFloorMajor || 0) * 100);
    const remainingBudgetMinor = camp.budgetCeilingMinor - camp.spentMinor;
    const checks = [
      { check: 'Campaign approved & active', passed: camp.status === 'delivering' || camp.status === 'approved' },
      { check: 'Remaining budget > 0', passed: remainingBudgetMinor > 0 },
      { check: 'Verified publisher/supply property', passed: Boolean(placementVerified) },
      { check: `Geo eligible (${String(country || 'NG')})`, passed: camp.targetCountries.includes(String(country || 'NG')) },
      { check: `Format allowed (${String(format || 'display')})`, passed: camp.allowedFormats.includes(String(format || 'display') as AdFormatKey) },
      { check: 'Bid CPM >= Floor price', passed: camp.bidCpmMinor >= floorMinor },
    ];
    const willBid = checks.every((c) => c.passed);
    res.json({
      decision: willBid ? 'BID' : 'NO_BID',
      bidPriceMinor: willBid ? Math.min(camp.bidCpmMinor, Math.max(floorMinor + 500, floorMinor)) : 0,
      currency: camp.currency,
      checks,
      note: 'Deterministic bidder policy check executed in-memory with zero LLM inference on the auction path.',
    });
  });

  // Publisher Network Onboarding & Verification
  app.post('/api/programmatic/publishers', requireAuth, (req: AuthedRequest, res) => {
    const { name, marketCountry, currency, contactEmail, domainOrBundle, propertyType } = req.body || {};
    if (!name || !contactEmail || !domainOrBundle) {
      return res.status(400).json({ error: 'Publisher name, email, and domain/app bundle are required.' });
    }
    const pubId = `pub-${Date.now()}`;
    const validCurrency: CurrencyCode = ['NGN', 'GHS', 'KES', 'ZAR', 'USD'].includes(currency) ? currency : 'NGN';
    const pub = {
      id: pubId,
      name: String(name).trim(),
      marketCountry: String(marketCountry || 'Nigeria'),
      currency: validCurrency,
      contactEmail: String(contactEmail).trim().toLowerCase(),
      verificationStatus: 'pending_verification' as const,
      payoutStatus: 'on_hold' as const,
      accruedEarningsMinor: 0,
      propertiesCount: 1,
      createdAt: new Date().toISOString(),
    };
    dbStore.publishers.unshift(pub);

    const prop = {
      id: `prop-${Date.now()}`,
      publisherId: pubId,
      publisherName: pub.name,
      domainOrBundle: String(domainOrBundle).trim().toLowerCase(),
      propertyType: (['website', 'mobile_app', 'video_channel', 'dooh_screen'].includes(propertyType)
        ? propertyType
        : 'website') as 'website' | 'mobile_app' | 'video_channel' | 'dooh_screen',
      marketCountry: pub.marketCountry,
      verificationMethod: 'dns_txt' as const,
      verificationStatus: 'pending' as const,
      adsTxtVerified: false,
      supportedFormats: ['display', 'native'] as AdFormatKey[],
      eligibility: 'review' as const,
    };
    dbStore.publisherProperties.unshift(prop);

    logAudit(null, req.user!.fullName, 'PUBLISHER_ONBOARDED', 'publisher_organizations', `${pub.name} (${prop.domainOrBundle}) queued for ownership verification.`, pubId);
    res.status(201).json({ publisher: pub, property: prop });
  });

  app.patch('/api/programmatic/publishers/:id/verify', requireAuth, (req: AuthedRequest, res) => {
    if (!req.user!.isPlatformSuperAdmin) {
      return res.status(403).json({ error: 'Only platform administrators can verify publisher ownership.' });
    }
    const pub = dbStore.publishers.find((p) => p.id === req.params.id);
    if (!pub) return res.status(404).json({ error: 'Publisher not found.' });
    pub.verificationStatus = 'verified';
    pub.payoutStatus = 'ready';
    dbStore.publisherProperties
      .filter((pr) => pr.publisherId === pub.id)
      .forEach((pr) => {
        pr.verificationStatus = 'verified';
        pr.adsTxtVerified = true;
        pr.eligibility = 'eligible';
      });
    logAudit(null, req.user!.fullName, 'PUBLISHER_VERIFIED', 'publisher_organizations', `Verified ownership & ads.txt for ${pub.name}`, pub.id);
    res.json(pub);
  });

  app.post('/api/programmatic/placements', requireAuth, (req: AuthedRequest, res) => {
    const { propertyId, placementCode, name, format, dimensions, floorPriceMajor } = req.body || {};
    const prop = dbStore.publisherProperties.find((p) => p.id === propertyId);
    if (!prop) return res.status(404).json({ error: 'Publisher property not found.' });
    const pub = dbStore.publishers.find((p) => p.id === prop.publisherId);
    if (!name || !placementCode) {
      return res.status(400).json({ error: 'Placement code and name are required.' });
    }
    const placement = {
      id: `plc-${Date.now()}`,
      propertyId: prop.id,
      propertyDomain: prop.domainOrBundle,
      publisherName: prop.publisherName,
      placementCode: String(placementCode).trim(),
      name: String(name).trim(),
      format: (format || 'display') as AdFormatKey,
      dimensions: String(dimensions || '300x250'),
      floorPriceMinor: Math.max(0, Math.round(Number(floorPriceMajor || 1000) * 100)),
      currency: pub?.currency || 'NGN',
      status: prop.verificationStatus === 'verified' ? ('approved' as const) : ('pending_review' as const),
    };
    dbStore.publisherPlacements.unshift(placement);
    logAudit(null, req.user!.fullName, 'PLACEMENT_CREATED', 'publisher_placements', `${prop.domainOrBundle} · ${placement.placementCode}`, placement.id);
    res.status(201).json(placement);
  });

  app.post('/api/programmatic/supply-partners', requireAuth, (req: AuthedRequest, res) => {
    if (!req.user!.isPlatformSuperAdmin) {
      return res.status(403).json({ error: 'Only platform administrators can register SSP or exchange partners.' });
    }
    const { name, partnerType, integrationType, markets, currency, commercialTerms, timeoutMs, qpsLimit } = req.body || {};
    if (!name) return res.status(400).json({ error: 'Partner name is required.' });
    const partner = {
      id: `sup-${Date.now()}`,
      name: String(name).trim(),
      partnerType: (partnerType || 'ssp') as any,
      integrationType: (integrationType || 'openrtb_2_5') as any,
      markets: Array.isArray(markets) && markets.length > 0 ? markets : ['NG'],
      currency: (['NGN', 'GHS', 'KES', 'ZAR', 'USD'].includes(currency) ? currency : 'NGN') as CurrencyCode,
      supportedFormats: ['display', 'native'] as AdFormatKey[],
      commercialTerms: String(commercialTerms || 'CPM net cost + transparent platform fee'),
      healthStatus: 'attention' as const,
      timeoutMs: Math.max(30, Number(timeoutMs || 120)),
      qpsLimit: Math.max(50, Number(qpsLimit || 500)),
    };
    dbStore.supplyPartners.unshift(partner);
    logAudit(null, req.user!.fullName, 'SUPPLY_PARTNER_ADDED', 'supply_partners', `${partner.name} (${partner.integrationType})`, partner.id);
    res.status(201).json(partner);
  });

  // Finance (integer minor units, separated buckets & multi-currency)
  app.post('/api/finance/transactions', requireAuth, (req: AuthedRequest, res) => {
    const orgId = String(req.headers['x-organization-id'] || req.body?.organizationId || '');
    if (!orgId || orgId === 'all') return res.status(400).json({ error: 'Select a specific workspace.' });
    if (!assertOrgAccess(req, res, orgId, 'finance.write')) return;

    const { payerOrSubject, transactionType, ledgerBucket, currency, amountNaira, channel, reference } = req.body || {};
    if (!payerOrSubject || !amountNaira || !reference) {
      return res.status(400).json({ error: 'Payer, amount, and transaction reference are required.' });
    }
    const org = dbStore.organizations.find((o) => o.id === orgId);
    const amountMinor = Math.max(0, Math.round(Number(amountNaira) * 100));
    const validCurrency: CurrencyCode = ['NGN', 'GHS', 'KES', 'ZAR', 'USD'].includes(currency)
      ? currency
      : org?.currency || 'NGN';

    const tx = {
      id: `fin-${Date.now()}`,
      organizationId: orgId,
      organizationName: org?.name || 'Workspace',
      payerOrSubject: String(payerOrSubject).trim(),
      transactionType: (transactionType || 'payment') as any,
      ledgerBucket: (ledgerBucket || 'saas_agency') as any,
      amountMinor,
      currency: validCurrency,
      channel: String(channel || 'Bank Transfer'),
      reference: String(reference).trim(),
      status: 'pending' as const,
      recordedAt: new Date().toISOString().replace('T', ' ').slice(0, 16),
    };
    dbStore.financeTransactions.unshift(tx);
    logAudit(orgId, req.user!.fullName, 'FINANCE_TX_RECORDED', 'finance_transactions', `${tx.payerOrSubject} (${tx.reference})`, tx.id);
    res.status(201).json(tx);
  });

  app.patch('/api/finance/transactions/:id/verify', requireAuth, (req: AuthedRequest, res) => {
    const tx = dbStore.financeTransactions.find((f) => f.id === req.params.id);
    if (!tx) return res.status(404).json({ error: 'Transaction not found.' });
    if (!assertOrgAccess(req, res, tx.organizationId, 'finance.write')) return;
    tx.status = 'verified';
    logAudit(tx.organizationId, req.user!.fullName, 'FINANCE_TX_VERIFIED', 'finance_transactions', `Verified ${tx.reference}`, tx.id);
    res.json(tx);
  });

  // ---------------------------------------------------------------------------
  // DATA IMPORT & MIGRATION CENTRE (Part 19)
  // ---------------------------------------------------------------------------
  app.post('/api/imports/csv', requireAuth, (req: AuthedRequest, res) => {
    const { destinationOrgId, targetTable, behavior, sourceLabel, rows } = req.body || {};
    if (!destinationOrgId || !assertOrgAccess(req, res, destinationOrgId, 'crm.write')) return;
    if (!Array.isArray(rows) || rows.length === 0) {
      return res.status(400).json({ error: 'No import rows provided.' });
    }

    const jobId = `imp-${Date.now()}`;
    let inserted = 0;
    let skippedDuplicates = 0;
    let failed = 0;

    for (let i = 0; i < rows.length; i++) {
      const r = rows[i] || {};
      const firstName = String(r.firstName || r.first_name || r.name || '').trim();
      const email = String(r.email || '').trim().toLowerCase();
      const phone = String(r.phone || '').trim();
      if (!firstName || (!email && !phone)) {
        failed++;
        continue;
      }
      const sourceRecordId = String(r.id || r.source_record_id || `${sourceLabel || 'csv'}-${i}`);
      const duplicate = dbStore.contacts.find(
        (c) =>
          c.organizationId === destinationOrgId &&
          ((c.sourceSystem === 'csv' && c.sourceRecordId === sourceRecordId) ||
            (email && c.email.toLowerCase() === email) ||
            (phone && c.phone === phone))
      );

      if (duplicate) {
        if (behavior === 'update_matched') {
          duplicate.firstName = firstName;
          if (r.company) duplicate.company = String(r.company);
          inserted++;
        } else {
          skippedDuplicates++;
        }
        continue;
      }

      dbStore.contacts.unshift({
        id: `ct-imp-${Date.now()}-${i}`,
        organizationId: destinationOrgId,
        firstName,
        lastName: String(r.lastName || r.last_name || '').trim(),
        email,
        phone,
        company: String(r.company || '').trim(),
        position: String(r.position || 'Imported Contact'),
        country: String(r.country || 'Nigeria'),
        city: String(r.city || ''),
        leadSource: String(r.leadSource || r.source || 'CSV Import'),
        tags: ['Imported'],
        assignedOwnerName: req.user!.fullName,
        consentStatus: 'opted_in',
        notes: `Imported via job ${jobId}`,
        sourceSystem: 'csv',
        sourceRecordId,
        createdAt: new Date().toISOString(),
      });
      inserted++;
    }

    const job = {
      id: jobId,
      destinationOrgId,
      sourceType: 'csv' as const,
      sourceLabel: String(sourceLabel || 'CSV Upload'),
      targetTable: String(targetTable || 'contacts'),
      behavior: (behavior || 'skip_duplicates') as 'insert_new' | 'skip_duplicates' | 'update_matched',
      status: 'completed' as const,
      totalRows: rows.length,
      insertedRows: inserted,
      skippedDuplicates,
      failedRows: failed,
      createdAt: new Date().toISOString(),
    };
    dbStore.importJobs.unshift(job);
    logAudit(destinationOrgId, req.user!.fullName, 'DATA_IMPORT_COMPLETED', 'data_import_jobs', `Imported ${inserted}/${rows.length} rows (${skippedDuplicates} duplicates skipped).`, jobId);
    res.status(201).json(job);
  });

  // Read-only Supabase-to-Supabase connector (validates SSRF, never mutates source DB, never returns key)
  app.post('/api/imports/supabase/inspect', requireAuth, async (req: AuthedRequest, res) => {
    if (!req.user!.isPlatformSuperAdmin) {
      return res.status(403).json({ error: 'Only platform administrators can inspect external Supabase source connections.' });
    }
    const { sourceUrl, readOnlyKey, sourceTable } = req.body || {};
    if (typeof sourceUrl !== 'string' || typeof readOnlyKey !== 'string') {
      return res.status(400).json({ error: 'Source Supabase URL and read-only API credential are required.' });
    }
    try {
      const safeUrl = validateSafeSupabaseSourceUrl(sourceUrl);
      const sourceClient = createClient(safeUrl.toString(), readOnlyKey.trim(), {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      const tableToPreview = String(sourceTable || 'contacts').replace(/[^a-zA-Z0-9_]/g, '');
      const { data, error } = await sourceClient.from(tableToPreview).select('*').limit(5);
      if (error) {
        return res.status(400).json({ error: `Source query failed: ${error.message}` });
      }
      const columns = data && data.length > 0 ? Object.keys(data[0]) : [];
      return res.json({
        connected: true,
        host: safeUrl.hostname,
        table: tableToPreview,
        columns,
        previewRows: data || [],
      });
    } catch (err: any) {
      return res.status(400).json({ error: err?.message || 'Unable to inspect source project.' });
    }
  });

  app.post('/api/imports/supabase/execute', requireAuth, async (req: AuthedRequest, res) => {
    if (!req.user!.isPlatformSuperAdmin) {
      return res.status(403).json({ error: 'Only platform administrators can run Supabase-to-Supabase imports.' });
    }
    const { sourceUrl, readOnlyKey, sourceTable, destinationOrgId, behavior } = req.body || {};
    if (!destinationOrgId || !assertOrgAccess(req, res, destinationOrgId)) return;

    try {
      const safeUrl = validateSafeSupabaseSourceUrl(String(sourceUrl || ''));
      const sourceClient = createClient(safeUrl.toString(), String(readOnlyKey || '').trim(), {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      const tableToRead = String(sourceTable || 'contacts').replace(/[^a-zA-Z0-9_]/g, '');
      const { data, error } = await sourceClient.from(tableToRead).select('*').limit(250);
      if (error) {
        return res.status(400).json({ error: `Source read error: ${error.message}` });
      }
      const rows = data || [];
      let inserted = 0;
      let skippedDuplicates = 0;
      let failed = 0;

      for (const row of rows as any[]) {
        const sourceId = String(row.id || '');
        const fullName = String(row.full_name || row.first_name || row.name || '').trim();
        const email = String(row.email || '').trim().toLowerCase();
        const phone = String(row.phone || '').trim();
        if (!fullName && !email) {
          failed++;
          continue;
        }
        const dup = dbStore.contacts.find(
          (c) =>
            c.organizationId === destinationOrgId &&
            ((sourceId && c.sourceSystem === safeUrl.hostname && c.sourceRecordId === sourceId) ||
              (email && c.email.toLowerCase() === email))
        );
        if (dup) {
          skippedDuplicates++;
          continue;
        }
        const [firstName, ...rest] = (fullName || email.split('@')[0]).split(/\s+/);
        dbStore.contacts.unshift({
          id: `ct-sup-${Date.now()}-${inserted}`,
          organizationId: destinationOrgId,
          firstName,
          lastName: rest.join(' '),
          email,
          phone,
          company: String(row.company || row.occupation || ''),
          position: 'Migrated Contact',
          country: 'Nigeria',
          city: String(row.location || ''),
          leadSource: String(row.source || 'Supabase Migration'),
          tags: ['Migrated'],
          assignedOwnerName: req.user!.fullName,
          consentStatus: 'opted_in',
          notes: `Read-only copy from ${safeUrl.hostname}.${tableToRead}`,
          sourceSystem: safeUrl.hostname,
          sourceRecordId: sourceId,
          createdAt: new Date().toISOString(),
        });
        inserted++;
      }

      const job = {
        id: `imp-sup-${Date.now()}`,
        destinationOrgId,
        sourceType: 'supabase_connector' as const,
        sourceLabel: `${safeUrl.hostname} (${tableToRead})`,
        targetTable: 'contacts',
        behavior: (behavior || 'skip_duplicates') as 'insert_new' | 'skip_duplicates' | 'update_matched',
        status: 'completed' as const,
        totalRows: rows.length,
        insertedRows: inserted,
        skippedDuplicates,
        failedRows: failed,
        createdAt: new Date().toISOString(),
      };
      dbStore.importJobs.unshift(job);
      logAudit(destinationOrgId, req.user!.fullName, 'SUPABASE_IMPORT_COMPLETED', 'data_import_jobs', `Copied ${inserted} rows from ${safeUrl.hostname}.${tableToRead}`, job.id);
      return res.status(201).json(job);
    } catch (err: any) {
      return res.status(400).json({ error: err?.message || 'Supabase import failed.' });
    }
  });

  // Workspace Settings
  app.patch('/api/settings/organization', requireAuth, (req: AuthedRequest, res) => {
    const orgId = String(req.headers['x-organization-id'] || req.body?.organizationId || '');
    if (!orgId || orgId === 'all') return res.status(400).json({ error: 'Select a specific workspace.' });
    if (!assertOrgAccess(req, res, orgId, 'org.manage')) return;

    const org = dbStore.organizations.find((o) => o.id === orgId);
    if (!org) return res.status(404).json({ error: 'Workspace not found.' });

    const { name, industry, timezone, currency, autonomyMode, entitledModules } = req.body || {};
    if (typeof name === 'string' && name.trim()) org.name = name.trim();
    if (typeof industry === 'string') org.industry = industry.trim();
    if (typeof timezone === 'string') org.timezone = timezone;
    if (['NGN', 'GHS', 'KES', 'ZAR', 'USD'].includes(currency)) org.currency = currency;
    if (['suggest_only', 'draft_and_approve', 'execute_approved', 'auto_routine'].includes(autonomyMode)) {
      org.autonomyMode = autonomyMode;
    }
    if (Array.isArray(entitledModules)) {
      org.entitledModules = entitledModules.map(String);
    }
    logAudit(orgId, req.user!.fullName, 'WORKSPACE_SETTINGS_UPDATED', 'organizations', `Updated settings for ${org.name}`, orgId);
    res.json(org);
  });

  return app;
}

async function startServer() {
  const app = createApiApp();

  // ---------------------------------------------------------------------------
  // VITE DEV MIDDLEWARE OR PRODUCTION STATIC SERVING
  // ---------------------------------------------------------------------------
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`DSP SMART Growth Operating System running on http://0.0.0.0:${PORT}`);
  });
}

if (!process.env.VERCEL) {
  startServer().catch((err) => {
    console.error('Failed to start DSP SMART server:', err);
    process.exit(1);
  });
}
