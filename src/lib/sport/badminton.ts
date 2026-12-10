/**
 * Badminton: categories, rally scoring, game / match point, server (docs/design/BADMINTON.md).
 *
 * A match is `best_of` games; a game is won at `points_to_win` with a two-point lead, or at `cap`
 * (the golden point: 21 -> 30). The rally winner scores and serves next; the first rally of a game
 * is served by the winner of the previous game. The score lives in matches.score_detail
 * (BadmintonScore JSON); home_score / away_score are the games won. Pure: the Worker, the demo
 * store and every screen use these functions.
 */

export type Side = 'home' | 'away';
export const other = (s: Side): Side => (s === 'home' ? 'away' : 'home');

export interface BadmintonRules {
  best_of: number;
  points_to_win: number;
  /** The golden point: the first to this wins the game whatever the lead. */
  cap: number;
}

/** BWF: 21 with a cap of 30. Shorter games keep the same two-point rule with a smaller cap. */
export const defaultCap = (pointsToWin: number) => (pointsToWin >= 21 ? pointsToWin + 9 : pointsToWin + 4);

export function rulesOf(r: Partial<BadmintonRules> | null | undefined): BadmintonRules {
  const best = r?.best_of && [1, 3, 5].includes(r.best_of) ? r.best_of : 3;
  const p = r?.points_to_win && r.points_to_win >= 5 && r.points_to_win <= 30 ? Math.round(r.points_to_win) : 21;
  const cap = r?.cap && r.cap >= p && r.cap <= 50 ? Math.round(r.cap) : defaultCap(p);
  return { best_of: best, points_to_win: p, cap };
}

export interface BadmintonGame {
  home: number;
  away: number;
  winner: Side | null;
}

export interface BadmintonScore {
  rules: BadmintonRules;
  /** Every game so far; the last one is being played unless the match has a winner. */
  games: BadmintonGame[];
  /** The rallies of each game in order ('h' / 'a'), for undo and the server. */
  rallies: string[];
  /** Who served the first rally of the match (the referee's toss), null until known. */
  first_server: Side | null;
  winner: Side | null;
}

export function newScore(rules: Partial<BadmintonRules> | null | undefined, firstServer: Side | null = null): BadmintonScore {
  return { rules: rulesOf(rules), games: [{ home: 0, away: 0, winner: null }], rallies: [''], first_server: firstServer, winner: null };
}

/** A stored score_detail, repaired (or a new score when missing). */
export function parseScore(raw: unknown, fallbackRules?: Partial<BadmintonRules> | null): BadmintonScore {
  let v = raw;
  if (typeof v === 'string') {
    try {
      v = JSON.parse(v);
    } catch {
      v = null;
    }
  }
  const o = v && typeof v === 'object' ? (v as Partial<BadmintonScore>) : null;
  if (!o || !Array.isArray(o.rallies)) return newScore(o?.rules ?? fallbackRules);
  // Replaying the rallies is the truth (the stored games are a cache).
  const fs = o.first_server === 'home' || o.first_server === 'away' ? o.first_server : null;
  let s = newScore(o.rules ?? fallbackRules, fs);
  o.rallies.forEach((g, i) => {
    if (i > 0 && !s.winner && s.games.length <= i) return;
    for (const ch of String(g)) if (ch === 'h' || ch === 'a') s = addRally(s, ch === 'h' ? 'home' : 'away').score;
  });
  return s;
}

/** Who has won a game at this score, if anyone. */
export function gameWinner(home: number, away: number, rules: BadmintonRules): Side | null {
  const hi = Math.max(home, away);
  if (hi >= rules.cap || (hi >= rules.points_to_win && Math.abs(home - away) >= 2)) return home > away ? 'home' : 'away';
  return null;
}

export const gamesToWin = (rules: BadmintonRules) => Math.floor(rules.best_of / 2) + 1;

export function gamesWon(s: Pick<BadmintonScore, 'games'>): { home: number; away: number } {
  let home = 0;
  let away = 0;
  for (const g of s.games) {
    if (g.winner === 'home') home++;
    else if (g.winner === 'away') away++;
  }
  return { home, away };
}

/** The game being played (or the last one when the match is over). */
export const currentGame = (s: BadmintonScore) => s.games[s.games.length - 1];
export const currentGameNumber = (s: BadmintonScore) => s.games.length;

/** Who serves the next rally. */
export function server(s: BadmintonScore): Side | null {
  if (s.winner) return null;
  const i = s.games.length - 1;
  const r = s.rallies[i] ?? '';
  if (r.length) return r[r.length - 1] === 'h' ? 'home' : 'away';
  if (i > 0) return s.games[i - 1].winner;
  return s.first_server;
}

/** The server's court half: right on an even score, left on odd (the server's own points). */
export function serviceCourt(s: BadmintonScore): 'right' | 'left' | null {
  const who = server(s);
  if (!who) return null;
  return currentGame(s)[who] % 2 === 0 ? 'right' : 'left';
}

export interface RallyResult {
  score: BadmintonScore;
  /** The game this rally ended (1-based), and who won it. */
  game_won: { game: number; side: Side; home: number; away: number } | null;
  match_won: Side | null;
}

