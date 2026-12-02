/**
 * Stage building blocks shared by the desktop spread and the phone layout.
 */
import React, { memo, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import type { AuctionPlayer, Bid, Player, Team } from '@/types/database.types';
import type { AuctionEvent, LiveAuctionState } from '../types';
import { useCountdown, walletLeft, memberCount } from '../../live';
import { Crest, EASE, Fit, fillOf, inkOn, pad2, shortName } from './shared';

/* ---------------------------------------------------------------------------
   Model: everything the stage needs, derived once from `live`.
   --------------------------------------------------------------------------- */
export interface StageModel {
  player: Player | null;
  /** true while the UnsoldStamp is up: the ring has cleared but we keep the player to slide it out. */
  leaving: boolean;
  /** Sold ceremony on screen: hold photo entrances until it lifts. */
  ceremony: boolean;
  lotNo: number;
  lotTotal: number;
  paused: boolean;
  status: string;
  leader: Team | null;
  amount: number;
  bids: Bid[];
  startingBid: number;
  hasBids: boolean;
  inc: number;
  maxSquad: number;
  timerSeconds: number;
  upcoming: AuctionPlayer[];
  soldCount: number;
  toGo: number;
  teams: Team[];
}

export function useStageModel(live: LiveAuctionState, activeEvent: AuctionEvent | null): StageModel {
  // Keep the unsold player on stage while its stamp plays. The overlay activates one render after the
  // data clears the ring, so bridge that gap with the freshest event too (no remount flash).
  const last = live.lastEvent;
  const frozen = live.currentPlayer
    ? null
    : activeEvent?.type === 'unsold'
      ? activeEvent.player
      : last?.type === 'unsold' && Date.now() - last.at < 400
        ? last.player
        : null;
  const player = live.currentPlayer ?? frozen;
  const idx = player ? live.auctionPlayers.findIndex(ap => ap.player_id === player.id) : -1;
  const doneCount = live.sold.length + live.unsold.length;
  const bids = live.currentPlayer ? live.currentBids : [];
  return {
    player,
    leaving: Boolean(frozen),
    ceremony: activeEvent?.type === 'sold',
    lotNo: idx >= 0 ? idx + 1 : doneCount + 1,
    lotTotal: live.auctionPlayers.length,
    paused: live.auction?.status === 'paused',
    status: live.auction?.status ?? 'pending',
    leader: live.currentPlayer ? live.currentBidderTeam : null,
    amount: live.auction?.current_bid ?? 0,
    bids,
    startingBid:
      live.currentAuctionPlayer?.starting_bid ??
      (player ? live.auctionPlayers.find(ap => ap.player_id === player.id)?.starting_bid : undefined) ??
      live.auction?.current_bid ??
      0,
    hasBids: Boolean(live.currentPlayer && live.currentBidderTeam),
    inc: live.settings?.bid_increment ?? 10,
    maxSquad: live.settings?.max_squad_size ?? 10,
    timerSeconds: live.auction?.timer_seconds || 30,
    upcoming: live.upcoming,
    soldCount: live.sold.length,
    toGo: live.upcoming.length,
    teams: live.teams,
  };
}

const statusLabel = (s: string, paused: boolean) =>
  paused ? 'Suspended' : s === 'active' ? 'Live' : s === 'completed' ? 'Closed' : 'Pending';

export const StatusTag: React.FC<{ status: string; paused: boolean; short?: boolean }> = ({ status, paused, short }) => (
  <span className="mp-status mp-mono" data-s={paused ? 'paused' : status}>
    <i />
    {short && paused ? 'Paused' : statusLabel(status, paused)}
  </span>
);

/* ---------------------------------------------------------------------------
   Masthead
   --------------------------------------------------------------------------- */
export const Masthead: React.FC<{ m: StageModel; title?: string | null; reduced: boolean; phone?: boolean }> = ({ m, title, reduced, phone }) => (
  <header className="mp-mast">
    <span className="mp-wordmark">TinkerFootball</span>
    {!phone && (
      <span className="mp-mast-sub mp-serif">
        the official auction programme{title ? <span className="not-italic mp-mono" style={{ fontSize: '0.62em', marginLeft: '1em', color: 'var(--muted)' }}>{title}</span> : null}
      </span>
    )}
    <span className="flex-1" />
    <span className="mp-mast-no">
      <em className="mp-serif">No.</em>
      <span style={{ display: 'inline-block', overflow: 'hidden', verticalAlign: 'bottom' }}>
        <AnimatePresence initial={false} mode="popLayout">
          <motion.b
            key={m.lotNo}
            style={{ display: 'inline-block' }}
            initial={reduced ? { opacity: 0 } : { y: '100%' }}
            animate={reduced ? { opacity: 1 } : { y: 0 }}
            exit={reduced ? { opacity: 0 } : { y: '-100%' }}
            transition={{ duration: reduced ? 0.15 : 0.22, ease: EASE }}
          >
            {pad2(m.lotNo)}
          </motion.b>
        </AnimatePresence>
      </span>
      {!phone && <em className="mp-serif">of {m.lotTotal}</em>}
    </span>
    <span className="flex-1" />
    {!phone && <span className="mp-mast-label mp-mono">Price: {m.inc} tkn a bid</span>}
    <StatusTag status={m.status} paused={m.paused} short={phone} />
  </header>
);

/* ---------------------------------------------------------------------------
   Footer: next up + tally
   --------------------------------------------------------------------------- */
export const Footer: React.FC<{ m: StageModel }> = ({ m }) => (
  <footer className="mp-foot">
    <span className="mp-mono" style={{ color: 'var(--muted)' }}>Next up</span>
    <div className="mp-foot-next">
      {m.upcoming.slice(0, 4).map(ap => (
        <span key={ap.id}>
          <b>{pad2(ap.order_index + 1)}</b>
          <span className="mp-x-name">{shortName(ap.player?.full_name)}</span> <span className="mp-mono" style={{ fontSize: '.85em' }}>({ap.player?.position?.replace('_', '-')})</span>
        </span>
      ))}
      {m.upcoming.length === 0 && <span className="mp-serif" style={{ fontSize: '1.25em' }}>the pool is empty</span>}
    </div>
    <div className="mp-foot-tally mp-mono">
      <b>{pad2(m.soldCount)}</b> sold <span style={{ color: 'var(--muted)' }}>·</span> <b>{pad2(m.toGo)}</b> to go
    </div>
  </footer>
);

/* ---------------------------------------------------------------------------
   Ledger: ticket stubs for the bids on the in-ring player
   --------------------------------------------------------------------------- */
interface LedgerRow {
  key: string;
  kind: 'bid' | 'info' | 'purse' | 'returned';
  bid?: Bid;
  delta?: number | null;
  label?: string;
  value?: number;
  team?: Team;
}

export function ledgerRows(m: StageModel, rows: number): LedgerRow[] {
  if (m.leaving) return [{ key: 'returned', kind: 'returned' }];
  if (!m.player) return [];
  if (!m.bids.length) {
    // The form guide: what it costs to get in, and who can afford him.
    const rich = [...m.teams].sort((a, b) => walletLeft(b) - walletLeft(a)).slice(0, Math.max(0, rows - 3));
    return [
      { key: 'i-open', kind: 'info', label: 'Opening price', value: m.startingBid },
      { key: 'i-raise', kind: 'info', label: 'Each raise', value: m.inc },
      ...rich.map(t => ({ key: `p-${t.id}`, kind: 'purse' as const, team: t, value: walletLeft(t) })),
    ];
  }
  return m.bids.slice(0, rows).map((b, i) => {
    const older = m.bids[i + 1];
    const prev = older ? older.amount : m.startingBid;
    return { key: b.id, kind: 'bid', bid: b, delta: i === m.bids.length - 1 && !older ? null : b.amount - prev };
  });
}

const StubContent: React.FC<{ row: LedgerRow; top: boolean }> = ({ row, top }) => {
  const big = { scale: top && row.kind === 'bid' ? 1.3 : 1 };
  const bigT = { duration: 0.2, delay: 0.06, ease: EASE };
  if (row.kind === 'info') {
    return (
      <>
        <span className="mp-stub-label mp-mono">{row.label}</span>
        <span className="mp-stub-amt">
          <b>{row.value}</b>
        </span>
      </>
    );
  }
  if (row.kind === 'purse') {
    return (
      <>
        <span className="mp-stub-team">
          <Crest team={row.team} size="3.4vh" />
          <Fit className="mp-stub-name" max={undefined}>{row.team?.name ?? ''}</Fit>
        </span>
        <span className="mp-stub-amt">
          <b>{row.value}</b>
          <small className="mp-mono">left</small>
        </span>
      </>
    );
  }
  if (row.kind === 'returned') {
    return (
      <>
        <span className="mp-stub-amt">
          <b style={{ color: 'var(--mp-petrol)' }}>—</b>
        </span>
        <span className="mp-stub-name" style={{ color: 'var(--mp-petrol)' }}>Returned to pool</span>
      </>
    );
  }
  const b = row.bid!;
  return (
    <>
      <span className="mp-stub-amt">
        <motion.b initial={false} animate={big} transition={bigT}>{b.amount}</motion.b>
        {row.delta != null && row.delta > 0 && <small className="mp-delta" style={{ marginLeft: top ? '1.5em' : 0 }}>+{row.delta}</small>}
      </span>
      <span className="mp-stub-team">
        <Crest team={b.team} size={top ? '4.4vh' : '3.4vh'} />
        <span className="mp-stub-name" data-top={top ? '' : undefined}>{b.team?.name ?? 'Team'}</span>
      </span>
    </>
  );
};

const LedgerList: React.FC<{ rows: LedgerRow[]; m: StageModel; u: number; reduced: boolean }> = ({ rows, m, u, reduced }) => {
  const slotY = (i: number) => (i === 0 ? 0.125 * u : (1.25 + (i - 1)) * u);
  return (
    <motion.div
      className="absolute inset-0"
      exit="gone"
      variants={{ gone: { transition: { staggerChildren: reduced ? 0 : 0.04 } } }}
    >
      <AnimatePresence initial={false}>
        {rows.map((row, i) => (
          <motion.div
            key={row.key}
            className="mp-stub"
            style={{ height: u }}
            initial={reduced ? { opacity: 0, y: slotY(i) } : { opacity: 0, y: slotY(i) - u * 0.9, rotate: -3 }}
            animate={{ opacity: 1, y: slotY(i), rotate: 0 }}
            variants={{ gone: reduced ? { opacity: 0, transition: { duration: 0.15 } } : { y: slotY(i) + u * 2.2, rotate: 4, opacity: 0, transition: { duration: 0.24, ease: [0.5, 0, 0.9, 0.4] } } }}
            exit="gone"
            transition={
              reduced
                ? { duration: 0.15 }
                : i === 0
                  ? {
                      delay: row.kind === 'returned' ? 0.45 : 0.33,
                      y: { delay: row.kind === 'returned' ? 0.45 : 0.33, duration: 0.2, ease: EASE },
                      rotate: { delay: row.kind === 'returned' ? 0.45 : 0.33, duration: 0.32, ease: [0.3, 1.6, 0.5, 1] },
                      opacity: { delay: row.kind === 'returned' ? 0.45 : 0.33, duration: 0.06 },
                    }
                  : { delay: 0.06, duration: 0.2, ease: EASE }
            }
          >
            <StubContent row={row} top={i === 0} />
          </motion.div>
        ))}
      </AnimatePresence>
    </motion.div>
  );
};

export const Ledger: React.FC<{ m: StageModel; rows?: number; reduced: boolean }> = ({ m, rows = 7, reduced }) => {
  const ref = useRef<HTMLDivElement>(null);
  const [h, setH] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setH(el.clientHeight));
    ro.observe(el);
    setH(el.clientHeight);
    return () => ro.disconnect();
  }, []);
  const u = h / (rows + 0.25);
  const list = ledgerRows(m, rows);
  const listKey = m.player?.id ?? 'empty';
  return (
    <div className="mp-ledger" ref={ref}>
      {u > 0 && (
        <>
          {list.length > 0 && (
            <div className="mp-edge" style={{ height: u * 1.25, background: list[0].kind === 'bid' ? fillOf(list[0].bid?.team) : list[0].kind === 'returned' ? 'var(--mp-petrol)' : 'var(--ink)' }} />
          )}
          {Array.from({ length: rows - 1 }).map((_, i) => (
            <div key={i} className="mp-perf" style={{ top: (1.25 + i) * u }} />
          ))}
          <AnimatePresence initial={false}>
            <LedgerList key={listKey} rows={list} m={m} u={u} reduced={reduced} />
          </AnimatePresence>
        </>
      )}
    </div>
  );
};

