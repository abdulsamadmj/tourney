/**
 * Auction replay: a finished (or running) auction rebuilt from what the database keeps, as a
 * compact timeline that the big screen can play back (src/features/auction/replay).
 *
 * Pure and shared: the Worker (GET /api/tournaments/:id/replay), the demo store and the Supabase
 * backend all build the timeline here, and the replay page folds it into a state at any time t.
 *
 * What is stored, and what is inferred
 * ------------------------------------
 * Stored: every bid (player, team, amount, created_at); each catalogue row's final outcome
 * (status, final_price, winning_team_id, allocation, and auctioned_at = when it was sold, went
 * unsold, was placed by the randomiser or had its sale undone); the clock settings.
 *
 * Not stored: when a player was nominated, and the outcome of a lot that was later reversed. So:
 *
 *  1. Lots. Bids are sorted by time and cut into runs: a run is consecutive bids on one player
 *     with rising amounts. Each run is one lot. A catalogue row with no run that was sold or went
 *     unsold is a lot without bids that ended at auctioned_at.
 *  2. Outcome. The last run of a sold row (at or before auctioned_at) is its sale, at auctioned_at,
 *     to winning_team_id for final_price. Every other run was a sale that was undone later (the
 *     room only lets a lot with bids end in a sale): sold to its last bidder for its last amount,
 *     then undone.
 *  3. Lot start (nomination). The previous lot's end plus the draw gap (8 s, the room's auto draw
 *     gap, when auto draw was on; else 4 s), kept between `maxLeadMs` (5 s) and `minLeadMs` (1 s)
 *     before the lot's first bid, and never before the previous lot ended. A long silence before a
 *     first bid is shown as an empty ring, not as a lot nobody bid on. A lot without bids opens
 *     the opening clock (timer_seconds) plus the auto sell grace before it ended, but not before
 *     the previous lot ended.
 *  4. End of an undone lot: its last bid plus the bid clock reset (bid_reset_seconds) and the
 *     auto sell grace (when the clock would have run out), kept before the next lot. The undo
 *     happens just before the player's next lot, at auctioned_at for a row that ended unsold, or
 *     just before the next lot of anyone otherwise.
 *  5. Randomiser picks happen at auctioned_at; the round opens 3 s before the first pick.
 *
 * Known blind spots: a player who went unsold and was put back in the auction keeps only the last
 * outcome (the earlier no-bid lot is gone), and a player removed from the catalogue (assigned to a
 * team) has no row, so a no-bid lot of theirs cannot be replayed.
 */
import { AUTO_DRAW_GAP_MS, AUTO_SELL_GRACE_MS } from './clock';

export const REPLAY_VERSION = 1;

/** Inference constants (see the header). Sent with the timeline so clients can explain it. */
export const REPLAY_RULES = {
  /** Lot start after the previous lot, with auto draw on (the room's AUTO_DRAW_GAP_MS). */
  drawGapMs: AUTO_DRAW_GAP_MS,
  /** Lot start after the previous lot when the admin nominated by hand. */
  manualGapMs: 4000,
  /** A lot opens at least this long before its first bid. */
  minLeadMs: 1000,
  /** ...and at most this long (anything before is an empty ring). */
  maxLeadMs: 5000,
  /** Auto sell waits this long past zero. */
  graceMs: AUTO_SELL_GRACE_MS,
  /** The randomiser round opens this long before its first pick. */
  roundLeadMs: 3000,
  /** Empty ring before the first lot. */
  leadInMs: 2000,
  /** After the last lot, before the auction shows as over (the sold ceremony plays). */
  outroMs: 9000,
  /** After the auction is over, the end of the timeline (the final squads board shows). */
  tailMs: 6000,
} as const;

/* ------------------------------------------------------------------ input */