export function addRally(s: BadmintonScore, side: Side): RallyResult {
  if (s.winner) return { score: s, game_won: null, match_won: null };
  const games = s.games.map(g => ({ ...g }));
  const rallies = [...s.rallies];
  const i = games.length - 1;
  const g = games[i];
  g[side]++;
  rallies[i] = (rallies[i] ?? '') + (side === 'home' ? 'h' : 'a');
  const won = gameWinner(g.home, g.away, s.rules);
  let winner: Side | null = null;
  let gameWon: RallyResult['game_won'] = null;
  if (won) {
    g.winner = won;
    gameWon = { game: i + 1, side: won, home: g.home, away: g.away };
    const w = gamesWon({ games });
    if (w[won] >= gamesToWin(s.rules)) winner = won;
    else {
      games.push({ home: 0, away: 0, winner: null });
      rallies.push('');
    }
  }
  return { score: { ...s, games, rallies, winner }, game_won: gameWon, match_won: winner };
}

/** Takes the last rally back (into the previous game when the current one has none). */
export function undoRally(s: BadmintonScore): BadmintonScore {
  const rallies = [...s.rallies];
  let i = rallies.length - 1;
  while (i > 0 && !rallies[i]) {
    rallies.pop();
    i--;
  }
  if (!rallies[i]) return { ...newScore(s.rules, s.first_server) };
  rallies[i] = rallies[i].slice(0, -1);
  return parseScore({ ...s, rallies });
}

/** Game point / match point for a side at the current score (null when neither). */
export function pressure(s: BadmintonScore): { side: Side; kind: 'game_point' | 'match_point' } | null {
  if (s.winner) return null;
  const g = currentGame(s);
  for (const side of ['home', 'away'] as Side[]) {
    const next = { ...g, [side]: g[side] + 1 };
    if (gameWinner(next.home, next.away, s.rules) === side) {
      const w = gamesWon(s);
      return { side, kind: w[side] + 1 >= gamesToWin(s.rules) ? 'match_point' : 'game_point' };
    }
  }
  return null;
}

/** Total points each side won over the match (lucky losers, stats). */
export function totalPoints(s: Pick<BadmintonScore, 'games'>): { home: number; away: number } {
  return s.games.reduce((t, g) => ({ home: t.home + g.home, away: t.away + g.away }), { home: 0, away: 0 });
}

/** "21-15, 18-21, 21-19" (home first). */
export const gamesLine = (s: Pick<BadmintonScore, 'games'>, flip = false) =>
  s.games
    .filter(g => g.home || g.away)
    .map(g => (flip ? `${g.away}-${g.home}` : `${g.home}-${g.away}`))
    .join(', ');

/* ------------------------------------------------------------------ events
 * Rallies are not events (the score_detail holds them). The match's events are its start
 * ('kickoff'), every game won ('custom' with data.badminton = 'game') and the result ('full_time').
 */
export interface BadmintonGameEventData {
  badminton: 'game';
  game: number;
  home: number;
  away: number;
  winner: Side;
  /** The match ended with this game. */
  match: boolean;
}

export const isGameEvent = (e: { kind?: string; data?: Record<string, unknown> | null }): boolean => e.kind === 'custom' && e.data?.badminton === 'game';

/* ------------------------------------------------------------------ categories
 * tournament_settings.extra_settings.badminton: the events of the tournament (teams.category and
 * matches.category hold a category id) and the courts.
 */
export type CategoryKind = 'MS' | 'WS' | 'MD' | 'WD' | 'XD' | 'BS' | 'GS' | 'BD' | 'GD' | 'OPEN';

export interface ScheduleSlot {
  /** ISO time. */
  at: string;
  court: string;
}

export interface BadmintonCategory {
  /** Short id, unique in the tournament ('MS', 'XD', 'BS'...). */
  id: string;
  name: string;
  kind: CategoryKind;
  doubles: boolean;
  rules: BadmintonRules;
  /** 'lucky_loser': a knockout where an odd round is made even by the best loser. */
  format: 'lucky_loser' | 'knockout';
  /** Planned slots of the rounds not drawn yet (round number -> slots in order). */
  slots?: Record<string, ScheduleSlot[]>;
  /** Display order. */
  order?: number;
}

export interface BadmintonSettings {
  categories: BadmintonCategory[];
  /** Court names, in order ('Court 1'...). */
  courts: string[];
}

export function badmintonSettings(extra: unknown): BadmintonSettings {
  let v = extra;
  if (typeof v === 'string') {
    try {
      v = JSON.parse(v);
    } catch {
      v = null;
    }
  }
  const b = v && typeof v === 'object' ? ((v as Record<string, unknown>).badminton as Partial<BadmintonSettings> | undefined) : undefined;
  const categories = (Array.isArray(b?.categories) ? b!.categories : [])
    .filter(c => c && typeof c.id === 'string')
    .map((c, i) => ({ ...c, rules: rulesOf(c.rules), format: c.format === 'knockout' ? 'knockout' : 'lucky_loser', order: c.order ?? i }) as BadmintonCategory)
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  const courts = Array.isArray(b?.courts) && b!.courts.length ? b!.courts.map(String) : ['Court 1', 'Court 2'];
  return { categories, courts };
}

export const categoryOf = (settings: BadmintonSettings, id: string | null | undefined) => settings.categories.find(c => c.id === id) ?? null;