/* ---------------------------------------------------------------------------
   The Kitty: team budgets
   --------------------------------------------------------------------------- */
export const Kitty: React.FC<{ teams: Team[]; leaderId?: string | null; maxSquad: number; budget: number; large?: boolean }> = ({ teams, leaderId, maxSquad, budget, large }) => (
  <div className="mp-kitty" data-large={large ? '' : undefined}>
    {teams.map(t => {
      const left = walletLeft(t);
      const alloc = t.wallet?.allocated_tokens || budget || 1;
      return (
        <div key={t.id} className="mp-kitty-row" data-lead={t.id === leaderId ? '' : undefined}>
          {t.id === leaderId && <span className="mp-leads mp-mono">Leads</span>}
          <Crest team={t} size={large ? '6vh' : '3.6vh'} />
          <div style={{ minWidth: 0 }}>
            <div className="mp-kitty-name mp-mono">
              <span>{t.name}</span>
              <span style={{ color: 'var(--muted)' }}>{memberCount(t)}/{maxSquad}</span>
            </div>
            <div className="mp-kitty-bar">
              <motion.i
                style={{ background: t.id === leaderId ? 'var(--mp-verm)' : 'var(--ink)' }}
                initial={false}
                animate={{ scaleX: Math.max(0, Math.min(1, left / alloc)) }}
                transition={{ duration: 0.4, ease: EASE }}
              />
            </div>
            {large && (
              <div className="mp-pips" aria-label={`${memberCount(t)} of ${maxSquad} signed`}>
                {Array.from({ length: maxSquad }).map((_, i) => (
                  <i key={i} data-on={i < memberCount(t) ? '' : undefined} />
                ))}
                <span className="mp-mono">spent {(t.wallet?.spent_tokens ?? 0)}</span>
              </div>
            )}
          </div>
          <span className="mp-kitty-val">{left}</span>
        </div>
      );
    })}
  </div>
);

