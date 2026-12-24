import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { KeyRound, Loader2, RefreshCw, ShieldCheck, Smartphone, Trash2 } from 'lucide-react';
import { apiRequest } from '../../services/apiClient';
import { supabase } from '../../lib/supabase';

type TotpFactor = {
  id: string;
  friendly_name?: string | null;
  status: 'verified' | 'unverified' | string;
  created_at?: string;
  updated_at?: string;
};

type PendingEnrollment = {
  id: string;
  friendlyName: string;
  qrCode: string;
  secret: string;
};

type AssuranceState = {
  configured: boolean;
  currentLevel?: 'aal1' | 'aal2' | null;
  nextLevel?: 'aal1' | 'aal2' | null;
  requiredForPlatformAdmins?: boolean;
  isPlatformAdmin?: boolean;
};

interface Props {
  isPlatformAdmin: boolean;
  onVerified?: () => void;
}

export const PlatformAdminMfaPanel: React.FC<Props> = ({ isPlatformAdmin, onVerified }) => {
  const [factors, setFactors] = useState<TotpFactor[]>([]);
  const [assurance, setAssurance] = useState<AssuranceState | null>(null);
  const [pending, setPending] = useState<PendingEnrollment | null>(null);
  const [friendlyName, setFriendlyName] = useState('DSP SMART Admin Authenticator');
  const [selectedFactorId, setSelectedFactorId] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const verifiedFactors = useMemo(() => factors.filter((factor) => factor.status === 'verified'), [factors]);
  const unverifiedFactors = useMemo(() => factors.filter((factor) => factor.status !== 'verified'), [factors]);
  const selectedFactor = verifiedFactors.find((factor) => factor.id === selectedFactorId) || verifiedFactors[0] || null;
  const qrSrc = pending?.qrCode
    ? pending.qrCode.startsWith('data:')
      ? pending.qrCode
      : `data:image/svg+xml;charset=utf-8,${encodeURIComponent(pending.qrCode)}`
    : '';

  const refresh = useCallback(async () => {
    if (!isPlatformAdmin) {
      setLoading(false);
      return;
    }
    if (!supabase) {
      setError('Secure authenticator setup is unavailable because the sign-in service is not configured.');
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const [factorResult, assuranceResult, serverAssurance] = await Promise.all([
        supabase.auth.mfa.listFactors(),
        supabase.auth.mfa.getAuthenticatorAssuranceLevel(),
        apiRequest<AssuranceState>('/api/auth/mfa/assurance'),
      ]);
      if (factorResult.error) throw factorResult.error;
      if (assuranceResult.error) throw assuranceResult.error;
      setFactors((factorResult.data?.totp || []) as TotpFactor[]);
      setAssurance({
        configured: serverAssurance.configured,
        currentLevel: assuranceResult.data?.currentLevel || serverAssurance.currentLevel,
        nextLevel: assuranceResult.data?.nextLevel || serverAssurance.nextLevel,
        requiredForPlatformAdmins: serverAssurance.requiredForPlatformAdmins,
        isPlatformAdmin: serverAssurance.isPlatformAdmin,
      });
      const active = (factorResult.data?.totp || []).filter((factor: any) => factor.status === 'verified');
      setSelectedFactorId((current) => active.some((factor: any) => factor.id === current) ? current : (active[0]?.id || ''));
    } catch (err: any) {
      setError(err?.message || 'Unable to load administrator authenticator status.');
    } finally {
      setLoading(false);
    }
  }, [isPlatformAdmin]);

  useEffect(() => { void refresh(); }, [refresh]);

  const beginEnrollment = async () => {
    if (!supabase) return;
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const name = friendlyName.trim().slice(0, 80) || 'DSP SMART Admin Authenticator';
      const result = await supabase.auth.mfa.enroll({
        factorType: 'totp',
        friendlyName: name,
        issuer: 'DSP SMART',
      });
      if (result.error) throw result.error;
      const totp = result.data?.totp;
      if (!result.data?.id || !totp?.qr_code || !totp?.secret) {
        throw new Error('The authenticator service did not return the enrollment QR code and setup key.');
      }
      setPending({
        id: result.data.id,
        friendlyName: name,
        qrCode: totp.qr_code,
        secret: totp.secret,
      });
      setCode('');
    } catch (err: any) {
      setError(err?.message || 'Could not begin authenticator enrollment.');
    } finally {
      setBusy(false);
    }
  };

  const verifyCode = async (factorId: string, otp: string) => {
    if (!supabase) throw new Error('Secure authenticator service is unavailable.');
    const challenge = await supabase.auth.mfa.challenge({ factorId });
    if (challenge.error || !challenge.data?.id) throw challenge.error || new Error('Could not create authenticator challenge.');
    const verified = await supabase.auth.mfa.verify({
      factorId,
      challengeId: challenge.data.id,
      code: otp.replace(/\s+/g, ''),
    });
    if (verified.error) throw verified.error;
  };

  const confirmEnrollment = async () => {
    if (!pending) return;
    if (!/^\d{6,8}$/.test(code.replace(/\s+/g, ''))) {
      setError('Enter the current code from your authenticator app.');
      return;
    }
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      await verifyCode(pending.id, code);
      setPending(null);
      setCode('');
      setNotice('Authenticator verified and secured to this account.');
      await refresh();
      onVerified?.();
    } catch (err: any) {
      setError(err?.message || 'The authenticator code could not be verified. Check your device clock and try again.');
    } finally {
      setBusy(false);
    }
  };

  const verifyExistingFactor = async () => {
    if (!selectedFactor) return;
    if (!/^\d{6,8}$/.test(code.replace(/\s+/g, ''))) {
      setError('Enter the current code from your selected authenticator.');
      return;
    }
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      await verifyCode(selectedFactor.id, code);
      setCode('');
      setNotice('Administrator session verified at the stronger authentication level.');
      await refresh();
      onVerified?.();
    } catch (err: any) {
      setError(err?.message || 'The authenticator code could not be verified.');
    } finally {
      setBusy(false);
    }
  };

  const removeFactor = async (factor: TotpFactor) => {
    if (!supabase) return;
    if (verifiedFactors.length <= 2) {
      setError('Keep at least two verified authenticators on separate devices. Add and verify a replacement before removing one.');
      return;
    }
    if (assurance?.currentLevel !== 'aal2') {
      setError('Verify an authenticator first before removing a factor.');
      return;
    }
    if (!window.confirm(`Remove the authenticator “${factor.friendly_name || 'Unnamed device'}” from this account?`)) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const result = await supabase.auth.mfa.unenroll({ factorId: factor.id });
      if (result.error) throw result.error;
      setNotice('Authenticator removed. The account still has two or more verified factors.');
      await refresh();
    } catch (err: any) {
      setError(err?.message || 'Unable to remove this authenticator.');
    } finally {
      setBusy(false);
    }
  };

  if (!isPlatformAdmin) return null;

  return (
    <section className="bg-white border border-[#dfe9e2] rounded-[13px] p-4 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-[#16834b]" />
            <h3 className="text-[14px] font-bold text-[#15221b] m-0">Administrator sign-in protection</h3>
          </div>
          <p className="text-[11px] text-[#718078] mt-1 mb-0">
            Add two authenticator devices to protect privileged platform controls and keep a separate backup device for recovery.
          </p>
        </div>
        <button type="button" onClick={() => void refresh()} disabled={loading || busy}
          className="px-3 py-2 rounded-lg border border-[#e6ece8] text-xs font-semibold text-[#52635a] inline-flex items-center gap-1.5 disabled:opacity-50">
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh status
        </button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
        <div className="rounded-lg bg-[#f7faf8] p-3">
          <div className="text-[10px] uppercase tracking-wide text-[#718078]">Verified devices</div>
          <div className="text-xl font-extrabold text-[#15221b] tabular-nums">{loading ? '—' : verifiedFactors.length}</div>
          <div className="text-[10px] text-[#718078]">Recommended minimum: 2</div>
        </div>
        <div className="rounded-lg bg-[#f7faf8] p-3">
          <div className="text-[10px] uppercase tracking-wide text-[#718078]">Current session</div>
          <div className="text-xl font-extrabold text-[#15221b]">{assurance?.currentLevel === 'aal2' ? 'Verified' : 'First factor'}</div>
          <div className="text-[10px] text-[#718078]">{assurance?.currentLevel === 'aal2' ? 'Second factor confirmed' : 'Authenticator step-up needed'}</div>
        </div>
        <div className="rounded-lg bg-[#f7faf8] p-3">
          <div className="text-[10px] uppercase tracking-wide text-[#718078]">Enforcement</div>
          <div className="text-xl font-extrabold text-[#15221b]">{assurance?.requiredForPlatformAdmins ? 'On' : 'Not enabled'}</div>
          <div className="text-[10px] text-[#718078]">Enable after admin enrollment</div>
        </div>
      </div>

      {verifiedFactors.length < 2 && (
        <div className="rounded-lg border border-[#e8d8a5] bg-[#fffaf0] p-3 text-xs text-[#6d5a22]">
          Set up a second authenticator on a different device. Enforcement must remain off until every active platform administrator has at least two verified factors.
        </div>
      )}

      {verifiedFactors.length > 0 && assurance?.currentLevel !== 'aal2' && (
        <div className="rounded-lg border border-[#dfe9e2] p-3 space-y-3">
          <div>
            <div className="text-xs font-bold text-[#15221b]">Verify your administrator session</div>
            <p className="text-[11px] text-[#718078] mt-1 mb-0">Enter a code from one of your verified authenticators to unlock privileged settings for this session.</p>
          </div>
          <div className="flex flex-col sm:flex-row gap-2">
            <select value={selectedFactorId} onChange={(e) => setSelectedFactorId(e.target.value)}
              className="min-w-0 flex-1 rounded-lg border border-[#dfe9e2] px-3 py-2 text-xs bg-white">
              {verifiedFactors.map((factor) => <option key={factor.id} value={factor.id}>{factor.friendly_name || 'Authenticator'}</option>)}
            </select>
            <input value={code} onChange={(e) => setCode(e.target.value.replace(/[^0-9]/g, '').slice(0, 8))}
              inputMode="numeric" autoComplete="one-time-code" placeholder="6-digit code"
              className="w-full sm:w-36 rounded-lg border border-[#dfe9e2] px-3 py-2 text-xs tabular-nums" />
            <button type="button" onClick={() => void verifyExistingFactor()} disabled={busy || !selectedFactorId || code.length < 6}
              className="rounded-lg bg-[#16834b] px-4 py-2 text-xs font-bold text-white disabled:opacity-50">
              {busy ? 'Verifying…' : 'Verify session'}
            </button>
          </div>
        </div>
      )}

      <div className="space-y-2">
        <div className="text-xs font-bold text-[#15221b]">Verified authenticators</div>
        {verifiedFactors.length === 0 && !loading && <p className="text-[11px] text-[#718078] m-0">No verified authenticator is registered yet.</p>}
        {verifiedFactors.map((factor) => (
          <div key={factor.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#edf1ee] p-3">
            <div className="flex items-center gap-2 min-w-0">
              <Smartphone className="w-4 h-4 text-[#16834b]" />
              <div className="min-w-0">
                <div className="text-xs font-semibold text-[#15221b] truncate">{factor.friendly_name || 'Authenticator device'}</div>
                <div className="text-[10px] text-[#718078]">Verified TOTP device</div>
              </div>
            </div>
            <button type="button" onClick={() => void removeFactor(factor)} disabled={busy || verifiedFactors.length <= 2 || assurance?.currentLevel !== 'aal2'}
              title={verifiedFactors.length <= 2 ? 'Keep at least two verified authenticators' : 'Remove authenticator'}
              className="inline-flex items-center gap-1 rounded-lg border border-[#f1d6d6] px-2.5 py-1.5 text-[10px] font-semibold text-[#9b3c3c] disabled:opacity-40">
              <Trash2 className="w-3 h-3" /> Remove
            </button>
          </div>
        ))}
      </div>

      {!pending ? (
        <div className="flex flex-col sm:flex-row gap-2 sm:items-end border-t border-[#edf1ee] pt-3">
          <label className="flex-1 text-[11px] font-semibold text-[#52635a]">
            New device label
            <input value={friendlyName} onChange={(e) => setFriendlyName(e.target.value)}
              maxLength={80} className="mt-1 w-full rounded-lg border border-[#dfe9e2] px-3 py-2 text-xs font-normal" />
          </label>
          <button type="button" onClick={() => void beginEnrollment()} disabled={busy || loading || verifiedFactors.length >= 10}
            className="rounded-lg bg-[#10251a] px-4 py-2.5 text-xs font-bold text-white disabled:opacity-50 inline-flex items-center justify-center gap-2">
            <KeyRound className="w-3.5 h-3.5" /> Add authenticator
          </button>
        </div>
      ) : (
        <div className="rounded-xl border border-[#dfe9e2] p-4 space-y-3">
          <div className="text-xs font-bold text-[#15221b]">Set up {pending.friendlyName}</div>
          <div className="flex flex-col sm:flex-row gap-4 items-start">
            {qrSrc && <img src={qrSrc} alt="Authenticator enrollment QR code" className="w-40 h-40 border border-[#edf1ee] rounded-lg p-2 bg-white" />}
            <div className="flex-1 min-w-0 space-y-2">
              <p className="text-[11px] text-[#52635a] m-0">Scan this QR code in an authenticator app. Keep the setup key private and do not send it to anyone.</p>
              <div className="rounded-lg bg-[#f7faf8] p-3">
                <div className="text-[10px] uppercase tracking-wide text-[#718078] mb-1">Manual setup key</div>
                <code className="break-all text-xs font-bold text-[#15221b]">{pending.secret}</code>
              </div>
              <div className="text-[10px] text-[#718078]">After saving the device, enter the code currently shown by the app.</div>
            </div>
          </div>
          <div className="flex flex-col sm:flex-row gap-2">
            <input value={code} onChange={(e) => setCode(e.target.value.replace(/[^0-9]/g, '').slice(0, 8))}
              inputMode="numeric" autoComplete="one-time-code" placeholder="6-digit code"
              className="flex-1 rounded-lg border border-[#dfe9e2] px-3 py-2 text-xs tabular-nums" />
            <button type="button" onClick={() => void confirmEnrollment()} disabled={busy || code.length < 6}
              className="rounded-lg bg-[#16834b] px-4 py-2 text-xs font-bold text-white disabled:opacity-50">
              {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : 'Verify and add device'}
            </button>
            <button type="button" onClick={() => { setPending(null); setCode(''); }} disabled={busy}
              className="rounded-lg border border-[#e6ece8] px-4 py-2 text-xs font-semibold text-[#52635a]">Cancel</button>
          </div>
        </div>
      )}

      {unverifiedFactors.length > 0 && (
        <div className="text-[10px] text-[#8a6b20]">{unverifiedFactors.length} unfinished enrollment(s) are waiting for verification.</div>
      )}

      <div className="rounded-lg bg-[#f7faf8] p-3 text-[11px] leading-relaxed text-[#52635a]">
        <strong className="text-[#15221b]">Recovery guidance:</strong> Supabase Auth does not issue recovery codes. Keep two verified authenticators on separate devices. If both are lost, use a documented identity-verified recovery process with another active platform administrator; do not remove the final factors or share the setup key.
      </div>

      {error && <div role="alert" className="rounded-lg border border-[#f1d2d2] bg-[#fff7f7] p-3 text-xs text-[#9b3c3c]">{error}</div>}
      {notice && <div role="status" className="rounded-lg border border-[#d5eadb] bg-[#f5fbf6] p-3 text-xs text-[#22643b]">{notice}</div>}
    </section>
  );
};
