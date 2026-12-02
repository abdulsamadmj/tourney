import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, useAnimate } from 'motion/react';
import type { AuctionEvent, BidEvent, LiveAuctionState, StageProps } from '../types';
import type { Player, Team } from '@/types/database.types';
import { memberCount, useCountdown, walletLeft } from '../../live';
import {
  Beam,
  Crest,
  EASE_OUT,
  EASE_SNAP,
  FitLine,
  T,
  alpha,
  fillOf,
  fmt,
  pad2,
  posShort,
  shortName,
  splitName,
  useElapsed,
  useFlLayout,
  useUntil,
  type FlLayout,
} from './shared';

/* --------------------------------------------------------------------------
   Event helpers
   -------------------------------------------------------------------------- */

/** Latest bid event on the player and the length of its rapid chain (gaps < 2000ms). */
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
  const soldEv = activeEvent?.type === 'sold' ? activeEvent : null;
  const unsoldEv = activeEvent?.type === 'unsold' ? activeEvent : null;
  // Hold the sold player under the blackout for its first 300ms (no flash of the next state).
  const soldHoldOver = useElapsed(300, soldEv?.id ?? null);
  let mode: Mode;
  let player: Player | null;
  if (unsoldEv) {
    mode = 'unsold';
    player = unsoldEv.player;
  } else if (soldEv && !soldHoldOver) {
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
  const leaderRaw: Team | null = mode === 'sold' ? soldEv!.team : mode === 'live' ? live.currentBidderTeam : null;
  const leader = leaderRaw ? live.teamsById[leaderRaw.id] ?? leaderRaw : null;
  return {
    mode,
    player,
    lot: ap?.order_index ?? null,
    total: live.auctionPlayers.length,
    value,
    leader,
    paused: live.auction?.status === 'paused',
    hasBids: mode === 'live' ? live.currentBids.length > 0 || Boolean(live.currentBidderTeam) : mode === 'sold',
  };
}

/* --------------------------------------------------------------------------
   Clock tiers (timeouts, not per-frame renders of the whole Stage)
   -------------------------------------------------------------------------- */

type Tier = 'off' | 'ok' | 'warn' | 'crit' | 'hold';

function useTier(endsAt: number | null, paused: boolean): Tier {
  const calc = (): Tier => {
    if (paused) return 'hold';
    if (endsAt == null) return 'off';
    const left = (endsAt - Date.now()) / 1000;
    if (left <= 0) return 'crit';
    return left <= 5 ? 'crit' : left <= 10 ? 'warn' : 'ok';
  };
  const [tier, setTier] = useState<Tier>(calc);
  useEffect(() => {
    setTier(calc());
    if (paused || endsAt == null) return;
    const now = Date.now();
    const ts = [endsAt - 10000, endsAt - 5000]
      .filter(t => t > now)
      .map(t => window.setTimeout(() => setTier(calc()), t - now + 10));
    return () => ts.forEach(t => window.clearTimeout(t));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [endsAt, paused]);
  return tier;
}

/** Mono numerals, top-right. Last 10s in --bad; last 5s a step-scale each second. */
const Clock: React.FC<{ endsAt: number | null; paused: boolean; reduced: boolean }> = ({ endsAt, paused, reduced }) => {
  const left = useCountdown(paused ? null : endsAt);
  const secs = left == null ? null : Math.ceil(left);
  const [scope, animate] = useAnimate();
  const crit = !paused && secs != null && secs <= 5;
  useEffect(() => {
    if (reduced || !crit || !scope.current) return;
    animate(scope.current, { scale: [1.06, 1] }, { duration: 0.32, ease: 'easeOut' });
  }, [secs, crit, reduced, animate, scope]);
  return (
    <div className="fl-clock" ref={scope} aria-label={paused ? 'Auction paused' : `${secs ?? 0} seconds left`}>
      {paused ? <span className="fl-clock-paused">Paused</span> : <span>00:{secs == null ? '00' : pad2(secs)}</span>}
    </div>
  );
};

/**
 * The chalk line: drains right to left with the clock (rAF, written straight to the DOM),
 * refills left to right in 300ms when a bid resets the clock; frozen while paused.
 */
const ChalkTimer: React.FC<{ endsAt: number | null; total: number; paused: boolean; reduced: boolean; empty?: boolean }> = ({
  endsAt,
  total,
  paused,
  reduced,
  empty,
}) => {
  const ref = useRef<HTMLDivElement>(null);
  const shown = useRef(1);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (empty || endsAt == null || total <= 0) {
      shown.current = empty ? 0 : 1;
      el.style.transform = `scaleX(${shown.current})`;
      return;
    }
    if (paused) return;
    let raf = 0;
    let tween: { from: number; start: number } | null = null;
    const tick = () => {
      const target = Math.max(0, Math.min(1, (endsAt - Date.now()) / 1000 / total));
      let v = target;
      if (!reduced && !tween && target > shown.current + 0.02) tween = { from: shown.current, start: performance.now() };
      if (tween) {
        const p = Math.min(1, (performance.now() - tween.start) / 300);
        const e = 1 - Math.pow(1 - p, 3);
        v = tween.from + (target - tween.from) * e;
        if (p >= 1) tween = null;
      }
      shown.current = v;
      el.style.transform = `scaleX(${v.toFixed(4)})`;
      if (target > 0 || tween) raf = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(raf);
  }, [endsAt, total, paused, reduced, empty]);
  return (
    <div className="fl-chalk-timer" aria-hidden="true">
      <div ref={ref} className="fl-chalk-fill" />
    </div>
  );
};

