import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, animate, motion } from 'motion/react';
import type { Player, PlayerPosition, TeamMember } from '@/types/database.types';
import { monogram } from '../live/teamIdentity';
import { PlayerPhoto } from '../console/PlayerPhoto';
import type { SquadRevealProps } from './contract';
import { buildLineup, LINES, type Line } from './formation';
import { revealBeats, revealElapsed, revealMomentAt, revealPlan } from './timing';
import { playRevealCue } from './sfx';
import { setRoundsBusy } from './busy';
import { POS_SHORT, ShowCrest, paintOf, rand, splitName, useShowInk, useViewport } from './shared';
import './rounds.css';
import { stageClearTimeout, stageNow, stagePerfNow, stageTimeout } from '../live/stageClock';

type Member = TeamMember & { player?: Player };

const ASPECT = 0.74; // card width / height

const RANK: Record<TeamMember['assignment_type'], number> = { captain: 0, pre_registered: 1, auction_acquired: 2, replacement: 3 };

/** Captain first, then pre-registered, then by rating (never shown), then name: who starts in a line. */
export function sortMembers(members: readonly Member[]): Member[] {
  return [...members].sort(
    (a, b) =>
      RANK[a.assignment_type] - RANK[b.assignment_type] ||
      (b.player?.rating ?? 0) - (a.player?.rating ?? 0) ||
      (a.player?.full_name ?? '').localeCompare(b.player?.full_name ?? '')
  );
}

interface Sizes {
  cardH: number;
  benchH: number;
  benchCols: number;
}

/** Card sizes that fit the lineup in the viewport (stage: pitch left, bench column right; phone: vertical pitch, bench row). */
function sizesFor(variant: 'stage' | 'phone', vw: number, vh: number, lineCounts: number[], bench: number): Sizes {
  const lines = Math.max(1, lineCounts.filter(n => n > 0).length);
  const most = Math.max(1, ...lineCounts);
  if (variant === 'stage') {
    const headH = Math.max(90, vh * 0.17);
    const pitchH = vh - headH - vh * 0.07;
    const pitchW = vw * (bench ? 0.74 : 0.92);
    const cardH = Math.min((pitchH * 0.9) / most - 8, ((pitchW / lines) * 0.78) / ASPECT, vh * 0.3);
    const benchRows = bench <= 3 ? Math.max(1, bench) : Math.ceil(bench / 2);
    const benchCols = bench <= 3 ? 1 : 2;
    const benchW = vw * 0.18;
    const benchH = Math.min((pitchH * 0.9) / benchRows - 8, (benchW / benchCols - 10) / ASPECT, cardH * 0.9);
    return { cardH: Math.round(cardH), benchH: Math.round(benchH), benchCols };
  }
  const headH = Math.max(96, vh * 0.15);
  const benchBand = bench ? vh * 0.17 : 0;
  const pitchH = vh - headH - benchBand - vh * 0.05;
  const pitchW = vw * 0.94;
  const cardH = Math.min(((pitchW * 0.94) / most - 6) / ASPECT, (pitchH * 0.92) / lines - 6, vh * 0.2);
  const benchH = Math.min(benchBand * 0.78, ((vw * 0.92) / Math.max(1, bench) - 6) / ASPECT, cardH * 0.9);
  return { cardH: Math.round(cardH), benchH: Math.round(benchH), benchCols: bench };
}

/**
 * The squad reveal for one team: a team intro (crest, name, colour wash, bass hit), then each
 * player's card flies in from off-screen spinning in 3D and slams into its slot on a pitch
 * (impact flash, shockwave ring, screen shake, thud, a short vibration on phones), faster and
 * faster, starters by line (GK, DEF, MID, FWD) then the bench; then the lockup (team name, full
 * squad, crowd roar). Driven by `startedAt`: late joiners land mid-sequence or on the end state.
 */
