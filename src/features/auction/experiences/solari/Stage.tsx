import React, { useEffect } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import type { Bid, Player, Team } from '@/types/database.types';
import type { StageProps } from '../types';
import { atLeast, lastLotOf, memberCount, useStageSize, walletLeft, type LastLot } from '../../live';
import { FlapRow, ReducedCtx, Silk, boardName, tilesEm, useBox, useVh } from './Flap';
import { AMBER, ClockTiles, Crest, Photo, posLabel, splitName, two } from './parts';
import { preloadSolariSamples } from './sfx';

/*
 * Solari, minimal: a departures board that shows only what you need to bid.
 * L1: the bid (amber flaps) and the surname (flaps). L2: first name, leader, clock.
 * L3: position, lot, the last few bids, purses. Flaps only where data changes.
 */

const EASE: [number, number, number, number] = [0.3, 0, 0.1, 1];

/** Padding that clears the notch / home bar on phones (env() is 0 elsewhere). */
const safePad = (y: string, x: string) =>
  `max(${y}, env(safe-area-inset-top)) max(${x}, env(safe-area-inset-right)) max(${y}, env(safe-area-inset-bottom)) max(${x}, env(safe-area-inset-left))`;

// ------------------------------------------------------------------ small pieces
const PosTag: React.FC<{ pos: string; size: number }> = ({ pos, size }) =>
  pos ? (
    <span className="sf-plain inline-block self-start" style={{ fontSize: size, padding: '0.18em 0.45em 0.12em', border: '1px solid var(--line)', color: 'var(--ink)' }}>
      {pos}
    </span>
  ) : null;

/** Surname on flaps, exact length (no padding tiles). */
const Surname: React.FC<{ text: string; size: number; blank?: number }> = ({ text, size, blank }) =>
  blank ? (
    // Between lots: blank tiles, the board is waiting for its next row. Nothing about who.
    <span style={{ fontSize: size }}>
      <FlapRow text="" length={blank} weight={7} stagger={40} label="Next lot" />
    </span>
  ) : (
    <span style={{ fontSize: size }}>
      <FlapRow text={text.toUpperCase()} length={Array.from(text).length} weight={7} stagger={40} label={text} />
    </span>
  );

/** The hero value: amber flaps, exact digits, a TKN unit. */
const BidValue: React.FC<{ value: number | null; size: number; unsold: boolean; sweepKey: string | null }> = ({ value, size, unsold, sweepKey }) => {
  if (unsold) {
    return (
      <span style={{ fontSize: size * 0.55 }}>
        <FlapRow text="UNSOLD" length={6} weight={7} stagger={45} label="Unsold" />
      </span>
    );
  }
  const s = value == null ? '' : String(Math.max(0, Math.round(value)));
  return (
    <span className="relative inline-flex items-end" style={{ fontSize: size, gap: '0.12em' }}>
      <FlapRow text={s} length={Math.max(1, s.length)} kind="digits" delay={160} stagger={30} ink={AMBER} weight={7} label={`${s} tokens`} />
      <span className="sf-label" style={{ fontSize: Math.max(12, size * 0.11), paddingBottom: '0.6em', color: 'var(--muted)' }}>
        Tkn
      </span>
      {sweepKey && <span key={sweepKey} className="sf-sweep" style={{ bottom: '-0.06em', height: 2 }} aria-hidden="true" />}
    </span>
  );
};

/** Leader: crest + team name on flaps; zero bids: a quiet line. */
const Leader: React.FC<{ team: Team | null; size: number; empty: string | null }> = ({ team, size, empty }) => {
  if (!team) {
    return empty ? (
      <span className="sf-plain" style={{ fontSize: size * 0.8, color: 'var(--muted)' }}>
        {empty}
      </span>
    ) : (
      <span style={{ height: size }} />
    );
  }
  const name = boardName(team.name);
  return (
    <span className="flex items-center" style={{ fontSize: size, gap: '0.3em' }}>
      <Crest team={team} />
      <FlapRow text={name} length={Array.from(name).length} steps={0} stagger={28} weight={7} label={`Leader ${team.name}`} />
    </span>
  );
};

