import React, { useCallback, useEffect, useState } from 'react';
import {
  BookOpen,
  ImagePlus,
  Trash2,
  Save,
  Plus,
  Palette,
  Sparkles,
  CheckCircle2,
  AlertCircle,
} from 'lucide-react';
import { useApp } from '../../contexts/AppContext';
import { apiRequest } from '../../services/apiClient';
import { StatusLabel, EmptyState } from '../../components/ui/DataPrimitives';
import { AuthenticatedAssetImage } from './AuthenticatedAssetImage';
import type {
  BrandAssetRole,
  BrandCreativeAsset,
  BrandProductService,
  OrganizationBrandProfile,
} from '../../types/dspSmart';

const ASSET_ROLE_OPTIONS: Array<{ value: BrandAssetRole; label: string }> = [
  { value: 'product_photo', label: 'Product photo' },
  { value: 'service_photo', label: 'Service photo' },
  { value: 'logo_primary', label: 'Primary logo' },
  { value: 'logo_secondary', label: 'Secondary / light logo' },
  { value: 'staff_photo', label: 'Staff / doctor / team photo' },
  { value: 'spokesperson_photo', label: 'Spokesperson photo' },
  { value: 'testimonial_photo', label: 'Customer / testimonial photo' },
  { value: 'packaging', label: 'Packaging shot' },
  { value: 'location_photo', label: 'Clinic / storefront / office' },
  { value: 'marketing_example', label: 'Past high-performing ad' },
  { value: 'reference_design', label: 'Reference style / moodboard' },
  { value: 'video', label: 'Video clip (MP4/MOV)' },
  { value: 'supporting_media', label: 'Supporting media' },
];

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error('Failed to read file.'));
    };
    reader.onerror = () => reject(new Error('Failed to read file.'));
    reader.readAsDataURL(file);
  });
}

