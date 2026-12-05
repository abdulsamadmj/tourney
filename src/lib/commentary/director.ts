/**
 * CommentaryDirector: decides when the commentator talks and what he says, from the auction
 * events, the intensity tracker (level, hush, peak, cues) and the StoryEngine's talking points.
 * Pure (time passed in), deterministic (seeded variant rotation), client-side.
 * docs/design/MALAYALAM_COMMENTARY.md section 2.2.
 *
 * Moments x levels (the plan's table):
 *  - nomination (trimmed to `maxNominateMs` so the opening bid is never held back): calm = intro +
 *    name + base price, a name sentence + position + price, or org + name + price, then a colour
 *    line (a storyline, else the origin or position); building = intro + name + position + price,
 *    then a storyline; heated / frenzy = a short hook + name + position.
 *  - bid: calm = price + team + phrase; building = price + team (a short phrase every other call);
 *    heated = price + team or a short shout (price alone in a quick burst); frenzy = the price
 *    chant, the team every third call. A tracker cue (record, late bid, all in, statement, new
 *    entrant, duel, re-entry) replaces the phrase / team part.
 *  - gap after a bid (3 s quiet): calm = a storyline about the bidders; building = rivalry only.
 *  - countdown (6 s / 3 s left, the English narrator's rules): plain calls; after a hot lot the
 *    once call carries price and team; hush = slower forms.
 *  - sold: by the lot's peak; calm = hammer + price + team sentence + storyline or reaction.
 *  - between lots: one recap storyline (or a breath after a hot lot).
 *  - unsold: sympathy + name + comfort.
 *
 * Budget for commentary (storylines, tracker callouts, recaps): at most 1 per 8 s, 3 per lot
 * (nomination to nomination), none in frenzy, and a colour line must end 400 ms before the next
 * countdown call. Lines the room never heard give their budget back (`settle`).
 *
 * Every part is a phrasebook template filled from the roster, so the output is always inside the
 * inventory (inventory.ts) the voice pipeline rendered.
 *
 * Variant memory (owner: "don't say the same things for at least 5 player biddings"): every
 * template the director says is remembered with the lot it was said on (VariantMemory, kept for
 * the director's life, i.e. the auction session). A pool (moment + level + tags) offers first the
 * variants not said in the last `variantWindowLots` lots (5; picked at random among them), else the
 * least recently said one, so a line never comes back within 5 lots while the pool has enough
 * variants, never twice in one lot before every variant had its turn, and a long bidding war
 * cycles through them. Standalone parts with alternatives (`part.price.rising.2`…) rotate the same
 * way. With `setRendered` the choice is among rendered variants only, under the same rule.
 */
import type { AuctionEvent } from '@/features/auction/live/types';
import { levelRank, type Cue, type IntensityLevel, type IntensityState } from '@/features/auction/live/intensity';
import { GOING_ONCE_AT, GOING_TWICE_AT, countdownMoment } from '@/lib/announcer/script';
import type { CommentaryKind, CommentaryLine, VoiceRef } from './types';
import { PhraseIndex, fillText, slotsOf, type LevelKey, type Moment, type Phrasebook, type SlotValues, type TagValue, type Template } from './phrasebook';
import { ML_POSITION_WORDS, RosterIndex, isPosition, type CommentaryRoster, type RosterPlayer, type RosterTeam } from './roster';
import type { StoryMoment, TalkingPoint } from './story';

/* ------------------------------------------------------------------ public types */

/** Randomiser reveals (from the reveal overlay's queue, not from auction events). */
export type RandomiserEvent =
  | { type: 'randomiserStart'; at: number; total: number }
  | { type: 'randomiserReveal'; at: number; playerId: string; teamId: string; index: number; total: number }
  | { type: 'randomiserEnd'; at: number; total: number };

export type DirectorEvent = AuctionEvent | RandomiserEvent;

/** The part of the StoryEngine the director uses. */
export interface StoryView {
  points(now: number, moment?: StoryMoment): TalkingPoint[];
  spend(id: string, now: number): void;
  release?(id: string, now: number): void;
}

export interface DirectorInput {
  /** Client epoch ms (same clock as event `at` and `timerEndsAt`). */
  now: number;
  /** Tracker state after ingesting the same events (`tracker.state`). */
  intensity: Pick<IntensityState, 'level' | 'hush' | 'peakLevel' | 'signals' | 'endedLot'>;
  /** Tracker cues: those raised by these events (`store.cuesFor(events)`), or fresh gap cues on a tick. */
  cues?: readonly Cue[];
  /** Story talking points (after `story.observe` with the same events). */
  story?: StoryView | null;
  /** When the bid clock hits zero (client ms), null without a timer. */
  timerEndsAt?: number | null;
  /** Auction status is active (countdown calls only then). Default true. */
  active?: boolean;
}

/** A line plus what the speech queue needs to play it without a backlog. */
export interface DirectedLine extends CommentaryLine {
  /** Unique per director (for `settle`). */
  id: number;
  /** When it was decided (client ms). */
  at: number;
  /** Estimated speech time (ms), from the text. */
  estMs: number;
  /** Major lines: start after this delay (the sold line lands on the ceremony). */
  delayMs?: number;
  /** Colour lines: stale after this (never spoken late). */
  expiresAt?: number;
  /** Colour lines: must end by this time (the next countdown call). */
  mustEndBy?: number;
  /** Tracker cue spent by this line (settle it with `tracker.settleCue`). */
  cueSerial?: number;
  /** Story point spent by this line. */
  pointId?: string;
  /** Lot number (counted from 1 per director, at each nomination) the line was said on. */
  lot: number;
  /** Variants that took their turn in the variant memory without being said (an intro dropped for length). */
  skipped?: string[];
}

export type LineOutcome = 'spoken' | 'cut' | 'dropped';

export interface DirectorConfig {
  colourSpacingMs: number;
  colourPerLot: number;
  /** Quiet after a bid before a storyline about the bidders. */
  bidGapQuietMs: number;
  /** A colour line must end this long before the next countdown call. */
  countdownGuardMs: number;
  colourTtlMs: number;
  soldDelayMs: number;
  unsoldDelayMs: number;
  /** Recap this long after the sold / unsold line ends. */
  betweenAfterMs: number;
  /** Expected gap from the hammer to the next draw (auto draw): a recap must end before it. */
  drawGapMs: number;
  /** Nomination lines are trimmed to this (the opening bid may come 3-4 s after the draw). */
  maxNominateMs: number;
  /** A generic recap only after this long without any commentary. */
  idleRecapMs: number;
  goingOnceAtMs: number;
  goingTwiceAtMs: number;
  /** A countdown call more than this late is skipped. */
  countdownLateMs: number;
  /** Randomiser runs longer than this drop the connector ("new home…"). */
  fastRevealThreshold: number;
  /** Variant rotation seed. */
  seed: number;
  /** A variant is not said again within this many lots (the current one included) while others are fresh. */
  variantWindowLots: number;
  /** Random source in [0, 1) for variant choice (tests); default: a generator seeded with `seed`. */
  random?: () => number;
}

