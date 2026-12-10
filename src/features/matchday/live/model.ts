/**
 * Pure model of the live match screen (docs/design/MATCHDAY.md): event order, the score after an
 * event, a scorer's tally, which moment an event plays, new-event detection (a reload never
 * replays), the feed (live matches, the dashboard's fallback from `matches`, a finished match held
 * on screen a while), and how names are said. No React; unit tested (live/__tests__/model.test.ts).
 */
import { SCORING_KINDS, type Lineup, type LiveMatch, type LiveStatus, type MatchEventKind, type MatchEventRecord } from '@/lib/matchday/contract';
import type { StageBoardProps } from '@/lib/tournament/format/contract';
import { tieName } from '@/features/tournament/live/visuals/model';

export type BoardMatch = StageBoardProps['matches'][number];

/** A player as the live screen needs it (from the auction snapshot's squads, or the lineup work). */
export interface MatchPlayer {
  id: string;
  name: string;
  nickname?: string | null;
  photo_url?: string | null;
  jersey_number?: number | null;
  team_id?: string | null;
  /** Their team's captain (the "C" on faces and names). */
  is_captain?: boolean;
}
export type PlayersById = Record<string, MatchPlayer>;

/* ------------------------------------------------------------------ events */

const SCORING = new Set<MatchEventKind>(SCORING_KINDS);
export const isScoring = (e: Pick<MatchEventRecord, 'kind'>) => SCORING.has(e.kind);

