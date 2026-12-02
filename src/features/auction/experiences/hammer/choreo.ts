/**
 * Hammer Price choreography (docs/design/HAMMER_3D.md section 6), shared by the 3D scene, the
 * 2D SVG gavel and the DOM overlays. No three.js in here: this file ships in the main chunk.
 *
 * Every timeline is a list of keyframes sampled at `t` ms after the event started. A new event
 * builds its timeline from the CURRENT value (`from`), so interrupts never snap.
 */

export type Ease = (x: number) => number;

/** CSS-style cubic-bezier(x1, y1, x2, y2) as an easing function. */
export function cubicBezier(x1: number, y1: number, x2: number, y2: number): Ease {
  const cx = 3 * x1;
  const bx = 3 * (x2 - x1) - cx;
  const ax = 1 - cx - bx;
  const cy = 3 * y1;
  const by = 3 * (y2 - y1) - cy;
  const ay = 1 - cy - by;
  const sx = (t: number) => ((ax * t + bx) * t + cx) * t;
  const sy = (t: number) => ((ay * t + by) * t + cy) * t;
  const dx = (t: number) => (3 * ax * t + 2 * bx) * t + cx;
  return (x: number) => {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    let t = x;
    for (let i = 0; i < 6; i++) {
      const e = sx(t) - x;
      const d = dx(t);
      if (Math.abs(e) < 1e-5 || Math.abs(d) < 1e-6) break;
      t -= e / d;
    }
    if (t < 0 || t > 1) {
      // Bisection fallback.
      let lo = 0;
      let hi = 1;
      t = x;
      for (let i = 0; i < 20; i++) {
        const v = sx(t);
        if (v < x) lo = t;
        else hi = t;
        t = (lo + hi) / 2;
      }
    }
    return sy(t);
  };
}

export const ease = {
  linear: (x: number) => x,
  /** --ease-snap */
  snap: cubicBezier(0.2, 0.9, 0.2, 1),
  /** --hm-ease-fall: accelerating, the head gains speed into the block. */
  fall: cubicBezier(0.55, 0, 1, 0.45),
  inOut: cubicBezier(0.65, 0, 0.35, 1),
  out: cubicBezier(0.22, 1, 0.36, 1),
  in: cubicBezier(0.5, 0, 0.75, 0),
};

/** [time ms, value, easing of the segment that ENDS at this key] */
export type Key = readonly [number, number, Ease?];
export type KeyN = readonly [number, readonly number[], Ease?];

export function sample(keys: readonly Key[], t: number): number {
  if (t <= keys[0][0]) return keys[0][1];
  for (let i = 1; i < keys.length; i++) {
    const [t1, v1, e] = keys[i];
    if (t <= t1) {
      const [t0, v0] = keys[i - 1];
      const span = t1 - t0;
      const k = span <= 0 ? 1 : (e ?? ease.linear)((t - t0) / span);
      return v0 + (v1 - v0) * k;
    }
  }
  return keys[keys.length - 1][1];
}

export function sampleN(keys: readonly KeyN[], t: number, out: number[] = []): number[] {
  const n = keys[0][1].length;
  out.length = n;
  if (t <= keys[0][0]) {
    for (let j = 0; j < n; j++) out[j] = keys[0][1][j];
    return out;
  }
  for (let i = 1; i < keys.length; i++) {
    const [t1, v1, e] = keys[i];
    if (t <= t1) {
      const [t0, v0] = keys[i - 1];
      const span = t1 - t0;
      const k = span <= 0 ? 1 : (e ?? ease.linear)((t - t0) / span);
      for (let j = 0; j < n; j++) out[j] = v0[j] + (v1[j] - v0[j]) * k;
      return out;
    }
  }
  const last = keys[keys.length - 1][1];
  for (let j = 0; j < n; j++) out[j] = last[j];
  return out;
}

export const lastKey = (keys: readonly (Key | KeyN)[]) => keys[keys.length - 1][0];

/* ------------------------------------------------------------------------------------------
   Timings (ms after the event)
   ------------------------------------------------------------------------------------------ */

