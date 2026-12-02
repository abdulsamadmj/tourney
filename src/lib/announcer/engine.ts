/**
 * Auctioneer narrator engine (singleton).
 *
 * Voice providers:
 *  - Neural (default): Kokoro-82M running in the browser in a Web Worker (WebGPU fp32, else WASM
 *    q8), loaded lazily (its own chunks) only while the narrator is on, in a visible tab. Clips
 *    play through the sfx AudioContext with an "auction hall" chain. Likely lines are rendered
 *    ahead in idle time (plan.ts); a bid clip not ready within 700ms is skipped (never stale
 *    bids), nominate / sold wait up to 1.5s, then use the browser voice.
 *  - Browser (fallback): Web Speech `speechSynthesis` with the best male English voice
 *    (voices.ts). Used until the model is ready, if it fails, when neural is switched off, and
 *    for bid lines on a weak device (WASM slower than 1.5x realtime).
 *
 * - Chrome only plays audio / speaks after user activation: lines are dropped until the page has
 *   had a gesture (`navigator.userActivation`, or the shared sfx unlock).
 * - Only one tab narrates: the visible one that most recently became visible / focused (tabs
 *   coordinate over a BroadcastChannel). Hidden tabs stay silent and don't load the model.
 * - While a line speaks, the SFX master is ducked to ~45% (`sfxEngine().setDuck`).
 * - Prefs persist in localStorage `tinker_announcer`; `?narrate=0|1` forces on/off for the page load.
 * - Intensity ("Read the room", `?intensity=0|1`): `setIntensity` takes the live heat / level /
 *   hush and sets the delivery (playback rate, part gap, hall presence / room, duck depth, bid
 *   throttle; delivery.ts). Color lines (gap callouts) play only from rendered clips, never late.
 * - Dev (or `?narrlog=1`): `window.__tinkerNarration` collects every line ({ t, at, text, kind, provider, cached,
 *   waitMs, cut?, dropped?, skipped?, level?, heat?, hush?, callout? }); `window.__tinkerAnnouncer` is the engine.
 */
import { sfxEngine } from '@/lib/sfx/engine';
import { Narrator, type LineKind, type SayOptions } from './narrator';
import type { CalloutId, IntensityLevel } from '@/features/auction/live/intensity';
import { browserVoiceFor, deliveryFor, NEUTRAL_DELIVERY, type Delivery, type IntensityInput } from './delivery';
import {
  ANNOUNCER_STORAGE_KEY,
  DEFAULT_ANNOUNCER_PREF,
  fallbackUrlOverride,
  intensityUrlOverride,
  narrateUrlOverride,
  narratorOn,
  parseAnnouncerPref,
  serializeAnnouncerPref,
  type AnnouncerContext,
  type AnnouncerPref,
} from './prefs';
import { pickVoice, rankVoices } from './voices';
import { narratorStatusLabel, onClipFailed, onClipLate, routeLine, type NeuralState } from './policy';
import type { Line } from './script';
import { DEFAULT_KOKORO_VOICE } from './neural/protocol';
import type { KokoroClient, NeuralStatus } from './neural/client';

export interface AnnouncerVoiceInfo {
  name: string;
  lang: string;
}

export type NarratorProvider = 'neural' | 'browser';

export interface AnnouncerSnapshot {
  /** Some voice is available (speechSynthesis or Web Audio for the neural voice). */
  supported: boolean;
  /** Effective on/off for the active context (pref, default, or ?narrate). */
  on: boolean;
  /** `?narrate=` forced the state for this page load. */
  forced: boolean;
  context: AnnouncerContext;
  /** Browser English voices, best first. */
  voices: AnnouncerVoiceInfo[];
  /** Browser voice in use (null = browser default). */
  voice: string | null;
  /** User-chosen browser voice name (null = auto). */
  chosenVoice: string | null;
  rate: number;
  pitch: number;
  volume: number;
  /** The page has had a user gesture (needed before any audio). */
  unlocked: boolean;
  /** Neural voice wanted (pref). */
  neural: boolean;
  /** Kokoro voice id in use. */
  neuralVoice: string;
  /** Neural model status (null = not loaded / not requested). */
  neuralStatus: NeuralStatus | null;
  /** What the next line will use. */
  provider: NarratorProvider | 'silent';
  /** Browser fallback voice allowed (pref or `?narrator-fallback`). */
  fallback: boolean;
  /** `?narrator-fallback=` forced it for this page load. */
  fallbackForced: boolean;
  /** Narration follows the bidding's intensity ("Read the room" pref or `?intensity`). */
  intensity: boolean;
  /** `?intensity=` forced it for this page load. */
  intensityForced: boolean;
  /** Voice lift at peak intensity allowed (pref). */
  pitchLift: boolean;
  /** Human status for the popover / tooltip (also says why the narrator is silent). */
  status: string;
}

