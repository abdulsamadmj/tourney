import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { ChevronLeft, ChevronRight, Phone, X } from 'lucide-react';
import type { Player, Team, TeamMember } from '@/types/database.types';
import { POSITION_LABELS, PositionBadge } from '@/components/ui/Badge';
import { WhatsAppGlyph } from '@/components/ui/WhatsAppButton';
import { PlayerPhoto } from '@/features/auction/console/PlayerPhoto';
import { TeamCrest } from '@/features/auction/console/TeamCrest';
import { formatPhone, whatsappUrl } from '@/lib/phone';
import type { PlayerStats } from '@/lib/matchday/contract';
import { useTournamentStats } from '@/features/player/usePlayerModule';
import { CaptainBadge } from '@/components/ui/CaptainBadge';

/**
 * Player details for the captain's views (My Squad, the console's final squad, the wallet ledger):
 * a card or row opens this dialog. A bottom sheet on phones, a centred modal from `sm` up.
 *
 * Shows only what the captain already has: the squad member and its player (photo, names,
 * position, number, organiser notes), how and when they joined, and, for the captain's own squad,
 * the phone that useSquadPhones already fetched (the Worker sends it to a team's own captain only).
 * Never ratings (owner rule); the dialog adds the player's match stats (goals, assists, cards,
 * appearances: player module, src/lib/matchday/stats.ts), which the owner allows.
 */

export type SquadMemberInfo = Pick<
  TeamMember,
  'id' | 'player_id' | 'assignment_type' | 'acquisition_price' | 'jersey_number' | 'assigned_at'
>;

export interface SquadPlayerEntry {
  member: SquadMemberInfo;
  player: Player;
  /** Placed by the randomiser round (free). Unknown: inferred from a 0 TKN auction acquisition. */
  randomised?: boolean;
  /** auction_players.auctioned_at, when the caller has it. */
  auctionedAt?: string | null;
}

export type DialogTeam = Pick<Team, 'name' | 'primary_color' | 'secondary_color'> & { logo_url?: string | null; captain_player_id?: string | null };

/** Pairs squad members with their players, dropping members whose player is unknown. */
export function toEntries(
  members: readonly (SquadMemberInfo & { player?: Player | null })[],
  extra?: (m: SquadMemberInfo) => Partial<Pick<SquadPlayerEntry, 'randomised' | 'auctionedAt'>>,
): SquadPlayerEntry[] {
  const out: SquadPlayerEntry[] = [];
  for (const m of members) if (m.player) out.push({ member: m, player: m.player, ...extra?.(m) });
  return out;
}

const isRandomised = (e: SquadPlayerEntry) =>
  e.member.assignment_type === 'auction_acquired' && (e.randomised ?? e.member.acquisition_price === 0);

/** How the player joined the squad, in words. */
export function joinLabel(e: SquadPlayerEntry): string {
  switch (e.member.assignment_type) {
    case 'captain':
      return 'Captain';
    case 'pre_registered':
      return 'Pre-registered';
    case 'replacement':
      return 'Replacement';
    default:
      return isRandomised(e) ? 'Randomiser pick (free)' : `Bought at auction for ${e.member.acquisition_price} TKN`;
  }
}

const JOINED_FORMAT = new Intl.DateTimeFormat('en-IN', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
});

/** When the player joined (sale / pick time, else assigned_at), readable; null when unknown. */
export function joinedWhen(e: SquadPlayerEntry): string | null {
  const iso = (e.member.assignment_type === 'auction_acquired' && e.auctionedAt) || e.member.assigned_at;
  if (!iso) return null;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : JOINED_FORMAT.format(d);
}

const shirtNumber = (e: SquadPlayerEntry) => e.member.jersey_number ?? e.player.player_number ?? null;

/* ------------------------------------------------------------------------------ card trigger */

/**
 * Props for a card or row that opens the dialog. Spread them on a native <button> (Enter and Space
 * click it); for a `role="button"` card, also handle the keys (PlayerCard does). A click that
 * starts on a control nested in the card (the WhatsApp link) never opens the dialog, on top of
 * that control stopping propagation itself.
 */
