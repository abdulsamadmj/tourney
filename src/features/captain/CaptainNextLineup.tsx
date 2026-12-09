import React, { useEffect, useState } from 'react';
import { Navigate } from 'react-router-dom';
import { dataService } from '@/lib/supabase/dataService';
import { useAuth } from '@/features/authentication/AuthContext';
import { useTournamentPath } from '@/features/tournament/TournamentContext';
import { nextTeamMatch } from './nextMatch';

/**
 * /t/:slug/captain/lineup/next: a link that always opens the lineup of the captain's next match
 * (live, else the earliest scheduled), for invite links that open on "Next match lineup" and the
 * captain home. Nothing left to play: their matches.
 */
export const CaptainNextLineup: React.FC = () => {
  const path = useTournamentPath();
  const { profile, captainTeam } = useAuth();
  const [to, setTo] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const { tournament } = await dataService.getTournament();
        const [teams, matches] = await Promise.all([dataService.getTeams(tournament.id), dataService.getMatches(tournament.id)]);
        const team = teams.find(t => t.id === captainTeam?.id) ?? teams.find(t => t.captain_user_id === profile?.id);
        const next = team ? nextTeamMatch(matches, team.id) : null;
        if (!cancelled) setTo(next ? `/captain/fixtures/${next.id}/lineup` : '/captain/fixtures');
      } catch {
        if (!cancelled) setTo('/captain/fixtures');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [profile?.id, captainTeam?.id]);

  if (to) return <Navigate to={path(to)} replace />;
  return (
    <div className="py-20 flex flex-col items-center justify-center gap-3" data-testid="captain-next-lineup">
      <div className="w-10 h-10 rounded-full border-2 border-line border-t-accent animate-spin" />
      <p className="text-muted font-mono text-xs uppercase tracking-widest">Opening your next match…</p>
    </div>
  );
};
