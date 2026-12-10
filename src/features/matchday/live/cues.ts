/**
 * The recorded sounds of the live match moments, as cue sheets: which file plays when (seconds from
 * the moment's impact), how loud and for how long. Pure data, read by the big screen (sfx.ts plays
 * them through the shared sfx engine) and by the WhatsApp clips (tools/wa-live mixes the same cues
 * under its recording of the moment), so both sound the same.
 *
 * Shared match sounds: public/assets/sfx/match (real referee whistle, a 58,000-strong stadium crowd,
 * applause; CC0 / public domain, see CREDITS.md there). Each theme adds its own goal accent and
 * crowd from its pack (public/assets/sfx/<theme>, CC0), so a goal in Home Colours has the arena
 * horn and in Hammer the brass fanfare.
 */
import type { MomentKind } from './model';

export interface MomentCue {
  /** Path under the site root, e.g. `assets/sfx/match/whistle-long.mp3`. */
  src: string;
  /** Seconds from the impact (may be negative: the whistle before the card). */
  at: number;
  /** Peak gain 0..1. */
  gain: number;
  /** Start this far into the file (s). */
  offset?: number;
  /** Play at most this long (s), faded out at the end. */
  duration?: number;
  /** What it is: the WhatsApp clips can leave the crowd out (tools/wa-live config `crowd: false`). */
  layer: 'whistle' | 'crowd' | 'accent' | 'hit';
}

const M = 'assets/sfx/match/';
export const MATCH_SAMPLES = {
  whistleShort: `${M}whistle-short.mp3`,
  whistleLong: `${M}whistle-long.mp3`,
  whistleHalfTime: `${M}whistle-half-time.mp3`,
  whistleFullTime: `${M}whistle-full-time.mp3`,
  crowd: `${M}crowd-bed.mp3`,
  react: `${M}crowd-react.mp3`,
  applause: `${M}applause.mp3`,
  boom: `${M}boom.mp3`,
  crest: `${M}crest.mp3`,
  whoosh: `${M}whoosh.mp3`,
  slam: `${M}slam.mp3`,
} as const;

interface ThemeSounds {
  /** The goal roar. */
  roar: string;
  /** The theme's accent on a goal and the full-time result (horn, fanfare, sting…). */
  accent: string | null;
  accentGain: number;
}

const HOME_ROAR = 'assets/sfx/home-colours/roar.mp3';
const THEME_SOUNDS: Record<string, ThemeSounds> = {
  'home-colours': { roar: HOME_ROAR, accent: 'assets/sfx/home-colours/horn.mp3', accentGain: 0.7 },
  'deadline-day': { roar: 'assets/sfx/deadline-day/roar.mp3', accent: 'assets/sfx/deadline-day/sting.mp3', accentGain: 0.6 },
  hammer: { roar: HOME_ROAR, accent: 'assets/sfx/hammer/fanfare.mp3', accentGain: 0.55 },
  'kit-launch': { roar: HOME_ROAR, accent: 'assets/sfx/kit-launch/bass.mp3', accentGain: 0.7 },
  'matchday-press': { roar: HOME_ROAR, accent: 'assets/sfx/matchday-press/fanfare.mp3', accentGain: 0.6 },
  'pit-wall': { roar: 'assets/sfx/pit-wall/crowd.mp3', accent: null, accentGain: 0 },
  solari: { roar: HOME_ROAR, accent: 'assets/sfx/solari/chime.mp3', accentGain: 0.6 },
  tinker: { roar: HOME_ROAR, accent: 'assets/sfx/tinker/popper.mp3', accentGain: 0.7 },
};
const DEFAULT_THEME = THEME_SOUNDS['home-colours'];

export const themeSounds = (theme: string | null | undefined): ThemeSounds => (theme && THEME_SOUNDS[theme]) || DEFAULT_THEME;

/**
 * The cue sheet of a moment (empty: the moment keeps its synth sound). `second` is the second beat
 * (scorer card, full-time result) in seconds from the impact; `scored` a shoot-out kick's result.
 */
