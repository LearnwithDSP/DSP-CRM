import React, { useState } from 'react';
import { Layers, ShieldCheck, Tv, AlertCircle, Plus, Code2, Copy } from 'lucide-react';
import { useApp } from '../../contexts/AppContext';
import { apiRequest, formatMoneyMinor } from '../../services/apiClient';
import {
  PageHeader,
  StatCard,
  StatusLabel,
  ModalShell,
  EmptyState,
} from '../../components/ui/DataPrimitives';
import type { AdFormatKey, PublisherPlacement } from '../../types/dspSmart';

export const AdInventoryModule: React.FC = () => {
  const { workspace, refreshWorkspace, showToast } = useApp();

  const [showCreate, setShowCreate] = useState(false);
  const [propertyId, setPropertyId] = useState('');
  const [placementCode, setPlacementCode] = useState('');
  const [name, setName] = useState('');
  const [format, setFormat] = useState<AdFormatKey>('display');
  const [dimensions, setDimensions] = useState('300x250');
  const [floorPriceMajor, setFloorPriceMajor] = useState('1200');
  const [saving, setSaving] = useState(false);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  const [snippetPlacement, setSnippetPlacement] = useState<PublisherPlacement | null>(null);

  const properties = workspace?.publisherProperties || [];
  const placements = workspace?.publisherPlacements || [];

  const eligibleProperties = properties.filter(
    (p) => p.verificationStatus === 'verified' && p.eligibility === 'eligible'
  );
  const reviewQueueCount =
    properties.filter((p) => p.eligibility !== 'eligible').length +
    placements.filter((pl) => pl.status === 'pending_review').length;

  const supportedFormatSet = new Set<string>();
  properties.forEach((pr) => pr.supportedFormats.forEach((f) => supportedFormatSet.add(f)));

  const handleCreatePlacement = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrMsg(null);
    setSaving(true);
    try {
      await apiRequest('/api/programmatic/placements', {
        method: 'POST',
        body: JSON.stringify({
          propertyId: propertyId || properties[0]?.id,
          placementCode,
          name,
          format,
          dimensions,
          floorPriceMajor: Number(floorPriceMajor || 0),
        }),
      });
      await refreshWorkspace();
      setShowCreate(false);
      setPlacementCode('');
      setName('');
      showToast('Ad placement registered.');
    } catch (err: any) {
      setErrMsg(err?.message || 'Unable to create ad placement.');
    } finally {
      setSaving(false);
    }
  };

  const buildAdTagSnippet = (pl: PublisherPlacement) =>
    `<!-- DSP SMART First-Party Ad Placement: ${pl.name} -->
<div id="dsp-slot-${pl.placementCode}" data-placement="${pl.placementCode}" data-format="${pl.format}" data-size="${pl.dimensions}"></div>
<script async src="https://cdn.dspsmart.africa/tag/v3/slot.js" data-domain="${pl.propertyDomain}" data-slot="${pl.placementCode}"></script>`;

  const handleCopySnippet = (text: string) => {
    navigator.clipboard?.writeText(text);
    showToast('Ad placement tag copied to clipboard.');
  };

  return (
    <div>
      <PageHeader
        eyebrow="Publisher Ad Inventory"
        title="Ad inventory & placements"
        subtitle="Manage verified websites, mobile apps, CTV/video streams, and DOOH placements with explicit floor pricing and first-party ad tags."
        actions={
          properties.length > 0 ? (
            <button
              onClick={() => {
                setPropertyId(properties[0]?.id || '');
                setShowCreate(true);
              }}
              className="px-3.5 py-2 rounded-lg bg-[#16834b] hover:bg-[#116d3e] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              Create placement
            </button>
          ) : undefined
        }
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 mb-5">
        <StatCard
          label="Eligible properties"
          value={eligibleProperties.length}
          detail={`${properties.length} total properties`}
          icon={<ShieldCheck className="w-4 h-4" />}
        />
        <StatCard
          label="Ad placements"
          value={placements.length}
          detail={`${placements.filter((p) => p.status === 'approved').length} approved for delivery`}
          icon={<Layers className="w-4 h-4" />}
        />
        <StatCard
          label="Supported formats"
          value={supportedFormatSet.size || 0}
          detail="Display, Native, In-App, Video, CTV, DOOH"
          icon={<Tv className="w-4 h-4" />}
        />
        <StatCard
          label="Review queue"
          value={reviewQueueCount}
          detail="Unverified slots held from bidding"
          icon={<AlertCircle className="w-4 h-4" />}
          tone={reviewQueueCount > 0 ? 'warning' : 'default'}
        />
      </div>

      {/* Verified Property Registry */}
      <div className="bg-white border border-[#e6ece8] rounded-[11px] overflow-x-auto mb-5">
        <div className="px-4 py-3 border-b border-[#edf1ee] flex items-center justify-between">
          <h3 className="text-[14px] font-bold text-[#15221b] m-0">Publisher property registry</h3>
          <span className="text-[11px] text-[#718078]">Only verified properties serve live ads</span>
        </div>
        {properties.length === 0 ? (
          <div className="p-6 text-center text-xs text-[#718078]">
            No publisher properties registered yet.
          </div>
        ) : (
          <table className="w-full border-collapse min-w-[760px]">
            <thead>
              <tr className="bg-[#f8faf8] text-[#77847c] text-[10px] uppercase tracking-[0.08em]">
                <th className="text-left px-4 py-3 font-extrabold">Domain / app bundle</th>
                <th className="text-left px-4 py-3 font-extrabold">Publisher</th>
                <th className="text-left px-4 py-3 font-extrabold">Type & market</th>
                <th className="text-left px-4 py-3 font-extrabold">Verification</th>
                <th className="text-left px-4 py-3 font-extrabold">ads.txt</th>
                <th className="text-left px-4 py-3 font-extrabold">Supported formats</th>
                <th className="text-left px-4 py-3 font-extrabold">Eligibility</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#edf1ee] text-xs">
              {properties.map((prop) => (
                <tr key={prop.id} className="hover:bg-[#fbfdfb]">
                  <td className="px-4 py-3 font-mono-num font-bold text-[#15221b]">
                    {prop.domainOrBundle}
                  </td>
                  <td className="px-4 py-3 text-[#33453a]">{prop.publisherName}</td>
                  <td className="px-4 py-3 capitalize text-[#52635a]">
                    {prop.propertyType.replace('_', ' ')} · {prop.marketCountry}
                  </td>
                  <td className="px-4 py-3">
                    <StatusLabel
                      label={`${prop.verificationStatus} (${prop.verificationMethod})`}
                      tone={prop.verificationStatus === 'verified' ? 'success' : 'warning'}
                    />
                  </td>
                  <td className="px-4 py-3">
                    <StatusLabel
                      label={prop.adsTxtVerified ? 'Authorized' : 'Missing'}
                      tone={prop.adsTxtVerified ? 'success' : 'warning'}
                    />
                  </td>
                  <td className="px-4 py-3 text-[11px] text-[#52635a]">
                    {prop.supportedFormats.map((f) => f.replace('_', ' ')).join(', ')}
                  </td>
                  <td className="px-4 py-3">
                    <StatusLabel
                      label={prop.eligibility}
                      tone={
                        prop.eligibility === 'eligible'
                          ? 'success'
                          : prop.eligibility === 'blocked'
                          ? 'danger'
                          : 'warning'
                      }
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* Ad Placements */}
      {placements.length === 0 ? (
        <EmptyState
          title="No ad placements configured"
          description="Create named placements on verified properties to set floor CPM prices and generate ad tags."
          actionLabel={properties.length > 0 ? 'Create placement' : undefined}
          onAction={properties.length > 0 ? () => setShowCreate(true) : undefined}
        />
      ) : (
        <div className="bg-white border border-[#e6ece8] rounded-[11px] overflow-x-auto">
          <div className="px-4 py-3 border-b border-[#edf1ee] flex items-center justify-between">
            <h3 className="text-[14px] font-bold text-[#15221b] m-0">Ad slots & floor pricing</h3>
            <span className="text-[11px] text-[#718078]">Direct & SDK inventory placements</span>
          </div>
          <table className="w-full border-collapse min-w-[780px]">
            <thead>
              <tr className="bg-[#f8faf8] text-[#77847c] text-[10px] uppercase tracking-[0.08em]">
                <th className="text-left px-4 py-3 font-extrabold">Placement</th>
                <th className="text-left px-4 py-3 font-extrabold">Property</th>
                <th className="text-left px-4 py-3 font-extrabold">Format</th>
                <th className="text-left px-4 py-3 font-extrabold">Dimensions</th>
                <th className="text-left px-4 py-3 font-extrabold">Floor CPM</th>
                <th className="text-left px-4 py-3 font-extrabold">Status</th>
                <th className="text-right px-4 py-3 font-extrabold">Integration</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#edf1ee] text-xs">
              {placements.map((pl) => (
                <tr key={pl.id} className="hover:bg-[#fbfdfb]">
                  <td className="px-4 py-3">
                    <strong className="text-[#15221b] block">{pl.name}</strong>
                    <span className="font-mono-num text-[11px] text-[#718078]">
                      {pl.placementCode}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <span className="font-semibold text-[#33453a] block">{pl.propertyDomain}</span>
                    <span className="text-[11px] text-[#718078]">{pl.publisherName}</span>
                  </td>
                  <td className="px-4 py-3 capitalize text-[#33453a]">
                    {pl.format.replace('_', ' ')}
                  </td>
                  <td className="px-4 py-3 font-mono-num text-[#52635a]">{pl.dimensions}</td>
                  <td className="px-4 py-3 font-mono-num tabular-nums font-bold text-[#15221b]">
                    {formatMoneyMinor(pl.floorPriceMinor, pl.currency)}
                  </td>
                  <td className="px-4 py-3">
                    <StatusLabel
                      label={pl.status.replace('_', ' ')}
                      tone={
                        pl.status === 'approved'
                          ? 'success'
                          : pl.status === 'pending_review'
                          ? 'warning'
                          : 'neutral'
                      }
                    />
                  </td>
                  <td className="px-4 py-3 text-right">
                    <button
                      onClick={() => setSnippetPlacement(pl)}
                      className="px-2.5 py-1 rounded-md border border-[#e6ece8] bg-white hover:bg-[#f5f8f6] text-[#15221b] text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Code2 className="w-3 h-3 text-[#16834b]" />
                      Ad tag
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Create Placement Modal */}
      <ModalShell
        isOpen={showCreate}
        title="Create ad inventory placement"
        subtitle="Attach a slot to a registered property with explicit format, size, and floor CPM."
        onClose={() => setShowCreate(false)}
      >
        <form onSubmit={handleCreatePlacement} className="space-y-3">
          {errMsg && (
            <div className="p-2.5 rounded-lg bg-[#fff0f0] border border-[#f5c2c2] text-[#b34848] text-xs">
              {errMsg}
            </div>
          )}
          <div>
            <label className="block text-[11px] font-bold text-[#69776e] mb-1">
              Publisher property
            </label>
            <select
              value={propertyId}
              onChange={(e) => setPropertyId(e.target.value)}
              className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none"
            >
              {properties.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.domainOrBundle} · {p.publisherName} ({p.verificationStatus})
                </option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-bold text-[#69776e] mb-1">
                Placement name
              </label>
              <input
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Article Leaderboard Top"
                className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none focus:border-[#16834b]"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-[#69776e] mb-1">
                Placement code
              </label>
              <input
                required
                value={placementCode}
                onChange={(e) => setPlacementCode(e.target.value)}
                placeholder="e.g. slot_header_728x90"
                className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none focus:border-[#16834b]"
              />
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-[11px] font-bold text-[#69776e] mb-1">Format</label>
              <select
                value={format}
                onChange={(e) => setFormat(e.target.value as AdFormatKey)}
                className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none"
              >
                <option value="display">Display</option>
                <option value="native">Native</option>
                <option value="in_app_display">In-App Display</option>
                <option value="in_app_video">In-App Video</option>
                <option value="web_video">Web Video</option>
                <option value="ctv">CTV</option>
                <option value="audio">Audio</option>
                <option value="dooh">DOOH</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-bold text-[#69776e] mb-1">Dimensions</label>
              <input
                value={dimensions}
                onChange={(e) => setDimensions(e.target.value)}
                placeholder="300x250"
                className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none focus:border-[#16834b]"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-[#69776e] mb-1">
                Floor CPM (Major)
              </label>
              <input
                type="number"
                min={0}
                value={floorPriceMajor}
                onChange={(e) => setFloorPriceMajor(e.target.value)}
                className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none focus:border-[#16834b]"
              />
            </div>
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
              {saving ? 'Saving...' : 'Create placement'}
            </button>
          </div>
        </form>
      </ModalShell>

      {/* Ad Tag Snippet Modal */}
      <ModalShell
        isOpen={Boolean(snippetPlacement)}
        title="First-party publisher ad tag"
        subtitle={
          snippetPlacement
            ? `${snippetPlacement.propertyDomain} · ${snippetPlacement.placementCode}`
            : undefined
        }
        onClose={() => setSnippetPlacement(null)}
      >
        {snippetPlacement && (
          <div className="space-y-3">
            {snippetPlacement.status !== 'approved' && (
              <div className="p-2.5 rounded-lg bg-[#fff5e5] border border-[#f5ddb2] text-[#986019] text-xs">
                Property verification is currently pending. Billable ad serving stays paused until DNS/ads.txt verification completes.
              </div>
            )}
            <pre className="p-3 rounded-lg bg-[#10251a] text-[#dce9df] text-[11px] overflow-x-auto font-mono-num leading-relaxed">
              {buildAdTagSnippet(snippetPlacement)}
            </pre>
            <div className="flex justify-end gap-2">
              <button
                onClick={() => handleCopySnippet(buildAdTagSnippet(snippetPlacement))}
                className="px-4 py-2 rounded-lg bg-[#16834b] hover:bg-[#116d3e] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5" />
                Copy ad tag
              </button>
            </div>
          </div>
        )}
      </ModalShell>
    </div>
  );
};
