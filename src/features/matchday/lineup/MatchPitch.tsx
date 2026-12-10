import React, { useRef } from 'react';
import type { Lineup } from '@/lib/matchday/contract';
import type { MatchStats } from './stats';
import { PitchMarkings, PlayerFace, shortName, teamPaint, tokenSize, useBoxSize, type PitchPlayer } from './pitchParts';

/**
 * Both teams on one full pitch, as the captains set them: each lineup is drawn in its own half
 * (lineups are placed on a half pitch in the editor: y 0 at the halfway line, 1 at the own goal).
 * Home defends the bottom goal; away is turned round in the top half (x mirrored, as seen from the
 * stand). For the "Up next" moment and anywhere a match's two lineups are shown together.
 */
export interface MatchPitchProps {
  home: Lineup | null;
  away: Lineup | null;
  players: Record<string, PitchPlayer>;
  homeColor?: string | null;
  awayColor?: string | null;
  className?: string;
  label?: string;
  /** Goals, assists and cards (badges on the tokens). */
  stats?: MatchStats | null;
  /** Each team's captain: their "C" when a lineup names no captain of its own. */
  homeCaptainId?: string | null;
  awayCaptainId?: string | null;
}

/** Fraction of the full pitch box (68 x 105) for a half-pitch spot. Pure. */
export function matchView(x: number, y: number, side: 'home' | 'away'): { left: number; top: number } {
  const INSET_X = 0.09;
  const left = INSET_X + (side === 'home' ? x : 1 - x) * (1 - 2 * INSET_X);
  // the half's grass runs 50 units from the halfway line (52.5); keep tokens off both lines
  const depth = 3.5 + y * 43;
  const top = (side === 'home' ? 52.5 + depth : 52.5 - depth) / 105;
  return { left, top };
}

export function MatchPitch({ home, away, players, homeColor, awayColor, className = '', label, stats, homeCaptainId, awayCaptainId }: MatchPitchProps) {
  const ref = useRef<HTMLDivElement>(null);
  const { width } = useBoxSize(ref);
  const sides = [
    { side: 'home' as const, lineup: home, color: homeColor, captain: home?.captain_player_id ?? homeCaptainId ?? null },
    { side: 'away' as const, lineup: away, color: awayColor, captain: away?.captain_player_id ?? awayCaptainId ?? null },
  ];
  // Two teams share the pitch: each token about a tenth of its width (a seven fits its half).
  const n = Math.max(home?.starters.length ?? 0, away?.starters.length ?? 0);
  const tok = Math.min(tokenSize(width, n, 'stage'), Math.round(Math.max(22, Math.min(72, width * (n > 9 ? 0.085 : 0.105)))));
  return (
    <figure className={`lu-root lu-match ${className}`} aria-label={label ?? 'Lineups'} data-testid="match-pitch">
      <div
        className="lu-pitch"
        data-area="full"
        ref={ref}
        style={{ '--tok': `${tok}px`, '--lu-home': teamPaint(homeColor)['--lu-team' as never], '--lu-away': teamPaint(awayColor)['--lu-team' as never] } as React.CSSProperties}
      >
        <PitchMarkings area="full" />
        {sides.map(({ side, lineup, color, captain }) =>
          (lineup?.starters ?? [])
            .filter(s => players[s.player_id])
            .map(s => {
              const v = matchView(s.x, s.y, side);
              const p = players[s.player_id];
              return (
                <div key={`${side}:${s.player_id}`} className="lu-tok" data-side={side} style={{ left: `${(v.left * 100).toFixed(3)}%`, top: `${(v.top * 100).toFixed(3)}%`, ...teamPaint(color) }}>
                  <div className="lu-tok-in">
                    <PlayerFace player={p} captain={captain === s.player_id} stats={stats?.[s.player_id]} />
                    <span className="lu-name">{shortName(p)}</span>
                  </div>
                </div>
              );
            }),
        )}
      </div>
    </figure>
  );
}

export default MatchPitch;
