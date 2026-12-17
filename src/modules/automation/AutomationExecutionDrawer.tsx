import React, { useState } from 'react';
import {
  RotateCcw,
  Sparkles,
  X,
  CheckCircle2,
  AlertCircle,
  Clock,
  PauseCircle,
  Ban,
} from 'lucide-react';
import type { AutomationExecutionRecord } from '../../types/dspSmart';
import { apiRequest } from '../../services/apiClient';
import { StatusLabel } from '../../components/ui/DataPrimitives';

interface Props {
  execution: AutomationExecutionRecord | null;
  actionLogs: any[];
  loading: boolean;
  canWrite: boolean;
  canUseAi: boolean;
  onClose: () => void;
  onUpdated: (execId: string) => Promise<void>;
  onToast: (msg: string) => void;
}

function mapExecTone(status: string): 'success' | 'warning' | 'danger' | 'neutral' {
  if (status === 'succeeded') return 'success';
  if (status === 'waiting_delay' || status === 'waiting_approval' || status === 'running' || status === 'queued') {
    return 'warning';
  }
  if (status === 'failed' || status === 'dead_lettered') return 'danger';
  return 'neutral';
}

export const AutomationExecutionDrawer: React.FC<Props> = ({
  execution,
  actionLogs,
  loading,
  canWrite,
  canUseAi,
  onClose,
  onUpdated,
  onToast,
}) => {
  const [retrying, setRetrying] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [explaining, setExplaining] = useState(false);
  const [paddyExplanation, setPaddyExplanation] = useState<{
    summary: string;
    rootCause: string;
    remediationSteps: string[];
    safeToRetry: boolean;
    modelUsed?: string;
  } | null>(null);

  if (!execution && !loading) return null;

  const handleRetry = async () => {
    if (!execution) return;
    setRetrying(true);
    try {
      await apiRequest(`/api/automations/executions/${execution.id}/retry`, { method: 'POST' });
      onToast('Execution retried cleanly.');
      await onUpdated(execution.id);
    } catch (err: any) {
      onToast(err?.message || 'Unable to retry execution.');
    } finally {
      setRetrying(false);
    }
  };

  const handleCancel = async () => {
    if (!execution) return;
    setCancelling(true);
    try {
      await apiRequest(`/api/automations/executions/${execution.id}/cancel`, { method: 'POST' });
      onToast('Pending execution cancelled.');
      await onUpdated(execution.id);
    } catch (err: any) {
      onToast(err?.message || 'Unable to cancel execution.');
    } finally {
      setCancelling(false);
    }
  };

  const handleAskPaddy = async () => {
    if (!execution) return;
    setExplaining(true);
    try {
      const res = await apiRequest<{ explanation: any }>(
        `/api/automations/executions/${execution.id}/paddy-explain`,
        { method: 'POST' }
      );
      setPaddyExplanation(res.explanation);
    } catch (err: any) {
      onToast(err?.message || 'Paddy AI could not analyze this execution.');
    } finally {
      setExplaining(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-[#07150d]/55 flex justify-end"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="w-full max-w-[660px] bg-white h-full border-l border-[#e6ece8] flex flex-col">
        <div className="px-6 py-4 border-b border-[#e6ece8] flex items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="text-[11px] uppercase tracking-[0.12em] text-[#16834b] font-bold">
              Execution Trace
            </div>
            <h3 className="text-base font-extrabold text-[#15221b] truncate mt-0.5">
              {execution?.workflowName || 'Loading execution...'}
            </h3>
            {execution && (
              <div className="flex items-center gap-2 mt-1.5 text-xs text-[#718078] tabular-nums flex-wrap">
                <StatusLabel label={execution.status.replace(/_/g, ' ')} tone={mapExecTone(execution.status)} />
                <span>·</span>
                <span>{execution.triggerEvent}</span>
                {execution.dryRun && (
                  <>
                    <span>·</span>
                    <span className="font-semibold text-[#15221b]">Dry Run</span>
                  </>
                )}
                {execution.durationMs !== null && (
                  <>
                    <span>·</span>
                    <span className="font-mono">{execution.durationMs}ms</span>
                  </>
                )}
              </div>
            )}
          </div>
          <button
            onClick={onClose}
            className="w-8 h-8 rounded-lg bg-[#f0f4f1] hover:bg-[#e3ebe6] text-[#15221b] flex items-center justify-center cursor-pointer shrink-0"
            aria-label="Close execution drawer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {loading ? (
            <div className="space-y-3">
              {[1, 2, 3].map((i) => (
                <div key={i} className="h-16 rounded-lg bg-[#f4f7f5] animate-pulse" />
              ))}
            </div>
          ) : execution ? (
            <>
              <div className="flex flex-wrap items-center gap-2">
                {canUseAi && (
                  <button
                    onClick={handleAskPaddy}
                    disabled={explaining}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#16834b] hover:bg-[#116d3e] text-white text-xs font-bold cursor-pointer disabled:opacity-60"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    {explaining ? 'Paddy analyzing...' : 'Ask Paddy about this execution'}
                  </button>
                )}
                {canWrite && ['failed', 'dead_lettered'].includes(execution.status) && (
                  <button
                    onClick={handleRetry}
                    disabled={retrying}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#e6ece8] bg-white hover:bg-[#f4f8f5] text-[#15221b] text-xs font-bold cursor-pointer disabled:opacity-60"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    {retrying ? 'Retrying...' : 'Retry from failed step'}
                  </button>
                )}
                {canWrite && ['queued', 'waiting_delay', 'waiting_approval'].includes(execution.status) && (
                  <button
                    onClick={handleCancel}
                    disabled={cancelling}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#f2d0d0] bg-white hover:bg-[#fff5f5] text-[#b34848] text-xs font-bold cursor-pointer disabled:opacity-60"
                  >
                    <Ban className="w-3.5 h-3.5" />
                    {cancelling ? 'Cancelling...' : 'Cancel run'}
                  </button>
                )}
              </div>

              {execution.errorMessage && (
                <div className="rounded-lg border border-[#f3d1d1] bg-[#fff5f5] p-3.5 text-xs text-[#9c3232]">
                  <div className="font-bold mb-1 flex items-center gap-1.5">
                    <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                    Failure Detail
                  </div>
                  <p className="m-0 leading-relaxed">{execution.errorMessage}</p>
                </div>
              )}

              {execution.pausedReason && !execution.errorMessage && (
                <div className="rounded-lg border border-[#f2dfc0] bg-[#fffaf0] p-3.5 text-xs text-[#8a5713]">
                  <div className="font-bold mb-1 flex items-center gap-1.5">
                    <PauseCircle className="w-3.5 h-3.5 shrink-0" />
                    Paused State
                  </div>
                  <p className="m-0">
                    {execution.pausedReason}
                    {execution.nextRunAt ? ` · Scheduled resume: ${execution.nextRunAt.slice(0, 16).replace('T', ' ')}` : ''}
                  </p>
                </div>
              )}

              {paddyExplanation && (
                <div className="rounded-lg border border-[#cfe5d8] bg-[#f4faf6] p-4 space-y-2.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-extrabold text-[#17683c] flex items-center gap-1.5">
                      <Sparkles className="w-3.5 h-3.5" />
                      Paddy AI Execution Diagnosis
                    </span>
                    <span className="text-[11px] text-[#52635a]">
                      {paddyExplanation.safeToRetry ? 'Safe to retry' : 'Needs configuration fix first'}
                    </span>
                  </div>
                  <p className="text-[#15221b] m-0 font-semibold">{paddyExplanation.summary}</p>
                  <p className="text-[#4a5c52] m-0 leading-relaxed">{paddyExplanation.rootCause}</p>
                  {paddyExplanation.remediationSteps.length > 0 && (
                    <ul className="m-0 pl-4 space-y-1 text-[#2b3c33]">
                      {paddyExplanation.remediationSteps.map((step, idx) => (
                        <li key={idx}>{step}</li>
                      ))}
                    </ul>
                  )}
                </div>
              )}

              <div>
                <h4 className="text-xs font-extrabold uppercase tracking-wider text-[#718078] mb-2.5">
                  Step-by-Step Trace ({execution.steps?.length || 0})
                </h4>
                {!execution.steps || execution.steps.length === 0 ? (
                  <div className="text-xs text-[#718078] border border-[#e6ece8] rounded-lg p-4">
                    No step execution records yet.
                  </div>
                ) : (
                  <div className="border border-[#e6ece8] rounded-lg divide-y divide-[#edf1ee]">
                    {execution.steps.map((s) => (
                      <div key={s.id} className="p-3.5 text-xs space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            {s.status === 'succeeded' ? (
                              <CheckCircle2 className="w-3.5 h-3.5 text-[#16834b] shrink-0" />
                            ) : s.status === 'failed' ? (
                              <AlertCircle className="w-3.5 h-3.5 text-[#c14b4b] shrink-0" />
                            ) : (
                              <Clock className="w-3.5 h-3.5 text-[#a96a12] shrink-0" />
                            )}
                            <span className="font-bold text-[#15221b] truncate">{s.stepLabel}</span>
                            <span className="text-[#718078] text-[11px]">· {s.stepType}</span>
                          </div>
                          <div className="flex items-center gap-2 shrink-0 tabular-nums">
                            {s.durationMs !== null && (
                              <span className="font-mono text-[11px] text-[#718078]">{s.durationMs}ms</span>
                            )}
                            <StatusLabel label={s.status.replace(/_/g, ' ')} tone={mapExecTone(s.status)} />
                          </div>
                        </div>

                        {s.errorMessage && (
                          <div className="text-[#b34848] bg-[#fff5f5] rounded px-2.5 py-1.5">
                            {s.errorMessage}
                          </div>
                        )}

                        {s.outputPayload && Object.keys(s.outputPayload).length > 0 && (
                          <pre className="m-0 bg-[#f8faf8] border border-[#eef2ef] rounded p-2 text-[11px] font-mono text-[#33453a] overflow-x-auto max-h-36">
                            {JSON.stringify(s.outputPayload, null, 2)}
                          </pre>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {actionLogs.length > 0 && (
                <div>
                  <h4 className="text-xs font-extrabold uppercase tracking-wider text-[#718078] mb-2">
                    Action & Idempotency Log ({actionLogs.length})
                  </h4>
                  <div className="border border-[#e6ece8] rounded-lg divide-y divide-[#edf1ee] text-xs">
                    {actionLogs.map((log) => (
                      <div key={log.id} className="px-3.5 py-2.5 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <span className="font-bold text-[#15221b]">{log.action_type}</span>
                          {log.provider_key && (
                            <span className="text-[#718078] ml-1.5">· {log.provider_key}</span>
                          )}
                          {log.error_message && (
                            <div className="text-[11px] text-[#b34848] mt-0.5">{log.error_message}</div>
                          )}
                        </div>
                        <StatusLabel label={log.status} tone={mapExecTone(log.status)} />
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div>
                <h4 className="text-xs font-extrabold uppercase tracking-wider text-[#718078] mb-2">
                  Trigger Payload
                </h4>
                <pre className="m-0 bg-[#f8faf8] border border-[#e6ece8] rounded-lg p-3 text-[11px] font-mono text-[#33453a] overflow-x-auto max-h-48">
                  {JSON.stringify(execution.triggerPayload || {}, null, 2)}
                </pre>
              </div>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
};
