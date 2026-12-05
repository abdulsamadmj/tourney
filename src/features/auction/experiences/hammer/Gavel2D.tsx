import React, { useEffect, useRef } from 'react';
import { GavelDirector, T, impactAt, shakeAt, squashAt, tapTime, type GavelClipKind } from './choreo';
import { stageNow } from '../../live/stageClock';

export interface GavelCue {
  /** Event id (a new id starts a new clip). */
  id: string;
  kind: GavelClipKind;
  /** Clip start (stageNow() ms). */
  t0: number;
  /** Fixed time inside the clip (`?hmt=`), or null. */
  frozen?: number | null;
}

/**
 * The 2D gavel: an inline SVG gavel and sound block in profile (mahogany and brass flat fills),
 * rotated with `transform` on the same angles and timings as the 3D one, including the
 * hit-stop. Used by the fallback backdrop, short layouts and compact (console) overlays.
 */
export const Gavel2D: React.FC<{
  cue: GavelCue | null;
  tension?: boolean;
  reduced: boolean;
  className?: string;
  style?: React.CSSProperties;
}> = ({ cue, tension = false, reduced, className, style }) => {
  const dir = useRef<GavelDirector>(null as unknown as GavelDirector);
  if (!dir.current) dir.current = new GavelDirector();
  const gRef = useRef<SVGGElement>(null);
  const blockRef = useRef<SVGGElement>(null);
  const flashRef = useRef<SVGEllipseElement>(null);
  const rootRef = useRef<SVGSVGElement>(null);
  const raf = useRef(0);
  const cueRef = useRef<GavelCue | null>(null);

  const paint = () => {
    const d = dir.current;
    const now = stageNow();
    const a = d.angle(now);
    // Lying on the table at rest (butt down, head tilted onto the block); picked up for the strike.
    const py = 102 - 40 * d.lift(now);
    gRef.current?.setAttribute('transform', `translate(0 ${(py - 62).toFixed(2)}) rotate(${a.toFixed(2)} 186 62)`);
    const c = cueRef.current;
    const t = c ? (c.frozen ?? now - c.t0) : -1;
    const tap = c ? tapTime(c.kind) : null;
    let sq = 1;
    let flash = 0;
    let sx = 0;
    let sy = 0;
    if (c && tap != null && !reduced && c.kind === 'sold') {
      sq = c.kind === 'sold' ? squashAt(t, tap, 0.9, 50) : squashAt(t, tap, 0.95);
      if (c.kind === 'sold') {
        flash = impactAt(t, 220);
        [sx, sy] = shakeAt(t);
      } else flash = t >= tap && t < tap + 140 ? 0.6 * (1 - (t - tap) / 140) : 0;
    }
    blockRef.current?.setAttribute('transform', `translate(0 106) scale(1 ${sq.toFixed(3)}) translate(0 -106)`);
    if (flashRef.current) flashRef.current.style.opacity = String(flash);
    if (rootRef.current) rootRef.current.style.transform = sx || sy ? `translate(${(sx * 260).toFixed(1)}px, ${(sy * 260).toFixed(1)}px)` : '';
    return d.moving(now) || (c != null && c.frozen == null && t < T.soldDone && t >= 0 && c.kind === 'sold');
  };

  const loop = () => {
    cancelAnimationFrame(raf.current);
    const step = () => {
      if (paint()) raf.current = requestAnimationFrame(step);
    };
    step();
  };

  useEffect(() => {
    dir.current.reduced = reduced;
    loop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reduced]);

  useEffect(() => {
    const now = stageNow();
    dir.current.setTension(tension, now);
    loop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tension]);

  useEffect(() => {
    const prev = cueRef.current;
    cueRef.current = cue;
    const now = stageNow();
    // Bids never move the gavel (the club paddles do); only the sale and the Passed lowering.
    if (cue && cue.id !== prev?.id && (cue.kind === 'sold' || cue.kind === 'unsold')) dir.current.start(cue.kind, now, cue.t0, cue.frozen ?? null);
    else if (!cue && prev && (prev.kind === 'sold' || prev.kind === 'unsold')) dir.current.start('settle', now);
    loop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cue?.id]);

  useEffect(() => () => cancelAnimationFrame(raf.current), []);

  return (
    <svg ref={rootRef} viewBox="0 0 200 120" className={className} style={style} aria-hidden="true" overflow="visible">
      <ellipse ref={flashRef} cx="56" cy="104" rx="52" ry="9" fill="var(--hm-plate)" style={{ opacity: 0 }} />
      <g ref={blockRef}>
        <rect x="14" y="98" width="84" height="12" rx="3" fill="var(--hm-mahogany)" />
        <rect x="14" y="98" width="84" height="3" rx="1.5" fill="var(--hm-wood-hi)" />
      </g>
      <g ref={gRef}>
        {/* handle: pivot at the butt (186, 62) */}
        <path d="M70 58.5 L176 59.5 Q186 59 190 57 L190 67 Q186 65 176 64.5 L70 65.5 Z" fill="var(--hm-mahogany)" />
        <rect x="120" y="57.5" width="4" height="9" rx="2" fill="var(--hm-wood-hi)" />
        <rect x="140" y="57.8" width="4" height="8.4" rx="2" fill="var(--hm-wood-hi)" />
        <rect x="160" y="58" width="4" height="8" rx="2" fill="var(--hm-wood-hi)" />
        {/* head: barrel standing on its face (bottom at y = 98) */}
        <path d="M40 30 H72 L76 34 V94 L72 98 H40 L36 94 V34 Z" fill="var(--hm-mahogany)" />
        <rect x="40" y="33" width="5" height="62" fill="var(--hm-wood-hi)" />
        <rect x="36" y="42" width="40" height="4" fill="var(--accent)" />
        <rect x="36" y="82" width="40" height="4" fill="var(--accent)" />
      </g>
    </svg>
  );
};

export default Gavel2D;
