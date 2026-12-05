import React, { useEffect, useImperativeHandle, useRef } from 'react';
import { animate } from 'motion/react';

export interface GavelHandle {
  /** Lift the head and hold it there (the auctioneer's "going…"). */
  raise(ms?: number, angle?: number): void;
  /** Strike the block so the head lands exactly `inMs` from now; `power` 0..1 scales the swing. */
  strike(inMs: number, power?: number): void;
}

const FALL = [0.55, 0, 1, 0.45] as const;
const SNAP = [0.2, 0.9, 0.2, 1] as const;

/**
 * The saleroom gavel in profile on its sound block (same drawing and colours as the theme's
 * Gavel2D: mahogany head with two brass bands, turned handle). Driven imperatively: `raise` and
 * `strike` (the head always lands on the requested frame, with a squash of the block, a flash and
 * a little bounce). Static in reduced motion.
 */
export const RostrumGavel: React.FC<{
  ref?: React.Ref<GavelHandle>;
  reduced: boolean;
  className?: string;
  style?: React.CSSProperties;
}> = ({ ref, reduced, className = '', style }) => {
  const headRef = useRef<HTMLDivElement>(null);
  const blockRef = useRef<SVGGElement>(null);
  const flashRef = useRef<SVGEllipseElement>(null);
  const token = useRef(0);
  const angle = useRef(0);
  const stops = useRef<(() => void)[]>([]);

  const stopAll = () => {
    stops.current.forEach(s => s());
    stops.current = [];
  };
  const run = (to: number, duration: number, ease: readonly number[], my: number): Promise<void> => {
    const el = headRef.current;
    if (!el || my !== token.current) return Promise.resolve();
    const from = angle.current;
    const c = animate(from, to, {
      duration: Math.max(0.001, duration),
      ease: ease as [number, number, number, number],
      onUpdate: v => {
        angle.current = v;
        el.style.transform = `rotate(${v.toFixed(2)}deg)`;
      },
    });
    stops.current.push(() => c.stop());
    return c.then(() => undefined);
  };

  useImperativeHandle(
    ref,
    () => ({
      raise(ms = 600, to = 30) {
        if (reduced) return;
        stopAll();
        const my = ++token.current;
        void run(to, ms / 1000, SNAP, my);
      },
      strike(inMs, power = 1) {
        if (reduced) return;
        stopAll();
        const my = ++token.current;
        const fall = Math.min(Math.max(inMs, 0), 110);
        const up = Math.max(0, inMs - fall);
        const top = 26 + 18 * power;
        const impact = () => {
          if (my !== token.current) return;
          const b = blockRef.current;
          if (b) {
            const c = animate(b, { scaleY: [0.82, 1.04, 1] }, { duration: 0.22, ease: 'easeOut' });
            stops.current.push(() => c.stop());
          }
          const f = flashRef.current;
          if (f) {
            const c = animate(f, { opacity: [0.9, 0] }, { duration: 0.26, ease: 'easeOut' });
            stops.current.push(() => c.stop());
          }
          void run(5 + 3 * power, 0.07, SNAP, my).then(() => run(0, 0.14, FALL, my));
        };
        const lift = up > 30 ? run(top, (up * 0.82) / 1000, SNAP, my).then(() => run(top + 2, (up * 0.18) / 1000, SNAP, my)) : Promise.resolve();
        void lift.then(() => run(0, fall / 1000, FALL, my)).then(impact);
      },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [reduced]
  );

  useEffect(() => () => stopAll(), []);

  return (
    <div className={`hmr-gavel ${className}`} style={style} aria-hidden="true">
      <svg viewBox="0 0 200 120" className="hmr-gavel-block" overflow="visible">
        <ellipse ref={flashRef} cx="56" cy="99" rx="58" ry="10" fill="var(--hm-plate)" style={{ opacity: 0 }} />
        <g ref={blockRef} style={{ transformBox: 'fill-box', transformOrigin: '50% 100%' }}>
          <rect x="10" y="98" width="92" height="14" rx="3" fill="var(--hm-mahogany)" />
          <rect x="10" y="98" width="92" height="3.5" rx="1.5" fill="var(--hm-wood-hi)" />
          <rect x="10" y="108" width="92" height="2" fill="var(--hm-brass-deep)" />
        </g>
      </svg>
      <div ref={headRef} className="hmr-gavel-head">
        <svg viewBox="0 0 200 120" overflow="visible">
          <path d="M70 58.5 L176 59.5 Q186 59 190 57 L190 67 Q186 65 176 64.5 L70 65.5 Z" fill="var(--hm-mahogany)" />
          <rect x="120" y="57.5" width="4" height="9" rx="2" fill="var(--hm-wood-hi)" />
          <rect x="140" y="57.8" width="4" height="8.4" rx="2" fill="var(--hm-wood-hi)" />
          <rect x="160" y="58" width="4" height="8" rx="2" fill="var(--hm-wood-hi)" />
          <path d="M40 30 H72 L76 34 V94 L72 98 H40 L36 94 V34 Z" fill="var(--hm-mahogany)" />
          <rect x="40" y="33" width="5" height="62" fill="var(--hm-wood-hi)" />
          <rect x="36" y="42" width="40" height="4" fill="var(--accent)" />
          <rect x="36" y="82" width="40" height="4" fill="var(--accent)" />
        </svg>
      </div>
    </div>
  );
};

export default RostrumGavel;