export const BrandKnowledgeAndAssetsPanel: React.FC<{
  onAssetsUpdated?: (assets: BrandCreativeAsset[]) => void;
  onProfileUpdated?: (profile: OrganizationBrandProfile) => void;
}> = ({ onAssetsUpdated, onProfileUpdated }) => {
  const { activeOrgId, activeOrganization, hasPermission, showToast } = useApp();
  const [subView, setSubView] = useState<'knowledge' | 'assets'>('knowledge');
  const [loading, setLoading] = useState(false);
  const [savingProfile, setSavingProfile] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  const [profile, setProfile] = useState<OrganizationBrandProfile | null>(null);
  const [assets, setAssets] = useState<BrandCreativeAsset[]>([]);
  const [roleFilter, setRoleFilter] = useState<string>('all');

  // Text helpers for comma/line separated lists
  const [locationsText, setLocationsText] = useState('');
  const [uspsText, setUspsText] = useState('');
  const [advantagesText, setAdvantagesText] = useState('');
  const [objectivesText, setObjectivesText] = useState('');
  const [prohibitedText, setProhibitedText] = useState('');

  // Upload form
  const [uploadTitle, setUploadTitle] = useState('');
  const [uploadRole, setUploadRole] = useState<BrandAssetRole>('product_photo');
  const [uploadTags, setUploadTags] = useState('');
  const [uploadFile, setUploadFile] = useState<File | null>(null);

  const canWrite = hasPermission('ads.write') || hasPermission('org.manage');
  const isValidWorkspace = Boolean(activeOrgId && UUID_REGEX.test(activeOrgId));

  const loadData = useCallback(async () => {
    if (!isValidWorkspace) return;
    setLoading(true);
    setErrMsg(null);
    try {
      const [p, aRes] = await Promise.all([
        apiRequest<OrganizationBrandProfile>('/api/paddy/brand-profile', {
          headers: { 'X-Organization-Id': activeOrgId },
        }),
        apiRequest<{ assets: BrandCreativeAsset[] }>('/api/paddy/assets', {
          headers: { 'X-Organization-Id': activeOrgId },
        }),
      ]);
      setProfile(p);
      setLocationsText(p.locationsServiceAreas.join('\n'));
      setUspsText(p.usps.join('\n'));
      setAdvantagesText(p.competitiveAdvantages.join('\n'));
      setObjectivesText(p.businessObjectives.join('\n'));
      setProhibitedText(p.prohibitedStyles.join(', '));
      setAssets(aRes.assets || []);
      onProfileUpdated?.(p);
      onAssetsUpdated?.(aRes.assets || []);
    } catch (err: any) {
      setErrMsg(err?.message || 'Unable to load brand profile & asset library.');
    } finally {
      setLoading(false);
    }
  }, [activeOrgId, isValidWorkspace, onAssetsUpdated, onProfileUpdated]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  if (!isValidWorkspace) {
    return (
      <EmptyState
        title="Select a client or agency workspace"
        description="Brand knowledge and creative assets are strictly isolated per workspace. Switch out of All Workspaces to manage this organization's Paddy knowledge and media library."
      />
    );
  }

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile) return;
    setSavingProfile(true);
    setErrMsg(null);
    try {
      const splitLines = (txt: string) =>
        txt
          .split('\n')
          .map((s) => s.trim())
          .filter(Boolean);

      // Workspace identity is supplied only through the trusted active-workspace header.
      // The profile returned by GET contains organizationId for display/state, so omit it
      // from the write payload rather than weakening the server-side tenant boundary.
      const { organizationId: _organizationId, ...profileFields } = profile;
      const saved = await apiRequest<OrganizationBrandProfile>('/api/paddy/brand-profile', {
        method: 'PUT',
        headers: { 'X-Organization-Id': activeOrgId },
        body: JSON.stringify({
          ...profileFields,
          locationsServiceAreas: splitLines(locationsText),
          usps: splitLines(uspsText),
          competitiveAdvantages: splitLines(advantagesText),
          businessObjectives: splitLines(objectivesText),
          prohibitedStyles: prohibitedText
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
        }),
      });
      setProfile(saved);
      onProfileUpdated?.(saved);
      showToast('Paddy brand profile & knowledge saved.');
    } catch (err: any) {
      setErrMsg(err?.message || 'Unable to save brand profile.');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleAddProduct = () => {
    if (!profile) return;
    const nextItem: BrandProductService = {
      id: `prod_${Date.now()}`,
      name: '',
      description: '',
      priceLabel: '',
      category: '',
      url: '',
      keyBenefits: [],
    };
    setProfile({
      ...profile,
      productsServices: [...profile.productsServices, nextItem],
    });
  };

  const handleUploadAsset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!uploadFile) {
      setErrMsg('Choose an image (PNG/JPEG/WebP) or video (MP4/MOV) file to upload.');
      return;
    }
    setUploading(true);
    setErrMsg(null);
    try {
      const dataBase64 = await readFileAsDataUrl(uploadFile);
      const uploaded = await apiRequest<BrandCreativeAsset>('/api/paddy/assets/upload', {
        method: 'POST',
        headers: { 'X-Organization-Id': activeOrgId },
        body: JSON.stringify({
          title: uploadTitle.trim() || uploadFile.name.replace(/\.[^.]+$/, ''),
          assetRole: uploadRole,
          category: uploadRole.includes('logo') ? 'brand_identity' : 'campaign_reference',
          tags: uploadTags
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
          fileName: uploadFile.name,
          mimeType: uploadFile.type,
          dataBase64,
        }),
      });
      const nextAssets = [uploaded, ...assets];
      setAssets(nextAssets);
      onAssetsUpdated?.(nextAssets);
      setUploadTitle('');
      setUploadTags('');
      setUploadFile(null);
      showToast(`Uploaded "${uploaded.title}" to ${activeOrganization?.name || 'workspace'} library.`);
    } catch (err: any) {
      setErrMsg(err?.message || 'Asset upload failed.');
    } finally {
      setUploading(false);
    }
  };

  const handleDeleteAsset = async (assetId: string) => {
    try {
      await apiRequest(`/api/paddy/assets/${assetId}`, {
        method: 'DELETE',
        headers: { 'X-Organization-Id': activeOrgId },
      });
      const next = assets.filter((a) => a.id !== assetId);
      setAssets(next);
      onAssetsUpdated?.(next);
      showToast('Asset deleted from workspace library.');
    } catch (err: any) {
      showToast(err?.message || 'Unable to delete asset.');
    }
  };

  const filteredAssets =
    roleFilter === 'all' ? assets : assets.filter((a) => a.assetRole === roleFilter);
  const logoCandidates = assets.filter((a) =>
    ['logo_primary', 'logo_secondary', 'supporting_media'].includes(a.assetRole)
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white border border-[#e6ece8] rounded-[13px] p-4">
        <div>
          <div className="text-[10px] uppercase tracking-[0.12em] font-extrabold text-[#16834b]">
            Paddy Grounded Context / {activeOrganization?.name}
          </div>
          <h3 className="text-[15px] font-bold text-[#15221b] m-0 mt-0.5">
            Brand Knowledge &amp; Creative Asset Library
          </h3>
          <p className="text-xs text-[#718078] m-0 mt-0.5">
            Paddy grounds every Meta strategy, copy line, and generated visual in your verified brand profile and uploaded media.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setSubView('knowledge')}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer ${
              subView === 'knowledge'
                ? 'bg-[#16834b] text-white'
                : 'bg-[#f5f8f6] text-[#33453a] border border-[#e6ece8]'
            }`}
          >
            <BookOpen className="w-3.5 h-3.5" />
            Brand profile &amp; memory
          </button>
          <button
            type="button"
            onClick={() => setSubView('assets')}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer ${
              subView === 'assets'
                ? 'bg-[#16834b] text-white'
                : 'bg-[#f5f8f6] text-[#33453a] border border-[#e6ece8]'
            }`}
          >
            <ImagePlus className="w-3.5 h-3.5" />
            Asset library ({assets.length})
          </button>
        </div>
      </div>

      {errMsg && (
        <div className="p-3 rounded-lg bg-[#fff0f0] border border-[#f5c2c2] text-[#b34848] text-xs flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{errMsg}</span>
        </div>
      )}

      {loading && !profile ? (
        <div className="bg-white border border-[#e6ece8] rounded-[13px] p-8 text-xs text-[#718078]">
          Loading workspace brand profile and media library...
        </div>
      ) : subView === 'knowledge' && profile ? (
        <form onSubmit={handleSaveProfile} className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="bg-white border border-[#e6ece8] rounded-[13px] p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h4 className="text-sm font-bold text-[#15221b] m-0">Core Business Truths</h4>
                <StatusLabel label="Verified facts" tone="success" />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-[#69776e] mb-1">Business name</label>
                  <input
                    disabled={!canWrite}
                    value={profile.businessName}
                    onChange={(e) => setProfile({ ...profile, businessName: e.target.value })}
                    className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none focus:border-[#16834b]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-[#69776e] mb-1">Industry</label>
                  <input
                    disabled={!canWrite}
                    value={profile.industry}
                    onChange={(e) => setProfile({ ...profile, industry: e.target.value })}
                    className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none focus:border-[#16834b]"
                  />
                </div>
              </div>
              <div>
                <label className="block text-[11px] font-bold text-[#69776e] mb-1">Website / primary landing domain</label>
                <input
                  disabled={!canWrite}
                  value={profile.website}
                  onChange={(e) => setProfile({ ...profile, website: e.target.value })}
                  placeholder="https://example.com"
                  className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none focus:border-[#16834b]"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-[#69776e] mb-1">Business description</label>
                <textarea
                  rows={3}
                  disabled={!canWrite}
                  value={profile.description}
                  onChange={(e) => setProfile({ ...profile, description: e.target.value })}
                  placeholder="What the organization actually offers, credibility proof, and operating model..."
                  className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none focus:border-[#16834b]"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-[#69776e] mb-1">
                    Locations / service areas (one per line)
                  </label>
                  <textarea
                    rows={3}
                    disabled={!canWrite}
                    value={locationsText}
                    onChange={(e) => setLocationsText(e.target.value)}
                    placeholder={'Lagos, Nigeria\nAbuja, Nigeria'}
                    className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none focus:border-[#16834b]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-[#69776e] mb-1">
                    Verified USPs (one per line)
                  </label>
                  <textarea
                    rows={3}
                    disabled={!canWrite}
                    value={uspsText}
                    onChange={(e) => setUspsText(e.target.value)}
                    placeholder={'Consultant-led consultations\nSame-day diagnostics'}
                    className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none focus:border-[#16834b]"
                  />
                </div>
              </div>
              <div>
                <label className="block text-[11px] font-bold text-[#69776e] mb-1">Target customers</label>
                <textarea
                  rows={2}
                  disabled={!canWrite}
                  value={profile.targetCustomers}
                  onChange={(e) => setProfile({ ...profile, targetCustomers: e.target.value })}
                  className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none focus:border-[#16834b]"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-[#69776e] mb-1">Brand positioning &amp; tone of voice</label>
                <input
                  disabled={!canWrite}
                  value={profile.toneOfVoice}
                  onChange={(e) => setProfile({ ...profile, toneOfVoice: e.target.value })}
                  placeholder="e.g. Warm, reassuring, medically accurate, premium without jargon"
                  className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none focus:border-[#16834b]"
                />
              </div>
            </div>

            <div className="bg-white border border-[#e6ece8] rounded-[13px] p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h4 className="text-sm font-bold text-[#15221b] m-0 flex items-center gap-1.5">
                  <Palette className="w-4 h-4 text-[#16834b]" />
                  Visual Identity, Guidelines &amp; Logos
                </h4>
              </div>
              <div className="grid grid-cols-3 gap-2.5">
                {(['primary', 'secondary', 'accent'] as const).map((colorKey) => (
                  <div key={colorKey}>
                    <label className="block text-[11px] font-bold text-[#69776e] mb-1 capitalize">
                      {colorKey} colour
                    </label>
                    <div className="flex items-center gap-2 border border-[#e6ece8] rounded-lg px-2 py-1.5">
                      <input
                        type="color"
                        disabled={!canWrite}
                        value={profile.brandColors[colorKey]}
                        onChange={(e) =>
                          setProfile({
                            ...profile,
                            brandColors: { ...profile.brandColors, [colorKey]: e.target.value },
                          })
                        }
                        className="w-6 h-6 border-0 bg-transparent cursor-pointer"
                      />
                      <span className="text-[11px] font-mono-num text-[#33453a]">
                        {profile.brandColors[colorKey]}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-[#69776e] mb-1">Primary logo asset</label>
                  <select
                    disabled={!canWrite}
                    value={profile.primaryLogoAssetId || ''}
                    onChange={(e) =>
                      setProfile({ ...profile, primaryLogoAssetId: e.target.value || null })
                    }
                    className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none"
                  >
                    <option value="">None selected</option>
                    {logoCandidates.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.title}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-[#69776e] mb-1">Secondary logo asset</label>
                  <select
                    disabled={!canWrite}
                    value={profile.secondaryLogoAssetId || ''}
                    onChange={(e) =>
                      setProfile({ ...profile, secondaryLogoAssetId: e.target.value || null })
                    }
                    className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none"
                  >
                    <option value="">None selected</option>
                    {logoCandidates.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.title}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-[11px] font-bold text-[#69776e] mb-1">Photography &amp; visual style preferences</label>
                <textarea
                  rows={2}
                  disabled={!canWrite}
                  value={profile.photographyPreferences}
                  onChange={(e) => setProfile({ ...profile, photographyPreferences: e.target.value })}
                  placeholder="e.g. Natural daylight, authentic local professionals, warm candid expressions, clean framing"
                  className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none focus:border-[#16834b]"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-[#69776e] mb-1">Brand guardrails &amp; compliance rules</label>
                <textarea
                  rows={2}
                  disabled={!canWrite}
                  value={profile.brandGuidelines}
                  onChange={(e) => setProfile({ ...profile, brandGuidelines: e.target.value })}
                  placeholder="Claims allowed/prohibited, regulatory notes, visual restrictions..."
                  className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none focus:border-[#16834b]"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-[#69776e] mb-1">
                  Prohibited visual styles (comma separated)
                </label>
                <input
                  disabled={!canWrite}
                  value={prohibitedText}
                  onChange={(e) => setProhibitedText(e.target.value)}
                  placeholder="e.g. neon cyberpunk, cheesy stock handshakes, cluttered starburst badges"
                  className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none focus:border-[#16834b]"
                />
              </div>

              <div className="pt-2 border-t border-[#eef2ef]">
                <div className="flex items-center justify-between mb-1.5">
                  <span className="text-[11px] font-bold text-[#15221b] inline-flex items-center gap-1">
                    <Sparkles className="w-3.5 h-3.5 text-[#16834b]" />
                    Paddy Approved Creative Memory
                  </span>
                  <span className="text-[10px] text-[#718078]">
                    {profile.creativeMemory.approvedNotes.length} notes saved
                  </span>
                </div>
                <p className="text-[11px] text-[#718078] m-0">
                  {profile.creativeMemory.approvedNotes.length > 0
                    ? profile.creativeMemory.approvedNotes.join(' · ')
                    : 'Approved campaign preferences, hooks, and layout decisions will accumulate here.'}
                </p>
              </div>
            </div>
          </div>

          <div className="bg-white border border-[#e6ece8] rounded-[13px] p-5">
            <div className="flex items-center justify-between mb-3">
              <div>
                <h4 className="text-sm font-bold text-[#15221b] m-0">Verified Products &amp; Services Catalog</h4>
                <p className="text-[11px] text-[#718078] m-0">
                  Paddy references ONLY real offers, descriptions, and verified pricing listed here.
                </p>
              </div>
              {canWrite && (
                <button
                  type="button"
                  onClick={handleAddProduct}
                  className="px-3 py-1.5 rounded-lg border border-[#d4ebdc] bg-[#eaf5ee] text-[#17683c] text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add offer
                </button>
              )}
            </div>
            {profile.productsServices.length === 0 ? (
              <p className="text-xs text-[#718078] m-0">No products or services recorded yet.</p>
            ) : (
              <div className="space-y-3">
                {profile.productsServices.map((item, idx) => (
                  <div key={item.id} className="grid grid-cols-1 md:grid-cols-12 gap-2.5 p-3 rounded-lg bg-[#f8faf8] border border-[#e6ece8]">
                    <input
                      disabled={!canWrite}
                      placeholder="Product / Service name"
                      value={item.name}
                      onChange={(e) => {
                        const copy = [...profile.productsServices];
                        copy[idx] = { ...copy[idx], name: e.target.value };
                        setProfile({ ...profile, productsServices: copy });
                      }}
                      className="md:col-span-3 border border-[#e6ece8] bg-white rounded-lg px-2.5 py-1.5 text-xs"
                    />
                    <input
                      disabled={!canWrite}
                      placeholder="Verified price (optional)"
                      value={item.priceLabel || ''}
                      onChange={(e) => {
                        const copy = [...profile.productsServices];
                        copy[idx] = { ...copy[idx], priceLabel: e.target.value };
                        setProfile({ ...profile, productsServices: copy });
                      }}
                      className="md:col-span-2 border border-[#e6ece8] bg-white rounded-lg px-2.5 py-1.5 text-xs"
                    />
                    <input
                      disabled={!canWrite}
                      placeholder="Verified description & benefits"
                      value={item.description}
                      onChange={(e) => {
                        const copy = [...profile.productsServices];
                        copy[idx] = { ...copy[idx], description: e.target.value };
                        setProfile({ ...profile, productsServices: copy });
                      }}
                      className="md:col-span-6 border border-[#e6ece8] bg-white rounded-lg px-2.5 py-1.5 text-xs"
                    />
                    {canWrite && (
                      <button
                        type="button"
                        onClick={() =>
                          setProfile({
                            ...profile,
                            productsServices: profile.productsServices.filter((_, i) => i !== idx),
                          })
                        }
                        className="md:col-span-1 text-[#b34848] hover:bg-[#fff0f0] rounded-lg flex items-center justify-center cursor-pointer"
                        title="Remove offer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {canWrite && (
            <div className="flex justify-end">
              <button
                type="submit"
                disabled={savingProfile}
                className="px-4 py-2 rounded-lg bg-[#16834b] hover:bg-[#116d3e] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                <Save className="w-3.5 h-3.5" />
                {savingProfile ? 'Saving brand profile...' : 'Save brand knowledge'}
              </button>
            </div>
          )}
        </form>
      ) : (
        <div className="space-y-4">
          {canWrite && (
            <form onSubmit={handleUploadAsset} className="bg-white border border-[#e6ece8] rounded-[13px] p-5">
              <h4 className="text-sm font-bold text-[#15221b] m-0 mb-3">
                Upload Brand Reference Image, Logo, or Video
              </h4>
              <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-[#69776e] mb-1">Asset title</label>
                  <input
                    value={uploadTitle}
                    onChange={(e) => setUploadTitle(e.target.value)}
                    placeholder="e.g. Clinic Reception Hero"
                    className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none focus:border-[#16834b]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-[#69776e] mb-1">Asset role</label>
                  <select
                    value={uploadRole}
                    onChange={(e) => setUploadRole(e.target.value as BrandAssetRole)}
                    className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none"
                  >
                    {ASSET_ROLE_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-[#69776e] mb-1">Tags (comma separated)</label>
                  <input
                    value={uploadTags}
                    onChange={(e) => setUploadTags(e.target.value)}
                    placeholder="lasik, clinic, logo"
                    className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none focus:border-[#16834b]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-[#69776e] mb-1">Media file (PNG/JPG/WebP/MP4)</label>
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp,video/mp4,video/quicktime"
                    onChange={(e) => setUploadFile(e.target.files?.[0] || null)}
                    className="w-full text-xs text-[#33453a] file:mr-2 file:py-1.5 file:px-3 file:rounded-md file:border-0 file:text-xs file:font-bold file:bg-[#eaf5ee] file:text-[#17683c]"
                  />
                </div>
              </div>
              <div className="flex justify-end mt-3">
                <button
                  type="submit"
                  disabled={uploading || !uploadFile}
                  className="px-4 py-2 rounded-lg bg-[#16834b] hover:bg-[#116d3e] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  <ImagePlus className="w-3.5 h-3.5" />
                  {uploading ? 'Validating & uploading...' : 'Upload to asset library'}
                </button>
              </div>
            </form>
          )}

          <div className="bg-white border border-[#e6ece8] rounded-[13px] p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
              <h4 className="text-sm font-bold text-[#15221b] m-0">
                Workspace Asset Library ({filteredAssets.length})
              </h4>
              <select
                value={roleFilter}
                onChange={(e) => setRoleFilter(e.target.value)}
                className="border border-[#e6ece8] rounded-lg px-3 py-1.5 text-xs outline-none"
              >
                <option value="all">All roles</option>
                {ASSET_ROLE_OPTIONS.map((r) => (
                  <option key={r.value} value={r.value}>
                    {r.label}
                  </option>
                ))}
                <option value="ai_generated">AI generated visuals</option>
                <option value="composited_final">Composited final creatives</option>
              </select>
            </div>

            {filteredAssets.length === 0 ? (
              <EmptyState
                title="No assets uploaded yet"
                description="Upload real product photos, logos, team/location photography, or generate creatives with Paddy to build your tenant-isolated asset library."
              />
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                {filteredAssets.map((asset) => (
                  <div
                    key={asset.id}
                    className="border border-[#e6ece8] rounded-[11px] overflow-hidden bg-[#fbfdfb] flex flex-col justify-between"
                  >
                    <div className="aspect-square bg-[#eff3f0] relative overflow-hidden flex items-center justify-center">
                      <AuthenticatedAssetImage
                        assetId={asset.id}
                        alt={asset.title}
                        mimeType={asset.mimeType}
                        className="w-full h-full object-cover"
                        fallback={<span className="text-[11px] text-[#718078]">Preview loading...</span>}
                      />
                    </div>
                    <div className="p-3 space-y-1.5">
                      <div className="flex items-start justify-between gap-2">
                        <strong className="text-xs text-[#15221b] leading-snug line-clamp-1">
                          {asset.title}
                        </strong>
                        {asset.approvalStatus === 'approved' && (
                          <CheckCircle2 className="w-3.5 h-3.5 text-[#16834b] shrink-0" />
                        )}
                      </div>
                      <div className="text-[11px] text-[#718078] flex items-center justify-between">
                        <span>{asset.assetRole.replace(/_/g, ' ')}</span>
                        <span className="font-mono-num tabular-nums">
                          {asset.width && asset.height ? `${asset.width}×${asset.height}` : `${Math.round(asset.fileSizeBytes / 1024)} KB`}
                        </span>
                      </div>
                      {canWrite && (
                        <div className="flex justify-end pt-1 border-t border-[#eef2ef]">
                          <button
                            type="button"
                            onClick={() => handleDeleteAsset(asset.id)}
                            className="text-[11px] text-[#b34848] hover:underline inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                            Remove
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
