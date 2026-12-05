/**
 * Replay state -> LiveSnapshot: the same shape useLiveAuction reads from the data layer, so the
 * replay runs through the live pipeline unchanged (diffSnapshots -> events -> overlays, SFX, stage).
 *
 * Times: the timeline is in auction time (ms after `origin`). Screens compare timestamps with
 * stage time (stageNow(), ../live/stageClock: Date.now() on a live screen; held while the replay is
 * paused) for bid flashes, the bid clock and intensity, so every timestamp in the snapshot is mapped
 * to stage time by `toWall` (the replay clock's anchor: where the playhead is now, and its speed).
 */
import { bidEvents, type ReplayPick, type ReplayState, type ReplayTimeline } from '@/lib/auction/replay';
import { clockSeconds } from '@/lib/auction/clock';
import type {
  Auction,
  AuctionPlayer,
  Bid,
  Player,
  PlayerPosition,
  RandomiserRoundState,
  Team,
  TeamMember,
  Tournament,
  TournamentSettings,
} from '@/types/database.types';
import type { LiveSnapshot } from '../live/diff';

/** Bids kept in a snapshot (useLiveAuction loads 30). */
export const REPLAY_BID_LIMIT = 30;

/** Timeline lookups built once per timeline. */
export interface ReplayIndex {
  tl: ReplayTimeline;
  tournament: Tournament;
  settings: TournamentSettings;
  auctionId: string;
  origin: number;
  players: Map<string, Player>;
  bids: ReturnType<typeof bidEvents>;
  startingBid: Map<string, number>;
  orderIndex: Map<string, number>;
}

export function indexReplay(tl: ReplayTimeline, tournament: Tournament, settings: TournamentSettings): ReplayIndex {
  const stamp = tl.origin;
  const players = new Map<string, Player>();
  for (const p of tl.players) {
    players.set(p.id, {
      id: p.id,
      tournament_id: tournament.id,
      full_name: p.full_name,
      nickname: p.nickname,
      photo_url: p.photo_url,
      position: p.position as PlayerPosition,
      player_number: p.player_number,
      rating: 75,
      stats: {},
      notes: null,
      registration_status: 'auction_pool',
      created_at: stamp,
      updated_at: stamp,
    });
  }
  return {
    tl,
    tournament,
    settings,
    auctionId: tl.auction.id ?? `replay-${tournament.id}`,
    origin: Date.parse(tl.origin),
    players,
    bids: bidEvents(tl),
    startingBid: new Map(tl.catalogue.map(r => [r.player_id, r.starting_bid])),
    orderIndex: new Map(tl.catalogue.map(r => [r.player_id, r.order_index])),
  };
}

/** Wall time (epoch ms) for a timeline time. */
export type ToWall = (t: number) => number;

const iso = (ms: number) => new Date(Math.round(ms)).toISOString();

/** When the bid clock in the ring runs out, in timeline ms (null with nothing in the ring). */
export function clockEndT(ix: ReplayIndex, s: ReplayState): number | null {
  if (!s.ring || s.status !== 'active') return null;
  const secs = clockSeconds({ timer_seconds: ix.tl.settings.timer_seconds, bid_reset_seconds: ix.tl.settings.bid_reset_seconds, bid_count: s.ring.bid_count });
  return s.ring.clock_t + secs * 1000;
}

function randomiserState(ix: ReplayIndex, picks: readonly ReplayPick[], toWall: ToWall, startedAt: number): RandomiserRoundState {
  const order: string[] = [];
  for (const p of picks) if (!order.includes(p.team_id)) order.push(p.team_id);
  for (const t of ix.tl.teams) if (!order.includes(t.id)) order.push(t.id);
  return {
    kind: 'randomiser',
    order,
    turn: order.length ? picks.length % order.length : 0,
    round: order.length ? Math.floor(picks.length / order.length) + 1 : 1,
    picks: picks.map((p, i) => ({ seq: i + 1, player_id: p.player_id, team_id: p.team_id, at: iso(toWall(p.t)), by: 'admin' })),
    done: false,
    started_at: iso(toWall(startedAt)),
  };
}

