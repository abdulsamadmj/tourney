import React, { useEffect, useState, useCallback } from 'react';
import { dataService } from '@/lib/supabase/dataService';
import { useAuth } from '@/features/authentication/AuthContext';
import { useToast } from '@/components/ui/Toast';
import type { Auction, Team, Bid, TournamentSettings } from '@/types/database.types';
import { Button } from '@/components/ui/Button';
import { PositionBadge } from '@/components/ui/Badge';
import { CheckCircle2, AlertTriangle, TrendingUp, Users } from 'lucide-react';

export const CaptainAuctionBiddingPage: React.FC = () => {
  const { profile } = useAuth();
  const { success, error } = useToast();
  const [auction, setAuction] = useState<Auction | null>(null);
  const [myTeam, setMyTeam] = useState<Team | null>(null);
  const [bids, setBids] = useState<Bid[]>([]);
  const [settings, setSettings] = useState<TournamentSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [isBidding, setIsBidding] = useState(false);

  const loadData = useCallback(async () => {
    try {
      const { tournament, settings: s } = await dataService.getTournament();
      setSettings(s);

      const [aucData, teamsData] = await Promise.all([
        dataService.getAuctionSession(tournament.id),
        dataService.getTeams(tournament.id),
      ]);

      setAuction(aucData);

      const assigned = teamsData.find((t) => t.captain_user_id === profile?.id);
      if (!assigned) {
        throw new Error('No team is assigned to your captain account. Contact the tournament administrator.');
      }
      setMyTeam(assigned);

      if (aucData) {
        const bidsData = await dataService.getBids(aucData.id, 10);
        setBids(bidsData);
      }
    } catch (err: any) {
      console.error('Failed to load captain auction data', err);
    } finally {
      setLoading(false);
    }
  }, [profile]);

  useEffect(() => {
    loadData();

    // Subscribe to realtime updates
    let unsubscribe: (() => void) | undefined;
    dataService.getTournament().then(({ tournament }) => {
      unsubscribe = dataService.subscribeAuction(tournament.id, () => {
        loadData();
      });
    });

    return () => {
      if (unsubscribe) unsubscribe();
    };
  }, [loadData]);

  const bidIncrement = settings?.bid_increment || 10;
  const currentBid = auction?.current_bid || 0;
  const minStartingBid = settings?.min_starting_bid || 50;

  const minNextBid = auction?.current_bidder_team_id ? currentBid + bidIncrement : Math.max(currentBid, minStartingBid);

  const wallet = myTeam?.wallet;
  const remainingTokens = wallet ? wallet.allocated_tokens - wallet.spent_tokens : 1000;
  const squad = myTeam?.members || [];
  const maxSquad = settings?.max_squad_size || 10;
  const squadSlotsRemaining = maxSquad - squad.length;

  const isHighestBidder = auction?.current_bidder_team_id === myTeam?.id;
  const canAffordMinBid = remainingTokens >= minNextBid;
  const hasSquadSlots = squadSlotsRemaining > 0;
  const isAuctionActive = auction?.status === 'active' && Boolean(auction?.current_player_id);

  const handlePlaceBid = async (amount: number) => {
    if (!auction || !auction.current_player_id || !myTeam) return;

    if (amount > remainingTokens) {
      error('Insufficient Tokens', `You only have ${remainingTokens} tokens remaining.`);
      return;
    }

    try {
      setIsBidding(true);
      await dataService.placeBid(auction.tournament_id, auction.current_player_id, myTeam.id, amount);
      success('Bid Placed!', `Your team is now leading with ${amount} tokens.`);
      loadData();
    } catch (err: any) {
      error('Bid Failed', err.message);
    } finally {
      setIsBidding(false);
    }
  };

  if (loading || !auction || !myTeam) {
    return (
      <div className="py-20 flex flex-col items-center justify-center">
        <div className="w-12 h-12 rounded-full border-4 border-cyan-600/20 border-t-cyan-600 animate-spin mb-4" />
        <p className="text-slate-500 font-mono text-xs uppercase tracking-widest">Connecting to Auction Ring...</p>
      </div>
    );
  }

  const currentPlayer = auction.current_player;
  const currentBidderTeam = auction.current_bidder_team;

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="rounded-2xl bg-white border border-slate-200 p-5 shadow-xs flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div
            className="w-11 h-11 rounded-xl bg-slate-100 border-2 overflow-hidden flex items-center justify-center text-lg font-black font-display text-slate-900"
            style={{ borderColor: myTeam.primary_color }}
          >
            {myTeam.logo_url ? (
              <img src={myTeam.logo_url} alt={myTeam.name} className="w-full h-full object-cover" />
            ) : (
              myTeam.name.charAt(0)
            )}
          </div>
          <div>
            <h1 className="text-lg font-bold font-display text-slate-900 flex items-center gap-2">
              {myTeam.name}
              <span className="text-xs font-mono text-cyan-700 font-normal">Captains Bidding Console</span>
            </h1>
            <p className="text-xs text-slate-500">Live auction participation with atomic budget validation</p>
          </div>
        </div>

        {/* Budget Pills */}
        <div className="flex items-center gap-3 w-full sm:w-auto">
          <div className="flex-1 sm:flex-initial py-2 px-3.5 rounded-xl bg-slate-50 border border-slate-200 text-center sm:text-right">
            <span className="text-[10px] text-slate-500 uppercase tracking-widest font-display block">
              Remaining Tokens
            </span>
            <span className="text-lg font-black font-mono text-emerald-700">{remainingTokens} TKN</span>
          </div>

          <div className="flex-1 sm:flex-initial py-2 px-3.5 rounded-xl bg-slate-50 border border-slate-200 text-center sm:text-right">
            <span className="text-[10px] text-slate-500 uppercase tracking-widest font-display block">
              Squad Slots
            </span>
            <span className="text-lg font-bold font-display text-slate-900">
              {squadSlotsRemaining} <span className="text-xs text-slate-500 font-normal">left</span>
            </span>
          </div>
        </div>
      </div>

      {/* Main Floor */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* LEFT: Current Spotlight & Quick Bidding Panel (7 cols) */}
        <div className="lg:col-span-7 space-y-6">
          <div className="rounded-3xl bg-white border border-slate-200 p-6 sm:p-8 shadow-xs relative overflow-hidden">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3 mb-6">
              <span className="text-xs font-bold font-display uppercase tracking-widest text-cyan-700 flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-cyan-600 animate-ping" />
                Player In Spotlight
              </span>

              {isHighestBidder ? (
                <span className="px-2.5 py-1 rounded-full bg-emerald-50 border border-emerald-300 text-emerald-800 text-xs font-bold font-display uppercase flex items-center gap-1.5 animate-pulse">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                  You Hold Highest Bid!
                </span>
              ) : (
                <span className="text-xs font-mono text-slate-500">
                  Status: <strong className="text-slate-900 uppercase">{auction.status}</strong>
                </span>
              )}
            </div>

            {currentPlayer ? (
              <div>
                <div className="flex flex-col sm:flex-row gap-6 items-center sm:items-start mb-6">
                  {/* Photo & OVR */}
                  <div className="w-36 h-44 sm:w-40 sm:h-48 rounded-2xl overflow-hidden bg-slate-100 border-2 border-slate-200 flex-shrink-0 relative shadow-sm">
                    {currentPlayer.photo_url ? (
                      <img
                        src={currentPlayer.photo_url}
                        alt={currentPlayer.full_name}
                        className="w-full h-full object-cover object-top"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-4xl font-black font-display text-slate-400">
                        {currentPlayer.full_name.charAt(0)}
                      </div>
                    )}
                    <div className="absolute bottom-2 left-2 px-2 py-0.5 rounded bg-white/95 border border-slate-200 font-display font-black text-emerald-700 text-sm shadow-xs">
                      {currentPlayer.rating} OVR
                    </div>
                  </div>

                  {/* Player details */}
                  <div className="flex-1 text-center sm:text-left">
                    <PositionBadge position={currentPlayer.position} />
                    <h2 className="text-2xl font-black font-display text-slate-900 tracking-tight mt-1">
                      {currentPlayer.full_name}
                    </h2>
                    {currentPlayer.nickname && (
                      <p className="text-sm text-cyan-700 font-medium italic mb-2">
                        "{currentPlayer.nickname}"
                      </p>
                    )}

                    {/* Stats 5-attributes */}
                    <div className="grid grid-cols-5 gap-1.5 py-2 px-2.5 rounded-xl bg-slate-50 border border-slate-200 text-center font-display mt-3">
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

                {/* Scoreboard Ticker */}
                <div className="p-5 rounded-2xl bg-slate-50 border border-slate-200 flex items-center justify-between mb-6">
                  <div>
                    <span className="text-xs text-slate-500 uppercase tracking-widest font-display block">
                      Current Bid
                    </span>
                    <span className="text-3xl font-black font-mono text-emerald-700">{auction.current_bid} TKN</span>
                  </div>

                  <div className="text-right">
                    <span className="text-xs text-slate-500 uppercase tracking-widest font-display block">
                      Leading Team
                    </span>
                    {currentBidderTeam ? (
                      <span className="text-sm font-bold text-slate-900">{currentBidderTeam.name}</span>
                    ) : (
                      <span className="text-xs text-slate-400 italic">No bids yet</span>
                    )}
                  </div>
                </div>

                {/* BIDDING INTERFACE CONTROLS */}
                <div className="space-y-3">
                  <div className="flex items-center justify-between text-xs font-bold font-display uppercase tracking-wider text-slate-700">
                    <span>Submit Live Bid</span>
                    <span className="text-emerald-700 font-mono">Min required: {minNextBid} TKN</span>
                  </div>

                  {/* Quick Action Bid Buttons */}
                  <div className="grid grid-cols-3 gap-3">
                    <Button
                      variant="primary"
                      size="lg"
                      onClick={() => handlePlaceBid(minNextBid)}
                      disabled={!isAuctionActive || isHighestBidder || !canAffordMinBid || !hasSquadSlots || isBidding}
                      isLoading={isBidding}
                      className="w-full flex-col py-3 gap-0.5 text-xs font-display"
                    >
                      <span className="text-base font-black font-mono">{minNextBid} TKN</span>
                      <span className="text-[10px] opacity-80 uppercase tracking-wider">Next Minimum</span>
                    </Button>

                    <Button
                      variant="secondary"
                      size="lg"
                      onClick={() => handlePlaceBid(minNextBid + 20)}
                      disabled={!isAuctionActive || isHighestBidder || remainingTokens < minNextBid + 20 || !hasSquadSlots || isBidding}
                      className="w-full flex-col py-3 gap-0.5 text-xs font-display"
                    >
                      <span className="text-base font-black font-mono">{minNextBid + 20} TKN</span>
                      <span className="text-[10px] opacity-80 uppercase tracking-wider">+20 Tokens</span>
                    </Button>

                    <Button
                      variant="secondary"
                      size="lg"
                      onClick={() => handlePlaceBid(minNextBid + 50)}
                      disabled={!isAuctionActive || isHighestBidder || remainingTokens < minNextBid + 50 || !hasSquadSlots || isBidding}
                      className="w-full flex-col py-3 gap-0.5 text-xs font-display"
                    >
                      <span className="text-base font-black font-mono">{minNextBid + 50} TKN</span>
                      <span className="text-[10px] opacity-80 uppercase tracking-wider">+50 Tokens</span>
                    </Button>
                  </div>

                  {/* Warning messages if ineligible */}
                  {isHighestBidder && (
                    <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs flex items-center gap-2">
                      <CheckCircle2 className="w-4 h-4 flex-shrink-0 text-emerald-600" />
                      <span>Your team currently holds the highest bid. Sit tight while the timer counts down!</span>
                    </div>
                  )}

                  {!canAffordMinBid && !isHighestBidder && (
                    <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-center gap-2">
                      <AlertTriangle className="w-4 h-4 flex-shrink-0 text-rose-600" />
                      <span>Insufficient tokens to place the minimum required bid of {minNextBid} TKN.</span>
                    </div>
                  )}

                  {!hasSquadSlots && (
                    <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 text-xs flex items-center gap-2">
                      <AlertTriangle className="w-4 h-4 flex-shrink-0 text-amber-600" />
                      <span>Your squad has reached the maximum configured squad size limit (10 players).</span>
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className="py-16 text-center text-slate-400 text-xs">
                No player currently in the spotlight. Waiting for tournament admin to nominate the next player...
              </div>
            )}
          </div>
        </div>

        {/* RIGHT: Live Bids Stream & Current Team Squad (5 cols) */}
        <div className="lg:col-span-5 space-y-6">
          {/* Live Bid Stream */}
          <div className="rounded-2xl bg-white border border-slate-200 p-5 shadow-xs">
            <h3 className="text-xs font-bold font-display uppercase tracking-wider text-slate-800 mb-3 border-b border-slate-100 pb-2 flex items-center gap-2">
              <TrendingUp className="w-4 h-4 text-cyan-600" />
              Live Auction Feed
            </h3>

            {bids.length > 0 ? (
              <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                {bids.map((b) => {
                  const isMyBid = b.team_id === myTeam.id;
                  return (
                    <div
                      key={b.id}
                      className={`p-2.5 rounded-xl border flex items-center justify-between text-xs transition-all ${
                        isMyBid ? 'bg-cyan-50 border-cyan-300 text-cyan-900 font-semibold' : 'bg-slate-50 border-slate-200'
                      }`}
                    >
                      <div className="flex items-center gap-2">
                        <span
                          className="w-2.5 h-2.5 rounded-full"
                          style={{ backgroundColor: b.team?.primary_color || '#0891b2' }}
                        />
                        <span className="font-semibold text-slate-900 truncate max-w-[140px]">
                          {b.team?.name}
                        </span>
                      </div>
                      <span className="font-mono font-bold text-emerald-700">{b.amount} TKN</span>
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className="text-xs text-slate-400 py-6 text-center">No bids placed in current round yet.</p>
            )}
          </div>

          {/* Captain's Current Squad */}
          <div className="rounded-2xl bg-white border border-slate-200 p-5 shadow-xs">
            <h3 className="text-xs font-bold font-display uppercase tracking-wider text-slate-800 mb-3 border-b border-slate-100 pb-2 flex items-center justify-between">
              <span className="flex items-center gap-2">
                <Users className="w-4 h-4 text-emerald-600" />
                My Squad ({squad.length} / {maxSquad})
              </span>
              <span className="text-[10px] text-slate-400 font-mono">
                {squadSlotsRemaining} slots open
              </span>
            </h3>

            <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
              {squad.map((member) => (
                <div
                  key={member.id}
                  className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-2"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    {member.player?.position && <PositionBadge position={member.player.position} />}
                    <span className="text-xs font-bold text-slate-900 truncate">{member.player?.full_name}</span>
                  </div>
                  {member.acquisition_price > 0 && (
                    <span className="text-xs font-mono font-bold text-emerald-700 flex-shrink-0">
                      {member.acquisition_price} TKN
                    </span>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
