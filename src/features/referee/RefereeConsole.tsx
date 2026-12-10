import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, Navigate, useLocation, useParams } from 'react-router-dom';
import { Flag, LogOut } from 'lucide-react';
import { Loader } from '@/components/ui/Loader';
import { useAuth } from '@/features/authentication/AuthContext';
import { useTournament } from '@/features/tournament/TournamentContext';
import type { LiveMatch } from '@/lib/matchday/contract';
import { liveApi, subscribeLive } from '@/lib/matchday/liveApi';
import type { RefereeBoard } from '@/lib/matchday/refereeTypes';
import { badmintonSettings, type BadmintonSettings } from '@/lib/sport/badminton';
import { featuresOf } from '@/lib/sport/sport';
import { MatchControl } from './MatchControl';
import { MatchList } from './MatchList';

/** Safety net next to realtime (a private tournament's socket, a sleeping phone): reload this often. */
const POLL_MS = 15_000;

/** The console's data: one read, reloaded on every match write of the tournament (coalesced). */
function useBoard(tournamentId: string) {
  const [board, setBoard] = useState<RefereeBoard | null>(null);
  const [error, setError] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const load = useCallback(async () => {
    try {
      setBoard(await liveApi.board(tournamentId));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [tournamentId]);
  useEffect(() => {
    void load();
    const soon = () => {
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => void load(), 200);
    };
    const off = subscribeLive(tournamentId, soon);
    const poll = setInterval(() => document.visibilityState === 'visible' && void load(), POLL_MS);
    return () => {
      off();
      clearInterval(poll);
      if (timer.current) clearTimeout(timer.current);
    };
  }, [tournamentId, load]);
  const replace = useCallback((live: LiveMatch | null) => {
    if (!live) return;
    setBoard(b => (b ? { ...b, matches: b.matches.map(m => (m.match_id === live.match_id ? live : m)) } : b));
  }, []);
  return { board, error, load, replace };
}

/**
 * /t/:slug/referee and /t/:slug/referee/:matchId: the referee console (docs/design/MATCHDAY.md).
 * Mobile first, one-handed at the pitch side. Referees of the tournament and its admins only;
 * everyone else goes to the sign-in page (signed out) or the tournament home.
 */
export const RefereeConsole: React.FC = () => {
  const { tournament, settings, viewer, isManager, path } = useTournament();
  // A sport scored rally by rally (no clock): the badminton scorer, with the categories and courts.
  const rally = !featuresOf(tournament).clock;
  const badminton = useMemo(() => (rally ? badmintonSettings(settings?.extra_settings) : null), [rally, settings?.extra_settings]);
  const { profile, user, isLoading, isDemoMode, signOut } = useAuth();
  const location = useLocation();
  const allowed = isManager || !!viewer.referee;
  if (isLoading) return <FullLoader />;
  if (!allowed) {
    const signedIn = isDemoMode ? !!profile : !!user && !!profile;
    return signedIn ? <Navigate to={path()} replace /> : <Navigate to="/login" state={{ from: location }} replace />;
  }
  return (
    <ConsoleBody
      tournamentId={tournament.id}
      name={tournament.name}
      isManager={isManager}
      path={path}
      badminton={badminton}
      onSignOut={viewer.referee && !isManager ? signOut : undefined}
    />
  );
};

const FullLoader: React.FC = () => (
  <div className="tf-shell min-h-dvh flex items-center justify-center p-4">
    <Loader label="Loading matches" />
  </div>
);

const ConsoleBody: React.FC<{
  tournamentId: string;
  name: string;
  isManager: boolean;
  path: (sub?: string) => string;
  badminton: BadmintonSettings | null;
  onSignOut?: () => Promise<void>;
}> = ({ tournamentId, name, isManager, path, badminton, onSignOut }) => {
  const { matchId } = useParams<{ matchId?: string }>();
  const { board, error, load, replace } = useBoard(tournamentId);
  const teams = useMemo(() => new Map((board?.teams ?? []).map(t => [t.id, t])), [board?.teams]);
  const match = matchId ? board?.matches.find(m => m.match_id === matchId) : undefined;

  if (!board) {
    return error ? (
      <div className="tf-shell min-h-dvh flex flex-col items-center justify-center gap-3 p-6 text-center" data-testid="ref-error">
        <p className="text-ink font-semibold">Could not load the matches</p>
        <p className="text-sm text-muted">{error}</p>
        <button type="button" className="tf-btn" onClick={() => void load()}>
          Try again
        </button>
      </div>
    ) : (
      <FullLoader />
    );
  }

  return (
    <div className="tf-shell min-h-dvh" data-testid="referee-console">
      <main className="px-3 pt-2 pb-10 max-w-xl mx-auto">
        {matchId ? (
          match ? (
            <MatchControl
              match={match}
              teams={teams}
              backTo={path('/referee')}
              onLive={replace}
              onReload={() => void load()}
              badminton={badminton}
              allMatches={board.matches}
            />
          ) : (
            <div className="py-16 text-center space-y-3">
              <p className="text-ink font-semibold">Match not found</p>
              <Link to={path('/referee')} className="tf-btn">
                All matches
              </Link>
            </div>
          )
        ) : (
          <>
            <header className="flex items-center gap-3 py-3">
              <span className="w-10 h-10 rounded-full bg-accent text-accent-ink flex items-center justify-center">
                <Flag className="w-5 h-5" />
              </span>
              <div className="flex-1 min-w-0">
                <h1 className="tf-display text-xl truncate">Referee</h1>
                <p className="text-xs text-muted truncate">{name}</p>
              </div>
              {isManager ? (
                <Link to={path('/admin/fixtures')} className="tf-btn tf-btn-sm tf-btn-quiet">
                  Admin
                </Link>
              ) : (
                onSignOut && (
                  <button type="button" onClick={() => void onSignOut()} className="w-11 h-11 flex items-center justify-center text-muted" aria-label="Sign out" title="Sign out">
                    <LogOut className="w-5 h-5" />
                  </button>
                )
              )}
            </header>
            <MatchList matches={board.matches} teams={teams} pathTo={id => path(`/referee/${id}`)} badminton={badminton} />
          </>
        )}
      </main>
    </div>
  );
};

export default RefereeConsole;
