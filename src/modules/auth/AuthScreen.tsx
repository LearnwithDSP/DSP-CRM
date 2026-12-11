import React, { useEffect, useMemo, useState } from 'react';
import {
  User,
  Mail,
  Lock,
  Eye,
  EyeOff,
  ArrowRight,
  Check,
  Zap,
  Cpu,
  BarChart3,
  Rocket,
  Loader2,
  CheckCircle2,
  X,
  ShieldCheck,
} from 'lucide-react';
import { useApp } from '../../contexts/AppContext';
import { isSupabaseConfigured } from '../../lib/supabase';
import { AnimatedAfricaGlobe } from '../../components/auth/AnimatedAfricaGlobe';

interface AuthScreenProps {
  initialMode?: 'login' | 'register';
  isPlatformAdminPortal?: boolean;
  onBackToHome?: () => void;
}

function deriveOrganizationName(fullName: string, email: string): string {
  const domain = (email.split('@')[1] || '').toLowerCase();
  const consumerDomains = [
    'gmail.com',
    'yahoo.com',
    'outlook.com',
    'hotmail.com',
    'icloud.com',
    'proton.me',
  ];
  if (domain && !consumerDomains.includes(domain)) {
    const root = domain.split('.')[0] || '';
    if (root.length >= 2) {
      return `${root.charAt(0).toUpperCase()}${root.slice(1)} Workspace`;
    }
  }
  const first = fullName.trim().split(/\s+/)[0] || 'My';
  return `${first}'s Workspace`;
}

