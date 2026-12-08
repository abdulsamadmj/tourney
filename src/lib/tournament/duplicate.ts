/**
 * "Duplicate tournament": the pure part, shared by the Worker (POST /api/tournaments/:id/duplicate,
 * worker/routes/duplicate.ts, on raw D1 rows) and the offline demo store (typed rows).
 *
 * Every row gets a new id and every reference between copied rows is remapped, so nothing in the
 * copy points at the original's teams, players, groups or matches. Columns this module does not
 * know are passed through unchanged (new columns are copied without touching this file).
 *
 * resetPool = false: an exact copy (squads, sold players and prices, purses, fixtures and results).
 *   Only a player who was in the auction ring goes back to `upcoming` (the copy's auction is fresh).
 * resetPool = true: the registered base squads stay, everything decided by the auction is undone:
 *   - team members that were not bought at auction (assignment_type pre_registered, captain,
 *     replacement) stay on their team; auction_acquired members (bought, or placed by the
 *     randomiser) leave the team and their player goes back to the auction pool;
 *   - every auction catalogue row is `upcoming` again (price, winning team, allocation cleared);
 *     players taken off a team that had no catalogue row get one at the end of the order;
 *   - purses: allocated = the configured budget, spent 0;
 *   - fixtures are kept but results are not: scores 0, no winner, live / completed matches back to
 *     scheduled, knockout slots that a previous match's winner filled emptied, no match events.
 */

export type Row = Record<string, unknown>;

/** The original's rows (each array may be empty). */
export interface DuplicateSource {
  teams: Row[];
  wallets: Row[];
  players: Row[];
  members: Row[];
  catalogue: Row[];
  groups: Row[];
  groupTeams: Row[];
  matches: Row[];
  events: Row[];
}

export interface DuplicateOptions {
  /** Id of the new tournament. */
  tournamentId: string;
  resetPool: boolean;
  /** tournament_settings.token_budget_per_team (reset purses, wallets a team was missing). */
  budget: number;
  /** tournament_settings.min_starting_bid (catalogue rows added by the reset). */
  minStartingBid: number;
  /** ISO time stamped on new rows. */
  now: string;
  newId: () => string;
}

/**
 * The copy's rows, plus the opening token ledger of each team, and its captains (migration 0021:
 * a captain is a player with players.is_captain on a squad): the copied players who captain their
 * copied squad. Every copied player has `is_captain` off and no sign-in account (`user_id` null:
 * accounts are credentials of the original's people and are never copied); the caller flags
 * `captains` after the squads are in (the database refuses a captain who is on no squad).
 */
export interface DuplicateResult extends DuplicateSource {
  ledger: Row[];
  captains: string[];
}

/** Statuses after which a reset copy goes back to `registration` (it is before the auction again). */
const PAST_REGISTRATION = new Set(['auction', 'ready', 'in_progress', 'completed']);

/** Status of the copied tournament. */
export function duplicateStatus(status: string, resetPool: boolean): string {
  return resetPool && PAST_REGISTRATION.has(status) ? 'registration' : status;
}

/** "<name> (copy)", cut to fit `max` characters. */
export function copyName(name: string, max = 120): string {
  const suffix = ' (copy)';
  return `${name.trim().slice(0, max - suffix.length).trimEnd()}${suffix}`;
}

/**
 * Joined relations the typed (demo) rows may carry, and a Team's derived captain fields (0021):
 * never copied (they hold the old ids).
 */
const RELATIONS = ['captain', 'wallet', 'members', 'player', 'team', 'winning_team', 'home_team', 'away_team', 'winner_team', 'events', 'assist_player', 'captain_user_id', 'captain_player_id'];

function strip(row: Row): Row {
  const out: Row = { ...row };
  for (const k of RELATIONS) delete out[k];
  return out;
}

const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);
const num = (v: unknown, fallback = 0): number => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);