export interface NarrationLogEntry {
  /** ms since the log started. */
  t: number;
  /** epoch ms. */
  at: number;
  text: string;
  kind: LineKind;
  /** This line was cut short by a newer one. */
  cut?: boolean;
  /** Not spoken (reason: hidden, off, locked, unsupported, follower). */
  dropped?: string;
  /** Voice used. */
  provider?: NarratorProvider;
  /** Neural clip was already rendered (prefetch hit). */
  cached?: boolean;
  /** ms waited for the neural clip. */
  waitMs?: number;
  /** Neural clip not ready in time: bid line skipped. */
  skipped?: boolean;
  /** Why the browser voice was used. */
  fallback?: string;
  /** Slow device: only the price part was called. */
  partial?: boolean;
  /** Fallback off: not spoken, and why (loading, error, neural-off, neural-slow, audio-locked…). */
  silent?: string;
  /** Intensity when the line started (absent when intensity is off). */
  level?: IntensityLevel;
  heat?: number;
  hush?: boolean;
  /** Storyline callout carried by the line (tail, suffix or color line). */
  callout?: CalloutId;
  /** The callout clip wasn't rendered: the plain line was spoken instead. */
  calloutDropped?: boolean;
  /** Neural playback rate. */
  rate?: number;
}

const GESTURES = ['pointerdown', 'keydown', 'touchend', 'mousedown'] as const;
/** Max wait for a neural clip, by line kind. */
const NEURAL_WAIT_MS: Record<LineKind, number> = { bid: 700, timer: 700, major: 1500, color: 0 };

function readPref(): AnnouncerPref {
  try {
    return parseAnnouncerPref(window.localStorage.getItem(ANNOUNCER_STORAGE_KEY));
  } catch {
    return { ...DEFAULT_ANNOUNCER_PREF };
  }
}

function synth(): SpeechSynthesis | null {
  if (typeof window === 'undefined') return null;
  // Automated/headless browsers (tests, screenshot tools) must never talk out loud: on macOS the
  // browser voice goes through the system speech service, which ignores the browser's audio mute.
  if ((navigator as unknown as { webdriver?: boolean }).webdriver) return null;
  const s = (window as unknown as { speechSynthesis?: SpeechSynthesis }).speechSynthesis;
  return s && typeof (window as unknown as { SpeechSynthesisUtterance?: unknown }).SpeechSynthesisUtterance === 'function' ? s : null;
}

/** Dev builds, or `?narrlog=1` on any build: expose the narration log and the Kokoro client. */
const debugHooks = () => {
  if (import.meta.env?.DEV) return true;
  try {
    return new URLSearchParams(window.location.search).get('narrlog') === '1';
  } catch {
    return false;
  }
};

const canNeural = () =>
  typeof window !== 'undefined' && typeof Worker === 'function' && typeof (window as unknown as { AudioContext?: unknown }).AudioContext === 'function';

