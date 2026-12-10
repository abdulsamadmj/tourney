import React from 'react';
import { paintOf, rand, type TeamPaint } from '@/features/auction/rounds/shared';
import { readableInk } from '@/features/auction/live/teamIdentity';

/** How colourful a #rrggbb colour is (0 grey / white / black .. 1 pure hue). */
export function chroma(hex: string | null | undefined): number {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex ?? '');
  if (!m) return 0;
  const n = parseInt(m[1], 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return (Math.max(r, g, b) - Math.min(r, g, b)) / 255;
}

/** #rrggbb -> HSL (h 0..360, s and l 0..1), null for anything else. */
function hsl(hex: string | null | undefined): { h: number; s: number; l: number } | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex ?? '');
  if (!m) return null;
  const n = parseInt(m[1], 16);
  const [r, g, b] = [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (!d) return { h: 0, s: 0, l };
  const s = d / (1 - Math.abs(2 * l - 1));
  const h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: h * 60, s, l };
}

function hslHex(h: number, s: number, l: number): string {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return `#${[r, g, b].map(v => Math.round((v + m) * 255).toString(16).padStart(2, '0')).join('')}`;
}

/** A team colour that can fill the screen: a real hue, not white / cream / grey. */
const hasHue = (c: { s: number; l: number } | null) => !!c && c.s >= 0.25 && c.l <= 0.88 && c.l >= 0.04;

/** The colour as it fills the screen: a very dark one (navy, maroon) lifted so its hue shows. */
function lifted(hex: string): string {
  const c = hsl(hex)!;
  return c.l >= 0.28 ? hex : hslHex(c.h, Math.max(0.55, c.s), 0.38);
}

/**
 * A team's colours for the big match moments, where the colour fills the screen: its MAIN colour
 * leads (FC Barca's navy, lifted to a clear blue; FC Coma's blue), unless the main colour has no hue
 * (white, cream, grey: then the second colour leads). The other is the accent; a pale or missing
 * accent becomes a lighter shade of the lead. The stage's usual pick (paintOf) prefers what reads on
 * a dark stage, which turned teams with a pale colour into white and grey floods. A team with no
 * hue at all (black and white) keeps paintOf.
 */
export function matchPaint(team: { primary_color?: string | null; secondary_color?: string | null } | null | undefined, darkInk: string): TeamPaint {
  const base = paintOf(team as Parameters<typeof paintOf>[0], darkInk);
  const a = team?.primary_color ?? null;
  const b = team?.secondary_color ?? null;
  const [lead, other] = hasHue(hsl(a)) ? [a, b] : hasHue(hsl(b)) ? [b, a] : [null, null];
  if (!lead) return base;
  const fill = lifted(lead);
  const second = other && other !== lead && hasHue(hsl(other)) ? lifted(other) : mixHex(fill, '#ffffff', 0.45);
  return { fill, second, ink: readableInk(fill, darkInk) };
}

/** `a` mixed toward `b` by `t` (0..1), #rrggbb. */
export function mixHex(a: string, b: string, t: number): string {
  const p = (h: string) => {
    const n = parseInt(h.replace('#', ''), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  };
  const x = p(a);
  const y = p(b);
  return `#${x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, '0')).join('')}`;
}

/**
 * Broadcast effects of the live match moments (moments.css), shared by every theme: theme tokens and
 * the team's paint only (--rd-team / --rd-team-2 / --rd-dark / --rd-light). All CSS animations, so
 * they cost nothing between moments and freeze cleanly under reduced motion (never rendered then).
 */

/** Three skewed slabs (team fill, team second, stage dark) that sweep across at the impact. */
export const Stinger: React.FC<{ dir?: 'ltr' | 'rtl' }> = ({ dir = 'ltr' }) => (
  <div className="lm-stinger" data-dir={dir} aria-hidden>
    <i />
    <i />
    <i />
  </div>
);

/** Outlined copies of a word that ring outwards from it once it has landed. */
export const Echoes: React.FC<{ text: string; className?: string; count?: number; delay?: number }> = ({ text, className = '', count = 3, delay = 0.25 }) => (
  <div className={`lm-echoes ${className}`} aria-hidden>
    {Array.from({ length: count }, (_, i) => (
      <span key={i} className="lm-echo rd-display" style={{ '--i': i, '--d0': `${delay}s` } as React.CSSProperties}>
        {text}
      </span>
    ))}
  </div>
);

/** Falling paper in the given colours (the team's, a winner's). */
export const Confetti: React.FC<{ colors: string[]; count?: number; delay?: number }> = ({ colors, count = 70, delay = 0 }) => (
  <div className="lm-confetti" aria-hidden>
    {Array.from({ length: count }, (_, i) => (
      <i
        key={i}
        style={
          {
            '--x': `${rand(i, 11) * 100}%`,
            '--drift': `${(rand(i, 12) - 0.5) * 24}vw`,
            '--spin': `${(rand(i, 13) > 0.5 ? 1 : -1) * (360 + rand(i, 14) * 720)}deg`,
            '--dur': `${2.6 + rand(i, 15) * 2.2}s`,
            '--delay': `${delay + rand(i, 16) * 0.9}s`,
            '--w': `${0.6 + rand(i, 17) * 0.8}`,
            '--c': colors[i % colors.length],
          } as React.CSSProperties
        }
      />
    ))}
  </div>
);

/** A ring that bursts from the centre (the whistle, the clash of the crests). */
export const Shockwave: React.FC<{ delay?: number; at?: { x: string; y: string } }> = ({ delay = 0, at }) => (
  <div className="lm-shock" aria-hidden style={{ '--delay': `${delay}s`, ...(at ? { left: at.x, top: at.y } : {}) } as React.CSSProperties}>
    <i />
    <i />
  </div>
);

/** Halfway line and centre circle drawing themselves in, faint, behind a whistle moment. */
export const PitchLines: React.FC = () => (
  <svg className="lm-pitch" viewBox="0 0 1600 900" preserveAspectRatio="xMidYMid slice" aria-hidden>
    <line x1="800" y1="-20" x2="800" y2="920" pathLength={1} />
    <circle cx="800" cy="450" r="190" pathLength={1} />
    <circle cx="800" cy="450" r="9" className="lm-pitch-spot" />
  </svg>
);

/** A light sweep across a surface (a card, a crest). */
export const Glint: React.FC<{ delay?: number }> = ({ delay = 0 }) => <i className="lm-glint" aria-hidden style={{ '--delay': `${delay}s` } as React.CSSProperties} />;