export const DIRECTOR_DEFAULTS: DirectorConfig = {
  colourSpacingMs: 8000,
  colourPerLot: 3,
  bidGapQuietMs: 3000,
  countdownGuardMs: 400,
  colourTtlMs: 4000,
  soldDelayMs: 450,
  unsoldDelayMs: 250,
  betweenAfterMs: 500,
  drawGapMs: 8000,
  maxNominateMs: 3400,
  idleRecapMs: 45000,
  goingOnceAtMs: GOING_ONCE_AT * 1000,
  goingTwiceAtMs: GOING_TWICE_AT * 1000,
  countdownLateMs: 600,
  fastRevealThreshold: 10,
  seed: 11,
  variantWindowLots: 5,
};

/* ------------------------------------------------------------------ helpers */

/** Seeded random source in [0, 1) (an LCG, deterministic per seed). */
export function seededRandom(seed = 11): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

/**
 * Which variant (template id) was said on which lot, for the whole auction session. A choice
 * prefers variants not used in the last `windowLots` lots (the current lot included), at random
 * among them; when every variant was used in that window, the least recently used one. In-memory
 * only, deterministic for a given random source.
 */
export class VariantMemory {
  private used = new Map<string, { lot: number; seq: number }>();
  private seq = 0;
  constructor(readonly windowLots = 5) {}

  /** Last use of a variant (lot, and a global order number), if any. */
  lastUse(id: string): { lot: number; seq: number } | undefined {
    return this.used.get(id);
  }

  /** Used in the window ending at `lot` (said on this lot or the `windowLots - 1` before it). */
  recent(id: string, lot: number): boolean {
    const u = this.used.get(id);
    return !!u && lot - u.lot < this.windowLots;
  }

  /** Remember that `id` was said on `lot`. */
  use(id: string, lot: number) {
    this.used.set(id, { lot, seq: ++this.seq });
  }

  /**
   * Index of the variant to say on `lot` among `ids`: a random one of those not used in the window
   * (never-used ones first; one draw from `random`, none when there is a single candidate), else
   * the least recently used.
   */
  choose(ids: readonly string[], lot: number, random: () => number): number {
    if (ids.length <= 1) return 0;
    let fresh: number[] = [];
    ids.forEach((id, i) => {
      if (!this.recent(id, lot)) fresh.push(i);
    });
    const unused = fresh.filter(i => !this.used.has(ids[i]));
    if (unused.length) fresh = unused;
    if (fresh.length === 1) return fresh[0];
    if (fresh.length > 1) return fresh[Math.floor(random() * fresh.length) % fresh.length];
    let best = 0;
    for (let i = 1; i < ids.length; i++) if (this.used.get(ids[i])!.seq < this.used.get(ids[best])!.seq) best = i;
    return best;
  }
}

/**
 * Variant rotation: `choose` applies the session's VariantMemory (no repeat within the lot window,
 * else least recently used); `index` is the plain rotation for shapes (seeded, never the same
 * index twice in a row per pool, like LinePicker).
 */
export class VariantPicker {
  private last = new Map<string, number>();
  readonly random: () => number;
  readonly memory: VariantMemory;
  constructor(seed = 11, opts: { random?: () => number; memory?: VariantMemory; windowLots?: number } = {}) {
    this.random = opts.random ?? seededRandom(seed);
    this.memory = opts.memory ?? new VariantMemory(opts.windowLots);
  }
  index(pool: string, count: number): number {
    if (count <= 1) {
      this.last.set(pool, 0);
      return 0;
    }
    const prev = this.last.get(pool);
    let i = Math.floor(this.random() * count) % count;
    if (i === prev) {
      const j = Math.floor(this.random() * (count - 1)) % (count - 1);
      i = j >= (prev ?? 0) ? j + 1 : j;
    }
    this.last.set(pool, i);
    return i;
  }
  /** Index into `ids` (template ids) for a line on `lot`, by the variant memory. */
  choose(ids: readonly string[], lot: number): number {
    return this.memory.choose(ids, lot, this.random);
  }
  /** Remember the variants a line said. */
  use(ids: readonly string[], lot: number) {
    for (const id of ids) this.memory.use(id, lot);
  }
}

const ML_LETTER = /[അ-ഹ]/g;
const ML_DEAD = /[ക-ഹ]്/g;
const ML_CHILLU = /[ൺ-ൿ]/g;

/**
 * Speech time estimate (ms) for clip parts: about 140 ms a Malayalam syllable (consonants and
 * vowels, minus dead consonants; a chillu counts half), 2.5 syllables a Latin word, 300 ms per
 * ellipsis, 120 ms between parts. Used for the countdown-fit rule and the preview.
 */
export function estimateMs(parts: readonly { text: string }[]): number {
  let ms = 0;
  for (const p of parts) {
    const t = p.text;
    const syl = (t.match(ML_LETTER)?.length ?? 0) - (t.match(ML_DEAD)?.length ?? 0) + 0.5 * (t.match(ML_CHILLU)?.length ?? 0);
    const latin = t.replace(/[ഀ-ൿ]/g, ' ').match(/[A-Za-z]+/g)?.length ?? 0;
    const pauses = (t.match(/\.\.\.|…/g)?.length ?? 0) * 300;
    ms += Math.max(1, syl + latin * 2.5) * 140 + pauses + 120;
  }
  return Math.round(ms + 150);
}

type Part = { text: string; ref: VoiceRef; id: string };
type PickOpts = { freshOnly?: boolean };

const FALLBACK: Record<LevelKey, LevelKey[]> = {
  hush: ['hush', 'calm', 'building'],
  calm: ['calm', 'building', 'heated'],
  building: ['building', 'calm', 'heated'],
  heated: ['heated', 'building', 'frenzy'],
  frenzy: ['frenzy', 'heated', 'building'],
};

interface LotState {
  no: number;
  playerId: string;
  startingBid: number;
  bids: number;
  leader: string | null;
  amount: number;
  lastBidAt: number;
  /** Bid count at which the quiet-gap storyline was considered (once per bid). */
  gapCheckedAt: number;
  storylines: Set<string>;
  fired: { once: number | null; twice: number | null };
}

interface Spend {
  lineId: number;
  at: number;
  lot: number;
  counted: boolean;
  pointId?: string;
  storyline?: string;
}

/* ------------------------------------------------------------------ director */

export class CommentaryDirector {
  readonly cfg: DirectorConfig;
  private idx: PhraseIndex;
  /** Templates by variant group (`part.price.rising` → itself and its `.n` alternatives). */
  private groups = new Map<string, Template[]>();
  private ros: RosterIndex;
  private picker: VariantPicker;
  private serial = 0;
  private lastSeq = 0;
  private lotNo = 0;
  private lot: LotState | null = null;
  private between: { endedAt: number; readyAt: number; peak: IntensityLevel; done: boolean; lot: number } | null = null;
  private spends: Spend[] = [];
  private lastCommentAt = -Infinity;
  private lastTimerAt = -Infinity;
  private paused = false;
  private auctionStarted = false;
  private story: StoryView | null = null;
  /** Only parts with a rendered clip (setRendered); null: every phrasebook part. */
  private rendered: ((ref: VoiceRef, text: string) => boolean) | null = null;
  /** Called with the serial of a tracker cue the director did not voice (give its budget back). */
  onCueDropped: ((serial: number) => void) | null = null;

