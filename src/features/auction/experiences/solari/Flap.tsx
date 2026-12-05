import React, { createContext, memo, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { BadgeImage, badgeAttrs } from '../../console/TeamBadge';
import type { ResolvedBadge } from '../../live/teamBadge';
import { stagePerfNow } from '../../live/stageClock';

/* =============================================================================
   Split-flap tiles.
   <Flap ch> is one tile: a static top half (next char), a static bottom half (current char),
   and while flipping, a top flap (current char) that falls rotateX(0 -> -90deg) and a bottom
   flap (next char) that rises rotateX(90 -> 0deg), both hinged on the seam.
   A change walks FORWARD on the drum from the character showing to the target, like a real
   Solari drum: digits pass only through the values between old and new (7 -> 8 is one flip),
   letters walk at most `steps` characters. Unchanged tiles never move.
   <FlapRow text length> lays tiles on a fixed grid and staggers columns left to right.
   Timing runs on one shared rAF clock so a cascade of hundreds of tiles batches into one
   React render per frame.
   ============================================================================= */

export const STEP_MS = 45;
export const LAND_MS = 110;
const FAST_STEP = 30;
const FAST_LAND = 80;
const INTERMEDIATES = 6;

const ALPHA = " ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-.:>/+'&";
const DIGITS = ' 0123456789';

// ------------------------------------------------------------------ shared clock
type Job = { at: number; fn: () => void; dead: boolean };
let jobs: Job[] = [];
let raf = 0;
function pump() {
  raf = 0;
  const now = stagePerfNow();
  const due: Job[] = [];
  const keep: Job[] = [];
  for (const j of jobs) {
    if (j.dead) continue;
    (j.at <= now + 4 ? due : keep).push(j);
  }
  jobs = keep;
  for (const j of due) j.fn();
  if (jobs.length && !raf) raf = requestAnimationFrame(pump);
}
/** Run fn after ms on the shared frame clock. Returns a cancel function. */
export function later(ms: number, fn: () => void): () => void {
  const job: Job = { at: stagePerfNow() + ms, fn, dead: false };
  jobs.push(job);
  if (!raf) raf = requestAnimationFrame(pump);
  return () => {
    job.dead = true;
  };
}

// ------------------------------------------------------------------ contexts
/** Reduced motion for every tile below. */
export const ReducedCtx = createContext(false);
/** Board-wide blanking (the sold wave): every FlapRow with a `wave` position flips to blank. */
export const BlankCtx = createContext(false);

// ------------------------------------------------------------------ helpers
const strip = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '');
export const norm = (c: string | undefined) => (c ? c.toUpperCase() : ' ');

/**
 * Forward walk on the drum from `cur` to `target` (exclusive of cur, inclusive of target).
 * Longer than `max` intermediates: the drum "jumps" to `max` characters before the target.
 * Digit tiles use the digit drum, so a number only shows values between old and new.
 */
export function pathFrom(cur: string, target: string, max: number, kind: 'alpha' | 'digits'): string[] {
  if (max <= 0) return [target];
  const useDigits = kind === 'digits' && DIGITS.includes(cur) && DIGITS.includes(target);
  const drum = useDigits ? DIGITS : ALPHA;
  const ti = drum.indexOf(strip(target));
  if (ti < 0) return [target];
  const ci = drum.indexOf(strip(cur));
  const L = drum.length;
  const dist = ci < 0 ? Infinity : (ti - ci + L) % L;
  const n = Math.min(dist - 1, max); // intermediates
  const out: string[] = [];
  for (let k = n; k >= 1; k--) out.push(drum[(ti - k + L * 4) % L]);
  out.push(target);
  return out;
}

// ------------------------------------------------------------------ Flap
export interface FlapProps {
  ch: string;
  /** ms before this tile starts flipping after its target changes (ignored mid-flip: it retargets). */
  delay?: number;
  /** Character the tile shows on mount before flipping to `ch` (default blank: tiles cascade in). */
  from?: string;
  kind?: 'alpha' | 'digits';
  /** Max intermediate characters per change (default 6; digits default 9). 0 = one direct flip. */
  steps?: number;
  /** Faster drum (30ms steps) for the bid slat. */
  fast?: boolean;
  /** Hard cut, no flip. */
  instant?: boolean;
  /** Change to trigger one stray flip (same character), after `strayDelay` ms. */
  stray?: number;
  strayDelay?: number;
  /** CSS colour of the character. */
  ink?: string;
  /** Tile colour. */
  bg?: string;
  /** Tile colour once the tile has landed on a non-blank `ch` (sold row). */
  landedBg?: string;
  landedInk?: string;
  weight?: 5 | 6 | 7;
  className?: string;
}