/* ---------------------------------------------------------------------------
   Timer: the gutter ruler (vertical) or the phone ruler (horizontal)
   --------------------------------------------------------------------------- */
const TICKS = 30;

const Ticks = memo<{ ripple: number; reduced: boolean; horizontal?: boolean }>(({ ripple, reduced, horizontal }) => (
  <>
    {Array.from({ length: TICKS }).map((_, i) => {
      const long = i % 5 === 0;
      const pos = `${((i + 0.5) / TICKS) * 100}%`;
      return (
        <motion.i
          key={`${ripple}-${i}`}
          className="mp-tick"
          style={horizontal ? { left: pos, height: long ? '55%' : '30%' } : { top: pos, width: long ? '100%' : '42%' }}
          initial={reduced || ripple === 0 ? false : horizontal ? { scaleY: 0 } : { scaleX: 0 }}
          animate={horizontal ? { scaleY: 1 } : { scaleX: 1 }}
          transition={{ delay: i * 0.006, duration: 0.09, ease: EASE }}
        />
      );
    })}
  </>
));
Ticks.displayName = 'Ticks';

/** Delay the visible refill by 420ms after a bid (choreography) and count ripples. */
export function useDisplayedEnds(endsAt: number | null, reduced: boolean) {
  const [shown, setShown] = useState(endsAt);
  const [ripple, setRipple] = useState(0);
  const shownRef = useRef(endsAt);
  useEffect(() => {
    if (endsAt === shownRef.current) return;
    const prev = shownRef.current;
    const apply = () => {
      shownRef.current = endsAt;
      setShown(endsAt);
      if (endsAt != null) setRipple(r => r + 1);
    };
    if (!reduced && endsAt != null && prev != null && endsAt > prev) {
      const t = window.setTimeout(apply, 420);
      return () => window.clearTimeout(t);
    }
    apply();
  }, [endsAt, reduced]);
  return { shown, ripple };
}

