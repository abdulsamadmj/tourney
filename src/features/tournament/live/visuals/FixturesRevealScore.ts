/**
 * The fixtures reveal's score: a beat-synced, hype-building cue sheet in the style of a TV
 * fixtures-release package, written from the same plan the screen plays (fixturesPlan, tempo-locked
 * at FX_BPM), so the music and the visuals can never drift apart. Pure: a list of notes (ms from
 * the reveal's start); FixturesRevealSfx renders them with the synth kit (src/lib/sfx/kit.ts).
 *
 * Group (A minor, i–VI–III–VII a bar per round bar):
 *   intro     whoosh pickup → IMPACT on beat 2 with the hook (E E G A G E, a chant), kick pulse,
 *             snare roll + riser into round 1.
 *   rounds    every title an impact + chord stab on a downbeat; four-on-the-floor kick. Layers stack:
 *             round 1 kick + offbeat hats; round 2 adds the pumping bass and claps; round 3 adds 16th
 *             hats and a rising arpeggio whose filter opens. Per fixture: a stereo whoosh in, the lock
 *             hit on the beat (tonal stab + sub drop; its pitch climbs card by card and round by
 *             round), a crisp stamp tick an eighth later, a whip toward its column. Snare roll and
 *             a wide riser into every round title.
 *   outro     drums drop out under a big riser and a 32nd roll → THE DROP: impact, crowd cheer and the
 *             hook returning on VI–VII–I (F–G–A major), a final A-major hit and a ringing tail.
 * Knockout (D minor, tenser): a heartbeat (lub-dub) and a ticking clock instead of hats, a dark pad;
 *   the heartbeat doubles in the next round; THE FINAL's title is a two-bar heroic hook (D major,
 *   Bb–C–D landing on the final's lock); the outro drop repeats it.
 */
import type { FixturesModel, FxPlan } from './FixturesRevealModel';

export type ScoreVoice =
  | 'kick'
  | 'clap'
  | 'hat'
  | 'ohat'
  | 'tick'
  | 'heart'
  | 'impact'
  | 'crash'
  | 'roll'
  | 'riser'
  | 'stab'
  | 'lead'
  | 'bass'
  | 'arp'
  | 'pad'
  | 'whoosh'
  | 'lock'
  | 'stamp'
  | 'whip'
  | 'cheer'
  | 'bell';

export interface ScoreNote {
  /** ms from the reveal's start. */
  t: number;
  v: ScoreVoice;
  /** Length (ms) for sustained voices (riser, roll, whoosh, whip, lead, pad, cheer). */
  dur?: number;
  /** MIDI notes. */
  n?: number[];
  /** Level (1 = the voice's default). */
  g?: number;
  pan?: number;
  /** Voice detail: brightness 0..1 (lead, arp, stab); 1 = big (riser, impact); hero lead. */
  x?: number;
  /** The viewer's own fixture (lock): a sparkle on top, strong haptics. */
  mine?: boolean;
  /** Which card (lock / stamp / whip) or section this note belongs to. */
  tag?: string;
}

export interface FixturesScore {
  bpm: number;
  beatMs: number;
  barMs: number;
  /** Last note's start (the tail rings after it). */
  end: number;
  /** Where a screen may join (ms): every bar line, and the intro's hook. */
  entries: number[];
  notes: ScoreNote[];
}

/** The hook: rhythm (beats) and the A-minor chant; the heroic answer climbs to the third. */
export const HOOK_RHYTHM = [0, 0.75, 1.5, 2, 2.5, 2.75] as const;
const HOOK_LEN = [0.6, 0.6, 0.45, 0.45, 0.25, 1] as const;

interface Key {
  /** Tonic (MIDI, octave 4). */
  root: number;
  /** A bar's chord, by the bar's place in its round: [root offset, minor?]. */
  bars: [number, boolean][];
  /** The minor hook (MIDI). */
  hook: number[];
  /** The heroic / triumphant hook (MIDI). */
  hero: number[];
  /** Pentatonic run the lock hits climb. */
  climb: number[];
}

const GROUP_KEY: Key = {
  root: 69, // A4
  bars: [
    [0, true], // Am
    [-4, false], // F
    [3, false], // C
    [-2, false], // G
  ],
  hook: [76, 76, 79, 81, 79, 76], // E E G A G E
  hero: [76, 76, 79, 81, 79, 76],
  climb: [69, 72, 74, 76, 79, 81, 84, 86, 88],
};

