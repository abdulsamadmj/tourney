/**
 * A badminton tournament's overview (public /): name, venue, date; on court now (one row per court),
 * up next, the latest results, and each category's state (entries, round, champion). No auction.
 */
import React, { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { PageLoader } from '@/components/ui/Loader';
import { Panel } from '@/components/ui/Panel';
import { Tag, LiveIndicator } from '@/components/ui/Badge';
import { buttonClass } from '@/components/ui/Button';
import { useTournament } from '@/features/tournament/TournamentContext';
import { hhmm12 } from '@/lib/clock12';
import { categoryRounds, isBye } from '@/lib/sport/badmintonDraw';
import type { BadmintonCategory } from '@/lib/sport/badminton';
import type { Match, Team } from '@/types/database.types';
import { BadmintonMatchRow, EntryFace, byTime, matchCategory, settingsOf, useBadmintonData, useRoundLabels, winnerSideOf } from './shared';

/** Where a category is: no entries, entries in, a round on, or its champion. */
function categoryState(c: BadmintonCategory, matches: Match[], teams: Team[], teamById: Map<string, Team>): { text: string; champion: Team | null; live: boolean } {
  const entries = teams.filter(t => t.category === c.id).length;
  const rounds = categoryRounds(matches, c.id);
  const mine = matches.filter(m => m.category === c.id);
  const live = mine.some(m => m.status === 'live');
  if (!rounds.length) return { text: entries ? `${entries} ${entries === 1 ? 'entry' : 'entries'} · draw to come` : 'Entries open', champion: null, live };
  const last = rounds[rounds.length - 1];
  if (last.matches.length === 1 && last.matches[0].status === 'completed') {
    const f = last.matches[0];
    const side = winnerSideOf(f);
    const id = side === 'home' ? f.home_team_id : side === 'away' ? f.away_team_id : null;
    return { text: 'Champion', champion: (id && teamById.get(id)) || null, live };
  }
  const left = last.matches.filter(m => m.status !== 'completed' && !isBye(m)).length;
  return { text: `${last.title} · ${left ? `${left} to play` : 'done'}`, champion: null, live };
}

export const BadmintonHomePage: React.FC = () => {
  const { tournament, settings, path } = useTournament();
  const b = settingsOf(settings);
  const data = useBadmintonData(tournament.id);
  const labelOf = useRoundLabels(data.matches);
  const real = useMemo(() => data.matches.filter(m => !isBye(m)), [data.matches]);
  const live = useMemo(() => real.filter(m => m.status === 'live').sort((a, b2) => (a.venue ?? '').localeCompare(b2.venue ?? '')), [real]);
  const upcoming = useMemo(() => real.filter(m => m.status === 'scheduled').sort(byTime), [real]);
  const results = useMemo(() => real.filter(m => m.status === 'completed').sort((a, b2) => (b2.completed_at ?? '').localeCompare(a.completed_at ?? '') || b2.match_number - a.match_number), [real]);
  if (data.loading) return <PageLoader label="Loading tournament" />;

  const dateLabel = tournament.tournament_date
    ? new Date(`${tournament.tournament_date}T00:00:00`).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })
    : null;
  // Next per court: the first scheduled match on each court not playing now.
  const busy = new Set(live.map(m => m.venue));
  const nextPerCourt = b.courts.map(c => upcoming.find(m => m.venue === c && !busy.has(c))).filter((m): m is Match => !!m);
  const row = (m: Match) => <BadmintonMatchRow key={m.id} match={m} teamById={data.teamById} label={labelOf(m)} category={matchCategory(b, m)} showCategory />;

  return (
    <div className="flex flex-col gap-6 lg:gap-8" data-testid="badminton-home">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
        <h1 className="tf-display text-[28px] sm:text-[40px]">{tournament.name}</h1>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1 tf-label">
          {tournament.venue_name && <span className="text-ink">{tournament.venue_name}</span>}
          {dateLabel && <span className="tabular-nums">{dateLabel}</span>}
          {tournament.start_time && tournament.end_time && (
            <span className="tabular-nums">
              {hhmm12(tournament.start_time.slice(0, 5))} to {hhmm12(tournament.end_time.slice(0, 5))}
            </span>
          )}
          <span>
            {b.courts.length} {b.courts.length === 1 ? 'court' : 'courts'}
          </span>
        </div>
      </div>

      {live.length > 0 ? (
        <section className="flex flex-col gap-3" aria-label="On court now">
          <h2 className="tf-label text-ink flex items-center gap-3">
            <LiveIndicator label="On court now" />
            <span className="h-px flex-1 bg-line" aria-hidden />
            <Link to={path('/live')} className={buttonClass('primary', 'sm')}>
              Watch live <ArrowRight />
            </Link>
          </h2>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">{live.map(row)}</div>
        </section>
      ) : nextPerCourt.length > 0 ? (
        <section className="flex flex-col gap-3" aria-label="Up next">
          <h2 className="tf-label text-ink flex items-center gap-3">
            Up next
            <span className="h-px flex-1 bg-line" aria-hidden />
          </h2>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">{nextPerCourt.map(row)}</div>
        </section>
      ) : null}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <Panel
          className="lg:col-span-7"
          padded={false}
          title="Categories"
          actions={
            <Link to={path('/draws')} className="inline-flex items-center gap-1.5">
              Draws <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          }
        >
          {b.categories.length ? (
            <ul className="divide-y divide-line">
              {b.categories.map(c => {
                const st = categoryState(c, data.matches, data.teams, data.teamById);
                return (
                  <li key={c.id}>
                    <Link to={path('/draws')} className="flex items-center gap-3 px-4 py-3 hover:bg-surface-2 transition-colors" data-testid={`home-category-${c.id}`}>
                      <span className="font-mono font-bold text-xs w-9 shrink-0 text-muted">{c.id}</span>
                      <span className="min-w-0 flex-1">
                        <span className="block font-semibold text-ink truncate">{c.name}</span>
                        <span className="block text-xs text-muted truncate">{st.text}</span>
                      </span>
                      {st.live && <LiveIndicator label="Live" />}
                      {st.champion && (
                        <span className="flex items-center gap-2 min-w-0 max-w-[45%]">
                          <EntryFace team={st.champion} size={26} />
                          <span className="text-sm font-bold text-ink truncate">{st.champion.name}</span>
                          <Tag tone="accent">Champion</Tag>
                        </span>
                      )}
                    </Link>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="px-4 py-10 text-sm text-muted text-center">The categories are being set up.</p>
          )}
        </Panel>

        <Panel
          className="lg:col-span-5"
          padded={false}
          title="Results"
          actions={
            <Link to={path('/fixtures')} className="inline-flex items-center gap-1.5">
              All fixtures <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          }
        >
          {results.length ? (
            <div className="p-3 flex flex-col gap-3">{results.slice(0, 4).map(row)}</div>
          ) : (
            <p className="px-4 py-10 text-sm text-muted text-center">{real.length ? 'Results appear here as matches finish.' : 'Fixtures appear once the draws are made.'}</p>
          )}
        </Panel>
      </div>

      <div className="flex flex-wrap gap-2">
        <Link to={path('/teams')} className={buttonClass('secondary', 'sm')}>
          {data.teams.length} entries <ArrowRight />
        </Link>
        <Link to={path('/stats')} className={buttonClass('quiet', 'sm')}>
          Player stats <ArrowRight />
        </Link>
      </div>
    </div>
  );
};
