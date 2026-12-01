import React, { useEffect, useState } from 'react';
import { dataService } from '@/lib/supabase/dataService';
import { useAuth } from '@/features/authentication/AuthContext';
import type { Team } from '@/types/database.types';
import { PlayerCard } from '@/components/ui/PlayerCard';
import { Users, AlertCircle } from 'lucide-react';

export const CaptainSquadPage: React.FC = () => {
  const { profile } = useAuth();
  const [team, setTeam] = useState<Team | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const fetchTeam = async () => {
      try {
        setLoading(true);
        setError(null);
        const { tournament } = await dataService.getTournament();
        const teams = await dataService.getTeams(tournament.id);
        const myTeam = teams.find((t) => t.captain_user_id === profile?.id);
        if (!myTeam) {
          setError('No team is assigned to your captain account. Please contact the tournament administrator.');
          return;
        }
        setTeam(myTeam);
      } catch (err: any) {
        console.error('Failed to load squad', err);
        setError(err?.message ?? 'Failed to load squad. Please try again.');
      } finally {
        setLoading(false);
      }
    };
    fetchTeam();
  }, [profile]);

  if (loading) {
    return (
      <div className="py-20 flex flex-col items-center justify-center">
        <div className="w-12 h-12 rounded-full border-4 border-cyan-600/20 border-t-cyan-600 animate-spin mb-4" />
        <p className="text-slate-500 font-mono text-xs uppercase tracking-widest">Loading Squad...</p>
      </div>
    );
  }

  if (error || !team) {
    return (
      <div className="py-20 flex flex-col items-center justify-center gap-4">
        <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200 max-w-md text-center flex items-start gap-3">
          <AlertCircle className="w-5 h-5 text-rose-600 flex-shrink-0 mt-0.5" />
          <div className="text-left">
            <p className="text-rose-800 font-semibold text-sm">Unable to load squad</p>
            <p className="text-rose-600 text-xs mt-1">{error ?? 'No team assigned.'}</p>
          </div>
        </div>
      </div>
    );
  }

  const members = team.members || [];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black font-display text-slate-900 tracking-tight flex items-center gap-2.5">
            <Users className="w-6 h-6 text-cyan-600" />
            {team.name} Squad
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 mt-1">
            Roster of pre-registered players and talent acquired through live auction bidding.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <span className="px-3 py-1.5 rounded-xl bg-white border border-slate-200 text-xs font-mono text-slate-700 shadow-xs">
            Total Squad: <strong className="text-slate-900">{members.length} / 10</strong>
          </span>
          <span className="px-3 py-1.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-mono text-emerald-800 shadow-xs">
            Budget Left: <strong>{team.wallet ? team.wallet.allocated_tokens - team.wallet.spent_tokens : 1000} TKN</strong>
          </span>
        </div>
      </div>

      {/* Squad Cards Grid */}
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
        <div className="py-20 text-center text-slate-500 text-sm bg-white border border-slate-200 rounded-3xl">
          No squad members assigned yet.
        </div>
      )}
    </div>
  );
};