  constructor(book: Phrasebook, roster: CommentaryRoster, config: Partial<DirectorConfig> = {}) {
    this.cfg = { ...DIRECTOR_DEFAULTS, ...config };
    this.idx = new PhraseIndex(book);
    this.ros = new RosterIndex(roster);
    this.picker = new VariantPicker(this.cfg.seed, { random: this.cfg.random, windowLots: this.cfg.variantWindowLots });
    for (const t of book.templates) {
      const g = t.id.replace(/\.\d+$/, '');
      const list = this.groups.get(g) ?? [];
      list.push(t);
      this.groups.set(g, list);
    }
  }

  /** The session's variant memory (debug, tests). */
  get variants(): VariantMemory {
    return this.picker.memory;
  }

  /** The lot lines are said on now (the open lot, else the last one). */
  private get lotNow(): number {
    return this.lot?.no ?? this.lotNo;
  }

  /** Mid-auction mount / a new live instance: events at or below `seq` are not narrated. */
  resetSeq(seq = 0) {
    this.lastSeq = seq;
  }

  /** Swap the roster (a player added before the auction, after a re-render). */
  setRoster(roster: CommentaryRoster) {
    this.ros = new RosterIndex(roster);
  }

  /**
   * Speak only parts whose clip is rendered (a partial inventory, e.g. the offline demo's small
   * bundle): variants are picked among the rendered ones and a part with no clip is left out of its
   * line, instead of the whole line being skipped by the player. null: every phrasebook part (default).
   */
  setRendered(has: ((ref: VoiceRef, text: string) => boolean) | null) {
    this.rendered = has;
  }

  /** The earliest time a `tick` has something due (a countdown call), for precise scheduling. */
  nextWakeAt(timerEndsAt: number | null | undefined): number | null {
    if (!this.lot || timerEndsAt == null) return null;
    const once = timerEndsAt - this.cfg.goingOnceAtMs;
    const twice = timerEndsAt - this.cfg.goingTwiceAtMs;
    if (this.lot.fired.once !== timerEndsAt) return once;
    if (this.lot.fired.twice !== timerEndsAt) return twice;
    return null;
  }

  /**
   * Lines for a batch of events (oldest first). Call after the tracker and the story engine have
   * ingested the same events. Idempotent by `seq` for auction events.
   */
  onEvents(events: readonly DirectorEvent[], inp: DirectorInput): DirectedLine[] {
    this.story = inp.story ?? null;
    this.lastEndsAt = inp.timerEndsAt ?? null;
    const now = inp.now;
    const out: DirectedLine[] = [];
    const fresh: AuctionEvent[] = [];
    const rnd: RandomiserEvent[] = [];
    for (const e of events) {
      if ('seq' in e) {
        if (e.seq > this.lastSeq) fresh.push(e);
      } else rnd.push(e);
    }
    fresh.sort((a, b) => a.seq - b.seq);
    if (fresh.length) this.lastSeq = fresh[fresh.length - 1].seq;
    const cues = inp.cues ?? [];

    // Bookkeeping for every bid (the line is for the latest only).
    for (const e of fresh) {
      if (e.type !== 'bid') continue;
      if (!this.lot || this.lot.playerId !== e.bid.player_id) this.openLot(e.bid.player_id, e.previousAmount ?? e.amount, now);
      const lot = this.lot!;
      lot.bids++;
      lot.leader = e.bid.team_id ?? e.team?.id ?? null;
      lot.amount = e.amount;
      lot.lastBidAt = e.at;
    }

    // status → bid → sold / unsold → nominated (useAnnouncer order).
    for (const e of fresh) if (e.type === 'status') out.push(...this.onStatus(e.from, e.to, now));
    const ceremony = [...fresh].reverse().find(e => e.type === 'sold' || e.type === 'unsold');
    if (!ceremony) {
      const bid = [...fresh].reverse().find(e => e.type === 'bid');
      if (bid && bid.type === 'bid') out.push(...this.onBid(bid, inp, cues));
    } else if (ceremony.type === 'sold') out.push(...this.onSold(ceremony, inp, cues));
    else if (ceremony.type === 'unsold') out.push(...this.onUnsold(ceremony, inp));
    const nom = [...fresh].reverse().find(e => e.type === 'nominated');
    if (nom && nom.type === 'nominated') out.push(...this.onNominated(nom, inp));
    for (const e of rnd) out.push(...this.onRandomiser(e, now));
    return out;
  }

  /** Time-driven lines: countdown calls, tracker gap cues, quiet-gap storylines, recaps. Call every ~250-500 ms. */
  tick(inp: DirectorInput): DirectedLine[] {
    this.story = inp.story ?? null;
    this.lastEndsAt = inp.timerEndsAt ?? null;
    if (this.paused) return [];
    const now = inp.now;
    const out: DirectedLine[] = [];
    const st = inp.intensity;
    const lot = this.lot;
    const endsAt = inp.timerEndsAt ?? null;

    // Countdown calls at 6 s and 3 s left (English narrator rules).
    if (lot && endsAt != null && inp.active !== false) {
      for (const [call, atMs] of [['once', this.cfg.goingOnceAtMs], ['twice', this.cfg.goingTwiceAtMs]] as const) {
        const due = endsAt - atMs;
        if (now < due || lot.fired[call] === endsAt) continue;
        lot.fired[call] = endsAt;
        const moment = countdownMoment({
          call,
          auctionActive: true,
          hasPlayer: true,
          inCeremony: false,
          hasLeader: lot.bids > 0,
          sinceLastBidMs: lot.bids ? now - lot.lastBidAt : Infinity,
          lateMs: now - due,
        });
        if (!moment) continue;
        const line = this.countdownLine(moment, st, now);
        if (line) {
          this.lastTimerAt = now;
          out.push(line);
        }
      }
    }

    // Tracker gap cues (lull, unsold risk, milestone) raised by the clock.
    for (const c of inp.cues ?? []) if (c.form === 'gap') out.push(...this.gapCueLine(c, st, endsAt, now));

    // A quiet moment after a bid: a storyline about the bidders.
    if (lot && lot.bids > 0 && lot.gapCheckedAt !== lot.bids && now - lot.lastBidAt >= this.cfg.bidGapQuietMs && !st.hush) {
      lot.gapCheckedAt = lot.bids;
      const level = st.level;
      if (level === 'calm' || level === 'building') {
        const line = this.bidGapStory(level, endsAt, now);
        if (line) out.push(line);
      }
    }

    // Between lots: one recap.
    const b = this.between;
    if (!this.lot && b && !b.done && now >= b.readyAt) {
      b.done = true;
      const line = this.recapLine(b.peak, now);
      if (line) out.push(line);
    }
    return out;
  }