export function momentCues(kind: MomentKind, o: { theme?: string | null; second?: number; scored?: boolean } = {}): MomentCue[] {
  const t = themeSounds(o.theme);
  const S = MATCH_SAMPLES;
  const accent = (at: number, k = 1): MomentCue[] => (t.accent ? [{ src: t.accent, at, gain: t.accentGain * k, layer: 'accent' }] : []);
  const second = o.second ?? 1.8;
  switch (kind) {
    case 'goal':
    case 'penalty_goal':
      return [
        { src: S.crowd, at: -0.6, gain: 0.32, offset: 2, duration: 7.2, layer: 'crowd' },
        { src: S.boom, at: 0, gain: 0.8, layer: 'hit' },
        { src: t.roar, at: 0, gain: 0.95, layer: 'crowd' },
        ...accent(0.05),
        { src: S.react, at: 0.9, gain: 0.55, offset: 3, duration: 4.5, layer: 'crowd' },
        { src: S.boom, at: second, gain: 0.5, layer: 'hit' },
        { src: t.roar, at: second - 0.2, gain: 0.55, layer: 'crowd' },
        { src: S.applause, at: second, gain: 0.4, duration: 4, layer: 'crowd' },
      ];
    case 'own_goal':
      return [
        { src: S.crowd, at: -0.6, gain: 0.3, offset: 2, duration: 6.6, layer: 'crowd' },
        { src: S.boom, at: 0, gain: 0.6, layer: 'hit' },
        { src: S.react, at: 0, gain: 0.9, duration: 5, layer: 'crowd' },
        { src: t.roar, at: 0.3, gain: 0.45, layer: 'crowd' },
      ];
    case 'kickoff':
      return [
        { src: S.whistleLong, at: 0, gain: 0.85, layer: 'whistle' },
        { src: S.crowd, at: -0.5, gain: 0.45, offset: 6, duration: 4.2, layer: 'crowd' },
        { src: S.applause, at: 0.35, gain: 0.35, duration: 3, layer: 'crowd' },
      ];
    case 'half_time':
      return [
        { src: S.whistleHalfTime, at: 0, gain: 0.85, layer: 'whistle' },
        { src: S.crowd, at: -0.5, gain: 0.35, offset: 10, duration: 5.2, layer: 'crowd' },
        { src: S.applause, at: 1.1, gain: 0.45, duration: 4, layer: 'crowd' },
      ];
    case 'full_time':
      return [
        { src: S.whistleFullTime, at: 0, gain: 0.85, layer: 'whistle' },
        { src: S.crowd, at: -0.5, gain: 0.35, offset: 12, duration: 3, layer: 'crowd' },
        { src: t.roar, at: second, gain: 0.85, layer: 'crowd' },
        ...accent(second + 0.05, 0.9),
        { src: S.applause, at: second + 0.1, gain: 0.6, duration: 5, layer: 'crowd' },
      ];
    case 'red':
      return [
        { src: S.whistleShort, at: -0.4, gain: 0.85, layer: 'whistle' },
        { src: S.boom, at: 0, gain: 0.7, layer: 'hit' },
        { src: S.react, at: 0.1, gain: 0.75, offset: 2.5, duration: 3.6, layer: 'crowd' },
      ];
    case 'yellow':
      return [
        { src: S.whistleShort, at: -0.35, gain: 0.8, layer: 'whistle' },
        { src: S.react, at: 0.1, gain: 0.35, offset: 3, duration: 2.4, layer: 'crowd' },
      ];
    case 'penalty_miss':
    case 'woodwork':
      return [{ src: S.react, at: 0, gain: 0.85, offset: 3, duration: 3.4, layer: 'crowd' }];
    case 'save':
    case 'chance':
      return [{ src: S.react, at: 0, gain: 0.55, offset: 3, duration: 2.6, layer: 'crowd' }];
    case 'shootout':
      return o.scored == null ? [] : o.scored ? [{ src: t.roar, at: 0.15, gain: 0.7, layer: 'crowd' }] : [{ src: S.react, at: 0.15, gain: 0.7, offset: 3, duration: 2.4, layer: 'crowd' }];
    default:
      return [];
  }
}

/**
 * The champions clip (the champions board): the net-boom hit, the theme's accent and a confetti
 * cannon as the board lands, the crowd under it. (The knockout reveal carries its own score.)
 */
export function championsCues(theme?: string | null): MomentCue[] {
  const t = themeSounds(theme);
  return [
    { src: MATCH_SAMPLES.boom, at: 0.35, gain: 0.85, layer: 'hit' },
    ...(t.accent ? [{ src: t.accent, at: 0.4, gain: t.accentGain, layer: 'accent' as const }] : []),
    { src: CONFETTI, at: 0.45, gain: 0.8, layer: 'accent' },
    { src: t.roar, at: 0.4, gain: 0.8, layer: 'crowd' },
    { src: MATCH_SAMPLES.applause, at: 0.6, gain: 0.55, duration: 6, layer: 'crowd' },
  ];
}

