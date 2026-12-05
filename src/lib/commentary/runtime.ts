/**
 * CommentaryRuntime: the Malayalam commentary brain wired to a live auction (the pure core of
 * `useCommentary`). Feed it every `LiveAuctionState` (`update`) and call `tick` every ~200 ms; it
 * keeps the roster in step with the manifest's spellings, runs the StoryEngine and the
 * CommentaryDirector over the auction events, the intensity tracker's cues and the randomiser
 * reveals, sends each DirectedLine to the speech port with its delay / expiry / countdown limit,
 * settles the outcome back (director budget, story points, tracker cues) and keeps the clip
 * prefetch pointed at what is likely next. No React, no `Date.now()` (the port's clock).
 */
import type { LiveAuctionState, AuctionEvent } from '@/features/auction/live/types';
import type { Cue, CueOutcome, IntensityTracker } from '@/features/auction/live/intensity';
import { AuctionIntensityStore } from '@/features/auction/live/useAuctionIntensity';
import { detectNewAllocations, revealTimings } from '@/features/auction/randomiser/reveals';
import type { CommentaryLine, SpokenNames, VoiceRef } from './types';
import type { Phrasebook } from './phrasebook';
import { ML_PHRASEBOOK } from './phrasebook.ml';
import { buildRoster, type CommentaryRoster } from './roster';
import { StoryEngine } from './story';
import { CommentaryDirector, type DirectedLine, type DirectorConfig, type LineOutcome, type RandomiserEvent } from './director';
import { commentaryPrefetch } from './prefetch';
import { fillText, type SlotValues } from './phrasebook';
import { mlPriceWord } from './numbers.ml';

/** Options for one line, as the narrator takes them (narrator.ts SayOptions). */
export interface CommentarySayOptions {
  delayMs?: number;
  expiresAt?: number;
  mustEndBy?: number;
  priority?: number;
  valid?: () => boolean;
  onSettle: (o: LineOutcome) => void;
}

/** The manifest as the runtime needs it: name spellings and which clips exist. */
export interface CommentaryManifestView {
  spoken?: SpokenNames | null;
  has(ref: VoiceRef, text: string): boolean;
}

/** Where lines go (the announcer engine in the app, a fake in tests). */
export interface CommentaryPort {
  now(): number;
  /** Queue a line (false: not queued; the port then settles it as dropped). */
  say(line: DirectedLine, o: CommentarySayOptions): boolean;
  /** Replace the clip prefetch queue (most likely first). */
  prefetch?(lines: CommentaryLine[]): void;
  /** Current manifest (re-read every tick; the roster is rebuilt when it changes). */
  manifest?(): CommentaryManifestView | null;
}

/** The parts of AuctionIntensityStore the runtime uses. */
export interface IntensityPort {
  readonly tracker: IntensityTracker;
  sync(live: LiveAuctionState, now?: number): void;
  cuesFor(events: readonly AuctionEvent[]): Cue[];
  settleCue(serial: number, outcome: CueOutcome): void;
  getSnapshot(): { gapCues: Cue[] } | null;
}

export interface CommentaryRuntimeOptions {
  book?: Phrasebook;
  /** The page's intensity store (shared with the theme hooks); null: the runtime keeps its own. */
  intensity?: IntensityPort | null;
  director?: Partial<DirectorConfig>;
  /** Highest price on the roster's ladder (default: the budget). */
  maxPrice?: number;
  /** A nomination right after a sale waits this long after the ceremony (the overlay hand-over). */
  nominateAfterCeremonyMs?: number;
  /** Re-plan the prefetch at most this often while nothing changes (ms). */
  prefetchEveryMs?: number;
  /**
   * The manifest is a partial inventory (the offline demo's small bundle): the director picks only
   * rendered variants and leaves out parts with no clip (CommentaryDirector.setRendered). Off by
   * default: a full render behaves exactly as before.
   */
  onlyRendered?: boolean;
}

const NOMINATE_AFTER_CEREMONY_MS = 4200;

/**
 * The roster from live data and the manifest's spellings, keeping only names and prices whose
 * standalone clip was rendered (a player added after the render gets the generic lines).
 */
