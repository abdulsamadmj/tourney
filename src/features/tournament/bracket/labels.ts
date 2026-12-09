/**
 * Plain-language labels for the tournament format (docs/design/TOURNAMENT_FORMAT.md): slot sources,
 * stages, rounds, tiebreakers and the one-line format summary. Pure, shared by the admin console,
 * the settings page and the public pages.
 */
import type { Match, MatchStage } from '@/types/database.types';
import type { FormatConfig, FormatType, MatchFormatFields, SlotLabel, StoredFormat, Tiebreaker, TournamentStage } from '@/lib/tournament/format/contract';
import { OWNER_FORMAT } from '@/lib/tournament/format/contract';

/** A match row with the format columns of migration 0016 (present once the engine lands). */
export type FormatMatch = Match & Partial<MatchFormatFields>;

const ORDINAL = ['', 'Winner', 'Runner-up', '3rd', '4th', '5th', '6th'];

/**
 * "1A" -> "Winner Group A", "2B" -> "Runner-up Group B", "W:SF1" -> "Winner SF1", "L:SF2" -> "Loser SF2",
 * "A3" (draw position) -> "Group A · 3". Unknown labels come back as they are.
 */
export function sourceLabel(slot: SlotLabel | null | undefined): string | null {
  if (!slot) return null;
  const s = slot.trim();
  let m = /^([WL]):(.+)$/i.exec(s);
  if (m) return `${m[1].toUpperCase() === 'W' ? 'Winner' : 'Loser'} ${m[2]}`;
  m = /^(\d+)([A-Z])$/.exec(s);
  if (m) {
    const n = Number(m[1]);
    return `${ORDINAL[n] ?? `${n}th`} Group ${m[2]}`;
  }
  m = /^([A-Z])(\d+)$/.exec(s);
  if (m) return `Group ${m[1]} · ${m[2]}`;
  return s;
}

/** Name to show for a side: the team, else its source placeholder, else TBD. */
export function sideName(match: FormatMatch, side: 'home' | 'away'): string {
  const team = side === 'home' ? match.home_team : match.away_team;
  if (team?.name) return team.name;
  return sourceLabel(side === 'home' ? match.home_source : match.away_source) ?? 'TBD';
}

/** "(4–3 pens)" when penalties were taken, else null. */
export function pensLabel(match: Pick<FormatMatch, 'home_pens' | 'away_pens'>): string | null {
  if (match.home_pens == null || match.away_pens == null) return null;
  return `(${match.home_pens}–${match.away_pens} pens)`;
}

const STAGE_LABEL: Record<MatchStage, string> = {
  group: 'Group stage',
  quarter_final: 'Quarter-finals',
  semi_final: 'Semi-finals',
  third_place: 'Losers’ final',
  final: 'Final',
};
export const STAGE_ORDER: MatchStage[] = ['group', 'quarter_final', 'semi_final', 'third_place', 'final'];
export const stageTitle = (stage: MatchStage | string) => STAGE_LABEL[stage as MatchStage] ?? String(stage).replace(/_/g, ' ');

/** Human name of a match by code: "SF1" -> "Semi-final 1", "3P" -> "Losers’ final", "F" -> "Final". */
export function codeTitle(code: string | null | undefined): string | null {
  if (!code) return null;
  if (code === 'F') return 'Final';
  if (code === '3P') return 'Losers’ final';
  let m = /^SF(\d+)$/.exec(code);
  if (m) return `Semi-final ${m[1]}`;
  m = /^QF-?(\d+)$/.exec(code);
  if (m) return `Quarter-final ${m[1]}`;
  m = /^R16-?(\d+)$/.exec(code);
  if (m) return `Round of 16 · ${m[1]}`;
  m = /^G-([A-Z])-(\d+)$/.exec(code);
  if (m) return `Group ${m[1]} · match ${m[2]}`;
  return code;
}

/** Name of the knockout round that starts with `teams` qualifiers. */
export function firstRoundName(teams: number): string {
  if (teams <= 2) return 'the final';
  if (teams <= 4) return 'the semi-finals';
  if (teams <= 8) return 'the quarter-finals';
  if (teams <= 16) return 'the round of 16';
  return `a ${teams}-team knockout`;
}

