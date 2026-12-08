/**
 * POST /api/tournaments/:id/duplicate {name, slug?, reset_pool} -> 201 TournamentBundle of the copy.
 *
 * Who: the tournament's owner or a platform admin (co-admins 403, captains 403, signed out 401).
 * The caller owns the copy, so the per-account cap (403 quota_tournaments), the daily create rate
 * and the slug rules (400 bad_request, 409 slug_taken with a suggestion) apply as for a new
 * tournament. Without a slug, the first free variant of the name's slug is used.
 *
 * Copied (new ids, every reference remapped; rows: src/lib/tournament/duplicate.ts):
 *   tournament row (new name / slug, created now; media counters and platform disable not copied;
 *   a reset copy past registration goes back to `registration`), settings with extra_settings
 *   (theme, soundboard), teams, wallets, players, squads, the auction catalogue, groups, fixtures
 *   and (exact copy only) match events; the auction's clock and automation settings.
 *   Co-admins: every other member of the original (its owner too, when a platform admin duplicates)
 *   becomes a co-admin of the copy, within the co-admin and per-account membership caps.
 *   Captains (0021: a player with players.is_captain): a copied player who stays on their copied
 *   squad stays its captain, with a NEW sign-in account (no link yet: the organiser shares fresh
 *   links from the copy's Captains page). Sign-in accounts are never copied: the original's links
 *   keep opening the original only, and other copied players get an account when a link is made.
 *   Media: photo / logo / banner URLs are reused (no bytes copied); deleting the original keeps
 *   the objects the copy still shows (tenants.ts deleteTournament).
 *   Soundboard: the pads' sounds (per-tournament R2 keys) are copied with get + put, at most
 *   MAX_DUPLICATE_SOUND_COPIES files (2 subrequests each); pads beyond that, or whose sound is
 *   missing, are left off the copy's board.
 * Not copied: the auction session (the copy's is pending, nobody in the ring, phase `auction`),
 *   bids, token history (each purse starts with an initial_allocation entry, plus one auction_spend
 *   entry for what an exact copy already spent), sessions, invite links, rate events, audit rows,
 *   narration clips, storage settings (bring-your-own bucket).
 *
 * Cost: one D1 batch to read, one to write (plus the limits / rate / slug lookups), and the sound
 * copies; well inside 50 subrequests. The row work is a few hundred small objects.
 */
import type { Tournament, TournamentSettings } from '../../src/types/database.types';
import type { TournamentBundle } from '../../src/types/tenancy';
import { duplicateData, duplicateStatus, type Row } from '../../src/lib/tournament/duplicate';
import { slugFromName, slugProblem, suggestSlug } from '../../src/lib/tournament/slug';
import { SOUNDBOARD_SETTINGS_KEY, soundFileOf, soundPath, soundboardOf } from '../../src/lib/tournament/soundboard';
import { WRAPPED_SETTINGS_KEY } from '../../src/lib/tournament/wrappedSettings';
import { NO_PASSWORD, placeholderEmail } from '../auth/invite';
import { requireTournamentRole, requireUser, type Ctx } from '../context';
import { HttpError, badRequest, json, notFound, readJson } from '../http';
import {
  MAX_CO_ADMINS_PER_TOURNAMENT,
  MAX_DUPLICATE_SOUND_COPIES,
  MAX_MEMBERSHIPS_PER_ACCOUNT,
  effectiveLimits,
  enforceRate,
  tournamentCreateRateRule,
} from '../limits';
import { decodeRow } from '../schema';
import { slugTaken, takenSlugs } from './tenants';
import { OG_SETTINGS_KEY } from '../../src/lib/og/contract';

const NAME_MAX = 120;

/** INSERT of `rows` from one JSON parameter; columns = every key any row has. Null when there are no rows. */
function bulkInsert(db: D1Database, table: string, rows: Row[]): D1PreparedStatement | null {
  if (!rows.length) return null;
  const columns = [...new Set(rows.flatMap(r => Object.keys(r)))];
  const select = columns.map(c => `json_extract(value, '$.${c}')`).join(', ');
  return db.prepare(`INSERT INTO ${table} (${columns.join(', ')}) SELECT ${select} FROM json_each(?)`).bind(JSON.stringify(rows));
}

