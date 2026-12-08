/**
 * Platform console reads and guard rules (docs/design/AUTH_PLATFORM_PLAN.md 3.3), used by
 * worker/routes/platform.ts. Everything above the "SQL" line is pure and unit-tested in
 * worker/__tests__/platformRules.test.ts: guard functions (who may be disabled, deleted, made or
 * unmade platform admin, viewed as), query-string parsing and cursors, row decoding.
 */
import type { TournamentStatus } from '../../src/types/database.types';
import type {
  AuditAction,
  AuditTargetType,
  PlatformTournamentQuery,
  PlatformTournamentRow,
  PlatformUserQuery,
  PlatformUserRow,
  SignInMethod,
  StorageBackendInfo,
  UserKind,
} from '../../src/types/platform';
import { isPlaceholderEmail } from '../auth/invite';
import { isDisabled } from '../auth/session';
import { HttpError, badRequest } from '../http';
import { AUDIT_ACTIONS, isAuditAction } from './audit';

// ---------------------------------------------------------------- page sizes

export const USERS_PAGE = 50;
export const TOURNAMENTS_PAGE = 50;
export const AUDIT_PAGE = 100;
/** Audit rows on the overview and on a user's detail. */
export const OVERVIEW_RECENT = 10;
export const USER_ACTIVITY = 20;
/** Window of the abuse report and of "disable by IP". */
export const ABUSE_WINDOW_DAYS = 7;
/** Idle accounts / empty tournaments: older than this. */
export const ABUSE_IDLE_DAYS = 30;
export const ABUSE_LIST_MAX = 100;
export const REASON_MAX = 300;

// ---------------------------------------------------------------- guards

/** What the guards need to know about a target account. */
export interface GuardUser {
  id: string;
  kind: UserKind;
  platformRole: 'user' | 'admin';
  disabled: boolean;
}

const refuse = (code: string, message: string, status = 400) => new HttpError(status, message, code);

/** Disable: never yourself, never another platform admin (revoke their role first). */
export function canDisable(actorId: string, target: GuardUser): HttpError | null {
  if (target.id === actorId) return refuse('cannot_target_self', 'You cannot disable your own account.');
  if (target.platformRole === 'admin') return refuse('platform_admin_target', 'Remove the platform admin role before disabling this account.');
  return null;
}

/**
 * Delete: never yourself, never a platform admin, and never an account that still owns
 * tournaments (409 owns_tournaments: transfer or delete them first; the route adds the list).
 */
export function canDelete(actorId: string, target: GuardUser, ownedTournaments: number): HttpError | null {
  if (target.id === actorId) return refuse('cannot_target_self', 'You cannot delete your own account.');
  if (target.platformRole === 'admin') return refuse('platform_admin_target', 'Remove the platform admin role before deleting this account.');
  if (ownedTournaments > 0) return refuse('owns_tournaments', 'This account owns tournaments. Transfer or delete them first.', 409);
  return null;
}

/** Grant platform admin: organiser accounts only, not while disabled. */
export function canGrantAdmin(target: GuardUser): HttpError | null {
  if (target.kind !== 'organiser') return refuse('captain_account', 'Captain accounts cannot be platform admins.');
  if (target.disabled) return refuse('target_disabled', 'Enable this account before making it a platform admin.');
  return null;
}

/** Revoke platform admin: never your own role, and at least one platform admin must remain. */
export function canRevokeAdmin(actorId: string, target: GuardUser, adminCount: number): HttpError | null {
  if (target.id === actorId) return refuse('cannot_target_self', 'You cannot remove your own platform admin role.');
  if (target.platformRole === 'admin' && adminCount <= 1) return refuse('last_platform_admin', 'At least one platform admin must remain.');
  return null;
}

/** View as: active organiser accounts that are not platform admins, never yourself. */
export function canImpersonate(actorId: string, target: GuardUser): HttpError | null {
  if (target.id === actorId) return refuse('cannot_target_self', 'You cannot view the app as yourself.');
  if (target.kind !== 'organiser') return refuse('captain_account', 'Only organiser accounts can be viewed as.');
  if (target.platformRole === 'admin') return refuse('platform_admin_target', 'Platform admins cannot be viewed as.');
  if (target.disabled) return refuse('target_disabled', 'This account is disabled.');
  return null;
}

