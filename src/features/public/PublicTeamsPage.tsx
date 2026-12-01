import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { dataService } from '@/lib/supabase/dataService';
import type { Team } from '@/types/database.types';
import { Users, ArrowRight } from 'lucide-react';

export const PublicTeamsPage: React.FC = () => {
  const [teams, setTeams] = useState<Team[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const fetchTeams = async () => {
      try {
        setLoading(true);
        const { tournament } = await dataService.getTournament();
        const teamsData = await dataService.getTeams(tournament.id);
        setTeams(teamsData);
      } catch (err) {
        console.error('Failed to load teams', err);
      } finally {
        setLoading(false);
      }
    };
    fetchTeams();
  }, []);

  if (loading) {
    return (
      <div className="py-24 flex flex-col items-center justify-center">
        <div className="w-12 h-12 rounded-full border-4 border-emerald-600/20 border-t-emerald-600 animate-spin mb-4" />
        <p className="text-slate-500 font-mono text-xs uppercase tracking-widest">Loading Teams...</p>
      </div>
    );
  }

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="rounded-3xl bg-white border border-slate-200 p-6 sm:p-8 shadow-xs">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-center text-emerald-700">
            <Users className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-2xl sm:text-4xl font-black font-display text-slate-900 tracking-tight">
              Tournament Teams & Squads
            </h1>
            <p className="text-xs sm:text-sm text-slate-500 mt-1">
              Explore participating clubs, team captains, pre-registered players, and auction acquisitions.
            </p>
          </div>
        </div>
      </div>

      {/* Grid of Teams */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
        {teams.map((team) => {
          const members = team.members || [];
          const wallet = team.wallet;
          const remainingTokens = wallet ? wallet.allocated_tokens - wallet.spent_tokens : 1000;

          return (
            <Link
              key={team.id}
              to={`/teams/${team.id}`}
              className="group rounded-3xl bg-white border border-slate-200 hover:border-emerald-500 transition-all p-6 shadow-xs hover:shadow-md flex flex-col justify-between"
            >
              <div>
                <div className="flex items-center gap-4 mb-5">
                  <div
                    className="w-14 h-14 rounded-2xl bg-slate-100 border-2 overflow-hidden flex items-center justify-center text-xl font-black font-display text-slate-900 shadow-sm flex-shrink-0 group-hover:scale-105 transition-transform"
                    style={{ borderColor: team.primary_color }}
                  >
                    {team.logo_url ? (
                      <img src={team.logo_url} alt={team.name} className="w-full h-full object-cover" />
                    ) : (
                      team.name.charAt(0)
                    )}
                  </div>
                  <div>
                    <h3 className="text-lg font-bold font-display text-slate-900 group-hover:text-emerald-700 transition-colors">
                      {team.name}
                    </h3>
                    <span className="text-xs text-slate-500 font-mono">
                      Captain: {team.captain_user_id ? 'Active' : 'Unassigned'}
                    </span>
                  </div>
                </div>

                {/* Squad Count & Budget */}
                <div className="grid grid-cols-2 gap-3 py-3 px-4 rounded-xl bg-slate-50 border border-slate-200 mb-4">
                  <div>
                    <span className="text-[10px] text-slate-400 font-bold uppercase tracking-wider block">
                      Squad Size
                    </span>
                    <span className="text-sm font-bold font-display text-slate-800">
                      {members.length} <span className="text-xs text-slate-400 font-normal">/ 10</span>
                    </span>
                  </div>

                  <div>
                    <span className="text-[10px] text-slate-400 font-bold uppercase tracking-wider block">
                      Tokens Left
                    </span>
                    <span className="text-sm font-bold font-mono text-emerald-700">
                      {remainingTokens} <span className="text-xs text-slate-400 font-normal">TKN</span>
                    </span>
                  </div>
                </div>
              </div>

              <div className="pt-3 border-t border-slate-100 flex items-center justify-between text-xs font-bold font-display text-emerald-700 uppercase tracking-wider">
                <span>View Full Squad</span>
                <ArrowRight className="w-4 h-4 group-hover:translate-x-1 transition-transform" />
              </div>
            </Link>
          );
        })}
      </div>
    </div>
  );
};