export function liveRoster(
  live: Pick<LiveAuctionState, 'teams' | 'auctionPlayers' | 'settings'>,
  m: CommentaryManifestView | null,
  maxPrice?: number,
  book: Phrasebook = ML_PHRASEBOOK
): CommentaryRoster {
  const players = new Map<string, { id: string; full_name: string; position: never; notes: string | null }>();
  for (const r of live.auctionPlayers) if (r.player) players.set(r.player.id, r.player as never);
  for (const t of live.teams) for (const mb of t.members ?? []) if (mb.player) players.set(mb.player.id, mb.player as never);
  const roster = buildRoster({
    teams: live.teams,
    players: [...players.values()],
    settings: live.settings,
    auctionPlayers: live.auctionPlayers,
    maxPrice,
    spoken: m?.spoken ?? undefined,
  });
  if (!m) return roster;
  // The standalone part of each entity must be rendered (the same templates the director uses).
  const part = (id: string, values: SlotValues) => {
    const t = book.templates.find(x => x.id === id);
    const text = t ? fillText(t.text, values) : null;
    return !!t && !!text && m.has(t.ref, text);
  };
  return {
    teams: roster.teams.filter(t => part('part.team.rising', { team: t.spoken })),
    players: roster.players
      .filter(p => part('part.player.rising', { player: p.spoken }))
      .map(p => (p.orgSpoken && !part('part.org.calm', { org: p.orgSpoken }) ? { ...p, org: null, orgSpoken: null } : p)),
    prices: roster.prices.filter(p => part('part.price.rising', { price: mlPriceWord(p) ?? '' })),
  };
}

export class CommentaryRuntime {
  private readonly port: CommentaryPort;
  private readonly book: Phrasebook;
  private readonly opts: CommentaryRuntimeOptions;
  private intensity: IntensityPort;
  private story = new StoryEngine();
  private director: CommentaryDirector;
  private roster: CommentaryRoster;
  private manifest: CommentaryManifestView | null = null;
  private rosterSig = '';
  private instance: unknown = undefined;
  private lastSeq = 0;
  private gapSerial = 0;
  private lastCeremonyAt = -Infinity;
  private seenAllocations: Set<string> | null = null;
  private timed: Array<{ at: number; e: RandomiserEvent }> = [];
  private revealEndsAt = -Infinity;
  private prefetchSig = '';
  private prefetchAt = -Infinity;
  private disposed = false;
  private live: LiveAuctionState | null = null;

  constructor(port: CommentaryPort, opts: CommentaryRuntimeOptions = {}) {
    this.port = port;
    this.opts = opts;
    this.book = opts.book ?? ML_PHRASEBOOK;
    this.intensity = opts.intensity ?? new AuctionIntensityStore();
    this.roster = { teams: [], players: [], prices: [] };
    this.director = new CommentaryDirector(this.book, this.roster, opts.director ?? {});
    this.director.onCueDropped = serial => this.intensity.settleCue(serial, 'dropped');
  }

  /** The roster the director speaks from (debug, tests). */
  get currentRoster(): CommentaryRoster {
    return this.roster;
  }

  /** Feed a live snapshot: new events are narrated (events present on the first call are not). */
  update(live: LiveAuctionState) {
    if (this.disposed || live.loading) return;
    this.live = live;
    const now = this.port.now();
    this.syncRoster(live);
    const maxSeq = live.events.length ? live.events[live.events.length - 1].seq : 0;
    if (live.refresh !== this.instance) {
      // Mount (or a new live instance, whose seq restarts): nothing already on screen is replayed.
      this.instance = live.refresh;
      this.lastSeq = maxSeq;
      this.story.resetSeq(maxSeq);
      this.story.observe(live, [], now);
      this.director.resetSeq(maxSeq);
      this.seenAllocations = detectNewAllocations(null, live.auctionPlayers).seen;
      this.intensity.sync(live, now);
      this.planPrefetch(live, now, true);
      return;
    }
    const fresh = live.events.filter(e => e.seq > this.lastSeq);
    this.lastSeq = Math.max(this.lastSeq, maxSeq);
    if (fresh.length) {
      this.intensity.sync(live, now);
      this.story.observe(live, fresh, now);
      const lines = this.director.onEvents(fresh, this.input(live, now, this.intensity.cuesFor(fresh)));
      if (fresh.some(e => e.type === 'sold' || e.type === 'unsold')) this.lastCeremonyAt = now;
      this.sayAll(lines, now);
    }
    // Randomiser placements: the overlay reveals them one by one (reveals.ts pacing).
    const { seen, fresh: alloc } = detectNewAllocations(this.seenAllocations, live.auctionPlayers);
    this.seenAllocations = seen;
    if (alloc.length) this.scheduleReveals(alloc.map(a => ({ playerId: a.auctionPlayer.player_id, teamId: a.teamId })), now);
    this.planPrefetch(live, now, fresh.length > 0);
  }

  /** Time-driven work: countdown calls, gap cues, storylines in quiet moments, randomiser reveals, prefetch. */
  tick(live: LiveAuctionState | null = this.live) {
    if (this.disposed || !live || live.loading || this.instance === undefined) return;
    this.live = live;
    const now = this.port.now();
    this.syncRoster(live);
    this.intensity.sync(live, now);
    const snap = this.intensity.getSnapshot();
    const gap = (snap?.gapCues ?? []).filter(c => c.serial > this.gapSerial && c.seq == null && !c.released);
    for (const c of snap?.gapCues ?? []) this.gapSerial = Math.max(this.gapSerial, c.serial);
    this.sayAll(this.director.tick(this.input(live, now, gap)), now);
    const due = this.timed.filter(x => x.at <= now);
    if (due.length) {
      this.timed = this.timed.filter(x => x.at > now);
      this.sayAll(this.director.onEvents(due.map(x => x.e), this.input(live, now, [])), now);
    }
    this.planPrefetch(live, now, false);
  }

