import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, useAnimate } from 'motion/react';
import type { Player, Team } from '@/types/database.types';
import type { AuctionEvent, BidEvent, LiveAuctionState, StageProps } from '../types';
import { lastLotOf, memberCount, useCountdown, useStageSize, walletLeft, type LastLot } from '../../live';
import { preloadSamples } from '@/lib/sfx';
import { PRESS_SAMPLES } from './sfx';
import { Crest, EASE, Fit, Grain, HalftonePhoto, fillOf, inkOn, nameLines, nameStep, pad2, recordAnchor, useFitText } from './shared';
import { stageClearTimeout, stageNow, stagePerfNow, stageTimeout } from '../../live/stageClock';

/* ==========================================================================
   Matchday Press, round 2: the printed programme, cut down to the data.
   Shows only: photo, name, position, lot n/N, bid (hero), leader, timer,
   earlier bids, six purses. Never who is next.
   ========================================================================== */

type Mode = 'live' | 'unsold' | 'idle';

interface Row {
  id: string;
  team: Team | null;
  amount: number;
}

const POS: Record<string, string> = { GK: 'GK', DEF: 'DEF', MID: 'MID', FWD: 'FWD', ALL_ROUNDER: 'ALL-ROUND' };
const posLabel = (p: string | null | undefined) => (p ? POS[p] ?? p.replace('_', '-') : '');

/** Re-render once when `ts` (epoch ms) passes; true until then. */
function useUntil(ts: number | null): boolean {
  const [, force] = useState(0);
  const on = ts != null && stageNow() < ts;
  useEffect(() => {
    if (!on || ts == null) return;
    const t = stageTimeout(() => force(n => n + 1), ts - stageNow() + 5);
    return () => stageClearTimeout(t);
  }, [on, ts]);
  return on;
}

/** Latest bid event on this player, and how many landed back-to-back (≤ 2s apart). */
function bidChain(events: AuctionEvent[], playerId: string | null) {
  let last: BidEvent | null = null;
  let chain = 0;
  let prevAt = 0;
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    if (e.type !== 'bid' || !playerId || e.player?.id !== playerId) continue;
    if (!last) {
      last = e;
      chain = 1;
      prevAt = e.at;
    } else if (prevAt - e.at <= 2000) {
      chain++;
      prevAt = e.at;
    } else break;
  }
  return { last, chain };
}

function useView(live: LiveAuctionState, activeEvent: AuctionEvent | null) {
  // Keep an unsold player on stage while the NO SALE stamp plays (bridging the one render
  // between the ring clearing and the overlay activating).
  const last = live.lastEvent;
  const frozen = live.currentPlayer
    ? null
    : activeEvent?.type === 'unsold'
      ? activeEvent.player
      : last?.type === 'unsold' && stageNow() - last.at < 400
        ? last.player
        : null;
  const player: Player | null = live.currentPlayer ?? frozen;
  const mode: Mode = live.currentPlayer ? 'live' : frozen ? 'unsold' : 'idle';
  const idx = player ? live.auctionPlayers.findIndex(a => a.player_id === player.id) : -1;
  const ap = idx >= 0 ? live.auctionPlayers[idx] : null;
  const leader = mode === 'live' && live.currentBidderTeam ? live.teamsById[live.currentBidderTeam.id] ?? live.currentBidderTeam : null;
  const opening = live.currentAuctionPlayer?.starting_bid ?? ap?.starting_bid ?? 0;
  const value = mode === 'live' ? (leader ? live.auction?.current_bid ?? opening : opening) : opening;
  // The top bid is the hero and the leader slot: the ledger lists the bids under it.
  const rows: Row[] =
    mode === 'live'
      ? live.currentBids.slice(1).map(b => ({ id: b.id, team: live.teamsById[b.team_id] ?? b.team ?? null, amount: b.amount }))
      : [];
  // Between lots: only the number of the lot to come, never the player.
  const nextLot = Math.min(live.auctionPlayers.filter(a => a.status !== 'upcoming').length + 1, live.auctionPlayers.length);
  return {
    mode,
    player,
    lot: idx >= 0 ? idx + 1 : null,
    total: live.auctionPlayers.length,
    leader,
    value,
    zeroBid: mode === 'live' && !leader,
    rows,
    nextLot,
    paused: live.auction?.status === 'paused',
    status: live.auction?.status ?? 'pending',
    timerTotal: live.auction?.timer_seconds || 30,
    complete: live.auctionPlayers.length > 0 && !live.upcoming.length && !live.currentPlayer,
  };
}
type View = ReturnType<typeof useView>;