/** Match order: period, minute, then when it was logged (a correction logged late still sits at its minute). */
export function compareEvents(a: MatchEventRecord, b: MatchEventRecord): number {
  return (
    (a.period ?? 0) - (b.period ?? 0) ||
    (a.minute ?? 0) - (b.minute ?? 0) ||
    (Date.parse(a.created_at) || 0) - (Date.parse(b.created_at) || 0) ||
    (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  );
}

export const sortedEvents = (m: Pick<LiveMatch, 'events'>): MatchEventRecord[] => [...(m.events ?? [])].sort(compareEvents);

export interface Score {
  home: number;
  away: number;
}

/**
 * The score right after `event`. The match's own score is the truth for its latest scoring event
 * (the referee may also have corrected it by hand); earlier ones are counted from the events.
 */
export function scoreAfter(m: LiveMatch, event: Pick<MatchEventRecord, 'id'>): Score {
  const list = sortedEvents(m);
  const idx = list.findIndex(e => e.id === event.id);
  const upto = idx < 0 ? list : list.slice(0, idx + 1);
  const scoring = list.filter(isScoring);
  const target = list[idx];
  if (target && isScoring(target) && scoring[scoring.length - 1]?.id === target.id) return { home: m.home_score, away: m.away_score };
  if (idx < 0) return { home: m.home_score, away: m.away_score };
  let home = 0;
  let away = 0;
  for (const e of upto) {
    if (!isScoring(e)) continue;
    if (e.team_id && e.team_id === m.home_team_id) home++;
    else if (e.team_id && e.team_id === m.away_team_id) away++;
  }
  return { home, away };
}

/** The score before `event` (the score after it minus its own goal). */
export function scoreBefore(m: LiveMatch, event: MatchEventRecord): Score {
  const s = scoreAfter(m, event);
  if (!isScoring(event)) return s;
  return {
    home: s.home - (event.team_id === m.home_team_id ? 1 : 0),
    away: s.away - (event.team_id === m.away_team_id ? 1 : 0),
  };
}

/** The scorer's goals in this match up to and including `event` (own goals don't count). */
export function scorerTally(m: LiveMatch, event: MatchEventRecord): number {
  if (!event.player_id) return 0;
  const list = sortedEvents(m);
  const idx = list.findIndex(e => e.id === event.id);
  return (idx < 0 ? list : list.slice(0, idx + 1)).filter(e => (e.kind === 'goal' || e.kind === 'penalty_goal') && e.player_id === event.player_id).length;
}

/** Scorers per side for the full-time / half-time summary: "Arjun 12', 67'". */
export function scorersOf(m: LiveMatch, players: PlayersById): { home: string[]; away: string[] } {
  const by: Record<'home' | 'away', Map<string, string[]>> = { home: new Map(), away: new Map() };
  for (const e of sortedEvents(m)) {
    if (!isScoring(e)) continue;
    const side = e.team_id === m.home_team_id ? 'home' : e.team_id === m.away_team_id ? 'away' : null;
    if (!side) continue;
    const name = (e.player_id && players[e.player_id]?.name) || 'Goal';
    const label = `${name}${e.kind === 'own_goal' ? ' (og)' : e.kind === 'penalty_goal' ? ' (pen)' : ''}`;
    const list = by[side].get(label) ?? [];
    list.push(`${e.minute}'`);
    by[side].set(label, list);
  }
  const fmt = (mp: Map<string, string[]>) => [...mp.entries()].map(([n, mins]) => `${n} ${mins.join(', ')}`);
  return { home: fmt(by.home), away: fmt(by.away) };
}

/** Which side an event belongs to. */
export function sideOf(m: Pick<LiveMatch, 'home_team_id' | 'away_team_id'>, teamId: string | null | undefined): 'home' | 'away' | null {
  if (!teamId) return null;
  return teamId === m.home_team_id ? 'home' : teamId === m.away_team_id ? 'away' : null;
}

/* ------------------------------------------------------------------ moments */

/** The overlay an event plays (null: none, e.g. the clock pausing). */
export type MomentKind =
  | 'goal'
  | 'own_goal'
  | 'penalty_goal'
  | 'penalty_miss'
  | 'yellow'
  | 'red'
  | 'sub'
  | 'save'
  | 'woodwork'
  | 'chance'
  | 'kickoff'
  | 'half_time'
  | 'full_time'
  | 'shootout'
  | 'ticker';

export function momentKindOf(kind: MatchEventKind): MomentKind | null {
  switch (kind) {
    case 'goal':
    case 'own_goal':
    case 'penalty_goal':
    case 'penalty_miss':
    case 'save':
    case 'woodwork':
    case 'chance':
    case 'kickoff':
    case 'half_time':
    case 'full_time':
      return kind;
    case 'yellow_card':
      return 'yellow';
    case 'second_yellow':
    case 'red_card':
      return 'red';
    case 'substitution':
      return 'sub';
    case 'shootout_kick':
      return 'shootout';
    case 'foul':
    case 'corner':
    case 'offside':
    case 'injury':
    case 'custom':
      return 'ticker';
    default:
      return null; // pause / resume: the clock shows it
  }
}

/** Big moments: they pre-empt the small ones waiting in the queue (a goal never waits behind a foul). */
export const MAJOR_MOMENTS: ReadonlySet<MomentKind> = new Set<MomentKind>(['goal', 'own_goal', 'penalty_goal', 'penalty_miss', 'red', 'kickoff', 'half_time', 'full_time', 'shootout']);
export const isMajorMoment = (k: MomentKind) => MAJOR_MOMENTS.has(k);

export interface MomentPlan {
  /** The hit (score slam, card lands): SFX, haptics and the narration line. */
  impact: number;
  /** onDone fires here. */
  end: number;
  /** A second beat (the goal's scorer card, the full-time result): ms from the start. */
  second?: number;
}

const PLAN: Record<MomentKind, MomentPlan> = {
  goal: { impact: 650, second: 2500, end: 7200 },
  own_goal: { impact: 650, second: 2500, end: 6800 },
  penalty_goal: { impact: 900, second: 2700, end: 7000 },
  penalty_miss: { impact: 900, end: 3600 },
  yellow: { impact: 450, end: 3000 },
  red: { impact: 450, end: 4200 },
  sub: { impact: 300, end: 3200 },
  save: { impact: 250, end: 2600 },
  woodwork: { impact: 250, end: 2600 },
  chance: { impact: 250, end: 2400 },
  kickoff: { impact: 650, end: 4300 },
  half_time: { impact: 650, end: 5400 },
  full_time: { impact: 650, second: 2300, end: 7200 },
  shootout: { impact: 500, end: 2800 },
  ticker: { impact: 150, end: 3600 },
};

/** Timeline of one moment (ms). Reduced motion: the result at once, held a little shorter. */
export function momentPlan(kind: MomentKind, reduced: boolean): MomentPlan {
  const p = PLAN[kind];
  return reduced ? { impact: 0, end: Math.max(1800, Math.round(p.end * 0.7)), ...(p.second != null ? { second: 0 } : {}) } : p;
}

/* ------------------------------------------------------------------ new events */

/** Stable identity of an event on screen. */
export const matchEventKey = (e: Pick<MatchEventRecord, 'match_id' | 'id'>) => `${e.match_id}:${e.id}`;

/** Events older than this when first seen are not played (a tab waking from sleep). */
export const STALE_EVENT_MS = 2 * 60_000;

export interface FreshEvent {
  key: string;
  match: LiveMatch;
  event: MatchEventRecord;
}

/**
 * Diff the live matches' events against the keys seen so far. `seen === null` is the first loaded
 * snapshot: everything present is marked seen and nothing is fresh (a reload never replays). Stale
 * events are marked seen without a moment. Fresh events come in match order.
 */
export function detectNewMatchEvents(seen: ReadonlySet<string> | null, matches: LiveMatch[], now = Date.now()): { seen: Set<string>; fresh: FreshEvent[] } {
  const next = new Set(seen ?? []);
  const fresh: FreshEvent[] = [];
  for (const m of matches) {
    for (const e of sortedEvents(m)) {
      const k = matchEventKey(e);
      if (next.has(k)) continue;
      next.add(k);
      if (seen === null) continue;
      const at = Date.parse(e.created_at);
      if (Number.isFinite(at) && now - at > STALE_EVENT_MS) continue;
      fresh.push({ key: k, match: m, event: e });
    }
  }
  fresh.sort((a, b) => (Date.parse(a.event.created_at) || 0) - (Date.parse(b.event.created_at) || 0));
  return { seen: next, fresh };
}

export interface StatusChange {
  match: LiveMatch;
  from: LiveStatus | null;
  to: LiveStatus;
}

/**
 * Status changes since the last snapshot (kick-off, half time, full time without a logged event).
 * The first snapshot only records (null `prev`); a match appearing already live is a change from null.
 */
export function detectStatusChanges(prev: Readonly<Record<string, LiveStatus>> | null, matches: LiveMatch[]): { next: Record<string, LiveStatus>; changes: StatusChange[] } {
  const next: Record<string, LiveStatus> = { ...(prev ?? {}) };
  const changes: StatusChange[] = [];
  for (const m of matches) {
    const before = prev ? prev[m.match_id] ?? null : m.status;
    next[m.match_id] = m.status;
    if (prev && before !== m.status) changes.push({ match: m, from: before, to: m.status });
  }
  return { next, changes };
}

/* ------------------------------------------------------------------ the feed */

export const isOnAir = (m: Pick<LiveMatch, 'status'>) => m.status === 'live' || m.status === 'half_time';

/** No clock known (the fallback from the dashboard's matches). */
export const NO_CLOCK: LiveMatch['clock'] = { period: null, running: false, started_at: null, elapsed_ms: 0, period_minutes: 0 };

/**
 * A live match from the dashboard's compact match (status and score only: no clock, events or
 * lineups). Used until the referee's live snapshot is wired (useLiveMatchFeed).
 */
export function liveMatchFromBoard(m: BoardMatch): LiveMatch {
  const status: LiveStatus = m.status === 'live' || m.status === 'half_time' || m.status === 'completed' ? (m.status as LiveStatus) : 'scheduled';
  return {
    match_id: m.id,
    code: m.code,
    status,
    home_team_id: m.home_team_id,
    away_team_id: m.away_team_id,
    home_score: m.home_score ?? 0,
    away_score: m.away_score ?? 0,
    home_pens: m.home_pens,
    away_pens: m.away_pens,
    clock: NO_CLOCK,
    venue: m.venue,
    events: [],
    lineups: { home: null, away: null },
  };
}

/** A finished match stays on the live board this long (the final score sinks in). */
export const FINISHED_HOLD_MS = 75_000;

export interface FeedMemory {
  /** Last data of every match seen on air, by id. */
  last: Record<string, LiveMatch>;
  /** Finished (or gone) matches still shown, until when. */
  holdUntil: Record<string, number>;
}

export const EMPTY_FEED_MEMORY: FeedMemory = { last: {}, holdUntil: {} };

/**
 * Matches for the live board: those on air, plus a match that was on air in this session and has
 * just finished (or left the feed), held for FINISHED_HOLD_MS with status `completed`. A match
 * that ends while nothing else is live keeps the board up until its hold ends.
 */
export function mergeFeed(memory: FeedMemory, incoming: LiveMatch[], now = Date.now(), holdMs = FINISHED_HOLD_MS): { memory: FeedMemory; matches: LiveMatch[] } {
  const last: Record<string, LiveMatch> = {};
  const holdUntil: Record<string, number> = {};
  const out: LiveMatch[] = [];
  const byId = new Map(incoming.map(m => [m.match_id, m]));
  for (const m of incoming) {
    if (isOnAir(m)) {
      last[m.match_id] = m;
      out.push(m);
    }
  }
  const wasOnAir = new Set([...Object.keys(memory.last), ...Object.keys(memory.holdUntil)]);
  for (const id of wasOnAir) {
    if (last[id]) continue;
    const until = memory.holdUntil[id] ?? now + holdMs;
    if (until <= now) continue;
    const cur = byId.get(id);
    // A match sent back to scheduled (the referee undid the kick-off) drops off at once.
    if (cur && cur.status === 'scheduled') continue;
    const m = { ...(cur ?? memory.last[id]), status: 'completed' as LiveStatus };
    if (!m.match_id) continue;
    holdUntil[id] = until;
    last[id] = m;
    out.push(m);
  }
  return { memory: { last, holdUntil }, matches: out };
}

/** Board order: the viewer's match first, then on-air before finished, then by code. */
export function orderLiveMatches(list: LiveMatch[], myTeamId?: string | null): LiveMatch[] {
  const mine = (m: LiveMatch) => (myTeamId && (m.home_team_id === myTeamId || m.away_team_id === myTeamId) ? 0 : 1);
  return [...list].sort((a, b) => mine(a) - mine(b) || Number(!isOnAir(a)) - Number(!isOnAir(b)) || (a.code ?? a.match_id).localeCompare(b.code ?? b.match_id));
}

/** Merge lineups from the lineup work (useMatchLineups) over the snapshot's. */
export function withLineups(list: LiveMatch[], lineups?: Record<string, { home: Lineup | null; away: Lineup | null }> | null): LiveMatch[] {
  if (!lineups) return list;
  return list.map(m => {
    const l = lineups[m.match_id];
    return l ? { ...m, lineups: { home: l.home ?? m.lineups?.home ?? null, away: l.away ?? m.lineups?.away ?? null } } : m;
  });
}

/* ------------------------------------------------------------------ names */

const firstName = (full: string) => full.trim().split(/\s+/)[0] ?? full;

/**
 * How the narrator says a player: the nickname, else the first name, unless someone else in the
 * match shares it (then the full name). Unknown: null.
 */
export function speakName(player: MatchPlayer | null | undefined, roster: (MatchPlayer | null | undefined)[] = []): string | null {
  if (!player) return null;
  const nick = player.nickname?.trim();
  if (nick) return nick;
  const full = player.name.trim();
  if (!full) return null;
  const first = firstName(full);
  const clash = roster.some(p => p && p.id !== player.id && firstName(p.name).toLowerCase() === first.toLowerCase());
  return clash ? full : first;
}

/** Everyone in a match: both lineups (starters and bench) and both squads from `players`. */
export function rosterOf(m: LiveMatch, players: PlayersById): MatchPlayer[] {
  const ids = new Set<string>();
  for (const l of [m.lineups?.home, m.lineups?.away]) {
    l?.starters.forEach(s => ids.add(s.player_id));
    l?.bench.forEach(id => ids.add(id));
  }
  for (const p of Object.values(players)) if (p.team_id && (p.team_id === m.home_team_id || p.team_id === m.away_team_id)) ids.add(p.id);
  return [...ids].map(id => players[id]).filter(Boolean);
}

/* ------------------------------------------------------------------ timeline text */

export const EVENT_TITLE: Record<MatchEventKind, string> = {
  kickoff: 'Kick-off',
  half_time: 'Half time',
  full_time: 'Full time',
  goal: 'Goal',
  own_goal: 'Own goal',
  penalty_goal: 'Penalty scored',
  penalty_miss: 'Penalty missed',
  yellow_card: 'Yellow card',
  second_yellow: 'Second yellow',
  red_card: 'Red card',
  substitution: 'Substitution',
  save: 'Save',
  chance: 'Chance',
  woodwork: 'Off the woodwork',
  foul: 'Foul',
  corner: 'Corner',
  offside: 'Offside',
  injury: 'Injury',
  shootout_kick: 'Shoot-out',
  pause: 'Clock stopped',
  resume: 'Play resumed',
  custom: 'Note',
};

/** The match's stage as a heading: "G-A-3" -> "Group A", "SF1" -> "Semi-final 1", "F" -> "Final". */
export function stageLabel(code: string | null | undefined): string | null {
  if (!code) return null;
  const g = /^G-([A-Za-z]+)-/.exec(code);
  if (g) return `Group ${g[1].toUpperCase()}`;
  if (/^L-/i.test(code)) return 'League';
  return tieName(code) || null;
}

/** Kick-off line per period. */
export function kickoffTitle(period: number | null | undefined): string {
  return period === 2 ? 'Second half' : period === 3 ? 'Extra time' : period === 4 ? 'Extra time, 2nd half' : period === 5 ? 'Penalty shoot-out' : 'Kick-off';
}

/** Events shown on the timeline (pause / resume are the clock's business). */
export const onTimeline = (e: MatchEventRecord) => e.kind !== 'pause' && e.kind !== 'resume';
