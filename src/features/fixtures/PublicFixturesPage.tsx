import { BadmintonFixturesPage } from '@/features/badminton/BadmintonFixtures';
import { featuresOf } from '@/lib/sport/sport';
import React, { useEffect, useMemo, useState } from 'react';
import { dataService } from '@/lib/supabase/dataService';
import { PageHeader } from '@/components/ui/PageHeader';
import { PageLoader } from '@/components/ui/Loader';
import { Stagger, Reveal } from '@/components/ui/Reveal';
import { useTournament } from '@/features/tournament/TournamentContext';
import { useTournamentLive } from '@/features/tournament/live/useTournamentLive';
import { FixtureList } from '@/features/tournament/bracket/FixtureList';
import { resolveFormat, type FormatMatch } from '@/features/tournament/bracket/labels';

type Filter = 'all' | 'live' | 'upcoming' | 'completed';

const FILTERS: { id: Filter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'live', label: 'Live' },
  { id: 'upcoming', label: 'Upcoming' },
  { id: 'completed', label: 'Results' },
];

/** PublicFixturesPage of a football tournament (badminton: BadmintonFixturesPage). */
const FootballPublicFixturesPage: React.FC = () => {
  const { tournament, settings } = useTournament();
  const live = useTournamentLive(tournament.id);
  const format = resolveFormat(live, settings);
  const [matches, setMatches] = useState<FormatMatch[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<Filter>('all');

  useEffect(() => {
    let alive = true;
    let unsubscribe: (() => void) | undefined;
    const fetchMatches = async () => {
      const matchesData = await dataService.getMatches(tournament.id);
      if (alive) setMatches(matchesData as FormatMatch[]);
      return tournament.id;
    };
    fetchMatches()
      .then(id => {
        if (alive) unsubscribe = dataService.subscribeLiveMatches(id, () => void fetchMatches().catch(() => undefined));
      })
      .catch(err => console.error('Failed to load fixtures', err))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
      unsubscribe?.();
    };
  }, [tournament.id]);

  const counts = useMemo(
    () => ({
      all: matches.length,
      live: matches.filter(m => m.status === 'live').length,
      upcoming: matches.filter(m => m.status === 'scheduled').length,
      completed: matches.filter(m => m.status === 'completed').length,
    }),
    [matches]
  );

  const filtered = useMemo(
    () =>
      matches.filter(m => {
        if (filter === 'live') return m.status === 'live';
        if (filter === 'upcoming') return m.status === 'scheduled';
        if (filter === 'completed') return m.status === 'completed';
        return true;
      }),
    [matches, filter]
  );
  const pitches = Math.max(1, format.schedule.pitches);
  const empty =
    matches.length === 0
      ? format.type === 'groups_knockout'
        ? 'Groups are drawn live: the fixtures appear here after the group draw.'
        : 'No fixtures yet.'
      : `No ${filter === 'all' ? '' : FILTERS.find(f => f.id === filter)?.label.toLowerCase()} matches right now.`;

  if (loading) return <PageLoader label="Loading schedule" />;

  return (
    <div className="flex flex-col gap-8">
      <PageHeader
        eyebrow={`${counts.all} matches · ${pitches === 1 ? 'single turf' : `${pitches} pitches`}`}
        title="Fixtures"
        actions={
          <div className="tf-seg" role="group" aria-label="Filter matches">
            {FILTERS.map(f => (
              <button
                key={f.id}
                type="button"
                onClick={() => setFilter(f.id)}
                aria-pressed={filter === f.id}
                className="tf-seg-btn"
              >
                {f.label}
                <span className="tf-seg-count">{counts[f.id]}</span>
              </button>
            ))}
          </div>
        }
      />

      <Stagger key={filter} className="flex flex-col gap-8">
        <Reveal>
          <FixtureList matches={filtered} groups={live.groups} league={format.type === 'league'} empty={empty} />
        </Reveal>
      </Stagger>
    </div>
  );
};

/** Sport switch (src/lib/sport): badminton tournaments get their own page. */
export const PublicFixturesPage: React.FC = () => {
  const { tournament } = useTournament();
  return featuresOf(tournament).categories ? <BadmintonFixturesPage /> : <FootballPublicFixturesPage />;
};