function parseBody(raw: Record<string, unknown>): { name: string; slug: string | null; resetPool: boolean } {
  for (const key of Object.keys(raw)) {
    if (!['name', 'slug', 'reset_pool'].includes(key)) throw badRequest(`${key} is not a known field`, { field: key });
  }
  const name = typeof raw.name === 'string' ? raw.name.trim() : '';
  if (!name) throw badRequest('Give the copy a name.', { field: 'name' });
  if (name.length > NAME_MAX) throw badRequest(`The name can be at most ${NAME_MAX} characters.`, { field: 'name' });
  let slug: string | null = null;
  if (raw.slug !== undefined && raw.slug !== null && raw.slug !== '') {
    const problem = slugProblem(raw.slug);
    if (problem === 'reserved') throw badRequest(`"${String(raw.slug)}" is reserved. Pick another link.`, { field: 'slug', reason: 'reserved' });
    if (problem) {
      throw badRequest('Links use 3-40 lowercase letters, digits and single hyphens, and start and end with a letter or digit.', { field: 'slug', reason: 'invalid' });
    }
    slug = raw.slug as string;
  }
  if (raw.reset_pool !== undefined && typeof raw.reset_pool !== 'boolean') throw badRequest('reset_pool must be true or false', { field: 'reset_pool' });
  return { name, slug, resetPool: raw.reset_pool === true };
}

const parseJson = (v: unknown): Record<string, unknown> => {
  if (typeof v !== 'string') return {};
  try {
    const out = JSON.parse(v) as unknown;
    return out && typeof out === 'object' && !Array.isArray(out) ? (out as Record<string, unknown>) : {};
  } catch {
    return {};
  }
};

/**
 * Copies the sounds of the board's pads to the new tournament's prefix (get + put, at most
 * MAX_DUPLICATE_SOUND_COPIES distinct files) and returns the board for the copy (pad urls rewritten,
 * pads without a copied sound left off) plus the keys written (for cleanup when the insert fails).
 */
async function copySoundboard(media: R2Bucket, fromId: string, toId: string, extra: Record<string, unknown>): Promise<{ board: unknown; keys: string[] }> {
  const board = soundboardOf({ extra_settings: extra });
  const files = [...new Set(board.pads.map(p => soundFileOf(fromId, p.url)).filter((f): f is string => !!f))].slice(0, MAX_DUPLICATE_SOUND_COPIES);
  const copied = new Set<string>();
  const keys: string[] = [];
  await Promise.all(
    files.map(async file => {
      const obj = await media.get(`soundboard/${fromId}/${file}`);
      if (!obj) return;
      const key = `soundboard/${toId}/${file}`;
      await media.put(key, await obj.arrayBuffer(), { httpMetadata: obj.httpMetadata });
      copied.add(file);
      keys.push(key);
    }),
  );
  const pads = board.pads.flatMap(p => {
    const file = soundFileOf(fromId, p.url);
    return file && copied.has(file) ? [{ ...p, url: soundPath(toId, file) }] : [];
  });
  return { board: { ...board, pads }, keys };
}

