/**
 * Match days: the whole tournament planned into the windows the admin allots
 * (format.schedule.days; docs/design/TOURNAMENT_FORMAT.md section 1). Pure.
 *
 * Owner: "make the fixtures generate based on the matchdays allotted: ours is Dec 13th
 * 6 PM to 10 PM and that's it" (2 groups of 4, semis, losers' final, final: 16 matches of 2 x 5 min
 * on one pitch, one evening).
 *
 * The plan, in order: the group (or league) slots, then knockoutGapMinutes for the live knockout
 * draw and its fixtures reveal, then the knockout slots (the losers' final before the final). The
 * slots and pitches are the engine's (fixtures.ts: the rest-aware greedy order, so nobody plays back
 * to back when it can be avoided; knockout rest slots stay empty); this module only gives them
 * times. A slot kicks off at the earliest time in a window where the match ends by the window's end
 * (day 1 fills first, a match never runs past a window's end); after a slot comes a break; an empty
 * rest slot lets a slot's time pass. Breaks: `fit` (default) = the largest whole minute (0-60) that
 * still fits, so the final ends at or just before the last window's end; `fixed` = breakMinutes.
 *
 * The plan only depends on the format, the group sizes and the bracket size, so the group fixtures
 * (at draw_end group) and the knockout fixtures (at draw_end knockout) come from the same plan, and
 * fixtures_retime puts unplayed fixtures back on it after a schedule change. When it does not fit,
 * `problem` says why (settings show it, draw_end returns it as a warning) and the matches that do
 * not fit run on after the last window.
 */
import { DEFAULT_KNOCKOUT_GAP_MINUTES, type FormatConfig, type KnockoutDrawState, type MatchDay } from './contract';
import { generateGroupFixtures, generateKnockoutMatches, type FixtureGroup, type PlannedMatch } from './fixtures';
import { nextPow2, seedOrder, tieCode } from './knockoutDraw';
import { groupLetter, groupSizes, matchDaysProblem, withZone } from './resolve';

/** The largest break `fit` gives (minutes). */
export const MAX_FIT_BREAK_MINUTES = 60;

const MIN = 60_000;

/** The format plans into match days (schedule.days has at least one window). */
export const hasMatchDays = (f: Pick<FormatConfig, 'schedule'>): boolean => !!f.schedule.days?.length;

/** A window as epoch ms (venue local time at `offset` minutes east of UTC). */
export function windowOf(d: MatchDay, offset: number): { start: number; end: number } {
  return { start: Date.parse(withZone(`${d.date}T${d.start}`, offset)), end: Date.parse(withZone(`${d.date}T${d.end}`, offset)) };
}

/** The bracket of `qualifiers` teams before its draw: first-round tie codes and byes only. */
export function bracketSkeleton(qualifiers: number): KnockoutDrawState {
  const p = nextPow2(Math.max(2, qualifiers));
  const order = seedOrder(p);
  const ties = Array.from({ length: p / 2 }, (_, i) => ({ code: tieCode(p, i), home: null, away: null }));
  const byes = ties.filter((_, i) => Math.max(order[2 * i], order[2 * i + 1]) > qualifiers).map(t => t.code);
  return { kind: 'knockout_draw', mode: 'drawn', qualifiers: {}, winnersPot: [], runnersPot: [], ties, picks: [], done: true, started_at: '', avoidSameGroup: false, byes };
}

/** Groups of placeholder teams for `teams` teams (the draw's group sizes, positions 1..n). */
function skeletonGroups(f: FormatConfig, teams: number): FixtureGroup[] {
  if (f.type === 'knockout' || teams < 2) return [];
  const sizes = f.type === 'league' ? [teams] : groupSizes(teams, Math.max(1, f.groups));
  return sizes.map((n, gi) => {
    const name = f.type === 'league' ? 'League' : groupLetter(gi);
    return { id: `g${gi}`, name, teams: Array.from({ length: n }, (_, i) => ({ team_id: `${name}${i + 1}`, position: i + 1 })) };
  });
}

export interface PlanInput {
  format: FormatConfig;
  /** The groups (the draw's, or the board's), team ids and positions; else placeholders for teamCount. */
  groups?: readonly FixtureGroup[] | null;
  /** Teams in the tournament (placeholders and the knockout size before the draws). */
  teamCount?: number;
  /** The knockout draw (ties and byes); else the bracket the qualifiers will make. */
  knockout?: KnockoutDrawState | null;
}

