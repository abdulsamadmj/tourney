import React, { Component, Suspense, lazy, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, useAnimate } from 'motion/react';
import type { Player, Team } from '@/types/database.types';
import type { AuctionEvent, BidEvent, LiveAuctionState, StageProps } from '../types';
import { lastLotOf, lotNumberOf, memberCount, useCountdown, useStageSize, walletLeft, type LastLot } from '../../live';
import { FORCE_2D, hammerBus, hasWebGL, startOf, useHammerBus, type StageLayout } from './bus';
import { T } from './choreo';
import { SHOTS, cardRect } from './rig';
import { Gavel2D, type GavelCue } from './Gavel2D';
import { PropIcon } from './PropIcon';
import {
  Chip,
  Crest,
  EASE_SNAP,
  burstOf,
  fillOf,
  fmt,
  frozenFor,
  nameScale,
  pad2,
  posShort,
  splitName,
  useMarks,
} from './shared';
import type { SceneCue, SceneProps } from './scene/Scene';
import { preloadSamples } from '@/lib/sfx';
import { HAMMER_SAMPLES } from './sfx';
import { stageClearTimeout, stageNow, stageTimeout } from '../../live/stageClock';

/** The 3D scene: its own chunk (three + fiber + drei), loaded only for this theme. */
const Scene = lazy(() => import('./scene/Scene'));

/* --------------------------------------------------------------------------
   Timing helpers
   -------------------------------------------------------------------------- */

/** True while stageNow() < until; re-renders when it flips. */
function useUntil(until: number | null): boolean {
  const [, bump] = useState(0);
  const active = until != null && stageNow() < until;
  useEffect(() => {
    if (until == null) return;
    const ms = until - stageNow();
    if (ms <= 0) return;
    const t = stageTimeout(() => bump(x => x + 1), ms + 4);
    return () => stageClearTimeout(t);
  }, [until]);
  return active;
}

/** Last 5 seconds of the bid clock (flips by timeout, not per frame). */
function useTension(endsAt: number | null, active: boolean): boolean {
  const at = endsAt != null && active ? endsAt - 5000 : null;
  const [, bump] = useState(0);
  const on = at != null && stageNow() >= at;
  useEffect(() => {
    if (at == null) return;
    const ms = at - stageNow();
    if (ms <= 0) return;
    const t = stageTimeout(() => bump(x => x + 1), ms + 4);
    return () => stageClearTimeout(t);
  }, [at]);
  return on;
}

function latestBid(events: AuctionEvent[]): BidEvent | null {
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    if (e.type === 'bid') return e;
  }
  return null;
}

/* --------------------------------------------------------------------------
   View model
   -------------------------------------------------------------------------- */

type Mode = 'live' | 'sold' | 'unsold' | 'idle';

interface Row {
  id: string;
  team: Team | null;
  title: string;
  amount: number;
}

interface Gated {
  value: number;
  leader: Team | null;
  bids: LiveAuctionState['currentBids'];
  endsAt: number | null;
  playerId: string | null;
}

/**
 * The ring empties in the same snapshot that emits sold / unsold, one render before the overlay
 * host activates the ceremony. Treat a just-detected ceremony as active so the stage never
 * flashes its idle state (and the scene never drops the card) for that one frame.
 */
function pendingCeremony(live: LiveAuctionState, activeEvent: AuctionEvent | null): AuctionEvent | null {
  if (activeEvent && (activeEvent.type === 'sold' || activeEvent.type === 'unsold')) return activeEvent;
  // Sold beats a bid flash or an intro, so a fresh ceremony wins over those too.
  const now = stageNow();
  for (let i = live.events.length - 1; i >= Math.max(0, live.events.length - 4); i--) {
    const e = live.events[i];
    if ((e.type === 'sold' || e.type === 'unsold') && now - e.at < 300) return e;
  }
  return activeEvent;
}

