/**
 * Sample tournament for the dashboard previews (/dev/tournament) and tests: the owner's format (two
 * groups of four, top two to drawn semi-finals, losers' final, final) at every moment, from the
 * first ball of the group draw to the champions. Pure data, deterministic (only `at` / kick-off
 * times follow the given clock).
 */
import {
  OWNER_FORMAT,
  type DrawState,
  type GroupDrawPick,
  type GroupDrawState,
  type KnockoutDrawPick,
  type KnockoutDrawState,
  type RoadSquadPlayer,
  type StageBoardProps,
  type TournamentLive,
  type TournamentStage,
} from '@/lib/tournament/format/contract';
import { INITIAL_PLAYERS } from '@/lib/demo/seed';

export interface MockTeam {
  id: string;
  name: string;
  logo_url: string | null;
  primary_color: string;
  secondary_color: string;
}

export const MOCK_TEAMS: MockTeam[] = [
  { id: 'tm-red', name: 'Red Titans', logo_url: '/samples/badges/red-titans.svg', primary_color: '#C8102E', secondary_color: '#FFFFFF' },
  { id: 'tm-blue', name: 'Blue Thunder', logo_url: '/samples/badges/blue-thunder.svg', primary_color: '#1D4ED8', secondary_color: '#FACC15' },
  { id: 'tm-gold', name: 'Golden Hawks', logo_url: '/samples/badges/golden-hawks.svg', primary_color: '#F59E0B', secondary_color: '#1E1B4B' },
  { id: 'tm-neon', name: 'Neon Strikers', logo_url: '/samples/badges/neon-strikers.svg', primary_color: '#22D3EE', secondary_color: '#0F172A' },
  { id: 'tm-mal', name: 'Malabar FC', logo_url: null, primary_color: '#047857', secondary_color: '#FDE68A' },
  { id: 'tm-koc', name: 'Kochi Kings', logo_url: null, primary_color: '#7C3AED', secondary_color: '#F5F3FF' },
  { id: 'tm-cal', name: 'Calicut Comets', logo_url: null, primary_color: '#EA580C', secondary_color: '#111827' },
  { id: 'tm-thr', name: 'Thrissur Tuskers', logo_url: null, primary_color: '#0F766E', secondary_color: '#F8FAFC' },
];

export const mockTeamsById: StageBoardProps['teamsById'] = Object.fromEntries(MOCK_TEAMS.map(t => [t.id, t]));

const GROUPS = [
  { id: 'grp-a', name: 'A' },
  { id: 'grp-b', name: 'B' },
];

/** The group draw, ball by ball: team, group, position (groups alternate A, B, ...; one pot). */
const GROUP_DRAW: [team: string, group: 0 | 1, position: number][] = [
  ['tm-gold', 0, 3],
  ['tm-koc', 1, 1],
  ['tm-red', 0, 1],
  ['tm-neon', 1, 4],
  ['tm-mal', 0, 4],
  ['tm-blue', 1, 2],
  ['tm-cal', 0, 2],
  ['tm-thr', 1, 3], // last ball: automatically to Group B
];

export const MOCK_GROUP_DRAW_PICKS = GROUP_DRAW.length;
const DRAW_START = '2026-12-12T08:30:00.000Z';

/** The group draw after `made` picks; each pick's `at` is `now` (so a preview reveals it). */
export function mockGroupDrawState(made: number, now = Date.now()): GroupDrawState {
  const k = Math.max(0, Math.min(GROUP_DRAW.length, made));
  const picks: GroupDrawPick[] = GROUP_DRAW.slice(0, k).map(([team_id, g, position], i) => ({
    seq: i + 1,
    team_id,
    group_id: GROUPS[g].id,
    group_name: GROUPS[g].name,
    position,
    pot: 1,
    at: new Date(now - (k - 1 - i) * 4000).toISOString(),
    by: null,
  }));
  const drawn = new Set(picks.map(p => p.team_id));
  return {
    kind: 'group_draw',
    pots: [MOCK_TEAMS.map(t => t.id).filter(id => !drawn.has(id))],
    groups: GROUPS,
    picks,
    next_group_index: k % GROUPS.length,
    done: k === GROUP_DRAW.length,
    started_at: DRAW_START,
  };
}