export interface ReplayInput {
  tournament: { id: string; name: string; slug: string; logo_url?: string | null };
  auction: {
    id?: string | null;
    status: 'pending' | 'active' | 'paused' | 'completed';
    phase?: string | null;
    timer_seconds?: number | null;
    bid_reset_seconds?: number | null;
    auto_sell?: boolean | number | null;
    auto_draw?: boolean | number | null;
  } | null;
  teams: {
    id: string;
    name: string;
    slug?: string | null;
    logo_url?: string | null;
    primary_color?: string | null;
    secondary_color?: string | null;
    allocated_tokens?: number | null;
    spent_tokens?: number | null;
  }[];
  players: {
    id: string;
    full_name: string;
    nickname?: string | null;
    photo_url?: string | null;
    position?: string | null;
    player_number?: number | null;
  }[];
  /** Squad rows now (team_members). Rows of catalogue players are rebuilt from the timeline. */
  members?: { team_id: string; player_id: string; assignment_type?: string | null; acquisition_price?: number | null; assigned_at?: string | null }[];
  auctionPlayers: {
    player_id: string;
    order_index?: number | null;
    status: string;
    starting_bid?: number | null;
    final_price?: number | null;
    winning_team_id?: string | null;
    allocation?: string | null;
    auctioned_at?: string | null;
  }[];
  /** Every bid, any order (ties keep the input order: send them ORDER BY created_at, rowid). */
  bids: { player_id: string; team_id: string; amount: number; created_at: string }[];
}

/* ----------------------------------------------------------------- output */

export interface ReplayTeam {
  id: string;
  name: string;
  slug: string;
  logo_url: string | null;
  primary_color: string;
  secondary_color: string;
  allocated_tokens: number | null;
  /** Spent before the replay starts (final spend minus the replayed sales): adjustments, assignments. */
  base_spent: number;
}

export interface ReplayPlayer {
  id: string;
  full_name: string;
  nickname: string | null;
  photo_url: string | null;
  position: string;
  player_number: number | null;
}

export interface ReplayCatalogueRow {
  player_id: string;
  order_index: number;
  starting_bid: number;
  /** Final status (the state at the end of the timeline agrees with it). */
  status: string;
}

/** A squad row of a player outside the catalogue (pre-registered, captain, assigned). */
export interface ReplayMember {
  team_id: string;
  player_id: string;
  assignment_type: string;
  acquisition_price: number;
  /** When it was added (ms on the timeline); null = before the replay starts. */
  t: number | null;
}

export type ReplayLotOutcome = 'sold' | 'unsold' | 'undone' | 'open';

export interface ReplayLot {
  /** 1-based, in the order lots were auctioned. */
  n: number;
  player_id: string;
  /** Inferred nomination time (ms on the timeline). */
  start: number;
  /** Sold / unsold time; null while the lot is still open. */
  end: number | null;
  outcome: ReplayLotOutcome;
  team_id: string | null;
  price: number | null;
  bids: number;
}

export type ReplayEvent =
  | { t: number; type: 'lot_start'; lot: number; player_id: string; starting_bid: number }
  | { t: number; type: 'bid'; lot: number; player_id: string; team_id: string; amount: number }
  | { t: number; type: 'sold'; lot: number; player_id: string; team_id: string; price: number }
  | { t: number; type: 'unsold'; lot: number; player_id: string }
  | { t: number; type: 'undo'; player_id: string; team_id: string; price: number }
  | { t: number; type: 'round_start' }
  | { t: number; type: 'random_pick'; player_id: string; team_id: string }
  | { t: number; type: 'end' };

export type ReplayEventType = ReplayEvent['type'];

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

export interface ReplayTimeline {
  version: typeof REPLAY_VERSION;
  tournament: { id: string; name: string; slug: string; logo_url: string | null };
  settings: { timer_seconds: number; bid_reset_seconds: number; auto_sell: boolean; auto_draw: boolean };
  auction: { id: string | null; status: 'pending' | 'active' | 'paused' | 'completed'; finished: boolean };
  /** ISO time of t = 0. Every `t` is milliseconds after it. */
  origin: string;
  /** Length of the timeline (ms). */
  duration: number;
  teams: ReplayTeam[];
  players: ReplayPlayer[];
  catalogue: ReplayCatalogueRow[];
  members: ReplayMember[];
  lots: ReplayLot[];
  /** Ordered by t (ties: the order things happened). */
  events: ReplayEvent[];
  rules: typeof REPLAY_RULES;
}

