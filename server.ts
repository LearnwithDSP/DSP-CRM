import dotenv from 'dotenv';
import express, { type Request, type Response, type NextFunction } from 'express';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import {
  dbStore,
  resolveSupabaseServerConfig,
  isValidSupabaseKey,
  normalizeEnvValue,
  hashPassword,
  verifyPassword,
  getAccessibleOrganizationsForUser,
  canUserAccessOrganization,
  getUserPermissionsForOrganization,
  ROLE_PERMISSIONS,
  resolveRolePermissions,
  CLIENT_MODULES,
} from './server/dataStore.ts';
import { registerMetaOAuthRoutes, type MetaOAuthOptions } from './server/metaOAuth.ts';
import { registerWhatsAppWebhookRoutes } from './server/whatsappWebhook.ts';
import { registerProviderConnectionRoutes, type ProviderRoutesOptions } from './server/providerConnections.ts';
import { registerCentralEmailRoutes } from './server/centralEmail.ts';
import { registerExternalOAuthRoutes } from './server/externalOAuth.ts';
import { registerTikTokIntegrationRoutes } from './server/tiktokIntegration.ts';
import { registerGmailMailboxRoutes } from './server/gmailMailbox.ts';
import { registerEmailCampaignPlanRoutes } from './server/emailCampaignPlans.ts';
import { registerEmailMarketingPlannerRoutes } from './server/emailMarketingPlanner.ts';
import { registerCrmLeadSegmentRoutes } from './server/crmLeadSegments.ts';
import { registerManualLeadSegmentRoutes } from './server/manualLeadSegments.ts';
import { registerEmailCampaignDispatcher } from './server/emailCampaignDispatcher.ts';
import { registerMetaReportingRoutes, type MetaReportingOptions } from './server/metaReporting.ts';
import { registerPaddyRoutes, type PaddyRoutesOptions } from './server/paddyRoutes.ts';
import { registerKnowledgeBaseRoutes } from './server/knowledgeBaseRoutes.ts';
import { registerContentStudioRoutes, type ContentStudioRoutesOptions } from './server/contentStudio.ts';
import { registerAiVideoRoutes } from './server/aiVideoRoutes.ts';
import { runR2Diagnostics, getStorageBrowserCorsStatus, configureStorageBrowserCors } from './server/r2Storage.ts';
import { resolvePlatformAdminAuthorization, type PlatformTeamAuthRow } from './server/platformAdminAuth.ts';
import { registerOkrRoutes, type OkrRoutesOptions } from './server/okrRoutes.ts';
import { registerStaffPortalRoutes } from './server/staffPortalRoutes.ts';
import { registerWorkspaceTeamRoutes } from './server/workspaceTeams.ts';
import { registerAutomationRoutes, type AutomationRoutesOptions } from './server/automationRoutes.ts';
import { emitWorkflowEvent, processDueWorkflowJobs } from './server/automationEngine.ts';
import { applyBaselineSecurityHeaders } from './server/securityMiddleware.ts';
import {
  resolveOpenAiImageModelsConfig,
  resolveOrchestratorTextModelConfig,
  resolvePaddyTextModelConfig,
} from './server/openaiConfig.ts';
import { runAiOrchestrator, AI_AGENTS } from './server/aiOrchestrator.ts';
import { consumeSharedRateLimit } from './server/sharedRateLimit.ts';
import { initializePaystackTransaction, verifyPaystackTransaction, verifyPaystackWebhookSignature, chargePaystackAuthorization } from './server/paystack.ts';
import { encryptPaystackAuthorization, decryptPaystackAuthorization } from './server/paystackAuthorizationVault.ts';
import { calculateProjectBillingQuote, isValidDateOnly } from './server/projectBilling.ts';
import { quoteAdditionalWorkspace } from './server/workspaceCheckout.ts';
import { addOneCalendarMonth, makeWorkspaceRenewalReference } from './server/additionalWorkspaceRenewals.ts';
import {
  isPlatformAdminUser,
  isDspInternalTeamMember,
  buildOrgBillingSummaryLive,
  checkMutationAllowedAndQuotaLive,
  incrementUsageCounterLive,
  activateTrialLive,
  upgradeSubscriptionLive,
  computeUsageMetersFromValues,
  evaluateLifecyclePure,
} from './server/trialEngine.ts';
import {
  canUserAccessOrganizationDb,
  ensureClientWorkspaceOnSignupDb,
  fetchAiConversationsDb,
  fetchAiMessagesDb,
  fetchAllPlatformAdminRowsDb,
  fetchPlatformSettingsDb,
  fetchScheduledReportsDb,
  fetchSubscriptionPlansDb,
  fetchWorkspaceDataDb,
  getAccessibleOrganizationsDb,
  getUserPermissionsForOrgDb,
  isMissingTableError,
  isUuid,
  normalizePlatformRole,
  recordAuditLogDb,
  resolveOrgRoleId,
  runSystemDiagnosticsDb,
} from './server/supabaseRepo.ts';
import type {
  UserProfile,
  PipelineStageName,
  CommercialModel,
  CurrencyCode,
  SupplyRoute,
  BiddingStrategy,
  AdFormatKey,
  PlatformTeamRole,
  ExpirationBehavior,
} from './src/types/dspSmart.ts';

dotenv.config({ path: '.env.local' });
dotenv.config();

const PORT = Number(process.env.PORT) || 3000;
const SIGNING_SECRET =
  process.env.SESSION_SIGNING_SECRET?.trim() || crypto.randomBytes(32).toString('hex');

const supabaseEnv = resolveSupabaseServerConfig(process.env);
const SUPABASE_URL = supabaseEnv.url;
const SUPABASE_SERVICE_ROLE_KEY = supabaseEnv.serviceRoleKey;
const SUPABASE_ANON_KEY = supabaseEnv.anonKey;
const isSupabaseServerConfigured = supabaseEnv.isConfigured;

const supabaseServer: SupabaseClient | null = isSupabaseServerConfigured
  ? createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY || SUPABASE_ANON_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    })
  : null;

/**
 * Dedicated Supabase service-role client strictly for server-only Vault & OAuth-state operations.
 * Requires SUPABASE_SERVICE_ROLE_KEY and intentionally has no anon-key fallback.
 */


async function finalizeVerifiedPaystackTransaction(transaction: any): Promise<any> {
  const adminDb = createVaultServiceRoleClient();
  if (!adminDb) throw new Error('Supabase service-role access is required to finalize payments.');
  const metadata = transaction?.metadata && typeof transaction.metadata === 'object'
    ? transaction.metadata as Record<string, unknown>
    : null;
  const reference = String(transaction?.reference || '');
  const paymentRecordId = String(metadata?.paymentRecordId || '');
  if (!metadata || !reference || !isUuid(paymentRecordId)) {
    throw new Error('Paystack verification response is missing trusted checkout metadata.');
  }
  if (transaction.status !== 'success') throw new Error('Paystack has not confirmed a successful payment.');
  const { data: payment, error: paymentError } = await adminDb
    .from('payment_transactions')
    .select('id, provider_reference, organization_id, amount_minor, currency, status')
    .eq('id', paymentRecordId)
    .eq('provider', 'paystack')
    .eq('provider_reference', reference)
    .maybeSingle();
  if (paymentError || !payment) throw new Error('Matching pending CRM payment record was not found.');
  if (Number(transaction.amount) !== Number(payment.amount_minor) ||
      String(transaction.currency || '').toUpperCase() !== String(payment.currency || '').toUpperCase()) {
    throw new Error('Paystack amount or currency does not match the pending CRM payment.');
  }
  const result = await adminDb.rpc('finalize_paystack_subscription_payment', {
    p_reference: reference,
    p_payment_record_id: payment.id,
    p_verified_amount: Number(transaction.amount),
    p_verified_currency: String(transaction.currency),
    p_provider_transaction_id: String(transaction.id || ''),
    p_verified_metadata: metadata,
    p_provider_payload: transaction,
  });
  if (result.error) throw new Error(result.error.message || 'Unable to finalize verified Paystack payment.');
  return result.data;
}

export async function finalizeVerifiedAdditionalWorkspacePayment(transaction: any): Promise<any> {
  const adminDb = createVaultServiceRoleClient();
  if (!adminDb) throw new Error('Supabase service-role access is required to finalize workspace payments.');
  const metadata = transaction?.metadata && typeof transaction.metadata === 'object'
    ? transaction.metadata as Record<string, unknown> : {};
  const reference = String(transaction?.reference || '');
  const paymentId = String(metadata.paymentRecordId || '');
  if (!reference || !isUuid(paymentId) || metadata.purchaseType !== 'additional_workspace') {
    throw new Error('Paystack transaction is not a valid additional-workspace purchase.');
  }
  const { data: payment, error } = await adminDb.from('payment_transactions')
    .select('id,organization_id,provider_reference,amount_minor,currency,status,raw_metadata')
    .eq('id', paymentId).eq('provider', 'paystack').eq('provider_reference', reference).maybeSingle();
  if (error || !payment || payment.raw_metadata?.purchaseType !== 'additional_workspace') {
    throw new Error('Matching additional-workspace payment record was not found.');
  }
  if (String(metadata.additionalWorkspaceSubscriptionId || '') !== String(payment.raw_metadata.additionalWorkspaceSubscriptionId || '') ||
      String(metadata.workspaceOrganizationId || '') !== String(payment.raw_metadata.workspaceOrganizationId || '') ||
      String(metadata.organizationId || '') !== String(payment.organization_id)) {
    throw new Error('Paystack metadata does not match the saved additional-workspace purchase.');
  }
  if (transaction.status !== 'success' || Number(transaction.amount) !== Number(payment.amount_minor) ||
      String(transaction.currency || '').toUpperCase() !== String(payment.currency || '').toUpperCase()) {
    throw new Error('Verified Paystack amount or currency does not match the pending workspace payment.');
  }
  const providerTransactionId = String(transaction.id || '').trim();
  if (!providerTransactionId) throw new Error('Paystack verification did not include a provider transaction ID.');
  const finalized = await adminDb.rpc('finalize_additional_workspace_payment', {
    p_reference: reference,
    p_payment_record_id: payment.id,
    p_verified_amount: Number(transaction.amount),
    p_verified_currency: String(transaction.currency),
    p_provider_transaction_id: providerTransactionId,
  });
  if (finalized.error) throw new Error(finalized.error.message || 'Unable to finalize additional workspace payment.');

  // Honour the explicit checkout consent for automatic renewal when Paystack returns
  // a reusable authorization belonging to the actual primary workspace owner.
  const authorization = transaction.authorization;
  if (payment.raw_metadata?.autoRenewConsent === true &&
      authorization?.reusable === true && authorization.authorization_code) {
    const { data: billingOrg } = await adminDb.from('organizations')
      .select('owner_user_id').eq('id', payment.organization_id).maybeSingle();
    const { data: ownerProfile } = billingOrg?.owner_user_id
      ? await adminDb.from('user_profiles').select('email').eq('id', billingOrg.owner_user_id).maybeSingle()
      : { data: null };
    const customerEmail = String(transaction.customer?.email || '').trim().toLowerCase();
    const ownerEmail = String(ownerProfile?.email || '').trim().toLowerCase();
    const addonId = String(payment.raw_metadata.additionalWorkspaceSubscriptionId || '');
    if (customerEmail && ownerEmail && customerEmail === ownerEmail && isUuid(addonId)) {
      const encrypted = encryptPaystackAuthorization(authorization.authorization_code);
      const { error: methodError } = await adminDb.from('additional_workspace_payment_methods').upsert({
        additional_workspace_subscription_id: addonId,
        billing_organization_id: payment.organization_id,
        authorization_ciphertext: encrypted.ciphertext,
        authorization_iv: encrypted.iv,
        authorization_tag: encrypted.tag,
        customer_email: customerEmail,
        card_last4: authorization.last4 || null,
        card_brand: authorization.card_type || null,
        reusable: true,
        consented_at: new Date().toISOString(),
        consent_version: String(payment.raw_metadata.autoRenewConsentVersion || '2026-12-15'),
        status: 'active',
      }, { onConflict: 'additional_workspace_subscription_id' });
      if (!methodError) {
        await adminDb.from('additional_workspace_subscriptions').update({ auto_renew: true })
          .eq('id', addonId).eq('status', 'active');
      }
    }
  }
  return finalized.data;
}

export function createVaultServiceRoleClient(
  env: Record<string, string | undefined> = process.env
): SupabaseClient | null {
  const cfg = resolveSupabaseServerConfig(env);
  const serviceRoleKey = normalizeEnvValue(env.SUPABASE_SERVICE_ROLE_KEY);
  if (!cfg.url || !isValidSupabaseKey(serviceRoleKey)) {
    return null;
  }
  return createClient(cfg.url, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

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
      // ignore malformed URL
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
    exp: Date.now() + 1000 * 60 * 60 * 12,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', SIGNING_SECRET).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

function verifySessionToken(token: string): TokenPayload | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  const expected = crypto.createHmac('sha256', SIGNING_SECRET).update(encoded).digest('base64url');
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
  authMetadata?: Record<string, any>;
  platformRole?: PlatformTeamRole | null;
  isPlatformAdmin?: boolean;
  isDspInternalTeam?: boolean;
  dbClient?: SupabaseClient | null;
  r2DiagRequestId?: string;
  r2DiagStartMs?: number;
  r2DiagPhase?: 'request_received' | 'auth' | 'org_authz' | 'r2_diagnostics' | 'complete';
  r2DiagTimedOut?: boolean;
}

function logR2DiagHttp(req: AuthedRequest, entry: Record<string, unknown>) {
  if (!req.r2DiagRequestId) return;
  console.log(
    '[r2.diagnostics.http]',
    JSON.stringify({
      requestId: req.r2DiagRequestId,
      elapsedMs: req.r2DiagStartMs ? Date.now() - req.r2DiagStartMs : 0,
      ...entry,
    })
  );
}

interface SupabaseProfileRow {
  id: string;
  full_name: string | null;
  email: string | null;
  avatar_initials: string | null;
  status: string | null;
  is_platform_super_admin: boolean | null;
  platform_role: string | null;
}

interface PlatformAuthOverrides {
  supabaseClient?: SupabaseClient | null;
  userClientFactory?: (token: string) => SupabaseClient;
}

function createAuthMiddlewares(authOverrides?: PlatformAuthOverrides) {
  const activeSupabase =
    authOverrides?.supabaseClient !== undefined
      ? authOverrides.supabaseClient
      : supabaseServer;
  const makeUserClient =
    authOverrides?.userClientFactory ??
    ((token: string) => {
      const jwtClientKey = SUPABASE_ANON_KEY || SUPABASE_SERVICE_ROLE_KEY;
      return createClient(SUPABASE_URL, jwtClientKey, {
        auth: { persistSession: false, autoRefreshToken: false },
        global: { headers: { Authorization: `Bearer ${token}` } },
      });
    });
  const hasExplicitServiceOverride = authOverrides?.supabaseClient !== undefined;

  async function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
    const authStarted = Date.now();
    if (req.r2DiagRequestId) req.r2DiagPhase = 'auth';
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!token) {
      logR2DiagHttp(req, { event: 'auth.result', ok: false, statusCode: 401, reason: 'missing_bearer_token', durationMs: Date.now() - authStarted });
      return res.status(401).json({ error: 'Authentication required.' });
    }

    // 1. Check local HMAC session token (only if Supabase is not configured)
    const localPayload = verifySessionToken(token);
    if (localPayload && !activeSupabase) {
      const foundUser = dbStore.users.find((u) => u.id === localPayload.sub);
      if (!foundUser) {
        return res.status(401).json({ error: 'Session user not found.' });
      }
      const { passwordHash: _, ...safeUser } = foundUser;
      req.user = safeUser;
      req.isPlatformAdmin = isPlatformAdminUser(safeUser.id, safeUser.isPlatformSuperAdmin);
      req.isDspInternalTeam = isDspInternalTeamMember(safeUser.id, safeUser.isPlatformSuperAdmin);
      req.platformRole = req.isPlatformAdmin
        ? safeUser.isPlatformSuperAdmin
          ? 'super_admin'
          : 'platform_admin'
        : null;
      req.dbClient = null;
      return next();
    }

    // 2. Verify Supabase Auth JWT & evaluate live user_profiles + platform_team_members + public.is_platform_admin()
    if (activeSupabase) {
      try {
        const { data, error } = await activeSupabase.auth.getUser(token);
        if (!error && data.user) {
          const authUser = data.user;
          const userSupabase = makeUserClient(token);

          let profile: SupabaseProfileRow | null = null;
          let teamMember: PlatformTeamAuthRow | null = null;
          let rpcIsPlatformAdmin = false;

          const [profileRes, rpcAdminRes, teamRes] = await Promise.all([
            userSupabase
              .from('user_profiles')
              .select('id, full_name, email, avatar_initials, status, is_platform_super_admin, platform_role')
              .eq('id', authUser.id)
              .maybeSingle<SupabaseProfileRow>(),
            userSupabase.rpc('is_platform_admin'),
            userSupabase
              .from('platform_team_members')
              .select('platform_role, is_active')
              .eq('user_id', authUser.id)
              .maybeSingle<PlatformTeamAuthRow>(),
          ]);

          const canUseServiceFallback = Boolean(SUPABASE_SERVICE_ROLE_KEY || hasExplicitServiceOverride);

          if (!profileRes.error && profileRes.data) {
            profile = profileRes.data;
          } else if (canUseServiceFallback) {
            const fallbackProfile = await activeSupabase
              .from('user_profiles')
              .select('id, full_name, email, avatar_initials, status, is_platform_super_admin, platform_role')
              .eq('id', authUser.id)
              .maybeSingle<SupabaseProfileRow>();
            if (!fallbackProfile.error && fallbackProfile.data) {
              profile = fallbackProfile.data;
            }
          }

          if (!teamRes.error && teamRes.data) {
            teamMember = teamRes.data;
          } else if (canUseServiceFallback) {
            const fallbackTeam = await activeSupabase
              .from('platform_team_members')
              .select('platform_role, is_active')
              .eq('user_id', authUser.id)
              .maybeSingle<PlatformTeamAuthRow>();
            if (!fallbackTeam.error && fallbackTeam.data) {
              teamMember = fallbackTeam.data;
            }
          }

          if (!rpcAdminRes.error && typeof rpcAdminRes.data === 'boolean') {
            rpcIsPlatformAdmin = rpcAdminRes.data;
          }

          if (profile && profile.id !== authUser.id) {
            return res.status(401).json({ error: 'Authenticated profile mismatch.' });
          }

          if (profile && profile.status && profile.status.trim().toLowerCase() !== 'active') {
            return res.status(403).json({ error: `Account is ${profile.status} and cannot access the workspace.` });
          }

          const authz = resolvePlatformAdminAuthorization({
            profile,
            teamMember,
            rpcIsPlatformAdmin,
          });

          const resolvedEmail = (profile?.email || authUser.email || '').trim();
          const resolvedFullName =
            profile?.full_name?.trim() ||
            (authUser.user_metadata?.full_name as string)?.trim() ||
            resolvedEmail ||
            'Workspace User';
          const resolvedInitials =
            profile?.avatar_initials?.trim() ||
            resolvedFullName
              .split(/\s+/)
              .slice(0, 2)
              .map((p) => p[0] || '')
              .join('')
              .toUpperCase() ||
            'U';

          req.user = {
            id: authUser.id,
            fullName: resolvedFullName,
            email: resolvedEmail,
            avatarInitials: resolvedInitials,
            isPlatformSuperAdmin: authz.isSuperAdmin,
          };
          req.authMetadata = (authUser.user_metadata || {}) as Record<string, any>;
          req.isPlatformAdmin = authz.isPlatformAdmin;
          req.isDspInternalTeam = authz.isDspInternalTeam;
          req.platformRole = authz.platformRole;
          // Use service role client when present for server-validated writes; otherwise user-scoped JWT client
          req.dbClient =
            hasExplicitServiceOverride || SUPABASE_SERVICE_ROLE_KEY ? activeSupabase : userSupabase;
          logR2DiagHttp(req, {
            event: 'auth.result',
            ok: true,
            statusCode: 200,
            durationMs: Date.now() - authStarted,
            isPlatformAdmin: authz.isPlatformAdmin,
            platformRole: authz.platformRole,
            hasProfile: Boolean(profile),
            hasTeamMember: Boolean(teamMember),
          });
          return next();
        }
      } catch (err) {
        console.error('Supabase JWT verification error:', err);
        logR2DiagHttp(req, { event: 'auth.result', ok: false, statusCode: 401, reason: 'jwt_verification_error', durationMs: Date.now() - authStarted });
        return res.status(401).json({ error: 'Unable to verify authentication session.' });
      }
    }

    logR2DiagHttp(req, { event: 'auth.result', ok: false, statusCode: 401, reason: 'invalid_or_expired_token', durationMs: Date.now() - authStarted });
    return res.status(401).json({ error: 'Invalid or expired authentication token.' });
  }

  async function requirePlatformAdmin(req: AuthedRequest, res: Response, next: NextFunction) {
    const orgAuthzStarted = Date.now();
    if (req.r2DiagRequestId) req.r2DiagPhase = 'org_authz';
    if (!req.user || !req.isPlatformAdmin) {
      logR2DiagHttp(req, { event: 'org_authz.result', ok: false, statusCode: 403, reason: 'not_platform_admin', durationMs: Date.now() - orgAuthzStarted });
      return res.status(403).json({
        error: 'Access restricted: Super Admin Control Centre requires authorized DSP SMART platform administrator privileges.',
      });
    }
    // Platform-admin APIs always require a signed-in Supabase MFA session (AAL2).
    // This is enforced server-side for every privileged request; UI state is never trusted.
    if (!activeSupabase) {
      logR2DiagHttp(req, { event: 'org_authz.result', ok: false, statusCode: 503, reason: 'mfa_service_unavailable', durationMs: Date.now() - orgAuthzStarted });
      return res.status(503).json({
        code: 'PLATFORM_ADMIN_MFA_UNAVAILABLE',
        error: 'Administrator multi-factor verification is temporarily unavailable.',
      });
    }
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!token) return res.status(401).json({ error: 'Authentication required.' });
    try {
      const { data: assurance, error: assuranceError } = await activeSupabase.auth.mfa.getAuthenticatorAssuranceLevel(token);
      if (assuranceError || assurance?.currentLevel !== 'aal2') {
        logR2DiagHttp(req, { event: 'org_authz.result', ok: false, statusCode: 403, reason: 'mfa_required', durationMs: Date.now() - orgAuthzStarted });
        return res.status(403).json({
          code: 'PLATFORM_ADMIN_MFA_REQUIRED',
          error: 'Verify a registered authenticator before accessing platform administrator controls.',
          currentLevel: assurance?.currentLevel || 'aal1',
          nextLevel: assurance?.nextLevel || null,
        });
      }
    } catch {
      return res.status(503).json({ error: 'Unable to verify administrator MFA assurance.' });
    }
    try {
      const db = req.dbClient;
      if (db) {
        const activeOrgId = String(req.headers['x-organization-id'] || '');
        if (!isUuid(activeOrgId)) {
          logR2DiagHttp(req, { event: 'org_authz.result', ok: false, statusCode: 403, reason: 'missing_or_invalid_org_header', durationMs: Date.now() - orgAuthzStarted });
          return res.status(403).json({ error: 'Switch to your internal DSP CRM workspace to access platform controls.' });
        }
        const ownOrganizations = await getAccessibleOrganizationsDb(db, req.user, false);
        const activeOrganization = ownOrganizations.find((org) => org.id === activeOrgId);
        if (
          !activeOrganization ||
          activeOrganization.organizationType !== 'internal' ||
          activeOrganization.status !== 'active'
        ) {
          logR2DiagHttp(req, { event: 'org_authz.result', ok: false, statusCode: 403, reason: 'org_not_active_internal', durationMs: Date.now() - orgAuthzStarted });
          return res.status(403).json({ error: 'Platform controls are available only from your internal DSP CRM workspace.' });
        }
      }
      logR2DiagHttp(req, { event: 'org_authz.result', ok: true, statusCode: 200, durationMs: Date.now() - orgAuthzStarted });
      next();
    } catch (error) {
      logR2DiagHttp(req, { event: 'org_authz.result', ok: false, statusCode: 500, reason: 'org_lookup_error', durationMs: Date.now() - orgAuthzStarted });
      next(error);
    }
  }

  return { requireAuth, requirePlatformAdmin };
}

async function assertOrgAccess(
  req: AuthedRequest,
  res: Response,
  orgId: string,
  requiredPerm?: string | string[]
): Promise<boolean> {
  const user = req.user;
  if (!user) {
    res.status(401).json({ error: 'Authentication required.' });
    return false;
  }
  const db = req.dbClient;

  if (orgId === 'all') {
    if (!req.isPlatformAdmin) {
      res.status(403).json({ error: 'Agency-wide cross-tenant view requires platform administrator privileges.' });
      return false;
    }
    return true;
  }

  const requiredList = Array.isArray(requiredPerm)
    ? requiredPerm
    : requiredPerm
    ? [requiredPerm]
    : [];

  if (db) {
    const allowed = await canUserAccessOrganizationDb(db, user, orgId, Boolean(req.isPlatformAdmin));
    if (!allowed) {
      res.status(403).json({ error: 'Access denied: you are not an active member or assigned agency staff for this workspace.' });
      return false;
    }
    if (requiredList.length > 0) {
      const perms = await getUserPermissionsForOrgDb(db, user, orgId, Boolean(req.isPlatformAdmin));
      if (!perms.includes('*') && !requiredList.some((p) => perms.includes(p))) {
        res.status(403).json({
          error: `Permission denied: missing "${requiredList.join(' or ')}" authorization.`,
        });
        return false;
      }
    }
    return true;
  }

  if (!canUserAccessOrganization(user, orgId)) {
    res.status(403).json({ error: 'Access denied.' });
    return false;
  }
  if (requiredList.length > 0) {
    const perms = getUserPermissionsForOrganization(user, orgId);
    if (!perms.includes('*') && !requiredList.some((p) => perms.includes(p))) {
      res.status(403).json({
        error: `Permission denied: missing "${requiredList.join(' or ')}".`,
      });
      return false;
    }
  }
  return true;
}



function requireDspInternalTeam(req: AuthedRequest, res: Response, next: NextFunction) {
  if (!req.user || !req.isDspInternalTeam) {
    return res.status(403).json({
      error: 'Access restricted: authorized DSP Academy internal platform personnel required.',
    });
  }
  next();
}

async function enforceSharedRequestLimit(
  res: Response,
  bucketKey: string,
  windowSeconds: number,
  maxRequests: number,
  message: string
): Promise<boolean> {
  // Keep local tests and development workflows deterministic; production
  // always uses the atomic database-backed bucket, never a per-instance map.
  if (process.env.NODE_ENV !== 'production') return true;

  const adminDb = createVaultServiceRoleClient();
  if (!adminDb) {
    res.status(503).json({ error: 'Request protection is temporarily unavailable. Please retry shortly.' });
    return false;
  }

  try {
    const decision = await consumeSharedRateLimit(adminDb, bucketKey, windowSeconds, maxRequests);
    if (!decision.allowed) {
      res.setHeader('Retry-After', String(Math.max(1, decision.retryAfterSec)));
      res.status(429).json({ error: message });
      return false;
    }
    return true;
  } catch (error: any) {
    console.error('[shared-api-rate-limit] enforcement unavailable:', error?.message || 'unknown error');
    res.status(503).json({ error: 'Request protection is temporarily unavailable. Please retry shortly.' });
    return false;
  }
}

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

export interface CreateApiAppOptions {
  platformAuth?: PlatformAuthOverrides;
  metaOAuth?: Partial<MetaOAuthOptions>;
  providerConnections?: Partial<ProviderRoutesOptions>;
  whatsappWebhook?: { serviceDb?: SupabaseClient | null; verifyToken?: string; appSecret?: string };
  metaReporting?: Partial<MetaReportingOptions>;
  paddy?: Partial<PaddyRoutesOptions>;
  contentStudio?: Partial<ContentStudioRoutesOptions>;
  okr?: Partial<OkrRoutesOptions>;
  automation?: Partial<AutomationRoutesOptions>;
  r2Diagnostics?: {
    runner?: (opts: { requestId: string; forcePathStylePrimary?: boolean }) => Promise<any>;
    routeTimeoutMs?: number;
  };
}

