import React, { useEffect, useState } from 'react';
import {
  ShieldCheck,
  AlertTriangle,
  ArrowRight,
  LogOut,
  Lock,
  CheckCircle2,
  Mail,
  RefreshCw,
} from 'lucide-react';
import { apiRequest } from '../../services/apiClient';
import { useApp } from '../../contexts/AppContext';
import { supabase, isSupabaseConfigured } from '../../lib/supabase';

interface ValidatedInvite {
  organizationId: string;
  organizationName: string;
  staffId: string;
  firstName: string;
  lastName: string;
  fullName: string;
  email: string;
  jobTitle: string;
  department: string;
  expiresAt: string;
  hasExistingAccount: boolean;
}

type InviteErrorState = {
  code:
    | 'expired'
    | 'revoked'
    | 'used'
    | 'account_already_activated'
    | 'suspended'
    | 'deactivated'
    | 'invalid'
    | 'error';
  message: string;
  canOpenPortal?: boolean;
  organizationId?: string;
  staffEmail?: string;
};

export const StaffInvitationOnboarding: React.FC<{ onDone: () => void }> = ({ onDone }) => {
  const { user, logout, hydrateWithToken, setCurrentSection, showToast } = useApp();
  const [token] = useState<string>(() => {
    if (typeof window === 'undefined') return '';
    return new URLSearchParams(window.location.search).get('token') || '';
  });
  const [checking, setChecking] = useState(true);
  const [invite, setInvite] = useState<ValidatedInvite | null>(null);
  const [errorState, setErrorState] = useState<InviteErrorState | null>(null);
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [requiresSignIn, setRequiresSignIn] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  // Request new invitation form state
  const [requestOpen, setRequestOpen] = useState(false);
  const [requestEmail, setRequestEmail] = useState('');
  const [requestNote, setRequestNote] = useState('');
  const [requestSending, setRequestSending] = useState(false);
  const [requestConfirmation, setRequestConfirmation] = useState<string | null>(null);
  const [requestError, setRequestError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const validate = async () => {
      if (!token.trim()) {
        setErrorState({
          code: 'invalid',
          message: 'No staff access link token was found in this URL.',
        });
        setChecking(false);
        return;
      }
      setChecking(true);
      setErrorState(null);
      try {
        const res = await apiRequest<{
          valid: boolean;
          invitation: ValidatedInvite;
        }>(`/api/staff-invitations/validate?token=${encodeURIComponent(token)}`);
        if (!cancelled) {
          setInvite(res.invitation);
          setRequiresSignIn(Boolean(res.invitation?.hasExistingAccount));
        }
      } catch (err: any) {
        if (!cancelled) {
          const payload = err?.payload || {};
          const rawCode = String(payload.status || '').toLowerCase();
          const code: InviteErrorState['code'] =
            rawCode === 'expired' ||
            rawCode === 'revoked' ||
            rawCode === 'used' ||
            rawCode === 'account_already_activated' ||
            rawCode === 'suspended' ||
            rawCode === 'deactivated' ||
            rawCode === 'invalid'
              ? (rawCode as InviteErrorState['code'])
              : err?.message?.toLowerCase().includes('already been used')
              ? 'account_already_activated'
              : err?.message?.toLowerCase().includes('expired')
              ? 'expired'
              : err?.message?.toLowerCase().includes('revoked')
              ? 'revoked'
              : 'error';
          setErrorState({
            code,
            message:
              err?.message ||
              'This staff access link is invalid, expired, or has already been used.',
            canOpenPortal: Boolean(payload.canOpenPortal),
            organizationId: payload.organizationId,
            staffEmail: typeof payload.staffEmail === 'string' ? payload.staffEmail.trim().toLowerCase() : undefined,
          });
        }
      } finally {
        if (!cancelled) setChecking(false);
      }
    };
    void validate();
    return () => {
      cancelled = true;
    };
  }, [token]);

  useEffect(() => {
    if (checking || user || errorState?.code !== 'account_already_activated' || !errorState.staffEmail) return;
    // The generated invitation is a one-time activation token. Once consumed,
    // the same link becomes a route to dedicated staff sign-in, never another
    // account-activation opportunity.
    const target = `/staff-login?email=${encodeURIComponent(errorState.staffEmail)}`;
    if (typeof window !== 'undefined') window.location.replace(target);
  }, [checking, errorState, user]);

  const signedInEmail = String(user?.email || '').trim().toLowerCase();
  const invitedEmail = String(invite?.email || '').trim().toLowerCase();
  const isMismatchedAccount = Boolean(user && invite && signedInEmail && signedInEmail !== invitedEmail);
  const isMatchingSignedInAccount = Boolean(
    user && invite && signedInEmail && signedInEmail === invitedEmail
  );

  const navigateToPortal = () => {
    if (typeof window !== 'undefined') {
      window.history.replaceState({}, '', '/staff-portal');
    }
    setCurrentSection('staff_portal');
    onDone();
  };

  const navigateToSignIn = () => {
    if (typeof window !== 'undefined') {
      const emailQuery = errorState?.staffEmail ? `?email=${encodeURIComponent(errorState.staffEmail)}` : '';
      window.location.assign(`/staff-login${emailQuery}`);
    }
  };

  const handleAcceptAsSignedInUser = async () => {
    if (!invite || isMismatchedAccount) return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      const res = await apiRequest<{
        accepted: boolean;
        organizationId: string;
      }>('/api/staff-invitations/accept', {
        method: 'POST',
        body: JSON.stringify({ token }),
      });
      if (isSupabaseConfigured && supabase) {
        const { data } = await supabase.auth.getSession();
        if (data.session?.access_token) {
          await hydrateWithToken(data.session.access_token, res.organizationId);
        }
      }
      showToast(`Welcome to ${invite.organizationName}. Your execution portal is ready.`);
      navigateToPortal();
    } catch (err: any) {
      setSubmitError(err?.message || 'Unable to activate your staff access.');
    } finally {
      setSubmitting(false);
    }
  };

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!invite) return;
    setSubmitError(null);

    if (!requiresSignIn && password !== confirmPassword) {
      setSubmitError('Passwords do not match.');
      return;
    }
    if (password.length < 8) {
      setSubmitError('Password must be at least 8 characters long.');
      return;
    }

    setSubmitting(true);
    try {
      let targetOrgId = invite.organizationId;

      if (requiresSignIn) {
        if (!isSupabaseConfigured || !supabase) {
          throw new Error('Authentication service is unavailable.');
        }
        const { data, error } = await supabase.auth.signInWithPassword({
          email: invitedEmail,
          password,
        });
        if (error || !data.session?.access_token) {
          throw new Error(error?.message || 'Invalid password for this account.');
        }
        await apiRequest('/api/staff-invitations/accept', {
          method: 'POST',
          headers: { Authorization: `Bearer ${data.session.access_token}` },
          body: JSON.stringify({ token }),
        });
        await hydrateWithToken(data.session.access_token, targetOrgId);
      } else {
        const completed = await apiRequest<{
          accepted: boolean;
          organizationId: string;
        }>('/api/staff-invitations/complete', {
          method: 'POST',
          body: JSON.stringify({ token, password }),
        });
        targetOrgId = completed.organizationId;
        if (isSupabaseConfigured && supabase) {
          const { data, error } = await supabase.auth.signInWithPassword({
            email: invitedEmail,
            password,
          });
          if (error || !data.session?.access_token) {
            throw new Error(
              error?.message ||
                'Account activated. Please sign in on the login page to enter your portal.'
            );
          }
          await hydrateWithToken(data.session.access_token, targetOrgId);
        }
      }

      showToast(`Access activated for ${invite.organizationName}.`);
      navigateToPortal();
    } catch (err: any) {
      if (err?.message?.toLowerCase().includes('already exists')) {
        setRequiresSignIn(true);
      }
      setSubmitError(err?.message || 'Unable to complete onboarding.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRequestNewInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    setRequestError(null);
    setRequestConfirmation(null);
    setRequestSending(true);
    try {
      const res = await apiRequest<{ requested: boolean; message: string }>(
        '/api/staff-invitations/request-new',
        {
          method: 'POST',
          body: JSON.stringify({ email: requestEmail.trim(), reason: requestNote.trim() }),
        }
      );
      setRequestConfirmation(
        res.message ||
          'If your email is registered with an active workspace, your administrator has been notified.'
      );
      setRequestNote('');
    } catch (err: any) {
      setRequestError(err?.message || 'Could not submit your request. Please try again.');
    } finally {
      setRequestSending(false);
    }
  };

  const errorHeading =
    errorState?.code === 'account_already_activated'
      ? 'Account already activated'
      : errorState?.code === 'expired'
      ? 'Access link expired'
      : errorState?.code === 'revoked'
      ? 'Access link revoked'
      : errorState?.code === 'suspended'
      ? 'Access temporarily suspended'
      : errorState?.code === 'deactivated'
      ? 'Access deactivated'
      : 'Access link unavailable';

  const isAlreadyActive = errorState?.code === 'account_already_activated';
  const showRequestOption =
    errorState?.code === 'expired' ||
    errorState?.code === 'revoked' ||
    errorState?.code === 'used' ||
    errorState?.code === 'invalid';

  return (
    <div className="min-h-screen bg-[#031009] text-[#15221b] flex items-center justify-center p-4">
      <div className="w-full max-w-md rounded-2xl border border-[#1d3b29] bg-white p-6 sm:p-8 shadow-2xl">
        <div className="flex items-center gap-2.5 mb-5">
          <div className="w-9 h-9 rounded-lg bg-[#9ff63a] text-[#06160a] font-black flex items-center justify-center shrink-0">
            D
          </div>
          <div>
            <div className="text-[10px] font-bold uppercase tracking-wider text-[#16834b]">
              DSP SMART · Staff Onboarding
            </div>
            <h1 className="text-base font-bold text-[#15221b] leading-tight">
              Staff Execution Portal Access
            </h1>
          </div>
        </div>

        {checking ? (
          <div className="flex items-center gap-2.5 text-xs text-[#52635a] py-6">
            <RefreshCw className="w-4 h-4 animate-spin text-[#16834b]" />
            Verifying your unique access link…
          </div>
        ) : errorState || !invite ? (
          <div className="space-y-4">
            <div
              className={`rounded-xl border p-4 text-xs flex items-start gap-2.5 ${
                isAlreadyActive
                  ? 'border-[#cfe8d7] bg-[#f4fbf6] text-[#184b2e]'
                  : 'border-rose-200 bg-rose-50 text-rose-900'
              }`}
            >
              {isAlreadyActive ? (
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-[#16834b]" />
              ) : (
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
              )}
              <div>
                <div className="font-bold">{errorHeading}</div>
                <p className="mt-1 leading-relaxed">
                  {errorState?.message || 'This staff access link is unavailable.'}
                </p>
                {isAlreadyActive && (
                  <p className="mt-2 text-[11px] text-[#356347]">
                    Onboarding links work once for security. Your original access link now takes you to the dedicated Staff Portal sign-in page.
                  </p>
                )}
              </div>
            </div>

            {isAlreadyActive && user && errorState?.canOpenPortal && (
              <button
                type="button"
                onClick={navigateToPortal}
                className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-[#16834b] hover:bg-[#116d3e] text-white px-4 py-2.5 text-xs font-bold cursor-pointer"
              >
                <ShieldCheck className="w-4 h-4" />
                Open My Execution Portal
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}

            {!isAlreadyActive && !errorState?.canOpenPortal && (
              <button
                type="button"
                onClick={navigateToSignIn}
                className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-[#16834b] hover:bg-[#116d3e] text-white px-4 py-2.5 text-xs font-bold cursor-pointer"
              >
                Go to sign in
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}

            {isAlreadyActive && !user && (
              <button
                type="button"
                onClick={navigateToSignIn}
                className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-[#16834b] hover:bg-[#116d3e] text-white px-4 py-2.5 text-xs font-bold cursor-pointer"
              >
                Sign in to My Execution Portal
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}

            {showRequestOption && (
              <div className="pt-2 border-t border-[#eef2ef]">
                {!requestOpen ? (
                  <button
                    type="button"
                    onClick={() => setRequestOpen(true)}
                    className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#dfe7e1] bg-white hover:bg-[#f7faf8] px-4 py-2.5 text-xs font-semibold text-[#15221b] cursor-pointer"
                  >
                    <Mail className="w-3.5 h-3.5 text-[#16834b]" />
                    Request a new access link
                  </button>
                ) : (
                  <form onSubmit={handleRequestNewInvite} className="space-y-2.5">
                    <div className="text-[11px] font-bold text-[#15221b]">
                      Notify your workspace administrator
                    </div>
                    {requestError && (
                      <div className="rounded-lg border border-rose-200 bg-rose-50 p-2.5 text-[11px] text-rose-900">
                        {requestError}
                      </div>
                    )}
                    {requestConfirmation && (
                      <div className="rounded-lg border border-[#cfe8d7] bg-[#f4fbf6] p-2.5 text-[11px] text-[#184b2e]">
                        {requestConfirmation}
                      </div>
                    )}
                    <input
                      required
                      type="email"
                      value={requestEmail}
                      onChange={(e) => setRequestEmail(e.target.value)}
                      placeholder="Your work email address"
                      className="w-full rounded-lg border border-[#dfe7e1] px-3 py-2 text-xs bg-white outline-none focus:border-[#16834b]"
                    />
                    <input
                      value={requestNote}
                      onChange={(e) => setRequestNote(e.target.value)}
                      placeholder="Optional note (e.g. previous link expired)"
                      className="w-full rounded-lg border border-[#dfe7e1] px-3 py-2 text-xs bg-white outline-none focus:border-[#16834b]"
                    />
                    <div className="flex gap-2">
                      <button
                        type="submit"
                        disabled={requestSending}
                        className="flex-1 rounded-lg bg-[#10251a] hover:bg-[#1a3a29] text-white px-3 py-2 text-xs font-bold disabled:opacity-50 cursor-pointer"
                      >
                        {requestSending ? 'Sending…' : 'Send request'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setRequestOpen(false)}
                        className="rounded-lg border border-[#dfe7e1] px-3 py-2 text-xs font-semibold text-[#52635a] cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  </form>
                )}
              </div>
            )}

            <button
              type="button"
              onClick={navigateToSignIn}
              className="w-full rounded-lg border border-[#dfe7e1] px-4 py-2 text-xs font-semibold text-[#52635a] hover:bg-[#f7faf8] cursor-pointer"
            >
              Return to sign in
            </button>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="rounded-xl border border-[#dcebe1] bg-[#f5faf6] p-4 text-xs space-y-1">
              <div className="text-[11px] font-semibold text-[#16834b]">
                Workspace: {invite.organizationName}
              </div>
              <div className="text-sm font-bold text-[#15221b]">{invite.fullName}</div>
              <div className="text-[#52635a]">
                {invite.jobTitle} · {invite.department}
              </div>
              <div className="text-[11px] text-[#718078]">{invite.email}</div>
            </div>

            {submitError && (
              <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-900">
                {submitError}
              </div>
            )}

            {isMismatchedAccount ? (
              <div className="space-y-3">
                <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900">
                  You are currently signed in as <b>{user?.email}</b>, which does not match the invited staff email <b>{invite.email}</b>. Sign out before claiming this invitation.
                </div>
                <button
                  type="button"
                  onClick={() => logout()}
                  className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-[#10251a] text-white px-4 py-2.5 text-xs font-bold cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  Sign out to continue as {invite.email}
                </button>
              </div>
            ) : isMatchingSignedInAccount ? (
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleAcceptAsSignedInUser()}
                className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-[#16834b] hover:bg-[#116d3e] text-white px-4 py-2.5 text-xs font-bold disabled:opacity-50 cursor-pointer"
              >
                <ShieldCheck className="w-4 h-4" />
                {submitting ? 'Activating workspace…' : 'Accept & Open My Execution Portal'}
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            ) : (
              <form onSubmit={handlePasswordSubmit} className="space-y-3">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#52635a]">
                  <Lock className="w-3.5 h-3.5 text-[#16834b]" />
                  {requiresSignIn
                    ? 'Sign in with your existing DSP SMART password to link this workspace.'
                    : 'Set your staff account password to activate your Execution Portal.'}
                </div>
                <label className="block text-xs font-semibold text-[#52635a]">
                  {requiresSignIn ? 'Password' : 'Create password (min 8 characters)'}
                  <input
                    required
                    type="password"
                    minLength={8}
                    autoComplete={requiresSignIn ? 'current-password' : 'new-password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="block w-full mt-1 border border-[#dfe7e1] rounded-lg px-3 py-2 text-xs bg-white outline-none focus:border-[#16834b]"
                  />
                </label>
                {!requiresSignIn && (
                  <label className="block text-xs font-semibold text-[#52635a]">
                    Confirm password
                    <input
                      required
                      type="password"
                      minLength={8}
                      autoComplete="new-password"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      className="block w-full mt-1 border border-[#dfe7e1] rounded-lg px-3 py-2 text-xs bg-white outline-none focus:border-[#16834b]"
                    />
                  </label>
                )}
                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-[#16834b] hover:bg-[#116d3e] text-white px-4 py-2.5 text-xs font-bold disabled:opacity-50 cursor-pointer"
                >
                  {submitting
                    ? 'Activating access…'
                    : requiresSignIn
                    ? 'Sign in & Open Staff Portal'
                    : 'Activate Account & Open Staff Portal'}
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </form>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
