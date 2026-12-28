import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowDown,
  ArrowUp,
  Bot,
  CheckCircle2,
  Clock,
  GitBranch,
  Layers,
  Play,
  Plus,
  Save,
  ShieldAlert,
  Sparkles,
  Trash2,
  Zap,
} from 'lucide-react';
import type {
  AutomationActionKey,
  AutomationActionStep,
  AutomationCatalogAction,
  AutomationCatalogTrigger,
  AutomationConditionOperator,
  AutomationConditionRule,
  AutomationConditionStep,
  AutomationDefinition,
  AutomationExecutionRecord,
  AutomationPaddyDecisionStep,
  AutomationPaddyGenerateStep,
  AutomationScheduleConfig,
  AutomationStep,
  AutomationWorkflowRecord,
  PaddyAutomationDraftResponse,
} from '../../types/dspSmart';
import { apiRequest } from '../../services/apiClient';
import { StatusLabel } from '../../components/ui/DataPrimitives';

export interface AutomationCatalogPayload {
  triggers: AutomationCatalogTrigger[];
  actions: AutomationCatalogAction[];
  workspaceTimezone: string;
  integrations: {
    resend: { connected: boolean; label: string | null };
    whatsapp_business: { connected: boolean; label: string | null };
    meta_social: { connected: boolean; label: string | null };
  };
  teamMembers: Array<{ userId: string; fullName: string; roleKey: string }>;
}

interface BuilderProps {
  initialWorkflow: AutomationWorkflowRecord | null;
  initialTemplate?: {
    name: string;
    description: string;
    category: 'lead_management' | 'marketing' | 'client_operations' | 'finance';
    sourceType: 'manual' | 'paddy_copilot' | 'template';
    definition: AutomationDefinition;
  } | null;
  openPaddyInitially?: boolean;
  catalog: AutomationCatalogPayload;
  canWrite: boolean;
  canUseAi: boolean;
  onBack: () => void;
  onSaved: (workflow: AutomationWorkflowRecord, activated?: boolean) => Promise<void>;
  onInspectExecution: (execId: string) => Promise<void>;
  onToast: (msg: string) => void;
  onUpgradeRequired: (msg: string, trigger?: string) => void;
}

const CONDITION_OPERATORS: Array<{ value: AutomationConditionOperator; label: string }> = [
  { value: 'equals', label: 'Equals' },
  { value: 'not_equals', label: 'Does not equal' },
  { value: 'contains', label: 'Contains' },
  { value: 'not_contains', label: 'Does not contain' },
  { value: 'greater_than', label: 'Greater than' },
  { value: 'less_than', label: 'Less than' },
  { value: 'exists', label: 'Exists' },
  { value: 'not_exists', label: 'Does not exist' },
  { value: 'in_list', label: 'In list (comma-separated)' },
];

const PIPELINE_STAGES = [
  'New Lead',
  'Contacted',
  'Qualified',
  'Proposal Sent',
  'Negotiation',
  'Won',
  'Lost',
];