export function useFrozenLeft(endsAt: number | null, paused: boolean) {
  const left = useCountdown(paused ? null : endsAt);
  const last = useRef<number | null>(null);
  if (!paused) last.current = left;
  return paused ? last.current : left;
}

export const Gutter: React.FC<{ endsAt: number | null; total: number; paused: boolean; idle: boolean; reduced: boolean }> = ({
  endsAt,
  total,
  paused,
  idle,
  reduced,
}) => {
  const { shown, ripple } = useDisplayedEnds(idle ? null : endsAt, reduced);
  const left = useFrozenLeft(shown, paused);
  const frac = left == null ? 0 : Math.max(0, Math.min(1, left / total));
  const secs = left == null ? null : Math.ceil(left);
  const last10 = secs != null && secs <= 10 && secs > 0 && !paused;
  const spine = idle
    ? 'Between lots · between lots · between lots'
    : paused
      ? 'Play suspended · play suspended'
      : last10
        ? `Last ${secs} seconds · last ${secs} seconds`
        : `${total} seconds on the clock`;
  const cut = `inset(${((1 - frac) * 100).toFixed(2)}% 0 0 0)`;
  return (
    <div className="mp-gutter" data-idle={idle ? '' : undefined} aria-hidden>
      <div className="mp-gutter-top">
        {!idle && (
          <div className="mp-ruler">
            <div className="mp-ruler-bar" data-hot={last10 ? '' : undefined} style={{ transform: `scaleY(${frac})` }} />
            {paused && <div className="mp-ruler-hatch" />}
            <Ticks ripple={ripple} reduced={reduced} />
          </div>
        )}
        <div className="mp-spine">
          <span className="mp-mono">{spine}</span>
        </div>
        {!idle && (
          <div className="mp-spine mp-spine-knock" style={{ clipPath: cut }}>
            <span className="mp-mono">{spine}</span>
          </div>
        )}
      </div>
      <div />
    </div>
  );
};

