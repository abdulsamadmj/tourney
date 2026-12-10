/**
 * A badminton category's draw and its rounds (docs/design/BADMINTON.md, section 2.2 and 2.4), pure:
 * the Worker (worker/sport/badmintonFlow.ts) and the offline demo plan with these and write the
 * result.
 *
 * - planDraw: round 1 of a category from its entries: pairs in order, an odd count gives the last
 *   entry a bye (a match with no away side, completed at once with the entry as winner). Times and
 *   courts from the category's `slots['1']`, else courts in turn after the latest scheduled match.
 * - planProgress: after a result, when every match of the category's latest round is done
 *   (roundDone, byes count), the next round from nextRound (lucky loser) or the champion.
 * - championsOf: every category's champion from its matches (the final's winner).
 */
import { categoryOf, parseScore, totalPoints, type BadmintonCategory, type BadmintonSettings, type ScheduleSlot } from './badminton';
import { matchCode, nextRound, roundDone, stageForRound, type RoundMatch } from './luckyLoser';

/** The match columns this module reads. */
export interface CategoryMatchRow {
  id: string;
  category?: string | null;
  round?: number | null;
  code?: string | null;
  match_number?: number | null;
  home_team_id: string | null;
  away_team_id: string | null;
  winner_team_id?: string | null;
  status: string;
  score_detail?: unknown;
  scheduled_at?: string | null;
}

/** A match to create. */
export interface PlannedMatch {
  code: string;
  category: string;
  round: number;
  /** 0-based position in the round (bracket order). */
  position: number;
  stage: 'final' | 'semi_final' | 'quarter_final';
  home_team_id: string;
  away_team_id: string | null;
  match_number: number;
  scheduled_at: string | null;
  venue: string | null;
  /** 'completed' for a bye (winner_team_id = the entry). */
  status: 'scheduled' | 'completed';
  winner_team_id: string | null;
}

/** Minutes between the latest scheduled match and the next one when no slot is planned. */
export const FALLBACK_GAP_MINUTES = 15;

const CODE_RE = /-R(\d+)-(\d+)$/;

/** Round of a match (the column, else its code "MS-R2-3"). */
export function roundOf(m: Pick<CategoryMatchRow, 'round' | 'code'>): number {
  if (typeof m.round === 'number' && m.round >= 1) return m.round;
  const x = m.code ? CODE_RE.exec(m.code) : null;
  return x ? Number(x[1]) : 1;
}

/** The category's matches by round, each round in bracket order (code position, then match number). */
export function roundsOf(matches: readonly CategoryMatchRow[], category: string): Map<number, CategoryMatchRow[]> {
  const pos = (m: CategoryMatchRow) => {
    const x = m.code ? CODE_RE.exec(m.code) : null;
    return x ? Number(x[2]) - 1 : Number.MAX_SAFE_INTEGER;
  };
  const out = new Map<number, CategoryMatchRow[]>();
  for (const m of matches) {
    if (m.category !== category) continue;
    const r = roundOf(m);
    out.set(r, [...(out.get(r) ?? []), m]);
  }
  for (const list of out.values()) list.sort((a, b) => pos(a) - pos(b) || (a.match_number ?? 0) - (b.match_number ?? 0));
  return out;
}

/** The latest round of a category (0 when it has no match). */
export function latestRound(matches: readonly CategoryMatchRow[], category: string): number {
  return Math.max(0, ...[...roundsOf(matches, category).keys()]);
}

/** Whether a later round than `round` exists in the category (its result can no longer change). */
export const laterRoundExists = (matches: readonly CategoryMatchRow[], category: string | null | undefined, round: number) =>
  !!category && matches.some(m => m.category === category && roundOf(m) > round);

/** A round's matches for luckyLoser (a cancelled match counts as a bye of nobody: no winner). */
export function toRoundMatches(round: readonly CategoryMatchRow[]): RoundMatch[] {
  return round.map((m, i) => {
    const pts = m.score_detail != null ? totalPoints(parseScore(m.score_detail)) : { home: 0, away: 0 };
    return {
      id: m.id,
      position: i,
      home: m.home_team_id,
      away: m.away_team_id,
      winner: m.status === 'completed' ? m.winner_team_id ?? null : null,
      home_points: pts.home,
      away_points: pts.away,
    };
  });
}

