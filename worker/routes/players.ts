/**
 * Player module (docs/design/MATCHDAY.md; src/lib/matchday/contract.ts): player sign-in links, the
 * one thing a player may change (their own photo), and match stats.
 *
 *   GET    /api/admin/player-links?tournament_id=   owner / co-admin: link status per player
 *   POST   /api/admin/players/:id/login-link        owner / co-admin: a sign-in link for the player
 *                                                   (makes their account on first use; earlier links
 *                                                   keep working, at most MAX_PLAYER_LINKS active)
 *   DELETE /api/admin/players/:id/login-link        owner / co-admin: every link stops working, the
 *                                                   player's sessions end
 *   POST   /api/player/photo                        the signed-in player: raw image body (like
 *                                                   POST /api/media/:bucket), stored and set as THEIR
 *                                                   players.photo_url. Nothing else is writable.
 *   GET    /api/tournaments/:id/player-stats        public (tournament visibility): PlayerStats per player
 *
 * A player account (0019 player_accounts) is an auth_users row with a placeholder email, no
 * password and no profile, linked to one players row. It signs in through the captains' invite
 * machinery (/invite#<token>, invites + sessions tables) and lands on /t/<slug>/me. With no profile
 * it is Actor role 'player': no tournament role, so every admin and captain route refuses it
 * (requireTournamentRole, scopedActor, requireOrganiser, the AuctionRoom), and it never sees phones.
 *
 * A captain is a player (0020, docs/design/CAPTAIN_AS_PLAYER.md). One person, one account: a player
 * linked to a captain account (players.user_id, kept after the captaincy ends) never gets a player
 * login of their own. For them the link routes work on that captain account instead ("Captain
 * link" on the Players page: the same invites as the Captains page; revoke signs them out as
 * captain too), and the session of a captain account linked to a player carries the player
 * (SessionPayload.player, Actor.player), so the captain reaches /t/<slug>/me and changes their own
 * photo like any player. Making a player with a login captain converts the login into the captain
 * account (worker/routes/captains.ts captainPlan).
 *
 * Links are bearer tokens: never logged. Routes on one player answer 404 when the caller does not
 * manage the player's tournament (ids of other tournaments cannot be probed).
 */
import { INSERT_INVITES_SQL, NO_PASSWORD, inviteJson, inviteState, inviteUrl, makeInvite, placeholderEmail, type InviteRow } from '../auth/invite';
import { blockedByDisable, notify, requireTournamentRole, requireUser, roleAtLeast, tournamentRole, visibleTournament, type Ctx } from '../context';
import { HttpError, json, notFound, nowIso } from '../http';
import { enforceRate, type RateRule } from '../limits';
import { decodeRow } from '../schema';
import { storeImage } from './media';
import { queryTournamentId } from './tournaments';
import { computePlayerStats, parseLineupRow, type StatsEvent, type StatsLineup, type StatsMatch } from '../../src/lib/matchday/stats';
import type { PlayerStats } from '../../src/lib/matchday/contract';
import type { PlayerSession } from '../../src/types/tenancy';
import type { Player } from '../../src/types/database.types';

/** Active links a player may hold at once; a new one past this retires the oldest (sessions stay). */
export const MAX_PLAYER_LINKS = 5;
/** Photo changes per player per hour (each one is an upload counted against the media quota). */
export const PLAYER_PHOTOS_PER_HOUR = 12;

const photoRateRule = (playerId: string): RateRule => ({
  bucket: 'player_photo',
  key: playerId,
  max: PLAYER_PHOTOS_PER_HOUR,
  windowSec: 3600,
  message: 'Too many photo changes. Try again in an hour.',
});

/* ------------------------------------------------------------------ session helpers */

/**
 * SessionPayload.player: for a profile-less account its player login (0019), for a captain account
 * the player linked to it (0020 players.user_id). Null when there is none (or the table / column is
 * not there yet).
 */
