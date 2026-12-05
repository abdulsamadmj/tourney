import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, useAnimate } from 'motion/react';
import type { AuctionEvent, BidEvent, LiveAuctionState, StageProps } from '../types';
import type { Player, Team } from '@/types/database.types';
import { atLeast, lastLotOf, lotNumberOf, memberCount, useCountdown, useStageSize, walletLeft, type LastLot } from '../../live';
import {
  Chip,
  EASE_IN,
  EASE_OVER,
  EASE_SNAP,
  Plate,
  Shield,
  T_BID,
  fillOf,
  fmt,
  nameScale,
  pad2,
  posShort,
  splitName,
  useElapsed,
  useIsPhone,
} from './shared';
import { preloadDeadlineSamples } from './sfx';
import { stageClearTimeout, stageNow, stageTimeout } from '../../live/stageClock';

const DESK_ROWS = 5;
const PHONE_ROWS = 3;

/**
 * Fit one line of text to its box: sets --fit (0.5..1) so the font shrinks instead of truncating.
 * The element's font-size must be written as calc(<base> * var(--fit, 1)).
 */
function useFitLine<T extends HTMLElement>(dep: unknown) {
  const ref = useRef<T>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const run = () => {
      el.style.setProperty('--fit', '1');
      const r = el.scrollWidth > 0 ? el.clientWidth / el.scrollWidth : 1;
      if (r < 1) el.style.setProperty('--fit', String(Math.max(0.5, Math.floor(r * 100) / 100)));
    };
    run();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(run) : null;
    if (el.parentElement) ro?.observe(el.parentElement);
    void document.fonts?.ready.then(run);
    const t = stageTimeout(run, 350);
    return () => {
      ro?.disconnect();
      stageClearTimeout(t);
    };
  }, [dep]);
  return ref;
}

const FitLine: React.FC<{ className: string; text: string; style?: React.CSSProperties; children?: React.ReactNode }> = ({ className, text, style, children }) => {
  const ref = useFitLine<HTMLDivElement>(text);
  return (
    <div ref={ref} className={`${className} dd-fit`} style={style}>
      {children ?? text}
    </div>
  );
};
/** Strap gap as a fraction of strap height (y offsets are in % of own height). */
const GAP_K = 0.14;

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
    const t = stageTimeout(() => bump(x => x + 1), ms + 16);
    return () => stageClearTimeout(t);
  }, [until]);
  return active;
}

/** Latest bid event for the player and the length of its rapid chain (gaps < 2000ms). */
function bidChain(events: AuctionEvent[], playerId: string | null): { last: BidEvent | null; chain: number } {
  let last: BidEvent | null = null;
  let chain = 0;
  let prevAt = 0;
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    if (e.type === 'nominated' || e.type === 'sold' || e.type === 'unsold') {
      if (last) break;
      continue;
    }
    if (e.type !== 'bid') continue;
    if (playerId && e.player && e.player.id !== playerId) break;
    if (!last) {
      last = e;
      chain = 1;
      prevAt = e.at;
      continue;
    }
    if (prevAt - e.at < 2000) {
      chain++;
      prevAt = e.at;
    } else break;
  }
  return { last, chain };
}

/* --------------------------------------------------------------------------
   View model
   -------------------------------------------------------------------------- */

type Mode = 'live' | 'sold' | 'unsold' | 'idle';

interface StreamRow {
  id: string;
  team: Team | null;
  title: React.ReactNode;
  amount: number;
  /** Upcoming lot (idle fill): lot-number chip and a "from" price. */
  lot?: number;
}

function useView(live: LiveAuctionState, activeEvent: AuctionEvent | null) {
  const soldEv = activeEvent?.type === 'sold' ? activeEvent : null;
  const unsoldEv = activeEvent?.type === 'unsold' ? activeEvent : null;
  const soldHoldOver = useElapsed(450, soldEv?.id ?? null);
  const soldHold = Boolean(soldEv) && !soldHoldOver;

  let mode: Mode;
  let player: Player | null;
  if (unsoldEv) {
    mode = 'unsold';
    player = unsoldEv.player;
  } else if (soldEv && soldHold) {
    mode = 'sold';
    player = soldEv.player;
  } else if (live.currentPlayer) {
    mode = 'live';
    player = live.currentPlayer;
  } else {
    mode = 'idle';
    player = null;
  }

  const ap = player ? live.auctionPlayers.find(a => a.player_id === player!.id) ?? null : null;
  const value = mode === 'sold' ? soldEv!.price : live.auction?.current_bid ?? ap?.starting_bid ?? 0;
  const leader: Team | null = mode === 'sold' ? soldEv!.team : mode === 'live' ? live.currentBidderTeam : null;
  const leaderFull = leader ? live.teamsById[leader.id] ?? leader : null;
  const bidsOnPlayer = player ? live.bids.filter(b => b.player_id === player!.id) : [];

  return {
    mode,
    player,
    ap,
    lot: lotNumberOf(live, player?.id),
    total: live.auctionPlayers.length,
    value,
    leader: leaderFull,
    bidCount: mode === 'live' ? live.auction?.bid_count ?? bidsOnPlayer.length : bidsOnPlayer.length,
    bidsOnPlayer,
    paused: live.auction?.status === 'paused',
    soldEv,
    unsoldEv,
  };
}

