import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import type { PlayerPosition } from '@/types/database.types';
import { monogram } from '../live/teamIdentity';
import { PlayerPhoto } from '../console/PlayerPhoto';
import type { PackOpeningProps } from './contract';
import { packAtLeast, packPlan, PACK_STEPS, type PackStep } from './timing';
import { playPackStep } from './sfx';
import { setRoundsBusy } from './busy';
import { POS_SHORT, POS_WORD, ShowCrest, paintOf, rand, splitName, useShowInk } from './shared';
import './rounds.css';
import { stageClearTimeout, stageTimeout } from '../live/stageClock';

const SPARKS = 30;

/**
 * One randomiser pick, PES pack style (~5.4 s): the glowing pack drops and charges (rays, sparks,
 * shake), the position badge slams in, the team's colours flood the stage with its crest, the card
 * flips to the player's photo and name in a burst of light, and "→ TEAM" lands. Big screen
 * (`stage`) or a captain's phone (`phone`, with vibration). Reduced motion: the same beats as fades.
 * Calls onDone when it has played.
 */
export const PackOpening: React.FC<PackOpeningProps> = ({ pick, player, team, variant, label, reducedMotion, sound, onDone }) => {
  const reduced = reducedMotion;
  const [step, setStep] = useState<PackStep>('drop');
  const [leaving, setLeaving] = useState(false);
  const doneRef = useRef(onDone);
  doneRef.current = onDone;
  const key = `${pick.seq}@${pick.at}`;
  const { dark, light } = useShowInk();
  const paint = paintOf(team, dark);
  const pos = (player.position ?? 'ALL_ROUNDER') as PlayerPosition;
  const { first, last } = splitName(player.full_name);

  // Clock: one timer per beat, then fade out and onDone.
  useEffect(() => {
    const plan = packPlan(reduced);
    setRoundsBusy(`po:${key}`, true);
    setStep('drop');
    setLeaving(false);
    const timers = PACK_STEPS.slice(1).map(s => stageTimeout(() => setStep(s), plan.at[s]));
    timers.push(stageTimeout(() => setLeaving(true), plan.end - 380));
    timers.push(
      stageTimeout(() => {
        setRoundsBusy(`po:${key}`, false);
        doneRef.current?.();
      }, plan.end)
    );
    return () => {
      timers.forEach(t => stageClearTimeout(t));
      setRoundsBusy(`po:${key}`, false);
    };
  }, [key, reduced]);

  useEffect(() => {
    playPackStep(step, key, { sound, vibrate: variant === 'phone' });
  }, [step, key, sound, variant]);

  const showTeam = packAtLeast(step, 'flood');
  const flipped = packAtLeast(step, 'flip');
  const style = {
    '--rd-dark': dark,
    '--rd-light': light,
    '--rd-team': paint.fill,
    '--rd-team-2': paint.second,
    '--rd-team-ink': paint.ink,
    ...(showTeam ? { '--rd-glow': paint.second } : {}),
  } as React.CSSProperties;

  return (
    <motion.div
      className="rd-show po-root"
      style={style}
      data-variant={variant}
      data-step={step}
      data-reduced={reduced ? '' : undefined}
      data-pack-opening=""
      initial={{ opacity: 0 }}
      animate={{ opacity: leaving ? 0 : 1 }}
      transition={{ duration: leaving ? 0.36 : reduced ? 0.25 : 0.3 }}
      role="dialog"
      aria-label={`Pack opened: ${player.full_name} to ${team.name}`}
      aria-live="polite"
    >
      <div className="rd-layer rd-vignette" />
      <motion.div className="rd-layer po-flood" initial={false} animate={{ opacity: showTeam ? 1 : 0 }} transition={{ duration: showTeam ? (reduced ? 0.3 : 0.5) : 0.2 }} />
      <div className="rd-layer po-rays" />
      {!reduced && <div className="rd-layer po-beams" />}

      <header className="po-head">
        <span className="rd-tag rd-display">Randomiser</span>
        {label && <span className="po-label rd-display">{label}</span>}
      </header>

      <div className="po-stage">
        {/* position: the first clue */}
        <div className="po-pos">
          <AnimatePresence>
            {packAtLeast(step, 'position') && (
              <motion.div
                initial={reduced ? { opacity: 0 } : { opacity: 0, x: variant === 'phone' ? 0 : -80, y: variant === 'phone' ? -30 : 0, scale: 1.6 }}
                animate={{ opacity: 1, x: 0, y: 0, scale: 1 }}
                transition={reduced ? { duration: 0.3 } : { type: 'spring', stiffness: 460, damping: 20 }}
                className="po-pos-inner"
              >
                <div className="rd-label po-cap">Position</div>
                <div className="po-pos-badge rd-display">{POS_SHORT[pos]}</div>
                <div className="po-pos-word rd-display">{POS_WORD[pos]}</div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* the pack / card */}
        <div className="po-cardslot">
          {!reduced && <div className="po-ring" data-on={packAtLeast(step, 'charge') && !flipped ? '' : undefined} />}
          {!reduced && flipped && <div className="po-shock" key="shock" />}
          {!reduced && <Sparks mode={flipped ? 'out' : packAtLeast(step, 'charge') ? 'in' : null} burstKey={flipped ? 'flip' : 'charge'} />}
          {!reduced && flipped && <Confetti />}
          <motion.div
            className="po-drop"
            initial={reduced ? { opacity: 0 } : { y: '-80vh', rotate: -16, scale: 0.7, opacity: 0 }}
            animate={reduced ? { opacity: 1 } : { y: 0, rotate: 0, scale: 1, opacity: 1 }}
            transition={reduced ? { duration: 0.3 } : { type: 'spring', stiffness: 320, damping: 19, mass: 1 }}
          >
            <div className="po-glowwrap">
              {reduced ? (
                <>
                  <motion.div className="po-flip" animate={{ opacity: flipped ? 0 : 1 }} transition={{ duration: 0.35 }}>
                    <CardBack />
                  </motion.div>
                  <motion.div className="po-flip" initial={{ opacity: 0 }} animate={{ opacity: flipped ? 1 : 0 }} transition={{ duration: 0.35 }}>
                    <CardFront player={player} pos={pos} first={first} last={last} teamName={team.name} />
                  </motion.div>
                </>
              ) : (
                <motion.div
                  className="po-flip"
                  initial={false}
                  animate={{ rotateY: flipped ? 180 : 0, scale: flipped ? [1, 1.16, 1] : 1 }}
                  transition={{ duration: 0.8, ease: [0.3, 1.4, 0.4, 1] }}
                >
                  <CardBack />
                  <CardFront player={player} pos={pos} first={first} last={last} teamName={team.name} />
                </motion.div>
              )}
            </div>
          </motion.div>
        </div>

        {/* destination team */}
        <div className="po-team">
          <AnimatePresence>
            {showTeam && (
              <motion.div
                initial={reduced ? { opacity: 0 } : { opacity: 0, x: variant === 'phone' ? 0 : 80, y: variant === 'phone' ? 30 : 0, scale: 0.85 }}
                animate={{ opacity: 1, x: 0, y: 0, scale: 1 }}
                transition={reduced ? { duration: 0.3 } : { type: 'spring', stiffness: 380, damping: 22 }}
                className="po-team-inner"
              >
                <div className="rd-label po-cap">Joins</div>
                <ShowCrest team={team} paint={paint} className="po-team-crest rd-display" monogram={monogram(team.name)} />
                <div className="po-team-name rd-display">{team.name}</div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>

      <AnimatePresence>
        {packAtLeast(step, 'land') && (
          <motion.div
            className="po-banner rd-display"
            initial={reduced ? { opacity: 0 } : { opacity: 0, y: 60, scaleX: 1.5 }}
            animate={{ opacity: 1, y: 0, scaleX: 1 }}
            transition={reduced ? { duration: 0.25 } : { type: 'spring', stiffness: 520, damping: 28 }}
          >
            <span className="po-arrow">→</span>
            <span className="po-banner-name">{team.name}</span>
          </motion.div>
        )}
      </AnimatePresence>

      {!reduced && flipped && <div className="rd-flash" key="flash" />}
    </motion.div>
  );
};

const CardBack: React.FC = () => (
  <div className="po-face po-back">
    <span className="po-back-mark rd-display">?</span>
    <span className="po-back-word rd-label">Randomiser</span>
  </div>
);

const CardFront: React.FC<{ player: PackOpeningProps['player']; pos: PlayerPosition; first: string; last: string; teamName: string }> = ({
  player,
  pos,
  first,
  last,
  teamName,
}) => (
  <div className="po-face po-front">
    <PlayerPhoto player={player} className="po-front-photo" />
    <span className="po-front-pos rd-display">{POS_SHORT[pos]}</span>
    <div className="po-front-name">
      {(player.nickname || first) && <div className="po-front-first rd-display">{player.nickname ? `“${player.nickname}”` : first}</div>}
      <div className="po-front-last rd-display">{last}</div>
    </div>
    <div className="po-front-team rd-label">{teamName}</div>
  </div>
);

const Sparks: React.FC<{ mode: 'in' | 'out' | null; burstKey: string }> = ({ mode, burstKey }) => {
  if (!mode) return null;
  return (
    <div className="rd-sparks" data-mode={mode} key={burstKey} aria-hidden>
      {Array.from({ length: SPARKS }, (_, i) => {
        const r1 = rand(i, mode === 'in' ? 1 : 2);
        const r2 = rand(i, 3);
        const style = {
          '--a': `${(i / SPARKS) * 360 + r1 * 12}deg`,
          '--r': mode === 'in' ? `${26 + r2 * 22}vmin` : `${34 + r2 * 46}vmin`,
          '--s': `${4 + Math.round(r1 * 8)}px`,
          '--d': mode === 'in' ? `${0.6 + r2 * 0.5}s` : `${0.8 + r2 * 0.8}s`,
          '--delay': mode === 'in' ? `${r1 * 0.7}s` : `${r2 * 0.08}s`,
          '--c': i % 3 === 0 ? '#ffffff' : undefined,
        } as React.CSSProperties;
        return <i className="rd-spark" key={i} style={style} />;
      })}
    </div>
  );
};

/** Paper burst in the team's colours after the flip. */
const Confetti: React.FC = () => (
  <div className="po-confetti" aria-hidden>
    {Array.from({ length: 36 }, (_, i) => {
      const style = {
        '--a': `${rand(i, 7) * 360}deg`,
        '--r': `${30 + rand(i, 8) * 40}vmin`,
        '--spin': `${(rand(i, 9) - 0.5) * 1440}deg`,
        '--d': `${1.1 + rand(i, 10) * 0.9}s`,
        '--c': i % 3 === 0 ? 'var(--rd-team-2)' : i % 3 === 1 ? 'var(--rd-team)' : '#ffffff',
      } as React.CSSProperties;
      return <i key={i} style={style} />;
    })}
  </div>
);

export default PackOpening;