/** Groups with their teams in position order, after the draw. */
export function mockGroups(): StageBoardProps['groups'] {
  return GROUPS.map((g, gi) => ({
    id: g.id,
    name: g.name,
    teams: GROUP_DRAW.filter(([, x]) => x === gi)
      .map(([team_id, , position]) => ({ team_id, position }))
      .sort((a, b) => a.position - b.position),
  }));
}

type Match = StageBoardProps['matches'][number];

/** Final scores of the 12 group matches, in play order (A, B interleaved). */
const GROUP_SCORES: [number, number][] = [
  [2, 1],
  [0, 0],
  [1, 3],
  [2, 2],
  [3, 0],
  [1, 2],
  [0, 1],
  [4, 1],
  [2, 0],
  [1, 1],
  [0, 2],
  [3, 3],
];

const START = (now: number) => {
  const d = new Date(now);
  d.setHours(9, 0, 0, 0);
  return d.getTime();
};

/**
 * The 12 group matches (circle method per group: 1v4, 2v3 / 4v2, 3v1 / 1v2, 3v4; A and B
 * interleaved), every 30 min on Turf 1 from 09:00. The first `completed` are played, the next one is
 * live when `live`.
 */
export function mockGroupMatches(completed: number, live = false, now = Date.now()): Match[] {
  const groups = mockGroups();
  const rounds: [number, number][] = [
    [1, 4],
    [2, 3],
    [4, 2],
    [3, 1],
    [1, 2],
    [3, 4],
  ];
  const out: Match[] = [];
  let n = 0;
  for (let r = 0; r < rounds.length; r++) {
    for (let g = 0; g < groups.length; g++) {
      const team = (pos: number) => groups[g].teams.find(t => t.position === pos)!.team_id;
      const [h, a] = rounds[r];
      const i = n++;
      const done = i < completed;
      const isLive = live && i === completed;
      const [hs, as] = GROUP_SCORES[i];
      out.push({
        id: `m-g-${i + 1}`,
        code: `G-${groups[g].name}-${r + 1}`,
        stage: 'group',
        status: done ? 'completed' : isLive ? 'live' : 'scheduled',
        home_team_id: team(h),
        away_team_id: team(a),
        home_source: `${groups[g].name}${h}`,
        away_source: `${groups[g].name}${a}`,
        home_score: done ? hs : isLive ? Math.min(hs, 1) : 0,
        away_score: done ? as : isLive ? 0 : 0,
        home_pens: null,
        away_pens: null,
        scheduled_at: new Date(START(now) + i * 30 * 60_000).toISOString(),
        venue: 'Turf 1',
        winner_team_id: done && hs !== as ? (hs > as ? team(h) : team(a)) : null,
      });
    }
  }
  return out;
}

/** Standings per group from the completed matches (3-1-0, then GD, GF; ties by draw order). */
export function mockStandings(matches: Match[], advance = OWNER_FORMAT.advancePerGroup): StageBoardProps['standings'] {
  const out: StageBoardProps['standings'] = {};
  for (const g of mockGroups()) {
    const rows = new Map(
      g.teams.map(t => [
        t.team_id,
        { team_id: t.team_id, played: 0, won: 0, drawn: 0, lost: 0, gf: 0, ga: 0, gd: 0, points: 0, rank: 0, qualifies: false, pos: t.position },
      ]),
    );
    for (const m of matches) {
      if (m.status !== 'completed' || !m.code?.startsWith(`G-${g.name}-`)) continue;
      const h = rows.get(m.home_team_id!);
      const a = rows.get(m.away_team_id!);
      if (!h || !a) continue;
      h.played++;
      a.played++;
      h.gf += m.home_score;
      h.ga += m.away_score;
      a.gf += m.away_score;
      a.ga += m.home_score;
      if (m.home_score > m.away_score) {
        h.won++;
        a.lost++;
        h.points += 3;
      } else if (m.home_score < m.away_score) {
        a.won++;
        h.lost++;
        a.points += 3;
      } else {
        h.drawn++;
        a.drawn++;
        h.points++;
        a.points++;
      }
    }
    const list = [...rows.values()].map(r => ({ ...r, gd: r.gf - r.ga }));
    list.sort((x, y) => y.points - x.points || y.gd - x.gd || y.gf - x.gf || x.pos - y.pos);
    out[g.id] = list.map(({ pos: _pos, ...r }, i) => ({ ...r, rank: i + 1, qualifies: i < advance }));
  }
  return out;
}

