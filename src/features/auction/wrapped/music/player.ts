/**
 * Auction Wrapped music playback (lazy-loaded by useWrappedMusic on the viewer's first tap).
 *
 * - Built-in: the theme's Song (songs.ts) through a look-ahead scheduler (sequencer.ts StepClock)
 *   and a handful of synthesised Web Audio voices; an intro swell (fade in + a low-pass opening up).
 * - Uploaded: the admin's track on an <audio loop> element, through the same fading master.
 *
 * One controller per page: `setActive(on)` fades in / out (and suspends the AudioContext while
 * off, so a paused or muted story costs nothing), `hit()` a soft whoosh on slide changes,
 * `dispose()` fades out and closes. Never used by the PNG export (it stays silent); the video export
 * renders the same voices offline (video/audio.ts).
 */
import { StepClock, eventsAt, stepSeconds, type NoteEvent, type Song } from './sequencer';
import { songFor } from './songs';

export interface MusicController {
  /** Fade in (true) or out and suspend (false). The first `true` must come from a user gesture. */
  setActive(on: boolean): void;
  /** A soft accent for a slide change (built-in music only). */
  hit(): void;
  dispose(): void;
}

export const MASTER = 0.75;
const LOOKAHEAD = 0.12;
const TICK_MS = 25;
const mtof = (m: number) => 440 * Math.pow(2, (m - 69) / 12);

type Ctx = AudioContext;
/** The voices and the master chain also render offline (the video export, video/audio.ts). */
type AnyCtx = BaseAudioContext;

function audioContext(): Ctx | null {
  const AC = typeof window !== 'undefined' ? (window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext) : undefined;
  return AC ? new AC({ latencyHint: 'playback' }) : null;
}

/** Master chain: voices -> bus (low-pass for the swell) -> fader -> compressor -> out, plus a reverb send. */
export function chain(ctx: AnyCtx) {
  const fader = ctx.createGain();
  fader.gain.value = 0;
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -14;
  comp.ratio.value = 3;
  const tone = ctx.createBiquadFilter();
  tone.type = 'lowpass';
  tone.frequency.value = 18000;
  const bus = ctx.createGain();
  bus.connect(tone).connect(fader).connect(comp).connect(ctx.destination);
  // reverb: a generated 1.8 s decaying-noise impulse
  const verb = ctx.createConvolver();
  const len = Math.floor(ctx.sampleRate * 1.8);
  const ir = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const d = ir.getChannelData(c);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3);
  }
  verb.buffer = ir;
  const wet = ctx.createGain();
  wet.gain.value = 0.28;
  verb.connect(wet).connect(bus);
  return { bus, tone, fader, verb };
}

function fade(ctx: Ctx, g: GainNode, to: number, sec: number) {
  const t = ctx.currentTime;
  g.gain.cancelScheduledValues(t);
  g.gain.setValueAtTime(g.gain.value, t);
  g.gain.linearRampToValueAtTime(to, t + sec);
}

/** Fade + suspend / resume, shared by both kinds. */
function activator(ctx: Ctx, fader: GainNode, onFirst: () => void, onOn?: () => void, onOff?: () => void) {
  let on = false;
  let started = false;
  let timer = 0;
  return (next: boolean) => {
    if (next === on) return;
    on = next;
    window.clearTimeout(timer);
    if (on) {
      void ctx.resume().catch(() => undefined);
      if (!started) {
        started = true;
        onFirst();
      } else {
        fade(ctx, fader, MASTER, 0.6);
      }
      onOn?.();
    } else {
      fade(ctx, fader, 0, 0.35);
      timer = window.setTimeout(() => {
        onOff?.();
        void ctx.suspend().catch(() => undefined);
      }, 400);
    }
  };
}

// ---- voices ------------------------------------------------------------------------------------