  /**
   * What became of a line (from the speech queue). Dropped (never started) gives back its budget
   * and its story point; cut gives back the budget and spacing (the point stays spent).
   */
  settle(line: Pick<DirectedLine, 'id' | 'pointId'>, outcome: LineOutcome, now: number) {
    if (outcome === 'spoken') return;
    const i = this.spends.findIndex(s => s.lineId === line.id);
    if (i < 0) return;
    if (outcome === 'cut') this.spends[i].counted = false;
    else {
      const [s] = this.spends.splice(i, 1);
      if (s.pointId) this.story?.release?.(s.pointId, now);
      if (s.storyline && this.lot && this.lot.no === s.lot) this.lot.storylines.delete(s.storyline);
    }
    this.lastCommentAt = Math.max(-Infinity, ...this.spends.filter(s => s.counted).map(s => s.at));
  }

  /* -------------------------------------------------------------- moments */

  private onStatus(from: string | null, to: string, now: number): DirectedLine[] {
    let moment: Moment | null = null;
    if (to === 'paused') {
      this.paused = true;
      moment = 'status.pause';
    } else if (from === 'paused' && to === 'active') {
      this.paused = false;
      moment = 'status.resume';
    } else if (to === 'active' && !this.auctionStarted) moment = 'status.start';
    else if (to === 'completed') moment = 'status.end';
    if (to === 'active') this.auctionStarted = true;
    if (!moment) return [];
    const p = this.pick(moment, null);
    return this.emit('status', 'calm', [p], now);
  }

  private onNominated(e: Extract<AuctionEvent, { type: 'nominated' }>, inp: DirectorInput): DirectedLine[] {
    const now = inp.now;
    this.openLot(e.player.id, e.startingBid, now);
    this.between = null;
    const player = this.ros.player(e.player.id);
    const pos = isPosition(e.player.position) ? e.player.position : player?.position ?? null;
    const recentHot = this.recentHot(now);
    const lvl: IntensityLevel = levelRank(inp.intensity.level) >= 2 ? inp.intensity.level : recentHot ? 'building' : 'calm';
    const pv = player ? this.playerVals(player) : {};
    const out: DirectedLine[] = [];

    // A progress storyline (last player, last five, halfway) replaces the intro.
    let intro: Part | null = null;
    let progress: TalkingPoint | null = null;
    const pts = this.story?.points(now, 'nomination') ?? [];
    const prog = pts.find(p => p.storyline === 'progress');
    if (prog && lvl !== 'frenzy' && this.budgetOk(now, lvl)) {
      intro = this.pick('story.progress', null, { variant: prog.variant });
      if (intro) progress = prog;
    }
    intro ??= this.pickLevel('nominate.intro', lvl);

    const price = this.ros.price(e.startingBid);
    const bare = player ? this.fixed('part.player.rising', pv) : null;
    const posShort = pos ? this.pick('nominate.position', lvl === 'calm' ? 'building' : lvl, { position: pos }) : null;
    // Parts in speaking order; optional ones (`drop` rank, lowest dropped first) go when the line
    // would run past `maxNominateMs`, so the opening bid call is never held back.
    type Slot = { part: Part | null; drop?: number; kind?: 'position' | 'origin' };
    let slots: Slot[];
    const pricePart = price ? this.fixed(lvl === 'calm' ? 'part.price.calm' : 'part.price.rising', { price }) : null;
    if (lvl === 'calm') {
      // Shapes: intro + name (+ base) + price · a name sentence (+ position) + price · with an
      // organisation, "{org} എന്ന തട്ടകത്തിൽ നിന്ന്... | {player}! | {price}...".
      const shapes = progress || !player ? 1 : player.orgSpoken ? 3 : 2;
      const shape = shapes === 1 ? 0 : this.picker.index('nominate.calm.shape', shapes);
      // The name and origin sentences have few variants: when all were said in the last lots, the intro shape.
      const sentence = shape === 1 && player ? this.pick('nominate.name', 'calm', undefined, pv, { freshOnly: true }) : null;
      const origin = shape === 2 && player ? this.pick('nominate.origin', 'calm', undefined, pv, { freshOnly: true }) : null;
      if (origin && estimateMs([origin, bare, pricePart].filter(Boolean) as Part[]) <= this.cfg.maxNominateMs) slots = [{ part: origin, kind: 'origin' }, { part: bare }, { part: pricePart }];
      else if (sentence) slots = [{ part: sentence }, { part: posShort, drop: 1, kind: 'position' }, { part: pricePart }];
      else slots = [{ part: intro, drop: 2 }, { part: bare }, { part: price ? this.pickLevel('nominate.base', 'calm') : null, drop: 1 }, { part: pricePart }];
    } else if (lvl === 'building') {
      slots = [{ part: intro, drop: 1 }, { part: bare }, { part: posShort, drop: 2, kind: 'position' }, { part: pricePart }];
    } else {
      slots = [{ part: intro, drop: 2 }, { part: bare }, { part: posShort, drop: 1, kind: 'position' }];
    }
    if (progress) slots[0].drop = undefined; // the progress line is the point of this intro
    const est = () => estimateMs(slots.map(x => x.part).filter(Boolean) as Part[]);
    for (let rank = 1; rank <= 2 && est() > this.cfg.maxNominateMs; rank++) slots = slots.filter(x => x.drop !== rank);
    const parts = slots.map(x => x.part);
    // An intro dropped for length still takes its turn (else the same long one is tried, and dropped, every lot).
    const skipped = intro && !parts.includes(intro) ? [intro.id] : undefined;
    const positionSaid = slots.some(x => x.kind === 'position' && x.part);
    const originSaid = slots.some(x => x.kind === 'origin' && x.part);
    const line = this.make('nominate', lvl, parts, now, { ...(progress ? { storyline: 'progress' } : {}), skipped });
    if (!line && skipped) this.picker.use(skipped, this.lotNow);
    if (line) {
      if (progress) this.spendPoint(line, progress, now);
      out.push(line);
    }

    // One colour line after the introduction (calm and building): a storyline, else (calm) the
    // player's origin or position. A colour line is cut by the first bid, so it never delays a call.
    if (lvl === 'calm' || lvl === 'building') {
      const startAt = now + (line?.estMs ?? 0) + 400;
      const endsAt = inp.timerEndsAt ?? null;
      let colour: DirectedLine | null = null;
      for (const p of pts) {
        if (p.storyline === 'progress') continue;
        const sp = this.pointParts(p, true);
        if (!sp.length) continue;
        if (this.budgetOk(now, lvl) && this.fits(startAt, estimateMs(sp), endsAt)) {
          colour = this.make('color', lvl, sp, now, { storyline: p.storyline, expiresAt: startAt + this.cfg.colourTtlMs });
          if (colour) this.spendPoint(colour, p, now);
        }
        break;
      }
      if (!colour && lvl === 'calm' && player && this.budgetOk(now, lvl)) {
        const origin = player.orgSpoken && !originSaid ? this.pick('nominate.origin', 'calm', undefined, pv, { freshOnly: true }) : null;
        const info = origin ?? (!positionSaid && pos ? this.pick('nominate.position', 'calm', { position: pos }) : null);
        if (info && this.fits(startAt, estimateMs([info]), endsAt)) {
          colour = this.make('color', lvl, [info], now, { storyline: origin ? 'origin' : 'position', expiresAt: startAt + this.cfg.colourTtlMs });
          if (colour) this.record(colour, now);
        }
      }
      if (colour) out.push(colour);
    }
    return out;
  }

