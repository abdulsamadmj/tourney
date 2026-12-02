/**
 * The auctioneer's script: short, punchy lines (each well under ~3.5s of speech), 2-4 variants
 * per moment. Pure functions so tracks can override any of them (`experience.announcer`) and
 * tests can check every line.
 *
 * Every context carries the raw number and its spoken words (`price`), so an override never has
 * to spell numbers itself.
 */
import { numberWords } from './numbers';

export type PositionCode = 'GK' | 'DEF' | 'MID' | 'FWD' | 'ALL_ROUNDER' | string;

const POSITION_WORDS: Record<string, string> = {
  GK: 'goalkeeper',
  DEF: 'defender',
  MID: 'midfielder',
  FWD: 'forward',
  ALL_ROUNDER: 'all-rounder',
};

/** GK → "goalkeeper", ALL_ROUNDER → "all-rounder"; unknown codes are lower-cased; null → null. */
export function positionWord(code: PositionCode | null | undefined): string | null {
  if (!code) return null;
  return POSITION_WORDS[code] ?? code.toLowerCase().replace(/_/g, ' ');
}

/** "a midfielder" / "an all-rounder". */
export function withArticle(word: string): string {
  return /^[aeiou]/i.test(word) ? `an ${word}` : `a ${word}`;
}

/** Spoken price for bid calls ("a hundred and twenty"). */
export const bidWords = (n: number) => numberWords(n, { casual: true });
/** Spoken price for the hammer ("one hundred and fifty"). */
export const priceWords = (n: number) => numberWords(n);

export interface NominateCtx {
  /** 1-based lot number (null when unknown). */
  lot: number | null;
  lotWords: string | null;
  name: string;
  /** Position as a word ("midfielder"), null when unknown. */
  position: string | null;
  amount: number;
  /** Spoken opening price ("sixty"). */
  price: string;
}

export interface TeamAmountCtx {
  team: string;
  amount: number;
  price: string;
}

export interface BidCtx extends TeamAmountCtx {
  /** Team that led before (null on the opening bid). */
  previousTeam: string | null;
  /** Raise expressed in bid increments (1 = a normal raise). */
  increments: number;
}

export interface SoldCtx {
  name: string;
  /** Winning team (null if unknown). */
  team: string | null;
  amount: number;
  price: string;
}

/**
 * One function per moment; each returns 1-4 variants (one is picked at random, never the same
 * variant twice in a row for the same moment).
 */
export interface AnnouncerScript {
  nominate(c: NominateCtx): string[];
  /** Opening bid on a lot. */
  firstBid(c: TeamAmountCtx): string[];
  /** A normal raise. */
  bid(c: BidCtx): string[];
  /** A raise of 3+ increments. */
  jump(c: BidCtx): string[];
  /** Rapid bidding (3+ bids in 2s): latest amount and team only. */
  burst(c: TeamAmountCtx): string[];
  /** ~6s left, a bid stands, no new bid since. */
  goingOnce(c: TeamAmountCtx): string[];
  /** ~3s left, a bid stands, no new bid since. */
  goingTwice(c: TeamAmountCtx): string[];
  /** ~6s left and nobody has bid yet. */
  lastCall(c: { amount: number; price: string }): string[];
  sold(c: SoldCtx): string[];
  unsold(c: { name: string }): string[];
  pause(): string[];
  resume(): string[];
  /** Ring empty and no players left. */
  end(): string[];
  /** "Test voice" button. */
  test(): string[];
}

