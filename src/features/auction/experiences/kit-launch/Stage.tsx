import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, useAnimate } from 'motion/react';
import type { AuctionEvent, LiveAuctionState, StageProps } from '../types';
import type { Player, Team } from '@/types/database.types';
import { lastLotOf, lotNumberOf, memberCount, useCountdown, walletLeft, type LastLot } from '../../live';
import { useStageSize } from '../../live/useStageSize';
import {
  Crest,
  DUR,
  EASE,
  OPEN,
  PUNCH,
  SHUT,
  bidChain,
  fillOf,
  fmt,
  pad2,
  posLabel,
  splitName,
  useElapsed,
  useUntil,
} from './shared';
import { preloadKitSamples } from './sfx';
import { stageClearTimeout, stageTimeout } from '../../live/stageClock';

/* --------------------------------------------------------------------------
   Timing
   -------------------------------------------------------------------------- */

/** Bid choreography offsets (ms), spec 5 "Bid choreography". */
const T = { value: 150, leader: 220, under: 150, hot: 120 } as const;

/**
 * Returns `value`, but when its `key` changes during a bid frame (`lagMs > 0`) it keeps showing
 * the previous value for `lagMs`, so the stage cuts on its beat rather than when the data lands.
 * Keyed (not by identity) because the live state is rebuilt on every clock tick.
 */
