/**
 * WP2: accounts, tenants and members (docs/design/MULTI_TENANT.md sections 3.1 and 8.1).
 * Pure helpers, plus the Google routes and the recovery link run against the real migrations on an
 * in-memory SQLite (node:sqlite) behind a small D1 adapter, so rate limits can be exercised on a
 * non-local host, which the API tests (wrangler dev on 127.0.0.1, RATE_LIMITS off) cannot do.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { spawnSync } from 'node:child_process';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RecoverResult } from '../../src/types/tenancy';
import { getEngine } from '../auth/engine';
import { randomToken, sha256Hex } from '../auth/invite';
import type { Ctx } from '../context';
import { HttpError } from '../http';
import { APP_LIMITS } from '../limits';
import { appConfig, buildAppConfig, gone, inviteLanding } from '../routes/auth';
import { callback as googleCallback, googleEnabledWith, safeNext, start as googleStart } from '../routes/google';
import { RECOVERY_GLOBAL_HOUR, RECOVERY_PER_IP_HOUR, recoveryIdentifier, redeem } from '../routes/recovery';
import { nonceMatches } from '../auth/handRolled';
import { loadSession } from '../auth/session';
import { settingDefaults } from '../platform/settings';
import type { PlatformSettings, SignupMode } from '../../src/types/platform';
import { OAUTH_STARTS_PER_IP_HOUR } from '../limits';
import { inviteError, memberInviteState } from '../routes/members';
import { parseCreateInput, purgeTournamentMedia } from '../routes/tenants';

// ---------------------------------------------------------------- D1 on node:sqlite

const MIGRATIONS = resolve(import.meta.dirname, '../../migrations');

interface Result {
  results: Record<string, unknown>[];
  success: true;
  meta: { changes: number };
}

/** Enough of D1 for the route handlers: prepare / bind / first / all / run / batch (atomic). */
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
    execute(): Result {
      const st = db.prepare(this.sql);
      const args = this.args as (string | number | null)[];
      if (/^\s*(SELECT|WITH)\b/i.test(this.sql) || /\bRETURNING\b/i.test(this.sql)) {
        return { results: st.all(...args) as Record<string, unknown>[], success: true, meta: { changes: 0 } };
      }
      const r = st.run(...args);
      return { results: [], success: true, meta: { changes: Number(r.changes) } };
    }
    async first(col?: string) {
      const row = this.execute().results[0] ?? null;
      return col && row ? row[col] : row;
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
    exec: async (sql: string) => {
      db.exec(sql);
      return { count: 0, duration: 0 };
    },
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
    count: (sql: string, ...args: (string | number)[]) => Number((db.prepare(sql).get(...args) as { n: number }).n),
  };
}

type FakeD1 = ReturnType<typeof sqliteD1>;

function makeCtx(opts: {
  db: FakeD1;
  host?: string;
  body?: unknown;
  ip?: string;
  env?: Record<string, string | undefined>;
}): Ctx {
  const url = new URL(`https://${opts.host ?? 'tourney.example'}/api/auth/signup`);
  if (opts.host === '127.0.0.1' || opts.host === 'localhost') url.protocol = 'http:';
  const request = new Request(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'cf-connecting-ip': opts.ip ?? '203.0.113.7' },
    body: JSON.stringify(opts.body ?? {}),
  });
  return {
    request,
    url,
    env: {
      DB: opts.db,
      SIGNUP_MODE: 'open',
      RATE_LIMITS: 'on',
      SESSION_TTL_DAYS: '14',
      DEFAULT_TOURNAMENT_SLUG: 'tourney-cup-2026',
      BETTER_AUTH_SECRET: 'unit-test-better-auth-secret-0123456789',
      BETTER_AUTH_URL: 'https://tourney.example',
      ...opts.env,
    } as unknown as Env,
    exec: { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext,
    session: null,
  };
}

const errorOf = async (p: Promise<unknown>): Promise<HttpError> => {
  try {
    await p;
  } catch (e) {
    if (e instanceof HttpError) return e;
    throw e;
  }
  throw new Error('expected an HttpError');
};

