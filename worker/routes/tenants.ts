/**
 * Tournaments as tenants: list mine, slug check, create, delete, transfer ownership.
 *
 * Contract: docs/design/MULTI_TENANT.md sections 2.4 (roles), 3.1 (endpoints, behaviour) and
 * 6.2 (caps and rate limits, worker/limits.ts). Shared types: src/types/tenancy.ts.
 * Slug rules: src/lib/tournament/slug.ts.
 */
import type { Tournament, TournamentSettings } from '../../src/types/database.types';
import type { CreateTournamentInput, SlugCheck, TournamentBundle, TournamentSummary } from '../../src/types/tenancy';
import { SLUG_MAX, slugFromName, slugProblem, suggestSlug } from '../../src/lib/tournament/slug';
import { notify, requireOrganiser, requireTournamentRole, requireUser, type Ctx } from '../context';
import { findTournament } from '../db/queries';
import { HttpError, badRequest, id, json, notFound, readJson } from '../http';
import {
  MAX_TEAMS_PER_TOURNAMENT,
  TIMER_SECONDS_DEFAULT,
  TIMER_SECONDS_MAX,
  TIMER_SECONDS_MIN,
  effectiveLimits,
  enforceRate,
  tournamentCreateRateRule,
} from '../limits';
import { FORMATS, MEDIA_BUCKETS, TABLES, decodeRow, encodeValue } from '../schema';
import { isSport, type Sport } from '../../src/lib/sport/sport';
import { badmintonSettings, type BadmintonSettings } from '../../src/lib/sport/badminton';

type Params = Record<string, string>;

// ---------------------------------------------------------------- input validation

/** Settings the wizard may set, with the bounds accepted on create. */
export const CREATE_SETTINGS_BOUNDS = {
  max_teams: [2, MAX_TEAMS_PER_TOURNAMENT],
  token_budget_per_team: [1, 1_000_000],
  min_squad_size: [5, 40],
  max_squad_size: [5, 40],
  min_starting_bid: [1, 1_000_000],
  bid_increment: [1, 1_000_000],
  max_players_per_team_auction: [1, 40],
} as const satisfies Record<string, readonly [number, number]>;

type CreateSettingsKey = keyof typeof CREATE_SETTINGS_BOUNDS | 'format';

export interface ParsedCreateInput {
  name: string;
  slug: string;
  tournament_date: string | null;
  venue_name: string | null;
  is_public: boolean;
  timer_seconds: number;
  settings: Partial<Record<CreateSettingsKey, string | number>>;
  /** tournaments.sport (0022): chosen here, never changed. */
  sport: Sport;
  /** Badminton: extra_settings.badminton to seed (categories, courts); null for football. */
  badminton: BadmintonSettings | null;
}

const NAME_MAX = 120;
const VENUE_MAX = 200;

/**
 * Validates a POST /api/tournaments body (pure: no database). Throws 400 `bad_request` with
 * `details: { field, reason? }` naming the first bad field.
 */
