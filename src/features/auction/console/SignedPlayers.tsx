import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { X } from 'lucide-react';
import type { Player, Team } from '@/types/database.types';
import { WhatsAppButton } from '@/components/ui/WhatsAppButton';
import { useSquadPhones } from '@/features/captain/useSquadPhones';
import { PlayerDetailsDialog, usePlayerDetails } from '@/features/captain/PlayerDetailsDialog';
import type { LiveAuctionState } from '../live';
import { PlayerPhoto } from './PlayerPhoto';
import { TeamCrest } from './TeamCrest';
import { tkn } from './format';
import {
  allTeamSignings,
  freshIds,
  signedIds,
  signingLabel,
  signingsContext,
  teamSignings,
  toDialogEntries,
  type SigningRow,
  type TeamSignings,
} from './signings';

/**
 * Signed players on the captain console, live from the auction snapshot (no extra polling).
 * "My squad": every player of the captain's team with how they joined, the count against the max
 * squad size, tokens spent and left, and the lines still empty. "All teams": every team's signings
 * so far (badge shown bare, count and spent). A row opens the player details dialog; phones and
 * WhatsApp for the captain's own players only. Positions only, never ratings or stats (owner rule).
 *
 * Placement (CaptainAuctionBiddingPage): a side panel next to the console from 900 px wide, else a
 * bottom sheet from the team strip's "Squad" chip. Never over the bid button or the live lot
 * unless the captain opens the sheet.
 */

export type SquadTab = 'mine' | 'all';

const FLASH_MS = 2600;
const NO_IDS: ReadonlySet<string> = new Set();

/**
 * Player ids that just joined a team (any team), for FLASH_MS. Nothing on the first snapshot, so a
 * reload never flashes the list.
 */
export function useFreshSignings(teams: readonly Team[], loaded: boolean): ReadonlySet<string> {
  const key = useMemo(() => signedIds(teams).sort().join(','), [teams]);
  const prev = useRef<Set<string> | null>(null);
  const timers = useRef<number[]>([]);
  const [fresh, setFresh] = useState<ReadonlySet<string>>(NO_IDS);
  useEffect(() => {
    if (!loaded) return;
    const ids = key ? key.split(',') : [];
    const added = freshIds(prev.current, ids);
    prev.current = new Set(ids);
    if (!added.length) return;
    setFresh(cur => new Set([...cur, ...added]));
    timers.current.push(
      window.setTimeout(() => {
        setFresh(cur => {
          const next = new Set(cur);
          for (const id of added) next.delete(id);
          return next;
        });
      }, FLASH_MS),
    );
  }, [key, loaded]);
  useEffect(() => () => timers.current.forEach(t => window.clearTimeout(t)), []);
  return fresh;
}

export interface SignedPlayersProps {
  live: LiveAuctionState;
  myTeam: Team;
  maxSquad: number;
  lookup: (id: string) => Player | undefined;
  fresh: ReadonlySet<string>;
  tab: SquadTab;
  onTab: (tab: SquadTab) => void;
  /** Final screen: it already lists the squad, so only "All teams" here. */
  allOnly?: boolean;
  className?: string;
}

