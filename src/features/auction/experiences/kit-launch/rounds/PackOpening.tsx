import React, { useEffect } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import type { PackOpeningProps } from '@/features/auction/rounds/contract';
import { packAtLeast, packPlan } from '@/features/auction/rounds/timing';
import { rand } from '@/features/auction/rounds/shared';
import { Crest, EASE, EASE_IN, OPEN, PUNCH, SHUT, fillOf, inkOn, pad2, posLabel, splitName } from '../shared';
import { Hanger, Shirt } from './Shirt';
import { packNumber } from './numbers';
import { usePackClock, usePreloadPhotos } from './clock';
import { playKitPack, preloadKitRoundSamples } from './sfx';
import './rounds.css';

/**
 * Kit Launch pack opening: a kit drop in the studio. The ink shutter opens on an unbranded sample
 * shirt that drops onto its hanger; the studio lights go down and the spots click on; the swing
 * tag reads the position; the shirt is dyed in the club's colours from the hem up and the crest
 * is stamped on the chest (the club's name punches in); the flashbulbs pop as the shirt turns to
 * its back, printed with the surname and number, and the photo block opens on the player; the
 * white block cuts in: "Signed for TEAM". Same beats and length as the shared pack.
 */
export const KitPackOpening: React.FC<PackOpeningProps> = ({ pick, player, team, variant, label, reducedMotion: reduced, sound, onDone }) => {
  const key = `${pick.seq}@${pick.at}`;
  const { step, leaving } = usePackClock(key, reduced, onDone);
  const phone = variant === 'phone';
  const fill = fillOf(team);
  const ink = inkOn(fill);
  const { first, last } = splitName(player.full_name);
  const number = packNumber(player.player_number, player.position);
  const plan = packPlan(reduced);

  useEffect(() => preloadKitRoundSamples(), []);
  usePreloadPhotos([player.photo_url]);
  useEffect(() => {
    playKitPack(step, key, { sound, vibrate: phone, riserS: (plan.at.flip - plan.at.position) / 1000 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, key, sound, phone]);

  const lightsDown = packAtLeast(step, 'charge');
  const showTag = packAtLeast(step, 'position');
  const dyed = packAtLeast(step, 'flood');
  const turned = packAtLeast(step, 'flip');
  const landed = packAtLeast(step, 'land');
  const fade = { duration: 0.3 };
  const punch = (delay = 0) => (reduced ? { initial: { opacity: 0 }, animate: { opacity: 1 }, transition: { ...fade, delay } } : { initial: { opacity: 0, scale: PUNCH }, animate: { opacity: 1, scale: 1 }, transition: { duration: 0.12, ease: EASE, delay } });

  return (
    <motion.div
      className="klr-show klr-po"
      style={{ '--klr-team': fill, '--klr-team-ink': ink } as React.CSSProperties}
      data-variant={variant}
      data-step={step}
      data-lights={lightsDown ? 'down' : undefined}
      data-reduced={reduced ? '' : undefined}
      data-pack-opening=""
      initial={{ opacity: 0 }}
      animate={{ opacity: leaving ? 0 : 1 }}
      transition={{ duration: leaving ? 0.36 : 0.15 }}
      role="dialog"
      aria-label={`Kit drop: ${player.full_name} signed for ${team.name}`}
      aria-live="polite"
    >
      {/* the set */}
      <div className="klr-po-set">
        <div className="klr-cyc" />
        <div className="klr-dim" />
        <div className="klr-spot klr-spot-a" />
        <div className="klr-spot klr-spot-b" />
        <div className="klr-floor-shadow" />

        <header className="klr-po-head">
          <span className="klr-chipblock">Randomiser</span>
          <span className="klr-label">{label ?? `Pack ${pick.seq}`}</span>
        </header>

        {/* the shirt on its hanger */}
        <motion.div
          className="klr-po-rig"
          initial={reduced ? { opacity: 0 } : { y: '-75vh', rotate: 0 }}
          animate={reduced ? { opacity: 1 } : { y: 0, rotate: [0, 0, 4, -2.5, 1.2, 0] }}
          transition={reduced ? fade : { y: { type: 'spring', stiffness: 240, damping: 22 }, rotate: { duration: 1.8, times: [0, 0.18, 0.36, 0.55, 0.75, 1] } }}
        >
          <Hanger className="klr-po-hanger" />
          <div className="klr-po-shirtwrap">
            <motion.div
              className="klr-po-turn"
              initial={false}
              animate={reduced ? {} : { rotateY: turned ? 180 : 0, scale: turned ? [1, 1.06, 1] : 1 }}
              transition={{ duration: 0.55, ease: [0.3, 1.3, 0.4, 1] }}
            >
              <div className="klr-po-face klr-po-front" style={reduced && turned ? { opacity: 0 } : undefined}>
                <Shirt team={null} face="front" className="klr-po-svg" />
                <div className="klr-po-dye" style={{ clipPath: dyed ? OPEN : 'inset(100% 0% 0% 0%)', transition: reduced ? 'clip-path 0.3s' : 'clip-path 0.45s cubic-bezier(.2,.8,.2,1)' }}>
                  <Shirt team={team} face="front" className="klr-po-svg" />
                </div>
              </div>
              <div className="klr-po-face klr-po-back" data-flat={reduced ? '' : undefined} style={reduced ? { opacity: turned ? 1 : 0, transition: 'opacity 0.3s' } : undefined}>
                <Shirt team={team} face="back" name={last} number={number} className="klr-po-svg" />
              </div>
            </motion.div>

            {/* swing tag: the position */}
            <AnimatePresence>
              {showTag && (
                <motion.div
                  className="klr-po-tag"
                  initial={reduced ? { opacity: 0 } : { y: '-40%', rotate: -40, opacity: 0 }}
                  animate={reduced ? { opacity: 1 } : { y: '0%', rotate: [-40, 14, -8, 4, 0], opacity: 1 }}
                  transition={reduced ? fade : { duration: 0.9, ease: 'easeOut' }}
                >
                  <i className="klr-po-tag-string" />
                  <div className="klr-po-tag-card">
                    <span className="klr-label">Position</span>
                    <b>{posLabel(player.position ?? 'ALL_ROUNDER')}</b>
                    <span className="klr-po-tag-num">No. {pad2(number)}</span>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </motion.div>

        {/* the white block: the club when the kit is dyed, "Signed for" when it lands */}
        <AnimatePresence>
          {dyed && (
            <motion.div
              className="klr-po-block"
              initial={reduced ? { opacity: 0 } : { clipPath: SHUT }}
              animate={{ clipPath: OPEN, opacity: 1 }}
              transition={reduced ? fade : { duration: 0.16, ease: EASE }}
            >
              <motion.span className="klr-po-block-crest" {...punch()}>
                <Crest team={team} className="klr-po-block-crestbox" />
              </motion.span>
              <span className="klr-po-block-label">{landed ? 'Signed for · free' : 'The kit of'}</span>
              <motion.span className="klr-po-block-team" {...punch(0.05)} style={{ originX: 0, ['--chars' as string]: Math.max(8, team.name.length) } as React.CSSProperties}>
                {team.name}
              </motion.span>
              <AnimatePresence>
                {landed && (
                  <motion.span className="klr-po-block-pack" {...punch()} style={{ originX: 1, originY: 1 }}>
                    <small>Pack</small>
                    {pad2(pick.seq)}
                  </motion.span>
                )}
              </AnimatePresence>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* the photo block: ink until the flash, then the player */}
      <div className="klr-po-photo">
        <div className="klr-po-photo-ink">
          <span className="klr-po-q">?</span>
          <span className="klr-label klr-po-photo-label">{posLabel(player.position ?? 'ALL_ROUNDER') && showTag ? posLabel(player.position ?? 'ALL_ROUNDER') : 'Next signing'}</span>
        </div>
        <motion.div
          className="klr-po-photo-img"
          initial={false}
          animate={{ clipPath: turned ? OPEN : SHUT, opacity: reduced ? (turned ? 1 : 0) : 1 }}
          transition={reduced ? fade : { duration: 0.2, ease: turned ? EASE : EASE_IN, delay: turned ? 0.12 : 0 }}
        >
          {player.photo_url ? <img src={player.photo_url} alt={player.full_name} draggable={false} /> : <div className="kl-photo-none">{(player.full_name || '?').charAt(0)}</div>}
          <div className="klr-po-photo-grade" />
          <div className="klr-po-photo-name">
            {(player.nickname || first) && <span>{player.nickname ? `“${player.nickname}”` : first}</span>}
            <b style={{ ['--chars' as string]: Math.max(5, last.length) } as React.CSSProperties}>{last}</b>
          </div>
        </motion.div>
      </div>

      {!reduced && turned && <Flashbulbs key="bulbs" phone={phone} />}
    </motion.div>
  );
};

/** Photographers' flashbulbs around the set: a full white pop and a few bursts. */
const Flashbulbs: React.FC<{ phone: boolean }> = ({ phone }) => (
  <div className="klr-bulbs" aria-hidden>
    <i className="klr-bulb-full" />
    {Array.from({ length: phone ? 3 : 5 }, (_, i) => (
      <i
        key={i}
        className="klr-bulb"
        style={
          {
            left: `${(phone ? 15 : 42) + rand(i, 51) * (phone ? 70 : 54)}%`,
            top: `${10 + rand(i, 52) * 70}%`,
            animationDelay: `${i * 70 + Math.round(rand(i, 53) * 60)}ms`,
          } as React.CSSProperties
        }
      />
    ))}
  </div>
);

export default KitPackOpening;
