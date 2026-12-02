/**
 * Prefetch planner: the lines the narrator is most likely to need next, most likely first, so
 * the neural voice can render them in idle time. Pure (tested): it simulates the variant
 * rotation on a clone of the live picker, so predicted texts match what will be said.
 *
 * Order: the next three prices ("Seventy!") · sold / going once / going twice at the current
 * price · further prices · next-price bid calls for every team but the leader · the next lot's
 * nomination · sold and countdown at the next price · further bid calls · unsold · idle warm-up
 * of every team's bid phrases.
 * The engine renders lines by clip part, so shared parts ("Sold!", "Seventy!") cost once.
 */
import {
  bidLine,
  countdownLine,
  nominateLine,
  scriptLine,
  soldLine,
  MOMENT_SPEED,
  bidWords,
  capitalise,
  splitParts,
  type AnnouncerScript,
  type Line,
  type LinePicker,
  type PositionCode,
} from './script';

export interface PlanInput {
  script: AnnouncerScript;
  /** The live picker (cloned, never mutated). */
  picker: LinePicker;
  increment: number;
  /** All team names. */
  teams: string[];
  /** Current leader (null before the opening bid). */
  leader: string | null;
  /** Current bid, or the starting price before the opening bid. */
  amount: number;
  /** Bids on this lot so far. */
  bidCount: number;
  /** In-ring player (null = ring empty: only the next nomination is planned). */
  player: { name: string } | null;
  /**
   * Next lot to be nominated. The next player is a random draw, so this can be every candidate:
   * all of them are planned while the ring is empty (up to 16), a few while a lot is live.
   */
  next?: NextLot | NextLot[] | null;
  /** Prices ahead to plan for (4 normally, 2 on a weak device). */
  depth?: number;
  /**
   * Plan bid calls: true = full lines, 'amounts' = the price part only (slow device: bids are
   * called by price alone, "Seventy!"), false = none.
   */
  bids?: boolean | 'amounts';
  /** Idle warm-up of every price clip in this range (prices repeat every lot). */
  ladder?: { from: number; to: number } | null;
}

type NextLot = { lot: number; name: string; position: PositionCode | null; amount: number };

/** Candidates planned while the ring is empty / while a lot is live. */
const NEXT_IDLE_MAX = 16;
const NEXT_LIVE_MAX = 3;

