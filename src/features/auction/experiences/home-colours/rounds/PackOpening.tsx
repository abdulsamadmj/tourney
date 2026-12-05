import React, { useEffect, useRef, useState } from 'react';
import confetti from 'canvas-confetti';
import { motion } from 'motion/react';
import type { PlayerPosition } from '@/types/database.types';
import type { PackOpeningProps } from '@/features/auction/rounds/contract';
import { packAtLeast, packPlan, PACK_STEPS, type PackStep } from '@/features/auction/rounds/timing';
import { setRoundsBusy } from '@/features/auction/rounds/busy';
import { POS_SHORT, POS_WORD } from '@/features/auction/rounds/shared';
import { EASE_SNAP, Roundel, nameK, splitName } from '../shared';
import { chase, scarfVars } from './bits';
import { playHomePack } from './sfx';
import './rounds.css';
import { stageClearTimeout, stageTimeout } from '../../../live/stageClock';

/**
 * Home Colours pack opening (~5.4 s, the shared packPlan beats), on the stage's three bands. The
 * hero band rises with the draw (drop); a drum roll chases a light across it (charge); the
 * position cuts in (position); the team's scarf unfurls across the band in 12 steps, crest and name
 * knitted in (flood); the player cuts in full-bleed with the crowd's roar (flip); a white band
 * chases in underneath, "player → team", with the goal horn and confetti from the corners (land).
 */