export function duplicateData(src: DuplicateSource, o: DuplicateOptions): DuplicateResult {
  const ids = (rows: Row[]) => new Map(rows.map(r => [String(r.id), o.newId()]));
  const teamIds = ids(src.teams);
  const playerIds = ids(src.players);
  const groupIds = ids(src.groups);
  const matchIds = ids(src.matches);
  const ref = (map: Map<string, string>, v: unknown): string | null => {
    const k = str(v);
    return k ? map.get(k) ?? null : null;
  };
  const T = o.tournamentId;

  const teams = src.teams.map(t => ({ ...strip(t), id: teamIds.get(String(t.id))!, tournament_id: T, updated_at: o.now }));

  // ---- squads
  const bought = (m: Row) => m.assignment_type === 'auction_acquired';
  const validMember = (m: Row) => teamIds.has(String(m.team_id)) && playerIds.has(String(m.player_id));
  const keptMembers = src.members.filter(m => validMember(m) && !(o.resetPool && bought(m)));
  const onTeam = new Set(keptMembers.map(m => String(m.player_id)));
  /** Players a reset takes off their team (back to the auction pool). */
  const released = new Set(o.resetPool ? src.members.filter(m => validMember(m) && bought(m)).map(m => String(m.player_id)) : []);
  const members = keptMembers.map(m => ({
    ...strip(m),
    id: o.newId(),
    tournament_id: T,
    team_id: teamIds.get(String(m.team_id))!,
    player_id: playerIds.get(String(m.player_id))!,
  }));

  // Captains (players.is_captain, 0021): a copied player who stays on their copied squad keeps the
  // captaincy (returned in `captains`); the rows themselves start unflagged and without an account.
  const flagged = (p: Row) => p.is_captain === true || p.is_captain === 1;
  const captains = src.players.filter(p => flagged(p) && onTeam.has(String(p.id))).map(p => playerIds.get(String(p.id))!);
  const players = src.players.map(p => ({
    ...strip(p),
    id: playerIds.get(String(p.id))!,
    tournament_id: T,
    ...(released.has(String(p.id)) ? { registration_status: 'auction_pool' } : {}),
    ...('user_id' in p ? { user_id: null } : {}),
    ...('is_captain' in p ? { is_captain: typeof p.is_captain === 'boolean' ? false : 0 } : {}),
    updated_at: o.now,
  }));

  // ---- auction catalogue
  const catalogueSrc = src.catalogue.filter(a => playerIds.has(String(a.player_id)) && !(o.resetPool && onTeam.has(String(a.player_id))));
  const catalogue: Row[] = catalogueSrc.map(a => {
    const base = { ...strip(a), id: o.newId(), tournament_id: T, player_id: playerIds.get(String(a.player_id))! };
    if (o.resetPool) return { ...base, status: 'upcoming', final_price: null, winning_team_id: null, auctioned_at: null, allocation: null };
    return { ...base, status: a.status === 'in_ring' ? 'upcoming' : a.status, winning_team_id: ref(teamIds, a.winning_team_id) };
  });
  if (o.resetPool) {
    const listed = new Set(catalogueSrc.map(a => String(a.player_id)));
    let order = src.catalogue.reduce((max, a) => Math.max(max, num(a.order_index)), 0);
    for (const p of src.players) {
      const pid = String(p.id);
      if (!released.has(pid) || listed.has(pid)) continue;
      catalogue.push({
        id: o.newId(),
        tournament_id: T,
        player_id: playerIds.get(pid)!,
        order_index: ++order,
        status: 'upcoming',
        starting_bid: o.minStartingBid,
        final_price: null,
        winning_team_id: null,
        auctioned_at: null,
        allocation: null,
      });
    }
  }

  // ---- purses and their opening ledger
  const walletOf = new Map(src.wallets.map(w => [String(w.team_id), w]));
  const wallets: Row[] = [];
  const ledger: Row[] = [];
  for (const t of src.teams) {
    const teamId = teamIds.get(String(t.id))!;
    const w = walletOf.get(String(t.id));
    const allocated = o.resetPool || !w ? o.budget : num(w.allocated_tokens, o.budget);
    const spent = o.resetPool || !w ? 0 : Math.min(num(w.spent_tokens), allocated);
    wallets.push({ ...(w ? strip(w) : {}), id: o.newId(), tournament_id: T, team_id: teamId, allocated_tokens: allocated, spent_tokens: spent, updated_at: o.now });
    const entry = (transaction_type: string, amount: number, description: string): Row => ({
      id: o.newId(),
      tournament_id: T,
      team_id: teamId,
      transaction_type,
      amount,
      reference_id: null,
      description,
      created_at: o.now,
    });
    ledger.push(entry('initial_allocation', allocated, 'Initial token budget'));
    if (spent > 0) ledger.push(entry('auction_spend', spent, 'Spent before the tournament was duplicated'));
  }

  // ---- groups and fixtures
  const groups = src.groups.map(g => ({ ...strip(g), id: groupIds.get(String(g.id))!, tournament_id: T }));
  const groupTeams = src.groupTeams
    .filter(gt => groupIds.has(String(gt.group_id)) && teamIds.has(String(gt.team_id)))
    .map(gt => ({ ...strip(gt), id: o.newId(), group_id: groupIds.get(String(gt.group_id))!, team_id: teamIds.get(String(gt.team_id))! }));

  /** Knockout slots filled by an earlier match's winner ("<match id>:home" / ":away"). */
  const fed = new Set(src.matches.filter(m => str(m.next_match_id) && str(m.next_match_slot)).map(m => `${m.next_match_id}:${m.next_match_slot}`));
  const matches = src.matches.map(m => {
    const base = {
      ...strip(m),
      id: matchIds.get(String(m.id))!,
      tournament_id: T,
      group_id: ref(groupIds, m.group_id),
      home_team_id: ref(teamIds, m.home_team_id),
      away_team_id: ref(teamIds, m.away_team_id),
      winner_team_id: ref(teamIds, m.winner_team_id),
      next_match_id: ref(matchIds, m.next_match_id),
      updated_at: o.now,
    };
    if (!o.resetPool) return base;
    return {
      ...base,
      home_team_id: fed.has(`${m.id}:home`) ? null : base.home_team_id,
      away_team_id: fed.has(`${m.id}:away`) ? null : base.away_team_id,
      status: m.status === 'live' || m.status === 'completed' ? 'scheduled' : m.status,
      home_score: 0,
      away_score: 0,
      winner_team_id: null,
      current_minute: 0,
      started_at: null,
      completed_at: null,
    };
  });
  const events = o.resetPool
    ? []
    : src.events
        .filter(e => matchIds.has(String(e.match_id)) && teamIds.has(String(e.team_id)))
        .map(e => ({
          ...strip(e),
          id: o.newId(),
          match_id: matchIds.get(String(e.match_id))!,
          team_id: teamIds.get(String(e.team_id))!,
          player_id: ref(playerIds, e.player_id),
          assist_player_id: ref(playerIds, e.assist_player_id),
        }));

  return { teams, wallets, players, members, catalogue, groups, groupTeams, matches, events, ledger, captains };
}
