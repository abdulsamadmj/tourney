/** WP0: per-tournament authorisation helpers (worker/context.ts) and the session memberships parser. */
import { describe, expect, it } from 'vitest';
import type { Actor } from '../auth/session';
import { parseMemberships } from '../auth/session';
import {
  canView,
  requireOrganiser,
  requireRowRole,
  requireTournamentRole,
  requireUser,
  scopedActor,
  tournamentRole,
  visibleTournament,
  type Ctx,
} from '../context';
import { HttpError } from '../http';
import { enforceRate, isLocalRequest, rateLimitsOff, signupRateRules } from '../limits';

const TA = 'tournament-a';
const TB = 'tournament-b';

const owner: Actor = { userId: 'a', email: 'a@x.io', role: 'admin', displayName: 'A', isPlatformAdmin: false, memberships: { [TA]: 'owner' }, captainTournamentId: null };
const coAdmin: Actor = { userId: 'a2', email: 'a2@x.io', role: 'admin', displayName: 'A2', isPlatformAdmin: false, memberships: { [TA]: 'admin' }, captainTournamentId: null };
const otherOrganiser: Actor = { userId: 'b', email: 'b@x.io', role: 'admin', displayName: 'B', isPlatformAdmin: false, memberships: { [TB]: 'owner' }, captainTournamentId: null };
const captainA: Actor = { userId: 'ca', email: 'ca@invite.invalid', role: 'captain', displayName: 'CA', isPlatformAdmin: false, memberships: {}, captainTournamentId: TA };
const platformAdmin: Actor = { userId: 'p', email: 'p@x.io', role: 'admin', displayName: 'P', isPlatformAdmin: true, memberships: {}, captainTournamentId: null };

/** Tiny D1 stand-in: `SELECT ... FROM <table> WHERE id = ?` answered from `rows`. */
function fakeDb(rows: Record<string, Record<string, Record<string, unknown>>>) {
  const executed: string[] = [];
  const db = {
    executed,
    prepare(sql: string) {
      executed.push(sql);
      let binds: unknown[] = [];
      const stmt = {
        bind(...args: unknown[]) {
          binds = args;
          return stmt;
        },
        async first<T>() {
          const table = /FROM (\w+)/.exec(sql)?.[1] ?? '';
          return (rows[table]?.[String(binds[0])] ?? null) as T | null;
        },
        async run() {
          return { meta: { changes: 1 } };
        },
        sql,
        binds: () => binds,
      };
      return stmt;
    },
    async batch(stmts: { sql: string; binds: () => unknown[] }[]) {
      return stmts.map(s => {
        const counts = rows.__counts as Record<string, { n: number }> | undefined;
        const key = String(s.binds()[0]);
        return { results: s.sql.startsWith('SELECT') ? [counts?.[key] ?? { n: 0 }] : [], meta: { changes: 1 } };
      });
    },
  };
  return db;
}

