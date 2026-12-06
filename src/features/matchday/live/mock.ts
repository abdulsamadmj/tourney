/**
 * Sample live matches for the live match screen previews (/dev/tournament?scene=live_match) and
 * tests: two group matches of the sample tournament (src/features/tournament/live/mock.ts) with
 * lineups, a full event script (every kind of moment, 20-minute halves) and a knockout tie that goes
 * to penalties. Pure data; only `created_at` / the clock follow the given `now` (the latest event is
 * always "just now", so a preview step plays it).
 */
import type { Lineup, LineupSpot, LiveMatch, LiveStatus, MatchEventKind, MatchEventRecord, MatchPeriod } from '@/lib/matchday/contract';
import { SCORING_KINDS } from '@/lib/matchday/contract';
import type { PlayersById } from './model';

const P = (id: string, name: string, team_id: string, jersey_number: number, nickname: string | null = null) => ({ id, name, team_id, jersey_number, nickname, photo_url: null });

export const MOCK_LIVE_PLAYERS: PlayersById = Object.fromEntries(
  [
    // Neon Strikers
    P('p-arjun', 'Arjun Menon', 'tm-neon', 10),
    P('p-rahul', 'Rahul Nair', 'tm-neon', 8),
    P('p-vishnu', 'Vishnu Das', 'tm-neon', 4),
    P('p-abhi', 'Abhijith K', 'tm-neon', 5, 'Abhi'),
    P('p-sree', 'Sreejith P', 'tm-neon', 6),
    P('p-nikhil', 'Nikhil Raj', 'tm-neon', 11),
    P('p-fahad', 'Fahad Ali', 'tm-neon', 1),
    P('p-aswin', 'Aswin Kumar', 'tm-neon', 14),
    P('p-jithin', 'Jithin George', 'tm-neon', 15),
    // Blue Thunder
    P('p-adil', 'Adil Rahman', 'tm-blue', 9),
    P('p-kiran', 'Kiran Thomas', 'tm-blue', 7),
    P('p-midhun', 'Midhun Babu', 'tm-blue', 3),
    P('p-shafeeq', 'Shafeeq Muhammed', 'tm-blue', 2),
    P('p-akhil', 'Akhil Mohan', 'tm-blue', 6),
    P('p-jobin', 'Jobin Joseph', 'tm-blue', 11),
    P('p-basil', 'Basil Varghese', 'tm-blue', 1),
    P('p-anand', 'Anand Krishnan', 'tm-blue', 12),
    P('p-rohit', 'Rohit Suresh', 'tm-blue', 16),
    // Red Titans
    P('p-ajmal', 'Ajmal Hussain', 'tm-red', 9),
    P('p-deepak', 'Deepak Pillai', 'tm-red', 10),
    P('p-hari', 'Hari Shankar', 'tm-red', 4),
    P('p-irfan', 'Irfan Basheer', 'tm-red', 5),
    P('p-joel', 'Joel Mathew', 'tm-red', 7),
    P('p-kevin', 'Kevin Paul', 'tm-red', 8),
    P('p-libin', 'Libin Antony', 'tm-red', 1),
    // Golden Hawks
    P('p-manu', 'Manu Prasad', 'tm-gold', 10),
    P('p-noufal', 'Noufal Ahmed', 'tm-gold', 9),
    P('p-pranav', 'Pranav Unni', 'tm-gold', 6),
    P('p-riyas', 'Riyas Kareem', 'tm-gold', 4),
    P('p-sachin', 'Sachin Dev', 'tm-gold', 5),
    P('p-tony', 'Tony Francis', 'tm-gold', 7),
    P('p-vivek', 'Vivek Narayan', 'tm-gold', 1),
  ].map(p => [p.id, p]),
);

/** A 7-a-side 1-2-3-1 shape (GK, two at the back, three in midfield, one up front). */
const SHAPE: [number, number][] = [
  [0.5, 0.92],
  [0.28, 0.72],
  [0.72, 0.72],
  [0.16, 0.48],
  [0.5, 0.52],
  [0.84, 0.48],
  [0.5, 0.24],
];

function lineup(match_id: string, team_id: string, ids: string[], bench: string[], captain: string): Lineup {
  // ids in shape order: GK first, striker last.
  const starters: LineupSpot[] = ids.map((player_id, i) => ({ player_id, x: SHAPE[i][0], y: SHAPE[i][1] }));
  return { match_id, team_id, starters, bench, captain_player_id: captain, shape: '2-3-1', updated_at: '2026-12-12T08:00:00.000Z', updated_by: null };
}

export const MOCK_MATCH_A = 'm-g-10';
export const MOCK_MATCH_B = 'm-g-9';
export const MOCK_MATCH_KO = 'm-ko-sf1';

