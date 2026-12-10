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

/**
 * A team's colours for the big match moments, where the colour fills the screen: its most vivid
 * colour leads (FC Coma's blue, not its near-white second), the other is the accent. The stage's
 * usual pick (paintOf) prefers what reads on a dark stage, which turns teams with a pale second
 * colour into white and grey floods. A team with no vivid colour (black and white) keeps paintOf.
 */
export function matchPaint(team: { primary_color?: string | null; secondary_color?: string | null } | null | undefined, darkInk: string): TeamPaint {
  const base = paintOf(team as Parameters<typeof paintOf>[0], darkInk);
  const a = team?.primary_color ?? null;
  const b = team?.secondary_color ?? null;
  const [lead, other] = chroma(b) > chroma(a) + 0.15 ? [b, a] : [a, b];
  if (!lead || chroma(lead) < 0.25) return base;
  // A pale or missing accent (white, cream): a lighter shade of the lead, so rings, outlines and
  // confetti stay in the team's hue instead of white.
  const second = other && other !== lead && chroma(other) >= 0.2 ? other : mixHex(lead, '#ffffff', 0.45);
  return { fill: lead, second, ink: readableInk(lead, darkInk) };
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