/** The room clock: seconds left at display size, in the bid band. */
export const BigClock: React.FC<{ endsAt: number | null; paused: boolean; reduced: boolean }> = ({ endsAt, paused, reduced }) => {
  const { shown } = useDisplayedEnds(endsAt, reduced);
  const left = useFrozenLeft(shown, paused);
  const secs = left == null ? null : Math.ceil(left);
  const hot = secs != null && secs <= 10 && !paused;
  const pulse = secs != null && secs <= 5 && secs > 0 && !paused && !reduced;
  return (
    <div className="mp-clock" data-hot={hot ? '' : undefined} data-paused={paused ? '' : undefined}>
      <motion.b
        key={pulse ? secs : 'still'}
        initial={pulse ? { scale: 1.08 } : false}
        animate={{ scale: 1 }}
        transition={{ duration: 0.12, ease: [0.2, 0.9, 0.25, 1] }}
      >
        {secs == null ? '—' : pad2(secs)}
      </motion.b>
      <span className="mp-clock-unit">
        <em className="mp-serif">sec</em>
        <small className="mp-mono">{paused ? 'held' : 'left'}</small>
      </span>
    </div>
  );
};

export const PhoneTimer: React.FC<{ endsAt: number | null; total: number; paused: boolean; idle: boolean; reduced: boolean }> = ({ endsAt, total, paused, idle, reduced }) => {
  const { shown, ripple } = useDisplayedEnds(idle ? null : endsAt, reduced);
  const left = useFrozenLeft(shown, paused);
  const frac = left == null ? 0 : Math.max(0, Math.min(1, left / total));
  const secs = left == null ? null : Math.ceil(left);
  const last10 = secs != null && secs <= 10;
  return (
    <div className="flex items-center gap-2" style={{ margin: '6px 14px 0' }}>
      <div className="mp-p-timer flex-1" style={{ margin: 0 }}>
        <div className="mp-ruler-bar" style={{ transform: `scaleX(${frac})` }} />
        {last10 && <div className="mp-ruler-over" style={{ transform: `scaleX(${frac})` }} />}
        {paused && <div className="mp-ruler-hatch" />}
        <Ticks ripple={ripple} reduced={reduced} horizontal />
      </div>
      <motion.b
        key={secs != null && secs <= 5 ? secs : 'n'}
        className="mp-x font-display"
        style={{ fontWeight: 900, fontSize: secs != null && secs <= 5 ? 34 : 22, lineHeight: 1, minWidth: '2.2ch', textAlign: 'right', color: last10 ? 'var(--mp-verm)' : undefined }}
        initial={reduced ? false : { scale: 1.15 }}
        animate={{ scale: 1 }}
        transition={{ duration: 0.12 }}
      >
        {secs == null ? '—' : secs}
      </motion.b>
    </div>
  );
};

/* ---------------------------------------------------------------------------
   Current bid value: reprint, ghost, highlighter
   --------------------------------------------------------------------------- */
/** Reprint delay: 300ms after a bid (choreography), near-instant when bids land on top of each other. */
function useReprintDelay(amount: number, reduced: boolean) {
  const last = useRef({ amount, at: 0, d: 0.3 });
  if (last.current.amount !== amount) {
    const now = performance.now();
    last.current = { amount, at: now, d: now - last.current.at < 650 ? 0.03 : 0.3 };
  }
  return reduced ? 0 : last.current.d;
}

