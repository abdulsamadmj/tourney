/**
 * StoryEngine: session-wide facts and storylines for the commentator (pure: no React, no
 * `Date.now()`, time passed in). docs/design/MALAYALAM_COMMENTARY.md section 2.1.
 *
 * Fed with live snapshots and the auction events (`observe`, idempotent by `seq`), it keeps the
 * story of the whole auction (who still needs a keeper, who is burning their purse, which two
 * teams keep fighting, the bargain of the day, the college reunion) and raises **talking points**:
 * a storyline, the teams / player it is about, a priority, a time to live and the moments it may
 * be said in. The director spends a point when it says it (`spend`), which starts the point's
 * cooldown; a line that was never heard gives it back (`release`).
 *
 * Facts only from data: positions, purses, bids, organisations (the part of `player.notes` before
 * " · "). No ratings, no statistics spoken.
 */
import type { AuctionPlayer, PlayerPosition, Team, TournamentSettings } from '@/types/database.types';
import type { AuctionEvent } from '@/features/auction/live/types';
import { bidRules, maxAffordableBid } from '@/features/auction/live/bidRules';
import { isPosition, orgOf } from './roster';

export type Storyline =
  | 'need'
  | 'purse'
  | 'rivalry'
  | 'streak'
  | 'bargain'
  | 'overpay'
  | 'reunion'
  | 'first'
  | 'record'
  | 'progress'
  | 'silent'
  | 'randomiser';

/** When a point may be said: at the nomination, in a gap during the bidding, on the sold line, between lots. */
export type StoryMoment = 'nomination' | 'bidding' | 'sold' | 'between';

export interface TalkingPoint {
  /** Unique per occurrence. */
  id: string;
  /** Cooldown key (same key: same story, e.g. `need:GK:team-1`). */
  key: string;
  storyline: Storyline;
  /**
   * Sub-kind: need · needMany · needBidder · top · spent · squeeze · rich · rivalry · win · lose ·
   * bargain · overpay · reunion · position · team · threshold · record · halfway · lastFive · last · silent.
   */
  variant: string;
  /** Higher is more worth saying (1..10). */
  priority: number;
  moments: readonly StoryMoment[];
  /** Lot ordinal it was raised in (1-based). */
  lot: number;
  at: number;
  expiresAt: number;
  /** Team ids, the subject first (rivalry: both). */
  teams: string[];
  playerId?: string | null;
  position?: PlayerPosition | null;
  /** Organisation as written (reunion). */
  org?: string | null;
  /** first / threshold: the round price reached. */
  threshold?: number;
}

/** What the engine reads from `LiveAuctionState` (a structural subset, so tests can build it). */
export interface StorySnapshot {
  settings: Pick<TournamentSettings, 'bid_increment' | 'min_starting_bid' | 'max_squad_size' | 'min_squad_size' | 'min_player_acquisition_price' | 'token_budget_per_team'> | null;
  teams: readonly Team[];
  auctionPlayers: readonly AuctionPlayer[];
  /** Still to be nominated (excludes the player in the ring). */
  upcoming?: readonly AuctionPlayer[];
}

export interface TeamFacts {
  id: string;
  name: string;
  members: number;
  slotsLeft: number;
  walletLeft: number;
  allocated: number;
  /** spent / allocated, 0..1. */
  spentShare: number;
  maxBid: number;
  positions: Record<PlayerPosition, number>;
  /** Organisation → members from it. */
  orgs: Record<string, number>;
  /** Players bought at auction (not randomised, not pre-registered). */
  bought: number;
}

export interface StoryFacts {
  teams: Record<string, TeamFacts>;
  soldCount: number;
  unsoldCount: number;
  randomisedCount: number;
  /** Auction pool size (rows not placed by the randomiser). */
  poolSize: number;
  /** Players still to be nominated. */
  remaining: number;
  record: number | null;
  /** Sold prices per position so far (for bargain / overpay). */
  pricesByPosition: Partial<Record<PlayerPosition, number[]>>;
  /** Current lot ordinal (1-based, 0 before the first nomination). */
  lot: number;
}