/* --------------------------------------------------------------------------
   Clock (rAF leaf), drain line
   White plate while > 10s; volt for the last 10s; orange-red for the last 5s.
   -------------------------------------------------------------------------- */

const Clock: React.FC<{ endsAt: number | null; paused: boolean; reduced: boolean }> = ({ endsAt, paused, reduced }) => {
  const left = useCountdown(paused ? null : endsAt);
  const secs = left == null ? null : Math.ceil(left);
  const tier = paused ? 'hold' : secs == null ? 'off' : secs <= 5 ? 'crit' : secs <= 10 ? 'warn' : 'ok';
  const [scope, animate] = useAnimate();
  const lastEnds = useRef(endsAt);

  useEffect(() => {
    const prev = lastEnds.current;
    lastEnds.current = endsAt;
    if (reduced || endsAt == null || prev == null || endsAt <= prev + 500) return;
    animate('.dd-flash', { opacity: [1, 1, 0] }, { duration: 0.12, times: [0, 0.6, 1], delay: T_BID.clock });
  }, [endsAt, reduced, animate]);

  useEffect(() => {
    if (reduced || tier !== 'crit' || !scope.current) return;
    animate(scope.current, { scale: [1, 1.08, 1] }, { duration: 0.12, ease: 'easeOut' });
  }, [secs, tier, reduced, animate, scope]);

  return (
    <div ref={scope} className="dd-clock" aria-label={paused ? 'Auction on hold' : `${secs ?? 0} seconds left`}>
      <div className="dd-clock-box" data-tier={tier}>
        <span className="dd-flash" />
        <span className="dd-clock-digits">
          {paused ? (
            'HOLD'
          ) : (
            <>
              00<span className="dd-colon">:</span>
              {secs == null ? '00' : pad2(secs)}
            </>
          )}
        </span>
      </div>
    </div>
  );
};

const Drain: React.FC<{ endsAt: number | null; paused: boolean; reduced: boolean }> = ({ endsAt, paused, reduced }) => {
  const left = useCountdown(paused ? null : endsAt);
  const show = left != null && left > 0 && left <= 5;
  return (
    <AnimatePresence>
      {show && (
        <motion.div
          key="drain"
          className="dd-drain"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ scaleX: 0, transition: { duration: reduced ? 0 : 0.16 } }}
          style={{ scaleX: Math.max(0, left! / 5) }}
        />
      )}
    </AnimatePresence>
  );
};

/* --------------------------------------------------------------------------
   Header ticker (40px/s; one run always wider than the strip, so no item shows twice)
   -------------------------------------------------------------------------- */

const Ticker: React.FC<{ items: string[]; reduced: boolean }> = ({ items, reduced }) => {
  const boxRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const [dur, setDur] = useState(40);
  const [reps, setReps] = useState(1);
  const key = items.join('|');
  useLayoutEffect(() => {
    const el = trackRef.current;
    const box = boxRef.current;
    if (!el || !box) return;
    const run = el.scrollWidth / 2;
    if (run > 0 && run < box.clientWidth * 1.05 && reps < 4) {
      setReps(r => r + 1);
      return;
    }
    setDur(Math.max(8, run / 40));
  }, [key, reps]);
  const runItems = Array.from({ length: reps }).flatMap(() => items);
  const run = (k: string) =>
    runItems.map((t, i) => (
      <span key={`${k}${i}`} className="dd-ticker-item">
        {t}
        <b>///</b>
      </span>
    ));
  if (reduced) {
    return (
      <div className="dd-ticker" ref={boxRef}>
        <div className="dd-ticker-track" data-static="">
          <span className="dd-ticker-item">{items[0]}</span>
        </div>
      </div>
    );
  }
  return (
    <div className="dd-ticker" aria-hidden="true" ref={boxRef}>
      <div ref={trackRef} className="dd-ticker-track" style={{ ['--dd-ticker-dur' as string]: `${dur}s` }}>
        {run('a')}
        {run('b')}
      </div>
    </div>
  );
};

/* --------------------------------------------------------------------------
   Lower third pieces
   -------------------------------------------------------------------------- */

const leaderScale = (name: string) => (name.length > 18 ? 0.7 : name.length > 13 ? 0.84 : 1);

/** Hard vertical roll: the old value leaves upward as the new one arrives from below. Never two values overlapping. */
const ValueNumber: React.FC<{ value: number; reduced: boolean }> = ({ value, reduced }) => (
  <span className="dd-value-stack">
    <AnimatePresence initial={false}>
      <motion.span
        key={value}
        className="dd-value"
        initial={reduced ? false : { y: '105%' }}
        animate={{ y: '0%', transition: reduced ? { duration: 0 } : { duration: 0.16, ease: EASE_SNAP } }}
        exit={reduced ? { opacity: 0, transition: { duration: 0 } } : { y: '-105%', transition: { duration: 0.16, ease: EASE_SNAP } }}
      >
        {fmt(value)}
      </motion.span>
    </AnimatePresence>
  </span>
);

