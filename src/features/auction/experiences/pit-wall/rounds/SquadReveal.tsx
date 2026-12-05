import React, { useEffect, useMemo, useRef } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import type { Player, PlayerPosition, TeamMember } from '@/types/database.types';
import type { SquadRevealProps } from '../../../rounds/contract';
import { buildLineup, type Line } from '../../../rounds/formation';
import { revealMomentAt, revealPlan } from '../../../rounds/timing';
import { sortMembers } from '../../../rounds/SquadReveal';
import { POS_SHORT, POS_WORD, useViewport } from '../../../rounds/shared';
import { Chip, RollSwap, SNAP, fillOf, glue, inkOn, nameK, pad2, splitName } from '../shared';
import { preloadPitSamples } from '../sfx';
import { INTRO_LIGHTS, playPitReveal } from './sfx';
import { useRevealClock } from './useRevealClock';
import { slot } from './util';
import './rounds.css';

type Member = TeamMember & { player?: Player };
/** Starting grid, front row first: forwards at the front, the keeper at the back. */
const GRID_LINES: Line[] = ['FWD', 'MID', 'DEF', 'GK'];

/**
 * Pit Wall squad reveal: the team's starting grid fills the timing tower (the shared
 * revealTimeline: every screen lands each driver at the same moment, late joiners land
 * mid-sequence).
 * intro    the start gantry: five lights on one by one under the team-colour panel, lights out
 * players  each driver rolls into the tower on the impact beat as the white leading row (P1, P2…),
 *          the spotlight cuts to the driver (photo, grid slot, position plate, name), the
 *          formation grid fills its slot; team radio calls each one. Starters, then the pit lane.
 * lockup   the spotlight becomes the team panel with a chequered band (SQUAD LOCKED), the tower
 *          flashes down, radio: "That's the grid"; then it rests on the end state.
 */
