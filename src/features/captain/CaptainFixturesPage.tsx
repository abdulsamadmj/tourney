import React, { useEffect, useState } from 'react';
import { dataService } from '@/lib/supabase/dataService';
import { useAuth } from '@/features/authentication/AuthContext';
import type { Match, Team } from '@/types/database.types';
import { Scoreboard } from '@/components/ui/Scoreboard';
import { Calendar, AlertCircle } from 'lucide-react';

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
      <div className="py-20 flex flex-col items-center justify-center">
        <div className="w-12 h-12 rounded-full border-4 border-cyan-600/20 border-t-cyan-600 animate-spin mb-4" />
        <p className="text-slate-500 font-mono text-xs uppercase tracking-widest">Loading Matches...</p>
      </div>
    );
  }

  if (error || !team) {
    return (
      <div className="py-20 flex flex-col items-center justify-center gap-4">
        <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200 max-w-md text-center flex items-start gap-3">
          <AlertCircle className="w-5 h-5 text-rose-600 flex-shrink-0 mt-0.5" />
          <div className="text-left">
            <p className="text-rose-800 font-semibold text-sm">Unable to load fixtures</p>
            <p className="text-rose-600 text-xs mt-1">{error ?? 'No team assigned.'}</p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div>
        <h1 className="text-2xl font-black font-display text-slate-900 tracking-tight flex items-center gap-2.5">
          <Calendar className="w-6 h-6 text-cyan-600" />
          {team.name} Match Schedule
        </h1>
        <p className="text-xs sm:text-sm text-slate-500 mt-1">
          Sequential fixtures, live scores, and progression stages for your club on Turf 1.
        </p>
      </div>

      <div className="space-y-4">
        {matches.map((m) => (
          <Scoreboard key={m.id} match={m} />
        ))}

        {matches.length === 0 && (
          <div className="py-20 text-center text-slate-500 text-sm bg-white border border-slate-200 rounded-3xl">
            No matches scheduled for your team yet.
          </div>
        )}
      </div>
    </div>
  );
};
