import React, { useEffect, useRef } from 'react';
import { AnimatePresence, animate, motion } from 'motion/react';
import type { PackOpeningProps } from '@/features/auction/rounds/contract';
import { packAtLeast, packPlan } from '@/features/auction/rounds/timing';
import { POS_WORD, rand } from '@/features/auction/rounds/shared';
import { PlayerPhoto } from '@/features/auction/console/PlayerPhoto';
import { Crest, EASE_SNAP, fillOf, inkOn, nameScale, pad2, posShort, splitName } from '../shared';
import { PaddleArt } from '../Paddle';
import { RostrumGavel, type GavelHandle } from './RostrumGavel';
import { assetUrl, usePackClock, usePreloadPhotos } from './clock';
import { playHammerPack, preloadHammerSamples } from './sfx';
import './rounds.css';

/** The auctioneer's line for each beat (Fraunces italic, the theme's voice). */
const PHRASE: Record<string, string> = {
  drop: 'Drawn at random',
  charge: 'Going once',
  position: 'Going twice',
  flood: 'Going twice',
  flip: 'Knocked down',
  land: 'Knocked down',
};

/**
 * Hammer Price pack opening: the night saleroom rostrum. A face-down lot card slides onto the
 * green baize under the spotlight ("Drawn at random"); the auctioneer lifts the gavel ("Going
 * once"); the position tab is clipped onto the card ("Going twice"); the club's paddle rises and
 * the room takes its colour; the gavel strikes, the card flips to the player; the strap reads
 * "Knocked down to TEAM". Same beats and length as the shared pack (rounds/timing.ts packPlan).
 */