export const defaultAnnouncerScript: AnnouncerScript = {
  nominate: ({ lotWords, name, position, price }) => {
    const lot = lotWords ? `Lot ${lotWords}. ` : '';
    const who = position ? `${name}, ${position}.` : `${name}.`;
    return [
      `${lot}${who} We open at ${price}.`,
      `${lot}${who} Who'll start me at ${price}?`,
      lotWords ? `Next up, lot ${lotWords}. ${who} Opening at ${price}.` : `Next up. ${who} Opening at ${price}.`,
      position ? `${lot}${name}, ${withArticle(position)}. Starting at ${price}.` : `${lot}${name}. Starting at ${price}.`,
    ];
  },
  firstBid: ({ team, price }) => [
    `${price}, ${team}. We're away.`,
    `${price}, ${team}. We're off.`,
    `Opening bid, ${price}. ${team}.`,
    `${team} open at ${price}.`,
  ],
  bid: ({ team, price, previousTeam }) =>
    previousTeam === team
      ? [`${price}, ${team} again.`, `${price}. Still ${team}.`]
      : [`${price}, ${team}.`, `${price}, in the room, ${team}.`, `${price}. ${team} take the lead.`, `${price}, with ${team}.`],
  jump: ({ team, price }) => [
    `A jump to ${price}! ${team} mean business.`,
    `${price}! A big jump from ${team}.`,
    `Straight to ${price}! ${team} want this one.`,
  ],
  burst: ({ team, price }) => [`${price}, ${team}.`],
  goingOnce: ({ team, price }) => [`Going once…`, `At ${price}, going once…`, `${team}, at ${price}. Going once…`],
  goingTwice: ({ price }) => [`Going twice…`, `Going twice, at ${price}…`, `Fair warning. Going twice…`],
  lastCall: ({ price }) => [`Any bid at ${price}? Last call.`, `${price} to start. Anyone?`],
  sold: ({ team, name, price }) =>
    team
      ? [`Sold! To ${team}, for ${price}.`, `Sold! ${name} goes to ${team}, for ${price}.`, `Sold, to ${team}! ${price}.`]
      : [`Sold! ${name}, for ${price}.`, `Sold, for ${price}.`],
  unsold: ({ name }) => [`No takers. ${name} passes.`, `No bids. ${name} goes unsold.`, `Nothing doing. ${name} passes.`],
  pause: () => [`We'll take a short pause.`, `A short pause, everyone.`, `Let's take a breather.`],
  resume: () => [`And we're back.`, `We're back. Let's go.`, `Back to the action.`],
  end: () => [`That's the end of the auction.`, `And that's the auction done. Thank you, all.`],
  test: () => [`Lot one, Marcus Vance. We open at fifty.`],
};

export type ScriptMoment = keyof AnnouncerScript;

/** Per-track flavour (`AuctionExperience.announcer`): override any moment, plus voice tuning. */
export type AnnouncerFlavour = Partial<AnnouncerScript> & {
  /** Speech rate (default 1.0; keep 0.9-1.1). */
  rate?: number;
  /** Speech pitch (default 0.85; lower = deeper). */
  pitch?: number;
  /** Delay before the "Sold!" line so it lands on your ceremony's impact (default 450ms). */
  soldDelayMs?: number;
};

/** Merge a track's overrides over the default script (non-function keys ignored). */
export function resolveScript(flavour?: AnnouncerFlavour | null): AnnouncerScript {
  if (!flavour) return defaultAnnouncerScript;
  const merged: AnnouncerScript = { ...defaultAnnouncerScript };
  (Object.keys(defaultAnnouncerScript) as ScriptMoment[]).forEach(k => {
    const fn = flavour[k];
    if (typeof fn === 'function') (merged as unknown as Record<string, unknown>)[k] = fn;
  });
  return merged;
}

/**
 * Picks a random variant per moment, never the same variant index twice in a row for that
 * moment (when there are 2+ variants). Inject `rng` for deterministic tests.
 */
export class LinePicker {
  private last = new Map<string, number>();
  constructor(private rng: () => number = Math.random) {}

  pick(moment: string, variants: string[]): string | null {
    const list = variants.filter(v => typeof v === 'string' && v.trim());
    if (!list.length) return null;
    const prev = this.last.get(moment);
    let i = Math.floor(this.rng() * list.length) % list.length;
    if (list.length > 1 && i === prev) {
      // Choose uniformly among the others.
      const j = Math.floor(this.rng() * (list.length - 1)) % (list.length - 1);
      i = j >= (prev ?? 0) ? j + 1 : j;
    }
    this.last.set(moment, i);
    return capitalise(list[i]);
  }

  reset() {
    this.last.clear();
  }
}

function capitalise(s: string): string {
  const t = s.trim();
  return t.charAt(0).toUpperCase() + t.slice(1);
}