export function voices(ctx: AnyCtx, out: AudioNode, verb: AudioNode) {
  const noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
  const nd = noiseBuf.getChannelData(0);
  for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;

  const gain = (v = 0) => {
    const g = ctx.createGain();
    g.gain.value = v;
    return g;
  };
  const filter = (type: BiquadFilterType, f: number, q = 0.7) => {
    const b = ctx.createBiquadFilter();
    b.type = type;
    b.frequency.value = f;
    b.Q.value = q;
    return b;
  };
  /** Percussive envelope: peak at t, exponential decay. */
  const perc = (t: number, peak: number, decay: number, send = 0) => {
    const g = gain();
    g.gain.setValueAtTime(Math.max(0.0001, peak), t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + decay);
    g.connect(out);
    if (send) g.connect(gain(send)).connect(verb);
    return g;
  };
  /** Sustained envelope: attack, hold, release. */
  const sus = (t: number, peak: number, a: number, hold: number, r: number, send = 0) => {
    const g = gain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(peak, t + a);
    g.gain.setValueAtTime(peak, t + a + hold);
    g.gain.exponentialRampToValueAtTime(0.0001, t + a + hold + r);
    g.connect(out);
    if (send) {
      const s = gain(send);
      g.connect(s).connect(verb);
    }
    return { g, end: t + a + hold + r + 0.05 };
  };
  const osc = (type: OscillatorType, f: number, t: number, end: number, dest: AudioNode, detune = 0) => {
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f, t);
    o.detune.value = detune;
    o.connect(dest);
    o.start(t);
    o.stop(end);
    return o;
  };
  const noise = (t: number, end: number, dest: AudioNode) => {
    const s = ctx.createBufferSource();
    s.buffer = noiseBuf;
    s.loop = true;
    s.connect(dest);
    s.start(t, Math.random() * 0.5);
    s.stop(end);
  };
  const vibrato = (o: OscillatorNode, t: number, end: number, cents: number, rate = 5.5) => {
    const lfo = ctx.createOscillator();
    lfo.frequency.value = rate;
    const depth = gain(0);
    depth.gain.setValueAtTime(0, t);
    depth.gain.linearRampToValueAtTime(cents, t + 0.3);
    lfo.connect(depth).connect(o.detune);
    lfo.start(t);
    lfo.stop(end);
  };

  return (e: NoteEvent, t: number, stepSec: number) => {
    const v = e.vel;
    const dur = e.steps * stepSec;
    const each = e.notes.length > 1 ? 1 / Math.sqrt(e.notes.length) : 1;
    switch (e.voice) {
      case 'kick':
      case 'tom':
      case 'bigdrum': {
        const [f0, f1, dec] = e.voice === 'kick' ? [150, 45, 0.45] : e.voice === 'tom' ? [130, 72, 0.4] : [95, 46, 0.7];
        const g = perc(t, v * 0.9, dec, e.voice === 'kick' ? 0 : 0.2);
        const o = osc('sine', f0, t, t + dec, g);
        o.frequency.exponentialRampToValueAtTime(f1, t + dec * 0.3);
        if (e.voice === 'bigdrum') {
          const n = perc(t, v * 0.25, 0.12);
          const lp = filter('lowpass', 600);
          lp.connect(n);
          noise(t, t + 0.15, lp);
        }
        break;
      }
      case 'snare': {
        const bp = filter('bandpass', 1800, 0.8);
        bp.connect(perc(t, v * 0.5, 0.18, 0.15));
        noise(t, t + 0.2, bp);
        osc('triangle', 190, t, t + 0.1, perc(t, v * 0.25, 0.09));
        break;
      }
      case 'clap': {
        const g = gain();
        [0, 0.012, 0.024].forEach((d, i) => {
          g.gain.setValueAtTime(v * 0.5, t + d);
          g.gain.exponentialRampToValueAtTime(0.0001, t + d + (i === 2 ? 0.16 : 0.01));
        });
        g.connect(out);
        g.connect(gain(0.2)).connect(verb);
        const bp = filter('bandpass', 1300, 1.2);
        bp.connect(g);
        noise(t, t + 0.22, bp);
        break;
      }
      case 'hat':
      case 'openhat':
      case 'shaker': {
        const hp = filter('highpass', e.voice === 'shaker' ? 5500 : 7500);
        hp.connect(perc(t, v * 0.25, e.voice === 'openhat' ? 0.28 : e.voice === 'shaker' ? 0.07 : 0.045));
        noise(t, t + 0.3, hp);
        break;
      }
      case 'rim':
        osc('triangle', 920, t, t + 0.05, perc(t, v * 0.35, 0.04, 0.2));
        break;
      case 'bass':
      case 'tuba': {
        const lp = filter('lowpass', e.voice === 'bass' ? 900 : 520, e.voice === 'bass' ? 6 : 1);
        if (e.voice === 'bass') lp.frequency.exponentialRampToValueAtTime(220, t + Math.min(0.25, dur));
        const { g, end } = sus(t, v * 0.5, e.voice === 'tuba' ? 0.03 : 0.005, Math.max(0.02, dur * 0.7), 0.08);
        lp.connect(g);
        for (const n of e.notes) osc('sawtooth', mtof(n), t, end, lp);
        break;
      }
      case 'sub': {
        const { g, end } = sus(t, v * 0.6, 0.01, Math.max(0.02, dur * 0.8), 0.12);
        for (const n of e.notes) osc('sine', mtof(n), t, end, g);
        break;
      }
      case 'pad':
      case 'strings': {
        const lp = filter('lowpass', e.voice === 'pad' ? 1400 : 2400);
        const { g, end } = sus(t, v * 0.3 * each, e.voice === 'pad' ? 0.6 : 0.35, Math.max(0.05, dur - 0.4), 1.0, 0.6);
        lp.connect(g);
        for (const n of e.notes) {
          const a = osc('sawtooth', mtof(n), t, end, lp, -8);
          const b = osc('sawtooth', mtof(n), t, end, lp, 8);
          if (e.voice === 'strings') {
            vibrato(a, t, end, 6);
            vibrato(b, t, end, 6, 5.1);
          }
        }
        break;
      }
      case 'brass': {
        const lp = filter('lowpass', 300, 2);
        lp.frequency.setValueAtTime(300, t);
        lp.frequency.exponentialRampToValueAtTime(2400, t + 0.08);
        lp.frequency.exponentialRampToValueAtTime(1300, t + 0.3);
        const { g, end } = sus(t, v * 0.35 * each, 0.04, Math.max(0.03, dur - 0.1), 0.15, 0.3);
        lp.connect(g);
        for (const n of e.notes) osc('sawtooth', mtof(n), t, end, lp, n % 2 ? 5 : -5);
        break;
      }
      case 'stab': {
        const lp = filter('lowpass', 2000);
        lp.connect(perc(t, v * 0.35 * each, 0.22, 0.35));
        for (const n of e.notes) osc('square', mtof(n), t, t + 0.25, lp);
        break;
      }
      case 'pluck':
      case 'arp': {
        const lp = filter('lowpass', e.voice === 'pluck' ? 3200 : 2400, 2);
        lp.frequency.exponentialRampToValueAtTime(600, t + 0.3);
        lp.connect(perc(t, v * 0.32 * each, e.voice === 'pluck' ? 0.35 : 0.18, 0.35));
        for (const n of e.notes) osc(e.voice === 'pluck' ? 'triangle' : 'square', mtof(n), t, t + 0.4, lp);
        break;
      }
      case 'lead':
      case 'chant': {
        const f = e.voice === 'chant' ? filter('bandpass', 950, 1.6) : filter('lowpass', 2600);
        const { g, end } = sus(t, v * (e.voice === 'chant' ? 0.55 : 0.3), 0.04, Math.max(0.05, dur - 0.08), 0.22, 0.45);
        f.connect(g);
        for (const n of e.notes) {
          const a = osc('sawtooth', mtof(n), t, end, f, -6);
          vibrato(a, t, end, e.voice === 'chant' ? 18 : 10, 5);
          if (e.voice === 'chant') osc('square', mtof(n), t, end, f, 6);
        }
        break;
      }
      case 'keys': {
        const ring = Math.max(0.8, dur) + 0.4;
        const g = perc(t, v * 0.3 * each, ring, 0.4);
        for (const n of e.notes) {
          osc('sine', mtof(n), t, t + ring, g);
          osc('sine', mtof(n) * 2, t, t + ring, perc(t, v * 0.05 * each, 0.5));
        }
        break;
      }
      case 'chime':
      case 'marimba': {
        const ring = e.voice === 'chime' ? 2.2 : 0.45;
        for (const n of e.notes) {
          const f = mtof(n);
          osc('sine', f, t, t + ring, perc(t, v * 0.32, ring, e.voice === 'chime' ? 0.7 : 0.25));
          osc('sine', f * (e.voice === 'chime' ? 2.76 : 4), t, t + ring, perc(t, v * 0.1, ring * 0.4));
        }
        break;
      }
    }
  };
}