export const SquadReveal: React.FC<SquadRevealProps> = ({ team, members, variant, playersOnField, label, mine, startedAt, reducedMotion, sound }) => {
  const reduced = reducedMotion;
  const { dark, light } = useShowInk();
  const paint = paintOf(team, dark);
  const { w: vw, h: vh } = useViewport();

  const lineup = useMemo(
    () => buildLineup(sortMembers(members), m => m.player?.position, playersOnField),
    [members, playersOnField]
  );
  const order = lineup.order;
  const indexOf = useMemo(() => new Map(order.map((m, i) => [m.id, i])), [order]);
  const plan = useMemo(() => revealPlan(order.length, reduced), [order.length, reduced]);

  const shakeRef = useRef<HTMLDivElement>(null);
  const prevLanded = useRef<number | null>(null);
  // Clock: `t` = ms since the reveal started, advanced at each beat.
  const [clock, setClock] = useState(() => {
    const t = revealElapsed(startedAt, stageNow());
    return { t, mountT: t, startedAt };
  });
  useEffect(() => {
    const t0 = revealElapsed(startedAt, stageNow());
    const anchor = stagePerfNow() - t0;
    prevLanded.current = null;
    setClock({ t: t0, mountT: t0, startedAt });
    const timers = revealBeats(plan, t0).map(b =>
      stageTimeout(() => setClock(c => (c.startedAt === startedAt ? { ...c, t: Math.max(c.t, b) } : c)), b - (stagePerfNow() - anchor))
    );
    return () => timers.forEach(x => stageClearTimeout(x));
  }, [startedAt, plan]);
  const { t, mountT } = clock;
  const m = revealMomentAt(plan, t);
  /** Cards already down (or in the air) when this viewer arrived: shown in place, no slam. */
  const staticUpTo = plan.impacts.filter(x => x <= mountT + plan.flight).length;
  const busyKey = `sr:${team.id}:${startedAt}`;
  const cueKey = `${team.id}:${startedAt}`;
  const vibrate = variant === 'phone';

  useEffect(() => {
    const busy = t < plan.settled;
    setRoundsBusy(busyKey, busy);
    return () => setRoundsBusy(busyKey, false);
  }, [busyKey, t, plan.settled]);

  // Sounds, haptics, shake.
  useEffect(() => {
    if (mountT < plan.introEnd - 300) playRevealCue({ kind: 'intro' }, cueKey, { sound, vibrate, mine: !!mine });
  }, [cueKey, mountT, plan.introEnd, sound, vibrate, mine]);
  useEffect(() => {
    if (m.flying !== null && m.flying >= staticUpTo && !reduced) playRevealCue({ kind: 'whoosh', i: m.flying }, cueKey, { sound, vibrate, mine: !!mine });
  }, [m.flying, staticUpTo, cueKey, sound, vibrate, mine, reduced]);
  useEffect(() => {
    const from = prevLanded.current ?? staticUpTo;
    prevLanded.current = m.landed;
    const n = order.length;
    for (let i = Math.max(from, staticUpTo); i < m.landed; i++) {
      const power = n > 1 ? i / (n - 1) : 1;
      playRevealCue({ kind: 'slam', i, power }, cueKey, { sound, vibrate, mine: !!mine });
      const el = shakeRef.current;
      if (el && !reduced) {
        const a = (variant === 'phone' ? 4 : 7) + power * (variant === 'phone' ? 5 : 10);
        animate(el, { x: [0, -a, a * 0.8, -a * 0.5, a * 0.25, 0], y: [0, a * 0.6, -a * 0.5, a * 0.3, 0, 0] }, { duration: 0.34, ease: 'easeOut' });
      }
    }
  }, [m.landed, staticUpTo, order.length, cueKey, sound, vibrate, mine, reduced, variant]);
  useEffect(() => {
    if (m.phase === 'lockup' && mountT < plan.lockup) playRevealCue({ kind: 'lockup' }, cueKey, { sound, vibrate, mine: !!mine });
  }, [m.phase, mountT, plan.lockup, cueKey, sound, vibrate, mine]);

  const lineCounts = LINES.map(l => lineup.lines[l].length);
  const sizes = sizesFor(variant, vw, vh, lineCounts, lineup.bench.length);
  const pitchLines: Line[] = variant === 'phone' ? [...LINES].reverse() : [...LINES];
  const landedCount = Math.min(m.landed, order.length);
  const showIntro = m.phase === 'intro';
  const lockup = m.phase === 'lockup';

  const style = {
    '--rd-dark': dark,
    '--rd-light': light,
    '--rd-team': paint.fill,
    '--rd-team-2': paint.second,
    '--rd-team-ink': paint.ink,
    '--rd-glow': paint.second,
    '--sr-card-h': `${sizes.cardH}px`,
    '--sr-bench-h': `${sizes.benchH}px`,
    '--sr-bench-cols': sizes.benchCols,
  } as React.CSSProperties;

  const renderSlot = (mem: Member, bench: boolean) => {
    const i = indexOf.get(mem.id) ?? 0;
    const state = i < m.landed ? 'landed' : m.flying === i ? 'flying' : 'pending';
    const live = i >= staticUpTo;
    return (
      <div className="sr-slot" key={mem.id} data-bench={bench ? '' : undefined} style={{ '--i': i } as React.CSSProperties}>
        <div className="sr-ghost rd-display" data-hide={state !== 'pending' ? '' : undefined}>
          <span>{POS_SHORT[(mem.player?.position ?? 'ALL_ROUNDER') as PlayerPosition]}</span>
        </div>
        {state !== 'pending' && (
          <FlyingCard key={`c-${mem.id}`} member={mem} index={i} fly={live && !reduced} flightMs={plan.flight} reduced={reduced} captain={mem.assignment_type === 'captain'} />
        )}
        {state === 'landed' && live && !reduced && <i className="sr-ring" key={`r-${i}`} />}
        {state === 'landed' && live && !reduced && <Dust key={`d-${i}`} seed={i} />}
      </div>
    );
  };

  return (
    <motion.div
      className="rd-show sr-root"
      style={style}
      data-variant={variant}
      data-phase={m.phase}
      data-mine={mine ? '' : undefined}
      data-reduced={reduced ? '' : undefined}
      data-squad-reveal=""
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.3 }}
      role="region"
      aria-label={`${mine ? 'Your squad' : 'Squad reveal'}: ${team.name}`}
    >
      <div className="rd-layer rd-vignette" />
      <div className="rd-layer sr-wash" />
      <div className="rd-layer po-rays sr-rays" />

      <div className="sr-shake" ref={shakeRef}>
        <header className="sr-head">
          <ShowCrest team={team} paint={paint} className="sr-head-crest rd-display" monogram={monogram(team.name)} />
          <div className="sr-head-text">
            <div className="sr-head-sub rd-label">
              <span className="sr-head-tag" data-mine={mine || lockup ? '' : undefined}>
                {mine ? 'Your squad' : lockup ? 'Squad complete' : 'Squad reveal'}
              </span>
              {label && <span>{label}</span>}
            </div>
            <div className="sr-head-name rd-display">{team.name}</div>
          </div>
          <div className="sr-head-stats">
            {lineup.formation && (
              <div className="sr-stat">
                <span className="rd-label">Formation</span>
                <b className="rd-display">{lineup.formation}</b>
              </div>
            )}
            <div className="sr-stat">
              <span className="rd-label">Squad</span>
              <b className="rd-display">
                {landedCount}
                <small>/{order.length}</small>
              </b>
            </div>
          </div>
        </header>

        <div className="sr-body">
          <div className="sr-pitch">
            <div className="sr-markings" aria-hidden>
              <i className="sr-mk-half" />
              <i className="sr-mk-circle" />
              <i className="sr-mk-box sr-mk-box-a" />
              <i className="sr-mk-box sr-mk-box-b" />
            </div>
            <div className="sr-lines">
              {pitchLines.map(l =>
                lineup.lines[l].length ? (
                  <div className="sr-line" key={l} data-line={l}>
                    {lineup.lines[l].map(mem => renderSlot(mem, false))}
                  </div>
                ) : null
              )}
            </div>
          </div>
          {lineup.bench.length > 0 && (
            <div className="sr-bench">
              <div className="sr-bench-label rd-label">Bench</div>
              <div className="sr-bench-grid">{lineup.bench.map(mem => renderSlot(mem, true))}</div>
            </div>
          )}
        </div>
      </div>

      <AnimatePresence>
        {showIntro && <Intro key="intro" team={team} paint={paint} label={label} mine={!!mine} reduced={reduced} />}
      </AnimatePresence>

      {lockup && mountT < plan.lockup && (
        <div className="sr-lock" data-reduced={reduced ? '' : undefined} aria-hidden>
          <div className="sr-lock-plate">
            <ShowCrest team={team} paint={paint} className="sr-lock-crest rd-display" monogram={monogram(team.name)} />
            <div>
              <div className="sr-lock-tag rd-display">{mine ? 'Your squad' : 'Squad complete'}</div>
              <div className="sr-lock-name rd-display">{team.name}</div>
              <div className="sr-lock-sub rd-label">
                {order.length} {order.length === 1 ? 'player' : 'players'}
                {lineup.formation ? ` · ${lineup.formation}` : ''}
              </div>
            </div>
          </div>
        </div>
      )}
      {lockup && !reduced && mountT < plan.lockup && <RainConfetti />}
      {!reduced && m.landed > staticUpTo && <div className="rd-flash sr-flash" key={`f-${m.landed}`} data-big={m.landed === order.length ? '' : undefined} />}
      {lockup && !reduced && mountT < plan.lockup && <div className="rd-flash sr-flash-lock" key="lockflash" />}
    </motion.div>
  );
};

