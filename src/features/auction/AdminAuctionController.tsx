import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { dataService } from '@/lib/supabase/dataService';
import { useToast } from '@/components/ui/Toast';
import type { Auction, AuctionPlayer, Player, Team } from '@/types/database.types';
import { AudioLines, Copy, Dices, ExternalLink, Link2, MonitorPlay, RotateCcw, Share2, UserPlus, X } from 'lucide-react';
import { AUTO_DRAW_GAP_MS, nextAutoAction } from '@/lib/auction/clock';
import { Button } from '@/components/ui/Button';
import { QrCode } from '@/lib/qr/QrCodeSvg';
import { useTournamentPath } from '@/features/tournament/TournamentContext';
import { Modal } from '@/components/ui/Modal';
import { BACKEND } from '@/lib/backend';
import { captainsApi, type InviteLink } from '@/lib/cloudflare/captains';
import { InviteLinkCard } from '@/features/admin/CaptainsInvitePage';
import { lotNumberOf, memberCount, useBadgePreload, useLiveAuction, walletLeft, type LiveAuctionState } from './live';
import { BidClock } from './console/BidClock';
import { ClockSettings } from './console/ClockSettings';
import { EventLog } from './console/EventLog';
import { ConsoleButton, HoldButton, useHold } from './console/HoldButton';
import { PlayerPhoto } from './console/PlayerPhoto';
import { TeamCrest } from './console/TeamCrest';
import { bidRules, isTypingTarget, maxAffordableBid, minNextBid, nameScale, tkn, type BidRules } from './console/format';
import { phaseOf, randomiserState, squadRevealState } from './rounds/contract';
import { ReplayButton, WrappedButton, auctionFinished, hasRealSale } from './wrapped/WrappedLinks';
import {
  AddToTeamDialog,
  AssignPlayerDialog,
  RemovePlayerDialog,
  UndoSaleDialog,
  RoundsBar,
  RoundsPanel,
  StartRevealDialog,
  StartRoundDialog,
  type AssignCandidate,
  type RoundsActions,
} from './console/AdminRounds';
import { revealStartBlocker, roundStartBlocker, teamsWithOpenSlots } from './console/rounds';
import { usePlayerLookup } from './console/useRounds';

type NextAction = 'nominate' | 'sold' | 'unsold' | 'resume' | null;

/**
 * Admin auction controller (/admin/auction), spec 0.7. Operator console, no page scroll:
 * QUEUE · IN RING · TEAMS, then the event log and session state. Overlays are off here.
 * Keyboard: N nominate next · S hold to sell · U hold for unsold · P pause/resume (live auction only);
 * squad reveal: ← previous · → next · R replay. Outside the live auction the In ring column becomes
 * the Rounds panel (randomiser round / squad reveal, docs/design/ROUNDS_AND_REVEAL.md).
 */
