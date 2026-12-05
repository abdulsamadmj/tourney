import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { claimOnce } from '@/lib/sfx/once';
import type { AuctionExperience } from '@/features/auction/experiences/types';
import type { AuctionEvent, LiveAuctionState } from '@/features/auction/live/types';
import { eventCueKey } from '@/features/auction/live/useAuctionSfx';
import { walletLeft } from '@/features/auction/live/teamIdentity';
import { levelRank, type Cue } from '@/features/auction/live/intensity';
import type { AuctionIntensitySnapshot, AuctionIntensityStore } from '@/features/auction/live/useAuctionIntensity';
import { announcerEngine, type AnnouncerSnapshot } from './engine';
import type { AnnouncerContext } from './prefs';
import { planLines } from './plan';
import {
  GOING_ONCE_AT,
  GOING_TWICE_AT,
  LinePicker,
  bidLine,
  calloutLine,
  countdownLine,
  countdownMoment,
  nominateLine,
  resolveScript,
  scriptLine,
  soldLine,
} from './script';
import { useCommentary } from './useCommentary';

/** Default delay before "Sold!" so it lands on the ceremony's impact, after any whistle / wipe. */
export const SOLD_DELAY_MS = 450;
/** Unsold line: a beat after the stamp. */
const UNSOLD_DELAY_MS = 250;
/** A nomination right after a sale waits until the ceremony has had this long (matches the overlay hand-over). */
const NOMINATE_AFTER_CEREMONY_MS = 4200;
/** A sold / unsold ceremony counts as "on" this long (or until the next nomination). */
const CEREMONY_MS = 7000;
const BURST_WINDOW_MS = 2000;

/** Narrator state for UI (re-renders on change). */
export function useAnnouncerState(): AnnouncerSnapshot {
  const e = announcerEngine();
  useEffect(() => e.install(), [e]);
  return useSyncExternalStore(e.subscribe, e.getSnapshot, e.getSnapshot);
}

export interface UseAnnouncerOptions {
  /** 'screen' (the /auction projector; default ON), 'console' (captain; default OFF) or 'replay' (default OFF). */
  context?: AnnouncerContext;
  /**
   * Live intensity (`useAuctionIntensity(live)`): lines, delivery and storyline callouts follow the
   * bidding. Omitted / null, or the "Read the room" pref off / `?intensity=0`: today's narration.
   */
  intensity?: AuctionIntensityStore | null;
}

/**
 * Auctioneer narrator wiring. Mount ONCE per page (LiveAuctionScreen, captain console). Driven by
 * the same event stream as the SFX: nominate, bids (latest only, burst / jump aware), sold
 * (timed to the ceremony impact), unsold, pause / resume, end of auction, plus "going once" at
 * ~6s and "going twice" at ~3s left on the bid clock. Events present on mount are not replayed;
 * every line is claimed once (StrictMode / remount safe); only the visible tab speaks.
 */
