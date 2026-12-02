import { describe, it, expect } from 'vitest';
import {
  CalloutDirector,
  INTENSITY_DEFAULTS,
  IntensityTracker,
  intensityUrlOverride,
  levelRank,
  lotContextOf,
  ratingTierOf,
  type CalloutCandidate,
  type DirectorInput,
} from '../features/auction/live/intensity';
import type { LiveAuctionState } from '../features/auction/live/types';
import { LotSim, T0 } from './helpers/intensitySim';

/* ------------------------------------------------------------------ signals */

describe('intensity signals', () => {
  it('bid rate: exponentially decayed count per 10s, decayed again at read time', () => {
    const s = new LotSim();
    s.nominate(0);
    s.bid(1000, 'red', 50);
    expect(s.state.signals.rate10).toBeCloseTo(10 / 6, 5);
    s.until(7000); // 6s later: one time constant
    expect(s.state.signals.rate10).toBeCloseTo((10 / 6) * Math.exp(-1), 3);
    s.bid(7000, 'blue', 60);
    expect(s.state.signals.rate10).toBeCloseTo((10 / 6) * (Math.exp(-1) + 1), 3);
    expect(s.state.signals.gapMs).toBe(6000);
  });

  it('a coalesced batch (one ev.at) is spaced by created_at', () => {
    const s = new LotSim();
    s.nominate(0);
    s.batch(5000, [
      ['red', 50, 1600],
      ['blue', 60, 800],
      ['red', 70, 0],
    ]);
    const sig = s.state.signals;
    expect(sig.bidCount).toBe(3);
    expect(sig.gapMs).toBe(800);
    expect(sig.burst).toBe(3);
    expect(sig.leader).toBe('Red Titans');
    expect(sig.lotBidders).toEqual(['Red Titans', 'Blue Thunder']);
  });

  it('ingest is idempotent by seq and returns the same cues to a second caller', () => {
    const s = new LotSim();
    s.nominate(0);
    s.rally(1000, 1000, 3, ['red', 'blue'], 50);
    const cues = s.bid(4000, 'blue', 80); // 4th alternation: duel
    expect(cues.map(c => c.id)).toEqual(['duel']);
    const before = s.state;
    const again = s.tr.ingest(s.events, s.ctx);
    expect(again.map(c => c.serial)).toContain(cues[0].serial);
    expect(s.tr.state.signals.bidCount).toBe(before.signals.bidCount);
  });

  it('duel: 4+ alternating bids between two teams; a third team within 15s breaks it', () => {
    const s = new LotSim();
    s.nominate(0);
    s.rally(1000, 1000, 4, ['red', 'blue'], 50);
    expect(s.state.signals.duel).toEqual({ a: 'Blue Thunder', b: 'Red Titans', length: 4 });
    s.bid(5000, 'wolves', 90);
    expect(s.state.signals.duel).toBeNull();
    s.bid(6000, 'red', 100);
    s.bid(7000, 'wolves', 110);
    s.bid(8000, 'red', 120);
    s.bid(9000, 'wolves', 130);
    expect(s.state.signals.duel).toBeNull(); // blue (third team) bid within 15s of the last bid
    const t = new LotSim();
    t.nominate(0);
    t.bid(1000, 'blue', 50);
    t.rally(20000, 1000, 4, ['red', 'wolves'], 60);
    expect(t.state.signals.duel?.length).toBe(4); // blue was 19s before: long enough ago
  });

  it('late bid: <= 5s left on the previous clock, <= 3s is "late, late"', () => {
    const s = new LotSim({ timerSeconds: 30 });
    s.nominate(0);
    s.bid(1000, 'red', 50); // clock now ends at 31s
    const c1 = s.bid(27000, 'blue', 60); // 4s left
    expect(s.state.signals.lateBid).toBe('late');
    expect(c1.map(c => [c.id, c.data?.late])).toEqual([['lateBid', 'late']]);
    s.bid(54500, 'red', 70); // 2.5s left: late, late (but lateBid cooldown is 20s, so no cue... it is 27.5s later)
    expect(s.state.signals.lateBid).toBe('lateLate');
    s.bid(60000, 'blue', 80);
    expect(s.state.signals.lateBid).toBeNull();
  });

  it('record: above the best sale only once 3 lots have sold', () => {
    const early = new LotSim({ sessionRecord: 150, soldCount: 2 });
    early.nominate(0);
    early.bid(1000, 'red', 160);
    expect(early.state.signals.record).toBe(false);
    const s = new LotSim({ sessionRecord: 150, soldCount: 3, startingBid: 140 });
    s.nominate(0);
    s.bid(1000, 'red', 150);
    expect(s.state.signals.record).toBe(false);
    const cues = s.bid(2000, 'blue', 160);
    expect(s.state.signals.record).toBe(true);
    expect(cues.map(c => c.id)).toEqual(['record']);
    expect(cues[0].form).toBe('tail');
    expect(cues[0].priority).toBe(1);
  });

  it('re-entry: back after 3+ bids by others and 10s away', () => {
    const s = new LotSim();
    s.nominate(0);
    s.bid(1000, 'red', 50);
    s.bid(5000, 'blue', 60);
    s.bid(8000, 'wolves', 70);
    s.bid(10000, 'blue', 80);
    expect(s.state.signals.reentry).toBe(false);
    s.bid(12000, 'red', 90);
    expect(s.state.signals.reentry).toBe(true);
  });

  it('rating tier by rank in the pool (ties share the better rank)', () => {
    const pool = [89, 89, 88, 88, 87, 87, 86, 86, 85, 85, 84, 84];
    expect(ratingTierOf(89, pool)).toBe('top');
    expect(ratingTierOf(88, pool)).toBe('high'); // 2 of 12 higher
    expect(ratingTierOf(87, pool)).toBe('rest'); // 4 of 12 higher: not in the top third
    expect(ratingTierOf(86, pool)).toBe('rest');
    expect(ratingTierOf(null, pool)).toBe('rest');
    expect(ratingTierOf(90, [])).toBe('rest');
  });

  it('lotContextOf: teams, purse, record, tier, pause', () => {
    const team = (id: string, left: number, members: number) => ({
      id,
      name: id.toUpperCase(),
      wallet: { allocated_tokens: 1000, spent_tokens: 1000 - left },
      members: Array.from({ length: members }, () => ({})),
    });
    const live = {
      settings: { bid_increment: 10, min_starting_bid: 50, max_squad_size: 10, min_squad_size: 7, min_player_acquisition_price: 50, token_budget_per_team: 1000 },
      auction: { status: 'paused', current_player_id: 'p9', current_bid: 70, timer_seconds: 30 },
      currentAuctionPlayer: { starting_bid: 60 },
      currentPlayer: { rating: 89 },
      auctionPlayers: [{ player: { rating: 89 } }, { player: { rating: 85 } }, { player: { rating: 84 } }],
      teams: [team('a', 400, 4), team('b', 100, 9)],
      sold: [{ final_price: 120 }, { final_price: 200 }],
      timerEndsAt: 123,
    } as unknown as LiveAuctionState;
    const ctx = lotContextOf(live);
    expect(ctx).toMatchObject({ playerId: 'p9', startingBid: 60, increment: 10, timerSeconds: 30, timerEndsAt: 123, ratingTier: 'top', sessionRecord: 200, soldCount: 2, paused: true });
    // a: 400 left, 4 members, needs 2 more after this one at 50 → 300
    expect(ctx.teams.a).toEqual({ name: 'A', walletLeft: 400, maxBid: 300, slotsLeft: 6 });
    expect(ctx.teams.b).toEqual({ name: 'B', walletLeft: 100, maxBid: 100, slotsLeft: 1 });
  });

  it('?intensity=0|1 override', () => {
    expect(intensityUrlOverride('?intensity=0')).toBe(false);
    expect(intensityUrlOverride('?x=1&intensity=on')).toBe(true);
    expect(intensityUrlOverride('?narrate=1')).toBeNull();
    expect(intensityUrlOverride(null)).toBeNull();
  });
});

