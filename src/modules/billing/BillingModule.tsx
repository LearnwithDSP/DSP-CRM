import React from 'react';
import { CreditCard, Layers, Users, CheckCircle2 } from 'lucide-react';
import { useApp } from '../../contexts/AppContext';
import { formatMoneyMinor } from '../../services/apiClient';
import { PageHeader, StatCard, StatusLabel } from '../../components/ui/DataPrimitives';

export const BillingModule: React.FC = () => {
  const { organizations, plans, workspace } = useApp();

  const clientOrgs = organizations.filter((o) => o.organizationType === 'client');
  const saasOrgs = clientOrgs.filter((o) => o.commercialModel === 'self_service');
  const agencyOrgs = clientOrgs.filter((o) => o.commercialModel === 'agency_managed');
  const hybridOrgs = clientOrgs.filter((o) => o.commercialModel === 'hybrid');

  const totalMonthlyMinor = clientOrgs.reduce((s, o) => s + o.monthlyValueMinor, 0);
  const pendingInvoicesMinor = (workspace?.financeTransactions || [])
    .filter((t) => t.status === 'pending')
    .reduce((s, t) => s + t.amountMinor, 0);

  return (
    <div>
      <PageHeader
        eyebrow="Commercial Architecture"
        title="Plans & billing"
        subtitle="Track SaaS subscription plans, agency service retainers, hybrid packages, and workspace commercial entitlements."
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 mb-5">
        <StatCard
          label="Monthly recurring value"
          value={formatMoneyMinor(totalMonthlyMinor)}
          detail="Across client retainers & SaaS"
          icon={<CreditCard className="w-4 h-4" />}
        />
        <StatCard
          label="Agency managed clients"
          value={agencyOrgs.length}
          detail="Full DSP Academy delivery"
          icon={<Users className="w-4 h-4" />}
        />
        <StatCard
          label="Hybrid & self-service"
          value={hybridOrgs.length + saasOrgs.length}
          detail={`${hybridOrgs.length} hybrid · ${saasOrgs.length} self-serve`}
          icon={<Layers className="w-4 h-4" />}
        />
        <StatCard
          label="Pending invoices"
          value={formatMoneyMinor(pendingInvoicesMinor)}
          detail="Reconciliation queue"
          icon={<CheckCircle2 className="w-4 h-4" />}
          tone={pendingInvoicesMinor > 0 ? 'warning' : 'default'}
        />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 mb-4">
        <div className="bg-white border border-[#e6ece8] rounded-[13px] p-4 shadow-[0_10px_35px_rgba(23,49,34,0.04)]">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-[14px] font-bold text-[#15221b] m-0">SaaS subscription plans</h3>
            <span className="text-[11px] text-[#718078]">Entitlement tiers</span>
          </div>
          <div className="divide-y divide-[#eff3f0]">
            {plans.map((pl) => (
              <div key={pl.id} className="py-2.5 flex items-center justify-between gap-3">
                <div>
                  <strong className="text-xs text-[#15221b] block">{pl.name}</strong>
                  <span className="text-[11px] text-[#718078]">
                    {pl.summary} · {pl.limits.users} users · {pl.limits.contacts.toLocaleString()} contacts
                  </span>
                </div>
                <strong className="text-xs font-mono-num tabular-nums text-[#16834b] shrink-0">
                  {pl.monthlyPriceMinor === 0
                    ? 'Custom'
                    : `${formatMoneyMinor(pl.monthlyPriceMinor, pl.currency)} / mo`}
                </strong>
              </div>
            ))}
          </div>
        </div>

        <div className="bg-white border border-[#e6ece8] rounded-[13px] p-4 shadow-[0_10px_35px_rgba(23,49,34,0.04)]">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-[14px] font-bold text-[#15221b] m-0">Commercial model mix</h3>
            <StatusLabel label={`${organizations.length} total orgs`} tone="neutral" />
          </div>
          <div className="space-y-4 text-xs">
            {[
              { label: 'Agency managed', count: agencyOrgs.length },
              { label: 'Hybrid (Shared delivery)', count: hybridOrgs.length },
              { label: 'Self-service SaaS', count: saasOrgs.length },
            ].map((row) => {
              const pct =
                clientOrgs.length > 0 ? Math.round((row.count / clientOrgs.length) * 100) : 0;
              return (
                <div key={row.label}>
                  <div className="flex justify-between mb-1.5">
                    <span className="text-[#15221b] font-medium">{row.label}</span>
                    <strong className="font-mono-num tabular-nums">
                      {row.count} clients ({pct}%)
                    </strong>
                  </div>
                  <div className="h-1.5 bg-[#edf1ee] rounded-full overflow-hidden">
                    <div className="h-full bg-[#16834b] rounded-full" style={{ width: `${pct}%` }} />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      <div className="bg-white border border-[#e6ece8] rounded-[11px] overflow-x-auto">
        <table className="w-full border-collapse min-w-[680px]">
          <thead>
            <tr className="bg-[#f8faf8] text-[#77847c] text-[10px] uppercase tracking-[0.08em]">
              <th className="text-left px-4 py-3 font-extrabold">Organization</th>
              <th className="text-left px-4 py-3 font-extrabold">Commercial model</th>
              <th className="text-left px-4 py-3 font-extrabold">Monthly billing</th>
              <th className="text-left px-4 py-3 font-extrabold">Entitled modules</th>
              <th className="text-left px-4 py-3 font-extrabold">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#edf1ee] text-xs">
            {organizations.map((org) => (
              <tr key={org.id} className="hover:bg-[#fbfdfb]">
                <td className="px-4 py-3 font-bold text-[#15221b]">{org.name}</td>
                <td className="px-4 py-3 capitalize text-[#33453a]">
                  {org.commercialModel.replace('_', ' ')}
                </td>
                <td className="px-4 py-3 font-mono-num tabular-nums font-bold text-[#15221b]">
                  {org.organizationType === 'internal'
                    ? 'Internal'
                    : formatMoneyMinor(org.monthlyValueMinor, org.currency)}
                </td>
                <td className="px-4 py-3 text-[#718078] tabular-nums">
                  {org.entitledModules.length} modules active
                </td>
                <td className="px-4 py-3">
                  <StatusLabel
                    label={org.status}
                    tone={org.status === 'active' ? 'success' : 'warning'}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};
