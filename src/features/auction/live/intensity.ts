/**
 * Narration intensity engine (pure: no React, no `Date.now()`; time is always passed in).
 * Design: docs/design/NARRATION_INTENSITY.md.
 *
 * - `IntensityTracker` reads the competition on the lot from auction events (signals), keeps one
 *   smoothed `heat` in 0..1 and a level on top (calm / building / heated / frenzy, with
 *   hysteresis, a downgrade dwell and a `hush` flag after a fight goes quiet).
 * - `CalloutDirector` turns storyline triggers (record, late bid, duel…) into at most a few
 *   `Cue`s per lot, with budgets, spacing and cooldowns.
 * - `lotContextOf(live)` builds the `LotContext` the tracker needs from `LiveAuctionState`.
 *
 * Time: the tracker runs on a virtual clock that only moves while the auction is not paused
 * (pause freezes decay). Bid times are client times (`ev.at`), spaced inside a coalesced batch by
 * their server `created_at`; late bids compare `created_at` with the previous clock end (both
 * server time). Every threshold lives in `INTENSITY_DEFAULTS`.
 */
import type { Bid } from '@/types/database.types';
import type { AuctionEvent, LiveAuctionState } from './types';
import { bidRules, maxAffordableBid } from './bidRules';
import { walletLeft } from './teamIdentity';

/* ------------------------------------------------------------------ public types */

export type IntensityLevel = 'calm' | 'building' | 'heated' | 'frenzy';
export const INTENSITY_LEVELS: readonly IntensityLevel[] = ['calm', 'building', 'heated', 'frenzy'];
/** 0 calm … 3 frenzy. */
export const levelRank = (l: IntensityLevel): number => INTENSITY_LEVELS.indexOf(l);
const maxLevel = (a: IntensityLevel, b: IntensityLevel) => (levelRank(a) >= levelRank(b) ? a : b);

/** Player's rating rank within this tournament's pool (a silent weight: never spoken). */
export type RatingTier = 'top' | 'high' | 'rest';

/** Storyline callouts (section 5 of the design). The script has one moment per id. */
export type CalloutId =
  | 'record'
  | 'lateBid'
  | 'allIn'
  | 'statement'
  | 'newEntrant'
  | 'duel'
  | 'lull'
  | 'unsoldRisk'
  | 'reentry'
  | 'milestone'
  | 'firstSale'
  | 'purseLow';
export const CALLOUT_IDS: readonly CalloutId[] = [
  'record',
  'lateBid',
  'allIn',
  'statement',
  'newEntrant',
  'duel',
  'lull',
  'unsoldRisk',
  'reentry',
  'milestone',
  'firstSale',
  'purseLow',
];

/**
 * tail: replaces the team part of the bid line that triggered it · suffix: one extra part on the
 * sold line · gap: a standalone line (narrator kind 'color', lowest priority, may be skipped).
 */
export type CueForm = 'tail' | 'gap' | 'suffix';

/** Extra facts a callout line may use. Nothing here is a rating or a statistic. */
export interface CueData {
  /** newEntrant: 3 = third team in. */
  ordinal?: number;
  /** duel: 4 (first beat) or 8 (second beat). */
  beat?: number;
  /** milestone: 2 = double the opening price, 3 = triple. */
  multiple?: number;
  /** lateBid: `lateLate` when the bid came with 3s or less left. */
  late?: 'late' | 'lateLate';
  /** purseLow: one slot left, or the purse nearly gone. */
  purse?: 'lastSlot' | 'purse';
}

export interface Cue {
  id: CalloutId;
  form: CueForm;
  /** 1 highest. */
  priority: 1 | 2 | 3;
  /** Team names, the subject first (duel: both sides). */
  teams: string[];
  /** Client epoch ms when the cue was raised. */
  at: number;
  /** Client epoch ms after which a gap line is stale (tails / suffixes ride their line). */
  expiresAt: number;
  /** Event that triggered it (bid for a tail, sold for a suffix); null for time-driven gap cues. */
  seq: number | null;
  /** Unique, increasing per tracker. */
  serial: number;
  /** Price on the lot when raised. */
  amount: number;
  data?: CueData;
  /**
   * The line was not heard (set by `settleCue`, or by a new bid for a gap line): `dropped` (never
   * started) gave all of its spend back; `cut` gave back the budget and spacing.
   */
  released?: 'cut' | 'dropped';
}

/** What happened to a cue's line (from the narrator). */
export type CueOutcome = 'spoken' | 'cut' | 'dropped';

/** A callout close to triggering: its clips should be rendered ahead (plan.ts). */
export interface ArmedHint {
  id: CalloutId | 'hotSold' | 'hushCountdown';
  /** Team names the clip needs (empty for generic parts). */
  teams: string[];
  data?: CueData;
}

export interface TeamLotInfo {
  name: string;
  /** Tokens left (allocated − spent). */
  walletLeft: number;
  /** maxAffordableBid for this team. */
  maxBid: number;
  /** max squad size − members. */
  slotsLeft: number;
}

export interface LotContext {
  /** In-ring player (null: ring empty). */
  playerId: string | null;
  startingBid: number;
  increment: number;
  timerSeconds: number;
  /** Server epoch ms when the bid clock hits zero (null: no timer). */
  timerEndsAt: number | null;
  ratingTier: RatingTier;
  /** Highest final price sold so far this session (null: none sold). */
  sessionRecord: number | null;
  soldCount: number;
  teams: Record<string, TeamLotInfo>;
  /** Auction paused: the tracker's clock is frozen. */
  paused: boolean;
}

export interface IntensitySignals {
  /** Bids on the lot. */
  bidCount: number;
  /** Current price (the starting price before the opening bid). */
  amount: number;
  /** Leading team name. */
  leader: string | null;
  /** Exponentially decayed bids per 10s. */
  rate10: number;
  /** Bids in the last 2s (the narrator's burst window). */
  burst: number;
  pace: number;
  contest: number;
  stakes: number;
  /** Heat the model is moving towards (before kicks). */
  target: number;
  /** Gap between the last two bids (ms). */
  gapMs: number | null;
  sinceLastBidMs: number | null;
  /** Team names with a bid in the last 20s. */
  activeBidders: string[];
  /** Team names on this lot, in order of entry. */
  lotBidders: string[];
  duel: { a: string; b: string; length: number } | null;
  /** Raise of the last bid in increments (0 on the opening bid). */
  jumpIncrements: number;
  priceMultiple: number;
  ratingTier: RatingTier;
  /** Leader's commitment: amount / wallet left and amount / max affordable bid. */
  commit: { wallet: number; max: number } | null;
  /** Leader's squad slots left. */
  slotsLeft: number | null;
  /** Last bid was a re-entry. */
  reentry: boolean;
  /** Last bid came late on the previous clock. */
  lateBid: 'late' | 'lateLate' | null;
  /** The price is above the session record (once 3 lots have sold). */
  record: boolean;
  lull: boolean;
  unsoldRisk: boolean;
}

