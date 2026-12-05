import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import type { AuctionEvent, BidEvent, LiveAuctionState, StageProps } from '../types';
import type { Player, Team } from '@/types/database.types';
import { atLeast, lastLotOf, lotNumberOf, memberCount, useCountdown, useStageSize, walletLeft, type LastLot } from '../../live';
import {
  Digits,
  EASE_SNAP,
  Roundel,
  T,
  fillOf,
  fmt,
  inkOn,
  nameK,
  pad2,
  posShort,
  splitName,
  useElapsed,
  useLagged,
  useUntil,
} from './shared';
import { preloadHomeSamples } from './sfx';
import { stagePerfNow } from '../../live/stageClock';

/* --------------------------------------------------------------------------
   Events
   -------------------------------------------------------------------------- */

/** Latest bid event for the player and the burst size (bids within 2000ms of it, as the overlay host counts). */
function bidChain(events: AuctionEvent[], playerId: string | null): { last: BidEvent | null; chain: number } {
  let last: BidEvent | null = null;
  let chain = 0;
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    if (e.type === 'nominated' || e.type === 'sold' || e.type === 'unsold') {
      if (last) break;
      continue;
    }
    if (e.type !== 'bid') continue;
    if (playerId && e.player && e.player.id !== playerId) break;
    if (!last) last = e;
    if (last.at - e.at < 2000) chain++;
    else break;
  }
  return { last, chain };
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