/** Qualifiers by standings slot after the 12 group matches. */
export function mockQualifiers(): Record<string, string> {
  const st = mockStandings(mockGroupMatches(12));
  const q: Record<string, string> = {};
  for (const g of mockGroups()) {
    const rows = st[g.id];
    q[`1${g.name}`] = rows[0].team_id;
    q[`2${g.name}`] = rows[1].team_id;
  }
  return q;
}

/** The knockout draw, pick by pick: SF1 home (a winner), SF1 away (the other group's runner-up), SF2. */
export function mockKnockoutDrawState(made: number, now = Date.now()): KnockoutDrawState {
  const q = mockQualifiers();
  const order: [slot: string, tie: string, side: 'home' | 'away'][] = [
    ['1B', 'SF1', 'home'],
    ['2A', 'SF1', 'away'],
    ['1A', 'SF2', 'home'],
    ['2B', 'SF2', 'away'],
  ];
  const k = Math.max(0, Math.min(order.length, made));
  const picks: KnockoutDrawPick[] = order.slice(0, k).map(([slot, tie, side], i) => ({
    seq: i + 1,
    team_id: q[slot],
    slot,
    tie,
    side,
    at: new Date(now - (k - 1 - i) * 4000).toISOString(),
    by: null,
  }));
  const used = new Set(picks.map(p => p.slot));
  const ties = ['SF1', 'SF2'].map(code => {
    const side = (s: 'home' | 'away') => {
      const p = picks.find(x => x.tie === code && x.side === s);
      return p ? { team_id: p.team_id, slot: p.slot } : null;
    };
    return { code, home: side('home'), away: side('away') };
  });
  return {
    kind: 'knockout_draw',
    mode: 'drawn',
    qualifiers: q,
    winnersPot: ['1A', '1B'].filter(s => !used.has(s)),
    runnersPot: ['2A', '2B'].filter(s => !used.has(s)),
    ties,
    picks,
    done: k === order.length,
    started_at: '2026-12-12T15:10:00.000Z',
  };
}

export type KnockoutProgress = 'scheduled' | 'semis' | 'third_live' | 'done';

/** Semi-finals, losers' final and final after the knockout draw, at a given point. */
export function mockKnockoutMatches(progress: KnockoutProgress, now = Date.now()): Match[] {
  const q = mockQualifiers();
  const base = START(now) + 12 * 30 * 60_000 + 30 * 60_000;
  const at = (i: number) => new Date(base + i * 30 * 60_000).toISOString();
  const semisDone = progress !== 'scheduled';
  const thirdState = progress === 'done' ? 'completed' : progress === 'third_live' ? 'live' : 'scheduled';
  const sf1: Match = {
    id: 'm-sf1',
    code: 'SF1',
    stage: 'semi_final',
    status: semisDone ? 'completed' : 'scheduled',
    home_team_id: q['1B'],
    away_team_id: q['2A'],
    home_source: '1B',
    away_source: '2A',
    home_score: semisDone ? 2 : 0,
    away_score: semisDone ? 2 : 0,
    home_pens: semisDone ? 4 : null,
    away_pens: semisDone ? 3 : null,
    scheduled_at: at(0),
    venue: 'Turf 1',
    winner_team_id: semisDone ? q['1B'] : null,
  };
  const sf2: Match = {
    id: 'm-sf2',
    code: 'SF2',
    stage: 'semi_final',
    status: semisDone ? 'completed' : 'scheduled',
    home_team_id: q['1A'],
    away_team_id: q['2B'],
    home_source: '1A',
    away_source: '2B',
    home_score: semisDone ? 1 : 0,
    away_score: 0,
    home_pens: null,
    away_pens: null,
    scheduled_at: at(1),
    venue: 'Turf 1',
    winner_team_id: semisDone ? q['1A'] : null,
  };
  const third: Match = {
    id: 'm-3p',
    code: '3P',
    stage: 'third_place',
    status: thirdState,
    home_team_id: semisDone ? q['2A'] : null,
    away_team_id: semisDone ? q['2B'] : null,
    home_source: 'L:SF1',
    away_source: 'L:SF2',
    home_score: thirdState === 'completed' ? 3 : thirdState === 'live' ? 1 : 0,
    away_score: thirdState === 'completed' ? 1 : 0,
    home_pens: null,
    away_pens: null,
    scheduled_at: at(2),
    venue: 'Turf 1',
    winner_team_id: thirdState === 'completed' ? q['2A'] : null,
  };
  const finalDone = progress === 'done';
  const final: Match = {
    id: 'm-f',
    code: 'F',
    stage: 'final',
    status: finalDone ? 'completed' : 'scheduled',
    home_team_id: semisDone ? q['1B'] : null,
    away_team_id: semisDone ? q['1A'] : null,
    home_source: 'W:SF1',
    away_source: 'W:SF2',
    home_score: finalDone ? 1 : 0,
    away_score: finalDone ? 2 : 0,
    home_pens: null,
    away_pens: null,
    scheduled_at: at(3),
    venue: 'Turf 1',
    winner_team_id: finalDone ? q['1A'] : null,
  };
  return [sf1, sf2, third, final];
}

