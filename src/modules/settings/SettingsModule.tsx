import React, { useState, useEffect } from 'react';
import { Settings, ShieldCheck } from 'lucide-react';
import { useApp } from '../../contexts/AppContext';
import { apiRequest } from '../../services/apiClient';
import { PageHeader, StatusLabel } from '../../components/ui/DataPrimitives';
import { isComingSoonSection } from '../../utils/sectionAvailability';
import type { CurrencyCode, Organization } from '../../types/dspSmart';

const ALL_MODULE_OPTIONS = [
  { key: 'crm', label: 'CRM & Pipeline' },
  { key: 'marketing', label: 'Marketing Campaigns' },
  { key: 'content', label: 'AI Content Studio' },
  { key: 'ads', label: 'Advertising Manager' },
  { key: 'programmatic', label: 'Programmatic DSP' },
  { key: 'publishers', label: 'Publisher Network' },
  { key: 'inventory', label: 'Ad Inventory' },
  { key: 'supply', label: 'Supply Partners' },
  { key: 'inbox', label: 'Unified Inbox' },
  { key: 'ai', label: 'DSP AI Brain' },
  { key: 'automation', label: 'Automations' },
  { key: 'finance', label: 'Finance & Ledger' },
  { key: 'integrations', label: 'Integrations' },
  { key: 'imports', label: 'Data Import Centre' },
  { key: 'reports', label: 'Reports & Analytics' },
];

