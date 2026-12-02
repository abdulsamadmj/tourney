import React, { useEffect, useMemo, useState } from 'react';
import { dataService } from '@/lib/supabase/dataService';
import type { Match, MatchStage } from '@/types/database.types';
import { Scoreboard, stageLabel } from '@/components/ui/Scoreboard';
import { PageHeader } from '@/components/ui/PageHeader';
import { PageLoader } from '@/components/ui/Loader';
import { Stagger, Reveal } from '@/components/ui/Reveal';

type Filter = 'all' | 'live' | 'upcoming' | 'completed';

const FILTERS: { id: Filter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'live', label: 'Live' },
  { id: 'upcoming', label: 'Upcoming' },
  { id: 'completed', label: 'Results' },
];

const STAGE_ORDER: MatchStage[] = ['group', 'quarter_final', 'semi_final', 'third_place', 'final'];

export const PublicFixturesPage: React.FC = () => {
  const [matches, setMatches] = useState<Match[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<Filter>('all');

  useEffect(() => {
    let alive = true;
    let unsubscribe: (() => void) | undefined;
    const fetchMatches = async () => {
      const { tournament } = await dataService.getTournament();
      const matchesData = await dataService.getMatches(tournament.id);
      if (alive) setMatches(matchesData);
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
  }, []);

  const counts = useMemo(
    () => ({
      all: matches.length,
      live: matches.filter(m => m.status === 'live').length,
      upcoming: matches.filter(m => m.status === 'scheduled').length,
      completed: matches.filter(m => m.status === 'completed').length,
    }),
    [matches]
  );

  const groups = useMemo(() => {
    const filtered = matches
      .filter(m => {
        if (filter === 'live') return m.status === 'live';
        if (filter === 'upcoming') return m.status === 'scheduled';
        if (filter === 'completed') return m.status === 'completed';
        return true;
      })
      .sort((a, b) => a.match_number - b.match_number);
    return STAGE_ORDER.map(stage => ({ stage, matches: filtered.filter(m => m.stage === stage) })).filter(g => g.matches.length);
  }, [matches, filter]);

  if (loading) return <PageLoader label="Loading schedule" />;

  return (
    <div className="flex flex-col gap-8">
      <PageHeader
        eyebrow={`${counts.all} matches · single turf`}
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
        {groups.map(group => (
          <Reveal as="section" key={group.stage} className="flex flex-col gap-3">
            <h2 className="tf-label text-ink flex items-center gap-3">
              {stageLabel(group.stage)}
              <span className="h-px flex-1 bg-line" aria-hidden />
              <span className="tabular-nums">{group.matches.length}</span>
            </h2>
            <div className="flex flex-col gap-3">
              {group.matches.map(match => (
                <Scoreboard key={match.id} match={match} />
              ))}
            </div>
          </Reveal>
        ))}
        {groups.length === 0 && (
          <Reveal className="tf-panel py-16 text-center text-sm text-muted">
            No {filter === 'all' ? '' : FILTERS.find(f => f.id === filter)?.label.toLowerCase()} matches right now.
          </Reveal>
        )}
      </Stagger>
    </div>
  );
};
