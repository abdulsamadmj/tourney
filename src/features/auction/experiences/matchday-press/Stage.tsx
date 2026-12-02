import React, { useLayoutEffect, useRef } from 'react';
import { AnimatePresence, motion, type TargetAndTransition } from 'motion/react';
import type { Player } from '@/types/database.types';
import type { StageProps } from '../types';
import { walletLeft } from '../../live';
import {
  Crest,
  EASE,
  Grain,
  HalftonePhoto,
  nameLines,
  nameStep,
  nick,
  pad2,
  recordAnchor,
  useFitText,
  useIsPhone,
  fillOf,
  Fit,
  InkStamp,
} from './shared';
import {
  BidValue,
  BigClock,
  Footer,
  Gutter,
  HeldBy,
  Kitty,
  Ledger,
  Masthead,
  PhoneTimer,
  Stats,
  Tape,
  ledgerRows,
  statsOf,
  useStageModel,
  type StageModel,
} from './parts';

/* ---------------------------------------------------------------------------
   Photo figure: vermilion disc, halftone block rotated -2°, caption
   --------------------------------------------------------------------------- */
const Figure: React.FC<{ player: Player; m: StageModel; reduced: boolean; lotNo: number; wide?: boolean }> = ({ player, m, reduced, lotNo, wide }) => {
  const blockRef = useRef<HTMLDivElement>(null);
  const hold = m.ceremony;
  const out = m.leaving;
  const record = () => recordAnchor('photo', blockRef.current);
  useLayoutEffect(() => {
    const el = blockRef.current;
    if (!el) return;
    const ro = new ResizeObserver(record);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const target = (rest: TargetAndTransition, _away: TargetAndTransition): TargetAndTransition => (hold && !out ? { x: '140%' } : rest);
  return (
    <div className="mp-figure" style={wide ? { aspectRatio: '4 / 5' } : undefined}>
      <div className="mp-figure-stage">
        <motion.div
          className="mp-disc"
          initial={reduced ? { opacity: 0 } : { x: '140%' }}
          animate={target({ x: 0, opacity: 1 }, reduced ? { opacity: 0 } : { x: '160%' })}
          transition={{ duration: reduced ? 0.15 : 0.32, ease: EASE }}
        />
        <motion.div
          ref={blockRef}
          className="mp-block"
          data-mp-anchor="photo"
          initial={reduced ? { opacity: 0, rotate: -2 } : { x: '150%', rotate: 5 }}
          animate={target({ x: 0, rotate: -2, opacity: 1 }, reduced ? { opacity: 0, rotate: -2 } : { x: '170%', rotate: 3 })}
          transition={{ delay: reduced ? 0 : 0.08, duration: reduced ? 0.15 : 0.34, ease: EASE }}
          onAnimationComplete={record}
        >
          <HalftonePhoto player={player} pitch={5} drift={!reduced} />
        </motion.div>
      </div>
      <p className="mp-caption mp-serif">
        <small className="mp-mono">fig. {lotNo}</small>
        <span>{player.notes || `${player.full_name}, ${player.position}.`}</span>
      </p>
    </div>
  );
};

/* ---------------------------------------------------------------------------
   Info column: name, nickname, position / number / OVR, stats
   --------------------------------------------------------------------------- */
const Info: React.FC<{ player: Player; m: StageModel; reduced: boolean }> = ({ player, m, reduced }) => {
  const nameRef = useFitText<HTMLHeadingElement>([player.full_name]);
  const stats = statsOf(player);
  return (
    <div className="mp-info" data-mp-anchor="info">
      <div className="mp-lot mp-mono">
        <b>In the ring</b>
        <span style={{ color: 'var(--muted)' }}>{m.leaving ? 'no sale' : m.paused ? 'bidding suspended' : 'bidding open'}</span>
      </div>
      <h1 ref={nameRef} className="mp-name" style={{ ['--step' as string]: nameStep(player.full_name) }}>
        {nameLines(player.full_name).map((l, i) => (
          <span key={i} data-fit>{l}</span>
        ))}
      </h1>
      {player.nickname && <div className="mp-nick mp-serif">“{nick(player.nickname)}”</div>}
      <div data-mp-anchor="ticket-zone" className="mp-tzone">
      <div className="mp-meta">
        <div>
          <b>{player.position}</b>
        </div>
        {player.player_number != null && (
          <div>
            <em className="mp-serif">No.</em>
            <b>{player.player_number}</b>
          </div>
        )}
        <div>
          <small className="mp-mono">Ovr</small>
          <b>{player.rating}</b>
        </div>
      </div>
      {stats.length > 0 && <Stats stats={stats} reduced={reduced} playerKey={player.id} />}
      </div>
    </div>
  );
};

/* ---------------------------------------------------------------------------
   Idle: the contents page
   --------------------------------------------------------------------------- */
const ROT = [-2, 1.5, -1];

const Contents: React.FC<{ live: StageProps['live']; m: StageModel; reduced: boolean }> = ({ live, m, reduced }) => {
  const next = m.upcoming.slice(0, 3);
  const later = m.upcoming.slice(3, 7);
  const lastSold = live.sold[0];
  const done = !m.upcoming.length;
  const top = [...live.sold].sort((a, b) => (b.final_price ?? 0) - (a.final_price ?? 0)).slice(0, 5);
  return (
    <motion.section
      className="mp-contents"
      initial={reduced ? { opacity: 0 } : { clipPath: 'inset(0 100% 0 0)' }}
      animate={reduced ? { opacity: 1 } : { clipPath: 'inset(0 0% 0 0)' }}
      transition={{ duration: reduced ? 0.15 : 0.3, ease: EASE }}
    >
      <div className="flex items-end justify-between gap-6" style={{ borderBottom: '1.5px solid var(--ink)', paddingBottom: '1.4vh' }}>
        <div>
          <div className="mp-serif" style={{ fontSize: 'clamp(16px, 3.2vh, 36px)', lineHeight: 1 }}>{done ? 'full time' : 'contents'}</div>
          <h1 className="mp-contents-title">{done ? 'The book is closed' : 'Next in the ring'}</h1>
        </div>
        <div className="flex items-baseline gap-3" style={{ whiteSpace: 'nowrap' }}>
          <b className="font-display mp-x" style={{ fontWeight: 900, fontSize: '5.6vh', lineHeight: 0.8, letterSpacing: '-0.03em' }}>{pad2(m.soldCount)}</b>
          <em className="mp-serif" style={{ fontSize: '3.4vh', lineHeight: 1, color: 'var(--mp-verm)' }}>sold</em>
          <span className="mp-mono" style={{ fontSize: 'clamp(12px, 1.5vh, 18px)' }}>· {m.toGo} to go</span>
        </div>
      </div>
      {lastSold && (
        <div className="mp-slug">
          <InkStamp text="SOLD" color="var(--mp-verm)" style={{ height: '4.4vh', width: 'auto', rotate: '-6deg' }} seed={3} />
          <span className="mp-mono">Lot {pad2(Math.max(1, live.auctionPlayers.findIndex(ap => ap.id === lastSold.id) + 1))}</span>
          <b>{lastSold.player?.full_name}</b>
          <em className="mp-serif">to</em>
          <Crest team={lastSold.winning_team} size="3.4vh" />
          <b>{lastSold.winning_team?.name}</b>
          <em className="mp-serif">for</em>
          <b className="mp-slug-price">{lastSold.final_price}</b>
        </div>
      )}

      {!done ? (
        <div className="mp-next-row" style={{ height: lastSold ? '36vh' : '40vh' }}>
          {next.map((ap, i) => (
            <motion.div
              key={ap.id}
              className="mp-sticker"
              style={{ rotate: ROT[i], height: '100%', display: 'flex', flexDirection: 'column' }}
              initial={reduced ? { opacity: 0 } : { y: 40, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              transition={{ delay: reduced ? 0 : 0.12 + i * 0.06, duration: reduced ? 0.15 : 0.26, ease: EASE }}
            >
              <HalftonePhoto player={ap.player} pitch={4} misreg style={{ flex: 1, minHeight: 0 }} />
              <div className="mp-sticker-strip">
                <Fit className="mp-strip-name" style={{ fontSize: 'clamp(13px, 2.3vh, 26px)' }}>{ap.player?.full_name ?? ''}</Fit>
                <span className="mp-mono" style={{ fontSize: 'clamp(12px, 1.35vh, 15px)' }}>{ap.player?.position?.replace('_', '-')} {ap.player?.rating}</span>
              </div>
              <span className="mp-num-dot" style={{ width: '6.4vh', height: '6.4vh', top: '-2.2vh', left: '-2.2vh', fontSize: '2.8vh' }}>{pad2(ap.order_index + 1)}</span>
            </motion.div>
          ))}
        </div>
      ) : (
        <div />
      )}

      <div className="mp-toc">
        <div className="mp-mono" style={{ fontSize: 'clamp(12px, 1.5vh, 16px)', color: 'var(--muted)', paddingBottom: '0.6vh' }}>
          {done ? 'Record signings' : 'Later in the programme'}
        </div>
        {(done ? top : later).map(ap => (
          <div key={ap.id} className="mp-toc-row">
            <b>{pad2(ap.order_index + 1)}</b>
            <span className="mp-x-name">{ap.player?.full_name}</span>
            <i />
            <span className="mp-mono" style={{ fontSize: '.75em' }}>
              {done ? `${ap.winning_team?.name ?? ''} · ${ap.final_price ?? 0}` : `${ap.player?.position?.replace('_', '-')} · ${ap.player?.rating}`}
            </span>
          </div>
        ))}
        {!done && later.length === 0 && <div className="mp-serif" style={{ fontSize: '3vh', paddingTop: '1vh' }}>and that is the whole programme.</div>}
      </div>
    </motion.section>
  );
};

/* ---------------------------------------------------------------------------
   Desktop spread
   --------------------------------------------------------------------------- */
const DeskStage: React.FC<StageProps> = ({ live, activeEvent, reducedMotion: reduced, kiosk }) => {
  const m = useStageModel(live, activeEvent);
  const player = m.player;
  const budget = live.settings?.token_budget_per_team ?? 1000;
  const stats = statsOf(player);
  return (
    <div className={`mp-root mp-stage ${reduced ? 'mp-reduced' : ''}`} data-kiosk={kiosk ? '' : undefined}>
      <Masthead m={m} title={live.tournament?.name} reduced={reduced} />

      <main className="mp-main">
        <section className="mp-left" data-idle={player ? undefined : ''}>
          {player ? (
            <>
              <div className="mp-head">
                <h2 className="mp-serif">the <b>Ledger</b></h2>
                <span className="mp-mono">{m.bids.length ? `${m.bids.length} bid${m.bids.length === 1 ? '' : 's'}` : m.leaving ? 'no sale' : 'the form guide'}</span>
              </div>
              <Ledger m={m} reduced={reduced} />
              <div className="mp-head" style={{ marginTop: '2.2vh' }}>
                <h2 className="mp-serif">the <b>Kitty</b></h2>
                <span className="mp-mono">tokens left</span>
              </div>
              <div style={{ height: kiosk ? '33vh' : '27vh' }}>
                <Kitty teams={live.teams} leaderId={m.leader?.id} maxSquad={m.maxSquad} budget={budget} />
              </div>
            </>
          ) : (
            <>
              <div className="mp-head">
                <h2 className="mp-serif">the <b>Kitty</b></h2>
                <span className="mp-mono">tokens left · squads</span>
              </div>
              <Kitty teams={live.teams} maxSquad={m.maxSquad} budget={budget} large />
            </>
          )}
        </section>

        <Gutter endsAt={live.timerEndsAt} total={m.timerSeconds} paused={m.paused} idle={!live.currentPlayer} reduced={reduced} />

        {player ? (
          <>
            <div className="mp-hero" key={`hero-${player.id}`}>
              <Info player={player} m={m} reduced={reduced} />
              <Figure player={player} m={m} reduced={reduced} lotNo={m.lotNo} wide={stats.length === 0} />
            </div>
            <section className="mp-bid">
              <div className="mp-bid-label mp-mono">
                <span>{m.leaving ? 'No sale' : m.hasBids ? 'Current bid' : 'Opening price'}</span>
                {m.hasBids && <span style={{ color: 'var(--muted)' }}>{m.bids.length} bid{m.bids.length === 1 ? '' : 's'}</span>}
              </div>
              {live.currentPlayer && <BigClock endsAt={live.timerEndsAt} paused={m.paused} reduced={reduced} />}
              <div className="mp-bid-row">
                <div className="mp-bid-val">
                  <BidValue amount={m.leaving ? m.startingBid : m.amount} reduced={reduced} className="mp-bid-num" muted={m.leaving} hl={m.hasBids && !m.leaving} />
                  {m.leaving && <motion.i className="mp-nosale-strike" initial={reduced ? false : { scaleX: 0 }} animate={{ scaleX: 1 }} transition={{ delay: 0.2, duration: 0.16, ease: EASE }} />}
                </div>
                <div className="mp-side">
                  <div className="mp-side-top">
                    <em className="mp-serif">tokens</em>
                    {!m.leaving && m.hasBids && (
                      <span className="mp-nextbid mp-mono">
                        next bid <b>{m.amount + m.inc}</b>
                      </span>
                    )}
                  </div>
                  <HeldBy m={m} reduced={reduced} plate />
                </div>
              </div>
            </section>
          </>
        ) : (
          <Contents live={live} m={m} reduced={reduced} />
        )}

        <AnimatePresence>
          {m.paused && player && (
            <motion.div key="tape" className="absolute inset-0 pointer-events-none" style={{ zIndex: 20 }} exit={{ opacity: 0, transition: { duration: 0.2 } }}>
              <Tape reduced={reduced} level style={{ left: '33%', right: 0, bottom: 'calc(var(--mp-bidrow) - 3.4vh)', height: '4.4vh' }} />
            </motion.div>
          )}
        </AnimatePresence>
      </main>

      <Footer m={m} />
      <Grain />
    </div>
  );
};

/* ---------------------------------------------------------------------------
   Phone: masthead, photo with disc, name over its edge, bid, ruler, 3 stubs, kitty chips
   --------------------------------------------------------------------------- */
const PhoneStage: React.FC<StageProps> = ({ live, activeEvent, reducedMotion: reduced, kiosk }) => {
  const m = useStageModel(live, activeEvent);
  const player = m.player;
  const nameRef = useFitText<HTMLHeadingElement>([player?.full_name]);
  const stubs = ledgerRows(m, 3);
  return (
    <div className={`mp-root mp-phone ${reduced ? 'mp-reduced' : ''}`} data-kiosk={kiosk ? '' : undefined}>
      {!kiosk ? <Masthead m={m} reduced={reduced} phone /> : <div />}
      {player ? (
        <>
          <div className="mp-p-hero" data-mp-anchor="info">
            <motion.div
              key={`d-${player.id}`}
              className="mp-disc"
              style={{ width: '62%', left: '58%', top: '44%', marginLeft: '-31%', marginTop: '-31%' }}
              initial={reduced ? { opacity: 0 } : { x: '120%' }}
              animate={{ x: 0, opacity: 1 }}
              transition={{ duration: 0.3, ease: EASE }}
            />
            <motion.div
              key={`p-${player.id}`}
              className="mp-block"
              data-mp-anchor="photo"
              style={{ inset: '10px 18% 22px 26%' }}
              initial={reduced ? { opacity: 0, rotate: -2 } : { x: '130%', rotate: 5 }}
              animate={{ x: 0, rotate: -2, opacity: 1 }}
              transition={{ delay: 0.08, duration: 0.32, ease: EASE }}
              onAnimationComplete={() => recordAnchor('photo', document.querySelector('[data-mp-anchor="photo"]'))}
            >
              <HalftonePhoto player={player} pitch={4} drift={!reduced} />
            </motion.div>
            <div className="absolute mp-mono" style={{ left: 14, top: 12, fontSize: 12, lineHeight: 1.5 }}>
                            <div className="font-display mp-x" style={{ fontWeight: 900, fontSize: 26, letterSpacing: '-0.02em' }}>{player.position}</div>
              <div>Ovr <b className="font-display mp-x" style={{ fontWeight: 900, fontSize: 18 }}>{player.rating}</b></div>
            </div>
            <h1 ref={nameRef} className="mp-p-name" style={{ ['--step' as string]: nameStep(player.full_name) }}>
              {nameLines(player.full_name).map((l, i) => (
                <span key={i} data-fit>{l}</span>
              ))}
            </h1>
          </div>
          <div className="mp-p-bid">
            {player.nickname && <div className="mp-serif mp-p-nick">“{nick(player.nickname)}”</div>}
            <div className="mp-mono" style={{ fontSize: 12 }}>
              {m.leaving ? 'No sale' : m.hasBids ? 'Current bid' : 'Opening price'}
            </div>
            <div className="flex items-end gap-3" style={{ minWidth: 0 }}>
              <div className="relative overflow-hidden flex-none">
                <BidValue amount={m.leaving ? m.startingBid : m.amount} reduced={reduced} className="mp-p-bidnum" muted={m.leaving} hl={m.hasBids && !m.leaving} />
              </div>
              <span className="mp-serif" style={{ fontSize: 24, lineHeight: 1, paddingBottom: 6 }}>tokens</span>
            </div>
            <div className="relative mp-p-held">
              <HeldBy m={m} reduced={reduced} crest="30px" />
            </div>
          </div>
          <PhoneTimer endsAt={live.timerEndsAt} total={m.timerSeconds} paused={m.paused} idle={!live.currentPlayer} reduced={reduced} />
          <div className="mp-p-stubs" style={{ gridTemplateRows: 'repeat(3, minmax(0, 1fr))' }}>
            {Array.from({ length: 3 }).map((_, i) => {
              const r = stubs[i];
              return (
                <AnimatePresence key={i} initial={false} mode="popLayout">
                  <motion.div
                    key={r?.key ?? `e${i}`}
                    className="mp-p-stub"
                    style={i === 0 && r ? { boxShadow: `inset 6px 0 0 ${r.kind === 'bid' ? fillOf(r.bid?.team) : 'var(--ink)'}`, paddingLeft: 14 } : undefined}
                    initial={reduced ? { opacity: 0 } : { y: -20, opacity: 0 }}
                    animate={{ y: 0, opacity: 1 }}
                    exit={{ opacity: 0, transition: { duration: 0.1 } }}
                    transition={{ delay: reduced ? 0 : i === 0 ? 0.33 : 0.06, duration: reduced ? 0.15 : 0.2, ease: EASE }}
                  >
                    {r?.kind === 'bid' && r.bid ? (
                      <>
                        <b>{r.bid.amount}</b>
                        <span className="flex items-center gap-2 mp-mono" style={{ fontSize: 12, minWidth: 0 }}>
                          <span className="truncate">{r.bid.team?.name}</span>
                          <Crest team={r.bid.team} size="24px" />
                        </span>
                      </>
                    ) : r?.kind === 'info' ? (
                      <>
                        <span className="mp-mono" style={{ fontSize: 12 }}>{r.label}</span>
                        <b>{r.value}</b>
                      </>
                    ) : r?.kind === 'purse' ? (
                      <>
                        <span className="flex items-center gap-2 mp-mono" style={{ fontSize: 12, minWidth: 0 }}>
                          <Crest team={r.team} size="24px" />
                          <span className="truncate">{r.team?.name}</span>
                        </span>
                        <b>{r.value}</b>
                      </>
                    ) : r?.kind === 'returned' ? (
                      <span className="mp-mono" style={{ fontSize: 12, color: 'var(--mp-petrol)' }}>Returned to pool</span>
                    ) : (
                      <span />
                    )}
                  </motion.div>
                </AnimatePresence>
              );
            })}
          </div>
        </>
      ) : (
        <PhoneIdle m={m} reduced={reduced} />
      )}
      <div className="mp-p-kitty">
        {live.teams.map(t => (
          <div key={t.id} className="mp-chip" data-lead={t.id === m.leader?.id ? '' : undefined}>
            <Crest team={t} size="28px" />
            <span className="flex flex-col">
              <b>{walletLeft(t)}</b>
              <span className="mp-mono" style={{ fontSize: 12 }}>{t.name}</span>
            </span>
          </div>
        ))}
      </div>
      {m.paused && player && (
        <div className="absolute pointer-events-none" style={{ left: 0, right: 0, top: '66%', height: 50, zIndex: 20 }}>
          <Tape reduced={reduced} level style={{ left: 0, right: 0, top: 0, height: 40 }} />
        </div>
      )}
      <Grain />
    </div>
  );
};

const PhoneIdle: React.FC<{ m: StageModel; reduced: boolean }> = ({ m, reduced }) => {
  const next = m.upcoming.slice(0, 3);
  return (
    <motion.div
      className="flex flex-col"
      style={{ gridRow: '2 / span 4', padding: '16px 14px', gap: 14, minHeight: 0 }}
      initial={reduced ? { opacity: 0 } : { clipPath: 'inset(0 100% 0 0)' }}
      animate={reduced ? { opacity: 1 } : { clipPath: 'inset(0 0% 0 0)' }}
      transition={{ duration: 0.3, ease: EASE }}
    >
      <div style={{ borderBottom: '1.5px solid var(--ink)', paddingBottom: 8 }}>
        <div className="mp-serif" style={{ fontSize: 22, lineHeight: 1 }}>{next.length ? 'contents' : 'full time'}</div>
        <h1 className="mp-contents-title" style={{ fontSize: 42 }}>{next.length ? 'Next in the ring' : 'The book is closed'}</h1>
      </div>
      <div className="grid grid-cols-3 gap-3" style={{ flex: 'none', height: 230 }}>
        {next.map((ap, i) => (
          <div key={ap.id} className="mp-sticker flex flex-col" style={{ rotate: `${ROT[i]}deg`, padding: 4, boxShadow: '3px 3px 0 var(--ink)' }}>
            <HalftonePhoto player={ap.player} pitch={3} style={{ flex: 1, minHeight: 0 }} />
            <div className="mp-sticker-strip" style={{ padding: '4px 5px' }}>
              <Fit className="mp-strip-name" max={12}>{ap.player?.full_name.split(' ').slice(-1)[0] ?? ''}</Fit>
            </div>
            <span className="mp-num-dot" style={{ width: 30, height: 30, top: -10, left: -10, fontSize: 13 }}>{pad2(ap.order_index + 1)}</span>
          </div>
        ))}
      </div>
      <div className="flex items-baseline gap-3">
        <b className="font-display mp-x" style={{ fontWeight: 900, fontSize: 84, lineHeight: 0.8, letterSpacing: '-0.04em' }}>{pad2(m.soldCount)}</b>
        <em className="mp-serif" style={{ fontSize: 30, color: 'var(--mp-verm)' }}>sold</em>
        <span className="mp-mono" style={{ fontSize: 12 }}>{m.toGo} to go</span>
      </div>
      <div className="mp-toc" style={{ minHeight: 0, overflow: 'hidden' }}>
        <div className="mp-mono" style={{ fontSize: 12, color: 'var(--muted)', paddingBottom: 4 }}>Later in the programme</div>
        {m.upcoming.slice(3, 7).map(ap => (
          <div key={ap.id} className="mp-toc-row" style={{ fontSize: 15, gridTemplateColumns: '3ch auto minmax(1ch, 1fr) auto' }}>
            <b>{pad2(ap.order_index + 1)}</b>
            <span className="mp-x-name">{ap.player?.full_name}</span>
            <i />
            <span className="mp-mono" style={{ fontSize: 12 }}>{ap.player?.position?.replace('_', '-')}</span>
          </div>
        ))}
      </div>
    </motion.div>
  );
};

export const PressStage: React.FC<StageProps> = props => {
  const phone = useIsPhone();
  return phone ? <PhoneStage {...props} /> : <DeskStage {...props} />;
};

export { Crest };
