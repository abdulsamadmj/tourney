/**
 * The "Road to the Final" (champions celebration): the champion's story from the dashboard data,
 * and the sequence's timeline. Pure, unit tested (visuals/__tests__/road.test.ts).
 *
 * Owner brief (2026-12-06): "add a road to final proper animation starting from beginning: with good
 * and proper animations like the squad reveal and randomizer animation". The sequence plays on every
 * screen at once from `flow.celebrate_at` (set when the final is finalised, and by the admin's
 * replay), so the timeline depends only on the data (never on the screen size): a late joiner computes
 * the same beat. Reduced motion has its own, calmer timeline.
 *
 *   open       cold open: "The road to the final", the champion as a silhouette ("who?")
 *   draw       their ball drawn into "Group A · Position 2" (the champion revealed)
 *   match      each group / league match: opponent flies in, the score ticks, result stamp, points
 *   table      the final table builds, their row lifts to its place ("Top of Group A")
 *   tie        each knockout round before the final: face-off, score, penalties, "Into the final"
 *   final      both crests face off, the score lands, the final whistle
 *   champions  the explosion: colour flood, crest slam, "Champions", paper, roar, haptics
 *   squad      the winning squad flies in for the team photo, captain last
 * Then the screen shows the champions board (the theme's), which carries runners-up and third.
 */
import type { StageBoardProps } from '@/lib/tournament/format/contract';
import { matchWinner, podiumOf, tableOf, tieName, type BoardMatch, type StandingRow } from './model';

export type RoadResult = 'W' | 'D' | 'L';

export interface RoadMatch {
  id: string;
  code: string | null;
  /** Opponent team id (null: not known, shouldn't happen for a played match). */
  opponent: string | null;
  /** The champion was the home side. */
  home: boolean;
  /** Goals for / against the champion. */
  gf: number;
  ga: number;
  /** Shoot-out for / against the champion (level knockout match). */
  pens: { for: number; against: number } | null;
  result: RoadResult;
  /** "Group A · Matchday 1", "Semi-final 1", "Final", "Matchday 4". */
  label: string;
  /** Feed labels of the tie ("1A", "2B"), for "Winner Group A v Runner-up Group B". */
  sources: { mine: string | null; theirs: string | null };
}

export interface RoadStory {
  champion: string;
  runnerUp: string | null;
  third: string | null;
  league: boolean;
  /** Their group draw slot (league: no draw beat). */
  draw: { group: string; position: number } | null;
  /** Group (or league) matches in kick-off order, with their points after each. */
  matches: (RoadMatch & { points: number; pointsBefore: number })[];
  /** The final table of their group (league: the league table). */
  table: { name: string; rows: StandingRow[]; rank: number; advance: number; startOrder: string[] } | null;
  /** Knockout rounds before the final, in order. */
  ties: RoadMatch[];
  final: RoadMatch | null;
  /** Teams in the tournament (cold open: "8 teams. One champion."). */
  teams: number;
}

type StoryInput = Pick<StageBoardProps, 'matches' | 'groups' | 'standings' | 'format'> & { teamCount?: number };

const time = (m: BoardMatch) => (m.scheduled_at ? Date.parse(m.scheduled_at) || 0 : 0);
const codeNum = (code: string | null) => Number(/(\d+)$/.exec(code ?? '')?.[1] ?? 0);
const isGroupStage = (m: BoardMatch) => m.stage === 'group';

const KO_ORDER = ['R64', 'R32', 'R16', 'QF', 'SF', 'F'];
function koRank(m: BoardMatch): number {
  const c = (m.code ?? '').toUpperCase();
  if (c === 'F' || m.stage === 'final') return 5;
  const r = /^(R64|R32|R16|QF|SF)/.exec(c);
  if (r) return KO_ORDER.indexOf(r[1]);
  if (m.stage === 'semi_final') return 4;
  if (m.stage === 'quarter_final') return 3;
  return 0;
}

