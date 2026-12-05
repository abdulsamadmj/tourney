import React, { useEffect, useMemo, useRef } from 'react';
import { AnimatePresence, motion, useAnimate } from 'motion/react';
import type { AuctionEvent, BidEvent, LiveAuctionState, StageProps } from '../types';
import type { Player, Team } from '@/types/database.types';
import { lastLotOf, lotNumberOf, memberCount, useCountdown, useStageSize, walletLeft, type LastLot } from '../../live';
import {
  Chip,
  Roll,
  RollSwap,
  SNAP,
  T,
  Tick,
  classify,
  fillOf,
  fmt,
  glue,
  inkOn,
  nameK,
  pad2,
  posShort,
  splitName,
  useElapsed,
  useUntil,
} from './shared';
import { preloadPitSamples } from './sfx';
import { stageNow } from '../../live/stageClock';

/* ==========================================================================
   PIT WALL stage (DIRECTIONS_V2.md §4)
   header strip | timing tower (left) | photo cell + telemetry bar | purses
   The bid "overlay" is the tower row itself: a tall team-colour row lands
   in the top slot and the rows below shift down (FLIP on transform).
   ========================================================================== */

const GAP = 2;
const TALL_K = 2.1;
const CEREMONY_MS = 4000;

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

type Mode = 'live' | 'sold' | 'unsold' | 'idle';

