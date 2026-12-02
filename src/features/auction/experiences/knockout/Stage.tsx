import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { StageProps, AuctionEvent, BidEvent, LiveAuctionState } from '../types';
import type { Bid, Player, Team } from '@/types/database.types';
import { memberCount, useCountdown, walletLeft } from '../../live';
import {
  BOWLBY_DIGIT,
  Crest,
  Digits,
  Halftone,

  ZigBox,
  bidRhythm,
  nameLines,
  nameScale,
  shake,
  teamColor,
  teamInk,
  teamShort,
  useIsPhone,
  useLagged,
} from './shared';

const STREAM_ROWS = 3;
const PHONE_STREAM_ROWS = 3;

const STAT_LABEL: Record<string, string> = { pace: 'PAC', shooting: 'SHO', passing: 'PAS', defense: 'DEF', physical: 'PHY' };

function positionLabel(p: string | null | undefined) {
  return (p ?? '').replace(/_/g, '-').toUpperCase();
}

function lastName(full: string | null | undefined) {
  const parts = (full ?? '').trim().split(/\s+/);
  return (parts.length > 1 ? parts.slice(1).join(' ') : parts[0] ?? '').toUpperCase();
}

/** What the ring shows. During a sold/unsold ceremony it holds the outgoing player, so the stage
 *  under the overlay stays coherent; when the overlay lifts it is already on the next state. */
interface RingView {
  player: Player | null;
  amount: number;
  leader: Team | null;
  bids: Bid[];
  bidCount: number;
  phase: 'live' | 'sold' | 'unsold';
}

function useRingView(live: LiveAuctionState, activeEvent: AuctionEvent | null): RingView {
  const { auction } = live;
  return useMemo<RingView>(() => {
    if (activeEvent?.type === 'sold') {
      const team = activeEvent.team ? live.teamsById[activeEvent.team.id] ?? activeEvent.team : null;
      return {
        player: activeEvent.player,
        amount: activeEvent.price,
        leader: team,
        bids: live.bids.filter(b => b.player_id === activeEvent.player.id),
        bidCount: activeEvent.bidCount,
        phase: 'sold',
      };
    }
    if (activeEvent?.type === 'unsold') {
      const ap = live.auctionPlayers.find(a => a.player_id === activeEvent.player.id);
      return { player: activeEvent.player, amount: ap?.starting_bid ?? 0, leader: null, bids: [], bidCount: 0, phase: 'unsold' };
    }
    return {
      player: live.currentPlayer,
      amount: live.currentBidderTeam
        ? auction?.current_bid ?? 0
        : Math.max(auction?.current_bid ?? 0, live.currentAuctionPlayer?.starting_bid ?? 0),
      leader: live.currentBidderTeam ? live.teamsById[live.currentBidderTeam.id] ?? live.currentBidderTeam : null,
      bids: live.currentBids,
      bidCount: auction?.bid_count ?? live.currentBids.length,
      phase: 'live',
    };
  }, [activeEvent, live.teamsById, live.bids, live.auctionPlayers, live.currentPlayer, live.currentBidderTeam, live.currentBids, live.currentAuctionPlayer, auction]);
}

// ---------------------------------------------------------------------------
// Stage
// ---------------------------------------------------------------------------