/* ---------------------------------------------------------------- builder */

const ms = (iso: string | null | undefined): number | null => {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : null;
};
const truthy = (v: boolean | number | null | undefined) => v === true || v === 1;

interface Run {
  player_id: string;
  bids: { team_id: string; amount: number; at: number }[];
}

/** A lot before numbering (absolute epoch ms). */
interface Draft {
  player_id: string;
  bids: Run['bids'];
  /** Sort anchor: first bid, or the end of a lot without bids. */
  anchor: number;
  start: number;
  end: number | null;
  outcome: ReplayLotOutcome;
  team_id: string | null;
  price: number | null;
  /** Known end (sold / unsold time from the row); undone lots get an inferred one. */
  fixedEnd: boolean;
  /** Undo time when it is known (a row that ended unsold right after this sale's undo). */
  undoAt: number | null;
}

/** Cut time-ordered bids into runs: consecutive bids on one player with rising amounts. */
export function bidRuns(bids: ReplayInput['bids']): Run[] {
  const sorted = bids
    .map((b, i) => ({ b, i, at: ms(b.created_at) }))
    .filter((x): x is { b: ReplayInput['bids'][number]; i: number; at: number } => x.at != null)
    .sort((x, y) => x.at - y.at || x.i - y.i);
  const runs: Run[] = [];
  for (const { b, at } of sorted) {
    const run = runs[runs.length - 1];
    const last = run?.bids[run.bids.length - 1];
    if (run && run.player_id === b.player_id && last && b.amount > last.amount) run.bids.push({ team_id: b.team_id, amount: b.amount, at });
    else runs.push({ player_id: b.player_id, bids: [{ team_id: b.team_id, amount: b.amount, at }] });
  }
  return runs;
}

