/**
 * Match events: the kinds a referee can log, labels, input validation and their effect on the score
 * and the shoot-out tally. Pure; the Worker (worker/routes/referee.ts) and the offline demo store
 * use the same rules.
 *
 * Own goals. The API (MatchEventRecord, src/lib/matchday/contract.ts) names the team CREDITED with
 * the goal in team_id; the player is the one who put it in his own net. The match_events table keeps
 * its 0001 meaning (team_id = the player's team, the goal counts for the other side), which the
 * scorer, the scoreboard and older rows use: storedTeam() / creditedTeam() convert at the boundary.
 */
import type { MatchEventKind, MatchEventRecord, MatchPeriod } from './contract';

export const EVENT_KINDS: readonly MatchEventKind[] = [
  'kickoff', 'half_time', 'full_time', 'goal', 'own_goal', 'penalty_goal', 'penalty_miss', 'yellow_card', 'second_yellow',
  'red_card', 'substitution', 'save', 'chance', 'woodwork', 'foul', 'corner', 'offside', 'injury', 'shootout_kick', 'pause',
  'resume', 'custom',
];

/** Kinds that belong to a team (team_id required). */
export const TEAM_KINDS: ReadonlySet<MatchEventKind> = new Set<MatchEventKind>([
  'goal', 'own_goal', 'penalty_goal', 'penalty_miss', 'yellow_card', 'second_yellow', 'red_card', 'substitution', 'save',
  'chance', 'woodwork', 'foul', 'corner', 'offside', 'shootout_kick',
]);

/** Kinds that change the score (own goals for the credited side). */
export const SCORE_KINDS: ReadonlySet<MatchEventKind> = new Set<MatchEventKind>(['goal', 'own_goal', 'penalty_goal']);

export const EVENT_LABELS: Record<MatchEventKind, string> = {
  kickoff: 'Kick-off',
  half_time: 'Half time',
  full_time: 'Full time',
  goal: 'Goal',
  own_goal: 'Own goal',
  penalty_goal: 'Penalty goal',
  penalty_miss: 'Penalty missed',
  yellow_card: 'Yellow card',
  second_yellow: 'Second yellow',
  red_card: 'Red card',
  substitution: 'Substitution',
  save: 'Save',
  chance: 'Chance',
  woodwork: 'Hit the woodwork',
  foul: 'Foul',
  corner: 'Corner',
  offside: 'Offside',
  injury: 'Injury',
  shootout_kick: 'Shoot-out kick',
  pause: 'Clock stopped',
  resume: 'Clock restarted',
  custom: 'Note',
};

export const isEventKind = (v: unknown): v is MatchEventKind => typeof v === 'string' && (EVENT_KINDS as readonly string[]).includes(v);

export interface Sides {
  home_team_id: string | null;
  away_team_id: string | null;
}

const otherSide = (sides: Sides, teamId: string | null): string | null =>
  teamId && teamId === sides.home_team_id ? sides.away_team_id : teamId && teamId === sides.away_team_id ? sides.home_team_id : null;

/** match_events.team_id for an event whose API team_id is `teamId` (own goal: the other side). */
export function storedTeam(kind: MatchEventKind, teamId: string | null, sides: Sides): string | null {
  return kind === 'own_goal' ? otherSide(sides, teamId) : teamId;
}

/** The API team_id (credited team for own goals) of a stored event. */
export function creditedTeam(kind: MatchEventKind | string, storedTeamId: string | null, sides: Sides): string | null {
  return kind === 'own_goal' ? otherSide(sides, storedTeamId) : storedTeamId;
}

/** Score change of an event whose API team_id is `teamId` (the credited team for every scoring kind). */
export function scoreDelta(kind: MatchEventKind | string, teamId: string | null, sides: Sides): { home: number; away: number } {
  if (!SCORE_KINDS.has(kind as MatchEventKind) || !teamId) return { home: 0, away: 0 };
  if (teamId === sides.home_team_id) return { home: 1, away: 0 };
  if (teamId === sides.away_team_id) return { home: 0, away: 1 };
  return { home: 0, away: 0 };
}