export interface IntensityState {
  heat: number;
  level: IntensityLevel;
  hush: boolean;
  /** Highest heat / level on this lot (kept until the next nomination). */
  peak: number;
  peakLevel: IntensityLevel;
  signals: IntensitySignals;
  armed: ArmedHint[];
  /** The lot that ended last (sold / unsold) and how hot it got; survives the next nomination. */
  endedLot: { seq: number; peak: number; peakLevel: IntensityLevel } | null;
}

/* ------------------------------------------------------------------ tuning */

export interface CalloutRule {
  form: CueForm;
  priority: 1 | 2 | 3;
  /** Min time between two of this id (ms, across lots). */
  cooldownMs?: number;
  /** Max of this id per lot. */
  perLot?: number;
  /** Once per key per lot / per session (key = id, or id + team / pair / ordinal). */
  once?: 'lot' | 'session';
  /** Gap lines only: time to live (ms). */
  ttlMs?: number;
}

/** "All in": the bid is at least this share of the bidding team's remaining wallet. */
export const ALL_IN_WALLET_SHARE = 0.6;

export const INTENSITY_DEFAULTS = {
  /** Decay of the bid-rate counter (ms). */
  rateTauMs: 6000,
  /** pace = clamp((rate10 - paceFloor) / paceSpan). */
  paceFloor: 1,
  paceSpan: 6,
  /** Distinct bidders in this window are "active". */
  activeWindowMs: 15000,
  /** contest by active bidders (index = min(n, 4)). */
  contestByBidders: [0, 0, 0.5, 0.8, 1] as readonly number[],
  duelContest: 0.7,
  /**
   * Contest counts at (floor + (1 - floor) × pace): three teams trading every 7s are a quiet lot,
   * not a fight. It also lets contest fade with the pace when the bidding stops. A duel keeps its
   * own floor (`duelContest`) at any pace.
   */
  contestPaceFloor: 0.5,
  duelMinLength: 4,
  /** A third team within this window (of the last bid) breaks a duel. */
  duelThirdTeamMs: 15000,
  /** The duel callout needs its last 4 bids within this span (a slow alternation is not a race). */
  duelCalloutSpanMs: 20000,
  /** stakes = clamp(log2(priceMultiple) / stakesLog2Span) + bonuses. */
  stakesLog2Span: 2.5,
  /** With no active bidder (nobody bid in `activeWindowMs`), stakes count at this share: a high price alone is not heat. */
  idleStakesShare: 0.35,
  tierBonus: { top: 0.15, high: 0.07, rest: 0 } as Record<RatingTier, number>,
  allInWalletShare: ALL_IN_WALLET_SHARE,
  allInMaxShare: 0.9,
  commitBonus: 0.15,
  weights: { pace: 0.45, contest: 0.25, stakes: 0.3 },
  riseTauMs: 1500,
  fallTauMs: 6000,
  kickTauMs: 5000,
  kickCap: 0.35,
  kicks: { jump: 0.12, statement: 0.2, late: 0.15, newEntrant: 0.1, record: 0.15 },
  /**
   * Momentum: a run of quick bids (gap <= slowGapMs) sets a heat floor by its length (index = bids
   * in the run), in full at gaps <= fastGapMs, scaled down to 0 at slowGapMs. It decays like a kick
   * when the run stops; the smoothed base takes over once it catches up. A 1.1s exchange: building
   * on the 3rd bid, heated on the 5th; slow lots (gaps over 2.5s) never start a run.
   */
  momentum: { fastGapMs: 1500, slowGapMs: 2500, floors: [0, 0, 0.15, 0.33, 0.45, 0.58, 0.62] as readonly number[] },
  jumpIncrements: 3,
  statementIncrements: 5,
  /** Level thresholds: [enter, exit]. */
  levels: { building: [0.3, 0.22], heated: [0.55, 0.45], frenzy: [0.8, 0.68] } as Record<Exclude<IntensityLevel, 'calm'>, [number, number]>,
  downgradeDwellMs: 2500,
  /** Frenzy needs pace: `enter` bids in `windowMs` to go up, `hold` bids in `windowMs` to stay. */
  frenzyPace: { enter: 3, hold: 2, windowMs: 4000 },
  /**
   * Lull: after a hot spell (heated within `hotWindowMs`), `quietMs` without a bid and the clock at
   * `atLeftMs` or less (at least `minLeftMs` left): the beat before "going once" (design 4.3).
   */
  lull: { hotWindowMs: 30000, quietMs: 8000, atLeftMs: 11000, minLeftMs: 9000 },
  /** New lot: base restarts at min(max, share * previous peak). */
  carryOver: { max: 0.2, share: 0.15 },
  reentry: { othersBids: 3, awayMs: 10000 },
  lateMs: 5000,
  lateLateMs: 3000,
  recordMinSold: 3,
  unsoldRisk: { clockShare: 0.4, minLeftMs: 8000 },
  burstWindowMs: 2000,
  /** Internal integration step (ms). */
  stepMs: 250,
  director: {
    perLot: 3,
    spacingMs: 8000,
    gapTtlMs: 2500,
    /** At heated, a gap line needs this much quiet since the last bid. */
    heatedGapQuietMs: 2500,
  },
  callouts: {
    record: { form: 'tail', priority: 1, once: 'lot' },
    lateBid: { form: 'tail', priority: 1, cooldownMs: 20000, perLot: 2 },
    allIn: { form: 'tail', priority: 1, once: 'lot' },
    statement: { form: 'tail', priority: 2, cooldownMs: 15000 },
    newEntrant: { form: 'tail', priority: 2, once: 'lot' },
    duel: { form: 'tail', priority: 2, once: 'lot' },
    lull: { form: 'gap', priority: 2, once: 'lot', ttlMs: 1500 },
    unsoldRisk: { form: 'gap', priority: 2, once: 'lot', ttlMs: 1500 },
    reentry: { form: 'tail', priority: 3, cooldownMs: 30000 },
    milestone: { form: 'gap', priority: 3, once: 'lot' },
    firstSale: { form: 'suffix', priority: 3, once: 'session' },
    purseLow: { form: 'suffix', priority: 3, once: 'session' },
  } as Record<CalloutId, CalloutRule>,
  /** Near-trigger hints for prefetch. */
  arming: { duelLength: 3, recordIncrements: 2, walletCommit: 0.45, lateLeftMs: 12000 },
};

