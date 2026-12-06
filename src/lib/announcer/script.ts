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
import type { CalloutId, Cue, CueData, CueForm, IntensityLevel } from '@/features/auction/live/intensity';
import { numberWords } from './numbers';
import type { MatchMomentId } from './matchScript';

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

/**
 * Narration intensity on a line's context. All absent when intensity is off (`?intensity=0`, the
 * "Read the room" pref off): the script then says exactly today's lines.
 */
export interface IntensityCtx {
  /** Level when the line is built. */
  level?: IntensityLevel;
  /** The room went quiet after a fight (relaxed delivery, hush countdown forms). */
  hush?: boolean;
  /** Hottest level reached on this lot (countdown calls, the sold line). */
  peakLevel?: IntensityLevel;
}

export interface TeamAmountCtx extends IntensityCtx {
  team: string;
  amount: number;
  price: string;
}

export interface BidCtx extends TeamAmountCtx {
  /** Team that led before (null on the opening bid). */
  previousTeam: string | null;
  /** Raise expressed in bid increments (1 = a normal raise). */
  increments: number;
  /** Bids on this lot including this one (the frenzy chant names the team every third call). */
  count?: number;
  /** Bids in the last 2s including this one (2+: a quick exchange, see `QUICK_BID_POOLS`). */
  burst?: number;
}

export interface SoldCtx extends IntensityCtx {
  name: string;
  /** Winning team (null if unknown). */
  team: string | null;
  amount: number;
  price: string;
}

/**
 * Context for a storyline callout (one script moment per `CalloutId`). Tails and suffixes are
 * price-free parts joined to a bid / sold line; gap lines are said on their own. Never a rating or
 * a statistic.
 */
export interface CalloutCtx {
  /** Subject team (bidder, winner), null for generic callouts. */
  team: string | null;
  /** Team names, the subject first (duel: both sides). */
  teams: string[];
  /** Price on the lot when raised (unsold risk: the opening price). */
  amount: number;
  price: string;
  level: IntensityLevel | null;
  form: CueForm;
  data: CueData;
}

type NoCtx = Record<string, never>;