function useLagged<T>(value: T, key: string, lagMs: number): T {
  const [shown, setShown] = useState<{ key: string; value: T }>({ key, value });
  const latest = useRef(value);
  latest.current = value;
  useEffect(() => {
    if (lagMs <= 0 || key === shown.key) return;
    const t = stageTimeout(() => setShown({ key, value: latest.current }), lagMs);
    return () => stageClearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, lagMs]);
  // While not lagging, follow the live value so the next lag starts from it.
  if (lagMs <= 0 && shown.key !== key) setShown({ key, value });
  if (lagMs <= 0 || shown.key === key) return value;
  return shown.value;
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
  // Keep the sold lot on the stage until the ceremony's shutter has covered it.
  const soldOver = useElapsed(420, soldEv?.id ?? null);

  let mode: Mode;
  let player: Player | null;
  if (unsoldEv) {
    mode = 'unsold';
    player = unsoldEv.player;
  } else if (soldEv && !soldOver) {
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
  const pid = player?.id ?? null;
  const bidsOnPlayer = useMemo(() => (pid ? live.bids.filter(b => b.player_id === pid) : []), [live.bids, pid]);

  return {
    mode,
    player,
    lot: lotNumberOf(live, player?.id),
    total: live.auctionPlayers.length,
    value,
    leader: leaderFull,
    bidsOnPlayer,
    paused: live.auction?.status === 'paused',
  };
}

/* --------------------------------------------------------------------------
   Hero number
   -------------------------------------------------------------------------- */

/**
 * The bid. Hard cut to the new number at scale 1.22, settling in 190ms; ink for the first 120ms,
 * then ultramarine. No slide, no roll. The font size fits the column width by digit count.
 */
const HeroValue: React.FC<{
  value: number;
  bidKey: string | null;
  label: string | null;
  reduced: boolean;
}> = ({ value, bidKey, label, reduced }) => {
  const [scope, animate] = useAnimate();
  const [hot, setHot] = useState(false);
  const lastKey = useRef(bidKey);
  const lastValue = useRef(value);

  useEffect(() => {
    const fromBid = bidKey != null && bidKey !== lastKey.current;
    lastKey.current = bidKey;
    const changed = value !== lastValue.current;
    lastValue.current = value;
    if (!fromBid || !changed || reduced || !scope.current) return;
    setHot(true);
    animate(scope.current, { scale: [PUNCH, 1] }, { duration: DUR, ease: EASE });
    const t = stageTimeout(() => setHot(false), T.hot);
    return () => {
      stageClearTimeout(t);
      setHot(false);
    };
  }, [value, bidKey, reduced, animate, scope]);

  const text = fmt(value);
  return (
    <div className="kl-hero">
      <div className="kl-label kl-hero-label" style={{ visibility: label ? 'visible' : 'hidden' }}>
        {label ?? 'Opening bid'}
      </div>
      <div className="kl-hero-line" style={{ ['--kl-digits' as string]: text.length }}>
        <span ref={scope} className="kl-bid" data-hot={hot ? '' : undefined}>
          {text}
        </span>
        <span className="kl-bid-unit">tkn</span>
      </div>
    </div>
  );
};

/* --------------------------------------------------------------------------
   Timer rule (rAF leaf)
   -------------------------------------------------------------------------- */

const fmtClock = (s: number) => `${Math.floor(s / 60)}:${pad2(s % 60)}`;

const TimerRule: React.FC<{ endsAt: number | null; total: number; paused: boolean; reduced: boolean }> = ({
  endsAt,
  total,
  paused,
  reduced,
}) => {
  const left = useCountdown(paused ? null : endsAt);
  const frozen = useRef(1);
  const secs = left == null ? null : Math.ceil(left);
  if (!paused && left != null) frozen.current = Math.max(0, Math.min(1, left / Math.max(1, total)));
  const frac = paused ? frozen.current : left == null ? 0 : frozen.current;
  const tier = paused ? 'paused' : secs == null ? 'off' : secs <= 5 ? 'crit' : secs <= 10 ? 'warn' : 'ok';
  const [scope, animate] = useAnimate();

  useEffect(() => {
    if (reduced || tier !== 'crit' || !scope.current || !secs) return;
    animate(scope.current, { scale: [1.12, 1] }, { duration: 0.1, ease: 'easeOut' });
  }, [secs, tier, reduced, animate, scope]);

  return (
    <div className="kl-timer" data-tier={tier} aria-label={paused ? 'Paused' : `${secs ?? 0} seconds left`}>
      <div className="kl-rule-track">
        <div className="kl-rule" style={{ transform: `scaleX(${frac})` }} />
      </div>
      <span ref={scope} className="kl-secs">
        {paused ? 'Paused' : secs == null ? '0:00' : fmtClock(secs)}
      </span>
    </div>
  );
};

/* --------------------------------------------------------------------------
   Leader
   -------------------------------------------------------------------------- */

const leaderK = (n: string) => (n.length > 18 ? 0.72 : n.length > 14 ? 0.86 : 1);

const Leader: React.FC<{ team: Team | null; burst: number; empty: string; reduced: boolean }> = ({ team, burst, empty, reduced }) => (
  <div className="kl-leader" data-kl-leader="">
    <div className="kl-leader-bar">
      {team && (
        <motion.i
          key={team.id}
          style={{ background: fillOf(team), originX: 0 }}
          initial={reduced ? { opacity: 0 } : { scaleX: 0 }}
          animate={reduced ? { opacity: 1, transition: { duration: 0.15 } } : { scaleX: 1, transition: { duration: DUR, ease: EASE } }}
        />
      )}
    </div>
    <div className="kl-leader-row">
      {team ? (
        <>
          <Crest team={team} className="kl-leader-crest" />
          <span className="kl-leader-name" style={{ ['--k' as string]: leaderK(team.name) }}>
            {team.name}
          </span>
          {burst >= 3 && <span className="kl-burst">×{burst}</span>}
        </>
      ) : (
        <span className="kl-leader-name kl-leader-empty">{empty}</span>
      )}
    </div>
  </div>
);

/* --------------------------------------------------------------------------
   Stream (latest bids, or latest signings while idle)
   -------------------------------------------------------------------------- */

const Stream: React.FC<{ rows: Row[]; count: number; reduced: boolean; big?: boolean }> = ({ rows, count, reduced, big }) => {
  const [scope, animate] = useAnimate();
  const topId = rows[0]?.id ?? null;
  const prevTop = useRef(topId);
  useEffect(() => {
    const prev = prevTop.current;
    prevTop.current = topId;
    if (reduced || !topId || !prev || prev === topId || !scope.current) return;
    animate(scope.current, { y: [`${-100 / count}%`, '0%'] }, { duration: 0.15, ease: EASE });
  }, [topId, count, reduced, animate, scope]);
  const shown = rows.slice(0, count);
  return (
    <div className="kl-stream" data-big={big ? '' : undefined} style={{ ['--n' as string]: count }}>
      <div ref={scope} className="kl-stream-list">
        {shown.map((r, i) => (
          <div key={r.id} className="kl-row" data-top={i === 0 ? '' : undefined}>
            <Crest team={r.team} className="kl-row-crest" />
            <span className="kl-row-name">{r.title}</span>
            <span className="kl-row-amt">{fmt(r.amount)}</span>
          </div>
        ))}
      </div>
    </div>
  );
};

/* --------------------------------------------------------------------------
   Last lot: the previous result, a flat line under the bids
   -------------------------------------------------------------------------- */

const LastLotRow: React.FC<{ lot: LastLot; reduced: boolean }> = ({ lot, reduced }) => {
  const sold = lot.status === 'sold';
  return (
    <div className="kl-last" data-status={lot.status}>
      <span className="kl-label kl-last-label">Last lot</span>
      <div className="kl-last-box">
        <AnimatePresence initial={false}>
          <motion.div
            key={lot.id}
            className="kl-last-in"
            initial={reduced ? { opacity: 0 } : { clipPath: 'inset(0% 100% 0% 0%)' }}
            animate={{ opacity: 1, clipPath: 'inset(0% 0% 0% 0%)', transition: { duration: reduced ? 0.15 : 0.19, ease: EASE } }}
            exit={{ opacity: 0, transition: { duration: reduced ? 0.15 : 0.1 } }}
          >
            {sold ? <Crest team={lot.team} className="kl-row-crest" /> : <span className="kl-crest kl-row-crest kl-crest--none" aria-hidden="true" />}
            <span className="kl-last-txt">
              <span className="kl-last-name">{splitName(lot.player?.full_name).last || 'Player'}</span>
              <span className="kl-last-team">{sold ? lot.team?.name ?? 'Sold' : 'No deal'}</span>
            </span>
            <span className="kl-last-tag">{sold ? 'Sold' : 'Unsold'}</span>
            {sold && <span className="kl-row-amt">{fmt(lot.price)}</span>}
          </motion.div>
        </AnimatePresence>
      </div>
    </div>
  );
};

/* --------------------------------------------------------------------------
   Purses (3 × 2)
   -------------------------------------------------------------------------- */

const Purses: React.FC<{ live: LiveAuctionState; leaderId: string | null; outbidId: string | null }> = ({ live, leaderId, outbidId }) => {
  const max = live.settings?.max_squad_size ?? 10;
  const budget = live.settings?.token_budget_per_team ?? 1000;
  return (
    <div className="kl-purses">
      {live.teams.map(t => (
        <div key={t.id} className="kl-purse" data-lead={t.id === leaderId ? '' : undefined}>
          <Crest team={t} className="kl-purse-crest" />
          <span className="kl-purse-tokens">{fmt(walletLeft(t, budget))}</span>
          {outbidId === t.id ? (
            <span className="kl-purse-outbid">Outbid</span>
          ) : (
            <span className="kl-purse-squad">
              {memberCount(t)}/{max}
            </span>
          )}
        </div>
      ))}
    </div>
  );
};

/* --------------------------------------------------------------------------
   Photo block: one hard-edged photograph, or a flat ultramarine block while idle.
   A new subject arrives behind an ink shutter (closes 150ms, opens 150ms).
   -------------------------------------------------------------------------- */

interface PhotoContent {
  key: string;
  kind: 'player' | 'idle';
  player: Player | null;
  grey: boolean;
  /** Idle caption `04 / 16`: lot count only, never the upcoming player. */
  idleLot: string | null;
  idleText: string;
}

function useShutterSwap(content: PhotoContent, reduced: boolean) {
  const [frozen, setFrozen] = useState<PhotoContent | null>(null);
  const [phase, setPhase] = useState<'rest' | 'close' | 'open'>('rest');
  const lastRendered = useRef(content);
  const prevKey = useRef(content.key);

  // On a new subject: freeze the old content while the ink shutter closes over it, then swap.
  useLayoutEffect(() => {
    if (prevKey.current === content.key) return;
    prevKey.current = content.key;
    if (reduced) return;
    setFrozen(lastRendered.current);
    setPhase('close');
    const t1 = stageTimeout(() => {
      setFrozen(null);
      setPhase('open');
    }, 150);
    const t2 = stageTimeout(() => setPhase('rest'), 320);
    return () => {
      stageClearTimeout(t1);
      stageClearTimeout(t2);
      setFrozen(null);
      setPhase('rest');
    };
  }, [content.key, reduced]);

  useLayoutEffect(() => {
    if (!frozen) lastRendered.current = content;
  });

  return { shown: frozen ?? content, phase };
}

const PhotoBlock: React.FC<{ content: PhotoContent; reduced: boolean; nameOutside: boolean }> = ({ content, reduced, nameOutside }) => {
  const { shown, phase } = useShutterSwap(content, reduced);
  const p = shown.player;
  const { first, last } = splitName(p?.full_name);
  const punch = (delay: number) =>
    reduced
      ? { initial: { opacity: 0 }, animate: { opacity: 1, transition: { duration: 0.15 } } }
      : { initial: { opacity: 0, scale: PUNCH }, animate: { opacity: 1, scale: 1, transition: { delay, duration: 0.11, ease: EASE } } };

  return (
    <section className="kl-photo" data-idle={shown.kind === 'idle' ? '' : undefined}>
      {shown.kind === 'player' && p ? (
        <>
          {p.photo_url ? (
            <>
              <img className="kl-photo-img" src={p.photo_url} alt={p.full_name} draggable={false} />
              <motion.img
                className="kl-photo-img kl-photo-grey"
                src={p.photo_url}
                alt=""
                aria-hidden="true"
                draggable={false}
                initial={false}
                animate={{ opacity: shown.grey ? 1 : 0, transition: { duration: reduced ? 0.15 : DUR } }}
              />
            </>
          ) : (
            <div className="kl-photo-none">{(p.full_name || '?').charAt(0)}</div>
          )}
          {!nameOutside && (
            <>
              <div className="kl-photo-grade" />
              <motion.div key={`n-${shown.key}`} className="kl-name" style={{ originX: 0, originY: 1 }} {...punch(0.02)}>
                {p.position && <span className="kl-pos">{posLabel(p.position)}</span>}
                {first && <span className="kl-first">{first}</span>}
                <span className="kl-sur" style={{ ['--chars' as string]: Math.max(4, last.length) }}>
                  {last}
                </span>
              </motion.div>
            </>
          )}
        </>
      ) : (
        <motion.div key={`i-${shown.key}`} className="kl-name kl-name--idle" style={{ originX: 0, originY: 1 }} {...punch(0.02)}>
          {shown.idleLot ? (
            <>
              <span className="kl-idle-label">Next lot</span>
              <span className="kl-sur" style={{ ['--chars' as string]: shown.idleLot.length }}>
                {shown.idleLot}
              </span>
            </>
          ) : (
            <span className="kl-idle-word">{shown.idleText}</span>
          )}
        </motion.div>
      )}
      {!reduced && (
        <motion.div
          className="kl-shutter"
          initial={false}
          animate={{ clipPath: phase === 'close' ? OPEN : SHUT }}
          transition={{ duration: 0.15, ease: EASE }}
          style={{ clipPath: SHUT }}
        />
      )}
    </section>
  );
};

/* --------------------------------------------------------------------------
   Stage
   -------------------------------------------------------------------------- */

export const KitStage: React.FC<StageProps> = ({ live, activeEvent, reducedMotion: reduced, kiosk }) => {
  useEffect(preloadKitSamples, []); // sale recordings: fetch now, decode once audio unlocks
  const ss = useStageSize();
  const portrait = ss.orientation === 'portrait';
  const v = useView(live, activeEvent);
  const { mode, player, paused } = v;

  // Bid timing: a bid in the last 400ms (not part of a burst) plays the full choreography.
  const { last: lastBid, chain } = useMemo(
    () => bidChain(live.events, mode === 'live' ? player?.id ?? null : null),
    [live.events, mode, player?.id]
  );
  const bidForPlayer = lastBid && player && lastBid.player?.id === player.id ? lastBid : null;
  const fresh = useUntil(bidForPlayer ? bidForPlayer.at + 400 : null);
  const burstOn = useUntil(bidForPlayer && chain >= 3 ? bidForPlayer.at + 2000 : null) && chain >= 3;
  const full = fresh && !reduced && chain < 3 && mode === 'live';
  const outbidOn = useUntil(bidForPlayer?.previousTeam ? bidForPlayer.at + T.under + 600 : null);
  const outbidId =
    outbidOn && bidForPlayer?.previousTeam && bidForPlayer.previousTeam.id !== bidForPlayer.team?.id ? bidForPlayer.previousTeam.id : null;

  // Visibility by space (priority: bid > leader > timer > name/photo > last bids > purses > lot).
  const h = ss.height;
  // Previous lot's result under the bids (not while idle: the list shows the signings; not on short screens).
  const lastLot = mode === 'idle' || ss.short || h < 640 ? null : lastLotOf(live, player?.id ?? null);
  const streamCount = portrait ? (h >= 600 ? (lastLot ? 1 : 2) : 0) : h < 340 ? 0 : ss.short ? 3 : lastLot ? 3 : 5;
  const showPurses = portrait ? h >= 700 : !ss.short;
  const showLot = !(portrait && ss.width < 340);

  // Surprise: idle shows only how far through the pool we are, never who is next.
  const remaining = live.upcoming.filter(a => a.player_id !== player?.id).length;
  const idleLot = remaining > 0 && live.auctionPlayers.length > 0 ? `${pad2(live.auctionPlayers.length - remaining + 1)} / ${pad2(live.auctionPlayers.length)}` : null;

  const rows: Row[] = useMemo(() => {
    if (mode === 'idle') {
      return live.sold.slice(0, 5).map(s => ({
        id: `sold-${s.id}`,
        team: s.winning_team ?? (s.winning_team_id ? live.teamsById[s.winning_team_id] ?? null : null),
        title: splitName(s.player?.full_name).last || 'Player',
        amount: s.final_price ?? 0,
      }));
    }
    if (mode === 'unsold') return [];
    // The leading bid is already the hero number and the leader slot: list the bids under it.
    const src = (mode === 'live' ? live.currentBids : v.bidsOnPlayer).slice(1);
    return src.map(b => ({
      id: b.id,
      team: live.teamsById[b.team_id] ?? b.team ?? null,
      title: live.teamsById[b.team_id]?.name ?? b.team?.name ?? 'Team',
      amount: b.amount,
    }));
  }, [mode, live.sold, live.currentBids, live.teamsById, v.bidsOnPlayer]);

  // The beat: value cuts at 150ms, leader at 220ms; the covered stream and purses at 150ms.
  const value = useLagged(v.value, String(v.value), full ? T.value : 0);
  const leader = useLagged(v.leader, v.leader?.id ?? '', full ? T.leader : 0);
  const shownRows = useLagged(rows, rows.map(r => r.id).join('|'), full ? T.under : 0);
  const purseLeaderId = mode === 'idle' ? null : v.leader?.id ?? null;
  const purseLeader = useLagged(purseLeaderId, purseLeaderId ?? '', full ? T.under : 0);

  const status = live.auction?.status;
  const total = live.auction?.timer_seconds ?? 30;
  const lotText = v.lot != null ? `Lot ${pad2(v.lot)}/${pad2(v.total)}` : null;
  const zeroBid = mode === 'live' && !v.leader;
  const bidKey = bidForPlayer ? bidForPlayer.id : null;

  const photo: PhotoContent = useMemo(() => {
    if (mode === 'idle') {
      return {
        key: `idle:${idleLot ?? 'none'}`,
        kind: 'idle',
        player: null,
        grey: false,
        idleLot,
        idleText: live.auctionPlayers.length && !remaining ? 'Auction complete' : 'Stand by',
      };
    }
    return {
      key: player!.id,
      kind: 'player',
      player,
      grey: mode === 'unsold',
      idleLot: null,
      idleText: '',
    };
  }, [mode, player, idleLot, live.auctionPlayers.length, remaining]);

  // Invisible preload so the nominate shutter opens on a loaded image. The next player is a random
  // draw, so warm every candidate's photo (capped), never just one: nothing hints at who is next.
  const warmKey = live.upcoming
    .map(a => a.player?.photo_url)
    .filter((u): u is string => !!u)
    .slice(0, 24)
    .join('\n');
  useEffect(() => {
    if (!warmKey) return;
    for (const url of warmKey.split('\n')) new Image().src = url;
  }, [warmKey]);

  const head = !kiosk && (
    <header className="kl-head">
      {!portrait && <span className="kl-wordmark">Tourney</span>}
      <span className="kl-label kl-live" data-on={status === 'active' && !paused ? '' : undefined}>
        {paused ? 'Paused' : status === 'active' ? 'Live' : status === 'completed' ? 'Closed' : 'Off air'}
      </span>
      {showLot && lotText && mode !== 'idle' && <span className="kl-label kl-lot">{lotText}</span>}
    </header>
  );

  // Portrait: the photo band is too tight for type over it, so the name sits under the photo.
  const nameBelow = portrait && mode !== 'idle' && player;
  const split = splitName(player?.full_name);
  const nameRow = nameBelow && (
    <motion.header
      key={`nr-${player!.id}`}
      className="kl-namerow"
      style={{ originX: 0, originY: 1 }}
      initial={reduced ? { opacity: 0 } : { opacity: 0, scale: PUNCH }}
      animate={{ opacity: 1, scale: 1, transition: reduced ? { duration: 0.15 } : { delay: 0.15, duration: 0.11, ease: EASE } }}
    >
      <div className="kl-namerow-top">
        <span className="kl-first">{split.first}</span>
        <span className="kl-label kl-namerow-meta">
          {[posLabel(player!.position), showLot ? lotText : null].filter(Boolean).join(' · ')}
        </span>
      </div>
      <span className="kl-sur" style={{ ['--chars' as string]: Math.max(4, split.last.length) }}>
        {split.last}
      </span>
    </motion.header>
  );

  const unsoldBlock = mode === 'unsold' && (
    <motion.div
      className="kl-unsold"
      initial={reduced ? { opacity: 0 } : { clipPath: SHUT }}
      animate={reduced ? { opacity: 1, transition: { duration: 0.15 } } : { clipPath: OPEN, transition: { duration: 0.12, ease: EASE } }}
    >
      <span>Unsold</span>
    </motion.div>
  );

  return (
    <div
      className="kl-stage"
      data-orient={portrait ? 'portrait' : 'landscape'}
      data-short={ss.short ? '' : undefined}
      data-kiosk={kiosk ? '' : undefined}
      data-mode={mode}
    >
      <PhotoBlock content={photo} reduced={reduced} nameOutside={Boolean(nameBelow)} />

      <section className="kl-left">
        {paused && <i className="kl-paused-bar" />}
        {nameRow || head || <span />}
        {mode === 'idle' ? (
          <>
            <div className="kl-idle-title">
              <span className="kl-label">{rows.length ? 'Latest signings' : ''}</span>
              {!rows.length && <span className="kl-idle-empty">No signings yet</span>}
            </div>
            <div className="kl-lower" data-kl-zone="">
              {streamCount > 0 && rows.length > 0 && <Stream rows={rows} count={streamCount} reduced={reduced} big />}
              {showPurses && <Purses live={live} leaderId={null} outbidId={null} />}
            </div>
          </>
        ) : (
          <>
            <div className="kl-hero-cell">
              <HeroValue value={value} bidKey={bidKey} label={zeroBid ? 'Opening bid' : null} reduced={reduced} />
              {unsoldBlock}
            </div>
            <TimerRule endsAt={mode === 'live' ? live.timerEndsAt : null} total={total} paused={paused} reduced={reduced} />
            <Leader team={leader} burst={burstOn ? chain : 0} empty={mode === 'unsold' ? 'No bids' : 'No bids yet'} reduced={reduced} />
            <div className="kl-lower" data-kl-zone="">
              {streamCount > 0 && <Stream rows={shownRows} count={streamCount} reduced={reduced} />}
              {lastLot && <LastLotRow lot={lastLot} reduced={reduced} />}
              {showPurses && <Purses live={live} leaderId={purseLeader} outbidId={outbidId} />}
            </div>
          </>
        )}
      </section>
    </div>
  );
};

export default KitStage;