export type IntensityConfig = typeof INTENSITY_DEFAULTS;

/* ------------------------------------------------------------------ helpers */

const clamp01 = (n: number) => (n < 0 ? 0 : n > 1 ? 1 : n);
const parseMs = (iso: string | null | undefined): number | null => {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : null;
};

/**
 * Rating tier by rank within the pool: `top` for the top 10%, `high` for the top third. Ties share
 * the better rank (the demo pool sits at 84-89, so absolute numbers mean little).
 */
export function ratingTierOf(rating: number | null | undefined, pool: readonly number[]): RatingTier {
  if (rating == null || !Number.isFinite(rating) || !pool.length) return 'rest';
  const higher = pool.filter(r => r > rating).length;
  const share = higher / pool.length;
  if (share < 0.1) return 'top';
  if (share < 1 / 3) return 'high';
  return 'rest';
}

/** `?intensity=0|1` (also off/on/false/true). null when absent. */
export function intensityUrlOverride(search: string | null | undefined): boolean | null {
  if (!search) return null;
  let v: string | null = null;
  try {
    v = new URLSearchParams(search).get('intensity');
  } catch {
    return null;
  }
  if (v == null) return null;
  const s = v.trim().toLowerCase();
  if (s === '0' || s === 'off' || s === 'false' || s === 'no') return false;
  if (s === '1' || s === 'on' || s === 'true' || s === 'yes') return true;
  return null;
}

/** Build the tracker's context from the live auction state (pure). */
export function lotContextOf(live: LiveAuctionState): LotContext {
  const rules = bidRules(live.settings);
  const budget = live.settings?.token_budget_per_team ?? 0;
  const teams: Record<string, TeamLotInfo> = {};
  for (const t of live.teams) {
    const left = walletLeft(t, budget);
    const members = t.members?.length ?? 0;
    teams[t.id] = { name: t.name, walletLeft: left, maxBid: maxAffordableBid(left, members, rules), slotsLeft: Math.max(0, rules.maxSquad - members) };
  }
  const pool: number[] = [];
  for (const ap of live.auctionPlayers) {
    const r = ap.player?.rating;
    if (typeof r === 'number' && Number.isFinite(r)) pool.push(r);
  }
  let record: number | null = null;
  for (const s of live.sold) if (s.final_price != null) record = Math.max(record ?? 0, s.final_price);
  const a = live.auction;
  return {
    playerId: a?.current_player_id ?? null,
    startingBid: live.currentAuctionPlayer?.starting_bid ?? a?.current_bid ?? 0,
    increment: rules.increment,
    timerSeconds: a?.timer_seconds || 30,
    timerEndsAt: live.timerEndsAt,
    ratingTier: ratingTierOf(live.currentPlayer?.rating, pool),
    sessionRecord: record,
    soldCount: live.sold.length,
    teams,
    paused: a?.status === 'paused',
  };
}

/* ------------------------------------------------------------------ director */

export interface CalloutCandidate {
  id: CalloutId;
  teams: string[];
  /** Uniqueness key for `once` rules (default: the id). */
  key?: string;
  /** Override the rule's form (record: tail during bidding, suffix on the sold line). */
  form?: CueForm;
  data?: CueData;
}

export interface DirectorInput {
  /** Tracker clock (ms). */
  now: number;
  level: IntensityLevel;
  hush: boolean;
  /** ms since the last bid on the lot (Infinity if none). */
  quietMs: number;
}

/**
 * Callout budget (pure): at most `perLot` callouts per lot, `spacingMs` between any two, one per
 * line (highest priority wins, then candidate order), cooldowns and once-rules per id, and the
 * level filter (frenzy: priority-1 tails and suffixes only; heated: tails, gap lines only after
 * 2.5s quiet, priority-1 suffixes; building: anything; hush: the lull line only).
 * A chosen callout is spent at once. `release(serial)` gives the spend back when its line was
 * not heard: dropped (never started) gives back everything, so the storyline can come back; cut
 * (`partial`) gives back the budget and the spacing but keeps the once-key and the cooldown, so a
 * half-heard callout is not repeated. Only callouts the room heard hold the budget.
 */
export class CalloutDirector {
  /** `counted`: holds the budget and the spacing (false once cut). */
  private spends: Array<{ serial: number; id: CalloutId; key: string; at: number; lot: number; counted: boolean }> = [];
  private lotNo = 0;
  constructor(private cfg: IntensityConfig = INTENSITY_DEFAULTS) {}

  newLot() {
    this.lotNo++;
  }

  /** Give a spend back (its line was dropped, or cut when `partial`). Returns false if unknown. */
  release(serial: number, partial = false): boolean {
    const i = this.spends.findIndex(x => x.serial === serial);
    if (i < 0) return false;
    if (partial) this.spends[i].counted = false;
    else this.spends.splice(i, 1);
    return true;
  }

  /** Would this candidate pass the once / cooldown rules (budget and level aside)? */
  available(c: CalloutCandidate, now: number): boolean {
    const rule = this.cfg.callouts[c.id];
    const key = c.key ?? c.id;
    const lot = this.spends.filter(x => x.lot === this.lotNo);
    if (rule.once === 'lot' && lot.some(x => x.key === key)) return false;
    if (rule.once === 'session' && this.spends.some(x => x.key === key)) return false;
    if (rule.cooldownMs) {
      const last = Math.max(-Infinity, ...this.spends.filter(x => x.id === c.id).map(x => x.at));
      if (now - last < rule.cooldownMs) return false;
    }
    if (rule.perLot != null && lot.filter(x => x.id === c.id).length >= rule.perLot) return false;
    return true;
  }