function useView(live: LiveAuctionState, activeEvent: AuctionEvent | null) {
  // The ring empties one render before the host hands us the ceremony: bridge that frame with the
  // fresh sold / unsold event so the tower and photo never flash to standby underneath it.
  const last = live.lastEvent;
  const pending = !activeEvent && last && (last.type === 'sold' || last.type === 'unsold') && stageNow() - last.at < 500 ? last : null;
  const ev = activeEvent ?? pending;
  const soldEv = ev?.type === 'sold' ? ev : null;
  const unsoldEv = ev?.type === 'unsold' ? ev : null;
  let mode: Mode;
  let player: Player | null;
  if (unsoldEv) {
    mode = 'unsold';
    player = unsoldEv.player;
  } else if (soldEv) {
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
  const opening = ap?.starting_bid ?? live.auction?.current_bid ?? 0;
  const leaderRaw: Team | null = mode === 'sold' ? soldEv!.team : mode === 'live' ? live.currentBidderTeam : null;
  const leader = leaderRaw ? live.teamsById[leaderRaw.id] ?? leaderRaw : null;
  const value =
    mode === 'sold' ? soldEv!.price : mode === 'live' ? (leader ? live.auction?.current_bid ?? opening : opening) : opening;
  return { mode, player, ap, value, leader, soldEv, unsoldEv, paused: live.auction?.status === 'paused' };
}

/* --------------------------------------------------------------------------
   Timing tower
   -------------------------------------------------------------------------- */

interface TowerRow {
  id: string;
  team: Team | null;
  title: string;
  amount: number;
}

type RowState = 'tall' | 'flash' | 'lead' | 'plain';

const clip = (tallH: number, h: number) => `inset(0px 0px ${Math.max(0, tallH - h)}px 0px round 4px)`;

const TowerRows: React.FC<{
  rows: TowerRow[];
  count: number;
  rowH: number;
  tallId: string | null;
  flashId: string | null;
  leadTop: boolean;
  reduced: boolean;
}> = ({ rows, count, rowH, tallId, flashId, leadTop, reduced }) => {
  const tallH = Math.round(rowH * TALL_K);
  const shown = rows.slice(0, count);
  const heights = shown.map((r, i) => (i === 0 && r.id === tallId ? tallH : rowH));
  const ys: number[] = [];
  heights.reduce((acc, h, i) => {
    ys[i] = acc;
    return acc + h + GAP;
  }, 0);
  return (
    <AnimatePresence initial={false}>
      {shown.map((r, i) => {
        const h = heights[i];
        const state: RowState = i === 0 && r.id === tallId ? 'tall' : i === 0 && r.id === flashId ? 'flash' : i === 0 && leadTop ? 'lead' : 'plain';
        const fill = fillOf(r.team);
        const fillInk = inkOn(fill);
        const lineInk = state === 'lead' ? 'var(--pw-cell-ink)' : state === 'flash' ? fillInk : 'var(--ink)';
        const tk = nameK(r.title, 10, 14);
        return (
          <motion.div
            key={r.id}
            className="pw-trow"
            data-i={i}
            data-pw-anchor={i === 0 ? 'top-row' : undefined}
            style={{ height: tallH, zIndex: count - i }}
            initial={reduced ? { opacity: 0, y: ys[i], clipPath: clip(tallH, h) } : { opacity: 1, y: -(h + GAP), clipPath: clip(tallH, h) }}
            animate={{
              opacity: 1,
              y: ys[i],
              clipPath: clip(tallH, h),
              transition: reduced
                ? { duration: 0.15 }
                : {
                    y: { duration: T.shuffle, ease: SNAP },
                    opacity: { duration: 0.1 },
                    clipPath: { duration: i === 0 ? T.settle : 0.08, ease: SNAP },
                  },
            }}
            exit={
              reduced
                ? { opacity: 0, transition: { duration: 0.15 } }
                : { y: ys[i] + tallH, opacity: 0, transition: { duration: T.shuffle, ease: SNAP, opacity: { duration: 0.12, delay: 0.03 } } }
            }
          >
            <div className="pw-trow-in" style={{ ['--i' as string]: i }}>
              <div className="pw-trow-bg" />
              <motion.div
                className="pw-trow-fill"
                style={{ background: fill }}
                initial={false}
                animate={{ opacity: state === 'tall' || state === 'flash' ? 1 : 0 }}
                transition={{ duration: reduced ? 0.15 : state === 'plain' ? 0.08 : T.settle }}
              />
              <motion.div
                className="pw-trow-white"
                initial={false}
                animate={{ opacity: state === 'lead' ? 1 : 0 }}
                transition={{ duration: reduced ? 0.15 : state === 'lead' ? T.settle : 0.08 }}
              />
              <Tick team={r.team} />
              <motion.div
                className="pw-trow-line"
                style={{ height: rowH, color: lineInk }}
                initial={false}
                animate={{ opacity: state === 'tall' ? 0 : 1 }}
                transition={{ duration: reduced ? 0.15 : state === 'tall' ? 0.04 : 0.16, delay: state === 'tall' || reduced ? 0 : 0.05 }}
              >
                <Chip team={r.team} />
                <span className="pw-trow-name" style={tk < 1 ? { fontSize: `${tk * 100}%` } : undefined}>
                  {r.title}
                </span>
                <span className="pw-trow-amt">{fmt(r.amount)}</span>
              </motion.div>
              <motion.div
                className="pw-trow-tall"
                style={{ height: tallH, color: fillInk }}
                initial={false}
                animate={{ opacity: state === 'tall' ? 1 : 0 }}
                transition={{ duration: reduced ? 0.15 : state === 'tall' ? 0 : 0.1 }}
                aria-hidden={state !== 'tall'}
              >
                <Chip team={r.team} />
                <span className="pw-trow-tall-name" style={{ ['--k' as string]: nameK(r.title, 12, 16) }}>
                  {r.title}
                </span>
                <span className="pw-trow-tall-amt">{fmt(r.amount)}</span>
              </motion.div>
            </div>
          </motion.div>
        );
      })}
    </AnimatePresence>
  );
};

/* --------------------------------------------------------------------------
   Last lot: the previous result under the tower (a quiet timing-board line)
   -------------------------------------------------------------------------- */

const LastLotRow: React.FC<{ lot: LastLot; rowH: number; reduced: boolean }> = ({ lot, rowH, reduced }) => {
  const sold = lot.status === 'sold';
  return (
    <div className="pw-last" data-status={lot.status}>
      <div className="pw-tower-head">
        <span className="pw-label">Last lot</span>
      </div>
      <div className="pw-last-box" style={{ height: rowH }}>
        <AnimatePresence initial={false}>
          <motion.div
            key={lot.id}
            className="pw-last-in"
            initial={reduced ? { opacity: 0 } : { clipPath: 'inset(0px 100% 0px 0px)' }}
            animate={{ opacity: 1, clipPath: 'inset(0px 0% 0px 0px)', transition: { duration: reduced ? 0.15 : T.settle, ease: SNAP } }}
            exit={{ opacity: 0, transition: { duration: reduced ? 0.15 : 0.1 } }}
          >
            <Tick team={sold ? lot.team : null} />
            {sold ? <Chip team={lot.team} /> : <span className="pw-chip pw-chip--none">–</span>}
            <span className="pw-last-txt">
              <span className="pw-last-name">{splitName(lot.player?.full_name).last || 'Player'}</span>
              <span className="pw-label pw-last-team">{sold ? lot.team?.name ?? 'Sold' : 'No sale'}</span>
            </span>
            <span className="pw-label pw-last-tag">{sold ? 'Sold' : 'Unsold'}</span>
            {sold && <span className="pw-last-amt">{fmt(lot.price)}</span>}
          </motion.div>
        </AnimatePresence>
      </div>
    </div>
  );
};

/* --------------------------------------------------------------------------
   Telemetry: bid cell (digit roll + red rule), leader cell, timer cell
   -------------------------------------------------------------------------- */

const Rule: React.FC<{ flashKey: string | null; off: boolean; reduced: boolean }> = ({ flashKey, off, reduced }) => {
  const [scope, animate] = useAnimate<HTMLDivElement>();
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    if (!flashKey || reduced || !scope.current) return;
    const i = scope.current.querySelector('i');
    if (!i) return;
    // 150ms: flashes white, then wipes back to red left to right (200ms).
    const c = animate(
      i,
      { opacity: [1, 1], clipPath: ['inset(0% 0% 0% 0%)', 'inset(0% 0% 0% 100%)'] },
      { delay: 0.15, duration: 0.2, ease: SNAP }
    );
    return () => c.stop();
  }, [flashKey, reduced, animate, scope]);
  return (
    <div ref={scope} className="pw-rule" data-off={off ? '' : undefined} aria-hidden="true">
      <i />
    </div>
  );
};