/** Build the spoken line for a moment (safe: a throwing override yields null). */
export function scriptLine<K extends ScriptMoment>(
  script: AnnouncerScript,
  picker: LinePicker,
  moment: K,
  ...args: Parameters<AnnouncerScript[K]>
): string | null {
  try {
    const fn = script[moment] as (...a: unknown[]) => string[] | string;
    const out = fn(...(args as unknown[]));
    return picker.pick(moment, Array.isArray(out) ? out : [out]);
  } catch {
    try {
      const fn = defaultAnnouncerScript[moment] as (...a: unknown[]) => string[];
      return picker.pick(moment, fn(...(args as unknown[])));
    } catch {
      return null;
    }
  }
}

/* ---------- event → line helpers (pure; used by useAnnouncer and the tests) ---------- */

export interface BidInfo {
  amount: number;
  team: string | null;
  previousTeam: string | null;
  /** amount − previous amount (null when unknown). */
  delta: number | null;
  /** Bid increment from tournament settings (default 10). */
  increment: number;
  /** Bids in the last 2000ms including this one. */
  burst: number;
}

/** Big jump = raise of at least this many increments (not on the opening bid). */
export const JUMP_INCREMENTS = 3;
/** Burst = at least this many bids within 2s. */
export const BURST_BIDS = 3;

/** Which bid moment applies: burst beats jump beats first/normal. */
export function bidMoment(b: BidInfo): 'burst' | 'jump' | 'firstBid' | 'bid' {
  if (b.burst >= BURST_BIDS) return 'burst';
  if (b.previousTeam == null) return 'firstBid';
  const inc = b.increment > 0 ? b.increment : 10;
  if (b.delta != null && b.delta / inc >= JUMP_INCREMENTS) return 'jump';
  return 'bid';
}

export function bidLine(script: AnnouncerScript, picker: LinePicker, b: BidInfo): string | null {
  const team = b.team ?? 'in the room';
  const inc = b.increment > 0 ? b.increment : 10;
  const ctx: BidCtx = {
    team,
    amount: b.amount,
    price: bidWords(b.amount),
    previousTeam: b.previousTeam,
    increments: b.delta != null ? b.delta / inc : 1,
  };
  return scriptLine(script, picker, bidMoment(b), ctx);
}

export function nominateLine(
  script: AnnouncerScript,
  picker: LinePicker,
  p: { lot: number | null; name: string; position: PositionCode | null; amount: number }
): string | null {
  return scriptLine(script, picker, 'nominate', {
    lot: p.lot,
    lotWords: p.lot != null && p.lot > 0 ? numberWords(p.lot) : null,
    name: p.name,
    position: positionWord(p.position),
    amount: p.amount,
    price: bidWords(p.amount),
  });
}

export function soldLine(script: AnnouncerScript, picker: LinePicker, s: { name: string; team: string | null; amount: number }): string | null {
  return scriptLine(script, picker, 'sold', { ...s, price: priceWords(s.amount) });
}

/** Seconds left at which the countdown calls fire. */
export const GOING_ONCE_AT = 6;
export const GOING_TWICE_AT = 3;

export interface CountdownCallState {
  /** Which call is due. */
  call: 'once' | 'twice';
  auctionActive: boolean;
  hasPlayer: boolean;
  /** A sold/unsold ceremony is on screen. */
  inCeremony: boolean;
  /** A bid stands on the lot. */
  hasLeader: boolean;
  /** ms since the last bid (Infinity if none). */
  sinceLastBidMs: number;
  /** ms between the moment this call was scheduled for and now (late timers are stale). */
  lateMs: number;
}

/**
 * Countdown-call rules: only while the lot is live, never during a ceremony, only if no bid
 * landed since the call was scheduled (the timer restarts on every bid anyway; this also covers a
 * bid racing the timeout), never more than ~600ms late. Without a standing bid only "once"
 * fires, as a last call.
 */
export function countdownMoment(s: CountdownCallState): 'goingOnce' | 'goingTwice' | 'lastCall' | null {
  if (!s.auctionActive || !s.hasPlayer || s.inCeremony) return null;
  if (s.lateMs > 600) return null;
  const minGap = s.call === 'once' ? 1500 : 1000;
  if (s.sinceLastBidMs < minGap) return null;
  if (!s.hasLeader) return s.call === 'once' ? 'lastCall' : null;
  return s.call === 'once' ? 'goingOnce' : 'goingTwice';
}