export interface TournamentPlan {
  /** Every match fits in the match days. */
  ok: boolean;
  /** Why it does not fit (or the match days are not valid), else null. */
  problem: string | null;
  /** Minutes between matches (fit: computed; fixed: breakMinutes). */
  breakMinutes: number;
  /** Minutes kept for the knockout draw (0 when there is no group stage before a knockout). */
  gapMinutes: number;
  /** Group / league fixtures, timed (match_number from 1). */
  group: PlannedMatch[];
  /** Knockout fixtures, timed (match_number after the group fixtures). */
  knockout: PlannedMatch[];
  /** First kick-off and the end of the last match (ISO), null without matches. */
  first: string | null;
  end: string | null;
  /** Per window used: its index and the first kick-off / last end in it (ISO). */
  used: { day: number; first: string; end: string }[];
}

interface Phase {
  /** Slots in order; false = an empty rest slot (time passes, nothing kicks off). */
  slots: boolean[];
}

interface Timing {
  fits: boolean;
  /** Per phase, per slot: kick-off ms (NaN for an empty slot). */
  at: number[][];
  windowOf: number[][];
  lastEnd: number | null;
}

/** Times for the phases' slots in the windows, with `brk` minutes after a slot and `gap` minutes between phases. */
function timeSlots(windows: readonly { start: number; end: number }[], phases: readonly Phase[], match: number, brk: number, gap: number): Timing {
  const ms = match * MIN;
  const bs = brk * MIN;
  let wi = 0;
  let t = windows[0]?.start ?? 0;
  let fits = true;
  let lastEnd: number | null = null;
  const at: number[][] = [];
  const win: number[][] = [];
  const place = (from: number): number => {
    while (wi < windows.length) {
      const w = windows[wi];
      const s = Math.max(from, w.start);
      if (s + ms <= w.end) return s;
      wi++;
    }
    fits = false;
    return Math.max(from, windows.length ? windows[windows.length - 1].end : from);
  };
  phases.forEach((ph, pi) => {
    if (pi > 0 && lastEnd !== null) t = lastEnd + gap * MIN;
    at.push([]);
    win.push([]);
    for (const occupied of ph.slots) {
      if (!occupied) {
        at[pi].push(NaN);
        win[pi].push(-1);
        t += ms + bs;
        continue;
      }
      const k = place(t);
      at[pi].push(k);
      win[pi].push(Math.min(wi, windows.length - 1));
      lastEnd = k + ms;
      t = k + ms + bs;
    }
  });
  return { fits, at, windowOf: win, lastEnd };
}

/** Slots of planned matches: occupied flags from slot 0 to the last one. */
function slotsOf(ms: readonly PlannedMatch[]): boolean[] {
  if (!ms.length) return [];
  const n = Math.max(...ms.map(m => m.slot)) + 1;
  const out = Array.from({ length: n }, () => false);
  ms.forEach(m => (out[m.slot] = true));
  return out;
}

const matchesText = (n: number) => `${n} match${n === 1 ? '' : 'es'}`;

/**
 * The whole tournament planned into the format's match days. Without match days (or when they are
 * not valid) `ok` is false and nothing is timed: callers keep the classic schedule.
 */
