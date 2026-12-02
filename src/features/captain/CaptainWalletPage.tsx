import React, { useEffect, useState } from 'react';
import { dataService } from '@/lib/supabase/dataService';
import { useAuth } from '@/features/authentication/AuthContext';
import type { Team } from '@/types/database.types';
import { AlertCircle } from 'lucide-react';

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
      <div className="py-20 flex flex-col items-center justify-center gap-3">
        <div className="w-10 h-10 rounded-full border-2 border-line border-t-accent animate-spin" />
        <p className="text-muted font-mono text-xs uppercase tracking-widest">Loading Wallet Ledger...</p>
      </div>
    );
  }

  if (error || !team) {
    return (
      <div className="py-20 flex flex-col items-center justify-center gap-4">
        <div className="tf-panel p-4 max-w-md flex items-start gap-3 border-l-4 border-l-bad">
          <AlertCircle className="w-5 h-5 text-bad flex-shrink-0 mt-0.5" />
          <div className="text-left">
            <p className="text-bad font-semibold text-sm">Unable to load wallet</p>
            <p className="text-muted text-xs mt-1">{error ?? 'No team assigned.'}</p>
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
      {/* Header row */}
      <div>
        <h1 className="tf-page-title font-display text-ink text-2xl font-bold tracking-tight">
          Token Wallet &amp; Expenditure Ledger
        </h1>
        <p className="text-xs sm:text-sm text-muted mt-1">
          Review your virtual token budget allocations and audit deductions made during the live auction.
        </p>
      </div>

      {/* Stat strip */}
      <div className="tf-panel grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-line">
        <div className="tf-stat px-6 py-5">
          <span className="text-[11px] font-bold font-display uppercase tracking-wider text-muted block mb-2">
            Allocated Budget
          </span>
          <div className="text-5xl font-bold font-display text-ink tabular-nums leading-none">
            {allocated}<span className="text-sm font-mono text-muted ml-1.5">TKN</span>
          </div>
          <p className="text-xs text-muted mt-2">Virtual tournament credit</p>
        </div>

        <div className="tf-stat px-6 py-5">
          <span className="text-[11px] font-bold font-display uppercase tracking-wider text-muted block mb-2">
            Tokens Spent
          </span>
          <div className="text-5xl font-bold font-display text-bad tabular-nums leading-none">
            {spent}<span className="text-sm font-mono text-muted ml-1.5">TKN</span>
          </div>
          <p className="text-xs text-muted mt-2">Acquired {acquiredPlayers.length} auction players</p>
        </div>

        <div className="tf-stat px-6 py-5">
          <span className="text-[11px] font-bold font-display uppercase tracking-wider text-muted block mb-2">
            Available Remaining
          </span>
          <div className="text-5xl font-bold font-display text-good tabular-nums leading-none">
            {remaining}<span className="text-sm font-mono text-muted ml-1.5">TKN</span>
          </div>
          <p className="text-xs text-muted mt-2">Ready for next live bid</p>
        </div>
      </div>

      {/* Purchase ledger */}
      <section className="tf-panel">
        <h3 className="tf-panel-head text-xs font-bold font-display uppercase tracking-wider text-ink px-5 py-3 border-b border-line">
          Auction Purchases Ledger
        </h3>

        {acquiredPlayers.length > 0 ? (
          <table className="tf-table w-full text-sm">
            <thead>
              <tr className="text-left text-[11px] font-display uppercase tracking-wider text-muted">
                <th className="px-5 py-2 font-bold">Player</th>
                <th className="py-2 font-bold">Details</th>
                <th className="px-5 py-2 font-bold text-right">Amount</th>
              </tr>
            </thead>
            <tbody>
              {acquiredPlayers.map((member) => (
                <tr key={member.id} className="border-t border-line">
                  <td className="px-5 py-3 font-bold text-ink">Acquired: {member.player?.full_name}</td>
                  <td className="py-3 text-muted text-xs font-mono">
                    Position: {member.player?.position} • Rating: {member.player?.rating} OVR
                  </td>
                  <td className="px-5 py-3 text-right">
                    <span className="font-mono font-bold text-bad tabular-nums">-{member.acquisition_price} TKN</span>
                    <span className="block text-[10px] text-muted uppercase font-mono">Auction Sale</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <div className="py-12 text-center text-muted text-xs">
            No auction purchases recorded yet. Bid on players in the live auction to fill your squad!
          </div>
        )}
      </section>
    </div>
  );
};
