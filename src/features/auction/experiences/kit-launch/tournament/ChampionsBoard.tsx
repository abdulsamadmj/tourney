import React, { useEffect } from 'react';
import { motion } from 'motion/react';
import type { StageBoardProps } from '@/lib/tournament/format/contract';
import { useSfxState } from '@/lib/sfx';
import { asTeam, boardAttrs } from '@/features/tournament/live/visuals/shared';
import { podiumOf } from '@/features/tournament/live/visuals/model';
import { playChampions } from '@/features/tournament/live/visuals/sfx';
import { Crest, EASE, OPEN, PUNCH, SHUT, fillOf, inkOn } from '../shared';
import { Hanger, Shirt } from '../rounds/Shirt';
import { Flashbulbs } from './Reveal';
import './tournament.css';

/**
 * Kit Launch champions: the campaign poster of the winners. On the right the champions' colour
 * block with their shirt on its hanger, printed "Champions 1" on the back, under the flashbulbs; on
 * the studio white the crest, the name in the poster's biggest type, then the runners-up and third.
 */
export const KitChampionsBoard: React.FC<StageBoardProps> = ({ variant, matches, teamsById, myTeamId, reducedMotion: reduced }) => {
  const p = podiumOf(matches);
  const champ = p.champion ? teamsById[p.champion] : null;
  const runner = p.runnerUp ? teamsById[p.runnerUp] : null;
  const third = p.third ? teamsById[p.third] : null;
  const { on: sound } = useSfxState();
  const mine = Boolean(champ && champ.id === myTeamId);
  const finalId = matches.find(m => m.code === 'F')?.id ?? champ?.id ?? 'done';
  const t = champ ? asTeam(champ) : null;
  const fill = t ? fillOf(t) : 'var(--ink)';
  const ink = t ? inkOn(fill) : '#fff';

  useEffect(() => {
    if (!champ) return;
    playChampions(finalId, { sound, vibrate: variant === 'phone', mine });
  }, [finalId, champ, sound, variant, mine]);

  const punch = (delay: number) =>
    reduced
      ? { initial: { opacity: 0 }, animate: { opacity: 1 }, transition: { duration: 0.3 } }
      : { initial: { opacity: 0, scale: PUNCH }, animate: { opacity: 1, scale: 1 }, transition: { duration: 0.14, ease: EASE, delay } };

  return (
    <div className="klt-board klt-ch" {...boardAttrs(variant, 'champions')} data-reduced={reduced ? '' : undefined}>
      <motion.section
        className="klt-ch-set"
        style={{ background: fill, color: ink }}
        initial={reduced ? { opacity: 0 } : { clipPath: SHUT }}
        animate={{ clipPath: OPEN, opacity: 1 }}
        transition={reduced ? { duration: 0.3 } : { duration: 0.22, ease: EASE, delay: 0.1 }}
      >
        {t && (
          <motion.div
            className="klt-ch-rig"
            initial={reduced ? { opacity: 0 } : { y: '-80vh' }}
            animate={reduced ? { opacity: 1 } : { y: 0, rotate: [0, 0, 4, -2.5, 1.2, 0] }}
            transition={reduced ? { duration: 0.3 } : { y: { type: 'spring', stiffness: 220, damping: 22, delay: 0.35 }, rotate: { duration: 1.8, delay: 0.35 } }}
          >
            <Hanger className="klt-ch-hanger" />
            <Shirt team={t} face="back" name="Champions" number={1} className="klt-ch-shirt" />
          </motion.div>
        )}
        {!reduced && champ && <Flashbulbs phone={variant === 'phone'} loop />}
      </motion.section>

      <section className="klt-ch-copy">
        <motion.span className="klr-chipblock" {...punch(0.2)}>
          Champions
        </motion.span>
        {champ && t ? (
          <>
            <motion.span className="klt-ch-crest" {...punch(0.5)}>
              <Crest team={t} className="klt-chc" />
            </motion.span>
            <motion.span className="klt-ch-name" {...punch(0.7)} style={{ originX: 0, ['--chars' as string]: Math.max(7, champ.name.length) } as React.CSSProperties}>
              {champ.name}
            </motion.span>
            {mine && <span className="klt-mine">Your team</span>}
          </>
        ) : (
          <span className="klt-ch-name" style={{ ['--chars' as string]: 18 } as React.CSSProperties}>
            Tournament complete
          </span>
        )}

        {(runner || third) && (
          <motion.div className="klt-ch-podium" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.3, delay: reduced ? 0 : 1.2 }}>
            {runner && (
              <div className="klt-ch-place" data-mine={runner.id === myTeamId ? '' : undefined}>
                <span className="klt-ch-rank">Runners-up</span>
                <Crest team={asTeam(runner)} className="klt-cpc" />
                <span className="klt-ch-pname">{runner.name}</span>
              </div>
            )}
            {third && (
              <div className="klt-ch-place" data-mine={third.id === myTeamId ? '' : undefined}>
                <span className="klt-ch-rank">Third place</span>
                <Crest team={asTeam(third)} className="klt-cpc" />
                <span className="klt-ch-pname">{third.name}</span>
              </div>
            )}
          </motion.div>
        )}
      </section>
    </div>
  );
};
