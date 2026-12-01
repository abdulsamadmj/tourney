import React, { useEffect, useState } from 'react';
import { dataService } from '@/lib/supabase/dataService';
import { useAuth } from '@/features/authentication/AuthContext';
import type { Team } from '@/types/database.types';
import { Coins, CheckCircle2, AlertCircle } from 'lucide-react';

export const CaptainWalletPage: React.FC = () => {
  const { profile } = useAuth();
  const [team, setTeam] = useState<Team | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const fetchWallet = async () => {
      try {
        setLoading(true);
        setError(null);
        const { tournament } = await dataService.getTournament();
        const teams = await dataService.getTeams(tournament.id);
        const myTeam = teams.find((t) => t.captain_user_id === profile?.id);
        if (!myTeam) {
          setError('No team is assigned to your captain account. Please contact the tournament administrator.');
          return;
        }
        setTeam(myTeam);
      } catch (err: any) {
        console.error('Failed to load wallet', err);
        setError(err?.message ?? 'Failed to load wallet. Please try again.');
      } finally {
        setLoading(false);
      }
    };
    fetchWallet();
  }, [profile]);

  if (loading) {
    return (
      <div className="py-20 flex flex-col items-center justify-center">
        <div className="w-12 h-12 rounded-full border-4 border-amber-600/20 border-t-amber-600 animate-spin mb-4" />
        <p className="text-slate-500 font-mono text-xs uppercase tracking-widest">Loading Wallet Ledger...</p>
      </div>
    );
  }

  if (error || !team) {
    return (
      <div className="py-20 flex flex-col items-center justify-center gap-4">
        <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200 max-w-md text-center flex items-start gap-3">
          <AlertCircle className="w-5 h-5 text-rose-600 flex-shrink-0 mt-0.5" />
          <div className="text-left">
            <p className="text-rose-800 font-semibold text-sm">Unable to load wallet</p>
            <p className="text-rose-600 text-xs mt-1">{error ?? 'No team assigned.'}</p>
          </div>
        </div>
      </div>
    );
  }

  const wallet = team.wallet;
  const allocated = wallet?.allocated_tokens ?? 1000;
  const spent = wallet?.spent_tokens ?? 0;
  const remaining = allocated - spent;

  const acquiredPlayers = (team.members || []).filter((m) => m.assignment_type === 'auction_acquired');

  return (
    <div className="space-y-6">
      {/* Header */}
      <div>
        <h1 className="text-2xl font-black font-display text-slate-900 tracking-tight flex items-center gap-2.5">
          <Coins className="w-6 h-6 text-amber-600" />
          Token Wallet &amp; Expenditure Ledger
        </h1>
        <p className="text-xs sm:text-sm text-slate-500 mt-1">
          Review your virtual token budget allocations and audit deductions made during the live auction.
        </p>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-5">
        <div className="rounded-2xl bg-white border border-slate-200 p-6 shadow-xs">
          <span className="text-xs font-bold font-display uppercase tracking-wider text-slate-500 block mb-1">
            Allocated Budget
          </span>
          <div className="text-3xl font-black font-mono text-slate-900">{allocated} TKN</div>
          <p className="text-xs text-slate-400 mt-1">Virtual tournament credit</p>
        </div>

        <div className="rounded-2xl bg-white border border-slate-200 p-6 shadow-xs">
          <span className="text-xs font-bold font-display uppercase tracking-wider text-slate-500 block mb-1">
            Tokens Spent
          </span>
          <div className="text-3xl font-black font-mono text-rose-600">{spent} TKN</div>
          <p className="text-xs text-slate-400 mt-1">Acquired {acquiredPlayers.length} auction players</p>
        </div>

        <div className="rounded-2xl bg-white border border-slate-200 p-6 shadow-xs">
          <span className="text-xs font-bold font-display uppercase tracking-wider text-slate-500 block mb-1">
            Available Remaining
          </span>
          <div className="text-3xl font-black font-mono text-emerald-700">{remaining} TKN</div>
          <p className="text-xs text-slate-400 mt-1">Ready for next live bid</p>
        </div>
      </div>

      {/* Transaction History / Player Purchase Log */}
      <div className="rounded-2xl bg-white border border-slate-200 p-6 shadow-xs">
        <h3 className="text-xs font-bold font-display uppercase tracking-wider text-slate-700 mb-4 border-b border-slate-100 pb-3">
          Auction Purchases Ledger
        </h3>

        {acquiredPlayers.length > 0 ? (
          <div className="space-y-3">
            {acquiredPlayers.map((member) => (
              <div
                key={member.id}
                className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between text-xs"
              >
                <div className="flex items-center gap-3">
                  <div className="w-8 h-8 rounded-lg bg-emerald-100 text-emerald-800 flex items-center justify-center font-bold">
                    <CheckCircle2 className="w-4 h-4" />
                  </div>
                  <div>
                    <span className="font-bold text-slate-900 block text-sm">
                      Acquired: {member.player?.full_name}
                    </span>
                    <span className="text-slate-500 text-[11px]">
                      Position: {member.player?.position} • Rating: {member.player?.rating} OVR
                    </span>
                  </div>
                </div>

                <div className="text-right">
                  <span className="font-mono font-bold text-rose-600 text-sm">
                    -{member.acquisition_price} TKN
                  </span>
                  <span className="block text-[10px] text-slate-400 uppercase font-mono">
                    Auction Sale
                  </span>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="py-12 text-center text-slate-400 text-xs">
            No auction purchases recorded yet. Bid on players in the live auction to fill your squad!
          </div>
        )}
      </div>
    </div>
  );
};