// ---- controllers -------------------------------------------------------------------------------

/** The theme's built-in loop. Null when Web Audio is unavailable. */
export function createBuiltinMusic(themeId: string, song: Song = songFor(themeId)): MusicController | null {
  const ctx = audioContext();
  if (!ctx) return null;
  const { bus, tone, fader, verb } = chain(ctx);
  const play = voices(ctx, bus, verb);
  const stepSec = stepSeconds(song.bpm);
  let clock: StepClock | null = null;
  let tick = 0;

  const run = () => {
    if (!clock) return;
    for (const { step, time } of clock.due(ctx.currentTime + LOOKAHEAD, ctx.currentTime)) {
      for (const e of eventsAt(song, step)) play(e, time, stepSec);
    }
  };
  const setActive = activator(
    ctx,
    fader,
    () => {
      const t = ctx.currentTime + 0.05;
      clock = new StepClock(song.bpm, song.swing ?? 0, t);
      // intro swell: fade in over the intro, the low-pass opening up
      const swell = Math.max(2, song.introBars * 16 * stepSec);
      fader.gain.setValueAtTime(0, t);
      fader.gain.linearRampToValueAtTime(MASTER, t + Math.min(3, swell));
      tone.frequency.setValueAtTime(350, t);
      tone.frequency.exponentialRampToValueAtTime(18000, t + swell);
    },
    () => {
      window.clearInterval(tick);
      run();
      tick = window.setInterval(run, TICK_MS);
    },
    () => window.clearInterval(tick),
  );

  return {
    setActive,
    hit() {
      if (!clock || ctx.state !== 'running') return;
      const t = ctx.currentTime + 0.01;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.Q.value = 1.4;
      bp.frequency.setValueAtTime(500, t);
      bp.frequency.exponentialRampToValueAtTime(5000, t + 0.35);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.12, t + 0.2);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.45);
      const src = ctx.createBufferSource();
      const buf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 0.5), ctx.sampleRate);
      const d = buf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      src.buffer = buf;
      src.connect(bp).connect(g).connect(bus);
      src.start(t);
    },
    dispose() {
      window.clearInterval(tick);
      fade(ctx, fader, 0, 0.3);
      window.setTimeout(() => void ctx.close().catch(() => undefined), 400);
    },
  };
}

