/**
 * Pure model of the badminton big screen (docs/design/BADMINTON.md section 3): which category and
 * round a match is, the courts (what is on, what is next), where a winner goes next ("into the
 * Semi-finals", "Champion"), the category champion, new rounds drawn, and which moment a badminton
 * match event plays. No React; unit tested (badminton/__tests__/model.test.ts).
 *
 * Matches come in two shapes: the dashboard's compact matches (useTournamentLive().matches: no
 * category column) and the live snapshot's LiveMatch (category + the rally score). The category
 * and round are read from `category` when present, else from the match code (`MS-R2-3`,
 * src/lib/sport/luckyLoser.ts matchCode), so the screen works with either.
 */
import type { LiveMatch, LiveStatus, MatchEventRecord } from '@/lib/matchday/contract';
import { badmintonSettings, categoryOf, isGameEvent, newScore, parseScore, type BadmintonCategory, type BadmintonScore, type BadmintonSettings, type Side } from '@/lib/sport/badminton';
import { roundLabel } from '@/lib/sport/luckyLoser';
import { detectNewMatchEvents, detectStatusChanges, type MatchPlayer, type PlayersById } from '../model';

/** A match as the dashboard lists it (StageBoardProps['matches'][number], plus optional badminton columns). */
export interface BdBoardMatch {
  id: string;
  code: string | null;
  stage: string;
  status: string;
  home_team_id: string | null;
  away_team_id: string | null;
  home_score: number;
  away_score: number;
  scheduled_at: string | null;
  venue: string | null;
  winner_team_id: string | null;
  category?: string | null;
  round?: number | null;
  /** The rally score (BadmintonScore JSON) when the list carries it (compactMatches passes it on). */
  score_detail?: unknown;
}

/* ------------------------------------------------------------------ category, round */

const CODE = /^(.+)-R(\d+)-(\d+)$/i;

/** Category, round and bracket position (0-based) of a match: its columns, else its code. */
export function bdMeta(m: { code?: string | null; category?: string | null; round?: number | null }): { category: string | null; round: number | null; position: number | null } {
  const c = CODE.exec(m.code ?? '');
  const category = m.category ?? (c ? c[1] : null);
  const round = m.round ?? (c ? Number(c[2]) : null);
  const position = c ? Number(c[3]) - 1 : null;
  return { category: category || null, round: round && round > 0 ? round : null, position };
}

/** The matches of a category's round, in bracket order. */
export function roundMatches<M extends BdBoardMatch>(matches: readonly M[], category: string, round: number): M[] {
  return matches
    .filter(m => {
      const x = bdMeta(m);
      return x.category === category && x.round === round;
    })
    .sort((a, b) => (bdMeta(a).position ?? 0) - (bdMeta(b).position ?? 0) || (a.code ?? '').localeCompare(b.code ?? '', undefined, { numeric: true }));
}

export interface BdRound<M extends BdBoardMatch = BdBoardMatch> {
  round: number;
  /** "Round 1", "Quarter-finals", "Semi-finals", "Final". */
  label: string;
  matches: M[];
}

/** A category's rounds drawn so far, first to last. */
export function roundsOf<M extends BdBoardMatch>(matches: readonly M[], category: string): BdRound<M>[] {
  const rounds = new Set<number>();
  for (const m of matches) {
    const x = bdMeta(m);
    if (x.category === category && x.round) rounds.add(x.round);
  }
  return [...rounds]
    .sort((a, b) => a - b)
    .map(r => {
      const list = roundMatches(matches, category, r);
      return { round: r, label: roundLabel(r, list.length), matches: list };
    });
}

/** "Semi-finals" for a match (its round's label), null when it is not a badminton match. */
export function roundLabelOf(matches: readonly BdBoardMatch[], m: { code?: string | null; category?: string | null }): string | null {
  const x = bdMeta(m);
  if (!x.category || !x.round) return null;
  const n = roundMatches(matches, x.category, x.round).length;
  return roundLabel(x.round, Math.max(1, n));
}

/**
 * Where the winner of a match goes: the champion of the category (the final), else the next round
 * (its label from the drawn matches, or predicted: winners plus a lucky loser for an odd count).
 */