const KO_KEY: Key = {
  root: 62, // D4
  bars: [
    [0, true], // Dm
    [-4, false], // Bb
    [-7, true], // Gm
    [-5, false], // A (the dominant: tension)
  ],
  hook: [69, 69, 72, 74, 72, 69], // A A C D C A
  hero: [69, 69, 73, 74, 76, 78], // A A C# D E F#: the final
  climb: [62, 65, 67, 69, 72, 74, 77, 79, 81],
};

const triad = (root: number, minor: boolean) => [root, root + (minor ? 3 : 4), root + 7];

/** The groove's voices (scaled with a round's build level). */
const GROOVE = new Set<ScoreVoice>(['kick', 'clap', 'hat', 'ohat', 'tick', 'heart', 'bass', 'arp']);

/** Build level of a round (0 kick + hats, 1 + bass and claps, 2 + 16ths and the arp). */
export function roundLevel(kind: FixturesModel['kind'], r: number, n: number, key?: string): number {
  if (kind === 'knockout') {
    if (key === 'F') return 2;
    return n <= 1 ? 1 : Math.min(1, Math.floor((r * 2) / Math.max(1, n - 1)));
  }
  if (n <= 3) return Math.min(2, r + (3 - n));
  return Math.min(2, Math.floor((r * 3) / n));
}

/**
 * The score of a reveal (null with reduced motion: a single sting plays instead, see
 * fixturesSting). `mine` = the viewer's fixture ids.
 */
