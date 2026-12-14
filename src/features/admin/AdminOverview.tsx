import { BadmintonAdminOverview } from '@/features/badminton/BadmintonAdmin';
import { featuresOf } from '@/lib/sport/sport';
import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { tPath } from '@/lib/tournament/paths';
import { dataService } from '@/lib/supabase/dataService';
import { useTournament } from '@/features/tournament/TournamentContext';
import { useAuth } from '@/features/authentication/AuthContext';
import { useToast } from '@/components/ui/Toast';
import type { Tournament, TournamentSettings, Team, Player, Match } from '@/types/database.types';
import {
  Gavel,
  Calendar,
  CheckCircle,
  ArrowRight,
  RotateCcw,
  ListChecks,
  Sliders,
  PlaySquare,
  HandCoins,
  Trophy,
} from 'lucide-react';
import { awardsOf } from '@/lib/tournament/awards';
import { Button } from '@/components/ui/Button';
import { MatchStatusBadge } from '@/components/ui/Badge';
import { monogram, walletLeft, memberCount } from '@/features/auction/live/teamIdentity';
import { inkOn } from '@/components/ui/Crest';

/** AdminOverview of a football tournament (badminton: BadmintonAdminOverview). */
const FootballAdminOverview: React.FC = () => {
  const { success, error } = useToast();
  const { path, slug, settings: liveSettings } = useTournament();
  const awards = awardsOf(liveSettings);
  const { isDemoMode, config, refresh } = useAuth();
  const navigate = useNavigate();
  const [tournament, setTournament] = useState<Tournament | null>(null);
  const [settings, setSettings] = useState<TournamentSettings | null>(null);
  const [teams, setTeams] = useState<Team[]>([]);
  const [players, setPlayers] = useState<Player[]>([]);
  const [matches, setMatches] = useState<Match[]>([]);
  const [loading, setLoading] = useState(true);

  const loadData = async () => {
    try {
      setLoading(true);
      const { tournament: t, settings: s } = await dataService.getTournament();
      setTournament(t);
      setSettings(s);

      const [teamsData, playersData, matchesData] = await Promise.all([
        dataService.getTeams(t.id),
        dataService.getPlayers(t.id),
        dataService.getMatches(t.id),
      ]);

      setTeams(teamsData);
      setPlayers(playersData);
      setMatches(matchesData);
    } catch (err: any) {
      error('Failed to load dashboard', err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const handleStatusChange = async (newStatus: any) => {
    if (!tournament) return;
    try {
      const updated = await dataService.updateTournament(tournament.id, { status: newStatus });
      setTournament(updated);
      success('Tournament status updated', `Current state: ${newStatus.toUpperCase()}`);
    } catch (err: any) {
      error('Failed to update status', err.message);
    }
  };

  const handleResetDemo = () => {
    if (window.confirm('Reset all demo data? The demo tournament goes back to its default state and every tournament you created in the demo is removed.')) {
      dataService.resetDemoData();
      success('Reset complete', 'Demo tournament restored; tournaments created in the demo were removed.');
      void refresh();
      // A tournament created in the demo is gone after the reset: go to the restored one.
      const seed = config.default_tournament_slug;
      if (seed && seed !== slug) navigate(tPath(seed, '/admin'), { replace: true });
      else loadData();
    }
  };

  if (loading || !tournament) {
    return (
      <div className="py-20 flex flex-col items-center justify-center gap-3">
        <div className="w-10 h-10 rounded-full border-2 border-line border-t-accent animate-spin" />
        <p className="text-muted font-mono text-xs uppercase tracking-widest">Loading Admin Suite...</p>
      </div>
    );
  }

  const auctionPoolCount = players.filter((p) => p.registration_status === 'auction_pool').length;
  const completedMatchesCount = matches.filter((m) => m.status === 'completed').length;
  const liveMatch = matches.find((m) => m.status === 'live');

  const lifecycleStages = ['draft', 'registration', 'auction', 'ready', 'in_progress', 'completed'];

  const stats: { label: string; value: React.ReactNode; note: string }[] = [
    { label: 'Registered Teams', value: teams.length, note: `Configured max: ${settings?.max_teams || 6}` },
    { label: 'Auction Pool', value: auctionPoolCount, note: 'Players awaiting bidding' },
    { label: 'Matches', value: `${completedMatchesCount} / ${matches.length}`, note: 'Sequential single turf' },
    { label: 'Team Budget', value: settings?.token_budget_per_team || 1000, note: 'Tokens allocated each' },
  ];

  const shortcuts = [
    {
      to: path('/admin/auction'),
      icon: Gavel,
      title: 'Live Auction Controller',
      text: 'Nominate players into the ring, accept real-time captain bids, sell players with atomic token deduction.',
      cta: 'Enter Controller',
    },
    {
      to: path('/admin/fixtures'),
      icon: Calendar,
      title: 'Single-Turf Scheduler',
      text: 'Auto-generate sequential single-turf matches respecting match duration, break intervals, and knockout brackets.',
      cta: 'Manage Fixtures',
    },
    {
      to: path('/admin/matches'),
      icon: PlaySquare,
      title: 'Live Scorer & Events',
      text: 'Update live match scores, log goal scorers, manage match clock, and trigger automatic knockout winner progression.',
      cta: 'Open Match Console',
    },
  ];

  const scheduleRows = [...matches]
    .sort((a, b) => a.match_number - b.match_number)
    .slice(0, 8);

  return (
    <div className="space-y-6">
      {/* Header row: tournament, venue, one primary action */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div className="min-w-0">
          <p className="font-mono text-[11px] uppercase tracking-widest text-muted">
            Venue: {tournament.venue_name}
          </p>
          <h1 className="tf-page-title font-display text-ink text-2xl sm:text-3xl font-bold tracking-tight mt-1.5 max-sm:!whitespace-normal">
            {tournament.name}
          </h1>
          <p className="text-muted text-sm mt-2 max-w-2xl leading-relaxed">{tournament.description}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isDemoMode && (
            <Button variant="ghost" size="sm" onClick={handleResetDemo}>
              <RotateCcw className="w-3.5 h-3.5" />
              Reset Demo
            </Button>
          )}
          <Link to={path('/admin/settings')}>
            <Button variant="secondary" size="sm">
              <Sliders className="w-3.5 h-3.5" />
              Tournament Rules
            </Button>
          </Link>
          {/* Fund page settings and payment claims (src/features/funding) */}
          <Link to={path('/admin/funding')}>
            <Button variant="secondary" size="sm">
              <HandCoins className="w-3.5 h-3.5" />
              Fund
            </Button>
          </Link>
          <Link to={path('/admin/auction')}>
            <Button variant="primary" size="sm">
              <Gavel className="w-3.5 h-3.5" />
              Auction Ring
            </Button>
          </Link>
        </div>
      </div>

      {/* Finish setup: only while the tournament has no teams or no players */}
      {(teams.length === 0 || players.length === 0) && (
        <Link
          to={path('/admin/setup')}
          data-testid="overview-setup-banner"
          className="tf-panel group flex items-center gap-3 px-4 py-3 hover:bg-surface-2 transition-colors border-l-4 border-l-accent"
        >
          <ListChecks className="w-5 h-5 text-muted group-hover:text-accent shrink-0" />
          <div className="min-w-0 flex-1">
            <p className="font-display font-bold text-ink text-sm">Finish setup</p>
            <p className="text-xs text-muted">
              {teams.length === 0 && players.length === 0
                ? 'Add teams and players to get the auction going.'
                : teams.length === 0
                  ? 'Add your teams to get the auction going.'
                  : 'Add your players to get the auction going.'}
            </p>
          </div>
          <ArrowRight className="w-4 h-4 text-ink transition-transform group-hover:translate-x-1 shrink-0" />
        </Link>
      )}

      {/* End the season: the individual awards (suggested from the stats, editable), then publish */}
      {teams.length > 0 && players.length > 0 && (
        <Link
          to={path('/admin/awards')}
          data-testid="overview-awards-banner"
          className="tf-panel group flex items-center gap-3 px-4 py-3 hover:bg-surface-2 transition-colors border-l-4 border-l-accent"
        >
          <Trophy className="w-5 h-5 text-muted group-hover:text-accent shrink-0" />
          <div className="min-w-0 flex-1">
            <p className="font-display font-bold text-ink text-sm">{awards.published ? 'Season awards' : 'End season'}</p>
            <p className="text-xs text-muted">
              {awards.published ? 'The awards are live. Change a winner or add an award.' : 'Hand out the individual awards: suggested from the player stats, all editable.'}
            </p>
          </div>
          <ArrowRight className="w-4 h-4 text-ink transition-transform group-hover:translate-x-1 shrink-0" />
        </Link>
      )}

      {/* Live match strip */}
      {liveMatch && (
        <div className="tf-panel flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 px-5 py-4 border-l-4 border-l-bad">
          <div className="flex items-center gap-4 min-w-0">
            <span className="tf-live font-mono text-xs uppercase tracking-widest text-bad whitespace-nowrap">
              Live {liveMatch.current_minute}'
            </span>
            <div className="min-w-0">
              <p className="text-[11px] font-display uppercase tracking-wider text-muted">
                Match In Progress (Minute {liveMatch.current_minute}')
              </p>
              <h3 className="font-display text-lg font-bold text-ink tabular-nums truncate">
                {liveMatch.home_team?.name} ({liveMatch.home_score}) vs ({liveMatch.away_score}){' '}
                {liveMatch.away_team?.name}
              </h3>
            </div>
          </div>
          <Link to={path('/admin/matches')}>
            <Button variant="danger" size="sm">
              <PlaySquare className="w-4 h-4" />
              Manage Live Scorer
            </Button>
          </Link>
        </div>
      )}

      {/* Stat strip */}
      <div className="tf-panel grid grid-cols-2 lg:grid-cols-4 divide-x divide-y lg:divide-y-0 divide-line">
        {stats.map((s) => (
          <div key={s.label} className="tf-stat px-5 py-4">
            <div className="font-display text-4xl sm:text-5xl font-bold text-ink tabular-nums leading-none">
              {s.value}
            </div>
            <div className="mt-2 text-[11px] font-display font-bold uppercase tracking-wider text-muted">
              {s.label}
            </div>
            <p className="text-[11px] text-muted mt-0.5">{s.note}</p>
          </div>
        ))}
      </div>

      {/* Lifecycle */}
      <section className="tf-panel">
        <div className="tf-panel-head flex items-center justify-between px-5 py-3 border-b border-line">
          <span className="text-xs font-bold font-display uppercase tracking-wider">
            Tournament Lifecycle State
          </span>
          <span className="text-xs font-mono font-bold text-ink uppercase">Active: {tournament.status}</span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-6 gap-px bg-line">
          {lifecycleStages.map((st) => {
            const isCurrent = tournament.status === st;
            const currentIndex = lifecycleStages.indexOf(tournament.status);
            const stepIndex = lifecycleStages.indexOf(st);
            const isPassed = stepIndex < currentIndex;

            return (
              <button
                key={st}
                onClick={() => handleStatusChange(st)}
                aria-pressed={isCurrent}
                className={`py-3 px-3 text-xs font-display uppercase tracking-wider font-bold transition-colors text-center flex items-center justify-center gap-1.5 cursor-pointer ${
                  isCurrent
                    ? 'bg-accent text-accent-ink'
                    : isPassed
                    ? 'bg-surface-2 text-ink hover:bg-surface'
                    : 'bg-surface text-muted hover:text-ink hover:bg-surface-2'
                }`}
              >
                <span>{st.replace('_', ' ')}</span>
                {isPassed && <CheckCircle className="w-3 h-3 text-good" />}
              </button>
            );
          })}
        </div>
      </section>

      <div className="grid grid-cols-1 xl:grid-cols-5 gap-6">
        {/* Schedule */}
        <section className="tf-panel xl:col-span-3">
          <div className="tf-panel-head flex items-center justify-between px-5 py-3 border-b border-line">
            <span className="text-xs font-bold font-display uppercase tracking-wider">Schedule</span>
            <Link to={path('/admin/fixtures')} className="text-xs font-mono text-ink underline decoration-accent decoration-2 underline-offset-4">
              Manage Fixtures
            </Link>
          </div>
          {scheduleRows.length > 0 ? (
            <table className="tf-table w-full text-sm">
              <thead>
                <tr className="text-left text-[11px] font-display uppercase tracking-wider text-muted">
                  <th className="px-5 py-2 font-bold">#</th>
                  <th className="py-2 font-bold">Match</th>
                  <th className="py-2 font-bold text-center">Score</th>
                  <th className="px-5 py-2 font-bold text-right">Status</th>
                </tr>
              </thead>
              <tbody>
                {scheduleRows.map((m) => (
                  <tr key={m.id} className="border-t border-line">
                    <td className="px-5 py-2.5 font-mono text-muted tabular-nums">{m.match_number}</td>
                    <td className="py-2.5 text-ink font-semibold">
                      {m.home_team?.name || 'TBD'} <span className="text-muted font-normal">vs</span>{' '}
                      {m.away_team?.name || 'TBD'}
                    </td>
                    <td className="py-2.5 text-center font-display font-bold text-ink tabular-nums">
                      {m.status === 'scheduled' ? '-' : `${m.home_score} : ${m.away_score}`}
                    </td>
                    <td className="px-5 py-2.5 text-right">
                      <MatchStatusBadge status={m.status} minute={m.current_minute} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <div className="px-5 py-10 text-center text-muted text-sm">No fixtures scheduled yet.</div>
          )}
        </section>

        {/* Teams */}
        <section className="tf-panel xl:col-span-2">
          <div className="tf-panel-head flex items-center justify-between px-5 py-3 border-b border-line">
            <span className="text-xs font-bold font-display uppercase tracking-wider">
              Registered Teams
            </span>
            <span className="text-xs font-mono text-muted tabular-nums">{teams.length}</span>
          </div>
          {teams.length > 0 ? (
            <table className="tf-table w-full text-sm">
              <thead>
                <tr className="text-left text-[11px] font-display uppercase tracking-wider text-muted">
                  <th className="px-5 py-2 font-bold">Team</th>
                  <th className="py-2 font-bold text-right">Squad</th>
                  <th className="px-5 py-2 font-bold text-right">TKN Left</th>
                </tr>
              </thead>
              <tbody>
                {teams.map((t) => (
                  <tr key={t.id} className="border-t border-line">
                    <td className="px-5 py-2.5">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span
                          className="tf-crest inline-flex items-center justify-center w-7 h-7 shrink-0 font-display font-bold text-[11px]"
                          style={{ background: t.primary_color, color: inkOn(t.primary_color) }}
                        >
                          {monogram(t.name)}
                        </span>
                        <span className="text-ink font-semibold truncate">{t.name}</span>
                      </div>
                    </td>
                    <td className="py-2.5 text-right font-mono text-muted tabular-nums">{memberCount(t)}</td>
                    <td className="px-5 py-2.5 text-right font-mono text-ink tabular-nums">{walletLeft(t)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <div className="px-5 py-10 text-center text-muted text-sm">No teams registered yet.</div>
          )}
        </section>
      </div>

      {/* Shortcuts */}
      <section className="tf-panel divide-y divide-line">
        {shortcuts.map((c) => (
          <Link
            key={c.to}
            to={c.to}
            className="group flex items-center gap-4 px-5 py-4 hover:bg-surface-2 transition-colors"
          >
            <c.icon className="w-5 h-5 text-muted group-hover:text-accent shrink-0" />
            <div className="min-w-0 flex-1">
              <h3 className="font-display font-bold text-ink">{c.title}</h3>
              <p className="text-xs text-muted mt-0.5 leading-relaxed">{c.text}</p>
            </div>
            <span className="hidden sm:flex items-center gap-1.5 text-xs font-bold font-display uppercase tracking-wider text-ink whitespace-nowrap">
              {c.cta}
              <ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-1" />
            </span>
          </Link>
        ))}
      </section>
    </div>
  );
};

/** Sport switch (src/lib/sport): badminton tournaments get their own page. */
export const AdminOverview: React.FC = () => {
  const { tournament } = useTournament();
  return featuresOf(tournament).categories ? <BadmintonAdminOverview /> : <FootballAdminOverview />;
};
