import React, { useEffect } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import type { PlayerPosition } from '@/types/database.types';
import type { PackOpeningProps } from '../../../rounds/contract';
import { packAtLeast, type PackStep } from '../../../rounds/timing';
import { POS_WORD } from '../../../rounds/shared';
import { Crest, EASE, Fit, HalftonePhoto, InkStamp, fillOf, inkOn } from '../shared';
import { usePackClock } from './clock';
import { STAMP_LEAD, playPackStep, preloadPressRounds } from './sfx';
import { Greek, Print, Roller, SLAM } from './parts';
import './rounds.css';

/**
 * Matchday Press pack opening: STOP PRESS, a late edition printed while you watch (~5.4 s,
 * rounds/timing packPlan).
 *   drop      the late edition slides up: masthead, dateline, an empty picture box
 *   charge    the press roller runs down the sheet printing the columns; STOP PRESS is stamped
 *   position  the kicker and the position print ("Sources confirm: a GOALKEEPER")
 *   flood     the club's colour band prints across the story (riso spot ink), crest sticker
 *   flip      the roller runs again: the halftone photo and the "SURNAME SIGNS" headline print
 *   land      SIGNED is rubber-stamped over the photo (paper flash, nudge), the standfirst prints
 * Phone: the same page, stacked. Reduced motion: no roller, the beats as fades.
 */
