import React, { useEffect, useRef, useState } from 'react';
import { LayoutGroup, motion } from 'motion/react';
import type { AuctionEvent, BidEvent, LiveAuctionState, StageProps } from '../types';
import type { AuctionPlayer, Bid, Player, Team } from '@/types/database.types';
import { atLeast, lastLotOf, lotNumberOf, memberCount, useCountdown, useStageSize, walletLeft, type LastLot } from '../../live';
import {
  ANCHOR,
  Crest,
  EASE,
  PhotoImg,
  type TkMode,
  f,
  fillOf,
  fmt,
  modeFor,
  nameLines,
  pad2,
  posShort,
  surname,
  useElapsed,
  useFitWidth,
} from './shared';
import { preloadTinkerSamples } from './sfx';
import { stageClearTimeout, stageNow, stageTimeout } from '../../live/stageClock';

/* ==========================================================================
   TINKER v2 stage: one sheet, three islands (bid, player, purses).
   Spec: docs/design/TINKER_V2.md sections 4, 5, 8.
   ========================================================================== */

/** Latest bid event on this player, if it landed in the last `ms`. */
function recentBid(events: AuctionEvent[], playerId: string | null, ms: number): BidEvent | null {
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    if (e.type === 'bid') {
      if (playerId && e.player && e.player.id !== playerId) return null;
      return stageNow() - e.at < ms ? e : null;
    }
    if (e.type === 'nominated' || e.type === 'sold' || e.type === 'unsold') return null;
  }
  return null;
}

/** Re-render once when `until` (epoch ms) passes. */
function useUntil(until: number | null) {
  const [, bump] = useState(0);
  useEffect(() => {
    if (until == null) return;
    const ms = until - stageNow();
    if (ms <= 0) return;
    const t = stageTimeout(() => bump(x => x + 1), ms + 16);
    return () => stageClearTimeout(t);
  }, [until]);
}

type View =
  | { kind: 'idle' }
  | {
      kind: 'lot';
      player: Player;
      ap: AuctionPlayer | null;
      value: number;
      leader: Team | null;
      before: Bid[];
      unsold: boolean;
      hidePhoto: boolean;
    };

function useView(live: LiveAuctionState, activeEvent: AuctionEvent | null): View {
  const soldEv = activeEvent?.type === 'sold' ? activeEvent : null;
  const unsoldEv = activeEvent?.type === 'unsold' ? activeEvent : null;
  // Keep the sold lot on stage for a beat so the ceremony can lift the photo off it.
  const soldHoldOver = useElapsed(450, soldEv?.id ?? null);

  const byPlayer = (p: Player) => live.bids.filter(b => b.player_id === p.id);
  const apOf = (p: Player) => live.auctionPlayers.find(a => a.player_id === p.id) ?? null;
  const full = (t: Team | null | undefined) => (t ? live.teamsById[t.id] ?? t : null);

  if (unsoldEv) {
    const p = unsoldEv.player;
    return { kind: 'lot', player: p, ap: apOf(p), value: 0, leader: null, before: byPlayer(p).slice(0, 3), unsold: true, hidePhoto: false };
  }
  if (soldEv && !soldHoldOver) {
    const p = soldEv.player;
    return {
      kind: 'lot',
      player: p,
      ap: apOf(p),
      value: soldEv.price,
      leader: full(soldEv.team),
      before: byPlayer(p).slice(1, 4),
      unsold: false,
      hidePhoto: true,
    };
  }
  const p = live.currentPlayer;
  if (!p) return { kind: 'idle' };
  const ap = live.currentAuctionPlayer ?? apOf(p);
  const bids = live.currentBids.length ? live.currentBids : byPlayer(p);
  const leader = full(live.currentBidderTeam);
  const hasBids = Boolean(leader) && (bids.length > 0 || (live.auction?.bid_count ?? 0) > 0);
  const value = hasBids
    ? live.auction?.current_bid ?? bids[0]?.amount ?? 0
    : ap?.starting_bid ?? live.settings?.min_starting_bid ?? 0;
  return {
    kind: 'lot',
    player: p,
    ap,
    value,
    leader: hasBids ? leader : null,
    before: bids.slice(1, 4),
    unsold: false,
    hidePhoto: Boolean(soldEv),
  };
}