let n = 0;
const person = (over: Record<string, unknown> = {}) => ({
  email: `person-${++n}@example.com`,
  password: 'a-long-password',
  display_name: `Person ${n}`,
  ...over,
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// ---------------------------------------------------------------- appConfig and Turnstile

describe('appConfig', () => {
  const cfg = (host: string, env: Record<string, string | undefined>, settings: Partial<PlatformSettings> = {}) =>
    buildAppConfig({ url: new URL(`https://${host}/`), env: { SIGNUP_MODE: 'open', ...env } as unknown as Env }, { ...settingDefaults(), ...settings });

  it('sign-up follows SIGNUP_MODE everywhere (no Turnstile: Google is the only way in)', () => {
    expect(cfg('localhost', {}).signup).toBe('open');
    expect(cfg('tourney.example', {}).signup).toBe('open');
    expect(cfg('127.0.0.1', { SIGNUP_MODE: 'invite' }).signup).toBe('invite');
    expect(cfg('tourney.example', { SIGNUP_MODE: 'invite' }).signup).toBe('invite');
  });

  it('treats closed and unknown modes as closed', () => {
    expect(cfg('localhost', { SIGNUP_MODE: 'closed' }).signup).toBe('closed');
    expect(cfg('localhost', { SIGNUP_MODE: 'yes please' }).signup).toBe('closed');
    expect(cfg('tourney.example', { SIGNUP_MODE: '' }).signup).toBe('closed');
  });

  it('carries the default slug and limits, and no Turnstile key any more', () => {
    const c = cfg('tourney.example', { TURNSTILE_SITE_KEY: '0xKEY', TURNSTILE_SECRET: 'sec', DEFAULT_TOURNAMENT_SLUG: 'cup' });
    expect('turnstile_site_key' in c).toBe(false);
    expect(c.default_tournament_slug).toBe('cup');
    expect(c.email).toBe(false);
    expect(c.limits).toEqual(APP_LIMITS);
  });

  it('the tournaments-per-account cap follows the platform setting (same source as effectiveLimits)', () => {
    expect(cfg('localhost', {}, { tournaments_per_account: 7 }).limits).toEqual({ ...APP_LIMITS, tournaments_per_account: 7 });
  });

  it('sign-up is the stricter of the SIGNUP_MODE var and the signup_mode setting', () => {
    const mode = (v: string, setting: SignupMode) => cfg('localhost', { SIGNUP_MODE: v }, { signup_mode: setting }).signup;
    expect(mode('open', 'open')).toBe('open');
    expect(mode('open', 'invite')).toBe('invite');
    expect(mode('open', 'closed')).toBe('closed');
    expect(mode('invite', 'open')).toBe('invite');
    expect(mode('closed', 'open')).toBe('closed');
    expect(mode('invite', 'closed')).toBe('closed');
  });

  it('google: true only with both secrets AND the setting on (truth table)', () => {
    const both = { GOOGLE_CLIENT_ID: 'id.apps.googleusercontent.com', GOOGLE_CLIENT_SECRET: 'GOCSPX-x' };
    const rows: [Record<string, string>, 'on' | 'off', boolean][] = [
      [both, 'on', true],
      [both, 'off', false],
      [{ GOOGLE_CLIENT_ID: both.GOOGLE_CLIENT_ID }, 'on', false],
      [{ GOOGLE_CLIENT_SECRET: both.GOOGLE_CLIENT_SECRET }, 'on', false],
      [{ GOOGLE_CLIENT_ID: ' ', GOOGLE_CLIENT_SECRET: both.GOOGLE_CLIENT_SECRET }, 'on', false],
      [{}, 'on', false],
      [{}, 'off', false],
    ];
    for (const [env, setting, want] of rows) {
      expect([env, setting, cfg('tourney.example', env, { google_signin: setting }).google]).toEqual([env, setting, want]);
      expect(googleEnabledWith(env as unknown as Env, { google_signin: setting })).toBe(want);
    }
  });

  it('async form reads platform_settings (defaults when no row: Google off, mode from the var)', async () => {
    const db = sqliteD1();
    const env = { DB: db, SIGNUP_MODE: 'open', GOOGLE_CLIENT_ID: 'id', GOOGLE_CLIENT_SECRET: 's' } as unknown as Env;
    const at = (host: string) => ({ url: new URL(`http://${host}/`), env });
    expect(await appConfig(at('localhost'))).toMatchObject({ signup: 'open', google: false });
    db.raw.exec(`INSERT INTO platform_settings (key, value) VALUES ('google_signin', '"on"'), ('signup_mode', '"invite"')`);
    expect(await appConfig(at('localhost'))).toMatchObject({ signup: 'invite', google: true });
    // An invalid stored value falls back to the default.
    db.raw.exec(`UPDATE platform_settings SET value = '"maybe"' WHERE key = 'google_signin'`);
    expect((await appConfig(at('localhost'))).google).toBe(false);
  });
});

// ---------------------------------------------------------------- input validation

describe('parseCreateInput', () => {
  const reason = (body: Record<string, unknown>) => {
    try {
      parseCreateInput(body);
      return 'ok';
    } catch (e) {
      const d = (e as HttpError).details as { field: string; reason?: string };
      return d.reason ? `${d.field}:${d.reason}` : d.field;
    }
  };

  it('applies defaults: public, 20 s timer, no settings', () => {
    expect(parseCreateInput({ name: ' Sunday League ', slug: 'sunday-league' })).toEqual({
      name: 'Sunday League',
      slug: 'sunday-league',
      tournament_date: null,
      venue_name: null,
      is_public: true,
      timer_seconds: 20,
      settings: {},
      sport: 'football',
      badminton: null,
    });
  });

  it('takes the sport; badminton gets its categories and courts (two courts by default)', () => {
    const p = parseCreateInput({ name: 'Smash', slug: 'smash-2026', sport: 'badminton' });
    expect(p.sport).toBe('badminton');
    expect(p.badminton).toEqual({ categories: [], courts: ['Court 1', 'Court 2'] });
    const q = parseCreateInput({
      name: 'Smash',
      slug: 'smash-2026',
      sport: 'badminton',
      badminton: { courts: ['A', 'B', 'C'], categories: [{ id: 'MS', name: "Men's Singles", kind: 'MS', doubles: false, rules: { best_of: 1, points_to_win: 11 } }] },
    });
    expect(q.badminton?.courts).toEqual(['A', 'B', 'C']);
    expect(q.badminton?.categories[0]).toMatchObject({ id: 'MS', rules: { best_of: 1, points_to_win: 11, cap: 15 }, format: 'lucky_loser' });
  });

  it('rejects an unknown sport, badminton settings on football and bad category ids', () => {
    const ok = { name: 'Cup', slug: 'cup-2027' };
    expect(reason({ ...ok, sport: 'cricket' })).toBe('sport');
    expect(reason({ ...ok, badminton: { courts: ['A'] } })).toBe('badminton');
    expect(reason({ ...ok, sport: 'badminton', badminton: { categories: [{ id: 'ms', name: 'x' }] } })).toBe('badminton');
    expect(reason({ ...ok, sport: 'badminton', badminton: { categories: [{ id: 'MS', name: 'x' }, { id: 'MS', name: 'y' }] } })).toBe('badminton');
  });

  it('accepts every wizard field', () => {
    const p = parseCreateInput({
      name: 'Cup',
      slug: 'cup-2027',
      tournament_date: '2027-05-01',
      venue_name: 'Turf 3',
      is_public: false,
      timer_seconds: 45,
      settings: { max_teams: 8, token_budget_per_team: 500, min_squad_size: 5, max_squad_size: 9, min_starting_bid: 10, bid_increment: 5, max_players_per_team_auction: 6, format: 'round_robin' },
    });
    expect(p.is_public).toBe(false);
    expect(p.settings).toMatchObject({ max_teams: 8, format: 'round_robin' });
  });

  it('rejects bad names, slugs, dates, timers and settings', () => {
    const ok = { name: 'Cup', slug: 'cup-2027' };
    expect(reason({ ...ok, name: '' })).toBe('name');
    expect(reason({ ...ok, slug: 'Cup' })).toBe('slug:invalid');
    expect(reason({ ...ok, slug: 'a--b' })).toBe('slug:invalid');
    expect(reason({ ...ok, slug: 'ab' })).toBe('slug:invalid');
    expect(reason({ ...ok, slug: 'dashboard' })).toBe('slug:reserved');
    expect(reason({ ...ok, tournament_date: '1 May' })).toBe('tournament_date');
    expect(reason({ ...ok, timer_seconds: 9 })).toBe('timer_seconds');
    expect(reason({ ...ok, timer_seconds: 121 })).toBe('timer_seconds');
    expect(reason({ ...ok, is_public: 'yes' })).toBe('is_public');
    expect(reason({ ...ok, settings: { max_teams: APP_LIMITS.teams_per_tournament + 1 } })).toBe('settings.max_teams');
    expect(reason({ ...ok, settings: { max_teams: APP_LIMITS.teams_per_tournament } })).toBe('ok');
    expect(reason({ ...ok, settings: { min_squad_size: 9, max_squad_size: 8 } })).toBe('settings.max_squad_size');
    expect(reason({ ...ok, settings: { points_win: 4 } })).toBe('settings.points_win');
    expect(reason({ ...ok, settings: { format: 'league' } })).toBe('settings.format');
    expect(reason({ ...ok, status: 'completed' })).toBe('status');
  });
});

// ---------------------------------------------------------------- invite state machine, landing

describe('co-admin invite state', () => {
  const now = Date.parse('2026-12-01T12:00:00.000Z');
  const base = { accepted_at: null, revoked_at: null, expires_at: '2026-12-08T12:00:00.000Z' };

  it('active -> accepted | revoked | expired; accepted and revoked win over expiry', () => {
    expect(memberInviteState(base, now)).toBe('active');
    expect(memberInviteState({ ...base, accepted_at: '2026-12-01T13:00:00.000Z' }, now)).toBe('accepted');
    expect(memberInviteState({ ...base, revoked_at: '2026-12-01T13:00:00.000Z' }, now)).toBe('revoked');
    expect(memberInviteState({ ...base, expires_at: '2026-12-01T12:00:00.000Z' }, now)).toBe('expired');
    expect(memberInviteState({ ...base, expires_at: 'garbage' }, now)).toBe('expired');
    expect(memberInviteState({ accepted_at: 'x', revoked_at: 'y', expires_at: '2000-01-01T00:00:00Z' }, now)).toBe('accepted');
  });

  it('maps states to 401 codes', () => {
    expect([inviteError('invalid'), inviteError('expired'), inviteError('revoked'), inviteError('accepted')].map(e => [e.status, e.code])).toEqual([
      [401, 'invite_invalid'],
      [401, 'invite_expired'],
      [401, 'invite_revoked'],
      [401, 'invite_used'],
    ]);
  });

  it('captain invite links land on their squad in their tournament (the console while the auction is live), organisers on the dashboard', () => {
    expect(inviteLanding('captain', 'alpha-cup')).toBe('/t/alpha-cup/captain/squad');
    expect(inviteLanding('captain', 'alpha-cup', false)).toBe('/t/alpha-cup/captain/squad');
    expect(inviteLanding('captain', 'alpha-cup', true)).toBe('/t/alpha-cup/captain/auction');
    expect(inviteLanding('captain', null)).toBe('/captain/squad');
    expect(inviteLanding('captain', null, true)).toBe('/captain/auction');
    expect(inviteLanding('admin', 'alpha-cup')).toBe('/dashboard');
    expect(inviteLanding('admin', 'alpha-cup', true)).toBe('/dashboard');
  });
});

// ---------------------------------------------------------------- R2 cleanup

describe('purgeTournamentMedia', () => {
  it('deletes every key under <bucket>/<tournament>/ in the three buckets, paging, and nothing else', async () => {
    const stored = [
      ...Array.from({ length: 5 }, (_, i) => `player-photos/T1/${i}.webp`),
      'team-logos/T1/a.webp',
      'tournament-assets/T1/banner.webp',
      'player-photos/T10/keep.webp',
      'player-photos/T2/keep.webp',
    ];
    const deleted: string[] = [];
    const media = {
      async list({ prefix, cursor }: { prefix: string; cursor?: string }) {
        const all = stored.filter(k => k.startsWith(prefix)).sort();
        const start = cursor ? Number(cursor) : 0;
        const page = all.slice(start, start + 2); // tiny pages to exercise the cursor
        return { objects: page.map(key => ({ key })), truncated: start + 2 < all.length, cursor: String(start + 2) };
      },
      async delete(keys: string[]) {
        deleted.push(...keys);
      },
    };
    expect(await purgeTournamentMedia(media as unknown as R2Bucket, 'T1')).toBe(7);
    expect(deleted.sort()).toEqual(stored.filter(k => k.includes('/T1/')).sort());
  });
});

// ---------------------------------------------------------------- Google routes, removed password routes, the recovery link

describe('Google sign-in routes and the recovery link (handlers on the real schema)', () => {
  const GOOGLE_ENV = { GOOGLE_CLIENT_ID: 'unit.apps.googleusercontent.com', GOOGLE_CLIENT_SECRET: 'GOCSPX-unit', GOOGLE_OAUTH_MOCK: 'http://127.0.0.1:4999' };

  /** A Ctx for any route, with a cookie header and the session loaded like handleApi does. */
  const routeCtx = async (o: { db: FakeD1; path: string; method?: string; host?: string; body?: unknown; cookie?: string; ip?: string; env?: Record<string, string | undefined> }): Promise<Ctx> => {
    const base = makeCtx({ db: o.db, host: o.host, ip: o.ip, env: { ...GOOGLE_ENV, ...o.env } });
    const url = new URL(o.path, base.url);
    const method = o.method ?? 'POST';
    const headers: Record<string, string> = { 'cf-connecting-ip': o.ip ?? '203.0.113.7' };
    if (o.cookie) headers.cookie = o.cookie;
    if (method !== 'GET') headers['content-type'] = 'application/json';
    const request = new Request(url, { method, headers, body: method === 'GET' ? undefined : JSON.stringify(o.body ?? {}) });
    return { ...base, url, request, session: await loadSession(base.env, request) };
  };
  const googleOn = (db: FakeD1) => db.raw.exec(`INSERT OR REPLACE INTO platform_settings (key, value) VALUES ('google_signin', '"on"')`);
  const setting = (db: FakeD1, key: string, value: string) => db.raw.prepare(`INSERT OR REPLACE INTO platform_settings (key, value) VALUES (?, ?)`).run(key, JSON.stringify(value));
  const lastState = (db: FakeD1) =>
    JSON.parse((db.raw.prepare(`SELECT value FROM auth_verifications ORDER BY created_at DESC, rowid DESC LIMIT 1`).get() as { value: string }).value) as {
      allowSignUp: boolean;
      next: string;
      intent: string;
      nonce: string;
    };
  /** An organiser account (no sign-in method, as 0008 or a script leaves one) and a signed-in Cookie header for it. */
  const organiser = async (db: FakeD1, host = 'localhost', o: { disabled?: boolean } = {}) => {
    const p = person();
    const userId = crypto.randomUUID();
    const at = new Date().toISOString();
    db.raw
      .prepare(`INSERT INTO auth_users (id, email, password_hash, name, disabled, created_at, updated_at) VALUES (?, ?, '!no-password', ?, ?, ?, ?)`)
      .run(userId, p.email, p.display_name, o.disabled ? 1 : 0, at, at);
    db.raw.prepare(`INSERT INTO profiles (id, display_name, email, role) VALUES (?, ?, ?, 'admin')`).run(userId, p.display_name, p.email);
    const c = makeCtx({ db, host });
    const { setCookies } = await (await getEngine(c)).signInUser(c, userId);
    const cookie = setCookies
      .filter(x => /^(__Secure-)?tf\.session_token=[^;]/.test(x))
      .map(x => x.split(';')[0])
      .join('; ');
    return { userId, email: p.email, cookie };
  };
  /** A tf_session (sessions table) for an existing user. */
  const legacySession = async (db: FakeD1, userId: string) => {
    const token = `legacy-${crypto.randomUUID()}`;
    const at = new Date().toISOString();
    db.raw
      .prepare(`INSERT INTO sessions (id, user_id, created_at, expires_at, last_seen_at) VALUES (?, ?, ?, ?, ?)`)
      .run(await sha256Hex(token), userId, at, new Date(Date.now() + 86_400_000).toISOString(), at);
    return `tf_session=${token}`;
  };
  const captainAccount = (db: FakeD1) => {
    const id = crypto.randomUUID();
    const at = new Date().toISOString();
    const tid = (db.raw.prepare(`SELECT id FROM tournaments LIMIT 1`).get() as { id: string }).id;
    db.raw.prepare(`INSERT INTO auth_users (id, email, password_hash, created_at, updated_at) VALUES (?, ?, '!no-password', ?, ?)`).run(id, `${id}@invite.invalid`, at, at);
    // A captain (0021): a player with the account, on a squad, flagged.
    const team = crypto.randomUUID();
    db.raw.prepare(`INSERT INTO teams (id, tournament_id, name, slug) VALUES (?, ?, ?, ?)`).run(team, tid, `Cap ${id.slice(0, 8)}`, `cap-${id.slice(0, 8)}`);
    db.raw.prepare(`INSERT INTO players (id, tournament_id, full_name, position, user_id) VALUES (?, ?, 'Cap', 'MID', ?)`).run(id, tid, id);
    db.raw.prepare(`INSERT INTO team_members (tournament_id, team_id, player_id, assignment_type) VALUES (?, ?, ?, 'captain')`).run(tid, team, id);
    db.raw.prepare(`UPDATE players SET is_captain = 1 WHERE id = ?`).run(id);
    return id;
  };

  it('safeNext keeps same-site paths only (fromPath rules)', () => {
    expect(safeNext('/t/cup/admin?tab=teams#x', '/dashboard')).toBe('/t/cup/admin?tab=teams#x');
    for (const bad of ['//evil.example', 'https://evil.example/', '/\\evil.example', 'dashboard', '', '/login', '/signup?x=1', '/a\nb', 42, null, `/${'x'.repeat(600)}`]) {
      expect([bad, safeNext(bad, '/dashboard')]).toEqual([bad, '/dashboard']);
    }
    expect(safeNext('/loginhelp', '/dashboard')).toBe('/loginhelp');
  });

  it('nonce: must match exactly, everywhere (no localhost exception)', () => {
    expect(nonceMatches('abc', 'abc')).toBe(true);
    expect(nonceMatches('abd', 'abc')).toBe(false);
    expect(nonceMatches(undefined, 'abc')).toBe(false);
    expect(nonceMatches(null, 'abc')).toBe(false);
    expect(nonceMatches('', '')).toBe(false);
    expect(nonceMatches(undefined, undefined)).toBe(false);
  });

  it('start: 404 google_off unless both secrets are set and the setting is on', async () => {
    const db = sqliteD1();
    const off = await errorOf(googleStart(await routeCtx({ db, path: '/api/auth/google/start', body: { intent: 'continue' } }), {}));
    expect([off.status, off.code]).toEqual([404, 'google_off']);
    googleOn(db);
    const noSecret = await errorOf(googleStart(await routeCtx({ db, path: '/api/auth/google/start', body: {}, env: { GOOGLE_CLIENT_SECRET: '' } }), {}));
    expect([noSecret.status, noSecret.code]).toEqual([404, 'google_off']);
    expect(db.count('SELECT COUNT(*) AS n FROM auth_verifications')).toBe(0);
    const bad = await errorOf(googleStart(await routeCtx({ db, path: '/api/auth/google/start', body: { intent: 'steal' } }), {}));
    expect([bad.status, bad.details]).toEqual([400, { field: 'intent' }]);
  });

  it('start: real Google off localhost (GOOGLE_OAUTH_MOCK ignored); PKCE, state, nonce, __Secure- state cookie', async () => {
    const db = sqliteD1();
    googleOn(db);
    const res = await googleStart(await routeCtx({ db, path: '/api/auth/google/start', body: { next: '//evil.example' } }), {});
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const url = new URL(((await res.json()) as { url: string }).url);
    expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(url.searchParams.get('redirect_uri')).toBe('https://tourney.example/api/auth/callback/google');
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('nonce')).toMatch(/^[A-Za-z0-9]{32}$/);
    expect(url.searchParams.get('state')).toMatch(/^[A-Za-z0-9]{32}$/);
    const state = res.headers.getSetCookie().find(x => x.startsWith('__Secure-tf.state='))!;
    expect(state).toMatch(/HttpOnly/);
    expect(state).toMatch(/SameSite=Lax/);
    expect(state).toMatch(/Max-Age=600/);
    expect(lastState(db)).toMatchObject({ intent: 'continue', next: '/dashboard', allowSignUp: true, nonce: url.searchParams.get('nonce') });
  });

  it(`start: ${OAUTH_STARTS_PER_IP_HOUR} per IP per hour, then 429 (RATE_LIMITS=off ignored off localhost)`, async () => {
    const db = sqliteD1();
    googleOn(db);
    const go = async (ip: string) => googleStart(await routeCtx({ db, path: '/api/auth/google/start', body: { intent: 'continue' }, ip, env: { RATE_LIMITS: 'off' } }), {});
    for (let i = 0; i < OAUTH_STARTS_PER_IP_HOUR; i++) expect((await go('192.0.2.80')).status).toBe(200);
    const e = await errorOf(go('192.0.2.80'));
    expect([e.status, e.code]).toEqual([429, 'rate_limited']);
    expect((await go('192.0.2.81')).status).toBe(200);
    expect(db.count(`SELECT COUNT(*) AS n FROM rate_events WHERE bucket = 'oauth_start' AND key = '192.0.2.80'`)).toBe(OAUTH_STARTS_PER_IP_HOUR);
  });

  it('start: a new account is allowed in open mode, or invite mode with a usable invite token only', async () => {
    const db = sqliteD1();
    googleOn(db);
    const allow = async (body: Record<string, unknown>, env: Record<string, string> = {}) => {
      expect((await googleStart(await routeCtx({ db, host: 'localhost', path: '/api/auth/google/start', body, env }), {})).status).toBe(200);
      return lastState(db).allowSignUp;
    };
    expect(await allow({})).toBe(true);
    expect(await allow({}, { SIGNUP_MODE: 'closed' })).toBe(false);
    setting(db, 'signup_mode', 'closed');
    expect(await allow({})).toBe(false);
    setting(db, 'signup_mode', 'invite');
    expect(await allow({})).toBe(false);
    expect(await allow({ invite_token: 'B'.repeat(43) })).toBe(false); // unknown token: sign-in still possible, no throw
    const tid = (db.raw.prepare(`SELECT id FROM tournaments LIMIT 1`).get() as { id: string }).id;
    const token = 'C'.repeat(43);
    db.raw
      .prepare(`INSERT INTO member_invites (id, tournament_id, token_hash, created_at, expires_at) VALUES ('inv-g', ?, ?, ?, ?)`)
      .run(tid, await sha256Hex(token), new Date().toISOString(), new Date(Date.now() + 86_400_000).toISOString());
    expect(await allow({ invite_token: token, next: '/join' })).toBe(true);
    expect(lastState(db).next).toBe('/join');
    expect(db.count(`SELECT COUNT(*) AS n FROM member_invites WHERE accepted_at IS NULL`)).toBe(1); // not consumed
    const bad = await errorOf(googleStart(await routeCtx({ db, host: 'localhost', path: '/api/auth/google/start', body: { invite_token: 7 } }), {}));
    expect(bad.status).toBe(400);
  });

  it('start link: organiser session only (signed out 401, captain 403, pre-phase-2 tf_session 400); never a sign-up', async () => {
    const db = sqliteD1();
    googleOn(db);
    const link = async (cookie?: string) => routeCtx({ db, host: 'localhost', path: '/api/auth/google/start', body: { intent: 'link' }, cookie });
    expect((await errorOf(googleStart(await link(), {}))).status).toBe(401);
    const cap = await errorOf(googleStart(await link(await legacySession(db, captainAccount(db))), {}));
    expect([cap.status, cap.code]).toEqual([403, 'forbidden']);
    const org = await organiser(db);
    const legacy = await errorOf(googleStart(await link(await legacySession(db, org.userId)), {}));
    expect([legacy.status, legacy.code]).toEqual([400, 'sign_in_again']);
    const ok = await googleStart(await link(org.cookie), {});
    expect(ok.status).toBe(200);
    expect(lastState(db)).toMatchObject({ intent: 'link', allowSignUp: false, next: '/account' });
    // Link starts are not rate limited by IP (they need a session).
    expect(db.count(`SELECT COUNT(*) AS n FROM rate_events WHERE bucket = 'oauth_start'`)).toBe(0);
  });

  it('callback: always a redirect; Google off -> /login?error=google_failed and the state cookie is cleared', async () => {
    const db = sqliteD1();
    const res = await googleCallback(await routeCtx({ db, host: 'localhost', method: 'GET', path: '/api/auth/callback/google?code=x&state=y' }), {});
    expect([res.status, res.headers.get('location')]).toEqual([302, '/login?error=google_failed']);
    expect(res.headers.getSetCookie().some(x => /^tf\.state=;/.test(x) && /Max-Age=0/.test(x))).toBe(true);
    expect(res.headers.getSetCookie().some(x => x.startsWith('tf.session_token='))).toBe(false);
    googleOn(db);
    const noState = await googleCallback(await routeCtx({ db, host: 'localhost', method: 'GET', path: '/api/auth/callback/google?code=x&state=y' }), {});
    expect([noState.status, noState.headers.get('location')]).toEqual([302, '/login?error=state_mismatch']);
  });

  it('the password routes are gone: 410 password_sign_in_removed', async () => {
    const db = sqliteD1();
    const e = await errorOf(gone(await routeCtx({ db, host: 'localhost', path: '/api/auth/login', body: { email: 'a@b.c', password: 'x'.repeat(10) } })));
    expect([e.status, e.code]).toEqual([410, 'password_sign_in_removed']);
    expect(db.count('SELECT COUNT(*) AS n FROM auth_sessions')).toBe(0);
  });

  // ---------------------------------------------------------------- recovery link

  /** Stores a recovery token for `userId` the way the script's SQL does (hash only), expiring in `minutes`. */
  const mint = async (db: FakeD1, userId: string, minutes = 15) => {
    const token = randomToken();
    const at = new Date();
    db.raw
      .prepare('INSERT INTO auth_verifications (id, identifier, value, expires_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(crypto.randomUUID(), await recoveryIdentifier(token), JSON.stringify({ user_id: userId }), new Date(at.getTime() + minutes * 60_000).toISOString(), at.toISOString(), at.toISOString());
    return token;
  };
  let ipSeq = 0;
  /** POST /api/auth/recover from a fresh IP (unless given), on localhost with RATE_LIMITS=off (ignored here). */
  const recover = async (db: FakeD1, token: unknown, o: { ip?: string; cookie?: string; host?: string } = {}) =>
    redeem(await routeCtx({ db, host: o.host ?? 'localhost', path: '/api/auth/recover', body: { token }, ip: o.ip ?? `198.51.100.${++ipSeq}`, cookie: o.cookie, env: { RATE_LIMITS: 'off' } }), {});

  it('recovery: a valid link signs the organiser in once, lands on /account, is audited and leaves no token behind', async () => {
    const db = sqliteD1();
    const org = await organiser(db);
    db.raw.prepare('DELETE FROM auth_sessions').run();
    const token = await mint(db, org.userId);
    expect(db.count(`SELECT COUNT(*) AS n FROM auth_verifications WHERE identifier LIKE '%' || ? || '%'`, token)).toBe(0); // only the hash is stored
    const res = await recover(db, token);
    expect(res.status).toBe(200);
    const body = (await res.json()) as RecoverResult;
    expect(body.redirect).toBe('/account');
    expect(body.user).toMatchObject({ id: org.userId, google_linked: false, google: null });
    const cookie = res.headers.getSetCookie().find(x => x.startsWith('tf.session_token='))!;
    expect(cookie).toMatch(/HttpOnly/);
    expect(db.count('SELECT COUNT(*) AS n FROM auth_sessions WHERE user_id = ?', org.userId)).toBe(1);
    expect(db.count(`SELECT COUNT(*) AS n FROM platform_audit WHERE action = 'user.recovery_login' AND target_id = ? AND actor_user_id = ?`, org.userId, org.userId)).toBe(1);
    expect(db.count(`SELECT COUNT(*) AS n FROM auth_verifications WHERE identifier LIKE 'recovery:%'`)).toBe(0);
    // The session it opened is a real organiser session: it may start a Google link (the way back in).
    googleOn(db);
    const link = await googleStart(await routeCtx({ db, host: 'localhost', path: '/api/auth/google/start', body: { intent: 'link' }, cookie: cookie.split(';')[0] }), {});
    expect(link.status).toBe(200);
    // Reused: refused, nothing else written.
    const again = await errorOf(recover(db, token));
    expect([again.status, again.code]).toEqual([401, 'recovery_invalid']);
    expect(db.count(`SELECT COUNT(*) AS n FROM platform_audit WHERE action = 'user.recovery_login'`)).toBe(1);
  });

  it('recovery: expired, wrong, malformed, captain, unknown user and disabled are refused, and the token is spent', async () => {
    const db = sqliteD1();
    const org = await organiser(db);
    const expired = await mint(db, org.userId, -1);
    const e1 = await errorOf(recover(db, expired));
    expect([e1.status, e1.code]).toEqual([401, 'recovery_expired']);
    expect((await errorOf(recover(db, expired))).code).toBe('recovery_invalid'); // spent even though it was refused
    expect((await errorOf(recover(db, randomToken()))).code).toBe('recovery_invalid');
    for (const bad of ['short', 'x'.repeat(200), 42, null, `${randomToken().slice(0, 42)}!`]) {
      expect([bad, (await errorOf(recover(db, bad))).code]).toEqual([bad, 'recovery_invalid']);
    }
    expect((await errorOf(recover(db, await mint(db, captainAccount(db))))).code).toBe('recovery_invalid');
    expect((await errorOf(recover(db, await mint(db, 'no-such-user')))).code).toBe('recovery_invalid');
    const off = await organiser(db, 'localhost', { disabled: true });
    const e2 = await errorOf(recover(db, await mint(db, off.userId)));
    expect([e2.status, e2.code]).toEqual([403, 'account_disabled']);
    expect(db.count(`SELECT COUNT(*) AS n FROM platform_audit WHERE action = 'user.recovery_login'`)).toBe(0);
    expect(db.count(`SELECT COUNT(*) AS n FROM auth_verifications WHERE identifier LIKE 'recovery:%'`)).toBe(0);
  });

  it(`recovery: ${RECOVERY_PER_IP_HOUR} attempts per IP per hour and ${RECOVERY_GLOBAL_HOUR} platform-wide, also with RATE_LIMITS=off on localhost`, async () => {
    const db = sqliteD1();
    const org = await organiser(db);
    const ip = '203.0.113.99';
    for (let i = 0; i < RECOVERY_PER_IP_HOUR; i++) expect((await errorOf(recover(db, randomToken(), { ip }))).code).toBe('recovery_invalid');
    // Even a valid token is refused once the IP is over the limit, and it stays usable.
    const token = await mint(db, org.userId);
    const limited = await errorOf(recover(db, token, { ip }));
    expect([limited.status, limited.code]).toEqual([429, 'rate_limited']);
    expect(db.count(`SELECT COUNT(*) AS n FROM auth_verifications WHERE identifier LIKE 'recovery:%'`)).toBe(1);
    expect((await recover(db, token, { ip: '203.0.113.100' })).status).toBe(200);
    // Platform-wide: once the hour's budget is used, every IP is refused.
    const used = db.count(`SELECT COUNT(*) AS n FROM rate_events WHERE bucket = 'recovery_global'`);
    for (let i = used; i < RECOVERY_GLOBAL_HOUR; i++) await errorOf(recover(db, randomToken()));
    expect((await errorOf(recover(db, randomToken()))).code).toBe('rate_limited');
  });

  it('recovery: fails closed when the limiter cannot run (no table): nothing is redeemed', async () => {
    const db = sqliteD1();
    const org = await organiser(db);
    const token = await mint(db, org.userId);
    db.raw.exec('DROP TABLE rate_events');
    await expect(recover(db, token)).rejects.toThrow();
    expect(db.count(`SELECT COUNT(*) AS n FROM auth_verifications WHERE identifier LIKE 'recovery:%'`)).toBe(1);
    expect(db.count('SELECT COUNT(*) AS n FROM platform_audit')).toBe(0);
  });

  it('recovery: the SQL of `cf-platform.ts recovery-link` works on the real schema and its link redeems once', async () => {
    const db = sqliteD1();
    const org = await organiser(db);
    const older = await mint(db, org.userId);
    const script = resolve(import.meta.dirname, '../../scripts/cf-platform.ts');
    const run = (email: string) => spawnSync(process.execPath, [script, 'recovery-link', email, 'http://localhost:4990'], { encoding: 'utf8' });
    const r = run(org.email.toUpperCase());
    expect(r.status).toBe(0);
    expect(r.stdout).not.toMatch(/recover#/); // stdout is SQL only, safe to pipe into D1; the link is on stderr
    const url = /http:\/\/localhost:4990\/recover#([A-Za-z0-9_-]{43})/.exec(r.stderr)?.[1] ?? '';
    expect(url).toHaveLength(43);
    expect(r.stdout).not.toContain(url);
    db.raw.exec(r.stdout);
    // One link per account: the script's SQL replaced the older one.
    expect(db.count(`SELECT COUNT(*) AS n FROM auth_verifications WHERE identifier LIKE 'recovery:%'`)).toBe(1);
    expect((await errorOf(recover(db, older))).code).toBe('recovery_invalid');
    expect(db.count(`SELECT COUNT(*) AS n FROM platform_audit WHERE action = 'user.recovery_link' AND actor_email = 'cli' AND target_id = ?`, org.userId)).toBe(1);
    const exp = Date.parse((db.raw.prepare(`SELECT expires_at FROM auth_verifications WHERE identifier LIKE 'recovery:%'`).get() as { expires_at: string }).expires_at);
    expect(exp - Date.now()).toBeGreaterThan(14 * 60_000);
    expect(exp - Date.now()).toBeLessThanOrEqual(15 * 60_000 + 1000);
    expect((await recover(db, url)).status).toBe(200);
    expect((await errorOf(recover(db, url))).code).toBe('recovery_invalid');
    // Captains never get one: the SQL inserts nothing.
    const cap = captainAccount(db);
    const capEmail = `${cap}@invite.invalid`;
    db.raw.exec(run(capEmail).stdout);
    expect(db.count(`SELECT COUNT(*) AS n FROM auth_verifications WHERE identifier LIKE 'recovery:%'`)).toBe(0);
  });
});
