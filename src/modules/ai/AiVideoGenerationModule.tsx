import React, { useCallback, useEffect, useState } from 'react';
import { Clapperboard, ExternalLink, KeyRound, Loader2, Play, RefreshCw, ShieldCheck, Sparkles, Video } from 'lucide-react';
import { useApp } from '../../contexts/AppContext';
import { apiRequest } from '../../services/apiClient';
import { PageHeader, StatCard } from '../../components/ui/DataPrimitives';
import { ContentMediaPreview } from '../content/ContentMediaPreview';
import { AiOptionalUsageNotice } from '../../components/ai/AiOptionalUsageNotice';

type Connection = { connected: boolean; connection: null | { project_label: string; connected_at: string; last_validated_at: string; credit_balance: number | null } };
type Generation = { id: string; provider_task_id: string; model: string; prompt: string; aspect_ratio: string; duration_seconds: number; status: 'PENDING'|'RUNNING'|'SUCCEEDED'|'FAILED'|'CANCELED'; output_url?: string | null; asset_id?: string | null; error_message?: string | null; created_at: string };
const MODELS = [
  { id: 'seedance2_5_flash', label: 'Seedance 2.5 Flash · Faster, lower-cost clips' },
  { id: 'seedance2_5', label: 'Seedance 2.5 · Higher-quality generation' },
];
const statusLabel = (status: Generation['status']) => status === 'SUCCEEDED' ? 'Completed' : status === 'FAILED' ? 'Failed' : status === 'CANCELED' ? 'Canceled' : status === 'RUNNING' ? 'Generating' : 'Queued';