/** New owner of a tournament: an active organiser account. */
export function canReceiveTournament(target: GuardUser | null): HttpError | null {
  if (!target) return new HttpError(400, 'No such account.', 'bad_request', { field: 'user_id' });
  if (target.kind !== 'organiser') return refuse('captain_account', 'Ownership can only go to an organiser account.');
  if (target.disabled) return refuse('target_disabled', 'This account is disabled.');
  return null;
}

/** Disabling a tournament whose auction is live needs `force`. */
export function canDisableTournament(auctionStatus: string | null | undefined, force: boolean): HttpError | null {
  if (auctionStatus === 'active' && !force) return refuse('auction_live', 'The auction is live. Pause it first, or confirm to disable anyway.', 409);
  return null;
}

/** DELETE /api/platform/users/:id confirmation: the email (any case), or the name for captains (no real email). */
export function confirmMatches(row: Pick<PlatformUserRow, 'email' | 'name'>, typed: unknown): boolean {
  if (typeof typed !== 'string' || !typed.trim()) return false;
  const t = typed.trim();
  if (row.email) return t.toLowerCase() === row.email.toLowerCase();
  return t === row.name.trim();
}

/** Optional free-text reason (disable): trimmed, at most REASON_MAX characters, null when empty. */
export function parseReason(v: unknown): string | null {
  if (v === undefined || v === null) return null;
  if (typeof v !== 'string') throw badRequest('reason must be a string', { field: 'reason' });
  const r = v.trim().replace(/\s+/g, ' ');
  if (r.length > REASON_MAX) throw badRequest(`reason can be at most ${REASON_MAX} characters`, { field: 'reason' });
  return r || null;
}

/** A required boolean body field. */
export function parseBool(body: Record<string, unknown>, key: string): boolean {
  const v = body[key];
  if (typeof v !== 'boolean') throw badRequest(`${key} must be true or false`, { field: key });
  return v;
}

/** An IP address for "disable by IP" (v4 or v6, or the dev placeholder `local`). */
export function parseIp(v: unknown): string {
  const ip = typeof v === 'string' ? v.trim() : '';
  if (!ip || ip.length > 64 || !/^[0-9A-Fa-f.:]+$|^local$/.test(ip)) throw badRequest('ip must be an IP address', { field: 'ip' });
  return ip;
}

// ---------------------------------------------------------------- cursors and query strings

