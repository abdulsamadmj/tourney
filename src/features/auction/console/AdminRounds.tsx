import React, { useEffect, useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, Dices, Package, Shuffle, Sparkles, Trash2, UserPlus } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import type { AuctionPhase, Player, RandomiserRoundState, SquadRevealState, Team } from '@/types/database.types';
import { memberCount, walletLeft, type LiveAuctionState } from '../live';
import { ConsoleButton, HoldButton, useHold } from './HoldButton';
import { TeamCrest } from './TeamCrest';
import { clock, tkn } from './format';
import { currentTurnTeam } from '../rounds/contract';
import { moveItem, openSlotsOf, revealLabel, revealTeamId, teamsWithOpenSlots } from './rounds';

/**
 * Admin console controls for the randomiser round and the squad reveal
 * (docs/design/ROUNDS_AND_REVEAL.md). The panel takes the In ring column's place outside the
 * live auction (the ring controls do not apply there).
 */

export interface RoundsActions {
  openFor: (teamId: string) => void;
  skip: () => void;
  endRound: () => void;
  revealGoto: (index: number) => void;
  endReveal: () => void;
  /** Open the squad reveal start dialog. */
  startReveal: () => void;
}

export const RoundsPanel: React.FC<{
  live: LiveAuctionState;
  phase: AuctionPhase;
  randomiser: RandomiserRoundState | null;
  reveal: SquadRevealState | null;
  maxSquad: number;
  busy: boolean;
  lookup: (id: string) => Player | undefined;
  actions: RoundsActions;
}> = ({ live, phase, randomiser, reveal, maxSquad, busy, lookup, actions }) => {
  if (phase === 'randomiser') return <RandomiserPanel live={live} state={randomiser} maxSquad={maxSquad} busy={busy} lookup={lookup} actions={actions} />;
  if (phase === 'squad_reveal' && reveal) return <RevealPanel live={live} state={reveal} busy={busy} actions={actions} />;
  return <DonePanel live={live} maxSquad={maxSquad} busy={busy} actions={actions} />;
};

const PanelShell: React.FC<{ title: string; aside?: React.ReactNode; children: React.ReactNode; testId: string }> = ({ title, aside, children, testId }) => (
  <section className="tf-panel flex min-h-0 min-w-0 flex-col overflow-hidden" aria-label={title} data-testid={testId}>
    <header className="tf-panel-head">
      <span>{title}</span>
      <span className="flex items-center gap-3">{aside}</span>
    </header>
    <div className="flex min-h-0 flex-1 flex-col gap-3 p-4">{children}</div>
  </section>
);

const Label: React.FC<{ children: React.ReactNode; className?: string }> = ({ children, className = '' }) => (
  <p className={`font-mono text-[10px] uppercase tracking-widest text-muted ${className}`}>{children}</p>
);

/* ---- randomiser round ------------------------------------------------------------------- */