export function useAnnouncer(live: LiveAuctionState, experience: AuctionExperience | null | undefined, options: UseAnnouncerOptions = {}) {
  const ctx = options.context ?? 'screen';
  const engine = announcerEngine();
  const flavour = experience?.announcer ?? null;
  const script = useMemo(() => resolveScript(flavour), [flavour]);
  const picker = useMemo(() => new LinePicker(), []);
  const soldDelay = flavour?.soldDelayMs ?? SOLD_DELAY_MS;

  const liveRef = useRef(live);
  liveRef.current = live;
  const scriptRef = useRef(script);
  scriptRef.current = script;
  const soldDelayRef = useRef(soldDelay);
  soldDelayRef.current = soldDelay;
  const storeRef = useRef<AuctionIntensityStore | null>(options.intensity ?? null);
  storeRef.current = options.intensity ?? null;
  /** The intensity snapshot to narrate with, after syncing the latest state (null: intensity off). */
  const intensityNow = (): AuctionIntensitySnapshot | null => {
    const st = storeRef.current;
    if (!st || !engine.intensityOn) return null;
    st.sync(liveRef.current);
    return st.getSnapshot();
  };

  const lastSeq = useRef<number | null>(null);
  const bidTimes = useRef<number[]>([]);
  const lastBidAt = useRef(0);
  const ceremonyAt = useRef(0);
  /** Start of the last sold / unsold ceremony (not cleared by a nomination). */
  const lastCeremonyAt = useRef(0);
  const holdTimers = useRef<number[]>([]);

  useEffect(() => engine.attach(ctx), [engine, ctx]);
  useEffect(
    () => () => {
      holdTimers.current.forEach(t => window.clearTimeout(t));
      holdTimers.current = [];
    },
    []
  );
  useEffect(() => engine.setFlavour(flavour), [engine, flavour]);

  /** A gap callout as a color line: lowest priority, rendered clips only, gone when stale. */
  const sayGap = (cue: Cue) => {
    // Malayalam commentary speaks instead (useCommentary): no English line, no cue settled here.
    if (!engine.intensityOn || engine.weak || engine.commentaryActive()) return;
    const now = Date.now();
    if (now > cue.expiresAt || !claimOnce(`narr:cue:${cue.id}:${cue.at}`, 15000)) return;
    const l = liveRef.current;
    const level = storeRef.current?.getSnapshot()?.level ?? null;
    const line = calloutLine(scriptRef.current, picker, cue, { level, increment: l.settings?.bid_increment || 10 });
    if (!line) return;
    // Never into a countdown call: the line must end before the next one is due.
    let mustEndBy: number | undefined;
    if (l.timerEndsAt != null) {
      const once = l.timerEndsAt - GOING_ONCE_AT * 1000;
      const twice = l.timerEndsAt - GOING_TWICE_AT * 1000;
      mustEndBy = now < once ? once : now < twice ? twice : l.timerEndsAt;
    }
    const st = storeRef.current;
    engine.say(line, 'color', {
      expiresAt: cue.expiresAt,
      priority: cue.priority,
      mustEndBy,
      durationMs: engine.estimateMs(line),
      // Quiet check at speak time: a bid since the cue was raised makes it stale (and released).
      valid: () => !cue.released,
      onSettle: o => st?.settleCue(cue.serial, o),
    });
  };
  const sayGapRef = useRef(sayGap);
  sayGapRef.current = sayGap;

  // Delivery follows the intensity store; time-driven gap cues (lull, unsold risk) are said from
  // here, cues raised by a bid right after its bid line (narrateBatch). Level / armed changes replan.
  const store = options.intensity ?? null;
  useEffect(() => {
    if (!store) {
      engine.setIntensity(null);
      return;
    }
    let handled = store.getSnapshot()?.gapCues.at(-1)?.serial ?? 0;
    let planKey = '';
    const apply = () => {
      const s = store.getSnapshot();
      engine.setIntensity(s ? { heat: s.heat, level: s.level, hush: s.hush } : null);
      if (!s) return;
      for (const cue of s.gapCues) {
        if (cue.serial <= handled) continue;
        handled = cue.serial;
        if (cue.seq == null) sayGapRef.current(cue);
      }
      const key = `${s.level}|${s.hush}|${s.armed.map(a => `${a.id}:${a.teams.join(',')}`).join(';')}`;
      if (key !== planKey) {
        planKey = key;
        window.setTimeout(() => planRef.current(), 30);
      }
    };
    apply();
    const un = store.subscribe(apply);
    const unEngine = engine.subscribe(apply); // "Read the room" toggled
    return () => {
      un();
      unEngine();
      engine.setIntensity(null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store, engine]);

  const { events } = live;
  useEffect(() => {
    const maxSeq = events.length ? events[events.length - 1].seq : 0;
    if (lastSeq.current === null) {
      lastSeq.current = maxSeq;
      return;
    }
    const fresh = events.filter(e => e.seq > (lastSeq.current ?? 0));
    lastSeq.current = Math.max(lastSeq.current, maxSeq);
    if (!fresh.length) return;
    narrateBatch(fresh);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [events]);

  function narrateBatch(fresh: AuctionEvent[]) {
    // Malayalam commentary narrates these events (useCommentary); the English script stays silent.
    if (engine.commentaryActive()) return;
    const l = liveRef.current;
    const sc = scriptRef.current;
    const increment = l.settings?.bid_increment || 10;
    // Intensity first (idempotent ingest, so hook order doesn't matter): the level after these
    // events, and the callouts they raised.
    const ist = intensityNow();
    const cues: Cue[] = ist ? storeRef.current!.cuesFor(fresh) : [];
    // Bookkeeping first (burst window, last bid, ceremony) so the countdown rules see every bid.
    for (const ev of fresh) {
      if (ev.type === 'bid') {
        bidTimes.current = [...bidTimes.current, ev.at].filter(t => ev.at - t <= BURST_WINDOW_MS);
        lastBidAt.current = Math.max(lastBidAt.current, ev.at);
      } else if (ev.type === 'sold' || ev.type === 'unsold') ceremonyAt.current = lastCeremonyAt.current = ev.at;
      else if (ev.type === 'nominated') ceremonyAt.current = 0;
    }
    const claim = (ev: AuctionEvent) => claimOnce(`narr:${eventCueKey(ev)}`, 15000);
    const ceremony = [...fresh].reverse().find(e => e.type === 'sold' || e.type === 'unsold');
    // Order within an update: status → bids → sold/unsold → nominated.
    for (const ev of fresh) {
      if (ev.type !== 'status' || !claim(ev)) continue;
      if (ev.to === 'paused') engine.say(scriptLine(sc, picker, 'pause'), 'major');
      else if (ev.from === 'paused' && ev.to === 'active') engine.say(scriptLine(sc, picker, 'resume'), 'major');
      else if (ev.to === 'completed' && claimOnce('narr:end', 60000)) engine.say(scriptLine(sc, picker, 'end'), 'major');
    }
    if (!ceremony) {
      // Bids: only the latest matters (the queue also throttles and cuts).
      const bid = [...fresh].reverse().find(e => e.type === 'bid');
      if (bid && bid.type === 'bid' && claim(bid)) {
        const tail = cues.find(c => c.form === 'tail' && c.seq === bid.seq) ?? null;
        engine.say(
          bidLine(
            sc,
            picker,
            {
              amount: bid.amount,
              team: bid.team?.name ?? null,
              previousTeam: bid.previousTeam?.name ?? null,
              delta: bid.delta,
              increment,
              burst: ist ? Math.max(1, ist.signals.burst) : bidTimes.current.length,
              count: Math.max(1, ist ? ist.signals.bidCount : l.currentBids.length),
              ...(ist ? { level: ist.level, hush: ist.hush } : {}),
            },
            tail
          ),
          'bid',
          tail ? { onSettle: o => storeRef.current?.settleCue(tail.serial, o) } : {}
        );
        // A gap callout raised by this bid (a milestone) waits for the bid line, then may speak.
        for (const c of cues) if (c.form === 'gap' && c.seq === bid.seq) sayGap(c);
      }
    } else if (claim(ceremony)) {
      if (ceremony.type === 'sold') {
        const suffix = cues.find(c => c.form === 'suffix' && c.seq === ceremony.seq) ?? null;
        const peakLevel = ist ? (ist.endedLot?.seq === ceremony.seq ? ist.endedLot.peakLevel : ist.peakLevel) : undefined;
        engine.say(
          soldLine(sc, picker, { name: ceremony.player.full_name, team: ceremony.team?.name ?? null, amount: ceremony.price, ...(peakLevel ? { peakLevel } : {}) }, increment, suffix),
          'major',
          { delayMs: soldDelayRef.current, ...(suffix ? { onSettle: (o: 'spoken' | 'cut' | 'dropped') => storeRef.current?.settleCue(suffix.serial, o) } : {}) }
        );
      } else if (ceremony.type === 'unsold') {
        engine.say(scriptLine(sc, picker, 'unsold', { name: ceremony.player.full_name }), 'major', { delayMs: UNSOLD_DELAY_MS });
      }
    }
    const nom = [...fresh].reverse().find(e => e.type === 'nominated');
    if (nom && nom.type === 'nominated' && claim(nom)) {
      const lot = l.sold.length + l.unsold.length + 1;
      const line = nominateLine(sc, picker, { lot, name: nom.player.full_name, position: nom.player.position ?? null, amount: nom.startingBid });
      // Straight after a sale ("next player" shortcut): let the ceremony breathe, like the overlay host does.
      const hold = lastCeremonyAt.current ? NOMINATE_AFTER_CEREMONY_MS - (Date.now() - lastCeremonyAt.current) : 0;
      if (hold > 0) holdTimers.current.push(window.setTimeout(() => engine.say(line, 'major'), hold));
      else engine.say(line, 'major');
    } else if (ceremony && !l.currentPlayer && l.upcoming.length === 0 && claimOnce('narr:end', 60000)) {
      // Ring empty, nobody left: queued behind the ceremony line.
      engine.say(scriptLine(sc, picker, 'end'), 'major');
    }
  }

  // Neural voice: render the likely next lines in idle time (after each change in the ring, and
  // when the model becomes ready). Runs after the events effect, so the rotation is current.
  const planNow = () => {
    if (engine.commentaryActive()) return; // no English clips to render
    const l = liveRef.current;
    if (!l.auction || l.auction.status === 'completed') return;
    const inc = l.settings?.bid_increment || 10;
    // The next player is a random draw: plan the nomination for every candidate.
    const nextLot = l.sold.length + l.unsold.length + (l.currentPlayer ? 2 : 1);
    const weak = engine.weak;
    const hasLeader = !!l.auction.current_bidder_team_id;
    const st = storeRef.current && engine.intensityOn ? storeRef.current.getSnapshot() : null;
    engine.prefetch(
      planLines({
        script: scriptRef.current,
        picker,
        increment: inc,
        teams: l.teams.map(t => t.name),
        leader: hasLeader ? l.currentBidderTeam?.name ?? null : null,
        amount: hasLeader ? l.auction.current_bid : l.currentAuctionPlayer?.starting_bid ?? l.auction.current_bid ?? 0,
        bidCount: l.currentBids.length,
        player: l.currentPlayer ? { name: l.currentPlayer.full_name } : null,
        next: l.upcoming
          .filter(ap => ap.player && ap.player_id !== l.currentPlayer?.id)
          .map(ap => ({ lot: nextLot, name: ap.player!.full_name, position: ap.player!.position ?? null, amount: ap.starting_bid })),
        // A fight makes jumps likelier: look further up the ladder from building on.
        depth: weak ? 2 : st && levelRank(st.level) >= 1 ? 6 : 4,
        ladder: {
          from: Math.min(l.currentAuctionPlayer?.starting_bid ?? Infinity, ...l.upcoming.map(u => u.starting_bid), inc * 5),
          to: Math.max(0, ...l.teams.map(t => walletLeft(t, 1000))),
        },
        bids: weak ? 'amounts' : true,
        intensity: st ? { level: st.level, hush: st.hush, peakLevel: st.peakLevel, activeBidders: st.signals.activeBidders } : null,
        armed: st && !weak ? st.armed : [],
      })
    );
  };
  const planRef = useRef(planNow);
  planRef.current = planNow;
  useEffect(() => engine.onNeuralReady(() => planRef.current()), [engine]);
  const planSig = `${live.currentPlayer?.id ?? ''}|${live.auction?.current_bid ?? ''}|${live.auction?.current_bidder_team_id ?? ''}|${live.teams.length}|${live.upcoming.length}`;
  useEffect(() => {
    // Let the line for this change start first; plan right after.
    const t = window.setTimeout(() => planRef.current(), 30);
    return () => window.clearTimeout(t);
  }, [planSig]);

  // Malayalam commentary (when the clip library is the active provider).
  useCommentary(live, options.intensity);

  // Countdown calls: "going once" at ~6s, "going twice" at ~3s left.
  const endsAt = live.timerEndsAt;
  const running = live.auction?.status === 'active' && !!live.currentPlayer;
  useEffect(() => {
    if (!running || endsAt == null) return;
    const timers: number[] = [];
    const now = Date.now();
    const calls: Array<['once' | 'twice', number]> = [
      ['once', GOING_ONCE_AT],
      ['twice', GOING_TWICE_AT],
    ];
    for (const [call, s] of calls) {
      const due = endsAt - s * 1000;
      if (due < now - 250) continue;
      timers.push(
        window.setTimeout(() => {
          if (engine.commentaryActive()) return; // the commentary director makes its own countdown calls
          const l = liveRef.current;
          const t = Date.now();
          const moment = countdownMoment({
            call,
            auctionActive: l.auction?.status === 'active',
            hasPlayer: !!l.currentPlayer,
            inCeremony: ceremonyAt.current > 0 && t - ceremonyAt.current < CEREMONY_MS,
            hasLeader: !!l.auction?.current_bidder_team_id,
            sinceLastBidMs: lastBidAt.current ? t - lastBidAt.current : Infinity,
            lateMs: Math.max(0, t - due),
          });
          if (!moment || l.timerEndsAt !== endsAt || !claimOnce(`narr:${call}:${endsAt}`, 30000)) return;
          const amount = l.auction?.current_bid || l.currentAuctionPlayer?.starting_bid || 0;
          const ist = intensityNow();
          const line = countdownLine(
            scriptRef.current,
            picker,
            moment,
            { team: l.currentBidderTeam?.name ?? 'the room', amount, ...(ist ? { level: ist.level, hush: ist.hush, peakLevel: ist.peakLevel } : {}) },
            l.settings?.bid_increment || 10
          );
          engine.say(line, 'timer');
        }, Math.max(0, due - now))
      );
    }
    return () => timers.forEach(t => window.clearTimeout(t));
  }, [endsAt, running, engine, picker]);
}
