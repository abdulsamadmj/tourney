/**
 * The auctioneer's script: an energetic auctioneer-commentator. Short, punchy lines (each under
 * ~3s of speech), 2-4 variants per moment, and energy that rises through a lot: a calm,
 * authoritative opening, quicker calls as the bidding heats up, a lift on big jumps, urgency in
 * the last seconds and a big finish on the hammer.
 *
 * Pure functions so tracks can override any moment (`experience.announcer`) and tests can check
 * every line. Every context carries the raw number and its spoken form (`price`), so an override
 * never has to spell numbers itself.
 *
 * Bid calls and the hammer use the price as its own clip part ("Seventy!") and team parts that
 * don't contain a price ("Blue Thunder in!", "To Red Titans!"), so the neural voice renders each
 * price and team phrase once and reuses it for every lot.
 *
 * Variant choice is deterministic where it can be (keyed by price step or lot number) so the
 * neural voice can render likely lines ahead of time (see plan.ts) and still never say the same
 * variant twice in a row.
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

/**
 * Auctioneer number calls: 60 → "sixty", 100 → "a hundred", 150 → "one-fifty",
 * 105 → "one-oh-five", 200 → "two hundred", 1000 → "a thousand", 1250 → "twelve-fifty".
 */
export function callWords(n: number): string {
  const v = Math.round(n);
  if (v < 100 || v >= 10000) return numberWords(v, { casual: true });
  if (v % 1000 === 0) return v === 1000 ? 'a thousand' : `${numberWords(v / 1000)} thousand`;
  if (v % 100 === 0) return v === 100 ? 'a hundred' : `${numberWords(v / 100)} hundred`;
  const head = Math.floor(v / 100);
  const tail = v % 100;
  return `${numberWords(head)}-${tail < 10 ? `oh-${numberWords(tail)}` : numberWords(tail)}`;
}

/** Spoken price for bid calls and the hammer. */
export const bidWords = callWords;
export const priceWords = callWords;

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

type NoCtx = Record<string, never>;

/** Context per moment. */
export interface MomentCtx {
  nominate: NominateCtx;
  firstBid: BidCtx;
  bid: BidCtx;
  war: BidCtx;
  jump: BidCtx;
  burst: BidCtx;
  goingOnce: TeamAmountCtx;
  goingTwice: TeamAmountCtx;
  lastCall: { amount: number; price: string };
  sold: SoldCtx;
  unsold: { name: string };
  pause: NoCtx;
  resume: NoCtx;
  end: NoCtx;
  test: NoCtx;
}

export type ScriptMoment = keyof MomentCtx;

/**
 * One function per moment; each returns 1-4 variants.
 *  - nominate: a new lot (calm, authoritative)
 *  - firstBid: opening bid · bid: a normal raise · war: 4th+ bid on a lot (the bidding war)
 *  - jump: a raise of 3+ increments · burst: 3+ bids in 2s (latest amount and team only)
 *  - goingOnce / goingTwice: ~6s / ~3s left, a bid stands, no new bid since
 *  - lastCall: ~6s left and nobody has bid · sold · unsold · pause · resume
 *  - end: ring empty, nobody left · test: the "Test voice" button
 */
export type AnnouncerScript = { [K in ScriptMoment]: (c: MomentCtx[K]) => string[] };