export const KnockoutStage: React.FC<StageProps> = ({ live, activeEvent, reducedMotion: rm, kiosk }) => {
  const phone = useIsPhone();
  const rootRef = useRef<HTMLDivElement>(null);
  const shakeRef = useRef<HTMLDivElement>(null);
  const invRef = useRef<HTMLDivElement>(null);
  const eventsRef = useRef(live.events);
  eventsRef.current = live.events;

  const view = useRingView(live, activeEvent);
  const hit: BidEvent | null = activeEvent?.type === 'bid' ? activeEvent : null;
  const soldHold = activeEvent?.type === 'sold' && activeEvent.team ? { teamId: activeEvent.team.id, price: activeEvent.price } : null;

  // Hit-stop + screen shake on each bid (small: 6px, halving through a burst, floor 2px).
  useEffect(() => {
    if (!hit || rm) return;
    const { rapid, chain } = bidRhythm(eventsRef.current, hit);
    const root = rootRef.current;
    let t = 0;
    if (!rapid && root) {
      root.classList.add('ko-hitstop');
      t = window.setTimeout(() => root.classList.remove('ko-hitstop'), 70);
    }
    shake(shakeRef.current, Math.max(2, 6 / Math.pow(2, chain - 1)), 150, rapid ? 0 : 70, 6);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hit?.id, rm]);

  // Heavy (but still small) shake as the SOLD card lands.
  useEffect(() => {
    if (activeEvent?.type !== 'sold' || rm) return;
    const root = rootRef.current;
    root?.classList.add('ko-hitstop');
    const t = window.setTimeout(() => root?.classList.remove('ko-hitstop'), 120);
    // Frames 3-4 of the K.O.: the stage inverts to black-on-white, then back.
    invRef.current?.animate([{ opacity: 1 }, { opacity: 1 }], { duration: 34, delay: 34 });
    shake(shakeRef.current, 10, 240, 120, 8);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeEvent?.type === 'sold' ? activeEvent.id : null, rm]);

  // Beats cued to the choreography: leader colour 70ms, value/combo/stream 160ms, timer 260ms.
  const leaderId = useLagged(view.leader?.id ?? null, rm ? 0 : 70);
  const leader = leaderId ? live.teamsById[leaderId] ?? (view.leader?.id === leaderId ? view.leader : null) : null;
  const shownBidId = useLagged(view.bids[0]?.id ?? null, rm ? 0 : 160);
  const shownAmount = useLagged(view.amount, rm ? 0 : 160);
  const shownCount = useLagged(view.bidCount, rm ? 0 : 160);
  const valueLeaderId = useLagged(view.leader?.id ?? null, rm ? 0 : 160);
  const valueLeader = valueLeaderId ? live.teamsById[valueLeaderId] ?? (view.leader?.id === valueLeaderId ? view.leader : null) : null;
  const timerEndsAt = useLagged(live.timerEndsAt, rm ? 0 : 260);

  const streamFrom = Math.max(0, view.bids.findIndex(b => b.id === shownBidId));
  const stream = shownBidId ? view.bids.slice(streamFrom) : [];

  // Fighter-select entrance replays when the intro overlay for this player starts.
  const [entryKey, setEntryKey] = useState<string>(() => view.player?.id ?? 'none');
  useEffect(() => {
    if (activeEvent?.type === 'nominated') setEntryKey(activeEvent.id);
  }, [activeEvent]);
  const entering = activeEvent?.type === 'nominated';

  const paused = live.auction?.status === 'paused';
  const order = useMemo(() => {
    const m = new Map<string, number>();
    live.auctionPlayers.forEach((ap, i) => m.set(ap.player_id, i + 1));
    return m;
  }, [live.auctionPlayers]);
  const round = view.player ? order.get(view.player.id) ?? null : null;
  const total = live.auctionPlayers.length;
  const queue = live.upcoming.filter(ap => ap.player_id !== view.player?.id);
  const maxSquad = live.settings?.max_squad_size ?? 0;

  const rapidHit = Boolean(hit && bidRhythm(live.events, hit).rapid);
  const valueHit = hit && shownBidId === hit.bid.id ? hit : null;

  const common: SharedBits = {
    live,
    view,
    rm,
    leader,
    valueLeader,
    shownAmount,
    shownCount,
    shownBidId,
    stream,
    hit,
    valueHit,
    rapidHit,
    soldHold,
    timerEndsAt,
    paused,
    entryKey,
    entering,
    round,
    total,
    queue,
    maxSquad,
    kiosk,
  };

  return (
    <div
      ref={rootRef}
      className={`ko-stage ${rm ? 'ko-rm' : ''} ${phone ? 'is-phone' : ''}`}
      data-phase={view.phase}
      style={{ ['--ko-lead' as string]: teamColor(leader) }}
    >
      <div ref={shakeRef} className="ko-shake">
        {phone ? <PhoneLayout {...common} /> : <DesktopLayout {...common} />}
      </div>
      {paused && <PausedLayer phone={phone} />}
      <div ref={invRef} className="ko-invert" aria-hidden="true" />
    </div>
  );
};

interface SharedBits {
  live: LiveAuctionState;
  view: RingView;
  rm: boolean;
  leader: Team | null;
  valueLeader: Team | null;
  shownAmount: number;
  shownCount: number;
  shownBidId: string | null;
  stream: Bid[];
  hit: BidEvent | null;
  valueHit: BidEvent | null;
  rapidHit: boolean;
  soldHold: { teamId: string; price: number } | null;
  timerEndsAt: number | null;
  paused: boolean;
  entryKey: string;
  entering: boolean;
  round: number | null;
  total: number;
  queue: LiveAuctionState['upcoming'];
  maxSquad: number;
  kiosk: boolean;
}

