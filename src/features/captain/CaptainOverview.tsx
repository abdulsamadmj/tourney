import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { dataService } from '@/lib/supabase/dataService';
import { useAuth } from '@/features/authentication/AuthContext';
import type { Team, Match, Auction } from '@/types/database.types';
import { Scoreboard } from '@/components/ui/Scoreboard';
import { Trophy, Gavel, Calendar, Users, Coins, ArrowRight } from 'lucide-react';
import { Button } from '@/components/ui/Button';

export const CaptainOverview: React.FC = () => {
  const { profile } = useAuth();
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

        const myTeam = teams.find((t) => t.captain_user_id === profile?.id);
        if (!myTeam) {
          setError('No team is assigned to your captain account. Please contact the tournament administrator.');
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
  }, [profile]);

  if (loading) {
    return (
      <div className="py-20 flex flex-col items-center justify-center">
        <div className="w-12 h-12 rounded-full border-4 border-cyan-600/20 border-t-cyan-600 animate-spin mb-4" />
        <p className="text-slate-500 font-mono text-xs uppercase tracking-widest">Opening Captain Hub...</p>
      </div>
    );
  }

  if (error || !team) {
    return (
      <div className="py-20 flex flex-col items-center justify-center gap-4">
        <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200 max-w-md text-center">
          <p className="text-rose-800 font-semibold text-sm">Unable to open Captain Hub</p>
          <p className="text-rose-600 text-xs mt-2">
            {error ?? 'Your captain account has not been assigned to a team yet. Please contact the tournament administrator.'}
          </p>
        </div>
      </div>
    );
  }

  const members = team.members || [];
  const wallet = team.wallet;
  const remainingTokens = wallet ? wallet.allocated_tokens - wallet.spent_tokens : 1000;
  const nextMatch = teamMatches.find((m) => m.status === 'scheduled');

  return (
    <div className="space-y-8">
      {/* Top Banner */}
      <div className="rounded-3xl bg-gradient-to-r from-white via-slate-50 to-cyan-50/50 border border-slate-200 p-6 sm:p-8 shadow-xs flex flex-col sm:flex-row items-start sm:items-center justify-between gap-6">
        <div className="flex items-center gap-4">
          <div
            className="w-16 h-16 rounded-2xl bg-slate-100 border-2 overflow-hidden flex items-center justify-center text-2xl font-black font-display text-slate-900 shadow-sm flex-shrink-0"
            style={{ borderColor: team.primary_color }}
          >
            {team.logo_url ? (
              <img src={team.logo_url} alt={team.name} className="w-full h-full object-cover" />
            ) : (
              team.name.charAt(0)
            )}
          </div>
          <div>
            <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-cyan-50 border border-cyan-200 text-cyan-800 text-xs font-mono mb-1">
              <Trophy className="w-3.5 h-3.5" />
              Captain Dashboard
            </div>
            <h1 className="text-2xl sm:text-3xl font-black font-display text-slate-900 tracking-tight">
              {team.name}
            </h1>
            <p className="text-xs text-slate-500">Welcome, {profile?.display_name || 'Captain'}</p>
          </div>
        </div>

        <Link to="/captain/auction">
          <Button variant="primary" className="font-display">
            <Gavel className="w-4 h-4" />
            Live Auction Console
          </Button>
        </Link>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        <div className="rounded-2xl bg-white border border-slate-200 p-5 shadow-xs">
          <span className="text-[10px] text-slate-500 font-bold uppercase tracking-wider block mb-1">
            Remaining Budget
          </span>
          <div className="text-2xl font-black font-mono text-emerald-700">{remainingTokens} TKN</div>
          <p className="text-[10px] text-slate-400 mt-1 font-mono">Spent: {wallet?.spent_tokens || 0} TKN</p>
        </div>

        <div className="rounded-2xl bg-white border border-slate-200 p-5 shadow-xs">
          <span className="text-[10px] text-slate-500 font-bold uppercase tracking-wider block mb-1">
            Current Squad
          </span>
          <div className="text-2xl font-black font-display text-slate-900">{members.length} / 10</div>
          <p className="text-[10px] text-slate-400 mt-1 font-mono">{10 - members.length} slots open</p>
        </div>

        <div className="rounded-2xl bg-white border border-slate-200 p-5 shadow-xs">
          <span className="text-[10px] text-slate-500 font-bold uppercase tracking-wider block mb-1">
            Tournament Matches
          </span>
          <div className="text-2xl font-black font-display text-cyan-700">{teamMatches.length}</div>
          <p className="text-[10px] text-slate-400 mt-1 font-mono">Single-turf schedule</p>
        </div>

        <div className="rounded-2xl bg-white border border-slate-200 p-5 shadow-xs">
          <span className="text-[10px] text-slate-500 font-bold uppercase tracking-wider block mb-1">
            Auction Status
          </span>
          <div className="text-lg font-black font-display text-amber-700 uppercase">
            {auction?.status || 'Pending'}
          </div>
          <p className="text-[10px] text-slate-400 mt-1 font-mono">Real-time floor</p>
        </div>
      </div>

      {/* Next Fixture Spotlight */}
      {nextMatch && (
        <div className="space-y-3">
          <h2 className="text-sm font-bold font-display uppercase tracking-wider text-slate-800 flex items-center gap-2">
            <Calendar className="w-4 h-4 text-emerald-600" />
            Upcoming Club Match
          </h2>
          <Scoreboard match={nextMatch} />
        </div>
      )}

      {/* Quick Navigation Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
        <Link
          to="/captain/auction"
          className="group rounded-2xl bg-white border border-slate-200 p-5 hover:border-cyan-500 transition-all flex flex-col justify-between shadow-xs hover:shadow-sm"
        >
          <div>
            <div className="w-10 h-10 rounded-xl bg-cyan-50 border border-cyan-200 flex items-center justify-center text-cyan-700 mb-3">
              <Gavel className="w-5 h-5" />
            </div>
            <h3 className="text-base font-bold font-display text-slate-900 group-hover:text-cyan-700">
              Live Auction Bidding
            </h3>
            <p className="text-xs text-slate-500 mt-1">
              Compete for star players within your {remainingTokens} TKN budget.
            </p>
          </div>
          <span className="mt-4 text-xs font-bold font-display text-cyan-700 flex items-center gap-1">
            Open Floor <ArrowRight className="w-3.5 h-3.5" />
          </span>
        </Link>

        <Link
          to="/captain/squad"
          className="group rounded-2xl bg-white border border-slate-200 p-5 hover:border-emerald-500 transition-all flex flex-col justify-between shadow-xs hover:shadow-sm"
        >
          <div>
            <div className="w-10 h-10 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-center text-emerald-700 mb-3">
              <Users className="w-5 h-5" />
            </div>
            <h3 className="text-base font-bold font-display text-slate-900 group-hover:text-emerald-700">
              My Team Squad
            </h3>
            <p className="text-xs text-slate-500 mt-1">
              Review pre-registered stars and acquired auction players.
            </p>
          </div>
          <span className="mt-4 text-xs font-bold font-display text-emerald-700 flex items-center gap-1">
            View Squad <ArrowRight className="w-3.5 h-3.5" />
          </span>
        </Link>

        <Link
          to="/captain/wallet"
          className="group rounded-2xl bg-white border border-slate-200 p-5 hover:border-amber-500 transition-all flex flex-col justify-between shadow-xs hover:shadow-sm"
        >
          <div>
            <div className="w-10 h-10 rounded-xl bg-amber-50 border border-amber-200 flex items-center justify-center text-amber-700 mb-3">
              <Coins className="w-5 h-5" />
            </div>
            <h3 className="text-base font-bold font-display text-slate-900 group-hover:text-amber-700">
              Wallet & Token Ledger
            </h3>
            <p className="text-xs text-slate-500 mt-1">
              Track token allocations, expenditure per player, and balance.
            </p>
          </div>
          <span className="mt-4 text-xs font-bold font-display text-amber-700 flex items-center gap-1">
            Check Ledger <ArrowRight className="w-3.5 h-3.5" />
          </span>
        </Link>
      </div>
    </div>
  );
};