export function nextStepOf(matches: readonly BdBoardMatch[], m: { code?: string | null; category?: string | null }): { kind: 'champion' } | { kind: 'round'; label: string; final: boolean } | null {
  const x = bdMeta(m);
  if (!x.category || !x.round) return null;
  const n = roundMatches(matches, x.category, x.round).length;
  if (n <= 1) return { kind: 'champion' };
  const drawn = roundMatches(matches, x.category, x.round + 1).length;
  const count = drawn || Math.ceil(n / 2);
  return { kind: 'round', label: roundLabel(x.round + 1, count), final: count <= 1 };
}

/** "Into the Final", "Into the Semi-finals", "Into Round 3", "Champion" / "Champions" (doubles). */
export function nextStepWords(step: ReturnType<typeof nextStepOf>, doubles = false): string | null {
  if (!step) return null;
  if (step.kind === 'champion') return doubles ? 'Champions' : 'Champion';
  return /^round/i.test(step.label) ? `Into ${step.label}` : `Into the ${step.label}`;
}

/* ------------------------------------------------------------------ entries */

/** The players of an entry (one for singles, two for doubles), in the squad's order. */
export function entryPlayers(teamId: string | null | undefined, players: PlayersById): MatchPlayer[] {
  if (!teamId) return [];
  return Object.values(players).filter(p => p.team_id === teamId);
}

/** An entry's name for speech: "Anu / Binu" -> "Anu and Binu". */
export const spokenEntry = (name: string) => name.replace(/\s*\/\s*/g, ' and ');

/** Initials for an entry or a player with no photo: "AB" (doubles: one letter each). */
export function initialsOf(name: string | null | undefined): string {
  const n = (name ?? '').trim();
  if (!n) return '?';
  if (n.includes('/'))
    return n
      .split('/')
      .map(x => x.trim()[0] ?? '')
      .join('')
      .toUpperCase();
  const w = n.split(/\s+/);
  return (w.length > 1 ? w[0][0] + w[w.length - 1][0] : n.slice(0, 2)).toUpperCase();
}

/* ------------------------------------------------------------------ the score */

/** The finished games, "21-15" each, from a side's point of view. */
export function previousGames(s: BadmintonScore): { home: number; away: number; winner: Side | null }[] {
  const done = s.winner ? s.games : s.games.slice(0, -1);
  return done.filter(g => g.home || g.away);
}

/* ------------------------------------------------------------------ courts */

export interface CourtView<M extends BdBoardMatch = BdBoardMatch> {
  court: string;
  /** The match on court (live, or just finished and still held on the board). */
  live: LiveMatch | null;
  /** The next scheduled match on this court (by scheduled_at). */
  next: M | null;
}

const at = (iso: string | null | undefined) => (iso ? Date.parse(iso) || Number.MAX_SAFE_INTEGER : Number.MAX_SAFE_INTEGER);

/** Scheduled matches with both entries known, earliest first. */
export function upcomingMatches<M extends BdBoardMatch>(matches: readonly M[]): M[] {
  return matches
    .filter(m => m.status === 'scheduled' && m.home_team_id && m.away_team_id)
    .sort((a, b) => at(a.scheduled_at) - at(b.scheduled_at) || (a.code ?? '').localeCompare(b.code ?? '', undefined, { numeric: true }));
}

const sameCourt = (a: string | null | undefined, b: string | null | undefined) => !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * The courts of the board: the tournament's courts (settings) plus any court a match uses, each
 * with its match on (the live feed) and its next scheduled match. Matches with no court are not
 * placed. A court with nothing on and nothing next is left out unless it is a configured court.
 */
export function courtsOf<M extends BdBoardMatch>(courts: readonly string[], live: readonly LiveMatch[], matches: readonly M[]): CourtView<M>[] {
  const names = [...courts];
  for (const v of [...live.map(m => m.venue), ...matches.map(m => m.venue)]) if (v && !names.some(n => sameCourt(n, v))) names.push(v);
  const next = upcomingMatches(matches);
  const liveIds = new Set(live.map(m => m.match_id));
  return names.map(court => {
    const on = live.filter(m => sameCourt(m.venue, court));
    // On air first, then the latest to finish.
    const cur = on.find(m => m.status === 'live' || m.status === 'half_time') ?? on[0] ?? null;
    return { court, live: cur, next: next.find(m => sameCourt(m.venue, court) && !liveIds.has(m.id)) ?? null };
  });
}

