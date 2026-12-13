import React, { useEffect, useRef, useState } from 'react';
import { Download, Save, Eye } from 'lucide-react';
import { useApp } from '../../contexts/AppContext';
import { apiRequest } from '../../services/apiClient';
import { fetchAuthorizedAssetDataUrl } from './AuthenticatedAssetImage';
import type {
  BrandCreativeAsset,
  OrganizationBrandProfile,
  PaddyCampaignCreative,
  PaddyCreativeOverlayConfig,
} from '../../types/dspSmart';

const RATIO_CANVAS_SIZE: Record<'1:1' | '4:5' | '9:16' | '1.91:1', { w: number; h: number }> = {
  '1:1': { w: 1080, h: 1080 },
  '4:5': { w: 1080, h: 1350 },
  '9:16': { w: 1080, h: 1920 },
  '1.91:1': { w: 1200, h: 628 },
};

function loadHtmlImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Image load error'));
    img.src = src;
  });
}

function wrapTextLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const words = text.trim().split(/\s+/);
  const lines: string[] = [];
  let line = '';
  for (const w of words) {
    const test = line ? `${line} ${w}` : w;
    if (ctx.measureText(test).width > maxWidth && line) {
      lines.push(line);
      line = w;
    } else {
      line = test;
    }
  }
  if (line) lines.push(line);
  return lines;
}

