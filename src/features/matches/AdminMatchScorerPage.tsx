import React, { useEffect, useState, useCallback } from 'react';
import { dataService } from '@/lib/supabase/dataService';
import { useToast } from '@/components/ui/Toast';
import type { Match, Team, MatchEvent, Player } from '@/types/database.types';
import { Button } from '@/components/ui/Button';
import { MatchStatusBadge } from '@/components/ui/Badge';
import confetti from 'canvas-confetti';
import { motion, AnimatePresence } from 'motion/react';
import { Play, CheckCircle, Plus, Minus, Clock, MapPin } from 'lucide-react';
import { monogram } from '@/features/auction/live/teamIdentity';
import { inkOn } from '@/components/ui/Crest';
import { usePrefersReducedMotion } from '@/features/auction/live/useReducedMotion';

/** Big scorebug digit: old number slides out, new one snaps in (transform + opacity only). */
const ScoreDigit: React.FC<{ value: number; reduced: boolean }> = ({ value, reduced }) => (
  <span className="relative inline-flex overflow-hidden justify-center min-w-[1.2ch] font-display font-bold text-ink tabular-nums leading-none text-8xl sm:text-[10rem]">
    <AnimatePresence mode="popLayout" initial={false}>
      <motion.span
        key={value}
        initial={reduced ? { opacity: 0 } : { y: '-55%', opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        exit={reduced ? { opacity: 0 } : { y: '55%', opacity: 0 }}
        transition={{ duration: reduced ? 0.12 : 0.2, ease: [0.2, 0.9, 0.1, 1] }}
        className="inline-block"
      >
        {value}
      </motion.span>
    </AnimatePresence>
  </span>
);

export const AdminMatchScorerPage: React.FC = () => {
  const { success, error, info } = useToast();
  const reducedMotion = usePrefersReducedMotion();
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
      <div className="py-20 flex flex-col items-center justify-center gap-3">
        <div className="w-10 h-10 rounded-full border-2 border-line border-t-accent animate-spin" />
        <p className="text-muted font-mono text-xs uppercase tracking-widest">Opening Match Console...</p>
      </div>
    );
  }

  const homeSquad = currentMatch?.home_team?.members || [];
  const awaySquad = currentMatch?.away_team?.members || [];
  const selectedTeamSquad = eventTeamId === currentMatch?.home_team_id ? homeSquad : awaySquad;

  const renderSide = (side: 'home' | 'away') => {
    if (!currentMatch) return null;
    const team = side === 'home' ? currentMatch.home_team : currentMatch.away_team;
    const score = side === 'home' ? currentMatch.home_score : currentMatch.away_score;
    const fallback = side === 'home' ? 'H' : 'A';
    const label = side === 'home' ? 'Home Team' : 'Away Team';
    const color = team?.primary_color || 'var(--muted)';
    return (
      <div className="flex flex-col items-center gap-5 py-2">
        <div className="flex items-center gap-3 min-w-0 max-w-full">
          <div
            className="tf-crest w-14 h-14 shrink-0 overflow-hidden inline-flex items-center justify-center font-display font-bold text-xl"
            style={{ background: color, color: inkOn(team?.primary_color) }}
          >
            {team ? monogram(team.name) : fallback}
          </div>
          <div className="min-w-0">
            <h3 className="text-lg sm:text-xl font-bold font-display text-ink truncate">{team?.name || 'TBD'}</h3>
            <span className="text-[11px] text-muted uppercase tracking-widest font-mono">{label}</span>
          </div>
        </div>

        <div className="h-1 w-24" style={{ background: color }} aria-hidden />

        <ScoreDigit value={score} reduced={reducedMotion} />

        <div className="flex items-stretch gap-2">
          <button
            onClick={() => handleScoreChange(side, 1)}
            aria-label={`${label} plus one`}
            className="tf-btn h-14 w-28 inline-flex items-center justify-center gap-1.5 font-display font-bold text-2xl active:scale-95 transition-transform"
          >
            <Plus className="w-5 h-5" />1
          </button>
          <button
            onClick={() => handleScoreChange(side, -1)}
            aria-label={`${label} minus one`}
            className="tf-btn tf-btn-quiet h-14 w-16 inline-flex items-center justify-center gap-1 font-display font-bold text-lg active:scale-95 transition-transform"
          >
            <Minus className="w-4 h-4" />1
          </button>
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-6">
      {/* Header row */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="tf-page-title font-display text-ink text-2xl font-bold tracking-tight">
            Live Match Scorer & Event Console
          </h1>
          <p className="text-xs sm:text-sm text-muted mt-1">
            Real-time score adjustments, goal event recording, and automatic tournament standings calculation.
          </p>
        </div>

        {/* Match Selector Dropdown */}
        <div className="w-full sm:w-80">
          <select
            value={selectedMatchId}
            onChange={(e) => setSelectedMatchId(e.target.value)}
            className="tf-input w-full font-display text-xs font-bold uppercase"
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
          {/* SCOREBUG CONSOLE */}
          <section className="tf-panel">
            {/* Stage, status and minute bar */}
            <div className="tf-panel-head flex flex-wrap items-center justify-between gap-3 px-5 py-3 border-b border-line">
              <div className="flex items-center gap-2 text-xs !p-0 !m-0 !bg-transparent !text-ink !border-0 !shadow-none !rounded-none">
                <span className="font-bold font-display uppercase tracking-wider text-ink">
                  {currentMatch.stage.replace('_', ' ')} • Match #{currentMatch.match_number}
                </span>
                <span className="text-muted">•</span>
                <span className="text-muted flex items-center gap-1">
                  <MapPin className="w-3.5 h-3.5" />
                  {currentMatch.venue}
                </span>
                {currentMatch.is_knockout && (
                  <span className="tf-tag font-mono uppercase text-warn ml-2">Knockout Fixture</span>
                )}
              </div>

              <div className="flex items-center gap-3">
                <MatchStatusBadge status={currentMatch.status} minute={currentMatch.current_minute} />
                {currentMatch.status === 'live' && (
                  <button
                    onClick={() => handleAdvanceMinute(1)}
                    className="tf-btn tf-btn-quiet inline-flex items-center gap-1.5 text-xs font-mono font-bold px-3 py-1.5"
                    title="Advance Clock +1 min"
                  >
                    <Clock className="w-3.5 h-3.5" />
                    +1 Min
                  </button>
                )}
              </div>
            </div>

            {/* BIG CONTROLS */}
            <div className="grid grid-cols-1 md:grid-cols-[1fr_auto_1fr] items-center gap-6 px-5 py-8">
              {renderSide('home')}

              {/* Centre: clock + divider */}
              <div className="flex md:flex-col items-center justify-center gap-3 text-center">
                <span className="font-display text-5xl text-muted font-light leading-none select-none">:</span>
                <span className="font-mono text-sm text-ink tabular-nums border border-line bg-surface-2 px-3 py-1">
                  {currentMatch.status === 'scheduled' ? 'KO' : `${currentMatch.current_minute}'`}
                </span>
              </div>

              {renderSide('away')}
            </div>

            {/* STATUS ACTION CONTROLS */}
            <div className="px-5 py-4 border-t border-line flex flex-wrap items-center justify-between gap-4">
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
                  <div className="flex items-center gap-2 text-xs font-mono text-ink font-semibold">
                    <CheckCircle className="w-4 h-4 text-good" />
                    Result Finalized. Standings updated.
                  </div>
                )}
              </div>
            </div>
          </section>

          {/* GOAL LOGGER & EVENTS TIMELINE */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {/* Log Goal Form */}
            <section className="tf-panel">
              <h3 className="tf-panel-head text-xs font-bold font-display uppercase tracking-wider text-ink px-5 py-3 border-b border-line">
                Log Goal Event
              </h3>

              <form onSubmit={handleAddGoal} className="space-y-4 p-5">
                <div>
                  <label className="block text-xs font-semibold text-muted uppercase tracking-wider mb-1">
                    Scoring Team
                  </label>
                  <select
                    required
                    value={eventTeamId}
                    onChange={(e) => {
                      setEventTeamId(e.target.value);
                      setEventPlayerId('');
                    }}
                    className="tf-input w-full"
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
                  <label className="block text-xs font-semibold text-muted uppercase tracking-wider mb-1">
                    Goal Scorer (Optional)
                  </label>
                  <select
                    value={eventPlayerId}
                    onChange={(e) => setEventPlayerId(e.target.value)}
                    className="tf-input w-full"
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
                  <label className="block text-xs font-semibold text-muted uppercase tracking-wider mb-1">
                    Description / Goal Type
                  </label>
                  <input
                    type="text"
                    value={eventDesc}
                    onChange={(e) => setEventDesc(e.target.value)}
                    placeholder="e.g. Volley from edge of box"
                    className="tf-input w-full"
                  />
                </div>

                <Button type="submit" variant="secondary" disabled={!eventTeamId} className="w-full">
                  <Plus className="w-4 h-4" />
                  Record Goal Event
                </Button>
              </form>
            </section>

            {/* Events Timeline */}
            <section className="tf-panel">
              <h3 className="tf-panel-head text-xs font-bold font-display uppercase tracking-wider text-ink px-5 py-3 border-b border-line">
                Match Events Timeline
              </h3>

              {currentMatch.events && currentMatch.events.length > 0 ? (
                <ul className="max-h-72 overflow-y-auto divide-y divide-line">
                  {currentMatch.events.map((event) => (
                    <li key={event.id} className="px-5 py-2.5 flex items-center justify-between gap-3 text-xs">
                      <div className="flex items-center gap-3 min-w-0">
                        <span className="w-10 shrink-0 font-mono font-bold text-ink tabular-nums">
                          {event.minute}'
                        </span>
                        <div className="min-w-0">
                          <span className="font-bold text-ink block truncate">
                            {event.player?.full_name || 'Goal'}
                          </span>
                          <span className="text-[11px] text-muted">{event.description}</span>
                        </div>
                      </div>

                      <span className="font-semibold text-muted shrink-0">{event.team?.name}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="py-12 text-center text-muted text-xs">
                  No events logged for this match yet.
                </div>
              )}
            </section>
          </div>
        </div>
      ) : (
        <div className="py-20 text-center text-muted text-sm">No matches found.</div>
      )}
    </div>
  );
};