function b64urlEncode(s: string): string {
  const bytes = new TextEncoder().encode(s);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function b64urlDecode(s: string): string {
  const p = s.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(p.padEnd(Math.ceil(p.length / 4) * 4, '='));
  return new TextDecoder().decode(Uint8Array.from(bin, ch => ch.charCodeAt(0)));
}

/** Opaque keyset cursor for (created_at, id) pages, newest first. */
export function encodeCursor(createdAt: string, id: string): string {
  return b64urlEncode(JSON.stringify([createdAt, id]));
}

/** The (created_at, id) of a cursor, null when absent; 400 when malformed. */
export function decodeCursor(raw: string | null | undefined): { createdAt: string; id: string } | null {
  if (!raw) return null;
  try {
    if (raw.length > 300) throw new Error('long');
    const v = JSON.parse(b64urlDecode(raw));
    if (Array.isArray(v) && v.length === 2 && typeof v[0] === 'string' && typeof v[1] === 'string') return { createdAt: v[0], id: v[1] };
  } catch {
    // fall through
  }
  throw badRequest('Invalid cursor', { field: 'cursor' });
}

/** `q` for name / email / slug searches: 2-80 characters after trimming, or undefined. */
export function parseSearch(raw: string | null): string | undefined {
  const q = (raw ?? '').trim();
  if (!q) return undefined;
  if (q.length < 2 || q.length > 80) throw badRequest('Search with 2 to 80 characters.', { field: 'q' });
  return q;
}

/** LIKE pattern for a substring search (use with ESCAPE '\'). */
export function likePattern(q: string): string {
  return `%${q.replace(/[\\%_]/g, ch => `\\${ch}`)}%`;
}

export function parseUserQuery(params: URLSearchParams): PlatformUserQuery & { after: { createdAt: string; id: string } | null } {
  const kind = params.get('kind') || undefined;
  if (kind !== undefined && kind !== 'organiser' && kind !== 'captain') throw badRequest('kind must be organiser or captain', { field: 'kind' });
  const status = params.get('status') || undefined;
  if (status !== undefined && status !== 'active' && status !== 'disabled') throw badRequest('status must be active or disabled', { field: 'status' });
  return { q: parseSearch(params.get('q')), kind, status, after: decodeCursor(params.get('cursor')) };
}

const TOURNAMENT_STATUSES: readonly TournamentStatus[] = ['draft', 'registration', 'auction', 'ready', 'in_progress', 'completed'];

export function parseTournamentQuery(params: URLSearchParams): PlatformTournamentQuery & { after: { createdAt: string; id: string } | null } {
  const status = params.get('status') || undefined;
  if (status !== undefined && status !== 'disabled' && !(TOURNAMENT_STATUSES as readonly string[]).includes(status)) {
    throw badRequest(`status must be disabled or one of ${TOURNAMENT_STATUSES.join(', ')}`, { field: 'status' });
  }
  return { q: parseSearch(params.get('q')), status: status as PlatformTournamentQuery['status'], after: decodeCursor(params.get('cursor')) };
}

const AUDIT_GROUPS = [...new Set(AUDIT_ACTIONS.map(a => a.split('.')[0]))];
const TARGET_TYPES: readonly AuditTargetType[] = ['user', 'tournament', 'setting', 'session'];

export interface AuditQuery {
  /** Exact action, or a group (`user`, `tournament`, ...) matching `<group>.*`. */
  action?: { exact: AuditAction } | { group: string };
  /** `<type>:<id>`, `<type>` alone, or a bare id (any type). */
  target?: { type?: AuditTargetType; id?: string };
  /** Actor user id. */
  actor?: string;
  /** Actor email contains this (case-insensitive), 2-80 characters. */
  actorEmail?: string;
  /** Inclusive ISO bounds on `at`, normalised to `toISOString()` (the column's format). */
  since?: string;
  until?: string;
  /** Rows with a smaller id (newest first). */
  before?: number;
}

/** An ISO date or date-time -> `toISOString()`, or 400. */
function isoParam(params: URLSearchParams, name: 'since' | 'until'): string | undefined {
  const v = params.get(name)?.trim();
  if (!v) return undefined;
  const t = v.length <= 40 && /^\d{4}-\d{2}-\d{2}/.test(v) ? Date.parse(v) : NaN;
  if (!Number.isFinite(t)) throw badRequest(`${name} must be an ISO date`, { field: name });
  return new Date(t).toISOString();
}

/** GET /api/platform/audit?action=&target=&actor=&actor_email=&since=&until=&cursor= */
export function parseAuditQuery(params: URLSearchParams): AuditQuery {
  const out: AuditQuery = {};
  const action = params.get('action')?.trim();
  if (action) {
    if (isAuditAction(action)) out.action = { exact: action };
    else if (AUDIT_GROUPS.includes(action)) out.action = { group: action };
    else throw badRequest('Unknown action', { field: 'action' });
  }
  const target = params.get('target')?.trim();
  if (target) {
    if (target.length > 120) throw badRequest('target is too long', { field: 'target' });
    const colon = target.indexOf(':');
    const type = colon === -1 ? (TARGET_TYPES.includes(target as AuditTargetType) ? target : undefined) : target.slice(0, colon);
    const id = colon === -1 ? (type ? undefined : target) : target.slice(colon + 1) || undefined;
    if (type !== undefined && !TARGET_TYPES.includes(type as AuditTargetType)) throw badRequest('Unknown target type', { field: 'target' });
    out.target = { type: type as AuditTargetType | undefined, id };
  }
  const actor = params.get('actor')?.trim();
  if (actor) {
    if (actor.length > 80) throw badRequest('actor is too long', { field: 'actor' });
    out.actor = actor;
  }
  const actorEmail = params.get('actor_email')?.trim().toLowerCase();
  if (actorEmail) {
    if (actorEmail.length < 2 || actorEmail.length > 80) throw badRequest('actor_email must be 2-80 characters', { field: 'actor_email' });
    out.actorEmail = actorEmail;
  }
  const since = isoParam(params, 'since');
  const until = isoParam(params, 'until');
  if (since) out.since = since;
  if (until) out.until = until;
  if (since && until && since > until) throw badRequest('since is after until', { field: 'since' });
  const cursor = params.get('cursor');
  if (cursor) {
    const n = Number(cursor);
    if (!Number.isSafeInteger(n) || n < 1) throw badRequest('Invalid cursor', { field: 'cursor' });
    out.before = n;
  }
  return out;
}

// ---------------------------------------------------------------- row decoding

/** Raw row of USER_SELECT. */
export interface UserSqlRow {
  id: string;
  email: string;
  name: string | null;
  display_name: string | null;
  profile_role: string | null;
  platform_role: string;
  disabled: number;
  disabled_until: string | null;
  disabled_reason: string | null;
  created_at: string;
  last_sign_in_at: string | null;
  image: string | null;
  /** Comma-separated provider ids of the account's sign-in rows (auth_accounts). */
  providers: string | null;
  owned_count: number;
  co_admin_count: number;
  /** A player's sign-in account (players.user_id), and that player's captain flag (USER_SELECT). */
  is_player?: number | null;
  player_is_captain?: number | null;
  /** A referee account (0017 tournament_referees). */
  is_referee?: number | null;
}

/**
 * A link account's purpose (0021): the person behind it. Captain while their player is flagged
 * is_captain, else player; referee for a tournament_referees account.
 */
export function linkRole(row: Pick<UserSqlRow, 'is_player' | 'player_is_captain' | 'is_referee'>): 'captain' | 'player' | 'referee' {
  if (Number(row.is_player) === 1) return Number(row.player_is_captain) === 1 ? 'captain' : 'player';
  if (Number(row.is_referee) === 1) return 'referee';
  return 'captain';
}

/**
 * 'captain': a link account (signs in with an invite link: a player, captain or not, or a referee;
 * no profile). 'organiser': an organiser account (a profile; Google).
 */
export function userKind(row: Pick<UserSqlRow, 'profile_role' | 'email' | 'is_player' | 'is_referee'>): UserKind {
  if (row.profile_role === 'admin') return 'organiser';
  return Number(row.is_player) === 1 || Number(row.is_referee) === 1 || isPlaceholderEmail(row.email) ? 'captain' : 'organiser';
}

export function guardUser(row: UserSqlRow, now = Date.now()): GuardUser {
  return { id: row.id, kind: userKind(row), platformRole: row.platform_role === 'admin' ? 'admin' : 'user', disabled: isDisabled(row.disabled, row.disabled_until, now) };
}

export function decodeUserRow(row: UserSqlRow, now = Date.now()): PlatformUserRow {
  const kind = userKind(row);
  const providers = new Set((row.providers ?? '').split(',').filter(Boolean));
  // Captains always sign in with their invite link; organisers with Google (none: locked out until
  // a recovery link, docs/PLATFORM_ADMIN.md).
  const methods: SignInMethod[] = kind === 'captain' ? ['invite_link'] : providers.has('google') ? ['google'] : [];
  const disabled = isDisabled(row.disabled, row.disabled_until, now);
  return {
    id: row.id,
    name: (row.name || row.display_name || '').trim(),
    email: kind === 'captain' || isPlaceholderEmail(row.email) ? null : row.email,
    kind,
    platform_role: row.platform_role === 'admin' ? 'admin' : 'user',
    status: disabled ? 'disabled' : 'active',
    disabled_reason: disabled ? (row.disabled_reason ?? null) : null,
    methods,
    created_at: row.created_at,
    last_sign_in_at: row.last_sign_in_at ?? null,
    owned_count: Number(row.owned_count) || 0,
    co_admin_count: Number(row.co_admin_count) || 0,
    image: row.image ?? null,
    ...(kind === 'captain' ? { link_role: linkRole(row) } : {}),
  };
}

/** Raw row of TOURNAMENT_SELECT (tournaments.* plus owner and counts). */
export interface TournamentSqlRow extends Record<string, unknown> {
  id: string;
  slug: string;
  name: string;
  status: TournamentStatus;
  is_public: number;
  disabled_at: string | null;
  disabled_reason: string | null;
  media_bytes: number | null;
  media_count: number | null;
  created_at: string;
  owner_id: string | null;
  owner_name: string | null;
  owner_email: string | null;
  team_count: number;
  player_count: number;
  auction_status: PlatformTournamentRow['auction_status'];
}

export function decodeTournamentRow(row: TournamentSqlRow, storage: StorageBackendInfo): PlatformTournamentRow {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    owner: row.owner_id ? { id: row.owner_id, name: row.owner_name ?? '', email: isPlaceholderEmail(row.owner_email) ? null : (row.owner_email ?? null) } : null,
    status: row.status,
    is_public: row.is_public === 1,
    disabled: !!row.disabled_at,
    disabled_at: row.disabled_at ?? null,
    disabled_reason: row.disabled_reason ?? null,
    teams: Number(row.team_count) || 0,
    players: Number(row.player_count) || 0,
    auction_status: row.auction_status ?? null,
    media_bytes: Number(row.media_bytes) || 0,
    media_count: Number(row.media_count) || 0,
    created_at: row.created_at,
    storage,
  };
}