export const CreativeCompositorModal: React.FC<{
  creative: PaddyCampaignCreative | null;
  brandProfile: OrganizationBrandProfile | null;
  onClose: () => void;
  onSaved: (updated: PaddyCampaignCreative) => void;
}> = ({ creative, brandProfile, onClose, onSaved }) => {
  const { activeOrgId, showToast } = useApp();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const [config, setConfig] = useState<PaddyCreativeOverlayConfig>({
    showHeadline: true,
    showSubheadline: false,
    showCta: true,
    showLogo: true,
    showSafeZones: true,
    headlineText: '',
    subheadlineText: '',
    ctaText: 'Learn More',
    position: 'bottom',
    logoPosition: 'top_left',
    accentColor: '#16834b',
    textColor: '#ffffff',
    scrimOpacity: 0.65,
  });

  const [baseDataUrl, setBaseDataUrl] = useState<string | null>(null);
  const [logoDataUrl, setLogoDataUrl] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!creative) return;
    setConfig({
      showHeadline: creative.overlayConfig?.showHeadline ?? true,
      showSubheadline: creative.overlayConfig?.showSubheadline ?? false,
      showCta: creative.overlayConfig?.showCta ?? true,
      showLogo: creative.overlayConfig?.showLogo ?? Boolean(brandProfile?.primaryLogoAssetId),
      showSafeZones: true,
      headlineText: creative.overlayConfig?.headlineText || creative.headline || creative.conceptName,
      subheadlineText: creative.overlayConfig?.subheadlineText || creative.description || '',
      ctaText: creative.overlayConfig?.ctaText || creative.ctaLabel || 'Learn More',
      position: creative.overlayConfig?.position || 'bottom',
      logoPosition: creative.overlayConfig?.logoPosition || 'top_left',
      accentColor: creative.overlayConfig?.accentColor || brandProfile?.brandColors?.primary || '#16834b',
      textColor: creative.overlayConfig?.textColor || '#ffffff',
      scrimOpacity: creative.overlayConfig?.scrimOpacity ?? 0.65,
    });

    let active = true;
    const targetAssetId = creative.baseAssetId || creative.finalAssetId;
    if (targetAssetId && activeOrgId) {
      fetchAuthorizedAssetDataUrl(targetAssetId, activeOrgId).then((url) => {
        if (active) setBaseDataUrl(url);
      });
    }
    const logoId = brandProfile?.primaryLogoAssetId || brandProfile?.secondaryLogoAssetId;
    if (logoId && activeOrgId) {
      fetchAuthorizedAssetDataUrl(logoId, activeOrgId).then((url) => {
        if (active) setLogoDataUrl(url);
      });
    } else {
      setLogoDataUrl(null);
    }
    return () => {
      active = false;
    };
  }, [creative, brandProfile, activeOrgId]);

  const drawCanvas = async (includeGuides: boolean): Promise<HTMLCanvasElement | null> => {
    if (!creative || !canvasRef.current) return null;
    const dims = RATIO_CANVAS_SIZE[creative.aspectRatio] || RATIO_CANVAS_SIZE['1:1'];
    const canvas = canvasRef.current;
    canvas.width = dims.w;
    canvas.height = dims.h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.fillStyle = '#15221b';
    ctx.fillRect(0, 0, dims.w, dims.h);

    if (baseDataUrl) {
      try {
        const baseImg = await loadHtmlImage(baseDataUrl);
        const scale = Math.max(dims.w / baseImg.width, dims.h / baseImg.height);
        const drawW = baseImg.width * scale;
        const drawH = baseImg.height * scale;
        const dx = (dims.w - drawW) / 2;
        const dy = (dims.h - drawH) / 2;
        ctx.drawImage(baseImg, dx, dy, drawW, drawH);
      } catch {
        // Fallback fill remains
      }
    }

    // Contrast scrim gradient for legibility
    if (config.showHeadline || config.showSubheadline || config.showCta) {
      const scrimAlpha = Math.max(0, Math.min(0.95, Number(config.scrimOpacity || 0.65)));
      if (config.position === 'top') {
        const grad = ctx.createLinearGradient(0, 0, 0, dims.h * 0.45);
        grad.addColorStop(0, `rgba(7, 21, 13, ${scrimAlpha})`);
        grad.addColorStop(1, 'rgba(7, 21, 13, 0)');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, dims.w, dims.h * 0.45);
      } else {
        const startY = config.position === 'center_lower' ? dims.h * 0.42 : dims.h * 0.52;
        const grad = ctx.createLinearGradient(0, startY, 0, dims.h);
        grad.addColorStop(0, 'rgba(7, 21, 13, 0)');
        grad.addColorStop(1, `rgba(7, 21, 13, ${scrimAlpha})`);
        ctx.fillStyle = grad;
        ctx.fillRect(0, startY, dims.w, dims.h - startY);
      }
    }

    // Brand Logo Placement
    const padX = Math.round(dims.w * 0.065);
    const padY = creative.aspectRatio === '9:16' ? Math.round(dims.h * 0.15) : Math.round(dims.h * 0.065);

    if (config.showLogo && logoDataUrl) {
      try {
        const logoImg = await loadHtmlImage(logoDataUrl);
        const maxLogoW = Math.round(dims.w * 0.22);
        const maxLogoH = Math.round(dims.h * 0.09);
        const logoScale = Math.min(maxLogoW / logoImg.width, maxLogoH / logoImg.height);
        const lw = logoImg.width * logoScale;
        const lh = logoImg.height * logoScale;
        const lx =
          config.logoPosition === 'top_right' || config.logoPosition === 'bottom_right'
            ? dims.w - padX - lw
            : padX;
        const ly =
          config.logoPosition === 'bottom_right'
            ? dims.h - (creative.aspectRatio === '9:16' ? Math.round(dims.h * 0.23) : padY) - lh
            : padY;

        ctx.fillStyle = 'rgba(255,255,255,0.92)';
        ctx.beginPath();
        ctx.roundRect(lx - 12, ly - 10, lw + 24, lh + 20, 14);
        ctx.fill();
        ctx.drawImage(logoImg, lx, ly, lw, lh);
      } catch {
        // Ignore broken logo
      }
    }

    // Typography & CTA Block inside safe zones
    const safeBottomMargin =
      creative.aspectRatio === '9:16' ? Math.round(dims.h * 0.23) : Math.round(dims.h * 0.075);
    const contentWidth = dims.w - padX * 2;
    const headlineSize = creative.aspectRatio === '1.91:1' ? 44 : 58;
    const subSize = creative.aspectRatio === '1.91:1' ? 24 : 30;

    ctx.textBaseline = 'top';
    let currentY = config.position === 'top' ? padY + 12 : dims.h - safeBottomMargin;

    // Measure upward from bottom if positioned lower
    ctx.font = `800 ${headlineSize}px "Plus Jakarta Sans", system-ui, sans-serif`;
    const headlineLines = config.showHeadline && config.headlineText.trim()
      ? wrapTextLines(ctx, config.headlineText, contentWidth).slice(0, 3)
      : [];

    ctx.font = `500 ${subSize}px "DM Sans", system-ui, sans-serif`;
    const subLines = config.showSubheadline && config.subheadlineText.trim()
      ? wrapTextLines(ctx, config.subheadlineText, contentWidth).slice(0, 2)
      : [];

    const ctaH = config.showCta && config.ctaText.trim() ? (creative.aspectRatio === '1.91:1' ? 54 : 66) : 0;
    const blockH =
      headlineLines.length * (headlineSize * 1.15) +
      (subLines.length > 0 ? 14 + subLines.length * (subSize * 1.28) : 0) +
      (ctaH > 0 ? 22 + ctaH : 0);

    if (config.position === 'bottom') {
      currentY = dims.h - safeBottomMargin - blockH;
    } else if (config.position === 'center_lower') {
      currentY = Math.round(dims.h * 0.62 - blockH / 2);
    }

    if (headlineLines.length > 0) {
      ctx.font = `800 ${headlineSize}px "Plus Jakarta Sans", system-ui, sans-serif`;
      ctx.fillStyle = config.textColor || '#ffffff';
      for (const line of headlineLines) {
        ctx.fillText(line, padX, currentY);
        currentY += headlineSize * 1.15;
      }
    }

    if (subLines.length > 0) {
      currentY += 12;
      ctx.font = `500 ${subSize}px "DM Sans", system-ui, sans-serif`;
      ctx.fillStyle = 'rgba(255,255,255,0.92)';
      for (const line of subLines) {
        ctx.fillText(line, padX, currentY);
        currentY += subSize * 1.28;
      }
    }

    if (ctaH > 0) {
      currentY += 20;
      const ctaFontSize = creative.aspectRatio === '1.91:1' ? 22 : 26;
      ctx.font = `800 ${ctaFontSize}px "Plus Jakarta Sans", system-ui, sans-serif`;
      const textWidth = ctx.measureText(config.ctaText.trim()).width;
      const btnW = Math.min(contentWidth, textWidth + 64);

      ctx.fillStyle = config.accentColor || '#16834b';
      ctx.beginPath();
      ctx.roundRect(padX, currentY, btnW, ctaH, 12);
      ctx.fill();

      ctx.fillStyle = '#ffffff';
      ctx.textBaseline = 'middle';
      ctx.fillText(config.ctaText.trim(), padX + 32, currentY + ctaH / 2);
      ctx.textBaseline = 'top';
    }

    // Safe-zone inspection guides (NEVER saved into export)
    if (includeGuides && config.showSafeZones) {
      ctx.save();
      ctx.strokeStyle = 'rgba(66, 198, 123, 0.9)';
      ctx.lineWidth = 3;
      ctx.setLineDash([12, 8]);
      if (creative.aspectRatio === '9:16') {
        const topSafe = Math.round(dims.h * 0.14);
        const botSafe = Math.round(dims.h * 0.78);
        ctx.strokeRect(24, topSafe, dims.w - 48, botSafe - topSafe);
      } else {
        ctx.strokeRect(padX, padY, dims.w - padX * 2, dims.h - padY * 2);
      }
      ctx.restore();
    }

    return canvas;
  };

  useEffect(() => {
    void drawCanvas(true);
  });

  if (!creative) return null;

  const handleSaveComposited = async () => {
    setSaving(true);
    try {
      const canvas = await drawCanvas(false);
      if (!canvas) throw new Error('Canvas not ready.');
      const dataBase64 = canvas.toDataURL('image/png');
      const res = await apiRequest<{ creative: PaddyCampaignCreative; asset: BrandCreativeAsset }>(
        `/api/paddy/creatives/${creative.id}/composited`,
        {
          method: 'POST',
          headers: { 'X-Organization-Id': activeOrgId },
          body: JSON.stringify({
            dataBase64,
            mimeType: 'image/png',
            overlayConfig: { ...config, showSafeZones: false },
          }),
        }
      );
      await drawCanvas(config.showSafeZones);
      onSaved(res.creative);
      showToast(`Saved final ${creative.aspectRatio} composited creative (${creative.dimensions}).`);
    } catch (err: any) {
      showToast(err?.message || 'Unable to save composited image.');
    } finally {
      setSaving(false);
    }
  };

  const handleDownloadPng = async () => {
    const canvas = await drawCanvas(false);
    if (!canvas) return;
    const url = canvas.toDataURL('image/png');
    const a = document.createElement('a');
    a.href = url;
    a.download = `${creative.conceptKey}_${creative.aspectRatio.replace(':', 'x')}.png`;
    a.click();
    await drawCanvas(config.showSafeZones);
  };

  return (
    <div
      className="fixed inset-0 bg-[#07150d]/75 z-50 flex items-center justify-center p-4"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="w-[min(1040px,100%)] bg-white rounded-[15px] p-5 md:p-6 shadow-2xl max-h-[92vh] overflow-y-auto border border-[#e6ece8]">
        <div className="flex items-start justify-between gap-3 mb-4 pb-3 border-b border-[#e6ece8]">
          <div>
            <div className="text-[10px] uppercase tracking-[0.12em] font-extrabold text-[#16834b]">
              Paddy Safe-Zone Graphic Compositor
            </div>
            <h3 className="text-[17px] font-bold text-[#15221b] m-0">
              {creative.conceptName} — {creative.dimensions}
            </h3>
            <p className="text-xs text-[#718078] m-0 mt-0.5">
              Edit headline, CTA button, logo overlay, and safe zones cleanly without regenerating the underlying artwork.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-lg bg-[#f0f4f1] hover:bg-[#e3ebe6] text-[#15221b] font-bold text-xs cursor-pointer"
          >
            ✕
          </button>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-[1.15fr_1fr] gap-5">
          <div className="bg-[#f4f7f5] border border-[#e6ece8] rounded-[12px] p-4 flex items-center justify-center min-h-[340px]">
            <canvas
              ref={canvasRef}
              className="max-w-full max-h-[540px] rounded-lg shadow-md border border-[#d9e2dc]"
            />
          </div>

          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-2 text-xs">
              <label className="flex items-center gap-2 p-2 rounded-lg border border-[#e6ece8] cursor-pointer">
                <input
                  type="checkbox"
                  checked={config.showHeadline}
                  onChange={(e) => setConfig({ ...config, showHeadline: e.target.checked })}
                />
                Show headline
              </label>
              <label className="flex items-center gap-2 p-2 rounded-lg border border-[#e6ece8] cursor-pointer">
                <input
                  type="checkbox"
                  checked={config.showSubheadline}
                  onChange={(e) => setConfig({ ...config, showSubheadline: e.target.checked })}
                />
                Show subheadline
              </label>
              <label className="flex items-center gap-2 p-2 rounded-lg border border-[#e6ece8] cursor-pointer">
                <input
                  type="checkbox"
                  checked={config.showCta}
                  onChange={(e) => setConfig({ ...config, showCta: e.target.checked })}
                />
                Show CTA button
              </label>
              <label className="flex items-center gap-2 p-2 rounded-lg border border-[#e6ece8] cursor-pointer">
                <input
                  type="checkbox"
                  checked={config.showLogo}
                  onChange={(e) => setConfig({ ...config, showLogo: e.target.checked })}
                />
                Show brand logo
              </label>
            </div>

            <label className="flex items-center gap-2 p-2 rounded-lg bg-[#eaf5ee] border border-[#d4ebdc] text-xs font-semibold text-[#17683c] cursor-pointer">
              <Eye className="w-3.5 h-3.5" />
              <input
                type="checkbox"
                checked={config.showSafeZones}
                onChange={(e) => setConfig({ ...config, showSafeZones: e.target.checked })}
              />
              Preview Meta placement safe zones (hidden on final export)
            </label>

            <div>
              <label className="block text-[11px] font-bold text-[#69776e] mb-1">Headline overlay</label>
              <input
                value={config.headlineText}
                onChange={(e) => setConfig({ ...config, headlineText: e.target.value })}
                className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none focus:border-[#16834b]"
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold text-[#69776e] mb-1">Subheadline overlay</label>
              <input
                value={config.subheadlineText}
                onChange={(e) => setConfig({ ...config, subheadlineText: e.target.value })}
                className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none focus:border-[#16834b]"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-bold text-[#69776e] mb-1">CTA button label</label>
                <input
                  value={config.ctaText}
                  onChange={(e) => setConfig({ ...config, ctaText: e.target.value })}
                  className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none focus:border-[#16834b]"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-[#69776e] mb-1">Overlay position</label>
                <select
                  value={config.position}
                  onChange={(e) => setConfig({ ...config, position: e.target.value as any })}
                  className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none"
                >
                  <option value="bottom">Bottom safe band</option>
                  <option value="center_lower">Lower center</option>
                  <option value="top">Top safe band</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="block text-[11px] font-bold text-[#69776e] mb-1">Logo corner</label>
                <select
                  value={config.logoPosition}
                  onChange={(e) => setConfig({ ...config, logoPosition: e.target.value as any })}
                  className="w-full border border-[#e6ece8] rounded-lg px-2 py-1.5 text-xs"
                >
                  <option value="top_left">Top left</option>
                  <option value="top_right">Top right</option>
                  <option value="bottom_right">Bottom right</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-bold text-[#69776e] mb-1">CTA accent</label>
                <input
                  type="color"
                  value={config.accentColor}
                  onChange={(e) => setConfig({ ...config, accentColor: e.target.value })}
                  className="w-full h-8 border border-[#e6ece8] rounded-lg cursor-pointer"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-[#69776e] mb-1">
                  Scrim ({Math.round(config.scrimOpacity * 100)}%)
                </label>
                <input
                  type="range"
                  min={0}
                  max={0.95}
                  step={0.05}
                  value={config.scrimOpacity}
                  onChange={(e) => setConfig({ ...config, scrimOpacity: Number(e.target.value) })}
                  className="w-full mt-1.5"
                />
              </div>
            </div>

            <div className="flex flex-wrap justify-end gap-2 pt-3 border-t border-[#e6ece8]">
              <button
                type="button"
                onClick={handleDownloadPng}
                className="px-3.5 py-2 rounded-lg border border-[#e6ece8] text-xs font-bold text-[#33453a] hover:bg-[#f5f8f6] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                Export PNG
              </button>
              <button
                type="button"
                onClick={handleSaveComposited}
                disabled={saving}
                className="px-4 py-2 rounded-lg bg-[#16834b] hover:bg-[#116d3e] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                <Save className="w-3.5 h-3.5" />
                {saving ? 'Saving final asset...' : 'Save composited creative'}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
