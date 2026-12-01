import React from 'react';
import type { Match } from '@/types/database.types';
import { MatchStatusBadge } from './Badge';
import { MapPin } from 'lucide-react';
import { Link } from 'react-router-dom';

interface ScoreboardProps {
  match: Match;
  isCompact?: boolean;
  showLink?: boolean;
}

export const Scoreboard: React.FC<ScoreboardProps> = ({ match, isCompact = false, showLink = true }) => {
  const homeTeam = match.home_team;
  const awayTeam = match.away_team;

  const formattedTime = match.scheduled_at
    ? new Date(match.scheduled_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    : 'TBD';

  const content = (
    <div className="relative rounded-2xl bg-white border border-slate-200 hover:border-slate-300 transition-all p-4 sm:p-5 shadow-sm hover:shadow-md">
      {/* Top Bar: Stage & Status */}
      <div className="flex items-center justify-between gap-2 mb-3">
        <div className="flex items-center gap-2">
          <span className="text-xs font-bold font-display uppercase tracking-wider text-emerald-700">
            {match.stage === 'group' ? 'Group Stage' : match.stage.replace('_', ' ')}
          </span>
          <span className="text-slate-300">•</span>
          <span className="text-xs text-slate-500 flex items-center gap-1">
            <MapPin className="w-3 h-3 text-slate-400" />
            {match.venue}
          </span>
        </div>
        <MatchStatusBadge status={match.status} minute={match.current_minute} />
      </div>

      {/* Main Score Area */}
      <div className="grid grid-cols-7 items-center gap-2 py-2">
        {/* Home Team */}
        <div className="col-span-3 flex items-center gap-3">
          <div
            className="w-10 h-10 sm:w-12 sm:h-12 rounded-xl overflow-hidden bg-slate-100 flex items-center justify-center font-display font-black text-slate-900 text-lg flex-shrink-0 border"
            style={{ borderColor: homeTeam?.primary_color || '#cbd5e1' }}
          >
            {homeTeam?.logo_url ? (
              <img src={homeTeam.logo_url} alt={homeTeam.name} className="w-full h-full object-cover" />
            ) : (
              homeTeam?.name.charAt(0) || 'H'
            )}
          </div>
          <div className="min-w-0">
            <h4 className="text-sm sm:text-base font-bold text-slate-900 truncate">{homeTeam?.name || 'TBD'}</h4>
            <span className="text-[11px] text-slate-500 uppercase tracking-wider">Home</span>
          </div>
        </div>

        {/* Score Ticker */}
        <div className="col-span-1 text-center">
          {match.status === 'scheduled' ? (
            <div className="flex flex-col items-center">
              <span className="text-xs font-mono font-bold text-emerald-700">{formattedTime}</span>
              <span className="text-[10px] text-slate-400 uppercase tracking-widest font-display">VS</span>
            </div>
          ) : (
            <div className="flex items-center justify-center gap-2 font-display text-2xl sm:text-3xl font-black text-slate-900">
              <span>{match.home_score}</span>
              <span className="text-slate-400 text-xl font-normal">:</span>
              <span>{match.away_score}</span>
            </div>
          )}
        </div>

        {/* Away Team */}
        <div className="col-span-3 flex items-center justify-end gap-3 text-right">
          <div className="min-w-0">
            <h4 className="text-sm sm:text-base font-bold text-slate-900 truncate">{awayTeam?.name || 'TBD'}</h4>
            <span className="text-[11px] text-slate-500 uppercase tracking-wider">Away</span>
          </div>
          <div
            className="w-10 h-10 sm:w-12 sm:h-12 rounded-xl overflow-hidden bg-slate-100 flex items-center justify-center font-display font-black text-slate-900 text-lg flex-shrink-0 border"
            style={{ borderColor: awayTeam?.primary_color || '#cbd5e1' }}
          >
            {awayTeam?.logo_url ? (
              <img src={awayTeam.logo_url} alt={awayTeam.name} className="w-full h-full object-cover" />
            ) : (
              awayTeam?.name.charAt(0) || 'A'
            )}
          </div>
        </div>
      </div>

      {/* Goal Events Scorer Ticker if completed or live */}
      {match.events && match.events.length > 0 && (
        <div className="mt-3 pt-3 border-t border-slate-100 flex flex-wrap gap-2 text-xs text-slate-600">
          {match.events
            .filter((e) => e.event_type === 'goal' || e.event_type === 'penalty_goal')
            .map((e) => (
              <span key={e.id} className="inline-flex items-center gap-1 bg-slate-50 px-2 py-0.5 rounded-md border border-slate-200">
                ⚽ {e.player?.full_name || 'Goal'} {e.minute}'
              </span>
            ))}
        </div>
      )}
    </div>
  );

  if (showLink) {
    return <Link to={`/matches/${match.id}`} className="block">{content}</Link>;
  }

  return content;
};
