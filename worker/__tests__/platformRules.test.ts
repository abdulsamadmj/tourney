/**
 * WP-C: platform console rules (docs/design/AUTH_PLATFORM_PLAN.md 3.3, 8.1).
 * Pure: guard functions (self-lockout, platform admins, captains), settings validation, the
 * stricter-of-two sign-up mode, audit detail sanitising, cursors and query parsing, row decoding.
 * SQL: the list queries, "disable by IP" selection and transferOwner run against the real
 * migrations on an in-memory SQLite (node:sqlite) behind a small D1 adapter.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import type { Ctx } from '../context';
import { HttpError } from '../http';
import { auditRow, sanitizeDetail } from '../platform/audit';
import {
  SIGNUPS_FROM_IP_SQL,
  USERS_PAGE,
  auditPageSql,
  canDelete,
  canDisable,
  canDisableTournament,
  canGrantAdmin,
  canImpersonate,
  canReceiveTournament,
  canRevokeAdmin,
  confirmMatches,
  decodeCursor,
  decodeTournamentRow,
  decodeUserRow,
  encodeCursor,
  likePattern,
  pageOf,
  parseAuditQuery,
  parseIp,
  parseReason,
  parseSearch,
  parseTournamentQuery,
  parseUserQuery,
  tournamentsPageSql,
  usersPageSql,
  type GuardUser,
  type TournamentSqlRow,
  type UserSqlRow,
} from '../platform/queries';
import { parseSettingRows, settingDefaults, signupModeVar, stricterMode, validateSettingsPatch } from '../platform/settings';
import { storageInfo } from '../platform/storage';
import { disableUser, setPlatformAdmin } from '../routes/platform';
import { transferOwner } from '../routes/tenants';

const ME = 'admin-me';
const organiser = (over: Partial<GuardUser> = {}): GuardUser => ({ id: 'u1', kind: 'organiser', platformRole: 'user', disabled: false, ...over });
const code = (e: HttpError | null) => (e ? [e.status, e.code] : null);

// ---------------------------------------------------------------- guards

describe('self-lockout and target guards', () => {
  it('disable: never yourself, never a platform admin; anyone else (captains too)', () => {
    expect(code(canDisable(ME, organiser({ id: ME, platformRole: 'admin' })))).toEqual([400, 'cannot_target_self']);
    expect(code(canDisable(ME, organiser({ platformRole: 'admin' })))).toEqual([400, 'platform_admin_target']);
    expect(canDisable(ME, organiser())).toBeNull();
    expect(canDisable(ME, organiser({ kind: 'captain' }))).toBeNull();
  });

  it('delete: never yourself, never a platform admin, 409 while owning tournaments', () => {
    expect(code(canDelete(ME, organiser({ id: ME }), 0))).toEqual([400, 'cannot_target_self']);
    expect(code(canDelete(ME, organiser({ platformRole: 'admin' }), 0))).toEqual([400, 'platform_admin_target']);
    expect(code(canDelete(ME, organiser(), 2))).toEqual([409, 'owns_tournaments']);
    expect(canDelete(ME, organiser(), 0)).toBeNull();
    expect(canDelete(ME, organiser({ kind: 'captain' }), 0)).toBeNull();
  });

  it('revoke platform admin: never your own role, never the last admin', () => {
    expect(code(canRevokeAdmin(ME, organiser({ id: ME, platformRole: 'admin' }), 3))).toEqual([400, 'cannot_target_self']);
    expect(code(canRevokeAdmin(ME, organiser({ platformRole: 'admin' }), 1))).toEqual([400, 'last_platform_admin']);
    expect(canRevokeAdmin(ME, organiser({ platformRole: 'admin' }), 2)).toBeNull();
    // Revoking someone who is not an admin is a no-op, never "last admin".
    expect(canRevokeAdmin(ME, organiser(), 1)).toBeNull();
  });

  it('grant platform admin: organisers only, not while disabled', () => {
    expect(code(canGrantAdmin(organiser({ kind: 'captain' })))).toEqual([400, 'captain_account']);
    expect(code(canGrantAdmin(organiser({ disabled: true })))).toEqual([400, 'target_disabled']);
    expect(canGrantAdmin(organiser())).toBeNull();
  });

  it('there is no password reset guard any more (Google-only)', async () => {
    expect('canResetPassword' in (await import('../platform/queries'))).toBe(false);
  });

  it('view as: active organisers that are not platform admins, never yourself', () => {
    expect(code(canImpersonate(ME, organiser({ id: ME })))).toEqual([400, 'cannot_target_self']);
    expect(code(canImpersonate(ME, organiser({ kind: 'captain' })))).toEqual([400, 'captain_account']);
    expect(code(canImpersonate(ME, organiser({ platformRole: 'admin' })))).toEqual([400, 'platform_admin_target']);
    expect(code(canImpersonate(ME, organiser({ disabled: true })))).toEqual([400, 'target_disabled']);
    expect(canImpersonate(ME, organiser())).toBeNull();
  });

  it('transfer target: an existing, active organiser', () => {
    expect(canReceiveTournament(null)?.status).toBe(400);
    expect(code(canReceiveTournament(organiser({ kind: 'captain' })))).toEqual([400, 'captain_account']);
    expect(code(canReceiveTournament(organiser({ disabled: true })))).toEqual([400, 'target_disabled']);
    expect(canReceiveTournament(organiser())).toBeNull();
  });

  it('disabling a tournament with a live auction needs force', () => {
    expect(code(canDisableTournament('active', false))).toEqual([409, 'auction_live']);
    expect(canDisableTournament('active', true)).toBeNull();
    for (const s of ['pending', 'paused', 'completed', null]) expect(canDisableTournament(s, false)).toBeNull();
  });

  it('delete confirmation: email in any case; the name for captains', () => {
    expect(confirmMatches({ email: 'Ann@X.io', name: 'Ann' }, ' ann@x.io ')).toBe(true);
    expect(confirmMatches({ email: 'ann@x.io', name: 'Ann' }, 'Ann')).toBe(false);
    expect(confirmMatches({ email: null, name: 'Captain Ann' }, 'Captain Ann')).toBe(true);
    expect(confirmMatches({ email: null, name: 'Captain Ann' }, 'captain ann')).toBe(false);
    expect(confirmMatches({ email: 'ann@x.io', name: 'Ann' }, undefined)).toBe(false);
    expect(confirmMatches({ email: null, name: '' }, '')).toBe(false);
  });
});

// ---------------------------------------------------------------- settings

describe('settings validation', () => {
  it('accepts every known key within bounds', () => {
    expect(
      validateSettingsPatch({ signup_mode: 'invite', google_signin: 'on', tournaments_per_account: 20, max_live_auctions: 1, signups_global_day: 0 }),
    ).toEqual({ signup_mode: 'invite', google_signin: 'on', tournaments_per_account: 20, max_live_auctions: 1, signups_global_day: 0 });
  });

  it('400 on unknown keys, wrong types, out-of-range limits and an empty patch', () => {
    const bad = [
      { nope: 1 },
      { signup_mode: 'sometimes' },
      { google_signin: true },
      { tournaments_per_account: 0 },
      { tournaments_per_account: 21 },
      { max_live_auctions: 9 },
      { max_live_auctions: 2.5 },
      { signups_global_day: 1001 },
      { signups_global_day: '5' },
      {},
    ];
    for (const body of bad) {
      let err: unknown = null;
      try {
        validateSettingsPatch(body);
      } catch (e) {
        err = e;
      }
      expect(err, JSON.stringify(body)).toBeInstanceOf(HttpError);
      expect((err as HttpError).status).toBe(400);
    }
  });

  it('missing or corrupt rows fall back to the defaults', () => {
    const s = parseSettingRows([
      { key: 'signup_mode', value: '"closed"' },
      { key: 'max_live_auctions', value: '99' },
      { key: 'tournaments_per_account', value: 'not json' },
      { key: 'unknown', value: '1' },
    ]);
    expect(s).toEqual({ ...settingDefaults(), signup_mode: 'closed' });
  });

  it('sign-up mode in force is the stricter of the var and the setting', () => {
    const modes = ['open', 'invite', 'closed'] as const;
    const want = [
      ['open', 'invite', 'closed'],
      ['invite', 'invite', 'closed'],
      ['closed', 'closed', 'closed'],
    ];
    modes.forEach((a, i) => modes.forEach((b, j) => expect(stricterMode(a, b), `${a} + ${b}`).toBe(want[i][j])));
    expect(signupModeVar({ SIGNUP_MODE: 'Open' } as Env)).toBe('open');
    expect(signupModeVar({ SIGNUP_MODE: 'later' } as Env)).toBe('closed');
  });
});

// ---------------------------------------------------------------- audit

describe('audit entries', () => {
  const session = {
    actor: { userId: 'target', email: 'target@x.io' } as never,
    impersonatedBy: null,
  };

  it('never keep a password, token, secret or hash key, at any depth', () => {
    const detail = sanitizeDetail({
      reason: 'spam',
      password: 'p',
      temp_password: 'p',
      new_password: 'p',
      token: 't',
      session_token: 't',
      client_secret: 's',
      password_hash: 'h',
      nested: { access_token: 'x', ok: 1, list: [{ refresh_token: 'r', keep: true }] },
    });
    expect(detail).toEqual({ reason: 'spam', nested: { ok: 1, list: [{ keep: true }] } });
    const row = auditRow(session, '203.0.113.9', { action: 'user.password_reset', target_type: 'user', target_id: 'u', detail: { temp_password: 'x' } });
    expect(row.detail).toBeNull();
    expect(JSON.stringify(row)).not.toMatch(/temp_password|"x"/);
  });

  it('actor defaults to the session; impersonation.stop passes the admin explicitly', () => {
    expect(auditRow(session, '203.0.113.9', { action: 'user.enable' })).toMatchObject({ actor_user_id: 'target', actor_email: 'target@x.io', ip: '203.0.113.9' });
    expect(
      auditRow({ ...session, impersonatedBy: 'admin' }, null, { action: 'impersonation.stop', actor: { userId: 'admin', email: 'admin@x.io' } }),
    ).toMatchObject({ actor_user_id: 'admin', actor_email: 'admin@x.io', action: 'impersonation.stop' });
  });
});

// ---------------------------------------------------------------- query strings, cursors

describe('query parsing and cursors', () => {
  const qs = (s: string) => new URLSearchParams(s);
  const status = (f: () => unknown) => {
    try {
      f();
      return 'ok';
    } catch (e) {
      return (e as HttpError).status;
    }
  };

  it('cursor round trip; garbage is 400', () => {
    const c = encodeCursor('2026-12-01T10:00:00.000Z', 'id-1');
    expect(c).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(decodeCursor(c)).toEqual({ createdAt: '2026-12-01T10:00:00.000Z', id: 'id-1' });
    expect(decodeCursor(null)).toBeNull();
    expect(status(() => decodeCursor('%%%'))).toBe(400);
    expect(status(() => decodeCursor(encodeCursor('a', 'b').slice(2)))).toBe(400);
  });

  it('search is 2-80 characters; LIKE wildcards are escaped', () => {
    expect(parseSearch('  ab ')).toBe('ab');
    expect(parseSearch('')).toBeUndefined();
    expect(status(() => parseSearch('a'))).toBe(400);
    expect(status(() => parseSearch('x'.repeat(81)))).toBe(400);
    expect(likePattern('50%_off\\')).toBe('%50\\%\\_off\\\\%');
  });

  it('users, tournaments and audit filters', () => {
    expect(parseUserQuery(qs('q=ann&kind=captain&status=disabled'))).toMatchObject({ q: 'ann', kind: 'captain', status: 'disabled', after: null });
    expect(status(() => parseUserQuery(qs('kind=admin')))).toBe(400);
    expect(status(() => parseUserQuery(qs('status=banned')))).toBe(400);
    expect(parseTournamentQuery(qs('status=disabled')).status).toBe('disabled');
    expect(parseTournamentQuery(qs('status=in_progress')).status).toBe('in_progress');
    expect(status(() => parseTournamentQuery(qs('status=gone')))).toBe(400);
    expect(parseAuditQuery(qs('action=user.disable&target=user:abc&cursor=7'))).toEqual({
      action: { exact: 'user.disable' },
      target: { type: 'user', id: 'abc' },
      before: 7,
    });
    expect(parseAuditQuery(qs('action=tournament&target=tournament'))).toEqual({ action: { group: 'tournament' }, target: { type: 'tournament', id: undefined } });
    expect(parseAuditQuery(qs('target=some-id&actor=me'))).toEqual({ target: { type: undefined, id: 'some-id' }, actor: 'me' });
    expect(status(() => parseAuditQuery(qs('action=user.hack')))).toBe(400);
    expect(status(() => parseAuditQuery(qs('target=planet:1')))).toBe(400);
    expect(status(() => parseAuditQuery(qs('cursor=-1')))).toBe(400);
    expect(parseAuditQuery(qs('actor_email=%20Admin@Tourney%20&since=2026-11-01&until=2026-11-30T23:59:59.999Z'))).toEqual({
      actorEmail: 'admin@tourney',
      since: '2026-11-01T00:00:00.000Z',
      until: '2026-11-30T23:59:59.999Z',
    });
    expect(status(() => parseAuditQuery(qs('since=yesterday')))).toBe(400);
    expect(status(() => parseAuditQuery(qs('until=2026-13-45')))).toBe(400);
    expect(status(() => parseAuditQuery(qs('since=2026-12-02&until=2026-12-01')))).toBe(400);
    expect(status(() => parseAuditQuery(qs('actor_email=a')))).toBe(400);
  });

  it('audit SQL binds every filter', () => {
    const { sql, args } = auditPageSql({ action: { group: 'user' }, target: { type: 'user', id: 'x' }, actor: 'a', before: 9 }, 100);
    expect(sql).toContain('action LIKE ?');
    expect(sql).toMatch(/ORDER BY id DESC LIMIT 101$/);
    expect(args).toEqual(['user.%', 'user', 'x', 'a', 9]);
    const dated = auditPageSql({ actorEmail: 'a_b@x', since: '2026-11-01T00:00:00.000Z', until: '2026-11-30T23:59:59.999Z' }, 100);
    expect(dated.sql).toContain('LOWER(actor_email) LIKE ?');
    expect(dated.sql).toContain('at >= ? AND at <= ?');
    expect(dated.args).toEqual(['%a\\_b@x%', '2026-11-01T00:00:00.000Z', '2026-11-30T23:59:59.999Z']);
  });

  it('reason, ip', () => {
    expect(parseReason('  too   many  ')).toBe('too many');
    expect(parseReason('')).toBeNull();
    expect(parseReason(undefined)).toBeNull();
    expect(status(() => parseReason(5))).toBe(400);
    expect(status(() => parseReason('x'.repeat(301)))).toBe(400);
    expect(parseIp(' 203.0.113.9 ')).toBe('203.0.113.9');
    expect(parseIp('2001:db8::1')).toBe('2001:db8::1');
    expect(status(() => parseIp("1.2.3.4' OR 1=1"))).toBe(400);
    expect(status(() => parseIp(''))).toBe(400);
  });

  it('pageOf: one extra row means another page', () => {
    const rows = [1, 2, 3].map(n => ({ n }));
    expect(pageOf(rows, 2, r => r.n, r => `c${r.n}`)).toEqual({ items: [1, 2], next_cursor: 'c2' });
    expect(pageOf(rows, 3, r => r.n, r => `c${r.n}`)).toEqual({ items: [1, 2, 3], next_cursor: null });
  });
});

// ---------------------------------------------------------------- row decoding

describe('row decoding', () => {
  const base: UserSqlRow = {
    id: 'u',
    email: 'ann@x.io',
    name: 'Ann',
    display_name: 'Ann D',
    profile_role: 'admin',
    platform_role: 'user',
    disabled: 0,
    disabled_until: null,
    disabled_reason: null,
    created_at: '2026-12-01T00:00:00.000Z',
    last_sign_in_at: null,
    image: null,
    providers: 'google',
    owned_count: 2,
    co_admin_count: 1,
  };

  it('organiser: methods, counts, status', () => {
    expect(decodeUserRow(base)).toMatchObject({ kind: 'organiser', email: 'ann@x.io', methods: ['google'], owned_count: 2, status: 'active' });
    // A leftover credential row (before 0008) is not a sign-in method.
    expect(decodeUserRow({ ...base, providers: 'credential,google' }).methods).toEqual(['google']);
    // No Google: locked out until a recovery link.
    expect(decodeUserRow({ ...base, providers: null }).methods).toEqual([]);
    expect(decodeUserRow({ ...base, providers: 'credential' }).methods).toEqual([]);
  });

  it('captain: no email, signs in with the invite link', () => {
    const cap = decodeUserRow({ ...base, email: 'u@invite.invalid', profile_role: 'captain', name: '', providers: null });
    expect(cap).toMatchObject({ kind: 'captain', email: null, name: 'Ann D', methods: ['invite_link'] });
  });

  it('a disable whose expiry passed reads as active (and hides the old reason)', () => {
    const now = Date.parse('2026-12-02T00:00:00Z');
    expect(decodeUserRow({ ...base, disabled: 1, disabled_reason: 'spam' }, now)).toMatchObject({ status: 'disabled', disabled_reason: 'spam' });
    expect(decodeUserRow({ ...base, disabled: 1, disabled_reason: 'spam', disabled_until: '2026-12-01T00:00:00Z' }, now)).toMatchObject({
      status: 'active',
      disabled_reason: null,
    });
  });

  it('tournament row carries the storage info', () => {
    const row = {
      id: 't',
      slug: 'cup',
      name: 'Cup',
      status: 'registration',
      is_public: 0,
      disabled_at: null,
      disabled_reason: null,
      media_bytes: 2048,
      media_count: 3,
      created_at: 'x',
      owner_id: 'o',
      owner_name: 'Owner',
      owner_email: 'o@x.io',
      team_count: 2,
      player_count: 9,
      auction_status: 'pending',
    } as TournamentSqlRow;
    expect(decodeTournamentRow(row, storageInfo(row))).toMatchObject({
      is_public: false,
      disabled: false,
      teams: 2,
      players: 9,
      owner: { id: 'o', name: 'Owner', email: 'o@x.io' },
      storage: { backend: 'platform-r2', bytes: 2048, objects: 3 },
    });
  });
});

// ---------------------------------------------------------------- SQL on the real migrations

const MIGRATIONS = resolve(import.meta.dirname, '../../migrations');

/** Enough of D1 for these queries: prepare / bind / first / all / run / batch (atomic). */
function sqliteD1() {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  for (const f of readdirSync(MIGRATIONS).filter(f => f.endsWith('.sql')).sort()) db.exec(readFileSync(join(MIGRATIONS, f), 'utf8'));
  class Stmt {
    constructor(
      readonly sql: string,
      readonly args: unknown[] = [],
    ) {}
    bind(...args: unknown[]) {
      return new Stmt(this.sql, args);
    }
    execute() {
      const st = db.prepare(this.sql);
      const args = this.args as (string | number | null)[];
      if (/^\s*(SELECT|WITH)\b/i.test(this.sql)) return { results: st.all(...args) as Record<string, unknown>[], success: true, meta: { changes: 0 } };
      return { results: [], success: true, meta: { changes: Number(st.run(...args).changes) } };
    }
    async first() {
      return this.execute().results[0] ?? null;
    }
    async all() {
      return this.execute();
    }
    async run() {
      return this.execute();
    }
  }
  return {
    raw: db,
    prepare: (sql: string) => new Stmt(sql),
    async batch(stmts: Stmt[]) {
      db.exec('BEGIN');
      try {
        const out = stmts.map(s => s.execute());
        db.exec('COMMIT');
        return out;
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
    },
  };
}

function seed() {
  const d1 = sqliteD1();
  const user = (id: string, email: string, opts: { at: string; role?: 'admin' | 'captain'; platform?: boolean; disabled?: number; until?: string | null }) => {
    d1.raw
      .prepare(`INSERT INTO auth_users (id, email, password_hash, name, platform_role, disabled, disabled_until, created_at, updated_at) VALUES (?, ?, 'x', ?, ?, ?, ?, ?, ?)`)
      .run(id, email, id.toUpperCase(), opts.platform ? 'admin' : 'user', opts.disabled ?? 0, opts.until ?? null, opts.at, opts.at);
    // Only organisers have a profile (0021); a captain is a player with the account (below).
    if ((opts.role ?? 'admin') === 'admin') d1.raw.prepare(`INSERT INTO profiles (id, display_name, email, role) VALUES (?, ?, ?, 'admin')`).run(id, id, email);
  };
  user('p', 'p@x.io', { at: '2026-11-01T00:00:00.000Z', platform: true });
  user('a', 'ann@x.io', { at: '2026-11-02T00:00:00.000Z' });
  user('b', 'bob@x.io', { at: '2026-11-03T00:00:00.000Z', disabled: 1 });
  user('c', 'cid@x.io', { at: '2026-11-04T00:00:00.000Z', disabled: 1, until: '2020-01-01T00:00:00.000Z' });
  user('k', 'k@invite.invalid', { at: '2026-11-05T00:00:00.000Z', role: 'captain' });
  d1.raw.exec(`INSERT INTO tournaments (id, name, slug, created_at, updated_at) VALUES ('t1', '100% Cup', 'cup-one', '2026-11-10T00:00:00.000Z', 'x'),
                                                                                      ('t2', 'Other', 'cup-two', '2026-11-11T00:00:00.000Z', 'x');
               INSERT INTO tournament_members (tournament_id, user_id, role) VALUES ('t1', 'a', 'owner'), ('t2', 'b', 'owner');
               INSERT INTO teams (id, tournament_id, name, slug) VALUES ('tm1', 't1', 'Team K', 'team-k');
               INSERT INTO players (id, tournament_id, full_name, position, user_id) VALUES ('pk', 't1', 'Captain K', 'MID', 'k');
               INSERT INTO team_members (tournament_id, team_id, player_id, assignment_type) VALUES ('t1', 'tm1', 'pk', 'captain');
               UPDATE players SET is_captain = 1 WHERE id = 'pk';`);
  return d1;
}

describe('list queries (SQLite)', () => {
  const now = '2026-12-02T00:00:00.000Z';
  const ids = async (d1: ReturnType<typeof sqliteD1>, query: string) => {
    const { sql, args } = usersPageSql(parseUserQuery(new URLSearchParams(query)), now);
    return (await d1.prepare(sql).bind(...args).all()).results.map(r => r.id);
  };

  it('users: newest first, kind and status filters (an expired disable is active), search', async () => {
    const d1 = seed();
    expect(await ids(d1, '')).toEqual(['k', 'c', 'b', 'a', 'p']);
    expect(await ids(d1, 'kind=captain')).toEqual(['k']);
    expect(await ids(d1, 'kind=organiser')).toEqual(['c', 'b', 'a', 'p']);
    expect(await ids(d1, 'status=disabled')).toEqual(['b']);
    expect(await ids(d1, 'status=active&kind=organiser')).toEqual(['c', 'a', 'p']);
    expect(await ids(d1, 'q=ANN')).toEqual(['a']);
    expect(await ids(d1, `cursor=${encodeCursor('2026-11-03T00:00:00.000Z', 'b')}`)).toEqual(['a', 'p']);
  });

  it('link accounts: players (no profile) and referees are listed with captains and labelled', async () => {
    const d1 = seed();
    // A player's account (players.user_id) and a referee's (tournament_referees); neither has a profile.
    d1.raw.exec(`INSERT INTO auth_users (id, email, password_hash, name, created_at, updated_at) VALUES ('pl', 'pl@invite.invalid', 'x', 'PL', '2026-11-06T00:00:00.000Z', 'x');
                 INSERT INTO players (id, tournament_id, full_name, position, user_id) VALUES ('p1', 't1', 'Player One', 'MID', 'pl');
                 INSERT INTO auth_users (id, email, password_hash, name, created_at, updated_at) VALUES ('rf', 'rf@invite.invalid', 'x', 'RF', '2026-11-07T00:00:00.000Z', 'x');
                 INSERT INTO tournament_referees (tournament_id, user_id, label) VALUES ('t1', 'rf', 'Pitch 1');`);
    expect(await ids(d1, 'kind=captain')).toEqual(['rf', 'pl', 'k']);
    expect(await ids(d1, 'kind=organiser')).toEqual(['c', 'b', 'a', 'p']);
    const { sql, args } = usersPageSql(parseUserQuery(new URLSearchParams('kind=captain')), now);
    const rows = (await d1.prepare(sql).bind(...args).all()).results.map(r => decodeUserRow(r as unknown as UserSqlRow));
    expect(rows.map(r => [r.id, r.kind, r.link_role])).toEqual([
      ['rf', 'captain', 'referee'],
      ['pl', 'captain', 'player'],
      ['k', 'captain', 'captain'],
    ]);
  });

  it('users: the page size plus one row', () => {
    expect(usersPageSql(parseUserQuery(new URLSearchParams()), now).sql).toMatch(new RegExp(`LIMIT ${USERS_PAGE + 1}$`));
  });

  it('tournaments: owner, LIKE wildcards matched literally, disabled filter', async () => {
    const d1 = seed();
    const run = async (query: string) => {
      const { sql, args } = tournamentsPageSql(parseTournamentQuery(new URLSearchParams(query)));
      // The migrations seed one tournament of their own; look at ours only.
      return ((await d1.prepare(sql).bind(...args).all()).results as TournamentSqlRow[]).filter(r => /^t\d$/.test(r.id));
    };
    const all = await run('');
    expect(all.map(r => [r.id, r.owner_id, r.owner_email])).toEqual([
      ['t2', 'b', 'bob@x.io'],
      ['t1', 'a', 'ann@x.io'],
    ]);
    expect((await run('q=100%25')).map(r => r.id)).toEqual(['t1']);
    expect((await run('q=0%25 C')).map(r => r.id)).toEqual(['t1']);
    expect((await run('q=%25%25')).map(r => r.id)).toEqual([]);
    expect(await run('status=disabled')).toEqual([]);
    d1.raw.exec(`UPDATE tournaments SET disabled_at = 'x' WHERE id = 't2'`);
    expect((await run('status=disabled')).map(r => r.id)).toEqual(['t2']);
  });

  it('disable by IP selects the sign-ups from that IP inside the window only', async () => {
    const d1 = seed();
    d1.raw.exec(`INSERT INTO platform_audit (action, target_type, target_id, ip, at) VALUES
      ('user.signup', 'user', 'a', '198.51.100.7', '2026-12-01T00:00:00.000Z'),
      ('user.signup', 'user', 'p', '198.51.100.7', '2026-12-01T00:00:00.000Z'),
      ('user.signup', 'user', 'b', '198.51.100.7', '2026-11-01T00:00:00.000Z'),
      ('user.signup', 'user', 'c', '198.51.100.8', '2026-12-01T00:00:00.000Z'),
      ('user.enable', 'user', 'k', '198.51.100.7', '2026-12-01T00:00:00.000Z')`);
    const rows = (await d1.prepare(SIGNUPS_FROM_IP_SQL).bind('198.51.100.7', '2026-11-25T00:00:00.000Z').all()).results.map(r => r.target_id);
    expect(rows.sort()).toEqual(['a', 'p']);
  });
});

describe('transferOwner (SQLite)', () => {
  const ctx = (d1: ReturnType<typeof sqliteD1>, userId = 'p'): Ctx =>
    ({
      env: { DB: d1 } as unknown as Env,
      session: { actor: { userId } },
      url: new URL('https://tourney.example/api/x'),
    }) as unknown as Ctx;
  const members = (d1: ReturnType<typeof sqliteD1>, t: string) =>
    d1.raw.prepare('SELECT user_id, role FROM tournament_members WHERE tournament_id = ? ORDER BY user_id').all(t).map(r => [r.user_id, r.role]);

  it('platform: adds a non-member, old owner becomes co-admin, one owner, extra statement in the batch', async () => {
    const d1 = seed();
    const audit = d1.prepare(`INSERT INTO platform_audit (action, target_type, target_id) VALUES ('tournament.transfer', 'tournament', 't1')`);
    await transferOwner(ctx(d1), 't1', 'c', { addIfMissing: true, enforceQuota: false, invitedBy: 'p', extra: [audit as unknown as D1PreparedStatement] });
    expect(members(d1, 't1')).toEqual([
      ['a', 'admin'],
      ['c', 'owner'],
    ]);
    expect(d1.raw.prepare(`SELECT COUNT(*) AS n FROM platform_audit WHERE action = 'tournament.transfer'`).get()).toMatchObject({ n: 1 });
  });

  it('owner route: only to a co-admin; never to the current owner', async () => {
    const d1 = seed();
    const err = await transferOwner(ctx(d1, 'a'), 't1', 'c', { addIfMissing: false }).catch(e => e);
    expect([err.status, err.code]).toEqual([400, 'not_a_member']);
    const own = await transferOwner(ctx(d1, 'a'), 't1', 'a', { addIfMissing: true }).catch(e => e);
    expect(own.status).toBe(400);
    expect(members(d1, 't1')).toEqual([['a', 'owner']]);
  });

  it('quota from the platform setting tournaments_per_account', async () => {
    const d1 = seed();
    d1.raw.exec(`INSERT INTO platform_settings (key, value) VALUES ('tournaments_per_account', '1')`);
    // b already owns t2: with the setting at 1, b cannot receive t1.
    const err = await transferOwner(ctx(d1), 't1', 'b', { addIfMissing: true }).catch(e => e);
    expect([err.status, err.code, err.details]).toEqual([403, 'quota_tournaments', { limit: 1 }]);
    expect(members(d1, 't1')).toEqual([['a', 'owner']]);
  });
});

describe('platform handlers write the rollback mirrors and both session tables (SQLite)', () => {
  const adminCtx = (d1: ReturnType<typeof sqliteD1>, body: unknown): Ctx => {
    const url = new URL('https://tourney.example/api/platform/x');
    return {
      request: new Request(url, { method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.5' }, body: JSON.stringify(body) }),
      url,
      env: { DB: d1 } as unknown as Env,
      exec: { waitUntil() {} } as unknown as ExecutionContext,
      session: {
        sessionId: 's',
        kind: 'organiser',
        mustChangePassword: false,
        impersonatedBy: null,
        expiresAt: '2099-01-01T00:00:00.000Z',
        actor: { userId: 'p', email: 'p@x.io', role: 'admin', displayName: 'P', isPlatformAdmin: true, memberships: {}, captainTournamentId: null },
      },
    };
  };
  const user = (d1: ReturnType<typeof sqliteD1>, id: string) =>
    d1.raw.prepare('SELECT platform_role, is_platform_admin, disabled, disabled_reason FROM auth_users WHERE id = ?').get(id);
  const sessions = (d1: ReturnType<typeof sqliteD1>, id: string) => [
    Number((d1.raw.prepare('SELECT COUNT(*) AS n FROM auth_sessions WHERE user_id = ?').get(id) as { n: number }).n),
    Number((d1.raw.prepare('SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?').get(id) as { n: number }).n),
  ];
  const audits = (d1: ReturnType<typeof sqliteD1>) =>
    d1.raw.prepare('SELECT action, actor_user_id, target_id, ip FROM platform_audit ORDER BY id').all().map(r => ({ ...r }));

  it('grant / revoke: platform_role and is_platform_admin together, one audit row each', async () => {
    const d1 = seed();
    expect((await setPlatformAdmin(adminCtx(d1, { grant: true }), { id: 'a' })).status).toBe(200);
    expect(user(d1, 'a')).toMatchObject({ platform_role: 'admin', is_platform_admin: 1 });
    expect((await setPlatformAdmin(adminCtx(d1, { grant: false }), { id: 'a' })).status).toBe(200);
    expect(user(d1, 'a')).toMatchObject({ platform_role: 'user', is_platform_admin: 0 });
    expect(audits(d1)).toEqual([
      { action: 'user.platform_admin.grant', actor_user_id: 'p', target_id: 'a', ip: '203.0.113.5' },
      { action: 'user.platform_admin.revoke', actor_user_id: 'p', target_id: 'a', ip: '203.0.113.5' },
    ]);
  });

  it('revoke is refused when it would leave no platform admin', async () => {
    const d1 = seed();
    // The acting admin lost the role after the request was authorised (a race): `a` is the last one.
    d1.raw.exec(`UPDATE auth_users SET platform_role = 'admin' WHERE id = 'a'; UPDATE auth_users SET platform_role = 'user' WHERE id = 'p'`);
    const err = await setPlatformAdmin(adminCtx(d1, { grant: false }), { id: 'a' }).catch(e => e);
    expect([err.status, err.code]).toEqual([400, 'last_platform_admin']);
    expect(user(d1, 'a')).toMatchObject({ platform_role: 'admin' });
  });

  it('disable: flag and reason, rows deleted in auth_sessions and sessions, one audit row', async () => {
    const d1 = seed();
    d1.raw.exec(`INSERT INTO auth_sessions (id, token, user_id, expires_at, created_at, updated_at) VALUES ('s1', 'tok1', 'a', '2099-01-01', 'x', 'x');
                 INSERT INTO sessions (id, user_id, expires_at) VALUES ('h1', 'a', '2099-01-01');
                 INSERT INTO auth_sessions (id, token, user_id, expires_at, created_at, updated_at) VALUES ('s2', 'tok2', 'c', '2099-01-01', 'x', 'x');`);
    expect(sessions(d1, 'a')).toEqual([1, 1]);
    expect((await disableUser(adminCtx(d1, { reason: 'spam' }), { id: 'a' })).status).toBe(200);
    expect(user(d1, 'a')).toMatchObject({ disabled: 1, disabled_reason: 'spam' });
    expect(sessions(d1, 'a')).toEqual([0, 0]);
    expect(sessions(d1, 'c')).toEqual([1, 0]);
    expect(audits(d1).map(r => r.action)).toEqual(['user.disable']);
  });
});
