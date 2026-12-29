import React, { useState } from 'react';
import { ArrowRight, Eye, EyeOff, Lock, Mail, ShieldCheck, Loader2 } from 'lucide-react';
import { apiRequest } from '../../services/apiClient';
import { useApp } from '../../contexts/AppContext';
import { supabase, isSupabaseConfigured } from '../../lib/supabase';

interface StaffAccessStatus {
  active: boolean;
  organizationId: string;
  organizationIds?: string[];
}

interface StaffPortalLoginProps {
  initialEmail?: string;
  onAuthenticated: () => void;
}

export const StaffPortalLogin: React.FC<StaffPortalLoginProps> = ({
  initialEmail = '',
  onAuthenticated,
}) => {
  const { hydrateWithToken, setCurrentSection, showToast } = useApp();
  const [email, setEmail] = useState(initialEmail.trim().toLowerCase());
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (submitting) return;
    setError(null);

    const normalizedEmail = email.trim().toLowerCase();
    if (!/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(normalizedEmail)) {
      setError('Enter the email address your administrator used to create your staff account.');
      return;
    }
    if (!password) {
      setError('Enter the password you created during staff account setup.');
      return;
    }
    if (!isSupabaseConfigured || !supabase) {
      setError('The authentication service is unavailable. Please try again shortly.');
      return;
    }

    setSubmitting(true);
    let authenticatedThisAttempt = false;
    try {
      const { data, error: authError } = await supabase.auth.signInWithPassword({
        email: normalizedEmail,
        password,
      });
      if (authError || !data.session?.access_token) {
        throw new Error(authError?.message?.toLowerCase().includes('invalid login credentials')
          ? 'The email or password is incorrect. Check the email used for your staff account and try again.'
          : authError?.message || 'Unable to sign in. Please try again.');
      }

      authenticatedThisAttempt = true;
      const access = await apiRequest<StaffAccessStatus>('/api/staff-portal/access-status', {
        headers: { Authorization: `Bearer ${data.session.access_token}` },
      });

      if (!access.active || !access.organizationId) {
        throw new Error('This account does not have active Staff Execution Portal access. Contact your workspace administrator.');
      }

      // Change the URL before hydrating AppContext so the general login redirect
      // cannot take over the staff-specific sign-in flow.
      window.history.replaceState({}, document.title, '/staff-portal');
      setCurrentSection('staff_portal');
      await hydrateWithToken(data.session.access_token, access.organizationId);
      showToast('Welcome back to your Staff Execution Portal.');
      onAuthenticated();
    } catch (err: any) {
      if (authenticatedThisAttempt && supabase) {
        await supabase.auth.signOut().catch(() => undefined);
      }
      setError(err?.message || 'Unable to sign in to the Staff Execution Portal.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="min-h-screen bg-[#031009] text-white flex items-center justify-center p-4">
      <section className="w-full max-w-md rounded-2xl border border-[#1d3b29] bg-white text-[#15221b] p-6 sm:p-8 shadow-2xl">
        <div className="flex items-center gap-3 mb-7">
          <div className="w-10 h-10 rounded-xl bg-[#9ff63a] text-[#06160a] font-black text-lg flex items-center justify-center">
            D
          </div>
          <div>
            <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#16834b]">DSP SMART · Staff Portal</p>
            <p className="text-sm font-bold text-[#15221b]">Staff Execution Portal</p>
          </div>
        </div>

        <div className="mb-6">
          <div className="inline-flex items-center gap-2 rounded-full bg-[#eff8f1] border border-[#d9ebde] px-3 py-1.5 text-[11px] font-semibold text-[#17633a] mb-4">
            <ShieldCheck className="w-3.5 h-3.5" />
            Dedicated staff sign-in
          </div>
          <h1 className="text-2xl font-extrabold tracking-tight text-[#15221b]">Welcome back</h1>
          <p className="mt-1.5 text-sm leading-relaxed text-[#637269]">
            Sign in with the email address registered by your workspace administrator and the password you created.
          </p>
        </div>

        {error && (
          <div role="alert" className="mb-4 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-3 text-xs leading-relaxed text-rose-900">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <label className="block text-xs font-semibold text-[#52635a]">
            Staff email address
            <span className="mt-1.5 flex items-center gap-2 rounded-lg border border-[#dfe7e1] bg-white px-3.5 focus-within:border-[#16834b]">
              <Mail className="w-4 h-4 shrink-0 text-[#829287]" />
              <input
                type="email"
                required
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder="name@company.com"
                className="w-full min-w-0 py-3 text-sm text-[#15221b] placeholder-[#9aa69e] outline-none"
              />
            </span>
          </label>

          <label className="block text-xs font-semibold text-[#52635a]">
            Password
            <span className="mt-1.5 flex items-center gap-2 rounded-lg border border-[#dfe7e1] bg-white px-3.5 focus-within:border-[#16834b]">
              <Lock className="w-4 h-4 shrink-0 text-[#829287]" />
              <input
                type={showPassword ? 'text' : 'password'}
                required
                autoComplete="current-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                placeholder="Your staff account password"
                className="w-full min-w-0 py-3 text-sm text-[#15221b] placeholder-[#9aa69e] outline-none"
              />
              <button
                type="button"
                onClick={() => setShowPassword((value) => !value)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                className="shrink-0 p-1 text-[#7b8a80] hover:text-[#16834b]"
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </span>
          </label>

          <button
            type="submit"
            disabled={submitting}
            className="w-full min-h-12 rounded-lg bg-[#16834b] hover:bg-[#116d3e] text-white px-4 py-3 text-sm font-bold inline-flex items-center justify-center gap-2 disabled:opacity-60"
          >
            {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <ShieldCheck className="w-4 h-4" />}
            {submitting ? 'Verifying staff access…' : 'Sign in to Staff Portal'}
            {!submitting && <ArrowRight className="w-4 h-4" />}
          </button>
        </form>

        <div className="mt-5 border-t border-[#edf1ee] pt-4 text-center text-[11px] leading-relaxed text-[#7b8980]">
          If you cannot access your account, contact your workspace administrator to request password assistance or a new staff access link.
        </div>
      </section>
    </main>
  );
};
