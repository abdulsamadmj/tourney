import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion, useAnimate } from 'motion/react';
import { Check, Package } from 'lucide-react';
import { dataService } from '@/lib/supabase/dataService';
import { haptic } from '@/lib/haptics';
import { playSfx, type SfxPack } from '@/lib/sfx';
import type { Player, RandomiserPick, RandomiserRoundState, SquadRevealState, Team } from '@/types/database.types';
import { useRoundsVisuals } from '@/features/auction/rounds';
import { memberCount, useStageSize, type LiveAuctionState } from '../live';
import { PlayerPhoto } from './PlayerPhoto';
import { TeamCrest, useTeamPaint } from './TeamCrest';
import { WhatsAppButton } from '@/components/ui/WhatsAppButton';
import { useSquadPhones } from '@/features/captain/useSquadPhones';
import { PlayerDetailsDialog, toEntries, usePlayerDetails } from '@/features/captain/PlayerDetailsDialog';
import {
  acquisitionLabel,
  captainRoundMode,
  openSlotsOf,
  queueLine,
  revealLabel,
  revealStepKey,
  revealTeamId,
  sortSquad,
  stepAtMs,
  withPlayers,
  type CaptainRoundMode,
} from './rounds';
import type { PickShow } from './useRounds';
import { markCaptain } from '@/lib/teamCaptain';

const errMsg = (err: unknown) => (err instanceof Error ? err.message : String(err));

/* ======================================================================================== */
/* RANDOMISER ROUND: the bid area becomes OPEN PACK                                          */
/* ======================================================================================== */

export const CaptainRandomiserView: React.FC<{
  live: LiveAuctionState;
  state: RandomiserRoundState | null;
  myTeam: Team;
  maxSquad: number;
  strip: React.ReactNode;
  lookup: (id: string) => Player | undefined;
  pack: SfxPack;
  reducedMotion: boolean;
  /** The pick came back from openPack: show it now (the snapshot follows). */
  onPicked: (pick: RandomiserPick, round: string) => void;
  onError: (title: string, message: string) => void;
}> = ({ live, state, myTeam, maxSquad, strip, lookup, pack, reducedMotion, onPicked, onError }) => {
  const hasOpen = (id: string) => openSlotsOf(live.teamsById[id], maxSquad) > 0;
  const mode = captainRoundMode(state, myTeam.id, hasOpen);
  const turnTeam = mode.kind === 'waiting' && mode.turnTeamId ? live.teamsById[mode.turnTeamId] ?? null : null;

  const [pending, setPending] = useState(false);
  const [scope, animate] = useAnimate<HTMLDivElement>();
  const open = async () => {
    if (pending || mode.kind !== 'my_turn' || !live.auction || !state) return;
    try {
      setPending(true);
      const pick = await dataService.openPack(live.auction.tournament_id, myTeam.id);
      onPicked(pick, state.started_at);
      void live.refresh();
    } catch (err: unknown) {
      haptic('rejected');
      if (!reducedMotion && scope.current) void animate(scope.current, { x: [0, -6, 6, -6, 6, 0] }, { duration: 0.34, ease: 'easeInOut' });
      onError('Could not open the pack', errMsg(err));
      void live.refresh();
    } finally {
      setPending(false);
    }
  };

  // Your turn: a nudge (once per turn).
  const turnKey = mode.kind === 'my_turn' && state ? `${state.started_at}:${state.picks.length}` : null;
  useEffect(() => {
    if (!turnKey) return;
    haptic('youLead');
    playSfx(pack, 'uiTap');
  }, [turnKey, pack]);

  const picks = state?.picks ?? [];

  // Phone portrait: one column, the button at the bottom (thumb). Laptop or a landscape phone:
  // status + packs on the left, the button on the right.
  const stage = useStageSize();
  const twoCol = stage.width >= 1024 || (stage.short && stage.orientation === 'landscape');

  return (
    <div
      className={`relative isolate grid h-full max-h-[calc(100dvh-var(--tf-topbar-h,56px))] min-h-0 w-full min-w-0 overflow-hidden font-body text-ink ${
        twoCol
          ? `grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)] grid-rows-[auto_minmax(0,1fr)_minmax(0,1fr)] ${stage.short ? 'gap-2 p-2' : 'gap-3 p-4'}`
          : 'grid-cols-[minmax(0,1fr)] grid-rows-[auto_minmax(0,34fr)_minmax(0,24fr)_minmax(0,42fr)] gap-2 p-2 sm:p-3'
      }`}
      data-screen="captain-console"
      data-phase="randomiser"
      data-round-mode={mode.kind}
    >
      <div className={twoCol ? 'col-span-2' : ''}>{strip}</div>

      <RoundStatus live={live} state={state} myTeam={myTeam} mode={mode} turnTeam={turnTeam} maxSquad={maxSquad} className={twoCol ? 'col-start-1 row-start-2' : ''} />

      <PicksList live={live} picks={picks} myTeamId={myTeam.id} lookup={lookup} className={twoCol ? 'col-start-1 row-start-3' : ''} />

      <div ref={scope} className={`min-h-0 ${twoCol ? 'col-start-2 row-span-2 row-start-2' : ''}`}>
        <OpenPackButton mode={mode} turnTeam={turnTeam} pending={pending} onOpen={() => void open()} />
      </div>
    </div>
  );
};