/* ------------------------------------------------------------------ one card */

const FlyingCard: React.FC<{ member: Member; index: number; fly: boolean; flightMs: number; reduced: boolean; captain: boolean }> = ({
  member,
  index,
  fly,
  flightMs,
  reduced,
  captain,
}) => {
  const p = member.player ?? null;
  const pos = (p?.position ?? 'ALL_ROUNDER') as PlayerPosition;
  const { first, last } = splitName(p?.full_name);
  const ref = useRef<HTMLDivElement>(null);

  // Fly in from off-screen (a different side each time), spinning in 3D, accelerating into the slot.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (reduced) {
      const c = animate(el, { opacity: [0, 1], scale: [0.94, 1] }, { duration: flightMs / 1000 });
      return () => c.stop();
    }
    if (!fly) return;
    const r1 = rand(index, 21);
    const r2 = rand(index, 22);
    const ang = r1 * Math.PI * 2;
    const x0 = Math.cos(ang) * (90 + r2 * 30);
    const y0 = Math.sin(ang) * (70 + r2 * 30) - 20;
    const spin = (r2 > 0.5 ? 1 : -1) * (540 + Math.round(r1 * 2) * 180);
    const c = animate(
      el,
      {
        x: [`${x0}vw`, '0vw'],
        y: [`${y0}vh`, '0vh'],
        rotateY: [spin, 0],
        rotateZ: [(r1 - 0.5) * 140, 0],
        rotateX: [35, 0],
        scale: [2.8, 1],
        opacity: [0, 1, 1],
      },
      { duration: flightMs / 1000, ease: [0.5, 0.05, 0.9, 0.45] }
    );
    return () => c.stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="sr-card" ref={ref} data-fly={fly && !reduced ? '' : undefined}> 
      <div className="sr-card-in" data-impact={fly && !reduced ? '' : undefined} style={{ animationDelay: `${flightMs}ms` }}>
        <PlayerPhoto player={p} className="sr-card-photo" />
        <span className="sr-card-pos rd-display">{POS_SHORT[pos]}</span>
        {captain && <span className="sr-card-cap rd-display">C</span>}
        <div className="sr-card-name">
          {first && <span className="sr-card-first">{p?.nickname || first}</span>}
          <span className="sr-card-last rd-display" style={last.length > 8 ? ({ fontSize: `calc(var(--h) * ${(0.145 * 8.5 / last.length).toFixed(3)})` } as React.CSSProperties) : undefined}>
            {last}
          </span>
        </div>
      </div>
    </div>
  );
};

