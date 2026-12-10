/**
 * A sample badminton tournament for the big screen's previews (/dev/tournament?scene=bd_live,
 * bd_board, bd_moments) and tests: two courts, Men's Singles (8 entries, one game to 11, a lucky
 * loser knockout) and Mixed Doubles (4 pairs, best of three to 21). Some players have photos, some
 * show their monogram. Pure data; only times follow the given `now`.
 */
import type { LiveMatch, MatchEventRecord } from '@/lib/matchday/contract';
import { addRally, newScore, type BadmintonScore, type BadmintonSettings, type Side } from '@/lib/sport/badminton';
import { matchCode, stageForRound } from '@/lib/sport/luckyLoser';
import type { PlayersById } from '../model';
import type { BdBoardMatch } from './model';

const photo = (id: string) => `https://images.unsplash.com/photo-${id}?w=400&h=400&fit=crop&crop=faces&auto=format&q=80`;

export const MOCK_BD_SETTINGS: { badminton: BadmintonSettings } = {
  badminton: {
    courts: ['Court 1', 'Court 2'],
    categories: [
      { id: 'MS', name: "Men's Singles", kind: 'MS', doubles: false, rules: { best_of: 1, points_to_win: 11, cap: 15 }, format: 'lucky_loser', order: 0 },
      { id: 'XD', name: 'Mixed Doubles', kind: 'XD', doubles: true, rules: { best_of: 3, points_to_win: 21, cap: 30 }, format: 'lucky_loser', order: 1 },
    ],
  },
};

interface MockEntry {
  id: string;
  name: string;
  primary_color: string;
  secondary_color: string;
  players: { id: string; name: string; photo: string | null }[];
}

const E = (id: string, primary: string, secondary: string, ...players: [string, string, string | null][]): MockEntry => ({
  id,
  name: players.map(p => p[1]).join(' / '),
  primary_color: primary,
  secondary_color: secondary,
  players: players.map(([pid, name, ph]) => ({ id: pid, name, photo: ph ? photo(ph) : null })),
});

export const MOCK_BD_ENTRIES: MockEntry[] = [
  E('ms-1', '#C8102E', '#FFFFFF', ['p-ms1', 'Arjun Menon', '1506794778202-cad84cf45f1d']),
  E('ms-2', '#1D4ED8', '#FACC15', ['p-ms2', 'Rahul Nair', '1500648767791-00dcc994a43e']),
  E('ms-3', '#047857', '#FDE68A', ['p-ms3', 'Adil Rahman', null]),
  E('ms-4', '#7C3AED', '#F5F3FF', ['p-ms4', 'Kiran Thomas', '1535713875002-d1d0cf377fde']),
  E('ms-5', '#EA580C', '#111827', ['p-ms5', 'Vishnu Das', '1519085360753-af0119f7cbe7']),
  E('ms-6', '#0F766E', '#F8FAFC', ['p-ms6', 'Fahad Ali', null]),
  E('ms-7', '#F59E0B', '#1E1B4B', ['p-ms7', 'Nikhil Raj', '1492562080023-ab3db95bfbce']),
  E('ms-8', '#22D3EE', '#0F172A', ['p-ms8', 'Jobin Joseph', '1539571696357-5a69c17a67c6']),
  E('xd-1', '#DB2777', '#FDF2F8', ['p-xd1a', 'Anu Thomas', '1531427186611-ecfd6d936c79'], ['p-xd1b', 'Meera Pillai', null]),
  E('xd-2', '#0EA5E9', '#082F49', ['p-xd2a', 'Basil Varghese', '1530268729831-4b0b9e170218'], ['p-xd2b', 'Divya Nair', null]),
  E('xd-3', '#65A30D', '#ECFCCB', ['p-xd3a', 'Shafeeq M', null], ['p-xd3b', 'Fathima K', null]),
  E('xd-4', '#B45309', '#FEF3C7', ['p-xd4a', 'Tony Francis', '1463453091185-61582044d556'], ['p-xd4b', 'Liya Joseph', null]),
];

export const mockBdTeamsById = Object.fromEntries(MOCK_BD_ENTRIES.map(e => [e.id, { id: e.id, name: e.name, logo_url: null, primary_color: e.primary_color, secondary_color: e.secondary_color }]));

export const MOCK_BD_PLAYERS: PlayersById = Object.fromEntries(
  MOCK_BD_ENTRIES.flatMap(e => e.players.map(p => [p.id, { id: p.id, name: p.name, photo_url: p.photo, team_id: e.id, jersey_number: null }])),
);

