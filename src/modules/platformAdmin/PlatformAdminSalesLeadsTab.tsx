import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Mail, Phone, RefreshCw, Users } from 'lucide-react';
import { apiRequest } from '../../services/apiClient';
import { PageHeader, StatCard, StatusLabel } from '../../components/ui/DataPrimitives';

interface SalesLead {
  id: string;
  contactId: string;
  name: string;
  email: string;
  phone: string;
  company: string;
  title: string;
  source: string;
  stage: string;
  qualificationStatus: string;
  nextFollowUp: string | null;
  nextAction: string;
  createdAt: string;
  estimatedValueMinor: number;
  currency: string;
}

interface SalesLeadsResponse {
  organizationName: string;
  total: number;
  leads: SalesLead[];
}

const formatDate = (value: string | null) => {
  if (!value) return 'Not scheduled';
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? 'Not scheduled'
    : date.toLocaleString('en-NG', { dateStyle: 'medium', timeStyle: 'short' });
};

export const PlatformAdminSalesLeadsTab: React.FC = () => {
  const [data, setData] = useState<SalesLeadsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const response = await apiRequest<SalesLeadsResponse>('/api/platform-admin/sales-leads');
      setData(response);
    } catch (err: any) {
      setError(err?.message || 'Unable to load internal CRM leads.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const newLeads = useMemo(() => (data?.leads || []).filter((lead) => lead.stage === 'New Lead').length, [data]);
  const demoLeads = useMemo(() => (data?.leads || []).filter((lead) => lead.source === 'DSP SMART Sales Page').length, [data]);

  return (
    <div className="space-y-4">
      <PageHeader
        eyebrow="DSP SMART · Internal CRM"
        title="Sales leads"
        subtitle="Demo requests are saved as contacts and opportunities in your DSP CRM internal agency workspace."
        actions={
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            className="px-3.5 py-2 rounded-lg bg-white border border-[#e6ece8] hover:bg-[#f5f8f6] text-[#33453a] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={\`w-3.5 h-3.5 \${loading ? 'animate-spin' : ''}\`} />
            Refresh leads
          </button>
        }
      />

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <StatCard label="CRM opportunities" value={data?.total ?? '—'} detail="Latest records in your internal CRM" icon={<Users className="w-4 h-4" />} />
        <StatCard label="New leads" value={data ? newLeads : '—'} detail="Awaiting initial contact" icon={<Users className="w-4 h-4" />} />
        <StatCard label="Sales page requests" value={data ? demoLeads : '—'} detail="Captured from /sale-pitch" icon={<Users className="w-4 h-4" />} />
      </div>

      {error && <div role="alert" className="rounded-lg border border-[#f5c2c2] bg-[#fff7f7] p-3 text-xs text-[#9d3434]">{error}</div>}

      <div className="rounded-[12px] border border-[#e6ece8] bg-white overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-[#edf1ee]">
          <div>
            <h3 className="m-0 text-sm font-bold text-[#15221b]">{data?.organizationName || 'DSP CRM'} · CRM pipeline</h3>
            <p className="m-0 mt-1 text-[11px] text-[#718078]">Each demo enquiry is stored as a contact and a New Lead opportunity.</p>
          </div>
          <StatusLabel label={loading ? 'Refreshing' : 'Live CRM records'} tone={loading ? 'warning' : 'success'} />
        </div>

        {loading && !data ? (
          <div className="p-8 text-center text-xs text-[#718078]">Loading your sales leads…</div>
        ) : (data?.leads || []).length === 0 ? (
          <div className="p-8 text-center">
            <Users className="mx-auto h-7 w-7 text-[#9aa89f]" />
            <p className="mt-3 text-sm font-bold text-[#15221b]">No CRM leads yet</p>
            <p className="mt-1 text-xs text-[#718078]">New requests submitted through /sale-pitch will appear here automatically.</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[980px] border-collapse">
              <thead>
                <tr className="bg-[#f8faf8] text-[#77847c] text-[10px] uppercase tracking-[0.08em]">
                  <th className="px-4 py-3 text-left font-extrabold">Lead / contact</th>
                  <th className="px-4 py-3 text-left font-extrabold">Contact details</th>
                  <th className="px-4 py-3 text-left font-extrabold">Source</th>
                  <th className="px-4 py-3 text-left font-extrabold">Pipeline stage</th>
                  <th className="px-4 py-3 text-left font-extrabold">Next action</th>
                  <th className="px-4 py-3 text-left font-extrabold">Submitted</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#edf1ee] text-xs">
                {(data?.leads || []).map((lead) => (
                  <tr key={lead.id} className="align-top hover:bg-[#fbfdfb]">
                    <td className="px-4 py-3">
                      <strong className="block text-[#15221b]">{lead.name}</strong>
                      {lead.company && <span className="mt-1 block text-[11px] text-[#718078]">{lead.company}</span>}
                      <span className="mt-1 block text-[11px] text-[#718078]">{lead.title}</span>
                    </td>
                    <td className="px-4 py-3">
                      {lead.phone && <a href={\`tel:\${lead.phone}\`} className="mb-1 inline-flex items-center gap-1.5 text-[#16834b] hover:underline"><Phone className="h-3 w-3" />{lead.phone}</a>}
                      {lead.email && <a href={\`mailto:\${lead.email}\`} className="flex items-center gap-1.5 text-[#52635a] hover:text-[#16834b]"><Mail className="h-3 w-3" />{lead.email}</a>}
                    </td>
                    <td className="px-4 py-3 text-[#52635a]">{lead.source || 'Website'}</td>
                    <td className="px-4 py-3"><StatusLabel label={lead.stage} tone={lead.stage === 'Won' ? 'success' : lead.stage === 'Lost' ? 'danger' : 'neutral'} /></td>
                    <td className="px-4 py-3 text-[#52635a]">
                      <span className="block max-w-[220px]">{lead.nextAction || 'Follow up with lead'}</span>
                      <span className="mt-1 block text-[10px] text-[#87948c]">{formatDate(lead.nextFollowUp)}</span>
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap text-[#718078]">{formatDate(lead.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      <p className="text-[11px] text-[#87948c]">The list reads directly from CRM opportunities in the internal DSP CRM workspace. It does not expose customer workspaces.</p>
    </div>
  );
};