const RoundStatus: React.FC<{
  live: LiveAuctionState;
  state: RandomiserRoundState | null;
  myTeam: Team;
  mode: CaptainRoundMode;
  turnTeam: Team | null;
  maxSquad: number;
  className?: string;
}> = ({ live, state, myTeam, mode, turnTeam, maxSquad, className = '' }) => {
  const members = memberCount(myTeam);
  let title: React.ReactNode;
  let sub: string;
  switch (mode.kind) {
    case 'my_turn':
      title = 'Your turn';
      sub = `Open your pack: one random player joins ${myTeam.name}, free.`;
      break;
    case 'waiting':
      title = (
        <>
          {turnTeam?.name ?? 'Next team'} <span className="text-muted">is opening a pack…</span>
        </>
      );
      sub = queueLine(mode.ahead);
      break;
    case 'complete':
      title = 'Your squad is complete';
      sub = `${members}/${maxSquad} players. Watch the other teams open their packs.`;
      break;
    case 'not_in_round':
      title = 'Not in this round';
      sub = 'Your squad was full when the round started.';
      break;
    default:
      title = 'All packs opened';
      sub = 'Waiting for the auctioneer.';
  }
  return (
    <section className={`tf-panel flex min-h-0 min-w-0 flex-col justify-between gap-2 overflow-hidden px-4 py-3 ${className}`} aria-live="polite">
      <div className="flex items-center justify-between gap-2 font-mono text-[11px] uppercase tracking-widest text-muted">
        <span className="truncate">Randomiser round{state ? ` · Lap ${state.round}` : ''}</span>
        <span className="shrink-0 tabular-nums">
          {state?.picks.length ?? 0} pack{state?.picks.length === 1 ? '' : 's'} · {live.unsold.length} left
        </span>
      </div>
      <div className="min-w-0">
        <p className="font-display text-[clamp(22px,3.6vh,40px)] font-bold leading-[1.02] [overflow-wrap:anywhere]">{title}</p>
        <p className={`mt-1 text-sm ${mode.kind === 'waiting' && mode.ahead === 1 ? 'font-bold text-ink' : 'text-muted'}`}>{sub}</p>
      </div>
      {state && <TurnOrder live={live} state={state} myTeamId={myTeam.id} maxSquad={maxSquad} />}
    </section>
  );
};

