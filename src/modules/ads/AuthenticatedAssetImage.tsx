import React, { useEffect, useState } from 'react';
import { getApiToken } from '../../services/apiClient';
import { useApp } from '../../contexts/AppContext';

export async function fetchAuthorizedAssetDataUrl(
  assetId: string,
  orgId: string
): Promise<string | null> {
  const token = getApiToken();
  if (!assetId || !orgId || !token) return null;
  const res = await fetch(`/api/paddy/assets/${encodeURIComponent(assetId)}/file`, {
    headers: {
      Authorization: `Bearer ${token}`,
      'X-Organization-Id': orgId,
    },
  });
  if (!res.ok) return null;
  const blob = await res.blob();
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(typeof reader.result === 'string' ? reader.result : null);
    reader.onerror = () => resolve(null);
    reader.readAsDataURL(blob);
  });
}

export const AuthenticatedAssetImage: React.FC<{
  assetId: string | null | undefined;
  alt: string;
  className?: string;
  mimeType?: string;
  fallback?: React.ReactNode;
}> = ({ assetId, alt, className = '', mimeType, fallback = null }) => {
  const { activeOrgId } = useApp();
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    let createdUrl: string | null = null;
    setFailed(false);
    setObjectUrl(null);

    const token = getApiToken();
    if (!assetId || !activeOrgId || activeOrgId === 'all' || !token) {
      return;
    }

    fetch(`/api/paddy/assets/${encodeURIComponent(assetId)}/file`, {
      headers: {
        Authorization: `Bearer ${token}`,
        'X-Organization-Id': activeOrgId,
      },
    })
      .then((res) => {
        if (!res.ok) throw new Error('Asset load failed');
        return res.blob();
      })
      .then((blob) => {
        if (!active) return;
        createdUrl = URL.createObjectURL(blob);
        setObjectUrl(createdUrl);
      })
      .catch(() => {
        if (active) setFailed(true);
      });

    return () => {
      active = false;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [assetId, activeOrgId]);

  if (!assetId || failed || !objectUrl) {
    return <>{fallback}</>;
  }

  if (mimeType?.startsWith('video/')) {
    return (
      <video src={objectUrl} controls className={className} aria-label={alt} />
    );
  }

  return <img src={objectUrl} alt={alt} className={className} />;
};