export function fixturesScore(model: Pick<FixturesModel, 'kind' | 'beats'>, plan: FxPlan, mine: ReadonlySet<string> = new Set()): FixturesScore | null {
  if (plan.reduced) return null;
  const ko = model.kind === 'knockout';
  const K = ko ? KO_KEY : GROUP_KEY;
  const B = plan.beatMs;
  const bar = B * 4;
  const notes: ScoreNote[] = [];
  const add = (beat: number, v: ScoreVoice, o: Omit<ScoreNote, 't' | 'v'> = {}) => notes.push({ t: beat * B, v, ...o });
  const at = (ms: number) => ms / B; // ms → beats
  const nRounds = plan.beats.length;
  const outroBeat = at(plan.outro);
  const endBeat = at(plan.end);
  const cols = Math.max(1, nRounds);

  /* -------------------------------------------------------------- intro (beat 0 to the first title) */
  const firstTitle = plan.beats.length ? at(plan.beats[0].title) : outroBeat;
  if (ko) {
    add(0, 'pad', { n: triad(K.root - 24, true), dur: firstTitle * B, g: 0.9 });
    add(0, 'heart', { g: 0.8 });
    add(1, 'impact', { g: 0.8, x: 0 });
    add(2, 'heart', { g: 0.9 });
  } else {
    add(0, 'whoosh', { dur: B, g: 0.9 });
    add(1, 'impact', { g: 1, x: 1 });
    add(1, 'stab', { n: [...triad(K.root - 12, true), K.root], g: 0.8, x: 0.8 });
    add(2, 'kick', { g: 0.8 });
    add(3, 'kick', { g: 0.85 });
    add(1.5, 'ohat');
    add(2.5, 'ohat');
  }
  // the hook, from beat 2 of the intro bar
  HOOK_RHYTHM.forEach((h, i) => add(1 + h, 'lead', { n: [K.hook[i] - (ko ? 12 : 0)], dur: HOOK_LEN[i] * B, x: ko ? 0.25 : 0.75, g: ko ? 1.1 : 1 }));
  if (firstTitle >= 2) {
    add(firstTitle - 1, 'riser', { dur: B, x: 0, g: 0.8 });
    add(firstTitle - 1, 'roll', { dur: B, g: 0.8 });
  }

  /* -------------------------------------------------------------- rounds */
  plan.beats.forEach((round, r) => {
    const src = model.beats[r];
    const key = src?.key ?? round.key;
    const lvl = roundLevel(model.kind, r, nRounds, key);
    const T = at(round.title);
    const E = at(round.end);
    const final = ko && key === 'F';
    const intoOutro = r === nRounds - 1;
    // Into the outro the drums drop out for the last 2 beats (riser + roll only).
    const dropFrom = intoOutro ? Math.max(T + 1, E - 2) : E;
    const first = notes.length;
    const barChord = (beat: number) => {
      const [off, minor] = K.bars[Math.floor((beat - T) / 4) % K.bars.length];
      return triad(K.root + off, minor);
    };

    // The title slam: impact + chord on the downbeat.
    add(T, 'impact', { g: final ? 1.15 : 0.95, x: lvl >= 1 || final ? 1 : 0 });
    if (final) {
      // THE FINAL: the heroic hook over Bb → C, landing on D major at the final's lock.
      add(T, 'stab', { n: triad(K.root - 4 - 12, false).concat(K.root - 4), g: 1, x: 1, dur: B * 1.6 });
      add(T + 2, 'stab', { n: triad(K.root - 2 - 12, false).concat(K.root - 2), g: 1, x: 1, dur: B * 1.6 });
      HOOK_RHYTHM.forEach((h, i) => add(T + h, 'lead', { n: [K.hero[i]], dur: HOOK_LEN[i] * B * (i === 5 ? 1.2 : 1), x: 1, g: 1.1, tag: 'hero' }));
      add(T, 'cheer', { dur: B * 3, g: 0.45 });
    } else {
      add(T, 'stab', { n: barChord(T).map(m => m - 12).concat(barChord(T)[0]), g: 0.75 + 0.1 * lvl, x: 0.5 + 0.25 * lvl });
    }

    for (let b = T; b < E - 1e-6; b += 0.25) {
      const inBar = (b - T) % 4;
      const onBeat = Math.abs(b - Math.round(b)) < 1e-6;
      const half = Math.abs(b * 2 - Math.round(b * 2)) < 1e-6 && !onBeat;
      if (b >= dropFrom) continue;
      if (ko) {
        // heartbeat: every two beats, then every beat; the final drives a straight kick
        if (onBeat && b > T) {
          if (lvl >= 2) add(b, 'kick', { g: 0.9 });
          else if (lvl === 1 || Math.round(b - T) % 2 === 0) add(b, 'heart', { g: 0.75 + 0.15 * lvl });
        }
        if (onBeat || half) add(b, 'tick', { g: 0.8 + 0.2 * lvl, x: half ? 1 : 0 });
        if (lvl >= 1 && onBeat && (inBar === 1 || inBar === 3)) add(b, 'clap', { g: 0.85 });
        // pedal bass pulse: 8ths, 16ths from level 1
        // the final's bass walks the heroic cadence (Bb, C, then D at its lock)
        const walk = final ? (b < T + 2 ? -4 : b < T + 4 ? -2 : 0) : 0;
        if ((half || onBeat || lvl >= 1) && b > T) add(b, 'bass', { n: [K.root - 24 + walk], dur: B * 0.22, g: 0.4 + 0.15 * lvl });
        if (lvl >= 2 && half) add(b, 'ohat', { g: 0.8 });
      } else {
        if (onBeat && b > T) add(b, 'kick', { g: 0.95 });
        if (half) add(b, 'ohat', { g: 0.9 });
        if (lvl >= 2 && !onBeat && !half) add(b, 'hat', { g: 0.75, pan: (b * 4) % 2 ? 0.25 : -0.25 });
        if (lvl >= 1 && onBeat && (inBar === 1 || inBar === 3)) add(b, 'clap');
        if (lvl >= 1 && (half || (lvl >= 2 && Math.abs(((b - T) % 4) - 3.75) < 1e-6))) {
          add(b, 'bass', { n: [barChord(b)[0] - 24], dur: B * 0.4, g: 0.9 });
        }
        if (lvl >= 2 && b >= T + 1) {
          // a rising 16th arpeggio, the filter opening across the round
          const ch = barChord(b);
          const run = [ch[0], ch[1], ch[2], ch[0] + 12, ch[1] + 12, ch[2] + 12, ch[0] + 24, ch[2] + 12];
          const step = Math.round((b - T) * 4) % run.length;
          add(b, 'arp', { n: [run[step] - 12], x: Math.min(1, (b - T) / Math.max(1, E - T)), g: 0.8, pan: step % 2 ? 0.35 : -0.35 });
        }
      }
    }
    if (ko && lvl < 2 && T < E) add(T, 'pad', { n: triad(K.root - 24 + K.bars[0][0], true), dur: (E - T) * B, g: 0.6 + 0.2 * lvl });

    // Each fixture: whoosh in, LOCK on the beat, stamp, whip to its column.
    round.cards.forEach((c, i) => {
      const pitch = K.climb[Math.min(K.climb.length - 1, (ko ? r * 2 : r) + i)];
      const own = mine.has(c.id);
      const isFinal = final && i === round.cards.length - 1;
      add(at(c.in), 'whoosh', { dur: c.lock - c.in, g: 0.8, tag: c.id });
      add(at(c.lock), 'lock', { n: isFinal ? triad(K.root, false).concat(K.root + 12) : [pitch], g: isFinal ? 1.2 : 1, x: isFinal ? 1 : lvl / 2, mine: own, tag: c.id });
      add(at(c.stamp), 'stamp', { tag: c.id });
      const pan = ko ? 0 : cols > 1 ? -0.6 + (1.2 * r) / (cols - 1) : 0;
      add(at(c.fly), 'whip', { dur: c.landed - c.fly, pan, tag: c.id });
    });

    // Build into what comes next: a roll + a wide riser (big into the outro).
    const lastLanded = round.cards.length ? at(round.cards[round.cards.length - 1].landed) : E;
    if (intoOutro) {
      const len = Math.min(4, E - T - 1);
      add(E - len, 'riser', { dur: len * B, x: 1, g: 1 });
      add(E - 2, 'roll', { dur: 2 * B - B / 8, g: 1 });
    } else {
      const len = E - lastLanded >= 2 ? 2 : 1;
      add(E - len, 'riser', { dur: len * B, x: 0, g: 0.75 });
      add(E - len, 'roll', { dur: len * B, g: 0.75 });
    }
    // the groove grows with the build (the drop is the loudest)
    const rg = 0.75 + 0.1 * lvl;
    for (let i = first; i < notes.length; i++) if (GROOVE.has(notes[i].v)) notes[i].g = (notes[i].g ?? 1) * rg;
  });

  /* -------------------------------------------------------------- outro: the drop */
  const O = outroBeat;
  const ch = (off: number, minor = false) => triad(K.root + off - 12, minor).concat(K.root + off);
  // bVI – bVII – I (major): F–G–A / Bb–C–D
  add(O, 'impact', { g: 1.2, x: 1 });
  add(O, 'cheer', { dur: Math.max(1, endBeat - O - 1) * B, g: 1 });
  add(O, 'stab', { n: ch(-4), g: 1.1, x: 1, dur: B * 1.8 });
  add(O + 2, 'stab', { n: ch(-2), g: 1.1, x: 1, dur: B * 1.8 });
  HOOK_RHYTHM.forEach((h, i) => add(O + h, 'lead', { n: [K.hero[i]], dur: HOOK_LEN[i] * B, x: 1, g: 1.1, tag: 'hero' }));
  for (let b = O; b < O + 4 - 1e-6; b += 0.25) {
    const onBeat = Math.abs(b - Math.round(b)) < 1e-6;
    const half = Math.abs(b * 2 - Math.round(b * 2)) < 1e-6 && !onBeat;
    if (onBeat && b > O) add(b, 'kick');
    if (onBeat && (b - O === 1 || b - O === 3)) add(b, 'clap', { g: 1.05 });
    if (half) add(b, 'ohat');
    else if (!onBeat) add(b, 'hat', { g: 0.7 });
    if (half) add(b, 'bass', { n: [K.root + (b - O < 2 ? -4 : -2) - 36 + 12], dur: B * 0.4 });
  }
  // the final hit: the tonic major chord, the hook's last word, a shimmer up
  const tonic = triad(K.root - 12, false).concat(K.root, K.root + 4);
  add(O + 4, 'impact', { g: 1.2, x: 1 });
  add(O + 4, 'stab', { n: tonic, g: 1.2, x: 1, dur: B * 5 });
  add(O + 4, 'lead', { n: [K.root + 12], dur: B * 3, x: 1, g: 1.1, tag: 'hero' });
  add(O + 4, 'bass', { n: [K.root - 24], dur: B * 2.5, g: 1 });
  [0, 4, 7, 12].forEach((s, i) => add(O + 4.5 + i * 0.25, 'bell', { n: [K.root + 12 + s], g: 0.8, pan: -0.45 + i * 0.3 }));

  notes.sort((a, b) => a.t - b.t);
  const entries = new Set<number>([B]);
  for (let b = 0; b < outroBeat + 1e-6; b += 4) entries.add(b * B);
  return {
    bpm: plan.bpm,
    beatMs: B,
    barMs: bar,
    end: notes.length ? notes[notes.length - 1].t : 0,
    entries: [...entries].sort((a, b) => a - b),
    notes,
  };
}

/** Reduced motion: one short sting (impact, the hook in sixteenths, the major chord). */
export function fixturesSting(kind: FixturesModel['kind']): FixturesScore {
  const K = kind === 'knockout' ? KO_KEY : GROUP_KEY;
  const B = 60_000 / 128;
  const s = B / 4;
  const notes: ScoreNote[] = [
    { t: 0, v: 'impact', g: 1, x: 1 },
    ...K.hero.map((m, i) => ({ t: i * s, v: 'lead' as const, n: [m], dur: s * 0.9, x: 1, g: 0.9 })),
    { t: 6 * s, v: 'stab', n: triad(K.root - 12, false).concat(K.root, K.root + 4), g: 1, x: 1, dur: B * 3 },
    { t: 6 * s, v: 'lead', n: [K.root + 12], dur: B * 2, x: 1, g: 0.9 },
  ];
  return { bpm: 128, beatMs: B, barMs: B * 4, end: 6 * s, entries: [0], notes };
}
