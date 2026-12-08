/**
 * Read queries that return the same nested shapes the Supabase selects produced
 * (e.g. teams with `wallet` and `members[].player`), decoded to frontend types.
 * Related rows are fetched with one D1 batch round trip and stitched in JS.
 */
import type {
  Auction,
  AuctionPlayer,
  Bid,
  Match,
  MatchEvent,
  Player,
  Profile,
  StandingsRow,
  Team,
  TeamMember,
  TeamWallet,
  Tournament,
  TournamentSettings,
} from '../../src/types/database.types';
import { decodeRow, stripPrivate, type TableName } from '../schema';

type Row = Record<string, unknown>;

const decodeAll = <T>(table: TableName, rows: Row[]): T[] => rows.map(r => decodeRow<T>(table, r));

const byId = <T extends { id: string }>(list: T[]): Map<string, T> => new Map(list.map(x => [x.id, x]));

/**
 * Whose phone numbers (players.phone, 0011) a response may carry: every player of the tournament
 * ('all': owner, co-admins, platform admins), the players on these teams (their captain), or
 * nobody (null, the default: the public, other captains, the live snapshot). Worked out per
 * request by worker/context.ts phoneScope.
 */
export type PhoneScope = 'all' | { teamIds: readonly string[] } | null;

const phonesFor = (scope: PhoneScope, teamId: string | null | undefined): boolean =>
  scope === 'all' || (!!scope && !!teamId && scope.teamIds.includes(teamId));

/** Player rows decoded with phone kept only when `scope` is not null (callers strip per team). */
const decodePlayers = (rows: Row[], scope: PhoneScope): Player[] =>
  rows.map(r => decodeRow<Player>('players', r, { keepPrivate: scope !== null }));

/** Tournament by id or slug; null when neither is given or nothing matches (never "the first one"). */
export async function findTournament(db: D1Database, opts: { slug?: string; id?: string }): Promise<Tournament | null> {
  let stmt: D1PreparedStatement;
  if (opts.id) stmt = db.prepare('SELECT * FROM tournaments WHERE id = ?').bind(opts.id);
  else if (opts.slug) stmt = db.prepare('SELECT * FROM tournaments WHERE slug = ?').bind(opts.slug);
  else return null;
  const row = await stmt.first<Row>();
  return row ? decodeRow<Tournament>('tournaments', row) : null;
}

/** The only tournament on the platform, or null when there are none or several. */
export async function findOnlyTournament(db: D1Database): Promise<Tournament | null> {
  const { results } = await db.prepare('SELECT * FROM tournaments LIMIT 2').all<Row>();
  return results.length === 1 ? decodeRow<Tournament>('tournaments', results[0]) : null;
}

export async function findSettings(db: D1Database, tournamentId: string): Promise<TournamentSettings | null> {
  const row = await db.prepare('SELECT * FROM tournament_settings WHERE tournament_id = ?').bind(tournamentId).first<Row>();
  return row ? decodeRow<TournamentSettings>('tournament_settings', row) : null;
}

/**
 * Teams with `wallet` (object or null) and `members` (each with `player`). `member.player.phone`
 * only for the teams `phones` allows (PhoneScope; none by default).
 */
export async function listTeams(db: D1Database, filter: { tournamentId?: string; teamId?: string }, phones: PhoneScope = null): Promise<Team[]> {
  const [col, val] = filter.teamId ? ['id', filter.teamId] : ['tournament_id', filter.tournamentId!];
  const teamWhere = `team_id IN (SELECT id FROM teams WHERE ${col} = ?1)`;
  const [teamsRes, walletsRes, membersRes, playersRes] = await db.batch([
    db.prepare(`SELECT * FROM teams WHERE ${col} = ?1 ORDER BY name`).bind(val),
    db.prepare(`SELECT * FROM team_wallets WHERE ${teamWhere}`).bind(val),
    db.prepare(`SELECT * FROM team_members WHERE ${teamWhere} ORDER BY assigned_at, rowid`).bind(val),
    db.prepare(`SELECT * FROM players WHERE id IN (SELECT player_id FROM team_members WHERE ${teamWhere})`).bind(val),
  ]);
  const teams = decodeAll<Team>('teams', teamsRes.results as Row[]);
  const wallets = decodeAll<TeamWallet>('team_wallets', walletsRes.results as Row[]);
  const members = decodeAll<TeamMember>('team_members', membersRes.results as Row[]);
  const players = byId(decodePlayers(playersRes.results as Row[], phones));
  const walletByTeam = new Map(wallets.map(w => [w.team_id, w]));
  return teams.map(t => {
    const keep = phonesFor(phones, t.id);
    return {
      ...t,
      wallet: walletByTeam.get(t.id) ?? undefined,
      members: members
        .filter(m => m.team_id === t.id)
        .map(m => {
          const player = players.get(m.player_id);
          return { ...m, player: player && !keep ? stripPrivate('players', player) : player };
        }),
    };
  });
}