/** Rallies as a string ('h' / 'a'). */
const play = (s: BadmintonScore, seq: string) => [...seq].reduce((x, c) => addRally(x, c === 'h' ? 'home' : 'away').score, s);
const rules = (cat: 'MS' | 'XD') => MOCK_BD_SETTINGS.badminton.categories.find(c => c.id === cat)!.rules;
/** A game to `n` won by `side`, the loser on `lose` points, alternating rallies (ends on the winner's point). */
const game = (side: Side, n: number, lose: number) => {
  const w = side === 'home' ? 'h' : 'a';
  const l = side === 'home' ? 'a' : 'h';
  let out = '';
  for (let i = 0; i < Math.max(n - 1, lose); i++) out += (i < lose ? l : '') + (i < n - 1 ? w : '');
  return out + w;
};

interface MatchDef {
  cat: 'MS' | 'XD';
  round: number;
  pos: number;
  home: string | null;
  away: string | null;
  court: string;
  /** Minutes after the session's start. */
  at: number;
  /** The rallies played (all of them for a finished match). */
  rallies?: string;
  status?: 'scheduled' | 'live' | 'completed';
}

const ROUND_COUNT: Record<string, number> = { 'MS#1': 4, 'MS#2': 2, 'MS#3': 1, 'XD#1': 2, 'XD#2': 1 };

function boardMatch(d: MatchDef, start: number): BdBoardMatch & { score_detail?: BadmintonScore | null } {
  const s = d.rallies != null ? play(newScore(rules(d.cat), 'home'), d.rallies) : null;
  const games = s ? s.games.reduce((t, g) => ({ home: t.home + (g.winner === 'home' ? 1 : 0), away: t.away + (g.winner === 'away' ? 1 : 0) }), { home: 0, away: 0 }) : { home: 0, away: 0 };
  const status = d.status ?? (s?.winner ? 'completed' : s ? 'live' : 'scheduled');
  const count = ROUND_COUNT[`${d.cat}#${d.round}`] ?? 1;
  return {
    id: `bm-${d.cat}-${d.round}-${d.pos}`,
    code: matchCode(d.cat, d.round, d.pos),
    stage: stageForRound(count),
    status,
    home_team_id: d.home,
    away_team_id: d.away,
    home_score: games.home,
    away_score: games.away,
    scheduled_at: new Date(start + d.at * 60_000).toISOString(),
    venue: d.court,
    winner_team_id: s?.winner ? (s.winner === 'home' ? d.home : d.away) : null,
    category: d.cat,
    score_detail: s,
  };
}

/** The session starts at 4:00 PM today. */
const startOf = (now: number) => {
  const d = new Date(now);
  d.setHours(16, 0, 0, 0);
  return d.getTime();
};

const R1: MatchDef[] = [
  { cat: 'MS', round: 1, pos: 0, home: 'ms-1', away: 'ms-2', court: 'Court 1', at: 0, rallies: game('home', 11, 8) },
  { cat: 'MS', round: 1, pos: 1, home: 'ms-3', away: 'ms-4', court: 'Court 2', at: 0, rallies: game('away', 11, 9) },
  { cat: 'MS', round: 1, pos: 2, home: 'ms-5', away: 'ms-6', court: 'Court 1', at: 15, rallies: game('home', 11, 4) },
  { cat: 'MS', round: 1, pos: 3, home: 'ms-7', away: 'ms-8', court: 'Court 2', at: 15, rallies: game('away', 11, 7) },
];

/**
 * The scripted live session, step by step: each step is one moment on the big screen.
 *   0  the board (MS round 1 done, semis and the mixed semis on the courts)
 *   1  MS semi-final 1 starts on Court 1                  (start)
 *   2  XD semi-final 1 starts on Court 2                  (start)
 *   3  rallies: MS 7-5, XD 14-12 (no moment: the scores flip)
 *   4  XD game 1 to Anu / Meera 21-17                       (game)
 *   5  MS game point 10-7, XD 8-5 in game 2
 *   6  MS semi 1: Arjun wins 11-8, into the Final           (match, then up next on Court 1)
 *   7  MS semi 2 starts on Court 1                          (start)
 *   8  XD: match point to Anu / Meera at 20-15
 *   9  XD semi 1 won 21-17, 21-16, into the Final           (match, up next on Court 2)
 *  10  MS semi 2 won; the final drawn                       (match, the round reveal)
 *  11  the MS final starts on Court 1                       (start)
 *  12  the MS final won: the champion                      (match, champion)
 */
export const BD_LIVE_STEPS = 13;

export interface BdMockFrame {
  matches: (BdBoardMatch & { score_detail?: BadmintonScore | null })[];
  live: LiveMatch[];
}

const ev = (matchId: string, id: string, kind: MatchEventRecord['kind'], at: number, data: Record<string, unknown> | null = null): MatchEventRecord => ({
  id,
  match_id: matchId,
  team_id: null,
  player_id: null,
  assist_player_id: null,
  player_in_id: null,
  kind,
  period: null,
  minute: 0,
  note: null,
  data,
  created_by: null,
  created_at: new Date(at).toISOString(),
});

