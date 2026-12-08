/**
 * /t/:slug/me: a signed-in player's home (player link, or the demo's `?as=player`). Their card,
 * match stats, their team's next match, recent results with what they did, and the top scorers with
 * their rank. The only thing they can change is their photo ("Change photo"). A captain is a player
 * (docs/design/CAPTAIN_AS_PLAYER.md): a signed-in captain whose account is linked to a player gets
 * the same page for their own player, with a way back to the captain pages.
 */
import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { Crown, KeyRound, LogOut } from 'lucide-react';
import { useAuth } from '@/features/authentication/AuthContext';
import { useTournament } from '@/features/tournament/TournamentContext';
import { PageLoader } from '@/components/ui/Loader';
import { buttonClass } from '@/components/ui/Button';
import { DEMO_SWITCHING } from '@/lib/demoFlags';
import { ChangePhotoDialog } from './ChangePhotoDialog';
import { PlayerProfileView } from './PlayerProfile';
import { usePlayerLookups, usePlayerModule } from './usePlayerModule';

export const PlayerHomePage: React.FC = () => {
  const { player: me, isLoading, signOut, isCaptain } = useAuth();
  const { tournament, path } = useTournament();
  const mine = !!me && me.tournament.id === tournament.id;
  if (isLoading) return <PageLoader label="Loading your card" />;
  if (!mine) return <NotSignedIn otherTournament={me ? me.tournament : null} />;
  return (
    <PlayerHome
      playerId={me.player_id}
      tournamentId={tournament.id}
      teamsPath={path('/teams')}
      captainPath={isCaptain ? path('/captain') : null}
      onSignOut={() => void signOut()}
    />
  );
};

const PlayerHome: React.FC<{ playerId: string; tournamentId: string; teamsPath: string; captainPath: string | null; onSignOut: () => void }> = ({
  playerId,
  tournamentId,
  captainPath,
  onSignOut,
}) => {
  const data = usePlayerModule(tournamentId);
  const { playerById, teamById, memberOf } = usePlayerLookups(data);
  const [changing, setChanging] = useState(false);
  if (data.loading) return <PageLoader label="Loading your card" />;
  const player = playerById.get(playerId);
  if (!player) {
    return (
      <div className="py-24 text-center space-y-3">
        <p className="tf-display text-[28px]">Player not found</p>
        <p className="text-sm text-muted">The organiser may have removed you from this tournament.</p>
      </div>
    );
  }
  const squad = memberOf.get(playerId) ?? null;
  return (
    <div className="flex flex-col gap-4" data-testid="player-home">
      <div className="flex items-center justify-between gap-3 max-w-3xl mx-auto w-full">
        <p className="text-xs text-muted">{captainPath ? 'Signed in as captain' : 'Signed in as a player'}</p>
        <span className="flex items-center gap-2">
          {captainPath && (
            <Link to={captainPath} className="tf-btn tf-btn-sm" data-testid="player-home-captain">
              <Crown />
              Captain pages
            </Link>
          )}
          <button type="button" onClick={onSignOut} className="tf-btn tf-btn-quiet tf-btn-sm">
            <LogOut />
            Sign out
          </button>
        </span>
      </div>
      <PlayerProfileView
        player={player}
        team={squad?.team ?? null}
        member={squad?.member ?? null}
        stats={data.stats}
        matches={data.matches}
        playerById={playerById}
        teamById={teamById}
        isMe
        eyebrow="Your player card"
        onChangePhoto={() => setChanging(true)}
      />
      <ChangePhotoDialog
        isOpen={changing}
        onClose={() => setChanging(false)}
        playerName={player.full_name}
        onSaved={r => data.patchPlayer({ ...player, ...r.player, photo_url: r.photo_url })}
      />
    </div>
  );
};

const NotSignedIn: React.FC<{ otherTournament: { slug: string; name: string } | null }> = ({ otherTournament }) => {
  const { path } = useTournament();
  return (
    <div className="py-16 sm:py-24 flex flex-col items-center gap-4 text-center max-w-md mx-auto" data-testid="player-signed-out">
      <span className="grid place-items-center w-14 h-14 rounded-full bg-surface-2 border border-line">
        <KeyRound className="w-6 h-6 text-muted" aria-hidden />
      </span>
      <h1 className="tf-display text-[30px]">Your player page</h1>
      {otherTournament ? (
        <p className="text-sm text-muted">
          You are signed in as a player of <strong className="text-ink">{otherTournament.name}</strong>.
        </p>
      ) : (
        <p className="text-sm text-muted">Open the private link the organiser sent you to see your stats and change your photo.</p>
      )}
      <div className="flex flex-wrap justify-center gap-2">
        {otherTournament && (
          <a href={`/t/${encodeURIComponent(otherTournament.slug)}/me`} className={buttonClass('primary', 'sm')}>
            Go to my page
          </a>
        )}
        {DEMO_SWITCHING && !otherTournament && (
          <a href={`${path('/me')}?as=player`} className={buttonClass('primary', 'sm')} data-testid="demo-as-player">
            Try it as a demo player
          </a>
        )}
        <Link to={path('/stats')} className={buttonClass('secondary', 'sm')}>
          Tournament stats
        </Link>
      </div>
    </div>
  );
};

export default PlayerHomePage;
