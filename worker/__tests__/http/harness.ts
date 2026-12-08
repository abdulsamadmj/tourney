/**
 * API test harness (docs/design/MULTI_TENANT.md section 7, WP0; phase 2 additions from
 * docs/design/AUTH_PLATFORM_PLAN.md WP-A). Tests are named *.api.ts so `npm test` skips them; run
 * them with `npm run test:api` (starts wrangler dev --local and the fake Google, see
 * globalSetup.ts). Each Client keeps its own cookie jar (tf_session for captains, tf.session_token
 * and friends for organiser sessions). Organisers sign in through the fake Google only.
 */
import { inject } from 'vitest';
import type { Player, Team } from '../../../src/types/database.types';
import type { CreateTournamentInput, GoogleStartInput, GoogleStartResult, TournamentBundle } from '../../../src/types/tenancy';
import type { GoogleClaims } from './fakeGoogle';
import type { Account, Fixtures } from './fixtures';

export type { Account, Fixtures, GoogleClaims };

/** http://127.0.0.1:<port> from globalSetup. */
export const BASE: string = inject('apiBase');
/** Seeded by globalSetup with SQL, so tests of existing routes need none of the new endpoints. */
export const fixtures: Fixtures = inject('apiFixtures');
/** Base URL of the fake Google (GOOGLE_OAUTH_MOCK of the Worker). */
export const GOOGLE: string = inject('googleBase');
/** BETTER_AUTH_SECRET the Worker runs with (contract tests recompute the cookie HMAC). */
export const AUTH_SECRET: string = inject('authSecret');

export interface ApiResult<T> {
  status: number;
  body: T;
  headers: Headers;
}

export class Client {
  /** Cookie jar: name -> value (Max-Age=0 removes). */
  readonly jar = new Map<string, string>();

  /** The Cookie header this client sends ("a=1; b=2"), or null when it holds no cookie. Assignable. */
  get cookie(): string | null {
    return this.jar.size ? [...this.jar].map(([k, v]) => `${k}=${v}`).join('; ') : null;
  }
  set cookie(header: string | null) {
    this.jar.clear();
    for (const part of (header ?? '').split(';')) {
      const eq = part.indexOf('=');
      if (eq > 0) this.jar.set(part.slice(0, eq).trim(), part.slice(eq + 1).trim());
    }
  }

  /** Stores the Set-Cookie headers of a response. */
  absorb(headers: Headers): void {
    for (const c of headers.getSetCookie()) {
      const m = /^([^=;]+)=([^;]*)/.exec(c);
      if (!m) continue;
      if (!m[2] || /Max-Age=0\b/i.test(c) || /Expires=Thu, 01 Jan 1970/i.test(c)) this.jar.delete(m[1]);
      else this.jar.set(m[1], m[2]);
    }
  }

  /** Any method, with extra headers (e.g. a foreign Origin for the CSRF check). */
  async request<T>(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<ApiResult<T>> {
    const h: Record<string, string> = { ...headers };
    if (this.cookie) h.cookie = this.cookie;
    let payload: string | undefined;
    if (body !== undefined) {
      payload = JSON.stringify(body);
      h['content-type'] ??= 'application/json';
    }
    const res = await fetch(BASE + path, { method, headers: h, body: payload, redirect: 'manual' });
    this.absorb(res.headers);
    const text = await res.text();
    let parsed: unknown = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = text;
    }
    return { status: res.status, body: parsed as T, headers: res.headers };
  }

  get<T>(path: string) {
    return this.request<T>('GET', path);
  }
  post<T>(path: string, body: unknown = {}) {
    return this.request<T>('POST', path, body);
  }
  patch<T>(path: string, body: unknown) {
    return this.request<T>('PATCH', path, body);
  }
  del<T>(path: string, body?: unknown) {
    return this.request<T>('DELETE', path, body);
  }

  /** WebSocket to the Worker, sending this client's session cookie. */
  ws(path: string): WebSocket {
    const url = BASE.replace(/^http/, 'ws') + path;
    const init = { headers: this.cookie ? { cookie: this.cookie } : {} };
    // Node's WebSocket (undici) accepts { headers } as its second argument.
    return new WebSocket(url, init as unknown as string[]);
  }
}

/** A signed-out client. */
export function anon(): Client {
  return new Client();
}

