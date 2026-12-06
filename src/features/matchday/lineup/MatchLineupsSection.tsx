import React from 'react';
import { Link } from 'react-router-dom';
import { Pencil } from 'lucide-react';
import { Crest } from '@/components/ui/Crest';
import type { Team } from '@/types/database.types';
import { sideName, type FormatMatch } from '@/features/tournament/bracket/labels';
import { LineupPitch } from './LineupPitch';
import { useMatchLineups } from './useMatchLineups';
import { PitchMarkings } from './pitchParts';

/**
 * Both teams' lineups of a match, read-only, side by side (stacked on phones). Public match page
 * and the admin match page (`editHref` adds an edit link per team). Hidden on the public page
 * until a captain has set one; admins always see it.
 */
export const MatchLineupsSection: React.FC<{
  match: FormatMatch;
  teams: Team[];
  editHref?: (teamId: string) => string;
  className?: string;
}> = ({ match, teams, editHref, className = '' }) => {
  const { data } = useMatchLineups(match.id);
  if (!data) return null;
  const any = !!(data.home?.starters.length || data.home?.bench.length || data.away?.starters.length || data.away?.bench.length);
  if (!any && !editHref) return null;

  const sides = (['home', 'away'] as const).map(side => {
    const teamId = side === 'home' ? match.home_team_id : match.away_team_id;
    const team = teams.find(t => t.id === teamId) ?? (side === 'home' ? match.home_team : match.away_team) ?? null;
    return { side, teamId, team, lineup: side === 'home' ? data.home : data.away };
  });

  return (
    <section className={`tf-panel p-4 sm:p-6 ${className}`} aria-label="Lineups" data-testid="match-lineups">
      <h2 className="tf-label text-ink flex items-center gap-3 mb-4">
        Lineups
        <span className="h-px flex-1 bg-line" aria-hidden />
        <span className="tabular-nums">{data.players_on_field} a side</span>
      </h2>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 sm:gap-8">
        {sides.map(({ side, teamId, team, lineup }) => (
          <div key={side} className="flex flex-col gap-3 min-w-0 items-center">
            <div className="flex items-center gap-2.5 w-full max-w-[380px] min-w-0">
              {team && <Crest team={team} size={28} />}
              <div className="min-w-0 flex-1">
                <div className="font-semibold text-sm text-ink truncate">{team?.name ?? sideName(match, side)}</div>
                <div className="text-[11px] text-muted uppercase tracking-widest">
                  {side === 'home' ? 'Home' : 'Away'}
                  {lineup?.shape ? ` · ${lineup.shape}` : ''}
                </div>
              </div>
              {editHref && teamId && (
                <Link to={editHref(teamId)} className="tf-btn tf-btn-sm tf-btn-quiet" data-testid="edit-lineup">
                  <Pencil /> Edit
                </Link>
              )}
            </div>
            <div className="w-full max-w-[380px]">
              {lineup && (lineup.starters.length || lineup.bench.length) ? (
                <LineupPitch lineup={lineup} players={data.players} teamColor={team?.primary_color} variant="page" showShape={false} label={`${team?.name ?? 'Team'} lineup`} />
              ) : (
                <div className="lu-root" style={{ opacity: 0.55 }}>
                  <div className="lu-pitch">
                    <PitchMarkings />
                    <div className="lu-empty">{teamId ? 'Lineup not announced yet' : 'Decided by an earlier match'}</div>
                  </div>
                </div>
              )}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
};

export default MatchLineupsSection;
