import React, { useEffect, useState, useCallback } from 'react';
import { dataService } from '@/lib/supabase/dataService';
import { useToast } from '@/components/ui/Toast';
import type { Auction, AuctionPlayer, Team, Bid, TournamentSettings } from '@/types/database.types';
import { Button } from '@/components/ui/Button';
import { PositionBadge } from '@/components/ui/Badge';
import confetti from 'canvas-confetti';
import {
  Gavel,
  Play,
  Pause,
  CheckCircle,
  XCircle,
  TrendingUp,
  Users,
  Coins,
  RefreshCw,
} from 'lucide-react';

export const AdminAuctionController: React.FC = () => {
  const { success, error, info } = useToast();
  const [auction, setAuction] = useState<Auction | null>(null);
  const [auctionPlayers, setAuctionPlayers] = useState<AuctionPlayer[]>([]);
  const [teams, setTeams] = useState<Team[]>([]);
  const [bids, setBids] = useState<Bid[]>([]);
  const [settings, setSettings] = useState<TournamentSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState(false);

  const [customStartingBid, setCustomStartingBid] = useState<number>(50);

  const loadAuctionState = useCallback(async () => {
    try {
      const { tournament, settings: s } = await dataService.getTournament();
      setSettings(s);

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
    } catch (err: any) {
      console.error('Failed to load auction state', err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAuctionState();

    // Subscribe to realtime updates
    let unsubscribe: (() => void) | undefined;
    dataService.getTournament().then(({ tournament }) => {
      unsubscribe = dataService.subscribeAuction(tournament.id, () => {
        loadAuctionState();
      });
    });

    return () => {
      if (unsubscribe) unsubscribe();
    };
  }, [loadAuctionState]);

  // ACTION: Nominate Player into Ring
  const handleNominate = async (playerId: string) => {
    if (!auction) return;
    try {
      setActionLoading(true);
      await dataService.nominatePlayer(auction.tournament_id, playerId, customStartingBid);
      success('Player in Ring', 'Player is now active on the auction floor.');
      loadAuctionState();
    } catch (err: any) {
      error('Failed to nominate player', err.message);
    } finally {
      setActionLoading(false);
    }
  };

  // ACTION: Sell Player (Atomic RPC)
  const handleSellPlayer = async () => {
    if (!auction || !auction.current_player_id) return;
    try {
      setActionLoading(true);
      const res = await dataService.sellPlayer(auction.tournament_id, auction.current_player_id);

      // Trigger celebration confetti
      confetti({
        particleCount: 120,
        spread: 80,
        origin: { y: 0.6 },
        colors: ['#059669', '#0891b2', '#d97706', '#ffffff'],
      });

      success('SOLD!', `${auction.current_player?.full_name} sold to ${res.winning_team_name} for ${auction.current_bid} TKN!`);
      loadAuctionState();
    } catch (err: any) {
      error('Failed to finalize sale', err.message);
    } finally {
      setActionLoading(false);
    }
  };

  // ACTION: Mark Player Unsold
  const handleMarkUnsold = async () => {
    if (!auction || !auction.current_player_id) return;
    try {
      setActionLoading(true);
      await dataService.markPlayerUnsold(auction.tournament_id, auction.current_player_id);
      info('Marked Unsold', `${auction.current_player?.full_name} marked as unsold.`);
      loadAuctionState();
    } catch (err: any) {
      error('Failed to mark unsold', err.message);
    } finally {
      setActionLoading(false);
    }
  };

  // ACTION: Pause / Resume Auction
  const handleTogglePause = async () => {
    if (!auction) return;
    try {
      setActionLoading(true);
      const nextStatus = auction.status === 'active' ? 'paused' : 'active';
      await dataService.updateAuctionStatus(auction.tournament_id, nextStatus);
      info(`Auction ${nextStatus.toUpperCase()}`, `Session status changed to ${nextStatus}.`);
      loadAuctionState();
    } catch (err: any) {
      error('Failed to change status', err.message);
    } finally {
      setActionLoading(false);
    }
  };

  if (loading || !auction) {
    return (
      <div className="py-20 flex flex-col items-center justify-center">
        <div className="w-12 h-12 rounded-full border-4 border-emerald-600/20 border-t-emerald-600 animate-spin mb-4" />
        <p className="text-slate-500 font-mono text-xs uppercase tracking-widest">Connecting Auction Floor...</p>
      </div>
    );
  }

  const currentPlayer = auction.current_player;
  const currentBidderTeam = auction.current_bidder_team;
  const upcomingPlayers = auctionPlayers.filter((ap) => ap.status === 'upcoming');

  return (
    <div className="space-y-6">
      {/* Top Controller Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 shadow-xs">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-center text-emerald-700">
            <Gavel className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-xl font-bold font-display text-slate-900 tracking-tight">
                Live Auction Controller
              </h1>
              <span
                className={`px-2 py-0.5 rounded text-[10px] font-display font-bold uppercase tracking-wider ${
                  auction.status === 'active'
                    ? 'bg-emerald-50 border border-emerald-200 text-emerald-800 animate-pulse'
                    : 'bg-amber-50 border border-amber-200 text-amber-800'
                }`}
              >
                {auction.status}
              </span>
            </div>
            <p className="text-xs text-slate-500">Admin Live Console • Atomic Bidding & Realtime Synchronization</p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant={auction.status === 'active' ? 'secondary' : 'primary'}
            size="sm"
            onClick={handleTogglePause}
            isLoading={actionLoading}
          >
            {auction.status === 'active' ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
            {auction.status === 'active' ? 'Pause Auction' : 'Resume Auction'}
          </Button>

          <Button variant="outline" size="sm" onClick={loadAuctionState}>
            <RefreshCw className="w-3.5 h-3.5" />
          </Button>
        </div>
      </div>

      {/* Main Floor Grid: Current Player In Ring + Bid Activity */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* LEFT: CURRENT PLAYER IN RING (7 cols) */}
        <div className="lg:col-span-7 space-y-6">
          <div className="rounded-3xl bg-white border border-slate-200 p-6 sm:p-8 shadow-xs relative overflow-hidden">
            <div className="flex items-center justify-between border-b border-slate-100 pb-4 mb-6">
              <span className="text-xs font-bold font-display uppercase tracking-widest text-emerald-700 flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-emerald-600 animate-ping" />
                Current Spotlight
              </span>

              <span className="text-xs font-mono text-slate-500">
                Bid Count: <strong className="text-slate-900">{auction.bid_count}</strong>
              </span>
            </div>

            {currentPlayer ? (
              <div>
                <div className="flex flex-col sm:flex-row gap-6 items-center sm:items-start">
                  {/* Photo & Rating */}
                  <div className="relative w-40 h-48 sm:w-44 sm:h-52 rounded-2xl overflow-hidden bg-slate-100 border-2 border-slate-200 flex-shrink-0 shadow-sm">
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

                  {/* Player Bio & Stats */}
                  <div className="flex-1 min-w-0 text-center sm:text-left">
                    <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2 mb-1">
                      <PositionBadge position={currentPlayer.position} />
                      {currentPlayer.player_number && (
                        <span className="text-xs font-mono text-slate-500 font-bold">
                          #{currentPlayer.player_number}
                        </span>
                      )}
                    </div>
                    <h2 className="text-2xl sm:text-3xl font-extrabold font-display text-slate-900 tracking-tight">
                      {currentPlayer.full_name}
                    </h2>
                    {currentPlayer.nickname && (
                      <p className="text-sm text-emerald-700 font-medium italic mb-3">
                        "{currentPlayer.nickname}"
                      </p>
                    )}
                    {currentPlayer.notes && (
                      <p className="text-xs text-slate-500 leading-relaxed mb-4 line-clamp-2">
                        {currentPlayer.notes}
                      </p>
                    )}

                    {/* Stats 5-bar */}
                    <div className="grid grid-cols-5 gap-2 py-2 px-3 rounded-xl bg-slate-50 border border-slate-200 text-center font-display">
                      <div>
                        <span className="text-[10px] text-slate-400 block uppercase font-bold">PAC</span>
                        <span className="text-xs font-bold text-slate-800">{currentPlayer.stats?.pace || 70}</span>
                      </div>
                      <div>
                        <span className="text-[10px] text-slate-400 block uppercase font-bold">SHO</span>
                        <span className="text-xs font-bold text-slate-800">{currentPlayer.stats?.shooting || 70}</span>
                      </div>
                      <div>
                        <span className="text-[10px] text-slate-400 block uppercase font-bold">PAS</span>
                        <span className="text-xs font-bold text-slate-800">{currentPlayer.stats?.passing || 70}</span>
                      </div>
                      <div>
                        <span className="text-[10px] text-slate-400 block uppercase font-bold">DEF</span>
                        <span className="text-xs font-bold text-slate-800">{currentPlayer.stats?.defense || 70}</span>
                      </div>
                      <div>
                        <span className="text-[10px] text-slate-400 block uppercase font-bold">PHY</span>
                        <span className="text-xs font-bold text-slate-800">{currentPlayer.stats?.physical || 70}</span>
                      </div>
                    </div>
                  </div>
                </div>

                {/* CURRENT BID DISPLAY */}
                <div className="mt-8 p-6 rounded-2xl bg-slate-50 border border-slate-200 flex flex-col sm:flex-row items-center justify-between gap-4">
                  <div>
                    <span className="text-xs text-slate-500 uppercase tracking-widest font-display block mb-1">
                      Highest Active Bid
                    </span>
                    <div className="text-4xl font-black font-mono text-emerald-700 flex items-baseline gap-2">
                      {auction.current_bid}
                      <span className="text-base text-slate-500 font-sans font-normal uppercase">Tokens</span>
                    </div>
                  </div>

                  <div className="text-center sm:text-right">
                    <span className="text-xs text-slate-500 uppercase tracking-widest font-display block mb-1">
                      Current Holding Team
                    </span>
                    {currentBidderTeam ? (
                      <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-white border border-slate-200 shadow-xs">
                        <span
                          className="w-3 h-3 rounded-full"
                          style={{ backgroundColor: currentBidderTeam.primary_color }}
                        />
                        <span className="text-sm font-bold text-slate-900">{currentBidderTeam.name}</span>
                      </div>
                    ) : (
                      <span className="text-xs text-amber-700 font-medium">Awaiting First Bid...</span>
                    )}
                  </div>
                </div>

                {/* ADMIN ACTION BUTTONS */}
                <div className="mt-6 grid grid-cols-2 gap-4">
                  <Button
                    variant="primary"
                    size="lg"
                    onClick={handleSellPlayer}
                    disabled={!currentBidderTeam || actionLoading}
                    isLoading={actionLoading}
                    className="w-full text-sm font-display tracking-wider"
                  >
                    <CheckCircle className="w-5 h-5" />
                    CONFIRM SALE ({auction.current_bid} TKN)
                  </Button>

                  <Button
                    variant="danger"
                    size="lg"
                    onClick={handleMarkUnsold}
                    disabled={actionLoading}
                    className="w-full text-sm font-display tracking-wider"
                  >
                    <XCircle className="w-5 h-5" />
                    MARK UNSOLD
                  </Button>
                </div>
              </div>
            ) : (
              <div className="py-16 text-center">
                <div className="w-16 h-16 rounded-2xl bg-slate-100 border border-slate-200 flex items-center justify-center text-slate-400 mx-auto mb-4">
                  <Gavel className="w-8 h-8" />
                </div>
                <h3 className="text-lg font-bold font-display text-slate-900">Ring Currently Empty</h3>
                <p className="text-xs text-slate-500 max-w-sm mx-auto mt-1 mb-6">
                  Select an upcoming player from the auction pool below to nominate them into the active ring.
                </p>

                {upcomingPlayers[0] && (
                  <Button
                    variant="primary"
                    onClick={() => handleNominate(upcomingPlayers[0].player_id)}
                    isLoading={actionLoading}
                  >
                    Nominate Next: {upcomingPlayers[0].player?.full_name} ({upcomingPlayers[0].starting_bid} TKN)
                  </Button>
                )}
              </div>
            )}
          </div>

          {/* REALTIME BIDS AUDIT LOG */}
          <div className="rounded-2xl bg-white border border-slate-200 p-5 shadow-xs">
            <div className="flex items-center justify-between mb-3 border-b border-slate-100 pb-2">
              <h3 className="text-xs font-bold font-display uppercase tracking-wider text-slate-800 flex items-center gap-2">
                <TrendingUp className="w-4 h-4 text-emerald-600" />
                Recent Bids Log (Immutable)
              </h3>
              <span className="text-[11px] text-slate-400 font-mono">Live Sync</span>
            </div>

            {bids.length > 0 ? (
              <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                {bids.map((bid) => (
                  <div
                    key={bid.id}
                    className="flex items-center justify-between p-2.5 rounded-xl bg-slate-50 border border-slate-200 text-xs"
                  >
                    <div className="flex items-center gap-2">
                      <span
                        className="w-2.5 h-2.5 rounded-full"
                        style={{ backgroundColor: bid.team?.primary_color || '#059669' }}
                      />
                      <span className="font-semibold text-slate-900">{bid.team?.name || 'Team'}</span>
                      <span className="text-slate-300">•</span>
                      <span className="text-slate-500 text-[11px]">
                        {new Date(bid.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                      </span>
                    </div>

                    <span className="font-mono font-bold text-emerald-700">{bid.amount} TKN</span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-slate-400 py-4 text-center">No bids recorded in this auction session yet.</p>
            )}
          </div>
        </div>

        {/* RIGHT: TEAM BUDGETS & UPCOMING POOL (5 cols) */}
        <div className="lg:col-span-5 space-y-6">
          {/* Team Budgets Standings */}
          <div className="rounded-2xl bg-white border border-slate-200 p-5 shadow-xs">
            <h3 className="text-xs font-bold font-display uppercase tracking-wider text-slate-800 mb-3 border-b border-slate-100 pb-2 flex items-center justify-between">
              <span className="flex items-center gap-2">
                <Coins className="w-4 h-4 text-amber-600" />
                Team Token Balances & Squads
              </span>
              <span className="text-[10px] text-slate-400 font-mono">Max: 10</span>
            </h3>

            <div className="space-y-2.5">
              {teams.map((team) => {
                const wallet = team.wallet;
                const remaining = wallet ? wallet.allocated_tokens - wallet.spent_tokens : 1000;
                const squadCount = team.members?.length || 0;
                const isHoldingCurrent = currentBidderTeam?.id === team.id;

                return (
                  <div
                    key={team.id}
                    className={`p-3 rounded-xl border flex items-center justify-between transition-all ${
                      isHoldingCurrent
                        ? 'bg-emerald-50 border-emerald-300 shadow-xs'
                        : 'bg-slate-50 border-slate-200'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className="w-3 h-3 rounded-full flex-shrink-0"
                        style={{ backgroundColor: team.primary_color }}
                      />
                      <div className="min-w-0">
                        <span className="text-xs font-bold text-slate-900 block truncate">{team.name}</span>
                        <span className="text-[10px] text-slate-500">Squad: {squadCount} / 10 players</span>
                      </div>
                    </div>

                    <div className="text-right flex-shrink-0">
                      <span className="text-xs font-mono font-bold text-emerald-700 block">{remaining} TKN</span>
                      {isHoldingCurrent && (
                        <span className="text-[9px] font-bold uppercase text-emerald-800 font-display">
                          Highest Bidder
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Upcoming Auction Players Queue */}
          <div className="rounded-2xl bg-white border border-slate-200 p-5 shadow-xs">
            <div className="flex items-center justify-between mb-3 border-b border-slate-100 pb-2">
              <h3 className="text-xs font-bold font-display uppercase tracking-wider text-slate-800 flex items-center gap-2">
                <Users className="w-4 h-4 text-cyan-600" />
                Upcoming Queue ({upcomingPlayers.length})
              </h3>

              <div className="flex items-center gap-2 text-xs">
                <span className="text-slate-500 text-[11px]">Start:</span>
                <input
                  type="number"
                  min="10"
                  step="10"
                  value={customStartingBid}
                  onChange={(e) => setCustomStartingBid(parseInt(e.target.value) || 50)}
                  className="w-16 px-1.5 py-0.5 rounded bg-slate-50 border border-slate-300 text-slate-900 font-mono text-xs text-center"
                />
              </div>
            </div>

            <div className="space-y-2.5 max-h-[380px] overflow-y-auto pr-1">
              {upcomingPlayers.map((ap) => (
                <div
                  key={ap.id}
                  className="p-3 rounded-xl bg-slate-50 border border-slate-200 hover:border-slate-300 flex items-center justify-between gap-3 transition-all"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-9 h-9 rounded-lg bg-slate-200 overflow-hidden flex-shrink-0 border border-slate-300">
                      {ap.player?.photo_url ? (
                        <img src={ap.player.photo_url} alt={ap.player.full_name} className="w-full h-full object-cover" />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center text-xs font-bold text-slate-500">
                          {ap.player?.full_name.charAt(0)}
                        </div>
                      )}
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs font-bold text-slate-900 truncate">{ap.player?.full_name}</span>
                        {ap.player?.position && <PositionBadge position={ap.player.position} />}
                      </div>
                      <span className="text-[10px] text-slate-500 font-mono">Rating: {ap.player?.rating} OVR</span>
                    </div>
                  </div>

                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => handleNominate(ap.player_id)}
                    disabled={actionLoading}
                    className="text-[11px] px-2.5 py-1"
                  >
                    Nominate
                  </Button>
                </div>
              ))}

              {upcomingPlayers.length === 0 && (
                <p className="text-xs text-slate-400 py-6 text-center">
                  All players in the auction pool have been nominated!
                </p>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
