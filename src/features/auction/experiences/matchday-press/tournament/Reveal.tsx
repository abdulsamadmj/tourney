import React, { useLayoutEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import type { DrawVisualProps } from '@/lib/tournament/format/contract';
import { drawPlan } from '@/features/tournament/live/visuals/timing';
import { Crest, EASE, Fit, InkStamp, fillOf, inkOn } from '../shared';
import { Greek, Print, Roller, SLAM } from '../rounds/parts';
import { HitFlash, crestMotion, drawShowOf, useDrawBeats, useSkipWhenEmpty, type DrawShow } from './beats';
import { splitSlot } from './words';
import '../rounds/rounds.css';
import './tournament.css';

/**
 * Matchday Press draw reveal: a DRAW SPECIAL printed while you watch (~4.2 s, the shared beats).
 *   shake  the late edition slides up: masthead, dateline, "ball to come" in the picture box
 *   pick   STOP PRESS is stamped, the press roller runs down the sheet printing the columns
 *   open   the club's riso band prints across the story, the crest sticker lands in the picture box
 *   slot   the headline prints ("GROUP B"), the petrol position band, DRAWN rubber-stamped (forced:
 *          AUTOMATIC), the standfirst
 *   fly    the page lifts away, the crest flies into its slot on the board; land: the hit
 * Phone: the same page, stacked. Reduced motion: no roller, the beats as fades.
 */
const PressDrawReveal: React.FC<DrawVisualProps & { kind: 'group' | 'knockout' }> = ({ kind, ...p }) => {
  const show = drawShowOf(kind, p);
  useSkipWhenEmpty(show, p.onDone);
  if (!show) return null;
  return <Show show={show} variant={p.variant} reduced={p.reducedMotion} onDone={p.onDone} />;
};

export const PressGroupDrawReveal: React.FC<DrawVisualProps> = p => <PressDrawReveal kind="group" {...p} />;
export const PressKnockoutDrawReveal: React.FC<DrawVisualProps> = p => <PressDrawReveal kind="knockout" {...p} />;

/** Viewport rect of `ref` once `on` (re-read on resize): where the flying crest sits on the page. */
function usePlace(ref: React.RefObject<HTMLElement | null>, on: boolean) {
  const [rect, setRect] = useState<{ left: number; top: number; width: number; height: number } | null>(null);
  useLayoutEffect(() => {
    if (!on) return;
    const read = () => {
      const r = ref.current?.getBoundingClientRect();
      if (r) setRect({ left: r.left, top: r.top, width: r.width, height: r.height });
    };
    read();
    window.addEventListener('resize', read);
    return () => window.removeEventListener('resize', read);
  }, [on, ref]);
  return rect;
}

const Show: React.FC<{ show: DrawShow; variant: 'stage' | 'phone'; reduced: boolean; onDone?: () => void }> = ({ show, variant, reduced, onDone }) => {
  const { step, at, fly, leaving, crestRef } = useDrawBeats(show, { variant, reduced, onDone });
  const phone = variant === 'phone';
  const opened = at('open');
  const slotted = at('slot');
  const flying = at('fly');
  const tag = show.kind === 'group' ? 'Group draw' : 'Knockout draw';
  const where = splitSlot(show.slotMain);
  const fill = fillOf(show.team);
  const ink = inkOn(show.team);
  const plan = drawPlan(false, show.forced);
  const rollMs = Math.max(200, plan.at.open - plan.at.pick - 80);
  const boxRef = useRef<HTMLDivElement>(null);
  const place = usePlace(boxRef, opened);
  const crest = crestMotion(fly, opened && Boolean(place), reduced);
  const left = Math.max(0, show.balls - 1);

  return (
    <motion.div
      className="mpr-show mpt-rv"
      data-variant={variant}
      data-step={step}
      data-reduced={reduced ? '' : undefined}
      data-fly={flying ? '' : undefined}
      data-forced={show.forced ? '' : undefined}
      data-draw-reveal=""
      initial={{ opacity: 0 }}
      animate={{ opacity: leaving ? 0 : 1 }}
      exit={{ opacity: 0, transition: { duration: 0.2 } }}
      transition={{ duration: 0.15 }}
      role="dialog"
      aria-label={`${tag}: ${show.team.name} to ${show.slotMain}, ${show.slotSub}`}
      aria-live="polite"
    >
      <motion.div
        className="mpr-page mpt-page"
        initial={reduced ? { opacity: 0 } : { y: '105%', rotate: 1.2 }}
        animate={reduced ? { opacity: 1 } : flying ? { y: '-108%', rotate: -1 } : { y: '0%', rotate: 0 }}
        transition={reduced ? { duration: 0.25 } : flying ? { duration: 0.4, ease: SLAM } : { duration: 0.36, ease: EASE }}
      >
        <motion.div className="mpr-page-in" animate={!reduced && step === 'slot' ? { x: [0, 5, -3, 0] } : { x: 0 }} transition={{ duration: 0.25 }}>
          <header className="mpr-mast">
            <div className="mpr-mast-top mp-mono">
              <span>Draw edition</span>
              <span>No. {show.number}</span>
              <span>Price: free</span>
            </div>
            <div className="mpr-mast-title">
              <Fit className="mpr-wordmark">The Matchday Press</Fit>
              <div className="mpr-ear">
                <span className="mp-mono">{tag} special</span>
                <span className="mp2-serif">printed while you watch</span>
                <AnimatePresence>
                  {at('pick') && !opened && (
                    <motion.div
                      className="mpr-stoppress"
                      initial={reduced ? { opacity: 0 } : { scale: 1.35, opacity: 0 }}
                      animate={{ scale: 1, opacity: 1 }}
                      exit={{ opacity: 0, transition: { duration: 0.05 } }}
                      transition={reduced ? { duration: 0.2 } : { duration: 0.08, ease: SLAM }}
                    >
                      <InkStamp text="STOP PRESS" color="var(--mp-verm)" plate="var(--surface)" seed={show.number} />
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            </div>
            <div className="mpr-mast-date mp-mono">
              <span>{tag}</span>
              <span>
                Ball {show.number} of {show.total}
              </span>
              <span className="mpr-mast-team">{show.balls} in the hat</span>
            </div>
          </header>

          <div className="mpr-po-body mpt-body">
            <figure className="mpr-po-fig">
              <div className="mpr-po-photo mpt-fig">
                {!opened ? (
                  <Print on reduced={reduced} className="mpr-po-slot">
                    <span className="mp-mono">{at('pick') ? 'Ball out of the hat' : 'Ball to come'}</span>
                    <b>?</b>
                  </Print>
                ) : (
                  <div className="mpt-fig-in">
                    <div className="mpt-crestbox" ref={boxRef} />
                  </div>
                )}
                <AnimatePresence>
                  {slotted && (
                    <motion.div
                      className="mpr-po-signed mpt-stamp"
                      initial={reduced ? { opacity: 0 } : { scale: 1.3, opacity: 0 }}
                      animate={{ scale: 1, opacity: 1 }}
                      transition={reduced ? { duration: 0.2 } : { delay: 0.18, duration: 0.07, ease: SLAM }}
                    >
                      <InkStamp text={show.forced ? 'AUTOMATIC' : 'DRAWN'} color="var(--mp-verm)" plate="var(--surface)" seed={show.number + 3} />
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
              <Print on={opened} reduced={reduced} className="mpr-po-cap">
                <figcaption className="mp-mono">
                  {show.team.name}
                  {show.sub ? ` · ${show.sub}` : ''} · ball {show.number}
                </figcaption>
              </Print>
            </figure>

            <article className="mpr-po-story">
              <Print on={at('pick')} reduced={reduced} className="mpr-po-kicker">
                <span className="mp2-serif">{show.forced ? 'Only one place it could go. The draw sends' : 'Out of the hat, the draw has picked'}</span>
              </Print>
              <Print on={opened} reduced={reduced} className="mpr-po-band" style={{ background: fill, color: ink }}>
                <Fit className="mpr-po-teamname">{show.team.name}</Fit>
              </Print>
              <Print on={slotted} reduced={reduced} roll={180} className="mpr-po-head">
                <Fit className="mpr-po-headline">{show.kind === 'group' ? `to ${show.slotMain}` : show.slotMain}</Fit>
              </Print>
              <Print on={slotted} reduced={reduced} delay={0.1} className="mpt-spot">
                <span className="mpt-spot-in">
                  {where.label && show.kind === 'group' ? `${show.slotSub}` : `${show.slotSub} side`}
                </span>
                {show.kicker && <span className="mp-mono mpt-kicker">{show.kicker}</span>}
              </Print>
              <Print on={slotted} reduced={reduced} delay={0.25} className="mpr-po-stand">
                <p className="mp2-serif">
                  {show.team.name} {show.kind === 'group' ? `go into ${show.slotMain}, ${show.slotSub.toLowerCase()}` : `take the ${show.slotSub.toLowerCase()} side of ${show.slotMain}`}.{' '}
                  {left > 0 ? `${left} ${left === 1 ? 'ball' : 'balls'} left in the hat.` : 'The hat is empty.'}
                </p>
              </Print>
              {!phone && (
                <Print on={at('pick')} reduced={reduced} roll={reduced ? 0 : rollMs} className="mpr-po-greek">
                  <Greek lines={5} cols={2} />
                </Print>
              )}
            </article>
          </div>
        </motion.div>
        {!reduced && step === 'pick' && <Roller key="r1" ms={rollMs} />}
        {!reduced && step === 'open' && <motion.i className="mpr-flash" initial={{ opacity: 0.55 }} animate={{ opacity: 0 }} transition={{ duration: 0.3 }} />}
      </motion.div>

      <motion.div
        ref={crestRef}
        className="mpt-rv-crest"
        style={place ? { left: place.left, top: place.top, width: place.width, height: place.height } : { visibility: 'hidden' }}
        initial={false}
        animate={crest.animate}
        transition={crest.transition}
      >
        <Crest team={show.team} size={place ? `${Math.round(Math.min(place.width, place.height))}px` : '10vh'} className="mpt-rv-sticker" />
      </motion.div>
      <HitFlash fly={fly} on={step === 'land'} className="mpt-hit" />
    </motion.div>
  );
};
