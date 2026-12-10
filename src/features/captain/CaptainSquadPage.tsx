import React, { useEffect, useMemo, useState } from 'react';
import { dataService } from '@/lib/supabase/dataService';
import { useAuth } from '@/features/authentication/AuthContext';
import type { Team } from '@/types/database.types';
import { PlayerCard } from '@/components/ui/PlayerCard';
import { AlertCircle } from 'lucide-react';
import { WhatsAppButton } from '@/components/ui/WhatsAppButton';
import { useSquadPhones } from './useSquadPhones';
import { PlayerDetailsDialog, toEntries, usePlayerDetails } from './PlayerDetailsDialog';

export const CaptainSquadPage: React.FC = () => {
  const { profile, captainTeam } = useAuth();
  const [team, setTeam] = useState<Team | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const fetchTeam = async () => {
      try {
        setLoading(true);
        setError(null);
        const { tournament } = await dataService.getTournament();
        const teams = await dataService.getTeams(tournament.id);
        // The team their player captains (players.is_captain): the session's captainTeam.
        const myTeam = teams.find((t) => t.id === captainTeam?.id) ?? teams.find((t) => t.captain_user_id === profile?.id);
        if (!myTeam) {
          setError('You are not the captain of a team. Please contact the tournament administrator.');
          return;
        }
        setTeam(myTeam);
      } catch (err: any) {
        console.error('Failed to load squad', err);
        setError(err?.message ?? 'Failed to load squad. Please try again.');
      } finally {
        setLoading(false);
      }
    };
    fetchTeam();
  }, [profile, captainTeam?.id]);

  // WhatsApp buttons: phones of this captain's own squad only (see useSquadPhones).
  const squadIds = useMemo(() => (team?.members ?? []).map(m => m.player_id), [team]);
  const fetchedPhones = useSquadPhones(team?.tournament_id, squadIds);
  // The team itself may already carry its own players' phones (same Worker scope); the players
  // list wins when both have one.
  const phones = useMemo(() => {
    const out: Record<string, string> = {};
    for (const m of team?.members ?? []) if (m.player?.phone) out[m.player_id] = m.player.phone;
    return { ...out, ...fetchedPhones };
  }, [team, fetchedPhones]);
  const entries = useMemo(() => toEntries(team?.members ?? []), [team]);
  const details = usePlayerDetails(entries);

  if (loading) {
    return (
      <div className="py-20 flex flex-col items-center justify-center gap-3">
        <div className="w-10 h-10 rounded-full border-2 border-line border-t-accent animate-spin" />
        <p className="text-muted font-mono text-xs uppercase tracking-widest">Loading Squad...</p>
      </div>
    );
  }

  if (error || !team) {
    return (
      <div className="py-20 flex flex-col items-center justify-center gap-4">
        <div className="tf-panel p-4 max-w-md flex items-start gap-3 border-l-4 border-l-bad">
          <AlertCircle className="w-5 h-5 text-bad flex-shrink-0 mt-0.5" />
          <div className="text-left">
            <p className="text-bad font-semibold text-sm">Unable to load squad</p>
            <p className="text-muted text-xs mt-1">{error ?? 'No team assigned.'}</p>
          </div>
        </div>
      </div>
    );
  }

  const members = team.members || [];
  const budgetLeft = team.wallet ? team.wallet.allocated_tokens - team.wallet.spent_tokens : 1000;

  return (
    <div className="space-y-6">
      {/* Header row */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="tf-page-title font-display text-ink text-2xl font-bold tracking-tight">
            {team.name} Squad
          </h1>
          <p className="text-xs sm:text-sm text-muted mt-1">
            Roster of pre-registered players and talent acquired through live auction bidding.
          </p>
        </div>

        <div className="tf-panel grid grid-cols-2 divide-x divide-line">
          <div className="tf-stat px-5 py-2.5">
            <div className="font-display text-2xl font-bold text-ink tabular-nums leading-none">
              {members.length} / 10
            </div>
            <div className="mt-1 text-[11px] font-display font-bold uppercase tracking-wider text-muted">
              Total Squad
            </div>
          </div>
          <div className="tf-stat px-5 py-2.5">
            <div className="font-display text-2xl font-bold text-ink tabular-nums leading-none">
              {budgetLeft}
              <span className="text-xs font-mono text-muted ml-1">TKN</span>
            </div>
            <div className="mt-1 text-[11px] font-display font-bold uppercase tracking-wider text-muted">
              Budget Left
            </div>
          </div>
        </div>
      </div>

      {/* Squad grid: a card opens the player's details; its WhatsApp button opens the chat. */}
      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
        {entries.map((entry, i) => (
          <div key={entry.member.id} className="relative">
            <PlayerCard
              player={entry.player}
              captain={team?.captain_player_id ? team.captain_player_id === entry.player.id : !!entry.player.is_captain}
              badgeLabel={(entry.member.assignment_type === 'captain' ? 'pre_registered' : entry.member.assignment_type).replace('_', ' ')}
              price={entry.member.acquisition_price > 0 ? entry.member.acquisition_price : undefined}
              onClick={el => details.open(i, el)}
              hasPopup="dialog"
              ariaLabel={`${entry.player.full_name}: details`}
              dataAttrs={{ 'data-player-card': entry.player.id, 'data-testid': 'squad-player-card' }}
              className="h-full"
            />
            <WhatsAppButton
              phone={phones[entry.player.id]}
              name={entry.player.full_name}
              className="absolute right-2.5 top-2.5 z-10 shadow-sm"
            />
          </div>
        ))}
      </div>

      <PlayerDetailsDialog
        entries={entries}
        index={details.index}
        onIndexChange={details.setIndex}
        onClose={details.close}
        team={team}
        phones={phones}
        ownSquad
      />

      {members.length === 0 && (
        <div className="tf-panel py-16 text-center text-muted text-sm">No squad members assigned yet.</div>
      )}
    </div>
  );
};
