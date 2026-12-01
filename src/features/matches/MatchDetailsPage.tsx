import React, { useEffect, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { dataService } from '@/lib/supabase/dataService';
import type { Match } from '@/types/database.types';
import { MatchStatusBadge } from '@/components/ui/Badge';
import { ArrowLeft, MapPin } from 'lucide-react';

export const MatchDetailsPage: React.FC = () => {
  const { matchId } = useParams<{ matchId: string }>();
  const [match, setMatch] = useState<Match | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const loadMatch = async () => {
      try {
        setLoading(true);
        const { tournament } = await dataService.getTournament();
        const matches = await dataService.getMatches(tournament.id);
        const found = matches.find((m) => m.id === matchId);
        setMatch(found || null);
      } catch (err) {
        console.error('Failed to load match', err);
      } finally {
        setLoading(false);
      }
    };
    if (matchId) loadMatch();
  }, [matchId]);

  if (loading) {
    return (
      <div className="py-24 flex flex-col items-center justify-center">
        <div className="w-12 h-12 rounded-full border-4 border-emerald-600/20 border-t-emerald-600 animate-spin mb-4" />
        <p className="text-slate-500 font-mono text-xs uppercase tracking-widest">Loading Match Details...</p>
      </div>
    );
  }

  if (!match) {
    return (
      <div className="py-24 text-center">
        <p className="text-slate-500 text-sm mb-4">Match not found.</p>
        <Link to="/fixtures" className="text-emerald-700 font-bold text-xs uppercase tracking-wider font-display">
          ← Back to Fixtures
        </Link>
      </div>
    );
  }

  const homeSquad = match.home_team?.members || [];
  const awaySquad = match.away_team?.members || [];

  return (
    <div className="max-w-4xl mx-auto space-y-8">
      <Link
        to="/fixtures"
        className="inline-flex items-center gap-2 text-xs font-bold font-display uppercase tracking-wider text-slate-500 hover:text-slate-900 transition-colors"
      >
        <ArrowLeft className="w-4 h-4" />
        Back to Fixtures
      </Link>

      {/* Main Scorecard Header */}
      <div className="rounded-3xl bg-white border border-slate-200 p-6 sm:p-8 shadow-xs relative overflow-hidden">
        <div className="flex items-center justify-between border-b border-slate-200 pb-4 mb-6">
          <div className="flex items-center gap-2">
            <span className="text-xs font-bold font-display uppercase tracking-wider text-emerald-700">
              {match.stage.replace('_', ' ')} • Match #{match.match_number}
            </span>
            <span className="text-slate-300">•</span>
            <span className="text-xs text-slate-500 flex items-center gap-1">
              <MapPin className="w-3.5 h-3.5" />
              {match.venue}
            </span>
          </div>
          <MatchStatusBadge status={match.status} minute={match.current_minute} />
        </div>

        {/* Large Scoreboard */}
        <div className="grid grid-cols-7 items-center gap-4 py-4">
          {/* Home */}
          <div className="col-span-3 flex flex-col items-center text-center">
            <div
              className="w-20 h-20 rounded-2xl bg-slate-100 border-2 overflow-hidden flex items-center justify-center text-3xl font-black font-display text-slate-900 shadow-sm mb-3"
              style={{ borderColor: match.home_team?.primary_color || '#cbd5e1' }}
            >
              {match.home_team?.logo_url ? (
                <img src={match.home_team.logo_url} alt={match.home_team.name} className="w-full h-full object-cover" />
              ) : (
                match.home_team?.name.charAt(0) || 'H'
              )}
            </div>
            <h3 className="text-base sm:text-xl font-bold font-display text-slate-900">{match.home_team?.name}</h3>
          </div>

          {/* Score */}
          <div className="col-span-1 text-center font-display font-black text-4xl sm:text-5xl text-slate-900">
            {match.status === 'scheduled' ? (
              <span className="text-sm font-mono text-emerald-700">VS</span>
            ) : (
              <span>
                {match.home_score} : {match.away_score}
              </span>
            )}
          </div>

          {/* Away */}
          <div className="col-span-3 flex flex-col items-center text-center">
            <div
              className="w-20 h-20 rounded-2xl bg-slate-100 border-2 overflow-hidden flex items-center justify-center text-3xl font-black font-display text-slate-900 shadow-sm mb-3"
              style={{ borderColor: match.away_team?.primary_color || '#cbd5e1' }}
            >
              {match.away_team?.logo_url ? (
                <img src={match.away_team.logo_url} alt={match.away_team.name} className="w-full h-full object-cover" />
              ) : (
                match.away_team?.name.charAt(0) || 'A'
              )}
            </div>
            <h3 className="text-base sm:text-xl font-bold font-display text-slate-900">{match.away_team?.name}</h3>
          </div>
        </div>
      </div>

      {/* Goal Events Timeline */}
      <div className="rounded-2xl bg-white border border-slate-200 p-6 shadow-xs">
        <h3 className="text-xs font-bold font-display uppercase tracking-wider text-slate-700 mb-4 border-b border-slate-100 pb-2">
          Match Events & Goals
        </h3>

        {match.events && match.events.length > 0 ? (
          <div className="space-y-3">
            {match.events.map((e) => (
              <div
                key={e.id}
                className="flex items-center justify-between p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs"
              >
                <div className="flex items-center gap-3">
                  <span className="w-8 h-8 rounded-lg bg-emerald-100 text-emerald-800 font-bold flex items-center justify-center font-mono">
                    {e.minute}'
                  </span>
                  <div>
                    <span className="font-bold text-slate-900 block">⚽ {e.player?.full_name || 'Goal'}</span>
                    <span className="text-[11px] text-slate-500">{e.description}</span>
                  </div>
                </div>
                <span className="font-semibold text-slate-600">{e.team?.name}</span>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-xs text-slate-400 py-6 text-center">No goal events recorded for this match.</p>
        )}
      </div>

      {/* Squad Lineups */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
        <div className="rounded-2xl bg-white border border-slate-200 p-5 shadow-xs">
          <h4 className="text-xs font-bold font-display uppercase tracking-wider text-slate-700 mb-3 border-b border-slate-100 pb-2">
            {match.home_team?.name} Roster ({homeSquad.length})
          </h4>
          <div className="space-y-2">
            {homeSquad.map((m) => (
              <div
                key={m.id}
                className="flex items-center justify-between p-2 rounded-lg bg-slate-50 border border-slate-200 text-xs"
              >
                <span className="font-semibold text-slate-800">{m.player?.full_name}</span>
                <span className="text-[10px] text-slate-500 font-mono uppercase">{m.player?.position}</span>
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-2xl bg-white border border-slate-200 p-5 shadow-xs">
          <h4 className="text-xs font-bold font-display uppercase tracking-wider text-slate-700 mb-3 border-b border-slate-100 pb-2">
            {match.away_team?.name} Roster ({awaySquad.length})
          </h4>
          <div className="space-y-2">
            {awaySquad.map((m) => (
              <div
                key={m.id}
                className="flex items-center justify-between p-2 rounded-lg bg-slate-50 border border-slate-200 text-xs"
              >
                <span className="font-semibold text-slate-800">{m.player?.full_name}</span>
                <span className="text-[10px] text-slate-500 font-mono uppercase">{m.player?.position}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
