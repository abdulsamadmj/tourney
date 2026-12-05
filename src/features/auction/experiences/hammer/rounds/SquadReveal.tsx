import React, { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { AnimatePresence, animate, motion } from 'motion/react';
import type { Player, TeamMember } from '@/types/database.types';
import type { SquadRevealProps } from '@/features/auction/rounds/contract';
import { buildLineup, LINES, type Line } from '@/features/auction/rounds/formation';
import { revealMomentAt, revealPlan } from '@/features/auction/rounds/timing';
import { sortMembers } from '@/features/auction/rounds/SquadReveal';
import { rand, useViewport } from '@/features/auction/rounds/shared';
import { PlayerPhoto } from '@/features/auction/console/PlayerPhoto';
import { Crest, fillOf, inkOn, nameScale, pad2, posShort, splitName } from '../shared';
import { RostrumGavel, type GavelHandle } from './RostrumGavel';
import { assetUrl, usePreloadPhotos, useRevealBusy, useRevealClock } from './clock';
import { playHammerReveal, preloadHammerSamples } from './sfx';
import { lotCardSizes } from './layout';
import './rounds.css';
import { stageClearTimeout, stagePerfNow, stageTimeout } from '../../../live/stageClock';

type Member = TeamMember & { player?: Player };

/**
 * Hammer Price squad reveal: the club's catalogue. The curtain is drawn on an ivory catalogue
 * plate (crest, name); it parts on the green-baize table, chalk-marked as a pitch inside its
 * mahogany rail. Each player is a lot card thrown from the rostrum and struck down onto his slot
 * by the gavel (the head lands on the card's impact frame: chalk dust, a flash, the room shakes),
 * GK, defenders, midfield, forwards, then the bench, faster and faster (rounds/timing.ts
 * revealPlan, the same beats on every screen; late joiners land mid-sequence). Lockup: a last
 * heavy strike, the cheer and the brass "Squad complete" plate.
 */
export const HammerSquadReveal: React.FC<SquadRevealProps> = ({ team, members, variant, playersOnField, label, mine, startedAt, reducedMotion: reduced, sound }) => {
  const phone = variant === 'phone';
  const { w: vw, h: vh } = useViewport();
  const fill = fillOf(team);
  const ink = inkOn(fill);

  const lineup = useMemo(() => buildLineup(sortMembers(members), m => m.player?.position, playersOnField), [members, playersOnField]);
  const order = lineup.order;
  const indexOf = useMemo(() => new Map(order.map((m, i) => [m.id, i])), [order]);
  const plan = useMemo(() => revealPlan(order.length, reduced), [order.length, reduced]);
  const { t, mountT, anchor } = useRevealClock(startedAt, plan);
  const m = revealMomentAt(plan, t);
  const staticUpTo = plan.impacts.filter(x => x <= mountT + plan.flight).length;
  const cueKey = `${team.id}:${startedAt}`;
  const opts = { sound, vibrate: phone, mine: !!mine };
  useRevealBusy(`hmr-sr:${cueKey}`, t, plan.settled);
  useEffect(() => preloadHammerSamples(), []);
  usePreloadPhotos(order.map(x => x.player?.photo_url));

  const shakeRef = useRef<HTMLDivElement>(null);
  const gavel = useRef<GavelHandle>(null);
  const originRef = useRef<HTMLDivElement>(null);
  const prevLanded = useRef<number | null>(null);
  const msTo = (at: number) => anchor + at - stagePerfNow();

  // Intro and curtain.
  useEffect(() => {
    if (mountT < plan.introEnd - 300) playHammerReveal({ kind: 'intro' }, cueKey, opts);
    if (mountT < plan.introEnd - 700) {
      const id = stageTimeout(() => playHammerReveal({ kind: 'curtain' }, cueKey, opts), Math.max(0, msTo(plan.introEnd - 760)));
      return () => stageClearTimeout(id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cueKey, mountT, plan.introEnd, sound]);

  // A card leaves the rostrum: the gavel lifts and strikes on its impact frame.
  useEffect(() => {
    if (m.flying === null || m.flying < staticUpTo || reduced) return;
    const n = order.length;
    gavel.current?.strike(msTo(plan.impacts[m.flying]), n > 1 ? m.flying / (n - 1) : 1);
    playHammerReveal({ kind: 'whoosh', i: m.flying }, cueKey, opts);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [m.flying, staticUpTo, reduced]);

  // Impacts: sound, haptics, shake.
  useEffect(() => {
    const from = prevLanded.current ?? staticUpTo;
    prevLanded.current = m.landed;
    const n = order.length;
    for (let i = Math.max(from, staticUpTo); i < m.landed; i++) {
      const power = n > 1 ? i / (n - 1) : 1;
      playHammerReveal({ kind: 'slam', i, power }, cueKey, opts);
      const el = shakeRef.current;
      if (el && !reduced) {
        const a = (phone ? 3 : 5) + power * (phone ? 5 : 9);
        animate(el, { x: [0, -a, a * 0.8, -a * 0.4, a * 0.2, 0], y: [0, a * 0.6, -a * 0.5, a * 0.3, 0, 0] }, { duration: 0.32, ease: 'easeOut' });
      }
    }
    // The last card is down: one heavy strike for the lockup.
    if (m.landed === n && n > 0 && mountT < plan.lockup && !reduced) gavel.current?.strike(msTo(plan.lockup), 1.3);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [m.landed, staticUpTo]);

  useEffect(() => {
    if (m.phase !== 'lockup' || mountT >= plan.lockup) return;
    playHammerReveal({ kind: 'lockup' }, cueKey, opts);
    const el = shakeRef.current;
    if (el && !reduced) animate(el, { x: [0, -16, 13, -8, 4, 0], y: [0, 9, -7, 4, 0, 0] }, { duration: 0.42, ease: 'easeOut' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [m.phase]);

  const lineCounts = LINES.map(l => lineup.lines[l].length);
  const sizes = lotCardSizes(variant, vw, vh, lineCounts, lineup.bench.length);
  const pitchLines: Line[] = phone ? [...LINES].reverse() : [...LINES];
  const landedCount = Math.min(m.landed, order.length);
  const lockup = m.phase === 'lockup';
  const total = order.length;

  const style = {
    '--hmr-team': fill,
    '--hmr-team-ink': ink,
    '--hmr-wood': `url(${assetUrl('assets/3d/hammer/wood/dark_wood_diff_1k.webp')})`,
    '--hmr-velvet': `url(${assetUrl('assets/3d/hammer/velvet/velour_velvet_diff_1k.webp')})`,
    '--hmr-card-h': `${sizes.cardH}px`,
    '--hmr-bench-h': `${sizes.benchH}px`,
    '--hmr-bench-cols': sizes.benchCols,
  } as React.CSSProperties;

  const slot = (mem: Member, bench: boolean) => {
    const i = indexOf.get(mem.id) ?? 0;
    const state = i < m.landed ? 'landed' : m.flying === i ? 'flying' : 'pending';
    const live = i >= staticUpTo && !reduced;
    return (
      <div className="hmr-sr-slot" key={mem.id} data-bench={bench ? '' : undefined}>
        <div className="hmr-sr-ghost hm-display" data-hide={state !== 'pending' ? '' : undefined}>
          <span>{posShort(mem.player?.position ?? 'ALL_ROUNDER')}</span>
        </div>
        {state !== 'pending' && (
          <LotCard
            key={`c-${mem.id}`}
            member={mem}
            index={i}
            fly={live}
            reduced={reduced}
            landInMs={() => msTo(plan.impacts[i])}
            originRef={originRef}
            fadeMs={plan.flight}
          />
        )}
        {state === 'landed' && live && <i className="hmr-sr-ring" key={`r-${i}`} />}
        {state === 'landed' && live && <SlotSpecks key={`d-${i}`} seed={i} />}
      </div>
    );
  };

  return (
    <motion.div
      className="hmr-show hmr-sr"
      style={style}
      data-variant={variant}
      data-phase={m.phase}
      data-reduced={reduced ? '' : undefined}
      data-squad-reveal=""
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.3 }}
      role="region"
      aria-label={`${mine ? 'Your squad' : 'Squad reveal'}: ${team.name}`}
    >
      <div className="hmr-room" />
      <div className="hmr-curtain" />
      <div className="hmr-teamwash hmr-sr-wash" />

      <div className="hmr-shake" ref={shakeRef}>
        <header className="hmr-sr-head">
          <Crest team={team} keyline className="hmr-sr-crest" />
          <div className="hmr-sr-headtext">
            <div className="hmr-sr-sub">
              <span className="hm-label hmr-sr-tag" data-on={mine || lockup || m.landed === total ? '' : undefined}>
                {mine ? 'Your squad' : m.landed === total && total > 0 ? 'Squad complete' : 'Squad reveal'}
              </span>
              {label && <span className="hm-label hmr-muted hm-num">Catalogue {label}</span>}
            </div>
            <div className="hm-display hmr-sr-name" style={{ ['--hm-k' as string]: nameScale(team.name) } as React.CSSProperties}>
              {team.name}
            </div>
          </div>
          <div className="hmr-sr-stats">
            {lineup.formation && (
              <div className="hmr-sr-stat">
                <span className="hm-label hmr-muted">Formation</span>
                <b className="hm-display hm-num">{lineup.formation}</b>
              </div>
            )}
            <div className="hmr-sr-stat hmr-sr-count">
              <span className="hm-label">Lots</span>
              <b className="hm-display hm-num">
                {pad2(landedCount)}
                <small>/{pad2(total)}</small>
              </b>
            </div>
          </div>
        </header>

        <div className="hmr-sr-table">
          <div className="hmr-sr-baize">
            <div className="hmr-sr-marks" aria-hidden>
              <i className="hmr-mk-half" />
              <i className="hmr-mk-circle" />
              <i className="hmr-mk-box hmr-mk-a" />
              <i className="hmr-mk-box hmr-mk-b" />
            </div>
            <div className="hmr-sr-lines">
              {pitchLines.map(l =>
                lineup.lines[l].length ? (
                  <div className="hmr-sr-line" key={l} data-line={l}>
                    {lineup.lines[l].map(mem => slot(mem, false))}
                  </div>
                ) : null
              )}
            </div>
          </div>
        </div>

        <aside className="hmr-sr-side">
          {lineup.bench.length > 0 && (
            <div className="hmr-sr-bench">
              <div className="hm-label hmr-muted hmr-sr-benchlabel">Bench</div>
              <div className="hmr-sr-benchgrid">{lineup.bench.map(mem => slot(mem, true))}</div>
            </div>
          )}
          <div className="hmr-sr-rostrum">
            <div className="hmr-sr-rostrum-top" />
            <RostrumGavel ref={gavel} reduced={reduced} className="hmr-sr-gavel" />
            <div className="hmr-sr-origin" ref={originRef} />
          </div>
        </aside>
      </div>

      <AnimatePresence>
        {m.phase === 'intro' && <Intro key="intro" team={team} label={label} mine={!!mine} reduced={reduced} openInMs={Math.max(0, plan.introEnd - 760 - mountT)} />}
      </AnimatePresence>

      {lockup && mountT < plan.lockup && (
        <div className="hmr-sr-lock" data-reduced={reduced ? '' : undefined} aria-hidden>
          <motion.div
            className="hmr-sr-lockplate"
            initial={reduced ? { opacity: 0 } : { y: '-70vh', rotate: -4 }}
            animate={{ y: 0, rotate: 0, opacity: 1 }}
            transition={reduced ? { duration: 0.3 } : { type: 'spring', stiffness: 340, damping: 20 }}
          >
            <span className="hmr-sr-lockslab" />
            <Crest team={team} keyline className="hmr-sr-lockcrest" />
            <div className="hmr-sr-locktext">
              <div className="hm-serif hmr-sr-lockline">{mine ? 'Your squad, complete' : 'Squad complete'}</div>
              <div className="hm-display hmr-sr-lockname" style={{ ['--hm-k' as string]: nameScale(team.name) } as React.CSSProperties}>
                {team.name}
              </div>
              <div className="hm-label hmr-sr-locksub hm-num">
                {total} {total === 1 ? 'lot' : 'lots'}
                {lineup.formation ? ` · ${lineup.formation}` : ''}
              </div>
            </div>
          </motion.div>
        </div>
      )}
      {!reduced && m.landed > staticUpTo && <div className="hmr-flash hmr-sr-flash" key={`f-${m.landed}`} />}
      {lockup && !reduced && mountT < plan.lockup && <div className="hmr-flash hmr-sr-flashbig" key="lockflash" />}
    </motion.div>
  );
};

/* ------------------------------------------------------------------ one lot card */

const LotCard: React.FC<{
  member: Member;
  index: number;
  fly: boolean;
  reduced: boolean;
  landInMs: () => number;
  originRef: React.RefObject<HTMLDivElement | null>;
  fadeMs: number;
}> = ({ member, index, fly, reduced, landInMs, originRef, fadeMs }) => {
  const p = member.player ?? null;
  const { first, last } = splitName(p?.full_name);
  const ref = useRef<HTMLDivElement>(null);

  // Thrown from the rostrum: rises towards the camera, then slapped down onto the slot on the
  // impact frame (the gavel lands with it).
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (reduced) {
      const c = animate(el, { opacity: [0, 1] }, { duration: fadeMs / 1000 });
      return () => c.stop();
    }
    if (!fly) return;
    const dur = Math.max(140, landInMs());
    const a = el.getBoundingClientRect();
    const o = originRef.current?.getBoundingClientRect();
    const dx = o ? o.left + o.width / 2 - (a.left + a.width / 2) : window.innerWidth * 0.4;
    const dy = o ? o.top + o.height / 2 - (a.top + a.height / 2) : window.innerHeight * 0.4;
    const spin = (rand(index, 41) - 0.5) * 50;
    const c = animate(
      el,
      {
        x: [dx, dx * 0.28, 0],
        y: [dy, dy * 0.28 - window.innerHeight * 0.06, 0],
        scale: [0.35, 1.5, 1],
        rotate: [spin * 2, spin * 0.5, 0],
        opacity: [0, 1, 1],
      },
      { duration: dur / 1000, times: [0, 0.62, 1], ease: ['easeOut', [0.55, 0, 1, 0.45]] }
    );
    return () => c.stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="hmr-lotcard" ref={ref} data-fly={fly ? '' : undefined}>
      <div className="hmr-lotcard-in">
        <PlayerPhoto player={p} className="hmr-lotcard-photo" />
        <span className="hmr-lotcard-pos hm-display">{posShort(p?.position ?? 'ALL_ROUNDER')}</span>
        <span className="hmr-lotcard-lot hm-display hm-num">{pad2(index + 1)}</span>
        {member.assignment_type === 'captain' && <span className="hmr-lotcard-cap hm-display">C</span>}
        <div className="hmr-lotcard-name">
          {first && <span className="hmr-lotcard-first hm-display">{p?.nickname || first}</span>}
          <span className="hmr-lotcard-last hm-display" style={{ ['--hm-k' as string]: nameScale(last, true) * (last.length > 9 ? 9 / last.length : 1) } as React.CSSProperties}>
            {last || 'Player'}
          </span>
        </div>
      </div>
    </div>
  );
};

const SlotSpecks: React.FC<{ seed: number }> = ({ seed }) => (
  <div className="hmr-specks hmr-sr-specks" aria-hidden>
    {Array.from({ length: 12 }, (_, i) => (
      <i
        key={i}
        style={
          {
            '--a': `${(i / 12) * 360 + rand(i, seed) * 20}deg`,
            '--r': `calc(var(--hmr-card-h) * ${(0.4 + rand(i, seed + 1) * 0.45).toFixed(2)})`,
            '--s': `${3 + Math.round(rand(i, seed + 2) * 4)}px`,
            '--d': `${0.45 + rand(i, seed + 3) * 0.35}s`,
          } as React.CSSProperties
        }
      />
    ))}
  </div>
);

/* ------------------------------------------------------------------ intro: the catalogue plate */

const Intro: React.FC<{ team: SquadRevealProps['team']; label?: string; mine: boolean; reduced: boolean; openInMs: number }> = ({ team, label, mine, reduced, openInMs }) => {
  const open = openInMs / 1000;
  const total = open + 0.5;
  const tHold = open / total;
  const tIn = Math.min(0.6 / total, tHold);
  return (
    <motion.div className="hmr-sr-intro" initial={{ opacity: 1 }} exit={{ opacity: 0, transition: { duration: reduced ? 0.3 : 0.2 } }}>
      <motion.div
        className="hmr-sr-drape hmr-sr-drape-l"
        initial={{ x: '0%' }}
        animate={reduced ? { opacity: [1, 1, 0] } : { x: '-102%' }}
        transition={reduced ? { duration: open + 0.6, times: [0, 0.8, 1] } : { delay: open, duration: 0.75, ease: [0.65, 0, 0.35, 1] }}
      />
      <motion.div
        className="hmr-sr-drape hmr-sr-drape-r"
        initial={{ x: '0%' }}
        animate={reduced ? { opacity: [1, 1, 0] } : { x: '102%' }}
        transition={reduced ? { duration: open + 0.6, times: [0, 0.8, 1] } : { delay: open, duration: 0.75, ease: [0.65, 0, 0.35, 1] }}
      />
      <motion.div
        className="hmr-sr-plate"
        initial={reduced ? { opacity: 0 } : { y: '-80vh' }}
        animate={reduced ? { opacity: 1 } : { y: ['-80vh', '0vh', '0vh', '-90vh'] }}
        transition={
          reduced
            ? { duration: 0.3 }
            : { duration: total, times: [0, tIn, tHold, 1], ease: [[0.3, 1.25, 0.5, 1], 'linear', [0.55, 0, 1, 0.45]], delay: 0.15 }
        }
      >
        <i className="hmr-sr-chain hmr-sr-chain-l" />
        <i className="hmr-sr-chain hmr-sr-chain-r" />
        <div className="hmr-sr-plate-in">
          <div className="hm-label hmr-sr-plate-cap hm-num">{mine ? 'Your squad' : 'Squad reveal'}{label ? ` · ${label}` : ''}</div>
          <Crest team={team} keyline className="hmr-sr-plate-crest" />
          <div className="hm-display hmr-sr-plate-name" style={{ ['--hm-k' as string]: nameScale(team.name) } as React.CSSProperties}>
            {team.name}
          </div>
          <div className="hm-serif hmr-sr-plate-line">Lot by lot</div>
        </div>
      </motion.div>
    </motion.div>
  );
};

export default HammerSquadReveal;
