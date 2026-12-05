import React, { useEffect, useRef, useState } from 'react';
import confetti from 'canvas-confetti';
import { AnimatePresence, motion } from 'motion/react';
import type { PlayerPosition } from '@/types/database.types';
import type { PackOpeningProps } from '@/features/auction/rounds/contract';
import { packAtLeast, packPlan, PACK_STEPS, type PackStep } from '@/features/auction/rounds/timing';
import { setRoundsBusy } from '@/features/auction/rounds/busy';
import { POS_SHORT, POS_WORD, splitName, useViewport } from '@/features/auction/rounds/shared';
import { Crest, EASE, EASE_OVER, PhotoImg, fillOf, useFitWidth } from '../shared';
import { kitNumber } from './layout';
import { playTinkerPack } from './sfx';
import { Sparks } from './bits';
import './rounds.css';
import { stageClearTimeout, stageTimeout } from '../../../live/stageClock';

/** Card, box and island geometry (px) for the viewport. */
function geo(variant: 'stage' | 'phone', vw: number, vh: number) {
  const phone = variant === 'phone';
  const cardH = phone ? Math.min(vh * 0.34, vw * 0.6 * 1.25) : Math.min(vh * 0.46, vw * 0.3);
  const cardW = cardH * 0.8;
  const boxW = phone ? Math.min(vw * 0.72, cardH * 1.0) : cardH * 1.1;
  const boxH = boxW * 0.56;
  const cx = vw / 2;
  const cy = phone ? vh * 0.4 : vh * 0.5;
  const boxTop = phone ? vh * 0.46 : vh * 0.54;
  // Inside the box the card is shrunk to fit behind the front face; it peeks out on 'position'.
  const k = (boxH * 0.94) / cardH;
  const inside = boxTop + boxH * 0.03 + (k * cardH) / 2 - cy;
  const peek = inside - k * cardH * 0.46;
  return { cardH, cardW, boxW, boxH, cx, cy, boxTop, k, inside, peek, flapH: boxH * 0.13 };
}

/**
 * Tinker pack opening (~5.4 s, the shared packPlan beats): a kit box drops onto the graph-paper
 * bench with its dimension lines; a knife runs down the tape and the flaps pop open; the part's
 * tag peeks out (position); the box's shadow turns the team's colour as the team's crest lands
 * (flood); the card lifts out and flips to the player's photo with a solder spark and a paper
 * burst (flip); a hand-drawn arrow joins the player to the team (land). Light paper throughout.
 */
