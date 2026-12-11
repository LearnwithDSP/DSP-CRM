import React, { useState } from 'react';
import { Send, Mail, MessageSquare, TrendingUp, Plus, ShieldAlert } from 'lucide-react';
import { useApp } from '../../contexts/AppContext';
import { apiRequest } from '../../services/apiClient';
import { PageHeader, StatCard, StatusLabel, ModalShell, EmptyState } from '../../components/ui/DataPrimitives';

export const MarketingCampaignsModule: React.FC = () => {
  const { activeOrgId, organizations, workspace, hasPermission, refreshWorkspace, showToast } =
    useApp();

  const [showCreate, setShowCreate] = useState(false);
  const [targetOrgId, setTargetOrgId] = useState(
    activeOrgId === 'all' ? organizations[0]?.id || 'org-dsp' : activeOrgId
  );
  const [name, setName] = useState('');
  const [channel, setChannel] = useState<'email' | 'whatsapp' | 'multi_channel'>('email');
  const [audienceSegment, setAudienceSegment] = useState('Opted-in Active Leads');
  const [subjectOrTemplate, setSubjectOrTemplate] = useState('');
  const [bodyContent, setBodyContent] = useState('');
  const [saving, setSaving] = useState(false);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  const campaigns = workspace?.campaigns || [];
  const integrations = workspace?.integrations || [];
  const canWriteMarketing = hasPermission('marketing.write');

  const activeCampaigns = campaigns.filter((c) => c.status === 'active').length;
  const totalSent = campaigns.reduce((s, c) => s + c.sentCount, 0);
  const totalDelivered = campaigns.reduce((s, c) => s + c.deliveredCount, 0);
  const totalClicks = campaigns.reduce((s, c) => s + c.clicksOrReplies, 0);
  const deliveryRate = totalSent > 0 ? ((totalDelivered / totalSent) * 100).toFixed(1) : '0.0';

  const handleCreateCampaign = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrMsg(null);
    setSaving(true);
    try {
      const orgToUse = activeOrgId === 'all' ? targetOrgId : activeOrgId;
      await apiRequest('/api/marketing/campaigns', {
        method: 'POST',
        headers: { 'X-Organization-Id': orgToUse },
        body: JSON.stringify({
          organizationId: orgToUse,
          name,
          channel,
          audienceSegment,
          subjectOrTemplate,
          bodyContent,
        }),
      });
      await refreshWorkspace();
      setShowCreate(false);
      setName('');
      setSubjectOrTemplate('');
      setBodyContent('');
      showToast('Campaign drafted and queued for approval.');
    } catch (err: any) {
      setErrMsg(err?.message || 'Unable to create campaign.');
    } finally {
      setSaving(false);
    }
  };

  const readinessItems = [
    {
      name: 'Email sending domain (Resend / SES)',
      status: integrations.find((i) => i.providerKey === 'email_provider')?.status || 'needs_setup',
    },
    {
      name: 'WhatsApp Business Cloud API',
      status: integrations.find((i) => i.providerKey === 'whatsapp')?.status || 'needs_setup',
    },
    {
      name: 'Meta Lead Forms webhook',
      status: integrations.find((i) => i.providerKey === 'meta_business')?.status || 'needs_setup',
    },
  ];

  return (
    <div>
      <PageHeader
        eyebrow="Multi-Channel Outreach"
        title="Marketing campaigns"
        subtitle="Plan and coordinate consent-checked email, WhatsApp, and multi-channel nurture campaigns."
        actions={
          canWriteMarketing ? (
            <button
              onClick={() => {
                setTargetOrgId(
                  activeOrgId === 'all' ? organizations[0]?.id || 'org-dsp' : activeOrgId
                );
                setShowCreate(true);
              }}
              className="px-3.5 py-2 rounded-lg bg-[#16834b] hover:bg-[#116d3e] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              New campaign
            </button>
          ) : undefined
        }
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 mb-5">
        <StatCard
          label="Active campaigns"
          value={activeCampaigns}
          detail={`${campaigns.length} total campaigns`}
          icon={<Send className="w-4 h-4" />}
        />
        <StatCard
          label="Messages delivered"
          value={totalDelivered.toLocaleString()}
          detail={`${deliveryRate}% delivery rate`}
          icon={<Mail className="w-4 h-4" />}
        />
        <StatCard
          label="Replies & clicks"
          value={totalClicks.toLocaleString()}
          detail="Attributed engagement"
          icon={<MessageSquare className="w-4 h-4" />}
        />
        <StatCard
          label="Pending sign-off"
          value={campaigns.filter((c) => c.status === 'pending_approval').length}
          detail="Approval gate active"
          icon={<TrendingUp className="w-4 h-4" />}
        />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 mb-4">
        <div className="bg-white border border-[#e6ece8] rounded-[13px] p-4 shadow-[0_10px_35px_rgba(23,49,34,0.04)]">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-[14px] font-bold text-[#15221b] m-0">Campaign performance</h3>
            <StatusLabel label="Workspace scoped" tone="neutral" />
          </div>
          {campaigns.length === 0 ? (
            <EmptyState
              title="No campaigns created yet"
              description="Draft an email or WhatsApp campaign to begin engaging opted-in leads."
            />
          ) : (
            <div className="divide-y divide-[#eff3f0]">
              {campaigns.map((cmp) => (
                <div key={cmp.id} className="py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <strong className="text-[12px] text-[#15221b] block truncate">{cmp.name}</strong>
                    <span className="text-[11px] text-[#718078] block truncate">
                      {cmp.channel.toUpperCase()} · {cmp.audienceSegment} ·{' '}
                      <span className="tabular-nums">{cmp.sentCount.toLocaleString()}</span> sent
                    </span>
                  </div>
                  <StatusLabel
                    label={cmp.status.replace('_', ' ')}
                    tone={
                      cmp.status === 'active'
                        ? 'success'
                        : cmp.status === 'pending_approval'
                        ? 'warning'
                        : 'neutral'
                    }
                  />
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="bg-white border border-[#e6ece8] rounded-[13px] p-4 shadow-[0_10px_35px_rgba(23,49,34,0.04)]">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-[14px] font-bold text-[#15221b] m-0">Channel readiness</h3>
            <span className="text-[11px] text-[#718078]">Provider verification</span>
          </div>
          <div className="space-y-4">
            {readinessItems.map((item) => {
              const ready = item.status === 'connected';
              return (
                <div key={item.name}>
                  <div className="flex items-center justify-between text-xs mb-1.5">
                    <span className="text-[#15221b] font-medium">{item.name}</span>
                    <StatusLabel
                      label={ready ? 'Connected' : 'Needs setup'}
                      tone={ready ? 'success' : 'warning'}
                    />
                  </div>
                  <div className="h-1.5 bg-[#edf1ee] rounded-full overflow-hidden">
                    <div
                      className={`h-full rounded-full ${ready ? 'bg-[#16834b]' : 'bg-[#a96a12]'}`}
                      style={{ width: ready ? '100%' : '35%' }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      <div className="bg-white border border-[#e6ece8] rounded-[13px] p-4">
        <div className="flex items-center justify-between mb-2">
          <div className="flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-[#a96a12]" />
            <h3 className="text-[14px] font-bold text-[#15221b] m-0">
              Consent & messaging governance
            </h3>
          </div>
          <StatusLabel label="Approval required" tone="warning" />
        </div>
        <p className="text-xs text-[#718078] m-0">
          Every drafted campaign automatically enters the workspace approval queue and skips unsubscribed or unverified contacts before external provider dispatch.
        </p>
      </div>

      <ModalShell
        isOpen={showCreate}
        title="Draft marketing campaign"
        subtitle="Creates a consent-checked campaign draft and submits an approval task."
        onClose={() => setShowCreate(false)}
      >
        <form onSubmit={handleCreateCampaign} className="space-y-3">
          {errMsg && (
            <div className="p-2.5 rounded-lg bg-[#fff0f0] border border-[#f5c2c2] text-[#b34848] text-xs">
              {errMsg}
            </div>
          )}
          {activeOrgId === 'all' && (
            <div>
              <label className="block text-[11px] font-bold text-[#69776e] mb-1">Workspace</label>
              <select
                value={targetOrgId}
                onChange={(e) => setTargetOrgId(e.target.value)}
                className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none"
              >
                {organizations.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-bold text-[#69776e] mb-1">
                Campaign name
              </label>
              <input
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. January Enrollment Reactivation"
                className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none focus:border-[#16834b]"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-[#69776e] mb-1">Channel</label>
              <select
                value={channel}
                onChange={(e) =>
                  setChannel(e.target.value as 'email' | 'whatsapp' | 'multi_channel')
                }
                className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none"
              >
                <option value="email">Email</option>
                <option value="whatsapp">WhatsApp Template</option>
                <option value="multi_channel">Multi-Channel</option>
              </select>
            </div>
          </div>
          <div>
            <label className="block text-[11px] font-bold text-[#69776e] mb-1">
              Audience segment
            </label>
            <input
              value={audienceSegment}
              onChange={(e) => setAudienceSegment(e.target.value)}
              className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none focus:border-[#16834b]"
            />
          </div>
          <div>
            <label className="block text-[11px] font-bold text-[#69776e] mb-1">
              Subject line / template identifier
            </label>
            <input
              value={subjectOrTemplate}
              onChange={(e) => setSubjectOrTemplate(e.target.value)}
              placeholder="e.g. Welcome to your growth roadmap"
              className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none focus:border-[#16834b]"
            />
          </div>
          <div>
            <label className="block text-[11px] font-bold text-[#69776e] mb-1">Message body</label>
            <textarea
              rows={3}
              value={bodyContent}
              onChange={(e) => setBodyContent(e.target.value)}
              placeholder="Write your message draft..."
              className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none focus:border-[#16834b]"
            />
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
              {saving ? 'Submitting...' : 'Submit for approval'}
            </button>
          </div>
        </form>
      </ModalShell>
    </div>
  );
};