class AnnouncerEngine {
  private pref: AnnouncerPref = { ...DEFAULT_ANNOUNCER_PREF };
  private forcedOn: boolean | null = null;
  private forcedFallback: boolean | null = null;
  private forcedIntensity: boolean | null = null;
  /** Latest intensity from the page (null: none) and the delivery it gives. */
  private intensityIn: IntensityInput | null = null;
  private delivery: Delivery = NEUTRAL_DELIVERY;
  private context: AnnouncerContext = 'screen';
  private mounts = 0;
  private voices: SpeechSynthesisVoice[] = [];
  private voice: SpeechSynthesisVoice | null = null;
  private flavour: { rate?: number; pitch?: number } = {};
  private gestured = false;
  private leader = true;
  private readonly tabId = Math.random().toString(36).slice(2);
  private channel: BroadcastChannel | null = null;
  private installed = false;
  private listeners = new Set<() => void>();
  private snap: AnnouncerSnapshot;
  /** Keep a reference to the speaking utterance (Chrome drops onend for garbage-collected ones). */
  private utterance: SpeechSynthesisUtterance | null = null;
  /** Neural playback in progress: stop function. */
  private stopClip: (() => void) | null = null;
  /** Abandon the neural render the current line is waiting for (set while waiting). */
  private pendingDrop: (() => void) | null = null;
  /** Bumped on every speak / cancel so a late neural clip never plays over a newer line. */
  private speakToken = 0;
  /** Speed and clip parts per line text (set by `say`, read when the line starts). */
  private lines = new Map<
    string,
    { speed: number; parts: string[]; alt?: string[]; plain?: string[]; callout?: CalloutId; settle?: (o: 'spoken' | 'cut' | 'dropped') => void }
  >();
  private neuralClient: KokoroClient | null = null;
  private neuralStatus: NeuralStatus | null = null;
  private neuralLoading = false;
  private readyListeners = new Set<() => void>();
  private log: NarrationLogEntry[] | null = null;
  private logStart = 0;
  readonly narrator: Narrator;

  constructor() {
    this.narrator = new Narrator(
      {
        speak: (text, onEnd, kind) => this.speakNow(text, onEnd, kind),
        cancel: () => this.cancelAudio(),
      },
      {
        gate: () => this.gate(),
        onStart: (text, kind, at) => {
          sfxEngine().setDuck?.(this.delivery.duck);
          const d = this.intensityIn ? this.delivery : null;
          const callout = this.lines.get(text)?.callout;
          this.record({
            text,
            kind,
            at,
            ...(d ? { level: d.level, heat: Math.round(d.heat * 100) / 100, ...(d.hush ? { hush: true } : {}) } : {}),
            ...(callout ? { callout } : {}),
          });
        },
        onCut: text => {
          const e = this.entry(text);
          if (e) e.cut = true;
        },
        onIdle: () => sfxEngine().setDuck?.(1),
        onDrop: (text, kind, reason) => this.record({ text, kind, at: Date.now(), dropped: reason }),
      }
    );
    if (typeof window === 'undefined') {
      this.snap = this.build();
      return;
    }
    this.pref = readPref();
    this.forcedOn = narrateUrlOverride(window.location?.search);
    this.forcedFallback = fallbackUrlOverride(window.location?.search);
    this.forcedIntensity = intensityUrlOverride(window.location?.search);
    if (debugHooks()) {
      this.log = [];
      this.logStart = Date.now();
      const w = window as unknown as { __tinkerNarration?: NarrationLogEntry[]; __tinkerAnnouncer?: AnnouncerEngine };
      w.__tinkerNarration = this.log;
      w.__tinkerAnnouncer = this;
    }
    this.snap = this.build();
  }

  /* ---------------------------------------------------------------- lifecycle */

  /** Install listeners (idempotent). */
  install() {
    if (this.installed || typeof window === 'undefined') return;
    this.installed = true;
    sfxEngine().install();
    const s = synth();
    if (s) {
      this.loadVoices();
      try {
        s.addEventListener?.('voiceschanged', () => this.loadVoices());
      } catch {
        /* old Safari */
      }
      // Some browsers never fire voiceschanged: poll briefly.
      let tries = 0;
      const poll = window.setInterval(() => {
        if (this.voices.length || ++tries > 20) window.clearInterval(poll);
        else this.loadVoices();
      }, 250);
    }
    const onGesture = () => {
      if (this.gestured) return;
      this.gestured = true;
      GESTURES.forEach(g => window.removeEventListener(g, onGesture, true));
      this.loadVoices();
      this.refresh();
    };
    GESTURES.forEach(g => window.addEventListener(g, onGesture, { capture: true, passive: true }));

    // One narrating tab: the visible one that most recently became visible / focused.
    try {
      this.channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('tinker_announcer') : null;
    } catch {
      this.channel = null;
    }
    if (this.channel) {
      this.channel.onmessage = e => {
        const m = e.data as { t?: string; id?: string } | null;
        if (!m || m.id === this.tabId) return;
        if (m.t === 'claim') {
          if (this.leader) this.narrator.stop();
          this.leader = false;
        } else if (m.t === 'release' && this.visible()) this.claim();
      };
    }
    this.leader = this.visible();
    if (this.leader) this.claim();
    document.addEventListener('visibilitychange', () => {
      if (this.visible()) {
        this.claim();
        this.maybeLoadNeural();
      } else {
        this.narrator.stop();
        this.channel?.postMessage({ t: 'release', id: this.tabId });
      }
    });
    window.addEventListener('focus', () => this.claim());
    window.addEventListener('pagehide', () => this.narrator.stop());
    window.addEventListener('storage', e => {
      if (e.key !== ANNOUNCER_STORAGE_KEY) return;
      this.pref = parseAnnouncerPref(e.newValue);
      this.pickVoice();
      if (this.neuralClient) this.neuralClient.voice = this.neuralVoiceId();
      if (!this.isOn()) this.narrator.stop();
      this.applyDelivery();
      this.refresh();
    });
  }

