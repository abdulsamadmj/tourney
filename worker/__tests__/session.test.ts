/**
 * Phase 2 session bridge (docs/design/AUTH_PLATFORM_PLAN.md 2.5, 8.1): better-auth cookie parsing
 * for both names, signature accept / reject, tampered tokens, disabled_until, and loadSession over
 * the real migrations (node:sqlite behind a small D1 adapter) with a cookie the engine issued: the
 * unit-level twin of the contract test in http/bridge.api.ts. The engine contract runs against both
 * engines (hand-rolled, in use after gate G0; better-auth, kept dormant) with the fake Google, so
 * they stay interchangeable behind worker/auth/engine.ts.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createEngine as createBetterAuth, normaliseCallbackError } from '../auth/betterAuth';
import { authBaseURL, getEngine, googleConfigured, googleMockBase, type AuthEngine, type EngineConfig } from '../auth/engine';
import { createEngine as createHandRolled } from '../auth/handRolled';
import { hashPassword } from '../auth/password';
import {
  BA_COOKIE,
  BA_COOKIE_SECURE,
  DEV_AUTH_SECRET,
  authSecret,
  isDisabled,
  loadSession,
  organiserCookie,
  parseSignedCookie,
  signCookieValue,
  verifySignedCookie,
} from '../auth/session';
import { blockedByDisable, canView, impersonationGuard, requirePlatformAdmin, viewError, type Ctx } from '../context';
import { HttpError } from '../http';
import { auditRow, sanitizeDetail } from '../platform/audit';
import { parseSettingRows, stricterMode, validateSettingsPatch } from '../platform/settings';
import { storageInfo } from '../platform/storage';
import { FAKE_CLIENT_ID, FAKE_CLIENT_SECRET, startFakeGoogle, type FakeGoogle } from './http/fakeGoogle';

const SECRET = 'session-test-secret-0123456789abcdefghij';
const TOKEN = 'abcdefghijklmnopqrstuvwxyzABCDEF'; // 32 chars, like better-auth's

const req = (cookie: string | null, host = 'tourney.example', proto = 'https') =>
  new Request(`${proto}://${host}/api/auth/me`, { headers: cookie ? { cookie } : {} });

describe('better-auth cookie', () => {
  it('reads the __Secure- name first, then the plain name', () => {
    expect(organiserCookie(req(`${BA_COOKIE}=plain; ${BA_COOKIE_SECURE}=secure`))).toBe('secure');
    expect(organiserCookie(req(`tf_session=x; ${BA_COOKIE}=plain`))).toBe('plain');
    expect(organiserCookie(req('tf_session=x'))).toBeNull();
    expect(organiserCookie(req(null))).toBeNull();
  });

  it('parses token.signature (URL-encoded, split at the last dot)', async () => {
    const signed = await signCookieValue(TOKEN, SECRET);
    expect(signed).toContain('%'); // base64 '=' / '+' / '/' are encoded
    const parsed = parseSignedCookie(signed)!;
    expect(parsed.token).toBe(TOKEN);
    expect(parsed.signature).toHaveLength(44);
    expect(parseSignedCookie('no-dot-here')).toBeNull();
    expect(parseSignedCookie(`${TOKEN}.short=`)).toBeNull();
    expect(parseSignedCookie('%E0%A4%A')).toBeNull(); // malformed URI
    expect(parseSignedCookie('x'.repeat(400))).toBeNull();
  });

  it('accepts a matching signature and rejects a wrong secret, a tampered token or signature', async () => {
    const signed = await signCookieValue(TOKEN, SECRET);
    expect(await verifySignedCookie(signed, SECRET)).toBe(TOKEN);
    expect(await verifySignedCookie(signed, `${SECRET}x`)).toBeNull();
    const { signature } = parseSignedCookie(signed)!;
    const tamperedToken = encodeURIComponent(`${TOKEN.slice(0, -1)}X.${signature}`);
    expect(await verifySignedCookie(tamperedToken, SECRET)).toBeNull();
    const flipped = signature[0] === 'A' ? `B${signature.slice(1)}` : `A${signature.slice(1)}`;
    expect(await verifySignedCookie(encodeURIComponent(`${TOKEN}.${flipped}`), SECRET)).toBeNull();
    expect(await verifySignedCookie(null, SECRET)).toBeNull();
  });

  it('uses BETTER_AUTH_SECRET, the dev secret on localhost only, else none', () => {
    expect(authSecret({ BETTER_AUTH_SECRET: ' s ' }, new URL('https://tourney.example/'))).toBe('s');
    expect(authSecret({ BETTER_AUTH_SECRET: '' }, new URL('http://127.0.0.1:4890/'))).toBe(DEV_AUTH_SECRET);
    expect(authSecret({ BETTER_AUTH_SECRET: '' }, new URL('https://tourney.example/'))).toBeNull();
  });
});

describe('disabled accounts', () => {
  const now = Date.parse('2026-12-02T12:00:00.000Z');
  it('disabled without expiry, or until a future time; enabled once disabled_until passed', () => {
    expect(isDisabled(0, null, now)).toBe(false);
    expect(isDisabled(1, null, now)).toBe(true);
    expect(isDisabled(1, '2026-12-03T00:00:00.000Z', now)).toBe(true);
    expect(isDisabled(1, '2026-12-01T00:00:00.000Z', now)).toBe(false);
    expect(isDisabled(1, 'garbage', now)).toBe(true);
    expect(isDisabled(0, '2026-12-03T00:00:00.000Z', now)).toBe(false);
  });
});

describe('engine helpers', () => {
  const ctx = (host: string, env: Record<string, string | undefined> = {}) =>
    ({ url: new URL(`${host.startsWith('localhost') || host.startsWith('127.') ? 'http' : 'https'}://${host}/x`), env: env as unknown as Env }) as Pick<Ctx, 'env' | 'url'>;

  it('googleConfigured needs both secrets', () => {
    expect(googleConfigured({ GOOGLE_CLIENT_ID: 'id', GOOGLE_CLIENT_SECRET: 's' })).toBe(true);
    expect(googleConfigured({ GOOGLE_CLIENT_ID: 'id', GOOGLE_CLIENT_SECRET: ' ' })).toBe(false);
    expect(googleConfigured({})).toBe(false);
  });

  it('honours GOOGLE_OAUTH_MOCK on localhost only', () => {
    expect(googleMockBase(ctx('127.0.0.1:4890', { GOOGLE_OAUTH_MOCK: 'http://127.0.0.1:4891/x' }))).toBe('http://127.0.0.1:4891');
    expect(googleMockBase(ctx('tourney.example', { GOOGLE_OAUTH_MOCK: 'http://127.0.0.1:4891' }))).toBeNull();
    expect(googleMockBase(ctx('localhost:4890', { GOOGLE_OAUTH_MOCK: 'javascript:alert(1)' }))).toBeNull();
  });

  it('base URL: request origin on localhost, BETTER_AUTH_URL elsewhere', () => {
    expect(authBaseURL(ctx('127.0.0.1:4890', { BETTER_AUTH_URL: 'https://tourney.example' }))).toBe('http://127.0.0.1:4890');
    expect(authBaseURL(ctx('other.example', { BETTER_AUTH_URL: 'https://tourney.example/' }))).toBe('https://tourney.example');
    expect(authBaseURL(ctx('other.example', {}))).toBe('https://other.example');
  });

  it('getEngine answers 503 auth_unavailable without a secret off localhost', async () => {
    const e = await getEngine(ctx('tourney.example', {})).catch(x => x);
    expect(e).toBeInstanceOf(HttpError);
    expect([e.status, e.code]).toEqual([503, 'auth_unavailable']);
  });

  it('maps better-auth callback errors onto the five SPA codes', () => {
    expect(normaliseCallbackError('account_not_linked')).toBe('account_not_linked');
    expect(normaliseCallbackError('signup_disabled')).toBe('signup_disabled');
    expect(normaliseCallbackError('BANNED_USER')).toBe('banned');
    expect(normaliseCallbackError('state_mismatch')).toBe('state_mismatch');
    expect(normaliseCallbackError('state_not_found')).toBe('state_mismatch');
    expect(normaliseCallbackError('please_restart_the_process')).toBe('state_mismatch');
    expect(normaliseCallbackError('access_denied')).toBe('access_denied');
    expect(normaliseCallbackError('unable_to_get_user_info')).toBe('google_failed');
    expect(normaliseCallbackError(null)).toBe('google_failed');
  });
});

describe('guards', () => {
  const actor = (over: Record<string, unknown> = {}) => ({
    userId: 'u1',
    email: 'a@example.com',
    role: 'admin' as const,
    displayName: 'A',
    isPlatformAdmin: false,
    memberships: { T1: 'owner' as const },
    captainTournamentId: null,
    disabledTournaments: [] as string[],
    ...over,
  });
  const c = (a: ReturnType<typeof actor> | null, impersonatedBy: string | null = null) =>
    ({ session: a ? { sessionId: 's', kind: 'organiser', mustChangePassword: false, impersonatedBy, expiresAt: '', actor: a } : null }) as unknown as Ctx;

  it('requirePlatformAdmin: 401 signed out, 404 for others and while impersonating', () => {
    const code = (fn: () => unknown) => {
      try {
        fn();
        return 200;
      } catch (e) {
        return (e as HttpError).status;
      }
    };
    expect(code(() => requirePlatformAdmin(c(null)))).toBe(401);
    expect(code(() => requirePlatformAdmin(c(actor())))).toBe(404);
    expect(code(() => requirePlatformAdmin(c(actor({ isPlatformAdmin: true }))))).toBe(200);
    expect(code(() => requirePlatformAdmin(c(actor({ isPlatformAdmin: true }), 'admin-id')))).toBe(404);
  });

  it('impersonation is read-only except stopping', () => {
    const s = { impersonatedBy: 'p' };
    expect(() => impersonationGuard('GET', '/api/tournaments', s)).not.toThrow();
    expect(() => impersonationGuard('POST', '/api/platform/impersonation/stop', s)).not.toThrow();
    expect(() => impersonationGuard('POST', '/api/teams', s)).toThrow(/read-only/);
    expect(() => impersonationGuard('DELETE', '/api/tournaments/x', null)).not.toThrow();
    try {
      impersonationGuard('PATCH', '/api/tournaments/x', s);
    } catch (e) {
      expect([(e as HttpError).status, (e as HttpError).code]).toEqual([403, 'impersonation_read_only']);
    }
  });

  it('a disabled tournament: hidden from everyone but platform admins, members blocked', () => {
    const t = { id: 'T1', is_public: true, disabled_at: '2026-12-01T00:00:00Z' };
    expect(canView(c(null), t)).toBe(false);
    expect(canView(c(actor()), t)).toBe(false);
    expect(canView(c(actor({ isPlatformAdmin: true })), t)).toBe(true);
    expect(canView(c(null), { ...t, disabled_at: null })).toBe(true);
    expect(blockedByDisable(actor({ disabledTournaments: ['T1'] }), 'T1')).toBe(true);
    expect(blockedByDisable(actor({ disabledTournaments: ['T1'], isPlatformAdmin: true }), 'T1')).toBe(false);
    expect(blockedByDisable(actor(), 'T1')).toBe(false);
  });

  it('a disabled tournament answers 403 tournament_disabled to its members, 404 to others', () => {
    const t = { id: 'T1', is_public: true, disabled_at: '2026-12-01T00:00:00Z' };
    expect(viewError(c(actor()), t)).toMatchObject({ status: 403, code: 'tournament_disabled' });
    expect(viewError(c(actor({ memberships: {} })), t)).toMatchObject({ status: 404 });
    expect(viewError(c(null), t)).toMatchObject({ status: 404 });
    expect(viewError(c(actor({ isPlatformAdmin: true, memberships: {} })), t)).toBeNull();
    expect(viewError(c(null), { ...t, disabled_at: null })).toBeNull();
  });
});

describe('platform modules', () => {
  it('audit rows never carry passwords, tokens or secrets', () => {
    expect(sanitizeDetail({ reason: 'spam', temp_password: 'x', nested: { token: 't', ok: 1, clientSecret: 's' } })).toEqual({ reason: 'spam', nested: { ok: 1 } });
    const row = auditRow(null, '203.0.113.9', { action: 'user.disable', target_type: 'user', target_id: 'u2', detail: { password: 'p' } });
    expect(row).toMatchObject({ actor_user_id: null, action: 'user.disable', target_id: 'u2', detail: null, ip: '203.0.113.9' });
  });

  it('settings: defaults, validation, stricter sign-up mode', () => {
    expect(parseSettingRows([])).toMatchObject({ signup_mode: 'open', google_signin: 'off' });
    expect(parseSettingRows([{ key: 'signup_mode', value: '"closed"' }, { key: 'max_live_auctions', value: '99' }])).toMatchObject({ signup_mode: 'closed', max_live_auctions: 4 });
    expect(validateSettingsPatch({ google_signin: 'on', max_live_auctions: 8 })).toEqual({ google_signin: 'on', max_live_auctions: 8 });
    expect(() => validateSettingsPatch({ colour: 'red' })).toThrow(/Unknown setting/);
    expect(() => validateSettingsPatch({ tournaments_per_account: 21 })).toThrow();
    expect(stricterMode('open', 'invite')).toBe('invite');
    expect(stricterMode('closed', 'open')).toBe('closed');
  });

  it('storage info: platform R2 with the counters', () => {
    expect(storageInfo({ media_bytes: 2048, media_count: 3 })).toEqual({ backend: 'platform-r2', health: 'ok', bytes: 2048, objects: 3 });
    expect(storageInfo({})).toEqual({ backend: 'platform-r2', health: 'ok', bytes: 0, objects: 0 });
  });
});

// ---------------------------------------------------------------- loadSession on the real schema

const MIGRATIONS = resolve(import.meta.dirname, '../../migrations');

/** Minimal D1 over node:sqlite (prepare / bind / first / all / run / batch / exec). */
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
      if (/^\s*(SELECT|WITH|PRAGMA)\b/i.test(this.sql) || /\bRETURNING\b/i.test(this.sql)) {
        return { results: st.all(...args) as Record<string, unknown>[], success: true, meta: { changes: 0 } };
      }
      const r = st.run(...args);
      return { results: [], success: true, meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } };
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
  };
}