export interface StoryConfig {
  /** TTL by moment group (ms). */
  ttl: { nomination: number; bidding: number; sold: number };
  /** Bargain under this share of the position's average, overpay over `overpayShare`. */
  bargainShare: number;
  overpayShare: number;
  /** Sales of a position needed before its average means anything. */
  averageMinSamples: number;
  /** Record talk needs this many earlier sales (same rule as the tracker). */
  recordMinSold: number;
  /** Round prices for "first player to reach…". */
  thresholds: readonly number[];
  /** A team that has not bid for this many lots with bids is "silent". */
  silentLots: number;
  /** "Most of the purse spent": spent share at or above this with at least `spentMinSlots` places left. */
  spentShare: number;
  spentMinSlots: number;
  /** "Plenty left": in the last `richRemainingShare` of the pool, wallet at or above this share of the budget. */
  richWalletShare: number;
  richRemainingShare: number;
  /** Need talk starts once this many lots have sold per team on average (early on every team lacks everything). */
  needMinSoldPerTeam: number;
  /** Cooldowns in lots by storyline (Infinity: once per session per key). */
  cooldownLots: Record<Storyline, number>;
}

export const STORY_DEFAULTS: StoryConfig = {
  ttl: { nomination: 15000, bidding: 12000, sold: 30000 },
  bargainShare: 0.6,
  overpayShare: 2,
  averageMinSamples: 3,
  recordMinSold: 3,
  thresholds: [100, 200, 500, 1000],
  silentLots: 5,
  spentShare: 0.7,
  spentMinSlots: 2,
  richWalletShare: 0.5,
  richRemainingShare: 1 / 3,
  needMinSoldPerTeam: 1,
  cooldownLots: {
    need: 3,
    purse: Infinity,
    rivalry: 2,
    streak: 6,
    bargain: 2,
    overpay: 2,
    reunion: 3,
    first: Infinity,
    record: 0,
    progress: Infinity,
    silent: 6,
    randomiser: Infinity,
  },
};

const emptyPositions = (): Record<PlayerPosition, number> => ({ GK: 0, DEF: 0, MID: 0, FWD: 0, ALL_ROUNDER: 0 });
const FIELD_POSITIONS: readonly PlayerPosition[] = ['GK', 'DEF', 'MID', 'FWD'];

interface LotRecord {
  lot: number;
  playerId: string;
  position: PlayerPosition | null;
  org: string | null;
  /** Bidding team ids in order. */
  bids: string[];
  ended: boolean;
}

/** Facts from a snapshot (pure). */
export function storyFacts(snap: StorySnapshot, lot = 0): StoryFacts {
  const rules = bidRules((snap.settings as TournamentSettings | null) ?? null);
  const budget = snap.settings?.token_budget_per_team ?? 0;
  const teams: Record<string, TeamFacts> = {};
  const boughtBy: Record<string, number> = {};
  const pricesByPosition: Partial<Record<PlayerPosition, number[]>> = {};
  let soldCount = 0;
  let unsoldCount = 0;
  let randomisedCount = 0;
  let record: number | null = null;
  const sold = snap.auctionPlayers
    .filter(r => r.status === 'sold' && r.allocation !== 'random')
    .sort((a, b) => (Date.parse(a.auctioned_at ?? '') || 0) - (Date.parse(b.auctioned_at ?? '') || 0));
  for (const r of snap.auctionPlayers) {
    if (r.status === 'sold' && r.allocation === 'random') randomisedCount++;
    else if (r.status === 'unsold' || r.status === 'passed') unsoldCount++;
  }
  for (const r of sold) {
    soldCount++;
    if (r.winning_team_id) boughtBy[r.winning_team_id] = (boughtBy[r.winning_team_id] ?? 0) + 1;
    if (r.final_price != null) {
      record = Math.max(record ?? 0, r.final_price);
      const pos = r.player?.position;
      if (isPosition(pos)) (pricesByPosition[pos] ??= []).push(r.final_price);
    }
  }
  for (const t of snap.teams) {
    const members = t.members ?? [];
    const allocated = t.wallet?.allocated_tokens ?? budget;
    const left = t.wallet ? t.wallet.allocated_tokens - t.wallet.spent_tokens : budget;
    const positions = emptyPositions();
    const orgs: Record<string, number> = {};
    for (const m of members) {
      const pos = m.player?.position;
      if (isPosition(pos)) positions[pos]++;
      const org = orgOf(m.player?.notes);
      if (org) orgs[org] = (orgs[org] ?? 0) + 1;
    }
    teams[t.id] = {
      id: t.id,
      name: t.name,
      members: members.length,
      slotsLeft: Math.max(0, rules.maxSquad - members.length),
      walletLeft: left,
      allocated,
      spentShare: allocated > 0 ? Math.max(0, Math.min(1, 1 - left / allocated)) : 0,
      maxBid: maxAffordableBid(left, members.length, rules),
      positions,
      orgs,
      bought: boughtBy[t.id] ?? 0,
    };
  }
  const pool = snap.auctionPlayers.filter(r => r.allocation !== 'random').length;
  const remaining = snap.upcoming ? snap.upcoming.length : snap.auctionPlayers.filter(r => r.status === 'upcoming').length;
  return { teams, soldCount, unsoldCount, randomisedCount, poolSize: pool, remaining, record, pricesByPosition, lot };
}

