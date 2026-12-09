/**
 * The tournament flow commands (draw_start / draw_next / draw_auto / draw_undo / draw_end /
 * draw_reset / draw_replay / fixtures_replay / fixtures_retime) and match finalisation as pure functions over a snapshot of the tournament's data.
 * They return the list of changes to write; the AuctionRoom turns them into one D1 batch
 * (worker/format/flow.ts) and the offline demo store applies them to its slice, so both backends
 * follow exactly the same rules.
 */
import type { CelebrateAction, DrawOp, DrawState, FormatConfig, GroupDrawPick, GroupDrawState, KnockoutDrawPick, KnockoutDrawState, TournamentFlow, TournamentStage } from './contract';
import type { FixtureGroup, PlannedMatch } from './fixtures';
import { generateGroupFixtures, generateKnockoutMatches } from './fixtures';
import { autoGroupPicks, groupsFromDraw, nextGroupPick, previewGroupPick, startGroupDraw, undoGroupPick } from './groupDraw';
import { autoKnockoutPicks, nextKnockoutPick, presetKnockoutDraw, previewKnockoutPick, slotGroup, startKnockoutDraw, undoKnockoutPick, type Qualifier } from './knockoutDraw';
import { formatProblems, groupLetter, isPresetBracket, presetPairs, scheduleStart } from './resolve';
import { hasMatchDays, planTournament } from './schedule';
import { shuffle, type Rng } from './rng';
import { computeStandings, qualifiersFromStandings } from './standings';

/** Seconds between draw_auto picks on the screens (one animation beat each). */
export const AUTO_PICK_STEP_MS = 4000;

export interface FlowMatch {
  id: string;
  code?: string | null;
  stage: string;
  status: string;
  group_id: string | null;
  home_team_id: string | null;
  away_team_id: string | null;
  home_score: number;
  away_score: number;
  is_knockout?: boolean;
  scheduled_at: string | null;
  match_number: number;
  /** Pitch (fixtures_retime compares it). */
  venue?: string | null;
  /** Placeholder labels ("1A", "W:SF1"): a preset bracket's first round is filled by them. */
  home_source?: string | null;
  away_source?: string | null;
}

export interface FlowData {
  tournamentId: string;
  format: FormatConfig;
  flow: TournamentFlow | null;
  tournament?: { tournament_date?: string | null; start_time?: string | null } | null;
  /** Teams (spend: squad spend, for auction_spend seeding), in a stable order (name). */
  teams: readonly { id: string; spend?: number }[];
  groups: readonly { id: string; name: string; order_index: number }[];
  groupTeams: readonly { group_id: string; team_id: string; position: number | null }[];
  matches: readonly FlowMatch[];
  /** Card points per team (fair play), when known. */
  cards?: Record<string, number> | null;
  /** The auction: a lot in the ring or a randomiser / reveal in progress blocks the group draw. */
  auction?: { phase?: string | null; current_player_id?: string | null } | null;
}

export type NewMatch = PlannedMatch & { id: string; next_match_id: string | null; loser_next_match_id: string | null };

export type FlowChange =
  | { type: 'flow'; stage: TournamentStage; draw_state: DrawState | null; lots?: string[] | null }
  | { type: 'delete_groups' }
  | { type: 'insert_groups'; groups: { id: string; name: string; order_index: number }[] }
  | { type: 'insert_group_team'; group_id: string; team_id: string; position: number; pot: number }
  | { type: 'delete_group_team'; group_id: string; team_id: string }
  /** Delete matches not live or completed: all, the group stage's, or the knockout ones. */
  | { type: 'delete_unplayed_matches'; scope: 'all' | 'group' | 'knockout' }
  | { type: 'insert_matches'; matches: NewMatch[] }
  /** The Road to the Final celebration: (re)started at `at`, or skipped (null). */
  | { type: 'celebrate'; at: string | null }
  /** Teams of matches not live or completed (a preset bracket filled from the final standings). */
  | { type: 'set_match_teams'; matches: { id: string; home_team_id: string | null; away_team_id: string | null }[] }
  /** New kick-off times (and pitches) for matches not live or completed (fixtures_retime). */
  | { type: 'retime_matches'; matches: { id: string; scheduled_at: string; venue: string }[] };

export interface FlowError {
  status: number;
  code: string;
  message: string;
}

export type FlowResult = { ok: true; changes: FlowChange[]; data: Record<string, unknown> } | { ok: false; error: FlowError };

export interface FlowCtx {
  rng: Rng;
  now: string;
  by: string | null;
  newId: () => string;
}