/** "Up next": a hit and the theme's accent as the teams clash, a whistle and a hit as the time lands. */
export function upNextCues(theme: string | null | undefined, second: number, lineups: number | null = null): MomentCue[] {
  const t = themeSounds(theme);
  return [
    // the lineups beat: a softer hit as the pitches come up
    ...(lineups != null ? [{ src: MATCH_SAMPLES.boom, at: lineups, gain: 0.45, layer: 'hit' as const }] : []),
    { src: MATCH_SAMPLES.boom, at: 0, gain: 0.75, layer: 'hit' },
    ...(t.accent ? [{ src: t.accent, at: 0.05, gain: t.accentGain * 0.85, layer: 'accent' as const }] : []),
    { src: MATCH_SAMPLES.whistleShort, at: second - 0.05, gain: 0.55, layer: 'whistle' },
    { src: MATCH_SAMPLES.boom, at: second, gain: 0.5, layer: 'hit' },
    { src: MATCH_SAMPLES.crowd, at: -0.4, gain: 0.3, offset: 6, duration: 5, layer: 'crowd' },
  ];
}

/** Confetti cannon (Tinker's pack, CC0). */
const CONFETTI = 'assets/sfx/tinker/popper.mp3';

/** Every file a theme's moments use (to fetch ahead). */
export function momentSampleUrls(theme?: string | null): string[] {
  const t = themeSounds(theme);
  return [...Object.values(MATCH_SAMPLES), t.roar, ...(t.accent ? [t.accent] : [])];
}

/**
 * The lineup reveal's sounds (reveal.ts plan, `at` = seconds from the impact to the reveal's start):
 * each crest's swell and bass hit, then a whoosh and a slam for every player who lands, louder
 * through the squad.
 */
export function lineupRevealCues(plan: { home: { crestAt: number; players: number[] }; away: { crestAt: number; players: number[] } }, at: number): MomentCue[] {
  const out: MomentCue[] = [];
  for (const side of [plan.home, plan.away]) {
    out.push({ src: MATCH_SAMPLES.crest, at: at + side.crestAt / 1000 - 0.38, gain: 0.8, layer: 'hit' });
    side.players.forEach((ms, i) => {
      const power = side.players.length > 1 ? i / (side.players.length - 1) : 1;
      out.push({ src: MATCH_SAMPLES.whoosh, at: at + ms / 1000 - 0.32, gain: 0.35, layer: 'hit' });
      out.push({ src: MATCH_SAMPLES.slam, at: at + ms / 1000 + 0.05, gain: 0.55 + 0.3 * power, layer: 'hit' });
    });
  }
  return out;
}

/* ------------------------------------------------------------------ badminton
 * Indoors: no whistle and no stadium roar up front. The hall's applause carries the big beats, the
 * net-boom hits each impact, and every theme's accent marks a game, a result and the champions.
 */

/** Every file the badminton moments use (to fetch ahead). */
export const badmintonSampleUrls = (theme?: string | null): string[] => [...momentSampleUrls(theme), CONFETTI];

/**
 * A badminton match moment (BadmintonMoment.tsx): `start` (now on court: the entries clash),
 * `game` (a game won: the hit, then the applause as the game score lands at `second`), `match`
 * (game and match: the hit, then the winner's beat at `second` with the theme's accent and the hall
 * on its feet). Seconds from the impact.
 */
export function badmintonCues(kind: 'start' | 'game' | 'match', o: { theme?: string | null; second?: number } = {}): MomentCue[] {
  const t = themeSounds(o.theme);
  const S = MATCH_SAMPLES;
  const accent = (at: number, k = 1): MomentCue[] => (t.accent ? [{ src: t.accent, at, gain: t.accentGain * k, layer: 'accent' }] : []);
  const second = o.second ?? 1.6;
  switch (kind) {
    case 'start':
      return [
        { src: S.whoosh, at: -0.34, gain: 0.5, layer: 'hit' },
        { src: S.boom, at: 0, gain: 0.75, layer: 'hit' },
        ...accent(0.05, 0.7),
        { src: S.crowd, at: -0.5, gain: 0.22, offset: 6, duration: 4.2, layer: 'crowd' },
        { src: S.applause, at: 0.3, gain: 0.5, duration: 3.4, layer: 'crowd' },
      ];
    case 'game':
      return [
        { src: S.whoosh, at: -0.3, gain: 0.45, layer: 'hit' },
        { src: S.boom, at: 0, gain: 0.8, layer: 'hit' },
        ...accent(0.04, 0.8),
        { src: S.react, at: 0.05, gain: 0.45, offset: 3, duration: 2.6, layer: 'crowd' },
        { src: S.slam, at: second, gain: 0.6, layer: 'hit' },
        { src: S.applause, at: second - 0.1, gain: 0.55, duration: 3.6, layer: 'crowd' },
      ];
    case 'match':
      return [
        { src: S.whoosh, at: -0.32, gain: 0.5, layer: 'hit' },
        { src: S.boom, at: 0, gain: 0.85, layer: 'hit' },
        { src: S.react, at: 0.05, gain: 0.6, offset: 3, duration: 3, layer: 'crowd' },
        { src: S.crest, at: second - 0.38, gain: 0.7, layer: 'hit' },
        { src: S.boom, at: second, gain: 0.6, layer: 'hit' },
        ...accent(second + 0.05),
        { src: CONFETTI, at: second + 0.1, gain: 0.6, layer: 'accent' },
        { src: t.roar, at: second, gain: 0.5, layer: 'crowd' },
        { src: S.applause, at: second + 0.05, gain: 0.7, duration: 5, layer: 'crowd' },
      ];
  }
}