export function parseCreateInput(raw: Record<string, unknown>): ParsedCreateInput {
  const fail = (field: string, message: string, reason?: string) => badRequest(message, reason ? { field, reason } : { field });
  const allowed = new Set<keyof CreateTournamentInput>(['name', 'slug', 'tournament_date', 'venue_name', 'is_public', 'timer_seconds', 'settings', 'sport', 'badminton']);
  for (const key of Object.keys(raw)) if (!allowed.has(key as keyof CreateTournamentInput)) throw fail(key, `${key} is not a known field`);

  const name = typeof raw.name === 'string' ? raw.name.trim() : '';
  if (!name) throw fail('name', 'Give the tournament a name.');
  if (name.length > NAME_MAX) throw fail('name', `The name can be at most ${NAME_MAX} characters.`);

  const slug = raw.slug;
  const problem = slugProblem(slug);
  if (problem === 'reserved') throw fail('slug', `"${String(slug)}" is reserved. Pick another link.`, 'reserved');
  if (problem) throw fail('slug', 'Links use 3-40 lowercase letters, digits and single hyphens, and start and end with a letter or digit.', 'invalid');

  let tournament_date: string | null = null;
  if (raw.tournament_date !== undefined && raw.tournament_date !== null && raw.tournament_date !== '') {
    const r = encodeValue(TABLES.tournaments.tournament_date, raw.tournament_date);
    if ('error' in r) throw fail('tournament_date', `tournament_date ${r.error}`);
    else tournament_date = r.value as string;
  }

  let venue_name: string | null = null;
  if (raw.venue_name !== undefined && raw.venue_name !== null) {
    if (typeof raw.venue_name !== 'string') throw fail('venue_name', 'venue_name must be a string');
    venue_name = (raw.venue_name as string).trim() || null;
    if (venue_name && venue_name.length > VENUE_MAX) throw fail('venue_name', `The venue can be at most ${VENUE_MAX} characters.`);
  }

  if (raw.is_public !== undefined && typeof raw.is_public !== 'boolean') throw fail('is_public', 'is_public must be true or false');
  const is_public = raw.is_public !== false;

  let timer_seconds = TIMER_SECONDS_DEFAULT;
  if (raw.timer_seconds !== undefined && raw.timer_seconds !== null) {
    const t = raw.timer_seconds;
    if (typeof t !== 'number' || !Number.isInteger(t) || t < TIMER_SECONDS_MIN || t > TIMER_SECONDS_MAX) {
      throw fail('timer_seconds', `The bid timer must be ${TIMER_SECONDS_MIN}-${TIMER_SECONDS_MAX} seconds.`);
    }
    timer_seconds = t as number;
  }

  const settings: ParsedCreateInput['settings'] = {};
  if (raw.settings !== undefined && raw.settings !== null) {
    if (typeof raw.settings !== 'object' || Array.isArray(raw.settings)) throw fail('settings', 'settings must be an object');
    for (const [key, value] of Object.entries(raw.settings as Record<string, unknown>)) {
      if (value === undefined) continue;
      if (key === 'format') {
        if (typeof value !== 'string' || !(FORMATS as readonly string[]).includes(value)) throw fail('settings.format', `format must be one of ${FORMATS.join(', ')}`);
        settings.format = value as string;
        continue;
      }
      const bounds = CREATE_SETTINGS_BOUNDS[key as keyof typeof CREATE_SETTINGS_BOUNDS];
      if (!bounds) throw fail(`settings.${key}`, `settings.${key} cannot be set when creating a tournament`);
      if (typeof value !== 'number' || !Number.isInteger(value) || value < bounds[0] || value > bounds[1]) {
        throw fail(`settings.${key}`, `${key} must be a whole number from ${bounds[0]} to ${bounds[1]}`);
      }
      settings[key as keyof typeof CREATE_SETTINGS_BOUNDS] = value as number;
    }
    const min = (settings.min_squad_size as number | undefined) ?? 7;
    const max = (settings.max_squad_size as number | undefined) ?? 10;
    if (max < min) throw fail('settings.max_squad_size', 'The largest squad must be at least the smallest squad.');
  }

  let sport: Sport = 'football';
  if (raw.sport !== undefined && raw.sport !== null) {
    if (!isSport(raw.sport)) throw fail('sport', 'sport must be football or badminton');
    sport = raw.sport;
  }

  // Badminton: categories and courts to start with (repaired by the shared parser); default two courts.
  let badminton: BadmintonSettings | null = null;
  if (raw.badminton !== undefined && raw.badminton !== null) {
    if (sport !== 'badminton') throw fail('badminton', 'badminton settings need sport badminton');
    if (typeof raw.badminton !== 'object' || Array.isArray(raw.badminton)) throw fail('badminton', 'badminton must be an object');
  }
  if (sport === 'badminton') {
    const b = badmintonSettings({ badminton: raw.badminton ?? {} });
    const ids = new Set<string>();
    for (const c of b.categories) {
      if (!/^[A-Z0-9]{1,6}$/.test(c.id) || ids.has(c.id)) throw fail('badminton', 'Category ids are 1-6 capital letters or digits, each used once.');
      ids.add(c.id);
    }
    badminton = { categories: b.categories.slice(0, 12), courts: b.courts.slice(0, 12).map(c => c.slice(0, 40)) };
  }

  return { name, slug: slug as string, tournament_date, venue_name, is_public, timer_seconds, settings, sport, badminton };
}

