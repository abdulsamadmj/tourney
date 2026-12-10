import React from 'react';
import { rand } from '@/features/auction/rounds/shared';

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
