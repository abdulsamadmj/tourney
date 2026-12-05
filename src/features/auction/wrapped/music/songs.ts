/**
 * The built-in Auction Wrapped loop of each theme (pattern format: sequencer.ts). Four bars over a
 * four-chord loop, an intro of one or two bars (pads / arps only, the drums come in after), tempo
 * and instruments chosen to fit the theme.
 */
import type { Song } from './sequencer';

const FOUR = 'x...x...x...x...';
const BACKBEAT = '....x.......x...';
const HOLD = 'x---------------';

export const SONGS: Record<string, Song> = {
  /** Urgent electronic: four to the floor, ticking hats, rolling bass, minor arpeggio. */
  'deadline-day': {
    bpm: 128,
    root: 45, // A2
    chords: [[0, 3, 7], [-4, 0, 3], [3, 7, 10], [-2, 2, 5]], // Am F C G
    introBars: 2,
    tracks: [
      { voice: 'pad', bars: [HOLD], gain: 0.32, intro: true },
      { voice: 'arp', bars: ['0123210301232103'], oct: 1, gain: 0.32, intro: true },
      { voice: 'kick', bars: [FOUR], gain: 0.95 },
      { voice: 'clap', bars: [BACKBEAT], gain: 0.55 },
      { voice: 'hat', bars: ['o.x.o.x.o.x.o.x.', 'o.x.o.x.o.x.oxxx'], gain: 0.35 },
      { voice: 'bass', bars: ['0.0.0.0.0.0.0.0.', '0.0.0.0.0.0.0.03'], oct: -1, gain: 0.6 },
    ],
  },

  /** Brass-band stomp: bass drum on one and three, oompah tuba, brass chords and a tune. */
  'matchday-press': {
    bpm: 104,
    root: 46, // Bb2
    chords: [[0, 4, 7], [5, 9, 12], [7, 11, 14], [0, 4, 7]], // Bb Eb F Bb
    introBars: 1,
    tracks: [
      { voice: 'pad', bars: [HOLD], gain: 0.22, intro: true },
      { voice: 'brass', bars: ['x---------------', '................', '................', '................'], gain: 0.4, intro: true },
      { voice: 'bigdrum', bars: ['x.......x.......'], gain: 0.85 },
      { voice: 'snare', bars: [BACKBEAT, BACKBEAT, BACKBEAT, '....x.......xoxo'], gain: 0.5 },
      { voice: 'tuba', bars: ['0.......2.......'], oct: -1, gain: 0.65 },
      { voice: 'stab', bars: ['....x-......x-..'], gain: 0.35 },
      { voice: 'brass', bars: ['0---1-2-3---2---', '2---1-0-1---2---', '1-2-3---2-1-0---', '0-0-1-2-0-------'], oct: 1, gain: 0.4 },
    ],
  },

  /** Cinematic strings: spiccato ostinato, sustained strings, timpani, a slow line on top. */
  hammer: {
    bpm: 84,
    root: 38, // D2
    chords: [[0, 3, 7], [-4, 0, 3], [5, 8, 12], [7, 11, 14]], // Dm Bb Gm A
    introBars: 2,
    tracks: [
      { voice: 'strings', bars: [HOLD], gain: 0.4, intro: true },
      { voice: 'arp', bars: ['0.0.1.0.2.0.1.0.'], oct: 1, gain: 0.26, intro: true },
      { voice: 'sub', bars: ['0---------------'], oct: -1, gain: 0.5 },
      { voice: 'bigdrum', bars: ['x...............', 'x...............', 'x...............', 'x.......x...x.x.'], gain: 0.85 },
      { voice: 'tom', bars: ['........x...o.o.'], gain: 0.55 },
      { voice: 'strings', bars: ['2-------1---0---', '1-------2---3---', '2-------1---0---', '1---------------'], oct: 1, gain: 0.32 },
    ],
  },

  /** Fashion house: four to the floor, open hats on the off-beat, syncopated chord stabs, sub bass. */
  'kit-launch': {
    bpm: 122,
    root: 41, // F2
    chords: [[0, 3, 7], [-4, 0, 3], [3, 7, 10], [-2, 2, 5]], // Fm Db Ab Eb
    introBars: 2,
    tracks: [
      { voice: 'pad', bars: [HOLD], gain: 0.3, intro: true },
      { voice: 'pluck', bars: ['...0...2...1...3'], oct: 2, gain: 0.3, intro: true },
      { voice: 'kick', bars: [FOUR], gain: 0.95 },
      { voice: 'openhat', bars: ['..x...x...x...x.'], gain: 0.32 },
      { voice: 'shaker', bars: ['.o.o.o.o.o.o.o.o'], gain: 0.22 },
      { voice: 'clap', bars: [BACKBEAT], gain: 0.5 },
      { voice: 'sub', bars: ['..0...0...0..00.'], oct: -1, gain: 0.6 },
      { voice: 'stab', bars: ['x..x..x...x..x..'], oct: 1, gain: 0.32 },
    ],
  },

  /** Lounge / airport: swung brushes, electric-piano sevenths, a walking bass, the two-note chime. */
  solari: {
    bpm: 92,
    swing: 0.28,
    root: 48, // C3
    chords: [[0, 4, 7, 11], [-3, 0, 4, 7], [2, 5, 9, 12], [-5, -1, 2, 5]], // Cmaj7 Am7 Dm7 G7
    introBars: 1,
    tracks: [
      { voice: 'chime', bars: ['2---1-----------', '................', '................', '................'], oct: 2, gain: 0.4, intro: true },
      { voice: 'keys', bars: ['x-----x---x-----'], gain: 0.34, intro: true },
      { voice: 'bass', bars: ['0---1---2---3---'], oct: -1, gain: 0.5 },
      { voice: 'kick', bars: ['o.......o.......'], gain: 0.5 },
      { voice: 'rim', bars: [BACKBEAT], gain: 0.35 },
      { voice: 'shaker', bars: ['o.o.o.o.o.o.o.o.'], gain: 0.2 },
      { voice: 'pluck', bars: ['....3-2-1-------', '........2-1-0---', '....3-4-3-2-----', '........1-2-3---'], oct: 1, gain: 0.3 },
    ],
  },

  /** Driving synth: galloping 16th bass, four-on-the-floor, a 3-against-4 arpeggio and a lead. */
  'pit-wall': {
    bpm: 138,
    root: 40, // E2
    chords: [[0, 3, 7], [-4, 0, 3], [3, 7, 10], [-2, 2, 5]], // Em C G D
    introBars: 2,
    tracks: [
      { voice: 'pad', bars: [HOLD], gain: 0.28, intro: true },
      { voice: 'arp', bars: ['0120120120120123'], oct: 1, gain: 0.28, intro: true },
      { voice: 'kick', bars: [FOUR], gain: 0.95 },
      { voice: 'snare', bars: [BACKBEAT], gain: 0.5 },
      { voice: 'openhat', bars: ['..x...x...x...x.'], gain: 0.25 },
      { voice: 'hat', bars: ['oooooooooooooooo'], gain: 0.14 },
      { voice: 'bass', bars: ['0030003000300030'], oct: -1, gain: 0.55 },
      { voice: 'lead', bars: ['3-------2---1---', '2-------1---0---', '1-------2---3---', '4-------3-------'], oct: 1, gain: 0.28 },
    ],
  },

  /** Playful plucks: a bouncy marimba tune, off-beat plucked chords, pizzicato bass, light kit. */
  tinker: {
    bpm: 112,
    swing: 0.14,
    root: 43, // G2
    chords: [[0, 4, 7], [-3, 0, 4], [5, 9, 12], [7, 11, 14]], // G Em C D
    introBars: 1,
    tracks: [
      { voice: 'marimba', bars: ['0.2.3.2.4...3.2.', '0.1.2.1.3...2.1.', '2.3.4.3.2...1.0.', '1.2.3...4.3.2.1.'], oct: 1, gain: 0.42, intro: true },
      { voice: 'pluck', bars: ['..x...x...x...x.'], gain: 0.26 },
      { voice: 'bass', bars: ['0.....2.0...2...'], oct: -1, gain: 0.45 },
      { voice: 'kick', bars: ['x.....x.x.......'], gain: 0.6 },
      { voice: 'clap', bars: [BACKBEAT], gain: 0.42 },
      { voice: 'shaker', bars: ['.o.o.o.o.o.o.o.o'], gain: 0.22 },
    ],
  },

  /** The terrace: a big bass drum and snare, crowd claps, a chant-like synth line over low brass. */
  'home-colours': {
    bpm: 100,
    root: 38, // D2
    chords: [[0, 4, 7], [5, 9, 12], [7, 11, 14], [0, 4, 7]], // D G A D
    introBars: 1,
    tracks: [
      { voice: 'pad', bars: [HOLD], gain: 0.24, intro: true },
      { voice: 'bigdrum', bars: [FOUR, 'x...x...x.x.x...'], gain: 0.9, intro: true },
      { voice: 'snare', bars: ['....x.......x.o.'], gain: 0.42 },
      { voice: 'clap', bars: [BACKBEAT], gain: 0.55 },
      { voice: 'tuba', bars: ['0.......2.......'], oct: -1, gain: 0.5 },
      { voice: 'chant', bars: ['2---2---2-1-0---', '0---0---0-1-2---', '1---1---1-2-3---', '2---1---0-------'], oct: 1, gain: 0.34 },
    ],
  },
};

/** The song of a theme (the default theme's when it has none). */
export function songFor(themeId: string): Song {
  return SONGS[themeId] ?? SONGS['deadline-day'];
}