  /** Reveal events now (tests, or a caller that drives the overlay itself). */
  randomiser(events: RandomiserEvent[]) {
    if (!this.live) return;
    const now = this.port.now();
    this.sayAll(this.director.onEvents(events, this.input(this.live, now, [])), now);
  }

  dispose() {
    this.disposed = true;
    this.timed = [];
    this.port.prefetch?.([]);
  }

  /* -------------------------------------------------------------- internals */

  private input(live: LiveAuctionState, now: number, cues: readonly Cue[]) {
    return {
      now,
      intensity: this.intensity.tracker.state,
      cues,
      story: this.story,
      timerEndsAt: live.timerEndsAt,
      active: live.auction?.status === 'active',
    };
  }

  private syncRoster(live: LiveAuctionState) {
    const m = this.port.manifest?.() ?? null;
    let players = 0;
    for (const t of live.teams) players += t.members?.length ?? 0;
    const sig = [
      live.teams.map(t => `${t.id}:${t.name}`).join(','),
      live.auctionPlayers.length,
      players,
      live.settings?.bid_increment,
      live.settings?.min_starting_bid,
      live.settings?.token_budget_per_team,
    ].join('|');
    if (sig === this.rosterSig && m === this.manifest) return;
    this.rosterSig = sig;
    this.manifest = m;
    this.roster = liveRoster(live, m, this.opts.maxPrice, this.book);
    this.director.setRoster(this.roster);
    if (this.opts.onlyRendered) this.director.setRendered(m ? (ref, text) => m.has(ref, text) : null);
    this.prefetchSig = '';
  }

  private scheduleReveals(alloc: Array<{ playerId: string; teamId: string }>, now: number) {
    // A run already on screen: these follow it (the overlay queues them).
    const start = Math.max(now, this.revealEndsAt);
    const t = revealTimings(alloc.length);
    const total = alloc.length;
    this.timed.push({ at: start, e: { type: 'randomiserStart', at: start, total } });
    alloc.forEach((a, i) => {
      const at = start + t.intro + i * t.perPlayer;
      this.timed.push({ at, e: { type: 'randomiserReveal', at, playerId: a.playerId, teamId: a.teamId, index: i, total } });
    });
    const end = start + t.intro + total * t.perPlayer;
    this.timed.push({ at: end, e: { type: 'randomiserEnd', at: end, total } });
    this.revealEndsAt = end + t.summary;
  }

  private sayAll(lines: DirectedLine[], now: number) {
    for (const line of lines) {
      const o: CommentarySayOptions = {
        onSettle: outcome => {
          this.director.settle(line, outcome, this.port.now());
          if (line.cueSerial != null) this.intensity.settleCue(line.cueSerial, outcome);
        },
      };
      if (line.delayMs) o.delayMs = line.delayMs;
      if (line.kind === 'nominate') {
        // Straight after a sale: let the ceremony breathe, like the overlay host does.
        const hold = (this.opts.nominateAfterCeremonyMs ?? NOMINATE_AFTER_CEREMONY_MS) - (now - this.lastCeremonyAt);
        if (hold > 0) o.delayMs = Math.max(o.delayMs ?? 0, hold);
      }
      if (line.kind === 'color') {
        o.expiresAt = line.expiresAt;
        if (line.mustEndBy != null) o.mustEndBy = line.mustEndBy;
        o.priority = line.cueSerial != null ? 2 : 3;
        const serial = line.cueSerial;
        if (serial != null) o.valid = () => !this.intensity.tracker.recentCues().find(c => c.serial === serial)?.released;
      }
      this.port.say(line, o);
    }
  }

  private planPrefetch(live: LiveAuctionState, now: number, changed: boolean) {
    if (!this.port.prefetch) return;
    const st = this.intensity.tracker.state;
    const amount = live.auction?.current_bid || live.currentAuctionPlayer?.starting_bid || null;
    const sig = `${live.currentPlayer?.id ?? ''}|${amount}|${st.level}|${st.hush}|${live.upcoming.length}|${live.unsold.length}`;
    const every = this.opts.prefetchEveryMs ?? 5000;
    if (!changed && sig === this.prefetchSig && now - this.prefetchAt < every) return;
    this.prefetchSig = sig;
    this.prefetchAt = now;
    this.port.prefetch(
      commentaryPrefetch(this.book, this.roster, {
        inLot: !!live.currentPlayer,
        playerId: live.currentPlayer?.id ?? null,
        amount,
        level: st.level,
        hush: st.hush,
        upcoming: live.upcoming.map(r => r.player_id).filter(id => id !== live.currentPlayer?.id),
        unsold: live.unsold.map(r => r.player_id),
      })
    );
  }
}