interface FlapState {
  cur: string;
  next: string | null;
  id: number;
  land: boolean;
  dur: number;
}

export const Flap = memo(function Flap({
  ch,
  delay = 0,
  from,
  kind = 'alpha',
  steps,
  fast,
  instant,
  stray,
  strayDelay = 0,
  ink,
  bg,
  landedBg,
  landedInk,
  weight,
  className,
}: FlapProps) {
  const reduced = useContext(ReducedCtx);
  const target = norm(ch);
  const max = steps ?? (kind === 'digits' ? 9 : INTERMEDIATES);
  const stepMs = fast ? FAST_STEP : STEP_MS;
  const landMs = fast ? FAST_LAND : LAND_MS;
  const initial = reduced || instant ? target : norm(from ?? ' ');
  const [s, setS] = useState<FlapState>({ cur: initial, next: null, id: 0, land: false, dur: stepMs });
  const r = useRef({
    cur: initial,
    target: initial,
    queue: [] as string[],
    busy: false,
    showing: initial,
    cancel: null as null | (() => void),
    pending: null as null | (() => void),
    id: 0,
  });

  const step = () => {
    const st = r.current;
    const nextCh = st.queue.shift();
    if (nextCh === undefined) {
      st.busy = false;
      st.cancel = null;
      setS(p => (p.next === null && p.cur === st.cur ? p : { ...p, cur: st.cur, next: null }));
      return;
    }
    const land = st.queue.length === 0;
    const dur = land ? landMs : stepMs;
    const id = ++st.id;
    const shownCur = st.cur;
    st.showing = nextCh;
    setS({ cur: shownCur, next: nextCh, id, land, dur });
    st.cancel = later(dur, () => {
      st.cur = nextCh;
      step();
    });
  };

  const begin = (t: string, wait: number) => {
    const st = r.current;
    st.target = t;
    if (st.busy) {
      // retarget mid-flip: keep the drum turning forward from what is falling now
      st.queue = pathFrom(st.showing, t, Math.min(3, max), kind);
      if (st.queue.length === 1 && st.queue[0] === st.showing) st.queue = [];
      return;
    }
    st.pending?.();
    st.pending = null;
    if (t === st.cur) return;
    const go = () => {
      st.pending = null;
      if (st.busy || st.target === st.cur) return;
      st.queue = pathFrom(st.cur, st.target, max, kind);
      st.busy = true;
      step();
    };
    if (wait > 0) st.pending = later(wait, go);
    else go();
  };

  useLayoutEffect(() => {
    const st = r.current;
    if (reduced || instant) {
      st.cancel?.();
      st.pending?.();
      st.busy = false;
      st.cur = target;
      st.showing = target;
      st.target = target;
      setS(p => (p.cur === target && p.next === null ? p : { cur: target, next: null, id: p.id + 1, land: false, dur: 0 }));
      return;
    }
    begin(target, delay);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target, reduced, instant]);

  // one stray flip of the same character (idle ambience, sold cascade)
  const strayFirst = useRef(true);
  useEffect(() => {
    if (strayFirst.current) {
      strayFirst.current = false;
      return;
    }
    if (reduced || stray == null) return;
    const run = () => {
      const st = r.current;
      if (st.busy) return;
      st.busy = true;
      const id = ++st.id;
      const c = st.cur;
      setS({ cur: c, next: c, id, land: true, dur: 200 });
      st.cancel = later(200, () => {
        st.busy = false;
        st.cancel = null;
        setS(p => ({ ...p, next: null }));
      });
    };
    if (strayDelay > 0) return later(strayDelay, run);
    run();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stray]);

  useEffect(
    () => () => {
      // also runs on StrictMode's simulated unmount: leave the tile restartable
      const st = r.current;
      st.cancel?.();
      st.pending?.();
      st.cancel = null;
      st.pending = null;
      st.busy = false;
    },
    []
  );

  const landed = s.next === null && s.cur === target && target !== ' ';
  const style: Record<string, string> = {};
  const tileBg = landed && landedBg ? landedBg : bg;
  const tileInk = landed && landedInk ? landedInk : ink;
  if (tileBg) style['--sf-bg'] = tileBg;
  if (tileInk) style['--sf-ink'] = tileInk;
  // no seam through dark ink on a light team tile (reads as a strike-through)
  const noSeam = landed && Boolean(landedInk) && /^#0/i.test(landedInk ?? '') ? '' : undefined;

  if (reduced) {
    return (
      <span className={`sf-tile ${className ?? ''}`} style={style} data-w={weight} data-noseam={noSeam} aria-hidden="true">
        <span className="sf-h sf-t">
          <span key={`t${s.id}`} className="sf-g sf-fade">{s.cur}</span>
        </span>
        <span className="sf-h sf-b">
          <span key={`b${s.id}`} className="sf-g sf-fade">{s.cur}</span>
        </span>
      </span>
    );
  }

  const top = s.next ?? s.cur;
  const anim = { animationDuration: `${s.dur}ms` };
  return (
    <span className={`sf-tile ${className ?? ''}`} style={style} data-w={weight} data-noseam={noSeam} aria-hidden="true">
      <span className="sf-h sf-t">
        <span className="sf-g">{top}</span>
      </span>
      <span className="sf-h sf-b">
        <span className="sf-g">{s.cur}</span>
      </span>
      {s.next !== null && (
        <>
          <span key={`ft${s.id}`} className="sf-h sf-t sf-ft" style={anim}>
            <span className="sf-g">{s.cur}</span>
          </span>
          <span key={`fb${s.id}`} className="sf-h sf-b sf-fb" style={anim} data-land={s.land ? '' : undefined}>
            <span className="sf-g">{s.next}</span>
          </span>
        </>
      )}
    </span>
  );
});