/** Scouting line for the stats card: base price and rank by rating within the position. */
function scoutFor(live: LiveAuctionState, player: Player) {
  const ap = live.auctionPlayers.find(a => a.player_id === player.id);
  const same = live.auctionPlayers
    .map(a => a.player)
    .filter((x): x is Player => Boolean(x) && x!.position === player.position)
    .sort((a, b) => b.rating - a.rating);
  const idx = same.findIndex(x => x.id === player.id);
  return { base: ap?.starting_bid ?? null, rank: idx >= 0 ? idx + 1 : null, of: same.length };
}

// ---------------------------------------------------------------------------
// Desktop / projector
// ---------------------------------------------------------------------------

const DesktopLayout: React.FC<SharedBits> = p => {
  const { live, view } = p;
  const half = Math.ceil(live.teams.length / 2);
  return (
    <div className="ko-grid">
      <header className="ko-top">
        <div className="ko-bars ko-bars-l" style={{ gridTemplateColumns: `repeat(${half}, minmax(0, 1fr))` }}>
          {live.teams.slice(0, half).map(t => (
            <HealthBar key={t.id} team={t} side="l" leaderId={p.leader?.id ?? null} hit={p.hit} rm={p.rm} hold={p.soldHold?.teamId === t.id ? p.soldHold.price : 0} />
          ))}
        </div>
        <TimerBox endsAt={p.timerEndsAt} paused={p.paused} hasPlayer={Boolean(view.player) && view.phase === 'live'} rm={p.rm} />
        <div className="ko-bars ko-bars-r" style={{ gridTemplateColumns: `repeat(${live.teams.length - half}, minmax(0, 1fr))` }}>
          {live.teams.slice(half).map(t => (
            <HealthBar key={t.id} team={t} side="r" leaderId={p.leader?.id ?? null} hit={p.hit} rm={p.rm} hold={p.soldHold?.teamId === t.id ? p.soldHold.price : 0} />
          ))}
        </div>
      </header>

      <main className="ko-main">
        {view.player ? <RingDesktop {...p} player={view.player} /> : <IdleDesktop {...p} />}
      </main>

      <Footer {...p} />
    </div>
  );
};

const RingDesktop: React.FC<SharedBits & { player: Player }> = p => {
  const { player } = p;
  return (
    <>
      <BrightSide color={teamColor(p.leader)} />
      <div className="ko-dark">
        <ValueBlock {...p} />
        <Stream bids={p.stream} rows={STREAM_ROWS} hitId={p.rapidHit ? null : p.valueHit?.bid.id ?? null} rm={p.rm} />
      </div>
      <Hero player={player} entryKey={p.entryKey} entering={p.entering} unsold={p.view.phase === 'unsold'} rm={p.rm} scout={scoutFor(p.live, player)} />
    </>
  );
};

const BrightSide: React.FC<{ color: string }> = ({ color }) => (
  <>
    <div className="ko-seam" aria-hidden="true" />
    <div className="ko-bright" style={{ background: color }} aria-hidden="true">
      <Halftone color="rgb(0 0 0 / 0.26)" at="100% 100%" drift />
    </div>
  </>
);

/** Combo counter + the big lime value + leader line, rotated -9deg as one block. */
const ValueBlock: React.FC<SharedBits & { compactPhone?: boolean }> = p => {
  const digits = String(p.shownAmount).length;
  const opening = !p.valueLeader;
  const fit = `min(var(--ko-value-max), calc(var(--ko-value-room) / ${(digits * BOWLBY_DIGIT + 0.12).toFixed(2)}))`;
  return (
    <div className="ko-vblock">
      <div className="ko-combo-row">
        {p.shownCount > 0 ? (
          <span key={p.rm ? 'c' : `c${p.shownCount}`} className="ko-combo">
            <span className="ko-num">{p.shownCount}</span> HIT COMBO
          </span>
        ) : (
          <span className="ko-tag-slab">OPENING BID</span>
        )}
      </div>
      <div className="ko-value-row" style={{ fontSize: fit }}>
        <span key={p.rm ? 'v' : `v${p.shownBidId ?? 'open'}`} className={`ko-value ${opening ? 'is-opening' : ''} ${p.valueHit && !p.rm && !p.rapidHit ? 'ko-slam' : ''}`}>
          <span className="ko-value-num">{p.shownAmount}</span>
          {p.valueHit && !p.rm && p.valueHit.delta != null && p.valueHit.delta > 0 && (
            <span key={`d${p.valueHit.id}`} className="ko-delta">+{p.valueHit.delta}</span>
          )}
        </span>
        <span className="ko-tkn">TKN</span>
      </div>
      <LeaderLine leader={p.valueLeader} />
    </div>
  );
};