  /** A page narrates in `ctx` while mounted (returns the detach function). */
  attach(ctx: AnnouncerContext): () => void {
    this.install();
    this.mounts++;
    this.context = ctx;
    this.refresh();
    if (this.visible()) this.claim();
    this.maybeLoadNeural();
    return () => {
      this.mounts = Math.max(0, this.mounts - 1);
      if (!this.mounts) this.narrator.stop();
      this.refresh();
    };
  }

  /** Narration follows the bidding's intensity (pref "Read the room", or `?intensity=0|1`). */
  get intensityOn(): boolean {
    return this.forcedIntensity ?? this.pref.intensity;
  }

  /**
   * Live intensity from the page (useAuctionIntensity via useAnnouncer); null = none. Sets the
   * delivery: playback rate, part gap, hall presence / room, duck depth and the bid throttle.
   * Ignored (today's delivery) while intensity is off.
   */
  setIntensity(s: IntensityInput | null) {
    this.intensityIn = s ? { heat: s.heat, level: s.level, hush: s.hush } : null;
    this.applyDelivery();
  }

  private applyDelivery() {
    const d = this.intensityOn && this.intensityIn ? deliveryFor(this.intensityIn, { pitchLift: this.pref.pitchLift }) : NEUTRAL_DELIVERY;
    const prev = this.delivery;
    this.delivery = d;
    if (d.bidGapMs !== prev.bidGapMs || d === NEUTRAL_DELIVERY) this.narrator.setBidGap(d.bidGapMs);
    if (d.presenceDb !== prev.presenceDb || d.wet !== prev.wet) this.neuralClient?.setHall(d);
  }

  /** Current delivery (debug / tests). */
  get currentDelivery(): Delivery {
    return this.delivery;
  }

  /** Expected duration of a line (ms): rendered clips when cached, else an estimate from the words. */
  estimateMs(line: Line): number {
    const c = this.neuralReady();
    const d = this.delivery;
    if (c) {
      const speed = this.speedOf(line.speed);
      const bufs = line.parts.map(p => c.get(p, speed));
      if (bufs.every(Boolean)) {
        const sec = bufs.reduce((n, b) => n + (b as AudioBuffer).duration, 0) / d.rate + (d.partGapMs / 1000) * (bufs.length - 1);
        return Math.round(sec * 1000);
      }
    }
    return 250 + line.text.split(/\s+/).length * 320;
  }

  /** Per-track voice tuning (rate / pitch over the prefs). */
  setFlavour(f: { rate?: number; pitch?: number } | null | undefined) {
    this.flavour = { rate: f?.rate, pitch: f?.pitch };
  }

  /* ---------------------------------------------------------------- neural */

  private neuralVoiceId(): string {
    return this.pref.neuralVoice ?? DEFAULT_KOKORO_VOICE;
  }