/* --------------------------------------------------------------------------
   Beams: four flat light polygons from the top edge. One takes the leader's colour.
   -------------------------------------------------------------------------- */

/** x (% of the beam field), base width (% of field), resting angle (deg), sway seconds. */
/** Positive angles lean the foot of a beam left. Spaced so the feet never cross or clip on the column edge. */
const BEAMS = [
  { x: 17, w: 28, rot: -3, sway: 17 },
  { x: 41, w: 20, rot: -1, sway: 22 },
  { x: 64, w: 20, rot: 0.5, sway: 14 },
  { x: 88, w: 24, rot: -4, sway: 19 },
];
/** Portrait: the face is centred, so the light falls down both sides of the frame. */
const BEAMS_PHONE = [
  { x: 7, w: 22, rot: 3, sway: 17 },
  { x: 22, w: 12, rot: 1, sway: 22 },
  { x: 78, w: 12, rot: -1, sway: 14 },
  { x: 93, w: 22, rot: -3, sway: 19 },
];
/** The beam that turns the leader's colour (falls left of the face, over the name and bid). */
const TEAM_BEAM = 0;

type Lights = 'on' | 'low' | 'off';

const Beams: React.FC<{ lights: Lights; teamLights: Lights; leader: Team | null; reduced: boolean; portrait?: boolean }> = ({
  lights,
  teamLights,
  leader,
  reduced,
  portrait,
}) => (
  <div className="fl-beams" aria-hidden="true" data-still={reduced ? '' : undefined}>
    {(portrait ? BEAMS_PHONE : BEAMS).map((b, i) => {
      const isTeam = i === TEAM_BEAM;
      const team = isTeam && leader ? alpha(fillOf(leader), 0.22) : undefined;
      return (
        <span
          key={i}
          className="fl-beam-pivot"
          data-lights={isTeam ? teamLights : lights}
          style={{
            left: `${b.x}%`,
            width: `${b.w}%`,
            ['--fl-rot' as string]: `${b.rot}deg`,
            ['--fl-sway' as string]: `${b.sway}s`,
            ['--fl-sway-delay' as string]: `${-i * 4.3}s`,
          }}
        >
          <Beam color={team} />
        </span>
      );
    })}
  </div>
);

