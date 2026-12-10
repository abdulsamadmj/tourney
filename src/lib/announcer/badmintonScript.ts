/**
 * The badminton big screen's narrator (docs/design/BADMINTON.md section 3): short English lines for
 * its moments (now on court, a game won, game and match, up next, a round drawn, the champions).
 * Same rules as the match-day script (matchScript.ts): pure, 3-4 variants per moment, parts split
 * on "|", one "!" per part at most, no gendered pronouns, numbers spelled out. Points are read the
 * badminton way, the game's winner first: "twenty-one fifteen". Never Malayalam.
 */
import { numberWords } from './numbers';
import { ordinalWord } from './matchScript';

/** "twenty-one fifteen" (winner's points first). */
export const pointsWords = (a: number, b: number) => `${numberWords(Math.max(a, b))} ${numberWords(Math.min(a, b))}`;

/** Every game of a match, the winner's points first: "twenty-one eighteen, fifteen twenty-one, twenty-one nineteen". */
export function gamesWords(games: { home: number; away: number }[], winnerIsHome: boolean): string {
  return games
    .filter(g => g.home || g.away)
    .map(g => (winnerIsHome ? `${numberWords(g.home)} ${numberWords(g.away)}` : `${numberWords(g.away)} ${numberWords(g.home)}`))
    .join(', ');
}

export interface BdStartCtx {
  home: string;
  away: string;
  /** "Court one" (spoken), null when unknown. */
  court: string | null;
  /** "Men's Singles". */
  category: string | null;
  /** "semi-finals" (lower case, spoken), null when unknown. */
  round: string | null;
}

export interface BdGameCtx {
  winner: string;
  /** The winner is a pair (doubles): "Anu and Meera lead", else "Arjun leads". */
  pair?: boolean;
  loser: string;
  /** 1-based. */
  game: number;
  /** "twenty-one fifteen". */
  points: string;
  /** Games won after it, the game's winner first. */
  games: [number, number];
}

export interface BdMatchCtx {
  winner: string;
  /** The winner is a pair (doubles). */
  pair?: boolean;
  loser: string;
  /** Every game, winner first ("twenty-one eighteen, twenty-one fifteen"); one game: the points. */
  line: string;
  /** The round the winner goes into ("the final", "the semi-finals"), null for the final. */
  into: string | null;
  /** This was the category's final. */
  final: boolean;
  category: string | null;
}

export interface BdNextCtx {
  home: string;
  away: string;
  court: string | null;
  /** "four forty PM" style is left to the voice: the 12-hour time as text ("4:40 PM"). */
  time: string | null;
  category: string | null;
}

export interface BdRoundCtx {
  category: string;
  /** "semi-finals", "final", "round two". */
  round: string;
  final: boolean;
  count: number;
  first: { home: string; away: string } | null;
  /** The lucky loser coming back in, if any. */
  lucky: string | null;
  /** The lucky loser is a pair (doubles). */
  luckyPair?: boolean;
}

export interface BdChampionCtx {
  category: string;
  winner: string;
  /** A pair (doubles): "are the champions". */
  doubles: boolean;
  runnerUp: string | null;
}

export interface BdMomentCtx {
  start: BdStartCtx;
  game: BdGameCtx;
  match: BdMatchCtx;
  next: BdNextCtx;
  round: BdRoundCtx;
  champion: BdChampionCtx;
}

export type BdMomentId = keyof BdMomentCtx;
export type BadmintonScript = { [K in BdMomentId]: (c: BdMomentCtx[K]) => string[] };