/** Build the replay timeline (see the header for what is inferred and how). */
export function buildReplayTimeline(input: ReplayInput): ReplayTimeline {
  const R = REPLAY_RULES;
  const a = input.auction;
  const timerSeconds = a?.timer_seconds && a.timer_seconds > 0 ? a.timer_seconds : 30;
  const resetSeconds = a?.bid_reset_seconds && a.bid_reset_seconds > 0 ? a.bid_reset_seconds : 15;
  const autoSell = truthy(a?.auto_sell);
  const autoDraw = truthy(a?.auto_draw);
  const gap = autoDraw ? R.drawGapMs : R.manualGapMs;
  const finished = !!a && (a.status === 'completed' || a.phase === 'done');
  const grace = autoSell ? R.graceMs : 0;

  const rows = new Map(input.auctionPlayers.map(r => [r.player_id, r]));
  const runsBy = new Map<string, Run[]>();
  for (const run of bidRuns(input.bids)) {
    const list = runsBy.get(run.player_id) ?? [];
    list.push(run);
    runsBy.set(run.player_id, list);
  }

  // 1-2. Lots and outcomes
  const drafts: Draft[] = [];
  const picks: { player_id: string; team_id: string; at: number }[] = [];
  const draft = (player_id: string, run: Run | null, d: Partial<Draft> & { outcome: ReplayLotOutcome }): Draft => {
    const bids = run?.bids ?? [];
    const last = bids[bids.length - 1];
    const out: Draft = {
      player_id,
      bids,
      anchor: bids[0]?.at ?? d.end ?? 0,
      start: 0,
      end: d.end ?? null,
      outcome: d.outcome,
      team_id: d.team_id ?? (d.outcome === 'undone' ? last?.team_id ?? null : null),
      price: d.price ?? (d.outcome === 'undone' ? last?.amount ?? null : null),
      fixedEnd: d.fixedEnd ?? false,
      undoAt: d.undoAt ?? null,
    };
    drafts.push(out);
    return out;
  };

  const seen = new Set<string>();
  for (const [playerId, row] of rows) {
    seen.add(playerId);
    const runs = runsBy.get(playerId) ?? [];
    const at = ms(row.auctioned_at);
    const status = row.status;
    if (status === 'sold' && row.allocation !== 'random') {
      const finalIdx = at == null ? runs.length - 1 : findLastIndex(runs, r => r.bids[0].at <= at);
      runs.forEach((run, i) => {
        if (i !== finalIdx) draft(playerId, run, { outcome: 'undone' });
      });
      if (finalIdx >= 0) {
        const run = runs[finalIdx];
        const last = run.bids[run.bids.length - 1];
        draft(playerId, run, {
          outcome: 'sold',
          end: at != null && at >= last.at ? at : last.at + resetSeconds * 1000 + grace,
          fixedEnd: true,
          team_id: row.winning_team_id ?? last.team_id,
          price: row.final_price ?? last.amount,
        });
      } else if (at != null) {
        // Sold without a bid in the data (bids missing): a lot without bids that ended in the sale.
        draft(playerId, null, { outcome: 'sold', end: at, fixedEnd: true, team_id: row.winning_team_id ?? null, price: row.final_price ?? 0 });
      }
    } else if (status === 'unsold' || status === 'passed') {
      if (runs.length) {
        runs.forEach((run, i) => {
          const d = draft(playerId, run, { outcome: 'undone' });
          if (i === runs.length - 1 && at != null && at > run.bids[run.bids.length - 1].at) d.undoAt = at;
        });
      } else if (at != null) {
        draft(playerId, null, { outcome: 'unsold', end: at, fixedEnd: true });
      }
    } else if (status === 'sold' && row.allocation === 'random') {
      runs.forEach(run => draft(playerId, run, { outcome: 'undone' }));
      if (at != null && row.winning_team_id) picks.push({ player_id: playerId, team_id: row.winning_team_id, at });
    } else if (status === 'in_ring') {
      runs.forEach((run, i) => draft(playerId, run, { outcome: i === runs.length - 1 ? 'open' : 'undone' }));
      if (!runs.length) {
        // In the ring with no bid yet: opened by the latest activity (the lot is live now).
        draft(playerId, null, { outcome: 'open', end: null });
      }
    } else {
      // upcoming (put back, or never drawn): any runs were sales that were undone.
      runs.forEach(run => draft(playerId, run, { outcome: 'undone' }));
    }
  }
  // Bids on players no longer in the catalogue (assigned to a team after an undone sale).
  for (const [playerId, runs] of runsBy) {
    if (!seen.has(playerId)) runs.forEach(run => draft(playerId, run, { outcome: 'undone' }));
  }

  // An open lot without bids sorts last.
  const lastKnown = Math.max(0, ...drafts.map(d => d.end ?? d.bids[d.bids.length - 1]?.at ?? 0), ...picks.map(p => p.at));
  for (const d of drafts) if (d.outcome === 'open' && !d.bids.length) d.anchor = lastKnown + 1;
  drafts.sort((x, y) => x.anchor - y.anchor);

  // 4. Ends of undone lots (clock ran out after the last bid), kept before the next lot.
  drafts.forEach((d, i) => {
    if (d.fixedEnd || d.outcome === 'open') return;
    const last = d.bids[d.bids.length - 1].at;
    let end = last + resetSeconds * 1000 + grace;
    const next = drafts[i + 1];
    if (next) end = Math.min(end, next.anchor - R.minLeadMs - 500);
    d.end = Math.max(last + 500, end);
  });

  // 3. Starts
  let prevEnd: number | null = null;
  for (const d of drafts) {
    const first = d.bids[0]?.at ?? null;
    if (first != null) {
      let start = prevEnd != null ? prevEnd + gap : first - R.maxLeadMs;
      start = Math.min(Math.max(start, first - R.maxLeadMs), first - R.minLeadMs);
      if (prevEnd != null) start = Math.max(start, prevEnd);
      d.start = Math.min(start, first);
    } else if (d.end != null) {
      let start = d.end - timerSeconds * 1000 - grace;
      if (prevEnd != null) start = Math.max(start, prevEnd);
      d.start = Math.min(start, d.end - R.minLeadMs);
    } else {
      d.start = prevEnd != null ? prevEnd + gap : lastKnown;
    }
    prevEnd = d.end ?? d.bids[d.bids.length - 1]?.at ?? d.start;
  }

  // Undo times
  const undoTimes = new Map<Draft, number>();
  drafts.forEach((d, i) => {
    if (d.outcome !== 'undone' || d.end == null) return;
    const later = drafts.slice(i + 1).find(x => x.player_id === d.player_id);
    const nextAny = drafts[i + 1];
    const pick = picks.find(p => p.player_id === d.player_id && p.at > d.end!);
    let at: number;
    if (later) at = later.start - 500;
    else if (d.undoAt != null) at = d.undoAt;
    else if (pick) at = pick.at - 500;
    else if (nextAny) at = nextAny.start - 500;
    else at = d.end + 3000;
    undoTimes.set(d, Math.max(d.end + 500, at));
  });

  // Timeline origin and events (absolute ms first, shifted at the end)
  const firstAt = Math.min(
    ...drafts.map(d => d.start),
    ...picks.map(p => p.at - R.roundLeadMs),
    ...input.bids.map(b => ms(b.created_at) ?? Infinity),
  );
  const origin = Number.isFinite(firstAt) ? firstAt - R.leadInMs : Date.parse('2000-01-01T00:00:00Z');

  type Abs = { at: number; order: number; ev: DistributiveOmit<ReplayEvent, 't'> };
  const abs: Abs[] = [];
  let order = 0;
  const push = (at: number, ev: Abs['ev']) => abs.push({ at, order: order++, ev });

  const lots: ReplayLot[] = drafts.map((d, i) => ({
    n: i + 1,
    player_id: d.player_id,
    start: d.start,
    end: d.end,
    outcome: d.outcome,
    team_id: d.outcome === 'unsold' || d.outcome === 'open' ? null : d.team_id,
    price: d.outcome === 'unsold' || d.outcome === 'open' ? null : d.price,
    bids: d.bids.length,
  }));
  drafts.forEach((d, i) => {
    const lot = i + 1;
    const row = rows.get(d.player_id);
    push(d.start, { type: 'lot_start', lot, player_id: d.player_id, starting_bid: row?.starting_bid ?? d.bids[0]?.amount ?? 0 });
    for (const b of d.bids) push(b.at, { type: 'bid', lot, player_id: d.player_id, team_id: b.team_id, amount: b.amount });
    if (d.end == null) return;
    if (d.outcome === 'unsold') push(d.end, { type: 'unsold', lot, player_id: d.player_id });
    else if (d.outcome === 'sold' || d.outcome === 'undone') {
      if (d.team_id) push(d.end, { type: 'sold', lot, player_id: d.player_id, team_id: d.team_id, price: d.price ?? 0 });
      else push(d.end, { type: 'unsold', lot, player_id: d.player_id });
    }
    const undo = undoTimes.get(d);
    if (undo != null && d.team_id) push(undo, { type: 'undo', player_id: d.player_id, team_id: d.team_id, price: d.price ?? 0 });
  });
  picks.sort((x, y) => x.at - y.at);
  if (picks.length) push(picks[0].at - R.roundLeadMs, { type: 'round_start' });
  for (const p of picks) push(p.at, { type: 'random_pick', player_id: p.player_id, team_id: p.team_id });

  abs.sort((x, y) => x.at - y.at || x.order - y.order);
  const lastAt = abs.length ? abs[abs.length - 1].at : origin + R.leadInMs;
  if (finished) push(lastAt + R.outroMs, { type: 'end' });
  const events = abs.map(({ at, ev }) => ({ ...ev, t: Math.max(0, Math.round(at - origin)) }) as ReplayEvent);
  const endAt = finished ? lastAt + R.outroMs + R.tailMs : lastAt + 2000;
  for (const l of lots) {
    l.start = Math.round(l.start - origin);
    if (l.end != null) l.end = Math.round(l.end - origin);
  }

  // Teams: spend before the replay = final spend minus the sales still standing at the end.
  const standing = new Map<string, number>();
  for (const r of input.auctionPlayers) {
    if (r.status === 'sold' && r.winning_team_id) standing.set(r.winning_team_id, (standing.get(r.winning_team_id) ?? 0) + Math.max(0, r.final_price ?? 0));
  }
  const teams: ReplayTeam[] = input.teams.map(t => ({
    id: t.id,
    name: t.name,
    slug: t.slug ?? t.id,
    logo_url: t.logo_url ?? null,
    primary_color: t.primary_color || '#10b981',
    secondary_color: t.secondary_color || '#064e3b',
    allocated_tokens: t.allocated_tokens ?? null,
    base_spent: Math.max(0, (t.spent_tokens ?? 0) - (standing.get(t.id) ?? 0)),
  }));

  const catalogueIds = new Set(rows.keys());
  const members: ReplayMember[] = (input.members ?? [])
    .filter(m => !catalogueIds.has(m.player_id))
    .map(m => {
      const at = ms(m.assigned_at);
      return {
        team_id: m.team_id,
        player_id: m.player_id,
        assignment_type: m.assignment_type ?? 'pre_registered',
        acquisition_price: Math.max(0, m.acquisition_price ?? 0),
        t: at == null || at <= origin ? null : Math.round(at - origin),
      };
    });

  // Players: everyone the timeline mentions (catalogue, bids, squads).
  const wanted = new Set<string>([...catalogueIds, ...drafts.map(d => d.player_id), ...members.map(m => m.player_id)]);
  const players: ReplayPlayer[] = input.players
    .filter(p => wanted.has(p.id))
    .map(p => ({
      id: p.id,
      full_name: p.full_name,
      nickname: p.nickname ?? null,
      photo_url: p.photo_url ?? null,
      position: p.position ?? 'ALL_ROUNDER',
      player_number: p.player_number ?? null,
    }));

  return {
    version: REPLAY_VERSION,
    tournament: { id: input.tournament.id, name: input.tournament.name, slug: input.tournament.slug, logo_url: input.tournament.logo_url ?? null },
    settings: { timer_seconds: timerSeconds, bid_reset_seconds: resetSeconds, auto_sell: autoSell, auto_draw: autoDraw },
    auction: { id: a?.id ?? null, status: a?.status ?? 'pending', finished },
    origin: new Date(origin).toISOString(),
    duration: Math.max(0, Math.round(endAt - origin)),
    teams,
    players,
    catalogue: input.auctionPlayers.map((r, i) => ({
      player_id: r.player_id,
      order_index: r.order_index ?? i,
      starting_bid: r.starting_bid ?? 0,
      status: r.status,
    })),
    members,
    lots,
    events,
    rules: REPLAY_RULES,
  };
}