export function cardTriggerProps(playerId: string, open: (opener: HTMLElement) => void) {
  return {
    'aria-haspopup': 'dialog' as const,
    'data-player-card': playerId,
    onClick: (e: React.MouseEvent<HTMLElement>) => {
      if (fromNestedControl(e.target, e.currentTarget)) return;
      open(e.currentTarget);
    },
  };
}

/** True when `target` sits inside a link or button nested in `card` (not the card itself). */
export function fromNestedControl(target: EventTarget | null, card: Element): boolean {
  const el = target as Element | null;
  if (!el || typeof el.closest !== 'function') return false;
  const control = el.closest('a, button, [role="button"]');
  return !!control && control !== card && card.contains(control);
}

/**
 * Open / close / step state for one list. `open(i, opener)` shows entry i; closing hands focus
 * back to the card of the player last shown (it may have changed with the arrows), else to the
 * element that opened the dialog.
 */
export function usePlayerDetails(entries: readonly SquadPlayerEntry[]) {
  const [index, setIndex] = useState<number | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  const shown = index === null ? null : entries[index] ?? null;
  const shownId = useRef<string | null>(null);
  shownId.current = shown?.player.id ?? null;

  const open = useCallback((i: number, from?: HTMLElement | null) => {
    opener.current = from ?? (typeof document !== 'undefined' ? (document.activeElement as HTMLElement | null) : null);
    setIndex(i);
  }, []);

  const close = useCallback(() => {
    const id = shownId.current;
    setIndex(null);
    const card = id ? document.querySelector<HTMLElement>(`[data-player-card="${CSS.escape(id)}"]`) : null;
    (card ?? opener.current)?.focus({ preventScroll: false });
  }, []);

  // The list shrank under an open dialog (live snapshot): close rather than show a stale index.
  useEffect(() => {
    if (index !== null && index >= entries.length) setIndex(null);
  }, [index, entries.length]);

  return {
    index: shown ? index : null,
    open,
    close,
    setIndex,
    /** Trigger props for entry i (see cardTriggerProps). */
    trigger: (i: number) => cardTriggerProps(entries[i]?.player.id ?? '', el => open(i, el)),
  };
}

/* ------------------------------------------------------------------------------ dialog body */

export interface PlayerDetailsBodyProps {
  entry: SquadPlayerEntry;
  team: DialogTeam | null | undefined;
  /** The player's phone: only ever passed for the captain's own squad. */
  phone?: string | null;
  /** The captain's own squad: show the contact block (or a "no number" line). */
  ownSquad?: boolean;
  titleId?: string;
  /** Match stats (player module). Absent: no stats block. */
  matchStats?: PlayerStats | null;
}

/** Compact match stats for the dialog: apps, goals, assists, cards. */
export const PlayerMatchStatsRow: React.FC<{ stats: PlayerStats }> = ({ stats }) => {
  const items: [string, number][] = [
    ['Apps', stats.matches],
    ['Goals', stats.goals],
    ['Assists', stats.assists],
    ['Yellow', stats.yellow_cards],
    ['Red', stats.red_cards],
  ];
  return (
    <section className="border-t border-line pt-4" aria-label="Match stats" data-testid="player-details-match-stats">
      <p className="tf-label">This tournament</p>
      <dl className="mt-2 grid grid-cols-5 gap-2">
        {items.map(([label, value]) => (
          <div key={label} className="flex flex-col items-center rounded-card-sm border border-line px-1 py-2">
            <dd className="font-display text-xl font-extrabold tabular-nums text-ink">{value}</dd>
            <dt className="tf-label !text-[9px]">{label}</dt>
          </div>
        ))}
      </dl>
    </section>
  );
};

