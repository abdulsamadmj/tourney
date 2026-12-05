import React, { useEffect, useState } from 'react';
import { useWrappedFrameClock } from '../../../wrapped/frameClock';
import { SF_FLAP, SF_INK, rowDoneAt, tileAt } from './board';

/* =============================================================================
   Story flaps. Same look as the live board's tiles (Flap.tsx) but export-safe: the halves,
   the seam and the hinge notches are real elements (no pseudo-elements), and a flip is two
   2D scaleY flaps instead of a 3D rotateX. Every tile's character is a pure function of one
   slide clock, so `still` (t = Infinity) renders the landed board with no flaps at all.
   ============================================================================= */

export const STEP_MS = 55;

/**
 * One slide clock in ms since mount, ticking per drum step until `until`; Infinity when still.
 * While the video export captures a frame, the export's fixed frame time instead (frameClock.ts).
 */
export function useBoardClock(still: boolean, until: number): number {
  const [t, setT] = useState(0);
  const fixed = useWrappedFrameClock(until);
  useEffect(() => {
    if (still || fixed !== null) return;
    const t0 = performance.now();
    const id = window.setInterval(() => {
      const now = performance.now() - t0;
      setT(now);
      if (now > until) window.clearInterval(id);
    }, STEP_MS);
    return () => window.clearInterval(id);
  }, [still, until, fixed]);
  return still ? Infinity : (fixed ?? t);
}

export interface BoardRowProps {
  text: string;
  /** Tile font size, px. */
  size: number;
  /** Slide clock (ms) from useBoardClock. */
  t: number;
  /** Fixed tile count (pads with blank tiles, cuts longer text). */
  length?: number;
  align?: 'left' | 'right' | 'center';
  /** ms after the slide starts before this row's first tile turns. */
  delay?: number;
  stagger?: number;
  steps?: number;
  ink?: string;
  bg?: string;
  weight?: 600 | 700;
  className?: string;
  style?: React.CSSProperties;
  label?: string;
  /** No seam through dark ink on a light team tile (it reads as a strike-through). */
  noSeam?: boolean;
}

/** Layout of text on a fixed grid of tiles. */
export function cells(text: string, length: number, align: 'left' | 'right' | 'center'): string[] {
  const chars = Array.from(text.toUpperCase()).slice(0, length);
  const free = length - chars.length;
  const lead = align === 'right' ? free : align === 'center' ? Math.floor(free / 2) : 0;
  return Array.from({ length }, (_, i) => chars[i - lead] ?? ' ');
}

/** Time a row (with its delay) has fully landed. */
export const boardRowDone = (n: number, delay = 0, stagger = 40, steps = 6) => delay + rowDoneAt(n, stagger, steps, STEP_MS);

export const BoardRow: React.FC<BoardRowProps> = ({
  text,
  size,
  t,
  length,
  align = 'left',
  delay = 0,
  stagger = 40,
  steps = 6,
  ink = SF_INK,
  bg = SF_FLAP,
  weight = 700,
  className = '',
  style,
  label,
  noSeam,
}) => {
  const n = length ?? Array.from(text).length;
  const grid = cells(text, n, align);
  const rt = t - delay;
  return (
    <span className={`sfw-row ${className}`} style={{ fontSize: size, ...style }} role="img" aria-label={label ?? text}>
      {grid.map((target, i) => {
        const cur = tileAt(target, i, rt, stagger, steps, STEP_MS);
        const prev = Number.isFinite(rt) ? tileAt(target, i, rt - STEP_MS, stagger, steps, STEP_MS) : cur;
        const flipping = prev.ch !== cur.ch;
        return (
          <span key={i} className="sfw-tile" style={{ background: bg, color: ink, fontWeight: weight }} aria-hidden="true">
            <span className="sfw-h sfw-t" style={{ background: bg }}>
              <span className="sfw-g">{cur.ch}</span>
            </span>
            <span className="sfw-h sfw-b" style={{ background: bg }}>
              <span className="sfw-g">{flipping ? prev.ch : cur.ch}</span>
            </span>
            {flipping && (
              <>
                <span key={`f${cur.k}`} className="sfw-h sfw-t sfw-fall" style={{ background: bg }}>
                  <span className="sfw-g">{prev.ch}</span>
                </span>
                <span key={`r${cur.k}`} className="sfw-h sfw-b sfw-rise" style={{ background: bg }}>
                  <span className="sfw-g">{cur.ch}</span>
                </span>
              </>
            )}
            {!noSeam && <span className="sfw-seam" />}
            {!noSeam && <span className="sfw-notch" />}
          </span>
        );
      })}
    </span>
  );
};