export const AuthScreen: React.FC<AuthScreenProps> = ({
  initialMode = 'register',
  isPlatformAdminPortal = false,
  onBackToHome,
}) => {
  const {
    authStatus,
    supabaseRecoveryMode,
    claimAdmin,
    login,
    registerSaas,
    requestPasswordReset,
    updateRecoveredPassword,
    resendVerificationEmail,
  } = useApp();

  const supabaseActive = Boolean(isSupabaseConfigured || authStatus?.supabaseConfigured);
  const needsAdminClaim = Boolean(authStatus && !authStatus.adminClaimed && !supabaseActive);
  const [mode, setMode] = useState<'login' | 'register' | 'forgot'>(
    isPlatformAdminPortal ? 'login' : initialMode
  );
  const [verificationEmail, setVerificationEmail] = useState<string | null>(null);
  const [resetSent, setResetSent] = useState(false);
  const [newRecoveryPassword, setNewRecoveryPassword] = useState('');

  useEffect(() => {
    if (isPlatformAdminPortal && mode === 'register') {
      setMode('login');
    }
  }, [isPlatformAdminPortal, mode]);

  // First-run admin claim state (local-only mode without Supabase)
  const [adminName, setAdminName] = useState('Patrick Ezeji');
  const [adminPassword, setAdminPassword] = useState('');

  // Login state
  const [email, setEmail] = useState(() =>
    isPlatformAdminPortal && isSupabaseConfigured ? '' : 'patrick@dspacademy.org'
  );
  const [password, setPassword] = useState('');
  const [showLoginPassword, setShowLoginPassword] = useState(false);

  useEffect(() => {
    if (isPlatformAdminPortal && supabaseActive && email === 'patrick@dspacademy.org') {
      setEmail('');
    }
  }, [isPlatformAdminPortal, supabaseActive, email]);

  // Free Trial Sign-Up state (exact fields from reference design)
  const [regName, setRegName] = useState('');
  const [regEmail, setRegEmail] = useState('');
  const [regPassword, setRegPassword] = useState('');
  const [regConfirmPassword, setRegConfirmPassword] = useState('');
  const [showRegPassword, setShowRegPassword] = useState(false);
  const [showRegConfirm, setShowRegConfirm] = useState(false);
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [touchedConfirm, setTouchedConfirm] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [regSuccess, setRegSuccess] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [legalDoc, setLegalDoc] = useState<'terms' | 'privacy' | null>(null);

  // Password requirements & strength evaluation
  const pwRules = useMemo(() => {
    const hasLength = regPassword.length >= 8;
    const hasLower = /[a-z]/.test(regPassword);
    const hasUpper = /[A-Z]/.test(regPassword);
    const hasNumOrSpecial = /[0-9!@#$%^&*()_+\-=[\]{};':"\\|,.<>/?`~]/.test(regPassword);
    const score = [hasLength, hasLower, hasUpper, hasNumOrSpecial].filter(Boolean).length;
    return { hasLength, hasLower, hasUpper, hasNumOrSpecial, score };
  }, [regPassword]);

  const strengthMeta = useMemo(() => {
    if (!regPassword) return { label: 'Password strength', color: '#5f7e69', barColor: '#254c33' };
    if (pwRules.score <= 1) return { label: 'Weak', color: '#f87171', barColor: '#ef4444' };
    if (pwRules.score === 2) return { label: 'Fair', color: '#fbbf24', barColor: '#f59e0b' };
    if (pwRules.score === 3) return { label: 'Good', color: '#bef264', barColor: '#a3e635' };
    return { label: 'Strong password', color: '#a4f53b', barColor: '#a4f53b' };
  }, [regPassword, pwRules.score]);

  const passwordsMatch =
    regConfirmPassword.length > 0 && regPassword === regConfirmPassword;
  const confirmMismatch =
    touchedConfirm && regConfirmPassword.length > 0 && regPassword !== regConfirmPassword;

  const handleClaimAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSubmitting(true);
    try {
      await claimAdmin(adminName, adminPassword);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Unable to set up administrator password.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSubmitting(true);
    try {
      await login(email, password);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Invalid email or password.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting || regSuccess) return;
    setErrorMsg(null);

    if (regName.trim().length < 2) {
      setErrorMsg('Please enter your full name.');
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(regEmail.trim())) {
      setErrorMsg('Please enter a valid work email address.');
      return;
    }
    if (pwRules.score < 4) {
      setErrorMsg('Please satisfy all four password requirements before creating your account.');
      return;
    }
    if (regPassword !== regConfirmPassword) {
      setTouchedConfirm(true);
      setErrorMsg('Passwords do not match.');
      return;
    }
    if (!acceptedTerms) {
      setErrorMsg('Please agree to the Terms of Service and Privacy Policy.');
      return;
    }

    setSubmitting(true);
    try {
      const derivedOrg = deriveOrganizationName(regName, regEmail);
      const outcome = await registerSaas(
        {
          fullName: regName.trim(),
          email: regEmail.trim(),
          password: regPassword,
          organizationName: derivedOrg,
          industry: 'Digital Advertising & Growth',
        },
        async () => {
          setRegSuccess(true);
          await new Promise((resolve) => setTimeout(resolve, 650));
        }
      );
      if (outcome === 'verification_required') {
        setVerificationEmail(regEmail.trim());
      }
    } catch (err: any) {
      setRegSuccess(false);
      setErrorMsg(err?.message || 'Unable to create your DSP SMART account.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRequestReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSubmitting(true);
    try {
      await requestPasswordReset(email);
      setResetSent(true);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Unable to send password recovery email.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleUpdateRecoveredPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (newRecoveryPassword.length < 8) {
      setErrorMsg('Choose a new password of at least 8 characters.');
      return;
    }
    setSubmitting(true);
    try {
      await updateRecoveredPassword(newRecoveryPassword);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Unable to update password.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleResendVerification = async () => {
    if (!verificationEmail) return;
    setErrorMsg(null);
    setSubmitting(true);
    try {
      await resendVerificationEmail(verificationEmail);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Unable to resend verification email.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen relative bg-[#020e07] text-white overflow-x-clip flex flex-col">
      {/* Subtle Geometric Background Beams & Ambient Forest Illumination */}
      <div
        className="pointer-events-none select-none absolute inset-0 overflow-hidden"
        aria-hidden="true"
      >
        <div
          className="absolute -top-44 left-1/4 w-[960px] h-[680px] rounded-full opacity-75"
          style={{
            background:
              'radial-gradient(circle, rgba(24, 118, 57, 0.28) 0%, rgba(4, 24, 12, 0.14) 48%, rgba(2, 14, 7, 0) 74%)',
          }}
        />
        {/* Diagonal crisp architectural light facet lines matching graphic */}
        <svg
          viewBox="0 0 1440 900"
          preserveAspectRatio="none"
          className="absolute inset-0 w-full h-full opacity-55"
        >
          <defs>
            <linearGradient id="beamTopLeft" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#35c45e" stopOpacity="0.22" />
              <stop offset="100%" stopColor="#031209" stopOpacity="0" />
            </linearGradient>
            <linearGradient id="beamBottomRight" x1="100%" y1="100%" x2="0%" y2="0%">
              <stop offset="0%" stopColor="#2aa84d" stopOpacity="0.18" />
              <stop offset="100%" stopColor="#031209" stopOpacity="0" />
            </linearGradient>
          </defs>
          <polygon points="150,0 520,0 0,560 0,240" fill="url(#beamTopLeft)" />
          <polygon points="1440,560 1440,900 840,900" fill="url(#beamBottomRight)" />
          <line x1="0" y1="900" x2="560" y2="540" stroke="#287a43" strokeOpacity="0.32" strokeWidth="1" />
          <line x1="890" y1="900" x2="1440" y2="575" stroke="#287a43" strokeOpacity="0.28" strokeWidth="1" />
          <line x1="1150" y1="0" x2="1440" y2="190" stroke="#287a43" strokeOpacity="0.26" strokeWidth="1" />
        </svg>
      </div>

      {/* Animated 3D-Projected Africa Digital Globe anchored bottom-left */}
      <AnimatedAfricaGlobe />

      {/* Main Two-Column Auth Layout */}
      <div className="relative z-10 flex-1 max-w-[1320px] w-full mx-auto px-5 sm:px-8 lg:px-12 py-8 sm:py-10 flex flex-col justify-between">
        <div className="grid grid-cols-1 lg:grid-cols-[1fr_540px] gap-10 lg:gap-14 items-start lg:items-center my-auto">
          {/* LEFT COLUMN: Brand, Value Proposition & Highlights */}
          <div className="pt-2 lg:pb-36 max-w-[540px]">
            {/* DSP SMART Logo */}
            <div className="dsp-hero-enter flex items-center justify-between gap-4 mb-10 sm:mb-12">
              <button
                type="button"
                onClick={onBackToHome}
                className="inline-flex items-center gap-2.5 text-left cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#a4f53b] rounded-lg"
                title={onBackToHome ? 'Return to DSP SMART homepage' : 'DSP SMART'}
              >
                <span
                  className="w-8 h-8 rounded-[8px] bg-[#a4f53b] flex items-center justify-center shrink-0 shadow-[0_0_24px_rgba(164,245,59,0.28)]"
                  aria-hidden="true"
                >
                  <svg viewBox="0 0 24 24" className="w-4.5 h-4.5 fill-[#05150a]">
                    <path d="M5 4h7.2c4.4 0 7.3 2.9 7.3 8s-2.9 8-7.3 8H5V4zm3.4 3.1v9.8h3.5c2.4 0 4-1.7 4-4.9s-1.6-4.9-4-4.9H8.4z" />
                  </svg>
                </span>
                <span className="font-display text-[21px] font-extrabold tracking-tight text-white">
                  DSP SMART<sup className="text-[9px] font-semibold text-[#9bb9a5] ml-0.5">®</sup>
                </span>
              </button>

              {onBackToHome && (
                <button
                  type="button"
                  onClick={onBackToHome}
                  className="text-xs font-medium text-[#9ec2aa] hover:text-[#a4f53b] transition-colors cursor-pointer"
                >
                  ← Back to site
                </button>
              )}
            </div>

            {/* Hero Headline */}
            <h1
              className="dsp-hero-enter font-display text-[38px] sm:text-[48px] lg:text-[52px] font-extrabold leading-[1.07] tracking-[-0.025em] text-white mb-5"
              style={{ animationDelay: '70ms' }}
            >
              Your next stage of
              <br />
              growth <span className="text-[#a4f53b]">starts here.</span>
            </h1>

            {/* Supporting Paragraph */}
            <p
              className="dsp-hero-enter text-[15px] sm:text-[17px] text-[#c7dbd0] leading-[1.58] max-w-[445px] mb-8 sm:mb-9"
              style={{ animationDelay: '140ms' }}
            >
              Plan, launch, manage and optimise your advertising and customer acquisition from one intelligent platform.
            </p>

            {/* Three Vertical Feature Rows */}
            <div className="space-y-4 sm:space-y-5">
              {[
                {
                  text: 'Intelligent advertising management.',
                  icon: <Zap className="w-5 h-5 text-[#a4f53b]" />,
                  delay: '220ms',
                },
                {
                  text: 'AI-powered campaign optimisation.',
                  icon: <Cpu className="w-5 h-5 text-[#a4f53b]" />,
                  delay: '290ms',
                },
                {
                  text: 'Marketing, CRM and performance insights.',
                  icon: <BarChart3 className="w-5 h-5 text-[#a4f53b]" />,
                  delay: '360ms',
                },
              ].map((feat) => (
                <div
                  key={feat.text}
                  className="dsp-hero-enter flex items-center gap-4"
                  style={{ animationDelay: feat.delay }}
                >
                  <div className="w-11 h-11 rounded-[10px] bg-[#0e321c]/90 border border-[#245c38] flex items-center justify-center shrink-0 shadow-[inset_0_1px_0_rgba(164,245,59,0.12)]">
                    {feat.icon}
                  </div>
                  <span className="text-[15px] sm:text-[16px] font-medium text-[#e7f3eb] leading-snug">
                    {feat.text}
                  </span>
                </div>
              ))}
            </div>
          </div>

          {/* RIGHT COLUMN: Registration / Login Card */}
          <div
            className="dsp-hero-enter w-full"
            style={{ animationDelay: '90ms' }}
          >
            <div className="relative rounded-[20px] bg-gradient-to-br from-[#0a2916]/92 via-[#071f11]/92 to-[#05160c]/95 border border-[#1f5331] shadow-[0_30px_90px_rgba(0,0,0,0.68)] p-6 sm:p-8 lg:p-9 backdrop-blur-md overflow-hidden">
              {/* Restrained top-right internal emerald highlight */}
              <div
                className="pointer-events-none absolute -top-24 -right-24 w-64 h-64 rounded-full opacity-40"
                style={{
                  background:
                    'radial-gradient(circle, rgba(140, 240, 72, 0.22) 0%, rgba(7, 31, 17, 0) 70%)',
                }}
              />

              {supabaseRecoveryMode ? (
                <form onSubmit={handleUpdateRecoveredPassword} className="relative z-10 space-y-4">
                  <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-[#0c2d19] border border-[#2e6c3d] text-[12px] font-semibold text-[#d2ff7a]">
                    <span>Password Recovery</span>
                  </div>
                  <div>
                    <h2 className="font-display text-2xl font-extrabold text-white m-0">
                      Set a new password
                    </h2>
                    <p className="text-xs text-[#a7c2b0] mt-1">
                      Enter a new password for your DSP SMART account.
                    </p>
                  </div>
                  {errorMsg && (
                    <div className="px-3.5 py-2.5 rounded-[10px] bg-[#2a0f12] border border-[#7f2d34] text-xs text-[#fca5a5]">
                      {errorMsg}
                    </div>
                  )}
                  <div className="flex items-center gap-3 px-3.5 rounded-[10px] bg-[#0a2315]/85 border border-[#235235] focus-within:border-[#a4f53b]">
                    <Lock className="w-4 h-4 text-[#80a38d] shrink-0" />
                    <input
                      type="password"
                      value={newRecoveryPassword}
                      onChange={(e) => setNewRecoveryPassword(e.target.value)}
                      minLength={8}
                      required
                      placeholder="New password (min. 8 characters)"
                      className="w-full py-3 bg-transparent text-sm text-white placeholder-[#7d9c88] outline-none"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="w-full py-3.5 rounded-[11px] bg-[#a4f53b] hover:bg-[#b6ff54] text-[#06160a] font-bold text-sm inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                  >
                    {submitting ? 'Updating password...' : 'Update Password'}
                  </button>
                </form>
              ) : verificationEmail ? (
                <div className="relative z-10 space-y-4">
                  <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-[#0c2d19] border border-[#2e6c3d] text-[12px] font-semibold text-[#d2ff7a]">
                    <Mail className="w-3.5 h-3.5 text-[#a4f53b]" />
                    <span>Verify Your Email</span>
                  </div>
                  <h2 className="font-display text-2xl font-extrabold text-white m-0">
                    Check your inbox
                  </h2>
                  <p className="text-xs sm:text-sm text-[#a7c2b0] leading-relaxed">
                    We sent a confirmation link to <strong className="text-white">{verificationEmail}</strong>. Confirm your email to activate your DSP SMART workspace.
                  </p>
                  {errorMsg && (
                    <div className="px-3.5 py-2.5 rounded-[10px] bg-[#2a0f12] border border-[#7f2d34] text-xs text-[#fca5a5]">
                      {errorMsg}
                    </div>
                  )}
                  <div className="flex flex-col sm:flex-row gap-2.5 pt-2">
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={handleResendVerification}
                      className="flex-1 py-3 rounded-[10px] bg-[#a4f53b] hover:bg-[#b6ff54] text-[#06160a] text-xs font-bold cursor-pointer disabled:opacity-60"
                    >
                      {submitting ? 'Sending...' : 'Resend verification email'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setVerificationEmail(null);
                        setRegSuccess(false);
                        setMode('login');
                      }}
                      className="flex-1 py-3 rounded-[10px] border border-[#245234] bg-[#0a2114] text-white text-xs font-semibold cursor-pointer"
                    >
                      Go to Sign in
                    </button>
                  </div>
                </div>
              ) : mode === 'register' ? (
                <form onSubmit={handleRegister} noValidate className="relative z-10">
                  {/* Top Badge */}
                  <div
                    className="dsp-hero-enter inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-[#0c2d19] border border-[#2e6c3d] text-[12px] font-semibold text-[#d2ff7a] mb-5"
                    style={{ animationDelay: '130ms' }}
                  >
                    <Rocket className="w-3.5 h-3.5 text-[#a4f53b]" />
                    <span>Start Free Trial</span>
                  </div>

                  {/* Card Heading */}
                  <div
                    className="dsp-hero-enter mb-6"
                    style={{ animationDelay: '160ms' }}
                  >
                    <h2 className="font-display text-[24px] sm:text-[28px] font-extrabold text-white tracking-tight leading-tight m-0">
                      Create your DSP SMART account
                    </h2>
                    <p className="text-[13px] sm:text-[14px] text-[#a7c2b0] mt-1.5 m-0">
                      Start your journey towards smarter advertising and business growth.
                    </p>
                  </div>

                  {/* Error Message (smoothly reserved) */}
                  {errorMsg && (
                    <div
                      role="alert"
                      className="mb-4 px-3.5 py-2.5 rounded-[10px] bg-[#2a0f12] border border-[#7f2d34] text-xs text-[#fca5a5] font-medium transition-opacity duration-200"
                    >
                      {errorMsg}
                    </div>
                  )}

                  {/* Form Fields */}
                  <div className="space-y-3.5">
                    {/* Full Name */}
                    <div
                      className="dsp-hero-enter"
                      style={{ animationDelay: '190ms' }}
                    >
                      <label htmlFor="signup-fullname" className="sr-only">
                        Full name
                      </label>
                      <div className="flex items-center gap-3 px-3.5 rounded-[10px] bg-[#0a2315]/85 border border-[#235235] focus-within:border-[#a4f53b] focus-within:ring-2 focus-within:ring-[#a4f53b]/20 transition-all duration-200">
                        <User className="w-4 h-4 text-[#80a38d] shrink-0" />
                        <input
                          id="signup-fullname"
                          type="text"
                          autoComplete="name"
                          value={regName}
                          onChange={(e) => setRegName(e.target.value)}
                          placeholder="Full name"
                          required
                          className="w-full py-3 bg-transparent text-[14px] text-white placeholder-[#87a693] outline-none"
                        />
                      </div>
                    </div>

                    {/* Work Email Address */}
                    <div
                      className="dsp-hero-enter"
                      style={{ animationDelay: '230ms' }}
                    >
                      <label htmlFor="signup-email" className="sr-only">
                        Work email address
                      </label>
                      <div className="flex items-center gap-3 px-3.5 rounded-[10px] bg-[#0a2315]/85 border border-[#235235] focus-within:border-[#a4f53b] focus-within:ring-2 focus-within:ring-[#a4f53b]/20 transition-all duration-200">
                        <Mail className="w-4 h-4 text-[#80a38d] shrink-0" />
                        <input
                          id="signup-email"
                          type="email"
                          autoComplete="email"
                          value={regEmail}
                          onChange={(e) => setRegEmail(e.target.value)}
                          placeholder="Work email address"
                          required
                          className="w-full py-3 bg-transparent text-[14px] text-white placeholder-[#87a693] outline-none"
                        />
                      </div>
                    </div>

                    {/* Password + Animated Strength Indicator */}
                    <div
                      className="dsp-hero-enter"
                      style={{ animationDelay: '270ms' }}
                    >
                      <label htmlFor="signup-password" className="sr-only">
                        Password
                      </label>
                      <div className="flex items-center gap-3 px-3.5 rounded-[10px] bg-[#0a2315]/85 border border-[#235235] focus-within:border-[#a4f53b] focus-within:ring-2 focus-within:ring-[#a4f53b]/20 transition-all duration-200">
                        <Lock className="w-4 h-4 text-[#80a38d] shrink-0" />
                        <input
                          id="signup-password"
                          type={showRegPassword ? 'text' : 'password'}
                          autoComplete="new-password"
                          value={regPassword}
                          onChange={(e) => setRegPassword(e.target.value)}
                          placeholder="Password"
                          required
                          className="w-full py-3 bg-transparent text-[14px] text-white placeholder-[#87a693] outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => setShowRegPassword((s) => !s)}
                          aria-label={showRegPassword ? 'Hide password' : 'Show password'}
                          className="p-1 text-[#82a58f] hover:text-[#a4f53b] active:scale-95 transition-all cursor-pointer focus:outline-none focus-visible:text-[#a4f53b]"
                        >
                          {showRegPassword ? (
                            <Eye className="w-4 h-4" />
                          ) : (
                            <EyeOff className="w-4 h-4" />
                          )}
                        </button>
                      </div>

                      {/* 4-Segment Animated Strength Bar */}
                      <div className="mt-2.5 flex items-center justify-between gap-4">
                        <div className="flex items-center gap-1.5 flex-1">
                          {[1, 2, 3, 4].map((seg) => {
                            const active = pwRules.score >= seg;
                            return (
                              <div
                                key={seg}
                                className="h-[4px] flex-1 rounded-full bg-[#153622] overflow-hidden"
                              >
                                <div
                                  className="h-full rounded-full origin-left transition-all duration-300 ease-out"
                                  style={{
                                    backgroundColor: active ? strengthMeta.barColor : 'transparent',
                                    transform: active ? 'scaleX(1)' : 'scaleX(0)',
                                  }}
                                />
                              </div>
                            );
                          })}
                        </div>
                        <span
                          className="text-[11px] font-semibold transition-colors duration-200 whitespace-nowrap"
                          style={{ color: strengthMeta.color }}
                        >
                          {strengthMeta.label}
                        </span>
                      </div>
                    </div>

                    {/* Confirm Password */}
                    <div
                      className="dsp-hero-enter"
                      style={{ animationDelay: '310ms' }}
                    >
                      <label htmlFor="signup-confirm" className="sr-only">
                        Confirm password
                      </label>
                      <div
                        className={`flex items-center gap-3 px-3.5 rounded-[10px] bg-[#0a2315]/85 border transition-all duration-200 ${
                          confirmMismatch
                            ? 'border-[#ef4444] focus-within:border-[#ef4444] focus-within:ring-2 focus-within:ring-[#ef4444]/20'
                            : passwordsMatch
                            ? 'border-[#3ca347] focus-within:border-[#a4f53b] focus-within:ring-2 focus-within:ring-[#a4f53b]/20'
                            : 'border-[#235235] focus-within:border-[#a4f53b] focus-within:ring-2 focus-within:ring-[#a4f53b]/20'
                        }`}
                      >
                        <Lock className="w-4 h-4 text-[#80a38d] shrink-0" />
                        <input
                          id="signup-confirm"
                          type={showRegConfirm ? 'text' : 'password'}
                          autoComplete="new-password"
                          value={regConfirmPassword}
                          onChange={(e) => setRegConfirmPassword(e.target.value)}
                          onBlur={() => setTouchedConfirm(true)}
                          placeholder="Confirm password"
                          required
                          className="w-full py-3 bg-transparent text-[14px] text-white placeholder-[#87a693] outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => setShowRegConfirm((s) => !s)}
                          aria-label={
                            showRegConfirm ? 'Hide confirm password' : 'Show confirm password'
                          }
                          className="p-1 text-[#82a58f] hover:text-[#a4f53b] active:scale-95 transition-all cursor-pointer focus:outline-none focus-visible:text-[#a4f53b]"
                        >
                          {showRegConfirm ? (
                            <Eye className="w-4 h-4" />
                          ) : (
                            <EyeOff className="w-4 h-4" />
                          )}
                        </button>
                      </div>
                      <div className="min-h-[16px] mt-1">
                        {confirmMismatch && (
                          <span className="text-[11px] text-[#fca5a5] font-medium block">
                            Passwords do not match yet.
                          </span>
                        )}
                        {passwordsMatch && (
                          <span className="text-[11px] text-[#a4f53b] font-medium block">
                            Passwords match.
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Password Requirements Checklist Box */}
                  <div
                    className="dsp-hero-enter mt-2 rounded-[10px] bg-[#071f12]/90 border border-[#1a472b] px-4 py-3 grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-2 text-[12px]"
                    style={{ animationDelay: '350ms' }}
                  >
                    {[
                      { ok: pwRules.hasLength, label: 'At least 8 characters' },
                      { ok: pwRules.hasLower, label: 'One lowercase letter' },
                      { ok: pwRules.hasUpper, label: 'One uppercase letter' },
                      { ok: pwRules.hasNumOrSpecial, label: 'One number or special character' },
                    ].map((req) => (
                      <div
                        key={req.label}
                        className={`flex items-center gap-2 transition-colors duration-200 ${
                          req.ok ? 'text-[#e5f5eb]' : 'text-[#89a694]'
                        }`}
                      >
                        <span
                          className={`w-4 h-4 rounded-full border flex items-center justify-center shrink-0 transition-all duration-200 ${
                            req.ok
                              ? 'border-[#86ef2a] bg-[#16411d] text-[#a4f53b] scale-105'
                              : 'border-[#336644] bg-transparent text-[#5f826c]'
                          }`}
                        >
                          <Check className="w-2.5 h-2.5 stroke-[2.8]" />
                        </span>
                        <span>{req.label}</span>
                      </div>
                    ))}
                  </div>

                  {/* Terms & Privacy Checkbox */}
                  <div
                    className="dsp-hero-enter mt-4 flex items-center gap-3 text-[12.5px] text-[#bfd5c7]"
                    style={{ animationDelay: '380ms' }}
                  >
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={acceptedTerms}
                      onClick={() => setAcceptedTerms((v) => !v)}
                      className={`w-4.5 h-4.5 rounded-[5px] border flex items-center justify-center shrink-0 transition-all duration-150 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#a4f53b] ${
                        acceptedTerms
                          ? 'bg-[#a4f53b] border-[#a4f53b] text-[#06160a]'
                          : 'bg-[#092113] border-[#316342] hover:border-[#63b37a]'
                      }`}
                    >
                      <Check
                        className={`w-3 h-3 stroke-[3] transition-transform duration-150 ${
                          acceptedTerms ? 'scale-100' : 'scale-0'
                        }`}
                      />
                    </button>
                    <span>
                      I agree to the{' '}
                      <button
                        type="button"
                        onClick={() => setLegalDoc('terms')}
                        className="text-[#a4f53b] hover:text-[#c4ff73] underline underline-offset-2 cursor-pointer"
                      >
                        Terms of Service
                      </button>{' '}
                      and{' '}
                      <button
                        type="button"
                        onClick={() => setLegalDoc('privacy')}
                        className="text-[#a4f53b] hover:text-[#c4ff73] underline underline-offset-2 cursor-pointer"
                      >
                        Privacy Policy
                      </button>
                      .
                    </span>
                  </div>

                  {/* Primary Create Account Button */}
                  <div
                    className="dsp-hero-enter mt-5"
                    style={{ animationDelay: '420ms' }}
                  >
                    <button
                      type="submit"
                      disabled={submitting || regSuccess}
                      className={`group w-full py-3.5 px-6 rounded-[11px] font-bold text-[15px] inline-flex items-center justify-center gap-2 transition-all duration-200 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-white disabled:cursor-not-allowed ${
                        regSuccess
                          ? 'bg-[#36c477] text-[#05180c] shadow-[0_10px_28px_rgba(54,196,119,0.35)]'
                          : 'bg-[#a4f53b] hover:bg-[#b6ff54] hover:-translate-y-[2px] active:translate-y-0 active:scale-[0.99] hover:shadow-[0_14px_34px_rgba(164,245,59,0.32)] text-[#06160a] disabled:opacity-75 disabled:hover:translate-y-0'
                      }`}
                    >
                      {regSuccess ? (
                        <>
                          <CheckCircle2 className="w-4.5 h-4.5" />
                          <span>Account created! Opening workspace...</span>
                        </>
                      ) : submitting ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" />
                          <span>Creating account...</span>
                        </>
                      ) : (
                        <>
                          <span>Create Account</span>
                          <ArrowRight className="w-4 h-4 transition-transform duration-200 group-hover:translate-x-1" />
                        </>
                      )}
                    </button>
                  </div>

                  {/* Already have an account? Sign in */}
                  <div
                    className="dsp-hero-enter mt-5 flex items-center gap-4 text-[13px] text-[#9eb9a8]"
                    style={{ animationDelay: '460ms' }}
                  >
                    <span className="h-px flex-1 bg-[#173a24]" />
                    <span>
                      Already have an account?{' '}
                      <button
                        type="button"
                        onClick={() => {
                          setMode('login');
                          setErrorMsg(null);
                        }}
                        className="relative font-semibold text-[#a4f53b] hover:text-[#c7ff78] transition-colors cursor-pointer group focus:outline-none focus-visible:ring-2 focus-visible:ring-[#a4f53b] rounded"
                      >
                        <span>Sign in</span>
                        <span className="absolute left-0 -bottom-0.5 w-full h-[1.5px] bg-[#c7ff78] scale-x-100 group-hover:scale-x-105 transition-transform duration-200" />
                      </button>
                    </span>
                    <span className="h-px flex-1 bg-[#173a24]" />
                  </div>
                </form>
              ) : needsAdminClaim ? (
                /* First-Run Platform Admin Claim inside Sign-In Mode */
                <form onSubmit={handleClaimAdmin} className="relative z-10 space-y-4">
                  <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-[#0c2d19] border border-[#2e6c3d] text-[12px] font-semibold text-[#d2ff7a]">
                    <span>First-Run Setup</span>
                  </div>
                  <div>
                    <h2 className="font-display text-2xl font-extrabold text-white m-0">
                      Claim Platform Owner Access
                    </h2>
                    <p className="text-xs text-[#a7c2b0] mt-1">
                      Set an administrator password to initialize your DSP SMART session.
                    </p>
                  </div>

                  {errorMsg && (
                    <div className="px-3.5 py-2.5 rounded-[10px] bg-[#2a0f12] border border-[#7f2d34] text-xs text-[#fca5a5]">
                      {errorMsg}
                    </div>
                  )}

                  <div>
                    <label className="block text-[11px] font-bold text-[#9fc0aa] mb-1">
                      Platform Owner Name
                    </label>
                    <input
                      value={adminName}
                      onChange={(e) => setAdminName(e.target.value)}
                      required
                      className="w-full rounded-[10px] bg-[#0a2315] border border-[#235235] focus:border-[#a4f53b] px-3.5 py-2.5 text-sm text-white outline-none transition-colors"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-[#9fc0aa] mb-1">
                      Administrator Email
                    </label>
                    <input
                      value="patrick@dspacademy.org"
                      disabled
                      className="w-full rounded-[10px] bg-[#07190f] border border-[#193d26] text-[#80a08b] px-3.5 py-2.5 text-sm"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-[#9fc0aa] mb-1">
                      Choose Password (min. 8 characters) *
                    </label>
                    <input
                      type="password"
                      value={adminPassword}
                      onChange={(e) => setAdminPassword(e.target.value)}
                      required
                      minLength={8}
                      placeholder="Enter a strong password"
                      className="w-full rounded-[10px] bg-[#0a2315] border border-[#235235] focus:border-[#a4f53b] px-3.5 py-2.5 text-sm text-white placeholder-[#799984] outline-none transition-colors"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={submitting}
                    className="group w-full py-3.5 rounded-[11px] bg-[#a4f53b] hover:bg-[#b6ff54] hover:-translate-y-[2px] text-[#06160a] font-bold text-sm inline-flex items-center justify-center gap-2 transition-all cursor-pointer disabled:opacity-60"
                  >
                    {submitting ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>Initializing...</span>
                      </>
                    ) : (
                      <>
                        <span>Initialize & Enter DSP SMART</span>
                        <ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-1" />
                      </>
                    )}
                  </button>

                  {isPlatformAdminPortal ? (
                    <div className="pt-2 text-center text-xs text-[#9eb9a8]">
                      Restricted to authorised DSP SMART platform administrators.
                    </div>
                  ) : (
                    <div className="pt-2 text-center text-xs text-[#9eb9a8]">
                      Want a fresh SaaS trial workspace instead?{' '}
                      <button
                        type="button"
                        onClick={() => {
                          setMode('register');
                          setErrorMsg(null);
                        }}
                        className="text-[#a4f53b] hover:text-[#c7ff78] font-semibold underline cursor-pointer"
                      >
                        Create Account
                      </button>
                    </div>
                  )}
                </form>
              ) : mode === 'forgot' ? (
                <form onSubmit={handleRequestReset} className="relative z-10 space-y-4">
                  <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-[#0c2d19] border border-[#2e6c3d] text-[12px] font-semibold text-[#d2ff7a]">
                    <span>Account Recovery</span>
                  </div>
                  <div>
                    <h2 className="font-display text-2xl font-extrabold text-white m-0">
                      Reset your password
                    </h2>
                    <p className="text-xs text-[#a7c2b0] mt-1">
                      Enter your work email and we will send you a password reset link.
                    </p>
                  </div>
                  {errorMsg && (
                    <div className="px-3.5 py-2.5 rounded-[10px] bg-[#2a0f12] border border-[#7f2d34] text-xs text-[#fca5a5]">
                      {errorMsg}
                    </div>
                  )}
                  {resetSent && (
                    <div className="px-3.5 py-2.5 rounded-[10px] bg-[#0e321c] border border-[#327846] text-xs text-[#d2ff7a]">
                      Recovery email sent if an account exists for {email}. Check your inbox.
                    </div>
                  )}
                  <div className="flex items-center gap-3 px-3.5 rounded-[10px] bg-[#0a2315]/85 border border-[#235235] focus-within:border-[#a4f53b]">
                    <Mail className="w-4 h-4 text-[#80a38d] shrink-0" />
                    <input
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      required
                      placeholder="Work email address"
                      className="w-full py-3 bg-transparent text-sm text-white placeholder-[#7d9c88] outline-none"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="w-full py-3.5 rounded-[11px] bg-[#a4f53b] hover:bg-[#b6ff54] text-[#06160a] font-bold text-sm cursor-pointer disabled:opacity-60"
                  >
                    {submitting ? 'Sending link...' : 'Send recovery link'}
                  </button>
                  <div className="text-center text-xs text-[#9eb9a8]">
                    <button
                      type="button"
                      onClick={() => {
                        setMode('login');
                        setErrorMsg(null);
                        setResetSent(false);
                      }}
                      className="text-[#a4f53b] hover:underline font-semibold cursor-pointer"
                    >
                      ← Back to Sign in
                    </button>
                  </div>
                </form>
              ) : (
                /* Standard Sign In Mode (or Platform Admin Sign In Portal) */
                <form onSubmit={handleLogin} className="relative z-10 space-y-4">
                  <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-[#0c2d19] border border-[#2e6c3d] text-[12px] font-semibold text-[#d2ff7a]">
                    {isPlatformAdminPortal && <ShieldCheck className="w-3.5 h-3.5 text-[#a4f53b]" />}
                    <span>
                      {isPlatformAdminPortal ? 'Platform Control Centre' : 'Workspace Sign In'}
                    </span>
                  </div>
                  <div>
                    <h2 className="font-display text-2xl font-extrabold text-white m-0">
                      {isPlatformAdminPortal ? 'Super Admin Sign In' : 'Sign in to DSP SMART'}
                    </h2>
                    <p className="text-xs text-[#a7c2b0] mt-1">
                      {isPlatformAdminPortal
                        ? 'Restricted to authorised DSP SMART administrators and DSP Academy platform personnel.'
                        : 'Access your authorized agency, publisher, or advertiser workspaces.'}
                    </p>
                  </div>

                  {errorMsg && (
                    <div className="px-3.5 py-2.5 rounded-[10px] bg-[#2a0f12] border border-[#7f2d34] text-xs text-[#fca5a5]">
                      {errorMsg}
                    </div>
                  )}

                  <div>
                    <label className="block text-[11px] font-bold text-[#9fc0aa] mb-1">
                      {isPlatformAdminPortal ? 'Administrator email' : 'Work email'}
                    </label>
                    <div className="flex items-center gap-3 px-3.5 rounded-[10px] bg-[#0a2315]/85 border border-[#235235] focus-within:border-[#a4f53b] transition-colors">
                      <Mail className="w-4 h-4 text-[#80a38d] shrink-0" />
                      <input
                        type="email"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        required
                        placeholder={isPlatformAdminPortal ? 'admin@company.com' : 'Work email address'}
                        className="w-full py-3 bg-transparent text-sm text-white placeholder-[#7d9c88] outline-none"
                      />
                    </div>
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="block text-[11px] font-bold text-[#9fc0aa]">
                        Password
                      </label>
                      <button
                        type="button"
                        onClick={() => {
                          setMode('forgot');
                          setErrorMsg(null);
                          setResetSent(false);
                        }}
                        className="text-[11px] font-semibold text-[#a4f53b] hover:underline cursor-pointer"
                      >
                        Forgot password?
                      </button>
                    </div>
                    <div className="flex items-center gap-3 px-3.5 rounded-[10px] bg-[#0a2315]/85 border border-[#235235] focus-within:border-[#a4f53b] transition-colors">
                      <Lock className="w-4 h-4 text-[#80a38d] shrink-0" />
                      <input
                        type={showLoginPassword ? 'text' : 'password'}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        required
                        placeholder="Enter your password"
                        className="w-full py-3 bg-transparent text-sm text-white placeholder-[#7d9c88] outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => setShowLoginPassword((s) => !s)}
                        aria-label={showLoginPassword ? 'Hide password' : 'Show password'}
                        className="p-1 text-[#82a58f] hover:text-[#a4f53b] cursor-pointer"
                      >
                        {showLoginPassword ? (
                          <Eye className="w-4 h-4" />
                        ) : (
                          <EyeOff className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                  </div>

                  {!supabaseActive && (() => {
                    const visibleAccounts = (authStatus?.demoUsers || []).filter((u) =>
                      isPlatformAdminPortal ? u.isPlatformAdmin || u.isPlatformSuperAdmin : true
                    );
                    if (visibleAccounts.length === 0) return null;
                    return (
                      <div className="pt-1">
                        <span className="text-[11px] text-[#8fad99] block mb-1.5">
                          {isPlatformAdminPortal
                            ? 'Authorised platform administrator accounts:'
                            : 'Configured workspace accounts:'}
                        </span>
                        <div className="flex flex-wrap gap-1.5">
                          {visibleAccounts.map((u) => (
                            <button
                              key={u.email}
                              type="button"
                              onClick={() => setEmail(u.email)}
                              className="text-[11px] px-2.5 py-1 rounded-md bg-[#0c2918] hover:bg-[#143d25] border border-[#204f32] text-[#dcebe1] cursor-pointer transition-colors"
                            >
                              {u.fullName}
                            </button>
                          ))}
                        </div>
                      </div>
                    );
                  })()}

                  <button
                    type="submit"
                    disabled={submitting}
                    className="group w-full py-3.5 rounded-[11px] bg-[#a4f53b] hover:bg-[#b6ff54] hover:-translate-y-[2px] hover:shadow-[0_14px_34px_rgba(164,245,59,0.3)] text-[#06160a] font-bold text-sm inline-flex items-center justify-center gap-2 transition-all cursor-pointer disabled:opacity-60"
                  >
                    {submitting ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>Signing in...</span>
                      </>
                    ) : (
                      <>
                        <span>
                          {isPlatformAdminPortal ? 'Sign in to Control Centre' : 'Sign in'}
                        </span>
                        <ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-1" />
                      </>
                    )}
                  </button>

                  {isPlatformAdminPortal ? (
                    <div className="mt-4 pt-2 border-t border-[#173a24] flex items-center justify-between gap-3 text-[12px] text-[#9eb9a8]">
                      <span>Authorised DSP personnel only.</span>
                      {onBackToHome && (
                        <button
                          type="button"
                          onClick={onBackToHome}
                          className="font-semibold text-[#a4f53b] hover:text-[#c7ff78] underline cursor-pointer shrink-0"
                        >
                          Return to homepage
                        </button>
                      )}
                    </div>
                  ) : (
                    <div className="mt-4 flex items-center gap-4 text-[13px] text-[#9eb9a8]">
                      <span className="h-px flex-1 bg-[#173a24]" />
                      <span>
                        New to DSP SMART?{' '}
                        <button
                          type="button"
                          onClick={() => {
                            setMode('register');
                            setErrorMsg(null);
                          }}
                          className="font-semibold text-[#a4f53b] hover:text-[#c7ff78] underline cursor-pointer"
                        >
                          Start Free Trial
                        </button>
                      </span>
                      <span className="h-px flex-1 bg-[#173a24]" />
                    </div>
                  )}
                </form>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Terms of Service / Privacy Policy Modal */}
      {legalDoc && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={(e) => e.target === e.currentTarget && setLegalDoc(null)}
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-lg rounded-2xl bg-[#071b0f] border border-[#225233] shadow-2xl p-6 text-white">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-display text-lg font-extrabold m-0">
                {legalDoc === 'terms' ? 'DSP SMART Terms of Service' : 'DSP SMART Privacy Policy'}
              </h3>
              <button
                type="button"
                onClick={() => setLegalDoc(null)}
                aria-label="Close dialog"
                className="w-8 h-8 rounded-lg bg-[#0f2f1c] hover:bg-[#19472c] flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="text-xs text-[#c2d7c9] leading-relaxed space-y-3 max-h-[55vh] overflow-y-auto pr-1">
              {legalDoc === 'terms' ? (
                <>
                  <p>
                    DSP SMART provides multi-tenant AI growth, CRM, and programmatic advertising tools. Workspaces remain strictly tenant-isolated and subject to explicit budget ceilings and approval gates.
                  </p>
                  <p>
                    Platform trial accounts operate in isolated mode. Any live advertising spend, publisher onboarding, or third-party channel dispatch requires explicit owner verification and valid account funding.
                  </p>
                </>
              ) : (
                <>
                  <p>
                    We collect account registration details strictly to provision and secure your isolated DSP SMART workspace. Passwords are hashed server-side and never exposed to client storage.
                  </p>
                  <p>
                    Tenant CRM contacts, campaign records, and financial ledger entries are protected by PostgreSQL Row Level Security and never shared across organizations.
                  </p>
                </>
              )}
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setAcceptedTerms(true);
                  setLegalDoc(null);
                }}
                className="px-4 py-2 rounded-lg bg-[#a4f53b] hover:bg-[#b6ff54] text-[#06160a] text-xs font-bold cursor-pointer"
              >
                Accept & Continue
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
