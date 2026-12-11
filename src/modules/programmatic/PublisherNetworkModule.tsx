import React, { useState } from 'react';
import { Globe2, ShieldCheck, Clock, Wallet, Plus, CheckCircle2 } from 'lucide-react';
import { useApp } from '../../contexts/AppContext';
import { apiRequest, formatMoneyMinor } from '../../services/apiClient';
import {
  PageHeader,
  StatCard,
  StatusLabel,
  ModalShell,
  EmptyState,
} from '../../components/ui/DataPrimitives';
import type { CurrencyCode } from '../../types/dspSmart';

export const PublisherNetworkModule: React.FC = () => {
  const { user, workspace, refreshWorkspace, showToast } = useApp();

  const [showCreate, setShowCreate] = useState(false);
  const [name, setName] = useState('');
  const [marketCountry, setMarketCountry] = useState('Nigeria');
  const [currency, setCurrency] = useState<CurrencyCode>('NGN');
  const [contactEmail, setContactEmail] = useState('');
  const [domainOrBundle, setDomainOrBundle] = useState('');
  const [propertyType, setPropertyType] = useState<
    'website' | 'mobile_app' | 'video_channel' | 'dooh_screen'
  >('website');
  const [saving, setSaving] = useState(false);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  const publishers = workspace?.publishers || [];
  const properties = workspace?.publisherProperties || [];
  const isSuperAdmin = Boolean(user?.isPlatformSuperAdmin);

  const verifiedPropertiesCount = properties.filter(
    (p) => p.verificationStatus === 'verified'
  ).length;
  const pendingVerificationCount = publishers.filter(
    (p) => p.verificationStatus !== 'verified'
  ).length;
  const totalNgnEarningsMinor = publishers
    .filter((p) => p.currency === 'NGN')
    .reduce((s, p) => s + p.accruedEarningsMinor, 0);

  const handleOnboardPublisher = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrMsg(null);
    setSaving(true);
    try {
      await apiRequest('/api/programmatic/publishers', {
        method: 'POST',
        body: JSON.stringify({
          name,
          marketCountry,
          currency,
          contactEmail,
          domainOrBundle,
          propertyType,
        }),
      });
      await refreshWorkspace();
      setShowCreate(false);
      setName('');
      setContactEmail('');
      setDomainOrBundle('');
      showToast('Publisher onboarded and queued for ownership verification.');
    } catch (err: any) {
      setErrMsg(err?.message || 'Unable to onboard publisher.');
    } finally {
      setSaving(false);
    }
  };

  const handleVerifyPublisher = async (publisherId: string) => {
    try {
      await apiRequest(`/api/programmatic/publishers/${publisherId}/verify`, {
        method: 'PATCH',
      });
      await refreshWorkspace();
      showToast('Publisher ownership & ads.txt verified. Inventory is now eligible.');
    } catch (err: any) {
      showToast(err?.message || 'Verification failed.');
    }
  };

  return (
    <div>
      <PageHeader
        eyebrow="Publisher Network"
        title="Publisher network"
        subtitle="Onboard African websites, mobile apps, video channels, and DOOH media owners with strict DNS/ads.txt ownership verification before serving billable demand."
        actions={
          <button
            onClick={() => setShowCreate(true)}
            className="px-3.5 py-2 rounded-lg bg-[#16834b] hover:bg-[#116d3e] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            Onboard publisher
          </button>
        }
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 mb-5">
        <StatCard
          label="Registered publishers"
          value={publishers.length}
          detail="Isolated publisher organizations"
          icon={<Globe2 className="w-4 h-4" />}
        />
        <StatCard
          label="Verified properties"
          value={verifiedPropertiesCount}
          detail={`${properties.length} total domains & app bundles`}
          icon={<ShieldCheck className="w-4 h-4" />}
        />
        <StatCard
          label="Pending verification"
          value={pendingVerificationCount}
          detail="Blocked from billable delivery"
          icon={<Clock className="w-4 h-4" />}
          tone={pendingVerificationCount > 0 ? 'warning' : 'default'}
        />
        <StatCard
          label="Publisher NGN payable"
          value={
            isSuperAdmin ? formatMoneyMinor(totalNgnEarningsMinor, 'NGN') : 'Restricted'
          }
          detail={
            isSuperAdmin
              ? 'Visible to platform & publisher finance'
              : 'Private publisher earnings protected by RLS'
          }
          icon={<Wallet className="w-4 h-4" />}
        />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 mb-5">
        <div className="bg-white border border-[#e6ece8] rounded-[13px] p-4">
          <h3 className="text-[14px] font-bold text-[#15221b] mt-0 mb-3">
            Ownership verification workflow
          </h3>
          <div className="divide-y divide-[#eef2ef] text-xs">
            <div className="py-2 flex justify-between gap-2">
              <span className="text-[#52635a]">1. Website domain ownership</span>
              <strong className="text-[#15221b]">DNS TXT / HTML Meta</strong>
            </div>
            <div className="py-2 flex justify-between gap-2">
              <span className="text-[#52635a]">2. Authorized digital sellers</span>
              <strong className="text-[#16834b]">ads.txt / app-ads.txt</strong>
            </div>
            <div className="py-2 flex justify-between gap-2">
              <span className="text-[#52635a]">3. Mobile app listing validation</span>
              <strong className="text-[#15221b]">Store ID & bundle match</strong>
            </div>
            <div className="py-2 flex justify-between gap-2">
              <span className="text-[#52635a]">4. Settlement eligibility</span>
              <strong className="text-[#a96a12]">Payout on hold until verified</strong>
            </div>
          </div>
        </div>

        <div className="bg-white border border-[#e6ece8] rounded-[13px] p-4">
          <h3 className="text-[14px] font-bold text-[#15221b] mt-0 mb-2">
            Tenant isolation & fraud controls
          </h3>
          <p className="text-xs text-[#718078] leading-relaxed mb-3">
            Advertisers can inspect eligible placement inventory without seeing private publisher payout terms or contact records. Invalid traffic (IVT), anomalous click spikes, and unverified domains are excluded from publisher earnings.
          </p>
          <div className="p-3 rounded-[10px] bg-[#f5f9f6] border border-dashed border-[#cddbd1] text-[11px] text-[#63736a]">
            RLS policy `can_access_publisher` enforces strict separation between advertiser tenants and publisher settlement ledgers.
          </div>
        </div>
      </div>

      {publishers.length === 0 ? (
        <EmptyState
          title="No publishers registered"
          description="Onboard first-party news, business, mobile app, or video publishers to supply direct inventory."
          actionLabel="Onboard publisher"
          onAction={() => setShowCreate(true)}
        />
      ) : (
        <div className="bg-white border border-[#e6ece8] rounded-[11px] overflow-x-auto">
          <table className="w-full border-collapse min-w-[780px]">
            <thead>
              <tr className="bg-[#f8faf8] text-[#77847c] text-[10px] uppercase tracking-[0.08em]">
                <th className="text-left px-4 py-3 font-extrabold">Publisher</th>
                <th className="text-left px-4 py-3 font-extrabold">Market & currency</th>
                <th className="text-left px-4 py-3 font-extrabold">Properties</th>
                <th className="text-left px-4 py-3 font-extrabold">Verification</th>
                <th className="text-left px-4 py-3 font-extrabold">Payout status</th>
                <th className="text-left px-4 py-3 font-extrabold">Accrued earnings</th>
                <th className="text-right px-4 py-3 font-extrabold">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#edf1ee] text-xs">
              {publishers.map((pub) => (
                <tr key={pub.id} className="hover:bg-[#fbfdfb]">
                  <td className="px-4 py-3">
                    <strong className="text-[#15221b] block">{pub.name}</strong>
                    <span className="text-[11px] text-[#718078]">
                      {pub.contactEmail || 'Private contact protected'}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-[#33453a]">
                    {pub.marketCountry} · <span className="font-mono-num font-bold">{pub.currency}</span>
                  </td>
                  <td className="px-4 py-3 font-mono-num tabular-nums">{pub.propertiesCount}</td>
                  <td className="px-4 py-3">
                    <StatusLabel
                      label={pub.verificationStatus.replace(/_/g, ' ')}
                      tone={
                        pub.verificationStatus === 'verified'
                          ? 'success'
                          : pub.verificationStatus === 'rejected'
                          ? 'danger'
                          : 'warning'
                      }
                    />
                  </td>
                  <td className="px-4 py-3">
                    <StatusLabel
                      label={pub.payoutStatus.replace(/_/g, ' ')}
                      tone={
                        pub.payoutStatus === 'ready'
                          ? 'success'
                          : pub.payoutStatus === 'suspended'
                          ? 'danger'
                          : 'warning'
                      }
                    />
                  </td>
                  <td className="px-4 py-3 font-mono-num tabular-nums font-bold text-[#15221b]">
                    {isSuperAdmin
                      ? formatMoneyMinor(pub.accruedEarningsMinor, pub.currency)
                      : 'Private'}
                  </td>
                  <td className="px-4 py-3 text-right">
                    {pub.verificationStatus !== 'verified' && isSuperAdmin ? (
                      <button
                        onClick={() => handleVerifyPublisher(pub.id)}
                        className="px-3 py-1 rounded-md bg-[#eaf5ee] border border-[#d4ebdc] text-[#17683c] text-[11px] font-bold hover:bg-[#dcefe3] inline-flex items-center gap-1 cursor-pointer"
                      >
                        <CheckCircle2 className="w-3 h-3" />
                        Verify ownership
                      </button>
                    ) : (
                      <span className="text-[11px] text-[#718078]">
                        {pub.verificationStatus === 'verified' ? 'Eligible' : 'Awaiting admin review'}
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <ModalShell
        isOpen={showCreate}
        title="Onboard publisher organization"
        subtitle="Register a publisher and initial web, app, video, or DOOH property for verification."
        onClose={() => setShowCreate(false)}
      >
        <form onSubmit={handleOnboardPublisher} className="space-y-3">
          {errMsg && (
            <div className="p-2.5 rounded-lg bg-[#fff0f0] border border-[#f5c2c2] text-[#b34848] text-xs">
              {errMsg}
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-bold text-[#69776e] mb-1">
                Publisher name
              </label>
              <input
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Lagos Daily Business"
                className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none focus:border-[#16834b]"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-[#69776e] mb-1">
                Operations email
              </label>
              <input
                type="email"
                required
                value={contactEmail}
                onChange={(e) => setContactEmail(e.target.value)}
                placeholder="ads@publisher.com"
                className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none focus:border-[#16834b]"
              />
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-[11px] font-bold text-[#69776e] mb-1">
                Primary market
              </label>
              <select
                value={marketCountry}
                onChange={(e) => setMarketCountry(e.target.value)}
                className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none"
              >
                <option value="Nigeria">Nigeria</option>
                <option value="Ghana">Ghana</option>
                <option value="Kenya">Kenya</option>
                <option value="South Africa">South Africa</option>
                <option value="Global">Global</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-bold text-[#69776e] mb-1">
                Settlement currency
              </label>
              <select
                value={currency}
                onChange={(e) => setCurrency(e.target.value as CurrencyCode)}
                className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none"
              >
                <option value="NGN">NGN (₦)</option>
                <option value="GHS">GHS (GH₵)</option>
                <option value="KES">KES (KSh)</option>
                <option value="ZAR">ZAR (R)</option>
                <option value="USD">USD ($)</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-bold text-[#69776e] mb-1">
                Property type
              </label>
              <select
                value={propertyType}
                onChange={(e) => setPropertyType(e.target.value as any)}
                className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none"
              >
                <option value="website">Website</option>
                <option value="mobile_app">Mobile App</option>
                <option value="video_channel">Video / CTV</option>
                <option value="dooh_screen">DOOH Screen</option>
              </select>
            </div>
          </div>
          <div>
            <label className="block text-[11px] font-bold text-[#69776e] mb-1">
              Domain or mobile app bundle
            </label>
            <input
              required
              value={domainOrBundle}
              onChange={(e) => setDomainOrBundle(e.target.value)}
              placeholder="e.g. lagosbusiness.ng or com.publisher.newsapp"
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
              {saving ? 'Submitting...' : 'Onboard publisher'}
            </button>
          </div>
        </form>
      </ModalShell>
    </div>
  );
};