/** Players by rating. `phone` only for the players `phones` allows (PhoneScope; none by default). */
export async function listPlayers(db: D1Database, tournamentId: string, phones: PhoneScope = null): Promise<Player[]> {
  const all = db.prepare('SELECT * FROM players WHERE tournament_id = ?1 ORDER BY rating DESC, full_name').bind(tournamentId);
  if (phones === null || phones === 'all') return decodePlayers((await all.all<Row>()).results, phones);
  // A captain's scope: which team each player is on.
  const [playersRes, squadRes] = await db.batch([all, db.prepare('SELECT player_id, team_id FROM team_members WHERE tournament_id = ?1').bind(tournamentId)]);
  const teamOf = new Map((squadRes.results as { player_id: string; team_id: string }[]).map(r => [r.player_id, r.team_id]));
  return decodePlayers(playersRes.results as Row[], phones).map(p => (phonesFor(phones, teamOf.get(p.id)) ? p : stripPrivate('players', p)));
}

export async function getAuction(db: D1Database, tournamentId: string): Promise<Auction | null> {
  const row = await db.prepare('SELECT * FROM auctions WHERE tournament_id = ?').bind(tournamentId).first<Row>();
  if (!row) return null;
  const auction = decodeRow<Auction>('auctions', row);
  const [player, team] = await db.batch([
    db.prepare('SELECT * FROM players WHERE id = ?').bind(auction.current_player_id),
    db.prepare('SELECT * FROM teams WHERE id = ?').bind(auction.current_bidder_team_id),
  ]);
  const p = (player.results as Row[])[0];
  const t = (team.results as Row[])[0];
  return {
    ...auction,
    current_player: p ? decodeRow<Player>('players', p) : undefined,
    current_bidder_team: t ? decodeRow<Team>('teams', t) : undefined,
  };
}

export async function listAuctionPlayers(db: D1Database, tournamentId: string): Promise<AuctionPlayer[]> {
  const [apRes, playersRes, teamsRes] = await db.batch([
    db.prepare('SELECT * FROM auction_players WHERE tournament_id = ?1 ORDER BY order_index, rowid').bind(tournamentId),
    db.prepare('SELECT * FROM players WHERE id IN (SELECT player_id FROM auction_players WHERE tournament_id = ?1)').bind(tournamentId),
    db.prepare('SELECT * FROM teams WHERE tournament_id = ?1').bind(tournamentId),
  ]);
  const players = byId(decodeAll<Player>('players', playersRes.results as Row[]));
  const teams = byId(decodeAll<Team>('teams', teamsRes.results as Row[]));
  return decodeAll<AuctionPlayer>('auction_players', apRes.results as Row[]).map(ap => ({
    ...ap,
    player: players.get(ap.player_id),
    winning_team: ap.winning_team_id ? teams.get(ap.winning_team_id) : undefined,
  }));
}

