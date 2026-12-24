import crypto from 'node:crypto';
import sharp from 'sharp';
import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  BrandAssetRole,
  BrandCreativeAsset,
  BrandCreativeMemory,
  CreativeApprovalStatus,
  OrganizationBrandProfile,
  PaddyCreativeSpec,
} from '../src/types/dspSmart.ts';
import { incrementUsageCounterLive, checkMutationAllowedAndQuotaLive } from './trialEngine.ts';
import { recordAuditLogDb } from './supabaseRepo.ts';
import { deleteR2Object, getR2Object, isR2Configured, putR2Object, R2_STORAGE_BUCKET, R2StorageError } from './r2Storage.ts';
import { scanUploadedBuffer } from './malwareScanner.ts';

export const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const PADDY_ASSET_BUCKET = 'paddy-brand-assets';

export const MAX_IMAGE_BYTES = 10 * 1024 * 1024; // 10 MB
export const MAX_VIDEO_BYTES = 25 * 1024 * 1024; // 25 MB

export const ALLOWED_ASSET_ROLES: ReadonlySet<BrandAssetRole> = new Set([
  'product_photo',
  'service_photo',
  'staff_photo',
  'testimonial_photo',
  'spokesperson_photo',
  'logo_primary',
  'logo_secondary',
  'marketing_example',
  'reference_design',
  'packaging',
  'location_photo',
  'video',
  'ai_generated',
  'composited_final',
  'supporting_media',
]);

export const ALLOWED_IMAGE_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
]);

export const ALLOWED_VIDEO_MIME_TYPES = new Set([
  'video/mp4',
  'video/quicktime',
  'video/webm',
]);

export function resolveTrustedActiveWorkspaceOrgId(
  req: any,
  missingMessage = 'Select a valid workspace.'
): { orgId: string; error?: string } {
  if (
    req.body &&
    typeof req.body === 'object' &&
    Object.prototype.hasOwnProperty.call(req.body, 'organizationId') &&
    req.body.organizationId !== undefined
  ) {
    return {
      orgId: '',
      error: 'Workspace organizationId must come from active workspace context, not the request body.',
    };
  }
  if (req.organizationId !== undefined && typeof req.organizationId !== 'string') {
    return { orgId: '', error: 'Invalid workspace context.' };
  }
  if (
    req.headers?.['x-organization-id'] !== undefined &&
    typeof req.headers['x-organization-id'] !== 'string'
  ) {
    return { orgId: '', error: 'Invalid workspace header.' };
  }
  if (req.query?.organizationId !== undefined && typeof req.query.organizationId !== 'string') {
    return { orgId: '', error: 'Invalid workspace query parameter.' };
  }

  const hasCtx = req.organizationId !== undefined;
  const hasHeader = req.headers?.['x-organization-id'] !== undefined;
  const ctxOrg = hasCtx ? req.organizationId.trim() : '';
  const headerOrg = hasHeader ? req.headers['x-organization-id'].trim() : '';

  if (hasCtx && !ctxOrg) return { orgId: '', error: missingMessage };
  if (hasHeader && !headerOrg) return { orgId: '', error: missingMessage };
  if (ctxOrg && headerOrg && ctxOrg.toLowerCase() !== headerOrg.toLowerCase()) {
    return { orgId: '', error: 'Workspace context mismatch.' };
  }

  const activeOrg = ctxOrg || headerOrg;
  if (!activeOrg || activeOrg === 'all' || activeOrg === 'org-dsp' || !UUID_REGEX.test(activeOrg)) {
    return { orgId: '', error: missingMessage };
  }

  if (req.query?.organizationId !== undefined) {
    const queryOrg = req.query.organizationId.trim();
    if (!queryOrg || queryOrg.toLowerCase() !== activeOrg.toLowerCase()) {
      return { orgId: '', error: 'Workspace context mismatch.' };
    }
  }

  return { orgId: activeOrg };
}

export interface ValidatedMediaPayload {
  buffer: Buffer;
  mimeType: string;
  extension: string;
  isVideo: boolean;
  width: number | null;
  height: number | null;
  aspectRatio: string | null;
}

export function detectMagicMimeType(buffer: Buffer): string | null {
  if (buffer.length < 12) return null;

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) return 'image/png';

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }

  // WebP: RIFF .... WEBP
  if (
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) return 'image/webp';

  // ISO Base Media File Format / QuickTime: a bounded ftyp file-type atom.
  if (buffer.subarray(4, 8).toString('ascii') === 'ftyp') {
    const atomSize = buffer.readUInt32BE(0);
    const brand = buffer.subarray(8, 12).toString('ascii');
    const supportedBrands = new Set([
      'isom', 'iso2', 'iso3', 'iso4', 'iso5', 'iso6', 'mp41', 'mp42',
      'avc1', 'M4V ', 'dash', '3gp4', '3gp5', '3gp6', 'MSNV', 'qt  ',
    ]);
    if (atomSize < 16 || !supportedBrands.has(brand)) return null;
    return brand === 'qt  ' ? 'video/quicktime' : 'video/mp4';
  }

  // WebM must be an EBML document that declares the WebM DocType.
  if (
    buffer[0] === 0x1a &&
    buffer[1] === 0x45 &&
    buffer[2] === 0xdf &&
    buffer[3] === 0xa3 &&
    buffer.subarray(0, Math.min(buffer.length, 512)).includes(Buffer.from('webm', 'ascii'))
  ) return 'video/webm';

  return null;
}

