/**
 * Admin overview and setup checklist of a badminton tournament: no auction, captains or wallets.
 * Setup: categories, courts, entries, round-1 draws; the overview: numbers, matches on court, and
 * the places the day is run from (categories, fixtures, the referee console, the big screen).
 */
import React from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight, Calendar, Check, MonitorPlay, PlaySquare, RotateCcw, Trophy } from 'lucide-react';
import { Button, buttonClass } from '@/components/ui/Button';
import { Tag } from '@/components/ui/Badge';
import { PageLoader } from '@/components/ui/Loader';
import { useToast } from '@/components/ui/Toast';
import { useAuth } from '@/features/authentication/AuthContext';
import { useTournament } from '@/features/tournament/TournamentContext';
import { dataService } from '@/lib/supabase/dataService';
import { tPath } from '@/lib/tournament/paths';
import { isBye } from '@/lib/sport/badmintonDraw';
import { BadmintonMatchRow, matchCategory, settingsOf, useBadmintonData, useRoundLabels } from './shared';

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Admin -> Setup (badminton). */
export const BadmintonSetupPage: React.FC = () => {
  const { tournament, settings, path } = useTournament();
  const b = settingsOf(settings);
  const data = useBadmintonData(tournament.id);
  if (data.loading) return <PageLoader label="Loading setup" />;
  const entriesOf = (id: string) => data.teams.filter(t => t.category === id).length;
  const drawnOf = (id: string) => data.matches.some(m => m.category === id);
  const rows: { id: string; title: string; done: boolean; state: string; to: string; cta: string }[] = [
    {
      id: 'categories',
      title: 'Categories',
      done: b.categories.length > 0,
      state: b.categories.length ? b.categories.map(c => c.name).join(', ') : 'Add the events: singles, doubles, juniors.',
      to: '/admin/categories',
      cta: 'Categories',
    },
    { id: 'courts', title: 'Courts', done: b.courts.length > 0, state: b.courts.join(', ') || 'Name your courts.', to: '/admin/categories', cta: 'Courts' },
    {
      id: 'entries',
      title: 'Entries',
      done: b.categories.length > 0 && b.categories.every(c => entriesOf(c.id) >= 2),
      state: b.categories.length ? b.categories.map(c => `${c.id} ${entriesOf(c.id)}`).join(' · ') : 'Each category needs two entries or more.',
      to: '/admin/categories',
      cta: 'Add entries',
    },
    {
      id: 'draws',
      title: 'Round 1 draws',
      done: b.categories.length > 0 && b.categories.every(c => drawnOf(c.id)),
      state: `${b.categories.filter(c => drawnOf(c.id)).length} of ${plural(b.categories.length, 'category', 'categories')} drawn.`,
      to: '/admin/categories',
      cta: 'Draw',
    },
    { id: 'schedule', title: 'Times and courts', done: data.matches.length > 0, state: 'Check each match’s start time and court.', to: '/admin/fixtures', cta: 'Fixtures' },
  ];
  return (
    <div className="space-y-5 max-w-3xl" data-testid="setup-page">
      <div>
        <h1 className="tf-page-title max-sm:!whitespace-normal">Set up {tournament.name}</h1>
        <p className="text-xs sm:text-sm text-muted mt-1.5">Categories, entries, then the draws. No auction or captains for badminton.</p>
      </div>
      <ol className="tf-panel divide-y divide-line list-none">
        {rows.map((r, i) => (
          <li key={r.id} data-testid={`setup-${r.id}`} data-done={r.done ? 'true' : 'false'} className="flex flex-col sm:flex-row sm:items-center gap-3 px-4 sm:px-5 py-4">
            <div className="flex items-start gap-3.5 min-w-0 flex-1">
              <span aria-hidden className={`mt-0.5 inline-flex items-center justify-center w-7 h-7 shrink-0 rounded-full border text-xs font-mono font-bold ${r.done ? 'bg-good text-bg border-transparent' : 'border-line text-muted'}`}>
                {r.done ? <Check className="w-4 h-4" strokeWidth={3} /> : i + 1}
              </span>
              <div className="min-w-0">
                <h2 className="font-display font-bold text-ink flex flex-wrap items-center gap-2">
                  {r.title}
                  {r.done && <Tag tone="good">Done</Tag>}
                </h2>
                <p className="text-xs text-muted mt-0.5">{r.state}</p>
              </div>
            </div>
            <Link to={path(r.to)} className={`${buttonClass(r.done ? 'secondary' : 'primary', 'sm')} self-start sm:self-auto ml-[42px] sm:ml-0`}>
              {r.cta} <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </li>
        ))}
      </ol>
    </div>
  );
};

