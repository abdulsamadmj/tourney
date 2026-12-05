import React, { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import confetti from 'canvas-confetti';
import { AnimatePresence, animate, motion } from 'motion/react';
import type { Player, PlayerPosition, TeamMember } from '@/types/database.types';
import type { SquadRevealProps } from '@/features/auction/rounds/contract';
import { buildLineup, LINES, type Line } from '@/features/auction/rounds/formation';
import { revealMomentAt, revealPlan } from '@/features/auction/rounds/timing';
import { setRoundsBusy } from '@/features/auction/rounds/busy';
import { POS_SHORT, useViewport } from '@/features/auction/rounds/shared';
import { sortMembers } from '@/features/auction/rounds/SquadReveal';
import { Digits, EASE_IN, EASE_SNAP, Roundel, inkOn, nameK, splitName } from '../shared';
import { chase, scarfVars } from './bits';
import { standSizes, useRevealClock } from './layout';
import { playHomeReveal } from './sfx';
import './rounds.css';
import { stageClearTimeout, stageTimeout } from '../../../live/stageClock';

type Member = TeamMember & { player?: Player };

/** Stepped easing: the LED chase for motion-driven exits. */
const steps12 = (p: number) => Math.min(1, Math.floor(p * 12) / 12);

/**
 * Home Colours squad reveal: the terrace in the club's colours. The stand raises its cards row by
 * row into a tifo (stripes, a giant crest and the name on a white banner) with the drums and the
 * crowd building (intro); the tifo lowers onto the board: one band per line. Each player drops in
 * and lands with a white flash, a tom and the stand's clap; the line's band turns the team's colour
 * as its first player lands, alternating primary and second like a striped shirt (the shared
 * revealPlan beats; late joiners land mid-sequence). Lockup: a white band chases across with the
 * crest and name, the goal horn, the roar and confetti; then the full striped board (end state).
 */
export const HomeSquadReveal: React.FC<SquadRevealProps> = ({ team, members, variant, playersOnField, label, mine, startedAt, reducedMotion: reduced, sound }) => {
  const { w: vw, h: vh } = useViewport();
  const phone = variant === 'phone';
  const paint = scarfVars(team);

  const lineup = useMemo(() => buildLineup(sortMembers(members), m => m.player?.position, playersOnField), [members, playersOnField]);
  const order = lineup.order;
  const indexOf = useMemo(() => new Map(order.map((m, i) => [m.id, i])), [order]);
  const plan = useMemo(() => revealPlan(order.length, reduced), [order.length, reduced]);
  const { t, mountT } = useRevealClock(startedAt, plan);
  const m = revealMomentAt(plan, t);
  const staticUpTo = plan.impacts.filter(x => x <= mountT + plan.flight).length;
  const busyKey = `hcr-sr:${team.id}:${startedAt}`;
  const cueKey = `${team.id}:${startedAt}`;
  const opts = { sound, vibrate: phone, mine: !!mine };
  const prevLanded = useRef<number | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const lineRefs = useRef(new Map<string, HTMLDivElement>());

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

  useEffect(() => {
    if (mountT < plan.introEnd - 300) playHomeReveal({ kind: 'intro' }, cueKey, opts);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cueKey, mountT, plan.introEnd, sound]);
  // Each landing: tom + clap, and the line's band jolts.
  useEffect(() => {
    const from = prevLanded.current ?? staticUpTo;
    prevLanded.current = m.landed;
    const n = order.length;
    for (let i = Math.max(from, staticUpTo); i < m.landed; i++) {
      const power = n > 1 ? i / (n - 1) : 1;
      playHomeReveal({ kind: 'slam', i, power }, cueKey, opts);
      const mem = order[i];
      const l = mem ? lineup.lineOfItem.get(mem) : undefined;
      const el = l ? lineRefs.current.get(l) : undefined;
      if (el && !reduced) {
        const a = (phone ? 3 : 5) + power * (phone ? 3 : 6);
        animate(el, phone ? { x: [0, a, -a * 0.5, 0] } : { y: [0, a, -a * 0.5, 0] }, { duration: 0.24, ease: 'easeOut' });
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [m.landed, staticUpTo, order.length, cueKey, sound, reduced]);
  const lockup = m.phase === 'lockup';
  const lockLive = lockup && mountT < plan.lockup;
  useEffect(() => {
    if (lockLive) playHomeReveal({ kind: 'lockup' }, cueKey, opts);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lockLive, cueKey, sound]);

  // Confetti from the top corners with the lockup.
  useEffect(() => {
    if (!lockLive || reduced || !canvasRef.current) return;
    const fire = confetti.create(canvasRef.current, { resize: true, useWorker: false, disableForReducedMotion: true });
    const base = {
      particleCount: phone ? 60 : 110,
      spread: 64,
      startVelocity: phone ? 42 : 58,
      ticks: 260,
      gravity: 1.05,
      scalar: phone ? 0.9 : 1.2,
      colors: [paint.fill, paint.second, '#FFFFFF'],
      shapes: ['square' as const],
      flat: true,
    };
    const timer = stageTimeout(() => {
      void fire({ ...base, angle: -60, origin: { x: 0.03, y: -0.02 } });
      void fire({ ...base, angle: -120, origin: { x: 0.97, y: -0.02 } });
    }, 360);
    return () => {
      stageClearTimeout(timer);
      fire.reset();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lockLive]);

  const lineCounts = LINES.map(l => lineup.lines[l].length);
  const sizes = standSizes(variant, vw, vh, lineCounts, lineup.bench.length);
  const lines: Line[] = (phone ? [...LINES].reverse() : [...LINES]).filter(l => lineup.lines[l].length > 0);
  const landedCount = Math.min(m.landed, order.length);
  const bandUp = lockLive && t < plan.settled;

  // A line's band turns the team's colour when its first player lands (primary, second, primary...).
  const firstOf = (l: Line) => Math.min(...lineup.lines[l].map(mem => indexOf.get(mem.id) ?? 0));
  const stripeOf = (l: Line) => {
    const k = LINES.filter(x => lineup.lines[x].length > 0).indexOf(l);
    return k % 2 === 0 ? { bg: paint.fill, ink: paint.ink } : { bg: paint.second, ink: inkOn(paint.second) };
  };

  const renderSlot = (mem: Member, bench: boolean) => {
    const i = indexOf.get(mem.id) ?? 0;
    const state = i < m.landed ? 'landed' : m.flying === i ? 'flying' : 'pending';
    const live = i >= staticUpTo;
    const pos = (mem.player?.position ?? 'ALL_ROUNDER') as PlayerPosition;
    return (
      <div className="hcr-sr-slot" key={mem.id} data-bench={bench ? '' : undefined}>
        <div className="hcr-sr-empty" data-hide={state !== 'pending' ? '' : undefined}>
          <span>{POS_SHORT[pos]}</span>
        </div>
        {state !== 'pending' && <Card key={`c-${mem.id}`} member={mem} fly={live && !reduced} flightMs={plan.flight} reduced={reduced} />}
        {state === 'landed' && live && !reduced && <i key={`f-${i}`} className="hcr-sr-hit hcr-chase-out" style={{ '--chase-dur': '240ms' } as React.CSSProperties} />}
      </div>
    );
  };

  const tag = lockup ? (mine ? 'Your squad' : 'Squad complete') : mine ? 'Your squad' : 'Squad reveal';

  return (
    <motion.div
      className="hcr hcr-show hcr-sr"
      data-variant={variant}
      data-phase={m.phase}
      data-mine={mine ? '' : undefined}
      data-reduced={reduced ? '' : undefined}
      data-squad-reveal=""
      style={{ ...paint.style, '--card-h': `${sizes.cardH}px`, '--bench-h': `${sizes.benchH}px`, '--bench-cols': sizes.benchCols } as React.CSSProperties}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.15 }}
      role="region"
      aria-label={`${mine ? 'Your squad' : 'Squad reveal'}: ${team.name}`}
    >
      <header className="hcr-sr-head">
        <Roundel team={team} ring className="hcr-sr-crest" />
        <div className="hcr-sr-title">
          <div className="hcr-sr-sub">
            <span className="hcr-sr-tag" data-on={lockup || mine ? '' : undefined}>
              {tag}
            </span>
            {label && <span className="hcr-label">{label}</span>}
          </div>
          <div className="hcr-sr-name" style={{ '--k': nameK(team.name, 14, 19) } as React.CSSProperties}>
            {team.name}
          </div>
        </div>
        <div className="hcr-sr-stats">
          {lineup.formation && (
            <div className="hcr-sr-stat">
              <span className="hcr-label">Formation</span>
              <b>{lineup.formation}</b>
            </div>
          )}
          <div className="hcr-sr-stat">
            <span className="hcr-label">Squad</span>
            <b>
              <Digits value={String(landedCount)} />
              <small>/{order.length}</small>
            </b>
          </div>
        </div>
      </header>

      <div className="hcr-sr-stand">
        {lines.map(l => {
          const lit = m.landed > firstOf(l);
          const s = stripeOf(l);
          const anim = firstOf(l) >= staticUpTo ? chase(reduced, 360, 0, 12, phone ? 'x' : 'down') : { className: '' };
          return (
            <div
              className="hcr-sr-line"
              key={l}
              data-line={l}
              data-lit={lit ? '' : undefined}
              style={{ '--band': s.bg, '--band-ink': s.ink } as React.CSSProperties}
              ref={el => {
                if (el) lineRefs.current.set(l, el);
                else lineRefs.current.delete(l);
              }}
            >
              {lit && <i className={`hcr-sr-band ${anim.className}`} style={anim.style} />}
              <span className="hcr-sr-linelabel">
                {l} <small>{lineup.lines[l].length}</small>
              </span>
              <div className="hcr-sr-cards">{lineup.lines[l].map(mem => renderSlot(mem, false))}</div>
            </div>
          );
        })}
        {lineup.bench.length > 0 && (
          <div className="hcr-sr-line hcr-sr-bench" data-line="BENCH">
            <span className="hcr-sr-linelabel">
              Bench <small>{lineup.bench.length}</small>
            </span>
            <div className="hcr-sr-cards hcr-sr-benchgrid">{lineup.bench.map(mem => renderSlot(mem, true))}</div>
          </div>
        )}
      </div>

      <AnimatePresence>
        {bandUp && (
          <motion.div
            key="lock"
            className={`hcr-sr-lock ${chase(reduced, 360).className}`}
            style={chase(reduced, 360).style}
            initial={{ opacity: 1 }}
            exit={reduced ? { opacity: 0, transition: { duration: 0.15 } } : { clipPath: ['inset(0% 0% 0% 0%)', 'inset(0% 0% 0% 100%)'], transition: { duration: 0.36, ease: steps12 } }}
            aria-hidden
          >
            <Roundel team={team} ring className="hcr-sr-lock-crest" />
            <div className="hcr-sr-lock-text">
              <span className="hcr-sr-lock-tag">{mine ? 'Your squad' : 'Squad complete'}</span>
              <span className="hcr-sr-lock-name" style={{ '--k': nameK(team.name, 14, 19) } as React.CSSProperties}>
                {team.name}
              </span>
            </div>
            <div className="hcr-sr-lock-sub">
              <b>{order.length}</b> {order.length === 1 ? 'player' : 'players'}
              {lineup.formation && (
                <>
                  <br />
                  <b>{lineup.formation}</b>
                </>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
      <canvas ref={canvasRef} className="hcr-confetti" aria-hidden />

      <AnimatePresence>{m.phase === 'intro' && <Tifo key="tifo" team={team} paint={paint} label={label} mine={!!mine} reduced={reduced} />}</AnimatePresence>
    </motion.div>
  );
};

/* ------------------------------------------------------------------ one card */

const Card: React.FC<{ member: Member; fly: boolean; flightMs: number; reduced: boolean }> = ({ member, fly, flightMs, reduced }) => {
  const p = member.player ?? null;
  const pos = (p?.position ?? 'ALL_ROUNDER') as PlayerPosition;
  const { last } = splitName(p?.full_name);
  const ref = useRef<HTMLDivElement>(null);

  // Dropped from the top of the stand, accelerating, stamped into the slot.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (reduced) {
      const c = animate(el, { opacity: [0, 1] }, { duration: flightMs / 1000 });
      return () => c.stop();
    }
    if (!fly) return;
    const c = animate(el, { y: ['-110vh', '0vh', '0vh'], scale: [1.18, 1.1, 1] }, { duration: flightMs / 1000 + 0.12, times: [0, 0.85, 1], ease: [EASE_IN, EASE_SNAP] });
    return () => c.stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="hcr-card" ref={ref}>
      {p?.photo_url ? <img src={p.photo_url} alt="" draggable={false} /> : <div className="hcr-photo-fallback hcr-card-fallback">{(p?.full_name || '?').charAt(0)}</div>}
      <span className="hcr-card-pos">{POS_SHORT[pos]}</span>
      {member.assignment_type === 'captain' && <span className="hcr-card-cap">C</span>}
      <div className="hcr-card-name" style={{ '--k': last.length > 7 ? (7 / last.length).toFixed(3) : '1' } as React.CSSProperties}>
        {last}
      </div>
    </div>
  );
};

/* ------------------------------------------------------------------ the tifo (intro) */

const Tifo: React.FC<{ team: SquadRevealProps['team']; paint: ReturnType<typeof scarfVars>; label?: string; mine: boolean; reduced: boolean }> = ({ team, paint, label, mine, reduced }) => {
  const raise = chase(reduced, 1100, 150, 12, 'up');
  return (
    <motion.div
      className="hcr-tifo"
      initial={{ opacity: 1 }}
      exit={reduced ? { opacity: 0, transition: { duration: 0.15 } } : { clipPath: ['inset(0% 0% 0% 0%)', 'inset(100% 0% 0% 0%)'], transition: { duration: 0.36, ease: steps12 } }}
    >
      <div className={`hcr-tifo-art ${raise.className}`} style={{ ...paint.style, ...raise.style }}>
        <div className="hcr-tifo-stripes" />
        <Roundel team={team} ring className="hcr-tifo-crest" />
        <div className="hcr-tifo-banner">
          <span style={{ '--k': nameK(team.name, 14, 19) } as React.CSSProperties}>{team.name}</span>
        </div>
      </div>
      <div className="hcr-tifo-top">
        <span className="hcr-sr-tag" data-on="">
          {mine ? 'Your squad' : 'Squad reveal'}
        </span>
        {label && <span className="hcr-label">{label}</span>}
      </div>
    </motion.div>
  );
};

export default HomeSquadReveal;
