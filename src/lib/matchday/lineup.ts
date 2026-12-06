/**
 * Lineup rules shared by the Worker (worker/routes/lineups.ts), the offline demo
 * (src/lib/matchday/lineupDemo.ts) and the editor. Pure and self-contained (relative type imports
 * only) so the Worker bundles it.
 *
 * No position rules at all: a captain may put any squad player anywhere. The only rules:
 *  - every player belongs to the team's squad;
 *  - nobody appears twice (starters + bench);
 *  - at most players_on_field starters (fewer is fine while the lineup is being built);
 *  - x / y are numbers, clamped to 0..1 (4 decimals);
 *  - the captain, when set, is in the lineup;
 *  - the shape label is free text up to LINEUP_SHAPE_MAX characters.
 */
import type { Lineup, LineupInput, LineupSpot } from './contract';

export const LINEUP_SHAPE_MAX = 24;
/** Hard cap on list sizes before any squad check (a squad is far smaller). */
export const LINEUP_LIST_MAX = 64;

const ID_RE = /^[A-Za-z0-9_-]{1,80}$/;

export interface LineupProblem {
  status: 400 | 422;
  code: string;
  message: string;
  field?: string;
}

export type LineupCheck = { ok: true; value: LineupInput } | { ok: false; error: LineupProblem };

export function clamp01(n: number): number {
  return n < 0 ? 0 : n > 1 ? 1 : n;
}

/** Clamped to 0..1 and rounded to 4 decimals (stable JSON, no float noise). */
export function coord(n: number): number {
  return Math.round(clamp01(n) * 10000) / 10000;
}

const bad = (message: string, field?: string): { ok: false; error: LineupProblem } => ({
  ok: false,
  error: { status: 400, code: 'bad_request', message, field },
});
const unprocessable = (code: string, message: string, field?: string): { ok: false; error: LineupProblem } => ({
  ok: false,
  error: { status: 422, code, message, field },
});

/**
 * Validate and normalise a lineup body against the team's squad and players_on_field.
 * Missing lists count as empty; missing captain / shape as null.
 */
export function checkLineupInput(raw: unknown, rules: { squad: Iterable<string>; maxStarters: number }): LineupCheck {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return bad('Send a lineup object');
  const body = raw as Record<string, unknown>;
  const squad = new Set(rules.squad);

  const startersRaw = body.starters ?? [];
  const benchRaw = body.bench ?? [];
  if (!Array.isArray(startersRaw)) return bad('starters must be a list', 'starters');
  if (!Array.isArray(benchRaw)) return bad('bench must be a list', 'bench');
  if (startersRaw.length > LINEUP_LIST_MAX) return bad('starters is too long', 'starters');
  if (benchRaw.length > LINEUP_LIST_MAX) return bad('bench is too long', 'bench');

  const starters: LineupSpot[] = [];
  for (let i = 0; i < startersRaw.length; i++) {
    const s = startersRaw[i] as Record<string, unknown> | null;
    const field = `starters[${i}]`;
    if (!s || typeof s !== 'object' || Array.isArray(s)) return bad(`${field} must be {player_id, x, y}`, field);
    if (typeof s.player_id !== 'string' || !ID_RE.test(s.player_id)) return bad(`${field}.player_id must be an id`, `${field}.player_id`);
    for (const k of ['x', 'y'] as const) {
      const v = s[k];
      if (typeof v !== 'number' || !Number.isFinite(v)) return bad(`${field}.${k} must be a number`, `${field}.${k}`);
    }
    starters.push({ player_id: s.player_id, x: coord(s.x as number), y: coord(s.y as number) });
  }
  const bench: string[] = [];
  for (let i = 0; i < benchRaw.length; i++) {
    const p = benchRaw[i];
    if (typeof p !== 'string' || !ID_RE.test(p)) return bad(`bench[${i}] must be a player id`, `bench[${i}]`);
    bench.push(p);
  }

  let captain: string | null = null;
  if (body.captain_player_id !== undefined && body.captain_player_id !== null && body.captain_player_id !== '') {
    if (typeof body.captain_player_id !== 'string' || !ID_RE.test(body.captain_player_id)) return bad('captain_player_id must be a player id or null', 'captain_player_id');
    captain = body.captain_player_id;
  }

  let shape: string | null = null;
  if (body.shape !== undefined && body.shape !== null) {
    if (typeof body.shape !== 'string') return bad('shape must be text or null', 'shape');
    const t = body.shape.trim().replace(/\s+/g, ' ');
    if (t.length > LINEUP_SHAPE_MAX) return bad(`shape must be at most ${LINEUP_SHAPE_MAX} characters`, 'shape');
    shape = t || null;
  }

  const seen = new Set<string>();
  for (const id of [...starters.map(s => s.player_id), ...bench]) {
    if (seen.has(id)) return { ok: false, error: { status: 400, code: 'duplicate_player', message: 'A player can only be in the lineup once.', field: id } };
    seen.add(id);
  }
  for (const id of seen) {
    if (!squad.has(id)) return unprocessable('not_in_squad', 'Every player must be in the team’s squad.', id);
  }
  const max = Math.max(0, Math.floor(rules.maxStarters));
  if (starters.length > max) return unprocessable('too_many_starters', `At most ${max} players start (players on the field).`, 'starters');
  if (captain && !seen.has(captain)) return unprocessable('captain_not_in_lineup', 'The captain must be in the lineup.', 'captain_player_id');

  return { ok: true, value: { starters, bench, captain_player_id: captain, shape } };
}

/**
 * A stored lineup with players who have left the squad taken out (they may have moved team or been
 * deleted since it was saved). A captain who left is cleared.
 */
export function lineupForSquad<T extends Pick<Lineup, 'starters' | 'bench' | 'captain_player_id'>>(lineup: T, squad: Iterable<string>): T {
  const ids = new Set(squad);
  const starters = (Array.isArray(lineup.starters) ? lineup.starters : []).filter(s => s && ids.has(s.player_id));
  const bench = (Array.isArray(lineup.bench) ? lineup.bench : []).filter(p => ids.has(p));
  const captain = lineup.captain_player_id && ids.has(lineup.captain_player_id) ? lineup.captain_player_id : null;
  return { ...lineup, starters, bench, captain_player_id: captain };
}

/** The lineup a body describes (for comparing saved vs edited). */
export function lineupKey(l: Pick<LineupInput, 'starters' | 'bench' | 'captain_player_id' | 'shape'>): string {
  return JSON.stringify([
    l.starters.map(s => [s.player_id, coord(s.x), coord(s.y)]),
    l.bench,
    l.captain_player_id ?? null,
    (l.shape ?? '').trim() || null,
  ]);
}

/** Matches whose lineups are locked for captains (admins can still edit). */
export const LOCKED_STATUSES: readonly string[] = ['completed', 'cancelled'];
export const isLineupLocked = (status: string | null | undefined): boolean => !!status && LOCKED_STATUSES.includes(status);