export async function playerSessionInfo(db: D1Database, userId: string, via: 'login' | 'captain' = 'login'): Promise<PlayerSession | null> {
  try {
    const source = via === 'login' ? 'player_accounts a JOIN players pl ON pl.id = a.player_id' : 'players pl';
    const account = via === 'login' ? 'a.user_id' : 'pl.user_id';
    const row = await db
      .prepare(
        `SELECT pl.id AS player_id, pl.full_name, pl.photo_url,
                (SELECT tm.team_id FROM team_members tm WHERE tm.player_id = pl.id AND tm.tournament_id = pl.tournament_id) AS team_id,
                t.id AS tournament_id, t.slug, t.name
           FROM ${source} JOIN tournaments t ON t.id = pl.tournament_id
          WHERE ${account} = ?`,
      )
      .bind(userId)
      .first<{ player_id: string; full_name: string; photo_url: string | null; team_id: string | null; tournament_id: string; slug: string; name: string }>();
    if (!row) return null;
    return {
      player_id: row.player_id,
      full_name: row.full_name,
      photo_url: row.photo_url,
      team_id: row.team_id,
      tournament: { id: row.tournament_id, slug: row.slug, name: row.name },
    };
  } catch {
    return null;
  }
}

/** Where a player lands after their link: their home in the tournament. */
export async function playerLanding(db: D1Database, tournamentId: string): Promise<string> {
  const t = await db.prepare('SELECT slug FROM tournaments WHERE id = ?').bind(tournamentId).first<{ slug: string }>();
  return t ? `/t/${encodeURIComponent(t.slug)}/me` : '/';
}

/* ------------------------------------------------------------------ admin: links */

interface ManagedPlayer {
  id: string;
  full_name: string;
  tournament_id: string;
  team_name: string | null;
  /** The player login (0019 player_accounts), if any. */
  user_id: string | null;
  /** The captain account linked to the player (0020 players.user_id), if any: it is their account. */
  captain_user_id: string | null;
}

/** A player of a tournament the caller manages, with their account if any. 401 signed out, 404 otherwise. */
async function managedPlayer(c: Ctx, playerId: string): Promise<ManagedPlayer> {
  requireUser(c);
  const row = await c.env.DB.prepare(
    `SELECT p.id, p.full_name, p.tournament_id, t.name AS team_name, a.user_id, p.user_id AS captain_user_id
       FROM players p
       LEFT JOIN team_members tm ON tm.player_id = p.id AND tm.tournament_id = p.tournament_id
       LEFT JOIN teams t ON t.id = tm.team_id
       LEFT JOIN player_accounts a ON a.player_id = p.id
      WHERE p.id = ?`,
  )
    .bind(playerId)
    .first<ManagedPlayer>();
  if (!row || !roleAtLeast(tournamentRole(c, row.tournament_id), 'admin')) throw notFound('Player not found');
  requireTournamentRole(c, row.tournament_id, 'admin'); // 403 tournament_disabled
  return row;
}

/**
 * The player's account: their captain account (0020) when they have one, else their player login,
 * else a new player login (placeholder email, no password, no profile). A login is never made for a
 * player linked to a captain account, even in a race with Make captain.
 */
