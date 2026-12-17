import React, { useMemo, useState } from 'react';
import {
  Activity, AlertCircle, ArrowDown, ArrowUp, CheckCircle2, Clock3,
  GitBranch, History, Loader2, Play, Plus, Save, ShieldCheck,
  Sparkles, Trash2, Workflow, X,
} from 'lucide-react';
import { useApp } from '../../contexts/AppContext';
import { apiRequest } from '../../services/apiClient';
import { PageHeader, StatCard, StatusLabel, EmptyState } from '../../components/ui/DataPrimitives';
import { InlineQuotaNotice } from '../../components/billing/ContextualUpgradeBanner';

type TriggerKey = 'contact.created' | 'opportunity.stage_changed' | 'form.submitted' | 'task.overdue';
type ActionKey = 'create_task' | 'assign_lead' | 'add_tag' | 'notify_team' | 'send_email' | 'send_whatsapp';
type WorkflowStep = { id: string; type: 'action' | 'condition' | 'delay'; action?: ActionKey; label: string; config: Record<string, string> };
type WorkflowDefinition = { trigger: { event: TriggerKey }; steps: WorkflowStep[]; actionSummary: string };

const triggerOptions: { value: TriggerKey; label: string; description: string }[] = [
  { value: 'contact.created', label: 'New contact is created', description: 'When a new contact enters this workspace.' },
  { value: 'opportunity.stage_changed', label: 'Opportunity stage changes', description: 'When a deal moves to another pipeline stage.' },
  { value: 'form.submitted', label: 'A form is submitted', description: 'When a connected form sends a new lead.' },
  { value: 'task.overdue', label: 'A task becomes overdue', description: 'When a task passes its due date.' },
];
const actionOptions: { value: ActionKey; label: string; description: string; needs: string }[] = [
  { value: 'create_task', label: 'Create a task', description: 'Add a follow-up task to the workspace.', needs: 'title' },
  { value: 'assign_lead', label: 'Assign lead', description: 'Assign the new lead to a team member.', needs: 'assignee' },
  { value: 'add_tag', label: 'Add a contact tag', description: 'Label a contact for segmentation.', needs: 'tag' },
  { value: 'notify_team', label: 'Notify the team', description: 'Create an in-app team notification.', needs: 'message' },
  { value: 'send_email', label: 'Send an email', description: 'Send an email through a connected provider.', needs: 'message' },
  { value: 'send_whatsapp', label: 'Send a WhatsApp message', description: 'Send through an approved WhatsApp connection.', needs: 'message' },
];
const uid = () => globalThis.crypto?.randomUUID?.() || `step-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const blankStep = (): WorkflowStep => ({ id: uid(), type: 'action', action: 'create_task', label: 'Create a task', config: { title: 'Follow up with new contact' } });

export const AutomationModule: React.FC = () => {
  const { workspace, activeOrganization, openUpgradePrompt, refreshWorkspace, showToast, hasPermission } = useApp();
  const workflows = workspace?.workflows || [];
  const [builderOpen, setBuilderOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [trigger, setTrigger] = useState<TriggerKey>('contact.created');
  const [steps, setSteps] = useState<WorkflowStep[]>([blankStep()]);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [executionHistory, setExecutionHistory] = useState<any[]>([]);
  const [tab, setTab] = useState<'workflows' | 'templates' | 'history'>('workflows');
  const canWrite = hasPermission('automation.write') || hasPermission('*') || Boolean(workspace?.permissions.includes('automation.write'));
  const activeCount = workflows.filter((w) => w.isActive).length;
  const failedCount = workflows.filter((w) => w.status === 'Failed').length;
  const totalExecutions = workflows.reduce((sum, w) => sum + w.executionCount, 0);
  const currentTrigger = triggerOptions.find((item) => item.value === trigger)!;
  const actionSummary = useMemo(() => steps.map((step) => step.label).join(' → '), [steps]);

  const resetBuilder = () => {
    setEditingId(null); setName(''); setTrigger('contact.created'); setSteps([blankStep()]); setBuilderOpen(true);
  };
  const editWorkflow = (workflow: any) => {
    const definition = workflow.definition || {};
    setEditingId(workflow.id); setName(workflow.name);
    setTrigger(definition.trigger?.event || workflow.triggerEvent || 'contact.created');
    setSteps(Array.isArray(definition.steps) && definition.steps.length ? definition.steps : [blankStep()]);
    setBuilderOpen(true);
  };
  const addStep = (type: WorkflowStep['type']) => {
    if (type === 'condition') setSteps((current) => [...current, { id: uid(), type, label: 'Check a condition', config: { field: 'lead_source', operator: 'equals', value: 'Website' } }]);
    else if (type === 'delay') setSteps((current) => [...current, { id: uid(), type, label: 'Wait before continuing', config: { minutes: '30' } }]);
    else setSteps((current) => [...current, blankStep()]);
  };
  const updateStep = (id: string, patch: Partial<WorkflowStep>) => setSteps((current) => current.map((step) => step.id === id ? { ...step, ...patch, config: patch.config ? { ...step.config, ...patch.config } : step.config } : step));
  const moveStep = (index: number, direction: -1 | 1) => setSteps((current) => {
    const next = [...current]; const target = index + direction;
    if (target < 0 || target >= next.length) return current;
    [next[index], next[target]] = [next[target], next[index]]; return next;
  });

  const saveWorkflow = async () => {
    if (!activeOrganization?.id || activeOrganization.id === 'all') return showToast('Select one workspace before saving a workflow.');
    if (!name.trim()) return showToast('Give this workflow a name first.');
    if (!steps.length) return showToast('Add at least one workflow step.');
    const invalid = steps.find((step) => step.type === 'action' && (!step.action || !String(step.config[actionOptions.find((a) => a.value === step.action)?.needs || 'message'] || '').trim()));
    if (invalid) return showToast('Complete the required setting for each action before saving.');
    const definition: WorkflowDefinition = { trigger: { event: trigger }, steps, actionSummary };
    setSaving(true);
    try {
      await apiRequest(editingId ? `/api/workflows/${editingId}` : '/api/workflows', {
        method: editingId ? 'PUT' : 'POST',
        body: JSON.stringify({ organizationId: activeOrganization.id, name: name.trim(), category: 'lead_management', triggerEvent: trigger, definition }),
      });
      await refreshWorkspace();
      setBuilderOpen(false);
      showToast('Workflow saved as a draft. Test it before activation.');
    } catch (err: any) {
      showToast(err?.message || 'Unable to save this workflow.');
      if (err?.upgradeRequired) openUpgradePrompt({ title: 'Workflow limit reached', message: err.message, trigger: err?.upgradePrompt?.trigger || 'workflows' });
    } finally { setSaving(false); }
  };

  const loadHistory = async () => {
    if (!activeOrganization?.id || activeOrganization.id === 'all') return;
    setHistoryLoading(true);
    try {
      const rows = await apiRequest<any[]>('/api/workflows/executions');
      setExecutionHistory(rows || []);
    } catch (err: any) { showToast(err?.message || 'Unable to load execution history.'); }
    finally { setHistoryLoading(false); }
  };

  const testWorkflow = async () => {
    if (!editingId) return showToast('Save this workflow first, then run its validation test.');
    setTesting(true);
    try {
      const result = await apiRequest<{ status: string; message: string }>(`/api/workflows/${editingId}/test`, { method: 'POST' });
      showToast(result.message || 'Workflow validation completed.');
    } catch (err: any) { showToast(err?.message || 'Workflow test failed.'); }
    finally { setTesting(false); }
  };

  const handleToggleWorkflow = async (id: string, isActive: boolean) => {
    if (!isActive) return showToast('Live activation will be enabled after the workflow execution engine is ready.');
    try {
      const updated = await apiRequest<{ name: string; status: string }>(`/api/automations/${id}/toggle`, { method: 'POST' });
      await refreshWorkspace(); showToast(`${updated.name} is now ${updated.status}.`);
    } catch (err: any) {
      showToast(err?.message || 'Unable to update workflow state.');
      if (err?.upgradeRequired) openUpgradePrompt({ title: 'Automation workflow limit reached', message: err.message, trigger: err?.upgradePrompt?.trigger || 'workflows' });
    }
  };

  const templates = [
    { name: 'New lead follow-up', detail: 'Create a follow-up task when a contact is added.', trigger: 'contact.created' as TriggerKey, action: 'create_task' as ActionKey, config: { title: 'Follow up with new lead' } },
    { name: 'Website lead notification', detail: 'Notify the team when a website form arrives.', trigger: 'form.submitted' as TriggerKey, action: 'notify_team' as ActionKey, config: { message: 'A new lead submitted the website form.' } },
    { name: 'Opportunity handoff', detail: 'Assign a lead when an opportunity changes stage.', trigger: 'opportunity.stage_changed' as TriggerKey, action: 'assign_lead' as ActionKey, config: { assignee: '' } },
  ];

  return (
    <div>
      <PageHeader eyebrow="Reliable Event Orchestration" title="Automation workflows" subtitle="Build repeatable business processes with clear triggers, actions and a complete execution trail." />
      <InlineQuotaNotice metric="workflows" featureName="automation workflows" />
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 mb-5">
        <StatCard label="Active workflows" value={activeCount} detail={`${workflows.length} configured workflows`} icon={<Workflow className="w-4 h-4" />} />
        <StatCard label="Total executions" value={totalExecutions.toLocaleString()} detail="Recorded workflow runs" icon={<CheckCircle2 className="w-4 h-4" />} />
        <StatCard label="Needs attention" value={failedCount} detail="Failed workflows" icon={<AlertCircle className="w-4 h-4" />} tone={failedCount > 0 ? 'danger' : 'default'} />
        <StatCard label="Workspace" value={activeOrganization?.name || 'Not selected'} detail="Workflow data is workspace-scoped" icon={<ShieldCheck className="w-4 h-4" />} />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div className="flex gap-1 rounded-xl bg-[#f1f5f2] p-1">
          {(['workflows', 'templates', 'history'] as const).map((item) => <button key={item} onClick={() => { setTab(item); if (item === 'history') void loadHistory(); }} className={`rounded-lg px-3 py-2 text-xs font-semibold capitalize ${tab === item ? 'bg-white text-[#173b28] shadow-sm' : 'text-[#6b7b71]'}`}>{item === 'history' ? 'Execution history' : item}</button>)}
        </div>
        <button onClick={resetBuilder} disabled={!canWrite} className="inline-flex items-center gap-2 rounded-xl bg-[#173b28] px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-40"><Plus className="h-4 w-4" /> Create workflow</button>
      </div>

      {tab === 'workflows' && (workflows.length === 0 ? <EmptyState title="No workflows yet" description="Create your first workflow or start from a ready-made template." /> : (
        <div className="overflow-hidden rounded-xl border border-[#e4ebe6] bg-white">
          <div className="overflow-x-auto"><table className="w-full min-w-[780px] border-collapse">
            <thead><tr className="bg-[#f8faf8] text-left text-[10px] uppercase tracking-wider text-[#77847c]"><th className="px-4 py-3">Workflow</th><th className="px-4 py-3">Trigger</th><th className="px-4 py-3">Workspace</th><th className="px-4 py-3">Runs</th><th className="px-4 py-3">Last run</th><th className="px-4 py-3">Status</th><th className="px-4 py-3 text-right">Actions</th></tr></thead>
            <tbody className="divide-y divide-[#edf1ee] text-xs">{workflows.map((wf: any) => <tr key={wf.id} className="hover:bg-[#fbfdfb]">
              <td className="px-4 py-3"><strong className="block text-[#15221b]">{wf.name}</strong><span className="text-[11px] text-[#718078]">{wf.actionSummary}</span></td>
              <td className="px-4 py-3 text-[#33453a]">{triggerOptions.find((t) => t.value === wf.triggerEvent)?.label || wf.triggerEvent}</td>
              <td className="px-4 py-3 text-[#52635a]">{wf.organizationName}</td><td className="px-4 py-3 tabular-nums">{wf.executionCount}</td><td className="px-4 py-3 text-[#718078]">{wf.lastRunLabel}</td>
              <td className="px-4 py-3"><StatusLabel label={wf.status} tone={wf.status === 'Active' ? 'success' : wf.status === 'Failed' ? 'danger' : 'neutral'} /></td>
              <td className="px-4 py-3 text-right"><div className="inline-flex gap-2"><button onClick={() => editWorkflow(wf)} className="rounded-lg border border-[#e2e9e4] px-3 py-1.5 font-semibold hover:bg-[#f5f8f5]">Edit</button><button onClick={() => handleToggleWorkflow(wf.id, wf.isActive)} disabled={!canWrite || !wf.isActive} title={!wf.isActive ? 'Live activation is not available yet' : 'Pause workflow'} className="rounded-lg border border-[#e2e9e4] px-3 py-1.5 font-semibold hover:bg-[#f5f8f5]">{wf.isActive ? 'Pause' : 'Draft'}</button></div></td>
            </tr>)}</tbody>
          </table></div>
        </div>
      ))}

      {tab === 'templates' && <div className="grid grid-cols-1 md:grid-cols-3 gap-4">{templates.map((template) => <div key={template.name} className="rounded-xl border border-[#e4ebe6] bg-white p-5"><div className="mb-3 flex h-9 w-9 items-center justify-center rounded-lg bg-[#eef7f0] text-[#237044]"><Sparkles className="h-4 w-4" /></div><h3 className="m-0 text-sm font-bold text-[#17251c]">{template.name}</h3><p className="mt-2 text-xs leading-5 text-[#6b7b71]">{template.detail}</p><button disabled={!canWrite} onClick={() => { setName(template.name); setTrigger(template.trigger); setSteps([{ id: uid(), type: 'action', action: template.action, label: actionOptions.find((a) => a.value === template.action)!.label, config: template.config }]); setEditingId(null); setBuilderOpen(true); }} className="mt-3 rounded-lg border border-[#dce7df] px-3 py-2 text-xs font-semibold text-[#245a38] disabled:opacity-40">Use template</button></div>)}</div>}
      {tab === 'history' && <div className="overflow-hidden rounded-xl border border-[#e4ebe6] bg-white">
        <div className="flex items-center justify-between border-b border-[#edf1ee] px-4 py-3"><div><h3 className="m-0 text-sm font-bold text-[#203329]">Recent execution records</h3><p className="m-0 mt-1 text-[11px] text-[#718078]">Latest 50 validation and workflow runs in this workspace.</p></div><button onClick={() => void loadHistory()} disabled={historyLoading} className="rounded-lg border border-[#dce5de] px-3 py-1.5 text-xs font-semibold text-[#315c3e] disabled:opacity-40">{historyLoading ? 'Refreshing…' : 'Refresh'}</button></div>
        {historyLoading ? <div className="p-8 text-center text-xs text-[#718078]">Loading execution records…</div> : executionHistory.length === 0 ? <div className="p-8 text-center"><History className="mx-auto h-7 w-7 text-[#829187]" /><p className="mt-2 text-xs text-[#718078]">No execution records yet. Save a workflow and run its validation test to create the first record.</p></div> : <div className="overflow-x-auto"><table className="w-full min-w-[640px] text-left text-xs"><thead className="bg-[#f8faf8] text-[10px] uppercase tracking-wider text-[#77847c]"><tr><th className="px-4 py-3">Run</th><th className="px-4 py-3">Trigger</th><th className="px-4 py-3">Version</th><th className="px-4 py-3">Status</th><th className="px-4 py-3">Date</th></tr></thead><tbody className="divide-y divide-[#edf1ee]">{executionHistory.map((run) => <tr key={run.id}><td className="px-4 py-3 font-mono text-[11px] text-[#52635a]">{String(run.id).slice(0, 8)}</td><td className="px-4 py-3 text-[#33453a]">{run.trigger_event === 'manual_validation' ? 'Manual validation (dry run)' : run.trigger_event}</td><td className="px-4 py-3">v{run.workflow_version}</td><td className="px-4 py-3"><StatusLabel label={run.status} tone={run.status === 'succeeded' ? 'success' : run.status === 'failed' ? 'danger' : 'neutral'} /></td><td className="px-4 py-3 text-[#718078]">{run.created_at ? new Date(run.created_at).toLocaleString() : '—'}</td></tr>)}</tbody></table></div>}
      </div>}

      <div className="mt-5 rounded-xl border border-[#e4ebe6] bg-white p-4"><div className="mb-3 flex items-center gap-2"><ShieldCheck className="h-4 w-4 text-[#247047]" /><h3 className="m-0 text-sm font-bold text-[#17251c]">Execution safety</h3></div><div className="grid grid-cols-1 gap-3 text-xs md:grid-cols-2"><div className="flex items-center justify-between border-b border-[#eef2ef] pb-2"><span className="text-[#52635a]">Organization isolation</span><strong className="text-[#16834b]">Enforced</strong></div><div className="flex items-center justify-between border-b border-[#eef2ef] pb-2"><span className="text-[#52635a]">Version snapshots</span><strong className="text-[#16834b]">Enabled</strong></div><div className="flex items-center justify-between"><span className="text-[#52635a]">External action execution</span><strong className="text-[#8a6a24]">Next stage</strong></div><div className="flex items-center justify-between"><span className="text-[#52635a]">Human approval gates</span><strong className="text-[#16834b]">Planned</strong></div></div></div>

      {builderOpen && <div className="fixed inset-0 z-[80] flex items-start justify-center overflow-y-auto bg-[#101b14]/50 p-3 sm:p-6"><div className="my-4 w-full max-w-3xl overflow-hidden rounded-2xl bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-[#e8eee9] px-5 py-4"><div><p className="m-0 text-[10px] font-bold uppercase tracking-widest text-[#64806d]">Workflow designer</p><h2 className="m-0 mt-1 text-lg font-bold text-[#17251c]">{editingId ? 'Edit workflow' : 'Create workflow'}</h2></div><button onClick={() => setBuilderOpen(false)} className="rounded-lg p-2 text-[#718078] hover:bg-[#f2f5f2]"><X className="h-5 w-5" /></button></div>
        <div className="space-y-5 p-5">
          <div><label className="mb-1.5 block text-xs font-semibold text-[#34473a]">Workflow name</label><input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. New lead follow-up" className="w-full rounded-lg border border-[#dce5de] px-3 py-2.5 text-sm outline-none focus:border-[#4a9b65]" /></div>
          <section className="rounded-xl border border-[#e2ebe4] p-4"><div className="mb-3 flex items-center gap-2"><span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#edf7ef] text-[#287344]"><Play className="h-3.5 w-3.5" /></span><div><h3 className="m-0 text-sm font-bold text-[#1b3022]">1. Choose a trigger</h3><p className="m-0 text-[11px] text-[#718078]">What event should start this workflow?</p></div></div><select value={trigger} onChange={(e) => setTrigger(e.target.value as TriggerKey)} className="w-full rounded-lg border border-[#dce5de] bg-white px-3 py-2.5 text-sm">{triggerOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select><p className="mb-0 mt-2 text-xs text-[#718078]">{currentTrigger.description}</p></section>
          <section className="rounded-xl border border-[#e2ebe4] p-4"><div className="mb-3 flex items-center gap-2"><span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#edf2fb] text-[#3b62a0]"><GitBranch className="h-3.5 w-3.5" /></span><div><h3 className="m-0 text-sm font-bold text-[#1b3022]">2. Build your steps</h3><p className="m-0 text-[11px] text-[#718078]">Add actions, conditions or delays in the order they should run.</p></div></div>
            <div className="space-y-3">{steps.map((step, index) => <div key={step.id} className="relative rounded-xl border border-[#e6ece7] bg-[#fbfcfb] p-3"><div className="mb-2 flex items-center justify-between"><div className="flex items-center gap-2"><span className="flex h-6 w-6 items-center justify-center rounded-full bg-[#eaf3ec] text-[11px] font-bold text-[#28623b]">{index + 1}</span><strong className="text-xs text-[#25372b]">{step.type === 'action' ? 'Action' : step.type === 'condition' ? 'Condition' : 'Delay'}</strong></div><div className="flex gap-1"><button onClick={() => moveStep(index, -1)} disabled={index === 0} className="rounded p-1 text-[#718078] disabled:opacity-30"><ArrowUp className="h-3.5 w-3.5" /></button><button onClick={() => moveStep(index, 1)} disabled={index === steps.length - 1} className="rounded p-1 text-[#718078] disabled:opacity-30"><ArrowDown className="h-3.5 w-3.5" /></button><button onClick={() => setSteps((current) => current.filter((s) => s.id !== step.id))} className="rounded p-1 text-[#a35a55]"><Trash2 className="h-3.5 w-3.5" /></button></div></div>
              {step.type === 'action' && <><select value={step.action} onChange={(e) => { const action = e.target.value as ActionKey; updateStep(step.id, { action, label: actionOptions.find((a) => a.value === action)!.label, config: { [actionOptions.find((a) => a.value === action)!.needs]: '' } }); }} className="mb-2 w-full rounded-lg border border-[#dce5de] bg-white px-3 py-2 text-xs">{actionOptions.map((a) => <option key={a.value} value={a.value}>{a.label}</option>)}</select><input value={step.config[actionOptions.find((a) => a.value === step.action)?.needs || 'message'] || ''} onChange={(e) => updateStep(step.id, { config: { [actionOptions.find((a) => a.value === step.action)?.needs || 'message']: e.target.value } })} placeholder={actionOptions.find((a) => a.value === step.action)?.needs === 'assignee' ? 'Team member user ID' : actionOptions.find((a) => a.value === step.action)?.needs === 'tag' ? 'Tag name' : actionOptions.find((a) => a.value === step.action)?.needs === 'title' ? 'Task title' : 'Message or content'} className="w-full rounded-lg border border-[#dce5de] bg-white px-3 py-2 text-xs" /></>}
              {step.type === 'condition' && <div className="grid grid-cols-1 gap-2 sm:grid-cols-3"><input value={step.config.field || ''} onChange={(e) => updateStep(step.id, { config: { field: e.target.value } })} placeholder="Field e.g. lead_source" className="rounded-lg border border-[#dce5de] px-2 py-2 text-xs" /><select value={step.config.operator || 'equals'} onChange={(e) => updateStep(step.id, { config: { operator: e.target.value } })} className="rounded-lg border border-[#dce5de] px-2 py-2 text-xs"><option value="equals">Equals</option><option value="contains">Contains</option><option value="not_equals">Does not equal</option></select><input value={step.config.value || ''} onChange={(e) => updateStep(step.id, { config: { value: e.target.value } })} placeholder="Value" className="rounded-lg border border-[#dce5de] px-2 py-2 text-xs" /></div>}
              {step.type === 'delay' && <div className="flex items-center gap-2"><input type="number" min="1" max="10080" value={step.config.minutes || '30'} onChange={(e) => updateStep(step.id, { config: { minutes: e.target.value } })} className="w-28 rounded-lg border border-[#dce5de] px-3 py-2 text-xs" /><span className="text-xs text-[#718078]">minutes (1–10,080)</span></div>}
            </div>)}</div>
            <div className="mt-3 flex flex-wrap gap-2"><button onClick={() => addStep('action')} className="inline-flex items-center gap-1 rounded-lg border border-[#dce5de] px-3 py-2 text-xs font-semibold text-[#315c3e]"><Plus className="h-3.5 w-3.5" /> Action</button><button onClick={() => addStep('condition')} className="inline-flex items-center gap-1 rounded-lg border border-[#dce5de] px-3 py-2 text-xs font-semibold text-[#315c3e]"><GitBranch className="h-3.5 w-3.5" /> Condition</button><button onClick={() => addStep('delay')} className="inline-flex items-center gap-1 rounded-lg border border-[#dce5de] px-3 py-2 text-xs font-semibold text-[#315c3e]"><Clock3 className="h-3.5 w-3.5" /> Delay</button></div>
          </section>
          <div className="rounded-lg bg-[#fff9e9] px-3 py-3 text-xs leading-5 text-[#795e22]"><strong>Safe draft mode:</strong> Saving does not send messages or perform external actions. The test checks and records the workflow definition only. Live execution will be enabled after the server-side runner and integration safeguards are completed.</div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#e8eee9] bg-[#fbfcfb] px-5 py-4"><button onClick={testWorkflow} disabled={!editingId || testing} className="inline-flex items-center gap-2 rounded-lg border border-[#dce5de] px-3 py-2 text-xs font-semibold text-[#315c3e] disabled:opacity-40">{testing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Activity className="h-4 w-4" />} Validate saved draft</button><div className="flex gap-2"><button onClick={() => setBuilderOpen(false)} className="rounded-lg px-3 py-2 text-xs font-semibold text-[#718078]">Cancel</button><button onClick={saveWorkflow} disabled={saving || !canWrite} className="inline-flex items-center gap-2 rounded-lg bg-[#173b28] px-4 py-2 text-xs font-semibold text-white disabled:opacity-50">{saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Save draft</button></div></div>
      </div></div>}
    </div>
  );
};