const BidCell: React.FC<{
  mode: Mode;
  value: number;
  hasBids: boolean;
  flashKey: string | null;
  reduced: boolean;
}> = ({ mode, value, hasBids, flashKey, reduced }) => {
  const text = fmt(value);
  const digits = text.replace(/[^0-9]/g, '').length;
  return (
    <section className="pw-bid pw-cell pw-roll-out" style={{ ['--i' as string]: 1 }}>
      <div className="pw-in">
        {mode === 'live' && !hasBids && <span className="pw-label pw-bid-label">Opening bid</span>}
        {mode === 'unsold' ? (
          <div className="pw-bid-numwrap">
            <RollSwap k="nosale" reduced={reduced} delay={0.1} dur={0.2} className="pw-nosale" style={{ height: '1em', width: '100%' }}>
              No sale
            </RollSwap>
            <Rule flashKey={null} off reduced={reduced} />
          </div>
        ) : (
          <div className="pw-bid-row">
            <div className="pw-bid-numwrap">
              <span className="pw-bid-num" style={{ ['--n' as string]: Math.max(2, digits + (text.length - digits) * 0.5) }}>
                <Roll text={text} reduced={reduced} delay={0.06} />
              </span>
              <Rule flashKey={flashKey} off={false} reduced={reduced} />
            </div>
            <span className="pw-bid-unit">TKN</span>
          </div>
        )}
      </div>
    </section>
  );
};

/** Leader name: up to two lines; the longest word sets the step so no word ever breaks. */
const leaderK = (name: string) => {
  const longest = Math.max(...glue(name).split(' ').map(w => w.length));
  return Math.max(0.6, Math.min(1, 7.2 / longest));
};

