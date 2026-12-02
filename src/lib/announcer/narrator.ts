/**
 * Live-auction speech queue. Pure logic over an injected speech port and clock (unit-tested
 * with fakes), so the rules never depend on a browser:
 *
 *  - Never a backlog. At most one line speaks, one bid line and one major line wait.
 *  - Bid lines: the latest replaces any waiting bid line; a new bid line cuts the one speaking.
 *    Throttle: at most one bid line starts per `bidGapMs` (900ms); when bids come faster the
 *    newest state is spoken when the gap is up.
 *  - Major lines (nominate, sold, unsold, pause, resume, end) cut bid and countdown lines and
 *    drop any waiting bid line. A major line arriving while another major line speaks waits for
 *    it (one slot, newest wins), at most `majorWaitMs`, then cuts in.
 *    `delayMs` lets the "Sold!" line land on the ceremony's impact.
 *  - Countdown lines ("going once/twice") speak only when nothing important is speaking or due.
 *  - Bid lines that arrive while a major line speaks wait for it, then speak the latest.
 *  - Watchdog: if the engine never reports the end of a line (Chrome's stuck `speaking` state),
 *    the line is treated as finished after `maxLineMs`.
 */

export type LineKind = 'bid' | 'timer' | 'major';

export interface SpeechPort {
  /**
   * Start speaking now (the port cancels anything still speaking first). Call `onEnd` once when
   * done, failed or skipped (e.g. a neural clip that wasn't ready in time). `kind` lets the port
   * apply per-kind latency rules.
   */
  speak(text: string, onEnd: () => void, kind: LineKind): void;
  /** Stop speaking and drop anything the engine queued. */
  cancel(): void;
}

export interface NarratorClock {
  now(): number;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(id: unknown): void;
}

export interface NarratorHooks {
  /** A line started (for ducking and the dev log). */
  onStart?(text: string, kind: LineKind, at: number): void;
  /** A speaking line was cut by a newer one. */
  onCut?(text: string, kind: LineKind, at: number): void;
  /** Nothing speaking and nothing waiting (unduck). */
  onIdle?(): void;
  /** A line was dropped by the `canSpeak` gate (hidden tab, narrator off, locked). */
  onDrop?(text: string, kind: LineKind, reason: string): void;
}

export interface NarratorOptions extends NarratorHooks {
  clock?: NarratorClock;
  /** Gate checked whenever a line is about to start; return a reason string to drop it, or null to speak. */
  gate?: () => string | null;
  bidGapMs?: number;
  majorWaitMs?: number;
  maxLineMs?: number;
}

export interface SayOptions {
  /** Start this line after a delay (major lines only, e.g. the sold line). */
  delayMs?: number;
  /** Bypass the gate (the "Test voice" button). */
  force?: boolean;
}

interface Current {
  text: string;
  kind: LineKind;
  token: number;
  startedAt: number;
}

const realClock: NarratorClock = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: id => clearTimeout(id as ReturnType<typeof setTimeout>),
};

export class Narrator {
  private port: SpeechPort;
  private clock: NarratorClock;
  private opts: NarratorOptions;
  private bidGapMs: number;
  private majorWaitMs: number;
  private maxLineMs: number;

  private current: Current | null = null;
  private token = 0;
  private watchdog: unknown = null;

  private pendingBid: string | null = null;
  private bidTimer: unknown = null;
  private lastBidStart = -Infinity;

  /** Major line waiting for a delay or for the current major line. */
  private pendingMajor: { text: string; force: boolean } | null = null;
  private majorTimer: unknown = null;
  /** Major line scheduled with a delay (it owns the floor: bids wait, countdown lines drop). */
  private delayedMajor: { text: string; force: boolean } | null = null;
  private delayTimer: unknown = null;
  private delayDueAt = 0;

  constructor(port: SpeechPort, opts: NarratorOptions = {}) {
    this.port = port;
    this.opts = opts;
    this.clock = opts.clock ?? realClock;
    this.bidGapMs = opts.bidGapMs ?? 900;
    this.majorWaitMs = opts.majorWaitMs ?? 4000;
    this.maxLineMs = opts.maxLineMs ?? 6000;
  }

  /** Line currently speaking (tests / debug). */
  get speaking(): { text: string; kind: LineKind } | null {
    return this.current ? { text: this.current.text, kind: this.current.kind } : null;
  }

  /** Lines waiting (tests / debug). Never more than one bid and one major. */
  get waiting(): { bid: string | null; major: string | null } {
    return { bid: this.pendingBid, major: this.delayedMajor?.text ?? this.pendingMajor?.text ?? null };
  }

  say(text: string | null | undefined, kind: LineKind, o: SayOptions = {}) {
    if (!text) return;
    if (kind === 'bid') return this.sayBid(text);
    if (kind === 'timer') return this.sayTimer(text, !!o.force);
    return this.sayMajor(text, o.delayMs ?? 0, !!o.force);
  }

  /** Stop everything (narrator switched off, tab hidden, unmount). */
  stop() {
    this.clearBid();
    this.clearMajor();
    this.clearDelay();
    const had = this.current;
    this.endCurrent();
    if (had) this.port.cancel();
    this.opts.onIdle?.();
  }

