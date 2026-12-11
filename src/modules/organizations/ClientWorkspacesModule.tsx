import React, { useState } from 'react';
import { Building2, Layers, UserCheck, ArrowRight, Plus, Search } from 'lucide-react';
import { useApp } from '../../contexts/AppContext';
import { apiRequest, formatMoneyMinor } from '../../services/apiClient';
import { PageHeader, StatCard, StatusLabel, ModalShell, EmptyState } from '../../components/ui/DataPrimitives';
import type { CommercialModel, Organization } from '../../types/dspSmart';

export const ClientWorkspacesModule: React.FC = () => {
  const { user, organizations, switchOrganization, setCurrentSection, refreshWorkspace, showToast } =
    useApp();

  const [query, setQuery] = useState('');
  const [modelFilter, setModelFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [showCreate, setShowCreate] = useState(false);

  const [name, setName] = useState('');
  const [industry, setIndustry] = useState('');
  const [commercialModel, setCommercialModel] = useState<CommercialModel>('agency_managed');
  const [monthlyValueNaira, setMonthlyValueNaira] = useState('500000');
  const [saving, setSaving] = useState(false);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  const filtered = organizations.filter((org) => {
    const matchesQ =
      !query.trim() ||
      org.name.toLowerCase().includes(query.toLowerCase()) ||
      org.industry.toLowerCase().includes(query.toLowerCase());
    const matchesModel = modelFilter === 'all' || org.commercialModel === modelFilter;
    const matchesStatus = statusFilter === 'all' || org.status === statusFilter;
    return matchesQ && matchesModel && matchesStatus;
  });

  const agencyCount = organizations.filter((o) => o.commercialModel === 'agency_managed').length;
  const hybridCount = organizations.filter((o) => o.commercialModel === 'hybrid').length;
  const selfCount = organizations.filter((o) => o.commercialModel === 'self_service').length;

  const handleOpenWorkspace = async (orgId: string) => {
    await switchOrganization(orgId);
    setCurrentSection('dashboard');
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrMsg(null);
    setSaving(true);
    try {
      const created = await apiRequest<Organization>('/api/workspaces', {
        method: 'POST',
        body: JSON.stringify({
          name,
          industry,
          commercialModel,
          monthlyValueNaira: Number(monthlyValueNaira || 0),
        }),
      });
      await refreshWorkspace();
      setShowCreate(false);
      setName('');
      setIndustry('');
      showToast(`Workspace "${created.name}" provisioned.`);
    } catch (err: any) {
      setErrMsg(err?.message || 'Could not create workspace.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div>
      <PageHeader
        eyebrow="Multi-Tenant Directory"
        title="Client workspaces"
        subtitle="Manage client organizations, hybrid agency-client service models, and isolated workspace access."
        actions={
          user?.isPlatformSuperAdmin ? (
            <button
              onClick={() => setShowCreate(true)}
              className="px-3.5 py-2 rounded-lg bg-[#16834b] hover:bg-[#116d3e] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              Create workspace
            </button>
          ) : undefined
        }
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 mb-5">
        <StatCard
          label="Total organizations"
          value={organizations.length}
          detail="Isolated tenant records"
          icon={<Building2 className="w-4 h-4" />}
        />
        <StatCard
          label="Agency managed"
          value={agencyCount}
          detail="Full DSP Academy execution"
          icon={<UserCheck className="w-4 h-4" />}
        />
        <StatCard
          label="Hybrid clients"
          value={hybridCount}
          detail="Shared delivery model"
          icon={<Layers className="w-4 h-4" />}
        />
        <StatCard
          label="Self-service SaaS"
          value={selfCount}
          detail="Independent tenant teams"
          icon={<Building2 className="w-4 h-4" />}
        />
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-2.5 mb-4">
        <div className="relative min-w-[220px]">
          <Search className="w-3.5 h-3.5 text-[#718078] absolute left-3 top-2.5 pointer-events-none" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search organizations…"
            className="w-full border border-[#e6ece8] rounded-lg pl-8 pr-3 py-2 text-xs bg-white outline-none focus:border-[#16834b]"
          />
        </div>
        <select
          value={modelFilter}
          onChange={(e) => setModelFilter(e.target.value)}
          className="border border-[#e6ece8] rounded-lg px-3 py-2 text-xs bg-white outline-none cursor-pointer"
        >
          <option value="all">All relationship models</option>
          <option value="internal">Internal</option>
          <option value="agency_managed">Agency managed</option>
          <option value="hybrid">Hybrid</option>
          <option value="self_service">Self-service</option>
        </select>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="border border-[#e6ece8] rounded-lg px-3 py-2 text-xs bg-white outline-none cursor-pointer"
        >
          <option value="all">All statuses</option>
          <option value="active">Active</option>
          <option value="trial">Trial</option>
          <option value="suspended">Suspended</option>
        </select>
      </div>

      {filtered.length === 0 ? (
        <EmptyState
          title="No matching organizations"
          description="Try clearing your search or relationship filter."
        />
      ) : (
        <div className="bg-white border border-[#e6ece8] rounded-[11px] overflow-x-auto">
          <table className="w-full border-collapse min-w-[700px]">
            <thead>
              <tr className="bg-[#f8faf8] text-[#77847c] text-[10px] uppercase tracking-[0.08em]">
                <th className="text-left px-4 py-3 font-extrabold">Organization</th>
                <th className="text-left px-4 py-3 font-extrabold">Commercial model</th>
                <th className="text-left px-4 py-3 font-extrabold">Status</th>
                <th className="text-left px-4 py-3 font-extrabold">Monthly value</th>
                <th className="text-left px-4 py-3 font-extrabold">Autonomy mode</th>
                <th className="text-right px-4 py-3 font-extrabold">Workspace</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#edf1ee] text-xs">
              {filtered.map((org) => (
                <tr key={org.id} className="hover:bg-[#fbfdfb]">
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2.5">
                      <div className="w-8 h-8 rounded-[9px] bg-[#edf6f0] text-[#17683c] flex items-center justify-center font-extrabold text-[11px] shrink-0">
                        {org.name.slice(0, 1).toUpperCase()}
                      </div>
                      <div>
                        <strong className="text-[#15221b] block">{org.name}</strong>
                        <span className="text-[11px] text-[#718078]">{org.industry}</span>
                      </div>
                    </div>
                  </td>
                  <td className="px-4 py-3 text-[#33453a] capitalize">
                    {org.commercialModel.replace('_', ' ')}
                  </td>
                  <td className="px-4 py-3">
                    <StatusLabel
                      label={org.status.toUpperCase()}
                      tone={
                        org.status === 'active'
                          ? 'success'
                          : org.status === 'trial'
                          ? 'warning'
                          : 'danger'
                      }
                    />
                  </td>
                  <td className="px-4 py-3 font-mono-num tabular-nums font-semibold text-[#15221b]">
                    {org.monthlyValueMinor === 0
                      ? 'Internal / Trial'
                      : formatMoneyMinor(org.monthlyValueMinor, org.currency)}
                  </td>
                  <td className="px-4 py-3 text-[#718078] capitalize">
                    {org.autonomyMode.replace(/_/g, ' ')}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <button
                      onClick={() => handleOpenWorkspace(org.id)}
                      className="px-3 py-1.5 rounded-lg border border-[#e6ece8] bg-white hover:bg-[#eaf5ee] hover:text-[#16834b] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                    >
                      Open workspace
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="mt-4 p-3.5 rounded-[10px] bg-[#f5f9f6] border border-dashed border-[#cddbd1] text-xs text-[#63736a]">
        Every workspace has isolated contacts, integrations, campaigns, AI knowledge, team permissions, and usage. Agency access requires an active client relationship and explicit staff assignment.
      </div>

      <ModalShell
        isOpen={showCreate}
        title="Create client workspace"
        subtitle="Set up a new isolated client organization and assign commercial entitlements."
        onClose={() => setShowCreate(false)}
      >
        <form onSubmit={handleCreate} className="space-y-3">
          {errMsg && (
            <div className="p-2.5 rounded-lg bg-[#fff0f0] border border-[#f5c2c2] text-[#b34848] text-xs">
              {errMsg}
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-bold text-[#69776e] mb-1">
                Organization name
              </label>
              <input
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Emerald Properties"
                className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none focus:border-[#16834b]"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-[#69776e] mb-1">Industry</label>
              <input
                value={industry}
                onChange={(e) => setIndustry(e.target.value)}
                placeholder="e.g. Real estate"
                className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none focus:border-[#16834b]"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-[#69776e] mb-1">
                Commercial model
              </label>
              <select
                value={commercialModel}
                onChange={(e) => setCommercialModel(e.target.value as CommercialModel)}
                className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none focus:border-[#16834b]"
              >
                <option value="agency_managed">Agency managed</option>
                <option value="hybrid">Hybrid</option>
                <option value="self_service">Self-service</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-bold text-[#69776e] mb-1">
                Monthly retainer / SaaS fee (NGN)
              </label>
              <input
                type="number"
                min={0}
                value={monthlyValueNaira}
                onChange={(e) => setMonthlyValueNaira(e.target.value)}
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
              {saving ? 'Provisioning...' : 'Create workspace'}
            </button>
          </div>
        </form>
      </ModalShell>
    </div>
  );
};
