import React from 'react';
import { Link } from 'react-router-dom';
import { Users } from 'lucide-react';
import { useTournamentPath } from '@/features/tournament/TournamentContext';
import type { FormatMatch } from '@/features/tournament/bracket/labels';

/**
 * "Set lineup" next to a fixture (captain and admin fixture lists). Only once both teams are known;
 * a finished match says "Lineup" (captains see it read-only). `compact`: icon only.
 */
export const LineupLink: React.FC<{ match: FormatMatch; sub: string; compact?: boolean }> = ({ match, sub, compact = false }) => {
  const path = useTournamentPath();
  if (!match.home_team_id || !match.away_team_id || match.status === 'cancelled') return null;
  const done = match.status === 'completed';
  const label = done ? 'Lineup' : 'Set lineup';
  return (
    <Link
      to={path(sub)}
      className={`tf-btn tf-btn-sm ${done ? 'tf-btn-quiet' : ''} !h-9 ${compact ? '!px-2' : ''}`}
      aria-label={`${label}: ${match.home_team?.name ?? 'home'} v ${match.away_team?.name ?? 'away'}`}
      title={label}
      data-testid="set-lineup"
    >
      <Users className="h-4 w-4" />
      {!compact && (
        <>
          <span className="sm:hidden">Lineup</span>
          <span className="max-sm:hidden">{label}</span>
        </>
      )}
    </Link>
  );
};

export default LineupLink;