const avg = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

export class StoryEngine {
  readonly cfg: StoryConfig;
  private lastSeq = 0;
  private lotNo = 0;
  private lots: LotRecord[] = [];
  private live: TalkingPoint[] = [];
  /** key → lot it was last spent in. */
  private spentKeys = new Map<string, number>();
  private spentPoints = new Map<string, { point: TalkingPoint; prevLot: number | undefined }>();
  private serial = 0;
  /** Sale winners in order (streaks). */
  private winners: string[] = [];
  /** Duel lots per sorted pair key. */
  private duels = new Map<string, number>();
  /** Consecutive duel lots lost per team. */
  private duelLosses = new Map<string, number>();
  /** Lot ordinal of each team's last bid. */
  private lastBidLot = new Map<string, number>();
  /** Lot ordinals that had at least one bid. */
  private lotsWithBids: number[] = [];
  private maxSold = 0;
  private richest: string | null = null;
  private halfwayDone = false;
  private factsCache: StoryFacts | null = null;
  private snap: StorySnapshot | null = null;

  constructor(config: Partial<StoryConfig> = {}) {
    this.cfg = { ...STORY_DEFAULTS, ...config, cooldownLots: { ...STORY_DEFAULTS.cooldownLots, ...(config.cooldownLots ?? {}) } };
  }

  /** Facts as of the last snapshot. */
  get facts(): StoryFacts {
    if (!this.factsCache) this.factsCache = this.snap ? storyFacts(this.snap, this.lotNo) : storyFacts({ settings: null, teams: [], auctionPlayers: [] }, this.lotNo);
    return this.factsCache;
  }

  /** Current lot ordinal (1-based; 0 before the first nomination). */
  get lot(): number {
    return this.lotNo;
  }

  /** Mid-auction mount: forget the event watermark (a new live instance restarts at seq 1). */
  resetSeq(seq = 0) {
    this.lastSeq = seq;
  }

  /**
   * Take a snapshot and the events since the last call (idempotent by `seq`). Returns the talking
   * points raised by these events. The snapshot should be the one the events were diffed from
   * (after them): a sold row is already in `auctionPlayers`, the new member already in the team.
   */
  observe(snap: StorySnapshot, events: readonly AuctionEvent[], now: number): TalkingPoint[] {
    this.snap = snap;
    this.factsCache = null;
    const fresh = events.filter(e => e.seq > this.lastSeq).sort((a, b) => a.seq - b.seq);
    const raised: TalkingPoint[] = [];
    for (const e of fresh) {
      this.lastSeq = Math.max(this.lastSeq, e.seq);
      switch (e.type) {
        case 'nominated':
          raised.push(...this.onNominated(e.player.id, e.player.position, e.player.notes, now));
          break;
        case 'bid':
          raised.push(...this.onBid(e.bid.player_id, e.bid.team_id ?? e.team?.id ?? '', now));
          break;
        case 'sold':
          raised.push(...this.onSold(e.player.id, e.player.position, e.player.notes, e.team?.id ?? null, e.price, now));
          break;
        case 'unsold':
          raised.push(...this.onUnsold(now));
          break;
        default:
          break;
      }
    }
    this.prune(now);
    return raised;
  }