export function computeAspectRatioLabel(width: number | null, height: number | null): string | null {
  if (!width || !height || width <= 0 || height <= 0) return null;
  const ratio = width / height;
  if (Math.abs(ratio - 1) < 0.08) return '1:1';
  if (Math.abs(ratio - 0.8) < 0.08) return '4:5';
  if (Math.abs(ratio - 9 / 16) < 0.08) return '9:16';
  if (Math.abs(ratio - 1.91) < 0.14) return '1.91:1';
  if (Math.abs(ratio - 16 / 9) < 0.1) return '16:9';
  return `${width}:${height}`;
}

export function extractImageDimensions(
  buffer: Buffer,
  mimeType: string
): { width: number | null; height: number | null } {
  try {
    if (mimeType === 'image/png' && buffer.length >= 24) {
      const width = buffer.readUInt32BE(16);
      const height = buffer.readUInt32BE(20);
      return { width: width > 0 ? width : null, height: height > 0 ? height : null };
    }

    if (mimeType === 'image/jpeg') {
      let offset = 2;
      while (offset + 9 < buffer.length) {
        if (buffer[offset] !== 0xff) {
          offset += 1;
          continue;
        }
        const marker = buffer[offset + 1];
        if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
          const height = buffer.readUInt16BE(offset + 5);
          const width = buffer.readUInt16BE(offset + 7);
          return { width: width > 0 ? width : null, height: height > 0 ? height : null };
        }
        if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7)) {
          offset += 2;
        } else {
          const segLen = buffer.readUInt16BE(offset + 2);
          if (segLen < 2) break;
          offset += 2 + segLen;
        }
      }
    }

    if (mimeType === 'image/webp' && buffer.length >= 30) {
      const chunk = buffer.subarray(12, 16).toString('ascii');
      if (chunk === 'VP8 ' && buffer.length >= 30) {
        const width = buffer.readUInt16LE(26) & 0x3fff;
        const height = buffer.readUInt16LE(28) & 0x3fff;
        return { width: width > 0 ? width : null, height: height > 0 ? height : null };
      }
      if (chunk === 'VP8L' && buffer.length >= 25) {
        const b1 = buffer[21];
        const b2 = buffer[22];
        const b3 = buffer[23];
        const b4 = buffer[24];
        const width = 1 + (((b2 & 0x3f) << 8) | b1);
        const height = 1 + (((b4 & 0x0f) << 10) | (b3 << 2) | ((b2 & 0xc0) >> 6));
        return { width: width > 0 ? width : null, height: height > 0 ? height : null };
      }
      if (chunk === 'VP8X' && buffer.length >= 30) {
        const width = 1 + (buffer[24] | (buffer[25] << 8) | (buffer[26] << 16));
        const height = 1 + (buffer[27] | (buffer[28] << 8) | (buffer[29] << 16));
        return { width: width > 0 ? width : null, height: height > 0 ? height : null };
      }
    }
  } catch {
    return { width: null, height: null };
  }
  return { width: null, height: null };
}

export function parseDataUrlOrBase64(input: string): { declaredMime: string | null; buffer: Buffer } {
  const trimmed = input.trim();
  const dataUrlMatch = /^data:([a-zA-Z0-9/+.-]+);base64,([A-Za-z0-9+/=\s]+)$/.exec(trimmed);
  if (dataUrlMatch) {
    const declaredMime = dataUrlMatch[1].toLowerCase();
    const buffer = Buffer.from(dataUrlMatch[2].replace(/\s+/g, ''), 'base64');
    return { declaredMime, buffer };
  }
  const cleanB64 = trimmed.replace(/\s+/g, '');
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(cleanB64)) {
    throw new Error('Invalid base64 image or video payload.');
  }
  return { declaredMime: null, buffer: Buffer.from(cleanB64, 'base64') };
}