function useView(live: LiveAuctionState, activeEventIn: AuctionEvent | null) {
  const activeEvent = pendingCeremony(live, activeEventIn);
  const soldEv = activeEvent?.type === 'sold' ? activeEvent : null;
  const unsoldEv = activeEvent?.type === 'unsold' ? activeEvent : null;
  const soldPhase = useMarks(soldEv, [T.soldReveal, T.soldOut], true);
  const unsoldPhase = useMarks(unsoldEv, [T.unsoldSlide]);

  // The plaque, leader, rows and clock change on the gavel's tap frame, not before it.
  const latest = latestBid(live.events);
  const ceremony = activeEvent?.type === 'sold' || activeEvent?.type === 'unsold';
  const burst = latest ? burstOf(live.events, latest) : 0;
  const tapMs = burst >= 3 ? T.burstTap : T.bidTap;
  const gateUntil = latest && !ceremony ? startOf(latest) + tapMs : null;
  const gated = useUntil(gateUntil);
  const ap0 = live.currentPlayer ? live.auctionPlayers.find(a => a.player_id === live.currentPlayer!.id) ?? null : null;
  const fresh: Gated = {
    value: live.auction?.current_bid ?? ap0?.starting_bid ?? 0,
    leader: live.currentBidderTeam,
    bids: live.currentBids,
    endsAt: live.timerEndsAt,
    playerId: live.currentPlayer?.id ?? null,
  };
  const stable = useRef(fresh);
  if (!gated || stable.current.playerId !== fresh.playerId) stable.current = fresh;
  const g = gated ? stable.current : fresh;

  let mode: Mode;
  let player: Player | null;
  if (soldEv && soldPhase < 2) {
    mode = 'sold';
    player = soldEv.player;
  } else if (unsoldEv) {
    mode = 'unsold';
    player = unsoldEv.player;
  } else if (live.currentPlayer) {
    mode = 'live';
    player = live.currentPlayer;
  } else {
    mode = 'idle';
    player = null;
  }

  const ap = player ? live.auctionPlayers.find(a => a.player_id === player!.id) ?? null : null;
  const value = mode === 'sold' ? soldEv!.price : g.value;
  const leaderRaw = mode === 'sold' ? soldEv!.team : mode === 'live' ? g.leader : null;
  const leader = leaderRaw ? live.teamsById[leaderRaw.id] ?? leaderRaw : null;
  const hasBids = mode === 'live' ? g.bids.length > 0 || !!g.leader : true;

  return {
    mode,
    player,
    ap,
    lot: lotNumberOf(live, player?.id),
    total: live.auctionPlayers.length,
    value,
    leader,
    hasBids,
    bids: g.bids,
    endsAt: g.endsAt,
    paused: live.auction?.status === 'paused',
    soldEv,
    soldPhase,
    unsoldEv,
    unsoldPhase,
    activeEvent,
    latest,
    burst,
    gated,
  };
}

type View = ReturnType<typeof useView>;

/* --------------------------------------------------------------------------
   Pieces
   -------------------------------------------------------------------------- */

/** rAF timer: ivory box; crimson in the last 10s; `Going once` / `Going twice` in the last 5s. */
const Clock: React.FC<{ endsAt: number | null; paused: boolean; reduced: boolean; caption: boolean }> = ({ endsAt, paused, reduced, caption }) => {
  const left = useCountdown(paused ? null : endsAt);
  const secs = left == null ? null : Math.ceil(left);
  const tier = paused ? 'hold' : secs == null ? 'off' : secs <= 10 ? (secs <= 5 ? 'crit' : 'warn') : 'ok';
  const [scope, animate] = useAnimate();
  const prev = useRef(endsAt);
  useEffect(() => {
    const p = prev.current;
    prev.current = endsAt;
    if (reduced || endsAt == null || p == null || endsAt <= p + 500 || !scope.current) return;
    animate('.hm-timer-flash', { opacity: [1, 1, 0] }, { duration: 0.08, times: [0, 0.5, 1] });
  }, [endsAt, reduced, animate, scope]);
  const going = !paused && secs != null && secs > 0 && secs <= 5 ? (secs >= 4 ? 'Going once' : 'Going twice') : null;
  return (
    <div className="hm-timer" ref={scope} aria-label={paused ? 'Auction on hold' : `${secs ?? 0} seconds left`}>
      {caption && going && <span className="hm-serif hm-going">{going}</span>}
      <div className="hm-timer-box hm-num" data-tier={tier}>
        <span className="hm-timer-flash" />
        <span style={{ position: 'relative' }}>{paused ? 'HOLD' : `00:${pad2(secs ?? 0)}`}</span>
      </div>
    </div>
  );
};

/** Plaque value: old digits cut on the tap frame, new ones drop 12px with 1.08 → 1 (200ms). */
const Value: React.FC<{ value: number; reduced: boolean }> = ({ value, reduced }) => (
  <span className="hm-value-box">
    <motion.span
      key={value}
      className="hm-value"
      initial={reduced ? false : { y: -12, scale: 1.08 }}
      animate={{ y: 0, scale: 1, transition: { duration: 0.2, ease: EASE_SNAP } }}
    >
      {fmt(value)}
    </motion.span>
  </span>
);

