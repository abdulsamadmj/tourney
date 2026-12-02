/**
 * API test harness (docs/design/MULTI_TENANT.md section 7, WP0; phase 2 additions from
 * docs/design/AUTH_PLATFORM_PLAN.md WP-A). Tests are named *.api.ts so `npm test` skips them; run
 * them with `npm run test:api` (starts wrangler dev --local and the fake Google, see
 * globalSetup.ts). Each Client keeps its own cookie jar (tf_session for captains, tf.session_token
 * and friends for better-auth organiser sessions).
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

/** POST /api/auth/login */
export async function login(a: Account): Promise<Client> {
  const c = new Client();
  expectStatus(await c.post('/api/auth/login', { email: a.email, password: a.password }), 200, `login ${a.email}`);
  return c;
}

/** Fixture P (platform admin, organiser with a password), signed in. */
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

// ---- The helpers below call the new endpoints (need WP2 at run time; used by WP2 and WP7). ----

/** POST /api/auth/signup with a fresh email. */
export async function signUp(label = 'organiser'): Promise<Client & { userId: string; email: string }> {
  const c = new Client();
  const email = `${label}-${rand()}@signup.example`;
  const body = expectStatus(
    await c.post<{ user: { id: string } }>('/api/auth/signup', { email, password: 'signup-password-1', display_name: `${label} ${rand()}` }),
    201,
    `sign-up ${email}`,
  );
  return Object.assign(c, { userId: body.user.id, email });
}

/** POST /api/tournaments with a unique name and slug (override anything with `over`). */
export async function createTournament(c: Client, over: Partial<CreateTournamentInput> = {}): Promise<TournamentBundle> {
  const tag = rand();
  const input: CreateTournamentInput = { name: `Test Cup ${tag}`, slug: `test-cup-${tag}`, ...over };
  return expectStatus(await c.post<TournamentBundle>('/api/tournaments', input), 201, `create tournament ${input.slug}`);
}

/** Creates a team, a captain for it, and signs the captain in through the invite link. */
export async function addTeamWithCaptain(
  c: Client,
  tournamentId: string,
  name = `Team ${rand()}`,
): Promise<{ team: Team; captain: Client; captainUserId: string }> {
  const team = expectStatus(await c.post<Team>('/api/teams', { tournament_id: tournamentId, name }), 201, `create team ${name}`);
  const link = expectStatus(
    await c.post<{ captain_user_id: string; url: string }>('/api/admin/captains', { team_id: team.id, display_name: `Captain of ${name}` }),
    201,
    `create captain for ${name}`,
  );
  const token = link.url.split('#')[1] ?? '';
  return { team, captain: await captain(token), captainUserId: link.captain_user_id };
}

/** POST /api/players (auction pool). */
export async function addPlayer(c: Client, tournamentId: string, name = `Player ${rand()}`): Promise<Player> {
  return expectStatus(await c.post<Player>('/api/players', { tournament_id: tournamentId, full_name: name, position: 'MID' }), 201, `create player ${name}`);
}

// ---- Phase 2: Google sign-in through the fake Google (needs WP-B's google routes at run time). ----

export interface GoogleSignInResult {
  client: Client;
  /** POST /api/auth/google/start */
  start: ApiResult<GoogleStartResult & { code?: string }>;
  /** The fake's 302 back to our callback (null when start failed). */
  authorizeLocation: string | null;
  /** GET /api/auth/callback/google: status and Location (302 expected). */
  callback: { status: number; location: string | null } | null;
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
 * Full redirect flow: set the identity, POST /api/auth/google/start, follow the fake's /authorize,
 * then GET our callback with this client's cookies. `client` defaults to a new signed-out one.
 */
export async function googleSignIn(
  claims: GoogleClaims | { error: 'access_denied' },
  opts: { client?: Client; intent?: GoogleStartInput['intent']; next?: string; invite_token?: string; tamperState?: boolean; dropStateCookie?: boolean } = {},
): Promise<GoogleSignInResult> {
  const client = opts.client ?? new Client();
  await setGoogleIdentity(claims);
  const body: GoogleStartInput = { intent: opts.intent ?? 'continue', ...(opts.next ? { next: opts.next } : {}), ...(opts.invite_token ? { invite_token: opts.invite_token } : {}) };
  const start = await client.post<GoogleStartResult & { code?: string }>('/api/auth/google/start', body);
  if (start.status !== 200 || !start.body?.url) return { client, start, authorizeLocation: null, callback: null };
  const authorize = await fetch(start.body.url, { redirect: 'manual' });
  const authorizeLocation = authorize.headers.get('location');
  if (!authorizeLocation) return { client, start, authorizeLocation: null, callback: null };
  const back = new URL(authorizeLocation);
  if (opts.tamperState) back.searchParams.set('state', `${back.searchParams.get('state') ?? ''}x`);
  if (opts.dropStateCookie) for (const k of [...client.jar.keys()]) if (/state/.test(k)) client.jar.delete(k);
  const res = await client.request('GET', back.pathname + back.search);
  return { client, start, authorizeLocation, callback: { status: res.status, location: res.headers.get('location') } };
}
