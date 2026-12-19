import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Search, Sparkles } from 'lucide-react';
import { apiRequest } from '../../services/apiClient';
import { EmptyState } from '../../components/ui/DataPrimitives';
import { AutomationSetupModal } from './AutomationSetupModal';
import type {
  AutomationDefinition,
  AutomationLibraryResponse,
  AutomationTemplateItem,
  AutomationWorkflowRecord,
  PaddyAutomationDraftResponse,
  PaddyAutomationRecommendation,
} from '../../types/dspSmart';

interface AutomationLibraryPanelProps {
  activeOrgId: string;
  triggerLabels: Map<string, string>;
  canWrite: boolean;
  canUseAi: boolean;
  onOpenBuilder: (payload: {
    name: string;
    description: string;
    category: 'lead_management' | 'marketing' | 'client_operations' | 'finance';
    sourceType: 'manual' | 'paddy_copilot' | 'template';
    definition: AutomationDefinition;
  }) => void;
  onSaved: (workflow: AutomationWorkflowRecord, activated?: boolean) => Promise<void>;
  onInspectExecution: (execId: string) => Promise<void>;
  onUpgradeRequired: (msg: string, trigger?: string) => void;
  onToast: (msg: string) => void;
}

export const AutomationLibraryPanel: React.FC<AutomationLibraryPanelProps> = ({
  activeOrgId,
  triggerLabels,
  canWrite,
  canUseAi,
  onOpenBuilder,
  onSaved,
  onInspectExecution,
  onUpgradeRequired,
  onToast,
}) => {
  const [library, setLibrary] = useState<AutomationLibraryResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('all');
  const [complexity, setComplexity] = useState('all');
  const [aiOnly, setAiOnly] = useState(false);
  const [approvalOnly, setApprovalOnly] = useState(false);
  const [readyOnly, setReadyOnly] = useState(false);

  const [selectedTemplate, setSelectedTemplate] = useState<AutomationTemplateItem | null>(null);

  const [paddyPrompt, setPaddyPrompt] = useState('');
  const [drafting, setDrafting] = useState(false);
  const [recommendations, setRecommendations] = useState<PaddyAutomationRecommendation[]>([]);
  const [loadingRecs, setLoadingRecs] = useState(false);

  const fetchLibrary = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const params = new URLSearchParams();
      if (query.trim()) params.set('q', query.trim());
      if (category !== 'all') params.set('category', category);
      if (complexity !== 'all') params.set('complexity', complexity);
      if (aiOnly) params.set('ai', 'true');
      if (approvalOnly) params.set('approval', 'true');
      if (readyOnly) params.set('readyOnly', 'true');

      const qs = params.toString();
      const res = await apiRequest<AutomationLibraryResponse>(
        `/api/automations/library${qs ? `?${qs}` : ''}`
      );
      setLibrary(res);
    } catch (err: any) {
      setLoadError(err?.message || 'Unable to load the automation library.');
    } finally {
      setLoading(false);
    }
  }, [query, category, complexity, aiOnly, approvalOnly, readyOnly]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void fetchLibrary();
    }, 150);
    return () => window.clearTimeout(timer);
  }, [fetchLibrary, activeOrgId]);

  const handlePaddyDraft = async (instructionText: string) => {
    const text = instructionText.trim();
    if (text.length < 6) {
      onToast('Describe what you want to automate in a short sentence.');
      return;
    }
    setDrafting(true);
    try {
      const res = await apiRequest<{ draft: PaddyAutomationDraftResponse }>(
        '/api/automations/paddy/draft',
        {
          method: 'POST',
          body: JSON.stringify({ instruction: text }),
        }
      );
      const draft = res.draft;
      const syntheticTemplate: AutomationTemplateItem = {
        id: `paddy-${Date.now()}`,
        name: draft.name,
        description: draft.description || draft.summary,
        category: draft.category,
        libraryCategory: 'ai_powered',
        businessProblem: 'Drafted by Paddy AI from your workspace instruction.',
        expectedOutcome: draft.summary,
        requiredIntegrations: draft.requiredIntegrations || [],
        usesPaddyAi: true,
        requiresApproval: true,
        complexity: 'moderate',
        activationRequirements: [
          'Review every step before submitting.',
          'Paddy AI drafts always require approval before live activation.',
          ...(draft.warnings || []),
        ],
        definition: {
          ...draft.definition,
          metadata: {
            ...(draft.definition.metadata || {}),
            generatedByPaddy: true,
          },
        },
      };
      setSelectedTemplate(syntheticTemplate);
      setPaddyPrompt('');
    } catch (err: any) {
      if (err?.upgradeRequired) {
        onUpgradeRequired(err.message || 'AI request limit reached.', 'ai_requests');
      } else {
        onToast(err?.message || 'Could not draft workflow right now.');
      }
    } finally {
      setDrafting(false);
    }
  };

  const handleLoadRecommendations = async () => {
    setLoadingRecs(true);
    try {
      const res = await apiRequest<{ recommendations: PaddyAutomationRecommendation[] }>(
        '/api/automations/paddy/recommendations',
        { method: 'POST' }
      );
      setRecommendations(res.recommendations || []);
    } catch (err: any) {
      onToast(err?.message || 'Could not load recommendations right now.');
    } finally {
      setLoadingRecs(false);
    }
  };

  const hasFilters = Boolean(query.trim() || category !== 'all' || complexity !== 'all' || aiOnly || approvalOnly || readyOnly);

  const popularList = useMemo(() => {
    if (!library || hasFilters || !library.popularTemplates?.length) return [];
    const byId = new Map(library.templates.map((t) => [t.id, t]));
    return library.popularTemplates
      .map((p) => {
        const tpl = byId.get(p.templateId);
        return tpl ? { ...tpl, usageCount: p.count } : null;
      })
      .filter(Boolean) as AutomationTemplateItem[];
  }, [library, hasFilters]);

  const templates = library?.templates || [];

  return (
    <div className="space-y-5">
      {/* Compact Paddy AI Draft Bar */}
      {canWrite && canUseAi && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handlePaddyDraft(paddyPrompt);
          }}
          className="bg-white border border-[#e6ece8] rounded-[13px] p-4 flex flex-col sm:flex-row items-stretch sm:items-center gap-3"
        >
          <div className="flex-1 relative">
            <Sparkles className="w-4 h-4 text-[#16834b] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={paddyPrompt}
              onChange={(e) => setPaddyPrompt(e.target.value)}
              placeholder="Ask Paddy to draft a workflow (e.g., When a lead arrives, assign an owner and follow up in 2 hours)"
              className="w-full pl-9 pr-3 py-2 rounded-lg border border-[#e6ece8] bg-[#fafcfa] text-xs text-[#15221b] focus:bg-white focus:outline-none focus:border-[#16834b]"
            />
          </div>
          <button
            type="submit"
            disabled={drafting || paddyPrompt.trim().length < 6}
            className="px-4 py-2 rounded-lg bg-[#16834b] hover:bg-[#116d3e] text-white text-xs font-semibold cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            {drafting ? 'Drafting...' : 'Draft with Paddy'}
          </button>
        </form>
      )}

      {/* Search & Simple Filters */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[240px]">
          <div className="relative flex-1 min-w-[200px] max-w-sm">
            <Search className="w-3.5 h-3.5 text-[#718078] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search templates..."
              className="w-full pl-8 pr-3 py-2 rounded-lg border border-[#e6ece8] bg-white text-xs text-[#15221b] focus:outline-none focus:border-[#16834b]"
            />
          </div>

          <select
            aria-label="Filter by category"
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            className="px-3 py-2 rounded-lg border border-[#e6ece8] bg-white text-xs text-[#15221b]"
          >
            <option value="all">All categories ({library?.totalTemplates ?? 0})</option>
            {(library?.categories || []).map((c) => (
              <option key={c.key} value={c.key}>
                {c.label} ({c.count})
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by setup complexity"
            value={complexity}
            onChange={(e) => setComplexity(e.target.value)}
            className="px-3 py-2 rounded-lg border border-[#e6ece8] bg-white text-xs text-[#15221b]"
          >
            <option value="all">Any complexity</option>
            <option value="simple">Simple</option>
            <option value="moderate">Moderate</option>
            <option value="advanced">Advanced</option>
          </select>
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          {(
            [
              { label: 'Ready now', active: readyOnly, toggle: () => setReadyOnly((v) => !v) },
              { label: 'AI-powered', active: aiOnly, toggle: () => setAiOnly((v) => !v) },
              { label: 'Needs approval', active: approvalOnly, toggle: () => setApprovalOnly((v) => !v) },
            ]
          ).map((f) => (
            <button
              key={f.label}
              type="button"
              onClick={f.toggle}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                f.active
                  ? 'bg-[#eaf5ee] border-[#b7dcc6] text-[#17683c]'
                  : 'bg-white border-[#e6ece8] text-[#52635a] hover:text-[#15221b]'
              }`}
            >
              {f.label}
            </button>
          ))}
          {hasFilters && (
            <button
              type="button"
              onClick={() => {
                setQuery('');
                setCategory('all');
                setComplexity('all');
                setAiOnly(false);
                setApprovalOnly(false);
                setReadyOnly(false);
              }}
              className="px-2.5 py-1.5 text-xs font-medium text-[#718078] hover:text-[#15221b] cursor-pointer whitespace-nowrap shrink-0"
            >
              Reset
            </button>
          )}
        </div>
      </div>

      {loadError && (
        <div className="rounded-xl border border-[#f2d0d0] bg-[#fff5f5] p-4 flex items-center justify-between gap-3 text-xs text-[#9c3232]">
          <span>{loadError}</span>
          <button
            type="button"
            onClick={() => void fetchLibrary()}
            className="px-3 py-1.5 rounded-lg border border-[#e7bcbc] bg-white font-semibold cursor-pointer"
          >
            Retry
          </button>
        </div>
      )}

      {/* Popular in this workspace (real usage only) */}
      {popularList.length > 0 && (
        <div className="space-y-2.5">
          <h3 className="text-xs font-bold text-[#15221b] m-0">Used most in this workspace</h3>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {popularList.map((tpl) => (
              <button
                key={tpl.id}
                type="button"
                onClick={() => setSelectedTemplate(tpl)}
                className="text-left bg-white border border-[#dce7df] rounded-[13px] p-4 hover:bg-[#fafcfa] transition-colors cursor-pointer"
              >
                <div className="text-[11px] text-[#718078] tabular-nums">
                  Used {tpl.usageCount} {tpl.usageCount === 1 ? 'time' : 'times'}
                </div>
                <div className="text-sm font-bold text-[#15221b] mt-1">{tpl.name}</div>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Template Grid */}
      {loading && !library ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {[1, 2, 3, 4, 5, 6].map((i) => (
            <div key={i} className="h-40 rounded-[13px] bg-white border border-[#e6ece8] animate-pulse" />
          ))}
        </div>
      ) : templates.length === 0 ? (
        <EmptyState
          title="No matching templates"
          description="Try clearing your search term or switching filters."
          actionLabel="Clear filters"
          onAction={() => {
            setQuery('');
            setCategory('all');
            setComplexity('all');
            setAiOnly(false);
            setApprovalOnly(false);
            setReadyOnly(false);
          }}
        />
      ) : (
        <div className="space-y-2.5">
          <div className="flex items-center justify-between text-xs text-[#718078]">
            <span className="tabular-nums">
              Showing {templates.length} {templates.length === 1 ? 'template' : 'templates'}
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {templates.map((tpl) => {
              const catLabel = (tpl.libraryCategory || tpl.category).replace(/_/g, ' ');
              const ready = tpl.readyToUse !== false;
              const missingLabel = tpl.missingIntegrations?.length
                ? `Needs ${tpl.missingIntegrations.map((k) => (k === 'resend' ? 'email' : k === 'whatsapp_business' ? 'WhatsApp' : k)).join(' & ')}`
                : 'Ready';

              return (
                <div
                  key={tpl.id}
                  className="bg-white border border-[#e6ece8] rounded-[13px] p-5 flex flex-col justify-between gap-4 hover:border-[#cddad1] transition-colors"
                >
                  <div className="space-y-1.5">
                    <div className="text-[11px] text-[#718078] capitalize">
                      {catLabel}
                      <span aria-hidden="true"> · </span>
                      <span className="tabular-nums">{tpl.definition.steps.length} steps</span>
                      {tpl.usesPaddyAi && (
                        <>
                          <span aria-hidden="true"> · </span>
                          <span>AI</span>
                        </>
                      )}
                    </div>
                    <h3 className="text-sm font-bold text-[#15221b] m-0">{tpl.name}</h3>
                    <p className="text-xs text-[#52635a] m-0 leading-relaxed line-clamp-2">
                      {tpl.description}
                    </p>
                  </div>

                  <div className="flex items-center justify-between pt-3 border-t border-[#edf1ee] gap-2">
                    <span className={`text-[11px] font-medium ${ready ? 'text-[#16834b]' : 'text-[#a35a12]'}`}>
                      {missingLabel}
                    </span>
                    <button
                      type="button"
                      onClick={() => setSelectedTemplate(tpl)}
                      className="px-3 py-1.5 rounded-lg border border-[#dce7df] bg-[#f8fbf9] hover:bg-[#eaf5ee] text-xs font-semibold text-[#17683c] cursor-pointer whitespace-nowrap shrink-0"
                    >
                      {canWrite ? 'Set Up' : 'Preview'}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Optional Paddy Workspace Recommendations */}
      {canUseAi && (
        <div className="bg-white border border-[#e6ece8] rounded-[13px] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-[#15221b] m-0">
                Suggested for your workspace
              </h3>
              <p className="text-xs text-[#718078] m-0 mt-0.5">
                Let Paddy inspect your CRM activity and existing workflows to recommend practical next automations.
              </p>
            </div>
            <button
              type="button"
              disabled={loadingRecs}
              onClick={() => void handleLoadRecommendations()}
              className="px-3.5 py-2 rounded-lg border border-[#dce7df] bg-[#f8fbf9] hover:bg-[#eaf5ee] text-xs font-semibold text-[#17683c] cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              {loadingRecs ? 'Reviewing workspace...' : 'Suggest Workflows'}
            </button>
          </div>

          {recommendations.length > 0 && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-3 border-t border-[#edf1ee]">
              {recommendations.map((rec, idx) => (
                <div
                  key={`${rec.title}-${idx}`}
                  className="rounded-xl border border-[#e6ece8] bg-[#fafcfa] p-4 flex flex-col justify-between gap-3"
                >
                  <div className="space-y-1">
                    <div className="text-[11px] text-[#718078] capitalize">
                      {rec.category.replace(/_/g, ' ')}
                      <span aria-hidden="true"> · </span>
                      <span>{triggerLabels.get(rec.triggerEvent) || rec.triggerEvent}</span>
                    </div>
                    <h4 className="text-xs font-bold text-[#15221b] m-0">{rec.title}</h4>
                    <p className="text-xs text-[#52635a] m-0 leading-relaxed">{rec.reason}</p>
                  </div>
                  {canWrite && (
                    <button
                      type="button"
                      disabled={drafting}
                      onClick={() => void handlePaddyDraft(rec.prompt)}
                      className="self-start px-3 py-1.5 rounded-lg border border-[#dce7df] bg-white hover:bg-[#eaf5ee] text-xs font-semibold text-[#17683c] cursor-pointer disabled:opacity-50"
                    >
                      Draft with Paddy
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      <AutomationSetupModal
        open={Boolean(selectedTemplate)}
        template={selectedTemplate}
        triggerLabels={triggerLabels}
        workspaceTimezone={library?.workspaceTimezone || 'Africa/Lagos'}
        integrations={
          library?.integrations || {
            resend: { connected: false, label: null },
            whatsapp_business: { connected: false, label: null },
            meta_social: { connected: false, label: null },
          }
        }
        subscriptionAllowed={library?.subscription.workflowsAllowed ?? true}
        subscriptionReason={library?.subscription.reason}
        canWrite={canWrite}
        onClose={() => setSelectedTemplate(null)}
        onOpenBuilder={onOpenBuilder}
        onSaved={async (wf, activated) => {
          await onSaved(wf, activated);
          await fetchLibrary();
        }}
        onInspectExecution={onInspectExecution}
        onUpgradeRequired={onUpgradeRequired}
        onToast={onToast}
      />
    </div>
  );
};
