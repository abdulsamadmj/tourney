import React, { useEffect, useRef } from 'react';
import confetti from 'canvas-confetti';
import { motion } from 'motion/react';
import type { DrawVisualProps } from '@/lib/tournament/format/contract';
import { rand } from '@/features/auction/rounds/shared';
import { Roundel, nameK } from '../shared';
import { chase, scarfVars } from '../rounds/bits';
import { HitFlash, crestMotion, drawShowOf, useDrawBeats, useSkipWhenEmpty, type DrawShow } from './beats';
import { splitSlot } from './words';
import '../rounds/rounds.css';
import './tournament.css';

const MAX_BALLS = 12;

/**
 * Home Colours draw reveal, on the stage's three bands (~4.2 s, the shared beats).
 *   shake  the stand's card display: one card per ball left, the LED light chasing across them
 *   pick   one card lights white and holds; the hero band rolls "next ball"
 *   open   the team's scarf unfurls across the hero band in 12 steps, crest and name knitted in
 *   slot   the destination cuts in on the left ("GROUP / B", the white POSITION 4 tag), the white
 *          band chases in underneath ("team → Group B · 4"), confetti from the corners
 *   fly    the bands clear, the crest flies into its slot on the board; land: the hit
 * Reduced motion: the result at once, 150 ms fades.
 */
const HomeDrawReveal: React.FC<DrawVisualProps & { kind: 'group' | 'knockout' }> = ({ kind, ...p }) => {
  const show = drawShowOf(kind, p);
  useSkipWhenEmpty(show, p.onDone);
  if (!show) return null;
  return <Show show={show} variant={p.variant} reduced={p.reducedMotion} onDone={p.onDone} />;
};

export const HomeGroupDrawReveal: React.FC<DrawVisualProps> = p => <HomeDrawReveal kind="group" {...p} />;
export const HomeKnockoutDrawReveal: React.FC<DrawVisualProps> = p => <HomeDrawReveal kind="knockout" {...p} />;

