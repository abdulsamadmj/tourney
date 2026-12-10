import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, Navigate, useParams, useSearchParams } from 'react-router-dom';
import { AlertCircle, ArrowLeft, Lock, Radio } from 'lucide-react';
import { dataService } from '@/lib/supabase/dataService';
import { useAuth } from '@/features/authentication/AuthContext';
import { useTournament } from '@/features/tournament/TournamentContext';
import { useToast } from '@/components/ui/Toast';
import { Crest } from '@/components/ui/Crest';
import { Tag } from '@/components/ui/Badge';
import { PageLoader } from '@/components/ui/Loader';
import { kickoffLabel, stageLabel } from '@/components/ui/Scoreboard';
import { codeTitle, sideName, type FormatMatch } from '@/features/tournament/bracket/labels';
import type { Team } from '@/types/database.types';
import type { LineupInput } from '@/lib/matchday/contract';
import { lineupForSquad } from '@/lib/matchday/lineup';
import { getMatchLineups, lineupsAvailable, saveMatchLineup } from '@/lib/matchday/lineupApi';
import { LineupEditor, type EditorPlayer } from './LineupEditor';
import { copyCandidates } from './editorModel';
import { useMatchLineups } from './useMatchLineups';
import { isCaptainMember } from '@/lib/teamCaptain';

/**
 * Lineup editor page for one match.
 *   captain  /t/:slug/captain/fixtures/:matchId/lineup            their own team (read-only once the match is over;
 *                                                                 /captain/matches/:matchId/lineup redirects here)
 *   admin    /t/:slug/admin/matches/:matchId/lineup?team=<id>     either team, any time
 */