/* --------------------------------------------------------------------------
   Header: wordmark (type only) and the timer with its drain line
   -------------------------------------------------------------------------- */

const Wordmark: React.FC = () => (
  <div className="tk-wordmark" aria-label="TinkerSpace by TinkerHub">
    <span className="tk-wm-a">TinkerSpace</span>
    <span className="tk-wm-b">by TinkerHub</span>
  </div>
);

const Timer: React.FC<{
  endsAt: number | null;
  total: number;
  paused: boolean;
  reduced: boolean;
}> = ({ endsAt, total, paused, reduced }) => {
  const left = useCountdown(paused ? null : endsAt);
  const lastFrac = useRef(1);
  const secs = left == null ? null : Math.ceil(left);
  if (left != null && total > 0) lastFrac.current = Math.max(0, Math.min(1, left / total));
  const tier = paused ? 'paused' : secs == null ? 'off' : secs <= 5 ? 'crit' : secs <= 10 ? 'warn' : 'ok';
  const text = secs == null ? '0:00' : `${Math.floor(secs / 60)}:${pad2(secs % 60)}`;
  return (
    <div className="tk-timer" data-tier={tier} aria-label={paused ? 'paused' : `${secs ?? 0} seconds left`}>
      {tier !== 'paused' && tier !== 'off' && <span className="tk-live-dot" aria-hidden="true" />}
      <div className="tk-timer-col">
        {paused ? (
          <span className="tk-timer-paused">paused</span>
        ) : (
          <motion.span
            key={tier === 'crit' && !reduced ? secs : 'still'}
            className="tk-timer-digits"
            initial={tier === 'crit' && !reduced ? { scale: 1.06 } : false}
            animate={{ scale: 1 }}
            transition={{ duration: f(1) }}
          >
            {text.split(':')[0]}
            <span className="tk-colon">:</span>
            {text.split(':')[1]}
          </motion.span>
        )}
        <span className="tk-drain" style={{ transform: `scaleX(${left == null && !paused ? 0 : lastFrac.current})` }} />
      </div>
    </div>
  );
};

/* --------------------------------------------------------------------------
   Bid island: label, number (with the one yellow swipe), leader
   -------------------------------------------------------------------------- */

const Amount: React.FC<{ value: number | null; swipe: boolean; reduced: boolean }> = ({ value, swipe, reduced }) => {
  const text = value == null ? '–' : fmt(value);
  return (
    <div className="tk-amount" {...{ [ANCHOR.amount]: '' }} data-digits={text.length} data-empty={value == null ? '' : undefined}>
      <span className="tk-num">
        {swipe && (
          <motion.span
            key={text}
            className="tk-swipe"
            initial={reduced ? false : { scaleX: 0 }}
            animate={{ scaleX: 1 }}
            transition={{ duration: f(3), ease: EASE }}
          />
        )}
        {value == null ? <span className="tk-dash" role="img" aria-label="no sale" /> : text}
      </span>
    </div>
  );
};

const BeforeRows: React.FC<{ bids: Bid[]; teamsById: Record<string, Team>; rows: number }> = ({ bids, teamsById, rows }) => (
  <div className="tk-before">
    <span className="tk-label">before that</span>
    <ol className="tk-rows">
      {bids.slice(0, rows).map((b, i) => {
        const team = teamsById[b.team_id] ?? b.team ?? null;
        return (
          <li key={b.id} className="tk-row" data-dim={i > 0 ? '' : undefined}>
            <span className="tk-row-amt">{fmt(b.amount)}</span>
            <Crest team={team} className="tk-row-crest" />
            <span className="tk-row-team">{team?.name ?? 'unknown'}</span>
          </li>
        );
      })}
    </ol>
  </div>
);