const fail = (status: number, code: string, message: string): FlowResult => ({ ok: false, error: { status, code, message } });

const PLAYED = new Set(['live', 'completed']);
const isKnockoutMatch = (m: FlowMatch) => m.stage !== 'group' || !!m.is_knockout;
const groupMatches = (d: FlowData) => d.matches.filter(m => !isKnockoutMatch(m));

/** Every group-stage match is completed (and there is at least one). */
export function groupStageComplete(matches: readonly FlowMatch[]): boolean {
  const g = matches.filter(m => !isKnockoutMatch(m));
  return g.length > 0 && g.every(m => m.status === 'completed');
}

/** The groups of the data with their teams in position order (legacy rows without positions get them by order). */
export function boardGroups(d: Pick<FlowData, 'groups' | 'groupTeams'>): { id: string; name: string; teams: { team_id: string; position: number }[] }[] {
  return [...d.groups]
    .sort((a, b) => a.order_index - b.order_index || a.name.localeCompare(b.name))
    .map(g => {
      const rows = d.groupTeams.filter(gt => gt.group_id === g.id);
      const sorted = [...rows].sort((a, b) => (a.position ?? 1e9) - (b.position ?? 1e9));
      return {
        id: g.id,
        name: g.name.replace(/^group\s+/i, '').trim() || g.name,
        teams: sorted.map((gt, i) => ({ team_id: gt.team_id, position: gt.position ?? i + 1 })),
      };
    });
}

function withIds(planned: PlannedMatch[], newId: () => string): NewMatch[] {
  const ids = new Map(planned.map(m => [m.code, newId()]));
  return planned.map(m => ({
    ...m,
    id: ids.get(m.code)!,
    next_match_id: m.next_code ? ids.get(m.next_code) ?? null : null,
    loser_next_match_id: m.loser_next_code ? ids.get(m.loser_next_code) ?? null : null,
  }));
}

function standingsOf(d: FlowData) {
  const groups = boardGroups(d);
  return {
    groups,
    standings: computeStandings(groups, groupMatches(d), d.format, { cards: d.cards, lots: d.flow?.lots, lotsSeed: d.tournamentId }),
  };
}

/** The knockout qualifiers (best-ranked first) from the final group standings, or every team in a straight knockout. */
export function knockoutQualifiers(d: FlowData): Qualifier[] {
  if (d.format.type === 'knockout') return d.teams.map((t, i) => ({ slot: `T${i + 1}`, team_id: t.id }));
  const { groups, standings } = standingsOf(d);
  return qualifiersFromStandings(groups, standings, d.format, { lots: d.flow?.lots, lotsSeed: d.tournamentId });
}