function asRoadMatch(m: BoardMatch, team: string, label: string): RoadMatch {
  const home = m.home_team_id === team;
  const gf = home ? m.home_score : m.away_score;
  const ga = home ? m.away_score : m.home_score;
  const pens =
    m.home_pens != null && m.away_pens != null ? { for: home ? m.home_pens : m.away_pens, against: home ? m.away_pens : m.home_pens } : null;
  const w = matchWinner(m);
  const result: RoadResult = gf > ga ? 'W' : gf < ga ? 'L' : w === team ? 'W' : w && w !== team ? 'L' : 'D';
  return {
    id: m.id,
    code: m.code,
    opponent: home ? m.away_team_id : m.home_team_id,
    home,
    gf,
    ga,
    pens,
    result,
    label,
    sources: { mine: home ? m.home_source : m.away_source, theirs: home ? m.away_source : m.home_source },
  };
}

/** The league table leaders (no final): champion, runner-up, third from the single table. */
function leagueTop(input: StoryInput): string[] {
  const g = input.groups[0];
  if (!g) return [];
  return tableOf(g, input.standings, 0).map(r => r.team_id);
}

/**
 * The champion's road from the dashboard data, or null when there is no champion yet (no completed
 * final; a league with no table).
 */
export function roadStoryOf(input: StoryInput): RoadStory | null {
  const { matches, groups, standings, format } = input;
  const league = format.type === 'league';
  const podium = podiumOf(matches);
  let champion = podium.champion;
  let runnerUp = podium.runnerUp;
  let third = podium.third;
  if (league && !champion) {
    // A league has no final: the table decides.
    const top = leagueTop(input);
    champion = top[0] ?? null;
    runnerUp = top[1] ?? null;
    third = top[2] ?? null;
  }
  if (!champion) return null;
  const team = champion;

  const group = groups.find(g => g.teams.some(t => t.team_id === team)) ?? null;
  const slot = group?.teams.find(t => t.team_id === team) ?? null;
  const draw = group && slot && !league ? { group: group.name, position: slot.position } : null;

  const played = matches.filter(m => m.status === 'completed' && (m.home_team_id === team || m.away_team_id === team));
  const groupRows = played.filter(isGroupStage).sort((a, b) => time(a) - time(b) || codeNum(a.code) - codeNum(b.code));
  const pts = format.points ?? { win: 3, draw: 1, loss: 0 };
  let total = 0;
  const groupMatches = groupRows.map((m, i) => {
    const r = asRoadMatch(m, team, league ? `Matchday ${i + 1}` : group ? `Group ${group.name} · Matchday ${i + 1}` : `Matchday ${i + 1}`);
    const before = total;
    total += r.result === 'W' ? pts.win : r.result === 'D' ? pts.draw : pts.loss;
    return { ...r, points: total, pointsBefore: before };
  });

  let table: RoadStory['table'] = null;
  if (group) {
    const advance = league ? 1 : format.advancePerGroup;
    const rows = tableOf(group, standings, advance);
    const rank = rows.find(r => r.team_id === team)?.rank ?? 0;
    const startOrder = [...group.teams].sort((a, b) => a.position - b.position).map(t => t.team_id);
    if (rows.length > 1 && rank > 0) table = { name: league ? 'League' : `Group ${group.name}`, rows, rank, advance, startOrder };
  }

  const ko = played.filter(m => !isGroupStage(m) && m.stage !== 'third_place' && (m.code ?? '').toUpperCase() !== '3P');
  ko.sort((a, b) => koRank(a) - koRank(b) || time(a) - time(b));
  const finalMatch = ko.find(m => koRank(m) === 5) ?? null;
  const ties = ko.filter(m => m !== finalMatch).map(m => asRoadMatch(m, team, tieName(m.code) || 'Knockout'));
  const final = finalMatch ? asRoadMatch(finalMatch, team, 'The final') : null;

  const teamIds = new Set<string>();
  for (const g of groups) for (const t of g.teams) teamIds.add(t.team_id);
  for (const m of matches) {
    if (m.home_team_id) teamIds.add(m.home_team_id);
    if (m.away_team_id) teamIds.add(m.away_team_id);
  }
  return {
    champion: team,
    runnerUp,
    third,
    league,
    draw,
    matches: groupMatches,
    table,
    ties,
    final,
    teams: input.teamCount ?? teamIds.size,
  };
}

