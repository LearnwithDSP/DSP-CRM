import crypto from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  CampaignBlueprintStatus,
  CampaignSectionKey,
  MetaExecutionCapabilities,
  PaddyAdSetPlan,
  PaddyCampaignBlueprint,
  PaddyCampaignCreative,
  PaddySectionReviewState,
} from '../src/types/dspSmart.ts';
import { normalizeEnvValue } from './dataStore.ts';
import { getMetaAccessToken } from './metaVault.ts';
import { getBrandProfileDb, listBrandAssetsDb, loadAssetBinaryForOrgDb, UUID_REGEX } from './paddyBrandRepo.ts';
import {
  computeCampaignApprovalHash,
  enforceSpecialAdCategoryCompliance,
  getCampaignBlueprintByIdDb,
  recordPaddyApprovalEventDb,
} from './paddyArchitect.ts';
import { buildAndromedaReadinessReport } from './paddyAndromedaEngine.ts';
import { checkMutationAllowedAndQuotaLive, incrementUsageCounterLive } from './trialEngine.ts';
import { recordAuditLogDb } from './supabaseRepo.ts';

function resolveMetaExecutionConfig(): { appSecret: string; graphVersion: string } {
  const appSecret = normalizeEnvValue(process.env.META_APP_SECRET);
  const graphVersion = normalizeEnvValue(process.env.META_GRAPH_API_VERSION) || 'v21.0';
  if (!appSecret) {
    const err: any = new Error('META_APP_SECRET is not configured on the server.');
    err.status = 503;
    throw err;
  }
  if (!/^v\d+\.\d+$/.test(graphVersion)) {
    const err: any = new Error('Invalid META_GRAPH_API_VERSION.');
    err.status = 503;
    throw err;
  }
  return { appSecret, graphVersion };
}

function buildAppSecretProof(accessToken: string, appSecret: string): string {
  return crypto.createHmac('sha256', appSecret).update(accessToken).digest('hex');
}

async function getOrgMetaCredentials(
  serviceDb: SupabaseClient,
  orgId: string
): Promise<{
  connectionId: string;
  adAccountId: string;
  accountLabel: string;
  accessToken: string;
  appSecret: string;
  graphVersion: string;
  proof: string;
}> {
  const { appSecret, graphVersion } = resolveMetaExecutionConfig();

  const { data: conn, error } = await serviceDb
    .from('integration_connections')
    .select('id, status, external_account_id, account_label, token_expires_at')
    .eq('organization_id', orgId)
    .eq('provider_key', 'meta_ads')
    .maybeSingle();

  if (error || !conn) {
    const err: any = new Error(
      'Meta Ads is not connected for this workspace. Connect Meta Ads in Integrations first.'
    );
    err.status = 409;
    throw err;
  }
  const tokenExpired =
    typeof conn.token_expires_at === 'string' &&
    Number.isFinite(Date.parse(conn.token_expires_at)) &&
    Date.parse(conn.token_expires_at) <= Date.now();
  if (conn.status === 'expired' || tokenExpired) {
    if (conn.status !== 'expired') {
      try {
        await serviceDb
          .from('integration_connections')
          .update({
            status: 'expired',
            error_detail: 'Meta authorization expired or was revoked. Reconnect Meta Ads.',
          })
          .eq('id', conn.id)
          .eq('organization_id', orgId);
      } catch {
        // Non-fatal status update failure
      }
    }
    const err: any = new Error(
      'Your Meta Ads authorization has expired. Please reconnect Meta Ads in Integrations.'
    );
    err.status = 409;
    throw err;
  }
  if (conn.status !== 'connected') {
    const err: any = new Error(
      'Meta Ads is not connected for this workspace. Connect Meta Ads in Integrations first.'
    );
    err.status = 409;
    throw err;
  }
  if (!conn.external_account_id || !/^\d{5,30}$/.test(conn.external_account_id)) {
    const err: any = new Error(
      'No Meta ad account is selected for this workspace. Select an ad account in Integrations first.'
    );
    err.status = 409;
    throw err;
  }

  let accessToken: string;
  try {
    accessToken = await getMetaAccessToken(serviceDb, conn.id);
  } catch {
    const err: any = new Error('Meta access token is missing or expired. Reconnect Meta Ads in Integrations.');
    err.status = 409;
    throw err;
  }

  return {
    connectionId: conn.id,
    adAccountId: conn.external_account_id,
    accountLabel: conn.account_label || conn.external_account_id,
    accessToken,
    appSecret,
    graphVersion,
    proof: buildAppSecretProof(accessToken, appSecret),
  };
}

async function callMetaGraphJson<T = any>(
  fetchImpl: typeof fetch,
  url: URL,
  options: { method?: 'GET' | 'POST' | 'DELETE'; body?: URLSearchParams | FormData } = {}
): Promise<{ ok: boolean; status: number; payload: T | null; errorMessage?: string; errorCode?: number }> {
  const response = await fetchImpl(url, {
    method: options.method || 'GET',
    body: options.body,
    signal: AbortSignal.timeout(20000),
  });
  let payload: any = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  const graphError = payload?.error;
  return {
    ok: response.ok && !graphError,
    status: response.status,
    payload,
    errorMessage: graphError?.error_user_msg || graphError?.message || undefined,
    errorCode: typeof graphError?.code === 'number' ? graphError.code : undefined,
  };
}

