/**
 * Tiny shared store between the Hammer Stage (and its lazy 3D scene) and the overlays, which the
 * host mounts in a different React tree. Also the shared event clock and the debug URL params.
 */
import { useSyncExternalStore } from 'react';

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type StageLayout = 'desk' | 'portrait' | 'short';

export interface HammerBusState {
  /** 'off' until the Stage mounts; 'loading' while the 3D chunk loads; 'ready' when it has drawn. */
  scene: 'off' | 'loading' | 'ready' | 'failed';
  layout: StageLayout;
  /** Player card rect in viewport px at rest (the DOM photo uses the same rect). */
  card: Rect | null;
  /** Player card rect in the SOLD reveal shot (3D only). */
  revealCard: Rect | null;
  /** The 3D photo texture failed for this player id: show the DOM photo instead. */
  photoFailed: string | null;
}

let state: HammerBusState = { scene: 'off', layout: 'desk', card: null, revealCard: null, photoFailed: null };
const subs = new Set<() => void>();

const sameRect = (a: Rect | null, b: Rect | null) =>
  a === b || (!!a && !!b && Math.abs(a.x - b.x) < 0.5 && Math.abs(a.y - b.y) < 0.5 && Math.abs(a.w - b.w) < 0.5 && Math.abs(a.h - b.h) < 0.5);

export const hammerBus = {
  get: () => state,
  set(patch: Partial<HammerBusState>) {
    let changed = false;
    for (const k of Object.keys(patch) as (keyof HammerBusState)[]) {
      const v = patch[k];
      const cur = state[k];
      const same = k === 'card' || k === 'revealCard' ? sameRect(cur as Rect | null, v as Rect | null) : cur === v;
      if (!same) changed = true;
    }
    if (!changed) return;
    state = { ...state, ...patch };
    subs.forEach(f => f());
  },
  subscribe(f: () => void) {
    subs.add(f);
    return () => {
      subs.delete(f);
    };
  },
};

export function useHammerBus(): HammerBusState {
  return useSyncExternalStore(hammerBus.subscribe, hammerBus.get, hammerBus.get);
}

/* ------------------------------------------------------------------------------------------
   Event clock: Stage, scene and overlays agree on t = 0 for each event.
   ------------------------------------------------------------------------------------------ */

const starts = new Map<string, number>();

/**
 * Start time (Date.now() ms) of an event as shown on screen. The event's own detection time when
 * it is fresh (that is when the host scheduled its sound), else the moment it was first shown
 * (e.g. a nomination that waited behind a ceremony).
 */
export function startOf(ev: { id: string; at: number }): number {
  let s = starts.get(ev.id);
  if (s == null) {
    const now = Date.now();
    s = now - ev.at < 250 ? ev.at : now;
    starts.set(ev.id, s);
    if (starts.size > 64) {
      const first = starts.keys().next().value;
      if (first) starts.delete(first);
    }
  }
  return s;
}

/* ------------------------------------------------------------------------------------------
   URL params
   ------------------------------------------------------------------------------------------ */

function param(name: string): string | null {
  try {
    return new URLSearchParams(window.location.search).get(name);
  } catch {
    return null;
  }
}

/** `?hmt=<ms>` freezes the sold timeline at that time (screenshots). */
const URL_HMT: number | null = (() => {
  const v = param('hmt');
  if (v == null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
})();

/**
 * Freeze time for a sold event starting now: `?hmt=<ms>`, or `window.__hmt` (set by capture
 * scripts between sales). Read once per sale.
 */
export function frozenT(): number | null {
  const w = typeof window !== 'undefined' ? (window as unknown as { __hmt?: unknown }).__hmt : undefined;
  if (typeof w === 'number' && Number.isFinite(w)) return w;
  return URL_HMT;
}

/** `?hammer3d=0` forces the 2D fallback. */
export const FORCE_2D = param('hammer3d') === '0';

/** `?hmperf=0` disables the frame-rate degrade (slow software GL in headless capture). */
export const PERF_GUARD = param('hmperf') !== '0';

let webgl: boolean | null = null;
export function hasWebGL(): boolean {
  if (webgl != null) return webgl;
  try {
    const c = document.createElement('canvas');
    webgl = !!c.getContext('webgl2');
  } catch {
    webgl = false;
  }
  return webgl;
}

/** Session-wide: the scene degraded to the fallback (low frame rate or lost context). */
let sessionFallback = false;
export const fallbackForSession = () => sessionFallback;
export function setFallbackForSession() {
  sessionFallback = true;
  hammerBus.set({ scene: 'failed' });
}
