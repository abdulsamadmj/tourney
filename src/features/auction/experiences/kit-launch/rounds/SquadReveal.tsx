import React, { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { AnimatePresence, animate, motion } from 'motion/react';
import confetti from 'canvas-confetti';
import type { Player, TeamMember } from '@/types/database.types';
import type { SquadRevealProps } from '@/features/auction/rounds/contract';
import { buildLineup, LINES, type Line } from '@/features/auction/rounds/formation';
import { revealMomentAt, revealPlan } from '@/features/auction/rounds/timing';
import { sortMembers } from '@/features/auction/rounds/SquadReveal';
import { useViewport } from '@/features/auction/rounds/shared';
import { Crest, EASE, KL_INK, PUNCH, fillOf, inkOn, pad2, splitName } from '../shared';
import { shirtNumbers } from './numbers';
import { kitCardSizes } from './layout';
import { usePreloadPhotos, useRevealBusy, useRevealClock } from './clock';
import { playKitReveal, preloadKitRoundSamples } from './sfx';
import './rounds.css';
import { stageClearTimeout, stagePerfNow, stageTimeout } from '../../../live/stageClock';

type Member = TeamMember & { player?: Player };

const LINE_WORD: Record<Line, string> = { GK: 'Goal', DEF: 'Defence', MID: 'Midfield', FWD: 'Attack' };
const POS_SHORT: Record<string, string> = { GK: 'GK', DEF: 'DEF', MID: 'MID', FWD: 'FWD', ALL_ROUNDER: 'ALL' };
/** Lockup show length (ms): shutter, poster, shutter back to the line-up. */
const LOCK_MS = 2700;

/**
 * Kit Launch squad reveal: the team photo shoot. The ink shutter carries the club's name, then
 * opens on the studio: a white cyclorama with the line-up marked out by line (Goal, Defence,
 * Midfield, Attack) and the bench. Each player steps onto the set as a kit card (photo over the
 * back of his shirt: surname, number) and lands on the beat with a punch and a flashbulb that
 * develops his photo from grey to colour, faster and faster (rounds/timing.ts revealPlan, the
 * same beats on every screen; late joiners land mid-sequence). Lockup: the shutter closes and
 * opens on the club's campaign poster with confetti, then back to the finished line-up.
 */
export const KitSquadReveal: React.FC<SquadRevealProps> = ({ team, members, variant, playersOnField, label, mine, startedAt, reducedMotion: reduced, sound }) => {
  const phone = variant === 'phone';
  const { w: vw, h: vh } = useViewport();
  const fill = fillOf(team);
  const ink = inkOn(fill);

  const lineup = useMemo(() => buildLineup(sortMembers(members), m => m.player?.position, playersOnField), [members, playersOnField]);
  const order = lineup.order;
  const indexOf = useMemo(() => new Map(order.map((m, i) => [m.id, i])), [order]);
  const numbers = useMemo(
    () => shirtNumbers(order.map(m => ({ id: m.id, jersey: m.jersey_number, playerNumber: m.player?.player_number, position: m.player?.position }))),
    [order]
  );
  const plan = useMemo(() => revealPlan(order.length, reduced), [order.length, reduced]);
  const { t, mountT, anchor } = useRevealClock(startedAt, plan);
  const m = revealMomentAt(plan, t);
  const staticUpTo = plan.impacts.filter(x => x <= mountT + plan.flight).length;
  const cueKey = `${team.id}:${startedAt}`;
  const opts = { sound, vibrate: phone, mine: !!mine };
  useRevealBusy(`klr-sr:${cueKey}`, t, plan.settled);
  useEffect(() => preloadKitRoundSamples(), []);
  usePreloadPhotos(order.map(x => x.player?.photo_url));
  const msTo = (at: number) => anchor + at - stagePerfNow();
  const shakeRef = useRef<HTMLDivElement>(null);
  const prevLanded = useRef<number | null>(null);

  useEffect(() => {
    if (mountT < plan.introEnd - 300) playKitReveal({ kind: 'intro' }, cueKey, opts);
    if (mountT < plan.introEnd - 450) {
      const id = stageTimeout(() => playKitReveal({ kind: 'open' }, cueKey, opts), Math.max(0, msTo(plan.introEnd - 460)));
      return () => stageClearTimeout(id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cueKey, mountT, plan.introEnd, sound]);

  useEffect(() => {
    const from = prevLanded.current ?? staticUpTo;
    prevLanded.current = m.landed;
    const n = order.length;
    for (let i = Math.max(from, staticUpTo); i < m.landed; i++) {
      const power = n > 1 ? i / (n - 1) : 1;
      playKitReveal({ kind: 'slam', i, power }, cueKey, opts);
      const el = shakeRef.current;
      if (el && !reduced) {
        const a = (phone ? 2 : 3) + power * (phone ? 3 : 6);
        animate(el, { y: [0, a, -a * 0.4, 0] }, { duration: 0.22, ease: 'easeOut' });
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [m.landed, staticUpTo]);

  useEffect(() => {
    if (m.phase === 'lockup' && mountT < plan.lockup) playKitReveal({ kind: 'lockup' }, cueKey, opts);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [m.phase]);

  const lineCounts = LINES.map(l => lineup.lines[l].length);
  const sizes = kitCardSizes(variant, vw, vh, lineCounts, lineup.bench.length);
  const pitchLines: Line[] = phone ? [...LINES].reverse() : [...LINES];
  const total = order.length;
  const landedCount = Math.min(m.landed, total);
  const complete = total > 0 && m.landed >= total;
  const showLock = m.phase === 'lockup' && mountT < plan.lockup;

  const style = {
    '--klr-team': fill,
    '--klr-team-ink': ink,
    '--klr-team-2': team.secondary_color && team.secondary_color.toLowerCase() !== fill.toLowerCase() ? team.secondary_color : KL_INK,
    '--klr-card-h': `${sizes.cardH}px`,
    '--klr-bench-h': `${sizes.benchH}px`,
    '--klr-bench-cols': sizes.benchCols,
    '--klr-rows': sizes.rowsMax,
  } as React.CSSProperties;

  const slot = (mem: Member, bench: boolean) => {
    const i = indexOf.get(mem.id) ?? 0;
    const state = i < m.landed ? 'landed' : m.flying === i ? 'flying' : 'pending';
    const live = i >= staticUpTo && !reduced;
    return (
      <div className="klr-sr-slot" key={mem.id} data-bench={bench ? '' : undefined}>
        <div className="klr-sr-ghost" data-hide={state !== 'pending' ? '' : undefined}>
          <span>{POS_SHORT[mem.player?.position ?? 'ALL_ROUNDER']}</span>
          <b>{numbers.get(mem.id)}</b>
        </div>
        {state !== 'pending' && (
          <KitCard key={`c-${mem.id}`} member={mem} number={numbers.get(mem.id) ?? 0} fly={live} reduced={reduced} landInMs={() => msTo(plan.impacts[i])} fadeMs={plan.flight} />
        )}
        {state === 'landed' && live && <i className="klr-sr-bulb" key={`b-${i}`} />}
      </div>
    );
  };

  return (
    <motion.div
      className="klr-show klr-sr"
      style={style}
      data-variant={variant}
      data-phase={m.phase}
      data-reduced={reduced ? '' : undefined}
      data-squad-reveal=""
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.2 }}
      role="region"
      aria-label={`${mine ? 'Your squad' : 'Squad reveal'}: ${team.name}`}
    >
      <div className="klr-cyc klr-sr-cyc" />
      <div className="klr-sr-shake" ref={shakeRef}>
        <header className="klr-sr-head">
          <Crest team={team} onFill className="klr-sr-crest" />
          <div className="klr-sr-headtext">
            <span className="klr-sr-kicker">
              {mine ? 'Your squad' : complete ? 'Squad complete' : 'Squad launch'}
              {label ? ` · ${label}` : ''}
            </span>
            <span className="klr-sr-name" style={{ ['--chars' as string]: Math.max(8, team.name.length) } as React.CSSProperties}>
              {team.name}
            </span>
          </div>
          <div className="klr-sr-count">
            <b>{pad2(landedCount)}</b>
            <span>
              of {pad2(total)}
              {lineup.formation ? <em>{lineup.formation}</em> : null}
            </span>
          </div>
        </header>

        <div className="klr-sr-body">
          <div className="klr-sr-set">
            {pitchLines.map(l =>
              lineup.lines[l].length ? (
                <div className="klr-sr-line" key={l} data-line={l}>
                  <div className="klr-sr-linelabel">{LINE_WORD[l]}</div>
                  <div className="klr-sr-linecards">{lineup.lines[l].map(mem => slot(mem, false))}</div>
                </div>
              ) : null
            )}
          </div>
          {lineup.bench.length > 0 && (
            <aside className="klr-sr-bench">
              <div className="klr-sr-linelabel">Bench</div>
              <div className="klr-sr-benchgrid">{lineup.bench.map(mem => slot(mem, true))}</div>
            </aside>
          )}
        </div>
      </div>

      <AnimatePresence>
        {m.phase === 'intro' && <Intro key="intro" team={team} label={label} mine={!!mine} reduced={reduced} openInMs={Math.max(0, plan.introEnd - 460 - mountT)} />}
      </AnimatePresence>

      {showLock && <Lockup team={team} mine={!!mine} total={total} formation={lineup.formation} reduced={reduced} phone={phone} />}
      {!reduced && m.landed > staticUpTo && <div className="klr-sr-pop" key={`p-${m.landed}`} />}
    </motion.div>
  );
};

/* ------------------------------------------------------------------ one kit card */

const KitCard: React.FC<{ member: Member; number: number; fly: boolean; reduced: boolean; landInMs: () => number; fadeMs: number }> = ({
  member,
  number,
  fly,
  reduced,
  landInMs,
  fadeMs,
}) => {
  const p = member.player ?? null;
  const { first, last } = splitName(p?.full_name);
  const ref = useRef<HTMLDivElement>(null);
  const dur = useRef(0);
  if (!dur.current) dur.current = fly ? Math.max(140, landInMs()) : 0;

  // Steps onto the set from below, lands on the impact frame at the punch scale, settles to 1.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (reduced) {
      const c = animate(el, { opacity: [0, 1] }, { duration: fadeMs / 1000 });
      return () => c.stop();
    }
    if (!fly) return;
    const r = el.getBoundingClientRect();
    const dy = window.innerHeight - r.top + 40;
    let stopped = false;
    const c = animate(el, { y: [dy, 0], scale: [0.9, PUNCH], opacity: [1, 1] }, { duration: dur.current / 1000, ease: [0.5, 0, 0.75, 0.2] });
    let c2: { stop: () => void } | null = null;
    void c.then(() => {
      if (!stopped) c2 = animate(el, { scale: [PUNCH, 1] }, { duration: 0.12, ease: EASE });
    });
    return () => {
      stopped = true;
      c.stop();
      c2?.stop();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="klr-card" ref={ref} data-fly={fly ? '' : undefined} style={{ ['--dev-delay' as string]: `${dur.current}ms` } as React.CSSProperties}>
      <div className="klr-card-photo" data-develop={fly ? '' : undefined}>
        {p?.photo_url ? <img src={p.photo_url} alt={p.full_name} draggable={false} /> : <div className="klr-card-none">{(p?.full_name || '?').charAt(0)}</div>}
        <span className="klr-card-pos">{POS_SHORT[p?.position ?? 'ALL_ROUNDER']}</span>
        {member.assignment_type === 'captain' && <span className="klr-card-cap">C</span>}
      </div>
      <div className="klr-card-back">
        <span className="klr-card-sur" style={{ ['--chars' as string]: Math.max(5, (p?.nickname && !last ? p.nickname : last).length) } as React.CSSProperties}>
          {last || first || 'Player'}
        </span>
        <span className="klr-card-num">{number}</span>
      </div>
    </div>
  );
};

/* ------------------------------------------------------------------ intro: the ink shutter */

const Intro: React.FC<{ team: SquadRevealProps['team']; label?: string; mine: boolean; reduced: boolean; openInMs: number }> = ({ team, label, mine, reduced, openInMs }) => {
  const open = openInMs / 1000;
  const half = (dir: 1 | -1) =>
    reduced
      ? { initial: { opacity: 1 }, animate: { opacity: 0 }, transition: { delay: open, duration: 0.3 } }
      : { initial: { y: '0%' }, animate: { y: `${dir * 101}%` }, transition: { delay: open, duration: 0.24, ease: [0.6, 0, 0.8, 0.2] as const } };
  return (
    <motion.div className="klr-sr-intro" initial={{ opacity: 1 }} exit={{ opacity: 0, transition: { duration: 0.1 } }}>
      <motion.div className="klr-sr-shut klr-sr-shut-top" {...half(-1)} />
      <motion.div className="klr-sr-shut klr-sr-shut-bot" {...half(1)} />
      <motion.div
        className="klr-sr-intro-core"
        initial={reduced ? { opacity: 0 } : { clipPath: 'inset(50% 0% 50% 0%)' }}
        animate={reduced ? { opacity: [0, 1, 1, 0] } : { clipPath: ['inset(50% 0% 50% 0%)', 'inset(0% 0% 0% 0%)', 'inset(0% 0% 0% 0%)', 'inset(50% 0% 50% 0%)'] }}
        transition={{ duration: open + 0.05, times: [0, Math.min(0.2, 0.22 / Math.max(0.3, open)), Math.max(0.21, 1 - 0.16 / Math.max(0.3, open)), 1], delay: 0.08 }}
      >
        <span className="klr-sr-intro-kicker">
          {mine ? 'Your squad' : 'Squad launch'}
          {label ? ` · ${label}` : ''}
        </span>
        <div className="klr-sr-intro-row">
          <Crest team={team} className="klr-sr-intro-crest" />
          <motion.span
            className="klr-sr-intro-name"
            style={{ ['--chars' as string]: Math.max(7, team.name.length), originX: 0 } as React.CSSProperties}
            initial={reduced ? false : { scale: PUNCH }}
            animate={{ scale: 1 }}
            transition={{ duration: 0.14, ease: EASE, delay: 0.3 }}
          >
            {team.name}
          </motion.span>
        </div>
        <i className="klr-sr-intro-bar" />
      </motion.div>
    </motion.div>
  );
};

/* ------------------------------------------------------------------ lockup: the campaign poster */

const Lockup: React.FC<{ team: SquadRevealProps['team']; mine: boolean; total: number; formation: string; reduced: boolean; phone: boolean }> = ({ team, mine, total, formation, reduced, phone }) => {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (reduced || !canvas.current) return;
    const fire = confetti.create(canvas.current, { resize: true, useWorker: false });
    const fill = fillOf(team);
    const second = team.secondary_color || '#ffffff';
    const id = stageTimeout(() => {
      const base = {
        particleCount: phone ? 60 : 110,
        spread: 64,
        startVelocity: phone ? 40 : 55,
        ticks: 220,
        gravity: 1.05,
        scalar: phone ? 0.9 : 1.15,
        shapes: ['square' as const],
        flat: true,
        colors: [second, '#ffffff', KL_INK, fill],
        disableForReducedMotion: true,
      };
      void fire({ ...base, angle: 300, origin: { x: 0.02, y: -0.02 } });
      void fire({ ...base, angle: 240, origin: { x: 0.98, y: -0.02 } });
    }, 320);
    return () => {
      stageClearTimeout(id);
      fire.reset();
    };
  }, [team, reduced, phone]);
  return (
    <div className="klr-sr-lock" data-reduced={reduced ? '' : undefined} style={{ ['--lock-ms' as string]: `${LOCK_MS}ms` } as React.CSSProperties} aria-hidden>
      <div className="klr-sr-poster">
        <canvas ref={canvas} className="klr-sr-confetti" />
        <span className="klr-sr-poster-kicker">{mine ? 'Your squad' : 'The squad'}</span>
        <Crest team={team} onFill className="klr-sr-poster-crest" />
        <span className="klr-sr-poster-name" style={{ ['--chars' as string]: Math.max(7, team.name.length) } as React.CSSProperties}>
          {team.name}
        </span>
        <span className="klr-sr-poster-sub">
          {total} {total === 1 ? 'player' : 'players'}
          {formation ? ` · ${formation}` : ''}
        </span>
      </div>
      {!reduced && (
        <>
          <i className="klr-sr-lshut klr-sr-lshut-top" />
          <i className="klr-sr-lshut klr-sr-lshut-bot" />
        </>
      )}
    </div>
  );
};

export default KitSquadReveal;
