import React, { useCallback, useEffect, useState } from 'react';
import './paddy-campaign-workspace.css';
import {
  Sparkles,
  Plus,
  CheckCircle2,
  XCircle,
  AlertCircle,
  Wand2,
  Sliders,
  Upload,
  ShieldCheck,
  Rocket,
  PauseCircle,
  History,
  RefreshCw,
  Search,
  Layers,
  ChevronRight,
  Gauge,
  Activity,
} from 'lucide-react';
import { useApp } from '../../contexts/AppContext';
import { apiRequest } from '../../services/apiClient';
import { StatusLabel, EmptyState, ModalShell } from '../../components/ui/DataPrimitives';
import { AuthenticatedAssetImage } from './AuthenticatedAssetImage';
import { AiOptionalUsageNotice } from '../../components/ai/AiOptionalUsageNotice';
import { CreativeCompositorModal } from './CreativeCompositorModal';
import type {
  AndromedaReadinessReport,
  BrandCreativeAsset,
  CampaignSectionKey,
  MetaExecutionCapabilities,
  OrganizationBrandProfile,
  PaddyApprovalEvent,
  PaddyCampaignBlueprint,
  PaddyCampaignBrief,
  PaddyCampaignCreative,
  PaddyFollowUpQuestion,
} from '../../types/dspSmart';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const SECTION_TABS: Array<{ key: CampaignSectionKey; label: string }> = [
  { key: 'overview', label: 'Overview' },
  { key: 'strategy', label: 'Strategy' },
  { key: 'conversion', label: 'Conversion & tracking' },
  { key: 'audiences', label: 'Audiences' },
  { key: 'budget', label: 'Budget' },
  { key: 'placements', label: 'Placements' },
  { key: 'creative_concepts', label: 'Creative concepts' },
  { key: 'ad_copy', label: 'Ad copy' },
  { key: 'creatives', label: 'Creative studio' },
  { key: 'tracking', label: 'Launch review' },
];

const SECTION_GROUPS: Array<{
  key: string;
  label: string;
  description: string;
  sections: CampaignSectionKey[];
}> = [
  { key: 'campaign', label: 'Campaign', description: 'Goal, strategy and conversion', sections: ['overview', 'strategy', 'conversion'] },
  { key: 'audience', label: 'Audience & budget', description: 'Targeting, spend and placements', sections: ['audiences', 'budget', 'placements'] },
  { key: 'creative', label: 'Creative', description: 'Concepts, copy and assets', sections: ['creative_concepts', 'ad_copy', 'creatives'] },
  { key: 'launch', label: 'Review & launch', description: 'Readiness, approval and Meta delivery', sections: ['tracking'] },
];

const CTA_TYPES = [
  'LEARN_MORE',
  'SIGN_UP',
  'BOOK_NOW',
  'CONTACT_US',
  'SHOP_NOW',
  'GET_QUOTE',
  'WHATSAPP_MESSAGE',
];

function statusTone(status: string): 'success' | 'warning' | 'danger' | 'neutral' {
  if (['approved', 'selected_for_campaign', 'ready_for_launch', 'live', 'published'].includes(status)) {
    return 'success';
  }
  if (['ready_for_review', 'paused', 'publishing', 'ai_planning'].includes(status)) {
    return 'warning';
  }
  if (['rejected', 'failed', 'revision_requested'].includes(status)) {
    return 'danger';
  }
  return 'neutral';
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => (typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('Read failed')));
    reader.onerror = () => reject(new Error('Read failed'));
    reader.readAsDataURL(file);
  });
}