const LINEUPS: Record<string, LiveMatch['lineups']> = {
  [MOCK_MATCH_A]: {
    home: lineup(MOCK_MATCH_A, 'tm-neon', ['p-fahad', 'p-vishnu', 'p-abhi', 'p-sree', 'p-rahul', 'p-nikhil', 'p-arjun'], ['p-aswin', 'p-jithin'], 'p-arjun'),
    away: lineup(MOCK_MATCH_A, 'tm-blue', ['p-basil', 'p-shafeeq', 'p-midhun', 'p-akhil', 'p-kiran', 'p-jobin', 'p-adil'], ['p-anand', 'p-rohit'], 'p-adil'),
  },
  [MOCK_MATCH_B]: {
    home: lineup(MOCK_MATCH_B, 'tm-red', ['p-libin', 'p-hari', 'p-irfan', 'p-joel', 'p-kevin', 'p-deepak', 'p-ajmal'], [], 'p-deepak'),
    away: lineup(MOCK_MATCH_B, 'tm-gold', ['p-vivek', 'p-riyas', 'p-sachin', 'p-pranav', 'p-tony', 'p-noufal', 'p-manu'], [], 'p-manu'),
  },
};

type Step = [kind: MatchEventKind, minute: number, team: string | null, player?: string | null, extra?: Partial<MatchEventRecord>];

/** Neon Strikers v Blue Thunder: every moment the screen plays, in match order. */
export const MATCH_A_SCRIPT: Step[] = [
  ['kickoff', 1, null, null, { period: 1 }],
  ['chance', 3, 'tm-neon', 'p-arjun'],
  ['save', 6, 'tm-blue', 'p-basil'],
  ['goal', 8, 'tm-neon', 'p-arjun', { assist_player_id: 'p-rahul' }],
  ['yellow_card', 11, 'tm-blue', 'p-kiran'],
  ['corner', 13, 'tm-blue', null],
  ['woodwork', 15, 'tm-blue', 'p-adil'],
  ['goal', 17, 'tm-blue', 'p-adil', { assist_player_id: 'p-jobin' }],
  ['custom', 19, null, null, { note: 'Drinks break: it is hot out there on Turf 1' }],
  ['half_time', 20, null, null, { period: 1 }],
  ['kickoff', 21, null, null, { period: 2 }],
  ['substitution', 24, 'tm-neon', 'p-nikhil', { player_in_id: 'p-aswin' }],
  ['own_goal', 27, 'tm-neon', 'p-shafeeq'],
  ['foul', 29, 'tm-blue', 'p-midhun'],
  ['goal', 31, 'tm-neon', 'p-arjun'],
  ['second_yellow', 33, 'tm-blue', 'p-kiran'],
  ['penalty_goal', 35, 'tm-blue', 'p-adil'],
  ['offside', 36, 'tm-neon', 'p-aswin'],
  ['injury', 37, 'tm-blue', 'p-akhil'],
  ['penalty_miss', 39, 'tm-blue', 'p-jobin'],
  ['full_time', 40, null, null, { period: 2 }],
];
export const MATCH_A_STEPS = MATCH_A_SCRIPT.length;

/** Red Titans v Golden Hawks, already in the second half (the multi-pitch view). */
const MATCH_B_SCRIPT: Step[] = [
  ['kickoff', 1, null, null, { period: 1 }],
  ['goal', 9, 'tm-gold', 'p-manu', { assist_player_id: 'p-noufal' }],
  ['yellow_card', 14, 'tm-red', 'p-irfan'],
  ['half_time', 20, null, null, { period: 1 }],
  ['kickoff', 21, null, null, { period: 2 }],
  ['red_card', 26, 'tm-gold', 'p-riyas'],
];

/** A knockout tie level after extra time: kick-off of the shoot-out, then kick by kick (the last decides it). */
export const SHOOTOUT_SCRIPT: Step[] = [
  ['kickoff', 51, null, null, { period: 5 }],
  ['shootout_kick', 51, 'tm-neon', 'p-arjun', { data: { scored: true } }],
  ['shootout_kick', 51, 'tm-red', 'p-ajmal', { data: { scored: true } }],
  ['shootout_kick', 51, 'tm-neon', 'p-rahul', { data: { scored: false } }],
  ['shootout_kick', 51, 'tm-red', 'p-deepak', { data: { scored: true } }],
  ['shootout_kick', 51, 'tm-neon', 'p-abhi', { data: { scored: true } }],
  ['shootout_kick', 51, 'tm-red', 'p-joel', { data: { scored: false } }],
  ['shootout_kick', 51, 'tm-neon', 'p-sree', { data: { scored: true } }],
  ['shootout_kick', 51, 'tm-red', 'p-kevin', { data: { scored: false } }],
  ['full_time', 51, null, null, { period: 5 }],
];
export const SHOOTOUT_STEPS = SHOOTOUT_SCRIPT.length;

const periodOf = (minute: number, half: number): MatchPeriod => (minute > half * 2 + half / 2 ? 4 : minute > half * 2 ? 3 : minute > half ? 2 : 1);