/* --------------------------------------------------------------------------
   Photo (full colour, light contrast, fades into the ground left and bottom)
   -------------------------------------------------------------------------- */

const Photo: React.FC<{ player: Player; reduced: boolean; unsold: boolean }> = ({ player, reduced, unsold }) => (
  <div className="fl-photo-layer">
    <AnimatePresence initial={false}>
      <motion.div
        key={player.id}
        className="fl-photo"
        data-fl-photo=""
        initial={reduced ? { opacity: 0 } : { opacity: 0, scale: 1.06 }}
        animate={{ opacity: 1, scale: 1, transition: reduced ? { duration: 0.15 } : { duration: 0.7, ease: EASE_OUT, opacity: { duration: 0.5 } } }}
        exit={{ opacity: 0, transition: { duration: reduced ? 0.15 : 0.25 } }}
      >
        {player.photo_url ? (
          <>
            <img className="fl-photo-img" src={player.photo_url} alt={player.full_name} draggable={false} />
            <motion.img
              className="fl-photo-img fl-photo-grey"
              src={player.photo_url}
              alt=""
              aria-hidden="true"
              draggable={false}
              initial={false}
              animate={{ opacity: unsold ? 1 : 0 }}
              transition={{ duration: reduced ? 0.15 : 0.3 }}
              style={{ opacity: 0 }}
            />
          </>
        ) : (
          <div className="fl-photo-none">{(player.full_name || '?').charAt(0)}</div>
        )}
        <span className="fl-photo-fade" />
        <motion.span
          className="fl-photo-dim"
          initial={false}
          animate={{ opacity: unsold ? 0.55 : 0 }}
          transition={{ duration: reduced ? 0.15 : 0.3 }}
        />
      </motion.div>
    </AnimatePresence>
  </div>
);

/* --------------------------------------------------------------------------
   Name, bid, leader
   -------------------------------------------------------------------------- */

const NameBlock: React.FC<{ player: Player; reduced: boolean; dim: boolean; layout: FlLayout }> = ({ player, reduced, dim, layout }) => {
  const { first, last } = splitName(player.full_name);
  const rise = (delay: number) =>
    reduced
      ? { initial: { opacity: 0 }, animate: { opacity: 1, transition: { duration: 0.15 } } }
      : { initial: { opacity: 0, y: '0.35em' }, animate: { opacity: 1, y: '0em', transition: { delay, duration: 0.36, ease: EASE_SNAP } } };
  const pos = posShort(player.position);
  return (
    <div className="fl-name" data-dim={dim ? '' : undefined} key={player.id}>
      {pos && layout !== 'phone' && (
        <motion.div className="fl-label fl-pos" {...rise(0.2)}>
          {pos}
        </motion.div>
      )}
      {first && (
        <motion.div className="fl-first" {...rise(0.25)}>
          {first}
        </motion.div>
      )}
      <motion.div className="fl-sur" {...rise(0.38)}>
        <FitLine min={0.6} fitKey={last}>
          {last}
        </FitLine>
      </motion.div>
    </div>
  );
};

/** The hero number. New value rises 24px at 1.08 → 1; a white copy fades out over 300ms (white → accent). */
const BidValue: React.FC<{ value: number; reduced: boolean; burst: boolean; unsold: boolean }> = ({ value, reduced, burst, unsold }) => {
  const delay = reduced || burst ? 0 : T.value;
  return (
    <span className="fl-bid-stack">
      <AnimatePresence initial={false}>
        {unsold ? (
          <motion.span
            key="unsold"
            className="fl-bid fl-bid--unsold"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1, transition: { delay: reduced ? 0 : 0.2, duration: reduced ? 0.15 : 0.24 } }}
            exit={{ opacity: 0, transition: { duration: 0.1 } }}
          >
            Unsold
          </motion.span>
        ) : (
          <motion.span
            key={value}
            className="fl-bid"
            initial={reduced ? { opacity: 0 } : { opacity: 0, y: 24, scale: 1.08 }}
            animate={{ opacity: 1, y: 0, scale: 1, transition: reduced ? { duration: 0.15 } : { delay, duration: 0.24, ease: EASE_SNAP } }}
            exit={reduced ? { opacity: 0, transition: { duration: 0.1 } } : { opacity: 0, y: 16, transition: { duration: 0.08 } }}
          >
            <span className="fl-bid-num">{fmt(value)}</span>
            {!reduced && (
              <motion.span
                className="fl-bid-num fl-bid-white"
                aria-hidden="true"
                initial={{ opacity: 1 }}
                animate={{ opacity: 0, transition: { delay: delay + 0.05, duration: 0.3, ease: 'linear' } }}
              >
                {fmt(value)}
              </motion.span>
            )}
            <span className="fl-bid-unit">TKN</span>
          </motion.span>
        )}
      </AnimatePresence>
    </span>
  );
};

