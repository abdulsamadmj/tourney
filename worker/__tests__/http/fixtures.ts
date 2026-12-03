/**
 * Seed data for the API tests (written with SQL by globalSetup, so tests of existing routes need
 * none of the new endpoints). Security matrix actors (docs/design/MULTI_TENANT.md section 8.2):
 *   A  owns TA (public)       A2 co-admin of TA       B  owns TB (private)
 *   CA captains teamsA[0]     CB captains teamsB[0]
 *   P  platform admin (phase 2, AUTH_PLATFORM_PLAN.md 8.3): organiser account, no tournaments
 * Organisers are seeded the way production looks after 0008 (Google-only): password_hash is the
 * '!no-password' placeholder, the only sign-in row is a linked Google account (sub `sub`, the
 * address `email`), `name` filled in, email not verified. Google sign-in is switched on
 * (platform_settings google_signin = on): it is the only way organisers sign in.
 * Each tournament: settings, a pending auction, 2 teams with wallets, 4 auction-pool players.
 */
import { NO_PASSWORD, makeInvite, placeholderEmail, randomToken, sha256Hex } from '../../auth/invite';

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
  captainA: { userId: string; teamId: string; inviteToken: string };
  captainB: { userId: string; teamId: string; inviteToken: string };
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
    insert('profiles', { id: captainId, display_name: `Captain ${tag}`, email: null, role: 'captain', tournament_id: t.id, created_at: at, updated_at: at });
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
        captain_user_id: i === 1 ? captainId : null,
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
    return { teams, players, captain: { userId: captainId, teamId: teams[0], inviteToken: invite.token } };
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