const Dust: React.FC<{ seed: number }> = ({ seed }) => (
  <div className="sr-dust" aria-hidden>
    {Array.from({ length: 12 }, (_, i) => (
      <i
        key={i}
        style={
          {
            '--a': `${(i / 12) * 360 + rand(i, seed) * 20}deg`,
            '--r': `calc(var(--sr-card-h) * ${(0.35 + rand(i, seed + 1) * 0.45).toFixed(2)})`,
            '--s': `${3 + Math.round(rand(i, seed + 2) * 5)}px`,
          } as React.CSSProperties
        }
      />
    ))}
  </div>
);

const RainConfetti: React.FC = () => (
  <div className="sr-rain" aria-hidden>
    {Array.from({ length: 60 }, (_, i) => (
      <i
        key={i}
        style={
          {
            '--x': `${rand(i, 31) * 100}vw`,
            '--dx': `${(rand(i, 32) - 0.5) * 30}vw`,
            '--spin': `${(rand(i, 33) - 0.5) * 1440}deg`,
            '--d': `${2.2 + rand(i, 34) * 1.8}s`,
            '--delay': `${rand(i, 35) * 0.6}s`,
            '--c': i % 3 === 0 ? 'var(--rd-team-2)' : i % 3 === 1 ? 'var(--rd-team)' : 'var(--accent)',
          } as React.CSSProperties
        }
      />
    ))}
  </div>
);