const LeaderCell: React.FC<{ leader: Team | null; empty: string; burst: number; reduced: boolean }> = ({ leader, empty, burst, reduced }) => (
  <section className="pw-lead pw-cell pw-roll-out" style={{ ['--i' as string]: 2 }}>
    <div className="pw-in">
      <RollSwap k={leader?.id ?? `none-${empty}`} reduced={reduced} delay={reduced ? 0 : 0.2} style={{ position: 'absolute', inset: 0 }}>
        <div className="pw-lead-body">
          {leader ? (
            <>
              <Tick team={leader} />
              <Chip team={leader} className="pw-lead-chip" />
              <div className="pw-lead-name" style={{ ['--k' as string]: leaderK(leader.name) }}>
                {glue(leader.name)}
              </div>
            </>
          ) : (
            <div className="pw-lead-name" data-empty="">
              {empty}
            </div>
          )}
        </div>
      </RollSwap>
      <AnimatePresence>
        {leader && burst >= 3 && (
          <motion.span
            key="burst"
            className="pw-lead-burst"
            style={{ position: 'absolute', right: 'calc(var(--h) * 2)', top: 'calc(var(--h) * 1.4)' }}
            initial={reduced ? { opacity: 0 } : { y: '100%', opacity: 0 }}
            animate={{ y: '0%', opacity: 1, transition: { duration: reduced ? 0.15 : 0.12, ease: SNAP } }}
            exit={{ opacity: 0, transition: { duration: 0.12 } }}
          >
            <Roll text={`×${burst}`} reduced={reduced} />
          </motion.span>
        )}
      </AnimatePresence>
    </div>
  </section>
);

const TimerCell: React.FC<{ endsAt: number | null; paused: boolean; mode: Mode; reduced: boolean }> = ({ endsAt, paused, mode, reduced }) => {
  const left = useCountdown(paused || mode !== 'live' ? null : endsAt);
  const secs = mode === 'live' && left != null ? Math.ceil(left) : mode === 'live' ? null : 0;
  const lit = secs != null && secs <= 5 ? secs : 0;
  const text = secs == null ? '--:--' : `${pad2(Math.floor(secs / 60))}:${pad2(secs % 60)}`;
  return (
    <section className="pw-time pw-cell pw-roll-out" data-hold={paused ? '' : undefined} style={{ ['--i' as string]: 3 }}>
      <div className="pw-in" aria-label={paused ? 'Auction on hold' : `${secs ?? 0} seconds left`}>
        {paused ? (
          <span className="pw-hold">HOLD</span>
        ) : (
          <>
            <div className="pw-dots" aria-hidden="true">
              {[1, 2, 3, 4, 5].map(n => (
                <span key={n} className="pw-dot" data-lit={n <= lit ? '' : undefined} />
              ))}
            </div>
            <span className="pw-clock" data-warn={secs != null && secs <= 10 && mode === 'live' ? '' : undefined}>
              <Roll text={text} reduced={reduced} />
            </span>
          </>
        )}
      </div>
    </section>
  );
};

/* --------------------------------------------------------------------------
   Photo cell
   -------------------------------------------------------------------------- */