/** The dialog's content, without the overlay (also what the unit tests render). */
export const PlayerDetailsBody: React.FC<PlayerDetailsBodyProps> = ({ entry, team, phone, ownSquad, titleId, matchStats }) => {
  const { player } = entry;
  const number = shirtNumber(entry);
  const when = joinedWhen(entry);
  const wa = ownSquad ? whatsappUrl(phone) : null;
  const notes = player.notes?.trim();
  return (
    <div className="flex flex-col gap-5" data-testid="player-details">
      <div className="flex items-start gap-4">
        <PlayerPhoto
          player={player}
          className="aspect-[4/5] w-28 shrink-0 rounded-card-sm text-[26px] sm:w-36 sm:text-[32px]"
        />
        <div className="min-w-0 flex-1 pt-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <PositionBadge position={player.position} />
            {number != null && (
              <span className="font-mono text-xs tabular-nums text-muted" data-testid="player-details-number">
                #{number}
              </span>
            )}
          </div>
          <h2
            id={titleId}
            className="mt-2 font-display text-[26px] font-extrabold uppercase leading-[0.95] text-ink [overflow-wrap:anywhere] sm:text-[30px]"
          >
            {player.full_name}
            {(team?.captain_player_id ? team.captain_player_id === player.id : !!player.is_captain) && <CaptainBadge size={22} className="ml-2 -translate-y-1" />}
          </h2>
          {player.nickname && <p className="mt-1 truncate text-sm italic text-muted">“{player.nickname}”</p>}
          <p className="mt-1 text-xs text-muted">{POSITION_LABELS[player.position] ?? player.position}</p>
          {team && (
            <p className="mt-3 flex min-w-0 items-center gap-2" data-testid="player-details-team">
              <TeamCrest team={team} size={28} />
              <span className="truncate font-display text-sm font-bold text-ink">{team.name}</span>
            </p>
          )}
        </div>
      </div>

      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 border-t border-line pt-4 text-sm">
        <dt className="tf-label self-center">Joined</dt>
        <dd className="font-semibold text-ink" data-testid="player-details-joined">
          {joinLabel(entry)}
        </dd>
        {when && (
          <>
            <dt className="tf-label self-center">When</dt>
            <dd className="font-mono text-[13px] tabular-nums text-ink">{when}</dd>
          </>
        )}
      </dl>

      {matchStats && <PlayerMatchStatsRow stats={matchStats} />}

      {ownSquad && (
        <section className="border-t border-line pt-4" aria-label="Contact" data-testid="player-details-contact">
          {wa && phone ? (
            <>
              <p className="tf-label">Phone</p>
              <p className="mt-1 font-mono text-lg tabular-nums text-ink" data-testid="player-details-phone">
                {formatPhone(phone)}
              </p>
              <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
                <a
                  href={wa}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-testid="player-details-whatsapp"
                  className="tf-btn tf-btn-lg tf-btn-wa"
                >
                  <WhatsAppGlyph className="h-5 w-5" />
                  WhatsApp
                </a>
                <a href={`tel:${phone}`} data-testid="player-details-call" className="tf-btn tf-btn-lg">
                  <Phone aria-hidden />
                  Call
                </a>
              </div>
            </>
          ) : (
            <p className="text-xs text-muted">No phone number on file. The organiser can add one.</p>
          )}
        </section>
      )}

      {notes && (
        <section className="border-t border-line pt-4" data-testid="player-details-notes">
          <p className="tf-label">Organiser notes</p>
          <p className="mt-1 whitespace-pre-line text-sm text-ink [overflow-wrap:anywhere]">{notes}</p>
        </section>
      )}
    </div>
  );
};

/* ------------------------------------------------------------------------------ the dialog */

export interface PlayerDetailsDialogProps {
  entries: readonly SquadPlayerEntry[];
  /** Entry shown; null = closed. */
  index: number | null;
  onIndexChange: (index: number) => void;
  onClose: () => void;
  team: DialogTeam | null | undefined;
  /** Phones by player id: the captain's own squad only (useSquadPhones). */
  phones?: Readonly<Record<string, string>>;
  /** The list is the captain's own squad (contact block shown). */
  ownSquad?: boolean;
}

const FOCUSABLE = 'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Portalled dialog: bottom sheet below `sm`, centred modal above. Closes on ×, Escape and a
 * backdrop tap; ← / → (and the arrows) step through the list; Tab stays inside; body scroll locked.
 */