/** The list itself (tabs, summary, rows) and its player details dialog. Fills its box; the rows scroll. */
export const SignedPlayers: React.FC<SignedPlayersProps> = ({ live, myTeam, maxSquad, lookup, fresh, tab, onTab, allOnly, className = '' }) => {
  const shown: SquadTab = allOnly ? 'all' : tab;
  const { randomised, auctionPlayers } = live;
  const budget = live.settings?.token_budget_per_team;
  const ctx = useMemo(
    () => signingsContext({ randomised, auctionPlayers }, { maxSquad, budget }, lookup),
    [randomised, auctionPlayers, budget, maxSquad, lookup],
  );
  // The live team (fresh members each snapshot), else the one the page resolved.
  const team = live.teamsById[myTeam.id] ?? myTeam;
  const mine = useMemo(() => teamSignings(team, ctx), [team, ctx]);
  const all = useMemo(() => (shown === 'all' ? allTeamSignings(live.teams, ctx, myTeam.id) : []), [shown, live.teams, ctx, myTeam.id]);

  // Phones: the captain's own squad only (the live snapshot carries none; see useSquadPhones).
  const myIds = useMemo(() => mine.rows.map(r => r.player.id), [mine.rows]);
  const fetched = useSquadPhones(team.tournament_id, myIds);
  const phones = useMemo(() => {
    const out: Record<string, string> = {};
    for (const r of mine.rows) if (r.player.phone) out[r.player.id] = r.player.phone;
    return { ...out, ...fetched };
  }, [mine.rows, fetched]);

  // One dialog: the rows of the team whose player was tapped (arrows step through that team).
  const [dialogTeamId, setDialogTeamId] = useState<string>(myTeam.id);
  const dialogSignings = dialogTeamId === myTeam.id ? mine : all.find(s => s.team.id === dialogTeamId) ?? mine;
  const entries = useMemo(() => toDialogEntries(dialogSignings.rows), [dialogSignings.rows]);
  const details = usePlayerDetails(entries);
  const openRow = useCallback(
    (teamId: string, i: number, el: HTMLElement) => {
      setDialogTeamId(teamId);
      details.open(i, el);
    },
    [details],
  );
  const own = dialogSignings.team.id === myTeam.id;

  return (
    <div className={`flex min-h-0 min-w-0 flex-col ${className}`} data-signed-players="" data-tab={shown}>
      {allOnly ? (
        <div className="tf-panel-head shrink-0">
          <span>All teams</span>
          <span className="font-mono tabular-nums">{live.teams.length}</span>
        </div>
      ) : (
        <div className="tf-seg flex w-full shrink-0 px-2" role="group" aria-label="Show">
          <TabButton active={shown === 'mine'} onClick={() => onTab('mine')} testId="squad-tab-mine">
            My squad{' '}
            <span className="tf-seg-count">
              {mine.count}/{maxSquad}
            </span>
          </TabButton>
          <TabButton active={shown === 'all'} onClick={() => onTab('all')} testId="squad-tab-all">
            All teams
          </TabButton>
        </div>
      )}

      {shown === 'mine' ? (
        <>
          <Summary s={mine} />
          <ol className="min-h-0 flex-1 overflow-y-auto overscroll-contain" aria-label={`${team.name} squad`} data-testid="signed-list">
            {mine.rows.map((r, i) => (
              <Row key={r.member.id} row={r} fresh={fresh.has(r.player.id)} onOpen={el => openRow(myTeam.id, i, el)} phone={phones[r.player.id]} />
            ))}
            {mine.rows.length === 0 && <li className="px-4 py-6 font-mono text-xs text-muted">No players yet</li>}
          </ol>
        </>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain" data-testid="all-teams-list">
          {all.map(s => (
            <TeamSection key={s.team.id} s={s} mine={s.team.id === myTeam.id} fresh={fresh} onOpen={(i, el) => openRow(s.team.id, i, el)} />
          ))}
          {all.length === 0 && <p className="px-4 py-6 font-mono text-xs text-muted">No teams yet</p>}
        </div>
      )}

      <PlayerDetailsDialog
        entries={entries}
        index={details.index}
        onIndexChange={details.setIndex}
        onClose={details.close}
        team={dialogSignings.team}
        phones={own ? phones : undefined}
        ownSquad={own}
      />
      <style>{`@keyframes tf-signed-flash { 0%, 35% { background: color-mix(in srgb, var(--accent) 26%, transparent) } 100% { background: transparent } }`}</style>
    </div>
  );
};

const TabButton: React.FC<{ active: boolean; onClick: () => void; testId: string; children: React.ReactNode }> = ({ active, onClick, testId, children }) => (
  <button type="button" aria-pressed={active} onClick={onClick} data-testid={testId} className="tf-seg-btn flex-1 justify-center">
    {children}
  </button>
);