  private onBid(e: Extract<AuctionEvent, { type: 'bid' }>, inp: DirectorInput, cues: readonly Cue[]): DirectedLine[] {
    const now = inp.now;
    const st = inp.intensity;
    const lot = this.lot!;
    const level = st.level;
    const count = Math.max(1, st.signals.bidCount || lot.bids);
    const burst = st.signals.burst ?? 1;
    const team = this.ros.team(e.bid.team_id ?? e.team?.id);
    const price = this.ros.price(e.amount);
    const priceRef = level === 'frenzy' ? 'part.price.peak' : 'part.price.rising';
    const teamRef = level === 'frenzy' ? 'part.team.peak' : 'part.team.rising';
    const pricePart = price ? this.fixed(priceRef, { price }) : null;
    const teamPart = team ? this.fixed(teamRef, this.teamVals(team)) : null;
    const out: DirectedLine[] = [];

    // A tracker tail cue replaces the phrase (calm, building) or the team (heated, frenzy).
    let tailCue = cues.find(c => c.form === 'tail' && c.seq === e.seq && !c.released) ?? null;
    let tail: Part | null = null;
    let rivalry: TalkingPoint | null = null;
    if (tailCue) {
      if (this.budgetOk(now, level, true)) {
        // A duel between two teams that already fought: the rivalry line instead of "head to head".
        if (tailCue.id === 'duel') {
          const pair = new Set(tailCue.teams.map(n => this.ros.team(n)?.id));
          rivalry = (this.story?.points(now, 'bidding') ?? []).find(p => p.storyline === 'rivalry' && p.teams.every(t => pair.has(t))) ?? null;
          tail = rivalry ? this.pick('story.rivalry', null, { form: 'tail' }) : null;
          if (!tail) rivalry = null;
        }
        tail ??= this.cueTail(tailCue, level);
      }
      if (!tail) {
        this.onCueDropped?.(tailCue.serial);
        tailCue = null;
      }
    }
    const incs = st.signals.jumpIncrements ?? 0;
    const bm: Moment = count === 1 ? 'bid.first' : incs >= 3 ? 'bid.jump' : count >= 4 ? 'bid.war' : 'bid.raise';
    const quick = burst >= 2;

    // In a quick exchange a second part only if it ends before the next bid is likely (the last gap).
    const gap = st.signals.gapMs ?? Infinity;
    const fitsGap = (p: Part | null) => !p || !pricePart || estimateMs([pricePart, p]) <= gap - 100;
    let parts: Array<Part | null>;
    if (level === 'frenzy') parts = [pricePart, tail ?? (count % 3 === 0 ? teamPart : null)];
    else if (level === 'heated') {
      if (tail) parts = [pricePart, tail];
      else if (quick) parts = [pricePart, count % 2 === 0 && fitsGap(teamPart) ? teamPart : null];
      else parts = [pricePart, count % 2 === 0 || bm === 'bid.jump' ? this.pickLevel(bm, 'heated') : teamPart];
    } else if (quick) parts = [pricePart, tail ?? (fitsGap(teamPart) ? teamPart : null)];
    else if (level === 'building') {
      const noTeam = tailCue?.id === 'duel' || tailCue?.id === 'record';
      parts = [pricePart, noTeam ? null : teamPart, tail ?? (count % 2 === 0 || bm === 'bid.jump' ? this.pickLevel(bm, 'building') : null)];
    } else {
      const noTeam = tailCue?.id === 'duel' || tailCue?.id === 'record';
      parts = [pricePart, noTeam ? null : teamPart, tail ?? this.pickLevel(bm, 'calm')];
    }
    if (!pricePart && !teamPart && !tail) return out;
    const line = this.make('bid', level, parts, now, tailCue ? { storyline: rivalry ? 'rivalry' : `callout:${tailCue.id}`, cueSerial: tailCue.serial } : {});
    if (line) {
      if (rivalry) this.spendPoint(line, rivalry, now);
      else if (tailCue) this.record(line, now);
      out.push(line);
    } else if (tailCue) this.onCueDropped?.(tailCue.serial);

    // A gap cue raised by this bid (milestone) follows as a colour line.
    for (const c of cues) if (c.form === 'gap' && c.seq === e.seq && !c.released) out.push(...this.gapCueLine(c, st, inp.timerEndsAt ?? null, now, line?.estMs ?? 0));
    return out;
  }

