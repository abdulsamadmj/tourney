import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AnimatePresence, animate, motion } from 'motion/react';
import type { DrawVisualProps } from '@/lib/tournament/format/contract';
import { rand } from '@/features/auction/rounds/shared';
import { drawPlan } from '@/features/tournament/live/visuals/timing';
import { Crest, EASE_SNAP, fillOf, inkOn, nameScale, pad2 } from '../shared';
import { RostrumGavel, type GavelHandle } from '../rounds/RostrumGavel';
import { assetUrl } from '../rounds/clock';
import { HitFlash, crestMotion, drawShowOf, useDrawBeats, useSkipWhenEmpty, type DrawShow, type DrawStep } from './beats';
import { splitSlot } from './words';
import '../rounds/rounds.css';
import './tournament.css';

const MAX_LOTS = 8;

/** The auctioneer's line for each beat (Fraunces italic, the theme's voice). */
const PHRASE: Record<DrawStep, string> = {
  shake: 'Drawn at random',
  pick: 'Going once, going twice',
  open: 'Knocked down to',
  slot: 'Knocked down to',
  fly: 'Knocked down to',
  land: 'Knocked down to',
};

/**
 * Hammer Price draw reveal: the night saleroom (~4.2 s, the shared beats).
 *   shake  the lots, face down on the green baize, shuffle under the spotlight ("Drawn at random")
 *   pick   one lot card rises into the beam, the gavel lifts ("Going once, going twice")
 *   open   the card turns over: crest and name on the ivory card, the room takes the club's colour
 *   slot   the gavel strikes: GROUP B in brass and the POSITION 4 plate, the strap "Knocked down to"
 *   fly    the room clears, the crest flies into its slot on the board; land: the hit
 * Phone: the same room, stacked. Reduced motion: the result at once, fades, a still gavel.
 */
const HammerDrawReveal: React.FC<DrawVisualProps & { kind: 'group' | 'knockout' }> = ({ kind, ...p }) => {
  const show = drawShowOf(kind, p);
  useSkipWhenEmpty(show, p.onDone);
  if (!show) return null;
  return <Show show={show} variant={p.variant} reduced={p.reducedMotion} onDone={p.onDone} />;
};

export const HammerGroupDrawReveal: React.FC<DrawVisualProps> = p => <HammerDrawReveal kind="group" {...p} />;
export const HammerKnockoutDrawReveal: React.FC<DrawVisualProps> = p => <HammerDrawReveal kind="knockout" {...p} />;

