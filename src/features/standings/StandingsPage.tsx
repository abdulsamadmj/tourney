import React, { useEffect, useState } from 'react';
import { dataService } from '@/lib/supabase/dataService';
import type { StandingsRow, Match, TournamentSettings } from '@/types/database.types';
import { Trophy, BarChart3, GitFork } from 'lucide-react';

export const StandingsPage: React.FC = () => {
  const [standings, setStandings] = useState<StandingsRow[]>([]);
  const [matches, setMatches] = useState<Match[]>([]);
  const [settings, setSettings] = useState<TournamentSettings | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const fetchData = async () => {
      try {
        setLoading(true);
        const { tournament, settings: s } = await dataService.getTournament();
        setSettings(s);
        const [standingsData, matchesData] = await Promise.all([
          dataService.getStandings(tournament.id),
          dataService.getMatches(tournament.id),
        ]);
        setStandings(standingsData);
        setMatches(matchesData);
      } catch (err) {
        console.error('Failed to load standings', err);
      } finally {
        setLoading(false);
      }
    };
    fetchData();
  }, []);

  if (loading) {
    return (
      <div className="py-24 flex flex-col items-center justify-center">
        <div className="w-12 h-12 rounded-full border-4 border-emerald-600/20 border-t-emerald-600 animate-spin mb-4" />
        <p className="text-slate-500 font-mono text-xs uppercase tracking-widest">Calculating Standings...</p>
      </div>
    );
  }

  const semiFinals = matches.filter((m) => m.stage === 'semi_final');
  const finalMatch = matches.find((m) => m.stage === 'final');

  return (
    <div className="space-y-10">
      {/* Header */}
      <div className="rounded-3xl bg-white border border-slate-200 p-6 sm:p-8 shadow-xs">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-center text-emerald-700">
            <Trophy className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-2xl sm:text-4xl font-black font-display text-slate-900 tracking-tight">
              Tournament Standings & Brackets
            </h1>
            <p className="text-xs sm:text-sm text-slate-500 mt-1">
              Automatic table calculation based on completed matches and configured tie-breaker rules.
            </p>
          </div>
        </div>
      </div>

      {/* 1. POINTS TABLE */}
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold font-display uppercase tracking-wider text-slate-900 flex items-center gap-2">
            <BarChart3 className="w-5 h-5 text-emerald-700" />
            Points Table
          </h2>
          <span className="text-xs text-slate-500 font-mono">
            Rules: Win = {settings?.points_win ?? 3} pts • Draw = {settings?.points_draw ?? 1} pt • Loss = {settings?.points_loss ?? 0}
          </span>
        </div>

        <div className="rounded-2xl bg-white border border-slate-200 shadow-xs overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold font-display uppercase tracking-wider text-slate-600">
                <tr>
                  <th className="py-3.5 px-4 w-12 text-center">Pos</th>
                  <th className="py-3.5 px-4">Club</th>
                  <th className="py-3.5 px-3 text-center">P</th>
                  <th className="py-3.5 px-3 text-center">W</th>
                  <th className="py-3.5 px-3 text-center">D</th>
                  <th className="py-3.5 px-3 text-center">L</th>
                  <th className="py-3.5 px-3 text-center hidden sm:table-cell">GF</th>
                  <th className="py-3.5 px-3 text-center hidden sm:table-cell">GA</th>
                  <th className="py-3.5 px-3 text-center">GD</th>
                  <th className="py-3.5 px-4 text-center font-black text-emerald-700">PTS</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-medium text-slate-800">
                {standings.map((row, idx) => {
                  const isTop2 = idx < (settings?.teams_advancing_per_group ?? 2);
                  return (
                    <tr
                      key={row.team_id}
                      className={`hover:bg-slate-50 transition-colors ${
                        isTop2 ? 'bg-emerald-50/50' : ''
                      }`}
                    >
                      <td className="py-3.5 px-4 text-center font-display font-bold">
                        <span
                          className={`inline-flex items-center justify-center w-6 h-6 rounded-md text-xs ${
                            isTop2 ? 'bg-emerald-100 text-emerald-800 font-bold' : 'text-slate-500'
                          }`}
                        >
                          {idx + 1}
                        </span>
                      </td>

                      <td className="py-3.5 px-4">
                        <div className="flex items-center gap-3">
                          <div className="w-7 h-7 rounded-lg overflow-hidden bg-slate-100 border border-slate-200 flex-shrink-0 flex items-center justify-center font-bold text-xs text-slate-800">
                            {row.team_logo ? (
                              <img src={row.team_logo} alt={row.team_name} className="w-full h-full object-cover" />
                            ) : (
                              row.team_name.charAt(0)
                            )}
                          </div>
                          <span className="font-bold text-slate-900 tracking-tight">{row.team_name}</span>
                        </div>
                      </td>

                      <td className="py-3.5 px-3 text-center font-mono text-slate-600">{row.played}</td>
                      <td className="py-3.5 px-3 text-center font-mono text-emerald-700 font-bold">{row.won}</td>
                      <td className="py-3.5 px-3 text-center font-mono text-amber-700">{row.drawn}</td>
                      <td className="py-3.5 px-3 text-center font-mono text-rose-700">{row.lost}</td>
                      <td className="py-3.5 px-3 text-center font-mono text-slate-500 hidden sm:table-cell">
                        {row.goals_for}
                      </td>
                      <td className="py-3.5 px-3 text-center font-mono text-slate-500 hidden sm:table-cell">
                        {row.goals_against}
                      </td>
                      <td className="py-3.5 px-3 text-center font-mono font-bold text-slate-700">
                        {row.goal_difference > 0 ? `+${row.goal_difference}` : row.goal_difference}
                      </td>
                      <td className="py-3.5 px-4 text-center font-mono font-black text-emerald-700 text-base">
                        {row.points}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* 2. KNOCKOUT BRACKET VISUALIZER */}
      {semiFinals.length > 0 && (
        <div className="space-y-4 pt-4">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-bold font-display uppercase tracking-wider text-slate-900 flex items-center gap-2">
              <GitFork className="w-5 h-5 text-purple-700" />
              Knockout Progression Bracket
            </h2>
            <span className="text-xs text-slate-500 font-mono">Single Turf Sequential Elimination</span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-8 items-center bg-white border border-slate-200 rounded-3xl p-6 sm:p-8 shadow-xs relative">
            {/* SEMI FINALS COLUMN */}
            <div className="space-y-6">
              <h3 className="text-xs font-bold font-display uppercase tracking-wider text-slate-500 mb-2">
                Semi-Finals
              </h3>

              {semiFinals.map((sf) => (
                <div
                  key={sf.id}
                  className="p-4 rounded-2xl bg-slate-50 border border-slate-200 shadow-xs space-y-2 relative"
                >
                  <div className="flex items-center justify-between text-xs text-slate-500 border-b border-slate-200 pb-1.5 mb-2">
                    <span className="font-mono">Match #{sf.match_number}</span>
                    <span className="uppercase font-bold text-emerald-700">{sf.status}</span>
                  </div>

                  {/* Home */}
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-sm text-slate-900">{sf.home_team?.name || 'Winner Group A'}</span>
                    <span className="font-mono font-bold text-emerald-700 text-base">{sf.home_score}</span>
                  </div>

                  {/* Away */}
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-sm text-slate-900">{sf.away_team?.name || 'Runner-up Group B'}</span>
                    <span className="font-mono font-bold text-emerald-700 text-base">{sf.away_score}</span>
                  </div>
                </div>
              ))}
            </div>

            {/* GRAND FINAL COLUMN */}
            <div>
              <h3 className="text-xs font-bold font-display uppercase tracking-wider text-amber-700 mb-2 flex items-center gap-1.5">
                <Trophy className="w-4 h-4 text-amber-600" />
                Grand Final
              </h3>

              {finalMatch ? (
                <div className="p-6 rounded-2xl bg-gradient-to-b from-amber-50/50 via-white to-white border-2 border-amber-300 shadow-sm space-y-4">
                  <div className="flex items-center justify-between text-xs text-amber-800 border-b border-amber-200 pb-2">
                    <span className="font-bold uppercase tracking-wider">Championship Match</span>
                    <span className="font-mono">{finalMatch.venue}</span>
                  </div>

                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="font-black font-display text-base text-slate-900">
                        {finalMatch.home_team?.name || 'Winner Semi-Final 1'}
                      </span>
                      <span className="font-mono font-black text-2xl text-amber-700">
                        {finalMatch.home_score}
                      </span>
                    </div>

                    <div className="flex items-center justify-between">
                      <span className="font-black font-display text-base text-slate-900">
                        {finalMatch.away_team?.name || 'Winner Semi-Final 2'}
                      </span>
                      <span className="font-mono font-black text-2xl text-amber-700">
                        {finalMatch.away_score}
                      </span>
                    </div>
                  </div>

                  {finalMatch.status === 'completed' && finalMatch.winner_team && (
                    <div className="pt-3 border-t border-amber-200 text-center">
                      <span className="text-[10px] text-amber-800 font-bold tracking-widest uppercase block">
                        Champion
                      </span>
                      <span className="text-lg font-black font-display text-slate-900">
                        🏆 {finalMatch.winner_team.name}
                      </span>
                    </div>
                  )}
                </div>
              ) : (
                <div className="p-6 rounded-2xl bg-slate-50 border border-slate-200 text-center text-slate-500 text-xs">
                  Grand Final not generated yet.
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
