import React, { useEffect, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { dataService } from '@/lib/supabase/dataService';
import type { Team, Match } from '@/types/database.types';
import { PlayerCard } from '@/components/ui/PlayerCard';
import { Scoreboard } from '@/components/ui/Scoreboard';
import { ArrowLeft, Users, Calendar } from 'lucide-react';

export const PublicTeamDetailsPage: React.FC = () => {
  const { teamId } = useParams<{ teamId: string }>();
  const [team, setTeam] = useState<Team | null>(null);
  const [teamMatches, setTeamMatches] = useState<Match[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const loadTeam = async () => {
      try {
        setLoading(true);
        if (!teamId) return;
        const [teamData, { tournament }] = await Promise.all([
          dataService.getTeam(teamId),
          dataService.getTournament(),
        ]);
        setTeam(teamData);

        const allMatches = await dataService.getMatches(tournament.id);
        const filtered = allMatches.filter(
          (m) => m.home_team_id === teamId || m.away_team_id === teamId
        );
        setTeamMatches(filtered);
      } catch (err) {
        console.error('Failed to load team details', err);
      } finally {
        setLoading(false);
      }
    };
    loadTeam();
  }, [teamId]);

  if (loading) {
    return (
      <div className="py-24 flex flex-col items-center justify-center">
        <div className="w-12 h-12 rounded-full border-4 border-emerald-600/20 border-t-emerald-600 animate-spin mb-4" />
        <p className="text-slate-500 font-mono text-xs uppercase tracking-widest">Loading Club Roster...</p>
      </div>
    );
  }

  if (!team) {
    return (
      <div className="py-24 text-center">
        <p className="text-slate-500 text-sm mb-4">Team not found.</p>
        <Link to="/teams" className="text-emerald-700 font-bold text-xs uppercase font-display">
          ← Back to Teams
        </Link>
      </div>
    );
  }

  const members = team.members || [];

  return (
    <div className="space-y-10">
      <Link
        to="/teams"
        className="inline-flex items-center gap-2 text-xs font-bold font-display uppercase tracking-wider text-slate-500 hover:text-slate-900 transition-colors"
      >
        <ArrowLeft className="w-4 h-4" />
        Back to Teams
      </Link>

      {/* Team Header Banner */}
      <div className="rounded-3xl bg-white border border-slate-200 p-6 sm:p-8 shadow-xs relative overflow-hidden">
        <div className="flex flex-col sm:flex-row items-center sm:items-start gap-6">
          <div
            className="w-24 h-24 rounded-2xl bg-slate-100 border-2 overflow-hidden flex items-center justify-center text-4xl font-black font-display text-slate-900 shadow-md flex-shrink-0"
            style={{ borderColor: team.primary_color }}
          >
            {team.logo_url ? (
              <img src={team.logo_url} alt={team.name} className="w-full h-full object-cover" />
            ) : (
              team.name.charAt(0)
            )}
          </div>

          <div className="flex-1 text-center sm:text-left">
            <h1 className="text-3xl sm:text-4xl font-black font-display text-slate-900 tracking-tight">
              {team.name}
            </h1>
            <p className="text-xs text-slate-500 mt-1">Official Sevens Tournament Roster</p>

            <div className="flex flex-wrap items-center justify-center sm:justify-start gap-4 mt-4 text-xs font-mono">
              <span className="px-3 py-1 rounded-full bg-slate-50 border border-slate-200 text-slate-700">
                Squad: <strong>{members.length} / 10 players</strong>
              </span>
              <span className="px-3 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800">
                Tokens: <strong>{team.wallet ? team.wallet.allocated_tokens - team.wallet.spent_tokens : 1000} TKN</strong>
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* SQUAD ROSTER SECTION */}
      <div className="space-y-6">
        <div>
          <h2 className="text-lg font-bold font-display uppercase tracking-wider text-slate-900 flex items-center gap-2 mb-4">
            <Users className="w-5 h-5 text-emerald-700" />
            Complete Squad ({members.length})
          </h2>

          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-5">
            {members.map((member) => (
              <div key={member.id}>
                {member.player && (
                  <PlayerCard
                    player={member.player}
                    badgeLabel={member.assignment_type.replace('_', ' ')}
                    price={member.acquisition_price > 0 ? member.acquisition_price : undefined}
                  />
                )}
              </div>
            ))}
          </div>

          {members.length === 0 && (
            <p className="text-xs text-slate-500 py-10 text-center">No squad members assigned yet.</p>
          )}
        </div>
      </div>

      {/* TEAM MATCHES FIXTURES */}
      {teamMatches.length > 0 && (
        <div className="space-y-4 pt-4">
          <h2 className="text-lg font-bold font-display uppercase tracking-wider text-slate-900 flex items-center gap-2">
            <Calendar className="w-5 h-5 text-purple-700" />
            Club Fixtures & Results ({teamMatches.length})
          </h2>

          <div className="space-y-4">
            {teamMatches.map((m) => (
              <Scoreboard key={m.id} match={m} />
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
