import React, { useEffect, useMemo, useRef } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import type { Player, PlayerPosition, TeamMember } from '@/types/database.types';
import type { SquadRevealProps } from '../../../rounds/contract';
import { buildLineup } from '../../../rounds/formation';
import { revealMomentAt, revealPlan } from '../../../rounds/timing';
import { sortMembers } from '../../../rounds/SquadReveal';
import { POS_SHORT, POS_WORD, useViewport } from '../../../rounds/shared';
import { monogram } from '../../../live';
import { FlapRow, ReducedCtx, Silk, boardName } from '../Flap';
import { AMBER, Crest, fillOf, splitName, teamInk, two } from '../parts';
import { preloadSolariSamples } from '../sfx';
import { Louvre } from './Louvre';
import { playSolariReveal } from './sfx';
import { useRevealClock } from './useRevealClock';
import { boardStatus, boardSurname, fitTiles, tilesW } from './util';
import './rounds.css';

type Member = TeamMember & { player?: Player };
const DARK = '#0C0B09';

/**
 * Solari squad reveal: the team's departures board fills row by row (the shared revealTimeline:
 * every screen lands each row at the same moment, late joiners land mid-sequence).
 * intro    the board turns over to the team: crest tile, the name landing in team colours,
 *          SQUAD REVEAL / YOUR SQUAD, DEPARTING NOW
 * players  each row's drums turn over while the player is "in the air" and the row lands on the
 *          impact beat (amber highlight, heavy flap); the spotlight on the right turns over to the
 *          player (photo on slats, platform = position, surname big). Starters, then the bench.
 * lockup   the spotlight becomes the team lockup (SQUAD COMPLETE), an amber line sweeps down the
 *          board, the chime and applause; the board then rests on its end state.
 */
