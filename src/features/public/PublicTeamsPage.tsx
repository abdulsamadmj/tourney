import { BadmintonEntriesPage } from '@/features/badminton/BadmintonEntries';
import { featuresOf } from '@/lib/sport/sport';
import { useTournament } from '@/features/tournament/TournamentContext';
import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTournamentPath } from '@/features/tournament/TournamentContext';
import { ArrowRight } from 'lucide-react';
import { dataService } from '@/lib/supabase/dataService';
import type { Team, TournamentSettings } from '@/types/database.types';
import { PageHeader } from '@/components/ui/PageHeader';
import { PageLoader } from '@/components/ui/Loader';
import { Crest } from '@/components/ui/Crest';
import { Stat } from '@/components/ui/Stat';
import { PlayerPhoto } from '@/components/ui/PlayerCard';
import { Stagger, Reveal } from '@/components/ui/Reveal';
import { walletLeft } from '@/features/auction/live/teamIdentity';
import { teamHasCaptain } from '@/lib/teamCaptain';
import { CaptainBadge } from '@/components/ui/CaptainBadge';
import { isTeamCaptain } from '@/lib/teamCaptain';

/** PublicTeamsPage of a football tournament (badminton: BadmintonEntriesPage). */
const FootballPublicTeamsPage: React.FC = () => {
  const path = useTournamentPath();
  const [teams, setTeams] = useState<Team[]>([]);
  const [settings, setSettings] = useState<TournamentSettings | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const fetchTeams = async () => {
      try {
        setLoading(true);
        const { tournament, settings: s } = await dataService.getTournament();
        setSettings(s);
        const teamsData = await dataService.getTeams(tournament.id);
        setTeams(teamsData);
      } catch (err) {
        console.error('Failed to load teams', err);
      } finally {
        setLoading(false);
      }
    };
    fetchTeams();
  }, []);

  if (loading) return <PageLoader label="Loading clubs" />;

  const maxSquad = settings?.max_squad_size ?? 10;
  const budget = settings?.token_budget_per_team ?? 1000;
  const players = teams.reduce((n, t) => n + (t.members?.length ?? 0), 0);

  return (
    <div className="flex flex-col gap-8">
      <PageHeader
        eyebrow={`${teams.length} clubs · ${players} players signed`}
        title="Clubs"
        description="Squads build up as the auction runs. Each club starts with the same token budget."
      />

      <Stagger className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6">
        {teams.map(team => {
          const members = team.members || [];
          return (
            <Reveal key={team.id}>
              <Link
                to={path(`/teams/${team.id}`)}
                className="tf-panel group flex flex-col h-full transition-colors hover:border-muted"
                style={{ '--tf-slab': team.primary_color, '--tf-panel-slab': '4px' } as React.CSSProperties}
              >
                <div className="flex items-center gap-4 p-5 pb-4">
                  <Crest team={team} size={64} />
                  <div className="min-w-0">
                    <h2 className="tf-display text-[26px] [[data-theme=matchday-press]_&]:text-[20px] leading-[0.95] line-clamp-2">{team.name}</h2>
                    <p className="tf-label !text-[10px] mt-2">{teamHasCaptain(team) ? 'Captain confirmed' : 'Captain to be named'}</p>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-4 px-5 py-4 border-y border-line">
                  <Stat value={members.length} unit={`/ ${maxSquad}`} label="Squad" size={26} />
                  <Stat value={walletLeft(team, budget)} unit="TKN" label="Tokens left" size={26} />
                </div>

                <div className="flex items-center justify-between gap-3 px-5 py-3.5 mt-auto">
                  <div className="flex -space-x-2 min-w-0" aria-hidden>
                    {members.slice(0, 7).map(m =>
                      m.player ? (
                        <span key={m.id} className="relative inline-block">
                        <PlayerPhoto
                          player={m.player}
                          fill={team.primary_color}
                          className="w-8 h-8 ring-2 ring-surface"
                        />
                        {isTeamCaptain(team, m.player_id, m.player) && <CaptainBadge variant="overlay" size={13} />}
                        </span>
                      ) : null
                    )}
                    {members.length === 0 && <span className="text-xs text-muted">No players yet</span>}
                  </div>
                  <span className="tf-label inline-flex items-center gap-1.5 group-hover:text-ink transition-colors shrink-0">
                    Squad <ArrowRight className="w-3.5 h-3.5 transition-transform group-hover:translate-x-0.5" />
                  </span>
                </div>
              </Link>
            </Reveal>
          );
        })}
      </Stagger>
    </div>
  );
};

/** Sport switch (src/lib/sport): badminton tournaments get their own page. */
export const PublicTeamsPage: React.FC = () => {
  const { tournament } = useTournament();
  return featuresOf(tournament).categories ? <BadmintonEntriesPage /> : <FootballPublicTeamsPage />;
};
