import React, { useEffect, useMemo, useState } from 'react';
import { apiRequest } from '../../services/apiClient';
import { ContentMediaPreview } from './ContentMediaPreview';

interface TikTokCreator {
  openId: string | null;
  username: string | null;
  nickname: string;
  avatarUrl: string | null;
  privacyOptions: string[];
  commentDisabled: boolean;
  duetDisabled: boolean;
  stitchDisabled: boolean;
  maxVideoDurationSeconds: number | null;
}

interface TikTokPublishPanelProps {
  organizationId: string;
  postId: string;
  mediaAssetId: string | null;
  mediaMimeType?: string | null;
  mediaFileName?: string | null;
  status: string;
  canWrite: boolean;
  onPublished?: (message: string) => void;
}

interface TikTokPublishResponse {
  jobId: string;
  publishId: string;
  mode: 'direct' | 'draft';
  status: string;
  message: string;
}

export const TikTokPublishPanel: React.FC<TikTokPublishPanelProps> = ({
  organizationId,
  postId,
  mediaAssetId,
  mediaMimeType,
  mediaFileName,
  status,
  canWrite,
  onPublished,
}) => {
  const [creator, setCreator] = useState<TikTokCreator | null>(null);
  const [audited, setAudited] = useState(false);
  const [canDirectPublish, setCanDirectPublish] = useState(false);
  const [canUploadDraft, setCanUploadDraft] = useState(false);
  const [loadingCreator, setLoadingCreator] = useState(false);
  const [videoDurationSeconds, setVideoDurationSeconds] = useState<number | null>(null);
  const [mode, setMode] = useState<'direct' | 'draft'>('direct');
  const [privacyLevel, setPrivacyLevel] = useState('');
  const [allowComments, setAllowComments] = useState(false);
  const [allowDuet, setAllowDuet] = useState(false);
  const [allowStitch, setAllowStitch] = useState(false);
  const [commercialContent, setCommercialContent] = useState(false);
  const [brandOrganic, setBrandOrganic] = useState(false);
  const [brandContent, setBrandContent] = useState(false);
  const [isAigc, setIsAigc] = useState(false);
  const [consent, setConsent] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [checkingStatus, setCheckingStatus] = useState(false);
  const [jobId, setJobId] = useState('');
  const [publishStatus, setPublishStatus] = useState('');
  const [detail, setDetail] = useState('');
  const [error, setError] = useState('');

  const headers = useMemo(() => ({ 'X-Organization-Id': organizationId }), [organizationId]);
  const approved = ['approved', 'scheduled', 'manual_required'].includes(status);
  const maximumDuration = creator?.maxVideoDurationSeconds || null;
  const exceedsDurationLimit = Boolean(
    mode === 'direct' &&
    maximumDuration &&
    videoDurationSeconds !== null &&
    videoDurationSeconds > maximumDuration
  );
  const durationCheckPending = Boolean(mode === 'direct' && maximumDuration && videoDurationSeconds === null);
  const visiblePrivacyOptions = useMemo(
    () => audited ? (creator?.privacyOptions || []) : (creator?.privacyOptions || []).filter((option) => option === 'SELF_ONLY'),
    [audited, creator]
  );
  const declaration = brandContent
    ? "By posting, you agree to TikTok's Branded Content Policy and Music Usage Confirmation."
    : "By posting, you agree to TikTok's Music Usage Confirmation.";

  const loadCreator = async () => {
    setLoadingCreator(true);
    setError('');
    try {
      const result = await apiRequest<{
        creator: TikTokCreator;
        audited: boolean;
        canDirectPublish: boolean;
        canUploadDraft: boolean;
      }>('/api/integrations/tiktok_social/creator-info', { headers });
      setCreator(result.creator);
      setAudited(Boolean(result.audited));
      setCanDirectPublish(Boolean(result.canDirectPublish));
      setCanUploadDraft(Boolean(result.canUploadDraft));
      setMode(result.canDirectPublish ? 'direct' : 'draft');
      setPrivacyLevel('');
      setAllowComments(!result.creator.commentDisabled);
      setAllowDuet(!result.creator.duetDisabled);
      setAllowStitch(!result.creator.stitchDisabled);
    } catch (err: any) {
      setError(err?.message || 'Unable to load your TikTok account settings. Connect TikTok Social and try again.');
    } finally {
      setLoadingCreator(false);
    }
  };

  useEffect(() => {
    setCreator(null);
    setVideoDurationSeconds(null);
    setCanDirectPublish(false);
    setCanUploadDraft(false);
    setPrivacyLevel('');
    setConsent(false);
    setJobId('');
    setPublishStatus('');
    setDetail('');
    setError('');
  }, [postId, organizationId, mediaAssetId]);

  const publish = async () => {
    if (!canWrite || publishing || !approved || !mediaAssetId) return;
    if (!creator) {
      setError('Load your TikTok account first. DSP SMART must verify your live TikTok permissions before sending a draft or direct post.');
      return;
    }
    if (mode === 'direct' && !canDirectPublish) {
      setError('This TikTok connection has not granted video.publish. Reconnect with direct-post permission or choose TikTok drafts.');
      return;
    }
    if (mode === 'draft' && !canUploadDraft) {
      setError('This TikTok connection has not granted video.upload. Reconnect with draft-upload permission.');
      return;
    }
    if (!consent) {
      setError('Confirm that you have reviewed the content and agree to send it to TikTok.');
      return;
    }
    if (mode === 'direct') {
      if (!privacyLevel || !visiblePrivacyOptions.includes(privacyLevel)) {
        setError('Choose a privacy option returned by TikTok. No privacy setting is selected by default.');
        return;
      }
      if (commercialContent && !brandOrganic && !brandContent) {
        setError('Choose whether this commercial content promotes your own brand, a third party, or both.');
        return;
      }
      if (brandContent && privacyLevel === 'SELF_ONLY') {
        setError('Branded content cannot use private-only visibility.');
        return;
      }
      if (durationCheckPending) {
        setError('Wait for TikTok video duration to be checked before posting.');
        return;
      }
      if (exceedsDurationLimit) {
        setError(`This video is ${Math.ceil(videoDurationSeconds || 0)} seconds long. TikTok allows up to ${maximumDuration} seconds for this creator account.`);
        return;
      }
    }
    setPublishing(true);
    setError('');
    try {
      const result = await apiRequest<TikTokPublishResponse>('/api/content/tiktok/publish', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          postId,
          mode,
          consent,
          privacyLevel,
          disableComment: creator?.commentDisabled ? true : !allowComments,
          disableDuet: creator?.duetDisabled ? true : !allowDuet,
          disableStitch: creator?.stitchDisabled ? true : !allowStitch,
          commercialContent,
          brandContentToggle: commercialContent && brandContent,
          brandOrganicToggle: commercialContent && brandOrganic,
          isAigc,
        }),
      });
      setJobId(result.jobId);
      setPublishStatus(result.status);
      setDetail(result.message);
      onPublished?.(result.message);
    } catch (err: any) {
      setError(err?.message || 'TikTok could not start publishing this video.');
    } finally {
      setPublishing(false);
    }
  };

  const checkStatus = async () => {
    if (!jobId || checkingStatus) return;
    setCheckingStatus(true);
    setError('');
    try {
      const result = await apiRequest<{
        status: string;
        detail: string;
        externalPostId: string | null;
      }>(`/api/content/tiktok/publish-status/${encodeURIComponent(jobId)}`, { headers });
      setPublishStatus(result.status);
      setDetail(result.detail);
    } catch (err: any) {
      setError(err?.message || 'Unable to check TikTok publishing status.');
    } finally {
      setCheckingStatus(false);
    }
  };

  return (
    <section className="rounded-xl border border-[#e6e3e8] bg-white p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h4 className="text-xs font-bold text-[#15221b]">Publish to TikTok</h4>
          <p className="mt-1 text-[11px] text-[#718078]">Send this saved video to the TikTok account connected to this workspace.</p>
        </div>
        <button
          type="button"
          onClick={() => void loadCreator()}
          disabled={!canWrite || loadingCreator}
          className="rounded-lg border border-[#dfe7e1] px-3 py-2 text-[11px] font-semibold text-[#33453a] disabled:opacity-50"
        >
          {loadingCreator ? 'Loading account…' : creator ? 'Refresh creator settings' : 'Load TikTok account'}
        </button>
      </div>

      {mediaAssetId && (
        <div className="space-y-2">
          <div className="text-[11px] font-semibold text-[#52635a]">Video preview</div>
          <ContentMediaPreview
            orgId={organizationId}
            assetId={mediaAssetId}
            mimeType={mediaMimeType}
            fileName={mediaFileName}
            alt="TikTok video creative preview"
            className="w-full max-h-64 rounded-lg border border-[#e6ece8] bg-[#f7faf8] object-contain"
            onVideoMetadataLoaded={(duration) => setVideoDurationSeconds(duration)}
          />
          {videoDurationSeconds !== null && (
            <div className="text-[10px] text-[#718078]">
              Video duration: {Math.floor(videoDurationSeconds / 60)}:{String(Math.floor(videoDurationSeconds % 60)).padStart(2, '0')}
              {maximumDuration ? ` · TikTok creator limit: ${maximumDuration}s` : ''}
            </div>
          )}
          {exceedsDurationLimit && (
            <p className="rounded-lg border border-rose-200 bg-rose-50 p-2 text-[11px] text-rose-800">
              This video exceeds the maximum duration returned by TikTok for this creator. Trim the video before posting.
            </p>
          )}
          {durationCheckPending && (
            <p className="text-[10px] text-[#718078]">Checking the creator's maximum allowed video duration…</p>
          )}
        </div>
      )}

      {creator && (
        <div className="flex items-center gap-3 rounded-lg border border-[#e8ece9] bg-[#f8faf8] p-3">
          {creator.avatarUrl ? (
            <img src={creator.avatarUrl} alt="" className="h-10 w-10 rounded-full object-cover" />
          ) : (
            <div className="flex h-10 w-10 items-center justify-center rounded-full bg-[#e8f2eb] text-xs font-bold text-[#17643b]">TT</div>
          )}
          <div className="min-w-0 flex-1">
            <div className="truncate text-xs font-bold text-[#17271d]">{creator.nickname}</div>
            <div className="truncate text-[10px] text-[#718078]">{creator.username ? `@${creator.username}` : 'TikTok creator account'}</div>
          </div>
          <span className="rounded-full bg-emerald-50 px-2 py-1 text-[10px] font-bold text-emerald-700">Connected</span>
        </div>
      )}

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <button
          type="button"
          onClick={() => { setMode('direct'); setConsent(false); }}
          disabled={!creator || !canDirectPublish}
          className={`rounded-lg border px-3 py-2.5 text-left disabled:cursor-not-allowed disabled:opacity-40 ${mode === 'direct' ? 'border-[#111] bg-[#f6f6f6]' : 'border-[#e3e9e5]'}`}
        >
          <div className="text-xs font-bold text-[#17271d]">Publish directly</div>
          <div className="mt-1 text-[10px] text-[#718078]">{!creator ? 'Load TikTok account to verify permission.' : !canDirectPublish ? 'Reconnect with video.publish to enable.' : 'Post to the profile from DSP SMART.'}</div>
        </button>
        <button
          type="button"
          onClick={() => { setMode('draft'); setConsent(false); }}
          disabled={!creator || !canUploadDraft}
          className={`rounded-lg border px-3 py-2.5 text-left disabled:cursor-not-allowed disabled:opacity-40 ${mode === 'draft' ? 'border-[#111] bg-[#f6f6f6]' : 'border-[#e3e9e5]'}`}
        >
          <div className="text-xs font-bold text-[#17271d]">Send as TikTok draft</div>
          <div className="mt-1 text-[10px] text-[#718078]">{!creator ? 'Load TikTok account to verify permission.' : !canUploadDraft ? 'Reconnect with video.upload to enable.' : 'Finish editing and publish inside TikTok.'}</div>
        </button>
      </div>

      {!creator && (
        <p className="rounded-lg border border-[#e6ece8] bg-[#f8faf8] p-3 text-[11px] leading-5 text-[#627167]">
          Click <strong>Load TikTok account</strong> above first. DSP SMART will refresh your TikTok session and verify both publishing permissions before enabling Draft Upload or Direct Post.
        </p>
      )}

      {mode === 'direct' && creator && (
        <div className="space-y-3 rounded-lg border border-[#e6ece8] p-3">
          {!audited && (
            <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-[11px] leading-5 text-amber-900">
              This developer app has not passed TikTok's Content Posting audit. Direct publishing is limited to SELF_ONLY and a small test cohort until TikTok approves the app.
            </p>
          )}
          <label className="block text-[11px] font-semibold text-[#52635a]">
            Privacy setting <span className="text-rose-600">*</span>
            <select
              value={privacyLevel}
              onChange={(event) => setPrivacyLevel(event.target.value)}
              className="mt-1 block w-full rounded-lg border border-[#dfe7e1] bg-white px-3 py-2.5 text-xs font-normal"
            >
              <option value="">Choose privacy (required)</option>
              {visiblePrivacyOptions.map((option) => (
                <option key={option} value={option}>
                  {option === 'PUBLIC_TO_EVERYONE' ? 'Everyone' : option === 'MUTUAL_FOLLOW_FRIENDS' ? 'Friends' : option === 'FOLLOWER_OF_CREATOR' ? 'Followers' : 'Only me'}
                </option>
              ))}
            </select>
          </label>
          <div className="space-y-2">
            <div className="text-[11px] font-semibold text-[#52635a]">Interaction settings</div>
            <label className="flex items-center gap-2 text-[11px] text-[#52635a]">
              <input type="checkbox" checked={allowComments} disabled={creator.commentDisabled} onChange={(event) => setAllowComments(event.target.checked)} />
              Allow comments {creator.commentDisabled ? '(disabled by TikTok creator settings)' : ''}
            </label>
            <label className="flex items-center gap-2 text-[11px] text-[#52635a]">
              <input type="checkbox" checked={allowDuet} disabled={creator.duetDisabled} onChange={(event) => setAllowDuet(event.target.checked)} />
              Allow Duet {creator.duetDisabled ? '(disabled by TikTok creator settings)' : ''}
            </label>
            <label className="flex items-center gap-2 text-[11px] text-[#52635a]">
              <input type="checkbox" checked={allowStitch} disabled={creator.stitchDisabled} onChange={(event) => setAllowStitch(event.target.checked)} />
              Allow Stitch {creator.stitchDisabled ? '(disabled by TikTok creator settings)' : ''}
            </label>
          </div>
          <div className="space-y-2 rounded-lg border border-[#e6ece8] p-3">
            <label className="flex items-center gap-2 text-[11px] font-semibold text-[#52635a]">
              <input type="checkbox" checked={commercialContent} onChange={(event) => { setCommercialContent(event.target.checked); if (!event.target.checked) { setBrandOrganic(false); setBrandContent(false); } }} />
              This video promotes a brand, product or service
            </label>
            {commercialContent && (
              <div className="ml-5 space-y-2">
                <label className="flex items-center gap-2 text-[11px] text-[#52635a]">
                  <input type="checkbox" checked={brandOrganic} onChange={(event) => setBrandOrganic(event.target.checked)} />
                  My own brand or business (Promotional content)
                </label>
                <label className="flex items-center gap-2 text-[11px] text-[#52635a]">
                  <input type="checkbox" checked={brandContent} onChange={(event) => setBrandContent(event.target.checked)} disabled={privacyLevel === 'SELF_ONLY'} />
                  Another brand or third party (Paid partnership)
                </label>
                {brandContent && <p className="text-[10px] text-amber-800">TikTok will label this as a paid partnership. Private-only visibility is not allowed.</p>}
              </div>
            )}
          </div>
          <label className="flex items-center gap-2 text-[11px] text-[#52635a]">
            <input type="checkbox" checked={isAigc} onChange={(event) => setIsAigc(event.target.checked)} />
            This video contains AI-generated content
          </label>
        </div>
      )}

      {mode === 'draft' && (
        <p className="rounded-lg border border-sky-200 bg-sky-50 p-3 text-[11px] leading-5 text-sky-900">
          TikTok will send an inbox notification when the draft is ready. The creator must open TikTok, finish editing, and publish it there. TikTok limits pending drafts to five per account in a 24-hour period.
        </p>
      )}

      <label className="flex items-start gap-2 rounded-lg border border-[#e6ece8] bg-[#f8faf8] p-3 text-[11px] leading-5 text-[#52635a]">
        <input type="checkbox" checked={consent} onChange={(event) => setConsent(event.target.checked)} className="mt-0.5" />
        <span>{declaration} I have reviewed the video and caption and authorize DSP SMART to send this content to the TikTok account shown above.</span>
      </label>

      {error && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-[11px] text-rose-800">{error}</p>}
      {detail && (
        <div className="rounded-lg border border-[#dce9df] bg-[#f3faf5] p-3">
          <div className="text-xs font-semibold text-[#14532d]">{publishStatus.replaceAll('_', ' ') || 'TikTok status'}</div>
          <p className="mt-1 text-[11px] leading-5 text-[#52635a]">{detail}</p>
          {jobId && (
            <button type="button" onClick={() => void checkStatus()} disabled={checkingStatus} className="mt-2 rounded-lg border border-[#cfe0d3] bg-white px-3 py-2 text-[11px] font-semibold text-[#245c3b] disabled:opacity-50">
              {checkingStatus ? 'Checking…' : 'Check TikTok status'}
            </button>
          )}
        </div>
      )}

      {!approved && (
        <p className="text-[10px] text-amber-800">Approve this post before publishing it to TikTok.</p>
      )}
      {!mediaAssetId && (
        <p className="text-[10px] text-amber-800">Attach a video creative before publishing.</p>
      )}
      <button
        type="button"
        onClick={() => void publish()}
        disabled={!canWrite || !approved || !mediaAssetId || !consent || publishing || Boolean(jobId) || exceedsDurationLimit || durationCheckPending}
        className="w-full rounded-lg bg-black px-4 py-3 text-xs font-bold text-white disabled:cursor-not-allowed disabled:opacity-40"
      >
        {publishing ? 'Sending to TikTok…' : mode === 'direct' ? 'Publish video to TikTok' : 'Send video to TikTok drafts'}
      </button>
      <p className="text-[10px] leading-4 text-[#87938b]">DSP SMART only reports a post as published after TikTok confirms it. A draft upload is never treated as a completed post.</p>
    </section>
  );
};