/** Latest bids: plain rows, newest on top in amber; rows slide, never scroll. */
const Bids: React.FC<{ bids: Bid[]; n: number; size: number; reduced: boolean }> = ({ bids, n, size, reduced }) => (
  <div className="flex flex-col min-h-0 overflow-hidden" style={{ fontSize: size }}>
    <AnimatePresence initial={false}>
      {bids.slice(0, n).map((b, i) => {
        const team = b.team ?? null;
        return (
          <motion.div
            key={b.id}
            layout={reduced ? false : 'position'}
            initial={reduced ? { opacity: 0 } : { opacity: 0, y: '-60%' }}
            animate={{ opacity: i === 0 ? 1 : 0.55, y: 0 }}
            exit={{ opacity: 0, transition: { duration: 0.1 } }}
            transition={{ duration: reduced ? 0.15 : 0.18, ease: EASE }}
            className="flex items-center shrink-0"
            style={{ gap: '0.5em', padding: '0.42em 0', borderBottom: '1px solid var(--line)' }}
          >
            {team ? <Crest team={team} style={{ fontSize: '1.2em' }} /> : null}
            <span className="sf-plain truncate min-w-0 flex-1">{boardName(team?.name)}</span>
            <span className="sf-plain" style={{ color: i === 0 ? AMBER : 'var(--ink)' }}>
              {b.amount}
            </span>
          </motion.div>
        );
      })}
    </AnimatePresence>
  </div>
);

/**
 * Last lot: the previous result, a STATUS line under the bids. The status (SOLD / UNSOLD) is a
 * flap row, so it flips when the next lot finishes; the plain parts fade in beside it.
 */
const LastLotRow: React.FC<{ lot: LastLot; size: number; reduced: boolean; lift?: number }> = ({ lot, size, reduced, lift = 0 }) => {
  const sold = lot.status === 'sold';
  const surname = splitName(lot.player?.full_name ?? '').last || 'Player';
  const fade = {
    initial: { opacity: 0 },
    animate: { opacity: 1 },
    transition: { duration: reduced ? 0.15 : 0.18, ease: EASE },
  };
  return (
    <div className="flex flex-col shrink-0" style={{ gap: '0.7em', fontSize: size, marginBottom: lift }} data-sf-lastlot={lot.status}>
      <div className="sf-dbl" aria-hidden="true" />
      <Silk>Last lot</Silk>
      <div className="flex items-center" style={{ gap: '0.5em' }}>
        <motion.span key={`n${lot.id}`} className="flex items-center min-w-0 flex-1" style={{ gap: '0.5em' }} {...fade}>
          {sold && lot.team ? <Crest team={lot.team} style={{ fontSize: '1.2em' }} /> : <span className="shrink-0" style={{ width: '1.2em', height: '1.2em', border: '1px solid var(--line)' }} aria-hidden="true" />}
          <span className="sf-plain truncate min-w-0" style={{ color: sold ? 'var(--ink)' : 'var(--muted)' }}>
            {surname}
          </span>
        </motion.span>
        {sold && (
          <motion.span key={`p${lot.id}`} className="sf-plain shrink-0" {...fade}>
            {lot.price}
          </motion.span>
        )}
      </div>
      <div className="flex items-center justify-between" style={{ gap: '0.5em' }}>
        <motion.span key={`t${lot.id}`} className="sf-label truncate min-w-0" style={{ fontSize: '0.78em' }} {...fade}>
          {sold && lot.team ? boardName(lot.team.name) : ''}
        </motion.span>
        <span className="shrink-0" style={{ fontSize: '1.05em' }}>
          <FlapRow
            text={sold ? 'SOLD' : 'UNSOLD'}
            length={sold ? 4 : 6}
            kind="alpha"
            weight={6}
            stagger={30}
            ink={sold ? AMBER : 'var(--muted)'}
            label={sold ? 'Sold' : 'Unsold'}
          />
        </span>
      </div>
    </div>
  );
};

