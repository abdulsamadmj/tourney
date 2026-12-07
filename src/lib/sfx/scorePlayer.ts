/**
 * Plays a scored cue sheet (notes at ms from a start) on the SFX engine's AudioContext, in sync
 * with a screen that reads the same timeline from its own clock (`elapsed`).
 *
 * - Lookahead scheduler: every ~150 ms, notes due within the next second are scheduled on the
 *   audio clock (sample-accurate, no drift between notes), mapped from the timeline by one anchor.
 * - Joins on an entry point (a bar line): a screen that arrives (or unmutes, or gets its first
 *   gesture) mid-bar stays silent until the next one, unless it is at most `lateMs` past one.
 * - Sound off / locked: nothing is scheduled; it rejoins at the next entry when it comes back. The
 *   replay's pause (engine hold) freezes the audio clock and the stage clock together, so it just
 *   carries on.
 * - Its own bus (glue compressor + limiter, src/lib/sfx/kit.ts) into the engine's mix: the master
 *   volume, mute and the narrator's ducking apply. `stop(fade)` fades the bus and stops every
 *   source still scheduled.
 */
import { sfxEngine } from './engine';
import { createScoreBus, Kit, renderShots } from './kit';

export interface ScoreSheet<N extends { t: number }> {
  /** Sorted by `t` (ms from the start). */
  notes: readonly N[];
  /** Where playback may start (ms, sorted): bar lines. */
  entries: readonly number[];
}

export interface ScorePlayback {
  stop(fadeSec?: number): void;
}

const LOOKAHEAD_S = 1;
const TICK_MS = 150;
/** Re-anchor when the audio clock and the screen's clock disagree by more than this. */
const DRIFT_S = 0.09;

/** First index with notes[i].t >= ms. */
function firstAt<N extends { t: number }>(notes: readonly N[], ms: number): number {
  let lo = 0;
  let hi = notes.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (notes[mid].t < ms) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * Where a screen at `t` ms joins: the entry it is at most `lateMs` past (play from there, the
 * first notes a little late), else the next entry (null: none left).
 */
export function joinPoint(entries: readonly number[], t: number, lateMs: number): number | null {
  for (let i = entries.length - 1; i >= 0; i--) {
    if (entries[i] <= t) {
      if (t - entries[i] <= lateMs) return entries[i];
      return i + 1 < entries.length ? entries[i + 1] : null;
    }
  }
  return entries.length ? entries[0] : null;
}

export function playScore<N extends { t: number }>(
  sheet: ScoreSheet<N>,
  render: (kit: Kit, note: N, when: number) => void,
  opts: { elapsed: () => number; lateMs?: number },
): ScorePlayback {
  const engine = sfxEngine();
  const lateMs = opts.lateMs ?? 150;
  const sources = new Set<AudioScheduledSourceNode>();
  let bus: { input: GainNode; fader: GainNode; ctx: BaseAudioContext } | null = null;
  let kit: Kit | null = null;
  /** Next note to schedule; notes before it are played or skipped. */
  let cursor = 0;
  /** Timeline ms ↔ audio time; null until (re)joined. */
  let anchor: { ms: number; ctx: number } | null = null;
  let stopped = false;
  let timer: ReturnType<typeof setInterval> | null = null;

  const ensureBus = () => {
    const out = engine.scoreOut();
    if (!out) return null;
    if (!bus || bus.ctx !== out.ctx) {
      const b = createScoreBus(out.ctx, out.dry);
      bus = { ...b, ctx: out.ctx };
      kit = new Kit({
        ctx: out.ctx,
        bus: b.input,
        verb: out.verb,
        noise: out.noise,
        track: src => {
          sources.add(src);
          src.addEventListener('ended', () => sources.delete(src), { once: true });
        },
      });
      // drums as pre-rendered one-shots once they are ready (synthesised until then)
      const k = kit;
      void renderShots(out.ctx.sampleRate).then(shots => k.useShots(shots));
    }
    return out;
  };

  const tick = () => {
    if (stopped) return;
    if (cursor >= sheet.notes.length) {
      if (timer) clearInterval(timer);
      timer = null;
      return;
    }
    if (engine.isHeld()) return; // paused replay: both clocks stand still
    const out = ensureBus();
    if (!out || !kit) {
      anchor = null;
      return;
    }
    const ctx = out.ctx as AudioContext;
    const now = ctx.currentTime;
    const t = opts.elapsed();
    const lat = Math.min(0.08, ctx.outputLatency || ctx.baseLatency || 0);
    if (anchor) {
      const expected = anchor.ctx + (t - anchor.ms) / 1000;
      if (Math.abs(expected - now) > DRIFT_S) anchor = null;
    }
    if (!anchor) {
      const from = joinPoint(sheet.entries, t, lateMs);
      if (from === null) {
        cursor = sheet.notes.length;
        return;
      }
      cursor = Math.max(cursor, firstAt(sheet.notes, from));
      anchor = { ms: t, ctx: now + 0.03 };
    }
    const horizon = now + LOOKAHEAD_S;
    while (cursor < sheet.notes.length) {
      const n = sheet.notes[cursor];
      const when = anchor.ctx + (n.t - anchor.ms) / 1000 - lat;
      if (when > horizon) break;
      cursor++;
      // a note more than `lateMs` late (a join just past a bar line) is dropped, else played now
      if (when < now - lateMs / 1000) continue;
      try {
        render(kit, n, Math.max(now + 0.005, when));
      } catch {
        /* a note never breaks the screen */
      }
    }
  };

  tick();
  timer = setInterval(tick, TICK_MS);

  return {
    stop(fadeSec = 0.06) {
      if (stopped) return;
      stopped = true;
      if (timer) clearInterval(timer);
      timer = null;
      const b = bus;
      if (!b) return;
      const now = b.ctx.currentTime;
      try {
        b.fader.gain.cancelScheduledValues(now);
        b.fader.gain.setValueAtTime(b.fader.gain.value, now);
        b.fader.gain.linearRampToValueAtTime(0, now + fadeSec);
      } catch {
        /* closed context */
      }
      sources.forEach(src => {
        try {
          src.stop(now + fadeSec + 0.02);
        } catch {
          /* already stopped */
        }
      });
      sources.clear();
      setTimeout(() => {
        try {
          b.fader.disconnect();
        } catch {
          /* already */
        }
      }, (fadeSec + 0.2) * 1000);
    },
  };
}
