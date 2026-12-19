import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  FlaskConical,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { apiRequest } from '../../services/apiClient';
import type {
  AutomationDefinition,
  AutomationExecutionRecord,
  AutomationStep,
  AutomationTemplateConfigurableField,
  AutomationTemplateItem,
  AutomationWorkflowRecord,
} from '../../types/dspSmart';

interface AutomationSetupModalProps {
  open: boolean;
  template: AutomationTemplateItem | null;
  triggerLabels: Map<string, string>;
  workspaceTimezone: string;
  integrations: {
    resend: { connected: boolean; label: string | null };
    whatsapp_business: { connected: boolean; label: string | null };
    meta_social: { connected: boolean; label: string | null };
  };
  subscriptionAllowed: boolean;
  subscriptionReason?: string | null;
  canWrite: boolean;
  onClose: () => void;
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

type SetupStep = 'overview' | 'configure' | 'test';

function formatIntegrationName(key: string): string {
  if (key === 'resend') return 'Email Sender (Resend)';
  if (key === 'whatsapp_business') return 'WhatsApp Business';
  if (key === 'meta_social') return 'Meta Social';
  return key.replace(/_/g, ' ');
}

function flattenStepsForPreview(steps: AutomationStep[], depth = 0): Array<{ step: AutomationStep; depth: number; branch?: string }> {
  const out: Array<{ step: AutomationStep; depth: number; branch?: string }> = [];
  for (const step of steps || []) {
    out.push({ step, depth });
    if (step.type === 'condition') {
      out.push(...flattenStepsForPreview(step.trueSteps, depth + 1).map((x) => ({ ...x, branch: x.branch || 'If true' })));
      if (step.falseSteps?.length) {
        out.push(...flattenStepsForPreview(step.falseSteps, depth + 1).map((x) => ({ ...x, branch: x.branch || 'If false' })));
      }
    } else if (step.type === 'paddy_decision') {
      if (step.trueSteps?.length) {
        out.push(...flattenStepsForPreview(step.trueSteps, depth + 1).map((x) => ({ ...x, branch: x.branch || 'Priority' })));
      }
      if (step.falseSteps?.length) {
        out.push(...flattenStepsForPreview(step.falseSteps, depth + 1).map((x) => ({ ...x, branch: x.branch || 'Standard' })));
      }
    }
  }
  return out;
}

function cloneDefinition(def: AutomationDefinition): AutomationDefinition {
  return JSON.parse(JSON.stringify(def || { triggerEvent: 'lead.created', steps: [] }));
}

function applyFieldToDefinition(
  def: AutomationDefinition,
  field: AutomationTemplateConfigurableField,
  value: string | number | boolean
): AutomationDefinition {
  const next = cloneDefinition(def);
  if (field.target === 'schedule_time' && next.scheduleConfig) {
    next.scheduleConfig.timeOfDay = String(value || '09:00');
    return next;
  }
  if (field.target === 'schedule_day_of_week' && next.scheduleConfig) {
    next.scheduleConfig.dayOfWeek = Math.max(0, Math.min(6, Number(value || 1)));
    return next;
  }
  if (field.target === 'schedule_day_of_month' && next.scheduleConfig) {
    next.scheduleConfig.dayOfMonth = Math.max(1, Math.min(28, Number(value || 1)));
    return next;
  }
  if (field.target === 'schedule_timezone' && next.scheduleConfig) {
    next.scheduleConfig.timezone = String(value || 'Africa/Lagos');
    return next;
  }

  const visit = (steps: AutomationStep[]) => {
    for (const step of steps) {
      if (step.id === field.stepId) {
        if (field.target === 'delay_value' && step.type === 'delay') {
          step.durationValue = Math.max(1, Number(value || 1));
        } else if (field.target === 'delay_unit' && step.type === 'delay') {
          const u = String(value);
          step.durationUnit = u === 'minutes' || u === 'days' ? u : 'hours';
        } else if (field.target === 'condition_value' && step.type === 'condition' && step.rules[0]) {
          step.rules[0].value = typeof step.rules[0].value === 'number' ? Number(value || 0) : value;
        } else if (field.target === 'action_config' && step.type === 'action' && field.configKey) {
          step.config = { ...(step.config || {}), [field.configKey]: value };
        }
      }
      if (step.type === 'condition') {
        visit(step.trueSteps);
        visit(step.falseSteps);
      } else if (step.type === 'paddy_decision') {
        visit(step.trueSteps || []);
        visit(step.falseSteps || []);
      }
    }
  };
  visit(next.steps || []);
  return next;
}

export const AutomationSetupModal: React.FC<AutomationSetupModalProps> = ({
  open,
  template,
  triggerLabels,
  workspaceTimezone,
  integrations,
  subscriptionAllowed,
  subscriptionReason,
  canWrite,
  onClose,
  onOpenBuilder,
  onSaved,
  onInspectExecution,
  onUpgradeRequired,
  onToast,
}) => {
  const [step, setStep] = useState<SetupStep>('overview');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [fieldValues, setFieldValues] = useState<Record<string, string | number | boolean>>({});
  const [savedWorkflow, setSavedWorkflow] = useState<AutomationWorkflowRecord | null>(null);
  const [dryRunResult, setDryRunResult] = useState<AutomationExecutionRecord | null>(null);
  const [confirmLive, setConfirmLive] = useState(false);
  const [busy, setBusy] = useState<'save' | 'test' | 'activate' | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !template) return;
    setStep('overview');
    setName(template.name);
    setDescription(template.description);
    setSavedWorkflow(null);
    setDryRunResult(null);
    setConfirmLive(false);
    setErrorMsg(null);
    const initialFields: Record<string, string | number | boolean> = {};
    for (const f of template.configurableFields || []) {
      if (f.target === 'schedule_timezone') {
        initialFields[f.key] = workspaceTimezone || String(f.defaultValue || 'Africa/Lagos');
      } else {
        initialFields[f.key] = f.defaultValue ?? '';
      }
    }
    setFieldValues(initialFields);
  }, [open, template, workspaceTimezone]);

  const configuredDefinition = useMemo<AutomationDefinition>(() => {
    if (!template) return { triggerEvent: 'lead.created', steps: [] };
    let def = cloneDefinition(template.definition);
    if (def.scheduleConfig && !fieldValues['timezone']) {
      def.scheduleConfig.timezone = workspaceTimezone || def.scheduleConfig.timezone || 'Africa/Lagos';
    }
    for (const f of template.configurableFields || []) {
      if (fieldValues[f.key] !== undefined) {
        def = applyFieldToDefinition(def, f, fieldValues[f.key]);
      }
    }
    const isPaddyDraft = Boolean(template.definition?.metadata?.generatedByPaddy);
    def.metadata = {
      ...(def.metadata || {}),
      sourceTemplateId: !isPaddyDraft && !template.id.startsWith('paddy-') ? template.id : undefined,
      libraryCategory: template.libraryCategory,
    };
    return def;
  }, [template, fieldValues, workspaceTimezone]);

  if (!open || !template) return null;

  const isPaddyDraft = Boolean(template.definition?.metadata?.generatedByPaddy || template.id.startsWith('paddy-'));
  const sourceType = isPaddyDraft ? 'paddy_copilot' : 'template';

  const integrationStatuses = (template.requiredIntegrations || []).map((key) => {
    const connected = Boolean((integrations as Record<string, { connected: boolean }>)[key]?.connected);
    return { key, label: formatIntegrationName(key), connected };
  });
  const missingIntegrations = integrationStatuses.filter((i) => !i.connected);
  const previewRows = flattenStepsForPreview(configuredDefinition.steps || []);
  const triggerLabel =
    triggerLabels.get(configuredDefinition.triggerEvent) || configuredDefinition.triggerEvent;

  const ensureDraftSaved = async (): Promise<AutomationWorkflowRecord | null> => {
    if (savedWorkflow) return savedWorkflow;
    const res = await apiRequest<{ workflow: AutomationWorkflowRecord }>('/api/automations/workflows', {
      method: 'POST',
      body: JSON.stringify({
        name: name.trim() || template.name,
        description: description.trim() || template.description,
        category: template.category,
        sourceType,
        sourceTemplateId: !isPaddyDraft ? template.id : undefined,
        definition: configuredDefinition,
      }),
    });
    setSavedWorkflow(res.workflow);
    return res.workflow;
  };

  const handleSaveDraft = async () => {
    setErrorMsg(null);
    setBusy('save');
    try {
      const wf = await ensureDraftSaved();
      if (wf) {
        await onSaved(wf, false);
        onToast(`Saved "${wf.name}" as a draft.`);
        onClose();
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Unable to save workflow draft.');
    } finally {
      setBusy(null);
    }
  };

  const handleDryRun = async () => {
    setErrorMsg(null);
    setBusy('test');
    try {
      const wf = await ensureDraftSaved();
      if (!wf) return;
      const samplePayload = {
        contactName: 'Sample Prospect',
        firstName: 'Sample',
        lastName: 'Prospect',
        email: 'sample@example.com',
        phone: '+2348000000000',
        leadSource: 'Website',
        interestedProduct: 'Advisory Package',
        estimatedValueNaira: 300000,
        stageName: 'Proposal Sent',
        previousStage: 'Qualified',
        title: 'Sample Opportunity',
        messageBody: 'Hello, I would like to learn more about your services.',
      };
      const res = await apiRequest<{ execution: AutomationExecutionRecord }>(
        `/api/automations/workflows/${wf.id}/test`,
        {
          method: 'POST',
          body: JSON.stringify({ triggerPayload: samplePayload }),
        }
      );
      setDryRunResult(res.execution);
      await onSaved(wf, false);
      onToast('Dry-run test completed safely without sending messages.');
    } catch (err: any) {
      setErrorMsg(err?.message || 'Dry-run test failed.');
    } finally {
      setBusy(null);
    }
  };

  const handleActivate = async () => {
    if (!confirmLive) {
      setErrorMsg('Please confirm you have reviewed this workflow before activating.');
      return;
    }
    setErrorMsg(null);
    setBusy('activate');
    try {
      const wf = await ensureDraftSaved();
      if (!wf) return;
      const res = await apiRequest<{
        workflow?: AutomationWorkflowRecord;
        pendingApproval?: boolean;
        error?: string;
        upgradeRequired?: boolean;
      }>(`/api/automations/workflows/${wf.id}/activate`, {
        method: 'POST',
        body: JSON.stringify({ confirmReview: true }),
      });

      if (res.pendingApproval) {
        await onSaved(res.workflow || wf, false);
        onToast('Workflow submitted to the Approvals Queue for sign-off.');
        onClose();
        return;
      }

      if (res.workflow) {
        await onSaved(res.workflow, true);
        onToast(`"${res.workflow.name}" is now active.`);
        onClose();
      }
    } catch (err: any) {
      if (err?.upgradeRequired) {
        onUpgradeRequired(err.message || 'Upgrade to activate more workflows.', 'workflows');
      }
      setErrorMsg(err?.message || 'Unable to activate workflow.');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      role="dialog"
      aria-modal="true"
      aria-label={`Set up ${template.name}`}
    >
      <div className="bg-white border border-[#e6ece8] rounded-xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 border-b border-[#edf1ee] flex items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="text-xs text-[#718078]">
              {(template.libraryCategory || template.category).replace(/_/g, ' ')}
              <span aria-hidden="true"> · </span>
              {triggerLabel}
              {template.complexity && (
                <>
                  <span aria-hidden="true"> · </span>
                  <span className="capitalize">
                    {template.complexity} (~{template.complexity === 'simple' ? '2' : template.complexity === 'moderate' ? '5' : '10'} min)
                  </span>
                </>
              )}
              {template.usesPaddyAi && (
                <>
                  <span aria-hidden="true"> · </span>
                  <span>Uses Paddy AI</span>
                </>
              )}
            </div>
            <h2 className="text-base font-bold text-[#15221b] mt-1 m-0 truncate">{template.name}</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close setup modal"
            className="p-1.5 rounded-lg text-[#647168] hover:text-[#15221b] hover:bg-[#f4f8f5] cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Simple step switcher */}
        <div className="px-6 py-2.5 bg-[#fafcfa] border-b border-[#edf1ee] flex items-center gap-1">
          {(
            [
              { key: 'overview', label: '1. Overview' },
              { key: 'configure', label: '2. Configure' },
              { key: 'test', label: '3. Test & Activate' },
            ] as Array<{ key: SetupStep; label: string }>
          ).map((item) => (
            <button
              key={item.key}
              type="button"
              onClick={() => setStep(item.key)}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                step === item.key
                  ? 'bg-white text-[#15221b] border border-[#dce7df]'
                  : 'text-[#647168] hover:text-[#15221b] border border-transparent'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
          {errorMsg && (
            <div className="rounded-lg border border-[#f2d0d0] bg-[#fff5f5] px-4 py-3 text-xs text-[#9c3232] flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {!subscriptionAllowed && (
            <div className="rounded-lg border border-[#f1dfc0] bg-[#fffaf0] px-4 py-3 text-xs text-[#8a5d16]">
              {subscriptionReason || 'Your current plan has reached its workflow limit. You can still review this template or upgrade when ready.'}
            </div>
          )}

          {step === 'overview' && (
            <div className="space-y-5">
              <div className="space-y-1.5">
                <p className="text-sm text-[#33453a] m-0 leading-relaxed">{template.description}</p>
                {template.businessProblem && (
                  <p className="text-xs text-[#647168] m-0">
                    <span className="font-semibold text-[#15221b]">Problem solved:</span> {template.businessProblem}
                  </p>
                )}
                {template.expectedOutcome && (
                  <p className="text-xs text-[#647168] m-0">
                    <span className="font-semibold text-[#15221b]">Outcome:</span> {template.expectedOutcome}
                  </p>
                )}
              </div>

              <div className="pt-4 border-t border-[#edf1ee] space-y-2">
                <h3 className="text-xs font-bold text-[#15221b] m-0">Workflow steps</h3>
                <ol className="space-y-2 m-0 p-0 list-none">
                  <li className="text-xs text-[#52635a] flex items-center gap-2">
                    <span className="w-5 h-5 rounded-md bg-[#f0f4f1] text-[#15221b] font-mono text-[11px] font-semibold inline-flex items-center justify-center shrink-0">
                      0
                    </span>
                    <span>
                      <span className="font-semibold text-[#15221b]">Trigger:</span> {triggerLabel}
                    </span>
                  </li>
                  {previewRows.map((row, idx) => (
                    <li
                      key={`${row.step.id}-${idx}`}
                      className="text-xs text-[#52635a] flex items-center gap-2"
                      style={{ paddingLeft: `${row.depth * 18}px` }}
                    >
                      <span className="w-5 h-5 rounded-md bg-[#f8faf8] border border-[#e6ece8] text-[#52635a] font-mono text-[11px] inline-flex items-center justify-center shrink-0">
                        {idx + 1}
                      </span>
                      <span className="truncate">
                        {row.branch && <span className="text-[#718078] mr-1">{row.branch}:</span>}
                        <span className="font-medium text-[#15221b]">{row.step.label}</span>
                        <span className="text-[#718078]"> · {row.step.type.replace(/_/g, ' ')}</span>
                      </span>
                    </li>
                  ))}
                </ol>
              </div>

              {(integrationStatuses.length > 0 || (template.activationRequirements?.length ?? 0) > 0) && (
                <div className="pt-4 border-t border-[#edf1ee] space-y-2">
                  <h3 className="text-xs font-bold text-[#15221b] m-0">Requirements</h3>
                  {integrationStatuses.map((item) => (
                    <div key={item.key} className="text-xs flex items-center justify-between py-1">
                      <span className="text-[#33453a]">{item.label}</span>
                      <span className={item.connected ? 'text-[#16834b] font-semibold' : 'text-[#a35a12] font-semibold'}>
                        {item.connected ? 'Connected' : 'Not connected yet'}
                      </span>
                    </div>
                  ))}
                  {template.activationRequirements?.map((req, idx) => (
                    <p key={idx} className="text-xs text-[#647168] m-0">
                      · {req}
                    </p>
                  ))}
                  {(template.requiredPermissions?.length ?? 0) > 0 && (
                    <p className="text-xs text-[#647168] m-0">
                      · Permissions: {(template.requiredPermissions || []).join(', ')}
                    </p>
                  )}
                </div>
              )}
            </div>
          )}

          {step === 'configure' && (
            <div className="space-y-4">
              <label className="block space-y-1">
                <span className="text-xs font-semibold text-[#15221b]">Workflow name</span>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  disabled={Boolean(savedWorkflow)}
                  className="w-full px-3 py-2 rounded-lg border border-[#e6ece8] text-sm text-[#15221b] focus:outline-none focus:border-[#16834b] disabled:bg-[#f8faf8]"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-xs font-semibold text-[#15221b]">Description</span>
                <textarea
                  rows={2}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  disabled={Boolean(savedWorkflow)}
                  className="w-full px-3 py-2 rounded-lg border border-[#e6ece8] text-sm text-[#15221b] focus:outline-none focus:border-[#16834b] disabled:bg-[#f8faf8]"
                />
              </label>

              {(template.configurableFields || []).length > 0 && (
                <div className="pt-3 border-t border-[#edf1ee] space-y-3">
                  <h3 className="text-xs font-bold text-[#15221b] m-0">Quick settings</h3>
                  {(template.configurableFields || []).map((field) => (
                    <label key={field.key} className="block space-y-1">
                      <span className="text-xs font-medium text-[#33453a]">{field.label}</span>
                      {field.type === 'textarea' ? (
                        <textarea
                          rows={3}
                          value={String(fieldValues[field.key] ?? '')}
                          disabled={Boolean(savedWorkflow)}
                          onChange={(e) => setFieldValues((prev) => ({ ...prev, [field.key]: e.target.value }))}
                          className="w-full px-3 py-2 rounded-lg border border-[#e6ece8] text-xs text-[#15221b] focus:outline-none focus:border-[#16834b]"
                        />
                      ) : field.type === 'select' ? (
                        <select
                          value={String(fieldValues[field.key] ?? '')}
                          disabled={Boolean(savedWorkflow)}
                          onChange={(e) => setFieldValues((prev) => ({ ...prev, [field.key]: e.target.value }))}
                          className="w-full px-3 py-2 rounded-lg border border-[#e6ece8] text-xs text-[#15221b] bg-white focus:outline-none focus:border-[#16834b]"
                        >
                          {(field.options || []).map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <input
                          type={field.type === 'number' ? 'number' : 'text'}
                          value={String(fieldValues[field.key] ?? '')}
                          disabled={Boolean(savedWorkflow)}
                          onChange={(e) =>
                            setFieldValues((prev) => ({
                              ...prev,
                              [field.key]: field.type === 'number' ? Number(e.target.value) : e.target.value,
                            }))
                          }
                          className="w-full px-3 py-2 rounded-lg border border-[#e6ece8] text-xs text-[#15221b] focus:outline-none focus:border-[#16834b]"
                        />
                      )}
                      {field.helperText && <span className="text-[11px] text-[#718078]">{field.helperText}</span>}
                    </label>
                  ))}
                </div>
              )}

              <div className="pt-3 border-t border-[#edf1ee] flex items-center justify-between gap-3">
                <span className="text-xs text-[#647168]">
                  Need more branches or custom conditions?
                </span>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenBuilder({
                      name: name.trim() || template.name,
                      description: description.trim() || template.description,
                      category: template.category,
                      sourceType,
                      definition: configuredDefinition,
                    });
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#e6ece8] bg-white hover:bg-[#f4f8f5] text-xs font-semibold text-[#15221b] cursor-pointer whitespace-nowrap shrink-0"
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  Customize in Builder
                </button>
              </div>
            </div>
          )}

          {step === 'test' && (
            <div className="space-y-4">
              <div className="rounded-lg border border-[#e6ece8] bg-[#fafcfa] p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-1">
                  <div className="text-xs font-bold text-[#15221b]">Dry-run test</div>
                  <div className="text-xs text-[#647168]">
                    Saves a draft and runs sample data through each step without sending real emails or WhatsApp messages.
                  </div>
                </div>
                {canWrite && (
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={() => void handleDryRun()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#dce7df] bg-white hover:bg-[#f0f7f2] text-xs font-semibold text-[#15221b] cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    <FlaskConical className="w-3.5 h-3.5" />
                    {busy === 'test' ? 'Running...' : 'Run Dry Test'}
                  </button>
                )}
              </div>

              {dryRunResult && (
                <div className="rounded-lg border border-[#cfe5d8] bg-[#f4faf6] px-4 py-3 flex items-center justify-between gap-3 text-xs">
                  <div className="flex items-center gap-2 text-[#17683c]">
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    <span>
                      Dry run finished with status <strong className="font-semibold">{dryRunResult.status.replace(/_/g, ' ')}</strong>.
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => void onInspectExecution(dryRunResult.id)}
                    className="text-xs font-semibold text-[#15221b] underline cursor-pointer shrink-0"
                  >
                    View trace
                  </button>
                </div>
              )}

              {missingIntegrations.length > 0 && (
                <div className="rounded-lg border border-[#f1dfc0] bg-[#fffaf0] px-4 py-3 text-xs text-[#8a5d16]">
                  Before activating live, connect:{' '}
                  <strong>{missingIntegrations.map((m) => m.label).join(', ')}</strong>. You can still save as a draft now.
                </div>
              )}

              <label className="flex items-start gap-2.5 pt-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={confirmLive}
                  onChange={(e) => setConfirmLive(e.target.checked)}
                  className="mt-0.5 accent-[#16834b]"
                />
                <span className="text-xs text-[#33453a] leading-relaxed">
                  I have reviewed the trigger, steps, and consent rules for this workflow and am ready to{' '}
                  {isPaddyDraft ? 'submit it for activation review.' : 'activate it for live workspace events.'}
                </span>
              </label>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-[#edf1ee] bg-[#fafcfa] flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-2 rounded-lg border border-[#e6ece8] bg-white hover:bg-[#f4f8f5] text-xs font-semibold text-[#52635a] cursor-pointer whitespace-nowrap shrink-0"
          >
            Cancel
          </button>

          <div className="flex items-center gap-2">
            {canWrite && (
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => void handleSaveDraft()}
                className="px-3.5 py-2 rounded-lg border border-[#dce7df] bg-white hover:bg-[#f0f7f2] text-xs font-semibold text-[#15221b] cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                {busy === 'save' ? 'Saving...' : savedWorkflow ? 'Keep Draft' : 'Save Draft'}
              </button>
            )}

            {step !== 'test' ? (
              <button
                type="button"
                onClick={() => setStep(step === 'overview' ? 'configure' : 'test')}
                className="px-4 py-2 rounded-lg bg-[#16834b] hover:bg-[#116d3e] text-white text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0"
              >
                {step === 'overview' ? 'Set Up Workflow' : 'Continue to Test'}
              </button>
            ) : (
              canWrite && (
                <button
                  type="button"
                  disabled={busy !== null || !confirmLive || missingIntegrations.length > 0 || !subscriptionAllowed}
                  onClick={() => void handleActivate()}
                  className="px-4 py-2 rounded-lg bg-[#16834b] hover:bg-[#116d3e] text-white text-xs font-semibold cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  {busy === 'activate'
                    ? 'Activating...'
                    : isPaddyDraft
                    ? 'Submit for Approval'
                    : 'Activate Workflow'}
                </button>
              )
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
