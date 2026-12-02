/**
 * Scripted lots for the demo dock (pure data, tested): the owner presses a button and hears one
 * storyline of the narration intensity feature. Each scenario is a list of bids by team index and
 * raise (in increments over the previous price; the opening bid is the starting price), then the
 * time to wait before the hammer. The runner in `auctionSimulator.ts` plays them in real time.
 */

export type NarrationScenarioId = 'duel' | 'frenzy' | 'lull' | 'record';

export interface ScenarioBid {
  /** ms after the first bid. */
  at: number;
  /** Index into the tournament's teams (wraps). */
  team: number;
  /** Raise over the previous price in increments (ignored on the opening bid). */
  raise: number;
}

export interface BuildInput {
  startingBid: number;
  increment: number;
  /** Highest final price sold so far (null: none). */
  record: number | null;
}

export interface Scenario {
  id: NarrationScenarioId;
  label: string;
  /** What the owner should hear. */
  hears: string;
  bids: ScenarioBid[];
  /** ms after the last bid before the hammer falls. */
  sellAfterMs: number;
  /** The scenario needs this many lots sold already (the record callout needs 3). */
  needsSold: number;
}

export const SCENARIO_IDS: readonly NarrationScenarioId[] = ['duel', 'frenzy', 'lull', 'record'];

/** `count` bids rotating over `teams`, one increment each, `gapMs` apart from `from`. */
function rally(from: number, gapMs: number, count: number, teams: number[], first = 0): ScenarioBid[] {
  return Array.from({ length: count }, (_, i) => ({ at: Math.round(from + i * gapMs), team: teams[(first + i) % teams.length], raise: 1 }));
}

export function buildScenario(id: NarrationScenarioId, o: BuildInput): Scenario {
  switch (id) {
    case 'duel':
      return {
        id,
        label: 'Duel',
        hears: 'Two teams trade a bid every 1.1s: lines shorten, "Two-horse race" once, a hot sold line.',
        bids: rally(0, 1100, 14, [0, 1]),
        sellAfterMs: 3000,
        needsSold: 0,
      };
    case 'frenzy': {
      const slow = rally(0, 800, 8, [0, 1, 2, 3]);
      const fast = rally(8 * 800, 700, 14, [0, 1, 2, 3], 8);
      return {
        id,
        label: 'Frenzy',
        hears: 'Four teams, a bid every 0.7-0.8s: a clean price chant, no clipped words, a hot sold line.',
        bids: [...slow, ...fast],
        sellAfterMs: 3500,
        needsSold: 0,
      };
    }
    case 'lull':
      return {
        id,
        label: 'Lull',
        hears: 'A ten-bid fight, then 30s of silence: "Silence in the room…", a slower going once and twice, then sold.',
        bids: rally(0, 1000, 10, [0, 1]),
        sellAfterMs: 30500,
        needsSold: 0,
      };
    case 'record': {
      const step = Math.max(1, o.increment);
      const past = o.record != null ? Math.max(0, Math.floor((o.record - o.startingBid) / step)) + 2 : 6;
      // A few bids past the record: an earlier callout (the 2x milestone) can delay the tail by a bid or two.
      const n = Math.min(32, Math.max(8, past + 6));
      return {
        id,
        label: 'Record',
        hears: 'A steady climb past the best price of the night: "A new record" with the bid, and again on the sold line.',
        bids: rally(0, 1800, n, [0, 1, 2]),
        // The sold line carries the record again only 8s after the last callout (the director's spacing).
        sellAfterMs: 7000,
        needsSold: 3,
      };
    }
  }
}