export function planTournament(input: PlanInput): TournamentPlan {
  const f = input.format;
  const s = f.schedule;
  const days = s.days ?? [];
  const empty = (problem: string | null): TournamentPlan => ({ ok: false, problem, breakMinutes: s.breakMinutes, gapMinutes: 0, group: [], knockout: [], first: null, end: null, used: [] });
  if (!days.length) return empty(null);
  const daysIssue = matchDaysProblem(days);
  if (daysIssue) return empty(daysIssue);
  const off = s.utcOffsetMinutes ?? 0;
  const windows = days.map(d => windowOf(d, off));
  const epoch = new Date(windows[0].start);

  // Structure: the engine's slots and pitches.
  const teamCount = input.teamCount ?? 0;
  const groups = input.groups?.length ? input.groups : skeletonGroups(f, teamCount);
  const group = f.type === 'knockout' ? [] : generateGroupFixtures(groups, f, epoch, { league: f.type === 'league' });
  let knockout: PlannedMatch[] = [];
  if (f.type !== 'league') {
    let draw = input.knockout ?? null;
    if (!draw) {
      const q = f.type === 'knockout' ? teamCount : groups.reduce((n, g) => n + Math.min(f.advancePerGroup, g.teams.length), 0);
      draw = q >= 2 ? bracketSkeleton(q) : null;
    }
    if (draw) knockout = generateKnockoutMatches(draw, f, epoch, { firstSlot: 0, firstNumber: group.length + 1 });
  }
  if (!group.length && !knockout.length) return empty(null);

  const phases: Phase[] = [group, knockout].filter(p => p.length).map(p => ({ slots: slotsOf(p) }));
  const gap = group.length && knockout.length ? Math.max(0, s.knockoutGapMinutes ?? DEFAULT_KNOCKOUT_GAP_MINUTES) : 0;
  const fit = (s.breakMode ?? 'fit') === 'fit';
  let brk = Math.max(0, s.breakMinutes);
  if (fit) {
    // Fitting is monotone in the break (every kick-off moves later as it grows): the largest that fits.
    let lo = 0;
    let hi = MAX_FIT_BREAK_MINUTES;
    if (!timeSlots(windows, phases, s.matchMinutes, 0, gap).fits) hi = 0;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (timeSlots(windows, phases, s.matchMinutes, mid, gap).fits) lo = mid;
      else hi = mid - 1;
    }
    brk = lo;
  }
  const timing = timeSlots(windows, phases, s.matchMinutes, brk, gap);

  const timed = (ms: PlannedMatch[], pi: number) =>
    ms.map(m => ({ ...m, scheduled_at: new Date(timing.at[pi][m.slot]).toISOString() }));
  const g = group.length ? timed(group, 0) : [];
  const k = knockout.length ? timed(knockout, group.length ? 1 : 0) : [];
  const all = [...g, ...k];
  const starts = all.map(m => Date.parse(m.scheduled_at));
  const first = Math.min(...starts);
  const end = timing.lastEnd ?? first;

  // Per window used.
  const used: TournamentPlan['used'] = [];
  timing.windowOf.forEach((ws, pi) =>
    ws.forEach((w, si) => {
      if (w < 0) return;
      const kick = timing.at[pi][si];
      const last = used[used.length - 1];
      if (last && last.day === w) last.end = new Date(kick + s.matchMinutes * MIN).toISOString();
      else used.push({ day: w, first: new Date(kick).toISOString(), end: new Date(kick + s.matchMinutes * MIN).toISOString() });
    }),
  );

  let problem: string | null = null;
  if (!timing.fits) {
    const slots = phases.reduce((n, p) => n + p.slots.length, 0);
    const breaks = fit ? 0 : brk * (slots - phases.length);
    const pitches = Math.max(1, s.pitches);
    const need = [
      `${slots * s.matchMinutes} min${pitches > 1 ? ` on ${pitches} pitches` : ''}`,
      breaks ? `${breaks} min of breaks` : null,
      gap ? `${gap} min knockout gap` : null,
    ].filter(Boolean);
    const avail = windows.reduce((n, w) => n + (w.end - w.start) / MIN, 0);
    const where = days.length === 1 ? `the window is ${avail} min` : `the ${days.length} match days give ${avail} min`;
    const total = slots * s.matchMinutes + breaks + gap;
    const pieces = total <= avail ? `${where}, but a match never runs past a day’s end` : where;
    problem = `${all.length} matches × ${s.matchMinutes} min need ${need.join(' + ')}; ${pieces} — add a pitch, a day, or shorten matches.`;
  }

  return { ok: timing.fits, problem, breakMinutes: brk, gapMinutes: gap, group: g, knockout: k, first: new Date(first).toISOString(), end: new Date(end).toISOString(), used };
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Venue-local "Sun 13 Dec" and "18:00" of an ISO time. */
export function venueTime(iso: string, offset: number): { day: string; time: string } {
  const d = new Date(Date.parse(iso) + offset * MIN);
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return { day: `${WEEKDAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`, time: `${hh}:${mm}` };
}

/** One line for the settings: "16 matches · 10 min · 3 min breaks · Sun 13 Dec 18:00–21:50". */
export function planSummary(plan: TournamentPlan, f: Pick<FormatConfig, 'schedule'>): string {
  const n = plan.group.length + plan.knockout.length;
  if (!n) return '';
  const off = f.schedule.utcOffsetMinutes ?? 0;
  const days = plan.used.map(u => {
    const a = venueTime(u.first, off);
    const b = venueTime(u.end, off);
    return `${a.day} ${a.time}–${b.day === a.day ? '' : `${b.day} `}${b.time}`;
  });
  return [matchesText(n), `${f.schedule.matchMinutes} min`, plan.breakMinutes ? `${plan.breakMinutes} min breaks` : 'no breaks', ...days].join(' · ');
}
