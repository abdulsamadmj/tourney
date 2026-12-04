/**
 * The tournament roster as the commentary sees it: the names it may speak (Malayalam spoken forms)
 * and the prices it may call. The inventory expands the phrasebook over exactly this roster, and
 * the director only fills slots from it, so the director can never say a clip that was not
 * rendered.
 */
import type { AuctionPlayer, Player, PlayerPosition, Team, TournamentSettings } from '@/types/database.types';
import { mlPriceWord } from './numbers.ml';
import type { SpokenNames } from './types';

export interface RosterTeam {
  id: string;
  /** Display name ("Team Kiran"). */
  name: string;
  /** Spoken form for the {team} slot, without the "Team" prefix (templates say "ടീം {team}"). */
  spoken: string;
}

export interface RosterPlayer {
  id: string;
  name: string;
  /** Spoken form for {player}. */
  spoken: string;
  position: PlayerPosition | null;
  /** Organisation as written (first part of `notes`), for facts (reunion). */
  org: string | null;
  /** Spoken form for {org} (null: no organisation, the origin lines are skipped). */
  orgSpoken: string | null;
}

export interface CommentaryRoster {
  teams: RosterTeam[];
  players: RosterPlayer[];
  /** Prices the director may call (each has a Malayalam word), ascending. */
  prices: number[];
}


/** Position words (Malayalam), for the {position} slot. */
export const ML_POSITION_WORDS: Record<PlayerPosition, string> = {
  GK: 'ഗോൾകീപ്പർ',
  DEF: 'ഡിഫൻഡർ',
  MID: 'മിഡ്ഫീൽഡർ',
  FWD: 'ഫോർവേഡ്',
  ALL_ROUNDER: 'ഓൾറൗണ്ടർ',
};
export const POSITIONS: readonly PlayerPosition[] = ['GK', 'DEF', 'MID', 'FWD', 'ALL_ROUNDER'];

export function isPosition(p: unknown): p is PlayerPosition {
  return typeof p === 'string' && (POSITIONS as readonly string[]).includes(p);
}

/**
 * Organisation from a player's notes: the text before the first " · " ("Model Engineering College ·
 * Also Defence" → "Model Engineering College"). Null when empty.
 */
export function orgOf(notes: string | null | undefined): string | null {
  if (!notes) return null;
  const head = notes.split(/\s*·\s*/)[0]?.trim() ?? '';
  return head && head.length <= 80 ? head : null;
}

/** Team name for the {team} slot: the "Team" / "ടീം" prefix is dropped (templates add "ടീം"). */
export function bareTeamName(name: string): string {
  return name.replace(/^\s*(team|ടീം)\s+/i, '').trim() || name.trim();
}

const clean = (s: string) => s.normalize('NFC').replace(/\s+/g, ' ').trim();

export interface PriceLadderInput {
  /** Opening prices in use (every player's starting bid; the settings' minimum if none). */
  startingBids: number[];
  increment: number;
  /** Highest price to cover (e.g. the per-team budget, or a cap like 1000). */
  maxPrice: number;
}

/**
 * Every price the auction can reach: each opening price plus whole increments up to `maxPrice`,
 * keeping only amounts with a Malayalam word (multiples of 5 up to 2000). Ascending, unique.
 */
export function priceLadder({ startingBids, increment, maxPrice }: PriceLadderInput): number[] {
  const inc = increment > 0 ? increment : 10;
  const out = new Set<number>();
  for (const s of new Set(startingBids.filter(n => Number.isFinite(n) && n > 0))) {
    for (let p = s; p <= maxPrice; p += inc) if (mlPriceWord(p)) out.add(p);
  }
  return [...out].sort((a, b) => a - b);
}

export interface RosterInput {
  teams: readonly Pick<Team, 'id' | 'name'>[];
  /** Every player who may be named: the auction pool and squad members. */
  players: readonly Pick<Player, 'id' | 'full_name' | 'position' | 'notes'>[];
  settings?: Pick<TournamentSettings, 'bid_increment' | 'min_starting_bid' | 'token_budget_per_team'> | null;
  /** auction_players rows (their starting bids join the ladder). */
  auctionPlayers?: readonly Pick<AuctionPlayer, 'starting_bid'>[];
  /** Cap the ladder below the budget (e.g. 1000). */
  maxPrice?: number;
  spoken?: SpokenNames;
}

/** Build the roster from tournament data (pure). */
export function buildRoster(input: RosterInput): CommentaryRoster {
  const sp = input.spoken ?? {};
  const teams: RosterTeam[] = input.teams.map(t => ({
    id: t.id,
    name: t.name,
    spoken: clean(bareTeamName(sp.teams?.[t.id] ?? sp.teams?.[t.name] ?? t.name)),
  }));
  const seen = new Set<string>();
  const players: RosterPlayer[] = [];
  for (const p of input.players) {
    if (seen.has(p.id)) continue;
    seen.add(p.id);
    const org = orgOf(p.notes);
    players.push({
      id: p.id,
      name: p.full_name,
      spoken: clean(sp.players?.[p.id] ?? sp.players?.[p.full_name] ?? p.full_name),
      position: isPosition(p.position) ? p.position : null,
      org,
      orgSpoken: org ? clean(sp.orgs?.[org] ?? org) : null,
    });
  }
  const s = input.settings;
  const startingBids = (input.auctionPlayers ?? []).map(r => r.starting_bid).filter(n => n > 0);
  if (!startingBids.length) startingBids.push(s?.min_starting_bid || 50);
  const budget = s?.token_budget_per_team || 1000;
  const maxPrice = Math.min(input.maxPrice ?? budget, budget || Infinity);
  return { teams, players, prices: priceLadder({ startingBids, increment: s?.bid_increment || 10, maxPrice }) };
}

/** Lookup helpers over a roster. */
export class RosterIndex {
  readonly teamById = new Map<string, RosterTeam>();
  readonly teamByName = new Map<string, RosterTeam>();
  readonly playerById = new Map<string, RosterPlayer>();
  readonly priceSet: ReadonlySet<number>;
  constructor(readonly roster: CommentaryRoster) {
    for (const t of roster.teams) {
      this.teamById.set(t.id, t);
      this.teamByName.set(t.name, t);
    }
    for (const p of roster.players) this.playerById.set(p.id, p);
    this.priceSet = new Set(roster.prices);
  }

  /** Team by id, or by display name (tracker cues carry names). */
  team(idOrName: string | null | undefined): RosterTeam | null {
    if (!idOrName) return null;
    return this.teamById.get(idOrName) ?? this.teamByName.get(idOrName) ?? null;
  }

  player(id: string | null | undefined): RosterPlayer | null {
    return id ? this.playerById.get(id) ?? null : null;
  }

  /** Malayalam word for a price the roster covers (null: not on the ladder, never said). */
  price(amount: number | null | undefined): string | null {
    if (amount == null || !this.priceSet.has(amount)) return null;
    return mlPriceWord(amount);
  }
}