/** Courts and times for `count` matches of a round: the planned slots, else courts in turn after the latest match. */
export function slotsFor(
  cat: Pick<BadmintonCategory, 'slots'>,
  courts: readonly string[],
  round: number,
  count: number,
  allMatches: readonly Pick<CategoryMatchRow, 'scheduled_at'>[],
): { at: string | null; court: string | null }[] {
  const planned: ScheduleSlot[] = Array.isArray(cat.slots?.[String(round)]) ? cat.slots![String(round)] : [];
  const times = allMatches.map(m => (m.scheduled_at ? Date.parse(m.scheduled_at) : NaN)).filter(Number.isFinite);
  const latest = times.length ? Math.max(...times) : null;
  const list = courts.length ? courts : ['Court 1'];
  return Array.from({ length: count }, (_, i) => {
    const p = planned[i];
    if (p && (p.at || p.court)) {
      const at = p.at && !Number.isNaN(Date.parse(p.at)) ? new Date(p.at).toISOString() : null;
      return { at, court: p.court || list[i % list.length] };
    }
    const wave = Math.floor(i / list.length);
    return {
      at: latest === null ? null : new Date(latest + FALLBACK_GAP_MINUTES * 60_000 * (wave + 1)).toISOString(),
      court: list[i % list.length],
    };
  });
}

const maxNumber = (all: readonly Pick<CategoryMatchRow, 'match_number'>[]) => Math.max(0, ...all.map(m => m.match_number ?? 0));