export const AdminAuctionController: React.FC = () => {
  const { success, error, info } = useToast();
  const live = useLiveAuction();
  useBadgePreload(live.teams);
  const { auction, settings } = live;
  const rules = bidRules(settings);
  const [actionLoading, setActionLoading] = useState(false);

  // Custom starting bid for nominations (defaults to the tournament minimum once settings load).
  const [startBidText, setStartBidText] = useState('50');
  const startTouched = useRef(false);
  useEffect(() => {
    if (!startTouched.current && settings?.min_starting_bid) setStartBidText(String(settings.min_starting_bid));
  }, [settings?.min_starting_bid]);

  const player = live.currentPlayer;
  const leader = live.currentBidderTeam;
  const phase = phaseOf(auction);
  const inAuction = phase === 'auction';
  const randomiser = randomiserState(auction);
  const reveal = squadRevealState(auction);
  const lookup = usePlayerLookup(live, false);
  // The next player is a fair random draw (made by the server), never a fixed queue order.
  const poolLeft = live.upcoming.length;
  const timerExpired = live.timeLeft != null && live.timeLeft <= 0;

  /* ---------------- actions (same dataService calls and toasts as before) ---------------- */

  const parseStartBid = (): number | null => {
    const raw = startBidText.trim();
    if (raw === '') return rules.minStart;
    const n = parseInt(raw, 10);
    if (!Number.isFinite(n) || n <= 0) {
      error('Invalid starting bid', 'Enter a whole number of tokens greater than zero.');
      return null;
    }
    return n;
  };

  // ACTION: Nominate Player into Ring
  const handleNominate = async (playerId: string) => {
    if (!auction || actionLoading) return;
    const startingBid = parseStartBid();
    if (startingBid == null) return;
    try {
      setActionLoading(true);
      await dataService.nominatePlayer(auction.tournament_id, playerId, startingBid);
      success('Player in Ring', 'Player is now active on the auction floor.');
      void live.refresh();
    } catch (err: unknown) {
      error('Failed to nominate player', errMsg(err));
    } finally {
      setActionLoading(false);
    }
  };

  // ACTION: Draw a random player from the pool into the ring (opens at their own starting price)
  const handleNominateRandom = async () => {
    if (!auction || actionLoading) return;
    try {
      setActionLoading(true);
      const drawn = await dataService.nominateRandomPlayer(auction.tournament_id);
      if (!drawn) info('Pool empty', 'All players in the pool have been nominated.');
      else success('Player in Ring', 'Drawn at random and now live on the auction floor.');
      void live.refresh();
    } catch (err: unknown) {
      error('Failed to draw a player', errMsg(err));
    } finally {
      setActionLoading(false);
    }
  };

  // ACTION: Sell Player (Atomic RPC)
  const handleSellPlayer = async () => {
    if (!auction || !auction.current_player_id || actionLoading) return;
    if (!auction.current_bidder_team_id) {
      error('Failed to finalize sale', 'No bids have been placed for this player.');
      return;
    }
    try {
      setActionLoading(true);
      const res = await dataService.sellPlayer(auction.tournament_id, auction.current_player_id);
      success('SOLD!', `${player?.full_name ?? 'Player'} sold to ${res.winning_team_name} for ${auction.current_bid} TKN!`);
      void live.refresh();
    } catch (err: unknown) {
      error('Failed to finalize sale', errMsg(err));
    } finally {
      setActionLoading(false);
    }
  };

  // ACTION: Mark Player Unsold
  const handleMarkUnsold = async () => {
    if (!auction || !auction.current_player_id || actionLoading) return;
    try {
      setActionLoading(true);
      await dataService.markPlayerUnsold(auction.tournament_id, auction.current_player_id);
      info('Marked Unsold', `${player?.full_name ?? 'Player'} marked as unsold.`);
      void live.refresh();
    } catch (err: unknown) {
      error('Failed to mark unsold', errMsg(err));
    } finally {
      setActionLoading(false);
    }
  };

  // ACTION: Pause / Resume Auction
  const handleTogglePause = async () => {
    if (!auction || actionLoading) return;
    try {
      setActionLoading(true);
      const nextStatus = auction.status === 'active' ? 'paused' : 'active';
      await dataService.updateAuctionStatus(auction.tournament_id, nextStatus);
      info(`Auction ${nextStatus.toUpperCase()}`, `Session status changed to ${nextStatus}.`);
      void live.refresh();
    } catch (err: unknown) {
      error('Failed to change status', errMsg(err));
    } finally {
      setActionLoading(false);
    }
  };

  // ACTION: auto sell / auto draw (the AuctionRoom acts on them, no screen needed)
  const handleAutomation = async (flags: { auto_sell?: boolean; auto_draw?: boolean }) => {
    if (!auction) return;
    try {
      const r = await dataService.setAuctionAutomation(auction.tournament_id, flags);
      info(
        'Automation updated',
        `Auto sell ${r.auto_sell ? 'ON' : 'off'} · auto draw ${r.auto_draw ? 'ON' : 'off'}.`,
      );
      void live.refresh();
    } catch (err: unknown) {
      error('Could not change automation', errMsg(err));
    }
  };

  // ACTION: unsold players back into the pool
  const handleRequeue = async () => {
    if (!auction || actionLoading) return;
    try {
      setActionLoading(true);
      const n = await dataService.requeueUnsoldPlayers(auction.tournament_id);
      success('Back in the auction', `${n} unsold player${n === 1 ? '' : 's'} returned to the pool.`);
      void live.refresh();
    } catch (err: unknown) {
      error('Could not return players', errMsg(err));
    } finally {
      setActionLoading(false);
    }
  };

  /** Run one console command: busy flag, refresh, toasts. */
  const run = async (failTitle: string, fn: () => Promise<unknown>, ok?: () => void) => {
    if (!auction || actionLoading) return false;
    try {
      setActionLoading(true);
      await fn();
      ok?.();
      void live.refresh();
      return true;
    } catch (err: unknown) {
      error(failTitle, errMsg(err));
      void live.refresh();
      return false;
    } finally {
      setActionLoading(false);
    }
  };
  const tid = auction?.tournament_id ?? '';
  const teamName = (id: string) => live.teamsById[id]?.name ?? 'the team';

  // ROUNDS: randomiser round (unsold players, one pack per turn) and the squad reveal.
  const [confirmRound, setConfirmRound] = useState(false);
  const [confirmReveal, setConfirmReveal] = useState(false);
  const handleStartRound = () =>
    void run('Could not start the round', () => dataService.startRandomiserRound(tid), () => {
      setConfirmRound(false);
      success('Randomiser round on', 'Captains open their packs in turn. The big screen shows each one.');
    });
  const roundActions: RoundsActions = {
    openFor: teamId =>
      void run('Could not open the pack', () => dataService.openPack(tid, teamId), () => info('Pack opened', `Opened on behalf of ${teamName(teamId)}.`)),
    skip: () => void run('Could not skip the turn', () => dataService.skipRandomiserTurn(tid)),
    endRound: () => void run('Could not end the round', () => dataService.endRandomiserRound(tid), () => info('Round ended', 'Back to the auction.')),
    revealGoto: index => void run('Could not change the reveal', () => dataService.gotoSquadReveal(tid, index)),
    endReveal: () => void run('Could not end the reveal', () => dataService.endSquadReveal(tid), () => success('Squad reveal done', 'The big screen shows every squad.')),
    startReveal: () => setConfirmReveal(true),
  };
  const handleStartReveal = (order?: string[]) =>
    void run('Could not start the reveal', () => dataService.startSquadReveal(tid, order), () => setConfirmReveal(false));

  // REMOVE: a queued or unsold player leaves the auction (stays registered).
  const [removeTarget, setRemoveTarget] = useState<Player | null>(null);
  const handleRemove = () => {
    const p = removeTarget;
    if (!p) return;
    void run('Could not remove the player', () => dataService.removeAuctionPlayer(tid, p.id), () => {
      setRemoveTarget(null);
      info('Removed from the auction', `${p.full_name} is still registered.`);
    });
  };

  // UNDO SALE: a sold player (auction or randomiser) leaves the team, the price is refunded, the player is unsold.
  const [undoTarget, setUndoTarget] = useState<AuctionPlayer | null>(null);
  const handleUndoSale = () => {
    const ap = undoTarget;
    if (!ap) return;
    let refunded = 0;
    const team = ap.winning_team_id ? teamName(ap.winning_team_id) : 'the team';
    void run(
      'Could not undo the sale',
      async () => {
        refunded = (await dataService.undoSale(tid, ap.player_id)).refunded;
      },
      () => {
        setUndoTarget(null);
        info('Sale undone', `${ap.player?.full_name ?? 'The player'} is unsold again${refunded > 0 ? `; ${refunded} TKN back to ${team}` : ''}.`);
      },
    );
  };

  // ASSIGN: the admin puts a player on a team directly, no auction (pool / unsold rows, or a team row).
  const canAssign = phase === 'auction' || phase === 'done';
  const [assignTarget, setAssignTarget] = useState<Player | null>(null);
  const [addToTeam, setAddToTeam] = useState<Team | null>(null);
  const assign = (p: Player, teamId: string, price: number, close: () => void) =>
    void run('Could not assign the player', () => dataService.assignPlayer(tid, p.id, teamId, price), () => {
      close();
      success('Assigned', `${p.full_name} joins ${teamName(teamId)}${price > 0 ? ` for ${price} TKN` : ''}. They are out of the auction.`);
    });
  const handleAssign = (teamId: string, price: number) => assignTarget && assign(assignTarget, teamId, price, () => setAssignTarget(null));
  const handleAddToTeam = (playerId: string, price: number) => {
    const c = assignCandidates.find(x => x.player.id === playerId);
    if (c && addToTeam) assign(c.player, addToTeam.id, price, () => setAddToTeam(null));
  };
  // Registered players in no team and not in the auction, loaded when "Add player to <team>" opens.
  const [freePlayers, setFreePlayers] = useState<Player[]>([]);
  useEffect(() => {
    if (!addToTeam || !tid) return;
    let cancelled = false;
    dataService
      .getPlayers(tid)
      .then(all => !cancelled && setFreePlayers(all))
      .catch(() => !cancelled && setFreePlayers([]));
    return () => {
      cancelled = true;
    };
  }, [addToTeam, tid]);
  const assignCandidates = useMemo<AssignCandidate[]>(() => {
    const out: AssignCandidate[] = [];
    for (const ap of live.upcoming) if (ap.player) out.push({ player: ap.player, from: 'pool' });
    for (const ap of live.unsold) if (ap.player) out.push({ player: ap.player, from: ap.status === 'passed' ? 'passed' : 'unsold' });
    const inCatalogue = new Set(live.auctionPlayers.map(ap => ap.player_id));
    const onTeam = new Set(live.teams.flatMap(t => (t.members ?? []).map(m => m.player_id)));
    for (const p of freePlayers) {
      if (!inCatalogue.has(p.id) && !onTeam.has(p.id) && p.registration_status !== 'withdrawn') out.push({ player: p, from: 'registered' });
    }
    return out.sort((a, b) => a.player.full_name.localeCompare(b.player.full_name));
  }, [live.upcoming, live.unsold, live.auctionPlayers, live.teams, freePlayers]);

  // ACTION: Finish the auction session
  const handleFinish = async () => {
    if (!auction || actionLoading) return;
    if (auction.current_player_id) {
      error('Player still in the ring', 'Sell or mark the current player unsold before finishing.');
      return;
    }
    try {
      setActionLoading(true);
      await dataService.updateAuctionStatus(auction.tournament_id, 'completed');
      info('Auction COMPLETED', 'Session status changed to completed.');
      void live.refresh();
    } catch (err: unknown) {
      error('Failed to change status', errMsg(err));
    } finally {
      setActionLoading(false);
    }
  };

  // ACTION: Manual bid on behalf of a team (same place_bid path the captains use)
  const handleManualBid = async (teamId: string, amount: number) => {
    if (!auction || !auction.current_player_id || actionLoading) return;
    const team = live.teamsById[teamId];
    if (!team) {
      error('Bid Failed', 'Pick a team first.');
      return;
    }
    const min = minNextBid(auction.current_bid, Boolean(auction.current_bidder_team_id), rules);
    if (!Number.isFinite(amount) || amount < min) {
      error('Bid Failed', `The next bid must be at least ${min} TKN.`);
      return;
    }
    const left = walletLeft(team, 1000);
    if (amount > left) {
      error('Insufficient Tokens', `${team.name} only has ${left} tokens remaining.`);
      return;
    }
    try {
      setActionLoading(true);
      await dataService.placeBid(auction.tournament_id, auction.current_player_id, teamId, amount);
      success('Bid Placed', `${team.name} leads with ${amount} TKN.`);
      void live.refresh();
    } catch (err: unknown) {
      error('Bid Failed', errMsg(err));
    } finally {
      setActionLoading(false);
    }
  };

  /* ---------------- what is valid next (the only accent on screen) ---------------- */

  const status = auction?.status ?? 'pending';
  const next: NextAction =
    !auction || status === 'completed' || phase !== 'auction'
      ? null
      : status === 'paused'
        ? 'resume'
        : !player
          ? poolLeft
            ? 'nominate'
            : null
          : leader
            ? 'sold'
            : timerExpired
              ? 'unsold'
              : null;

  // Ring controls only apply in the live auction (not during the randomiser round / squad reveal).
  const canSell = inAuction && Boolean(auction?.current_player_id && auction?.current_bidder_team_id) && !actionLoading;
  const canUnsold = inAuction && Boolean(auction?.current_player_id) && !actionLoading;
  const canNominate = inAuction && Boolean(auction && poolLeft && !player && status !== 'completed') && !actionLoading;
  const canPause = inAuction && Boolean(auction) && !actionLoading;
  const finishDisabled = !auction || status === 'completed' || actionLoading || phase === 'randomiser' || phase === 'squad_reveal';

  const soldHold = useHold(() => void handleSellPlayer(), !canSell);
  const unsoldHold = useHold(() => void handleMarkUnsold(), !canUnsold);
  const finishHold = useHold(() => void handleFinish(), finishDisabled);

  const maxSquad = rules.maxSquad;
  const roundBlocker = roundStartBlocker({ phase, ringBusy: Boolean(player), unsold: live.unsold.length, openTeams: teamsWithOpenSlots(live.teams, maxSquad).length });
  const revealBlocker = revealStartBlocker({ phase, ringBusy: Boolean(player), teams: live.teams.length });

  /* ---------------- keyboard ---------------- */
  const keyRef = useRef({ soldHold, unsoldHold, canNominate, canPause, handleNominateRandom, handleTogglePause, inAuction, reveal, busy: actionLoading, roundActions });
  keyRef.current = { soldHold, unsoldHold, canNominate, canPause, handleNominateRandom, handleTogglePause, inAuction, reveal, busy: actionLoading, roundActions };
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || isTypingTarget(e.target)) return;
      // No sell / nominate shortcuts behind an open dialog (e.g. the captain link).
      if (document.querySelector('[aria-modal="true"]')) return;
      const k = keyRef.current;
      // Squad reveal: ← previous · → next · R replay.
      if (k.reveal) {
        const r = k.reveal;
        if (e.repeat || k.busy) return;
        if (e.key === 'ArrowLeft' && r.index > 0) k.roundActions.revealGoto(r.index - 1);
        else if (e.key === 'ArrowRight' && r.index < r.order.length - 1) k.roundActions.revealGoto(r.index + 1);
        else if (e.key.toLowerCase() === 'r') k.roundActions.revealGoto(r.index);
        else return;
        e.preventDefault();
        return;
      }
      // N / S / U / P drive the ring: live auction only.
      if (!k.inAuction) return;
      switch (e.key.toLowerCase()) {
        case 'n':
          if (!e.repeat && k.canNominate) void k.handleNominateRandom();
          break;
        case 'p':
          if (!e.repeat && k.canPause) void k.handleTogglePause();
          break;
        case 's':
          if (!e.repeat) k.soldHold.start();
          break;
        case 'u':
          if (!e.repeat) k.unsoldHold.start();
          break;
        default:
          return;
      }
      e.preventDefault();
    };
    const up = (e: KeyboardEvent) => {
      const key = e.key.toLowerCase();
      if (key === 's') keyRef.current.soldHold.cancel();
      if (key === 'u') keyRef.current.unsoldHold.cancel();
    };
    const blur = () => {
      keyRef.current.soldHold.cancel();
      keyRef.current.unsoldHold.cancel();
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', blur);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', blur);
    };
  }, []);

  if (live.loading || !auction) {
    return (
      <div className="flex h-full min-h-[50vh] flex-col items-center justify-center gap-3">
        <SoundboardTopbarLink />
        {live.loading && <div className="h-9 w-9 animate-spin rounded-full border-4 border-line border-t-accent" />}
        <p className="font-mono text-xs uppercase tracking-widest text-muted">
          {live.loading ? 'Connecting auction floor' : 'No auction session for this tournament'}
        </p>
      </div>
    );
  }

  return (
    <div
      className="grid h-full max-h-[calc(100dvh-var(--tf-topbar-h,56px))] min-h-0 w-full min-w-0 gap-3 overflow-hidden p-3 text-ink lg:p-4
        grid-cols-[minmax(0,24fr)_minmax(0,46fr)_minmax(0,30fr)] grid-rows-[minmax(0,1fr)_auto]"
      data-screen="admin-console"
    >
      <SoundboardTopbarLink />
      <QueueColumn
        live={live}
        onDraw={() => void handleNominateRandom()}
        startBidText={startBidText}
        onStartBid={v => {
          startTouched.current = true;
          setStartBidText(v);
        }}
        canNominate={canNominate}
        accentNominate={next === 'nominate'}
        ringBusy={Boolean(player)}
        busy={actionLoading}
        onNominate={id => void handleNominate(id)}
        onRequeue={() => void handleRequeue()}
        onRandomise={() => setConfirmRound(true)}
        roundBlocker={roundBlocker}
        inAuction={inAuction}
        unsoldFirst={phase === 'randomiser'}
        onRemove={setRemoveTarget}
        canUndo={phase === 'auction' || phase === 'done'}
        onUndo={setUndoTarget}
        canAssign={canAssign}
        onAssign={setAssignTarget}
      />
      <AssignPlayerDialog
        player={assignTarget}
        teams={live.teams}
        maxSquad={maxSquad}
        busy={actionLoading}
        onCancel={() => setAssignTarget(null)}
        onConfirm={handleAssign}
      />
      <AddToTeamDialog
        team={addToTeam ? live.teamsById[addToTeam.id] ?? addToTeam : null}
        candidates={assignCandidates}
        maxSquad={maxSquad}
        busy={actionLoading}
        onCancel={() => setAddToTeam(null)}
        onConfirm={handleAddToTeam}
      />
      <StartRoundDialog
        open={confirmRound}
        live={live}
        maxSquad={maxSquad}
        busy={actionLoading}
        onCancel={() => setConfirmRound(false)}
        onConfirm={handleStartRound}
      />
      <StartRevealDialog open={confirmReveal} teams={live.teams} busy={actionLoading} onCancel={() => setConfirmReveal(false)} onConfirm={handleStartReveal} />
      <RemovePlayerDialog player={removeTarget} busy={actionLoading} onCancel={() => setRemoveTarget(null)} onConfirm={handleRemove} />
      <UndoSaleDialog
        player={undoTarget?.player ?? null}
        teamName={undoTarget?.winning_team_id ? teamName(undoTarget.winning_team_id) : undefined}
        price={undoTarget?.final_price ?? 0}
        busy={actionLoading}
        onCancel={() => setUndoTarget(null)}
        onConfirm={handleUndoSale}
      />

      {inAuction ? (
        <RingColumn
          live={live}
          auction={auction}
          rules={rules}
          next={next}
          busy={actionLoading}
          soldHold={soldHold}
          unsoldHold={unsoldHold}
          canSell={canSell}
          canUnsold={canUnsold}
          canNominate={canNominate}
          canPause={canPause}
          poolLeft={poolLeft}
          onNominateNext={() => void handleNominateRandom()}
          onTogglePause={() => void handleTogglePause()}
          onManualBid={(t, a) => void handleManualBid(t, a)}
          footer={
            <RoundsBar
              unsold={live.unsold.length}
              roundBlocker={roundBlocker}
              revealBlocker={revealBlocker}
              busy={actionLoading}
              onRound={() => setConfirmRound(true)}
              onReveal={() => setConfirmReveal(true)}
            />
          }
        />
      ) : (
        <RoundsPanel
          live={live}
          phase={phase}
          randomiser={randomiser}
          reveal={reveal}
          maxSquad={maxSquad}
          busy={actionLoading}
          lookup={lookup}
          actions={roundActions}
        />
      )}

      <TeamsColumn live={live} auction={auction} rules={rules} canAssign={canAssign} onAddPlayer={setAddToTeam} />

      <section className="tf-panel col-span-2 flex min-h-0 min-w-0 flex-col overflow-hidden">
        <header className="tf-panel-head !min-h-0 !py-2">
          <span>Event log</span>
          <span className="font-mono normal-case tracking-normal">newest first</span>
        </header>
        <div className="h-[7.25rem] px-4 py-2">
          <EventLog events={live.events} history={live.bids} rows={6} />
        </div>
      </section>

      <SessionPanel
        live={live}
        auction={auction}
        canPause={canPause}
        accentResume={next === 'resume'}
        finishHold={finishHold}
        finishDisabled={finishDisabled}
        onTogglePause={() => void handleTogglePause()}
        onRefresh={() => void live.refresh()}
        onAutomation={flags => void handleAutomation(flags)}
      />
    </div>
  );
};