/* --------------------------------------------------------------------------
   Masthead: wordmark · lot · live
   -------------------------------------------------------------------------- */
const Masthead: React.FC<{ v: View; showLot: boolean; compact?: boolean }> = ({ v, showLot, compact }) => (
  <header className="mp2-mast">
    <span className="mp2-wordmark">Tourney</span>
    <span className="mp2-flex" />
    {showLot && v.lot != null && v.mode !== 'idle' && (
      <span className="mp2-label">
        Lot {pad2(v.lot)}/{pad2(v.total)}
      </span>
    )}
    <span className="mp2-status" data-s={v.paused ? 'paused' : v.status}>
      <i />
      {v.paused ? (compact ? 'Paused' : 'Suspended') : v.status === 'active' ? 'Live' : v.status === 'completed' ? 'Closed' : 'Off air'}
    </span>
  </header>
);

/* --------------------------------------------------------------------------
   Timer: seconds numeral + ruler
   -------------------------------------------------------------------------- */
function useClock(endsAt: number | null, paused: boolean, total: number) {
  const left = useCountdown(paused ? null : endsAt);
  const frozen = useRef<number | null>(null);
  if (!paused) frozen.current = left;
  const l = paused ? frozen.current : left;
  const secs = l == null ? null : Math.ceil(l);
  const frac = l == null ? 0 : Math.max(0, Math.min(1, l / Math.max(1, total)));
  const tier = paused ? 'paused' : secs == null ? 'off' : secs <= 5 ? 'crit' : secs <= 10 ? 'warn' : 'ok';
  return { secs, frac, tier };
}

const Clock: React.FC<{ endsAt: number | null; paused: boolean; total: number; reduced: boolean }> = ({ endsAt, paused, total, reduced }) => {
  const { secs, tier } = useClock(endsAt, paused, total);
  const [scope, animate] = useAnimate();
  useEffect(() => {
    if (reduced || tier !== 'crit' || !scope.current) return;
    animate(scope.current, { scale: [1.08, 1] }, { duration: 0.12, ease: 'easeOut' });
  }, [secs, tier, reduced, animate, scope]);
  return (
    <div className="mp2-clock" data-tier={tier} aria-label={paused ? 'Paused' : `${secs ?? 0} seconds left`}>
      <b ref={scope}>{secs == null ? '—' : pad2(secs)}</b>
      <em className="mp2-serif">sec</em>
    </div>
  );
};

const Ruler: React.FC<{ endsAt: number | null; paused: boolean; total: number; horizontal?: boolean }> = ({ endsAt, paused, total, horizontal }) => {
  const { frac, tier } = useClock(endsAt, paused, total);
  return (
    <div className="mp2-ruler" data-h={horizontal ? '' : undefined} data-tier={tier}>
      <div className="mp2-ruler-fill" style={{ transform: horizontal ? `scaleX(${frac})` : `scaleY(${frac})` }} />
      {paused && <div className="mp2-ruler-hatch" />}
      {Array.from({ length: 30 }).map((_, i) => (
        <i
          key={i}
          className="mp2-tick"
          data-long={i % 5 === 0 ? '' : undefined}
          style={horizontal ? { left: `${((i + 0.5) / 30) * 100}%` } : { top: `${((i + 0.5) / 30) * 100}%` }}
        />
      ))}
    </div>
  );
};

/* --------------------------------------------------------------------------
   Hero bid: reprint with a vermilion misregistration ghost and highlighter
   -------------------------------------------------------------------------- */