/** Volt value plate: slam (1 → 1.12 → 1) on each new bid, full saturation throughout. */
const ValuePlate: React.FC<{
  value: number;
  slamKey: string | null;
  reduced: boolean;
  className: string;
  children?: React.ReactNode;
  plus: React.ReactNode;
}> = ({ value, slamKey, reduced, className, children, plus }) => {
  const [scope, animate] = useAnimate();
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    if (reduced || !slamKey || !scope.current) return;
    animate(scope.current, { scale: [1, 1.12, 1] }, { duration: 0.22, delay: T_BID.value, ease: 'easeOut' });
  }, [slamKey, reduced, animate, scope]);
  return (
    <div ref={scope} className={className}>
      <div className="dd-vp-skin">
        <div className="dd-l3-value-in">
          {children}
          <ValueNumber value={value} reduced={reduced} />
          <span className="dd-value-unit">TKN</span>
        </div>
      </div>
      {plus}
    </div>
  );
};

const PlusChip: React.FC<{ bid: BidEvent | null; reduced: boolean }> = ({ bid, reduced }) => {
  const fresh = useUntil(bid ? bid.at + 1400 : null);
  return (
    <AnimatePresence>
      {bid && fresh && bid.delta != null && bid.delta > 0 && (
        <motion.span
          key={bid.id}
          className="dd-plus-pos"
          style={{ originX: 0.2, originY: 1 }}
          initial={reduced ? { opacity: 1 } : { opacity: 0, scale: 0.4 }}
          animate={reduced ? { opacity: 1 } : { opacity: [0, 1, 1], scale: [0.4, 1.12, 1], transition: { delay: 0.06, duration: 0.2, ease: 'easeOut' } }}
          exit={{ opacity: 0, transition: { duration: 0.1 } }}
        >
          <Plate tone="white" className="dd-plus">
            +{bid.delta}
          </Plate>
        </motion.span>
      )}
    </AnimatePresence>
  );
};

/** White leader plate with team slab and crest. Switches on the bid frame (no delay). */
const LeaderCell: React.FC<{
  leader: Team | null;
  meta: React.ReactNode;
  reduced: boolean;
  emptyText: string;
  keyExtra?: string;
}> = ({ leader, meta, reduced, emptyText, keyExtra = '' }) => (
  <AnimatePresence initial={false}>
    <motion.div
      key={(leader?.id ?? 'none') + keyExtra}
      className="dd-leader-cell"
      initial={reduced ? { opacity: 0 } : { clipPath: 'inset(0% 100% 0% 0%)' }}
      animate={
        reduced
          ? { opacity: 1, transition: { duration: 0.15 } }
          : { clipPath: 'inset(0% 0% 0% 0%)', x: '0%', skewX: 0, opacity: 1, transition: { delay: T_BID.leader, duration: 0.16, ease: EASE_SNAP } }
      }
      exit={
        reduced
          ? { opacity: 0, transition: { duration: 0.15 } }
          : { x: '55%', skewX: -10, opacity: 0.9, transition: { delay: T_BID.leader, duration: 0.16, ease: EASE_IN } }
      }
    >
      <div className="dd-leader-plate" data-empty={leader ? undefined : ''}>
        {leader && <span className="dd-leader-slab" style={{ background: fillOf(leader) }} />}
        <div className="dd-leader-in">
          {leader ? (
            <>
              <Shield team={leader} style={{ height: 'calc(var(--dd-fs-leader) * 1.35)', width: 'auto', flex: 'none' }} />
              <div style={{ minWidth: 0 }}>
                <FitLine className="dd-leader-name" text={leader.name} style={{ fontSize: `calc(var(--dd-fs-leader) * ${leaderScale(leader.name)} * var(--fit, 1))` }} />
                <div className="dd-label dd-leader-meta">{meta}</div>
              </div>
            </>
          ) : (
            <div className="dd-leader-name">{emptyText}</div>
          )}
        </div>
      </div>
    </motion.div>
  </AnimatePresence>
);

const NoDeal: React.FC<{ show: boolean; reduced: boolean }> = ({ show, reduced }) => (
  <AnimatePresence>
    {show && (
      <motion.div
        key="nodeal"
        className="dd-nodeal"
        initial={reduced ? { opacity: 0 } : { clipPath: 'inset(0% 100% 0% 0%)' }}
        animate={reduced ? { opacity: 1, transition: { duration: 0.15 } } : { clipPath: 'inset(0% 0% 0% 0%)', transition: { delay: 0.22, duration: 0.26, ease: EASE_SNAP } }}
        exit={{ opacity: 0, transition: { duration: 0.1 } }}
      >
        <span>NO DEAL</span>
      </motion.div>
    )}
  </AnimatePresence>
);

/* --------------------------------------------------------------------------
   Bid column: straps, or the opening plate when nobody has bid yet
   -------------------------------------------------------------------------- */