/** Admin -> Overview (badminton). */
export const BadmintonAdminOverview: React.FC = () => {
  const { tournament, settings, path, slug } = useTournament();
  const { isDemoMode, config, refresh } = useAuth();
  const { success } = useToast();
  const navigate = useNavigate();
  const b = settingsOf(settings);
  const data = useBadmintonData(tournament.id);
  const labelOf = useRoundLabels(data.matches);
  if (data.loading) return <PageLoader label="Loading" />;
  const real = data.matches.filter(m => !isBye(m));
  const live = real.filter(m => m.status === 'live');
  const played = real.filter(m => m.status === 'completed').length;
  const players = data.teams.reduce((n, t) => n + (t.members?.length ?? 0), 0);
  const stats = [
    { label: 'Categories', value: b.categories.length },
    { label: 'Entries', value: data.teams.length },
    { label: 'Players', value: players },
    { label: 'Matches played', value: `${played} / ${real.length}` },
  ];
  const shortcuts = [
    { to: path('/admin/categories'), icon: Trophy, title: 'Categories and draws', text: 'Events, entries, courts; draw round 1 of each category.' },
    { to: path('/admin/fixtures'), icon: Calendar, title: 'Fixtures', text: 'Every match by time; move a match to another time or court.' },
    { to: path('/referee'), icon: PlaySquare, title: 'Referee console', text: 'Score a match rally by rally from a phone at the court.' },
    { to: path('/live'), icon: MonitorPlay, title: 'Big screen', text: 'The live dashboard for the hall: every court, up next, the draws.' },
  ];
  const resetDemo = () => {
    if (!window.confirm('Reset all demo data? Every tournament you created in the demo is removed.')) return;
    dataService.resetDemoData();
    success('Reset complete', 'Demo tournament restored; tournaments created in the demo were removed.');
    void refresh();
    const seed = config.default_tournament_slug;
    if (seed && seed !== slug) navigate(tPath(seed, '/admin'), { replace: true });
  };
  return (
    <div className="space-y-6" data-testid="badminton-admin-overview">
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div className="min-w-0">
          <p className="font-mono text-[11px] uppercase tracking-widest text-muted">
            Badminton{tournament.venue_name ? ` · ${tournament.venue_name}` : ''}
          </p>
          <h1 className="tf-page-title font-display text-ink text-2xl sm:text-3xl font-bold tracking-tight mt-1.5 max-sm:!whitespace-normal">{tournament.name}</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {isDemoMode && (
            <Button variant="ghost" size="sm" onClick={resetDemo}>
              <RotateCcw className="w-3.5 h-3.5" /> Reset Demo
            </Button>
          )}
          <Link to={path('/admin/categories')} className={buttonClass('primary', 'sm')}>
            <Trophy className="w-3.5 h-3.5" /> Categories
          </Link>
        </div>
      </div>

      {(b.categories.length === 0 || data.teams.length === 0 || data.matches.length === 0) && (
        <Link to={path('/admin/setup')} data-testid="overview-setup-banner" className="tf-panel group flex items-center gap-3 px-4 py-3 hover:bg-surface-2 transition-colors border-l-4 border-l-accent">
          <div className="min-w-0 flex-1">
            <p className="font-display font-bold text-ink text-sm">Finish setup</p>
            <p className="text-xs text-muted">{b.categories.length === 0 ? 'Add the categories.' : data.teams.length === 0 ? 'Add the entries of each category.' : 'Draw round 1 of each category.'}</p>
          </div>
          <ArrowRight className="w-4 h-4 text-ink transition-transform group-hover:translate-x-1 shrink-0" />
        </Link>
      )}

      <div className="tf-panel grid grid-cols-2 lg:grid-cols-4 divide-x divide-y lg:divide-y-0 divide-line">
        {stats.map(s => (
          <div key={s.label} className="tf-stat px-5 py-4">
            <div className="font-display text-4xl font-bold text-ink tabular-nums leading-none">{s.value}</div>
            <div className="mt-2 text-[11px] font-display font-bold uppercase tracking-wider text-muted">{s.label}</div>
          </div>
        ))}
      </div>

      {live.length > 0 && (
        <section className="flex flex-col gap-3" aria-label="On court now">
          <h2 className="tf-label text-ink">On court now</h2>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            {live.map(m => (
              <BadmintonMatchRow key={m.id} match={m} teamById={data.teamById} label={labelOf(m)} category={matchCategory(b, m)} showCategory />
            ))}
          </div>
        </section>
      )}

      <section className="tf-panel divide-y divide-line">
        {shortcuts.map(c => (
          <Link key={c.to} to={c.to} className="group flex items-center gap-4 px-5 py-4 hover:bg-surface-2 transition-colors">
            <c.icon className="w-5 h-5 text-muted group-hover:text-accent shrink-0" />
            <div className="min-w-0 flex-1">
              <h3 className="font-display font-bold text-ink">{c.title}</h3>
              <p className="text-xs text-muted mt-0.5 leading-relaxed">{c.text}</p>
            </div>
            <ArrowRight className="w-4 h-4 text-ink transition-transform group-hover:translate-x-1 shrink-0" />
          </Link>
        ))}
      </section>
    </div>
  );
};
