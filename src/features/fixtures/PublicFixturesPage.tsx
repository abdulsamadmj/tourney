import React, { useEffect, useState } from 'react';
import { dataService } from '@/lib/supabase/dataService';
import type { Match } from '@/types/database.types';
import { Scoreboard } from '@/components/ui/Scoreboard';
import { Calendar } from 'lucide-react';

export const PublicFixturesPage: React.FC = () => {
  const [matches, setMatches] = useState<Match[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<'all' | 'live' | 'upcoming' | 'completed'>('all');

  useEffect(() => {
    const fetchMatches = async () => {
      try {
        setLoading(true);
        const { tournament } = await dataService.getTournament();
        const matchesData = await dataService.getMatches(tournament.id);
        setMatches(matchesData);
      } catch (err) {
        console.error('Failed to load fixtures', err);
      } finally {
        setLoading(false);
      }
    };
    fetchMatches();
  }, []);

  const filteredMatches = matches.filter((m) => {
    if (filter === 'live') return m.status === 'live';
    if (filter === 'upcoming') return m.status === 'scheduled';
    if (filter === 'completed') return m.status === 'completed';
    return true;
  });

  if (loading) {
    return (
      <div className="py-24 flex flex-col items-center justify-center">
        <div className="w-12 h-12 rounded-full border-4 border-emerald-600/20 border-t-emerald-600 animate-spin mb-4" />
        <p className="text-slate-500 font-mono text-xs uppercase tracking-widest">Loading Tournament Schedule...</p>
      </div>
    );
  }

  return (
    <div className="space-y-8">
      {/* Header Banner */}
      <div className="rounded-3xl bg-white border border-slate-200 p-6 sm:p-8 shadow-xs">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-mono mb-2">
              <Calendar className="w-3.5 h-3.5" />
              Sequential Single-Turf Schedule
            </div>
            <h1 className="text-2xl sm:text-4xl font-black font-display text-slate-900 tracking-tight">
              Fixtures & Results
            </h1>
            <p className="text-xs sm:text-sm text-slate-500 mt-1 max-w-xl">
              Follow all matches, live scores, goal scorers, and knockout stages on Turf 1.
            </p>
          </div>

          {/* Filter Pills */}
          <div className="flex items-center gap-2 bg-slate-100 p-1.5 rounded-2xl border border-slate-200 self-start sm:self-center">
            {(['all', 'live', 'upcoming', 'completed'] as const).map((f) => (
              <button
                key={f}
                onClick={() => setFilter(f)}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold font-display uppercase tracking-wider transition-all cursor-pointer ${
                  filter === f
                    ? 'bg-emerald-600 text-white font-bold shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {f}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Match Cards List */}
      <div className="space-y-4">
        {filteredMatches.map((match) => (
          <Scoreboard key={match.id} match={match} />
        ))}

        {filteredMatches.length === 0 && (
          <div className="py-20 text-center text-slate-500 text-sm bg-white border border-slate-200 rounded-3xl">
            No matches found in the "{filter}" category.
          </div>
        )}
      </div>
    </div>
  );
};
