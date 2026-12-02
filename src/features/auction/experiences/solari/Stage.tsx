import React, { memo, useEffect, useMemo, useRef, useState } from 'react';
import type { AuctionPlayer, Bid, Player } from '@/types/database.types';
import type { StageProps } from '../types';
import { BlankCtx, Fit, FlapRow, ReducedCtx, Silk, boardName, later, tilesEm, useBox, useVh } from './Flap';
import {
  AMBER,
  BudgetCell,
  BudgetChip,
  ClockTiles,
  Crest,
  INK_DIM,
  LeaderPlate,
  Photo,
  TimerSegs,
  bidText,
  nameLines,
  pad4,
  posLabel,
  statList,
  two,
  useHeldBudget,
  useIsPhone,
  type HoldBudget,
} from './parts';

const ROWS = 6;
const TEAM_COLS = 14;
const NAME_COLS = 12;

// ------------------------------------------------------------------ stream (bid ledger)
interface RowItem {
  key: string;
  bid: Bid | null;
  seq: number;
}

/** Rows keyed by bid id (they slide down); on a new lot they flip to blank in a wave, then clear. */
function useStreamRows(bids: Bid[], keep: number): RowItem[] {
  const ids = bids.slice(0, keep).map(b => b.id).join('|');
  const make = (list: Bid[]) => list.slice(0, keep).map((b, i) => ({ key: b.id, bid: b, seq: list.length - i }));
  const [rows, setRows] = useState<RowItem[]>(() => make(bids));
  const latest = useRef(bids);
  latest.current = bids;
  useEffect(() => {
    const next = make(latest.current);
    if (next.length === 0) {
      setRows(rs => (rs.some(r => r.bid) ? rs.map(r => ({ ...r, bid: null })) : rs));
      return later(900, () => setRows([]));
    }
    setRows(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ids, keep]);
  return rows;
}

/** Row width in em of the tile font: seq, flag, team, value. */
const ROW_EM = 1.5 + 1 + 0.25 + tilesEm(TEAM_COLS) + 0.45 + tilesEm(4) + 0.5;

const StreamRow = memo(function StreamRow({
  bid,
  seq,
  index,
  rows,
  newest,
  fresh,
}: {
  bid: Bid | null;
  seq: number;
  index: number;
  rows: number;
  newest: boolean;
  fresh: boolean;
}) {
  const team = bid?.team ?? null;
  const live = bid && index < rows;
  const y = index / rows;
  const base = fresh ? 120 : 0;
  const blankDelay = bid ? 0 : index * 45;
  return (
    <div
      className="sf-srow flex items-center"
      style={{
        height: `${100 / rows}%`,
        transform: `translateY(${index * 100}%)`,
        paddingLeft: '0.25em',
        background: 'var(--bg)',
        borderBottom: '1px solid var(--line)',
      }}
    >
      <span style={{ opacity: newest ? 1 : 0.6, display: 'flex', alignItems: 'center' }}>
        <span className="sf-plain" style={{ width: '1.5em', fontSize: '0.5em', color: 'var(--muted)', paddingLeft: '0.1em' }}>
          {live ? two(seq) : ''}
        </span>
        <span style={{ width: '1em', height: '1em', display: 'inline-flex' }}>
          {live && team ? <Crest team={team} /> : <span className="inline-block w-full h-full" style={{ background: 'var(--flap)', borderRadius: 2 }} />}
        </span>
        <span style={{ width: '0.25em' }} />
        <FlapRow
          text={live ? boardName(team?.name) : ''}
          length={TEAM_COLS}
          delay={live ? base : blankDelay}
          stagger={live ? 22 : 8}
          steps={0}
          weight={6}
          wave={[0.12, y]}
        />
        <span style={{ width: '0.45em' }} />
        <FlapRow
          text={live ? pad4(bid!.amount) : ''}
          length={4}
          kind="digits"
          delay={live ? base + 60 : blankDelay + 30}
          stagger={30}
          ink={newest ? AMBER : 'var(--ink)'}
          weight={7}
          wave={[0.3, y]}
        />
      </span>
    </div>
  );
});

const GhostTiles: React.FC<{ n: number }> = ({ n }) => (
  <span className="sf-row" aria-hidden="true">
    {Array.from({ length: n }, (_, i) => (
      <span key={i} className="sf-tile">
        <span className="sf-h sf-t" />
        <span className="sf-h sf-b" />
      </span>
    ))}
  </span>
);

const GhostRow = memo(function GhostRow({ rows }: { rows: number }) {
  return (
    <div className="flex items-center" style={{ height: `${100 / rows}%`, paddingLeft: '0.25em', borderBottom: '1px solid var(--line)', opacity: 0.6 }}>
      <span style={{ width: '0.75em' }} />
      <span className="inline-block" style={{ width: '1em', height: '1em', background: 'var(--flap)', borderRadius: 2 }} />
      <span style={{ width: '0.25em' }} />
      <GhostTiles n={TEAM_COLS} />
      <span style={{ width: '0.45em' }} />
      <GhostTiles n={4} />
    </div>
  );
});

const Stream: React.FC<{ bids: Bid[]; rows: number }> = ({ bids, rows }) => {
  const items = useStreamRows(bids, rows + 1);
  const seen = useRef(new Set<string>());
  const fresh = new Set<string>();
  items.forEach(it => {
    if (!seen.current.has(it.key)) fresh.add(it.key);
  });
  useEffect(() => {
    items.forEach(it => seen.current.add(it.key));
  });
  return (
    <div className="relative h-full overflow-hidden">
      <div className="absolute inset-0 flex flex-col">
        {Array.from({ length: rows }, (_, i) => (
          <GhostRow key={i} rows={rows} />
        ))}
      </div>
      {items.map((it, i) => (
        <StreamRow
          key={it.key}
          bid={it.bid}
          seq={it.seq}
          index={i}
          rows={rows}
          newest={i === 0 && Boolean(it.bid)}
          fresh={fresh.has(it.key) && seen.current.size > 0}
        />
      ))}
    </div>
  );
};

// ------------------------------------------------------------------ hero
const Hero: React.FC<{ player: Player; stamp: boolean; phone?: boolean; reduced: boolean }> = ({ player, stamp, phone, reduced }) => {
  const stats = statList(player);
  const { lines, cols: needed } = nameLines(player.full_name, phone ? 0 : NAME_COLS);
  const cols = phone ? needed : Math.max(NAME_COLS, needed);
  const [infoRef, info] = useBox<HTMLDivElement>();
  const vh = useVh();
  const w = info.w || 1;
  const metaBits = [posLabel(player.position), player.player_number != null ? `NO ${player.player_number}` : '', `OVR ${player.rating}`].filter(Boolean);

  if (phone) {
    return (
      <div className="h-full min-h-0 grid" style={{ gridTemplateColumns: '40% minmax(0,1fr)', gap: 12 }} data-sf-slat="phone">
        <Photo player={player} grey={stamp} reduced={reduced} style={{ height: '100%', width: '100%' }} />
        <div ref={infoRef} className="min-w-0 min-h-0 flex flex-col justify-center" style={{ gap: 10 }}>
          <div className="flex flex-col" style={{ gap: '0.07em', fontSize: Math.min(6.5 * vh, w / tilesEm(cols)) }}>
            <FlapRow text={lines[0] ?? ''} length={cols} weight={6} wave={[0.5, 0.1]} label={player.full_name} />
            {lines[1] && <FlapRow text={lines[1]} length={cols} delay={60} weight={6} wave={[0.5, 0.15]} label="" />}
          </div>
          <span className="sf-plain" style={{ fontSize: 15, color: 'var(--ink)' }}>
            {[posLabel(player.position), `OVR ${player.rating}`].join(' · ')}
          </span>
          {player.nickname && (
            <span className="sf-plain" style={{ fontSize: 13, color: 'var(--muted)', fontWeight: 500 }}>
              “{player.nickname}”
            </span>
          )}
        </div>
      </div>
    );
  }

  // one fixed module: 12 x 2 tiles sized to the column, first name on row 1, the rest on row 2
  const nameF = Math.min(8.5 * vh, w / tilesEm(cols));
  const statF = Math.min(6 * vh, w * 0.075);
  return (
    <div className="h-full min-h-0 grid" style={{ gridTemplateColumns: 'auto minmax(0,1fr)', columnGap: '1.6vw' }}>
      <Photo player={player} grey={stamp} reduced={reduced} style={{ height: '100%', aspectRatio: '4 / 5' }} />
      <div ref={infoRef} className="min-w-0 min-h-0 flex flex-col justify-between">
        <div className="flex flex-col" style={{ gap: '1.2vh' }}>
          <Silk>Player</Silk>
          <div className="flex flex-col" style={{ gap: '0.07em', fontSize: nameF }}>
            <FlapRow text={lines[0] ?? ''} length={cols} weight={6} wave={[0.5, 0.08]} label={player.full_name} />
            <FlapRow text={lines[1] ?? ''} length={cols} delay={60} weight={6} wave={[0.5, 0.18]} label="" />
          </div>
        </div>
        <div className="flex flex-col" style={{ gap: '1.3vh' }} data-sf-slat="board">
          <div className="flex items-baseline" style={{ gap: '1.4vw' }}>
            <span className="sf-plain" style={{ fontSize: 'clamp(16px, 3.4vh, 38px)', color: 'var(--ink)' }}>
              {metaBits.join('  ·  ')}
            </span>
            {player.nickname && (
              <span className="sf-plain" style={{ fontSize: 'clamp(14px, 2.6vh, 30px)', color: 'var(--muted)', fontWeight: 500 }}>
                “{player.nickname}”
              </span>
            )}
          </div>
          {stats.length > 0 && (
            <div className="flex" style={{ gap: '1.8vw' }}>
              {stats.map(([k, v], i) => (
                <div key={k} className="flex flex-col" style={{ gap: '0.7vh' }}>
                  <Silk>{k}</Silk>
                  <span style={{ fontSize: statF }}>
                    <FlapRow text={String(v)} length={2} kind="digits" delay={240 + i * 60} weight={6} wave={[0.5 + i * 0.04, 0.44]} />
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

// ------------------------------------------------------------------ bid value
const BidValue: React.FC<{ value: number | null; stamp: boolean; sweepKey: string | null; size: number }> = ({ value, stamp, sweepKey, size }) => {
  const b = bidText(value);
  const width = tilesEm(3) * size;
  if (stamp) {
    // UNSOLD flips onto the bid tiles, paper white
    return (
      <div className="relative flex items-center" style={{ height: size, minWidth: width }}>
        <span style={{ fontSize: width / tilesEm(6) }}>
          <FlapRow text="UNSOLD" length={6} weight={7} stagger={45} label="Unsold" />
        </span>
      </div>
    );
  }
  return (
    <div className="relative flex items-end" style={{ fontSize: size, gap: '0.1em' }}>
      <FlapRow
        text={b.text}
        length={b.len}
        kind="digits"
        delay={200}
        stagger={30}
        ink={AMBER}
        weight={7}
        wave={[0.45, 0.8]}
        label={`${value ?? 0} tokens`}
      />
      <span className="sf-label" style={{ paddingBottom: '0.3em' }}>
        Tkn
      </span>
      {sweepKey && <span key={sweepKey} className="sf-sweep" style={{ bottom: '-0.035em' }} aria-hidden="true" />}
    </div>
  );
};

// ------------------------------------------------------------------ idle: a departures table
const IdleBoard: React.FC<{
  lots: { ap: AuctionPlayer; lot: number }[];
  sold: number;
  total: number;
  status: string | undefined;
  reduced: boolean;
  phone: boolean;
}> = ({ lots, sold, total, status, reduced, phone }) => {
  const [ref, box] = useBox<HTMLDivElement>();
  const { w, h } = box;
  // columns: LOT / PLAYER / POS / OVR / OPENS / STATUS (phone: LOT / PLAYER / OVR)
  const colDefs = phone
    ? [
        { key: 'lot', head: 'Lot', n: 2 },
        { key: 'name', head: 'Player', n: 11 },
        { key: 'ovr', head: 'Ovr', n: 2 },
      ]
    : [
        { key: 'lot', head: 'Lot', n: 2 },
        { key: 'name', head: 'Player', n: 16 },
        { key: 'pos', head: 'Pos', n: 3 },
        { key: 'ovr', head: 'Ovr', n: 2 },
        { key: 'opens', head: 'Opens', n: 3 },
        { key: 'status', head: 'Status', n: 4 },
      ];
  const GAP = 0.55;
  const rowEm = colDefs.reduce((a, c) => a + tilesEm(c.n), 0) + GAP * (colDefs.length - 1);
  const nRows = 6;
  // the table and the wordmark share one right edge
  let f = Math.min((h * 0.66) / (nRows * 1.18 + 1), w / rowEm);
  let fw = (rowEm * f) / tilesEm(14);
  if (fw > h * 0.2) {
    fw = h * 0.2;
    f = (fw * tilesEm(14)) / rowEm;
  }

  const closed = lots.length === 0;
  const cells = (ap: AuctionPlayer, lot: number, i: number): Record<string, string> => {
    const p = ap.player;
    const parts = (p?.full_name ?? '').toUpperCase().split(' ');
    const name = phone && parts.length > 1 ? `${parts[0][0]}. ${parts.slice(1).join(' ')}` : parts.join(' ');
    return {
      lot: two(lot),
      name,
      pos: posLabel(p?.position),
      ovr: String(p?.rating ?? ''),
      opens: String(ap.starting_bid ?? ''),
      status: i === 0 ? 'NEXT' : '',
    };
  };

  const [stray, setStray] = useState<{ row: number; col: number; n: number } | null>(null);
  useEffect(() => {
    if (reduced) return;
    const t = window.setInterval(() => {
      setStray(s => ({ row: Math.floor(Math.random() * nRows), col: Math.floor(Math.random() * 16), n: (s?.n ?? 0) + 1 }));
    }, 6000);
    return () => window.clearInterval(t);
  }, [reduced]);

  return (
    <div ref={ref} className="h-full w-full min-h-0 flex flex-col justify-center items-center">
      {w > 0 && (
        <div className="flex flex-col" style={{ gap: Math.max(8, h * 0.03), width: rowEm * f }}>
          <div className="flex items-end justify-between">
            <Silk>Departures · Auction board</Silk>
            <Silk>{total ? `${two(sold)} / ${two(total)} sold` : ''}</Silk>
          </div>
          <div style={{ fontSize: fw }}>
            <FlapRow text="TINKERFOOTBALL" length={14} weight={7} stagger={50} />
          </div>
          <div className="sf-dbl" />
          {closed ? (
            <div className="flex flex-col" style={{ fontSize: f, gap: '0.18em' }}>
              <FlapRow text={status === 'completed' ? 'AUCTION CLOSED' : 'POOL COMPLETE'} length={Math.floor(rowEm / 0.71)} weight={7} ink={AMBER} />
              <FlapRow text={`${two(sold)} PLAYERS SOLD`} length={Math.floor(rowEm / 0.71)} delay={60} weight={6} />
            </div>
          ) : (
            <div className="flex flex-col" style={{ fontSize: f, gap: '0.18em' }}>
              <div className="flex" style={{ gap: `${GAP}em`, paddingBottom: '0.08em' }}>
                {colDefs.map(c => (
                  <span key={c.key} style={{ width: `${tilesEm(c.n)}em` }}>
                    <Silk>{c.head}</Silk>
                  </span>
                ))}
              </div>
              {Array.from({ length: nRows }, (_, i) => {
                const it = lots[i];
                const v = it ? cells(it.ap, it.lot, i) : null;
                const ink = i === 0 ? AMBER : i < 3 ? 'var(--ink)' : INK_DIM;
                return (
                  <div key={i} className="flex" style={{ gap: `${GAP}em` }}>
                    {colDefs.map((c, ci) => (
                      <FlapRow
                        key={c.key}
                        text={v ? v[c.key] : ''}
                        length={c.n}
                        align={c.key === 'opens' || c.key === 'ovr' ? 'right' : 'left'}
                        kind={c.key === 'name' || c.key === 'pos' || c.key === 'status' ? 'alpha' : 'digits'}
                        delay={200 + i * 70 + ci * 40}
                        stagger={26}
                        weight={i === 0 ? 7 : 6}
                        ink={ink}
                        stray={stray && stray.row === i && c.key === 'name' ? { col: stray.col % c.n, n: stray.n } : null}
                      />
                    ))}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

function HeaderClock({ style }: { style?: React.CSSProperties }) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    let t = 0;
    const tick = () => {
      setNow(new Date());
      t = window.setTimeout(tick, 1000 - (Date.now() % 1000) + 5);
    };
    t = window.setTimeout(tick, 1000 - (Date.now() % 1000) + 5);
    return () => window.clearTimeout(t);
  }, []);
  return <span className="sf-plain" style={style}>{`${two(now.getHours())}:${two(now.getMinutes())}:${two(now.getSeconds())}`}</span>;
}

// ------------------------------------------------------------------ stage
export const SolariStage: React.FC<StageProps> = ({ live, activeEvent, reducedMotion, kiosk }) => {
  const phone = useIsPhone();
  const vh = useVh();
  const { auction, settings, teams } = live;

  const soldEv = activeEvent?.type === 'sold' ? activeEvent : null;
  const unsoldEv = activeEvent?.type === 'unsold' ? activeEvent : null;
  const ceremony = soldEv ?? unsoldEv;

  const [unsoldBlank, setUnsoldBlank] = useState(false);
  useEffect(() => {
    setUnsoldBlank(false);
    if (!unsoldEv) return;
    return later(1750, () => setUnsoldBlank(true));
  }, [unsoldEv?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const player = ceremony ? ceremony.player : live.currentPlayer;
  const leader = ceremony ? null : live.currentBidderTeam;
  const stamp = Boolean(unsoldEv) && !unsoldBlank;
  const blank = Boolean(soldEv) || (Boolean(unsoldEv) && unsoldBlank);
  const held = auction?.status === 'paused';

  const lotIdx = player ? live.auctionPlayers.findIndex(ap => ap.player_id === player.id) : -1;
  const upcomingLots = live.upcoming.slice(0, 6).map(ap => ({ ap, lot: live.auctionPlayers.findIndex(x => x.id === ap.id) + 1 }));
  const lot = two(player ? lotIdx + 1 : upcomingLots[0]?.lot ?? 0);
  const total = live.auctionPlayers.length;

  const bids = ceremony ? [] : live.currentBids;
  const sweepKey = activeEvent?.type === 'bid' && !reducedMotion ? activeEvent.id : null;

  const hold: HoldBudget | null = useMemo(
    () => (soldEv && soldEv.team && !reducedMotion ? { teamId: soldEv.team.id, price: soldEv.price, until: soldEv.at + 2600 } : null),
    [soldEv, reducedMotion]
  );
  const budgetOf = useHeldBudget(hold);
  const maxSquad = settings?.max_squad_size ?? 10;
  const budget = settings?.token_budget_per_team ?? 1000;
  const activeTeamId = soldEv?.team?.id ?? leader?.id ?? null;

  const statusText = held ? 'HELD' : auction?.status === 'active' ? 'LIVE' : auction?.status === 'completed' ? 'DONE' : 'WAIT';
  const value = auction?.current_bid ?? null;
  const bidLabel = stamp ? 'No sale' : leader ? 'Current bid' : 'Opening bid';

  const header = !kiosk && (
    <header className="flex items-center justify-between" style={{ padding: phone ? '0 16px' : '0 1.6vw' }}>
      <span className="flex items-baseline" style={{ gap: '0.8em' }}>
        <span className="sf-plain" style={{ fontWeight: 700, letterSpacing: '0.12em', fontSize: phone ? 15 : 'clamp(16px, 2.7vh, 30px)' }}>
          Tinkerfootball
        </span>
        {!phone && <Silk>Auction</Silk>}
      </span>
      {!phone && (
        <span className="flex items-baseline" style={{ gap: '0.5em' }}>
          <Silk>Lot</Silk>
          <span className="sf-plain" style={{ fontSize: 'clamp(16px, 2.7vh, 30px)' }}>{lot}</span>
          <Silk>/ {two(total)}</Silk>
        </span>
      )}
      <span className="flex items-center" style={{ gap: '0.7em' }}>
        {phone && (
          <span className="flex items-baseline" style={{ gap: 6 }}>
            <Silk>Lot</Silk>
            <span className="sf-plain" style={{ fontSize: 15 }}>{lot}</span>
          </span>
        )}
        <span className="inline-block" style={{ width: 8, height: 8, background: held ? 'var(--muted)' : 'var(--accent)' }} aria-hidden="true" />
        <span className="sf-plain" style={{ fontSize: phone ? 15 : 'clamp(16px, 2.7vh, 30px)', color: held ? AMBER : 'var(--ink)' }}>
          {statusText}
        </span>
        {!phone && <HeaderClock style={{ fontSize: 'clamp(16px, 2.7vh, 30px)', color: 'var(--muted)', marginLeft: '0.4em' }} />}
      </span>
    </header>
  );

  const streamHead = (size: string | number) => (
    <span className="sf-plain" style={{ fontSize: size, color: held ? AMBER : 'var(--ink)' }}>
      {held ? 'Auction held' : 'Bids'}
    </span>
  );

  // ---------------------------------------------------------------- phone
  if (phone) {
    return (
      <ReducedCtx.Provider value={reducedMotion}>
        <div className="sf-stage sf-root" style={{ gridTemplateRows: `${kiosk ? '' : '6vh 4px '}minmax(0,1fr) 4px auto` }} data-solari-stage="phone">
          {header}
          {!kiosk && <div className="sf-dbl" />}
          <BlankCtx.Provider value={blank}>
            {player ? (
              <main className="min-h-0 grid" style={{ gridTemplateRows: '24vh auto 12px minmax(0,1fr)', rowGap: '1.8vh', padding: '1.8vh 16px 1.2vh' }} data-sf-main="">
                <Hero player={player} stamp={stamp} phone reduced={reducedMotion} />
                <Fit className="flex flex-col" style={{ gap: 10 }}>
                  {bw => {
                    const size = Math.min(14 * vh, (bw - 44) / (tilesEm(bidText(value).len) + 0.1));
                    const lf = Math.min(26, (bw - 16) / (tilesEm(9) + 1.25 + tilesEm(5) + 0.4));
                    return (
                      <>
                        <Silk>{bidLabel}</Silk>
                        <BidValue value={value} stamp={stamp} sweepKey={sweepKey} size={size} />
                        <div className="flex items-start justify-between" style={{ fontSize: lf }}>
                          <LeaderPlate team={leader} cols={9} held={held} blankWave={[0.6, 0.6]} emptyText={stamp ? '' : 'NO BIDS YET'} />
                          <ClockTiles endsAt={live.timerEndsAt} held={held} wave={[0.9, 0.6]} />
                        </div>
                      </>
                    );
                  }}
                </Fit>
                <TimerSegs endsAt={live.timerEndsAt} total={auction?.timer_seconds ?? 30} held={held} reduced={reducedMotion} />
                <div className="min-h-0 flex flex-col" style={{ gap: 6 }}>
                  {streamHead(12)}
                  <Fit className="min-h-0 flex-1">
                    {(sw, sh) => (
                      <div className="h-full" style={{ fontSize: Math.min((sh / 3) * 0.6, sw / ROW_EM) }}>
                        <Stream bids={bids} rows={3} />
                      </div>
                    )}
                  </Fit>
                </div>
              </main>
            ) : (
              <main className="min-h-0" style={{ padding: '3vh 16px' }} data-sf-main="">
                <IdleBoard lots={upcomingLots} sold={live.sold.length} total={total} status={auction?.status} reduced={reducedMotion} phone />
              </main>
            )}
          </BlankCtx.Provider>
          <div className="sf-dbl" />
          <div className="grid" style={{ gridTemplateColumns: 'repeat(3, minmax(0,1fr))', padding: '4px 8px 8px' }}>
            {teams.map(t => {
              const b = budgetOf(t);
              return <BudgetChip key={t.id} team={t} left={b.left} squad={b.squad} max={maxSquad} active={t.id === activeTeamId} />;
            })}
          </div>
        </div>
      </ReducedCtx.Provider>
    );
  }

  // ---------------------------------------------------------------- desktop / projector
  const queueItems = live.upcoming.slice(player ? 0 : 1, (player ? 0 : 1) + 6);
  return (
    <ReducedCtx.Provider value={reducedMotion}>
      <div
        className="sf-stage sf-root"
        style={{ gridTemplateRows: `${kiosk ? '' : '5.4vh 4px '}minmax(0,1fr) 4px 11vh 1px 4.8vh` }}
        data-solari-stage="board"
      >
        {header}
        {!kiosk && <div className="sf-dbl" />}

        <BlankCtx.Provider value={blank}>
          {player ? (
            <main className="min-h-0 grid" style={{ gridTemplateColumns: '36% 4px minmax(0,1fr)' }} data-sf-main="">
              {/* bid ledger */}
              <section className="min-h-0 min-w-0 flex flex-col" style={{ padding: '2.2vh 1.2vw 1.6vh 1.2vw', gap: '1.4vh' }}>
                {streamHead('clamp(16px, 2.6vh, 30px)')}
                <Fit className="min-h-0 flex-1 flex flex-col">
                  {(sw, sh, svh) => {
                    const f = Math.min(((sh - 3 * svh) / ROWS) * 0.52, sw / ROW_EM);
                    return (
                      <div className="flex-1 min-h-0 flex flex-col" style={{ fontSize: f }}>
                        <div className="flex items-end" style={{ paddingLeft: '0.25em', paddingBottom: '0.9vh', borderBottom: '1px solid var(--line)' }}>
                          <span style={{ width: '0.75em' }}><Silk>#</Silk></span>
                          <span style={{ width: `${1.25 + tilesEm(TEAM_COLS) + 0.45}em` }}><Silk>Team</Silk></span>
                          <span style={{ width: `${tilesEm(4)}em`, textAlign: 'right' }}><Silk>Tkn</Silk></span>
                        </div>
                        <div className="flex-1 min-h-0">
                          <Stream bids={bids} rows={ROWS} />
                        </div>
                      </div>
                    );
                  }}
                </Fit>
              </section>

              <div className="sf-dbl-v" />

              {/* player + bid */}
              <section className="min-h-0 min-w-0 grid" style={{ gridTemplateRows: 'minmax(0,1fr) 31vh', rowGap: '2.2vh', padding: '2.2vh 1.8vw 1.8vh 1.8vw' }}>
                <Hero player={player} stamp={stamp} reduced={reducedMotion} />
                <div className="grid min-h-0" style={{ gridTemplateColumns: 'auto minmax(0,1fr)', gridTemplateRows: 'minmax(0,1fr) clamp(10px, 1.3vh, 14px)', columnGap: '2.4vw', rowGap: '1.6vh', borderTop: '1px solid var(--line)', paddingTop: '1.8vh' }}>
                  <div className="flex flex-col" style={{ gap: '1.2vh' }}>
                    <Silk>{bidLabel}</Silk>
                    <BidValue value={value} stamp={stamp} sweepKey={sweepKey} size={Math.min(240, Math.max(72, vh * 20))} />
                  </div>
                  <Fit className="min-w-0 flex flex-col justify-between">
                    {(lw, _lh, lvh) => {
                      const F = Math.min(5.2 * lvh, lw / (tilesEm(9) + 1.25));
                      return (
                        <>
                          <div className="flex flex-col" style={{ gap: '1.2vh' }}>
                            <Silk>Leader</Silk>
                            <div style={{ fontSize: F }}>
                              <LeaderPlate team={leader} cols={9} held={held} blankWave={[0.8, 0.8]} emptyText={stamp ? '' : 'NO BIDS YET'} />
                            </div>
                          </div>
                          <div className="flex items-center" style={{ gap: '0.8vw' }}>
                            <Silk style={{ width: `${1.25 * F}px` }}>{held ? 'Held' : 'Clock'}</Silk>
                            <span style={{ fontSize: F }}>
                              <ClockTiles endsAt={live.timerEndsAt} held={held} wave={[0.9, 0.9]} />
                            </span>
                          </div>
                        </>
                      );
                    }}
                  </Fit>
                  <div className="col-span-2 min-h-0">
                    <TimerSegs endsAt={live.timerEndsAt} total={auction?.timer_seconds ?? 30} held={held} reduced={reducedMotion} />
                  </div>
                </div>
              </section>
            </main>
          ) : (
            <main className="min-h-0" style={{ padding: '3vh 2.4vw' }} data-sf-main="">
              <IdleBoard lots={upcomingLots} sold={live.sold.length} total={total} status={auction?.status} reduced={reducedMotion} phone={false} />
            </main>
          )}
        </BlankCtx.Provider>

        <div className="sf-dbl" />
        <Fit className="grid h-full" style={{ gridTemplateColumns: `repeat(${Math.max(1, teams.length)}, minmax(0,1fr))` }}>
          {(bw, _bh, bvh) => {
            const cellW = bw / Math.max(1, teams.length);
            const tileFont = Math.min(4.4 * bvh, (cellW - 2.2 * (window.innerWidth / 100) - 5.4 * bvh - 0.9 * (window.innerWidth / 100) - 4 * bvh) / tilesEm(4));
            return teams.map((t, i) => {
              const b = budgetOf(t);
              return (
                <div key={t.id} className="min-w-0 h-full" style={{ borderLeft: i ? '1px solid var(--line)' : undefined }}>
                  <BudgetCell team={t} left={b.left} squad={b.squad} max={maxSquad} budget={budget} active={t.id === activeTeamId} tileFont={tileFont} />
                </div>
              );
            });
          }}
        </Fit>
        <div style={{ background: 'var(--line)' }} />

        {/* queue + sold count (kept clear of the bottom-right corner) */}
        <footer className="flex items-center justify-between min-w-0" style={{ padding: '0 4.2vw 0 1.6vw', gap: '2vw' }}>
          <div className="flex items-center min-w-0 overflow-hidden" style={{ gap: '1.6vw' }}>
            <Silk style={{ color: 'var(--ink)' }}>Next</Silk>
            {queueItems.length === 0 && <Silk>No lots waiting</Silk>}
            {queueItems.map(ap => {
              const idx = live.auctionPlayers.findIndex(x => x.id === ap.id) + 1;
              const p = ap.player;
              const parts = (p?.full_name ?? '').split(' ');
              const short = parts.length > 1 ? `${parts[0][0]}. ${parts.slice(1).join(' ')}` : parts[0];
              return (
                <span key={ap.id} className="flex items-baseline shrink-0" style={{ gap: '0.5em', fontSize: 'clamp(12px, 2.1vh, 23px)' }}>
                  <span className="sf-plain" style={{ color: 'var(--muted)', fontSize: '0.85em' }}>{two(idx)}</span>
                  <span className="sf-plain">{short}</span>
                  <span className="sf-plain" style={{ color: 'var(--muted)', fontSize: '0.85em' }}>
                    {posLabel(p?.position)} {p?.rating}
                  </span>
                </span>
              );
            })}
          </div>
          <span className="flex items-baseline shrink-0" style={{ gap: '0.6em' }}>
            <Silk>Sold</Silk>
            <span className="sf-plain" style={{ fontSize: 'clamp(14px, 2.4vh, 26px)' }}>{two(live.sold.length)}</span>
          </span>
        </footer>
      </div>
    </ReducedCtx.Provider>
  );
};