export const AiVideoGenerationModule: React.FC = () => {
  const { activeOrgId, hasPermission, setCurrentSection, showToast } = useApp();
  const [connection, setConnection] = useState<Connection['connection']>(null);
  const [connectionLoading, setConnectionLoading] = useState(true);
  const [apiKey, setApiKey] = useState('');
  const [projectLabel, setProjectLabel] = useState('DSP SMART Video Studio');
  const [showKey, setShowKey] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [prompt, setPrompt] = useState('');
  const [model, setModel] = useState('seedance2_5_flash');
  const [ratio, setRatio] = useState('1280:720');
  const [duration, setDuration] = useState(5);
  const [generating, setGenerating] = useState(false);
  const [generations, setGenerations] = useState<Generation[]>([]);
  const [error, setError] = useState('');
  const canGenerate = hasPermission('ai.use') && hasPermission('content.write');
  const headers: Record<string, string> = activeOrgId && activeOrgId !== 'all' ? { 'X-Organization-Id': activeOrgId } : {};

  const load = useCallback(async () => {
    if (!activeOrgId || activeOrgId === 'all') return;
    setConnectionLoading(true);
    try {
      const [c, g] = await Promise.all([
        apiRequest<Connection>('/api/ai-video/connection'),
        apiRequest<{ generations: Generation[] }>('/api/ai-video/generations', { headers }),
      ]);
      setConnection(c.connection || null);
      setGenerations(g.generations || []);
      setError('');
    } catch (e: any) {
      setError(e?.message || 'Unable to load AI Video Generation.');
    } finally {
      setConnectionLoading(false);
    }
  }, [activeOrgId]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    if (!generations.some((g) => g.status === 'PENDING' || g.status === 'RUNNING')) return;
    const timer = window.setInterval(async () => {
      const pending = generations.filter((g) => g.status === 'PENDING' || g.status === 'RUNNING');
      for (const item of pending) {
        try {
          const result = await apiRequest<{ generation: Generation }>(`/api/ai-video/generations/${item.id}`, { headers });
          setGenerations((old) => old.map((g) => g.id === item.id ? result.generation : g));
        } catch (e: any) {
          setError(e?.message || 'Could not refresh a video generation.');
        }
      }
    }, 12000);
    return () => window.clearInterval(timer);
  }, [generations, activeOrgId]);

  const connect = async () => {
    if (!apiKey.trim()) { setError('Paste your Runway Developer API key.'); return; }
    setConnecting(true); setError('');
    try {
      const result = await apiRequest<{ connected: boolean; creditBalance: number | null }>('/api/ai-video/connect', {
        method: 'POST', headers, body: JSON.stringify({ apiKey: apiKey.trim(), projectLabel }),
      });
      setApiKey('');
      setConnection({ project_label: projectLabel, connected_at: new Date().toISOString(), last_validated_at: new Date().toISOString(), credit_balance: result.creditBalance });
      showToast('Runway API connected securely.');
    } catch (e: any) { setError(e?.message || 'Runway connection failed.'); }
    finally { setConnecting(false); }
  };

  const disconnect = async () => {
    if (!window.confirm('Disconnect this Runway API project? Existing generated videos remain in your workspace.')) return;
    try {
      await apiRequest('/api/ai-video/connection', { method: 'DELETE', headers });
      setConnection(null); showToast('Runway API disconnected.');
    } catch (e: any) { setError(e?.message || 'Could not disconnect Runway.'); }
  };

  const generate = async () => {
    if (!canGenerate) { setError('You need AI use and Content write permissions to generate videos.'); return; }
    if (prompt.trim().length < 12) { setError('Write a more descriptive prompt (at least 12 characters).'); return; }
    setGenerating(true); setError('');
    try {
      const result = await apiRequest<{ generation: Generation }>('/api/ai-video/generate', {
        method: 'POST', headers, body: JSON.stringify({ prompt, model, ratio, duration }),
      });
      setGenerations((old) => [result.generation, ...old]);
      showToast('Video generation submitted to Runway.');
    } catch (e: any) { setError(e?.message || 'Could not start video generation.'); }
    finally { setGenerating(false); }
  };

  if (!activeOrgId || activeOrgId === 'all') return <div className="p-6"><PageHeader eyebrow="Paddy AI" title="AI Video Generation" subtitle="Select one workspace to create and store AI-generated videos."/></div>;

  return (
    <div className="space-y-5">
      <PageHeader eyebrow="Paddy AI · Creative production" title="AI Video Generation" subtitle="Create text-to-video clips with your Runway Developer API project. Generated files are saved to the workspace media library in Cloudflare R2."/>
      <AiOptionalUsageNotice compact description="AI video generation is optional and billed by your Runway API project, not included in your DSP SMART subscription. You can upload and use existing video files in Content Studio without generating new videos." />
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <StatCard label="Runway connection" value={connection ? 'Connected' : 'Not connected'} detail={connection?.project_label || 'Connect your API project'}/>
        <StatCard label="Video generations" value={generations.length} detail="Recent tasks in this workspace"/>
        <StatCard label="Completed videos" value={generations.filter((g) => g.status === 'SUCCEEDED').length} detail="Saved to workspace media"/>
      </div>

      <section className="bg-white border border-[#e6ece8] rounded-xl p-5 space-y-4">
        <div className="flex items-start justify-between gap-3"><div><h2 className="font-bold text-sm text-[#15221b] flex items-center gap-2"><KeyRound className="w-4 h-4 text-[#16834b]"/> Runway API connection</h2><p className="text-xs text-[#718078] mt-1">Your API key is stored server-side in Supabase Vault and is never sent back to the browser.</p></div>{connection && <span className="text-[10px] rounded-full bg-[#eef8f1] text-[#17683c] px-2.5 py-1 font-bold flex items-center gap-1"><ShieldCheck className="w-3 h-3"/> Connected</span>}</div>
        {connectionLoading ? <div className="text-xs text-[#718078]">Checking connection…</div> : connection ? <div className="rounded-lg border border-[#d9eadf] bg-[#f6fbf7] p-3 flex flex-wrap items-center justify-between gap-3"><div><div className="text-xs font-bold text-[#17683c]">{connection.project_label}</div><div className="text-[11px] text-[#718078] mt-1">Validated {new Date(connection.last_validated_at).toLocaleString()} · {connection.credit_balance === null ? 'Credit balance unavailable' : `${connection.credit_balance.toLocaleString()} Runway credits`}</div></div><button type="button" onClick={() => void disconnect()} className="text-xs font-semibold text-[#a13636] underline">Disconnect</button></div> : <div className="grid grid-cols-1 md:grid-cols-2 gap-3"><label className="text-xs font-semibold text-[#52635a]">Project label<input value={projectLabel} onChange={(e) => setProjectLabel(e.target.value)} className="mt-1 w-full border rounded-lg px-3 py-2.5 font-normal" placeholder="DSP SMART Video Studio"/></label><label className="text-xs font-semibold text-[#52635a]">Runway Developer API key<div className="mt-1 flex gap-2"><input type={showKey ? 'text' : 'password'} autoComplete="off" value={apiKey} onChange={(e) => setApiKey(e.target.value)} className="min-w-0 flex-1 border rounded-lg px-3 py-2.5 font-normal" placeholder="Paste your key_… API key"/><button type="button" onClick={() => setShowKey((v) => !v)} className="border rounded-lg px-3 text-xs">{showKey ? 'Hide' : 'Show'}</button></div></label><div className="md:col-span-2 flex flex-wrap items-center justify-between gap-3"><p className="text-[11px] text-[#718078]">Create your key at <a className="text-[#16834b] underline" href="https://dev.runway.com" target="_blank" rel="noreferrer">dev.runway.com</a>, then add API credits in the Developer Portal billing tab.</p><button type="button" disabled={connecting || !apiKey.trim()} onClick={() => void connect()} className="rounded-lg bg-[#16834b] text-white px-4 py-2.5 text-xs font-bold disabled:opacity-50">{connecting ? 'Validating key…' : 'Connect Runway'}</button></div></div>}
      </section>

      <section className="bg-white border border-[#e6ece8] rounded-xl p-5 space-y-4">
        <div><h2 className="font-bold text-sm text-[#15221b] flex items-center gap-2"><Sparkles className="w-4 h-4 text-[#16834b]"/> Create a video</h2><p className="text-xs text-[#718078] mt-1">Describe the scene, action, camera movement, lighting and visual style. Runway charges your own API project for generation.</p></div>
        <label className="block text-xs font-semibold text-[#52635a]">Video prompt<textarea rows={4} maxLength={1000} value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder="A cinematic product film showing a premium skincare bottle on a sunlit stone surface. Slow camera push-in, soft reflections, natural shadows, luxury editorial lighting…" className="mt-1 w-full border rounded-lg p-3 text-sm font-normal resize-y"/></label>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3"><label className="text-xs font-semibold text-[#52635a]">Model<select value={model} onChange={(e) => setModel(e.target.value)} className="mt-1 w-full border rounded-lg px-3 py-2.5 bg-white font-normal">{MODELS.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}</select></label><label className="text-xs font-semibold text-[#52635a]">Aspect ratio<select value={ratio} onChange={(e) => setRatio(e.target.value)} className="mt-1 w-full border rounded-lg px-3 py-2.5 bg-white font-normal"><option value="1280:720">Landscape · 16:9</option><option value="720:1280">Portrait · 9:16</option></select></label><label className="text-xs font-semibold text-[#52635a]">Duration<select value={duration} onChange={(e) => setDuration(Number(e.target.value))} className="mt-1 w-full border rounded-lg px-3 py-2.5 bg-white font-normal"><option value={5}>5 seconds</option><option value={8}>8 seconds</option><option value={10}>10 seconds</option></select></label></div>
        <div className="flex flex-wrap justify-between items-center gap-3"><p className="text-[11px] text-[#718078]">{prompt.length}/1,000 characters · Generation costs are charged by Runway, not DSP SMART.</p><button type="button" onClick={() => void generate()} disabled={!connection || generating || !canGenerate || prompt.trim().length < 12} className="inline-flex items-center gap-2 rounded-lg bg-[#16834b] hover:bg-[#116d3e] text-white px-4 py-2.5 text-xs font-bold disabled:opacity-50">{generating ? <Loader2 className="w-4 h-4 animate-spin"/> : <Play className="w-4 h-4"/>}{generating ? 'Submitting…' : 'Generate video'}</button></div>
        {!connection && <p className="text-[11px] text-[#97611e]">Connect your Runway API project above before generating.</p>}
      </section>

      <section className="bg-white border border-[#e6ece8] rounded-xl p-5 space-y-3">
        <div className="flex items-center justify-between gap-3"><div><h2 className="font-bold text-sm text-[#15221b] flex items-center gap-2"><Video className="w-4 h-4 text-[#16834b]"/> Generation history</h2><p className="text-xs text-[#718078] mt-1">Tasks refresh automatically while Runway is processing them.</p></div><button type="button" onClick={() => void load()} className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#52635a] border rounded-lg px-3 py-2"><RefreshCw className="w-3.5 h-3.5"/> Refresh</button></div>
        {generations.length === 0 ? <div className="rounded-lg border border-dashed p-8 text-center text-xs text-[#718078]">Your generated videos will appear here.</div> : <div className="grid grid-cols-1 md:grid-cols-2 gap-3">{generations.map((g) => <article key={g.id} className="border border-[#e6ece8] rounded-xl p-3 space-y-2"><div className="flex items-center justify-between gap-2"><span className="text-[10px] text-[#718078]">{new Date(g.created_at).toLocaleString()}</span><span className={'text-[10px] font-bold rounded-full px-2 py-1 '+(g.status==='SUCCEEDED'?'bg-[#eef8f1] text-[#17683c]':g.status==='FAILED'?'bg-[#fff1f0] text-[#a13636]':'bg-[#fff8e8] text-[#986019]')}>{statusLabel(g.status)}</span></div><p className="text-xs text-[#33453a] line-clamp-3">{g.prompt}</p><p className="text-[10px] text-[#718078]">{g.model} · {g.aspect_ratio} · {g.duration_seconds}s</p>{g.asset_id ? <><ContentMediaPreview orgId={activeOrgId} assetId={g.asset_id} mimeType="video/mp4" fileName={g.asset_id+'.mp4'} alt="Generated AI video" className="w-full rounded-lg bg-black aspect-video"/><button type="button" onClick={() => setCurrentSection('content')} className="text-xs text-[#16834b] font-semibold underline inline-flex items-center gap-1">Open Content Studio <ExternalLink className="w-3 h-3"/></button></> : g.error_message ? <p className="text-[11px] text-[#a13636]">{g.error_message}</p> : <p className="text-[11px] text-[#718078] inline-flex items-center gap-1"><Loader2 className="w-3 h-3 animate-spin"/> Waiting for Runway output…</p>}</article>)}</div>}
      </section>
      {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700">{error}</p>}
    </div>
  );
};