export const defaultAnnouncerScript: AnnouncerScript = {
  nominate: ({ lotWords, name, position, price }) => {
    const lot = lotWords ? `Lot ${lotWords}.|` : '';
    const who = position ? `${name}, ${position}.` : `${name}.`;
    return [
      `${lot}${who}|We start at ${price}.`,
      lotWords ? `Next up, lot ${lotWords}!|${who}|Opening at ${price}.` : `Next up!|${who}|Opening at ${price}.`,
      position ? `${lot}${name}, ${withArticle(position)}.|Who'll give me ${price}?` : `${lot}${name}.|Who'll give me ${price}?`,
    ];
  },
  firstBid: ({ team, price }) => [`${price}!|${team} get us going!`, `${price}!|${team}. We're away!`, `${price}!|${team} open the bidding!`],
  bid: ({ team, price, previousTeam }) =>
    previousTeam === team
      ? [`${price}!|${team} again!`, `${price}!|Still ${team}!`]
      : [`${price}!|${team} in!`, `${price}!|${team}!`, `${price}!|${team} take the lead!`],
  war: ({ team, price }) => [`${price}!|${team}, the bidding's alive!`, `${price}!|${team} won't back down!`, `${price}!|${team}! Here we go!`],
  jump: ({ team, price }) => [`${price}!|What a jump from ${team}!`, `${price}!|${team} mean business!`, `${price}!|${team} want this one!`],
  burst: ({ team, price }) => [`${price}!|${team}!`],
  goingOnce: ({ price }) => [`Going once…`, `${price},|going once…`, `Going once,|at ${price}…`],
  goingTwice: () => [`Going twice…`, `Going twice!|Last chance!`, `Fair warning…|going twice…`],
  lastCall: ({ price }) => [`Any bid at ${price}?|Last call!`, `${price} to start.|Anyone?`],
  sold: ({ team, name, price }) =>
    team
      ? [`Sold!|${team}!|${price}!|What a signing!`, `Sold!|To ${team}!|${price}!`, `Sold!|${team} get their player!|${price}!`]
      : [`Sold!|${name}!|${price}!`, `Sold!|${price}!`],
  unsold: ({ name }) => [`No takers!|${name} passes.`, `No bids.|${name} goes unsold.`, `Nothing doing.|${name} passes.`],
  pause: () => [`We'll take a short pause.`, `Short break, everyone.|Back in a moment.`, `Let's take a breather.`],
  resume: () => [`And we're back!`, `We're back!|Let's go!`, `Back to the action!`],
  end: () => [`That's the end of the auction!|Thank you, all!`, `And that's the auction done!|What a night!`],
  test: () => [`Lot one, Marcus Vance.|We open at fifty.`],
};

/**
 * Delivery speed per moment (neural voice speed / Web Speech rate multiplier): a calm opening,
 * brisk bid calls, the countdown and the hammer in between.
 */
export const MOMENT_SPEED: Record<ScriptMoment, number> = {
  nominate: 1,
  // One brisk pace for every bid call so the price clips ("Seventy!") are shared across them;
  // the energy of a war / jump / burst is in the words.
  firstBid: 1.1,
  bid: 1.1,
  war: 1.1,
  jump: 1.1,
  burst: 1.1,
  goingOnce: 1,
  goingTwice: 1.04,
  lastCall: 1.02,
  sold: 1.1, // same pace as bid calls: "Sold!" + the price clip are shared
  unsold: 0.98,
  pause: 0.98,
  resume: 1.04,
  end: 1,
  test: 1,
};

/** Per-track flavour (`AuctionExperience.announcer`): override any moment, plus voice tuning. */
export type AnnouncerFlavour = Partial<AnnouncerScript> & {
  /** Speech rate multiplier (default 1.0; keep 0.9-1.1). */
  rate?: number;
  /** Browser-voice pitch (default 0.85; lower = deeper). */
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

/** A line ready to speak. */
export interface Line {
  /** Full line (parts joined by spaces). */
  text: string;
  /**
   * Clip parts (split on "|" in the script): the neural voice renders each part once and joins
   * them, so shared parts ("Seventy!", "Blue Thunder in!", "Sold!") are reused across lots and
   * can be rendered ahead. Lines without "|" are one part.
   */
  parts: string[];
  moment: ScriptMoment;
  /** Delivery speed (1 = normal). */
  speed: number;
  /** Short form from parts that are usually rendered already (sold: "Sold!" + the price). */
  alt?: string[];
}

/** Split a script string on "|" into capitalised clip parts. */
export function splitParts(raw: string): string[] {
  return raw
    .split('|')
    .map(p => capitalise(p))
    .filter(Boolean);
}

/**
 * Picks a variant per moment, never the same variant index twice in a row for that moment
 * (when there are 2+ variants). With a `key` (price step, lot number) the choice is
 * deterministic, so lines can be predicted and pre-rendered; without one it is random.
 * Inject `rng` for deterministic tests.
 */
export class LinePicker {
  private last = new Map<string, number>();
  constructor(private rng: () => number = Math.random) {}

  /** Variant index that `pick` would choose (no state change). */
  peek(moment: string, count: number, key?: number | null): number {
    if (count <= 1) return 0;
    const prev = this.last.get(moment);
    if (key != null && Number.isFinite(key)) {
      const i = ((Math.round(key) % count) + count) % count;
      return i === prev ? (i + 1) % count : i;
    }
    const i = Math.floor(this.rng() * count) % count;
    if (i !== prev) return i;
    const j = Math.floor(this.rng() * (count - 1)) % (count - 1);
    return j >= (prev ?? 0) ? j + 1 : j;
  }

  pick(moment: string, variants: string[], key?: number | null): string | null {
    const list = variants.filter(v => typeof v === 'string' && v.trim());
    if (!list.length) return null;
    const i = this.peek(moment, list.length, key);
    this.last.set(moment, i);
    return capitalise(list[i]);
  }

  /** Copy (for planning ahead without touching the live rotation). */
  clone(): LinePicker {
    const c = new LinePicker(this.rng);
    this.last.forEach((v, k) => c.last.set(k, v));
    return c;
  }

  reset() {
    this.last.clear();
  }
}

export function capitalise(s: string): string {
  const t = s.trim();
  return t.charAt(0).toUpperCase() + t.slice(1);
}

/** Build the line for a moment (safe: a throwing override falls back to the default script). */
export function scriptLine<K extends ScriptMoment>(
  script: AnnouncerScript,
  picker: LinePicker,
  moment: K,
  ctx: MomentCtx[K] = {} as MomentCtx[K],
  key?: number | null
): Line | null {
  const run = (s: AnnouncerScript) => {
    const out = (s[moment] as (c: MomentCtx[K]) => string[] | string)(ctx);
    return picker.pick(moment, Array.isArray(out) ? out : [out], key);
  };
  let text: string | null = null;
  try {
    text = run(script);
  } catch {
    try {
      text = run(defaultAnnouncerScript);
    } catch {
      text = null;
    }
  }
  if (!text) return null;
  const parts = splitParts(text);
  return parts.length ? { text: parts.join(' '), parts, moment, speed: MOMENT_SPEED[moment] ?? 1 } : null;
}

/* ---------- event → line helpers (pure; used by useAnnouncer, plan.ts and the tests) ---------- */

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
  /** Bids on this lot including this one (default 1). */
  count?: number;
}