/** The next match on the court of `m` after it (null: none scheduled). */
export function nextOnCourt<M extends BdBoardMatch>(matches: readonly M[], court: string | null | undefined, exceptId?: string): M | null {
  return upcomingMatches(matches).find(m => sameCourt(m.venue, court) && m.id !== exceptId) ?? null;
}

/* ------------------------------------------------------------------ champions */

export interface CategoryChampion<M extends BdBoardMatch = BdBoardMatch> {
  category: string;
  champion: string;
  runnerUp: string | null;
  final: M;
}

/** The category's champion: the winner of its final (a round of one match), once it is played. */
export function championOf<M extends BdBoardMatch>(matches: readonly M[], category: string): CategoryChampion<M> | null {
  const rounds = roundsOf(matches, category);
  const last = rounds[rounds.length - 1];
  if (!last || last.matches.length !== 1) return null;
  const f = last.matches[0];
  if (f.status !== 'completed') return null;
  const champion = f.winner_team_id ?? (f.home_score > f.away_score ? f.home_team_id : f.away_score > f.home_score ? f.away_team_id : null);
  // A bye "final" (one entry left) is not a final.
  if (!champion || !f.home_team_id || !f.away_team_id) return null;
  return { category, champion, runnerUp: champion === f.home_team_id ? f.away_team_id : f.home_team_id, final: f };
}

/** Entries of a round that lost in the round before (the lucky loser). */
export function luckyLosersOf(matches: readonly BdBoardMatch[], category: string, round: number): Set<string> {
  const out = new Set<string>();
  if (round <= 1) return out;
  const prev = roundMatches(matches, category, round - 1);
  const losers = new Set<string>();
  for (const m of prev) {
    const w = m.winner_team_id ?? (m.home_score > m.away_score ? m.home_team_id : m.away_score > m.home_score ? m.away_team_id : null);
    if (!w || !m.home_team_id || !m.away_team_id) continue;
    losers.add(w === m.home_team_id ? m.away_team_id : m.home_team_id);
  }
  for (const m of roundMatches(matches, category, round)) for (const id of [m.home_team_id, m.away_team_id]) if (id && losers.has(id)) out.add(id);
  return out;
}

/* ------------------------------------------------------------------ new rounds */

const roundKey = (category: string, round: number) => `${category}#${round}`;

/** Every category round present (`MS#2`). */
export function roundKeysOf(matches: readonly BdBoardMatch[]): string[] {
  const out = new Set<string>();
  for (const m of matches) {
    const x = bdMeta(m);
    if (x.category && x.round) out.add(roundKey(x.category, x.round));
  }
  return [...out];
}

/**
 * Category rounds drawn since the last snapshot (a next round's matches appearing). The first
 * snapshot (`seen` null) only records: a reload never replays a reveal. Round 1 of a category is
 * revealed too when it appears while watching.
 */
export function detectNewRounds(seen: ReadonlySet<string> | null, matches: readonly BdBoardMatch[]): { seen: Set<string>; fresh: { category: string; round: number }[] } {
  const keys = roundKeysOf(matches);
  const next = new Set(seen ?? []);
  const fresh: { category: string; round: number }[] = [];
  for (const k of keys) {
    if (next.has(k)) continue;
    next.add(k);
    if (seen === null) continue;
    const [category, round] = [k.slice(0, k.lastIndexOf('#')), Number(k.slice(k.lastIndexOf('#') + 1))];
    fresh.push({ category, round });
  }
  fresh.sort((a, b) => a.round - b.round || a.category.localeCompare(b.category));
  return { seen: next, fresh };
}

/* ------------------------------------------------------------------ moments */

/** The badminton moments of the big screen (and the WhatsApp clips). */
export type BdMomentKind = 'start' | 'game' | 'match' | 'next' | 'round' | 'champion';

/** A badminton event's moment: the start, a game won (not the last: the match moment says it), the result. */
export function bdKindOfEvent(e: Pick<MatchEventRecord, 'kind' | 'data'>): 'start' | 'game' | 'match' | null {
  if (e.kind === 'kickoff') return 'start';
  if (e.kind === 'full_time') return 'match';
  if (isGameEvent(e)) return e.data?.match === true ? null : 'game';
  return null;
}

