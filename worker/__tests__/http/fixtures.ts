/**
 * Seed data for the API tests (written with SQL by globalSetup, so tests of existing routes need
 * none of the new endpoints). Security matrix actors (docs/design/MULTI_TENANT.md section 8.2):
 *   A  owns TA (public)       A2 co-admin of TA       B  owns TB (private)
 *   CA captains teamsA[0]     CB captains teamsB[0]
 *   (a captain is a player, 0021: "Captain A" is a player on teamsA[0]'s squad with players.is_captain
 *   and the sign-in account players.user_id; no profile)
 *   P  platform admin (phase 2, AUTH_PLATFORM_PLAN.md 8.3): organiser account, no tournaments
 * Organisers are seeded the way production looks after 0008 (Google-only): password_hash is the
 * '!no-password' placeholder, the only sign-in row is a linked Google account (sub `sub`, the
 * address `email`), `name` filled in, email not verified. Google sign-in is switched on
 * (platform_settings google_signin = on): it is the only way organisers sign in.
 * Each tournament: settings, a pending auction, 2 teams with wallets, 4 auction-pool players (plus
 * the captain player on team 1).
 *
 * These rows are written AFTER migration 0021. Before it, globalSetup writes production-shaped rows
 * in the 0020 shape (buildProductionFixtures: captain profiles, teams.captain_user_id, bids, links
 * and sessions of captains, a referee, a player login) that 0021 then migrates, so every API test
 * runs on a database that went through 0021 the way production will.
 */
import { NO_PASSWORD, makeInvite, placeholderEmail, randomToken, sha256Hex } from '../../auth/invite';
import { CUP_CAPTAINS, captainFixtureSql, type CaptainFixture } from '../captainFixture';

export interface Account {
  userId: string;
  email: string;
  /** The Google account id (`sub`) linked to this organiser. */
  sub: string;
}

export interface Fixtures {
  A: Account;
  A2: Account;
  B: Account;
  /** Platform admin (auth_users.platform_role = 'admin'). */
  P: Account;
  TA: { id: string; slug: string };
  TB: { id: string; slug: string };
  teamsA: string[];
  teamsB: string[];
  playersA: string[];
  playersB: string[];
  captainA: { userId: string; teamId: string; inviteToken: string; playerId: string };
  captainB: { userId: string; teamId: string; inviteToken: string; playerId: string };
  /** A tf_session cookie value of A2 opened before phase 2 (row in `sessions`): must keep working. */
  legacyA2Token: string;
}

const q = (v: string | number | null) => (v === null ? 'NULL' : typeof v === 'number' ? String(v) : `'${v.replace(/'/g, "''")}'`);
const uuid = () => crypto.randomUUID();

