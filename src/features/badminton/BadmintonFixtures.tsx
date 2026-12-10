/**
 * Badminton fixtures (public /fixtures, and the admin's with an edit control): category chips, a
 * status filter, then the matches by start time (one heading per time: every court of that wave),
 * each row with the court, the round, both entries and the points of every game.
 */
import React, { useMemo, useState } from 'react';
import { PageHeader } from '@/components/ui/PageHeader';
import { PageLoader } from '@/components/ui/Loader';
import { useTournament } from '@/features/tournament/TournamentContext';
import { fixtureDay } from '@/features/tournament/bracket/fixtures';
import { isBye } from '@/lib/sport/badmintonDraw';
import type { Match } from '@/types/database.types';
import { BadmintonMatchRow, CategoryChips, byTime, matchCategory, settingsOf, timeOf, useBadmintonData, useRoundLabels, type BadmintonData } from './shared';

type Filter = 'all' | 'live' | 'upcoming' | 'completed';

const FILTERS: { id: Filter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'live', label: 'Live' },
  { id: 'upcoming', label: 'Upcoming' },
  { id: 'completed', label: 'Results' },
];

const passes = (m: Match, f: Filter) =>
  f === 'all' ? true : f === 'live' ? m.status === 'live' : f === 'upcoming' ? m.status === 'scheduled' : m.status === 'completed';

/** The list itself (category chips, filter, time sections), shared by the public and admin pages. */
export const BadmintonFixtureList: React.FC<{
  data: BadmintonData;
  aside?: (m: Match) => React.ReactNode;
  header?: (controls: React.ReactNode, count: number) => React.ReactNode;
}> = ({ data, aside, header }) => {
  const { settings } = useTournament();
  const b = settingsOf(settings);
  const [category, setCategory] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>('all');
  const labelOf = useRoundLabels(data.matches);
  // Byes are not fixtures (nobody plays): the draw page shows them.
  const real = useMemo(() => data.matches.filter(m => !isBye(m)), [data.matches]);
  const inCategory = useMemo(() => real.filter(m => !category || m.category === category), [real, category]);
  const shown = useMemo(() => inCategory.filter(m => passes(m, filter)).sort(byTime), [inCategory, filter]);
  const counts = useMemo(() => Object.fromEntries(b.categories.map(c => [c.id, real.filter(m => m.category === c.id).length])), [real, b.categories]);
  const days = new Set(shown.map(m => (m.scheduled_at ? fixtureDay(m.scheduled_at) : '')));
  const sections = useMemo(() => {
    const out: { key: string; title: string; matches: Match[] }[] = [];
    for (const m of shown) {
      const key = m.scheduled_at ?? 'tbd';
      const last = out[out.length - 1];
      if (last?.key === key) last.matches.push(m);
      else out.push({ key, title: m.scheduled_at ? `${timeOf(m)}${days.size > 1 ? ` · ${fixtureDay(m.scheduled_at)}` : ''}` : 'Time to be confirmed', matches: [m] });
    }
    return out;
  }, [shown, days.size]);

  const controls = (
    <div className="tf-seg" role="group" aria-label="Filter matches">
      {FILTERS.map(f => (
        <button key={f.id} type="button" onClick={() => setFilter(f.id)} aria-pressed={filter === f.id} className="tf-seg-btn">
          {f.label}
          <span className="tf-seg-count">{inCategory.filter(m => passes(m, f.id)).length}</span>
        </button>
      ))}
    </div>
  );

  return (
    <div className="flex flex-col gap-6" data-testid="badminton-fixtures">
      {header?.(controls, real.length)}
      {b.categories.length > 1 && <CategoryChips categories={b.categories} value={category} onChange={setCategory} counts={counts} />}
      {!header && <div className="overflow-x-auto -mx-4 px-4 sm:mx-0 sm:px-0">{controls}</div>}
      {sections.length === 0 ? (
        <div className="tf-panel py-16 px-4 text-center text-sm text-muted">
          {real.length === 0 ? 'No fixtures yet. Each category’s matches appear here once its round 1 is drawn.' : 'No matches here right now.'}
        </div>
      ) : (
        <div className="flex flex-col gap-7">
          {sections.map(sec => (
            <section key={sec.key} className="flex flex-col gap-3" aria-label={sec.title}>
              <h2 className="tf-label text-ink flex items-center gap-3">
                <span className="tabular-nums">{sec.title}</span>
                <span className="h-px flex-1 bg-line" aria-hidden />
                <span className="tabular-nums">{sec.matches.length}</span>
              </h2>
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                {sec.matches.map(m => (
                  <BadmintonMatchRow key={m.id} match={m} teamById={data.teamById} label={labelOf(m)} category={matchCategory(b, m)} showCategory={!category} aside={aside?.(m)} />
                ))}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
};

/** Public /fixtures of a badminton tournament. */
export const BadmintonFixturesPage: React.FC = () => {
  const { tournament, settings } = useTournament();
  const data = useBadmintonData(tournament.id);
  const courts = settingsOf(settings).courts.length;
  if (data.loading) return <PageLoader label="Loading schedule" />;
  return (
    <div className="flex flex-col gap-8">
      <BadmintonFixtureList
        data={data}
        header={(controls, count) => <PageHeader eyebrow={`${count} matches · ${courts} ${courts === 1 ? 'court' : 'courts'}`} title="Fixtures" actions={controls} />}
      />
    </div>
  );
};