/** Crests in turn order: the team on turn is lifted, full teams fade, yours is marked. */
const TurnOrder: React.FC<{ live: LiveAuctionState; state: RandomiserRoundState; myTeamId: string; maxSquad: number }> = ({ live, state, myTeamId, maxSquad }) => (
  <ol className="flex min-w-0 flex-wrap items-end gap-1.5" aria-label="Turn order">
    {state.order.map((id, i) => {
      const team = live.teamsById[id];
      const now = !state.done && i === state.turn;
      const full = openSlotsOf(team, maxSquad) === 0;
      const mine = id === myTeamId;
      return (
        <li
          key={id}
          className={`flex flex-col items-center gap-0.5 ${full && !now ? 'opacity-35' : ''}`}
          aria-current={now ? 'step' : undefined}
          title={`${team?.name ?? 'Team'}${full ? ' (full)' : ''}`}
        >
          <span className={`rounded-[4px] p-[2px] ${now ? 'outline-2 outline-accent' : ''}`}>
            <TeamCrest team={team} size={now ? 30 : 24} />
          </span>
          {mine ? (
            <span className="font-mono text-[9px] font-bold uppercase leading-none text-ink">You</span>
          ) : (
            <span aria-hidden className="h-[9px]" />
          )}
        </li>
      );
    })}
  </ol>
);