  /** Lazy-load the Kokoro chunk + worker: only when the narrator is on, mounted, visible. */
  private maybeLoadNeural() {
    if (this.neuralClient || this.neuralLoading || !canNeural()) return;
    if (!this.pref.neural || !this.isOn() || !this.mounts || !this.visible()) return;
    this.neuralLoading = true;
    this.neuralStatus = { state: 'loading', progress: 0, device: null, dtype: null, loadMs: null, weak: false, error: null };
    this.refresh();
    import('./neural/client')
      .then(m => {
        let prefer: 'auto' | 'wasm' = 'auto';
        try {
          // `?narrator-device=wasm` skips WebGPU (flaky GPU drivers, testing).
          if (new URLSearchParams(window.location.search).get('narrator-device') === 'wasm') prefer = 'wasm';
        } catch {
          /* ignore */
        }
        const client = m.createKokoroClient({
          prefer,
          voice: this.neuralVoiceId(),
          onStatus: s => {
            const wasReady = this.neuralStatus?.state === 'ready';
            this.neuralStatus = s;
            this.refresh();
            if (s.state === 'ready' && !wasReady) this.readyListeners.forEach(l => l());
          },
        });
        client.setHall(this.delivery);
        this.neuralClient = client;
        if (debugHooks()) (window as unknown as { __tinkerKokoro?: KokoroClient }).__tinkerKokoro = this.neuralClient;
      })
      .catch(e => {
        this.neuralStatus = { state: 'error', progress: 0, device: null, dtype: null, loadMs: null, weak: false, error: (e as Error).message };
        this.refresh();
      })
      .finally(() => {
        this.neuralLoading = false;
      });
  }

  private neuralReady(): KokoroClient | null {
    const c = this.neuralClient;
    return c && this.pref.neural && c.status.state === 'ready' ? c : null;
  }

  /** Called when the neural voice becomes ready (to plan prefetch). Returns an unsubscribe. */
  onNeuralReady(cb: () => void): () => void {
    this.readyListeners.add(cb);
    return () => {
      this.readyListeners.delete(cb);
    };
  }

  /** Weak device: bids use the browser voice and prefetch is cut to 2 prices. */
  get weak(): boolean {
    return !!this.neuralClient?.status.weak;
  }

  /** Replace the idle-time prefetch list (most likely first). No-op without the neural voice. */
  prefetch(lines: Line[]) {
    const c = this.neuralReady();
    if (!c || !this.isOn() || !this.visible() || !this.leader) return;
    // Parts in plan order (shared parts like "Seventy!" come first and are rendered once).
    const out: Array<{ text: string; speed: number }> = [];
    const seen = new Set<string>();
    for (const l of lines) {
      const speed = this.speedOf(l.speed);
      for (const part of l.parts ?? [l.text]) {
        const k = `${speed}|${part}`;
        if (seen.has(k)) continue;
        seen.add(k);
        out.push({ text: part, speed });
      }
    }
    c.prefetch(out);
  }

  private speedOf(base: number) {
    return Math.round(clamp(base * this.pref.rate * (this.flavour.rate ?? 1), 0.7, 1.4) * 100) / 100;
  }

  /* ---------------------------------------------------------------- speaking */

  say(line: Line | string | null | undefined, kind: LineKind, o?: SayOptions) {
    if (!line) return;
    const text = typeof line === 'string' ? line : line.text;
    const speed = typeof line === 'string' ? 1 : line.speed;
    const parts = typeof line === 'string' ? [line] : line.parts?.length ? line.parts : [line.text];
    this.lines.set(
      text,
      typeof line === 'string'
        ? { speed, parts }
        : { speed, parts, alt: line.alt, plain: line.plain, callout: line.callout, ...(line.callout && o?.onSettle ? { settle: o.onSettle } : {}) }
    );
    if (this.lines.size > 300) this.lines.delete(this.lines.keys().next().value as string);
    this.narrator.say(text, kind, o);
  }

  /** "Test voice": speaks even when the narrator is off. */
  test(text = 'Lot one, Marcus Vance. We open at fifty.') {
    this.install();
    this.gestured = true;
    sfxEngine().unlock();
    this.say({ text, parts: [text], moment: 'test', speed: 1 }, 'major', { force: true });
  }

  stop() {
    this.narrator.stop();
  }

  private gate(): string | null {
    if (!synth() && !canNeural()) return 'unsupported';
    if (!this.isOn()) return 'off';
    if (!this.mounts) return 'unmounted';
    if (!this.visible()) return 'hidden';
    if (!this.leader) return 'follower';
    if (!this.activated()) return 'locked';
    return null;
  }

  private cancelBrowserSpeech() {
    const s = synth();
    try {
      if (s && (s.speaking || s.pending)) s.cancel();
    } catch {
      /* ignore */
    }
  }