/** Previous lot's result, under the bids: same grid as a bid row, quieter. */
const LastLotRow: React.FC<{ lot: LastLot; reduced: boolean }> = ({ lot, reduced }) => {
  const sold = lot.status === 'sold';
  return (
    <div className="tk-last" data-status={lot.status}>
      <span className="tk-label">last lot</span>
      <div className="tk-last-box">
        <motion.div
          key={lot.id}
          className="tk-row tk-last-row"
          initial={reduced ? { opacity: 0 } : { clipPath: 'inset(0% 100% 0% 0%)' }}
          animate={{ opacity: 1, clipPath: 'inset(0% 0% 0% 0%)', transition: { duration: reduced ? 0.15 : f(2.5), ease: EASE } }}
        >
          <span className="tk-row-amt">{sold ? fmt(lot.price) : ''}</span>
          <Crest team={sold ? lot.team : null} className="tk-row-crest" />
          <span className="tk-row-team">
            {surname(lot.player?.full_name)}
            <span className="tk-last-tail">{sold ? ` sold to ${lot.team?.name ?? 'a team'}` : ' unsold'}</span>
          </span>
        </motion.div>
      </div>
    </div>
  );
};

/* --------------------------------------------------------------------------
   Player island: tag and lot, name (bottom-aligned), the hung photo
   -------------------------------------------------------------------------- */

const PlayerIsland: React.FC<{
  player: Player;
  lot: number | null;
  total: number;
  showLot: boolean;
  shadow: string;
  intro: boolean;
  unsold: boolean;
  unsoldGone: boolean;
  paused: boolean;
  hidePhoto: boolean;
  reduced: boolean;
}> = ({ player, lot, total, showLot, shadow, intro, unsold, unsoldGone, paused, hidePhoto, reduced }) => {
  const play = intro && !reduced;
  const lines = nameLines(player.full_name);
  const nameRef = useFitWidth<HTMLHeadingElement>([player.full_name]);
  return (
    <div className="tk-player-row">
      <div className="tk-name-col">
        <motion.div
          className="tk-meta"
          initial={play ? { opacity: 0 } : false}
          animate={{ opacity: 1 }}
          transition={{ duration: f(2), delay: play ? f(7) : 0 }}
        >
          <span className="tk-pos">{posShort(player.position)}</span>
          {showLot && lot != null && (
            <span className="tk-lot">
              lot {pad2(lot)} / {pad2(total)}
            </span>
          )}
        </motion.div>
        <h2 ref={nameRef} className="tk-name" aria-label={player.full_name}>
          {lines.map((l, i) => (
            <motion.span
              key={i}
              className="tk-name-line"
              data-fit-line=""
              initial={play ? { clipPath: 'inset(0% 0% 100% 0%)', y: '20%' } : false}
              animate={{ clipPath: 'inset(0% 0% -10% 0%)', y: '0%' }}
              transition={{ duration: f(3), ease: EASE, delay: play ? f(4) + i * f(1) : 0 }}
            >
              {l}
            </motion.span>
          ))}
        </h2>
      </div>
      <div className="tk-photo-slot" {...{ [ANCHOR.photo]: '' }}>
        <motion.div
          className="tk-photo"
          style={{ ['--tk-shadow' as string]: shadow, visibility: hidePhoto ? 'hidden' : undefined }}
          initial={play ? { scale: 1.06, rotate: -6, opacity: 0, y: '0vh' } : false}
          animate={{
            scale: 1,
            rotate: -3,
            opacity: unsoldGone ? 0 : paused ? 0.6 : 1,
            y: unsoldGone ? '4vh' : '0vh',
          }}
          transition={{ duration: unsoldGone ? f(4) : f(3), ease: EASE }}
        >
          <PhotoImg player={player} />
          {player.photo_url && (
            <motion.img
              className="tk-img tk-img-grey"
              src={player.photo_url}
              alt=""
              draggable={false}
              initial={false}
              animate={{ opacity: unsold ? 1 : 0 }}
              transition={{ duration: reduced ? 0.15 : f(3) }}
            />
          )}
          <motion.span
            className="tk-tape"
            aria-hidden="true"
            initial={play ? { clipPath: 'inset(0% 100% 0% 0%)' } : false}
            animate={{ clipPath: 'inset(0% 0% 0% 0%)' }}
            transition={{ duration: f(2), delay: play ? f(3) : 0 }}
          />
        </motion.div>
      </div>
    </div>
  );
};

/* --------------------------------------------------------------------------
   Purses: one hairline, six cells separated by space
   -------------------------------------------------------------------------- */

