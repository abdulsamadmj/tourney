import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import type { DrawVisualProps } from '@/lib/tournament/format/contract';
import { rand } from '@/features/auction/rounds/shared';
import { stageClearTimeout, stageTimeout } from '@/features/auction/live/stageClock';
import { drawPlan } from '@/features/tournament/live/visuals/timing';
import { EASE_OVER, EASE_SNAP, Shield, fillOf, inkOn, nameScale } from '../shared';
import { NewsTicker, Wipes } from '../rounds/parts';
import { HitFlash, crestMotion, drawShowOf, useDrawBeats, useSkipWhenEmpty, type DrawShow, type DrawStep } from './beats';
import { splitSlot } from './words';
import '../rounds/rounds.css';
import './tournament.css';

const WIPE_IN = 'inset(-10% 100% -10% 0%)';
const WIPE_ON = 'inset(-10% -4% -10% 0%)';
const MAX_BALLS = 12;

/**
 * Deadline Day draw reveal: the draw as a BREAKING transfer-news package (~4.2 s, the shared beats).
 *   shake  the strap and the deadline clock (00:03); the pot panel full of sealed "?" plates shakes
 *   pick   one plate jumps out, volt, the clock ticks 2, 1 ("ball out")
 *   open   00:00, white flash: the team's colour wipes over the right half, crest and name
 *   slot   the pot panel floods volt: "GROUP / A" with the POSITION 3 plate (forced: AUTOMATICALLY TO)
 *   fly    the package clears, the crest flies into its slot on the board; land: the hit
 * Phone: the same beats stacked (destination on top). Reduced motion: the result at once, fades.
 */
const DeadlineDrawReveal: React.FC<DrawVisualProps & { kind: 'group' | 'knockout' }> = ({ kind, ...p }) => {
  const show = drawShowOf(kind, p);
  useSkipWhenEmpty(show, p.onDone);
  if (!show) return null;
  return <Show show={show} variant={p.variant} reduced={p.reducedMotion} onDone={p.onDone} />;
};

export const DeadlineGroupDrawReveal: React.FC<DrawVisualProps> = p => <DeadlineDrawReveal kind="group" {...p} />;
export const DeadlineKnockoutDrawReveal: React.FC<DrawVisualProps> = p => <DeadlineDrawReveal kind="knockout" {...p} />;

/** Seconds on the deadline clock: 3 while the pot shakes, 2 then 1 while the ball is held, 0 from the open. */
function useCountdown(step: DrawStep, show: DrawShow, reduced: boolean): number {
  const [late, setLate] = useState(false);
  useEffect(() => {
    setLate(false);
    if (step !== 'pick' || reduced) return;
    const plan = drawPlan(false, show.forced);
    const t = stageTimeout(() => setLate(true), (plan.at.open - plan.at.pick) / 2);
    return () => stageClearTimeout(t);
  }, [step, show.forced, reduced]);
  if (reduced) return 0;
  if (step === 'shake') return 3;
  if (step === 'pick') return late ? 1 : 2;
  return 0;
}