describe('loadSession with a cookie better-auth issued (contract, unit level)', () => {
  const setup = async () => {
    const db = sqliteD1();
    const now = new Date().toISOString();
    const hash = await hashPassword('old-admin-password', 10_000);
    // A pre-phase-2 admin: auth_users + profile only; 0006's backfill is re-run below as on deploy.
    db.raw.prepare(`INSERT INTO auth_users (id, email, password_hash, created_at, updated_at, platform_role, is_platform_admin) VALUES ('u-admin', 'admin@tourney.app', ?, ?, ?, 'admin', 1)`).run(hash, now, now);
    db.raw.prepare(`INSERT INTO profiles (id, display_name, email, role) VALUES ('u-admin', 'Admin', 'admin@tourney.app', 'admin')`).run();
    db.raw.exec(readFileSync(join(MIGRATIONS, '0006_auth_platform.sql'), 'utf8').split('-- 2. Password hashes')[1].replace(/^.*\n/, ''));
    const env = { DB: db, SESSION_TTL_DAYS: '14', PASSWORD_HASH_ITERATIONS: '10000', BETTER_AUTH_SECRET: SECRET, BETTER_AUTH_URL: 'https://tourney.example' } as unknown as Env;
    const url = new URL('https://tourney.example/api/auth/login');
    const c = { env, url, request: new Request(url, { method: 'POST' }), session: null, exec: { waitUntil() {} } } as unknown as Ctx;
    return { db, env, c };
  };

  it('signs in with the migrated PBKDF2 hash and resolves the cookie to the organiser actor', async () => {
    const { db, env, c } = await setup();
    const engine = await getEngine(c);
    expect(await engine.signInEmail(c, 'admin@tourney.app', 'wrong-password')).toBeNull();
    const signed = await engine.signInEmail(c, 'admin@tourney.app', 'old-admin-password');
    expect(signed?.userId).toBe('u-admin');
    const cookie = signed!.setCookies.find(x => x.startsWith(`${BA_COOKIE_SECURE}=`))!;
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
    const value = cookie.split(';')[0].slice(BA_COOKIE_SECURE.length + 1);

    const info = await loadSession(env, req(`${BA_COOKIE_SECURE}=${value}`));
    expect(info).toMatchObject({ kind: 'organiser', impersonatedBy: null, mustChangePassword: false });
    expect(info!.actor).toMatchObject({ userId: 'u-admin', role: 'admin', isPlatformAdmin: true, displayName: 'Admin' });

    // A wrong secret or a tampered value: signed out.
    expect(await loadSession({ ...env, BETTER_AUTH_SECRET: 'another-secret-0123456789abcdefghijklmnop' } as Env, req(`${BA_COOKIE_SECURE}=${value}`))).toBeNull();
    expect(await loadSession(env, req(`${BA_COOKIE_SECURE}=x${value}`))).toBeNull();

    // Disabled until the future: signed out and the row is deleted; once expired it would pass.
    db.raw.prepare(`UPDATE auth_users SET disabled = 1, disabled_until = ? WHERE id = 'u-admin'`).run(new Date(Date.now() + 60_000).toISOString());
    expect(await loadSession(env, req(`${BA_COOKIE_SECURE}=${value}`))).toBeNull();
    expect((db.raw.prepare('SELECT COUNT(*) AS n FROM auth_sessions').get() as { n: number }).n).toBe(0);
  });

  it('self-heals a missing organiser profile and refuses captains', async () => {
    const { db, env, c } = await setup();
    const engine = await getEngine(c);
    const created = await engine.signUpEmail(c, { email: 'new@example.com', password: 'a-long-password', name: 'New Organiser' });
    const value = created.setCookies.find(x => x.startsWith(`${BA_COOKIE_SECURE}=`))!.split(';')[0].slice(BA_COOKIE_SECURE.length + 1);
    // The hook wrote the profile, the credential hash is mirrored to auth_users.password_hash.
    const mirrored = db.raw.prepare(`SELECT u.password_hash = a.password AS same FROM auth_users u JOIN auth_accounts a ON a.user_id = u.id WHERE u.id = ?`).get(created.userId) as { same: number };
    expect(mirrored.same).toBe(1);
    db.raw.prepare('DELETE FROM profiles WHERE id = ?').run(created.userId);
    const info = await loadSession(env, req(`${BA_COOKIE_SECURE}=${value}`));
    expect(info?.actor).toMatchObject({ role: 'admin', displayName: 'New Organiser' });
    expect(db.raw.prepare(`SELECT role FROM profiles WHERE id = ?`).get(created.userId)).toEqual({ role: 'admin' });

    // A captain row can never get a better-auth session; an existing one would be dropped.
    db.raw.prepare(`UPDATE profiles SET role = 'captain' WHERE id = ?`).run(created.userId);
    expect(await loadSession(env, req(`${BA_COOKIE_SECURE}=${value}`))).toBeNull();
    expect(await engine.signInEmail(c, 'new@example.com', 'a-long-password')).toBeNull();
  });
});