const join = (...parts: (string | null | undefined | false)[]) => parts.filter(Boolean).join('|');
/** The verb for a pair (doubles: "take") or one player (singles: "takes"). */
const verb = (pair: boolean | undefined, plural: string, singular: string) => (pair ? plural : singular);
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export const badmintonScript: BadmintonScript = {
  start: c => {
    const what = [c.category, c.round].filter(Boolean).join(', ');
    const where = c.court ? `on ${c.court}` : null;
    return [
      join(`Now ${where ?? 'on court'}…`, `${c.home} against ${c.away}.`, what ? `${what}.` : null),
      join(what ? `${cap(what)}.` : `Here we go.`, `${c.home} and ${c.away}${where ? `, ${where}` : ''}.`),
      join(`Play!`, `${c.home} against ${c.away}${where ? `, ${where}` : ''}.`),
      join(`${c.home} take on ${c.away}.`, what ? `${what}.` : null, where ? `${cap(where)}.` : null),
    ];
  },
  game: c => {
    const nth = ordinalWord(c.game);
    const [w, l] = c.games;
    const standing = w === l ? `${cap(numberWords(w))} game all.` : `${c.winner} ${verb(c.pair, 'lead', 'leads')} by ${numberWords(w)} game${w === 1 ? '' : 's'} to ${l === 0 ? 'love' : numberWords(l)}.`;
    return [
      join(`Game!`, `${c.winner} ${verb(c.pair, 'take', 'takes')} the ${nth}, ${c.points}.`, standing),
      join(`The ${nth} game goes to ${c.winner}, ${c.points}.`, standing),
      join(`${c.winner} ${verb(c.pair, 'win', 'wins')} the ${nth} game, ${c.points}.`, standing),
    ];
  },
  match: c => {
    const into = c.final ? null : c.into ? `Into ${c.into}!` : null;
    const beat = verb(c.pair, 'beat', 'beats');
    return [
      join(`Game and match!`, `${c.winner} ${beat} ${c.loser}, ${c.line}.`, into),
      join(`It's over!`, `${c.winner} ${verb(c.pair, 'win', 'wins')}, ${c.line}.`, into),
      join(`${c.winner} ${verb(c.pair, 'take', 'takes')} the match, ${c.line}.`, into),
      join(`Match point… converted!`, `${c.winner} ${beat} ${c.loser}.`, into),
    ];
  },
  next: c => {
    const where = c.court ? `on ${c.court}` : 'next';
    const when = c.time ? `at ${c.time}` : null;
    return [
      join(`Up next ${where}:`, `${c.home} against ${c.away}${when ? `, ${when}` : ''}.`),
      join(`Next ${c.court ? `on ${c.court}` : 'up'},`, `${c.home} against ${c.away}.`, c.category ? `${c.category}.` : null),
      join(`Coming up${c.court ? ` on ${c.court}` : ''}…`, `${c.home} against ${c.away}.`),
    ];
  },
  round: c => {
    const first = c.first ? `${c.first.home} against ${c.first.away}` : null;
    const lucky = c.lucky ? `${c.lucky} ${verb(c.luckyPair, 'come', 'comes')} back in as the lucky loser.` : null;
    if (c.final)
      return [
        join(`The ${c.category} final is set!`, first ? `${first}.` : null),
        join(`It's the ${c.category} final.`, first ? `${first} for the title.` : null),
        join(`${c.category}: the final!`, first ? `${first}.` : null, lucky),
      ];
    return [
      join(`The ${c.category} ${c.round} are drawn!`, lucky, first ? `${cap(first)} first.` : null),
      join(`Here are the ${c.category} ${c.round}.`, first ? `First up, ${first}.` : null, lucky),
      join(`${c.category}, ${c.round}.`, `${cap(numberWords(c.count))} match${c.count === 1 ? '' : 'es'} to play.`, lucky),
    ];
  },
  champion: c => {
    const title = c.doubles ? `the ${c.category} champions` : `the ${c.category} champion`;
    const be = c.doubles ? 'are' : 'is';
    return [
      join(`${c.winner} ${be} ${title}!`),
      join(`Champion${c.doubles ? 's' : ''}!`, `${c.winner} ${verb(c.doubles, 'win', 'wins')} the ${c.category}.`),
      join(`The ${c.category} title goes to ${c.winner}!`, c.runnerUp ? `Hard luck, ${c.runnerUp}.` : null),
    ];
  },
};

/** Run a moment's script (null when it throws or says nothing). */
export function badmintonVariants<K extends BdMomentId>(moment: K, ctx: BdMomentCtx[K], script: BadmintonScript = badmintonScript): string[] {
  try {
    const out = (script[moment] as (c: BdMomentCtx[K]) => string[])(ctx);
    return Array.isArray(out) ? out.filter(Boolean) : [];
  } catch {
    return [];
  }
}