export default AdminAuctionController;

const errMsg = (err: unknown) => (err instanceof Error ? err.message : String(err));

/* ======================================================================================== */
/* QUEUE                                                                                    */
/* ======================================================================================== */

const QueueColumn: React.FC<{
  live: LiveAuctionState;
  onDraw: () => void;
  startBidText: string;
  onStartBid: (v: string) => void;
  canNominate: boolean;
  accentNominate: boolean;
  ringBusy: boolean;
  busy: boolean;
  onNominate: (playerId: string) => void;
  onRequeue: () => void;
  /** Open the randomiser round confirm. */
  onRandomise: () => void;
  roundBlocker: string | null;
  inAuction: boolean;
  /** List the unsold players before the pool (during the randomiser round). */
  unsoldFirst: boolean;
  onRemove: (player: Player) => void;
  /** Undo sale is allowed (live auction, or after the reveal). */
  canUndo: boolean;
  onUndo: (row: AuctionPlayer) => void;
  /** Assign to team is allowed (live auction, or after the reveal). */
  canAssign: boolean;
  onAssign: (player: Player) => void;
}> = ({ live, onDraw, startBidText, onStartBid, canNominate, accentNominate, ringBusy, busy, onNominate, onRequeue, onRandomise, roundBlocker, inAuction, unsoldFirst, onRemove, canUndo, onUndo, canAssign, onAssign }) => {
  const [q, setQ] = useState('');
  const match = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (ap: AuctionPlayer) => {
      if (!needle) return true;
      const p = ap.player;
      return Boolean(
        p?.full_name.toLowerCase().includes(needle) || p?.nickname?.toLowerCase().includes(needle) || p?.position.toLowerCase() === needle,
      );
    };
  }, [q]);
  const rest = useMemo(() => live.upcoming.filter(match), [live.upcoming, match]);
  const unsoldRows = useMemo(() => live.unsold.filter(match), [live.unsold, match]);
  const soldRows = useMemo(
    () =>
      live.sold
        .filter(match)
        .sort((a, b) => new Date(b.auctioned_at ?? 0).getTime() - new Date(a.auctioned_at ?? 0).getTime()),
    [live.sold, match],
  );

  const nominateDisabled = busy || ringBusy || !inAuction || live.auction?.status === 'completed';
  const why = !inAuction ? 'Back in the live auction only' : ringBusy ? 'Sell or mark the player in the ring unsold first' : undefined;

  const removeButton = (ap: AuctionPlayer) => (
    <button
      type="button"
      className="inline-flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-[3px] text-muted opacity-60 transition-colors hover:bg-surface hover:text-bad hover:opacity-100 focus-visible:opacity-100 disabled:cursor-not-allowed disabled:opacity-25"
      disabled={busy || !ap.player}
      onClick={() => ap.player && onRemove(ap.player)}
      title={`Remove ${ap.player?.full_name ?? 'player'} from the auction (stays registered)`}
      aria-label={`Remove ${ap.player?.full_name ?? 'player'} from the auction`}
      data-testid="remove-player"
    >
      <X className="h-3.5 w-3.5" />
    </button>
  );

  const assignButton = (ap: AuctionPlayer) => (
    <button
      type="button"
      className="inline-flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-[3px] text-muted opacity-60 transition-colors hover:bg-surface hover:text-ink hover:opacity-100 focus-visible:opacity-100 disabled:cursor-not-allowed disabled:opacity-25"
      disabled={busy || !ap.player || !canAssign}
      onClick={() => ap.player && onAssign(ap.player)}
      title={canAssign ? `Assign ${ap.player?.full_name ?? 'player'} to a team, without an auction` : 'End the randomiser round or the squad reveal first'}
      aria-label={`Assign ${ap.player?.full_name ?? 'player'} to a team`}
      data-testid="assign-player"
    >
      <UserPlus className="h-3.5 w-3.5" />
    </button>
  );

  const poolSection = (
    <>
      {unsoldRows.length > 0 && (
        <li className="sticky top-0 z-[1] border-b border-line bg-surface px-3 py-1 font-mono text-[10px] uppercase tracking-widest text-muted">Pool · {rest.length}</li>
      )}
      {rest.map(ap => (
        <li key={ap.id} className="group flex items-center gap-2.5 border-b border-line px-3 py-1.5 last:border-b-0 hover:bg-surface-2 focus-within:bg-surface-2">
          <PlayerPhoto player={ap.player} className="h-8 w-7 shrink-0 rounded-[3px] text-[9px]" />
          <div className="min-w-0 flex-1 leading-tight">
            <p className="truncate text-[13px] font-semibold">{ap.player?.full_name}</p>
            <p className="font-mono text-[10.5px] text-muted">{ap.player?.position}</p>
          </div>
          <button
            type="button"
            className={`tf-btn tf-btn-quiet tf-btn-sm !h-7 shrink-0 !px-2 text-[10.5px] ${
              nominateDisabled ? 'hidden' : 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100 group-focus-within:opacity-100'
            }`}
            disabled={nominateDisabled}
            title={why ?? `Nominate ${ap.player?.full_name ?? ''}`}
            onClick={() => onNominate(ap.player_id)}
          >
            Nominate
          </button>
          {assignButton(ap)}
          {removeButton(ap)}
        </li>
      ))}
    </>
  );
  const unsoldSection = unsoldRows.length > 0 && (
    <>
      <li className="sticky top-0 z-[1] border-b border-line bg-surface px-3 py-1 font-mono text-[10px] uppercase tracking-widest text-muted">Unsold · {unsoldRows.length}</li>
      {unsoldRows.map(ap => (
        <li key={ap.id} className="flex items-center gap-2.5 border-b border-line px-3 py-1.5 last:border-b-0 hover:bg-surface-2" data-testid="unsold-row">
          <PlayerPhoto player={ap.player} className="h-8 w-7 shrink-0 rounded-[3px] text-[9px] opacity-80" />
          <div className="min-w-0 flex-1 leading-tight">
            <p className="truncate text-[13px] font-semibold">{ap.player?.full_name}</p>
            <p className="font-mono text-[10.5px] text-muted">
              {ap.player?.position} · <span className="text-bad">{ap.status === 'passed' ? 'passed' : 'unsold'}</span>
            </p>
          </div>
          {assignButton(ap)}
          {removeButton(ap)}
        </li>
      ))}
    </>
  );

  const soldSection = soldRows.length > 0 && (
    <>
      <li className="sticky top-0 z-[1] border-b border-line bg-surface px-3 py-1 font-mono text-[10px] uppercase tracking-widest text-muted">Sold · {soldRows.length}</li>
      {soldRows.map(ap => (
        <li key={ap.id} className="flex items-center gap-2.5 border-b border-line px-3 py-1.5 last:border-b-0 hover:bg-surface-2" data-testid="sold-row">
          <PlayerPhoto player={ap.player} className="h-8 w-7 shrink-0 rounded-[3px] text-[9px] opacity-80" />
          <div className="min-w-0 flex-1 leading-tight">
            <p className="truncate text-[13px] font-semibold">{ap.player?.full_name}</p>
            <p className="truncate font-mono text-[10.5px] text-muted">
              {ap.winning_team?.name ?? live.teamsById[ap.winning_team_id ?? '']?.name ?? 'team'} ·{' '}
              {ap.allocation === 'random' ? 'randomiser' : `${ap.final_price ?? 0} TKN`}
            </p>
          </div>
          <button
            type="button"
            className="tf-btn tf-btn-quiet tf-btn-sm inline-flex !h-7 shrink-0 items-center gap-1 !px-2 text-[10.5px] disabled:cursor-not-allowed disabled:opacity-40"
            disabled={busy || !canUndo}
            onClick={() => onUndo(ap)}
            title={canUndo ? `Undo the sale of ${ap.player?.full_name ?? 'this player'}: refund the team, player becomes unsold` : 'End the randomiser round or the squad reveal first'}
            aria-label={`Undo the sale of ${ap.player?.full_name ?? 'this player'}`}
            data-testid="undo-sale"
          >
            <RotateCcw className="h-3 w-3" />
            Undo
          </button>
        </li>
      ))}
    </>
  );

  return (
    <section className="tf-panel flex min-h-0 min-w-0 flex-col overflow-hidden" aria-label="Queue">
      <header className="tf-panel-head">
        <span>Queue</span>
        <span className="font-mono tabular-nums">{live.upcoming.length} left</span>
      </header>
      <div className="flex gap-2 border-b border-line px-3 py-2">
        <input
          type="search"
          value={q}
          onChange={e => setQ(e.target.value)}
          placeholder="Search"
          className="tf-input !min-h-0 min-w-0 flex-1 !py-1.5 text-[13px]"
          aria-label="Search queue"
        />
        <label className="flex shrink-0 items-center gap-1.5 font-mono text-[10px] uppercase tracking-widest text-muted" title="Starting bid when you pick a player from the list. A random draw opens at the player's own starting price.">
          Start
          <input
            type="number"
            min="10"
            step="10"
            inputMode="numeric"
            value={startBidText}
            onChange={e => onStartBid(e.target.value)}
            className="tf-input !min-h-0 w-[4.5rem] !px-2 !py-1.5 text-center font-mono text-[13px] tabular-nums"
            aria-label="Custom starting bid"
          />
        </label>
      </div>

      {live.upcoming.length ? (
        <div className="flex flex-col gap-2 border-b border-line bg-surface-2 px-3 py-2.5">
          <div className="min-w-0 leading-tight">
            <p className="font-mono text-[10px] uppercase tracking-widest text-muted">Next player</p>
            <p className="truncate font-display text-[15px] font-bold">Random draw</p>
            <p className="truncate font-mono text-[11px] text-muted">fair pick from {live.upcoming.length} · opens at their own price</p>
          </div>
          <ConsoleButton
            tone={accentNominate ? 'accent' : 'quiet'}
            label="Draw next player"
            keyHint="N"
            className="h-9 w-full text-[12px]"
            disabled={!canNominate}
            title={why}
            onClick={onDraw}
          />
        </div>
      ) : (
        <p className="border-b border-line px-3 py-3 font-mono text-xs text-muted">All players in the pool have been nominated.</p>
      )}

      {live.unsold.length > 0 && (
        <div className="flex flex-col gap-2 border-b border-line px-3 py-2.5" data-testid="unsold-actions">
          <div className="min-w-0 leading-tight">
            <p className="font-mono text-[10px] uppercase tracking-widest text-muted">Unsold</p>
            <p className="truncate text-[12.5px]">
              <strong className="font-display text-[15px]">{live.unsold.length}</strong> player{live.unsold.length === 1 ? '' : 's'} without a team
            </p>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              className="tf-btn tf-btn-quiet tf-btn-sm inline-flex items-center justify-center gap-1.5 !h-8 text-[11px]"
              onClick={onRequeue}
              disabled={busy || !inAuction}
              title={inAuction ? 'Put every unsold player back into the pool for another round of bidding' : 'Back in the live auction only'}
              data-testid="requeue-unsold"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Back to auction
            </button>
            <button
              type="button"
              className="tf-btn tf-btn-sm inline-flex items-center justify-center gap-1.5 !h-8 text-[11px]"
              onClick={onRandomise}
              disabled={busy || roundBlocker != null}
              title={roundBlocker ?? 'Unsold players go to teams with open slots: captains open a pack each, in turn, free'}
              data-testid="randomise-unsold"
            >
              <Dices className="w-3.5 h-3.5" />
              Randomiser
            </button>
          </div>
        </div>
      )}

      <ul className="min-h-0 flex-1 overflow-y-auto overscroll-contain" aria-label="Upcoming and unsold players">
        {unsoldFirst ? (
          <>
            {unsoldSection}
            {poolSection}
          </>
        ) : (
          <>
            {poolSection}
            {unsoldSection}
          </>
        )}
        {soldSection}
        {rest.length + unsoldRows.length + soldRows.length === 0 && q && <li className="px-3 py-4 font-mono text-xs text-muted">No match for "{q}"</li>}
      </ul>
    </section>
  );
};

