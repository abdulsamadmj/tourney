/**
 * Signed players on the captain console (the "Squad" chip / side panel): pure derivation from the
 * live snapshot, no React. Unit-tested in src/__tests__/signedPlayers.test.ts.
 *
 * A squad is every team member: captain, pre-registered, bought at auction (with the price) and
 * randomiser picks (free). Per team: count against the max squad size, tokens spent and left,
 * and the lines (GK, DEF, MID, FWD) with nobody in them. Positions only: never ratings or stats
 * (owner rule).
 */
import type { AuctionPlayer, Player, PlayerPosition, Team } from '@/types/database.types';
import type { SquadPlayerEntry } from '@/features/captain/PlayerDetailsDialog';
import { sortSquad, withPlayers, type SquadMember } from './rounds';

export type SigningHow = 'captain' | 'pre_registered' | 'replacement' | 'auction' | 'random';

export interface SigningRow {
  member: SquadMember;
  player: Player;
  how: SigningHow;
  /** Price paid at auction; null for every other way in (randomiser picks are free). */
  price: number | null;
  /** auction_players.auctioned_at (sale or pick time), when known. */
  at: string | null;
}

export interface TeamSignings {
  team: Team;
  /** Line-up order: captain, GK, DEF, MID, FWD, all-rounders (by name within a line). */
  rows: SigningRow[];
  /** Squad size (every member, even one whose player is not loaded yet). */
  count: number;
  maxSquad: number;
  /** Open slots (never negative). */
  open: number;
  /** Tokens paid at auction. */
  spent: number;
  /** Tokens left in the wallet. */
  left: number;
  /** Lines with nobody in them, in line-up order. */
  missing: PlayerPosition[];
}

export interface SigningsContext {
  maxSquad: number;
  /** Token budget used when a team has no wallet row. */
  budget: number;
  /** Players placed by the randomiser (free). */
  randomIds: ReadonlySet<string>;
  /** auctioned_at by player id. */
  soldAt: ReadonlyMap<string, string | null>;
  /** Players the member rows lack (the live snapshot's auction rows, the players list). */
  lookup?: (id: string) => Player | undefined;
}

/** The lines a squad needs someone in. An all-rounder plays anywhere, so it fills no single line. */
export const CORE_LINES: readonly PlayerPosition[] = ['GK', 'DEF', 'MID', 'FWD'];

/** Lines (GK, DEF, MID, FWD) with no player, in line-up order. */
export function missingPositions(players: readonly Pick<Player, 'position'>[]): PlayerPosition[] {
  const have = new Set(players.map(p => p.position));
  return CORE_LINES.filter(pos => !have.has(pos));
}

/** The context from the live snapshot (randomiser picks, sale times) and the bid rules. */
export function signingsContext(
  live: { randomised: readonly AuctionPlayer[]; auctionPlayers: readonly AuctionPlayer[] },
  rules: { maxSquad: number; budget?: number | null },
  lookup?: (id: string) => Player | undefined,
): SigningsContext {
  return {
    maxSquad: rules.maxSquad,
    budget: rules.budget || 1000,
    randomIds: new Set(live.randomised.map(ap => ap.player_id)),
    soldAt: new Map(live.auctionPlayers.map(ap => [ap.player_id, ap.auctioned_at])),
    lookup,
  };
}

function howOf(m: SquadMember, randomIds: ReadonlySet<string>): SigningHow {
  switch (m.assignment_type) {
    case 'captain':
      return 'captain';
    case 'pre_registered':
      return 'pre_registered';
    case 'replacement':
      return 'replacement';
    default:
      // A sale is never free (bids start above 0): a 0 TKN acquisition is a randomiser pick even
      // before the snapshot's auction rows say so (the player details dialog reads it the same way).
      return randomIds.has(m.player_id) || !m.acquisition_price ? 'random' : 'auction';
  }
}

/** One team's signings. */
export function teamSignings(team: Team, ctx: SigningsContext): TeamSignings {
  const members = sortSquad(withPlayers(team.members, ctx.lookup ?? (() => undefined)));
  const rows: SigningRow[] = [];
  for (const m of members) {
    if (!m.player) continue;
    const how = howOf(m, ctx.randomIds);
    rows.push({
      member: m,
      player: m.player,
      how,
      price: how === 'auction' ? m.acquisition_price ?? 0 : null,
      at: ctx.soldAt.get(m.player_id) ?? null,
    });
  }
  const count = team.members?.length ?? 0;
  const spent = rows.reduce((s, r) => s + (r.price ?? 0), 0);
  const left = team.wallet ? team.wallet.allocated_tokens - team.wallet.spent_tokens : ctx.budget - spent;
  return {
    team,
    rows,
    count,
    maxSquad: ctx.maxSquad,
    open: Math.max(0, ctx.maxSquad - count),
    spent,
    left,
    missing: missingPositions(rows.map(r => r.player)),
  };
}

/** Every team's signings: the captain's own team first, then the others in the snapshot's order (by name). */
export function allTeamSignings(teams: readonly Team[], ctx: SigningsContext, myTeamId?: string | null): TeamSignings[] {
  const list = teams.map(t => teamSignings(t, ctx));
  if (!myTeamId) return list;
  const mine = list.filter(s => s.team.id === myTeamId);
  return [...mine, ...list.filter(s => s.team.id !== myTeamId)];
}

/** Short label of how a player joined, for the row's right edge. */
export function signingLabel(r: Pick<SigningRow, 'how' | 'price'>): string {
  switch (r.how) {
    case 'captain':
      return 'Captain';
    case 'pre_registered':
      return 'Pre-reg';
    case 'replacement':
      return 'Replacement';
    case 'random':
      return 'Free';
    default:
      return `${r.price ?? 0} tkn`;
  }
}

/** Rows as the player details dialog's entries (same order). */
export function toDialogEntries(rows: readonly SigningRow[]): SquadPlayerEntry[] {
  return rows.map(r => ({ member: r.member, player: r.player, randomised: r.how === 'random', auctionedAt: r.at }));
}

/** Player ids of every team's members. */
export function signedIds(teams: readonly Pick<Team, 'members'>[]): string[] {
  const out: string[] = [];
  for (const t of teams) for (const m of t.members ?? []) out.push(m.player_id);
  return out;
}

/**
 * Ids in `next` that `prev` lacks: the new signings to highlight. `prev === null` is the first
 * snapshot this screen sees, where nothing counts as new (a reload never flashes the whole list).
 */
export function freshIds(prev: ReadonlySet<string> | null, next: Iterable<string>): string[] {
  if (!prev) return [];
  const out: string[] = [];
  for (const id of next) if (!prev.has(id)) out.push(id);
  return out;
}