/** Players slamming in one by one (an entry's photos): a whoosh before each, a slam as it lands, louder through the list. `at`: seconds from the impact. */
export function slamCues(at: number[]): MomentCue[] {
  return at.flatMap((s, i) => {
    const power = at.length > 1 ? i / (at.length - 1) : 1;
    return [
      { src: MATCH_SAMPLES.whoosh, at: s - 0.32, gain: 0.35, layer: 'hit' as const },
      { src: MATCH_SAMPLES.slam, at: s + 0.03, gain: 0.55 + 0.3 * power, layer: 'hit' as const },
    ];
  });
}

/** Badminton "Up next on Court N": the clash, each player slamming in (`slams`), the time stamped (`second`). */
export function badmintonUpNextCues(theme: string | null | undefined, second: number, slams: number[]): MomentCue[] {
  const t = themeSounds(theme);
  return [
    { src: MATCH_SAMPLES.boom, at: 0, gain: 0.7, layer: 'hit' },
    ...(t.accent ? [{ src: t.accent, at: 0.05, gain: t.accentGain * 0.75, layer: 'accent' as const }] : []),
    ...slamCues(slams),
    { src: MATCH_SAMPLES.boom, at: second, gain: 0.5, layer: 'hit' },
    { src: MATCH_SAMPLES.crowd, at: -0.4, gain: 0.2, offset: 6, duration: 5, layer: 'crowd' },
  ];
}

/**
 * The next round drawn (BadmintonRoundReveal): the title's hit and accent at the impact, then per
 * pairing (`locks`, seconds from the impact) the swell, the clash and the stamp of its time; the
 * hall's applause as the whole round settles (`outro`).
 */
export function badmintonRoundCues(theme: string | null | undefined, locks: number[], outro: number): MomentCue[] {
  const t = themeSounds(theme);
  const out: MomentCue[] = [
    { src: MATCH_SAMPLES.boom, at: 0, gain: 0.8, layer: 'hit' },
    ...(t.accent ? [{ src: t.accent, at: 0.04, gain: t.accentGain * 0.8, layer: 'accent' as const }] : []),
  ];
  locks.forEach((s, i) => {
    out.push({ src: MATCH_SAMPLES.whoosh, at: s - 0.36, gain: 0.4, layer: 'hit' });
    out.push({ src: MATCH_SAMPLES.slam, at: s, gain: 0.6 + (locks.length > 1 ? (0.25 * i) / (locks.length - 1) : 0.25), layer: 'hit' });
    out.push({ src: MATCH_SAMPLES.boom, at: s + 0.32, gain: 0.32, layer: 'hit' });
  });
  out.push({ src: MATCH_SAMPLES.applause, at: outro, gain: 0.55, duration: 4, layer: 'crowd' });
  return out;
}

/** The board's GAME POINT / MATCH POINT flag landing: the hall murmurs, a soft hit (match point: louder). */
export function badmintonPressureCues(kind: 'game_point' | 'match_point'): MomentCue[] {
  const k = kind === 'match_point' ? 1 : 0.6;
  return [
    { src: MATCH_SAMPLES.boom, at: 0, gain: 0.35 * k, layer: 'hit' },
    { src: MATCH_SAMPLES.react, at: 0.05, gain: 0.4 * k, offset: 3, duration: 2.2, layer: 'crowd' },
  ];
}

/** A category's champions: the swell before the lockup lands, the champions board's cues, a longer applause under them. */
export function badmintonChampionCues(theme?: string | null): MomentCue[] {
  return [{ src: MATCH_SAMPLES.crest, at: -0.38, gain: 0.8, layer: 'hit' }, ...championsCues(theme).map(c => ({ ...c, at: c.at - 0.35 })), { src: MATCH_SAMPLES.applause, at: 3, gain: 0.45, duration: 5, layer: 'crowd' }];
}