/* ======================================================================================== */
/* IN RING                                                                                  */
/* ======================================================================================== */

const RingColumn: React.FC<{
  live: LiveAuctionState;
  auction: Auction;
  rules: BidRules;
  next: NextAction;
  busy: boolean;
  soldHold: ReturnType<typeof useHold>;
  unsoldHold: ReturnType<typeof useHold>;
  canSell: boolean;
  canUnsold: boolean;
  canNominate: boolean;
  canPause: boolean;
  poolLeft: number;
  onNominateNext: () => void;
  onTogglePause: () => void;
  onManualBid: (teamId: string, amount: number) => void;
  /** Under the manual bid (the "after the auction" rounds bar). */
  footer?: React.ReactNode;
}> = ({
  live,
  auction,
  rules,
  next,
  busy,
  soldHold,
  unsoldHold,
  canSell,
  canUnsold,
  canNominate,
  canPause,
  poolLeft,
  onNominateNext,
  onTogglePause,
  onManualBid,
  footer,
}) => {
  const player = live.currentPlayer;
  const leader = live.currentBidderTeam;
  const paused = auction.status === 'paused';
  const hasLeader = Boolean(auction.current_bidder_team_id);
  const minNext = minNextBid(auction.current_bid, hasLeader, rules);

  return (
    <section className="tf-panel flex min-h-0 min-w-0 flex-col overflow-hidden" aria-label="In ring">
      <header className="tf-panel-head">
        <span>In ring</span>
        <span className="flex items-center gap-3">
          {auction.status === 'active' ? (
            <span className="tf-live">Live</span>
          ) : (
            <span className="tf-tag" data-tone={paused ? 'warn' : undefined}>
              {auction.status}
            </span>
          )}
          <span className="font-mono tabular-nums">{auction.bid_count} bids</span>
        </span>
      </header>

      <div className="flex min-h-0 flex-1 flex-col gap-3 p-4">
        {/* Player */}
        {player ? (
          <div className="flex min-w-0 items-center gap-4">
            <PlayerPhoto player={player} className="h-28 w-28 shrink-0 rounded-card-sm text-lg" />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 font-mono text-[11px] text-muted">
                <span className="tf-tag" data-tone="ink">
                  {player.position}
                </span>
                {live.currentAuctionPlayer && (
                  <span className="tabular-nums">
                    Lot {lotNumberOf(live, live.currentAuctionPlayer.player_id)}/{live.auctionPlayers.length} · start {tkn(live.currentAuctionPlayer.starting_bid)}
                  </span>
                )}
              </div>
              <h2
                className="mt-1 line-clamp-2 font-display font-bold uppercase leading-[0.95] tracking-tight"
                style={{ fontSize: `calc(clamp(24px, 5vh, 48px) * ${nameScale(player.full_name)})` }}
              >
                {player.full_name}
              </h2>
            </div>
          </div>
        ) : (
          <div className="flex min-h-24 flex-col justify-center gap-1">
            <p className="font-mono text-[11px] uppercase tracking-widest text-muted">
              {auction.status === 'completed' ? 'Auction completed' : 'Ring empty'}
            </p>
            <p className="font-display text-[clamp(20px,3.4vh,30px)] font-bold leading-tight">
              {poolLeft ? (
                <>
                  Next: random draw <span className="font-mono text-sm font-normal text-muted">from {poolLeft} players</span>
                </>
              ) : auction.status === 'completed' ? (
                'Window shut.'
              ) : (
                'Pool exhausted'
              )}
            </p>
          </div>
        )}

        {/* Bid line */}
        <div className="grid grid-cols-[auto_minmax(0,1fr)] items-end gap-x-5 gap-y-2 border-y border-line py-3">
          <div className="leading-none">
            <p className="font-mono text-[10px] uppercase tracking-widest text-muted">{hasLeader ? 'Current bid' : 'Opening'}</p>
            <p className="mt-1 font-display text-[clamp(36px,7vh,68px)] font-bold leading-[0.85] tabular-nums">
              {player ? tkn(auction.current_bid) : '--'}
            </p>
          </div>
          <div className="flex min-w-0 flex-col items-end gap-1 pb-0.5 text-right">
            {leader ? (
              <span className="flex min-w-0 items-center gap-2">
                <span className="truncate font-display text-base font-bold">{leader.name}</span>
                <TeamCrest team={leader} size={30} />
              </span>
            ) : (
              <span className="font-mono text-xs text-muted">{player ? 'Awaiting first bid' : 'No player'}</span>
            )}
            {player && <span className="font-mono text-[11px] text-muted tabular-nums">next min {tkn(minNext)}</span>}
          </div>
          <BidClock
            className="col-span-2"
            endsAt={player ? live.timerEndsAt : null}
            totalSeconds={auction.timer_seconds}
            paused={paused}
            textClass="text-lg"
            barClass="h-1"
          />
        </div>

        {/* Controls */}
        <div className="grid min-h-0 flex-1 grid-cols-2 grid-rows-[minmax(44px,1fr)_minmax(40px,1fr)] gap-2">
          <HoldButton
            hold={soldHold}
            tone={next === 'sold' ? 'accent' : 'quiet'}
            label="Sold"
            sub={hasLeader && leader ? `${tkn(auction.current_bid)} to ${leader.name}` : 'needs a bid'}
            keyHint="S"
            disabled={!canSell}
            className="h-full"
            labelClass="text-[clamp(15px,2.6vh,24px)] leading-none"
          />
          <HoldButton
            hold={unsoldHold}
            tone={next === 'unsold' ? 'accent' : 'quiet'}
            label="Unsold"
            sub="hold"
            keyHint="U"
            disabled={!canUnsold}
            className="h-full"
            labelClass={`text-[clamp(15px,2.6vh,24px)] leading-none ${next === 'unsold' ? '' : 'text-bad'}`}
          />
          <ConsoleButton
            tone={next === 'resume' ? 'accent' : 'quiet'}
            label={paused ? 'Resume' : auction.status === 'active' ? 'Pause' : 'Start'}
            sub={paused ? 'clock held' : auction.status === 'active' ? 'hold the floor' : 'set active'}
            keyHint="P"
            disabled={!canPause}
            onClick={onTogglePause}
            className="h-full"
            labelClass="text-[clamp(15px,2.6vh,24px)] leading-none"
          />
          <ConsoleButton
            tone={next === 'nominate' ? 'accent' : 'quiet'}
            label="Draw"
            sub={poolLeft ? 'random draw' : 'queue empty'}
            keyHint="N"
            disabled={!canNominate}
            onClick={onNominateNext}
            className="h-full"
            labelClass="text-[clamp(15px,2.6vh,24px)] leading-none"
          />
        </div>

        <ManualBid live={live} auction={auction} minNext={minNext} disabled={!player || busy || auction.status !== 'active'} onBid={onManualBid} />
        {footer}
      </div>
    </section>
  );
};