export async function buildFixtures(): Promise<{ fixtures: Fixtures; sql: string }> {
  const now = new Date();
  const at = now.toISOString();
  const lines: string[] = [];
  const insert = (table: string, row: Record<string, string | number | null>) =>
    lines.push(`INSERT INTO ${table} (${Object.keys(row).join(', ')}) VALUES (${Object.values(row).map(q).join(', ')});`);

  const organiser = (label: string): Account => ({ userId: uuid(), email: `${label}@fixtures.example`, sub: `google-sub-${label}` });
  const A = organiser('owner-a');
  const A2 = organiser('coadmin-a2');
  const B = organiser('owner-b');
  const P = organiser('platform-admin');
  const TA = { id: uuid(), slug: 'alpha-cup' };
  const TB = { id: uuid(), slug: 'bravo-cup' };

  const names = new Map([[A, 'Owner A'], [A2, 'Co-admin A2'], [B, 'Owner B'], [P, 'Platform Admin']]);
  for (const [i, acc] of [A, A2, B, P].entries()) {
    // created_at spaced out so "earliest admin" logic is deterministic.
    const created = new Date(now.getTime() - (10 - i) * 60_000).toISOString();
    const admin = acc === P ? 1 : 0;
    insert('auth_users', {
      id: acc.userId,
      email: acc.email,
      password_hash: NO_PASSWORD,
      email_verified_at: created,
      name: names.get(acc)!,
      is_platform_admin: admin,
      platform_role: admin ? 'admin' : 'user',
      created_at: created,
      updated_at: created,
    });
    insert('auth_accounts', {
      id: `google_${acc.userId}`,
      account_id: acc.sub,
      provider_id: 'google',
      user_id: acc.userId,
      scope: 'openid,email,profile',
      email: acc.email,
      created_at: created,
      updated_at: created,
    });
  }
  insert('platform_settings', { key: 'google_signin', value: '"on"' });
  insert('tournaments', { id: TA.id, name: 'Alpha Cup', slug: TA.slug, status: 'registration', is_public: 1, created_at: at, updated_at: at });
  insert('tournaments', { id: TB.id, name: 'Bravo Cup', slug: TB.slug, status: 'registration', is_public: 0, created_at: at, updated_at: at });
  for (const [acc, name] of [[A, 'Owner A'], [A2, 'Co-admin A2'], [B, 'Owner B'], [P, 'Platform Admin']] as const) {
    insert('profiles', { id: acc.userId, display_name: name, email: acc.email, role: 'admin', created_at: at, updated_at: at });
  }
  insert('tournament_members', { tournament_id: TA.id, user_id: A.userId, role: 'owner', created_at: at });
  insert('tournament_members', { tournament_id: TA.id, user_id: A2.userId, role: 'admin', invited_by: A.userId, created_at: at });
  insert('tournament_members', { tournament_id: TB.id, user_id: B.userId, role: 'owner', created_at: at });

  const perTournament = async (t: { id: string; slug: string }, tag: string) => {
    insert('tournament_settings', { id: uuid(), tournament_id: t.id, created_at: at, updated_at: at });
    insert('auctions', { id: uuid(), tournament_id: t.id, status: 'pending', updated_at: at });
    const captainId = uuid();
    insert('auth_users', { id: captainId, email: placeholderEmail(captainId), password_hash: NO_PASSWORD, name: `Captain ${tag}`, created_at: at, updated_at: at });
    const invite = await makeInvite(captainId, now);
    insert('invites', { id: invite.id, user_id: captainId, token_hash: invite.tokenHash, created_at: invite.createdAt, expires_at: invite.expiresAt });

    const teams: string[] = [];
    for (let i = 1; i <= 2; i++) {
      const teamId = uuid();
      teams.push(teamId);
      insert('teams', {
        id: teamId,
        tournament_id: t.id,
        name: `${tag} Team ${i}`,
        slug: `${tag.toLowerCase()}-team-${i}`,
        created_at: at,
        updated_at: at,
      });
      insert('team_wallets', { id: uuid(), tournament_id: t.id, team_id: teamId, allocated_tokens: 1000, spent_tokens: 0, updated_at: at });
    }
    const players: string[] = [];
    for (let i = 1; i <= 4; i++) {
      const playerId = uuid();
      players.push(playerId);
      insert('players', {
        id: playerId,
        tournament_id: t.id,
        full_name: `${tag} Player ${i}`,
        position: (['GK', 'DEF', 'MID', 'FWD'] as const)[i - 1],
        registration_status: 'auction_pool',
        created_at: at,
        updated_at: at,
      });
      insert('auction_players', { id: uuid(), tournament_id: t.id, player_id: playerId, order_index: i, status: 'upcoming', starting_bid: 50 });
    }
    // The captain: a pre-registered player on team 1 with the sign-in account, then flagged (the
    // 0021 trigger refuses a captain who is on no squad yet).
    const captainPlayer = uuid();
    insert('players', {
      id: captainPlayer,
      tournament_id: t.id,
      full_name: `Captain ${tag}`,
      position: 'ALL_ROUNDER',
      registration_status: 'pre_registered',
      user_id: captainId,
      created_at: at,
      updated_at: at,
    });
    insert('team_members', { id: uuid(), tournament_id: t.id, team_id: teams[0], player_id: captainPlayer, assignment_type: 'captain', acquisition_price: 0, assigned_at: at });
    lines.push(`UPDATE players SET is_captain = 1 WHERE id = ${q(captainPlayer)};`);
    return { teams, players, captain: { userId: captainId, teamId: teams[0], inviteToken: invite.token, playerId: captainPlayer } };
  };

  // An organiser session from before the deploy (tf_session, `sessions` table).
  const legacyA2Token = randomToken();
  insert('sessions', {
    id: await sha256Hex(legacyA2Token),
    user_id: A2.userId,
    created_at: at,
    expires_at: new Date(now.getTime() + 7 * 86_400_000).toISOString(),
    last_seen_at: at,
    ip: 'local',
    user_agent: 'fixtures',
  });

  const a = await perTournament(TA, 'A');
  const b = await perTournament(TB, 'B');
  const fixtures: Fixtures = {
    A,
    A2,
    B,
    P,
    TA,
    TB,
    teamsA: a.teams,
    teamsB: b.teams,
    playersA: a.players,
    playersB: b.players,
    captainA: a.captain,
    captainB: b.captain,
    legacyA2Token,
  };
  return { fixtures, sql: lines.join('\n') + '\n' };
}