export const PressPackOpening: React.FC<PackOpeningProps> = ({ pick, player, team, variant, label, reducedMotion: reduced, sound, onDone }) => {
  const key = `${pick.seq}@${pick.at}`;
  const { step, leaving, plan } = usePackClock(`mp:${key}`, reduced, onDone);
  const phone = variant === 'phone';
  const at = (s: PackStep) => packAtLeast(step, s);
  const pos = (player.position ?? 'ALL_ROUNDER') as PlayerPosition;
  const words = player.full_name.trim().split(/\s+/);
  const last = words.length > 1 ? words.slice(1).join(' ') : player.full_name;
  const fill = fillOf(team);
  const ink = inkOn(team);
  const chargeMs = plan.at.position - plan.at.charge;
  const flipMs = Math.min(600, plan.at.land - plan.at.flip - 150);

  useEffect(preloadPressRounds, []);
  useEffect(() => playPackStep(step, key, { sound, vibrate: phone }), [step, key, sound, phone]);

  return (
    <motion.div
      className="mpr-show mpr-po"
      data-variant={variant}
      data-step={step}
      data-reduced={reduced ? '' : undefined}
      data-pack-opening=""
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.15 }}
      role="dialog"
      aria-label={`Pack opened: ${player.full_name} to ${team.name}`}
      aria-live="polite"
    >
      <motion.div
        className="mpr-page"
        initial={reduced ? { opacity: 0 } : { y: '105%', rotate: 1.2 }}
        animate={reduced ? { opacity: leaving ? 0 : 1 } : leaving ? { y: '-108%', rotate: -1 } : { y: '0%', rotate: 0 }}
        transition={reduced ? { duration: 0.25 } : leaving ? { duration: 0.4, ease: SLAM } : { duration: 0.42, ease: EASE }}
      >
        <motion.div
          className="mpr-page-in"
          animate={!reduced && step === 'land' ? { x: [0, 0, 5, -3, 0] } : { x: 0 }}
          transition={{ duration: 0.3, times: [0, STAMP_LEAD / 0.3, 0.6, 0.8, 1] }}
        >
          <header className="mpr-mast">
            <div className="mpr-mast-top mp-mono">
              <span>Late edition</span>
              <span>No. {pick.seq}</span>
              <span>Price: free</span>
            </div>
            <div className="mpr-mast-title">
              <Fit className="mpr-wordmark">The Matchday Press</Fit>
              <div className="mpr-ear">
                <span className="mp-mono">Randomiser special</span>
                <span className="mp2-serif">printed while you watch</span>
                <AnimatePresence>
                  {at('charge') && !(phone && at('flip')) && (
                    <motion.div
                      className="mpr-stoppress"
                      initial={reduced ? { opacity: 0 } : { scale: 1.35, opacity: 0 }}
                      animate={{ scale: 1, opacity: 1 }}
                      exit={{ opacity: 0, transition: { duration: 0.05 } }}
                      transition={reduced ? { duration: 0.2 } : { delay: 0.72 - 0.07, duration: 0.07, ease: SLAM, opacity: { delay: 0.65, duration: 0.01 } }}
                    >
                      <InkStamp text="STOP PRESS" color="var(--mp-verm)" plate="var(--surface)" seed={pick.seq} />
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            </div>
            <div className="mpr-mast-date mp-mono">
              <span>Randomiser round</span>
              {label && <span>{label}</span>}
              <span className="mpr-mast-team">{team.name} to pick</span>
            </div>
          </header>

          <div className="mpr-po-body">
            {/* the picture */}
            <figure className="mpr-po-fig">
              <div className="mpr-po-photo">
                {!at('flip') ? (
                  <Print on={at('charge')} reduced={reduced} delay={0.1} className="mpr-po-slot">
                    <span className="mp-mono">Picture to come</span>
                    <b>?</b>
                  </Print>
                ) : (
                  <Print on reduced={reduced} roll={flipMs} className="mpr-po-ht">
                    <HalftonePhoto player={player} pitch={phone ? 4 : 6} />
                  </Print>
                )}
                <AnimatePresence>
                  {at('land') && (
                    <motion.div
                      className="mpr-po-signed"
                      initial={reduced ? { opacity: 0 } : { scale: 1.3, opacity: 0 }}
                      animate={{ scale: 1, opacity: 1 }}
                      transition={reduced ? { duration: 0.2 } : { delay: STAMP_LEAD - 0.07, duration: 0.07, ease: SLAM, opacity: { delay: STAMP_LEAD - 0.07, duration: 0.01 } }}
                    >
                      <InkStamp text="SIGNED" color="var(--mp-verm)" plate="var(--surface)" seed={pick.seq + 3} />
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
              <Print on={at('flip')} reduced={reduced} delay={flipMs / 1000} className="mpr-po-cap">
                <figcaption className="mp-mono">
                  {player.full_name}, {POS_WORD[pos].toLowerCase()} · pack {pick.seq}
                </figcaption>
              </Print>
            </figure>

            {/* the story */}
            <article className="mpr-po-story">
              <Print on={at('position')} reduced={reduced} className="mpr-po-kicker">
                <span className="mp2-serif">Sources confirm the randomiser has picked a</span>
              </Print>
              <Print on={at('position')} reduced={reduced} delay={0.08} className="mpr-po-pos">
                <Fit className="mpr-po-posword">{POS_WORD[pos]}</Fit>
              </Print>
              <Print on={at('flood')} reduced={reduced} className="mpr-po-band" style={{ background: fill, color: ink }}>
                <motion.span
                  className="mpr-po-crest"
                  initial={reduced ? false : { scale: 1.6, rotate: -14, opacity: 0 }}
                  animate={at('flood') ? { scale: 1, rotate: -4, opacity: 1 } : {}}
                  transition={{ delay: 0.12, duration: 0.14, ease: SLAM }}
                >
                  <Crest team={team} size="1.5em" style={{ borderColor: ink }} />
                </motion.span>
                <Fit className="mpr-po-teamname">{team.name}</Fit>
              </Print>
              <Print on={at('flip')} reduced={reduced} roll={flipMs} className="mpr-po-head">
                <Fit className="mpr-po-headline">{`${last} signs`}</Fit>
              </Print>
              <Print on={at('land')} reduced={reduced} delay={0.25} className="mpr-po-stand">
                <p className="mp2-serif">
                  {player.full_name} joins {team.name} on a free transfer{label ? `, ${label.toLowerCase()}` : ''}. Full squad news on the back page.
                </p>
              </Print>
              <Print on={at('charge')} reduced={reduced} roll={reduced ? 0 : chargeMs} className="mpr-po-greek">
                <Greek lines={phone ? 4 : 7} cols={phone ? 1 : 2} />
              </Print>
            </article>
          </div>
        </motion.div>
        {!reduced && step === 'charge' && <Roller key="r1" ms={chargeMs} />}
        {!reduced && step === 'flip' && <Roller key="r2" ms={flipMs} from={phone ? 0.0 : 0.22} />}
        {!reduced && step === 'land' && (
          <motion.i
            className="mpr-flash"
            initial={{ opacity: 0 }}
            animate={{ opacity: [0, 0, 0.6, 0] }}
            transition={{ duration: 0.4, times: [0, STAMP_LEAD / 0.4, (STAMP_LEAD + 0.03) / 0.4, 1] }}
          />
        )}
      </motion.div>
    </motion.div>
  );
};

export default PressPackOpening;
