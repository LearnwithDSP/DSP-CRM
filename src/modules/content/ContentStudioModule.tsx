import React, { useState } from 'react';
import { Calendar, Clock, CheckCircle2, FileText, Plus, Sparkles } from 'lucide-react';
import { useApp } from '../../contexts/AppContext';
import { apiRequest } from '../../services/apiClient';
import { PageHeader, StatCard, StatusLabel, ModalShell } from '../../components/ui/DataPrimitives';
import type { AiExecutionLog, ContentPost } from '../../types/dspSmart';
import { ProviderConnectionsPanel } from '../integrations/ProviderConnectionsPanel';

const toLocalDateTimeInput = (date: Date) => {
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 16);
};

const toDateKey = (value?: string | null) => {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString('en-CA');
};

export const ContentStudioModule: React.FC = () => {
  const { activeOrgId, organizations, workspace, hasPermission, refreshWorkspace, showToast } =
    useApp();

  const [showCreate, setShowCreate] = useState(false);
  const [targetOrgId, setTargetOrgId] = useState(
    activeOrgId === 'all' ? organizations[0]?.id || 'org-dsp' : activeOrgId
  );
  const [platform, setPlatform] = useState<ContentPost['platform']>('instagram');
  const [format, setFormat] = useState<ContentPost['format']>('carousel');
  const [title, setTitle] = useState('');
  const [caption, setCaption] = useState('');
  const [scheduledFor, setScheduledFor] = useState(() => toLocalDateTimeInput(new Date(Date.now() + 86400000)));
  const [saving, setSaving] = useState(false);
  const [draftingAi, setDraftingAi] = useState(false);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  const posts = workspace?.contentPosts || [];
  const canWriteContent = hasPermission('content.write');

  const awaitingPosts = posts.filter((p) => p.status === 'awaiting_approval');
  const scheduledPosts = posts.filter((p) => p.status === 'scheduled' || p.status === 'approved');
  const publishedPosts = posts.filter((p) => p.status === 'published');
  const calendarDays = Array.from({ length: 7 }, (_, index) => {
    const date = new Date();
    date.setDate(date.getDate() + index);
    return { key: date.toLocaleDateString('en-CA'), label: date.toLocaleDateString('en-US', { weekday: 'short', day: 'numeric' }) };
  });

  const handleAiCaptionDraft = async () => {
    setDraftingAi(true);
    setErrMsg(null);
    try {
      const orgToUse = activeOrgId === 'all' ? targetOrgId : activeOrgId;
      const res = await apiRequest<AiExecutionLog>('/api/ai/orchestrate', {
        method: 'POST',
        headers: { 'X-Organization-Id': orgToUse },
        body: JSON.stringify({
          organizationId: orgToUse,
          agentKey: 'content_creator',
          prompt: `Write a crisp, high-converting ${platform} ${format} post caption about "${
            title || 'our core offer and customer success'
          }". Keep it practical and ready for client approval.`,
        }),
      });
      setCaption(res.responseText);
      showToast('AI draft generated.');
    } catch (err: any) {
      setErrMsg(err?.message || 'AI draft unavailable right now.');
    } finally {
      setDraftingAi(false);
    }
  };

  const handleCreatePost = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrMsg(null);
    setSaving(true);
    try {
      const orgToUse = activeOrgId === 'all' ? targetOrgId : activeOrgId;
      await apiRequest('/api/content/posts', {
        method: 'POST',
        headers: { 'X-Organization-Id': orgToUse },
        body: JSON.stringify({
          organizationId: orgToUse,
          platform,
          format,
          title,
          caption,
          scheduledFor: new Date(scheduledFor).toISOString(),
        }),
      });
      await refreshWorkspace();
      setShowCreate(false);
      setTitle('');
      setCaption('');
      showToast('Content post added to approval queue.');
    } catch (err: any) {
      setErrMsg(err?.message || 'Failed to save content.');
    } finally {
      setSaving(false);
    }
  };

  const chipColor = (plat: ContentPost['platform']) => {
    if (plat === 'linkedin' || plat === 'facebook') return 'bg-[#eaf0fb] text-[#365e9a]';
    if (plat === 'tiktok' || plat === 'youtube') return 'bg-[#fff1df] text-[#97611e]';
    return 'bg-[#e6f4eb] text-[#1a663b]';
  };

  return (
    <div>
      <PageHeader
        eyebrow="Editorial & Social Publishing"
        title="AI content studio"
        subtitle="Create, adapt, review, and schedule on-brand content across connected platforms."
        actions={
          canWriteContent ? (
            <button
              onClick={() => {
                setTargetOrgId(
                  activeOrgId === 'all' ? organizations[0]?.id || 'org-dsp' : activeOrgId
                );
                setShowCreate(true);
              }}
              className="px-3.5 py-2 rounded-lg bg-[#16834b] hover:bg-[#116d3e] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              Create content
            </button>
          ) : undefined
        }
      />

      <ProviderConnectionsPanel area="social" organizationId={activeOrgId} canManage={hasPermission('integrations.write')} showToast={showToast} />

      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 mb-5">
        <StatCard
          label="Scheduled & approved"
          value={scheduledPosts.length}
          detail="Ready for publishing"
          icon={<Calendar className="w-4 h-4" />}
        />
        <StatCard
          label="Awaiting approval"
          value={awaitingPosts.length}
          detail="Client / team sign-off"
          icon={<Clock className="w-4 h-4" />}
          tone={awaitingPosts.length > 0 ? 'warning' : 'default'}
        />
        <StatCard
          label="Published"
          value={publishedPosts.length}
          detail="Verified live posts"
          icon={<CheckCircle2 className="w-4 h-4" />}
        />
        <StatCard
          label="Total assets"
          value={posts.length}
          detail="Across active workspace"
          icon={<FileText className="w-4 h-4" />}
        />
      </div>

      {/* Publishing Calendar */}
      <div className="bg-white border border-[#e6ece8] rounded-[13px] p-4 shadow-[0_10px_35px_rgba(23,49,34,0.04)] mb-4">
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-[14px] font-bold text-[#15221b] m-0">Publishing calendar</h3>
          <span className="text-[11px] font-semibold text-[#718078]">December 2026</span>
        </div>
        <div className="overflow-x-auto">
          <div className="grid grid-cols-7 gap-2 min-w-[700px]">
            {CALENDAR_DAYS.map((day) => {
              const dayPosts = posts.filter((p) => p.dayLabel === day);
              return (
                <div
                  key={day}
                  className="bg-[#f7faf8] border border-[#e6ece8] rounded-lg min-h-[120px] p-2"
                >
                  <strong className="text-[11px] text-[#738078] block mb-1.5">{day.label}</strong>
                  <div className="space-y-1.5">
                    {dayPosts.map((p) => (
                      <div
                        key={p.id}
                        className={`p-1.5 rounded-md text-[10px] leading-snug ${chipColor(
                          p.platform
                        )}`}
                      >
                        <strong className="block capitalize">
                          {p.platform} · {p.format}
                        </strong>
                        <span className="line-clamp-2">{p.title}</span>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-white border border-[#e6ece8] rounded-[13px] p-4">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-[14px] font-bold text-[#15221b] m-0">Approval queue</h3>
            <StatusLabel
              label={`${awaitingPosts.length} waiting`}
              tone={awaitingPosts.length > 0 ? 'warning' : 'success'}
            />
          </div>
          {awaitingPosts.length === 0 ? (
            <p className="text-xs text-[#718078] py-3">All drafted posts are reviewed.</p>
          ) : (
            <div className="divide-y divide-[#eff3f0]">
              {awaitingPosts.map((p) => (
                <div key={p.id} className="py-2.5 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <strong className="text-xs text-[#15221b] block truncate">{p.title}</strong>
                    <span className="text-[11px] text-[#718078] capitalize">
                      {p.organizationName} · {p.platform} {p.format}
                    </span>
                  </div>
                  <StatusLabel label="Awaiting approval" tone="warning" />
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="bg-white border border-[#e6ece8] rounded-[13px] p-4">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-[14px] font-bold text-[#15221b] m-0">AI content workflow</h3>
            <StatusLabel label="Ready" tone="success" />
          </div>
          <div className="divide-y divide-[#eef2ef] text-xs">
            <div className="py-2.5 flex justify-between">
              <span className="text-[#52635a]">Brief and workspace brand context</span>
              <strong className="text-[#16834b]">Enforced</strong>
            </div>
            <div className="py-2.5 flex justify-between">
              <span className="text-[#52635a]">Generate platform variants</span>
              <strong className="text-[#16834b]">OpenAI GPT</strong>
            </div>
            <div className="py-2.5 flex justify-between">
              <span className="text-[#52635a]">Human / client approval</span>
              <strong className="text-[#a96a12]">Required</strong>
            </div>
            <div className="py-2.5 flex justify-between">
              <span className="text-[#52635a]">Schedule & publishing verification</span>
              <strong className="text-[#15221b]">Provider gated</strong>
            </div>
          </div>
        </div>
      </div>

      <ModalShell
        isOpen={showCreate}
        title="Create content post"
        subtitle="Create a post, choose its intended publishing time, and send it for approval."
        onClose={() => setShowCreate(false)}
      >
        <form onSubmit={handleCreatePost} className="space-y-3">
          {errMsg && (
            <div className="p-2.5 rounded-lg bg-[#fff0f0] border border-[#f5c2c2] text-[#b34848] text-xs">
              {errMsg}
            </div>
          )}
          {activeOrgId === 'all' && (
            <div>
              <label className="block text-[11px] font-bold text-[#69776e] mb-1">Workspace</label>
              <select
                value={targetOrgId}
                onChange={(e) => setTargetOrgId(e.target.value)}
                className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none"
              >
                {organizations.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-[11px] font-bold text-[#69776e] mb-1">Platform</label>
              <select
                value={platform}
                onChange={(e) => setPlatform(e.target.value as ContentPost['platform'])}
                className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none"
              >
                <option value="instagram">Instagram</option>
                <option value="facebook">Facebook</option>
                <option value="linkedin">LinkedIn</option>
                <option value="tiktok">TikTok</option>
                <option value="youtube">YouTube</option>
                <option value="x">X</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-bold text-[#69776e] mb-1">Format</label>
              <select
                value={format}
                onChange={(e) => setFormat(e.target.value as ContentPost['format'])}
                className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none"
              >
                <option value="carousel">Carousel</option>
                <option value="static">Static</option>
                <option value="video">Video</option>
                <option value="short">Short / Reel</option>
                <option value="article">Article</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-bold text-[#69776e] mb-1">Intended date & time</label>
              <input
                type="datetime-local"
                required
                value={scheduledFor}
                onChange={(e) => setScheduledFor(e.target.value)}
                className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none"
              />
            </div>
          </div>
          <div>
            <label className="block text-[11px] font-bold text-[#69776e] mb-1">Headline / topic</label>
            <input
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. 5 ways to double qualified consultations"
              className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none focus:border-[#16834b]"
            />
          </div>
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-[11px] font-bold text-[#69776e]">Caption / script</label>
              <button
                type="button"
                disabled={draftingAi}
                onClick={handleAiCaptionDraft}
                className="inline-flex items-center gap-1 text-[11px] font-bold text-[#16834b] hover:underline cursor-pointer disabled:opacity-50"
              >
                <Sparkles className="w-3 h-3" />
                {draftingAi ? 'Drafting...' : 'Draft with DSP AI'}
              </button>
            </div>
            <textarea
              rows={4}
              value={caption}
              onChange={(e) => setCaption(e.target.value)}
              placeholder="Write or generate post copy..."
              className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none focus:border-[#16834b]"
            />
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-[#e6ece8]">
            <button
              type="button"
              onClick={() => setShowCreate(false)}
              className="px-4 py-2 rounded-lg border border-[#e6ece8] text-xs font-semibold text-[#33453a] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded-lg bg-[#16834b] hover:bg-[#116d3e] text-white text-xs font-bold disabled:opacity-60 cursor-pointer"
            >
              {saving ? 'Saving...' : 'Queue for approval'}
            </button>
          </div>
        </form>
      </ModalShell>
    </div>
  );
};
