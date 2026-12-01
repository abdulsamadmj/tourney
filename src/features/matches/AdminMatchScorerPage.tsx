import React, { useEffect, useState, useCallback } from 'react';
import { dataService } from '@/lib/supabase/dataService';
import { useToast } from '@/components/ui/Toast';
import type { Match, Team, MatchEvent, Player } from '@/types/database.types';
import { Button } from '@/components/ui/Button';
import { MatchStatusBadge } from '@/components/ui/Badge';
import confetti from 'canvas-confetti';
import {
  PlaySquare,
  Play,
  CheckCircle,
  Plus,
  Minus,
  Clock,
  MapPin,
  Trophy,
  AlertTriangle,
  RotateCcw,
} from 'lucide-react';

export const AdminMatchScorerPage: React.FC = () => {
  const { success, error, info } = useToast();
  const [matches, setMatches] = useState<Match[]>([]);
  const [selectedMatchId, setSelectedMatchId] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState(false);

  // Goal event logger state
  const [eventTeamId, setEventTeamId] = useState<string>('');
  const [eventPlayerId, setEventPlayerId] = useState<string>('');
  const [eventDesc, setEventDesc] = useState<string>('');

  const loadMatches = useCallback(async () => {
    try {
      const { tournament } = await dataService.getTournament();
      const matchesData = await dataService.getMatches(tournament.id);
      setMatches(matchesData);

      if (!selectedMatchId && matchesData.length > 0) {
        // default select first live or first scheduled
        const live = matchesData.find((m) => m.status === 'live');
        const sched = matchesData.find((m) => m.status === 'scheduled');
        setSelectedMatchId(live?.id || sched?.id || matchesData[0].id);
      }
    } catch (err: any) {
      error('Failed to load matches', err.message);
    } finally {
      setLoading(false);
    }
  }, [error, selectedMatchId]);

  useEffect(() => {
    loadMatches();

    // Subscribe to realtime match changes
    let unsubscribe: (() => void) | undefined;
    dataService.getTournament().then(({ tournament }) => {
      unsubscribe = dataService.subscribeLiveMatches(tournament.id, () => {
        loadMatches();
      });
    });

    return () => {
      if (unsubscribe) unsubscribe();
    };
  }, [loadMatches]);

  const currentMatch = matches.find((m) => m.id === selectedMatchId);

  // Score mutations
  const handleScoreChange = async (team: 'home' | 'away', delta: number) => {
    if (!currentMatch) return;
    const newHome = team === 'home' ? Math.max(0, currentMatch.home_score + delta) : currentMatch.home_score;
    const newAway = team === 'away' ? Math.max(0, currentMatch.away_score + delta) : currentMatch.away_score;

    try {
      await dataService.updateMatchScore(currentMatch.id, newHome, newAway, currentMatch.current_minute);
      loadMatches();
    } catch (err: any) {
      error('Failed to update score', err.message);
    }
  };

  // Start match
  const handleStartMatch = async () => {
    if (!currentMatch) return;
    try {
      setActionLoading(true);
      await dataService.updateMatchStatus(currentMatch.id, 'live');
      success('Match Started', `${currentMatch.home_team?.name} vs ${currentMatch.away_team?.name} is now LIVE.`);
      loadMatches();
    } catch (err: any) {
      error('Failed to start match', err.message);
    } finally {
      setActionLoading(false);
    }
  };

  // Advance minute
  const handleAdvanceMinute = async (delta = 1) => {
    if (!currentMatch) return;
    const newMinute = Math.min(30, currentMatch.current_minute + delta);
    try {
      await dataService.updateMatchScore(currentMatch.id, currentMatch.home_score, currentMatch.away_score, newMinute);
      loadMatches();
    } catch (err: any) {
      error('Failed to update minute', err.message);
    }
  };

  // Finalize result (RPC)
  const handleFinalizeMatch = async () => {
    if (!currentMatch) return;
    try {
      setActionLoading(true);
      await dataService.finalizeMatch(
        currentMatch.id,
        currentMatch.home_score,
        currentMatch.away_score
      );

      confetti({
        particleCount: 100,
        spread: 70,
        origin: { y: 0.6 },
      });

      success('Match Finalized', `Full Time result confirmed (${currentMatch.home_score} - ${currentMatch.away_score}).`);
      loadMatches();
    } catch (err: any) {
      error('Failed to finalize result', err.message);
    } finally {
      setActionLoading(false);
    }
  };

  // Add goal event
  const handleAddGoal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentMatch || !eventTeamId) return;

    try {
      await dataService.addMatchEvent(currentMatch.id, {
        match_id: currentMatch.id,
        team_id: eventTeamId,
        player_id: eventPlayerId || null,
        assist_player_id: null,
        event_type: 'goal',
        minute: currentMatch.current_minute || 1,
        description: eventDesc || 'Goal scored',
      });

      success('Goal Logged!', 'Event recorded and match score updated.');
      setEventPlayerId('');
      setEventDesc('');
      loadMatches();
    } catch (err: any) {
      error('Failed to log goal', err.message);
    }
  };

  if (loading) {
    return (
      <div className="py-20 flex flex-col items-center justify-center">
        <div className="w-12 h-12 rounded-full border-4 border-emerald-500/20 border-t-emerald-600 animate-spin mb-4" />
        <p className="text-slate-500 font-mono text-xs uppercase tracking-widest">Opening Match Console...</p>
      </div>
    );
  }

  const homeSquad = currentMatch?.home_team?.members || [];
  const awaySquad = currentMatch?.away_team?.members || [];
  const selectedTeamSquad = eventTeamId === currentMatch?.home_team_id ? homeSquad : awaySquad;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black font-display text-slate-900 tracking-tight flex items-center gap-2.5">
            <PlaySquare className="w-6 h-6 text-emerald-600" />
            Live Match Scorer & Event Console
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 mt-1">
            Real-time score adjustments, goal event recording, and automatic tournament standings calculation.
          </p>
        </div>

        {/* Match Selector Dropdown */}
        <div className="w-full sm:w-72">
          <select
            value={selectedMatchId}
            onChange={(e) => setSelectedMatchId(e.target.value)}
            className="w-full px-3.5 py-2.5 rounded-xl bg-white border border-slate-300 text-slate-900 font-display text-xs font-bold uppercase shadow-sm focus:border-emerald-500 focus:outline-none"
          >
            {matches.map((m) => (
              <option key={m.id} value={m.id}>
                #{m.match_number} ({m.status.toUpperCase()}): {m.home_team?.name || 'TBD'} vs {m.away_team?.name || 'TBD'}
              </option>
            ))}
          </select>
        </div>
      </div>

      {currentMatch ? (
        <div className="space-y-6">
          {/* MAIN LIVE SCOREBOARD CONSOLE */}
          <div className="rounded-3xl bg-gradient-to-b from-white via-slate-50 to-slate-100/70 border border-slate-200 p-6 sm:p-8 shadow-sm relative overflow-hidden">
            {/* Stage, Status & Minute Bar */}
            <div className="flex items-center justify-between border-b border-slate-200 pb-4 mb-6">
              <div className="flex items-center gap-2">
                <span className="text-xs font-bold font-display uppercase tracking-wider text-emerald-600">
                  {currentMatch.stage.replace('_', ' ')} • Match #{currentMatch.match_number}
                </span>
                <span className="text-slate-300">•</span>
                <span className="text-xs text-slate-600 flex items-center gap-1">
                  <MapPin className="w-3.5 h-3.5" />
                  {currentMatch.venue}
                </span>
              </div>

              <div className="flex items-center gap-3">
                <MatchStatusBadge status={currentMatch.status} minute={currentMatch.current_minute} />
                {currentMatch.status === 'live' && (
                  <button
                    onClick={() => handleAdvanceMinute(1)}
                    className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-mono font-bold flex items-center gap-1 shadow-sm transition-colors"
                    title="Advance Clock +1 min"
                  >
                    <Clock className="w-3.5 h-3.5 text-emerald-600" />
                    +1 Min
                  </button>
                )}
              </div>
            </div>

            {/* BIG SCOREBOARD CONTROLS */}
            <div className="grid grid-cols-1 md:grid-cols-7 items-center gap-6 py-4">
              {/* HOME TEAM CONTROL */}
              <div className="md:col-span-3 text-center md:text-left flex flex-col md:flex-row items-center gap-4">
                <div
                  className="w-16 h-16 rounded-2xl bg-white border-2 overflow-hidden flex items-center justify-center text-2xl font-black font-display text-slate-800 shadow-md flex-shrink-0"
                  style={{ borderColor: currentMatch.home_team?.primary_color || '#10b981' }}
                >
                  {currentMatch.home_team?.logo_url ? (
                    <img
                      src={currentMatch.home_team.logo_url}
                      alt={currentMatch.home_team.name}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    currentMatch.home_team?.name.charAt(0) || 'H'
                  )}
                </div>

                <div className="min-w-0">
                  <h3 className="text-lg sm:text-xl font-bold font-display text-slate-900 truncate">
                    {currentMatch.home_team?.name || 'TBD'}
                  </h3>
                  <span className="text-xs text-slate-500 uppercase tracking-widest">Home Team</span>

                  {/* Increment/Decrement Buttons */}
                  <div className="flex items-center justify-center md:justify-start gap-2 mt-3">
                    <button
                      onClick={() => handleScoreChange('home', 1)}
                      className="w-8 h-8 rounded-lg bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-700 flex items-center justify-center font-bold transition-all shadow-sm"
                    >
                      <Plus className="w-4 h-4" />
                    </button>
                    <button
                      onClick={() => handleScoreChange('home', -1)}
                      className="w-8 h-8 rounded-lg bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 flex items-center justify-center font-bold transition-all shadow-sm"
                    >
                      <Minus className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>

              {/* CENTER DISPLAY */}
              <div className="md:col-span-1 text-center">
                <div className="text-5xl sm:text-6xl font-black font-display text-slate-900 tracking-tighter">
                  <span>{currentMatch.home_score}</span>
                  <span className="text-slate-300 font-light mx-2">:</span>
                  <span>{currentMatch.away_score}</span>
                </div>
              </div>

              {/* AWAY TEAM CONTROL */}
              <div className="md:col-span-3 text-center md:text-right flex flex-col md:flex-row-reverse items-center gap-4">
                <div
                  className="w-16 h-16 rounded-2xl bg-white border-2 overflow-hidden flex items-center justify-center text-2xl font-black font-display text-slate-800 shadow-md flex-shrink-0"
                  style={{ borderColor: currentMatch.away_team?.primary_color || '#ef4444' }}
                >
                  {currentMatch.away_team?.logo_url ? (
                    <img
                      src={currentMatch.away_team.logo_url}
                      alt={currentMatch.away_team.name}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    currentMatch.away_team?.name.charAt(0) || 'A'
                  )}
                </div>

                <div className="min-w-0">
                  <h3 className="text-lg sm:text-xl font-bold font-display text-slate-900 truncate">
                    {currentMatch.away_team?.name || 'TBD'}
                  </h3>
                  <span className="text-xs text-slate-500 uppercase tracking-widest">Away Team</span>

                  {/* Increment/Decrement Buttons */}
                  <div className="flex items-center justify-center md:justify-end gap-2 mt-3">
                    <button
                      onClick={() => handleScoreChange('away', 1)}
                      className="w-8 h-8 rounded-lg bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-700 flex items-center justify-center font-bold transition-all shadow-sm"
                    >
                      <Plus className="w-4 h-4" />
                    </button>
                    <button
                      onClick={() => handleScoreChange('away', -1)}
                      className="w-8 h-8 rounded-lg bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 flex items-center justify-center font-bold transition-all shadow-sm"
                    >
                      <Minus className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>
            </div>

            {/* STATUS ACTION CONTROLS */}
            <div className="mt-8 pt-6 border-t border-slate-200 flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                {currentMatch.status === 'scheduled' && (
                  <Button variant="primary" onClick={handleStartMatch} isLoading={actionLoading}>
                    <Play className="w-4 h-4" />
                    Kick Off / Start Match
                  </Button>
                )}

                {currentMatch.status === 'live' && (
                  <Button variant="danger" onClick={handleFinalizeMatch} isLoading={actionLoading}>
                    <CheckCircle className="w-4 h-4" />
                    Finalize Full Time Result
                  </Button>
                )}

                {currentMatch.status === 'completed' && (
                  <div className="flex items-center gap-2 text-xs font-mono text-slate-600 font-semibold">
                    <CheckCircle className="w-4 h-4 text-emerald-600" />
                    Result Finalized. Standings updated.
                  </div>
                )}
              </div>

              {currentMatch.is_knockout && (
                <span className="text-xs font-mono px-3 py-1 rounded-full bg-purple-50 border border-purple-200 text-purple-700 font-bold uppercase">
                  Knockout Fixture
                </span>
              )}
            </div>
          </div>

          {/* GOAL LOGGER & EVENTS TIMELINE */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {/* Log Goal Form */}
            <div className="rounded-2xl bg-white border border-slate-200 p-5 shadow-sm">
              <h3 className="text-xs font-bold font-display uppercase tracking-wider text-slate-700 mb-4 border-b border-slate-200 pb-2">
                Log Goal Event
              </h3>

              <form onSubmit={handleAddGoal} className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1">
                    Scoring Team
                  </label>
                  <select
                    required
                    value={eventTeamId}
                    onChange={(e) => {
                      setEventTeamId(e.target.value);
                      setEventPlayerId('');
                    }}
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-300 text-slate-900 text-sm focus:bg-white focus:border-emerald-500 focus:outline-none"
                  >
                    <option value="">Select Scoring Team</option>
                    {currentMatch.home_team && (
                      <option value={currentMatch.home_team.id}>{currentMatch.home_team.name}</option>
                    )}
                    {currentMatch.away_team && (
                      <option value={currentMatch.away_team.id}>{currentMatch.away_team.name}</option>
                    )}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1">
                    Goal Scorer (Optional)
                  </label>
                  <select
                    value={eventPlayerId}
                    onChange={(e) => setEventPlayerId(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-300 text-slate-900 text-sm focus:bg-white focus:border-emerald-500 focus:outline-none"
                  >
                    <option value="">Select Scorer from Squad</option>
                    {selectedTeamSquad.map((m) => (
                      <option key={m.player_id} value={m.player_id}>
                        {m.player?.full_name} ({m.player?.position})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1">
                    Description / Goal Type
                  </label>
                  <input
                    type="text"
                    value={eventDesc}
                    onChange={(e) => setEventDesc(e.target.value)}
                    placeholder="e.g. Volley from edge of box"
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-300 text-slate-900 text-sm focus:bg-white focus:border-emerald-500 focus:outline-none"
                  />
                </div>

                <Button type="submit" variant="primary" disabled={!eventTeamId} className="w-full">
                  <Plus className="w-4 h-4" />
                  Record Goal Event
                </Button>
              </form>
            </div>

            {/* Events Timeline */}
            <div className="rounded-2xl bg-white border border-slate-200 p-5 shadow-sm">
              <h3 className="text-xs font-bold font-display uppercase tracking-wider text-slate-700 mb-4 border-b border-slate-200 pb-2">
                Match Events Timeline
              </h3>

              {currentMatch.events && currentMatch.events.length > 0 ? (
                <div className="space-y-2.5 max-h-72 overflow-y-auto pr-1">
                  {currentMatch.events.map((event) => (
                    <div
                      key={event.id}
                      className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between text-xs"
                    >
                      <div className="flex items-center gap-3">
                        <span className="w-7 h-7 rounded-lg bg-emerald-100 text-emerald-700 font-bold flex items-center justify-center font-mono">
                          {event.minute}'
                        </span>
                        <div>
                          <span className="font-bold text-slate-900 block">
                            ⚽ {event.player?.full_name || 'Goal'}
                          </span>
                          <span className="text-[11px] text-slate-500">{event.description}</span>
                        </div>
                      </div>

                      <span className="font-semibold text-slate-600">{event.team?.name}</span>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="py-12 text-center text-slate-500 text-xs">
                  No events logged for this match yet.
                </div>
              )}
            </div>
          </div>
        </div>
      ) : (
        <div className="py-20 text-center text-slate-500 text-sm">No matches found.</div>
      )}
    </div>
  );
};
