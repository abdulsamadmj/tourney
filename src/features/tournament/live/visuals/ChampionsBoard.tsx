import React, { useEffect } from 'react';
import { motion } from 'motion/react';
import type { StageBoardProps } from '@/lib/tournament/format/contract';
import { useSfxState } from '@/lib/sfx';
import { monogram } from '@/features/auction/live/teamIdentity';
import { ShowCrest, paintOf, rand, useShowInk } from '@/features/auction/rounds/shared';
import '@/features/auction/rounds/rounds.css';
import './tournament.css';
import { Crest, asTeam, boardAttrs } from './shared';
import { useBoardCrest } from './DrawBoard';
import { podiumOf } from './model';
import { playChampions } from './sfx';

/**
 * The tournament is over: the champions' lockup in their colours (crest, name, a burst of paper and
 * a roar), the runners-up and third place under it.
 */
export const SharedChampionsBoard: React.FC<StageBoardProps> = ({ variant, matches, teamsById, myTeamId, reducedMotion }) => {
  const p = podiumOf(matches);
  const champ = p.champion ? teamsById[p.champion] : null;
  const runner = p.runnerUp ? teamsById[p.runnerUp] : null;
  const third = p.third ? teamsById[p.third] : null;
  const { dark, light } = useShowInk();
  const paint = paintOf(champ ? asTeam(champ) : null, dark);
  const { on: sound } = useSfxState();
  const mine = Boolean(champ && champ.id === myTeamId);
  const small = useBoardCrest(variant, 0.07, 36);
  const finalId = matches.find(m => m.code === 'F')?.id ?? champ?.id ?? 'done';

  useEffect(() => {
    if (!champ) return;
    playChampions(finalId, { sound, vibrate: variant === 'phone', mine });
  }, [finalId, champ, sound, variant, mine]);

  const style = {
    '--rd-dark': dark,
    '--rd-light': light,
    '--rd-team': paint.fill,
    '--rd-team-2': paint.second,
    '--rd-team-ink': paint.ink,
    '--rd-glow': paint.second,
  } as React.CSSProperties;

  return (
    <div className="tv-board tv-champ" {...boardAttrs(variant, 'champions')} style={style} data-reduced={reducedMotion ? '' : undefined}>
      <div className="rd-layer rd-vignette" />
      <div className="rd-layer dr-flood" />
      <div className="rd-layer dr-rays" />
      {!reducedMotion && champ && <Paper />}

      <div className="tv-ch-lockup">
        {champ ? (
          <>
            <motion.div
              className="tv-ch-kicker rd-label"
              initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: -20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.4, delay: reducedMotion ? 0 : 0.2 }}
            >
              Champions
            </motion.div>
            <motion.div
              initial={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.3, rotate: -12 }}
              animate={{ opacity: 1, scale: 1, rotate: 0 }}
              transition={reducedMotion ? { duration: 0.3 } : { type: 'spring', stiffness: 260, damping: 15, delay: 0.35 }}
            >
              <ShowCrest team={asTeam(champ)} paint={paint} className="tv-ch-crest rd-display" monogram={monogram(champ.name)} />
            </motion.div>
            <motion.div
              className="tv-ch-name rd-display"
              initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 40, scale: 1.3 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              transition={reducedMotion ? { duration: 0.3 } : { type: 'spring', stiffness: 380, damping: 22, delay: 0.75 }}
            >
              {champ.name}
            </motion.div>
            {mine && <div className="dr-mine rd-display">Your team</div>}
          </>
        ) : (
          <div className="tv-ch-name rd-display">Tournament complete</div>
        )}
      </div>

      {(runner || third) && (
        <motion.div
          className="tv-ch-podium"
          initial={{ opacity: 0, y: reducedMotion ? 0 : 30 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5, delay: reducedMotion ? 0 : 1.3 }}
        >
          {runner && (
            <div className="tv-ch-place" data-mine={runner.id === myTeamId ? '' : undefined}>
              <span className="rd-label">Runners-up</span>
              <Crest team={runner} size={small} />
              <span className="rd-display">{runner.name}</span>
            </div>
          )}
          {third && (
            <div className="tv-ch-place" data-mine={third.id === myTeamId ? '' : undefined}>
              <span className="rd-label">Third place</span>
              <Crest team={third} size={small} />
              <span className="rd-display">{third.name}</span>
            </div>
          )}
        </motion.div>
      )}
    </div>
  );
};

/** Paper falling in the champions' colours (loops). */
const Paper: React.FC = () => (
  <div className="tv-paper" aria-hidden>
    {Array.from({ length: 48 }, (_, i) => {
      const style = {
        left: `${rand(i, 11) * 100}%`,
        '--d': `${4 + rand(i, 12) * 4}s`,
        '--delay': `${-rand(i, 13) * 8}s`,
        '--sway': `${(rand(i, 14) - 0.5) * 16}vw`,
        '--spin': `${(rand(i, 15) - 0.5) * 1440}deg`,
        '--c': i % 3 === 0 ? 'var(--rd-team-2)' : i % 3 === 1 ? 'var(--rd-team)' : '#ffffff',
      } as React.CSSProperties;
      return <i key={i} style={style} />;
    })}
  </div>
);