export const T = {
  /** Bid: the bidding club's paddle peaks here; the plaque value swaps on this frame. */
  bidTap: 110,
  /** Burst bid: same, quicker. */
  burstTap: 70,
  bidStrapIn: 110,
  bidStrapOut: 820,
  bidDone: 980,
  burstDone: 600,
  /** Badge tip / rows update. */
  bidBadge: 240,

  soldWind: 450,
  soldHoldEnd: 620,
  soldImpact: 700,
  /** End of the 3-frame hit-stop. */
  soldStopEnd: 750,
  /** Camera strike → reveal (behind the crest scrim). */
  soldReveal: 950,
  /** The big club crest starts its smash onto the screen... */
  crestIn: 880,
  /** ...and lands here (second impact: shake, dust, its own sound). */
  crestHit: 1030,
  /** Hold `SOLD TO` + crest + team, then the crest flies left into the sold page. */
  crestMove: 2300,
  crestMoveEnd: 2750,
  soldSlab: 2400,
  soldStamp: 2600,
  soldPlaque: 2900,
  soldOut: 5100,
  soldDone: 5600,

  unsoldLower: 600,
  unsoldSlide: 1900,
  unsoldDone: 2300,

  nomSlide: 520,
  nomRock: 800,
  nomDone: 1000,

  /** Skip / early unmount: everything back to rest within this. */
  settle: 300,
} as const;

/**
 * Gavel poses (degrees; positive raises the head). The last-5s hover is 14 degrees, not the
 * spec's 55: in the rest shot anything above ~15 degrees hides the head behind the DOM plaque and
 * leader plate. The sold wind-up keeps 78 (the camera moves and the DOM fades for it).
 */
export const POSE = { rest: 0, raised: 14, wind: 78, bidLift: 18, burstLift: 10 } as const;

/* ------------------------------------------------------------------------------------------
   Gavel angle timelines
   ------------------------------------------------------------------------------------------ */

export type GavelClipKind = 'bid' | 'burst' | 'sold' | 'unsold' | 'raise' | 'settle';

export function gavelKeys(kind: GavelClipKind, from: number): Key[] {
  switch (kind) {
    case 'bid': {
      const tap = T.bidTap;
      // Interrupt: a raised head (> 6 degrees) falls straight from where it is (heavier, quicker).
      const heavy = from > 6;
      const peak = heavy ? from + 3 : POSE.bidLift;
      const fall = peak > 30 ? 110 : 70;
      return [
        [0, from],
        [tap - fall, peak, ease.snap],
        [tap, 0, ease.fall],
        [tap + 60, 4, ease.out],
        [tap + 180, 0, ease.inOut],
      ];
    }
    case 'burst': {
      const tap = T.burstTap;
      const peak = Math.max(from, POSE.burstLift);
      return [
        [0, from],
        [tap - 40, peak, ease.snap],
        [tap, 0, ease.fall],
        [tap + 35, 2, ease.out],
        [tap + 120, 0, ease.inOut],
      ];
    }
    case 'sold':
      return [
        [0, from],
        [T.soldWind, POSE.wind, ease.snap],
        [T.soldHoldEnd, POSE.wind],
        // 80ms, accelerating (5 frames at 60fps).
        [T.soldImpact, 0, cubicBezier(0.7, 0, 1, 0.6)],
        // Hit-stop: frozen on contact.
        [T.soldStopEnd, 0],
        [780, 5, ease.out],
        [960, 0, ease.in],
      ];
    case 'unsold':
      return [
        [0, from],
        [T.unsoldLower, 0, ease.inOut],
      ];
    case 'raise':
      return [
        [0, from],
        [600, POSE.raised, ease.snap],
      ];
    // (bid from the hover: `from` > 6, so it falls straight from the hover to the tap)
    case 'settle':
      return [
        [0, from],
        [T.settle, 0, ease.out],
      ];
  }
}

/** Tap time for a clip (block squash, strike light, knock). null = no tap. */
export function tapTime(kind: GavelClipKind): number | null {
  if (kind === 'bid') return T.bidTap;
  if (kind === 'burst') return T.burstTap;
  if (kind === 'sold') return T.soldImpact;
  return null;
}

