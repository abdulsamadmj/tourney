import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { dataService } from '@/lib/supabase/dataService';
import type { Tournament, Match, Team, Auction, StandingsRow } from '@/types/database.types';
import { Scoreboard } from '@/components/ui/Scoreboard';
import { Trophy, Gavel, Calendar, Users, ArrowRight, MapPin, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/Button';

export const HomePage: React.FC = () => {
  const [tournament, setTournament] = useState<Tournament | null>(null);
  const [matches, setMatches] = useState<Match[]>([]);
  const [teams, setTeams] = useState<Team[]>([]);
  const [auction, setAuction] = useState<Auction | null>(null);
  const [standings, setStandings] = useState<StandingsRow[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const loadHomeData = async () => {
      try {
        setLoading(true);
        const { tournament: t } = await dataService.getTournament();
        setTournament(t);

        const [matchesData, teamsData, aucData, standingsData] = await Promise.all([
          dataService.getMatches(t.id),
          dataService.getTeams(t.id),
          dataService.getAuctionSession(t.id),
          dataService.getStandings(t.id),
        ]);

        setMatches(matchesData);
        setTeams(teamsData);
        setAuction(aucData);
        setStandings(standingsData);
      } catch (err) {
        console.error('Failed to load home data', err);
      } finally {
        setLoading(false);
      }
    };
    loadHomeData();
  }, []);

  if (loading || !tournament) {
    return (
      <div className="py-28 flex flex-col items-center justify-center">
        <div className="w-12 h-12 rounded-full border-4 border-emerald-600/20 border-t-emerald-600 animate-spin mb-4" />
        <p className="text-slate-500 font-mono text-xs uppercase tracking-widest">Loading Tournament Stadium...</p>
      </div>
    );
  }

  const liveMatch = matches.find((m) => m.status === 'live');
  const nextMatch = matches.find((m) => m.status === 'scheduled');
  const featuredMatch = liveMatch || nextMatch || matches[0];

  return (
    <div className="space-y-12 pb-12">
      {/* HERO SECTION */}
      <div className="relative rounded-3xl bg-gradient-to-br from-white via-slate-50 to-emerald-50/60 border border-slate-200 p-8 sm:p-12 overflow-hidden shadow-sm">
        <div className="absolute top-0 right-0 w-96 h-96 bg-emerald-500/10 rounded-full blur-3xl pointer-events-none" />

        <div className="relative z-10 max-w-3xl">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-mono mb-4">
            <span className="w-2 h-2 rounded-full bg-emerald-600 animate-ping" />
            1-Day Football Tournament • Turf 1
          </div>

          <h1 className="text-3xl sm:text-5xl font-black font-display text-slate-900 tracking-tight leading-none mb-4">
            {tournament.name}
          </h1>

          <p className="text-slate-600 text-sm sm:text-base leading-relaxed mb-8">
            Experience intense 7s football competition, live player auction bidding, real-time match scoring, and automatic standings progression.
          </p>

          <div className="flex flex-wrap items-center gap-4">
            <Link to="/auction">
              <Button variant="primary" size="lg" className="font-display">
                <Gavel className="w-5 h-5" />
                Live Player Auction
              </Button>
            </Link>

            <Link to="/fixtures">
              <Button variant="outline" size="lg" className="font-display">
                <Calendar className="w-5 h-5" />
                Fixtures & Scores
              </Button>
            </Link>
          </div>
        </div>

        {/* Quick Venue Badge */}
        <div className="mt-8 pt-6 border-t border-slate-200 flex flex-wrap items-center gap-6 text-xs text-slate-500">
          <div className="flex items-center gap-2">
            <MapPin className="w-4 h-4 text-emerald-600" />
            <span className="font-semibold text-slate-700">{tournament.venue_name}</span>
          </div>
          <div>•</div>
          <div>{tournament.venue_address}</div>
          <div>•</div>
          <div className="font-mono text-emerald-700 font-bold">Date: {tournament.tournament_date}</div>
        </div>
      </div>

      {/* FEATURED MATCH / LIVE SCORE TICKER */}
      {featuredMatch && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-bold font-display uppercase tracking-wider text-slate-900 flex items-center gap-2">
              <Sparkles className="w-5 h-5 text-emerald-600" />
              {liveMatch ? 'Match In Progress' : 'Featured Upcoming Fixture'}
            </h2>
            <Link to="/fixtures" className="text-xs text-emerald-700 hover:underline font-bold flex items-center gap-1 font-display">
              View All Fixtures <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>

          <Scoreboard match={featuredMatch} />
        </div>
      )}

      {/* AUCTION SPOTLIGHT TEASER */}
      {auction && (
        <div className="rounded-3xl bg-gradient-to-r from-emerald-50 via-white to-slate-50 border border-emerald-200 p-6 sm:p-8 flex flex-col md:flex-row items-center justify-between gap-6 shadow-sm">
          <div className="flex items-center gap-4">
            <div className="w-14 h-14 rounded-2xl bg-emerald-100 border border-emerald-200 flex items-center justify-center text-emerald-700 flex-shrink-0">
              <Gavel className="w-7 h-7" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-xs font-bold font-display uppercase tracking-wider text-emerald-800">
                  Live Auction Floor
                </span>
                <span className="w-2 h-2 rounded-full bg-emerald-600 animate-pulse" />
              </div>
              <h3 className="text-xl font-bold font-display text-slate-900 mt-0.5">
                {auction.current_player
                  ? `Now Bidding: ${auction.current_player.full_name} (${auction.current_bid} TKN)`
                  : 'Auction Session Active'}
              </h3>
              <p className="text-xs text-slate-600 mt-1">
                Captains compete for star players using virtual token budgets.
              </p>
            </div>
          </div>

          <Link to="/auction">
            <Button variant="primary" className="font-display">
              Enter Auction Floor
              <ArrowRight className="w-4 h-4" />
            </Button>
          </Link>
        </div>
      )}

      {/* TEAMS SHOWCASE & MINI STANDINGS */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Teams List (6 cols) */}
        <div className="lg:col-span-6 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-bold font-display uppercase tracking-wider text-slate-900 flex items-center gap-2">
              <Users className="w-5 h-5 text-cyan-600" />
              Competing Teams ({teams.length})
            </h2>
            <Link to="/teams" className="text-xs text-cyan-700 hover:underline font-bold font-display">
              All Squads →
            </Link>
          </div>

          <div className="grid grid-cols-2 gap-3">
            {teams.map((t) => (
              <Link
                key={t.id}
                to={`/teams/${t.id}`}
                className="p-3.5 rounded-2xl bg-white border border-slate-200 hover:border-emerald-500 transition-all flex items-center gap-3 group shadow-xs hover:shadow-sm"
              >
                <div
                  className="w-10 h-10 rounded-xl bg-slate-100 border overflow-hidden flex items-center justify-center font-bold text-slate-900 flex-shrink-0"
                  style={{ borderColor: t.primary_color }}
                >
                  {t.logo_url ? (
                    <img src={t.logo_url} alt={t.name} className="w-full h-full object-cover" />
                  ) : (
                    t.name.charAt(0)
                  )}
                </div>
                <div className="min-w-0">
                  <h4 className="font-bold text-xs sm:text-sm text-slate-900 truncate group-hover:text-emerald-700 transition-colors">
                    {t.name}
                  </h4>
                  <span className="text-[10px] text-slate-500 font-mono">
                    Squad: {t.members?.length || 0} players
                  </span>
                </div>
              </Link>
            ))}
          </div>
        </div>

        {/* Mini Standings (6 cols) */}
        <div className="lg:col-span-6 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-bold font-display uppercase tracking-wider text-slate-900 flex items-center gap-2">
              <Trophy className="w-5 h-5 text-amber-600" />
              Current Standings
            </h2>
            <Link to="/standings" className="text-xs text-amber-700 hover:underline font-bold font-display">
              Full Points Table →
            </Link>
          </div>

          <div className="rounded-2xl bg-white border border-slate-200 overflow-hidden shadow-xs">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-[10px] font-bold font-display uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="py-2.5 px-3 w-8 text-center">#</th>
                  <th className="py-2.5 px-3">Team</th>
                  <th className="py-2.5 px-2 text-center">P</th>
                  <th className="py-2.5 px-2 text-center">W</th>
                  <th className="py-2.5 px-2 text-center">GD</th>
                  <th className="py-2.5 px-3 text-center text-emerald-700 font-bold">PTS</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-medium">
                {standings.slice(0, 4).map((row, idx) => (
                  <tr key={row.team_id} className="hover:bg-slate-50">
                    <td className="py-2.5 px-3 text-center font-display font-bold text-slate-500">{idx + 1}</td>
                    <td className="py-2.5 px-3 font-bold text-slate-900 truncate max-w-[140px]">{row.team_name}</td>
                    <td className="py-2.5 px-2 text-center text-slate-600 font-mono">{row.played}</td>
                    <td className="py-2.5 px-2 text-center text-emerald-700 font-mono font-bold">{row.won}</td>
                    <td className="py-2.5 px-2 text-center font-mono text-slate-600">{row.goal_difference}</td>
                    <td className="py-2.5 px-3 text-center font-mono font-bold text-emerald-700">{row.points}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
};