function ctx(actor: Actor | null, opts: { host?: string; env?: Record<string, unknown>; db?: ReturnType<typeof fakeDb> } = {}): Ctx {
  const url = new URL(`http://${opts.host ?? 'tourney.example'}/api/x`);
  return {
    request: new Request(url),
    url,
    env: { DB: opts.db ?? fakeDb({}), ...opts.env } as unknown as Env,
    exec: { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext,
    session: actor ? { sessionId: 's', mustChangePassword: false, actor } : null,
  };
}

const status = (fn: () => unknown): number | 'ok' => {
  try {
    fn();
    return 'ok';
  } catch (e) {
    if (e instanceof HttpError) return e.status;
    throw e;
  }
};

const statusAsync = async (fn: () => Promise<unknown>): Promise<number | 'ok'> => {
  try {
    await fn();
    return 'ok';
  } catch (e) {
    if (e instanceof HttpError) return e.status;
    throw e;
  }
};

describe('tournamentRole', () => {
  it('owner, co-admin, captain, other organiser, platform admin, signed out', () => {
    expect(tournamentRole(ctx(owner), TA)).toBe('owner');
    expect(tournamentRole(ctx(coAdmin), TA)).toBe('admin');
    expect(tournamentRole(ctx(captainA), TA)).toBe('captain');
    expect(tournamentRole(ctx(captainA), TB)).toBeNull();
    expect(tournamentRole(ctx(otherOrganiser), TA)).toBeNull();
    expect(tournamentRole(ctx(otherOrganiser), TB)).toBe('owner');
    expect(tournamentRole(ctx(platformAdmin), TA)).toBe('owner');
    expect(tournamentRole(ctx(platformAdmin), TB)).toBe('owner');
    expect(tournamentRole(ctx(null), TA)).toBeNull();
  });

  it('ignores membership rows on a captain account and the captain binding on an organiser', () => {
    expect(tournamentRole(ctx({ ...captainA, memberships: { [TA]: 'owner' } }), TA)).toBe('captain');
    expect(tournamentRole(ctx({ ...otherOrganiser, captainTournamentId: TA }), TA)).toBeNull();
  });
});

describe('requireTournamentRole', () => {
  it("'admin' accepts owner and admin; 'owner' only the owner (and the platform admin)", () => {
    expect(status(() => requireTournamentRole(ctx(owner), TA, 'admin'))).toBe('ok');
    expect(status(() => requireTournamentRole(ctx(coAdmin), TA, 'admin'))).toBe('ok');
    expect(status(() => requireTournamentRole(ctx(owner), TA, 'owner'))).toBe('ok');
    expect(status(() => requireTournamentRole(ctx(coAdmin), TA, 'owner'))).toBe(403);
    expect(status(() => requireTournamentRole(ctx(platformAdmin), TB, 'owner'))).toBe('ok');
  });

  it('403 for captains and other organisers, 401 when signed out', () => {
    expect(status(() => requireTournamentRole(ctx(captainA), TA, 'admin'))).toBe(403);
    expect(status(() => requireTournamentRole(ctx(otherOrganiser), TA, 'admin'))).toBe(403);
    expect(status(() => requireTournamentRole(ctx(null), TA, 'admin'))).toBe(401);
  });

  it('returns the actor unchanged', () => {
    expect(requireTournamentRole(ctx(coAdmin), TA, 'admin')).toBe(coAdmin);
  });
});

describe('requireUser / requireOrganiser', () => {
  it('organiser accounts pass, captains get 403, signed out 401', () => {
    expect(status(() => requireUser(ctx(null)))).toBe(401);
    expect(status(() => requireOrganiser(ctx(otherOrganiser)))).toBe('ok');
    expect(status(() => requireOrganiser(ctx(captainA)))).toBe(403);
    expect(status(() => requireOrganiser(ctx(null)))).toBe(401);
  });
});

describe('scopedActor', () => {
  it('rewrites role to the role in this tournament', () => {
    expect(scopedActor(ctx(owner), TA).role).toBe('admin');
    expect(scopedActor(ctx(coAdmin), TA).role).toBe('admin');
    expect(scopedActor(ctx(captainA), TA).role).toBe('captain');
    expect(scopedActor(ctx(platformAdmin), TB).role).toBe('admin');
    expect(scopedActor(ctx(captainA), TA).userId).toBe('ca');
  });

  it('403 without a role in the tournament (an organiser of another one is not an admin here)', () => {
    expect(status(() => scopedActor(ctx(otherOrganiser), TA))).toBe(403);
    expect(status(() => scopedActor(ctx(captainA), TB))).toBe(403);
    expect(status(() => scopedActor(ctx(null), TA))).toBe(401);
  });
});

describe('canView / visibleTournament', () => {
  const pub = { id: TA, is_public: true };
  const priv = { id: TB, is_public: false };

  it('public tournaments are visible to everyone, private ones only with a role', () => {
    expect(canView(ctx(null), pub)).toBe(true);
    expect(canView(ctx(null), priv)).toBe(false);
    expect(canView(ctx(owner), priv)).toBe(false);
    expect(canView(ctx(otherOrganiser), priv)).toBe(true);
    expect(canView(ctx({ ...captainA, captainTournamentId: TB }), priv)).toBe(true);
    expect(canView(ctx(platformAdmin), priv)).toBe(true);
  });

  it('visibleTournament: 404 for a hidden or missing tournament', async () => {
    const db = fakeDb({ tournaments: { [TA]: { id: TA, is_public: 1 }, [TB]: { id: TB, is_public: 0 } } });
    expect(await statusAsync(() => visibleTournament(ctx(null, { db }), TA))).toBe('ok');
    expect(await statusAsync(() => visibleTournament(ctx(null, { db }), TB))).toBe(404);
    expect(await statusAsync(() => visibleTournament(ctx(owner, { db }), TB))).toBe(404);
    expect(await statusAsync(() => visibleTournament(ctx(otherOrganiser, { db }), TB))).toBe('ok');
    expect(await statusAsync(() => visibleTournament(ctx(owner, { db }), 'missing'))).toBe(404);
  });
});

describe('requireRowRole', () => {
  const db = () => fakeDb({ teams: { 'team-a': { tournament_id: TA } } });

  it('derives the tournament from the row', async () => {
    await expect(requireRowRole(ctx(coAdmin, { db: db() }), 'teams', 'team-a', 'admin')).resolves.toEqual({ actor: coAdmin, tournamentId: TA });
    expect(await statusAsync(() => requireRowRole(ctx(otherOrganiser, { db: db() }), 'teams', 'team-a', 'admin'))).toBe(403);
    expect(await statusAsync(() => requireRowRole(ctx(coAdmin, { db: db() }), 'teams', 'team-a', 'owner'))).toBe(403);
  });

  it('404 for a missing row; 401 first when signed out (no existence probe)', async () => {
    expect(await statusAsync(() => requireRowRole(ctx(owner, { db: db() }), 'teams', 'nope', 'admin'))).toBe(404);
    const d = db();
    expect(await statusAsync(() => requireRowRole(ctx(null, { db: d }), 'teams', 'team-a', 'admin'))).toBe(401);
    expect(d.executed).toHaveLength(0);
  });
});

describe('parseMemberships', () => {
  it('keeps known roles only and survives garbage', () => {
    expect(parseMemberships('{"t1":"owner","t2":"admin","t3":"captain"}')).toEqual({ t1: 'owner', t2: 'admin' });
    expect(parseMemberships('{}')).toEqual({});
    expect(parseMemberships(null)).toEqual({});
    expect(parseMemberships('not json')).toEqual({});
    expect(parseMemberships('[1,2]')).toEqual({});
  });
});

describe('rate limits', () => {
  it('RATE_LIMITS=off is honoured on localhost only', () => {
    expect(rateLimitsOff(ctx(null, { host: '127.0.0.1:8787', env: { RATE_LIMITS: 'off' } }))).toBe(true);
    expect(rateLimitsOff(ctx(null, { host: 'localhost', env: { RATE_LIMITS: 'off' } }))).toBe(true);
    expect(rateLimitsOff(ctx(null, { host: 'tourney.example', env: { RATE_LIMITS: 'off' } }))).toBe(false);
    expect(rateLimitsOff(ctx(null, { host: 'localhost', env: { RATE_LIMITS: 'on' } }))).toBe(false);
    expect(isLocalRequest(ctx(null, { host: 'tourney.example' }))).toBe(false);
  });

  it('enforceRate throws 429 rate_limited on the first exceeded rule and records nothing', async () => {
    const db = fakeDb({ __counts: { signup_global: { n: 0 }, signup_ip: { n: 3 } } as never });
    const c = ctx(null, { db });
    const err = await enforceRate(c, signupRateRules('1.2.3.4')).then(() => null, e => e);
    expect(err).toBeInstanceOf(HttpError);
    expect(err.status).toBe(429);
    expect(err.code).toBe('rate_limited');
    expect(db.executed.some(s => s.startsWith('INSERT'))).toBe(false);
  });

  it('enforceRate records one event per rule when allowed', async () => {
    const db = fakeDb({});
    await enforceRate(ctx(null, { db }), signupRateRules('1.2.3.4'));
    expect(db.executed.filter(s => s.startsWith('INSERT INTO rate_events'))).toHaveLength(3);
  });

  it('the global sign-up breaker has its own message', async () => {
    const db = fakeDb({ __counts: { signup_global: { n: 200 } } as never });
    const err = await enforceRate(ctx(null, { db }), signupRateRules('1.2.3.4')).then(() => null, e => e);
    expect(err.message).toMatch(/paused/);
  });
});
