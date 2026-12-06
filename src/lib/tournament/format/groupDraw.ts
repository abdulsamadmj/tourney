/**
 * The live group draw (docs/design/TOURNAMENT_FORMAT.md section 4), as a pure state machine.
 *
 * - Pots: random seeding = one pot of every team; seeded (auction_spend / manual) = pots of
 *   `groups` teams, pot 1 first, each pot emptied before the next.
 * - Groups take turns A, B, A, B... (a full group is skipped). With seeded pots of `groups` teams each
 *   pot gives one team to every group; an uneven last pot fills the first groups, which are the ones
 *   allowed one more team (groupSizes: sizes differ by at most 1).
 * - Each pick: a team is drawn uniformly from the current pot, its group is the group whose turn it
 *   is, and its position is drawn uniformly among that group's free positions (seeded: pot 1 always
 *   takes position 1, as in the World Cup draw).
 * - The last ball of a pot is forced: the screens say "automatically to Group X".
 */
import type { FormatConfig, GroupDrawPick, GroupDrawState } from './contract';
import { groupLetter, groupSizes } from './resolve';
import { shuffle, type Rng } from './rng';

export interface DrawTeam {
  id: string;
  /** Squad spend (auction_spend seeding). */
  spend?: number;
}

export interface DrawGroup {
  id: string;
  /** Letter ("A"); a stored "Group A" is fine too (the letter is taken). */
  name: string;
}

export interface PickMeta {
  at?: string;
  by?: string | null;
}

/** The pots for `teams` under the format's seeding (pot 1 first). */
export function buildPots(teams: readonly DrawTeam[], format: FormatConfig, rng: Rng, groupCount: number): string[][] {
  const ids = teams.map(t => t.id);
  if (format.seeding === 'random' || groupCount <= 1) return [[...ids]];
  if (format.seeding === 'manual') {
    const known = new Set(ids);
    const pots = (format.manualPots ?? []).map(p => p.filter(id => known.has(id))).filter(p => p.length);
    const placed = new Set(pots.flat());
    const rest = ids.filter(id => !placed.has(id));
    if (rest.length) pots.push(rest);
    return pots;
  }
  // auction_spend: highest spend first; equal spend in a fair random order.
  const spend = new Map(teams.map(t => [t.id, t.spend ?? 0]));
  const order = shuffle(ids, rng).sort((a, b) => (spend.get(b) ?? 0) - (spend.get(a) ?? 0));
  const pots: string[][] = [];
  for (let i = 0; i < order.length; i += groupCount) pots.push(order.slice(i, i + groupCount));
  return pots;
}

/** Start a group draw. `groups` default to ids "group-A".. (the server passes its tournament_groups rows). */
export function startGroupDraw(
  teams: readonly DrawTeam[],
  format: FormatConfig,
  rng: Rng,
  opts: { groups?: readonly DrawGroup[]; now?: string } = {},
): GroupDrawState {
  const count = format.type === 'league' ? 1 : Math.max(1, format.groups);
  const groups = (opts.groups ?? Array.from({ length: count }, (_, i) => ({ id: `group-${groupLetter(i)}`, name: groupLetter(i) }))).map(g => ({
    id: g.id,
    name: g.name.replace(/^group\s+/i, '').trim() || g.name,
  }));
  if (groups.length < 1) throw new Error('startGroupDraw: no groups');
  if (teams.length < groups.length) throw new Error('startGroupDraw: fewer teams than groups');
  return {
    kind: 'group_draw',
    pots: buildPots(teams, format, rng, groups.length),
    groups,
    picks: [],
    next_group_index: 0,
    done: teams.length === 0,
    started_at: opts.now ?? new Date().toISOString(),
  };
}

const totalTeams = (s: GroupDrawState) => s.picks.length + s.pots.reduce((n, p) => n + p.length, 0);

/** Seeded pots (more than one pot; emptied pots stay in the list): pot 1 takes position 1. */
const isSeeded = (s: GroupDrawState) => s.pots.length > 1;

/** Sizes of each group (by index) for this draw. */
export function drawGroupSizes(s: GroupDrawState): number[] {
  return groupSizes(totalTeams(s), s.groups.length);
}

/** Free positions (1-based) of group `gi`. */
export function freePositions(s: GroupDrawState, gi: number): number[] {
  const size = drawGroupSizes(s)[gi];
  const taken = new Set(s.picks.filter(p => p.group_id === s.groups[gi].id).map(p => p.position));
  return Array.from({ length: size }, (_, i) => i + 1).filter(n => !taken.has(n));
}

/** Index of the current pot (first non-empty), or -1 when the draw is complete. */
export function currentPot(s: GroupDrawState): number {
  return s.pots.findIndex(p => p.length > 0);
}