/** A shuffled copy (Fisher-Yates; `rng.int(n)` uniform in [0, n): cryptoRng in the Worker and the demo). */
export function shuffled<T>(list: readonly T[], rng: { int: (n: number) => number }): T[] {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = rng.int(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export type DrawPlan = { ok: true; matches: PlannedMatch[] } | { ok: false; status: number; code: string; message: string };

/**
 * Round 1 of a category from its entries (in the order given; shuffle before when asked). Refused
 * when the category already has matches or fewer than two entries.
 */
export function planDraw(entries: readonly string[], cat: BadmintonCategory, settings: BadmintonSettings, allMatches: readonly CategoryMatchRow[]): DrawPlan {
  if (allMatches.some(m => m.category === cat.id)) return { ok: false, status: 409, code: 'already_drawn', message: `${cat.name} is already drawn.` };
  if (entries.length < 2) return { ok: false, status: 400, code: 'too_few_entries', message: `${cat.name} needs at least two entries to draw.` };
  const pairs: [string, string | null][] = [];
  for (let i = 0; i < entries.length; i += 2) pairs.push([entries[i], entries[i + 1] ?? null]);
  const real = pairs.filter(p => p[1]).length;
  const slots = slotsFor(cat, settings.courts, 1, real, allMatches);
  const stage = stageForRound(pairs.length);
  let n = maxNumber(allMatches);
  let k = 0;
  const matches = pairs.map(([home, away], i): PlannedMatch => {
    const slot = away ? slots[k++] : { at: null, court: null };
    return {
      code: matchCode(cat.id, 1, i),
      category: cat.id,
      round: 1,
      position: i,
      stage,
      home_team_id: home,
      away_team_id: away,
      match_number: ++n,
      scheduled_at: slot.at,
      venue: slot.court,
      status: away ? 'scheduled' : 'completed',
      winner_team_id: away ? null : home,
    };
  });
  return { ok: true, matches };
}

/** What the progression did after a result (the API's `progress`). */
export interface BadmintonProgressResult {
  category: string;
  /** The round drawn: its match codes and the lucky loser(s). */
  next_round?: { round: number; codes: string[]; lucky: string[] };
  /** The category's champion, when this result decided it. */
  champion?: string;
  /** Every category has its champion: the tournament is completed. */
  completed?: boolean;
}

export type ProgressPlan =
  | { kind: 'none' }
  | { kind: 'next'; round: number; matches: PlannedMatch[]; lucky: string[] }
  | { kind: 'champion'; round: number; team_id: string };

/** What a category does after a result: nothing yet, its next round, or its champion. */
export function planProgress(allMatches: readonly CategoryMatchRow[], settings: BadmintonSettings, categoryId: string): ProgressPlan {
  const cat = categoryOf(settings, categoryId);
  const rounds = roundsOf(allMatches, categoryId);
  const r = Math.max(0, ...rounds.keys());
  if (!r) return { kind: 'none' };
  const round = toRoundMatches(rounds.get(r)!);
  if (!roundDone(round)) return { kind: 'none' };
  const next = nextRound(round);
  if (next.champion) return { kind: 'champion', round: r, team_id: next.champion };
  if (!next.pairs.length) return { kind: 'none' };
  const slots = slotsFor(cat ?? { slots: undefined }, settings.courts, r + 1, next.pairs.length, allMatches);
  const stage = stageForRound(next.pairs.length);
  let n = maxNumber(allMatches);
  const matches = next.pairs.map(([home, away], i): PlannedMatch => ({
    code: matchCode(categoryId, r + 1, i),
    category: categoryId,
    round: r + 1,
    position: i,
    stage,
    home_team_id: home,
    away_team_id: away,
    match_number: ++n,
    scheduled_at: slots[i].at,
    venue: slots[i].court,
    status: 'scheduled',
    winner_team_id: null,
  }));
  return { kind: 'next', round: r + 1, matches, lucky: next.lucky };
}

/** The champion of a category (its latest round done with one winner left), else null. */
export function championOf(allMatches: readonly CategoryMatchRow[], categoryId: string): string | null {
  const rounds = roundsOf(allMatches, categoryId);
  const r = Math.max(0, ...rounds.keys());
  if (!r) return null;
  const round = toRoundMatches(rounds.get(r)!);
  return roundDone(round) ? nextRound(round).champion : null;
}

/** Every category's champion (null while it plays on), and whether all have one. */
export function championsOf(allMatches: readonly CategoryMatchRow[], settings: BadmintonSettings): { champions: Record<string, string | null>; complete: boolean } {
  const champions: Record<string, string | null> = {};
  for (const c of settings.categories) champions[c.id] = championOf(allMatches, c.id);
  const ids = Object.keys(champions);
  return { champions, complete: ids.length > 0 && ids.every(id => !!champions[id]) };
}

/** extra_settings with badminton.champions[category] set (team id) or removed (null). Never mutates. */
export function withChampion(extra: unknown, category: string, teamId: string | null): Record<string, unknown> {
  let v = extra;
  if (typeof v === 'string') {
    try {
      v = JSON.parse(v);
    } catch {
      v = null;
    }
  }
  const root: Record<string, unknown> = v && typeof v === 'object' && !Array.isArray(v) ? { ...(v as Record<string, unknown>) } : {};
  const b = root.badminton && typeof root.badminton === 'object' ? { ...(root.badminton as Record<string, unknown>) } : {};
  const champs = b.champions && typeof b.champions === 'object' ? { ...(b.champions as Record<string, unknown>) } : {};
  if (teamId) champs[category] = teamId;
  else delete champs[category];
  b.champions = champs;
  root.badminton = b;
  return root;
}

/** The recorded champions (extra_settings.badminton.champions). */
export function recordedChampions(extra: unknown): Record<string, string> {
  let v = extra;
  if (typeof v === 'string') {
    try {
      v = JSON.parse(v);
    } catch {
      return {};
    }
  }
  const c = (v as { badminton?: { champions?: unknown } } | null)?.badminton?.champions;
  if (!c || typeof c !== 'object') return {};
  return Object.fromEntries(Object.entries(c as Record<string, unknown>).filter((e): e is [string, string] => typeof e[1] === 'string'));
}

