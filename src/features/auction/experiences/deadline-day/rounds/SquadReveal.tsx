import React, { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { AnimatePresence, animate, motion } from 'motion/react';
import type { Player, PlayerPosition, TeamMember } from '@/types/database.types';
import { PlayerPhoto } from '../../../console/PlayerPhoto';
import type { SquadRevealProps } from '../../../rounds/contract';
import { buildLineup, LINES, type Line } from '../../../rounds/formation';
import { revealMomentAt, revealPlan } from '../../../rounds/timing';
import { setRoundsBusy } from '../../../rounds/busy';
import { sortMembers } from '../../../rounds/SquadReveal';
import { rand, useViewport } from '../../../rounds/shared';
import { EASE_IN, EASE_OVER, EASE_SNAP, Shield, fillOf, inkOn, nameScale, pad2, posShort, splitName } from '../shared';
import { useRevealClock } from './clock';
import { CARD_ASPECT, fitBoard } from './layout';
import { playRevealCue } from './sfx';
import { NewsTicker, Wipes } from './parts';
import './rounds.css';

type Member = TeamMember & { player?: Player };

const LINE_WORD: Record<Line, string> = { GK: 'Goalkeeper', DEF: 'Defence', MID: 'Midfield', FWD: 'Attack' };
const posOf = (m: Member) => (m.player?.position ?? 'ALL_ROUNDER') as PlayerPosition;

/**
 * Deadline Day squad reveal: the club's squad announcement on deadline night.
 *   intro     broadcast cut into the team's colours: BREAKING, SQUAD ANNOUNCEMENT, crest, name
 *   players   the window board: each signing card is hurled in spinning and slammed into its
 *             slot (GK, defence, midfield, attack, bench); flash, shake, a hit that climbs in
 *             pitch; the lower third confirms each one; the signings clock counts up
 *   lockup    SQUAD CONFIRMED strap with HERE WE GO, the studio roars
 * Timed by rounds/timing revealPlan from `startedAt`: late joiners land mid-sequence or on the end
 * state. Reduced motion: fades on the same beats.
 */
export const DeadlineSquadReveal: React.FC<SquadRevealProps> = ({ team, members, variant, playersOnField, label, mine, startedAt, reducedMotion: reduced, sound }) => {
  const phone = variant === 'phone';
  const fill = fillOf(team);
  const ink = inkOn(fill);
  const { w: vw, h: vh } = useViewport();
  const lineup = useMemo(() => buildLineup(sortMembers(members), m => m.player?.position, playersOnField), [members, playersOnField]);
  const order = lineup.order;
  const indexOf = useMemo(() => new Map(order.map((m, i) => [m.id, i])), [order]);
  const plan = useMemo(() => revealPlan(order.length, reduced), [order.length, reduced]);
  const { t, mountT } = useRevealClock(startedAt, plan);
  const m = revealMomentAt(plan, t);
  /** Cards already down (or in the air) when this viewer arrived: shown in place, no slam. */
  const staticUpTo = plan.impacts.filter(x => x <= mountT + plan.flight).length;
  const shakeRef = useRef<HTMLDivElement>(null);
  const prevLanded = useRef<number | null>(null);
  const busyKey = `sr:dd:${team.id}:${startedAt}`;
  const cueKey = `${team.id}:${startedAt}`;
  const cue = { sound, vibrate: phone, mine: !!mine };

  useEffect(() => {
    setRoundsBusy(busyKey, t < plan.settled);
    return () => setRoundsBusy(busyKey, false);
  }, [busyKey, t, plan.settled]);
  useEffect(() => {
    if (mountT < plan.introEnd - 300) playRevealCue({ kind: 'intro' }, cueKey, cue);
  }, [cueKey, mountT, plan.introEnd, sound]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (m.flying !== null && m.flying >= staticUpTo && !reduced) playRevealCue({ kind: 'whoosh', i: m.flying }, cueKey, cue);
  }, [m.flying, staticUpTo, cueKey, sound, reduced]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const from = prevLanded.current ?? staticUpTo;
    prevLanded.current = m.landed;
    const n = order.length;
    for (let i = Math.max(from, staticUpTo); i < m.landed; i++) {
      const power = n > 1 ? i / (n - 1) : 1;
      playRevealCue({ kind: 'slam', i, power }, cueKey, cue);
      const el = shakeRef.current;
      if (el && !reduced) {
        const a = (phone ? 4 : 6) + power * (phone ? 5 : 10);
        animate(el, { x: [0, -a, a * 0.8, -a * 0.5, a * 0.25, 0], y: [0, a * 0.6, -a * 0.5, a * 0.3, 0, 0] }, { duration: 0.34, ease: 'easeOut' });
      }
    }
  }, [m.landed, staticUpTo, order.length, cueKey, sound, reduced, phone]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (m.phase === 'lockup' && mountT < plan.lockup) playRevealCue({ kind: 'lockup' }, cueKey, cue);
  }, [m.phase, mountT, plan.lockup, cueKey, sound]); // eslint-disable-line react-hooks/exhaustive-deps

  const fit = fitBoard(variant, vw, vh, LINES.map(l => lineup.lines[l].length), lineup.bench.length);
  const lines = (phone ? [...LINES].reverse() : [...LINES]).filter(l => lineup.lines[l].length > 0);
  const landed = Math.min(m.landed, order.length);
  const lockup = m.phase === 'lockup';
  const latest = landed > 0 ? order[landed - 1] : null;
  const playLock = lockup && mountT < plan.lockup;

  const renderSlot = (mem: Member, bench: boolean) => {
    const i = indexOf.get(mem.id) ?? 0;
    const state = i < m.landed ? 'landed' : m.flying === i ? 'flying' : 'pending';
    const live = i >= staticUpTo;
    const h = bench ? fit.benchH : fit.cardH;
    return (
      <div className="ddr-slot" key={mem.id} data-bench={bench ? '' : undefined} style={{ '--h': `${h}px`, '--w': `${Math.round(h * CARD_ASPECT)}px` } as React.CSSProperties}>
        <div className="ddr-ghost" data-hide={state !== 'pending' ? '' : undefined}>
          <span className="dd-display">{posShort(posOf(mem))}</span>
          <span className="dd-mono">TBC</span>
        </div>
        {state !== 'pending' && (
          <SigningCard key={`c-${mem.id}`} member={mem} index={i} fly={live && !reduced} flightMs={plan.flight} reduced={reduced} captain={mem.assignment_type === 'captain'} />
        )}
        {state === 'landed' && live && !reduced && <i className="ddr-impact" key={`im-${i}`} />}
      </div>
    );
  };

  const footText = lockup
    ? `${team.name} · ${order.length} ${order.length === 1 ? 'player' : 'players'}${lineup.formation ? ` · ${lineup.formation}` : ''} · window closed`
    : latest
      ? `${latest.player?.full_name ?? 'Player'} · ${posShort(posOf(latest))}${latest.assignment_type === 'captain' ? ' · captain' : ''}${phone ? '' : ` · joins ${team.name}`}`
      : `${team.name} · ${order.length} ${order.length === 1 ? 'signing' : 'signings'} to confirm`;

  return (
    <motion.div
      className="ddr-show ddr-sr"
      data-variant={variant}
      data-phase={m.phase}
      data-mine={mine ? '' : undefined}
      data-reduced={reduced ? '' : undefined}
      data-squad-reveal=""
      style={{ '--t-fill': fill, '--t-ink': ink, '--t-2': team.secondary_color || fill } as React.CSSProperties}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.2 }}
      role="region"
      aria-label={`${mine ? 'Your squad' : 'Squad reveal'}: ${team.name}`}
    >
      <div className="ddr-shake" ref={shakeRef}>
        <header className="ddr-sr-head">
          <div className="ddr-sr-crest">
            <Shield team={team} keyline />
          </div>
          <div className="ddr-sr-title">
            <div className="ddr-sr-tags">
              <span className={`dd-plate ${lockup ? 'dd-plate--volt' : 'dd-plate--hot'} ddr-sr-tag`}>
                <span className="dd-in">
                  {!lockup && <i className="dd-dot dd-dot--live" />}
                  {lockup ? (mine ? 'Your squad · confirmed' : 'Squad confirmed') : mine ? 'Your squad' : 'Squad announcement'}
                </span>
              </span>
              {label && <span className="dd-label ddr-sr-label">{label}</span>}
            </div>
            <div className="ddr-sr-name dd-display" style={{ ['--k' as string]: nameScale(team.name, 14) }}>
              {team.name}
            </div>
          </div>
          <div className="ddr-sr-stats">
            {lineup.formation && (
              <div className="ddr-sr-stat">
                <span className="dd-label">Formation</span>
                <b className="dd-display">{lineup.formation}</b>
              </div>
            )}
            <div className="ddr-sr-stat ddr-sr-count" data-full={landed === order.length ? '' : undefined}>
              <span className="dd-label">Signed</span>
              <b className="dd-mono">
                {pad2(landed)}
                <small>/{pad2(order.length)}</small>
              </b>
            </div>
          </div>
        </header>

        <div className="ddr-board">
          <div className="ddr-lines">
            {lines.map(l => (
              <div className="ddr-line" key={l} data-line={l}>
                <span className="ddr-line-tag dd-label">{phone ? l : LINE_WORD[l]}</span>
                <div className="ddr-line-slots">{lineup.lines[l].map(mem => renderSlot(mem, false))}</div>
              </div>
            ))}
          </div>
          {lineup.bench.length > 0 && (
            <div className="ddr-bench" style={{ '--cols': fit.benchCols } as React.CSSProperties}>
              <span className="ddr-line-tag dd-label">Bench</span>
              <div className="ddr-bench-grid">{lineup.bench.map(mem => renderSlot(mem, true))}</div>
            </div>
          )}
        </div>

        <footer className="ddr-sr-foot">
          <span className={`dd-plate ${latest || lockup ? 'dd-plate--volt' : 'dd-plate--hot'} ddr-sr-foot-tag`}>
            <span className="dd-in dd-display">{lockup ? 'Here we go' : latest ? 'Confirmed' : 'Breaking'}</span>
          </span>
          <motion.span
            key={`${landed}:${lockup}`}
            className="ddr-sr-foot-text dd-display"
            initial={reduced || landed <= staticUpTo ? false : { clipPath: 'inset(-10% 100% -10% 0%)' }}
            animate={{ clipPath: 'inset(-10% -2% -10% 0%)' }}
            transition={{ duration: 0.24, ease: EASE_SNAP }}
          >
            {footText}
          </motion.span>
        </footer>
      </div>

      <AnimatePresence>
        {m.phase === 'intro' && (
          <Intro key="intro" team={team} label={label} mine={!!mine} reduced={reduced} skip={mountT > 0} count={order.length} formation={lineup.formation} />
        )}
      </AnimatePresence>

      {playLock && (
        <motion.div
          className="ddr-lock"
          aria-hidden
          initial={reduced ? { opacity: 0 } : { clipPath: 'inset(0% 100% 0% 0%)' }}
          animate={
            reduced
              ? { opacity: [0, 1, 1, 0] }
              : { clipPath: ['inset(0% 100% 0% 0%)', 'inset(0% 0% 0% 0%)', 'inset(0% 0% 0% 0%)', 'inset(0% 0% 0% 100%)'] }
          }
          transition={{ duration: 2.7, times: [0, 0.09, 0.88, 1], ease: [EASE_SNAP, 'linear', EASE_IN] }}
        >
          <div className="ddr-lock-strap">
            <span className="ddr-lock-word dd-display">{mine ? 'Your squad is in' : 'Squad confirmed'}</span>
            <motion.span
              className="dd-plate dd-plate--white ddr-lock-hwg"
              initial={reduced ? false : { scale: 2.2, rotate: -14, opacity: 0 }}
              animate={{ scale: 1, rotate: -6, opacity: 1 }}
              transition={{ duration: 0.24, ease: [0.55, 0, 0.9, 0.5], delay: 0.3 }}
            >
              <span className="dd-in dd-display">Here we go!</span>
            </motion.span>
          </div>
        </motion.div>
      )}
      {!reduced && m.landed > staticUpTo && <div className="ddr-flash ddr-sr-flash" key={`f-${m.landed}`} />}
      {playLock && !reduced && <div className="ddr-flash ddr-flash-volt" key="lockflash" />}
    </motion.div>
  );
};

