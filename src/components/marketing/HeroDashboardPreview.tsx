import React, { useState, useEffect, useRef } from 'react';
import {
  LayoutDashboard,
  Megaphone,
  Users,
  Image as ImageIcon,
  Layers,
  BarChart3,
  Briefcase,
  Settings,
  Bell,
  ChevronDown,
  Eye,
  MousePointerClick,
  Wallet,
  CheckCircle2,
} from 'lucide-react';

type PeriodKey = 'jan_2025' | 'last_14' | 'q1_plan';
type PreviewTab = 'dashboard' | 'campaigns' | 'programmatic' | 'crm';

interface PeriodDataset {
  label: string;
  impressionsNum: number;
  impressionsSuffix: string;
  impressionsDelta: string;
  clicksNum: number;
  clicksSuffix: string;
  clicksDelta: string;
  spendNum: number;
  spendDelta: string;
  conversionsNum: number;
  conversionsSuffix: string;
  conversionsDelta: string;
  seriesImpressions: number[];
  seriesClicks: number[];
  xLabels: string[];
  channels: { name: string; pct: number; color: string }[];
}

const PERIOD_DATA: Record<PeriodKey, PeriodDataset> = {
  jan_2025: {
    label: 'Jan 1 – Jan 31, 2025',
    impressionsNum: 24.8,
    impressionsSuffix: 'M',
    impressionsDelta: '+32%',
    clicksNum: 612.4,
    clicksSuffix: 'K',
    clicksDelta: '+27%',
    spendNum: 18.4,
    spendDelta: '-8%',
    conversionsNum: 32.6,
    conversionsSuffix: 'K',
    conversionsDelta: '+41%',
    seriesImpressions: [22, 34, 30, 46, 44, 58, 54, 72, 68, 86, 82, 95],
    seriesClicks: [14, 21, 18, 28, 26, 36, 33, 44, 41, 52, 49, 59],
    xLabels: ['Jan 1', 'Jan 7', 'Jan 13', 'Jan 19', 'Jan 25', 'Jan 31'],
    channels: [
      { name: 'Display', pct: 48, color: '#9ff63a' },
      { name: 'Video', pct: 32, color: '#56cf46' },
      { name: 'Mobile', pct: 14, color: '#278844' },
      { name: 'Other', pct: 6, color: '#1b552f' },
    ],
  },
  last_14: {
    label: 'Last 14 Days (Demo)',
    impressionsNum: 11.4,
    impressionsSuffix: 'M',
    impressionsDelta: '+19%',
    clicksNum: 294.2,
    clicksSuffix: 'K',
    clicksDelta: '+16%',
    spendNum: 8.6,
    spendDelta: '-4%',
    conversionsNum: 15.8,
    conversionsSuffix: 'K',
    conversionsDelta: '+24%',
    seriesImpressions: [30, 38, 42, 40, 56, 61, 64, 71, 76, 80, 88, 92],
    seriesClicks: [19, 25, 27, 25, 35, 38, 40, 45, 48, 50, 56, 60],
    xLabels: ['Day 1', 'Day 3', 'Day 6', 'Day 9', 'Day 12', 'Day 14'],
    channels: [
      { name: 'Display', pct: 44, color: '#9ff63a' },
      { name: 'Video', pct: 35, color: '#56cf46' },
      { name: 'Mobile', pct: 15, color: '#278844' },
      { name: 'Other', pct: 6, color: '#1b552f' },
    ],
  },
  q1_plan: {
    label: 'Q1 Forecast (Demo)',
    impressionsNum: 72.5,
    impressionsSuffix: 'M',
    impressionsDelta: '+38%',
    clicksNum: 1.84,
    clicksSuffix: 'M',
    clicksDelta: '+31%',
    spendNum: 54.0,
    spendDelta: '-11%',
    conversionsNum: 98.4,
    conversionsSuffix: 'K',
    conversionsDelta: '+46%',
    seriesImpressions: [28, 35, 45, 51, 59, 63, 70, 74, 81, 88, 93, 98],
    seriesClicks: [18, 22, 29, 32, 37, 40, 45, 48, 53, 57, 61, 65],
    xLabels: ['Wk 1', 'Wk 3', 'Wk 5', 'Wk 7', 'Wk 9', 'Wk 12'],
    channels: [
      { name: 'Display', pct: 42, color: '#9ff63a' },
      { name: 'Video', pct: 36, color: '#56cf46' },
      { name: 'Mobile', pct: 17, color: '#278844' },
      { name: 'Other', pct: 5, color: '#1b552f' },
    ],
  },
};