export const TIEBREAKER_LABEL: Record<Tiebreaker, string> = {
  points: 'Points',
  goal_difference: 'Goal difference',
  goals_for: 'Goals scored',
  h2h_points: 'Head-to-head points',
  h2h_goal_difference: 'Head-to-head goal difference',
  h2h_goals_for: 'Head-to-head goals scored',
  wins: 'Wins',
  fair_play: 'Fair play (fewer cards)',
  lots: 'Drawing of lots',
};
export const ALL_TIEBREAKERS = Object.keys(TIEBREAKER_LABEL) as Tiebreaker[];

/** "Ties: goal difference, goals scored, ... then drawing of lots." */
export function tiebreakNote(order: Tiebreaker[]): string {
  const rest = order.filter(t => t !== 'points' && t !== 'lots').map(t => TIEBREAKER_LABEL[t].toLowerCase());
  const lots = order.includes('lots') ? 'drawing of lots' : null;
  const parts = [...rest, ...(lots ? [lots] : [])];
  return parts.length ? `Level on points: ${parts.join(', ')}.` : '';
}

/** Merge a stored (partial) format over the owner default, with nested objects merged too. */
export function mergeFormat(stored: StoredFormat | null | undefined, legacyPoints?: { win?: number; draw?: number; loss?: number }): FormatConfig {
  const s = stored ?? {};
  return {
    ...OWNER_FORMAT,
    ...s,
    tiebreakers: s.tiebreakers?.length ? s.tiebreakers : OWNER_FORMAT.tiebreakers,
    points: { ...OWNER_FORMAT.points, ...(legacyPoints ?? {}), ...(s.points ?? {}) },
    schedule: { ...OWNER_FORMAT.schedule, ...(s.schedule ?? {}) },
  };
}

/** Group sizes when `teams` are split into `groups` (as even as possible, first groups larger). */
export function groupSizes(teams: number, groups: number): number[] {
  const g = Math.max(1, groups);
  const base = Math.floor(teams / g);
  const extra = teams % g;
  return Array.from({ length: g }, (_, i) => base + (i < extra ? 1 : 0));
}

const pairs = (n: number) => (n * (n - 1)) / 2;

/** Total matches of a format for `teams` teams (knockout with byes: n-1 matches; + third place). */
export function matchCount(format: FormatConfig, teams: number): { group: number; knockout: number; total: number } {
  if (teams < 2) return { group: 0, knockout: 0, total: 0 };
  if (format.type === 'league') {
    const group = pairs(teams) * format.legs;
    return { group, knockout: 0, total: group };
  }
  const qualifiers = format.type === 'knockout' ? teams : Math.min(teams, format.groups * format.advancePerGroup);
  const group = format.type === 'knockout' ? 0 : groupSizes(teams, format.groups).reduce((n, k) => n + pairs(k) * format.legs, 0);
  const knockout = qualifiers >= 2 ? qualifiers - 1 + (format.thirdPlace && qualifiers >= 4 ? 1 : 0) : 0;
  return { group, knockout, total: group + knockout };
}

/** "2 groups of 4 · top 2 to the semi-finals · losers’ final · final · 16 matches". */
export function formatSummary(format: FormatConfig, teams: number): string {
  const { total } = matchCount(format, teams);
  const matches = `${total} match${total === 1 ? '' : 'es'}`;
  const legs = format.legs === 2 ? ' · home and away' : '';
  if (format.type === 'league') return `League of ${teams} · everyone plays everyone${legs} · table decides · ${matches}`;
  const extras = [format.thirdPlace ? 'losers’ final' : null, 'final'].filter(Boolean).join(' · ');
  if (format.type === 'knockout') return `Knockout of ${teams} · ${firstRoundName(teams).replace(/^the /, '')} first · ${extras} · ${matches}`;
  const sizes = groupSizes(teams, format.groups);
  const even = sizes.every(s => s === sizes[0]);
  const groupsText = `${format.groups} group${format.groups === 1 ? '' : 's'} of ${even ? sizes[0] : `${Math.min(...sizes)}–${Math.max(...sizes)}`}`;
  const q = format.groups * format.advancePerGroup;
  return `${groupsText}${legs} · top ${format.advancePerGroup} to ${firstRoundName(q)} · ${extras} · ${matches}`;
}

export const FORMAT_TYPE_LABEL: Record<FormatType, string> = {
  groups_knockout: 'Groups → knockout',
  knockout: 'Knockout',
  league: 'League',
};

/* ------------------------------------------------------------------ stage stepper */

