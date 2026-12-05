import React, { useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import type { PlayerPosition } from '@/types/database.types';
import type { PackOpeningProps } from '../../../rounds/contract';
import { packAtLeast, packPlan, PACK_STEPS, type PackStep } from '../../../rounds/timing';
import { setRoundsBusy } from '../../../rounds/busy';
import { POS_SHORT, POS_WORD } from '../../../rounds/shared';
import { Chip, RollSwap, fillOf, glue, inkOn, nameK, splitName } from '../shared';
import { preloadPitSamples } from '../sfx';
import { playPitPack } from './sfx';
import { fmtStop, packRadio } from './util';
import './rounds.css';
import { stageClearTimeout, stagePerfNow, stageTimeout } from '../../../live/stageClock';

/**
 * Pit Wall pack opening: the pick as a pit stop (~5.4 s, the shared packPlan beats).
 * drop      cells roll in: the pit-stop tower (S1 position, S2 team, S3 driver), the stationary
 *           clock starts, the gantry is dark; radio: "Box box".
 * charge    the five start lights come on one by one, a pip each.
 * position  S1 goes purple: the position (DEF / Defender).
 * flood     lights out: the gantry goes dark and the team-colour panel opens out of it; S2 purple.
 * flip      the photo cell wipes open with the driver's name rolling in; S3 purple.
 * land      the stationary clock stops (purple), the red rule flashes, team radio: "Vance is in".
 * Phone: one column (panel, photo, tower, radio) with vibration. Reduced motion: fades only.
 */
export const PitWallPackOpening: React.FC<PackOpeningProps> = ({ pick, player, team, variant, label, reducedMotion: reduced, sound, onDone }) => {
  const [step, setStep] = useState<PackStep>('drop');
  const [leaving, setLeaving] = useState(false);
  const doneRef = useRef(onDone);
  doneRef.current = onDone;
  const key = `${pick.seq}@${pick.at}`;
  const phone = variant === 'phone';
  const plan = packPlan(reduced);
  const clockRef = useRef<HTMLSpanElement>(null);

  useEffect(preloadPitSamples, []);

  useEffect(() => {
    const p = packPlan(reduced);
    setRoundsBusy(`pw-po:${key}`, true);
    setStep('drop');
    setLeaving(false);
    const timers = PACK_STEPS.slice(1).map(s => stageTimeout(() => setStep(s), p.at[s]));
    timers.push(stageTimeout(() => setLeaving(true), p.end - 300));
    timers.push(
      stageTimeout(() => {
        setRoundsBusy(`pw-po:${key}`, false);
        doneRef.current?.();
      }, p.end)
    );
    return () => {
      timers.forEach(t => stageClearTimeout(t));
      setRoundsBusy(`pw-po:${key}`, false);
    };
  }, [key, reduced]);

  useEffect(() => {
    playPitPack(step, key, { sound, vibrate: phone });
  }, [step, key, sound, phone]);

  const landed = packAtLeast(step, 'land');
  // Stationary clock: runs from the drop, stops on the land beat (written straight to the DOM).
  useEffect(() => {
    const el = clockRef.current;
    if (!el) return;
    if (landed || reduced) {
      el.textContent = landed ? fmtStop(plan.at.land - plan.at.drop) : '0.00';
      return;
    }
    const t0 = stagePerfNow();
    let raf = 0;
    const tick = () => {
      el.textContent = fmtStop(stagePerfNow() - t0);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [landed, reduced, key]);

  const pos = (player.position ?? 'ALL_ROUNDER') as PlayerPosition;
  const { first, last } = splitName(player.full_name);
  const fill = fillOf(team);
  const ink = inkOn(fill);
  const radio = packRadio(step, { surname: last || player.full_name, posWord: POS_WORD[pos], team: team.name });
  const on = (s: PackStep) => (packAtLeast(step, s) ? '' : undefined);

  const sector = (k: string, name: string, at: PackStep, value: React.ReactNode, i: number) => (
    <div className="pwr-cell pwr-sec" data-on={on(at)} style={{ '--i': i } as React.CSSProperties}>
      <div className="pwr-in">
        <span className="pwr-sec-k">{k}</span>
        <div className="pwr-sec-txt">
          <span className="pw-label">{name}</span>
          <span className="pwr-r">
            <span className="pwr-r-in pwr-sec-val">{value}</span>
          </span>
        </div>
        <i className="pwr-sec-bar" />
      </div>
    </div>
  );

  return (
    <motion.div
      className="pwr-show pwr-po"
      data-variant={variant}
      data-step={step}
      data-charge={on('charge')}
      data-pos={on('position')}
      data-team={on('flood')}
      data-photo={on('flip')}
      data-land={on('land')}
      data-reduced={reduced ? '' : undefined}
      data-pack-opening=""
      initial={{ opacity: 1 }}
      animate={{ opacity: leaving ? 0 : 1 }}
      transition={{ duration: leaving ? 0.25 : 0.15, ease: 'linear' }}
      role="dialog"
      aria-label={`Pack opened: ${player.full_name} to ${team.name}`}
      aria-live="polite"
    >
      {/* header strip */}
      <div className="pwr-cell pwr-head" style={{ '--i': 0 } as React.CSSProperties}>
        <div className="pwr-in">
          <span className="pwr-wordmark">Randomiser</span>
          <span className="pw-live">
            <span className="pw-live-dot" data-on="" />
            <span className="pw-label" style={{ color: 'var(--ink)' }}>Pit stop</span>
          </span>
          <span className="pwr-sp" />
          {label && <span className="pwr-head-meta">{label}</span>}
        </div>
      </div>

      {/* pit-stop tower */}
      <div className="pwr-tower">
        <div className="pwr-cell pwr-lights" style={{ '--i': 1 } as React.CSSProperties}>
          <div className="pwr-in">
            <span className="pw-label">Lights</span>
            <span className="pwr-dots">
              {[0, 1, 2, 3, 4].map(k => (
                <i key={k} className="pwr-light" style={{ '--k': k } as React.CSSProperties} />
              ))}
            </span>
          </div>
        </div>
        {sector('S1', 'Position', 'position', <><b>{POS_SHORT[pos]}</b><small>{POS_WORD[pos]}</small></>, 2)}
        {sector('S2', 'Team', 'flood', <><Chip team={team} className="pwr-sec-chip" /><b style={{ '--k': nameK(team.name, 11, 15) } as React.CSSProperties}>{glue(team.name)}</b></>, 3)}
        {sector('S3', 'Driver', 'flip', <b style={{ '--k': nameK(last, 9, 12) } as React.CSSProperties}>{last}</b>, 4)}
        <div className="pwr-cell pwr-stop" data-on={on('land')} style={{ '--i': 5 } as React.CSSProperties}>
          <div className="pwr-in">
            <span className="pw-label">{landed ? 'Stop time' : 'Stationary'}</span>
            <span className="pwr-stop-num">
              <span ref={clockRef}>0.00</span>
              <small>s</small>
            </span>
          </div>
        </div>
      </div>

      {/* the box: gantry, then the team panel and the driver */}
      <div className="pwr-cell pwr-main" style={{ '--i': 2 } as React.CSSProperties}>
        <div className="pwr-in">
          <span className="pwr-boxword" aria-hidden>Box box</span>
          <div className="pwr-gantry" aria-hidden>
            {[0, 1, 2, 3, 4].map(k => (
              <span key={k} className="pwr-pod">
                <i className="pwr-light" style={{ '--k': k } as React.CSSProperties} />
                <i className="pwr-light" style={{ '--k': k } as React.CSSProperties} />
              </span>
            ))}
          </div>
          <div className="pwr-team" style={{ background: fill, color: ink }}>
            <span className="pwr-r">
              <span className="pwr-r-in pw-label" style={{ color: ink, letterSpacing: '0.3em' }}>Joins</span>
            </span>
            <span className="pwr-r">
              <span className="pwr-r-in" style={{ transitionDelay: '60ms' }}>
                <Chip team={team} className="pwr-team-chip" style={{ boxShadow: `inset 0 0 0 0.06em ${ink === '#FFFFFF' ? 'rgb(255 255 255 / .9)' : 'rgb(17 18 19 / .85)'}` }} />
              </span>
            </span>
            <span className="pwr-r">
              <span className="pwr-r-in pwr-team-name" style={{ '--k': nameK(team.name, 11, 15), transitionDelay: '120ms' } as React.CSSProperties}>
                {glue(team.name)}
              </span>
            </span>
          </div>
          <div className="pwr-photo">
            {player.photo_url ? <img src={player.photo_url} alt="" draggable={false} /> : <div className="pw-photo-fallback">{(player.full_name || '?').charAt(0)}</div>}
            <div className="pwr-photo-fade" />
            <span className="pwr-plate">{POS_SHORT[pos]}</span>
            <div className="pwr-name">
              {(player.nickname || first) && (
                <span className="pwr-r">
                  <span className="pwr-r-in pwr-first" style={{ transitionDelay: '160ms' }}>{player.nickname ? `“${player.nickname}”` : first}</span>
                </span>
              )}
              <span className="pwr-r">
                <span className="pwr-r-in pwr-sur" style={{ '--k': nameK(last, 9, 13), transitionDelay: '220ms' } as React.CSSProperties}>{last}</span>
              </span>
              <div className="pw-rule pwr-rule">
                <i />
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* team radio */}
      <div className="pwr-cell pwr-radio" style={{ '--i': 6 } as React.CSSProperties}>
        <div className="pwr-in">
          <span className="pw-tick" style={{ background: packAtLeast(step, 'flip') ? team.primary_color || fill : 'var(--accent)' }} />
          <span className="pwr-radio-from">
            <span className="pw-label">Team radio</span>
            <b>{radio.from}</b>
          </span>
          <RollSwap k={radio.text} reduced={reduced} className="pwr-radio-text">
            <span>“{radio.text}”</span>
          </RollSwap>
          <span className="pwr-wave" aria-hidden>
            {Array.from({ length: 9 }, (_, k) => (
              <i key={`${radio.text}-${k}`} style={{ '--k': k } as React.CSSProperties} />
            ))}
          </span>
        </div>
      </div>
    </motion.div>
  );
};

export default PitWallPackOpening;