  /** Live points for a moment (not expired, not spent, not cooling down), best first. */
  points(now: number, moment?: StoryMoment): TalkingPoint[] {
    return this.live
      .filter(p => now <= p.expiresAt && (!moment || p.moments.includes(moment)) && this.coolOk(p.key, p.storyline))
      .sort((a, b) => b.priority - a.priority || b.at - a.at);
  }

  /** The director said this point: remove it and start its cooldown. */
  spend(id: string, now: number) {
    const i = this.live.findIndex(p => p.id === id);
    if (i < 0) return;
    const [p] = this.live.splice(i, 1);
    this.spentPoints.set(id, { point: p, prevLot: this.spentKeys.get(p.key) });
    if (this.spentPoints.size > 200) this.spentPoints.delete(this.spentPoints.keys().next().value as string);
    this.spentKeys.set(p.key, this.lotNo);
    void now;
  }

  /** The line carrying this point was never heard: give it back (if still fresh). */
  release(id: string, now: number) {
    const s = this.spentPoints.get(id);
    if (!s) return;
    this.spentPoints.delete(id);
    if (s.prevLot == null) this.spentKeys.delete(s.point.key);
    else this.spentKeys.set(s.point.key, s.prevLot);
    if (now <= s.point.expiresAt) this.live.push(s.point);
  }

  /* -------------------------------------------------------------- events */

  private onNominated(playerId: string, position: unknown, notes: string | null | undefined, now: number): TalkingPoint[] {
    this.closeLot();
    this.lotNo++;
    const pos = isPosition(position) ? position : null;
    const org = orgOf(notes);
    this.lots.push({ lot: this.lotNo, playerId, position: pos, org, bids: [], ended: false });
    if (this.lots.length > 400) this.lots.splice(0, this.lots.length - 400);
    // A new lot ends the points tied to the last one's ring (nomination / bidding talk).
    this.live = this.live.filter(p => p.moments.includes('sold') || p.moments.includes('between') && !p.moments.includes('bidding'));
    const f = this.facts;
    const out: Array<TalkingPoint | null> = [];
    const ttl = this.cfg.ttl.nomination;

    // Progress through the pool.
    const remaining = this.snap?.upcoming ? this.snap.upcoming.filter(r => r.player_id !== playerId).length : f.remaining;
    if (f.poolSize >= 2 && remaining === 0) out.push(this.raise('progress', 'last', 9, ['nomination'], ttl, now, { key: 'progress:last' }));
    else if (f.poolSize >= 10 && remaining === 4) out.push(this.raise('progress', 'lastFive', 7, ['nomination'], ttl, now, { key: 'progress:lastFive' }));
    else if (f.poolSize >= 10 && !this.halfwayDone && remaining <= Math.floor(f.poolSize / 2)) {
      this.halfwayDone = true;
      out.push(this.raise('progress', 'halfway', 6, ['nomination'], ttl, now, { key: 'progress:halfway' }));
    }

    // Position need: which teams still have nobody in this position.
    const teamCount = Object.keys(f.teams).length;
    if (pos && FIELD_POSITIONS.includes(pos) && teamCount && f.soldCount >= teamCount * this.cfg.needMinSoldPerTeam) {
      const open = Object.values(f.teams).filter(t => t.slotsLeft > 0);
      const lacking = open.filter(t => t.positions[pos] === 0);
      if (lacking.length >= 1 && lacking.length <= 2) {
        for (const t of lacking)
          out.push(this.raise('need', 'need', 6, ['nomination', 'bidding'], this.cfg.ttl.sold, now, { key: `need:${pos}:${t.id}`, teams: [t.id], position: pos, playerId }));
      } else if (lacking.length >= 3 && lacking.length < open.length) {
        out.push(this.raise('need', 'needMany', 4, ['nomination', 'bidding'], this.cfg.ttl.sold, now, { key: `needMany:${pos}`, teams: lacking.map(t => t.id), position: pos, playerId }));
      }
    }

    // Plenty of purse left late in the auction.
    if (f.poolSize >= 6 && remaining <= Math.floor(f.poolSize * this.cfg.richRemainingShare)) {
      const budget = this.snap?.settings?.token_budget_per_team ?? 0;
      const rich = Object.values(f.teams)
        .filter(t => t.slotsLeft >= 2 && t.walletLeft >= this.cfg.richWalletShare * (t.allocated || budget))
        .sort((a, b) => b.walletLeft - a.walletLeft)[0];
      if (rich) out.push(this.raise('purse', 'rich', 4, ['nomination', 'between'], ttl, now, { key: `purse:rich:${rich.id}`, teams: [rich.id] }));
    }
    return out.filter((p): p is TalkingPoint => p != null);
  }

