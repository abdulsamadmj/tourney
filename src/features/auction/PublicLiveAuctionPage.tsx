import React, { useEffect, useState, useCallback } from 'react';
import { dataService } from '@/lib/supabase/dataService';
import type { Auction, AuctionPlayer, Team, Bid } from '@/types/database.types';
import { PositionBadge } from '@/components/ui/Badge';
import { TrendingUp, Coins } from 'lucide-react';

export const PublicLiveAuctionPage: React.FC = () => {
  const [auction, setAuction] = useState<Auction | null>(null);
  const [auctionPlayers, setAuctionPlayers] = useState<AuctionPlayer[]>([]);
  const [teams, setTeams] = useState<Team[]>([]);
  const [bids, setBids] = useState<Bid[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<'upcoming' | 'sold'>('upcoming');

  const loadAuctionData = useCallback(async () => {
    try {
      const { tournament } = await dataService.getTournament();
      const [aucData, apData, teamsData] = await Promise.all([
        dataService.getAuctionSession(tournament.id),
        dataService.getAuctionPlayers(tournament.id),
        dataService.getTeams(tournament.id),
      ]);

      setAuction(aucData);
      setAuctionPlayers(apData);
      setTeams(teamsData);

      if (aucData) {
        const bidsData = await dataService.getBids(aucData.id, 15);
        setBids(bidsData);
      }
    } catch (err) {
      console.error('Failed to load public auction floor', err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAuctionData();

    // Subscribe to realtime auction events
    let unsubscribe: (() => void) | undefined;
    dataService.getTournament().then(({ tournament }) => {
      unsubscribe = dataService.subscribeAuction(tournament.id, () => {
        loadAuctionData();
      });
    });

    return () => {
      if (unsubscribe) unsubscribe();
    };
  }, [loadAuctionData]);

  if (loading || !auction) {
    return (
      <div className="py-24 flex flex-col items-center justify-center">
        <div className="w-12 h-12 rounded-full border-4 border-emerald-600/20 border-t-emerald-600 animate-spin mb-4" />
        <p className="text-slate-500 font-mono text-xs uppercase tracking-widest">Opening Public Auction Floor...</p>
      </div>
    );
  }

  const currentPlayer = auction.current_player;
  const currentBidderTeam = auction.current_bidder_team;
  const upcomingPlayers = auctionPlayers.filter((ap) => ap.status === 'upcoming');
  const soldPlayers = auctionPlayers.filter((ap) => ap.status === 'sold');

  return (
    <div className="space-y-8">
      {/* Top Banner */}
      <div className="relative rounded-3xl bg-white border border-slate-200 p-6 sm:p-8 shadow-xs">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-mono mb-2">
              <span className="w-2 h-2 rounded-full bg-emerald-600 animate-ping" />
              Live Spectator Display
            </div>
            <h1 className="text-2xl sm:text-4xl font-black font-display text-slate-900 tracking-tight">
              Player Auction Floor
            </h1>
            <p className="text-xs sm:text-sm text-slate-500 mt-1 max-w-xl">
              Real-time player auction for remaining squad slots. Follow bids and team budget movements live.
            </p>
          </div>

          <div className="flex items-center gap-3">
            <span
              className={`px-3 py-1.5 rounded-xl border text-xs font-display font-bold uppercase tracking-wider ${
                auction.status === 'active'
                  ? 'bg-emerald-50 border-emerald-300 text-emerald-800 animate-pulse'
                  : 'bg-amber-50 border-amber-300 text-amber-800'
              }`}
            >
              Session: {auction.status}
            </span>
          </div>
        </div>
      </div>

      {/* Main Floor: Spotlight Player in the Ring */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Spotlight Showcase (7 cols) */}
        <div className="lg:col-span-7">
          <div className="rounded-3xl bg-white border border-slate-200 p-6 sm:p-8 shadow-sm relative overflow-hidden">
            <div className="flex items-center justify-between border-b border-slate-100 pb-4 mb-6">
              <span className="text-xs font-bold font-display uppercase tracking-widest text-emerald-700 flex items-center gap-2">
                <span className="w-2.5 h-2.5 rounded-full bg-emerald-600 animate-ping" />
                Active Auction Spotlight
              </span>

              <span className="text-xs font-mono text-slate-500">
                Live Bids: <strong className="text-slate-900">{auction.bid_count}</strong>
              </span>
            </div>

            {currentPlayer ? (
              <div>
                <div className="flex flex-col sm:flex-row gap-6 items-center sm:items-start mb-6">
                  {/* Big Spotlight Photo */}
                  <div className="relative w-44 h-52 sm:w-48 sm:h-56 rounded-2xl overflow-hidden bg-slate-100 border-2 border-slate-200 shadow-md flex-shrink-0">
                    {currentPlayer.photo_url ? (
                      <img
                        src={currentPlayer.photo_url}
                        alt={currentPlayer.full_name}
                        className="w-full h-full object-cover object-top"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-5xl font-black font-display text-slate-400">
                        {currentPlayer.full_name.charAt(0)}
                      </div>
                    )}
                    <div className="absolute bottom-2 left-2 px-2.5 py-1 rounded bg-white/95 border border-slate-200 font-display font-black text-emerald-700 text-sm shadow-xs">
                      {currentPlayer.rating} OVR
                    </div>
                  </div>

                  {/* Player Info & Stats */}
                  <div className="flex-1 text-center sm:text-left">
                    <PositionBadge position={currentPlayer.position} />
                    <h2 className="text-3xl sm:text-4xl font-black font-display text-slate-900 tracking-tight mt-1.5">
                      {currentPlayer.full_name}
                    </h2>
                    {currentPlayer.nickname && (
                      <p className="text-sm text-emerald-700 font-medium italic mb-2">
                        "{currentPlayer.nickname}"
                      </p>
                    )}
                    {currentPlayer.notes && (
                      <p className="text-xs text-slate-500 leading-relaxed mb-4 line-clamp-2">
                        {currentPlayer.notes}
                      </p>
                    )}

                    {/* FIFA 5-Attribute Stats */}
                    <div className="grid grid-cols-5 gap-2 py-2 px-3 rounded-xl bg-slate-50 border border-slate-200 text-center font-display">
                      <div>
                        <span className="text-[10px] text-slate-400 uppercase font-bold">PAC</span>
                        <span className="text-xs font-bold text-slate-800">{currentPlayer.stats?.pace || 70}</span>
                      </div>
                      <div>
                        <span className="text-[10px] text-slate-400 uppercase font-bold">SHO</span>
                        <span className="text-xs font-bold text-slate-800">{currentPlayer.stats?.shooting || 70}</span>
                      </div>
                      <div>
                        <span className="text-[10px] text-slate-400 uppercase font-bold">PAS</span>
                        <span className="text-xs font-bold text-slate-800">{currentPlayer.stats?.passing || 70}</span>
                      </div>
                      <div>
                        <span className="text-[10px] text-slate-400 uppercase font-bold">DEF</span>
                        <span className="text-xs font-bold text-slate-800">{currentPlayer.stats?.defense || 70}</span>
                      </div>
                      <div>
                        <span className="text-[10px] text-slate-400 uppercase font-bold">PHY</span>
                        <span className="text-xs font-bold text-slate-800">{currentPlayer.stats?.physical || 70}</span>
                      </div>
                    </div>
                  </div>
                </div>

                {/* LARGE CURRENT BID TICKER */}
                <div className="p-6 rounded-2xl bg-gradient-to-r from-emerald-50/60 via-slate-50 to-white border border-slate-200 flex flex-col sm:flex-row items-center justify-between gap-4">
                  <div>
                    <span className="text-xs text-slate-500 uppercase tracking-widest font-display block mb-1">
                      Current Highest Bid
                    </span>
                    <div className="text-5xl font-black font-mono text-emerald-700 tracking-tight">
                      {auction.current_bid}{' '}
                      <span className="text-lg font-sans font-normal text-slate-500 uppercase">Tokens</span>
                    </div>
                  </div>

                  <div className="text-center sm:text-right">
                    <span className="text-xs text-slate-500 uppercase tracking-widest font-display block mb-1">
                      Highest Bidder
                    </span>
                    {currentBidderTeam ? (
                      <div className="inline-flex items-center gap-2.5 px-4 py-2 rounded-xl bg-white border border-slate-200 shadow-xs">
                        <span
                          className="w-3.5 h-3.5 rounded-full"
                          style={{ backgroundColor: currentBidderTeam.primary_color }}
                        />
                        <span className="text-base font-bold text-slate-900 font-display">
                          {currentBidderTeam.name}
                        </span>
                      </div>
                    ) : (
                      <span className="text-xs text-amber-700 font-semibold italic">Awaiting initial bid...</span>
                    )}
                  </div>
                </div>
              </div>
            ) : (
              <div className="py-20 text-center text-slate-500 text-sm">
                No player currently in the ring. The auctioneer will introduce the next star shortly...
              </div>
            )}
          </div>
        </div>

        {/* Live Bids Feed & Sidebar (5 cols) */}
        <div className="lg:col-span-5 space-y-6">
          {/* Live Bids Feed */}
          <div className="rounded-2xl bg-white border border-slate-200 p-5 shadow-xs">
            <h3 className="text-xs font-bold font-display uppercase tracking-wider text-slate-800 mb-3 border-b border-slate-100 pb-2 flex items-center justify-between">
              <span className="flex items-center gap-2">
                <TrendingUp className="w-4 h-4 text-emerald-600" />
                Live Bidding Feed
              </span>
              <span className="text-[10px] text-slate-400 font-mono">Real-time Stream</span>
            </h3>

            {bids.length > 0 ? (
              <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                {bids.map((b) => (
                  <div
                    key={b.id}
                    className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between text-xs"
                  >
                    <div className="flex items-center gap-2">
                      <span
                        className="w-2.5 h-2.5 rounded-full"
                        style={{ backgroundColor: b.team?.primary_color || '#059669' }}
                      />
                      <span className="font-semibold text-slate-900">{b.team?.name}</span>
                    </div>
                    <span className="font-mono font-bold text-emerald-700">{b.amount} TKN</span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-slate-400 py-6 text-center">No bids recorded yet in this round.</p>
            )}
          </div>

          {/* Team Token Leaderboard */}
          <div className="rounded-2xl bg-white border border-slate-200 p-5 shadow-xs">
            <h3 className="text-xs font-bold font-display uppercase tracking-wider text-slate-800 mb-3 border-b border-slate-100 pb-2 flex items-center gap-2">
              <Coins className="w-4 h-4 text-amber-600" />
              Team Token Budgets
            </h3>

            <div className="space-y-2">
              {teams.map((team) => {
                const wallet = team.wallet;
                const remaining = wallet ? wallet.allocated_tokens - wallet.spent_tokens : 1000;
                const squadCount = team.members?.length || 0;

                return (
                  <div
                    key={team.id}
                    className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between text-xs"
                  >
                    <div className="flex items-center gap-2">
                      <span
                        className="w-2.5 h-2.5 rounded-full"
                        style={{ backgroundColor: team.primary_color }}
                      />
                      <span className="font-semibold text-slate-900 truncate max-w-[150px]">{team.name}</span>
                      <span className="text-[10px] text-slate-500">({squadCount}/10)</span>
                    </div>
                    <span className="font-mono font-bold text-emerald-700">{remaining} TKN</span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* Tabs Section: Upcoming Players vs Sold Catalogue */}
      <div className="space-y-4 pt-4">
        <div className="flex items-center gap-2 border-b border-slate-200 pb-3">
          <button
            onClick={() => setActiveTab('upcoming')}
            className={`px-4 py-2 rounded-xl text-xs font-bold font-display uppercase tracking-wider transition-colors cursor-pointer ${
              activeTab === 'upcoming'
                ? 'bg-emerald-50 text-emerald-800 border border-emerald-200 font-bold'
                : 'text-slate-500 hover:text-slate-900'
            }`}
          >
            Upcoming Queue ({upcomingPlayers.length})
          </button>
          <button
            onClick={() => setActiveTab('sold')}
            className={`px-4 py-2 rounded-xl text-xs font-bold font-display uppercase tracking-wider transition-colors cursor-pointer ${
              activeTab === 'sold'
                ? 'bg-emerald-50 text-emerald-800 border border-emerald-200 font-bold'
                : 'text-slate-500 hover:text-slate-900'
            }`}
          >
            Sold Catalogue ({soldPlayers.length})
          </button>
        </div>

        {activeTab === 'upcoming' && (
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
            {upcomingPlayers.map((ap) => (
              <div
                key={ap.id}
                className="p-4 rounded-2xl bg-white border border-slate-200 flex items-center gap-3 shadow-xs"
              >
                <div className="w-12 h-12 rounded-xl overflow-hidden bg-slate-100 border border-slate-200 flex-shrink-0">
                  {ap.player?.photo_url ? (
                    <img src={ap.player.photo_url} alt={ap.player.full_name} className="w-full h-full object-cover" />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center font-bold text-slate-400">
                      {ap.player?.full_name.charAt(0)}
                    </div>
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="font-bold text-sm text-slate-900 truncate">{ap.player?.full_name}</span>
                  </div>
                  <div className="flex items-center justify-between mt-1">
                    {ap.player?.position && <PositionBadge position={ap.player.position} />}
                    <span className="text-xs font-mono font-bold text-emerald-700">
                      Base: {ap.starting_bid} TKN
                    </span>
                  </div>
                </div>
              </div>
            ))}
            {upcomingPlayers.length === 0 && (
              <p className="text-xs text-slate-400 py-8 col-span-full text-center">
                All players have been brought into the auction ring!
              </p>
            )}
          </div>
        )}

        {activeTab === 'sold' && (
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
            {soldPlayers.map((ap) => (
              <div
                key={ap.id}
                className="p-4 rounded-2xl bg-white border border-slate-200 flex items-center gap-3 shadow-xs"
              >
                <div className="w-12 h-12 rounded-xl overflow-hidden bg-slate-100 border border-slate-200 flex-shrink-0">
                  {ap.player?.photo_url ? (
                    <img src={ap.player.photo_url} alt={ap.player.full_name} className="w-full h-full object-cover" />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center font-bold text-slate-400">
                      {ap.player?.full_name.charAt(0)}
                    </div>
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <span className="font-bold text-sm text-slate-900 block truncate">{ap.player?.full_name}</span>
                  <div className="flex items-center justify-between mt-1">
                    <span className="text-xs text-slate-500 truncate">{ap.winning_team?.name}</span>
                    <span className="text-xs font-mono font-bold text-cyan-700">{ap.final_price} TKN</span>
                  </div>
                </div>
              </div>
            ))}
            {soldPlayers.length === 0 && (
              <p className="text-xs text-slate-400 py-8 col-span-full text-center">
                No players sold yet in this auction session.
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
