/**
 * Scripted auction lots for intensity tests (fake time, no React): nominate, bids at given times,
 * sold / unsold, pause, and a 500ms tick like useAuctionIntensity's.
 */
import type { AuctionEvent } from '@/features/auction/live/types';
import { IntensityTracker, type Cue, type IntensityConfig, type IntensityLevel, type LotContext, type RatingTier, type TeamLotInfo } from '@/features/auction/live/intensity';

export const T0 = 1_750_000_000_000;

export const TEAMS: Record<string, string> = {
  red: 'Red Titans',
  blue: 'Blue Thunder',
  wolves: 'Shadow Wolves',
  hawks: 'Golden Hawks',
  apex: 'Apex Predators',
};

export interface SimStep {
  t: number;
  heat: number;
  level: IntensityLevel;
  hush: boolean;
}

export class LotSim {
  tr: IntensityTracker;
  seq = 0;
  now = T0;
  events: AuctionEvent[] = [];
  cues: Cue[] = [];
  timeline: SimStep[] = [];
  levelChanges: Array<{ t: number; level: IntensityLevel }> = [];
  ctx: LotContext;
  player = 'p1';
  private lastLevel: IntensityLevel = 'calm';

  constructor(
    o: {
      startingBid?: number;
      timerSeconds?: number;
      tier?: RatingTier;
      sessionRecord?: number | null;
      soldCount?: number;
      wallets?: Partial<Record<string, number>>;
      config?: Partial<IntensityConfig>;
    } = {}
  ) {
    this.tr = new IntensityTracker(o.config);
    const teams: Record<string, TeamLotInfo> = {};
    for (const [id, name] of Object.entries(TEAMS)) {
      const left = o.wallets?.[id] ?? 1000;
      teams[id] = { name, walletLeft: left, maxBid: left, slotsLeft: 5 };
    }
    this.ctx = {
      playerId: null,
      startingBid: o.startingBid ?? 50,
      increment: 10,
      timerSeconds: o.timerSeconds ?? 30,
      timerEndsAt: null,
      ratingTier: o.tier ?? 'rest',
      sessionRecord: o.sessionRecord ?? null,
      soldCount: o.soldCount ?? 0,
      teams,
      paused: false,
    };
  }

  /** ms since T0. */
  get t() {
    return this.now - T0;
  }

  private push(ev: Record<string, unknown>): AuctionEvent {
    const seq = ++this.seq;
    const e = { id: `e${seq}`, seq, at: this.now, ...ev } as unknown as AuctionEvent;
    this.events.push(e);
    return e;
  }

  /** Move time to `ms` after T0, ticking every 500ms like the hook. */
  until(ms: number, tick = 500) {
    while (this.now - T0 + tick <= ms) {
      this.now += tick;
      this.advance();
    }
    if (this.now - T0 < ms) {
      this.now = T0 + ms;
      this.advance();
    }
    return this;
  }

  private advance() {
    const { state, cues } = this.tr.advance(this.now, this.ctx);
    this.cues.push(...cues);
    this.record(state.heat, state.level, state.hush);
  }

  private record(heat: number, level: IntensityLevel, hush: boolean) {
    this.timeline.push({ t: this.t, heat, level, hush });
    if (level !== this.lastLevel) {
      this.levelChanges.push({ t: this.t, level });
      this.lastLevel = level;
    }
  }

  private ingest(evs: AuctionEvent[]) {
    const cues = this.tr.ingest(evs, this.ctx);
    for (const c of cues) if (!this.cues.some(x => x.serial === c.serial)) this.cues.push(c);
    const s = this.tr.state;
    this.record(s.heat, s.level, s.hush);
    return cues;
  }

  nominate(at: number, startingBid = this.ctx.startingBid, player = `p${this.seq + 1}`) {
    this.until(at);
    this.player = player;
    this.ctx = { ...this.ctx, playerId: player, startingBid, timerEndsAt: this.now + this.ctx.timerSeconds * 1000 };
    return this.ingest([this.push({ type: 'nominated', player: { id: player, full_name: 'X' }, startingBid, auctionPlayer: null })]);
  }

  /** One bid (or a coalesced batch when `batch` holds several [team, amount, createdOffsetMs]). */
  bid(at: number, team: string, amount: number) {
    return this.batch(at, [[team, amount, 0]]);
  }

  batch(at: number, bids: Array<[string, number, number]>) {
    this.until(at);
    const evs: AuctionEvent[] = [];
    let lastCreated = this.now;
    for (const [team, amount, back] of bids) {
      const created = this.now - back;
      lastCreated = Math.max(lastCreated, created);
      evs.push(
        this.push({
          type: 'bid',
          bid: { id: `b${this.seq}`, player_id: this.player, team_id: team, amount, created_at: new Date(created).toISOString() },
          team: { id: team, name: TEAMS[team] },
          amount,
          previousAmount: null,
          previousTeam: null,
          delta: null,
          player: { id: this.player },
        })
      );
    }
    this.ctx = { ...this.ctx, timerEndsAt: lastCreated + this.ctx.timerSeconds * 1000 };
    return this.ingest(evs);
  }

  sold(at: number, team: string, price: number, patch: Partial<LotContext> = {}) {
    this.until(at);
    this.ctx = { ...this.ctx, playerId: null, timerEndsAt: null, soldCount: this.ctx.soldCount + 1, ...patch };
    return this.ingest([this.push({ type: 'sold', player: { id: this.player }, team: { id: team, name: TEAMS[team] }, price, bidCount: 0 })]);
  }

  unsold(at: number) {
    this.until(at);
    this.ctx = { ...this.ctx, playerId: null, timerEndsAt: null };
    return this.ingest([this.push({ type: 'unsold', player: { id: this.player } })]);
  }

  pause(at: number, paused: boolean) {
    this.until(at);
    this.ctx = { ...this.ctx, paused };
    return this.ingest([this.push({ type: 'status', from: paused ? 'active' : 'paused', to: paused ? 'paused' : 'active' })]);
  }

  get state() {
    return this.tr.state;
  }

  /** Max level reached in [from, to] (ms after T0). */
  maxLevel(from = 0, to = Infinity): IntensityLevel {
    const order: IntensityLevel[] = ['calm', 'building', 'heated', 'frenzy'];
    let m = 0;
    for (const s of this.timeline) if (s.t >= from && s.t <= to) m = Math.max(m, order.indexOf(s.level));
    return order[m];
  }

  levelAt(ms: number): IntensityLevel {
    let l: IntensityLevel = 'calm';
    for (const s of this.timeline) if (s.t <= ms) l = s.level;
    return l;
  }

  /** Alternate two (or more) teams every `gapMs`, one increment each, starting at `from`. */
  rally(from: number, gapMs: number, count: number, teams: string[], startAmount: number, step = 10) {
    let amount = startAmount;
    for (let i = 0; i < count; i++) {
      this.bid(from + i * gapMs, teams[i % teams.length], amount);
      amount += step;
    }
    return amount - step;
  }
}

export function fmtTimeline(sim: LotSim, every = 1000): string {
  const out: string[] = [];
  let next = 0;
  for (const s of sim.timeline) {
    if (s.t < next) continue;
    out.push(`${(s.t / 1000).toFixed(1).padStart(5)} ${s.level.padEnd(8)} ${s.heat.toFixed(2)}${s.hush ? ' hush' : ''}`);
    next = s.t + every;
  }
  return out.join('\n');
}
