import React, { useEffect, useRef } from 'react';
import confetti from 'canvas-confetti';
import { motion } from 'motion/react';
import type { StageBoardProps } from '@/lib/tournament/format/contract';
import { useSfxState } from '@/lib/sfx';
import { matchWinner, podiumOf } from '@/features/tournament/live/visuals/model';
import { EASE, EASE_OVER, fillOf, useFitWidth } from '../shared';
import { Sparks } from '../rounds/bits';
import { Hl, Sheet, TCrest, useTeamsBadgePreload } from './parts';
import { playTinkerChampions } from './sfx';

/**
 * Tinker champions: the whole sheet celebrates. "champions" on a mono tag, the crest bare and big
 * with a solder spark, the name in Anton with the lime highlighter, the final's score on a
 * blueprint dimension line, paper squares in the team's colours; runners-up and third as a plain
 * list under it.
 */
export const TinkerChampionsBoard: React.FC<StageBoardProps> = ({ variant, matches, teamsById, myTeamId, reducedMotion: reduced }) => {
  useTeamsBadgePreload(teamsById);
  const p = podiumOf(matches);
  const champ = p.champion ? teamsById[p.champion] : null;
  const runner = p.runnerUp ? teamsById[p.runnerUp] : null;
  const third = p.third ? teamsById[p.third] : null;
  const final = matches.find(m => m.code === 'F') ?? null;
  const { on: sound } = useSfxState();
  const mine = Boolean(champ && champ.id === myTeamId);
  const phone = variant === 'phone';
  const finalId = final?.id ?? champ?.id ?? 'done';
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const nameFit = useFitWidth<HTMLDivElement>([champ?.name, phone]);
  const fill = champ ? fillOf({ name: champ.name, primary_color: champ.primary_color || '#4B5563', secondary_color: champ.secondary_color || '#FFFFFF' }) : '#000000';

  useEffect(() => {
    if (!champ) return;
    playTinkerChampions(finalId, { sound, vibrate: phone, mine });
  }, [finalId, champ, sound, phone, mine]);

  useEffect(() => {
    if (!champ || reduced || !canvasRef.current) return;
    const fire = confetti.create(canvasRef.current, { resize: true, useWorker: false, disableForReducedMotion: true });
    const colors = [fill, champ.secondary_color || '#000000', '#000000', '#FFE816', '#F79CFF'];
    const burst = (x: number, angle: number) =>
      void fire({ particleCount: phone ? 60 : 110, angle, spread: 70, startVelocity: phone ? 42 : 60, ticks: 260, gravity: 1, scalar: phone ? 0.8 : 1.1, shapes: ['square'], colors, origin: { x, y: 0.9 } });
    const t1 = window.setTimeout(() => {
      burst(0.1, 60);
      burst(0.9, 120);
    }, 500);
    const t2 = window.setTimeout(() => void fire({ particleCount: phone ? 50 : 90, spread: 160, startVelocity: 36, ticks: 240, shapes: ['square'], colors, origin: { x: 0.5, y: 0.4 } }), 1100);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      fire.reset();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [champ?.id, reduced]);

  const score =
    final && champ && matchWinner(final) === champ.id
      ? (() => {
          const home = final.home_team_id === champ.id;
          const a = home ? final.home_score : final.away_score;
          const b = home ? final.away_score : final.home_score;
          const pens = final.home_pens != null && final.away_pens != null ? ` (${home ? final.home_pens : final.away_pens}–${home ? final.away_pens : final.home_pens} pens)` : '';
          return `won the final ${a}–${b}${pens}`;
        })()
      : null;
  const fade = { duration: 0.3 };

  return (
    <Sheet variant={variant} kind="champions" what="champions" className="tkt-champ" style={{ '--team': fill } as React.CSSProperties} reduced={reduced}>
      <div className="tkt-ch-lockup">
        {champ ? (
          <>
            <motion.span
              className="tkr-tag tkt-ch-kicker"
              initial={reduced ? { opacity: 0 } : { opacity: 0, rotate: -8, scale: 1.4 }}
              animate={{ opacity: 1, rotate: -3, scale: 1 }}
              transition={reduced ? fade : { duration: 0.36, delay: 0.18, ease: EASE_OVER }}
            >
              champions
            </motion.span>
            <motion.div
              className="tkt-ch-crest"
              initial={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.4, rotate: -10 }}
              animate={{ opacity: 1, scale: 1, rotate: 0 }}
              transition={reduced ? fade : { duration: 0.45, delay: 0.36, ease: EASE_OVER }}
            >
              <TCrest team={champ} size="var(--tkt-ch-crest)" />
              {!reduced && <Sparks count={20} delay={0.6} />}
            </motion.div>
            <div className="tkt-ch-name" ref={nameFit}>
              <motion.div
                className="tkt-ch-name-line"
                data-fit-line=""
                initial={reduced ? { opacity: 0 } : { clipPath: 'inset(100% 0% 0% 0%)', y: '20%' }}
                animate={reduced ? { opacity: 1 } : { clipPath: 'inset(-10% -5% -10% -5%)', y: '0%' }}
                transition={reduced ? fade : { duration: 0.36, delay: 0.72, ease: EASE }}
              >
                <Hl lime delay={1.0} instant={reduced}>
                  {champ.name}
                </Hl>
              </motion.div>
            </div>
            {score && (
              <motion.i
                className="tkr-dim tkr-dim-h tkt-ch-dim"
                initial={reduced ? { opacity: 0 } : { scaleX: 0 }}
                animate={reduced ? { opacity: 1 } : { scaleX: 1 }}
                transition={reduced ? fade : { duration: 0.36, delay: 1.1, ease: EASE }}
              >
                <span className="tkr-mono">{score}</span>
              </motion.i>
            )}
            {mine && <span className="tkr-tag tkt-mine">your team</span>}
          </>
        ) : (
          <div className="tkt-ch-name">
            <div className="tkt-ch-name-line">
              <Hl lime>Tournament complete</Hl>
            </div>
          </div>
        )}
      </div>

      {(runner || third) && (
        <motion.div
          className="tkt-ch-podium"
          initial={{ opacity: 0, y: reduced ? 0 : '2vh' }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.36, delay: reduced ? 0 : 1.4, ease: EASE }}
        >
          {runner && (
            <div className="tkt-ch-place" data-mine={runner.id === myTeamId ? '' : undefined}>
              <span className="tkr-mono tkt-ch-rank">02</span>
              <TCrest team={runner} size="var(--tkt-ch-small)" />
              <span className="tkt-ch-pname">{runner.name}</span>
              <span className="tkr-label">runners-up</span>
            </div>
          )}
          {third && (
            <div className="tkt-ch-place" data-mine={third.id === myTeamId ? '' : undefined}>
              <span className="tkr-mono tkt-ch-rank">03</span>
              <TCrest team={third} size="var(--tkt-ch-small)" />
              <span className="tkt-ch-pname">{third.name}</span>
              <span className="tkr-label">third place</span>
            </div>
          )}
        </motion.div>
      )}
      <canvas ref={canvasRef} className="tkr-confetti tkt-confetti" aria-hidden />
    </Sheet>
  );
};