/** The group whose turn it is: from next_group_index, skipping full groups. -1 when none has room. */
export function turnGroup(s: GroupDrawState, from = s.next_group_index): number {
  const n = s.groups.length;
  for (let k = 0; k < n; k++) {
    const gi = (from + k) % n;
    if (freePositions(s, gi).length) return gi;
  }
  return -1;
}

export interface NextGroupPreview {
  done: boolean;
  /** 1-based pot number of the next ball. */
  pot: number | null;
  /** Teams that can come out next. */
  candidates: string[];
  /** The next ball is the last of its pot: the team is known before the draw. */
  forced: boolean;
  group: { id: string; name: string } | null;
  /** Positions the team can take (one = known). */
  positions: number[];
}

/** What the next pick can be (for the board: "Pot 2 · to Group B", "automatically to Group B"). */
export function previewGroupPick(s: GroupDrawState): NextGroupPreview {
  const pi = currentPot(s);
  if (pi < 0 || s.done) return { done: true, pot: null, candidates: [], forced: false, group: null, positions: [] };
  const gi = turnGroup(s);
  const group = gi >= 0 ? s.groups[gi] : null;
  const free = gi >= 0 ? freePositions(s, gi) : [];
  const positions = isSeeded(s) && pi === 0 && free.includes(1) ? [1] : free;
  const candidates = [...s.pots[pi]];
  return { done: false, pot: pi + 1, candidates, forced: candidates.length === 1, group, positions };
}

/** True when the next ball is forced (last of its pot). */
export function isForced(s: GroupDrawState): boolean {
  return previewGroupPick(s).forced;
}

/** Draw one team. Throws when the draw is complete. */
export function nextGroupPick(s: GroupDrawState, rng: Rng, meta: PickMeta = {}): { state: GroupDrawState; pick: GroupDrawPick } {
  const preview = previewGroupPick(s);
  if (preview.done || !preview.group || preview.pot === null) throw new Error('nextGroupPick: the draw is complete');
  const pi = preview.pot - 1;
  const pot = s.pots[pi];
  const team = pot[rng.int(pot.length)];
  const position = preview.positions.length === 1 ? preview.positions[0] : preview.positions[rng.int(preview.positions.length)];
  const gi = s.groups.findIndex(g => g.id === preview.group!.id);
  const pick: GroupDrawPick = {
    seq: s.picks.length + 1,
    team_id: team,
    group_id: preview.group.id,
    group_name: preview.group.name,
    position,
    pot: preview.pot,
    at: meta.at ?? new Date().toISOString(),
    by: meta.by ?? null,
    ...(preview.forced ? { forced: true } : {}),
  };
  const pots = s.pots.map((p, i) => (i === pi ? p.filter(id => id !== team) : [...p]));
  const draft: GroupDrawState = { ...s, pots, picks: [...s.picks, pick], next_group_index: (gi + 1) % s.groups.length };
  const done = currentPot(draft) < 0;
  return { state: { ...draft, done, next_group_index: done ? draft.next_group_index : Math.max(0, turnGroup(draft)) }, pick };
}

/** Undo the last pick: the team goes back to its pot and the turn goes back to its group. */
export function undoGroupPick(s: GroupDrawState): { state: GroupDrawState; undone: GroupDrawPick } {
  const last = s.picks[s.picks.length - 1];
  if (!last) throw new Error('undoGroupPick: nothing to undo');
  const pi = last.pot - 1;
  const pots = s.pots.map(p => [...p]);
  while (pots.length <= pi) pots.push([]);
  pots[pi].push(last.team_id);
  const gi = Math.max(0, s.groups.findIndex(g => g.id === last.group_id));
  return { state: { ...s, pots, picks: s.picks.slice(0, -1), next_group_index: gi, done: false }, undone: last };
}

/** Every remaining pick, timestamped `stepMs` apart from `startAt` (draw_auto). */
export function autoGroupPicks(s: GroupDrawState, rng: Rng, meta: { startAt: number; stepMs: number; by?: string | null }): { state: GroupDrawState; picks: GroupDrawPick[] } {
  let state = s;
  const picks: GroupDrawPick[] = [];
  let i = 0;
  while (!state.done && currentPot(state) >= 0) {
    const r = nextGroupPick(state, rng, { at: new Date(meta.startAt + i * meta.stepMs).toISOString(), by: meta.by ?? null });
    state = r.state;
    picks.push(r.pick);
    i++;
  }
  return { state, picks };
}

/** The groups with their teams in position order (A1..A4), from the draw. */
export function groupsFromDraw(s: GroupDrawState): { id: string; name: string; teams: { team_id: string; position: number }[] }[] {
  return s.groups.map(g => ({
    id: g.id,
    name: g.name,
    teams: s.picks
      .filter(p => p.group_id === g.id)
      .map(p => ({ team_id: p.team_id, position: p.position }))
      .sort((a, b) => a.position - b.position),
  }));
}