/** Run one draw command. The caller has checked the actor is an admin of the tournament. */
export function drawOp(d: FlowData, op: DrawOp, body: { kind?: 'group' | 'knockout' }, ctx: FlowCtx): FlowResult {
  const stage: TournamentStage = d.flow?.stage ?? 'setup';
  const state = d.flow?.draw_state ?? null;
  const f = d.format;
  const groupPlayed = groupMatches(d).some(m => PLAYED.has(m.status));
  const knockoutPlayed = d.matches.some(m => isKnockoutMatch(m) && PLAYED.has(m.status));

  switch (op) {
    case 'draw_start': {
      if (body.kind !== 'group' && body.kind !== 'knockout') return fail(400, 'bad_request', "kind must be 'group' or 'knockout'");
      if (body.kind === 'group') {
        if (f.type === 'knockout') return fail(409, 'wrong_format', 'This format has no group stage: start the knockout draw.');
        if (stage !== 'setup' && stage !== 'group_draw') return fail(409, 'wrong_stage', 'The group draw is over. Reset it first (only before any group match is played).');
        if (groupPlayed) return fail(409, 'matches_played', 'Group matches have already been played.');
        const busy = auctionBusy(d);
        if (busy) return busy;
        const problems = formatProblems(f, d.teams.length);
        if (problems.length) return fail(409, d.teams.length < 2 ? 'not_enough_teams' : 'invalid_format', problems.join(' '));
        const count = f.type === 'league' ? 1 : f.groups;
        const groups = Array.from({ length: count }, (_, i) => ({ id: ctx.newId(), name: f.type === 'league' ? 'League' : `Group ${groupLetter(i)}`, order_index: i + 1 }));
        const next = startGroupDraw(d.teams, f, ctx.rng, { groups, now: ctx.now });
        const lots = shuffle(d.teams.map(t => t.id), ctx.rng);
        return {
          ok: true,
          changes: [
            { type: 'delete_unplayed_matches', scope: 'all' },
            { type: 'delete_groups' },
            { type: 'insert_groups', groups },
            { type: 'flow', stage: 'group_draw', draw_state: next, lots },
          ],
          data: { success: true, stage: 'group_draw', state: next },
        };
      }
      // Knockout draw.
      if (f.type === 'league') return fail(409, 'wrong_format', 'A league has no knockout rounds.');
      if (isPresetBracket(f)) return fail(409, 'preset_bracket', 'The knockout pairs are preset: the knockout fixtures fill in when the last group match is finalised.');
      if (knockoutPlayed) return fail(409, 'matches_played', 'Knockout matches have already been played.');
      let lots = d.flow?.lots ?? null;
      if (f.type === 'knockout') {
        if (stage !== 'setup' && stage !== 'knockout_draw' && stage !== 'knockout') return fail(409, 'wrong_stage', 'The knockout draw cannot start now.');
        const busy = auctionBusy(d);
        if (busy) return busy;
        if (d.teams.length < 2) return fail(409, 'not_enough_teams', 'At least 2 teams are needed.');
        lots ??= shuffle(d.teams.map(t => t.id), ctx.rng);
      } else {
        if (stage === 'setup' || stage === 'group_draw') return fail(409, 'wrong_stage', 'Draw the groups and play the group stage first.');
        if (stage === 'completed') return fail(409, 'wrong_stage', 'The tournament is completed.');
        if (!groupStageComplete(d.matches)) return fail(409, 'group_stage_incomplete', 'Every group match must be completed before the knockout draw.');
      }
      const qualifiers = knockoutQualifiers({ ...d, flow: d.flow ? { ...d.flow, lots } : null });
      if (qualifiers.length < 2) return fail(409, 'not_enough_teams', 'At least 2 qualifiers are needed for the knockout rounds.');
      const next = startKnockoutDraw(qualifiers, f, ctx.rng, { now: ctx.now });
      return {
        ok: true,
        changes: [
          { type: 'delete_unplayed_matches', scope: 'knockout' },
          { type: 'flow', stage: 'knockout_draw', draw_state: next, lots },
        ],
        data: { success: true, stage: 'knockout_draw', state: next },
      };
    }

    case 'draw_next':
    case 'draw_auto': {
      if (!state || (stage !== 'group_draw' && stage !== 'knockout_draw')) return fail(409, 'no_draw', 'No draw is running.');
      if (state.done) return fail(409, 'draw_done', 'Every team has been drawn. Finish the draw.');
      if (state.kind === 'group_draw') {
        const meta = { startAt: Date.parse(ctx.now), stepMs: AUTO_PICK_STEP_MS, by: ctx.by };
        const r = op === 'draw_auto' ? autoGroupPicks(state, ctx.rng, meta) : (() => {
          const one = nextGroupPick(state, ctx.rng, { at: ctx.now, by: ctx.by });
          return { state: one.state, picks: [one.pick] };
        })();
        return {
          ok: true,
          changes: [...r.picks.map(groupTeamInsert), { type: 'flow', stage, draw_state: r.state }],
          data: { success: true, ...(op === 'draw_next' ? { pick: r.picks[0] } : { picks: r.picks }), state: r.state, next: previewGroupPick(r.state) },
        };
      }
      const meta = { startAt: Date.parse(ctx.now), stepMs: AUTO_PICK_STEP_MS, by: ctx.by };
      const r = op === 'draw_auto' ? autoKnockoutPicks(state, ctx.rng, meta) : (() => {
        const one = nextKnockoutPick(state, ctx.rng, { at: ctx.now, by: ctx.by });
        return { state: one.state, picks: [one.pick] as KnockoutDrawPick[] };
      })();
      return {
        ok: true,
        changes: [{ type: 'flow', stage, draw_state: r.state }],
        data: { success: true, ...(op === 'draw_next' ? { pick: r.picks[0] } : { picks: r.picks }), state: r.state, next: previewKnockoutPick(r.state) },
      };
    }

    case 'draw_undo': {
      if (!state || (stage !== 'group_draw' && stage !== 'knockout_draw')) return fail(409, 'no_draw', 'No draw is running.');
      if (!state.picks.length) return fail(409, 'nothing_to_undo', 'No pick to undo.');
      if (state.kind === 'group_draw') {
        const r = undoGroupPick(state);
        return {
          ok: true,
          changes: [{ type: 'delete_group_team', group_id: r.undone.group_id, team_id: r.undone.team_id }, { type: 'flow', stage, draw_state: r.state }],
          data: { success: true, undone: r.undone, state: r.state },
        };
      }
      const r = undoKnockoutPick(state);
      return { ok: true, changes: [{ type: 'flow', stage, draw_state: r.state }], data: { success: true, undone: r.undone, state: r.state } };
    }

    case 'draw_end': {
      if (!state || (stage !== 'group_draw' && stage !== 'knockout_draw')) return fail(409, 'no_draw', 'No draw is running.');
      if (!state.done) return fail(409, 'draw_incomplete', 'Draw every team before finishing the draw.');
      if (state.kind === 'group_draw') {
        const league = f.type === 'league';
        const groups = groupsFromDraw(state);
        const { planned, warning } = plannedGroupFixtures(d, groups);
        // Preset bracket: the knockout fixtures too, with placeholders until the standings are final.
        const ko = isPresetBracket(f) ? plannedKnockoutFixtures(d, presetKnockoutDraw(presetPairs(f), null), planned.length + 1, groups, planned) : null;
        const matches = withIds([...planned, ...(ko?.planned ?? [])], ctx.newId);
        const nextStage: TournamentStage = league ? 'league' : 'group_stage';
        const problem = warning ?? ko?.warning ?? null;
        return {
          ok: true,
          changes: [{ type: 'delete_unplayed_matches', scope: 'all' }, { type: 'insert_matches', matches }, { type: 'flow', stage: nextStage, draw_state: state }],
          data: { success: true, stage: nextStage, matches: matches.length, ...(problem ? { warning: problem } : {}) },
        };
      }
      const keep = d.matches.filter(m => !isKnockoutMatch(m) || PLAYED.has(m.status));
      const firstNumber = Math.max(0, ...keep.map(m => m.match_number)) + 1;
      const { planned, warning } = plannedKnockoutFixtures(d, state, firstNumber);
      const matches = withIds(planned, ctx.newId);
      return {
        ok: true,
        changes: [{ type: 'delete_unplayed_matches', scope: 'knockout' }, { type: 'insert_matches', matches }, { type: 'flow', stage: 'knockout', draw_state: state }],
        data: { success: true, stage: 'knockout', matches: matches.length, ...(warning ? { warning } : {}) },
      };
    }

    case 'knockout_sync': {
      // Group stage: only the preset bracket's knockout fixtures follow the saved format (the
      // settings save); every other fixture keeps its kick-off.
      if (stage !== 'group_stage') return { ok: true, changes: [], data: { success: true, stage, knockout: 0 } };
      const sync = presetKnockoutSync(d, ctx.newId);
      return {
        ok: true,
        changes: sync?.changes ?? [],
        data: { success: true, stage, knockout: sync?.made ?? 0, ...(sync?.warning ? { warning: sync.warning } : {}) },
      };
    }

    case 'fixtures_retime': {
      // The unplayed fixtures get the times (and pitches) of the current schedule plan.
      if (stage !== 'group_stage' && stage !== 'league' && stage !== 'knockout_draw' && stage !== 'knockout') {
        return fail(409, 'wrong_stage', 'Fixtures are re-timed once they exist (group stage, league or knockout).');
      }
      const groups = boardGroups(d);
      const want = new Map<string, PlannedMatch>();
      let warning: string | null = null;
      if (f.type !== 'knockout' && groups.length) {
        const g = plannedGroupFixtures(d, groups);
        g.planned.forEach(m => want.set(m.code, m));
        warning = g.warning;
      }
      // Group stage: a preset bracket's placeholder fixtures follow the saved pairs (made, rebuilt,
      // or removed when the bracket is no longer preset).
      const sync = stage === 'group_stage' ? presetKnockoutSync(d, ctx.newId) : null;
      const ko = sync || !d.matches.some(isKnockoutMatch)
        ? null
        : isPresetBracket(f)
          ? presetKnockoutDraw(presetPairs(f), null)
          : state?.kind === 'knockout_draw' && state.done
            ? state
            : null;
      if (ko) {
        const k = plannedKnockoutFixtures(d, ko, 1);
        k.planned.forEach(m => want.set(m.code, m));
        warning ??= k.warning;
      }
      const retimed = d.matches
        .filter(m => !PLAYED.has(m.status) && m.code && want.has(m.code))
        .map(m => ({ m, p: want.get(m.code!)! }))
        .filter(({ m, p }) => m.scheduled_at === null || Date.parse(m.scheduled_at) !== Date.parse(p.scheduled_at) || (m as { venue?: string | null }).venue !== p.venue)
        .map(({ m, p }) => ({ id: m.id, scheduled_at: p.scheduled_at, venue: p.venue }));
      if (!want.size && !sync) return fail(409, 'no_fixtures', 'There are no fixtures to re-time.');
      const kept = sync ? retimed.filter(r => !isKnockoutMatch(d.matches.find(m => m.id === r.id)!)) : retimed;
      return {
        ok: true,
        changes: [...(kept.length ? [{ type: 'retime_matches' as const, matches: kept }] : []), ...(sync?.changes ?? [])],
        data: { success: true, stage, retimed: kept.length, ...(sync ? { knockout: sync.made } : {}), ...(warning ?? sync?.warning ? { warning: warning ?? sync?.warning } : {}) },
      };
    }

    case 'draw_replay': {
      // Every screen plays the group draw again, pick by pick (draw_state.group_replay).
      if (stage !== 'group_stage' && stage !== 'league' && stage !== 'knockout_draw' && stage !== 'knockout' && stage !== 'completed') {
        return fail(409, 'wrong_stage', 'The group draw replays once it is finished.');
      }
      const source = state?.kind === 'group_draw' ? state : groupDrawFromBoard(d);
      if (!source?.picks.length) return fail(409, 'no_draw', 'There is no group draw to replay.');
      const replay = replayOf(source, ctx.now);
      const next = state ? ({ ...state, group_replay: replay } as DrawState) : replay;
      return { ok: true, changes: [{ type: 'flow', stage, draw_state: next }], data: { success: true, stage, replay_at: ctx.now, picks: replay.picks.length } };
    }

    case 'fixtures_replay': {
      // Every screen plays the fixtures reveal again from now (the draw's state carries the time).
      const kindNow = stage === 'group_stage' || stage === 'league' ? 'group' : stage === 'knockout' ? 'knockout' : null;
      if (!kindNow) return fail(409, 'wrong_stage', 'The fixtures reveal plays once a draw is finished (group stage or knockout).');
      const has = kindNow === 'group' ? groupMatches(d).length > 0 : d.matches.some(isKnockoutMatch);
      if (!has) return fail(409, 'no_fixtures', 'There are no fixtures to reveal yet.');
      const next = state ? ({ ...state, fixtures_replay_at: ctx.now } as DrawState) : null;
      return { ok: true, changes: [{ type: 'flow', stage, draw_state: next }], data: { success: true, stage, replay_at: ctx.now } };
    }

    case 'draw_reset': {
      if (f.type === 'knockout') {
        if (knockoutPlayed) return fail(409, 'matches_played', 'Knockout matches have already been played.');
      } else if (groupPlayed) {
        return fail(409, 'matches_played', 'Group matches have been played: the group draw can no longer be reset. Start the knockout draw again instead.');
      }
      return {
        ok: true,
        changes: [{ type: 'delete_unplayed_matches', scope: 'all' }, { type: 'delete_groups' }, { type: 'flow', stage: 'setup', draw_state: null, lots: null }],
        data: { success: true, stage: 'setup' },
      };
    }
  }
  return fail(400, 'unknown_op', 'Unknown draw command');
}