const Show: React.FC<{ show: DrawShow; variant: 'stage' | 'phone'; reduced: boolean; onDone?: () => void }> = ({ show, variant, reduced, onDone }) => {
  const { step, at, fly, leaving, crestRef } = useDrawBeats(show, { variant, reduced, onDone });
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const phone = variant === 'phone';
  const vars = scarfVars(show.team);
  const opened = at('open');
  const slotted = at('slot');
  const flying = at('fly');
  const tag = show.kind === 'group' ? 'Group draw' : 'Knockout draw';
  const where = splitSlot(show.slotMain);
  const crest = crestMotion(fly, opened, reduced);
  const balls = Math.max(1, Math.min(MAX_BALLS, show.balls));
  const cut = reduced ? { initial: { opacity: 0 }, animate: { opacity: 1 }, transition: { duration: 0.15 } } : { initial: { opacity: 0 }, animate: { opacity: 1 }, transition: { duration: 0 } };
  const scarf = chase(reduced, 360);
  const foot = chase(reduced, 240);
  const dest = chase(reduced, 240, 0, 12, 'down');

  // Confetti from the top corners as the destination lands.
  useEffect(() => {
    if (!slotted || reduced || !canvasRef.current) return;
    const fire = confetti.create(canvasRef.current, { resize: true, useWorker: false, disableForReducedMotion: true });
    const base = {
      particleCount: phone ? 40 : 80,
      spread: 62,
      startVelocity: phone ? 38 : 52,
      ticks: 200,
      gravity: 1.1,
      scalar: phone ? 0.9 : 1.1,
      colors: [vars.fill, vars.second, '#FFFFFF'],
      shapes: ['square' as const],
      flat: true,
    };
    void fire({ ...base, angle: -60, origin: { x: 0.03, y: -0.02 } });
    void fire({ ...base, angle: -120, origin: { x: 0.97, y: -0.02 } });
    return () => fire.reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slotted]);

  return (
    <motion.div
      className="hcr hcr-show hct-rv"
      data-variant={variant}
      data-step={step}
      data-reduced={reduced ? '' : undefined}
      data-fly={flying ? '' : undefined}
      data-forced={show.forced ? '' : undefined}
      data-draw-reveal=""
      style={vars.style}
      initial={{ opacity: 0 }}
      animate={{ opacity: leaving ? 0 : 1 }}
      exit={{ opacity: 0, transition: { duration: 0.2 } }}
      transition={{ duration: 0.15 }}
      role="dialog"
      aria-label={`${tag}: ${show.team.name} to ${show.slotMain}, ${show.slotSub}`}
      aria-live="polite"
    >
      <div className="hct-rv-frame">
        <div className="hct-rv-upper">
          <header className="hcr-head">
            <span className="hcr-word">The draw</span>
            <span className="hcr-live">
              <i />
              {tag}
            </span>
            {show.mine && <span className="hct-mine">Your team</span>}
            <span className="hcr-label hcr-head-right">
              Ball {show.number} of {show.total}
            </span>
          </header>

          {/* the stand's card display: one card per ball, the one drawn lights white */}
          <div className="hct-rv-stand" data-on={step === 'shake' && !reduced ? '' : undefined} style={{ '--n': Math.ceil(Math.sqrt(balls * 1.6)) } as React.CSSProperties}>
            {Array.from({ length: balls }, (_, i) => {
              const out = at('pick') && i === (balls * 7 + 3) % balls;
              return (
                <i
                  key={i}
                  className="hct-card"
                  data-out={out && !opened ? '' : undefined}
                  data-dim={at('pick') && !out && !opened ? '' : undefined}
                  data-team={opened ? '' : undefined}
                  style={{ '--i': i, '--d': `${rand(i, 2) * 0.4}s` } as React.CSSProperties}
                >
                  <span>{opened ? '' : '?'}</span>
                </i>
              );
            })}
          </div>

          {/* the destination: the slot, then GROUP / B and the white tag */}
          <div className="hct-rv-left">
            {!slotted ? (
              <div className="hct-rv-wait">
                <span className="hcr-label">{show.kind === 'group' ? 'Group' : 'Tie'}</span>
                <span className="hct-rv-q" data-charge={at('pick') && !reduced ? '' : undefined}>
                  ?
                </span>
              </div>
            ) : (
              <div className={`hct-rv-dest ${dest.className}`} style={dest.style}>
                {show.kicker && <span className="hct-rv-kicker">{show.kicker}</span>}
                <span className="hcr-label hct-rv-destlabel">{where.label || (show.kind === 'group' ? 'Group' : 'Tie')}</span>
                <span className="hct-rv-destbig" data-long={where.big.length > 3 ? '' : undefined}>
                  {where.big}
                </span>
                <span className="hct-rv-spot">{show.slotSub}</span>
              </div>
            )}
          </div>
        </div>

        {/* hero band: the next ball, then the team's scarf */}
        <motion.div
          className="hct-rv-hero"
          initial={reduced ? { opacity: 0 } : { scaleY: 0 }}
          animate={reduced ? { opacity: 1 } : { scaleY: 1 }}
          transition={reduced ? { duration: 0.15 } : { duration: 0.16, ease: [0.25, 1, 0.35, 1], delay: 0.1 }}
        >
          <div className="hcr-po-draw">
            <svg viewBox="0 0 100 100" className="hcr-po-qroundel" aria-hidden>
              <circle cx="50" cy="50" r="50" fill="#FFFFFF" />
              <circle cx="50" cy="50" r="44" fill="#181716" />
              <text x="50" y="52" dominantBaseline="central" textAnchor="middle" fontFamily="var(--font-display)" fontWeight={900} fontSize={52} fill="#FFFFFF">
                ?
              </text>
            </svg>
            <span className="hcr-po-drawword">{at('pick') ? 'Ball out' : 'Next ball'}</span>
            <span className="hcr-label hcr-po-drawlabel">
              {show.balls} in the pot{show.sub ? ` · ${show.sub}` : ''}
            </span>
            {at('pick') && !opened && !reduced && <i className="hcr-po-roll" />}
          </div>
          {opened && (
            <div className={`hcr-scarf ${scarf.className}`} style={scarf.style}>
              <i className="hcr-fringe hcr-fringe-l" />
              <i className="hcr-fringe hcr-fringe-r" />
              <div className="hcr-scarf-body">
                <span className="hct-rv-crestgap" aria-hidden />
                <span className="hcr-scarf-name" style={{ '--k': nameK(show.team.name, 13, 17) } as React.CSSProperties}>
                  {show.team.name}
                </span>
                <span className="hcr-scarf-label">{show.sub ?? 'Drawn'}</span>
              </div>
            </div>
          )}
        </motion.div>

        {/* foot band: "team → Group B · 4" on white */}
        <div className="hcr-po-foot hct-rv-foot">
          <span className="hcr-label">{tag}</span>
          <span className="hcr-label">
            Ball {show.number} of {show.total}
          </span>
          {slotted && (
            <div className={`hcr-po-white ${foot.className}`} style={foot.style}>
              <span className="hcr-po-white-text">
                <b>{show.team.name}</b>
                <span className="hcr-po-to">
                  <span className="hcr-po-arrow">→</span> <b>{show.slotMain}</b>
                </span>
              </span>
              <span className="hcr-po-white-free">{show.slotSub}</span>
            </div>
          )}
        </div>
      </div>

      <motion.div ref={crestRef} className="hct-rv-crest" initial={false} animate={crest.animate} transition={crest.transition}>
        <Roundel team={show.team} ring />
      </motion.div>
      <canvas ref={canvasRef} className="hcr-confetti" aria-hidden />
      <HitFlash fly={fly} on={step === 'land'} className="hct-hit" />
    </motion.div>
  );
};
