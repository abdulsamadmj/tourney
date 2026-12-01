import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { dataService } from '@/lib/supabase/dataService';
import { useToast } from '@/components/ui/Toast';
import type { Tournament, TournamentSettings, Team, Player, Match } from '@/types/database.types';
import {
  Trophy,
  Users,
  UserCheck,
  Gavel,
  Calendar,
  CheckCircle,
  Clock,
  ArrowRight,
  RotateCcw,
  Sliders,
  PlaySquare,
  AlertCircle,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';

export const AdminOverview: React.FC = () => {
  const { success, error } = useToast();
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
    if (window.confirm('Reset all demo data back to default tournament state?')) {
      dataService.resetDemoData();
      loadData();
      success('Reset complete', 'Demo tournament restored to default configuration.');
    }
  };

  if (loading || !tournament) {
    return (
      <div className="py-20 flex flex-col items-center justify-center">
        <div className="w-12 h-12 rounded-full border-4 border-emerald-500/20 border-t-emerald-500 animate-spin mb-4" />
        <p className="text-slate-400 font-mono text-xs uppercase tracking-widest">Loading Admin Suite...</p>
      </div>
    );
  }

  const auctionPoolCount = players.filter((p) => p.registration_status === 'auction_pool').length;
  const completedMatchesCount = matches.filter((m) => m.status === 'completed').length;
  const liveMatch = matches.find((m) => m.status === 'live');

  const lifecycleStages = ['draft', 'registration', 'auction', 'ready', 'in_progress', 'completed'];

  return (
    <div className="space-y-8">
      {/* Top Banner / Tournament Info */}
      <div className="relative rounded-3xl bg-gradient-to-r from-emerald-50 via-teal-50/60 to-white border border-emerald-200/80 p-6 sm:p-8 overflow-hidden shadow-sm">
        <div className="relative z-10 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div>
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-emerald-100 border border-emerald-200 text-emerald-800 text-xs font-mono mb-3">
              <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
              Venue: {tournament.venue_name}
            </div>
            <h1 className="text-2xl sm:text-4xl font-extrabold font-display text-slate-900 tracking-tight">
              {tournament.name}
            </h1>
            <p className="text-slate-600 text-sm mt-1 max-w-2xl leading-relaxed">
              {tournament.description}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <Button variant="outline" size="sm" onClick={handleResetDemo} className="text-xs bg-white">
              <RotateCcw className="w-3.5 h-3.5" />
              Reset Demo
            </Button>
            <Link to="/admin/settings">
              <Button variant="secondary" size="sm" className="text-xs">
                <Sliders className="w-3.5 h-3.5" />
                Tournament Rules
              </Button>
            </Link>
            <Link to="/admin/auction">
              <Button variant="primary" size="sm" className="text-xs">
                <Gavel className="w-3.5 h-3.5" />
                Auction Ring
              </Button>
            </Link>
          </div>
        </div>
      </div>

      {/* Lifecycle Progress Bar */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm">
        <div className="flex items-center justify-between mb-3">
          <span className="text-xs font-bold font-display uppercase tracking-wider text-slate-600">
            Tournament Lifecycle State
          </span>
          <span className="text-xs font-mono font-bold text-emerald-600 uppercase">
            Active: {tournament.status}
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-6 gap-2">
          {lifecycleStages.map((st) => {
            const isCurrent = tournament.status === st;
            const currentIndex = lifecycleStages.indexOf(tournament.status);
            const stepIndex = lifecycleStages.indexOf(st);
            const isPassed = stepIndex < currentIndex;

            return (
              <button
                key={st}
                onClick={() => handleStatusChange(st)}
                className={`py-2 px-3 rounded-xl border text-xs font-display uppercase tracking-wider font-bold transition-all text-center flex flex-col items-center justify-center gap-1 ${
                  isCurrent
                    ? 'bg-emerald-600 text-white border-emerald-600 shadow-sm'
                    : isPassed
                    ? 'bg-slate-100 border-slate-200 text-slate-700 hover:bg-slate-200'
                    : 'bg-slate-50 border-slate-200 text-slate-400 hover:text-slate-600'
                }`}
              >
                <span>{st.replace('_', ' ')}</span>
                {isPassed && <CheckCircle className="w-3 h-3 text-emerald-600" />}
              </button>
            );
          })}
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        <div className="rounded-2xl bg-white border border-slate-200 p-5 shadow-sm">
          <div className="flex items-center justify-between text-slate-500 mb-2">
            <span className="text-xs font-bold font-display uppercase tracking-wider">Registered Teams</span>
            <Users className="w-4 h-4 text-emerald-600" />
          </div>
          <div className="text-3xl font-black font-display text-slate-900">{teams.length}</div>
          <p className="text-[11px] text-slate-500 mt-1">Configured max: {settings?.max_teams || 6}</p>
        </div>

        <div className="rounded-2xl bg-white border border-slate-200 p-5 shadow-sm">
          <div className="flex items-center justify-between text-slate-500 mb-2">
            <span className="text-xs font-bold font-display uppercase tracking-wider">Auction Pool</span>
            <Gavel className="w-4 h-4 text-cyan-600" />
          </div>
          <div className="text-3xl font-black font-display text-slate-900">{auctionPoolCount}</div>
          <p className="text-[11px] text-slate-500 mt-1">Players awaiting bidding</p>
        </div>

        <div className="rounded-2xl bg-white border border-slate-200 p-5 shadow-sm">
          <div className="flex items-center justify-between text-slate-500 mb-2">
            <span className="text-xs font-bold font-display uppercase tracking-wider">Matches</span>
            <Calendar className="w-4 h-4 text-purple-600" />
          </div>
          <div className="text-3xl font-black font-display text-slate-900">
            {completedMatchesCount} / {matches.length}
          </div>
          <p className="text-[11px] text-slate-500 mt-1">Sequential single turf</p>
        </div>

        <div className="rounded-2xl bg-white border border-slate-200 p-5 shadow-sm">
          <div className="flex items-center justify-between text-slate-500 mb-2">
            <span className="text-xs font-bold font-display uppercase tracking-wider">Team Budget</span>
            <Trophy className="w-4 h-4 text-amber-600" />
          </div>
          <div className="text-3xl font-black font-display text-slate-900">
            {settings?.token_budget_per_team || 1000}
          </div>
          <p className="text-[11px] text-slate-500 mt-1">Tokens allocated each</p>
        </div>
      </div>

      {/* Live Match Alert if any */}
      {liveMatch && (
        <div className="rounded-2xl bg-rose-50 border border-rose-200 p-5 flex flex-col sm:flex-row items-center justify-between gap-4 shadow-sm">
          <div className="flex items-center gap-3">
            <span className="w-3 h-3 rounded-full bg-rose-500 animate-ping" />
            <div>
              <p className="text-xs font-bold font-display uppercase tracking-wider text-rose-600">
                Match In Progress (Minute {liveMatch.current_minute}')
              </p>
              <h3 className="text-base font-bold text-slate-900 mt-0.5">
                {liveMatch.home_team?.name} ({liveMatch.home_score}) vs ({liveMatch.away_score}){' '}
                {liveMatch.away_team?.name}
              </h3>
            </div>
          </div>
          <Link to="/admin/matches">
            <Button variant="danger" size="sm">
              <PlaySquare className="w-4 h-4" />
              Manage Live Scorer
            </Button>
          </Link>
        </div>
      )}

      {/* Quick Navigation Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
        <Link
          to="/admin/auction"
          className="group rounded-2xl bg-white border border-slate-200 p-6 hover:border-emerald-500 hover:shadow-md transition-all shadow-sm flex flex-col justify-between"
        >
          <div>
            <div className="w-10 h-10 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-center text-emerald-600 mb-4 group-hover:scale-105 transition-transform">
              <Gavel className="w-5 h-5" />
            </div>
            <h3 className="text-lg font-bold font-display text-slate-900 group-hover:text-emerald-600 transition-colors">
              Live Auction Controller
            </h3>
            <p className="text-xs text-slate-600 mt-1.5 leading-relaxed">
              Nominate players into the ring, accept real-time captain bids, sell players with atomic token deduction.
            </p>
          </div>
          <div className="mt-4 flex items-center gap-2 text-xs font-bold font-display text-emerald-600 uppercase tracking-wider">
            <span>Enter Controller</span>
            <ArrowRight className="w-4 h-4 group-hover:translate-x-1 transition-transform" />
          </div>
        </Link>

        <Link
          to="/admin/fixtures"
          className="group rounded-2xl bg-white border border-slate-200 p-6 hover:border-cyan-500 hover:shadow-md transition-all shadow-sm flex flex-col justify-between"
        >
          <div>
            <div className="w-10 h-10 rounded-xl bg-cyan-50 border border-cyan-200 flex items-center justify-center text-cyan-600 mb-4 group-hover:scale-105 transition-transform">
              <Calendar className="w-5 h-5" />
            </div>
            <h3 className="text-lg font-bold font-display text-slate-900 group-hover:text-cyan-600 transition-colors">
              Single-Turf Scheduler
            </h3>
            <p className="text-xs text-slate-600 mt-1.5 leading-relaxed">
              Auto-generate sequential single-turf matches respecting match duration, break intervals, and knockout brackets.
            </p>
          </div>
          <div className="mt-4 flex items-center gap-2 text-xs font-bold font-display text-cyan-600 uppercase tracking-wider">
            <span>Manage Fixtures</span>
            <ArrowRight className="w-4 h-4 group-hover:translate-x-1 transition-transform" />
          </div>
        </Link>

        <Link
          to="/admin/matches"
          className="group rounded-2xl bg-white border border-slate-200 p-6 hover:border-purple-500 hover:shadow-md transition-all shadow-sm flex flex-col justify-between"
        >
          <div>
            <div className="w-10 h-10 rounded-xl bg-purple-50 border border-purple-200 flex items-center justify-center text-purple-600 mb-4 group-hover:scale-105 transition-transform">
              <PlaySquare className="w-5 h-5" />
            </div>
            <h3 className="text-lg font-bold font-display text-slate-900 group-hover:text-purple-600 transition-colors">
              Live Scorer & Events
            </h3>
            <p className="text-xs text-slate-600 mt-1.5 leading-relaxed">
              Update live match scores, log goal scorers, manage match clock, and trigger automatic knockout winner progression.
            </p>
          </div>
          <div className="mt-4 flex items-center gap-2 text-xs font-bold font-display text-purple-600 uppercase tracking-wider">
            <span>Open Match Console</span>
            <ArrowRight className="w-4 h-4 group-hover:translate-x-1 transition-transform" />
          </div>
        </Link>
      </div>
    </div>
  );
};
