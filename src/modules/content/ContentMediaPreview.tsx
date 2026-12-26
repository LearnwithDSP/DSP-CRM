import React, { useEffect, useState } from 'react';
import { Download, Film, Image as ImageIcon } from 'lucide-react';
import { getApiToken } from '../../services/apiClient';

interface ContentMediaPreviewProps {
  orgId: string;
  assetId: string | null | undefined;
  mimeType?: string | null;
  fileName?: string | null;
  alt: string;
  className?: string;
  showDownload?: boolean;
  onVideoMetadataLoaded?: (durationSeconds: number) => void;
}

export const ContentMediaPreview: React.FC<ContentMediaPreviewProps> = ({
  orgId,
  assetId,
  mimeType,
  fileName,
  alt,
  className = 'w-full max-h-64 rounded-lg border border-[#e6ece8] bg-[#f7faf8] object-contain',
  showDownload = false,
  onVideoMetadataLoaded,
}) => {
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [resolvedMime, setResolvedMime] = useState<string>(mimeType || '');
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    let createdUrl: string | null = null;
    setFailed(false);
    setObjectUrl(null);
    setResolvedMime(mimeType || '');

    const token = getApiToken();
    if (!assetId || !orgId || orgId === 'all' || !token) {
      return;
    }

    setLoading(true);
    fetch(`/api/content/media/${encodeURIComponent(assetId)}/file`, {
      headers: {
        Authorization: `Bearer ${token}`,
        'X-Organization-Id': orgId,
      },
    })
      .then(async (res) => {
        if (!res.ok) throw new Error('Media load failed');
        const headerType = res.headers.get('content-type') || mimeType || '';
        const blob = await res.blob();
        return { blob, headerType };
      })
      .then(({ blob, headerType }) => {
        if (!active) return;
        createdUrl = URL.createObjectURL(blob);
        setResolvedMime(headerType || blob.type || mimeType || '');
        setObjectUrl(createdUrl);
      })
      .catch(() => {
        if (active) setFailed(true);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [assetId, orgId, mimeType]);

  if (!assetId) return null;

  const isVideo = resolvedMime.startsWith('video/');

  if (loading) {
    return (
      <div className="flex items-center justify-center h-36 rounded-lg border border-[#e6ece8] bg-[#f7faf8] text-xs text-[#718078]">
        Loading media preview…
      </div>
    );
  }

  if (failed || !objectUrl) {
    return (
      <div className="flex items-center gap-2 p-3 rounded-lg border border-[#e6ece8] bg-[#f7faf8] text-xs text-[#718078]">
        {isVideo ? <Film className="w-4 h-4 shrink-0" /> : <ImageIcon className="w-4 h-4 shrink-0" />}
        <span className="truncate">{fileName || 'Attached media asset'}</span>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      {isVideo ? (
        <video
          src={objectUrl}
          controls
          playsInline
          preload="metadata"
          aria-label={alt}
          onLoadedMetadata={(event) => {
            const duration = event.currentTarget.duration;
            if (Number.isFinite(duration) && duration > 0) onVideoMetadataLoaded?.(duration);
          }}
          className={className}
        />
      ) : (
        <img src={objectUrl} alt={alt} className={className} />
      )}
      {showDownload && (
        <div className="flex items-center justify-between text-[11px] text-[#647168]">
          <span className="truncate">{fileName || (isVideo ? 'Video creative' : 'Image creative')}</span>
          <a
            href={objectUrl}
            download={fileName || (isVideo ? 'creative.mp4' : 'creative.png')}
            className="inline-flex items-center gap-1 font-semibold text-[#16834b] hover:underline shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            Download
          </a>
        </div>
      )}
    </div>
  );
};