function expectStatus<T>(r: ApiResult<T>, want: number, what: string): T {
  if (r.status !== want) throw new Error(`${what}: expected ${want}, got ${r.status} ${JSON.stringify(r.body)}`);
  return r.body;
}

/** Signs an organiser in with "Continue with Google" (the fake Google, the account's `sub`). */
export async function login(a: Pick<Account, 'email' | 'sub'>, client = new Client()): Promise<Client> {
  const r = await googleSignIn({ sub: a.sub, email: a.email, email_verified: true, name: a.email.split('@')[0] }, { client });
  if (r.callback?.status !== 302 || !r.callback.location || /[?&]error=/.test(r.callback.location)) {
    throw new Error(`Google sign-in ${a.email}: start ${r.start.status} ${JSON.stringify(r.start.body)}, callback ${JSON.stringify(r.callback)}`);
  }
  return client;
}

/** Fixture P (platform admin, organiser with Google), signed in. */
export function platformAdmin(): Promise<Client> {
  return login(fixtures.P);
}

/** POST /api/auth/invite */
export async function captain(inviteToken: string): Promise<Client> {
  const c = new Client();
  expectStatus(await c.post('/api/auth/invite', { token: inviteToken }), 200, 'captain invite sign-in');
  return c;
}

const rand = () => crypto.randomUUID().slice(0, 8);

export type User = Client & { userId: string; email: string; sub: string };

/**
 * A new organiser: a first "Continue with Google" with a fresh Google account (lands on /new).
 * `headers` go on the start and callback requests (e.g. a cf-connecting-ip for the abuse report).
 */
export async function signUp(label = 'organiser', o: { headers?: Record<string, string> } = {}): Promise<User> {
  const c = new Client();
  const tag = rand();
  const email = `${label}-${tag}@signup.example`;
  const sub = `sub-${label}-${tag}`;
  const r = await googleSignIn({ sub, email, email_verified: true, name: `${label} ${tag}` }, { client: c, headers: o.headers });
  if (r.callback?.location !== '/new') throw new Error(`Google sign-up ${email}: start ${r.start.status} ${JSON.stringify(r.start.body)}, callback ${JSON.stringify(r.callback)}`);
  const me = expectStatus(await c.get<{ user: { id: string } | null }>('/api/auth/me'), 200, `me ${email}`);
  if (!me.user) throw new Error(`Google sign-up ${email}: no session`);
  return Object.assign(c, { userId: me.user.id, email, sub });
}

/** POST /api/tournaments with a unique name and slug (override anything with `over`). */
export async function createTournament(c: Client, over: Partial<CreateTournamentInput> = {}): Promise<TournamentBundle> {
  const tag = rand();
  const input: CreateTournamentInput = { name: `Test Cup ${tag}`, slug: `test-cup-${tag}`, ...over };
  return expectStatus(await c.post<TournamentBundle>('/api/tournaments', input), 201, `create tournament ${input.slug}`);
}

/**
 * Creates a team, a captain for it (POST /api/admin/captains), and signs the captain in through the
 * invite link.
 *
 * Since migration 0020 creating a captain by name also adds the captain's player to the team's
 * squad. By default that player is removed again, leaving the shape every suite written before 0020
 * expects and that production captains had before the backfill: a captain account with no player
 * row and an empty squad (the account keeps captaining the team). `{ player: true }` keeps the
 * captain's player (worker/__tests__/http/captainPlayer.api.ts covers that model).
 */
export async function addTeamWithCaptain(
  c: Client,
  tournamentId: string,
  name = `Team ${rand()}`,
  o: { player?: boolean } = {},
): Promise<{ team: Team; captain: Client; captainUserId: string; playerId: string | null }> {
  const team = expectStatus(await c.post<Team>('/api/teams', { tournament_id: tournamentId, name }), 201, `create team ${name}`);
  const link = expectStatus(
    await c.post<{ captain_user_id: string; player_id: string; url: string }>('/api/admin/captains', { team_id: team.id, display_name: `Captain of ${name}` }),
    201,
    `create captain for ${name}`,
  );
  if (!o.player) expectStatus(await c.del(`/api/players/${link.player_id}`), 200, `remove the player of the captain of ${name}`);
  const token = link.url.split('#')[1] ?? '';
  return { team, captain: await captain(token), captainUserId: link.captain_user_id, playerId: o.player ? link.player_id : null };
}

