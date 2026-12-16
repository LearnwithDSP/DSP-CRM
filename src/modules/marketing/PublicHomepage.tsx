import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  Play,
  Check,
  Zap,
  Cpu,
  BarChart3,
  ShieldCheck,
  Globe2,
  Layers,
  Users,
  X,
  CheckCircle2,
} from 'lucide-react';
import { HomepageHeader } from '../../components/marketing/HomepageHeader';
import { AfricaGlobeBackground } from '../../components/marketing/AfricaGlobeBackground';
import { HeroDashboardPreview } from '../../components/marketing/HeroDashboardPreview';

interface PublicHomepageProps {
  onLogin: () => void;
  onStartTrial: () => void;
}

function useRevealOnce(): [React.RefObject<HTMLDivElement | null>, boolean] {
  const ref = useRef<HTMLDivElement | null>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el || visible) return;

    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (prefersReduced || typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { threshold: 0.14 }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [visible]);

  return [ref, visible];
}

const OVERVIEW_CHAPTERS = [
  {
    title: '01. AI Media Planning & Proposals',
    summary:
      'Generate structured campaign briefs, channel allocations, and creative concepts before launch—strictly gated by human approval.',
    points: [
      'Audience intelligence & budget recommendations',
      'Draft proposals queued for client or agency review',
      'Zero unapproved live budget spending',
    ],
  },
  {
    title: '02. Deterministic Programmatic DSP',
    summary:
      'Sub-millisecond OpenRTB policy rules enforce hard budget ceilings, daily caps, geo targeting, and floor pricing with zero LLM latency.',
    points: [
      'Direct publisher slots + external supply adapters',
      'Multi-currency support across NGN, GHS, KES, ZAR & USD',
      'Pre-bid invalid traffic (IVT) & domain checks',
    ],
  },
  {
    title: '03. Built-In CRM & Media Finance',
    summary:
      'Connect campaign enquiries directly into multi-stage sales pipelines while keeping advertiser wallets, publisher payouts, and SaaS fees strictly separated.',
    points: [
      'Lead capture from ads directly into CRM opportunities',
      'Immutable minor-unit ledger accounting',
      'Tenant-isolated PostgreSQL Row Level Security',
    ],
  },
];