const ManualBid: React.FC<{
  live: LiveAuctionState;
  auction: Auction;
  minNext: number;
  disabled: boolean;
  onBid: (teamId: string, amount: number) => void;
}> = ({ live, auction, minNext, disabled, onBid }) => {
  const [teamId, setTeamId] = useState('');
  const [amountText, setAmountText] = useState('');
  const amount = amountText.trim() === '' ? minNext : parseInt(amountText, 10);
  // Reset the typed amount whenever the price moves.
  useEffect(() => setAmountText(''), [auction.current_bid, auction.current_player_id]);

  return (
    <form
      className="flex shrink-0 items-center gap-2"
      onSubmit={e => {
        e.preventDefault();
        onBid(teamId, amount);
      }}
      aria-label="Manual bid"
    >
      <span className="shrink-0 font-mono text-[10px] uppercase tracking-widest text-muted">Manual bid</span>
      <select
        value={teamId}
        onChange={e => setTeamId(e.target.value)}
        className="tf-input !min-h-0 min-w-0 flex-1 !py-1.5 text-[13px]"
        disabled={disabled}
        aria-label="Team"
      >
        <option value="">Team…</option>
        {live.teams
          .filter(t => t.id !== auction.current_bidder_team_id)
          .map(t => (
            <option key={t.id} value={t.id}>
              {t.name} · {walletLeft(t, 1000)}
            </option>
          ))}
      </select>
      <input
        type="number"
        inputMode="numeric"
        step={10}
        min={minNext}
        placeholder={String(minNext)}
        value={amountText}
        onChange={e => setAmountText(e.target.value)}
        className="tf-input !min-h-0 w-24 !px-2 !py-1.5 text-center font-mono text-[13px] tabular-nums"
        disabled={disabled}
        aria-label="Amount"
      />
      <button type="submit" className="tf-btn tf-btn-sm shrink-0" disabled={disabled || !teamId}>
        Place
      </button>
    </form>
  );
};