function useView(live: LiveAuctionState, activeEvent: AuctionEvent | null) {
  const soldEv = activeEvent?.type === 'sold' ? activeEvent : null;
  const unsoldEv = activeEvent?.type === 'unsold' ? activeEvent : null;

  let mode: Mode;
  let player: Player | null;
  if (unsoldEv) {
    mode = 'unsold';
    player = unsoldEv.player;
  } else if (soldEv) {
    // The ceremony covers the stage; underneath, the band keeps the buyer's colour so the
    // colour field lands back on a band of the same colour.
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
  const value = mode === 'sold' ? soldEv!.price : live.auction?.current_bid || ap?.starting_bid || 0;
  const leaderRaw: Team | null = mode === 'sold' ? soldEv!.team : mode === 'live' ? live.currentBidderTeam : null;
  const leader = leaderRaw ? live.teamsById[leaderRaw.id] ?? leaderRaw : null;
  return {
    mode,
    player,
    lot: lotNumberOf(live, player?.id),
    total: live.auctionPlayers.length,
    value,
    leader,
    paused: live.auction?.status === 'paused',
    unsoldEv,
  };
}

/* --------------------------------------------------------------------------
   Colour fill with the 12-step chase (the signature move)
   -------------------------------------------------------------------------- */

interface Layer {
  id: number;
  color: string;
  ink: string;
}

/**
 * Flat colour layer. A colour change mounts a new layer on top that is revealed left to right in
 * `steps` hard steps (clip-path inset, CSS steps()), leaving the old colour visible ahead of it.
 * `render(ink)` draws the band's content inside every layer in that layer's own ink, so text is
 * always readable on the colour it sits on while the chase passes. Reduced motion: a 150ms
 * cross-fade instead.
 */
export const ChaseFill: React.FC<{
  color: string;
  ink?: string;
  steps?: number;
  dur?: number;
  delay?: number;
  reduced: boolean;
  className?: string;
  render?: (ink: string) => React.ReactNode;
}> = ({ color, ink = 'var(--ink)', steps = 12, dur = 360, delay = T.chase, reduced, className, render }) => {
  const seq = useRef(0);
  const [layers, setLayers] = useState<Layer[]>([{ id: 0, color, ink }]);
  const top = layers[layers.length - 1];
  useEffect(() => {
    if (top.color === color && top.ink === ink) return;
    if (top.color === color) {
      setLayers(ls => ls.map((l, i) => (i === ls.length - 1 ? { ...l, ink } : l)));
      return;
    }
    seq.current += 1;
    const id = seq.current;
    setLayers(ls => [...ls.slice(-2), { id, color, ink }]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [color, ink]);
  return (
    <div className={`hc-fill ${className ?? ''}`}>
      {layers.map((l, i) => {
        const last = i === layers.length - 1;
        return (
          <div
            key={l.id}
            className={l.id === 0 ? 'hc-fill-l' : reduced ? 'hc-fill-l hc-xfade' : 'hc-fill-l hc-chase'}
            aria-hidden={last ? undefined : true}
            style={{
              background: l.color,
              ['--chase-steps' as string]: steps,
              ['--chase-dur' as string]: `${dur}ms`,
              ['--chase-delay' as string]: `${delay}ms`,
            }}
            onAnimationEnd={
              last
                ? e => {
                    if (e.target === e.currentTarget) setLayers(ls => ls.filter(x => x.id >= l.id));
                  }
                : undefined
            }
          >
            {render?.(l.ink)}
          </div>
        );
      })}
    </div>
  );
};

/* --------------------------------------------------------------------------
   Timer + time bar (rAF leaves)
   -------------------------------------------------------------------------- */

const Timer: React.FC<{ endsAt: number | null; paused: boolean; reduced: boolean }> = ({ endsAt, paused }) => {
  const left = useCountdown(paused ? null : endsAt);
  const secs = left == null ? null : Math.ceil(left);
  const tier = paused ? 'paused' : secs == null ? 'off' : secs <= 10 ? 'warn' : 'ok';
  return (
    <div className="hc-timer" data-tier={tier} aria-label={paused ? 'Auction paused' : `${secs ?? 0} seconds left`}>
      <span className="hc-timer-box">{paused ? 'PAUSED' : `00:${pad2(secs ?? 0)}`}</span>
    </div>
  );
};

/** 1vh strip on the band's bottom edge, shortening from the right; refills in 12 steps. */
const TimeBar: React.FC<{ endsAt: number | null; total: number; paused: boolean; reduced: boolean }> = ({ endsAt, total, paused, reduced }) => {
  const frozen = useRef<number | null>(null);
  const left = useCountdown(paused ? null : endsAt);
  const raw = total > 0 && left != null ? Math.min(1, left / total) : paused ? frozen.current ?? 0 : 0;
  if (!paused) frozen.current = raw;

  // Refill: when the fraction jumps up, step from the old value to the new one in 12 steps, 240ms.
  const prev = useRef(raw);
  const refill = useRef<{ from: number; at: number } | null>(null);
  if (raw > prev.current + 0.04 && !reduced) refill.current = { from: prev.current, at: stagePerfNow() + (T.refill - T.chase) };
  prev.current = raw;
  let shown = raw;
  const r = refill.current;
  if (r) {
    const t = (stagePerfNow() - r.at) / 240;
    if (t >= 1) refill.current = null;
    else shown = t < 0 ? r.from : r.from + (raw - r.from) * (Math.floor(t * 12) / 12);
  }
  const secs = left == null ? null : Math.ceil(left);
  const crit = !paused && secs != null && secs > 0 && secs <= 5;
  return (
    <>
      <div className="hc-timebar" aria-hidden="true">
        <div className="hc-timebar-in" data-crit={crit ? '' : undefined} style={{ transform: `scaleX(${Math.max(0, shown)})` }} />
      </div>
      {crit && <div className="hc-topline" aria-hidden="true" />}
    </>
  );
};

/* --------------------------------------------------------------------------
   Hero band pieces
   -------------------------------------------------------------------------- */

const Bid: React.FC<{ value: number; label: string | null; reduced: boolean; whiteFlash: boolean }> = ({ value, label, reduced, whiteFlash }) => {
  const first = useRef(true);
  useEffect(() => {
    first.current = false;
  }, []);
  const text = fmt(value);
  return (
    <div className="hc-bid" style={{ ['--n' as string]: text.length }}>
      <div className="hc-bid-row">
        <span className="hc-bid-stack">
          <motion.span
            key={value}
            className="hc-bid-num"
            initial={reduced || first.current ? false : { scale: 1.16 }}
            animate={{ scale: 1, transition: { duration: 0.22, ease: EASE_SNAP } }}
          >
            <Digits value={text} />
            {whiteFlash && !reduced && !first.current && (
              <motion.span
                className="hc-bid-white"
                initial={{ opacity: 1 }}
                animate={{ opacity: 0, transition: { delay: 0.1, duration: 0 } }}
              >
                <Digits value={text} />
              </motion.span>
            )}
          </motion.span>
        </span>
        <span className="hc-bid-side">
          {label && <span className="hc-label hc-bid-label">{label}</span>}
          <span className="hc-bid-unit">TKN</span>
        </span>
      </div>
    </div>
  );
};

const leaderK = (name: string) => (name.length > 17 ? 0.7 : name.length > 13 ? 0.84 : 1);

const Leader: React.FC<{ leader: Team | null; empty: string; burst: number | null }> = ({ leader, empty, burst }) => (
  <div className="hc-leader" data-empty={leader ? undefined : ''}>
    {leader ? (
      <>
        <Roundel team={leader} ring className="hc-leader-crest" />
        <span className="hc-leader-name" style={{ ['--k' as string]: leaderK(leader.name) }}>
          {leader.name}
          {burst != null && <span className="hc-burst">×{burst}</span>}
        </span>
      </>
    ) : (
      <span className="hc-leader-empty">{empty}</span>
    )}
  </div>
);

/* --------------------------------------------------------------------------
   Upper band: photo, name, stream
   -------------------------------------------------------------------------- */

const Photo: React.FC<{ player: Player; reduced: boolean; grey: boolean }> = ({ player, reduced, grey }) => (
  <div className="hc-photo" data-grey={grey ? '' : undefined}>
    <AnimatePresence initial={false}>
      <motion.div
        key={player.id}
        className="hc-photo-move"
        initial={reduced ? { opacity: 0 } : { scale: 1.06 }}
        animate={{ scale: 1, opacity: 1, transition: reduced ? { duration: 0.15 } : { duration: 0.3, ease: EASE_SNAP } }}
        exit={{ opacity: 0, transition: { duration: 0 } }}
      >
        {player.photo_url ? (
          <img src={player.photo_url} alt={player.full_name} draggable={false} />
        ) : (
          <div className="hc-photo-fallback">{(player.full_name || '?').charAt(0)}</div>
        )}
      </motion.div>
    </AnimatePresence>
    <motion.div className="hc-photo-dim" initial={false} animate={{ opacity: grey ? 0.4 : 0 }} transition={{ duration: reduced ? 0.15 : 0.3 }} />
    <div className="hc-photo-fade" />
  </div>
);

/** Cut in line by line (no travel). */
const cut = (delay: number, reduced: boolean) =>
  reduced
    ? { initial: { opacity: 0 }, animate: { opacity: 1, transition: { duration: 0.15 } } }
    : { initial: { opacity: 0 }, animate: { opacity: 1, transition: { delay, duration: 0 } } };

const NameBlock: React.FC<{ player: Player; reduced: boolean; dim: boolean; port: boolean }> = ({ player, reduced, dim, port }) => {
  const { first, last } = splitName(player.full_name);
  const pos = posShort(player.position);
  return (
    <div className="hc-name" key={player.id} data-dim={dim ? '' : undefined}>
      {pos && (
        <motion.span className="hc-label hc-pos" {...cut(0.12, reduced)}>
          {pos}
        </motion.span>
      )}
      {first && (
        <motion.span className="hc-first" {...cut(0.2, reduced)}>
          {first}
        </motion.span>
      )}
      <motion.span className="hc-surname" style={{ ['--k' as string]: port ? nameK(last, 8, 11) : nameK(last) }} {...cut(0.28, reduced)}>
        {last}
      </motion.span>
    </div>
  );
};

const Stream: React.FC<{ rows: Row[]; count: number; reduced: boolean; idle: boolean }> = ({ rows, count, reduced, idle }) => {
  const shown = rows.slice(0, count);
  return (
    <div className="hc-rows" style={{ ['--rows' as string]: count }}>
      <AnimatePresence initial={false}>
        {shown.map((r, i) => (
          <motion.div
            key={r.id}
            className="hc-row"
            data-top={i === 0 && !idle ? '' : undefined}
            initial={reduced ? { opacity: 0, y: `${i * 100}%` } : { opacity: 1, y: `${(i - 1) * 100}%` }}
            animate={{ opacity: 1, y: `${i * 100}%`, transition: { duration: reduced ? 0.15 : 0.18, ease: EASE_SNAP } }}
            exit={{ opacity: 0, transition: { duration: reduced ? 0.15 : 0.12 } }}
          >
            <Roundel team={r.team} className="hc-row-crest" />
            <span className="hc-row-name">{r.title}</span>
            <span className="hc-row-amt">{fmt(r.amount)}</span>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
};

/* --------------------------------------------------------------------------
   Last lot: the previous result, under the bids (a quiet cousin of the bid rows)
   -------------------------------------------------------------------------- */

const LastLotRow: React.FC<{ lot: LastLot; reduced: boolean }> = ({ lot, reduced }) => {
  const sold = lot.status === 'sold';
  return (
    <div className="hc-last" data-status={lot.status}>
      <span className="hc-label hc-last-label">Last lot</span>
      <div
        key={lot.id}
        className={reduced ? 'hc-last-row hc-xfade' : 'hc-last-row hc-chase'}
        style={{ ['--chase-steps' as string]: 6, ['--chase-dur' as string]: '180ms', ['--chase-delay' as string]: '0ms' }}
      >
        <Roundel team={sold ? lot.team : null} className="hc-last-crest" />
        <span className="hc-last-txt">
          <span className="hc-last-name">{splitName(lot.player?.full_name).last || 'Player'}</span>
          {sold && <span className="hc-label hc-last-sub">{lot.team?.name ?? 'Sold'}</span>}
        </span>
        <span className="hc-last-end">
          <span className="hc-label hc-last-tag">{sold ? 'Sold' : 'Unsold'}</span>
          {sold && <span className="hc-row-amt hc-last-amt">{fmt(lot.price)}</span>}
        </span>
      </div>
    </div>
  );
};

/* --------------------------------------------------------------------------
   Purse ribbon
   -------------------------------------------------------------------------- */

const PurseIn: React.FC<{ team: Team; left: number; squad: string | null; ring: boolean }> = ({ team, left, squad, ring }) => (
  <div className="hc-purse-in">
    <Roundel team={team} ring={ring} className="hc-purse-crest" />
    <span className="hc-purse-tok">{fmt(left)}</span>
    {squad && <span className="hc-purse-squad">{squad}</span>}
  </div>
);

const Purses: React.FC<{
  live: LiveAuctionState;
  leaderId: string | null;
  outbidId: string | null;
  reduced: boolean;
  squad: boolean;
}> = ({ live, leaderId, outbidId, reduced, squad }) => {
  const max = live.settings?.max_squad_size ?? 10;
  const budget = live.settings?.token_budget_per_team ?? 1000;
  return (
    <footer className="hc-purses">
      {live.teams.map(t => {
        const lead = t.id === leaderId;
        const fill = fillOf(t);
        return (
          <div key={t.id} className="hc-purse" data-lead={lead ? '' : undefined}>
            <PurseIn team={t} left={walletLeft(t, budget)} squad={squad ? `${memberCount(t)}/${max}` : null} ring={false} />
            {lead && fill && (
              <div key={`f-${leaderId}`} className={reduced ? 'hc-purse-fill hc-xfade' : 'hc-purse-fill hc-chase6'} style={{ background: fill, color: inkOn(fill) }} aria-hidden="true">
                <PurseIn team={t} left={walletLeft(t, budget)} squad={squad ? `${memberCount(t)}/${max}` : null} ring />
              </div>
            )}
            <AnimatePresence>
              {outbidId === t.id && (
                <motion.span
                  key="ob"
                  className="hc-outbid"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1, transition: { duration: 0 } }}
                  exit={{ opacity: 0, transition: { duration: 0.1 } }}
                >
                  Outbid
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

export const HomeStage: React.FC<StageProps> = ({ live, activeEvent, reducedMotion: reduced, kiosk }) => {
  useEffect(preloadHomeSamples, []); // sale recordings: fetch now, decode once audio unlocks
  const ss = useStageSize();
  const port = ss.orientation === 'portrait' && ss.width / Math.max(1, ss.height) < 0.9;
  const v = useView(live, activeEvent);
  const { mode, player, paused } = v;

  // Bursts and the outbid tag.
  const { last: lastBid, chain } = useMemo(() => bidChain(live.events, mode === 'live' ? player?.id ?? null : null), [live.events, mode, player?.id]);
  const bid = lastBid && player && lastBid.player?.id === player.id ? lastBid : null;
  const burstOn = useUntil(bid && chain >= 3 ? bid.at + 2000 : null) && chain >= 3;
  const unsoldHold = useElapsed(1300, v.unsoldEv?.id ?? null);
  // While a full bid flash raises the band over the name, the name block steps out (cut).
  const raised = activeEvent?.type === 'bid' && chain < 3 && !port && !reduced;

  // Choreography lags (the band colour itself changes now; its chase starts at 60ms).
  const lag = (ms: number) => (reduced ? 0 : ms);
  const leaderNow = mode === 'idle' ? null : v.leader;
  const leader = useLagged(leaderNow, lag(T.value));
  const value = useLagged(v.value, lag(T.value));

  // Anticipation only: how many lots are behind us, never who is next.
  const doneCount = live.auctionPlayers.filter(a => a.status !== 'upcoming').length;
  const nextLotNo = Math.min(doneCount + 1, live.auctionPlayers.length);
  const poolDone = live.auction?.status === 'completed' || (live.auctionPlayers.length > 0 && !live.upcoming.length);

  const rowsNow: Row[] = useMemo(() => {
    if (mode === 'idle') {
      return live.sold.slice(0, 5).map(s => {
        const team = s.winning_team ?? (s.winning_team_id ? live.teamsById[s.winning_team_id] : null) ?? null;
        return { id: `s-${s.id}`, team, title: splitName(s.player?.full_name).last || 'Player', amount: s.final_price ?? 0 };
      });
    }
    if (!player) return [];
    const src = mode === 'live' ? live.currentBids : live.bids.filter(b => b.player_id === player.id);
    return src.map(b => {
      const team = b.team ?? live.teamsById[b.team_id] ?? null;
      return { id: b.id, team, title: team?.name ?? 'Team', amount: b.amount };
    });
  }, [mode, player, live.sold, live.currentBids, live.bids, live.teamsById]);
  const rows = useLagged(rowsNow, lag(T.ribbon));

  const purseLeaderNow = mode === 'live' || mode === 'sold' ? v.leader?.id ?? null : null;
  const purseLeader = useLagged(purseLeaderNow, lag(T.ribbon));
  const outbidWindow = useUntil(bid?.previousTeam ? bid.at + T.ribbon + 600 : null);
  const outbidId =
    outbidWindow && bid?.previousTeam && bid.team && bid.previousTeam.id !== bid.team.id && purseLeader === bid.team.id ? bid.previousTeam.id : null;

  // Band colour: leader, else graphite; unsold chases to --line.
  const leadFill = fillOf(leaderNow);
  const bandColor = mode === 'unsold' ? 'var(--line)' : leadFill ?? 'var(--surface-2)';
  const bandInk = mode === 'unsold' ? 'var(--muted)' : leadFill ? inkOn(leadFill) : 'var(--ink)';
  const ink = useLagged(bandInk, lag(T.value));
  const stageVars = {
    ['--lead' as string]: leadFill ?? 'var(--surface-2)',
    ['--lead-ink' as string]: leadFill ? inkOn(leadFill) : 'var(--ink)',
    ['--band-ink' as string]: ink,
  } as React.CSSProperties;

  // Responsive budget (priority: bid > leader > timer > name/photo > last bids > purses > lot).
  const h = ss.height;
  const w = ss.width;
  // Short landscape (phones on their side): bid, leader, timer and the name only.
  const streamRows = ss.short && !port ? 0 : port ? (h >= 960 ? 4 : h >= 700 ? 3 : 2) : h >= 700 ? 5 : 4;
  const showPurses = port ? h >= 760 : !ss.short;
  const showSquad = port ? w >= 360 : h >= 430;
  const showLot = atLeast(ss.size, 'md');
  void w;
  const showTimer = mode === 'live';
  const status = live.auction?.status;

  const lotText = v.lot != null && showLot ? `Lot ${pad2(v.lot)}/${pad2(v.total)}` : null;
  const head = (
    <header className="hc-head">
      {!kiosk && <span className="hc-wordmark">T</span>}
      {!kiosk && (
        <span className="hc-label hc-live">
          <i className={status === 'active' && !paused && !reduced ? 'hc-dot hc-dot--on' : 'hc-dot'} data-off={status !== 'active' ? '' : undefined} />
          {paused ? 'Paused' : status === 'active' ? 'Live' : status === 'completed' ? 'Closed' : 'Off air'}
        </span>
      )}
      {lotText && <span className="hc-label hc-lot">{lotText}</span>}
    </header>
  );

  const heroPlayer = mode === 'idle' ? null : player;

  // Previous lot's result under the bids (not while idle: the column already lists the sales).
  // Hidden on short windows so nothing scrolls.
  const lastLot = mode === 'idle' ? null : lastLotOf(live, player?.id ?? null);
  const showLast = lastLot && streamRows > 0 && (port ? h >= 800 : h >= 740);

  const streamLabel = mode === 'idle' ? 'Latest sales' : 'Latest bids';
  const stream = (
    <section className="hc-stream">
      {!port && <span className="hc-label hc-stream-label">{rows.length ? streamLabel : ''}</span>}
      <Stream rows={rows} count={streamRows} reduced={reduced} idle={mode === 'idle'} />
      {showLast && <LastLotRow lot={lastLot} reduced={reduced} />}
    </section>
  );

  // Hero band content per mode.
  let heroBody: React.ReactNode;
  if (mode === 'idle') {
    heroBody = (
      <div className="hc-hero-idle">
        {poolDone ? (
          <span className="hc-idle-name">Auction complete</span>
        ) : live.auctionPlayers.length ? (
          <>
            <span className="hc-label">Next lot</span>
            <span className="hc-idle-name">
              Lot {pad2(nextLotNo)} of {pad2(live.auctionPlayers.length)}
            </span>
          </>
        ) : (
          <span className="hc-idle-name">Stand by</span>
        )}
      </div>
    );
  } else if (mode === 'unsold' && !unsoldHold) {
    heroBody = (
      <div className="hc-hero-unsold">
        <motion.span className="hc-unsold" {...cut(reduced ? 0 : 0.18, reduced)}>
          Unsold
        </motion.span>
      </div>
    );
  } else if (mode === 'unsold') {
    heroBody = <div className="hc-hero-unsold" />;
  } else {
    const zero = !leader && mode === 'live';
    heroBody = (
      <>
        <Bid value={value} label={zero ? 'Opening bid' : null} reduced={reduced} whiteFlash={ink !== '#FFFFFF'} />
        <Leader leader={leader} empty={zero ? 'No bids yet' : ''} burst={burstOn ? chain : null} />
        {showTimer && <Timer endsAt={live.timerEndsAt} paused={paused} reduced={reduced} />}
      </>
    );
  }

  const hero = (
    <section className="hc-hero" data-mode={mode} data-paused={paused && mode === 'live' ? '' : undefined}>
      <ChaseFill
        color={bandColor}
        ink={bandInk}
        reduced={reduced}
        render={ink => (
          <>
            {paused && mode === 'live' && <div className="hc-hero-pause" />}
            <div className="hc-hero-in" style={{ color: ink }}>
              {heroBody}
            </div>
          </>
        )}
      />
      {showTimer && <TimeBar endsAt={live.timerEndsAt} total={live.auction?.timer_seconds ?? 0} paused={paused} reduced={reduced} />}
    </section>
  );

  const photoArea = (
    <div className="hc-photo-area" data-idle={mode === 'idle' ? '' : undefined}>
      {heroPlayer && <Photo player={heroPlayer} reduced={reduced} grey={mode === 'unsold'} />}
      {mode === 'idle' && !poolDone && <span className="hc-mystery" aria-hidden>?</span>}
    </div>
  );

  return (
    <div
      className="hc-stage"
      data-layout={port ? 'port' : 'land'}
      data-size={ss.size}
      data-short={ss.short ? '' : undefined}
      data-nostream={!port && streamRows === 0 ? '' : undefined}
      data-nopurse={showPurses ? undefined : ''}
      data-kiosk={kiosk ? '' : undefined}
      style={stageVars}
    >
      <section className="hc-upper">
        {photoArea}
        {head}
        {!port && streamRows > 0 && stream}
        {heroPlayer && (
          <div className="hc-name-wrap" data-raised={raised ? '' : undefined}>
            <NameBlock player={heroPlayer} reduced={reduced} dim={mode === 'unsold'} port={port} />
          </div>
        )}
      </section>
      {hero}
      {port && stream}
      {showPurses && <Purses live={live} leaderId={purseLeader} outbidId={outbidId} reduced={reduced} squad={showSquad} />}
    </div>
  );
};

export default HomeStage;