/* ------------------------------------------------------------------ timeline */

export type BeatKind = 'open' | 'draw' | 'match' | 'table' | 'tie' | 'final' | 'champions' | 'squad';

export interface Beat {
  kind: BeatKind;
  /** Start (ms after celebrate_at) and length. */
  start: number;
  dur: number;
  /** match / tie: index into story.matches / story.ties. */
  index: number;
  /** Named moments inside the beat (ms from the beat's start). */
  at: Record<string, number>;
}

export type CueKind =
  | 'drone'
  | 'title'
  | 'heartbeat'
  | 'ball'
  | 'open'
  | 'slot'
  | 'whoosh'
  | 'tick'
  | 'stamp'
  | 'points'
  | 'rise'
  | 'clash'
  | 'drumroll'
  | 'land'
  | 'pen'
  | 'whistle'
  | 'champions'
  | 'card'
  | 'captain'
  | 'shutter';

export interface Cue {
  /** ms after celebrate_at. */
  at: number;
  kind: CueKind;
  /** 0..1 strength (slams grow), result of a stamp. */
  power?: number;
  result?: RoadResult;
}

export interface RoadPlan {
  beats: Beat[];
  cues: Cue[];
  /** The sequence ends here (then the champions board). */
  total: number;
  /** The last part fades out from here. */
  fadeOut: number;
}

/** A celebration older than this is never played (a tab woken up hours later shows the board). */
export const ROAD_MAX_MS = 4 * 60_000;

/** Score ticks: one per goal (each side counts up together), ms after the score starts. */
export const TICK_MS = 190;
export const ticksOf = (gf: number, ga: number) => Math.max(gf, ga);
/** Shoot-out count-up: alternate kicks (for, against, for...) up to the totals, ms apart. */
export const PEN_MS = 330;
export const penStepsOf = (p: { for: number; against: number }) => p.for + p.against;
/** Cards in the squad parade, ms apart. */
export const CARD_MS = 380;
/** Most cards paraded (a huge squad is capped: the parade keeps its pace). */
export const MAX_PARADE = 16;

/**
 * The sequence for a story (and the squad size). Motion: ~45 s for the owner's format (3 group
 * matches, a semi, the final, 10 players). Reduced motion: each beat a still with fades, ~25 s.
 */