  private allowed(c: CalloutCandidate, form: CueForm, priority: number, inp: DirectorInput): boolean {
    if (inp.hush) return c.id === 'lull';
    switch (inp.level) {
      case 'frenzy':
        return priority === 1 && form !== 'gap';
      case 'heated':
        if (form === 'gap') return inp.quietMs >= this.cfg.director.heatedGapQuietMs;
        if (form === 'suffix') return priority === 1;
        return true;
      default:
        return true;
    }
  }

  /** Pick at most one candidate and spend it (under `serial`, for `release`). */
  choose(cands: CalloutCandidate[], inp: DirectorInput, serial = 0): (CalloutCandidate & { form: CueForm; priority: 1 | 2 | 3 }) | null {
    if (!cands.length) return null;
    if (this.spends.filter(x => x.counted && x.lot === this.lotNo).length >= this.cfg.director.perLot) return null;
    const lastAt = Math.max(-Infinity, ...this.spends.filter(x => x.counted).map(x => x.at));
    if (inp.now - lastAt < this.cfg.director.spacingMs) return null;
    let best: (CalloutCandidate & { form: CueForm; priority: 1 | 2 | 3 }) | null = null;
    for (const c of cands) {
      const rule = this.cfg.callouts[c.id];
      const form = c.form ?? rule.form;
      if (!this.available(c, inp.now) || !this.allowed(c, form, rule.priority, inp)) continue;
      if (!best || rule.priority < best.priority) best = { ...c, form, priority: rule.priority };
    }
    if (!best) return null;
    this.spends.push({ serial, id: best.id, key: best.key ?? best.id, at: inp.now, lot: this.lotNo, counted: true });
    if (this.spends.length > 600) this.spends.splice(0, this.spends.length - 600);
    return best;
  }
}

/* ------------------------------------------------------------------ tracker */

interface BidRec {
  seq: number | null;
  teamId: string;
  amount: number;
  /** Tracker clock. */
  t: number;
}

const EMPTY_CTX: LotContext = {
  playerId: null,
  startingBid: 0,
  increment: 10,
  timerSeconds: 30,
  timerEndsAt: null,
  ratingTier: 'rest',
  sessionRecord: null,
  soldCount: 0,
  teams: {},
  paused: false,
};

/** Max backdating of a bid inside one coalesced batch (ms). */
const MAX_BATCH_SPREAD_MS = 10000;
const MAX_CUE_MEMO = 40;

export class IntensityTracker {
  readonly cfg: IntensityConfig;
  readonly director: CalloutDirector;
  private ctx: LotContext = EMPTY_CTX;

  // Clocks: `vt` only moves while not paused; `lastNow` is the last client time seen.
  private vt = 0;
  private lastNow: number | null = null;
  private paused = false;

  // Lot
  private playerId: string | null = null;
  private startingBid = 0;
  private bids: BidRec[] = [];
  private lotTeams: string[] = [];
  private c = 0;
  private cAt = 0;
  private base = 0;
  private kick = 0;
  /** Quick-run floor (see `momentum` in the config) and the run length. */
  private momentum = 0;
  private mAt = 0;
  private streak = 0;
  private heat = 0;
  private level: IntensityLevel = 'calm';
  private belowSince: number | null = null;
  private hush = false;
  private lastHotAt = -Infinity;
  private peak = 0;
  private peakLevel: IntensityLevel = 'calm';
  private clockEnd: number | null = null;
  private lastJump = 0;
  private lastLate: 'late' | 'lateLate' | null = null;
  private lastReentry = false;
  private recordHit = false;
  private milestones = new Set<number>();
  private endedLot: IntensityState['endedLot'] = null;
  private lotStartedAt = 0;

  private lastSeq = 0;
  private serial = 0;
  private cues: Cue[] = [];
  /** Cue lines still in play (not yet heard to the end, not released). */
  private open = new Set<number>();
  private stateCache: IntensityState | null = null;

  constructor(config: Partial<IntensityConfig> = {}) {
    this.cfg = { ...INTENSITY_DEFAULTS, ...config };
    this.director = new CalloutDirector(this.cfg);
  }

  /** Highest event seq ingested. */
  get seq(): number {
    return this.lastSeq;
  }

  /** Lot the tracker follows. */
  get lot(): string | null {
    return this.playerId;
  }

  get state(): IntensityState {
    if (!this.stateCache) this.stateCache = this.buildState();
    return this.stateCache;
  }

  /** Forget the event watermark (a new `useLiveAuction` instance restarts its seq at 1). */
  resetSeq(seq = 0) {
    this.lastSeq = seq;
  }

  /**
   * Mid-lot mount: start following `ctx.playerId` and replay its bids (any order; oldest first is
   * used) at their `created_at`, then advance to `now`. No callouts are raised for seeded bids.
   */
  seed(ctx: LotContext, bids: Bid[], now: number) {
    this.ctx = ctx;
    this.paused = false;
    if (this.lastNow == null) this.lastNow = now - 60000;
    const sorted = bids
      .filter(b => !ctx.playerId || b.player_id === ctx.playerId)
      .map(b => ({ b, t: parseMs(b.created_at) }))
      .sort((x, y) => (x.t ?? 0) - (y.t ?? 0));
    const first = sorted.length ? Math.min(now, sorted[0].t ?? now) : now;
    this.step(Math.min(first - 1000, now));
    this.newLot(ctx.playerId, ctx.startingBid, false);
    for (const { b, t } of sorted) {
      const at = Math.min(now, t ?? now);
      this.step(at);
      this.applyBid({ seq: null, teamId: b.team_id, amount: b.amount, created: t, tv: this.vt }, false);
    }
    this.clockEnd = ctx.timerEndsAt;
    this.paused = ctx.paused;
    this.step(now);
    this.dirty();
  }