/* ------------------------------------------------------------------ heat and levels */

describe('heat and levels', () => {
  it('a quiet lot stays calm, with no callouts', () => {
    const s = new LotSim();
    s.nominate(0);
    s.bid(4000, 'red', 50);
    s.bid(12000, 'blue', 60);
    s.bid(21000, 'red', 70);
    s.until(50000);
    expect(s.maxLevel()).toBe('calm');
    expect(s.cues).toEqual([]);
  });

  it('a fast exchange rises at once (momentum), reaches frenzy with pace, then relaxes', () => {
    const s = new LotSim();
    s.nominate(0);
    s.rally(2000, 1100, 16, ['red', 'blue'], 50);
    const bidAt = (n: number) => 2000 + 1100 * (n - 1);
    expect(s.levelAt(bidAt(2))).toBe('calm');
    expect(s.levelAt(bidAt(3))).toBe('building'); // the 3rd bid of a 1.1s exchange
    expect(s.levelAt(bidAt(5))).toBe('heated'); // the 5th
    expect(s.maxLevel()).toBe('frenzy');
    s.until(60000);
    // Silence: frenzy needs pace, so it drops within seconds; calm about 25s after the last bid.
    expect(s.levelAt(bidAt(16) + 6000)).toBe('heated');
    expect(s.levelAt(bidAt(16) + 26000)).toBe('calm');
    expect(s.levelChanges.length).toBeLessThanOrEqual(6);
  });

  it('a moderate fight is back to calm about 20s after its last bid', () => {
    const s = new LotSim();
    s.nominate(0);
    s.rally(2000, 2000, 6, ['red', 'blue', 'wolves'], 50);
    s.until(40000);
    expect(s.maxLevel()).toBe('building');
    expect(s.levelAt(12000 + 21000)).toBe('calm');
  });

  it('slow lots never start a run, and contest follows pace: three teams every 7s stay calm', () => {
    const s = new LotSim();
    s.nominate(0);
    s.rally(3000, 7000, 6, ['red', 'blue', 'wolves'], 50);
    s.until(60000);
    expect(s.maxLevel()).toBe('calm');
    expect(s.state.peak).toBeLessThan(INTENSITY_DEFAULTS.levels.building[0]);
  });

  it('a slow, expensive duel is heated, never frenzy', () => {
    const s = new LotSim();
    s.nominate(0);
    s.rally(2000, 4000, 10, ['red', 'blue'], 50, 20);
    s.until(60000);
    expect(s.maxLevel()).toBe('heated');
  });

  it('no downgrade inside the 2.5s dwell, one level at a time', () => {
    const s = new LotSim();
    s.nominate(0);
    s.rally(2000, 900, 20, ['red', 'blue', 'wolves', 'hawks'], 50);
    s.until(70000);
    const ch = s.levelChanges;
    for (let i = 1; i < ch.length; i++) {
      const down = levelRank(ch[i].level) < levelRank(ch[i - 1].level);
      if (down) {
        expect(levelRank(ch[i - 1].level) - levelRank(ch[i].level)).toBe(1);
        expect(ch[i].t - ch[i - 1].t).toBeGreaterThanOrEqual(INTENSITY_DEFAULTS.downgradeDwellMs);
      }
    }
    expect(ch.length).toBeLessThanOrEqual(6);
  });

  it('kicks: a statement raise lifts heat at once, capped', () => {
    const s = new LotSim();
    s.nominate(0);
    s.bid(1000, 'red', 50);
    s.until(4000);
    const before = s.state.heat;
    s.bid(4000, 'blue', 110); // 6 increments: statement
    expect(s.state.signals.jumpIncrements).toBe(6);
    expect(s.state.heat - before).toBeCloseTo(INTENSITY_DEFAULTS.kicks.statement, 2);
  });

  it('lull: after a hot spell, the quiet runs down to 11s left: hush (lull cue), the beat before going once; a bid clears it', () => {
    const s = new LotSim({ timerSeconds: 30 });
    s.nominate(0);
    const last = s.rally(2000, 1000, 12, ['red', 'blue', 'wolves'], 50);
    const lastAt = 2000 + 11 * 1000; // the clock ends 30s later
    s.until(lastAt + 18500); // 11.5s left
    expect(s.state.hush).toBe(false);
    s.until(lastAt + 19500); // 10.5s left
    expect(s.state.hush).toBe(true);
    const lull = s.cues.find(c => c.id === 'lull');
    expect(lull?.form).toBe('gap');
    expect(lull!.at - T0).toBeGreaterThanOrEqual(lastAt + 19000);
    expect(lull!.expiresAt - lull!.at).toBe(1500);
    s.bid(lastAt + 20000, 'red', last + 10);
    expect(s.state.hush).toBe(false);
  });

  it('no lull with a short clock (quiet 8s leaves less than 9s)', () => {
    const s = new LotSim({ timerSeconds: 15 });
    s.nominate(0);
    s.rally(2000, 1000, 12, ['red', 'blue', 'wolves'], 50);
    s.until(40000);
    expect(s.cues.some(c => c.id === 'lull')).toBe(false);
  });

  it('no lull after a calm lot', () => {
    const s = new LotSim();
    s.nominate(0);
    s.bid(1000, 'red', 50);
    s.bid(8000, 'blue', 60);
    s.until(30000);
    expect(s.state.hush).toBe(false);
  });

  it('new lot: base restarts at min(0.2, 0.15 x previous peak); peak survives until the nomination; ended lot kept', () => {
    const s = new LotSim();
    s.nominate(0);
    s.rally(2000, 1000, 14, ['red', 'blue', 'wolves'], 50);
    s.until(18000);
    const peak = s.state.peak;
    expect(levelRank(s.state.peakLevel)).toBeGreaterThanOrEqual(2);
    s.sold(18000, 'red', 180);
    expect(s.state.endedLot?.peakLevel).toBe(s.state.peakLevel);
    s.nominate(25000);
    expect(s.state.level).toBe('calm');
    expect(s.state.heat).toBeLessThanOrEqual(Math.min(0.2, 0.15 * peak) + 1e-9);
    expect(s.state.peakLevel).toBe('calm');
    expect(levelRank(s.state.endedLot!.peakLevel)).toBeGreaterThanOrEqual(2);
    expect(s.state.signals.bidCount).toBe(0);
  });

  it('pause freezes the clock (no decay), resume continues', () => {
    const s = new LotSim();
    s.nominate(0);
    s.rally(1000, 1000, 8, ['red', 'blue'], 50);
    s.pause(9000, true);
    const h = s.state.heat;
    const lvl = s.state.level;
    s.until(40000);
    expect(s.state.heat).toBeCloseTo(h, 9);
    expect(s.state.level).toBe(lvl);
    expect(s.state.hush).toBe(false);
    s.pause(40000, false);
    s.until(45000);
    expect(s.state.heat).toBeLessThan(h);
  });

  it('mid-lot seed from currentBids lands close to the live run', () => {
    const live = new LotSim();
    live.nominate(0);
    live.rally(2000, 1000, 8, ['red', 'blue', 'wolves'], 50);
    live.until(12000);
    const tr = new IntensityTracker();
    const bids = live.events
      .filter(e => e.type === 'bid')
      .map(e => (e.type === 'bid' ? e.bid : null)!)
      .reverse(); // newest first, like live.currentBids
    tr.seed({ ...live.ctx }, bids, T0 + 12000);
    expect(tr.state.signals.bidCount).toBe(8);
    expect(tr.state.level).toBe(live.state.level);
    expect(Math.abs(tr.state.heat - live.state.heat)).toBeLessThan(0.08);
    expect(tr.recentCues()).toEqual([]);
  });
});