/** Leader plate. A lead change is a hard cut on one frame (the HUD bar of the old leader flashes). */
const LeaderLine: React.FC<{ leader: Team | null }> = ({ leader }) => (
  <div className="ko-leader">
    <span className="ko-label">LEADER</span>
    {leader ? (
      <div key={leader.id} className="ko-leader-plate" style={{ background: teamColor(leader), color: teamInk(leader) }}>
        <Crest team={leader} size="1.5em" />
        <span>{teamShort(leader.name)}</span>
      </div>
    ) : (
      <div className="ko-leader-plate is-empty">
        <span>NO HITS YET</span>
      </div>
    )}
  </div>
);

/** Up to three sheared slabs (no ghost rows). The newest slams in from the left. Zero bids: one waiting plate. */
const Stream: React.FC<{ bids: Bid[]; rows: number; hitId: string | null; rm: boolean }> = ({ bids, rows, hitId, rm }) => {
  const shown = bids.slice(0, rows);
  const parity = bids.length % 2 ? 'a' : 'b';
  return (
    <div className="ko-stream" style={{ ['--rows' as string]: rows }}>
      <div className="ko-label">BID LOG</div>
      {shown.length === 0 ? (
        <div className="ko-waiting">
          <span>WAITING FOR FIRST HIT</span>
        </div>
      ) : (
        <ol className="ko-stream-rows">
          {shown.map((b, i) => {
            const fresh = i === 0 && b.id === hitId && !rm;
            return (
              <li
                key={b.id}
                className={`ko-row ${i === 0 ? 'is-top' : ''} ${fresh ? 'ko-row-in' : ''} ${!rm && hitId && i > 0 ? `ko-settle-${parity}` : ''}`}
                style={{ ['--i' as string]: i } as React.CSSProperties}
              >
                <span className="ko-row-in-wrap">
                  <Crest team={b.team} size="1.4em" stroke={2} />
                  <span className="ko-row-name">{teamShort(b.team?.name ?? 'Team')}</span>
                  <span className="ko-row-amt">{b.amount}</span>
                  {i === 0 && <span className="ko-row-mark">LEAD</span>}
                </span>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
};

/** Photo in a slashed quadrilateral on the leader's colour, name on a pink zig slab, stat card. */
const Hero: React.FC<{
  player: Player;
  entryKey: string;
  entering: boolean;
  unsold: boolean;
  rm: boolean;
  scout?: { base: number | null; rank: number | null; of: number };
}> = ({ player, entryKey, entering, unsold, rm, scout }) => {
  const stats = Object.entries(player.stats ?? {}).filter(([, v]) => typeof v === 'number' && v > 0) as [string, number][];
  const lines = nameLines(player.full_name);
  const scale = nameScale(player.full_name);
  return (
    <div key={entryKey} className={`ko-hero ${entering && !rm ? 'is-entering' : ''} ${unsold ? 'is-unsold' : ''}`}>
      <div className="ko-photo-frame">
        <div className="ko-photo-shadow" />
        <div className="ko-photo-outline" />
        <div className="ko-photo-clip">
          <div className="ko-photo-move">
            {player.photo_url ? (
              <img src={player.photo_url} alt={player.full_name} className="ko-photo" draggable={false} />
            ) : (
              <div className="ko-photo-none">{player.full_name.charAt(0)}</div>
            )}
            <div className="ko-photo-crush" />
            <div className="ko-photo-dim" />
          </div>
        </div>
        {entering && !rm && <div className="ko-select" aria-hidden="true"><i /><i /><i /><i /></div>}
      </div>

      <div className={`ko-statcard ${stats.length ? '' : 'is-bare'}`}>
        <div className="ko-statcard-in">
          <div className="ko-statcard-top">
            <div className="ko-ovr">
              <span className="ko-label">OVR</span>
              <span className="ko-ovr-num">{player.rating}</span>
            </div>
            <div className="ko-pos">
              <span className="ko-pos-tag">{positionLabel(player.position)}</span>
              {player.player_number != null && <span className="ko-shirt">#{player.player_number}</span>}
            </div>
          </div>
          {stats.length > 0 && (
            <ul className="ko-stats">
              {stats.slice(0, 5).map(([k, v]) => (
                <li key={k}>
                  <span className="ko-stat-k">{STAT_LABEL[k] ?? k.slice(0, 3).toUpperCase()}</span>
                  <span className="ko-stat-bar">
                    <i style={{ transform: `scaleX(${Math.min(1, v / 100)})` }} />
                  </span>
                  <span className="ko-stat-v">{v}</span>
                </li>
              ))}
            </ul>
          )}
          {scout && (
            <dl className="ko-scout">
              {scout.base != null && (
                <div>
                  <dt>BASE</dt>
                  <dd>{scout.base} TKN</dd>
                </div>
              )}
              {scout.rank != null && (
                <div>
                  <dt>RANK</dt>
                  <dd>
                    #{scout.rank} OF {scout.of} {positionLabel(player.position)}
                  </dd>
                </div>
              )}
            </dl>
          )}
          {player.notes && <p className="ko-notes">{player.notes}</p>}
        </div>
      </div>

      <div
        className="ko-name-block"
        style={{ fontSize: `min(calc(var(--ko-name-size) * ${scale}), calc(var(--ko-name-room) / ${(Math.max(...lines.map(l => l.length)) * 0.77 + 1).toFixed(2)}))` }}
      >
        {lines.map((l, i) => (
          <ZigBox key={i} fill="#FF2E9D" stroke="#FFFFFF" strokeWidth={3} edges="x" tooth={16} depth={10} className={`ko-name-slab ko-name-slab-${i}`}>
            <span className="ko-name-text">{l}</span>
          </ZigBox>
        ))}
        {player.nickname && <span className="ko-nick">“{player.nickname.toUpperCase()}”</span>}
      </div>
    </div>
  );
};

// ---------------------------------------------------------------------------
// Top bar pieces
// ---------------------------------------------------------------------------

/**
 * Budget as a fighting-game health bar, anchored at the outer end so it drains toward the timer.
 * A purchase leaves a white-then-pink damage segment for ~1s before it collapses. While the sold
 * ceremony is up the bar holds its pre-sale value (`hold`), so the drain plays when the stage returns.
 * The outbid team's bar flashes white for two frames and shakes; the leader gets a heavier outline.
 */
const HealthBar: React.FC<{ team: Team; side: 'l' | 'r'; leaderId: string | null; hit: BidEvent | null; rm: boolean; hold?: number; small?: boolean }> = ({
  team,
  side,
  leaderId,
  hit,
  rm,
  hold = 0,
  small,
}) => {
  const ref = useRef<HTMLDivElement>(null);
  const flashRef = useRef<HTMLElement>(null);
  const alloc = team.wallet?.allocated_tokens ?? 0;
  const left = Math.min(alloc || Infinity, walletLeft(team) + hold);
  const frac = alloc > 0 ? Math.max(0, Math.min(1, left / alloc)) : 0;
  const isLeader = leaderId === team.id;
  const hurt = Boolean(hit && hit.previousTeam?.id === team.id && hit.team?.id !== team.id);

  useEffect(() => {
    if (!hurt || rm) return;
    const el = ref.current;
    if (!el || typeof el.animate !== 'function') return;
    el.animate(
      [6, -6, 4, -4, 2, 0].map(x => ({ transform: `translateX(${x}px)`, easing: 'steps(1, end)' })),
      { duration: 200, delay: 300 }
    );
    flashRef.current?.animate(
      [{ opacity: 1 }, { opacity: 1, offset: 0.25 }, { opacity: 0, offset: 0.26 }, { opacity: 0, offset: 0.5 }, { opacity: 1, offset: 0.51 }, { opacity: 1, offset: 0.75 }, { opacity: 0, offset: 0.76 }, { opacity: 0 }],
      { duration: 132, delay: 300 }
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hurt ? hit?.id : null, rm]);

  return (
    <div ref={ref} className={`ko-hb ko-hb-${side} ${isLeader ? 'is-leader' : ''} ${small ? 'is-small' : ''}`}>
      <Crest team={team} size={small ? '3.4vh' : '4.6vh'} stroke={2} className="ko-hb-crest" />
      <div className="ko-hb-body">
        {!small && <span className="ko-hb-name">{teamShort(team.name)}</span>}
        <div className="ko-hb-row">
          <div className="ko-hb-bar">
            <i className="ko-hb-dmg" style={{ transform: `scaleX(${frac})` }} />
            <i className="ko-hb-fill" style={{ transform: `scaleX(${frac})`, background: teamColor(team) }} />
            <i ref={flashRef} className="ko-hb-flash" />
          </div>
          <span className="ko-hb-num">{left}</span>
        </div>
      </div>
    </div>
  );
};

/** Two digits in a black box. Refills with a 1-frame invert; pink under 10s; jolts each second under 5s. */
const TimerBox: React.FC<{ endsAt: number | null; paused: boolean; hasPlayer: boolean; rm: boolean; className?: string }> = ({
  endsAt,
  paused,
  hasPlayer,
  rm,
  className = '',
}) => {
  const left = useCountdown(paused || !hasPlayer ? null : endsAt);
  const live = left == null ? null : Math.ceil(left);
  // Paused: freeze on the last second shown (dimmed) instead of blanking.
  const frozen = useRef<number | null>(null);
  if (!paused && live != null) frozen.current = live;
  if (!hasPlayer) frozen.current = null;
  const secs = paused ? frozen.current : live;
  const boxRef = useRef<HTMLDivElement>(null);
  const invRef = useRef<HTMLSpanElement>(null);
  const digRef = useRef<HTMLSpanElement>(null);
  const firstEnds = useRef(endsAt);

  useEffect(() => {
    if (rm || endsAt == null || endsAt === firstEnds.current) return;
    firstEnds.current = endsAt;
    invRef.current?.animate([{ opacity: 1 }, { opacity: 1, offset: 0.99 }, { opacity: 0 }], { duration: 50 });
  }, [endsAt, rm]);

  useEffect(() => {
    if (rm || paused || secs == null || secs > 5 || secs <= 0) return;
    boxRef.current?.animate([{ transform: 'translate(4px, -2px)' }, { transform: 'translate(0, 0)' }], { duration: 34, easing: 'steps(1, end)' });
    digRef.current?.animate(
      [{ transform: 'scale(1.25)' }, { transform: 'scale(1)' }],
      { duration: 120, easing: 'steps(3, end)' }
    );
  }, [secs, rm, paused]);

  const txt = secs == null ? '--' : String(Math.min(99, secs)).padStart(2, '0');
  const tone = `${secs != null && secs <= 10 && !paused ? 'is-hot' : ''} ${secs == null ? 'is-blank' : ''} ${paused ? 'is-frozen' : ''}`;
  return (
    <div ref={boxRef} className={`ko-timer ${tone} ${className}`} role="timer" aria-label={secs == null ? 'No clock' : `${secs} seconds left`}>
      {secs == null ? (
        <span className="ko-timer-standby">{paused ? '--' : 'STANDBY'}</span>
      ) : (
        <span ref={digRef} className="ko-timer-digits">
          <Digits value={txt} cell="0.76em" />
        </span>
      )}
      <span ref={invRef} className="ko-timer-inv" aria-hidden="true" />
    </div>
  );
};

const Footer: React.FC<SharedBits & { phone?: boolean }> = p => {
  const status = p.live.auction?.status;
  const next = p.queue.slice(0, p.phone ? 2 : 4);
  return (
    <footer className={`ko-foot ${p.kiosk ? 'is-kiosk' : ''}`}>
      {!p.kiosk && (
        <div className="ko-foot-brand">
          <span className="ko-wordmark">TINKERFOOTBALL</span>
          <span className={`ko-live ${status === 'active' ? 'is-on' : ''}`}>{status === 'active' ? 'LIVE' : status === 'paused' ? 'PAUSED' : (status ?? 'OFF').toUpperCase()}</span>
        </div>
      )}
      {!p.phone && <div className="ko-foot-next">
        <span className="ko-label">NEXT</span>
        {next.length ? (
          next.map((ap, i) => (
            <span key={ap.id} className="ko-next-item">
              <b>{String(p.live.auctionPlayers.findIndex(a => a.id === ap.id) + 1).padStart(2, '0')}</b> {lastName(ap.player?.full_name)}
              {i < next.length - 1 && <i>·</i>}
            </span>
          ))
        ) : (
          <span className="ko-next-item">POOL EMPTY</span>
        )}
      </div>}
      <div className="ko-foot-round">
        {p.round != null && (
          <span>
            ROUND <b>{String(p.round).padStart(2, '0')}</b>/{String(p.total).padStart(2, '0')}
          </span>
        )}
        <span className="ko-ko">
          <b>{p.live.sold.length}</b> K.O.
        </span>
      </div>
    </footer>
  );
};

// ---------------------------------------------------------------------------
// Idle (attract screen) and paused
// ---------------------------------------------------------------------------

/** Index cycling through n items every ms, restarting at `start` whenever `start` changes. */
function useCycle(n: number, ms: number, start = 0, firstHold = ms) {
  const [i, setI] = useState(start);
  useEffect(() => {
    setI(start);
    if (n <= 1) return;
    let id = 0;
    const t = window.setTimeout(() => {
      setI(x => (x + 1) % n);
      id = window.setInterval(() => setI(x => (x + 1) % n), ms);
    }, firstHold);
    return () => {
      window.clearTimeout(t);
      window.clearInterval(id);
    };
  }, [n, ms, start, firstHold]);
  return n ? ((i % n) + n) % n : 0;
}

const IdleDesktop: React.FC<SharedBits> = p => {
  const teams = p.live.teams;
  const winnerId = p.live.sold[0]?.winning_team_id ?? null;
  const winnerIdx = Math.max(0, teams.findIndex(t => t.id === winnerId));
  const idx = useCycle(teams.length, 2000, winnerIdx, winnerId ? 6000 : 2000);
  const team = teams[idx] ?? null;
  const next = p.queue[0]?.player ?? null;
  const done = !next;
  const last = p.live.sold[0] ?? null;
  const lastTeam = last ? (last.winning_team_id ? p.live.teamsById[last.winning_team_id] : null) ?? last.winning_team ?? null : null;
  return (
    <>
      <BrightSide color={teamColor(team)} />
      <div className="ko-dark ko-idle-dark">
        <div className="ko-idle-title">
          <span className={`ko-insert ${done || p.rm ? '' : 'ko-blink ko-ambient'}`}>{done ? 'AUCTION' : 'INSERT NEXT'}</span>
          <span className={`ko-insert ${done || p.rm ? '' : 'ko-blink ko-ambient'}`}>{done ? 'COMPLETE' : 'PLAYER'}</span>
        </div>
        {last?.player && (
          <div className="ko-idle-last">
            <span className="ko-label">LAST K.O.</span>
            <div className="ko-idle-last-row">
              <Crest team={lastTeam} size="5.6vh" stroke={3} />
              <div className="ko-idle-last-copy">
                <span className="ko-idle-last-name">{last.player.full_name.toUpperCase()}</span>
                <span className="ko-idle-last-meta">
                  TO {teamShort(lastTeam?.name ?? 'Unknown')} · <b>{last.final_price ?? 0} TKN</b>
                </span>
              </div>
            </div>
          </div>
        )}
        {next ? (
          <div className="ko-idle-next">
            <span className="ko-label">NEXT CHALLENGER</span>
            <span className="ko-idle-next-name">{next.full_name.toUpperCase()}</span>
            <span className="ko-idle-next-meta">
              {positionLabel(next.position)} · OVR {next.rating} · OPENS AT {p.queue[0]?.starting_bid ?? 0}
            </span>
          </div>
        ) : (
          <div className="ko-idle-next">
            <span className="ko-label">RESULT</span>
            <span className="ko-idle-next-name">
              {p.live.sold.length} SOLD · {p.live.unsold.length} UNSOLD
            </span>
          </div>
        )}
      </div>
      {team && (
        <div key={team.id} className="ko-idle-team">
          <Crest team={team} size="min(40vh, 26vw)" stroke={4} />
          <div className="ko-idle-team-slab" style={{ background: teamColor(team), color: teamInk(team) }}>
            <span>{teamShort(team.name)}</span>
          </div>
          <span className="ko-idle-team-meta">
            {walletLeft(team)} TKN LEFT · SQUAD {memberCount(team)}/{p.maxSquad || '–'}
          </span>
        </div>
      )}
    </>
  );
};

const PausedLayer: React.FC<{ phone: boolean }> = () => (
  <div className="ko-paused" role="status" aria-label="Auction paused">
    <div className="ko-paused-word">PAUSE</div>
    <div className="ko-paused-sub">THE ROUND WILL RESUME SHORTLY</div>
  </div>
);

// ---------------------------------------------------------------------------
// Phone (390x844): one column
// ---------------------------------------------------------------------------

const PhoneLayout: React.FC<SharedBits> = p => {
  const { live, view } = p;
  const teams = live.teams;
  const half = Math.ceil(teams.length / 2);
  const winnerIdx = Math.max(0, teams.findIndex(t => t.id === (live.sold[0]?.winning_team_id ?? null)));
  const idx = useCycle(view.player ? 0 : teams.length, 2000, winnerIdx, live.sold[0] ? 6000 : 2000);
  const idleTeam = view.player ? null : teams[idx] ?? null;
  return (
    <div className={`ko-pgrid ${view.player ? '' : 'is-idle'}`}>
      <div className="ko-pbars" style={{ gridTemplateColumns: `repeat(${half}, minmax(0, 1fr))` }}>
        {teams.slice(0, half).map(t => (
          <HealthBar key={t.id} team={t} side="l" leaderId={p.leader?.id ?? null} hit={p.hit} rm={p.rm} hold={p.soldHold?.teamId === t.id ? p.soldHold.price : 0} small />
        ))}
      </div>
      <div className="ko-ptimer-row">
        <span className="ko-ptimer-side">
          {p.round != null ? (
            <>
              ROUND <b>{String(p.round).padStart(2, '0')}</b>/{String(p.total).padStart(2, '0')}
            </>
          ) : (
            'STANDBY'
          )}
        </span>
        <TimerBox endsAt={p.timerEndsAt} paused={p.paused} hasPlayer={Boolean(view.player) && view.phase === 'live'} rm={p.rm} className="is-phone" />
        <span className="ko-ptimer-side is-right">
          <b>{live.sold.length}</b> K.O.
        </span>
      </div>
      <div className="ko-pbars" style={{ gridTemplateColumns: `repeat(${teams.length - half}, minmax(0, 1fr))` }}>
        {teams.slice(half).map(t => (
          <HealthBar key={t.id} team={t} side="l" leaderId={p.leader?.id ?? null} hit={p.hit} rm={p.rm} hold={p.soldHold?.teamId === t.id ? p.soldHold.price : 0} small />
        ))}
      </div>

      {view.player ? (
        <>
          <div className="ko-phero-wrap">
            <div className="ko-phero-ground" style={{ background: teamColor(p.leader) }}>
              <Halftone color="rgb(0 0 0 / 0.26)" drift />
            </div>
            <Hero player={view.player} entryKey={p.entryKey} entering={p.entering} unsold={view.phase === 'unsold'} rm={p.rm} />
          </div>
          <div className="ko-pvalue">
            <ValueBlock {...p} />
          </div>
          <div className="ko-pstream">
            <Stream bids={p.stream} rows={PHONE_STREAM_ROWS} hitId={p.rapidHit ? null : p.valueHit?.bid.id ?? null} rm={p.rm} />
          </div>
        </>
      ) : (
        <div className="ko-pidle">
          <div className="ko-phero-ground" style={{ background: teamColor(idleTeam) }}>
            <Halftone color="rgb(0 0 0 / 0.26)" />
          </div>
          {idleTeam && <Crest key={idleTeam.id} team={idleTeam} size="34vw" stroke={4} className="ko-pidle-crest" />}
          <div className="ko-pidle-copy">
            <span className={`ko-insert ${p.queue[0] && !p.rm ? 'ko-blink ko-ambient' : ''}`}>{p.queue[0] ? 'INSERT NEXT PLAYER' : 'AUCTION COMPLETE'}</span>
            {p.queue[0]?.player && (
              <span className="ko-idle-next-meta">
                NEXT · {p.queue[0].player.full_name.toUpperCase()} · {positionLabel(p.queue[0].player.position)}
              </span>
            )}
          </div>
        </div>
      )}
      <Footer {...p} phone />
    </div>
  );
};