export function createApiApp(options: CreateApiAppOptions = {}): express.Express {
  const { requireAuth, requirePlatformAdmin } = createAuthMiddlewares(options.platformAuth);
  const app = express();
  const allowedOrigins = buildAllowedOrigins();

  app.set('trust proxy', 1);
  app.use(applyBaselineSecurityHeaders);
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
  const whatsappWebhookDb = options.whatsappWebhook?.serviceDb !== undefined
    ? options.whatsappWebhook.serviceDb
    : createVaultServiceRoleClient();
  registerWhatsAppWebhookRoutes(app, {
    serviceDb: whatsappWebhookDb,
    verifyToken: options.whatsappWebhook?.verifyToken,
    appSecret: options.whatsappWebhook?.appSecret,
  });

  // Paystack webhook must be registered before the global JSON parser so signatures
  // are checked against the exact bytes Paystack sent.
  app.post('/api/webhooks/paystack', express.raw({ type: 'application/json', limit: '1mb' }), async (req, res) => {
    try {
      const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      const validSignature = verifyPaystackWebhookSignature(
        rawBody,
        typeof req.headers['paystack-signature'] === 'string' ? req.headers['paystack-signature'] : undefined,
        process.env.PAYSTACK_WEBHOOK_SECRET,
        Math.floor(Date.now() / 1000),
        300,
        typeof req.headers['x-paystack-signature'] === 'string' ? req.headers['x-paystack-signature'] : undefined,
        process.env.PAYSTACK_SECRET_KEY
      );
      if (!validSignature) return res.status(401).json({ error: 'Invalid Paystack webhook signature.' });
      const event = JSON.parse(rawBody.toString('utf8'));
      if (event?.event !== 'charge.success') return res.status(200).json({ received: true, ignored: true });
      const reference = String(event?.data?.reference || '');
      if (!reference) return res.status(400).json({ error: 'Paystack event is missing a transaction reference.' });
      if (!process.env.PAYSTACK_SECRET_KEY?.trim()) return res.status(503).json({ error: 'Paystack verification is not configured.' });
      const verified = await verifyPaystackTransaction({ secretKey: process.env.PAYSTACK_SECRET_KEY }, reference);
      if (verified.status !== 'success' || Number(verified.amount) !== Number(event.data.amount) ||
          String(verified.currency || '').toUpperCase() !== String(event.data.currency || '').toUpperCase()) {
        return res.status(409).json({ error: 'Webhook payload does not match Paystack transaction verification.' });
      }
      const verifiedMetadata = verified.metadata && typeof verified.metadata === 'object' ? verified.metadata as Record<string, unknown> : {};
      if (verifiedMetadata.purchaseType === 'additional_workspace') {
        const finalized = await finalizeVerifiedAdditionalWorkspacePayment(verified);
        return res.status(200).json({ received: true, finalized: true, purchaseType: 'additional_workspace', result: finalized });
      }
      await finalizeVerifiedPaystackTransaction(verified);
      return res.status(200).json({ received: true, finalized: true, purchaseType: 'subscription' });
    } catch (error: any) {
      console.error('[Paystack webhook] Finalization failed:', error?.message || error);
      return res.status(500).json({ error: 'Paystack payment finalization failed. Paystack may retry this event.' });
    }
  });

  app.use(express.json({ limit: '35mb' }));

  // Public demo enquiries are captured directly as CRM contacts and opportunities
  // in the DSP Academy-owned internal agency workspace (never in a customer tenant).
  // Vercel Firewall enforces the shared edge limit for this public endpoint.
  // Do not rely on a per-instance in-memory counter in serverless functions.
  app.post('/api/public/demo-requests', async (req, res) => {
    try {
      const fullName = typeof req.body?.fullName === 'string' ? req.body.fullName.trim().replace(/\s+/g, ' ') : '';
      const phone = typeof req.body?.phone === 'string' ? req.body.phone.trim() : '';
      const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
      if (fullName.length < 2 || fullName.length > 120) {
        return res.status(400).json({ error: 'Enter your full name.' });
      }
      if (phone.length < 7 || phone.length > 32 || !/^[+0-9()\s.-]+$/.test(phone)) {
        return res.status(400).json({ error: 'Enter a valid phone number.' });
      }
      if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return res.status(400).json({ error: 'Enter a valid email address.' });
      }

      const db = createVaultServiceRoleClient();
      if (!db) {
        return res.status(503).json({ error: 'Demo requests are temporarily unavailable. Please contact our sales team.' });
      }

      const { data: org, error: orgError } = await db
        .from('organizations')
        .select('id, name, owner_user_id')
        .eq('slug', 'dsp-crm-agency')
        .eq('organization_type', 'internal')
        .maybeSingle();
      if (orgError || !org) {
        console.error('[public-demo-request] internal CRM workspace unavailable:', orgError?.message || 'not found');
        return res.status(503).json({ error: 'Our sales CRM is temporarily unavailable. Please contact our sales team directly.' });
      }

      let ownerId = org.owner_user_id as string | null;
      let ownerName = 'DSP SMART Sales Team';
      if (ownerId) {
        const { data: owner } = await db.from('user_profiles')
          .select('id, full_name')
          .eq('id', ownerId)
          .maybeSingle();
        ownerName = owner?.full_name || ownerName;
      } else {
        const { data: owner } = await db.from('user_profiles')
          .select('id, full_name')
          .eq('is_platform_super_admin', true)
          .order('created_at', { ascending: true })
          .limit(1)
          .maybeSingle();
        ownerId = owner?.id || null;
        ownerName = owner?.full_name || ownerName;
      }
      if (!ownerId) {
        console.error('[public-demo-request] internal CRM workspace has no assigned platform owner.');
        return res.status(503).json({ error: 'Our sales CRM is not fully configured yet. Please contact our sales team directly.' });
      }

      const nameParts = fullName.split(/\s+/);
      const firstName = nameParts.shift() || fullName;
      const lastName = nameParts.join(' ');
      let contact: any = null;

      const { data: emailMatch, error: emailLookupError } = await db
        .from('contacts')
        .select('id, first_name, last_name, email, phone')
        .eq('organization_id', org.id)
        .ilike('email', email)
        .limit(1)
        .maybeSingle();
      if (emailLookupError) {
        console.error('[public-demo-request] contact email lookup failed:', emailLookupError.message);
        return res.status(503).json({ error: 'We could not save your request right now. Please try again shortly.' });
      }
      contact = emailMatch;

      if (!contact && phone) {
        const { data: phoneMatch, error: phoneLookupError } = await db
          .from('contacts')
          .select('id, first_name, last_name, email, phone')
          .eq('organization_id', org.id)
          .eq('phone', phone)
          .limit(1)
          .maybeSingle();
        if (phoneLookupError) {
          console.error('[public-demo-request] contact phone lookup failed:', phoneLookupError.message);
          return res.status(503).json({ error: 'We could not save your request right now. Please try again shortly.' });
        }
        contact = phoneMatch;
      }

      let createdContact = false;
      if (!contact) {
        const { data: insertedContact, error: contactError } = await db
          .from('contacts')
          .insert({
            organization_id: org.id,
            first_name: firstName,
            last_name: lastName,
            email,
            phone,
            company: null,
            position: 'DSP SMART Demo Request',
            country: 'Nigeria',
            lead_source: 'DSP SMART Sales Page',
            assigned_owner_id: ownerId,
            consent_status: 'pending',
            notes: 'Requested a DSP SMART product demo through /sale-pitch.',
            source_system: 'dsp_smart_public_site',
            source_table: 'demo_request',
            source_record_id: crypto.randomUUID(),
          })
          .select('id, first_name, last_name, email, phone')
          .single();
        if (contactError || !insertedContact) {
          console.error('[public-demo-request] CRM contact save failed:', contactError?.message || 'no contact returned');
          return res.status(503).json({ error: 'We could not save your request right now. Please try again shortly.' });
        }
        contact = insertedContact;
        createdContact = true;
        try {
          await incrementUsageCounterLive(db, org.id, { crmContacts: 1 });
        } catch (usageError: any) {
          console.warn('[public-demo-request] CRM usage counter update skipped:', usageError?.message || usageError);
        }
      } else {
        const patch: Record<string, any> = {};
        if (!contact.phone && phone) patch.phone = phone;
        if (!contact.first_name && firstName) patch.first_name = firstName;
        if (!contact.last_name && lastName) patch.last_name = lastName;
        if (Object.keys(patch).length) {
          const { error: contactUpdateError } = await db.from('contacts')
            .update({ ...patch, updated_at: new Date().toISOString() })
            .eq('id', contact.id)
            .eq('organization_id', org.id);
          if (contactUpdateError) console.warn('[public-demo-request] existing contact enrichment skipped:', contactUpdateError.message);
        }
      }

      const recentCutoff = new Date(Date.now() - 15 * 60 * 1000).toISOString();
      const { data: recentLead, error: recentLeadError } = await db
        .from('opportunities')
        .select('id')
        .eq('organization_id', org.id)
        .eq('contact_id', contact.id)
        .eq('title', 'DSP SMART Demo Request')
        .gte('created_at', recentCutoff)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (recentLeadError) {
        console.error('[public-demo-request] duplicate check failed:', recentLeadError.message);
        return res.status(503).json({ error: 'We could not save your request right now. Please try again shortly.' });
      }
      if (recentLead) return res.status(201).json({ success: true, duplicate: true });

      // The legacy DSP Academy CRM opportunities table predates user_profiles.
      // Its assigned_to foreign key still references public.profiles(id), whereas
      // contacts and tasks_and_approvals use public.user_profiles(id). Resolve the
      // matching legacy profile by auth user ID and keep the human-readable name if
      // no legacy profile exists; never send a user_profiles ID to this FK.
      let legacyAssigneeId: string | null = null;
      let legacyAssigneeName = ownerName;
      if (ownerId) {
        const { data: legacyAssignee, error: legacyAssigneeError } = await db
          .from('profiles')
          .select('id, full_name')
          .eq('user_id', ownerId)
          .maybeSingle();
        if (legacyAssigneeError) {
          console.warn('[public-demo-request] legacy CRM assignee lookup skipped:', legacyAssigneeError.message);
        } else if (legacyAssignee) {
          legacyAssigneeId = legacyAssignee.id;
          legacyAssigneeName = legacyAssignee.full_name || ownerName;
        }
      }

      const nextFollowUp = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
      const note = 'Demo requested through /sale-pitch. Contact the prospect to arrange a DSP SMART walkthrough.';
      const { data: opportunity, error: opportunityError } = await db
        .from('opportunities')
        .insert({
          organization_id: org.id,
          contact_id: contact.id,
          title: 'DSP SMART Demo Request',
          interested_product: 'DSP SMART',
          lead_source: 'DSP SMART Sales Page',
          qualification_status: 'pending',
          lead_score: 72,
          assigned_to: legacyAssigneeId,
          assigned_name: legacyAssigneeName,
          stage_name: 'New Lead',
          next_follow_up: nextFollowUp,
          next_action: 'Call to arrange the requested DSP SMART demo',
          estimated_value_minor: 0,
          currency: 'NGN',
          notes: note,
        })
        .select('id, contact_id, title, stage_name, created_at')
        .single();

      if (opportunityError || !opportunity) {
        if (createdContact) {
          await db.from('contacts').delete().eq('id', contact.id).eq('organization_id', org.id);
          try {
            await incrementUsageCounterLive(db, org.id, { crmContacts: -1 });
          } catch (usageError: any) {
            console.warn('[public-demo-request] CRM usage rollback skipped:', usageError?.message || usageError);
          }
        }
        console.error('[public-demo-request] CRM opportunity save failed:', opportunityError?.message || 'no opportunity returned');
        return res.status(503).json({ error: 'We could not save your request right now. Please try again shortly.' });
      }

      const { error: activityError } = await db.from('crm_activities').insert({
        organization_id: org.id,
        contact_id: contact.id,
        opportunity_id: opportunity.id,
        actor_id: ownerId,
        activity_type: 'note',
        title: 'Website demo request received',
        details: fullName + ' submitted the DSP SMART demo form at /sale-pitch.',
      });
      if (activityError) console.warn('[public-demo-request] CRM activity log skipped:', activityError.message);

      const { error: taskError } = await db.from('tasks_and_approvals').insert({
        organization_id: org.id,
        item_kind: 'task',
        category: 'sales',
        title: 'Contact demo lead: ' + fullName,
        description: 'Call ' + phone + ' or email ' + email + ' to arrange the requested DSP SMART demo.',
        assigned_to: ownerId,
        related_entity_type: 'opportunities',
        related_entity_id: opportunity.id,
        due_at: nextFollowUp,
        priority: 'high',
        status: 'pending',
      });
      if (taskError) console.warn('[public-demo-request] sales follow-up task skipped:', taskError.message);

      const eventPayload = {
        contactId: contact.id,
        opportunityId: opportunity.id,
        firstName,
        lastName,
        contactName: fullName,
        email,
        phone,
        company: '',
        leadSource: 'DSP SMART Sales Page',
        interestedProduct: 'DSP SMART',
        title: opportunity.title,
        stageName: opportunity.stage_name,
        estimatedValueNaira: 0,
        nextAction: 'Call to arrange the requested DSP SMART demo',
        assignedTo: ownerId,
      };
      void Promise.all([
        emitWorkflowEvent({
          db,
          orgId: org.id,
          eventType: 'lead.created',
          entityType: 'opportunities',
          entityId: opportunity.id,
          payload: eventPayload,
        }),
        emitWorkflowEvent({
          db,
          orgId: org.id,
          eventType: 'opportunity.created',
          entityType: 'opportunities',
          entityId: opportunity.id,
          payload: eventPayload,
        }),
      ]).catch((workflowError: any) => {
        console.warn('[public-demo-request] lead automations skipped:', workflowError?.message || workflowError);
      });

      console.info('[public-demo-request] CRM lead created for ' + ownerName + '.');
      return res.status(201).json({ success: true, contactId: contact.id, opportunityId: opportunity.id });
    } catch (error: any) {
      console.error('[public-demo-request] unexpected failure:', error?.message || error);
      return res.status(500).json({ error: 'We could not submit your request. Please try again.' });
    }
  });

  // ---------------------------------------------------------------------------
  // PUBLIC HEALTH & AUTH STATUS
  // ---------------------------------------------------------------------------
  app.get('/api/health', (_req, res) => {
    // Public health checks intentionally reveal service availability only.
    // Provider configuration, model identifiers and infrastructure details stay server-side.
    res.json({ status: 'ok', product: 'DSP SMART' });
  });

  app.get('/api/auth/status', (_req, res) => {
    // The client only needs to know whether the first-admin setup has been claimed.
    // Do not disclose backend or AI-provider configuration to unauthenticated callers.
    res.json({ adminClaimed: isSupabaseServerConfigured || dbStore.adminClaimed });
  });

  // Legacy local-auth endpoints are permanently disabled; Supabase Auth owns login.
  app.post('/api/auth/claim-admin', (_req, res) => {
    return res.status(410).json({
      error: 'Authentication is managed through Supabase Auth. Sign in with your verified administrator credentials.',
    });
  });

  app.post('/api/auth/login', (_req, res) => {
    return res.status(410).json({
      error: 'Direct local login is disabled when Supabase Auth is active. Sign in via Supabase Auth.',
    });
  });

  // ---------------------------------------------------------------------------
  // AUTHENTICATED SESSION BOOTSTRAP
  // ---------------------------------------------------------------------------
  app.get('/api/auth/mfa/assurance', requireAuth, async (req: AuthedRequest, res) => {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!token || !supabaseServer) {
      return res.status(503).json({ configured: false, requiredForPlatformAdmins: true });
    }
    try {
      const { data, error } = await supabaseServer.auth.mfa.getAuthenticatorAssuranceLevel(token);
      if (error) return res.status(503).json({ error: 'Unable to read MFA assurance.' });
      return res.json({
        configured: true,
        currentLevel: data.currentLevel || 'aal1',
        nextLevel: data.nextLevel || null,
        requiredForPlatformAdmins: process.env.DSP_REQUIRE_PLATFORM_ADMIN_MFA === 'true',
        isPlatformAdmin: Boolean(req.isPlatformAdmin),
      });
    } catch {
      return res.status(503).json({ error: 'Unable to read MFA assurance.' });
    }
  });

  app.get('/api/auth/me', requireAuth, async (req: AuthedRequest, res, next) => {
    try {
      const user = req.user!;
      const db = req.dbClient;

      if (db) {
        let accessibleOrgs = await getAccessibleOrganizationsDb(db, user, Boolean(req.isPlatformAdmin));

        // If newly registered client user has zero org memberships yet and has organization_name metadata, provision workspace
        if (!req.isPlatformAdmin && accessibleOrgs.length === 0 && req.authMetadata?.organization_name) {
          await ensureClientWorkspaceOnSignupDb(db, {
            id: user.id,
            email: user.email,
            fullName: user.fullName,
            organizationName: String(req.authMetadata.organization_name),
            industry: req.authMetadata.industry ? String(req.authMetadata.industry) : undefined,
          });
          accessibleOrgs = await getAccessibleOrganizationsDb(db, user, false);
        }

        const [memsRes, asgRes, plans] = await Promise.all([
          db.from('organization_members').select('*, organization_roles(role_key, name)').eq('user_id', user.id),
          db.from('agency_staff_assignments').select('*').eq('staff_user_id', user.id).eq('status', 'active'),
          fetchSubscriptionPlansDb(db),
        ]);

        const memberships = (memsRes.data || []).map((m: any) => {
          const rk = m.organization_roles?.role_key || 'client_viewer';
          return {
            id: m.id,
            organizationId: m.organization_id,
            userId: m.user_id,
            roleKey: rk,
            roleLabel: m.organization_roles?.name || rk.replace(/_/g, ' '),
            permissions: m.membership_status === 'active' ? resolveRolePermissions(rk) : [],
            status: m.membership_status,
          };
        });

        const assignments = (asgRes.data || []).map((a: any) => ({
          id: a.id,
          agencyOrgId: a.agency_organization_id,
          clientOrgId: a.client_organization_id,
          staffUserId: a.staff_user_id,
          staffName: user.fullName,
          assignmentRole: a.assignment_role,
          relationshipType: 'managed',
          status: a.status,
        }));

        return res.json({
          user,
          platformRole: req.platformRole || null,
          isPlatformAdmin: Boolean(req.isPlatformAdmin),
          organizations: accessibleOrgs,
          memberships,
          assignments,
          agents: AI_AGENTS,
          plans: plans.filter((p) => p.isActive),
        });
      }

      return res.json({
        user,
        platformRole: req.platformRole || null,
        isPlatformAdmin: Boolean(req.isPlatformAdmin),
        organizations: getAccessibleOrganizationsForUser(user),
        memberships: [],
        assignments: [],
        agents: AI_AGENTS,
        plans: [],
      });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/workspace/:orgId/bootstrap', requireAuth, async (req: AuthedRequest, res, next) => {
    try {
      const orgId = String(req.params.orgId);
      if (!(await assertOrgAccess(req, res, orgId))) return;

      const user = req.user!;
      const db = req.dbClient;
      if (!db) {
        return res.status(503).json({ error: 'Supabase database connection is not configured on the server.' });
      }

      const isAll = orgId === 'all';
      const permissions = isAll
        ? ['*']
        : await getUserPermissionsForOrgDb(db, user, orgId, Boolean(req.isPlatformAdmin));
      const canReadFinance = permissions.includes('*') || permissions.includes('finance.read');
      const canReadBilling = permissions.includes('*') || permissions.includes('billing.read') || permissions.includes('org.manage');

      const workspaceData = await fetchWorkspaceDataDb(
        db,
        orgId,
        user,
        Boolean(req.isPlatformAdmin),
        canReadFinance,
        permissions
      );

      const billingTargetOrgId = isAll ? workspaceData.organizations[0]?.id || '' : orgId;
      const billingSummary = canReadBilling
        ? billingTargetOrgId
          ? await buildOrgBillingSummaryLive(db, billingTargetOrgId)
          : await buildOrgBillingSummaryLive(null, 'all')
        : null;

      res.json({
        activeOrganizationId: orgId,
        permissions,
        billingSummary,
        ...workspaceData,
      });
    } catch (err) {
      next(err);
    }
  });

  // Create new client workspace (Platform Admin)
  app.post('/api/workspaces', requireAuth, requirePlatformAdmin, async (req: AuthedRequest, res, next) => {
    try {
      const db = req.dbClient;
      if (!db) return res.status(503).json({ error: 'Supabase not configured.' });

      const user = req.user!;
      const { name, industry, commercialModel, monthlyValueNaira } = req.body || {};
      if (typeof name !== 'string' || !name.trim()) {
        return res.status(400).json({ error: 'Organization name is required.' });
      }
      const model: CommercialModel = ['agency_managed', 'hybrid', 'self_service'].includes(commercialModel)
        ? commercialModel
        : 'agency_managed';
      const monthlyValueMinor = Math.max(0, Math.round(Number(monthlyValueNaira || 0) * 100));
      const slug = `${name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${Date.now().toString().slice(-4)}`;

      const { data: orgRow, error } = await db
        .from('organizations')
        .insert({
          name: name.trim(),
          slug,
          organization_type: 'client',
          commercial_model: model,
          status: model === 'self_service' ? 'trial' : 'active',
          industry: (industry || 'General Business').trim(),
          timezone: 'Africa/Lagos',
          currency: 'NGN',
          owner_user_id: user.id,
          settings: {
            monthlyValueMinor,
            healthNote: 'Workspace initialized',
            healthState: model === 'self_service' ? 'Trial' : 'Active',
            entitledModules: CLIENT_MODULES,
            autonomyMode: 'draft_and_approve',
          },
        })
        .select('*')
        .single();

      if (error || !orgRow) {
        return res.status(400).json({ error: error?.message || 'Failed to create organization.' });
      }

      try {
        await db.rpc('seed_default_organization_roles', { target_org_id: orgRow.id });
      } catch {
        // non-blocking
      }

      await recordAuditLogDb(db, {
        organizationId: orgRow.id,
        actorUserId: user.id,
        actorName: user.fullName,
        action: 'WORKSPACE_CREATED',
        entityType: 'organizations',
        entityId: orgRow.id,
        details: `Created ${model} workspace "${orgRow.name}".`,
      });

      res.status(201).json({
        id: orgRow.id,
        name: orgRow.name,
        slug: orgRow.slug,
        organizationType: orgRow.organization_type,
        commercialModel: orgRow.commercial_model,
        status: orgRow.status,
        industry: orgRow.industry,
        timezone: orgRow.timezone,
        currency: orgRow.currency,
        monthlyValueMinor,
        healthNote: 'Workspace initialized',
        healthState: model === 'self_service' ? 'Trial' : 'Active',
        entitledModules: CLIENT_MODULES,
        autonomyMode: 'draft_and_approve',
        createdAt: orgRow.created_at,
      });
    } catch (err) {
      next(err);
    }
  });

  // ---------------------------------------------------------------------------
  // CRM: CONTACTS & OPPORTUNITIES
  // ---------------------------------------------------------------------------
  app.post('/api/crm/opportunities', requireAuth, async (req: AuthedRequest, res, next) => {
    try {
      const db = req.dbClient;
      if (!db) return res.status(503).json({ error: 'Supabase not configured.' });

      const orgId = String(req.headers['x-organization-id'] || req.body?.organizationId || '');
      if (!orgId || orgId === 'all' || !isUuid(orgId)) {
        return res.status(400).json({ error: 'Select a specific workspace before creating a CRM record.' });
      }
      if (!(await assertOrgAccess(req, res, orgId, 'crm.write'))) return;

      const gate = await checkMutationAllowedAndQuotaLive(db, orgId, 'crm_contacts', 1);
      if (!gate.allowed) {
        return res.status(gate.statusCode).json({
          error: gate.reason,
          upgradeRequired: true,
          upgradePrompt: gate.upgradePrompt,
        });
      }

      const { firstName, lastName, email, phone, company, leadSource, interestedProduct, estimatedValueNaira, nextAction, notes } = req.body || {};
      if (!firstName || (!email && !phone)) {
        return res.status(400).json({ error: 'First name and at least an email or phone number are required.' });
      }

      const normEmail = String(email || '').trim().toLowerCase();
      const normPhone = String(phone || '').trim();

      // Deduplicate contact inside active organization ONLY
      let existingContact: any = null;
      if (normEmail) {
        const { data } = await db
          .from('contacts')
          .select('*')
          .eq('organization_id', orgId)
          .ilike('email', normEmail)
          .maybeSingle();
        existingContact = data;
      }

      const isNewContact = !existingContact;
      let contactRow = existingContact;
      if (!contactRow) {
        const { data, error } = await db
          .from('contacts')
          .insert({
            organization_id: orgId,
            first_name: String(firstName).trim(),
            last_name: String(lastName || '').trim(),
            email: normEmail || null,
            phone: normPhone || null,
            company: String(company || '').trim() || null,
            position: 'Decision Maker',
            country: 'Nigeria',
            city: 'Lagos',
            lead_source: String(leadSource || 'Website'),
            assigned_owner_id: req.user!.id,
            consent_status: 'opted_in',
            notes: String(notes || '') || null,
          })
          .select('*')
          .single();
        if (error || !data) {
          return res.status(400).json({ error: error?.message || 'Failed to save CRM contact.' });
        }
        contactRow = data;
        await incrementUsageCounterLive(db, orgId, { crmContacts: 1 });
      }

      const valueMinor = Math.max(0, Math.round(Number(estimatedValueNaira || 0) * 100));
      const { data: oppRow, error: oppErr } = await db
        .from('opportunities')
        .insert({
          organization_id: orgId,
          contact_id: contactRow.id,
          title: String(interestedProduct || 'Growth Engagement'),
          interested_product: String(interestedProduct || 'Growth Engagement'),
          lead_source: String(leadSource || 'Website'),
          qualification_status: 'pending',
          lead_score: 72,
          assigned_to: req.user!.id,
          stage_name: 'New Lead',
          next_follow_up: new Date(Date.now() + 86400000).toISOString(),
          next_action: String(nextAction || 'Initial qualification call'),
          estimated_value_minor: valueMinor,
          currency: 'NGN',
          notes: String(notes || '') || null,
        })
        .select('*')
        .single();

      if (oppErr || !oppRow) {
        return res.status(400).json({ error: oppErr?.message || 'Failed to save CRM opportunity.' });
      }

      const fullContactName = `${contactRow.first_name} ${contactRow.last_name || ''}`.trim();
      await db.from('crm_activities').insert({
        organization_id: orgId,
        contact_id: contactRow.id,
        opportunity_id: oppRow.id,
        actor_id: req.user!.id,
        activity_type: 'note',
        title: 'Lead & opportunity created',
        details: `${fullContactName} · ${oppRow.title}`,
      });

      await recordAuditLogDb(db, {
        organizationId: orgId,
        actorUserId: req.user!.id,
        actorName: req.user!.fullName,
        action: 'OPPORTUNITY_CREATED',
        entityType: 'opportunities',
        entityId: oppRow.id,
        details: `Created lead for ${fullContactName}`,
      });

      const eventDb = createVaultServiceRoleClient() || db;
      const eventPayload = {
        contactId: contactRow.id,
        opportunityId: oppRow.id,
        firstName: contactRow.first_name,
        lastName: contactRow.last_name || '',
        contactName: fullContactName,
        email: contactRow.email || '',
        phone: contactRow.phone || '',
        company: contactRow.company || '',
        leadSource: oppRow.lead_source || contactRow.lead_source || 'Website',
        interestedProduct: oppRow.interested_product || oppRow.title || '',
        title: oppRow.title,
        stageName: oppRow.stage_name,
        estimatedValueNaira: Math.round(Number(oppRow.estimated_value_minor || 0) / 100),
        nextAction: oppRow.next_action || '',
        assignedTo: oppRow.assigned_to || req.user!.id,
      };
      const leadEvents = [
        emitWorkflowEvent({
          db: eventDb,
          orgId,
          eventType: 'lead.created',
          entityType: 'opportunities',
          entityId: oppRow.id,
          payload: eventPayload,
        }),
        emitWorkflowEvent({
          db: eventDb,
          orgId,
          eventType: 'opportunity.created',
          entityType: 'opportunities',
          entityId: oppRow.id,
          payload: eventPayload,
        }),
        ...(isNewContact ? [
          emitWorkflowEvent({
            db: eventDb,
            orgId,
            eventType: 'contact.created',
            entityType: 'contacts',
            entityId: contactRow.id,
            payload: eventPayload,
          }),
        ] : []),
      ];
      void Promise.all(leadEvents).catch((wfErr: any) => {
        console.warn('[automation] lead/contact/opportunity event skipped:', wfErr?.message || wfErr);
      });

      res.status(201).json({ contact: contactRow, opportunity: oppRow });
    } catch (err) {
      next(err);
    }
  });

  app.patch('/api/crm/opportunities/:id/stage', requireAuth, async (req: AuthedRequest, res, next) => {
    try {
      const db = req.dbClient;
      if (!db) return res.status(503).json({ error: 'Supabase not configured.' });

      const { data: opp } = await db
        .from('opportunities')
        .select('*')
        .eq('id', req.params.id)
        .maybeSingle();
      if (!opp) return res.status(404).json({ error: 'Opportunity not found.' });
      if (!(await assertOrgAccess(req, res, opp.organization_id, 'crm.write'))) return;

      const gate = await checkMutationAllowedAndQuotaLive(db, opp.organization_id);
      if (!gate.allowed) {
        return res.status(gate.statusCode).json({ error: gate.reason, upgradeRequired: true, upgradePrompt: gate.upgradePrompt });
      }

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

      const prev = opp.stage_name;
      const previousQualificationStatus = String(opp.qualification_status || 'pending');
      const nextQualificationStatus = stageName === 'Qualified' ? 'qualified' : previousQualificationStatus;
      const updatePayload: Record<string, any> = { stage_name: stageName };
      if (nextQualificationStatus !== previousQualificationStatus) updatePayload.qualification_status = nextQualificationStatus;
      if (nextAction) updatePayload.next_action = String(nextAction);

      const { data: updated, error } = await db
        .from('opportunities')
        .update(updatePayload)
        .eq('id', opp.id)
        .select('*')
        .single();
      if (error) return res.status(400).json({ error: error.message });

      await db.from('crm_activities').insert({
        organization_id: opp.organization_id,
        contact_id: opp.contact_id,
        opportunity_id: opp.id,
        actor_id: req.user!.id,
        activity_type: 'status_change',
        title: `Stage changed: ${prev} -> ${stageName}`,
        details: `Updated by ${req.user!.fullName}`,
      });

      await recordAuditLogDb(db, {
        organizationId: opp.organization_id,
        actorUserId: req.user!.id,
        actorName: req.user!.fullName,
        action: 'STAGE_UPDATED',
        entityType: 'opportunities',
        entityId: opp.id,
        details: `${opp.title}: ${prev} -> ${stageName}`,
      });

      const stageEventDb = createVaultServiceRoleClient() || db;
      void (async () => {
        const { data: contactRow } = opp.contact_id
          ? await stageEventDb.from('contacts').select('first_name, last_name, email, phone').eq('id', opp.contact_id).maybeSingle()
          : { data: null };
        const contactName = contactRow
          ? `${contactRow.first_name || ''} ${contactRow.last_name || ''}`.trim()
          : opp.title;
        const stagePayload = {
          opportunityId: opp.id,
          contactId: opp.contact_id || null,
          contactName,
          firstName: contactRow?.first_name || '',
          lastName: contactRow?.last_name || '',
          email: contactRow?.email || '',
          phone: contactRow?.phone || '',
          title: opp.title,
          previousStage: prev,
          stageName,
          previousQualificationStatus,
          qualificationStatus: nextQualificationStatus,
          leadScore: Number(opp.lead_score || 0),
          estimatedValueNaira: Math.round(Number(opp.estimated_value_minor || 0) / 100),
          leadSource: opp.lead_source || '',
        };
        await emitWorkflowEvent({
          db: stageEventDb,
          orgId: opp.organization_id,
          eventType: 'opportunity.stage_changed',
          entityType: 'opportunities',
          entityId: opp.id,
          payload: stagePayload,
        });
        if (stageName === 'Won') {
          await emitWorkflowEvent({
            db: stageEventDb,
            orgId: opp.organization_id,
            eventType: 'opportunity.won',
            entityType: 'opportunities',
            entityId: opp.id,
            payload: stagePayload,
          });
        } else if (stageName === 'Lost') {
          await emitWorkflowEvent({
            db: stageEventDb,
            orgId: opp.organization_id,
            eventType: 'opportunity.lost',
            entityType: 'opportunities',
            entityId: opp.id,
            payload: stagePayload,
          });
        }
        if (nextQualificationStatus !== previousQualificationStatus) {
          await emitWorkflowEvent({
            db: stageEventDb,
            orgId: opp.organization_id,
            eventType: 'lead.qualification_changed',
            entityType: 'opportunities',
            entityId: opp.id,
            payload: stagePayload,
          });
        }
      })().catch((wfErr: any) => {
        console.warn('[automation] opportunity stage event skipped:', wfErr?.message || wfErr);
      });

      res.json(updated);
    } catch (err) {
      next(err);
    }
  });

  // ---------------------------------------------------------------------------
  // TASKS & APPROVALS
  // ---------------------------------------------------------------------------
  app.patch('/api/tasks/:id', requireAuth, async (req: AuthedRequest, res, next) => {
    try {
      const db = req.dbClient;
      if (!db) return res.status(503).json({ error: 'Supabase not configured.' });

      const { data: item } = await db
        .from('tasks_and_approvals')
        .select('*')
        .eq('id', req.params.id)
        .maybeSingle();
      if (!item) return res.status(404).json({ error: 'Item not found.' });
      if (!(await assertOrgAccess(req, res, item.organization_id))) return;

      const { status } = req.body || {};
      if (!['pending', 'in_progress', 'approved', 'rejected', 'completed'].includes(status)) {
        return res.status(400).json({ error: 'Invalid status.' });
      }
      if (item.item_kind === 'approval' && ['approved', 'rejected'].includes(status)) {
        const perms = await getUserPermissionsForOrgDb(db, req.user!, item.organization_id, Boolean(req.isPlatformAdmin));
        if (!perms.includes('*') && !perms.includes('approvals.review')) {
          return res.status(403).json({ error: 'You do not have approval sign-off permissions for this workspace.' });
        }
      }

      const { data: updated, error } = await db
        .from('tasks_and_approvals')
        .update({
          status,
          reviewed_by: req.user!.id,
          reviewed_at: new Date().toISOString(),
        })
        .eq('id', item.id)
        .select('*')
        .single();
      if (error) return res.status(400).json({ error: error.message });

      if (item.item_kind === 'approval' && item.related_entity_type === 'marketing_campaigns' && ['approved', 'rejected'].includes(status)) {
        const campaignStatus = status === 'approved' ? 'approved' : 'draft';
        const { error: campaignError } = await db.from('marketing_campaigns')
          .update({ status: campaignStatus })
          .eq('id', item.related_entity_id)
          .eq('organization_id', item.organization_id);
        if (campaignError) return res.status(400).json({ error: 'Approval was recorded, but the campaign status could not be synchronized: ' + campaignError.message });
      }

      await recordAuditLogDb(db, {
        organizationId: item.organization_id,
        actorUserId: req.user!.id,
        actorName: req.user!.fullName,
        action: `TASK_${status.toUpperCase()}`,
        entityType: 'tasks_and_approvals',
        entityId: item.id,
        details: item.title,
      });

      const taskEventDb = createVaultServiceRoleClient() || db;
      if (status === 'completed') {
        void emitWorkflowEvent({
          db: taskEventDb,
          orgId: item.organization_id,
          eventType: 'task.completed',
          entityType: 'tasks_and_approvals',
          entityId: item.id,
          payload: {
            taskId: item.id,
            title: item.title,
            category: item.category || '',
            status,
            priority: item.priority || '',
          },
        }).catch(() => {});
      }
      if (item.item_kind === 'approval' && ['approved', 'rejected'].includes(status)) {
        void emitWorkflowEvent({
          db: taskEventDb,
          orgId: item.organization_id,
          eventType: 'approval.reviewed',
          entityType: 'tasks_and_approvals',
          entityId: item.id,
          payload: {
            approvalId: item.id,
            title: item.title,
            status,
            relatedEntityType: item.related_entity_type || '',
          },
        }).catch(() => {});
      }

      res.json(updated);
    } catch (err) {
      next(err);
    }
  });

  // ---------------------------------------------------------------------------
  // BUSINESS INTELLIGENCE: GOALS AND EXECUTION
  // ---------------------------------------------------------------------------
  app.get('/api/business-intelligence/goals', requireAuth, async (req: AuthedRequest, res, next) => {
    try {
      const db = req.dbClient;
      if (!db) return res.status(503).json({ error: 'Supabase not configured.' });
      const orgId = String(req.headers['x-organization-id'] || req.query.organizationId || '');
      if (!orgId || orgId === 'all' || !isUuid(orgId)) return res.status(400).json({ error: 'Select a specific workspace.' });
      if (!(await assertOrgAccess(req, res, orgId, 'reports.read'))) return;
      const { data, error } = await db
        .from('business_goals')
        .select('*, business_goal_actions(*)')
        .eq('organization_id', orgId)
        .order('due_on', { ascending: true, nullsFirst: false });
      if (error) return res.status(400).json({ error: error.message });
      res.json(data || []);
    } catch (err) { next(err); }
  });

  app.post('/api/business-intelligence/goals', requireAuth, async (req: AuthedRequest, res, next) => {
    try {
      const db = req.dbClient;
      if (!db) return res.status(503).json({ error: 'Supabase not configured.' });
      const orgId = String(req.headers['x-organization-id'] || req.body?.organizationId || '');
      if (!orgId || orgId === 'all' || !isUuid(orgId)) return res.status(400).json({ error: 'Select a specific workspace.' });
      if (!(await assertOrgAccess(req, res, orgId, 'org.manage'))) return;
      const body = req.body || {};
      const title = typeof body.title === 'string' ? body.title.trim() : '';
      const target = Number(body.targetValue);
      if (title.length < 2 || title.length > 180 || !Number.isFinite(target) || target === 0) {
        return res.status(400).json({ error: 'Provide a goal title and a non-zero numeric target.' });
      }
      const quota = await checkMutationAllowedAndQuotaLive(db, orgId, 'goals', 1);
      if (!quota.allowed) return res.status(quota.statusCode).json({ error: quota.reason, upgradeRequired: true, quota: quota.upgradePrompt });
      const { data, error } = await db.from('business_goals').insert({
        organization_id: orgId,
        title,
        description: String(body.description || '').trim(),
        metric_key: String(body.metricKey || 'custom'),
        baseline_value: Number.isFinite(Number(body.baselineValue)) ? Number(body.baselineValue) : 0,
        target_value: target,
        current_value: Number.isFinite(Number(body.currentValue)) ? Number(body.currentValue) : 0,
        unit: String(body.unit || 'count'),
        starts_on: body.startsOn || null,
        due_on: body.dueOn || null,
        owner_id: isUuid(body.ownerId) ? body.ownerId : null,
        created_by: req.user!.id,
        status: 'active',
      }).select('*, business_goal_actions(*)').single();
      if (error || !data) return res.status(400).json({ error: error?.message || 'Could not create the goal.' });
      await recordAuditLogDb(db, {
        organizationId: orgId, actorUserId: req.user!.id, actorName: req.user!.fullName,
        action: 'BUSINESS_GOAL_CREATED', entityType: 'business_goals', entityId: data.id, details: title,
      });
      res.status(201).json(data);
    } catch (err) { next(err); }
  });

  app.patch('/api/business-intelligence/goals/:goalId', requireAuth, async (req: AuthedRequest, res, next) => {
    try {
      const db = req.dbClient;
      if (!db) return res.status(503).json({ error: 'Supabase not configured.' });
      const orgId = String(req.headers['x-organization-id'] || req.body?.organizationId || '');
      if (!orgId || orgId === 'all' || !isUuid(orgId) || !isUuid(req.params.goalId)) return res.status(400).json({ error: 'Select a valid workspace and goal.' });
      if (!(await assertOrgAccess(req, res, orgId, 'org.manage'))) return;
      const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
      if (req.body?.currentValue !== undefined) {
        const current = Number(req.body.currentValue);
        if (!Number.isFinite(current)) return res.status(400).json({ error: 'Current progress must be a valid number.' });
        patch.current_value = current;
      }
      if (typeof req.body?.status === 'string' && ['draft','active','at_risk','completed','paused','cancelled'].includes(req.body.status)) {
        patch.status = req.body.status;
      }
      const { data, error } = await db.from('business_goals').update(patch)
        .eq('id', req.params.goalId).eq('organization_id', orgId).select('*, business_goal_actions(*)').maybeSingle();
      if (error) return res.status(400).json({ error: error.message });
      if (!data) return res.status(404).json({ error: 'Business goal not found.' });
      await recordAuditLogDb(db, {
        organizationId: orgId, actorUserId: req.user!.id, actorName: req.user!.fullName,
        action: 'BUSINESS_GOAL_UPDATED', entityType: 'business_goals', entityId: data.id,
        details: 'Updated goal progress or status.',
      });
      res.json(data);
    } catch (err) { next(err); }
  });

  app.post('/api/business-intelligence/goals/:goalId/actions', requireAuth, async (req: AuthedRequest, res, next) => {
    try {
      const db = req.dbClient;
      if (!db) return res.status(503).json({ error: 'Supabase not configured.' });
      const orgId = String(req.headers['x-organization-id'] || req.body?.organizationId || '');
      if (!orgId || orgId === 'all' || !isUuid(orgId) || !isUuid(req.params.goalId)) return res.status(400).json({ error: 'Select a valid workspace and goal.' });
      if (!(await assertOrgAccess(req, res, orgId, 'org.manage'))) return;
      const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
      if (title.length < 2 || title.length > 180) return res.status(400).json({ error: 'Action title must be between 2 and 180 characters.' });
      const { data: goal } = await db.from('business_goals').select('id').eq('id', req.params.goalId).eq('organization_id', orgId).maybeSingle();
      if (!goal) return res.status(404).json({ error: 'Business goal not found in this workspace.' });
      const { data, error } = await db.from('business_goal_actions').insert({
        organization_id: orgId, goal_id: goal.id, title,
        description: String(req.body.description || '').trim(),
        expected_outcome: String(req.body.expectedOutcome || '').trim(),
        due_on: req.body.dueOn || null,
        owner_id: isUuid(req.body.ownerId) ? req.body.ownerId : null,
        created_by: req.user!.id,
      }).select('*').single();
      if (error || !data) return res.status(400).json({ error: error?.message || 'Could not create the action.' });
      await recordAuditLogDb(db, {
        organizationId: orgId, actorUserId: req.user!.id, actorName: req.user!.fullName,
        action: 'BUSINESS_GOAL_ACTION_CREATED', entityType: 'business_goal_actions', entityId: data.id, details: title,
      });
      res.status(201).json(data);
    } catch (err) { next(err); }
  });

  app.patch('/api/business-intelligence/goals/:goalId/actions/:actionId', requireAuth, async (req: AuthedRequest, res, next) => {
    try {
      const db = req.dbClient;
      if (!db) return res.status(503).json({ error: 'Supabase not configured.' });
      const orgId = String(req.headers['x-organization-id'] || req.body?.organizationId || '');
      if (!orgId || orgId === 'all' || !isUuid(orgId) || !isUuid(req.params.goalId) || !isUuid(req.params.actionId)) return res.status(400).json({ error: 'Select a valid workspace and action.' });
      if (!(await assertOrgAccess(req, res, orgId, 'org.manage'))) return;
      const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
      if (typeof req.body?.status === 'string' && ['planned','in_progress','blocked','completed','cancelled'].includes(req.body.status)) {
        patch.status = req.body.status;
        patch.completed_at = req.body.status === 'completed' ? new Date().toISOString() : null;
      }
      if (typeof req.body?.actualResult === 'string') patch.actual_result = req.body.actualResult.trim();
      const { data, error } = await db.from('business_goal_actions').update(patch)
        .eq('id', req.params.actionId).eq('goal_id', req.params.goalId).eq('organization_id', orgId)
        .select('*').maybeSingle();
      if (error) return res.status(400).json({ error: error.message });
      if (!data) return res.status(404).json({ error: 'Goal action not found.' });
      await recordAuditLogDb(db, {
        organizationId: orgId, actorUserId: req.user!.id, actorName: req.user!.fullName,
        action: 'BUSINESS_GOAL_ACTION_UPDATED', entityType: 'business_goal_actions', entityId: data.id,
        details: 'Updated action status or actual result.',
      });
      res.json(data);
    } catch (err) { next(err); }
  });

  // ---------------------------------------------------------------------------
  // MARKETING, INBOX, CONTENT STUDIO, PAID ADS
  // ---------------------------------------------------------------------------
  app.get('/api/engagement/channel-consent', requireAuth, async (req: AuthedRequest, res, next) => {
    try {
      const db = req.dbClient;
      if (!db) return res.status(503).json({ error: 'Supabase not configured.' });
      const orgId = String(req.headers['x-organization-id'] || req.query.organizationId || '');
      if (!orgId || orgId === 'all' || !isUuid(orgId)) return res.status(400).json({ error: 'Select a specific workspace.' });
      if (!(await assertOrgAccess(req, res, orgId, 'marketing.write'))) return;
      let query = db.from('contact_channel_consents').select('*').eq('organization_id', orgId);
      if (req.query.contactId && isUuid(String(req.query.contactId))) query = query.eq('contact_id', String(req.query.contactId));
      const { data, error } = await query.order('updated_at', { ascending: false });
      if (error) return res.status(400).json({ error: error.message });
      res.json(data || []);
    } catch (err) { next(err); }
  });

  app.post('/api/engagement/channel-consent', requireAuth, async (req: AuthedRequest, res, next) => {
    try {
      const db = req.dbClient;
      if (!db) return res.status(503).json({ error: 'Supabase not configured.' });
      const orgId = String(req.headers['x-organization-id'] || req.body?.organizationId || '');
      const { contactId, channel, consentStatus, consentSource, evidenceReference } = req.body || {};
      if (!orgId || orgId === 'all' || !isUuid(orgId) || !isUuid(contactId)) return res.status(400).json({ error: 'Select a valid workspace and contact.' });
      if (!(await assertOrgAccess(req, res, orgId, 'marketing.write'))) return;
      if (!['email','whatsapp'].includes(channel) || !['opted_in','opted_out','pending'].includes(consentStatus)) return res.status(400).json({ error: 'Invalid channel or consent status.' });
      if (consentStatus === 'opted_in' && (!evidenceReference || !String(evidenceReference).trim())) return res.status(400).json({ error: 'An evidence reference is required to record channel opt-in.' });
      const { data: contact } = await db.from('contacts').select('id').eq('id', contactId).eq('organization_id', orgId).maybeSingle();
      if (!contact) return res.status(404).json({ error: 'Contact not found in this workspace.' });
      const now = new Date().toISOString();
      const { data, error } = await db.from('contact_channel_consents').upsert({
        organization_id: orgId, contact_id: contactId, channel, consent_status: consentStatus,
        consent_source: String(consentSource || 'manual').slice(0,80),
        evidence_reference: evidenceReference ? String(evidenceReference).slice(0,500) : null,
        captured_at: consentStatus === 'opted_in' ? now : undefined,
        revoked_at: consentStatus === 'opted_out' ? now : null,
        created_by: req.user!.id, updated_at: now,
      }, { onConflict: 'organization_id,contact_id,channel' }).select('*').single();
      if (error || !data) return res.status(400).json({ error: error?.message || 'Could not save consent.' });
      await recordAuditLogDb(db, {
        organizationId: orgId, actorUserId: req.user!.id, actorName: req.user!.fullName,
        action: 'CHANNEL_CONSENT_UPDATED', entityType: 'contact_channel_consents', entityId: data.id,
        details: channel + ' consent set to ' + consentStatus,
      });
      res.status(200).json(data);
    } catch (err) { next(err); }
  });

  app.post('/api/marketing/campaigns', requireAuth, async (req: AuthedRequest, res, next) => {
    try {
      const db = req.dbClient;
      if (!db) return res.status(503).json({ error: 'Supabase not configured.' });

      const orgId = String(req.headers['x-organization-id'] || req.body?.organizationId || '');
      if (!orgId || orgId === 'all' || !isUuid(orgId)) return res.status(400).json({ error: 'Select a specific workspace.' });
      if (!(await assertOrgAccess(req, res, orgId, 'marketing.write'))) return;

      const gate = await checkMutationAllowedAndQuotaLive(db, orgId, 'campaigns', 1);
      if (!gate.allowed) {
        return res.status(gate.statusCode).json({ error: gate.reason, upgradeRequired: true, upgradePrompt: gate.upgradePrompt });
      }

      const { name, channel, audienceSegment, subjectOrTemplate, bodyContent, contactIds } = req.body || {};
      if (!name || !['email','whatsapp'].includes(channel)) return res.status(400).json({ error: 'Campaign name and a supported channel (email or WhatsApp) are required.' });

      const { data: campaign, error } = await db
        .from('marketing_campaigns')
        .insert({
          organization_id: orgId,
          name: String(name).trim(),
          channel,
          status: 'pending_approval',
          audience_segment: String(audienceSegment || 'Opted-in Contacts'),
          subject_or_template: String(subjectOrTemplate || ''),
          body_content: String(bodyContent || ''),
          created_by: req.user!.id,
        })
        .select('*')
        .single();
      if (error || !campaign) return res.status(400).json({ error: error?.message || 'Failed to save campaign.' });
      let recipientSnapshotSummary = { total: 0, eligible: 0, excluded: 0 };
      const requestedIds = Array.isArray(contactIds) ? Array.from(new Set(contactIds.filter((id: unknown) => typeof id === 'string' && isUuid(id)))) : [];
      if (requestedIds.length) {
        const { data: contacts, error: contactsError } = await db.from('contacts')
          .select('id,email,phone,whatsapp,whatsapp_phone_e164')
          .eq('organization_id', orgId).in('id', requestedIds);
        if (contactsError) {
          await db.from('marketing_campaigns').delete().eq('id', campaign.id).eq('organization_id', orgId);
          return res.status(400).json({ error: contactsError.message });
        }
        const { data: consents, error: consentError } = await db.from('contact_channel_consents')
          .select('id,contact_id,consent_status')
          .eq('organization_id', orgId).eq('channel', channel).eq('consent_status', 'opted_in')
          .in('contact_id', requestedIds);
        if (consentError) {
          await db.from('marketing_campaigns').delete().eq('id', campaign.id).eq('organization_id', orgId);
          return res.status(400).json({ error: consentError.message });
        }
        const consentByContact = new Map((consents || []).map((row: any) => [row.contact_id, row]));
        const emails = channel === 'email' ? (contacts || []).map((row: any) => String(row.email || '').trim().toLowerCase()).filter(Boolean) : [];
        let suppressed = new Set<string>();
        if (emails.length) {
          const { data: suppressionRows, error: suppressionError } = await db.from('email_suppressions')
            .select('email').eq('organization_id', orgId).in('email', emails);
          if (suppressionError) {
            await db.from('marketing_campaigns').delete().eq('id', campaign.id).eq('organization_id', orgId);
            return res.status(400).json({ error: suppressionError.message });
          }
          suppressed = new Set((suppressionRows || []).map((row: any) => String(row.email).toLowerCase()));
        }
        const snapshots = (contacts || []).map((contact: any) => {
          const consent: any = consentByContact.get(contact.id);
          const value = channel === 'email' ? String(contact.email || '').trim().toLowerCase() :
            String(contact.whatsapp_phone_e164 || contact.whatsapp || contact.phone || '').replace(/[\\s()-]/g, '');
          const valid = channel === 'email' ? /^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(value) : /^\\+?[1-9]\\d{7,14}$/.test(value);
          let eligibility = 'eligible', reason = null;
          if (!consent) { eligibility = 'no_channel_consent'; reason = 'No explicit channel-specific opt-in recorded.'; }
          else if (!value) { eligibility = 'missing_detail'; reason = 'No recipient address or phone number.'; }
          else if (!valid) { eligibility = 'invalid_detail'; reason = 'Recipient detail is not in a valid format.'; }
          else if (channel === 'email' && suppressed.has(value)) { eligibility = 'suppressed'; reason = 'Recipient is on the email suppression list.'; }
          return {
            organization_id: orgId, campaign_id: campaign.id, contact_id: contact.id, channel,
            recipient_value: value || null, eligibility_status: eligibility, exclusion_reason: reason,
            consent_record_id: consent?.id || null,
          };
        });
        if (snapshots.length) {
          const { error: snapshotError } = await db.from('marketing_campaign_recipient_snapshots').insert(snapshots);
          if (snapshotError) {
            await db.from('marketing_campaigns').delete().eq('id', campaign.id).eq('organization_id', orgId);
            return res.status(400).json({ error: snapshotError.message });
          }
          recipientSnapshotSummary = {
            total: snapshots.length,
            eligible: snapshots.filter((row: any) => row.eligibility_status === 'eligible').length,
            excluded: snapshots.filter((row: any) => row.eligibility_status !== 'eligible').length,
          };
        }
      }


      const { error: approvalTaskError } = await db.from('tasks_and_approvals').insert({
        organization_id: orgId,
        item_kind: 'approval',
        category: 'Marketing',
        title: `Approve ${String(channel).toUpperCase()} campaign: ${campaign.name}`,
        description: `Consent-checked audience: ${campaign.audience_segment}. Requires approval before provider dispatch.`,
        assigned_to: req.user!.id,
        related_entity_type: 'marketing_campaigns',
        related_entity_id: campaign.id,
        priority: 'high',
        status: 'pending',
      });
      if (approvalTaskError) {
        await db.from('marketing_campaigns').delete().eq('id', campaign.id).eq('organization_id', orgId);
        return res.status(400).json({ error: 'Campaign was not saved because its approval task could not be created: ' + approvalTaskError.message });
      }

      await incrementUsageCounterLive(db, orgId, { campaigns: 1 });
      await recordAuditLogDb(db, {
        organizationId: orgId,
        actorUserId: req.user!.id,
        actorName: req.user!.fullName,
        action: 'CAMPAIGN_DRAFTED',
        entityType: 'marketing_campaigns',
        entityId: campaign.id,
        details: campaign.name,
      });

      res.status(201).json({ ...campaign, recipientSnapshot: recipientSnapshotSummary });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/marketing/campaigns/:id/recipients', requireAuth, async (req: AuthedRequest, res, next) => {
    try {
      const db = req.dbClient;
      if (!db) return res.status(503).json({ error: 'Supabase not configured.' });
      const orgId = String(req.headers['x-organization-id'] || req.query.organizationId || '');
      if (!orgId || orgId === 'all' || !isUuid(orgId) || !isUuid(req.params.id)) return res.status(400).json({ error: 'Select a valid workspace and campaign.' });
      if (!(await assertOrgAccess(req, res, orgId, 'marketing.write'))) return;
      const { data, error } = await db.from('marketing_campaign_recipient_snapshots')
        .select('id,contact_id,channel,recipient_value,eligibility_status,exclusion_reason,created_at')
        .eq('organization_id', orgId).eq('campaign_id', req.params.id)
        .order('created_at', { ascending: true });
      if (error) return res.status(400).json({ error: error.message });
      const rows = data || [];
      res.json({
        total: rows.length,
        eligible: rows.filter((row: any) => row.eligibility_status === 'eligible').length,
        excluded: rows.filter((row: any) => row.eligibility_status !== 'eligible').length,
        reasons: rows.reduce((counts: Record<string, number>, row: any) => {
          const key = row.exclusion_reason || 'eligible';
          counts[key] = (counts[key] || 0) + 1;
          return counts;
        }, {}),
        recipients: rows,
      });
    } catch (err) { next(err); }
  });

  app.post('/api/marketing/campaigns/:id/schedule', requireAuth, async (req: AuthedRequest, res, next) => {
    try {
      const db = req.dbClient;
      if (!db) return res.status(503).json({ error: 'Supabase not configured.' });
      const orgId = String(req.headers['x-organization-id'] || req.body?.organizationId || '');
      if (!orgId || orgId === 'all' || !isUuid(orgId) || !isUuid(req.params.id)) return res.status(400).json({ error: 'Select a valid workspace and campaign.' });
      if (!(await assertOrgAccess(req, res, orgId, 'marketing.write'))) return;
      const scheduledAt = new Date(String(req.body?.scheduledAt || ''));
      if (!Number.isFinite(scheduledAt.getTime()) || scheduledAt.getTime() < Date.now() + 5 * 60 * 1000) {
        return res.status(400).json({ error: 'Choose a schedule at least five minutes in the future.' });
      }
      const { data: campaign, error: loadError } = await db.from('marketing_campaigns')
        .select('id,status,channel').eq('id', req.params.id).eq('organization_id', orgId).maybeSingle();
      if (loadError || !campaign) return res.status(404).json({ error: 'Campaign not found in this workspace.' });
      if (campaign.status !== 'approved') return res.status(409).json({ error: 'Only human-approved campaigns can be scheduled.' });
      const { data: snapshots, error: snapshotError } = await db.from('marketing_campaign_recipient_snapshots')
        .select('id,contact_id,recipient_value,eligibility_status').eq('campaign_id', campaign.id).eq('organization_id', orgId);
      if (snapshotError) return res.status(400).json({ error: snapshotError.message });
      const previouslyEligible = (snapshots || []).filter((row: any) => row.eligibility_status === 'eligible');
      const contactIds = previouslyEligible.map((row: any) => row.contact_id).filter(Boolean);
      const { data: activeConsents, error: activeConsentError } = contactIds.length
        ? await db.from('contact_channel_consents').select('contact_id').eq('organization_id', orgId)
            .eq('channel', campaign.channel).eq('consent_status', 'opted_in').in('contact_id', contactIds)
        : { data: [], error: null };
      if (activeConsentError) return res.status(400).json({ error: activeConsentError.message });
      const activeConsentIds = new Set((activeConsents || []).map((row: any) => row.contact_id));
      const contactLookup = contactIds.length
        ? await db.from('contacts').select('id,email,phone,whatsapp,whatsapp_phone_e164')
            .eq('organization_id', orgId).in('id', contactIds)
        : { data: [], error: null };
      if (contactLookup.error) return res.status(400).json({ error: contactLookup.error.message });
      const currentContactById = new Map((contactLookup.data || []).map((contact: any) => [contact.id, contact]));
      const emailValues = campaign.channel === 'email' ? previouslyEligible.map((row: any) => row.recipient_value).filter(Boolean) : [];
      const { data: currentSuppressions, error: currentSuppressionError } = emailValues.length
        ? await db.from('email_suppressions').select('email').eq('organization_id', orgId).in('email', emailValues)
        : { data: [], error: null };
      if (currentSuppressionError) return res.status(400).json({ error: currentSuppressionError.message });
      const suppressedValues = new Set((currentSuppressions || []).map((row: any) => String(row.email).toLowerCase()));
      const invalidated = previouslyEligible.filter((row: any) => {
        const contact: any = currentContactById.get(row.contact_id);
        const currentValue = !contact ? '' : campaign.channel === 'email'
          ? String(contact.email || '').trim().toLowerCase()
          : String(contact.whatsapp_phone_e164 || contact.whatsapp || contact.phone || '').replace(/[\s()-]/g, '');
        const snapshotValue = String(row.recipient_value || '');
        const recipientChanged = !contact || currentValue !== snapshotValue;
        const recipientMissing = !currentValue;
        const recipientInvalid = currentValue && (campaign.channel === 'email'
          ? !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(currentValue)
          : !/^\+?[1-9]\d{7,14}$/.test(currentValue));
        return !activeConsentIds.has(row.contact_id) ||
          (campaign.channel === 'email' && suppressedValues.has(snapshotValue.toLowerCase())) ||
          recipientChanged || Boolean(recipientMissing) || Boolean(recipientInvalid);
      });
      for (const row of invalidated) {
        const contact: any = currentContactById.get(row.contact_id);
        const currentValue = !contact ? '' : campaign.channel === 'email'
          ? String(contact.email || '').trim().toLowerCase()
          : String(contact.whatsapp_phone_e164 || contact.whatsapp || contact.phone || '').replace(/[\s()-]/g, '');
        const snapshotValue = String(row.recipient_value || '');
        const isSuppressed = campaign.channel === 'email' && suppressedValues.has(snapshotValue.toLowerCase());
        const recipientChanged = !contact || currentValue !== snapshotValue;
        const recipientMissing = !currentValue;
        const recipientInvalid = currentValue && (campaign.channel === 'email'
          ? !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(currentValue)
          : !/^\+?[1-9]\d{7,14}$/.test(currentValue));
        const eligibility = isSuppressed ? 'suppressed' :
          !activeConsentIds.has(row.contact_id) ? 'no_channel_consent' :
          recipientMissing ? 'missing_detail' : 'invalid_detail';
        const reason = isSuppressed ? 'Added to suppression list after audience snapshot.' :
          !activeConsentIds.has(row.contact_id) ? 'Channel consent is no longer active.' :
          recipientMissing ? 'Recipient detail is now missing.' :
          recipientInvalid ? 'Current recipient detail is invalid.' :
          recipientChanged ? 'Recipient detail changed after audience snapshot; create a fresh campaign snapshot.' :
          'Recipient detail failed schedule-time validation.';
        const { error: updateSnapshotError } = await db.from('marketing_campaign_recipient_snapshots')
          .update({ eligibility_status: eligibility, exclusion_reason: reason })
          .eq('id', row.id).eq('organization_id', orgId);
        if (updateSnapshotError) return res.status(400).json({ error: updateSnapshotError.message });
      }
      const eligibleCount = previouslyEligible.length - invalidated.length;
      if (!eligibleCount) return res.status(409).json({ error: 'No eligible recipients remain after the latest consent and suppression checks.' });
      const { data, error } = await db.from('marketing_campaigns').update({
        status: 'scheduled', scheduled_at: scheduledAt.toISOString(),
      }).eq('id', campaign.id).eq('organization_id', orgId).select('*').single();
      if (error || !data) return res.status(400).json({ error: error?.message || 'Could not schedule campaign.' });
      await recordAuditLogDb(db, {
        organizationId: orgId, actorUserId: req.user!.id, actorName: req.user!.fullName,
        action: 'CAMPAIGN_SCHEDULED', entityType: 'marketing_campaigns', entityId: campaign.id,
        details: 'Scheduled for ' + scheduledAt.toISOString() + '; ' + eligibleCount + ' eligible recipients.',
      });
      res.json({ campaign: data, eligibleCount, dispatchEnabled: false, message: 'Schedule saved. Provider dispatch is not enabled yet.' });
    } catch (err) { next(err); }
  });

  app.post('/api/inbox/threads/:id/messages', requireAuth, async (req: AuthedRequest, res, next) => {
    try {
      const db = req.dbClient;
      if (!db) return res.status(503).json({ error: 'Supabase not configured.' });

      const { data: thread } = await db
        .from('inbox_threads')
        .select('*')
        .eq('id', req.params.id)
        .maybeSingle();
      if (!thread) return res.status(404).json({ error: 'Conversation thread not found.' });
      if (!(await assertOrgAccess(req, res, thread.organization_id, 'inbox.write'))) return;

      const gate = await checkMutationAllowedAndQuotaLive(db, thread.organization_id);
      if (!gate.allowed) {
        return res.status(gate.statusCode).json({ error: gate.reason, upgradeRequired: true, upgradePrompt: gate.upgradePrompt });
      }

      const { body } = req.body || {};
      if (typeof body !== 'string' || !body.trim()) {
        return res.status(400).json({ error: 'Message body is required.' });
      }
      if (thread.status === 'opted_out') {
        return res.status(422).json({ error: 'Contact has opted out. Outbound messaging is blocked.' });
      }

      const { data: msg, error } = await db
        .from('inbox_messages')
        .insert({
          organization_id: thread.organization_id,
          thread_id: thread.id,
          direction: 'outbound',
          sender_name: req.user!.fullName,
          body: body.trim(),
          delivery_status: 'pending_provider',
        })
        .select('*')
        .single();
      if (error || !msg) return res.status(400).json({ error: error?.message || 'Failed to save message.' });

      await db
        .from('inbox_threads')
        .update({ last_message_at: new Date().toISOString() })
        .eq('id', thread.id);

      await recordAuditLogDb(db, {
        organizationId: thread.organization_id,
        actorUserId: req.user!.id,
        actorName: req.user!.fullName,
        action: 'INBOX_MESSAGE_QUEUED',
        entityType: 'inbox_messages',
        entityId: msg.id,
        details: `Queued ${thread.channel} message (awaiting provider API dispatch)`,
      });

      res.status(201).json({
        message: msg,
        providerNotice: 'Saved to thread as pending_provider. Live external dispatch activates once provider webhook/token credentials are configured in Integrations.',
      });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/ads/campaigns', requireAuth, async (req: AuthedRequest, res, next) => {
    try {
      const db = req.dbClient;
      if (!db) return res.status(503).json({ error: 'Supabase not configured.' });

      const orgId = String(req.headers['x-organization-id'] || req.body?.organizationId || '');
      if (!orgId || orgId === 'all' || !isUuid(orgId)) return res.status(400).json({ error: 'Select a specific workspace.' });
      if (!(await assertOrgAccess(req, res, orgId, 'ads.write'))) return;

      const gate = await checkMutationAllowedAndQuotaLive(db, orgId, 'campaigns', 1);
      if (!gate.allowed) {
        return res.status(gate.statusCode).json({ error: gate.reason, upgradeRequired: true, upgradePrompt: gate.upgradePrompt });
      }

      const { platform, campaignName, objective, dailyBudgetNaira } = req.body || {};
      if (!campaignName || !platform) return res.status(400).json({ error: 'Campaign name and platform are required.' });
      const dailyBudgetMinor = Math.max(0, Math.round(Number(dailyBudgetNaira || 10000) * 100));

      const { data: ad, error } = await db
        .from('ad_campaigns')
        .insert({
          organization_id: orgId,
          platform,
          campaign_name: String(campaignName).trim(),
          objective: String(objective || 'Lead Generation'),
          daily_budget_minor: dailyBudgetMinor,
          reported_spend_minor: 0,
          currency: 'NGN',
          tracked_conversions: 0,
          status: 'pending_approval',
        })
        .select('*')
        .single();
      if (error || !ad) return res.status(400).json({ error: error?.message || 'Failed to save ad campaign proposal.' });

      await db.from('tasks_and_approvals').insert({
        organization_id: orgId,
        item_kind: 'approval',
        category: 'Advertising',
        title: `Approve ad proposal: ${ad.campaign_name}`,
        description: `Platform: ${ad.platform} · Daily budget: ₦${(dailyBudgetMinor / 100).toLocaleString()}`,
        assigned_to: req.user!.id,
        related_entity_type: 'ad_campaigns',
        related_entity_id: ad.id,
        priority: 'high',
        status: 'pending',
      });

      await incrementUsageCounterLive(db, orgId, { campaigns: 1 });
      await recordAuditLogDb(db, {
        organizationId: orgId,
        actorUserId: req.user!.id,
        actorName: req.user!.fullName,
        action: 'AD_PROPOSAL_CREATED',
        entityType: 'ad_campaigns',
        entityId: ad.id,
        details: ad.campaign_name,
      });
      res.status(201).json(ad);
    } catch (err) {
      next(err);
    }
  });

  app.patch('/api/ads/campaigns/:id/approve', requireAuth, async (req: AuthedRequest, res, next) => {
    try {
      const db = req.dbClient;
      if (!db) return res.status(503).json({ error: 'Supabase not configured.' });

      const { data: ad } = await db.from('ad_campaigns').select('*').eq('id', req.params.id).maybeSingle();
      if (!ad) return res.status(404).json({ error: 'Ad campaign not found.' });
      if (!(await assertOrgAccess(req, res, ad.organization_id, 'approvals.review'))) return;

      const { data: updated, error } = await db
        .from('ad_campaigns')
        .update({ status: 'approved', approved_by: req.user!.id })
        .eq('id', ad.id)
        .select('*')
        .single();
      if (error) return res.status(400).json({ error: error.message });

      await recordAuditLogDb(db, {
        organizationId: ad.organization_id,
        actorUserId: req.user!.id,
        actorName: req.user!.fullName,
        action: 'AD_PROPOSAL_APPROVED',
        entityType: 'ad_campaigns',
        entityId: ad.id,
        details: ad.campaign_name,
      });
      res.json(updated);
    } catch (err) {
      next(err);
    }
  });

  // ---------------------------------------------------------------------------
  // CENTRAL OPENAI GPT AI BRAIN (DUAL SCOPE: PLATFORM ADMIN & WORKSPACE)
  // ---------------------------------------------------------------------------
  app.get('/api/ai/conversations', requireAuth, async (req: AuthedRequest, res, next) => {
    try {
      const db = req.dbClient;
      if (!db) return res.json({ conversations: [] });
      const scope = req.query.scope === 'platform' ? 'platform' : 'organization';
      if (scope === 'platform' && !req.isPlatformAdmin) {
        return res.status(403).json({ error: 'Platform AI conversation access requires platform administrator privileges.' });
      }
      const orgId = typeof req.query.orgId === 'string' ? req.query.orgId : null;
      if (scope === 'organization' && orgId && orgId !== 'all') {
        if (!(await assertOrgAccess(req, res, orgId, 'ai.use'))) return;
      }
      const conversations = await fetchAiConversationsDb(db, {
        scope,
        organizationId: scope === 'organization' && orgId && isUuid(orgId) ? orgId : null,
        userId: req.user!.id,
      });
      res.json({ conversations });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/ai/conversations/:id', requireAuth, async (req: AuthedRequest, res, next) => {
    try {
      const db = req.dbClient;
      if (!db || !isUuid(req.params.id)) return res.json({ messages: [] });
      const { data: conv } = await db
        .from('ai_conversations')
        .select('*')
        .eq('id', req.params.id)
        .maybeSingle();
      if (!conv) return res.status(404).json({ error: 'Conversation not found.' });
      if (conv.scope === 'platform' && !req.isPlatformAdmin) {
        return res.status(403).json({ error: 'Platform administrator privilege required.' });
      }
      if (conv.scope === 'organization' && conv.organization_id) {
        if (!(await assertOrgAccess(req, res, conv.organization_id, 'ai.use'))) return;
      }
      const messages = await fetchAiMessagesDb(db, conv.id);
      res.json({ conversation: conv, messages });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/ai/orchestrate', requireAuth, async (req: AuthedRequest, res, next) => {
    try {
      const db = req.dbClient;
      const { agentKey, prompt, scope: requestedScope, conversationId } = req.body || {};
      const scope: 'platform' | 'organization' = requestedScope === 'platform' ? 'platform' : 'organization';

      if (typeof prompt !== 'string' || !prompt.trim()) {
        return res.status(400).json({ error: 'Please provide a prompt for DSP AI Brain.' });
      }

      if (scope === 'platform') {
        if (!req.isPlatformAdmin) {
          return res.status(403).json({ error: 'Platform AI Copilot requires Super Admin / Platform Admin authorization.' });
        }
        const result = await runAiOrchestrator({
          supabase: db || null,
          user: req.user!,
          scope: 'platform',
          organization: null,
          agentKey: String(agentKey || 'orchestrator'),
          prompt: prompt.trim(),
          conversationId: typeof conversationId === 'string' ? conversationId : null,
        });
        return res.json({
          ...result.execution,
          conversationId: result.conversationId,
          toolCalls: result.toolCalls,
          persistenceWarning: result.persistenceWarning,
        });
      }

      const rawOrgId = String(req.headers['x-organization-id'] || req.body?.organizationId || '');
      let targetOrgId = rawOrgId;
      if ((!targetOrgId || targetOrgId === 'all') && db) {
        const orgs = await getAccessibleOrganizationsDb(db, req.user!, Boolean(req.isPlatformAdmin));
        targetOrgId = orgs[0]?.id || '';
      }
      if (!targetOrgId || !isUuid(targetOrgId)) {
        return res.status(400).json({ error: 'Select or create a valid organization workspace before running Workspace AI.' });
      }
      // Content Studio surfaces the Content & Creative Agent to users who can
      // create/edit content. Do not require a separate AI workspace permission
      // for this one content-scoped agent; all other AI agents remain ai.use-only.
      const requiredAiPermission = String(agentKey || '') === 'content_creator'
        ? ['ai.use', 'content.write']
        : 'ai.use';
      if (!(await assertOrgAccess(req, res, targetOrgId, requiredAiPermission))) return;

      const gate = await checkMutationAllowedAndQuotaLive(db || null, targetOrgId, 'ai_requests', 1);
      if (!gate.allowed) {
        return res.status(gate.statusCode).json({ error: gate.reason, upgradeRequired: true, upgradePrompt: gate.upgradePrompt });
      }

      const accessibleOrgs = db
        ? await getAccessibleOrganizationsDb(db, req.user!, Boolean(req.isPlatformAdmin))
        : [];
      const org = accessibleOrgs.find((o) => o.id === targetOrgId);
      if (!org) return res.status(404).json({ error: 'Workspace not found.' });

      const result = await runAiOrchestrator({
        supabase: db || null,
        user: req.user!,
        scope: 'organization',
        organization: org,
        agentKey: String(agentKey || 'orchestrator'),
        prompt: prompt.trim(),
        conversationId: typeof conversationId === 'string' ? conversationId : null,
      });

      await incrementUsageCounterLive(db || null, targetOrgId, {
        aiRequests: 1,
        aiTokens: result.execution.totalTokens || 0,
      });

      res.json({
        ...result.execution,
        conversationId: result.conversationId,
        toolCalls: result.toolCalls,
        persistenceWarning: result.persistenceWarning,
      });
    } catch (err: any) {
      const status = err?.status || 503;
      res.status(status).json({ error: err?.message || 'AI execution failed.' });
    }
  });

  // Automation engine routes are registered via registerAutomationRoutes() below.

  // ---------------------------------------------------------------------------
  // PROGRAMMATIC DSP, PUBLISHERS, INVENTORY & SUPPLY PARTNERS
  // ---------------------------------------------------------------------------
  app.post('/api/programmatic/campaigns', requireAuth, async (req: AuthedRequest, res, next) => {
    try {
      const db = req.dbClient;
      if (!db) return res.status(503).json({ error: 'Supabase not configured.' });

      const orgId = String(req.headers['x-organization-id'] || req.body?.organizationId || '');
      if (!orgId || orgId === 'all' || !isUuid(orgId)) return res.status(400).json({ error: 'Select a specific advertiser workspace.' });
      if (!(await assertOrgAccess(req, res, orgId, 'ads.write'))) return;

      const gate = await checkMutationAllowedAndQuotaLive(db, orgId, 'campaigns', 1);
      if (!gate.allowed) {
        return res.status(gate.statusCode).json({ error: gate.reason, upgradeRequired: true, upgradePrompt: gate.upgradePrompt });
      }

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
      const validCurrency: CurrencyCode = ['NGN', 'GHS', 'KES', 'ZAR', 'USD'].includes(currency) ? currency : 'NGN';
      const budgetCeilingMinor = Math.max(10000, Math.round(Number(budgetCeilingMajor) * 100));
      const dailyCapMinor = Math.min(
        budgetCeilingMinor,
        Math.max(10000, Math.round(Number(dailyCapMajor || budgetCeilingMajor / 10) * 100))
      );
      const bidCpmMinor = Math.max(1000, Math.round(Number(bidCpmMajor) * 100));

      const validRoute: SupplyRoute = ['direct', 'exchange', 'direct_and_exchange'].includes(supplyRoute)
        ? supplyRoute
        : 'direct_and_exchange';
      const validBidding: BiddingStrategy = ['fixed_cpm', 'max_cpm', 'manual', 'rule_based'].includes(biddingStrategy)
        ? biddingStrategy
        : 'fixed_cpm';

      const { data: camp, error } = await db
        .from('programmatic_campaigns')
        .insert({
          organization_id: orgId,
          name: String(name).trim(),
          objective: String(objective || 'Qualified enquiries & conversions'),
          supply_route: validRoute,
          bidding_strategy: validBidding,
          bid_cpm_minor: bidCpmMinor,
          budget_ceiling_minor: budgetCeilingMinor,
          daily_cap_minor: dailyCapMinor,
          spent_minor: 0,
          currency: validCurrency,
          target_countries: Array.isArray(targetCountries) && targetCountries.length > 0 ? targetCountries : ['NG'],
          allowed_formats: (Array.isArray(allowedFormats) && allowedFormats.length > 0
            ? allowedFormats
            : ['display', 'native']) as AdFormatKey[],
          frequency_cap_per_day: Math.max(1, Number(frequencyCapPerDay || 3)),
          brand_safety_tier: 'strict',
          status: 'pending_approval',
          created_by: req.user!.id,
        })
        .select('*')
        .single();
      if (error || !camp) return res.status(400).json({ error: error?.message || 'Failed to save programmatic campaign.' });

      await db.from('tasks_and_approvals').insert({
        organization_id: orgId,
        item_kind: 'approval',
        category: 'Programmatic DSP',
        title: `Approve programmatic campaign: ${camp.name}`,
        description: `Ceiling: ${validCurrency} ${(budgetCeilingMinor / 100).toLocaleString()} · Max CPM: ${(bidCpmMinor / 100).toLocaleString()} · Route: ${validRoute}`,
        assigned_to: req.user!.id,
        related_entity_type: 'programmatic_campaigns',
        related_entity_id: camp.id,
        priority: 'high',
        status: 'pending',
      });

      await incrementUsageCounterLive(db, orgId, { campaigns: 1 });
      await recordAuditLogDb(db, {
        organizationId: orgId,
        actorUserId: req.user!.id,
        actorName: req.user!.fullName,
        action: 'PROGRAMMATIC_CAMPAIGN_PROPOSED',
        entityType: 'programmatic_campaigns',
        entityId: camp.id,
        details: camp.name,
      });
      res.status(201).json(camp);
    } catch (err) {
      next(err);
    }
  });

  app.patch('/api/programmatic/campaigns/:id/approve', requireAuth, async (req: AuthedRequest, res, next) => {
    try {
      const db = req.dbClient;
      if (!db) return res.status(503).json({ error: 'Supabase not configured.' });

      const { data: camp } = await db.from('programmatic_campaigns').select('*').eq('id', req.params.id).maybeSingle();
      if (!camp) return res.status(404).json({ error: 'Programmatic campaign not found.' });
      if (!(await assertOrgAccess(req, res, camp.organization_id, 'approvals.review'))) return;

      const { data: updated, error } = await db
        .from('programmatic_campaigns')
        .update({ status: 'delivering' })
        .eq('id', camp.id)
        .select('*')
        .single();
      if (error) return res.status(400).json({ error: error.message });

      await recordAuditLogDb(db, {
        organizationId: camp.organization_id,
        actorUserId: req.user!.id,
        actorName: req.user!.fullName,
        action: 'PROGRAMMATIC_CAMPAIGN_APPROVED',
        entityType: 'programmatic_campaigns',
        entityId: camp.id,
        details: camp.name,
      });
      res.json(updated);
    } catch (err) {
      next(err);
    }
  });

  app.patch('/api/programmatic/campaigns/:id/status', requireAuth, async (req: AuthedRequest, res, next) => {
    try {
      const db = req.dbClient;
      if (!db) return res.status(503).json({ error: 'Supabase not configured.' });

      const { data: camp } = await db.from('programmatic_campaigns').select('*').eq('id', req.params.id).maybeSingle();
      if (!camp) return res.status(404).json({ error: 'Programmatic campaign not found.' });
      if (!(await assertOrgAccess(req, res, camp.organization_id, 'ads.write'))) return;
      if (camp.status === 'pending_approval') {
        return res.status(422).json({ error: 'Campaign requires approval before delivery toggle.' });
      }
      const { status } = req.body || {};
      const nextStatus = status === 'paused' || status === 'delivering' ? status : camp.status;

      const { data: updated, error } = await db
        .from('programmatic_campaigns')
        .update({ status: nextStatus })
        .eq('id', camp.id)
        .select('*')
        .single();
      if (error) return res.status(400).json({ error: error.message });

      await recordAuditLogDb(db, {
        organizationId: camp.organization_id,
        actorUserId: req.user!.id,
        actorName: req.user!.fullName,
        action: 'PROGRAMMATIC_CAMPAIGN_STATUS',
        entityType: 'programmatic_campaigns',
        entityId: camp.id,
        details: `${camp.name} -> ${nextStatus}`,
      });
      res.json(updated);
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/programmatic/openrtb/preflight', requireAuth, async (req: AuthedRequest, res, next) => {
    try {
      const db = req.dbClient;
      if (!db) return res.status(503).json({ error: 'Supabase not configured.' });

      const { campaignId, bidFloorMajor, country, format, placementVerified } = req.body || {};
      const { data: camp } = await db.from('programmatic_campaigns').select('*').eq('id', campaignId).maybeSingle();
      if (!camp) return res.status(404).json({ error: 'Campaign not found.' });
      if (!(await assertOrgAccess(req, res, camp.organization_id))) return;

      const floorMinor = Math.round(Number(bidFloorMajor || 0) * 100);
      const remainingBudgetMinor = Number(camp.budget_ceiling_minor) - Number(camp.spent_minor);
      const countries: string[] = Array.isArray(camp.target_countries) ? camp.target_countries : [];
      const formats: string[] = Array.isArray(camp.allowed_formats) ? camp.allowed_formats : [];

      const checks = [
        { check: 'Campaign approved & active', passed: camp.status === 'delivering' || camp.status === 'approved' },
        { check: 'Remaining budget > 0', passed: remainingBudgetMinor > 0 },
        { check: 'Verified publisher/supply property', passed: Boolean(placementVerified) },
        { check: `Geo eligible (${String(country || 'NG')})`, passed: countries.includes(String(country || 'NG')) },
        { check: `Format allowed (${String(format || 'display')})`, passed: formats.includes(String(format || 'display')) },
        { check: 'Bid CPM >= Floor price', passed: Number(camp.bid_cpm_minor) >= floorMinor },
      ];
      const willBid = checks.every((c) => c.passed);
      res.json({
        decision: willBid ? 'BID' : 'NO_BID',
        bidPriceMinor: willBid ? Math.min(Number(camp.bid_cpm_minor), Math.max(floorMinor + 500, floorMinor)) : 0,
        currency: camp.currency,
        checks,
        note: 'Deterministic bidder policy check evaluated against live campaign rules with zero LLM inference on the auction path.',
      });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/programmatic/publishers', requireAuth, async (req: AuthedRequest, res, next) => {
    try {
      const db = req.dbClient;
      if (!db) return res.status(503).json({ error: 'Supabase not configured.' });

      const { name, marketCountry, currency, contactEmail, domainOrBundle, propertyType } = req.body || {};
      if (!name || !contactEmail || !domainOrBundle) {
        return res.status(400).json({ error: 'Publisher name, email, and domain/app bundle are required.' });
      }
      const validCurrency: CurrencyCode = ['NGN', 'GHS', 'KES', 'ZAR', 'USD'].includes(currency) ? currency : 'NGN';
      const { data: pub, error: pubErr } = await db
        .from('publisher_organizations')
        .insert({
          name: String(name).trim(),
          market_country: String(marketCountry || 'Nigeria'),
          currency: validCurrency,
          contact_email: String(contactEmail).trim().toLowerCase(),
          verification_status: 'pending_verification',
          payout_status: 'on_hold',
          accrued_earnings_minor: 0,
        })
        .select('*')
        .single();
      if (pubErr || !pub) return res.status(400).json({ error: pubErr?.message || 'Failed to register publisher.' });

      const { data: prop, error: propErr } = await db
        .from('publisher_properties')
        .insert({
          publisher_id: pub.id,
          domain_or_bundle: String(domainOrBundle).trim().toLowerCase(),
          property_type: ['website', 'mobile_app', 'video_channel', 'dooh_screen'].includes(propertyType)
            ? propertyType
            : 'website',
          market_country: pub.market_country,
          verification_method: 'dns_txt',
          verification_status: 'pending',
          ads_txt_verified: false,
          supported_formats: ['display', 'native'],
          eligibility: 'review',
        })
        .select('*')
        .single();
      if (propErr) return res.status(400).json({ error: propErr.message });

      await recordAuditLogDb(db, {
        organizationId: null,
        actorUserId: req.user!.id,
        actorName: req.user!.fullName,
        action: 'PUBLISHER_ONBOARDED',
        entityType: 'publisher_organizations',
        entityId: pub.id,
        details: `${pub.name} (${prop?.domain_or_bundle}) queued for ownership verification.`,
      });
      res.status(201).json({ publisher: pub, property: prop });
    } catch (err) {
      next(err);
    }
  });

  app.patch('/api/programmatic/publishers/:id/verify', requireAuth, requirePlatformAdmin, async (req: AuthedRequest, res, next) => {
    try {
      const db = req.dbClient;
      if (!db) return res.status(503).json({ error: 'Supabase not configured.' });

      const { data: pub, error } = await db
        .from('publisher_organizations')
        .update({ verification_status: 'verified', payout_status: 'ready' })
        .eq('id', req.params.id)
        .select('*')
        .maybeSingle();
      if (error || !pub) return res.status(404).json({ error: 'Publisher not found.' });

      await db
        .from('publisher_properties')
        .update({ verification_status: 'verified', ads_txt_verified: true, eligibility: 'eligible' })
        .eq('publisher_id', pub.id);

      await recordAuditLogDb(db, {
        organizationId: null,
        actorUserId: req.user!.id,
        actorName: req.user!.fullName,
        action: 'PUBLISHER_VERIFIED',
        entityType: 'publisher_organizations',
        entityId: pub.id,
        details: `Verified ownership & ads.txt for ${pub.name}`,
      });
      res.json(pub);
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/programmatic/placements', requireAuth, async (req: AuthedRequest, res, next) => {
    try {
      const db = req.dbClient;
      if (!db) return res.status(503).json({ error: 'Supabase not configured.' });

      const { propertyId, placementCode, name, format, dimensions, floorPriceMajor } = req.body || {};
      const { data: prop } = await db
        .from('publisher_properties')
        .select('*')
        .eq('id', propertyId)
        .maybeSingle();
      if (!prop) return res.status(404).json({ error: 'Publisher property not found.' });
      if (!name || !placementCode) return res.status(400).json({ error: 'Placement code and name are required.' });

      const { data: pub } = await db
        .from('publisher_organizations')
        .select('currency')
        .eq('id', prop.publisher_id)
        .maybeSingle();

      const { data: placement, error } = await db
        .from('publisher_placements')
        .insert({
          property_id: prop.id,
          publisher_id: prop.publisher_id,
          placement_code: String(placementCode).trim(),
          name: String(name).trim(),
          format: format || 'display',
          dimensions: String(dimensions || '300x250'),
          floor_price_minor: Math.max(0, Math.round(Number(floorPriceMajor || 1000) * 100)),
          currency: pub?.currency || 'NGN',
          status: prop.verification_status === 'verified' ? 'approved' : 'pending_review',
        })
        .select('*')
        .single();
      if (error || !placement) return res.status(400).json({ error: error?.message || 'Failed to save placement.' });

      await recordAuditLogDb(db, {
        organizationId: null,
        actorUserId: req.user!.id,
        actorName: req.user!.fullName,
        action: 'PLACEMENT_CREATED',
        entityType: 'publisher_placements',
        entityId: placement.id,
        details: `${prop.domain_or_bundle} · ${placement.placement_code}`,
      });
      res.status(201).json(placement);
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/programmatic/supply-partners', requireAuth, requirePlatformAdmin, async (req: AuthedRequest, res, next) => {
    try {
      const db = req.dbClient;
      if (!db) return res.status(503).json({ error: 'Supabase not configured.' });

      const { name, partnerType, integrationType, markets, currency, commercialTerms, timeoutMs, qpsLimit } = req.body || {};
      if (!name) return res.status(400).json({ error: 'Partner name is required.' });

      const { data: partner, error } = await db
        .from('supply_partners')
        .insert({
          name: String(name).trim(),
          partner_type: partnerType || 'ssp',
          integration_type: integrationType || 'openrtb_2_5',
          markets: Array.isArray(markets) && markets.length > 0 ? markets : ['NG'],
          currency: ['NGN', 'GHS', 'KES', 'ZAR', 'USD'].includes(currency) ? currency : 'NGN',
          supported_formats: ['display', 'native'],
          commercial_terms: String(commercialTerms || 'CPM net cost + transparent platform fee'),
          health_status: 'attention',
          timeout_ms: Math.max(30, Number(timeoutMs || 120)),
          qps_limit: Math.max(50, Number(qpsLimit || 500)),
        })
        .select('*')
        .single();
      if (error || !partner) return res.status(400).json({ error: error?.message || 'Failed to register supply partner.' });

      await recordAuditLogDb(db, {
        organizationId: null,
        actorUserId: req.user!.id,
        actorName: req.user!.fullName,
        action: 'SUPPLY_PARTNER_ADDED',
        entityType: 'supply_partners',
        entityId: partner.id,
        details: `${partner.name} (${partner.integration_type})`,
      });
      res.status(201).json(partner);
    } catch (err) {
      next(err);
    }
  });

  // ---------------------------------------------------------------------------
  // FINANCE & PROGRAMMATIC LEDGERS
  // ---------------------------------------------------------------------------
  app.post('/api/finance/transactions', requireAuth, async (req: AuthedRequest, res, next) => {
    try {
      const db = req.dbClient;
      if (!db) return res.status(503).json({ error: 'Supabase not configured.' });

      const orgId = String(req.headers['x-organization-id'] || req.body?.organizationId || '');
      if (!orgId || orgId === 'all' || !isUuid(orgId)) return res.status(400).json({ error: 'Select a specific workspace.' });
      if (!(await assertOrgAccess(req, res, orgId, 'finance.write'))) return;

      const { payerOrSubject, transactionType, ledgerBucket, currency, amountNaira, channel, reference } = req.body || {};
      if (!payerOrSubject || !amountNaira || !reference) {
        return res.status(400).json({ error: 'Payer, amount, and transaction reference are required.' });
      }
      const amountMinor = Math.max(0, Math.round(Number(amountNaira) * 100));
      const validCurrency: CurrencyCode = ['NGN', 'GHS', 'KES', 'ZAR', 'USD'].includes(currency) ? currency : 'NGN';

      if (ledgerBucket && ledgerBucket !== 'saas_agency') {
        const mappedBucket =
          ledgerBucket === 'advertiser_wallet'
            ? transactionType === 'media_spend_cost'
              ? 'media_spend_cost'
              : 'advertiser_wallet'
            : ledgerBucket === 'publisher_payable'
            ? 'publisher_payable'
            : 'platform_fee';
        const { data: entry, error } = await db
          .from('media_ledger_entries')
          .insert({
            organization_id: orgId,
            ledger_bucket: mappedBucket,
            amount_minor: amountMinor,
            currency: validCurrency,
            reference: `${String(payerOrSubject).trim()} (${String(reference).trim()})`,
            status: 'pending',
          })
          .select('*')
          .single();
        if (error) return res.status(400).json({ error: error.message });
        return res.status(201).json(entry);
      }

      const validType = ['payment', 'invoice', 'refund', 'agency_retainer', 'saas_subscription'].includes(transactionType)
        ? transactionType
        : 'payment';
      const insertObj: Record<string, any> = {
        organization_id: orgId,
        transaction_type: validType,
        amount_minor: amountMinor,
        currency: validCurrency,
        channel: String(channel || 'Bank Transfer'),
        reference: String(reference).trim(),
        status: 'pending',
        payer_or_subject: String(payerOrSubject).trim(),
      };

      let { data: tx, error } = await db.from('finance_transactions').insert(insertObj).select('*').single();
      if (error && isMissingTableError(error)) {
        delete insertObj.payer_or_subject;
        const retry = await db.from('finance_transactions').insert(insertObj).select('*').single();
        tx = retry.data;
        error = retry.error;
      }
      if (error || !tx) return res.status(400).json({ error: error?.message || 'Failed to record transaction.' });

      await recordAuditLogDb(db, {
        organizationId: orgId,
        actorUserId: req.user!.id,
        actorName: req.user!.fullName,
        action: 'FINANCE_TX_RECORDED',
        entityType: 'finance_transactions',
        entityId: tx.id,
        details: `${String(payerOrSubject).trim()} (${tx.reference})`,
      });
      res.status(201).json(tx);
    } catch (err) {
      next(err);
    }
  });

  app.patch('/api/finance/transactions/:id/verify', requireAuth, async (req: AuthedRequest, res, next) => {
    try {
      const db = req.dbClient;
      if (!db) return res.status(503).json({ error: 'Supabase not configured.' });

      const { data: tx } = await db.from('finance_transactions').select('*').eq('id', req.params.id).maybeSingle();
      if (tx) {
        if (!(await assertOrgAccess(req, res, tx.organization_id, 'finance.write'))) return;
        const { data: updated, error } = await db
          .from('finance_transactions')
          .update({ status: 'verified', verified_by: req.user!.id, verified_at: new Date().toISOString() })
          .eq('id', tx.id)
          .select('*')
          .single();
        if (error) return res.status(400).json({ error: error.message });
        await recordAuditLogDb(db, {
          organizationId: tx.organization_id,
          actorUserId: req.user!.id,
          actorName: req.user!.fullName,
          action: 'FINANCE_TX_VERIFIED',
          entityType: 'finance_transactions',
          entityId: tx.id,
          details: `Verified ${tx.reference}`,
        });
        return res.json(updated);
      }

      const { data: mediaTx } = await db.from('media_ledger_entries').select('*').eq('id', req.params.id).maybeSingle();
      if (!mediaTx) return res.status(404).json({ error: 'Transaction not found.' });
      if (!(await assertOrgAccess(req, res, mediaTx.organization_id, 'finance.write'))) return;
      const { data: updatedMedia, error: mErr } = await db
        .from('media_ledger_entries')
        .update({ status: 'verified' })
        .eq('id', mediaTx.id)
        .select('*')
        .single();
      if (mErr) return res.status(400).json({ error: mErr.message });
      return res.json(updatedMedia);
    } catch (err) {
      next(err);
    }
  });

  // ---------------------------------------------------------------------------
  // DATA IMPORTS & MIGRATIONS (CSV & READ-ONLY SUPABASE CONNECTOR)
  // ---------------------------------------------------------------------------
  app.post('/api/imports/csv', requireAuth, async (req: AuthedRequest, res, next) => {
    try {
      const db = req.dbClient;
      if (!db) return res.status(503).json({ error: 'Supabase not configured.' });

      const { destinationOrgId, targetTable, behavior, sourceLabel, rows } = req.body || {};
      if (!destinationOrgId || !isUuid(destinationOrgId) || !(await assertOrgAccess(req, res, destinationOrgId, 'crm.write'))) {
        return res.status(400).json({ error: 'Valid destination organization is required.' });
      }
      if (!Array.isArray(rows) || rows.length === 0) {
        return res.status(400).json({ error: 'No import rows provided.' });
      }
      if (!(await enforceSharedRequestLimit(
        res, `csv-import:${req.user!.id}:${destinationOrgId}`, 300, 5,
        'Too many bulk imports for this workspace. Please wait before starting another import.'
      ))) return;

      const gate = await checkMutationAllowedAndQuotaLive(db, destinationOrgId, 'crm_contacts', rows.length);
      if (!gate.allowed) {
        return res.status(gate.statusCode).json({ error: gate.reason, upgradeRequired: true, upgradePrompt: gate.upgradePrompt });
      }

      const { data: existingContacts } = await db
        .from('contacts')
        .select('id, email, phone, source_system, source_record_id')
        .eq('organization_id', destinationOrgId);

      const seenEmails = new Set((existingContacts || []).map((c: any) => String(c.email || '').toLowerCase()).filter(Boolean));
      const seenPhones = new Set((existingContacts || []).map((c: any) => String(c.phone || '').replace(/\s+/g, '')).filter(Boolean));

      let inserted = 0;
      let skippedDuplicates = 0;
      let failed = 0;
      const toInsert: any[] = [];

      for (let i = 0; i < rows.length; i++) {
        const r = rows[i] || {};
        const firstName = String(r.firstName || r.first_name || r.name || '').trim();
        const email = String(r.email || '').trim().toLowerCase();
        const phone = String(r.phone || '').trim();
        if (!firstName || (!email && !phone)) {
          failed++;
          continue;
        }
        if ((email && seenEmails.has(email)) || (phone && seenPhones.has(phone.replace(/\s+/g, '')))) {
          skippedDuplicates++;
          continue;
        }
        if (email) seenEmails.add(email);
        if (phone) seenPhones.add(phone.replace(/\s+/g, ''));

        const lastName = String(r.lastName || r.last_name || '').trim();
        const fullName = [firstName, lastName].filter(Boolean).join(' ').trim();
        if (!fullName) {
          failed++;
          continue;
        }

        toInsert.push({
          organization_id: destinationOrgId,
          full_name: fullName,
          first_name: firstName,
          last_name: lastName,
          email: email || null,
          phone: phone || null,
          company: String(r.company || '').trim() || null,
          position: String(r.position || 'Imported Contact'),
          country: String(r.country || 'Nigeria'),
          city: String(r.city || ''),
          lead_source: String(r.leadSource || r.source || 'CSV Import'),
          tags: Array.isArray(r.tags) ? r.tags.map((tag: any) => String(tag).trim()).filter(Boolean) : String(r.tags || r.segment || r.audience || '').split(/[;|]/).map((tag: string) => tag.trim()).filter(Boolean),
          assigned_owner_id: req.user!.id,
          consent_status: 'opted_in',
          source_system: 'csv',
          source_table: String(targetTable || 'contacts'),
          source_record_id: String(r.id || r.source_record_id || `${sourceLabel || 'csv'}-${Date.now()}-${i}`),
          imported_at: new Date().toISOString(),
        });
      }

      if (toInsert.length > 0) {
        const quotaGate = await checkMutationAllowedAndQuotaLive(db, destinationOrgId, 'crm_contacts', toInsert.length);
        if (!quotaGate.allowed) {
          return res.status(quotaGate.statusCode).json({
            error: quotaGate.reason,
            upgradeRequired: true,
            upgradePrompt: quotaGate.upgradePrompt,
          });
        }
        const { error: insErr } = await db.from('contacts').insert(toInsert);
        if (insErr) return res.status(400).json({ error: insErr.message });
        inserted = toInsert.length;
        await incrementUsageCounterLive(db, destinationOrgId, { crmContacts: inserted });
      }

      const { data: job } = await db
        .from('data_import_jobs')
        .insert({
          destination_organization_id: destinationOrgId,
          source_type: 'csv',
          source_label: String(sourceLabel || 'CSV Upload'),
          target_table: String(targetTable || 'contacts'),
          import_behavior: behavior || 'skip_duplicates',
          status: 'completed',
          total_rows: rows.length,
          inserted_rows: inserted,
          skipped_duplicates: skippedDuplicates,
          failed_rows: failed,
          created_by: req.user!.id,
          completed_at: new Date().toISOString(),
        })
        .select('*')
        .single();

      await recordAuditLogDb(db, {
        organizationId: destinationOrgId,
        actorUserId: req.user!.id,
        actorName: req.user!.fullName,
        action: 'DATA_IMPORT_COMPLETED',
        entityType: 'data_import_jobs',
        entityId: job?.id,
        details: `Imported ${inserted}/${rows.length} rows (${skippedDuplicates} duplicates skipped).`,
      });
      res.status(201).json({
        id: job?.id,
        destinationOrgId: job?.destination_organization_id || destinationOrgId,
        sourceType: job?.source_type || 'csv',
        sourceLabel: job?.source_label || String(sourceLabel || 'CSV Upload'),
        targetTable: job?.target_table || String(targetTable || 'contacts'),
        behavior: job?.import_behavior || behavior || 'skip_duplicates',
        status: job?.status || 'completed',
        totalRows: job?.total_rows ?? rows.length,
        insertedRows: job?.inserted_rows ?? inserted,
        skippedDuplicates: job?.skipped_duplicates ?? skippedDuplicates,
        failedRows: job?.failed_rows ?? failed,
        createdAt: job?.created_at,
      });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/imports/supabase/inspect', requireAuth, requirePlatformAdmin, async (req: AuthedRequest, res) => {
    if (!(await enforceSharedRequestLimit(
      res, `supabase-source-inspect:${req.user!.id}`, 60, 10,
      'Too many source-inspection requests. Please wait before trying again.'
    ))) return;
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
      if (error) return res.status(400).json({ error: `Source query failed: ${error.message}` });
      const columns = data && data.length > 0 ? Object.keys(data[0]) : [];
      return res.json({ connected: true, host: safeUrl.hostname, table: tableToPreview, columns, previewRows: data || [] });
    } catch (err: any) {
      return res.status(400).json({ error: err?.message || 'Unable to inspect source project.' });
    }
  });

  app.post('/api/imports/supabase/execute', requireAuth, requirePlatformAdmin, async (req: AuthedRequest, res) => {
    if (!(await enforceSharedRequestLimit(
      res, `supabase-source-execute:${req.user!.id}`, 600, 3,
      'Too many source-import executions. Please wait before running another import.'
    ))) return;
    const db = req.dbClient;
    if (!db) return res.status(503).json({ error: 'Supabase not configured.' });

    const { sourceUrl, readOnlyKey, sourceTable, destinationOrgId, behavior } = req.body || {};
    if (!destinationOrgId || !isUuid(destinationOrgId) || !(await assertOrgAccess(req, res, destinationOrgId))) return;

    try {
      const safeUrl = validateSafeSupabaseSourceUrl(String(sourceUrl || ''));
      const sourceClient = createClient(safeUrl.toString(), String(readOnlyKey || '').trim(), {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      const tableToRead = String(sourceTable || 'contacts').replace(/[^a-zA-Z0-9_]/g, '');
      const { data, error } = await sourceClient.from(tableToRead).select('*').limit(250);
      if (error) return res.status(400).json({ error: `Source read error: ${error.message}` });

      const rows = data || [];
      const { data: existingContacts } = await db
        .from('contacts')
        .select('email, source_system, source_record_id')
        .eq('organization_id', destinationOrgId);
      const seenEmails = new Set((existingContacts || []).map((c: any) => String(c.email || '').toLowerCase()).filter(Boolean));
      const seenSourceIds = new Set(
        (existingContacts || [])
          .filter((c: any) => c.source_system === safeUrl.hostname && c.source_record_id)
          .map((c: any) => String(c.source_record_id))
      );

      let skippedDuplicates = 0;
      let failed = 0;
      const toInsert: any[] = [];

      for (const row of rows as any[]) {
        const sourceId = String(row.id || '');
        const fullName = String(row.full_name || row.first_name || row.name || '').trim();
        const email = String(row.email || '').trim().toLowerCase();
        const phone = String(row.phone || '').trim();
        if (!fullName && !email) {
          failed++;
          continue;
        }
        if ((sourceId && seenSourceIds.has(sourceId)) || (email && seenEmails.has(email))) {
          skippedDuplicates++;
          continue;
        }
        if (email) seenEmails.add(email);
        if (sourceId) seenSourceIds.add(sourceId);
        const [firstName, ...rest] = (fullName || email.split('@')[0]).split(/\s+/);
        const lastName = rest.join(' ');
        const contactFullName = [firstName, lastName].filter(Boolean).join(' ').trim();
        toInsert.push({
          organization_id: destinationOrgId,
          full_name: contactFullName,
          first_name: firstName,
          last_name: lastName,
          email: email || null,
          phone: phone || null,
          company: String(row.company || row.occupation || '') || null,
          position: 'Migrated Contact',
          country: 'Nigeria',
          city: String(row.location || ''),
          lead_source: String(row.source || 'Supabase Migration'),
          assigned_owner_id: req.user!.id,
          consent_status: 'opted_in',
          notes: `Read-only copy from ${safeUrl.hostname}.${tableToRead}`,
          source_system: safeUrl.hostname,
          source_table: tableToRead,
          source_record_id: sourceId || null,
          imported_at: new Date().toISOString(),
        });
      }

      let inserted = 0;
      if (toInsert.length > 0) {
        const quotaGate = await checkMutationAllowedAndQuotaLive(db, destinationOrgId, 'crm_contacts', toInsert.length);
        if (!quotaGate.allowed) {
          return res.status(quotaGate.statusCode).json({
            error: quotaGate.reason,
            upgradeRequired: true,
            upgradePrompt: quotaGate.upgradePrompt,
          });
        }
        const { error: insErr } = await db.from('contacts').insert(toInsert);
        if (insErr) return res.status(400).json({ error: insErr.message });
        inserted = toInsert.length;
        await incrementUsageCounterLive(db, destinationOrgId, { crmContacts: inserted });
      }

      const { data: job } = await db
        .from('data_import_jobs')
        .insert({
          destination_organization_id: destinationOrgId,
          source_type: 'supabase_connector',
          source_label: `${safeUrl.hostname} (${tableToRead})`,
          target_table: 'contacts',
          import_behavior: behavior || 'skip_duplicates',
          status: 'completed',
          total_rows: rows.length,
          inserted_rows: inserted,
          skipped_duplicates: skippedDuplicates,
          failed_rows: failed,
          created_by: req.user!.id,
          completed_at: new Date().toISOString(),
        })
        .select('*')
        .single();

      await recordAuditLogDb(db, {
        organizationId: destinationOrgId,
        actorUserId: req.user!.id,
        actorName: req.user!.fullName,
        action: 'SUPABASE_IMPORT_COMPLETED',
        entityType: 'data_import_jobs',
        entityId: job?.id,
        details: `Copied ${inserted} rows from ${safeUrl.hostname}.${tableToRead}`,
      });
      return res.status(201).json(job);
    } catch (err: any) {
      return res.status(400).json({ error: err?.message || 'Supabase import failed.' });
    }
  });

  // ---------------------------------------------------------------------------
  // SCHEDULED EXECUTIVE REPORTS
  // ---------------------------------------------------------------------------
  app.get('/api/reports/scheduled', requireAuth, async (req: AuthedRequest, res, next) => {
    try {
      const db = req.dbClient;
      if (!db) return res.json({ reports: [] });
      const orgId = String(req.headers['x-organization-id'] || req.query.orgId || '');
      if (!orgId) return res.json({ reports: [] });
      if (!(await assertOrgAccess(req, res, orgId))) return;
      const result = await fetchScheduledReportsDb(db, orgId);
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/reports/scheduled', requireAuth, async (req: AuthedRequest, res, next) => {
    try {
      const db = req.dbClient;
      if (!db) return res.status(503).json({ error: 'Supabase not configured.' });

      const orgId = String(req.headers['x-organization-id'] || req.body?.organizationId || '');
      if (!orgId || orgId === 'all' || !isUuid(orgId)) {
        return res.status(400).json({ error: 'Select a specific workspace before scheduling a report.' });
      }
      if (!(await assertOrgAccess(req, res, orgId, 'reports.read'))) return;

      const { reportType, cadence, recipientEmail } = req.body || {};
      const email = String(recipientEmail || req.user!.email || '').trim().toLowerCase();
      if (!email) return res.status(400).json({ error: 'Recipient email is required.' });

      const validCadence = cadence === 'daily' || cadence === 'monthly' ? cadence : 'weekly';
      const { data, error } = await db
        .from('scheduled_report_configs')
        .insert({
          organization_id: orgId,
          created_by: req.user!.id,
          report_type: String(reportType || 'executive_summary'),
          cadence: validCadence,
          recipient_email: email,
          is_active: true,
        })
        .select('*')
        .single();

      if (error) {
        if (isMissingTableError(error)) {
          return res.status(422).json({
            error: 'Scheduled report persistence requires running Phase 3 SQL migration 20261212000000_dsp_smart_ai_brain_and_notifications.sql in Supabase SQL Editor.',
            migrationRequired: true,
          });
        }
        return res.status(400).json({ error: error.message });
      }

      await recordAuditLogDb(db, {
        organizationId: orgId,
        actorUserId: req.user!.id,
        actorName: req.user!.fullName,
        action: 'REPORT_SCHEDULE_CREATED',
        entityType: 'scheduled_report_configs',
        entityId: data.id,
        details: `Scheduled ${validCadence} ${data.report_type} report to ${email}`,
      });
      res.status(201).json({
        id: data.id,
        organizationId: data.organization_id,
        reportType: data.report_type,
        cadence: data.cadence,
        recipientEmail: data.recipient_email,
        isActive: data.is_active,
        createdAt: data.created_at,
      });
    } catch (err) {
      next(err);
    }
  });

  // ---------------------------------------------------------------------------
  // WORKSPACE SETTINGS & TEAM SEATS
  // ---------------------------------------------------------------------------
  app.patch('/api/settings/organization', requireAuth, async (req: AuthedRequest, res, next) => {
    try {
      const db = req.dbClient;
      if (!db) return res.status(503).json({ error: 'Supabase not configured.' });

      const orgId = String(req.headers['x-organization-id'] || req.body?.organizationId || '');
      if (!orgId || orgId === 'all' || !isUuid(orgId)) return res.status(400).json({ error: 'Select a specific workspace.' });
      if (!(await assertOrgAccess(req, res, orgId, 'org.manage'))) return;

      const { data: orgRow } = await db.from('organizations').select('*').eq('id', orgId).maybeSingle();
      if (!orgRow) return res.status(404).json({ error: 'Workspace not found.' });

      const { name, industry, timezone, currency, autonomyMode, entitledModules } = req.body || {};
      const prevSettings = (orgRow.settings && typeof orgRow.settings === 'object' ? orgRow.settings : {}) as Record<string, any>;
      const nextSettings = { ...prevSettings };
      if (['suggest_only', 'draft_and_approve', 'execute_approved', 'auto_routine'].includes(autonomyMode)) {
        nextSettings.autonomyMode = autonomyMode;
        await db.from('ai_autonomy_policies').upsert({
          organization_id: orgId,
          autonomy_mode: autonomyMode,
        });
      }
      if (Array.isArray(entitledModules)) {
        nextSettings.entitledModules = entitledModules.map(String);
      }

      const updateRow: Record<string, any> = { settings: nextSettings };
      if (typeof name === 'string' && name.trim()) updateRow.name = name.trim();
      if (typeof industry === 'string') updateRow.industry = industry.trim();
      if (typeof timezone === 'string') updateRow.timezone = timezone;
      if (['NGN', 'GHS', 'KES', 'ZAR', 'USD'].includes(currency)) updateRow.currency = currency;

      const { data: updated, error } = await db
        .from('organizations')
        .update(updateRow)
        .eq('id', orgId)
        .select('*')
        .single();
      if (error) return res.status(400).json({ error: error.message });

      await recordAuditLogDb(db, {
        organizationId: orgId,
        actorUserId: req.user!.id,
        actorName: req.user!.fullName,
        action: 'WORKSPACE_SETTINGS_UPDATED',
        entityType: 'organizations',
        entityId: orgId,
        details: `Updated settings for ${updated.name}`,
      });
      res.json(updated);
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/team/invite', requireAuth, async (req: AuthedRequest, res, next) => {
    try {
      const db = req.dbClient;
      if (!db) return res.status(503).json({ error: 'Supabase not configured.' });

      const orgId = String(req.headers['x-organization-id'] || req.body?.organizationId || '');
      if (!orgId || orgId === 'all' || !isUuid(orgId)) return res.status(400).json({ error: 'Select a specific workspace.' });
      if (!(await assertOrgAccess(req, res, orgId, 'team.manage'))) return;

      const gate = await checkMutationAllowedAndQuotaLive(db, orgId, 'seats', 1);
      if (!gate.allowed) {
        return res.status(gate.statusCode).json({ error: gate.reason, upgradeRequired: true, upgradePrompt: gate.upgradePrompt });
      }

      const { fullName, email, roleKey } = req.body || {};
      if (!fullName || !email) return res.status(400).json({ error: 'Full name and email are required.' });
      const cleanEmail = String(email).trim().toLowerCase();

      const safeRoleKey =
        roleKey && roleKey in ROLE_PERMISSIONS && roleKey !== 'super_admin' && roleKey !== 'platform_admin'
          ? String(roleKey)
          : 'client_viewer';

      const roleId = await resolveOrgRoleId(db, orgId, safeRoleKey);
      if (!roleId) return res.status(400).json({ error: 'Unable to resolve organization role.' });

      // If user profile already exists in Supabase, add direct organization_members row; otherwise create organization_invitations record
      const { data: existingProfile } = await db
        .from('user_profiles')
        .select('id, full_name, email')
        .ilike('email', cleanEmail)
        .maybeSingle();

      if (existingProfile) {
        const { data: existingMem } = await db
          .from('organization_members')
          .select('id')
          .eq('organization_id', orgId)
          .eq('user_id', existingProfile.id)
          .maybeSingle();
        if (existingMem) {
          return res.status(409).json({ error: 'This user is already a member of the workspace.' });
        }

        const { data: mem, error } = await db
          .from('organization_members')
          .insert({
            organization_id: orgId,
            user_id: existingProfile.id,
            role_id: roleId,
            membership_status: 'active',
            invited_by: req.user!.id,
          })
          .select('*')
          .single();
        if (error) return res.status(400).json({ error: error.message });

        await incrementUsageCounterLive(db, orgId, { seats: 1 });

        // Keep Active Staff directory synchronized when an existing Auth/profile user is added directly
        try {
          const { data: orgStaffRows } = await db
            .from('staff_profiles')
            .select('id, auth_user_id, email, username')
            .eq('organization_id', orgId);

          const rows = orgStaffRows || [];
          const hasMatchingStaff = rows.some(
            (s: any) =>
              s.auth_user_id === existingProfile.id ||
              String(s.email || '').trim().toLowerCase() === cleanEmail
          );

          if (!hasMatchingStaff) {
            const displayName = String(existingProfile.full_name || fullName || '').trim();
            const parts = displayName.split(/\s+/).filter(Boolean);
            const firstName = parts[0] || cleanEmail.split('@')[0] || 'Team';
            const lastName = parts.slice(1).join(' ') || 'Member';
            const usedUsernames = new Set(
              rows.map((s: any) => String(s.username || '').trim().toLowerCase()).filter(Boolean)
            );
            const rawBase =
              `${firstName}.${lastName}`.toLowerCase().replace(/[^a-z0-9._-]+/g, '') || 'staff.member';
            const base = rawBase.length >= 2 ? rawBase.slice(0, 56) : `u.${rawBase}`.slice(0, 56);
            let username = base;
            let suffix = 2;
            while (usedUsernames.has(username)) {
              username = `${base.slice(0, 52)}.${suffix}`;
              suffix += 1;
            }

            const staffRoleKey =
              safeRoleKey === 'org_owner' || safeRoleKey === 'client_owner' || safeRoleKey === 'agency_owner'
                ? 'client_owner'
                : safeRoleKey === 'org_admin' || safeRoleKey === 'client_admin' || safeRoleKey === 'agency_admin'
                ? 'client_admin'
                : safeRoleKey === 'org_manager' || safeRoleKey === 'client_manager' || safeRoleKey === 'team_lead'
                ? 'client_manager'
                : 'client_staff';

            await db.from('staff_profiles').insert({
              organization_id: orgId,
              auth_user_id: existingProfile.id,
              first_name: firstName,
              last_name: lastName,
              username,
              email: cleanEmail,
              phone: '',
              department: staffRoleKey === 'client_owner' ? 'Executive' : 'Operations',
              job_title:
                staffRoleKey === 'client_owner'
                  ? 'Workspace Owner'
                  : staffRoleKey === 'client_admin'
                  ? 'Workspace Admin'
                  : staffRoleKey === 'client_manager'
                  ? 'Manager'
                  : 'Team Member',
              employment_status: 'active',
              role_key: staffRoleKey,
              daily_success_threshold: 85,
              invite_status: 'active',
              password_setup_required: false,
              created_by: req.user!.id,
            });
          }
        } catch {
          // Non-blocking staff sync
        }

        await recordAuditLogDb(db, {
          organizationId: orgId,
          actorUserId: req.user!.id,
          actorName: req.user!.fullName,
          action: 'TEAM_MEMBER_ADDED',
          entityType: 'organization_members',
          entityId: mem.id,
          details: `Added ${cleanEmail} as ${safeRoleKey}`,
        });
        return res.status(201).json(mem);
      }

      const token = crypto.randomBytes(24).toString('hex');
      const { data: inv, error: invErr } = await db
        .from('organization_invitations')
        .insert({
          organization_id: orgId,
          email: cleanEmail,
          role_id: roleId,
          invited_by: req.user!.id,
          token,
          status: 'pending',
          expires_at: new Date(Date.now() + 7 * 86400000).toISOString(),
        })
        .select('*')
        .single();
      if (invErr) return res.status(400).json({ error: invErr.message });

      await recordAuditLogDb(db, {
        organizationId: orgId,
        actorUserId: req.user!.id,
        actorName: req.user!.fullName,
        action: 'TEAM_INVITATION_CREATED',
        entityType: 'organization_invitations',
        entityId: inv.id,
        details: `Invited ${cleanEmail} as ${safeRoleKey}`,
      });
      res.status(201).json({ ...inv, pendingInvite: true });
    } catch (err) {
      next(err);
    }
  });

  // ---------------------------------------------------------------------------
  // WORKSPACE BILLING, TRIALS & PRODUCT-LED UPGRADES
  // ---------------------------------------------------------------------------
  // ---------------------------------------------------------------------------
  // CLIENT SERVICE CONTRACTS & PROJECT INVOICING
  // ---------------------------------------------------------------------------
  app.get('/api/client-contracts', requireAuth, async (req: AuthedRequest, res, next) => {
    try {
      const db = req.dbClient;
      if (!db) return res.status(503).json({ error: 'Database connection required.' });
      const orgId = String(req.headers['x-organization-id'] || req.query.organizationId || '');
      if (!isUuid(orgId)) return res.status(400).json({ error: 'Select a valid client workspace.' });
      if (!(await assertOrgAccess(req, res, orgId, ['billing.read', 'finance.read']))) return;
      const { data, error } = await db.from('client_service_contracts').select('*')
        .eq('organization_id', orgId).order('created_at', { ascending: false });
      if (error) return res.status(400).json({ error: error.message });
      return res.json({ contracts: data || [] });
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/client-contracts', requireAuth, async (req: AuthedRequest, res, next) => {
    try {
      const db = req.dbClient;
      if (!db) return res.status(503).json({ error: 'Database connection required.' });
      const orgId = String(req.headers['x-organization-id'] || req.body?.organizationId || '');
      if (!isUuid(orgId)) return res.status(400).json({ error: 'Select a valid client workspace.' });
      if (!(await assertOrgAccess(req, res, orgId, ['billing.write', 'finance.write']))) return;

      const body = req.body || {};
      const title = String(body.title || '').trim();
      const startsOn = String(body.startsOn || '');
      const endsOn = body.endsOn ? String(body.endsOn) : null;
      const dateOnly = isValidDateOnly;
      if (title.length < 2 || title.length > 180) return res.status(400).json({ error: 'Contract title must be between 2 and 180 characters.' });
      if (!dateOnly(startsOn) || (endsOn && !dateOnly(endsOn)) || (endsOn && endsOn < startsOn)) {
        return res.status(400).json({ error: 'Provide valid contract start and end dates.' });
      }
      const currency = String(body.currency || '').toUpperCase();
      const billingInterval = String(body.billingInterval || 'one_time');
      const lineItems = body.lineItems;
      const quote = calculateProjectBillingQuote({
        currency,
        billingInterval: billingInterval as any,
        lineItems,
        bulkDiscountTiers: Array.isArray(body.bulkDiscountTiers) ? body.bulkDiscountTiers : [],
        manualDiscountMinor: Number(body.manualDiscountMinor || 0),
        taxPercent: Number(body.taxPercent || 0),
      });
      const paymentTermsDays = Number(body.paymentTermsDays ?? 7);
      if (!Number.isInteger(paymentTermsDays) || paymentTermsDays < 0 || paymentTermsDays > 365) {
        return res.status(400).json({ error: 'Payment terms must be between 0 and 365 days.' });
      }

      let projectId: string | null = null;
      if (body.projectId) {
        if (!isUuid(String(body.projectId))) return res.status(400).json({ error: 'Invalid project reference.' });
        const { data: project, error: projectError } = await db.from('dsp_projects')
          .select('id, organization_id').eq('id', body.projectId).maybeSingle();
        if (projectError || !project || project.organization_id !== orgId) {
          return res.status(400).json({ error: 'The selected project does not belong to this client workspace.' });
        }
        projectId = project.id;
      }

      const contractNumber = `DSP-CNT-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
      const { data: contract, error } = await db.from('client_service_contracts').insert({
        organization_id: orgId,
        project_id: projectId,
        contract_number: contractNumber,
        title,
        description: String(body.description || '').trim().slice(0, 5000),
        status: 'draft',
        billing_interval: quote.billingInterval,
        currency: quote.currency,
        line_items: lineItems,
        subtotal_minor: quote.subtotalMinor,
        bulk_discount_percent: quote.bulkDiscountPercent,
        bulk_discount_minor: quote.bulkDiscountMinor,
        manual_discount_minor: quote.manualDiscountMinor,
        discount_minor: quote.discountMinor,
        tax_percent: Number(body.taxPercent || 0),
        tax_minor: quote.taxMinor,
        total_minor: quote.totalMinor,
        starts_on: startsOn,
        ends_on: endsOn,
        next_invoice_on: startsOn,
        payment_terms_days: paymentTermsDays,
        auto_renew: body.autoRenew === true,
        renewal_notice_days: Number.isInteger(Number(body.renewalNoticeDays)) ? Math.min(365, Math.max(0, Number(body.renewalNoticeDays))) : 30,
        created_by: req.user!.id,
        updated_by: req.user!.id,
      }).select('*').single();
      if (error || !contract) return res.status(400).json({ error: error?.message || 'Unable to create contract.' });

      await recordAuditLogDb(db, {
        organizationId: orgId, actorUserId: req.user!.id, actorName: req.user!.fullName,
        action: 'CLIENT_SERVICE_CONTRACT_CREATED', entityType: 'client_service_contracts',
        entityId: contract.id, details: `Created draft ${contract.contract_number} for ${contract.title}`,
      });
      return res.status(201).json({ contract, quote });
    } catch (error: any) {
      return res.status(400).json({ error: error?.message || 'Unable to create client contract.' });
    }
  });

  app.patch('/api/client-contracts/:id/status', requireAuth, async (req: AuthedRequest, res, next) => {
    try {
      const db = req.dbClient;
      if (!db) return res.status(503).json({ error: 'Database connection required.' });
      const orgId = String(req.headers['x-organization-id'] || req.body?.organizationId || '');
      if (!isUuid(orgId) || !isUuid(String(req.params.id))) return res.status(400).json({ error: 'Valid workspace and contract are required.' });
      if (!(await assertOrgAccess(req, res, orgId, ['billing.write', 'finance.write']))) return;
      const { data: current, error: findError } = await db.from('client_service_contracts').select('*')
        .eq('id', req.params.id).eq('organization_id', orgId).maybeSingle();
      if (findError || !current) return res.status(404).json({ error: 'Contract not found.' });
      const nextStatus = String(req.body?.status || '');
      const transitions: Record<string, string[]> = {
        draft: ['sent', 'active', 'cancelled'],
        sent: ['active', 'cancelled'],
        active: ['paused', 'completed', 'cancelled'],
        paused: ['active', 'cancelled'],
      };
      if (!transitions[current.status]?.includes(nextStatus)) {
        return res.status(409).json({ error: `Cannot change contract from ${current.status} to ${nextStatus}.` });
      }
      const now = new Date().toISOString();
      const patch: Record<string, any> = {
        status: nextStatus, updated_by: req.user!.id, updated_at: now,
      };
      if (nextStatus === 'active') {
        patch.activated_at = current.activated_at || now;
        patch.accepted_at = current.accepted_at || now;
        patch.next_invoice_on = current.next_invoice_on || current.starts_on;
      }
      if (nextStatus === 'cancelled') patch.cancelled_at = now;
      const { data: updated, error } = await db.from('client_service_contracts').update(patch)
        .eq('id', current.id).eq('organization_id', orgId).select('*').single();
      if (error || !updated) return res.status(400).json({ error: error?.message || 'Unable to update contract status.' });
      await recordAuditLogDb(db, {
        organizationId: orgId, actorUserId: req.user!.id, actorName: req.user!.fullName,
        action: 'CLIENT_SERVICE_CONTRACT_STATUS_CHANGED', entityType: 'client_service_contracts',
        entityId: current.id, details: `Contract ${current.contract_number}: ${current.status} → ${nextStatus}`,
      });
      return res.json({ contract: updated });
    } catch (error) {
      next(error);
    }
  });

  app.get('/api/client-contracts/:id/invoices', requireAuth, async (req: AuthedRequest, res, next) => {
    try {
      const db = req.dbClient;
      if (!db) return res.status(503).json({ error: 'Database connection required.' });
      const orgId = String(req.headers['x-organization-id'] || req.query.organizationId || '');
      if (!isUuid(orgId) || !isUuid(String(req.params.id))) return res.status(400).json({ error: 'Valid workspace and contract are required.' });
      if (!(await assertOrgAccess(req, res, orgId, ['billing.read', 'finance.read']))) return;
      const { data, error } = await db.from('invoices').select('*')
        .eq('organization_id', orgId).eq('contract_id', req.params.id)
        .order('issued_at', { ascending: false });
      if (error) return res.status(400).json({ error: error.message });
      return res.json({ invoices: data || [] });
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/client-contracts/:id/invoices', requireAuth, async (req: AuthedRequest, res, next) => {
    try {
      const db = req.dbClient;
      if (!db) return res.status(503).json({ error: 'Database connection required.' });
      const orgId = String(req.headers['x-organization-id'] || req.body?.organizationId || '');
      if (!isUuid(orgId) || !isUuid(String(req.params.id))) return res.status(400).json({ error: 'Valid workspace and contract are required.' });
      if (!(await assertOrgAccess(req, res, orgId, ['billing.write', 'finance.write']))) return;
      const { data: invoiceId, error: issueError } = await db.rpc('issue_client_contract_invoice', {
        p_contract_id: req.params.id,
        p_organization_id: orgId,
        p_actor_id: req.user!.id,
      });
      if (issueError || !invoiceId) return res.status(409).json({ error: issueError?.message || 'Unable to issue invoice for this contract.' });
      const { data: invoice, error: invoiceError } = await db.from('invoices').select('*').eq('id', invoiceId).eq('organization_id', orgId).single();
      if (invoiceError || !invoice) return res.status(500).json({ error: 'Invoice was issued but could not be loaded. Contact support with the invoice ID.' });
      await recordAuditLogDb(db, {
        organizationId: orgId, actorUserId: req.user!.id, actorName: req.user!.fullName,
        action: 'CLIENT_CONTRACT_INVOICE_ISSUED', entityType: 'invoices',
        entityId: invoice.id, details: `Issued ${invoice.invoice_number} from contract ${req.params.id}`,
      });
      return res.status(201).json({ invoice });
    } catch (error) {
      next(error);
    }
  });

  app.get('/api/billing/summary/:orgId', requireAuth, async (req: AuthedRequest, res, next) => {
    try {
      const orgId = String(req.params.orgId);
      if (!(await assertOrgAccess(req, res, orgId))) return;
      const db = req.dbClient;
      let targetOrgId = orgId;
      if (orgId === 'all' && db) {
        const orgs = await getAccessibleOrganizationsDb(db, req.user!, Boolean(req.isPlatformAdmin));
        targetOrgId = orgs[0]?.id || '';
      }
      const summary = await buildOrgBillingSummaryLive(db || null, targetOrgId);
      res.json(summary);
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/billing/ai-credits/status', requireAuth, async (req: AuthedRequest, res, next) => {
    try {
      const db = req.dbClient;
      if (!db) return res.status(503).json({ error: 'Database connection required.' });
      const orgId = String(req.headers['x-organization-id'] || req.query.organizationId || '');
      if (!isUuid(orgId)) return res.status(400).json({ error: 'Select a specific workspace.' });
      if (!(await assertOrgAccess(req, res, orgId, 'ai.use'))) return;

      const summary = await buildOrgBillingSummaryLive(db, orgId);
      const meter = summary.meters.find((item) => item.metric === 'ai_requests');
      const tokenMeter = summary.meters.find((item) => item.metric === 'ai_tokens');
      const baseLimit = Math.max(0, Number(meter?.baseLimit ?? meter?.limit ?? 0));
      const used = Math.max(0, Number(meter?.used || 0));
      const baseTokenLimit = Math.max(0, Number(tokenMeter?.baseLimit ?? tokenMeter?.limit ?? 0));
      const tokensUsed = Math.max(0, Number(tokenMeter?.used || 0));
      const periodStart = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1))
        .toISOString().slice(0, 10);
      const { data: pack, error: packError } = await db
        .from('organization_ai_credit_packs')
        .select('credits_granted, tokens_granted, created_at')
        .eq('organization_id', orgId)
        .eq('period_start', periodStart)
        .maybeSingle();
      if (packError) return res.status(503).json({ error: 'Emergency AI credit status is not available yet. Apply the latest billing migration.' });

      const creditsGranted = Math.max(0, Number(pack?.credits_granted || 0));
      const tokensGranted = Math.max(0, Number(pack?.tokens_granted || 0));
      const totalLimit = baseLimit + creditsGranted;
      const totalTokenLimit = baseTokenLimit + tokensGranted;
      const threshold = Math.max(1, Math.ceil(baseLimit * 0.8));
      const tokenThreshold = Math.max(1, Math.ceil(baseTokenLimit * 0.8));
      const canClaim = Boolean(
        summary.subscription &&
        !summary.isReadOnly &&
        ((baseLimit > 0 && used >= threshold) || (baseTokenLimit > 0 && tokensUsed >= tokenThreshold)) &&
        !pack
      );

      return res.setHeader('Cache-Control', 'no-store').json({
        used,
        baseLimit,
        creditsGranted,
        totalLimit,
        remaining: Math.max(0, totalLimit - used),
        baseTokenLimit,
        tokensUsed,
        tokensGranted,
        totalTokenLimit,
        tokensRemaining: Math.max(0, totalTokenLimit - tokensUsed),
        threshold,
        tokenThreshold,
        packClaimed: Boolean(pack),
        packClaimedAt: pack?.created_at || null,
        canClaim,
        periodStart,
      });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/billing/ai-credits/emergency', requireAuth, async (req: AuthedRequest, res, next) => {
    try {
      const db = req.dbClient;
      if (!db) return res.status(503).json({ error: 'Database connection required.' });
      const orgId = String(req.headers['x-organization-id'] || req.body?.organizationId || '');
      if (!isUuid(orgId)) return res.status(400).json({ error: 'Select a specific workspace.' });
      if (!(await assertOrgAccess(req, res, orgId, 'ai.use'))) return;

      const summary = await buildOrgBillingSummaryLive(db, orgId);
      if (!summary.subscription || summary.isReadOnly) {
        return res.status(402).json({ error: 'An active subscription or trial is required to claim emergency AI credits.' });
      }

      const meter = summary.meters.find((item) => item.metric === 'ai_requests');
      const tokenMeter = summary.meters.find((item) => item.metric === 'ai_tokens');
      const baseLimit = Math.max(0, Number(meter?.baseLimit ?? meter?.limit ?? 0));
      const used = Math.max(0, Number(meter?.used || 0));
      const baseTokenLimit = Math.max(0, Number(tokenMeter?.baseLimit ?? tokenMeter?.limit ?? 0));
      const tokensUsed = Math.max(0, Number(tokenMeter?.used || 0));
      const requestThreshold = Math.max(1, Math.ceil(baseLimit * 0.8));
      const tokenThreshold = Math.max(1, Math.ceil(baseTokenLimit * 0.8));
      const requestAllowanceLow = baseLimit > 0 && used >= requestThreshold;
      const tokenAllowanceLow = baseTokenLimit > 0 && tokensUsed >= tokenThreshold;
      if (!requestAllowanceLow && !tokenAllowanceLow) {
        return res.status(409).json({ error: 'Emergency AI credits become available when either included monthly AI requests or tokens reach 80% usage.' });
      }

      const adminDb = createVaultServiceRoleClient();
      if (!adminDb) return res.status(503).json({ error: 'Emergency AI credit grants require the server service-role connection.' });

      const periodStart = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1))
        .toISOString().slice(0, 10);
      const { data: settingsRow } = await adminDb
        .from('platform_settings')
        .select('urgent_ai_credit_pack_size, urgent_ai_token_pack_size')
        .limit(1)
        .maybeSingle();
      const packSize = Math.min(50, Math.max(1, Number(settingsRow?.urgent_ai_credit_pack_size || 10)));
      const tokenPackSize = Math.min(1000000, Math.max(1000, Number(settingsRow?.urgent_ai_token_pack_size || 20000)));

      const { data: existingPack, error: existingError } = await adminDb
        .from('organization_ai_credit_packs')
        .select('id')
        .eq('organization_id', orgId)
        .eq('period_start', periodStart)
        .maybeSingle();
      if (existingError) return res.status(503).json({ error: 'Emergency AI credit status is not available. Apply the latest billing migration.' });
      if (existingPack) return res.status(409).json({ error: 'This workspace has already claimed its emergency AI credit pack for the current month.' });

      const reason = String(req.body?.reason || 'Urgent AI work').trim().slice(0, 200) || 'Urgent AI work';
      const { data: createdPack, error: insertError } = await adminDb
        .from('organization_ai_credit_packs')
        .insert({
          organization_id: orgId,
          period_start: periodStart,
          credits_granted: packSize,
          tokens_granted: tokenPackSize,
          requested_by: req.user!.id,
          request_reason: reason,
        })
        .select('id, credits_granted, tokens_granted')
        .single();
      if (insertError || !createdPack) {
        if (insertError?.code === '23505') {
          return res.status(409).json({ error: 'An emergency AI credit pack has already been claimed for this workspace this month.' });
        }
        return res.status(503).json({ error: insertError?.message || 'Unable to grant emergency AI credits.' });
      }

      await recordAuditLogDb(adminDb, {
        organizationId: orgId,
        actorUserId: req.user!.id,
        actorName: req.user!.fullName,
        action: 'EMERGENCY_AI_CREDITS_CLAIMED',
        entityType: 'organization_ai_credit_packs',
        entityId: createdPack.id,
        details: `Claimed ${createdPack.credits_granted} emergency AI requests and ${createdPack.tokens_granted} AI tokens for ${periodStart}.`,
      });

      const updatedSummary = await buildOrgBillingSummaryLive(db, orgId);
      return res.status(201).json({
        success: true,
        creditsGranted: Number(createdPack.credits_granted),
        tokensGranted: Number(createdPack.tokens_granted),
        billingSummary: updatedSummary,
      });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/billing/trial/activate', requireAuth, async (req: AuthedRequest, res, next) => {
    try {
      const db = req.dbClient;
      const orgId = String(req.headers['x-organization-id'] || req.body?.organizationId || '');
      if (!orgId || orgId === 'all' || !isUuid(orgId)) {
        return res.status(400).json({ error: 'Select a specific client organization.' });
      }
      if (!(await assertOrgAccess(req, res, orgId, 'org.manage'))) return;

      const { planKey } = req.body || {};
      const result = await activateTrialLive(db || null, {
        orgId,
        actorUserId: req.user!.id,
        actorName: req.user!.fullName,
        planKey: typeof planKey === 'string' ? planKey : undefined,
        requestorEmail: req.user!.email,
      });
      if (!result.ok) return res.status(422).json({ error: result.error });

      res.status(201).json({
        subscription: result.subscription,
        billingSummary: await buildOrgBillingSummaryLive(db || null, orgId),
      });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/billing/paystack/initialize', requireAuth, async (req: AuthedRequest, res, next) => {
    try {
      const db = req.dbClient;
      if (!db) return res.status(503).json({ error: 'Database connection required.' });
      if (!process.env.PAYSTACK_SECRET_KEY?.trim()) return res.status(503).json({ error: 'Paystack is not configured on the server.' });
      const orgId = String(req.headers['x-organization-id'] || req.body?.organizationId || '');
      if (!isUuid(orgId)) return res.status(400).json({ error: 'Select a valid workspace.' });
      if (!(await assertOrgAccess(req, res, orgId))) return;
      const perms = await getUserPermissionsForOrgDb(db, req.user!, orgId, Boolean(req.isPlatformAdmin));
      if (!perms.includes('*') && !perms.includes('billing.read') && !perms.includes('org.manage')) {
        return res.status(403).json({ error: 'Workspace owner or billing permissions required.' });
      }
      if (!(await enforceSharedRequestLimit(
        res, `paystack-init:${req.user!.id}:${orgId}`, 60, 5,
        'Too many checkout attempts. Please wait a moment before trying again.'
      ))) return;
      const planKey = String(req.body?.planKey || '').trim();
      const billingCycle = req.body?.billingCycle === 'annual' ? 'annual' : 'monthly';
      const { data: plan, error: planError } = await db.from('subscription_plans').select('*')
        .eq('plan_key', planKey).eq('is_active', true).eq('is_public', true).maybeSingle();
      if (planError || !plan) return res.status(404).json({ error: 'Selected subscription plan is unavailable.' });
      const amount = billingCycle === 'annual'
        ? Number(plan.annual_price_minor || Number(plan.monthly_price_minor) * 10)
        : Number(plan.monthly_price_minor);
      if (!Number.isSafeInteger(amount) || amount <= 0) return res.status(400).json({ error: 'This plan has no payable price configured.' });
      const { data: org } = await db.from('organizations').select('id,name').eq('id', orgId).maybeSingle();
      if (!org) return res.status(404).json({ error: 'Workspace not found.' });
      const reference = `DSP-${crypto.randomUUID().replace(/-/g, '')}`;
      const baseUrl = (process.env.APP_URL || process.env.FRONTEND_URL || 'https://dsp-crm-theta.vercel.app').replace(/\/$/, '');
      const callbackUrl = `${baseUrl}/billing?payment=paystack`;
      const { data: pending, error: pendingError } = await db.from('payment_transactions').insert({
        organization_id: orgId, provider: 'paystack', provider_reference: reference,
        payment_method: 'Paystack', currency: plan.currency || 'NGN', amount_minor: amount,
        status: 'pending', raw_metadata: { planKey, billingCycle, initiatedBy: req.user!.id },
      }).select('id').single();
      if (pendingError || !pending) return res.status(500).json({ error: 'Unable to create payment record.' });
      try {
        const checkout = await initializePaystackTransaction({
          secretKey: process.env.PAYSTACK_SECRET_KEY!,
        }, {
          email: req.user!.email, amount, currency: plan.currency || 'NGN', reference,
          callback_url: callbackUrl,
          metadata: { organizationId: orgId, organizationName: org.name, planKey, billingCycle, paymentRecordId: pending.id },
        });
        return res.status(201).json({ authorizationUrl: checkout.authorization_url, reference: checkout.reference });
      } catch (error) {
        await db.from('payment_transactions').update({ status: 'failed', failure_reason: 'Paystack checkout initialization failed.' }).eq('id', pending.id);
        throw error;
      }
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/billing/paystack/verify', requireAuth, async (req: AuthedRequest, res, next) => {
    try {
      const db = req.dbClient;
      if (!db) return res.status(503).json({ error: 'Database connection required.' });
      if (!process.env.PAYSTACK_SECRET_KEY?.trim()) return res.status(503).json({ error: 'Paystack is not configured on the server.' });
      const reference = String(req.body?.reference || '').trim();
      if (!reference) return res.status(400).json({ error: 'Paystack reference is required.' });
      const { data: payment, error } = await db.from('payment_transactions')
        .select('id, organization_id, provider_reference, status')
        .eq('provider', 'paystack').eq('provider_reference', reference).maybeSingle();
      if (error || !payment) return res.status(404).json({ error: 'Payment record not found.' });
      if (!(await assertOrgAccess(req, res, payment.organization_id))) return;
      const perms = await getUserPermissionsForOrgDb(db, req.user!, payment.organization_id, Boolean(req.isPlatformAdmin));
      if (!perms.includes('*') && !perms.includes('billing.read') && !perms.includes('org.manage')) {
        return res.status(403).json({ error: 'Workspace billing permissions required.' });
      }
      if (!(await enforceSharedRequestLimit(
        res, `paystack-verify:${req.user!.id}:${payment.organization_id}`, 60, 12,
        'Too many payment verification attempts. Please wait before trying again.'
      ))) return;
      const verified = await verifyPaystackTransaction({ secretKey: process.env.PAYSTACK_SECRET_KEY }, reference);
      if (verified.status !== 'success') return res.status(409).json({ error: 'Paystack has not confirmed this payment as successful.' });
      const finalized = await finalizeVerifiedPaystackTransaction(verified);
      return res.json({ ok: true, finalized, billingSummary: await buildOrgBillingSummaryLive(db, payment.organization_id) });
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/billing/additional-workspaces/initialize', requireAuth, async (req: AuthedRequest, res, next) => {
    try {
      const userDb = req.dbClient;
      const adminDb = createVaultServiceRoleClient();
      if (!userDb || !adminDb) return res.status(503).json({ error: 'Secure database access is required.' });
      if (!process.env.PAYSTACK_SECRET_KEY?.trim()) return res.status(503).json({ error: 'Paystack is not configured.' });
      if (!/^[a-f0-9]{64}$/i.test(process.env.PAYSTACK_AUTH_ENCRYPTION_KEY?.trim() || '')) {
        return res.status(503).json({ error: 'Secure recurring payment storage is not configured yet.' });
      }
      if (req.body?.autoRenewConsent !== true) return res.status(400).json({ error: 'Explicit monthly renewal consent is required.' });
      const billingOrgId = String(req.headers['x-organization-id'] || req.body?.organizationId || '');
      const workspaceName = String(req.body?.workspaceName || '').trim();
      if (!isUuid(billingOrgId)) return res.status(400).json({ error: 'Select your billing workspace.' });
      if (workspaceName.length < 2 || workspaceName.length > 80) return res.status(400).json({ error: 'Workspace name must be between 2 and 80 characters.' });
      if (!(await assertOrgAccess(req, res, billingOrgId, 'org.manage'))) return;
      const { data: ownerOrg } = await adminDb.from('organizations')
        .select('id,name,owner_user_id,organization_type,billing_email,country,timezone')
        .eq('id', billingOrgId).maybeSingle();
      if (!ownerOrg || ownerOrg.owner_user_id !== req.user!.id) {
        return res.status(403).json({ error: 'Only the primary account owner can purchase additional workspaces.' });
      }
      const adminInternalBilling = Boolean(req.isPlatformAdmin && ownerOrg.organization_type === 'internal');
      if (req.isPlatformAdmin && !adminInternalBilling) {
        return res.status(403).json({ error: 'Platform administrators must purchase additional workspaces from their internal DSP CRM account.' });
      }
      if (!(await enforceSharedRequestLimit(
        res, `additional-workspace-init:${req.user!.id}:${billingOrgId}`, 600, 5,
        'Too many additional-workspace purchase attempts. Please wait before trying again.'
      ))) return;
      if (!adminInternalBilling) {
        const { data: baseSub } = await adminDb.from('organization_subscriptions')
          .select('id,status,current_period_end').eq('organization_id', billingOrgId)
          .eq('status', 'active').order('created_at', { ascending: false }).limit(1).maybeSingle();
        if (!baseSub || (baseSub.current_period_end && new Date(baseSub.current_period_end).getTime() <= Date.now())) {
          return res.status(409).json({ error: 'An active paid main SaaS subscription is required before adding workspaces.' });
        }
      }
      const { data: settings } = await adminDb.from('platform_settings')
        .select('additional_workspace_pricing').limit(1).maybeSingle();
      const pricing = settings?.additional_workspace_pricing as any;
      if (!pricing) return res.status(409).json({ error: 'Additional workspace pricing has not been configured by the platform administrator.' });
      const { count: activeCount, error: countError } = await adminDb.from('additional_workspace_subscriptions')
        .select('id', { count: 'exact', head: true })
        .eq('billing_organization_id', billingOrgId).eq('status', 'active')
        .gt('current_period_end', new Date().toISOString());
      if (countError) throw countError;
      const quote = quoteAdditionalWorkspace(pricing, activeCount || 0);
      const slug = `ws-${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`;
      const { data: workspaceOrg, error: orgError } = await adminDb.from('organizations').insert({
        name: workspaceName, slug, organization_type: 'client', commercial_model: 'self_service',
        status: 'archived', owner_user_id: req.user!.id, billing_email: ownerOrg.billing_email || req.user!.email,
        country: ownerOrg.country, timezone: ownerOrg.timezone, currency: quote.currency,
        settings: { additional_workspace: true, billing_parent_organization_id: billingOrgId, activation_pending_payment: true },
      }).select('id').single();
      if (orgError || !workspaceOrg) throw orgError || new Error('Unable to create pending workspace.');
      const ownerRoleId = await resolveOrgRoleId(adminDb, workspaceOrg.id, 'org_owner');
      if (!ownerRoleId) throw new Error('Unable to assign workspace owner role.');
      const { error: memberError } = await adminDb.from('organization_members').insert({
        organization_id: workspaceOrg.id, user_id: req.user!.id, role_id: ownerRoleId,
        // Invitation state keeps the unpaid, archived workspace out of membership-based access queries.
        // The payment finalizer activates this membership atomically with workspace activation.
        membership_status: 'invited', is_primary_owner: true, invited_at: new Date().toISOString(),
      });
      if (memberError) throw memberError;
      const { data: addon, error: addonError } = await adminDb.from('additional_workspace_subscriptions').insert({
        billing_organization_id: billingOrgId, workspace_organization_id: workspaceOrg.id,
        status: 'pending', currency: quote.currency, unit_price_minor: quote.unitPriceMinor,
        discount_percent: quote.discountPercent, net_unit_price_minor: quote.netUnitPriceMinor,
        price_snapshot: { ...quote, tier: quote.tier, pricingVersion: 1 }, created_by: req.user!.id,
      }).select('id').single();
      if (addonError || !addon) throw addonError || new Error('Unable to create workspace billing record.');
      const reference = `DSP-WORKSPACE-${crypto.randomUUID().replace(/-/g, '')}`;
      const { data: payment, error: paymentError } = await adminDb.from('payment_transactions').insert({
        organization_id: billingOrgId, provider: 'paystack', provider_reference: reference,
        payment_method: 'Paystack', currency: quote.currency, amount_minor: quote.totalMinor,
        status: 'pending', raw_metadata: { purchaseType: 'additional_workspace', additionalWorkspaceSubscriptionId: addon.id,
          workspaceOrganizationId: workspaceOrg.id, workspaceName, initiatedBy: req.user!.id, quote,
          autoRenewConsent: true, autoRenewConsentVersion: '2026-12-15' },
      }).select('id').single();
      if (paymentError || !payment) throw paymentError || new Error('Unable to create payment record.');
      try {
        const baseUrl = (process.env.APP_URL || process.env.FRONTEND_URL || 'https://dsp-crm-theta.vercel.app').replace(/\/$/, '');
        const checkout = await initializePaystackTransaction({ secretKey: process.env.PAYSTACK_SECRET_KEY! }, {
          email: req.user!.email, amount: quote.totalMinor, currency: quote.currency, reference,
          callback_url: `${baseUrl}/billing?workspace_payment=paystack`,
          metadata: { organizationId: billingOrgId, organizationName: ownerOrg.name, purchaseType: 'additional_workspace',
            additionalWorkspaceSubscriptionId: addon.id, workspaceOrganizationId: workspaceOrg.id, paymentRecordId: payment.id,
            autoRenewConsent: true, autoRenewConsentVersion: '2026-12-15' },
        });
        return res.status(201).json({ authorizationUrl: checkout.authorization_url, reference, amountMinor: quote.totalMinor,
          currency: quote.currency, workspaceName, status: 'pending_payment' });
      } catch (checkoutError) {
        await adminDb.from('payment_transactions').update({ status: 'failed', failure_reason: 'Paystack initialization failed.' }).eq('id', payment.id);
        await adminDb.from('additional_workspace_subscriptions').update({ status: 'failed' }).eq('id', addon.id);
        throw checkoutError;
      }
    } catch (error) { next(error); }
  });

  app.post('/api/billing/additional-workspaces/verify', requireAuth, async (req: AuthedRequest, res, next) => {
    try {
      const userDb = req.dbClient;
      const adminDb = createVaultServiceRoleClient();
      if (!userDb || !adminDb) return res.status(503).json({ error: 'Secure database access is required.' });
      if (!process.env.PAYSTACK_SECRET_KEY?.trim()) return res.status(503).json({ error: 'Paystack is not configured.' });
      const reference = String(req.body?.reference || '').trim();
      if (!reference) return res.status(400).json({ error: 'Paystack reference is required.' });
      const { data: payment } = await adminDb.from('payment_transactions')
        .select('id,organization_id,provider_reference,raw_metadata,status')
        .eq('provider','paystack').eq('provider_reference',reference).maybeSingle();
      if (!payment || payment.raw_metadata?.purchaseType !== 'additional_workspace') {
        return res.status(404).json({ error: 'Additional workspace payment not found.' });
      }
      if (!(await assertOrgAccess(req, res, payment.organization_id, 'org.manage'))) return;
      const { data: billingOwner } = await adminDb.from('organizations')
        .select('owner_user_id').eq('id', payment.organization_id).maybeSingle();
      if (!billingOwner || billingOwner.owner_user_id !== req.user!.id) {
        return res.status(403).json({ error: 'Only the primary account owner can verify this workspace purchase.' });
      }
      if (!(await enforceSharedRequestLimit(
        res, `additional-workspace-verify:${req.user!.id}:${payment.organization_id}`, 60, 12,
        'Too many additional-workspace verification attempts. Please wait before trying again.'
      ))) return;
      const verified = await verifyPaystackTransaction({ secretKey: process.env.PAYSTACK_SECRET_KEY }, reference);
      if (verified.status !== 'success') return res.status(409).json({ error: 'Paystack has not confirmed this payment.' });
      const metadata = verified.metadata && typeof verified.metadata === 'object' ? verified.metadata as Record<string, unknown> : {};
      if (String(metadata.paymentRecordId || '') !== payment.id ||
          String(metadata.additionalWorkspaceSubscriptionId || '') !== String(payment.raw_metadata.additionalWorkspaceSubscriptionId || '') ||
          String(metadata.workspaceOrganizationId || '') !== String(payment.raw_metadata.workspaceOrganizationId || '')) {
        return res.status(400).json({ error: 'Paystack metadata does not match this workspace purchase.' });
      }
      const providerTransactionId = String((verified as any).id || '').trim();
      if (!providerTransactionId) return res.status(400).json({ error: 'Paystack verification did not include a provider transaction ID.' });
      const result = await adminDb.rpc('finalize_additional_workspace_payment', {
        p_reference: reference, p_payment_record_id: payment.id, p_verified_amount: Number(verified.amount),
        p_verified_currency: String(verified.currency), p_provider_transaction_id: providerTransactionId,
      });
      if (result.error) throw new Error(result.error.message || 'Unable to finalize workspace payment.');
      const addonId = String(payment.raw_metadata.additionalWorkspaceSubscriptionId || '');
      const authorization = verified.authorization;
      let autoRenewalEnabled = false;
      if (authorization?.reusable === true && authorization.authorization_code && addonId) {
        const customerEmail = String(verified.customer?.email || req.user!.email || '').trim().toLowerCase();
        if (customerEmail && customerEmail === String(req.user!.email || '').trim().toLowerCase()) {
          const encrypted = encryptPaystackAuthorization(authorization.authorization_code);
          const { error: methodError } = await adminDb.from('additional_workspace_payment_methods').upsert({
            additional_workspace_subscription_id: addonId,
            billing_organization_id: payment.organization_id,
            authorization_ciphertext: encrypted.ciphertext,
            authorization_iv: encrypted.iv,
            authorization_tag: encrypted.tag,
            customer_email: customerEmail,
            card_last4: authorization.last4 || null,
            card_brand: authorization.card_type || null,
            reusable: true,
            consented_at: new Date().toISOString(),
            consent_version: '2026-12-15',
            status: 'active',
          }, { onConflict: 'additional_workspace_subscription_id' });
          if (!methodError) {
            const { error: renewalError } = await adminDb.from('additional_workspace_subscriptions')
              .update({ auto_renew: true }).eq('id', addonId).eq('status', 'active');
            autoRenewalEnabled = !renewalError;
          }
        }
      }
      if (!autoRenewalEnabled) {
        await adminDb.from('additional_workspace_subscriptions').update({ auto_renew: false }).eq('id', addonId);
      }
      return res.json({ ok: true, finalized: result.data, autoRenewalEnabled,
        renewalMessage: autoRenewalEnabled ? 'Monthly automatic renewal is enabled.' : 'Payment succeeded, but this card authorization is not reusable. Renewals will require manual payment.',
        workspaceOrganizationId: result.data?.workspaceOrganizationId || payment.raw_metadata.workspaceOrganizationId });
    } catch (error) { next(error); }
  });


  app.get('/api/billing/additional-workspaces', requireAuth, async (req: AuthedRequest, res, next) => {
    try {
      const adminDb = createVaultServiceRoleClient();
      if (!adminDb) return res.status(503).json({ error: 'Secure billing services are unavailable.' });
      const billingOrgId = String(req.headers['x-organization-id'] || req.query.organizationId || '');
      if (!isUuid(billingOrgId)) return res.status(400).json({ error: 'Select your billing workspace.' });
      if (!(await assertOrgAccess(req, res, billingOrgId, 'org.manage'))) return;
      const { data: ownerOrg } = await adminDb.from('organizations').select('owner_user_id').eq('id', billingOrgId).maybeSingle();
      if (!ownerOrg || ownerOrg.owner_user_id !== req.user!.id) return res.status(403).json({ error: 'Only the primary account owner can manage additional workspaces.' });
      const { data: addons, error } = await adminDb.from('additional_workspace_subscriptions')
        .select('id,workspace_organization_id,status,currency,unit_price_minor,net_unit_price_minor,discount_percent,current_period_start,current_period_end,auto_renew,cancel_at_period_end,next_billing_at')
        .eq('billing_organization_id', billingOrgId).order('created_at', { ascending: false });
      if (error) throw error;
      const workspaceIds = (addons || []).map((x: any) => x.workspace_organization_id);
      const { data: orgs, error: orgError } = workspaceIds.length
        ? await adminDb.from('organizations').select('id,name,status').in('id', workspaceIds)
        : { data: [], error: null };
      if (orgError) throw orgError;
      const addonIds = (addons || []).map((x: any) => x.id);
      const { data: methods, error: methodError } = addonIds.length
        ? await adminDb.from('additional_workspace_payment_methods').select('additional_workspace_subscription_id,card_last4,card_brand,status,reusable').in('additional_workspace_subscription_id', addonIds)
        : { data: [], error: null };
      if (methodError) throw methodError;
      const orgById = new Map((orgs || []).map((x: any) => [x.id, x]));
      const methodByAddon = new Map((methods || []).map((x: any) => [x.additional_workspace_subscription_id, x]));
      return res.json({ subscriptions: (addons || []).map((x: any) => ({
        ...x,
        workspaceName: (orgById.get(x.workspace_organization_id) as any)?.name || 'Additional workspace',
        workspaceStatus: (orgById.get(x.workspace_organization_id) as any)?.status || 'unknown',
        paymentMethod: methodByAddon.get(x.id) || null,
      })) });
    } catch (error) { next(error); }
  });

  app.post('/api/billing/additional-workspaces/:subscriptionId/cancel-renewal', requireAuth, async (req: AuthedRequest, res, next) => {
    try {
      const adminDb = createVaultServiceRoleClient();
      if (!adminDb) return res.status(503).json({ error: 'Secure billing services are unavailable.' });
      const billingOrgId = String(req.headers['x-organization-id'] || req.body?.organizationId || '');
      const subscriptionId = String(req.params.subscriptionId || '');
      if (!isUuid(billingOrgId) || !isUuid(subscriptionId)) return res.status(400).json({ error: 'A valid billing workspace and subscription are required.' });
      if (!(await assertOrgAccess(req, res, billingOrgId, 'org.manage'))) return;
      const { data: ownerOrg } = await adminDb.from('organizations').select('owner_user_id').eq('id', billingOrgId).maybeSingle();
      if (!ownerOrg || ownerOrg.owner_user_id !== req.user!.id) return res.status(403).json({ error: 'Only the primary account owner can cancel workspace renewal.' });
      const { data: addon, error: addonError } = await adminDb.from('additional_workspace_subscriptions')
        .select('id,status,current_period_end,billing_organization_id').eq('id', subscriptionId).eq('billing_organization_id', billingOrgId).maybeSingle();
      if (addonError) throw addonError;
      if (!addon) return res.status(404).json({ error: 'Additional workspace subscription not found.' });
      if (!['active','past_due','cancel_at_period_end'].includes(addon.status)) return res.status(409).json({ error: 'This subscription cannot be cancelled in its current state.' });
      const { error: updateError } = await adminDb.from('additional_workspace_subscriptions').update({
        auto_renew: false, cancel_at_period_end: true, status: 'cancel_at_period_end', cancelled_at: new Date().toISOString(),
      }).eq('id', subscriptionId);
      if (updateError) throw updateError;
      const { error: methodError } = await adminDb.from('additional_workspace_payment_methods').update({ status: 'revoked', updated_at: new Date().toISOString() }).eq('additional_workspace_subscription_id', subscriptionId).eq('status', 'active');
      if (methodError) throw methodError;
      return res.json({ ok: true, status: 'cancel_at_period_end', accessUntil: addon.current_period_end, message: 'Automatic renewal has been cancelled. Workspace access remains available until the paid period ends.' });
    } catch (error) { next(error); }
  });

  app.post('/api/internal/billing/additional-workspace-renewals/run', async (req: Request, res, next) => {
    try {
      const expected = process.env.PAYSTACK_RENEWAL_CRON_SECRET?.trim() || '';
      const supplied = String(req.headers['x-renewal-cron-secret'] || '').trim();
      if (!expected || supplied.length !== expected.length ||
          !crypto.timingSafeEqual(Buffer.from(supplied), Buffer.from(expected))) {
        return res.status(401).json({ error: 'Unauthorized renewal worker request.' });
      }
      const adminDb = createVaultServiceRoleClient();
      if (!adminDb || !process.env.PAYSTACK_SECRET_KEY?.trim()) {
        return res.status(503).json({ error: 'Secure billing services are not configured.' });
      }
      if (!/^[a-f0-9]{64}$/i.test(process.env.PAYSTACK_AUTH_ENCRYPTION_KEY?.trim() || '')) {
        return res.status(503).json({ error: 'Recurring authorization encryption is not configured.' });
      }
      const now = new Date();
      const { data: dueRows, error: dueError } = await adminDb.from('additional_workspace_subscriptions')
        .select('id,billing_organization_id,workspace_organization_id,currency,net_unit_price_minor,current_period_start,current_period_end,created_by')
        .eq('auto_renew', true).eq('status', 'active').lte('current_period_end', now.toISOString())
        .order('current_period_end', { ascending: true }).limit(25);
      if (dueError) throw dueError;
      let succeeded = 0;
      let failed = 0;
      let pending = 0;
      const outcomes: Array<{ subscriptionId: string; status: string }> = [];
      for (const addon of dueRows || []) {
        let renewalAttemptId: string | null = null;
        try {
          const periodStart = String(addon.current_period_end || '');
          if (!periodStart) throw new Error('Subscription has no current period end.');
          const { data: method, error: methodError } = await adminDb.from('additional_workspace_payment_methods')
            .select('authorization_ciphertext,authorization_iv,authorization_tag,customer_email,status,reusable')
            .eq('additional_workspace_subscription_id', addon.id).eq('status', 'active').eq('reusable', true).maybeSingle();
          if (methodError || !method) throw new Error('No active reusable payment authorization is available.');
          const { data: existing } = await adminDb.from('additional_workspace_renewal_attempts')
            .select('*').eq('additional_workspace_subscription_id', addon.id).eq('period_start', periodStart).maybeSingle();
          let attempt = existing;
          if (attempt?.id) renewalAttemptId = String(attempt.id);
          if (!attempt) {
            const periodEnd = addOneCalendarMonth(new Date(periodStart));
            const reference = makeWorkspaceRenewalReference(addon.id);
            const { data: created, error: createError } = await adminDb.from('additional_workspace_renewal_attempts').insert({
              additional_workspace_subscription_id: addon.id,
              billing_organization_id: addon.billing_organization_id,
              period_start: periodStart,
              period_end: periodEnd.toISOString(),
              amount_minor: Number(addon.net_unit_price_minor),
              currency: addon.currency,
              provider_reference: reference,
              status: 'pending',
            }).select('*').single();
            if (createError || !created) {
              // Another worker may have claimed this same billing period first.
              const { data: claimed } = await adminDb.from('additional_workspace_renewal_attempts')
                .select('*').eq('additional_workspace_subscription_id', addon.id).eq('period_start', periodStart).maybeSingle();
              if (!claimed) throw createError || new Error('Could not create renewal attempt.');
              attempt = claimed;
              renewalAttemptId = String(claimed.id);
            } else {
              attempt = created;
              renewalAttemptId = String(created.id);
              const authorizationCode = decryptPaystackAuthorization({
                ciphertext: method.authorization_ciphertext,
                iv: method.authorization_iv,
                tag: method.authorization_tag,
              });
              await chargePaystackAuthorization({ secretKey: process.env.PAYSTACK_SECRET_KEY! }, {
                email: method.customer_email,
                amount: Number(addon.net_unit_price_minor),
                currency: addon.currency,
                authorization_code: authorizationCode,
                reference,
                queue: true,
                metadata: { purchaseType: 'additional_workspace_renewal', additionalWorkspaceSubscriptionId: addon.id,
                  workspaceOrganizationId: addon.workspace_organization_id, renewalAttemptId: created.id },
              });
            }
          }
          const verified = await verifyPaystackTransaction({ secretKey: process.env.PAYSTACK_SECRET_KEY! }, attempt.provider_reference);
          if (verified.status === 'success' && Number(verified.amount) === Number(attempt.amount_minor) &&
              String(verified.currency).toUpperCase() === String(attempt.currency).toUpperCase() &&
              String(verified.reference || '') === String(attempt.provider_reference) && verified.id) {
            const finalized = await adminDb.rpc('finalize_additional_workspace_renewal', {
              p_attempt_id: attempt.id,
              p_verified_amount: Number(verified.amount),
              p_verified_currency: String(verified.currency),
              p_provider_transaction_id: String(verified.id),
            });
            if (finalized.error) throw new Error(finalized.error.message || 'Renewal finalization failed.');
            succeeded += 1;
            outcomes.push({ subscriptionId: addon.id, status: 'succeeded' });
          } else if (verified.status === 'failed' || verified.status === 'abandoned' || verified.status === 'success') {
            await adminDb.from('additional_workspace_renewal_attempts').update({
              status: 'failed', failure_reason: String(verified.gateway_response || verified.status), processed_at: new Date().toISOString(),
            }).eq('id', attempt.id).eq('status', 'pending');
            await adminDb.from('additional_workspace_subscriptions').update({
              status: 'past_due', auto_renew: false, last_payment_failed_at: new Date().toISOString(),
            }).eq('id', addon.id);
            await adminDb.from('organizations').update({ status: 'archived' }).eq('id', addon.workspace_organization_id);
            failed += 1;
            outcomes.push({ subscriptionId: addon.id, status: 'failed_access_suspended' });
          } else {
            pending += 1;
            outcomes.push({ subscriptionId: addon.id, status: 'pending_verification' });
          }
        } catch (error) {
          if (renewalAttemptId) {
            // A charge may have reached Paystack even if the network response was lost.
            // Keep the attempt pending so the next scheduled run verifies its reference before any retry.
            pending += 1;
            outcomes.push({ subscriptionId: addon.id, status: 'pending_reconciliation' });
          } else {
            await adminDb.from('additional_workspace_subscriptions').update({
              status: 'past_due', auto_renew: false, last_payment_failed_at: new Date().toISOString(),
            }).eq('id', addon.id);
            await adminDb.from('organizations').update({ status: 'archived' }).eq('id', addon.workspace_organization_id);
            failed += 1;
            outcomes.push({ subscriptionId: addon.id, status: 'error_access_suspended' });
          }
        }
      }
      const { data: expiredCancellations, error: cancellationError } = await adminDb.from('additional_workspace_subscriptions')
        .select('id,workspace_organization_id')
        .eq('status', 'cancel_at_period_end').eq('cancel_at_period_end', true)
        .lte('current_period_end', now.toISOString()).limit(50);
      if (cancellationError) throw cancellationError;
      for (const cancelled of expiredCancellations || []) {
        const { error: archiveError } = await adminDb.from('organizations').update({ status: 'archived' }).eq('id', cancelled.workspace_organization_id);
        if (archiveError) throw archiveError;
        const { error: finishError } = await adminDb.from('additional_workspace_subscriptions').update({
          status: 'cancelled', auto_renew: false, cancel_at_period_end: false, updated_at: new Date().toISOString(),
        }).eq('id', cancelled.id).eq('status', 'cancel_at_period_end');
        if (finishError) throw finishError;
      }
      return res.json({ ok: true, processed: (dueRows || []).length, succeeded, failed, pending,
        cancellationsCompleted: (expiredCancellations || []).length, outcomes });
    } catch (error) { next(error); }
  });

  app.post('/api/billing/upgrade', requireAuth, (_req, res) => {
    return res.status(410).json({
      error: 'Direct subscription activation is disabled. Use the verified Paystack checkout flow.',
      checkoutEndpoint: '/api/billing/paystack/initialize',
    });
  });

  // ---------------------------------------------------------------------------
  // SUPER ADMIN CONTROL CENTRE (/platform-admin)
  // ---------------------------------------------------------------------------
  app.get('/api/platform-admin/system-diagnostics', requireAuth, requirePlatformAdmin, async (req: AuthedRequest, res, next) => {
    try {
      const diagnostics = await runSystemDiagnosticsDb(req.dbClient || supabaseServer, Boolean(SUPABASE_SERVICE_ROLE_KEY));
      res.json(diagnostics);
    } catch (err) {
      next(err);
    }
  });

  const r2DiagRouteTimeoutMs = Math.max(
    200,
    options.r2Diagnostics?.routeTimeoutMs ?? 22000
  );
  const r2DiagRunner =
    options.r2Diagnostics?.runner ??
    ((opts: { requestId: string; forcePathStylePrimary?: boolean }) =>
      runR2Diagnostics({
        requestId: opts.requestId,
        ...(typeof opts.forcePathStylePrimary === 'boolean'
          ? { forcePathStylePrimary: opts.forcePathStylePrimary }
          : {}),
      }));

  const r2DiagWatchdog = (req: AuthedRequest, res: Response, next: NextFunction) => {
    const requestId = crypto.randomUUID();
    const startedAt = Date.now();
    req.r2DiagRequestId = requestId;
    req.r2DiagStartMs = startedAt;
    req.r2DiagPhase = 'request_received';
    req.r2DiagTimedOut = false;
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Diagnostic-Request-Id', requestId);

    const rawAuth = String(req.headers.authorization || '');
    const rawOrg = String(req.headers['x-organization-id'] || '');
    const contentType = String(req.headers['content-type'] || '');
    logR2DiagHttp(req, {
      event: 'request.start',
      method: req.method,
      path: req.path,
      hasBearerAuth: rawAuth.startsWith('Bearer ') && rawAuth.length > 7,
      hasOrgHeader: Boolean(rawOrg.trim()),
      orgHeaderIsUuid: isUuid(rawOrg.trim()),
      hasJsonContentType: contentType.toLowerCase().includes('application/json'),
      routeTimeoutMs: r2DiagRouteTimeoutMs,
    });

    const watchdogTimer = setTimeout(() => {
      if (res.headersSent) return;
      req.r2DiagTimedOut = true;
      const totalDurationMs = Date.now() - startedAt;
      logR2DiagHttp(req, {
        event: 'request.timeout',
        statusCode: 504,
        lastPhase: req.r2DiagPhase,
        totalDurationMs,
      });
      res.status(504).json({
        error: 'Object storage diagnostic timed out before completing.',
        requestId,
        timedOut: true,
        lastPhase: req.r2DiagPhase,
        totalDurationMs,
      });
    }, r2DiagRouteTimeoutMs);

    const cleanup = () => {
      clearTimeout(watchdogTimer);
    };
    res.once('finish', () => {
      cleanup();
      logR2DiagHttp(req, {
        event: 'response.end',
        statusCode: res.statusCode,
        totalDurationMs: Date.now() - startedAt,
        timedOut: Boolean(req.r2DiagTimedOut),
        lastPhase: req.r2DiagPhase,
      });
    });
    res.once('close', cleanup);

    next();
  };

  app.post(['/api/platform-admin/r2-diagnostics', '/api/platform-admin/storage-diagnostics'], r2DiagWatchdog, requireAuth, requirePlatformAdmin, async (req: AuthedRequest, res) => {
    const requestId = req.r2DiagRequestId || crypto.randomUUID();
    const startedAt = req.r2DiagStartMs || Date.now();
    req.r2DiagPhase = 'r2_diagnostics';
    try {
      const requestedForcePathStyle =
        typeof req.body?.forcePathStylePrimary === 'boolean'
          ? req.body.forcePathStylePrimary
          : undefined;
      const report = await r2DiagRunner({
        requestId,
        ...(requestedForcePathStyle !== undefined
          ? { forcePathStylePrimary: requestedForcePathStyle }
          : {}),
      });
      if (res.headersSent || req.r2DiagTimedOut) return;
      req.r2DiagPhase = 'complete';
      res.status(200).json(report);
    } catch (err: any) {
      if (res.headersSent || req.r2DiagTimedOut) return;
      req.r2DiagPhase = 'complete';
      const totalDurationMs = Date.now() - startedAt;
      logR2DiagHttp(req, {
        event: 'handler.error',
        statusCode: 502,
        errorName: String(err?.name || 'Error').slice(0, 100),
        totalDurationMs,
      });
      res.status(502).json({
        error: 'Object storage diagnostic failed unexpectedly.',
        requestId,
        totalDurationMs,
      });
    }
  });

  app.get('/api/platform-admin/browser-upload-access', requireAuth, requirePlatformAdmin, async (_req: AuthedRequest, res) => {
    try {
      const status = await getStorageBrowserCorsStatus();
      return res.setHeader('Cache-Control', 'no-store').json(status);
    } catch (error: any) {
      console.warn('[platform-admin/browser-upload-access] status check failed:', error?.name || 'Error');
      return res.status(502).json({
        error: error?.name === 'AccessDenied'
          ? 'The storage account cannot read bucket browser-upload permissions. Review its bucket CORS permissions.'
          : 'Unable to verify secure browser upload access.',
      });
    }
  });

  app.post('/api/platform-admin/browser-upload-access/configure', requireAuth, requirePlatformAdmin, async (_req: AuthedRequest, res) => {
    try {
      const status = await configureStorageBrowserCors();
      console.info('[platform-admin/browser-upload-access] rules configured and verified', {
        ruleCount: status.ruleCount,
        originCount: status.allowedOrigins.length,
      });
      return res.setHeader('Cache-Control', 'no-store').json(status);
    } catch (error: any) {
      console.warn('[platform-admin/browser-upload-access] configuration failed:', error?.name || 'Error');
      return res.status(502).json({
        error: error?.name === 'AccessDenied'
          ? 'The storage account cannot update bucket browser-upload permissions. Grant the bucket key permission to read and write CORS settings, then retry.'
          : 'Browser upload access could not be configured and verified.',
      });
    }
  });

  app.get('/api/platform-admin/sales-leads', requireAuth, requirePlatformAdmin, async (_req: AuthedRequest, res) => {
    try {
      const db = createVaultServiceRoleClient();
      if (!db) return res.status(503).json({ error: 'Supabase service connection is unavailable.' });

      const { data: org, error: orgError } = await db
        .from('organizations')
        .select('id, name')
        .eq('slug', 'dsp-crm-agency')
        .eq('organization_type', 'internal')
        .maybeSingle();
      if (orgError) return res.status(503).json({ error: orgError.message });
      if (!org) return res.json({ organizationName: 'DSP CRM', total: 0, leads: [] });

      const { data: opportunities, error: opportunitiesError } = await db
        .from('opportunities')
        .select('id, contact_id, title, lead_source, stage_name, qualification_status, next_follow_up, next_action, created_at, estimated_value_minor, currency')
        .eq('organization_id', org.id)
        .order('created_at', { ascending: false })
        .limit(150);
      if (opportunitiesError) return res.status(400).json({ error: opportunitiesError.message });

      const contactIds = Array.from(new Set((opportunities || []).map((row: any) => row.contact_id).filter(Boolean)));
      const { data: contacts, error: contactsError } = contactIds.length
        ? await db.from('contacts')
            .select('id, first_name, last_name, email, phone, company')
            .eq('organization_id', org.id)
            .in('id', contactIds)
        : { data: [], error: null };
      if (contactsError) return res.status(400).json({ error: contactsError.message });

      const contactsById = new Map((contacts || []).map((row: any) => [row.id, row]));
      const leads = (opportunities || []).map((row: any) => {
        const contact: any = contactsById.get(row.contact_id);
        return {
          id: row.id,
          contactId: row.contact_id,
          name: [contact?.first_name, contact?.last_name].filter(Boolean).join(' ') || 'Unnamed lead',
          email: contact?.email || '',
          phone: contact?.phone || '',
          company: contact?.company || '',
          title: row.title,
          source: row.lead_source || '',
          stage: row.stage_name || 'New Lead',
          qualificationStatus: row.qualification_status || 'pending',
          nextFollowUp: row.next_follow_up,
          nextAction: row.next_action || '',
          createdAt: row.created_at,
          estimatedValueMinor: Number(row.estimated_value_minor || 0),
          currency: row.currency || 'NGN',
        };
      });
      return res.json({ organizationName: org.name, total: leads.length, leads });
    } catch (error: any) {
      console.error('[platform-admin/sales-leads] load failed:', error?.message || error);
      return res.status(500).json({ error: 'Unable to load the internal CRM sales leads.' });
    }
  });

  app.get('/api/platform-admin/bootstrap', requireAuth, requirePlatformAdmin, async (req: AuthedRequest, res, next) => {
    try {
      const db = req.dbClient || supabaseServer;
      if (!db) {
        return res.status(503).json({ error: 'Supabase connection required for Super Admin dashboard.' });
      }

      const data = await fetchAllPlatformAdminRowsDb(db);
      const diagnostics = await runSystemDiagnosticsDb(db, Boolean(SUPABASE_SERVICE_ROLE_KEY));

      const subsByOrg = new Map(data.subscriptions.map((s) => [s.organizationId, s]));
      const plansById = new Map(data.plans.map((p) => [p.id, p]));
      const usageByOrg = new Map(data.usageCounters.map((u) => [u.organizationId, u]));
      const eventsByOrg = new Map<string, typeof data.subEvents>();
      for (const e of data.subEvents) {
        const arr = eventsByOrg.get(e.organizationId) || [];
        arr.push(e);
        eventsByOrg.set(e.organizationId, arr);
      }
      const invoicesByOrg = new Map<string, typeof data.invoices>();
      for (const inv of data.invoices) {
        const arr = invoicesByOrg.get(inv.organizationId) || [];
        arr.push(inv);
        invoicesByOrg.set(inv.organizationId, arr);
      }

      const now = new Date();
      const periodStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
      const periodEnd = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)).toISOString();

      const accountGroups = new Map<string, typeof data.organizations>();
      for (const org of data.organizations) {
        if (org.organizationType === 'internal' || !org.ownerUserId) continue;
        const owner = data.users.find((u) => u.id === org.ownerUserId);
        if (!owner || owner.isPlatformSuperAdmin) continue;
        const rows = accountGroups.get(org.ownerUserId) || [];
        rows.push(org);
        accountGroups.set(org.ownerUserId, rows);
      }

      const orgSummaries = Array.from(accountGroups.entries()).map(([ownerId, workspaces]) => {
        const owner = data.users.find((u) => u.id === ownerId);
        const org = [...workspaces].sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0];
        const sub = subsByOrg.get(org.id) || null;
        const plan = sub ? plansById.get(sub.planId) || data.plans.find((p) => p.planKey === sub.planKey) || null : null;
        const membersCount = workspaces.reduce((sum, item) =>
          sum + data.memberships.filter((m) => m.organizationId === item.id && m.status === 'active').length, 0);
        const usage = usageByOrg.get(org.id) || {
          organizationId: org.id, periodStart, periodEnd, aiRequestsUsed: 0, aiTokensUsed: 0,
          activeSeats: membersCount, connectedAdAccounts: 0, connectedSocialAccounts: 0, activeGoals: 0,
          activeCampaigns: 0, activeWorkflows: 0, crmContactsCount: 0, storageUsedMb: 0, updatedAt: now.toISOString(),
        };
        const lifecycle = evaluateLifecyclePure(org, sub, data.settings);
        const meters = computeUsageMetersFromValues(usage, plan, sub, data.settings);
        const activeWarnings = meters.filter((m) => m.warningTier >= 50);
        const highestWarningTier = activeWarnings.reduce<0 | 50 | 80 | 100>(
          (max, m) => (m.warningTier > max ? m.warningTier : max), 0
        );
        return {
          ...org,
          ownerName: owner?.fullName || 'Account owner',
          ownerEmail: owner?.email || '',
          managedWorkspaceCount: workspaces.filter((item) => item.status !== 'archived').length,
          membersCount,
          leadsCount: 0,
          campaignsCount: 0,
          connectedIntegrations: 0,
          billingSummary: {
            organizationId: org.id, organizationName: org.name, subscription: sub, plan,
            lifecycleState: lifecycle.lifecycleState, isReadOnly: lifecycle.isReadOnly,
            dataPreserved: true, daysRemaining: lifecycle.daysRemaining,
            graceDaysRemaining: lifecycle.graceDaysRemaining,
            trialEligible: !sub?.trialStartsAt && data.settings.defaultTrialDays > 0,
            trialEligibilityReason: 'Eligible when no prior trial',
            meters, highestWarningTier, activeWarnings,
            liveAdSpendNotice: data.settings.liveAdSpendNotice,
            recentEvents: (eventsByOrg.get(org.id) || []).slice(0, 10),
            invoices: (invoicesByOrg.get(org.id) || []).slice(0, 10),
          },
        };
      });
      const totalPaidRevenueMinor = data.paymentTransactions
        .filter((p) => p.status === 'succeeded')
        .reduce((s, p) => s + p.amountMinor, 0);
      const openInvoicesMinor = data.invoices
        .filter((i) => i.status === 'open')
        .reduce((s, i) => s + Math.max(0, i.totalMinor - i.amountPaidMinor), 0);

      const orgNames = new Map(data.organizations.map((o) => [o.id, o.name]));
      const unifiedCampaigns = [
        ...data.adsRaw.map((c: any) => ({
          id: c.id,
          kind: 'paid_ad' as const,
          organizationId: c.organization_id,
          organizationName: orgNames.get(c.organization_id) || 'Workspace',
          name: c.campaign_name,
          channel: c.platform,
          status: c.status,
          spendMinor: Number(c.reported_spend_minor || 0),
          budgetMinor: Number(c.daily_budget_minor || 0),
          currency: (c.currency || 'NGN') as CurrencyCode,
          conversions: Number(c.tracked_conversions || 0),
        })),
        ...data.progRaw.map((p: any) => ({
          id: p.id,
          kind: 'programmatic' as const,
          organizationId: p.organization_id,
          organizationName: orgNames.get(p.organization_id) || 'Workspace',
          name: p.name,
          channel: p.supply_route,
          status: p.status,
          spendMinor: Number(p.spent_minor || 0),
          budgetMinor: Number(p.budget_ceiling_minor || 0),
          currency: (p.currency || 'NGN') as CurrencyCode,
          conversions: 0,
        })),
        ...data.campaignsRaw.map((m: any) => ({
          id: m.id,
          kind: 'lifecycle' as const,
          organizationId: m.organization_id,
          organizationName: orgNames.get(m.organization_id) || 'Workspace',
          name: m.name,
          channel: m.channel,
          status: m.status,
          spendMinor: 0,
          budgetMinor: 0,
          currency: 'NGN' as CurrencyCode,
          conversions: Number(m.replies_or_clicks || 0),
        })),
      ];

      const aiUsageByOrg = orgSummaries.map((org) => {
        const aiMeter = org.billingSummary.meters.find((m) => m.metric === 'ai_requests');
        const tokMeter = org.billingSummary.meters.find((m) => m.metric === 'ai_tokens');
        const estimatedCostUsd = 0;
        return {
          organizationId: org.id,
          organizationName: org.name,
          requestsUsed: aiMeter?.used || 0,
          tokensUsed: tokMeter?.used || 0,
          estimatedCostUsd,
          requestLimit: aiMeter?.limit || 0,
          warningTier: aiMeter?.warningTier || 0,
        };
      });

      res.json({
        isPlatformAdmin: Boolean(req.isPlatformAdmin),
        overview: {
          totalOrganizations: orgSummaries.length,
          clientOrganizations: orgSummaries.length,
          activeSubscriptions: orgSummaries.filter((o) => o.billingSummary.lifecycleState === 'active').length,
          activeTrials: orgSummaries.filter((o) =>
            ['active_trial', 'trial_ending_soon', 'grace_period'].includes(o.billingSummary.lifecycleState)
          ).length,
          readOnlyExpiredTrials: orgSummaries.filter((o) => o.billingSummary.lifecycleState === 'read_only').length,
          totalUsers: orgSummaries.length,
          totalProjects: orgSummaries.reduce((sum, org) => sum + org.managedWorkspaceCount, 0),
          activeProjects: orgSummaries.reduce((sum, org) => sum + org.managedWorkspaceCount, 0),
          totalPaidRevenueMinor,
          openInvoicesMinor,
          totalCampaigns: 0,
          totalAiExecutions: 0,
          auditedAccessSessions: data.adminWorkspaceAccessLogs.length,
        },
        organizations: orgSummaries,
        users: data.users.filter((u) => orgSummaries.some((org) => org.ownerUserId === u.id)),
        projects: [],
        plans: data.plans,
        subscriptionEvents: data.subEvents,
        invoices: data.invoices,
        paymentTransactions: data.paymentTransactions,
        campaigns: [],
        aiExecutions: [],
        aiUsageByOrg,
        integrations: [],
        platformTeam: data.platformTeam,
        auditLogs: data.auditLogs.filter((log) => !log.organizationId),
        adminWorkspaceAccessLogs: data.adminWorkspaceAccessLogs,
        settings: data.settings,
        systemDiagnostics: diagnostics,
      });
    } catch (err) {
      next(err);
    }
  });

  app.patch('/api/platform-admin/organizations/:orgId/status', requireAuth, requirePlatformAdmin, async (req: AuthedRequest, res, next) => {
    try {
      const db = req.dbClient;
      if (!db) return res.status(503).json({ error: 'Supabase not configured.' });

      const { data: org } = await db.from('organizations').select('*').eq('id', req.params.orgId).maybeSingle();
      if (!org) return res.status(404).json({ error: 'Organization not found.' });
      if (org.organization_type === 'internal') {
        return res.status(400).json({ error: 'Cannot suspend internal DSP Academy organization.' });
      }
      const { status, reason } = req.body || {};
      if (!['active', 'trial', 'suspended'].includes(status)) {
        return res.status(400).json({ error: 'Status must be active, trial, or suspended.' });
      }
      const prevSettings = (org.settings && typeof org.settings === 'object' ? org.settings : {}) as Record<string, any>;
      const healthState = status === 'suspended' ? 'Attention' : status === 'trial' ? 'Trial' : 'Active';
      const healthNote = reason ? String(reason).trim() : `Status changed to ${status} by Super Admin`;

      const { data: updated, error } = await db
        .from('organizations')
        .update({
          status,
          settings: { ...prevSettings, healthState, healthNote },
        })
        .eq('id', org.id)
        .select('*')
        .single();
      if (error) return res.status(400).json({ error: error.message });

      await recordAuditLogDb(db, {
        organizationId: org.id,
        actorUserId: req.user!.id,
        actorName: req.user!.fullName,
        action: status === 'suspended' ? 'ORG_SUSPENDED' : 'ORG_REACTIVATED',
        entityType: 'organizations',
        entityId: org.id,
        details: `${org.name}: ${org.status} -> ${status}. Reason: ${healthNote}`,
      });
      res.json({ id: updated.id, name: updated.name, status: updated.status });
    } catch (err) {
      next(err);
    }
  });



  // DSP Projects & Tasks
  app.post('/api/platform-admin/projects', requireAuth, requireDspInternalTeam, async (req: AuthedRequest, res, next) => {
    try {
      const db = req.dbClient;
      if (!db) return res.status(503).json({ error: 'Supabase not configured.' });

      const { name, organizationId, projectType, projectManagerUserId, servicesDelivered, budgetNaira, targetEndDate, notes } = req.body || {};
      if (typeof name !== 'string' || !name.trim()) {
        return res.status(400).json({ error: 'Project name is required.' });
      }
      const pmId = isUuid(projectManagerUserId) ? projectManagerUserId : req.user!.id;
      const orgUuid = isUuid(organizationId) ? organizationId : null;
      if (!orgUuid) return res.status(400).json({ error: 'Create projects inside a workspace you belong to.' });
      if (!(await assertOrgAccess(req, res, orgUuid, 'org.manage'))) return;
      const projectCode = `DSP-${Math.floor(300 + Math.random() * 699)}-${Date.now().toString().slice(-3)}`;

      const { data: project, error } = await db
        .from('dsp_projects')
        .insert({
          organization_id: orgUuid,
          project_code: projectCode,
          name: name.trim(),
          project_type: ['internal_academy', 'client_managed', 'hybrid_retainer', 'programmatic_launch'].includes(projectType)
            ? projectType
            : orgUuid
            ? 'client_managed'
            : 'internal_academy',
          status: 'active',
          project_manager_id: pmId,
          services_delivered: Array.isArray(servicesDelivered)
            ? servicesDelivered.map(String).filter(Boolean)
            : ['Strategy & Campaign Delivery'],
          currency: 'NGN',
          budget_minor: Math.max(0, Math.round(Number(budgetNaira || 0) * 100)),
          expenditure_minor: 0,
          start_date: new Date().toISOString().slice(0, 10),
          target_end_date: targetEndDate ? String(targetEndDate) : null,
          performance_summary: { leadsGenerated: 0, roiLabel: 'Tracking initialized' },
          notes: String(notes || '') || null,
          created_by: req.user!.id,
        })
        .select('*')
        .single();
      if (error || !project) return res.status(400).json({ error: error?.message || 'Failed to create project.' });

      await db.from('dsp_project_assignments').insert({
        project_id: project.id,
        user_id: pmId,
        role_in_project: 'Project Manager',
      });

      await recordAuditLogDb(db, {
        organizationId: orgUuid,
        actorUserId: req.user!.id,
        actorName: req.user!.fullName,
        action: 'DSP_PROJECT_CREATED',
        entityType: 'dsp_projects',
        entityId: project.id,
        details: `${project.project_code}: ${project.name}`,
      });
      res.status(201).json(project);
    } catch (err) {
      next(err);
    }
  });

  app.patch('/api/platform-admin/projects/:id', requireAuth, requireDspInternalTeam, async (req: AuthedRequest, res, next) => {
    try {
      const db = req.dbClient;
      if (!db) return res.status(503).json({ error: 'Supabase not configured.' });

      const { data: project } = await db.from('dsp_projects').select('*').eq('id', req.params.id).maybeSingle();
      if (!project) return res.status(404).json({ error: 'DSP project not found.' });
      if (!project.organization_id || !(await assertOrgAccess(req, res, project.organization_id, 'org.manage'))) return;

      const { status, expenditureNaira, budgetNaira, notes } = req.body || {};
      const updates: Record<string, any> = {};
      if (['planning', 'active', 'in_review', 'paused', 'completed', 'archived'].includes(status)) {
        updates.status = status;
      }
      if (expenditureNaira !== undefined) {
        updates.expenditure_minor = Math.max(0, Math.round(Number(expenditureNaira) * 100));
      }
      if (budgetNaira !== undefined) {
        updates.budget_minor = Math.max(0, Math.round(Number(budgetNaira) * 100));
      }
      if (typeof notes === 'string') updates.notes = notes;

      const { data: updated, error } = await db
        .from('dsp_projects')
        .update(updates)
        .eq('id', project.id)
        .select('*')
        .single();
      if (error) return res.status(400).json({ error: error.message });

      await recordAuditLogDb(db, {
        organizationId: project.organization_id,
        actorUserId: req.user!.id,
        actorName: req.user!.fullName,
        action: 'DSP_PROJECT_UPDATED',
        entityType: 'dsp_projects',
        entityId: project.id,
        details: `Updated ${project.project_code} (${updated.status})`,
      });
      res.json(updated);
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/platform-admin/projects/:id/tasks', requireAuth, requireDspInternalTeam, async (req: AuthedRequest, res, next) => {
    try {
      const db = req.dbClient;
      if (!db) return res.status(503).json({ error: 'Supabase not configured.' });

      const { data: project } = await db.from('dsp_projects').select('*').eq('id', req.params.id).maybeSingle();
      if (!project) return res.status(404).json({ error: 'DSP project not found.' });
      if (!project.organization_id || !(await assertOrgAccess(req, res, project.organization_id, 'org.manage'))) return;

      const { title, milestoneName, dueDate, priority, isMilestone } = req.body || {};
      if (!title) return res.status(400).json({ error: 'Task title is required.' });

      const { data: task, error } = await db
        .from('dsp_project_tasks')
        .insert({
          project_id: project.id,
          title: String(title).trim(),
          milestone_name: milestoneName ? String(milestoneName).trim() : null,
          assignee_id: project.project_manager_id || req.user!.id,
          due_date: dueDate ? String(dueDate) : new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10),
          priority: ['low', 'medium', 'high', 'urgent'].includes(priority) ? priority : 'medium',
          status: 'todo',
          is_milestone: Boolean(isMilestone),
        })
        .select('*')
        .single();
      if (error || !task) return res.status(400).json({ error: error?.message || 'Failed to add project task.' });

      await recordAuditLogDb(db, {
        organizationId: project.organization_id,
        actorUserId: req.user!.id,
        actorName: req.user!.fullName,
        action: 'PROJECT_TASK_ADDED',
        entityType: 'dsp_project_tasks',
        entityId: task.id,
        details: `${project.project_code}: ${task.title}`,
      });
      res.status(201).json(task);
    } catch (err) {
      next(err);
    }
  });

  app.patch('/api/platform-admin/projects/:id/tasks/:taskId', requireAuth, requireDspInternalTeam, async (req: AuthedRequest, res, next) => {
    try {
      const db = req.dbClient;
      if (!db) return res.status(503).json({ error: 'Supabase not configured.' });

      const { data: project } = await db.from('dsp_projects').select('id,organization_id').eq('id', req.params.id).maybeSingle();
      if (!project || !project.organization_id) return res.status(404).json({ error: 'DSP project not found.' });
      if (!(await assertOrgAccess(req, res, project.organization_id, 'org.manage'))) return;

      const { status } = req.body || {};
      if (!['todo', 'in_progress', 'review', 'completed', 'blocked'].includes(status)) {
        return res.status(400).json({ error: 'Invalid task status.' });
      }
      const { data: updated, error } = await db
        .from('dsp_project_tasks')
        .update({
          status,
          completed_at: status === 'completed' ? new Date().toISOString() : null,
        })
        .eq('id', req.params.taskId)
        .eq('project_id', req.params.id)
        .select('*')
        .maybeSingle();
      if (error || !updated) return res.status(404).json({ error: error?.message || 'Project task not found.' });
      res.json(updated);
    } catch (err) {
      next(err);
    }
  });

  // Additional workspace pricing configuration (separate from base SaaS plans).
  app.get('/api/platform-admin/additional-workspace-pricing', requireAuth, requirePlatformAdmin, async (req: AuthedRequest, res) => {
    const db = req.dbClient;
    if (!db) return res.status(503).json({ error: 'Supabase not configured.' });
    const { data, error } = await db.from('platform_settings').select('additional_workspace_pricing').eq('id', 'global').maybeSingle();
    if (error) return res.status(500).json({ error: 'Unable to load additional workspace pricing.' });
    res.json({ config: data?.additional_workspace_pricing || null });
  });

  app.put('/api/platform-admin/additional-workspace-pricing', requireAuth, requirePlatformAdmin, async (req: AuthedRequest, res, next) => {
    try {
      const db = req.dbClient;
      if (!db) return res.status(503).json({ error: 'Supabase not configured.' });
      const body = req.body || {};
      const currency = String(body.currency || '').toUpperCase();
      const allowedCurrencies = ['NGN', 'USD', 'GBP', 'EUR', 'GHS', 'KES', 'ZAR'];
      const unitPriceMinor = Number(body.unitPriceMinor);
      const minimumNetUnitPriceMinor = Number(body.minimumNetUnitPriceMinor);
      if (!allowedCurrencies.includes(currency)) return res.status(400).json({ error: 'Unsupported workspace pricing currency.' });
      if (!Number.isSafeInteger(unitPriceMinor) || unitPriceMinor <= 0 || !Number.isSafeInteger(minimumNetUnitPriceMinor) || minimumNetUnitPriceMinor < 0 || minimumNetUnitPriceMinor > unitPriceMinor) {
        return res.status(400).json({ error: 'Enter valid prices. Minimum net price cannot exceed the standard price.' });
      }
      if (!Array.isArray(body.tiers) || body.tiers.length > 20) return res.status(400).json({ error: 'Provide up to 20 discount tiers.' });
      const tiers = body.tiers.map((tier: any) => ({
        minQuantity: Number(tier.minQuantity),
        maxQuantity: tier.maxQuantity === null || tier.maxQuantity === '' || tier.maxQuantity === undefined ? null : Number(tier.maxQuantity),
        discountPercent: Number(tier.discountPercent),
      }));
      for (const tier of tiers) {
        if (!Number.isSafeInteger(tier.minQuantity) || tier.minQuantity < 1 ||
            (tier.maxQuantity !== null && (!Number.isSafeInteger(tier.maxQuantity) || tier.maxQuantity < tier.minQuantity)) ||
            !Number.isFinite(tier.discountPercent) || tier.discountPercent < 0 || tier.discountPercent > 100) {
          return res.status(400).json({ error: 'A discount tier contains an invalid quantity range or discount percentage.' });
        }
      }
      const ordered = [...tiers].sort((a,b) => a.minQuantity - b.minQuantity);
      for (let i = 1; i < ordered.length; i++) {
        const prev = ordered[i - 1];
        if (prev.maxQuantity === null || ordered[i].minQuantity <= prev.maxQuantity) {
          return res.status(400).json({ error: 'Discount tiers overlap. Adjust the quantity ranges before saving.' });
        }
      }
      const config = { enabled: body.enabled === true, currency, unitPriceMinor, minimumNetUnitPriceMinor, tiers: ordered };
      const { error } = await db.from('platform_settings').update({ additional_workspace_pricing: config, updated_by: req.user!.id, updated_at: new Date().toISOString() }).eq('id', 'global');
      if (error) return res.status(400).json({ error: 'Unable to save workspace pricing configuration.' });
      await recordAuditLogDb(db, { organizationId: null, actorUserId: req.user!.id, actorName: req.user!.fullName, action: 'ADDITIONAL_WORKSPACE_PRICING_UPDATED', entityType: 'platform_settings', entityId: 'global', details: JSON.stringify({ currency, unitPriceMinor, minimumNetUnitPriceMinor, enabled: config.enabled, tiers: config.tiers }) });
      res.json({ config });
    } catch (err) { next(err); }
  });

  // Configurable Subscription Plans
  app.post('/api/platform-admin/plans', requireAuth, requirePlatformAdmin, async (req: AuthedRequest, res, next) => {
    try {
      const db = req.dbClient;
      if (!db) return res.status(503).json({ error: 'Supabase not configured.' });

      const { planKey, name, monthlyPriceNaira, annualPriceNaira, summary, trialEnabled, trialDaysDefault, limits, entitledModules } = req.body || {};
      if (!planKey || !name) return res.status(400).json({ error: 'Plan key and name are required.' });
      const cleanKey = String(planKey).trim().toLowerCase().replace(/[^a-z0-9_]+/g, '_');

      const monthlyPriceMinor = Math.max(0, Math.round(Number(monthlyPriceNaira || 0) * 100));
      const annualPriceMinor = Math.max(0, Math.round(Number(annualPriceNaira || monthlyPriceNaira * 10 || 0) * 100));
      const settings = await fetchPlatformSettingsDb(db);

      const { data: plan, error } = await db
        .from('subscription_plans')
        .insert({
          plan_key: cleanKey,
          name: String(name).trim(),
          description: String(summary || 'Configurable DSP SMART subscription tier'),
          monthly_price_minor: monthlyPriceMinor,
          annual_price_minor: annualPriceMinor,
          currency: 'NGN',
          trial_enabled: Boolean(trialEnabled),
          is_trial_default_eligible: false,
          trial_days_default: Math.max(0, Number(trialDaysDefault ?? settings.defaultTrialDays)),
          grace_period_days: settings.defaultGracePeriodDays,
          expiration_behavior: settings.defaultExpirationBehavior,
          max_seats: Number(limits?.users || 5),
          max_crm_contacts: Number(limits?.contacts || 2500),
          max_ai_requests: Number(limits?.aiRequests || 250),
          max_workflows: Number(limits?.workflows || 5),
          max_ad_accounts: Number(limits?.adAccounts || 2),
          max_campaigns: Number(limits?.campaigns || 10),
          max_storage_mb: Number(limits?.storageMb || 1000),
          limits: limits || { users: 5, contacts: 2500, aiRequests: 250, aiTokens: 250000, workflows: 5, adAccounts: 2, campaigns: 10, storageMb: 1000 },
          entitled_modules: Array.isArray(entitledModules) ? entitledModules.map(String) : ['crm', 'marketing', 'ai', 'reports'],
          is_active: true,
          is_public: true,
        })
        .select('*')
        .single();

      if (error || !plan) return res.status(400).json({ error: error?.message || 'Failed to create plan.' });

      await recordAuditLogDb(db, {
        organizationId: null,
        actorUserId: req.user!.id,
        actorName: req.user!.fullName,
        action: 'SUBSCRIPTION_PLAN_CREATED',
        entityType: 'subscription_plans',
        entityId: plan.id,
        details: `Created plan "${plan.name}"`,
      });
      res.status(201).json(plan);
    } catch (err) {
      next(err);
    }
  });

  app.patch('/api/platform-admin/plans/:planKey', requireAuth, requirePlatformAdmin, async (req: AuthedRequest, res, next) => {
    try {
      const db = req.dbClient;
      if (!db) return res.status(503).json({ error: 'Supabase not configured.' });

      const { data: plan } = await db
        .from('subscription_plans')
        .select('*')
        .eq('plan_key', req.params.planKey)
        .maybeSingle();
      if (!plan) return res.status(404).json({ error: 'Subscription plan not found.' });

      const { name, monthlyPriceNaira, annualPriceNaira, summary, trialEnabled, isTrialDefaultEligible, trialDaysDefault, gracePeriodDays, expirationBehavior, isActive, limits } = req.body || {};
      const updates: Record<string, any> = {};
      if (typeof name === 'string' && name.trim()) updates.name = name.trim();
      if (monthlyPriceNaira !== undefined) updates.monthly_price_minor = Math.max(0, Math.round(Number(monthlyPriceNaira) * 100));
      if (annualPriceNaira !== undefined) updates.annual_price_minor = Math.max(0, Math.round(Number(annualPriceNaira) * 100));
      if (typeof summary === 'string') updates.description = summary.trim();
      if (typeof trialEnabled === 'boolean') updates.trial_enabled = trialEnabled;
      if (typeof isTrialDefaultEligible === 'boolean') {
        if (isTrialDefaultEligible) {
          await db.from('subscription_plans').update({ is_trial_default_eligible: false }).neq('plan_key', plan.plan_key);
          await db.from('platform_settings').update({ default_trial_plan_key: plan.plan_key }).eq('id', 'global');
        }
        updates.is_trial_default_eligible = isTrialDefaultEligible;
      }
      if (trialDaysDefault !== undefined) updates.trial_days_default = Math.max(0, Number(trialDaysDefault));
      if (gracePeriodDays !== undefined) updates.grace_period_days = Math.max(0, Number(gracePeriodDays));
      if (['read_only', 'grace_period', 'suspended'].includes(expirationBehavior)) {
        updates.expiration_behavior = expirationBehavior as ExpirationBehavior;
      }
      if (typeof isActive === 'boolean') updates.is_active = isActive;
      if (limits && typeof limits === 'object') {
        updates.limits = { ...(plan.limits || {}), ...limits };
        if (limits.users !== undefined) updates.max_seats = Number(limits.users);
        if (limits.contacts !== undefined) updates.max_crm_contacts = Number(limits.contacts);
        if (limits.aiRequests !== undefined) updates.max_ai_requests = Number(limits.aiRequests);
        if (limits.workflows !== undefined) updates.max_workflows = Number(limits.workflows);
        if (limits.adAccounts !== undefined) updates.max_ad_accounts = Number(limits.adAccounts);
        if (limits.campaigns !== undefined) updates.max_campaigns = Number(limits.campaigns);
        if (limits.storageMb !== undefined) updates.max_storage_mb = Number(limits.storageMb);
      }

      const { data: updated, error } = await db
        .from('subscription_plans')
        .update(updates)
        .eq('id', plan.id)
        .select('*')
        .single();
      if (error) return res.status(400).json({ error: error.message });

      await recordAuditLogDb(db, {
        organizationId: null,
        actorUserId: req.user!.id,
        actorName: req.user!.fullName,
        action: 'SUBSCRIPTION_PLAN_UPDATED',
        entityType: 'subscription_plans',
        entityId: plan.id,
        details: `Updated plan ${updated.name} configuration`,
      });
      res.json(updated);
    } catch (err) {
      next(err);
    }
  });

  // Super Admin Trial & Subscription Controls (real administrative operations only)
  app.post('/api/platform-admin/trials/:orgId/activate', requireAuth, requirePlatformAdmin, async (req: AuthedRequest, res, next) => {
    try {
      const db = req.dbClient;
      const orgId = String(req.params.orgId);
      const { planKey, overrideDays } = req.body || {};
      const result = await activateTrialLive(db || null, {
        orgId,
        actorUserId: req.user!.id,
        actorName: req.user!.fullName,
        planKey: typeof planKey === 'string' ? planKey : undefined,
        overrideDays: overrideDays !== undefined ? Number(overrideDays) : undefined,
        bypassAbuseCheck: true,
      });
      if (!result.ok) return res.status(400).json({ error: result.error });
      res.json(await buildOrgBillingSummaryLive(db || null, orgId));
    } catch (err) {
      next(err);
    }
  });

  app.patch('/api/platform-admin/subscriptions/:orgId', requireAuth, requirePlatformAdmin, async (req: AuthedRequest, res, next) => {
    try {
      const db = req.dbClient;
      if (!db) return res.status(503).json({ error: 'Supabase not configured.' });

      const orgId = String(req.params.orgId);
      const { action, planKey, billingCycle, extendDays } = req.body || {};

      if (action === 'upgrade' && planKey) {
        const result = await upgradeSubscriptionLive(db, {
          orgId,
          planKey: String(planKey),
          billingCycle: billingCycle === 'annual' ? 'annual' : 'monthly',
          actorUserId: req.user!.id,
          actorName: req.user!.fullName,
          isAdminOverride: true,
        });
        if (!result.ok) return res.status(400).json({ error: result.error });
        return res.json(await buildOrgBillingSummaryLive(db, orgId));
      }

      const { data: sub } = await db
        .from('organization_subscriptions')
        .select('*')
        .eq('organization_id', orgId)
        .maybeSingle();
      if (!sub) return res.status(404).json({ error: 'Subscription not found for this organization.' });

      const settings = await fetchPlatformSettingsDb(db);

      if (action === 'extend_trial') {
        const days = Math.max(1, Number(extendDays || 7));
        const baseMs = Math.max(Date.now(), sub.trial_ends_at ? Date.parse(sub.trial_ends_at) : Date.now());
        const nextEnd = new Date(baseMs + days * 86400000);
        const graceEnd = new Date(nextEnd.getTime() + settings.defaultGracePeriodDays * 86400000);

        await db
          .from('organization_subscriptions')
          .update({
            status: 'trial',
            lifecycle_state: 'active_trial',
            trial_ends_at: nextEnd.toISOString(),
            trial_grace_ends_at: graceEnd.toISOString(),
            current_period_end: nextEnd.toISOString(),
            read_only_locked_at: null,
          })
          .eq('id', sub.id);

        await db.from('subscription_events').insert({
          organization_id: orgId,
          subscription_id: sub.id,
          event_type: 'trial_extended',
          actor_user_id: req.user!.id,
          new_status: 'active_trial',
          payload: { details: `Extended trial by ${days} day(s) until ${nextEnd.toISOString().slice(0, 10)}.` },
        });
        await recordAuditLogDb(db, {
          organizationId: orgId,
          actorUserId: req.user!.id,
          actorName: req.user!.fullName,
          action: 'TRIAL_EXTENDED',
          entityType: 'organization_subscriptions',
          entityId: sub.id,
          details: `Extended trial by ${days} days`,
        });
        return res.json(await buildOrgBillingSummaryLive(db, orgId));
      }

      if (action === 'lock_read_only') {
        const nowIso = new Date().toISOString();
        await db
          .from('organization_subscriptions')
          .update({
            status: 'trial',
            lifecycle_state: 'read_only',
            trial_ends_at: nowIso,
            trial_grace_ends_at: nowIso,
            read_only_locked_at: nowIso,
          })
          .eq('id', sub.id);
        await recordAuditLogDb(db, {
          organizationId: orgId,
          actorUserId: req.user!.id,
          actorName: req.user!.fullName,
          action: 'TRIAL_READ_ONLY_LOCKED',
          entityType: 'organization_subscriptions',
          entityId: sub.id,
          details: 'Admin transitioned trial workspace to read-only (all customer data preserved).',
        });
        return res.json(await buildOrgBillingSummaryLive(db, orgId));
      }

      if (action === 'cancel') {
        await db
          .from('organization_subscriptions')
          .update({ status: 'cancelled', lifecycle_state: 'cancelled', cancelled_at: new Date().toISOString() })
          .eq('id', sub.id);
        await recordAuditLogDb(db, {
          organizationId: orgId,
          actorUserId: req.user!.id,
          actorName: req.user!.fullName,
          action: 'SUBSCRIPTION_CANCELLED',
          entityType: 'organization_subscriptions',
          entityId: sub.id,
          details: 'Cancelled by Super Admin',
        });
        return res.json(await buildOrgBillingSummaryLive(db, orgId));
      }

      return res.status(400).json({ error: 'Invalid subscription update action.' });
    } catch (err) {
      next(err);
    }
  });

  // Global Platform & Trial Settings
  app.patch('/api/platform-admin/settings', requireAuth, requirePlatformAdmin, async (req: AuthedRequest, res, next) => {
    try {
      const db = req.dbClient;
      if (!db) return res.status(503).json({ error: 'Supabase not configured.' });

      const body = req.body || {};
      const current = await fetchPlatformSettingsDb(db);
      const nextLimits = body.trialDefaultLimits
        ? { ...current.trialDefaultLimits, ...body.trialDefaultLimits }
        : current.trialDefaultLimits;
      const nextAbuse = body.trialAbuseControls
        ? { ...current.trialAbuseControls, ...body.trialAbuseControls }
        : current.trialAbuseControls;

      const updateRow = {
        id: 'global',
        default_trial_days: body.defaultTrialDays !== undefined ? Math.max(0, Number(body.defaultTrialDays)) : current.defaultTrialDays,
        default_trial_plan_key: typeof body.defaultTrialPlanKey === 'string' ? body.defaultTrialPlanKey : current.defaultTrialPlanKey,
        trial_ending_soon_threshold_days:
          body.trialEndingSoonThresholdDays !== undefined
            ? Math.max(1, Number(body.trialEndingSoonThresholdDays))
            : current.trialEndingSoonThresholdDays,
        default_grace_period_days:
          body.defaultGracePeriodDays !== undefined
            ? Math.max(0, Number(body.defaultGracePeriodDays))
            : current.defaultGracePeriodDays,
        default_expiration_behavior: ['read_only', 'grace_period', 'suspended'].includes(body.defaultExpirationBehavior)
          ? body.defaultExpirationBehavior
          : current.defaultExpirationBehavior,
        trial_default_limits: {
          ai_requests: Number(nextLimits.aiRequests),
          ai_tokens: Number(nextLimits.aiTokens),
          seats: Number(nextLimits.seats),
          workflows: Number(nextLimits.workflows),
          crm_contacts: Number(nextLimits.crmContacts),
          ad_accounts: Number(nextLimits.adAccounts),
          social_accounts: Number(nextLimits.socialAccounts),
          goals: Number(nextLimits.goals),
          campaigns: Number(nextLimits.campaigns),
          storage_mb: Number(nextLimits.storageMb),
        },
        trial_default_modules: Array.isArray(body.trialDefaultModules)
          ? body.trialDefaultModules.map(String)
          : current.trialDefaultModules,
        trial_abuse_controls: {
          one_trial_per_org: Boolean(nextAbuse.oneTrialPerOrg),
          block_duplicate_email_domains: Boolean(nextAbuse.blockDuplicateEmailDomains),
          require_verified_email: Boolean(nextAbuse.requireVerifiedEmail),
          max_trials_per_domain: Number(nextAbuse.maxTrialsPerDomain || 2),
        },
        live_ad_spend_notice:
          typeof body.liveAdSpendNotice === 'string' && body.liveAdSpendNotice.trim()
            ? body.liveAdSpendNotice.trim()
            : current.liveAdSpendNotice,
        updated_by: req.user!.id,
      };

      const { error } = await db.from('platform_settings').upsert(updateRow);
      if (error) return res.status(400).json({ error: error.message });

      await recordAuditLogDb(db, {
        organizationId: null,
        actorUserId: req.user!.id,
        actorName: req.user!.fullName,
        action: 'PLATFORM_SETTINGS_UPDATED',
        entityType: 'platform_settings',
        entityId: 'global',
        details: `Updated global trial policy (${updateRow.default_trial_days}d, default plan ${updateRow.default_trial_plan_key})`,
      });
      res.json(await fetchPlatformSettingsDb(db));
    } catch (err) {
      next(err);
    }
  });

  // Platform Team Governance
  app.post('/api/platform-admin/team', requireAuth, requirePlatformAdmin, async (req: AuthedRequest, res, next) => {
    try {
      const db = req.dbClient;
      if (!db) return res.status(503).json({ error: 'Supabase not configured.' });

      const { email, platformRole, department } = req.body || {};
      if (!email || !platformRole) return res.status(400).json({ error: 'Email and platform role are required.' });

      const validRoles: PlatformTeamRole[] = [
        'super_admin',
        'platform_admin',
        'dsp_operations',
        'dsp_account_lead',
        'dsp_support',
        'dsp_finance',
      ];
      if (!validRoles.includes(platformRole)) {
        return res.status(400).json({ error: 'Invalid platform role.' });
      }
      const cleanEmail = String(email).trim().toLowerCase();

      const { data: userProfile } = await db
        .from('user_profiles')
        .select('id, full_name, email, avatar_initials')
        .ilike('email', cleanEmail)
        .maybeSingle();

      if (!userProfile) {
        return res.status(404).json({
          error: `No verified Supabase Auth user found for "${cleanEmail}". Ask the team member to register/verify their account first before granting platform role.`,
        });
      }

      const isAdminRole = platformRole === 'super_admin' || platformRole === 'platform_admin';
      await db
        .from('user_profiles')
        .update({
          is_platform_super_admin: isAdminRole,
          platform_role: isAdminRole ? platformRole : 'dsp_team',
        })
        .eq('id', userProfile.id);

      const { data: record, error } = await db
        .from('platform_team_members')
        .upsert(
          {
            user_id: userProfile.id,
            platform_role: platformRole,
            department: String(department || 'DSP Academy Platform Team'),
            is_active: true,
            granted_by: req.user!.id,
            granted_at: new Date().toISOString(),
            revoked_at: null,
          },
          { onConflict: 'user_id' }
        )
        .select('*')
        .single();
      if (error) return res.status(400).json({ error: error.message });

      await recordAuditLogDb(db, {
        organizationId: null,
        actorUserId: req.user!.id,
        actorName: req.user!.fullName,
        action: 'PLATFORM_TEAM_GRANTED',
        entityType: 'platform_team_members',
        entityId: record.id,
        details: `Granted ${platformRole} to ${cleanEmail}`,
      });
      res.status(201).json(record);
    } catch (err) {
      next(err);
    }
  });

  app.patch('/api/platform-admin/team/:id', requireAuth, requirePlatformAdmin, async (req: AuthedRequest, res, next) => {
    try {
      const db = req.dbClient;
      if (!db) return res.status(503).json({ error: 'Supabase not configured.' });

      const { data: member } = await db
        .from('platform_team_members')
        .select('*')
        .eq('id', req.params.id)
        .maybeSingle();
      if (!member) return res.status(404).json({ error: 'Platform team member not found.' });
      if (member.user_id === req.user!.id && req.body?.isActive === false) {
        return res.status(400).json({ error: 'You cannot deactivate your own active Super Admin session.' });
      }

      const nextActive = typeof req.body?.isActive === 'boolean' ? req.body.isActive : member.is_active;
      const nextRole = req.body?.platformRole || member.platform_role;

      const { data: updated, error } = await db
        .from('platform_team_members')
        .update({
          is_active: nextActive,
          platform_role: nextRole,
          revoked_at: nextActive ? null : new Date().toISOString(),
        })
        .eq('id', member.id)
        .select('*')
        .single();
      if (error) return res.status(400).json({ error: error.message });

      const isAdminRole = nextActive && (nextRole === 'super_admin' || nextRole === 'platform_admin');
      await db
        .from('user_profiles')
        .update({
          is_platform_super_admin: isAdminRole,
          platform_role: isAdminRole ? nextRole : nextActive ? 'dsp_team' : 'customer',
        })
        .eq('id', member.user_id);

      await recordAuditLogDb(db, {
        organizationId: null,
        actorUserId: req.user!.id,
        actorName: req.user!.fullName,
        action: 'PLATFORM_TEAM_STATUS',
        entityType: 'platform_team_members',
        entityId: member.id,
        details: `Updated platform role=${nextRole}, active=${nextActive}`,
      });
      res.json(updated);
    } catch (err) {
      next(err);
    }
  });

  const metaServiceDb =
    options.metaOAuth?.serviceDb !== undefined
      ? options.metaOAuth.serviceDb
      : createVaultServiceRoleClient();

  registerMetaOAuthRoutes(app, {
    ...options.metaOAuth,
    serviceDb: metaServiceDb,
    requireAuth: options.metaOAuth?.requireAuth ?? requireAuth,
    assertOrgAccess: options.metaOAuth?.assertOrgAccess ?? assertOrgAccess,
  });

  const providerServiceDb =
    options.providerConnections?.serviceDb !== undefined
      ? options.providerConnections.serviceDb
      : metaServiceDb;

  registerProviderConnectionRoutes(app, {
    ...options.providerConnections,
    serviceDb: providerServiceDb,
    requireAuth: options.providerConnections?.requireAuth ?? requireAuth,
    assertOrgAccess: options.providerConnections?.assertOrgAccess ?? assertOrgAccess,
  });

  const centralEmailDb =
    options.platformAuth?.supabaseClient !== undefined
      ? options.platformAuth.supabaseClient
      : metaServiceDb;

  registerCentralEmailRoutes(app, {
    serviceDb: centralEmailDb,
    requireAuth,
    assertOrgAccess,
    requirePlatformAdmin,
  });

  registerExternalOAuthRoutes(app, {
    serviceDb: metaServiceDb,
    requireAuth,
    assertOrgAccess,
  });

  registerTikTokIntegrationRoutes(app, {
    serviceDb: metaServiceDb,
    requireAuth,
    assertOrgAccess,
  });

  registerGmailMailboxRoutes(app, {
    serviceDb: metaServiceDb,
    requireAuth,
    assertOrgAccess,
  });

  registerEmailCampaignPlanRoutes(app, {
    serviceDb: metaServiceDb,
    requireAuth,
    assertOrgAccess,
  });

  registerEmailMarketingPlannerRoutes(app, {
    serviceDb: metaServiceDb,
    requireAuth,
    assertOrgAccess,
  });

  registerCrmLeadSegmentRoutes(app, {
    serviceDb: metaServiceDb,
    requireAuth,
    assertOrgAccess,
  });
  registerManualLeadSegmentRoutes(app, { serviceDb: metaServiceDb, requireAuth, assertOrgAccess });

  const metaReportingServiceDb =
    options.metaReporting?.serviceDb !== undefined
      ? options.metaReporting.serviceDb
      : metaServiceDb;

  registerMetaReportingRoutes(app, {
    ...options.metaReporting,
    serviceDb: metaReportingServiceDb,
    requireAuth: options.metaReporting?.requireAuth ?? requireAuth,
    assertOrgAccess: options.metaReporting?.assertOrgAccess ?? assertOrgAccess,
  });

  const paddyServiceDb =
    options.paddy?.serviceDb !== undefined ? options.paddy.serviceDb : metaServiceDb;

  registerPaddyRoutes(app, {
    ...options.paddy,
    serviceDb: paddyServiceDb,
    requireAuth: options.paddy?.requireAuth ?? requireAuth,
    assertOrgAccess: options.paddy?.assertOrgAccess ?? assertOrgAccess,
  });

  registerKnowledgeBaseRoutes(app, {
    serviceDb: supabaseServer,
    requireAuth,
    requirePlatformAdmin,
  });

  const contentStudioDb =
    options.contentStudio?.serviceDb !== undefined ? options.contentStudio.serviceDb : metaServiceDb;

  registerContentStudioRoutes(app, {
    ...options.contentStudio,
    serviceDb: contentStudioDb,
    requireAuth: options.contentStudio?.requireAuth ?? requireAuth,
    assertOrgAccess: options.contentStudio?.assertOrgAccess ?? assertOrgAccess,
  });

  registerAiVideoRoutes(app, {
    serviceDb: metaServiceDb,
    requireAuth,
    assertOrgAccess,
    fetchImpl: fetch,
  });

  const okrServiceDb =
    options.okr?.serviceDb !== undefined ? options.okr.serviceDb : metaServiceDb;

  registerOkrRoutes(app, {
    ...options.okr,
    serviceDb: okrServiceDb,
    authAdminDb: options.okr?.authAdminDb !== undefined ? options.okr.authAdminDb : okrServiceDb,
    requireAuth: options.okr?.requireAuth ?? requireAuth,
    assertOrgAccess: options.okr?.assertOrgAccess ?? assertOrgAccess,
  });

  registerStaffPortalRoutes(app, {
    serviceDb: okrServiceDb,
    requireAuth: options.okr?.requireAuth ?? requireAuth,
    assertOrgAccess: options.okr?.assertOrgAccess ?? assertOrgAccess,
  });

  registerWorkspaceTeamRoutes(app, {
    serviceDb: okrServiceDb,
    requireAuth: options.okr?.requireAuth ?? requireAuth,
    assertOrgAccess: options.okr?.assertOrgAccess ?? assertOrgAccess,
  });

  const automationServiceDb =
    options.automation?.serviceDb !== undefined ? options.automation.serviceDb : metaServiceDb;

  registerAutomationRoutes(app, {
    ...options.automation,
    serviceDb: automationServiceDb,
    requireAuth: options.automation?.requireAuth ?? requireAuth,
    assertOrgAccess: options.automation?.assertOrgAccess ?? assertOrgAccess,
  });

  app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
    console.error('Unhandled API error:', err);
    if (res.headersSent) return;
    res.status(err?.status || 500).json({
      error: err?.message || 'Internal server error.',
    });
  });

  return app;
}

// Keep unused imports referenced cleanly if needed for password helper compatibility
void hashPassword;
void verifyPassword;

async function startServer() {
  const app = createApiApp();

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

  let automationWorkerBusy = false;
  const workerDb = createVaultServiceRoleClient();
  if (workerDb) {
    const timer = setInterval(() => {
      if (automationWorkerBusy) return;
      automationWorkerBusy = true;
      void processDueWorkflowJobs({ db: workerDb, limit: 25 })
        .catch((err: any) => {
          const msg = String(err?.message || err || '');
          if (!msg.includes('does not exist')) {
            console.warn('[automation-worker] cycle warning:', msg);
          }
        })
        .finally(() => {
          automationWorkerBusy = false;
        });
    }, 30_000);
    timer.unref?.();
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`DSP SMART Growth Operating System running on http://0.0.0.0:${PORT}`);
  });
}

const isDirectEntry =
  typeof process.argv[1] === 'string' &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectEntry && !process.env.VERCEL && process.env.NODE_ENV !== 'test') {
  startServer().catch((err) => {
    console.error('Failed to start DSP SMART server:', err);
    process.exit(1);
  });
}