export const PlayerDetailsDialog: React.FC<PlayerDetailsDialogProps> = ({
  entries,
  index,
  onIndexChange,
  onClose,
  team,
  phones,
  ownSquad,
}) => {
  const reduce = useReducedMotion();
  const titleId = useId();
  const panel = useRef<HTMLDivElement>(null);
  const entry = index === null ? null : entries[index] ?? null;
  const isOpen = !!entry;
  // Match stats of the tournament (cached per tab for 30 s), fetched when the dialog opens.
  const statsById = useTournamentStats(entry ? entry.player.tournament_id : null);
  const count = entries.length;

  const step = useCallback(
    (delta: number) => {
      if (index === null || count < 2) return;
      onIndexChange((index + delta + count) % count);
    },
    [index, count, onIndexChange],
  );

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        step(e.key === 'ArrowLeft' ? -1 : 1);
      } else if (e.key === 'Tab' && panel.current) {
        const items = Array.from(panel.current.querySelectorAll<HTMLElement>(FOCUSABLE));
        if (!items.length) return;
        const first = items[0];
        const last = items[items.length - 1];
        const active = document.activeElement;
        if (e.shiftKey && (active === first || active === panel.current)) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && active === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener('keydown', onKey);
    };
  }, [isOpen, onClose, step]);

  // Focus the dialog when it opens (not on every step, so the arrow keeps focus).
  useEffect(() => {
    if (isOpen) panel.current?.focus();
  }, [isOpen]);

  if (typeof document === 'undefined') return null;

  return createPortal(
    <AnimatePresence>
      {entry && (
        <div className="fixed inset-0 z-[70] flex items-end justify-center sm:items-center sm:p-6" data-player-dialog="">
          <motion.div
            className="fixed inset-0 bg-bg/80"
            onClick={onClose}
            data-testid="player-details-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.15 }}
          />
          <motion.div
            ref={panel}
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            tabIndex={-1}
            className="tf-panel relative z-10 flex max-h-[92dvh] w-full flex-col text-left outline-none max-sm:rounded-b-none max-sm:border-b-0 sm:max-h-[min(88dvh,760px)] sm:max-w-lg"
            style={{ boxShadow: 'var(--shadow)' }}
            initial={{ opacity: 0, y: reduce ? 0 : 28 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: reduce ? 0 : 16, transition: { duration: 0.12 } }}
            transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
          >
            <span aria-hidden className="mx-auto mt-2 block h-1 w-10 shrink-0 rounded-full bg-line sm:hidden" />
            <header className="flex shrink-0 items-center justify-between gap-2 border-b border-line px-3 py-2 sm:px-4">
              {count > 1 ? (
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => step(-1)}
                    aria-label="Previous player"
                    data-testid="player-details-prev"
                    className="tf-btn tf-btn-quiet tf-btn-sm !h-10 !w-10 !px-0"
                  >
                    <ChevronLeft />
                  </button>
                  <span className="min-w-[3.5rem] text-center font-mono text-xs tabular-nums text-muted" aria-live="polite">
                    {(index ?? 0) + 1} / {count}
                  </span>
                  <button
                    type="button"
                    onClick={() => step(1)}
                    aria-label="Next player"
                    data-testid="player-details-next"
                    className="tf-btn tf-btn-quiet tf-btn-sm !h-10 !w-10 !px-0"
                  >
                    <ChevronRight />
                  </button>
                </div>
              ) : (
                <span className="tf-label pl-1">Player</span>
              )}
              <button
                type="button"
                onClick={onClose}
                aria-label="Close"
                data-testid="player-details-close"
                className="tf-btn tf-btn-quiet tf-btn-sm !h-10 !w-10 !px-0"
              >
                <X />
              </button>
            </header>
            <div className="min-h-0 overflow-y-auto overscroll-contain px-4 pt-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:px-6 sm:pt-5 sm:pb-6">
              <PlayerDetailsBody
                entry={entry}
                team={team}
                phone={ownSquad ? phones?.[entry.player.id] ?? null : null}
                ownSquad={ownSquad}
                titleId={titleId}
                matchStats={statsById?.get(entry.player.id) ?? null}
              />
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>,
    document.body,
  );
};
