/**
 * Pure model of the lineup editor (unit tested in __tests__/editorModel.test.ts): moving players
 * between the pitch, the bench and the rest of the squad, swaps, the captain, auto-fill ("Use my
 * squad") and picking the lineup to copy from an earlier match. No position rules anywhere.
 */
import type { LineupInput, LineupSpot } from '@/lib/matchday/contract';
import { coord } from '@/lib/matchday/lineup';
import { buildLineup, type Line } from '@/features/auction/rounds/formation';
import type { PlayerPosition } from '@/types/database.types';

export type EditorLineup = LineupInput;
export type Zone = 'pitch' | 'bench' | 'squad';

export const EMPTY_LINEUP: EditorLineup = { starters: [], bench: [], captain_player_id: null, shape: null };

/**
 * A team's lineup is placed on its own HALF of the pitch (the editor and the read-only pitch show
 * that half: the halfway line at the top, the own goal at the bottom), so both teams' lineups fit one
 * full pitch as they were set (MatchPitch). Lineup coordinates: x 0..1 across, y 0 at the halfway
 * line, 1 at the own goal line. Where the half is drawn inside its box: players at x/y 0 or 1 still
 * sit on the grass, clear of the lines.
 */
export const PITCH_INSET = { x: 0.08, top: 0.11, bottom: 0.1 } as const;

/** Lineup coordinates (0..1) -> fraction of the half-pitch box. */
export function toView(x: number, y: number): { left: number; top: number } {
  return { left: PITCH_INSET.x + x * (1 - 2 * PITCH_INSET.x), top: PITCH_INSET.top + y * (1 - PITCH_INSET.top - PITCH_INSET.bottom) };
}

/** Fraction of the half-pitch box -> lineup coordinates, clamped to 0..1. */
export function fromView(left: number, top: number): { x: number; y: number } {
  return { x: coord((left - PITCH_INSET.x) / (1 - 2 * PITCH_INSET.x)), y: coord((top - PITCH_INSET.top) / (1 - PITCH_INSET.top - PITCH_INSET.bottom)) };
}

export function zoneOf(l: EditorLineup, id: string): Zone {
  if (l.starters.some(s => s.player_id === id)) return 'pitch';
  if (l.bench.includes(id)) return 'bench';
  return 'squad';
}

const without = (l: EditorLineup, id: string): EditorLineup => ({
  ...l,
  starters: l.starters.filter(s => s.player_id !== id),
  bench: l.bench.filter(b => b !== id),
});

/** Put a player on the pitch at x/y (moving them if already there). */
export function placeAt(l: EditorLineup, id: string, x: number, y: number): EditorLineup {
  const spot: LineupSpot = { player_id: id, x: coord(x), y: coord(y) };
  const i = l.starters.findIndex(s => s.player_id === id);
  if (i >= 0) return { ...l, starters: l.starters.map((s, k) => (k === i ? spot : s)) };
  const rest = without(l, id);
  return { ...rest, starters: [...rest.starters, spot] };
}

/** Move a player to the bench (at `index`, default the end). */
export function toBench(l: EditorLineup, id: string, index?: number): EditorLineup {
  const rest = without(l, id);
  const bench = [...rest.bench];
  bench.splice(index === undefined ? bench.length : Math.max(0, Math.min(index, bench.length)), 0, id);
  return { ...rest, bench };
}

/** Take a player out of the lineup (back to the squad). A captain taken out is no longer captain. */
export function toSquad(l: EditorLineup, id: string): EditorLineup {
  const rest = without(l, id);
  return rest.captain_player_id === id ? { ...rest, captain_player_id: null } : rest;
}

/**
 * Swap two players: each takes the other's place (pitch spot, bench slot, or out of the lineup).
 * A captain who ends up out of the lineup is no longer captain.
 */
export function swapPlayers(l: EditorLineup, a: string, b: string): EditorLineup {
  if (a === b) return l;
  if (zoneOf(l, a) === 'squad' && zoneOf(l, b) === 'squad') return l;
  // Every listed place of one becomes the other's: a pitch spot, a bench slot; a player who was
  // in neither list (the squad) takes the other's place and the other drops out.
  const rename = (id: string) => (id === a ? b : id === b ? a : id);
  const next: EditorLineup = { ...l, starters: l.starters.map(s => ({ ...s, player_id: rename(s.player_id) })), bench: l.bench.map(rename) };
  const ids = new Set([...next.starters.map(s => s.player_id), ...next.bench]);
  return next.captain_player_id && !ids.has(next.captain_player_id) ? { ...next, captain_player_id: null } : next;
}

/** Make a player captain (null clears; toggles off when they already are). */
export function setCaptain(l: EditorLineup, id: string | null): EditorLineup {
  return { ...l, captain_player_id: id && l.captain_player_id !== id ? id : null };
}

/**
 * The starter nearest a point of the pitch box (pixels), within `radius` px, or null. `except` is
 * the player being dragged.
 */