const PicksList: React.FC<{
  live: LiveAuctionState;
  picks: RandomiserPick[];
  myTeamId: string;
  lookup: (id: string) => Player | undefined;
  className?: string;
}> = ({ live, picks, myTeamId, lookup, className = '' }) => {
  const rows = picks.slice(-4).reverse();
  return (
    <section className={`tf-panel flex min-h-0 min-w-0 flex-col overflow-hidden px-3 py-2 ${className}`} aria-label="Packs opened">
      <p className="pb-1 font-mono text-[11px] uppercase tracking-widest text-muted">Packs opened</p>
      {rows.length === 0 ? (
        <p className="flex flex-1 items-center font-mono text-xs text-muted">No packs opened yet</p>
      ) : (
        <ol className="flex min-h-0 flex-1 flex-col overflow-hidden">
          {rows.map((p, i) => {
            const player = lookup(p.player_id);
            const team = live.teamsById[p.team_id];
            const mine = p.team_id === myTeamId;
            return (
              <li key={p.seq} className={`flex h-8 shrink-0 items-center gap-2 border-line text-xs ${i > 0 ? 'border-t' : ''} ${i === 0 ? '' : 'opacity-75'}`}>
                <span className="w-5 shrink-0 font-mono text-[10px] tabular-nums text-muted">{p.seq}</span>
                <span className="min-w-0 flex-1 truncate font-semibold">{player?.full_name ?? 'Player'}</span>
                <span className="font-mono text-muted">→</span>
                <TeamCrest team={team} size={18} />
                <span className={`max-w-[38%] truncate font-display font-bold ${mine ? 'text-ink' : 'text-muted'}`}>{mine ? 'You' : team?.name ?? 'Team'}</span>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
};

const OpenPackButton: React.FC<{ mode: CaptainRoundMode; turnTeam: Team | null; pending: boolean; onOpen: () => void }> = ({ mode, turnTeam, pending, onOpen }) => {
  const foot = mode.kind === 'waiting' && mode.ahead > 1 ? queueLine(mode.ahead) : null;
  const [pressed, setPressed] = useState(false);
  const armed = mode.kind === 'my_turn';
  const inverted = armed && (pressed || pending);

  let top: string;
  let main: React.ReactNode;
  switch (mode.kind) {
    case 'my_turn':
      top = pending ? 'Opening…' : 'Your turn';
      main = 'OPEN PACK';
      break;
    case 'waiting':
      top = `${turnTeam?.name ?? 'Next team'} is opening…`;
      main = mode.ahead === 1 ? "YOU'RE NEXT" : 'WAIT';
      break;
    case 'complete':
      top = 'Randomiser';
      main = (
        <span className="inline-flex items-center gap-2">
          <Check className="h-[0.8em] w-[0.8em]" strokeWidth={3} />
          SQUAD COMPLETE
        </span>
      );
      break;
    case 'not_in_round':
      top = 'Randomiser';
      main = 'NOT IN ROUND';
      break;
    default:
      top = 'Randomiser';
      main = 'ROUND OVER';
  }

  return (
    <button
      type="button"
      disabled={!armed || pending}
      onClick={onOpen}
      onPointerDown={() => {
        if (!armed || pending) return;
        setPressed(true);
        haptic('bid');
      }}
      onPointerUp={() => setPressed(false)}
      onPointerLeave={() => setPressed(false)}
      onPointerCancel={() => setPressed(false)}
      aria-label={armed ? 'Open pack' : typeof main === 'string' ? main : top}
      aria-busy={pending || undefined}
      data-testid="open-pack"
      className={`relative isolate flex h-full w-full min-h-0 select-none flex-col items-center justify-center gap-2 overflow-hidden rounded-card border-2 font-display uppercase transition-transform duration-[40ms] touch-manipulation
        ${armed ? 'cursor-pointer active:scale-[0.97]' : 'cursor-not-allowed'}
        ${armed ? (inverted ? 'scale-[0.97] border-accent bg-accent-ink text-accent' : 'border-accent bg-accent text-accent-ink') : 'border-line bg-surface text-muted'}`}
    >
      {armed && !inverted && (
        <span
          aria-hidden
          className="pointer-events-none absolute inset-y-0 -left-1/2 -z-10 w-1/2 -skew-x-12 bg-white/25 motion-safe:animate-[tf-pack-shine_2.4s_ease-in-out_infinite]"
        />
      )}
      <span className="max-w-[92%] truncate font-mono text-xs font-bold tracking-[0.25em] opacity-80">{top}</span>
      {armed && (
        <Package className={`h-[clamp(36px,7vh,72px)] w-[clamp(36px,7vh,72px)] ${pending ? 'motion-safe:animate-bounce' : ''}`} strokeWidth={1.75} aria-hidden />
      )}
      <span className={`whitespace-nowrap font-bold leading-[0.9] ${armed ? 'text-[clamp(32px,min(8vh,14vw),104px)]' : 'text-[clamp(22px,min(4.4vh,9vw),56px)]'}`}>{main}</span>
      {foot && <span className="font-mono text-xs normal-case tracking-normal">{foot}</span>}
      <style>{`@keyframes tf-pack-shine { 0% { transform: translateX(0) skewX(-12deg) } 60%, 100% { transform: translateX(400%) skewX(-12deg) } }`}</style>
    </button>
  );
};

/* ======================================================================================== */
/* NEW PICKS: my pack opens; other teams get the sold-to style card                          */
/* ======================================================================================== */

/** Safety net if the pack animation never reports done. */
const PACK_MAX_MS = 14_000;
const CARD_MS = 3_200;

export const RoundsPickOverlay: React.FC<{
  live: LiveAuctionState;
  item: PickShow | null;
  myTeamId: string;
  lookup: (id: string) => Player | undefined;
  pack: SfxPack;
  sound: boolean;
  reducedMotion: boolean;
  onDone: (item: PickShow) => void;
}> = ({ live, item, myTeamId, lookup, pack, sound, reducedMotion, onDone: done }) => {
  const { PackOpening } = useRoundsVisuals();
  const onDone = useCallback(() => {
    if (item) done(item);
  }, [item, done]);
  const player = item ? lookup(item.pick.player_id) : undefined;
  const team = item ? live.teamsById[item.pick.team_id] : undefined;
  const mine = item?.pick.team_id === myTeamId;
  const ready = Boolean(item && player && team);
  const key = item ? `${item.round}:${item.pick.seq}` : null;

  // Done after the card time (other teams), the safety time (mine), or if the player never resolves.
  useEffect(() => {
    if (!key) return;
    const ms = !ready ? 6000 : mine ? PACK_MAX_MS : CARD_MS;
    const t = window.setTimeout(onDone, ms);
    return () => window.clearTimeout(t);
  }, [key, ready, mine, onDone]);

  // Other team's pick: the sold cue + a light buzz (PackOpening plays its own for mine).
  useEffect(() => {
    if (!key || !ready || mine) return;
    haptic('sold');
    playSfx(pack, 'sold', { price: 0 });
  }, [key, ready, mine, pack]);

  // No z-index here: PackOpening is a fixed full-screen show (z 90 over the app chrome) and must
  // not be trapped in a stacking context; the card paints over the view by DOM order.
  return (
    <div className="pointer-events-none absolute inset-0" data-rounds-overlay="">
      {item && player && team && mine && (
        <div className="pointer-events-auto">
          <PackOpening
            key={key}
            pick={item.pick}
            player={player}
            team={team}
            variant="phone"
            label={`Pack ${item.pick.seq}`}
            reducedMotion={reducedMotion}
            sound={sound}
            onDone={onDone}
          />
        </div>
      )}
      <AnimatePresence>
        {item && player && team && !mine && (
          <PickCard key={key} player={player} team={team} seq={item.pick.seq} reducedMotion={reducedMotion} onDone={onDone} />
        )}
      </AnimatePresence>
    </div>
  );
};

/** "{player} → {team}" card in the style of the compact sold overlay, tagged Randomiser. */
const PickCard: React.FC<{ player: Player; team: Team; seq: number; reducedMotion: boolean; onDone: () => void }> = ({ player, team, seq, reducedMotion, onDone }) => {
  const paint = useTeamPaint(team);
  return (
    <motion.div
      className="pointer-events-auto absolute inset-0 flex items-center justify-center bg-bg/70 p-4"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1, transition: { duration: 0.18 } }}
      exit={{ opacity: 0, transition: { duration: 0.18 } }}
      onClick={onDone}
      role="button"
      aria-label="Dismiss"
      data-overlay="pack-other"
    >
      <motion.div
        className="tf-panel w-full max-w-sm overflow-hidden"
        initial={reducedMotion ? false : { scale: 0.86, y: 24 }}
        animate={{ scale: 1, y: 0, transition: { type: 'spring', stiffness: 520, damping: 30 } }}
        aria-live="assertive"
      >
        <div className="flex items-center justify-between px-3 pt-3 font-mono text-[11px] uppercase tracking-widest text-muted">
          <span className="tf-tag" data-tone="ink">
            Randomiser
          </span>
          <span className="tabular-nums">Pack {seq}</span>
        </div>
        <div className="flex items-center gap-3 p-3">
          <PlayerPhoto player={player} className="aspect-[4/5] w-24 shrink-0 rounded-card-sm text-xl" />
          <div className="min-w-0 flex-1">
            <p className="font-mono text-[10px] uppercase tracking-widest text-muted">{player.position}</p>
            <p className="font-display text-[26px] font-bold uppercase leading-[0.95] [overflow-wrap:anywhere]">{player.full_name}</p>
          </div>
        </div>
        <div className="flex items-center gap-2 px-3 py-2.5" style={{ background: paint?.fill, color: paint?.ink }}>
          <span className="font-display text-xl font-bold">→</span>
          <TeamCrest team={team} size={26} />
          <span className="min-w-0 flex-1 truncate font-display text-lg font-bold uppercase">{team.name}</span>
          <span className="font-mono text-[11px] font-bold uppercase tracking-widest opacity-80">Free</span>
        </div>
      </motion.div>
    </motion.div>
  );
};

/* ======================================================================================== */
/* SQUAD REVEAL + FINAL SQUAD                                                                */
/* ======================================================================================== */

export const CaptainSquadRevealView: React.FC<{
  live: LiveAuctionState;
  state: SquadRevealState;
  myTeam: Team;
  lookup: (id: string) => Player | undefined;
  reducedMotion: boolean;
  sound: boolean;
}> = ({ live, state, myTeam, lookup, reducedMotion, sound }) => {
  const { SquadReveal } = useRoundsVisuals();
  const teamId = revealTeamId(state);
  const team = teamId ? live.teamsById[teamId] : null;
  const members = useMemo(() => markCaptain(withPlayers(team?.members, lookup), team), [team, lookup]);
  return (
    <div
      className="relative h-full max-h-[calc(100dvh-var(--tf-topbar-h,56px))] min-h-0 w-full overflow-hidden"
      data-screen="captain-console"
      data-phase="squad_reveal"
    >
      {team ? (
        <SquadReveal
          key={revealStepKey(state)}
          team={team}
          members={members}
          variant="phone"
          playersOnField={live.settings?.players_on_field ?? 7}
          label={revealLabel(state)}
          mine={team.id === myTeam.id}
          startedAt={stepAtMs(state)}
          reducedMotion={reducedMotion}
          sound={sound}
        />
      ) : (
        <div className="flex h-full items-center justify-center font-mono text-xs uppercase tracking-widest text-muted">Squad reveal</div>
      )}
    </div>
  );
};

export const CaptainFinalSquad: React.FC<{
  live: LiveAuctionState;
  myTeam: Team;
  maxSquad: number;
  strip: React.ReactNode;
  lookup: (id: string) => Player | undefined;
}> = ({ live, myTeam, maxSquad, strip, lookup }) => {
  const members = useMemo(() => sortSquad(markCaptain(withPlayers(myTeam.members, lookup), myTeam)), [myTeam, lookup]);
  const randomIds = useMemo(() => new Set(live.randomised.map(ap => ap.player_id)), [live.randomised]);
  // WhatsApp buttons: the live snapshot carries no phones, so they come from the players list (own squad only).
  const squadIds = useMemo(() => members.map(m => m.player_id), [members]);
  const phones = useSquadPhones(myTeam.tournament_id, squadIds);
  const spent = members.reduce((s, m) => s + (m.assignment_type === 'auction_acquired' ? m.acquisition_price : 0), 0);
  // Row -> player details. Randomiser picks and sale times come from the live snapshot.
  const entries = useMemo(() => {
    const soldAt = new Map(live.auctionPlayers.map(ap => [ap.player_id, ap.auctioned_at]));
    return toEntries(members, m => ({ randomised: randomIds.has(m.player_id), auctionedAt: soldAt.get(m.player_id) ?? null }));
  }, [members, randomIds, live.auctionPlayers]);
  const details = usePlayerDetails(entries);
  const entryIndex = useMemo(() => new Map(entries.map((e, i) => [e.member.id, i])), [entries]);
  return (
    <div
      className="relative isolate grid h-full max-h-[calc(100dvh-var(--tf-topbar-h,56px))] min-h-0 w-full min-w-0 grid-cols-[minmax(0,1fr)] grid-rows-[auto_minmax(0,1fr)] gap-2 overflow-hidden p-2 font-body text-ink sm:p-3 lg:p-4"
      data-screen="captain-console"
      data-phase="done"
    >
      {strip}
      <section className="tf-panel flex min-h-0 min-w-0 flex-col overflow-hidden" aria-label="Final squad">
        <header className="tf-panel-head">
          <span>Final squad</span>
          <span className="font-mono tabular-nums">
            {members.length}/{maxSquad} · {spent} tkn spent
          </span>
        </header>
        <ol className="grid min-h-0 flex-1 auto-rows-min content-start overflow-y-auto lg:grid-cols-2">
          {members.map(m => {
            const i = entryIndex.get(m.id);
            const row = (
              <>
                <PlayerPhoto player={m.player} className="h-11 w-9 shrink-0 rounded-[3px] text-[10px]" />
                <div className="min-w-0 flex-1 leading-tight">
                  <p className="truncate font-display text-[15px] font-bold">{m.player?.full_name ?? 'Player'}</p>
                  <p className="font-mono text-[10.5px] text-muted">{m.player?.position ?? ''}</p>
                </div>
                <span className="shrink-0 font-mono text-[11px] tabular-nums text-muted">{acquisitionLabel(m, randomIds)}</span>
              </>
            );
            return (
              <li key={m.id} className="flex items-center gap-2 border-b border-line pr-3">
                {i === undefined ? (
                  <div className="flex min-w-0 flex-1 items-center gap-3 py-1.5 pl-3">{row}</div>
                ) : (
                  <button
                    type="button"
                    {...details.trigger(i)}
                    aria-label={`${m.player?.full_name ?? 'Player'}: details`}
                    data-testid="final-squad-player"
                    className="flex min-w-0 flex-1 items-center gap-3 py-1.5 pl-3 text-left outline-none transition-colors hover:bg-surface-2 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
                  >
                    {row}
                  </button>
                )}
                <WhatsAppButton phone={phones[m.player_id]} name={m.player?.full_name ?? 'player'} />
              </li>
            );
          })}
          {members.length === 0 && <li className="px-3 py-4 font-mono text-xs text-muted">No players yet</li>}
        </ol>
      </section>
      <PlayerDetailsDialog
        entries={entries}
        index={details.index}
        onIndexChange={details.setIndex}
        onClose={details.close}
        team={myTeam}
        phones={phones}
        ownSquad
      />
    </div>
  );
};
