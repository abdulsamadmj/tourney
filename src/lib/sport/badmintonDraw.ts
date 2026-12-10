/**
 * Round 1 of a badminton category (docs/design/BADMINTON.md section 2): the entries in the order
 * they were entered, or shuffled, paired (1 v 2, 3 v 4...); an odd count leaves the last entry a bye
 * (a match with no away side, through without playing). Times and courts come from the category's
 * planned slots for the round, else waves on every court after the last match of the day. The
 * offline demo draws with this; the Worker's draw route follows the same rules. Plus the grouping
 * the screens use (a category's matches by round). Pure.
 */
import { rulesOf, type BadmintonCategory, type BadmintonRules, type ScheduleSlot } from './badminton';
import { matchCode, roundLabel, stageForRound } from './luckyLoser';

export type DrawOrder = 'as_entered' | 'shuffle';

/** Pairs of round 1; `null` away = a bye. */
export function roundOnePairs(entryIds: readonly string[], order: DrawOrder, rng: () => number = Math.random): [string, string | null][] {
  const ids = [...entryIds];
  if (order === 'shuffle') {
    for (let i = ids.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [ids[i], ids[j]] = [ids[j], ids[i]];
    }
  }
  const pairs: [string, string | null][] = [];
  for (let i = 0; i < ids.length; i += 2) pairs.push([ids[i], ids[i + 1] ?? null]);
  return pairs;
}

/** Rough length of a match, for spacing the schedule (5-minute steps, at least 10). */
export function matchMinutes(rules: Partial<BadmintonRules> | null | undefined): number {
  const r = rulesOf(rules);
  const perGame = r.points_to_win <= 11 ? 8 : r.points_to_win <= 15 ? 12 : 20;
  const games = r.best_of === 1 ? 1 : r.best_of === 3 ? 2.5 : 3.5;
  return Math.max(10, Math.ceil((perGame * games) / 5) * 5);
}

/**
 * When and where each of `count` matches is played: the planned slots first (in order), then waves
 * of one match per court, `minutes` apart, from `start`.
 */
export function scheduleSlots(opts: { count: number; courts: readonly string[]; planned?: readonly ScheduleSlot[] | null; start: Date; minutes: number }): ScheduleSlot[] {
  const courts = opts.courts.length ? opts.courts : ['Court 1'];
  const out: ScheduleSlot[] = [];
  const planned = (opts.planned ?? []).filter(s => s && !Number.isNaN(Date.parse(s.at)));
  for (let i = 0; i < opts.count && i < planned.length; i++) out.push({ at: new Date(planned[i].at).toISOString(), court: planned[i].court || courts[i % courts.length] });
  // After the planned ones: continue after the last planned slot (or from `start`).
  let from = opts.start.getTime();
  if (out.length) from = Math.max(from, Date.parse(out[out.length - 1].at) + opts.minutes * 60_000);
  for (let k = 0; out.length < opts.count; k++) {
    const wave = Math.floor(k / courts.length);
    out.push({ at: new Date(from + wave * opts.minutes * 60_000).toISOString(), court: courts[k % courts.length] });
  }
  return out;
}

export interface DrawnMatch {
  home_team_id: string;
  away_team_id: string | null;
  code: string;
  round: number;
  /** Bracket order inside the round (0-based). */
  position: number;
  stage: 'final' | 'semi_final' | 'quarter_final';
  category: string;
  scheduled_at: string;
  venue: string;
  is_knockout: true;
  /** A bye is through at once: completed, won by its entry. */
  status: 'scheduled' | 'completed';
  winner_team_id: string | null;
}

/** Round 1 of a category as match rows to create. */
export function drawRoundOne(opts: {
  category: BadmintonCategory;
  entryIds: readonly string[];
  order: DrawOrder;
  courts: readonly string[];
  start: Date;
  rng?: () => number;
}): DrawnMatch[] {
  const pairs = roundOnePairs(opts.entryIds, opts.order, opts.rng);
  const slots = scheduleSlots({
    count: pairs.length,
    courts: opts.courts,
    planned: opts.category.slots?.['1'] ?? null,
    start: opts.start,
    minutes: matchMinutes(opts.category.rules),
  });
  const stage = stageForRound(pairs.length);
  let slot = 0;
  return pairs.map(([home, away], position) => {
    // A bye takes no court: it is shown at the time of the round's first match.
    const s = away ? slots[slot++] : slots[0] ?? { at: opts.start.toISOString(), court: opts.courts[0] ?? 'Court 1' };
    return {
      home_team_id: home,
      away_team_id: away,
      code: matchCode(opts.category.id, 1, position),
      round: 1,
      position,
      stage,
      category: opts.category.id,
      scheduled_at: s.at,
      venue: away ? s.court : '',
      is_knockout: true,
      status: away ? 'scheduled' : 'completed',
      winner_team_id: away ? null : home,
    };
  });
}

/* ------------------------------------------------------------------ rounds for the screens */

export interface RoundMatchLike {
  id: string;
  category?: string | null;
  round?: number | null;
  code?: string | null;
  match_number: number;
  home_team_id: string | null;
  away_team_id: string | null;
}

/** The round of a badminton match: `round`, else from its code ("MS-R2-3"). */
export function roundOf(m: Pick<RoundMatchLike, 'round' | 'code'>): number {
  if (m.round && m.round > 0) return m.round;
  const r = /-R(\d+)-/.exec(m.code ?? '');
  return r ? Number(r[1]) : 1;
}

/** Position inside the round from the code ("MS-R2-3" -> 2), else the match number. */
export function positionOf(m: Pick<RoundMatchLike, 'code' | 'match_number'>): number {
  const r = /-R\d+-(\d+)$/.exec(m.code ?? '');
  return r ? Number(r[1]) - 1 : m.match_number;
}

export interface CategoryRound<M> {
  round: number;
  title: string;
  matches: M[];
}

/** A category's matches by round, in bracket order; titled "Round 1", "Semi-finals", "Final". */
export function categoryRounds<M extends RoundMatchLike>(matches: readonly M[], category: string): CategoryRound<M>[] {
  const mine = matches.filter(m => m.category === category);
  const rounds = [...new Set(mine.map(roundOf))].sort((a, b) => a - b);
  return rounds.map(round => {
    const ms = mine.filter(m => roundOf(m) === round).sort((a, b) => positionOf(a) - positionOf(b) || a.match_number - b.match_number);
    return { round, title: roundLabel(round, ms.length), matches: ms };
  });
}

/** A bye: one side only. */
export const isBye = (m: Pick<RoundMatchLike, 'home_team_id' | 'away_team_id'>) => !!m.home_team_id !== !!m.away_team_id;

/**
 * The rounds still to come after a round of `matches` matches (byes included: each sends one entry
 * on), as match counts: an odd number of winners gets the lucky loser, one winner is the champion.
 * 5 entries: round 1 has 3 (one a bye) -> [2, 1] (semi-finals, final).
 */
export function projectRounds(matches: number): number[] {
  const out: number[] = [];
  let m = matches;
  while (m > 1) {
    m = (m % 2 ? m + 1 : m) / 2;
    out.push(m);
  }
  return out;
}