  /* ------------------------------------------------------------------------ bids */

  private sayBid(text: string) {
    this.pendingBid = text;
    if (this.majorOwnsFloor()) return; // speaks after the major line, if still the latest
    this.scheduleBid();
  }

  private scheduleBid() {
    if (!this.pendingBid || this.bidTimer != null) return;
    const wait = this.lastBidStart + this.bidGapMs - this.clock.now();
    if (wait <= 0) this.flushBid();
    else
      this.bidTimer = this.clock.setTimeout(() => {
        this.bidTimer = null;
        this.flushBid();
      }, wait);
  }

  private flushBid() {
    const text = this.pendingBid;
    if (!text || this.majorOwnsFloor()) return;
    this.pendingBid = null;
    this.lastBidStart = this.clock.now();
    this.start(text, 'bid', false);
  }

  private clearBid() {
    this.pendingBid = null;
    if (this.bidTimer != null) this.clock.clearTimeout(this.bidTimer);
    this.bidTimer = null;
  }

  /* ------------------------------------------------------------------------ countdown */

  private sayTimer(text: string, force: boolean) {
    if (this.majorOwnsFloor() || this.pendingBid) return; // stale: something more important is due
    this.start(text, 'timer', force);
  }

  /* ------------------------------------------------------------------------ majors */

  private sayMajor(text: string, delayMs: number, force: boolean) {
    // Majors preempt bid lines: drop the waiting one and cut the one speaking.
    this.clearBid();
    if (this.current && this.current.kind !== 'major') this.cut();
    if (delayMs > 0) {
      // A timed line (sold / unsold) supersedes whatever major line was waiting.
      this.clearDelay();
      this.clearMajor();
      this.delayedMajor = { text, force };
      this.delayDueAt = this.clock.now() + delayMs;
      this.delayTimer = this.clock.setTimeout(() => {
        const d = this.delayedMajor;
        this.delayedMajor = null;
        this.delayTimer = null;
        if (!d) return;
        this.cut(); // lands on the impact, even over a stale line
        this.start(d.text, 'major', d.force);
      }, delayMs);
      return;
    }
    if (this.current?.kind === 'major' || this.delayedMajor) {
      // Wait behind the major line speaking or due (one slot, newest wins), bounded.
      this.clearMajor();
      this.pendingMajor = { text, force };
      const extra = this.delayedMajor ? Math.max(0, this.delayDueAt - this.clock.now()) : 0;
      this.majorTimer = this.clock.setTimeout(() => {
        this.majorTimer = null;
        const p = this.pendingMajor;
        this.pendingMajor = null;
        if (p && !this.delayedMajor) {
          this.cut();
          this.start(p.text, 'major', p.force);
        }
      }, this.majorWaitMs + extra);
      return;
    }
    this.start(text, 'major', force);
  }

  private clearMajor() {
    this.pendingMajor = null;
    if (this.majorTimer != null) this.clock.clearTimeout(this.majorTimer);
    this.majorTimer = null;
  }

  private clearDelay() {
    this.delayedMajor = null;
    if (this.delayTimer != null) this.clock.clearTimeout(this.delayTimer);
    this.delayTimer = null;
  }

  private majorOwnsFloor(): boolean {
    return this.current?.kind === 'major' || this.pendingMajor != null || this.delayedMajor != null;
  }

  /* ------------------------------------------------------------------------ speaking */

  private start(text: string, kind: LineKind, force: boolean) {
    const reason = force ? null : this.opts.gate?.() ?? null;
    if (reason) {
      this.opts.onDrop?.(text, kind, reason);
      if (this.current) this.cut();
      this.afterLine();
      return;
    }
    if (this.current) this.cut();
    const token = ++this.token;
    const at = this.clock.now();
    this.current = { text, kind, token, startedAt: at };
    this.opts.onStart?.(text, kind, at);
    this.watchdog = this.clock.setTimeout(() => this.ended(token), this.maxLineMs);
    try {
      this.port.speak(text, () => this.ended(token), kind);
    } catch {
      this.ended(token);
    }
  }

  /** Cut the line speaking (the next `start` / `cancel` silences it). */
  private cut() {
    const c = this.current;
    if (!c) return;
    this.opts.onCut?.(c.text, c.kind, this.clock.now());
    this.endCurrent();
    this.port.cancel();
  }

  private endCurrent() {
    if (this.watchdog != null) this.clock.clearTimeout(this.watchdog);
    this.watchdog = null;
    this.current = null;
  }

  private ended(token: number) {
    if (!this.current || this.current.token !== token) return; // a cut line's late onend
    this.endCurrent();
    this.afterLine();
  }

  private afterLine() {
    if (this.current) return;
    if (this.delayedMajor) return; // its timer will start it (then the waiting major follows)
    if (this.pendingMajor) {
      const p = this.pendingMajor;
      this.clearMajor();
      this.start(p.text, 'major', p.force);
      return;
    }
    if (this.pendingBid) {
      this.scheduleBid();
      if (this.current) return;
    }
    if (!this.current && !this.pendingBid) this.opts.onIdle?.();
  }
}