  private onBid(playerId: string, teamId: string, now: number): TalkingPoint[] {
    if (!teamId) return [];
    let lot = this.current();
    if (!lot || lot.ended || lot.playerId !== playerId) {
      // Missed the nomination (mid-lot mount): follow this lot now.
      this.closeLot();
      this.lotNo++;
      const row = this.snap?.auctionPlayers.find(r => r.player_id === playerId);
      const pos = isPosition(row?.player?.position) ? row!.player!.position : null;
      lot = { lot: this.lotNo, playerId, position: pos, org: orgOf(row?.player?.notes), bids: [], ended: false };
      this.lots.push(lot);
    }
    lot.bids.push(teamId);
    this.lastBidLot.set(teamId, lot.lot);
    if (this.lotsWithBids[this.lotsWithBids.length - 1] !== lot.lot) this.lotsWithBids.push(lot.lot);
    const out: Array<TalkingPoint | null> = [];
    const f = this.facts;
    const ttl = this.cfg.ttl.bidding;
    // Rivalry: the same two teams trading bids again, after a duel on an earlier lot.
    const b = lot.bids;
    const n = b.length;
    if (n >= 3 && b[n - 1] === b[n - 3] && b[n - 1] !== b[n - 2]) {
      const pair = [b[n - 1], b[n - 2]].sort().join('|');
      if ((this.duels.get(pair) ?? 0) >= 1)
        out.push(this.raise('rivalry', 'rivalry', 8, ['bidding', 'between'], this.cfg.ttl.sold, now, { key: `rivalry:${pair}`, teams: [b[n - 1], b[n - 2]] }));
    }
    // The bidder has nobody in this position.
    const pos = lot.position;
    const t = f.teams[teamId];
    const teamCount = Object.keys(f.teams).length;
    if (pos && FIELD_POSITIONS.includes(pos) && t && t.positions[pos] === 0 && f.soldCount >= teamCount * this.cfg.needMinSoldPerTeam)
      out.push(this.raise('need', 'needBidder', 5, ['bidding'], ttl, now, { key: `needBidder:${pos}:${teamId}`, teams: [teamId], position: pos, playerId }));
    return out.filter((p): p is TalkingPoint => p != null);
  }