/** Big jump = raise of at least this many increments (not on the opening bid). */
export const JUMP_INCREMENTS = 3;
/** Burst = at least this many bids within 2s. */
export const BURST_BIDS = 3;
/** Bidding war = this many bids on one lot (and up). */
export const WAR_BIDS = 4;

/** Which bid moment applies: burst > first > jump > war > bid. */
export function bidMoment(b: BidInfo): 'burst' | 'jump' | 'firstBid' | 'war' | 'bid' {
  if (b.burst >= BURST_BIDS) return 'burst';
  if (b.previousTeam == null) return 'firstBid';
  const inc = b.increment > 0 ? b.increment : 10;
  if (b.delta != null && b.delta / inc >= JUMP_INCREMENTS) return 'jump';
  if ((b.count ?? 1) >= WAR_BIDS) return 'war';
  return 'bid';
}

/** Rotation key for a price: its step in increments (consecutive raises rotate variants). */
export const priceKey = (amount: number, increment: number) => Math.round(amount / (increment > 0 ? increment : 10));

export function bidLine(script: AnnouncerScript, picker: LinePicker, b: BidInfo): Line | null {
  const team = b.team ?? 'in the room';
  const inc = b.increment > 0 ? b.increment : 10;
  const ctx: BidCtx = {
    team,
    amount: b.amount,
    price: bidWords(b.amount),
    previousTeam: b.previousTeam,
    increments: b.delta != null ? b.delta / inc : 1,
  };
  return scriptLine(script, picker, bidMoment(b), ctx, priceKey(b.amount, inc));
}

export function nominateLine(
  script: AnnouncerScript,
  picker: LinePicker,
  p: { lot: number | null; name: string; position: PositionCode | null; amount: number }
): Line | null {
  return scriptLine(
    script,
    picker,
    'nominate',
    {
      lot: p.lot,
      lotWords: p.lot != null && p.lot > 0 ? numberWords(p.lot) : null,
      name: p.name,
      position: positionWord(p.position),
      amount: p.amount,
      price: bidWords(p.amount),
    },
    p.lot ?? null
  );
}

export function soldLine(
  script: AnnouncerScript,
  picker: LinePicker,
  s: { name: string; team: string | null; amount: number },
  increment = 10
): Line | null {
  const line = scriptLine(script, picker, 'sold', { ...s, price: priceWords(s.amount) }, priceKey(s.amount, increment));
  // The price clip ("One-ten!") was rendered for the last bid, "Sold!" once per session.
  if (line) line.alt = ['Sold!', `${capitalise(priceWords(s.amount))}!`];
  return line;
}

export function countdownLine(
  script: AnnouncerScript,
  picker: LinePicker,
  moment: 'goingOnce' | 'goingTwice' | 'lastCall',
  c: { team: string; amount: number },
  increment = 10
): Line | null {
  const ctx = { team: c.team, amount: c.amount, price: bidWords(c.amount) };
  return scriptLine(script, picker, moment, ctx, priceKey(c.amount, increment));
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