  /**
   * Ingest events (idempotent by `seq`: events at or below the watermark are ignored). Returns the
   * cues raised by any of the given events, whether raised now or by an earlier call with the same
   * events (so the caller order does not matter).
   */
  ingest(events: readonly AuctionEvent[], ctx: LotContext): Cue[] {
    this.ctx = ctx;
    const fresh = events.filter(e => e.seq > this.lastSeq).sort((a, b) => a.seq - b.seq);
    if (fresh.length) {
      // Bids in one coalesced load share `ev.at`: space them by their server `created_at`.
      const batchMax = new Map<number, number>();
      for (const e of fresh) {
        if (e.type !== 'bid') continue;
        const cr = parseMs(e.bid.created_at);
        if (cr != null) batchMax.set(e.at, Math.max(batchMax.get(e.at) ?? -Infinity, cr));
      }
      const lastBid = [...fresh].reverse().find(e => e.type === 'bid');
      const endsLot = fresh.some(e => e.type === 'sold' || e.type === 'unsold');
      for (const e of fresh) {
        this.lastSeq = Math.max(this.lastSeq, e.seq);
        switch (e.type) {
          case 'status':
            if (e.to === 'paused') {
              this.step(e.at);
              this.paused = true;
            } else if (e.from === 'paused') {
              this.step(e.at);
              this.paused = false;
            }
            break;
          case 'nominated':
            this.step(e.at);
            this.newLot(e.player.id, e.startingBid, true);
            break;
          case 'bid': {
            const cr = parseMs(e.bid.created_at);
            const mx = batchMax.get(e.at);
            const back = cr != null && mx != null ? Math.min(MAX_BATCH_SPREAD_MS, Math.max(0, mx - cr)) : 0;
            const t = e.at - back;
            this.step(t);
            // A bid older than the clock (backdated in its batch, or a tick ran first) sits in the past.
            const tv = this.paused || this.lastNow == null ? this.vt : this.vt - Math.max(0, this.lastNow - t);
            const pid = e.bid.player_id;
            if (pid && pid !== this.playerId) {
              // Missed the nomination (or mounted mid-lot without a seed): follow this lot now.
              const start = ctx.playerId === pid ? ctx.startingBid : e.previousTeam == null ? e.previousAmount ?? e.amount : e.amount;
              this.newLot(pid, start, false);
            }
            const live = e === lastBid && !endsLot;
            const cands = this.applyBid({ seq: e.seq, teamId: e.bid.team_id ?? e.team?.id ?? '', amount: e.amount, created: cr, tv }, live);
            if (live) this.direct(cands, e.seq, e.amount);
            break;
          }
          case 'sold': {
            this.step(e.at);
            this.endLot(e.seq);
            const cands: CalloutCandidate[] = [];
            const winnerId = e.team?.id ?? null;
            const winner = e.team?.name ?? null;
            if (this.recordHit && winner) cands.push({ id: 'record', teams: [winner], key: 'record:sold', form: 'suffix' });
            if (ctx.soldCount <= 1 && winner) cands.push({ id: 'firstSale', teams: [winner] });
            const info = winnerId ? ctx.teams[winnerId] : undefined;
            if (info && winnerId) {
              if (info.slotsLeft === 1) cands.push({ id: 'purseLow', teams: [info.name], key: `purseLow:${winnerId}`, data: { purse: 'lastSlot' } });
              else if (info.slotsLeft > 1 && info.maxBid < 2 * ctx.increment)
                cands.push({ id: 'purseLow', teams: [info.name], key: `purseLow:${winnerId}`, data: { purse: 'purse' } });
            }
            this.direct(cands, e.seq, e.price);
            break;
          }
          case 'unsold':
            this.step(e.at);
            this.endLot(e.seq);
            break;
        }
      }
    }
    // The context's clock is authoritative once its events are in.
    if (ctx.playerId && ctx.playerId === this.playerId && ctx.timerEndsAt != null) this.clockEnd = ctx.timerEndsAt;
    if (ctx.playerId && ctx.playerId !== this.playerId && !fresh.some(e => e.type === 'nominated')) {
      // The lot changed without a nomination event (missed update): start fresh.
      this.newLot(ctx.playerId, ctx.startingBid, true);
      this.clockEnd = ctx.timerEndsAt;
    }
    this.paused = ctx.paused;
    this.dirty();
    const seqs = new Set(events.map(e => e.seq));
    return this.cues.filter(c => c.seq != null && seqs.has(c.seq));
  }

  /** Time-driven update (decay, lull / hush, unsold risk). Returns the gap cues raised now. */
  advance(now: number, ctx: LotContext): { state: IntensityState; cues: Cue[] } {
    this.ctx = ctx;
    this.paused = ctx.paused;
    this.step(now);
    const out: Cue[] = [];
    const live = !!this.playerId && ctx.playerId === this.playerId && !this.paused;
    if (live && this.lastNow != null) {
      const leftMs = ctx.timerEndsAt != null ? ctx.timerEndsAt - now : null;
      const last = this.bids[this.bids.length - 1];
      const quiet = last ? this.vt - last.t : Infinity;
      const cands: CalloutCandidate[] = [];
      if (
        !this.hush &&
        last &&
        this.vt - this.lastHotAt <= this.cfg.lull.hotWindowMs &&
        quiet >= this.cfg.lull.quietMs &&
        leftMs != null &&
        leftMs <= this.cfg.lull.atLeftMs &&
        leftMs >= this.cfg.lull.minLeftMs
      ) {
        this.hush = true;
        this.dirty();
        cands.push({ id: 'lull', teams: this.leaderName() ? [this.leaderName()!] : [] });
      }
      if (!last && leftMs != null && ctx.timerSeconds > 0) {
        const share = leftMs / (ctx.timerSeconds * 1000);
        if (share <= this.cfg.unsoldRisk.clockShare && leftMs > this.cfg.unsoldRisk.minLeftMs) cands.push({ id: 'unsoldRisk', teams: [] });
      }
      const cue = this.direct(cands, null, this.amount());
      if (cue) out.push(cue);
    }
    this.dirty();
    return { state: this.state, cues: out };
  }

  /** Recent cues (newest last). */
  recentCues(): readonly Cue[] {
    return this.cues;
  }

  /* -------------------------------------------------------------- internals */

  private dirty() {
    this.stateCache = null;
  }

  private now(): number {
    return this.lastNow ?? 0;
  }

  /** Advance the clocks to client time `t` (no-op if `t` is not later). */
  private step(t: number) {
    if (this.lastNow == null) {
      this.lastNow = t;
      return;
    }
    let dt = t - this.lastNow;
    if (!(dt > 0)) return;
    this.lastNow = t;
    if (this.paused) return;
    const h0 = this.cfg.stepMs;
    while (dt > 0) {
      const h = Math.min(h0, dt);
      dt -= h;
      this.vt += h;
      this.evolve(h);
    }
    this.dirty();
  }

