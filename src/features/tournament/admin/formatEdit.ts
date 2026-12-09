/** Format editor rules (pure): what is locked at a stage, manual pots, tiebreaker list edits. */
import { DEFAULT_KNOCKOUT_GAP_MINUTES, type FormatConfig, type MatchDay, type Tiebreaker, type TournamentStage } from '@/lib/tournament/format/contract';

export interface FormatLocks {
  /** Type, groups, advance, legs, seeding, pots: fixed once the group draw started. */
  structure: boolean;
  /** Bracket mode, avoid same group, losers' final: fixed once the knockout draw started (a preset
   *  bracket: once the knockout rounds have their teams). */
  knockout: boolean;
  /** Schedule changes only reach fixtures generated afterwards (or re-timed: fixtures_retime). */
  scheduleWarn: boolean;
  /** Fixtures exist: the unplayed ones can be re-timed to the current schedule. */
  retime: boolean;
  /** Points / tiebreakers recalculate tables already in play. */
  rankingWarn: boolean;
}

const KO_STAGES: TournamentStage[] = ['knockout_draw', 'knockout', 'completed'];

export function formatLocks(stage: TournamentStage): FormatLocks {
  return {
    structure: stage !== 'setup',
    knockout: KO_STAGES.includes(stage),
    scheduleWarn: stage !== 'setup',
    retime: stage === 'group_stage' || stage === 'league' || stage === 'knockout',
    rankingWarn: stage === 'group_stage' || stage === 'league' || KO_STAGES.includes(stage),
  };
}

/** Pots for the group draw: `groups` teams per pot (pot 1 first); the last pot may be short. */
export function potCount(teams: number, groups: number): number {
  return Math.max(1, Math.ceil(teams / Math.max(1, groups)));
}

/** team id -> pot index (0-based) from stored pots; teams not in any pot are left out. */
export function potIndexById(pots: string[][] | undefined): Record<string, number> {
  const out: Record<string, number> = {};
  (pots ?? []).forEach((pot, i) => pot.forEach(id => (out[id] = i)));
  return out;
}

/** Pots from a team -> pot map (team order kept), `count` pots. */
export function potsFrom(byId: Record<string, number>, teamIds: string[], count: number): string[][] {
  const pots: string[][] = Array.from({ length: count }, () => []);
  for (const id of teamIds) {
    const i = byId[id];
    if (i != null && i >= 0 && i < count) pots[i].push(id);
  }
  return pots;
}

/** Why manual pots are not ready (null = fine): every team in a pot, `groups` per pot (last may be short). */
export function potsProblem(pots: string[][], teamIds: string[], groups: number): string | null {
  const placed = pots.reduce((n, p) => n + p.length, 0);
  if (placed < teamIds.length) return `${teamIds.length - placed} team${teamIds.length - placed === 1 ? '' : 's'} not in a pot yet.`;
  const over = pots.findIndex(p => p.length > groups);
  if (over >= 0) return `Pot ${over + 1} has ${pots[over].length} teams: at most ${groups} (one per group).`;
  const short = pots.findIndex((p, i) => i < pots.length - 1 && p.length < groups);
  if (short >= 0) return `Pot ${short + 1} needs ${groups} teams.`;
  return null;
}

/** Move a tiebreaker up (-1) or down (+1); `lots` stays last. */
export function moveTiebreaker(list: Tiebreaker[], index: number, delta: -1 | 1): Tiebreaker[] {
  const to = index + delta;
  if (to < 0 || to >= list.length || list[index] === 'lots' || list[to] === 'lots') return list;
  const out = [...list];
  [out[index], out[to]] = [out[to], out[index]];
  return out;
}

/** Add a criterion (before `lots`) or remove it (`lots` cannot be removed: it always settles a tie). */
export function toggleTiebreaker(list: Tiebreaker[], t: Tiebreaker): Tiebreaker[] {
  if (t === 'lots') return list;
  if (list.includes(t)) return list.filter(x => x !== t);
  const lots = list.indexOf('lots');
  return lots < 0 ? [...list, t] : [...list.slice(0, lots), t, ...list.slice(lots)];
}