function findLastIndex<T>(list: T[], pred: (x: T) => boolean): number {
  for (let i = list.length - 1; i >= 0; i--) if (pred(list[i])) return i;
  return -1;
}

/* ------------------------------------------------------------------ state */

export interface ReplayRow {
  status: 'upcoming' | 'in_ring' | 'sold' | 'unsold';
  final_price: number | null;
  winning_team_id: string | null;
  allocation: 'random' | null;
  /** When it was sold / went unsold / was placed (ms on the timeline). */
  at: number | null;
}

export interface ReplayRing {
  lot: number;
  player_id: string;
  starting_bid: number;
  current_bid: number;
  leader: string | null;
  bid_count: number;
  /** When the bid clock last (re)started: the nomination, then each bid (ms on the timeline). */
  clock_t: number;
}

export interface ReplayPick {
  player_id: string;
  team_id: string;
  t: number;
}

/** The auction at one moment of the timeline. Treat as immutable. */
export interface ReplayState {
  /** The time this state is for (ms). */
  t: number;
  /** Events applied: events[0 .. applied-1]. */
  applied: number;
  status: 'active' | 'completed';
  phase: 'auction' | 'randomiser' | 'done';
  ring: ReplayRing | null;
  rows: Readonly<Record<string, ReplayRow>>;
  spent: Readonly<Record<string, number>>;
  /** Bid events applied so far (the newest bids are `bidEvents(tl).slice(0, bidCount)`). */
  bidCount: number;
  picks: readonly ReplayPick[];
  /** Number of the lot in the ring, else of the last lot that started (null before the first). */
  lot: number | null;
}