const Plaque: React.FC<{ v: View; reduced: boolean; label?: boolean; gavel?: React.ReactNode }> = ({ v, reduced, label = true, gavel }) => {
  const passed = v.mode === 'unsold';
  const opening = v.mode === 'live' && !v.hasBids;
  return (
    <div className="hm-plaque-wrap" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
      {label && <div className="hm-serif hm-open-label">{opening ? 'Opening bid' : ''}</div>}
      <div style={{ position: 'relative' }}>
        <motion.div
          className="hm-plaque"
          data-passed={passed ? '' : undefined}
          initial={false}
          animate={{ opacity: 1 }}
        >
          {passed ? (
            <span className="hm-passed">Not sold</span>
          ) : (
            <>
              <Value value={v.value} reduced={reduced} />
              <span className="hm-unit">TKN</span>
            </>
          )}
        </motion.div>
        {gavel}
      </div>
    </div>
  );
};

const Leader: React.FC<{ v: View; reduced: boolean; crest: boolean; xn: number | null }> = ({ v, reduced, crest, xn }) => {
  const t = v.leader;
  if (v.mode === 'idle' || v.mode === 'unsold') return null;
  return (
    <div className="hm-leader">
      <AnimatePresence initial={false} mode="popLayout">
        <motion.div
          key={t?.id ?? 'none'}
          initial={reduced ? { opacity: 0 } : { clipPath: 'inset(0% 100% 0% 0%)' }}
          animate={{ opacity: 1, clipPath: 'inset(0% 0% 0% 0%)', transition: { duration: reduced ? 0.15 : 0.18, ease: EASE_SNAP } }}
          exit={{ opacity: 0, transition: { duration: 0.08 } }}
          style={{ maxWidth: '100%', display: 'flex' }}
        >
          {t ? (
            <div className="hm-leader-plate">
              <span className="hm-leader-slab" style={{ background: fillOf(t) }} />
              {crest && <Crest team={t} className="hm-leader-crest" />}
              <span className="hm-leader-name" style={{ fontSize: `calc(var(--hm-fs-l2) * ${t.name.length > 16 ? 0.72 : t.name.length > 12 ? 0.86 : 1})` }}>
                {t.name}
              </span>
            </div>
          ) : (
            <div className="hm-leader-none">No bids yet</div>
          )}
        </motion.div>
      </AnimatePresence>
      {t && xn != null && xn >= 3 && <span className="hm-xn hm-num">×{xn}</span>}
    </div>
  );
};

const Rows: React.FC<{ rows: Row[]; count: number; reduced: boolean; rowH: string }> = ({ rows, count, reduced, rowH }) => (
  <div className="hm-rows" style={{ height: `calc(${rowH} * ${count})` }}>
    <AnimatePresence initial={false}>
      {rows.slice(0, count).map((r, i) => {
        const top = i === 0;
        return (
          <motion.div
            key={r.id}
            className="hm-row"
            data-top={top ? '' : undefined}
            style={{ height: `calc(${rowH} - 0.8vh)` }}
            initial={reduced ? { opacity: 0, top: `calc(${rowH} * ${i})` } : { clipPath: 'inset(0% 100% 0% 0%)', top: `calc(${rowH} * ${i})` }}
            animate={{
              clipPath: 'inset(0% 0% 0% 0%)',
              opacity: 1,
              top: `calc(${rowH} * ${i})`,
              transition: reduced ? { duration: 0.15 } : { delay: (T.bidBadge - T.bidTap) / 1000, duration: 0.2, ease: EASE_SNAP },
            }}
            exit={{ opacity: 0, transition: { duration: reduced ? 0.15 : 0.14 } }}
          >
            {top ? <span className="hm-row-plate" /> : <span className="hm-row-slab" style={{ background: fillOf(r.team) }} />}
            <Chip team={r.team} />
            <span className="hm-row-team">{r.title}</span>
            <span className="hm-row-amt hm-num">{fmt(r.amount)}</span>
          </motion.div>
        );
      })}
    </AnimatePresence>
  </div>
);

