import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Calendar as CalendarIcon,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ChevronDown,
  Clock,
  Copy,
  FileText,
  Film,
  FolderOpen,
  Image as ImageIcon,
  Layers,
  List as ListIcon,
  Loader2,
  Plus,
  RefreshCw,
  Send,
  Sparkles,
  Trash2,
  Upload,
  Wand2,
  X,
} from 'lucide-react';
import { useApp } from '../../contexts/AppContext';
import { apiRequest, apiRequestWithUploadProgress } from '../../services/apiClient';
import { ModalShell, PageHeader, StatCard, StatusLabel } from '../../components/ui/DataPrimitives';
import { ProviderConnectionsPanel } from '../integrations/ProviderConnectionsPanel';
import { ContentMediaPreview } from './ContentMediaPreview';
import { TikTokPublishPanel } from './TikTokPublishPanel';
import { AiOptionalUsageNotice } from '../../components/ai/AiOptionalUsageNotice';
import { formatContentStudioError, type FormattedContentError } from './contentErrorHelper';
import type {
  AiExecutionLog,
  BrandCreativeAsset,
  ContentBrainstormResult,
  ContentPlan,
  ContentPost,
  ContentPostStatus,
  OrganizationBrandProfile,
  SocialChannelTarget,
} from '../../types/dspSmart';

type StudioTab = 'calendar' | 'planner' | 'channels';
type CalendarViewMode = 'month' | 'week' | 'list';
type CreativeChoice = 'none' | 'upload' | 'library' | 'ai';
type EditableContentFormat = ContentPost['format'];

interface MediaUploadProgressItem {
  id: string;
  fileName: string;
  progress: number;
  stage: 'preparing' | 'uploading' | 'finalizing' | 'complete' | 'failed';
  error?: string;
}

function uploadBinaryPartWithProgress(
  url: string,
  chunk: Blob,
  onProgress: (percent: number) => void
): Promise<string> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', url, true);
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) {
        onProgress(Math.min(99, Math.round((event.loaded / event.total) * 100)));
      }
    };
    xhr.onload = () => {
      if (xhr.status < 200 || xhr.status >= 300) {
        reject(new Error(`Media upload part failed (${xhr.status}). Check your media upload connection and retry.`));
        return;
      }
      const etag = xhr.getResponseHeader('ETag') || xhr.getResponseHeader('etag');
      if (!etag) {
        reject(new Error('The media service did not return the upload confirmation header. Check the media upload connection and retry.'));
        return;
      }
      onProgress(100);
      resolve(etag);
    };
    xhr.onerror = () => reject(new Error('Network error while uploading a media part. Check your connection and retry.'));
    xhr.onabort = () => reject(new Error('Media upload was cancelled.'));
    xhr.send(chunk);
  });
}

const PLATFORMS: Array<{ value: ContentPost['platform']; label: string }> = [
  { value: 'instagram', label: 'Instagram' },
  { value: 'facebook', label: 'Facebook' },
  { value: 'linkedin', label: 'LinkedIn' },
  { value: 'tiktok', label: 'TikTok' },
  { value: 'youtube', label: 'YouTube' },
  { value: 'x', label: 'X' },
  { value: 'threads', label: 'Threads' },
  { value: 'pinterest', label: 'Pinterest' },
];

const FORMATS: Array<{ value: ContentPost['format']; label: string }> = [
  { value: 'static', label: 'Static image' },
  { value: 'carousel', label: 'Carousel' },
  { value: 'video', label: 'Video' },
  { value: 'short', label: 'Short / Reel' },
  { value: 'story', label: 'Story' },
  { value: 'article', label: 'Text post' },
];

const DAYS_OF_WEEK = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;

const COMMON_TIMEZONES = [
  'Africa/Lagos',
  'Africa/Accra',
  'Africa/Nairobi',
  'Africa/Johannesburg',
  'Europe/London',
  'America/New_York',
  'America/Los_Angeles',
  'Asia/Dubai',
  'UTC',
];

const STATUS_META: Record<
  ContentPostStatus,
  { label: string; tone: 'neutral' | 'warning' | 'success' | 'danger' }
> = {
  draft: { label: 'Draft', tone: 'neutral' },
  awaiting_approval: { label: 'Pending approval', tone: 'warning' },
  approved: { label: 'Approved', tone: 'success' },
  scheduled: { label: 'Scheduled', tone: 'success' },
  publishing: { label: 'Publishing', tone: 'warning' },
  published: { label: 'Published', tone: 'success' },
  manual_required: { label: 'Manual action needed', tone: 'warning' },
  failed: { label: 'Failed', tone: 'danger' },
  cancelled: { label: 'Cancelled', tone: 'neutral' },
};

function todayIso(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
    now.getDate()
  ).padStart(2, '0')}`;
}

function addDaysIso(dateStr: string, days: number): string {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function formatScheduledLocal(utcIso: string | null | undefined, tz: string): { date: string; time: string } {
  if (!utcIso) return { date: '', time: '' };
  const d = new Date(utcIso);
  if (Number.isNaN(d.getTime())) return { date: '', time: '' };
  try {
    const fmt = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
    const parts: Record<string, string> = {};
    for (const p of fmt.formatToParts(d)) {
      if (p.type !== 'literal') parts[p.type] = p.value;
    }
    const hh = parts.hour === '24' ? '00' : parts.hour || '00';
    return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${hh}:${parts.minute || '00'}` };
  } catch {
    return { date: utcIso.slice(0, 10), time: utcIso.slice(11, 16) };
  }
}

function getMonthGridDates(year: number, monthIndex: number): Array<{ iso: string; inMonth: boolean }> {
  const first = new Date(Date.UTC(year, monthIndex, 1));
  const startOffset = (first.getUTCDay() + 6) % 7; // Monday-first grid
  const gridStart = new Date(Date.UTC(year, monthIndex, 1 - startOffset));
  const cells: Array<{ iso: string; inMonth: boolean }> = [];
  for (let i = 0; i < 42; i++) {
    const cur = new Date(gridStart.getTime() + i * 86_400_000);
    cells.push({
      iso: cur.toISOString().slice(0, 10),
      inMonth: cur.getUTCMonth() === monthIndex,
    });
  }
  return cells;
}

function getWeekDates(anchorIso: string): string[] {
  const d = new Date(`${anchorIso}T00:00:00Z`);
  const monOffset = (d.getUTCDay() + 6) % 7;
  const monday = new Date(d.getTime() - monOffset * 86_400_000);
  return Array.from({ length: 7 }, (_, i) =>
    new Date(monday.getTime() + i * 86_400_000).toISOString().slice(0, 10)
  );
}

function readFileAsDataUrl(file: File, onProgress?: (percent: number) => void): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) onProgress?.(Math.round((event.loaded / event.total) * 100));
    };
    reader.onload = () => {
      onProgress?.(100);
      resolve(typeof reader.result === 'string' ? reader.result : '');
    };
    reader.onerror = () => reject(new Error('Unable to read selected file.'));
    reader.onabort = () => reject(new Error('Reading the selected file was cancelled.'));
    reader.readAsDataURL(file);
  });
}

interface ContentContextResponse {
  organization: { id: string; name: string; timezone: string; industry: string; website: string };
  brandProfile: OrganizationBrandProfile | null;
  assets: BrandCreativeAsset[];
  plans: ContentPlan[];
  posts: ContentPost[];
  connectedChannels: {
    metaSocialConnected: boolean;
    channels: SocialChannelTarget[];
    note: string | null;
  };
}

