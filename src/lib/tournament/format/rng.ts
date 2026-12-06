/**
 * Randomness for the format engine. The engine never calls Math.random: every draw takes an `Rng`.
 * The Worker and the demo store pass `cryptoRng` (fairIndex: Web Crypto + rejection sampling, the
 * same source as the randomiser's fairPick / fairShuffle); tests pass `seededRng` for repeatable runs.
 */
import { fairIndex } from '../../fairRandom';

export interface Rng {
  /** Uniform integer in [0, n), n >= 1. */
  int(n: number): number;
}

export const cryptoRng: Rng = { int: n => fairIndex(n) };

/** 32-bit FNV-1a hash of a string (stable across runtimes). */
export function hash32(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Deterministic generator (mulberry32) for tests and replays; NOT for live draws. */
export function seededRng(seed: number | string): Rng {
  let a = typeof seed === 'number' ? seed >>> 0 : hash32(seed);
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { int: n => Math.floor(next() * n) };
}

export function pick<T>(items: readonly T[], rng: Rng): T {
  if (!items.length) throw new RangeError('pick: empty list');
  return items[rng.int(items.length)];
}

/** Fisher-Yates with the given source. */
export function shuffle<T>(items: readonly T[], rng: Rng): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = rng.int(i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}