const RandomiserPanel: React.FC<{
  live: LiveAuctionState;
  state: RandomiserRoundState | null;
  maxSquad: number;
  busy: boolean;
  lookup: (id: string) => Player | undefined;
  actions: RoundsActions;
}> = ({ live, state, maxSquad, busy, lookup, actions }) => {
  const turnId = currentTurnTeam(state);
  const turnTeam = turnId ? live.teamsById[turnId] ?? null : null;
  const done = !state || state.done;
  const endHold = useHold(actions.endRound, busy);
  const picks = state?.picks ?? [];
  const open = turnTeam ? openSlotsOf(turnTeam, maxSquad) : 0;

  return (
    <PanelShell
      title="Randomiser round"
      testId="rounds-panel"
      aside={
        <>
          {done ? <span className="tf-tag" data-tone="good">Done</span> : <span className="tf-live">Lap {state?.round ?? 1}</span>}
          <span className="font-mono tabular-nums">
            {picks.length} pack{picks.length === 1 ? '' : 's'} · {live.unsold.length} unsold
          </span>
        </>
      }
    >
      {/* Whose turn */}
      <div className="flex min-h-24 min-w-0 items-center gap-4">
        {done ? (
          <div className="min-w-0">
            <Label>Round complete</Label>
            <p className="mt-1 font-display text-[clamp(22px,4vh,40px)] font-bold leading-tight">
              {live.unsold.length ? 'Every squad is full' : 'No unsold players left'}
            </p>
            <p className="mt-1 text-sm text-muted">End the round to go back to the auction, then start the squad reveal.</p>
          </div>
        ) : (
          <>
            <TeamCrest team={turnTeam} size={64} />
            <div className="min-w-0 flex-1">
              <Label>On turn</Label>
              <p className="mt-1 truncate font-display text-[clamp(24px,4.4vh,44px)] font-bold uppercase leading-[0.95]" data-testid="round-turn-team">
                {turnTeam?.name ?? 'Team'}
              </p>
              <p className="mt-1 font-mono text-[11px] text-muted tabular-nums">
                {memberCount(turnTeam)}/{maxSquad} players · {open} open · waiting for their captain to open a pack
              </p>
            </div>
          </>
        )}
      </div>

      {/* Controls */}
      <div className="grid shrink-0 auto-rows-[4.25rem] grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)_minmax(0,1fr)] gap-2">
        <ConsoleButton
          tone={done ? 'quiet' : 'accent'}
          label={
            <span className="inline-flex items-center gap-2">
              <Package className="h-5 w-5 shrink-0" />
              Open pack
            </span>
          }
          sub={`for ${turnTeam?.name ?? 'the team'}`}
          title={turnTeam ? `Open the pack for ${turnTeam.name}, on behalf of their captain` : undefined}
          disabled={done || busy || !turnId}
          onClick={() => turnId && actions.openFor(turnId)}
          className="h-full"
          labelClass="text-[clamp(12px,1.05vw,15px)] leading-none"
          data-testid="round-open-for"
        />
        <ConsoleButton
          tone="quiet"
          label="Skip turn"
          sub="captain away"
          disabled={done || busy}
          onClick={actions.skip}
          className="h-full"
          labelClass="text-[clamp(12px,1.05vw,15px)] leading-none"
          data-testid="round-skip"
        />
        <HoldButton
          hold={endHold}
          tone={done ? 'accent' : 'quiet'}
          label="End round"
          sub="hold"
          disabled={busy}
          className="h-full"
          labelClass={`text-[clamp(12px,1.05vw,15px)] leading-none ${done ? '' : 'text-bad'}`}
          data-testid="round-end"
        />
      </div>

      {/* Turn order */}
      {state && (
        <div className="shrink-0">
          <Label className="pb-1.5">Turn order</Label>
          <ol className="flex flex-wrap gap-1.5" aria-label="Turn order">
            {state.order.map((id, i) => {
              const t = live.teamsById[id];
              const now = !state.done && i === state.turn;
              const slots = openSlotsOf(t, maxSquad);
              return (
                <li
                  key={id}
                  className={`flex items-center gap-1.5 rounded-[4px] border px-1.5 py-1 text-[11.5px] ${
                    now ? 'border-accent bg-surface-2 font-bold' : 'border-line'
                  } ${slots === 0 && !now ? 'opacity-40' : ''}`}
                  aria-current={now ? 'step' : undefined}
                >
                  <TeamCrest team={t} size={18} />
                  <span className="max-w-[8rem] truncate">{t?.name ?? 'Team'}</span>
                  <span className="font-mono text-[10px] text-muted tabular-nums">{slots ? `+${slots}` : 'full'}</span>
                </li>
              );
            })}
          </ol>
        </div>
      )}

      {/* Picks */}
      <div className="flex min-h-0 flex-1 flex-col border-t border-line pt-2">
        <Label className="pb-1">Packs opened</Label>
        <ol className="min-h-0 flex-1 overflow-y-auto overscroll-contain" aria-label="Packs opened" data-testid="round-picks">
          {picks
            .slice()
            .reverse()
            .map(p => {
              const t = live.teamsById[p.team_id];
              return (
                <li key={p.seq} className="flex items-center gap-2 border-b border-line py-1 text-[12.5px] last:border-b-0">
                  <span className="w-6 shrink-0 font-mono text-[10.5px] tabular-nums text-muted">#{p.seq}</span>
                  <span className="min-w-0 flex-1 truncate font-semibold">{lookup(p.player_id)?.full_name ?? 'Player'}</span>
                  <span className="text-muted">→</span>
                  <TeamCrest team={t} size={18} />
                  <span className="w-[8.5rem] truncate">{t?.name ?? 'Team'}</span>
                  <span className="w-14 shrink-0 text-right font-mono text-[10px] text-muted">{p.by === 'admin' ? 'by admin' : 'captain'}</span>
                  <span className="w-14 shrink-0 text-right font-mono text-[10px] tabular-nums text-muted">{clock(p.at)}</span>
                </li>
              );
            })}
          {picks.length === 0 && <li className="py-1 font-mono text-xs text-muted">No packs opened yet</li>}
        </ol>
      </div>
    </PanelShell>
  );
};