export const ContentStudioModule: React.FC = () => {
  const { activeOrgId, organizations, workspace, hasPermission, refreshWorkspace, showToast } =
    useApp();

  const [selectedOrgId, setSelectedOrgId] = useState<string>(
    activeOrgId !== 'all' ? activeOrgId : organizations[0]?.id || ''
  );

  useEffect(() => {
    if (activeOrgId !== 'all') {
      setSelectedOrgId(activeOrgId);
    } else if (!selectedOrgId && organizations[0]?.id) {
      setSelectedOrgId(organizations[0].id);
    }
  }, [activeOrgId, organizations, selectedOrgId]);

  const effectiveOrgId = activeOrgId !== 'all' ? activeOrgId : selectedOrgId;
  const canWrite = hasPermission('content.write');
  const canApprove = hasPermission('content.write') || hasPermission('approvals.review');
  const canManageIntegrations = hasPermission('integrations.write');

  const [activeTab, setActiveTab] = useState<StudioTab>('calendar');
  const [viewMode, setViewMode] = useState<CalendarViewMode>('month');
  const [cursorDate, setCursorDate] = useState<string>(todayIso());
  const [displayTimezone, setDisplayTimezone] = useState<string>('Africa/Lagos');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [platformFilter, setPlatformFilter] = useState<string>('all');

  const [contextLoading, setContextLoading] = useState(false);
  const [contextError, setContextError] = useState<string | null>(null);
  const [brandProfile, setBrandProfile] = useState<OrganizationBrandProfile | null>(null);
  const [libraryAssets, setLibraryAssets] = useState<BrandCreativeAsset[]>([]);
  const [plans, setPlans] = useState<ContentPlan[]>([]);
  const [posts, setPosts] = useState<ContentPost[]>([]);
  const [connectedChannels, setConnectedChannels] = useState<{
    metaSocialConnected: boolean;
    channels: SocialChannelTarget[];
    note: string | null;
  }>({ metaSocialConnected: false, channels: [], note: null });

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [batchApproving, setBatchApproving] = useState(false);
  const [processingQueue, setProcessingQueue] = useState(false);

  // Planner / Brainstorm State
  const [planTheme, setPlanTheme] = useState('');
  const [planObjective, setPlanObjective] = useState('');
  const [planAudience, setPlanAudience] = useState('');
  const [planTone, setPlanTone] = useState('');
  const [planStyle, setPlanStyle] = useState('');
  const [planProducts, setPlanProducts] = useState('');
  const [planOffers, setPlanOffers] = useState('');
  const [planAvoid, setPlanAvoid] = useState('');
  const [planPlatforms, setPlanPlatforms] = useState<Array<ContentPost['platform']>>([
    'instagram',
    'facebook',
  ]);
  const [planFormats, setPlanFormats] = useState<Array<ContentPost['format']>>([
    'static',
    'carousel',
  ]);
  const [planStartDate, setPlanStartDate] = useState<string>(todayIso());
  const [planEndDate, setPlanEndDate] = useState<string>(addDaysIso(todayIso(), 13));
  const [planDaysOfWeek, setPlanDaysOfWeek] = useState<string[]>(['Mon', 'Wed', 'Fri']);
  const [planInitialStatus, setPlanInitialStatus] = useState<'awaiting_approval' | 'draft'>(
    'awaiting_approval'
  );
  const [brainstorming, setBrainstorming] = useState(false);
  const [generatingPlan, setGeneratingPlan] = useState(false);
  const [brainstormResult, setBrainstormResult] = useState<ContentBrainstormResult | null>(null);
  const [clarifyingAnswers, setClarifyingAnswers] = useState<Record<string, string>>({});
  const [plannerError, setPlannerError] = useState<string | null>(null);
  const [plannerErrorDetail, setPlannerErrorDetail] = useState<FormattedContentError | null>(null);

  // Post Editor & Individual Scheduler Modal State
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingPostId, setEditingPostId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editPlatform, setEditPlatform] = useState<ContentPost['platform']>('instagram');
  const [editFormat, setEditFormat] = useState<EditableContentFormat>('static');
  const [editTopic, setEditTopic] = useState('');
  const [editObjective, setEditObjective] = useState('');
  const [editCaption, setEditCaption] = useState('');
  const [editHashtagsText, setEditHashtagsText] = useState('');
  const [editCreativeDirection, setEditCreativeDirection] = useState('');
  const [editCtaText, setEditCtaText] = useState('');
  const [editTargetDate, setEditTargetDate] = useState<string>(todayIso());
  const [editSuggestedTime, setEditSuggestedTime] = useState<string>('09:00');
  const [editStatus, setEditStatus] = useState<ContentPostStatus>('awaiting_approval');
  const [editMediaAssetId, setEditMediaAssetId] = useState<string | null>(null);
  const [editMediaAssetIds, setEditMediaAssetIds] = useState<string[]>([]);
  const [editMediaMimeType, setEditMediaMimeType] = useState<string | null>(null);
  const [editMediaFileName, setEditMediaFileName] = useState<string | null>(null);
  const [editCreativeSource, setEditCreativeSource] = useState<ContentPost['creativeSource']>('none');
  const [editWarnings, setEditWarnings] = useState<string[]>([]);
  const [editPublishDetail, setEditPublishDetail] = useState<string | null>(null);

  // Creative Tab inside Editor
  const [creativeChoice, setCreativeChoice] = useState<CreativeChoice>('none');
  const [saveUploadToLibrary, setSaveUploadToLibrary] = useState(true);
  const [uploadingMedia, setUploadingMedia] = useState(false);
  const [uploadQueue, setUploadQueue] = useState<MediaUploadProgressItem[]>([]);
  const [generatingAiCreative, setGeneratingAiCreative] = useState(false);
  const [aiCreativePrompt, setAiCreativePrompt] = useState('');
  const [carouselSlideCount, setCarouselSlideCount] = useState(3);
  const [carouselSlidePrompts, setCarouselSlidePrompts] = useState<string[]>(Array(3).fill(''));
  const [aiCreativeRatio, setAiCreativeRatio] = useState<'1:1' | '4:5' | '9:16' | '1.91:1'>('1:1');
  const [aiCreativeQuality, setAiCreativeQuality] = useState<'standard' | 'pro'>('standard');
  const [draftingCopy, setDraftingCopy] = useState(false);

  // Individual Scheduling controls inside Editor
  const [schedDate, setSchedDate] = useState<string>(todayIso());
  const [schedTime, setSchedTime] = useState<string>('09:00');
  const [schedTz, setSchedTz] = useState<string>('Africa/Lagos');
  const [schedChannelIds, setSchedChannelIds] = useState<string[]>([]);
  const [channelPickerOpen, setChannelPickerOpen] = useState(false);
  const [savingPost, setSavingPost] = useState(false);
  const [schedulingPost, setSchedulingPost] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);
  const [modalErrorDetail, setModalErrorDetail] = useState<FormattedContentError | null>(null);
  const [imageRetryMode, setImageRetryMode] = useState<'single' | 'carousel' | null>(null);

  const clearModalError = () => {
    setModalError(null);
    setModalErrorDetail(null);
    setImageRetryMode(null);
  };

  const showModalApiError = (
    err: any,
    context: 'image' | 'carousel' | 'text' | 'upload' | 'general'
  ) => {
    const formatted = formatContentStudioError(err, context);
    setModalError(formatted.message);
    setModalErrorDetail(formatted);
    if ((context === 'image' || context === 'carousel') && formatted.retryable) {
      setImageRetryMode(context === 'carousel' ? 'carousel' : 'single');
    } else {
      setImageRetryMode(null);
    }
  };

  const loadContext = useCallback(async () => {
    if (!effectiveOrgId || effectiveOrgId === 'all') {
      setPosts(workspace?.contentPosts || []);
      return;
    }
    setContextLoading(true);
    setContextError(null);
    try {
      const data = await apiRequest<ContentContextResponse>('/api/content/context', {
        headers: { 'X-Organization-Id': effectiveOrgId },
      });
      setBrandProfile(data.brandProfile);
      setLibraryAssets(data.assets || []);
      setPlans(data.plans || []);
      setPosts(data.posts || []);
      setConnectedChannels(
        data.connectedChannels || { metaSocialConnected: false, channels: [], note: null }
      );
      if (data.organization?.timezone) {
        setDisplayTimezone(data.organization.timezone);
        setSchedTz(data.organization.timezone);
      }
      if (data.brandProfile) {
        setPlanTone((prev) => prev || data.brandProfile?.toneOfVoice || '');
        setPlanAudience((prev) => prev || data.brandProfile?.targetCustomers || '');
        setPlanStyle((prev) => prev || data.brandProfile?.visualPreferences || '');
      }
    } catch (err: any) {
      setContextError(err?.message || 'Unable to load Content Studio data.');
      setPosts((workspace?.contentPosts || []).filter((p) => p.organizationId === effectiveOrgId));
    } finally {
      setContextLoading(false);
    }
  }, [effectiveOrgId, workspace?.contentPosts]);

  useEffect(() => {
    loadContext();
  }, [loadContext]);

  const counts = useMemo(() => {
    return {
      awaiting: posts.filter((p) => p.status === 'awaiting_approval' || p.status === 'draft').length,
      approved: posts.filter((p) => p.status === 'approved').length,
      scheduled: posts.filter((p) => p.status === 'scheduled' || p.status === 'publishing').length,
      published: posts.filter((p) => p.status === 'published').length,
      manual: posts.filter((p) => p.status === 'manual_required' || p.status === 'failed').length,
    };
  }, [posts]);

  const filteredPosts = useMemo(() => {
    return posts.filter((p) => {
      if (statusFilter !== 'all' && p.status !== statusFilter) return false;
      if (platformFilter !== 'all' && p.platform !== platformFilter) return false;
      return true;
    });
  }, [posts, statusFilter, platformFilter]);

  const getPostCalendarDate = (p: ContentPost): string => {
    if (p.scheduledFor) {
      return formatScheduledLocal(p.scheduledFor, displayTimezone).date || p.targetDate || p.dayLabel;
    }
    return p.targetDate || p.dayLabel || '';
  };

  const openNewPostModal = (preselectedDate?: string) => {
    const d = preselectedDate || todayIso();
    setEditingPostId(null);
    setEditTitle('');
    setEditPlatform('instagram');
    setEditFormat('static');
    setEditTopic('');
    setEditObjective('');
    setEditCaption('');
    setEditHashtagsText('');
    setEditCreativeDirection('');
    setEditCtaText('');
    setEditTargetDate(d);
    setEditSuggestedTime('09:00');
    setEditStatus('awaiting_approval');
    setEditMediaAssetId(null);
    setEditMediaAssetIds([]);
    setUploadQueue([]);
    setCarouselSlideCount(3);
    setCarouselSlidePrompts(Array(3).fill(''));
    setEditMediaMimeType(null);
    setEditMediaFileName(null);
    setEditCreativeSource('none');
    setEditWarnings([]);
    setEditPublishDetail(null);
    setCreativeChoice('none');
    setAiCreativePrompt('');
    setSchedDate(d);
    setSchedTime('09:00');
    setSchedTz(displayTimezone);
    setSchedChannelIds([]);
    setChannelPickerOpen(false);
    clearModalError();
    setEditorOpen(true);
  };

  const openEditPostModal = (post: ContentPost) => {
    const localParts = post.scheduledFor
      ? formatScheduledLocal(post.scheduledFor, post.timezone || displayTimezone)
      : { date: post.targetDate || todayIso(), time: post.suggestedTime || '09:00' };

    setEditingPostId(post.id);
    setEditTitle(post.title);
    setEditPlatform(post.platform);
    setEditFormat(post.format);
    setEditTopic(post.topic || '');
    setEditObjective(post.objective || '');
    setEditCaption(post.caption || '');
    setEditHashtagsText((post.hashtags || []).join(' '));
    setEditCreativeDirection(post.creativeDirection || '');
    setEditCtaText(post.ctaText || '');
    setEditTargetDate(post.targetDate || localParts.date || todayIso());
    setEditSuggestedTime(post.suggestedTime || localParts.time || '09:00');
    setEditStatus(post.status);
    setEditMediaAssetId(post.mediaAssetId || null);
    setEditMediaAssetIds(post.mediaAssetIds?.length ? [...post.mediaAssetIds] : (post.mediaAssetId ? [post.mediaAssetId] : []));
    setUploadQueue([]);
    setCarouselSlideCount(Math.max(2, Math.min(10, post.mediaAssetIds?.length || 3)));
    setCarouselSlidePrompts(Array(Math.max(2, Math.min(10, post.mediaAssetIds?.length || 3))).fill(''));
    setEditMediaMimeType(post.mediaMimeType || null);
    setEditMediaFileName(post.mediaFileName || null);
    setEditCreativeSource(post.creativeSource || 'none');
    setEditWarnings([]);
    setEditPublishDetail(post.publishStatusDetail || post.lastPublishError || null);
    setCreativeChoice(
      post.creativeSource === 'uploaded'
        ? 'upload'
        : post.creativeSource === 'library'
        ? 'library'
        : post.creativeSource === 'ai_generated'
        ? 'ai'
        : 'none'
    );
    setAiCreativePrompt(post.creativeDirection || '');
    setAiCreativeRatio(post.format === 'story' || post.format === 'short' ? '9:16' : '1:1');
    setSchedDate(localParts.date || post.targetDate || todayIso());
    setSchedTime(localParts.time || post.suggestedTime || '09:00');
    setSchedTz(post.timezone || displayTimezone);
    const savedTargetIds = post.targetAccounts?.map((target) => target.id).filter(Boolean)
      || (post.targetAccountId ? [post.targetAccountId] : []);
    setSchedChannelIds(savedTargetIds);
    const savedChannels = connectedChannels.channels.filter((channel) => savedTargetIds.includes(channel.id));
    setEditPlatform(savedChannels[0]?.platform || post.targetAccounts?.[0]?.platform || post.platform);
    const savedCompatibleFormats = FORMATS.filter((format) =>
      savedChannels.length > 0 && savedChannels.every((channel) => channel.supportedFormats.includes(format.value))
    );
    setEditFormat(
      savedCompatibleFormats.length && !savedCompatibleFormats.some((format) => format.value === post.format)
        ? savedCompatibleFormats[0].value
        : post.format
    );
    setChannelPickerOpen(false);
    clearModalError();
    setEditorOpen(true);
  };

  const updateUploadQueueItem = (id: string, updates: Partial<MediaUploadProgressItem>) => {
    setUploadQueue((current) => current.map((item) => item.id === id ? { ...item, ...updates } : item));
  };

  const carouselImageAssets = useMemo(
    () => libraryAssets.filter((asset) => String(asset.mimeType || '').toLowerCase().startsWith('image/')),
    [libraryAssets]
  );

  const moveCarouselSlide = (index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (target < 0 || target >= editMediaAssetIds.length) return;
    const next = [...editMediaAssetIds];
    const [moved] = next.splice(index, 1);
    next.splice(target, 0, moved);
    setEditMediaAssetIds(next);
    setEditMediaAssetId(next[0] || null);
  };

  const removeCarouselSlide = (assetId: string) => {
    const next = editMediaAssetIds.filter((id) => id !== assetId);
    setEditMediaAssetIds(next);
    setEditMediaAssetId(next[0] || null);
    if (!next.length) setEditCreativeSource('none');
  };

  const addCarouselLibraryAsset = (asset: BrandCreativeAsset) => {
    if (editMediaAssetIds.includes(asset.id)) return;
    if (editMediaAssetIds.length >= carouselSlideCount) {
      setModalError(`This carousel is set to ${carouselSlideCount} slides. Increase the slide count before adding another creative.`);
      return;
    }
    const next = [...editMediaAssetIds, asset.id];
    setEditMediaAssetIds(next);
    setEditMediaAssetId(next[0] || null);
    setEditCreativeSource('library');
    showToast(`Added “${asset.title}” as slide ${next.length}.`);
  };

  const ensureSavedPostId = async (): Promise<string | null> => {
    if (editingPostId) return editingPostId;
    if (!editTitle.trim()) {
      setModalError('Enter a post title before attaching media or generating a visual.');
      return null;
    }
    if (selectedPublishingChannels.length === 0) {
      setChannelPickerOpen(true);
      setModalError('Select at least one connected social account before preparing a post for publishing.');
      return null;
    }
    const created = await apiRequest<ContentPost>('/api/content/posts', {
      method: 'POST',
      headers: { 'X-Organization-Id': effectiveOrgId },
      body: JSON.stringify({
        platform: selectedPublishingChannels[0]?.platform || editPlatform,
        targetAccounts: selectedTargetPayload,
        format: editFormat,
        title: editTitle.trim(),
        topic: editTopic.trim(),
        objective: editObjective.trim(),
        caption: editCaption,
        hashtags: editHashtagsText,
        creativeDirection: editCreativeDirection.trim(),
        ctaText: editCtaText.trim(),
        targetDate: editTargetDate || null,
        suggestedTime: editSuggestedTime,
        timezone: schedTz,
        status: 'draft',
      }),
    });
    setEditingPostId(created.id);
    setEditStatus(created.status);
    setPosts((prev) => [created, ...prev]);
    return created.id;
  };

  const handleSavePost = async (nextStatusOverride?: 'draft' | 'awaiting_approval') => {
    if (!effectiveOrgId || effectiveOrgId === 'all') {
      setModalError('Select a specific workspace first.');
      return;
    }
    if (!editTitle.trim()) {
      setModalError('Post title is required.');
      return;
    }
    if (nextStatusOverride !== 'draft' && selectedPublishingChannels.length === 0) {
      setModalError('Select at least one connected social account before sending this post for approval.');
      setChannelPickerOpen(true);
      return;
    }
    if (editFormat === 'carousel' && editMediaAssetIds.length === 1) {
      setModalError('A carousel needs at least two selected slides. Add another image or remove the remaining slide before saving.');
      return;
    }
    setSavingPost(true);
    setModalError(null);
    try {
      if (!editingPostId) {
        await apiRequest<ContentPost>('/api/content/posts', {
          method: 'POST',
          headers: { 'X-Organization-Id': effectiveOrgId },
          body: JSON.stringify({
            platform: selectedPublishingChannels[0]?.platform || editPlatform,
            targetAccounts: selectedTargetPayload,
            format: editFormat,
            title: editTitle.trim(),
            topic: editTopic.trim(),
            objective: editObjective.trim(),
            caption: editCaption,
            hashtags: editHashtagsText,
            creativeDirection: editCreativeDirection.trim(),
            ctaText: editCtaText.trim(),
            targetDate: editTargetDate || null,
            suggestedTime: editSuggestedTime,
            timezone: schedTz,
            mediaAssetId: editFormat === 'carousel' ? (editMediaAssetIds[0] || null) : editMediaAssetId,
            mediaAssetIds: editFormat === 'carousel' && editMediaAssetIds.length >= 2 ? editMediaAssetIds : [],
            creativeSource: editFormat === 'carousel'
              ? (editMediaAssetIds.length >= 2 ? editCreativeSource : 'none')
              : (editMediaAssetId ? editCreativeSource : 'none'),
            status: nextStatusOverride || 'awaiting_approval',
          }),
        });
        showToast('Content post created.');
      } else {
        const res = await apiRequest<{ post: ContentPost; platformWarnings: string[] }>(
          `/api/content/posts/${editingPostId}`,
          {
            method: 'PATCH',
            headers: { 'X-Organization-Id': effectiveOrgId },
            body: JSON.stringify({
              platform: selectedPublishingChannels[0]?.platform || editPlatform,
              targetAccounts: selectedTargetPayload,
              format: editFormat,
              title: editTitle.trim(),
              topic: editTopic.trim(),
              objective: editObjective.trim(),
              caption: editCaption,
              hashtags: editHashtagsText,
              creativeDirection: editCreativeDirection.trim(),
              ctaText: editCtaText.trim(),
              targetDate: editTargetDate || null,
              suggestedTime: editSuggestedTime,
              timezone: schedTz,
              ...(editFormat === 'carousel'
                ? (editMediaAssetIds.length >= 2 ? { mediaAssetIds: editMediaAssetIds } : {})
                : { mediaAssetId: editMediaAssetId, creativeSource: editCreativeSource }),
              ...(nextStatusOverride
                ? { status: nextStatusOverride }
                : editStatus === 'draft'
                  ? { status: 'awaiting_approval' }
                  : {}),
            }),
          }
        );
        setEditWarnings(res.platformWarnings || []);
        setEditStatus(res.post.status);
        showToast(res.post.status === 'awaiting_approval' ? 'Post queued for approval.' : 'Post changes saved.');
      }
      await Promise.all([loadContext(), refreshWorkspace()]);
      setEditorOpen(false);
    } catch (err: any) {
      setModalError(err?.message || 'Unable to save post.');
    } finally {
      setSavingPost(false);
    }
  };

  const handleDraftCaptionAi = async () => {
    if (!effectiveOrgId || effectiveOrgId === 'all') return;
    setDraftingCopy(true);
    clearModalError();
    try {
      const res = await apiRequest<AiExecutionLog>('/api/ai/orchestrate', {
        method: 'POST',
        headers: { 'X-Organization-Id': effectiveOrgId },
        body: JSON.stringify({
          organizationId: effectiveOrgId,
          agentKey: 'content_creator',
          prompt: `Write a concise, brand-aligned ${editPlatform} ${editFormat} caption for "${
            editTitle || editTopic || 'our business update'
          }".${editObjective ? ` Objective: ${editObjective}.` : ''} Include a practical hook and CTA without inventing prices or unverified claims.`,
        }),
      });
      setEditCaption(res.responseText);
      showToast('Paddy AI caption draft ready.');
    } catch (err: any) {
      showModalApiError(err, 'text');
    } finally {
      setDraftingCopy(false);
    }
  };

  const handleFileUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files || []);
    event.target.value = '';
    if (!files.length || !effectiveOrgId) return;

    if (editFormat === 'carousel') {
      if (files.some((file) => !file.type.startsWith('image/'))) {
        setModalError('Carousel slides must be image files. Select PNG, JPG or WebP graphics only.');
        return;
      }
      const remainingSlots = carouselSlideCount - editMediaAssetIds.length;
      if (files.length > remainingSlots) {
        setModalError(`This carousel has ${remainingSlots} slide slot(s) remaining. Increase the slide count or upload fewer files.`);
        return;
      }
    }

    for (const file of files) {
      const isVideo = file.type.startsWith('video/');
      const maxBytes = isVideo ? 500 * 1024 * 1024 : 10 * 1024 * 1024;
      if (file.size > maxBytes) {
        setModalError(isVideo ? 'Video exceeds the 500 MB limit.' : `${file.name} exceeds the 10 MB image limit.`);
        return;
      }
    }

    const queueItems: MediaUploadProgressItem[] = files.map((file, index) => ({
      id: `${Date.now()}-${index}-${file.size}`,
      fileName: file.name,
      progress: 0,
      stage: 'preparing',
    }));
    setUploadingMedia(true);
    clearModalError();

    try {
      const targetPostId = await ensureSavedPostId();
      if (!targetPostId) return;
      setUploadQueue(queueItems);

      const uploaded: BrandCreativeAsset[] = [];
      let orderedIds = [...editMediaAssetIds];

      for (let fileIndex = 0; fileIndex < files.length; fileIndex += 1) {
        const file = files[fileIndex];
        const queueId = queueItems[fileIndex].id;
        const updateProgress = (percent: number, stage: MediaUploadProgressItem['stage'] = 'uploading') => {
          updateUploadQueueItem(queueId, { progress: Math.max(0, Math.min(100, Math.round(percent))), stage });
        };

        try {
          let res: { asset: BrandCreativeAsset; post: ContentPost | null; platformWarnings: string[] };

          if (file.type.startsWith('video/') && file.size > 25 * 1024 * 1024) {
            const init = await apiRequest<{ uploadId: string; storagePath: string; partSizeBytes: number; totalParts: number }>(
              '/api/content/media/upload/init',
              {
                method: 'POST',
                headers: { 'X-Organization-Id': effectiveOrgId },
                body: JSON.stringify({
                  postId: editFormat === 'carousel' ? undefined : targetPostId,
                  fileName: file.name,
                  mimeType: file.type,
                  fileSizeBytes: file.size,
                  title: file.name,
                  saveToLibrary: editFormat === 'carousel' ? true : saveUploadToLibrary,
                }),
              }
            );
            const parts: Array<{ PartNumber: number; ETag: string }> = [];
            let uploadedBytes = 0;
            try {
              for (let partNumber = 1; partNumber <= init.totalParts; partNumber += 1) {
                const start = (partNumber - 1) * init.partSizeBytes;
                const chunk = file.slice(start, Math.min(start + init.partSizeBytes, file.size));
                const signed = await apiRequest<{ url: string }>('/api/content/media/upload/part-url', {
                  method: 'POST',
                  headers: { 'X-Organization-Id': effectiveOrgId },
                  body: JSON.stringify({ uploadId: init.uploadId, partNumber }),
                });
                const etag = await uploadBinaryPartWithProgress(signed.url, chunk, (partPercent) => {
                  updateProgress(((uploadedBytes + (chunk.size * partPercent / 100)) / file.size) * 100);
                });
                parts.push({ PartNumber: partNumber, ETag: etag });
                uploadedBytes += chunk.size;
                updateProgress((uploadedBytes / file.size) * 100);
              }
              updateProgress(99, 'finalizing');
              res = await apiRequest<{ asset: BrandCreativeAsset; post: ContentPost | null; platformWarnings: string[] }>(
                '/api/content/media/upload/finalize',
                {
                  method: 'POST',
                  headers: { 'X-Organization-Id': effectiveOrgId },
                  body: JSON.stringify({ uploadId: init.uploadId, parts }),
                }
              );
            } catch (uploadError) {
              await apiRequest('/api/content/media/upload/abort', {
                method: 'POST',
                headers: { 'X-Organization-Id': effectiveOrgId },
                body: JSON.stringify({ uploadId: init.uploadId }),
              }).catch(() => {});
              throw uploadError;
            }
          } else {
            const dataBase64 = await readFileAsDataUrl(file, (percent) => {
              updateProgress(percent * 0.2, 'preparing');
            });
            updateProgress(20, 'uploading');
            res = await apiRequestWithUploadProgress<{ asset: BrandCreativeAsset; post: ContentPost | null; platformWarnings: string[] }>(
              '/api/content/media/upload',
              {
                method: 'POST',
                headers: { 'X-Organization-Id': effectiveOrgId },
                body: JSON.stringify({
                  postId: editFormat === 'carousel' ? undefined : targetPostId,
                  title: file.name,
                  fileName: file.name,
                  mimeType: file.type,
                  dataBase64,
                  saveToLibrary: editFormat === 'carousel' ? true : saveUploadToLibrary,
                }),
              },
              (percent) => updateProgress(20 + (percent * 0.8), 'uploading')
            );
          }

          uploaded.push(res.asset);
          setLibraryAssets((prev) => [res.asset, ...prev.filter((asset) => asset.id !== res.asset.id)]);
          if (editFormat === 'carousel') {
            orderedIds = [...orderedIds, res.asset.id];
            setEditMediaAssetIds(orderedIds);
            setEditMediaAssetId(orderedIds[0] || null);
            setEditCreativeSource('uploaded');
          }
          updateProgress(100, 'complete');
        } catch (fileError: any) {
          updateUploadQueueItem(queueId, {
            stage: 'failed',
            error: String(fileError?.message || 'Upload failed.'),
          });
          throw fileError;
        }
      }

      if (editFormat === 'carousel') {
        setEditMediaAssetIds(orderedIds);
        setEditMediaAssetId(orderedIds[0] || null);
        if (orderedIds.length >= 2) {
          await apiRequest(`/api/content/posts/${targetPostId}`, {
            method: 'PATCH',
            headers: { 'X-Organization-Id': effectiveOrgId },
            body: JSON.stringify({
              mediaAssetIds: orderedIds,
              mediaAssetId: orderedIds[0],
              creativeSource: 'uploaded',
            }),
          });
        }
        showToast(
          orderedIds.length >= 2
            ? `Uploaded ${uploaded.length} slide(s). They are now in the carousel order shown below.`
            : 'Creative uploaded. Add at least one more slide to complete the carousel.'
        );
      } else {
        const asset = uploaded[0];
        if (asset) {
          setEditMediaAssetId(asset.id);
          setEditMediaMimeType(asset.mimeType);
          setEditMediaFileName(asset.fileName);
          setEditCreativeSource('uploaded');
        }
        showToast('Creative uploaded and attached.');
      }
    } catch (err: any) {
      showModalApiError(err, 'upload');
    } finally {
      setUploadingMedia(false);
    }
  };

  const handleDeletePlannerPost = async (post: ContentPost) => {
    if (!effectiveOrgId || !window.confirm(`Permanently delete “${post.title}” from the Content Planner? This cannot be undone.`)) return;
    try {
      await apiRequest<{ deleted: boolean; id: string }>(`/api/content/posts/${encodeURIComponent(post.id)}`, {
        method: 'DELETE',
        headers: { 'X-Organization-Id': effectiveOrgId },
      });
      setPosts((prev) => prev.filter((item) => item.id !== post.id));
      setSelectedIds((prev) => prev.filter((id) => id !== post.id));
      if (editingPostId === post.id) setEditorOpen(false);
      showToast('Content deleted from the planner.');
      refreshWorkspace();
    } catch (err: any) {
      showToast(err?.message || 'Unable to delete content.');
    }
  };

  const handleDeleteLibraryAsset = async (asset: BrandCreativeAsset) => {
    if (!effectiveOrgId || !window.confirm(`Permanently delete “${asset.title}” from this workspace? This also removes the stored file and cannot be undone.`)) return;
    try {
      await apiRequest<{ deleted: boolean }>(`/api/paddy/assets/${encodeURIComponent(asset.id)}`, {
        method: 'DELETE',
        headers: { 'X-Organization-Id': effectiveOrgId },
      });
      setLibraryAssets((prev) => prev.filter((item) => item.id !== asset.id));
      setEditMediaAssetIds((prev) => prev.filter((id) => id !== asset.id));
      if (editMediaAssetId === asset.id) {
        setEditMediaAssetId(null);
        setEditMediaMimeType(null);
        setEditMediaFileName(null);
        setEditCreativeSource('none');
      }
      showToast('Creative and stored file deleted.');
    } catch (err: any) {
      setModalError(err?.message || 'Unable to delete creative.');
    }
  };

  const handleAttachLibraryAsset = async (asset: BrandCreativeAsset) => {
    if (!effectiveOrgId) return;
    setSavingPost(true);
    setModalError(null);
    try {
      const targetPostId = await ensureSavedPostId();
      if (!targetPostId) return;
      const res = await apiRequest<{ post: ContentPost; platformWarnings: string[] }>(
        `/api/content/posts/${targetPostId}`,
        {
          method: 'PATCH',
          headers: { 'X-Organization-Id': effectiveOrgId },
          body: JSON.stringify({
            ...(editFormat === 'carousel'
              ? { mediaAssetIds: [...editMediaAssetIds, asset.id].filter((id, index, all) => all.indexOf(id) === index), mediaAssetId: asset.id }
              : { mediaAssetId: asset.id }),
            creativeSource: 'library',
          }),
        }
      );
      if (editFormat === 'carousel') {
        setEditMediaAssetIds((prev) => prev.includes(asset.id) ? prev : [...prev, asset.id]);
      } else {
        setEditMediaAssetIds([asset.id]);
      }
      setEditMediaAssetId(asset.id);
      setEditMediaMimeType(asset.mimeType);
      setEditMediaFileName(asset.fileName);
      setEditCreativeSource('library');
      setEditWarnings(res.platformWarnings || []);
      setPosts((prev) => prev.map((p) => (p.id === res.post.id ? res.post : p)));
      showToast('Attached workspace asset.');
    } catch (err: any) {
      setModalError(err?.message || 'Unable to attach asset.');
    } finally {
      setSavingPost(false);
    }
  };

  const handleRemoveCreative = async () => {
    if (!effectiveOrgId) return;
    if (!editingPostId) {
      setEditMediaAssetId(null);
      setEditMediaAssetIds([]);
      setEditMediaMimeType(null);
      setEditMediaFileName(null);
      setEditCreativeSource('none');
      setCreativeChoice('none');
      return;
    }
    setSavingPost(true);
    setModalError(null);
    try {
      const res = await apiRequest<{ post: ContentPost }>(`/api/content/posts/${editingPostId}`, {
        method: 'PATCH',
        headers: { 'X-Organization-Id': effectiveOrgId },
        body: JSON.stringify({ removeCreative: true }),
      });
      setEditMediaAssetId(null);
      setEditMediaAssetIds([]);
      setEditMediaMimeType(null);
      setEditMediaFileName(null);
      setEditCreativeSource('none');
      setEditWarnings([]);
      setCreativeChoice('none');
      setPosts((prev) => prev.map((p) => (p.id === res.post.id ? res.post : p)));
      showToast('Creative removed — post remains valid.');
    } catch (err: any) {
      setModalError(err?.message || 'Unable to remove creative.');
    } finally {
      setSavingPost(false);
    }
  };

  const handleGenerateOptionalAiCreative = async () => {
    if (!effectiveOrgId) return;
    setGeneratingAiCreative(true);
    clearModalError();
    try {
      const targetPostId = await ensureSavedPostId();
      if (!targetPostId) return;
      const res = await apiRequest<{ asset: BrandCreativeAsset; post: ContentPost; modelUsed: string }>(
        `/api/content/posts/${targetPostId}/generate-creative`,
        {
          method: 'POST',
          headers: { 'X-Organization-Id': effectiveOrgId },
          body: JSON.stringify({
            prompt: aiCreativePrompt,
            aspectRatio: aiCreativeRatio,
            qualityMode: aiCreativeQuality,
          }),
        }
      );
      setEditMediaAssetId(res.asset.id);
      setEditMediaMimeType(res.asset.mimeType);
      setEditMediaFileName(res.asset.fileName);
      setEditCreativeSource('ai_generated');
      setPosts((prev) => prev.map((p) => (p.id === res.post.id ? res.post : p)));
      setLibraryAssets((prev) => [res.asset, ...prev]);
      showToast(`Paddy AI generated image (${res.modelUsed}).`);
    } catch (err: any) {
      showModalApiError(err, 'image');
    } finally {
      setGeneratingAiCreative(false);
    }
  };

  const handleGenerateCarouselCreatives = async () => {
    if (!effectiveOrgId) return;
    setGeneratingAiCreative(true);
    clearModalError();
    let completedCount = 0;
    try {
      const postId = await ensureSavedPostId();
      if (!postId) return;
      const ids: string[] = [];
      for (let i = 0; i < carouselSlideCount; i++) {
        const out = await apiRequest<{ asset: BrandCreativeAsset; post: ContentPost; modelUsed: string }>(
          `/api/content/posts/${postId}/generate-creative`,
          {
            method: 'POST',
            headers: { 'X-Organization-Id': effectiveOrgId },
            body: JSON.stringify({
              prompt:
                carouselSlidePrompts[i] ||
                `Create slide ${i + 1} of ${carouselSlideCount} in a consistent branded carousel.`,
              aspectRatio: aiCreativeRatio,
              qualityMode: aiCreativeQuality,
            }),
          }
        );
        completedCount += 1;
        ids.push(out.asset.id);
        setLibraryAssets((p) => [out.asset, ...p.filter((a) => a.id !== out.asset.id)]);
      }
      await apiRequest(`/api/content/posts/${postId}`, {
        method: 'PATCH',
        headers: { 'X-Organization-Id': effectiveOrgId },
        body: JSON.stringify({ mediaAssetIds: ids, mediaAssetId: ids[0], creativeSource: 'ai_generated' }),
      });
      setEditMediaAssetIds(ids);
      setEditMediaAssetId(ids[0]);
      setEditCreativeSource('ai_generated');
      showToast(`Created ${ids.length} carousel graphics.`);
    } catch (err: any) {
      const formatted = formatContentStudioError(err, 'carousel');
      const message =
        completedCount > 0
          ? `Slide ${completedCount + 1} failed (${completedCount} slide(s) saved to your library): ${formatted.message}`
          : formatted.message;
      setModalError(message);
      setModalErrorDetail({ ...formatted, message });
      setImageRetryMode(formatted.retryable ? 'carousel' : null);
    } finally {
      setGeneratingAiCreative(false);
    }
  };

  const handleApproveSingle = async (postId: string, keepOpen = false) => {
    if (!effectiveOrgId) return;
    setSavingPost(true);
    setModalError(null);
    try {
      const approved = await apiRequest<ContentPost>(`/api/content/posts/${postId}/approve`, {
        method: 'POST',
        headers: { 'X-Organization-Id': effectiveOrgId },
      });
      setPosts((prev) => prev.map((p) => (p.id === approved.id ? approved : p)));
      if (keepOpen && editingPostId === postId) {
        setEditStatus(approved.status);
      }
      showToast('Post approved.');
      refreshWorkspace();
    } catch (err: any) {
      setModalError(err?.message || 'Approval failed.');
    } finally {
      setSavingPost(false);
    }
  };

  const handleBatchApprove = async () => {
    if (!effectiveOrgId || selectedIds.length === 0) return;
    setBatchApproving(true);
    try {
      const res = await apiRequest<{ approvedCount: number; posts: ContentPost[] }>(
        '/api/content/posts/batch-approve',
        {
          method: 'POST',
          headers: { 'X-Organization-Id': effectiveOrgId },
          body: JSON.stringify({ postIds: selectedIds }),
        }
      );
      const updatedMap = new Map(res.posts.map((p) => [p.id, p]));
      setPosts((prev) => prev.map((p) => updatedMap.get(p.id) || p));
      setSelectedIds([]);
      showToast(`Approved ${res.approvedCount} post(s).`);
      refreshWorkspace();
    } catch (err: any) {
      showToast(err?.message || 'Batch approval failed.');
    } finally {
      setBatchApproving(false);
    }
  };

  const handleSchedulePost = async () => {
    if (!effectiveOrgId || !editingPostId) return;
    if (!selectedPublishingChannels.length) {
      setModalError('Select at least one connected social account before scheduling this post.');
      setChannelPickerOpen(true);
      return;
    }
    setSchedulingPost(true);
    setModalError(null);
    try {
      // Persist the editor fields first. Scheduling is a separate endpoint and must
      // never silently discard caption, creative, hashtags, or other edits.
      const saved = await apiRequest<{ post: ContentPost; platformWarnings: string[] }>(
        `/api/content/posts/${editingPostId}`,
        {
          method: 'PATCH',
          headers: { 'X-Organization-Id': effectiveOrgId },
          body: JSON.stringify({
            platform: selectedPublishingChannels[0]?.platform || editPlatform,
            targetAccounts: selectedTargetPayload,
            format: editFormat,
            title: editTitle.trim(),
            topic: editTopic.trim(),
            objective: editObjective.trim(),
            caption: editCaption,
            hashtags: editHashtagsText,
            creativeDirection: editCreativeDirection.trim(),
            ctaText: editCtaText.trim(),
            targetDate: schedDate || editTargetDate || null,
            suggestedTime: schedTime,
            timezone: schedTz,
            ...(editFormat === 'carousel'
              ? { mediaAssetIds: editMediaAssetIds }
              : { mediaAssetId: editMediaAssetId, creativeSource: editCreativeSource }),
          }),
        }
      );
      const res = await apiRequest<{ post: ContentPost; posts?: ContentPost[]; readinessNote: string }>(
        `/api/content/posts/${editingPostId}/schedule`,
        {
          method: 'PATCH',
          headers: { 'X-Organization-Id': effectiveOrgId },
          body: JSON.stringify({
            scheduledDate: schedDate,
            scheduledTime: schedTime,
            timezone: schedTz,
            platform: selectedPublishingChannels[0]?.platform || editPlatform,
            targetAccounts: selectedTargetPayload,
          }),
        }
      );
      const scheduledPosts = res.posts && res.posts.length ? res.posts : [res.post];
      setPosts((prev) => {
        const byId = new Map(prev.map((p) => [p.id, p]));
        scheduledPosts.forEach((post) => byId.set(post.id, post));
        return Array.from(byId.values());
      });
      setEditStatus(res.post.status);
      setEditTargetDate(schedDate);
      setEditPublishDetail(res.readinessNote);
      showToast(`Scheduled for ${schedDate} at ${schedTime} (${schedTz}).`);
      refreshWorkspace();
    } catch (err: any) {
      setModalError(err?.message || 'Unable to schedule post.');
    } finally {
      setSchedulingPost(false);
    }
  };

  const handleCancelSchedule = async (mode: 'unschedule' | 'cancel') => {
    if (!effectiveOrgId || !editingPostId) return;
    setSchedulingPost(true);
    setModalError(null);
    try {
      const updated = await apiRequest<ContentPost>(
        `/api/content/posts/${editingPostId}/cancel-schedule`,
        {
          method: 'POST',
          headers: { 'X-Organization-Id': effectiveOrgId },
          body: JSON.stringify({ mode }),
        }
      );
      setPosts((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
      setEditStatus(updated.status);
      setEditPublishDetail(updated.publishStatusDetail || null);
      showToast(mode === 'cancel' ? 'Schedule cancelled.' : 'Removed from queue.');
      refreshWorkspace();
    } catch (err: any) {
      setModalError(err?.message || 'Unable to update schedule.');
    } finally {
      setSchedulingPost(false);
    }
  };

  const handleConfirmManualPublished = async (postId: string) => {
    if (!effectiveOrgId) return;
    setSavingPost(true);
    try {
      const updated = await apiRequest<ContentPost>(
        `/api/content/posts/${postId}/mark-manual-published`,
        {
          method: 'POST',
          headers: { 'X-Organization-Id': effectiveOrgId },
          body: JSON.stringify({}),
        }
      );
      setPosts((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
      if (editingPostId === postId) {
        setEditStatus(updated.status);
        setEditPublishDetail(updated.publishStatusDetail || null);
      }
      showToast('Marked as manually published.');
      refreshWorkspace();
    } catch (err: any) {
      setModalError(err?.message || 'Unable to mark post as published.');
    } finally {
      setSavingPost(false);
    }
  };

  const handleDeletePost = async () => {
    if (!effectiveOrgId || !editingPostId) return;
    setSavingPost(true);
    setModalError(null);
    try {
      await apiRequest(`/api/content/posts/${editingPostId}`, {
        method: 'DELETE',
        headers: { 'X-Organization-Id': effectiveOrgId },
      });
      setPosts((prev) => prev.filter((p) => p.id !== editingPostId));
      setEditorOpen(false);
      showToast('Post deleted.');
      refreshWorkspace();
    } catch (err: any) {
      setModalError(err?.message || 'Unable to delete post.');
    } finally {
      setSavingPost(false);
    }
  };

  const handleProcessDueQueue = async () => {
    if (!effectiveOrgId) return;
    setProcessingQueue(true);
    try {
      const res = await apiRequest<{
        checked: number;
        published: number;
        manualRequired: number;
        failed: number;
      }>('/api/content/scheduler/process', {
        method: 'POST',
        headers: { 'X-Organization-Id': effectiveOrgId },
      });
      await Promise.all([loadContext(), refreshWorkspace()]);
      if (res.checked === 0) {
        showToast('No scheduled posts are due right now.');
      } else {
        showToast(
          `Processed ${res.checked} due post(s): ${res.published} published, ${res.manualRequired} manual action needed, ${res.failed} failed.`
        );
      }
    } catch (err: any) {
      showToast(err?.message || 'Unable to run scheduled queue check.');
    } finally {
      setProcessingQueue(false);
    }
  };

  // Planner / Brainstorm handlers
  const handleBrainstorm = async () => {
    if (!effectiveOrgId) return;
    setBrainstorming(true);
    setPlannerError(null);
    setPlannerErrorDetail(null);
    try {
      const result = await apiRequest<ContentBrainstormResult>('/api/content/brainstorm', {
        method: 'POST',
        headers: { 'X-Organization-Id': effectiveOrgId },
        body: JSON.stringify({
          campaignTheme: planTheme,
          objective: planObjective,
          targetAudience: planAudience,
          tone: planTone,
          style: planStyle,
          productsServices: planProducts,
          promotionsOffers: planOffers,
          topicsToAvoid: planAvoid,
          platforms: planPlatforms,
          formats: planFormats,
          startDate: planStartDate,
          endDate: planEndDate,
          daysOfWeek: planDaysOfWeek,
          clarifyingAnswers,
        }),
      });
      setBrainstormResult(result);
      showToast('Paddy AI brainstorm ready — review pillars and questions below.');
    } catch (err: any) {
      const formatted = formatContentStudioError(err, 'text');
      setPlannerError(formatted.message);
      setPlannerErrorDetail(formatted);
    } finally {
      setBrainstorming(false);
    }
  };

  const handleGenerateMultiDayPlan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!effectiveOrgId) return;
    setGeneratingPlan(true);
    setPlannerError(null);
    setPlannerErrorDetail(null);
    try {
      const res = await apiRequest<{
        plan: ContentPlan | null;
        posts: ContentPost[];
        modelUsed: string;
      }>('/api/content/plans/generate', {
        method: 'POST',
        headers: { 'X-Organization-Id': effectiveOrgId },
        body: JSON.stringify({
          title: planTheme || 'Multi-day Content Plan',
          campaignTheme: planTheme,
          objective: planObjective,
          targetAudience: planAudience,
          tone: planTone,
          style: planStyle,
          productsServices: planProducts,
          promotionsOffers: planOffers,
          topicsToAvoid: planAvoid,
          platforms: planPlatforms,
          formats: planFormats,
          startDate: planStartDate,
          endDate: planEndDate,
          daysOfWeek: planDaysOfWeek,
          timezone: displayTimezone,
          initialStatus: planInitialStatus,
          clarifyingAnswers,
          brainstormNotes: brainstormResult,
        }),
      });
      if (res.plan) setPlans((prev) => [res.plan!, ...prev]);
      setPosts((prev) => [...res.posts, ...prev]);
      setCursorDate(planStartDate);
      setActiveTab('calendar');
      showToast(
        `Generated ${res.posts.length} posts (${
          planInitialStatus === 'draft' ? 'draft' : 'pending approval'
        }). Nothing was auto-scheduled.`
      );
      refreshWorkspace();
    } catch (err: any) {
      const formatted = formatContentStudioError(err, 'text');
      setPlannerError(formatted.message);
      setPlannerErrorDetail(formatted);
    } finally {
      setGeneratingPlan(false);
    }
  };

  const toggleDayOfWeek = (day: string) => {
    setPlanDaysOfWeek((prev) =>
      prev.includes(day) ? prev.filter((d) => d !== day) : [...prev, day]
    );
  };

  const toggleListValue = <T extends string>(list: T[], val: T, setter: (next: T[]) => void) => {
    setter(list.includes(val) ? (list.length > 1 ? list.filter((x) => x !== val) : list) : [...list, val]);
  };

  const shiftPeriod = (direction: -1 | 1) => {
    const d = new Date(`${cursorDate}T00:00:00Z`);
    if (viewMode === 'month') {
      d.setUTCMonth(d.getUTCMonth() + direction);
    } else {
      d.setUTCDate(d.getUTCDate() + direction * 7);
    }
    setCursorDate(d.toISOString().slice(0, 10));
  };

  const cursorObj = new Date(`${cursorDate}T00:00:00Z`);
  const monthLabel = cursorObj.toLocaleDateString('en-US', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
  const monthCells = getMonthGridDates(cursorObj.getUTCFullYear(), cursorObj.getUTCMonth());
  const weekDates = getWeekDates(cursorDate);
  const matchingChannelsForEdit = connectedChannels.channels;
  const selectedPublishingChannels = useMemo(
    () => matchingChannelsForEdit.filter((channel) => schedChannelIds.includes(channel.id)),
    [matchingChannelsForEdit, schedChannelIds]
  );
  const compatibleFormats = useMemo(() => {
    if (!selectedPublishingChannels.length) return FORMATS;
    return FORMATS.filter((format) =>
      selectedPublishingChannels.every((channel) => channel.supportedFormats.includes(format.value))
    );
  }, [selectedPublishingChannels]);
  const toggleScheduleChannel = (channelId: string) => {
    const channel = matchingChannelsForEdit.find((item) => item.id === channelId);
    if (!channel) return;
    const nextIds = schedChannelIds.includes(channelId)
      ? schedChannelIds.filter((id) => id !== channelId)
      : [...schedChannelIds, channelId];
    const nextChannels = matchingChannelsForEdit.filter((item) => nextIds.includes(item.id));
    setSchedChannelIds(nextIds);
    if (nextChannels.length) {
      setEditPlatform(nextChannels[0].platform);
      const nextFormats = FORMATS.filter((format) =>
        nextChannels.every((item) => item.supportedFormats.includes(format.value))
      );
      setEditFormat((current) => nextFormats.some((format) => format.value === current) ? current : nextFormats[0]?.value || 'static');
    }
  };
  const selectedTargetPayload = selectedPublishingChannels.map(({ id, platform, label }) => ({ id, platform, label }));

  const approvableSelectedCount = selectedIds.filter((id) => {
    const p = posts.find((x) => x.id === id);
    return p && (p.status === 'draft' || p.status === 'awaiting_approval');
  }).length;

  return (
    <div className="dsp-content-studio">
      <PageHeader
        eyebrow="Editorial, Planning & Social Publishing"
        title="Content Studio"
        subtitle="Create calendars and posts manually, upload or reuse media, then approve and schedule. Paddy AI is optional for ideas, captions and visual assistance."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {activeOrgId === 'all' && organizations.length > 0 && (
              <select
                aria-label="Active workspace"
                value={effectiveOrgId}
                onChange={(e) => setSelectedOrgId(e.target.value)}
                className="rounded-lg border border-[#dfe7e1] bg-white px-3 py-2 text-xs font-medium text-[#15221b]"
              >
                {organizations.map((org) => (
                  <option key={org.id} value={org.id}>
                    {org.name}
                  </option>
                ))}
              </select>
            )}
            {canApprove && (
              <button
                type="button"
                onClick={handleProcessDueQueue}
                disabled={processingQueue || !effectiveOrgId}
                className="px-3 py-2 rounded-lg border border-[#dfe7e1] bg-white hover:bg-[#f7faf8] text-xs font-semibold text-[#33453a] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${processingQueue ? 'animate-spin' : ''}`} />
                {processingQueue ? 'Checking queue…' : 'Process due posts'}
              </button>
            )}
            {canWrite && (
              <button
                type="button"
                onClick={() => openNewPostModal()}
                disabled={!effectiveOrgId}
                className="px-3.5 py-2 rounded-lg bg-[#16834b] hover:bg-[#116d3e] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Plus className="w-3.5 h-3.5" />
                New post
              </button>
            )}
          </div>
        }
      />

      {/* Primary KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-5 gap-3 mb-5">
        <StatCard
          label="Pending & draft"
          value={counts.awaiting}
          detail="Awaiting review"
          icon={<Clock className="w-4 h-4" />}
          tone={counts.awaiting > 0 ? 'warning' : 'default'}
        />
        <StatCard
          label="Approved"
          value={counts.approved}
          detail="Ready to schedule"
          icon={<Check className="w-4 h-4" />}
        />
        <StatCard
          label="Scheduled"
          value={counts.scheduled}
          detail={`In ${displayTimezone}`}
          icon={<CalendarIcon className="w-4 h-4" />}
        />
        <StatCard
          label="Published"
          value={counts.published}
          detail="Verified live or confirmed"
          icon={<CheckCircle2 className="w-4 h-4" />}
        />
        <StatCard
          label="Manual action"
          value={counts.manual}
          detail="Requires manual post or retry"
          icon={<FileText className="w-4 h-4" />}
          tone={counts.manual > 0 ? 'warning' : 'default'}
        />
      </div>

      {/* Navigation Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#e6ece8] mb-5 pb-3">
        <div className="inline-flex rounded-lg border border-[#e6ece8] bg-white p-1 gap-1">
          <button
            type="button"
            onClick={() => setActiveTab('calendar')}
            className={`px-3.5 py-1.5 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer ${
              activeTab === 'calendar'
                ? 'bg-[#16834b] text-white'
                : 'text-[#52635a] hover:bg-[#f7faf8]'
            }`}
          >
            <CalendarIcon className="w-3.5 h-3.5" />
            Calendar & Queue
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('planner')}
            className={`px-3.5 py-1.5 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer ${
              activeTab === 'planner'
                ? 'bg-[#16834b] text-white'
                : 'text-[#52635a] hover:bg-[#f7faf8]'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5" />
            AI Planner & Brainstorm
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('channels')}
            className={`px-3.5 py-1.5 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer ${
              activeTab === 'channels'
                ? 'bg-[#16834b] text-white'
                : 'text-[#52635a] hover:bg-[#f7faf8]'
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            Connected Channels
          </button>
        </div>

        <div className="flex items-center gap-2 text-xs text-[#647168]">
          <span>Display timezone:</span>
          <select
            aria-label="Calendar display timezone"
            value={displayTimezone}
            onChange={(e) => setDisplayTimezone(e.target.value)}
            className="rounded-md border border-[#dfe7e1] bg-white px-2.5 py-1 text-xs text-[#15221b]"
          >
            {COMMON_TIMEZONES.map((tz) => (
              <option key={tz} value={tz}>
                {tz}
              </option>
            ))}
          </select>
        </div>
      </div>

      {contextError && (
        <div role="alert" className="mb-4 rounded-lg border border-[#f2c9c9] bg-[#fff5f5] p-3 text-xs text-[#a13636]">
          {contextError}
        </div>
      )}

      {/* TAB 1: CALENDAR & QUEUE */}
      {activeTab === 'calendar' && (
        <div className="space-y-4">
          <div className="bg-white border border-[#e6ece8] rounded-xl p-4">
            {/* Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex rounded-lg border border-[#e6ece8] bg-[#f7faf8] p-0.5">
                  {(['month', 'week', 'list'] as const).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => setViewMode(mode)}
                      className={`px-3 py-1 rounded-md text-xs font-semibold capitalize cursor-pointer ${
                        viewMode === mode
                          ? 'bg-white text-[#15221b] shadow-xs'
                          : 'text-[#647168] hover:text-[#15221b]'
                      }`}
                    >
                      {mode}
                    </button>
                  ))}
                </div>

                {viewMode !== 'list' && (
                  <div className="flex items-center gap-1.5 ml-1">
                    <button
                      type="button"
                      aria-label="Previous period"
                      onClick={() => shiftPeriod(-1)}
                      className="p-1.5 rounded-md border border-[#e6ece8] hover:bg-[#f7faf8] text-[#33453a] cursor-pointer"
                    >
                      <ChevronLeft className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setCursorDate(todayIso())}
                      className="px-2.5 py-1 rounded-md border border-[#e6ece8] hover:bg-[#f7faf8] text-xs font-medium text-[#33453a] cursor-pointer"
                    >
                      Today
                    </button>
                    <button
                      type="button"
                      aria-label="Next period"
                      onClick={() => shiftPeriod(1)}
                      className="p-1.5 rounded-md border border-[#e6ece8] hover:bg-[#f7faf8] text-[#33453a] cursor-pointer"
                    >
                      <ChevronRight className="w-4 h-4" />
                    </button>
                    <span className="text-sm font-bold text-[#15221b] ml-1">{monthLabel}</span>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="Filter by status"
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  className="rounded-lg border border-[#dfe7e1] bg-white px-2.5 py-1.5 text-xs text-[#33453a]"
                >
                  <option value="all">All statuses</option>
                  {Object.entries(STATUS_META).map(([key, meta]) => (
                    <option key={key} value={key}>
                      {meta.label}
                    </option>
                  ))}
                </select>
                <select
                  aria-label="Filter by platform"
                  value={platformFilter}
                  onChange={(e) => setPlatformFilter(e.target.value)}
                  className="rounded-lg border border-[#dfe7e1] bg-white px-2.5 py-1.5 text-xs text-[#33453a]"
                >
                  <option value="all">All platforms</option>
                  {PLATFORMS.map((p) => (
                    <option key={p.value} value={p.value}>
                      {p.label}
                    </option>
                  ))}
                </select>

                {canApprove && approvableSelectedCount > 0 && (
                  <button
                    type="button"
                    disabled={batchApproving}
                    onClick={handleBatchApprove}
                    className="px-3 py-1.5 rounded-lg bg-[#16834b] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                  >
                    {batchApproving
                      ? 'Approving…'
                      : `Approve selected (${approvableSelectedCount})`}
                  </button>
                )}
              </div>
            </div>

            {contextLoading ? (
              <div className="py-12 flex items-center justify-center gap-2 text-xs text-[#718078]">
                <Loader2 className="w-4 h-4 animate-spin" />
                Loading Content Studio calendar…
              </div>
            ) : viewMode === 'month' ? (
              <div className="overflow-x-auto">
                <div className="min-w-[780px]">
                  <div className="grid grid-cols-7 gap-2 mb-2">
                    {DAYS_OF_WEEK.map((d) => (
                      <div key={d} className="text-[11px] font-semibold text-[#718078] px-1">
                        {d}
                      </div>
                    ))}
                  </div>
                  <div className="grid grid-cols-7 gap-2">
                    {monthCells.map((cell) => {
                      const dayPosts = filteredPosts.filter((p) => getPostCalendarDate(p) === cell.iso);
                      const isToday = cell.iso === todayIso();
                      return (
                        <div
                          key={cell.iso}
                          className={`min-h-[124px] rounded-lg border p-2 flex flex-col justify-between ${
                            cell.inMonth
                              ? 'bg-[#f7faf8] border-[#e6ece8]'
                              : 'bg-[#fbfcfb] border-[#eef2ef] opacity-60'
                          } ${isToday ? 'ring-1 ring-[#16834b]' : ''}`}
                        >
                          <div className="flex items-center justify-between mb-1.5">
                            <span
                              className={`text-[11px] tabular-nums font-semibold ${
                                isToday ? 'text-[#16834b]' : 'text-[#52635a]'
                              }`}
                            >
                              {Number(cell.iso.slice(8, 10))}
                            </span>
                            {canWrite && (
                              <button
                                type="button"
                                aria-label={`Add post on ${cell.iso}`}
                                onClick={() => openNewPostModal(cell.iso)}
                                className="text-[#718078] hover:text-[#16834b] cursor-pointer"
                              >
                                <Plus className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                          <div className="space-y-1 flex-1">
                            {dayPosts.map((post) => {
                              const meta = STATUS_META[post.status] || STATUS_META.draft;
                              const timeStr = post.scheduledFor
                                ? formatScheduledLocal(post.scheduledFor, displayTimezone).time
                                : post.suggestedTime || '';
                              return (
                                <button
                                  key={post.id}
                                  type="button"
                                  onClick={() => openEditPostModal(post)}
                                  className="w-full text-left rounded-md border border-[#dfe7e1] bg-white hover:border-[#16834b] px-2 py-1.5 transition-colors cursor-pointer"
                                >
                                  <div className="flex items-center justify-between gap-1 text-[10px] text-[#647168]">
                                    <span className="capitalize font-semibold truncate">
                                      {post.platform}
                                      {timeStr ? ` · ${timeStr}` : ''}
                                    </span>
                                    {post.mediaKind === 'video' ? (
                                      <Film className="w-3 h-3 shrink-0 text-[#16834b]" />
                                    ) : post.mediaKind === 'image' ? (
                                      <ImageIcon className="w-3 h-3 shrink-0 text-[#16834b]" />
                                    ) : null}
                                  </div>
                                  <div className="text-[11px] font-semibold text-[#15221b] truncate mt-0.5">
                                    {post.title}
                                  </div>
                                  <div className="mt-1">
                                    <StatusLabel label={meta.label} tone={meta.tone} />
                                  </div>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            ) : viewMode === 'week' ? (
              <div className="overflow-x-auto">
                <div className="grid grid-cols-7 gap-3 min-w-[840px]">
                  {weekDates.map((iso) => {
                    const dayPosts = filteredPosts.filter((p) => getPostCalendarDate(p) === iso);
                    const dateObj = new Date(`${iso}T00:00:00Z`);
                    const dayLabel = dateObj.toLocaleDateString('en-US', {
                      weekday: 'short',
                      month: 'short',
                      day: 'numeric',
                      timeZone: 'UTC',
                    });
                    return (
                      <div
                        key={iso}
                        className="rounded-lg border border-[#e6ece8] bg-[#f7faf8] p-2.5 min-h-[260px]"
                      >
                        <div className="flex items-center justify-between mb-2">
                          <span className="text-xs font-bold text-[#15221b]">{dayLabel}</span>
                          {canWrite && (
                            <button
                              type="button"
                              aria-label={`Add post on ${iso}`}
                              onClick={() => openNewPostModal(iso)}
                              className="text-[#718078] hover:text-[#16834b] cursor-pointer"
                            >
                              <Plus className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                        <div className="space-y-2">
                          {dayPosts.length === 0 ? (
                            <p className="text-[11px] text-[#829087]">No posts</p>
                          ) : (
                            dayPosts.map((post) => {
                              const meta = STATUS_META[post.status] || STATUS_META.draft;
                              return (
                                <button
                                  key={post.id}
                                  type="button"
                                  onClick={() => openEditPostModal(post)}
                                  className="w-full text-left rounded-lg border border-[#dfe7e1] bg-white hover:border-[#16834b] p-2.5 cursor-pointer"
                                >
                                  <div className="flex items-center justify-between text-[10px] text-[#647168] capitalize">
                                    <span>
                                      {post.platform} · {post.format}
                                    </span>
                                    <span className="tabular-nums">
                                      {post.scheduledFor
                                        ? formatScheduledLocal(post.scheduledFor, displayTimezone).time
                                        : post.suggestedTime || ''}
                                    </span>
                                  </div>
                                  <div className="text-xs font-semibold text-[#15221b] mt-1 line-clamp-2">
                                    {post.title}
                                  </div>
                                  {post.caption && (
                                    <p className="text-[11px] text-[#647168] mt-1 line-clamp-2">
                                      {post.caption}
                                    </p>
                                  )}
                                  <div className="mt-2 flex items-center justify-between">
                                    <StatusLabel label={meta.label} tone={meta.tone} />
                                    {post.mediaKind && (
                                      <span className="text-[10px] text-[#52635a] capitalize">
                                        {post.mediaKind}
                                      </span>
                                    )}
                                  </div>
                                </button>
                              );
                            })
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : (
              /* LIST VIEW */
              <div className="overflow-x-auto">
                {filteredPosts.length === 0 ? (
                  <div className="py-10 text-center">
                    <ListIcon className="w-7 h-7 text-[#829087] mx-auto mb-2" />
                    <p className="text-xs font-semibold text-[#52635a]">
                      No content posts match the current filter.
                    </p>
                    <p className="text-[11px] text-[#829087] mt-1">
                      Create a single post or generate a multi-day plan in AI Planner & Brainstorm.
                    </p>
                  </div>
                ) : (
                  <table className="w-full text-left border-collapse min-w-[760px]">
                    <thead>
                      <tr className="border-b border-[#e6ece8] text-[11px] font-semibold text-[#718078]">
                        {canApprove && <th className="py-2.5 pr-2 w-8" />}
                        <th className="py-2.5 pr-3">Post</th>
                        <th className="py-2.5 pr-3">Platform</th>
                        <th className="py-2.5 pr-3">Creative</th>
                        <th className="py-2.5 pr-3">Date & Schedule ({displayTimezone})</th>
                        <th className="py-2.5 pr-3">Status</th>
                        <th className="py-2.5 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#eef2ef] text-xs">
                      {filteredPosts.map((post) => {
                        const meta = STATUS_META[post.status] || STATUS_META.draft;
                        const localSched = post.scheduledFor
                          ? formatScheduledLocal(post.scheduledFor, displayTimezone)
                          : null;
                        const isChecked = selectedIds.includes(post.id);
                        return (
                          <tr key={post.id} className="hover:bg-[#f7faf8]">
                            {canApprove && (
                              <td className="py-3 pr-2">
                                <input
                                  type="checkbox"
                                  aria-label={`Select ${post.title}`}
                                  checked={isChecked}
                                  onChange={(e) =>
                                    setSelectedIds((prev) =>
                                      e.target.checked
                                        ? [...prev, post.id]
                                        : prev.filter((x) => x !== post.id)
                                    )
                                  }
                                />
                              </td>
                            )}
                            <td className="py-3 pr-3 max-w-[260px]">
                              <button
                                type="button"
                                onClick={() => openEditPostModal(post)}
                                className="font-semibold text-[#15221b] hover:text-[#16834b] text-left block truncate cursor-pointer"
                              >
                                {post.title}
                              </button>
                              <span className="text-[11px] text-[#718078] block truncate">
                                {post.caption || 'No caption yet'}
                              </span>
                            </td>
                            <td className="py-3 pr-3 capitalize text-[#52635a]">
                              {post.platform} · {post.format}
                            </td>
                            <td className="py-3 pr-3 text-[#52635a]">
                              {post.mediaAssetId ? (
                                <span className="inline-flex items-center gap-1">
                                  {post.mediaKind === 'video' ? (
                                    <Film className="w-3.5 h-3.5 text-[#16834b]" />
                                  ) : (
                                    <ImageIcon className="w-3.5 h-3.5 text-[#16834b]" />
                                  )}
                                  <span className="capitalize">
                                    {post.creativeSource === 'ai_generated'
                                      ? 'Paddy AI'
                                      : post.creativeSource || 'Attached'}
                                  </span>
                                </span>
                              ) : (
                                <span className="text-[#829087]">Optional / none</span>
                              )}
                            </td>
                            <td className="py-3 pr-3 tabular-nums text-[#52635a]">
                              {localSched ? (
                                <span>
                                  {localSched.date} {localSched.time}
                                </span>
                              ) : post.targetDate ? (
                                <span>{post.targetDate} (unscheduled)</span>
                              ) : (
                                <span className="text-[#829087]">No date</span>
                              )}
                            </td>
                            <td className="py-3 pr-3">
                              <StatusLabel label={meta.label} tone={meta.tone} />
                            </td>
                            <td className="py-3 text-right space-x-2 whitespace-nowrap">
                              {canApprove &&
                                (post.status === 'draft' || post.status === 'awaiting_approval') && (
                                  <button
                                    type="button"
                                    onClick={() => handleApproveSingle(post.id)}
                                    className="text-[11px] font-semibold text-[#16834b] hover:underline cursor-pointer"
                                  >
                                    Approve
                                  </button>
                                )}
                              {canWrite && post.status === 'manual_required' && (
                                <button
                                  type="button"
                                  onClick={() => handleConfirmManualPublished(post.id)}
                                  className="text-[11px] font-semibold text-[#16834b] hover:underline cursor-pointer"
                                >
                                  Confirm posted
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => openEditPostModal(post)}
                                className="text-[11px] font-semibold text-[#33453a] hover:underline cursor-pointer"
                              >
                                {post.status === 'approved' ? 'Schedule / Edit' : 'Open'}
                              </button>
                              {canWrite && (
                                <button
                                  type="button"
                                  onClick={() => handleDeletePlannerPost(post)}
                                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#b42318] hover:underline cursor-pointer"
                                  aria-label={`Delete ${post.title}`}
                                  title="Delete content"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                  Delete
                                </button>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: AI PLANNER & BRAINSTORM */}
      {activeTab === 'planner' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <form
            onSubmit={handleGenerateMultiDayPlan}
            className="lg:col-span-7 bg-white border border-[#e6ece8] rounded-xl p-5 space-y-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold text-[#15221b]">
                  Plan multi-day calendar with Paddy AI
                </h2>
                <p className="text-xs text-[#718078] mt-1">
                  Grounded in your workspace Brand Profile
                  {brandProfile?.businessName ? ` (${brandProfile.businessName})` : ''}. Generates
                  posts for review — nothing is auto-scheduled and visual generation remains optional.
                </p>
              </div>
              <StatusLabel
                label={brandProfile?.businessName ? 'Brand grounded' : 'Basic workspace'}
                tone={brandProfile?.businessName ? 'success' : 'neutral'}
              />
            </div>

            {plannerError && (
              <div role="alert" className="rounded-lg border border-[#f2c9c9] bg-[#fff5f5] p-3 text-xs text-[#a13636] space-y-1">
                {plannerErrorDetail?.title && (
                  <div className="font-bold text-[#8a2828]">{plannerErrorDetail.title}</div>
                )}
                <div>{plannerError}</div>
                {(plannerErrorDetail?.stage || plannerErrorDetail?.diagnosticId) && (
                  <div className="text-[10px] text-[#8f5252]">
                    {plannerErrorDetail.stage ? `Stage: ${plannerErrorDetail.stage}` : ''}
                    {plannerErrorDetail.stage && plannerErrorDetail.diagnosticId ? ' · ' : ''}
                    {plannerErrorDetail.diagnosticId ? `Ref: ${plannerErrorDetail.diagnosticId}` : ''}
                  </div>
                )}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="text-xs font-semibold text-[#52635a] sm:col-span-2">
                Campaign theme / brief
                <input
                  required
                  value={planTheme}
                  onChange={(e) => setPlanTheme(e.target.value)}
                  placeholder="e.g. January Smile Makeover & Consultation Drive"
                  className="mt-1 block w-full rounded-lg border border-[#dfe7e1] px-3 py-2 text-xs font-normal"
                />
              </label>

              <label className="text-xs font-semibold text-[#52635a]">
                Objective
                <input
                  value={planObjective}
                  onChange={(e) => setPlanObjective(e.target.value)}
                  placeholder="e.g. Book consultations & educate buyers"
                  className="mt-1 block w-full rounded-lg border border-[#dfe7e1] px-3 py-2 text-xs font-normal"
                />
              </label>

              <label className="text-xs font-semibold text-[#52635a]">
                Target audience
                <input
                  value={planAudience}
                  onChange={(e) => setPlanAudience(e.target.value)}
                  placeholder="e.g. Young professionals in Lagos"
                  className="mt-1 block w-full rounded-lg border border-[#dfe7e1] px-3 py-2 text-xs font-normal"
                />
              </label>

              <label className="text-xs font-semibold text-[#52635a]">
                Tone of voice
                <input
                  value={planTone}
                  onChange={(e) => setPlanTone(e.target.value)}
                  placeholder="e.g. Warm, expert, trustworthy"
                  className="mt-1 block w-full rounded-lg border border-[#dfe7e1] px-3 py-2 text-xs font-normal"
                />
              </label>

              <label className="text-xs font-semibold text-[#52635a]">
                Content style
                <input
                  value={planStyle}
                  onChange={(e) => setPlanStyle(e.target.value)}
                  placeholder="e.g. Educational tips + client proof"
                  className="mt-1 block w-full rounded-lg border border-[#dfe7e1] px-3 py-2 text-xs font-normal"
                />
              </label>

              <label className="text-xs font-semibold text-[#52635a]">
                Products / services focus
                <input
                  value={planProducts}
                  onChange={(e) => setPlanProducts(e.target.value)}
                  placeholder="Leave blank to pull from Brand Profile"
                  className="mt-1 block w-full rounded-lg border border-[#dfe7e1] px-3 py-2 text-xs font-normal"
                />
              </label>

              <label className="text-xs font-semibold text-[#52635a]">
                Verified offers / promotions
                <input
                  value={planOffers}
                  onChange={(e) => setPlanOffers(e.target.value)}
                  placeholder="e.g. Free 15-min consultation this month"
                  className="mt-1 block w-full rounded-lg border border-[#dfe7e1] px-3 py-2 text-xs font-normal"
                />
              </label>

              <label className="text-xs font-semibold text-[#52635a] sm:col-span-2">
                Topics or claims to avoid
                <input
                  value={planAvoid}
                  onChange={(e) => setPlanAvoid(e.target.value)}
                  placeholder="e.g. Unverified before/after claims, competitor names"
                  className="mt-1 block w-full rounded-lg border border-[#dfe7e1] px-3 py-2 text-xs font-normal"
                />
              </label>
            </div>

            <div>
              <div className="text-xs font-semibold text-[#52635a] mb-1.5">Platforms</div>
              <div className="flex flex-wrap gap-2">
                {PLATFORMS.map((p) => {
                  const selected = planPlatforms.includes(p.value);
                  return (
                    <button
                      key={p.value}
                      type="button"
                      onClick={() => toggleListValue(planPlatforms, p.value, setPlanPlatforms)}
                      className={`px-3 py-1.5 rounded-lg border text-xs font-medium cursor-pointer ${
                        selected
                          ? 'bg-[#e6f4eb] border-[#16834b] text-[#15221b]'
                          : 'bg-white border-[#dfe7e1] text-[#647168]'
                      }`}
                    >
                      {p.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <div className="text-xs font-semibold text-[#52635a] mb-1.5">Content formats</div>
              <div className="flex flex-wrap gap-2">
                {FORMATS.map((f) => {
                  const selected = planFormats.includes(f.value);
                  return (
                    <button
                      key={f.value}
                      type="button"
                      onClick={() => toggleListValue(planFormats, f.value, setPlanFormats)}
                      className={`px-3 py-1.5 rounded-lg border text-xs font-medium cursor-pointer ${
                        selected
                          ? 'bg-[#e6f4eb] border-[#16834b] text-[#15221b]'
                          : 'bg-white border-[#dfe7e1] text-[#647168]'
                      }`}
                    >
                      {f.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <label className="text-xs font-semibold text-[#52635a]">
                Start date
                <input
                  type="date"
                  required
                  value={planStartDate}
                  onChange={(e) => setPlanStartDate(e.target.value)}
                  className="mt-1 block w-full rounded-lg border border-[#dfe7e1] px-3 py-2 text-xs font-normal"
                />
              </label>
              <label className="text-xs font-semibold text-[#52635a]">
                End date
                <input
                  type="date"
                  required
                  value={planEndDate}
                  onChange={(e) => setPlanEndDate(e.target.value)}
                  className="mt-1 block w-full rounded-lg border border-[#dfe7e1] px-3 py-2 text-xs font-normal"
                />
              </label>
              <label className="text-xs font-semibold text-[#52635a]">
                Create posts as
                <select
                  value={planInitialStatus}
                  onChange={(e) =>
                    setPlanInitialStatus(e.target.value as 'awaiting_approval' | 'draft')
                  }
                  className="mt-1 block w-full rounded-lg border border-[#dfe7e1] px-3 py-2 text-xs font-normal bg-white"
                >
                  <option value="awaiting_approval">Pending approval</option>
                  <option value="draft">Draft</option>
                </select>
              </label>
            </div>

            <div>
              <div className="text-xs font-semibold text-[#52635a] mb-1.5">Posting days of week</div>
              <div className="flex flex-wrap gap-1.5">
                {DAYS_OF_WEEK.map((d) => {
                  const active = planDaysOfWeek.includes(d);
                  return (
                    <button
                      key={d}
                      type="button"
                      onClick={() => toggleDayOfWeek(d)}
                      className={`px-3 py-1.5 rounded-lg border text-xs font-semibold cursor-pointer ${
                        active
                          ? 'bg-[#16834b] border-[#16834b] text-white'
                          : 'bg-white border-[#dfe7e1] text-[#52635a]'
                      }`}
                    >
                      {d}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="pt-3 border-t border-[#eef2ef] flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                disabled={brainstorming || generatingPlan || !canWrite}
                onClick={handleBrainstorm}
                className="px-4 py-2 rounded-lg border border-[#dfe7e1] bg-white hover:bg-[#f7faf8] text-xs font-semibold text-[#15221b] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Sparkles className="w-3.5 h-3.5 text-[#16834b]" />
                {brainstorming ? 'Brainstorming…' : 'Brainstorm with Paddy'}
              </button>
              <button
                type="submit"
                disabled={generatingPlan || brainstorming || !canWrite}
                className="px-4 py-2 rounded-lg bg-[#16834b] hover:bg-[#116d3e] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <CalendarIcon className="w-3.5 h-3.5" />
                {generatingPlan ? 'Generating calendar…' : 'Generate calendar plan'}
              </button>
            </div>
          </form>

          {/* Brainstorm Output & Recent Plans */}
          <div className="lg:col-span-5 space-y-4">
            <div className="bg-white border border-[#e6ece8] rounded-xl p-5">
              <h3 className="text-sm font-bold text-[#15221b] mb-2">
                Paddy brainstorm & clarifying questions
              </h3>
              {!brainstormResult ? (
                <p className="text-xs text-[#718078] leading-relaxed">
                  Click <strong>Brainstorm with Paddy</strong> to explore tailored content pillars,
                  brand truths, and clarifying questions before generating your multi-day calendar.
                </p>
              ) : (
                <div className="space-y-4 text-xs">
                  <p className="text-[#33453a] leading-relaxed">{brainstormResult.summary}</p>
                  {brainstormResult.recommendedPostingCadence && (
                    <div className="rounded-lg bg-[#f7faf8] border border-[#e6ece8] p-3 text-[#52635a]">
                      <strong>Recommended cadence: </strong>
                      {brainstormResult.recommendedPostingCadence}
                    </div>
                  )}

                  {brainstormResult.clarifyingQuestions.length > 0 && (
                    <div className="space-y-2.5">
                      <div className="font-bold text-[#15221b]">
                        Optional clarifying answers (feeds into plan generation)
                      </div>
                      {brainstormResult.clarifyingQuestions.map((q) => (
                        <label key={q.id} className="block text-[11px] font-semibold text-[#52635a]">
                          {q.question}
                          <input
                            value={clarifyingAnswers[q.id] || ''}
                            onChange={(e) =>
                              setClarifyingAnswers((prev) => ({
                                ...prev,
                                [q.id]: e.target.value,
                              }))
                            }
                            placeholder={q.placeholder || 'Add details…'}
                            className="mt-1 block w-full rounded-lg border border-[#dfe7e1] px-2.5 py-1.5 text-xs font-normal"
                          />
                        </label>
                      ))}
                    </div>
                  )}

                  {brainstormResult.contentPillars.length > 0 && (
                    <div className="space-y-2">
                      <div className="font-bold text-[#15221b]">Proposed content pillars</div>
                      {brainstormResult.contentPillars.map((pillar, i) => (
                        <div key={i} className="rounded-lg border border-[#e6ece8] p-3">
                          <div className="font-bold text-[#15221b]">{pillar.name}</div>
                          <p className="text-[11px] text-[#647168] mt-0.5">{pillar.angle}</p>
                          {pillar.sampleTopics.length > 0 && (
                            <ul className="list-disc pl-4 mt-1.5 space-y-0.5 text-[11px] text-[#52635a]">
                              {pillar.sampleTopics.map((t, idx) => (
                                <li key={idx}>{t}</li>
                              ))}
                            </ul>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            {plans.length > 0 && (
              <div className="bg-white border border-[#e6ece8] rounded-xl p-5">
                <h3 className="text-sm font-bold text-[#15221b] mb-3">Recent content plans</h3>
                <div className="divide-y divide-[#eef2ef] text-xs">
                  {plans.slice(0, 5).map((plan) => (
                    <div key={plan.id} className="py-2.5 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-semibold text-[#15221b] truncate">{plan.title}</div>
                        <div className="text-[11px] text-[#718078] tabular-nums">
                          {plan.startDate} to {plan.endDate} · {plan.platforms.join(', ')}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setCursorDate(plan.startDate);
                          setActiveTab('calendar');
                        }}
                        className="text-[11px] font-semibold text-[#16834b] hover:underline shrink-0 cursor-pointer"
                      >
                        View dates
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: CONNECTED CHANNELS */}
      {activeTab === 'channels' && (
        <div className="space-y-4">
          <ProviderConnectionsPanel
            area="social"
            organizationId={effectiveOrgId}
            canManage={canManageIntegrations}
            showToast={showToast}
          />
          <div className="bg-white border border-[#e6ece8] rounded-xl p-5">
            <h3 className="text-sm font-bold text-[#15221b] mb-1">
              Publishing targets & honest automation capability
            </h3>
            <p className="text-xs text-[#718078] mb-4">
              Facebook Pages and Instagram Business accounts connected via Meta Social publish
              automatically when due. Platforms without an active provider connection queue cleanly
              as <strong>Manual action needed</strong> so nothing is ever falsely marked published.
            </p>
            {connectedChannels.channels.length === 0 ? (
              <p className="text-xs text-[#647168] rounded-lg border border-dashed border-[#dfe7e1] p-4">
                {connectedChannels.note ||
                  'No Facebook Pages or Instagram Business accounts discovered yet for this workspace.'}
              </p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {connectedChannels.channels.map((ch) => (
                  <div
                    key={ch.id}
                    className="rounded-lg border border-[#e6ece8] p-3 flex items-center justify-between"
                  >
                    <div>
                      <div className="text-xs font-bold text-[#15221b]">{ch.label}</div>
                      <div className="text-[11px] text-[#718078] capitalize">
                        {ch.platform} · Direct API publishing
                      </div>
                    </div>
                    <StatusLabel label="Connected" tone="success" />
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* POST EDITOR, OPTIONAL CREATIVE & INDIVIDUAL SCHEDULER MODAL */}
      <ModalShell
        isOpen={editorOpen}
        title={editingPostId ? 'Review, creative & schedule' : 'Create content post'}
        subtitle="Edit copy, optionally attach an image/video or generate one with Paddy AI, approve, and schedule individually."
        onClose={() => setEditorOpen(false)}
      >
        <div className="space-y-5">
          {modalError && (
            <div role="alert" className="rounded-lg border border-[#f2c9c9] bg-[#fff5f5] p-3 text-xs text-[#a13636] space-y-2">
              <div className="space-y-1">
                {modalErrorDetail?.title && (
                  <div className="font-bold text-[#8a2828]">{modalErrorDetail.title}</div>
                )}
                <div>{modalError}</div>
                {(modalErrorDetail?.stage || modalErrorDetail?.diagnosticId) && (
                  <div className="text-[10px] text-[#8f5252]">
                    {modalErrorDetail.stage ? `Stage: ${modalErrorDetail.stage}` : ''}
                    {modalErrorDetail.stage && modalErrorDetail.diagnosticId ? ' · ' : ''}
                    {modalErrorDetail.diagnosticId ? `Ref: ${modalErrorDetail.diagnosticId}` : ''}
                  </div>
                )}
              </div>
              {imageRetryMode && !generatingAiCreative && (
                <button
                  type="button"
                  onClick={() =>
                    imageRetryMode === 'carousel'
                      ? handleGenerateCarouselCreatives()
                      : handleGenerateOptionalAiCreative()
                  }
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#d99d9d] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#8a2828] hover:bg-[#fffafa] cursor-pointer"
                >
                  <RefreshCw className="h-3 w-3" />
                  Retry {imageRetryMode === 'carousel' ? 'carousel generation' : 'image generation'}
                </button>
              )}
            </div>
          )}

          {editingPostId && (
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#eef2ef]">
              <div className="flex items-center gap-2">
                <span className="text-xs text-[#647168]">Status:</span>
                <StatusLabel
                  label={(STATUS_META[editStatus] || STATUS_META.draft).label}
                  tone={(STATUS_META[editStatus] || STATUS_META.draft).tone}
                />
              </div>
              {editPublishDetail && (
                <span className="text-[11px] text-[#52635a]">{editPublishDetail}</span>
              )}
            </div>
          )}

          {/* Core Post Fields */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="relative text-xs font-semibold text-[#52635a]">
              <span>Publishing accounts</span>
              <button
                type="button"
                disabled={editStatus === 'published' || !matchingChannelsForEdit.length}
                onClick={() => setChannelPickerOpen((open) => !open)}
                aria-expanded={channelPickerOpen}
                className="mt-1 flex w-full items-center justify-between gap-2 rounded-lg border border-[#dfe7e1] bg-white px-3 py-2 text-left text-xs font-medium text-[#26372e] disabled:cursor-not-allowed disabled:opacity-50"
              >
                <span>{selectedPublishingChannels.length ? `${selectedPublishingChannels.length} connected account(s) selected` : 'Select connected accounts'}</span>
                <ChevronDown className="h-3.5 w-3.5 shrink-0" />
              </button>
              {channelPickerOpen && (
                <div className="absolute left-0 right-0 z-30 mt-1 rounded-xl border border-[#dfe7e1] bg-white p-2 shadow-xl">
                  {matchingChannelsForEdit.length ? matchingChannelsForEdit.map((channel) => (
                    <label key={channel.id} className="flex cursor-pointer items-start gap-2 rounded-lg px-2.5 py-2 text-xs font-normal text-[#33453a] hover:bg-[#f5faf6]">
                      <input
                        type="checkbox"
                        checked={schedChannelIds.includes(channel.id)}
                        onChange={() => toggleScheduleChannel(channel.id)}
                        disabled={editStatus === 'published'}
                        className="mt-0.5 accent-[#16834b]"
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block font-semibold">{channel.label}</span>
                        <span className="mt-0.5 block text-[10px] text-[#829087]">
                          Supports: {channel.supportedFormats.map((format) => FORMATS.find((item) => item.value === format)?.label || format).join(', ')}
                        </span>
                      </span>
                    </label>
                  )) : (
                    <p className="p-2 text-xs font-normal text-[#7a8980]">No publishing accounts are currently connected. Connect Facebook, Instagram or TikTok in Connected Channels.</p>
                  )}
                  <div className="flex justify-between border-t border-[#edf1ee] px-2 pt-2">
                    <button type="button" onClick={() => setChannelPickerOpen(false)} className="text-[11px] font-semibold text-[#53645a]">Done</button>
                    <button type="button" onClick={() => setSchedChannelIds([])} className="text-[11px] font-semibold text-[#a13636]">Clear selection</button>
                  </div>
                </div>
              )}
              {selectedPublishingChannels.length > 0 && (
                <div className="mt-1.5 flex flex-wrap gap-1">
                  {selectedPublishingChannels.map((channel) => (
                    <span key={channel.id} className="rounded-full bg-[#edf6ef] px-2 py-1 text-[10px] font-medium text-[#28613e]">{channel.label}</span>
                  ))}
                </div>
              )}
              {!matchingChannelsForEdit.length && (
                <p className="mt-1 text-[10px] font-normal text-[#a36b29]">No connected publishing account is available in this workspace.</p>
              )}
            </div>
            <label className="text-xs font-semibold text-[#52635a]">
              Format
              <select
                value={editFormat}
                onChange={(e) => setEditFormat(e.target.value as ContentPost['format'])}
                disabled={editStatus === 'published' || compatibleFormats.length === 0}
                className="mt-1 block w-full rounded-lg border border-[#dfe7e1] px-2.5 py-2 text-xs bg-white font-normal"
              >
                {compatibleFormats.map((format) => (
                  <option key={format.value} value={format.value}>
                    {format.label}
                  </option>
                ))}
              </select>
              <span className="mt-1 block text-[10px] font-normal text-[#7a8980]">
                {selectedPublishingChannels.length
                  ? 'Only formats supported by every selected account are available.'
                  : 'Select one or more connected accounts to filter the available formats.'}
              </span>
            </label>
            <label className="text-xs font-semibold text-[#52635a] sm:col-span-2">
              Calendar date (move in-place)
              <input
                type="date"
                value={editTargetDate}
                onChange={(e) => {
                  setEditTargetDate(e.target.value);
                  setSchedDate(e.target.value);
                }}
                disabled={editStatus === 'published'}
                className="mt-1 block w-full rounded-lg border border-[#dfe7e1] px-2.5 py-2 text-xs font-normal"
              />
            </label>
          </div>

          <label className="block text-xs font-semibold text-[#52635a]">
            Headline / post title
            <input
              value={editTitle}
              onChange={(e) => setEditTitle(e.target.value)}
              disabled={editStatus === 'published'}
              placeholder="e.g. 3 reasons clients book a consultation first"
              className="mt-1 block w-full rounded-lg border border-[#dfe7e1] px-3 py-2 text-xs font-normal"
            />
          </label>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="text-xs font-semibold text-[#52635a]">
              Topic / pillar
              <input
                value={editTopic}
                onChange={(e) => setEditTopic(e.target.value)}
                disabled={editStatus === 'published'}
                placeholder="e.g. Education & Trust"
                className="mt-1 block w-full rounded-lg border border-[#dfe7e1] px-3 py-2 text-xs font-normal"
              />
            </label>
            <label className="text-xs font-semibold text-[#52635a]">
              CTA
              <input
                value={editCtaText}
                onChange={(e) => setEditCtaText(e.target.value)}
                disabled={editStatus === 'published'}
                placeholder="e.g. Send us a DM or book online"
                className="mt-1 block w-full rounded-lg border border-[#dfe7e1] px-3 py-2 text-xs font-normal"
              />
            </label>
          </div>

          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-xs font-semibold text-[#52635a]">Caption / script</label>
              {canWrite && editStatus !== 'published' && (
                <button
                  type="button"
                  disabled={draftingCopy}
                  onClick={handleDraftCaptionAi}
                  className="text-[11px] font-semibold text-[#16834b] hover:underline inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                >
                  <Sparkles className="w-3 h-3" />
                  {draftingCopy ? 'Drafting…' : 'Draft copy with Paddy AI'}
                </button>
              )}
            </div>
            <textarea
              rows={4}
              value={editCaption}
              onChange={(e) => setEditCaption(e.target.value)}
              disabled={editStatus === 'published'}
              placeholder="Write or refine the social caption…"
              className="w-full rounded-lg border border-[#dfe7e1] px-3 py-2 text-xs font-normal"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="text-xs font-semibold text-[#52635a]">
              Hashtags
              <input
                value={editHashtagsText}
                onChange={(e) => setEditHashtagsText(e.target.value)}
                disabled={editStatus === 'published'}
                placeholder="#Brand #Growth #Tips"
                className="mt-1 block w-full rounded-lg border border-[#dfe7e1] px-3 py-2 text-xs font-normal"
              />
            </label>
            <label className="text-xs font-semibold text-[#52635a]">
              Creative direction note
              <input
                value={editCreativeDirection}
                onChange={(e) => setEditCreativeDirection(e.target.value)}
                disabled={editStatus === 'published'}
                placeholder="Visual or video brief (optional)"
                className="mt-1 block w-full rounded-lg border border-[#dfe7e1] px-3 py-2 text-xs font-normal"
              />
            </label>
          </div>

          {/* OPTIONAL CREATIVE SECTION */}
          <div className="rounded-xl border border-[#e6ece8] bg-[#f7faf8] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="text-xs font-bold text-[#15221b]">
                  Creative visual or video (optional)
                </h4>
                <p className="text-[11px] text-[#718078]">
                  Upload your own image/video, pick from workspace assets, generate with Paddy AI, or leave empty.
                </p>
              </div>
              {editMediaAssetId && editStatus !== 'published' && (
                <button
                  type="button"
                  onClick={handleRemoveCreative}
                  className="text-[11px] font-semibold text-[#a13636] hover:underline inline-flex items-center gap-1 cursor-pointer"
                >
                  <X className="w-3 h-3" />
                  Remove creative
                </button>
              )}
            </div>

            {editWarnings.length > 0 && (
              <div className="rounded-lg border border-[#efd7a7] bg-[#fff9ec] p-2.5 text-[11px] text-[#8d5d14] space-y-1">
                {editWarnings.map((w, i) => (
                  <div key={i}>{w}</div>
                ))}
              </div>
            )}

            {editMediaAssetId && (
              <div className="bg-white rounded-lg border border-[#e6ece8] p-3">
                <ContentMediaPreview
                  orgId={effectiveOrgId}
                  assetId={editMediaAssetId}
                  mimeType={editMediaMimeType}
                  fileName={editMediaFileName}
                  alt={editTitle || 'Post creative'}
                  showDownload
                />
              </div>
            )}

            {canWrite && editStatus !== 'published' && editFormat === 'carousel' && (
              <div className="space-y-3 rounded-xl border border-[#dfe7e1] bg-[#fbfdfb] p-3">
                <div className="flex flex-wrap items-end justify-between gap-3">
                  <div>
                    <h4 className="m-0 text-xs font-extrabold text-[#15221b]">Carousel slide order</h4>
                    <p className="mt-1 text-[10px] text-[#718078]">Add images from your device or workspace library, then move them into the exact publishing order.</p>
                  </div>
                  <label className="text-[11px] font-bold text-[#52635a]">
                    Slide limit
                    <select
                      value={carouselSlideCount}
                      disabled={uploadingMedia}
                      onChange={(e) => {
                        const nextCount = Number(e.target.value);
                        setCarouselSlideCount(nextCount);
                        setCarouselSlidePrompts((prev) => Array.from({ length: nextCount }, (_, i) => prev[i] || ''));
                        setEditMediaAssetIds((prev) => prev.slice(0, nextCount));
                        setEditMediaAssetId((prev) => editMediaAssetIds.slice(0, nextCount)[0] || prev);
                      }}
                      className="ml-2 rounded-lg border border-[#dfe7e1] bg-white px-2.5 py-2 text-xs"
                    >
                      {[2,3,4,5,6,7,8,9,10].map((n) => <option key={n} value={n}>{n} slides</option>)}
                    </select>
                  </label>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <button
                    type="button"
                    disabled={uploadingMedia || editMediaAssetIds.length >= carouselSlideCount}
                    onClick={() => setCreativeChoice('upload')}
                    className={`rounded-lg border px-3 py-2.5 text-xs font-bold inline-flex items-center justify-center gap-2 disabled:opacity-50 ${creativeChoice === 'upload' ? 'border-[#16834b] bg-[#effaf2] text-[#145c36]' : 'border-[#dfe7e1] bg-white text-[#52635a]'}`}
                  >
                    <Upload className="h-4 w-4" /> Upload new images
                  </button>
                  <button
                    type="button"
                    disabled={uploadingMedia || editMediaAssetIds.length >= carouselSlideCount}
                    onClick={() => setCreativeChoice('library')}
                    className={`rounded-lg border px-3 py-2.5 text-xs font-bold inline-flex items-center justify-center gap-2 disabled:opacity-50 ${creativeChoice === 'library' ? 'border-[#16834b] bg-[#effaf2] text-[#145c36]' : 'border-[#dfe7e1] bg-white text-[#52635a]'}`}
                  >
                    <FolderOpen className="h-4 w-4" /> Use existing creative
                  </button>
                  <button
                    type="button"
                    disabled={uploadingMedia || generatingAiCreative || editMediaAssetIds.length >= carouselSlideCount}
                    onClick={() => setCreativeChoice('ai')}
                    className={`rounded-lg border px-3 py-2.5 text-xs font-bold inline-flex items-center justify-center gap-2 disabled:opacity-50 ${creativeChoice === 'ai' ? 'border-[#16834b] bg-[#effaf2] text-[#145c36]' : 'border-[#dfe7e1] bg-white text-[#52635a]'}`}
                  >
                    <Wand2 className="h-4 w-4" /> Create with Paddy AI
                  </button>
                </div>

                <div className="rounded-xl border border-[#e1e9e3] bg-white p-3 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <b className="text-xs text-[#15221b]">Slides in publishing order</b>
                    <span className={`text-[10px] font-bold ${editMediaAssetIds.length >= 2 ? 'text-[#16834b]' : 'text-[#a56a17]'}`}>
                      {editMediaAssetIds.length} of {carouselSlideCount} selected · minimum 2
                    </span>
                  </div>
                  {editMediaAssetIds.length === 0 ? (
                    <div className="rounded-lg border border-dashed border-[#d7e2da] bg-[#f8fbf8] px-4 py-6 text-center">
                      <Layers className="mx-auto h-6 w-6 text-[#8a9b90]" />
                      <p className="mt-2 text-xs font-bold text-[#52635a]">No slides added yet</p>
                      <p className="mt-1 text-[10px] text-[#718078]">Upload several images together or reuse creatives already saved in this workspace.</p>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {editMediaAssetIds.map((assetId, index) => {
                        const asset = libraryAssets.find((item) => item.id === assetId);
                        return (
                          <div key={assetId} className="flex items-center gap-3 rounded-lg border border-[#e6ece8] bg-white p-2.5">
                            <div className="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-md bg-[#f4f7f5]">
                              {asset ? (
                                <ContentMediaPreview
                                  orgId={effectiveOrgId}
                                  assetId={asset.id}
                                  mimeType={asset.mimeType}
                                  fileName={asset.fileName}
                                  alt={asset.title}
                                  className="h-full w-full object-cover"
                                />
                              ) : (
                                <ImageIcon className="h-5 w-5 text-[#8a9b90]" />
                              )}
                            </div>
                            <div className="min-w-0 flex-1">
                              <div className="text-[10px] font-extrabold uppercase tracking-wide text-[#16834b]">Slide {index + 1}</div>
                              <div className="mt-0.5 truncate text-xs font-semibold text-[#15221b]">{asset?.title || 'Workspace creative'}</div>
                              <div className="mt-0.5 truncate text-[10px] text-[#718078]">{asset?.fileName || assetId}</div>
                            </div>
                            <div className="flex shrink-0 items-center gap-1">
                              <button
                                type="button"
                                aria-label={`Move slide ${index + 1} up`}
                                title="Move up"
                                disabled={uploadingMedia || index === 0}
                                onClick={() => moveCarouselSlide(index, -1)}
                                className="rounded-md border border-[#dfe7e1] p-1.5 text-[#52635a] hover:bg-[#f4f8f5] disabled:opacity-30"
                              ><ChevronUp className="h-4 w-4" /></button>
                              <button
                                type="button"
                                aria-label={`Move slide ${index + 1} down`}
                                title="Move down"
                                disabled={uploadingMedia || index === editMediaAssetIds.length - 1}
                                onClick={() => moveCarouselSlide(index, 1)}
                                className="rounded-md border border-[#dfe7e1] p-1.5 text-[#52635a] hover:bg-[#f4f8f5] disabled:opacity-30"
                              ><ChevronDown className="h-4 w-4" /></button>
                              <button
                                type="button"
                                aria-label={`Remove slide ${index + 1}`}
                                title="Remove slide"
                                disabled={uploadingMedia}
                                onClick={() => removeCarouselSlide(assetId)}
                                className="rounded-md border border-[#f0d2d2] p-1.5 text-[#b42318] hover:bg-[#fff3f2] disabled:opacity-40"
                              ><X className="h-4 w-4" /></button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                  {editMediaAssetIds.length > 0 && (
                    <p className="text-[10px] text-[#718078]">Use the up and down arrows to change order. The first slide becomes the carousel cover. This exact order is saved and used when publishing.</p>
                  )}
                </div>

                {creativeChoice === 'upload' && (
                  <div className="rounded-xl border border-dashed border-[#16834b] bg-[#f4fbf6] p-3 space-y-2">
                    <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg bg-[#16834b] px-4 py-2.5 text-xs font-bold text-white hover:bg-[#116d3e]">
                      <Upload className="h-4 w-4" />
                      {uploadingMedia ? 'Uploading creatives…' : 'Choose images from device'}
                      <input
                        type="file"
                        multiple
                        accept="image/png,image/jpeg,image/webp"
                        disabled={uploadingMedia || editMediaAssetIds.length >= carouselSlideCount}
                        onChange={handleFileUpload}
                        className="sr-only"
                      />
                    </label>
                    <p className="text-[10px] text-[#52635a]">Select multiple PNG, JPG or WebP files. They are added in the order you select them. Each image can be up to 10 MB.</p>
                  </div>
                )}

                {creativeChoice === 'library' && (
                  <div className="rounded-xl border border-[#e1e9e3] bg-white p-3 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <b className="text-xs text-[#15221b]">Choose from this workspace</b>
                        <p className="mt-0.5 text-[10px] text-[#718078]">Previously uploaded image creatives can be reused without uploading them again.</p>
                      </div>
                      <span className="text-[10px] text-[#718078]">{carouselImageAssets.length} images</span>
                    </div>
                    {carouselImageAssets.length === 0 ? (
                      <p className="py-4 text-center text-xs text-[#718078]">No reusable image creatives are available in this workspace yet.</p>
                    ) : (
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 max-h-72 overflow-y-auto">
                        {carouselImageAssets.map((asset) => {
                          const selected = editMediaAssetIds.includes(asset.id);
                          const full = editMediaAssetIds.length >= carouselSlideCount;
                          return (
                            <div key={asset.id} className="rounded-lg border border-[#e6ece8] bg-white p-2">
                              <div className="mb-2 flex h-24 items-center justify-center overflow-hidden rounded-md bg-[#f4f7f5]">
                                <ContentMediaPreview
                                  orgId={effectiveOrgId}
                                  assetId={asset.id}
                                  mimeType={asset.mimeType}
                                  fileName={asset.fileName}
                                  alt={asset.title}
                                  className="h-full w-full object-cover"
                                />
                              </div>
                              <div className="truncate text-[11px] font-semibold text-[#15221b]" title={asset.title}>{asset.title}</div>
                              <div className="mt-0.5 text-[10px] text-[#718078]">{selected ? 'Already selected' : 'Workspace image'}</div>
                              <button
                                type="button"
                                disabled={selected || full || uploadingMedia}
                                onClick={() => addCarouselLibraryAsset(asset)}
                                className="mt-2 w-full rounded-md border border-[#16834b] bg-[#f1faf3] px-2 py-1.5 text-[10px] font-bold text-[#145c36] disabled:opacity-40"
                              >{selected ? 'Added' : 'Add to carousel'}</button>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}

                {creativeChoice === 'ai' && (
                  <div className="rounded-xl border border-[#e1e9e3] bg-white p-3 space-y-2">
                    {Array.from({ length: carouselSlideCount }, (_, index) => (
                      <label key={index} className="block text-[10px] font-semibold text-[#52635a]">
                        Optional direction for slide {index + 1}
                        <textarea
                          rows={2}
                          value={carouselSlidePrompts[index] || ''}
                          onChange={(e) => setCarouselSlidePrompts((prev) => prev.map((value, i) => i === index ? e.target.value : value))}
                          placeholder={`Describe the content and visual for slide ${index + 1}…`}
                          className="mt-1 w-full rounded-lg border border-[#dfe7e1] px-3 py-2 text-xs font-normal"
                        />
                      </label>
                    ))}
                    <button
                      type="button"
                      disabled={generatingAiCreative}
                      onClick={handleGenerateCarouselCreatives}
                      className="w-full rounded-lg bg-[#16834b] px-4 py-3 text-xs font-bold text-white disabled:opacity-50"
                    >{generatingAiCreative ? 'Creating graphics…' : `Generate ${carouselSlideCount} graphics`}</button>
                  </div>
                )}

                {uploadQueue.length > 0 && (
                  <div className="rounded-xl border border-[#e1e9e3] bg-white p-3 space-y-2" aria-live="polite">
                    <b className="text-xs text-[#15221b]">Upload activity</b>
                    {uploadQueue.map((item) => (
                      <div key={item.id} className="space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="min-w-0 truncate text-[10px] font-semibold text-[#52635a]" title={item.fileName}>{item.fileName}</span>
                          <span className={`shrink-0 text-[10px] font-bold ${item.stage === 'failed' ? 'text-[#b42318]' : item.stage === 'complete' ? 'text-[#16834b]' : 'text-[#52635a]'}`}>
                            {item.stage === 'preparing' ? 'Preparing' : item.stage === 'uploading' ? 'Uploading' : item.stage === 'finalizing' ? 'Finalizing' : item.stage === 'complete' ? 'Uploaded' : 'Failed'}
                            {item.stage !== 'failed' ? ` · ${item.progress}%` : ''}
                          </span>
                        </div>
                        <div className="h-1.5 overflow-hidden rounded-full bg-[#e7eee9]">
                          <div className={`h-full rounded-full transition-all ${item.stage === 'failed' ? 'bg-[#b42318]' : 'bg-[#16834b]'}`} style={{ width: `${item.progress}%` }} />
                        </div>
                        {item.error && <p className="text-[10px] text-[#b42318]">{item.error}</p>}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {canWrite && editStatus !== 'published' && editFormat !== 'carousel' && (
              <>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <button
                    type="button"
                    onClick={() => setCreativeChoice('none')}
                    className={`px-2.5 py-2 rounded-lg border text-[11px] font-semibold cursor-pointer ${
                      creativeChoice === 'none'
                        ? 'bg-white border-[#16834b] text-[#15221b]'
                        : 'bg-white/60 border-[#dfe7e1] text-[#647168]'
                    }`}
                  >
                    None / later
                  </button>
                  <button
                    type="button"
                    onClick={() => setCreativeChoice('upload')}
                    className={`px-2.5 py-2 rounded-lg border text-[11px] font-semibold inline-flex items-center justify-center gap-1 cursor-pointer ${
                      creativeChoice === 'upload'
                        ? 'bg-white border-[#16834b] text-[#15221b]'
                        : 'bg-white/60 border-[#dfe7e1] text-[#647168]'
                    }`}
                  >
                    <Upload className="w-3.5 h-3.5" />
                    Upload file
                  </button>
                  <button
                    type="button"
                    onClick={() => setCreativeChoice('library')}
                    className={`px-2.5 py-2 rounded-lg border text-[11px] font-semibold inline-flex items-center justify-center gap-1 cursor-pointer ${
                      creativeChoice === 'library'
                        ? 'bg-white border-[#16834b] text-[#15221b]'
                        : 'bg-white/60 border-[#dfe7e1] text-[#647168]'
                    }`}
                  >
                    <FolderOpen className="w-3.5 h-3.5" />
                    Library ({libraryAssets.length})
                  </button>
                  <button
                    type="button"
                    disabled={['video', 'short', 'story'].includes(editFormat)}
                    onClick={() => setCreativeChoice('ai')}
                    title={['video', 'short', 'story'].includes(editFormat) ? 'Paddy AI image generation is available for image and carousel formats only.' : 'Create an image with Paddy AI'}
                    className={`px-2.5 py-2 rounded-lg border text-[11px] font-semibold inline-flex items-center justify-center gap-1 cursor-pointer disabled:cursor-not-allowed disabled:opacity-35 ${
                      creativeChoice === 'ai'
                        ? 'bg-white border-[#16834b] text-[#15221b]'
                        : 'bg-white/60 border-[#dfe7e1] text-[#647168]'
                    }`}
                  >
                    <Wand2 className="w-3.5 h-3.5" />
                    Paddy AI image
                  </button>
                </div>

                {creativeChoice === 'upload' && (
                  <div className="rounded-lg border border-dashed border-[#cfd9d2] bg-white p-4 space-y-2">
                    <div className="rounded-xl border-2 border-dashed border-[#16834b] bg-[#f0faf3] p-4">
                      <div className="flex flex-wrap items-center gap-3">
                        <label className="inline-flex items-center gap-2 rounded-lg bg-[#16834b] px-4 py-2.5 text-xs font-bold text-white shadow-sm hover:bg-[#116d3e] cursor-pointer transition-colors">
                          <Upload className="h-4 w-4" />
                          {uploadingMedia ? 'Uploading…' : 'CHOOSE FILE'}
                          <input
                            type="file"
                            multiple={false}
                            accept="image/png,image/jpeg,image/webp,video/mp4,video/quicktime,video/webm"
                            disabled={uploadingMedia}
                            onChange={handleFileUpload}
                            className="sr-only"
                          />
                        </label>
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-[#145c36]">Upload from your device</div>
                          <div className="mt-0.5 text-[10px] text-[#52635a]">
                            Choose an image (10 MB max) or video (25 MB max).
                          </div>
                        </div>
                      </div>
                    </div>
                    <label className="inline-flex items-center gap-2 text-[11px] text-[#52635a]">
                      <input
                        type="checkbox"
                        checked={saveUploadToLibrary}
                        onChange={(e) => setSaveUploadToLibrary(e.target.checked)}
                      />
                      Keep upload reusable in workspace media library
                    </label>
                    {uploadQueue.length > 0 && (
                      <div className="rounded-lg border border-[#e1e9e3] bg-[#fbfdfb] p-3 space-y-2" aria-live="polite">
                        {uploadQueue.map((item) => (
                          <div key={item.id} className="space-y-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className="min-w-0 truncate text-[10px] font-semibold text-[#52635a]" title={item.fileName}>{item.fileName}</span>
                              <span className={`shrink-0 text-[10px] font-bold ${item.stage === 'failed' ? 'text-[#b42318]' : item.stage === 'complete' ? 'text-[#16834b]' : 'text-[#52635a]'}`}>
                                {item.stage === 'preparing' ? 'Preparing' : item.stage === 'uploading' ? 'Uploading' : item.stage === 'finalizing' ? 'Finalizing' : item.stage === 'complete' ? 'Uploaded' : 'Failed'}
                                {item.stage !== 'failed' ? ` · ${item.progress}%` : ''}
                              </span>
                            </div>
                            <div className="h-1.5 overflow-hidden rounded-full bg-[#e7eee9]"><div className={`h-full rounded-full ${item.stage === 'failed' ? 'bg-[#b42318]' : 'bg-[#16834b]'}`} style={{ width: `${item.progress}%` }} /></div>
                            {item.error && <p className="text-[10px] text-[#b42318]">{item.error}</p>}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {creativeChoice === 'library' && (
                  <div className="rounded-lg border border-[#e6ece8] bg-white p-3 max-h-60 overflow-y-auto">
                    {libraryAssets.length === 0 ? (
                      <p className="text-xs text-[#718078] py-3 text-center">
                        No assets uploaded to this workspace yet.
                      </p>
                    ) : (
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                        {libraryAssets.map((asset) => {
                          const isSelected = editMediaAssetId === asset.id;
                          return (
                            <div
                              key={asset.id}
                              className={`relative rounded-lg border p-2 text-left ${
                                isSelected ? 'border-[#16834b] bg-[#f5faf6]' : 'border-[#e6ece8]'
                              }`}
                            >
                              <button
                                type="button"
                                onClick={() => handleAttachLibraryAsset(asset)}
                                className="w-full text-left cursor-pointer"
                              >
                                <div className="h-20 overflow-hidden rounded bg-[#f7faf8] flex items-center justify-center mb-1.5">
                                  <ContentMediaPreview
                                    orgId={effectiveOrgId}
                                    assetId={asset.id}
                                    mimeType={asset.mimeType}
                                    fileName={asset.fileName}
                                    alt={asset.title}
                                    className="w-full h-20 object-cover"
                                  />
                                </div>
                                <div className="pr-6 text-[11px] font-semibold text-[#15221b] truncate">{asset.title}</div>
                                <div className="text-[10px] text-[#718078] truncate">
                                  {asset.mimeType.startsWith('video/') ? 'Video' : 'Image'}
                                </div>
                              </button>
                              <button
                                type="button"
                                aria-label={`Delete ${asset.title}`}
                                title="Permanently delete creative"
                                onClick={() => handleDeleteLibraryAsset(asset)}
                                className="absolute right-1.5 top-1.5 z-10 rounded-md border border-[#f0d2d2] bg-white p-1.5 text-[#b42318] hover:bg-[#fff3f2]"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}

                {creativeChoice === 'ai' && (
                  <div className="rounded-lg border border-[#e6ece8] bg-white p-3 space-y-2.5">
                    <label className="block text-[11px] font-semibold text-[#52635a]">
                      Optional visual prompt (defaults to post direction & brand guidelines)
                      <textarea
                        rows={2}
                        value={aiCreativePrompt}
                        onChange={(e) => setAiCreativePrompt(e.target.value)}
                        placeholder="Describe the exact scene, subject, and framing…"
                        className="mt-1 block w-full rounded-lg border border-[#dfe7e1] px-2.5 py-1.5 text-xs font-normal"
                      />
                    </label>
                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        aria-label="Aspect ratio"
                        value={aiCreativeRatio}
                        onChange={(e) => setAiCreativeRatio(e.target.value as any)}
                        className="rounded-lg border border-[#dfe7e1] px-2.5 py-1.5 text-xs bg-white"
                      >
                        <option value="1:1">1:1 Square</option>
                        <option value="4:5">4:5 Portrait</option>
                        <option value="9:16">9:16 Vertical</option>
                        <option value="1.91:1">1.91:1 Landscape</option>
                      </select>
                      <select
                        aria-label="Image quality"
                        value={aiCreativeQuality}
                        onChange={(e) => setAiCreativeQuality(e.target.value as 'standard' | 'pro')}
                        className="rounded-lg border border-[#dfe7e1] px-2.5 py-1.5 text-xs bg-white"
                      >
                        <option value="standard">Standard (gpt-image-2.6-flare)</option>
                        <option value="pro">High precision (gpt-image-2.6-sunburst)</option>
                      </select>
                      <button
                        type="button"
                        disabled={generatingAiCreative}
                        onClick={handleGenerateOptionalAiCreative}
                        className="ml-auto px-3 py-1.5 rounded-lg bg-[#16834b] hover:bg-[#116d3e] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                      >
                        {generatingAiCreative ? 'Generating…' : 'Generate visual'}
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>

          {editingPostId && editPlatform === 'tiktok' && (
            <TikTokPublishPanel
              organizationId={effectiveOrgId}
              postId={editingPostId}
              mediaAssetId={editMediaAssetId}
              mediaMimeType={editMediaMimeType}
              mediaFileName={editMediaFileName}
              status={editStatus}
              canWrite={canWrite}
              onPublished={(message) => {
                showToast(message);
                void loadContext();
              }}
            />
          )}

          {/* INDIVIDUAL SCHEDULING SECTION */}
          {editingPostId && editStatus !== 'published' && (
            <div className="rounded-xl border border-[#e6ece8] bg-white p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-bold text-[#15221b]">
                  Individual post schedule & publishing
                </h4>
                {['draft', 'awaiting_approval'].includes(editStatus) && (
                  <span className="text-[11px] font-medium text-[#97611e]">
                    Approve post before scheduling
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="text-xs font-semibold text-[#52635a]">
                  Scheduled date
                  <input
                    type="date"
                    value={schedDate}
                    onChange={(e) => setSchedDate(e.target.value)}
                    className="mt-1 block w-full rounded-lg border border-[#dfe7e1] px-2.5 py-2 text-xs font-normal"
                  />
                </label>
                <label className="text-xs font-semibold text-[#52635a]">
                  Scheduled time (24h)
                  <input
                    type="time"
                    value={schedTime}
                    onChange={(e) => setSchedTime(e.target.value)}
                    className="mt-1 block w-full rounded-lg border border-[#dfe7e1] px-2.5 py-2 text-xs font-normal"
                  />
                </label>
                <label className="text-xs font-semibold text-[#52635a]">
                  Timezone
                  <select
                    value={schedTz}
                    onChange={(e) => setSchedTz(e.target.value)}
                    className="mt-1 block w-full rounded-lg border border-[#dfe7e1] px-2.5 py-2 text-xs bg-white font-normal"
                  >
                    {COMMON_TIMEZONES.map((tz) => (
                      <option key={tz} value={tz}>
                        {tz}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="sm:col-span-2 rounded-lg border border-[#dfe7e1] bg-[#f8fbf9] p-3">
                  <span className="text-xs font-semibold text-[#52635a]">Publishing destinations</span>
                  {selectedPublishingChannels.length ? (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {selectedPublishingChannels.map((channel) => (
                        <span key={channel.id} className="rounded-full border border-[#dce9df] bg-white px-2.5 py-1 text-[10px] font-medium text-[#365342]">{channel.label}</span>
                      ))}
                    </div>
                  ) : (
                    <p className="mt-1 text-xs font-normal text-[#a36b29]">Select at least one connected account in Publishing accounts above.</p>
                  )}
                  <p className="mt-2 text-[11px] font-normal text-[#7a8980]">Each selected destination receives its own scheduled item and publishing status.</p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                {canApprove && (
                  <button
                    type="button"
                    disabled={
                      schedulingPost ||
                      ['draft', 'awaiting_approval'].includes(editStatus)
                    }
                    onClick={handleSchedulePost}
                    className="px-3.5 py-1.5 rounded-lg bg-[#16834b] hover:bg-[#116d3e] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-45"
                  >
                    <Send className="w-3.5 h-3.5" />
                    {editStatus === 'scheduled' ? 'Reschedule post' : 'Schedule post'}
                  </button>
                )}
                {editStatus === 'scheduled' && canApprove && (
                  <>
                    <button
                      type="button"
                      disabled={schedulingPost}
                      onClick={() => handleCancelSchedule('unschedule')}
                      className="px-3 py-1.5 rounded-lg border border-[#dfe7e1] text-xs font-semibold text-[#33453a] cursor-pointer"
                    >
                      Clear schedule
                    </button>
                    <button
                      type="button"
                      disabled={schedulingPost}
                      onClick={() => handleCancelSchedule('cancel')}
                      className="px-3 py-1.5 rounded-lg border border-[#f2c9c9] text-xs font-semibold text-[#a13636] cursor-pointer"
                    >
                      Cancel post
                    </button>
                  </>
                )}
                {(editStatus === 'manual_required' || editStatus === 'approved') && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        const copyText = [editCaption, editHashtagsText].filter(Boolean).join('\n\n');
                        navigator.clipboard?.writeText(copyText);
                        showToast('Caption and hashtags copied.');
                      }}
                      className="px-3 py-1.5 rounded-lg border border-[#dfe7e1] text-xs font-semibold text-[#33453a] inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      Copy caption
                    </button>
                    {editStatus === 'manual_required' && canWrite && (
                      <button
                        type="button"
                        disabled={savingPost}
                        onClick={() => handleConfirmManualPublished(editingPostId)}
                        className="px-3 py-1.5 rounded-lg bg-[#16834b] text-white text-xs font-semibold cursor-pointer"
                      >
                        Confirm posted manually
                      </button>
                    )}
                  </>
                )}
              </div>
            </div>
          )}

          {/* Footer Save / Approve / Delete Controls */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-[#e6ece8]">
            <div>
              {editingPostId && canWrite && editStatus !== 'published' && (
                <button
                  type="button"
                  disabled={savingPost}
                  onClick={handleDeletePost}
                  className="px-3 py-2 rounded-lg text-xs font-semibold text-[#a13636] hover:bg-[#fff5f5] inline-flex items-center gap-1 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Delete
                </button>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setEditorOpen(false)}
                className="px-3.5 py-2 rounded-lg border border-[#dfe7e1] text-xs font-semibold text-[#33453a] cursor-pointer"
              >
                Close
              </button>
              {canWrite && editStatus !== 'published' && (
                <>
                  {!editingPostId && (
                    <button
                      type="button"
                      disabled={savingPost}
                      onClick={() => handleSavePost('draft')}
                      className="px-3.5 py-2 rounded-lg border border-[#dfe7e1] text-xs font-semibold text-[#33453a] cursor-pointer"
                    >
                      Save draft
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={savingPost}
                    onClick={() => handleSavePost()}
                    className="px-3.5 py-2 rounded-lg border border-[#16834b] text-xs font-semibold text-[#16834b] hover:bg-[#f5faf6] cursor-pointer disabled:opacity-50"
                  >
                    {savingPost ? 'Saving…' : editingPostId ? 'Save changes' : 'Queue for approval'}
                  </button>
                </>
              )}
              {editingPostId &&
                canApprove &&
                (editStatus === 'draft' || editStatus === 'awaiting_approval') && (
                  <button
                    type="button"
                    disabled={savingPost}
                    onClick={() => handleApproveSingle(editingPostId, true)}
                    className="px-4 py-2 rounded-lg bg-[#16834b] hover:bg-[#116d3e] text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                  >
                    <Check className="w-3.5 h-3.5" />
                    Approve post
                  </button>
                )}
            </div>
          </div>
        </div>
      </ModalShell>
    </div>
  );
};