const BidValue: React.FC<{ value: number; reduced: boolean; struck?: boolean; hl: boolean }> = ({ value, reduced, struck, hl }) => {
  const prev = useRef({ value, at: 0 });
  let d = 0.3;
  if (prev.current.value !== value) {
    const now = stagePerfNow();
    d = now - prev.current.at < 650 ? 0.03 : 0.3;
    prev.current = { value, at: now };
  }
  if (reduced) d = 0;
  return (
    <span className="mp2-bidbox">
      <span className="mp2-bid" style={{ visibility: 'hidden' }} aria-hidden>
        {value}
      </span>
      <AnimatePresence initial={false}>
        <motion.span
          key={`hl-${value}-${hl}`}
          className="mp2-hl"
          initial={reduced ? { opacity: 0 } : { clipPath: 'inset(0 100% 0 0)' }}
          animate={reduced ? { opacity: hl ? 1 : 0 } : { clipPath: hl ? 'inset(0 0% 0 0)' : 'inset(0 100% 0 0)' }}
          exit={{ opacity: 0, transition: { duration: 0.06, delay: d } }}
          transition={reduced ? { duration: 0.15 } : { delay: d, duration: 0.2, ease: EASE }}
        />
      </AnimatePresence>
      <AnimatePresence initial={false}>
        <motion.span
          key={`g-${value}`}
          className="mp2-bid mp2-bid-ghost"
          aria-hidden
          initial={reduced ? { opacity: 0 } : { opacity: 0, x: 7, y: 7 }}
          animate={{ opacity: reduced ? 0 : 1, x: 0, y: 0 }}
          exit={{ opacity: 0, transition: { duration: 0 } }}
          transition={reduced ? { duration: 0 } : { opacity: { delay: d, duration: 0 }, x: { delay: d + 0.26, duration: 0.04 }, y: { delay: d + 0.26, duration: 0.04 } }}
        >
          {value}
        </motion.span>
      </AnimatePresence>
      <AnimatePresence initial={false}>
        <motion.span
          key={value}
          className="mp2-bid mp2-bid-live"
          data-struck={struck ? '' : undefined}
          initial={reduced ? { opacity: 0 } : { y: '100%' }}
          animate={reduced ? { opacity: 1 } : { y: '0%' }}
          exit={reduced ? { opacity: 0, transition: { duration: 0.15 } } : { y: '-100%', transition: { delay: d, duration: 0.18, ease: EASE } }}
          transition={reduced ? { duration: 0.15 } : { delay: d, duration: 0.18, ease: EASE }}
        >
          {value}
        </motion.span>
      </AnimatePresence>
      {struck && <motion.i className="mp2-strike" initial={reduced ? false : { scaleX: 0 }} animate={{ scaleX: 1 }} transition={{ delay: 0.2, duration: 0.16, ease: EASE }} />}
    </span>
  );
};

/* --------------------------------------------------------------------------
   Leader: flat team-colour ticket stub (crest + name), knock-off on change
   -------------------------------------------------------------------------- */
