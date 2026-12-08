/**
 * Rows for the captain-is-player backfill tests (worker/__tests__/captainBackfill.test.ts on
 * node:sqlite, worker/__tests__/http/captainPlayer.api.ts on the local D1), shaped like the real
 * "SpaceBar Cup" (2026-12-06):
 *
 *   cup   8 teams, each captained by an account whose name matches a pre-registered player on that
 *         team (case and spaces differ for two); 10 captain accounts: the 8 above, "Aiwin Manuel
 *         Benny" (no team, no player) and "Rahul Raj K" (no team; he is a player, sold at auction to
 *         Switch FC). Sales, bids and spent purses exist, so the test can prove they do not move.
 *   edge  the cases the cup does not have: a team captain with no player ("Nobody Player", created),
 *         two same-name players (the one on the captain's team wins), a captain who is only in the
 *         auction pool, a captain whose only same-name player plays for another team.
 *
 * The tournaments, their settings and auctions must exist already (ids given). Names only: no real
 * phone numbers (the +4477009000xx range is reserved for fiction).
 */
export interface CaptainFixtureInput {
  cupId: string;
  cupAuctionId: string;
  edgeId: string;
  at?: string;
}

export interface CaptainFixture {
  sql: string;
  /** Captain account ids by name. */
  captains: Record<string, string>;
  /** Team ids by name. */
  teams: Record<string, string>;
  /** Player ids by name (first of a name; `dupOnTeam` / `dupInPool` for the duplicate pair). */
  players: Record<string, string>;
  dupOnTeam: string;
  dupInPool: string;
}

export const CUP_CAPTAINS: ReadonlyArray<{ team: string; captain: string; player: string }> = [
  { team: 'AJAX Thrikkakara', captain: 'Mohammed Shan', player: 'Mohammed Shan' },
  { team: 'FC Barca', captain: 'Arun Baby', player: 'arun baby' },
  { team: 'FC Coma', captain: 'AlRayyan Arshad', player: '  AlRayyan Arshad ' },
  { team: 'Fc Kaattaadi', captain: 'Kiran', player: 'Kiran' },
  { team: 'Makane FC', captain: 'Ryyan Safar', player: 'Ryyan Safar' },
  { team: 'Mavericks FC', captain: 'Aibel Abraham', player: 'Aibel Abraham' },
  { team: 'Switch FC', captain: 'Achuth S Pai', player: 'Achuth S Pai' },
  { team: 'Team Jasim', captain: 'Jasim CM', player: 'Jasim CM' },
];

/** Fictional numbers: account phone of Mohammed Shan (copied: his player has none), of Arun Baby and his player's own (kept). */
export const PHONES = { shanAccount: '+447700900001', arunAccount: '+447700900002', arunPlayer: '+447700900003', nobodyAccount: '+447700900004' };

const q = (v: string | number | null) => (v === null ? 'NULL' : typeof v === 'number' ? String(v) : `'${v.replace(/'/g, "''")}'`);