  private evolve(h: number) {
    const target = this.terms().target;
    const tau = target > this.base ? this.cfg.riseTauMs : this.cfg.fallTauMs;
    this.base += (target - this.base) * (1 - Math.exp(-h / tau));
    this.kick *= Math.exp(-h / this.cfg.kickTauMs);
    this.heat = this.heatNow();
    this.updateLevel();
  }

  private momentumNow(): number {
    return this.momentum * Math.exp(-(this.vt - this.mAt) / this.cfg.kickTauMs);
  }

  private heatNow(): number {
    return clamp01(Math.max(this.base, this.momentumNow()) + this.kick);
  }

  private newLot(playerId: string | null, startingBid: number, carry: boolean) {
    const prevPeak = this.peak;
    this.playerId = playerId;
    this.startingBid = startingBid > 0 ? startingBid : this.ctx.startingBid || 0;
    this.bids = [];
    this.lotTeams = [];
    this.c = 0;
    this.cAt = this.vt;
    this.base = carry ? Math.min(this.cfg.carryOver.max, this.cfg.carryOver.share * prevPeak) : 0;
    this.kick = 0;
    this.momentum = 0;
    this.mAt = this.vt;
    this.streak = 0;
    this.heat = this.base;
    this.level = 'calm';
    this.belowSince = null;
    this.hush = false;
    this.lastHotAt = -Infinity;
    this.peak = this.heat;
    this.peakLevel = 'calm';
    this.clockEnd = null;
    this.lastJump = 0;
    this.lastLate = null;
    this.lastReentry = false;
    this.recordHit = false;
    this.milestones.clear();
    this.lotStartedAt = this.vt;
    this.director.newLot();
    this.updateLevel();
    this.dirty();
  }

  private endLot(seq: number) {
    this.endedLot = { seq, peak: this.peak, peakLevel: this.peakLevel };
    this.hush = false;
    this.dirty();
  }

  private amount(): number {
    const last = this.bids[this.bids.length - 1];
    return last ? last.amount : this.startingBid;
  }

  private leaderName(): string | null {
    const last = this.bids[this.bids.length - 1];
    return last ? this.nameOf(last.teamId) : null;
  }

  private nameOf(teamId: string): string {
    return this.ctx.teams[teamId]?.name ?? teamId;
  }

  private rateCount(): number {
    return this.c * Math.exp(-(this.vt - this.cAt) / this.cfg.rateTauMs);
  }

  private bidsWithin(ms: number): BidRec[] {
    const from = this.vt - ms;
    return this.bids.filter(b => b.t >= from);
  }

  private activeTeams(): string[] {
    const seen: string[] = [];
    for (const b of this.bidsWithin(this.cfg.activeWindowMs)) if (!seen.includes(b.teamId)) seen.push(b.teamId);
    return seen;
  }

  private duel(): { a: string; b: string; length: number } | null {
    const n = this.bids.length;
    if (n < 2) return null;
    const a = this.bids[n - 1].teamId;
    const b = this.bids[n - 2].teamId;
    if (a === b) return null;
    let len = 0;
    for (let i = n - 1; i >= 0; i--) {
      const t = this.bids[i].teamId;
      if (t !== ((n - 1 - i) % 2 === 0 ? a : b)) {
        // A third team broke the alternation: only a duel if that was long enough ago.
        if (this.bids[n - 1].t - this.bids[i].t < this.cfg.duelThirdTeamMs) return null;
        break;
      }
      len++;
    }
    return len >= this.cfg.duelMinLength ? { a, b, length: len } : null;
  }

  private commitOf(teamId: string | null, amount: number): { wallet: number; max: number } | null {
    if (!teamId) return null;
    const t = this.ctx.teams[teamId];
    if (!t) return null;
    return { wallet: t.walletLeft > 0 ? amount / t.walletLeft : 0, max: t.maxBid > 0 ? amount / t.maxBid : 0 };
  }

  private terms() {
    const cfg = this.cfg;
    const rate10 = (this.rateCount() * 10000) / cfg.rateTauMs;
    const pace = clamp01((rate10 - cfg.paceFloor) / cfg.paceSpan);
    const active = this.activeTeams().length;
    let contest = cfg.contestByBidders[Math.min(active, cfg.contestByBidders.length - 1)] ?? 0;
    contest *= cfg.contestPaceFloor + (1 - cfg.contestPaceFloor) * pace;
    // A duel holds its floor at any pace: a slow, expensive duel is still a fight (heated, not frenzy).
    const duel = active ? this.duel() : null;
    if (duel) contest = Math.max(contest, cfg.duelContest);
    const amount = this.amount();
    const pm = this.startingBid > 0 ? amount / this.startingBid : 1;
    const last = this.bids[this.bids.length - 1];
    const commit = this.commitOf(last?.teamId ?? null, amount);
    let stakes = clamp01(Math.log2(Math.max(1, pm)) / cfg.stakesLog2Span);
    stakes += cfg.tierBonus[this.ctx.ratingTier] ?? 0;
    if (commit && commit.wallet >= cfg.allInWalletShare) stakes += cfg.commitBonus;
    stakes = clamp01(stakes) * (active ? 1 : cfg.idleStakesShare);
    const target = cfg.weights.pace * pace + cfg.weights.contest * contest + cfg.weights.stakes * stakes;
    return { rate10, pace, contest, stakes, target, duel, pm, commit, active };
  }

  private frenzyPace(n: number): boolean {
    return this.bidsWithin(this.cfg.frenzyPace.windowMs).length >= n;
  }

  /** Levels: upgrades at once; a downgrade needs `downgradeDwellMs` below the exit value, one level at a time. */
  private updateLevel() {
    const L = this.cfg.levels;
    const h = this.heat;
    const cur = levelRank(this.level);
    let up = 0;
    if (h >= L.building[0]) up = 1;
    if (h >= L.heated[0]) up = 2;
    if (h >= L.frenzy[0] && this.frenzyPace(this.cfg.frenzyPace.enter)) up = 3;
    if (up > cur) {
      this.level = INTENSITY_LEVELS[up];
      this.belowSince = null;
    } else if (cur > 0) {
      const exit = cur === 1 ? L.building[1] : cur === 2 ? L.heated[1] : L.frenzy[1];
      const below = h < exit || (cur === 3 && !this.frenzyPace(this.cfg.frenzyPace.hold));
      if (!below) this.belowSince = null;
      else if (this.belowSince == null) this.belowSince = this.vt;
      else if (this.vt - this.belowSince >= this.cfg.downgradeDwellMs) {
        this.level = INTENSITY_LEVELS[cur - 1];
        this.belowSince = this.vt;
      }
    }
    if (levelRank(this.level) >= 2) this.lastHotAt = this.vt;
    if (h > this.peak) this.peak = h;
    this.peakLevel = maxLevel(this.peakLevel, this.level);
  }