export async function fetchMetaCapabilitiesForOrg(
  serviceDb: SupabaseClient,
  orgId: string,
  fetchImpl: typeof fetch = fetch
): Promise<MetaExecutionCapabilities> {
  try {
    const creds = await getOrgMetaCredentials(serviceDb, orgId);
    const warnings: string[] = [];

    const actUrl = new URL(`https://graph.facebook.com/${creds.graphVersion}/act_${creds.adAccountId}`);
    actUrl.searchParams.set('fields', 'id,account_id,name,currency,timezone_name,account_status');
    actUrl.searchParams.set('access_token', creds.accessToken);
    actUrl.searchParams.set('appsecret_proof', creds.proof);

    const pixelsUrl = new URL(`https://graph.facebook.com/${creds.graphVersion}/act_${creds.adAccountId}/adspixels`);
    pixelsUrl.searchParams.set('fields', 'id,name,last_fired_time,is_unavailable,creation_time,data_use_setting');
    pixelsUrl.searchParams.set('limit', '25');
    pixelsUrl.searchParams.set('access_token', creds.accessToken);
    pixelsUrl.searchParams.set('appsecret_proof', creds.proof);

    const pagesUrl = new URL(`https://graph.facebook.com/${creds.graphVersion}/me/accounts`);
    pagesUrl.searchParams.set('fields', 'id,name');
    pagesUrl.searchParams.set('limit', '25');
    pagesUrl.searchParams.set('access_token', creds.accessToken);
    pagesUrl.searchParams.set('appsecret_proof', creds.proof);

    const [actRes, pixelsRes, pagesRes] = await Promise.all([
      callMetaGraphJson(fetchImpl, actUrl),
      callMetaGraphJson(fetchImpl, pixelsUrl),
      callMetaGraphJson(fetchImpl, pagesUrl),
    ]);

    if (!actRes.ok) {
      if (actRes.errorCode === 190) {
        await serviceDb
          .from('integration_connections')
          .update({ status: 'expired', error_detail: 'Meta token expired. Reconnect Meta Ads.' })
          .eq('id', creds.connectionId)
          .eq('organization_id', orgId);
      }
      warnings.push(actRes.errorMessage || 'Could not verify Meta ad account details.');
    }
    if (!pixelsRes.ok) {
      warnings.push('No Meta pixels/datasets returned (may require adspixels permission or pixel setup in Meta Business Manager).');
    }
    if (!pagesRes.ok) {
      warnings.push('Facebook Pages could not be listed; provide a valid Page ID manually during review before Meta launch.');
    }

    const mappedPixels = Array.isArray(pixelsRes.payload?.data)
      ? pixelsRes.payload.data.map((p: any) => ({
          id: String(p.id),
          name: String(p.name || p.id),
          lastFiredTime: typeof p.last_fired_time === 'string' ? p.last_fired_time : null,
          isUnavailable: typeof p.is_unavailable === 'boolean' ? p.is_unavailable : undefined,
          creationTime: typeof p.creation_time === 'string' ? p.creation_time : null,
          dataUseSetting: typeof p.data_use_setting === 'string' ? p.data_use_setting : null,
        }))
      : [];

    const capiStatus: MetaExecutionCapabilities['capiStatus'] =
      mappedPixels.length === 0 ? 'not_configured' : 'pixel_only_or_unverified';

    return {
      connected: Boolean(actRes.ok),
      adAccountId: creds.adAccountId,
      adAccountLabel: actRes.payload?.name || creds.accountLabel,
      currency: actRes.payload?.currency || null,
      timezone: actRes.payload?.timezone_name || null,
      pixels: mappedPixels,
      pages: Array.isArray(pagesRes.payload?.data)
        ? pagesRes.payload.data.map((p: any) => ({ id: String(p.id), name: String(p.name || p.id) }))
        : [],
      capiStatus,
      warnings,
    };
  } catch (err: any) {
    return {
      connected: false,
      adAccountId: null,
      adAccountLabel: null,
      currency: null,
      timezone: null,
      pixels: [],
      pages: [],
      capiStatus: 'not_configured',
      warnings: [err?.message || 'Meta Ads not connected for this workspace.'],
    };
  }
}

export async function searchMetaTargetingInterests(
  serviceDb: SupabaseClient,
  orgId: string,
  queries: string[],
  fetchImpl: typeof fetch = fetch
): Promise<Array<{ id?: string; name: string; verifiedWithMeta?: boolean }>> {
  try {
    const creds = await getOrgMetaCredentials(serviceDb, orgId);
    const out: Array<{ id?: string; name: string; verifiedWithMeta?: boolean }> = [];
    for (const q of queries.slice(0, 8)) {
      const url = new URL(`https://graph.facebook.com/${creds.graphVersion}/search`);
      url.searchParams.set('type', 'adinterest');
      url.searchParams.set('q', q);
      url.searchParams.set('limit', '1');
      url.searchParams.set('access_token', creds.accessToken);
      url.searchParams.set('appsecret_proof', creds.proof);
      const res = await callMetaGraphJson<{ data?: Array<{ id?: string; name?: string }> }>(fetchImpl, url);
      const first = res.payload?.data?.[0];
      if (res.ok && first?.id && first?.name) {
        out.push({ id: String(first.id), name: String(first.name), verifiedWithMeta: true });
      } else {
        out.push({ name: q, verifiedWithMeta: false });
      }
    }
    return out;
  } catch {
    return queries.map((q) => ({ name: q, verifiedWithMeta: false }));
  }
}

