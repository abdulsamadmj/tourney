/**
 * Which voice speaks a line (pure, unit-tested): the neural voice when it is ready and audio is
 * unlocked, else the browser fallback voice, or silence when the fallback is switched off.
 */
import type { LineKind } from './narrator';

/** Neural voice state as the engine sees it. */
export type NeuralState = 'off' | 'not-loaded' | 'loading' | 'ready' | 'error' | 'unsupported';
export type Route = 'neural' | 'browser' | 'silent';

export interface RouteInput {
  neural: NeuralState;
  /** The shared AudioContext is running (a gesture has unlocked it). */
  audioOk: boolean;
  /** Browser (Web Speech) fallback allowed. */
  fallback: boolean;
}

/** Route a line; `reason` says why the neural voice isn't used (null when it is). */
export function routeLine(o: RouteInput): { route: Route; reason: string | null } {
  if (o.neural === 'ready' && o.audioOk) return { route: 'neural', reason: null };
  const reason = o.neural === 'ready' ? 'audio-locked' : o.neural === 'off' ? 'neural-off' : o.neural;
  return { route: o.fallback ? 'browser' : 'silent', reason };
}

/**
 * A neural clip wasn't rendered in time (700ms bid / countdown, 1.5s nominate / sold): bids are
 * skipped; others use a rendered short form if there is one, else the browser voice, or are
 * skipped when the fallback is off.
 */
export function onClipLate(kind: LineKind, o: { altReady: boolean; fallback: boolean }): 'alt' | 'browser' | 'skip' {
  // Bids and color lines (storyline callouts) are never late: skipped.
  if (kind === 'bid' || kind === 'color') return 'skip';
  if (o.altReady) return 'alt';
  return o.fallback ? 'browser' : 'skip';
}

/** The neural render failed. */
export function onClipFailed(o: { fallback: boolean }): 'browser' | 'skip' {
  return o.fallback ? 'browser' : 'skip';
}

export interface StatusInput {
  /** Neural voice wanted (pref). */
  neural: boolean;
  /** Narrator on in this context. */
  on: boolean;
  fallback: boolean;
  status: { state: 'loading' | 'ready' | 'error'; progress: number; device: 'webgpu' | 'wasm' | null; weak: boolean; error: string | null } | null;
  /** The browser can run the neural voice (Worker + Web Audio). */
  neuralSupported?: boolean;
}

/**
 * Popover / tooltip status: "Neural · Kokoro · WebGPU", "Narrator voice loading… 42%",
 * "Browser voice (fallback: …)", or, with the fallback off, why the narrator is silent.
 */
export function narratorStatusLabel(s: StatusInput): string {
  const ns = s.status;
  if (s.neural && ns?.state === 'ready') {
    const dev = ns.device === 'webgpu' ? 'WebGPU' : 'WASM';
    return ns.weak ? `Neural · Kokoro · ${dev} (slow device: bids by price)` : `Neural · Kokoro · ${dev}`;
  }
  if (s.neural && ns?.state === 'loading') {
    const pct = Math.round(ns.progress * 100);
    return s.fallback ? `Narrator voice loading… ${pct}% (browser voice meanwhile)` : `Waiting for neural voice… ${pct}%`;
  }
  if (!s.fallback) {
    if (s.neuralSupported === false) return 'Silent: this browser can’t run the neural voice';
    if (!s.neural) return 'Silent: neural voice off and fallback off';
    if (ns?.state === 'error') return `Silent: neural voice failed${ns.error ? ` (${ns.error.slice(0, 60)})` : ''}`;
    return s.on ? 'Waiting for neural voice' : 'Silent until the narrator is on';
  }
  if (!s.neural) return 'Browser voice';
  if (ns?.state === 'error') return 'Browser voice (fallback: neural failed)';
  return s.on ? 'Browser voice (neural starts when on)' : 'Browser voice';
}