  private onSold(e: Extract<AuctionEvent, { type: 'sold' }>, inp: DirectorInput, cues: readonly Cue[]): DirectedLine[] {
    const now = inp.now;
    const st = inp.intensity;
    const peak: IntensityLevel = st.endedLot?.seq === e.seq ? st.endedLot.peakLevel : st.peakLevel;
    const team = this.ros.team(e.team?.id);
    const tv = team ? this.teamVals(team) : {};
    const price = this.ros.price(e.price);
    const hot = peak === 'heated' || peak === 'frenzy';
    const hammer = this.pickLevel('sold.hammer', peak);
    const pricePart = price ? this.fixed(peak === 'frenzy' ? 'part.price.peak' : 'part.price.rising', { price }) : null;
    const lotNo = this.lot?.no ?? this.lotNo;

    // Suffix: a tracker cue (record, first sale, purse low) first, else a storyline (calm / building).
    let suffixCue = cues.find(c => c.form === 'suffix' && c.seq === e.seq && !c.released) ?? null;
    // After a hot lot a minor note gives way when a strong between-lots story waits (it needs the spacing).
    if (suffixCue && hot && suffixCue.priority > 1 && (this.story?.points(now, 'between') ?? []).some(p => p.priority >= 8 && p.storyline !== 'record')) {
      this.onCueDropped?.(suffixCue.serial);
      suffixCue = null;
    }
    let suffix: Part[] = [];
    if (suffixCue) {
      const p = this.budgetOk(now, peak, true) ? this.cueSuffix(suffixCue) : null;
      if (p) suffix = [p];
      else {
        this.onCueDropped?.(suffixCue.serial);
        suffixCue = null;
      }
    }
    let point: TalkingPoint | null = null;
    const pts = this.story?.points(now, 'sold') ?? [];
    if (suffixCue?.id === 'record') {
      // The tracker said it: the story's record point is spent with it.
      const rec = pts.find(p => p.storyline === 'record');
      if (rec) this.story?.spend(rec.id, now);
    } else if (!hot && (!suffixCue || suffixCue.priority > 1)) {
      // A storyline worth more than a minor tracker note (purse low) takes the suffix.
      for (const p of pts) {
        if (p.teams[0] && team && p.teams[0] !== team.id) continue;
        if (suffixCue && p.priority < 7) break;
        if (!suffixCue && !this.budgetOk(now, peak)) break;
        const sp = this.pointParts(p, false);
        if (sp.length) {
          point = p;
          suffix = sp;
          break;
        }
      }
      if (point && suffixCue) {
        this.onCueDropped?.(suffixCue.serial);
        suffixCue = null;
      }
    }

    let parts: Array<Part | null>;
    if (peak === 'calm') {
      // The team sentence, or just the team when a two-part storyline follows (keeps it short).
      // (The sentence gives way to the team part when every variant was said in the last lots.)
      const teamLine = !team ? null : (suffix.length > 1 ? null : this.pick('sold.team', 'calm', undefined, tv, { freshOnly: true })) ?? this.fixed('part.team.rising', tv);
      parts = [hammer, pricePart, teamLine, ...(suffix.length ? suffix : [this.pickLevel('sold.reaction', 'calm')])];
    } else if (peak === 'building') {
      parts = [hammer, team ? this.fixed('part.team.rising', tv) : null, pricePart, ...(suffix.length ? suffix : [])];
    } else {
      parts = [hammer, team ? this.fixed(peak === 'frenzy' ? 'part.team.peak' : 'part.team.rising', tv) : null, pricePart, ...(suffix.length ? suffix : [this.pickLevel('sold.reaction', peak)])];
    }
    const storyline = suffixCue ? `callout:${suffixCue.id}` : point ? point.storyline : undefined;
    const line = this.make('sold', peak, parts, now, { delayMs: this.cfg.soldDelayMs, storyline, cueSerial: suffixCue?.serial });
    const out: DirectedLine[] = [];
    if (line) {
      if (point) this.spendPoint(line, point, now);
      else if (suffixCue) this.record(line, now);
      out.push(line);
    } else if (suffixCue) this.onCueDropped?.(suffixCue.serial);
    this.endLot(now, peak, (line?.estMs ?? 0) + this.cfg.soldDelayMs, lotNo);
    return out;
  }

  private onUnsold(e: Extract<AuctionEvent, { type: 'unsold' }>, inp: DirectorInput): DirectedLine[] {
    const now = inp.now;
    const player = this.ros.player(e.player.id);
    // Sympathy and the name; a comfort line every other time (keeps the gap before the next draw).
    const comfort = this.picker.index('unsold.shape', 2) === 0 ? this.pick('unsold.comfort', null) : null;
    const parts = [this.pick('unsold.lead', null), player ? this.fixed('part.player.calm', this.playerVals(player)) : null, comfort];
    const line = this.make('unsold', 'calm', parts, now, { delayMs: this.cfg.unsoldDelayMs });
    this.endLot(now, inp.intensity.peakLevel, (line?.estMs ?? 0) + this.cfg.unsoldDelayMs, this.lot?.no ?? this.lotNo);
    return line ? [line] : [];
  }

  private onRandomiser(e: RandomiserEvent, now: number): DirectedLine[] {
    if (e.type === 'randomiserStart') return this.emit('status', 'building', [this.pick('randomiser.intro', null)], now, { storyline: 'randomiser' });
    if (e.type === 'randomiserEnd') return this.emit('status', 'building', [this.pick('randomiser.outro', null)], now, { storyline: 'randomiser' });
    const player = this.ros.player(e.playerId);
    const team = this.ros.team(e.teamId);
    const fast = e.total > this.cfg.fastRevealThreshold;
    const parts = [player ? this.fixed('part.player.rising', this.playerVals(player)) : null, fast ? null : this.pick('randomiser.reveal', null), team ? this.fixed('part.team.rising', this.teamVals(team)) : null];
    if (!player && !team) return [];
    return this.emit('sold', 'building', parts, now, { storyline: 'randomiser' });
  }

  private countdownLine(moment: 'goingOnce' | 'goingTwice' | 'lastCall', st: DirectorInput['intensity'], now: number): DirectedLine | null {
    const lot = this.lot!;
    const hush = st.hush;
    const hot = levelRank(st.peakLevel) >= 2;
    const level: LevelKey = hush ? 'hush' : hot ? (st.peakLevel === 'frenzy' ? 'frenzy' : 'heated') : st.level === 'calm' ? 'calm' : 'building';
    const price = this.ros.price(lot.amount || lot.startingBid);
    const team = this.ros.team(lot.leader);
    const pricePart = price ? this.fixed('part.price.calm', { price }) : null;
    let parts: Array<Part | null>;
    if (moment === 'lastCall') parts = [pricePart, this.pick('countdown.last', null)];
    else if (moment === 'goingOnce') {
      const call = this.pickLevel('countdown.once', level);
      const teamPart = team ? this.fixed('part.team.calm', this.teamVals(team)) : null;
      // Price and team after a hot lot, if it all ends before the second call (3 s later).
      const room = this.cfg.goingOnceAtMs - this.cfg.goingTwiceAtMs - this.cfg.countdownGuardMs;
      const full = [pricePart, teamPart, call].filter(Boolean) as Part[];
      parts = hush || hot ? (estimateMs(full) <= room ? full : [pricePart, call]) : [call];
    } else parts = [this.pickLevel('countdown.twice', level)];
    return this.make('timer', hush ? 'hush' : st.level, parts, now);
  }

  /** A tracker gap cue (lull, unsold risk, milestone) as a colour line, if the budget and the clock allow. */
  private gapCueLine(c: Cue, st: DirectorInput['intensity'], endsAt: number | null, now: number, after = 0): DirectedLine[] {
    const level: LevelKey = st.hush ? 'hush' : st.level;
    let parts: Array<Part | null> = [];
    if (c.id === 'lull') parts = [this.pick('callout.lull', 'hush')];
    else if (c.id === 'unsoldRisk') {
      const price = this.ros.price(c.amount);
      parts = [this.pick('callout.unsoldRisk', null), price ? this.fixed('part.price.calm', { price }) : null, this.pick('callout.anyone', null)];
    } else if (c.id === 'milestone') parts = [this.pick('callout.milestone', null, { multiple: c.data?.multiple ?? 2 })];
    const real = parts.filter(Boolean) as Part[];
    const startAt = now + after;
    if (!real.length || !this.budgetOk(now, st.level, c.id === 'lull') || !this.fits(startAt, estimateMs(real), endsAt) || now > c.expiresAt) {
      this.onCueDropped?.(c.serial);
      return [];
    }
    const line = this.make('color', level, real, now, { storyline: `callout:${c.id}`, cueSerial: c.serial, expiresAt: Math.max(c.expiresAt, startAt + 1500) });
    if (!line) {
      this.onCueDropped?.(c.serial);
      return [];
    }
    this.record(line, now);
    return [line];
  }