/* ------------------------------------------------------------------ callout director */

describe('callout director', () => {
  const at = (now: number, o: Partial<DirectorInput> = {}): DirectorInput => ({ now, level: 'calm', hush: false, quietMs: 0, ...o });
  const c = (id: CalloutCandidate['id'], key?: string): CalloutCandidate => ({ id, teams: ['X'], key });

  it('one per line: highest priority wins, then candidate order', () => {
    const d = new CalloutDirector();
    expect(d.choose([c('reentry'), c('statement'), c('record')], at(0))?.id).toBe('record');
    const e = new CalloutDirector();
    expect(e.choose([c('statement'), c('duel')], at(0))?.id).toBe('statement');
  });

  it('budget: at most 3 per lot and 8s between any two', () => {
    const d = new CalloutDirector();
    expect(d.choose([c('statement')], at(0))).not.toBeNull();
    expect(d.choose([c('allIn', 'a')], at(7999))).toBeNull();
    expect(d.choose([c('allIn', 'a')], at(8000))).not.toBeNull();
    expect(d.choose([c('allIn', 'b')], at(16000))).not.toBeNull();
    expect(d.choose([c('allIn', 'c')], at(30000))).toBeNull(); // 3 this lot
    d.newLot();
    expect(d.choose([c('allIn', 'c')], at(40000))).not.toBeNull();
  });

  it('cooldowns and once-rules; a chosen callout is spent', () => {
    const d = new CalloutDirector();
    expect(d.choose([c('statement')], at(0))?.id).toBe('statement');
    expect(d.choose([c('statement')], at(10000))).toBeNull(); // 15s cooldown
    expect(d.choose([c('statement')], at(15000))?.id).toBe('statement');
    expect(d.choose([c('allIn', 'red')], at(30000))?.id).toBe('allIn');
    d.newLot();
    expect(d.choose([c('allIn', 'red')], at(40000))?.id).toBe('allIn'); // once per team per lot
    expect(d.choose([c('firstSale')], at(50000))?.id).toBe('firstSale');
    d.newLot();
    expect(d.choose([c('firstSale')], at(60000))).toBeNull(); // once per session
    expect(d.choose([c('lateBid')], at(70000))?.id).toBe('lateBid');
    expect(d.choose([c('lateBid')], at(85000))).toBeNull(); // 20s cooldown
    expect(d.choose([c('lateBid')], at(90000))?.id).toBe('lateBid');
    expect(d.choose([c('lateBid')], at(120000))).toBeNull(); // 2 per lot
  });

  it('level filter: frenzy passes priority-1 tails only; heated gap lines need 2.5s quiet; hush passes the lull only', () => {
    const d = () => new CalloutDirector();
    expect(d().choose([c('duel'), c('statement')], at(0, { level: 'frenzy' }))).toBeNull();
    expect(d().choose([c('duel'), c('lateBid')], at(0, { level: 'frenzy' }))?.id).toBe('lateBid');
    expect(d().choose([c('milestone')], at(0, { level: 'heated', quietMs: 1000 }))).toBeNull();
    expect(d().choose([c('milestone')], at(0, { level: 'heated', quietMs: 3000 }))?.id).toBe('milestone');
    expect(d().choose([c('milestone')], at(0, { level: 'building' }))?.id).toBe('milestone');
    expect(d().choose([c('statement'), c('lull')], at(0, { hush: true }))?.id).toBe('lull');
    expect(d().choose([c('firstSale')], at(0, { level: 'heated' }))).toBeNull();
    expect(d().choose([{ id: 'record', teams: [], form: 'suffix' }], at(0, { level: 'heated' }))?.form).toBe('suffix');
  });

  it('release: a dropped line gives everything back; a cut line gives back budget and spacing, not its key', () => {
    const d = new CalloutDirector();
    expect(d.choose([c('milestone', 'milestone:2')], at(0), 1)?.id).toBe('milestone');
    expect(d.choose([c('record')], at(1000), 2)).toBeNull(); // 8s spacing
    d.release(1); // dropped: never started
    expect(d.choose([c('record')], at(1000), 2)?.id).toBe('record');
    d.release(2, true); // cut: half heard
    expect(d.choose([c('record')], at(2000), 3)).toBeNull(); // once per lot: not repeated
    expect(d.choose([c('allIn', 'red')], at(2000), 4)?.id).toBe('allIn'); // but no spacing held
    expect(d.choose([c('milestone', 'milestone:2')], at(10000), 5)?.id).toBe('milestone'); // dropped: can come back
  });

  it('suffixes: priority 3 allowed at calm and building, not at heated or frenzy', () => {
    const d = () => new CalloutDirector();
    for (const level of ['calm', 'building'] as const) expect(d().choose([c('firstSale')], at(0, { level }))?.id, level).toBe('firstSale');
    for (const level of ['heated', 'frenzy'] as const) expect(d().choose([c('purseLow', 'p')], at(0, { level })), level).toBeNull();
  });

  it('a gap line still in play when the next bid lands gives its budget back: the record tail is not held by a milestone', () => {
    const s = new LotSim({ sessionRecord: 110, soldCount: 3 });
    s.nominate(0);
    s.bid(1000, 'red', 50);
    s.bid(3000, 'blue', 60);
    s.bid(5000, 'wolves', 70);
    s.bid(7000, 'red', 80);
    s.bid(9000, 'blue', 100); // double the opening price: milestone (gap)
    const ms = s.cues.find(x => x.id === 'milestone');
    expect(ms).toBeTruthy();
    const rec = s.bid(10800, 'wolves', 120); // past the record, 1.8s later
    expect(ms!.released).toBe('dropped');
    expect(rec.map(x => x.id)).toEqual(['record']);
  });

  it('settleCue: spoken stays spent; cut and dropped release', () => {
    const s = new LotSim();
    s.nominate(0);
    s.rally(1000, 1000, 3, ['red', 'blue'], 50);
    const [duel] = s.bid(4000, 'blue', 80);
    expect(duel.id).toBe('duel');
    s.tr.settleCue(duel.serial, 'cut');
    expect(duel.released).toBe('cut');
    s.tr.settleCue(duel.serial, 'spoken'); // late reports are ignored
    expect(duel.released).toBe('cut');
  });

  it('a scripted fight raises at most 3 callouts, 8s apart', () => {
    const s = new LotSim({ sessionRecord: 150, soldCount: 3, wallets: { hawks: 260 } });
    s.nominate(0);
    s.rally(2000, 1500, 6, ['red', 'blue'], 50);
    s.bid(11000, 'wolves', 110);
    s.bid(12500, 'hawks', 170); // statement + record + all in
    s.rally(14000, 2500, 6, ['red', 'hawks'], 180);
    s.until(60000);
    expect(s.cues.length).toBeLessThanOrEqual(3);
    const times = s.cues.map(x => x.at).sort((a, b) => a - b);
    for (let i = 1; i < times.length; i++) expect(times[i] - times[i - 1]).toBeGreaterThanOrEqual(8000);
    expect(s.cues.some(x => x.id === 'record')).toBe(true);
  });

  it('sold suffix: first sale wins a tie with purse low; purse low on a later lot; record carried to the sold line', () => {
    const s = new LotSim();
    const lastSlot = (ctx: LotSim['ctx']) => ({ ...ctx.teams, red: { name: 'Red Titans', walletLeft: 400, maxBid: 300, slotsLeft: 1 } });
    s.nominate(0);
    s.bid(1000, 'red', 50);
    let cues = s.sold(30000, 'red', 50, { soldCount: 1, teams: lastSlot(s.ctx) });
    expect(cues.map(x => [x.id, x.form])).toEqual([['firstSale', 'suffix']]);
    s.nominate(40000);
    s.bid(41000, 'red', 50);
    cues = s.sold(70000, 'red', 50, { teams: lastSlot(s.ctx) });
    expect(cues.map(x => [x.id, x.data?.purse])).toEqual([['purseLow', 'lastSlot']]);
    const r = new LotSim({ sessionRecord: 100, soldCount: 3 });
    r.nominate(0);
    r.bid(1000, 'red', 110);
    cues = r.sold(31000, 'red', 110);
    expect(cues.map(x => [x.id, x.form])).toEqual([['record', 'suffix']]);
  });

  it('unsold risk: a gap line when no bid and 40% or less of the clock left, more than 8s left', () => {
    const s = new LotSim({ timerSeconds: 30 });
    s.nominate(0);
    s.until(17500);
    expect(s.cues).toEqual([]);
    s.until(18500);
    expect(s.cues.map(x => x.id)).toEqual(['unsoldRisk']);
    expect(s.cues[0].seq).toBeNull();
  });
});