export interface GavelClip {
  kind: GavelClipKind;
  /** Start time (ms, same clock as `now`). */
  t0: number;
  keys: Key[];
  /** Fixed time (ms after t0) for deterministic screenshots (`?hmt=`). */
  frozen?: number | null;
}

/**
 * Gavel state machine: plays clips and otherwise sits in its base pose (rest, or hovering with a
 * 3Hz tremor in the last 5 seconds). Shared by the 3D gavel and the 2D SVG gavel.
 */
export class GavelDirector {
  clip: GavelClip | null = null;
  tension = false;
  reduced = false;
  /** After a sale the gavel stays down until the next lot (no hover). */
  private last = 0;

  /** Time inside the current clip. */
  local(now: number): number {
    if (!this.clip) return 0;
    return this.clip.frozen != null ? this.clip.frozen : now - this.clip.t0;
  }

  start(kind: GavelClipKind, now: number, t0 = now, frozen: number | null = null) {
    const from = this.angle(now);
    this.clip = { kind, t0, keys: gavelKeys(kind, from), frozen };
  }

  /** Enter / leave the last-5s hover. */
  /**
   * Owner direction: the gavel moves only for the sale (and the soft lowering for Passed). The
   * last-5s state is kept for the camera / light push, but the gavel stays resting.
   */
  setTension(on: boolean, _now: number) {
    void _now;
    this.tension = false;
    void on;
  }

  /** True while a clip is moving (the frame loop must keep running). */
  moving(now: number): boolean {
    if (this.reduced) return false;
    if (this.tension) return true;
    if (!this.clip) return false;
    if (this.clip.frozen != null) return false;
    return this.local(now) <= lastKey(this.clip.keys) + 20;
  }

  angle(now: number): number {
    if (this.reduced) return this.tension ? POSE.raised : POSE.rest;
    const base = this.tension ? POSE.raised + 1.2 * Math.sin((now / 1000) * Math.PI * 2 * 3) : POSE.rest;
    if (!this.clip) return (this.last = base);
    const t = this.local(now);
    const end = lastKey(this.clip.keys);
    if (t <= end) {
      let v = sample(this.clip.keys, t);
      if (this.clip.kind === 'raise') v += 1.2 * Math.sin((now / 1000) * Math.PI * 2 * 3) * Math.min(1, t / 600);
      return (this.last = v);
    }
    if (this.clip.kind === 'raise') return (this.last = base);
    // Clip finished: rest (bids reset the clock, so the hover only resumes via setTension).
    if (this.tension && this.clip.kind !== 'sold' && this.clip.kind !== 'unsold') return (this.last = base);
    return (this.last = POSE.rest);
  }

  get lastAngle() {
    return this.last;
  }
}

/* ------------------------------------------------------------------------------------------
   Shared scalar tracks
   ------------------------------------------------------------------------------------------ */

/** Block squash (scale y) around a tap at `tap` ms. */
export function squashAt(t: number, tap: number, depth: number, hold = 0): number {
  if (t < tap) return 1;
  return sample(
    [
      [tap, 1],
      [tap + 1, depth],
      [tap + hold + 1, depth],
      [tap + hold + 120, 1, ease.out],
    ],
    t
  );
}

/** Sold camera shake (6 frames, decaying, x/y out of phase) starting at 750ms. */
const SHAKE = [0.018, -0.013, 0.009, -0.006, 0.003, 0];
export function shakeAt(t: number): [number, number] {
  const f = Math.floor((t - T.soldStopEnd) / 16.7);
  if (f < 0 || f >= SHAKE.length) return [0, 0];
  const y = f + 1 < SHAKE.length ? SHAKE[f + 1] : 0;
  return [SHAKE[f], -y];
}

/** Sold impact flash / strike-light envelope (0..1): peak on contact, held through the hit-stop. */
export function impactAt(t: number, len = 180): number {
  if (t < T.soldImpact) return 0;
  if (t <= T.soldStopEnd) return 1;
  return Math.max(0, 1 - (t - T.soldStopEnd) / (len - 50));
}
