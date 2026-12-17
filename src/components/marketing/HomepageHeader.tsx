import React, { useState } from 'react';
import { ChevronDown, Menu, X } from 'lucide-react';

interface HomepageHeaderProps {
  onNavigateSection: (sectionId: string) => void;
  onLogin: () => void;
  onStartTrial: () => void;
  isAuthenticated?: boolean;
  onDashboard?: () => void;
}

export const HomepageHeader: React.FC<HomepageHeaderProps> = ({
  onNavigateSection,
  onLogin,
  onStartTrial,
  isAuthenticated = false,
  onDashboard,
}) => {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [openDropdown, setOpenDropdown] = useState<'solutions' | 'resources' | null>(null);

  const handleLink = (id: string) => {
    setOpenDropdown(null);
    setMobileOpen(false);
    onNavigateSection(id);
  };

  return (
    <header className="relative z-40 w-full">
      <div className="max-w-[1320px] mx-auto px-5 sm:px-8 h-[76px] flex items-center justify-between gap-6">
        {/* Left Brand Wordmark */}
        <a
          href="#top"
          onClick={(e) => {
            e.preventDefault();
            handleLink('top');
          }}
          className="inline-flex items-center gap-2.5 whitespace-nowrap shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#a4f53b] rounded-md"
        >
          <span
            className="w-7 h-7 rounded-[7px] bg-[#9ff63a] flex items-center justify-center shrink-0 shadow-[0_0_20px_rgba(159,246,58,0.28)]"
            aria-hidden="true"
          >
            <svg viewBox="0 0 24 24" className="w-4 h-4 fill-[#05150a]">
              <path d="M5 4h7.2c4.4 0 7.3 2.9 7.3 8s-2.9 8-7.3 8H5V4zm3.4 3.1v9.8h3.5c2.4 0 4-1.7 4-4.9s-1.6-4.9-4-4.9H8.4z" />
            </svg>
          </span>
          <span className="text-[19px] font-extrabold tracking-tight text-white font-display">
            DSP SMART<sup className="text-[9px] font-semibold text-[#9bb9a5] ml-0.5">®</sup>
          </span>
        </a>

        {/* Center Horizontal Navigation */}
        <nav
          className="hidden lg:flex items-center gap-7 text-[14px] font-medium text-[#e4efe7]"
          aria-label="Primary navigation"
        >
          <button
            type="button"
            onClick={() => handleLink('platform')}
            className="relative py-1 hover:text-[#a4f53b] transition-colors whitespace-nowrap shrink-0 cursor-pointer group focus:outline-none focus-visible:text-[#a4f53b]"
          >
            <span>Platform</span>
            <span className="absolute left-0 bottom-0 w-full h-[1.5px] bg-[#a4f53b] scale-x-0 group-hover:scale-x-100 transition-transform origin-left duration-200" />
          </button>

          {/* Solutions Dropdown */}
          <div
            className="relative"
            onMouseEnter={() => setOpenDropdown('solutions')}
            onMouseLeave={() => setOpenDropdown(null)}
          >
            <button
              type="button"
              onClick={() =>
                setOpenDropdown((prev) => (prev === 'solutions' ? null : 'solutions'))
              }
              aria-expanded={openDropdown === 'solutions'}
              className="relative py-1 inline-flex items-center gap-1 hover:text-[#a4f53b] transition-colors whitespace-nowrap shrink-0 cursor-pointer focus:outline-none focus-visible:text-[#a4f53b]"
            >
              <span>Solutions</span>
              <ChevronDown className="w-3.5 h-3.5 opacity-80" />
            </button>

            {openDropdown === 'solutions' && (
              <div className="absolute left-0 top-full pt-2 w-60 z-50">
                <div className="rounded-xl bg-[#091f12] border border-[#1d462b] shadow-2xl p-2 space-y-1">
                  <button
                    type="button"
                    onClick={() => handleLink('solutions')}
                    className="w-full text-left px-3 py-2 rounded-lg hover:bg-[#11311d] text-xs text-white cursor-pointer"
                  >
                    <span className="font-semibold block">Agencies & Growth Teams</span>
                    <span className="text-[11px] text-[#89a993]">
                      Multi-client programmatic & CRM operations
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleLink('solutions')}
                    className="w-full text-left px-3 py-2 rounded-lg hover:bg-[#11311d] text-xs text-white cursor-pointer"
                  >
                    <span className="font-semibold block">Advertisers & Brands</span>
                    <span className="text-[11px] text-[#89a993]">
                      Self-service buying across African markets
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleLink('solutions')}
                    className="w-full text-left px-3 py-2 rounded-lg hover:bg-[#11311d] text-xs text-white cursor-pointer"
                  >
                    <span className="font-semibold block">Publishers & Media Owners</span>
                    <span className="text-[11px] text-[#89a993]">
                      Verified direct inventory & placements
                    </span>
                  </button>
                </div>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => handleLink('programmatic')}
            className="relative py-1 hover:text-[#a4f53b] transition-colors whitespace-nowrap shrink-0 cursor-pointer group focus:outline-none focus-visible:text-[#a4f53b]"
          >
            <span>Programmatic</span>
            <span className="absolute left-0 bottom-0 w-full h-[1.5px] bg-[#a4f53b] scale-x-0 group-hover:scale-x-100 transition-transform origin-left duration-200" />
          </button>

          <button
            type="button"
            onClick={() => handleLink('pricing')}
            className="relative py-1 hover:text-[#a4f53b] transition-colors whitespace-nowrap shrink-0 cursor-pointer group focus:outline-none focus-visible:text-[#a4f53b]"
          >
            <span>Pricing</span>
            <span className="absolute left-0 bottom-0 w-full h-[1.5px] bg-[#a4f53b] scale-x-0 group-hover:scale-x-100 transition-transform origin-left duration-200" />
          </button>

          {/* Resources Dropdown */}
          <div
            className="relative"
            onMouseEnter={() => setOpenDropdown('resources')}
            onMouseLeave={() => setOpenDropdown(null)}
          >
            <button
              type="button"
              onClick={() =>
                setOpenDropdown((prev) => (prev === 'resources' ? null : 'resources'))
              }
              aria-expanded={openDropdown === 'resources'}
              className="relative py-1 inline-flex items-center gap-1 hover:text-[#a4f53b] transition-colors whitespace-nowrap shrink-0 cursor-pointer focus:outline-none focus-visible:text-[#a4f53b]"
            >
              <span>Resources</span>
              <ChevronDown className="w-3.5 h-3.5 opacity-80" />
            </button>

            {openDropdown === 'resources' && (
              <div className="absolute left-0 top-full pt-2 w-56 z-50">
                <div className="rounded-xl bg-[#091f12] border border-[#1d462b] shadow-2xl p-2 space-y-1">
                  <a href="/help" onClick={() => { setOpenDropdown(null); setMobileOpen(false); }} className="block w-full text-left px-3 py-2 rounded-lg hover:bg-[#11311d] text-xs text-white">
                    <span className="font-semibold block">Knowledge Base</span>
                    <span className="text-[11px] text-[#89a993]">Product guides, walkthroughs and practical help</span>
                  </a>
                </div>
              </div>
            )}
          </div>
        </nav>

        {/* Right Auth & Primary CTA */}
        <div className="hidden lg:flex items-center gap-5 shrink-0">
          {isAuthenticated ? (
            <button type="button" onClick={onDashboard} aria-label="Return to dashboard" title="Return to dashboard" className="inline-flex items-center gap-2 rounded-full border border-[#31533b] bg-[#10251a] px-4 py-2 text-sm font-semibold text-white hover:bg-[#1a3a27]">
              <span className="flex h-7 w-7 items-center justify-center rounded-full bg-[#a4f53b] text-[#06160a]"><span className="text-xs font-black">D</span></span>
              Dashboard
            </button>
          ) : <>
          <button
            type="button"
            onClick={onLogin}
            className="text-[14px] font-medium text-white hover:text-[#a4f53b] transition-colors whitespace-nowrap shrink-0 cursor-pointer px-2 py-1.5 rounded-md focus:outline-none focus-visible:ring-2 focus-visible:ring-[#a4f53b]"
          >
            Log in
          </button>
          <button
            type="button"
            onClick={onStartTrial}
            className="px-5 py-2.5 rounded-[10px] bg-[#a4f53b] hover:bg-[#b5ff52] active:translate-y-[1px] hover:-translate-y-[1px] hover:shadow-[0_10px_28px_rgba(164,245,59,0.28)] text-[#06160a] text-[14px] font-bold transition-all duration-200 whitespace-nowrap shrink-0 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-white"
          >
            Start Free Trial
          </button>
          </>}
        </div>

        {/* Mobile Menu Trigger */}
        <button
          type="button"
          onClick={() => setMobileOpen((prev) => !prev)}
          aria-label={mobileOpen ? 'Close navigation menu' : 'Open navigation menu'}
          aria-expanded={mobileOpen}
          className="lg:hidden w-10 h-10 rounded-lg border border-[#1d432a] bg-[#091e12] text-white flex items-center justify-center cursor-pointer"
        >
          {mobileOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
        </button>
      </div>

      {/* Responsive Mobile Navigation Drawer */}
      {mobileOpen && (
        <div className="lg:hidden bg-[#06180e]/98 border-b border-[#193d25] px-5 py-5 space-y-3 backdrop-blur-md">
          {[
            { label: 'Platform', target: 'platform' },
            { label: 'Solutions', target: 'solutions' },
            { label: 'Programmatic', target: 'programmatic' },
            { label: 'Pricing', target: 'pricing' },
            { label: 'Knowledge Base', target: '/help', href: true },
          ].map((item) => (
            <button
              key={item.target}
              type="button"
              onClick={() => { if ((item as any).href) { window.location.href = item.target; setMobileOpen(false); } else handleLink(item.target); }}
              className="w-full text-left py-2.5 px-2 text-sm font-medium text-[#e4efe7] hover:text-[#a4f53b] border-b border-[#122d1c] cursor-pointer block"
            >
              {item.label}
            </button>
          ))}
          <div className="pt-2 flex flex-col sm:flex-row gap-2.5">
            {isAuthenticated ? (
              <button type="button" onClick={() => { setMobileOpen(false); onDashboard?.(); }} className="w-full rounded-lg bg-[#a4f53b] px-4 py-3 text-left text-sm font-bold text-[#06160a]">Return to dashboard</button>
            ) : null}
            <button
              type="button"
              onClick={() => {
                setMobileOpen(false);
                onLogin();
              }}
              className="flex-1 py-3 rounded-[10px] border border-[#245234] bg-[#0a2114] text-white text-sm font-semibold cursor-pointer"
            >
              Log in
            </button>
            <button
              type="button"
              onClick={() => {
                setMobileOpen(false);
                onStartTrial();
              }}
              className="flex-1 py-3 rounded-[10px] bg-[#a4f53b] text-[#06160a] text-sm font-bold cursor-pointer"
            >
              Start Free Trial
            </button>
          </div>
        </div>
      )}
    </header>
  );
};