/**
 * A match after its first `made` scripted events. Status, score, pens and clock follow from them;
 * events are logged a second apart ending at `now`.
 */
function build(
  match_id: string,
  code: string,
  home: string,
  away: string,
  script: Step[],
  made: number,
  now: number,
  o: { half?: number; base?: Partial<LiveMatch>; venue?: string } = {},
): LiveMatch {
  const half = o.half ?? 20;
  const k = Math.max(0, Math.min(script.length, made));
  const events: MatchEventRecord[] = script.slice(0, k).map(([kind, minute, team, player, extra], i) => ({
    id: `ev-${match_id}-${i + 1}`,
    match_id,
    team_id: team,
    player_id: player ?? null,
    assist_player_id: null,
    player_in_id: null,
    kind,
    period: extra?.period ?? periodOf(minute, half),
    minute,
    note: null,
    data: null,
    created_by: null,
    created_at: new Date(now - (k - 1 - i) * 1000).toISOString(),
    ...extra,
  }));
  let status: LiveStatus = 'scheduled';
  let period: MatchPeriod | null = null;
  for (const e of events) {
    if (e.kind === 'kickoff') {
      status = 'live';
      period = (e.period ?? 1) as MatchPeriod;
    } else if (e.kind === 'half_time') status = 'half_time';
    else if (e.kind === 'full_time') status = 'completed';
  }
  let hs = o.base?.home_score ?? 0;
  let as = o.base?.away_score ?? 0;
  let hp: number | null = o.base?.home_pens ?? null;
  let ap: number | null = o.base?.away_pens ?? null;
  for (const e of events) {
    if (SCORING_KINDS.includes(e.kind)) {
      if (e.team_id === home) hs++;
      else if (e.team_id === away) as++;
    }
    if (e.kind === 'shootout_kick') {
      hp = hp ?? 0;
      ap = ap ?? 0;
      if (e.data?.scored === true) {
        if (e.team_id === home) hp++;
        else ap++;
      }
    }
  }
  const last = events[events.length - 1];
  const running = status === 'live' && period !== 5;
  const base = period === 2 ? half : period === 3 ? half * 2 : period === 4 ? half * 2 + half / 2 : 0;
  const len = period === 3 || period === 4 ? half / 2 : half;
  const played = last ? Math.max(0, last.minute - base - 0.6) : 0;
  return {
    match_id,
    code,
    status,
    home_team_id: home,
    away_team_id: away,
    home_score: hs,
    away_score: as,
    home_pens: hp,
    away_pens: ap,
    clock: {
      period,
      running,
      started_at: running ? new Date(now - played * 60_000).toISOString() : null,
      elapsed_ms: running ? 0 : status === 'half_time' ? half * 60_000 : 0,
      period_minutes: period ? len : half,
    },
    venue: o.venue ?? 'Turf 1',
    events,
    lineups: LINEUPS[match_id] ?? { home: null, away: null },
  };
}

/** Neon Strikers v Blue Thunder (Group B) after `made` events. */
export const mockMatchA = (made: number, now = Date.now()) => build(MOCK_MATCH_A, 'G-B-5', 'tm-neon', 'tm-blue', MATCH_A_SCRIPT, made, now);

/** Red Titans v Golden Hawks (Group A), second half, 0-1, ten men. */
export const mockMatchB = (now = Date.now()) => build(MOCK_MATCH_B, 'G-A-5', 'tm-red', 'tm-gold', MATCH_B_SCRIPT, MATCH_B_SCRIPT.length, now - 4 * 60_000, { venue: 'Turf 2' });

/** Semi-final 1, Neon Strikers v Red Titans, 2-2 after extra time, into the shoot-out after `made` kicks. */
export function mockShootout(made: number, now = Date.now()): LiveMatch {
  const m = build(MOCK_MATCH_KO, 'SF1', 'tm-neon', 'tm-red', SHOOTOUT_SCRIPT, made, now, { base: { home_score: 2, away_score: 2 } });
  return { ...m, lineups: { home: LINEUPS[MOCK_MATCH_A].home && { ...LINEUPS[MOCK_MATCH_A].home!, match_id: MOCK_MATCH_KO }, away: LINEUPS[MOCK_MATCH_B].home && { ...LINEUPS[MOCK_MATCH_B].home!, match_id: MOCK_MATCH_KO } } };
}

export type LiveMockScene = 'live_match' | 'live_multi' | 'shootout';

/** Live matches for a preview scene after `step` events of its scripted match. */
export function mockLiveMatches(scene: LiveMockScene, step: number, now = Date.now()): LiveMatch[] {
  if (scene === 'shootout') return [mockShootout(step, now)];
  const a = mockMatchA(step, now);
  return scene === 'live_multi' ? [a, mockMatchB(now)] : [a];
}