/* ======================================================================================== */
/* TEAMS                                                                                    */
/* ======================================================================================== */

/** Captain links live on the Worker (invite links); the offline demo has none. */
const CAN_SHARE_LINKS = BACKEND === 'cloudflare';
/** Auto sell / auto draw run in the Worker's AuctionRoom; the offline demo has its own autopilot. */
const SERVER_AUTOMATION = BACKEND === 'cloudflare';

/**
 * Per-team captain link from the Teams table: a fresh sign-in link for the team's captain,
 * with copy / share / QR. Nobody is signed out and earlier links keep working, so it is safe
 * while the auction runs.
 */
const CaptainLinkDialog: React.FC<{ team: Team | null; onClose: () => void }> = ({ team, onClose }) => {
  const [link, setLink] = useState<InviteLink | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  useEffect(() => {
    setLink(null);
    setFailure(null);
    if (!team?.captain_user_id) return;
    let cancelled = false;
    captainsApi
      .share(team.captain_user_id)
      .then(l => !cancelled && setLink(l))
      .catch((e: Error) => !cancelled && setFailure(e.message));
    return () => {
      cancelled = true;
    };
  }, [team]);
  return (
    <Modal isOpen={!!team} onClose={onClose} title={team ? `Captain link · ${team.name}` : 'Captain link'} maxWidth="lg">
      {failure ? (
        <p className="text-sm text-bad" role="alert">
          {failure}
        </p>
      ) : link ? (
        <InviteLinkCard
          link={link}
          footnote={<>Opening it signs the captain straight into the bidding screen. Need it again? Press the link button again for a new one.</>}
        />
      ) : (
        <p className="text-sm text-muted" aria-live="polite">
          Making a link…
        </p>
      )}
    </Modal>
  );
};