export function roadPlan(story: RoadStory, squadSize: number, reduced: boolean): RoadPlan {
  const beats: Beat[] = [];
  const cues: Cue[] = [];
  let t = 0;
  const add = (kind: BeatKind, dur: number, at: Record<string, number>, index = 0) => {
    beats.push({ kind, start: t, dur, index, at });
    const b = t;
    t += dur;
    return b;
  };
  const cue = (at: number, kind: CueKind, extra: Partial<Cue> = {}) => cues.push({ at, kind, ...extra });

  // 1. Cold open.
  {
    const b = add('open', reduced ? 2400 : 5200, reduced ? { title: 0, sub: 300, who: 600 } : { title: 250, sub: 1500, who: 2300, beat: 3300 });
    cue(b, 'drone');
    if (!reduced) {
      cue(b + 250, 'title');
      cue(b + 2300, 'heartbeat');
      cue(b + 3300, 'heartbeat', { power: 1 });
    } else cue(b, 'title');
  }

  // 2. The draw.
  if (story.draw) {
    const at = reduced ? { ball: 0, open: 0, slot: 300 } : { ball: 0, open: 1500, slot: 2300 };
    const b = add('draw', reduced ? 2400 : 4300, at);
    if (!reduced) cue(b, 'ball');
    cue(b + at.open, 'open');
    cue(b + at.slot, 'slot');
  }

  // 3. Group / league matches (a long league season plays faster).
  const many = story.matches.length > 5;
  story.matches.forEach((m, i) => {
    const ticks = ticksOf(m.gf, m.ga);
    if (reduced) {
      const b = add('match', 1800, { in: 0, score: 0, stamp: 300, points: 300 }, i);
      cue(b + 300, 'stamp', { result: m.result });
      return;
    }
    const scoreAt = many ? 450 : 750;
    const stampAt = scoreAt + ticks * TICK_MS + (many ? 250 : 350);
    const dur = Math.max(many ? 2100 : 2900, stampAt + (many ? 1200 : 1500));
    const b = add('match', dur, { in: 0, score: scoreAt, stamp: stampAt, points: stampAt + 300 }, i);
    cue(b, 'whoosh');
    for (let k = 1; k <= ticks; k++) cue(b + scoreAt + k * TICK_MS, 'tick', { power: k / Math.max(1, ticks) });
    cue(b + stampAt, 'stamp', { result: m.result });
    cue(b + stampAt + 300, 'points');
  });

  // 4. The table.
  if (story.table) {
    const rows = story.table.rows.length;
    if (reduced) add('table', 2600, { rows: 0, lift: 0, verdict: 300 });
    else {
      const liftAt = 500 + rows * 120 + 500;
      const b = add('table', liftAt + 2600, { rows: 500, lift: liftAt, verdict: liftAt + 1100 });
      cue(b + liftAt, 'rise');
      cue(b + liftAt + 1100, 'stamp', { result: story.table.rank <= story.table.advance ? 'W' : 'D' });
    }
  }

  // 5. Knockout ties before the final.
  story.ties.forEach((m, i) => {
    const pens = m.pens ? penStepsOf(m.pens) : 0;
    if (reduced) {
      add('tie', m.pens ? 2800 : 2400, { in: 0, clash: 0, score: 0, pens: 200, stamp: 400 }, i);
      return;
    }
    const scoreAt = 1300;
    const pensAt = scoreAt + 900;
    const stampAt = m.pens ? pensAt + 600 + pens * PEN_MS + 500 : scoreAt + 1000;
    const b = add('tie', stampAt + 1700, { in: 0, clash: 650, score: scoreAt, pens: pensAt, stamp: stampAt }, i);
    cue(b, 'whoosh');
    cue(b + 650, 'clash', { power: 0.6 });
    cue(b + scoreAt, 'land', { power: 0.6 });
    if (m.pens) for (let k = 1; k <= pens; k++) cue(b + pensAt + 600 + k * PEN_MS, 'pen', { power: k / pens });
    cue(b + stampAt, 'stamp', { result: 'W' });
  });

  // 6. The final, 7. champions.
  if (story.final) {
    const m = story.final;
    const pens = m.pens ? penStepsOf(m.pens) : 0;
    if (reduced) add('final', m.pens ? 3200 : 2800, { in: 0, clash: 0, score: 0, pens: 300, whistle: 600, dark: 2200 });
    else {
      const rollAt = 1900;
      const scoreAt = rollAt + 1300;
      const pensAt = scoreAt + 900;
      const whistleAt = m.pens ? pensAt + 600 + pens * PEN_MS + 700 : scoreAt + 1100;
      const b = add('final', whistleAt + 1300, { in: 0, clash: 900, roll: rollAt, score: scoreAt, pens: pensAt, whistle: whistleAt, dark: whistleAt + 650 });
      cue(b, 'whoosh', { power: 1 });
      cue(b + 900, 'clash', { power: 1 });
      cue(b + rollAt, 'drumroll');
      cue(b + scoreAt, 'land', { power: 1 });
      if (m.pens) for (let k = 1; k <= pens; k++) cue(b + pensAt + 600 + k * PEN_MS, 'pen', { power: k / pens });
      cue(b + whistleAt, 'whistle');
    }
  }
  {
    const b = add('champions', reduced ? 3600 : 6800, reduced ? { slam: 0, word: 0, name: 300 } : { slam: 250, word: 700, name: 1700, score: 2600 });
    cue(b + (reduced ? 0 : 250), 'champions');
  }

  // 8. The squad parade (captain last).
  const n = Math.min(MAX_PARADE, Math.max(0, squadSize));
  if (n > 0) {
    if (reduced) add('squad', 3400, { head: 0, cards: 0, photo: 600 });
    else {
      const first = 900;
      const captainAt = first + (n - 1) * CARD_MS + 450;
      const photoAt = captainAt + 1100;
      const at: Record<string, number> = { head: 0, cards: first, captain: captainAt, photo: photoAt };
      // Each card's take-off (the picture changes then, not only at its landing cue).
      for (let k = 0; k < n - 1; k++) at[`card${k}`] = first + k * CARD_MS;
      const b = add('squad', photoAt + 2600, at);
      for (let k = 0; k < n - 1; k++) cue(b + first + k * CARD_MS + 420, 'card', { power: k / Math.max(1, n - 1) });
      cue(b + captainAt + 420, 'captain');
      cue(b + photoAt, 'shutter');
    }
  }

  cues.sort((a, b) => a.at - b.at);
  return { beats, cues, total: t, fadeOut: Math.max(0, t - (reduced ? 400 : 700)) };
}