/** Previous lot's result under the bids: a quieter cousin of the bid rows (slab, no ivory plate). */
const LastLotRow: React.FC<{ lot: LastLot; reduced: boolean }> = ({ lot, reduced }) => {
  const sold = lot.status === 'sold';
  const bg = sold ? fillOf(lot.team) : 'var(--line)';
  return (
    <div className="hm-last" data-status={lot.status}>
      <div className="hm-label hm-last-head">Last lot</div>
      <div className="hm-last-box">
        <AnimatePresence initial={false}>
          <motion.div
            key={lot.id}
            className="hm-last-in"
            initial={reduced ? { opacity: 0 } : { clipPath: 'inset(0% 100% 0% 0%)' }}
            animate={{ clipPath: 'inset(0% 0% 0% 0%)', opacity: 1, transition: { duration: reduced ? 0.15 : 0.2, ease: EASE_SNAP } }}
            exit={{ opacity: 0, transition: { duration: reduced ? 0.15 : 0.14 } }}
          >
            <span className="hm-row-slab" style={{ background: bg }} />
            {sold ? <Chip team={lot.team} /> : <span className="hm-chip hm-chip--none">–</span>}
            <span className="hm-last-txt">
              <span className="hm-last-name">{splitName(lot.player?.full_name).last || 'Player'}</span>
              <span className="hm-last-team">{sold ? lot.team?.name ?? 'Sold' : 'No sale'}</span>
            </span>
            <span className="hm-last-tag hm-label">{sold ? 'Sold' : 'Unsold'}</span>
            {sold && <span className="hm-last-amt hm-num">{fmt(lot.price)}</span>}
          </motion.div>
        </AnimatePresence>
      </div>
    </div>
  );
};

/** Purse strip: crest, tokens left, squad; the leader's cell on an ivory plate. */
const Purses: React.FC<{ live: LiveAuctionState; leaderId: string | null; outbidId: string | null; className: string }> = ({ live, leaderId, outbidId, className }) => {
  const max = live.settings?.max_squad_size ?? 10;
  const budget = live.settings?.token_budget_per_team ?? 1000;
  return (
    <div className={className}>
      {live.teams.map(t => (
        <div key={t.id} className="hm-purse" data-lead={t.id === leaderId ? '' : undefined} aria-label={t.name}>
          <Crest team={t} className="hm-purse-crest" />
          <span className="hm-purse-nums">
            <span className="hm-purse-tok hm-num">{fmt(walletLeft(t, budget))}</span>
            <span className="hm-purse-sq hm-num">
              {memberCount(t)}/{max}
            </span>
          </span>
          <AnimatePresence>
            {outbidId === t.id && (
              <motion.span
                key="ob"
                className="hm-outbid hm-label"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1, transition: { duration: 0.1 } }}
                exit={{ opacity: 0, transition: { duration: 0.12 } }}
              >
                Outbid
              </motion.span>
            )}
          </AnimatePresence>
        </div>
      ))}
    </div>
  );
};

const NameBlock: React.FC<{ player: Player; reduced: boolean; narrow?: boolean; pos?: boolean }> = ({ player, reduced, narrow = true, pos = true }) => {
  const { first, last } = splitName(player.full_name);
  const wipe = (delay: number) =>
    reduced
      ? { initial: { opacity: 0 }, animate: { opacity: 1, transition: { duration: 0.15 } } }
      : {
          initial: { clipPath: 'inset(-10% 100% -10% 0%)' },
          animate: { clipPath: 'inset(-10% -2% -10% 0%)', transition: { delay, duration: 0.26, ease: EASE_SNAP } },
        };
  return (
    <div key={player.id}>
      {pos && posShort(player.position) && <div className="hm-label hm-pos">{posShort(player.position)}</div>}
      {first && (
        <motion.div className="hm-first" {...wipe(0.3)}>
          {first}
        </motion.div>
      )}
      <motion.div className="hm-surname" style={{ ['--hm-k' as string]: nameScale(last, narrow) }} {...wipe(0.38)}>
        {last}
      </motion.div>
    </div>
  );
};

const PhotoImg: React.FC<{ player: Player }> = ({ player }) =>
  player.photo_url ? (
    <img src={player.photo_url} alt={player.full_name} draggable={false} />
  ) : (
    <div className="hm-photo-none">{(player.full_name || '?').charAt(0)}</div>
  );

