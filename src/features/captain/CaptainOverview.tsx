import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTournamentPath } from '@/features/tournament/TournamentContext';
import { dataService } from '@/lib/supabase/dataService';
import { useAuth } from '@/features/authentication/AuthContext';
import type { Team, Match, Auction } from '@/types/database.types';
import { Scoreboard } from '@/components/ui/Scoreboard';
import { Gavel, Users, Coins, ArrowRight, CalendarDays } from 'lucide-react';
import { LineupLink } from '@/features/matchday/lineup/LineupLink';
import type { FormatMatch } from '@/features/tournament/bracket/labels';
import { nextTeamMatch } from './nextMatch';
import { monogram } from '@/features/auction/live/teamIdentity';
import { inkOn } from '@/components/ui/Crest';
import { Button } from '@/components/ui/Button';

export const CaptainOverview: React.FC = () => {
  const path = useTournamentPath();
  const { profile, captainTeam } = useAuth();
  const [team, setTeam] = useState<Team | null>(null);
  const [auction, setAuction] = useState<Auction | null>(null);
  const [teamMatches, setTeamMatches] = useState<Match[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const loadCaptainData = async () => {
      try {
        setLoading(true);
        setError(null);
        const { tournament } = await dataService.getTournament();
        const [teams, aucData, matches] = await Promise.all([
          dataService.getTeams(tournament.id),
          dataService.getAuctionSession(tournament.id),
          dataService.getMatches(tournament.id),
        ]);

        // The team their player captains (players.is_captain): the session's captainTeam.
        const myTeam = teams.find((t) => t.id === captainTeam?.id) ?? teams.find((t) => t.captain_user_id === profile?.id);
        if (!myTeam) {
          setError('You are not the captain of a team. Please contact the tournament administrator.');
          setTeam(null);
          return;
        }
        setTeam(myTeam);
        setAuction(aucData);

        const filtered = matches.filter(
          (m) => m.home_team_id === myTeam.id || m.away_team_id === myTeam.id
        );
        setTeamMatches(filtered);
      } catch (err: any) {
        console.error('Failed to load captain overview', err);
        setTeam(null);
        setError(err?.message ?? 'Failed to load captain dashboard.');
      } finally {
        setLoading(false);
      }
    };
    loadCaptainData();
  }, [profile, captainTeam?.id]);

  if (loading) {
    return (
      <div className="py-20 flex flex-col items-center justify-center gap-3">
        <div className="w-10 h-10 rounded-full border-2 border-line border-t-accent animate-spin" />
        <p className="text-muted font-mono text-xs uppercase tracking-widest">Opening Captain Hub...</p>
      </div>
    );
  }

  if (error || !team) {
    return (
      <div className="py-20 flex flex-col items-center justify-center gap-4">
        <div className="tf-panel p-4 max-w-md text-center border-l-4 border-l-bad">
          <p className="text-bad font-semibold text-sm">Unable to open Captain Hub</p>
          <p className="text-muted text-xs mt-2">
            {error ?? 'You are not the captain of a team yet. Please contact the tournament administrator.'}
          </p>
        </div>
      </div>
    );
  }

  const members = team.members || [];
  const wallet = team.wallet;
  const remainingTokens = wallet ? wallet.allocated_tokens - wallet.spent_tokens : 1000;
  const nextMatch = nextTeamMatch(teamMatches, team.id);

  const stats = [
    { label: 'Remaining Budget', value: `${remainingTokens}`, unit: 'TKN', note: `Spent: ${wallet?.spent_tokens || 0} TKN`, tone: 'text-ink' },
    { label: 'Current Squad', value: `${members.length} / 10`, unit: '', note: `${10 - members.length} slots open`, tone: 'text-ink' },
    { label: 'Tournament Matches', value: `${teamMatches.length}`, unit: '', note: 'Single-turf schedule', tone: 'text-ink' },
    { label: 'Auction Status', value: auction?.status || 'Pending', unit: '', note: 'Real-time floor', tone: 'text-accent' },
  ];

  const shortcuts = [
    {
      to: path('/captain/auction'),
      icon: Gavel,
      title: 'Live Auction Bidding',
      text: `Compete for star players within your ${remainingTokens} TKN budget.`,
      cta: 'Open Floor',
    },
    {
      to: path('/captain/squad'),
      icon: Users,
      title: 'My Team Squad',
      text: 'Review pre-registered stars and acquired auction players.',
      cta: 'View Squad',
    },
    {
      to: path('/captain/fixtures'),
      icon: CalendarDays,
      title: 'Matches & Lineups',
      text: 'Kick-off times for every match; set the lineup for each one.',
      cta: 'Open Matches',
    },
    {
      to: path('/captain/wallet'),
      icon: Coins,
      title: 'Wallet & Token Ledger',
      text: 'Track token allocations, expenditure per player, and balance.',
      cta: 'Check Ledger',
    },
  ];

  return (
    <div className="space-y-6">
      {/* Header row: team identity and the one primary action */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-4 min-w-0">
          <div
            className="tf-crest w-14 h-14 shrink-0 overflow-hidden inline-flex items-center justify-center font-display font-bold text-xl"
            style={{ background: team.primary_color, color: inkOn(team.primary_color) }}
          >
            {monogram(team.name)}
          </div>
          <div className="min-w-0">
            <p className="font-mono text-[11px] uppercase tracking-widest text-muted">Captain Dashboard</p>
            <h1 className="tf-page-title font-display text-ink text-2xl sm:text-3xl font-bold tracking-tight truncate mt-1.5 max-sm:!whitespace-normal max-sm:!text-[20px] max-sm:!leading-tight">
              {team.name}
            </h1>
            <p className="text-xs text-muted mt-1.5">Welcome, {profile?.display_name || 'Captain'}</p>
          </div>
        </div>

        <Link to={path('/captain/auction')}>
          <Button variant="primary" className="font-display">
            <Gavel className="w-4 h-4" />
            Live Auction Console
          </Button>
        </Link>
      </div>

      {/* Stat strip */}
      <div className="tf-panel grid grid-cols-2 lg:grid-cols-4 divide-x divide-y lg:divide-y-0 divide-line">
        {stats.map((st) => (
          <div key={st.label} className="tf-stat px-5 py-4">
            <div className={`font-display text-[26px] min-[420px]:text-4xl sm:text-5xl font-bold tabular-nums leading-none uppercase ${st.tone}`}>
              {st.value}
              {st.unit && <span className="text-sm font-mono text-muted ml-1.5">{st.unit}</span>}
            </div>
            <div className="mt-2 text-[11px] font-display font-bold uppercase tracking-wider text-muted">
              {st.label}
            </div>
            <p className="text-[11px] text-muted mt-0.5 font-mono tabular-nums">{st.note}</p>
          </div>
        ))}
      </div>

      {/* Next Fixture Spotlight */}
      {nextMatch && (
        <section className="space-y-2">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-xs font-bold font-display uppercase tracking-wider text-muted">
              {nextMatch.status === 'live' ? 'Playing now' : 'Upcoming Club Match'}
            </h2>
            <LineupLink match={nextMatch as FormatMatch} sub={`/captain/fixtures/${nextMatch.id}/lineup`} />
          </div>
          <Scoreboard match={nextMatch} />
        </section>
      )}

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
              <p className="text-xs text-muted mt-0.5">{c.text}</p>
            </div>
            <span className="flex items-center gap-1.5 text-xs font-bold font-display uppercase tracking-wider text-ink whitespace-nowrap">
              {c.cta} <ArrowRight className="w-3.5 h-3.5 transition-transform group-hover:translate-x-1" />
            </span>
          </Link>
        ))}
      </section>
    </div>
  );
};