const Purses: React.FC<{
  teams: Team[];
  leaderId: string | null;
  max: number;
  fallback: number;
  /** md portrait: crest + tokens only. */
  compact: boolean;
  /** narrow landscape: crest, tokens, squad beneath (no team name). */
  narrow: boolean;
}> = ({ teams, leaderId, max, fallback, compact, narrow }) => (
  <section className="tk-purses" aria-label="purses">
    <div className="tk-purse-head">
      <span className="tk-label">purses</span>
      <span className="tk-hair" aria-hidden="true" />
    </div>
    <LayoutGroup id="tk-purse">
      <div className="tk-purse-row" data-compact={compact ? '' : undefined} data-narrow={narrow ? '' : undefined} style={{ ['--n' as string]: Math.max(1, teams.length) }}>
        {teams.map(t => (
          <div key={t.id} className="tk-purse" {...{ [ANCHOR.purse]: t.id }}>
            <Crest team={t} className="tk-purse-crest" />
            <span className="tk-dot-slot">
              {leaderId === t.id && <motion.span layoutId="tk-lead-dot" className="tk-dot" transition={{ duration: f(1) }} />}
            </span>
            <span className="tk-purse-line">
              <span className="tk-purse-tok">{fmt(walletLeft(t, fallback))}</span>
              {!compact && (
                <span className="tk-purse-squad">
                  {memberCount(t)}/{max}
                </span>
              )}
            </span>
            {!compact && !narrow && <span className="tk-purse-team">{t.name}</span>}
          </div>
        ))}
      </div>
    </LayoutGroup>
  </section>
);

/* --------------------------------------------------------------------------
   Stage
   -------------------------------------------------------------------------- */