/** Viewport rect of `ref` once `on` (re-read on resize): where the flying crest sits. */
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
  const gavel = useRef<GavelHandle>(null);
  const shakeRef = useRef<HTMLDivElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const phone = variant === 'phone';
  const opened = at('open');
  const slotted = at('slot');
  const flying = at('fly');
  const tag = show.kind === 'group' ? 'Group draw' : 'Knockout draw';
  const where = splitSlot(show.slotMain);
  const fill = fillOf(show.team);
  const ink = inkOn(fill);
  const lots = Math.max(1, Math.min(MAX_LOTS, show.balls));
  const place = usePlace(boxRef, opened);
  const crest = crestMotion(fly, opened && Boolean(place), reduced);

  // The gavel: lifted while the lot is held, struck so it lands on the slot.
  useEffect(() => {
    if (reduced) return;
    const plan = drawPlan(false, show.forced);
    if (step === 'pick') gavel.current?.raise(500, 26);
    if (step === 'open') gavel.current?.strike(plan.at.slot - plan.at.open, 1);
    if (step === 'slot' && shakeRef.current) {
      const a = phone ? 6 : 10;
      animate(shakeRef.current, { x: [0, -a, a * 0.7, -a * 0.4, 0], y: [0, a * 0.5, -a * 0.3, 0, 0] }, { duration: 0.34, ease: 'easeOut' });
    }
  }, [step, reduced, phone, show.forced]);

  const style = {
    '--hmr-team': fill,
    '--hmr-team-ink': ink,
    '--hmr-wood': `url(${assetUrl('assets/3d/hammer/wood/dark_wood_diff_1k.webp')})`,
    '--hmr-velvet': `url(${assetUrl('assets/3d/hammer/velvet/velour_velvet_diff_1k.webp')})`,
  } as React.CSSProperties;
  const fade = { duration: 0.3 };

  return (
    <motion.div
      className="hmr-show hmt-rv"
      style={style}
      data-variant={variant}
      data-step={step}
      data-reduced={reduced ? '' : undefined}
      data-team={opened ? '' : undefined}
      data-fly={flying ? '' : undefined}
      data-forced={show.forced ? '' : undefined}
      data-draw-reveal=""
      initial={{ opacity: 0 }}
      animate={{ opacity: leaving ? 0 : 1 }}
      exit={{ opacity: 0, transition: { duration: 0.2 } }}
      transition={{ duration: 0.2 }}
      role="dialog"
      aria-label={`${tag}: ${show.team.name} to ${show.slotMain}, ${show.slotSub}`}
      aria-live="polite"
    >
      <div className="hmt-rv-frame">
        <div className="hmr-room" />
        <div className="hmr-curtain" />
        <div className="hmr-teamwash" />
        <div className="hmr-beam" />
        <div className="hmr-baize" />
        <div className="hmr-lip" />
        <div className="hmr-fascia" />

        <div className="hmr-shake" ref={shakeRef}>
          <header className="hmr-po-head">
            <span className="hmr-brass hm-display">{tag}</span>
            <span className="hm-label hmr-muted">
              Lot {pad2(show.number)} of {pad2(show.total)}
            </span>
            {show.mine && <span className="hmt-mine hm-display">Your team</span>}
          </header>

          <div className="hmr-po-entry hmt-entry">
            <span className="hm-label hmr-muted">Lot {pad2(show.number)}</span>
            <AnimatePresence mode="wait" initial={false}>
              <motion.span
                key={PHRASE[step]}
                className="hm-serif hmr-po-phrase"
                initial={reduced ? { opacity: 0 } : { opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, transition: { duration: 0.08 } }}
                transition={{ duration: 0.22 }}
              >
                {PHRASE[step]}
              </motion.span>
            </AnimatePresence>
            {slotted && (
              <motion.div
                className="hmt-dest"
                initial={reduced ? { opacity: 0 } : { opacity: 0, scale: 1.25 }}
                animate={{ opacity: 1, scale: 1 }}
                transition={reduced ? fade : { duration: 0.2, ease: EASE_SNAP }}
              >
                {show.kicker && <span className="hm-label hmt-kicker">{show.kicker}</span>}
                <span className="hm-label hmr-muted">{where.label || (show.kind === 'group' ? 'Group' : 'Tie')}</span>
                <span className="hm-display hmt-destbig" data-long={where.big.length > 3 ? '' : undefined}>
                  {where.big}
                </span>
                <span className="hmt-spot hm-display">{show.slotSub}</span>
              </motion.div>
            )}
          </div>

          {/* the lots on the baize, then the drawn lot turned over in the beam */}
          <div className="hmt-table">
            {!opened &&
              Array.from({ length: lots }, (_, i) => {
                const lifted = at('pick') && i === lots - 1;
                const x = (i - (lots - 1) / 2) * (phone ? 7 : 4.6);
                return (
                  <motion.i
                    key={i}
                    className="hmt-lot"
                    data-on={step === 'shake' && !reduced ? '' : undefined}
                    style={{ '--d': `${rand(i, 3) * 0.2}s`, '--r': `${(rand(i, 4) - 0.5) * 16}deg` } as React.CSSProperties}
                    initial={false}
                    animate={lifted ? { x: '0vw', y: phone ? '-18vh' : '-30vh', scale: phone ? 2 : 2.4, rotate: 0, opacity: 1 } : { x: `${x}vw`, y: '0vh', scale: 1, rotate: (rand(i, 5) - 0.5) * 10, opacity: at('pick') ? 0.5 : 1 }}
                    transition={reduced ? { duration: 0.2 } : { type: 'spring', stiffness: 220, damping: 20 }}
                  >
                    <span className="hm-display">{lifted ? pad2(show.number) : '?'}</span>
                  </motion.i>
                );
              })}
            {opened && (
              <motion.div
                className="hmt-card"
                initial={reduced ? { opacity: 0 } : { rotateY: 180 }}
                animate={reduced ? { opacity: 1 } : { rotateY: 0 }}
                transition={reduced ? fade : { duration: 0.4, ease: EASE_SNAP }}
              >
                <span className="hm-label hmt-card-lot">Lot {pad2(show.number)}</span>
                <div className="hmt-crestbox" ref={boxRef} />
                <span className="hm-display hmt-card-name" style={{ '--hm-k': nameScale(show.team.name, true) } as React.CSSProperties}>
                  {show.team.name}
                </span>
                {show.sub && <span className="hm-label hmt-card-sub">{show.sub}</span>}
              </motion.div>
            )}
          </div>

          <RostrumGavel ref={gavel} reduced={reduced} className="hmr-po-gavel hmt-gavel" />

          <AnimatePresence>
            {slotted && (
              <motion.div
                className="hmr-po-strap hmt-strap"
                initial={reduced ? { opacity: 0 } : { y: '40%', opacity: 0 }}
                animate={{ y: '0%', opacity: 1 }}
                transition={reduced ? fade : { duration: 0.28, ease: EASE_SNAP }}
              >
                <span className="hmr-po-strap-slab" />
                <span className="hmr-po-strap-text">
                  <span className="hm-serif hmr-po-strap-to">
                    Into {show.slotMain}, {show.slotSub.toLowerCase()}
                  </span>
                  <span className="hm-display hmr-po-strap-team" style={{ '--hm-k': nameScale(show.team.name) } as React.CSSProperties}>
                    {show.team.name}
                  </span>
                </span>
                <span className="hmr-po-strap-lot hm-display hm-num">
                  <small>{show.kind === 'group' ? 'Pos.' : 'Side'}</small>
                  {typeof show.spot === 'number' ? show.spot : show.spot === 'home' ? 'H' : 'A'}
                </span>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
        {!reduced && step === 'slot' && <div className="hmr-flash" key="flash" />}
      </div>

      <motion.div
        ref={crestRef}
        className="hmt-rv-crest"
        style={place ? { left: place.left, top: place.top, width: place.width, height: place.height } : { visibility: 'hidden' }}
        initial={false}
        animate={crest.animate}
        transition={crest.transition}
      >
        <Crest team={show.team} />
      </motion.div>
      <HitFlash fly={fly} on={step === 'land'} className="hmt-hit" />
    </motion.div>
  );
};