export const HomePackOpening: React.FC<PackOpeningProps> = ({ pick, player, team, variant, label, reducedMotion: reduced, sound, onDone }) => {
  const [step, setStep] = useState<PackStep>('drop');
  const [leaving, setLeaving] = useState(false);
  const doneRef = useRef(onDone);
  doneRef.current = onDone;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const key = `${pick.seq}@${pick.at}`;
  const phone = variant === 'phone';
  const vars = scarfVars(team);
  const pos = (player.position ?? 'ALL_ROUNDER') as PlayerPosition;
  const { first, last } = splitName(player.full_name);

  useEffect(() => {
    const plan = packPlan(reduced);
    setRoundsBusy(`hcr-po:${key}`, true);
    setStep('drop');
    setLeaving(false);
    const timers = PACK_STEPS.slice(1).map(s => stageTimeout(() => setStep(s), plan.at[s]));
    timers.push(stageTimeout(() => setLeaving(true), plan.end - 380));
    timers.push(
      stageTimeout(() => {
        setRoundsBusy(`hcr-po:${key}`, false);
        doneRef.current?.();
      }, plan.end)
    );
    return () => {
      timers.forEach(t => stageClearTimeout(t));
      setRoundsBusy(`hcr-po:${key}`, false);
    };
  }, [key, reduced]);

  useEffect(() => {
    playHomePack(step, key, { sound, vibrate: phone });
  }, [step, key, sound, phone]);

  const landed = packAtLeast(step, 'land');
  // Confetti from the top corners as the white band lands.
  useEffect(() => {
    if (!landed || reduced || !canvasRef.current) return;
    const fire = confetti.create(canvasRef.current, { resize: true, useWorker: false, disableForReducedMotion: true });
    const base = {
      particleCount: phone ? 50 : 90,
      spread: 62,
      startVelocity: phone ? 40 : 54,
      ticks: 240,
      gravity: 1.05,
      scalar: phone ? 0.9 : 1.15,
      colors: [vars.fill, vars.second, '#FFFFFF'],
      shapes: ['square' as const],
      flat: true,
    };
    void fire({ ...base, angle: -60, origin: { x: 0.03, y: -0.02 } });
    void fire({ ...base, angle: -120, origin: { x: 0.97, y: -0.02 } });
    return () => fire.reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [landed]);

  const charging = step === 'charge' && !reduced;
  const showPos = packAtLeast(step, 'position');
  const showTeam = packAtLeast(step, 'flood');
  const flipped = packAtLeast(step, 'flip');
  const cut = reduced ? { initial: { opacity: 0 }, animate: { opacity: 1 }, transition: { duration: 0.15 } } : { initial: { opacity: 0 }, animate: { opacity: 1 }, transition: { duration: 0 } };
  const scarf = chase(reduced, 360);
  const foot = chase(reduced, 240);

  return (
    <motion.div
      className="hcr hcr-show hcr-po"
      data-variant={variant}
      data-step={step}
      data-reduced={reduced ? '' : undefined}
      data-pack-opening=""
      style={vars.style}
      initial={{ opacity: 0 }}
      animate={{ opacity: leaving ? 0 : 1 }}
      transition={{ duration: leaving ? 0.36 : 0.15 }}
      role="dialog"
      aria-label={`Pack opened: ${player.full_name} to ${team.name}`}
      aria-live="polite"
    >
      <div className="hcr-po-upper">
        <header className="hcr-head">
          <span className="hcr-word">The draw</span>
          <span className="hcr-live">
            <i />
            Randomiser
          </span>
          {label && <span className="hcr-label hcr-head-right">{label}</span>}
        </header>

        {/* the player block: a mystery card, then the photo cut in full-bleed */}
        <div className="hcr-po-photo">
          {!flipped && (
            <div className="hcr-po-q" data-charge={charging ? '' : undefined}>
              <span>?</span>
            </div>
          )}
          {flipped && (
            <motion.div className="hcr-po-img" {...cut}>
              <motion.div className="hcr-po-img-move" initial={reduced ? false : { scale: 1.08 }} animate={{ scale: 1 }} transition={{ duration: 0.3, ease: EASE_SNAP }}>
                {player.photo_url ? <img src={player.photo_url} alt="" draggable={false} /> : <div className="hcr-photo-fallback">{(player.full_name || '?').charAt(0)}</div>}
              </motion.div>
              <div className="hcr-po-grade" />
              {!reduced && <i className="hcr-po-flash hcr-chase hcr-chase-out" style={{ '--chase-dur': '300ms', '--chase-delay': '0ms' } as React.CSSProperties} />}
            </motion.div>
          )}
          {phone && showPos && (
            <motion.span className="hcr-po-ptag" {...cut}>
              {POS_SHORT[pos]} <small>{POS_WORD[pos]}</small>
            </motion.span>
          )}
        </div>

        <div className="hcr-po-left">
          {showPos && (
            <motion.div className="hcr-po-pos" {...cut}>
              <span className="hcr-label">Position</span>
              <motion.span className="hcr-po-posbig" initial={reduced ? false : { scale: 1.16 }} animate={{ scale: 1 }} transition={{ duration: 0.22, ease: EASE_SNAP }}>
                {POS_SHORT[pos]}
              </motion.span>
              <span className="hcr-po-posword">{POS_WORD[pos]}</span>
            </motion.div>
          )}
          {flipped && (
            <div className="hcr-po-name">
              {first && (
                <motion.span className="hcr-po-first" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: reduced ? 0.15 : 0, delay: reduced ? 0 : 0.2 }}>
                  {first}
                </motion.span>
              )}
              <motion.span
                className="hcr-po-last"
                style={{ '--k': nameK(last, 8, 11) } as React.CSSProperties}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ duration: reduced ? 0.15 : 0, delay: reduced ? 0 : 0.3 }}
              >
                {last}
              </motion.span>
            </div>
          )}
        </div>
      </div>

      {/* hero band: the draw, then the team's scarf */}
      <motion.div
        className="hcr-po-hero"
        initial={reduced ? { opacity: 0 } : { scaleY: 0 }}
        animate={reduced ? { opacity: 1 } : { scaleY: 1 }}
        transition={reduced ? { duration: 0.15 } : { duration: 0.16, ease: EASE_SNAP, delay: 0.1 }}
      >
        <div className="hcr-po-draw">
          <svg viewBox="0 0 100 100" className="hcr-po-qroundel" aria-hidden>
            <circle cx="50" cy="50" r="50" fill="#FFFFFF" />
            <circle cx="50" cy="50" r="44" fill="#181716" />
            <text x="50" y="52" dominantBaseline="central" textAnchor="middle" fontFamily="var(--font-display)" fontWeight={900} fontSize={52} fill="#FFFFFF">
              ?
            </text>
          </svg>
          <span className="hcr-po-drawword">Random pick</span>
          <span className="hcr-label hcr-po-drawlabel">Free · {label ?? `Pack ${pick.seq}`}</span>
          {charging && <i className="hcr-po-roll" />}
        </div>
        {showTeam && (
          <div className={`hcr-scarf ${scarf.className}`} style={scarf.style}>
            <i className="hcr-fringe hcr-fringe-l" />
            <i className="hcr-fringe hcr-fringe-r" />
            <div className="hcr-scarf-body">
              <Roundel team={team} ring className="hcr-scarf-crest" />
              <span className="hcr-scarf-name" style={{ '--k': nameK(team.name, 13, 17) } as React.CSSProperties}>
                {team.name}
              </span>
              <span className="hcr-scarf-label">Joins</span>
            </div>
          </div>
        )}
      </motion.div>

      {/* foot band: "player → team" on white */}
      <div className="hcr-po-foot">
        <span className="hcr-label">Randomiser round</span>
        <span className="hcr-label">{label}</span>
        {landed && (
          <div className={`hcr-po-white ${foot.className}`} style={foot.style}>
            <Roundel team={team} ring className="hcr-po-white-crest" />
            <span className="hcr-po-white-text">
              <b>{player.full_name}</b>
              <span className="hcr-po-to">
                <span className="hcr-po-arrow">→</span> <b>{team.name}</b>
              </span>
            </span>
            <span className="hcr-po-white-free">Free</span>
          </div>
        )}
      </div>

      <canvas ref={canvasRef} className="hcr-confetti" aria-hidden />
    </motion.div>
  );
};

export default HomePackOpening;
