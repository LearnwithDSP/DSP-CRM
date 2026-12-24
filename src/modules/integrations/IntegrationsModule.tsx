import React, { useState } from 'react';
import { Plug, ShieldCheck } from 'lucide-react';
import { useApp } from '../../contexts/AppContext';
import { apiRequest } from '../../services/apiClient';
import { PageHeader, StatusLabel, EmptyState } from '../../components/ui/DataPrimitives';

export const IntegrationsModule: React.FC = () => {
  const {
    activeOrganization,
    activeOrgId,
    workspace,
    showToast,
    hasPermission,
    refreshWorkspace,
    metaOAuthNotice,
    dismissMetaOAuthNotice,
  } = useApp();
  const [connectingMeta, setConnectingMeta] = useState(false);
  const [disconnectingMeta, setDisconnectingMeta] = useState(false);
  const [confirmDisconnectMeta, setConfirmDisconnectMeta] = useState(false);
  const [connectingGmail, setConnectingGmail] = useState(false);
  const [loadingAccounts, setLoadingAccounts] = useState(false);
  const [savingAccount, setSavingAccount] = useState(false);
  const [metaAccounts, setMetaAccounts] = useState<{ accountId: string; name: string; currency: string | null; timezone: string | null; selected: boolean }[]>([]);
  const [selectedAccountId, setSelectedAccountId] = useState('');
  const [connectingTikTokAds, setConnectingTikTokAds] = useState(false);
  const [loadingTikTokAdvertisers, setLoadingTikTokAdvertisers] = useState(false);
  const [savingTikTokAdvertiser, setSavingTikTokAdvertiser] = useState(false);
  const [tiktokAdvertisers, setTikTokAdvertisers] = useState<{ advertiserId: string; selected: boolean }[]>([]);
  const [selectedTikTokAdvertiserId, setSelectedTikTokAdvertiserId] = useState('');
  const [loadingTikTokCampaigns, setLoadingTikTokCampaigns] = useState(false);
  const [tiktokCampaigns, setTikTokCampaigns] = useState<any[]>([]);
  const [loadingTikTokReport, setLoadingTikTokReport] = useState(false);
  const [tiktokReport, setTikTokReport] = useState<any[]>([]);
  const [tiktokStartDate, setTikTokStartDate] = useState(() => new Date(Date.now() - 6 * 86400000).toISOString().slice(0, 10));
  const [tiktokEndDate, setTikTokEndDate] = useState(() => new Date().toISOString().slice(0, 10));
  const canManageIntegrations = hasPermission('integrations.write');

  const connectMeta = async () => {
    if (activeOrgId === 'all' || !canManageIntegrations || connectingMeta) return;
    setConnectingMeta(true);
    try {
      const result = await apiRequest<{ authorizationUrl: string }>(
        `/api/integrations/meta/oauth/start?organizationId=${encodeURIComponent(activeOrgId)}`
      );
      if (!result.authorizationUrl || !result.authorizationUrl.startsWith('https://www.facebook.com/')) {
        throw new Error('Meta returned an invalid authorization destination.');
      }
      window.location.assign(result.authorizationUrl);
    } catch (error: any) {
      showToast(error?.message || 'Unable to start Meta connection.');
      setConnectingMeta(false);
    }
  };

  const connectGmail = async () => {
    if (activeOrgId === 'all' || !canManageIntegrations || connectingGmail) return;
    setConnectingGmail(true);
    try {
      const result = await apiRequest<{ authorizationUrl: string }>(
        `/api/integrations/google_gmail/oauth/start?organizationId=${encodeURIComponent(activeOrgId)}`
      );
      if (!result.authorizationUrl || !result.authorizationUrl.startsWith('https://accounts.google.com/')) {
        throw new Error('Google returned an invalid authorization destination.');
      }
      window.location.assign(result.authorizationUrl);
    } catch (error: any) {
      showToast(error?.message || 'Unable to start Gmail connection.');
      setConnectingGmail(false);
    }
  };

  const connectTikTokAds = async () => {
    if (activeOrgId === 'all' || !canManageIntegrations || connectingTikTokAds) return;
    setConnectingTikTokAds(true);
    try {
      const result = await apiRequest<{ authorizationUrl: string }>(
        `/api/integrations/tiktok_ads/oauth/start?organizationId=${encodeURIComponent(activeOrgId)}`,
        { headers: { 'X-Organization-Id': activeOrgId } }
      );
      const authorization = new URL(result.authorizationUrl);
      if (authorization.protocol !== 'https:' || !authorization.hostname.endsWith('tiktok.com')) {
        throw new Error('TikTok returned an invalid advertiser authorization URL.');
      }
      window.location.assign(authorization.toString());
    } catch (error: any) {
      showToast(error?.message || 'Unable to start TikTok Ads authorization.');
      setConnectingTikTokAds(false);
    }
  };

  const loadTikTokAdvertisers = async () => {
    if (activeOrgId === 'all' || !canManageIntegrations || loadingTikTokAdvertisers) return;
    setLoadingTikTokAdvertisers(true);
    try {
      const result = await apiRequest<{
        advertisers: { advertiserId: string; selected: boolean }[];
        selectedAdvertiserId: string | null;
      }>('/api/integrations/tiktok_ads/advertisers', { headers: { 'X-Organization-Id': activeOrgId } });
      setTikTokAdvertisers(result.advertisers || []);
      setSelectedTikTokAdvertiserId(result.selectedAdvertiserId || result.advertisers?.find((item) => item.selected)?.advertiserId || result.advertisers?.[0]?.advertiserId || '');
      if (!result.advertisers?.length) showToast('No TikTok advertiser accounts are authorized for this workspace.');
    } catch (error: any) {
      showToast(error?.message || 'Unable to load TikTok advertiser accounts.');
    } finally {
      setLoadingTikTokAdvertisers(false);
    }
  };

  const saveTikTokAdvertiser = async () => {
    if (!selectedTikTokAdvertiserId || activeOrgId === 'all' || !canManageIntegrations || savingTikTokAdvertiser) return;
    setSavingTikTokAdvertiser(true);
    try {
      await apiRequest('/api/integrations/tiktok_ads/advertisers/select', {
        method: 'POST',
        headers: { 'X-Organization-Id': activeOrgId },
        body: JSON.stringify({ advertiserId: selectedTikTokAdvertiserId }),
      });
      showToast('TikTok advertiser account selected for this workspace.');
      await refreshWorkspace();
      await loadTikTokAdvertisers();
    } catch (error: any) {
      showToast(error?.message || 'Unable to select this TikTok advertiser.');
    } finally {
      setSavingTikTokAdvertiser(false);
    }
  };

  const loadTikTokCampaigns = async () => {
    if (activeOrgId === 'all' || !selectedTikTokAdvertiserId || loadingTikTokCampaigns) return;
    setLoadingTikTokCampaigns(true);
    try {
      const result = await apiRequest<{ campaigns: any[] }>(
        `/api/integrations/tiktok_ads/campaigns?advertiserId=${encodeURIComponent(selectedTikTokAdvertiserId)}`,
        { headers: { 'X-Organization-Id': activeOrgId } }
      );
      setTikTokCampaigns(result.campaigns || []);
    } catch (error: any) {
      showToast(error?.message || 'Unable to retrieve TikTok campaigns.');
    } finally {
      setLoadingTikTokCampaigns(false);
    }
  };

  const updateTikTokCampaign = async (campaignId: string, operationStatus: 'ENABLE' | 'DISABLE') => {
    if (activeOrgId === 'all' || !selectedTikTokAdvertiserId) return;
    try {
      await apiRequest('/api/integrations/tiktok_ads/campaigns/status', {
        method: 'POST',
        headers: { 'X-Organization-Id': activeOrgId },
        body: JSON.stringify({
          advertiserId: selectedTikTokAdvertiserId,
          campaignIds: [campaignId],
          operationStatus,
        }),
      });
      showToast(operationStatus === 'DISABLE' ? 'TikTok campaign paused.' : 'TikTok campaign resumed.');
      await loadTikTokCampaigns();
    } catch (error: any) {
      showToast(error?.message || 'Unable to update TikTok campaign status.');
    }
  };

  const loadTikTokReport = async () => {
    if (activeOrgId === 'all' || !selectedTikTokAdvertiserId || loadingTikTokReport) return;
    setLoadingTikTokReport(true);
    try {
      const query = new URLSearchParams({
        advertiserId: selectedTikTokAdvertiserId,
        startDate: tiktokStartDate,
        endDate: tiktokEndDate,
      });
      const result = await apiRequest<{ rows: any[] }>(
        `/api/integrations/tiktok_ads/report?${query.toString()}`,
        { headers: { 'X-Organization-Id': activeOrgId } }
      );
      setTikTokReport(result.rows || []);
    } catch (error: any) {
      showToast(error?.message || 'Unable to retrieve TikTok Ads reporting.');
    } finally {
      setLoadingTikTokReport(false);
    }
  };

  const loadMetaAccounts = async () => {
    if (activeOrgId === 'all' || !canManageIntegrations || loadingAccounts) return;
    setLoadingAccounts(true);
    try {
      const result = await apiRequest<{ accounts: typeof metaAccounts }>(
        `/api/integrations/meta/ad-accounts?organizationId=${encodeURIComponent(activeOrgId)}`
      );
      setMetaAccounts(result.accounts || []);
      const current = result.accounts?.find((account) => account.selected);
      setSelectedAccountId(current?.accountId || result.accounts?.[0]?.accountId || '');
      if (!result.accounts?.length) showToast('No accessible Meta ad accounts were found.');
    } catch (error: any) {
      showToast(error?.message || 'Unable to load Meta ad accounts.');
    } finally {
      setLoadingAccounts(false);
    }
  };

  const saveMetaAccount = async () => {
    if (!selectedAccountId || activeOrgId === 'all' || !canManageIntegrations || savingAccount) return;
    setSavingAccount(true);
    try {
      await apiRequest('/api/integrations/meta/ad-accounts/select', {
        method: 'POST',
        body: JSON.stringify({ accountId: selectedAccountId }),
      });
      showToast('Meta ad account selected for this workspace.');
      await refreshWorkspace();
      await loadMetaAccounts();
    } catch (error: any) {
      showToast(error?.message || 'Unable to select this Meta ad account.');
    } finally {
      setSavingAccount(false);
    }
  };

  const disconnectMeta = async () => {
    if (activeOrgId === 'all' || !canManageIntegrations || disconnectingMeta) return;
    setDisconnectingMeta(true);
    try {
      await apiRequest('/api/integrations/meta/disconnect', { method: 'POST' });
      setMetaAccounts([]);
      setSelectedAccountId('');
      setConfirmDisconnectMeta(false);
      showToast('Meta Ads disconnected and credentials removed.');
      await refreshWorkspace();
    } catch (error: any) {
      showToast(error?.message || 'Unable to disconnect Meta Ads.');
    } finally {
      setDisconnectingMeta(false);
    }
  };

  const integrations = workspace?.integrations || [];
  const gmailConnected = integrations.some((item) => item.providerKey === 'google_gmail' && item.status === 'connected');
  const metaAdsIntegration = integrations.find((item) => item.providerKey === 'meta_ads');
  const metaAdsConnected = metaAdsIntegration?.status === 'connected';
  const metaAdsCanDisconnect = Boolean(
    metaAdsIntegration && ['connected', 'needs_setup', 'expired'].includes(metaAdsIntegration.status)
  );
  const tiktokAdsIntegration = integrations.find((item) => item.providerKey === 'tiktok_ads');
  const tiktokAdsConnected = tiktokAdsIntegration?.status === 'connected';
  const scopeName =
    activeOrgId === 'all' ? 'All Workspaces' : activeOrganization?.name || 'Active Workspace';

  return (
    <div>
      <PageHeader
        eyebrow="Provider Connections"
        title="Integration centre"
        subtitle="Connect each organization's own social, messaging, ad, and analytics accounts with encrypted server-side credential isolation."
      />

      {metaOAuthNotice && (
        <div
          role="status"
          className={`mb-4 p-3.5 rounded-[10px] border text-xs flex items-center justify-between gap-3 ${
            metaOAuthNotice.status === 'connected'
              ? 'bg-[#eefaf2] border-[#b7e2c7] text-[#14532d]'
              : 'bg-[#fef2f2] border-[#fecaca] text-[#991b1b]'
          }`}
        >
          <span>{metaOAuthNotice.message}</span>
          <button
            type="button"
            onClick={dismissMetaOAuthNotice}
            className="shrink-0 font-semibold underline cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      <div className="mb-4 p-3.5 rounded-[10px] bg-[#f5f9f6] border border-dashed border-[#cddbd1] text-xs text-[#63736a]">
        Active scope: <strong className="text-[#15221b]">{scopeName}</strong>. Provider OAuth tokens and secrets are stored encrypted server-side and are never transmitted to the browser.
      </div>

      <div className="mb-5 rounded-[13px] border border-[#e6ece8] bg-white p-4">
        <h3 className="m-0 text-sm font-bold text-[#15221b]">Workspace infrastructure</h3>
        <p className="mb-0 mt-2 text-xs leading-5 text-[#718078]">Social publishing connections belong in Content Studio. WhatsApp communication and email marketing connections belong in CRM &amp; Pipeline. This area is reserved for infrastructure-level providers.</p>
      </div>

      <div className="bg-white border border-[#e6ece8] rounded-[13px] p-4 mb-4 flex flex-col md:flex-row md:items-center md:justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h3 className="text-sm font-bold text-[#15221b] m-0">Gmail — Unified Inbox</h3>
            {(() => {
              const gmail = integrations.find((item) => item.providerKey === 'google_gmail');
              return <StatusLabel label={gmail?.status ? gmail.status.replace('_', ' ') : 'Not connected'} tone={gmail?.status === 'connected' ? 'success' : gmail?.status === 'expired' ? 'danger' : 'warning'} />;
            })()}
          </div>
          <p className="text-xs text-[#718078] mt-1 mb-0">
            Connect a Google mailbox to sync inbox conversations and send replies you submit from the Unified Inbox. Access is limited to the active workspace.
          </p>
        </div>
        <button
          type="button"
          onClick={connectGmail}
          disabled={activeOrgId === 'all' || !canManageIntegrations || connectingGmail || gmailConnected}
          className="shrink-0 rounded-lg bg-[#16834b] text-white text-xs font-semibold px-4 py-2.5 disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {connectingGmail ? 'Redirecting to Google…' : gmailConnected ? 'Account Connected' : 'Connect Gmail'}
        </button>
      </div>

      <div className="bg-white border border-[#e6ece8] rounded-[13px] p-4 mb-4 flex flex-col md:flex-row md:items-center md:justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h3 className="text-sm font-bold text-[#15221b] m-0">Meta Ads account</h3>
            <StatusLabel
              label={metaAdsIntegration?.status ? metaAdsIntegration.status.replace('_', ' ') : 'Not connected'}
              tone={
                metaAdsIntegration?.status === 'connected'
                  ? 'success'
                  : metaAdsIntegration?.status === 'expired'
                  ? 'danger'
                  : 'warning'
              }
            />
          </div>
          <p className="text-xs text-[#718078] mt-1 mb-0">
            {metaAdsIntegration?.accountLabel
              ? `${metaAdsIntegration.accountLabel} · Authorise your organisation's Meta business assets securely.`
              : "Authorise your organisation's Meta business assets securely. Meta credentials stay on the server."}
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {metaAdsCanDisconnect && !confirmDisconnectMeta && (
            <button
              type="button"
              onClick={() => setConfirmDisconnectMeta(true)}
              disabled={activeOrgId === 'all' || !canManageIntegrations || disconnectingMeta}
              className="rounded-lg border border-[#f3c6c6] text-[#991b1b] bg-white text-xs font-semibold px-3.5 py-2.5 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              Disconnect
            </button>
          )}
          {metaAdsCanDisconnect && confirmDisconnectMeta && (
            <>
              <button
                type="button"
                onClick={disconnectMeta}
                disabled={disconnectingMeta}
                className="rounded-lg bg-[#b91c1c] text-white text-xs font-semibold px-3.5 py-2.5 disabled:opacity-50"
              >
                {disconnectingMeta ? 'Disconnecting…' : 'Confirm disconnect'}
              </button>
              <button
                type="button"
                onClick={() => setConfirmDisconnectMeta(false)}
                disabled={disconnectingMeta}
                className="rounded-lg border border-[#dce5df] text-[#304b39] text-xs font-semibold px-3 py-2.5"
              >
                Cancel
              </button>
            </>
          )}
          <button
            type="button"
            onClick={connectMeta}
            disabled={activeOrgId === 'all' || !canManageIntegrations || connectingMeta || metaAdsConnected}
            className="shrink-0 rounded-lg bg-[#1877f2] text-white text-xs font-semibold px-4 py-2.5 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {connectingMeta
              ? 'Redirecting to Meta…'
              : metaAdsConnected
              ? 'Account Connected'
              : metaAdsIntegration?.status === 'expired'
              ? 'Reconnect Meta Ads'
              : 'Connect Meta Ads'}
          </button>
        </div>
      </div>

      <div className="bg-white border border-[#e6ece8] rounded-[13px] p-4 mb-4">
        <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h3 className="m-0 text-sm font-bold text-[#15221b]">TikTok Ads account</h3>
              <StatusLabel
                label={tiktokAdsIntegration?.status ? tiktokAdsIntegration.status.replace('_', ' ') : 'Not connected'}
                tone={tiktokAdsConnected ? 'success' : tiktokAdsIntegration?.status === 'expired' ? 'danger' : 'warning'}
              />
            </div>
            <p className="mb-0 mt-1 text-xs text-[#718078]">
              {tiktokAdsIntegration?.accountLabel || 'Authorize a TikTok for Business advertiser account for campaign access and performance reporting.'}
            </p>
          </div>
          <button
            type="button"
            onClick={connectTikTokAds}
            disabled={activeOrgId === 'all' || !canManageIntegrations || connectingTikTokAds || tiktokAdsConnected}
            className="shrink-0 rounded-lg bg-black px-4 py-2.5 text-xs font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
          >
            {connectingTikTokAds ? 'Opening TikTok…' : tiktokAdsConnected ? 'Advertiser connected' : 'Connect TikTok Ads'}
          </button>
        </div>
        {tiktokAdsConnected && (
          <div className="mt-4 space-y-3 border-t border-[#edf2ee] pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="m-0 text-xs font-bold text-[#15221b]">Authorized advertiser accounts</h4>
                <p className="mb-0 mt-1 text-[11px] text-[#718078]">Select the advertiser this workspace can report on and manage.</p>
              </div>
              <button type="button" onClick={loadTikTokAdvertisers} disabled={!canManageIntegrations || loadingTikTokAdvertisers}
                className="rounded-lg border border-[#dce5df] px-3 py-2 text-[11px] font-semibold text-[#304b39] disabled:opacity-50">
                {loadingTikTokAdvertisers ? 'Loading…' : 'Load advertiser accounts'}
              </button>
            </div>
            {tiktokAdvertisers.length > 0 && (
              <div className="flex flex-col gap-2 sm:flex-row">
                <select value={selectedTikTokAdvertiserId} onChange={(event) => setSelectedTikTokAdvertiserId(event.target.value)}
                  className="min-w-0 flex-1 rounded-lg border border-[#dce5df] bg-white px-3 py-2.5 text-xs text-[#15221b]">
                  {tiktokAdvertisers.map((account) => <option key={account.advertiserId} value={account.advertiserId}>{account.advertiserId}</option>)}
                </select>
                <button type="button" onClick={saveTikTokAdvertiser} disabled={!selectedTikTokAdvertiserId || savingTikTokAdvertiser || !canManageIntegrations}
                  className="rounded-lg bg-[#16834b] px-4 py-2.5 text-xs font-semibold text-white disabled:opacity-50">
                  {savingTikTokAdvertiser ? 'Saving…' : 'Use this advertiser'}
                </button>
              </div>
            )}
            {selectedTikTokAdvertiserId && (
              <div className="space-y-3 rounded-lg border border-[#e8ece9] bg-[#f9fbf9] p-3">
                <div className="flex flex-wrap items-end gap-2">
                  <label className="text-[10px] font-semibold text-[#52635a]">
                    Start date
                    <input type="date" value={tiktokStartDate} onChange={(event) => setTikTokStartDate(event.target.value)}
                      className="mt-1 block rounded-lg border border-[#dfe7e1] bg-white px-2 py-2 text-xs" />
                  </label>
                  <label className="text-[10px] font-semibold text-[#52635a]">
                    End date
                    <input type="date" value={tiktokEndDate} onChange={(event) => setTikTokEndDate(event.target.value)}
                      className="mt-1 block rounded-lg border border-[#dfe7e1] bg-white px-2 py-2 text-xs" />
                  </label>
                  <button type="button" onClick={loadTikTokReport} disabled={loadingTikTokReport || !tiktokStartDate || !tiktokEndDate}
                    className="rounded-lg bg-black px-4 py-2.5 text-xs font-semibold text-white disabled:opacity-50">
                    {loadingTikTokReport ? 'Loading report…' : 'Load performance report'}
                  </button>
                  <button type="button" onClick={loadTikTokCampaigns} disabled={loadingTikTokCampaigns}
                    className="rounded-lg border border-[#dce5df] px-3 py-2.5 text-xs font-semibold text-[#304b39] disabled:opacity-50">
                    {loadingTikTokCampaigns ? 'Loading campaigns…' : 'Load campaigns'}
                  </button>
                </div>
                {tiktokReport.length > 0 && (
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[600px] border-collapse text-left text-[11px]">
                      <thead><tr className="border-b border-[#e0e8e2] text-[#66766c]"><th className="py-2 pr-3">Campaign</th><th className="py-2 pr-3">Date</th><th className="py-2 pr-3">Spend</th><th className="py-2 pr-3">Impressions</th><th className="py-2 pr-3">Clicks</th><th className="py-2 pr-3">Conversions</th></tr></thead>
                      <tbody>
                        {tiktokReport.map((row, index) => {
                          const dims = row.dimensions || {};
                          const metrics = row.metrics || row;
                          return <tr key={`${dims.campaign_id || row.campaign_id || index}-${dims.stat_time_day || index}`} className="border-b border-[#edf2ee] text-[#34473a]">
                            <td className="py-2 pr-3 font-semibold">{metrics.campaign_name || row.campaign_name || dims.campaign_id || row.campaign_id || 'Campaign'}</td>
                            <td className="py-2 pr-3">{dims.stat_time_day || row.stat_time_day || '—'}</td>
                            <td className="py-2 pr-3">{metrics.spend || row.spend || '0'}</td>
                            <td className="py-2 pr-3">{metrics.impressions || row.impressions || '0'}</td>
                            <td className="py-2 pr-3">{metrics.clicks || row.clicks || '0'}</td>
                            <td className="py-2 pr-3">{metrics.conversion || row.conversion || '0'}</td>
                          </tr>;
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
                {tiktokCampaigns.length > 0 && (
                  <div className="space-y-2">
                    <h5 className="m-0 text-xs font-bold text-[#15221b]">TikTok campaigns</h5>
                    {tiktokCampaigns.slice(0, 10).map((campaign, index) => {
                      const campaignId = String(campaign.campaign_id || '');
                      const operationStatus = String(campaign.operation_status || '').toUpperCase();
                      const isEnabled = operationStatus === 'ENABLE';
                      const canToggle = Boolean(campaignId) && ['ENABLE', 'DISABLE'].includes(operationStatus);
                      return (
                        <div key={campaignId || index} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#e6ece8] bg-white px-3 py-2 text-[11px]">
                          <div className="min-w-0">
                            <div className="truncate font-semibold text-[#293b2f]">{campaign.campaign_name || campaignId}</div>
                            <div className="mt-0.5 text-[10px] text-[#718078]">{campaign.operation_status || campaign.secondary_status || 'Status unavailable'}</div>
                          </div>
                          <button
                            type="button"
                            onClick={() => void updateTikTokCampaign(campaignId, isEnabled ? 'DISABLE' : 'ENABLE')}
                            disabled={!canManageIntegrations || !canToggle}
                            className="shrink-0 rounded-lg border border-[#dce5df] px-3 py-1.5 text-[10px] font-semibold text-[#304b39] disabled:opacity-40"
                          >{isEnabled ? 'Pause' : operationStatus === 'DISABLE' ? 'Resume' : 'Unavailable'}</button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {integrations.some((item) => item.providerKey === 'meta_ads' && ['connected', 'needs_setup'].includes(item.status)) && (
        <div className="bg-white border border-[#e6ece8] rounded-[13px] p-4 mb-4">
          <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-[#15221b] m-0">Choose an ad account</h3>
              <p className="text-xs text-[#718078] mt-1 mb-0">
                Select the Meta ad account this workspace is authorised to report on.
              </p>
            </div>
            <button type="button" onClick={loadMetaAccounts} disabled={!canManageIntegrations || loadingAccounts}
              className="rounded-lg border border-[#dce5df] text-[#304b39] text-xs font-semibold px-4 py-2.5 disabled:opacity-50">
              {loadingAccounts ? 'Loading accounts…' : 'Load Meta ad accounts'}
            </button>
          </div>
          {metaAccounts.length > 0 && (
            <div className="mt-3 flex flex-col md:flex-row gap-2">
              <select value={selectedAccountId} onChange={(event) => setSelectedAccountId(event.target.value)}
                className="min-w-0 flex-1 rounded-lg border border-[#dce5df] bg-white px-3 py-2 text-xs text-[#15221b]">
                {metaAccounts.map((account) => (
                  <option key={account.accountId} value={account.accountId}>
                    {account.name} · {account.accountId}{account.currency ? ` · ${account.currency}` : ''}
                  </option>
                ))}
              </select>
              <button type="button" onClick={saveMetaAccount} disabled={!selectedAccountId || savingAccount || !canManageIntegrations}
                className="rounded-lg bg-[#16834b] text-white text-xs font-semibold px-4 py-2.5 disabled:opacity-50">
                {savingAccount ? 'Saving…' : 'Use this ad account'}
              </button>
            </div>
          )}
        </div>
      )}

      {integrations.length === 0 ? (
        <EmptyState
          title="No provider connections registered yet"
          description="Server-side OAuth and webhook connectors can be enabled per organization here."
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4 mb-5">
          {integrations.map((intg) => {
            const tone =
              intg.status === 'connected'
                ? 'success'
                : intg.status === 'expired'
                ? 'danger'
                : 'warning';
            return (
              <div
                key={intg.id}
                className="bg-white border border-[#e6ece8] rounded-[13px] p-4 shadow-[0_10px_35px_rgba(23,49,34,0.04)] flex items-center justify-between gap-3"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-[11px] bg-[#f0f4f1] text-[#304b39] flex items-center justify-center font-black text-sm shrink-0">
                    <Plug className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <h4 className="text-xs font-bold text-[#15221b] m-0 truncate">{intg.name}</h4>
                    <p className="text-[11px] text-[#718078] m-0 mt-0.5 truncate">
                      {intg.accountLabel || intg.description}
                    </p>
                  </div>
                </div>
                <button
                  onClick={() =>
                    showToast(
                      intg.status === 'connected'
                        ? `${intg.name} connection is healthy.`
                        : `Configure ${intg.name} OAuth credentials on the server environment.`
                    )
                  }
                  className="shrink-0 cursor-pointer"
                >
                  <StatusLabel label={intg.status.replace('_', ' ')} tone={tone} />
                </button>
              </div>
            );
          })}
        </div>
      )}

      <div className="bg-white border border-[#e6ece8] rounded-[13px] p-4">
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-[#16834b]" />
            <h3 className="text-[14px] font-bold text-[#15221b] m-0">Connection security</h3>
          </div>
          <StatusLabel label="Protected" tone="success" />
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-x-8 text-xs">
          <div className="py-2 flex justify-between border-b border-[#eef2ef]">
            <span className="text-[#52635a]">Server-side encrypted token vault</span>
            <strong className="text-[#16834b]">Required</strong>
          </div>
          <div className="py-2 flex justify-between border-b border-[#eef2ef]">
            <span className="text-[#52635a]">Least-privilege OAuth scopes</span>
            <strong className="text-[#15221b]">Per provider</strong>
          </div>
          <div className="py-2 flex justify-between border-b border-[#eef2ef] md:border-b-0">
            <span className="text-[#52635a]">Webhook HMAC signature verification</span>
            <strong className="text-[#16834b]">Required</strong>
          </div>
          <div className="py-2 flex justify-between">
            <span className="text-[#52635a]">Zero browser-exposed provider secrets</span>
            <strong className="text-[#16834b]">Enforced</strong>
          </div>
        </div>
      </div>
    </div>
  );
};