// ------------------------------------------------------------------ FlapRow
export interface FlapRowProps {
  text: string;
  /** Number of tiles (fixed grid). Text longer than this is cut, shorter is padded with blanks. */
  length?: number;
  align?: 'left' | 'right' | 'center';
  /** Base delay before the first column flips. */
  delay?: number;
  /** Column stagger (default 45ms). Negative staggers run right to left. */
  stagger?: number;
  /** Board position (0..1, 0..1) for the sold blank wave; omit to opt out of board blanking. */
  wave?: [number, number];
  from?: string;
  kind?: 'alpha' | 'digits';
  steps?: number;
  fast?: boolean;
  ink?: string;
  bg?: string;
  landedBg?: string;
  landedInk?: string;
  weight?: 5 | 6 | 7;
  /** One stray flip on one column (idle). */
  stray?: { col: number; n: number } | null;
  /** One flip on every blank tile, in a wave: delay + col * step (sold cascade). */
  cascade?: { n: number; delay: number; step: number } | null;
  className?: string;
  style?: React.CSSProperties;
  /** Accessible text (defaults to `text`). */
  label?: string;
}

export function layoutText(text: string, length: number, align: 'left' | 'right' | 'center' = 'left') {
  const chars = Array.from(text.toUpperCase());
  const cut = chars.slice(0, length);
  const free = length - cut.length;
  const lead = align === 'right' ? free : align === 'center' ? Math.floor(free / 2) : 0;
  const out: string[] = [];
  for (let i = 0; i < length; i++) {
    const j = i - lead;
    out.push(j >= 0 && j < cut.length ? cut[j] : ' ');
  }
  return out;
}

export const FlapRow: React.FC<FlapRowProps> = ({
  text,
  length,
  align = 'left',
  delay = 0,
  stagger = STEP_MS,
  wave,
  from,
  kind,
  steps,
  fast,
  ink,
  bg,
  landedBg,
  landedInk,
  weight,
  stray,
  cascade,
  className,
  style,
  label,
}) => {
  const blank = useContext(BlankCtx) && Boolean(wave);
  const n = length ?? Array.from(text).length;
  const cells = layoutText(blank ? '' : text, n, align);
  const fromCells = from != null ? layoutText(from, n, align) : null;
  const wx = wave?.[0] ?? 0;
  const wy = wave?.[1] ?? 0;
  return (
    <span className={`sf-row ${className ?? ''}`} style={style} role="img" aria-label={label ?? text}>
      {cells.map((c, i) => {
        const col = stagger < 0 ? n - 1 - i : i;
        const d = blank ? Math.round((wx * 0.55 + wy * 0.45) * 240 + (i / Math.max(1, n)) * 90) : delay + col * Math.abs(stagger);
        const strayN = stray && stray.col === i ? stray.n : cascade && c === ' ' ? cascade.n : undefined;
        const strayDelay = cascade && c === ' ' ? cascade.delay + i * cascade.step : 0;
        return (
          <Flap
            key={i}
            ch={c}
            delay={d}
            from={fromCells ? fromCells[i] : undefined}
            kind={kind}
            steps={blank ? 0 : steps}
            fast={fast || blank}
            ink={ink}
            bg={bg}
            landedBg={landedBg}
            landedInk={landedInk}
            weight={weight}
            stray={strayN}
            strayDelay={strayDelay}
          />
        );
      })}
    </span>
  );
};