/* ---- squad reveal ---------------------------------------------------------------------- */

const RevealPanel: React.FC<{ live: LiveAuctionState; state: SquadRevealState; busy: boolean; actions: RoundsActions }> = ({ live, state, busy, actions }) => {
  const teamId = revealTeamId(state);
  const team = teamId ? live.teamsById[teamId] ?? null : null;
  const last = state.index >= state.order.length - 1;
  const endHold = useHold(actions.endReveal, busy);
  return (
    <PanelShell
      title="Squad reveal"
      testId="rounds-panel"
      aside={
        <>
          <span className="tf-live">On screen</span>
          <span className="font-mono tabular-nums">{revealLabel(state)}</span>
        </>
      }
    >
      <div className="flex min-h-24 min-w-0 items-center gap-4">
        <TeamCrest team={team} size={64} />
        <div className="min-w-0 flex-1">
          <Label>On the big screen · {revealLabel(state)}</Label>
          <p className="mt-1 truncate font-display text-[clamp(24px,4.4vh,44px)] font-bold uppercase leading-[0.95]" data-testid="reveal-team">
            {team?.name ?? 'Team'}
          </p>
          <p className="mt-1 font-mono text-[11px] text-muted tabular-nums">
            {memberCount(team)} players · started {clock(state.step_at)}
          </p>
        </div>
      </div>

      <div className="grid shrink-0 auto-rows-[4.25rem] grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.35fr)_minmax(0,1fr)] gap-2">
        <ConsoleButton
          label="Previous"
          sub="key ←"
          disabled={busy || state.index <= 0}
          onClick={() => actions.revealGoto(state.index - 1)}
          className="h-full"
          labelClass="text-[clamp(12px,1.05vw,15px)] leading-none"
          data-testid="reveal-prev"
        />
        <ConsoleButton
          label="Replay"
          sub="key R"
          disabled={busy}
          onClick={() => actions.revealGoto(state.index)}
          className="h-full"
          labelClass="text-[clamp(12px,1.05vw,15px)] leading-none"
          data-testid="reveal-replay"
        />
        <ConsoleButton
          tone={last ? 'quiet' : 'accent'}
          label="Next"
          sub={last ? 'last team' : `→ ${live.teamsById[state.order[state.index + 1]]?.name ?? 'next team'}`}
          disabled={busy || last}
          onClick={() => actions.revealGoto(state.index + 1)}
          className="h-full"
          labelClass="text-[clamp(12px,1.05vw,15px)] leading-none"
          data-testid="reveal-next"
        />
        <HoldButton
          hold={endHold}
          tone={last ? 'accent' : 'quiet'}
          label="End"
          sub="hold"
          disabled={busy}
          className="h-full"
          labelClass={`text-[clamp(12px,1.05vw,15px)] leading-none ${last ? '' : 'text-bad'}`}
          data-testid="reveal-end"
        />
      </div>

      <div className="flex min-h-0 flex-1 flex-col border-t border-line pt-2">
        <Label className="pb-1">Reveal order · click a team to jump</Label>
        <ol className="grid min-h-0 flex-1 auto-rows-min grid-cols-2 content-start gap-x-3 overflow-y-auto" aria-label="Reveal order">
          {state.order.map((id, i) => {
            const t = live.teamsById[id];
            const now = i === state.index;
            return (
              <li key={id}>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => actions.revealGoto(i)}
                  aria-current={now ? 'step' : undefined}
                  className={`flex w-full min-w-0 items-center gap-2 border-b border-line px-1 py-1.5 text-left text-[12.5px] hover:bg-surface-2 ${
                    now ? 'bg-surface-2 font-bold' : i < state.index ? 'text-muted' : ''
                  }`}
                >
                  <span className="w-5 shrink-0 font-mono text-[10.5px] tabular-nums text-muted">{i + 1}</span>
                  <TeamCrest team={t} size={18} />
                  <span className="min-w-0 flex-1 truncate">{t?.name ?? 'Team'}</span>
                  {now ? <span className="tf-tag" data-tone="accent">Live</span> : i < state.index ? <span className="font-mono text-[10px]">shown</span> : null}
                </button>
              </li>
            );
          })}
        </ol>
      </div>
    </PanelShell>
  );
};