export interface StageStep {
  id: string;
  label: string;
  /** Flow stages that sit on this step. */
  stages: TournamentStage[];
}

/** The steps of the tournament for a format type (Auction first, Champions last). */
export function stageSteps(type: FormatType, opts: { preset?: boolean } = {}): StageStep[] {
  const auction: StageStep = { id: 'auction', label: 'Auction', stages: ['setup'] };
  const champs: StageStep = { id: 'champions', label: 'Champions', stages: ['completed'] };
  if (type === 'league') return [auction, { id: 'league', label: 'League', stages: ['league'] }, champs];
  const ko: StageStep[] = [
    // A preset bracket has no knockout draw: the group stage leads straight to the knockout.
    ...(opts.preset && type === 'groups_knockout' ? [] : [{ id: 'knockout_draw', label: 'Knockout draw', stages: ['knockout_draw'] } satisfies StageStep]),
    { id: 'knockout', label: 'Knockout', stages: ['knockout'] },
  ];
  if (type === 'knockout') return [auction, ...ko, champs];
  return [
    auction,
    { id: 'group_draw', label: 'Group draw', stages: ['group_draw'] },
    { id: 'group_stage', label: 'Group stage', stages: ['group_stage'] },
    ...ko,
    champs,
  ];
}

/** Index of the current step (stage not in the list, e.g. league stage on a groups format: 0). */
export function currentStepIndex(type: FormatType, stage: TournamentStage, opts: { preset?: boolean } = {}): number {
  const i = stageSteps(type, opts).findIndex(s => s.stages.includes(stage));
  return i < 0 ? 0 : i;
}

/* ------------------------------------------------------------------ errors */

const ERROR_TEXT: Record<string, string> = {
  group_stage_incomplete: 'Every group match must be completed before the knockout draw.',
  draw_incomplete: 'Make every pick before finishing the draw.',
  draw_not_started: 'No draw is running.',
  draw_running: 'A draw is already running.',
  draw_done: 'Every pick is made: finish the draw.',
  nothing_to_undo: 'There is no pick to undo.',
  matches_played: 'A match has been played: the draw can no longer be reset.',
  not_enough_teams: 'Add more teams first.',
  auction_running: 'Finish the auction first (no player in the ring, rounds ended).',
  wrong_stage: 'That is not possible at this stage.',
  penalties_required: 'The match is level: enter the penalty shoot-out score.',
  penalties_level: 'A shoot-out cannot end level.',
  preset_bracket: 'The knockout pairs are preset: the knockout fixtures fill in when the last group match is finalised.',
};

/** Codes whose server message says exactly what to do (which stage, what is in the way): shown as is. */
const SERVER_SAYS_BEST = new Set(['auction_running', 'wrong_stage', 'matches_played', 'invalid_format']);

/** A friendly line for a command error (known server codes mapped; else the message). */
export function errorText(err: unknown): string {
  const e = err as { code?: unknown; message?: unknown } | null;
  const code = typeof e?.code === 'string' ? e.code : null;
  const serverMsg = typeof e?.message === 'string' ? e.message.trim() : '';
  if (code && SERVER_SAYS_BEST.has(code) && serverMsg.length > 12 && !serverMsg.includes(code)) return serverMsg;
  if (code && ERROR_TEXT[code]) return ERROR_TEXT[code];
  const msg = typeof e?.message === 'string' ? e.message : String(err);
  const hit = Object.keys(ERROR_TEXT).find(k => msg.includes(k));
  if (hit) return ERROR_TEXT[hit];
  if (/not implemented/i.test(msg)) return 'Not available yet: the tournament engine is not connected.';
  return msg;
}

/**
 * The format in force: the live engine's when it is connected (flow known), else the stored format
 * of the settings merged over the owner default (legacy points kept).
 */
export function resolveFormat(
  live: { flow: unknown; format: FormatConfig },
  settings: { extra_settings?: Record<string, unknown> | null; points_win?: number; points_draw?: number; points_loss?: number } | null | undefined,
): FormatConfig {
  if (live.flow) return live.format;
  const stored = (settings?.extra_settings?.format ?? null) as StoredFormat | null;
  const legacy = settings ? { win: settings.points_win, draw: settings.points_draw, loss: settings.points_loss } : undefined;
  return mergeFormat(stored, legacy && Object.values(legacy).every(v => typeof v === 'number') ? legacy : undefined);
}
