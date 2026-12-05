import React, { useEffect, useRef } from 'react';
import { AnimatePresence, animate, motion } from 'motion/react';
import type { PlayerPosition } from '@/types/database.types';
import type { PackOpeningProps } from '../../../rounds/contract';
import { packAtLeast, type PackStep } from '../../../rounds/timing';
import { POS_WORD } from '../../../rounds/shared';
import { EASE_OVER, EASE_SNAP, Shield, fillOf, inkOn, nameScale, posShort, splitName } from '../shared';
import { usePackClock } from './clock';
import { playPackStep, playPackTick, preloadDeadlineRounds } from './sfx';
import { NewsTicker, Wipes } from './parts';
import './rounds.css';

const WIPE_IN = 'inset(-10% 100% -10% 0%)';
const WIPE_ON = 'inset(-10% -4% -10% 0%)';

/**
 * Deadline Day pack opening: BREAKING transfer news (~5.4 s, rounds/timing packPlan).
 *   drop      three sheared wipes; the BREAKING strap, the deadline clock (00:03) and the ticker
 *   charge    the clock counts down 3, 2, 1 over a static-filled "incoming" panel
 *   position  00:00, the volt POSITION plate slams in ("sources: a goalkeeper")
 *   flood     the team's colour wipes over the right half: crest, name, "agree a deal"
 *   flip      DONE DEAL: the player's photo wipes in full bleed with the name plate under the chin
 *   land      HERE WE GO stamp slams across the seam (shake), the FREE TRANSFER fee bar, ticker confirms
 * Phone: the same beats stacked (photo on top), with vibration. Reduced motion: the beats as fades.
 */