/** The live snapshot at replay state `s`, timestamps in wall time. */
export function replaySnapshot(ix: ReplayIndex, s: ReplayState, toWall: ToWall): LiveSnapshot {
  const { tl, tournament } = ix;
  const tid = tournament.id;
  const originIso = iso(toWall(0));

  // Squads: players outside the catalogue (from their join time), then the sales so far.
  const members = new Map<string, TeamMember[]>();
  const add = (m: TeamMember) => {
    const list = members.get(m.team_id) ?? [];
    list.push(m);
    members.set(m.team_id, list);
  };
  for (const m of tl.members) {
    if (m.t != null && m.t > s.t) continue;
    add({
      id: `rm-${m.player_id}`,
      tournament_id: tid,
      team_id: m.team_id,
      player_id: m.player_id,
      assignment_type: m.assignment_type as TeamMember['assignment_type'],
      acquisition_price: m.acquisition_price,
      jersey_number: null,
      assigned_at: iso(toWall(m.t ?? 0)),
      player: ix.players.get(m.player_id),
    });
  }
  const soldRows = Object.entries(s.rows)
    .filter(([, r]) => r.status === 'sold' && r.winning_team_id)
    .sort((x, y) => (x[1].at ?? 0) - (y[1].at ?? 0));
  for (const [pid, r] of soldRows) {
    add({
      id: `rm-${pid}`,
      tournament_id: tid,
      team_id: r.winning_team_id!,
      player_id: pid,
      assignment_type: 'auction_acquired',
      acquisition_price: r.final_price ?? 0,
      jersey_number: ix.players.get(pid)?.player_number ?? null,
      assigned_at: iso(toWall(r.at ?? s.t)),
      player: ix.players.get(pid),
    });
  }

  const stamp = iso(toWall(s.t));
  const teams: Team[] = tl.teams.map(t => ({
    id: t.id,
    tournament_id: tid,
    name: t.name,
    slug: t.slug,
    logo_url: t.logo_url,
    primary_color: t.primary_color,
    secondary_color: t.secondary_color,
    captain_user_id: null,
    status: 'active',
    created_at: originIso,
    updated_at: stamp,
    wallet: {
      id: `rw-${t.id}`,
      tournament_id: tid,
      team_id: t.id,
      allocated_tokens: t.allocated_tokens ?? ix.settings.token_budget_per_team,
      spent_tokens: s.spent[t.id] ?? 0,
      updated_at: stamp,
    },
    members: members.get(t.id) ?? [],
  }));
  const teamById = new Map(teams.map(t => [t.id, t]));

  const auctionPlayers: AuctionPlayer[] = tl.catalogue.map(c => {
    const r = s.rows[c.player_id];
    return {
      id: `rap-${c.player_id}`,
      tournament_id: tid,
      player_id: c.player_id,
      order_index: c.order_index,
      status: r?.status ?? 'upcoming',
      starting_bid: c.starting_bid,
      final_price: r?.final_price ?? null,
      winning_team_id: r?.winning_team_id ?? null,
      auctioned_at: r?.at != null ? iso(toWall(r.at)) : null,
      allocation: r?.allocation ?? null,
      player: ix.players.get(c.player_id),
    };
  });

  // Newest first, like getBids.
  const bids: Bid[] = [];
  for (let i = s.bidCount - 1; i >= 0 && bids.length < REPLAY_BID_LIMIT; i--) {
    const b = ix.bids[i];
    bids.push({
      id: `rb-${i}`,
      tournament_id: tid,
      auction_id: ix.auctionId,
      player_id: b.player_id,
      team_id: b.team_id,
      captain_user_id: null,
      amount: b.amount,
      created_at: iso(toWall(b.t)),
      team: teamById.get(b.team_id),
    });
  }

  const ring = s.ring;
  const endT = clockEndT(ix, s);
  const secs = ring ? clockSeconds({ timer_seconds: tl.settings.timer_seconds, bid_reset_seconds: tl.settings.bid_reset_seconds, bid_count: ring.bid_count }) : 0;
  // timer_started_at is placed so that clockEndsAt() lands on the wall time the clock runs out at
  // this speed (the mapping is not 1:1 at 2x / 4x).
  const timerStartedAt = endT != null ? iso(toWall(endT) - secs * 1000) : null;
  const firstPick = s.picks[0]?.t ?? s.t;
  const auction: Auction = {
    id: ix.auctionId,
    tournament_id: tid,
    status: s.status,
    current_player_id: ring?.player_id ?? null,
    current_bid: ring?.current_bid ?? 0,
    current_bidder_team_id: ring?.leader ?? null,
    bid_count: ring?.bid_count ?? 0,
    timer_seconds: tl.settings.timer_seconds,
    bid_reset_seconds: tl.settings.bid_reset_seconds,
    auto_sell: tl.settings.auto_sell,
    auto_draw: tl.settings.auto_draw,
    phase: s.phase,
    phase_state: s.phase === 'randomiser' ? randomiserState(ix, s.picks, toWall, Math.max(0, firstPick - 3000)) : null,
    timer_started_at: timerStartedAt,
    started_at: originIso,
    ended_at: s.status === 'completed' ? stamp : null,
    updated_at: stamp,
    current_player: ring ? ix.players.get(ring.player_id) : undefined,
    current_bidder_team: ring?.leader ? teamById.get(ring.leader) : undefined,
  };

  return { tournament, settings: ix.settings, auction, auctionPlayers, teams, bids };
}