export async function updateBlueprintSectionDb(params: {
  db: SupabaseClient;
  orgId: string;
  blueprintId: string;
  sectionKey: CampaignSectionKey;
  sectionData?: any;
  reviewStatus?: PaddySectionReviewState['status'];
  note?: string;
  adAccountId?: string | null;
  actor: { id: string; fullName: string };
}): Promise<PaddyCampaignBlueprint> {
  const { db, orgId, blueprintId, sectionKey, sectionData, reviewStatus, note, actor } = params;
  const current = await getCampaignBlueprintByIdDb(db, orgId, blueprintId);
  if (!current) {
    const err: any = new Error('Campaign blueprint not found.');
    err.status = 404;
    throw err;
  }

  let nextAiBlueprint = { ...current.aiBlueprint };
  const nextHumanOverrides = { ...current.humanOverrides };
  let nextTitle = current.title;

  if (sectionData !== undefined) {
    (nextHumanOverrides as any)[sectionKey] = {
      editedBy: actor.fullName,
      editedAt: new Date().toISOString(),
      previousAiValue: (current.aiBlueprint as any)[sectionKey],
      value: sectionData,
    };

    if (sectionKey !== 'creatives') {
      (nextAiBlueprint as any)[sectionKey] = sectionData;
      if (sectionKey === 'overview' && sectionData?.campaignName) {
        nextTitle = String(sectionData.campaignName).trim().slice(0, 180) || nextTitle;
      }
    }
  }

  nextAiBlueprint = enforceSpecialAdCategoryCompliance(
    nextAiBlueprint,
    current.briefInput?.specialAdCategory || 'NONE'
  );

  // Recompute internal DSP SMART Andromeda Readiness & Ad Intelligence Assessment
  try {
    const [brandProfile, assets] = await Promise.all([
      getBrandProfileDb(db, orgId),
      listBrandAssetsDb(db, orgId),
    ]);
    const syntheticCaps: MetaExecutionCapabilities = {
      connected: Boolean(current.adAccountId || params.adAccountId),
      adAccountId: params.adAccountId !== undefined ? params.adAccountId : current.adAccountId,
      adAccountLabel: null,
      currency: nextAiBlueprint.budget?.currency || current.briefInput?.currency || null,
      timezone: null,
      pixels: nextAiBlueprint.conversion?.pixelOrDatasetId
        ? [{ id: nextAiBlueprint.conversion.pixelOrDatasetId, name: 'Selected Pixel' }]
        : [],
      pages: nextAiBlueprint.conversion?.pageId
        ? [{ id: nextAiBlueprint.conversion.pageId, name: 'Selected Page' }]
        : [],
      capiStatus: nextAiBlueprint.conversion?.pixelOrDatasetId ? 'pixel_only_or_unverified' : 'not_configured',
      warnings: [],
    };
    nextAiBlueprint.andromedaReadiness = await buildAndromedaReadinessReport({
      db,
      orgId,
      brief: current.briefInput,
      brandProfile,
      assets,
      aiBlueprint: nextAiBlueprint,
      creatives: current.creatives,
      caps: syntheticCaps,
    });
  } catch {
    // Non-fatal: keep existing readiness snapshot if recompute encounters unavailable auxiliary table
  }

  const nextSectionReviews = {
    ...current.sectionReviews,
    [sectionKey]: {
      status: reviewStatus || (sectionData !== undefined ? 'human_edited' : current.sectionReviews[sectionKey]?.status || 'ai_recommended'),
      note: note ?? current.sectionReviews[sectionKey]?.note,
      updatedBy: actor.fullName,
      updatedAt: new Date().toISOString(),
    },
  };

  const wasApprovedOrLaunchReady = ['approved', 'ready_for_launch'].includes(current.status);
  const modifiedContent = sectionData !== undefined || params.adAccountId !== undefined;
  const shouldInvalidate = wasApprovedOrLaunchReady && modifiedContent;

  const nextStatus: CampaignBlueprintStatus = shouldInvalidate
    ? 'ready_for_review'
    : reviewStatus === 'revision_requested'
    ? 'revision_requested'
    : current.status;

  const { error } = await db
    .from('paddy_campaign_blueprints')
    .update({
      title: nextTitle,
      status: nextStatus,
      ad_account_id: params.adAccountId !== undefined ? params.adAccountId : current.adAccountId,
      ai_blueprint: nextAiBlueprint,
      human_overrides: nextHumanOverrides,
      section_reviews: nextSectionReviews,
      modified_by: UUID_REGEX.test(actor.id) ? actor.id : null,
      ...(shouldInvalidate
        ? {
            approval_hash: null,
            approved_by: null,
            approved_at: null,
            launch_authorized_by: null,
            launch_authorized_at: null,
          }
        : {}),
    })
    .eq('id', blueprintId)
    .eq('organization_id', orgId);

  if (error) throw new Error(error.message || 'Unable to update campaign section.');

  if (shouldInvalidate) {
    await recordPaddyApprovalEventDb(db, {
      organizationId: orgId,
      campaignBlueprintId: blueprintId,
      actorUserId: actor.id,
      actorName: actor.fullName,
      eventType: 'CAMPAIGN_APPROVAL_INVALIDATED',
      details: `${actor.fullName} edited section "${sectionKey}" after approval; prior campaign approval and launch authorization were invalidated.`,
    });
  } else {
    await recordPaddyApprovalEventDb(db, {
      organizationId: orgId,
      campaignBlueprintId: blueprintId,
      actorUserId: actor.id,
      actorName: actor.fullName,
      eventType: 'CAMPAIGN_SECTION_UPDATED',
      details: `${actor.fullName} updated "${sectionKey}" (${nextSectionReviews[sectionKey]?.status}).`,
    });
  }

  return (await getCampaignBlueprintByIdDb(db, orgId, blueprintId))!;
}

export async function approveCampaignBlueprintDb(params: {
  db: SupabaseClient;
  orgId: string;
  blueprintId: string;
  actor: { id: string; fullName: string };
  comment?: string;
}): Promise<PaddyCampaignBlueprint> {
  const { db, orgId, blueprintId, actor, comment } = params;
  const current = await getCampaignBlueprintByIdDb(db, orgId, blueprintId);
  if (!current) {
    const err: any = new Error('Campaign blueprint not found.');
    err.status = 404;
    throw err;
  }

  const selectedCreatives = current.creatives.filter((c) => c.selectedForCampaign);
  if (selectedCreatives.length === 0) {
    const err: any = new Error(
      'Select and approve at least one creative before approving the campaign.'
    );
    err.status = 400;
    throw err;
  }

  const unapprovedSelected = selectedCreatives.filter(
    (c) => !['approved', 'selected_for_campaign'].includes(c.status) || (!c.finalAssetId && !c.baseAssetId)
  );
  if (unapprovedSelected.length > 0) {
    const err: any = new Error(
      `Cannot approve campaign: ${unapprovedSelected.length} selected creative(s) still require image assets and individual human approval.`
    );
    err.status = 400;
    throw err;
  }

  const approvalHash = computeCampaignApprovalHash(current, current.creatives);

  const { error } = await db
    .from('paddy_campaign_blueprints')
    .update({
      status: 'approved',
      approval_hash: approvalHash,
      reviewed_by: UUID_REGEX.test(actor.id) ? actor.id : null,
      approved_by: UUID_REGEX.test(actor.id) ? actor.id : null,
      approved_at: new Date().toISOString(),
    })
    .eq('id', blueprintId)
    .eq('organization_id', orgId);

  if (error) throw new Error(error.message || 'Unable to approve campaign blueprint.');

  await Promise.all([
    recordPaddyApprovalEventDb(db, {
      organizationId: orgId,
      campaignBlueprintId: blueprintId,
      actorUserId: actor.id,
      actorName: actor.fullName,
      eventType: 'CAMPAIGN_APPROVED',
      details: `${actor.fullName} approved campaign "${current.title}" with ${selectedCreatives.length} approved creative(s). Spend remains OFF until final Launch Authorization.${comment ? ` Note: ${comment}` : ''}`,
      metadata: { approvalHash, selectedCreativeIds: selectedCreatives.map((c) => c.id) },
    }),
    recordAuditLogDb(db, {
      organizationId: orgId,
      actorUserId: actor.id,
      actorName: actor.fullName,
      action: 'PADDY_CAMPAIGN_APPROVED',
      entityType: 'paddy_campaign_blueprints',
      entityId: blueprintId,
      details: `Approved "${current.title}" (hash=${approvalHash.slice(0, 12)}).`,
    }),
  ]);

  return (await getCampaignBlueprintByIdDb(db, orgId, blueprintId))!;
}