  /** Apply one bid at the current clock; returns the callout candidates it raises. */
  private applyBid(b: { seq: number | null; teamId: string; amount: number; created: number | null; tv: number }, live: boolean): CalloutCandidate[] {
    const cfg = this.cfg;
    const inc = this.ctx.increment > 0 ? this.ctx.increment : 10;
    const prev = this.bids[this.bids.length - 1];
    // Bid time on the tracker clock: never after now, never before the previous bid.
    const tv = Math.min(this.vt, Math.max(b.tv, prev ? prev.t : -Infinity));
    // A bid makes any gap line still in play stale (dropped or cut): it gives its budget back.
    for (const c of this.cues) if (c.form === 'gap' && this.open.has(c.serial)) this.releaseCue(c);

    // Momentum: a run of quick bids lifts the floor at once (the smoothed base lags a fast start).
    const mo = cfg.momentum;
    const gap = prev ? tv - prev.t : Infinity;
    this.streak = gap <= mo.slowGapMs ? this.streak + 1 : 1;
    const quick = clamp01((mo.slowGapMs - gap) / (mo.slowGapMs - mo.fastGapMs));
    const floor = (mo.floors[Math.min(this.streak, mo.floors.length - 1)] ?? 0) * quick;
    this.momentum = Math.max(this.momentumNow(), floor);
    this.mAt = this.vt;
    const prevAmount = prev ? prev.amount : this.startingBid;
    const index = this.bids.length + 1;
    const isNew = !this.lotTeams.includes(b.teamId);
    const name = this.nameOf(b.teamId);

    // Rate counter (a bid in the past counts as already decayed).
    this.c = this.rateCount() + Math.exp(-(this.vt - tv) / cfg.rateTauMs);
    this.cAt = this.vt;

    // Kicks.
    let kick = 0;
    const incs = prev ? Math.max(0, (b.amount - prevAmount) / inc) : 0;
    this.lastJump = incs;
    if (incs >= cfg.statementIncrements) kick += cfg.kicks.statement;
    else if (incs >= cfg.jumpIncrements) kick += cfg.kicks.jump;
    this.lastLate = null;
    if (this.clockEnd != null && b.created != null) {
      const left = this.clockEnd - b.created;
      if (left >= -2000 && left <= cfg.lateMs) {
        this.lastLate = left <= cfg.lateLateMs ? 'lateLate' : 'late';
        kick += cfg.kicks.late;
      }
    }
    if (b.created != null && this.ctx.timerSeconds > 0) this.clockEnd = b.created + this.ctx.timerSeconds * 1000;
    if (isNew && index >= 4) kick += cfg.kicks.newEntrant;
    const rec = this.ctx.sessionRecord;
    const recordOn = rec != null && this.ctx.soldCount >= cfg.recordMinSold && b.amount > rec;
    if (recordOn && !this.recordHit) {
      kick += cfg.kicks.record;
      this.recordHit = true;
    }
    this.kick = Math.min(cfg.kickCap, this.kick + kick);

    // Re-entry: back after 3+ bids by others and 10s away.
    let reentry = false;
    if (!isNew) {
      let lastIdx = -1;
      for (let i = this.bids.length - 1; i >= 0; i--)
        if (this.bids[i].teamId === b.teamId) {
          lastIdx = i;
          break;
        }
      if (lastIdx >= 0 && this.bids.length - 1 - lastIdx >= cfg.reentry.othersBids && tv - this.bids[lastIdx].t >= cfg.reentry.awayMs) reentry = true;
    }
    this.lastReentry = reentry;

    this.bids.push({ seq: b.seq, teamId: b.teamId, amount: b.amount, t: tv });
    if (this.bids.length > 200) this.bids.splice(0, this.bids.length - 200);
    if (isNew) this.lotTeams.push(b.teamId);
    this.hush = false;
    this.heat = this.heatNow();
    this.updateLevel();
    this.dirty();
    if (!live) return [];

    // Callout candidates for this bid (only the latest bid of a batch is spoken).
    const cands: CalloutCandidate[] = [];
    if (recordOn) cands.push({ id: 'record', teams: [name] });
    if (this.lastLate) cands.push({ id: 'lateBid', teams: [name], data: { late: this.lastLate } });
    const commit = this.commitOf(b.teamId, b.amount);
    if (index >= 2 && commit && (commit.wallet >= cfg.allInWalletShare || commit.max >= cfg.allInMaxShare))
      cands.push({ id: 'allIn', teams: [name], key: `allIn:${b.teamId}` });
    if (incs >= cfg.statementIncrements) cands.push({ id: 'statement', teams: [name] });
    if (isNew && index >= 4 && this.lotTeams.length >= 3)
      cands.push({ id: 'newEntrant', teams: [name], key: `newEntrant:${this.lotTeams.length}`, data: { ordinal: this.lotTeams.length } });
    const duel = this.duel();
    if (duel && this.vt - this.bids[this.bids.length - Math.min(4, this.bids.length)].t <= cfg.duelCalloutSpanMs) {
      const pair = [duel.a, duel.b].sort().join('|');
      const beat = duel.length >= 8 ? 8 : 4;
      cands.push({ id: 'duel', teams: [this.nameOf(duel.a), this.nameOf(duel.b)], key: `duel:${pair}:${beat}`, data: { beat } });
    }
    if (reentry) cands.push({ id: 'reentry', teams: [name] });
    if (this.startingBid > 0) {
      const m = b.amount >= 3 * this.startingBid ? 3 : b.amount >= 2 * this.startingBid ? 2 : 0;
      if (m && !this.milestones.has(m)) {
        for (let k = 2; k <= m; k++) this.milestones.add(k);
        cands.push({ id: 'milestone', teams: [name], key: `milestone:${m}`, data: { multiple: m } });
      }
    }
    return cands;
  }