export function validateUploadedAssetBuffer(
  rawDataBase64: string,
  declaredMimeHint?: string
): ValidatedMediaPayload {
  if (!rawDataBase64 || typeof rawDataBase64 !== 'string') {
    throw new Error('Asset file payload is required.');
  }
  const { declaredMime, buffer } = parseDataUrlOrBase64(rawDataBase64);
  if (buffer.length === 0) {
    throw new Error('Uploaded file is empty.');
  }

  const magicMime = detectMagicMimeType(buffer);
  if (!magicMime) {
    throw new Error(
      'Unsupported or unsafe file format. Allowed formats: PNG, JPEG, WebP images (up to 10MB) or MP4/MOV/WebM videos (up to 25MB).'
    );
  }

  const normalizedDeclared = (declaredMime || declaredMimeHint || '').toLowerCase().trim();
  if (
    normalizedDeclared &&
    normalizedDeclared !== magicMime &&
    !(normalizedDeclared === 'image/jpg' && magicMime === 'image/jpeg')
  ) {
    throw new Error(`File signature (${magicMime}) does not match declared MIME type (${normalizedDeclared}).`);
  }

  const isVideo = ALLOWED_VIDEO_MIME_TYPES.has(magicMime);
  const isImage = ALLOWED_IMAGE_MIME_TYPES.has(magicMime);
  if (!isImage && !isVideo) {
    throw new Error(`Unsupported media type: ${magicMime}.`);
  }

  const maxLimit = isVideo ? MAX_VIDEO_BYTES : MAX_IMAGE_BYTES;
  if (buffer.length > maxLimit) {
    throw new Error(
      isVideo
        ? 'Video exceeds maximum size limit of 25 MB.'
        : 'Image exceeds maximum size limit of 10 MB.'
    );
  }

  const extMap: Record<string, string> = {
    'image/png': 'png',
    'image/jpeg': 'jpg',
    'image/webp': 'webp',
    'video/mp4': 'mp4',
    'video/quicktime': 'mov',
    'video/webm': 'webm',
  };

  const dims = isImage ? extractImageDimensions(buffer, magicMime) : { width: null, height: null };
  return {
    buffer,
    mimeType: magicMime,
    extension: extMap[magicMime] || 'bin',
    isVideo,
    width: dims.width,
    height: dims.height,
    aspectRatio: computeAspectRatioLabel(dims.width, dims.height),
  };
}

export function sanitizeFileName(rawName: string, ext: string): string {
  const base = (rawName || `asset.${ext}`)
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 80);
  if (!base) return `asset.${ext}`;
  return base.toLowerCase().endsWith(`.${ext}`) ? base : `${base}.${ext}`;
}

export function mapBrandProfileRow(row: any, orgFallback?: { name?: string; industry?: string; website?: string }): OrganizationBrandProfile {
  return {
    organizationId: row.organization_id,
    businessName: row.business_name || orgFallback?.name || '',
    industry: row.industry || orgFallback?.industry || '',
    description: row.description || '',
    website: row.website || orgFallback?.website || '',
    productsServices: Array.isArray(row.products_services) ? row.products_services : [],
    locationsServiceAreas: Array.isArray(row.locations_service_areas) ? row.locations_service_areas : [],
    usps: Array.isArray(row.usps) ? row.usps : [],
    competitiveAdvantages: Array.isArray(row.competitive_advantages) ? row.competitive_advantages : [],
    targetCustomers: row.target_customers || '',
    brandPositioning: row.brand_positioning || '',
    businessObjectives: Array.isArray(row.business_objectives) ? row.business_objectives : [],
    primaryLogoAssetId: row.primary_logo_asset_id || null,
    secondaryLogoAssetId: row.secondary_logo_asset_id || null,
    brandColors: row.brand_colors && typeof row.brand_colors === 'object'
      ? {
          primary: row.brand_colors.primary || '#16834b',
          secondary: row.brand_colors.secondary || '#15221b',
          accent: row.brand_colors.accent || '#42c67b',
          background: row.brand_colors.background || '#ffffff',
          text: row.brand_colors.text || '#15221b',
        }
      : {
          primary: '#16834b',
          secondary: '#15221b',
          accent: '#42c67b',
          background: '#ffffff',
          text: '#15221b',
        },
    brandTypography: row.brand_typography && typeof row.brand_typography === 'object'
      ? {
          headingFont: row.brand_typography.headingFont || 'Plus Jakarta Sans',
          bodyFont: row.brand_typography.bodyFont || 'DM Sans',
          styleNotes: row.brand_typography.styleNotes || '',
        }
      : {
          headingFont: 'Plus Jakarta Sans',
          bodyFont: 'DM Sans',
          styleNotes: '',
        },
    brandGuidelines: row.brand_guidelines || '',
    toneOfVoice: row.tone_of_voice || '',
    visualPreferences: row.visual_preferences || '',
    photographyPreferences: row.photography_preferences || '',
    prohibitedStyles: Array.isArray(row.prohibited_styles) ? row.prohibited_styles : [],
    verifiedFacts: row.verified_facts && typeof row.verified_facts === 'object' ? row.verified_facts : {},
    creativeMemory: row.creative_memory && typeof row.creative_memory === 'object'
      ? {
          preferredHooks: Array.isArray(row.creative_memory.preferredHooks) ? row.creative_memory.preferredHooks : [],
          preferredLayouts: Array.isArray(row.creative_memory.preferredLayouts) ? row.creative_memory.preferredLayouts : [],
          approvedNotes: Array.isArray(row.creative_memory.approvedNotes) ? row.creative_memory.approvedNotes : [],
          rejectedPatterns: Array.isArray(row.creative_memory.rejectedPatterns) ? row.creative_memory.rejectedPatterns : [],
          updatedAt: row.creative_memory.updatedAt || null,
        }
      : {
          preferredHooks: [],
          preferredLayouts: [],
          approvedNotes: [],
          rejectedPatterns: [],
          updatedAt: null,
        },
    approvedBy: row.approved_by || null,
    approvedAt: row.approved_at || null,
    updatedAt: row.updated_at || row.created_at || new Date().toISOString(),
  };
}