/** A stored match_events row (any backend): the columns the record needs. */
export interface StoredEvent {
  id: string;
  match_id: string;
  team_id: string | null;
  player_id: string | null;
  assist_player_id: string | null;
  player_in_id?: string | null;
  event_type: string;
  period?: number | null;
  minute: number;
  description?: string | null;
  note?: string | null;
  data?: Record<string, unknown> | string | null;
  created_by?: string | null;
  created_at: string;
}

const parseData = (raw: StoredEvent['data']): Record<string, unknown> | null => {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'object') return raw;
  try {
    const v = JSON.parse(raw);
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
};

/** The API record of a stored event (own goals: credited team). */
export function toRecord(row: StoredEvent, sides: Sides): MatchEventRecord {
  const kind = (isEventKind(row.event_type) ? row.event_type : 'custom') as MatchEventKind;
  return {
    id: row.id,
    match_id: row.match_id,
    team_id: creditedTeam(kind, row.team_id, sides),
    player_id: row.player_id ?? null,
    assist_player_id: row.assist_player_id ?? null,
    player_in_id: row.player_in_id ?? null,
    kind,
    period: (row.period ?? null) as MatchPeriod | null,
    minute: row.minute ?? 0,
    note: row.note ?? row.description ?? null,
    data: parseData(row.data),
    created_by: row.created_by ?? null,
    created_at: row.created_at,
  };
}

/** Events in match order: minute, then the order they were logged. */
export function sortEvents<T extends { minute: number; created_at: string; period?: number | null }>(events: readonly T[]): T[] {
  return [...events].sort((a, b) => (a.period ?? 0) - (b.period ?? 0) || a.minute - b.minute || a.created_at.localeCompare(b.created_at));
}

export interface ShootoutTally {
  home: number;
  away: number;
  /** Kicks in order. */
  kicks: { id: string; team_id: string | null; player_id: string | null; scored: boolean }[];
}

/** Shoot-out score from the shootout_kick records (data.scored). */
export function shootoutTally(events: readonly MatchEventRecord[], sides: Sides): ShootoutTally {
  const kicks = [...events]
    .filter(e => e.kind === 'shootout_kick')
    .sort((a, b) => a.created_at.localeCompare(b.created_at))
    .map(e => ({ id: e.id, team_id: e.team_id, player_id: e.player_id, scored: e.data?.scored === true }));
  return {
    home: kicks.filter(k => k.scored && k.team_id === sides.home_team_id).length,
    away: kicks.filter(k => k.scored && k.team_id === sides.away_team_id).length,
    kicks,
  };
}

// ---------------------------------------------------------------- input

/** POST / PATCH body of an event (API meaning: team_id = credited team for goals). */
export interface EventInput {
  kind: MatchEventKind;
  team_id: string | null;
  player_id: string | null;
  assist_player_id: string | null;
  player_in_id: string | null;
  minute: number | null;
  period: MatchPeriod | null;
  note: string | null;
  data: Record<string, unknown> | null;
}

export interface InputError {
  status: number;
  code: string;
  message: string;
  field?: string;
}

export type InputResult = { ok: true; value: EventInput } | { ok: false; error: InputError };

export const NOTE_MAX = 280;
export const DATA_MAX_CHARS = 2000;
const ID_RE = /^[A-Za-z0-9_-]{1,80}$/;

const bad = (message: string, field?: string): InputResult => ({ ok: false, error: { status: 400, code: 'bad_request', message, field } });

/**
 * Validate an event body against the match. `base` (PATCH) supplies the fields the body leaves out.
 * Rules: a known kind; team_id required for team kinds and one of the two teams when given;
 * shoot-out kicks need data.scored (boolean); a custom note needs `note`; minute 0-999; period 1-5;
 * note up to 280 characters; data a small JSON object; ids well-formed (the caller checks that the
 * players belong to the tournament).
 */