/** Existing slugs that a suggestion for `slug` could collide with (same 36-char root). */
export async function takenSlugs(db: D1Database, slug: string): Promise<string[]> {
  const root = (slugFromName(slug) || 'tournament').slice(0, SLUG_MAX - 4);
  const { results } = await db
    .prepare('SELECT slug FROM tournaments WHERE slug = ?1 OR slug LIKE ?2 LIMIT 1000')
    .bind(slug, `${root}%`)
    .all<{ slug: string }>();
  return results.map(r => r.slug);
}

export const slugTaken = (suggestion: string) =>
  new HttpError(409, 'That link is already taken. Pick another one.', 'slug_taken', { field: 'slug', reason: 'taken', suggestion });

// ---------------------------------------------------------------- routes

/** GET /api/tournaments (user) -> TournamentSummary[], owner first then newest. */
export async function list(c: Ctx, _p: Params): Promise<Response> {
  const actor = requireUser(c);
  if (actor.role !== 'admin') return json([]);
  const { results } = await c.env.DB
    .prepare(
      `SELECT m.tournament_id, t.slug, t.name, m.role, t.status, t.tournament_date, t.logo_url, t.is_public, t.sport, t.created_at,
              (SELECT COUNT(*) FROM teams WHERE tournament_id = t.id) AS team_count,
              (SELECT COUNT(*) FROM players WHERE tournament_id = t.id) AS player_count,
              (SELECT status FROM auctions WHERE tournament_id = t.id) AS auction_status,
              (SELECT COUNT(*) FROM auction_players WHERE tournament_id = t.id AND status = 'sold' AND allocation IS NULL) AS sold_count
         FROM tournament_members m JOIN tournaments t ON t.id = m.tournament_id
        WHERE m.user_id = ?
        ORDER BY m.role = 'owner' DESC, t.created_at DESC, t.id`,
    )
    .bind(actor.userId)
    .all<Omit<TournamentSummary, 'is_public'> & { is_public: number }>();
  const out: TournamentSummary[] = results.map(r => ({ ...r, is_public: r.is_public === 1 }));
  return json(out);
}

/** GET /api/slug-check?slug= (organiser) -> SlugCheck */
export async function slugCheck(c: Ctx, _p: Params): Promise<Response> {
  requireOrganiser(c);
  const slug = (c.url.searchParams.get('slug') ?? '').slice(0, 200);
  const problem = slugProblem(slug);
  const lookup = problem ? slugFromName(slug) || 'tournament' : slug;
  const taken = await takenSlugs(c.env.DB, lookup);
  let out: SlugCheck;
  if (problem) out = { slug, available: false, reason: problem, suggestion: suggestSlug(lookup, taken) };
  else if (taken.includes(slug)) out = { slug, available: false, reason: 'taken', suggestion: suggestSlug(slug, taken) };
  else out = { slug, available: true };
  return json(out);
}