export function mapBrandAssetRow(row: any): BrandCreativeAsset {
  return {
    id: row.id,
    organizationId: row.organization_id,
    campaignBlueprintId: row.campaign_blueprint_id || null,
    creativeId: row.creative_id || null,
    assetRole: row.asset_role,
    category: row.category || 'general',
    tags: Array.isArray(row.tags) ? row.tags : [],
    title: row.title,
    fileName: row.file_name,
    mimeType: row.mime_type,
    fileSizeBytes: Number(row.file_size_bytes || 0),
    width: row.width !== null && row.width !== undefined ? Number(row.width) : null,
    height: row.height !== null && row.height !== undefined ? Number(row.height) : null,
    aspectRatio: row.aspect_ratio || null,
    // Preserve the logical storage provider marker: external publishers such as
    // Instagram need it to choose R2 signing instead of the legacy Supabase bucket.
    storageBucket: row.storage_bucket || null,
    storagePath: row.storage_path,
    fileUrl: `/api/paddy/assets/${row.id}/file`,
    generationPrompt: row.generation_prompt || null,
    creativeSpec: row.creative_spec || null,
    referenceAssetIds: Array.isArray(row.reference_asset_ids) ? row.reference_asset_ids : [],
    generationProvider: row.generation_provider || null,
    generationModel: row.generation_model || null,
    parentAssetId: row.parent_asset_id || null,
    versionNumber: Number(row.version_number || 1),
    approvalStatus: row.approval_status || 'draft',
    reviewNotes: row.review_notes || null,
    approvedBy: row.approved_by || null,
    approvedAt: row.approved_at || null,
    createdBy: row.created_by || null,
    createdAt: row.created_at || new Date().toISOString(),
    updatedAt: row.updated_at || row.created_at || new Date().toISOString(),
  };
}

export async function getBrandProfileDb(
  db: SupabaseClient,
  orgId: string
): Promise<OrganizationBrandProfile> {
  const [profileRes, orgRes] = await Promise.all([
    db
      .from('organization_brand_profiles')
      .select('*')
      .eq('organization_id', orgId)
      .maybeSingle(),
    db
      .from('organizations')
      .select('id, name, industry, website')
      .eq('id', orgId)
      .maybeSingle(),
  ]);

  const orgFallback: { name?: string; industry?: string; website?: string } =
    (orgRes.data as { name?: string; industry?: string; website?: string } | null) || {};
  if (profileRes.data) {
    return mapBrandProfileRow(profileRes.data, orgFallback);
  }

  return mapBrandProfileRow(
    {
      organization_id: orgId,
      business_name: orgFallback.name || '',
      industry: orgFallback.industry || '',
      website: orgFallback.website || '',
    },
    orgFallback
  );
}

