import React from 'react';
import { RefreshCw, CheckCircle2, Clock, AlertCircle } from 'lucide-react';
import { useApp } from '../../contexts/AppContext';
import { apiRequest } from '../../services/apiClient';
import { PageHeader, StatCard, StatusLabel, EmptyState } from '../../components/ui/DataPrimitives';
import { InlineQuotaNotice } from '../../components/billing/ContextualUpgradeBanner';

export const AutomationModule: React.FC = () => {
  const { workspace, openUpgradePrompt, refreshWorkspace, showToast } = useApp();

  const workflows = workspace?.workflows || [];
  const activeCount = workflows.filter((w) => w.isActive).length;
  const failedCount = workflows.filter((w) => w.status === 'Failed').length;
  const totalExecutions = workflows.reduce((s, w) => s + w.executionCount, 0);

  const handleToggleWorkflow = async (id: string) => {
    try {
      const updated = await apiRequest<{ name: string; status: string }>(
        `/api/automations/${id}/toggle`,
        { method: 'POST' }
      );
      await refreshWorkspace();
      showToast(`${updated.name} is now ${updated.status}.`);
    } catch (err: any) {
      const msg = err?.message || 'Unable to update workflow state.';
      showToast(msg);
      if (err?.upgradeRequired) {
        openUpgradePrompt({
          title: 'Automation workflow limit reached',
          message: msg,
          trigger: err?.upgradePrompt?.trigger || 'workflows',
        });
      }
    }
  };

  return (
    <div>
      <PageHeader
        eyebrow="Reliable Event Orchestration"
        title="Automation builder"
        subtitle="Manage event-driven workflows across CRM lead capture, follow-ups, onboarding, and client reporting."
      />

      <InlineQuotaNotice metric="workflows" featureName="automation workflows" />

      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 mb-5">
        <StatCard
          label="Active workflows"
          value={activeCount}
          detail={`${workflows.length} configured rules`}
          icon={<RefreshCw className="w-4 h-4" />}
        />
        <StatCard
          label="Total executions"
          value={totalExecutions.toLocaleString()}
          detail="Idempotent & logged"
          icon={<CheckCircle2 className="w-4 h-4" />}
        />
        <StatCard
          label="Estimated hours saved"
          value={`${Math.round(totalExecutions * 0.04)} hrs`}
          detail="Automated routine steps"
          icon={<Clock className="w-4 h-4" />}
        />
        <StatCard
          label="Needs attention"
          value={failedCount}
          detail="Failed runs flagged"
          icon={<AlertCircle className="w-4 h-4" />}
          tone={failedCount > 0 ? 'danger' : 'default'}
        />
      </div>

      {workflows.length === 0 ? (
        <EmptyState
          title="No workflows configured in this workspace"
          description="Automation rules scoped to this organization will appear here."
        />
      ) : (
        <div className="bg-white border border-[#e6ece8] rounded-[11px] overflow-x-auto mb-4">
          <table className="w-full border-collapse min-w-[740px]">
            <thead>
              <tr className="bg-[#f8faf8] text-[#77847c] text-[10px] uppercase tracking-[0.08em]">
                <th className="text-left px-4 py-3 font-extrabold">Workflow</th>
                <th className="text-left px-4 py-3 font-extrabold">Trigger</th>
                <th className="text-left px-4 py-3 font-extrabold">Workspace</th>
                <th className="text-left px-4 py-3 font-extrabold">Executions</th>
                <th className="text-left px-4 py-3 font-extrabold">Last run</th>
                <th className="text-left px-4 py-3 font-extrabold">Status</th>
                <th className="text-right px-4 py-3 font-extrabold">Control</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#edf1ee] text-xs">
              {workflows.map((wf) => (
                <tr key={wf.id} className="hover:bg-[#fbfdfb]">
                  <td className="px-4 py-3">
                    <strong className="text-[#15221b] block">{wf.name}</strong>
                    <span className="text-[11px] text-[#718078]">{wf.actionSummary}</span>
                  </td>
                  <td className="px-4 py-3 text-[#33453a]">{wf.triggerEvent}</td>
                  <td className="px-4 py-3 text-[#52635a]">{wf.organizationName}</td>
                  <td className="px-4 py-3 font-mono-num tabular-nums">{wf.executionCount}</td>
                  <td className="px-4 py-3 text-[#718078] tabular-nums">{wf.lastRunLabel}</td>
                  <td className="px-4 py-3">
                    <StatusLabel
                      label={wf.status}
                      tone={
                        wf.status === 'Active'
                          ? 'success'
                          : wf.status === 'Failed'
                          ? 'danger'
                          : 'neutral'
                      }
                    />
                  </td>
                  <td className="px-4 py-3 text-right">
                    <button
                      onClick={() => handleToggleWorkflow(wf.id)}
                      className="px-3 py-1.5 rounded-lg border border-[#e6ece8] bg-white hover:bg-[#eaf5ee] text-xs font-semibold text-[#15221b] cursor-pointer"
                    >
                      {wf.isActive ? 'Pause' : 'Activate'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="bg-white border border-[#e6ece8] rounded-[13px] p-4">
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-[14px] font-bold text-[#15221b] m-0">
            Workflow design reliability principles
          </h3>
          <StatusLabel label="Reliability first" tone="success" />
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-x-8 divide-y md:divide-y-0 divide-[#eef2ef] text-xs">
          <div className="py-2 flex justify-between border-b border-[#eef2ef]">
            <span className="text-[#52635a]">Idempotency and duplicate prevention</span>
            <strong className="text-[#16834b]">Required</strong>
          </div>
          <div className="py-2 flex justify-between border-b border-[#eef2ef]">
            <span className="text-[#52635a]">Retries and exponential backoff</span>
            <strong className="text-[#16834b]">Enabled</strong>
          </div>
          <div className="py-2 flex justify-between">
            <span className="text-[#52635a]">Approval gates for financial/outbound actions</span>
            <strong className="text-[#15221b]">Configurable</strong>
          </div>
          <div className="py-2 flex justify-between">
            <span className="text-[#52635a]">Execution logs and recovery trace</span>
            <strong className="text-[#16834b]">Required</strong>
          </div>
        </div>
      </div>
    </div>
  );
};
