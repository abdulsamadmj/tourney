/**
 * Haptics: `haptic('bid')` wraps `navigator.vibrate` with feature detection.
 * Vibrates only on touch-first devices that implement the Vibration API (Android browsers);
 * a no-op on iOS Safari (no API) and on desktop (fine pointer), so callers never need to check.
 * Preference persists in localStorage `tinker_haptics` ('0' = off), default on.
 */

export const HAPTIC_PATTERNS = {
  tap: 10,
  bid: 20,
  outbid: [40, 60, 40],
  youLead: [15, 40, 15],
  sold: [60, 40, 120],
  /** Sold to you: stronger. */
  soldWon: [80, 40, 160, 50, 220],
  rejected: [30, 30, 30, 30, 30],
  /** One per second in the last 5s. */
  warning: 8,
  /** Public screen: light pulses. */
  pulse: 12,
  pulseDouble: [14, 70, 14],
} satisfies Record<string, number | number[]>;

export type HapticName = keyof typeof HAPTIC_PATTERNS;
export type HapticPattern = HapticName | number | number[];

export const HAPTICS_STORAGE_KEY = 'tinker_haptics';

interface HapticEnv {
  navigator?: { vibrate?: unknown; maxTouchPoints?: number } | null;
  matchMedia?: ((q: string) => { matches: boolean }) | null;
}

/**
 * Pure feature detection: Vibration API present AND a coarse (touch) primary pointer.
 * Desktop Chrome exposes `navigator.vibrate` but has no motor, so the pointer check excludes it.
 */
export function detectHaptics(env: HapticEnv): boolean {
  const nav = env.navigator;
  if (!nav || typeof nav.vibrate !== 'function') return false;
  try {
    return !!env.matchMedia?.('(pointer: coarse)').matches;
  } catch {
    return false;
  }
}

/** Parse the stored preference: off only for '0' / 'off' / 'false'. */
export function parseHapticsPref(raw: string | null | undefined): boolean {
  if (raw == null) return true;
  const s = raw.trim().toLowerCase();
  return !(s === '0' || s === 'off' || s === 'false');
}

let supported: boolean | null = null;
let enabled: boolean | null = null;
const listeners = new Set<() => void>();

/** True when this device can vibrate (cached). */
export function canVibrate(): boolean {
  if (supported === null) {
    supported =
      typeof window !== 'undefined' &&
      detectHaptics({ navigator: window.navigator as HapticEnv['navigator'], matchMedia: window.matchMedia?.bind(window) });
  }
  return supported;
}

export function hapticsEnabled(): boolean {
  if (enabled === null) {
    try {
      enabled = parseHapticsPref(window.localStorage.getItem(HAPTICS_STORAGE_KEY));
    } catch {
      enabled = true;
    }
  }
  return enabled;
}

export function setHapticsEnabled(on: boolean) {
  enabled = on;
  try {
    window.localStorage.setItem(HAPTICS_STORAGE_KEY, on ? '1' : '0');
  } catch {
    // storage unavailable
  }
  listeners.forEach(l => l());
}

export function subscribeHaptics(cb: () => void) {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

/** Vibrate with a named pattern or raw ms / ms[]. Returns true when a vibration was requested. */
export function haptic(pattern: HapticPattern): boolean {
  if (!canVibrate() || !hapticsEnabled()) return false;
  // Chrome blocks (and logs) vibrate() before the first user activation.
  const ua = (navigator as Navigator & { userActivation?: { hasBeenActive: boolean } }).userActivation;
  if (ua && !ua.hasBeenActive) return false;
  const p = typeof pattern === 'string' ? HAPTIC_PATTERNS[pattern] : pattern;
  try {
    return navigator.vibrate(p as number | number[]);
  } catch {
    return false;
  }
}

/** Test helper: forget cached detection / preference. */
export function resetHapticsCache() {
  supported = null;
  enabled = null;
}