/** The state before anything happened (t = 0, every catalogue row upcoming). */
export function initialReplayState(tl: ReplayTimeline): ReplayState {
  const rows: Record<string, ReplayRow> = {};
  for (const r of tl.catalogue) rows[r.player_id] = { status: 'upcoming', final_price: null, winning_team_id: null, allocation: null, at: null };
  const spent: Record<string, number> = {};
  for (const t of tl.teams) spent[t.id] = t.base_spent;
  return { t: 0, applied: 0, status: 'active', phase: 'auction', ring: null, rows, spent, bidCount: 0, picks: [], lot: null };
}

const EMPTY_ROW: ReplayRow = { status: 'upcoming', final_price: null, winning_team_id: null, allocation: null, at: null };

/** Apply one event (pure: returns a new state, `s` is untouched). */
export function applyReplayEvent(s: ReplayState, ev: ReplayEvent): ReplayState {
  const next: ReplayState = { ...s, applied: s.applied + 1, t: Math.max(s.t, ev.t) };
  const setRow = (id: string, patch: Partial<ReplayRow>) => {
    next.rows = { ...next.rows, [id]: { ...(next.rows[id] ?? EMPTY_ROW), ...patch } };
  };
  const addSpent = (team: string, amount: number) => {
    next.spent = { ...next.spent, [team]: Math.max(0, (next.spent[team] ?? 0) + amount) };
  };
  switch (ev.type) {
    case 'lot_start':
      next.ring = { lot: ev.lot, player_id: ev.player_id, starting_bid: ev.starting_bid, current_bid: ev.starting_bid, leader: null, bid_count: 0, clock_t: ev.t };
      next.lot = ev.lot;
      setRow(ev.player_id, { status: 'in_ring', final_price: null, winning_team_id: null, allocation: null });
      break;
    case 'bid':
      next.bidCount = s.bidCount + 1;
      if (next.ring && next.ring.player_id === ev.player_id) {
        next.ring = { ...next.ring, current_bid: ev.amount, leader: ev.team_id, bid_count: next.ring.bid_count + 1, clock_t: ev.t };
      }
      break;
    case 'sold':
      setRow(ev.player_id, { status: 'sold', final_price: ev.price, winning_team_id: ev.team_id, allocation: null, at: ev.t });
      addSpent(ev.team_id, ev.price);
      if (next.ring?.player_id === ev.player_id) next.ring = null;
      break;
    case 'unsold':
      setRow(ev.player_id, { status: 'unsold', final_price: null, winning_team_id: null, allocation: null, at: ev.t });
      if (next.ring?.player_id === ev.player_id) next.ring = null;
      break;
    case 'undo':
      setRow(ev.player_id, { status: 'unsold', final_price: null, winning_team_id: null, allocation: null, at: ev.t });
      addSpent(ev.team_id, -ev.price);
      break;
    case 'round_start':
      next.phase = 'randomiser';
      break;
    case 'random_pick':
      next.phase = 'randomiser';
      setRow(ev.player_id, { status: 'sold', final_price: 0, winning_team_id: ev.team_id, allocation: 'random', at: ev.t });
      next.picks = [...s.picks, { player_id: ev.player_id, team_id: ev.team_id, t: ev.t }];
      break;
    case 'end':
      next.status = 'completed';
      next.phase = 'done';
      next.ring = null;
      break;
  }
  return next;
}