function useCountUp(target: number, triggerKey: string, decimals = 1): string {
  const [display, setDisplay] = useState(0);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (prefersReduced) {
      setDisplay(target);
      return;
    }

    const startVal = 0;
    const duration = 950;
    const startTime = performance.now();

    const step = (now: number) => {
      const elapsed = now - startTime;
      const t = Math.min(1, elapsed / duration);
      // Cubic ease out
      const eased = 1 - Math.pow(1 - t, 3);
      setDisplay(startVal + (target - startVal) * eased);
      if (t < 1) {
        rafRef.current = requestAnimationFrame(step);
      }
    };

    rafRef.current = requestAnimationFrame(step);
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, [target, triggerKey]);

  return display.toFixed(decimals);
}

function buildSmoothPath(points: { x: number; y: number }[]): string {
  if (points.length === 0) return '';
  let d = `M ${points[0].x} ${points[0].y}`;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[i];
    const p1 = points[i + 1];
    const cx = (p0.x + p1.x) / 2;
    d += ` C ${cx} ${p0.y}, ${cx} ${p1.y}, ${p1.x} ${p1.y}`;
  }
  return d;
}

export const HeroDashboardPreview: React.FC = () => {
  const [period, setPeriod] = useState<PeriodKey>('jan_2025');
  const [periodMenuOpen, setPeriodMenuOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<PreviewTab>('dashboard');
  const [barsReady, setBarsReady] = useState(false);
  const [lineDrawn, setLineDrawn] = useState(false);
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const ds = PERIOD_DATA[period];

  const animImpressions = useCountUp(ds.impressionsNum, period, 1);
  const animClicks = useCountUp(ds.clicksNum, period, ds.clicksSuffix === 'M' ? 2 : 1);
  const animSpend = useCountUp(ds.spendNum, period, 1);
  const animConversions = useCountUp(ds.conversionsNum, period, 1);

  useEffect(() => {
    setBarsReady(false);
    setLineDrawn(false);
    const t1 = setTimeout(() => setBarsReady(true), 120);
    const t2 = setTimeout(() => setLineDrawn(true), 180);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
    };
  }, [period, activeTab]);

  // SVG chart coordinates (340 x 124 chart area)
  const chartW = 340;
  const chartH = 114;
  const impPts = ds.seriesImpressions.map((v, i) => ({
    x: Math.round((i / (ds.seriesImpressions.length - 1)) * (chartW - 14) + 7),
    y: Math.round(chartH - (v / 105) * (chartH - 16) - 6),
    val: v,
  }));
  const clkPts = ds.seriesClicks.map((v, i) => ({
    x: Math.round((i / (ds.seriesClicks.length - 1)) * (chartW - 14) + 7),
    y: Math.round(chartH - (v / 105) * (chartH - 16) - 6),
    val: v,
  }));

  const impPath = buildSmoothPath(impPts);
  const clkPath = buildSmoothPath(clkPts);
  const impArea = `${impPath} L ${impPts[impPts.length - 1].x} ${chartH} L ${impPts[0].x} ${chartH} Z`;

  // Donut arc calculations (r = 38, circumference = 238.76)
  const radius = 38;
  const circumference = 2 * Math.PI * radius;
  let runningOffset = 0;

  const sidebarItems: { id: PreviewTab; label: string; icon: React.ReactNode; interactive?: boolean }[] = [
    { id: 'dashboard', label: 'Dashboard', icon: <LayoutDashboard className="w-3.5 h-3.5" />, interactive: true },
    { id: 'campaigns', label: 'Campaigns', icon: <Megaphone className="w-3.5 h-3.5" />, interactive: true },
    { id: 'dashboard', label: 'Audiences', icon: <Users className="w-3.5 h-3.5" /> },
    { id: 'dashboard', label: 'Creatives', icon: <ImageIcon className="w-3.5 h-3.5" /> },
    { id: 'programmatic', label: 'Programmatic', icon: <Layers className="w-3.5 h-3.5" />, interactive: true },
    { id: 'dashboard', label: 'Reports', icon: <BarChart3 className="w-3.5 h-3.5" /> },
    { id: 'crm', label: 'CRM', icon: <Briefcase className="w-3.5 h-3.5" />, interactive: true },
    { id: 'dashboard', label: 'Settings', icon: <Settings className="w-3.5 h-3.5" /> },
  ];

  return (
    <div className="relative w-full">
      {/* Perspective tablet bezel matching reference */}
      <div
        className="relative rounded-[20px] p-[6px] bg-gradient-to-br from-[#2b633c] via-[#122e1d] to-[#08170e] shadow-[0_32px_90px_rgba(0,0,0,0.65)] transition-transform duration-500 ease-out lg:[transform:perspective(1700px)_rotateY(-7deg)_rotateX(2deg)] lg:hover:[transform:perspective(1700px)_rotateY(-3deg)_rotateX(1deg)]"
      >
        <div className="rounded-[15px] bg-[#07160d] border border-[#1a3a26] overflow-hidden flex min-h-[420px] sm:min-h-[455px]">
          {/* Dashboard Left Sidebar */}
          <aside className="hidden sm:flex w-[144px] bg-[#06130b] border-r border-[#15311f] flex-col py-4 px-2.5 shrink-0">
            <div className="flex items-center gap-2 px-2 pb-4 mb-2">
              <div className="w-5 h-5 rounded-[5px] bg-[#9ff63a] text-[#06160a] flex items-center justify-center font-black text-[11px] shrink-0">
                D
              </div>
              <span className="text-[11px] font-extrabold tracking-tight text-white whitespace-nowrap">
                DSP SMART<sup className="text-[7px] ml-0.5 text-[#87a892]">®</sup>
              </span>
            </div>

            <div className="space-y-1 flex-1">
              {sidebarItems.map((item, idx) => {
                const isSelected =
                  (item.interactive && activeTab === item.id && idx < 7) ||
                  (!item.interactive && false);
                return (
                  <button
                    key={`${item.label}-${idx}`}
                    type="button"
                    onClick={() => {
                      if (item.interactive) setActiveTab(item.id);
                    }}
                    className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-[8px] text-[11px] font-medium transition-colors cursor-pointer text-left ${
                      isSelected
                        ? 'bg-[#2a6b24]/45 text-[#b7ff5e] border border-[#4ca832]/40 font-semibold'
                        : 'text-[#8aa895] hover:text-white hover:bg-[#0e2618]'
                    }`}
                  >
                    <span className={isSelected ? 'text-[#9ff63a]' : 'text-[#6c8b77]'}>
                      {item.icon}
                    </span>
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
            </div>

            <div className="pt-2 px-2 border-t border-[#142d1d]">
              <span className="text-[9px] text-[#5e7c69] block leading-tight">
                Illustrative demo view
              </span>
            </div>
          </aside>

          {/* Dashboard Main Workspace */}
          <div className="flex-1 p-3.5 sm:p-5 flex flex-col min-w-0 bg-gradient-to-br from-[#081a0f] to-[#06120b]">
            {/* Top Header Bar */}
            <div className="flex flex-wrap items-start justify-between gap-2 mb-4">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-[13px] sm:text-[15px] font-bold text-white tracking-tight truncate">
                    Welcome back, Patrick
                  </span>
                  <span className="text-[10px] font-medium text-[#7da689] hidden md:inline">
                    · Demo preview
                  </span>
                </div>
                <p className="text-[10px] sm:text-[11px] text-[#7a9a84] m-0 mt-0.5 truncate">
                  {activeTab === 'dashboard' &&
                    "Here's what's happening with your advertising today."}
                  {activeTab === 'campaigns' &&
                    'Illustrative multi-channel media pacing & optimization rules.'}
                  {activeTab === 'programmatic' &&
                    'Deterministic OpenRTB budget ceiling & verified property preview.'}
                  {activeTab === 'crm' &&
                    'Sample attribution from programmatic impressions to CRM pipeline.'}
                </p>
              </div>

              <div className="flex items-center gap-2 shrink-0 relative">
                <button
                  type="button"
                  onClick={() => setPeriodMenuOpen((o) => !o)}
                  className="px-2.5 py-1.5 rounded-lg bg-[#0c2315] border border-[#1d412b] hover:border-[#3c7a4f] text-[10px] sm:text-[11px] text-[#cbe2d2] font-medium inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <span>{ds.label}</span>
                  <ChevronDown className="w-3 h-3 text-[#83a68e]" />
                </button>
                {periodMenuOpen && (
                  <div className="absolute right-0 top-9 z-20 w-44 rounded-lg bg-[#0b2114] border border-[#244f34] shadow-xl py-1">
                    {(Object.keys(PERIOD_DATA) as PeriodKey[]).map((key) => (
                      <button
                        key={key}
                        type="button"
                        onClick={() => {
                          setPeriod(key);
                          setPeriodMenuOpen(false);
                        }}
                        className={`w-full text-left px-3 py-1.5 text-[11px] cursor-pointer ${
                          period === key
                            ? 'text-[#9ff63a] bg-[#143721] font-semibold'
                            : 'text-[#cde0d3] hover:bg-[#102c1b]'
                        }`}
                      >
                        {PERIOD_DATA[key].label}
                      </button>
                    ))}
                  </div>
                )}

                <span className="hidden sm:inline-flex w-7 h-7 rounded-lg bg-[#0c2315] border border-[#1c3d28] items-center justify-center text-[#8fb39b]">
                  <Bell className="w-3.5 h-3.5" />
                </span>
                <span className="w-7 h-7 rounded-full bg-gradient-to-br from-[#2e6b43] to-[#173d25] border border-[#4a8e60] text-white text-[10px] font-bold flex items-center justify-center">
                  PE
                </span>
              </div>
            </div>

            {/* 4 Metric Cards */}
            <div className="grid grid-cols-2 xl:grid-cols-4 gap-2.5 mb-3.5">
              {[
                {
                  label: 'Impressions',
                  value: `${animImpressions}${ds.impressionsSuffix}`,
                  delta: ds.impressionsDelta,
                  positive: true,
                  icon: <Eye className="w-3 h-3 text-[#7fa48a]" />,
                },
                {
                  label: 'Clicks',
                  value: `${animClicks}${ds.clicksSuffix}`,
                  delta: ds.clicksDelta,
                  positive: true,
                  icon: <MousePointerClick className="w-3 h-3 text-[#7fa48a]" />,
                },
                {
                  label: 'Spend',
                  value: `₦${animSpend}M`,
                  delta: ds.spendDelta,
                  positive: false,
                  icon: <Wallet className="w-3 h-3 text-[#7fa48a]" />,
                },
                {
                  label: 'Conversions',
                  value: `${animConversions}${ds.conversionsSuffix}`,
                  delta: ds.conversionsDelta,
                  positive: true,
                  icon: <CheckCircle2 className="w-3 h-3 text-[#7fa48a]" />,
                },
              ].map((m) => (
                <div
                  key={m.label}
                  className="rounded-[10px] bg-[#0b2014] border border-[#193825] hover:border-[#2e6340] p-2.5 sm:p-3 transition-colors"
                >
                  <div className="flex items-center gap-1.5 text-[10px] text-[#83a58e] mb-1">
                    {m.icon}
                    <span>{m.label}</span>
                  </div>
                  <div className="text-[17px] sm:text-[20px] font-extrabold text-white tracking-tight tabular-nums leading-tight">
                    {m.value}
                  </div>
                  <div
                    className={`text-[10px] font-bold mt-1 tabular-nums ${
                      m.positive ? 'text-[#9ff63a]' : 'text-[#ef6456]'
                    }`}
                  >
                    {m.positive ? '↑' : '↓'} {m.delta}
                  </div>
                </div>
              ))}
            </div>

            {/* Bottom Charts Grid */}
            <div className="grid grid-cols-1 lg:grid-cols-[1.45fr_1fr] gap-2.5 flex-1">
              {/* Campaign Performance Dual Line/Area Chart */}
              <div className="rounded-[11px] bg-[#0b2014] border border-[#193825] p-3 flex flex-col justify-between">
                <div className="flex items-center justify-between gap-2 mb-2">
                  <span className="text-[12px] font-bold text-white">Campaign Performance</span>
                  <div className="flex items-center gap-3 text-[10px] text-[#9ebaa7]">
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2 h-2 rounded-full bg-[#9ff63a]" />
                      Impressions
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2 h-2 rounded-full bg-[#369e49]" />
                      Clicks
                    </span>
                  </div>
                </div>

                <div className="relative w-full">
                  <svg
                    viewBox={`0 0 ${chartW} ${chartH}`}
                    className="w-full h-[120px] overflow-visible"
                    role="img"
                    aria-label="Illustrative campaign impressions and clicks performance line chart"
                  >
                    <defs>
                      <linearGradient id="impAreaGrad" x1="0%" y1="0%" x2="0%" y2="100%">
                        <stop offset="0%" stopColor="#9ff63a" stopOpacity="0.34" />
                        <stop offset="100%" stopColor="#9ff63a" stopOpacity="0.02" />
                      </linearGradient>
                    </defs>

                    {/* Subtle horizontal gridlines */}
                    {[24, 52, 80, 108].map((gy) => (
                      <line
                        key={gy}
                        x1="4"
                        y1={gy}
                        x2={chartW - 4}
                        y2={gy}
                        stroke="#183824"
                        strokeWidth="0.8"
                      />
                    ))}

                    {/* Area under Impressions */}
                    <path
                      d={impArea}
                      fill="url(#impAreaGrad)"
                      style={{
                        opacity: lineDrawn ? 1 : 0,
                        transition: 'opacity 700ms ease-out',
                      }}
                    />

                    {/* Clicks secondary smooth curve */}
                    <path
                      d={clkPath}
                      fill="none"
                      stroke="#359e48"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeDasharray="600"
                      strokeDashoffset={lineDrawn ? 0 : 600}
                      style={{ transition: 'stroke-dashoffset 1100ms cubic-bezier(0.16, 1, 0.3, 1)' }}
                    />

                    {/* Impressions primary lime curve */}
                    <path
                      d={impPath}
                      fill="none"
                      stroke="#9ff63a"
                      strokeWidth="2.4"
                      strokeLinecap="round"
                      strokeDasharray="600"
                      strokeDashoffset={lineDrawn ? 0 : 600}
                      style={{ transition: 'stroke-dashoffset 1000ms cubic-bezier(0.16, 1, 0.3, 1)' }}
                    />

                    {/* Interactive data points */}
                    {impPts.map((pt, i) => (
                      <g key={i}>
                        <circle
                          cx={pt.x}
                          cy={pt.y}
                          r={hoveredIdx === i ? 4.5 : 2.3}
                          fill="#b8ff5c"
                          style={{
                            opacity: lineDrawn ? (hoveredIdx === i || i % 2 === 1 ? 1 : 0.45) : 0,
                            transition: `opacity 350ms ease ${i * 45}ms`,
                          }}
                        />
                        <circle
                          cx={pt.x}
                          cy={pt.y}
                          r="10"
                          fill="transparent"
                          className="cursor-pointer"
                          onMouseEnter={() => setHoveredIdx(i)}
                          onMouseLeave={() => setHoveredIdx(null)}
                        />
                      </g>
                    ))}
                  </svg>

                  {hoveredIdx !== null && impPts[hoveredIdx] && (
                    <div className="absolute top-1 right-2 px-2 py-1 rounded bg-[#06130b]/95 border border-[#2c6640] text-[10px] text-[#dff4e4] tabular-nums pointer-events-none">
                      Index {impPts[hoveredIdx].val} · Demo point
                    </div>
                  )}

                  <div className="flex items-center justify-between text-[9px] text-[#6d8e77] mt-1 px-1 tabular-nums">
                    {ds.xLabels.map((lbl) => (
                      <span key={lbl}>{lbl}</span>
                    ))}
                  </div>
                </div>
              </div>

              {/* Spend by Channel Donut + Animated Progress Bars */}
              <div className="rounded-[11px] bg-[#0b2014] border border-[#193825] p-3 flex flex-col justify-between">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-[12px] font-bold text-white">Spend by Channel</span>
                </div>

                <div className="flex items-center gap-3 my-auto">
                  {/* Donut Chart */}
                  <div className="relative w-[92px] h-[92px] shrink-0">
                    <svg
                      viewBox="0 0 100 100"
                      className="w-full h-full -rotate-90"
                      role="img"
                      aria-label="Illustrative advertising spend breakdown by channel"
                    >
                      <circle
                        cx="50"
                        cy="50"
                        r={radius}
                        fill="none"
                        stroke="#13311f"
                        strokeWidth="12"
                      />
                      {ds.channels.map((ch) => {
                        const dash = (ch.pct / 100) * circumference;
                        const offset = -runningOffset;
                        runningOffset += dash;
                        return (
                          <circle
                            key={ch.name}
                            cx="50"
                            cy="50"
                            r={radius}
                            fill="none"
                            stroke={ch.color}
                            strokeWidth="12"
                            strokeDasharray={`${barsReady ? dash : 0} ${circumference}`}
                            strokeDashoffset={offset}
                            style={{
                              transition: 'stroke-dasharray 900ms cubic-bezier(0.16, 1, 0.3, 1)',
                            }}
                          />
                        );
                      })}
                    </svg>
                    <div className="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none">
                      <span className="text-[12px] font-extrabold text-white tabular-nums leading-none">
                        ₦{animSpend}M
                      </span>
                      <span className="text-[8px] text-[#7ea189] mt-0.5">Total Spend</span>
                    </div>
                  </div>

                  {/* Channel Percentages + Progress Indicators */}
                  <div className="flex-1 space-y-2 min-w-0">
                    {ds.channels.map((ch, idx) => (
                      <div key={ch.name}>
                        <div className="flex items-center justify-between text-[10px] mb-0.5">
                          <span className="inline-flex items-center gap-1.5 text-[#c7dcd0] truncate">
                            <span
                              className="w-1.5 h-1.5 rounded-full shrink-0"
                              style={{ backgroundColor: ch.color }}
                            />
                            {ch.name}
                          </span>
                          <span className="text-white font-semibold tabular-nums">
                            {ch.pct}%
                          </span>
                        </div>
                        <div className="h-1 rounded-full bg-[#122e1d] overflow-hidden">
                          <div
                            className="h-full rounded-full transition-transform duration-700 ease-out origin-left"
                            style={{
                              backgroundColor: ch.color,
                              transform: barsReady ? `scaleX(${ch.pct / 100})` : 'scaleX(0)',
                              transitionDelay: `${idx * 80}ms`,
                            }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