const Straps: React.FC<{
  rows: StreamRow[];
  count: number;
  reduced: boolean;
  outbidTeamId: string | null;
}> = ({ rows, count, reduced, outbidTeamId }) => {
  const h = `${100 / (count + (count - 1) * GAP_K)}%`;
  const y = (i: number) => `${i * (100 + GAP_K * 100)}%`;
  const shown = rows.slice(0, count);
  return (
    <div className="dd-stream-box">
      <AnimatePresence initial={false}>
        {shown.map((r, i) => {
          const top = i === 0;
          const fill = fillOf(r.team);
          return (
            <motion.div
              key={r.id}
              className="dd-strap"
              style={{ height: h, zIndex: count - i }}
              initial={reduced ? { opacity: 0, y: y(i) } : { clipPath: 'inset(0% 100% 0% 0%)', y: y(i) }}
              animate={{
                clipPath: 'inset(0% 0% 0% 0%)',
                opacity: 1,
                y: y(i),
                transition: reduced ? { duration: 0.15 } : { delay: T_BID.stream, duration: 0.2, ease: EASE_SNAP },
              }}
              exit={reduced ? { opacity: 0, transition: { duration: 0.15 } } : { clipPath: 'inset(0% 100% 0% 0%)', transition: { delay: i * 0.03, duration: 0.16, ease: EASE_IN } }}
            >
              <div className="dd-strap-body" data-top={top && r.lot == null ? '' : undefined} data-next={r.lot != null ? '' : undefined}>
                <motion.div
                  className="dd-strap-white"
                  initial={{ opacity: top && r.lot == null ? 1 : 0 }}
                  animate={{ opacity: top && r.lot == null ? 1 : 0, transition: { delay: T_BID.stream, duration: reduced ? 0 : 0.2 } }}
                />
                {!top && r.lot == null && <span className="dd-strap-slab" style={{ background: fill }} />}
                <div className="dd-strap-in">
                  {r.lot != null ? <span className="dd-chip dd-chip--lot"><span>{pad2(r.lot)}</span></span> : <Chip team={r.team} />}
                  {typeof r.title === 'string' ? <FitLine className="dd-strap-team" text={r.title} /> : <span className="dd-strap-team">{r.title}</span>}
                  <span className="dd-strap-amt">
                    {r.lot != null && <small>from </small>}
                    {fmt(r.amount)}
                  </span>
                </div>
              </div>
              <AnimatePresence>
                {i === 1 && outbidTeamId && r.team?.id === outbidTeamId && (
                  <motion.span
                    key="ob"
                    className="dd-strap-outbid"
                    initial={{ opacity: 0, x: -12 }}
                    animate={{ opacity: 1, x: 0, transition: { delay: T_BID.stream, duration: 0.14 } }}
                    exit={{ opacity: 0, transition: { duration: 0.1 } }}
                  >
                    <Plate tone="hot" className="dd-label">
                      Outbid
                    </Plate>
                  </motion.span>
                )}
              </AnimatePresence>
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>
  );
};

/** Zero-bid state: one full-contrast plate with the opening price, plus who can afford to bid. */
const OpeningPlate: React.FC<{ live: LiveAuctionState; value: number; reduced: boolean; phone: boolean }> = ({ live, value, reduced, phone }) => {
  return (
    <motion.div
      className="dd-open"
      initial={reduced ? { opacity: 0 } : { clipPath: 'inset(-10% 100% -10% 0%)' }}
      animate={{ opacity: 1, clipPath: 'inset(-10% -5% -10% 0%)', transition: { duration: reduced ? 0.15 : 0.26, ease: EASE_SNAP } }}
      exit={{ opacity: 0, transition: { duration: 0.12 } }}
    >
      {/* The opening price is already the hero number; here just say the floor is open. */}
      <div className="dd-label dd-open-quiet">No bids yet</div>
    </motion.div>
  );
};

/* --------------------------------------------------------------------------
   Hero: photo, team bar, name block
   -------------------------------------------------------------------------- */

const TeamBar: React.FC<{ leader: Team | null; reduced: boolean }> = ({ leader, reduced }) => (
  <div className="dd-hero-bar" aria-hidden="true">
    <div style={{ background: 'var(--surface-2)' }} />
    <AnimatePresence initial={false}>
      {leader && (
        <motion.div
          key={leader.id}
          style={{ background: fillOf(leader) }}
          initial={reduced ? { opacity: 0 } : { clipPath: 'inset(100% 0% 0% 0%)' }}
          animate={{ opacity: 1, clipPath: 'inset(0% 0% 0% 0%)', transition: reduced ? { duration: 0.15 } : { delay: T_BID.leader, duration: 0.22, ease: EASE_SNAP } }}
          exit={{ opacity: 0, transition: { delay: reduced ? 0 : 0.3, duration: 0.01 } }}
        />
      )}
    </AnimatePresence>
  </div>
);

/** Graded, full-bleed photo. `grey` 0..1 crossfades a greyscale copy; `dim` darkens it (idle preview). */
const Photo: React.FC<{ player: Player; reduced: boolean; grey: number; dim: number; out: boolean }> = ({ player, reduced, grey, dim, out }) => (
  <div className="dd-photo-wrap">
    <AnimatePresence initial={!reduced}>
      <motion.div
        key={player.id}
        className="dd-photo-move"
        initial={reduced ? { opacity: 0 } : { x: '12%', scale: 1.1, opacity: 0 }}
        animate={
          out
            ? { x: '45%', opacity: 0, transition: { duration: reduced ? 0.15 : 0.36, ease: EASE_IN } }
            : { x: '0%', scale: 1, opacity: 1, transition: reduced ? { duration: 0.15 } : { duration: 0.5, ease: EASE_SNAP, opacity: { duration: 0.14 } } }
        }
        exit={{ opacity: 0, transition: { duration: 0.12 } }}
      >
        <div className="dd-photo-drift" data-still={reduced ? '' : undefined}>
          {player.photo_url ? (
            <>
              <img className="dd-photo" src={player.photo_url} alt={player.full_name} draggable={false} />
              <motion.img
                className="dd-photo dd-photo--grey"
                src={player.photo_url}
                alt=""
                aria-hidden="true"
                draggable={false}
                initial={false}
                animate={{ opacity: grey, transition: { duration: reduced ? 0.15 : 0.3 } }}
                style={{ opacity: 0 }}
              />
            </>
          ) : (
            <div className="dd-photo-fallback dd-display">{(player.full_name || '?').charAt(0)}</div>
          )}
        </div>
      </motion.div>
    </AnimatePresence>
    <div className="dd-photo-wash" />
    <motion.div className="dd-photo-dim" initial={false} animate={{ opacity: dim }} transition={{ duration: reduced ? 0.15 : 0.3 }} />
    <div className="dd-noise" />
  </div>
);

const NameBlock: React.FC<{
  player: Player;
  reduced: boolean;
  dim: boolean;
  phone: boolean;
  lead?: React.ReactNode;
  showStats?: boolean;
}> = ({ player, reduced, dim, phone, lead, showStats = true }) => {
  const { first, last } = splitName(player.full_name);
  const k = phone ? nameScale(last) : last.length > 13 ? 0.68 : last.length > 8 ? 0.82 : 1;
  const stats = Object.entries(player.stats ?? {}).filter(([, v]) => typeof v === 'number' && (v as number) > 0) as [string, number][];
  const wipe = (delay: number) =>
    reduced
      ? { initial: { opacity: 0 }, animate: { opacity: 1, transition: { duration: 0.15 } } }
      : {
          initial: { clipPath: 'inset(-10% 100% -20% -2%)' },
          animate: { clipPath: 'inset(-10% -2% -20% -2%)', transition: { delay, duration: 0.26, ease: EASE_SNAP } },
        };
  // One short position tag. No rating, number, nickname or stat row (owner: comprehensible at a glance).
  const chips = lead ? [] : [{ t: posShort(player.position), tone: 'surface2' as const }];
  return (
    <div className="dd-info" style={{ color: dim ? 'var(--muted)' : 'var(--ink)', transition: 'color 300ms linear' }}>
      <div className="dd-info-plates">
        {lead}
        {chips.map((p, i) => (
          <motion.span
            key={p.t}
            initial={reduced ? { opacity: 0 } : { opacity: 0, x: -14 }}
            animate={{ opacity: 1, x: 0, transition: { delay: reduced ? 0 : 0.36 + i * 0.06, duration: reduced ? 0.15 : 0.2, ease: EASE_SNAP } }}
          >
            <Plate tone={p.tone} className="dd-label">
              {p.t}
            </Plate>
          </motion.span>
        ))}
      </div>
      {first && (
        <motion.div className="dd-first" {...wipe(0.14)}>
          {first}
        </motion.div>
      )}
      <motion.div {...wipe(0.24)}>
        <motion.div
          className="dd-surname"
          data-wrap={phone && last.length > 12 ? '' : undefined}
          style={{ ['--dd-name-k' as string]: k }}
          initial={reduced ? false : { scaleX: 1.16 }}
          animate={{ scaleX: 1, transition: { delay: 0.24, duration: 0.36, ease: EASE_SNAP } }}
        >
          {last}
        </motion.div>
      </motion.div>
      {showStats && !phone && stats.length > 0 && (
        <div className="dd-stats">
          {stats.slice(0, 5).map(([key, v]) => (
            <span key={key} className="dd-stat">
              <span className="dd-label">{key.slice(0, 3)}</span>
              <span className="dd-stat-v">{v}</span>
            </span>
          ))}
        </div>
      )}
    </div>
  );
};

/* --------------------------------------------------------------------------
   Last lot: the previous player's result, under the bids
   -------------------------------------------------------------------------- */

const LastLotRow: React.FC<{ lot: LastLot; reduced: boolean }> = ({ lot, reduced }) => {
  const sold = lot.status === 'sold';
  const { last } = splitName(lot.player?.full_name);
  return (
    <div className="dd-last" data-status={lot.status}>
      <span className="dd-label dd-last-label">Last lot</span>
      <div className="dd-last-plate">
        <AnimatePresence initial={false}>
          <motion.div
            key={lot.id}
            className="dd-last-in"
            initial={reduced ? { opacity: 0 } : { clipPath: 'inset(0% 100% 0% 0%)' }}
            animate={{ opacity: 1, clipPath: 'inset(0% 0% 0% 0%)', transition: { duration: reduced ? 0.15 : 0.24, ease: EASE_SNAP } }}
            exit={{ opacity: 0, transition: { duration: 0.12 } }}
          >
            {sold ? <Chip team={lot.team} /> : <span className="dd-chip dd-chip--lot"><span>–</span></span>}
            <div className="dd-last-txt">
              <FitLine className="dd-last-name" text={last || 'Player'} />
              <span className="dd-last-team">{sold ? lot.team?.name ?? 'Sold' : 'No deal'}</span>
            </div>
            <Plate tone={sold ? 'volt' : 'hot'} className="dd-label dd-last-tag">
              {sold ? 'Sold' : 'Unsold'}
            </Plate>
            {sold && <span className="dd-last-amt">{fmt(lot.price)}</span>}
          </motion.div>
        </AnimatePresence>
      </div>
    </div>
  );
};

/* --------------------------------------------------------------------------
   Budgets rail
   -------------------------------------------------------------------------- */

const Budgets: React.FC<{
  live: LiveAuctionState;
  leaderId: string | null;
  outbidTeamId: string | null;
  reduced: boolean;
  phone: boolean;
}> = ({ live, leaderId, outbidTeamId, reduced, phone }) => {
  const max = live.settings?.max_squad_size ?? 10;
  const budget = live.settings?.token_budget_per_team ?? 1000;
  return (
    <footer className="dd-foot">
      {live.teams.map(t => {
        const lead = t.id === leaderId;
        const left = walletLeft(t, budget);
        const alloc = t.wallet?.allocated_tokens ?? budget;
        const n = memberCount(t);
        const fill = fillOf(t);
        return (
          <div key={t.id} className="dd-budget" data-lead={lead ? '' : undefined}>
            <div className="dd-budget-in">
              <Shield team={t} className="dd-budget-crest" />
              <div style={{ minWidth: 0 }}>
                {!phone && <FitLine className="dd-budget-name" text={t.name} />}
                <div className="dd-budget-row">
                  <span className="dd-budget-tokens">{fmt(left)}</span>
                  <span className="dd-budget-slots">
                    {n}/{max}
                  </span>
                </div>
              </div>
            </div>
            <AnimatePresence>
              {outbidTeamId === t.id && (
                <motion.span
                  key="ob"
                  className="dd-budget-outbid"
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0, transition: { delay: reduced ? 0 : T_BID.stream, duration: 0.12 } }}
                  exit={{ opacity: 0, transition: { duration: 0.1 } }}
                >
                  <Plate tone="hot" className="dd-label">
                    Outbid
                  </Plate>
                </motion.span>
              )}
            </AnimatePresence>
          </div>
        );
      })}
    </footer>
  );
};

/* --------------------------------------------------------------------------
   Stage
   -------------------------------------------------------------------------- */

export const DeadlineStage: React.FC<StageProps> = ({ live, activeEvent, reducedMotion: reduced, kiosk }) => {
  useEffect(preloadDeadlineSamples, []); // sale recordings: fetch now, decode once audio unlocks
  const phone = useIsPhone();
  // Responsive priority: bid > leader > timer > name/photo > last bids > purses > next-up > lot.
  const { size, short, height } = useStageSize();
  const showLot = atLeast(size, 'lg') && !short;
  const showPurses = atLeast(size, 'md') && !short;
  const deskRows = short ? 3 : DESK_ROWS;
  const phoneRows = size === 'xs' ? 2 : PHONE_ROWS;
  const v = useView(live, activeEvent);
  const { mode, player, paused } = v;

  const { last: lastBid, chain } = useMemo(() => bidChain(live.events, mode === 'live' ? player?.id ?? null : null), [live.events, mode, player?.id]);
  const bidForPlayer = lastBid && player && lastBid.player?.id === player.id ? lastBid : null;
  const warOn = useUntil(bidForPlayer && chain >= 3 ? bidForPlayer.at + 2000 : null) && chain >= 3;
  const outbidOn = useUntil(bidForPlayer?.previousTeam ? bidForPlayer.at + 900 : null);
  const outbidTeamId =
    outbidOn && bidForPlayer?.previousTeam && bidForPlayer.previousTeam.id !== bidForPlayer.team?.id ? bidForPlayer.previousTeam.id : null;
  const unsoldOut = useElapsed(1650, v.unsoldEv?.id ?? null) && mode === 'unsold';

  // "NEW LOT" plate in the name block for 1.6s after a nomination.
  const nomEv = useMemo(() => {
    for (let i = live.events.length - 1; i >= 0; i--) {
      const e = live.events[i];
      if (e.type === 'nominated') return e;
    }
    return null;
  }, [live.events]);
  const freshLot = useUntil(nomEv && player && nomEv.player.id === player.id ? nomEv.at + 1600 : null);

  // The next player is a surprise: never named, pictured or positioned before nomination.
  const lotsLeft = live.upcoming.filter(a => a.player_id !== player?.id).length;
  const nextLotNo = live.sold.length + live.unsold.length + 1;
  const lastDeal = live.sold[0];
  // Previous lot's result under the bids (not while idle: the column already lists the deals).
  const lastLot = mode === 'idle' ? null : lastLotOf(live, player?.id ?? null);
  const lastDealTeam = lastDeal ? lastDeal.winning_team ?? (lastDeal.winning_team_id ? live.teamsById[lastDeal.winning_team_id] ?? null : null) : null;

  const rows: StreamRow[] = useMemo(() => {
    if (mode === 'idle') {
      const deals: StreamRow[] = live.sold.slice(0, DESK_ROWS).map(s => {
        const team = s.winning_team ?? (s.winning_team_id ? live.teamsById[s.winning_team_id] : null) ?? null;
        const { last } = splitName(s.player?.full_name);
        return {
          id: `sold-${s.id}`,
          team,
          title: last || 'Player',
          amount: s.final_price ?? 0,
        };
      });
      return deals;
    }
    const src = mode === 'live' ? live.currentBids : mode === 'sold' ? v.bidsOnPlayer : [];
    return src.map(b => ({
      id: b.id,
      team: b.team ?? live.teamsById[b.team_id] ?? null,
      title: b.team?.name ?? live.teamsById[b.team_id]?.name ?? 'Team',
      amount: b.amount,
    }));
  }, [mode, live.sold, live.currentBids, live.teamsById, v.bidsOnPlayer]);

  const lotText = v.lot != null ? `Lot ${pad2(v.lot)} of ${pad2(v.total)}` : `${pad2(live.sold.length)} sold`;
  const status = live.auction?.status;
  const liveLabel = paused ? 'Paused' : status === 'active' ? 'Auction live' : status === 'completed' ? 'Window shut' : 'Off air';
  const slamKey = player && mode === 'live' ? `${player.id}:${v.value}` : null;
  const leaderMeta = null;
  const lotShort = v.lot != null ? `Lot ${pad2(v.lot)}/${pad2(v.total)}` : null;
  const valueLabel = mode === 'sold' ? 'Fee' : mode === 'unsold' ? 'Unsold' : v.leader ? 'Current bid' : 'Opening bid';
  const showOpening = mode === 'live' && rows.length === 0;
  const railLeader = mode === 'idle' ? null : v.leader?.id ?? null;

  const header = (
    <header className="dd-head">
      <Plate tone="white" className="dd-wordmark">
        T
      </Plate>
      <Plate tone="surface2" className="dd-label dd-livechip">
        <i className={`dd-dot ${status === 'active' && !paused && !reduced ? 'dd-dot--live' : ''}`} />
        {phone ? (paused ? 'Paused' : 'Live') : liveLabel}
      </Plate>
      {showLot && lotShort && <span className="dd-label dd-head-lot">{lotShort}</span>}
      {phone && <Clock endsAt={live.timerEndsAt} paused={paused} reduced={reduced} />}
    </header>
  );

  // Hero: the live / sold / unsold player; while idle, a "next lot" card that names nobody.
  const heroPlayer = mode === 'idle' ? null : player;
  const heroInner = (
    <>
      <TeamBar leader={mode === 'idle' ? null : v.leader} reduced={reduced} />
      {heroPlayer ? (
        <Photo
          player={heroPlayer}
          reduced={reduced}
          grey={mode === 'unsold' ? 1 : paused ? 0.7 : 0}
          dim={mode === 'idle' ? 0.6 : paused ? 0.3 : 0}
          out={unsoldOut}
        />
      ) : (
        <div className="dd-shut">
          {lotsLeft > 0 ? (
            <>
              <span className="dd-shut-word">Next lot</span>
              <Plate tone="surface2" className="dd-label">
                Lot {pad2(nextLotNo)} of {pad2(live.auctionPlayers.length)} · Coming up
              </Plate>
            </>
          ) : (
            <>
              <span className="dd-shut-word">{live.auctionPlayers.length ? 'Window shut' : 'Stand by'}</span>
              <Plate tone="surface2" className="dd-label">
                {live.sold.length} deals done · {live.unsold.length} no deal
              </Plate>
            </>
          )}
        </div>
      )}
      <div className="dd-hero-grade" />
      {heroPlayer && (
        <motion.div
          key={`nb-${heroPlayer.id}`}
          initial={false}
          animate={{ opacity: unsoldOut ? 0 : 1 }}
          transition={{ duration: 0.25 }}
          style={{ position: 'absolute', inset: 0 }}
        >
          <NameBlock
            player={heroPlayer}
            reduced={reduced}
            dim={mode === 'unsold'}
            phone={phone}
            showStats={false}
          />
        </motion.div>
      )}
    </>
  );

  const idleLeaderMeta = lastDeal ? `${splitName(lastDeal.player?.full_name).last} · ${fmt(lastDeal.final_price)} tkn` : null;

  /* ----------------------------- phone ----------------------------- */
  if (phone) {
    return (
      <div className="dd-stage" data-phone="" data-kiosk={kiosk ? '' : undefined} data-nofoot={showPurses ? undefined : ''}>
        <Drain endsAt={live.timerEndsAt} paused={paused} reduced={reduced} />
        {header}
        <section className="dd-hero">{heroInner}</section>
        {mode === 'idle' ? (
          <div />
        ) : (
          <div style={{ position: 'relative' }}>
            <ValuePlate className="dd-p-value" value={v.value} slamKey={slamKey} reduced={reduced} plus={null}>
              <span className="dd-p-label">
                <span className="dd-label">{valueLabel}</span>
              </span>
            </ValuePlate>
            <div style={{ position: 'absolute', inset: '0 18px 0 14px', transform: 'skewX(var(--shear))', pointerEvents: 'none' }}>
              <NoDeal show={mode === 'unsold'} reduced={reduced} />
            </div>
          </div>
        )}
        <div className="dd-p-leader">
          <LeaderCell
            leader={mode === 'idle' ? lastDealTeam : v.leader}
            meta={mode === 'idle' ? idleLeaderMeta : leaderMeta}
            reduced={reduced}
            keyExtra={mode === 'idle' ? 'idle' : ''}
            emptyText={mode === 'idle' ? (live.unsold.length ? 'No deals yet' : 'First lot shortly') : mode === 'unsold' ? 'No bids' : 'Awaiting first bid'}
          />
        </div>
        <div className="dd-p-stream">
          <div className="dd-p-stream-box">
            <AnimatePresence>{showOpening && <OpeningPlate key="open" live={live} value={v.value} reduced={reduced} phone />}</AnimatePresence>
            <Straps rows={rows} count={phoneRows} reduced={reduced} outbidTeamId={null} />
          </div>
          {lastLot && height >= 640 && <LastLotRow lot={lastLot} reduced={reduced} />}
        </div>
        {showPurses ? <Budgets live={live} leaderId={railLeader} outbidTeamId={null} reduced={reduced} phone /> : <div />}
      </div>
    );
  }

  /* ---------------------------- desktop ---------------------------- */
  return (
    <div className="dd-stage" data-kiosk={kiosk ? '' : undefined} data-nofoot={showPurses ? undefined : ''} data-short={short ? '' : undefined}>
      <Drain endsAt={live.timerEndsAt} paused={paused} reduced={reduced} />
      {kiosk ? <div /> : header}
      {mode !== 'idle' && <Clock endsAt={live.timerEndsAt} paused={paused} reduced={reduced} />}

      <div className="dd-main">
        <section className="dd-col">
          <div className="dd-col-head">
            <span className="dd-label">{mode === 'idle' ? 'Latest deals' : 'Latest bids'}</span>
            <span className="dd-label dd-count">{mode === 'idle' ? `${live.sold.length} sold` : `${v.bidCount} bid${v.bidCount === 1 ? '' : 's'}`}</span>
          </div>
          <div className="dd-stream">
            <AnimatePresence>{showOpening && <OpeningPlate key="open" live={live} value={v.value} reduced={reduced} phone={false} />}</AnimatePresence>
            {mode === 'idle' && rows.length === 0 && (
              <div className="dd-open">
                <div className="dd-open-plate">
                  <div className="dd-open-in">
                    <span className="dd-label">Deals</span>
                    <span className="dd-open-name">None yet</span>
                  </div>
                </div>
              </div>
            )}
            <Straps rows={rows} count={deskRows} reduced={reduced} outbidTeamId={null} />
          </div>
          {lastLot && <LastLotRow lot={lastLot} reduced={reduced} />}
        </section>

        <section className="dd-hero">
          {heroInner}
          {mode === 'idle' ? (
            // The column already lists the latest deals; no second "last deal" plate.
            false && lastDeal && (
              <div className="dd-l3" data-idle="">
                <div className="dd-l3-label">
                  <span className="dd-label">Last deal</span>
                </div>
                <div className="dd-l3-leader">
                  <LeaderCell leader={lastDealTeam} meta={idleLeaderMeta} reduced={reduced} keyExtra="idle" emptyText="" />
                </div>
              </div>
            )
          ) : (
            <div className="dd-l3">
              <div className="dd-l3-label">
                <span className="dd-label">{valueLabel}</span>
              </div>
              <ValuePlate className="dd-l3-value" value={v.value} slamKey={slamKey} reduced={reduced} plus={null} />
              <div className="dd-l3-leader">
                <LeaderCell leader={v.leader} meta={leaderMeta} reduced={reduced} emptyText={mode === 'unsold' ? 'No bids' : 'Awaiting first bid'} />
              </div>
              <div style={{ position: 'absolute', top: '-50%', bottom: 0, left: '9.5vw', right: 0, height: 'auto', pointerEvents: 'none' }}>
                <NoDeal show={mode === 'unsold'} reduced={reduced} />
              </div>
            </div>
          )}
        </section>
      </div>

      {showPurses ? <Budgets live={live} leaderId={railLeader} outbidTeamId={null} reduced={reduced} phone={false} /> : <div />}
    </div>
  );
};

export default DeadlineStage;
