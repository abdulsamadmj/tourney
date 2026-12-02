/**
 * Floodlit sound pack: a night match heard from the stand. Stadium-PA pings with a big
 * slapback, the heavy "clunk" of a floodlight bank switching, a crowd swell and the referee's
 * whistle on a sale. Synthesised with the shared toolkit (no audio files).
 */
import { fm, mtof, noise, semi, tone } from '@/lib/sfx';
import type { BidSfxCtx, SfxPack } from '@/lib/sfx';

/** ~4 semitones per doubling from 50 tokens, capped. */
function priceNote(amount: number, base = 74): number {
  const steps = Math.log2(Math.max(1, amount) / 50) * 4;
  return base + Math.max(-3, Math.min(14, Math.round(steps)));
}

/** A floodlight contactor closing (or opening): relay click, steel thunk, short room tail. */
function clunk(at = 0, gain = 1) {
  noise({ at, gain: 0.32 * gain, a: 0.0008, d: 0.022, r: 0.015, filter: { type: 'bandpass', f: 2600, q: 1.3 } });
  tone({ at, f: 128, to: 46, glide: 0.09, type: 'sine', gain: 0.62 * gain, a: 0.001, d: 0.17, r: 0.06 });
  noise({ at: at + 0.004, gain: 0.26 * gain, a: 0.001, d: 0.1, r: 0.06, rate: 0.6, filter: { type: 'lowpass', f: 420 }, verb: 0.45 });
}

/** Mains hum of the lamps warming (up) or dying (down). */
function hum(at: number, up: boolean, gain = 1) {
  tone({
    at,
    f: up ? 70 : 100,
    to: up ? 100 : 62,
    glide: 0.5,
    type: 'sawtooth',
    gain: 0.05 * gain,
    a: up ? 0.25 : 0.01,
    d: 0.2,
    s: 0.6,
    hold: 0.15,
    r: up ? 0.35 : 0.4,
    filter: { type: 'lowpass', f: 380 },
  });
}

/** Stadium PA ping: a bright two-operator ding with the slapback of a big open bowl. */
function ping(f: number, gain = 1, echoes = true) {
  fm({ f, ratio: 2, index: 1.5, indexTo: 0.2, gain: 0.11 * gain, a: 0.002, d: 0.42, r: 0.25, verb: 0.55 });
  tone({ f: f / 2, type: 'sine', gain: 0.05 * gain, a: 0.003, d: 0.3, r: 0.2, verb: 0.4 });
  if (echoes) {
    fm({ at: 0.13, f, ratio: 2, index: 1.0, gain: 0.04 * gain, a: 0.002, d: 0.35, r: 0.2, verb: 0.7, pan: 0.35, filter: { type: 'lowpass', f: 2800 } });
    fm({ at: 0.27, f, ratio: 2, index: 0.7, gain: 0.018 * gain, a: 0.002, d: 0.3, r: 0.2, verb: 0.8, pan: -0.3, filter: { type: 'lowpass', f: 2000 } });
  }
}

/** Referee's whistle: a pea-whistle trill around 2.9kHz plus breath. */
function whistle(at: number, len: number, gain = 1) {
  fm({ at, f: 2900, ratio: 0.011, index: 2.6, indexTo: 2.6, type: 'sine', gain: 0.07 * gain, a: 0.012, d: 0.03, s: 0.9, hold: len, r: 0.06, verb: 0.3 });
  noise({ at, gain: 0.03 * gain, a: 0.012, d: 0.03, s: 0.8, hold: len, r: 0.05, filter: { type: 'bandpass', f: 3200, q: 2 } });
}

/** Crowd swell: two broad noise bands rising, holding, falling. */
function roar(at: number, hold: number, gain = 1) {
  noise({ at, gain: 0.2 * gain, a: 0.55, d: 0.3, s: 0.75, hold, r: 1.2, rate: 0.8, filter: { type: 'bandpass', f: 520, to: 900, q: 0.5 }, verb: 0.6, pan: -0.3 });
  noise({ at: at + 0.08, gain: 0.13 * gain, a: 0.6, d: 0.3, s: 0.7, hold, r: 1.1, filter: { type: 'bandpass', f: 1500, to: 2100, q: 0.6 }, verb: 0.6, pan: 0.3 });
}

export const floodlitSfx: Partial<SfxPack> = {
  bid({ amount, burst, isFirst }: BidSfxCtx) {
    const f = mtof(priceNote(amount));
    ping(f, burst >= 3 ? 0.7 : 1, burst < 3);
    if (isFirst) fm({ at: 0.09, f: semi(f, 7), ratio: 2, index: 1.2, gain: 0.05, a: 0.003, d: 0.4, r: 0.25, verb: 0.6 });
  },

  burst(n: number) {
    const f = mtof(79 + Math.min(8, (n - 3) * 2));
    fm({ f, ratio: 2, index: 1.2, gain: 0.07, a: 0.002, d: 0.16, r: 0.1, verb: 0.35 });
  },

  outbid() {
    const f = mtof(76);
    fm({ f, ratio: 2, index: 1.4, gain: 0.08, a: 0.002, d: 0.18, r: 0.1, verb: 0.4 });
    fm({ at: 0.14, f: semi(f, -4), ratio: 2, index: 1.2, gain: 0.08, a: 0.002, d: 0.3, r: 0.18, verb: 0.5 });
  },

  sold({ price }) {
    // Full-time whistle, the crowd rises, the lights swing in (clunk at the beams), boom on the price.
    whistle(0, 0.5);
    roar(0.15, 1.6, Math.min(1.3, 0.8 + price / 1000));
    clunk(0.8, 0.8);
    tone({ at: 1.9, f: 92, to: 41, glide: 0.25, type: 'sine', gain: 0.55, a: 0.002, d: 0.42, r: 0.2 });
    noise({ at: 1.9, gain: 0.22, a: 0.001, d: 0.14, r: 0.08, rate: 0.5, filter: { type: 'lowpass', f: 300 }, verb: 0.5 });
    ping(mtof(priceNote(price, 79)), 0.7);
  },

  unsold() {
    // The crowd sighs; one low PA tone.
    noise({ gain: 0.12, a: 0.25, d: 0.35, s: 0.4, hold: 0.2, r: 0.7, filter: { type: 'bandpass', f: 950, to: 420, q: 0.6 }, verb: 0.55 });
    fm({ at: 0.08, f: mtof(62), to: mtof(60), ratio: 2, index: 0.8, gain: 0.07, a: 0.004, d: 0.6, r: 0.3, verb: 0.5 });
  },

  nominate() {
    // Lights on the walkout: contactor clunk, lamps humming up.
    clunk(0, 1);
    hum(0.04, true, 1);
    clunk(0.62, 0.55);
  },

  tick(secondsLeft: number) {
    const urgent = secondsLeft <= 3;
    tone({ f: urgent ? 1320 : 1050, type: 'sine', gain: urgent ? 0.09 : 0.055, a: 0.002, d: 0.06, r: 0.04, verb: 0.35 });
    noise({ gain: 0.07, a: 0.0008, d: 0.012, r: 0.01, filter: { type: 'highpass', f: 3600 } });
  },

  pause() {
    clunk(0, 0.8);
    hum(0.02, false, 0.9);
  },

  resume() {
    clunk(0, 0.8);
    hum(0.04, true, 0.9);
  },
};

export default floodlitSfx;
