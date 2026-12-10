import React, { useEffect, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { useTournamentPath } from '@/features/tournament/TournamentContext';
import { ArrowLeft } from 'lucide-react';
import { dataService } from '@/lib/supabase/dataService';
import type { Team, Match, TournamentSettings } from '@/types/database.types';
import { PlayerCard } from '@/components/ui/PlayerCard';
import { Scoreboard } from '@/components/ui/Scoreboard';
import { Crest, useCrestColors } from '@/components/ui/Crest';
import { Stat } from '@/components/ui/Stat';
import { PageLoader } from '@/components/ui/Loader';
import { Stagger, Reveal } from '@/components/ui/Reveal';
import { walletLeft } from '@/features/auction/live/teamIdentity';
import { isTeamCaptain } from '@/lib/teamCaptain';

const ASSIGNMENT_LABEL: Record<string, string> = {
  pre_registered: 'Registered',
  auction_acquired: 'Auction',
  captain: 'Captain',
  replacement: 'Replacement',
};

export const PublicTeamDetailsPage: React.FC = () => {
  const path = useTournamentPath();
  const { teamId } = useParams<{ teamId: string }>();
  const [team, setTeam] = useState<Team | null>(null);
  const [settings, setSettings] = useState<TournamentSettings | null>(null);
  const [teamMatches, setTeamMatches] = useState<Match[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const loadTeam = async () => {
      try {
        setLoading(true);
        if (!teamId) return;
        const [teamData, { tournament, settings: s }] = await Promise.all([
          dataService.getTeam(teamId),
          dataService.getTournament(),
        ]);
        setTeam(teamData);
        setSettings(s);

        const allMatches = await dataService.getMatches(tournament.id);
        setTeamMatches(allMatches.filter(m => m.home_team_id === teamId || m.away_team_id === teamId));
      } catch (err) {
        console.error('Failed to load team details', err);
      } finally {
        setLoading(false);
      }
    };
    loadTeam();
  }, [teamId]);

  const { fill, ink } = useCrestColors(team?.primary_color, team?.secondary_color);

  if (loading) return <PageLoader label="Loading squad" />;

  if (!team) {
    return (
      <div className="py-24 flex flex-col items-center gap-4 text-center">
        <p className="tf-display text-[32px]">Club not found</p>
        <Link to={path('/teams')} className="tf-btn tf-btn-sm">
          <ArrowLeft /> Clubs
        </Link>
      </div>
    );
  }

  const members = team.members || [];
  const spent = team.wallet?.spent_tokens ?? members.reduce((n, m) => n + (m.acquisition_price || 0), 0);
  const results = teamMatches.filter(m => m.status === 'completed');
  const wins = results.filter(m => m.winner_team_id === team.id).length;

  return (
    <Stagger className="flex flex-col gap-8">
      <Reveal>
        <Link to={path('/teams')} className="tf-btn tf-btn-quiet tf-btn-sm -ml-3">
          <ArrowLeft /> Clubs
        </Link>
      </Reveal>

      {/* Club band: flat team colour, readable ink */}
      <Reveal>
        <section
          className="tf-panel overflow-hidden"
          style={{ '--tf-slab': team.primary_color, '--tf-panel-slab': '4px' } as React.CSSProperties}
        >
          <div className="flex flex-col sm:flex-row">
            {/* The crest sits on the panel ground, not on the team-colour band: a club's badge
                usually carries the club's colours and would vanish into a band of the same colour. */}
            <div className="shrink-0 flex items-center px-5 pt-5 pb-4 sm:p-7 sm:w-[184px] sm:justify-center [--club-crest:72px] sm:[--club-crest:120px]">
              <Crest team={team} size="var(--club-crest)" />
            </div>
            <div
              className="flex-1 min-w-0 flex flex-col justify-end p-5 sm:p-8"
              style={{ background: fill, color: ink, boxShadow: team.secondary_color ? `inset 0 -6px 0 ${team.secondary_color}` : undefined }}
            >
              <p className="font-mono text-[11px] tracking-[0.12em] uppercase opacity-80">Squad and fixtures</p>
              <h1 className="tf-display text-inherit text-[44px] sm:text-[72px] mt-2 [overflow-wrap:anywhere]">{team.name}</h1>
            </div>
          </div>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-5 p-5 sm:px-8">
            <Stat value={members.length} unit={`/ ${settings?.max_squad_size ?? 10}`} label="Squad" />
            <Stat value={walletLeft(team, settings?.token_budget_per_team ?? 1000)} unit="TKN" label="Tokens left" />
            <Stat value={spent} unit="TKN" label="Spent at auction" />
            <Stat value={`${wins}/${results.length}`} label="Wins / played" />
          </div>
        </section>
      </Reveal>

      <Reveal as="section" className="flex flex-col gap-4">
        <h2 className="tf-label text-ink flex items-center gap-3">
          Squad
          <span className="h-px flex-1 bg-line" aria-hidden />
          <span className="tabular-nums">{members.length}</span>
        </h2>
        {members.length ? (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-4">
            {members.map(member =>
              member.player ? (
                /* Opens the player's public page (player module: match stats). */
                <Link key={member.id} to={path(`/players/${member.player_id}`)} className="block rounded-card focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
                  <PlayerCard
                    player={member.player}
                    team={team}
                    badgeLabel={isTeamCaptain(team, member.player_id, member.player) ? 'Captain' : member.assignment_type === 'captain' ? ASSIGNMENT_LABEL.pre_registered : ASSIGNMENT_LABEL[member.assignment_type] ?? member.assignment_type.replace('_', ' ')}
                    price={member.acquisition_price > 0 ? member.acquisition_price : undefined}
                  />
                </Link>
              ) : null
            )}
          </div>
        ) : (
          <p className="tf-panel py-12 text-sm text-muted text-center">No players signed yet. Watch the auction.</p>
        )}
      </Reveal>

      {teamMatches.length > 0 && (
        <Reveal as="section" className="flex flex-col gap-4">
          <h2 className="tf-label text-ink flex items-center gap-3">
            Fixtures and results
            <span className="h-px flex-1 bg-line" aria-hidden />
            <span className="tabular-nums">{teamMatches.length}</span>
          </h2>
          <div className="flex flex-col gap-3">
            {teamMatches.map(m => (
              <Scoreboard key={m.id} match={m} />
            ))}
          </div>
        </Reveal>
      )}
    </Stagger>
  );
};