  private onSold(playerId: string, position: unknown, notes: string | null | undefined, winnerId: string | null, price: number, now: number): TalkingPoint[] {
    const lot = this.current();
    const pos = isPosition(position) ? position : lot?.position ?? null;
    const org = orgOf(notes) ?? lot?.org ?? null;
    const f = this.facts;
    const out: Array<TalkingPoint | null> = [];
    const ttl = this.cfg.ttl.sold;
    const M: StoryMoment[] = ['sold', 'between'];
    // Sales before this one (the snapshot already has this sale).
    const soldBefore = Math.max(0, f.soldCount - 1);
    const pricesBefore = [...(pos ? f.pricesByPosition[pos] ?? [] : [])];
    const ix = pricesBefore.lastIndexOf(price);
    if (ix >= 0) pricesBefore.splice(ix, 1);
    const recordBefore = this.maxSold;

    if (winnerId) {
      // Record of the session.
      if (soldBefore >= this.cfg.recordMinSold && price > recordBefore)
        out.push(this.raise('record', 'record', 9, M, ttl, now, { key: 'record', teams: [winnerId], playerId }));
      // First to a round price.
      const minStart = this.snap?.settings?.min_starting_bid ?? 0;
      const crossed = this.cfg.thresholds.filter(T => T > minStart && price >= T && recordBefore < T);
      if (crossed.length && soldBefore >= 1) {
        const T = crossed[crossed.length - 1];
        out.push(this.raise('first', 'threshold', 7, M, ttl, now, { key: `first:threshold:${T}`, teams: [winnerId], playerId, threshold: T }));
      }
      // First of a position, a team's first signing.
      if (pos && soldBefore >= 1 && pricesBefore.length === 0)
        out.push(this.raise('first', 'position', 6, M, ttl, now, { key: `first:position:${pos}`, teams: [winnerId], playerId, position: pos }));
      const team = f.teams[winnerId];
      if (team && team.bought === 1 && soldBefore >= 1) out.push(this.raise('first', 'team', 4, M, ttl, now, { key: `first:team:${winnerId}`, teams: [winnerId] }));
      // Streak: three sales in a row to one team.
      this.winners.push(winnerId);
      const w = this.winners;
      let run = 0;
      for (let i = w.length - 1; i >= 0 && w[i] === winnerId; i--) run++;
      if (run === 3) out.push(this.raise('streak', 'win', 8, M, ttl, now, { key: `streak:win:${winnerId}`, teams: [winnerId] }));
      // Bargain / overpay against this position's average so far.
      if (pos && pricesBefore.length >= this.cfg.averageMinSamples) {
        const a = avg(pricesBefore);
        if (price <= this.cfg.bargainShare * a) out.push(this.raise('bargain', 'bargain', 7, M, ttl, now, { key: 'bargain', teams: [winnerId], playerId, position: pos }));
        else if (price >= this.cfg.overpayShare * a) out.push(this.raise('overpay', 'overpay', 7, M, ttl, now, { key: 'overpay', teams: [winnerId], playerId, position: pos }));
      }
      // Reunion: teammates from the same organisation already in the winning team.
      if (org && team) {
        const same = (team.orgs[org] ?? 0) - (this.isMember(winnerId, playerId) ? 1 : 0);
        if (same >= 1) out.push(this.raise('reunion', 'reunion', 7, M, ttl, now, { key: `reunion:${winnerId}:${org}`, teams: [winnerId], playerId, org }));
      }
      // Purse: most of it spent, squeezed to base-price buys, a new richest team.
      if (team) {
        const minPrice = bidRules((this.snap?.settings as TournamentSettings | null) ?? null).minPrice;
        if (team.slotsLeft >= 1 && team.maxBid > 0 && team.maxBid <= minPrice)
          out.push(this.raise('purse', 'squeeze', 6, M, ttl, now, { key: `purse:squeeze:${winnerId}`, teams: [winnerId] }));
        else if (team.spentShare >= this.cfg.spentShare && team.slotsLeft >= this.cfg.spentMinSlots)
          out.push(this.raise('purse', 'spent', 5, M, ttl, now, { key: `purse:spent:${winnerId}`, teams: [winnerId] }));
      }
      this.maxSold = Math.max(this.maxSold, price);
    }
    // The duel that decided the lot (rivalry facts, runner-up streaks).
    if (lot && !lot.ended) {
      const b = lot.bids;
      const n = b.length;
      if (n >= 4 && b[n - 1] !== b[n - 2] && b[n - 1] === b[n - 3] && b[n - 2] === b[n - 4]) {
        const pair = [b[n - 1], b[n - 2]].sort().join('|');
        this.duels.set(pair, (this.duels.get(pair) ?? 0) + 1);
        const loser = b[n - 1] === winnerId ? b[n - 2] : b[n - 1];
        const losses = (this.duelLosses.get(loser) ?? 0) + 1;
        this.duelLosses.set(loser, losses);
        if (losses === 3) out.push(this.raise('streak', 'lose', 8, ['between'], ttl, now, { key: `streak:lose:${loser}`, teams: [loser] }));
      }
      if (winnerId) this.duelLosses.set(winnerId, 0);
      lot.ended = true;
    }
    out.push(...this.purseTop(now));
    out.push(...this.silent(now));
    return out.filter((p): p is TalkingPoint => p != null);
  }

