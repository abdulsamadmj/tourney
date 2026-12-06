/**
 * /t/:slug/players/:playerId: a player's public profile (card, match stats, next match, recent
 * results, top scorers). No phone, no ratings. The player themselves gets a link to their own page.
 */
import React from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import { useAuth } from '@/features/authentication/AuthContext';
import { useTournament } from '@/features/tournament/TournamentContext';
import { PageLoader } from '@/components/ui/Loader';
import { PlayerProfileView } from './PlayerProfile';
import { usePlayerLookups, usePlayerModule } from './usePlayerModule';

export const PublicPlayerPage: React.FC = () => {
  const { playerId = '' } = useParams<{ playerId: string }>();
  const { tournament, path } = useTournament();
  const { player: me } = useAuth();
  const data = usePlayerModule(tournament.id);
  const { playerById, teamById, memberOf } = usePlayerLookups(data);
  if (data.loading) return <PageLoader label="Loading player" />;
  const player = playerById.get(playerId);
  if (!player) {
    return (
      <div className="py-24 flex flex-col items-center gap-4 text-center">
        <p className="tf-display text-[32px]">Player not found</p>
        <Link to={path('/stats')} className="tf-btn tf-btn-sm">
          <ArrowLeft /> Stats
        </Link>
      </div>
    );
  }
  const squad = memberOf.get(playerId) ?? null;
  const isMe = me?.player_id === playerId && me.tournament.id === tournament.id;
  return (
    <div className="flex flex-col gap-4" data-testid="public-player">
      <div className="flex items-center justify-between gap-3 max-w-3xl mx-auto w-full">
        <Link to={squad ? path(`/teams/${squad.team.id}`) : path('/stats')} className="tf-btn tf-btn-quiet tf-btn-sm -ml-3">
          <ArrowLeft /> {squad ? squad.team.name : 'Stats'}
        </Link>
        {isMe && (
          <Link to={path('/me')} className="tf-btn tf-btn-sm">
            My page <ArrowRight />
          </Link>
        )}
      </div>
      <PlayerProfileView
        player={player}
        team={squad?.team ?? null}
        member={squad?.member ?? null}
        stats={data.stats}
        matches={data.matches}
        playerById={playerById}
        teamById={teamById}
        isMe={isMe}
        eyebrow={tournament.name}
      />
    </div>
  );
};

export default PublicPlayerPage;
