import React, { useEffect, useState, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { dataService } from '@/lib/supabase/dataService';
import { useToast } from '@/components/ui/Toast';
import type { Team, TeamMember } from '@/types/database.types';
import { Button } from '@/components/ui/Button';
import { MatchStatusBadge } from '@/components/ui/Badge';
import confetti from 'canvas-confetti';
import { motion, AnimatePresence } from 'motion/react';
import { Play, CheckCircle, Plus, Minus, Clock, MapPin } from 'lucide-react';
import { Crest } from '@/components/ui/Crest';
import { usePrefersReducedMotion } from '@/features/auction/live/useReducedMotion';
import { useTournament } from '@/features/tournament/TournamentContext';
import { useTournamentLive } from '@/features/tournament/live/useTournamentLive';
import { finalizeMatchResult } from '@/features/tournament/live/commands';
import { codeTitle, errorText, resolveFormat, sideName, stageTitle, type FormatMatch } from '@/features/tournament/bracket/labels';
import { progression, winnerSide } from '@/features/tournament/bracket/graph';
import { isKnockoutFixture, parsePens } from '@/features/tournament/bracket/results';
import type { KnockoutDecider } from '@/lib/tournament/format/contract';
import { MatchLineupsSection } from '@/features/matchday/lineup/MatchLineupsSection';

/**
 * Finalise through the format engine (penalties, winner and loser moved on); until the engine is
 * connected, the older finalise (winner moved on, pens not stored).
 */
async function finalizeResult(m: FormatMatch, pens: { home: number; away: number } | null) {
  const result = { home_score: m.home_score, away_score: m.away_score, home_pens: pens?.home ?? null, away_pens: pens?.away ?? null };
  try {
    await finalizeMatchResult(m.id, result);
  } catch (err) {
    if (!/not implemented/i.test(err instanceof Error ? err.message : String(err))) throw err;
    const winner = pens ? (pens.home > pens.away ? m.home_team_id : m.away_team_id) : undefined;
    await dataService.finalizeMatch(m.id, m.home_score, m.away_score, winner ?? undefined);
  }
}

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
  const { success, error } = useToast();
  const reducedMotion = usePrefersReducedMotion();
  const { tournament, settings, path } = useTournament();
  const format = resolveFormat(useTournamentLive(tournament.id), settings);
  const [matches, setMatches] = useState<FormatMatch[]>([]);
  const [teams, setTeams] = useState<Team[]>([]);
  const [homePens, setHomePens] = useState('');
  const [awayPens, setAwayPens] = useState('');
  const [finalizeProblem, setFinalizeProblem] = useState<string | null>(null);
  const [selectedMatchId, setSelectedMatchId] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState(false);

  // Goal event logger state
  const [eventTeamId, setEventTeamId] = useState<string>('');
  const [eventPlayerId, setEventPlayerId] = useState<string>('');
  const [eventDesc, setEventDesc] = useState<string>('');

  const loadMatches = useCallback(async () => {
    try {
      const [matchesData, teamsData] = await Promise.all([dataService.getMatches(tournament.id), dataService.getTeams(tournament.id).catch(() => [] as Team[])]);
      setMatches(matchesData as FormatMatch[]);
      setTeams(teamsData);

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
  }, [error, selectedMatchId, tournament.id]);

  useEffect(() => {
    loadMatches();

    // Subscribe to realtime match changes
    const unsubscribe: (() => void) | undefined = dataService.subscribeLiveMatches(tournament.id, () => {
      loadMatches();
    });

    return () => {
      if (unsubscribe) unsubscribe();
    };
  }, [loadMatches, tournament.id]);

  const currentMatch = matches.find((m) => m.id === selectedMatchId);
  useEffect(() => {
    setHomePens('');
    setAwayPens('');
    setFinalizeProblem(null);
  }, [selectedMatchId]);
  const knockout = currentMatch ? isKnockoutFixture(currentMatch) : false;
  const level = currentMatch ? currentMatch.home_score === currentMatch.away_score : false;
  const needsPens = knockout && level;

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
      success('Match started', `${sideName(currentMatch, 'home')} v ${sideName(currentMatch, 'away')} is live.`);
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
    let pens: { home: number; away: number } | null = null;
    if (needsPens) {
      const parsed = parsePens(homePens, awayPens);
      if ('problem' in parsed) {
        setFinalizeProblem(parsed.problem);
        return;
      }
      pens = parsed;
    }
    try {
      setActionLoading(true);
      setFinalizeProblem(null);
      await finalizeResult(currentMatch, pens);

      confetti({
        particleCount: 100,
        spread: 70,
        origin: { y: 0.6 },
      });

      success('Full time', `Result confirmed (${currentMatch.home_score}-${currentMatch.away_score}${pens ? `, ${pens.home}-${pens.away} on penalties` : ''}).`);
      loadMatches();
    } catch (err: unknown) {
      setFinalizeProblem(errorText(err));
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

  // The match row may not embed the squads (or the server sends none): fall back to the teams list.
  const squadOf = (team: Team | undefined, id: string | null | undefined): TeamMember[] =>
    team?.members?.length ? team.members : teams.find((t) => t.id === id)?.members ?? [];
  const homeSquad = currentMatch ? squadOf(currentMatch.home_team, currentMatch.home_team_id) : [];
  const awaySquad = currentMatch ? squadOf(currentMatch.away_team, currentMatch.away_team_id) : [];
  const selectedTeamSquad = eventTeamId === currentMatch?.home_team_id ? homeSquad : awaySquad;

  const renderSide = (side: 'home' | 'away') => {
    if (!currentMatch) return null;
    const team = side === 'home' ? currentMatch.home_team : currentMatch.away_team;
    const score = side === 'home' ? currentMatch.home_score : currentMatch.away_score;
    const label = side === 'home' ? 'Home Team' : 'Away Team';
    const color = team?.primary_color || 'var(--muted)';
    return (
      <div className="flex flex-col items-center gap-5 py-2">
        <div className="flex items-center gap-3 min-w-0 max-w-full">
          {team ? <Crest team={team} size={56} /> : null}
          <div className="min-w-0">
            <h3 className={`text-lg sm:text-xl font-bold font-display truncate ${team ? 'text-ink' : 'text-muted italic'}`}>{sideName(currentMatch, side)}</h3>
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
          {/* Match day: the phone-first referee console (clock, every event, shoot-out). */}
          <Link to={path(selectedMatchId ? `/referee/${selectedMatchId}` : '/referee')} className="tf-btn tf-btn-sm mt-2 inline-flex" data-testid="scorer-open-referee">
            Open referee console
          </Link>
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
                {m.code ?? `#${m.match_number}`} ({m.status.toUpperCase()}): {sideName(m, 'home')} v {sideName(m, 'away')}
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
                  {codeTitle(currentMatch.code) ?? `${stageTitle(currentMatch.stage)} · Match #${currentMatch.match_number}`}
                </span>
                <span className="text-muted">•</span>
                <span className="text-muted flex items-center gap-1">
                  <MapPin className="w-3.5 h-3.5" />
                  {currentMatch.venue}
                </span>
                {currentMatch.is_knockout && (
                  <span className="tf-tag font-mono uppercase text-warn ml-2">Knockout</span>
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
                  <Button variant="danger" onClick={handleFinalizeMatch} isLoading={actionLoading} data-testid="finalize-match">
                    <CheckCircle className="w-4 h-4" />
                    {needsPens ? 'Finalize with penalties' : 'Finalize full-time result'}
                  </Button>
                )}

                {currentMatch.status === 'completed' && (
                  <div className="flex items-center gap-2 text-xs font-mono text-ink font-semibold">
                    <CheckCircle className="w-4 h-4 text-good" />
                    Result finalized{currentMatch.home_pens != null && currentMatch.away_pens != null ? ` (${currentMatch.home_pens}–${currentMatch.away_pens} pens)` : ''}. Standings updated.
                  </div>
                )}
              </div>
              {knockout && currentMatch.status === 'live' && !needsPens && (
                <p className="text-xs text-muted">Level at full time? {format.knockoutDecider === 'extra_time_then_penalties' ? 'Play a short extra time, then penalties.' : 'It goes straight to penalties.'}</p>
              )}
            </div>

            {needsPens && currentMatch.status === 'live' && (
              <PenaltiesBox
                match={currentMatch}
                decider={format.knockoutDecider}
                home={homePens}
                away={awayPens}
                onHome={v => {
                  setHomePens(v);
                  setFinalizeProblem(null);
                }}
                onAway={v => {
                  setAwayPens(v);
                  setFinalizeProblem(null);
                }}
                problem={finalizeProblem}
              />
            )}
            {!needsPens && finalizeProblem && (
              <p className="px-5 pb-4 text-xs text-bad" role="alert" data-testid="finalize-problem">
                {finalizeProblem}
              </p>
            )}
            {knockout && <Advances match={currentMatch} all={matches} homePens={homePens} awayPens={awayPens} />}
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
                  {eventTeamId && selectedTeamSquad.length === 0 && (
                    <p className="text-[11px] text-muted mb-1">No squad list for this team: the goal is logged without a scorer.</p>
                  )}
                  <select
                    value={eventPlayerId}
                    onChange={(e) => setEventPlayerId(e.target.value)}
                    className="tf-input w-full"
                  >
                    <option value="">Select Scorer from Squad</option>
                    {selectedTeamSquad.map((m) => (
                      <option key={m.player_id} value={m.player_id}>
                        {m.player?.full_name ?? 'Player'}
                        {m.player?.position ? ` (${m.player.position})` : ''}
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
          {/* Both lineups (read-only), with an edit link per team */}
          <MatchLineupsSection match={currentMatch} teams={teams} editHref={id => path(`/admin/matches/${currentMatch.id}/lineup?team=${id}`)} />
        </div>
      ) : (
        <div className="py-20 text-center text-muted text-sm">No matches found.</div>
      )}
    </div>
  );
};

/** Penalty shoot-out score for a level knockout match (required to finalise). */
const PenaltiesBox: React.FC<{
  match: FormatMatch;
  decider: KnockoutDecider;
  home: string;
  away: string;
  onHome: (v: string) => void;
  onAway: (v: string) => void;
  problem: string | null;
}> = ({ match, decider, home, away, onHome, onAway, problem }) => (
  <div className="mx-5 mb-4 border border-warn/60 bg-surface-2 p-4" data-testid="penalties-box">
    <p className="text-sm font-semibold text-ink">Level at {match.home_score}–{match.away_score}: penalties</p>
    <p className="text-xs text-muted mt-0.5">
      {decider === 'extra_time_then_penalties' ? 'Still level after the short extra time? ' : ''}Enter the shoot-out score (5 each, then sudden death).
    </p>
    <div className="mt-3 grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-end gap-3">
      {(['home', 'away'] as const).map((side, i) => (
        <React.Fragment key={side}>
          {i === 1 && <span className="pb-2 font-mono text-muted">–</span>}
          <label className="block min-w-0">
            <span className="block truncate text-[11px] font-semibold uppercase tracking-wider text-muted mb-1">{sideName(match, side)}</span>
            <input
              type="number"
              min="0"
              max="99"
              inputMode="numeric"
              value={side === 'home' ? home : away}
              onChange={(e) => (side === 'home' ? onHome : onAway)(e.target.value)}
              className="tf-input w-full font-mono text-lg tabular-nums"
              aria-label={`${sideName(match, side)} penalties`}
              data-testid={`pens-${side}`}
            />
          </label>
        </React.Fragment>
      ))}
    </div>
    {problem && (
      <p className="mt-2 text-xs text-bad" role="alert" data-testid="finalize-problem">
        {problem}
      </p>
    )}
  </div>
);

/** Where the winner and loser go (preview while live, the outcome once completed). */
const Advances: React.FC<{ match: FormatMatch; all: FormatMatch[]; homePens: string; awayPens: string }> = ({ match, all, homePens, awayPens }) => {
  const pens = parsePens(homePens, awayPens);
  const probe: FormatMatch =
    match.status !== 'completed' && match.home_score === match.away_score && !('problem' in pens) ? { ...match, home_pens: pens.home, away_pens: pens.away } : match;
  const side = winnerSide(probe);
  if (!side || match.status === 'scheduled') return null;
  const other = side === 'home' ? 'away' : 'home';
  const { winnerTo, loserTo } = progression(match, all);
  const where = (m: FormatMatch | null) => (m ? codeTitle(m.code) ?? `match ${m.match_number}` : null);
  const lines = [
    winnerTo ? `${sideName(match, side)} go through to the ${where(winnerTo)?.replace(/^Final$/, 'final')}.` : match.stage === 'final' ? `${sideName(match, side)} are the champions.` : `${sideName(match, side)} win.`,
    loserTo ? `${sideName(match, other)} play the ${where(loserTo)?.replace(/^Losers’ final$/, 'losers’ final')}.` : null,
  ].filter(Boolean);
  return (
    <div className="px-5 pb-4 text-sm" data-testid="advances">
      <span className="tf-label mr-2">{match.status === 'completed' ? 'Result' : 'If it ends like this'}</span>
      <span className="text-ink">{lines.join(' ')}</span>
    </div>
  );
};