/** POST /api/tournaments (organiser) CreateTournamentInput -> 201 TournamentBundle (viewer owner) */
export async function create(c: Ctx, _p: Params): Promise<Response> {
  const actor = requireOrganiser(c);
  const input = parseCreateInput(await readJson(c.request, 8192));
  const db = c.env.DB;

  const [[owned, clash], limits] = await Promise.all([
    db.batch([
      db.prepare(`SELECT COUNT(*) AS n FROM tournament_members WHERE user_id = ? AND role = 'owner'`).bind(actor.userId),
      db.prepare('SELECT 1 AS hit FROM tournaments WHERE slug = ?').bind(input.slug),
    ]),
    effectiveLimits(c),
  ]);
  const maxOwned = limits.tournaments_per_account;
  if (((owned.results[0] as { n: number } | undefined)?.n ?? 0) >= maxOwned) {
    throw new HttpError(403, `An account can own at most ${maxOwned} tournaments. Delete one to create another.`, 'quota_tournaments', {
      limit: maxOwned,
    });
  }
  if (clash.results.length) throw slugTaken(suggestSlug(input.slug, await takenSlugs(db, input.slug)));
  await enforceRate(c, [tournamentCreateRateRule(actor.userId)]);

  const now = new Date().toISOString();
  const tournamentId = crypto.randomUUID();
  // Badminton: the categories and courts live in extra_settings.badminton (src/lib/sport/badminton.ts).
  const settingsValues: Record<string, string | number> = { ...input.settings };
  if (input.badminton) settingsValues.extra_settings = JSON.stringify({ badminton: input.badminton });
  const settingsCols = Object.keys(settingsValues);
  let results: D1Result[];
  try {
    results = await db.batch([
      db
        .prepare(
          `INSERT INTO tournaments (id, name, slug, venue_name, venue_address, tournament_date, status, is_public, sport, created_at, updated_at)
           VALUES (?, ?, ?, ?, NULL, ?, 'registration', ?, ?, ?, ?)`,
        )
        .bind(tournamentId, input.name, input.slug, input.venue_name, input.tournament_date, input.is_public ? 1 : 0, input.sport, now, now),
      db
        .prepare(
          `INSERT INTO tournament_settings (id, tournament_id, ${settingsCols.map(k => `${k}, `).join('')}created_at, updated_at)
           VALUES (?, ?, ${settingsCols.map(() => '?, ').join('')}?, ?)`,
        )
        .bind(crypto.randomUUID(), tournamentId, ...Object.values(settingsValues), now, now),
      db
        .prepare(`INSERT INTO auctions (id, tournament_id, status, timer_seconds, updated_at) VALUES (?, ?, 'pending', ?, ?)`)
        .bind(crypto.randomUUID(), tournamentId, input.timer_seconds, now),
      db
        .prepare(`INSERT INTO tournament_members (tournament_id, user_id, role, invited_by, created_at) VALUES (?, ?, 'owner', NULL, ?)`)
        .bind(tournamentId, actor.userId, now),
      db.prepare('SELECT * FROM tournaments WHERE id = ?').bind(tournamentId),
      db.prepare('SELECT * FROM tournament_settings WHERE tournament_id = ?').bind(tournamentId),
    ]);
  } catch (e) {
    // Lost a race for the slug between the check above and the insert.
    if (/UNIQUE constraint failed:\s*tournaments\.slug/i.test(String(e))) {
      throw slugTaken(suggestSlug(input.slug, await takenSlugs(db, input.slug)));
    }
    throw e;
  }
  const bundle: TournamentBundle = {
    tournament: decodeRow<Tournament>('tournaments', results[4].results[0] as Record<string, unknown>),
    settings: decodeRow<TournamentSettings>('tournament_settings', results[5].results[0] as Record<string, unknown>),
    viewer: { role: 'owner', team_id: null },
  };
  return json(bundle, 201);
}

/**
 * Deletes every R2 object under `<bucket>/<tournamentId>/` in the three media buckets, except
 * the keys in `keep`. At most MAX_MEDIA_OBJECTS_PER_TOURNAMENT objects, so a handful of list +
 * delete calls.
 */
export async function purgeTournamentMedia(
  media: Pick<R2Bucket, 'list' | 'delete'>,
  tournamentId: string,
  keep: ReadonlySet<string> = new Set(),
): Promise<number> {
  let removed = 0;
  for (const bucket of MEDIA_BUCKETS) {
    const prefix = `${bucket}/${tournamentId}/`;
    let cursor: string | undefined;
    for (let page = 0; page < 50; page++) {
      const listed = await media.list({ prefix, cursor, limit: 1000 });
      const keys = listed.objects.map(o => o.key).filter(k => !keep.has(k));
      if (keys.length) {
        await media.delete(keys);
        removed += keys.length;
      }
      if (!listed.truncated) break;
      cursor = listed.cursor;
    }
  }
  return removed;
}

const MEDIA_KEY_RE = (tournamentId: string) => new RegExp(`(?:${MEDIA_BUCKETS.join('|')})/${tournamentId}/[^?#\\s]+`);

/**
 * Media of `tournamentId` that other tournaments still show: a duplicate (worker/routes/duplicate.ts)
 * reuses the original's photo, logo and banner URLs. Key -> one tournament that uses it.
 */