export function captainFixtureSql(input: CaptainFixtureInput): CaptainFixture {
  const base = Date.parse(input.at ?? '2026-12-05T10:00:00.000Z');
  let tick = 0;
  /** Strictly increasing timestamps, so "oldest first" is deterministic. */
  const ts = () => new Date(base + tick++ * 1000).toISOString();
  const lines: string[] = [];
  const insert = (table: string, row: Record<string, string | number | null>) =>
    lines.push(`INSERT INTO ${table} (${Object.keys(row).join(', ')}) VALUES (${Object.values(row).map(q).join(', ')});`);
  const uuid = () => crypto.randomUUID();
  const captains: Record<string, string> = {};
  const teams: Record<string, string> = {};
  const players: Record<string, string> = {};

  const account = (tournamentId: string, name: string, phone: string | null = null) => {
    const id = uuid();
    const at = ts();
    insert('auth_users', { id, email: `${id}@captain.invalid`, password_hash: '!no-password', name, created_at: at, updated_at: at });
    insert('profiles', { id, display_name: name, email: null, phone, role: 'captain', tournament_id: tournamentId, created_at: at, updated_at: at });
    captains[name] = id;
    return id;
  };
  const team = (tournamentId: string, name: string, captainId: string | null, spent = 0) => {
    const id = uuid();
    const at = ts();
    insert('teams', { id, tournament_id: tournamentId, name, slug: name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), captain_user_id: captainId, created_at: at, updated_at: at });
    insert('team_wallets', { id: uuid(), tournament_id: tournamentId, team_id: id, allocated_tokens: 1000, spent_tokens: spent, updated_at: at });
    teams[name] = id;
    return id;
  };
  const player = (tournamentId: string, name: string, status: 'pre_registered' | 'auction_pool', phone: string | null = null) => {
    const id = uuid();
    const at = ts();
    insert('players', { id, tournament_id: tournamentId, full_name: name, position: 'MID', registration_status: status, phone, created_at: at, updated_at: at });
    players[name] ??= id;
    return id;
  };
  const member = (tournamentId: string, teamId: string, playerId: string, type: 'pre_registered' | 'auction_acquired', price = 0) =>
    insert('team_members', { id: uuid(), tournament_id: tournamentId, team_id: teamId, player_id: playerId, assignment_type: type, acquisition_price: price, assigned_at: ts() });

  // ---- cup
  const C = input.cupId;
  CUP_CAPTAINS.forEach((row, i) => {
    const phone = row.captain === 'Mohammed Shan' ? PHONES.shanAccount : row.captain === 'Arun Baby' ? PHONES.arunAccount : null;
    const capId = account(C, row.captain, phone);
    const teamId = team(C, row.team, capId, 100 + i * 10);
    const capPlayer = player(C, row.player, 'pre_registered', row.captain === 'Arun Baby' ? PHONES.arunPlayer : null);
    member(C, teamId, capPlayer, 'pre_registered');
    for (let k = 1; k <= 3; k++) member(C, teamId, player(C, `${row.team} squad ${k}`, 'pre_registered'), 'pre_registered');
    // Two sold at auction per team, with a bid each.
    for (let k = 1; k <= 2; k++) {
      const sold = player(C, `${row.team} buy ${k}`, 'auction_pool');
      member(C, teamId, sold, 'auction_acquired', 50);
      insert('auction_players', { id: uuid(), tournament_id: C, player_id: sold, order_index: i * 10 + k, status: 'sold', starting_bid: 50, final_price: 50, winning_team_id: teamId, auctioned_at: ts() });
      insert('bids', { id: uuid(), tournament_id: C, auction_id: input.cupAuctionId, player_id: sold, team_id: teamId, captain_user_id: capId, amount: 50, created_at: ts() });
    }
  });
  // The orphans: Aiwin (no team, no player), Rahul (no team; a player sold to Switch FC).
  account(C, 'Aiwin Manuel Benny');
  account(C, 'Rahul Raj K');
  const rahul = player(C, 'Rahul Raj K', 'auction_pool');
  member(C, teams['Switch FC'], rahul, 'auction_acquired', 80);
  insert('auction_players', { id: uuid(), tournament_id: C, player_id: rahul, order_index: 99, status: 'sold', starting_bid: 50, final_price: 80, winning_team_id: teams['Switch FC'], auctioned_at: ts() });
  insert('bids', { id: uuid(), tournament_id: C, auction_id: input.cupAuctionId, player_id: rahul, team_id: teams['Switch FC'], captain_user_id: captains['Achuth S Pai'], amount: 80, created_at: ts() });
  // Still in the pool, and a same-name decoy for the edge tournament's "Nobody Player".
  for (let k = 1; k <= 3; k++) {
    const p = player(C, `Pool ${k}`, 'auction_pool');
    insert('auction_players', { id: uuid(), tournament_id: C, player_id: p, order_index: 100 + k, status: 'upcoming', starting_bid: 50 });
  }
  player(C, 'Nobody Player', 'auction_pool');

  // ---- edge
  const E = input.edgeId;
  const e1 = team(E, 'Edge One', account(E, 'Nobody Player', PHONES.nobodyAccount));
  const e2 = team(E, 'Edge Two', account(E, 'Dup Name'));
  team(E, 'Edge Three', account(E, 'Pool Guy'));
  team(E, 'Edge Four', account(E, 'Other Team Guy'));
  const dupInPool = player(E, 'Dup Name', 'auction_pool');
  const dupOnTeam = player(E, 'Dup Name', 'pre_registered');
  member(E, e2, dupOnTeam, 'pre_registered');
  const poolGuy = player(E, 'Pool Guy', 'auction_pool');
  insert('auction_players', { id: uuid(), tournament_id: E, player_id: poolGuy, order_index: 1, status: 'upcoming', starting_bid: 50 });
  member(E, e1, player(E, 'Other Team Guy', 'pre_registered'), 'pre_registered');

  return { sql: lines.join('\n'), captains, teams, players, dupOnTeam, dupInPool };
}