export const SettingsModule: React.FC = () => {
  const {
    activeOrgId,
    activeOrganization,
    workspace,
    hasPermission,
    setCurrentSection,
    refreshWorkspace,
    showToast,
  } = useApp();

  const [name, setName] = useState(activeOrganization?.name || '');
  const [industry, setIndustry] = useState(activeOrganization?.industry || '');
  const [timezone, setTimezone] = useState(activeOrganization?.timezone || 'Africa/Lagos');
  const [currency, setCurrency] = useState<CurrencyCode>(activeOrganization?.currency || 'NGN');
  const [autonomyMode, setAutonomyMode] = useState<Organization['autonomyMode']>(
    activeOrganization?.autonomyMode || 'draft_and_approve'
  );
  const [entitledModules, setEntitledModules] = useState<string[]>(
    activeOrganization?.entitledModules || []
  );
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (activeOrganization) {
      setName(activeOrganization.name);
      setIndustry(activeOrganization.industry);
      setTimezone(activeOrganization.timezone);
      setCurrency(activeOrganization.currency);
      setAutonomyMode(activeOrganization.autonomyMode);
      setEntitledModules(activeOrganization.entitledModules);
    }
  }, [activeOrganization]);

  const canManage = hasPermission('org.manage');
  const auditLogs = workspace?.auditLogs || [];

  const toggleModule = (modKey: string) => {
    setEntitledModules((prev) =>
      prev.includes(modKey) ? prev.filter((k) => k !== modKey) : [...prev, modKey]
    );
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeOrganization || activeOrgId === 'all') return;
    setSaving(true);
    try {
      await apiRequest('/api/settings/organization', {
        method: 'PATCH',
        headers: { 'X-Organization-Id': activeOrganization.id },
        body: JSON.stringify({
          organizationId: activeOrganization.id,
          name,
          industry,
          timezone,
          currency,
          autonomyMode,
          entitledModules,
        }),
      });
      await refreshWorkspace();
      showToast('Workspace settings saved.');
    } catch (err: any) {
      showToast(err?.message || 'Unable to save settings.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div>
      <PageHeader
        eyebrow="Workspace Configuration & Audit Trail"
        title="Settings"
        subtitle="Configure organization defaults, AI autonomy guardrails, module entitlements, and inspect the audit trail."
        actions={
          <button
            onClick={() => setCurrentSection('ads')}
            className="px-3.5 py-2 rounded-lg bg-[#eaf5ee] border border-[#d4ebdc] hover:bg-[#dcefe3] text-[#17683c] text-xs font-bold cursor-pointer whitespace-nowrap"
          >
            Open Paddy Brand &amp; Assets
          </button>
        }
      />

      <div className="grid grid-cols-1 lg:grid-cols-[1.2fr_1fr] gap-4">
        <div className="bg-white border border-[#e6ece8] rounded-[13px] p-5 shadow-[0_10px_35px_rgba(23,49,34,0.04)]">
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-2">
              <Settings className="w-4 h-4 text-[#16834b]" />
              <h3 className="text-[14px] font-bold text-[#15221b] m-0">
                Organization profile & entitlements
              </h3>
            </div>
            {activeOrgId === 'all' && (
              <StatusLabel label="Select single workspace" tone="warning" />
            )}
          </div>

          {activeOrgId === 'all' || !activeOrganization ? (
            <p className="text-xs text-[#718078]">
              Switch to a specific workspace in the left sidebar to modify its settings and module entitlements.
            </p>
          ) : (
            <form onSubmit={handleSave} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-[#69776e] mb-1">
                    Workspace name
                  </label>
                  <input
                    required
                    disabled={!canManage}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none focus:border-[#16834b] disabled:bg-[#f8faf8]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-[#69776e] mb-1">Industry</label>
                  <input
                    disabled={!canManage}
                    value={industry}
                    onChange={(e) => setIndustry(e.target.value)}
                    className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none focus:border-[#16834b] disabled:bg-[#f8faf8]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-[#69776e] mb-1">Timezone</label>
                  <select
                    disabled={!canManage}
                    value={timezone}
                    onChange={(e) => setTimezone(e.target.value)}
                    className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none"
                  >
                    <option value="Africa/Lagos">Africa/Lagos (WAT)</option>
                    <option value="Europe/London">Europe/London (GMT/BST)</option>
                    <option value="America/New_York">America/New_York (EST)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-[#69776e] mb-1">Currency</label>
                  <select
                    disabled={!canManage}
                    value={currency}
                    onChange={(e) => setCurrency(e.target.value as CurrencyCode)}
                    className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none"
                  >
                    <option value="NGN">NGN (₦ · Nigeria)</option>
                    <option value="GHS">GHS (GH₵ · Ghana)</option>
                    <option value="KES">KES (KSh · Kenya)</option>
                    <option value="ZAR">ZAR (R · South Africa)</option>
                    <option value="USD">USD ($ · Global)</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-[#69776e] mb-1">
                  DSP AI Autonomy Policy
                </label>
                <select
                  disabled={!canManage}
                  value={autonomyMode}
                  onChange={(e) => setAutonomyMode(e.target.value as any)}
                  className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none"
                >
                  <option value="suggest_only">Suggest only (Read & advise)</option>
                  <option value="draft_and_approve">Draft & approve (Recommended)</option>
                  <option value="execute_approved">Execute pre-approved templates</option>
                  <option value="auto_routine">Auto routine (Low-risk CRM actions)</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-[#69776e] mb-2">
                  Entitled modules
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {ALL_MODULE_OPTIONS.map((mod) => {
                    const checked = entitledModules.includes(mod.key);
                    const locked = isComingSoonSection(mod.key, workspace);
                    return (
                      <label
                        key={mod.key}
                        className={`flex items-center gap-2 p-2 rounded-lg border text-xs cursor-pointer ${
                          checked
                            ? 'border-[#16834b] bg-[#f5fbf7] text-[#15221b]'
                            : 'border-[#e6ece8] bg-white text-[#718078]'
                        }`}
                      >
                        <input
                          type="checkbox"
                          disabled={!canManage || locked}
                          checked={checked}
                          onChange={() => toggleModule(mod.key)}
                          className="accent-[#16834b]"
                        />
                        <span className="truncate">{mod.label}{locked ? ' · Coming soon (locked)' : ''}</span>
                      </label>
                    );
                  })}
                </div>
              </div>

              {canManage && (
                <div className="flex justify-end pt-3 border-t border-[#e6ece8]">
                  <button
                    type="submit"
                    disabled={saving}
                    className="px-4 py-2 rounded-lg bg-[#16834b] hover:bg-[#116d3e] text-white text-xs font-bold disabled:opacity-60 cursor-pointer"
                  >
                    {saving ? 'Saving...' : 'Save workspace settings'}
                  </button>
                </div>
              )}
            </form>
          )}
        </div>

        {/* Audit Logs */}
        <div className="bg-white border border-[#e6ece8] rounded-[13px] p-5 shadow-[0_10px_35px_rgba(23,49,34,0.04)]">
          <div className="flex items-center justify-between mb-3">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-[#16834b]" />
              <h3 className="text-[14px] font-bold text-[#15221b] m-0">Security audit log</h3>
            </div>
            <StatusLabel label={`${auditLogs.length} events`} tone="neutral" />
          </div>
          <div className="divide-y divide-[#eff3f0] max-h-[460px] overflow-y-auto">
            {auditLogs.map((log) => (
              <div key={log.id} className="py-2.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <strong className="text-[#15221b] font-mono-num text-[11px]">{log.action}</strong>
                  <span className="text-[10px] text-[#718078] tabular-nums">
                    {log.createdAt.slice(0, 16).replace('T', ' ')}
                  </span>
                </div>
                <p className="text-[11px] text-[#52635a] m-0 mt-0.5">{log.details}</p>
                <span className="text-[10px] text-[#89968e]">
                  Actor: {log.actorName} · {log.entityType}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
