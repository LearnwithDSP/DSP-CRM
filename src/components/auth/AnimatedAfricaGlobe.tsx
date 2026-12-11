import React, { useEffect, useRef } from 'react';

interface GlobePoint {
  lat: number;
  lon: number;
  isAfrica: boolean;
  seed: number;
}

/**
 * Lightweight 2D-canvas 3D-projected dotted digital globe anchored to the bottom-left
 * of the DSP SMART Sign-Up page. Renders:
 * - Slow horizontal sphere rotation keeping Africa visually prominent
 * - Progressive lime-green wave illumination & soft node pulses across Africa
 * - Tilted orbital network arcs with travelling glowing particles & intersection pulses
 * - Automatic static rendering when prefers-reduced-motion is enabled
 */
export const AnimatedAfricaGlobe: React.FC = () => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    // Geographic bounding test for Africa silhouette (lat in [-35, 37], lon in [-18, 52])
    const isPointInAfrica = (latDeg: number, lonDeg: number): boolean => {
      // North & West bulge (Morocco / Algeria / Senegal / Egypt)
      if (latDeg >= 12 && latDeg <= 36.5) {
        const minLon = latDeg > 22 ? -17 : -17.5;
        const maxLon = latDeg > 31 ? 33 : 39;
        if (lonDeg >= minLon && lonDeg <= maxLon) {
          // Mediterranean Tunisia/Libya indent
          if (latDeg > 32 && lonDeg > 11 && lonDeg < 23) return false;
          return true;
        }
      }
      // Horn of Africa (Ethiopia / Somalia)
      if (latDeg >= 1 && latDeg < 12.5) {
        const maxLon = 51.5 - (12.5 - latDeg) * 0.4;
        if (lonDeg >= -16 && lonDeg <= maxLon) {
          // Gulf of Guinea coastal indentation
          if (latDeg < 5.5 && lonDeg < 9) return false;
          return true;
        }
      }
      // Central & Southern Africa taper (DRC -> Angola/Tanzania -> South Africa)
      if (latDeg >= -35 && latDeg < 1) {
        const t = (1 - latDeg) / 36; // 0 at equator, 1 at Cape Town
        const minLon = 9.5 + t * 8.5;
        const maxLon = 41 - t * 14.5;
        if (lonDeg >= minLon && lonDeg <= maxLon) return true;
      }
      // Madagascar
      if (latDeg >= -25.5 && latDeg <= -12 && lonDeg >= 43.5 && lonDeg <= 50) {
        return true;
      }
      return false;
    };

    // Build spherical dot lattice
    const points: GlobePoint[] = [];
    for (let lat = -80; lat <= 80; lat += 4) {
      const cosLat = Math.cos((lat * Math.PI) / 180);
      const lonStep = Math.max(4, Math.round(4.4 / Math.max(0.28, cosLat)));
      for (let lon = -180; lon < 180; lon += lonStep) {
        const isAf = isPointInAfrica(lat, lon);
        const seed = Math.abs(Math.sin(lat * 17.31 + lon * 43.17) * 43758.5453) % 1;
        // Thin non-Africa ocean dots slightly for airy technology feel
        if (isAf || seed > 0.36) {
          points.push({
            lat: (lat * Math.PI) / 180,
            lon: (lon * Math.PI) / 180,
            isAfrica: isAf,
            seed,
          });
        }
      }
    }

    // Denser lime-green outline & interior fill points for crisp Africa continent recognition
    for (let lat = -35; lat <= 37; lat += 2.2) {
      for (let lon = -18; lon <= 52; lon += 2.2) {
        if (isPointInAfrica(lat, lon)) {
          const seed = Math.abs(Math.sin(lat * 31.7 + lon * 19.4) * 9182.13) % 1;
          points.push({
            lat: (lat * Math.PI) / 180,
            lon: (lon * Math.PI) / 180,
            isAfrica: true,
            seed,
          });
        }
      }
    }

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const rect = canvas.getBoundingClientRect();
      canvas.width = Math.max(1, Math.floor(rect.width * dpr));
      canvas.height = Math.max(1, Math.floor(rect.height * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    resize();
    window.addEventListener('resize', resize);

    let rafId = 0;
    const startTime = performance.now();

    const drawFrame = (now: number) => {
      const rect = canvas.getBoundingClientRect();
      const w = rect.width;
      const h = rect.height;
      if (w === 0 || h === 0) return;

      const tSec = prefersReduced ? 0 : (now - startTime) / 1000;

      ctx.clearRect(0, 0, w, h);

      // Center sphere low-left so ~65% rises above bottom edge matching graphic
      const cx = w * 0.44;
      const cy = h * 0.72;
      const radius = Math.min(w * 0.42, h * 0.64);

      // Subtle outer radial glow
      const glowPulse = 0.22 + 0.05 * Math.sin(tSec * 1.1);
      const outerGrad = ctx.createRadialGradient(cx, cy, radius * 0.35, cx, cy, radius * 1.28);
      outerGrad.addColorStop(0, `rgba(48, 178, 86, ${glowPulse})`);
      outerGrad.addColorStop(0.6, 'rgba(20, 96, 48, 0.14)');
      outerGrad.addColorStop(1, 'rgba(2, 13, 7, 0)');
      ctx.fillStyle = outerGrad;
      ctx.beginPath();
      ctx.arc(cx, cy, radius * 1.28, 0, Math.PI * 2);
      ctx.fill();

      // Subtle dark glass sphere backdrop & rim
      const sphereGrad = ctx.createRadialGradient(
        cx - radius * 0.25,
        cy - radius * 0.3,
        radius * 0.1,
        cx,
        cy,
        radius
      );
      sphereGrad.addColorStop(0, 'rgba(18, 84, 43, 0.34)');
      sphereGrad.addColorStop(0.75, 'rgba(6, 36, 19, 0.28)');
      sphereGrad.addColorStop(1, 'rgba(3, 18, 10, 0.05)');
      ctx.fillStyle = sphereGrad;
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = 'rgba(116, 224, 92, 0.28)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.stroke();

      // Smooth continuous horizontal rotation around center longitude (-18° puts Africa front-and-center)
      // Gentle slow rotation cycle that keeps Africa prominent (continuous drift or subtle slow 360° with initial Africa face)
      const rotLon = -0.32 + tSec * 0.055;
      const tiltLat = 0.14; // slight forward tilt
      const sinTilt = Math.sin(tiltLat);
      const cosTilt = Math.cos(tiltLat);

      // Project & depth-sort dots cleanly
      const projected: {
        x: number;
        y: number;
        z: number;
        isAfrica: boolean;
        seed: number;
        lat: number;
      }[] = [];

      for (let i = 0; i < points.length; i++) {
        const p = points[i];
        const lon = p.lon + rotLon;
        const cosLat = Math.cos(p.lat);
        const x0 = cosLat * Math.sin(lon);
        const y0 = Math.sin(p.lat);
        const z0 = cosLat * Math.cos(lon);

        // Apply slight X-axis tilt
        const y1 = y0 * cosTilt - z0 * sinTilt;
        const z1 = y0 * sinTilt + z0 * cosTilt;

        if (z1 < -0.35) continue; // skip far-side dots for clean visual legibility

        projected.push({
          x: cx + x0 * radius,
          y: cy - y1 * radius,
          z: z1,
          isAfrica: p.isAfrica,
          seed: p.seed,
          lat: p.lat,
        });
      }

      projected.sort((a, b) => a.z - b.z);

      // Wave sweep across Africa
      const wavePhase = (tSec * 0.9) % (Math.PI * 2);

      for (let i = 0; i < projected.length; i++) {
        const pt = projected[i];
        const frontFactor = Math.max(0, Math.min(1, (pt.z + 0.2) / 1.2));

        if (pt.isAfrica) {
          const wave = 0.5 + 0.5 * Math.sin(pt.lat * 4.5 - wavePhase + pt.seed * 1.6);
          const pulse = pt.seed > 0.88 ? 0.5 + 0.5 * Math.sin(tSec * 2.8 + pt.seed * 20) : 0;
          const alpha = (0.28 + frontFactor * 0.7) * (0.72 + wave * 0.28);
          const dotRadius = (1.35 + frontFactor * 0.85) + pulse * 0.65;

          ctx.fillStyle = `rgba(168, 255, 62, ${alpha.toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, dotRadius, 0, Math.PI * 2);
          ctx.fill();
        } else {
          const alpha = 0.08 + frontFactor * 0.34;
          ctx.fillStyle = `rgba(80, 186, 114, ${alpha.toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, 1.05 + frontFactor * 0.45, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // Draw tilted digital network orbital rings + travelling glowing particles
      const drawOrbit = (
        rxScale: number,
        ryScale: number,
        angle: number,
        speed: number,
        phaseOffset: number,
        strokeAlpha: number
      ) => {
        const rx = radius * rxScale;
        const ry = radius * ryScale;

        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(angle);

        // Orbital ellipse
        ctx.strokeStyle = `rgba(148, 245, 72, ${strokeAlpha})`;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
        ctx.stroke();

        // Travelling particle
        const pAngle = tSec * speed + phaseOffset;
        const px = Math.cos(pAngle) * rx;
        const py = Math.sin(pAngle) * ry;

        // Soft glowing halo around travelling particle
        const pGlow = ctx.createRadialGradient(px, py, 0, px, py, 12);
        pGlow.addColorStop(0, 'rgba(205, 255, 118, 0.95)');
        pGlow.addColorStop(0.4, 'rgba(159, 246, 58, 0.42)');
        pGlow.addColorStop(1, 'rgba(159, 246, 58, 0)');
        ctx.fillStyle = pGlow;
        ctx.beginPath();
        ctx.arc(px, py, 12, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = '#e6ffb8';
        ctx.beginPath();
        ctx.arc(px, py, 2.6, 0, Math.PI * 2);
        ctx.fill();

        ctx.restore();
      };

      drawOrbit(1.22, 0.42, -0.28, 0.42, 0.4, 0.24);
      drawOrbit(1.14, 0.56, 0.34, -0.32, 2.3, 0.19);
      drawOrbit(1.32, 0.32, -0.06, 0.26, 4.1, 0.14);

      // Selected network intersection pulse nodes around outer sphere arc
      const nodes = [
        { ox: -0.95, oy: -0.18, phase: 0 },
        { ox: 0.72, oy: -0.68, phase: 1.7 },
        { ox: 0.52, oy: -0.88, phase: 3.1 },
      ];
      nodes.forEach((n) => {
        const nx = cx + n.ox * radius;
        const ny = cy + n.oy * radius;
        const pulse = 0.55 + 0.45 * Math.sin(tSec * 2.2 + n.phase);
        const halo = ctx.createRadialGradient(nx, ny, 0, nx, ny, 14 * pulse + 4);
        halo.addColorStop(0, `rgba(182, 255, 88, ${(0.85 * pulse).toFixed(2)})`);
        halo.addColorStop(0.45, `rgba(120, 235, 68, ${(0.32 * pulse).toFixed(2)})`);
        halo.addColorStop(1, 'rgba(120, 235, 68, 0)');
        ctx.fillStyle = halo;
        ctx.beginPath();
        ctx.arc(nx, ny, 16, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = '#e7ffbe';
        ctx.beginPath();
        ctx.arc(nx, ny, 2.5, 0, Math.PI * 2);
        ctx.fill();
      });

      if (!prefersReduced) {
        rafId = requestAnimationFrame(drawFrame);
      }
    };

    if (prefersReduced) {
      drawFrame(startTime);
    } else {
      rafId = requestAnimationFrame(drawFrame);
    }

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
    };
  }, []);

  return (
    <div
      className="pointer-events-none select-none absolute bottom-0 left-0 w-full lg:w-[58%] h-[340px] sm:h-[410px] lg:h-[460px] overflow-hidden"
      aria-hidden="true"
    >
      <canvas ref={canvasRef} className="w-full h-full block" />
    </div>
  );
};
