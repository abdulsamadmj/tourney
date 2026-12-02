import React, { useEffect, useState } from 'react';
import { dataService } from '@/lib/supabase/dataService';
import { useAuth } from '@/features/authentication/AuthContext';
import type { Match, Team } from '@/types/database.types';
import { Scoreboard } from '@/components/ui/Scoreboard';
import { AlertCircle } from 'lucide-react';

export const CaptainFixturesPage: React.FC = () => {
  const { profile } = useAuth();
  const [team, setTeam] = useState<Team | null>(null);
  const [matches, setMatches] = useState<Match[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const loadFixtures = async () => {
      try {
        setLoading(true);
        setError(null);
        const { tournament } = await dataService.getTournament();
        const [teams, allMatches] = await Promise.all([
          dataService.getTeams(tournament.id),
          dataService.getMatches(tournament.id),
        ]);

        const myTeam = teams.find((t) => t.captain_user_id === profile?.id);
        if (!myTeam) {
          setError('No team is assigned to your captain account. Please contact the tournament administrator.');
          return;
        }
        setTeam(myTeam);

        const filtered = allMatches.filter(
          (m) => m.home_team_id === myTeam.id || m.away_team_id === myTeam.id
        );
        setMatches(filtered);
      } catch (err: any) {
        console.error('Failed to load captain fixtures', err);
        setError(err?.message ?? 'Failed to load fixtures. Please try again.');
      } finally {
        setLoading(false);
      }
    };
    loadFixtures();
  }, [profile]);

  if (loading) {
    return (
      <div className="py-20 flex flex-col items-center justify-center gap-3">
        <div className="w-10 h-10 rounded-full border-2 border-line border-t-accent animate-spin" />
        <p className="text-muted font-mono text-xs uppercase tracking-widest">Loading Matches...</p>
      </div>
    );
  }

  if (error || !team) {
    return (
      <div className="py-20 flex flex-col items-center justify-center gap-4">
        <div className="tf-panel p-4 max-w-md flex items-start gap-3 border-l-4 border-l-bad">
          <AlertCircle className="w-5 h-5 text-bad flex-shrink-0 mt-0.5" />
          <div className="text-left">
            <p className="text-bad font-semibold text-sm">Unable to load fixtures</p>
            <p className="text-muted text-xs mt-1">{error ?? 'No team assigned.'}</p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header row */}
      <div>
        <h1 className="tf-page-title font-display text-ink text-2xl font-bold tracking-tight">
          {team.name} Match Schedule
        </h1>
        <p className="text-xs sm:text-sm text-muted mt-1">
          Sequential fixtures, live scores, and progression stages for your club on Turf 1.
        </p>
      </div>

      <div className="space-y-3">
        {matches.map((m) => (
          <Scoreboard key={m.id} match={m} />
        ))}

        {matches.length === 0 && (
          <div className="tf-panel py-16 text-center text-muted text-sm">
            No matches scheduled for your team yet.
          </div>
        )}
      </div>
    </div>
  );
};