export const DeadlinePackOpening: React.FC<PackOpeningProps> = ({ pick, player, team, variant, label, reducedMotion: reduced, sound, onDone }) => {
  const key = `${pick.seq}@${pick.at}`;
  const { step, count, leaving } = usePackClock(`dd:${key}`, reduced, onDone);
  const phone = variant === 'phone';
  const fill = fillOf(team);
  const ink = inkOn(fill);
  const pos = (player.position ?? 'ALL_ROUNDER') as PlayerPosition;
  const { first, last } = splitName(player.full_name);
  const shakeRef = useRef<HTMLDivElement>(null);
  const at = (s: PackStep) => packAtLeast(step, s);
  const flooded = at('flood');
  const flipped = at('flip');
  const landed = at('land');

  useEffect(preloadDeadlineRounds, []);
  useEffect(() => playPackStep(step, key, { sound, vibrate: phone }), [step, key, sound, phone]);
  useEffect(() => playPackTick(count, key, { sound, vibrate: phone }), [count, key, sound, phone]);
  useEffect(() => {
    const el = shakeRef.current;
    if (!el || reduced || (step !== 'land' && step !== 'flip')) return;
    const a = step === 'land' ? (phone ? 9 : 16) : phone ? 5 : 8;
    const c = animate(el, { x: [0, -a, a * 0.8, -a * 0.5, a * 0.25, 0], y: [0, a * 0.5, -a * 0.4, a * 0.2, 0, 0] }, { duration: 0.38, ease: 'easeOut' });
    return () => c.stop();
  }, [step, reduced, phone]);

  const fade = { duration: 0.25 };
  const wipe = (delay = 0) =>
    reduced
      ? { initial: { opacity: 0 }, animate: { opacity: 1 }, transition: fade }
      : { initial: { clipPath: WIPE_IN }, animate: { clipPath: WIPE_ON }, transition: { duration: 0.26, ease: EASE_SNAP, delay } };

  const tickerText = landed
    ? `Confirmed · ${player.full_name} (${posShort(pos)}) joins ${team.name} on a free · Randomiser round · ${label ?? `Pack ${pick.seq}`}`
    : `Randomiser round · ${label ?? `Pack ${pick.seq}`} · ${team.name} on the clock · deal incoming · stay with us`;

  return (
    <motion.div
      className="ddr-show ddr-po"
      data-variant={variant}
      data-step={step}
      data-reduced={reduced ? '' : undefined}
      data-pack-opening=""
      style={{ '--t-fill': fill, '--t-ink': ink, '--t-2': team.secondary_color || fill } as React.CSSProperties}
      initial={{ opacity: 0 }}
      animate={{ opacity: leaving ? 0 : 1 }}
      transition={{ duration: leaving ? 0.36 : 0.18 }}
      role="dialog"
      aria-label={`Pack opened: ${player.full_name} to ${team.name}`}
      aria-live="polite"
    >
      <div className="ddr-shake" ref={shakeRef}>
        <header className="ddr-strap">
          <motion.span className="dd-plate dd-plate--hot ddr-breaking" {...wipe(0.28)}>
            <span className="dd-in">
              <i className="dd-dot dd-dot--live" />
              Breaking
            </span>
          </motion.span>
          <motion.span className="dd-plate dd-plate--white ddr-strap-title" {...wipe(0.36)}>
            <span className="dd-in">Randomiser round</span>
          </motion.span>
          {label && !phone && <span className="ddr-strap-label dd-label">{label}</span>}
          <span className="ddr-clock dd-mono" data-zero={count === 0 ? '' : undefined} aria-label="Deadline clock">
            00:0{count}
          </span>
        </header>

        <div className="ddr-po-main">
          {/* left: the incoming panel, then the player full bleed */}
          <section className="ddr-po-photo">
            <div className="ddr-static" data-on={!flipped ? '' : undefined} />
            <AnimatePresence>
              {!flipped && (
                <motion.div className="ddr-po-wait" key="wait" exit={{ opacity: 0, transition: { duration: 0.1 } }}>
                  <span className="dd-label">{at('position') ? 'Deal agreed' : 'Incoming signing'}</span>
                  <motion.b key={count} className="ddr-po-count dd-display" initial={reduced ? false : { scale: 1.5, opacity: 0.2 }} animate={{ scale: 1, opacity: 1 }} transition={{ duration: 0.22, ease: EASE_SNAP }}>
                    {count > 0 ? count : '?'}
                  </motion.b>
                  <span className="dd-label ddr-po-pack">Pack {pick.seq}</span>
                </motion.div>
              )}
            </AnimatePresence>
            {flipped && (
              <motion.div
                className="ddr-po-img"
                initial={reduced ? { opacity: 0 } : { clipPath: 'inset(0% 100% 0% 0%)' }}
                animate={reduced ? { opacity: 1 } : { clipPath: 'inset(0% 0% 0% 0%)' }}
                transition={reduced ? fade : { duration: 0.32, ease: EASE_SNAP }}
              >
                {player.photo_url ? (
                  <motion.img
                    src={player.photo_url}
                    alt=""
                    draggable={false}
                    initial={reduced ? false : { scale: 1.18 }}
                    animate={{ scale: 1 }}
                    transition={{ duration: 1.1, ease: EASE_SNAP }}
                  />
                ) : (
                  <div className="dd-photo-fallback dd-display">{(player.full_name || '?').charAt(0)}</div>
                )}
                <span className="ddr-po-wash" />
              </motion.div>
            )}
            {flipped && (
              <motion.div className="ddr-po-name" {...wipe(0.18)}>
                {(player.nickname || first) && <span className="ddr-po-first dd-display">{player.nickname ? `“${player.nickname}”` : first}</span>}
                <span className="ddr-po-last dd-display" style={{ ['--k' as string]: nameScale(last, 9) }}>
                  {last}
                </span>
              </motion.div>
            )}
          </section>

          {/* right: headline, position, then the team flood */}
          <section className="ddr-po-info" style={flooded ? { color: ink } : undefined}>
            <motion.i
              className="ddr-po-flood"
              initial={false}
              animate={reduced ? { opacity: flooded ? 1 : 0 } : { x: flooded ? '0%' : '105%' }}
              transition={reduced ? fade : { duration: 0.3, ease: EASE_SNAP }}
            />
            <div className="ddr-po-info-in">
              <AnimatePresence mode="wait" initial={false}>
                {!flooded ? (
                  <motion.div key="head" className="ddr-po-head" exit={{ opacity: 0, transition: { duration: 0.08 } }}>
                    <motion.span className="dd-label ddr-kicker" {...wipe(0.42)}>
                      Transfer news
                    </motion.span>
                    <motion.span className="ddr-po-headline dd-display" {...wipe(0.5)}>
                      Deal
                      <br />
                      incoming
                    </motion.span>
                  </motion.div>
                ) : (
                  <motion.div key="team" className="ddr-po-team">
                    <motion.span className="dd-label ddr-kicker" {...wipe(0.1)}>
                      {flipped ? 'Signs for' : 'Agree a deal'}
                    </motion.span>
                    <div className="ddr-po-team-row">
                      <motion.div
                        className="ddr-po-crest"
                        initial={reduced ? { opacity: 0 } : { scale: 0.6, opacity: 0 }}
                        animate={{ scale: 1, opacity: 1 }}
                        transition={reduced ? fade : { duration: 0.36, ease: EASE_OVER, delay: 0.12 }}
                      >
                        <Shield team={team} keyline />
                      </motion.div>
                      <motion.span className="ddr-po-teamname dd-display" style={{ ['--k' as string]: nameScale(team.name, 12) }} {...wipe(0.2)}>
                        {team.name}
                      </motion.span>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
              <AnimatePresence>
                {at('position') && (
                  <motion.div
                    className="ddr-po-pos"
                    initial={reduced ? { opacity: 0 } : { x: phone ? '-30%' : '40%', scaleX: 1.3, opacity: 0 }}
                    animate={{ x: '0%', scaleX: 1, opacity: 1 }}
                    transition={reduced ? fade : { duration: 0.24, ease: EASE_SNAP }}
                  >
                    <span className="dd-plate dd-plate--volt">
                      <span className="dd-in dd-display">{posShort(pos)}</span>
                    </span>
                    <span className="ddr-po-posword dd-display">{POS_WORD[pos]}</span>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </section>
        </div>

        <footer className="ddr-po-foot">
          <div className="ddr-fee">
            {!landed && <DealStatus step={step} />}
            {landed && (
              <>
                <motion.span className="dd-plate dd-plate--volt ddr-fee-main" {...wipe(0.12)}>
                  <span className="dd-in">
                    <span className="dd-label">Fee</span>
                    <b className="dd-display">Free transfer</b>
                  </span>
                </motion.span>
                {!phone && (
                  <motion.span className="dd-plate dd-plate--white ddr-fee-side" {...wipe(0.2)}>
                    <span className="dd-in dd-label">Randomiser pick #{pick.seq}</span>
                  </motion.span>
                )}
              </>
            )}
          </div>
          <NewsTicker text={tickerText} tag={landed ? 'Confirmed' : 'Live'} reduced={reduced} />
        </footer>
      </div>

      <AnimatePresence>
        {landed && (
          <motion.div
            key="hwg"
            className="ddr-hwg"
            initial={reduced ? { opacity: 0, rotate: -7 } : { scale: 2.6, rotate: -16, opacity: 0 }}
            animate={{ scale: 1, rotate: -7, opacity: 1 }}
            transition={reduced ? fade : { duration: 0.28, ease: [0.55, 0, 0.9, 0.5] }}
          >
            <span className="dd-plate dd-plate--volt">
              <span className="dd-in dd-display">Here we go!</span>
            </span>
          </motion.div>
        )}
      </AnimatePresence>

      {!reduced && <Wipes key="in" />}
      {!reduced && flipped && <div className="ddr-flash" key="flash-flip" />}
      {!reduced && landed && <div className="ddr-flash ddr-flash-volt" key="flash-land" />}
    </motion.div>
  );
};

const STAGES: { label: string; from: PackStep }[] = [
  { label: 'Talks', from: 'charge' },
  { label: 'Terms', from: 'position' },
  { label: 'Medical', from: 'flood' },
  { label: 'Signed', from: 'flip' },
];

/** The deal's progress (talks, terms, medical, signed), one stage per beat. */
const DealStatus: React.FC<{ step: PackStep }> = ({ step }) => (
  <ol className="ddr-status" aria-hidden>
    {STAGES.map((s, i) => {
      const next = STAGES[i + 1];
      const state = !packAtLeast(step, s.from) ? 'todo' : next && packAtLeast(step, next.from) ? 'done' : 'now';
      return (
        <li key={s.label} data-state={state} className="dd-plate">
          <span className="dd-in dd-display">
            {state === 'done' ? '✓ ' : ''}
            {s.label}
          </span>
        </li>
      );
    })}
  </ol>
);

export default DeadlinePackOpening;