/* ---- done ----------------------------------------------------------------------------- */

const DonePanel: React.FC<{ live: LiveAuctionState; maxSquad: number; busy: boolean; actions: RoundsActions }> = ({ live, maxSquad, busy, actions }) => (
  <PanelShell title="Squads revealed" testId="rounds-panel" aside={<span className="tf-tag" data-tone="good">Done</span>}>
    <div className="min-w-0">
      <Label>Auction over</Label>
      <p className="mt-1 font-display text-[clamp(22px,4vh,40px)] font-bold leading-tight">The big screen shows every squad.</p>
      <p className="mt-1 text-sm text-muted">Captains see their final squad on their phone.</p>
    </div>
    <ConsoleButton
      tone="quiet"
      label={
        <span className="inline-flex items-center gap-2">
          <Sparkles className="h-4 w-4" /> Replay the squad reveal
        </span>
      }
      sub="start again from the first team"
      disabled={busy}
      onClick={actions.startReveal}
      className="!h-14 shrink-0"
      labelClass="text-[clamp(12px,1.05vw,15px)] leading-none"
      data-testid="reveal-restart"
    />
    <ConsoleButton
      tone="quiet"
      label="Back to the live auction"
      sub="reopen bidding (e.g. a late player)"
      disabled={busy}
      onClick={actions.endRound}
      className="!h-11 shrink-0"
      labelClass="text-[clamp(11px,0.95vw,13px)] leading-none"
      data-testid="back-to-auction"
    />
    <ol className="min-h-0 flex-1 overflow-y-auto border-t border-line pt-1" aria-label="Squads">
      {live.teams.map(t => (
        <li key={t.id} className="flex items-center gap-2 border-b border-line py-1.5 text-[12.5px] last:border-b-0">
          <TeamCrest team={t} size={20} />
          <span className="min-w-0 flex-1 truncate font-semibold">{t.name}</span>
          <span className="font-mono tabular-nums text-muted">
            {memberCount(t)}/{maxSquad}
          </span>
        </li>
      ))}
    </ol>
  </PanelShell>
);

/* ---- the bar under the ring (phase auction) -------------------------------------------- */

export const RoundsBar: React.FC<{
  unsold: number;
  roundBlocker: string | null;
  revealBlocker: string | null;
  busy: boolean;
  onRound: () => void;
  onReveal: () => void;
}> = ({ unsold, roundBlocker, revealBlocker, busy, onRound, onReveal }) => (
  <div className="flex shrink-0 items-center gap-2 border-t border-line pt-3" role="group" aria-label="After the auction">
    <span className="shrink-0 font-mono text-[10px] uppercase tracking-widest text-muted">After the auction</span>
    <button
      type="button"
      className="tf-btn tf-btn-sm ml-auto inline-flex items-center gap-1.5 !h-8 text-[11px]"
      disabled={busy || roundBlocker != null}
      title={roundBlocker ?? 'Unsold players go to teams with open slots: captains open a pack each, in turn'}
      onClick={onRound}
      data-testid="start-round"
    >
      <Dices className="h-3.5 w-3.5" />
      Randomiser round{unsold ? ` · ${unsold}` : ''}
    </button>
    <button
      type="button"
      className="tf-btn tf-btn-sm inline-flex items-center gap-1.5 !h-8 text-[11px]"
      disabled={busy || revealBlocker != null}
      title={revealBlocker ?? 'Reveal each squad on the big screen and the captains’ phones'}
      onClick={onReveal}
      data-testid="start-reveal"
    >
      <Sparkles className="h-3.5 w-3.5" />
      Squad reveal
    </button>
  </div>
);