const Leader: React.FC<{ leader: Team | null; reduced: boolean; burst: boolean; burstN: number; empty: string | null }> = ({
  leader,
  reduced,
  burst,
  burstN,
  empty,
}) => {
  const delay = reduced || burst ? 0 : T.leader;
  return (
    <div className="fl-leader-slot">
      <AnimatePresence initial={false}>
        <motion.div
          key={leader?.id ?? `none-${empty}`}
          className="fl-leader"
          initial={reduced ? { opacity: 0 } : { opacity: 0, y: '0.6em' }}
          animate={{ opacity: 1, y: '0em', transition: reduced ? { duration: 0.15 } : { delay, duration: 0.2, ease: EASE_SNAP } }}
          exit={reduced ? { opacity: 0, transition: { duration: 0.1 } } : { opacity: 0, y: '0.5em', transition: { delay: delay * 0.6, duration: 0.16 } }}
        >
          {leader ? (
            <>
              <Crest team={leader} className="fl-leader-crest" />
              <span className="fl-leader-name">
                <FitLine min={0.62} fitKey={`${leader.id}:${burstN >= 3}`}>
                  {leader.name}
                </FitLine>
              </span>
              <AnimatePresence>
                {burstN >= 3 && (
                  <motion.span
                    key="burst"
                    className="fl-burst"
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1, transition: { duration: 0.1 } }}
                    exit={{ opacity: 0, transition: { duration: 0.2 } }}
                  >
                    ×{burstN}
                  </motion.span>
                )}
              </AnimatePresence>
            </>
          ) : empty ? (
            <span className="fl-leader-empty">{empty}</span>
          ) : null}
        </motion.div>
      </AnimatePresence>
    </div>
  );
};

/* --------------------------------------------------------------------------
   Stream (latest bids, or latest sales while idle)
   -------------------------------------------------------------------------- */

interface Row {
  id: string;
  team: Team | null;
  /** Team name (bids) or player surname (sales). */
  title: string;
  amount: number;
  sale?: boolean;
}

const OPACITY = [1, 0.8, 0.65, 0.5, 0.4];