/** Clamp the numbers of a draft to sane bounds before saving. */
export function cleanFormat(f: FormatConfig, teams: number): FormatConfig {
  const int = (v: number, lo: number, hi: number, dflt: number) => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : dflt);
  const groups = int(f.groups, 1, Math.max(1, Math.floor(Math.max(teams, 2) / 2)), 2);
  const pitches = int(f.schedule.pitches, 1, 8, 1);
  const days = (f.schedule.days ?? []).map(d => ({ date: d.date, start: d.start, end: d.end }));
  const tiebreakers = f.tiebreakers.includes('lots') ? f.tiebreakers : [...f.tiebreakers, 'lots' as Tiebreaker];
  return {
    ...f,
    groups,
    advancePerGroup: int(f.advancePerGroup, 1, 8, 2),
    tiebreakers,
    points: { win: int(f.points.win, 0, 10, 3), draw: int(f.points.draw, 0, 10, 1), loss: int(f.points.loss, 0, 10, 0) },
    manualPots: f.seeding === 'manual' ? f.manualPots : undefined,
    schedule: {
      ...f.schedule,
      start: f.schedule.start || null,
      // null clears stored match days (the save is a merge patch).
      days: days.length ? days : null,
      ...(days.length
        ? {
            breakMode: f.schedule.breakMode === 'fixed' ? ('fixed' as const) : ('fit' as const),
            knockoutGapMinutes: int(f.schedule.knockoutGapMinutes ?? DEFAULT_KNOCKOUT_GAP_MINUTES, 0, 240, DEFAULT_KNOCKOUT_GAP_MINUTES),
          }
        : {}),
      pitches,
      pitchNames: Array.from({ length: pitches }, (_, i) => f.schedule.pitchNames?.[i]?.trim() || `Turf ${i + 1}`),
      matchMinutes: int(f.schedule.matchMinutes, 5, 120, 20),
      breakMinutes: int(f.schedule.breakMinutes, 0, 60, 10),
      minRestSlots: int(f.schedule.minRestSlots, 0, 5, 1),
    },
  };
}

/* ------------------------------------------------------------------ match days */

const pad = (n: number) => String(n).padStart(2, '0');
const hhmm = (m: number) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const isDate = (v: string | null | undefined): v is string => !!v && /^\d{4}-\d{2}-\d{2}/.test(v);
const isTime = (v: string | null | undefined): v is string => !!v && /^\d{2}:\d{2}/.test(v);

/** Local 'YYYY-MM-DD' of a date. */
const localDate = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/**
 * The first match day, prefilled from the tournament: its date (else the first kick-off's, else
 * today), from its start time (else 09:00) to its end time when later, else 4 hours on (by 23:59).
 */
export function firstMatchDay(
  tournament: { tournament_date?: string | null; start_time?: string | null; end_time?: string | null } | null | undefined,
  start?: string | null,
  today = new Date(),
): MatchDay {
  const date = isDate(tournament?.tournament_date) ? tournament!.tournament_date!.slice(0, 10) : isDate(start) ? start!.slice(0, 10) : localDate(today);
  const from = isTime(tournament?.start_time) ? tournament!.start_time!.slice(0, 5) : isTime(start?.slice(11)) ? start!.slice(11, 16) : '09:00';
  const endTime = isTime(tournament?.end_time) ? tournament!.end_time!.slice(0, 5) : null;
  const to = endTime && toMin(endTime) > toMin(from) ? endTime : hhmm(Math.min(23 * 60 + 59, toMin(from) + 240));
  return { date, start: from, end: to };
}

/** Another match day: the day after the last one, same times (or the first one). */
export function nextMatchDay(days: readonly MatchDay[], first: MatchDay): MatchDay {
  const last = days[days.length - 1];
  if (!last) return first;
  const d = new Date(`${last.date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return { date: d.toISOString().slice(0, 10), start: last.start, end: last.end };
}

/** "2 × 5 min halves" (the referee clock: halves are half the match, rounded up). */
export function halvesText(matchMinutes: number): string {
  if (!Number.isFinite(matchMinutes) || matchMinutes < 1) return '';
  return `2 × ${Math.max(1, Math.ceil(matchMinutes / 2))} min halves`;
}