/* ---- dialogs -------------------------------------------------------------------------- */

/** Confirm the randomiser round: unsold count and the teams with open slots (their turn order). */
export const StartRoundDialog: React.FC<{ open: boolean; live: LiveAuctionState; maxSquad: number; busy: boolean; onCancel: () => void; onConfirm: () => void }> = ({
  open,
  live,
  maxSquad,
  busy,
  onCancel,
  onConfirm,
}) => {
  const teams = teamsWithOpenSlots(live.teams, maxSquad).sort((a, b) => memberCount(a) - memberCount(b));
  const slots = teams.reduce((n, t) => n + openSlotsOf(t, maxSquad), 0);
  const n = live.unsold.length;
  return (
    <Modal isOpen={open} onClose={onCancel} title="Randomiser round" maxWidth="md">
      <div className="space-y-3 text-sm">
        <p>
          <strong>{n} unsold player{n === 1 ? '' : 's'}</strong> go to the <strong>{teams.length} team{teams.length === 1 ? '' : 's'} with open slots</strong>, one
          pack at a time, free (no tokens). Each captain presses <strong>Open pack</strong> on their phone when it is their turn; the big screen plays the pack.
        </p>
        <ul className="max-h-64 overflow-y-auto rounded-card-sm border border-line" aria-label="Teams with open slots">
          {teams.map(t => (
            <li key={t.id} className="flex items-center gap-2 border-b border-line px-2.5 py-1.5 text-[13px] last:border-b-0">
              <TeamCrest team={t} size={20} />
              <span className="min-w-0 flex-1 truncate">{t.name}</span>
              <span className="font-mono text-xs text-muted tabular-nums">
                {memberCount(t)}/{maxSquad} · {openSlotsOf(t, maxSquad)} open
              </span>
            </li>
          ))}
        </ul>
        <p className="text-xs text-muted">
          Fewest players go first (ties drawn at random). {slots} open slot{slots === 1 ? '' : 's'} in all
          {n > slots ? `: ${n - slots} player${n - slots === 1 ? '' : 's'} will stay unsold.` : '.'} You can open a pack for a team, or skip it.
        </p>
        <div className="flex justify-end gap-2 pt-1">
          <Button variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
          <Button variant="primary" onClick={onConfirm} isLoading={busy} disabled={!n || !teams.length} data-testid="start-round-confirm">
            <Dices className="w-4 h-4" />
            Start round
          </Button>
        </div>
      </div>
    </Modal>
  );
};