/** Count, tokens spent and left, and the empty lines. */
const Summary: React.FC<{ s: TeamSignings }> = ({ s }) => (
  <div className="shrink-0 border-b border-line px-4 py-3" data-testid="signed-summary">
    <dl className="grid grid-cols-3 gap-2">
      <Figure label="Squad" value={`${s.count}/${s.maxSquad}`} />
      <Figure label="Spent" value={tkn(s.spent)} />
      <Figure label="Left" value={tkn(s.left)} />
    </dl>
    <p className="mt-2.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs" data-testid="signed-missing">
      {s.missing.length ? (
        <>
          <span className="tf-label">Still need</span>
          {s.missing.map(p => (
            <span key={p} className="tf-tag" data-tone="warn">
              {p}
            </span>
          ))}
        </>
      ) : (
        <span className="tf-tag" data-tone="good">
          Every line covered
        </span>
      )}
      {s.open > 0 && <span className="ml-auto font-mono text-muted tabular-nums">{s.open} open</span>}
    </p>
  </div>
);

const Figure: React.FC<{ label: string; value: string }> = ({ label, value }) => (
  <div className="tf-stat flex flex-col leading-none">
    <dd className="order-1 font-mono text-lg font-bold tabular-nums text-ink">{value}</dd>
    <dt className="order-2 mt-1 font-mono text-[9.5px] uppercase tracking-widest text-muted">{label}</dt>
  </div>
);

/** One player: photo, name, position, how they joined. The row opens the details dialog. */
const Row: React.FC<{ row: SigningRow; fresh: boolean; onOpen: (el: HTMLElement) => void; phone?: string; compact?: boolean }> = ({ row, fresh, onOpen, phone, compact }) => (
  <li
    className="flex items-center gap-1 border-b border-line pr-2 last:border-b-0"
    style={fresh ? { animation: `tf-signed-flash ${FLASH_MS}ms ease-out` } : undefined}
    data-fresh={fresh || undefined}
  >
    <button
      type="button"
      aria-haspopup="dialog"
      aria-label={`${row.player.full_name}: details`}
      data-player-card={row.player.id}
      data-testid="signed-player"
      onClick={e => onOpen(e.currentTarget)}
      className={`flex min-w-0 flex-1 items-center gap-3 text-left outline-none transition-colors hover:bg-surface-2 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent ${compact ? 'py-1.5 pl-4' : 'py-2 pl-4'}`}
    >
      {!compact && <PlayerPhoto player={row.player} className="h-10 w-8 shrink-0 rounded-[3px] text-[9px]" />}
      <span className="min-w-0 flex-1 leading-tight">
        <span className={`block truncate font-display font-bold text-ink ${compact ? 'text-[13.5px]' : 'text-[15px]'}`}>{row.player.full_name}</span>
        {!compact && <span className="block font-mono text-[10.5px] text-muted">{row.player.position}</span>}
      </span>
      {compact && <span className="w-8 shrink-0 font-mono text-[10px] text-muted">{row.player.position}</span>}
      <span className={`shrink-0 font-mono text-[11px] tabular-nums ${row.how === 'auction' ? 'text-ink' : 'text-muted'}`}>{signingLabel(row)}</span>
    </button>
    {!compact && <WhatsAppButton phone={phone} name={row.player.full_name} />}
  </li>
);

const TeamSection: React.FC<{ s: TeamSignings; mine: boolean; fresh: ReadonlySet<string>; onOpen: (i: number, el: HTMLElement) => void }> = ({ s, mine, fresh, onOpen }) => (
  <section className="border-b border-line last:border-b-0" aria-label={s.team.name} data-testid="all-teams-team" data-team-id={s.team.id}>
    <header className="flex items-center gap-2.5 px-4 pt-3 pb-1.5">
      <TeamCrest team={s.team} size={22} />
      <span className="min-w-0 flex-1 truncate font-display text-sm font-bold text-ink">{s.team.name}</span>
      {mine && (
        <span className="tf-tag" data-tone="accent">
          You
        </span>
      )}
      <span className="shrink-0 font-mono text-[11px] tabular-nums text-muted">
        {s.count}/{s.maxSquad} · {tkn(s.spent)} tkn
      </span>
    </header>
    {s.rows.length ? (
      <ol className="pb-1.5">
        {s.rows.map((r, i) => (
          <Row key={r.member.id} row={r} fresh={fresh.has(r.player.id)} onOpen={el => onOpen(i, el)} compact />
        ))}
      </ol>
    ) : (
      <p className="px-4 pb-3 font-mono text-xs text-muted">No players yet</p>
    )}
  </section>
);