// ---------------------------------------------------------------- SQL

/** Every column decodeUserRow needs. Never selects a password hash. */
export const USER_SELECT = `SELECT u.id, u.email, u.name, u.platform_role, u.disabled, u.disabled_until, u.disabled_reason,
       u.created_at, u.last_sign_in_at, u.image,
       p.role AS profile_role, p.display_name,
       (SELECT group_concat(a.provider_id) FROM auth_accounts a WHERE a.user_id = u.id) AS providers,
       EXISTS (SELECT 1 FROM players pl WHERE pl.user_id = u.id) AS is_player,
       (SELECT pl.is_captain FROM players pl WHERE pl.user_id = u.id) AS player_is_captain,
       EXISTS (SELECT 1 FROM tournament_referees r WHERE r.user_id = u.id) AS is_referee,
       (SELECT COUNT(*) FROM tournament_members m WHERE m.user_id = u.id AND m.role = 'owner') AS owned_count,
       (SELECT COUNT(*) FROM tournament_members m WHERE m.user_id = u.id AND m.role = 'admin') AS co_admin_count
  FROM auth_users u LEFT JOIN profiles p ON p.id = u.id`;

const DISABLED_SQL = `(u.disabled = 1 AND (u.disabled_until IS NULL OR u.disabled_until > ?))`;