/** One purse: crest, tokens left, squad. The leader's cell carries its team colour on top. */
const Purse: React.FC<{ team: Team; max: number; lead: boolean; size: number; compact?: boolean }> = ({ team, max, lead, size, compact }) => (
  <div
    className="flex items-center min-w-0 w-full h-full"
    style={{
      gap: '0.5em',
      fontSize: size,
      padding: compact ? '0.35em 0.4em' : '0.55em 0.8em',
      boxShadow: lead ? `inset 0 3px 0 ${team.primary_color}` : undefined,
      background: lead ? 'var(--surface-2)' : undefined,
      opacity: lead ? 1 : 0.8,
    }}
    aria-label={`${team.name}: ${walletLeft(team)} tokens left, squad ${memberCount(team)} of ${max}`}
  >
    <Crest team={team} style={{ fontSize: '1.3em' }} />
    <span className="sf-plain" style={{ color: 'var(--ink)' }}>
      {walletLeft(team)}
    </span>
    {!compact && (
      <span className="sf-plain ml-auto" style={{ fontSize: '0.72em', color: 'var(--muted)' }}>
        {memberCount(team)}/{max}
      </span>
    )}
  </div>
);

// ------------------------------------------------------------------ the stage
export const SolariStage: React.FC<StageProps> = ({ live, activeEvent, reducedMotion, kiosk }) => {
  useEffect(preloadSolariSamples, []); // sale recordings: fetch now, decode once audio unlocks
  const { size, short } = useStageSize();
  const vh = useVh();
  const { auction, settings, teams } = live;

  const soldEv = activeEvent?.type === 'sold' ? activeEvent : null;
  const unsoldEv = activeEvent?.type === 'unsold' ? activeEvent : null;
  const ceremonyPlayer = soldEv?.player ?? unsoldEv?.player ?? null;

  const player: Player | null = ceremonyPlayer ?? live.currentPlayer ?? null;
  const idle = !ceremonyPlayer && !live.currentPlayer;
  const leader = ceremonyPlayer || idle ? null : live.currentBidderTeam;
  const held = auction?.status === 'paused';
  const unsold = Boolean(unsoldEv);
  const sweepKey = activeEvent?.type === 'bid' && !reducedMotion ? activeEvent.id : null;

  const lotOf = (pid: string | undefined) => live.auctionPlayers.findIndex(ap => ap.player_id === pid) + 1;
  const lot = player ? lotOf(player.id) : 0;
  const total = live.auctionPlayers.length;
  // Between lots the board only counts: which lot number is coming, never who it is.
  const poolDone = idle && (auction?.status === 'completed' || (total > 0 && !live.upcoming.length));
  const waiting = idle && !poolDone && total > 0;
  const nextLotNo = Math.min(live.auctionPlayers.filter(a => a.status !== 'upcoming').length + 1, total);
  const blankLen = waiting ? 7 : 0;
  const maxSquad = settings?.max_squad_size ?? 10;

  const value = idle ? null : auction?.current_bid ?? null;
  const bidLabel = unsold ? null : idle ? null : leader ? null : 'Opening bid';
  const bids = idle || ceremonyPlayer ? [] : live.currentBids;
  // Previous lot's result under the bids; hidden on short screens so nothing scrolls.
  const lastLot = lastLotOf(live, ceremonyPlayer?.id ?? live.currentPlayer?.id ?? null);
  const winH = window.innerHeight;
  const name = waiting
    ? { first: `Lot ${two(nextLotNo)} of ${two(total)}`, last: '' }
    : splitName(player?.full_name ?? (idle ? 'Auction complete' : ''));
  const pos = posLabel(player?.position);
  const leaderEmpty = idle ? null : unsold ? null : 'No bids yet';

  const clock = !idle && (
    <span className="flex items-center" style={{ gap: '0.35em' }}>
      {held && (
        <span className="sf-plain" style={{ fontSize: '0.42em', color: 'var(--ink)', border: '1px solid var(--line)', padding: '0.2em 0.4em 0.1em' }}>
          Held
        </span>
      )}
      <ClockTiles endsAt={live.timerEndsAt} held={held} />
    </span>
  );

  const [centerRef, center] = useBox<HTMLDivElement>();
  const cw = center.w || 1;
  // Tall layouts: the bids area (the 1fr row) is measured so phones show as many rows as fit.
  const [bidsRef, bidsBox] = useBox<HTMLDivElement>();
  const lastLen = Math.max(4, blankLen || Array.from(name.last).length);
  const digits = Math.max(3, String(value ?? '').length);
  const leaderLen = leader ? Array.from(boardName(leader.name)).length : 10;

  // ---------------------------------------------------------------- short (landscape phones)
  if (short) {
    const L = Math.min(vh, window.innerWidth / 100); // vmin-ish unit
    const surF = Math.min(13 * vh, (cw * 0.98) / tilesEm(lastLen));
    return (
      <ReducedCtx.Provider value={reducedMotion}>
        <div className="sf-stage sf-root" style={{ gridTemplateColumns: '44% minmax(0,1fr)', columnGap: '4vw', padding: safePad('5vh', '4vw') }} data-solari-stage="short">
          <div className="min-h-0 min-w-0 grid" style={{ gridTemplateColumns: 'auto minmax(0,1fr)', columnGap: '3vw', alignItems: 'center' }}>
            <Photo player={player} reduced={reducedMotion} style={{ height: '46vh', aspectRatio: '4 / 5' }} dim={idle} />
            <div ref={centerRef} className="min-w-0 flex flex-col" style={{ gap: '2vh' }} data-sf-slat="">
              <PosTag pos={pos} size={Math.max(12, 4.4 * L)} />
              {name.first && <span className="sf-plain truncate" style={{ fontSize: 8 * vh }}>{name.first}</span>}
              <Surname text={name.last} size={surF} blank={blankLen} />
            </div>
          </div>
          <div className="min-h-0 min-w-0 flex flex-col justify-center" style={{ gap: '4vh' }}>
            <div className="flex items-center justify-between" style={{ fontSize: 11 * vh }}>
              {bidLabel ? <Silk style={{ fontSize: Math.max(12, 4 * vh) }}>{bidLabel}</Silk> : <span />}
              {clock}
            </div>
            {waiting ? (
              <Silk style={{ fontSize: Math.max(12, 4 * vh) }}>Boarding soon</Silk>
            ) : (
              <>
                <BidValue value={value} size={Math.min(34 * vh, (window.innerWidth * 0.5) / (tilesEm(digits) + 0.6))} unsold={unsold} sweepKey={sweepKey} />
                <Leader team={leader} size={Math.min(10 * vh, (window.innerWidth * 0.5) / (tilesEm(leaderLen) + 1.4))} empty={leaderEmpty} />
              </>
            )}
          </div>
        </div>
      </ReducedCtx.Provider>
    );
  }

  // ---------------------------------------------------------------- tall (md / sm / xs portrait)
  if (!atLeast(size, 'lg')) {
    const W = window.innerWidth;
    const md = size === 'md';
    const sm = size === 'sm';
    const pad = md ? 32 : 16;
    const heroH = md ? 28 : sm ? 22 : 18; // vh
    const photoW = md ? '42%' : sm ? '36%' : '30%';
    const inner = W - pad * 2;
    const surF = Math.min(9 * vh, (cw * 0.98) / tilesEm(lastLen));
    const bidF = Math.min((md ? 20 : 16) * vh, (inner - 48) / (tilesEm(digits) + 0.12));
    // Crest (up to ~1.9em for wide club badges) + gap before the tiles: never past the right edge.
    const leadF = Math.min(5.2 * vh, inner / (tilesEm(leaderLen) + 2.4));
    const l3 = Math.max(14, 2.6 * vh);
    // As many bid rows as the measured area holds (a row is ~2.1em, the last-lot block ~5.4em + lift).
    const showLast = Boolean(lastLot) && winH >= 700;
    const lastH = showLast ? l3 * 5.6 + 14 : 0;
    const fitRows = bidsBox.h > 0 ? Math.floor((bidsBox.h - lastH) / (l3 * 2.15)) : 0;
    const nBids = Math.max(1, Math.min(md ? 5 : 4, fitRows || (md ? 5 : sm ? 3 : 2)));
    return (
      <ReducedCtx.Provider value={reducedMotion}>
        <div
          className="sf-stage sf-root"
          style={{ gridTemplateRows: `auto ${heroH}vh auto auto minmax(0,1fr) ${md && !kiosk ? 'auto' : ''}`, rowGap: '2.2vh', padding: safePad('2vh', `${pad}px`) }}
          data-solari-stage="tall"
        >
          <header className="flex items-center justify-between" style={{ minHeight: 5.5 * vh }}>
            {!kiosk ? (
              <span className="sf-plain" style={{ fontWeight: 700, letterSpacing: '0.12em', fontSize: Math.max(13, 2 * vh) }}>
                Tourney
              </span>
            ) : (
              <span />
            )}
            <span style={{ fontSize: Math.min(5.5 * vh, 44) }}>{clock}</span>
          </header>

          <div className="min-h-0 grid" style={{ gridTemplateColumns: `${photoW} minmax(0,1fr)`, columnGap: md ? 24 : 14 }}>
            <Photo player={player} reduced={reducedMotion} style={{ height: '100%', width: '100%' }} dim={idle} />
            <div ref={centerRef} className="min-w-0 min-h-0 flex flex-col justify-end" style={{ gap: '1.2vh' }} data-sf-slat="">
              {waiting && <Silk>Next lot</Silk>}
              <PosTag pos={pos} size={l3 * 0.85} />
              {name.first && <span className="sf-plain truncate" style={{ fontSize: Math.min(5 * vh, cw / 6) }}>{name.first}</span>}
              <Surname text={name.last} size={surF} blank={blankLen} />
            </div>
          </div>

          {waiting ? (
            <Silk>Boarding soon</Silk>
          ) : (
            <div className="flex flex-col" style={{ gap: '1vh' }}>
              {bidLabel && <Silk>{bidLabel}</Silk>}
              <BidValue value={value} size={bidF} unsold={unsold} sweepKey={sweepKey} />
            </div>
          )}

          <Leader team={leader} size={leadF} empty={leaderEmpty} />

          <div ref={bidsRef} className="min-h-0 flex flex-col justify-between" style={{ gap: '1vh' }}>
            <Bids bids={bids} n={nBids} size={l3} reduced={reducedMotion} />
            {showLast && lastLot && <LastLotRow lot={lastLot} size={l3} reduced={reducedMotion} lift={14} />}
          </div>

          {md && !kiosk && (
            <div className="grid" style={{ gridTemplateColumns: `repeat(${Math.max(1, teams.length)}, minmax(0,1fr))`, borderTop: '1px solid var(--line)' }}>
              {teams.map(t => (
                <Purse key={t.id} team={t} max={maxSquad} lead={t.id === leader?.id} size={Math.max(14, 2.4 * vh)} compact />
              ))}
            </div>
          )}
        </div>
      </ReducedCtx.Provider>
    );
  }

  // ---------------------------------------------------------------- wide (lg / xl): the projector
  const surF = Math.min(11 * vh, (cw * 0.98) / tilesEm(lastLen));
  const bidF = Math.min(26 * vh, (cw * 0.86) / tilesEm(digits));
  const leadF = Math.min(5.6 * vh, cw / (tilesEm(leaderLen) + 1.5));
  const l3 = Math.max(14, 2.8 * vh);
  return (
    <ReducedCtx.Provider value={reducedMotion}>
      <div className="sf-stage sf-root" style={{ gridTemplateRows: `9vh minmax(0,1fr) ${kiosk ? '' : '11vh'}` }} data-solari-stage="wide">
        <header className="flex items-center justify-between" style={{ padding: '0 2.2vw', borderBottom: '1px solid var(--line)' }}>
          {!kiosk ? (
            <span className="sf-plain" style={{ fontWeight: 700, letterSpacing: '0.14em', fontSize: l3 * 0.85 }}>
              Tourney
            </span>
          ) : (
            <span />
          )}
          <span className="flex items-center" style={{ gap: '3vw' }}>
            {!kiosk && lot > 0 && (
              <span className="flex items-baseline" style={{ gap: '0.6em' }}>
                <Silk>Lot</Silk>
                <span className="sf-plain" style={{ fontSize: l3 * 0.85 }}>
                  {two(lot)}/{two(total)}
                </span>
              </span>
            )}
            <span style={{ fontSize: 6 * vh }}>{clock}</span>
          </span>
        </header>

        <main className="min-h-0 grid" style={{ gridTemplateColumns: '25% minmax(0,1fr) 32%' }}>
          <section className="min-h-0 min-w-0 flex flex-col" style={{ padding: '4vh 2vw', gap: '1.6vh', borderRight: '1px solid var(--line)' }}>
            {bids.length > 0 && <Silk>Bids</Silk>}
            <Bids bids={bids} n={5} size={l3} reduced={reducedMotion} />
            {lastLot && winH >= 640 && (
              <div className="mt-auto">
                <LastLotRow lot={lastLot} size={l3} reduced={reducedMotion} />
              </div>
            )}
          </section>

          <section className="min-h-0 min-w-0 flex flex-col justify-between" style={{ padding: '4vh 2.6vw 4.5vh' }}>
            <div ref={centerRef} className="flex flex-col" style={{ gap: '1.4vh' }} data-sf-slat="">
              {waiting && <Silk>Next lot</Silk>}
              <PosTag pos={pos} size={l3 * 0.85} />
              {name.first && <span className="sf-plain" style={{ fontSize: 5.4 * vh }}>{name.first}</span>}
              <Surname text={name.last} size={surF} blank={blankLen} />
            </div>
            {waiting ? (
              <Silk>Boarding soon</Silk>
            ) : (
              <div className="flex flex-col" style={{ gap: '2.6vh' }}>
                <div className="flex flex-col" style={{ gap: '1.2vh' }}>
                  {bidLabel && <Silk>{bidLabel}</Silk>}
                  <BidValue value={value} size={bidF} unsold={unsold} sweepKey={sweepKey} />
                </div>
                <Leader team={leader} size={leadF} empty={leaderEmpty} />
              </div>
            )}
          </section>

          <Photo player={player} reduced={reducedMotion} style={{ height: '100%', width: '100%' }} dim={idle} />
        </main>

        {!kiosk && (
          <footer className="grid min-h-0" style={{ gridTemplateColumns: `repeat(${Math.max(1, teams.length)}, minmax(0,1fr))`, borderTop: '1px solid var(--line)' }}>
            {teams.map((t, i) => (
              <div key={t.id} className="min-w-0 flex items-stretch" style={{ borderLeft: i ? '1px solid var(--line)' : undefined }}>
                <div className="flex-1 min-w-0 flex">
                  <Purse team={t} max={maxSquad} lead={t.id === leader?.id} size={Math.max(14, 3.2 * vh)} />
                </div>
              </div>
            ))}
          </footer>
        )}
      </div>
    </ReducedCtx.Provider>
  );
};