// ---------------------------------------------------------------- both engines, same contract


describe.each([
  ['hand-rolled', createHandRolled],
  ['better-auth', createBetterAuth],
] as const)('engine contract: %s', (_name, create: (c: EngineConfig) => AuthEngine) => {
  let google: FakeGoogle;
  beforeAll(async () => {
    google = await startFakeGoogle();
  });
  afterAll(async () => {
    await google.close();
  });

  const ORIGIN = 'http://127.0.0.1:4890';
  const setup = () => {
    const db = sqliteD1();
    const env = {
      DB: db,
      SESSION_TTL_DAYS: '14',
      PASSWORD_HASH_ITERATIONS: '10000',
      SIGNUP_MODE: 'open',
      RATE_LIMITS: 'off',
      BETTER_AUTH_SECRET: SECRET,
      GOOGLE_CLIENT_ID: FAKE_CLIENT_ID,
      GOOGLE_CLIENT_SECRET: FAKE_CLIENT_SECRET,
      GOOGLE_OAUTH_MOCK: google.base,
    } as unknown as Env;
    const engine = create({ env, baseURL: ORIGIN, secret: SECRET, googleMock: google.base });
    /** A Ctx for `path` with this cookie jar, session loaded like handleApi does. */
    const ctx = async (path: string, jar: Map<string, string>, method = 'POST'): Promise<Ctx> => {
      const cookie = [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
      const request = new Request(ORIGIN + path, { method, headers: cookie ? { cookie } : {} });
      return { env, url: new URL(request.url), request, exec: { waitUntil() {} } as unknown as ExecutionContext, session: await loadSession(env, request) };
    };
    const absorb = (jar: Map<string, string>, setCookies: string[]) => {
      for (const c of setCookies) {
        const [pair] = c.split(';');
        const eq = pair.indexOf('=');
        const k = pair.slice(0, eq);
        const v = pair.slice(eq + 1);
        if (!v || /Max-Age=0\b/i.test(c)) jar.delete(k);
        else jar.set(k, v);
      }
    };
    const count = (sql: string, ...args: (string | number)[]) => Number((db.raw.prepare(sql).get(...args) as { n: number }).n);
    /** start -> fake /authorize -> callback; returns the callback's Location. */
    const google_ = async (jar: Map<string, string>, claims: Record<string, unknown>, o: { intent?: 'continue' | 'link'; allowSignUp?: boolean; next?: string; tamper?: boolean } = {}) => {
      await fetch(`${google.base}/__identity`, { method: 'POST', body: JSON.stringify(claims) });
      const intent = o.intent ?? 'continue';
      const started = await engine.googleStart(await ctx('/api/auth/google/start', jar), { intent, allowSignUp: o.allowSignUp ?? true, next: o.next ?? (intent === 'link' ? '/account' : '/dashboard') });
      absorb(jar, started.setCookies);
      const auth = await fetch(started.url, { redirect: 'manual' });
      const back = new URL(auth.headers.get('location')!);
      if (o.tamper) back.searchParams.set('state', 'x' + back.searchParams.get('state'));
      const res = await engine.callback(await ctx(back.pathname + back.search, jar, 'GET'));
      absorb(jar, res.headers.getSetCookie());
      return { status: res.status, location: res.headers.get('location'), url: new URL(started.url) };
    };
    return { db, env, engine, ctx, absorb, count, google: google_ };
  };

  it('email sign-up and sign-in issue a cookie loadSession resolves; wrong password and captains get null', async () => {
    const { engine, ctx, absorb, count } = setup();
    const jar = new Map<string, string>();
    const up = await engine.signUpEmail(await ctx('/api/auth/signup', jar), { email: 'Org@Example.com', password: 'a-long-password', name: '  Org   One ' });
    absorb(jar, up.setCookies);
    expect(jar.has(BA_COOKIE)).toBe(true);
    const me = await ctx('/api/auth/me', jar, 'GET');
    expect(me.session).toMatchObject({ kind: 'organiser', actor: { userId: up.userId, email: 'org@example.com', role: 'admin', displayName: 'Org One' } });
    expect(count(`SELECT COUNT(*) AS n FROM auth_accounts WHERE user_id = ? AND provider_id = 'credential'`, up.userId)).toBe(1);
    expect(count(`SELECT COUNT(*) AS n FROM auth_users u JOIN auth_accounts a ON a.user_id = u.id WHERE u.id = ? AND u.password_hash = a.password`, up.userId)).toBe(1);
    expect(count(`SELECT COUNT(*) AS n FROM platform_audit WHERE action = 'user.signup' AND target_id = ?`, up.userId)).toBe(1);
    await expect(engine.signUpEmail(await ctx('/api/auth/signup', new Map()), { email: 'org@example.com', password: 'a-long-password', name: 'Dup' })).rejects.toMatchObject({ status: 409, code: 'email_taken' });
    expect(await engine.signInEmail(await ctx('/api/auth/login', new Map()), 'org@example.com', 'nope-nope-nope')).toBeNull();
    expect(await engine.signInEmail(await ctx('/api/auth/login', new Map()), 'nobody@example.com', 'a-long-password')).toBeNull();
    const ok = await engine.signInEmail(await ctx('/api/auth/login', new Map()), 'ORG@example.com', 'a-long-password');
    expect(ok?.userId).toBe(up.userId);
  });

  it.runIf(_name === 'hand-rolled')('an account with only auth_users.password_hash (script, old Worker) signs in and gets its credential row', async () => {
    const { engine, ctx, db, count } = setup();
    const at = new Date().toISOString();
    db.raw.prepare(`INSERT INTO auth_users (id, email, password_hash, created_at, updated_at) VALUES ('u-script', 'script@example.com', ?, ?, ?)`).run(await hashPassword('script-password-1', 10_000), at, at);
    db.raw.prepare(`INSERT INTO profiles (id, display_name, email, role) VALUES ('u-script', 'Script', 'script@example.com', 'admin')`).run();
    expect(await engine.signInEmail(await ctx('/api/auth/login', new Map()), 'script@example.com', 'wrong-password-1')).toBeNull();
    expect(count(`SELECT COUNT(*) AS n FROM auth_accounts WHERE user_id = 'u-script'`)).toBe(0);
    expect((await engine.signInEmail(await ctx('/api/auth/login', new Map()), 'script@example.com', 'script-password-1'))?.userId).toBe('u-script');
    expect(count(`SELECT COUNT(*) AS n FROM auth_accounts a JOIN auth_users u ON u.id = a.user_id WHERE a.user_id = 'u-script' AND a.provider_id = 'credential' AND a.password = u.password_hash`)).toBe(1);
  });

  it('disabled accounts: 403 account_disabled; an expired disable is lifted', async () => {
    const { engine, ctx, db } = setup();
    const up = await engine.signUpEmail(await ctx('/api/auth/signup', new Map()), { email: 'd@example.com', password: 'a-long-password', name: 'D' });
    db.raw.prepare(`UPDATE auth_users SET disabled = 1 WHERE id = ?`).run(up.userId);
    await expect(engine.signInEmail(await ctx('/api/auth/login', new Map()), 'd@example.com', 'a-long-password')).rejects.toMatchObject({ status: 403, code: 'account_disabled' });
    db.raw.prepare(`UPDATE auth_users SET disabled_until = ? WHERE id = ?`).run(new Date(Date.now() - 1000).toISOString(), up.userId);
    expect((await engine.signInEmail(await ctx('/api/auth/login', new Map()), 'd@example.com', 'a-long-password'))?.userId).toBe(up.userId);
    expect(db.raw.prepare(`SELECT disabled FROM auth_users WHERE id = ?`).get(up.userId)).toEqual({ disabled: 0 });
  });

  it('refresh extends a session older than a day, not a fresh one; sign-out deletes the row', async () => {
    const { engine, ctx, absorb, db, count } = setup();
    const jar = new Map<string, string>();
    absorb(jar, (await engine.signUpEmail(await ctx('/api/auth/signup', jar), { email: 'r@example.com', password: 'a-long-password', name: 'R' })).setCookies);
    expect((await engine.refresh(await ctx('/api/auth/me', jar, 'GET'))).setCookies).toEqual([]);
    db.raw.prepare(`UPDATE auth_sessions SET expires_at = ?, updated_at = ?`).run(new Date(Date.now() + 12 * 86_400_000).toISOString(), new Date(Date.now() - 2 * 86_400_000).toISOString());
    const r = await engine.refresh(await ctx('/api/auth/me', jar, 'GET'));
    expect(r.setCookies.some(c => c.startsWith(`${BA_COOKIE}=`))).toBe(true);
    const exp = Date.parse((db.raw.prepare('SELECT expires_at FROM auth_sessions').get() as { expires_at: string }).expires_at);
    expect(exp).toBeGreaterThan(Date.now() + 13.9 * 86_400_000);
    absorb(jar, (await engine.signOut(await ctx('/api/auth/logout', jar))).setCookies);
    expect(count('SELECT COUNT(*) AS n FROM auth_sessions')).toBe(0);
  });

  it('password change: other sessions end, new hash mirrored; Google-only accounts set a first password', async () => {
    const { engine, ctx, absorb, count, google } = setup();
    const a = new Map<string, string>();
    const up = await engine.signUpEmail(await ctx('/api/auth/signup', a), { email: 'p@example.com', password: 'a-long-password', name: 'P' });
    absorb(a, up.setCookies);
    await engine.signInEmail(await ctx('/api/auth/login', new Map()), 'p@example.com', 'a-long-password');
    expect(count('SELECT COUNT(*) AS n FROM auth_sessions WHERE user_id = ?', up.userId)).toBe(2);
    expect(await engine.changePassword(await ctx('/api/auth/password', a), 'wrong-password', 'another-password')).toBe(false);
    expect(await engine.changePassword(await ctx('/api/auth/password', a), 'a-long-password', 'another-password')).toBe(true);
    expect(count('SELECT COUNT(*) AS n FROM auth_sessions WHERE user_id = ?', up.userId)).toBe(1);
    expect((await ctx('/api/auth/me', a, 'GET')).session?.actor.userId).toBe(up.userId);
    expect(await engine.signInEmail(await ctx('/api/auth/login', new Map()), 'p@example.com', 'another-password')).not.toBeNull();

    const g = new Map<string, string>();
    const res = await google(g, { sub: 'g-only', email: 'gonly@gmail.example', email_verified: true, name: 'G Only' });
    expect(res.location).toBe('/new');
    const gc = await ctx('/api/auth/password', g);
    await expect(engine.changePassword(gc, 'x', 'another-password')).rejects.toMatchObject({ code: 'no_password' });
    await expect(engine.unlinkGoogle(gc)).rejects.toMatchObject({ status: 400, code: 'last_sign_in_method' });
    await engine.setOwnPassword(gc, 'first-password-1');
    await expect(engine.setOwnPassword(gc, 'first-password-2')).rejects.toMatchObject({ code: 'password_already_set' });
    await engine.unlinkGoogle(gc);
    expect(await engine.signInEmail(await ctx('/api/auth/login', new Map()), 'gonly@gmail.example', 'first-password-1')).not.toBeNull();
  });

  it('Google: PKCE + state on the authorize URL; the fake receives the verifier and secret; new user -> /new', async () => {
    const { count, google, db } = setup();
    await fetch(`${google_base()}/__reset`, { method: 'POST' });
    const jar = new Map<string, string>();
    const res = await google(jar, { sub: 'g-new', email: 'New.User@gmail.example', email_verified: true, name: 'New User', picture: 'https://lh3.example/p.png' });
    expect(res.url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(res.url.searchParams.get('redirect_uri')).toBe(`${ORIGIN}/api/auth/callback/google`);
    expect(res.url.searchParams.get('scope')?.split(/[ +]/).sort()).toEqual(['email', 'openid', 'profile']);
    expect(res.url.searchParams.get('state')).toBeTruthy();
    expect([res.status, res.location]).toEqual([302, '/new']);
    const sent = (await (await fetch(`${google_base()}/__requests`)).json()) as { token: Record<string, string>[] };
    const t = sent.token.at(-1)!;
    expect(t.code_verifier).toMatch(/^[A-Za-z0-9_~.-]{43,128}$/);
    expect(t.client_secret).toBe(FAKE_CLIENT_SECRET);
    expect(t.redirect_uri).toBe(`${ORIGIN}/api/auth/callback/google`);
    const u = db.raw.prepare(`SELECT id, email_verified, name FROM auth_users WHERE email = 'new.user@gmail.example'`).get() as { id: string; email_verified: number; name: string };
    expect(u).toMatchObject({ email_verified: 1, name: 'New User' });
    expect(count(`SELECT COUNT(*) AS n FROM profiles WHERE id = ? AND role = 'admin'`, u.id)).toBe(1);
    // No Google token stored at rest.
    expect(count(`SELECT COUNT(*) AS n FROM auth_accounts WHERE provider_id = 'google' AND (access_token IS NOT NULL OR id_token IS NOT NULL OR refresh_token IS NOT NULL)`)).toBe(0);
    expect(jar.has(BA_COOKIE)).toBe(true);
    // Returning user lands on next.
    const again = await google(new Map(), { sub: 'g-new', email: 'new.user@gmail.example', email_verified: true, name: 'New User' }, { next: '/t/x/admin' });
    expect(again.location).toBe('/t/x/admin');
  });

  it('Google refusals: sign-up not allowed, unverified local email, tampered state, cancelled, disabled', async () => {
    const { engine, ctx, google, count, db } = setup();
    expect((await google(new Map(), { sub: 'g-1', email: 'x1@gmail.example', email_verified: true }, { allowSignUp: false })).location).toBe('/login?error=signup_disabled');
    expect(count(`SELECT COUNT(*) AS n FROM auth_users WHERE email = 'x1@gmail.example'`)).toBe(0);
    await engine.signUpEmail(await ctx('/api/auth/signup', new Map()), { email: 'victim@example.com', password: 'a-long-password', name: 'V' });
    expect((await google(new Map(), { sub: 'g-2', email: 'victim@example.com', email_verified: true })).location).toBe('/login?error=account_not_linked');
    expect(count(`SELECT COUNT(*) AS n FROM auth_accounts WHERE provider_id = 'google'`)).toBe(0);
    expect((await google(new Map(), { sub: 'g-3', email: 'x3@gmail.example', email_verified: true }, { tamper: true })).location).toBe('/login?error=state_mismatch');
    expect((await google(new Map(), { error: 'access_denied' } as never)).location).toBe('/login?error=access_denied');
    const jar = new Map<string, string>();
    await google(jar, { sub: 'g-4', email: 'x4@gmail.example', email_verified: true });
    db.raw.prepare(`UPDATE auth_users SET disabled = 1 WHERE email = 'x4@gmail.example'`).run();
    expect((await google(new Map(), { sub: 'g-4', email: 'x4@gmail.example', email_verified: true })).location).toBe('/login?error=banned');
  });

  it('Google link while signed in (another address), then Google sign-in lands in that account', async () => {
    const { engine, ctx, absorb, google, db } = setup();
    const jar = new Map<string, string>();
    const up = await engine.signUpEmail(await ctx('/api/auth/signup', jar), { email: 'owner@example.com', password: 'a-long-password', name: 'Owner' });
    absorb(jar, up.setCookies);
    const linked = await google(jar, { sub: 'g-link', email: 'owner.personal@gmail.example', email_verified: true }, { intent: 'link' });
    expect([linked.status, linked.location]).toEqual([302, '/account']);
    expect(db.raw.prepare(`SELECT user_id FROM auth_accounts WHERE provider_id = 'google'`).get()).toEqual({ user_id: up.userId });
    const later = await google(new Map(), { sub: 'g-link', email: 'owner.personal@gmail.example', email_verified: true });
    expect(later.location).toBe('/dashboard');
    // Same address, verified by Google: the local email becomes verified.
    const j2 = new Map<string, string>();
    const u2 = await engine.signUpEmail(await ctx('/api/auth/signup', j2), { email: 'same@gmail.example', password: 'a-long-password', name: 'Same' });
    absorb(j2, u2.setCookies);
    await google(j2, { sub: 'g-same', email: 'same@gmail.example', email_verified: true }, { intent: 'link' });
    expect(db.raw.prepare(`SELECT email_verified FROM auth_users WHERE id = ?`).get(u2.userId)).toEqual({ email_verified: 1 });
  });

  it('impersonation: read-only target session with impersonatedBy, then stop returns the admin session', async () => {
    const { engine, ctx, absorb, db } = setup();
    const admin = new Map<string, string>();
    const a = await engine.signUpEmail(await ctx('/api/auth/signup', admin), { email: 'padmin@example.com', password: 'a-long-password', name: 'P Admin' });
    absorb(admin, a.setCookies);
    db.raw.prepare(`UPDATE auth_users SET platform_role = 'admin' WHERE id = ?`).run(a.userId);
    const t = await engine.signUpEmail(await ctx('/api/auth/signup', new Map()), { email: 'target@example.com', password: 'a-long-password', name: 'Target' });
    absorb(admin, (await engine.impersonate(await ctx(`/api/platform/users/${t.userId}/impersonate`, admin), t.userId)).setCookies);
    const viewing = await ctx('/api/auth/me', admin, 'GET');
    expect(viewing.session).toMatchObject({ impersonatedBy: a.userId, impersonatorEmail: 'padmin@example.com', actor: { userId: t.userId, isPlatformAdmin: false } });
    expect(Date.parse(viewing.session!.expiresAt)).toBeLessThanOrEqual(Date.now() + 30 * 60_000 + 1000);
    absorb(admin, (await engine.stopImpersonating(await ctx('/api/platform/impersonation/stop', admin))).setCookies);
    const back = await ctx('/api/auth/me', admin, 'GET');
    expect(back.session).toMatchObject({ impersonatedBy: null, actor: { userId: a.userId, isPlatformAdmin: true } });
    expect(db.raw.prepare('SELECT COUNT(*) AS n FROM auth_sessions WHERE impersonated_by IS NOT NULL').get()).toEqual({ n: 0 });
  });

  const google_base = () => google.base;
});