/** The admin's uploaded track, looped. Null when it cannot play here. */
export function createTrackMusic(url: string): MusicController | null {
  if (typeof Audio === 'undefined') return null;
  const el = new Audio();
  el.loop = true;
  el.preload = 'auto';
  el.src = url;
  const ctx = audioContext();
  let sameOrigin = false;
  try {
    sameOrigin = new URL(url, window.location.href).origin === window.location.origin;
  } catch {
    sameOrigin = false;
  }
  if (ctx && sameOrigin) {
    // Through Web Audio: gain fades work everywhere (iOS ignores element.volume).
    const fader = ctx.createGain();
    fader.gain.value = 0;
    ctx.createMediaElementSource(el).connect(fader).connect(ctx.destination);
    const setActive = activator(
      ctx,
      fader,
      () => fade(ctx, fader, MASTER, 1.5),
      () => void el.play().catch(() => undefined),
      () => el.pause(),
    );
    return {
      setActive,
      hit() {},
      dispose() {
        fade(ctx, fader, 0, 0.3);
        window.setTimeout(() => {
          el.pause();
          el.removeAttribute('src');
          void ctx.close().catch(() => undefined);
        }, 400);
      },
    };
  }
  // Cross-origin without CORS: element volume fades.
  void ctx?.close().catch(() => undefined);
  let raf = 0;
  const ramp = (to: number, sec: number, done?: () => void) => {
    cancelAnimationFrame(raf);
    const from = el.volume;
    const t0 = performance.now();
    const step = () => {
      const k = Math.min(1, (performance.now() - t0) / (sec * 1000));
      el.volume = from + (to - from) * k;
      if (k < 1) raf = requestAnimationFrame(step);
      else done?.();
    };
    raf = requestAnimationFrame(step);
  };
  el.volume = 0;
  let on = false;
  return {
    setActive(next) {
      if (next === on) return;
      on = next;
      if (on) {
        void el.play().catch(() => undefined);
        ramp(MASTER, 1);
      } else ramp(0, 0.35, () => !on && el.pause());
    },
    hit() {},
    dispose() {
      ramp(0, 0.3, () => {
        el.pause();
        el.removeAttribute('src');
      });
    },
  };
}