async function ensureAccount(c: Ctx, player: ManagedPlayer): Promise<string> {
  if (player.captain_user_id) return player.captain_user_id;
  if (player.user_id) return player.user_id;
  const db = c.env.DB;
  const userId = crypto.randomUUID();
  const now = nowIso();
  const [, linked] = await db.batch([
    db
      .prepare('INSERT INTO auth_users (id, email, password_hash, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
      .bind(userId, placeholderEmail(userId), NO_PASSWORD, player.full_name.slice(0, 120), now, now),
    db
      .prepare(
        `INSERT OR IGNORE INTO player_accounts (player_id, user_id, tournament_id, created_by, created_at)
         SELECT ?1, ?2, ?3, ?4, ?5 WHERE NOT EXISTS (SELECT 1 FROM players WHERE id = ?1 AND user_id IS NOT NULL)`,
      )
      .bind(player.id, userId, player.tournament_id, c.session?.actor.userId ?? null, now),
  ]);
  if (linked.meta.changes === 1) return userId;
  // Another admin made it (or made the player captain) in between: drop ours (it has no link row), use theirs.
  await db.prepare('DELETE FROM auth_users WHERE id = ?').bind(userId).run();
  const row = await db
    .prepare('SELECT COALESCE(pl.user_id, a.user_id) AS user_id FROM players pl LEFT JOIN player_accounts a ON a.player_id = pl.id WHERE pl.id = ?')
    .bind(player.id)
    .first<{ user_id: string | null }>();
  if (!row?.user_id) throw new HttpError(409, 'The player changed while making the link. Try again.', 'conflict');
  return row.user_id;
}

export interface PlayerLink {
  player_id: string;
  display_name: string;
  team_name: string | null;
  url: string;
  expires_at: string;
  /** 'captain': the player's captain account (0020); the link signs them in as captain and to their page. */
  kind: 'player' | 'captain';
}

/** POST /api/admin/players/:id/login-link: a new sign-in link (nobody signed out; the oldest beyond MAX_PLAYER_LINKS retire). */
export async function shareLink(c: Ctx, p: Record<string, string>): Promise<Response> {
  const player = await managedPlayer(c, p.id);
  const userId = await ensureAccount(c, player);
  const db = c.env.DB;
  const invite = await makeInvite(userId);
  await db.batch([
    db.prepare(INSERT_INVITES_SQL).bind(JSON.stringify([inviteJson(invite)])),
    db
      .prepare(
        `UPDATE invites SET revoked_at = ?1
          WHERE user_id = ?2 AND revoked_at IS NULL
            AND id NOT IN (SELECT id FROM invites WHERE user_id = ?2 AND revoked_at IS NULL AND expires_at > ?1
                            ORDER BY created_at DESC, id DESC LIMIT ?3)`,
      )
      .bind(invite.createdAt, userId, MAX_PLAYER_LINKS),
  ]);
  const link: PlayerLink = {
    player_id: player.id,
    display_name: player.full_name,
    team_name: player.team_name,
    url: inviteUrl(c.url.origin, invite.token),
    expires_at: invite.expiresAt,
    kind: player.captain_user_id ? 'captain' : 'player',
  };
  return json(link, 201);
}

/**
 * DELETE /api/admin/players/:id/login-link: every link stops working and the player's sessions end.
 * For a player with a captain account that is the captain account (as Revoke on the Captains page).
 */
export async function revokeLink(c: Ctx, p: Record<string, string>): Promise<Response> {
  const player = await managedPlayer(c, p.id);
  const account = player.captain_user_id ?? player.user_id;
  if (!account) return json({ success: true, revoked: 0, sessions_ended: 0 });
  const db = c.env.DB;
  const [revoked, ended] = await db.batch([
    db.prepare('UPDATE invites SET revoked_at = ? WHERE revoked_at IS NULL AND user_id = ?').bind(nowIso(), account),
    db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(account),
  ]);
  return json({ success: true, revoked: revoked.meta.changes, sessions_ended: ended.meta.changes });
}

export interface PlayerLinkStatus {
  player_id: string;
  /** 'captain': the player's captain account (0020) is their account. */
  kind: 'player' | 'captain';
  active_sessions: number;
  invite: {
    state: 'active' | 'revoked' | 'expired';
    created_at: string;
    expires_at: string;
    last_used_at: string | null;
    use_count: number;
  } | null;
}

/**
 * The tournament's player accounts (bind ?1 = tournament id): player logins (0019) and the captain
 * accounts linked to players (0020). A player has at most one of the two.
 */
const ACCOUNTS_SQL = `SELECT player_id, user_id, 'player' AS kind FROM player_accounts WHERE tournament_id = ?1
   UNION ALL SELECT id, user_id, 'captain' FROM players WHERE tournament_id = ?1 AND user_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM player_accounts x WHERE x.player_id = players.id)`;

/** GET /api/admin/player-links?tournament_id=: players with an account, their latest link and active sessions. */
export async function links(c: Ctx): Promise<Response> {
  requireUser(c);
  const tournamentId = queryTournamentId(c);
  requireTournamentRole(c, tournamentId, 'admin');
  const db = c.env.DB;
  const now = nowIso();
  const [accounts, invites, sessions] = await db.batch([
    db.prepare(ACCOUNTS_SQL).bind(tournamentId),
    db
      .prepare(
        `SELECT i.id, i.user_id, i.created_at, i.expires_at, i.revoked_at, i.last_used_at, i.use_count
           FROM invites i JOIN (${ACCOUNTS_SQL}) a ON a.user_id = i.user_id
          ORDER BY i.created_at DESC`,
      )
      .bind(tournamentId),
    db
      .prepare(
        `SELECT s.user_id, COUNT(*) AS n FROM sessions s JOIN (${ACCOUNTS_SQL}) a ON a.user_id = s.user_id
          WHERE s.expires_at > ?2 GROUP BY s.user_id`,
      )
      .bind(tournamentId, now),
  ]);
  const latest = new Map<string, InviteRow>();
  for (const i of invites.results as unknown as InviteRow[]) if (!latest.has(i.user_id)) latest.set(i.user_id, i);
  const sessionCount = new Map((sessions.results as { user_id: string; n: number }[]).map(r => [r.user_id, r.n]));
  const at = Date.now();
  return json(
    (accounts.results as { player_id: string; user_id: string; kind: 'player' | 'captain' }[]).map((a): PlayerLinkStatus => {
      const inv = latest.get(a.user_id);
      return {
        player_id: a.player_id,
        kind: a.kind,
        active_sessions: sessionCount.get(a.user_id) ?? 0,
        invite: inv
          ? { state: inviteState(inv, at), created_at: inv.created_at, expires_at: inv.expires_at, last_used_at: inv.last_used_at, use_count: inv.use_count }
          : null,
      };
    }),
  );
}

/* ------------------------------------------------------------------ player: own photo */

/**
 * POST /api/player/photo: the signed-in player's new photo (raw JPG / PNG / WebP body with a
 * Content-Length, already square-cropped and resized by the browser). Stored like any player photo
 * (quota, the tournament's own bucket when connected), then set as the player's photo_url. Only a
 * player account can call it, and only for itself: the player id comes from the session, never the
 * request. A captain linked to a player (0020) is that player and may change their own photo too.
 * 403 `player_only` for everyone else (admins change photos on the Players page).
 */
export async function photo(c: Ctx): Promise<Response> {
  const actor = requireUser(c);
  const me = actor.role === 'player' || actor.role === 'captain' ? (actor.player ?? null) : null;
  if (!me) throw new HttpError(403, 'Only a signed-in player can change their photo here.', 'player_only');
  if (blockedByDisable(actor, me.tournamentId)) throw new HttpError(403, 'This tournament has been disabled by the platform.', 'tournament_disabled');
  await enforceRate(c, [photoRateRule(me.playerId)]);
  const stored = await storeImage(c, 'player-photos', me.tournamentId, actor.userId);
  const { url } = (await stored.json()) as { url: string };
  const db = c.env.DB;
  const updated = await db
    .prepare('UPDATE players SET photo_url = ?, updated_at = ? WHERE id = ? AND tournament_id = ? RETURNING *')
    .bind(url, nowIso(), me.playerId, me.tournamentId)
    .first<Record<string, unknown>>();
  if (!updated) throw notFound('Player not found');
  notify(c, me.tournamentId, 'auction', 'player');
  return json({ photo_url: url, player: decodeRow<Player>('players', updated) });
}

/* ------------------------------------------------------------------ public: stats */

/** Lineups (0018 match_lineups) when the table exists; [] before it is applied or if its shape differs. */
async function loadLineups(db: D1Database, tournamentId: string): Promise<StatsLineup[]> {
  try {
    const { results } = await db
      .prepare('SELECT * FROM match_lineups WHERE match_id IN (SELECT id FROM matches WHERE tournament_id = ?)')
      .bind(tournamentId)
      .all<Record<string, unknown>>();
    return results.map(parseLineupRow).filter((l): l is StatsLineup => !!l);
  } catch {
    return [];
  }
}

/** Every player's stats in a tournament (read straight from D1: works with the 0001 and 0017 event columns). */
export async function tournamentStats(db: D1Database, tournamentId: string): Promise<PlayerStats[]> {
  const [matches, events, members, players] = await db.batch([
    db
      .prepare(
        `SELECT id, status, home_team_id, away_team_id, home_score, away_score, winner_team_id, home_pens, away_pens, scheduled_at, match_number
           FROM matches WHERE tournament_id = ?`,
      )
      .bind(tournamentId),
    db.prepare('SELECT * FROM match_events WHERE match_id IN (SELECT id FROM matches WHERE tournament_id = ?)').bind(tournamentId),
    db.prepare('SELECT player_id, team_id FROM team_members WHERE tournament_id = ?').bind(tournamentId),
    db.prepare('SELECT id FROM players WHERE tournament_id = ?').bind(tournamentId),
  ]);
  const lineups = await loadLineups(db, tournamentId);
  const ids = new Set((players.results as { id: string }[]).map(r => r.id));
  return computePlayerStats({
    matches: matches.results as unknown as StatsMatch[],
    events: events.results as unknown as StatsEvent[],
    members: members.results as { player_id: string; team_id: string }[],
    lineups,
    playerIds: [...ids],
  }).filter(s => ids.has(s.player_id));
}

/** GET /api/tournaments/:id/player-stats: {stats: PlayerStats[]} for every player of the tournament. */
export async function stats(c: Ctx, p: Record<string, string>): Promise<Response> {
  await visibleTournament(c, p.id);
  return json({ stats: await tournamentStats(c.env.DB, p.id) }, 200, { 'cache-control': 'no-store' });
}