export const PitWallSquadReveal: React.FC<SquadRevealProps> = ({ team, members, variant, playersOnField, label, mine, startedAt, reducedMotion: reduced, sound }) => {
  const phone = variant === 'phone';
  const { h: vh } = useViewport();
  useEffect(preloadPitSamples, []);

  const lineup = useMemo(() => buildLineup(sortMembers(members), m => m.player?.position, playersOnField), [members, playersOnField]);
  const order = lineup.order;
  const n = order.length;
  const benchFrom = n - lineup.bench.length;
  const indexOf = useMemo(() => new Map(order.map((m, i) => [m.id, i])), [order]);
  const plan = useMemo(() => revealPlan(n, reduced), [n, reduced]);
  const { t, mountT } = useRevealClock(startedAt, plan, `pw-sr:${team.id}:${startedAt}`);
  const m = revealMomentAt(plan, t);
  const staticUpTo = plan.impacts.filter(x => x <= mountT + plan.flight).length;
  const lockup = m.phase === 'lockup';
  const lockLive = lockup && mountT < plan.lockup && !reduced;

  // ------------------------------------------------------------ sound + haptics
  const cueKey = `${team.id}:${startedAt}`;
  const vibrate = phone;
  const prevLanded = useRef<number | null>(null);
  useEffect(() => {
    if (mountT < plan.introEnd - 300) playPitReveal({ kind: 'intro' }, cueKey, { sound, vibrate, mine: !!mine });
  }, [cueKey, mountT, plan.introEnd, sound, vibrate, mine]);
  useEffect(() => {
    if (m.flying !== null && m.flying >= staticUpTo && !reduced) playPitReveal({ kind: 'whoosh', i: m.flying }, cueKey, { sound, vibrate, mine: !!mine });
  }, [m.flying, staticUpTo, cueKey, sound, vibrate, mine, reduced]);
  useEffect(() => {
    const from = prevLanded.current ?? staticUpTo;
    prevLanded.current = m.landed;
    for (let i = Math.max(from, staticUpTo); i < m.landed; i++) {
      playPitReveal({ kind: 'slam', i, power: n > 1 ? i / (n - 1) : 1 }, cueKey, { sound, vibrate, mine: !!mine });
    }
  }, [m.landed, staticUpTo, n, cueKey, sound, vibrate, mine]);
  useEffect(() => {
    if (lockup && mountT < plan.lockup) playPitReveal({ kind: 'lockup' }, cueKey, { sound, vibrate, mine: !!mine });
  }, [lockup, mountT, plan.lockup, cueKey, sound, vibrate, mine]);

  // ------------------------------------------------------------ sizes
  const fill = fillOf(team);
  const ink = inkOn(fill);
  const u = (phone ? 0.84 : 1) * (vh / 100);
  const headH = phone ? 92 : Math.max(48, 8 * u);
  const radioH = phone ? 60 : 10 * u;
  const spotH = phone ? Math.round(vh * 0.25) : 0;
  const pitLabel = lineup.bench.length ? (phone ? 22 : 3.4 * u) : 0;
  const towerAvail = vh - headH - radioH - spotH - (phone ? 30 : 2.2 * u) - (phone ? 26 : 5 * u) - pitLabel;
  // Phone on its side (stage layout, under 560px tall): no tower heading, and rows sized to fit
  // the tower exactly (padding, two cell gaps, the pit-lane label) instead of the 24px floor.
  const short = !phone && vh < 560;
  const shortAvail = vh - 2 * Math.max(8, 1.1 * u) - headH - radioH - 3 * 2 - 12 - pitLabel;
  const rowH = short
    ? Math.max(16, Math.min(8.4 * u, (shortAvail - n * 2) / Math.max(1, n)))
    : Math.max(24, Math.min((phone ? 6.2 : 8.4) * u * (phone ? 1.19 : 1), (towerAvail - n * 2) / Math.max(1, n)));

  const curIdx = m.flying ?? (m.landed > 0 ? m.landed - 1 : null);
  const cur = curIdx != null ? order[curIdx] : undefined;
  const landedCount = Math.min(m.landed, n);
  const leadIdx = m.landed > 0 && !lockup ? m.landed - 1 : -1;

  // radio caption
  const curName = cur ? splitName(cur.player?.full_name).last || cur.player?.full_name || 'Driver' : '';
  const radio =
    m.phase === 'intro'
      ? { from: 'Race control', text: 'Lights out and away we go.' }
      : lockup
        ? { from: team.name, text: `That's the grid. ${slot(0)} to ${slot(n - 1)}, locked in.` }
        : cur
          ? { from: team.name, text: curIdx != null && curIdx >= benchFrom ? `${curName}, in the pit lane.` : `${curName} lines up ${slot(curIdx ?? 0)}.` }
          : { from: 'Pit wall', text: 'Grid is forming.' };

  // ------------------------------------------------------------ tower rows
  const towerRow = (mem: Member, i: number) => {
    const p = mem.player;
    const bench = i >= benchFrom;
    const state = i < m.landed ? 'landed' : 'pending';
    const live = i >= staticUpTo && !reduced;
    const { first, last } = splitName(p?.full_name);
    const pos = (p?.position ?? 'ALL_ROUNDER') as PlayerPosition;
    return (
      <div className="pwr-trow" key={mem.id} style={{ height: rowH, '--i': i } as React.CSSProperties} data-state={state} data-lead={i === leadIdx ? '' : undefined} data-live={live ? '' : undefined} data-lock={lockLive ? '' : undefined}>
        <span className="pwr-trow-slot">{slot(i)}</span>
        {state === 'landed' ? (
          <div className="pwr-trow-in" data-bench={bench ? '' : undefined}>
            <span className="pw-tick" style={{ background: team.primary_color || fill }} />
            <span className="pwr-trow-pos">{POS_SHORT[pos]}</span>
            <span className="pwr-trow-name">
              {!phone && first && <small>{first.charAt(0)}.</small>}
              {last || p?.full_name || 'Player'}
            </span>
            {mem.assignment_type === 'captain' && <span className="pwr-trow-c">C</span>}
            <span className="pwr-trow-tag">{bench ? 'PIT' : 'GRID'}</span>
          </div>
        ) : (
          <div className="pwr-trow-empty" />
        )}
      </div>
    );
  };
  const rows: React.ReactNode[] = [];
  order.forEach((mem, i) => {
    if (i === benchFrom && lineup.bench.length) rows.push(<span className="pw-label pwr-pitlane" key="pit" style={{ height: pitLabel }}>Pit lane</span>);
    rows.push(towerRow(mem, i));
  });

  // ------------------------------------------------------------ spotlight
  const curP = cur?.player;
  const curPos = (curP?.position ?? 'ALL_ROUNDER') as PlayerPosition;
  const curSplit = splitName(curP?.full_name);
  const spot = (
    <div className="pwr-cell pwr-spot" style={{ '--i': 2 } as React.CSSProperties}>
      <div className="pwr-in">
        {!lockup && (
          <>
            <div className="pwr-spot-photo">
              <AnimatePresence initial={false}>
                {cur && (
                  <motion.div
                    key={cur.id}
                    className="pwr-spot-photo-in"
                    initial={reduced ? { opacity: 0 } : { clipPath: 'inset(0 0 0 100%)' }}
                    animate={reduced ? { opacity: 1 } : { clipPath: 'inset(0 0 0 0%)' }}
                    exit={reduced ? { opacity: 0 } : { clipPath: 'inset(0 100% 0 0)' }}
                    transition={{ duration: reduced ? 0.15 : 0.34, ease: SNAP }}
                  >
                    {curP?.photo_url ? <img src={curP.photo_url} alt="" draggable={false} /> : <div className="pw-photo-fallback">{(curP?.full_name || '?').charAt(0)}</div>}
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
            <div className="pwr-spot-txt">
              <span className="pw-label">{cur ? (curIdx != null && curIdx >= benchFrom ? 'Pit lane' : 'On the grid') : 'Grid forming'}</span>
              <RollSwap k={`s${cur?.id ?? 'none'}`} reduced={reduced} className="pwr-spot-slot">
                <span>{cur ? slot(curIdx ?? 0) : '–'}</span>
              </RollSwap>
              <RollSwap k={`p${cur?.id ?? 'none'}`} reduced={reduced} delay={0.05} className="pwr-spot-pos">
                {cur ? (
                  <span>
                    <b className="pwr-plate-s">{POS_SHORT[curPos]}</b> {POS_WORD[curPos]}
                  </span>
                ) : (
                  <span />
                )}
              </RollSwap>
              <RollSwap k={`f${cur?.id ?? 'none'}`} reduced={reduced} delay={0.1} className="pwr-spot-first">
                <span>{cur ? (curP?.nickname ? `“${curP.nickname}”` : curSplit.first) : ''}</span>
              </RollSwap>
              <RollSwap k={`n${cur?.id ?? 'none'}`} reduced={reduced} delay={0.14} className="pwr-spot-sur">
                <span style={{ '--k': nameK(curSplit.last, 8, 11) } as React.CSSProperties}>{cur ? curSplit.last || curP?.full_name : ''}</span>
              </RollSwap>
              <div className="pw-rule pwr-spot-rule" key={`rule-${m.landed}`} data-hit={m.landed > staticUpTo && !reduced ? '' : undefined}>
                <i />
              </div>
            </div>
          </>
        )}
        {lockup && (
          <motion.div
            className="pwr-lock"
            style={{ background: fill, color: ink }}
            initial={lockLive ? { clipPath: 'inset(50% 0 50% 0 round 4px)' } : reduced && mountT < plan.lockup ? { opacity: 0 } : false}
            animate={{ clipPath: 'inset(0% 0 0% 0 round 4px)', opacity: 1 }}
            transition={{ duration: reduced ? 0.2 : 0.32, ease: SNAP }}
          >
            <i className="pwr-cheq" aria-hidden />
            <span className="pw-label" style={{ color: ink, letterSpacing: '0.3em' }}>{mine ? 'Your squad' : 'Squad locked'}</span>
            <span className="pwr-lock-row">
              <Chip team={team} className="pwr-lock-chip" style={{ boxShadow: `inset 0 0 0 0.06em ${ink === '#FFFFFF' ? 'rgb(255 255 255 / .9)' : 'rgb(17 18 19 / .85)'}` }} />
              <span className="pwr-lock-name" style={{ '--k': nameK(team.name, 11, 15) } as React.CSSProperties}>{glue(team.name)}</span>
            </span>
            <span className="pwr-lock-sub">
              {n} {n === 1 ? 'driver' : 'drivers'}
              {lineup.formation ? ` · ${lineup.formation}` : ''}
            </span>
          </motion.div>
        )}
      </div>
    </div>
  );

  // ------------------------------------------------------------ formation grid (stage)
  const gridSlot = (mem: Member) => {
    const i = indexOf.get(mem.id) ?? 0;
    const on = i < m.landed;
    const last = splitName(mem.player?.full_name).last || mem.player?.full_name || '';
    return (
      <span className="pwr-gslot" key={mem.id} data-on={on ? '' : undefined} data-live={on && i >= staticUpTo && !reduced ? '' : undefined} data-lead={i === leadIdx ? '' : undefined}>
        <small>{slot(i)}</small>
        <b>{on ? last : ''}</b>
      </span>
    );
  };
  const grid = !phone && (
    <div className="pwr-cell pwr-grid" style={{ '--i': 3 } as React.CSSProperties}>
      <div className="pwr-in">
        {GRID_LINES.filter(l => lineup.lines[l].length).map(l => (
          <div className="pwr-gline" key={l}>
            <span className="pw-label">{l}</span>
            <div className="pwr-gslots">{lineup.lines[l].map(gridSlot)}</div>
          </div>
        ))}
        {lineup.bench.length > 0 && (
          <div className="pwr-gline" data-bench="">
            <span className="pw-label">Pit</span>
            <div className="pwr-gslots">{lineup.bench.map(gridSlot)}</div>
          </div>
        )}
      </div>
    </div>
  );

  return (
    <motion.div
      className="pwr-show pwr-sr"
      data-variant={variant}
      data-phase={m.phase}
      data-short={short ? '' : undefined}
      data-mine={mine ? '' : undefined}
      data-reduced={reduced ? '' : undefined}
      data-squad-reveal=""
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.15, ease: 'linear' }}
      role="region"
      aria-label={`${mine ? 'Your squad' : 'Squad reveal'}: ${team.name}`}
      style={{ '--rh': `${rowH}px`, gridTemplateRows: phone ? `${headH}px ${spotH}px minmax(0,1fr) ${radioH}px` : `${headH}px minmax(0,1fr) ${Math.round(31 * u)}px ${radioH}px` } as React.CSSProperties}
    >
      {/* header */}
      <div className="pwr-cell pwr-head pwr-sr-head" style={{ '--i': 0 } as React.CSSProperties}>
        <div className="pwr-in">
          <Chip team={team} className="pwr-head-chip" />
          <span className="pwr-head-team" style={{ '--k': nameK(team.name, 13, 18) } as React.CSSProperties}>{glue(team.name)}</span>
          <span className="pwr-head-tag" data-mine={mine || lockup ? '' : undefined}>
            {mine ? 'Your squad' : lockup ? 'Squad locked' : 'Squad reveal'}
            {label ? ` · ${label}` : ''}
          </span>
          {!phone && <span className="pwr-sp" />}
          {!phone && lineup.formation && (
            <span className="pwr-head-stat">
              <span className="pw-label">Formation</span>
              <b>{lineup.formation}</b>
            </span>
          )}
          <span className="pwr-head-stat">
            <span className="pw-label">Grid</span>
            <b>
              {pad2(landedCount)}
              <small>/{pad2(n)}</small>
            </b>
          </span>
        </div>
      </div>

      {/* timing tower */}
      <div className="pwr-cell pwr-sr-tower" style={{ '--i': 1 } as React.CSSProperties}>
        <div className="pwr-in">
          <span className="pw-label pwr-sr-tower-h">Starting grid</span>
          <div className="pwr-trows">{rows}</div>
        </div>
      </div>

      {spot}
      {grid}

      {/* team radio */}
      <div className="pwr-cell pwr-radio" style={{ '--i': 4 } as React.CSSProperties}>
        <div className="pwr-in">
          <span className="pw-tick" style={{ background: m.phase === 'intro' ? 'var(--accent)' : team.primary_color || fill }} />
          <span className="pwr-radio-from">
            <span className="pw-label">Team radio</span>
            <b>{radio.from}</b>
          </span>
          <RollSwap k={radio.text} reduced={reduced} className="pwr-radio-text">
            <span>“{radio.text}”</span>
          </RollSwap>
          <span className="pwr-wave" aria-hidden>
            {Array.from({ length: 9 }, (_, k) => (
              <i key={`${radio.text}-${k}`} style={{ '--k': k } as React.CSSProperties} />
            ))}
          </span>
        </div>
      </div>

      {/* intro: the start gantry over the team panel */}
      <AnimatePresence>
        {m.phase === 'intro' && (
          <motion.div
            key="intro"
            className="pwr-intro"
            initial={false}
            exit={reduced ? { opacity: 0, transition: { duration: 0.2 } } : { y: '-101%', transition: { duration: 0.34, ease: [0.55, 0, 0.8, 0.25] } }}
          >
            <div className="pwr-intro-gantry" aria-hidden>
              {[0, 1, 2, 3, 4].map(k => {
                const on = (INTRO_LIGHTS.first + k * INTRO_LIGHTS.every) * 1000 - mountT;
                const off = INTRO_LIGHTS.out * 1000 - mountT;
                const style = reduced
                  ? undefined
                  : ({ animationDelay: `${Math.round(on)}ms`, animationDuration: `${Math.max(1, Math.round(off - on))}ms` } as React.CSSProperties);
                return (
                  <span key={k} className="pwr-pod">
                    <i className="pwr-light pwr-ilight" style={style} />
                    <i className="pwr-light pwr-ilight" style={style} />
                  </span>
                );
              })}
            </div>
            <motion.div
              className="pwr-intro-panel"
              style={{ background: fill, color: ink }}
              initial={reduced ? { opacity: 0 } : { clipPath: 'inset(50% 0 50% 0 round 4px)' }}
              animate={reduced ? { opacity: 1 } : { clipPath: 'inset(0% 0 0% 0 round 4px)' }}
              transition={{ duration: reduced ? 0.2 : 0.34, ease: SNAP, delay: reduced ? 0 : 0.15 }}
            >
              <span className="pw-label" style={{ color: ink, letterSpacing: '0.3em' }}>
                {mine ? 'Your squad' : 'Squad reveal'}
                {label ? ` · ${label}` : ''}
              </span>
              <span className="pwr-lock-row">
                <Chip team={team} className="pwr-lock-chip" style={{ boxShadow: `inset 0 0 0 0.06em ${ink === '#FFFFFF' ? 'rgb(255 255 255 / .9)' : 'rgb(17 18 19 / .85)'}` }} />
                <span className="pwr-lock-name pwr-intro-name" style={{ '--k': nameK(team.name, 11, 15) } as React.CSSProperties}>{glue(team.name)}</span>
              </span>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
};

export default PitWallSquadReveal;
