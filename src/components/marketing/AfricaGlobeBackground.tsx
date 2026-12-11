import React, { useMemo } from 'react';

/**
 * Generates an SVG digital wireframe globe with a dotted matrix of Africa
 * highlighted in luminous lime green, matching the DSP SMART homepage aesthetic.
 */
export const AfricaGlobeBackground: React.FC = () => {
  // Deterministic dot grid representing Africa + surrounding Atlantic/Indian wireframe globe
  const { globeDots, africaDots } = useMemo(() => {
    const cx = 360;
    const cy = 270;
    const r = 235;
    const gDots: { x: number; y: number; op: number }[] = [];
    const aDots: { x: number; y: number; bright: boolean; delay: string }[] = [];

    // Simplified geographical polygon test in normalized sphere coords for Africa silhouette
    const isInsideAfrica = (nx: number, ny: number): boolean => {
      // nx in [-1, 1], ny in [-1, 1]; Africa centered slightly upper-right of globe center
      if (ny < -0.58 || ny > 0.62 || nx < -0.45 || nx > 0.52) return false;
      // North & West bulge (Morocco / Senegal / Mauritania)
      if (ny >= -0.56 && ny < -0.18 && nx >= -0.42 && nx <= 0.34) return true;
      // Horn of Africa (Ethiopia / Somalia)
      if (ny >= -0.22 && ny < 0.08 && nx >= -0.22 && nx <= 0.50 - (ny + 0.22) * 0.25) return true;
      // Central & West Gulf of Guinea cut
      if (ny >= -0.18 && ny < 0.14 && nx >= -0.06 && nx <= 0.36) return true;
      // Southern taper (Congo -> Namibia -> South Africa)
      if (ny >= 0.14 && ny <= 0.60) {
        const taper = (ny - 0.14) / 0.46;
        const left = -0.02 + taper * 0.14;
        const right = 0.35 - taper * 0.14;
        if (nx >= left && nx <= right) return true;
      }
      // Madagascar
      if (ny >= 0.18 && ny <= 0.42 && nx >= 0.41 && nx <= 0.49) return true;
      return false;
    };

    const step = 13;
    for (let y = cy - r + 10; y <= cy + r - 10; y += step) {
      for (let x = cx - r + 10; x <= cx + r - 10; x += step) {
        const dx = x - cx;
        const dy = y - cy;
        const dist = Math.hypot(dx, dy);
        if (dist > r - 8) continue;

        const nx = dx / r;
        const ny = dy / r;

        if (isInsideAfrica(nx, ny)) {
          const hash = Math.abs(Math.sin(x * 12.9898 + y * 78.233) * 43758.5453) % 1;
          aDots.push({
            x,
            y,
            bright: hash > 0.55,
            delay: `${((hash * 4.5)).toFixed(2)}s`,
          });
        } else {
          // Subtle spherical shading
          const edgeFade = 1 - Math.pow(dist / r, 2.1);
          if (((Math.round(x / step) + Math.round(y / step)) % 2 === 0) && edgeFade > 0.1) {
            gDots.push({
              x,
              y,
              op: Number((0.14 + edgeFade * 0.28).toFixed(2)),
            });
          }
        }
      }
    }
    return { globeDots: gDots, africaDots: aDots };
  }, []);

  return (
    <div
      className="pointer-events-none select-none absolute inset-0 overflow-hidden"
      aria-hidden="true"
    >
      {/* Primary deep forest radial luminance */}
      <div
        className="absolute -top-32 left-1/2 -translate-x-1/4 w-[1100px] h-[720px] rounded-full opacity-80"
        style={{
          background:
            'radial-gradient(circle at 55% 42%, rgba(28, 126, 62, 0.34) 0%, rgba(12, 62, 31, 0.18) 38%, rgba(3, 16, 9, 0) 72%)',
        }}
      />

      {/* Subtle left hero ambient warmth */}
      <div
        className="absolute top-28 -left-40 w-[640px] h-[540px] rounded-full opacity-55"
        style={{
          background:
            'radial-gradient(circle, rgba(22, 114, 54, 0.24) 0%, rgba(3, 16, 9, 0) 70%)',
        }}
      />

      {/* Digital Globe & Dotted Africa SVG positioned behind upper-right hero & dashboard */}
      <div className="dsp-ambient-drift absolute -top-8 right-[-110px] sm:right-[-40px] lg:right-[6%] w-[540px] sm:w-[660px] lg:w-[740px] h-[520px] opacity-90">
        <svg
          viewBox="0 0 720 540"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          className="w-full h-full"
        >
          <defs>
            <radialGradient id="globeGlow" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#46cf65" stopOpacity="0.22" />
              <stop offset="62%" stopColor="#176d37" stopOpacity="0.08" />
              <stop offset="100%" stopColor="#04130a" stopOpacity="0" />
            </radialGradient>
            <filter id="africaGlow" x="-20%" y="-20%" width="140%" height="140%">
              <feGaussianBlur stdDeviation="2.2" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          </defs>

          {/* Outer atmospheric aura */}
          <circle cx="360" cy="270" r="245" fill="url(#globeGlow)" />

          {/* Subtle wireframe latitude & longitude meridians */}
          <circle
            cx="360"
            cy="270"
            r="236"
            stroke="#2a7441"
            strokeOpacity="0.34"
            strokeWidth="1"
          />
          <ellipse
            cx="360"
            cy="270"
            rx="165"
            ry="236"
            stroke="#26683b"
            strokeOpacity="0.22"
            strokeWidth="0.9"
          />
          <ellipse
            cx="360"
            cy="270"
            rx="88"
            ry="236"
            stroke="#26683b"
            strokeOpacity="0.18"
            strokeWidth="0.9"
          />
          <ellipse
            cx="360"
            cy="270"
            rx="236"
            ry="82"
            stroke="#26683b"
            strokeOpacity="0.2"
            strokeWidth="0.9"
          />
          <ellipse
            cx="360"
            cy="205"
            rx="212"
            ry="58"
            stroke="#26683b"
            strokeOpacity="0.16"
            strokeWidth="0.8"
          />

          {/* Subtle surrounding globe dots */}
          {globeDots.map((d, idx) => (
            <circle
              key={`g-${idx}`}
              cx={d.x}
              cy={d.y}
              r="1.35"
              fill="#47b067"
              fillOpacity={d.op}
            />
          ))}

          {/* Dotted Africa Continent in lime green */}
          <g filter="url(#africaGlow)">
            {africaDots.map((d, idx) => (
              <circle
                key={`a-${idx}`}
                cx={d.x}
                cy={d.y}
                r={d.bright ? 2.2 : 1.75}
                fill={d.bright ? '#a8ff44' : '#7ae633'}
                fillOpacity={d.bright ? 0.95 : 0.72}
                className={d.bright && idx % 5 === 0 ? 'dsp-node-pulse' : undefined}
                style={
                  d.bright && idx % 5 === 0 ? { animationDelay: d.delay } : undefined
                }
              />
            ))}
          </g>

          {/* Restrained programmatic signal arcs across key African hubs */}
          <path
            d="M 338 228 Q 395 190 442 254"
            stroke="#a2ff3e"
            strokeOpacity="0.35"
            strokeWidth="1.2"
            strokeDasharray="3 4"
          />
          <path
            d="M 338 228 Q 375 305 408 368"
            stroke="#7be33b"
            strokeOpacity="0.28"
            strokeWidth="1.1"
            strokeDasharray="3 4"
          />
        </svg>
      </div>

      {/* Smooth illuminated horizon arc separating hero from partner strip */}
      <svg
        viewBox="0 0 1440 160"
        preserveAspectRatio="none"
        className="absolute bottom-[250px] md:bottom-[235px] left-0 w-full h-[120px] opacity-85"
      >
        <defs>
          <linearGradient id="horizonStroke" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#1b5930" stopOpacity="0" />
            <stop offset="32%" stopColor="#3fa85a" stopOpacity="0.55" />
            <stop offset="68%" stopColor="#65d46e" stopOpacity="0.7" />
            <stop offset="100%" stopColor="#1b5930" stopOpacity="0" />
          </linearGradient>
          <linearGradient id="horizonGlowFill" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="#268746" stopOpacity="0.22" />
            <stop offset="100%" stopColor="#031009" stopOpacity="0" />
          </linearGradient>
        </defs>
        <path
          d="M 0 118 Q 540 20 1440 88 L 1440 160 L 0 160 Z"
          fill="url(#horizonGlowFill)"
        />
        <path
          d="M 0 118 Q 540 20 1440 88"
          stroke="url(#horizonStroke)"
          strokeWidth="1.5"
          fill="none"
        />
      </svg>
    </div>
  );
};