/** `u` (auth_users, profile `p`) is a link account (userKind 'captain'): no organiser profile, and a player's, a referee's or a placeholder address. */
export const LINK_ACCOUNT_SQL = `(p.role IS NULL AND (u.email LIKE '%@invite.invalid' OR EXISTS (SELECT 1 FROM players lpl WHERE lpl.user_id = u.id)
   OR EXISTS (SELECT 1 FROM tournament_referees lr WHERE lr.user_id = u.id)))`;

/** WHERE + ORDER + LIMIT of the users list (one page plus one row to detect the next page). */
export function usersPageSql(q: ReturnType<typeof parseUserQuery>, now: string): { sql: string; args: (string | number)[] } {
  const where: string[] = [];
  const args: (string | number)[] = [];
  if (q.q) {
    where.push(`(u.email LIKE ? ESCAPE '\\' OR u.name LIKE ? ESCAPE '\\' OR p.display_name LIKE ? ESCAPE '\\')`);
    const like = likePattern(q.q);
    args.push(like, like, like);
  }
  // Link accounts (no profile): players, captain or not, and referees (userKind).
  if (q.kind === 'captain') where.push(LINK_ACCOUNT_SQL);
  if (q.kind === 'organiser') where.push(`NOT ${LINK_ACCOUNT_SQL}`);
  if (q.status) {
    where.push(q.status === 'disabled' ? DISABLED_SQL : `NOT ${DISABLED_SQL}`);
    args.push(now);
  }
  if (q.after) {
    where.push('(u.created_at < ? OR (u.created_at = ? AND u.id < ?))');
    args.push(q.after.createdAt, q.after.createdAt, q.after.id);
  }
  const sql = `${USER_SELECT}${where.length ? `\n WHERE ${where.join(' AND ')}` : ''}\n ORDER BY u.created_at DESC, u.id DESC LIMIT ${USERS_PAGE + 1}`;
  return { sql, args };
}

