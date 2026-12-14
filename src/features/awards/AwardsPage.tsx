/**
 * /t/:slug/awards: the season's individual awards once the organisers have ended the season
 * (AdminAwardsPage, lib/tournament/awards.ts). Each award: its title, the winner's photo (or
 * initials), name and team, the stat behind it and the organisers' line. In the tournament's theme
 * (tokens only); match stats only, never ratings.
 */
import React from 'react';
import { Link } from 'react-router-dom';
import { Trophy } from 'lucide-react';
import { useTournament } from '@/features/tournament/TournamentContext';
import { PageHeader } from '@/components/ui/PageHeader';
import { PageLoader } from '@/components/ui/Loader';
import { Crest } from '@/components/ui/Crest';
import { Reveal, Stagger } from '@/components/ui/Reveal';
import { usePlayerLookups, usePlayerModule } from '@/features/player/usePlayerModule';
import { awardsOf, statLine } from '@/lib/tournament/awards';

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map(w => w[0])
    .join('')
    .toUpperCase();

export const AwardsPage: React.FC = () => {
  const { tournament, settings, path, isManager } = useTournament();
  const awards = awardsOf(settings);
  const data = usePlayerModule(tournament.id);
  const { playerById, teamById, memberOf } = usePlayerLookups(data);

  if (!awards.published) {
    return (
      <div className="flex flex-col gap-6" data-testid="awards-page">
        <PageHeader eyebrow={tournament.name} title="Awards" description="The season's individual awards appear here once the season ends." />
        <p className="tf-panel px-4 py-10 text-sm text-muted text-center">
          No awards yet.{' '}
          {isManager ? (
            <Link to={path('/admin/awards')} className="underline underline-offset-2 text-ink">
              End the season and hand them out
            </Link>
          ) : (
            <Link to={path('/stats')} className="underline underline-offset-2 text-ink">
              See the stats so far
            </Link>
          )}
        </p>
      </div>
    );
  }
  if (data.loading) return <PageLoader label="Loading awards" />;

  const statsOf = new Map(data.stats.map(s => [s.player_id, s]));
  return (
    <div data-testid="awards-page">
      <Stagger className="flex flex-col gap-8">
        <PageHeader eyebrow={tournament.name} title="Season awards" description="The individual awards of the season." />
        <ul className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {awards.items.map(a => {
            const p = a.player_id ? playerById.get(a.player_id) : undefined;
            const s = a.player_id ? statsOf.get(a.player_id) : undefined;
            const teamId = s?.team_id ?? (a.player_id ? memberOf.get(a.player_id)?.team.id : undefined);
            const team = teamId ? teamById.get(teamId) : undefined;
            const line = statLine(s, a.stat);
            return (
              <Reveal key={a.id} as="li">
                <article className="tf-panel p-5 h-full flex flex-col gap-4 border-t-4 border-t-accent" data-testid={`award-card-${a.id}`}>
                  <h2 className="tf-label text-accent flex items-center gap-2">
                    <Trophy className="w-4 h-4" aria-hidden />
                    {a.title}
                  </h2>
                  {p ? (
                    <Link to={path(`/players/${p.id}`)} className="flex items-center gap-4 min-w-0 group">
                      <span className="w-20 h-20 shrink-0 overflow-hidden rounded-card-sm bg-surface-2 border border-line grid place-items-center font-display font-extrabold text-2xl text-muted">
                        {p.photo_url ? <img src={p.photo_url} alt="" className="w-full h-full object-cover" loading="lazy" /> : initials(p.full_name)}
                      </span>
                      <span className="min-w-0 flex flex-col gap-1.5">
                        <span className="font-display font-extrabold text-2xl leading-tight text-ink group-hover:underline underline-offset-2">{p.full_name}</span>
                        {team && (
                          <span className="flex items-center gap-1.5 text-sm text-muted min-w-0">
                            <Crest team={team} size={18} />
                            <span className="truncate">{team.name}</span>
                          </span>
                        )}
                        {line && <span className="font-mono font-bold tabular-nums text-sm text-ink">{line}</span>}
                      </span>
                    </Link>
                  ) : (
                    <p className="text-sm text-muted">To be announced</p>
                  )}
                  {a.note && <p className="text-sm text-muted border-t border-line pt-3">{a.note}</p>}
                </article>
              </Reveal>
            );
          })}
        </ul>
        <p className="text-sm text-muted">
          <Link to={path('/stats')} className="underline underline-offset-2 text-ink">
            Full player stats
          </Link>
        </p>
      </Stagger>
    </div>
  );
};

export default AwardsPage;