export async function upsertBrandProfileDb(
  db: SupabaseClient,
  orgId: string,
  payload: Partial<OrganizationBrandProfile>,
  actor: { id: string; fullName: string }
): Promise<OrganizationBrandProfile> {
  const current = await getBrandProfileDb(db, orgId);

  const row = {
    organization_id: orgId,
    business_name: String(payload.businessName ?? current.businessName).trim().slice(0, 200),
    industry: String(payload.industry ?? current.industry).trim().slice(0, 140),
    description: String(payload.description ?? current.description).trim().slice(0, 4000),
    website: String(payload.website ?? current.website).trim().slice(0, 300),
    products_services: Array.isArray(payload.productsServices) ? payload.productsServices : current.productsServices,
    locations_service_areas: Array.isArray(payload.locationsServiceAreas)
      ? payload.locationsServiceAreas.map((s) => String(s).trim()).filter(Boolean)
      : current.locationsServiceAreas,
    usps: Array.isArray(payload.usps) ? payload.usps.map((s) => String(s).trim()).filter(Boolean) : current.usps,
    competitive_advantages: Array.isArray(payload.competitiveAdvantages)
      ? payload.competitiveAdvantages.map((s) => String(s).trim()).filter(Boolean)
      : current.competitiveAdvantages,
    target_customers: String(payload.targetCustomers ?? current.targetCustomers).trim().slice(0, 2500),
    brand_positioning: String(payload.brandPositioning ?? current.brandPositioning).trim().slice(0, 2500),
    business_objectives: Array.isArray(payload.businessObjectives)
      ? payload.businessObjectives.map((s) => String(s).trim()).filter(Boolean)
      : current.businessObjectives,
    primary_logo_asset_id:
      payload.primaryLogoAssetId !== undefined
        ? payload.primaryLogoAssetId && UUID_REGEX.test(payload.primaryLogoAssetId)
          ? payload.primaryLogoAssetId
          : null
        : current.primaryLogoAssetId,
    secondary_logo_asset_id:
      payload.secondaryLogoAssetId !== undefined
        ? payload.secondaryLogoAssetId && UUID_REGEX.test(payload.secondaryLogoAssetId)
          ? payload.secondaryLogoAssetId
          : null
        : current.secondaryLogoAssetId,
    brand_colors: payload.brandColors ? { ...current.brandColors, ...payload.brandColors } : current.brandColors,
    brand_typography: payload.brandTypography
      ? { ...current.brandTypography, ...payload.brandTypography }
      : current.brandTypography,
    brand_guidelines: String(payload.brandGuidelines ?? current.brandGuidelines).trim().slice(0, 5000),
    tone_of_voice: String(payload.toneOfVoice ?? current.toneOfVoice).trim().slice(0, 1000),
    visual_preferences: String(payload.visualPreferences ?? current.visualPreferences).trim().slice(0, 2000),
    photography_preferences: String(payload.photographyPreferences ?? current.photographyPreferences).trim().slice(0, 2000),
    prohibited_styles: Array.isArray(payload.prohibitedStyles)
      ? payload.prohibitedStyles.map((s) => String(s).trim()).filter(Boolean)
      : current.prohibitedStyles,
    verified_facts: payload.verifiedFacts ?? current.verifiedFacts,
    creative_memory: payload.creativeMemory ?? current.creativeMemory,
    approved_by: actor.id,
    approved_at: new Date().toISOString(),
  };

  const { data, error } = await db
    .from('organization_brand_profiles')
    .upsert(row, { onConflict: 'organization_id' })
    .select('*')
    .single();
  if (error || !data) {
    throw new Error(error?.message || 'Unable to save brand identity profile.');
  }

  await recordAuditLogDb(db, {
    organizationId: orgId,
    actorUserId: actor.id,
    actorName: actor.fullName,
    action: 'BRAND_PROFILE_UPDATED',
    entityType: 'organization_brand_profiles',
    entityId: orgId,
    details: `Updated Paddy brand identity profile for ${row.business_name || orgId}.`,
  });

  return mapBrandProfileRow(data);
}

export async function appendCreativeMemoryDb(
  db: SupabaseClient,
  orgId: string,
  update: Partial<BrandCreativeMemory>,
  actor: { id: string; fullName: string }
): Promise<OrganizationBrandProfile> {
  const current = await getBrandProfileDb(db, orgId);
  const mergeUnique = (prev: string[], next?: string[]) =>
    Array.from(new Set([...(prev || []), ...(next || []).map((s) => s.trim()).filter(Boolean)])).slice(0, 30);

  const nextMemory: BrandCreativeMemory = {
    preferredHooks: mergeUnique(current.creativeMemory.preferredHooks, update.preferredHooks),
    preferredLayouts: mergeUnique(current.creativeMemory.preferredLayouts, update.preferredLayouts),
    approvedNotes: mergeUnique(current.creativeMemory.approvedNotes, update.approvedNotes),
    rejectedPatterns: mergeUnique(current.creativeMemory.rejectedPatterns, update.rejectedPatterns),
    updatedAt: new Date().toISOString(),
  };

  return upsertBrandProfileDb(db, orgId, { creativeMemory: nextMemory }, actor);
}

export async function listBrandAssetsDb(
  db: SupabaseClient,
  orgId: string,
  filters: {
    role?: string;
    campaignBlueprintId?: string;
    creativeId?: string;
  } = {}
): Promise<BrandCreativeAsset[]> {
  let query = db
    .from('brand_creative_assets')
    .select(
      'id, organization_id, campaign_blueprint_id, creative_id, asset_role, category, tags, title, file_name, mime_type, file_size_bytes, width, height, aspect_ratio, storage_bucket, storage_path, generation_prompt, creative_spec, reference_asset_ids, generation_provider, generation_model, parent_asset_id, version_number, approval_status, review_notes, approved_by, approved_at, created_by, created_at, updated_at'
    )
    .eq('organization_id', orgId)
    .order('created_at', { ascending: false })
    .limit(200);

  if (filters.role && ALLOWED_ASSET_ROLES.has(filters.role as BrandAssetRole)) {
    query = query.eq('asset_role', filters.role);
  }
  if (filters.campaignBlueprintId && UUID_REGEX.test(filters.campaignBlueprintId)) {
    query = query.eq('campaign_blueprint_id', filters.campaignBlueprintId);
  }
  if (filters.creativeId && UUID_REGEX.test(filters.creativeId)) {
    query = query.eq('creative_id', filters.creativeId);
  }

  const { data, error } = await query;
  if (error) throw new Error(error.message || 'Unable to load brand asset library.');
  return (data || []).map(mapBrandAssetRow);
}

