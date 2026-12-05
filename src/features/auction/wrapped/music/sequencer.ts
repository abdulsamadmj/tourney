/**
 * Auction Wrapped built-in music: a tiny step sequencer (pure; no Web Audio here, so it is unit
 * tested). A Song is a few bars of 16th-note step patterns over a chord loop; player.ts turns the
 * events into Web Audio voices. Per-theme songs are in songs.ts.
 *
 * Pattern strings, one per bar (cycled when shorter than the chord loop), 16 steps each:
 *   '.'      rest
 *   'x' 'o'  a hit, full or soft (drums; for 'chord' tracks: the whole chord)
 *   '0'..'9' a chord tone, counted upwards across octaves (0 root, 1 third, 2 fifth, 3 root an
 *            octave up... for a triad)
 *   '-'      hold the previous note one more step
 */

export type VoiceName =
  | 'kick'
  | 'snare'
  | 'clap'
  | 'hat'
  | 'openhat'
  | 'shaker'
  | 'rim'
  | 'tom'
  | 'bigdrum'
  | 'bass'
  | 'sub'
  | 'tuba'
  | 'pad'
  | 'strings'
  | 'brass'
  | 'stab'
  | 'pluck'
  | 'arp'
  | 'lead'
  | 'chant'
  | 'keys'
  | 'chime'
  | 'marimba';

export interface Track {
  voice: VoiceName;
  /** One 16-step pattern per bar, cycled. */
  bars: string[];
  /** Octave shift of chord tones (melodic tracks), in octaves. */
  oct?: number;
  /** Gain 0..1 (mixed further by the voice). */
  gain?: number;
  /** Plays during the intro bars too (default: only melodic pads/arps do, drums wait). */
  intro?: boolean;
}

export interface Song {
  bpm: number;
  /** Delay of the off 16ths, as a fraction of a 16th (0 = straight, 0.33 = triplet swing). */
  swing?: number;
  /** MIDI note of the key's root (chords are offsets from it). */
  root: number;
  /** One chord per bar (semitone offsets from root, low to high); the song loops over them. */
  chords: number[][];
  /** Bars at the start where only `intro` tracks play (the swell). */
  introBars: number;
  tracks: Track[];
}

export interface NoteEvent {
  voice: VoiceName;
  /** MIDI notes (several for a chord). Empty for unpitched drums. */
  notes: number[];
  /** 0..1 (track gain times the hit strength). */
  vel: number;
  /** Length in steps (1 + following '-' holds). */
  steps: number;
}

export const STEPS_PER_BAR = 16;

const DRUMS: ReadonlySet<VoiceName> = new Set(['kick', 'snare', 'clap', 'hat', 'openhat', 'shaker', 'rim', 'tom', 'bigdrum']);
export const isDrum = (v: VoiceName) => DRUMS.has(v);

/** Chord tone `i` of `chord`, counted upwards across octaves. */
export function chordTone(chord: number[], i: number): number {
  const n = chord.length || 1;
  return (chord[i % n] ?? 0) + 12 * Math.floor(i / n);
}

/** Every event that starts on global step `step` (0 = first step of the song, loops forever). */
export function eventsAt(song: Song, step: number): NoteEvent[] {
  const bar = Math.floor(step / STEPS_PER_BAR);
  const s = ((step % STEPS_PER_BAR) + STEPS_PER_BAR) % STEPS_PER_BAR;
  const intro = bar < song.introBars;
  const chord = song.chords[bar % song.chords.length] ?? [0];
  const out: NoteEvent[] = [];
  for (const t of song.tracks) {
    if (intro && !t.intro) continue;
    const pattern = t.bars[bar % t.bars.length] ?? '';
    const ch = pattern[s];
    if (!ch || ch === '.' || ch === '-') continue;
    let steps = 1;
    while (s + steps < STEPS_PER_BAR && pattern[s + steps] === '-') steps++;
    const gain = t.gain ?? 0.8;
    const base = song.root + 12 * (t.oct ?? 0);
    if (ch === 'x' || ch === 'o') {
      const vel = gain * (ch === 'x' ? 1 : 0.55);
      out.push({ voice: t.voice, notes: isDrum(t.voice) ? [] : chord.map(n => base + n), vel, steps });
    } else if (ch >= '0' && ch <= '9') {
      out.push({ voice: t.voice, notes: [base + chordTone(chord, Number(ch))], vel: gain, steps });
    }
  }
  return out;
}

/** Seconds per 16th step. */
export const stepSeconds = (bpm: number) => 60 / bpm / 4;

/**
 * The look-ahead clock: steps whose (swung) start time falls before `until`, from where the last
 * call stopped. `start` is the audio time of step 0. Used by player.ts every ~25 ms with
 * until = currentTime + 0.12 s.
 */
export class StepClock {
  next = 0;
  constructor(
    readonly bpm: number,
    readonly swing: number,
    public start: number,
  ) {}

  timeOf(step: number): number {
    const d = stepSeconds(this.bpm);
    return this.start + step * d + (step % 2 === 1 ? this.swing * d : 0);
  }

  /** The steps due before `until`, in order; advances the clock. Skips steps already in the past by more than `late`. */
  due(until: number, now = -Infinity, late = 0.05): { step: number; time: number }[] {
    const out: { step: number; time: number }[] = [];
    for (let guard = 0; guard < 256; guard++) {
      const time = this.timeOf(this.next);
      if (time >= until) break;
      if (time >= now - late) out.push({ step: this.next, time });
      this.next++;
    }
    return out;
  }

  /** Continue from audio time `t` without a gap (after a resume): the next step starts at `t`. */
  rebase(t: number): void {
    const d = stepSeconds(this.bpm);
    this.start = t - this.next * d;
  }
}

/** Validates a song's patterns (16 steps, known characters); returns the problems found. */
export function songProblems(song: Song): string[] {
  const bad: string[] = [];
  if (!(song.bpm >= 50 && song.bpm <= 200)) bad.push(`bpm ${song.bpm}`);
  if (!song.chords.length) bad.push('no chords');
  song.tracks.forEach((t, i) =>
    t.bars.forEach((b, j) => {
      if (b.length !== STEPS_PER_BAR) bad.push(`track ${i} (${t.voice}) bar ${j}: ${b.length} steps`);
      if (!/^[.xo0-9-]*$/.test(b)) bad.push(`track ${i} (${t.voice}) bar ${j}: bad characters`);
      if (isDrum(t.voice) && /[0-9]/.test(b)) bad.push(`track ${i} (${t.voice}) bar ${j}: notes on a drum`);
    }),
  );
  return bad;
}