export async function sharedMediaKeys(db: D1Database, tournamentId: string): Promise<Map<string, string>> {
  const { results } = await db
    .prepare(
      `SELECT tournament_id AS t, photo_url AS url FROM players WHERE tournament_id <> ?1 AND photo_url LIKE ?2
       UNION ALL SELECT tournament_id, logo_url FROM teams WHERE tournament_id <> ?1 AND logo_url LIKE ?2
       UNION ALL SELECT id, logo_url FROM tournaments WHERE id <> ?1 AND logo_url LIKE ?2
       UNION ALL SELECT id, banner_url FROM tournaments WHERE id <> ?1 AND banner_url LIKE ?2`,
    )
    .bind(tournamentId, `%/${tournamentId}/%`)
    .all<{ t: string; url: string }>();
  const re = MEDIA_KEY_RE(tournamentId);
  const out = new Map<string, string>();
  for (const r of results) {
    const key = re.exec(r.url)?.[0];
    if (key && !out.has(key)) out.set(key, r.t);
  }
  return out;
}

export interface DeleteTournamentOptions {
  /** What the caller typed; must equal the tournament name (trimmed). */
  confirmName: unknown;
  /** Extra statements for the same batch (the platform route's audit row), given the loaded row. */
  extra?: (t: Tournament) => D1PreparedStatement[];
}

/**
 * Deletes a tournament (owner route and platform console): 404 when missing, 400 name_mismatch
 * unless `confirmName` is its name, 409 auction_live while its auction is active. Captain accounts
 * go first (their sessions and invite links cascade), then the tournament (every other row cascades
 * from it), in one batch with `extra`; then the R2 prefix is purged in the background and open
 * screens are told.
 */
export async function deleteTournament(c: Ctx, tournamentId: string, opts: DeleteTournamentOptions): Promise<Tournament> {
  const db = c.env.DB;
  const t = await findTournament(db, { id: tournamentId });
  if (!t) throw notFound('Tournament not found');
  const confirm = typeof opts.confirmName === 'string' ? opts.confirmName.trim() : '';
  if (confirm !== t.name.trim()) {
    throw new HttpError(400, 'Type the tournament name exactly to delete it.', 'name_mismatch', { field: 'confirm_name' });
  }
  const auction = await db.prepare('SELECT status FROM auctions WHERE tournament_id = ?').bind(tournamentId).first<{ status: string }>();
  if (auction?.status === 'active') {
    throw new HttpError(409, 'The auction is live. Pause or finish it before deleting the tournament.', 'auction_live');
  }
  // Objects a copy of this tournament still shows survive: their media_objects rows move to that
  // tournament (else they would cascade away) and the purge skips them.
  const shared = await sharedMediaKeys(db, tournamentId);
  const handOver = shared.size
    ? [
        db
          .prepare(
            `UPDATE media_objects SET tournament_id = (SELECT json_extract(j.value, '$.t') FROM json_each(?1) j WHERE json_extract(j.value, '$.k') = media_objects.key)
              WHERE tournament_id = ?2 AND key IN (SELECT json_extract(value, '$.k') FROM json_each(?1))`,
          )
          .bind(JSON.stringify([...shared].map(([k, t]) => ({ k, t }))), tournamentId),
      ]
    : [];
  const [captains] = await db.batch([
    // The tournament's sign-in accounts: its players' (captains included) and its referees' (unless
    // they referee another tournament). Never an organiser (profile) or a platform admin.
    db
      .prepare(
        `DELETE FROM auth_users
          WHERE platform_role <> 'admin' AND NOT EXISTS (SELECT 1 FROM profiles p WHERE p.id = auth_users.id)
            AND (id IN (SELECT user_id FROM players WHERE tournament_id = ?1 AND user_id IS NOT NULL)
                 OR (id IN (SELECT user_id FROM tournament_referees WHERE tournament_id = ?1)
                     AND NOT EXISTS (SELECT 1 FROM tournament_referees r WHERE r.user_id = auth_users.id AND r.tournament_id <> ?1)))`,
      )
      .bind(tournamentId),
    ...handOver,
    db.prepare('DELETE FROM tournaments WHERE id = ?').bind(tournamentId),
    ...(opts.extra?.(t) ?? []),
  ]);
  c.exec.waitUntil(
    purgeTournamentMedia(c.env.MEDIA, tournamentId, new Set(shared.keys()))
      .then(n => console.log(JSON.stringify({ event: 'tournament_deleted', tournamentId, captains: captains.meta.changes, media: n })))
      .catch(e => console.error(JSON.stringify({ event: 'media_purge_failed', tournamentId, message: String(e) }))),
  );
  // Open screens (auction stage, fixtures) refetch and find the tournament gone.
  notify(c, tournamentId, 'auction', 'tournament_deleted');
  notify(c, tournamentId, 'matches', 'tournament_deleted');
  return t;
}