export const TinkerStage: React.FC<StageProps> = ({ live, activeEvent, reducedMotion: reduced }) => {
  useEffect(preloadTinkerSamples, []); // sale recordings: fetch now, decode once audio unlocks
  const { size, height: h, width: w } = useStageSize();
  const mode: TkMode = modeFor(w, h);
  const view = useView(live, activeEvent);
  const paused = live.auction?.status === 'paused';
  const unsoldEv = activeEvent?.type === 'unsold' ? activeEvent : null;
  const unsoldGone = useElapsed(f(3) * 1000 + 1350, unsoldEv?.id ?? null);

  // Nominate entry: plays once per nominated event, while the host shows it.
  const intro = useRef<{ pid: string; id: string } | null>(null);
  if (activeEvent?.type === 'nominated' && intro.current?.id !== activeEvent.id) {
    intro.current = { pid: activeEvent.player.id, id: activeEvent.id };
  }
  const playerId = view.kind === 'lot' ? view.player.id : null;
  const introId = intro.current && intro.current.pid === playerId ? intro.current.id : 'still';

  const recent = view.kind === 'lot' && !view.unsold ? recentBid(live.events, playerId, 2200) : null;
  useUntil(recent ? recent.at + 2200 : null);

  // What fits (priority: bid > leader > timer > name/photo > last bids > purses > lot).
  // Drop from the right instead of shrinking: README "Responsive rules".
  const wide = mode === 'wide';
  const showBefore = wide || (mode === 'tall' && (atLeast(size, 'sm') || h >= 620));
  // Previous lot's result under the bids (not while idle, where the column lists the deals; not on short screens).
  const lastLot = view.kind === 'lot' && mode !== 'short' && h >= 640 ? lastLotOf(live, playerId) : null;
  const beforeRows = (wide || atLeast(size, 'sm') ? 3 : 2) - (lastLot && wide ? 1 : 0);
  const showPurses = wide || (mode === 'tall' && atLeast(size, 'md'));
  const compactPurses = !wide;
  const showLot = wide;

  const max = live.settings?.max_squad_size ?? 10;
  const budget = live.settings?.token_budget_per_team ?? 0;
  const total = live.auctionPlayers.length;
  // Surprise: idle never names, shows or positions the next player, only the lot count.
  const remaining = live.upcoming.filter(a => a.player_id !== playerId).length;
  const ended = live.auction?.status === 'completed' || (remaining === 0 && !live.currentPlayer);

  const leader = view.kind === 'lot' ? view.leader : null;
  const timerTotal = live.auction?.timer_seconds || 30;

  return (
    <div className="tk-root" data-mode={mode} data-size={size} data-state={view.kind} data-paused={paused ? '' : undefined}>
      <div className="tk-paper" aria-hidden="true" />
      <div className="tk-stage" data-mode={mode} data-size={size}>
        <header className="tk-head">
          <Wordmark />
          {view.kind === 'lot' && !view.unsold && (
            <Timer endsAt={live.timerEndsAt} total={timerTotal} paused={paused} reduced={reduced} />
          )}
        </header>

        {view.kind === 'lot' ? (
          <>
            <section className="tk-bid" aria-label="current bid">
              <div className="tk-label-row">
                <span className="tk-label">{view.unsold ? 'unsold' : leader ? 'current bid' : 'starts at'}</span>
                {recent?.delta != null && recent.delta > 0 && <span className="tk-delta">+{fmt(recent.delta)}</span>}
              </div>
              <Amount value={view.unsold ? null : view.value} swipe={Boolean(leader) && !view.unsold} reduced={reduced} />
              <div className="tk-leader">
                {view.unsold ? (
                  <span className="tk-quiet">no takers this time. back to the pool.</span>
                ) : leader ? (
                  <>
                    <span className="tk-leader-crest-slot" {...{ [ANCHOR.leaderCrest]: '' }}>
                      <Crest team={leader} className="tk-leader-crest" />
                    </span>
                    <span className="tk-leader-name" {...{ [ANCHOR.leaderName]: '' }}>
                      {leader.name}
                    </span>
                    <span className="tk-leads">leads</span>
                  </>
                ) : (
                  <span className="tk-quiet">no bids yet. who&rsquo;s first?</span>
                )}
              </div>
              {paused && <p className="tk-quiet tk-pause-line">paused. grab a chai.</p>}
              {showBefore && view.before.length > 0 && !view.unsold && (
                <BeforeRows bids={view.before} teamsById={live.teamsById} rows={beforeRows} />
              )}
              {lastLot && <LastLotRow lot={lastLot} reduced={reduced} />}
            </section>

            <section className="tk-player" {...{ [ANCHOR.player]: '' }} aria-label="player">
              <PlayerIsland
                key={`${view.player.id}:${introId}`}
                player={view.player}
                lot={lotNumberOf(live, view.player.id)}
                total={total}
                showLot={showLot}
                shadow={leader ? fillOf(leader) : 'var(--ink)'}
                intro={introId !== 'still'}
                unsold={view.unsold}
                unsoldGone={unsoldGone}
                paused={paused}
                hidePhoto={view.hidePhoto}
                reduced={reduced}
              />
            </section>
          </>
        ) : (
          <>
            <section className="tk-bid" aria-label="just sold">
              <div className="tk-before tk-before--idle">
                <span className="tk-label">just sold</span>
                {live.sold.length ? (
                  <ol className="tk-rows">
                    {live.sold.slice(0, beforeRows).map((a, i) => {
                      const team = (a.winning_team_id && live.teamsById[a.winning_team_id]) || a.winning_team || null;
                      return (
                        <li key={a.id} className="tk-row" data-dim={i > 0 ? '' : undefined}>
                          <span className="tk-row-amt">{fmt(a.final_price)}</span>
                          <Crest team={team} className="tk-row-crest" />
                          <span className="tk-row-team">{surname(a.player?.full_name)}</span>
                        </li>
                      );
                    })}
                  </ol>
                ) : (
                  <p className="tk-quiet">nothing yet. the first lot is coming.</p>
                )}
              </div>
            </section>
            <section className="tk-player tk-player--idle" aria-label="next lot">
              {ended ? (
                <p className="tk-end">that&rsquo;s everyone. be kind to your squad.</p>
              ) : total > 0 ? (
                <div className="tk-next-big">
                  <span className="tk-label">next lot</span>
                  <p className="tk-lot-big" aria-label={`lot ${total - remaining + 1} of ${total}`}>
                    <span>{pad2(total - remaining + 1)}</span>
                    <span className="tk-lot-of">/ {pad2(total)}</span>
                  </p>
                  <p className="tk-quiet">a surprise. no peeking.</p>
                </div>
              ) : null}
            </section>
          </>
        )}

        {showPurses && (
          <Purses
            teams={live.teams}
            leaderId={leader?.id ?? null}
            max={max}
            fallback={budget}
            compact={compactPurses}
            narrow={wide && w < 1200}
          />
        )}
      </div>
    </div>
  );
};
