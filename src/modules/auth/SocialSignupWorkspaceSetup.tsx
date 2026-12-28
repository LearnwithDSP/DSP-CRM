import React, { useMemo, useState } from 'react';
import { ArrowRight, Building2, Loader2, LogOut, ShieldCheck, UserRound } from 'lucide-react';
import { useApp } from '../../contexts/AppContext';

const INDUSTRIES = [
  'General Business',
  'Digital Advertising & Growth',
  'Agency / Professional Services',
  'E-commerce & Retail',
  'Education',
  'Healthcare',
  'Financial Services',
  'Real Estate',
  'Technology & Software',
  'Media & Publishing',
  'Other',
];

function defaultWorkspaceName(fullName: string): string {
  const firstName = fullName.trim().split(/\s+/)[0] || 'My';
  return firstName + "'s Workspace";
}

export const SocialSignupWorkspaceSetup: React.FC = () => {
  const { user, completeSocialSignup, logout } = useApp();
  const initialName = useMemo(() => defaultWorkspaceName(user?.fullName || ''), [user?.fullName]);
  const [workspaceName, setWorkspaceName] = useState(initialName);
  const [industry, setIndustry] = useState('General Business');
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setErrorMessage(null);
    if (workspaceName.trim().length < 2) {
      setErrorMessage('Enter a workspace name with at least 2 characters.');
      return;
    }
    if (!acceptedTerms) {
      setErrorMessage('Please agree to the Terms of Service and Privacy Policy to continue.');
      return;
    }

    setSubmitting(true);
    try {
      await completeSocialSignup({ organizationName: workspaceName, industry });
    } catch (error: any) {
      setErrorMessage(error?.message || 'We could not finish setting up your workspace. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#031009] text-white flex items-center justify-center px-4 py-10">
      <div className="w-full max-w-xl rounded-[22px] border border-[#245234] bg-gradient-to-br from-[#0c2b18] via-[#071e11] to-[#04150b] shadow-[0_30px_90px_rgba(0,0,0,0.55)] p-6 sm:p-9">
        <div className="flex items-center gap-3 mb-7">
          <div className="w-11 h-11 rounded-xl bg-[#a4f53b] text-[#06160a] flex items-center justify-center">
            <Building2 className="w-5 h-5" />
          </div>
          <div>
            <p className="text-[10px] uppercase tracking-[0.16em] text-[#9bb9a5] font-bold">DSP SMART onboarding</p>
            <p className="text-sm font-extrabold text-white">Your account is connected</p>
          </div>
        </div>

        <div className="mb-7">
          <h1 className="text-[28px] sm:text-[32px] leading-tight font-extrabold tracking-tight">Set up your workspace</h1>
          <p className="mt-2 text-sm leading-relaxed text-[#b4cabb]">
            Welcome, {user?.fullName?.split(/\s+/)[0] || 'there'}. Your social account is verified. Add a few workspace details to finish creating your DSP SMART account.
          </p>
        </div>

        <div className="mb-6 flex items-center gap-3 rounded-xl border border-[#214b2f] bg-[#06170d]/75 px-4 py-3">
          <UserRound className="w-4 h-4 text-[#a4f53b]" />
          <div className="min-w-0">
            <p className="text-[10px] text-[#7fa18c] font-bold uppercase tracking-wide">Signed in as</p>
            <p className="text-sm font-semibold text-white truncate">{user?.email || user?.fullName || 'Connected account'}</p>
          </div>
          <span className="ml-auto inline-flex items-center gap-1.5 text-[10px] font-bold text-[#c6f7a1]">
            <ShieldCheck className="w-3.5 h-3.5" /> Verified
          </span>
        </div>

        <form onSubmit={handleSubmit} className="space-y-5">
          <div>
            <label htmlFor="social-workspace-name" className="block mb-2 text-[11px] font-bold text-[#b9d2c1]">Workspace name</label>
            <input
              id="social-workspace-name"
              value={workspaceName}
              onChange={(event) => setWorkspaceName(event.target.value)}
              maxLength={120}
              required
              className="w-full rounded-xl border border-[#2a5b3a] bg-[#06170d] px-4 py-3.5 text-sm text-white placeholder-[#688574] outline-none focus:border-[#a4f53b] focus:ring-2 focus:ring-[#a4f53b]/15"
              placeholder="e.g. Acme Marketing"
            />
          </div>

          <div>
            <label htmlFor="social-workspace-industry" className="block mb-2 text-[11px] font-bold text-[#b9d2c1]">Industry</label>
            <select
              id="social-workspace-industry"
              value={industry}
              onChange={(event) => setIndustry(event.target.value)}
              className="w-full rounded-xl border border-[#2a5b3a] bg-[#06170d] px-4 py-3.5 text-sm text-white outline-none focus:border-[#a4f53b]"
            >
              {INDUSTRIES.map((value) => <option key={value} value={value}>{value}</option>)}
            </select>
          </div>

          <label className="flex items-start gap-3 text-xs leading-relaxed text-[#bfd5c7]">
            <input
              type="checkbox"
              checked={acceptedTerms}
              onChange={(event) => setAcceptedTerms(event.target.checked)}
              className="mt-0.5 h-4 w-4 accent-[#a4f53b]"
            />
            <span>
              I agree to the <a href="/terms-of-service" target="_blank" rel="noopener noreferrer" className="font-semibold text-[#a4f53b] underline underline-offset-2">Terms of Service</a> and <a href="/privacy-policy" target="_blank" rel="noopener noreferrer" className="font-semibold text-[#a4f53b] underline underline-offset-2">Privacy Policy</a>.
            </span>
          </label>

          {errorMessage && (
            <div role="alert" className="rounded-xl border border-[#7f2d34] bg-[#2a0f12] px-4 py-3 text-xs text-[#fca5a5]">
              {errorMessage}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full rounded-xl bg-[#a4f53b] px-5 py-3.5 text-sm font-extrabold text-[#06160a] inline-flex items-center justify-center gap-2 hover:bg-[#b6ff54] transition-colors disabled:opacity-60"
          >
            {submitting ? <><Loader2 className="w-4 h-4 animate-spin" /> Creating your workspace...</> : <>Create my workspace <ArrowRight className="w-4 h-4" /></>}
          </button>
        </form>

        <button
          type="button"
          onClick={logout}
          className="mt-5 w-full inline-flex items-center justify-center gap-2 text-xs font-semibold text-[#9eb9a8] hover:text-white transition-colors"
        >
          <LogOut className="w-3.5 h-3.5" /> Sign out
        </button>
      </div>
    </div>
  );
};