/** The beat playing at `t` (the last one once over). */
export function beatAt(plan: RoadPlan, t: number): Beat | null {
  if (!plan.beats.length) return null;
  let cur = plan.beats[0];
  for (const b of plan.beats) if (t >= b.start) cur = b;
  return cur;
}

/** ms into the sequence for a viewer at `now` (a start up to `graceMs` late plays from the top). */
export function roadElapsed(startedAt: number, now: number, graceMs = 600): number {
  if (!Number.isFinite(startedAt)) return Number.POSITIVE_INFINITY;
  const e = now - startedAt;
  return e <= graceMs ? 0 : e;
}

/** Every moment (ms) after `from` at which the sequence's picture changes, ascending. */
export function roadMoments(plan: RoadPlan, from: number): number[] {
  const set = new Set<number>([plan.total, plan.fadeOut]);
  for (const b of plan.beats) {
    set.add(b.start);
    for (const v of Object.values(b.at)) set.add(b.start + v);
  }
  for (const c of plan.cues) set.add(c.at);
  return [...set].filter(x => x > from).sort((a, b) => a - b);
}

/** Rail of the road (the progress line at the bottom): one stop per beat that tells the story. */
export interface RoadStop {
  key: string;
  kind: 'draw' | 'match' | 'table' | 'tie' | 'final';
  /** Short label: "Draw", "MD1", "Table", "SF1", "Final". */
  label: string;
  result?: RoadResult;
  beat: number;
}

export function roadStops(story: RoadStory, plan: RoadPlan): RoadStop[] {
  const out: RoadStop[] = [];
  plan.beats.forEach((b, i) => {
    if (b.kind === 'draw') out.push({ key: 'draw', kind: 'draw', label: 'Draw', beat: i });
    else if (b.kind === 'match') out.push({ key: `m${b.index}`, kind: 'match', label: `MD${b.index + 1}`, result: story.matches[b.index]?.result, beat: i });
    else if (b.kind === 'table') out.push({ key: 'table', kind: 'table', label: story.league ? 'Table' : `Group ${story.draw?.group ?? ''}`.trim(), beat: i });
    else if (b.kind === 'tie') {
      const m = story.ties[b.index];
      out.push({ key: `t${b.index}`, kind: 'tie', label: (m?.code ?? 'KO').toUpperCase(), result: m?.result, beat: i });
    } else if (b.kind === 'final') out.push({ key: 'final', kind: 'final', label: 'Final', result: story.final?.result, beat: i });
  });
  return out;
}

/** The verdict under the table: "Top of Group A", "2nd in Group A · through", "League champions". */
export function tableVerdict(table: NonNullable<RoadStory['table']>, league: boolean): string {
  const where = table.name;
  if (league) return table.rank === 1 ? 'Top of the league' : `${ordinalWord(table.rank)} in the league`;
  if (table.rank === 1) return `Top of ${where}`;
  return `${ordinalWord(table.rank)} in ${where}${table.rank <= table.advance ? ' · through' : ''}`;
}

function ordinalWord(n: number): string {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return `${n}${s[(v - 20) % 10] || s[v] || s[0]}`;
}

/** The stamp after a knockout win: "Into the final", "Into the semi-finals"... */
export function tieStamp(story: RoadStory, index: number): string {
  const next = story.ties[index + 1];
  if (!next) return story.final ? 'Into the final' : 'Through';
  const c = (next.code ?? '').toUpperCase();
  if (c.startsWith('SF')) return 'Into the semi-finals';
  if (c.startsWith('QF')) return 'Into the quarter-finals';
  return 'Through';
}