const Show: React.FC<{ show: DrawShow; variant: 'stage' | 'phone'; reduced: boolean; onDone?: () => void }> = ({ show, variant, reduced, onDone }) => {
  const { step, at, fly, leaving, crestRef } = useDrawBeats(show, { variant, reduced, onDone });
  const count = useCountdown(step, show, reduced);
  const phone = variant === 'phone';
  const fill = fillOf(show.team);
  const ink = inkOn(fill);
  const opened = at('open');
  const slotted = at('slot');
  const flying = at('fly');
  const tag = show.kind === 'group' ? 'Group draw' : 'Knockout draw';
  const where = splitSlot(show.slotMain);
  const crest = crestMotion(fly, opened, reduced);
  const balls = Math.max(1, Math.min(MAX_BALLS, show.balls));

  const fade = { duration: 0.25 };
  const wipe = (delay = 0) =>
    reduced
      ? { initial: { opacity: 0 }, animate: { opacity: 1 }, transition: fade }
      : { initial: { clipPath: WIPE_IN }, animate: { clipPath: WIPE_ON }, transition: { duration: 0.26, ease: EASE_SNAP, delay } };

  const ticker = opened
    ? `Confirmed · ${show.team.name} drawn${slotted ? ` into ${show.slotMain}, ${show.slotSub.toLowerCase()}` : ''} · ${tag} · ball ${show.number} of ${show.total}`
    : `${tag} · ball ${show.number} of ${show.total} · ${show.balls} in the pot · stay with us`;

  return (
    <motion.div
      className="ddr-show ddt-rv"
      data-variant={variant}
      data-step={step}
      data-reduced={reduced ? '' : undefined}
      data-fly={flying ? '' : undefined}
      data-forced={show.forced ? '' : undefined}
      data-draw-reveal=""
      style={{ '--t-fill': fill, '--t-ink': ink, '--t-2': show.team.secondary_color || fill } as React.CSSProperties}
      initial={{ opacity: 0 }}
      animate={{ opacity: leaving ? 0 : 1 }}
      exit={{ opacity: 0, transition: { duration: 0.25 } }}
      transition={{ duration: 0.2 }}
      role="dialog"
      aria-label={`${tag}: ${show.team.name} to ${show.slotMain}, ${show.slotSub}`}
      aria-live="polite"
    >
      <div className="ddt-rv-frame">
        <header className="ddr-strap ddt-rv-strap">
          <motion.span className="dd-plate dd-plate--hot ddr-breaking" {...wipe(0.28)}>
            <span className="dd-in">
              <i className="dd-dot dd-dot--live" />
              {phone ? 'Live' : 'Breaking'}
            </span>
          </motion.span>
          <motion.span className="dd-plate dd-plate--white ddr-strap-title" {...wipe(0.36)}>
            <span className="dd-in">{tag}</span>
          </motion.span>
          {!phone && (
            <span className="ddr-strap-label dd-label">
              Ball {show.number} of {show.total}
            </span>
          )}
          {show.mine && (
            <span className="dd-plate dd-plate--volt ddt-rv-mine">
              <span className="dd-in dd-display">Your team</span>
            </span>
          )}
          <span className="ddr-clock dd-mono" data-zero={count === 0 ? '' : undefined} aria-label="Draw clock">
            00:0{count}
          </span>
        </header>

        {/* the pot panel: sealed plates, then the destination in volt */}
        <section className="ddt-rv-pot">
          <div className="ddr-static" data-on={!opened ? '' : undefined} />
          <AnimatePresence>
            {!slotted && (
              <motion.div className="ddt-rv-balls" key="balls" exit={{ opacity: 0, transition: { duration: 0.12 } }} data-on={step === 'shake' ? '' : undefined}>
                <span className="dd-label ddt-rv-potlabel">{at('pick') ? 'Ball out' : 'In the pot'}</span>
                <div className="ddt-rv-grid" style={{ '--n': Math.ceil(Math.sqrt(balls)) } as React.CSSProperties}>
                  {Array.from({ length: balls }, (_, i) => {
                    const out = at('pick') && i === balls - 1;
                    return (
                      <i
                        key={i}
                        className="ddt-rv-ball"
                        data-out={out ? '' : undefined}
                        data-dim={at('pick') && !out ? '' : undefined}
                        style={{ '--d': `${-rand(i, 3) * 0.3}s`, '--r': `${(rand(i, 4) - 0.5) * 10}deg` } as React.CSSProperties}
                      >
                        <span>?</span>
                      </i>
                    );
                  })}
                </div>
                {at('pick') && (
                  <motion.div
                    className="ddt-rv-held"
                    initial={reduced ? { opacity: 0 } : { scale: 0.3, y: '30%', rotate: -10, opacity: 0 }}
                    animate={{ scale: 1, y: '0%', rotate: 0, opacity: 1 }}
                    transition={reduced ? fade : { duration: 0.36, ease: EASE_OVER }}
                  >
                    <span className="dd-plate dd-plate--volt">
                      <span className="dd-in dd-display">{count > 0 ? count : '?'}</span>
                    </span>
                  </motion.div>
                )}
              </motion.div>
            )}
          </AnimatePresence>
          {slotted && (
            <motion.div
              className="ddt-rv-dest"
              initial={reduced ? { opacity: 0 } : { clipPath: 'inset(0% 100% 0% 0%)' }}
              animate={reduced ? { opacity: 1 } : { clipPath: 'inset(0% 0% 0% 0%)' }}
              transition={reduced ? fade : { duration: 0.28, ease: EASE_SNAP }}
            >
              {show.kicker && (
                <motion.span className="dd-plate dd-plate--hot ddt-rv-kicker" {...wipe(0.12)}>
                  <span className="dd-in dd-label">{show.kicker}</span>
                </motion.span>
              )}
              <span className="dd-label ddt-rv-destlabel">{where.label || (show.kind === 'group' ? 'Group' : 'Tie')}</span>
              <motion.b
                className="dd-display ddt-rv-destbig"
                data-long={where.big.length > 3 ? '' : undefined}
                initial={reduced ? false : { scale: 1.5, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                transition={{ duration: 0.24, ease: EASE_SNAP, delay: reduced ? 0 : 0.08 }}
              >
                {where.big}
              </motion.b>
              <motion.span
                className="dd-plate dd-plate--white ddt-rv-spot"
                initial={reduced ? { opacity: 0 } : { x: '30%', scaleX: 1.3, opacity: 0 }}
                animate={{ x: '0%', scaleX: 1, opacity: 1 }}
                transition={reduced ? fade : { duration: 0.24, ease: EASE_SNAP, delay: 0.16 }}
              >
                <span className="dd-in dd-display">{show.slotSub}</span>
              </motion.span>
            </motion.div>
          )}
        </section>

        {/* the news panel: "ball incoming", then the team's colour */}
        <section className="ddt-rv-news" style={opened ? { color: ink } : undefined}>
          <motion.i
            className="ddt-rv-flood"
            initial={false}
            animate={reduced ? { opacity: opened ? 1 : 0 } : { x: opened ? '0%' : '105%' }}
            transition={reduced ? fade : { duration: 0.3, ease: EASE_SNAP }}
          />
          <AnimatePresence mode="wait" initial={false}>
            {!opened ? (
              <motion.div key="head" className="ddt-rv-head" exit={{ opacity: 0, transition: { duration: 0.08 } }}>
                <motion.span className="dd-label ddr-kicker" {...wipe(0.42)}>
                  Draw news
                </motion.span>
                <motion.span className="ddt-rv-headline dd-display" {...wipe(0.5)}>
                  Ball
                  <br />
                  incoming
                </motion.span>
              </motion.div>
            ) : (
              <motion.div key="team" className="ddt-rv-team">
                <motion.span className="dd-label ddr-kicker ddt-rv-teamkicker" {...wipe(0.08)}>
                  {show.sub ? `Drawn · ${show.sub}` : 'Drawn'}
                </motion.span>
                <motion.span className="ddt-rv-teamname dd-display" style={{ '--k': nameScale(show.team.name, 11) } as React.CSSProperties} {...wipe(0.16)}>
                  {show.team.name}
                </motion.span>
              </motion.div>
            )}
          </AnimatePresence>
        </section>

        <footer className="ddt-rv-foot">
          <div className="ddr-fee">
            <DrawStatus step={step} show={show} />
          </div>
          <NewsTicker text={ticker} tag={opened ? 'Confirmed' : 'Live'} reduced={reduced} />
        </footer>

        {!reduced && <Wipes key="in" />}
        {!reduced && step === 'open' && <div className="ddr-flash" key="flash-open" />}
        {!reduced && step === 'slot' && <div className="ddr-flash ddr-flash-volt" key="flash-slot" />}
      </div>

      {/* the crest on its own layer: it stays while the package clears, then flies to the board */}
      <motion.div ref={crestRef} className="ddt-rv-crest" initial={false} animate={crest.animate} transition={crest.transition}>
        <Shield team={show.team} keyline />
      </motion.div>

      <HitFlash fly={fly} on={step === 'land'} className="ddt-hit" />
    </motion.div>
  );
};

/** The pick's progress: pot, ball, team, slot; one per beat, ticked when done. */
const DrawStatus: React.FC<{ step: DrawStep; show: DrawShow }> = ({ step, show }) => {
  const stages: { label: string; from: DrawStep }[] = [
    { label: 'Pot', from: 'shake' },
    { label: 'Ball out', from: 'pick' },
    { label: 'Team', from: 'open' },
    { label: step === 'slot' || step === 'fly' || step === 'land' ? `${show.slotMain} · ${show.slotSub}` : show.kind === 'group' ? 'Position' : 'Tie', from: 'slot' },
  ];
  const order = ['shake', 'pick', 'open', 'slot', 'fly', 'land'];
  const idx = order.indexOf(step);
  return (
    <ol className="ddr-status ddt-rv-status" aria-hidden>
      {stages.map((s, i) => {
        const from = order.indexOf(s.from);
        const nextFrom = i + 1 < stages.length ? order.indexOf(stages[i + 1].from) : 99;
        const state = idx < from ? 'todo' : idx >= nextFrom ? 'done' : 'now';
        const last = i === stages.length - 1 && state !== 'todo';
        return (
          <li key={i} data-state={last ? 'final' : state} className="dd-plate">
            <span className="dd-in dd-display">
              {state === 'done' ? '✓ ' : ''}
              {s.label}
            </span>
          </li>
        );
      })}
    </ol>
  );
};
