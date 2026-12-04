import React, { useRef } from 'react';
import type { Player } from '@/types/database.types';
import { monogram } from '../../../live';

/**
 * A photo on flaps: the picture is cut into horizontal slats that turn over one after another,
 * top to bottom, like a board panel landing. Keyed by the player, so a new player turns it over
 * again. Closed: blank slats with their seams. Reduced motion: a 120 ms fade.
 */
export const Louvre: React.FC<{
  player: Player | null | undefined;
  open: boolean;
  reduced: boolean;
  slats?: number;
  /** ms between slats. */
  step?: number;
  /** ms before the first slat. */
  delay?: number;
  className?: string;
  style?: React.CSSProperties;
}> = ({ player, open, reduced, slats = 8, step = 55, delay = 0, className = '', style }) => {
  const src = player?.photo_url ?? null;
  const n = Math.max(2, slats);
  // The previous player stays under the slats while the new one turns over them.
  const seen = useRef<{ cur: Player | null | undefined; prev: Player | null | undefined }>({ cur: player, prev: null });
  if (seen.current.cur?.id !== player?.id) seen.current = { cur: player, prev: seen.current.cur };
  const under = open && !reduced ? seen.current.prev?.photo_url ?? null : null;
  return (
    <div className={`sfr-louvre ${className}`} style={style} data-open={open ? '' : undefined} data-reduced={reduced ? '' : undefined} aria-hidden>
      {under && <img className="sfr-louvre-under" src={under} alt="" draggable={false} />}
      {open && (
        <div className="sfr-louvre-in" key={player?.id ?? 'none'}>
          {Array.from({ length: n }, (_, i) => (
            <div
              key={i}
              className="sfr-slat"
              style={{ top: `${(i * 100) / n}%`, height: `${100 / n}%`, animationDelay: `${delay + i * step}ms` } as React.CSSProperties}
            >
              <div className="sfr-slat-img" style={{ top: `${-i * 100}%`, height: `${n * 100}%` }}>
                {src ? <img src={src} alt="" draggable={false} /> : <span className="sfr-louvre-mono">{monogram(player?.full_name ?? '?')}</span>}
              </div>
            </div>
          ))}
        </div>
      )}
      <div className="sfr-louvre-seams" style={{ '--n': n } as React.CSSProperties} />
    </div>
  );
};