/**
 * `celebrate {action}`: the admin replays the Road to the Final on every screen (play: a new
 * celebrate_at) or skips to the champions board (skip: celebrate_at null). Completed stage only.
 */
export function celebrateOp(d: Pick<FlowData, 'flow'>, action: CelebrateAction, ctx: Pick<FlowCtx, 'now'>): FlowResult {
  if (action !== 'play' && action !== 'skip') return fail(400, 'bad_request', "action must be 'play' or 'skip'");
  if (d.flow?.stage !== 'completed') return fail(409, 'wrong_stage', 'The Road to the Final plays once the tournament is completed.');
  const at = action === 'play' ? ctx.now : null;
  return { ok: true, changes: [{ type: 'celebrate', at }], data: { success: true, celebrate_at: at } };
}

/**
 * The group (or league) fixtures of the drawn groups: on the match-day plan when the format has
 * match days (src/lib/tournament/format/schedule.ts; `warning` when it does not fit), else the
 * classic schedule from the first kick-off.
 */
function plannedGroupFixtures(d: FlowData, groups: readonly FixtureGroup[]): { planned: PlannedMatch[]; warning: string | null } {
  const f = d.format;
  if (hasMatchDays(f)) {
    const plan = planTournament({ format: f, groups, teamCount: d.teams.length });
    if (plan.group.length || plan.problem) return { planned: plan.group, warning: plan.problem };
  }
  return { planned: generateGroupFixtures(groups, f, scheduleStart(f, d.tournament), { league: f.type === 'league' }), warning: null };
}