  private cancelAudio() {
    this.speakToken++;
    // A line cut while its clip was still rendering: drop the render.
    this.pendingDrop?.();
    this.pendingDrop = null;
    if (this.stopClip) {
      this.stopClip();
      this.stopClip = null;
    }
    const s = synth();
    try {
      if (s && (s.speaking || s.pending)) s.cancel();
    } catch {
      /* ignore */
    }
    this.utterance = null;
  }

  private speakNow(text: string, onEnd: (skipped?: boolean) => void, kind: LineKind) {
    const token = ++this.speakToken;
    const meta = this.lines.get(text);
    const speed = this.speedOf(meta?.speed ?? 1);
    let parts = meta?.parts ?? [text];
    const c = this.neuralReady();
    let ctx = sfxEngine().context();
    if ((!ctx || ctx.state !== 'running') && c && this.activated()) {
      // The page has had a gesture (sticky activation) but the shared AudioContext isn't up yet
      // (e.g. after a reload): start it now; this line may still use the browser voice.
      sfxEngine().unlock();
      ctx = sfxEngine().context();
    }
    const audioOk = !!ctx && ctx.state === 'running';
    const e = this.entry(text);
    const d = this.delivery;
    const route = routeLine({ neural: this.neuralState(), audioOk, fallback: this.fallbackOn() });
    if (route.route !== 'neural' || !c) return this.fallbackSpeak(text, onEnd, speed, e, route.reason ?? 'not-loaded');
    // Color lines (gap callouts) play only from rendered clips: a miss is skipped, zero wait.
    if (kind === 'color' && !parts.every(p => c.get(p, speed))) {
      if (e) Object.assign(e, { provider: 'neural' as const, skipped: true, silent: 'not-rendered' });
      onEnd(true);
      return;
    }
    // A callout (bid tail / sold suffix) whose clip isn't rendered: the plain line instead (the
    // price is never delayed by a callout).
    if (meta?.plain?.length && !parts.every(p => c.get(p, speed))) {
      parts = meta.plain;
      if (e) e.calloutDropped = true;
      meta.settle?.('dropped'); // the callout itself wasn't heard
    }
    const cachedAll = parts.map(p => c.get(p, speed));
    if (kind === 'bid') cachedAll.every(Boolean) ? c.stats.hits++ : c.stats.misses++;
    // A bid whose team part isn't rendered yet is called by its price alone ("Seventy!"): instant,
    // never stale, and the voice stays the same.
    // If even the price isn't ready, only the price is rendered now (the quickest clip).
    if (kind === 'bid' && parts.length > 1 && !cachedAll.every(Boolean)) {
      parts.slice(1).forEach(p => c.drop(p, speed));
      parts = [parts[0]];
      if (e) e.partial = true;
    }
    const cachedParts = parts.map(p => c.get(p, speed));
    const play = (bufs: AudioBuffer[], cached: boolean, waitMs: number) => {
      if (token !== this.speakToken) return; // cut while waiting
      if (e) Object.assign(e, { provider: 'neural' as const, cached, waitMs }, d.rate !== 1 ? { rate: d.rate } : {});
      const stop = c.play(
        c.join(bufs, d.partGapMs / 1000),
        () => {
          if (this.stopClip === stop) this.stopClip = null;
          onEnd();
        },
        this.pref.volume,
        d.rate
      );
      if (!stop) this.fallbackSpeak(text, onEnd, speed, e, 'audio-locked');
      else this.stopClip = stop;
    };
    if (cachedParts.every(Boolean)) return play(cachedParts as AudioBuffer[], true, 0);
    const t0 = performance.now();
    let settled = false;
    const missing = parts.filter((_, i) => !cachedParts[i]);
    const dropMissing = () => missing.forEach(p => c.drop(p, speed));
    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      if (token !== this.speakToken) return dropMissing();
      // Bids are skipped (never stale); others use a rendered short form (e.g. "Sold! One-ten!"),
      // else the browser voice, or are skipped when the fallback is off.
      const alt = meta?.alt?.map(p => c.get(p, speed));
      const altReady = !!alt?.length && alt.every(Boolean);
      const next = onClipLate(kind, { altReady, fallback: this.fallbackOn() });
      dropMissing();
      if (next === 'alt') {
        if (e) Object.assign(e, { partial: true });
        play(alt as AudioBuffer[], true, NEURAL_WAIT_MS[kind]);
      } else if (next === 'browser') {
        if (e) e.waitMs = NEURAL_WAIT_MS[kind];
        this.fallbackSpeak(text, onEnd, speed, e, 'neural-slow');
      } else {
        if (e) Object.assign(e, { provider: 'neural' as const, skipped: true, waitMs: NEURAL_WAIT_MS[kind] });
        onEnd(true);
      }
    }, NEURAL_WAIT_MS[kind]);
    this.pendingDrop = () => {
      if (!settled) {
        settled = true;
        window.clearTimeout(timer);
        dropMissing();
      }
    };
    Promise.all(parts.map((p, i) => cachedParts[i] ?? c.request(p, speed))).then(
      bufs => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        play(bufs, false, Math.round(performance.now() - t0));
      },
      () => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        if (token !== this.speakToken) return;
        if (onClipFailed({ fallback: this.fallbackOn() }) === 'browser') this.fallbackSpeak(text, onEnd, speed, e, 'neural-failed');
        else {
          if (e) Object.assign(e, { provider: 'neural' as const, skipped: true, silent: 'neural-failed' });
          onEnd(true);
        }
      }
    );
  }

  /** Browser fallback voice, or silence (skip) when the fallback is off. */
  private fallbackSpeak(text: string, onEnd: (skipped?: boolean) => void, speed: number, e: NarrationLogEntry | undefined, reason: string) {
    if (!this.fallbackOn()) {
      if (e) Object.assign(e, { skipped: true, silent: reason });
      onEnd(true);
      return;
    }
    if (e) Object.assign(e, { provider: 'browser' as const, fallback: reason });
    this.speakBrowser(text, onEnd, speed);
  }

  private fallbackOn(): boolean {
    return this.forcedFallback ?? this.pref.fallback;
  }

  private neuralState(): NeuralState {
    if (!this.pref.neural) return 'off';
    if (!canNeural()) return 'unsupported';
    const st = this.neuralStatus?.state;
    return st === 'ready' && this.neuralClient ? 'ready' : st === 'loading' ? 'loading' : st === 'error' ? 'error' : 'not-loaded';
  }

  private speakBrowser(text: string, onEnd: (skipped?: boolean) => void, speed = 1) {
    const s = synth();
    if (!s) return onEnd(true);
    // Chrome can report a stuck `speaking` state: always cancel before speaking.
    if (s.speaking || s.pending) s.cancel();
    if (s.paused) s.resume();
    const u = new SpeechSynthesisUtterance(text);
    if (this.voice) u.voice = this.voice;
    u.lang = this.voice?.lang ?? 'en-GB';
    // A track's pitch shifts the user's pitch by its offset from the default (0.85).
    const pitch = this.pref.pitch + ((this.flavour.pitch ?? DEFAULT_ANNOUNCER_PREF.pitch) - DEFAULT_ANNOUNCER_PREF.pitch);
    const v = browserVoiceFor(this.delivery, speed, pitch, { pitchLift: this.pref.pitchLift });
    u.rate = clamp(v.rate, 0.5, 1.6);
    u.pitch = clamp(v.pitch, 0.5, 1.6);
    u.volume = clamp(this.pref.volume, 0, 1);
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      if (this.utterance === u) this.utterance = null;
      onEnd();
    };
    u.onend = finish;
    u.onerror = finish;
    this.utterance = u;
    s.speak(u);
  }

  /* ---------------------------------------------------------------- state */

  private visible(): boolean {
    return typeof document === 'undefined' || document.visibilityState !== 'hidden';
  }

  private activated(): boolean {
    if (this.gestured) return true;
    const ua = (navigator as unknown as { userActivation?: { hasBeenActive?: boolean } }).userActivation;
    if (ua && typeof ua.hasBeenActive === 'boolean') return ua.hasBeenActive;
    return sfxEngine().unlockedAt > 0;
  }

  private claim() {
    if (!this.visible()) return;
    this.leader = true;
    if (this.mounts && this.isOn()) this.channel?.postMessage({ t: 'claim', id: this.tabId });
  }

  private isOn(): boolean {
    if (this.forcedOn !== null) return this.forcedOn;
    return narratorOn(this.pref, this.context);
  }

  private loadVoices() {
    const s = synth();
    if (!s) return;
    let list: SpeechSynthesisVoice[] = [];
    try {
      list = s.getVoices() ?? [];
    } catch {
      list = [];
    }
    if (!list.length && this.voices.length) return;
    this.voices = list;
    this.pickVoice();
    this.refresh();
  }

  private pickVoice() {
    this.voice = pickVoice(this.voices, this.pref.voice);
  }

  getPref(): AnnouncerPref {
    return { ...this.pref };
  }

  /** Turn the narrator on/off for the active context (persisted; clears a `?narrate` override). */
  setOn(on: boolean) {
    this.forcedOn = null;
    this.setPref(this.context === 'screen' ? { screen: on } : { console: on });
    if (on) {
      this.claim();
      this.maybeLoadNeural();
    } else {
      // Off: stop speech now and drop any queued pre-rendering.
      this.narrator.stop();
      this.neuralClient?.prefetch([]);
    }
  }

  setPref(patch: Partial<AnnouncerPref>) {
    this.pref = { ...this.pref, ...patch };
    if ('fallback' in patch) {
      this.forcedFallback = null;
      if (!patch.fallback) this.cancelBrowserSpeech();
    }
    try {
      window.localStorage.setItem(ANNOUNCER_STORAGE_KEY, serializeAnnouncerPref(this.pref));
    } catch {
      /* storage unavailable */
    }
    if ('voice' in patch) this.pickVoice();
    if ('neuralVoice' in patch && this.neuralClient) this.neuralClient.voice = this.neuralVoiceId();
    if (patch.neural) this.maybeLoadNeural();
    if ('intensity' in patch) this.forcedIntensity = null;
    if ('intensity' in patch || 'pitchLift' in patch) this.applyDelivery();
    this.refresh();
  }

  subscribe = (cb: () => void) => {
    this.listeners.add(cb);
    return () => {
      this.listeners.delete(cb);
    };
  };

  getSnapshot = (): AnnouncerSnapshot => this.snap;

  private build(): AnnouncerSnapshot {
    const ranked = rankVoices(this.voices);
    const ns = this.neuralStatus;
    return {
      supported: !!synth() || canNeural(),
      on: this.isOn(),
      forced: this.forcedOn !== null,
      context: this.context,
      voices: ranked.map(v => ({ name: v.name, lang: v.lang })),
      voice: this.voice?.name ?? null,
      chosenVoice: this.pref.voice,
      rate: this.pref.rate,
      pitch: this.pref.pitch,
      volume: this.pref.volume,
      unlocked: typeof window === 'undefined' ? false : this.activated(),
      neural: this.pref.neural,
      neuralVoice: this.neuralVoiceId(),
      neuralStatus: ns ? { ...ns } : null,
      provider: this.pref.neural && ns?.state === 'ready' ? 'neural' : this.fallbackOn() ? 'browser' : 'silent',
      fallback: this.fallbackOn(),
      fallbackForced: this.forcedFallback !== null,
      intensity: this.intensityOn,
      intensityForced: this.forcedIntensity !== null,
      pitchLift: this.pref.pitchLift,
      status: narratorStatusLabel({
        neural: this.pref.neural,
        on: this.isOn(),
        fallback: this.fallbackOn(),
        status: ns,
        neuralSupported: canNeural(),
      }),
    };
  }

  private refresh() {
    const next = this.build();
    const s = this.snap;
    if (s && JSON.stringify(s) === JSON.stringify(next)) return;
    this.snap = next;
    this.listeners.forEach(l => l());
  }

  private entry(text: string): NarrationLogEntry | undefined {
    if (!this.log) return undefined;
    for (let i = this.log.length - 1; i >= 0; i--) if (this.log[i].text === text && !this.log[i].dropped) return this.log[i];
    return undefined;
  }

  private record(e: Omit<NarrationLogEntry, 't'>) {
    if (!this.log) return;
    this.log.push({ t: e.at - this.logStart, ...e });
    if (this.log.length > 500) this.log.splice(0, this.log.length - 500);
  }
}

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

let engine: AnnouncerEngine | null = null;

/** The shared narrator engine (created on first call). */
export function announcerEngine(): AnnouncerEngine {
  if (!engine) engine = new AnnouncerEngine();
  return engine;
}

export type { AnnouncerEngine };