/** DELETE /api/tournaments/:id {confirm_name} (owner) -> {success: true} */
export async function remove(c: Ctx, p: Params): Promise<Response> {
  requireTournamentRole(c, p.id, 'owner');
  const body = await readJson(c.request, 2048);
  await deleteTournament(c, p.id, { confirmName: body.confirm_name });
  return json({ success: true });
}

export interface TransferOwnerOptions {
  /**
   * false (owner route): the new owner must already be a co-admin (400 not_a_member).
   * true (platform console): any organiser account; added as a member when missing.
   */
  addIfMissing: boolean;
  /** Refuse (403 quota_tournaments) when the new owner already owns the per-account maximum. Default true. */
  enforceQuota?: boolean;
  /** Extra statements for the same batch (the platform route's audit row). */
  extra?: D1PreparedStatement[];
  /** invited_by of a membership row added by addIfMissing. */
  invitedBy?: string | null;
}

/**
 * Makes `userId` the owner of a tournament; the previous owner stays as co-admin. One batch:
 * (add the member,) demote, promote, `extra`. Demote first so the one-owner index holds at every
 * step; both updates are guarded on the target still being a co-admin, so a concurrent removal
 * leaves the owner in place. Callers check that the target is an organiser account.
 */
export async function transferOwner(c: Ctx, tournamentId: string, userId: string, opts: TransferOwnerOptions): Promise<void> {
  const db = c.env.DB;
  const [member, owned] = await db.batch([
    db.prepare('SELECT role FROM tournament_members WHERE tournament_id = ? AND user_id = ?').bind(tournamentId, userId),
    db.prepare(`SELECT COUNT(*) AS n FROM tournament_members WHERE user_id = ? AND role = 'owner'`).bind(userId),
  ]);
  const role = (member.results[0] as { role: string } | undefined)?.role;
  const self = c.session?.actor.userId === userId;
  if (role === 'owner') throw badRequest(self ? 'You already own this tournament.' : 'That account already owns this tournament.');
  if (role !== 'admin' && !opts.addIfMissing) {
    throw new HttpError(400, 'Ownership can only go to a co-admin of this tournament.', 'not_a_member', { field: 'user_id' });
  }
  if (opts.enforceQuota !== false) {
    const { tournaments_per_account: max } = await effectiveLimits(c);
    if (((owned.results[0] as { n: number } | undefined)?.n ?? 0) >= max) {
      throw new HttpError(403, `That account already owns ${max} tournaments.`, 'quota_tournaments', { limit: max });
    }
  }
  const now = new Date().toISOString();
  const stmts: D1PreparedStatement[] = [];
  if (role !== 'admin') {
    stmts.push(
      db
        .prepare(`INSERT OR IGNORE INTO tournament_members (tournament_id, user_id, role, invited_by, created_at) VALUES (?, ?, 'admin', ?, ?)`)
        .bind(tournamentId, userId, opts.invitedBy ?? null, now),
    );
  }
  stmts.push(
    db
      .prepare(
        `UPDATE tournament_members SET role = 'admin'
          WHERE tournament_id = ?1 AND role = 'owner'
            AND EXISTS (SELECT 1 FROM tournament_members WHERE tournament_id = ?1 AND user_id = ?2 AND role = 'admin')`,
      )
      .bind(tournamentId, userId),
    db.prepare(`UPDATE tournament_members SET role = 'owner' WHERE tournament_id = ? AND user_id = ? AND role = 'admin'`).bind(tournamentId, userId),
  );
  const promoteAt = stmts.length - 1;
  stmts.push(...(opts.extra ?? []));
  const results = await db.batch(stmts);
  if (!results[promoteAt].meta.changes) throw new HttpError(400, 'Ownership can only go to a co-admin of this tournament.', 'not_a_member', { field: 'user_id' });
}

/** POST /api/tournaments/:id/transfer {user_id} (owner) -> {success: true} */
export async function transfer(c: Ctx, p: Params): Promise<Response> {
  requireTournamentRole(c, p.id, 'owner');
  const body = await readJson(c.request, 1024);
  const target = id(body, 'user_id')!;
  await transferOwner(c, p.id, target, { addIfMissing: false });
  return json({ success: true });
}