export interface SaveAssetInput {
  organizationId: string;
  actor: { id: string; fullName: string };
  title: string;
  assetRole: BrandAssetRole;
  category?: string;
  tags?: string[];
  fileName?: string;
  mimeTypeHint?: string;
  dataBase64: string;
  campaignBlueprintId?: string | null;
  creativeId?: string | null;
  generationPrompt?: string | null;
  creativeSpec?: PaddyCreativeSpec | null;
  referenceAssetIds?: string[];
  generationProvider?: string | null;
  generationModel?: string | null;
  parentAssetId?: string | null;
  versionNumber?: number;
  approvalStatus?: CreativeApprovalStatus;
  skipQuotaCheck?: boolean;
}

export async function storeBrandAssetDb(
  db: SupabaseClient,
  input: SaveAssetInput
): Promise<BrandCreativeAsset> {
  if (!ALLOWED_ASSET_ROLES.has(input.assetRole)) {
    throw new Error(`Invalid asset role "${input.assetRole}".`);
  }

  let validated = validateUploadedAssetBuffer(input.dataBase64, input.mimeTypeHint);
  // Decode and re-encode every accepted image. This rejects malformed/polyglot
  // image payloads, strips metadata and active ancillary chunks, and stores only WebP.
  if (!validated.isVideo) {
    try {
      const image = sharp(validated.buffer, { failOn: 'error', limitInputPixels: 40_000_000 });
      const metadata = await image.metadata();
      if (!metadata.width || !metadata.height || !metadata.format || !['png', 'jpeg', 'webp'].includes(metadata.format)) {
        throw new Error('Unsupported image encoding.');
      }
      const webpBuffer = await image.rotate().webp({ quality: 82, effort: 5 }).toBuffer();
      if (!webpBuffer.length || detectMagicMimeType(webpBuffer) !== 'image/webp') {
        throw new Error('Image could not be safely converted to WebP.');
      }
      const dimensions = await sharp(webpBuffer).metadata();
      validated = {
        buffer: webpBuffer,
        mimeType: 'image/webp',
        extension: 'webp',
        isVideo: false,
        width: dimensions.width || null,
        height: dimensions.height || null,
        aspectRatio: computeAspectRatioLabel(dimensions.width || null, dimensions.height || null),
      };
    } catch (error: any) {
      throw new Error(error?.message?.includes('safely') ? error.message : 'Image rejected: file is corrupt, malformed, or not a safe supported image.');
    }
  }
  // Scan the exact normalized bytes that will be stored. The scanner is optional
  // during rollout, but MALWARE_SCAN_REQUIRED=true makes any unavailable or
  // non-clean verdict block the upload.
  await scanUploadedBuffer(validated.buffer, validated.mimeType);
  const sizeMb = Math.max(0.1, Number((validated.buffer.length / (1024 * 1024)).toFixed(2)));

  if (!input.skipQuotaCheck) {
    const gate = await checkMutationAllowedAndQuotaLive(db, input.organizationId, 'storage_mb', sizeMb);
    if (!gate.allowed) {
      const err: any = new Error(gate.reason || 'Storage quota exceeded.');
      err.status = gate.statusCode || 403;
      err.upgradeRequired = true;
      err.upgradePrompt = gate.upgradePrompt;
      throw err;
    }
  }

  const assetId = crypto.randomUUID();
  const safeName = sanitizeFileName(input.fileName || input.title || 'asset', validated.extension);
  const storagePath = `${input.organizationId}/${input.assetRole}/${assetId}_${safeName}`;

  // Prefer the configured private S3-compatible object storage provider. When it
  // explicitly denies a write (403 / AccessDenied) or is not configured, use the
  // existing private Supabase bucket as a recovery path so Content Studio uploads
  // and AI creatives remain usable. Other storage failures are surfaced instead
  // of silently masking network/signing issues.
  let storageBucket = R2_STORAGE_BUCKET;
  let storageSaved = false;
  if (isR2Configured()) {
    try {
      await putR2Object(storagePath, validated.buffer, validated.mimeType);
      storageSaved = true;
      console.info('[brand-assets.store] Media stored in configured object storage', JSON.stringify({
        storageProvider: 's3-compatible',
        mimeType: validated.mimeType,
        sizeBytes: validated.buffer.length,
      }));
    } catch (r2Error: any) {
      const accessDenied = r2Error instanceof R2StorageError &&
        (r2Error.providerCode === 'AccessDenied' || r2Error.httpStatusCode === 403 || r2Error.status === 403);
      if (!accessDenied) throw r2Error;
      console.warn('[brand-assets.store] Object storage denied an upload; retrying via private Supabase Storage.', JSON.stringify({
        providerCode: r2Error.providerCode || null,
        httpStatusCode: r2Error.httpStatusCode || r2Error.status || null,
      }));
      storageBucket = PADDY_ASSET_BUCKET;
    }
  } else {
    storageBucket = PADDY_ASSET_BUCKET;
  }

  if (!storageSaved) {
    const storageApi = (db as any).storage;
    if (!storageApi || typeof storageApi.from !== 'function') {
      const err: any = new Error('Primary media storage is unavailable and private Supabase Storage cannot be reached. Your post draft is safe.');
      err.status = 503;
      err.code = 'MEDIA_STORAGE_UNAVAILABLE';
      err.errorCategory = 'storage';
      err.stage = 'media_storage_fallback';
      err.retryable = true;
      throw err;
    }
    const { error: storageError } = await storageApi.from(PADDY_ASSET_BUCKET).upload(
      storagePath,
      validated.buffer,
      { contentType: validated.mimeType, upsert: false, cacheControl: '3600' }
    );
    if (storageError) {
      console.error('[brand-assets.store] Private Supabase Storage fallback failed', JSON.stringify({
        errorName: String(storageError.name || 'StorageError').slice(0, 80),
        errorStatus: Number(storageError.statusCode || storageError.status || 0) || null,
        errorMessage: String(storageError.message || 'Storage upload failed').slice(0, 240),
      }));
      const err: any = new Error('Media upload could not be completed by the primary or recovery storage provider. Please retry or contact support.');
      err.status = 503;
      err.code = 'MEDIA_STORAGE_UNAVAILABLE';
      err.errorCategory = 'storage';
      err.stage = 'media_storage_fallback';
      err.retryable = true;
      throw err;
    }
    console.info('[brand-assets.store] Media stored in private Supabase Storage fallback', JSON.stringify({
      storageProvider: 'supabase-private-storage',
      mimeType: validated.mimeType,
      sizeBytes: validated.buffer.length,
    }));
  }

  const insertPayload = {
    id: assetId,
    organization_id: input.organizationId,
    campaign_blueprint_id:
      input.campaignBlueprintId && UUID_REGEX.test(input.campaignBlueprintId)
        ? input.campaignBlueprintId
        : null,
    creative_id: input.creativeId && UUID_REGEX.test(input.creativeId) ? input.creativeId : null,
    asset_role: input.assetRole,
    category: String(input.category || 'general').trim().slice(0, 60),
    tags: Array.isArray(input.tags) ? input.tags.map((t) => String(t).trim()).filter(Boolean).slice(0, 20) : [],
    title: String(input.title || safeName).trim().slice(0, 180),
    file_name: safeName,
    mime_type: validated.mimeType,
    file_size_bytes: validated.buffer.length,
    width: validated.width,
    height: validated.height,
    aspect_ratio: validated.aspectRatio,
    storage_bucket: storageBucket,
    storage_path: storagePath,
    binary_data_base64: null,
    generation_prompt: input.generationPrompt || null,
    creative_spec: input.creativeSpec || null,
    reference_asset_ids: Array.isArray(input.referenceAssetIds)
      ? input.referenceAssetIds.filter((id) => UUID_REGEX.test(id))
      : [],
    generation_provider: input.generationProvider || null,
    generation_model: input.generationModel || null,
    parent_asset_id: input.parentAssetId && UUID_REGEX.test(input.parentAssetId) ? input.parentAssetId : null,
    version_number: Math.max(1, Number(input.versionNumber || 1)),
    approval_status: input.approvalStatus || 'draft',
    created_by: UUID_REGEX.test(input.actor.id) ? input.actor.id : null,
  };

  const { data, error } = await db
    .from('brand_creative_assets')
    .insert(insertPayload)
    .select(
      'id, organization_id, campaign_blueprint_id, creative_id, asset_role, category, tags, title, file_name, mime_type, file_size_bytes, width, height, aspect_ratio, storage_bucket, storage_path, generation_prompt, creative_spec, reference_asset_ids, generation_provider, generation_model, parent_asset_id, version_number, approval_status, review_notes, approved_by, approved_at, created_by, created_at, updated_at'
    )
    .single();
  if (error || !data) {
    // Best-effort cleanup in whichever private storage provider accepted the upload.
    if (storageBucket === R2_STORAGE_BUCKET) {
      await deleteR2Object(storagePath).catch(() => {});
    } else {
      await (db as any).storage?.from(storageBucket).remove([storagePath]).catch(() => {});
    }
    console.error('[brand-assets.store] Supabase asset-record insert failed', JSON.stringify({
      operation: 'insert_brand_creative_assets',
      errorCode: String(error?.code || '').slice(0, 80) || null,
      errorMessage: String(error?.message || 'No asset row returned').slice(0, 300),
      httpStatus: Number.isFinite(Number((error as any)?.status)) ? Number((error as any).status) : null,
    }));
    const dbErr: any = new Error(error?.message || 'Unable to store brand asset record.');
    dbErr.status = 500;
    dbErr.stage = 'asset_record_insert';
    dbErr.errorCategory = 'server';
    dbErr.retryable = true;
    throw dbErr;
  }

  await incrementUsageCounterLive(db, input.organizationId, { storageMb: sizeMb });
  await recordAuditLogDb(db, {
    organizationId: input.organizationId,
    actorUserId: input.actor.id,
    actorName: input.actor.fullName,
    action: 'BRAND_ASSET_STORED',
    entityType: 'brand_creative_assets',
    entityId: data.id,
    details: `Stored ${input.assetRole} asset "${insertPayload.title}" (${validated.mimeType}, ${validated.buffer.length} bytes).`,
  });

  return mapBrandAssetRow(data);
}