export function mockBdFrame(step: number, now = Date.now()): BdMockFrame {
  const start = startOf(now);
  const n = Math.max(0, Math.min(BD_LIVE_STEPS - 1, step));
  // Match states per step.
  const msSf1 = n < 1 ? undefined : n === 1 || n === 2 ? '' : n === 3 || n === 4 ? 'hahahahhahah' : n === 5 ? 'hahahahhahahhaahh' : game('home', 11, 8);
  const msSf2 = n < 7 ? undefined : n < 10 ? (n === 7 ? '' : 'ahahhaha') : game('away', 11, 9);
  const xd1g1 = game('home', 21, 17);
  const xdSf1 = n < 2 ? undefined : n === 2 ? '' : n === 3 ? 'hahahahahahahahahahahahhah'.slice(0, 26) : n === 4 ? xd1g1 : n === 5 || n === 6 || n === 7 ? xd1g1 + 'hhahahaahhhah'.slice(0, 15) : n === 8 ? xd1g1 + game('home', 21, 15).slice(0, -1) : xd1g1 + game('home', 21, 16);
  const finalDrawn = n >= 10;
  const msFinal = n < 11 ? undefined : n === 11 ? 'hahah' : game('home', 11, 9);
  const defs: MatchDef[] = [
    ...R1,
    { cat: 'MS', round: 2, pos: 0, home: 'ms-1', away: 'ms-4', court: 'Court 1', at: 30, rallies: msSf1 },
    { cat: 'MS', round: 2, pos: 1, home: 'ms-5', away: 'ms-8', court: 'Court 1', at: 45, rallies: msSf2 },
    { cat: 'XD', round: 1, pos: 0, home: 'xd-1', away: 'xd-2', court: 'Court 2', at: 30, rallies: xdSf1 },
    { cat: 'XD', round: 1, pos: 1, home: 'xd-3', away: 'xd-4', court: 'Court 2', at: 60 },
    ...(finalDrawn ? [{ cat: 'MS' as const, round: 3, pos: 0, home: 'ms-1', away: 'ms-8', court: 'Court 1', at: 75, rallies: msFinal }] : []),
  ];
  const matches = defs.map(d => boardMatch(d, start));
  // Events: the start, games, the result (the latest one is "just now").
  const live: LiveMatch[] = [];
  const stepAt = (k: number) => now - (n - k) * 60_000;
  const liveDef = (id: string, startedStep: number, gameSteps: number[], endStep: number | null): void => {
    const m = matches.find(x => x.id === id);
    if (!m || m.status === 'scheduled') return;
    const s = m.score_detail ?? null;
    const events: MatchEventRecord[] = [ev(id, `${id}-ko`, 'kickoff', stepAt(startedStep))];
    let gi = 0;
    for (const g of s?.games ?? []) {
      if (!g.winner) continue;
      const k = gameSteps[gi];
      events.push(ev(id, `${id}-g${gi + 1}`, 'custom', stepAt(k ?? endStep ?? n), { badminton: 'game', game: gi + 1, home: g.home, away: g.away, winner: g.winner, match: !!s?.winner && gi === s.games.length - 1 }));
      gi++;
    }
    if (m.status === 'completed' && endStep != null) events.push(ev(id, `${id}-ft`, 'full_time', stepAt(endStep) + 500));
    live.push({
      match_id: id,
      code: m.code,
      status: m.status === 'completed' ? 'completed' : 'live',
      home_team_id: m.home_team_id,
      away_team_id: m.away_team_id,
      home_score: m.home_score,
      away_score: m.away_score,
      home_pens: null,
      away_pens: null,
      clock: { period: null, running: false, started_at: null, elapsed_ms: 0, period_minutes: 0 },
      venue: m.venue,
      events,
      lineups: { home: null, away: null },
      winner_team_id: m.winner_team_id,
      ended_at: m.status === 'completed' ? new Date(stepAt(endStep ?? n)).toISOString() : null,
      category: m.category ?? null,
      badminton: s,
    });
  };
  liveDef('bm-MS-2-0', 1, [], 6);
  liveDef('bm-XD-1-0', 2, [4], 9);
  liveDef('bm-MS-2-1', 7, [], 10);
  if (finalDrawn) liveDef('bm-MS-3-0', 11, [], 12);
  // R1 matches finished long ago: not on the live list.
  return { matches, live: live.filter(m => m.status === 'live' || (m.ended_at && now - Date.parse(m.ended_at) < 5 * 60_000)) };
}

/** The idle board: round 1 done, the semis to come (nothing on). */
export function mockBdIdle(now = Date.now()): BdMockFrame {
  const f = mockBdFrame(0, now);
  return { matches: f.matches, live: [] };
}

/** Every finished state: the final played (champions), for the moments preview. */
export function mockBdDone(now = Date.now()): BdMockFrame {
  return mockBdFrame(BD_LIVE_STEPS - 1, now);
}