/* ------------------------------------------------------------------ intro */

const Intro: React.FC<{ team: SquadRevealProps['team']; paint: ReturnType<typeof paintOf>; label?: string; mine: boolean; reduced: boolean }> = ({
  team,
  paint,
  label,
  mine,
  reduced,
}) => (
  <motion.div
    className="sr-intro"
    initial={{ opacity: 1 }}
    exit={reduced ? { opacity: 0, transition: { duration: 0.3 } } : { opacity: 0, scale: 1.12, transition: { duration: 0.38, ease: [0.4, 0, 1, 1] } }}
  >
    {!reduced && <div className="sr-intro-rays" aria-hidden />}
    <div className="sr-intro-marquee rd-display" aria-hidden>
      {[0, 1, 2].map(r => (
        <div key={r} data-row={r}>
          <span>{Array.from({ length: 6 }, () => team.name).join(' · ')} · </span>
          <span>{Array.from({ length: 6 }, () => team.name).join(' · ')} · </span>
        </div>
      ))}
    </div>
    {!reduced && <div className="sr-intro-bands" aria-hidden><i /><i /><i /></div>}
    <div className="sr-intro-core">
      <motion.div
        initial={reduced ? { opacity: 0 } : { scale: 3.2, rotate: -24, opacity: 0 }}
        animate={{ scale: 1, rotate: 0, opacity: 1 }}
        transition={reduced ? { duration: 0.3 } : { type: 'spring', stiffness: 340, damping: 16, delay: 0.22 }}
        className="sr-intro-crestwrap"
      >
        <ShowCrest team={team} paint={paint} className="sr-intro-crest rd-display" monogram={monogram(team.name)} />
        {!reduced && <i className="sr-intro-shock" />}
      </motion.div>
      <motion.div
        className="sr-intro-tag rd-display"
        data-mine={mine ? '' : undefined}
        initial={{ opacity: 0, y: reduced ? 0 : -20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.35, delay: reduced ? 0.1 : 0.55 }}
      >
        {mine ? 'Your squad' : 'Squad reveal'}
        {label && <small> · {label}</small>}
      </motion.div>
      <motion.div
        className="sr-intro-name rd-display"
        initial={reduced ? { opacity: 0 } : { opacity: 0, letterSpacing: '0.5em', scale: 1.3 }}
        animate={{ opacity: 1, letterSpacing: '0.02em', scale: 1 }}
        transition={reduced ? { duration: 0.3, delay: 0.15 } : { duration: 0.6, ease: [0.2, 0.9, 0.1, 1], delay: 0.45 }}
      >
        {team.name}
      </motion.div>
    </div>
  </motion.div>
);

export default SquadReveal;