export function planLines(p: PlanInput): Line[] {
  const out: Line[] = [];
  const seen = new Set<string>();
  const add = (l: Line | null) => {
    if (l && !seen.has(`${l.speed}|${l.text}`)) {
      seen.add(`${l.speed}|${l.text}`);
      out.push(l);
    }
  };
  const inc = p.increment > 0 ? p.increment : 10;
  const depth = Math.max(1, p.depth ?? 4);
  const bids = p.bids ?? true;

  const nexts = p.next ? (Array.isArray(p.next) ? p.next : [p.next]) : [];
  const nextLot = () => {
    for (const n of nexts.slice(0, p.player ? NEXT_LIVE_MAX : NEXT_IDLE_MAX)) add(nominateLine(p.script, p.picker.clone(), n));
  };

  if (!p.player) {
    nextLot();
    return out;
  }

  // Simulated bid chain: k-th next price, assuming one increment per bid and a lead change each time.
  const chain = p.picker.clone();
  let leader = p.leader;
  let price = p.amount;
  const steps: Array<{ amount: number; lines: Line[] }> = [];
  for (let k = 1; k <= depth; k++) {
    const amount = leader == null && k === 1 ? price : price + inc;
    const lines: Line[] = [];
    const bidders = p.teams.filter(t => t !== leader);
    for (const team of bidders) {
      const l = bidLine(p.script, chain.clone(), {
        amount,
        team,
        previousTeam: leader,
        delta: leader == null ? 0 : inc,
        increment: inc,
        burst: 1,
        count: p.bidCount + k,
      });
      if (l) lines.push(bids === 'amounts' ? { ...l, text: l.parts[0], parts: [l.parts[0]] } : l);
    }
    steps.push({ amount, lines });
    // Advance the rotation as if one of them bid.
    if (bidders.length)
      bidLine(p.script, chain, { amount, team: bidders[0], previousTeam: leader, delta: leader == null ? 0 : inc, increment: inc, burst: 1, count: p.bidCount + k });
    leader = bidders[0] ?? leader;
    price = amount;
  }

  const finish = (amount: number, team: string | null) => {
    if (team) add(soldLine(p.script, p.picker.clone(), { name: p.player!.name, team, amount }, inc));
  };
  const calls = (amount: number, team: string | null) => {
    if (team == null) {
      add(countdownLine(p.script, p.picker.clone(), 'lastCall', { team: 'the room', amount }, inc));
      return;
    }
    add(countdownLine(p.script, p.picker.clone(), 'goingOnce', { team, amount }, inc));
    add(countdownLine(p.script, p.picker.clone(), 'goingTwice', { team, amount }, inc));
  };

  // Price parts for the next prices (raises are often 2-3 increments): short, shared by every
  // bid variant and team, and needed within ~0.7s, so they go first.
  const priceParts: Line[] = [];
  if (bids) {
    const first = p.leader == null ? p.amount : p.amount + inc;
    for (let j = 0; j < depth + 1; j++) {
      const amt = first + j * inc;
      const l = bidLine(p.script, p.picker.clone(), { amount: amt, team: 'x', previousTeam: p.leader ?? 'y', delta: inc, increment: inc, burst: 1, count: 2 });
      if (l && l.parts.length > 1) priceParts.push({ ...l, text: l.parts[0], parts: [l.parts[0]] });
    }
  }
  // Slow device: fewer prices up front and the next lot right after the hammer, so the
  // nomination and the sold line (the lines that matter most) stay in the neural voice.
  const slow = bids === 'amounts';
  priceParts.slice(0, slow ? 2 : 3).forEach(add);
  // The hammer and the countdown at the current price (they may wait ~1.5s, bids can't).
  finish(p.amount, p.leader);
  if (slow) nextLot();
  calls(p.amount, p.leader);
  priceParts.slice(3).forEach(add);
  nextLot();
  // The price ladder from here up (prices repeat every lot; cached clips are skipped): the near
  // end first, then the next team calls, then the rest of the ladder.
  const ladder: Line[] = [];
  if (bids && p.ladder) {
    const lo = Math.max(inc, Math.ceil(Math.max(p.ladder.from, p.amount) / inc) * inc);
    const hi = Math.min(p.ladder.to, lo + inc * 80);
    for (let amt = lo; amt <= hi; amt += inc) {
      const t = `${capitalise(bidWords(amt))}!`;
      ladder.push({ text: t, parts: [t], moment: 'bid', speed: MOMENT_SPEED.bid });
    }
  }
  ladder.slice(0, 8).forEach(add);
  if (bids) steps[0]?.lines.forEach(add);
  // Sold at the next price (whoever bids next), then the countdown there.
  if (steps[0]) {
    p.teams.filter(t => t !== p.leader).forEach(t => finish(steps[0].amount, t));
    calls(steps[0].amount, 'x');
  }
  ladder.slice(8).forEach(add);
  if (bids) steps.slice(1).forEach(s => s.lines.forEach(add));
  if (!p.leader) add(scriptLine(p.script, p.picker.clone(), 'unsold', { name: p.player.name }));
  const planned = out;
  // Idle warm-up: every team's bid / war phrases (constant across lots, so once rendered they turn price-only calls into full lines).
  if (bids === true) {
    for (const team of p.teams) {
      const ctx = { team, amount: 0, price: '', previousTeam: 'x', increments: 1 };
      for (const m of ['bid', 'war'] as const) {
        let variants: string[] = [];
        try {
          variants = p.script[m](ctx);
        } catch {
          variants = [];
        }
        for (const v of variants) {
          const tail = splitParts(v).slice(1);
          if (tail.length) planned.push({ text: tail.join(' '), parts: tail, moment: m, speed: MOMENT_SPEED[m] });
        }
      }
    }
  }
  return planned;
}
