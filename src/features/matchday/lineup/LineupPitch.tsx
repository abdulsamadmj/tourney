import React, { useEffect, useRef } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import type { Lineup } from '@/lib/matchday/contract';
import { toView } from './editorModel';
import type { MatchStats } from './stats';
import { PitchMarkings, PlayerFace, shortName, teamPaint, tokenSize, useBoxSize, type PitchPlayer } from './pitchParts';

/**
 * A team's lineup on a vertical pitch (read-only), for match pages and the live match screen.
 * Players stand exactly where the captain put them (free x/y, no positions): the bare photo in a
 * circle (else a monogram in the team colour), a short name, the captain's "C". Bench underneath.
 *
 * `variant`: 'page' fills the width it is given; 'phone' the same, tighter; 'stage' fits the pitch
 * and bench inside the parent's height (give the parent a height). `flip` turns the pitch round
 * (the away side on a shared screen: own goal at the top, x mirrored too, as seen from the stand).
 * Returns null without a lineup.
 */
export interface LineupPitchProps {
  lineup: Lineup | null;
  players: Record<string, { id: string; name: string; photo_url?: string | null; jersey_number?: number | null; nickname?: string | null }>;
  teamColor?: string | null;
  variant?: 'stage' | 'phone' | 'page';
  /** Mirror vertically (the away side on a shared pitch). */
  flip?: boolean;
  /** Show the bench row (default true). */
  showBench?: boolean;
  /** Show the shape label on the pitch (default true). */
  showShape?: boolean;
  className?: string;
  /** Accessible name of the figure (default "Lineup"). */
  label?: string;
  /** Goals, assists and cards so far (badges on the tokens). */
  stats?: MatchStats | null;
  /** The team's captain: their "C" when the lineup names no captain of its own. */
  teamCaptainId?: string | null;
}

export function LineupPitch(props: LineupPitchProps) {
  if (!props.lineup) return null;
  return <PitchBody {...props} lineup={props.lineup} />;
}

function PitchBody({ lineup, players, teamColor, variant = 'page', flip = false, showBench = true, showShape = true, className = '', label, stats, teamCaptainId }: LineupPitchProps & { lineup: Lineup }) {
  const captainId = lineup.captain_player_id ?? teamCaptainId ?? null;
  const pitchRef = useRef<HTMLDivElement>(null);
  const { width } = useBoxSize(pitchRef);
  const reduce = useReducedMotion();
  const mounted = useRef(false);
  useEffect(() => {
    const t = setTimeout(() => (mounted.current = true), 900);
    return () => clearTimeout(t);
  }, []);

  const starters = lineup.starters.filter(s => players[s.player_id]);
  const bench = lineup.bench.filter(id => players[id]);
  const tok = tokenSize(width, starters.length, variant);
  const benchShown = showBench && bench.length > 0;
  const names = starters.map(s => players[s.player_id]?.name).filter(Boolean);

  return (
    <figure
      className={`lu-root ${className}`}
      data-variant={variant}
      data-no-bench={benchShown ? undefined : ''}
      style={teamPaint(teamColor)}
      aria-label={label ?? 'Lineup'}
      data-testid="lineup-pitch"
    >
      <div className="lu-pitch" ref={pitchRef} data-flip={flip ? '' : undefined} style={{ '--tok': `${tok}px` } as React.CSSProperties}>
        <PitchMarkings />
        {showShape && lineup.shape && <span className="lu-shape">{lineup.shape}</span>}
        {!starters.length && <div className="lu-empty">No starters yet</div>}
        {starters.map((s, i) => {
          const v = toView(flip ? 1 - s.x : s.x, flip ? 1 - s.y : s.y);
          const p = players[s.player_id] as PitchPlayer;
          const pos = { left: `${(v.left * 100).toFixed(3)}%`, top: `${(v.top * 100).toFixed(3)}%` };
          return (
            <motion.div
              key={s.player_id}
              className="lu-tok"
              style={pos}
              initial={reduce ? false : { opacity: 0, scale: 0.4 }}
              animate={{ ...pos, opacity: 1, scale: 1 }}
              transition={reduce ? { duration: 0 } : { type: 'spring', stiffness: 260, damping: 24, delay: mounted.current ? 0 : 0.08 + i * 0.045 }}
              data-player={s.player_id}
            >
              <div className="lu-tok-in">
                <PlayerFace player={p} captain={captainId === s.player_id} stats={stats?.[s.player_id]} />
                <span className="lu-name">{shortName(p)}</span>
              </div>
            </motion.div>
          );
        })}
      </div>
      {benchShown && (
        <div className="lu-bench" aria-label="Bench">
          <span className="lu-bench-label">Bench</span>
          <ul className="lu-bench-list">
            {bench.map(id => {
              const p = players[id] as PitchPlayer;
              return (
                <li key={id} className="lu-bench-item" data-player={id}>
                  <PlayerFace player={p} captain={captainId === id} stats={stats?.[id]} />
                  <span className="lu-name">{shortName(p)}</span>
                </li>
              );
            })}
          </ul>
        </div>
      )}
      <figcaption className="sr-only">
        {names.length ? `Starting: ${names.join(', ')}.` : 'No starters yet.'}
        {bench.length ? ` Bench: ${bench.map(id => players[id]?.name).join(', ')}.` : ''}
      </figcaption>
    </figure>
  );
}

export default LineupPitch;