/**
 * The public auction page for the venue's big screen (no sign-in): copy, share, open, or scan
 * the QR code from the screen's computer.
 */
/**
 * Soundboard button for the admin top bar (RailLayout's header): rendered from the auction console
 * through a portal, so only this page shows it. Opens the soundboard console in a new tab.
 */
const SoundboardTopbarLink: React.FC = () => {
  const path = useTournamentPath();
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  useEffect(() => {
    const header = document.querySelector<HTMLElement>('header.tf-topbar');
    if (!header) return;
    const el = document.createElement('div');
    el.className = 'flex shrink-0 items-center';
    el.dataset.slot = 'soundboard';
    header.appendChild(el);
    setSlot(el);
    return () => {
      el.remove();
      setSlot(null);
    };
  }, []);
  if (!slot) return null;
  return createPortal(
    <a
      href={path('/admin/soundboard')}
      target="_blank"
      rel="noopener"
      title="Soundboard"
      aria-label="Soundboard"
      data-testid="soundboard-link"
      className="tf-btn tf-btn-quiet tf-btn-sm !px-2"
    >
      <AudioLines />
    </a>,
    slot,
  );
};

const BigScreenDialog: React.FC<{ open: boolean; onClose: () => void }> = ({ open, onClose }) => {
  const { success, error } = useToast();
  const path = useTournamentPath();
  const url = typeof window === 'undefined' ? path('/auction') : `${window.location.origin}${path('/auction')}`;
  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';
  const copy = () =>
    navigator.clipboard
      .writeText(url)
      .then(() => success('Link copied', 'Open it on the big-screen computer.'))
      .catch(() => error('Copy failed', 'Select the link and copy it by hand.'));
  return (
    <Modal isOpen={open} onClose={onClose} title="Big screen link" maxWidth="lg">
      <div className="flex flex-col sm:flex-row gap-4 items-start" data-testid="big-screen-link">
        <div className="shrink-0 rounded-card-sm overflow-hidden border border-line">
          <QrCode value={url} size={176} title="Big screen link QR code" />
        </div>
        <div className="min-w-0 flex-1 space-y-2">
          <input readOnly value={url} onFocus={e => e.currentTarget.select()} className="tf-input w-full font-mono text-xs" aria-label="Big screen link" data-testid="big-screen-url" />
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="primary" onClick={copy}>
              <Copy className="w-4 h-4" />
              Copy
            </Button>
            {canShare && (
              <Button size="sm" variant="secondary" onClick={() => navigator.share({ title: 'Live auction', url }).catch(() => {})}>
                <Share2 className="w-4 h-4" />
                Share
              </Button>
            )}
            <a href={url} target="_blank" rel="noopener" className="tf-btn tf-btn-quiet tf-btn-sm inline-flex items-center gap-1.5">
              <ExternalLink className="w-4 h-4" />
              Open
            </a>
          </div>
          <p className="text-xs text-muted">
            The public auction page: no sign-in, safe to show anyone. Open it on the big-screen computer and make it full screen
            (F11, or Ctrl+Cmd+F on a Mac). Click the page once so the narrator and sounds can play.
          </p>
        </div>
      </div>
    </Modal>
  );
};