/** Newest first, with `team` and a public slice of the bidder's profile as `captain`. */
export async function listBids(db: D1Database, auctionId: string, limit: number): Promise<Bid[]> {
  const { results } = await db
    .prepare(
      `SELECT b.*, p.display_name AS c__display_name, p.avatar_url AS c__avatar_url
         FROM bids b LEFT JOIN profiles p ON p.id = b.captain_user_id
        WHERE b.auction_id = ?1
        ORDER BY b.created_at DESC, b.rowid DESC
        LIMIT ?2`,
    )
    .bind(auctionId, limit)
    .all<Row>();
  const teamIds = [...new Set(results.map(r => String(r.team_id)))];
  const teams = teamIds.length
    ? byId(
        decodeAll<Team>(
          'teams',
          (await db.prepare(`SELECT * FROM teams WHERE id IN (${teamIds.map(() => '?').join(',')})`).bind(...teamIds).all<Row>())
            .results,
        ),
      )
    : new Map<string, Team>();
  return results.map(r => {
    const { c__display_name, c__avatar_url, ...bidRow } = r;
    const bid = decodeRow<Bid>('bids', bidRow);
    return {
      ...bid,
      team: teams.get(bid.team_id),
      captain: bid.captain_user_id
        ? ({ id: bid.captain_user_id, display_name: c__display_name, avatar_url: c__avatar_url } as Profile)
        : undefined,
    };
  });
}

/**
 * Matches with home/away/winner teams and events (each with `player` and `team`). The teams carry
 * `members` (each with `player`, phone stripped): the match scorer lists them to pick the scorer.
 */
export async function listMatches(db: D1Database, filter: { tournamentId?: string; matchId?: string }): Promise<Match[]> {
  const where = filter.matchId ? 'id = ?1' : 'tournament_id = ?1';
  const val = filter.matchId ?? filter.tournamentId!;
  const tournamentOf = `SELECT tournament_id FROM matches WHERE ${where}`;
  const [matchesRes, eventsRes, teamsRes, playersRes, membersRes] = await db.batch([
    db.prepare(`SELECT * FROM matches WHERE ${where} ORDER BY match_number, rowid`).bind(val),
    db.prepare(`SELECT * FROM match_events WHERE match_id IN (SELECT id FROM matches WHERE ${where}) ORDER BY minute, created_at, rowid`).bind(val),
    db.prepare(`SELECT * FROM teams WHERE tournament_id IN (${tournamentOf})`).bind(val),
    db
      .prepare(
        `SELECT * FROM players WHERE id IN (
           SELECT player_id FROM match_events WHERE match_id IN (SELECT id FROM matches WHERE ${where})
           UNION SELECT assist_player_id FROM match_events WHERE match_id IN (SELECT id FROM matches WHERE ${where})
           UNION SELECT player_id FROM team_members WHERE tournament_id IN (${tournamentOf}))`,
      )
      .bind(val),
    db.prepare(`SELECT * FROM team_members WHERE tournament_id IN (${tournamentOf}) ORDER BY assigned_at, rowid`).bind(val),
  ]);
  const players = byId(decodeAll<Player>('players', playersRes.results as Row[]));
  const members = decodeAll<TeamMember>('team_members', membersRes.results as Row[]);
  const teams = byId(decodeAll<Team>('teams', teamsRes.results as Row[]));
  const squads = new Map(
    [...teams.values()].map(t => [t.id, { ...t, members: members.filter(m => m.team_id === t.id).map(m => ({ ...m, player: players.get(m.player_id) })) }]),
  );
  const events = decodeAll<MatchEvent>('match_events', eventsRes.results as Row[]).map(e => ({
    ...e,
    player: e.player_id ? players.get(e.player_id) : undefined,
    assist_player: e.assist_player_id ? players.get(e.assist_player_id) : undefined,
    team: e.team_id ? teams.get(e.team_id) : undefined,
  }));
  const team = (id: string | null) => (id ? teams.get(id) : undefined);
  const squad = (id: string | null) => (id ? squads.get(id) : undefined);
  return decodeAll<Match>('matches', matchesRes.results as Row[]).map(m => ({
    ...m,
    home_team: squad(m.home_team_id),
    away_team: squad(m.away_team_id),
    winner_team: team(m.winner_team_id),
    events: events.filter(e => e.match_id === m.id),
  }));
}