/**
 * The knockout fixtures of a finished knockout draw: on the same match-day plan as the group
 * fixtures (the board's groups), else classic: after the last group kick-off (rest slots), or from
 * the first kick-off in a straight knockout.
 */
function plannedKnockoutFixtures(
  d: FlowData,
  draw: KnockoutDrawState,
  firstNumber: number,
  groups: readonly FixtureGroup[] = boardGroups(d),
  groupRows: readonly { scheduled_at: string | null }[] = groupMatches(d),
): { planned: PlannedMatch[]; warning: string | null } {
  const f = d.format;
  if (hasMatchDays(f)) {
    const plan = planTournament({ format: f, groups: f.type === 'knockout' ? [] : groups, teamCount: d.teams.length, knockout: draw });
    if (plan.knockout.length || plan.problem) {
      const planned = plan.knockout.map((m, i) => ({ ...m, match_number: firstNumber + i }));
      return { planned, warning: plan.problem };
    }
  }
  const timed = groupRows.filter(m => m.scheduled_at);
  const lastGroup = timed.length ? Math.max(...timed.map(m => Date.parse(m.scheduled_at!))) : null;
  const base = f.type === 'knockout' || lastGroup === null ? scheduleStart(f, d.tournament) : new Date(lastGroup);
  const firstSlot = f.type === 'knockout' || lastGroup === null ? 0 : 1 + f.schedule.minRestSlots;
  return { planned: generateKnockoutMatches(draw, f, base, { firstSlot, firstNumber }), warning: null };
}

