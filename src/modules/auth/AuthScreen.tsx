import React, { useState } from 'react';
import { ShieldCheck, Building2, ArrowRight, Lock } from 'lucide-react';
import { useApp } from '../../contexts/AppContext';

export const AuthScreen: React.FC = () => {
  const { authStatus, claimAdmin, login, registerSaas } = useApp();

  const needsAdminClaim = authStatus ? !authStatus.adminClaimed : false;
  const [mode, setMode] = useState<'login' | 'register'>('login');

  // First-run admin claim state
  const [adminName, setAdminName] = useState('Patrick Ezeji');
  const [adminPassword, setAdminPassword] = useState('');

  // Login state
  const [email, setEmail] = useState('patrick@dspacademy.org');
  const [password, setPassword] = useState('');

  // SaaS Registration state
  const [regName, setRegName] = useState('');
  const [regEmail, setRegEmail] = useState('');
  const [regPassword, setRegPassword] = useState('');
  const [regOrg, setRegOrg] = useState('');
  const [regIndustry, setRegIndustry] = useState('Professional Services');

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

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
      setErrorMsg(err?.message || 'Invalid credentials.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSubmitting(true);
    try {
      await registerSaas({
        fullName: regName,
        email: regEmail,
        password: regPassword,
        organizationName: regOrg,
        industry: regIndustry,
      });
    } catch (err: any) {
      setErrorMsg(err?.message || 'Unable to create organization.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#f5f8f6] flex flex-col lg:flex-row">
      {/* Left Brand Showcase */}
      <div className="lg:w-[440px] bg-[#10251a] text-white p-8 lg:p-10 flex flex-col justify-between shrink-0">
        <div>
          <div className="flex items-center gap-3 pb-6 border-b border-[#294033]">
            <div className="w-10 h-10 rounded-[11px] bg-linear-to-br from-[#36c477] to-[#11733f] flex items-center justify-center font-black text-lg text-white">
              D
            </div>
            <div>
              <strong className="text-base tracking-wide block text-white">DSP SMART</strong>
              <small className="text-[10px] tracking-[1.5px] text-[#9eb5a5] uppercase block">
                Growth Operating System
              </small>
            </div>
          </div>

          <div className="mt-10 space-y-4">
            <div className="text-[11px] uppercase tracking-[1.4px] text-[#80dfa8] font-bold">
              Multi-Tenant Hybrid SaaS
            </div>
            <h1 className="text-2xl lg:text-3xl font-extrabold leading-tight text-white">
              One intelligent operating system for agency, academy, and SaaS growth.
            </h1>
            <p className="text-xs text-[#c2d9ca] leading-relaxed">
              Manage isolated client workspaces, multi-stage CRM pipelines, approval-gated AI agents,
              WhatsApp and email campaigns, and audited Naira/USD financial ledgers from one unified control plane.
            </p>
          </div>
        </div>

        <div className="mt-10 pt-6 border-t border-[#294033] space-y-2.5 text-xs text-[#9fb5a5]">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-[#48d084]" />
            <span>Tenant-isolated PostgreSQL Row Level Security</span>
          </div>
          <div className="flex items-center gap-2">
            <Building2 className="w-4 h-4 text-[#48d084]" />
            <span>Supports Internal, Agency-Managed, Hybrid & Self-Service</span>
          </div>
          <div className="flex items-center gap-2">
            <Lock className="w-4 h-4 text-[#48d084]" />
            <span>Server-side AI & provider secret isolation</span>
          </div>
        </div>
      </div>

      {/* Right Auth Container */}
      <div className="flex-1 flex items-center justify-center p-6 sm:p-12">
        <div className="w-full max-w-[440px] bg-white border border-[#e6ece8] rounded-[15px] p-7 shadow-[0_10px_35px_rgba(23,49,34,0.06)]">
          {needsAdminClaim ? (
            <form onSubmit={handleClaimAdmin} className="space-y-4">
              <div>
                <div className="text-[11px] font-bold uppercase tracking-wider text-[#16834b]">
                  First-Run Setup
                </div>
                <h2 className="text-xl font-extrabold text-[#15221b] mt-1">
                  Claim Platform Owner Access
                </h2>
                <p className="text-xs text-[#718078] mt-1">
                  Set an administrator password to initialize your DSP SMART session. Passwords are hashed on the server with scrypt.
                </p>
              </div>

              {errorMsg && (
                <div className="p-3 rounded-lg bg-[#fff0f0] border border-[#f2c6c6] text-xs text-[#b34848] font-medium">
                  {errorMsg}
                </div>
              )}

              <div>
                <label className="block text-[11px] font-bold text-[#69776e] mb-1">
                  Platform Owner Name
                </label>
                <input
                  value={adminName}
                  onChange={(e) => setAdminName(e.target.value)}
                  required
                  className="w-full border border-[#e6ece8] rounded-lg px-3 py-2.5 text-sm outline-none focus:border-[#16834b]"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-[#69776e] mb-1">
                  Administrator Email
                </label>
                <input
                  value="patrick@dspacademy.org"
                  disabled
                  className="w-full border border-[#e6ece8] bg-[#f5f8f6] text-[#718078] rounded-lg px-3 py-2.5 text-sm"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-[#69776e] mb-1">
                  Choose Password (min. 8 characters) *
                </label>
                <input
                  type="password"
                  value={adminPassword}
                  onChange={(e) => setAdminPassword(e.target.value)}
                  required
                  minLength={8}
                  placeholder="Enter a strong password"
                  className="w-full border border-[#e6ece8] rounded-lg px-3 py-2.5 text-sm outline-none focus:border-[#16834b]"
                />
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full bg-[#16834b] hover:bg-[#116d3e] disabled:opacity-60 text-white font-bold text-sm py-2.5 rounded-lg flex items-center justify-center gap-2 cursor-pointer"
              >
                <span>{submitting ? 'Initializing...' : 'Initialize & Enter DSP SMART'}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </form>
          ) : (
            <div className="space-y-5">
              {/* Mode Switcher */}
              <div className="flex p-1 bg-[#f5f8f6] rounded-lg border border-[#e6ece8]">
                <button
                  type="button"
                  onClick={() => {
                    setMode('login');
                    setErrorMsg(null);
                  }}
                  className={`flex-1 py-2 text-xs font-bold rounded-md transition-all cursor-pointer ${
                    mode === 'login' ? 'bg-white text-[#15221b] shadow-xs' : 'text-[#718078]'
                  }`}
                >
                  Sign In
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode('register');
                    setErrorMsg(null);
                  }}
                  className={`flex-1 py-2 text-xs font-bold rounded-md transition-all cursor-pointer ${
                    mode === 'register' ? 'bg-white text-[#15221b] shadow-xs' : 'text-[#718078]'
                  }`}
                >
                  Register SaaS Business
                </button>
              </div>

              {errorMsg && (
                <div className="p-3 rounded-lg bg-[#fff0f0] border border-[#f2c6c6] text-xs text-[#b34848] font-medium">
                  {errorMsg}
                </div>
              )}

              {mode === 'login' ? (
                <form onSubmit={handleLogin} className="space-y-4">
                  <div>
                    <h2 className="text-xl font-extrabold text-[#15221b]">Sign in to DSP SMART</h2>
                    <p className="text-xs text-[#718078] mt-1">
                      Access your authorized agency or client workspaces.
                    </p>
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-[#69776e] mb-1">
                      Work Email
                    </label>
                    <input
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      required
                      className="w-full border border-[#e6ece8] rounded-lg px-3 py-2.5 text-sm outline-none focus:border-[#16834b]"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-[#69776e] mb-1">
                      Password
                    </label>
                    <input
                      type="password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      required
                      placeholder="Enter your password"
                      className="w-full border border-[#e6ece8] rounded-lg px-3 py-2.5 text-sm outline-none focus:border-[#16834b]"
                    />
                  </div>

                  {authStatus?.demoUsers && authStatus.demoUsers.length > 0 && (
                    <div className="pt-1">
                      <span className="text-[11px] text-[#718078] block mb-1.5">
                        Configured workspace accounts:
                      </span>
                      <div className="flex flex-wrap gap-1.5">
                        {authStatus.demoUsers.map((u) => (
                          <button
                            key={u.email}
                            type="button"
                            onClick={() => setEmail(u.email)}
                            className="text-[11px] px-2 py-1 rounded bg-[#f5f8f6] hover:bg-[#eaf5ee] border border-[#e6ece8] text-[#15221b] cursor-pointer"
                          >
                            {u.fullName}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={submitting}
                    className="w-full bg-[#16834b] hover:bg-[#116d3e] disabled:opacity-60 text-white font-bold text-sm py-2.5 rounded-lg flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <span>{submitting ? 'Signing in...' : 'Sign In'}</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </form>
              ) : (
                <form onSubmit={handleRegister} className="space-y-3.5">
                  <div>
                    <h2 className="text-xl font-extrabold text-[#15221b]">Create SaaS Workspace</h2>
                    <p className="text-xs text-[#718078] mt-1">
                      Launch an isolated self-service tenant with a 14-day trial.
                    </p>
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-[#69776e] mb-1">
                      Business / Organization Name *
                    </label>
                    <input
                      value={regOrg}
                      onChange={(e) => setRegOrg(e.target.value)}
                      required
                      placeholder="e.g. Horizon Tech Ltd"
                      className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-sm outline-none focus:border-[#16834b]"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[11px] font-bold text-[#69776e] mb-1">
                        Your Full Name *
                      </label>
                      <input
                        value={regName}
                        onChange={(e) => setRegName(e.target.value)}
                        required
                        placeholder="Full name"
                        className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-sm outline-none focus:border-[#16834b]"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-[#69776e] mb-1">
                        Industry
                      </label>
                      <input
                        value={regIndustry}
                        onChange={(e) => setRegIndustry(e.target.value)}
                        className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-sm outline-none focus:border-[#16834b]"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-[#69776e] mb-1">
                      Work Email *
                    </label>
                    <input
                      type="email"
                      value={regEmail}
                      onChange={(e) => setRegEmail(e.target.value)}
                      required
                      placeholder="founder@company.com"
                      className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-sm outline-none focus:border-[#16834b]"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-[#69776e] mb-1">
                      Password (min. 8 characters) *
                    </label>
                    <input
                      type="password"
                      value={regPassword}
                      onChange={(e) => setRegPassword(e.target.value)}
                      required
                      minLength={8}
                      className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-sm outline-none focus:border-[#16834b]"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={submitting}
                    className="w-full bg-[#16834b] hover:bg-[#116d3e] disabled:opacity-60 text-white font-bold text-sm py-2.5 rounded-lg cursor-pointer"
                  >
                    {submitting ? 'Provisioning Workspace...' : 'Create Isolated Workspace'}
                  </button>
                </form>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