/* ------------------------------------------------------------------ one signing card */

const SigningCard: React.FC<{ member: Member; index: number; fly: boolean; flightMs: number; reduced: boolean; captain: boolean }> = ({
  member,
  index,
  fly,
  flightMs,
  reduced,
  captain,
}) => {
  const p = member.player ?? null;
  const { first, last } = splitName(p?.full_name);
  const ref = useRef<HTMLDivElement>(null);

  // Hurled in from the left or right edge, spinning, accelerating into the slot.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (reduced) {
      const c = animate(el, { opacity: [0, 1] }, { duration: flightMs / 1000 });
      return () => c.stop();
    }
    if (!fly) return;
    const r1 = rand(index, 41);
    const r2 = rand(index, 42);
    const side = index % 2 ? -1 : 1;
    const spin = side * (360 + Math.round(r1 * 2) * 90);
    const c = animate(
      el,
      {
        x: [`${side * (70 + r2 * 25)}vw`, '0vw'],
        y: [`${(r1 - 0.5) * 70}vh`, '0vh'],
        rotate: [spin, 0],
        scale: [2.7, 1],
        opacity: [0, 1, 1],
      },
      { duration: flightMs / 1000, ease: [0.5, 0.05, 0.9, 0.45] }
    );
    return () => c.stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="ddr-card" ref={ref}>
      <div className="ddr-card-in" data-impact={fly && !reduced ? '' : undefined} style={{ animationDelay: `${flightMs}ms` }}>
        <div className="ddr-card-photo">
          <div className="ddr-unshear">
            <PlayerPhoto player={p} className="ddr-card-img" />
          </div>
        </div>
        <span className="ddr-card-pos dd-display">{posShort(posOf(member))}</span>
        {captain && <span className="ddr-card-cap dd-display">C</span>}
        <div className="ddr-card-name">
          {(p?.nickname || first) && <span className="ddr-card-first dd-display">{p?.nickname || first}</span>}
          <span className="ddr-card-last dd-display" style={{ ['--k' as string]: nameScale(last, 8) }}>
            {last}
          </span>
        </div>
      </div>
    </div>
  );
};