const Stream: React.FC<{ rows: Row[]; count: number; reduced: boolean; delay: number }> = ({ rows, count, reduced, delay }) => (
  <div className="fl-rows" style={{ ['--fl-rows' as string]: count }}>
    <AnimatePresence initial={false}>
      {rows.slice(0, count).map((r, i) => (
        <motion.div
          key={r.id}
          className="fl-row"
          data-top={i === 0 && !r.sale ? '' : undefined}
          style={{ ['--fl-row-c' as string]: r.team ? fillOf(r.team) : 'var(--line)' }}
          initial={reduced ? { opacity: 0, y: `${i * 100}%` } : { opacity: 0, y: `${i * 100}%` }}
          animate={{
            opacity: OPACITY[i] ?? 0.4,
            y: `${i * 100}%`,
            transition: reduced ? { duration: 0.15 } : { delay, duration: 0.18, ease: EASE_SNAP },
          }}
          // The row pushed off the bottom slides one slot further while it fades, so it never sits under its replacement.
          exit={reduced ? { opacity: 0, transition: { duration: 0.15 } } : { opacity: 0, y: `${count * 100}%`, transition: { duration: 0.16, delay, ease: EASE_SNAP } }}
        >
          {r.sale ? (
            <>
              <span className="fl-row-title">
                <FitLine min={0.7} fitKey={r.title}>
                  {r.title}
                </FitLine>
              </span>
              <span className="fl-row-team">
                <Crest team={r.team} className="fl-row-crest" />
              </span>
              <span className="fl-row-amt">{fmt(r.amount)}</span>
            </>
          ) : (
            <>
              <Crest team={r.team} className="fl-row-crest" />
              <span className="fl-row-title">
                <FitLine min={0.7} fitKey={r.title}>
                  {r.title}
                </FitLine>
              </span>
              <span className="fl-row-amt">{fmt(r.amount)}</span>
            </>
          )}
        </motion.div>
      ))}
    </AnimatePresence>
  </div>
);

/* --------------------------------------------------------------------------
   Purses
   -------------------------------------------------------------------------- */

const Purses: React.FC<{ live: LiveAuctionState; leaderId: string | null; outbidId: string | null; reduced: boolean; swipe: boolean }> = ({
  live,
  leaderId,
  outbidId,
  reduced,
  swipe,
}) => {
  const max = live.settings?.max_squad_size ?? 10;
  const budget = live.settings?.token_budget_per_team ?? 1000;
  return (
    <footer className="fl-purses" data-swipe={swipe ? '' : undefined}>
      {live.teams.map(t => (
        <div
          key={t.id}
          className="fl-purse"
          data-lead={t.id === leaderId ? '' : undefined}
          style={{ ['--fl-purse-c' as string]: fillOf(t) }}
          aria-label={`${t.name}: ${walletLeft(t, budget)} tokens left, ${memberCount(t)} of ${max} players`}
        >
          <Crest team={t} className="fl-purse-crest" />
          <span className="fl-purse-tokens">{fmt(walletLeft(t, budget))}</span>
          <span className="fl-purse-squad">
            {memberCount(t)}/{max}
          </span>
          <AnimatePresence>
            {outbidId === t.id && (
              <motion.span
                key="ob"
                className="fl-label fl-outbid"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1, transition: { delay: reduced ? 0 : T.leader, duration: 0.1 } }}
                exit={{ opacity: 0, transition: { duration: 0.12 } }}
              >
                Outbid
              </motion.span>
            )}
          </AnimatePresence>
        </div>
      ))}
    </footer>
  );
};

/* --------------------------------------------------------------------------
   Idle field: chalk centre circle, next up at L2
   -------------------------------------------------------------------------- */

const IdleField: React.FC<{ next: Player | null; done: boolean; reduced: boolean }> = ({ next, done, reduced }) => (
  <motion.div
    className="fl-idle"
    initial={{ opacity: 0 }}
    animate={{ opacity: 1, transition: { duration: reduced ? 0.15 : 0.5 } }}
  >
    <svg className="fl-circle" viewBox="0 0 200 200" aria-hidden="true">
      <circle cx="100" cy="100" r="97" />
      <circle cx="100" cy="100" r="2.6" className="fl-spot" />
    </svg>
    <div className="fl-idle-text">
      {next ? (
        <>
          <div className="fl-label">Next up</div>
          <div className="fl-idle-name">
            <FitLine min={0.6} fitKey={next.id}>
              {shortName(next.full_name)}
            </FitLine>
          </div>
        </>
      ) : (
        <div className="fl-idle-name">{done ? 'Full time' : 'Stand by'}</div>
      )}
    </div>
  </motion.div>
);

/* --------------------------------------------------------------------------
   Stage
   -------------------------------------------------------------------------- */