export const BidValue: React.FC<{ amount: number; reduced: boolean; className: string; muted?: boolean; hl?: boolean }> = ({ amount, reduced, className, muted, hl = true }) => {
  const d = useReprintDelay(amount, reduced);
  return (
    <>
      <span className={className} style={{ visibility: 'hidden', paddingRight: '0.08em' }} aria-hidden>
        {amount}
      </span>
      <AnimatePresence initial={false} custom={d}>
        <motion.span
          key={`hl-${amount}`}
          className="mp-hl"
          style={{ left: 0, right: 0, bottom: '6%', height: '42%' }}
          initial={reduced ? { opacity: 0 } : { clipPath: 'inset(0 100% 0 0)' }}
          animate={reduced ? { opacity: hl ? 1 : 0 } : { clipPath: hl ? 'inset(0 0% 0 0)' : 'inset(0 100% 0 0)' }}
          variants={{ out: (dd: number) => ({ opacity: 0, transition: { duration: 0.06, delay: dd } }) }}
          exit="out"
          transition={reduced ? { duration: 0.15 } : { delay: d, duration: 0.2, ease: EASE }}
        />
      </AnimatePresence>
      <AnimatePresence initial={false}>
        <motion.span
          key={`g-${amount}`}
          className={`${className} mp-bid-ghost`}
          aria-hidden
          initial={reduced ? { opacity: 0 } : { opacity: 0, x: 6, y: 6 }}
          animate={{ opacity: reduced ? 0 : 1, x: 0, y: 0 }}
          exit={{ opacity: 0, transition: { duration: 0 } }}
          transition={reduced ? { duration: 0 } : { opacity: { delay: d, duration: 0 }, x: { delay: d + 0.26, duration: 0.04 }, y: { delay: d + 0.26, duration: 0.04 } }}
        >
          {amount}
        </motion.span>
      </AnimatePresence>
      <AnimatePresence initial={false} custom={d}>
        <motion.span
          key={amount}
          className={className}
          style={{ position: 'absolute', left: 0, top: 0, color: muted ? 'var(--muted)' : undefined }}
          initial={reduced ? { opacity: 0 } : { y: '100%' }}
          animate={reduced ? { opacity: 1 } : { y: '0%' }}
          variants={{ out: (dd: number) => (reduced ? { opacity: 0, transition: { duration: 0.15 } } : { y: '-100%', transition: { delay: dd, duration: 0.18, ease: EASE } }) }}
          exit="out"
          transition={reduced ? { duration: 0.15 } : { delay: d, duration: 0.18, ease: EASE }}
        >
          {amount}
        </motion.span>
      </AnimatePresence>
    </>
  );
};