/** Start the squad reveal: a fair random order (default) or the admin's own. */
export const StartRevealDialog: React.FC<{ open: boolean; teams: Team[]; busy: boolean; onCancel: () => void; onConfirm: (order?: string[]) => void }> = ({
  open,
  teams,
  busy,
  onCancel,
  onConfirm,
}) => {
  const [custom, setCustom] = useState(false);
  const [order, setOrder] = useState<string[]>([]);
  const byId = useMemo(() => Object.fromEntries(teams.map(t => [t.id, t])), [teams]);
  useEffect(() => {
    if (open) {
      setCustom(false);
      setOrder(teams.map(t => t.id));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  return (
    <Modal isOpen={open} onClose={onCancel} title="Squad reveal" maxWidth="md">
      <div className="space-y-3 text-sm">
        <p>Each team's squad flies onto the big screen and the captains' phones, one team at a time. You step through with Next.</p>
        <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Reveal order">
          {(
            [
              [false, 'Random order', 'fair draw', Shuffle],
              [true, 'Custom order', 'set it below', ArrowDown],
            ] as const
          ).map(([value, label, sub, Icon]) => (
            <button
              key={label}
              type="button"
              role="radio"
              aria-checked={custom === value}
              onClick={() => setCustom(value)}
              className={`tf-btn h-auto flex-col items-start gap-0.5 px-3 py-2 text-left ${custom === value ? 'outline-2 -outline-offset-2 outline-ink' : 'tf-btn-quiet'}`}
            >
              <span className="inline-flex items-center gap-1.5 text-[13px]">
                <Icon className="h-3.5 w-3.5" />
                {label}
              </span>
              <span className="font-mono text-[10.5px] normal-case tracking-normal text-muted">{sub}</span>
            </button>
          ))}
        </div>
        {custom && (
          <ol className="max-h-56 overflow-y-auto rounded-card-sm border border-line" aria-label="Custom order">
            {order.map((id, i) => (
              <li key={id} className="flex items-center gap-2 border-b border-line px-2.5 py-1 text-[13px] last:border-b-0">
                <span className="w-5 font-mono text-xs tabular-nums text-muted">{i + 1}</span>
                <TeamCrest team={byId[id]} size={20} />
                <span className="min-w-0 flex-1 truncate">{byId[id]?.name ?? 'Team'}</span>
                <button
                  type="button"
                  className="tf-btn tf-btn-quiet tf-btn-sm !h-7 !px-1.5"
                  disabled={i === 0}
                  onClick={() => setOrder(o => moveItem(o, i, i - 1))}
                  aria-label={`Move ${byId[id]?.name ?? 'team'} up`}
                >
                  <ArrowUp className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  className="tf-btn tf-btn-quiet tf-btn-sm !h-7 !px-1.5"
                  disabled={i === order.length - 1}
                  onClick={() => setOrder(o => moveItem(o, i, i + 1))}
                  aria-label={`Move ${byId[id]?.name ?? 'team'} down`}
                >
                  <ArrowDown className="h-3.5 w-3.5" />
                </button>
              </li>
            ))}
          </ol>
        )}
        <div className="flex justify-end gap-2 pt-1">
          <Button variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
          <Button variant="primary" onClick={() => onConfirm(custom ? order : undefined)} isLoading={busy} disabled={!teams.length} data-testid="start-reveal-confirm">
            <Sparkles className="w-4 h-4" />
            Start reveal
          </Button>
        </div>
      </div>
    </Modal>
  );
};

/** "Remove {name} from the auction? They stay registered." */
export const RemovePlayerDialog: React.FC<{ player: Player | null; busy: boolean; onCancel: () => void; onConfirm: () => void }> = ({ player, busy, onCancel, onConfirm }) => (
  <Modal isOpen={!!player} onClose={onCancel} title="Remove player" maxWidth="sm">
    <div className="space-y-4 text-sm">
      <p>
        Remove <strong>{player?.full_name ?? 'this player'}</strong> from the auction? They stay registered.
      </p>
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button variant="danger" onClick={onConfirm} isLoading={busy} data-testid="remove-player-confirm">
          <Trash2 className="w-4 h-4" />
          Remove
        </Button>
      </div>
    </div>
  </Modal>
);

/** Confirm "Undo sale": the player leaves the team, the price goes back to the purse, the player is unsold again. */
export const UndoSaleDialog: React.FC<{
  player: Player | null;
  teamName?: string;
  price: number;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}> = ({ player, teamName, price, busy, onCancel, onConfirm }) => (
  <Modal isOpen={!!player} onClose={onCancel} title="Undo sale" maxWidth="sm">
    <div className="space-y-4 text-sm">
      <p>
        Take <strong>{player?.full_name ?? 'this player'}</strong> off <strong>{teamName ?? 'the team'}</strong>?
      </p>
      <ul className="list-disc space-y-1 pl-5 text-muted">
        <li>{price > 0 ? `${price} TKN goes back to ${teamName ?? 'the team'}'s purse.` : 'They were placed free, so there is nothing to refund.'}</li>
        <li>The player becomes unsold: put them back in the auction, give them to the randomiser, or remove them.</li>
      </ul>
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button variant="danger" onClick={onConfirm} isLoading={busy} data-testid="undo-sale-confirm">
          Undo sale
        </Button>
      </div>
    </div>
  </Modal>
);

/* ---- assign to a team (no auction) ------------------------------------------------------ */

/** Text of the optional price field -> tokens (0 when empty), or null when it is not a whole number >= 0. */
export function parsePrice(text: string): number | null {
  const raw = text.trim();
  if (raw === '') return 0;
  if (!/^\d+$/.test(raw)) return null;
  const n = Number(raw);
  return Number.isSafeInteger(n) ? n : null;
}

const PriceField: React.FC<{ value: string; onChange: (v: string) => void; problem: string | null }> = ({ value, onChange, problem }) => (
  <label className="block">
    <span className="font-mono text-[10px] uppercase tracking-widest text-muted">Charge to purse (optional)</span>
    <input
      type="number"
      min="0"
      step="10"
      inputMode="numeric"
      value={value}
      onChange={e => onChange(e.target.value)}
      placeholder="0"
      className="tf-input mt-1 w-full font-mono tabular-nums"
      aria-invalid={problem ? true : undefined}
      data-testid="assign-price"
    />
    <span className={`mt-1 block text-xs ${problem ? 'text-bad' : 'text-muted'}`}>{problem ?? 'Free unless you enter a price. It comes off the team’s purse.'}</span>
  </label>
);

/** Why `team` cannot take one more player for `price` (null = it can). */
function teamBlocker(team: Team, maxSquad: number, price: number | null): string | null {
  if (memberCount(team) >= maxSquad) return `${team.name} is full (max ${maxSquad} players).`;
  if (price != null && price > walletLeft(team)) return `${team.name} has only ${tkn(walletLeft(team))} TKN left.`;
  return null;
}

/**
 * "Assign to team": put a pool or unsold player on a team directly, no auction. Pick a team (slots
 * used / max and purse left; full teams disabled), an optional price, then Assign.
 */
export const AssignPlayerDialog: React.FC<{
  player: Player | null;
  teams: Team[];
  maxSquad: number;
  busy: boolean;
  onCancel: () => void;
  onConfirm: (teamId: string, price: number) => void;
}> = ({ player, teams, maxSquad, busy, onCancel, onConfirm }) => {
  const [teamId, setTeamId] = useState('');
  const [priceText, setPriceText] = useState('');
  useEffect(() => {
    if (player) {
      setTeamId('');
      setPriceText('');
    }
  }, [player?.id]);
  const price = parsePrice(priceText);
  const team = teams.find(t => t.id === teamId) ?? null;
  const problem = price == null ? 'Enter a whole number of tokens, 0 or more.' : team ? teamBlocker(team, maxSquad, price) : null;
  return (
    <Modal isOpen={!!player} onClose={onCancel} title="Assign to team" maxWidth="md">
      <div className="space-y-3 text-sm">
        <p>
          Put <strong>{player?.full_name ?? 'this player'}</strong> on a team directly, without an auction. It takes the player out of the auction.
        </p>
        <ul className="max-h-64 overflow-y-auto rounded-card-sm border border-line" role="radiogroup" aria-label="Team">
          {teams.map(t => {
            const full = memberCount(t) >= maxSquad;
            const picked = t.id === teamId;
            return (
              <li key={t.id} className="border-b border-line last:border-b-0">
                <button
                  type="button"
                  role="radio"
                  aria-checked={picked}
                  disabled={full}
                  onClick={() => setTeamId(t.id)}
                  className={`flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-[13px] hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-40 ${
                    picked ? 'bg-surface-2 font-bold outline-2 -outline-offset-2 outline-ink' : ''
                  }`}
                  data-testid="assign-team-option"
                >
                  <TeamCrest team={t} size={20} />
                  <span className="min-w-0 flex-1 truncate">{t.name}</span>
                  <span className="font-mono text-xs text-muted tabular-nums">
                    {full ? 'full' : `${memberCount(t)}/${maxSquad}`} · {tkn(walletLeft(t))} TKN left
                  </span>
                </button>
              </li>
            );
          })}
          {teams.length === 0 && <li className="px-2.5 py-2 text-muted">No teams yet.</li>}
        </ul>
        <PriceField value={priceText} onChange={setPriceText} problem={problem} />
        <div className="flex justify-end gap-2 pt-1">
          <Button variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
          <Button
            variant="primary"
            onClick={() => team && price != null && onConfirm(team.id, price)}
            isLoading={busy}
            disabled={!team || price == null || problem != null}
            data-testid="assign-confirm"
          >
            <UserPlus className="w-4 h-4" />
            Assign
          </Button>
        </div>
      </div>
    </Modal>
  );
};

/** A player the admin can place on a team: from the pool or unsold, or registered with no team and not in the auction. */
export interface AssignCandidate {
  player: Player;
  /** Where they are now: 'pool', 'unsold', 'passed' or 'registered'. */
  from: string;
}

/** "Add player to <team>": search the free players, pick one, optional price, Assign. */
export const AddToTeamDialog: React.FC<{
  team: Team | null;
  candidates: AssignCandidate[];
  maxSquad: number;
  busy: boolean;
  onCancel: () => void;
  onConfirm: (playerId: string, price: number) => void;
}> = ({ team, candidates, maxSquad, busy, onCancel, onConfirm }) => {
  const [q, setQ] = useState('');
  const [playerId, setPlayerId] = useState('');
  const [priceText, setPriceText] = useState('');
  useEffect(() => {
    if (team) {
      setQ('');
      setPlayerId('');
      setPriceText('');
    }
  }, [team?.id]);
  const needle = q.trim().toLowerCase();
  const shown = candidates.filter(
    c => !needle || c.player.full_name.toLowerCase().includes(needle) || c.player.nickname?.toLowerCase().includes(needle) || c.player.position.toLowerCase() === needle,
  );
  const price = parsePrice(priceText);
  const blocker = team ? teamBlocker(team, maxSquad, price) : null;
  const problem = price == null ? 'Enter a whole number of tokens, 0 or more.' : blocker;
  const picked = candidates.find(c => c.player.id === playerId) ?? null;
  return (
    <Modal isOpen={!!team} onClose={onCancel} title={`Add player to ${team?.name ?? 'team'}`} maxWidth="md">
      <div className="space-y-3 text-sm">
        <p className="font-mono text-xs text-muted tabular-nums">
          {memberCount(team)}/{maxSquad} players · {tkn(walletLeft(team))} TKN left · the player leaves the auction
        </p>
        <input
          type="search"
          value={q}
          onChange={e => setQ(e.target.value)}
          placeholder="Search players"
          className="tf-input w-full !py-1.5 text-[13px]"
          aria-label="Search players"
          data-testid="add-to-team-search"
          autoFocus
        />
        <ul className="max-h-64 overflow-y-auto rounded-card-sm border border-line" role="radiogroup" aria-label="Player">
          {shown.map(c => {
            const on = c.player.id === playerId;
            return (
              <li key={c.player.id} className="border-b border-line last:border-b-0">
                <button
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => setPlayerId(c.player.id)}
                  className={`flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-[13px] hover:bg-surface-2 ${on ? 'bg-surface-2 font-bold outline-2 -outline-offset-2 outline-ink' : ''}`}
                  data-testid="add-to-team-option"
                >
                  <span className="min-w-0 flex-1 truncate">{c.player.full_name}</span>
                  <span className="font-mono text-[10.5px] text-muted">
                    {c.player.position} · {c.from}
                  </span>
                </button>
              </li>
            );
          })}
          {shown.length === 0 && <li className="px-2.5 py-2 text-muted">{candidates.length ? 'No player matches.' : 'No free players: everyone is on a team or in the ring.'}</li>}
        </ul>
        <PriceField value={priceText} onChange={setPriceText} problem={problem} />
        <div className="flex justify-end gap-2 pt-1">
          <Button variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
          <Button
            variant="primary"
            onClick={() => picked && price != null && onConfirm(picked.player.id, price)}
            isLoading={busy}
            disabled={!picked || price == null || problem != null}
            data-testid="add-to-team-confirm"
          >
            <UserPlus className="w-4 h-4" />
            Assign
          </Button>
        </div>
      </div>
    </Modal>
  );
};