const groupTeamInsert = (p: GroupDrawPick): FlowChange => ({ type: 'insert_group_team', group_id: p.group_id, team_id: p.team_id, position: p.position, pot: p.pot });

/** A finished group draw rebuilt from the groups (its state was replaced by the knockout draw): position by position, the groups taking turns. */
function groupDrawFromBoard(d: FlowData): GroupDrawState | null {
  const groups = boardGroups(d);
  if (!groups.length) return null;
  const size = Math.max(0, ...groups.map(g => g.teams.length));
  const picks: GroupDrawPick[] = [];
  for (let pos = 0; pos < size; pos++) {
    for (const g of groups) {
      const t = g.teams[pos];
      if (t) picks.push({ seq: picks.length + 1, team_id: t.team_id, group_id: g.id, group_name: g.name, position: t.position, pot: 1, at: '', by: null });
    }
  }
  return { kind: 'group_draw', pots: [[]], groups: groups.map(g => ({ id: g.id, name: g.name })), picks, next_group_index: 0, done: true, started_at: '' };
}

/** The group draw as a replay from `now`: a new start and its picks AUTO_PICK_STEP_MS apart. */
function replayOf(s: GroupDrawState, now: string): GroupDrawState {
  const t0 = Date.parse(now);
  const picks = [...s.picks].sort((a, b) => a.seq - b.seq).map((p, i) => ({ ...p, at: new Date(t0 + i * AUTO_PICK_STEP_MS).toISOString() }));
  const { fixtures_replay_at: _fx, group_replay: _gr, ...rest } = s;
  return { ...rest, picks, done: true, started_at: now };
}

/**
 * Group stage: the knockout placeholder fixtures to match the format (fixtures_retime). Preset
 * bracket: made when missing, rebuilt when their first-round sources or codes differ from the saved
 * pairs; any other bracket: unplayed knockout fixtures removed (the knockout draw makes them). Null
 * when already in line.
 */
function presetKnockoutSync(d: FlowData, newId: () => string): { changes: FlowChange[]; made: number; warning: string | null } | null {
  const existing = d.matches.filter(isKnockoutMatch);
  if (existing.some(m => PLAYED.has(m.status))) return null;
  if (!isPresetBracket(d.format)) {
    return existing.length ? { changes: [{ type: 'delete_unplayed_matches', scope: 'knockout' }], made: 0, warning: null } : null;
  }
  const firstNumber = Math.max(0, ...groupMatches(d).map(m => m.match_number)) + 1;
  const { planned, warning } = plannedKnockoutFixtures(d, presetKnockoutDraw(presetPairs(d.format), null), firstNumber);
  const key = (m: { code?: string | null; home_source?: string | null; away_source?: string | null }) => `${m.code}|${m.home_source ?? ''}|${m.away_source ?? ''}`;
  const same = existing.length === planned.length && planned.every(p => existing.some(m => key(m) === key(p)));
  if (same) return null;
  const changes: FlowChange[] = [];
  if (existing.length) changes.push({ type: 'delete_unplayed_matches', scope: 'knockout' });
  changes.push({ type: 'insert_matches', matches: withIds(planned, newId) });
  return { changes, made: planned.length, warning };
}