export const HammerPackOpening: React.FC<PackOpeningProps> = ({ pick, player, team, variant, label, reducedMotion: reduced, sound, onDone }) => {
  const key = `${pick.seq}@${pick.at}`;
  const { step, leaving } = usePackClock(key, reduced, onDone);
  const gavel = useRef<GavelHandle>(null);
  const shakeRef = useRef<HTMLDivElement>(null);
  const phone = variant === 'phone';
  const fill = fillOf(team);
  const ink = inkOn(fill);
  const { first, last } = splitName(player.full_name);
  const pos = player.position ?? 'ALL_ROUNDER';
  const lot = pad2(pick.seq);

  useEffect(() => preloadHammerSamples(), []);
  usePreloadPhotos([player.photo_url]);
  useEffect(() => {
    playHammerPack(step, key, { sound, vibrate: phone });
  }, [step, key, sound, phone]);

  // The gavel: lifted on "going once", held, then struck to land on the flip.
  useEffect(() => {
    const plan = packPlan(reduced);
    if (step === 'charge') gavel.current?.raise(700, 22);
    if (step === 'position') gavel.current?.raise(300, 30);
    if (step === 'flood') gavel.current?.strike(plan.at.flip - plan.at.flood, 1);
    if (step === 'flip' && !reduced && shakeRef.current) {
      const a = phone ? 7 : 12;
      animate(shakeRef.current, { x: [0, -a, a * 0.7, -a * 0.4, a * 0.2, 0], y: [0, a * 0.5, -a * 0.4, a * 0.2, 0, 0] }, { duration: 0.36, ease: 'easeOut' });
    }
  }, [step, reduced, phone]);

  const showPos = packAtLeast(step, 'position');
  const showTeam = packAtLeast(step, 'flood');
  const flipped = packAtLeast(step, 'flip');
  const landed = packAtLeast(step, 'land');

  const style = {
    '--hmr-team': fill,
    '--hmr-team-ink': ink,
    '--hmr-wood': `url(${assetUrl('assets/3d/hammer/wood/dark_wood_diff_1k.webp')})`,
    '--hmr-velvet': `url(${assetUrl('assets/3d/hammer/velvet/velour_velvet_diff_1k.webp')})`,
  } as React.CSSProperties;

  const fade = { duration: 0.3 };
  return (
    <motion.div
      className="hmr-show hmr-po"
      style={style}
      data-variant={variant}
      data-step={step}
      data-reduced={reduced ? '' : undefined}
      data-team={showTeam ? '' : undefined}
      data-pack-opening=""
      initial={{ opacity: 0 }}
      animate={{ opacity: leaving ? 0 : 1 }}
      transition={{ duration: leaving ? 0.36 : 0.25 }}
      role="dialog"
      aria-label={`Lot ${lot}: ${player.full_name} knocked down to ${team.name}`}
      aria-live="polite"
    >
      <div className="hmr-room" />
      <div className="hmr-curtain" />
      <div className="hmr-teamwash" />
      <div className="hmr-beam" />
      <div className="hmr-baize" />
      <div className="hmr-lip" />
      <div className="hmr-fascia" />

      <div className="hmr-shake" ref={shakeRef}>
        <header className="hmr-po-head">
          <span className="hmr-brass hm-display">Randomiser</span>
          {label && <span className="hm-label hmr-muted hm-num">{label}</span>}
        </header>

        {/* the catalogue entry: lot number, the auctioneer's line, the position */}
        <div className="hmr-po-entry">
          <div className="hm-label hmr-muted hm-num">Lot {lot}</div>
          <AnimatePresence mode="wait">
            <motion.div
              key={PHRASE[step]}
              className="hm-serif hmr-po-phrase"
              initial={reduced ? { opacity: 0 } : { opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, transition: { duration: 0.12 } }}
              transition={reduced ? fade : { duration: 0.26, ease: EASE_SNAP }}
            >
              {PHRASE[step]}
              {step === 'charge' || step === 'position' ? '…' : ''}
            </motion.div>
          </AnimatePresence>
          <AnimatePresence>
            {showPos && (
              <motion.div
                className="hmr-po-pos"
                initial={reduced ? { opacity: 0 } : { opacity: 0, x: -40, scale: 1.25 }}
                animate={{ opacity: 1, x: 0, scale: 1 }}
                transition={reduced ? fade : { type: 'spring', stiffness: 480, damping: 24 }}
              >
                <div className="hm-label hmr-muted">Position</div>
                <div className="hm-display hmr-po-posword" style={{ ['--hm-k' as string]: Math.min(1, 8 / (POS_WORD[pos] ?? pos).length) } as React.CSSProperties}>
                  {POS_WORD[pos] ?? pos}
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* the lot card on the baize */}
        <div className="hmr-po-cardslot">
          <motion.div
            className="hmr-po-drop"
            initial={reduced ? { opacity: 0 } : { opacity: 0, y: phone ? '-55vh' : '-70vh', rotate: -9 }}
            animate={{ opacity: 1, y: 0, rotate: 0 }}
            transition={reduced ? fade : { type: 'spring', stiffness: 260, damping: 24, mass: 1.1 }}
          >
            <div className="hmr-po-shadow" />
            {reduced ? (
              <>
                <motion.div className="hmr-face-wrap" animate={{ opacity: flipped ? 0 : 1 }} transition={fade}>
                  <LotBack lot={lot} pos={showPos ? posShort(pos) : null} />
                </motion.div>
                <motion.div className="hmr-face-wrap" initial={{ opacity: 0 }} animate={{ opacity: flipped ? 1 : 0 }} transition={fade}>
                  <LotFront player={player} pos={posShort(pos)} first={player.nickname ? `“${player.nickname}”` : first} last={last} />
                </motion.div>
              </>
            ) : (
              <motion.div
                className="hmr-flip"
                initial={false}
                animate={{ rotateY: flipped ? 180 : 0, scale: flipped ? [1, 1.07, 1] : 1, y: flipped ? [0, -26, 0] : 0 }}
                transition={{ duration: 0.62, ease: [0.3, 1.3, 0.4, 1] }}
              >
                <LotBack lot={lot} pos={showPos ? posShort(pos) : null} />
                <LotFront player={player} pos={posShort(pos)} first={player.nickname ? `“${player.nickname}”` : first} last={last} />
              </motion.div>
            )}
          </motion.div>
          {!reduced && flipped && <Specks />}
        </div>

        <RostrumGavel ref={gavel} reduced={reduced} className="hmr-po-gavel" />

        {/* the bidder: the club's paddle rises */}
        <AnimatePresence>
          {showTeam && (
            <motion.div
              className="hmr-po-paddle"
              initial={reduced ? { opacity: 0 } : { y: '60%', rotate: 14, opacity: 0 }}
              animate={{ y: '0%', rotate: -4, opacity: 1 }}
              transition={reduced ? fade : { type: 'spring', stiffness: 420, damping: 16 }}
            >
              <PaddleArt team={team} />
            </motion.div>
          )}
        </AnimatePresence>

        {/* the strap on the fascia: "To TEAM", then "Knocked down to TEAM" */}
        <AnimatePresence>
          {showTeam && (
            <motion.div
              className="hmr-po-strap"
              initial={reduced ? { opacity: 0 } : { clipPath: 'inset(0 100% 0 0)' }}
              animate={{ clipPath: 'inset(0 0% 0 0)', opacity: 1 }}
              transition={reduced ? fade : { duration: 0.34, ease: EASE_SNAP }}
            >
              <span className="hmr-po-strap-slab" />
              <Crest team={team} keyline className="hmr-po-strap-crest" />
              <span className="hmr-po-strap-text">
                <span className="hm-serif hmr-po-strap-to">{landed ? 'Knocked down to' : 'To the bidder'}</span>
                <span className="hm-display hmr-po-strap-team" style={{ ['--hm-k' as string]: nameScale(team.name) } as React.CSSProperties}>
                  {team.name}
                </span>
              </span>
              <AnimatePresence>
                {landed && (
                  <motion.span
                    className="hmr-po-strap-lot hm-display hm-num"
                    initial={reduced ? { opacity: 0 } : { scale: 1.8, opacity: 0, rotate: -8 }}
                    animate={{ scale: 1, opacity: 1, rotate: -3 }}
                    transition={reduced ? fade : { type: 'spring', stiffness: 600, damping: 22 }}
                  >
                    <small>Lot</small>
                    {lot}
                  </motion.span>
                )}
              </AnimatePresence>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {!reduced && flipped && <div className="hmr-flash" key="flash" />}
    </motion.div>
  );
};

/** Face-down lot card: ivory stock, brass frame, the lot number; the position tab clips on. */
const LotBack: React.FC<{ lot: string; pos: string | null }> = ({ lot, pos }) => (
  <div className="hmr-face hmr-back">
    <div className="hmr-back-frame">
      <span className="hm-label hmr-back-cap">Lot</span>
      <span className="hm-display hm-num hmr-back-num">{lot}</span>
      <span className="hm-serif hmr-back-line">Randomiser</span>
    </div>
    <AnimatePresence>
      {pos && (
        <motion.span
          className="hmr-back-tab hm-display"
          initial={{ y: '-120%', opacity: 0 }}
          animate={{ y: '0%', opacity: 1 }}
          transition={{ type: 'spring', stiffness: 600, damping: 26 }}
        >
          {pos}
        </motion.span>
      )}
    </AnimatePresence>
  </div>
);

const LotFront: React.FC<{ player: PackOpeningProps['player']; pos: string; first: string; last: string }> = ({ player, pos, first, last }) => (
  <div className="hmr-face hmr-front">
    <PlayerPhoto player={player} className="hmr-front-photo" />
    <span className="hmr-front-pos hm-display">{pos}</span>
    <div className="hmr-front-name">
      {first && <div className="hm-display hmr-front-first">{first}</div>}
      <div className="hm-display hmr-front-last" style={{ ['--hm-k' as string]: nameScale(last, true) } as React.CSSProperties}>
        {last}
      </div>
    </div>
  </div>
);

/** Chalk dust off the baize when the gavel lands. */
const Specks: React.FC = () => (
  <div className="hmr-specks" aria-hidden>
    {Array.from({ length: 22 }, (_, i) => (
      <i
        key={i}
        style={
          {
            '--a': `${(i / 22) * 360 + rand(i, 4) * 16}deg`,
            '--r': `${18 + rand(i, 5) * 22}vmin`,
            '--s': `${4 + Math.round(rand(i, 6) * 6)}px`,
            '--d': `${0.5 + rand(i, 7) * 0.5}s`,
          } as React.CSSProperties
        }
      />
    ))}
  </div>
);

export default HammerPackOpening;