/** POST /api/tournaments/:id/duplicate */
export async function duplicate(c: Ctx, p: Record<string, string>): Promise<Response> {
  requireUser(c);
  const actor = requireTournamentRole(c, p.id, 'owner');
  const input = parseBody(await readJson(c.request, 4096));
  const db = c.env.DB;
  const from = p.id;

  const [limits, read] = await Promise.all([
    effectiveLimits(c),
    db.batch([
      db.prepare('SELECT * FROM tournaments WHERE id = ?').bind(from),
      db.prepare('SELECT * FROM tournament_settings WHERE tournament_id = ?').bind(from),
      db.prepare('SELECT timer_seconds, bid_reset_seconds, auto_sell, auto_draw FROM auctions WHERE tournament_id = ?').bind(from),
      db.prepare('SELECT * FROM teams WHERE tournament_id = ?').bind(from),
      db.prepare('SELECT * FROM team_wallets WHERE tournament_id = ?').bind(from),
      db.prepare('SELECT * FROM players WHERE tournament_id = ?').bind(from),
      db.prepare('SELECT * FROM team_members WHERE tournament_id = ?').bind(from),
      db.prepare('SELECT * FROM auction_players WHERE tournament_id = ? ORDER BY order_index').bind(from),
      db.prepare('SELECT * FROM tournament_groups WHERE tournament_id = ?').bind(from),
      db.prepare('SELECT gt.* FROM group_teams gt JOIN tournament_groups g ON g.id = gt.group_id WHERE g.tournament_id = ?').bind(from),
      db.prepare('SELECT * FROM matches WHERE tournament_id = ? ORDER BY match_number').bind(from),
      db.prepare('SELECT e.* FROM match_events e JOIN matches m ON m.id = e.match_id WHERE m.tournament_id = ?').bind(from),
      db.prepare(`SELECT COUNT(*) AS n FROM tournament_members WHERE user_id = ? AND role = 'owner'`).bind(actor.userId),
      db.prepare('SELECT 1 AS hit FROM tournaments WHERE slug = ?').bind(input.slug ?? ''),
    ]),
  ]);
  const rows = (i: number) => read[i].results as Row[];
  const tournament = rows(0)[0];
  const settings = rows(1)[0];
  if (!tournament || !settings) throw notFound('Tournament not found');

  const owned = (rows(12)[0] as { n?: number } | undefined)?.n ?? 0;
  const maxOwned = limits.tournaments_per_account;
  if (owned >= maxOwned) {
    throw new HttpError(403, `An account can own at most ${maxOwned} tournaments. Delete one to duplicate this one.`, 'quota_tournaments', { limit: maxOwned });
  }
  let slug = input.slug;
  if (slug && rows(13).length) throw slugTaken(suggestSlug(slug, await takenSlugs(db, slug)));
  if (!slug) {
    const base = slugFromName(input.name) || 'tournament';
    slug = suggestSlug(base, await takenSlugs(db, base));
  }
  await enforceRate(c, [tournamentCreateRateRule(actor.userId)]);

  const now = new Date().toISOString();
  const to = crypto.randomUUID();
  const newId = () => crypto.randomUUID();

  const data = duplicateData(
    {
      teams: rows(3),
      wallets: rows(4),
      players: rows(5),
      members: rows(6),
      catalogue: rows(7),
      groups: rows(8),
      groupTeams: rows(9),
      matches: rows(10),
      events: rows(11),
    },
    {
      tournamentId: to,
      resetPool: input.resetPool,
      budget: Number(settings.token_budget_per_team) || 1000,
      minStartingBid: Number(settings.min_starting_bid) || 50,
      now,
      newId,
    },
  );
  // Captains of the copy: a new sign-in account each (a credential only), then the flag once the
  // squads are in (the 0021 trigger refuses a captain on no squad).
  const names = new Map(data.players.map(pl => [String(pl.id), String(pl.full_name ?? '')]));
  const accounts = data.captains.map(playerId => ({ id: playerId, user_id: newId() }));
  const users: Row[] = accounts.map(a => ({
    id: a.user_id,
    email: placeholderEmail(a.user_id),
    password_hash: NO_PASSWORD,
    name: names.get(a.id)!.trim().slice(0, 120),
    created_at: now,
    updated_at: now,
  }));

  // Settings: extra_settings as is, the soundboard with its sounds copied.
  const extra = parseJson(settings.extra_settings);
  // Link preview images belong to the source tournament (R2 og/<id>/): the copy draws its own.
  delete extra[OG_SETTINGS_KEY];
  let soundKeys: string[] = [];
  if (extra[SOUNDBOARD_SETTINGS_KEY] !== undefined) {
    const sb = await copySoundboard(c.env.MEDIA, from, to, extra);
    extra[SOUNDBOARD_SETTINGS_KEY] = sb.board;
    soundKeys = sb.keys;
  }
  // Auction Wrapped: an uploaded track belongs to the source tournament's storage; the copy
  // starts on the built-in music (the admin can upload again).
  const w = extra[WRAPPED_SETTINGS_KEY];
  if (w && typeof w === 'object' && typeof (w as { music?: unknown }).music === 'object') extra[WRAPPED_SETTINGS_KEY] = { music: 'builtin' };

  const auction = (rows(2)[0] ?? {}) as { timer_seconds?: number; bid_reset_seconds?: number; auto_sell?: number; auto_draw?: number };
  const stmts = [
    bulkInsert(db, 'tournaments', [
      {
        ...tournament,
        id: to,
        name: input.name,
        slug,
        status: duplicateStatus(String(tournament.status), input.resetPool),
        media_bytes: 0,
        media_count: 0,
        disabled_at: null,
        disabled_reason: null,
        created_at: now,
        updated_at: now,
      },
    ]),
    bulkInsert(db, 'tournament_settings', [{ ...settings, id: newId(), tournament_id: to, extra_settings: JSON.stringify(extra), created_at: now, updated_at: now }]),
    db
      .prepare(
        `INSERT INTO auctions (id, tournament_id, status, timer_seconds, bid_reset_seconds, auto_sell, auto_draw, updated_at)
         VALUES (?, ?, 'pending', ?, ?, ?, ?, ?)`,
      )
      .bind(newId(), to, auction.timer_seconds ?? 30, auction.bid_reset_seconds ?? 15, auction.auto_sell ?? 0, auction.auto_draw ?? 0, now),
    db.prepare(`INSERT INTO tournament_members (tournament_id, user_id, role, invited_by, created_at) VALUES (?, ?, 'owner', NULL, ?)`).bind(to, actor.userId, now),
    // Co-admins of the copy: the original's other members, oldest first, within both caps.
    db
      .prepare(
        `INSERT INTO tournament_members (tournament_id, user_id, role, invited_by, created_at)
         SELECT ?1, m.user_id, 'admin', ?3, ?4 FROM tournament_members m
          WHERE m.tournament_id = ?2 AND m.user_id <> ?3
            AND (SELECT COUNT(*) FROM tournament_members x WHERE x.user_id = m.user_id) < ?5
          ORDER BY m.role = 'owner' DESC, m.created_at
          LIMIT ?6`,
      )
      .bind(to, from, actor.userId, now, MAX_MEMBERSHIPS_PER_ACCOUNT, MAX_CO_ADMINS_PER_TOURNAMENT),
    bulkInsert(db, 'auth_users', users),
    bulkInsert(db, 'teams', data.teams),
    bulkInsert(db, 'team_wallets', data.wallets),
    bulkInsert(db, 'token_transactions', data.ledger),
    bulkInsert(db, 'players', data.players),
    bulkInsert(db, 'team_members', data.members),
    accounts.length
      ? db
          .prepare(
            `UPDATE players SET is_captain = 1,
                    user_id = (SELECT json_extract(value, '$.user_id') FROM json_each(?1) WHERE json_extract(value, '$.id') = players.id)
              WHERE id IN (SELECT json_extract(value, '$.id') FROM json_each(?1))`,
          )
          .bind(JSON.stringify(accounts))
      : null,
    bulkInsert(db, 'auction_players', data.catalogue),
    bulkInsert(db, 'tournament_groups', data.groups),
    bulkInsert(db, 'group_teams', data.groupTeams),
    bulkInsert(db, 'matches', data.matches),
    bulkInsert(db, 'match_events', data.events),
  ].filter((s): s is D1PreparedStatement => s !== null);
  const at = stmts.length;
  stmts.push(
    db.prepare('SELECT * FROM tournaments WHERE id = ?').bind(to),
    db.prepare('SELECT * FROM tournament_settings WHERE tournament_id = ?').bind(to),
  );

  let results: D1Result[];
  try {
    results = await db.batch(stmts);
  } catch (e) {
    if (soundKeys.length) c.exec.waitUntil(c.env.MEDIA.delete(soundKeys).catch(() => undefined));
    // Lost a race for the slug between the check above and the insert.
    if (/UNIQUE constraint failed:\s*tournaments\.slug/i.test(String(e))) throw slugTaken(suggestSlug(slug, await takenSlugs(db, slug)));
    throw e;
  }
  console.log(
    JSON.stringify({
      event: 'tournament_duplicated',
      from,
      to,
      by: actor.userId,
      reset_pool: input.resetPool,
      teams: data.teams.length,
      players: data.players.length,
      captains: users.length,
      sounds: soundKeys.length,
    }),
  );
  const bundle: TournamentBundle = {
    tournament: decodeRow<Tournament>('tournaments', results[at].results[0] as Record<string, unknown>),
    settings: decodeRow<TournamentSettings>('tournament_settings', results[at + 1].results[0] as Record<string, unknown>),
    viewer: { role: 'owner', team_id: null },
  };
  return json(bundle, 201);
}