/* ------------------------------------------------------------------------------ bottom sheet */

/**
 * Phone: the list in a bottom sheet over the console, opened from the team strip's chip. A line on
 * top keeps the live lot in view and closes the sheet. Escape (when no player dialog is open), ×
 * and a backdrop tap close it.
 */
export const SignedPlayersSheet: React.FC<
  Omit<SignedPlayersProps, 'className'> & { open: boolean; onClose: () => void }
> = ({ open, onClose, ...props }) => {
  const reduce = useReducedMotion();
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      // The player dialog over the sheet takes Escape first.
      if (e.key === 'Escape' && !document.querySelector('[data-player-dialog]')) {
        e.preventDefault();
        onClose();
      }
    };
    const prevFocus = document.activeElement as HTMLElement | null;
    window.addEventListener('keydown', onKey);
    panel.current?.focus();
    return () => {
      window.removeEventListener('keydown', onKey);
      prevFocus?.focus?.({ preventScroll: true });
    };
  }, [open, onClose]);

  if (typeof document === 'undefined') return null;
  return createPortal(
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-[60] flex items-end justify-center" data-signed-sheet="">
          <motion.div
            className="fixed inset-0 bg-bg/75"
            onClick={onClose}
            data-testid="signed-sheet-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.15 }}
          />
          <motion.div
            ref={panel}
            role="dialog"
            aria-modal="true"
            aria-label="Signed players"
            tabIndex={-1}
            className="tf-panel relative z-10 flex max-h-[min(80dvh,680px)] w-full max-w-xl flex-col overflow-hidden rounded-b-none border-b-0 font-body text-ink outline-none"
            style={{ boxShadow: 'var(--shadow)' }}
            initial={{ y: reduce ? 0 : '100%', opacity: reduce ? 0 : 1 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: reduce ? 0 : '100%', opacity: reduce ? 0 : 1, transition: { duration: 0.16 } }}
            transition={{ duration: 0.26, ease: [0.16, 1, 0.3, 1] }}
            data-testid="signed-sheet"
          >
            <span aria-hidden className="mx-auto mt-2 block h-1 w-10 shrink-0 rounded-full bg-line" />
            <LiveLotLine live={props.live} myTeamId={props.myTeam.id} onClose={onClose} />
            <SignedPlayers {...props} className="min-h-0 flex-1 pb-[env(safe-area-inset-bottom)]" />
          </motion.div>
        </div>
      )}
    </AnimatePresence>,
    document.body,
  );
};

/** "In the ring: name · 120 · You lead" and the close button: the lot stays in view under the sheet. */
const LiveLotLine: React.FC<{ live: LiveAuctionState; myTeamId: string; onClose: () => void }> = ({ live, myTeamId, onClose }) => {
  const player = live.auction?.phase && live.auction.phase !== 'auction' ? null : live.currentPlayer;
  const leader = live.currentBidderTeam;
  const bid = live.auction?.current_bid ?? 0;
  return (
    <div className="flex shrink-0 items-center gap-2 px-3 pt-1 pb-1.5">
      <div className="min-w-0 flex-1 truncate font-mono text-[11px] text-muted" aria-live="polite" data-testid="signed-sheet-lot">
        {player ? (
          <>
            <span className="uppercase tracking-widest">In the ring</span> · <span className="font-bold text-ink">{player.full_name}</span>
            {leader ? (
              <>
                {' '}
                · {tkn(bid)} · <span className={leader.id === myTeamId ? 'font-bold text-good' : ''}>{leader.id === myTeamId ? 'You lead' : leader.name}</span>
              </>
            ) : (
              ' · no bids yet'
            )}
          </>
        ) : (
          <span className="uppercase tracking-widest">Signed players</span>
        )}
      </div>
      <button type="button" onClick={onClose} aria-label="Close" data-testid="signed-sheet-close" className="tf-btn tf-btn-quiet tf-btn-sm !h-10 !w-10 shrink-0 !px-0">
        <X />
      </button>
    </div>
  );
};