export async function authorizeCampaignLaunchDb(params: {
  db: SupabaseClient;
  orgId: string;
  blueprintId: string;
  confirmedLaunchIntent: boolean;
  actor: { id: string; fullName: string };
}): Promise<PaddyCampaignBlueprint> {
  const { db, orgId, blueprintId, confirmedLaunchIntent, actor } = params;
  if (!confirmedLaunchIntent) {
    const err: any = new Error(
      'Explicit human launch confirmation is required before authorizing Meta campaign execution.'
    );
    err.status = 400;
    throw err;
  }

  const current = await getCampaignBlueprintByIdDb(db, orgId, blueprintId);
  if (!current) {
    const err: any = new Error('Campaign blueprint not found.');
    err.status = 404;
    throw err;
  }
  if (current.status !== 'approved' && current.status !== 'failed') {
    const err: any = new Error(
      `Campaign must be in "approved" state before launch authorization (current: ${current.status}).`
    );
    err.status = 409;
    throw err;
  }
  if (!current.approvalHash) {
    const err: any = new Error('Campaign approval hash is missing. Re-approve the campaign first.');
    err.status = 409;
    throw err;
  }

  const liveHash = computeCampaignApprovalHash(current, current.creatives);
  if (liveHash !== current.approvalHash) {
    await db
      .from('paddy_campaign_blueprints')
      .update({ status: 'ready_for_review', approval_hash: null, approved_by: null, approved_at: null })
      .eq('id', blueprintId)
      .eq('organization_id', orgId);

    const err: any = new Error(
      'Campaign settings or creatives changed after approval. Campaign approval was reset and must be reviewed again.'
    );
    err.status = 409;
    throw err;
  }

  const idempotencyKey = current.idempotencyKey || `paddy_${blueprintId}_${crypto.randomBytes(6).toString('hex')}`;
  const { error } = await db
    .from('paddy_campaign_blueprints')
    .update({
      status: 'ready_for_launch',
      launch_authorized_by: UUID_REGEX.test(actor.id) ? actor.id : null,
      launch_authorized_at: new Date().toISOString(),
      idempotency_key: idempotencyKey,
    })
    .eq('id', blueprintId)
    .eq('organization_id', orgId);

  if (error) throw new Error(error.message || 'Unable to authorize campaign launch.');

  await recordPaddyApprovalEventDb(db, {
    organizationId: orgId,
    campaignBlueprintId: blueprintId,
    actorUserId: actor.id,
    actorName: actor.fullName,
    eventType: 'CAMPAIGN_LAUNCH_AUTHORIZED',
    details: `${actor.fullName} explicitly authorized Meta campaign execution (idempotency=${idempotencyKey}).`,
  });

  return (await getCampaignBlueprintByIdDb(db, orgId, blueprintId))!;
}

export function buildMetaTargetingJson(
  adSet: PaddyAdSetPlan,
  specialAdCategories: string[],
  options: { includeThreadsFeed?: boolean } = {}
): Record<string, any> {
  const includeThreadsFeed = options.includeThreadsFeed !== false;
  const isSpecial = specialAdCategories.some((c) => c && c !== 'NONE');
  const countries: string[] = [];
  for (const geo of adSet.targeting?.geoLocations || []) {
    const lower = geo.name.toLowerCase();
    if (lower.includes('nigeria') || lower.includes('lagos') || lower.includes('abuja')) {
      if (!countries.includes('NG')) countries.push('NG');
    } else if (lower.includes('ghana') || lower.includes('accra')) {
      if (!countries.includes('GH')) countries.push('GH');
    } else if (lower.includes('kenya') || lower.includes('nairobi')) {
      if (!countries.includes('KE')) countries.push('KE');
    } else if (lower.includes('south africa')) {
      if (!countries.includes('ZA')) countries.push('ZA');
    } else if (lower.includes('united kingdom') || lower.includes('london') || lower.includes('uk')) {
      if (!countries.includes('GB')) countries.push('GB');
    } else if (lower.includes('united states') || lower.includes('usa')) {
      if (!countries.includes('US')) countries.push('US');
    }
  }
  if (countries.length === 0) countries.push('NG');

  const verifiedInterests = (adSet.targeting?.interests || [])
    .filter((i) => i.id && /^\d+$/.test(i.id))
    .map((i) => ({ id: i.id, name: i.name }));

  const targeting: Record<string, any> = {
    geo_locations: { countries },
    age_min: isSpecial ? 18 : Math.max(18, Math.min(65, Number(adSet.targeting?.ageMin || 18))),
    age_max: isSpecial ? 65 : Math.max(18, Math.min(65, Number(adSet.targeting?.ageMax || 65))),
  };

  if (!isSpecial && Array.isArray(adSet.targeting?.genders) && !adSet.targeting.genders.includes('all')) {
    const genderCodes = adSet.targeting.genders
      .map((g) => (g === 'male' ? 1 : g === 'female' ? 2 : 0))
      .filter((c) => c > 0);
    if (genderCodes.length > 0) targeting.genders = genderCodes;
  }

  if (verifiedInterests.length > 0 && !isSpecial) {
    targeting.flexible_spec = [{ interests: verifiedInterests }];
  }

  if (adSet.placementsMode === 'manual') {
    const publisherPlatforms = new Set(adSet.publisherPlatforms || []);
    if (includeThreadsFeed) {
      // Meta requires Instagram Feed to remain selected when Threads Feed is selected.
      publisherPlatforms.add('instagram');
      publisherPlatforms.add('threads');
    } else {
      publisherPlatforms.delete('threads');
    }
    if (publisherPlatforms.size > 0) {
      targeting.publisher_platforms = Array.from(publisherPlatforms);
    }
    if (adSet.facebookPositions?.length) {
      targeting.facebook_positions = adSet.facebookPositions;
    }
    const instagramPositions = new Set(adSet.instagramPositions || []);
    if (includeThreadsFeed) instagramPositions.add('stream');
    if (instagramPositions.size > 0) {
      targeting.instagram_positions = Array.from(instagramPositions);
    }
    if (includeThreadsFeed) {
      targeting.threads_positions = ['threads_stream'];
    }
  }

  if (!isSpecial && adSet.targetingAutomationMode === 'advantage_plus_audience') {
    // In Advantage+ Audience, age/gender should be sent as suggestions, not hard
    // restrictions. Meta requires the corresponding individual_setting flags
    // when age_max / genders are present; otherwise ad-set creation can fail.
    const requestedAgeMin = Math.max(18, Math.min(65, Number(adSet.targeting?.ageMin || 18)));
    const requestedAgeMax = Math.max(18, Math.min(65, Number(adSet.targeting?.ageMax || 65)));
    const hasAgeSuggestion = requestedAgeMin > 18 || requestedAgeMax < 65;
    const hasGenderSuggestion = Array.isArray(adSet.targeting?.genders) &&
      !adSet.targeting.genders.includes('all');

    targeting.targeting_automation = {
      advantage_audience: 1,
      ...(hasAgeSuggestion || hasGenderSuggestion
        ? {
            individual_setting: {
              ...(hasAgeSuggestion ? { age: 1 } : {}),
              ...(hasGenderSuggestion ? { gender: 1 } : {}),
            },
          }
        : {}),
    };
  } else {
    // Explicitly turn Advantage+ Audience off for strict/manual targeting and
    // special-ad-category campaigns rather than letting Meta apply its default.
    targeting.targeting_automation = { advantage_audience: 0 };
  }

  return targeting;
}