/** Apply the events up to and including time t (forward only; a smaller t just moves `t`). */
export function advanceReplayState(tl: ReplayTimeline, s: ReplayState, t: number): ReplayState {
  let cur = s;
  const evs = tl.events;
  while (cur.applied < evs.length && evs[cur.applied].t <= t) cur = applyReplayEvent(cur, evs[cur.applied]);
  return cur.t === t ? cur : { ...cur, t: Math.max(cur.t, t) };
}

/** The state at time t, built from scratch (seeking). Same result as playing up to t. */
export function replayStateAt(tl: ReplayTimeline, t: number): ReplayState {
  const s = advanceReplayState(tl, initialReplayState(tl), t);
  return { ...s, t };
}

/** The bid events, oldest first (index i = the i-th bid; `state.bidCount` of them have happened). */
export function bidEvents(tl: ReplayTimeline): Extract<ReplayEvent, { type: 'bid' }>[] {
  return tl.events.filter((e): e is Extract<ReplayEvent, { type: 'bid' }> => e.type === 'bid');
}

/** The lot on screen at t: in the ring, else the last one that started (null before the first). */
export function lotAt(tl: ReplayTimeline, t: number): ReplayLot | null {
  let found: ReplayLot | null = null;
  for (const l of tl.lots) {
    if (l.start <= t) found = l;
    else break;
  }
  return found;
}