/** POST /api/players (auction pool). */
export async function addPlayer(c: Client, tournamentId: string, name = `Player ${rand()}`): Promise<Player> {
  return expectStatus(await c.post<Player>('/api/players', { tournament_id: tournamentId, full_name: name, position: 'MID' }), 201, `create player ${name}`);
}

// ---- Google sign-in through the fake Google: the only organiser sign-in. ----

export interface GoogleSignInResult {
  client: Client;
  /** POST /api/auth/google/start */
  start: ApiResult<GoogleStartResult & { code?: string }>;
  /** The fake's 302 back to our callback (null when start failed). */
  authorizeLocation: string | null;
  /** GET /api/auth/callback/google: status, Location (302 expected) and Set-Cookie values. */
  callback: { status: number; location: string | null; setCookies: string[] } | null;
}

/** Sets the identity the fake Google returns on its next authorization (or makes it answer access_denied). */
export async function setGoogleIdentity(claims: GoogleClaims | { error: 'access_denied' }): Promise<void> {
  const res = await fetch(`${GOOGLE}/__identity`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(claims) });
  if (!res.ok) throw new Error(`fake Google /__identity: ${res.status}`);
}

/** What the fake Google received (authorize query strings, token request bodies), oldest first. */
export async function googleRequests(): Promise<{ authorize: Record<string, string>[]; token: Record<string, string>[] }> {
  return (await fetch(`${GOOGLE}/__requests`)).json() as Promise<{ authorize: Record<string, string>[]; token: Record<string, string>[] }>;
}

/**
 * Full redirect flow: POST /api/auth/google/start, follow the fake's /authorize with this identity,
 * then GET our callback with this client's cookies. `client` defaults to a new signed-out one.
 */
export async function googleSignIn(
  claims: GoogleClaims | { error: 'access_denied' },
  opts: {
    client?: Client;
    intent?: GoogleStartInput['intent'];
    next?: string;
    invite_token?: string;
    tamperState?: boolean;
    dropStateCookie?: boolean;
    /** Extra headers on the start and callback requests (e.g. cf-connecting-ip). */
    headers?: Record<string, string>;
  } = {},
): Promise<GoogleSignInResult> {
  const client = opts.client ?? new Client();
  const body: GoogleStartInput = { intent: opts.intent ?? 'continue', ...(opts.next ? { next: opts.next } : {}), ...(opts.invite_token ? { invite_token: opts.invite_token } : {}) };
  const start = await client.request<GoogleStartResult & { code?: string }>('POST', '/api/auth/google/start', body, opts.headers ?? {});
  if (start.status !== 200 || !start.body?.url) return { client, start, authorizeLocation: null, callback: null };
  // The identity rides on this one authorization (the fake's __claims), so parallel sign-ins do not race.
  const authorizeUrl = new URL(start.body.url);
  authorizeUrl.searchParams.set('__claims', Buffer.from(JSON.stringify(claims)).toString('base64url'));
  const authorize = await fetch(authorizeUrl, { redirect: 'manual' });
  const authorizeLocation = authorize.headers.get('location');
  if (!authorizeLocation) return { client, start, authorizeLocation: null, callback: null };
  const back = new URL(authorizeLocation);
  if (opts.tamperState) back.searchParams.set('state', `${back.searchParams.get('state') ?? ''}x`);
  if (opts.dropStateCookie) for (const k of [...client.jar.keys()]) if (/state/.test(k)) client.jar.delete(k);
  const res = await client.request('GET', back.pathname + back.search, undefined, opts.headers ?? {});
  return { client, start, authorizeLocation, callback: { status: res.status, location: res.headers.get('location'), setCookies: res.headers.getSetCookie() } };
}

let recoveryIp = 0;
/**
 * POST /api/auth/recover with a token, from a fresh documentation IP (the route's per-IP limit is
 * always on, also with RATE_LIMITS=off) unless `ip` is given.
 */
export function recover<T = unknown>(token: unknown, o: { client?: Client; ip?: string } = {}): Promise<ApiResult<T>> {
  const c = o.client ?? new Client();
  return c.request<T>('POST', '/api/auth/recover', { token }, { 'cf-connecting-ip': o.ip ?? `198.18.${Math.floor(++recoveryIp / 250)}.${recoveryIp % 250}` });
}