/* ------------------------------------------------------------------ intro */

const Intro: React.FC<{
  team: SquadRevealProps['team'];
  label?: string;
  mine: boolean;
  reduced: boolean;
  /** Joined mid-intro: show it settled, no entrance. */
  skip: boolean;
  count: number;
  formation: string;
}> = ({ team, label, mine, reduced, skip, count, formation }) => {
  const fill = fillOf(team);
  const ink = inkOn(fill);
  const still = reduced || skip;
  const wipe = (delay: number) =>
    still
      ? { initial: reduced && !skip ? { opacity: 0 } : false, animate: { opacity: 1 }, transition: { duration: 0.25, delay: reduced ? delay * 0.4 : 0 } }
      : { initial: { clipPath: 'inset(-10% 100% -10% 0%)' }, animate: { clipPath: 'inset(-10% -3% -10% 0%)' }, transition: { duration: 0.28, ease: EASE_SNAP, delay } };
  return (
    <motion.div
      className="ddr-intro"
      style={{ color: ink }}
      initial={{ opacity: 1 }}
      exit={reduced ? { opacity: 0, transition: { duration: 0.3 } } : { x: '-104%', transition: { duration: 0.32, ease: EASE_IN } }}
    >
      <div className="ddr-intro-in">
        <div className="ddr-intro-tags">
          <motion.span className="dd-plate dd-plate--hot ddr-intro-tag" {...wipe(0.45)}>
            <span className="dd-in">
              <i className="dd-dot dd-dot--live" />
              Breaking
            </span>
          </motion.span>
          <motion.span className="dd-plate dd-plate--white ddr-intro-tag" {...wipe(0.52)}>
            <span className="dd-in">{mine ? 'Your squad' : 'Squad announcement'}</span>
          </motion.span>
          {label && (
            <motion.span className="dd-plate dd-plate--surface ddr-intro-tag dd-mono" {...wipe(0.58)}>
              <span className="dd-in">{label}</span>
            </motion.span>
          )}
        </div>
        <div className="ddr-intro-main">
          <motion.div
            className="ddr-intro-crest"
            initial={still ? false : { scale: 2.6, rotate: -10, opacity: 0 }}
            animate={{ scale: 1, rotate: 0, opacity: 1 }}
            transition={{ duration: 0.42, ease: EASE_OVER, delay: 0.5 }}
          >
            <Shield team={team} keyline />
          </motion.div>
          <motion.div className="ddr-intro-name dd-display" style={{ ['--k' as string]: nameScale(team.name, 12) }} {...wipe(0.7)}>
            {team.name}
          </motion.div>
        </div>
        <motion.div className="ddr-intro-sub dd-label" {...wipe(1.0)}>
          {count} {count === 1 ? 'player' : 'players'}
          {formation ? ` · ${formation}` : ''} · deadline day
        </motion.div>
      </div>
      <NewsTicker
        tag="Breaking"
        reduced={reduced}
        text={`Squad announcement · ${team.name} · ${count} ${count === 1 ? 'player' : 'players'}${formation ? ` · ${formation}` : ''} · deadline day`}
      />
      {!still && <Wipes />}
    </motion.div>
  );
};

export default DeadlineSquadReveal;