/** Seek target for a lot: just before it opens, so the nomination plays. */
export const LOT_SEEK_LEAD_MS = 800;
export function lotSeekTime(lot: ReplayLot): number {
  return Math.max(0, lot.start - LOT_SEEK_LEAD_MS);
}

/** Dead time the "skip the gaps" mode jumps over: [from, to) intervals with nothing to watch. */
export interface ReplayGap {
  from: number;
  to: number;
}

export const GAP_RULES = {
  /** Kept after a sale / unsold / pick / the end, so its ceremony plays. */
  keepAfterMs: 7000,
  /** Kept before the next thing happens. */
  keepBeforeMs: 1500,
  /** Shorter gaps are not worth a jump. */
  minGapMs: 1500,
};

/**
 * Intervals where the ring is empty and nothing happens (between lots, before the first one,
 * between randomiser picks), minus a ceremony's worth after each result and a beat before the
 * next event. A running lot is never skipped: a quiet clock is part of the show.
 */
export function replayGaps(tl: ReplayTimeline): ReplayGap[] {
  const gaps: ReplayGap[] = [];
  let ringOpen = false;
  let lastT = 0;
  let keep = 0;
  for (const ev of tl.events) {
    if (!ringOpen) {
      const from = lastT + keep;
      const to = ev.t - GAP_RULES.keepBeforeMs;
      if (to - from >= GAP_RULES.minGapMs) gaps.push({ from, to });
    }
    if (ev.type === 'lot_start') ringOpen = true;
    if (ev.type === 'sold' || ev.type === 'unsold') ringOpen = false;
    if (ev.type === 'end') ringOpen = false;
    lastT = ev.t;
    keep = ev.type === 'sold' || ev.type === 'unsold' || ev.type === 'random_pick' || ev.type === 'end' ? GAP_RULES.keepAfterMs : ev.type === 'undo' ? 1000 : 0;
  }
  return gaps;
}

/** If t is inside a gap, where to jump to (the gap's end); else null. */
export function gapSkipTarget(gaps: readonly ReplayGap[], t: number): number | null {
  for (const g of gaps) {
    if (t < g.from) return null;
    if (t < g.to) return g.to;
  }
  return null;
}

/**
 * The moment a replay link points at: `?t=<seconds>` (on the timeline) or `?lot=<n>` (just
 * before lot n opens). Clamped to the timeline; null when the link has neither (or junk).
 */
export function replayMomentFromSearch(tl: Pick<ReplayTimeline, 'lots' | 'duration'>, search: string): number | null {
  let q: URLSearchParams;
  try {
    q = new URLSearchParams(search);
  } catch {
    return null;
  }
  const lot = q.get('lot');
  if (lot != null && /^\d+$/.test(lot.trim())) {
    const l = tl.lots.find(x => x.n === Number(lot));
    if (l) return lotSeekTime(l);
  }
  const t = q.get('t');
  if (t != null && /^\d+(\.\d+)?$/.test(t.trim())) return Math.min(tl.duration, Math.max(0, Math.round(Number(t) * 1000)));
  return null;
}