const Leader: React.FC<{ v: View; burst: number; reduced: boolean }> = ({ v, burst, reduced }) => {
  const key = v.mode === 'unsold' ? 'unsold' : v.leader?.id ?? 'none';
  return (
    <div className="mp2-leader">
      <AnimatePresence initial={false}>
        <motion.div
          key={key}
          className="mp2-leader-line"
          initial={reduced ? { opacity: 0 } : { y: '-70%', opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          exit={reduced ? { opacity: 0, transition: { duration: 0.15 } } : { y: '80%', opacity: 0, transition: { delay: 0.14, duration: 0.16, ease: [0.5, 0, 0.9, 0.4] } }}
          transition={reduced ? { duration: 0.15 } : { delay: 0.3, duration: 0.2, ease: EASE }}
        >
          {v.leader ? (
            <div className="mp2-plate" style={{ background: fillOf(v.leader), color: inkOn(v.leader) }}>
              <Crest team={v.leader} className="mp2-plate-crest" size="calc(var(--t-l2) * 1.35)" />
              <Fit className="mp2-plate-name">{v.leader.name}</Fit>
              {burst >= 3 && <span className="mp2-burst">×{burst}</span>}
              <motion.i className="mp2-plate-strike" initial={{ scaleX: 0 }} exit={reduced ? undefined : { scaleX: 1, transition: { duration: 0.14, ease: EASE } }} />
            </div>
          ) : (
            v.mode === 'unsold' ? <span /> : <span className="mp2-noleader mp2-serif">No bids yet</span>
          )}
        </motion.div>
      </AnimatePresence>
    </div>
  );
};

/* --------------------------------------------------------------------------
   Ledger: earlier bids, newest first (team + amount)
   -------------------------------------------------------------------------- */
const Ledger: React.FC<{ rows: Row[]; count: number; reduced: boolean; anchor?: boolean }> = ({ rows, count: max, reduced, anchor }) => {
  // The zone keeps its height (it is where the bid ticket lands); only bids that exist are drawn.
  const count = Math.max(1, Math.min(max, rows.length));
  const [scope, animate] = useAnimate();
  const topId = rows[0]?.id ?? null;
  const prevTop = useRef(topId);
  useEffect(() => {
    const prev = prevTop.current;
    prevTop.current = topId;
    if (reduced || !topId || !prev || prev === topId || !scope.current) return;
    animate(scope.current, { y: [`${-100 / count}%`, '0%'] }, { delay: 0.06, duration: 0.2, ease: EASE });
  }, [topId, count, reduced, animate, scope]);
  return (
    <div className="mp2-ledger-zone" style={{ ['--max' as string]: max }} data-mp-anchor={anchor ? 'ticket-zone' : undefined}>
      {rows.length > 0 && (
        <div className="mp2-ledger" style={{ ['--n' as string]: count }}>
          <div ref={scope} className="mp2-ledger-list">
            {rows.slice(0, count).map(r => (
              <div key={r.id} className="mp2-stub">
                <Crest team={r.team} className="mp2-stub-crest" size="calc(var(--t-l3) * 1.3)" />
                <Fit className="mp2-stub-name">{r.team?.name ?? 'Team'}</Fit>
                <span className="mp2-stub-amt">{r.amount}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

/* --------------------------------------------------------------------------
   Last lot: the previous player's result, one ruled line under the ledger
   -------------------------------------------------------------------------- */
const LastLotRow: React.FC<{ lot: LastLot; reduced: boolean }> = ({ lot, reduced }) => {
  const sold = lot.status === 'sold';
  const name = lot.player?.full_name ?? 'Player';
  return (
    <div className="mp2-last" data-status={lot.status}>
      <span className="mp2-label mp2-last-lab">Last lot</span>
      <motion.div
        key={lot.id}
        className="mp2-last-row"
        initial={reduced ? { opacity: 0 } : { clipPath: 'inset(0 100% 0 0)' }}
        animate={reduced ? { opacity: 1, transition: { duration: 0.15 } } : { clipPath: 'inset(0 0% 0 0)', transition: { duration: 0.22, ease: EASE } }}
      >
        <Crest team={sold ? lot.team : null} className="mp2-last-crest" size="calc(var(--t-l3) * 1.3)" />
        <div className="mp2-last-txt">
          <Fit className="mp2-last-name">{name}</Fit>
          {sold && <span className="mp2-label mp2-last-sub">{lot.team?.name ?? 'Sold'}</span>}
        </div>
        <span className="mp2-last-end">
          <span className="mp2-label mp2-last-tag">{sold ? 'Sold' : 'Unsold'}</span>
          {sold && <span className="mp2-last-amt">{lot.price}</span>}
        </span>
      </motion.div>
    </div>
  );
};

/* --------------------------------------------------------------------------
   Purses: crest · tokens left · squad n/N
   -------------------------------------------------------------------------- */
const Purses: React.FC<{ live: LiveAuctionState; leaderId: string | null; outbidId: string | null; compact?: boolean }> = ({ live, leaderId, outbidId, compact }) => {
  const max = live.settings?.max_squad_size ?? 10;
  return (
    <div className="mp2-purses" data-compact={compact ? '' : undefined}>
      {live.teams.map(t => (
        <div key={t.id} className="mp2-purse" data-lead={t.id === leaderId ? '' : undefined}>
          <Crest team={t} className="mp2-purse-crest" size="calc(var(--t-l3) * 1.4)" />
          <span className="mp2-purse-tokens">{walletLeft(t)}</span>
          {outbidId === t.id ? (
            <span className="mp2-purse-squad mp2-outbid">Outbid</span>
          ) : (
            !compact && (
              <span className="mp2-purse-squad">
                {memberCount(t)}/{max}
              </span>
            )
          )}
        </div>
      ))}
    </div>
  );
};

/* --------------------------------------------------------------------------
   Photo: halftone on a vermilion disc (the one printed flourish)
   -------------------------------------------------------------------------- */
const Figure: React.FC<{ player: Player; reduced: boolean; hold: boolean; pitch?: number; className?: string }> = ({ player, reduced, hold, pitch = 5, className = '' }) => {
  const ref = useRef<HTMLDivElement>(null);
  const record = () => recordAnchor('photo', ref.current);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(record);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <div className={`mp2-figure ${className}`}>
      <motion.div
        key={`d-${player.id}`}
        className="mp2-disc"
        initial={reduced ? { opacity: 0 } : { x: '140%' }}
        animate={hold ? { x: '140%' } : { x: 0, opacity: 1 }}
        transition={{ duration: reduced ? 0.15 : 0.32, ease: EASE }}
      />
      <motion.div
        key={`p-${player.id}`}
        ref={ref}
        className="mp2-photo"
        data-mp-anchor="photo"
        initial={reduced ? { opacity: 0, rotate: -2 } : { x: '150%', rotate: 5 }}
        animate={hold ? { x: '150%' } : { x: 0, rotate: -2, opacity: 1 }}
        transition={{ delay: reduced ? 0 : 0.08, duration: reduced ? 0.15 : 0.34, ease: EASE }}
        onAnimationComplete={record}
      >
        <HalftonePhoto player={player} pitch={pitch} />
      </motion.div>
    </div>
  );
};

const Name: React.FC<{ player: Player; className?: string; anchor?: boolean }> = ({ player, className = '', anchor = true }) => {
  const ref = useFitText<HTMLHeadingElement>([player.full_name]);
  return (
    <div className={`mp2-namebox ${className}`} data-mp-anchor={anchor ? 'info' : undefined}>
      <span className="mp2-pos">{posLabel(player.position)}</span>
      <h1 ref={ref} className="mp2-name" style={{ ['--step' as string]: nameStep(player.full_name) }}>
        {nameLines(player.full_name).map((l, i) => (
          <span key={i} data-fit>
            {l}
          </span>
        ))}
      </h1>
    </div>
  );
};

const PauseTape: React.FC<{ reduced: boolean; style: React.CSSProperties }> = ({ reduced, style }) => (
  <motion.div
    className="mp2-tape"
    style={style}
    initial={reduced ? { opacity: 0 } : { clipPath: 'inset(0 100% 0 0)' }}
    animate={reduced ? { opacity: 1 } : { clipPath: 'inset(0 0% 0 0)' }}
    transition={{ duration: reduced ? 0.15 : 0.26, ease: EASE }}
  >
    <span>{'Play suspended · '.repeat(10)}</span>
  </motion.div>
);

/* ==========================================================================
   Stage
   ========================================================================== */
export const PressStage: React.FC<StageProps> = ({ live, activeEvent, reducedMotion: reduced, kiosk }) => {
  const ss = useStageSize();
  const v = useView(live, activeEvent);
  const hold = activeEvent?.type === 'sold';

  const { last, chain } = useMemo(() => bidChain(live.events, v.mode === 'live' ? v.player?.id ?? null : null), [live.events, v.mode, v.player?.id]);
  const burstOn = useUntil(last && chain >= 3 ? last.at + 2000 : null);
  const outbidOn = useUntil(last?.previousTeam ? last.at + 750 : null);
  const outbidId = outbidOn && last?.previousTeam && last.previousTeam.id !== last.team?.id ? last.previousTeam.id : null;
  const burst = burstOn ? chain : 0;

  const portrait = ss.orientation === 'portrait';
  const layout = ss.short ? 'short' : portrait ? 'portrait' : 'wide';
  const h = ss.height;
  const w = ss.width;

  const struck = v.mode === 'unsold';
  const hl = v.mode === 'live' && !v.zeroBid;
  const timerEnds = v.mode === 'live' ? live.timerEndsAt : null;

  // Decode the sold-cue recordings up front (and again after the audio unlocks).
  useEffect(() => {
    const urls = Object.values(PRESS_SAMPLES);
    preloadSamples(urls);
    const again = () => preloadSamples(urls);
    window.addEventListener('pointerdown', again, { once: true });
    window.addEventListener('keydown', again, { once: true });
    return () => {
      window.removeEventListener('pointerdown', again);
      window.removeEventListener('keydown', again);
    };
  }, []);

  const mast = !kiosk && <Masthead v={v} showLot={layout === 'wide' || w >= 420} compact={layout !== 'wide'} />;
  const tapeOn = v.paused && v.mode === 'live';

  /* ---------------- idle (between lots) ---------------- */
  if (v.mode === 'idle') {
    const showPurses = layout === 'wide' || (layout === 'portrait' && w >= 700);
    return (
      <div className={`mp-root mp2 ${reduced ? 'mp-reduced' : ''}`} data-layout={layout} data-kiosk={kiosk ? '' : undefined} data-mode="idle">
        {mast || <span />}
        <div className="mp2-idle">
          {v.total > 0 && !v.complete ? (
            <div className="mp2-idle-copy">
              <span className="mp2-label">Next lot</span>
              <span className="mp2-done mp2-serif">
                Lot {pad2(v.nextLot)} of {pad2(v.total)}
              </span>
              <span className="mp2-idle-rule" aria-hidden="true" />
            </div>
          ) : (
            <div className="mp2-idle-copy">
              <span className="mp2-done mp2-serif">{v.complete ? 'Auction complete' : 'Stand by'}</span>
            </div>
          )}
        </div>
        {showPurses && (
          <div className="mp2-idle-purses">
            <Purses live={live} leaderId={null} outbidId={null} compact={layout === 'portrait'} />
          </div>
        )}
        <Grain />
      </div>
    );
  }

  const player = v.player!;
  const label = v.zeroBid ? 'Opening bid' : v.mode === 'unsold' ? 'No sale' : null;

  /* ---------------- landscape phone / split screen ---------------- */
  if (layout === 'short') {
    return (
      <div className={`mp-root mp2 ${reduced ? 'mp-reduced' : ''}`} data-layout="short" data-kiosk={kiosk ? '' : undefined}>
        {mast || <span />}
        <div className="mp2-short">
          <div className="mp2-short-left">
            {h >= 340 && <Figure player={player} reduced={reduced} hold={hold} pitch={3} className="mp2-thumb" />}
            <Name player={player} />
          </div>
          <div className="mp2-short-right">
            <div className="mp2-bidline">
              {label && <span className="mp2-label">{label}</span>}
              <span className="mp2-bidrow">
                <BidValue value={v.value} reduced={reduced} struck={struck} hl={hl} />
                <span className="mp2-unit mp2-serif">tkn</span>
              </span>
            </div>
            <div className="mp2-lead-time">
              <Leader v={v} burst={burst} reduced={reduced} />
              {v.mode === 'live' && <Clock endsAt={timerEnds} paused={v.paused} total={v.timerTotal} reduced={reduced} />}
            </div>
            <Ruler endsAt={timerEnds} paused={v.paused} total={v.timerTotal} horizontal />
            {/* Latest bids under the clock (the bid ticket lands here) */}
            {h >= 340 && v.mode === 'live' && <Ledger rows={v.rows} count={2} reduced={reduced} anchor />}
          </div>
        </div>
        {/* Over the photo, never over the price or the leader */}
        {tapeOn && <PauseTape reduced={reduced} style={{ left: 0, width: '42%', top: '30%' }} />}
        <Grain />
      </div>
    );
  }

  /* ---------------- portrait: one column ---------------- */
  if (layout === 'portrait') {
    const streamCount = h >= 900 ? 4 : h >= 800 ? 3 : h >= 700 ? 2 : 0;
    const showPurses = w >= 700 && h >= 900;
    const lastLot = lastLotOf(live, player.id);
    const showLast = lastLot && streamCount > 0 && h >= 800;
    return (
      <div className={`mp-root mp2 ${reduced ? 'mp-reduced' : ''}`} data-layout="portrait" data-kiosk={kiosk ? '' : undefined}>
        {mast || <span />}
        <div className="mp2-p-hero">
          <Figure player={player} reduced={reduced} hold={hold} pitch={4} />
          <Name player={player} className="mp2-p-name" />
        </div>
        <div className="mp2-p-bid">
          {label && <span className="mp2-label">{label}</span>}
          <span className="mp2-bidrow">
            <BidValue value={v.value} reduced={reduced} struck={struck} hl={hl} />
            <span className="mp2-unit mp2-serif">tkn</span>
          </span>
        </div>
        <div className="mp2-p-lead">
          <div className="mp2-lead-time">
            <Leader v={v} burst={burst} reduced={reduced} />
            {v.mode === 'live' && <Clock endsAt={timerEnds} paused={v.paused} total={v.timerTotal} reduced={reduced} />}
          </div>
          <Ruler endsAt={timerEnds} paused={v.paused} total={v.timerTotal} horizontal />
        </div>
        <div className="mp2-p-lower">
          {streamCount > 0 && <Ledger rows={v.rows} count={streamCount} reduced={reduced} anchor />}
          {showLast && <LastLotRow lot={lastLot} reduced={reduced} />}
          {showPurses && <Purses live={live} leaderId={v.leader?.id ?? null} outbidId={outbidId} compact />}
        </div>
        {/* Over the photo, never over the price or the leader */}
        {tapeOn && <PauseTape reduced={reduced} style={{ left: 0, right: 0, top: '26%' }} />}
        <Grain />
      </div>
    );
  }

  /* ---------------- wide: the programme spread ---------------- */
  const streamCount = h >= 900 ? 5 : 4;
  const narrow = w / h < 1.5;
  // Previous lot's result under the ledger; hidden on short windows so the column never scrolls.
  const lastLot = lastLotOf(live, v.player?.id ?? null);
  const showLast = lastLot && h >= 760;
  return (
    <div className={`mp-root mp2 ${reduced ? 'mp-reduced' : ''}`} data-layout="wide" data-narrow={narrow ? '' : undefined} data-paused={tapeOn ? '' : undefined} data-kiosk={kiosk ? '' : undefined}>
      {mast || <span />}
      <main className="mp2-main">
        <section className="mp2-left">
          <h2 className="mp2-head" style={{ visibility: v.rows.length ? undefined : 'hidden' }}>
            <em className="mp2-serif">the</em> Ledger
          </h2>
          <Ledger rows={v.rows} count={streamCount} reduced={reduced} anchor />
          {showLast && <LastLotRow lot={lastLot} reduced={reduced} />}
          <h2 className="mp2-head">
            <em className="mp2-serif">the</em> Kitty
          </h2>
          <Purses live={live} leaderId={v.leader?.id ?? null} outbidId={outbidId} />
        </section>

        <div className="mp2-gutter">
          <Ruler endsAt={timerEnds} paused={v.paused} total={v.timerTotal} />
        </div>

        <section className="mp2-hero" key={`hero-${player.id}`}>
          <Name player={player} />
          <Figure player={player} reduced={reduced} hold={hold} />
        </section>

        <section className="mp2-band">
          <div className="mp2-bidline">
            {label && <span className="mp2-label">{label}</span>}
            <span className="mp2-bidrow">
              <BidValue value={v.value} reduced={reduced} struck={struck} hl={hl} />
              <span className="mp2-unit mp2-serif">tkn</span>
            </span>
          </div>
          <div className="mp2-side">
            {v.mode === 'live' ? <Clock endsAt={timerEnds} paused={v.paused} total={v.timerTotal} reduced={reduced} /> : <span />}
            <Leader v={v} burst={burst} reduced={reduced} />
          </div>
        </section>

        {tapeOn && <PauseTape reduced={reduced} style={{ left: '30%', right: 0, bottom: 'calc(var(--mp2-band) - 2.2vh)' }} />}
      </main>
      <Grain />
    </div>
  );
};

export default PressStage;