/**
 * Square crest tile: monogram on team primary, seam across the middle. With a club badge
 * (`badge`) the tile turns into a plate holding the badge, the team colour kept as the tile's
 * left stripe (`stripe`, else `edge`, else `fill`) and the flap seam still across the middle.
 */
export const CrestTile: React.FC<{
  label: string;
  fill: string;
  ink: string;
  edge?: string;
  badge?: ResolvedBadge;
  /** Team colour for the stripe on a badge plate (defaults to edge / fill). */
  stripe?: string;
  className?: string;
  style?: React.CSSProperties;
}> = ({ label, fill, ink, edge, badge, stripe, className, style }) =>
  badge?.kind === 'logo' ? (
    <span
      className={`sf-badge-tile relative inline-flex items-center justify-center shrink-0 ${className ?? ''}`}
      style={{ width: '1em', height: '1em', ...style, ['--sf-stripe' as string]: stripe ?? edge ?? fill }}
      aria-hidden="true"
      {...badgeAttrs(badge)}
    >
      <BadgeImage badge={badge} />
    </span>
  ) : (
  <span
    className={`relative inline-flex items-center justify-center shrink-0 font-display font-bold leading-none ${className ?? ''}`}
    style={{
      width: '1em',
      height: '1em',
      background: fill,
      color: ink,
      borderRadius: 2,
      boxShadow: edge ? `inset 0.1em 0 0 ${edge}` : undefined,
      ...style,
    }}
    aria-hidden="true"
  >
    <span style={{ fontSize: '0.5em', letterSpacing: '0.02em', paddingTop: '0.06em' }}>{label}</span>
  </span>
  );

/** Board-style short team name: drop FC/SC/United style suffixes. */
export function boardName(name: string | null | undefined): string {
  const words = (name ?? '').toUpperCase().split(/\s+/).filter(Boolean);
  const kept = words.filter(w => !['FC', 'SC', 'AFC', 'CF', 'UNITED'].includes(w));
  return (kept.length ? kept : words).join(' ');
}

/** Width in em (of the tile font-size) of n tiles. */
export const tilesEm = (n: number, tw = 0.64, tg = 0.07) => n * tw + Math.max(0, n - 1) * tg;

/** Observe an element's content box. */
export function useBox<T extends HTMLElement>(): [React.RefObject<T | null>, { w: number; h: number }] {
  const ref = useRef<T | null>(null);
  const [box, setBox] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => setBox(b => (b.w === el.clientWidth && b.h === el.clientHeight ? b : { w: el.clientWidth, h: el.clientHeight }));
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, box];
}

/** Viewport height unit in px, live. */
export function useVh() {
  const [vh, setVh] = useState(() => (typeof window === 'undefined' ? 10 : window.innerHeight / 100));
  useEffect(() => {
    const on = () => setVh(window.innerHeight / 100);
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  return vh;
}

/**
 * Measured box with a render prop: sizes in px from the box, no container queries
 * (cq units force whole-board relayouts on every flip, too slow on a projector laptop).
 */
export const Fit: React.FC<{
  className?: string;
  style?: React.CSSProperties;
  children: (w: number, h: number, vh: number) => React.ReactNode;
}> = ({ className, style, children }) => {
  const [ref, box] = useBox<HTMLDivElement>();
  const vh = useVh();
  return (
    <div ref={ref} className={className} style={style}>
      {box.w > 0 ? children(box.w, box.h, vh) : null}
    </div>
  );
};

/** Plain silk-screened label (no tiles below flip size). */
export const Silk: React.FC<{ children: React.ReactNode; className?: string; style?: React.CSSProperties }> = ({ children, className, style }) => (
  <span className={`sf-label ${className ?? ''}`} style={style}>
    {children}
  </span>
);