  /** Run the director over candidates and record the cue it picks. */
  private direct(cands: CalloutCandidate[], seq: number | null, amount: number): Cue | null {
    if (!cands.length) return null;
    const last = this.bids[this.bids.length - 1];
    const pick = this.director.choose(
      cands,
      {
        now: this.vt,
        level: this.level,
        hush: this.hush,
        quietMs: last ? this.vt - last.t : Infinity,
      },
      this.serial + 1
    );
    if (!pick) return null;
    const rule = this.cfg.callouts[pick.id];
    const at = this.now();
    const ttl = pick.form === 'gap' ? rule.ttlMs ?? this.cfg.director.gapTtlMs : 0;
    const cue: Cue = {
      id: pick.id,
      form: pick.form,
      priority: pick.priority,
      teams: pick.teams,
      at,
      expiresAt: at + ttl,
      seq,
      serial: ++this.serial,
      amount,
      ...(pick.data ? { data: pick.data } : {}),
    };
    this.cues.push(cue);
    this.open.add(cue.serial);
    if (this.cues.length > MAX_CUE_MEMO) for (const old of this.cues.splice(0, this.cues.length - MAX_CUE_MEMO)) this.open.delete(old.serial);
    this.dirty();
    return cue;
  }

  private releaseCue(c: Cue, partial = false) {
    this.open.delete(c.serial);
    if (c.released) return;
    c.released = partial ? 'cut' : 'dropped';
    this.director.release(c.serial, partial);
    this.dirty();
  }

  /**
   * What happened to a cue's line (the narrator reports it): heard to the end it stays spent;
   * dropped (replaced, expired, didn't fit, not rendered) gives everything back, so the storyline
   * can still be told; cut gives back the budget and the spacing (not the once-key: it was half
   * heard). Unknown serials are ignored.
   */
  settleCue(serial: number, outcome: CueOutcome) {
    const c = this.cues.find(x => x.serial === serial);
    if (!c || c.released) return;
    if (outcome === 'spoken') this.open.delete(serial);
    else this.releaseCue(c, outcome === 'cut');
  }

  private armed(t: ReturnType<IntensityTracker['terms']>): ArmedHint[] {
    if (!this.playerId) return [];
    const cfg = this.cfg;
    const out: ArmedHint[] = [];
    const inc = this.ctx.increment > 0 ? this.ctx.increment : 10;
    const amount = this.amount();
    const n = this.bids.length;
    // Duel at 3 alternations (the 4th bid would trigger it).
    if (n >= 3) {
      const a = this.bids[n - 1].teamId;
      const b = this.bids[n - 2].teamId;
      if (a !== b && this.bids[n - 3].teamId === a && (n < 4 || this.bids[n - 4].teamId !== b))
        out.push({ id: 'duel', teams: [this.nameOf(a), this.nameOf(b)], data: { beat: 4 } });
      else if (t.duel && t.duel.length >= 7 && t.duel.length < 8) out.push({ id: 'duel', teams: [this.nameOf(t.duel.a), this.nameOf(t.duel.b)], data: { beat: 8 } });
    }
    const rec = this.ctx.sessionRecord;
    if (rec != null && this.ctx.soldCount >= cfg.recordMinSold && !this.recordHit && rec - amount <= cfg.arming.recordIncrements * inc) out.push({ id: 'record', teams: [] });
    const active = this.activeTeams();
    const leader = this.bids[n - 1]?.teamId ?? null;
    for (const id of active) {
      if (id === leader) continue;
      const c = this.commitOf(id, amount + inc);
      if (c && c.wallet >= cfg.arming.walletCommit) out.push({ id: 'allIn', teams: [this.nameOf(id)] });
    }
    if (this.lotTeams.length === 2 && n >= 3) out.push({ id: 'newEntrant', teams: [], data: { ordinal: 3 } });
    const left = this.ctx.timerEndsAt != null ? this.ctx.timerEndsAt - this.now() : null;
    if (left != null && left <= cfg.arming.lateLeftMs && n) for (const id of this.lotTeams) if (id !== leader) out.push({ id: 'lateBid', teams: [this.nameOf(id)] });
    if (levelRank(this.peakLevel) >= 2) {
      out.push({ id: 'lull', teams: [] });
      out.push({ id: 'hotSold', teams: active.map(id => this.nameOf(id)) });
      out.push({ id: 'hushCountdown', teams: leader ? [this.nameOf(leader)] : [] });
    }
    return out;
  }

  private buildState(): IntensityState {
    const t = this.terms();
    const n = this.bids.length;
    const last = this.bids[n - 1];
    const prev = this.bids[n - 2];
    const lotNames = this.lotTeams.map(id => this.nameOf(id));
    const leftMs = this.ctx.timerEndsAt != null && this.lastNow != null ? this.ctx.timerEndsAt - this.lastNow : null;
    const leaderInfo = last ? this.ctx.teams[last.teamId] : undefined;
    const signals: IntensitySignals = {
      bidCount: n,
      amount: this.amount(),
      leader: last ? this.nameOf(last.teamId) : null,
      rate10: t.rate10,
      burst: this.bidsWithin(this.cfg.burstWindowMs).length,
      pace: t.pace,
      contest: t.contest,
      stakes: t.stakes,
      target: t.target,
      gapMs: last && prev ? last.t - prev.t : null,
      sinceLastBidMs: last ? this.vt - last.t : null,
      activeBidders: this.activeTeams().map(id => this.nameOf(id)),
      lotBidders: lotNames,
      duel: t.duel ? { a: this.nameOf(t.duel.a), b: this.nameOf(t.duel.b), length: t.duel.length } : null,
      jumpIncrements: this.lastJump,
      priceMultiple: t.pm,
      ratingTier: this.ctx.ratingTier,
      commit: t.commit,
      slotsLeft: leaderInfo ? leaderInfo.slotsLeft : null,
      reentry: this.lastReentry,
      lateBid: this.lastLate,
      record: this.recordHit,
      lull: this.hush,
      unsoldRisk:
        !n && leftMs != null && this.ctx.timerSeconds > 0 && leftMs / (this.ctx.timerSeconds * 1000) <= this.cfg.unsoldRisk.clockShare && leftMs > this.cfg.unsoldRisk.minLeftMs,
    };
    return {
      heat: this.heat,
      level: this.level,
      hush: this.hush,
      peak: this.peak,
      peakLevel: this.peakLevel,
      signals,
      armed: this.armed(t),
      endedLot: this.endedLot,
    };
  }
}