export async function getStandings(db: D1Database, tournamentId: string): Promise<StandingsRow[]> {
  const { results } = await db
    .prepare(
      `SELECT * FROM tournament_standings_view WHERE tournament_id = ?
        ORDER BY points DESC, goal_difference DESC, goals_for DESC, team_name`,
    )
    .bind(tournamentId)
    .all<StandingsRow>();
  return results;
}

/**
 * Captain accounts bound to one tournament (profiles.tournament_id), phone included: for the
 * tournament's admins only (GET /api/captains checks the role). Name and phone are the linked
 * player's (players.user_id, 0020) when there is one; `player_id` says which.
 */
export async function listCaptains(db: D1Database, tournamentId: string): Promise<Profile[]> {
  const { results } = await db
    .prepare(
      `SELECT p.id, ${captainNameSql('p')} AS display_name, p.email, p.avatar_url, p.role, p.created_at, p.updated_at, p.tournament_id,
              ${captainPhoneSql('p')} AS phone, lp.id AS player_id
         FROM profiles p ${CAPTAIN_PLAYER_JOIN('p')}
        WHERE p.role = 'captain' AND p.tournament_id = ? ORDER BY display_name`,
    )
    .bind(tournamentId)
    .all<Row>();
  return results.map(r => decodeRow<Profile>('profiles', r, { keepPrivate: true }));
}

/**
 * The player behind captain account `alias` (0020: players.user_id), joined as `lp`. One at most
 * (unique index). Pair with captainNameSql / captainPhoneSql.
 */
export const CAPTAIN_PLAYER_JOIN = (alias: string) => `LEFT JOIN players lp ON lp.user_id = ${alias}.id`;

/** A captain's name: the linked player's (CAPTAIN_PLAYER_JOIN), else the account's. */
export const captainNameSql = (alias: string) => `COALESCE(lp.full_name, ${alias}.display_name)`;

/**
 * A captain's WhatsApp number (needs CAPTAIN_PLAYER_JOIN). Linked to a player: the player's number,
 * the only one (null when the player has none). Not linked (an account from before 0020, or one
 * that captains no team): the account's own number (profiles.phone), else the number on the
 * unlinked player of the same tournament with the same name, as before 0020. Admin-only queries
 * use this (players' numbers are already visible to admins).
 */
export function captainPhoneSql(alias: string): string {
  return `CASE WHEN lp.id IS NOT NULL THEN lp.phone ELSE COALESCE(NULLIF(${alias}.phone, ''), (SELECT pl.phone FROM players pl
            WHERE pl.tournament_id = ${alias}.tournament_id AND pl.user_id IS NULL AND pl.phone IS NOT NULL AND pl.phone <> ''
              AND lower(trim(pl.full_name)) = lower(trim(${alias}.display_name))
            ORDER BY pl.created_at LIMIT 1)) END`;
}

/**
 * A profile with its phone: only for the account itself (the session payload). A captain linked to
 * a player gets the player's name and number (the captain sees their own squad's numbers anyway).
 */
export async function getProfile(db: D1Database, userId: string): Promise<Profile | null> {
  const row = await db
    .prepare(`SELECT p.*, lp.id AS lp__id, lp.full_name AS lp__name, lp.phone AS lp__phone FROM profiles p ${CAPTAIN_PLAYER_JOIN('p')} WHERE p.id = ?`)
    .bind(userId)
    .first<Row>();
  if (!row) return null;
  const { lp__id, lp__name, lp__phone, ...profileRow } = row;
  const profile = decodeRow<Profile>('profiles', profileRow, { keepPrivate: true });
  if (profile.role !== 'captain') return profile;
  return lp__id
    ? { ...profile, display_name: String(lp__name), phone: (lp__phone as string | null) ?? null, player_id: String(lp__id) }
    : { ...profile, player_id: null };
}

export async function findCaptainTeam(db: D1Database, userId: string): Promise<Team | null> {
  const row = await db.prepare('SELECT * FROM teams WHERE captain_user_id = ? ORDER BY created_at LIMIT 1').bind(userId).first<Row>();
  return row ? decodeRow<Team>('teams', row) : null;
}