/** Context per moment (the callout moments are added in `MomentCtx`). */
export interface BaseMomentCtx {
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

/** Context per moment, callouts included (`record`, `lateBid`, … see `CalloutId`). */
export type MomentCtx = BaseMomentCtx & { [K in CalloutId]: CalloutCtx };

export type ScriptMoment = keyof MomentCtx;
/** Bid-call moments (each has per-level pools). */
export type BidMoment = 'firstBid' | 'bid' | 'war' | 'jump' | 'burst';

/**
 * One function per moment; each returns 1-4 variants.
 *  - nominate: a new lot (calm, authoritative)
 *  - firstBid: opening bid · bid: a normal raise · war: 4th+ bid on a lot (the bidding war)
 *  - jump: a raise of 3+ increments · burst: 3+ bids in 2s (latest amount and team only)
 *  - goingOnce / goingTwice: ~6s / ~3s left, a bid stands, no new bid since
 *  - lastCall: ~6s left and nobody has bid · sold · unsold · pause · resume
 *  - end: ring empty, nobody left · test: the "Test voice" button
 *  - callouts (`record`, `lateBid`, `allIn`, `statement`, `newEntrant`, `duel`, `lull`,
 *    `unsoldRisk`, `reentry`, `milestone`, `firstSale`, `purseLow`): see `DEFAULT_CALLOUTS`
 */
export type AnnouncerScript = { [K in ScriptMoment]: (c: MomentCtx[K]) => string[] };

/* ------------------------------------------------------------------ intensity pools */

/**
 * Variants per intensity level, plus `hush` (the room went quiet after a fight). A missing key
 * falls back to today's lines, so intensity off (no level on the context) sounds exactly like before.
 *
 * Copy rules (design 4.1): one "!" per part at most, no capitals for emphasis, no repeated
 * letters, no ratings or statistics, no gendered pronouns, every tail price-free (the price is its
 * own part). Escalation is rhythm and word choice, never volume:
 *  - calm: price + an informative phrase (up to 5 words after the price), full stops
 *  - building: price + a short phrase (up to 4 words)
 *  - heated: price + a punchy tail (at most 2 words: the team name alone or a short tag), because a
 *    fast exchange cuts anything longer
 *  - frenzy: the price alone, the bare team name on every third call (a burst, 3+ bids in 2s, is the
 *    price alone at heated and frenzy: the next bid would cut anything longer)
 * A team can't outbid itself, so every bid is a lead change and no variant says "again" or "still".
 */
export type LevelPool<C> = Partial<Record<IntensityLevel | 'hush', (c: C) => string[]>>;

/** Pool for a context: `hush` first when set, then the level; null = use today's lines. */
export function poolFor<C extends IntensityCtx>(pools: LevelPool<C>, c: C, by: 'level' | 'peakLevel' = 'level'): string[] | null {
  const fn = (c.hush && pools.hush) || (c[by] ? pools[c[by]!] : undefined);
  if (!fn) return null;
  const out = fn(c);
  return out.length ? out : null;
}

/** Frenzy chant: price only, the bare team name every third call. */
const chant = ({ price, team, count }: BidCtx) => ((count ?? 0) % 3 === 0 ? [`${price}!|${team}!`] : [`${price}!`]);

export const BID_LEVEL_POOLS: Record<BidMoment, LevelPool<BidCtx>> = {
  firstBid: {
    calm: ({ price, team }) => [`${price}!|${team} get us going!`, `${price}!|${team} open the bidding.`, `${price}!|And ${team} are away.`, `${price}!|${team} open. Who'll follow?`],
    building: ({ price, team }) => [`${price}!|${team} open up!`, `${price}!|${team} kick off!`, `${price}!|${team} lead off!`],
    heated: ({ price, team }) => [`${price}!|${team}!`, `${price}!|We're away!`, `${price}!|Straight in!`],
    frenzy: ({ price, team }) => [`${price}!|${team}!`],
  },
  bid: {
    calm: ({ price, team }) => [`${price}!|${team} take the lead.`, `${price}!|${team} go in front.`, `${price}!|And ${team} take over.`, `${price}!|${team} step up.`],
    building: ({ price, team }) => [`${price}!|${team}!`, `${price}!|${team} step up!`, `${price}!|${team} press on!`, `${price}!|Up it goes!`],
    heated: ({ price, team }) => [`${price}!|${team}!`, `${price}!|Hit back!`, `${price}!|Straight back!`, `${price}!|Right back!`],
    frenzy: chant,
  },
  war: {
    calm: ({ price, team }) => [`${price}!|${team}, the bidding's alive!`, `${price}!|${team} won't back down!`, `${price}!|${team} keep it going!`, `${price}!|${team} stay in it.`],
    building: ({ price, team }) => [`${price}!|${team} push on!`, `${price}!|${team} dig in!`, `${price}!|Bidding's alive!`, `${price}!|${team} fight on!`],
    heated: ({ price, team }) => [`${price}!|${team}!`, `${price}!|Game on!`, `${price}!|Fight on!`, `${price}!|Relentless!`],
    frenzy: chant,
  },
  jump: {
    calm: ({ price, team }) => [`${price}!|Big move from ${team}!`, `${price}!|${team} mean business!`, `${price}!|${team} want this one!`, `${price}!|${team} go big.`],
    building: ({ price, team }) => [`${price}!|${team} go big!`, `${price}!|Big move, ${team}!`, `${price}!|${team} mean it!`],
    heated: ({ price, team }) => [`${price}!|Big jump!`, `${price}!|${team}!`, `${price}!|Big move!`, `${price}!|Leaps ahead!`],
    frenzy: ({ price, team }) => [`${price}!|${team}!`, `${price}!|Big jump!`],
  },
  burst: {
    calm: ({ price, team }) => [`${price}!|${team}!`, `${price}!|${team} take over.`, `${price}!|${team} now lead.`],
    building: ({ price, team }) => [`${price}!|${team}!`, `${price}!|${team} take over!`, `${price}!|Quick fire!`],
    // 3+ bids in 2s: a line longer than the price is cut by the next bid, so hot bursts are the price alone.
    heated: ({ price }) => [`${price}!`],
    frenzy: ({ price }) => [`${price}!`],
  },
};

/**
 * A quick exchange (another bid within the last 2s) at calm or building: the level hasn't caught up
 * yet (heat ramps over a few bids), but a long line would be cut by the next bid, so these are the
 * short forms whatever the level: the price plus the team, or the price alone.
 */
export const QUICK_BID_POOLS: Record<BidMoment, (c: BidCtx) => string[]> = {
  firstBid: ({ price, team }) => [`${price}!|${team}!`],
  bid: ({ price, team }) => [`${price}!|${team}!`, `${price}!`],
  war: ({ price, team }) => [`${price}!|${team}!`, `${price}!`],
  jump: ({ price, team }) => [`${price}!|${team}!`, `${price}!|Big move!`],
  burst: ({ price }) => [`${price}!`],
};

/** Level pool for a bid moment, or the quick forms when the exchange is quick and the level still low. */
function bidPool(m: BidMoment, c: BidCtx): string[] | null {
  if ((c.burst ?? 0) >= 2 && (c.level === 'calm' || c.level === 'building')) return QUICK_BID_POOLS[m](c);
  // Heated and quick with a two-word price ("A hundred", "Two hundred"): a tail would run past the
  // next bid (about 1.1s), so the price alone.
  if ((c.burst ?? 0) >= 2 && c.level === 'heated' && /\s/.test(c.price)) return [`${c.price}!`];
  return poolFor(BID_LEVEL_POOLS[m], c);
}

/**
 * Countdown forms, by the lot's PEAK level (design 4.3): calm lots keep the short forms; after a lot
 * that reached heated the once call carries price and team; `hush` (the fight went quiet) wins over
 * the level and slows down: ellipses, a beat between the parts.
 */
const hotOnce = ({ price, team }: TeamAmountCtx) => [`${price} with ${team}.|Going once…`, `${price} to ${team}…|going once…`, `${team} at ${price}.|Going once…`];
const hotTwice = () => [`Fair warning…|going twice…`, `Going twice,|last chance…`, `Going twice…|fair warning!`];
const hushOnce = ({ price, team }: TeamAmountCtx) => [`${price} with ${team}…|going once…`, `${price}…|${team}…|going once…`, `${team} at ${price}…|going once…`];
const hushTwice = () => [`Fair warning…|going twice…`, `Last chance…|going twice…`, `Going twice…|any advance?`];
export const COUNTDOWN_POOLS: { goingOnce: LevelPool<TeamAmountCtx>; goingTwice: LevelPool<TeamAmountCtx> } = {
  goingOnce: { hush: hushOnce, heated: hotOnce, frenzy: hotOnce },
  goingTwice: { hush: hushTwice, heated: hotTwice, frenzy: hotTwice },
};

/** Sold forms by the lot's peak level: informative when calm, a closing beat after a fight. */
export const SOLD_POOLS: LevelPool<SoldCtx> = {
  calm: ({ team, price }) => (team ? [`Sold!|To ${team}!|${price}!`, `Sold!|${team} get their player!|${price}!`, `Sold!|${team}!|${price}!|What a signing!`] : []),
  building: ({ team, price }) => (team ? [`Sold!|${team}!|${price}!`, `Sold!|To ${team}!|${price}!`, `Sold!|${team} take it!|${price}!|Well bought!`] : []),
  heated: ({ team, price }) =>
    team ? [`Sold!|${team}!|${price}!|What a battle!`, `Sold!|${team} win it!|${price}!`, `Sold!|To ${team}!|${price}!|What a contest!`, `Sold!|${team} prevail!|${price}!|Hard fought!`] : [],
  frenzy: ({ team, price }) =>
    team ? [`Sold!|${team}!|${price}!|What a battle!`, `Sold!|${team}!|${price}!|What a finish!`, `Sold!|${team} win it!|${price}!|Take a bow!`, `Sold!|To ${team}!|${price}!|What a fight!`] : [],
};

const ORDINAL_WORDS: Record<number, string> = { 3: 'Third', 4: 'Fourth', 5: 'Fifth' };

/** How long a callout may be: full (calm), mid (building) or short (heated, frenzy: fast exchanges cut long lines). */
const sizeOf = (c: CalloutCtx): 'full' | 'mid' | 'short' => (c.level === 'heated' || c.level === 'frenzy' ? 'short' : c.level === 'building' ? 'mid' : 'full');
const bySize = (c: CalloutCtx, full: string[], mid: string[], short: string[]) => {
  const s = sizeOf(c);
  return s === 'short' ? short : s === 'mid' ? mid : full;
};

/**
 * Storyline callouts. Tails replace the team part of a bid line, suffixes follow the sold line,
 * gap lines stand alone; tails and suffixes never contain the price. Hot lots get short forms (a
 * heated tail is at most 2 words); calm lots can say more. Never a rating or a statistic.
 * Gap lines are said in a quiet moment, so they lean on ellipses.
 */
export const DEFAULT_CALLOUTS: { [K in CalloutId]: (c: CalloutCtx) => string[] } = {
  record: c =>
    c.form === 'suffix'
      ? bySize(c, [`A new record for the night!`, `A record price tonight!`, `That's a record for the night!`], [`A new record for the night!`, `A record price tonight!`], [`Record price tonight!`, `A new record!`])
      : bySize(c, [`A new record for the night!`, `That's a record for the night!`, `A record price tonight!`, `Record territory!`], [`New record tonight!`, `A record for tonight!`, `Record price!`], [`New record!`, `Record price!`, `A record!`]),
  lateBid: c => {
    const team = c.team ?? 'the room';
    if (c.data.late === 'lateLate')
      return bySize(c, [`Late, late bid!|${team}!`, `Right at the wire!|${team}!`, `With seconds to spare!|${team}!`], [`Late, late bid!`, `Right at the wire!`, `Last gasp!|${team}!`], [`Late, late!`, `Last gasp!`]);
    return bySize(c, [`Late bid from ${team}!`, `A late bid from ${team}!`, `${team} sneak one in!`], [`Late bid, ${team}!`, `Late bid!|${team}!`, `${team} come late!`], [`Late bid!`, `Late push!`, `Late move!`]);
  },
  allIn: c => {
    const team = c.team ?? 'They';
    return bySize(c, [`${team} going all in!`, `${team} are all in!`, `${team} put everything in!`, `${team} are fully committed!`], [`${team} all in!`, `All in, ${team}!`, `Everything in, ${team}!`], [`All in!`, `Everything in!`, `Fully committed!`]);
  },
  statement: c => {
    const team = c.team ?? 'the room';
    return bySize(c, [`A statement from ${team}!`, `${team} make a statement!`, `${team} send a message!`, `A real statement from ${team}!`], [`Statement from ${team}!`, `${team} go huge!`, `A real statement!`], [`Statement!`, `Big statement!`, `Message sent!`]);
  },
  newEntrant: c => {
    const ord = ORDINAL_WORDS[c.data.ordinal ?? 0] ?? 'Another';
    const team = c.team ?? 'New bidder';
    return bySize(c, [`${ord} team in!`, `New bidder!|${team}!`, `${team} join the bidding.`], [`${ord} team in!`, `New bidder!|${team}!`, `${team} join in!`], [`${ord} team!`, `New bidder!`, `Fresh voice!`]);
  },
  // A duel is a fast exchange: short at every size, and no team names (both sides are on screen).
  duel: c =>
    (c.data.beat ?? 4) >= 8
      ? bySize(c, [`Neither side blinks!`, `Neither will give way!`, `No one backs down!`, `Neither gives an inch!`], [`Neither side blinks!`, `Neither gives way!`, `No one backs down!`], [`Neither blinks!`, `No retreat!`, `Locked in!`])
      : bySize(c, [`Two-horse race!`, `A duel!`, `Just two left!`, `A two-team race!`], [`Two-horse race!`, `A duel!`, `Just two left!`], [`Two-horse race!`, `A duel!`, `Just two!`]),
  lull: () => [`Silence in the room…`, `Not a sound…`, `A hush falls…`, `The room holds its breath…`],
  unsoldRisk: ({ price }) => [`Still no bid at ${price}.|Anyone?`, `No bid yet at ${price}.|Who'll start us off?`, `Nothing at ${price} so far.|Anyone?`],
  reentry: c => {
    const team = c.team ?? 'They';
    return bySize(c, [`${team} are back in!`, `${team} come back in!`, `And ${team} return!`, `${team} rejoin the bidding!`], [`${team} are back!`, `${team} return!`, `${team} rejoin!`], [`Back in!`, `They're back!`]);
  },
  milestone: ({ data }) =>
    (data.multiple ?? 2) >= 3
      ? [`Triple the opening price!`, `Three times the opening bid!`, `Three times where we started!`]
      : [`Double the opening price!`, `That's double the opening bid!`, `Twice where we started!`],
  firstSale: c => bySize(c, [`First signing of the night!`, `The first signing of the night!`, `That's the first one off the board!`, `And the first player is signed!`], [`First signing of the night!`, `The first one off the board!`], [`First signing tonight!`, `The first signing!`]),
  purseLow: c => {
    const team = c.team ?? 'them';
    return c.data.purse === 'lastSlot'
      ? bySize(c, [`One slot left for ${team}.`, `${team} have one slot left.`, `Last slot for ${team}.`, `${team} are down to one slot.`], [`One slot left for ${team}.`, `${team} are down to one slot.`], [`One slot left.`, `Down to one slot.`])
      : bySize(c, [`The purse is nearly gone for ${team}.`, `${team} are running low on funds.`, `Not much purse left for ${team}.`, `${team} are nearly out of purse.`], [`The purse is nearly gone for ${team}.`, `${team} are running low.`], [`Purse nearly gone.`, `Running low on purse.`]);
  },
};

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
  firstBid: c =>
    bidPool('firstBid', c) ?? [`${c.price}!|${c.team} get us going!`, `${c.price}!|${c.team}. We're away!`, `${c.price}!|${c.team} open the bidding!`],
  bid: c => bidPool('bid', c) ?? [`${c.price}!|${c.team} in!`, `${c.price}!|${c.team}!`, `${c.price}!|${c.team} take the lead!`],
  war: c => bidPool('war', c) ?? [`${c.price}!|${c.team}, the bidding's alive!`, `${c.price}!|${c.team} won't back down!`, `${c.price}!|${c.team}! Here we go!`],
  jump: c => bidPool('jump', c) ?? [`${c.price}!|What a jump from ${c.team}!`, `${c.price}!|${c.team} mean business!`, `${c.price}!|${c.team} want this one!`],
  burst: c => bidPool('burst', c) ?? [`${c.price}!|${c.team}!`],
  goingOnce: c => poolFor(COUNTDOWN_POOLS.goingOnce, c, 'peakLevel') ?? [`Going once…`, `${c.price},|going once…`, `Going once,|at ${c.price}…`],
  goingTwice: c => poolFor(COUNTDOWN_POOLS.goingTwice, c, 'peakLevel') ?? [`Going twice…`, `Going twice!|Last chance!`, `Fair warning…|going twice…`],
  lastCall: ({ price }) => [`Any bid at ${price}?|Last call!`, `${price} to start.|Anyone?`],
  sold: c =>
    poolFor(SOLD_POOLS, c, 'peakLevel') ??
    (c.team
      ? [`Sold!|${c.team}!|${c.price}!|What a signing!`, `Sold!|To ${c.team}!|${c.price}!`, `Sold!|${c.team} get their player!|${c.price}!`]
      : [`Sold!|${c.name}!|${c.price}!`, `Sold!|${c.price}!`]),
  unsold: ({ name }) => [`No takers!|${name} passes.`, `No bids.|${name} goes unsold.`, `Nothing doing.|${name} passes.`],
  pause: () => [`We'll take a short pause.`, `Short break, everyone.|Back in a moment.`, `Let's take a breather.`],
  resume: () => [`And we're back!`, `We're back!|Let's go!`, `Back to the action!`],
  end: () => [`That's the end of the auction!|Thank you, all!`, `And that's the auction done!|What a night!`],
  test: () => [`Lot one, Marcus Vance.|We open at fifty.`],
  ...DEFAULT_CALLOUTS,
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
  // Tails and suffixes join a bid / sold line, so they render at that line's pace (1.1).
  record: 1.1,
  lateBid: 1.1,
  allIn: 1.1,
  statement: 1.1,
  newEntrant: 1.1,
  duel: 1.1,
  reentry: 1.1,
  firstSale: 1.1,
  purseLow: 1.1,
  // Gap lines stand alone.
  lull: 0.98,
  unsoldRisk: 1,
  milestone: 1.04,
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
  /** The moment it was built for (auction script, or the match-day script: matchScript.ts). */
  moment: ScriptMoment | MatchMomentId;
  /** Delivery speed (1 = normal). */
  speed: number;
  /** Short form from parts that are usually rendered already (sold: "Sold!" + the price). */
  alt?: string[];
  /** Storyline callout this line carries (a bid tail, a sold suffix, or a color line). */
  callout?: CalloutId;
  /**
   * The line without its callout (bid: price + the normal team phrase; sold: without the suffix).
   * Spoken instead when the callout clip isn't rendered yet: the price is never delayed by a callout.
   */
  plain?: string[];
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
  /** Intensity (absent when off). */
  level?: IntensityLevel;
  hush?: boolean;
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

/** Price clip part of a bid call ("Seventy!"), shared by every bid line and the hammer. */
export const pricePart = (amount: number) => `${capitalise(bidWords(amount))}!`;

/**
 * Bid call. With a `tail` cue (a storyline callout raised by this bid) the callout replaces the
 * team phrase: "One-sixty! Late bid from Golden Hawks!"; `plain` keeps the normal line.
 */
export function bidLine(script: AnnouncerScript, picker: LinePicker, b: BidInfo, tail?: Cue | null): Line | null {
  const team = b.team ?? 'in the room';
  const inc = b.increment > 0 ? b.increment : 10;
  const ctx: BidCtx = {
    team,
    amount: b.amount,
    price: bidWords(b.amount),
    previousTeam: b.previousTeam,
    increments: b.delta != null ? b.delta / inc : 1,
  };
  if (b.level) {
    ctx.level = b.level;
    ctx.count = b.count ?? 1;
    ctx.burst = b.burst;
    if (b.hush) ctx.hush = true;
  }
  const line = scriptLine(script, picker, bidMoment(b), ctx, priceKey(b.amount, inc));
  if (!line || !tail || tail.form !== 'tail') return line;
  const t = calloutLine(script, picker, tail, { level: b.level ?? null, increment: inc });
  if (!t) return line;
  const parts = [pricePart(b.amount), ...t.parts];
  return { ...line, text: parts.join(' '), parts, callout: tail.id, plain: line.parts };
}

/** A storyline callout's parts (tail / suffix) or its standalone line (gap). */
export function calloutLine(
  script: AnnouncerScript,
  picker: LinePicker,
  cue: Pick<Cue, 'id' | 'form' | 'teams' | 'amount' | 'data'>,
  o: { level?: IntensityLevel | null; increment?: number } = {}
): Line | null {
  const ctx: CalloutCtx = {
    team: cue.teams[0] ?? null,
    teams: cue.teams,
    amount: cue.amount,
    price: bidWords(cue.amount),
    level: o.level ?? null,
    form: cue.form,
    data: cue.data ?? {},
  };
  const line = scriptLine(script, picker, cue.id, ctx, priceKey(cue.amount, o.increment ?? 10));
  return line ? { ...line, callout: cue.id } : null;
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

/** Sold line. `peakLevel` picks the hot forms after a fight; a `suffix` cue adds one part. */
export function soldLine(
  script: AnnouncerScript,
  picker: LinePicker,
  s: { name: string; team: string | null; amount: number; peakLevel?: IntensityLevel },
  increment = 10,
  suffix?: Cue | null
): Line | null {
  const ctx: SoldCtx = { name: s.name, team: s.team, amount: s.amount, price: priceWords(s.amount) };
  if (s.peakLevel) ctx.peakLevel = s.peakLevel;
  const line = scriptLine(script, picker, 'sold', ctx, priceKey(s.amount, increment));
  if (!line) return line;
  // The price clip ("One-ten!") was rendered for the last bid, "Sold!" once per session.
  line.alt = ['Sold!', `${capitalise(priceWords(s.amount))}!`];
  if (suffix && suffix.form === 'suffix') {
    const t = calloutLine(script, picker, suffix, { level: s.peakLevel ?? null, increment });
    if (t) {
      const parts = [...line.parts, ...t.parts];
      return { ...line, text: parts.join(' '), parts, callout: suffix.id, plain: line.parts };
    }
  }
  return line;
}

export function countdownLine(
  script: AnnouncerScript,
  picker: LinePicker,
  moment: 'goingOnce' | 'goingTwice' | 'lastCall',
  c: { team: string; amount: number; level?: IntensityLevel; hush?: boolean; peakLevel?: IntensityLevel },
  increment = 10
): Line | null {
  const ctx: TeamAmountCtx = { team: c.team, amount: c.amount, price: bidWords(c.amount) };
  if (c.level) ctx.level = c.level;
  if (c.hush) ctx.hush = true;
  if (c.peakLevel) ctx.peakLevel = c.peakLevel;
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
