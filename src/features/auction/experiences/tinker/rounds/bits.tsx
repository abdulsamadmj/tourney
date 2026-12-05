import React from 'react';
import { rand } from '@/features/auction/rounds/shared';

/**
 * Solder spark: short pen strokes (ink, yellow, team) flicking out from the centre of the parent.
 * CSS only (rounds.css .tkr-spark); renders once per mount.
 */
export const Sparks: React.FC<{ count?: number; delay?: number; seed?: number; size?: 'lg' | 'sm' }> = ({ count = 12, delay = 0, seed = 1, size = 'lg' }) => (
  <span className="tkr-sparks" data-size={size} aria-hidden>
    {Array.from({ length: count }, (_, i) => (
      <i
        key={i}
        style={
          {
            '--a': `${(i / count) * 360 + rand(i, seed) * 14}deg`,
            '--r': (0.75 + rand(i, seed + 1) * 0.5).toFixed(2),
            '--d': `${delay + rand(i, seed + 2) * 0.05}s`,
            '--c': i % 3 === 0 ? 'var(--accent)' : i % 3 === 1 ? 'var(--ink)' : 'var(--team, var(--ink))',
          } as React.CSSProperties
        }
      />
    ))}
  </span>
);