export type MockScene = 'group_draw' | 'group_stage' | 'knockout_draw' | 'knockout' | 'completed' | 'fixtures_reveal';
export const MOCK_SCENES: MockScene[] = ['group_draw', 'group_stage', 'knockout_draw', 'knockout', 'completed', 'fixtures_reveal'];

/** When the mock flow last changed outside the fixtures reveal scene (long ago: no reveal plays). */
const FLOW_UPDATED = '2020-01-01T00:00:00.000Z';

/**
 * A whole TournamentLive at a scene. `step`: group_draw / knockout_draw = picks made; group_stage =
 * group matches completed (one more live while < 12); knockout = 0 scheduled, 1 semis played,
 * 2 losers' final live; fixtures_reveal = 0 the group fixtures just made (group_stage), 1 the
 * knockout matches just made (knockout): the flow changed `revealT` ms ago, so the fixtures reveal
 * plays from that moment.
 */
export function mockLive(scene: MockScene, step = 0, now = Date.now(), revealT = 0): TournamentLive & { teamsById: StageBoardProps['teamsById'] } {
  if (scene === 'fixtures_reveal') {
    const ko = step >= 1;
    const base = mockLive(ko ? 'knockout' : 'group_stage', 0, now);
    const matches = ko ? base.matches : mockGroupMatches(0, false, now);
    return {
      ...base,
      matches,
      standings: mockStandings(matches),
      flow: {
        tournament_id: 'mock',
        stage: ko ? 'knockout' : 'group_stage',
        draw_state: ko ? mockKnockoutDrawState(4, now - 60_000) : mockGroupDrawState(MOCK_GROUP_DRAW_PICKS, now - 60_000),
        updated_at: new Date(now - Math.max(0, revealT)).toISOString(),
      },
    };
  }
  const groups = mockGroups();
  const stage: TournamentStage = scene;
  let matches: Match[] = [];
  let draw: DrawState | null = null;
  if (scene === 'group_draw') {
    draw = mockGroupDrawState(step, now);
  } else if (scene === 'group_stage') {
    const done = Math.max(0, Math.min(12, step));
    matches = mockGroupMatches(done, done < 12, now);
  } else {
    matches = mockGroupMatches(12, false, now);
    if (scene === 'knockout_draw') draw = mockKnockoutDrawState(step, now);
    else if (scene === 'knockout')
      matches = [...matches, ...mockKnockoutMatches((['scheduled', 'semis', 'third_live'] as const)[Math.max(0, Math.min(2, step))], now)];
    else matches = [...matches, ...mockKnockoutMatches('done', now)];
  }
  const inDraw = scene === 'group_draw';
  return {
    loading: false,
    flow: { tournament_id: 'mock', stage, draw_state: draw, updated_at: FLOW_UPDATED },
    format: OWNER_FORMAT,
    groups: inDraw ? [] : groups,
    standings: inDraw ? {} : mockStandings(matches),
    matches,
    groupStageComplete: !inDraw && scene !== 'group_stage',
    teamsById: mockTeamsById,
  };
}

/**
 * Squads for the Road to the Final's parade in the previews: 10 players a team (captain first), the
 * demo seed's players and photos, cycled.
 */
export function mockSquads(size = 10): Record<string, RoadSquadPlayer[]> {
  const pool = INITIAL_PLAYERS;
  return Object.fromEntries(
    MOCK_TEAMS.map((t, ti) => [
      t.id,
      Array.from({ length: size }, (_, i) => {
        const p = pool[(ti * size + i) % pool.length];
        return { id: `${t.id}-p${i}`, full_name: p.full_name, nickname: null, photo_url: p.photo_url, position: p.position, captain: i === 0 };
      }),
    ]),
  );
}
