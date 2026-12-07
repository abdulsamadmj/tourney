/**
 * Web Audio SFX engine (singleton). No audio files: every sound is synthesised (see synth.ts).
 *
 * - The AudioContext is created lazily and unlocked on the first user gesture
 *   (pointerdown / keydown / touchend), resuming it if the browser left it suspended.
 * - Graph: voices → dry bus ─┬─────────────→ compressor → master gain → destination
 *                            └→ reverb send → feedback-delay "room" ┘
 * - Preference `{ on, volume }` persists in localStorage `tinker_sfx`; `?sfx=0` forces it off
 *   for the page load. Sound defaults ON (it can only start after a gesture anyway).
 */
import { DEFAULT_SFX_PREF, parseSfxPref, serializeSfxPref, sfxUrlOverride, SFX_STORAGE_KEY, type SfxPref } from './prefs';

export interface SfxOut {
  ctx: AudioContext;
  /** Dry voice bus (into the compressor). */
  dry: AudioNode;
  /** Reverb send (feedback-delay room), mixed back into the compressor. */
  verb: AudioNode;
  /** Shared 2s white-noise buffer. */
  noise: AudioBuffer;
}

export interface SfxSnapshot {
  on: boolean;
  volume: number;
  /** AudioContext exists and is running (a gesture has unlocked it). */
  unlocked: boolean;
  /** Web Audio exists in this browser. */
  available: boolean;
  /** `?sfx=` forced the on/off state for this page load. */
  forced: boolean;
}

type AudioCtor = typeof AudioContext;

function audioCtor(): AudioCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { AudioContext?: AudioCtor; webkitAudioContext?: AudioCtor };
  return w.AudioContext ?? w.webkitAudioContext ?? null;
}

function readPref(): SfxPref {
  try {
    return parseSfxPref(window.localStorage.getItem(SFX_STORAGE_KEY));
  } catch {
    return { ...DEFAULT_SFX_PREF };
  }
}

function writePref(p: SfxPref) {
  try {
    window.localStorage.setItem(SFX_STORAGE_KEY, serializeSfxPref(p));
  } catch {
    // storage unavailable (private mode, blocked): keep the in-memory value
  }
}

/**
 * The SFX graph on any context (the live AudioContext, or an OfflineAudioContext to render a
 * score to a file): voices → dry bus ─┬──────────────→ compressor → master gain → destination,
 * and a reverb send through a convolution-free room into the same compressor.
 */
export function createSfxGraph(ctx: BaseAudioContext, masterGain: number): { master: GainNode; dry: GainNode; verb: GainNode; noise: AudioBuffer } {
  const master = ctx.createGain();
  master.gain.value = masterGain;
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -16;
  comp.knee.value = 10;
  comp.ratio.value = 5;
  comp.attack.value = 0.003;
  comp.release.value = 0.18;
  comp.connect(master);
  master.connect(ctx.destination);

  const dry = ctx.createGain();
  dry.gain.value = 0.9;
  dry.connect(comp);

  // Convolution-free room: pre-delay → 4 parallel damped feedback combs → allpass diffusion.
  const send = ctx.createGain();
  send.gain.value = 1;
  const pre = ctx.createDelay(0.1);
  pre.delayTime.value = 0.012;
  send.connect(pre);
  const sum = ctx.createGain();
  sum.gain.value = 0.22;
  const combs = [0.0297, 0.0371, 0.0411, 0.0437];
  combs.forEach((t, i) => {
    const d = ctx.createDelay(0.2);
    d.delayTime.value = t;
    const damp = ctx.createBiquadFilter();
    damp.type = 'lowpass';
    damp.frequency.value = 3400 - i * 300;
    const fb = ctx.createGain();
    fb.gain.value = 0.72;
    pre.connect(d);
    d.connect(damp);
    damp.connect(fb);
    fb.connect(d);
    damp.connect(sum);
  });
  const ap1 = ctx.createBiquadFilter();
  ap1.type = 'allpass';
  ap1.frequency.value = 900;
  const ap2 = ctx.createBiquadFilter();
  ap2.type = 'allpass';
  ap2.frequency.value = 2600;
  const hp = ctx.createBiquadFilter();
  hp.type = 'highpass';
  hp.frequency.value = 220;
  sum.connect(ap1);
  ap1.connect(ap2);
  ap2.connect(hp);
  hp.connect(comp);

  const len = Math.floor(ctx.sampleRate * 2);
  const noise = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = noise.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
  return { master, dry, verb: send, noise };
}

/** Perceptual volume curve (0..1 preference → gain). */
export const sfxGainFor = (v: number) => Math.pow(Math.min(1, Math.max(0, v)), 1.6);