export function starterAt(l: EditorLineup, px: number, py: number, box: { width: number; height: number }, radius: number, except?: string): string | null {
  let best: string | null = null;
  let bestD = radius;
  for (const s of l.starters) {
    if (s.player_id === except) continue;
    const v = toView(s.x, s.y);
    const d = Math.hypot(v.left * box.width - px, v.top * box.height - py);
    if (d <= bestD) {
      bestD = d;
      best = s.player_id;
    }
  }
  return best;
}

/** A free spot for one more starter: the candidate point farthest from everyone already placed. */
export function freeSpot(l: EditorLineup): { x: number; y: number } {
  if (!l.starters.length) return { x: 0.5, y: 0.6 };
  let best = { x: 0.5, y: 0.5 };
  let bestD = -1;
  for (let gy = 0.2; gy <= 0.9001; gy += 0.1) {
    for (let gx = 0.15; gx <= 0.8501; gx += 0.1) {
      const d = Math.min(...l.starters.map(s => Math.hypot(s.x - gx, (s.y - gy) * 1.4)));
      if (d > bestD + 1e-9) {
        bestD = d;
        best = { x: coord(gx), y: coord(gy) };
      }
    }
  }
  return best;
}

/* ------------------------------------------------------------------ auto-fill */

export interface SquadEntry {
  player_id: string;
  name: string;
  position?: PlayerPosition | string | null;
  /** team_members.assignment_type: 'captain' starts first and wears the armband. */
  assignment_type?: string | null;
  rating?: number | null;
}

const RANK: Record<string, number> = { captain: 0, pre_registered: 1, auction_acquired: 2, replacement: 3 };

/** Height of each line on the pitch (y: own goal 1 -> opponent goal 0). */
const GK_Y = 0.92;
const LINE_Y_FROM = 0.72;
const LINE_Y_TO = 0.26;

function spreadX(n: number): number[] {
  if (n <= 1) return [0.5];
  const width = Math.min(0.84, 0.24 * (n - 1));
  return Array.from({ length: n }, (_, i) => coord(0.5 - width / 2 + (i * width) / (n - 1)));
}

/**
 * "Use my squad": starters in a sensible default shape (a keeper if there is one, then defence,
 * midfield and attack by the players' listed positions, src/features/auction/rounds/formation.ts),
 * the rest on the bench, the team's captain wearing the armband. Everything stays freely movable.
 */
export function autoFill(squad: readonly SquadEntry[], onField: number): EditorLineup {
  const sorted = [...squad].sort(
    (a, b) =>
      (RANK[a.assignment_type ?? ''] ?? 4) - (RANK[b.assignment_type ?? ''] ?? 4) ||
      (b.rating ?? 0) - (a.rating ?? 0) ||
      a.name.localeCompare(b.name),
  );
  const built = buildLineup(sorted, e => (e.position ?? null) as PlayerPosition | null, onField);
  const outfield: Line[] = (['DEF', 'MID', 'FWD'] as const).filter(l => built.lines[l].length > 0);
  const starters: LineupSpot[] = [];
  for (const gk of built.lines.GK) starters.push({ player_id: gk.player_id, x: 0.5, y: GK_Y });
  outfield.forEach((line, i) => {
    const y = outfield.length === 1 ? 0.5 : LINE_Y_FROM + ((LINE_Y_TO - LINE_Y_FROM) * i) / (outfield.length - 1);
    const xs = spreadX(built.lines[line].length);
    built.lines[line].forEach((e, k) => starters.push({ player_id: e.player_id, x: xs[k], y: coord(y) }));
  });
  const captain = squad.find(e => e.assignment_type === 'captain')?.player_id ?? null;
  const inLineup = new Set([...starters.map(s => s.player_id), ...built.bench.map(e => e.player_id)]);
  return {
    starters,
    bench: built.bench.map(e => e.player_id),
    captain_player_id: captain && inLineup.has(captain) ? captain : null,
    shape: built.formation || null,
  };
}

/* ------------------------------------------------------------------ copy from last match */

export interface MatchRef {
  id: string;
  scheduled_at: string | null;
  match_number: number;
  home_team_id: string | null;
  away_team_id: string | null;
}

const kickoff = (m: MatchRef) => (m.scheduled_at ? Date.parse(m.scheduled_at) : NaN);

/**
 * The team's other matches in the order to look for a lineup to copy: earlier matches, most recent
 * first (by kick-off, else match number), then later ones nearest first. At most `limit`.
 */
export function copyCandidates(matches: readonly MatchRef[], current: MatchRef, teamId: string, limit = 8): MatchRef[] {
  const order = (m: MatchRef) => {
    const k = kickoff(m);
    return Number.isNaN(k) ? m.match_number * 1e3 : k;
  };
  const here = order(current);
  const mine = matches.filter(m => m.id !== current.id && (m.home_team_id === teamId || m.away_team_id === teamId));
  const before = mine.filter(m => order(m) < here || (order(m) === here && m.match_number < current.match_number)).sort((a, b) => order(b) - order(a) || b.match_number - a.match_number);
  const after = mine.filter(m => !before.includes(m)).sort((a, b) => order(a) - order(b) || a.match_number - b.match_number);
  return [...before, ...after].slice(0, limit);
}