export const PublicHomepage: React.FC<PublicHomepageProps> = ({
  onLogin,
  onStartTrial,
}) => {
  const [overviewOpen, setOverviewOpen] = useState(false);
  const [overviewStep, setOverviewStep] = useState(0);

  const [partnerRef, partnerVisible] = useRevealOnce();
  const [benefitsRef, benefitsVisible] = useRevealOnce();
  const [platformRef, platformVisible] = useRevealOnce();
  const [pricingRef, pricingVisible] = useRevealOnce();

  const scrollToSection = (sectionId: string) => {
    if (sectionId === 'top') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    const target = document.getElementById(sectionId);
    if (target) {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  return (
    <div id="top" className="min-h-screen bg-[#031009] text-white overflow-x-clip">
      {/* =====================================================================
          HERO + DIGITAL AFRICA GLOBE + PROSPECTIVE SUPPLY + 3 BENEFITS
      ===================================================================== */}
      <div className="relative bg-gradient-to-b from-[#04140b] via-[#04170d] to-[#030f08]">
        <AfricaGlobeBackground />

        <HomepageHeader
          onNavigateSection={scrollToSection}
          onLogin={onLogin}
          onStartTrial={onStartTrial}
        />

        {/* Hero Two-Column Composition */}
        <section className="relative z-10 max-w-[1320px] mx-auto px-5 sm:px-8 pt-8 sm:pt-12 lg:pt-14 pb-14 lg:pb-20">
          <div className="grid grid-cols-1 lg:grid-cols-[1.02fr_1.18fr] items-center gap-10 lg:gap-12">
            {/* Left Column */}
            <div className="max-w-[580px]">
              {/* Top Kicker Enclosure matching reference */}
              <div
                className="dsp-hero-enter inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-[#092414]/85 border border-[#255b35] text-[12px] sm:text-[13px] font-medium text-[#d7efe0] mb-6"
                style={{ animationDelay: '40ms' }}
              >
                <svg
                  viewBox="0 0 16 16"
                  className="w-3.5 h-3.5 fill-[#9ff63a] shrink-0"
                  aria-hidden="true"
                >
                  <path d="M8 0.5L9.8 6.2L15.5 8L9.8 9.8L8 15.5L6.2 9.8L0.5 8L6.2 6.2L8 0.5Z" />
                </svg>
                <span>The connected advertising growth platform for Africa</span>
              </div>

              {/* Headline */}
              <h1
                className="dsp-hero-enter font-display text-[40px] sm:text-[54px] lg:text-[64px] font-extrabold leading-[1.04] tracking-[-0.025em] text-white mb-5"
                style={{ animationDelay: '120ms' }}
              >
                Manage Multiple Projects.
                <br />
                One Platform. <span className="text-[#9ff63a]">Less Stress.</span>
              </h1>

              {/* Supporting Copy */}
              <p
                className="dsp-hero-enter text-[15px] sm:text-[17px] text-[#bfd2c5] leading-[1.6] max-w-[515px] mb-8"
                style={{ animationDelay: '220ms' }}
              >
                For freelancers, virtual assistants, agencies and growing businesses: manage clients and projects, automate repetitive work, use AI to move faster, and plan and manage media buying — all from one connected platform.
              </p>

              {/* Hero CTAs */}
              <div
                className="dsp-hero-enter flex flex-col sm:flex-row sm:items-center gap-3.5 sm:gap-4 mb-9"
                style={{ animationDelay: '320ms' }}
              >
                <button
                  type="button"
                  onClick={onStartTrial}
                  className="group px-7 py-3.5 rounded-[11px] bg-[#a4f53b] hover:bg-[#b5ff52] hover:-translate-y-[1.5px] active:translate-y-[1px] hover:shadow-[0_12px_32px_rgba(164,245,59,0.3)] text-[#06160a] text-[15px] font-bold inline-flex items-center justify-center gap-2 transition-all duration-200 whitespace-nowrap shrink-0 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-white"
                >
                  <span>Start Free Trial</span>
                  <ArrowRight className="w-4 h-4 transition-transform duration-200 group-hover:translate-x-0.5" />
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setOverviewStep(0);
                    setOverviewOpen(true);
                  }}
                  className="group px-6 py-3.5 rounded-[11px] border border-[#346542] bg-[#0a2315]/70 hover:bg-[#10301e] hover:border-[#56a26c] active:translate-y-[1px] text-white text-[15px] font-semibold inline-flex items-center justify-center gap-2.5 transition-all duration-200 whitespace-nowrap shrink-0 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#a4f53b]"
                >
                  <span className="w-5 h-5 rounded-full bg-white/10 group-hover:bg-[#a4f53b]/20 flex items-center justify-center transition-colors">
                    <Play className="w-3 h-3 fill-white text-white ml-0.5 group-hover:scale-110 transition-transform" />
                  </span>
                  <span>Watch Platform Overview</span>
                </button>
              </div>

              {/* Three Feature Highlights */}
              <div className="flex flex-wrap items-center gap-x-6 gap-y-3 text-[13px] sm:text-[14px] text-[#dcebe1] font-medium">
                {[
                  { label: 'Campaign & media buying', delay: '440ms' },
                  { label: 'AI-assisted decisions', delay: '530ms' },
                  { label: 'Lead-to-customer CRM', delay: '620ms' },
                ].map((feat) => (
                  <div
                    key={feat.label}
                    className="dsp-hero-enter inline-flex items-center gap-2"
                    style={{ animationDelay: feat.delay }}
                  >
                    <span className="w-[18px] h-[18px] rounded-full border border-[#5cb338] bg-[#14371d] text-[#9ff63a] flex items-center justify-center shrink-0">
                      <Check className="w-3 h-3 stroke-[2.6]" />
                    </span>
                    <span className="whitespace-nowrap">{feat.label}</span>
                  </div>
                ))}
              </div>
            </div>

            {/* Right Column: Interactive Analytics Dashboard Preview */}
            <div
              className="dsp-hero-enter w-full"
              style={{ animationDelay: '240ms' }}
            >
              <HeroDashboardPreview />
            </div>
          </div>
        </section>

        {/* Supply Partner Strip (Restrained Prospective Wordmarks) */}
        <section
          id="supply"
          ref={partnerRef}
          aria-label="Prospective programmatic supply partners"
          className={`relative z-10 border-t border-b border-[#14301f] bg-[#04120a]/80 dsp-scroll-reveal ${
            partnerVisible ? 'is-visible' : ''
          }`}
        >
          <div className="max-w-[1320px] mx-auto px-5 sm:px-8 py-7 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
            <div className="lg:pr-8 lg:border-r lg:border-[#183b25] shrink-0">
              <p className="text-[13px] text-[#c7d9cd] leading-snug m-0 max-w-[230px]">
                Designed to connect advertisers with quality digital media inventory
              </p>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 items-center gap-6 sm:gap-10 flex-1 text-center sm:text-left">
              {[
                { name: 'Magnite', sup: '®', style: 'font-bold tracking-tight text-[22px]' },
                { name: 'PubMatic', sup: '®', style: 'font-extrabold tracking-tight text-[21px]' },
                { name: 'OpenX', sup: '®', style: 'font-bold tracking-tight text-[22px]' },
                { name: 'Index Exchange', sup: '®', style: 'font-bold tracking-tight text-[19px]' },
              ].map((partner) => (
                <div
                  key={partner.name}
                  className="flex items-center justify-center text-[#dce8e0]/85 hover:text-white transition-colors select-none"
                  title="Prospective supply partner placeholder"
                >
                  <span className={`font-display ${partner.style} whitespace-nowrap`}>
                    {partner.name}
                    <sup className="text-[10px] font-medium ml-0.5 opacity-75">
                      {partner.sup}
                    </sup>
                  </span>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Lower Benefit Section (Exact 3-Column Layout) */}
        <section
          ref={benefitsRef}
          className={`relative z-10 max-w-[1320px] mx-auto px-5 sm:px-8 py-12 lg:py-14 dsp-scroll-reveal ${
            benefitsVisible ? 'is-visible' : ''
          }`}
        >
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-8 lg:gap-0 lg:divide-x lg:divide-[#153622]">
            {[
              {
                title: 'Reach more relevant audiences',
                desc: 'Plan across direct publisher relationships and connected programmatic supply, with an Africa-first operating model.',
                icon: <Zap className="w-5 h-5 text-[#9ff63a]" />,
                delay: '0ms',
              },
              {
                title: 'AI with human control',
                desc: 'Use AI to accelerate research, campaign briefs, creative and optimization recommendations. Keep launch decisions and spend under human approval.',
                icon: <Cpu className="w-5 h-5 text-[#9ff63a]" />,
                delay: '100ms',
              },
              {
                title: 'From campaign to customer',
                desc: 'Capture enquiries, manage conversations, follow up with prospects and connect marketing activity to your sales pipeline.',
                icon: <BarChart3 className="w-5 h-5 text-[#9ff63a]" />,
                delay: '200ms',
              },
            ].map((item, idx) => (
              <div
                key={item.title}
                className={`flex items-start gap-4 ${
                  idx === 0
                    ? 'lg:pr-8'
                    : idx === 1
                    ? 'lg:px-8'
                    : 'lg:pl-8'
                }`}
                style={{ transitionDelay: item.delay }}
              >
                <div className="w-11 h-11 rounded-[10px] bg-[#0e2d1a] border border-[#225233] flex items-center justify-center shrink-0 mt-0.5">
                  {item.icon}
                </div>
                <div>
                  <h2 className="font-display text-[17px] font-bold text-white m-0 mb-1.5">
                    {item.title}
                  </h2>
                  <p className="text-[13.5px] text-[#9eb7a6] leading-[1.55] m-0">
                    {item.desc}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>

      {/* =====================================================================
          DEDICATED SECTIONS FOR HEADER NAVIGATION ANCHORS
      ===================================================================== */}
      <section
        id="platform"
        ref={platformRef}
        className={`border-t border-[#10291a] bg-[#04120a] py-16 lg:py-20 dsp-scroll-reveal ${
          platformVisible ? 'is-visible' : ''
        }`}
      >
        <div className="max-w-[1320px] mx-auto px-5 sm:px-8">
          <div className="max-w-2xl mb-10">
            <span className="text-[12px] font-semibold text-[#9ff63a] tracking-wide block mb-2">
              Platform Architecture
            </span>
            <h2 className="font-display text-2xl sm:text-3xl font-extrabold text-white tracking-tight mb-3">
              One connected growth platform for advertisers, agencies and publishers.
            </h2>
            <p className="text-sm sm:text-[15px] text-[#9eb7a6] leading-relaxed m-0">
              Most teams juggle separate tools for media buying, campaign operations, lead management and reporting. DSP SMART brings those workflows together, with workspace-level controls and an Africa-focused approach to currencies, publishers and campaign operations.
            </p>
          </div>

          <div
            id="solutions"
            className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5"
          >
            {[
              {
                title: 'Programmatic DSP Desk',
                body: 'Plan and manage direct publisher campaigns and connected programmatic buying with budget limits, pacing controls and campaign oversight.',
                icon: <Layers className="w-5 h-5 text-[#9ff63a]" />,
              },
              {
                title: 'Verified Publisher Network',
                body: 'Organize publisher relationships and digital inventory across web, app, video and out-of-home formats, with verification workflows.',
                icon: <Globe2 className="w-5 h-5 text-[#9ff63a]" />,
              },
              {
                title: 'Multi-Tenant CRM & Inbox',
                body: 'Bring leads and conversations into a shared CRM workflow so teams can respond, assign ownership and follow up.',
                icon: <Users className="w-5 h-5 text-[#9ff63a]" />,
              },
              {
                title: 'Separated Media Finance',
                body: 'Keep advertiser budgets, publisher settlements and platform fees clearly separated, with multi-currency support for regional operations.',
                icon: <ShieldCheck className="w-5 h-5 text-[#9ff63a]" />,
              },
            ].map((card) => (
              <div
                key={card.title}
                className="rounded-xl bg-[#071c10] border border-[#163823] p-5 hover:border-[#2e6b43] transition-colors"
              >
                <div className="w-10 h-10 rounded-lg bg-[#0e2e1b] border border-[#225435] flex items-center justify-center mb-4">
                  {card.icon}
                </div>
                <h3 className="font-display text-base font-bold text-white mb-2">
                  {card.title}
                </h3>
                <p className="text-xs text-[#95b09f] leading-relaxed m-0">
                  {card.body}
                </p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Programmatic Control Highlight */}
      <section
        id="programmatic"
        className="border-t border-[#10291a] bg-[#030f08] py-16"
      >
        <div className="max-w-[1320px] mx-auto px-5 sm:px-8 grid grid-cols-1 lg:grid-cols-2 gap-10 items-center">
          <div>
            <span className="text-[12px] font-semibold text-[#9ff63a] block mb-2">
              Deterministic Bidding & AI Planning
            </span>
            <h2 className="font-display text-2xl sm:text-3xl font-extrabold text-white tracking-tight mb-3">
              AI helps you plan. Clear controls protect your spend.
            </h2>
            <p className="text-sm text-[#9eb7a6] leading-relaxed mb-5">
              AI supports research, audience planning, campaign proposals and performance insights. Budget limits, approval steps and deterministic delivery rules remain in control of campaign execution. Your team gets the speed of AI without handing it unchecked authority over media spend.
            </p>
            <div className="flex flex-wrap gap-3">
              <button
                type="button"
                onClick={onStartTrial}
                className="px-5 py-2.5 rounded-lg bg-[#a4f53b] hover:bg-[#b5ff52] text-[#06160a] text-xs font-bold transition-colors cursor-pointer"
              >
                Launch Workspace Trial
              </button>
              <button
                type="button"
                onClick={onLogin}
                className="px-5 py-2.5 rounded-lg border border-[#29573a] bg-[#082012] hover:bg-[#0e2e1b] text-white text-xs font-semibold transition-colors cursor-pointer"
              >
                Sign In to Existing Account
              </button>
            </div>
          </div>

          <div className="rounded-xl bg-[#071a0f] border border-[#173924] divide-y divide-[#13301e] text-xs">
            {[
              ['Pre-bid hard budget ceiling', 'Enforced in minor units'],
              ['Unverified domain protection', 'Blocked from billable delivery'],
              ['AI approval guardrail', 'Human sign-off required before launch'],
              ['Multi-currency accounting', 'NGN, GHS, KES, ZAR & USD isolated'],
            ].map(([label, value]) => (
              <div key={label} className="px-5 py-4 flex items-center justify-between gap-4">
                <span className="text-[#c2d7c9] font-medium">{label}</span>
                <span className="text-[#9ff63a] font-semibold whitespace-nowrap">{value}</span>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Pricing Section */}
      <section
        id="pricing"
        ref={pricingRef}
        className={`border-t border-[#10291a] bg-[#04120a] py-16 lg:py-20 dsp-scroll-reveal ${
          pricingVisible ? 'is-visible' : ''
        }`}
      >
        <div className="max-w-[1320px] mx-auto px-5 sm:px-8">
          <div className="max-w-xl mb-10">
            <span className="text-[12px] font-semibold text-[#9ff63a] block mb-2">
              Transparent SaaS & Agency Tiers
            </span>
            <h2 className="font-display text-2xl sm:text-3xl font-extrabold text-white tracking-tight mb-2">
              Choose the operating plan that fits your growth.
            </h2>
            <p className="text-sm text-[#9eb7a6] m-0">
              One workspace for your team. Media budgets and publisher settlements remain separate from your platform subscription.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-5">
            {[
              {
                name: 'Starter',
                price: '₦29,900',
                annual: '₦299,000',
                period: '/ month',
                summary: 'Get your customer relationships and marketing organised without stretching your budget.',
                features: ['3 team members', 'CRM & lead management', 'Campaign reporting', '75 AI requests monthly'],
                featured: false,
              },
              {
                name: 'Growth',
                price: '₦59,900',
                annual: '₦599,000',
                period: '/ month',
                summary: 'The complete growth workspace for teams ready to attract, engage and convert more customers.',
                features: ['10 team members', 'AI, content & marketing tools', 'Unified Inbox & automations', '4 connected ad accounts'],
                featured: true,
              },
              {
                name: 'Pro + Ads',
                price: '₦99,900',
                annual: '₦999,000',
                period: '/ month',
                summary: 'Advanced campaign operations, multi-account oversight and deeper business intelligence.',
                features: ['25 team members', 'Programmatic advertising tools', 'Finance & advanced analytics', '12 connected ad accounts'],
                featured: false,
              },
              {
                name: 'Programmatic',
                price: '₦199,900',
                annual: '₦1,999,000',
                period: '/ month',
                summary: 'Powerful buying and inventory controls for serious advertisers and media operations.',
                features: ['40 team members', 'Direct & exchange DSP controls', 'Advanced pacing and attribution', '30 connected ad accounts'],
                featured: false,
              },
            ].map((tier) => (
              <div
                key={tier.name}
                className={`rounded-xl p-6 flex flex-col justify-between border ${
                  tier.featured
                    ? 'bg-[#092415] border-[#4ca832] shadow-[0_0_30px_rgba(76,168,50,0.12)]'
                    : 'bg-[#071b0f] border-[#163823]'
                }`}
              >
                <div>
                  {tier.featured && (
                    <span className="inline-flex rounded-full bg-[#a4f53b] px-3 py-1 text-[10px] font-extrabold uppercase tracking-wide text-[#06160a] mb-3">
                      Most Popular
                    </span>
                  )}
                  <h3 className="font-display text-lg font-bold text-white mb-1">{tier.name}</h3>
                  <div className="flex items-baseline gap-1.5 my-3">
                    <span className="text-2xl font-extrabold text-white tabular-nums">{tier.price}</span>
                    <span className="text-xs text-[#89a993]">{tier.period}</span>
                  </div>
                  <p className="text-[11px] text-[#a4f53b] mb-3">or {tier.annual} yearly — 2 months free</p>
                  <p className="text-xs text-[#9eb7a6] leading-relaxed mb-5">{tier.summary}</p>
                  <ul className="space-y-2 mb-6 text-xs text-[#d6e7dc]">
                    {tier.features.map((f) => (
                      <li key={f} className="flex items-center gap-2">
                        <CheckCircle2 className="w-3.5 h-3.5 text-[#9ff63a] shrink-0" />
                        <span>{f}</span>
                      </li>
                    ))}
                  </ul>
                </div>
                <button
                  type="button"
                  onClick={onStartTrial}
                  className={`w-full py-2.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                    tier.featured
                      ? 'bg-[#a4f53b] hover:bg-[#b5ff52] text-[#06160a]'
                      : 'bg-[#0d2d1b] hover:bg-[#144227] border border-[#245336] text-white'
                  }`}
                >
                  Start 7-Day Free Trial
                </button>
              </div>
            ))}
          </div>
          <p className="text-center text-xs text-[#89a993] mt-7">
            Try DSP SMART free for 7 days. No payment required to explore your Growth workspace. Media spend is funded separately.
          </p>
        </div>
      </section>

      {/* Resources & Quiet Footer */}
      <footer
        id="resources"
        className="border-t border-[#10291a] bg-[#020c06] py-10"
      >
        <div className="max-w-[1320px] mx-auto px-5 sm:px-8 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 text-xs text-[#7b9a85]">
          <div className="flex items-center gap-3">
            <span className="font-display font-bold text-white">DSP SMART®</span>
            <span>·</span>
            <span>Programmatic Advertising & Growth Operating System</span>
          </div>
          <div className="flex flex-wrap items-center gap-5">
            <button
              type="button"
              onClick={() => scrollToSection('platform')}
              className="hover:text-white transition-colors cursor-pointer"
            >
              Platform
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('programmatic')}
              className="hover:text-white transition-colors cursor-pointer"
            >
              Programmatic
            </button>
            <button
              type="button"
              onClick={onLogin}
              className="hover:text-white transition-colors cursor-pointer"
            >
              Log in
            </button>
            <button
              type="button"
              onClick={onStartTrial}
              className="text-[#9ff63a] hover:underline font-semibold cursor-pointer"
            >
              Start Free Trial
            </button>
          </div>
        </div>
      </footer>

      {/* Watch Platform Overview Interactive Modal */}
      {overviewOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={(e) => e.target === e.currentTarget && setOverviewOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-labelledby="overview-modal-title"
        >
          <div className="w-full max-w-2xl rounded-2xl bg-[#071a0f] border border-[#225233] shadow-2xl p-6 text-white">
            <div className="flex items-start justify-between gap-4 mb-5">
              <div>
                <span className="text-[11px] font-semibold text-[#9ff63a] uppercase tracking-wider">
                  Platform Walkthrough
                </span>
                <h3
                  id="overview-modal-title"
                  className="font-display text-xl font-extrabold text-white mt-1 m-0"
                >
                  Inside DSP SMART
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setOverviewOpen(false)}
                aria-label="Close platform overview"
                className="w-8 h-8 rounded-lg bg-[#0f2f1c] hover:bg-[#19472c] text-white flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Step Tabs */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 mb-5">
              {OVERVIEW_CHAPTERS.map((chap, idx) => (
                <button
                  key={chap.title}
                  type="button"
                  onClick={() => setOverviewStep(idx)}
                  className={`px-3 py-2 rounded-lg text-left text-xs font-semibold border transition-colors cursor-pointer ${
                    overviewStep === idx
                      ? 'bg-[#123821] border-[#9ff63a] text-white'
                      : 'bg-[#0a2113] border-[#193d26] text-[#8fad99] hover:text-white'
                  }`}
                >
                  {chap.title}
                </button>
              ))}
            </div>

            <div className="rounded-xl bg-[#05140b] border border-[#163823] p-5 mb-5">
              <h4 className="font-display text-base font-bold text-[#9ff63a] mb-2">
                {OVERVIEW_CHAPTERS[overviewStep].title}
              </h4>
              <p className="text-xs sm:text-sm text-[#c8ddd0] leading-relaxed mb-4">
                {OVERVIEW_CHAPTERS[overviewStep].summary}
              </p>
              <ul className="space-y-2 text-xs text-[#dcebe1]">
                {OVERVIEW_CHAPTERS[overviewStep].points.map((pt) => (
                  <li key={pt} className="flex items-center gap-2">
                    <Check className="w-3.5 h-3.5 text-[#9ff63a] shrink-0" />
                    <span>{pt}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="text-[11px] text-[#7c9c87]">
                Ready to test inside an isolated workspace?
              </span>
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    setOverviewOpen(false);
                    onLogin();
                  }}
                  className="px-4 py-2 rounded-lg border border-[#28573a] text-xs font-semibold text-white hover:bg-[#0e2d1b] cursor-pointer"
                >
                  Log in
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setOverviewOpen(false);
                    onStartTrial();
                  }}
                  className="px-4 py-2 rounded-lg bg-[#a4f53b] hover:bg-[#b5ff52] text-[#06160a] text-xs font-bold cursor-pointer"
                >
                  Start Free Trial
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
