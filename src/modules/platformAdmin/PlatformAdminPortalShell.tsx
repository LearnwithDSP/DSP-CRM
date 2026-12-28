import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  LockKeyhole,
  LogOut,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { useApp } from '../../contexts/AppContext';
import { supabase } from '../../lib/supabase';
import { PlatformAdminMfaPanel } from './PlatformAdminMfaPanel';
import { ADMIN_TABS, PlatformAdminModule } from './PlatformAdminModule';
import type { AdminTabKey } from './platformAdminTypes';

type AdminSecurityState = {
  currentLevel: string;
  verifiedFactors: number;
};

export const PlatformAdminPortalShell: React.FC = () => {
  const { user, platformRole, isPlatformAdmin, logout } = useApp();
  const [activeTab, setActiveTab] = useState<AdminTabKey>('overview');
  const [security, setSecurity] = useState<AdminSecurityState>({ currentLevel: 'aal1', verifiedFactors: 0 });
  const [securityLoading, setSecurityLoading] = useState(true);
  const [securityError, setSecurityError] = useState<string | null>(null);

  const hasAdminAuthority = Boolean(user?.isPlatformSuperAdmin || isPlatformAdmin);
  const securityReady = hasAdminAuthority && security.currentLevel === 'aal2' && security.verifiedFactors >= 2;

  const refreshSecurity = useCallback(async () => {
    if (!hasAdminAuthority) {
      setSecurityLoading(false);
      return;
    }
    if (!supabase) {
      setSecurityError('The authentication service is unavailable. Platform controls remain locked.');
      setSecurityLoading(false);
      return;
    }
    setSecurityLoading(true);
    setSecurityError(null);
    try {
      const [factorResult, assuranceResult] = await Promise.all([
        supabase.auth.mfa.listFactors(),
        supabase.auth.mfa.getAuthenticatorAssuranceLevel(),
      ]);
      if (factorResult.error) throw factorResult.error;
      if (assuranceResult.error) throw assuranceResult.error;
      const verifiedFactors = (factorResult.data?.totp || []).filter((factor) => factor.status === 'verified').length;
      setSecurity({
        currentLevel: assuranceResult.data?.currentLevel || 'aal1',
        verifiedFactors,
      });
    } catch (error: any) {
      setSecurityError(error?.message || 'Unable to verify administrator security. The control centre remains locked.');
    } finally {
      setSecurityLoading(false);
    }
  }, [hasAdminAuthority, user?.id]);

  useEffect(() => {
    void refreshSecurity();
  }, [refreshSecurity]);

  const roleLabel = useMemo(() => {
    if (platformRole === 'super_admin' || user?.isPlatformSuperAdmin) return 'SUPER ADMIN';
    if (platformRole === 'platform_admin' || isPlatformAdmin) return 'PLATFORM ADMIN';
    return 'RESTRICTED';
  }, [isPlatformAdmin, platformRole, user?.isPlatformSuperAdmin]);

  if (!hasAdminAuthority) {
    return (
      <div className="min-h-screen bg-[#07100c] text-white flex items-center justify-center p-5">
        <div className="max-w-lg w-full rounded-2xl border border-[#36483c] bg-[#101c15] p-8 text-center shadow-2xl">
          <ShieldAlert className="mx-auto h-10 w-10 text-[#ff8e8e]" />
          <div className="mt-4 text-[10px] font-black tracking-[0.2em] text-[#ffaaaa]">ACCESS DENIED · 403</div>
          <h1 className="mt-2 text-2xl font-bold">Platform administrator access required</h1>
          <p className="mt-2 text-sm leading-6 text-[#b9c8bf]">This is a restricted DSP SMART control environment. Customer workspace roles cannot grant platform-level access.</p>
          <button onClick={logout} className="mt-6 inline-flex items-center gap-2 rounded-lg bg-white px-4 py-2.5 text-sm font-bold text-[#102018]">
            <LogOut className="h-4 w-4" /> Sign out
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#08110c] text-[#eef5ef] lg:flex">
      <aside className="flex w-full shrink-0 flex-col border-b border-[#263a2d] bg-[#0b1710] lg:sticky lg:top-0 lg:h-screen lg:w-[264px] lg:border-b-0 lg:border-r">
        <div className="flex items-center gap-3 border-b border-[#263a2d] px-5 py-5">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#a4f53b] text-[#0a1b10] shadow-[0_0_28px_rgba(164,245,59,0.13)]">
            <ShieldCheck className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <div className="text-[13px] font-black tracking-[0.12em] text-white">DSP SMART</div>
            <div className="mt-0.5 text-[9px] font-bold tracking-[0.2em] text-[#9eb5a5]">PLATFORM CONTROL</div>
          </div>
        </div>

        <div className="px-4 py-4">
          <div className="rounded-xl border border-[#394d3f] bg-[#102017] px-3 py-3">
            <div className="flex items-center gap-2 text-[10px] font-black tracking-[0.13em] text-[#a4f53b]">
              <LockKeyhole className="h-3.5 w-3.5" /> RESTRICTED ENVIRONMENT
            </div>
            <p className="mb-0 mt-2 text-[10px] leading-5 text-[#aebfb3]">Platform-level administration is isolated from customer dashboards and workspace navigation.</p>
          </div>
        </div>

        <nav aria-label="Platform administration" className="flex gap-1 overflow-x-auto px-3 pb-4 lg:flex-1 lg:flex-col lg:overflow-y-auto">
          <div className="hidden px-3 pb-2 pt-1 text-[9px] font-black tracking-[0.18em] text-[#71877a] lg:block">CONTROL CENTRE</div>
          {ADMIN_TABS.map((tab) => {
            const selected = securityReady && activeTab === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                disabled={!securityReady}
                onClick={() => setActiveTab(tab.key)}
                aria-current={selected ? 'page' : undefined}
                className={`flex shrink-0 items-center gap-2.5 rounded-lg px-3 py-2.5 text-left text-[11px] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-35 lg:w-full ${selected ? 'bg-[#1b3423] text-[#c7ff8a] ring-1 ring-inset ring-[#446b45]' : 'text-[#b4c6b9] hover:bg-[#14251a] hover:text-white'}`}
              >
                <span className="flex h-4 w-4 shrink-0 items-center justify-center">{tab.icon}</span>
                <span className="whitespace-nowrap">{tab.label}</span>
                {selected && <span className="ml-auto hidden h-1.5 w-1.5 rounded-full bg-[#a4f53b] lg:block" />}
              </button>
            );
          })}
        </nav>

        <div className="hidden border-t border-[#263a2d] p-4 lg:block">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[#405749] bg-[#1a2b20] text-[11px] font-black text-[#c9f6a4]">
              {user?.avatarInitials || 'AD'}
            </div>
            <div className="min-w-0 flex-1">
              <div className="truncate text-[11px] font-bold text-white">{user?.fullName || 'Administrator'}</div>
              <div className="truncate text-[9px] font-semibold tracking-[0.1em] text-[#9fb5a6]">{roleLabel}</div>
            </div>
          </div>
          <button type="button" onClick={logout} className="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-lg border border-[#405448] px-3 py-2 text-[11px] font-bold text-[#c4d3ca] hover:border-[#c96e6e] hover:text-white">
            <LogOut className="h-3.5 w-3.5" /> Sign out securely
          </button>
        </div>
      </aside>

      <main className="min-w-0 flex-1">
        <header className="sticky top-0 z-20 flex min-h-[76px] flex-wrap items-center justify-between gap-3 border-b border-[#263a2d] bg-[#0b1710]/95 px-4 py-3 backdrop-blur-md md:px-8">
          <div className="min-w-0">
            <div className="text-[9px] font-black tracking-[0.2em] text-[#a4f53b]">DSP ACADEMY · INTERNAL OPERATIONS</div>
            <div className="mt-1 text-sm font-bold text-white">Platform governance environment</div>
          </div>
          <div className="flex items-center gap-2">
            <span className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[9px] font-black tracking-[0.12em] ${securityReady ? 'border-[#426c49] bg-[#12291a] text-[#b8fa81]' : 'border-[#765d2f] bg-[#2b2212] text-[#f2d58a]'}`}>
              {securityReady ? <ShieldCheck className="h-3.5 w-3.5" /> : <LockKeyhole className="h-3.5 w-3.5" />}
              {securityReady ? 'MFA VERIFIED' : 'SECURITY SETUP REQUIRED'}
            </span>
            <button type="button" onClick={logout} title="Sign out securely" aria-label="Sign out securely" className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#3b5143] text-[#c7d6cc] hover:bg-[#1a2c20]">
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </header>

        <div className="mx-auto w-full max-w-[1680px] px-4 py-5 md:px-8 md:py-8">
          {securityLoading ? (
            <div className="flex min-h-[420px] flex-col items-center justify-center gap-3 text-center">
              <Activity className="h-7 w-7 animate-pulse text-[#a4f53b]" />
              <div className="text-sm font-semibold text-white">Verifying administrator security…</div>
              <div className="text-xs text-[#8fa698]">The control centre stays locked until verification completes.</div>
            </div>
          ) : !securityReady ? (
            <div className="mx-auto max-w-4xl space-y-5">
              <div className="rounded-2xl border border-[#354d3c] bg-[#101d14] p-5 md:p-7">
                <div className="flex items-center gap-3">
                  <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#a4f53b]/10 text-[#baff7e]">
                    <LockKeyhole className="h-5 w-5" />
                  </div>
                  <div>
                    <div className="text-[10px] font-black tracking-[0.18em] text-[#baff7e]">ADMIN ACCESS GATE</div>
                    <h1 className="mb-0 mt-1 text-xl font-extrabold text-white md:text-2xl">Secure your administrator account</h1>
                  </div>
                </div>
                <p className="mb-0 mt-4 max-w-3xl text-sm leading-6 text-[#bdccc2]">
                  Before platform data or controls can load, verify a second factor for this session and register two authenticator devices. Every privileged API call independently checks the AAL2 session, while the second device provides a recovery path.
                </p>
                <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="rounded-xl border border-[#344a39] bg-[#0a160e] p-4">
                    <div className="text-[9px] font-black tracking-[0.15em] text-[#9cb4a2]">VERIFIED DEVICES</div>
                    <div className="mt-1 text-2xl font-black tabular-nums text-white">{security.verifiedFactors} / 2</div>
                  </div>
                  <div className="rounded-xl border border-[#344a39] bg-[#0a160e] p-4">
                    <div className="text-[9px] font-black tracking-[0.15em] text-[#9cb4a2]">SESSION ASSURANCE</div>
                    <div className="mt-1 text-2xl font-black text-white">{security.currentLevel === 'aal2' ? 'Verified' : 'Not verified'}</div>
                  </div>
                </div>
              </div>
              {securityError && (
                <div role="alert" className="rounded-xl border border-[#8f4747] bg-[#2a1515] p-4 text-xs leading-5 text-[#ffc3c3]">
                  {securityError}
                  <button type="button" onClick={() => void refreshSecurity()} className="ml-2 font-bold underline">Retry security check</button>
                </div>
              )}
              <PlatformAdminMfaPanel isPlatformAdmin={hasAdminAuthority} onVerified={() => void refreshSecurity()} />
            </div>
          ) : (
            <PlatformAdminModule activeTab={activeTab} onActiveTabChange={setActiveTab} showTabNavigation={false} />
          )}
        </div>
      </main>
    </div>
  );
};