  private onUnsold(now: number): TalkingPoint[] {
    const lot = this.current();
    if (lot) lot.ended = true;
    return this.silent(now).filter((p): p is TalkingPoint => p != null);
  }

  /* -------------------------------------------------------------- helpers */

  private purseTop(now: number): Array<TalkingPoint | null> {
    const f = this.facts;
    const teams = Object.values(f.teams).filter(t => t.slotsLeft > 0);
    const teamCount = Object.keys(f.teams).length;
    if (teams.length < 2 || f.soldCount < Math.ceil(teamCount / 2)) return [];
    const sorted = [...teams].sort((a, b) => b.walletLeft - a.walletLeft);
    const inc = this.snap?.settings?.bid_increment || 10;
    const top = sorted[0];
    if (top.walletLeft - sorted[1].walletLeft < inc) return [];
    const changed = this.richest != null && this.richest !== top.id;
    this.richest = top.id;
    if (!changed) return [];
    return [this.raise('purse', 'top', 3, ['between'], this.cfg.ttl.sold, now, { key: 'purse:top', teams: [top.id] })];
  }

  private silent(now: number): Array<TalkingPoint | null> {
    const f = this.facts;
    const minPrice = this.snap?.settings?.min_starting_bid ?? 0;
    const out: Array<TalkingPoint | null> = [];
    if (this.lotsWithBids.length < this.cfg.silentLots) return out;
    for (const t of Object.values(f.teams)) {
      if (t.slotsLeft <= 0 || t.walletLeft < minPrice) continue;
      const last = this.lastBidLot.get(t.id) ?? 0;
      const since = this.lotsWithBids.filter(l => l > last).length;
      if (since >= this.cfg.silentLots) out.push(this.raise('silent', 'silent', 4, ['between'], this.cfg.ttl.sold, now, { key: `silent:${t.id}`, teams: [t.id] }));
    }
    return out;
  }

  private isMember(teamId: string, playerId: string): boolean {
    const t = this.snap?.teams.find(x => x.id === teamId);
    return !!t?.members?.some(m => m.player_id === playerId);
  }

  private current(): LotRecord | undefined {
    return this.lots[this.lots.length - 1];
  }

  private closeLot() {
    const lot = this.current();
    if (lot) lot.ended = true;
  }

  private coolOk(key: string, storyline: Storyline): boolean {
    const spentLot = this.spentKeys.get(key);
    if (spentLot == null) return true;
    const cd = this.cfg.cooldownLots[storyline];
    return Number.isFinite(cd) && this.lotNo - spentLot > cd;
  }

  /** Raise a point (null when its key is cooling down; replaces a live point with the same key). */
  private raise(
    storyline: Storyline,
    variant: string,
    priority: number,
    moments: StoryMoment[],
    ttl: number,
    now: number,
    o: { key: string; teams?: string[]; playerId?: string | null; position?: PlayerPosition | null; org?: string | null; threshold?: number }
  ): TalkingPoint | null {
    if (!this.coolOk(o.key, storyline)) return null;
    this.live = this.live.filter(p => p.key !== o.key);
    const p: TalkingPoint = {
      id: `${o.key}#${++this.serial}`,
      key: o.key,
      storyline,
      variant,
      priority,
      moments,
      lot: this.lotNo,
      at: now,
      expiresAt: now + ttl,
      teams: o.teams ?? [],
      ...(o.playerId !== undefined ? { playerId: o.playerId } : {}),
      ...(o.position !== undefined ? { position: o.position } : {}),
      ...(o.org !== undefined ? { org: o.org } : {}),
      ...(o.threshold !== undefined ? { threshold: o.threshold } : {}),
    };
    this.live.push(p);
    return p;
  }

  private prune(now: number) {
    this.live = this.live.filter(p => now <= p.expiresAt);
  }
}