/**
 * Production on 2026-12-09, in the 0020 shape, for migration 0021 to migrate (globalSetup writes it
 * after 0001-0020 and before `wrangler d1 migrations apply`): the captain fixture
 * (worker/__tests__/captainFixture.ts) with two 8-team cups, the edge cup, a referee and player
 * logins; every cup captain account with an open sign-in link (a real token, so the tests can sign
 * in with it after 0021) and a session; the 0020 backfill applied; both former captains linked to
 * a player by hand as production has them. One organiser owns the three tournaments.
 */
export interface ProductionFixtures {
  owner: Account;
  cup: { id: string; slug: string };
  bar: { id: string; slug: string };
  edge: { id: string; slug: string };
  fx: Omit<CaptainFixture, 'sql'>;
}

export async function buildProductionFixtures(backfill0020: string): Promise<{ prod: ProductionFixtures; sql: string }> {
  const now = new Date();
  const at = new Date(now.getTime() - 3 * 86_400_000).toISOString();
  const lines: string[] = [];
  const insert = (table: string, row: Record<string, string | number | null>) =>
    lines.push(`INSERT INTO ${table} (${Object.keys(row).join(', ')}) VALUES (${Object.values(row).map(q).join(', ')});`);
  const owner: Account = { userId: uuid(), email: 'prod-owner@fixtures.example', sub: 'google-sub-prod-owner' };
  insert('auth_users', { id: owner.userId, email: owner.email, password_hash: NO_PASSWORD, name: 'Prod Owner', created_at: at, updated_at: at });
  insert('profiles', { id: owner.userId, display_name: 'Prod Owner', email: owner.email, role: 'admin', created_at: at, updated_at: at });
  insert('auth_accounts', { id: `google_${owner.userId}`, account_id: owner.sub, provider_id: 'google', user_id: owner.userId, scope: 'openid,email,profile', email: owner.email, created_at: at, updated_at: at });
  const cup = { id: uuid(), slug: 'spacebar-cup' };
  const bar = { id: uuid(), slug: 'bar-cup' };
  const edge = { id: uuid(), slug: 'edge-cup' };
  const auctions = { cup: uuid(), bar: uuid() };
  for (const [t, name] of [[cup, 'SpaceBar Cup'], [bar, 'Bar Cup'], [edge, 'Edge Cup']] as const) {
    insert('tournaments', { id: t.id, name, slug: t.slug, status: 'auction', is_public: 1, created_at: at, updated_at: at });
    insert('tournament_settings', { id: uuid(), tournament_id: t.id, max_squad_size: 12, created_at: at, updated_at: at });
    insert('tournament_members', { tournament_id: t.id, user_id: owner.userId, role: 'owner', created_at: at });
  }
  insert('auctions', { id: auctions.cup, tournament_id: cup.id, status: 'completed', updated_at: at });
  insert('auctions', { id: auctions.bar, tournament_id: bar.id, status: 'pending', updated_at: at });
  insert('auctions', { id: uuid(), tournament_id: edge.id, status: 'pending', updated_at: at });
  // A real sign-in token for every cup captain account (and both former captains).
  const links = await Promise.all(
    Array.from({ length: 2 * CUP_CAPTAINS.length + 2 + 2 }, async () => {
      const token = randomToken();
      return { token, tokenHash: await sha256Hex(token) };
    }),
  );
  const fx = captainFixtureSql({ cupId: cup.id, cupAuctionId: auctions.cup, edgeId: edge.id, at, matchday: true, second: { id: bar.id, auctionId: auctions.bar }, links });
  const { sql: fixtureSql, ...rest } = fx;
  const strip = (sqlText: string) => sqlText.split('\n').filter(l => !l.trim().startsWith('--')).join('\n');
  const manual = [
    `UPDATE players SET user_id = ${q(fx.captains['Rahul Raj K'])} WHERE tournament_id = ${q(cup.id)} AND full_name = 'Rahul Raj K';`,
    `INSERT INTO players (id, tournament_id, full_name, position, registration_status, user_id, created_at, updated_at) VALUES (${q(uuid())}, ${q(cup.id)}, 'Aiwin Manuel Benny', 'MID', 'pre_registered', ${q(fx.captains['Aiwin Manuel Benny'])}, ${q(at)}, ${q(at)});`,
  ];
  return { prod: { owner, cup, bar, edge, fx: rest }, sql: [lines.join('\n'), fixtureSql, strip(backfill0020), ...manual].join('\n') + '\n' };
}