const GESTURES = ['pointerdown', 'keydown', 'touchend', 'mousedown'] as const;
const MAX_VOICES = 56;

class SfxEngine {
  private ctx: AudioContext | null = null;
  private out: SfxOut | null = null;
  private master: GainNode | null = null;
  private pref: SfxPref = { ...DEFAULT_SFX_PREF };
  private forced = false;
  private listeners = new Set<() => void>();
  private snap: SfxSnapshot = { on: true, volume: DEFAULT_SFX_PREF.volume, unlocked: false, available: false, forced: false };
  private installed = false;
  private voices = 0;
  /** Total voices started (debug / tests: `window.__tinkerSfx.voicesPlayed` in dev). */
  voicesPlayed = 0;
  /** Sources started or scheduled and not yet ended (so a skipped ceremony can be silenced). */
  private live = new Set<{ src: AudioScheduledSourceNode; amp: GainNode }>();
  /** ms timestamp of the first unlocking gesture (so the click that unlocked audio on the toggle doesn't also mute). */
  unlockedAt = 0;
  /** Held (the replay paused): the context is suspended, so sounds in flight stop and carry on from the same sample. */
  private held = false;

  constructor() {
    if (typeof window === 'undefined') return;
    this.pref = readPref();
    const o = sfxUrlOverride(window.location?.search);
    if (o !== null) {
      this.pref = { ...this.pref, on: o };
      this.forced = true;
    }
    this.refresh();
  }