class SceneBoundary extends Component<{ onError: () => void; children: React.ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch() {
    this.props.onError();
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

/* --------------------------------------------------------------------------
   Stage
   -------------------------------------------------------------------------- */

export const HammerStage: React.FC<StageProps> = ({ live, activeEvent, reducedMotion: reduced, kiosk }) => {
  const size = useStageSize();
  const aspect = size.width / Math.max(1, size.height);
  const layout: StageLayout = size.height < 500 ? 'short' : aspect < 0.9 ? 'portrait' : 'desk';
  const bus = useHammerBus();
  const v = useView(live, activeEvent);
  const { mode, player, paused } = v;

  // 2D only when there is no WebGL at all or `?hammer3d=0` (and on short viewports, below).
  const [failed] = useState(() => FORCE_2D || !hasWebGL());
  // A lost context or a failed build remounts the canvas (2D backdrop shows meanwhile).
  const [glKey, setGlKey] = useState(0);
  const retries = useRef(0);
  const retryTimer = useRef(0);
  useEffect(() => () => stageClearTimeout(retryTimer.current), []);
  const want3d = !failed && layout !== 'short';
  const ready = want3d && bus.scene === 'ready';

  useLayoutEffect(() => {
    hammerBus.set({ layout, scene: want3d ? (hammerBus.get().scene === 'ready' ? 'ready' : 'loading') : failed ? 'failed' : 'off' });
  }, [layout, want3d, failed]);
  useEffect(() => () => hammerBus.set({ scene: 'off', card: null, revealCard: null }), []);
  // Recorded cues (gavel, cheer, fanfare): fetch now, decode once audio is unlocked.
  useEffect(() => {
    const urls = Object.values(HAMMER_SAMPLES);
    preloadSamples(urls);
    const again = () => preloadSamples(urls);
    window.addEventListener('pointerdown', again, { once: true });
    window.addEventListener('keydown', again, { once: true });
    return () => {
      window.removeEventListener('pointerdown', again);
      window.removeEventListener('keydown', again);
    };
  }, []);
  // Layout changes remount the canvas variant: wait for it to draw again.
  const lastLayout = useRef(layout);
  useEffect(() => {
    if (lastLayout.current !== layout && want3d) hammerBus.set({ scene: 'loading' });
    lastLayout.current = layout;
  }, [layout, want3d]);

  // Card rect at rest (DOM photo fallback and the name under the card), same maths as the scene.
  const rect = useMemo(() => cardRect(SHOTS.rest, aspect), [aspect]);
  useEffect(() => {
    if (!ready) hammerBus.set({ card: { x: rect.x * size.width, y: rect.y * size.height, w: rect.w * size.width, h: rect.h * size.height } });
  }, [rect, ready, size.width, size.height]);

  // Event cue for the gavel (3D or 2D), from the overlay host's active event.
  const cueEv = v.activeEvent && v.activeEvent.type !== 'status' ? v.activeEvent : null;
  const cue: SceneCue | null = useMemo(() => {
    if (!cueEv) return null;
    const kind = cueEv.type === 'bid' ? (burstOf(live.events, cueEv) >= 3 ? 'burst' : 'bid') : cueEv.type;
    return { id: cueEv.id, kind, t0: startOf(cueEv), frozen: cueEv.type === 'sold' ? frozenFor(cueEv.id) : null };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cueEv?.id]);
  const gavelCue: GavelCue | null = cue && cue.kind !== 'nominated' ? { id: cue.id, kind: cue.kind, t0: cue.t0, frozen: cue.frozen } : null;
  const tension = useTension(v.endsAt, mode === 'live' && !paused);

  // Transient marks.
  const latest = v.latest && player && v.latest.player?.id === player.id ? v.latest : null;
  const xnOn = useUntil(latest ? latest.at + 2000 : null);
  const xn = latest && xnOn && v.burst >= 3 && !v.gated ? v.burst : null;
  const outbidOn = useUntil(latest?.previousTeam ? startOf(latest) + T.bidTap + 600 : null);
  const outbidId = outbidOn && !v.gated && latest?.previousTeam && latest.previousTeam.id !== latest.team?.id ? latest.previousTeam.id : null;

  // Sold: stage DOM fades out (the name stays until the reveal), back at 4100 with the new state.
  const chromeOut = mode === 'sold';
  const nameOut = (mode === 'sold' && layout !== 'desk' ? v.soldPhase >= 1 : mode === 'sold') || (mode === 'unsold' && v.unsoldPhase >= 1);

  // Previous lot's result under the bids (not while idle: the column already lists the sales; not on short screens).
  const lastLot = mode === 'idle' || layout === 'short' || size.height < 640 ? null : lastLotOf(live, player?.id ?? null);
  const rowsCount = layout === 'desk' ? (size.height >= 1000 ? 5 : 4) : lastLot ? 2 : 3;
  const rows: Row[] = useMemo(() => {
    if (mode === 'idle') {
      return live.sold.slice(0, 4).map(s => {
        const team = s.winning_team ?? (s.winning_team_id ? live.teamsById[s.winning_team_id] : null) ?? null;
        return { id: `sold-${s.id}`, team, title: splitName(s.player?.full_name).last || 'Player', amount: s.final_price ?? 0 };
      });
    }
    if (mode === 'unsold') return [];
    return v.bids.map(b => {
      const team = b.team ?? live.teamsById[b.team_id] ?? null;
      return { id: b.id, team, title: team?.name ?? 'Team', amount: b.amount };
    });
  }, [mode, live.sold, live.teamsById, v.bids]);

  // Surprise: idle never names, shows or positions the next player; only how far through the pool we are.
  const remaining = live.upcoming.filter(a => a.player_id !== player?.id).length;
  const closed = live.auctionPlayers.length > 0 && remaining === 0;
  const standbyLine = !closed && v.total > 0 ? `Next lot ${pad2(v.total - remaining + 1)} of ${pad2(v.total)}` : null;
  const status = live.auction?.status;
  const lotText = v.lot != null ? `Lot ${pad2(v.lot)}/${pad2(v.total)}` : null;
  const leaderId = mode === 'live' || mode === 'sold' ? v.leader?.id ?? null : null;

  // Scene props.
  const sceneProps: SceneProps = {
    variant: layout === 'portrait' ? 'mini' : 'full',
    cue,
    idle: mode === 'idle',
    paused,
    reduced,
    leader: mode === 'live' ? live.currentBidderTeam : mode === 'sold' ? v.leader : null,
    player: player ? { id: player.id, photo: player.photo_url ?? null } : null,
    position: player?.position ?? null,
    timerEndsAt: mode === 'live' && !paused ? live.timerEndsAt : null,
    onReady: () => hammerBus.set({ scene: 'ready' }),
    onFail: () => {
      hammerBus.set({ scene: 'loading' });
      stageClearTimeout(retryTimer.current);
      const wait = Math.min(8000, 800 * Math.pow(2, retries.current++));
      retryTimer.current = stageTimeout(() => setGlKey(k => k + 1), wait);
    },
  };
  if (bus.scene === 'ready' && retries.current) retries.current = 0;
  const sceneEl = want3d ? (
    <SceneBoundary key={glKey} onError={sceneProps.onFail}>
      <Suspense fallback={null}>
        <Scene {...sceneProps} />
      </Suspense>
    </SceneBoundary>
  ) : null;

  const liveChip = (
    <span className="hm-live hm-label">
      <i className="hm-dot" data-on={status === 'active' && !paused && !reduced ? '' : undefined} data-off={status !== 'active' || paused ? '' : undefined} />
      {paused ? 'Paused' : status === 'active' ? 'Live' : status === 'completed' ? 'Closed' : 'Off air'}
    </span>
  );
  const showClock = mode === 'live' || paused;
  const clock = showClock ? <Clock endsAt={v.endsAt} paused={paused} reduced={reduced} caption={layout === 'desk'} /> : null;

  /* ---------------------------- portrait ---------------------------- */
  if (layout === 'portrait') {
    const photoPlayer = mode === 'idle' ? null : player;
    return (
      <div className="hm-stage" data-layout="portrait" data-kiosk={kiosk ? '' : undefined}>
        <div className="hm-p-top">
          {!kiosk && <span className="hm-wordmark">T</span>}
          {!kiosk && liveChip}
          {lotText && <span className="hm-label hm-lot hm-num">{lotText}</span>}
        </div>
        <div className="hm-p-hero">
          {photoPlayer ? (
            <>
              <AnimatePresence initial={false}>
                <motion.div
                  key={photoPlayer.id}
                  style={{ position: 'absolute', inset: 0 }}
                  initial={reduced ? { opacity: 0 } : { x: '30%', opacity: 0 }}
                  animate={{ x: '0%', opacity: nameOut ? 0 : 1, transition: { duration: reduced ? 0.15 : 0.45, ease: EASE_SNAP } }}
                  exit={{ opacity: 0, transition: { duration: 0.15 } }}
                >
                  <PhotoImg player={photoPlayer} />
                </motion.div>
              </AnimatePresence>
              <div className="hm-p-hero-scrim" />
              <div className="hm-p-name" style={{ opacity: nameOut ? 0 : 1, transition: 'opacity 250ms linear' }}>
                <NameBlock key={photoPlayer.id} player={photoPlayer} reduced={reduced} narrow={false} />
              </div>
            </>
          ) : (
            <div style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', justifyContent: 'center', alignItems: 'center', gap: '1.4vh', background: 'var(--surface)' }}>
              <span className="hm-standby-word">{closed ? 'Sale closed' : 'Stand by'}</span>
              {standbyLine && <span className="hm-standby-next">{standbyLine}</span>}
            </div>
          )}
        </div>
        <div className="hm-p-plaque-row">
          {sceneEl && (
            <div className="hm-p-mini" data-on={ready ? '' : undefined}>
              {sceneEl}
            </div>
          )}
          {!ready && mode !== 'idle' && <Gavel2D cue={gavelCue} tension={tension} reduced={reduced} className="hm-p-gavel2d" />}
          {mode !== 'idle' && <Plaque v={v} reduced={reduced} />}
        </div>
        <div className="hm-p-lead">
          <Leader v={v} reduced={reduced} crest xn={xn} />
          {clock}
        </div>
        <div className="hm-p-bids">
          <Rows rows={rows} count={rowsCount} reduced={reduced} rowH={lastLot ? '4.8vh' : '5.2vh'} />
          {mode === 'live' && rows.length === 0 && <div className="hm-empty" style={{ position: 'absolute', top: '0.6vh', left: '1vw' }} />}
          {lastLot && <LastLotRow lot={lastLot} reduced={reduced} />}
        </div>
        <Purses live={live} leaderId={leaderId} outbidId={outbidId} className="hm-p-purses" />
        <PausedOrLot v={v} paused={paused} reduced={reduced} layout={layout} />
      </div>
    );
  }

  /* ----------------------------- short ------------------------------ */
  if (layout === 'short') {
    const photoPlayer = mode === 'idle' ? null : player;
    return (
      <div className="hm-stage" data-layout="short" data-kiosk={kiosk ? '' : undefined}>
        <div className="hm-s-top">
          {!kiosk && <span className="hm-wordmark">T</span>}
          {!kiosk && liveChip}
          {lotText && <span className="hm-label hm-lot hm-num">{lotText}</span>}
          <span style={{ marginLeft: 'auto' }}>{clock}</span>
        </div>
        <div className="hm-s-hero">
          {photoPlayer ? (
            <>
              <motion.div key={photoPlayer.id} style={{ position: 'absolute', inset: 0 }} initial={{ opacity: 0 }} animate={{ opacity: nameOut ? 0 : 1 }}>
                <PhotoImg player={photoPlayer} />
              </motion.div>
              <div className="hm-p-hero-scrim" />
              <div className="hm-p-name" style={{ opacity: nameOut ? 0 : 1, transition: 'opacity 250ms linear' }}>
                <NameBlock key={photoPlayer.id} player={photoPlayer} reduced={reduced} pos={false} />
              </div>
            </>
          ) : (
            <div style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', justifyContent: 'center', alignItems: 'center', gap: '2vh', background: 'var(--surface)' }}>
              <span className="hm-standby-word">{closed ? 'Sale closed' : 'Stand by'}</span>
            </div>
          )}
        </div>
        <div className="hm-s-right">
          {mode === 'idle' ? (
            <div className="hm-standby" style={{ marginTop: 0, textAlign: 'left' }}>
              {standbyLine && (
                <div className="hm-standby-next" style={{ marginTop: 0 }}>
                  {standbyLine}
                </div>
              )}
            </div>
          ) : (
            <div className="hm-s-plaque-row">
              <Plaque v={v} reduced={reduced} label={false} />
              <Gavel2D cue={gavelCue} tension={tension} reduced={reduced} className="hm-s-gavel" />
            </div>
          )}
          <div className="hm-s-lead">
            <Leader v={v} reduced={reduced} crest xn={xn} />
            {mode === 'live' && !v.hasBids && <span className="hm-serif" style={{ color: 'var(--muted)' }}>Opening bid</span>}
          </div>
          <Rows rows={rows} count={3} reduced={reduced} rowH="8.4vh" />
        </div>
        <Purses live={live} leaderId={leaderId} outbidId={outbidId} className="hm-s-purses" />
        <PausedOrLot v={v} paused={paused} reduced={reduced} layout={layout} />
      </div>
    );
  }

  /* ----------------------------- desk ------------------------------- */
  const photoFailed = player && bus.photoFailed === player.id;
  const showDomPhoto = player && mode !== 'idle' && (!ready || photoFailed);
  const nameLeft = `${(rect.x * 100).toFixed(2)}vw`;
  return (
    <div className="hm-stage" data-layout="desk" data-kiosk={kiosk ? '' : undefined}>
      {!ready && (
        <div className="hm-back" aria-hidden="true">
          <div className="hm-back-top" />
          <div className="hm-back-lip" />
          <div className="hm-back-fascia" />
          {mode !== 'idle' && <Gavel2D cue={gavelCue} tension={tension} reduced={reduced} className="hm-back-gavel" />}
          <PropIcon position={mode === 'idle' ? null : player?.position} className="hm-back-prop" />
        </div>
      )}
      {sceneEl && (
        <div className="hm-gl" data-on={ready ? '' : undefined} aria-hidden="true">
          {sceneEl}
        </div>
      )}
      {showDomPhoto && (
        <AnimatePresence>
          <motion.div
            key={player!.id}
            className="hm-photo"
            style={{ left: `${rect.x * 100}vw`, top: `${rect.y * 100}vh`, width: `${rect.w * 100}vw`, height: `${rect.h * 100}vh` }}
            initial={reduced ? { opacity: 0 } : { x: '60%', opacity: 0 }}
            animate={{
              x: mode === 'unsold' && v.unsoldPhase >= 1 ? '80%' : '0%',
              opacity: mode === 'unsold' && v.unsoldPhase >= 1 ? 0 : mode === 'unsold' ? 0.55 : 1,
              transition: { duration: reduced ? 0.15 : 0.5, ease: EASE_SNAP },
            }}
            exit={{ opacity: 0, transition: { duration: 0.2 } }}
          >
            <PhotoImg player={player!} />
          </motion.div>
        </AnimatePresence>
      )}
      <div className="hm-scrim" />

      <div className="hm-ui">
        <div className="hm-top hm-fade" data-out={chromeOut ? '' : undefined}>
          {!kiosk && <span className="hm-wordmark">T</span>}
          {!kiosk && liveChip}
          {lotText && <span className="hm-label hm-lot hm-num">{lotText}</span>}
          <span style={{ marginLeft: 'auto' }} />
          {clock}
        </div>

        <section className="hm-bids hm-fade" data-out={chromeOut ? '' : undefined}>
          <div className="hm-label hm-bids-head">{mode === 'idle' ? 'Latest sales' : 'Latest bids'}</div>
          <Rows rows={rows} count={rowsCount} reduced={reduced} rowH="7.4vh" />
          {mode === 'idle' && rows.length === 0 && <div className="hm-empty">None yet</div>}
          {lastLot && <LastLotRow lot={lastLot} reduced={reduced} />}
        </section>

        <section className="hm-centre hm-fade" data-out={chromeOut ? '' : undefined}>
          {mode === 'idle' ? (
            <div className="hm-standby">
              <div className="hm-standby-word">{closed ? 'Sale closed' : 'Stand by'}</div>
              {standbyLine && <div className="hm-standby-next">{standbyLine}</div>}
            </div>
          ) : (
            <>
              <Plaque v={v} reduced={reduced} />
              <Leader v={v} reduced={reduced} crest={!ready} xn={xn} />
            </>
          )}
        </section>

        {player && mode !== 'idle' && (
          <div className="hm-name" style={{ left: nameLeft, right: '2vw', opacity: nameOut ? 0 : 1, transition: `opacity ${mode === 'unsold' ? 400 : 180}ms linear` }}>
            <NameBlock key={player.id} player={player} reduced={reduced} />
          </div>
        )}

        <div className="hm-fade" data-out={chromeOut ? '' : undefined}>
          <Purses live={live} leaderId={leaderId} outbidId={outbidId} className="hm-purses" />
        </div>
        <PausedOrLot v={v} paused={paused} reduced={reduced} layout={layout} />
      </div>
    </div>
  );
};

/**
 * Paused: an ivory `Auction paused` strap in the centre fascia band. Portrait / short screens put
 * it over the photo, so the price, the leader and the purses stay readable.
 */
const PausedOrLot: React.FC<{ v: View; paused: boolean; reduced: boolean; layout: StageLayout }> = ({ v, paused, reduced, layout }) => {
  const style: React.CSSProperties | undefined =
    layout === 'desk' ? undefined : layout === 'portrait' ? { left: '4vw', width: '92vw', top: '8vh', height: '6vh' } : { left: '3vw', width: '34vw', top: '40vh', height: '12vh' };
  return (
    <AnimatePresence>
      {paused && v.mode !== 'sold' && (
        <motion.div
          key="paused"
          className="hm-band"
          style={{ ...style, zIndex: 3 }}
          initial={{ opacity: 0, y: reduced ? 0 : 10 }}
          animate={{ opacity: 1, y: 0, transition: { duration: reduced ? 0.15 : 0.2, ease: EASE_SNAP } }}
          exit={{ opacity: 0, transition: { duration: 0.15 } }}
        >
          <div className="hm-strap hm-strap-ivory">
            <span className="hm-display">Auction paused</span>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};

export default HammerStage;