/** "held by" line with the knock-off strike-through. */
export const HeldBy: React.FC<{ m: StageModel; reduced: boolean; crest?: string; plate?: boolean }> = ({ m, reduced, crest = '5.2vh', plate }) => {
  const key = m.leaving ? 'gone' : m.leader?.id ?? 'none';
  if (plate) return <LeaderPlate m={m} reduced={reduced} k={key} />;
  return (
    <div className="mp-held-clip">
    <AnimatePresence initial={false}>
      <motion.div
        key={key}
        className="mp-held-line"
        initial={reduced ? { opacity: 0 } : { y: '-60%', opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        exit={reduced ? { opacity: 0, transition: { duration: 0.15 } } : { y: '70%', opacity: 0, transition: { delay: 0.16, duration: 0.18, ease: [0.5, 0, 0.9, 0.4] } }}
        transition={reduced ? { duration: 0.15 } : { delay: 0.34, duration: 0.2, ease: EASE }}
      >
        {m.leader && !m.leaving ? (
          <>
            <small className="mp-mono">held by</small>
            <div className="mp-held-by" style={{ position: 'relative' }}>
              <Crest team={m.leader} size={crest} />
              <Fit className="mp-held-name">{m.leader.name}</Fit>
              <motion.i className="mp-strike" initial={{ scaleX: 0 }} exit={reduced ? undefined : { scaleX: 1, transition: { duration: 0.14, ease: EASE } }} />
            </div>
          </>
        ) : m.leaving ? (
          <span className="mp-held-unit mp-serif" style={{ color: 'var(--mp-petrol)' }}>returned to the pool</span>
        ) : (
          <span className="mp-held-unit mp-serif" style={{ color: 'var(--muted)' }}>awaiting the opening bid</span>
        )}
      </motion.div>
    </AnimatePresence>
    </div>
  );
};

/** Desktop leader lockup: a flat team-colour ticket stub, notched left edge. */
const LeaderPlate: React.FC<{ m: StageModel; reduced: boolean; k: string }> = ({ m, reduced, k }) => (
  <div className="mp-plate-clip">
    <AnimatePresence initial={false}>
      <motion.div
        key={k}
        className="mp-plate-line"
        initial={reduced ? { opacity: 0 } : { y: '-70%', opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        exit={reduced ? { opacity: 0, transition: { duration: 0.15 } } : { y: '80%', opacity: 0, transition: { delay: 0.16, duration: 0.18, ease: [0.5, 0, 0.9, 0.4] } }}
        transition={reduced ? { duration: 0.15 } : { delay: 0.34, duration: 0.2, ease: EASE }}
      >
        {m.leader && !m.leaving ? (
          <div className="mp-plate" style={{ background: fillOf(m.leader), color: inkOn(m.leader) }}>
            <Crest team={m.leader} size="10vh" />
            <div className="mp-plate-text">
              <small className="mp-mono">Held by</small>
              <Fit className="mp-plate-name">{m.leader.name}</Fit>
            </div>
            <motion.i className="mp-strike" style={{ top: '58%' }} initial={{ scaleX: 0 }} exit={reduced ? undefined : { scaleX: 1, transition: { duration: 0.14, ease: EASE } }} />
          </div>
        ) : m.leaving ? (
          <span className="mp-plate-note mp-serif" style={{ color: 'var(--mp-petrol)' }}>returned to the pool</span>
        ) : (
          <span className="mp-plate-note">
            <em className="mp-serif">awaiting the opening bid</em>
            <small className="mp-mono">raise {m.inc}</small>
          </span>
        )}
      </motion.div>
    </AnimatePresence>
  </div>
);

/* ---------------------------------------------------------------------------
   Stats
   --------------------------------------------------------------------------- */
const STAT_LABEL: Record<string, string> = { pace: 'Pace', shooting: 'Shoot', passing: 'Pass', defense: 'Def', physical: 'Phys' };

export function statsOf(p: Player | null): [string, number][] {
  if (!p?.stats) return [];
  return Object.entries(p.stats)
    .filter((e): e is [string, number] => typeof e[1] === 'number' && e[1] > 0)
    .slice(0, 6)
    .map(([k, v]) => [STAT_LABEL[k] ?? k, v]);
}

export const Stats: React.FC<{ stats: [string, number][]; reduced: boolean; playerKey: string }> = ({ stats, reduced, playerKey }) => {
  const top = useMemo(() => Math.max(...stats.map(s => s[1])), [stats]);
  return (
    <div className="mp-stats">
      {stats.map(([k, v], i) => (
        <div key={k} className="mp-stat">
          <span className="mp-mono">{k}</span>
          <b>{v}</b>
          <span className="mp-stat-bar" data-top={v === top ? '' : undefined}>
            <motion.i
              key={playerKey}
              initial={reduced ? false : { scaleX: 0 }}
              animate={{ scaleX: v / 100 }}
              transition={{ delay: 0.1 + i * 0.04, duration: 0.3, ease: EASE }}
            />
          </span>
        </div>
      ))}
    </div>
  );
};

/* ---------------------------------------------------------------------------
   Paused tape
   --------------------------------------------------------------------------- */
export const Tape: React.FC<{ style: React.CSSProperties; reduced: boolean; delay?: number; level?: boolean }> = ({ style, reduced, delay = 0, level }) => (
  <motion.div
    className="mp-tape"
    style={{ ...style, rotate: level ? 0 : -3 }}
    initial={reduced ? { opacity: 0 } : { clipPath: 'inset(0 100% 0 0)' }}
    animate={reduced ? { opacity: 1 } : { clipPath: 'inset(0 0% 0 0)' }}
    exit={reduced ? { opacity: 0 } : { clipPath: 'inset(0 0 0 100%)' }}
    transition={{ duration: reduced ? 0.15 : 0.26, delay: reduced ? 0 : delay, ease: EASE }}
  >
    <span>{'Play suspended · '.repeat(12)}</span>
  </motion.div>
);
