/**
 * Matchday Press sound pack: a print room. A ticket-stamp thunk on every bid, a page turn on
 * nominate, a pencil tick in the last five seconds. On a sale (synced to SoldCeremony): the
 * sticker press at 450ms, a real rubber-stamp SLAM on the SOLD stamp frame (900ms), the receipt
 * rattle and a brass Ta-Da fanfare as the price prints, and a small crowd cheer. Ends by ~2.95s.
 * Recordings are CC0 (public/assets/sfx/matchday-press/CREDITS.md); the rest is synthesised.
 */
import { mtof, noise, sample, tone, type BidSfxCtx, type SfxPack } from '@/lib/sfx';

const BASE = (import.meta.env.BASE_URL || '/').replace(/\/?$/, '/');
export const PRESS_SAMPLES = {
  /** Rubber stamp on paper (I.fekry, Freesound 470710, CC0). Main contact ~0.13s in. */
  stamp: `${BASE}assets/sfx/matchday-press/stamp.mp3`,
  /** Brass "ta-da" fanfare (Qvantor, Freesound 878609, CC0). */
  fanfare: `${BASE}assets/sfx/matchday-press/fanfare.mp3`,
  /** Small crowd applause and cheer (Nox_Sound, Freesound 752709, CC0). */
  cheer: `${BASE}assets/sfx/matchday-press/cheer.mp3`,
};

/** Ticket stamp: a felt-padded thunk with a short paper slap on top. */
function thunk(gain = 1, at = 0, pitch = 110) {
  tone({ at, f: pitch, to: pitch * 0.55, glide: 0.06, type: 'sine', gain: 0.6 * gain, a: 0.001, d: 0.09, r: 0.04 });
  noise({ at, gain: 0.34 * gain, a: 0.0008, d: 0.035, r: 0.02, filter: { type: 'lowpass', f: 900 }, rate: 0.7 });
  noise({ at: at + 0.004, gain: 0.16 * gain, a: 0.0005, d: 0.012, r: 0.008, filter: { type: 'bandpass', f: 2600, q: 1.2 } });
}

/** Rubber stamp slam: heavy body, wooden handle knock, ink-pad smack. */
function slam(at = 0) {
  tone({ at, f: 92, to: 44, glide: 0.12, type: 'sine', gain: 0.95, a: 0.001, d: 0.22, r: 0.1 });
  noise({ at, gain: 0.55, a: 0.0006, d: 0.07, r: 0.04, filter: { type: 'lowpass', f: 700, to: 180 }, rate: 0.6 });
  noise({ at: at + 0.003, gain: 0.28, a: 0.0005, d: 0.02, r: 0.012, filter: { type: 'bandpass', f: 1900, q: 1.4 } });
  tone({ at: at + 0.002, f: 420, to: 300, glide: 0.03, type: 'triangle', gain: 0.12, a: 0.001, d: 0.05, r: 0.03 });
}

/** Receipt printer: a run of tiny dot-matrix clicks with a paper hiss under it. */
function rattle(at = 0, n = 14, step = 0.022) {
  for (let i = 0; i < n; i++) {
    noise({ at: at + i * step + (i % 3) * 0.002, gain: 0.09, a: 0.0004, d: 0.006, r: 0.004, filter: { type: 'bandpass', f: 3800 + (i % 4) * 300, q: 3 }, pan: 0.25 });
  }
  noise({ at, gain: 0.035, a: 0.02, d: n * step, s: 0.4, r: 0.05, filter: { type: 'highpass', f: 4500 }, pan: 0.25 });
}

/** Page turn: a swept paper swish ending in a soft flap. */
function pageTurn(at = 0) {
  noise({ at, gain: 0.16, a: 0.05, d: 0.18, r: 0.06, filter: { type: 'bandpass', f: 900, to: 4200, q: 0.8 }, pan: -0.3 });
  noise({ at: at + 0.06, gain: 0.08, a: 0.03, d: 0.14, r: 0.05, filter: { type: 'highpass', f: 3000, to: 7000 }, pan: 0.2 });
  noise({ at: at + 0.22, gain: 0.18, a: 0.002, d: 0.04, r: 0.03, filter: { type: 'lowpass', f: 1200 }, rate: 0.7 });
}

/** Pencil tick on paper. */
function pencil(gain = 1, at = 0, f = 5200) {
  noise({ at, gain: 0.22 * gain, a: 0.0004, d: 0.01, r: 0.006, filter: { type: 'bandpass', f, q: 4 } });
  noise({ at: at + 0.004, gain: 0.06 * gain, a: 0.002, d: 0.02, r: 0.01, filter: { type: 'highpass', f: 6500 } });
}

export const matchdayPressSfx: Partial<SfxPack> = {
  bid({ amount, burst, isFirst }: BidSfxCtx) {
    thunk(burst >= 3 ? 0.65 : 1, 0, 100 + Math.min(40, amount / 25));
    if (isFirst) pencil(0.7, 0.08, 4400);
  },

  burst(n: number) {
    thunk(0.55, 0, 120 + Math.min(40, n * 6));
  },

  outbid() {
    pencil(0.9, 0, 4200);
    pencil(0.9, 0.09, 3600);
  },

  nominate() {
    pageTurn();
  },

  sold() {
    // Sticker pressed into the album (450ms).
    thunk(0.55, 0.45, 120);
    // SOLD stamp frame at 900ms: the recording's main contact lands ~0.13s after its start,
    // so start it at 0.82 (hit ≈ 0.95s), with a synth sub under it for weight.
    sample(PRESS_SAMPLES.stamp, { at: 0.82, gain: 1, verb: 0.15 });
    tone({ at: 0.95, f: 90, to: 46, glide: 0.1, type: 'sine', gain: 0.5, a: 0.001, d: 0.18, r: 0.08 });
    // The price prints (1100ms): receipt rattle + brass fanfare + the room.
    rattle(1.08, 10);
    sample(PRESS_SAMPLES.fanfare, { at: 1.0, gain: 0.75, verb: 0.2 });
    sample(PRESS_SAMPLES.cheer, { at: 1.0, gain: 0.5, verb: 0.1 });
  },

  unsold() {
    slam(0.08);
    tone({ at: 0.12, f: mtof(52), type: 'triangle', gain: 0.08, a: 0.01, d: 0.4, r: 0.2, verb: 0.2 });
  },

  tick(secondsLeft: number) {
    pencil(secondsLeft <= 3 ? 1 : 0.7, 0, secondsLeft <= 3 ? 6000 : 5200);
  },

  timerEnd() {
    thunk(0.7, 0, 80);
  },

  pause() {
    pageTurn();
  },

  resume() {
    pencil(0.8);
  },

  uiTap() {
    pencil(0.5);
  },
};