/**
 * Preset bracket (format.bracket 'preset'): the first-round teams once the group stage is over.
 * `d` has the just-finalised match completed. When every group match is completed and no knockout
 * match has started, the knockout matches whose sources are standings slots ("1A") get the
 * qualifiers and the stage moves on to knockout (every screen plays the knockout fixtures reveal).
 * A group result corrected afterwards refills them. No changes otherwise.
 */
export function presetKnockoutFill(d: FlowData, newId: () => string): FlowChange[] {
  const f = d.format;
  const stage = d.flow?.stage;
  if (!isPresetBracket(f) || (stage !== 'group_stage' && stage !== 'knockout')) return [];
  if (!groupStageComplete(d.matches) || d.matches.some(m => isKnockoutMatch(m) && PLAYED.has(m.status))) return [];
  const bySlot = new Map(knockoutQualifiers(d).map(q => [q.slot, q.team_id]));
  if (!d.matches.some(isKnockoutMatch)) {
    // No placeholder fixtures (the bracket was switched to preset without re-timing): make them now, filled.
    const draw = presetKnockoutDraw(presetPairs(f), Object.fromEntries(bySlot));
    const { planned } = plannedKnockoutFixtures(d, draw, Math.max(0, ...d.matches.map(m => m.match_number)) + 1);
    return [{ type: 'insert_matches', matches: withIds(planned, newId) }, { type: 'flow', stage: 'knockout', draw_state: d.flow?.draw_state ?? null }];
  }
  const fill = (source: string | null | undefined, current: string | null) => (source && slotGroup(source) ? bySlot.get(source) ?? null : current);
  const set = d.matches
    .filter(isKnockoutMatch)
    .map(m => ({ id: m.id, home_team_id: fill(m.home_source, m.home_team_id), away_team_id: fill(m.away_source, m.away_team_id), was: m }))
    .filter(x => x.home_team_id !== x.was.home_team_id || x.away_team_id !== x.was.away_team_id)
    .map(x => ({ id: x.id, home_team_id: x.home_team_id, away_team_id: x.away_team_id }));
  const changes: FlowChange[] = set.length ? [{ type: 'set_match_teams', matches: set }] : [];
  if (stage !== 'knockout') changes.push({ type: 'flow', stage: 'knockout', draw_state: d.flow?.draw_state ?? null });
  return changes;
}

function auctionBusy(d: FlowData): FlowResult | null {
  const a = d.auction;
  if (!a) return null;
  if (a.current_player_id) return fail(409, 'auction_running', 'A player is still in the auction ring: sell them or mark them unsold, then start the draw.');
  if (a.phase === 'randomiser' || a.phase === 'squad_reveal') return fail(409, 'auction_running', `The ${a.phase === 'randomiser' ? 'randomiser round' : 'squad reveal'} is still running: end it first, then start the draw.`);
  return null;
}

// ---------------------------------------------------------------- finalising a match

export interface FinalizeMatch {
  stage: string;
  is_knockout: boolean;
  home_team_id: string | null;
  away_team_id: string | null;
}

export type FinalizeOutcome =
  | { ok: true; winner: string | null; loser: string | null; home_pens: number | null; away_pens: number | null }
  | { ok: false; error: FlowError };

/**
 * Result of a finished match. A level knockout match needs penalties (the format's decider is
 * penalties, or extra time then penalties: the score entered is after extra time), which decide the
 * winner; penalties are ignored (stored null) for any other result. `explicitWinner` (legacy
 * matches) is only honoured for a level group match: a knockout match is decided by goals or pens.
 */
export function finalizeOutcome(
  m: FinalizeMatch,
  home: number,
  away: number,
  pens: { home?: number | null; away?: number | null },
): FinalizeOutcome {
  const knockout = m.is_knockout || m.stage !== 'group';
  if (home !== away) {
    const winner = home > away ? m.home_team_id : m.away_team_id;
    const loser = home > away ? m.away_team_id : m.home_team_id;
    return { ok: true, winner, loser, home_pens: null, away_pens: null };
  }
  if (!knockout) return { ok: true, winner: null, loser: null, home_pens: null, away_pens: null };
  const hp = pens.home;
  const ap = pens.away;
  if (hp === undefined || hp === null || ap === undefined || ap === null) {
    return { ok: false, error: { status: 400, code: 'penalties_required', message: 'A level knockout match is decided on penalties: enter the shoot-out score.' } };
  }
  if (hp === ap) return { ok: false, error: { status: 400, code: 'penalties_level', message: 'The penalty shoot-out must have a winner.' } };
  return { ok: true, winner: hp > ap ? m.home_team_id : m.away_team_id, loser: hp > ap ? m.away_team_id : m.home_team_id, home_pens: hp, away_pens: ap };
}