export async function loadAssetBinaryForOrgDb(
  db: SupabaseClient,
  orgId: string,
  assetId: string
): Promise<{ asset: BrandCreativeAsset; buffer: Buffer } | null> {
  if (!UUID_REGEX.test(assetId)) return null;

  const { data: row, error } = await db
    .from('brand_creative_assets')
    .select('*')
    .eq('id', assetId)
    .eq('organization_id', orgId)
    .maybeSingle();

  if (error || !row) return null;

  let buffer: Buffer | null = null;
  if (typeof row.binary_data_base64 === 'string' && row.binary_data_base64) {
    buffer = Buffer.from(row.binary_data_base64, 'base64');
  } else if (row.storage_bucket === R2_STORAGE_BUCKET) {
    try { buffer = await getR2Object(row.storage_path); } catch { buffer = null; }
  } else if ((db as any).storage && typeof (db as any).storage.from === 'function') {
    // Legacy Supabase Storage asset compatibility.
    const { data: blobData, error: dlErr } = await (db as any).storage
      .from(row.storage_bucket || PADDY_ASSET_BUCKET)
      .download(row.storage_path);
    if (!dlErr && blobData) buffer = Buffer.from(await blobData.arrayBuffer());
  }

  if (!buffer || buffer.length === 0) return null;
  return { asset: mapBrandAssetRow(row), buffer };
}