export function parseEventInput(body: Record<string, unknown>, sides: Sides, base?: EventInput): InputResult {
  const has = (k: string) => Object.prototype.hasOwnProperty.call(body, k) && body[k] !== undefined;
  const kindRaw = has('kind') ? body.kind : has('event_type') ? body.event_type : base?.kind;
  if (!isEventKind(kindRaw)) return bad(`kind must be one of ${EVENT_KINDS.join(', ')}`, 'kind');
  const kind = kindRaw;

  const idField = (k: keyof EventInput): string | null | InputResult => {
    if (!has(k)) return (base?.[k] as string | null | undefined) ?? null;
    const v = body[k];
    if (v === null || v === '') return null;
    if (typeof v !== 'string' || !ID_RE.test(v)) return bad(`${k} is not a valid id`, k);
    return v;
  };
  const fields: Record<string, string | null> = {};
  for (const k of ['team_id', 'player_id', 'assist_player_id', 'player_in_id'] as const) {
    const v = idField(k);
    if (v !== null && typeof v === 'object') return v;
    fields[k] = v;
  }
  if (fields.team_id && fields.team_id !== sides.home_team_id && fields.team_id !== sides.away_team_id) {
    return { ok: false, error: { status: 400, code: 'bad_request', message: 'team_id is not playing in this match', field: 'team_id' } };
  }
  if (TEAM_KINDS.has(kind) && !fields.team_id) return bad(`team_id is required for ${EVENT_LABELS[kind].toLowerCase()}`, 'team_id');

  let minute: number | null = base?.minute ?? null;
  if (has('minute')) {
    const v = body.minute;
    if (v === null) minute = null;
    else if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > 999) return bad('minute must be an integer from 0 to 999', 'minute');
    else minute = v;
  }
  let period: MatchPeriod | null = base?.period ?? null;
  if (has('period')) {
    const v = body.period;
    if (v === null) period = null;
    else if (typeof v !== 'number' || !Number.isInteger(v) || v < 1 || v > 5) return bad('period must be 1 to 5', 'period');
    else period = v as MatchPeriod;
  }
  let note: string | null = base?.note ?? null;
  const noteKey = has('note') ? 'note' : has('description') ? 'description' : null;
  if (noteKey) {
    const v = body[noteKey];
    if (v === null || v === '') note = null;
    else if (typeof v !== 'string') return bad('note must be text', 'note');
    else if (v.trim().length > NOTE_MAX) return bad(`note is longer than ${NOTE_MAX} characters`, 'note');
    else note = v.trim() || null;
  }
  if (kind === 'custom' && !note) return bad('Write the note.', 'note');

  let data: Record<string, unknown> | null = base?.data ?? null;
  if (has('data')) {
    const v = body.data;
    if (v === null) data = null;
    else if (typeof v !== 'object' || Array.isArray(v)) return bad('data must be an object', 'data');
    else if (JSON.stringify(v).length > DATA_MAX_CHARS) return bad('data is too large', 'data');
    else data = v as Record<string, unknown>;
  }
  if (has('scored')) data = { ...(data ?? {}), scored: body.scored };
  if (kind === 'shootout_kick' && typeof data?.scored !== 'boolean') return bad('A shoot-out kick needs scored: true or false', 'data');

  return {
    ok: true,
    value: {
      kind,
      team_id: fields.team_id,
      player_id: fields.player_id,
      assist_player_id: kind === 'goal' || kind === 'penalty_goal' ? fields.assist_player_id : null,
      player_in_id: kind === 'substitution' ? fields.player_in_id : null,
      minute,
      period,
      note,
      data,
    },
  };
}

/** The input of an existing record (PATCH base). */
export function inputOf(r: MatchEventRecord): EventInput {
  return {
    kind: r.kind,
    team_id: r.team_id,
    player_id: r.player_id,
    assist_player_id: r.assist_player_id,
    player_in_id: r.player_in_id,
    minute: r.minute,
    period: r.period,
    note: r.note,
    data: r.data,
  };
}

/** Player ids an input references (to check they belong to the tournament). */
export const inputPlayers = (v: EventInput): string[] => [v.player_id, v.assist_player_id, v.player_in_id].filter((x): x is string => !!x);