export const LineupEditorPage: React.FC<{ mode: 'captain' | 'admin' }> = ({ mode }) => {
  const { matchId = '' } = useParams<{ matchId: string }>();
  const [params, setParams] = useSearchParams();
  const { tournament, viewer, path } = useTournament();
  const { profile } = useAuth();
  const toast = useToast();
  const [matches, setMatches] = useState<FormatMatch[]>([]);
  const [teams, setTeams] = useState<Team[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const lineups = useMatchLineups(matchId, tournament.id);
  const [dirty, setDirty] = useState(false);
  const leaveOk = () => !dirty || window.confirm('Leave without saving this lineup?');

  useEffect(() => {
    let alive = true;
    setLoading(true);
    Promise.all([dataService.getMatches(tournament.id), dataService.getTeams(tournament.id)])
      .then(([m, t]) => {
        if (!alive) return;
        setMatches(m as FormatMatch[]);
        setTeams(t);
        setLoadError(null);
      })
      .catch(e => alive && setLoadError(e instanceof Error ? e.message : String(e)))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [tournament.id, matchId]);

  const match = matches.find(m => m.id === matchId) ?? null;
  const myTeamId = viewer.team_id ?? teams.find(t => t.captain_user_id === profile?.id)?.id ?? null;
  const teamId = mode === 'captain' ? myTeamId : params.get('team') || match?.home_team_id || null;
  const team = teams.find(t => t.id === teamId) ?? null;
  const side: 'home' | 'away' | null = match && teamId ? (match.home_team_id === teamId ? 'home' : match.away_team_id === teamId ? 'away' : null) : null;
  const opponentId = side === 'home' ? match?.away_team_id : side === 'away' ? match?.home_team_id : null;
  const opponent = teams.find(t => t.id === opponentId) ?? null;
  const back = mode === 'captain' ? path('/captain/fixtures') : path('/admin/fixtures');

  const data = lineups.data;
  const squad: EditorPlayer[] = useMemo(() => {
    if (!data || !teamId) return [];
    const members = new Map((teams.find(t => t.id === teamId)?.members ?? []).map(m => [m.player_id, m]));
    return Object.values(data.players)
      .filter(p => p.team_id === teamId)
      .map(p => {
        const m = members.get(p.id);
        return {
          ...p,
          player_id: p.id,
          position: p.position ?? m?.player?.position ?? null,
          // the team's true captain starts with the armband (a stale 'captain' does not)
          assignment_type: m && isCaptainMember(m, teams.find(t => t.id === teamId)) ? 'captain' : m?.assignment_type === 'captain' ? 'pre_registered' : m?.assignment_type ?? null,
          rating: m?.player?.rating ?? null,
        };
      });
  }, [data, teamId, teams]);
  const saved = !data || !side ? null : side === 'home' ? data.home : data.away;

  const loadPrevious = useCallback(async (): Promise<LineupInput | null> => {
    if (!match || !teamId) return null;
    const ids = squad.map(p => p.player_id);
    for (const m of copyCandidates(matches, match, teamId)) {
      const other = await getMatchLineups(m.id);
      const l = other.home_team_id === teamId ? other.home : other.away_team_id === teamId ? other.away : null;
      if (l && (l.starters.length || l.bench.length)) return lineupForSquad(l, ids);
    }
    return null;
  }, [match, matches, squad, teamId]);

  if (loading || (lineups.loading && !data)) return <PageLoader label="Loading lineup" />;

  const problem =
    loadError ??
    (!lineupsAvailable ? 'Lineups need the live site.' : null) ??
    lineups.error ??
    (!match ? 'Match not found.' : null) ??
    (mode === 'captain' && !myTeamId ? 'You are not the captain of a team.' : null) ??
    (!side ? (mode === 'captain' ? 'Your team is not playing in this match.' : 'This match has no teams yet.') : null);
  if (problem || !match || !team || !data) {
    return (
      <div className="py-16 flex flex-col items-center gap-4">
        <div className="tf-panel p-4 max-w-md flex items-start gap-3 border-l-4 border-l-bad">
          <AlertCircle className="w-5 h-5 text-bad flex-shrink-0 mt-0.5" />
          <div>
            <p className="text-bad font-semibold text-sm">Can’t open this lineup</p>
            <p className="text-muted text-xs mt-1">{problem ?? 'Team not found.'}</p>
          </div>
        </div>
        <Link to={back} className="tf-btn tf-btn-sm">
          <ArrowLeft /> Back to matches
        </Link>
      </div>
    );
  }

  const readOnly = mode === 'captain' && data.locked;
  const live = match.status === 'live';
  const notice = readOnly ? (
    <div className="tf-panel px-4 py-3 flex items-center gap-3 text-sm" data-testid="lineup-locked">
      <Lock className="w-4 h-4 text-muted shrink-0" />
      <span>This match is over, so its lineup is locked. Ask an organiser if something needs fixing.</span>
    </div>
  ) : live ? (
    <div className="tf-panel px-4 py-3 flex items-center gap-3 text-sm">
      <Radio className="w-4 h-4 text-bad shrink-0" />
      <span>The match is live: saved changes show on the live screens straight away. The referee logs substitutions.</span>
    </div>
  ) : mode === 'admin' && data.locked ? (
    <div className="tf-panel px-4 py-3 flex items-center gap-3 text-sm">
      <Lock className="w-4 h-4 text-muted shrink-0" />
      <span>Captains can no longer change this lineup (the match is over). As an organiser you still can.</span>
    </div>
  ) : null;

  return (
    <div className="flex flex-col gap-4 sm:gap-5">
      <header className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-3">
          <Link to={back} className="tf-btn tf-btn-quiet tf-btn-sm -ml-3" onClick={e => !leaveOk() && e.preventDefault()}>
            <ArrowLeft /> Matches
          </Link>
          <div className="flex items-center gap-2 tf-label tabular-nums">
            <span className="text-ink">{codeTitle(match.code) ?? stageLabel(match.stage)}</span>
            {(codeTitle(match.code) ?? stageLabel(match.stage)) !== (match.code ?? `Match ${match.match_number}`) && (
              <span className="max-sm:hidden">{match.code ?? `Match ${match.match_number}`}</span>
            )}
            <span>{kickoffLabel(match)}</span>
            {live && <Tag tone="bad">Live</Tag>}
            {match.status === 'completed' && <Tag tone="muted">Full time</Tag>}
          </div>
        </div>
        <div className="flex items-center gap-3 min-w-0">
          <Crest team={team} size={44} />
          <div className="min-w-0">
            <h1 className="tf-display text-[22px] sm:text-[28px] leading-tight truncate" data-testid="lineup-team">
              {team.name} lineup
            </h1>
            <p className="text-xs sm:text-sm text-muted truncate">
              vs {opponent?.name ?? sideName(match, side === 'home' ? 'away' : 'home')}
              {match.venue ? ` · ${match.venue}` : ''}
            </p>
          </div>
        </div>
        {mode === 'admin' && match.home_team_id && match.away_team_id && (
          <div className="tf-seg self-start" role="group" aria-label="Team">
            {(['home', 'away'] as const).map(s => {
              const id = s === 'home' ? match.home_team_id! : match.away_team_id!;
              return (
                <button
                  key={s}
                  type="button"
                  aria-pressed={teamId === id}
                  className="tf-seg-btn"
                  data-testid="lineup-team-tab"
                  onClick={() => teamId !== id && leaveOk() && setParams({ team: id }, { replace: true })}
                >
                  {teams.find(t => t.id === id)?.name ?? sideName(match, s)}
                </button>
              );
            })}
          </div>
        )}
      </header>

      <LineupEditor
        key={teamId}
        squad={squad}
        onField={data.players_on_field}
        teamColor={team.primary_color}
        saved={saved}
        readOnly={readOnly}
        notice={notice}
        onSave={async input => {
          const out = await saveMatchLineup(match.id, team.id, input);
          toast.success('Lineup saved', live ? 'The live screens show it now.' : `${team.name} v ${opponent?.name ?? 'TBD'}`);
          void lineups.reload();
          return out;
        }}
        loadPrevious={loadPrevious}
        onError={(title, message) => toast.error(title, message)}
        onDirtyChange={setDirty}
      />
    </div>
  );
};

/** /captain/matches/:matchId/lineup -> /captain/fixtures/:matchId/lineup (the rail's Matches entry). */
export const CaptainLineupAlias: React.FC = () => {
  const { matchId = '' } = useParams<{ matchId: string }>();
  const { path } = useTournament();
  const [params] = useSearchParams();
  const qs = params.toString();
  return <Navigate to={`${path(`/captain/fixtures/${matchId}/lineup`)}${qs ? `?${qs}` : ''}`} replace />;
};

export default LineupEditorPage;
