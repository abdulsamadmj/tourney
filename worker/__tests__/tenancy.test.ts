/**
 * WP2: accounts, tenants and members (docs/design/MULTI_TENANT.md sections 3.1 and 8.1).
 * Pure helpers, plus the sign-up handler run against the real migrations on an in-memory SQLite
 * (node:sqlite) behind a small D1 adapter, so the rate limits and Turnstile can be exercised on a
 * non-local host, which the API tests (wrangler dev on 127.0.0.1, RATE_LIMITS off) cannot do.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SessionPayload } from '../../src/types/tenancy';
import { sha256Hex } from '../auth/invite';
import { TURNSTILE_VERIFY_URL, turnstileMode, verifyTurnstile } from '../auth/turnstile';
import type { Ctx } from '../context';
import { HttpError } from '../http';
import { APP_LIMITS, SIGNUPS_PER_IP_HOUR } from '../limits';
import { parseSignup, signup } from '../routes/account';
import { appConfig, inviteLanding } from '../routes/auth';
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
    // better-auth detects D1 by prepare + batch + exec (phase 2 sign-up runs through it).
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
      PASSWORD_HASH_ITERATIONS: '10000',
      SESSION_TTL_DAYS: '14',
      DEFAULT_TOURNAMENT_SLUG: 'tourney-cup-2026',
      TURNSTILE_SITE_KEY: '',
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
  const cfg = (host: string, env: Record<string, string | undefined>) =>
    appConfig({ url: new URL(`https://${host}/`), env: { SIGNUP_MODE: 'open', ...env } as unknown as Env });

  it('reports sign-up closed without a Turnstile secret off localhost (sign-up would 503)', () => {
    expect(cfg('tourney.example', {}).signup).toBe('closed');
    expect(cfg('tourney.example', { TURNSTILE_SECRET: '  ' }).signup).toBe('closed');
  });

  it('follows SIGNUP_MODE on localhost without a secret, and anywhere with one', () => {
    expect(cfg('localhost', {}).signup).toBe('open');
    expect(cfg('127.0.0.1', { SIGNUP_MODE: 'invite' }).signup).toBe('invite');
    expect(cfg('tourney.example', { TURNSTILE_SECRET: 's3cret' }).signup).toBe('open');
    expect(cfg('tourney.example', { TURNSTILE_SECRET: 's3cret', SIGNUP_MODE: 'invite' }).signup).toBe('invite');
  });

  it('treats closed and unknown modes as closed', () => {
    expect(cfg('localhost', { SIGNUP_MODE: 'closed' }).signup).toBe('closed');
    expect(cfg('localhost', { SIGNUP_MODE: 'yes please' }).signup).toBe('closed');
    expect(cfg('tourney.example', { TURNSTILE_SECRET: 's', SIGNUP_MODE: '' }).signup).toBe('closed');
  });

  it('carries the site key, default slug and limits', () => {
    const c = cfg('tourney.example', { TURNSTILE_SITE_KEY: ' 0xKEY ', DEFAULT_TOURNAMENT_SLUG: 'cup' });
    expect(c.turnstile_site_key).toBe('0xKEY');
    expect(c.default_tournament_slug).toBe('cup');
    expect(c.email).toBe(false);
    expect(c.limits).toEqual(APP_LIMITS);
    expect(cfg('localhost', {}).turnstile_site_key).toBeNull();
  });
});

describe('Turnstile', () => {
  it('mode: required with a secret, skipped on localhost, unavailable elsewhere', () => {
    const m = (host: string, secret?: string) => turnstileMode({ url: new URL(`http://${host}/`), env: { TURNSTILE_SECRET: secret } as unknown as Env });
    expect(m('tourney.example', 's')).toBe('required');
    expect(m('localhost', 's')).toBe('required');
    expect(m('127.0.0.1')).toBe('skip');
    expect(m('tourney.example')).toBe('unavailable');
  });

  it('posts secret, token and IP to siteverify and trusts only success: true', async () => {
    const calls: { url: string; form: FormData }[] = [];
    const fetcher = (async (url: string, init: RequestInit) => {
      calls.push({ url, form: init.body as FormData });
      return Response.json({ success: (init.body as FormData).get('response') === 'good' });
    }) as unknown as typeof fetch;
    expect(await verifyTurnstile({ TURNSTILE_SECRET: 'sek' }, 'good', '198.51.100.1', fetcher)).toBe(true);
    expect(await verifyTurnstile({ TURNSTILE_SECRET: 'sek' }, 'bad', 'local', fetcher)).toBe(false);
    expect(calls[0].url).toBe(TURNSTILE_VERIFY_URL);
    expect(calls[0].form.get('secret')).toBe('sek');
    expect(calls[0].form.get('remoteip')).toBe('198.51.100.1');
    expect(calls[1].form.get('remoteip')).toBeNull();
  });

  it('fails closed: no secret, no token, oversized token, HTTP error, network error', async () => {
    const fetcher = vi.fn(async () => Response.json({ success: true }));
    const f = fetcher as unknown as typeof fetch;
    expect(await verifyTurnstile({}, 'tok', 'ip', f)).toBe(false);
    expect(await verifyTurnstile({ TURNSTILE_SECRET: 's' }, null, 'ip', f)).toBe(false);
    expect(await verifyTurnstile({ TURNSTILE_SECRET: 's' }, 'x'.repeat(2049), 'ip', f)).toBe(false);
    expect(fetcher).not.toHaveBeenCalled();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await verifyTurnstile({ TURNSTILE_SECRET: 's' }, 'tok', 'ip', (async () => new Response('', { status: 500 })) as unknown as typeof fetch)).toBe(false);
    expect(
      await verifyTurnstile({ TURNSTILE_SECRET: 's' }, 'tok', 'ip', (async () => {
        throw new Error('offline');
      }) as unknown as typeof fetch),
    ).toBe(false);
  });
});

// ---------------------------------------------------------------- input validation

describe('parseSignup', () => {
  it('normalises email and name', () => {
    const p = parseSignup({ email: '  Me@Example.COM ', password: '12345678', display_name: '  Sam   Ad ' });
    expect(p).toMatchObject({ email: 'me@example.com', display_name: 'Sam Ad', turnstile_token: null, invite_token: null });
  });

  it('rejects bad email, weak password, empty or long name, non-string tokens', () => {
    const field = (body: Record<string, unknown>) => {
      try {
        parseSignup(body);
        return 'ok';
      } catch (e) {
        return ((e as HttpError).details as { field: string }).field;
      }
    };
    const ok = { email: 'a@b.co', password: '12345678', display_name: 'A' };
    expect(field(ok)).toBe('ok');
    expect(field({ ...ok, email: 'nope' })).toBe('email');
    expect(field({ ...ok, email: `${'x'.repeat(250)}@b.co` })).toBe('email');
    expect(field({ ...ok, password: 'short' })).toBe('password');
    expect(field({ ...ok, password: 12345678 })).toBe('password');
    expect(field({ ...ok, display_name: '   ' })).toBe('display_name');
    expect(field({ ...ok, display_name: 'x'.repeat(81) })).toBe('display_name');
    expect(field({ ...ok, turnstile_token: 5 })).toBe('turnstile_token');
  });
});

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

  it('applies defaults: public, 30 s timer, no settings', () => {
    expect(parseCreateInput({ name: ' Sunday League ', slug: 'sunday-league' })).toEqual({
      name: 'Sunday League',
      slug: 'sunday-league',
      tournament_date: null,
      venue_name: null,
      is_public: true,
      timer_seconds: 30,
      settings: {},
    });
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

  it('captain invite links land in their tournament, organisers on the dashboard', () => {
    expect(inviteLanding('captain', 'alpha-cup')).toBe('/t/alpha-cup/captain/auction');
    expect(inviteLanding('captain', null)).toBe('/captain/auction');
    expect(inviteLanding('admin', 'alpha-cup')).toBe('/dashboard');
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

// ---------------------------------------------------------------- sign-up handler on SQLite

describe('POST /api/auth/signup (handler on the real schema)', () => {
  it('creates an organiser account and a session', async () => {
    const db = sqliteD1();
    const body = person({ email: 'New@Example.com' });
    const res = await signup(makeCtx({ db, host: 'localhost', body }), {});
    expect(res.status).toBe(201);
    // Organiser sessions are better-auth's (phase 2): signed cookie, row in auth_sessions; tf_session is cleared.
    expect(res.headers.getSetCookie().find(c => c.startsWith('tf.session_token='))).toMatch(/HttpOnly/);
    const payload = (await res.json()) as SessionPayload;
    expect(payload.user).toMatchObject({ email: 'new@example.com', must_change_password: false, email_verified: false, is_platform_admin: false });
    expect(payload.profile).toMatchObject({ role: 'admin', display_name: body.display_name });
    expect(payload.memberships).toEqual([]);
    expect(payload.config.signup).toBe('open');
    expect(db.count(`SELECT COUNT(*) AS n FROM auth_sessions WHERE user_id = ?`, payload.user!.id)).toBe(1);
    expect(db.count(`SELECT COUNT(*) AS n FROM auth_accounts WHERE user_id = ? AND provider_id = 'credential'`, payload.user!.id)).toBe(1);
    // Duplicate (any case) -> 409.
    const dup = await errorOf(signup(makeCtx({ db, host: 'localhost', body: person({ email: 'NEW@example.com' }) }), {}));
    expect([dup.status, dup.code]).toEqual([409, 'email_taken']);
  });

  it('fails closed with 503 off localhost without a Turnstile secret, and 403 when closed', async () => {
    const db = sqliteD1();
    const e = await errorOf(signup(makeCtx({ db, body: person() }), {}));
    expect([e.status, e.code]).toEqual([503, 'signup_unavailable']);
    const closed = await errorOf(signup(makeCtx({ db, host: 'localhost', body: person(), env: { SIGNUP_MODE: 'closed' } }), {}));
    expect([closed.status, closed.code]).toEqual([403, 'signup_closed']);
    expect(db.count('SELECT COUNT(*) AS n FROM auth_users')).toBe(0);
    expect(db.count('SELECT COUNT(*) AS n FROM rate_events')).toBe(0);
  });

  it('with a secret, needs a token siteverify accepts', async () => {
    const db = sqliteD1();
    const fetcher = vi.fn(async (_url: string, init: RequestInit) => Response.json({ success: (init.body as FormData).get('response') === 'ok-token' }));
    vi.stubGlobal('fetch', fetcher);
    const env = { TURNSTILE_SECRET: 'sek' };
    const missing = await errorOf(signup(makeCtx({ db, body: person(), env, ip: '198.51.100.20' }), {}));
    expect([missing.status, missing.code]).toEqual([400, 'turnstile_failed']);
    const wrong = await errorOf(signup(makeCtx({ db, body: person({ turnstile_token: 'bot' }), env, ip: '198.51.100.21' }), {}));
    expect([wrong.status, wrong.code]).toEqual([400, 'turnstile_failed']);
    expect(db.count('SELECT COUNT(*) AS n FROM auth_users')).toBe(0);
    const res = await signup(makeCtx({ db, body: person({ turnstile_token: 'ok-token' }), env, ip: '198.51.100.22' }), {});
    expect(res.status).toBe(201);
    // Verified on a non-local host, so the cookie is Secure (and __Secure- prefixed).
    expect(res.headers.getSetCookie().find(c => c.startsWith('__Secure-tf.session_token='))).toContain('Secure');
    expect(fetcher).toHaveBeenCalledTimes(2); // the missing token never reached siteverify
  });

  it(`limits sign-ups to ${SIGNUPS_PER_IP_HOUR} per IP per hour (RATE_LIMITS=off is ignored off localhost)`, async () => {
    const db = sqliteD1();
    vi.stubGlobal('fetch', async () => Response.json({ success: true }));
    const env = { TURNSTILE_SECRET: 'sek', RATE_LIMITS: 'off' };
    const ip = '192.0.2.50';
    for (let i = 0; i < SIGNUPS_PER_IP_HOUR; i++) {
      expect((await signup(makeCtx({ db, body: person({ turnstile_token: 't' }), env, ip }), {})).status).toBe(201);
    }
    const e = await errorOf(signup(makeCtx({ db, body: person({ turnstile_token: 't' }), env, ip }), {}));
    expect([e.status, e.code]).toEqual([429, 'rate_limited']);
    // Another IP is not affected; the global counter saw every allowed sign-up.
    expect((await signup(makeCtx({ db, body: person({ turnstile_token: 't' }), env, ip: '192.0.2.51' }), {})).status).toBe(201);
    expect(db.count(`SELECT COUNT(*) AS n FROM rate_events WHERE bucket = 'signup_global'`)).toBe(SIGNUPS_PER_IP_HOUR + 1);
    expect(db.count('SELECT COUNT(*) AS n FROM auth_users')).toBe(SIGNUPS_PER_IP_HOUR + 1);
  });

  it('honours RATE_LIMITS=off on localhost only', async () => {
    const db = sqliteD1();
    for (let i = 0; i < SIGNUPS_PER_IP_HOUR + 1; i++) {
      expect((await signup(makeCtx({ db, host: '127.0.0.1', body: person(), env: { RATE_LIMITS: 'off' } }), {})).status).toBe(201);
    }
    expect(db.count('SELECT COUNT(*) AS n FROM rate_events')).toBe(0);
  });

  it('invite mode needs a usable co-admin invite token (not consumed)', async () => {
    const db = sqliteD1();
    const env = { SIGNUP_MODE: 'invite' };
    const none = await errorOf(signup(makeCtx({ db, host: 'localhost', body: person(), env }), {}));
    expect([none.status, none.code]).toEqual([403, 'signup_closed']);
    const bogus = await errorOf(signup(makeCtx({ db, host: 'localhost', body: person({ invite_token: 'x'.repeat(43) }), env }), {}));
    expect([bogus.status, bogus.code]).toEqual([401, 'invite_invalid']);

    const tid = (db.raw.prepare(`SELECT id FROM tournaments LIMIT 1`).get() as { id: string }).id;
    const token = 'A'.repeat(43);
    const later = new Date(Date.now() + 86_400_000).toISOString();
    db.raw
      .prepare(`INSERT INTO member_invites (id, tournament_id, token_hash, created_at, expires_at) VALUES ('inv-1', ?, ?, ?, ?)`)
      .run(tid, await sha256Hex(token), new Date().toISOString(), later);
    const res = await signup(makeCtx({ db, host: 'localhost', body: person({ invite_token: token }), env }), {});
    expect(res.status).toBe(201);
    expect(db.count(`SELECT COUNT(*) AS n FROM member_invites WHERE accepted_at IS NULL`)).toBe(1);
  });

  it('stays inside the Workers Free CPU budget at the default PBKDF2 cost', async () => {
    const db = sqliteD1();
    const env = { PASSWORD_HASH_ITERATIONS: undefined, RATE_LIMITS: 'off' };
    await signup(makeCtx({ db, host: 'localhost', body: person(), env }), {}); // warm up
    const runs: number[] = [];
    for (let i = 0; i < 5; i++) {
      const ctx = makeCtx({ db, host: 'localhost', body: person(), env });
      const t = process.cpuUsage();
      const res = await signup(ctx, {});
      const used = process.cpuUsage(t);
      expect(res.status).toBe(201);
      runs.push((used.user + used.system) / 1000);
    }
    runs.sort((a, b) => a - b);
    // One PBKDF2 at 20k (~4 ms) plus a few queries; the budget is 10 ms per request.
    expect(runs[2]).toBeLessThan(10);
  });
});