const PhotoCell: React.FC<{
  player: Player | null;
  mode: Mode;
  /** Idle caption such as `04 / 16`: lot count only, never the upcoming player. */
  nextLot: string | null;
  reduced: boolean;
  layoutTall: boolean;
}> = ({ player, mode, nextLot, reduced, layoutTall }) => {
  const grey = mode === 'unsold' ? 0.6 : 0;
  const cut = reduced ? { duration: 0.15 } : { duration: 0.24, ease: SNAP };
  const { first, last } = splitName(player?.full_name);
  const k = layoutTall ? nameK(last, 9, 12) : nameK(last, 10, 14);
  const line = (d: number) =>
    reduced
      ? { initial: { opacity: 0 }, animate: { opacity: 1, transition: { duration: 0.15 } } }
      : { initial: { y: '105%' }, animate: { y: '0%', transition: { delay: d, duration: 0.2, ease: SNAP } } };
  return (
    <section className="pw-photo pw-cell" data-pw-anchor="photo">
      <div className="pw-in">
        <AnimatePresence initial={false}>
          {player ? (
            <motion.div
              key={player.id}
              style={{ position: 'absolute', inset: 0 }}
              initial={reduced ? { opacity: 0 } : { y: '100%' }}
              animate={{ y: '0%', opacity: 1, transition: cut }}
              exit={reduced ? { opacity: 0, transition: { duration: 0.15 } } : { y: '-100%', transition: cut }}
            >
              <div className="pw-photo-box">
                {player.photo_url ? (
                  <>
                    <img src={player.photo_url} alt={player.full_name} draggable={false} />
                    <motion.div className="pw-grey" initial={false} animate={{ opacity: grey }} transition={{ duration: reduced ? 0.15 : 0.3 }}>
                      <img src={player.photo_url} alt="" aria-hidden="true" draggable={false} />
                    </motion.div>
                  </>
                ) : (
                  <div className="pw-photo-fallback">{(player.full_name || '?').charAt(0)}</div>
                )}
              </div>
              <div className="pw-photo-fade" />
              <div className="pw-name">
                {player.position && (
                  <div style={{ overflow: 'hidden' }}>
                    <motion.span className="pw-pos" style={{ display: 'inline-block' }} {...line(0.1)}>
                      {posShort(player.position)}
                    </motion.span>
                  </div>
                )}
                {first && (
                  <div style={{ overflow: 'hidden' }}>
                    <motion.div className="pw-first" {...line(0.16)}>
                      {first}
                    </motion.div>
                  </div>
                )}
                <div style={{ overflow: 'hidden', paddingTop: '0.04em', maxWidth: '100%' }}>
                  <motion.div
                    className="pw-sur"
                    style={{ ['--k' as string]: k, color: mode === 'unsold' ? 'var(--muted)' : undefined }}
                    {...line(0.22)}
                  >
                    {last}
                  </motion.div>
                </div>
              </div>
            </motion.div>
          ) : (
            <motion.div
              key="standby"
              className="pw-standby"
              initial={reduced ? { opacity: 0 } : { y: '100%' }}
              animate={{ y: '0%', opacity: 1, transition: cut }}
              exit={reduced ? { opacity: 0, transition: { duration: 0.15 } } : { y: '-100%', transition: cut }}
            >
              <span className="pw-standby-word" aria-hidden="true">
                Standby
              </span>
              {nextLot && (
                <div className="pw-standby-next">
                  <span className="pw-label">Next lot</span>
                  <b>{nextLot}</b>
                </div>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </section>
  );
};

/* --------------------------------------------------------------------------
   Purses
   -------------------------------------------------------------------------- */

const Purses: React.FC<{ live: LiveAuctionState; leaderId: string | null; outbidId: string | null; reduced: boolean }> = ({
  live,
  leaderId,
  outbidId,
  reduced,
}) => {
  const max = live.settings?.max_squad_size ?? 10;
  const budget = live.settings?.token_budget_per_team ?? 1000;
  return (
    <footer className="pw-purses" aria-label="Team purses">
      {live.teams.map((t, i) => {
        const lead = t.id === leaderId;
        return (
          <div key={t.id} className="pw-purse pw-roll-out" data-lead={lead ? '' : undefined} style={{ ['--i' as string]: i }} title={t.name}>
            <div className="pw-in">
              <div className="pw-purse-white" />
              <Tick team={t} />
              <div className="pw-purse-body">
                <Chip team={t} />
                <span className="pw-purse-tok">{fmt(walletLeft(t, budget))}</span>
                <AnimatePresence initial={false} mode="popLayout">
                  {outbidId === t.id ? (
                    <motion.span
                      key="ob"
                      className="pw-purse-ob"
                      initial={reduced ? { opacity: 0 } : { y: '100%', opacity: 0 }}
                      animate={{ y: '0%', opacity: 1, transition: { delay: reduced ? 0 : 0.2, duration: 0.12 } }}
                      exit={{ opacity: 0, transition: { duration: 0.1 } }}
                    >
                      Outbid
                    </motion.span>
                  ) : (
                    <motion.span key="sq" className="pw-purse-sq" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, transition: { duration: 0.08 } }}>
                      {memberCount(t)}/{max}
                    </motion.span>
                  )}
                </AnimatePresence>
              </div>
            </div>
          </div>
        );
      })}
    </footer>
  );
};

/* --------------------------------------------------------------------------
   Stage
   -------------------------------------------------------------------------- */

export const PitWallStage: React.FC<StageProps> = ({ live, activeEvent, reducedMotion: reduced, kiosk }) => {
  useEffect(preloadPitSamples, []); // sale recordings: fetch now, decode once audio unlocks
  const rootRef = useRef<HTMLDivElement>(null);
  const size = useStageSize(rootRef);
  const box = classify(size.width, size.height);
  const v = useView(live, activeEvent);
  const { mode, player, paused } = v;

  // Sold hand-off: cells roll out at 0 (top tower row at 300ms), roll back in at 4000ms.
  const soldId = v.soldEv?.id ?? null;
  const late = useElapsed(300, soldId);
  const over = useElapsed(CEREMONY_MS, soldId);
  const ceremony = Boolean(soldId) && !over;

  const { last: lastBid, chain } = useMemo(
    () => bidChain(live.events, mode === 'live' || mode === 'sold' ? player?.id ?? null : null),
    [live.events, mode, player?.id]
  );
  const bid = lastBid && player && lastBid.player?.id === player.id ? lastBid : null;
  const burst = chain >= 3;
  const tallOn = useUntil(bid && !burst ? bid.at + T.tallHold * 1000 : null);
  const flashOn = useUntil(bid && burst ? bid.at + 400 : null);
  const burstOn = useUntil(bid && burst ? bid.at + 2000 : null);
  const outbidOn = useUntil(bid?.previousTeam ? bid.at + 800 : null);
  const outbidId = outbidOn && bid?.previousTeam && bid.previousTeam.id !== bid.team?.id ? bid.previousTeam.id : null;

  const rows: TowerRow[] = useMemo(() => {
    if (mode === 'idle') {
      return live.sold.slice(0, 5).map(s => ({
        id: `sold-${s.id}`,
        team: s.winning_team ?? (s.winning_team_id ? live.teamsById[s.winning_team_id] ?? null : null),
        title: splitName(s.player?.full_name).last || 'Player',
        amount: s.final_price ?? 0,
      }));
    }
    if (mode === 'unsold') return [];
    const src = mode === 'live' ? live.currentBids : live.bids.filter(b => b.player_id === player?.id);
    return src.map(b => {
      const team = b.team ?? live.teamsById[b.team_id] ?? null;
      return { id: b.id, team, title: team?.name ?? 'Team', amount: b.amount };
    });
  }, [mode, live.sold, live.currentBids, live.bids, live.teamsById, player?.id]);

  const tall = box.layout === 'tall';
  // Previous lot's result under the tower (not while idle: the tower lists the sales; not on short screens).
  const lastLot = mode === 'idle' || box.short || size.height < 640 ? null : lastLotOf(live, player?.id ?? null);
  const count = tall ? (lastLot ? 2 : 3) : box.short ? 4 : 5;
  const rowH = Math.round(
    tall ? Math.max(30, Math.min(size.height * 0.048, size.width * 0.1)) : Math.max(box.short ? 28 : 30, size.height * 0.059)
  );

  const total = live.auctionPlayers.length;
  // Surprise: idle shows only how far through the pool we are, never who is next.
  const remaining = live.upcoming.filter(a => a.player_id !== player?.id).length;
  const nextLot = remaining > 0 && total > 0 ? `${pad2(total - remaining + 1)} / ${pad2(total)}` : null;
  const status = live.auction?.status;
  const hasBids = rows.length > 0 && mode !== 'idle';
  const leaderId = mode === 'live' || mode === 'sold' ? v.leader?.id ?? null : null;

  const header = kiosk ? null : (
    <header className="pw-head pw-cell pw-roll-out" style={{ ['--i' as string]: 0 }}>
      <div className="pw-in">
        <span className="pw-wordmark">{tall && (box.tight || size.width < 500) ? 'T' : 'Tourney'}</span>
        <span className="pw-live pw-label" style={{ color: 'var(--ink)' }}>
          <i
            className="pw-live-dot"
            data-on={status === 'active' && !paused && !reduced ? '' : undefined}
            data-off={status !== 'active' || paused ? '' : undefined}
          />
          {paused ? 'Paused' : status === 'active' ? 'Live' : status === 'completed' ? 'Closed' : 'Off air'}
        </span>
        <span className="pw-head-sp" />
        {v.ap && mode !== 'idle' && (
          <span className="pw-head-item pw-head-lot">
            <span className="pw-label">Lot</span>
            <b className="pw-mono">
              {pad2(lotNumberOf(live, v.ap.player_id) ?? 0)}/{pad2(total)}
            </b>
          </span>
        )}
      </div>
    </header>
  );

  return (
    <div ref={rootRef} className="h-full w-full" style={{ position: 'relative', overflow: 'hidden' }}>
      <div
        className="pw-stage"
        data-layout={box.layout}
        data-short={box.short ? '' : undefined}
        data-tight={box.tight ? '' : undefined}
        data-last={lastLot ? '' : undefined}
        data-kiosk={kiosk ? '' : undefined}
        data-mode={mode}
        data-ceremony={ceremony ? '' : undefined}
        data-ceremony-late={ceremony && late ? '' : undefined}
        data-reduced={reduced ? '' : undefined}
        style={{
          ['--h' as string]: `${size.height / 100}px`,
          ['--w' as string]: `${size.width / 100}px`,
          ['--row-px' as string]: `${rowH}px`,
        }}
      >
        {header}

        <section className="pw-tower" aria-label={mode === 'idle' ? 'Latest sales' : 'Latest bids'}>
          <div className="pw-tower-head">
            <span className="pw-label">{mode === 'idle' ? 'Sold' : 'Bids'}</span>
          </div>
          <div className="pw-tower-rows">
            <TowerRows
              rows={rows}
              count={count}
              rowH={rowH}
              tallId={tallOn && bid ? bid.bid.id : null}
              flashId={flashOn && bid ? bid.bid.id : null}
              leadTop={mode === 'live' || mode === 'sold'}
              reduced={reduced}
            />
            {mode === 'idle' && rows.length === 0 && <div className="pw-tower-empty">No sales yet</div>}
          </div>
          {lastLot && <LastLotRow lot={lastLot} rowH={rowH} reduced={reduced} />}
        </section>

        <PhotoCell player={mode === 'idle' ? null : player} mode={mode} nextLot={nextLot} reduced={reduced} layoutTall={tall} />

        <div className="pw-tele">
          <BidCell mode={mode} value={v.value} hasBids={hasBids} flashKey={bid?.id ?? null} reduced={reduced} />
          <LeaderCell
            leader={mode === 'live' || mode === 'sold' ? v.leader : null}
            empty={mode === 'unsold' ? 'No bids' : 'No bids yet'}
            burst={burstOn ? chain : 0}
            reduced={reduced}
          />
          <TimerCell endsAt={live.timerEndsAt} paused={paused} mode={mode} reduced={reduced} />
        </div>

        {!box.short && <Purses live={live} leaderId={leaderId} outbidId={outbidId} reduced={reduced} />}
      </div>
    </div>
  );
};

export default PitWallStage;