export const SolariSquadReveal: React.FC<SquadRevealProps> = ({ team, members, variant, playersOnField, label, mine, startedAt, reducedMotion: reduced, sound }) => {
  const phone = variant === 'phone';
  const { w: vw, h: vh } = useViewport();
  useEffect(preloadSolariSamples, []);

  const lineup = useMemo(() => buildLineup(sortMembers(members), m => m.player?.position, playersOnField), [members, playersOnField]);
  const order = lineup.order;
  const n = order.length;
  const benchFrom = n - lineup.bench.length;
  const plan = useMemo(() => revealPlan(n, reduced), [n, reduced]);
  const { t, mountT } = useRevealClock(startedAt, plan, `sf-sr:${team.id}:${startedAt}`);
  const m = revealMomentAt(plan, t);
  const staticUpTo = plan.impacts.filter(x => x <= mountT + plan.flight).length;
  const lockup = m.phase === 'lockup';
  const lockLive = lockup && mountT < plan.lockup && !reduced;

  // ------------------------------------------------------------ sound + haptics
  const cueKey = `${team.id}:${startedAt}`;
  const vibrate = phone;
  const prevLanded = useRef<number | null>(null);
  useEffect(() => {
    if (mountT < plan.introEnd - 300) playSolariReveal({ kind: 'intro' }, cueKey, { sound, vibrate, mine: !!mine });
  }, [cueKey, mountT, plan.introEnd, sound, vibrate, mine]);
  useEffect(() => {
    if (m.flying !== null && m.flying >= staticUpTo && !reduced) {
      const len = boardSurname(order[m.flying]?.player?.full_name).length;
      playSolariReveal({ kind: 'whoosh', i: m.flying, len }, cueKey, { sound, vibrate, mine: !!mine });
    }
  }, [m.flying, staticUpTo, order, cueKey, sound, vibrate, mine, reduced]);
  useEffect(() => {
    const from = prevLanded.current ?? staticUpTo;
    prevLanded.current = m.landed;
    for (let i = Math.max(from, staticUpTo); i < m.landed; i++) {
      playSolariReveal({ kind: 'slam', i, power: n > 1 ? i / (n - 1) : 1 }, cueKey, { sound, vibrate, mine: !!mine });
    }
  }, [m.landed, staticUpTo, n, cueKey, sound, vibrate, mine]);
  useEffect(() => {
    if (lockup && mountT < plan.lockup) playSolariReveal({ kind: 'lockup' }, cueKey, { sound, vibrate, mine: !!mine });
  }, [lockup, mountT, plan.lockup, cueKey, sound, vibrate, mine]);

  // ------------------------------------------------------------ sizes
  const u = vh / 100;
  const surOf = (mem: Member | undefined) => boardSurname(mem?.player?.full_name, 12);
  const L = Math.max(4, ...order.map(x => surOf(x).length));
  const teamWord = boardName(team.name).slice(0, 18);
  const fill = fillOf(team);
  const tInk = teamInk(team);
  const pad = phone ? 14 : Math.round((2.2 * vw) / 100);
  const spotW = phone ? 0 : Math.round(vw * 0.33);
  const boardW = vw - pad * 2 - (phone ? 0 : spotW + pad);
  const headF = phone ? fitTiles(vw - pad * 2, teamWord.length, 5.2 * u, 1.3) : fitTiles(vw * 0.55, teamWord.length, 6.4 * u, 1.3);
  const headH = phone ? headF + 40 : Math.max(9 * u, headF + 3 * u);
  const spotH = phone ? Math.round(19 * u) : 0;
  const benchRule = lineup.bench.length ? (phone ? 26 : 4.4 * u) : 0;
  const colsH = phone ? 0 : 4 * u;
  const avail = vh - headH - spotH - benchRule - colsH - (phone ? 46 : 7 * u);
  const rowH = Math.max(26, Math.min((phone ? 6.4 : 8.6) * u, avail / Math.max(1, n)));
  const statusLen = phone ? 5 : 8;
  const statusK = 0.72;
  const photoW = phone ? 0 : rowH * 0.86;
  const noW = phone ? 0 : rowH * 0.7;
  const gaps = (phone ? 2 : 5) * (phone ? 8 : 0.012 * vw);
  const minFirst = phone ? 0 : 0.12 * boardW;
  const tileEm = tilesW(3) + tilesW(L) + tilesW(statusLen) * statusK;
  const tileF = Math.max(12, Math.min(rowH * 0.6, (boardW - photoW - noW - gaps - minFirst) / tileEm));
  const cols = phone
    ? `${tilesW(3) * tileF}px ${tilesW(L) * tileF}px minmax(0,1fr) ${tilesW(statusLen) * tileF * statusK}px`
    : `${noW}px ${tilesW(3) * tileF}px ${photoW}px ${tilesW(L) * tileF}px minmax(0,1fr) ${tilesW(statusLen) * tileF * statusK}px`;

  const curIdx = m.flying ?? (m.landed > 0 ? m.landed - 1 : null);
  const cur = curIdx != null ? order[curIdx] : undefined;
  const landedCount = Math.min(m.landed, n);

  // ------------------------------------------------------------ rows
  const row = (mem: Member, i: number) => {
    const p = mem.player;
    const bench = i >= benchFrom;
    const state = i < m.landed ? 'landed' : m.flying === i ? 'flying' : 'pending';
    const isStatic = i < staticUpTo;
    const pos = (p?.position ?? 'ALL_ROUNDER') as PlayerPosition;
    const sur = surOf(mem);
    const { first } = splitName(p?.full_name ?? '');
    const status = boardStatus(mem, bench, phone);
    const shown = state !== 'pending';
    const from = (s: string) => (isStatic ? s : undefined);
    return (
      <div
        className="sfr-row"
        key={mem.id}
        style={{ gridTemplateColumns: cols, height: rowH, columnGap: phone ? 8 : undefined }}
        data-now={state === 'landed' && i === m.landed - 1 && !lockup ? '' : undefined}
        data-hit={state === 'landed' && i === m.landed - 1 && !isStatic && !reduced ? '' : undefined}
        data-lock={lockLive ? '' : undefined}
      >
        {!phone && <span className="sf-plain sfr-row-no" style={{ fontSize: tileF * 0.62 }}>{two(i + 1)}</span>}
        <span style={{ fontSize: tileF }}>
          <FlapRow text={shown ? POS_SHORT[pos] : ''} from={from(POS_SHORT[pos])} length={3} stagger={30} steps={3} weight={7} ink={AMBER} label={POS_WORD[pos]} />
        </span>
        {!phone && (
          <span className="sfr-row-photo" style={{ fontSize: rowH * 0.3 }}>
            {state === 'landed' &&
              (p?.photo_url ? (
                <motion.img src={p.photo_url} alt="" draggable={false} initial={isStatic || reduced ? false : { opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.12, ease: 'linear' }} />
              ) : (
                <span>{monogram(p?.full_name ?? '?')}</span>
              ))}
          </span>
        )}
        <span style={{ fontSize: tileF }}>
          <FlapRow text={shown ? sur : ''} from={from(sur)} length={L} stagger={Math.min(28, 260 / L)} steps={6} weight={7} label={p?.full_name ?? 'Player'} />
        </span>
        <span className="sf-plain sfr-row-first" style={{ fontSize: tileF * (phone ? 0.5 : 0.55), opacity: state === 'landed' ? 1 : 0 }}>
          {phone ? '' : p?.nickname ? `“${p.nickname}”` : first}
        </span>
        <span style={{ fontSize: tileF * statusK, justifySelf: 'end' }}>
          <FlapRow
            text={state === 'landed' ? status : ''}
            from={from(status)}
            length={statusLen}
            stagger={20}
            steps={4}
            weight={7}
            ink={bench ? 'var(--muted)' : mem.assignment_type === 'captain' ? AMBER : 'var(--ink)'}
            label={status}
          />
        </span>
        <i className="sfr-sweep" style={{ animationDelay: `${i * 70}ms` }} />
      </div>
    );
  };

  const rows: React.ReactNode[] = [];
  order.forEach((mem, i) => {
    if (i === benchFrom && lineup.bench.length) {
      rows.push(
        <div className="sfr-bench-rule" key="bench" style={{ height: benchRule }}>
          <Silk style={{ fontSize: phone ? 12 : Math.max(13, 1.9 * u) }}>Bench</Silk>
        </div>
      );
    }
    rows.push(row(mem, i));
  });

  // ------------------------------------------------------------ header
  const tag = mine ? 'Your squad' : lockup ? 'Squad complete' : 'Squad reveal';
  const header = (
    <header className="sfr-head" style={{ padding: phone ? `10px ${pad}px 8px` : `0 ${pad}px`, minHeight: headH, flexDirection: phone ? 'column' : 'row', alignItems: phone ? 'flex-start' : 'center', gap: phone ? 8 : undefined }}>
      <span className="sfr-dest-row" style={{ fontSize: headF }}>
        <Crest team={team} />
        <FlapRow text={teamWord} from={mountT >= plan.introEnd ? teamWord : undefined} length={teamWord.length} stagger={30} steps={4} weight={7} landedBg={fill} landedInk={tInk} label={team.name} />
      </span>
      <span className="sfr-head-right" style={phone ? { width: '100%', justifyContent: 'space-between' } : undefined}>
        <Silk style={{ fontSize: phone ? 13 : Math.max(14, 2.2 * u), color: mine || lockup ? AMBER : undefined }}>
          {tag}
          {label ? ` · ${label}` : ''}
        </Silk>
        {lineup.formation && !phone && (
          <span className="flex items-baseline" style={{ gap: '0.6em' }}>
            <Silk style={{ fontSize: Math.max(14, 2.2 * u) }}>Formation</Silk>
            <span className="sf-plain" style={{ fontSize: 3.6 * u }}>{lineup.formation}</span>
          </span>
        )}
        <span className="flex items-center" style={{ gap: '0.5em' }}>
          <Silk style={{ fontSize: phone ? 13 : Math.max(14, 2.2 * u) }}>Aboard</Silk>
          <span style={{ fontSize: phone ? 24 : 4.6 * u }}>
            <FlapRow text={two(landedCount)} length={2} kind="digits" stagger={0} weight={7} ink={AMBER} label={`${landedCount} of ${n}`} />
          </span>
          <span className="sf-plain" style={{ fontSize: phone ? 16 : 3 * u, color: 'var(--muted)' }}>/{two(n)}</span>
        </span>
      </span>
    </header>
  );

  // ------------------------------------------------------------ spotlight (or lockup)
  const spotSur = surOf(cur);
  const spotPos = (cur?.player?.position ?? 'ALL_ROUNDER') as PlayerPosition;
  const spotFirst = cur ? (cur.player?.nickname ? `“${cur.player.nickname}”` : splitName(cur.player?.full_name ?? '').first) : '';
  const lockWord = mine ? 'ALL ABOARD' : 'COMPLETE';
  const lockPanel = (
    <div className="sfr-lock">
      <Silk style={{ fontSize: phone ? 13 : Math.max(14, 2.2 * u), color: AMBER }}>{mine ? 'Your squad' : 'Squad'}</Silk>
      <span style={{ fontSize: phone ? fitTiles(vw - pad * 2, lockWord.length, 6 * u) : fitTiles(spotW - pad * 2, lockWord.length, 9 * u) }}>
        <FlapRow text={lockWord} from={lockLive ? undefined : lockWord} length={lockWord.length} stagger={40} steps={5} weight={7} landedBg={AMBER} landedInk={DARK} label={`Squad complete: ${team.name}`} />
      </span>
      <span className="sf-plain" style={{ fontSize: phone ? 16 : 3.2 * u, color: 'var(--ink)' }}>
        {n} {n === 1 ? 'player' : 'players'}
        {lineup.formation ? ` · ${lineup.formation}` : ''}
      </span>
      {!phone && (
        <span className="sfr-dest-row" style={{ fontSize: Math.min(8 * u, (spotW - pad * 2) * 0.2), gap: '0.4em' }}>
          <Crest team={team} />
          <span className="sf-plain" style={{ fontSize: '0.6em', color: 'var(--ink)' }}>{boardName(team.name)}</span>
        </span>
      )}
    </div>
  );

  const spotlight = phone ? (
    <div className="sfr-spot-phone" style={{ height: spotH, padding: `0 ${pad}px`, display: 'flex', gap: 12, alignItems: 'stretch' }}>
      {lockup ? (
        lockPanel
      ) : (
        <>
          <Louvre player={cur?.player} open={!!cur} reduced={reduced} slats={6} step={45} style={{ width: spotH * 0.8, height: '100%', flex: 'none' }} />
          <div className="flex flex-col justify-center min-w-0" style={{ gap: 8 }}>
            <Silk style={{ fontSize: 12 }}>{cur ? `Now boarding · ${two((curIdx ?? 0) + 1)}` : 'Boarding'}</Silk>
            <span style={{ fontSize: Math.min(5 * u, 34) }}>
              <FlapRow text={cur ? POS_SHORT[spotPos] : ''} length={3} stagger={30} steps={3} weight={7} landedBg={AMBER} landedInk={DARK} label={POS_WORD[spotPos]} />
            </span>
            <span style={{ fontSize: fitTiles(vw - pad * 2 - spotH * 0.8 - 12, L, 6 * u) }}>
              <FlapRow text={spotSur} length={L} stagger={22} steps={5} weight={7} label={cur?.player?.full_name ?? ''} />
            </span>
          </div>
        </>
      )}
    </div>
  ) : (
    <aside className="sfr-spot" style={{ width: spotW, paddingLeft: pad }}>
      {lockup ? (
        lockPanel
      ) : (
        <>
          <div className="sfr-spot-meta">
            <Silk style={{ fontSize: Math.max(14, 2.2 * u), color: cur ? AMBER : undefined }}>{cur ? 'Now boarding' : 'Boarding'}</Silk>
            <span className="sf-plain" style={{ fontSize: 2.8 * u, color: 'var(--muted)' }}>{cur ? `${two((curIdx ?? 0) + 1)} / ${two(n)}` : ''}</span>
          </div>
          <Louvre player={cur?.player} open={!!cur} reduced={reduced} slats={9} step={40} style={{ width: '100%', height: `${Math.round(44 * u)}px` }} />
          <div className="sfr-plat-row">
            <span style={{ fontSize: 7 * u }}>
              <FlapRow text={cur ? POS_SHORT[spotPos] : ''} length={3} stagger={30} steps={3} weight={7} landedBg={AMBER} landedInk={DARK} label={POS_WORD[spotPos]} />
            </span>
            <span className="sf-plain sfr-plat-word" style={{ fontSize: 3 * u }}>{cur ? POS_WORD[spotPos] : ''}</span>
          </div>
          <span className="sf-plain sfr-first" style={{ fontSize: 3.6 * u, minHeight: 3.6 * u }}>{spotFirst || ' '}</span>
          <span style={{ fontSize: fitTiles(spotW - pad, L, 11 * u) }}>
            <FlapRow text={spotSur} length={L} stagger={22} steps={5} weight={7} label={cur?.player?.full_name ?? ''} />
          </span>
        </>
      )}
    </aside>
  );

  return (
    <ReducedCtx.Provider value={reduced}>
      <motion.div
        className="sfr-show sf-root"
        data-variant={variant}
        data-phase={m.phase}
        data-mine={mine ? '' : undefined}
        data-squad-reveal=""
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: 0.15, ease: 'linear' }}
        role="region"
        aria-label={`${mine ? 'Your squad' : 'Squad reveal'}: ${team.name}`}
      >
        {header}
        <div className="sf-dbl" />
        {phone && spotlight}
        {phone && <div className="sf-dbl" />}
        <main className="sfr-sr-main" style={{ padding: phone ? `8px ${pad}px 12px` : `${Math.round(2.4 * u)}px ${pad}px ${Math.round(3 * u)}px`, gap: pad }}>
          <section className="sfr-sr-board">
            {!phone && (
              <div className="sfr-cols" style={{ gridTemplateColumns: cols, height: colsH }}>
                <Silk>No</Silk>
                <Silk>Pos</Silk>
                <span />
                <Silk>Player</Silk>
                <span />
                <Silk style={{ justifySelf: 'end' }}>Status</Silk>
              </div>
            )}
            {rows}
          </section>
          {!phone && spotlight}
        </main>

        <AnimatePresence>
          {m.phase === 'intro' && (
            <motion.div
              key="intro"
              className="sfr-intro"
              style={{ padding: `0 ${phone ? pad : Math.round(vw * 0.08)}px` }}
              exit={{ opacity: 0, transition: { duration: 0.14, ease: 'linear' } }}
            >
              <Silk style={{ fontSize: phone ? 14 : Math.max(16, 2.6 * u), color: mine ? AMBER : undefined }}>
                {mine ? 'Your squad' : 'Squad reveal'}
                {label ? ` · ${label}` : ''}
              </Silk>
              <span className="sfr-intro-row" style={{ fontSize: phone ? fitTiles(vw - pad * 2, teamWord.length, 9 * u, 1.3) : fitTiles(vw * 0.84, teamWord.length, 20 * u, 1.3) }}>
                <Crest team={team} />
                <FlapRow text={teamWord} length={teamWord.length} delay={reduced ? 0 : 250} stagger={55} steps={6} weight={7} landedBg={fill} landedInk={tInk} label={team.name} />
              </span>
              <span style={{ fontSize: phone ? 30 : 6 * u }}>
                <FlapRow text="DEPARTING NOW" length={13} delay={reduced ? 0 : 1100} stagger={35} steps={4} weight={7} ink={AMBER} label="Departing now" />
              </span>
            </motion.div>
          )}
        </AnimatePresence>
      </motion.div>
    </ReducedCtx.Provider>
  );
};

export default SolariSquadReveal;