export const TinkerPackOpening: React.FC<PackOpeningProps> = ({ pick, player, team, variant, label, reducedMotion: reduced, sound, onDone }) => {
  const [step, setStep] = useState<PackStep>('drop');
  const [leaving, setLeaving] = useState(false);
  const doneRef = useRef(onDone);
  doneRef.current = onDone;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const key = `${pick.seq}@${pick.at}`;
  const { w: vw, h: vh } = useViewport();
  const g = geo(variant, vw, vh);
  const phone = variant === 'phone';
  const fill = fillOf(team);
  const pos = (player.position ?? 'ALL_ROUNDER') as PlayerPosition;
  const { first, last } = splitName(player.full_name);
  const nameFit = useFitWidth<HTMLDivElement>([player.full_name, vw, step === 'flip' || step === 'land']);
  const teamFit = useFitWidth<HTMLDivElement>([team.name, vw, packAtLeast(step, 'flood')]);

  useEffect(() => {
    const plan = packPlan(reduced);
    setRoundsBusy(`tkr-po:${key}`, true);
    setStep('drop');
    setLeaving(false);
    const timers = PACK_STEPS.slice(1).map(s => stageTimeout(() => setStep(s), plan.at[s]));
    timers.push(stageTimeout(() => setLeaving(true), plan.end - 380));
    timers.push(
      stageTimeout(() => {
        setRoundsBusy(`tkr-po:${key}`, false);
        doneRef.current?.();
      }, plan.end)
    );
    return () => {
      timers.forEach(t => stageClearTimeout(t));
      setRoundsBusy(`tkr-po:${key}`, false);
    };
  }, [key, reduced]);

  useEffect(() => {
    playTinkerPack(step, key, { sound, vibrate: phone });
  }, [step, key, sound, phone]);

  // One paper burst from behind the card as it lands face up.
  const flipped = packAtLeast(step, 'flip');
  useEffect(() => {
    if (!flipped || reduced || !canvasRef.current) return;
    const fire = confetti.create(canvasRef.current, { resize: true, useWorker: false, disableForReducedMotion: true });
    const t = stageTimeout(() => {
      void fire({
        particleCount: phone ? 70 : 130,
        spread: 150,
        startVelocity: phone ? 34 : 48,
        ticks: 230,
        gravity: 1.05,
        scalar: phone ? 0.8 : 1,
        shapes: ['square'],
        colors: [fill, team.secondary_color || '#000000', '#000000', '#FFE816'],
        origin: { x: g.cx / vw, y: g.cy / vh },
      });
    }, 380);
    return () => {
      stageClearTimeout(t);
      fire.reset();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flipped]);

  const opened = packAtLeast(step, 'charge');
  const showPos = packAtLeast(step, 'position');
  const showTeam = packAtLeast(step, 'flood');
  const landed = packAtLeast(step, 'land');
  const instant = { duration: 0 };
  const fade = { duration: 0.15 };

  // The card: hidden behind the box, peeks on 'position', lifts and flips on 'flip'.
  const cardY = flipped ? 0 : showPos ? g.peek : g.inside;
  const cardScale = flipped ? 1 : g.k;

  return (
    <motion.div
      className="tkr tkr-show tkr-po"
      data-variant={variant}
      data-step={step}
      data-reduced={reduced ? '' : undefined}
      data-pack-opening=""
      style={{ '--team': fill } as React.CSSProperties}
      initial={{ opacity: 0 }}
      animate={{ opacity: leaving ? 0 : 1 }}
      transition={{ duration: leaving ? 0.36 : 0.18 }}
      role="dialog"
      aria-label={`Pack opened: ${player.full_name} to ${team.name}`}
      aria-live="polite"
    >
      <div className="tkr-grid" aria-hidden />

      <header className="tkr-head">
        <span className="tkr-word">
          TinkerSpace <span>randomiser round</span>
        </span>
        {label && <span className="tkr-mono tkr-head-right">{label.toLowerCase()}</span>}
      </header>

      {/* position: the first clue */}
      <div className="tkr-po-pos" style={phone ? undefined : { top: g.cy - g.cardH / 2 }}>
        {!showPos && (
          <div className="tkr-blank-wrap">
            <div className="tkr-label">position</div>
            <div className="tkr-po-posrow">
              <span className="tkr-blank tkr-blank-tag">?</span>
            </div>
          </div>
        )}
        <AnimatePresence>
          {showPos && (
            <motion.div
              key="pos"
              initial={reduced ? { opacity: 0 } : { opacity: 0, y: '2vh' }}
              animate={{ opacity: 1, y: 0 }}
              transition={reduced ? fade : { duration: 0.27, ease: EASE }}
            >
              <div className="tkr-label">position</div>
              <div className="tkr-po-posrow">
                <span className="tkr-tag">{POS_SHORT[pos]}</span>
                <span className="tkr-po-posword">{POS_WORD[pos]}</span>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* the player's name, once the card is face up */}
      <div className="tkr-po-name" ref={nameFit} style={phone ? { top: g.cy + g.cardH / 2 + vh * 0.035 } : { bottom: vh - (g.cy + g.cardH / 2) }}>
        {flipped && (
          <>
            {first && (
              <motion.div
                className="tkr-po-first"
                data-fit-line=""
                initial={reduced ? { opacity: 0 } : { clipPath: 'inset(100% 0% 0% 0%)', y: '20%' }}
                animate={reduced ? { opacity: 1 } : { clipPath: 'inset(-10% -5% -10% -5%)', y: '0%' }}
                transition={reduced ? fade : { duration: 0.27, delay: 0.36, ease: EASE }}
              >
                {first}
              </motion.div>
            )}
            <motion.div
              className="tkr-po-last"
              data-fit-line=""
              initial={reduced ? { opacity: 0 } : { clipPath: 'inset(100% 0% 0% 0%)', y: '20%' }}
              animate={reduced ? { opacity: 1 } : { clipPath: 'inset(-10% -5% -10% -5%)', y: '0%' }}
              transition={reduced ? fade : { duration: 0.27, delay: 0.45, ease: EASE }}
            >
              <span className="tkr-hl">
                <motion.i className="tkr-swipe" initial={reduced ? false : { scaleX: 0 }} animate={{ scaleX: 1 }} transition={reduced ? instant : { duration: 0.27, delay: 0.63, ease: EASE }} />
                {last}
              </span>
            </motion.div>
          </>
        )}
      </div>

      {/* destination team */}
      <div className="tkr-po-team" ref={teamFit} style={phone ? undefined : { top: g.cy - g.cardH / 2 }}>
        {!showTeam && (
          <div className="tkr-blank-wrap">
            <div className="tkr-label">joins</div>
            <span className="tkr-po-crest">
              <span className="tkr-blank tkr-blank-crest">?</span>
            </span>
          </div>
        )}
        <AnimatePresence>
          {showTeam && (
            <motion.div key="team" initial={{ opacity: 1 }} className="tkr-po-teamin">
              <motion.div className="tkr-label" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={reduced ? fade : { duration: 0.18 }}>
                joins
              </motion.div>
              <motion.span
                className="tkr-po-crest"
                data-tk-team-crest=""
                initial={reduced ? { opacity: 0 } : { scale: 0.6, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                transition={reduced ? fade : { duration: 0.36, ease: EASE_OVER }}
              >
                <Crest team={team} />
              </motion.span>
              <motion.div
                className="tkr-po-teamname"
                data-fit-line=""
                initial={reduced ? { opacity: 0 } : { opacity: 0, y: '1.5vh' }}
                animate={{ opacity: 1, y: 0 }}
                transition={reduced ? fade : { duration: 0.27, delay: 0.09, ease: EASE }}
              >
                <span className="tkr-hl">
                  <motion.i
                    className="tkr-swipe tkr-swipe-lime"
                    initial={{ scaleX: 0 }}
                    animate={{ scaleX: landed ? 1 : 0 }}
                    transition={reduced ? instant : { duration: 0.27, ease: EASE }}
                  />
                  {team.name}
                </span>
              </motion.div>
              <motion.div className="tkr-mono tkr-po-free" initial={{ opacity: 0 }} animate={{ opacity: landed ? 1 : 0 }} transition={fade}>
                random pick · free
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* the card (behind the box front until it lifts out) */}
      <motion.div
        className="tkr-po-card"
        style={{ left: g.cx - g.cardW / 2, top: g.cy - g.cardH / 2, width: g.cardW, height: g.cardH }}
        initial={{ y: g.inside, scale: g.k, rotate: 0, opacity: 0 }}
        animate={{ y: cardY, scale: cardScale, rotate: flipped ? -3 : 0, opacity: reduced ? (flipped ? 1 : 0) : opened ? 1 : 0 }}
        transition={
          reduced
            ? { ...instant, opacity: fade }
            : flipped
              ? { duration: 0.54, ease: EASE, opacity: instant }
              : { type: 'spring', stiffness: 380, damping: 22, opacity: instant }
        }
      >
        <motion.div
          className="tkr-po-flip"
          initial={false}
          animate={{ rotateY: flipped && !reduced ? 180 : 0 }}
          transition={{ duration: 0.54, delay: 0.09, ease: [0.3, 1.3, 0.4, 1] }}
        >
          {!reduced && (
            <div className="tkr-po-face tkr-po-back">
              <span className="tkr-po-q">?</span>
              <span className="tkr-mono tkr-po-partno">part no. {kitNumber(pick.seq)}</span>
            </div>
          )}
          <div className="tkr-po-face tkr-po-front" data-show={showTeam ? '' : undefined} style={reduced ? { transform: 'none' } : undefined}>
            <PhotoImg player={player} />
            <span className="tkr-tag tkr-po-fronttag">{POS_SHORT[pos]}</span>
            <motion.span
              className="tkr-tape"
              initial={false}
              animate={{ scaleX: flipped ? 1 : 0 }}
              transition={reduced ? instant : { duration: 0.18, delay: 0.63, ease: EASE }}
            />
          </div>
        </motion.div>
        {!reduced && flipped && <Sparks key="spark" count={16} delay={0.45} />}
      </motion.div>

      {/* the kit box: front face, flaps, tape, dimension lines */}
      <motion.div
        className="tkr-po-box"
        style={{ left: g.cx - g.boxW / 2, top: g.boxTop, width: g.boxW, height: g.boxH, '--flap-h': `${g.flapH}px` } as React.CSSProperties}
        initial={reduced ? { opacity: 0 } : { y: -(g.boxTop + g.boxH + 60), rotate: -7, opacity: 1 }}
        animate={
          flipped
            ? reduced
              ? { opacity: 0 }
              : { y: vh * 0.95, rotate: 5, opacity: 0 }
            : step === 'charge' && !reduced
              ? { y: 0, rotate: [0, -2, 2, -1.5, 1, 0], opacity: 1 }
              : { y: 0, rotate: 0, opacity: 1 }
        }
        transition={
          reduced
            ? fade
            : flipped
              ? { duration: 0.45, ease: [0.5, 0, 0.9, 0.4], opacity: { duration: 0.2, delay: 0.3 } }
              : step === 'charge'
                ? { duration: 0.45, ease: 'easeInOut' }
                : { type: 'spring', stiffness: 300, damping: 17 }
        }
      >
        <motion.i
          className="tkr-po-flap tkr-po-flap-l"
          initial={false}
          animate={{ rotate: opened ? -102 : 0 }}
          transition={reduced ? instant : { type: 'spring', stiffness: 260, damping: 15, delay: 0.36 }}
        >
          <b />
        </motion.i>
        <motion.i
          className="tkr-po-flap tkr-po-flap-r"
          initial={false}
          animate={{ rotate: opened ? 102 : 0 }}
          transition={reduced ? instant : { type: 'spring', stiffness: 260, damping: 15, delay: 0.4 }}
        >
          <b />
        </motion.i>
        <div className="tkr-po-front-face" data-team={showTeam ? '' : undefined}>
          <i className="tkr-po-tape" />
          <motion.i className="tkr-po-slit" initial={false} animate={{ scaleY: opened ? 1 : 0 }} transition={reduced ? instant : { duration: 0.27, ease: EASE }} />
          <span className="tkr-po-kit">
            <span className="tkr-mono">kit {kitNumber(pick.seq)}</span>
            <span className="tkr-po-kit-sub">randomiser · this side up</span>
          </span>
          <i className="tkr-po-barcode" />
        </div>
        {!phone && (
          <>
            <motion.i
              className="tkr-dim tkr-dim-h"
              initial={reduced ? false : { scaleX: 0 }}
              animate={{ scaleX: 1, opacity: flipped ? 0 : 1 }}
              transition={reduced ? instant : { duration: 0.36, delay: 0.36, ease: EASE }}
            >
              <span className="tkr-mono">{Math.round(g.boxW / 3.78)} mm</span>
            </motion.i>
            <motion.i
              className="tkr-dim tkr-dim-v"
              initial={reduced ? false : { scaleY: 0 }}
              animate={{ scaleY: 1, opacity: flipped ? 0 : 1 }}
              transition={reduced ? instant : { duration: 0.36, delay: 0.45, ease: EASE }}
            />
          </>
        )}
      </motion.div>

      {/* land: a hand-drawn arrow from the player to the team (stage) */}
      {!phone && landed && <Arrow from={{ x: g.cx + g.cardW / 2 + vw * 0.008, y: g.cy - g.cardH * 0.06 }} to={{ x: vw * 0.665, y: g.cy - g.cardH / 2 + vh * 0.13 }} reduced={reduced} />}

      <canvas ref={canvasRef} className="tkr-confetti" aria-hidden />
    </motion.div>
  );
};

/** A loose pen stroke with an arrow head, drawn on. */
const Arrow: React.FC<{ from: { x: number; y: number }; to: { x: number; y: number }; reduced: boolean }> = ({ from, to, reduced }) => {
  const mx = (from.x + to.x) / 2;
  const my = Math.min(from.y, to.y) - Math.abs(to.x - from.x) * 0.35;
  const ang = Math.atan2(to.y - my, to.x - mx);
  const h = 16;
  const a1 = { x: to.x - h * Math.cos(ang - 0.5), y: to.y - h * Math.sin(ang - 0.5) };
  const a2 = { x: to.x - h * Math.cos(ang + 0.5), y: to.y - h * Math.sin(ang + 0.5) };
  const tr = reduced ? { duration: 0 } : { duration: 0.36, ease: EASE };
  return (
    <svg className="tkr-arrow" aria-hidden>
      <motion.path d={`M ${from.x} ${from.y} Q ${mx} ${my} ${to.x} ${to.y}`} initial={{ pathLength: reduced ? 1 : 0 }} animate={{ pathLength: 1 }} transition={tr} />
      <motion.path
        d={`M ${a1.x} ${a1.y} L ${to.x} ${to.y} L ${a2.x} ${a2.y}`}
        initial={{ pathLength: reduced ? 1 : 0 }}
        animate={{ pathLength: 1 }}
        transition={reduced ? tr : { duration: 0.18, delay: 0.33 }}
      />
    </svg>
  );
};

export default TinkerPackOpening;