  /** Install the one-time gesture listeners (idempotent). Called by the React hooks. */
  install() {
    if (this.installed || typeof window === 'undefined' || !audioCtor()) return;
    this.installed = true;
    const onGesture = () => {
      this.unlock();
      if (this.ctx && this.ctx.state === 'running') {
        GESTURES.forEach(g => window.removeEventListener(g, onGesture, true));
      }
    };
    GESTURES.forEach(g => window.addEventListener(g, onGesture, { capture: true, passive: true }));
    // Some browsers suspend the context when the tab is hidden; resume on return (needs no gesture once unlocked).
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && this.ctx && this.ctx.state !== 'running' && this.unlockedAt && !this.held) {
        void this.ctx.resume().catch(() => undefined).then(() => this.refresh());
      }
    });
    window.addEventListener('storage', e => {
      if (e.key !== SFX_STORAGE_KEY || this.forced) return;
      this.pref = parseSfxPref(e.newValue);
      this.applyVolume();
      this.refresh();
    });
  }

  /** Create / resume the AudioContext. Must run inside a user gesture to succeed. */
  unlock() {
    const Ctor = audioCtor();
    if (!Ctor) return;
    try {
      if (!this.ctx) this.build(new Ctor({ latencyHint: 'interactive' }));
      const ctx = this.ctx!;
      if (this.held && this.unlockedAt) return; // stays suspended until release (hold(false))
      if (!this.unlockedAt) this.unlockedAt = Date.now();
      if (ctx.state !== 'running') {
        // iOS: playing a silent buffer inside the gesture unlocks output.
        try {
          const b = ctx.createBuffer(1, 1, ctx.sampleRate);
          const s = ctx.createBufferSource();
          s.buffer = b;
          s.connect(ctx.destination);
          s.start(0);
        } catch {
          /* ignore */
        }
        void ctx
          .resume()
          .catch(() => undefined)
          .then(() => {
            // Unlocked inside a gesture while held: back to suspended until released.
            if (this.held) void ctx.suspend().catch(() => undefined);
            this.refresh();
          });
      }
      this.refresh();
    } catch {
      // Autoplay policy or no audio device: stay silent.
    }
  }

  private build(ctx: AudioContext) {
    this.ctx = ctx;
    ctx.onstatechange = () => this.refresh();
    const g = createSfxGraph(ctx, this.pref.on ? sfxGainFor(this.pref.volume) * this.duck : 0);
    this.master = g.master;
    this.out = { ctx, dry: g.dry, verb: g.verb, noise: g.noise };
  }

  private applyVolume(timeConstant = 0.03) {
    if (!this.ctx || !this.master) return;
    const target = this.pref.on ? sfxGainFor(this.pref.volume) * this.duck : 0;
    const now = this.ctx.currentTime;
    this.master.gain.cancelScheduledValues(now);
    this.master.gain.setTargetAtTime(target, now, timeConstant);
  }

  /** Master-volume multiplier for ducking under the narrator (0..1, 1 = normal). */
  private duck = 1;

  /**
   * Duck the whole SFX mix while the auctioneer narrator speaks (e.g. `setDuck(0.45)`), and
   * restore it with `setDuck(1)`. Smooth ramp; never persisted; safe before the first gesture.
   */
  setDuck(factor: number) {
    const f = Math.min(1, Math.max(0, Number.isFinite(factor) ? factor : 1));
    if (f === this.duck) return;
    this.duck = f;
    this.applyVolume(f < 1 ? 0.04 : 0.15);
  }

  /** Output nodes when sound can actually play right now, else null (voices then no-op). */
  output(): SfxOut | null {
    if (!this.out || !this.ctx || !this.pref.on) return null;
    if (this.ctx.state !== 'running') return null;
    if (this.voices >= MAX_VOICES) return null;
    return this.out;
  }

  /**
   * Output nodes for a scheduled score (sound on, context running), ignoring the voice cap: a
   * score schedules its own notes ahead and stops them itself.
   */
  scoreOut(): SfxOut | null {
    if (!this.out || !this.ctx || !this.pref.on) return null;
    if (this.ctx.state !== 'running') return null;
    return this.out;
  }

  /** Voice bookkeeping (cap concurrent voices during bursts). */
  voiceStarted(durationSec: number) {
    this.voices++;
    this.voicesPlayed++;
    window.setTimeout(() => {
      this.voices = Math.max(0, this.voices - 1);
    }, Math.max(50, durationSec * 1000 + 60));
  }

  /** Register a started / scheduled source so `stopAllScheduled()` can cut it. */
  track(src: AudioScheduledSourceNode, amp: GainNode) {
    const entry = { src, amp };
    this.live.add(entry);
    src.addEventListener('ended', () => this.live.delete(entry), { once: true });
  }

  /**
   * Fade out and stop every sound that is playing or scheduled (e.g. a skipped ceremony whose
   * cues were scheduled seconds ahead with `at`). Safe to call any time.
   */
  stopAllScheduled(fadeSec = 0.05) {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    this.live.forEach(({ src, amp }) => {
      try {
        amp.gain.cancelScheduledValues(now);
        amp.gain.setValueAtTime(amp.gain.value, now);
        amp.gain.linearRampToValueAtTime(0, now + fadeSec);
        src.stop(now + fadeSec + 0.01);
      } catch {
        /* already stopped */
      }
    });
    this.live.clear();
  }

  /**
   * Hold (true) or release (false) all sound: the replay pauses. Holding suspends the AudioContext,
   * so a ceremony's fanfare (and anything scheduled ahead with `at`, the narrator's audio too)
   * stops mid-sound and resumes from the same sample on release; nothing new plays while held.
   * Safe before the first gesture (it just remembers).
   */
  hold(on: boolean) {
    if (this.held === on) return;
    this.held = on;
    const ctx = this.ctx;
    if (!ctx || !this.unlockedAt) return this.refresh();
    if (on) void ctx.suspend().catch(() => undefined).then(() => this.refresh());
    else void ctx.resume().catch(() => undefined).then(() => this.refresh());
  }

  /** True while hold(true) is in effect. */
  isHeld(): boolean {
    return this.held;
  }

  /** The AudioContext if one exists (for decoding samples); null before the first gesture. */
  context(): AudioContext | null {
    return this.ctx;
  }

  /** True when a sound would be heard (unlocked, on, tab visible). */
  audible(): boolean {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return false;
    return !!this.output();
  }

  getPref(): SfxPref {
    return { ...this.pref };
  }

  setPref(patch: Partial<SfxPref>) {
    this.pref = { ...this.pref, ...patch, volume: Math.min(1, Math.max(0, patch.volume ?? this.pref.volume)) };
    this.forced = false;
    writePref(this.pref);
    this.applyVolume();
    this.refresh();
  }

  subscribe = (cb: () => void) => {
    this.listeners.add(cb);
    return () => {
      this.listeners.delete(cb);
    };
  };

  getSnapshot = (): SfxSnapshot => this.snap;

  private refresh() {
    const next: SfxSnapshot = {
      on: this.pref.on,
      volume: this.pref.volume,
      // Held (suspended on purpose) still counts as unlocked: no "tap for sound" hint while paused.
      unlocked: !!this.ctx && (this.ctx.state === 'running' || (this.held && this.unlockedAt > 0)),
      available: !!audioCtor(),
      forced: this.forced,
    };
    const s = this.snap;
    if (s.on === next.on && s.volume === next.volume && s.unlocked === next.unlocked && s.available === next.available && s.forced === next.forced) return;
    this.snap = next;
    this.listeners.forEach(l => l());
  }
}

let engine: SfxEngine | null = null;

/** The shared engine (created on first call). */
export function sfxEngine(): SfxEngine {
  if (!engine) {
    engine = new SfxEngine();
    if (import.meta.env?.DEV && typeof window !== 'undefined') (window as unknown as { __tinkerSfx?: SfxEngine }).__tinkerSfx = engine;
  }
  return engine;
}

export type { SfxEngine };