  private bidGapStory(level: IntensityLevel, endsAt: number | null, now: number): DirectedLine | null {
    const lot = this.lot!;
    if (!this.budgetOk(now, level)) return null;
    for (const p of this.story?.points(now, 'bidding') ?? []) {
      if (level === 'building' && p.storyline !== 'rivalry' && p.variant !== 'needBidder') continue;
      if (lot.storylines.has(p.storyline)) continue;
      const parts = this.pointParts(p, true);
      if (!parts.length || !this.fits(now, estimateMs(parts), endsAt)) continue;
      const line = this.make('color', level, parts, now, { storyline: p.storyline, expiresAt: now + this.cfg.colourTtlMs });
      if (line) {
        this.spendPoint(line, p, now);
        return line;
      }
    }
    return null;
  }

  private recapLine(peak: IntensityLevel, now: number): DirectedLine | null {
    const hot = peak === 'heated' || peak === 'frenzy';
    if (!this.budgetOk(now, 'calm')) return null;
    // It must end before the next draw (auto draw), or the nomination cuts it.
    const deadline = (this.between?.endedAt ?? now) + this.cfg.drawGapMs - 300;
    const fitsDraw = (parts: Part[]) => now + estimateMs(parts) <= deadline;
    for (const p of this.story?.points(now, 'between') ?? []) {
      if (hot && p.priority < 8) continue;
      const parts = this.pointParts(p, true);
      if (!parts.length || !fitsDraw(parts)) continue;
      const line = this.make('color', 'calm', parts, now, { storyline: p.storyline, expiresAt: now + this.cfg.colourTtlMs + 4000 });
      if (line) {
        this.spendPoint(line, p, now);
        return line;
      }
    }
    const filler = hot ? this.pick('between.breath', null) : now - this.lastCommentAt >= this.cfg.idleRecapMs ? this.pick('between.recap', null) : null;
    if (filler && fitsDraw([filler])) return this.emitColour([filler], 'calm', now, hot ? 'breath' : 'recap');
    return null;
  }

  /* -------------------------------------------------------------- story points → parts */

  /** Parts for a talking point; `withTeam` names the subject team first (a standalone line). */
  private pointParts(p: TalkingPoint, withTeam: boolean): Part[] {
    const t = this.ros.team(p.teams[0]);
    const tp = withTeam && t ? this.fixed('part.team.calm', this.teamVals(t)) : null;
    const needTeam = (body: Part | null): Array<Part | null> => (withTeam ? (tp && body ? [tp, body] : []) : [body]);
    let parts: Array<Part | null> = [];
    switch (p.storyline) {
      case 'need':
        if (p.variant === 'needMany') parts = [this.pick('story.needMany', null)];
        else if (p.variant === 'needBidder') parts = needTeam(this.pick('story.needBidder', null));
        else if (p.position) parts = [...needTeam(this.pick('story.need', null, { position: p.position })), this.pick('story.needHook', null)];
        break;
      case 'purse':
        parts = needTeam(this.pick('story.purse', null, { variant: p.variant }));
        break;
      case 'rivalry': {
        const b = this.ros.team(p.teams[1]);
        parts = t && b ? [this.fixed('part.team.calm', this.teamVals(t)), this.fixed('part.team.calm', this.teamVals(b)), this.pick('story.rivalry', null)] : [];
        break;
      }
      case 'streak':
        parts = needTeam(this.pick('story.streak', null, { variant: p.variant }));
        break;
      case 'bargain':
      case 'overpay':
        parts = needTeam(this.pick(p.storyline === 'bargain' ? 'story.bargain' : 'story.overpay', null));
        break;
      case 'reunion': {
        const pl = this.ros.player(p.playerId);
        const org = pl?.orgSpoken ? this.fixed('part.org.calm', this.playerVals(pl)) : null;
        parts = org ? [...(withTeam && tp ? [tp] : []), org, this.pick('story.reunion', null)] : [];
        break;
      }
      case 'first':
        if (p.variant === 'team') parts = needTeam(this.pick('story.first', null, { variant: 'team' }));
        else if (p.variant === 'position' && p.position) parts = [this.pick('story.first', null, { variant: 'position', position: p.position })];
        else if (p.variant === 'threshold' && p.threshold) parts = [this.pick('story.first', null, { variant: 'threshold', threshold: p.threshold })];
        break;
      case 'record':
        parts = [this.pick('callout.record', null, { form: 'suffix' })];
        break;
      case 'silent':
        parts = needTeam(this.pick('story.silent', null));
        break;
      case 'progress':
        parts = [this.pick('story.progress', null, { variant: p.variant })];
        break;
      default:
        parts = [];
    }
    const real = parts.filter(Boolean) as Part[];
    return real.length === parts.length ? real : [];
  }

  /* -------------------------------------------------------------- cues → parts */

  private cueTail(c: Cue, level: IntensityLevel): Part | null {
    const lv = level;
    switch (c.id) {
      case 'record':
        return this.pickLevel('callout.record', lv, { form: 'tail' });
      case 'lateBid':
        return this.pickLevel('callout.lateBid', lv, { late: c.data?.late ?? 'late' });
      case 'allIn':
        return this.pickLevel('callout.allIn', lv);
      case 'statement':
        return this.pickLevel('callout.statement', lv);
      case 'newEntrant': {
        const o = c.data?.ordinal ?? 3;
        return this.pickLevel('callout.newEntrant', lv, { ordinal: o === 3 || o === 4 ? o : 'more' });
      }
      case 'duel':
        return this.pickLevel('callout.duel', lv, { beat: (c.data?.beat ?? 4) >= 8 ? 8 : 4 });
      case 'reentry':
        return this.pickLevel('callout.reentry', lv);
      default:
        return null;
    }
  }

  private cueSuffix(c: Cue): Part | null {
    switch (c.id) {
      case 'record':
        return this.pick('callout.record', null, { form: 'suffix' });
      case 'firstSale':
        return this.pick('callout.firstSale', null);
      case 'purseLow':
        return this.pick('callout.purseLow', null, { purse: c.data?.purse === 'lastSlot' ? 'lastSlot' : 'purse' });
      default:
        return null;
    }
  }

  /* -------------------------------------------------------------- budget */

  /**
   * Commentary allowed now: never in frenzy (tracker callouts excepted, `callout`), at most
   * `colourPerLot` per lot and `colourSpacingMs` apart.
   */
  private budgetOk(now: number, level: LevelKey, callout = false): boolean {
    if (level === 'frenzy' && !callout) return false;
    const counted = this.spends.filter(s => s.counted);
    const lotNo = this.lot?.no ?? this.lotNo;
    if (counted.filter(s => s.lot === lotNo).length >= this.cfg.colourPerLot) return false;
    const last = counted.length ? counted[counted.length - 1].at : -Infinity;
    return now - last >= this.cfg.colourSpacingMs;
  }