export const TOURNAMENT_SELECT = `SELECT t.*, o.user_id AS owner_id, COALESCE(NULLIF(ou.name, ''), op.display_name) AS owner_name, ou.email AS owner_email,
       (SELECT COUNT(*) FROM teams WHERE tournament_id = t.id) AS team_count,
       (SELECT COUNT(*) FROM players WHERE tournament_id = t.id) AS player_count,
       (SELECT status FROM auctions WHERE tournament_id = t.id) AS auction_status
  FROM tournaments t
  LEFT JOIN tournament_members o ON o.tournament_id = t.id AND o.role = 'owner'
  LEFT JOIN auth_users ou ON ou.id = o.user_id
  LEFT JOIN profiles op ON op.id = o.user_id`;

/**
 * `extraColumns`: more select-list entries on `t` (the route passes STORAGE_INFO_COLUMNS from
 * worker/platform/storage.ts, so each row carries its storage backend; kept out of here so this
 * module stays free of Worker storage code).
 */
export function tournamentsPageSql(q: ReturnType<typeof parseTournamentQuery>, extraColumns = ''): { sql: string; args: (string | number)[] } {
  const where: string[] = [];
  const args: (string | number)[] = [];
  if (q.q) {
    where.push(`(t.name LIKE ? ESCAPE '\\' OR t.slug LIKE ? ESCAPE '\\' OR ou.email LIKE ? ESCAPE '\\')`);
    const like = likePattern(q.q);
    args.push(like, like, like);
  }
  if (q.status === 'disabled') where.push('t.disabled_at IS NOT NULL');
  else if (q.status) {
    where.push('t.status = ?');
    args.push(q.status);
  }
  if (q.after) {
    where.push('(t.created_at < ? OR (t.created_at = ? AND t.id < ?))');
    args.push(q.after.createdAt, q.after.createdAt, q.after.id);
  }
  const select = extraColumns ? TOURNAMENT_SELECT.replace('SELECT t.*,', `SELECT t.*, ${extraColumns},`) : TOURNAMENT_SELECT;
  const sql = `${select}${where.length ? `\n WHERE ${where.join(' AND ')}` : ''}\n ORDER BY t.created_at DESC, t.id DESC LIMIT ${TOURNAMENTS_PAGE + 1}`;
  return { sql, args };
}

export function auditPageSql(q: AuditQuery, limit = AUDIT_PAGE): { sql: string; args: (string | number)[] } {
  const where: string[] = [];
  const args: (string | number)[] = [];
  if (q.action && 'exact' in q.action) {
    where.push('action = ?');
    args.push(q.action.exact);
  } else if (q.action) {
    where.push('action LIKE ?');
    args.push(`${q.action.group}.%`);
  }
  if (q.target?.type) {
    where.push('target_type = ?');
    args.push(q.target.type);
  }
  if (q.target?.id) {
    where.push('target_id = ?');
    args.push(q.target.id);
  }
  if (q.actor) {
    where.push('actor_user_id = ?');
    args.push(q.actor);
  }
  if (q.actorEmail) {
    where.push(`LOWER(actor_email) LIKE ? ESCAPE '\\'`);
    args.push(likePattern(q.actorEmail));
  }
  if (q.since) {
    where.push('at >= ?');
    args.push(q.since);
  }
  if (q.until) {
    where.push('at <= ?');
    args.push(q.until);
  }
  if (q.before) {
    where.push('id < ?');
    args.push(q.before);
  }
  const sql = `SELECT * FROM platform_audit${where.length ? ` WHERE ${where.join(' AND ')}` : ''} ORDER BY id DESC LIMIT ${limit + 1}`;
  return { sql, args };
}

/** The users that "disable by IP" affects: signed up (audit user.signup) from `ip` since `since`. */
export const SIGNUPS_FROM_IP_SQL = `SELECT target_id FROM platform_audit WHERE action = 'user.signup' AND ip = ? AND at > ? AND target_id IS NOT NULL`;

/** Splits a page query result into items and the next cursor. */
export function pageOf<R, T>(rows: R[], size: number, map: (r: R) => T, cursorOf: (r: R) => string): { items: T[]; next_cursor: string | null } {
  const more = rows.length > size;
  const page = more ? rows.slice(0, size) : rows;
  return { items: page.map(map), next_cursor: more && page.length ? cursorOf(page[page.length - 1]) : null };
}