export type BdMomentItem =
  | { key: string; kind: 'start' | 'game' | 'match'; match: LiveMatch; event: MatchEventRecord | null; cut?: boolean }
  | { key: string; kind: 'next'; matchId: string; cut?: boolean }
  | { key: string; kind: 'round'; category: string; round: number; cut?: boolean }
  | { key: string; kind: 'champion'; category: string; cut?: boolean };

export interface BdMemory {
  seen: Set<string> | null;
  statuses: Record<string, LiveStatus> | null;
  /** `match:kind` already queued (an event and its status change are one moment). */
  claimed: Set<string>;
}

export const newBdMemory = (): BdMemory => ({ seen: null, statuses: null, claimed: new Set() });

const STATUS_KIND: Partial<Record<LiveStatus, 'start' | 'match'>> = { live: 'start', completed: 'match' };

/**
 * The moments a new live snapshot adds (pure, unit tested): one per new start / game / result
 * event, and one per status change that came without its event (whichever arrives first plays).
 * The first snapshot only records.
 */
export function planBdMoments(mem: BdMemory, matches: LiveMatch[], now = Date.now()): { memory: BdMemory; add: BdMomentItem[] } {
  const first = mem.seen === null;
  const { seen, fresh } = detectNewMatchEvents(mem.seen, matches, now);
  const st = detectStatusChanges(mem.statuses, matches);
  const claimed = new Set(mem.claimed);
  const memory: BdMemory = { seen, statuses: st.next, claimed };
  if (first) {
    // What has already happened is never replayed.
    for (const m of matches) {
      if (m.status !== 'scheduled') claimed.add(`${m.match_id}:start`);
      if (m.status === 'completed') claimed.add(`${m.match_id}:match`);
    }
    return { memory, add: [] };
  }
  const add: BdMomentItem[] = [];
  for (const f of fresh) {
    const kind = bdKindOfEvent(f.event);
    if (!kind) continue;
    if (kind !== 'game') {
      const k = `${f.match.match_id}:${kind}`;
      if (claimed.has(k)) continue;
      claimed.add(k);
    }
    add.push({ key: f.key, kind, match: f.match, event: f.event });
  }
  for (const c of st.changes) {
    const kind = STATUS_KIND[c.to];
    if (!kind) continue;
    // Back to scheduled (the referee undid the start): the start may play again.
    const k = `${c.match.match_id}:${kind}`;
    if (claimed.has(k)) continue;
    claimed.add(k);
    add.push({ key: `status:${c.match.match_id}:${c.to}`, kind, match: c.match, event: null });
  }
  for (const c of st.changes) if (c.to === 'scheduled') claimed.delete(`${c.match.match_id}:start`);
  return { memory, add };
}

/** Waiting moments beyond this are dropped (the oldest "up next" first). */
export const BD_MAX_QUEUE = 6;

/** Add moments to the queue (no duplicates; capped, "up next" ones go first). Pure. */
export function enqueueBd(queue: BdMomentItem[], add: BdMomentItem[]): BdMomentItem[] {
  let out = queue;
  for (const it of add) if (!out.some(x => x.key === it.key)) out = [...out, it];
  while (out.length > BD_MAX_QUEUE + 1) {
    const i = out.findIndex((x, k) => k > 0 && x.kind === 'next');
    out = out.filter((_, k) => k !== (i > 0 ? i : 1));
  }
  return out;
}

/* ------------------------------------------------------------------ settings */

export interface BdContext {
  settings: BadmintonSettings;
  category: (id: string | null | undefined) => BadmintonCategory | null;
}

export function bdContextOf(extra: unknown): BdContext {
  const settings = badmintonSettings(extra);
  return { settings, category: id => categoryOf(settings, id) };
}

/** A category's display name ("Men's Singles"), else its id. */
export const categoryName = (ctx: BdContext, id: string | null | undefined) => ctx.category(id)?.name ?? id ?? '';

/** A live match's score, parsed again when it came as raw JSON. */
export const liveScore = (m: LiveMatch, ctx: BdContext): BadmintonScore => (m.badminton ? parseScore(m.badminton) : newScore(ctx.category(m.category ?? bdMeta(m).category)?.rules ?? null));