  /** A colour line starting at `startAt` ends `countdownGuardMs` before the next countdown call. */
  private fits(startAt: number, estMs: number, endsAt: number | null): boolean {
    if (startAt - this.lastTimerAt < 1500) return false;
    if (!this.lot || endsAt == null) return true;
    const once = endsAt - this.cfg.goingOnceAtMs;
    const twice = endsAt - this.cfg.goingTwiceAtMs;
    const next = startAt < once ? once : startAt < twice ? twice : null;
    return next != null && startAt + estMs + this.cfg.countdownGuardMs <= next;
  }

  private record(line: DirectedLine, now: number, pointId?: string) {
    this.spends.push({ lineId: line.id, at: now, lot: this.lot?.no ?? this.lotNo, counted: true, ...(pointId ? { pointId } : {}), ...(line.storyline ? { storyline: line.storyline } : {}) });
    if (this.spends.length > 400) this.spends.splice(0, this.spends.length - 400);
    this.lastCommentAt = now;
    if (line.storyline) this.lot?.storylines.add(line.storyline);
  }

  private spendPoint(line: DirectedLine, p: TalkingPoint, now: number) {
    line.pointId = p.id;
    this.story?.spend(p.id, now);
    this.record(line, now, p.id);
    this.lot?.storylines.add(p.storyline);
  }

  /* -------------------------------------------------------------- lot state */

  private openLot(playerId: string, startingBid: number, now: number) {
    this.lotNo++;
    this.lot = {
      no: this.lotNo,
      playerId,
      startingBid,
      bids: 0,
      leader: null,
      amount: startingBid,
      lastBidAt: now,
      gapCheckedAt: 0,
      storylines: new Set(),
      fired: { once: null, twice: null },
    };
  }

  private endLot(now: number, peak: IntensityLevel, lineMs: number, lotNo: number) {
    this.lot = null;
    this.between = { endedAt: now, readyAt: now + lineMs + this.cfg.betweenAfterMs, peak, done: false, lot: lotNo };
  }

  private recentHot(now: number): boolean {
    const b = this.between;
    return !!b && levelRank(b.peak) >= 2 && now - b.endedAt < 20000;
  }

  /* -------------------------------------------------------------- parts */

  private teamVals(t: RosterTeam): SlotValues {
    return { team: t.spoken };
  }

  private playerVals(p: RosterPlayer): SlotValues {
    return { player: p.spoken, ...(p.orgSpoken ? { org: p.orgSpoken } : {}), ...(p.position ? { position: ML_POSITION_WORDS[p.position] } : {}) };
  }

  private fill(t: Template, values: SlotValues): Part | null {
    const text = fillText(t.text, values);
    if (!text || (this.rendered && !this.rendered(t.ref, text))) return null;
    return { text, ref: t.ref, id: t.id };
  }

  /**
   * A fixed part by template id, or one of its alternatives (`${id}.n` templates, e.g. another
   * price call form), rotated by the variant memory like a pool.
   */
  private fixed(id: string, values: SlotValues = {}): Part | null {
    const alts = this.groups.get(id);
    if (!alts || alts.length <= 1 || !alts.some(t => t.id === id)) {
      const t = this.idx.byId.get(id);
      return t ? this.fill(t, values) : null;
    }
    return this.choose(alts, values);
  }

  /**
   * A variant from a pool (only templates whose slots can be filled), chosen by the variant memory.
   * `freshOnly`: null when every variant was said within the lot window (an optional form with a
   * fallback, e.g. the name sentence, gives way instead of repeating).
   */
  private pick(moment: Moment, level: LevelKey | null, tags?: Record<string, TagValue>, values: SlotValues = {}, o: PickOpts = {}): Part | null {
    return this.choose(this.idx.pool({ moment, level, tags }), values, o);
  }

  /** Among fillable (and, with `setRendered`, rendered) templates: fresh in the lot window, else least recently said. */
  private choose(templates: readonly Template[], values: SlotValues, o: PickOpts = {}): Part | null {
    let pool = templates.filter(t => slotsOf(t.text).every(s => values[s]));
    if (this.rendered) pool = pool.filter(t => this.fill(t, values));
    if (o.freshOnly) pool = pool.filter(t => !this.picker.memory.recent(t.id, this.lotNow));
    if (!pool.length) return null;
    return this.fill(pool[this.picker.choose(pool.map(t => t.id), this.lotNow)], values);
  }

  /** `pick` with the level fallback chain (hush → calm…). */
  private pickLevel(moment: Moment, level: LevelKey, tags?: Record<string, TagValue>, values: SlotValues = {}, o: PickOpts = {}): Part | null {
    for (const l of FALLBACK[level]) {
      const p = this.pick(moment, l, tags, values, o);
      if (p) return p;
    }
    return this.pick(moment, null, tags, values, o);
  }

  private make(
    kind: CommentaryKind,
    level: IntensityLevel | 'hush',
    parts: Array<Part | null>,
    now: number,
    o: { storyline?: string; delayMs?: number; expiresAt?: number; cueSerial?: number; skipped?: string[] } = {}
  ): DirectedLine | null {
    const real = parts.filter(Boolean) as Part[];
    if (!real.length) return null;
    const estMs = estimateMs(real);
    // Remember what was said (the variant memory: no repeat within the lot window).
    this.picker.use([...real.map(p => p.id), ...(o.skipped ?? [])], this.lotNow);
    const line: DirectedLine = {
      id: ++this.serial,
      lot: this.lotNow,
      kind,
      level,
      parts: real.map(p => ({ text: p.text, ref: p.ref })),
      sources: real.map(p => p.id),
      at: now,
      estMs,
      ...(o.storyline ? { storyline: o.storyline } : {}),
      ...(o.delayMs ? { delayMs: o.delayMs } : {}),
      ...(o.cueSerial != null ? { cueSerial: o.cueSerial } : {}),
      ...(o.skipped?.length ? { skipped: o.skipped } : {}),
    };
    if (kind === 'color') {
      line.expiresAt = o.expiresAt ?? now + this.cfg.colourTtlMs;
      if (this.lot && this.lastEndsAt != null) line.mustEndBy = this.nextCallAt(now);
    }
    return line;
  }

  private emit(kind: CommentaryKind, level: IntensityLevel, parts: Array<Part | null>, now: number, o: { storyline?: string } = {}): DirectedLine[] {
    const line = this.make(kind, level, parts, now, o);
    return line ? [line] : [];
  }

  private emitColour(parts: Array<Part | null>, level: IntensityLevel, now: number, storyline: string): DirectedLine | null {
    const line = this.make('color', level, parts, now, { storyline, expiresAt: now + this.cfg.colourTtlMs + 4000 });
    if (line) this.record(line, now);
    return line;
  }

  /** Bid clock end seen on the last tick / event (for `mustEndBy`). */
  private lastEndsAt: number | null = null;
  private nextCallAt(now: number): number | undefined {
    const endsAt = this.lastEndsAt;
    if (endsAt == null) return undefined;
    const once = endsAt - this.cfg.goingOnceAtMs;
    const twice = endsAt - this.cfg.goingTwiceAtMs;
    return now < once ? once - this.cfg.countdownGuardMs : now < twice ? twice - this.cfg.countdownGuardMs : endsAt;
  }
}