/** Stage after `matchId` is completed: completed when it is the final, or the last league match. */
export function stageAfterFinalize(stage: TournamentStage | null, m: { id: string; stage: string; code?: string | null }, matches: readonly FlowMatch[]): TournamentStage | null {
  if (!stage) return null;
  if (stage === 'knockout' && (m.stage === 'final' || m.code === 'F')) return 'completed';
  if (stage === 'league' && matches.filter(x => x.stage === 'group' && x.id !== m.id).every(x => x.status === 'completed')) return 'completed';
  return null;
}

// ---------------------------------------------------------------- one-shot fixtures (legacy generator)

/**
 * Fixtures in one go, no live draw (POST /api/tournaments/:id/fixtures/generate and the demo's
 * generator): groups (or the league table, or a straight knockout bracket) drawn instantly and
 * fairly, fixtures scheduled from `start`, the flow moved on as if a live draw had just finished.
 * The caller checks that no match is live or completed.
 */
export function generateInstantly(d: FlowData, format: FormatConfig, start: Date, ctx: FlowCtx): FlowResult {
  if (d.teams.length < 2) return fail(400, 'not_enough_teams', 'Need at least 2 teams to generate fixtures');
  const problems = formatProblems(format, d.teams.length);
  if (problems.length) return fail(400, 'invalid_format', problems.join(' '));
  const lots = shuffle(d.teams.map(t => t.id), ctx.rng);
  const changes: FlowChange[] = [{ type: 'delete_unplayed_matches', scope: 'all' }, { type: 'delete_groups' }];
  const fd: FlowData = { ...d, format, flow: d.flow ? { ...d.flow, lots } : null };
  if (format.type === 'knockout') {
    const draw = autoKnockoutPicks(startKnockoutDraw(knockoutQualifiers(fd), format, ctx.rng, { now: ctx.now }), ctx.rng, { startAt: Date.parse(ctx.now), stepMs: 0 }).state;
    // Match days: the same plan as the live draws (schedule.ts); else from `start`.
    const days = hasMatchDays(format) ? planTournament({ format, groups: [], teamCount: d.teams.length, knockout: draw }) : null;
    const matches = withIds(days?.knockout.length ? days.knockout : generateKnockoutMatches(draw, format, start), ctx.newId);
    changes.push({ type: 'insert_matches', matches }, { type: 'flow', stage: 'knockout', draw_state: draw, lots });
    return { ok: true, changes, data: { success: true, stage: 'knockout', matches: matches.length } };
  }
  const league = format.type === 'league';
  const count = league ? 1 : format.groups;
  const groups = Array.from({ length: count }, (_, i) => ({ id: ctx.newId(), name: league ? 'League' : `Group ${groupLetter(i)}`, order_index: i + 1 }));
  const { state } = autoGroupPicks(startGroupDraw(d.teams, format, ctx.rng, { groups, now: ctx.now }), ctx.rng, { startAt: Date.parse(ctx.now), stepMs: 0 });
  const preset = isPresetBracket(format) ? presetKnockoutDraw(presetPairs(format), null) : null;
  const days = hasMatchDays(format) ? planTournament({ format, groups: groupsFromDraw(state), teamCount: d.teams.length, knockout: preset }) : null;
  const group = days?.group.length ? days.group : generateGroupFixtures(groupsFromDraw(state), format, start, { league });
  // Preset bracket: the knockout fixtures too (placeholders until the standings are final).
  const last = group.length ? Math.max(...group.map(m => Date.parse(m.scheduled_at))) : start.getTime();
  const knockout = !preset
    ? []
    : days?.knockout.length
      ? days.knockout
      : generateKnockoutMatches(preset, format, new Date(last), { firstSlot: 1 + format.schedule.minRestSlots, firstNumber: group.length + 1 });
  const matches = withIds([...group, ...knockout], ctx.newId);
  const stage: TournamentStage = league ? 'league' : 'group_stage';
  changes.push(
    { type: 'insert_groups', groups },
    ...state.picks.map(groupTeamInsert),
    { type: 'insert_matches', matches },
    { type: 'flow', stage, draw_state: state, lots },
  );
  return { ok: true, changes, data: { success: true, stage, matches: matches.length } };
}

/** The format type of the legacy `format` setting (fixtures generator, settings column). */
export function typeOfLegacyFormat(legacy: string): FormatConfig['type'] {
  return legacy === 'round_robin' ? 'league' : legacy === 'straight_knockout' ? 'knockout' : 'groups_knockout';
}