function makeStepId(prefix: string): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 8)}`;
}

function createStepFromCatalog(item: AutomationCatalogAction): AutomationStep {
  if (item.key === 'condition') {
    return {
      id: makeStepId('cond'),
      type: 'condition',
      label: 'If / Else Branch',
      matchMode: 'all',
      rules: [{ field: 'estimatedValueNaira', operator: 'greater_than', value: 100000 }],
      trueSteps: [],
      falseSteps: [],
    };
  }
  if (item.key === 'delay') {
    return {
      id: makeStepId('delay'),
      type: 'delay',
      label: 'Wait Before Next Step',
      durationValue: Number(item.defaultConfig?.durationValue || 2),
      durationUnit: (item.defaultConfig?.durationUnit as 'minutes' | 'hours' | 'days') || 'hours',
    };
  }
  if (item.key === 'approval') {
    return {
      id: makeStepId('app'),
      type: 'approval',
      label: 'Human Approval Gate',
      approvalTitle: String(item.defaultConfig?.approvalTitle || 'Approve outreach for {{trigger.contactName}}'),
      approvalSummary: String(item.defaultConfig?.approvalSummary || 'Review drafted action before execution.'),
      expiresHours: Number(item.defaultConfig?.expiresHours || 48),
    };
  }
  if (item.key === 'paddy_decision') {
    return {
      id: makeStepId('pdec'),
      type: 'paddy_decision',
      label: 'Paddy AI Decision',
      instruction: String(item.defaultConfig?.instruction || 'Classify lead urgency and commercial fit.'),
      allowedDecisions: ['high_priority', 'standard_follow_up', 'nurture'],
      defaultDecision: 'standard_follow_up',
      trueDecisionValue: 'high_priority',
      trueSteps: [],
      falseSteps: [],
    };
  }
  if (item.key === 'paddy_generate') {
    return {
      id: makeStepId('pgen'),
      type: 'paddy_generate',
      label: 'Paddy AI Draft Content',
      outputFormat: 'email',
      instruction: String(item.defaultConfig?.instruction || 'Draft a warm, concise follow-up tailored to our brand voice.'),
      tone: 'warm and authoritative',
      useBrandContext: true,
    };
  }
  return {
    id: makeStepId('act'),
    type: 'action',
    label: item.label,
    actionKey: item.key as AutomationActionKey,
    config: { ...(item.defaultConfig || {}) },
  };
}

function stepToneColor(type: AutomationStep['type']): string {
  if (type === 'paddy_decision' || type === 'paddy_generate') return 'text-[#16834b] bg-[#eaf5ee]';
  if (type === 'condition') return 'text-[#285e8c] bg-[#edf5fc]';
  if (type === 'delay') return 'text-[#8a5713] bg-[#fff5e5]';
  if (type === 'approval') return 'text-[#7b3d8c] bg-[#f7effa]';
  return 'text-[#15221b] bg-[#f0f4f1]';
}

export const AutomationWorkflowBuilder: React.FC<BuilderProps> = ({
  initialWorkflow,
  initialTemplate,
  openPaddyInitially = false,
  catalog,
  canWrite,
  canUseAi,
  onBack,
  onSaved,
  onInspectExecution,
  onToast,
  onUpgradeRequired,
}) => {
  const [workflowId, setWorkflowId] = useState<string | null>(initialWorkflow?.id || null);
  const [name, setName] = useState<string>(
    initialWorkflow?.name || initialTemplate?.name || 'New Sales Automation'
  );
  const [description, setDescription] = useState<string>(
    initialWorkflow?.description || initialTemplate?.description || ''
  );
  const [category, setCategory] = useState<'lead_management' | 'marketing' | 'client_operations' | 'finance'>(
    initialWorkflow?.category || initialTemplate?.category || 'lead_management'
  );
  const [sourceType, setSourceType] = useState<'manual' | 'paddy_copilot' | 'template'>(
    initialWorkflow?.sourceType || initialTemplate?.sourceType || 'manual'
  );
  const [definition, setDefinition] = useState<AutomationDefinition>(() => {
    if (initialWorkflow?.definition) {
      return JSON.parse(JSON.stringify(initialWorkflow.definition));
    }
    if (initialTemplate?.definition) {
      return JSON.parse(JSON.stringify(initialTemplate.definition));
    }
    return {
      triggerEvent: 'lead.created',
      triggerFilters: [],
      scheduleConfig: null,
      steps: [
        {
          id: makeStepId('act'),
          type: 'action',
          label: 'Create Follow-Up Task',
          actionKey: 'create_task',
          config: {
            title: 'Follow up with {{trigger.contactName}}',
            description: 'Enquiry received via {{trigger.leadSource}}',
            category: 'Sales Follow-up',
            priority: 'high',
            dueHours: 24,
          },
        },
      ],
    };
  });

  const [showPaddyCopilot, setShowPaddyCopilot] = useState<boolean>(openPaddyInitially);
  const [paddyInstruction, setPaddyInstruction] = useState<string>('');
  const [paddyDrafting, setPaddyDrafting] = useState<boolean>(false);
  const [paddyDraftResult, setPaddyDraftResult] = useState<PaddyAutomationDraftResponse | null>(null);
  const [clarifyingAnswers, setClarifyingAnswers] = useState<Record<string, string>>({});

  const [saving, setSaving] = useState<boolean>(false);
  const [testing, setTesting] = useState<boolean>(false);
  const [activating, setActivating] = useState<boolean>(false);
  const [dryRunResult, setDryRunResult] = useState<AutomationExecutionRecord | null>(null);
  const [showStepPaletteFor, setShowStepPaletteFor] = useState<string | null>(null);

  const selectedTrigger = useMemo(
    () => catalog.triggers.find((t) => t.key === definition.triggerEvent) || catalog.triggers[0],
    [catalog.triggers, definition.triggerEvent]
  );

  const paddyGenerateSteps = useMemo(() => {
    const found: AutomationPaddyGenerateStep[] = [];
    const walk = (list: AutomationStep[]) => {
      for (const s of list) {
        if (s.type === 'paddy_generate') found.push(s);
        if (s.type === 'condition' || s.type === 'paddy_decision') {
          if (s.trueSteps) walk(s.trueSteps);
          if (s.falseSteps) walk(s.falseSteps);
        }
      }
    };
    walk(definition.steps);
    return found;
  }, [definition.steps]);

  const missingIntegrationWarnings = useMemo(() => {
    const warnings: string[] = [];
    const check = (list: AutomationStep[]) => {
      for (const s of list) {
        if (s.type === 'action') {
          if (s.actionKey === 'send_email' && !catalog.integrations.resend.connected) {
            warnings.push('Resend Email sender profile/domain is not yet verified in Settings/Integrations.');
          }
          if (s.actionKey === 'send_whatsapp' && !catalog.integrations.whatsapp_business.connected) {
            warnings.push('WhatsApp Business is not connected in Integrations.');
          }
        }
        if (s.type === 'condition' || s.type === 'paddy_decision') {
          if (s.trueSteps) check(s.trueSteps);
          if (s.falseSteps) check(s.falseSteps);
        }
      }
    };
    check(definition.steps);
    return Array.from(new Set(warnings));
  }, [definition.steps, catalog.integrations]);

  const persistWorkflow = async (): Promise<AutomationWorkflowRecord | null> => {
    if (!name.trim()) {
      onToast('Please enter a workflow name.');
      return null;
    }
    if (definition.steps.length === 0) {
      onToast('Add at least one step before saving.');
      return null;
    }
    setSaving(true);
    try {
      const payload = {
        name: name.trim(),
        description: description.trim(),
        category,
        sourceType,
        definition,
      };
      const res = workflowId
        ? await apiRequest<{ workflow: AutomationWorkflowRecord }>(`/api/automations/workflows/${workflowId}`, {
            method: 'PUT',
            body: JSON.stringify(payload),
          })
        : await apiRequest<{ workflow: AutomationWorkflowRecord }>('/api/automations/workflows', {
            method: 'POST',
            body: JSON.stringify(payload),
          });
      setWorkflowId(res.workflow.id);
      return res.workflow;
    } catch (err: any) {
      onToast(err?.message || 'Unable to save workflow.');
      return null;
    } finally {
      setSaving(false);
    }
  };

  const handleSaveDraft = async () => {
    const saved = await persistWorkflow();
    if (saved) {
      onToast(`Saved "${saved.name}" (v${saved.version}).`);
      await onSaved(saved, false);
    }
  };

  const handleDryRunTest = async () => {
    const saved = await persistWorkflow();
    if (!saved) return;
    setTesting(true);
    try {
      const res = await apiRequest<{ execution: AutomationExecutionRecord }>(
        `/api/automations/workflows/${saved.id}/test`,
        { method: 'POST', body: JSON.stringify({}) }
      );
      setDryRunResult(res.execution);
      onToast(`Dry-run test finished: ${res.execution.status}.`);
      await onSaved(saved, false);
    } catch (err: any) {
      onToast(err?.message || 'Dry-run test failed.');
    } finally {
      setTesting(false);
    }
  };

  const handleActivate = async () => {
    const saved = await persistWorkflow();
    if (!saved) return;
    setActivating(true);
    try {
      const res = await apiRequest<{
        workflow?: AutomationWorkflowRecord;
        pendingApproval?: boolean;
        message?: string;
      }>(`/api/automations/workflows/${saved.id}/activate`, {
        method: 'POST',
        body: JSON.stringify({ confirmReview: sourceType === 'paddy_copilot' }),
      });

      if (res.pendingApproval) {
        onToast(res.message || 'Submitted to Approvals queue before activation.');
        await onSaved(saved, false);
      } else if (res.workflow) {
        onToast(`"${res.workflow.name}" is now active.`);
        await onSaved(res.workflow, true);
      }
    } catch (err: any) {
      const msg = err?.message || 'Unable to activate workflow.';
      onToast(msg);
      if (err?.upgradeRequired) {
        onUpgradeRequired(msg, err?.upgradePrompt?.trigger || 'workflows');
      }
    } finally {
      setActivating(false);
    }
  };

  const handlePaddyDraft = async (withAnswers?: Record<string, string>) => {
    if (!paddyInstruction.trim()) {
      onToast('Describe the automation you want Paddy AI to build.');
      return;
    }
    setPaddyDrafting(true);
    try {
      const res = await apiRequest<{ draft: PaddyAutomationDraftResponse }>('/api/automations/paddy/draft', {
        method: 'POST',
        body: JSON.stringify({
          instruction: paddyInstruction.trim(),
          answers: withAnswers,
        }),
      });
      const d = res.draft;
      setPaddyDraftResult(d);
      setName(d.name);
      setDescription(d.description || d.summary);
      setCategory(d.category);
      setSourceType('paddy_copilot');
      setDefinition(d.definition);
      onToast(
        d.status === 'needs_clarification'
          ? 'Paddy built a starter draft and asked clarifying questions.'
          : 'Paddy AI drafted your automation workflow.'
      );
    } catch (err: any) {
      const msg = err?.message || 'Paddy AI could not draft this workflow.';
      onToast(msg);
      if (err?.upgradeRequired) {
        onUpgradeRequired(msg, err?.upgradePrompt?.trigger || 'ai_requests');
      }
    } finally {
      setPaddyDrafting(false);
    }
  };

  const updateTriggerFilters = (rules: AutomationConditionRule[]) => {
    setDefinition((prev) => ({ ...prev, triggerFilters: rules }));
  };

  const updateScheduleConfig = (patch: Partial<AutomationScheduleConfig>) => {
    setDefinition((prev) => ({
      ...prev,
      scheduleConfig: {
        scheduleType: prev.scheduleConfig?.scheduleType || 'weekly',
        intervalMinutes: prev.scheduleConfig?.intervalMinutes || 60,
        timeOfDay: prev.scheduleConfig?.timeOfDay || '09:00',
        dayOfWeek: prev.scheduleConfig?.dayOfWeek ?? 1,
        dayOfMonth: prev.scheduleConfig?.dayOfMonth ?? 1,
        timezone: prev.scheduleConfig?.timezone || catalog.workspaceTimezone || 'Africa/Lagos',
        ...patch,
      },
    }));
  };

  // Recursive immutable list updaters so nested condition & paddy_decision branches work cleanly
  const updateListAtPath = (
    steps: AutomationStep[],
    parentKey: string,
    updater: (list: AutomationStep[]) => AutomationStep[]
  ): AutomationStep[] => {
    if (parentKey === 'root') {
      return updater(steps);
    }
    const [parentId, branchName] = parentKey.split(':');
    return steps.map((s) => {
      if (s.id === parentId && (s.type === 'condition' || s.type === 'paddy_decision')) {
        if (branchName === 'true') {
          return { ...s, trueSteps: updater(s.trueSteps || []) };
        }
        return { ...s, falseSteps: updater(s.falseSteps || []) };
      }
      if (s.type === 'condition' || s.type === 'paddy_decision') {
        return {
          ...s,
          trueSteps: updateListAtPath(s.trueSteps || [], parentKey, updater),
          falseSteps: updateListAtPath(s.falseSteps || [], parentKey, updater),
        };
      }
      return s;
    });
  };

  const addStepTo = (parentKey: string, catalogAction: AutomationCatalogAction) => {
    const newStep = createStepFromCatalog(catalogAction);
    setDefinition((prev) => ({
      ...prev,
      steps: updateListAtPath(prev.steps, parentKey, (list) => [...list, newStep]),
    }));
    setShowStepPaletteFor(null);
  };

  const moveStepIn = (parentKey: string, index: number, delta: -1 | 1) => {
    setDefinition((prev) => ({
      ...prev,
      steps: updateListAtPath(prev.steps, parentKey, (list) => {
        const nextIdx = index + delta;
        if (nextIdx < 0 || nextIdx >= list.length) return list;
        const copy = [...list];
        const [item] = copy.splice(index, 1);
        copy.splice(nextIdx, 0, item);
        return copy;
      }),
    }));
  };

  const removeStepIn = (parentKey: string, stepId: string) => {
    setDefinition((prev) => ({
      ...prev,
      steps: updateListAtPath(prev.steps, parentKey, (list) => list.filter((s) => s.id !== stepId)),
    }));
  };

  const patchStepIn = (parentKey: string, stepId: string, patch: Partial<AutomationStep>) => {
    setDefinition((prev) => ({
      ...prev,
      steps: updateListAtPath(prev.steps, parentKey, (list) =>
        list.map((s) => (s.id === stepId ? ({ ...s, ...patch } as AutomationStep) : s))
      ),
    }));
  };

  const renderStepPalette = (parentKey: string) => {
    const groups: Array<{ title: string; items: AutomationCatalogAction[] }> = [
      { title: 'CRM & Pipeline', items: catalog.actions.filter((a) => a.kind === 'action' && a.requiresIntegration === undefined) },
      { title: 'Communication', items: catalog.actions.filter((a) => a.kind === 'action' && Boolean(a.requiresIntegration)) },
      { title: 'Logic, Timing & Approvals', items: catalog.actions.filter((a) => ['logic', 'timing', 'approval'].includes(a.kind)) },
      { title: 'Paddy AI Steps', items: catalog.actions.filter((a) => a.kind === 'ai') },
    ];

    return (
      <div className="mt-2 rounded-xl border border-[#cfe0d5] bg-[#fbfdfb] p-3.5 space-y-3">
        <div className="flex items-center justify-between">
          <span className="text-xs font-extrabold text-[#15221b]">Choose a step to add</span>
          <button
            type="button"
            onClick={() => setShowStepPaletteFor(null)}
            className="text-[11px] font-semibold text-[#647168] hover:text-[#15221b] cursor-pointer"
          >
            Close
          </button>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {groups.map((grp) => (
            <div key={grp.title} className="space-y-1.5">
              <div className="text-[10px] font-extrabold uppercase tracking-wider text-[#718078]">
                {grp.title}
              </div>
              <div className="space-y-1">
                {grp.items.map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => addStepTo(parentKey, item)}
                    className="w-full text-left px-3 py-2 rounded-lg border border-[#e6ece8] bg-white hover:border-[#16834b] hover:bg-[#f4faf6] transition-colors cursor-pointer"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-[#15221b]">{item.label}</span>
                      {item.requiresIntegration && (
                        <span className="text-[10px] font-semibold text-[#647168]">
                          {item.requiresIntegration === 'resend' ? 'Resend' : 'WhatsApp'}
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-[#718078] leading-snug mt-0.5">{item.description}</div>
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  };

  const renderStepList = (steps: AutomationStep[], parentKey: string, depth = 0) => (
    <div className="space-y-3">
      {steps.length === 0 ? (
        <div className="rounded-lg border border-dashed border-[#d7e2db] bg-[#fafcfa] px-4 py-4 text-xs text-[#718078] text-center">
          No steps in this path yet.
        </div>
      ) : (
        steps.map((step, idx) => (
          <div key={step.id} className="relative">
            <div className="rounded-xl border border-[#e6ece8] bg-white p-4 space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="w-6 h-6 rounded-md bg-[#f0f4f1] text-[#15221b] text-[11px] font-extrabold tabular-nums flex items-center justify-center shrink-0">
                    {idx + 1}
                  </span>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <input
                        type="text"
                        value={step.label}
                        onChange={(e) => patchStepIn(parentKey, step.id, { label: e.target.value })}
                        disabled={!canWrite}
                        className="text-xs font-extrabold text-[#15221b] bg-transparent border-b border-transparent hover:border-[#d5e0d9] focus:border-[#16834b] focus:outline-none py-0.5 min-w-[180px]"
                      />
                      <span className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${stepToneColor(step.type)}`}>
                        {step.type === 'action'
                          ? step.actionKey.replace(/_/g, ' ')
                          : step.type.replace(/_/g, ' ')}
                      </span>
                    </div>
                  </div>
                </div>

                {canWrite && (
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => moveStepIn(parentKey, idx, -1)}
                      disabled={idx === 0}
                      className="p-1.5 rounded-md border border-[#e6ece8] text-[#52635a] hover:bg-[#f4f8f5] disabled:opacity-40 cursor-pointer"
                      title="Move up"
                    >
                      <ArrowUp className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => moveStepIn(parentKey, idx, 1)}
                      disabled={idx === steps.length - 1}
                      className="p-1.5 rounded-md border border-[#e6ece8] text-[#52635a] hover:bg-[#f4f8f5] disabled:opacity-40 cursor-pointer"
                      title="Move down"
                    >
                      <ArrowDown className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => removeStepIn(parentKey, step.id)}
                      className="p-1.5 rounded-md border border-[#f2d6d6] text-[#b34848] hover:bg-[#fff5f5] cursor-pointer"
                      title="Remove step"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>

              {/* Action Config Forms */}
              {step.type === 'action' && renderActionConfig(step, parentKey)}

              {/* Delay Config */}
              {step.type === 'delay' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs pt-1">
                  <div>
                    <label className="block text-[11px] font-bold text-[#52635a] mb-1">Wait Duration</label>
                    <input
                      type="number"
                      min={1}
                      max={365}
                      value={step.durationValue}
                      disabled={!canWrite}
                      onChange={(e) =>
                        patchStepIn(parentKey, step.id, { durationValue: Math.max(1, Number(e.target.value || 1)) })
                      }
                      className="w-full px-3 py-2 rounded-lg border border-[#dce4df] bg-white text-xs tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-[#52635a] mb-1">Unit</label>
                    <select
                      value={step.durationUnit}
                      disabled={!canWrite}
                      onChange={(e) =>
                        patchStepIn(parentKey, step.id, { durationUnit: e.target.value as 'minutes' | 'hours' | 'days' })
                      }
                      className="w-full px-3 py-2 rounded-lg border border-[#dce4df] bg-white text-xs"
                    >
                      <option value="minutes">Minutes</option>
                      <option value="hours">Hours</option>
                      <option value="days">Days</option>
                    </select>
                  </div>
                </div>
              )}

              {/* Human Approval Config */}
              {step.type === 'approval' && (
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs pt-1">
                  <div className="md:col-span-2">
                    <label className="block text-[11px] font-bold text-[#52635a] mb-1">Approval Prompt Title</label>
                    <input
                      type="text"
                      value={step.approvalTitle}
                      disabled={!canWrite}
                      onChange={(e) => patchStepIn(parentKey, step.id, { approvalTitle: e.target.value })}
                      className="w-full px-3 py-2 rounded-lg border border-[#dce4df] bg-white text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-[#52635a] mb-1">Expires (Hours)</label>
                    <input
                      type="number"
                      min={1}
                      max={720}
                      value={step.expiresHours ?? 48}
                      disabled={!canWrite}
                      onChange={(e) =>
                        patchStepIn(parentKey, step.id, { expiresHours: Math.max(1, Number(e.target.value || 48)) })
                      }
                      className="w-full px-3 py-2 rounded-lg border border-[#dce4df] bg-white text-xs tabular-nums"
                    />
                  </div>
                  <div className="md:col-span-3">
                    <label className="block text-[11px] font-bold text-[#52635a] mb-1">Guidance for Reviewer</label>
                    <input
                      type="text"
                      value={step.approvalSummary || ''}
                      disabled={!canWrite}
                      onChange={(e) => patchStepIn(parentKey, step.id, { approvalSummary: e.target.value })}
                      className="w-full px-3 py-2 rounded-lg border border-[#dce4df] bg-white text-xs"
                    />
                  </div>
                </div>
              )}

              {/* Paddy Generate Config */}
              {step.type === 'paddy_generate' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs pt-1">
                  <div>
                    <label className="block text-[11px] font-bold text-[#52635a] mb-1">Output Format</label>
                    <select
                      value={step.outputFormat}
                      disabled={!canWrite}
                      onChange={(e) =>
                        patchStepIn(parentKey, step.id, { outputFormat: e.target.value as any })
                      }
                      className="w-full px-3 py-2 rounded-lg border border-[#dce4df] bg-white text-xs"
                    >
                      <option value="email">Email (Subject + Body)</option>
                      <option value="whatsapp">WhatsApp Message</option>
                      <option value="task_summary">Task Summary</option>
                      <option value="internal_note">Internal Note</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-[#52635a] mb-1">Tone</label>
                    <input
                      type="text"
                      value={step.tone || ''}
                      disabled={!canWrite}
                      onChange={(e) => patchStepIn(parentKey, step.id, { tone: e.target.value })}
                      placeholder="e.g. warm, consultative, clear"
                      className="w-full px-3 py-2 rounded-lg border border-[#dce4df] bg-white text-xs"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-bold text-[#52635a] mb-1">
                      Instruction for Paddy AI (Brand Context automatically grounded)
                    </label>
                    <textarea
                      rows={2}
                      value={step.instruction}
                      disabled={!canWrite}
                      onChange={(e) => patchStepIn(parentKey, step.id, { instruction: e.target.value })}
                      className="w-full px-3 py-2 rounded-lg border border-[#dce4df] bg-white text-xs"
                    />
                    <div className="text-[11px] text-[#52635a] mt-1">
                      Reference output downstream via{' '}
                      <code className="px-1 py-0.5 rounded bg-[#f0f4f1] font-mono text-[10px]">
                        {`{{steps.${step.id}.body}}`}
                      </code>
                    </div>
                  </div>
                </div>
              )}

              {/* Condition Config + Branches */}
              {step.type === 'condition' && renderConditionConfig(step, parentKey, depth)}

              {/* Paddy Decision Config + Branches */}
              {step.type === 'paddy_decision' && renderPaddyDecisionConfig(step, parentKey, depth)}
            </div>
          </div>
        ))
      )}

      {canWrite && depth < 2 && (
        <div>
          <button
            type="button"
            onClick={() => setShowStepPaletteFor(showStepPaletteFor === parentKey ? null : parentKey)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-dashed border-[#b9ccc0] bg-[#f8fbf9] hover:bg-[#eaf5ee] text-xs font-bold text-[#17683c] cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            {parentKey === 'root' ? 'Add Workflow Step' : 'Add Step to Branch'}
          </button>
          {showStepPaletteFor === parentKey && renderStepPalette(parentKey)}
        </div>
      )}
    </div>
  );

  const renderConditionConfig = (step: AutomationConditionStep, parentKey: string, depth: number) => (
    <div className="space-y-3 pt-1 text-xs">
      <div className="flex items-center gap-2">
        <span className="text-[11px] font-bold text-[#52635a]">Match</span>
        <select
          value={step.matchMode}
          disabled={!canWrite}
          onChange={(e) => patchStepIn(parentKey, step.id, { matchMode: e.target.value as 'all' | 'any' })}
          className="px-2.5 py-1 rounded-md border border-[#dce4df] bg-white text-xs font-semibold"
        >
          <option value="all">ALL conditions</option>
          <option value="any">ANY condition</option>
        </select>
      </div>

      <div className="space-y-2">
        {(step.rules || []).map((rule, rIdx) => (
          <div key={rIdx} className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
            <input
              type="text"
              value={rule.field}
              disabled={!canWrite}
              placeholder="e.g. estimatedValueNaira or leadSource"
              onChange={(e) => {
                const next = [...step.rules];
                next[rIdx] = { ...rule, field: e.target.value };
                patchStepIn(parentKey, step.id, { rules: next });
              }}
              className="sm:col-span-4 px-2.5 py-1.5 rounded-lg border border-[#dce4df] bg-white text-xs"
            />
            <select
              value={rule.operator}
              disabled={!canWrite}
              onChange={(e) => {
                const next = [...step.rules];
                next[rIdx] = { ...rule, operator: e.target.value as AutomationConditionOperator };
                patchStepIn(parentKey, step.id, { rules: next });
              }}
              className="sm:col-span-3 px-2.5 py-1.5 rounded-lg border border-[#dce4df] bg-white text-xs"
            >
              {CONDITION_OPERATORS.map((op) => (
                <option key={op.value} value={op.value}>
                  {op.label}
                </option>
              ))}
            </select>
            <input
              type="text"
              value={Array.isArray(rule.value) ? rule.value.join(', ') : String(rule.value ?? '')}
              disabled={!canWrite || rule.operator === 'exists' || rule.operator === 'not_exists'}
              placeholder="Value"
              onChange={(e) => {
                const next = [...step.rules];
                next[rIdx] = { ...rule, value: e.target.value };
                patchStepIn(parentKey, step.id, { rules: next });
              }}
              className="sm:col-span-4 px-2.5 py-1.5 rounded-lg border border-[#dce4df] bg-white text-xs"
            />
            {canWrite && (
              <button
                type="button"
                onClick={() => {
                  const next = step.rules.filter((_, i) => i !== rIdx);
                  patchStepIn(parentKey, step.id, {
                    rules: next.length > 0 ? next : [{ field: 'stageName', operator: 'equals', value: 'Qualified' }],
                  });
                }}
                className="sm:col-span-1 text-[#b34848] hover:text-[#8c2d2d] text-xs font-bold cursor-pointer"
              >
                ✕
              </button>
            )}
          </div>
        ))}
        {canWrite && (
          <button
            type="button"
            onClick={() =>
              patchStepIn(parentKey, step.id, {
                rules: [...step.rules, { field: 'leadSource', operator: 'equals', value: 'Meta Ads' }],
              })
            }
            className="text-[11px] font-bold text-[#16834b] hover:underline cursor-pointer"
          >
            + Add condition rule
          </button>
        )}
      </div>

      {depth < 2 && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 pt-2 border-t border-[#edf1ee]">
          <div className="rounded-lg border border-[#d6e6dc] bg-[#f8fbf9] p-3 space-y-2">
            <div className="text-[11px] font-extrabold text-[#16834b] flex items-center gap-1.5">
              <GitBranch className="w-3.5 h-3.5" />
              IF TRUE PATH
            </div>
            {renderStepList(step.trueSteps || [], `${step.id}:true`, depth + 1)}
          </div>
          <div className="rounded-lg border border-[#e6ece8] bg-[#fafbfa] p-3 space-y-2">
            <div className="text-[11px] font-extrabold text-[#52635a] flex items-center gap-1.5">
              <GitBranch className="w-3.5 h-3.5" />
              ELSE / FALSE PATH
            </div>
            {renderStepList(step.falseSteps || [], `${step.id}:false`, depth + 1)}
          </div>
        </div>
      )}
    </div>
  );

  const renderPaddyDecisionConfig = (step: AutomationPaddyDecisionStep, parentKey: string, depth: number) => (
    <div className="space-y-3 pt-1 text-xs">
      <div>
        <label className="block text-[11px] font-bold text-[#52635a] mb-1">Decision Prompt for Paddy AI</label>
        <textarea
          rows={2}
          value={step.instruction}
          disabled={!canWrite}
          onChange={(e) => patchStepIn(parentKey, step.id, { instruction: e.target.value })}
          className="w-full px-3 py-2 rounded-lg border border-[#dce4df] bg-white text-xs"
        />
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label className="block text-[11px] font-bold text-[#52635a] mb-1">
            Allowed Decisions (comma-separated)
          </label>
          <input
            type="text"
            value={(step.allowedDecisions || []).join(', ')}
            disabled={!canWrite}
            onChange={(e) =>
              patchStepIn(parentKey, step.id, {
                allowedDecisions: e.target.value
                  .split(',')
                  .map((x) => x.trim())
                  .filter(Boolean),
              })
            }
            className="w-full px-3 py-2 rounded-lg border border-[#dce4df] bg-white text-xs"
          />
        </div>
        <div>
          <label className="block text-[11px] font-bold text-[#52635a] mb-1">
            Decision Value Triggering Primary Branch
          </label>
          <input
            type="text"
            value={step.trueDecisionValue || step.allowedDecisions?.[0] || ''}
            disabled={!canWrite}
            onChange={(e) => patchStepIn(parentKey, step.id, { trueDecisionValue: e.target.value })}
            className="w-full px-3 py-2 rounded-lg border border-[#dce4df] bg-white text-xs"
          />
        </div>
      </div>

      {depth < 2 && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 pt-2 border-t border-[#edf1ee]">
          <div className="rounded-lg border border-[#d6e6dc] bg-[#f8fbf9] p-3 space-y-2">
            <div className="text-[11px] font-extrabold text-[#16834b]">
              WHEN DECISION = "{step.trueDecisionValue || step.allowedDecisions?.[0]}"
            </div>
            {renderStepList(step.trueSteps || [], `${step.id}:true`, depth + 1)}
          </div>
          <div className="rounded-lg border border-[#e6ece8] bg-[#fafbfa] p-3 space-y-2">
            <div className="text-[11px] font-extrabold text-[#52635a]">OTHER DECISIONS PATH</div>
            {renderStepList(step.falseSteps || [], `${step.id}:false`, depth + 1)}
          </div>
        </div>
      )}
    </div>
  );

  const renderActionConfig = (step: AutomationActionStep, parentKey: string) => {
    const cfg = step.config || {};
    const updateCfg = (patch: Record<string, any>) =>
      patchStepIn(parentKey, step.id, { config: { ...cfg, ...patch } });

    if (step.actionKey === 'create_task') {
      return (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs pt-1">
          <div className="sm:col-span-2">
            <label className="block text-[11px] font-bold text-[#52635a] mb-1">Task Title</label>
            <input
              type="text"
              value={cfg.title || ''}
              disabled={!canWrite}
              onChange={(e) => updateCfg({ title: e.target.value })}
              className="w-full px-3 py-2 rounded-lg border border-[#dce4df] bg-white text-xs"
            />
          </div>
          <div>
            <label className="block text-[11px] font-bold text-[#52635a] mb-1">Priority</label>
            <select
              value={cfg.priority || 'high'}
              disabled={!canWrite}
              onChange={(e) => updateCfg({ priority: e.target.value })}
              className="w-full px-3 py-2 rounded-lg border border-[#dce4df] bg-white text-xs"
            >
              <option value="low">Low</option>
              <option value="medium">Medium</option>
              <option value="high">High</option>
              <option value="urgent">Urgent</option>
            </select>
          </div>
          <div className="sm:col-span-2">
            <label className="block text-[11px] font-bold text-[#52635a] mb-1">Task Description</label>
            <input
              type="text"
              value={cfg.description || ''}
              disabled={!canWrite}
              onChange={(e) => updateCfg({ description: e.target.value })}
              className="w-full px-3 py-2 rounded-lg border border-[#dce4df] bg-white text-xs"
            />
          </div>
          <div>
            <label className="block text-[11px] font-bold text-[#52635a] mb-1">Due In (Hours)</label>
            <input
              type="number"
              min={1}
              value={cfg.dueHours ?? 24}
              disabled={!canWrite}
              onChange={(e) => updateCfg({ dueHours: Math.max(1, Number(e.target.value || 24)) })}
              className="w-full px-3 py-2 rounded-lg border border-[#dce4df] bg-white text-xs tabular-nums"
            />
          </div>
        </div>
      );
    }

    if (step.actionKey === 'update_opportunity_stage') {
      return (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs pt-1">
          <div>
            <label className="block text-[11px] font-bold text-[#52635a] mb-1">Target Pipeline Stage</label>
            <select
              value={cfg.stageName || 'Contacted'}
              disabled={!canWrite}
              onChange={(e) => updateCfg({ stageName: e.target.value })}
              className="w-full px-3 py-2 rounded-lg border border-[#dce4df] bg-white text-xs"
            >
              {PIPELINE_STAGES.map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-bold text-[#52635a] mb-1">Next Action Note</label>
            <input
              type="text"
              value={cfg.nextAction || ''}
              disabled={!canWrite}
              onChange={(e) => updateCfg({ nextAction: e.target.value })}
              className="w-full px-3 py-2 rounded-lg border border-[#dce4df] bg-white text-xs"
            />
          </div>
        </div>
      );
    }

    if (step.actionKey === 'assign_owner') {
      const assignmentMode = cfg.assignmentMode === 'round_robin' ? 'round_robin' : 'specific_user';
      return (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs pt-1">
          <div>
            <label className="block text-[11px] font-bold text-[#52635a] mb-1">Assignment strategy</label>
            <select
              value={assignmentMode}
              disabled={!canWrite}
              onChange={(e) => updateCfg(e.target.value === 'round_robin' ? { assignmentMode: 'round_robin', assigneeUserId: '' } : { assignmentMode: 'specific_user' })}
              className="w-full px-3 py-2 rounded-lg border border-[#dce4df] bg-white text-xs"
            >
              <option value="specific_user">Choose a specific member</option>
              <option value="round_robin">Balanced round-robin</option>
            </select>
          </div>
          {assignmentMode === 'specific_user' ? (
            <div>
              <label className="block text-[11px] font-bold text-[#52635a] mb-1">Assign To Workspace Member</label>
              <select
                value={cfg.assigneeUserId || ''}
                disabled={!canWrite}
                onChange={(e) => updateCfg({ assigneeUserId: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-[#dce4df] bg-white text-xs"
              >
                <option value="">Select workspace member...</option>
                {catalog.teamMembers.map((m) => (
                  <option key={m.userId} value={m.userId}>
                    {m.fullName} ({m.roleKey})
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <p className="text-[11px] text-[#647168] self-end">The workflow selects an active workspace member with the lowest current opportunity assignment count.</p>
          )}
        </div>
      );
    }

    if (step.actionKey === 'update_contact') {
      return (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs pt-1">
          <div>
            <label className="block text-[11px] font-bold text-[#52635a] mb-1">Append Note to Contact</label>
            <input
              type="text"
              value={cfg.appendNote || ''}
              disabled={!canWrite}
              onChange={(e) => updateCfg({ appendNote: e.target.value })}
              className="w-full px-3 py-2 rounded-lg border border-[#dce4df] bg-white text-xs"
            />
          </div>
          <div>
            <label className="block text-[11px] font-bold text-[#52635a] mb-1">Update Lead Source (optional)</label>
            <input
              type="text"
              value={cfg.leadSource || ''}
              disabled={!canWrite}
              onChange={(e) => updateCfg({ leadSource: e.target.value })}
              className="w-full px-3 py-2 rounded-lg border border-[#dce4df] bg-white text-xs"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="block text-[11px] font-bold text-[#52635a] mb-1">Add Tag (optional)</label>
            <input
              type="text"
              value={cfg.addTag || ''}
              disabled={!canWrite}
              onChange={(e) => updateCfg({ addTag: e.target.value })}
              placeholder="e.g. sales-ready"
              className="w-full px-3 py-2 rounded-lg border border-[#dce4df] bg-white text-xs"
            />
            <p className="text-[10px] text-[#718078] mt-1">Adding a new tag emits the Contact Tagged trigger for this workspace.</p>
          </div>
        </div>
      );
    }

    if (step.actionKey === 'log_crm_activity') {
      return (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs pt-1">
          <div>
            <label className="block text-[11px] font-bold text-[#52635a] mb-1">Activity Type</label>
            <select
              value={cfg.activityType || 'note'}
              disabled={!canWrite}
              onChange={(e) => updateCfg({ activityType: e.target.value })}
              className="w-full px-3 py-2 rounded-lg border border-[#dce4df] bg-white text-xs"
            >
              <option value="note">Note</option>
              <option value="email">Email</option>
              <option value="whatsapp">WhatsApp</option>
              <option value="call">Call</option>
            </select>
          </div>
          <div className="sm:col-span-2">
            <label className="block text-[11px] font-bold text-[#52635a] mb-1">Title</label>
            <input
              type="text"
              value={cfg.title || ''}
              disabled={!canWrite}
              onChange={(e) => updateCfg({ title: e.target.value })}
              className="w-full px-3 py-2 rounded-lg border border-[#dce4df] bg-white text-xs"
            />
          </div>
          <div className="sm:col-span-3">
            <label className="block text-[11px] font-bold text-[#52635a] mb-1">Details</label>
            <input
              type="text"
              value={cfg.details || ''}
              disabled={!canWrite}
              onChange={(e) => updateCfg({ details: e.target.value })}
              className="w-full px-3 py-2 rounded-lg border border-[#dce4df] bg-white text-xs"
            />
          </div>
        </div>
      );
    }

    if (step.actionKey === 'notify_team') {
      return (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs pt-1">
          <div className="sm:col-span-2">
            <label className="block text-[11px] font-bold text-[#52635a] mb-1">Notification Title</label>
            <input
              type="text"
              value={cfg.title || ''}
              disabled={!canWrite}
              onChange={(e) => updateCfg({ title: e.target.value })}
              className="w-full px-3 py-2 rounded-lg border border-[#dce4df] bg-white text-xs"
            />
          </div>
          <div>
            <label className="block text-[11px] font-bold text-[#52635a] mb-1">Recipients</label>
            <select
              value={cfg.recipientMode || 'admins'}
              disabled={!canWrite}
              onChange={(e) => updateCfg({ recipientMode: e.target.value })}
              className="w-full px-3 py-2 rounded-lg border border-[#dce4df] bg-white text-xs"
            >
              <option value="admins">Workspace Owners & Admins</option>
              <option value="owner">Assigned Contact/Deal Owner</option>
              <option value="all">All Active Team Members</option>
            </select>
          </div>
          <div className="sm:col-span-3">
            <label className="block text-[11px] font-bold text-[#52635a] mb-1">Message</label>
            <input
              type="text"
              value={cfg.body || ''}
              disabled={!canWrite}
              onChange={(e) => updateCfg({ body: e.target.value })}
              className="w-full px-3 py-2 rounded-lg border border-[#dce4df] bg-white text-xs"
            />
          </div>
        </div>
      );
    }

    if (step.actionKey === 'send_email') {
      return (
        <div className="space-y-3 text-xs pt-1">
          {!catalog.integrations.resend.connected && (
            <div className="rounded-lg border border-[#f2dfc0] bg-[#fffaf0] px-3 py-2 text-[11px] text-[#8a5713]">
              Central Resend sender profile or verified sending domain is not yet configured for this workspace.
            </div>
          )}
          {paddyGenerateSteps.length > 0 && (
            <div>
              <label className="block text-[11px] font-bold text-[#52635a] mb-1">
                Optional: Use Paddy AI Drafted Content From Step
              </label>
              <select
                value={cfg.usePaddyDraftFromStepId || ''}
                disabled={!canWrite}
                onChange={(e) => updateCfg({ usePaddyDraftFromStepId: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-[#dce4df] bg-white text-xs"
              >
                <option value="">Use custom subject & body below</option>
                {paddyGenerateSteps.map((pg) => (
                  <option key={pg.id} value={pg.id}>
                    {pg.label} ({pg.id})
                  </option>
                ))}
              </select>
            </div>
          )}
          <div>
            <label className="block text-[11px] font-bold text-[#52635a] mb-1">Email Subject</label>
            <input
              type="text"
              value={cfg.subject || ''}
              disabled={!canWrite}
              onChange={(e) => updateCfg({ subject: e.target.value })}
              className="w-full px-3 py-2 rounded-lg border border-[#dce4df] bg-white text-xs"
            />
          </div>
          <div>
            <label className="block text-[11px] font-bold text-[#52635a] mb-1">
              Email Content (supports tokens like {'{{trigger.firstName}}'})
            </label>
            <textarea
              rows={3}
              value={cfg.bodyHtml || ''}
              disabled={!canWrite}
              onChange={(e) => updateCfg({ bodyHtml: e.target.value })}
              className="w-full px-3 py-2 rounded-lg border border-[#dce4df] bg-white text-xs font-mono"
            />
          </div>
        </div>
      );
    }

    if (step.actionKey === 'send_whatsapp') {
      return (
        <div className="space-y-3 text-xs pt-1">
          {!catalog.integrations.whatsapp_business.connected && (
            <div className="rounded-lg border border-[#f2dfc0] bg-[#fffaf0] px-3 py-2 text-[11px] text-[#8a5713]">
              WhatsApp Business is not connected yet. Connect it in Integrations before activating live sends.
            </div>
          )}
          {paddyGenerateSteps.length > 0 && (
            <div>
              <label className="block text-[11px] font-bold text-[#52635a] mb-1">
                Optional: Use Paddy AI Drafted Message From Step
              </label>
              <select
                value={cfg.usePaddyDraftFromStepId || ''}
                disabled={!canWrite}
                onChange={(e) => updateCfg({ usePaddyDraftFromStepId: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-[#dce4df] bg-white text-xs"
              >
                <option value="">Use custom WhatsApp text below</option>
                {paddyGenerateSteps.map((pg) => (
                  <option key={pg.id} value={pg.id}>
                    {pg.label} ({pg.id})
                  </option>
                ))}
              </select>
            </div>
          )}
          <div>
            <label className="block text-[11px] font-bold text-[#52635a] mb-1">
              WhatsApp Message (enforces opt-in & 24h customer window)
            </label>
            <textarea
              rows={3}
              value={cfg.body || ''}
              disabled={!canWrite}
              onChange={(e) => updateCfg({ body: e.target.value })}
              className="w-full px-3 py-2 rounded-lg border border-[#dce4df] bg-white text-xs"
            />
          </div>
        </div>
      );
    }

    return null;
  };

  return (
    <div className="space-y-5">
      {/* Top Sticky Action Header */}
      <div className="bg-white border border-[#e6ece8] rounded-[13px] px-5 py-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onBack}
            className="w-9 h-9 rounded-lg border border-[#e6ece8] bg-[#f8faf8] hover:bg-[#eef4f0] flex items-center justify-center text-[#15221b] cursor-pointer shrink-0"
            title="Back to Automation Centre"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-[11px] text-[#718078]">
              <span className="font-bold uppercase tracking-wider text-[#16834b]">Workflow Designer</span>
              <span>·</span>
              <span className="tabular-nums">
                {initialWorkflow ? `v${initialWorkflow.version}` : 'New Draft'}
              </span>
              <span>·</span>
              <span>{sourceType === 'paddy_copilot' ? 'Paddy AI Copilot Draft' : sourceType === 'template' ? 'Template' : 'Manual'}</span>
            </div>
            <h2 className="text-lg font-extrabold text-[#15221b] truncate m-0">{name || 'Untitled Workflow'}</h2>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canUseAi && canWrite && (
            <button
              type="button"
              onClick={() => setShowPaddyCopilot((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border text-xs font-bold cursor-pointer ${
                showPaddyCopilot
                  ? 'border-[#16834b] bg-[#eaf5ee] text-[#17683c]'
                  : 'border-[#dce4df] bg-white hover:bg-[#f4f8f5] text-[#15221b]'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5 text-[#16834b]" />
              Paddy AI Copilot
            </button>
          )}
          {canWrite && (
            <>
              <button
                type="button"
                onClick={handleDryRunTest}
                disabled={saving || testing}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#dce4df] bg-white hover:bg-[#f4f8f5] text-[#15221b] text-xs font-bold cursor-pointer disabled:opacity-60"
              >
                <Play className="w-3.5 h-3.5 text-[#16834b]" />
                {testing ? 'Testing...' : 'Dry-Run Test'}
              </button>
              <button
                type="button"
                onClick={handleSaveDraft}
                disabled={saving}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#dce4df] bg-white hover:bg-[#f4f8f5] text-[#15221b] text-xs font-bold cursor-pointer disabled:opacity-60"
              >
                <Save className="w-3.5 h-3.5" />
                {saving ? 'Saving...' : 'Save Draft'}
              </button>
              <button
                type="button"
                onClick={handleActivate}
                disabled={saving || activating}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#16834b] hover:bg-[#116d3e] text-white text-xs font-bold cursor-pointer disabled:opacity-60"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                {activating ? 'Activating...' : 'Activate Workflow'}
              </button>
            </>
          )}
        </div>
      </div>

      {/* Paddy AI Workflow Copilot Panel */}
      {showPaddyCopilot && canUseAi && (
        <div className="bg-white border border-[#cfe5d8] rounded-[13px] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-lg bg-[#eaf5ee] text-[#16834b] flex items-center justify-center">
                <Bot className="w-4 h-4" />
              </div>
              <div>
                <h3 className="text-sm font-extrabold text-[#15221b] m-0">Build Workflow with Paddy AI</h3>
                <p className="text-xs text-[#52635a] m-0">
                  Describe the sales or follow-up process in plain English. Paddy builds a validated workflow draft for you to inspect, test, and activate.
                </p>
              </div>
            </div>
            <StatusLabel label="Brand Context Grounded" tone="success" />
          </div>

          <textarea
            rows={3}
            value={paddyInstruction}
            onChange={(e) => setPaddyInstruction(e.target.value)}
            placeholder="e.g. When a new Meta lead comes in above 150,000 Naira, have Paddy write a personalised welcome email, send it immediately, wait 2 days, then create a follow-up call task for sales."
            className="w-full px-3.5 py-2.5 rounded-lg border border-[#d6e2db] bg-[#fbfdfb] text-xs text-[#15221b] focus:outline-none focus:border-[#16834b]"
          />

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[#52635a]">
              <span>Examples:</span>
              <button
                type="button"
                onClick={() =>
                  setPaddyInstruction(
                    'When a new lead is created, wait 2 hours, send a branded welcome email, and create a follow-up call task.'
                  )
                }
                className="underline hover:text-[#16834b] cursor-pointer"
              >
                New lead welcome + task
              </button>
              <span>·</span>
              <button
                type="button"
                onClick={() =>
                  setPaddyInstruction(
                    'When an opportunity moves to Proposal Sent, ask for manager approval then send a WhatsApp check-in.'
                  )
                }
                className="underline hover:text-[#16834b] cursor-pointer"
              >
                Approval-gated proposal check-in
              </button>
            </div>

            <button
              type="button"
              onClick={() => handlePaddyDraft()}
              disabled={paddyDrafting}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#16834b] hover:bg-[#116d3e] text-white text-xs font-bold cursor-pointer disabled:opacity-60"
            >
              <Sparkles className="w-3.5 h-3.5" />
              {paddyDrafting ? 'Paddy is drafting...' : 'Generate Draft with Paddy'}
            </button>
          </div>

          {paddyDraftResult && (
            <div className="rounded-lg border border-[#dce8e0] bg-[#f6faf7] p-3.5 space-y-2.5 text-xs">
              <div className="font-bold text-[#17683c]">{paddyDraftResult.summary}</div>

              {paddyDraftResult.warnings.length > 0 && (
                <div className="text-[11px] text-[#8a5713] space-y-0.5">
                  {paddyDraftResult.warnings.map((w, i) => (
                    <div key={i}>• {w}</div>
                  ))}
                </div>
              )}

              {paddyDraftResult.status === 'needs_clarification' && paddyDraftResult.clarifyingQuestions.length > 0 && (
                <div className="space-y-2 pt-2 border-t border-[#dfece3]">
                  <div className="text-[11px] font-bold text-[#15221b]">
                    Paddy has quick clarifying questions to refine this draft:
                  </div>
                  {paddyDraftResult.clarifyingQuestions.map((q, i) => (
                    <div key={i} className="space-y-1">
                      <label className="block text-[11px] text-[#33453a]">{q}</label>
                      <input
                        type="text"
                        value={clarifyingAnswers[q] || ''}
                        onChange={(e) => setClarifyingAnswers((prev) => ({ ...prev, [q]: e.target.value }))}
                        placeholder="Your preference..."
                        className="w-full px-3 py-1.5 rounded-lg border border-[#dce4df] bg-white text-xs"
                      />
                    </div>
                  ))}
                  <button
                    type="button"
                    onClick={() => handlePaddyDraft(clarifyingAnswers)}
                    disabled={paddyDrafting}
                    className="px-3 py-1.5 rounded-lg bg-[#15221b] text-white text-[11px] font-bold cursor-pointer"
                  >
                    Refine Draft with Answers
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Safety & Integration Readiness Warnings */}
      {missingIntegrationWarnings.length > 0 && (
        <div className="rounded-xl border border-[#f2dfc0] bg-[#fffaf0] px-4 py-3 text-xs text-[#8a5713] flex items-start gap-2.5">
          <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
          <div className="space-y-0.5">
            <div className="font-bold">Integration Check</div>
            {missingIntegrationWarnings.map((w, i) => (
              <div key={i}>{w}</div>
            ))}
          </div>
        </div>
      )}

      {/* Dry-Run Immediate Preview */}
      {dryRunResult && (
        <div className="rounded-xl border border-[#cfe5d8] bg-[#f4faf6] p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div>
            <div className="font-extrabold text-[#17683c]">
              Dry-Run Simulation: {dryRunResult.status} ({dryRunResult.steps?.length || 0} steps traced · no real external messages sent)
            </div>
            <div className="text-[11px] text-[#4a5c52] mt-0.5">
              Duration: <span className="font-mono">{dryRunResult.durationMs ?? 0}ms</span>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onInspectExecution(dryRunResult.id)}
            className="px-3.5 py-1.5 rounded-lg bg-white border border-[#cfe5d8] hover:bg-[#eaf5ee] text-[#17683c] font-bold cursor-pointer"
          >
            Inspect Full Trace
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* Left: Metadata & Trigger Settings */}
        <div className="xl:col-span-4 space-y-4">
          <div className="bg-white border border-[#e6ece8] rounded-[13px] p-4 space-y-3 text-xs">
            <div className="text-[11px] font-extrabold uppercase tracking-wider text-[#718078]">
              Workflow Settings
            </div>
            <div>
              <label className="block text-[11px] font-bold text-[#52635a] mb-1">Name</label>
              <input
                type="text"
                value={name}
                disabled={!canWrite}
                onChange={(e) => setName(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-[#dce4df] bg-white text-xs font-semibold text-[#15221b]"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-[#52635a] mb-1">Category</label>
              <select
                value={category}
                disabled={!canWrite}
                onChange={(e) => setCategory(e.target.value as any)}
                className="w-full px-3 py-2 rounded-lg border border-[#dce4df] bg-white text-xs"
              >
                <option value="lead_management">Lead Management</option>
                <option value="marketing">Marketing & Nurturing</option>
                <option value="client_operations">Client Operations</option>
                <option value="finance">Finance & Approvals</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-bold text-[#52635a] mb-1">Description</label>
              <textarea
                rows={2}
                value={description}
                disabled={!canWrite}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Briefly describe what this automation handles..."
                className="w-full px-3 py-2 rounded-lg border border-[#dce4df] bg-white text-xs"
              />
            </div>
          </div>

          <div className="bg-white border border-[#e6ece8] rounded-[13px] p-4 space-y-3 text-xs">
            <div className="flex items-center gap-2 text-[11px] font-extrabold uppercase tracking-wider text-[#16834b]">
              <Zap className="w-3.5 h-3.5" />
              When This Happens (Trigger)
            </div>
            <select
              value={definition.triggerEvent}
              disabled={!canWrite}
              onChange={(e) =>
                setDefinition((prev) => ({
                  ...prev,
                  triggerEvent: e.target.value,
                  scheduleConfig:
                    e.target.value === 'schedule.recurring'
                      ? prev.scheduleConfig || {
                          scheduleType: 'weekly',
                          dayOfWeek: 1,
                          timeOfDay: '09:00',
                          timezone: catalog.workspaceTimezone || 'Africa/Lagos',
                        }
                      : null,
                }))
              }
              className="w-full px-3 py-2 rounded-lg border border-[#dce4df] bg-white text-xs font-semibold text-[#15221b]"
            >
              {catalog.triggers.map((t) => (
                <option key={t.key} value={t.key}>
                  {t.label} ({t.key})
                </option>
              ))}
            </select>
            {selectedTrigger && (
              <p className="text-[11px] text-[#718078] m-0 leading-relaxed">{selectedTrigger.description}</p>
            )}

            {/* Recurring Schedule Configurator */}
            {definition.triggerEvent === 'schedule.recurring' && (
              <div className="rounded-lg border border-[#dce4df] bg-[#f8faf8] p-3 space-y-2.5">
                <div className="text-[11px] font-bold text-[#15221b] flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-[#16834b]" />
                  Recurring Schedule
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[10px] font-bold text-[#52635a] mb-1">Cadence</label>
                    <select
                      value={definition.scheduleConfig?.scheduleType || 'weekly'}
                      disabled={!canWrite}
                      onChange={(e) => updateScheduleConfig({ scheduleType: e.target.value as any })}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-[#dce4df] bg-white text-xs"
                    >
                      <option value="interval">Every N Minutes</option>
                      <option value="daily">Daily</option>
                      <option value="weekly">Weekly</option>
                      <option value="monthly">Monthly</option>
                    </select>
                  </div>
                  {definition.scheduleConfig?.scheduleType === 'interval' ? (
                    <div>
                      <label className="block text-[10px] font-bold text-[#52635a] mb-1">Minutes</label>
                      <input
                        type="number"
                        min={15}
                        value={definition.scheduleConfig?.intervalMinutes || 60}
                        onChange={(e) =>
                          updateScheduleConfig({ intervalMinutes: Math.max(15, Number(e.target.value || 60)) })
                        }
                        className="w-full px-2.5 py-1.5 rounded-lg border border-[#dce4df] bg-white text-xs tabular-nums"
                      />
                    </div>
                  ) : (
                    <div>
                      <label className="block text-[10px] font-bold text-[#52635a] mb-1">Time (HH:MM)</label>
                      <input
                        type="time"
                        value={definition.scheduleConfig?.timeOfDay || '09:00'}
                        onChange={(e) => updateScheduleConfig({ timeOfDay: e.target.value })}
                        className="w-full px-2.5 py-1.5 rounded-lg border border-[#dce4df] bg-white text-xs tabular-nums"
                      />
                    </div>
                  )}
                </div>
                {definition.scheduleConfig?.scheduleType === 'weekly' && (
                  <div>
                    <label className="block text-[10px] font-bold text-[#52635a] mb-1">Day of Week</label>
                    <select
                      value={definition.scheduleConfig?.dayOfWeek ?? 1}
                      onChange={(e) => updateScheduleConfig({ dayOfWeek: Number(e.target.value) })}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-[#dce4df] bg-white text-xs"
                    >
                      {['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'].map((d, i) => (
                        <option key={d} value={i}>
                          {d}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
                <div className="text-[10px] text-[#718078]">
                  Timezone: {definition.scheduleConfig?.timezone || catalog.workspaceTimezone}
                </div>
              </div>
            )}

            {/* Trigger Filters */}
            <div className="pt-2 border-t border-[#edf1ee] space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold text-[#52635a]">
                  Optional Trigger Filters ({(definition.triggerFilters || []).length})
                </span>
                {canWrite && (
                  <button
                    type="button"
                    onClick={() =>
                      updateTriggerFilters([
                        ...(definition.triggerFilters || []),
                        { field: 'leadSource', operator: 'equals', value: 'Meta Ads' },
                      ])
                    }
                    className="text-[11px] font-bold text-[#16834b] hover:underline cursor-pointer"
                  >
                    + Add filter
                  </button>
                )}
              </div>
              {(definition.triggerFilters || []).map((f, idx) => (
                <div key={idx} className="space-y-1.5 rounded-lg border border-[#edf1ee] bg-[#fafbfa] p-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <input
                      type="text"
                      value={f.field}
                      disabled={!canWrite}
                      placeholder="field (e.g. stageName)"
                      onChange={(e) => {
                        const next = [...(definition.triggerFilters || [])];
                        next[idx] = { ...f, field: e.target.value };
                        updateTriggerFilters(next);
                      }}
                      className="flex-1 px-2 py-1 rounded border border-[#dce4df] bg-white text-[11px]"
                    />
                    {canWrite && (
                      <button
                        type="button"
                        onClick={() =>
                          updateTriggerFilters((definition.triggerFilters || []).filter((_, i) => i !== idx))
                        }
                        className="text-[11px] font-bold text-[#b34848] cursor-pointer"
                      >
                        ✕
                      </button>
                    )}
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    <select
                      value={f.operator}
                      disabled={!canWrite}
                      onChange={(e) => {
                        const next = [...(definition.triggerFilters || [])];
                        next[idx] = { ...f, operator: e.target.value as AutomationConditionOperator };
                        updateTriggerFilters(next);
                      }}
                      className="px-2 py-1 rounded border border-[#dce4df] bg-white text-[11px]"
                    >
                      {CONDITION_OPERATORS.map((op) => (
                        <option key={op.value} value={op.value}>
                          {op.label}
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      value={Array.isArray(f.value) ? f.value.join(', ') : String(f.value ?? '')}
                      disabled={!canWrite}
                      placeholder="value"
                      onChange={(e) => {
                        const next = [...(definition.triggerFilters || [])];
                        next[idx] = { ...f, value: e.target.value };
                        updateTriggerFilters(next);
                      }}
                      className="px-2 py-1 rounded border border-[#dce4df] bg-white text-[11px]"
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>

          {selectedTrigger && (
            <div className="bg-white border border-[#e6ece8] rounded-[13px] p-4 space-y-2 text-xs">
              <div className="text-[11px] font-extrabold uppercase tracking-wider text-[#718078]">
                Available Trigger Tokens
              </div>
              <div className="flex flex-wrap gap-1.5">
                {selectedTrigger.sampleFields.map((field) => (
                  <code
                    key={field}
                    className="px-2 py-0.5 rounded bg-[#f4f7f5] border border-[#e6ece8] font-mono text-[10px] text-[#33453a]"
                  >
                    {`{{trigger.${field}}}`}
                  </code>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Right: Connected Visual Step Flow */}
        <div className="xl:col-span-8 space-y-3">
          <div className="bg-white border border-[#e6ece8] rounded-[13px] p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-[#edf1ee] pb-3">
              <div className="flex items-center gap-2">
                <Layers className="w-4 h-4 text-[#16834b]" />
                <h3 className="text-sm font-extrabold text-[#15221b] m-0">
                  Execution Flow ({definition.steps.length} top-level {definition.steps.length === 1 ? 'step' : 'steps'})
                </h3>
              </div>
              <span className="text-[11px] text-[#718078]">
                Trigger: <strong className="text-[#15221b]">{selectedTrigger?.label || definition.triggerEvent}</strong>
              </span>
            </div>

            {renderStepList(definition.steps, 'root', 0)}
          </div>
        </div>
      </div>
    </div>
  );
};