const TeamsColumn: React.FC<{
  live: LiveAuctionState;
  auction: Auction;
  rules: BidRules;
  /** Add player to a team is allowed (live auction, or after the reveal). */
  canAssign: boolean;
  onAddPlayer: (team: Team) => void;
}> = ({ live, auction, rules, canAssign, onAddPlayer }) => {
  const hasLeader = Boolean(auction.current_bidder_team_id);
  const minNext = minNextBid(auction.current_bid, hasLeader, rules);
  const inRing = Boolean(auction.current_player_id);
  const [shareFor, setShareFor] = useState<Team | null>(null);
  const [bigScreen, setBigScreen] = useState(false);
  const path = useTournamentPath();
  const wrapped = auctionFinished(auction) && hasRealSale(live.auctionPlayers);
  return (
    <section className="tf-panel flex min-h-0 min-w-0 flex-col overflow-hidden" aria-label="Teams">
      <header className="tf-panel-head">
        <span>Teams</span>
        <span className="flex min-w-0 items-center gap-2">
          <span className="font-mono normal-case tracking-normal" title="Max = tokens left minus the minimum price of the slots still needed to reach the minimum squad">
            squad {rules.minSquad}–{rules.maxSquad}
          </span>
          <button
            type="button"
            onClick={() => setBigScreen(true)}
            title="Link to the public auction page for the big screen"
            data-testid="big-screen-button"
            className="tf-btn tf-btn-quiet inline-flex items-center gap-1 !px-2 !py-1 text-[10.5px]"
          >
            <MonitorPlay className="w-3.5 h-3.5" />
            Big screen
          </button>
          {wrapped && (
            <WrappedButton
              to={path('/wrapped')}
              newTab
              label="Wrapped"
              className="tf-btn tf-btn-quiet inline-flex items-center gap-1 !px-2 !py-1 text-[10.5px] [&_svg]:w-3.5 [&_svg]:h-3.5"
            />
          )}
          {wrapped && (
            <ReplayButton
              to={path('/replay')}
              newTab
              className="tf-btn tf-btn-quiet inline-flex items-center gap-1 !px-2 !py-1 text-[10.5px] [&_svg]:w-3.5 [&_svg]:h-3.5"
            />
          )}
        </span>
      </header>
      <BigScreenDialog open={bigScreen} onClose={() => setBigScreen(false)} />
      <table className="tf-table table-fixed text-[13px] [&_td]:!py-1.5 [&_td]:!px-2 [&_th]:!py-1.5 [&_th]:!px-2">
        <colgroup>
          <col />
          <col className="w-[3.7rem]" />
          <col className="w-[3.1rem]" />
          <col className="w-[3.7rem]" />
          {CAN_SHARE_LINKS && <col className="w-[2.1rem]" />}
        </colgroup>
        <thead>
          <tr>
            <th>Team</th>
            <th className="!text-right">Left</th>
            <th className="!text-right">Slots</th>
            <th className="!text-right" title="Max bid they can afford">Max</th>
            {CAN_SHARE_LINKS && (
              <th>
                <span className="sr-only">Captain link</span>
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {live.teams.map(team => {
            const left = walletLeft(team, 1000);
            const members = memberCount(team);
            const max = maxAffordableBid(left, members, rules);
            const full = members >= rules.maxSquad;
            const leads = auction.current_bidder_team_id === team.id;
            const out = inRing && !leads && (full || max < minNext);
            return (
              <tr key={team.id} className={leads ? 'bg-surface-2' : ''} aria-current={leads ? 'true' : undefined} data-leader={leads ? 'true' : undefined}>
                <td>
                  <button
                    type="button"
                    className="flex w-full min-w-0 cursor-pointer items-center gap-2 rounded-[3px] text-left hover:underline disabled:cursor-default disabled:no-underline"
                    title={canAssign ? `Add a player to ${team.name}, without an auction${leads ? ' (leading)' : ''}` : leads ? `${team.name} (leading)` : team.name}
                    disabled={!canAssign}
                    onClick={() => onAddPlayer(team)}
                    data-testid="team-add-player"
                  >
                    <TeamCrest team={team} size={22} />
                    <span className={`truncate text-[12.5px] leading-tight ${leads ? 'font-bold' : 'font-semibold'}`}>{team.name}</span>
                  </button>
                </td>
                <td className="text-right font-mono tabular-nums">{tkn(left)}</td>
                <td className="text-right font-mono tabular-nums text-muted">
                  {members}/{rules.maxSquad}
                </td>
                <td className={`text-right font-mono font-bold tabular-nums ${out ? 'text-muted line-through decoration-1' : ''}`}>
                  {full ? 'FULL' : tkn(max)}
                </td>
                {CAN_SHARE_LINKS && (
                  <td className="text-right">
                    <button
                      type="button"
                      onClick={() => setShareFor(team)}
                      disabled={!team.captain_user_id}
                      title={team.captain_user_id ? `Captain link for ${team.name}: share it so they can bid` : 'No captain yet: add one on the Captains page'}
                      aria-label={`Captain link for ${team.name}`}
                      data-testid="team-captain-link"
                      className="tf-btn tf-btn-quiet inline-flex items-center justify-center p-1 text-muted hover:text-ink disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
                    >
                      <Link2 className="w-3.5 h-3.5" />
                    </button>
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
      {CAN_SHARE_LINKS && <CaptainLinkDialog team={shareFor} onClose={() => setShareFor(null)} />}

      <div className="mt-auto min-h-0 overflow-hidden border-t border-line">
        <p className="px-3 pb-1 pt-2 font-mono text-[10px] uppercase tracking-widest text-muted">Recent results</p>
        <ul className="px-3 pb-2">
          {[...live.sold.slice(0, 4), ...live.unsold.slice(0, 1)]
            .sort((a, b) => new Date(b.auctioned_at ?? 0).getTime() - new Date(a.auctioned_at ?? 0).getTime())
            .slice(0, 4)
            .map(ap => (
              <li key={ap.id} className="flex items-center gap-2 py-0.5 text-[12px]">
                <span className="min-w-0 flex-1 truncate">{ap.player?.full_name}</span>
                {ap.status === 'sold' ? (
                  <>
                    <span className="truncate text-muted">{ap.winning_team?.name}</span>
                    <span className="font-mono font-bold tabular-nums">{tkn(ap.final_price)}</span>
                  </>
                ) : (
                  <span className="font-mono text-bad">unsold</span>
                )}
              </li>
            ))}
          {live.sold.length + live.unsold.length === 0 && <li className="py-0.5 font-mono text-xs text-muted">Nothing sold yet</li>}
        </ul>
      </div>
    </section>
  );
};

/* ======================================================================================== */
/* SESSION                                                                                  */
/* ======================================================================================== */

/** "Next automatic step in Ns", ticking. */
const AutoNext: React.FC<{ auction: Auction; poolLeft: number }> = ({ auction, poolLeft }) => {
  const [now, setNow] = useState(() => Date.now());
  const next = nextAutoAction(auction, poolLeft);
  useEffect(() => {
    if (!next) return;
    const id = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(id);
  }, [next?.at, next?.kind]);
  if (!next) return null;
  const secs = Math.max(0, Math.ceil((next.at - now) / 1000));
  const what = next.kind === 'draw' ? 'draws next' : next.kind === 'sell' ? 'sells' : 'unsold';
  return (
    <span className="font-mono text-[10.5px] text-muted" data-testid="auto-next">
      auto {what} in {secs}s
    </span>
  );
};

const SessionPanel: React.FC<{
  live: LiveAuctionState;
  auction: Auction;
  canPause: boolean;
  accentResume: boolean;
  finishHold: ReturnType<typeof useHold>;
  finishDisabled: boolean;
  onTogglePause: () => void;
  onRefresh: () => void;
  onAutomation: (flags: { auto_sell?: boolean; auto_draw?: boolean }) => void;
}> = ({ live, auction, canPause, accentResume, finishHold, finishDisabled, onTogglePause, onRefresh, onAutomation }) => {
  const spent = live.sold.reduce((s, ap) => s + (ap.final_price ?? 0), 0);
  return (
    <section className="tf-panel flex min-h-0 min-w-0 flex-col overflow-hidden" aria-label="Session state">
      <header className="tf-panel-head !min-h-0 !py-2">
        <span>Session</span>
        {auction.status === 'active' ? <span className="tf-live">Active</span> : <span className="tf-tag" data-tone={auction.status === 'paused' ? 'warn' : undefined}>{auction.status}</span>}
      </header>
      <div className="flex min-h-0 flex-1 flex-col justify-between gap-2 px-3 py-2">
        <dl className="grid grid-cols-4 gap-2 leading-none">
          {(
            [
              ['Sold', live.sold.length],
              ['Unsold', live.unsold.length],
              ['Left', live.upcoming.length],
              ['Spent', tkn(spent)],
            ] as const
          ).map(([label, v]) => (
            <div key={label} className="tf-stat !gap-1">
              <dd className="font-mono text-base font-bold tabular-nums">{v}</dd>
              <dt className="tf-stat-label">{label}</dt>
            </div>
          ))}
        </dl>
        {SERVER_AUTOMATION && (
          <div className="flex items-center gap-2" role="group" aria-label="Automation">
            {(
              [
                ['auto_sell', 'Auto sell', 'Sell to the highest bidder when the clock runs out (unsold if nobody bid)'],
                ['auto_draw', 'Auto draw', `Draw the next player at random ${AUTO_DRAW_GAP_MS / 1000}s after each sale or unsold`],
              ] as const
            ).map(([key, label, title]) => {
              const on = Boolean(auction[key]);
              return (
                <button
                  key={key}
                  type="button"
                  aria-pressed={on}
                  title={title}
                  onClick={() => onAutomation({ [key]: !on })}
                  data-testid={`toggle-${key}`}
                  className={`tf-btn tf-btn-sm !h-7 !px-2 text-[10.5px] ${on ? '' : 'tf-btn-quiet'}`}
                >
                  <span aria-hidden className={`inline-block h-1.5 w-1.5 rounded-full ${on ? 'bg-current' : 'border border-current opacity-60'}`} />
                  {label}
                </button>
              );
            })}
            <span className="ml-auto truncate">
              <AutoNext auction={auction} poolLeft={live.upcoming.length} />
            </span>
          </div>
        )}
        <ClockSettings tournamentId={auction.tournament_id} opening={live.openingSeconds} afterBid={auction.bid_reset_seconds ?? null} />
        <div className="grid grid-cols-[1fr_1fr_auto] gap-2">
          <ConsoleButton
            tone={accentResume ? 'accent' : 'quiet'}
            label={auction.status === 'active' ? 'Pause' : 'Resume'}
            keyHint="P"
            disabled={!canPause}
            onClick={onTogglePause}
            className="h-9 text-[11px]"
          />
          <HoldButton hold={finishHold} tone="quiet" label="Finish" labelClass="text-bad" sub="hold" disabled={finishDisabled} className="h-9 text-[11px] [&>span:nth-child(2)>span:last-child]:hidden" />
          <button type="button" className="tf-btn tf-btn-quiet h-9 !px-2.5 text-[11px]" onClick={onRefresh} title="Reload auction state">
            Sync
          </button>
        </div>
      </div>
    </section>
  );
};