export const FloodlitStage: React.FC<StageProps> = ({ live, activeEvent, reducedMotion: reduced, kiosk }) => {
  const fl = useFlLayout();
  const { layout } = fl;
  const v = useView(live, activeEvent);
  const { mode, player, paused } = v;
  const tier = useTier(mode === 'live' ? live.timerEndsAt : null, paused);

  const { last: lastBid, chain } = useMemo(() => bidChain(live.events, mode === 'live' ? player?.id ?? null : null), [live.events, mode, player?.id]);
  const bidForPlayer = lastBid && player && lastBid.player?.id === player.id ? lastBid : null;
  const burstOn = useUntil(bidForPlayer && chain >= 3 ? bidForPlayer.at + 2000 : null) && chain >= 3;
  const lightsCut = useUntil(bidForPlayer ? bidForPlayer.at + T.beamsUp * 1000 : null);
  const outbidOn = useUntil(bidForPlayer?.previousTeam ? bidForPlayer.at + T.leader * 1000 + 600 : null);
  const outbidId =
    outbidOn && bidForPlayer?.previousTeam && bidForPlayer.previousTeam.id !== bidForPlayer.team?.id ? bidForPlayer.previousTeam.id : null;
  const burstMotion = chain >= 3 && Boolean(bidForPlayer) && Date.now() - (bidForPlayer?.at ?? 0) < 2000;

  // Nominate walkout: beams down while the photo fades up, then back on.
  const nomEv = useMemo(() => {
    for (let i = live.events.length - 1; i >= 0; i--) if (live.events[i].type === 'nominated') return live.events[i];
    return null;
  }, [live.events]);
  const walkout = useUntil(nomEv && player && nomEv.type === 'nominated' && nomEv.player.id === player.id ? nomEv.at + 700 : null);

  const lights: Lights =
    mode === 'unsold' || mode === 'sold' || lightsCut || walkout ? 'off' : paused || tier === 'crit' ? 'low' : 'on';
  const teamLights: Lights = mode === 'unsold' || mode === 'sold' || lightsCut || walkout ? 'off' : paused ? 'low' : 'on';

  const next = useMemo(() => (live.upcoming.find(a => a.player_id !== player?.id) ?? null)?.player ?? null, [live.upcoming, player?.id]);

  const rows: Row[] = useMemo(() => {
    if (mode === 'idle') {
      return live.sold.slice(0, 5).map(s => {
        const team = s.winning_team ?? (s.winning_team_id ? live.teamsById[s.winning_team_id] : null) ?? null;
        return { id: `sale-${s.id}`, team, title: splitName(s.player?.full_name).last || 'Player', amount: s.final_price ?? 0, sale: true };
      });
    }
    if (mode !== 'live') return [];
    return live.currentBids.map(b => {
      const team = b.team ?? live.teamsById[b.team_id] ?? null;
      return { id: b.id, team, title: team?.name ?? 'Team', amount: b.amount };
    });
  }, [mode, live.sold, live.currentBids, live.teamsById]);

  const status = live.auction?.status;
  const lotText = v.lot != null ? `Lot ${pad2(v.lot)}/${pad2(v.total)}` : null;
  const leaderId = mode === 'live' ? v.leader?.id ?? null : null;
  const total = live.auction?.timer_seconds ?? 30;
  const showClock = mode === 'live';
  const zeroBid = mode === 'live' && !v.hasBids;
  const streamDelay = reduced || burstMotion ? 0 : T.stream;

  const header = (
    <header className="fl-head">
      {!kiosk && (
        <div className="fl-head-left">
          {layout !== 'phone' && <span className="fl-wordmark">TinkerFootball</span>}
          {!(paused && showClock) && (
            <span className="fl-label fl-live" data-on={status === 'active' && !paused ? '' : undefined}>
              <i />
              {paused ? 'Paused' : status === 'active' ? 'Live' : status === 'completed' ? 'Full time' : 'Off air'}
            </span>
          )}
        </div>
      )}
      {lotText && fl.lot && <span className="fl-label fl-lot">{lotText}</span>}
      {showClock && <Clock endsAt={live.timerEndsAt} paused={paused} reduced={reduced} />}
    </header>
  );

  const heroRow = mode !== 'idle' && (
    <div className="fl-hero-row">
      <div className="fl-bid-block">
        {zeroBid && <div className="fl-label fl-bid-label">Opening bid</div>}
        <BidValue value={v.value} reduced={reduced} burst={burstMotion} unsold={mode === 'unsold'} />
      </div>
      {mode !== 'unsold' && (
        <Leader leader={v.leader} reduced={reduced} burst={burstMotion} burstN={burstOn ? chain : 0} empty={zeroBid ? 'No bids yet' : null} />
      )}
    </div>
  );

  const chalk = mode !== 'idle' && (
    <ChalkTimer endsAt={mode === 'live' ? live.timerEndsAt : null} total={total} paused={paused} reduced={reduced} empty={mode !== 'live'} />
  );

  const nameBlock = player && (mode === 'live' || mode === 'unsold' || mode === 'sold') && (
    <NameBlock player={player} reduced={reduced} dim={mode === 'unsold'} layout={layout} />
  );

  const streamCol = (count: number) => (
    <section className="fl-col" data-fl-zone="flash">
      {layout !== 'phone' && (
        <div className="fl-col-head">
          <span className="fl-label">{mode === 'idle' ? 'Latest sales' : 'Latest bids'}</span>
        </div>
      )}
      <Stream rows={rows} count={count} reduced={reduced} delay={streamDelay} />
      {fl.next && mode !== 'idle' && next && (
        <div className="fl-next">
          <span className="fl-next-k">Next up</span> <b>{shortName(next.full_name)}</b>
        </div>
      )}
    </section>
  );

  const common = {
    className: 'fl-stage',
    'data-layout': layout,
    'data-size': fl.size,
    'data-purses': fl.purses ? '' : undefined,
    'data-kiosk': kiosk ? '' : undefined,
    'data-tier': tier,
    'data-mode': mode,
    'data-paused': paused ? '' : undefined,
  };

  const heroPlayer = mode === 'idle' ? null : player;
  const done = status === 'completed' || (live.auctionPlayers.length > 0 && live.upcoming.length === 0);

  /* ----------------------------- phone ----------------------------- */
  if (layout === 'phone') {
    return (
      <div {...common}>
        <Beams lights={lights} teamLights={teamLights} leader={v.leader} reduced={reduced} portrait />
        {header}
        <section className="fl-p-photo">
          {heroPlayer ? <Photo player={heroPlayer} reduced={reduced} unsold={mode === 'unsold'} /> : <IdleField next={next} done={done} reduced={reduced} />}
          {nameBlock}
        </section>
        {heroRow || <div />}
        {chalk || <div />}
        {fl.rows > 0 ? streamCol(fl.rows) : <div />}
        {fl.purses ? <Purses live={live} leaderId={leaderId} outbidId={outbidId} reduced={reduced} swipe={false} /> : <div />}
        <span className="fl-dark" aria-hidden="true" />
      </div>
    );
  }

  /* ------------------------ desk and short landscape ------------------------ */
  const short = layout === 'short';
  return (
    <div {...common}>
      {heroPlayer && <Photo player={heroPlayer} reduced={reduced} unsold={mode === 'unsold'} />}
      <Beams lights={lights} teamLights={teamLights} leader={v.leader} reduced={reduced} />
      <span className="fl-dark" aria-hidden="true" />
      {header}
      <main className="fl-main">
        {!short && streamCol(fl.rows)}
        <section className="fl-hero">
          {mode === 'idle' && <IdleField next={next} done={done} reduced={reduced} />}
          {nameBlock}
          {heroRow}
          {chalk}
        </section>
      </main>
      {fl.purses && <Purses live={live} leaderId={leaderId} outbidId={outbidId} reduced={reduced} swipe={false} />}
    </div>
  );
};

export default FloodlitStage;