export function normalizeMetaDestinationUrl(value: unknown): string {
  const raw = typeof value === 'string' ? value.trim() : '';
  let destination: URL;
  try {
    destination = new URL(raw);
  } catch {
    throw new Error('Add a valid HTTPS destination URL in the campaign brief or Brand Profile before publishing to Meta.');
  }
  if (
    destination.protocol !== 'https:' ||
    !destination.hostname ||
    destination.username ||
    destination.password
  ) {
    throw new Error('Meta campaigns require a valid HTTPS destination URL without embedded credentials.');
  }
  return destination.toString();
}

export async function publishApprovedCampaignToMetaDb(params: {
  serviceDb: SupabaseClient;
  orgId: string;
  blueprintId: string;
  activateImmediately?: boolean;
  actor: { id: string; fullName: string };
  fetchImpl?: typeof fetch;
}): Promise<PaddyCampaignBlueprint> {
  const { serviceDb, orgId, blueprintId, activateImmediately = false, actor, fetchImpl = fetch } = params;

  const gate = await checkMutationAllowedAndQuotaLive(serviceDb, orgId, 'campaigns', 1);
  if (!gate.allowed) {
    const err: any = new Error(gate.reason || 'Campaign quota or trial lock reached.');
    err.status = gate.statusCode || 403;
    err.upgradeRequired = true;
    err.upgradePrompt = gate.upgradePrompt;
    throw err;
  }

  const current = await getCampaignBlueprintByIdDb(serviceDb, orgId, blueprintId);
  if (!current) {
    const err: any = new Error('Campaign blueprint not found.');
    err.status = 404;
    throw err;
  }

  if (current.status === 'live' || current.status === 'publishing') {
    const err: any = new Error(
      `Duplicate launch blocked: campaign is already ${current.status}.`
    );
    err.status = 409;
    throw err;
  }
  if (current.status !== 'ready_for_launch' || !current.launchAuthorizedBy) {
    const err: any = new Error(
      'Campaign requires explicit human approval AND separate launch authorization before Meta execution.'
    );
    err.status = 409;
    throw err;
  }

  const currentHash = computeCampaignApprovalHash(current, current.creatives);
  if (!current.approvalHash || currentHash !== current.approvalHash) {
    await serviceDb
      .from('paddy_campaign_blueprints')
      .update({
        status: 'ready_for_review',
        approval_hash: null,
        approved_by: null,
        approved_at: null,
        launch_authorized_by: null,
        launch_authorized_at: null,
      })
      .eq('id', blueprintId)
      .eq('organization_id', orgId);

    const err: any = new Error(
      'Approved campaign config or creatives changed after authorization. Execution aborted; re-approval required.'
    );
    err.status = 409;
    throw err;
  }

  const approvedCreatives: PaddyCampaignCreative[] = current.creatives.filter(
    (c) =>
      c.selectedForCampaign &&
      (c.status === 'approved' || c.status === 'selected_for_campaign') &&
      Boolean(c.finalAssetId || c.baseAssetId)
  );
  if (approvedCreatives.length === 0) {
    const err: any = new Error(
      'Execution blocked: no approved campaign creatives with real image assets are selected.'
    );
    err.status = 400;
    throw err;
  }

  const creds = await getOrgMetaCredentials(serviceDb, orgId);
  if (current.adAccountId && current.adAccountId !== creds.adAccountId) {
    const err: any = new Error(
      `Ad account mismatch: campaign blueprint targets ${current.adAccountId}, but workspace active Meta ad account is ${creds.adAccountId}.`
    );
    err.status = 409;
    throw err;
  }

  const pageId = current.aiBlueprint.conversion?.pageId?.trim() || '';
  if (!pageId) {
    const err: any = new Error(
      'A verified Facebook Page ID is required in Conversion & Tracking before creating Meta Ad Creatives.'
    );
    err.status = 400;
    throw err;
  }

  // Never fall back to a DSP SMART placeholder URL; campaigns must use the advertiser's verified destination.
  const campaignDestinationUrl = normalizeMetaDestinationUrl(current.briefInput.destinationUrl);

  // Resume a safely-paused partial attempt instead of creating duplicate Meta objects.
  const previousMetaIds = current.metaIds || {};
  const metaIds: {
    campaignId?: string;
    adSetIds: string[];
    creativeIds: string[];
    adIds: string[];
    imageHashes: Record<string, string>;
  } = {
    campaignId: previousMetaIds.campaignId,
    adSetIds: previousMetaIds.adSetIds || [],
    creativeIds: previousMetaIds.creativeIds || [],
    adIds: previousMetaIds.adIds || [],
    imageHashes: previousMetaIds.imageHashes || {},
  };

  // Check before acquiring the 'publishing' lock so blocked retries never leave the blueprint stuck.
  if (metaIds.adSetIds.length > 0 || metaIds.creativeIds.length > 0 || metaIds.adIds.length > 0) {
    const err: any = new Error(
      'A previous Meta attempt already created ad sets or ads. Automatic retry is blocked to prevent duplicates; inspect the paused Meta objects before retrying.'
    );
    err.status = 409;
    throw err;
  }

  // Mark publishing lock to prevent concurrent duplicate execution
  const { data: lockRow } = await serviceDb
    .from('paddy_campaign_blueprints')
    .update({ status: 'publishing' })
    .eq('id', blueprintId)
    .eq('organization_id', orgId)
    .eq('status', 'ready_for_launch')
    .select('id')
    .maybeSingle();

  if (!lockRow) {
    const err: any = new Error('Concurrent launch request rejected; campaign is already publishing.');
    err.status = 409;
    throw err;
  }

  const steps: Array<{ step: string; status: 'ok' | 'failed' | 'rolled_back'; detail: string }> = [];

  const isCboCampaign =
    current.aiBlueprint.budget?.budgetLevel === 'CBO' &&
    Number(current.aiBlueprint.budget?.dailyBudgetAmount || 0) > 0;

  try {
    // 1. Reuse an existing paused campaign from a previous partial attempt; otherwise create one PAUSED.
    if (!metaIds.campaignId) {
    const campaignUrl = new URL(
      `https://graph.facebook.com/${creds.graphVersion}/act_${creds.adAccountId}/campaigns`
    );
    const campBody = new URLSearchParams();
    campBody.set('access_token', creds.accessToken);
    campBody.set('appsecret_proof', creds.proof);
    campBody.set('name', current.aiBlueprint.overview?.campaignName || current.title);
    campBody.set('objective', current.aiBlueprint.overview?.metaObjective || 'OUTCOME_LEADS');
    campBody.set('status', 'PAUSED');
    if (isCboCampaign) {
      campBody.set(
        'daily_budget',
        String(Math.max(100, Math.round(Number(current.aiBlueprint.budget.dailyBudgetAmount) * 100)))
      );
      campBody.set('bid_strategy', current.aiBlueprint.budget?.bidStrategy || 'LOWEST_COST_WITHOUT_CAP');
    }
    campBody.set(
      'special_ad_categories',
      JSON.stringify(
        current.aiBlueprint.overview?.specialAdCategories?.length
          ? current.aiBlueprint.overview.specialAdCategories
          : ['NONE']
      )
    );

    const campRes = await callMetaGraphJson<{ id?: string }>(fetchImpl, campaignUrl, {
      method: 'POST',
      body: campBody,
    });
    if (!campRes.ok || !campRes.payload?.id) {
      const err: any = new Error(campRes.errorMessage || 'Meta rejected Campaign creation.');
      err.metaErrorCode = campRes.errorCode;
      throw err;
    }
    metaIds.campaignId = String(campRes.payload.id);
    steps.push({ step: 'create_campaign_paused', status: 'ok', detail: `Campaign ${metaIds.campaignId} created PAUSED.` });
    } else {
      steps.push({ step: 'reuse_campaign_paused', status: 'ok', detail: `Reusing existing partial campaign ${metaIds.campaignId}; it will remain PAUSED.` });
    }

    // 2. Upload ONLY approved selected creative assets to Meta adimages
    for (const cr of approvedCreatives) {
      const targetAssetId = cr.finalAssetId || cr.baseAssetId;
      if (!targetAssetId) {
        throw new Error(`Approved creative "${cr.conceptName}" has no stored asset ID.`);
      }
      const loaded = await loadAssetBinaryForOrgDb(serviceDb, orgId, targetAssetId);
      if (!loaded) {
        throw new Error(`Approved asset ${targetAssetId} could not be loaded for workspace.`);
      }

      let hash = metaIds.imageHashes[cr.id];
      if (!hash) {
        const imgUrl = new URL(
          `https://graph.facebook.com/${creds.graphVersion}/act_${creds.adAccountId}/adimages`
        );
        const form = new FormData();
        form.append('access_token', creds.accessToken);
        form.append('appsecret_proof', creds.proof);
        form.append(
          'filename',
          new Blob([new Uint8Array(loaded.buffer)], { type: loaded.asset.mimeType }),
          loaded.asset.fileName
        );

        const imgRes = await callMetaGraphJson<{ images?: Record<string, { hash?: string }> }>(
          fetchImpl,
          imgUrl,
          { method: 'POST', body: form }
        );
        const firstImg = imgRes.payload?.images ? Object.values(imgRes.payload.images)[0] : undefined;
        if (!imgRes.ok || !firstImg?.hash) {
          const err: any = new Error(imgRes.errorMessage || `Meta rejected image upload for "${cr.conceptName}".`);
          err.metaErrorCode = imgRes.errorCode;
          throw err;
        }
        hash = firstImg.hash;
        metaIds.imageHashes[cr.id] = hash;
      } else {
        steps.push({ step: `reuse_image_${cr.conceptKey}`, status: 'ok', detail: 'Reusing previously uploaded Meta image hash.' });
      }
      await serviceDb
        .from('paddy_campaign_creatives')
        .update({ meta_image_hash: hash })
        .eq('id', cr.id)
        .eq('organization_id', orgId);

      steps.push({ step: `upload_image_${cr.conceptKey}`, status: 'ok', detail: `Uploaded hash ${hash}.` });
    }

    // 3. Create Ad Sets (PAUSED)
    const adSetsPlan =
      current.aiBlueprint.audiences?.adSets?.length > 0
        ? current.aiBlueprint.audiences.adSets
        : [
            {
              key: 'adset_default',
              name: `${current.title} — Primary Ad Set`,
              funnelRole: 'Prospecting',
              budgetSharePercent: 100,
              dailyBudgetAmount: current.aiBlueprint.budget?.dailyBudgetAmount || 10000,
              optimizationGoal: 'LINK_CLICKS',
              billingEvent: 'IMPRESSIONS' as const,
              bidStrategy: 'LOWEST_COST_WITHOUT_CAP',
              conversionEvent: 'LEAD',
              placementsMode: 'advantage_plus' as const,
              publisherPlatforms: ['facebook', 'instagram'] as Array<'facebook' | 'instagram'>,
              facebookPositions: [],
              instagramPositions: [],
              targeting: {
                geoLocations: [{ type: 'country' as const, name: current.briefInput.targetLocation || 'Nigeria' }],
                ageMin: 21,
                ageMax: 55,
                genders: ['all' as const],
                languages: ['English'],
                interests: [],
                behaviors: [],
                demographics: [],
                customAudiencesNote: '',
                lookalikeNote: '',
                exclusions: [],
                broadVsDetailedRationale: '',
                specialAdCategoryComplianceNote: '',
              },
            },
          ];

    for (const adSet of adSetsPlan) {
      const adSetUrl = new URL(
        `https://graph.facebook.com/${creds.graphVersion}/act_${creds.adAccountId}/adsets`
      );
      const body = new URLSearchParams();
      body.set('access_token', creds.accessToken);
      body.set('appsecret_proof', creds.proof);
      body.set('campaign_id', metaIds.campaignId);
      body.set('name', adSet.name);
      body.set('status', 'PAUSED');
      body.set('billing_event', adSet.billingEvent || 'IMPRESSIONS');
      // Website lead campaigns use OFFSITE_CONVERSIONS; LEAD_GENERATION is for Meta-native lead flows.
      const isWebsiteLeadCampaign =
        current.aiBlueprint.overview?.metaObjective === 'OUTCOME_LEADS' &&
        (current.aiBlueprint.conversion?.conversionLocation || '').toUpperCase() === 'WEBSITE' &&
        Boolean(current.aiBlueprint.conversion?.pixelOrDatasetId);
      const optimizationGoal = isWebsiteLeadCampaign
        ? 'OFFSITE_CONVERSIONS'
        : (adSet.optimizationGoal || 'LINK_CLICKS');
      body.set('optimization_goal', optimizationGoal);
      if (!isCboCampaign) {
        body.set('bid_strategy', adSet.bidStrategy || 'LOWEST_COST_WITHOUT_CAP');
        body.set('daily_budget', String(Math.max(100, Math.round(Number(adSet.dailyBudgetAmount || 5000) * 100))));
      }
      body.set(
        'targeting',
        JSON.stringify(
          buildMetaTargetingJson(
            {
              ...adSet,
              placementsMode: current.aiBlueprint.placements?.mode || adSet.placementsMode,
            },
            current.aiBlueprint.overview?.specialAdCategories || [],
            { includeThreadsFeed: current.aiBlueprint.placements?.includeThreadsFeed !== false }
          )
        )
      );
      if (current.aiBlueprint.conversion?.pixelOrDatasetId) {
        body.set(
          'promoted_object',
          JSON.stringify({
            pixel_id: current.aiBlueprint.conversion.pixelOrDatasetId,
            custom_event_type: current.aiBlueprint.conversion.conversionEvent || 'LEAD',
          })
        );
      }

      const adSetRes = await callMetaGraphJson<{ id?: string }>(fetchImpl, adSetUrl, {
        method: 'POST',
        body,
      });
      if (!adSetRes.ok || !adSetRes.payload?.id) {
        const err: any = new Error(adSetRes.errorMessage || `Meta rejected Ad Set "${adSet.name}".`);
        err.metaErrorCode = adSetRes.errorCode;
        throw err;
      }
      metaIds.adSetIds.push(String(adSetRes.payload.id));
      steps.push({ step: `create_adset_${adSet.key}`, status: 'ok', detail: `Ad Set ${adSetRes.payload.id} created PAUSED.` });
    }

    // 4. Create Ad Creatives & Ads (PAUSED) linked across first Ad Set
    const targetAdSetId = metaIds.adSetIds[0];
    for (const cr of approvedCreatives) {
      const creativeUrl = new URL(
        `https://graph.facebook.com/${creds.graphVersion}/act_${creds.adAccountId}/adcreatives`
      );
      const destination = campaignDestinationUrl;
      const utmUrl = (() => {
        try {
          const u = new URL(destination);
          u.searchParams.set('utm_source', current.aiBlueprint.tracking?.utmSource || 'meta');
          u.searchParams.set('utm_medium', current.aiBlueprint.tracking?.utmMedium || 'paid_social');
          u.searchParams.set('utm_campaign', current.aiBlueprint.tracking?.utmCampaign || current.id.slice(0, 8));
          u.searchParams.set('utm_content', cr.conceptKey);
          return u.toString();
        } catch {
          return destination;
        }
      })();

      const storySpec = {
        page_id: pageId,
        link_data: {
          image_hash: metaIds.imageHashes[cr.id],
          link: utmUrl,
          message: cr.primaryText,
          name: cr.headline,
          description: cr.description,
          call_to_action: {
            type: cr.ctaType || 'LEARN_MORE',
            value: { link: utmUrl },
          },
        },
      };

      const crBody = new URLSearchParams();
      crBody.set('access_token', creds.accessToken);
      crBody.set('appsecret_proof', creds.proof);
      crBody.set('name', `${cr.conceptName} v${cr.versionNumber}`);
      crBody.set('object_story_spec', JSON.stringify(storySpec));
      if (current.aiBlueprint.placements?.advantagePlusCreativeEnhancements) {
        crBody.set(
          'degrees_of_freedom_spec',
          JSON.stringify({
            creative_features_spec: {
              standard_enhancements: { enroll_status: 'OPT_IN' },
            },
          })
        );
      }

      const crRes = await callMetaGraphJson<{ id?: string }>(fetchImpl, creativeUrl, {
        method: 'POST',
        body: crBody,
      });
      if (!crRes.ok || !crRes.payload?.id) {
        const err: any = new Error(crRes.errorMessage || `Meta rejected Ad Creative "${cr.conceptName}".`);
        err.metaErrorCode = crRes.errorCode;
        throw err;
      }
      const metaCreativeId = String(crRes.payload.id);
      metaIds.creativeIds.push(metaCreativeId);

      const adUrl = new URL(
        `https://graph.facebook.com/${creds.graphVersion}/act_${creds.adAccountId}/ads`
      );
      const adBody = new URLSearchParams();
      adBody.set('access_token', creds.accessToken);
      adBody.set('appsecret_proof', creds.proof);
      adBody.set('name', `${cr.conceptName} Ad`);
      adBody.set('adset_id', targetAdSetId);
      adBody.set('creative', JSON.stringify({ creative_id: metaCreativeId }));
      adBody.set('status', 'PAUSED');

      const adRes = await callMetaGraphJson<{ id?: string }>(fetchImpl, adUrl, {
        method: 'POST',
        body: adBody,
      });
      if (!adRes.ok || !adRes.payload?.id) {
        const err: any = new Error(adRes.errorMessage || `Meta rejected Ad creation for "${cr.conceptName}".`);
        err.metaErrorCode = adRes.errorCode;
        throw err;
      }
      const metaAdId = String(adRes.payload.id);
      metaIds.adIds.push(metaAdId);

      await serviceDb
        .from('paddy_campaign_creatives')
        .update({
          meta_creative_id: metaCreativeId,
          meta_ad_id: metaAdId,
          status: 'published',
        })
        .eq('id', cr.id)
        .eq('organization_id', orgId);

      steps.push({ step: `create_ad_${cr.conceptKey}`, status: 'ok', detail: `Ad ${metaAdId} created PAUSED.` });
    }

    // 5. Activate the complete delivery tree only after all objects exist.
    // Meta will not deliver an ACTIVE campaign while its ad sets or ads remain PAUSED.
    let finalCampaignStatus: CampaignBlueprintStatus = 'paused';
    if (activateImmediately) {
      const activateMetaObject = async (objectId: string, step: string) => {
        const actUrl = new URL(`https://graph.facebook.com/${creds.graphVersion}/${objectId}`);
        const actBody = new URLSearchParams();
        actBody.set('access_token', creds.accessToken);
        actBody.set('appsecret_proof', creds.proof);
        actBody.set('status', 'ACTIVE');
        const actRes = await callMetaGraphJson(fetchImpl, actUrl, { method: 'POST', body: actBody });
        if (!actRes.ok) {
          const err: any = new Error(actRes.errorMessage || `Meta could not activate ${step} ${objectId}.`);
          err.metaErrorCode = actRes.errorCode;
          throw err;
        }
        steps.push({ step: `activate_${step}_${objectId}`, status: 'ok', detail: `${step} ${objectId} set ACTIVE.` });
      };
      for (const adSetId of metaIds.adSetIds) await activateMetaObject(adSetId, 'adset');
      for (const adId of metaIds.adIds) await activateMetaObject(adId, 'ad');
      await activateMetaObject(metaIds.campaignId, 'campaign');
      finalCampaignStatus = 'live';
    }

    // Record linked row in ad_campaigns so DSP SMART reporting & dashboard stay synced
    const { data: adCampRow } = await serviceDb
      .from('ad_campaigns')
      .insert({
        organization_id: orgId,
        platform: 'meta_ads',
        campaign_name: current.aiBlueprint.overview?.campaignName || current.title,
        objective: current.aiBlueprint.overview?.metaObjective || 'OUTCOME_LEADS',
        daily_budget_minor: Math.round((current.aiBlueprint.budget?.dailyBudgetAmount || 0) * 100),
        reported_spend_minor: 0,
        currency: current.aiBlueprint.budget?.currency || 'NGN',
        tracked_conversions: 0,
        status: finalCampaignStatus === 'live' ? 'active' : 'paused',
        approved_by: current.approvedBy,
        approved_at: current.approvedAt,
        created_by: UUID_REGEX.test(actor.id) ? actor.id : null,
      })
      .select('id')
      .maybeSingle();

    await serviceDb
      .from('paddy_campaign_blueprints')
      .update({
        status: finalCampaignStatus,
        linked_ad_campaign_id: adCampRow?.id || current.linkedAdCampaignId,
        meta_ids: metaIds,
        launch_result: {
          status: finalCampaignStatus,
          message:
            finalCampaignStatus === 'live'
              ? 'Published and activated on Meta Ads.'
              : 'Published safely to Meta Ads in PAUSED state.',
          launchedAt: new Date().toISOString(),
          activatedAt: finalCampaignStatus === 'live' ? new Date().toISOString() : undefined,
          steps,
        },
      })
      .eq('id', blueprintId)
      .eq('organization_id', orgId);

    await Promise.all([
      incrementUsageCounterLive(serviceDb, orgId, { campaigns: 1 }),
      recordPaddyApprovalEventDb(serviceDb, {
        organizationId: orgId,
        campaignBlueprintId: blueprintId,
        actorUserId: actor.id,
        actorName: actor.fullName,
        eventType: finalCampaignStatus === 'live' ? 'META_CAMPAIGN_LIVE' : 'META_CAMPAIGN_PUBLISHED_PAUSED',
        details: `Created Meta campaign ${metaIds.campaignId} (${metaIds.adSetIds.length} ad sets, ${metaIds.adIds.length} ads) as ${finalCampaignStatus.toUpperCase()}.`,
        metadata: { metaIds },
      }),
      recordAuditLogDb(serviceDb, {
        organizationId: orgId,
        actorUserId: actor.id,
        actorName: actor.fullName,
        action: 'META_CAMPAIGN_PUBLISHED',
        entityType: 'paddy_campaign_blueprints',
        entityId: blueprintId,
        details: `Meta Campaign ID ${metaIds.campaignId} (${finalCampaignStatus}).`,
      }),
    ]);

    return (await getCampaignBlueprintByIdDb(serviceDb, orgId, blueprintId))!;
  } catch (err: any) {
    // Safety guard: roll back every created object, not only the parent campaign.
    // A partially activated ad set or ad can still deliver if left ACTIVE.
    for (const objectId of [...metaIds.adIds, ...metaIds.adSetIds, ...(metaIds.campaignId ? [metaIds.campaignId] : [])]) {
      try {
        const pauseUrl = new URL(`https://graph.facebook.com/${creds.graphVersion}/${objectId}`);
        const pauseBody = new URLSearchParams();
        pauseBody.set('access_token', creds.accessToken);
        pauseBody.set('appsecret_proof', creds.proof);
        pauseBody.set('status', 'PAUSED');
        const pauseRes = await callMetaGraphJson(fetchImpl, pauseUrl, { method: 'POST', body: pauseBody });
        steps.push({
          step: objectId === metaIds.campaignId ? 'safety_pause_rollback' : `safety_pause_rollback_${objectId}`,
          status: pauseRes.ok ? 'rolled_back' : 'failed',
          detail: pauseRes.ok
            ? `Ensured Meta object ${objectId} remains PAUSED.`
            : pauseRes.errorMessage || `Could not pause Meta object ${objectId}.`,
        });
      } catch (pauseError: any) {
        steps.push({ step: `safety_pause_rollback_${objectId}`, status: 'failed', detail: pauseError?.message || 'Rollback request failed.' });
      }
    }

    const sanitizeError = (raw: unknown): string => {
      let msg = typeof raw === 'string' && raw.trim() ? raw : 'Meta campaign execution failed.';
      for (const secret of [creds.accessToken, creds.appSecret, creds.proof]) {
        if (secret) msg = msg.split(secret).join('[REDACTED]');
      }
      return msg.slice(0, 500);
    };
    const safeErrorMessage = sanitizeError(err?.message);

    if (err?.metaErrorCode === 190) {
      try {
        await serviceDb
          .from('integration_connections')
          .update({
            status: 'expired',
            error_detail: 'Meta authorization expired or was revoked. Reconnect Meta Ads.',
          })
          .eq('id', creds.connectionId)
          .eq('organization_id', orgId);
      } catch {
        // Non-fatal status update failure
      }
    }

    steps.push({
      step: 'execution_error',
      status: 'failed',
      detail: safeErrorMessage,
    });

    await serviceDb
      .from('paddy_campaign_blueprints')
      .update({
        status: 'failed',
        meta_ids: metaIds,
        launch_result: {
          status: 'failed',
          message: safeErrorMessage,
          launchedAt: new Date().toISOString(),
          steps,
        },
      })
      .eq('id', blueprintId)
      .eq('organization_id', orgId);

    await recordPaddyApprovalEventDb(serviceDb, {
      organizationId: orgId,
      campaignBlueprintId: blueprintId,
      actorUserId: actor.id,
      actorName: actor.fullName,
      eventType: 'META_CAMPAIGN_LAUNCH_FAILED',
      details: safeErrorMessage,
      metadata: { metaIds, steps },
    });

    const outErr: any = new Error(safeErrorMessage);
    outErr.status = 502;
    throw outErr;
  }
}