export const PaddyCampaignWorkspace: React.FC = () => {
  const { activeOrgId, activeOrganization, hasPermission, showToast, refreshWorkspace } = useApp();
  const isValidWorkspace = Boolean(activeOrgId && UUID_REGEX.test(activeOrgId));
  const canWrite = hasPermission('ads.write');
  const canApprove = hasPermission('approvals.review');

  const [blueprints, setBlueprints] = useState<PaddyCampaignBlueprint[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [activeSection, setActiveSection] = useState<CampaignSectionKey>('creatives');
  const [assets, setAssets] = useState<BrandCreativeAsset[]>([]);
  const [brandProfile, setBrandProfile] = useState<OrganizationBrandProfile | null>(null);
  const [metaCaps, setMetaCaps] = useState<MetaExecutionCapabilities | null>(null);
  const [events, setEvents] = useState<PaddyApprovalEvent[]>([]);

  const [loading, setLoading] = useState(false);
  const [planning, setPlanning] = useState(false);
  const [checkingBrief, setCheckingBrief] = useState(false);
  const [busyCreativeId, setBusyCreativeId] = useState<string | null>(null);
  const [savingSection, setSavingSection] = useState(false);
  const [launching, setLaunching] = useState(false);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  // Brief wizard state
  const [showBriefWizard, setShowBriefWizard] = useState(false);
  const [brief, setBrief] = useState<PaddyCampaignBrief>({
    campaignGoal: 'Lead Generation',
    productOrService: '',
    targetLocation: 'Lagos, Nigeria',
    budgetAmount: 25000,
    budgetType: 'daily',
    currency: activeOrganization?.currency || 'NGN',
    durationDays: 14,
    offerOrHook: '',
    ctaPreference: 'LEARN_MORE',
    destinationUrl: '',
    specialAdCategory: 'NONE',
    funnelStage: 'conversion',
    targetFormats: ['1:1', '4:5', '9:16'],
    selectedReferenceAssetIds: [],
  });
  const [followUpQuestions, setFollowUpQuestions] = useState<PaddyFollowUpQuestion[]>([]);
  const [followUpAnswers, setFollowUpAnswers] = useState<Record<string, string>>({});

  // Studio & Launch modals
  const [compositorCreative, setCompositorCreative] = useState<PaddyCampaignCreative | null>(null);
  const [editPromptByCreative, setEditPromptByCreative] = useState<Record<string, string>>({});
  const [reviewCommentByCreative, setReviewCommentByCreative] = useState<Record<string, string>>({});
  const [showLaunchModal, setShowLaunchModal] = useState(false);
  const [launchConfirmChecked, setLaunchConfirmChecked] = useState(false);
  const [activateOnLaunch, setActivateOnLaunch] = useState(false);
  const [interestSearchQuery, setInterestSearchQuery] = useState('');
  const [interestResults, setInterestResults] = useState<Array<{ id?: string; name: string; verifiedWithMeta?: boolean }>>([]);
  const [showAuditModal, setShowAuditModal] = useState(false);
  const [showReadinessPanel, setShowReadinessPanel] = useState(false);
  const [refreshingReadiness, setRefreshingReadiness] = useState(false);

  const selectedBlueprint = blueprints.find((b) => b.id === selectedId) || blueprints[0] || null;
  const readiness: AndromedaReadinessReport | undefined = selectedBlueprint?.aiBlueprint?.andromedaReadiness;
  const activeSectionGroup = SECTION_GROUPS.find((group) => group.sections.includes(activeSection)) || SECTION_GROUPS[0];

  const loadWorkspaceData = useCallback(async () => {
    if (!isValidWorkspace) return;
    setLoading(true);
    setErrMsg(null);
    try {
      const [bpRes, assetRes, profileRes, capsRes] = await Promise.all([
        apiRequest<{ blueprints: PaddyCampaignBlueprint[] }>('/api/paddy/campaigns', {
          headers: { 'X-Organization-Id': activeOrgId },
        }),
        apiRequest<{ assets: BrandCreativeAsset[] }>('/api/paddy/assets', {
          headers: { 'X-Organization-Id': activeOrgId },
        }),
        apiRequest<OrganizationBrandProfile>('/api/paddy/brand-profile', {
          headers: { 'X-Organization-Id': activeOrgId },
        }),
        apiRequest<MetaExecutionCapabilities>('/api/integrations/meta/capabilities', {
          headers: { 'X-Organization-Id': activeOrgId },
        }).catch(() => null),
      ]);
      const list = bpRes.blueprints || [];
      setBlueprints(list);
      setSelectedId((prev) => (prev && list.some((x) => x.id === prev) ? prev : list[0]?.id || null));
      setAssets(assetRes.assets || []);
      setBrandProfile(profileRes);
      setMetaCaps(capsRes);

      if (profileRes) {
        setBrief((prev) => ({
          ...prev,
          currency: activeOrganization?.currency || prev.currency,
          productOrService: prev.productOrService || profileRes.productsServices[0]?.name || '',
          targetLocation: prev.targetLocation || profileRes.locationsServiceAreas[0] || 'Lagos, Nigeria',
          destinationUrl: prev.destinationUrl || profileRes.website || '',
          offerOrHook: prev.offerOrHook || profileRes.usps[0] || '',
        }));
      }
      if (list.length === 0) {
        setShowBriefWizard(true);
      }
    } catch (err: any) {
      setErrMsg(err?.message || 'Unable to load Paddy campaign studio.');
    } finally {
      setLoading(false);
    }
  }, [activeOrgId, activeOrganization?.currency, isValidWorkspace]);

  useEffect(() => {
    void loadWorkspaceData();
  }, [loadWorkspaceData]);

  const loadEvents = useCallback(async (bpId: string) => {
    if (!isValidWorkspace || !bpId) return;
    try {
      const res = await apiRequest<{ events: PaddyApprovalEvent[] }>(`/api/paddy/campaigns/${bpId}/events`, {
        headers: { 'X-Organization-Id': activeOrgId },
      });
      setEvents(res.events || []);
    } catch {
      setEvents([]);
    }
  }, [activeOrgId, isValidWorkspace]);

  useEffect(() => {
    if (selectedBlueprint?.id) {
      void loadEvents(selectedBlueprint.id);
    }
  }, [selectedBlueprint?.id, loadEvents]);

  const replaceBlueprintInState = (updated: PaddyCampaignBlueprint) => {
    setBlueprints((prev) => prev.map((b) => (b.id === updated.id ? updated : b)));
  };

  const replaceCreativeInState = (updated: PaddyCampaignCreative) => {
    setBlueprints((prev) =>
      prev.map((bp) =>
        bp.id === updated.campaignBlueprintId
          ? {
              ...bp,
              creatives: bp.creatives.map((c) => (c.id === updated.id ? updated : c)),
            }
          : bp
      )
    );
  };

  if (!isValidWorkspace) {
    return (
      <EmptyState
        title="Select a single workspace for Paddy"
        description="Paddy AI Campaign Architect and Creative Studio operate strictly inside one client or agency workspace at a time to protect brand knowledge, creative assets, and Meta ad account safety."
      />
    );
  }

  const handleCheckBrief = async () => {
    setCheckingBrief(true);
    setErrMsg(null);
    try {
      const res = await apiRequest<{ readyToPlan: boolean; questions: PaddyFollowUpQuestion[] }>(
        '/api/paddy/campaigns/brief-check',
        {
          method: 'POST',
          headers: { 'X-Organization-Id': activeOrgId },
          body: JSON.stringify({ brief }),
        }
      );
      setFollowUpQuestions(res.questions || []);
      if ((res.questions || []).length === 0) {
        showToast('Brief verified! Paddy has all essential details to architect your campaign.');
      }
    } catch (err: any) {
      setErrMsg(err?.message || 'Unable to inspect brief.');
    } finally {
      setCheckingBrief(false);
    }
  };

  const handleCreateBlueprint = async (e: React.FormEvent) => {
    e.preventDefault();
    setPlanning(true);
    setErrMsg(null);
    try {
      const created = await apiRequest<PaddyCampaignBlueprint>('/api/paddy/campaigns/plan', {
        method: 'POST',
        headers: { 'X-Organization-Id': activeOrgId },
        body: JSON.stringify({ brief, followUpAnswers }),
      });
      setBlueprints((prev) => [created, ...prev]);
      setSelectedId(created.id);
      setShowBriefWizard(false);
      setActiveSection('creatives');
      showToast(`Paddy created "${created.title}" with ${created.creatives.length} creative slots.`);
    } catch (err: any) {
      setErrMsg(err?.message || 'Paddy campaign planning failed.');
    } finally {
      setPlanning(false);
    }
  };

  const handleSaveSection = async (
    sectionKey: CampaignSectionKey,
    sectionData: any,
    reviewStatus?: 'human_edited' | 'approved' | 'revision_requested'
  ) => {
    if (!selectedBlueprint) return;
    setSavingSection(true);
    setErrMsg(null);
    try {
      const updated = await apiRequest<PaddyCampaignBlueprint>(
        `/api/paddy/campaigns/${selectedBlueprint.id}/sections/${sectionKey}`,
        {
          method: 'PATCH',
          headers: { 'X-Organization-Id': activeOrgId },
          body: JSON.stringify({ sectionData, reviewStatus }),
        }
      );
      replaceBlueprintInState(updated);
      void loadEvents(updated.id);
      showToast(`Saved "${sectionKey.replace('_', ' ')}" updates.`);
    } catch (err: any) {
      setErrMsg(err?.message || 'Unable to save section changes.');
    } finally {
      setSavingSection(false);
    }
  };

  const handleGenerateCreative = async (
    creative: PaddyCampaignCreative,
    qualityMode: 'standard' | 'pro' = 'standard'
  ) => {
    setBusyCreativeId(creative.id);
    setErrMsg(null);
    try {
      const res = await apiRequest<{ creative: PaddyCampaignCreative; asset: BrandCreativeAsset; modelUsed: string }>(
        `/api/paddy/creatives/${creative.id}/generate`,
        {
          method: 'POST',
          headers: { 'X-Organization-Id': activeOrgId },
          body: JSON.stringify({
            promptOverride: creative.generationPrompt,
            referenceAssetIds: creative.referenceAssetIds,
            qualityMode,
          }),
        }
      );
      replaceCreativeInState(res.creative);
      setAssets((prev) => [res.asset, ...prev]);
      showToast(`Generated visual with ${res.modelUsed}.`);
    } catch (err: any) {
      setErrMsg(err?.message || 'Creative image generation failed.');
    } finally {
      setBusyCreativeId(null);
    }
  };

  const handleEditCreativeImage = async (creative: PaddyCampaignCreative) => {
    const editInstruction = (editPromptByCreative[creative.id] || '').trim();
    if (!editInstruction) return;
    setBusyCreativeId(creative.id);
    setErrMsg(null);
    try {
      const res = await apiRequest<{ creative: PaddyCampaignCreative; asset: BrandCreativeAsset }>(
        `/api/paddy/creatives/${creative.id}/edit`,
        {
          method: 'POST',
          headers: { 'X-Organization-Id': activeOrgId },
          body: JSON.stringify({
            editInstruction,
            referenceAssetIds: creative.referenceAssetIds,
          }),
        }
      );
      replaceCreativeInState(res.creative);
      setAssets((prev) => [res.asset, ...prev]);
      setEditPromptByCreative((prev) => ({ ...prev, [creative.id]: '' }));
      showToast('Updated visual with your targeted edit.');
    } catch (err: any) {
      setErrMsg(err?.message || 'Creative image edit failed.');
    } finally {
      setBusyCreativeId(null);
    }
  };

  const handleAdaptAspectRatio = async (
    creative: PaddyCampaignCreative,
    ratio: '1:1' | '4:5' | '9:16' | '1.91:1'
  ) => {
    if (!selectedBlueprint) return;
    setBusyCreativeId(creative.id);
    setErrMsg(null);
    try {
      const res = await apiRequest<{ creatives: PaddyCampaignCreative[] }>(
        `/api/paddy/creatives/${creative.id}/adapt-formats`,
        {
          method: 'POST',
          headers: { 'X-Organization-Id': activeOrgId },
          body: JSON.stringify({ targetRatios: [ratio] }),
        }
      );
      setBlueprints((prev) =>
        prev.map((bp) =>
          bp.id === selectedBlueprint.id
            ? { ...bp, creatives: [...bp.creatives, ...(res.creatives || [])] }
            : bp
        )
      );
      showToast(`Adapted creative to ${ratio}.`);
    } catch (err: any) {
      setErrMsg(err?.message || 'Format adaptation failed.');
    } finally {
      setBusyCreativeId(null);
    }
  };

  const handleReplaceCreativeUpload = async (creativeId: string, file: File) => {
    setBusyCreativeId(creativeId);
    setErrMsg(null);
    try {
      const dataBase64 = await readFileAsDataUrl(file);
      const res = await apiRequest<{ creative: PaddyCampaignCreative; asset: BrandCreativeAsset }>(
        `/api/paddy/creatives/${creativeId}/replace-upload`,
        {
          method: 'POST',
          headers: { 'X-Organization-Id': activeOrgId },
          body: JSON.stringify({ dataBase64, fileName: file.name, mimeType: file.type }),
        }
      );
      replaceCreativeInState(res.creative);
      setAssets((prev) => [res.asset, ...prev]);
      showToast('Replaced creative with manual upload.');
    } catch (err: any) {
      setErrMsg(err?.message || 'Unable to upload replacement image.');
    } finally {
      setBusyCreativeId(null);
    }
  };

  const handleUpdateCreativeFields = async (
    creativeId: string,
    patch: Record<string, any>
  ) => {
    try {
      const updated = await apiRequest<PaddyCampaignCreative>(`/api/paddy/creatives/${creativeId}`, {
        method: 'PATCH',
        headers: { 'X-Organization-Id': activeOrgId },
        body: JSON.stringify(patch),
      });
      replaceCreativeInState(updated);
    } catch (err: any) {
      showToast(err?.message || 'Unable to update creative.');
    }
  };

  const handleReviewCreative = async (
    creative: PaddyCampaignCreative,
    decision: 'approve' | 'reject' | 'request_revision'
  ) => {
    setBusyCreativeId(creative.id);
    setErrMsg(null);
    try {
      const updated = await apiRequest<PaddyCampaignCreative>(
        `/api/paddy/creatives/${creative.id}/review`,
        {
          method: 'POST',
          headers: { 'X-Organization-Id': activeOrgId },
          body: JSON.stringify({
            decision,
            selectedForCampaign: decision === 'approve' ? true : false,
            comment: reviewCommentByCreative[creative.id] || '',
          }),
        }
      );
      replaceCreativeInState(updated);
      if (selectedBlueprint) void loadEvents(selectedBlueprint.id);
      showToast(`Creative "${creative.conceptName}" marked ${updated.status.replace(/_/g, ' ')}.`);
    } catch (err: any) {
      setErrMsg(err?.message || 'Creative review failed.');
    } finally {
      setBusyCreativeId(null);
    }
  };

  const handleApproveCampaign = async () => {
    if (!selectedBlueprint) return;
    setLaunching(true);
    setErrMsg(null);
    try {
      const updated = await apiRequest<PaddyCampaignBlueprint>(
        `/api/paddy/campaigns/${selectedBlueprint.id}/approve`,
        {
          method: 'POST',
          headers: { 'X-Organization-Id': activeOrgId },
          body: JSON.stringify({}),
        }
      );
      replaceBlueprintInState(updated);
      void loadEvents(updated.id);
      showToast('Campaign approved! Complete final Launch Authorisation when ready to push to Meta.');
    } catch (err: any) {
      setErrMsg(err?.message || 'Campaign approval failed.');
    } finally {
      setLaunching(false);
    }
  };

  const handleAuthorizeAndPublishMeta = async () => {
    if (!selectedBlueprint) return;
    setLaunching(true);
    setErrMsg(null);
    try {
      let currentBp = selectedBlueprint;
      if (currentBp.status === 'approved' || currentBp.status === 'failed') {
        currentBp = await apiRequest<PaddyCampaignBlueprint>(
          `/api/paddy/campaigns/${currentBp.id}/authorize-launch`,
          {
            method: 'POST',
            headers: { 'X-Organization-Id': activeOrgId },
            body: JSON.stringify({ confirmedLaunchIntent: launchConfirmChecked }),
          }
        );
        replaceBlueprintInState(currentBp);
      }

      const published = await apiRequest<PaddyCampaignBlueprint>(
        `/api/paddy/campaigns/${currentBp.id}/publish-meta`,
        {
          method: 'POST',
          headers: { 'X-Organization-Id': activeOrgId },
          body: JSON.stringify({ activateImmediately: activateOnLaunch }),
        }
      );
      replaceBlueprintInState(published);
      void loadEvents(published.id);
      await refreshWorkspace();
      setShowLaunchModal(false);
      setLaunchConfirmChecked(false);
      showToast(
        activateOnLaunch
          ? 'Campaign published and activated on Meta Ads!'
          : 'Campaign safely created in Meta Ads Manager as PAUSED.'
      );
    } catch (err: any) {
      setErrMsg(err?.message || 'Meta campaign execution failed.');
    } finally {
      setLaunching(false);
    }
  };

  const handleSearchInterests = async () => {
    if (!interestSearchQuery.trim()) return;
    try {
      const res = await apiRequest<{ interests: Array<{ id?: string; name: string; verifiedWithMeta?: boolean }> }>(
        `/api/integrations/meta/interests?q=${encodeURIComponent(interestSearchQuery.trim())}`,
        { headers: { 'X-Organization-Id': activeOrgId } }
      );
      setInterestResults(res.interests || []);
    } catch (err: any) {
      showToast(err?.message || 'Interest search failed.');
    }
  };

  const handleRefreshAndromedaReadiness = async () => {
    if (!selectedBlueprint) return;
    setRefreshingReadiness(true);
    try {
      const res = await apiRequest<{ readiness: AndromedaReadinessReport }>(
        `/api/paddy/campaigns/${selectedBlueprint.id}/readiness`,
        {
          method: 'POST',
          headers: { 'X-Organization-Id': activeOrgId },
        }
      );
      replaceBlueprintInState({
        ...selectedBlueprint,
        aiBlueprint: {
          ...selectedBlueprint.aiBlueprint,
          andromedaReadiness: res.readiness,
        },
      });
      setShowReadinessPanel(true);
      showToast('DSP SMART Andromeda Readiness assessment updated.');
    } catch (err: any) {
      showToast(err?.message || 'Unable to refresh readiness assessment.');
    } finally {
      setRefreshingReadiness(false);
    }
  };

  const selectedApprovedCreatives = selectedBlueprint
    ? selectedBlueprint.creatives.filter(
        (c) =>
          c.selectedForCampaign &&
          ['approved', 'selected_for_campaign', 'published'].includes(c.status) &&
          Boolean(c.finalAssetId || c.baseAssetId)
      )
    : [];

  return (
    <div className="dsp-paddy-workspace space-y-4">
      {/* Paddy Hero Control Bar */}
      <div
        className="rounded-[14px] p-5 text-white flex flex-col lg:flex-row lg:items-center justify-between gap-4"
        style={{ background: 'linear-gradient(125deg, #102a1c, #185130)' }}
      >
        <div>
          <div className="text-[10px] uppercase tracking-[0.14em] text-[#80dfa8] font-extrabold">
            Paddy / AI Campaign Architect &amp; Creative Studio
          </div>
          <h2 className="text-lg font-extrabold text-white mt-1 mb-1">
            {activeOrganization?.name} — Paid Social Studio
          </h2>
          <p className="text-xs text-[#c2d9ca] m-0 max-w-2xl">
            Paddy architects full Meta campaigns from your verified brand knowledge, generates placement-ready creatives, and enforces strict human review before any Meta API execution or spend.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {blueprints.length > 0 && (
            <select
              value={selectedBlueprint?.id || ''}
              onChange={(e) => {
                setSelectedId(e.target.value);
                setShowBriefWizard(false);
              }}
              className="border border-[#4b7359] bg-[#173d28] text-white rounded-lg px-3 py-2 text-xs outline-none cursor-pointer max-w-[240px]"
            >
              {blueprints.map((bp) => (
                <option key={bp.id} value={bp.id}>
                  {bp.title} ({bp.status.replace(/_/g, ' ')})
                </option>
              ))}
            </select>
          )}
          {canWrite && (
            <button
              type="button"
              onClick={() => setShowBriefWizard((v) => !v)}
              className="px-3.5 py-2 rounded-lg bg-[#42c67b] hover:bg-[#35b26b] text-[#0b2b18] text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              {showBriefWizard ? 'Close brief wizard' : 'New campaign with Paddy'}
            </button>
          )}
        </div>
      </div>

      <AiOptionalUsageNotice compact description="Paddy AI can help shape campaign strategy and creative concepts, but it is not required for routine campaign setup. Enter campaign details, upload your own creatives and edit every recommendation yourself. Use AI when the added analysis or drafting is worth the allowance." />

      {errMsg && (
        <div className="p-3 rounded-lg bg-[#fff0f0] border border-[#f5c2c2] text-[#b34848] text-xs flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{errMsg}</span>
        </div>
      )}

      {/* Brief Wizard */}
      {showBriefWizard && (
        <form
          onSubmit={handleCreateBlueprint}
          className="bg-white border border-[#9bd4b1] rounded-[13px] p-5 shadow-[0_10px_35px_rgba(23,49,34,0.06)] space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#e6ece8]">
            <div>
              <h3 className="text-[15px] font-bold text-[#15221b] m-0 flex items-center gap-1.5">
                <Sparkles className="w-4 h-4 text-[#16834b]" />
                Brief Paddy on Your Next Meta Campaign
              </h3>
              <p className="text-xs text-[#718078] m-0">
                Paddy auto-loads your Brand Profile ({brandProfile?.usps.length || 0} USPs, {brandProfile?.productsServices.length || 0} offers, {assets.length} library assets) and asks before assuming.
              </p>
            </div>
            <StatusLabel
              label={metaCaps?.connected ? `Meta Ad Account: ${metaCaps.adAccountLabel}` : 'Meta not connected (draft mode)'}
              tone={metaCaps?.connected ? 'success' : 'warning'}
            />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              <label className="block text-[11px] font-bold text-[#69776e] mb-1">Campaign goal</label>
              <input
                required
                value={brief.campaignGoal}
                onChange={(e) => setBrief({ ...brief, campaignGoal: e.target.value })}
                placeholder="e.g. Consultation bookings / Purchases"
                className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none focus:border-[#16834b]"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-[#69776e] mb-1">Product or service</label>
              <input
                required
                value={brief.productOrService}
                onChange={(e) => setBrief({ ...brief, productOrService: e.target.value })}
                placeholder="e.g. Comprehensive Eye Screening Package"
                className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none focus:border-[#16834b]"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-[#69776e] mb-1">Target location(s)</label>
              <input
                required
                value={brief.targetLocation}
                onChange={(e) => setBrief({ ...brief, targetLocation: e.target.value })}
                placeholder="e.g. Victoria Island & Lekki, Lagos"
                className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none focus:border-[#16834b]"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
            <div>
              <label className="block text-[11px] font-bold text-[#69776e] mb-1">
                Budget ({brief.currency})
              </label>
              <input
                type="number"
                min={100}
                required
                value={brief.budgetAmount}
                onChange={(e) => setBrief({ ...brief, budgetAmount: Number(e.target.value || 0) })}
                className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none focus:border-[#16834b]"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-[#69776e] mb-1">Budget cadence</label>
              <select
                value={brief.budgetType}
                onChange={(e) => setBrief({ ...brief, budgetType: e.target.value as any })}
                className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none"
              >
                <option value="daily">Daily budget</option>
                <option value="lifetime">Lifetime budget</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-bold text-[#69776e] mb-1">Duration (days)</label>
              <input
                type="number"
                min={1}
                max={365}
                value={brief.durationDays}
                onChange={(e) => setBrief({ ...brief, durationDays: Number(e.target.value || 14) })}
                className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none focus:border-[#16834b]"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-[#69776e] mb-1">Special Ad Category</label>
              <select
                value={brief.specialAdCategory}
                onChange={(e) => setBrief({ ...brief, specialAdCategory: e.target.value as any })}
                className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none"
              >
                <option value="NONE">None (Standard commercial)</option>
                <option value="HOUSING">Housing</option>
                <option value="EMPLOYMENT">Employment</option>
                <option value="CREDIT">Credit</option>
                <option value="ISSUES_ELECTIONS_POLITICS">Social Issues / Politics</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              <label className="block text-[11px] font-bold text-[#69776e] mb-1">Verified offer or hook</label>
              <input
                value={brief.offerOrHook}
                onChange={(e) => setBrief({ ...brief, offerOrHook: e.target.value })}
                placeholder="Only verified offers/benefits"
                className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none focus:border-[#16834b]"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-[#69776e] mb-1">Destination URL <span className="text-[#b34848]">Required</span></label>
              <input
                type="url"
                required
                value={brief.destinationUrl}
                onChange={(e) => setBrief({ ...brief, destinationUrl: e.target.value })}
                placeholder="https://yourwebsite.com/landing-page or https://wa.me/..."
                className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none focus:border-[#16834b]"
              />
              <p className="mt-1 text-[10px] leading-4 text-[#718078]">Ads open this advertiser-owned page or WhatsApp link. It will never be replaced with a DSP SMART URL.</p>
            </div>
            <div>
              <label className="block text-[11px] font-bold text-[#69776e] mb-1">Preferred CTA</label>
              <select
                value={brief.ctaPreference}
                onChange={(e) => setBrief({ ...brief, ctaPreference: e.target.value })}
                className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none"
              >
                {CTA_TYPES.map((c) => (
                  <option key={c} value={c}>
                    {c.replace(/_/g, ' ')}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-1">
            <div>
              <label className="block text-[11px] font-bold text-[#69776e] mb-1.5">
                Placement formats to generate
              </label>
              <div className="flex flex-wrap gap-2">
                {(['1:1', '4:5', '9:16', '1.91:1'] as const).map((ratio) => {
                  const checked = brief.targetFormats.includes(ratio);
                  return (
                    <label
                      key={ratio}
                      className={`px-3 py-1.5 rounded-lg border text-xs font-bold cursor-pointer inline-flex items-center gap-1.5 ${
                        checked
                          ? 'bg-[#eaf5ee] border-[#16834b] text-[#17683c]'
                          : 'bg-[#f8faf8] border-[#e6ece8] text-[#52635a]'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() =>
                          setBrief({
                            ...brief,
                            targetFormats: checked
                              ? brief.targetFormats.filter((r) => r !== ratio)
                              : [...brief.targetFormats, ratio],
                          })
                        }
                      />
                      {ratio}
                    </label>
                  );
                })}
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-bold text-[#69776e] mb-1.5">
                Attach reference images/logos from workspace library ({assets.length} available)
              </label>
              {assets.length === 0 ? (
                <p className="text-[11px] text-[#718078] m-0">
                  No uploaded brand assets yet. You can upload product/logo images in the Brand &amp; Assets tab.
                </p>
              ) : (
                <div className="flex flex-wrap gap-2 max-h-24 overflow-y-auto">
                  {assets
                    .filter((a) => a.mimeType.startsWith('image/'))
                    .slice(0, 12)
                    .map((asset) => {
                      const selected = brief.selectedReferenceAssetIds.includes(asset.id);
                      return (
                        <label
                          key={asset.id}
                          className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold cursor-pointer inline-flex items-center gap-1.5 ${
                            selected
                              ? 'bg-[#eaf5ee] border-[#16834b] text-[#17683c]'
                              : 'bg-white border-[#e6ece8] text-[#33453a]'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={selected}
                            onChange={() =>
                              setBrief({
                                ...brief,
                                selectedReferenceAssetIds: selected
                                  ? brief.selectedReferenceAssetIds.filter((id) => id !== asset.id)
                                  : [...brief.selectedReferenceAssetIds, asset.id],
                              })
                            }
                          />
                          {asset.title}
                        </label>
                      );
                    })}
                </div>
              )}
            </div>
          </div>

          {followUpQuestions.length > 0 && (
            <div className="p-4 rounded-xl bg-[#fff9ec] border border-[#f2d699] space-y-3">
              <div className="text-xs font-bold text-[#986019]">
                Paddy found {followUpQuestions.length} clarification(s) before planning:
              </div>
              {followUpQuestions.map((q) => (
                <div key={q.id} className="space-y-1">
                  <div className="text-xs font-semibold text-[#15221b]">
                    {q.question} {q.required && <span className="text-[#b34848]">*</span>}
                  </div>
                  <div className="text-[11px] text-[#718078]">{q.whyNeeded}</div>
                  <input
                    value={followUpAnswers[q.fieldKey] || ''}
                    onChange={(e) =>
                      setFollowUpAnswers({ ...followUpAnswers, [q.fieldKey]: e.target.value })
                    }
                    placeholder="Your answer..."
                    className="w-full border border-[#e6ece8] bg-white rounded-lg px-3 py-1.5 text-xs outline-none focus:border-[#16834b]"
                  />
                </div>
              ))}
            </div>
          )}

          <div className="flex flex-wrap justify-end gap-2 pt-3 border-t border-[#e6ece8]">
            <button
              type="button"
              onClick={handleCheckBrief}
              disabled={checkingBrief}
              className="px-3.5 py-2 rounded-lg border border-[#e6ece8] text-xs font-bold text-[#33453a] hover:bg-[#f5f8f6] cursor-pointer"
            >
              {checkingBrief ? 'Checking brief...' : 'Check brief gaps with Paddy'}
            </button>
            <button
              type="submit"
              disabled={planning}
              className="px-4 py-2 rounded-lg bg-[#16834b] hover:bg-[#116d3e] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              <Sparkles className="w-3.5 h-3.5" />
              {planning ? 'Paddy is architecting campaign...' : 'Generate campaign blueprint with Paddy'}
            </button>
          </div>
        </form>
      )}

      {/* Selected Campaign Blueprint Workspace */}
      {loading && !selectedBlueprint ? (
        <div className="bg-white border border-[#e6ece8] rounded-[13px] p-8 text-xs text-[#718078]">
          Loading Paddy campaign blueprints...
        </div>
      ) : !selectedBlueprint ? (
        !showBriefWizard && (
          <EmptyState
            title="No Paddy campaigns created yet"
            description="Create a campaign brief and let Paddy architect your full Meta strategy, targeting, creative specs, and visuals."
            actionLabel={canWrite ? 'Start with Paddy' : undefined}
            onAction={canWrite ? () => setShowBriefWizard(true) : undefined}
          />
        )
      ) : (
        <div className="space-y-4">
          {/* Status & Governance Bar */}
          <div className="bg-white border border-[#e6ece8] rounded-[13px] p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-[16px] font-extrabold text-[#15221b] m-0">
                  {selectedBlueprint.title}
                </h3>
                <StatusLabel
                  label={selectedBlueprint.status.replace(/_/g, ' ').toUpperCase()}
                  tone={statusTone(selectedBlueprint.status)}
                />
                {selectedBlueprint.metaIds?.campaignId && (
                  <span className="text-[11px] font-mono-num text-[#17683c] bg-[#eaf5ee] px-2 py-0.5 rounded">
                    Meta ID: {selectedBlueprint.metaIds.campaignId}
                  </span>
                )}
              </div>
              <div className="text-[11px] text-[#718078] flex flex-wrap gap-3">
                <span>Objective: {selectedBlueprint.aiBlueprint.overview?.metaObjective}</span>
                <span>
                  Approved creatives ready: {selectedApprovedCreatives.length}/{selectedBlueprint.creatives.length}
                </span>
                {selectedBlueprint.approvalHash && (
                  <span className="font-mono-num">
                    Lock hash: {selectedBlueprint.approvalHash.slice(0, 10)}
                  </span>
                )}
              </div>
              <div className="dsp-paddy-summary-grid" aria-label="Campaign launch status">
                <div className="dsp-paddy-summary-item">
                  <span>Meta ad account</span>
                  <strong>{metaCaps === null ? 'Checking connection…' : metaCaps.connected ? (metaCaps.adAccountLabel || metaCaps.adAccountId || 'Connected') : 'Connect an ad account'}</strong>
                </div>
                <div className="dsp-paddy-summary-item">
                  <span>Approved creatives</span>
                  <strong>{selectedApprovedCreatives.length} of {selectedBlueprint.creatives.length}</strong>
                </div>
                <div className="dsp-paddy-summary-item">
                  <span>Andromeda readiness</span>
                  <strong>{readiness ? `${readiness.internalReadinessPercent}% assessed` : 'Not assessed yet'}</strong>
                </div>
                <div className="dsp-paddy-summary-item">
                  <span>Launch permissions</span>
                  <strong>{canWrite && canApprove ? 'You can approve & launch' : canWrite ? 'Approver sign-off required' : 'Ad launch access restricted'}</strong>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  if (!readiness) {
                    void handleRefreshAndromedaReadiness();
                  } else {
                    setShowReadinessPanel((v) => !v);
                  }
                }}
                disabled={refreshingReadiness}
                className="px-3 py-1.5 rounded-lg border border-[#d4ebdc] bg-[#f4faf6] text-xs font-bold text-[#17683c] hover:bg-[#eaf5ee] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Gauge className="w-3.5 h-3.5" />
                {refreshingReadiness
                  ? 'Scoring readiness…'
                  : readiness
                  ? `Andromeda Readiness: ${readiness.internalReadinessPercent}%`
                  : 'Run Andromeda Readiness'}
              </button>
              <button
                type="button"
                onClick={() => setShowAuditModal(true)}
                className="px-3 py-1.5 rounded-lg border border-[#e6ece8] text-xs font-bold text-[#33453a] hover:bg-[#f5f8f6] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <History className="w-3.5 h-3.5" />
                Audit trail ({events.length})
              </button>
              {canApprove && !['approved', 'ready_for_launch', 'live', 'paused'].includes(selectedBlueprint.status) && (
                <button
                  type="button"
                  onClick={handleApproveCampaign}
                  disabled={launching}
                  className="px-3.5 py-1.5 rounded-lg bg-[#16834b] hover:bg-[#116d3e] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  Approve campaign
                </button>
              )}
              {canApprove && canWrite && ['approved', 'ready_for_launch', 'failed'].includes(selectedBlueprint.status) && (
                <button
                  type="button"
                  onClick={() => setShowLaunchModal(true)}
                  className="px-3.5 py-1.5 rounded-lg bg-[#15221b] hover:bg-[#22362b] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Rocket className="w-3.5 h-3.5" />
                  Launch to Meta...
                </button>
              )}
            </div>
          </div>

          {/* DSP SMART — ANDROMEDA READINESS & AD INTELLIGENCE ENGINE REPORT */}
          {showReadinessPanel && readiness && (
            <div className="bg-white border border-[#cfe5d6] rounded-[13px] p-5 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-[#eff3f0]">
                <div className="space-y-1 max-w-3xl">
                  <div className="flex flex-wrap items-center gap-2">
                    <h4 className="text-sm font-extrabold text-[#15221b] m-0">
                      {readiness.assessmentLabel}
                    </h4>
                    <StatusLabel
                      label={`${readiness.internalReadinessPercent}% · ${readiness.overallStatus.replace(/_/g, ' ')}`}
                      tone={
                        readiness.overallStatus === 'ready'
                          ? 'success'
                          : readiness.overallStatus === 'needs_improvement'
                          ? 'warning'
                          : 'danger'
                      }
                    />
                  </div>
                  <p className="text-[11px] text-[#718078] m-0">
                    {readiness.disclaimer}
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={handleRefreshAndromedaReadiness}
                    disabled={refreshingReadiness}
                    className="px-3 py-1.5 rounded-lg border border-[#e6ece8] text-xs font-bold text-[#33453a] hover:bg-[#f5f8f6] inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${refreshingReadiness ? 'animate-spin' : ''}`} />
                    Recalculate
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowReadinessPanel(false)}
                    className="px-2.5 py-1.5 rounded-lg text-xs font-semibold text-[#718078] hover:text-[#15221b] cursor-pointer"
                  >
                    Close
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                <div className="p-3 rounded-lg bg-[#f6faf7] border border-[#dceadf]">
                  <div className="text-[10px] font-extrabold uppercase tracking-[0.08em] text-[#16834b] mb-1">
                    What is Ready ({readiness.whatIsReady.length})
                  </div>
                  <ul className="m-0 pl-4 space-y-1 text-[11px] text-[#33453a]">
                    {readiness.whatIsReady.length > 0 ? (
                      readiness.whatIsReady.map((item, idx) => <li key={idx}>{item}</li>)
                    ) : (
                      <li>No dimensions fully verified yet.</li>
                    )}
                  </ul>
                </div>

                <div className="p-3 rounded-lg bg-[#fffaf0] border border-[#f2dca8]">
                  <div className="text-[10px] font-extrabold uppercase tracking-[0.08em] text-[#986019] mb-1">
                    Needs Improvement ({readiness.whatNeedsImprovement.length})
                  </div>
                  <ul className="m-0 pl-4 space-y-1 text-[11px] text-[#52635a]">
                    {readiness.whatNeedsImprovement.length > 0 ? (
                      readiness.whatNeedsImprovement.map((item, idx) => <li key={idx}>{item}</li>)
                    ) : (
                      <li>All verified items meet target baseline.</li>
                    )}
                  </ul>
                </div>

                <div className="p-3 rounded-lg bg-[#fff5f5] border border-[#f5c2c2]">
                  <div className="text-[10px] font-extrabold uppercase tracking-[0.08em] text-[#b34848] mb-1">
                    Missing Inputs ({readiness.whatIsMissing.length})
                  </div>
                  <ul className="m-0 pl-4 space-y-1 text-[11px] text-[#7f1d1d]">
                    {readiness.whatIsMissing.length > 0 ? (
                      readiness.whatIsMissing.map((item, idx) => <li key={idx}>{item}</li>)
                    ) : (
                      <li className="text-[#33453a]">Zero blocking inputs missing.</li>
                    )}
                  </ul>
                </div>
              </div>

              <div className="overflow-x-auto border border-[#e6ece8] rounded-xl">
                <table className="w-full border-collapse min-w-[780px] text-xs">
                  <thead>
                    <tr className="bg-[#f8faf8] text-[#77847c] text-[10px] uppercase tracking-[0.08em]">
                      <th className="text-left px-3 py-2.5 font-extrabold">Readiness Dimension</th>
                      <th className="text-left px-3 py-2.5 font-extrabold">Status</th>
                      <th className="text-right px-3 py-2.5 font-extrabold">Score</th>
                      <th className="text-left px-3 py-2.5 font-extrabold">Assessment Summary</th>
                      <th className="text-left px-3 py-2.5 font-extrabold">Human-Approved Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#edf1ee]">
                    {readiness.dimensions.map((d) => (
                      <tr key={d.key}>
                        <td className="px-3 py-2.5 font-semibold text-[#15221b]">{d.label}</td>
                        <td className="px-3 py-2.5">
                          <StatusLabel
                            label={d.status.replace(/_/g, ' ')}
                            tone={d.status === 'ready' ? 'success' : d.status === 'needs_improvement' ? 'warning' : 'danger'}
                          />
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono-num tabular-nums font-bold text-[#15221b]">
                          {d.scoreOutOf10}/10
                        </td>
                        <td className="px-3 py-2.5 text-[11px] text-[#52635a]">
                          <div className="text-[#15221b]">{d.summary}</div>
                          <div className="text-[#718078] mt-0.5">{d.reason}</div>
                        </td>
                        <td className="px-3 py-2.5 text-[11px] text-[#33453a]">{d.recommendedAction}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Verified Facts vs AI Recommendations Banner */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            <div className="bg-white border border-[#d4ebdc] rounded-[11px] p-3.5">
              <div className="text-[10px] uppercase tracking-[0.1em] font-extrabold text-[#16834b] mb-1">
                Verified Business Facts Used
              </div>
              <ul className="m-0 pl-4 text-xs text-[#33453a] space-y-0.5">
                {selectedBlueprint.verifiedFactsUsed.map((f, i) => (
                  <li key={i}>{f}</li>
                ))}
              </ul>
            </div>
            <div className="bg-white border border-[#f2d699] rounded-[11px] p-3.5">
              <div className="text-[10px] uppercase tracking-[0.1em] font-extrabold text-[#986019] mb-1">
                Paddy Recommendations &amp; Assumptions (Verify Before Launch)
              </div>
              <ul className="m-0 pl-4 text-xs text-[#52635a] space-y-0.5">
                {selectedBlueprint.assumptionsNotes.map((n, i) => (
                  <li key={i}>{n}</li>
                ))}
              </ul>
            </div>
          </div>

          {/* Guided four-stage navigation keeps the detailed sections easy to scan. */}
          <nav className="dsp-paddy-stepper" aria-label="Campaign setup stages">
            {SECTION_GROUPS.map((group, index) => {
              const isActive = activeSectionGroup.key === group.key;
              const reviewedCount = group.sections.filter((key) => {
                const reviewStatus = selectedBlueprint.sectionReviews?.[key]?.status;
                return reviewStatus === 'approved' || reviewStatus === 'human_edited';
              }).length;
              return (
                <button
                  key={group.key}
                  type="button"
                  aria-current={isActive ? 'step' : undefined}
                  onClick={() => setActiveSection(group.sections[0])}
                  className={`dsp-paddy-step ${isActive ? 'is-active' : ''}`}
                >
                  <span className="dsp-paddy-step-number">{index + 1}</span>
                  <span className="dsp-paddy-step-copy">
                    <strong>{group.label}</strong>
                    <small>{group.description}</small>
                    <em>{reviewedCount}/{group.sections.length} reviewed</em>
                  </span>
                </button>
              );
            })}
          </nav>
          <div className="dsp-paddy-subnav" aria-label={`${activeSectionGroup.label} sections`}>
            {SECTION_TABS.filter((tab) => activeSectionGroup.sections.includes(tab.key)).map((tab) => {
              const rev = selectedBlueprint.sectionReviews?.[tab.key];
              return (
                <button
                  key={tab.key}
                  type="button"
                  aria-current={activeSection === tab.key ? 'page' : undefined}
                  onClick={() => setActiveSection(tab.key)}
                  className={`dsp-paddy-subnav-item ${activeSection === tab.key ? 'is-active' : ''}`}
                >
                  <span>{tab.label}</span>
                  {rev?.status === 'human_edited' && <span className="dsp-paddy-review-dot is-edited" title="Human edited" />}
                  {rev?.status === 'approved' && <span className="dsp-paddy-review-dot is-approved" title="Section approved" />}
                </button>
              );
            })}
          </div>

          {/* Active Section Content */}
          {activeSection === 'overview' && (
            <div className="bg-white border border-[#e6ece8] rounded-[13px] p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h4 className="text-sm font-bold text-[#15221b] m-0">Campaign Overview</h4>
                <StatusLabel
                  label={selectedBlueprint.sectionReviews?.overview?.status?.replace('_', ' ') || 'ai recommended'}
                  tone="neutral"
                />
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-[#69776e] mb-1">Campaign name</label>
                  <input
                    value={selectedBlueprint.aiBlueprint.overview?.campaignName || ''}
                    onChange={(e) =>
                      replaceBlueprintInState({
                        ...selectedBlueprint,
                        aiBlueprint: {
                          ...selectedBlueprint.aiBlueprint,
                          overview: { ...selectedBlueprint.aiBlueprint.overview, campaignName: e.target.value },
                        },
                      })
                    }
                    className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-[#69776e] mb-1">Meta objective</label>
                  <select
                    value={selectedBlueprint.aiBlueprint.overview?.metaObjective || 'OUTCOME_LEADS'}
                    onChange={(e) =>
                      replaceBlueprintInState({
                        ...selectedBlueprint,
                        aiBlueprint: {
                          ...selectedBlueprint.aiBlueprint,
                          overview: { ...selectedBlueprint.aiBlueprint.overview, metaObjective: e.target.value },
                        },
                      })
                    }
                    className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs"
                  >
                    <option value="OUTCOME_LEADS">OUTCOME_LEADS</option>
                    <option value="OUTCOME_SALES">OUTCOME_SALES</option>
                    <option value="OUTCOME_TRAFFIC">OUTCOME_TRAFFIC</option>
                    <option value="OUTCOME_AWARENESS">OUTCOME_AWARENESS</option>
                    <option value="OUTCOME_ENGAGEMENT">OUTCOME_ENGAGEMENT</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-[11px] font-bold text-[#69776e] mb-1">Executive summary</label>
                <textarea
                  rows={3}
                  value={selectedBlueprint.aiBlueprint.overview?.summary || ''}
                  onChange={(e) =>
                    replaceBlueprintInState({
                      ...selectedBlueprint,
                      aiBlueprint: {
                        ...selectedBlueprint.aiBlueprint,
                        overview: { ...selectedBlueprint.aiBlueprint.overview, summary: e.target.value },
                      },
                    })
                  }
                  className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs"
                />
              </div>
              {canWrite && (
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    disabled={savingSection}
                    onClick={() => handleSaveSection('overview', selectedBlueprint.aiBlueprint.overview, 'human_edited')}
                    className="px-4 py-2 rounded-lg bg-[#16834b] text-white text-xs font-bold cursor-pointer"
                  >
                    Save overview changes
                  </button>
                </div>
              )}
            </div>
          )}

          {activeSection === 'strategy' && (
            <div className="bg-white border border-[#e6ece8] rounded-[13px] p-5 space-y-3">
              <h4 className="text-sm font-bold text-[#15221b] m-0">Funnel Strategy &amp; KPI Benchmarks</h4>
              <div>
                <label className="block text-[11px] font-bold text-[#69776e] mb-1">Funnel architecture</label>
                <textarea
                  rows={3}
                  value={selectedBlueprint.aiBlueprint.strategy?.funnelArchitecture || ''}
                  onChange={(e) =>
                    replaceBlueprintInState({
                      ...selectedBlueprint,
                      aiBlueprint: {
                        ...selectedBlueprint.aiBlueprint,
                        strategy: { ...selectedBlueprint.aiBlueprint.strategy, funnelArchitecture: e.target.value },
                      },
                    })
                  }
                  className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-[#69776e] mb-1">Positioning angle</label>
                <textarea
                  rows={2}
                  value={selectedBlueprint.aiBlueprint.strategy?.positioningAngle || ''}
                  onChange={(e) =>
                    replaceBlueprintInState({
                      ...selectedBlueprint,
                      aiBlueprint: {
                        ...selectedBlueprint.aiBlueprint,
                        strategy: { ...selectedBlueprint.aiBlueprint.strategy, positioningAngle: e.target.value },
                      },
                    })
                  }
                  className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs"
                />
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                {(selectedBlueprint.aiBlueprint.strategy?.kpiBenchmarks || []).map((k, idx) => (
                  <div key={idx} className="p-3 rounded-lg bg-[#f8faf8] border border-[#e6ece8]">
                    <div className="text-[11px] font-bold text-[#718078]">{k.metric}</div>
                    <div className="text-sm font-extrabold text-[#15221b] my-0.5">{k.target}</div>
                    <div className="text-[11px] text-[#52635a]">{k.rationale}</div>
                  </div>
                ))}
              </div>
              {canWrite && (
                <div className="flex justify-end">
                  <button
                    type="button"
                    disabled={savingSection}
                    onClick={() => handleSaveSection('strategy', selectedBlueprint.aiBlueprint.strategy, 'human_edited')}
                    className="px-4 py-2 rounded-lg bg-[#16834b] text-white text-xs font-bold cursor-pointer"
                  >
                    Save strategy
                  </button>
                </div>
              )}
            </div>
          )}

          {activeSection === 'conversion' && (
            <div className="bg-white border border-[#e6ece8] rounded-[13px] p-5 space-y-3">
              <h4 className="text-sm font-bold text-[#15221b] m-0">
                Conversion Setup, Facebook Page &amp; Meta Pixel / Dataset
              </h4>
              {metaCaps?.warnings && metaCaps.warnings.length > 0 && (
                <div className="p-3 rounded-lg bg-[#fff9ec] border border-[#f2d699] text-xs text-[#986019]">
                  {metaCaps.warnings.join(' ')}
                </div>
              )}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-[#69776e] mb-1">
                    Facebook Page (required for Meta Ad Creatives)
                  </label>
                  {metaCaps?.pages && metaCaps.pages.length > 0 ? (
                    <select
                      value={selectedBlueprint.aiBlueprint.conversion?.pageId || ''}
                      onChange={(e) =>
                        replaceBlueprintInState({
                          ...selectedBlueprint,
                          aiBlueprint: {
                            ...selectedBlueprint.aiBlueprint,
                            conversion: { ...selectedBlueprint.aiBlueprint.conversion, pageId: e.target.value || null },
                          },
                        })
                      }
                      className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs"
                    >
                      <option value="">Select Facebook Page...</option>
                      {metaCaps.pages.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} ({p.id})
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      value={selectedBlueprint.aiBlueprint.conversion?.pageId || ''}
                      onChange={(e) =>
                        replaceBlueprintInState({
                          ...selectedBlueprint,
                          aiBlueprint: {
                            ...selectedBlueprint.aiBlueprint,
                            conversion: { ...selectedBlueprint.aiBlueprint.conversion, pageId: e.target.value || null },
                          },
                        })
                      }
                      placeholder="Enter verified Facebook Page ID (numeric)"
                      className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs"
                    />
                  )}
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-[#69776e] mb-1">
                    Meta Pixel / Dataset ID
                  </label>
                  {metaCaps?.pixels && metaCaps.pixels.length > 0 ? (
                    <select
                      value={selectedBlueprint.aiBlueprint.conversion?.pixelOrDatasetId || ''}
                      onChange={(e) =>
                        replaceBlueprintInState({
                          ...selectedBlueprint,
                          aiBlueprint: {
                            ...selectedBlueprint.aiBlueprint,
                            conversion: {
                              ...selectedBlueprint.aiBlueprint.conversion,
                              pixelOrDatasetId: e.target.value || null,
                            },
                          },
                        })
                      }
                      className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs"
                    >
                      <option value="">No pixel (traffic/leads form)</option>
                      {metaCaps.pixels.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} ({p.id})
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      value={selectedBlueprint.aiBlueprint.conversion?.pixelOrDatasetId || ''}
                      onChange={(e) =>
                        replaceBlueprintInState({
                          ...selectedBlueprint,
                          aiBlueprint: {
                            ...selectedBlueprint.aiBlueprint,
                            conversion: {
                              ...selectedBlueprint.aiBlueprint.conversion,
                              pixelOrDatasetId: e.target.value || null,
                            },
                          },
                        })
                      }
                      placeholder="Optional Pixel ID"
                      className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs"
                    />
                  )}
                </div>
              </div>

              {/* Conversion Signal & CAPI Ladder */}
              {readiness?.conversionSignals && (
                <div className="pt-3 border-t border-[#eff3f0] space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs font-bold text-[#15221b] inline-flex items-center gap-1.5">
                      <Activity className="w-3.5 h-3.5 text-[#16834b]" />
                      Conversion Signal Intelligence &amp; CAPI Inspection
                    </div>
                    <span className="text-[11px] font-semibold text-[#17683c]">
                      Recommended optimization event: {readiness.conversionSignals.recommendedOptimizationEvent}
                    </span>
                  </div>

                  <div className="p-3 rounded-lg bg-[#fffaf0] border border-[#f2dca8] text-xs text-[#784910]">
                    {readiness.conversionSignals.honestLimitationNotice}
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 text-[11px]">
                    <div className="p-2.5 rounded-lg bg-[#f8faf8] border border-[#e6ece8]">
                      <div className="text-[#718078]">Conversions API / Deduplication</div>
                      <div className="font-bold text-[#15221b] mt-0.5">
                        {readiness.conversionSignals.conversionsApiStatus.replace(/_/g, ' ')} ·{' '}
                        {readiness.conversionSignals.deduplicationReadiness.replace(/_/g, ' ')}
                      </div>
                    </div>
                    <div className="p-2.5 rounded-lg bg-[#f8faf8] border border-[#e6ece8]">
                      <div className="text-[#718078]">Landing Page Verification</div>
                      <div className="font-bold text-[#15221b] mt-0.5">
                        {readiness.conversionSignals.landingPageStatus.replace(/_/g, ' ')}
                      </div>
                    </div>
                    <div className="p-2.5 rounded-lg bg-[#f8faf8] border border-[#e6ece8]">
                      <div className="text-[#718078]">CRM Outcomes Connected</div>
                      <div className="font-bold text-[#15221b] mt-0.5">
                        {readiness.conversionSignals.crmSummary.qualifiedLeads} qualified /{' '}
                        {readiness.conversionSignals.crmSummary.wonDealsCount} won (
                        {readiness.conversionSignals.crmSummary.totalContacts} contacts)
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 text-[11px]">
                    {readiness.conversionSignals.funnelSignalLadder.map((step) => (
                      <div
                        key={step.level}
                        className={`p-2.5 rounded-lg border ${
                          step.available
                            ? 'bg-[#f6faf7] border-[#cfe5d6]'
                            : 'bg-[#fbfcfb] border-[#e6ece8] opacity-80'
                        }`}
                      >
                        <div className="font-bold text-[#15221b] flex items-center justify-between gap-1">
                          <span>{step.label}</span>
                          <span className={step.available ? 'text-[#16834b]' : 'text-[#718078]'}>
                            {step.available ? 'Ready' : 'Unverified'}
                          </span>
                        </div>
                        <div className="text-[#718078] mt-1">{step.evidence}</div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {canWrite && (
                <div className="flex justify-end">
                  <button
                    type="button"
                    disabled={savingSection}
                    onClick={() =>
                      handleSaveSection('conversion', selectedBlueprint.aiBlueprint.conversion, 'human_edited')
                    }
                    className="px-4 py-2 rounded-lg bg-[#16834b] text-white text-xs font-bold cursor-pointer"
                  >
                    Save conversion setup
                  </button>
                </div>
              )}
            </div>
          )}

          {activeSection === 'audiences' && (
            <div className="space-y-4">
              <div className="bg-white border border-[#e6ece8] rounded-[13px] p-5 space-y-3">
                <h4 className="text-sm font-bold text-[#15221b] m-0">
                  Deep Audience Intelligence &amp; Meta Targeting
                </h4>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {(selectedBlueprint.aiBlueprint.audiences?.personas || []).map((p, idx) => (
                    <div key={idx} className="p-3.5 rounded-xl bg-[#f8faf8] border border-[#e6ece8] space-y-1">
                      <div className="text-xs font-extrabold text-[#15221b]">{p.name}</div>
                      <p className="text-xs text-[#52635a] m-0">{p.summary}</p>
                      <div className="text-[11px] text-[#718078]">
                        <strong>Pain points:</strong> {p.painPoints?.join(', ')}
                      </div>
                      <div className="text-[11px] text-[#17683c]">
                        <strong>Messaging angle:</strong> {p.messagingAngle}
                      </div>
                    </div>
                  ))}
                </div>

                {/* Live Meta Interest Search Lookup */}
                <div className="pt-3 border-t border-[#e6ece8] flex flex-wrap items-center gap-2">
                  <input
                    value={interestSearchQuery}
                    onChange={(e) => setInterestSearchQuery(e.target.value)}
                    placeholder="Verify Meta interest ID (e.g. Ophthalmology, Skincare, Business)..."
                    className="flex-1 min-w-[220px] border border-[#e6ece8] rounded-lg px-3 py-1.5 text-xs"
                  />
                  <button
                    type="button"
                    onClick={handleSearchInterests}
                    className="px-3 py-1.5 rounded-lg border border-[#e6ece8] text-xs font-bold text-[#33453a] inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Search className="w-3.5 h-3.5" />
                    Lookup Meta Interest
                  </button>
                  {interestResults.map((ir, idx) => (
                    <span
                      key={idx}
                      className="px-2 py-1 rounded bg-[#eaf5ee] text-[#17683c] text-[11px] font-semibold"
                    >
                      {ir.name} {ir.id ? `(#${ir.id})` : '(unverified)'}
                    </span>
                  ))}
                </div>
              </div>

              {(selectedBlueprint.aiBlueprint.audiences?.adSets || []).map((adSet, idx) => (
                <div key={adSet.key || idx} className="bg-white border border-[#e6ece8] rounded-[13px] p-4 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <strong className="text-xs text-[#15221b]">{adSet.name}</strong>
                    <div className="flex flex-wrap items-center gap-2">
                      {canWrite && (
                        <select
                          value={adSet.targetingAutomationMode || 'advantage_plus_audience'}
                          disabled={selectedBlueprint.briefInput?.specialAdCategory !== 'NONE'}
                          onChange={(e) => {
                            const updatedAdSets = [...(selectedBlueprint.aiBlueprint.audiences?.adSets || [])];
                            updatedAdSets[idx] = {
                              ...updatedAdSets[idx],
                              targetingAutomationMode: e.target.value as any,
                            };
                            replaceBlueprintInState({
                              ...selectedBlueprint,
                              aiBlueprint: {
                                ...selectedBlueprint.aiBlueprint,
                                audiences: {
                                  ...selectedBlueprint.aiBlueprint.audiences,
                                  adSets: updatedAdSets,
                                },
                              },
                            });
                          }}
                          className="border border-[#dce5df] rounded-lg px-2 py-1 text-[11px] bg-white disabled:opacity-60"
                        >
                          <option value="advantage_plus_audience">Advantage+ Audience (Automated)</option>
                          <option value="original_manual_audience">Original Manual Audience</option>
                        </select>
                      )}
                      <span className="text-[11px] font-mono-num text-[#16834b] font-bold">
                        Daily: {selectedBlueprint.aiBlueprint.budget?.currency} {adSet.dailyBudgetAmount} · {adSet.optimizationGoal}
                      </span>
                    </div>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-2 text-[11px] text-[#52635a]">
                    <div>
                      <strong>Geo:</strong> {adSet.targeting?.geoLocations?.map((g) => g.name).join(', ')}
                    </div>
                    <div>
                      <strong>Age / Gender:</strong> {adSet.targeting?.ageMin}–{adSet.targeting?.ageMax} · {adSet.targeting?.genders?.join(', ')}
                    </div>
                    <div>
                      <strong>Interests:</strong>{' '}
                      {adSet.targeting?.interests
                        ?.map((i) => (i.verifiedWithMeta ? `${i.name} ✓` : i.name))
                        .join(', ') || 'Broad'}
                    </div>
                  </div>
                  <div className="text-[11px] text-[#65746a] bg-[#f7faf8] border border-[#e7eee9] rounded-lg px-3 py-2">
                    {adSet.targetingAutomationMode === 'advantage_plus_audience'
                      ? 'Advantage+ Audience: age and gender are suggestions. Meta may reach beyond these preferences to improve delivery.'
                      : 'Manual audience: the selected age, gender and eligible interest settings are applied as targeting controls.'}
                  </div>
                  {adSet.targeting?.exclusions?.length > 0 && (
                    <div className="text-[11px] text-[#718078]">
                      <strong>Exclusions:</strong> {adSet.targeting.exclusions.join(', ')}
                    </div>
                  )}
                  {adSet.targeting?.specialAdCategoryComplianceNote && (
                    <div className="text-[11px] text-[#986019] bg-[#fff9ec] px-2.5 py-1 rounded">
                      {adSet.targeting.specialAdCategoryComplianceNote}
                    </div>
                  )}
                </div>
              ))}

              {readiness?.advantagePlus && (
                <div className="bg-white border border-[#e6ece8] rounded-[13px] p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h5 className="text-xs font-bold text-[#15221b] m-0">
                        Advantage+ vs Manual Automation Evaluation
                      </h5>
                      <p className="text-[11px] text-[#718078] m-0 mt-0.5">
                        {readiness.advantagePlus.specialAdCategoryImpact}
                      </p>
                    </div>
                    {canWrite && (
                      <button
                        type="button"
                        disabled={savingSection}
                        onClick={() =>
                          handleSaveSection('audiences', selectedBlueprint.aiBlueprint.audiences, 'human_edited')
                        }
                        className="px-3.5 py-1.5 rounded-lg bg-[#16834b] text-white text-xs font-bold cursor-pointer"
                      >
                        Save audience settings
                      </button>
                    )}
                  </div>
                  <div className="overflow-x-auto border border-[#eff3f0] rounded-lg">
                    <table className="w-full border-collapse min-w-[680px] text-[11px]">
                      <thead>
                        <tr className="bg-[#f8faf8] text-[#77847c] text-[10px] uppercase tracking-[0.08em]">
                          <th className="text-left px-3 py-2 font-extrabold">Capability</th>
                          <th className="text-left px-3 py-2 font-extrabold">Automated (Advantage+)</th>
                          <th className="text-left px-3 py-2 font-extrabold">Manual Control</th>
                          <th className="text-left px-3 py-2 font-extrabold">Recommendation</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#edf1ee]">
                        {readiness.advantagePlus.comparisonRows.map((row) => (
                          <tr key={row.capability}>
                            <td className="px-3 py-2 font-bold text-[#15221b]">{row.capability}</td>
                            <td className="px-3 py-2 text-[#52635a]">{row.automatedOption}</td>
                            <td className="px-3 py-2 text-[#52635a]">{row.manualOption}</td>
                            <td className="px-3 py-2">
                              <span className="font-bold text-[#16834b] uppercase">{row.recommended}</span>
                              <div className="text-[#718078] mt-0.5">{row.rationale}</div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}

          {activeSection === 'budget' && (
            <div className="bg-white border border-[#e6ece8] rounded-[13px] p-5 space-y-3">
              <h4 className="text-sm font-bold text-[#15221b] m-0">Budget &amp; Bidding Structure</h4>
              <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-[#69776e] mb-1">Budget level</label>
                  <select
                    value={selectedBlueprint.aiBlueprint.budget?.budgetLevel || 'ABO'}
                    onChange={(e) =>
                      replaceBlueprintInState({
                        ...selectedBlueprint,
                        aiBlueprint: {
                          ...selectedBlueprint.aiBlueprint,
                          budget: { ...selectedBlueprint.aiBlueprint.budget, budgetLevel: e.target.value as any },
                        },
                      })
                    }
                    className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs"
                  >
                    <option value="ABO">Ad Set Budget (ABO)</option>
                    <option value="CBO">Campaign Budget (CBO)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-[#69776e] mb-1">
                    Daily budget ({selectedBlueprint.aiBlueprint.budget?.currency})
                  </label>
                  <input
                    type="number"
                    value={selectedBlueprint.aiBlueprint.budget?.dailyBudgetAmount || 0}
                    onChange={(e) =>
                      replaceBlueprintInState({
                        ...selectedBlueprint,
                        aiBlueprint: {
                          ...selectedBlueprint.aiBlueprint,
                          budget: {
                            ...selectedBlueprint.aiBlueprint.budget,
                            dailyBudgetAmount: Number(e.target.value || 0),
                          },
                        },
                      })
                    }
                    className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-[#69776e] mb-1">Bid strategy</label>
                  <input
                    value={selectedBlueprint.aiBlueprint.budget?.bidStrategy || 'LOWEST_COST_WITHOUT_CAP'}
                    onChange={(e) =>
                      replaceBlueprintInState({
                        ...selectedBlueprint,
                        aiBlueprint: {
                          ...selectedBlueprint.aiBlueprint,
                          budget: { ...selectedBlueprint.aiBlueprint.budget, bidStrategy: e.target.value },
                        },
                      })
                    }
                    className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-[#69776e] mb-1">Duration (days)</label>
                  <input
                    type="number"
                    value={selectedBlueprint.aiBlueprint.budget?.durationDays || 14}
                    onChange={(e) =>
                      replaceBlueprintInState({
                        ...selectedBlueprint,
                        aiBlueprint: {
                          ...selectedBlueprint.aiBlueprint,
                          budget: {
                            ...selectedBlueprint.aiBlueprint.budget,
                            durationDays: Number(e.target.value || 14),
                          },
                        },
                      })
                    }
                    className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs"
                  />
                </div>
              </div>
              {canWrite && (
                <div className="flex justify-end">
                  <button
                    type="button"
                    disabled={savingSection}
                    onClick={() => handleSaveSection('budget', selectedBlueprint.aiBlueprint.budget, 'human_edited')}
                    className="px-4 py-2 rounded-lg bg-[#16834b] text-white text-xs font-bold cursor-pointer"
                  >
                    Save budget changes
                  </button>
                </div>
              )}
            </div>
          )}

          {activeSection === 'placements' && (
            <div className="bg-white border border-[#e6ece8] rounded-[13px] p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-sm font-bold text-[#15221b] m-0">Meta Placements &amp; Creative Enhancements</h4>
                {canWrite && (
                  <select
                    value={selectedBlueprint.aiBlueprint.placements?.mode || 'advantage_plus'}
                    onChange={(e) =>
                      replaceBlueprintInState({
                        ...selectedBlueprint,
                        aiBlueprint: {
                          ...selectedBlueprint.aiBlueprint,
                          placements: {
                            ...selectedBlueprint.aiBlueprint.placements,
                            mode: e.target.value as 'advantage_plus' | 'manual',
                          },
                        },
                      })
                    }
                    className="border border-[#e6ece8] rounded-lg px-3 py-1.5 text-xs bg-white"
                  >
                    <option value="advantage_plus">Advantage+ Placements (Recommended)</option>
                    <option value="manual">Manual Placement Control</option>
                  </select>
                )}
              </div>
              <p className="text-xs text-[#52635a] m-0">
                Mode: <strong>{selectedBlueprint.aiBlueprint.placements?.mode || 'advantage_plus'}</strong> —{' '}
                {selectedBlueprint.aiBlueprint.placements?.rationale}
              </p>
              <label className="flex items-start gap-2 p-3 rounded-lg bg-[#f8faf8] border border-[#e6ece8] text-xs cursor-pointer">
                <input
                  type="checkbox"
                  checked={
                    selectedBlueprint.aiBlueprint.placements?.mode !== 'manual' ||
                    selectedBlueprint.aiBlueprint.placements?.includeThreadsFeed !== false
                  }
                  disabled={!canWrite || selectedBlueprint.aiBlueprint.placements?.mode !== 'manual'}
                  onChange={(e) => {
                    const currentPlacements = selectedBlueprint.aiBlueprint.placements;
                    const selected = currentPlacements?.selectedPlacements || [];
                    const includeThreadsFeed = e.target.checked;
                    const nextSelected = includeThreadsFeed
                      ? Array.from(new Set([...selected, 'Instagram Feed', 'Threads Feed']))
                      : selected.filter((placement) => placement !== 'Threads Feed');
                    replaceBlueprintInState({
                      ...selectedBlueprint,
                      aiBlueprint: {
                        ...selectedBlueprint.aiBlueprint,
                        placements: {
                          ...currentPlacements,
                          includeThreadsFeed,
                          selectedPlacements: nextSelected,
                        },
                      },
                    });
                  }}
                />
                <span>
                  <strong className="text-[#15221b] block">Include Threads Feed</strong>
                  <span className="text-[11px] text-[#718078]">
                    Advantage+ lets Meta choose eligible placements automatically. In Manual mode, Threads Feed is added alongside Instagram Feed, as required by Meta.
                  </span>
                </span>
              </label>
              <div className="flex flex-wrap gap-2">
                {(selectedBlueprint.aiBlueprint.placements?.selectedPlacements || []).map((pl, i) => (
                  <span key={i} className="px-3 py-1 rounded-lg bg-[#f5f8f6] border border-[#e6ece8] text-xs font-semibold text-[#15221b]">
                    {pl}
                  </span>
                ))}
              </div>
              <label className="flex items-start gap-2 p-3 rounded-lg bg-[#f8faf8] border border-[#e6ece8] text-xs cursor-pointer">
                <input
                  type="checkbox"
                  checked={selectedBlueprint.aiBlueprint.placements?.advantagePlusCreativeEnhancements !== false}
                  onChange={(e) =>
                    replaceBlueprintInState({
                      ...selectedBlueprint,
                      aiBlueprint: {
                        ...selectedBlueprint.aiBlueprint,
                        placements: {
                          ...selectedBlueprint.aiBlueprint.placements,
                          advantagePlusCreativeEnhancements: e.target.checked,
                        },
                      },
                    })
                  }
                />
                <span>
                  <strong className="text-[#15221b] block">Opt-in Advantage+ Creative Standard Enhancements</strong>
                  <span className="text-[11px] text-[#718078]">
                    Allows Meta’s safe aspect/lighting enhancements while keeping your approved composited final creatives intact.
                  </span>
                </span>
              </label>
              {canWrite && (
                <div className="flex justify-end">
                  <button
                    type="button"
                    disabled={savingSection}
                    onClick={() =>
                      handleSaveSection('placements', selectedBlueprint.aiBlueprint.placements, 'human_edited')
                    }
                    className="px-4 py-2 rounded-lg bg-[#16834b] text-white text-xs font-bold cursor-pointer"
                  >
                    Save placement configuration
                  </button>
                </div>
              )}
            </div>
          )}

          {activeSection === 'creative_concepts' && (
            <div className="space-y-3">
              {readiness?.creativeDiversity && (
                <div className="bg-white border border-[#cfe5d6] rounded-[13px] p-4 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs font-bold text-[#15221b]">
                      Creative Diversity Portfolio ({readiness.creativeDiversity.budgetTier.replace(/_/g, ' ')})
                    </div>
                    <StatusLabel
                      label={readiness.creativeDiversity.diversityStatus.replace(/_/g, ' ')}
                      tone={
                        readiness.creativeDiversity.diversityStatus === 'strong'
                          ? 'success'
                          : readiness.creativeDiversity.diversityStatus === 'moderate'
                          ? 'warning'
                          : 'danger'
                      }
                    />
                  </div>
                  <p className="text-[11px] text-[#52635a] m-0">
                    {readiness.creativeDiversity.scalingRationale} · Unique hooks:{' '}
                    <strong>{readiness.creativeDiversity.uniqueHooksCount}</strong> · Target concepts:{' '}
                    <strong>{readiness.creativeDiversity.recommendedConceptCount}</strong> · Formats covered:{' '}
                    <strong>{readiness.creativeDiversity.uniqueFormatsCount}</strong>
                  </p>
                  {readiness.creativeDiversity.nearDuplicateWarnings.length > 0 && (
                    <div className="p-2.5 rounded-lg bg-[#fffaf0] border border-[#f2dca8] text-[11px] text-[#986019]">
                      {readiness.creativeDiversity.nearDuplicateWarnings.join(' ')}
                    </div>
                  )}
                </div>
              )}
              {(selectedBlueprint.aiBlueprint.creativeConcepts || []).map((c) => (
                <div key={c.conceptKey} className="bg-white border border-[#e6ece8] rounded-[13px] p-5 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <h4 className="text-sm font-bold text-[#15221b] m-0">{c.conceptName}</h4>
                      {c.archetype && (
                        <StatusLabel label={c.archetype.replace(/_/g, ' ')} tone="neutral" />
                      )}
                    </div>
                    <span className="text-[11px] text-[#16834b] font-bold">{c.placementRecommendation}</span>
                  </div>
                  {c.hook && (
                    <div className="text-xs font-semibold text-[#15221b]">
                      Opening Hook: <span className="font-normal text-[#33453a]">{c.hook}</span>
                    </div>
                  )}
                  <p className="text-xs text-[#52635a] m-0">{c.angle}</p>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-2 text-[11px] bg-[#f8faf8] border border-[#e6ece8] rounded-lg p-3">
                    <div><strong>Subject Focus:</strong> {c.creativeSpec?.subjectFocus}</div>
                    <div><strong>Lighting &amp; Mood:</strong> {c.creativeSpec?.lightingMood}</div>
                    <div><strong>Safe Zones:</strong> {c.creativeSpec?.safeZonesForTextOverlay}</div>
                    <div><strong>Brand Elements:</strong> {c.creativeSpec?.brandElementsToInclude?.join(', ')}</div>
                    <div><strong>CTA Alignment:</strong> {c.creativeSpec?.ctaAlignment}</div>
                    <div><strong>Motivation / Persona:</strong> {c.customerMotivation || c.creativeSpec?.targetAudiencePersona}</div>
                  </div>
                </div>
              ))}
            </div>
          )}

          {activeSection === 'ad_copy' && (
            <div className="space-y-3">
              {(selectedBlueprint.aiBlueprint.adCopy?.variants || []).map((v, idx) => (
                <div key={v.conceptKey || idx} className="bg-white border border-[#e6ece8] rounded-[13px] p-5 space-y-3">
                  <div className="text-xs font-bold text-[#16834b] uppercase">
                    Copy Variant — {v.conceptKey}
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-[#69776e] mb-1">Primary text</label>
                    <textarea
                      rows={3}
                      value={v.primaryText}
                      onChange={(e) => {
                        const copy = [...(selectedBlueprint.aiBlueprint.adCopy?.variants || [])];
                        copy[idx] = { ...copy[idx], primaryText: e.target.value };
                        replaceBlueprintInState({
                          ...selectedBlueprint,
                          aiBlueprint: { ...selectedBlueprint.aiBlueprint, adCopy: { variants: copy } },
                        });
                      }}
                      className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs"
                    />
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-[11px] font-bold text-[#69776e] mb-1">Headline</label>
                      <input
                        value={v.headline}
                        onChange={(e) => {
                          const copy = [...(selectedBlueprint.aiBlueprint.adCopy?.variants || [])];
                          copy[idx] = { ...copy[idx], headline: e.target.value };
                          replaceBlueprintInState({
                            ...selectedBlueprint,
                            aiBlueprint: { ...selectedBlueprint.aiBlueprint, adCopy: { variants: copy } },
                          });
                        }}
                        className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-[#69776e] mb-1">CTA type</label>
                      <select
                        value={v.ctaType}
                        onChange={(e) => {
                          const copy = [...(selectedBlueprint.aiBlueprint.adCopy?.variants || [])];
                          copy[idx] = { ...copy[idx], ctaType: e.target.value };
                          replaceBlueprintInState({
                            ...selectedBlueprint,
                            aiBlueprint: { ...selectedBlueprint.aiBlueprint, adCopy: { variants: copy } },
                          });
                        }}
                        className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs"
                      >
                        {CTA_TYPES.map((ct) => (
                          <option key={ct} value={ct}>{ct}</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-[#69776e] mb-1">Destination URL</label>
                      <input
                        value={v.destinationUrl}
                        onChange={(e) => {
                          const copy = [...(selectedBlueprint.aiBlueprint.adCopy?.variants || [])];
                          copy[idx] = { ...copy[idx], destinationUrl: e.target.value };
                          replaceBlueprintInState({
                            ...selectedBlueprint,
                            aiBlueprint: { ...selectedBlueprint.aiBlueprint, adCopy: { variants: copy } },
                          });
                        }}
                        className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs"
                      />
                    </div>
                  </div>
                </div>
              ))}
              {canWrite && (
                <div className="flex justify-end">
                  <button
                    type="button"
                    disabled={savingSection}
                    onClick={() => handleSaveSection('ad_copy', selectedBlueprint.aiBlueprint.adCopy, 'human_edited')}
                    className="px-4 py-2 rounded-lg bg-[#16834b] text-white text-xs font-bold cursor-pointer"
                  >
                    Save ad copy variants
                  </button>
                </div>
              )}
            </div>
          )}

          {/* SECTION 9: PADDY AI CREATIVE STUDIO */}
          {activeSection === 'creatives' && (
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
              {selectedBlueprint.creatives.map((creative) => {
                const isBusy = busyCreativeId === creative.id;
                const displayAssetId = creative.finalAssetId || creative.baseAssetId;
                return (
                  <div
                    key={creative.id}
                    className="bg-white border border-[#e6ece8] rounded-[13px] p-4 space-y-3 shadow-[0_10px_35px_rgba(23,49,34,0.04)]"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <strong className="text-sm text-[#15221b]">{creative.conceptName}</strong>
                          <span className="text-[11px] font-mono-num px-2 py-0.5 rounded bg-[#f0f4f1] text-[#33453a]">
                            {creative.aspectRatio} · {creative.dimensions}
                          </span>
                        </div>
                        <div className="text-[11px] text-[#718078] mt-0.5">
                          {creative.placementRecommendation} · v{creative.versionNumber}
                        </div>
                      </div>
                      <StatusLabel
                        label={creative.status.replace(/_/g, ' ')}
                        tone={statusTone(creative.status)}
                      />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-[200px_1fr] gap-3">
                      <div className="bg-[#f4f7f5] border border-[#e6ece8] rounded-[10px] aspect-square overflow-hidden flex items-center justify-center relative">
                        {displayAssetId ? (
                          <AuthenticatedAssetImage
                            assetId={displayAssetId}
                            alt={creative.conceptName}
                            className="w-full h-full object-cover"
                            fallback={<span className="text-[11px] text-[#718078]">Loading image...</span>}
                          />
                        ) : (
                          <div className="p-3 text-center text-[11px] text-[#718078]">
                            Not generated yet. Click Generate Visual below.
                          </div>
                        )}
                      </div>

                      <div className="space-y-2 min-w-0">
                        <div>
                          <label className="block text-[10px] font-bold uppercase text-[#69776e] mb-0.5">
                            Editable AI image prompt
                          </label>
                          <textarea
                            rows={3}
                            value={creative.generationPrompt}
                            onChange={(e) =>
                              replaceCreativeInState({ ...creative, generationPrompt: e.target.value })
                            }
                            className="w-full border border-[#e6ece8] rounded-lg px-2.5 py-1.5 text-[11px] outline-none focus:border-[#16834b]"
                          />
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <div>
                            <label className="block text-[10px] font-bold uppercase text-[#69776e] mb-0.5">
                              Headline
                            </label>
                            <input
                              value={creative.headline}
                              onChange={(e) =>
                                replaceCreativeInState({ ...creative, headline: e.target.value })
                              }
                              onBlur={() =>
                                handleUpdateCreativeFields(creative.id, { headline: creative.headline })
                              }
                              className="w-full border border-[#e6ece8] rounded-lg px-2.5 py-1 text-xs"
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] font-bold uppercase text-[#69776e] mb-0.5">
                              CTA
                            </label>
                            <select
                              value={creative.ctaType}
                              onChange={(e) =>
                                handleUpdateCreativeFields(creative.id, { ctaType: e.target.value })
                              }
                              className="w-full border border-[#e6ece8] rounded-lg px-2 py-1 text-xs"
                            >
                              {CTA_TYPES.map((ct) => (
                                <option key={ct} value={ct}>{ct}</option>
                              ))}
                            </select>
                          </div>
                        </div>

                        <div>
                          <label className="block text-[10px] font-bold uppercase text-[#69776e] mb-0.5">
                            Primary copy
                          </label>
                          <textarea
                            rows={2}
                            value={creative.primaryText}
                            onChange={(e) =>
                              replaceCreativeInState({ ...creative, primaryText: e.target.value })
                            }
                            onBlur={() =>
                              handleUpdateCreativeFields(creative.id, { primaryText: creative.primaryText })
                            }
                            className="w-full border border-[#e6ece8] rounded-lg px-2.5 py-1 text-[11px]"
                          />
                        </div>

                        {creative.referenceAssetsUsed.length > 0 && (
                          <div className="text-[10px] text-[#17683c]">
                            Grounded with {creative.referenceAssetsUsed.length} workspace reference asset(s).
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Generation, Editing & Compositor Controls */}
                    {canWrite && (
                      <div className="space-y-2 pt-2 border-t border-[#eef2ef]">
                        <div className="flex flex-wrap gap-1.5">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleGenerateCreative(creative, 'standard')}
                            className="px-3 py-1.5 rounded-lg bg-[#16834b] hover:bg-[#116d3e] text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                          >
                            <Wand2 className="w-3 h-3" />
                            {isBusy ? 'Working...' : displayAssetId ? 'Regenerate' : 'Generate visual'}
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleGenerateCreative(creative, 'pro')}
                            className="px-2.5 py-1.5 rounded-lg border border-[#d4ebdc] bg-[#eaf5ee] text-[#17683c] text-[11px] font-bold cursor-pointer disabled:opacity-50"
                          >
                            Pro model
                          </button>
                          {displayAssetId && (
                            <button
                              type="button"
                              onClick={() => setCompositorCreative(creative)}
                              className="px-2.5 py-1.5 rounded-lg border border-[#e6ece8] text-[#15221b] hover:bg-[#f5f8f6] text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Sliders className="w-3 h-3" />
                              Overlay &amp; Safe Zones
                            </button>
                          )}
                          <label className="px-2.5 py-1.5 rounded-lg border border-[#e6ece8] text-[#33453a] hover:bg-[#f5f8f6] text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer">
                            <Upload className="w-3 h-3" />
                            Replace file
                            <input
                              type="file"
                              accept="image/png,image/jpeg,image/webp"
                              className="hidden"
                              onChange={(e) => {
                                const f = e.target.files?.[0];
                                if (f) void handleReplaceCreativeUpload(creative.id, f);
                              }}
                            />
                          </label>
                          {creative.baseAssetId && creative.aspectRatio !== '9:16' && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleAdaptAspectRatio(creative, '9:16')}
                              className="px-2.5 py-1.5 rounded-lg border border-[#e6ece8] text-[#33453a] hover:bg-[#f5f8f6] text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Layers className="w-3 h-3" />
                              + 9:16 Story
                            </button>
                          )}
                        </div>

                        {creative.baseAssetId && (
                          <div className="flex gap-1.5">
                            <input
                              value={editPromptByCreative[creative.id] || ''}
                              onChange={(e) =>
                                setEditPromptByCreative({
                                  ...editPromptByCreative,
                                  [creative.id]: e.target.value,
                                })
                              }
                              placeholder='Targeted AI edit e.g. "Keep product same, brighten clinic background"'
                              className="flex-1 border border-[#e6ece8] rounded-lg px-2.5 py-1 text-[11px] outline-none focus:border-[#16834b]"
                            />
                            <button
                              type="button"
                              disabled={isBusy || !(editPromptByCreative[creative.id] || '').trim()}
                              onClick={() => handleEditCreativeImage(creative)}
                              className="px-3 py-1 rounded-lg bg-[#15221b] text-white text-[11px] font-bold cursor-pointer disabled:opacity-40"
                            >
                              Apply edit
                            </button>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Per-Creative Human Review Controls */}
                    {canApprove && (
                      <div className="pt-2 border-t border-[#eef2ef] flex flex-wrap items-center justify-between gap-2">
                        <input
                          value={reviewCommentByCreative[creative.id] || ''}
                          onChange={(e) =>
                            setReviewCommentByCreative({
                              ...reviewCommentByCreative,
                              [creative.id]: e.target.value,
                            })
                          }
                          placeholder="Reviewer note (optional)"
                          className="flex-1 min-w-[140px] border border-[#e6ece8] rounded-lg px-2.5 py-1 text-[11px]"
                        />
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={isBusy || !displayAssetId}
                            onClick={() => handleReviewCreative(creative, 'approve')}
                            className="px-2.5 py-1 rounded-md bg-[#eaf5ee] border border-[#d4ebdc] text-[#17683c] text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-40"
                          >
                            <CheckCircle2 className="w-3 h-3" />
                            Approve &amp; Select
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleReviewCreative(creative, 'request_revision')}
                            className="px-2.5 py-1 rounded-md bg-[#fff5e5] border border-[#f2d699] text-[#986019] text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                          >
                            <RefreshCw className="w-3 h-3" />
                            Revision
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleReviewCreative(creative, 'reject')}
                            className="px-2.5 py-1 rounded-md bg-[#fff0f0] border border-[#f5c2c2] text-[#b34848] text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                          >
                            <XCircle className="w-3 h-3" />
                            Reject
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* SECTION 10: TRACKING, PRE-LAUNCH SUMMARY & FINAL LAUNCH GATE */}
          {activeSection === 'tracking' && (
            <div className="bg-white border border-[#e6ece8] rounded-[13px] p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h4 className="text-sm font-bold text-[#15221b] m-0">
                  Tracking, Pre-Launch Checklist &amp; Meta Execution Gate
                </h4>
                <StatusLabel
                  label={selectedBlueprint.status.replace(/_/g, ' ')}
                  tone={statusTone(selectedBlueprint.status)}
                />
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                <div className="p-4 rounded-xl bg-[#f8faf8] border border-[#e6ece8] space-y-1.5">
                  <div className="font-bold text-[#15221b]">UTM &amp; Attribution Readiness</div>
                  <div>utm_source: <span className="font-mono-num">{selectedBlueprint.aiBlueprint.tracking?.utmSource}</span></div>
                  <div>utm_medium: <span className="font-mono-num">{selectedBlueprint.aiBlueprint.tracking?.utmMedium}</span></div>
                  <div>utm_campaign: <span className="font-mono-num">{selectedBlueprint.aiBlueprint.tracking?.utmCampaign}</span></div>
                  <div className="text-[#52635a] pt-1">{selectedBlueprint.aiBlueprint.tracking?.attributionReadiness}</div>
                </div>

                <div className="p-4 rounded-xl bg-[#f8faf8] border border-[#e6ece8] space-y-1.5">
                  <div className="font-bold text-[#15221b]">Pre-Launch Safeguards</div>
                  <div>• Selected &amp; approved creatives: <strong>{selectedApprovedCreatives.length}</strong></div>
                  <div>• Facebook Page ID: <strong>{selectedBlueprint.aiBlueprint.conversion?.pageId || 'Missing (required)'}</strong></div>
                  <div>• Meta Ad Account: <strong>{metaCaps?.adAccountId || selectedBlueprint.adAccountId || 'Not connected'}</strong></div>
                  <div>• Campaign spend safeguard: <strong>Created PAUSED first unless explicitly activated</strong></div>
                </div>
              </div>

              {selectedBlueprint.launchResult?.steps && (
                <div className="p-4 rounded-xl border border-[#e6ece8] space-y-1.5">
                  <div className="text-xs font-bold text-[#15221b]">
                    Meta Execution Log ({selectedBlueprint.launchResult.status})
                  </div>
                  {selectedBlueprint.launchResult.steps.map((s, i) => (
                    <div key={i} className="text-[11px] flex items-center gap-2">
                      <ChevronRight className="w-3 h-3 text-[#16834b]" />
                      <span className="font-mono-num font-bold">{s.step}</span>
                      <span className="text-[#52635a]">— {s.detail}</span>
                    </div>
                  ))}
                </div>
              )}

              <div className="flex flex-wrap justify-end gap-2 pt-3 border-t border-[#e6ece8]">
                {canApprove && !['approved', 'ready_for_launch', 'live', 'paused'].includes(selectedBlueprint.status) && (
                  <button
                    type="button"
                    disabled={launching}
                    onClick={handleApproveCampaign}
                    className="px-4 py-2 rounded-lg bg-[#16834b] hover:bg-[#116d3e] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <ShieldCheck className="w-3.5 h-3.5" />
                    Step 1: Approve campaign (Spend stays OFF)
                  </button>
                )}
                {canApprove && canWrite && ['approved', 'ready_for_launch', 'failed'].includes(selectedBlueprint.status) && (
                  <button
                    type="button"
                    disabled={launching}
                    onClick={() => setShowLaunchModal(true)}
                    className="px-4 py-2 rounded-lg bg-[#15221b] hover:bg-[#22362b] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Rocket className="w-3.5 h-3.5" />
                    Step 2: Final Launch Authorisation &amp; Meta Execution
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Safe-Zone Graphic Overlay Compositor Modal */}
      <CreativeCompositorModal
        creative={compositorCreative}
        brandProfile={brandProfile}
        onClose={() => setCompositorCreative(null)}
        onSaved={(updated) => {
          replaceCreativeInState(updated);
          setCompositorCreative(null);
        }}
      />

      {/* Separate Final Launch Authorisation Modal */}
      <ModalShell
        isOpen={showLaunchModal}
        title="Final Human Launch Authorisation"
        subtitle="Explicit launch confirmation before DSP SMART creates Campaign, Ad Sets, Ad Creatives, and Ads in Meta Ads Manager."
        onClose={() => setShowLaunchModal(false)}
      >
        {selectedBlueprint && (
          <div className="space-y-4 text-xs">
            <div className="p-3.5 rounded-lg bg-[#f8faf8] border border-[#e6ece8] space-y-1">
              <div><strong>Campaign:</strong> {selectedBlueprint.title}</div>
              <div><strong>Meta Ad Account:</strong> {metaCaps?.adAccountLabel || selectedBlueprint.adAccountId || 'Verify in Integrations'}</div>
              <div><strong>Objective:</strong> {selectedBlueprint.aiBlueprint.overview?.metaObjective}</div>
              <div><strong>Daily Budget:</strong> {selectedBlueprint.aiBlueprint.budget?.currency} {selectedBlueprint.aiBlueprint.budget?.dailyBudgetAmount}</div>
              <div><strong>Approved Creatives to Upload:</strong> {selectedApprovedCreatives.length}</div>
              <div><strong>Facebook Page ID:</strong> {selectedBlueprint.aiBlueprint.conversion?.pageId || 'Missing'}</div>
            </div>

            <div className="space-y-2">
              <label className="flex items-start gap-2 p-2.5 rounded-lg border border-[#e6ece8] cursor-pointer">
                <input
                  type="radio"
                  name="launch_mode"
                  checked={!activateOnLaunch}
                  onChange={() => setActivateOnLaunch(false)}
                />
                <div>
                  <div className="font-bold text-[#15221b] inline-flex items-center gap-1">
                    <PauseCircle className="w-3.5 h-3.5 text-[#16834b]" />
                    Publish to Meta as PAUSED (Recommended safeguard)
                  </div>
                  <div className="text-[11px] text-[#718078]">
                    Creates Campaign, Ad Sets, Image uploads, and Ads inside Meta Ads Manager with zero immediate spend.
                  </div>
                </div>
              </label>

              <label className="flex items-start gap-2 p-2.5 rounded-lg border border-[#f2d699] bg-[#fff9ec] cursor-pointer">
                <input
                  type="radio"
                  name="launch_mode"
                  checked={activateOnLaunch}
                  onChange={() => setActivateOnLaunch(true)}
                />
                <div>
                  <div className="font-bold text-[#986019] inline-flex items-center gap-1">
                    <Rocket className="w-3.5 h-3.5" />
                    Publish and set ACTIVE (Begins live Meta spend)
                  </div>
                  <div className="text-[11px] text-[#718078]">
                    Creates all objects PAUSED first, verifies zero errors, and then activates delivery.
                  </div>
                </div>
              </label>
            </div>

            <label className="flex items-start gap-2 p-2.5 rounded-lg bg-[#eaf5ee] border border-[#d4ebdc] cursor-pointer font-semibold text-[#17683c]">
              <input
                type="checkbox"
                checked={launchConfirmChecked}
                onChange={(e) => setLaunchConfirmChecked(e.target.checked)}
              />
              <span>
                I confirm that I have reviewed all targeting, budgets, copy, and approved creatives and explicitly authorize Meta Marketing API execution.
              </span>
            </label>

            <div className="flex justify-end gap-2 pt-2 border-t border-[#e6ece8]">
              <button
                type="button"
                onClick={() => setShowLaunchModal(false)}
                className="px-4 py-2 rounded-lg border border-[#e6ece8] text-xs font-bold text-[#33453a] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!launchConfirmChecked || launching}
                onClick={handleAuthorizeAndPublishMeta}
                className="px-4 py-2 rounded-lg bg-[#16834b] hover:bg-[#116d3e] text-white text-xs font-bold disabled:opacity-50 cursor-pointer"
              >
                {launching ? 'Executing on Meta API...' : 'Authorize & Publish to Meta'}
              </button>
            </div>
          </div>
        )}
      </ModalShell>

      {/* Immutable Audit Trail Modal */}
      <ModalShell
        isOpen={showAuditModal}
        title="Paddy Approval & Launch Audit Trail"
        subtitle="Chronological history of AI planning, human edits, approvals, invalidations, and Meta execution."
        onClose={() => setShowAuditModal(false)}
      >
        <div className="space-y-2 max-h-[60vh] overflow-y-auto">
          {events.length === 0 ? (
            <p className="text-xs text-[#718078]">No audit events logged yet.</p>
          ) : (
            events.map((ev) => (
              <div key={ev.id} className="p-2.5 rounded-lg border border-[#e6ece8] bg-[#fbfdfb] text-xs">
                <div className="flex items-center justify-between gap-2">
                  <strong className="text-[#15221b]">{ev.eventType}</strong>
                  <span className="text-[10px] text-[#718078]">
                    {new Date(ev.createdAt).toLocaleString()}
                  </span>
                </div>
                <div className="text-[#52635a] mt-0.5">{ev.details}</div>
                <div className="text-[10px] text-[#718078] mt-0.5">Actor: {ev.actorName}</div>
              </div>
            ))
          )}
        </div>
      </ModalShell>
    </div>
  );
};
