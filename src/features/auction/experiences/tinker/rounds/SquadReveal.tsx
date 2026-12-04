import React, { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import confetti from 'canvas-confetti';
import { AnimatePresence, animate, motion } from 'motion/react';
import type { Player, PlayerPosition, TeamMember } from '@/types/database.types';
import type { SquadRevealProps } from '@/features/auction/rounds/contract';
import { buildLineup, LINES, type Line } from '@/features/auction/rounds/formation';
import { revealMomentAt, revealPlan } from '@/features/auction/rounds/timing';
import { setRoundsBusy } from '@/features/auction/rounds/busy';
import { POS_SHORT, rand, splitName, useViewport } from '@/features/auction/rounds/shared';
import { sortMembers } from '@/features/auction/rounds/SquadReveal';
import { Crest, EASE, EASE_OVER, PhotoImg, fillOf, useFitWidth } from '../shared';
import { partSizes, useRevealClock } from './layout';
import { playTinkerReveal } from './sfx';
import { Sparks } from './bits';
import './rounds.css';

type Member = TeamMember & { player?: Player };

const LINE_WORD: Record<Line, string> = { GK: 'gk', DEF: 'def', MID: 'mid', FWD: 'fwd' };

/**
 * Tinker squad reveal: the squad assembled as a schematic on graph paper. A drawing sheet opens
 * with the team's crest and name (intro); then each player is a part placed by hand into its
 * dashed footprint on the pitch drawing, pressed down with a click, a solder spark and its tape
 * (the shared revealPlan beats, so every screen places each part at the same moment and late
 * joiners land mid-sequence); then the title plate (lockup) with a paper burst; then the finished
 * drawing (end state). Starters by line (gk, def, mid, fwd), then the bench in the parts tray.
 */
export const TinkerSquadReveal: React.FC<SquadRevealProps> = ({ team, members, variant, playersOnField, label, mine, startedAt, reducedMotion: reduced, sound }) => {
  const { w: vw, h: vh } = useViewport();
  const phone = variant === 'phone';
  const fill = fillOf(team);

  const lineup = useMemo(() => buildLineup(sortMembers(members), m => m.player?.position, playersOnField), [members, playersOnField]);
  const order = lineup.order;
  const indexOf = useMemo(() => new Map(order.map((m, i) => [m.id, i])), [order]);
  const plan = useMemo(() => revealPlan(order.length, reduced), [order.length, reduced]);
  const { t, mountT } = useRevealClock(startedAt, plan);
  const m = revealMomentAt(plan, t);
  const staticUpTo = plan.impacts.filter(x => x <= mountT + plan.flight).length;
  const busyKey = `tkr-sr:${team.id}:${startedAt}`;
  const cueKey = `${team.id}:${startedAt}`;
  const opts = { sound, vibrate: phone, mine: !!mine };
  const prevLanded = useRef<number | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  // Decode every photo up front so no part arrives blank.
  useEffect(() => {
    for (const mem of members) {
      if (!mem.player?.photo_url) continue;
      const img = new Image();
      img.decoding = 'async';
      img.src = mem.player.photo_url;
    }
  }, [members]);

  useEffect(() => {
    setRoundsBusy(busyKey, t < plan.settled);
    return () => setRoundsBusy(busyKey, false);
  }, [busyKey, t, plan.settled]);

  // Sounds and haptics on the shared beats.
  useEffect(() => {
    if (mountT < plan.introEnd - 300) playTinkerReveal({ kind: 'intro' }, cueKey, opts);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cueKey, mountT, plan.introEnd, sound]);
  useEffect(() => {
    if (m.flying !== null && m.flying >= staticUpTo && !reduced) playTinkerReveal({ kind: 'slide', i: m.flying }, cueKey, opts);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [m.flying, staticUpTo, cueKey, sound, reduced]);
  useEffect(() => {
    const from = prevLanded.current ?? staticUpTo;
    prevLanded.current = m.landed;
    const n = order.length;
    for (let i = Math.max(from, staticUpTo); i < m.landed; i++) playTinkerReveal({ kind: 'place', i, power: n > 1 ? i / (n - 1) : 1 }, cueKey, opts);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [m.landed, staticUpTo, order.length, cueKey, sound]);
  const lockup = m.phase === 'lockup';
  const lockLive = lockup && mountT < plan.lockup;
  useEffect(() => {
    if (lockLive) playTinkerReveal({ kind: 'lockup' }, cueKey, opts);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lockLive, cueKey, sound]);

  // One paper burst behind the title plate.
  useEffect(() => {
    if (!lockLive || reduced || !canvasRef.current) return;
    const fire = confetti.create(canvasRef.current, { resize: true, useWorker: false, disableForReducedMotion: true });
    void fire({
      particleCount: phone ? 90 : 160,
      spread: 170,
      startVelocity: phone ? 38 : 55,
      ticks: 260,
      gravity: 1,
      scalar: phone ? 0.85 : 1.05,
      shapes: ['square'],
      colors: [fill, team.secondary_color || '#000000', '#000000', '#FFE816'],
      origin: { x: 0.5, y: 0.5 },
    });
    return () => fire.reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lockLive]);

  const lineCounts = LINES.map(l => lineup.lines[l].length);
  const sizes = partSizes(variant, vw, vh, lineCounts, lineup.bench.length);
  const lines: Line[] = (phone ? [...LINES].reverse() : [...LINES]).filter(l => lineup.lines[l].length > 0);
  const landedCount = Math.min(m.landed, order.length);
  const plateUp = lockLive && t < plan.settled;
  const nameFit = useFitWidth<HTMLDivElement>([team.name, vw]);

  const renderSlot = (mem: Member, bench: boolean) => {
    const i = indexOf.get(mem.id) ?? 0;
    const state = i < m.landed ? 'landed' : m.flying === i ? 'flying' : 'pending';
    const live = i >= staticUpTo;
    const pos = (mem.player?.position ?? 'ALL_ROUNDER') as PlayerPosition;
    return (
      <div className="tkr-sr-slot" key={mem.id} data-bench={bench ? '' : undefined}>
        <div className="tkr-sr-foot" data-hide={state !== 'pending' ? '' : undefined}>
          <span className="tkr-mono">{POS_SHORT[pos].toLowerCase()}</span>
          <small className="tkr-mono">p{String(i + 1).padStart(2, '0')}</small>
        </div>
        {state !== 'pending' && <Part key={`p-${mem.id}`} member={mem} index={i} fly={live && !reduced} flightMs={plan.flight} reduced={reduced} fill={fill} />}
        {state === 'landed' && live && !reduced && (
          <>
            <i className="tkr-sr-click" key={`c-${i}`} />
            <Sparks key={`s-${i}`} count={10} seed={i + 3} size="sm" />
          </>
        )}
      </div>
    );
  };

  const tag = mine ? 'your squad' : lockup ? 'squad complete' : 'squad reveal';

  return (
    <motion.div
      className="tkr tkr-show tkr-sr"
      data-variant={variant}
      data-phase={m.phase}
      data-mine={mine ? '' : undefined}
      data-reduced={reduced ? '' : undefined}
      data-squad-reveal=""
      style={
        {
          '--team': fill,
          '--card-h': `${sizes.cardH}px`,
          '--bench-h': `${sizes.benchH}px`,
          '--bench-cols': sizes.benchCols,
        } as React.CSSProperties
      }
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.18 }}
      role="region"
      aria-label={`${mine ? 'Your squad' : 'Squad reveal'}: ${team.name}`}
    >
      <div className="tkr-grid" aria-hidden />

      <header className="tkr-sr-head">
        <span className="tkr-sr-crest">
          <Crest team={team} />
        </span>
        <div className="tkr-sr-title" ref={nameFit}>
          <div className="tkr-sr-sub">
            <span className="tkr-hl tkr-sr-tag">
              {lockup && <motion.i className="tkr-swipe tkr-swipe-lime" initial={{ scaleX: lockLive ? 0 : 1 }} animate={{ scaleX: 1 }} transition={{ duration: 0.27, ease: EASE }} />}
              {tag}
            </span>
            {label && <span className="tkr-mono tkr-sr-label">{label}</span>}
          </div>
          <div className="tkr-sr-name" data-fit-line="">
            {team.name}
          </div>
        </div>
        <div className="tkr-sr-stats">
          {lineup.formation && (
            <div className="tkr-sr-stat">
              <span className="tkr-label">formation</span>
              <b className="tkr-mono">{lineup.formation}</b>
            </div>
          )}
          <div className="tkr-sr-stat">
            <span className="tkr-label">placed</span>
            <b className="tkr-mono">
              {landedCount}
              <small>/{order.length}</small>
            </b>
          </div>
        </div>
      </header>

      <div className="tkr-sr-body">
        <div className="tkr-sr-sheet">
          <PitchDrawing phone={phone} />
          <div className="tkr-sr-lines">
            {lines.map(l => (
              <div className="tkr-sr-line" key={l} data-line={l}>
                <span className="tkr-tag tkr-sr-linetag">
                  {LINE_WORD[l]} <small>{lineup.lines[l].length}</small>
                </span>
                <div className="tkr-sr-linecards">{lineup.lines[l].map(mem => renderSlot(mem, false))}</div>
              </div>
            ))}
          </div>
        </div>
        {lineup.bench.length > 0 && (
          <div className="tkr-sr-tray">
            <div className="tkr-label tkr-sr-traylabel">bench</div>
            <div className="tkr-sr-traygrid">{lineup.bench.map(mem => renderSlot(mem, true))}</div>
          </div>
        )}
      </div>

      <canvas ref={canvasRef} className="tkr-confetti tkr-sr-confetti" aria-hidden />

      <AnimatePresence>
        {plateUp && (
          <motion.div
            key="plate"
            className="tkr-sr-plate"
            initial={reduced ? { opacity: 0 } : { opacity: 0, scale: 1.08, y: '2vh' }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={reduced ? { opacity: 0, transition: { duration: 0.15 } } : { opacity: 0, y: '3vh', transition: { duration: 0.27, ease: EASE } }}
            transition={reduced ? { duration: 0.15 } : { duration: 0.27, ease: EASE }}
            aria-hidden
          >
            <motion.span
              className="tkr-sr-plate-crest"
              initial={reduced ? false : { scale: 0.6, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              transition={{ duration: 0.36, delay: 0.09, ease: EASE_OVER }}
            >
              <Crest team={team} />
            </motion.span>
            <div className="tkr-sr-plate-text">
              <span className="tkr-hl tkr-sr-plate-tag">
                <motion.i className="tkr-swipe tkr-swipe-lime" initial={reduced ? false : { scaleX: 0 }} animate={{ scaleX: 1 }} transition={{ duration: 0.27, delay: 0.27, ease: EASE }} />
                {mine ? 'your squad' : 'squad complete'}
              </span>
              <div className="tkr-sr-plate-name">{team.name}</div>
              <div className="tkr-mono tkr-sr-plate-sub">
                {order.length} {order.length === 1 ? 'player' : 'players'}
                {lineup.formation ? ` · ${lineup.formation}` : ''}
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>{m.phase === 'intro' && <Intro key="intro" team={team} label={label} mine={!!mine} reduced={reduced} />}</AnimatePresence>
    </motion.div>
  );
};

/* ------------------------------------------------------------------ one part */

const Part: React.FC<{ member: Member; index: number; fly: boolean; flightMs: number; reduced: boolean; fill: string }> = ({ member, index, fly, flightMs, reduced, fill }) => {
  const p = member.player ?? null;
  const pos = (p?.position ?? 'ALL_ROUNDER') as PlayerPosition;
  const { last } = splitName(p?.full_name);
  const ref = useRef<HTMLDivElement>(null);
  const tilt = (rand(index, 41) - 0.5) * 4;

  // Picked up off-screen, carried in, hovered, then pressed into the footprint.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (reduced) {
      const c = animate(el, { opacity: [0, 1] }, { duration: flightMs / 1000 });
      return () => c.stop();
    }
    if (!fly) return;
    const r1 = rand(index, 21);
    const r2 = rand(index, 22);
    const x0 = (r1 - 0.5) * 70;
    const y0 = -(70 + r2 * 30);
    const lift = `2.6vh 2.6vh 0 ${fill}`;
    const c = animate(
      el,
      {
        x: [`${x0}vw`, '0vw', '0vw'],
        y: [`${y0}vh`, '-1.6vh', '0vh'],
        scale: [1.35, 1.14, 1],
        rotate: [tilt + (r1 - 0.5) * 30, tilt + 3, tilt],
        boxShadow: [lift, `2vh 2vh 0 ${fill}`, `0.7vh 0.7vh 0 ${fill}`],
      },
      { duration: flightMs / 1000, times: [0, 0.72, 1], ease: [EASE, 'linear'] }
    );
    return () => c.stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const k = last.length > 8 ? (8.5 / last.length).toFixed(3) : '1';
  return (
    <div className="tkr-part" ref={ref} style={{ transform: `rotate(${tilt}deg)`, boxShadow: `0.7vh 0.7vh 0 ${fill}` }}>
      <div className="tkr-part-photo">
        <PhotoImg player={p ?? { photo_url: null, full_name: 'Player' }} />
      </div>
      <span className="tkr-tag tkr-part-pos">{POS_SHORT[pos]}</span>
      {member.assignment_type === 'captain' && <span className="tkr-part-cap tkr-mono">c</span>}
      <div className="tkr-part-name" style={{ '--k': k } as React.CSSProperties}>
        {last}
      </div>
      <motion.i
        className="tkr-tape"
        initial={fly && !reduced ? { scaleX: 0 } : false}
        animate={{ scaleX: 1 }}
        transition={{ duration: 0.18, delay: flightMs / 1000, ease: EASE }}
      />
    </div>
  );
};

/** The pitch as a technical drawing: hairlines, centre circle, boxes, centre marks. */
const PitchDrawing: React.FC<{ phone: boolean }> = ({ phone }) =>
  phone ? (
    <svg className="tkr-sr-pitch" viewBox="0 0 680 1050" preserveAspectRatio="none" aria-hidden>
      <rect x="1" y="1" width="678" height="1048" />
      <line x1="0" y1="525" x2="680" y2="525" />
      <rect x="138" y="1" width="404" height="165" />
      <rect x="138" y="884" width="404" height="165" />
    </svg>
  ) : (
    <svg className="tkr-sr-pitch" viewBox="0 0 1050 680" preserveAspectRatio="xMidYMid meet" aria-hidden>
      <rect x="1" y="1" width="1048" height="678" />
      <line x1="525" y1="0" x2="525" y2="680" />
      <circle cx="525" cy="340" r="91.5" />
      <circle cx="525" cy="340" r="3" className="tkr-sr-dot" />
      <rect x="1" y="138" width="165" height="404" />
      <rect x="884" y="138" width="165" height="404" />
      <rect x="1" y="248" width="55" height="184" />
      <rect x="994" y="248" width="55" height="184" />
    </svg>
  );

/* ------------------------------------------------------------------ intro */

const Intro: React.FC<{ team: SquadRevealProps['team']; label?: string; mine: boolean; reduced: boolean }> = ({ team, label, mine, reduced }) => {
  const fit = useFitWidth<HTMLDivElement>([team.name]);
  const d = (ms: number) => (reduced ? 0 : ms / 1000);
  return (
    <motion.div
      className="tkr-sr-intro"
      initial={{ opacity: 1 }}
      exit={reduced ? { opacity: 0, transition: { duration: 0.15 } } : { clipPath: ['inset(0% 0% 0% 0%)', 'inset(0% 0% 100% 0%)'], transition: { duration: 0.36, ease: EASE } }}
    >
      <div className="tkr-grid" aria-hidden />
      {/* the drawing frame draws itself */}
      {['t', 'r', 'b', 'l'].map((s, i) => (
        <motion.i
          key={s}
          className={`tkr-sr-frame tkr-sr-frame-${s}`}
          initial={reduced ? false : s === 't' || s === 'b' ? { scaleX: 0 } : { scaleY: 0 }}
          animate={s === 't' || s === 'b' ? { scaleX: 1 } : { scaleY: 1 }}
          transition={{ duration: 0.36, delay: d(i * 90), ease: EASE }}
        />
      ))}
      <div className="tkr-sr-intro-core" ref={fit}>
        <motion.span
          className="tkr-sr-intro-crest"
          initial={reduced ? { opacity: 0 } : { scale: 0.6, opacity: 0, rotate: -6 }}
          animate={{ scale: 1, opacity: 1, rotate: 0 }}
          transition={reduced ? { duration: 0.15 } : { duration: 0.45, delay: 0.27, ease: EASE_OVER }}
        >
          <Crest team={team} />
        </motion.span>
        <motion.div className="tkr-sr-intro-tag" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.18, delay: d(540) }}>
          {mine ? 'your squad' : 'squad reveal'}
          {label && <span className="tkr-mono"> · {label}</span>}
        </motion.div>
        <motion.div
          className="tkr-sr-intro-name"
          data-fit-line=""
          initial={reduced ? { opacity: 0 } : { clipPath: 'inset(100% 0% 0% 0%)', y: '18%' }}
          animate={reduced ? { opacity: 1 } : { clipPath: 'inset(-10% -5% -10% -5%)', y: '0%' }}
          transition={reduced ? { duration: 0.15 } : { duration: 0.36, delay: 0.63, ease: EASE }}
        >
          <span className="tkr-hl">
            <motion.i className="tkr-swipe" initial={reduced ? false : { scaleX: 0 }} animate={{ scaleX: 1 }} transition={{ duration: 0.36, delay: d(990), ease: EASE }} />
            {team.name}
          </span>
        </motion.div>
      </div>
      <motion.div className="tkr-sr-titleblock tkr-mono" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.18, delay: d(720) }} aria-hidden>
        <span>drawing</span>
        <b>{team.name.toLowerCase()}</b>
        <span>sheet</span>
        <b>{label ?? '1'}</b>
        <span>drawn by</span>
        <b>tinkerspace</b>
      </motion.div>
    </motion.div>
  );
};

export default TinkerSquadReveal;