export async function loadMultipleReferenceAssetsForOrgDb(
  db: SupabaseClient,
  orgId: string,
  assetIds: string[]
): Promise<Array<{ asset: BrandCreativeAsset; buffer: Buffer }>> {
  const uniqueIds = Array.from(new Set(assetIds.filter((id) => UUID_REGEX.test(id)))).slice(0, 6);
  const results: Array<{ asset: BrandCreativeAsset; buffer: Buffer }> = [];
  for (const id of uniqueIds) {
    const loaded = await loadAssetBinaryForOrgDb(db, orgId, id);
    if (loaded && ALLOWED_IMAGE_MIME_TYPES.has(loaded.asset.mimeType)) {
      results.push(loaded);
    }
  }
  return results;
}

export async function deleteBrandAssetDb(
  db: SupabaseClient,
  orgId: string,
  assetId: string,
  actor: { id: string; fullName: string }
): Promise<boolean> {
  if (!UUID_REGEX.test(assetId)) return false;

  const { data: existing } = await db
    .from('brand_creative_assets')
    .select('id, organization_id, title, storage_bucket, storage_path')
    .eq('id', assetId)
    .eq('organization_id', orgId)
    .maybeSingle();

  if (!existing) return false;

  if (existing.storage_bucket === R2_STORAGE_BUCKET) {
    await deleteR2Object(existing.storage_path).catch(() => {});
  } else if ((db as any).storage && typeof (db as any).storage.from === 'function') {
    await (db as any).storage.from(existing.storage_bucket || PADDY_ASSET_BUCKET)
      .remove([existing.storage_path]).catch(() => {});
  }

  const { error } = await db
    .from('brand_creative_assets')
    .delete()
    .eq('id', assetId)
    .eq('organization_id', orgId);

  if (error) throw new Error(error.message || 'Unable to delete asset.');

  await recordAuditLogDb(db, {
    organizationId: orgId,
    actorUserId: actor.id,
    actorName: actor.fullName,
    action: 'BRAND_ASSET_DELETED',
    entityType: 'brand_creative_assets',
    entityId: assetId,
    details: `Deleted brand asset "${existing.title}".`,
  });

  return true;
}
