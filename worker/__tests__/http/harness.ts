/**
 * API test harness (docs/design/MULTI_TENANT.md section 7, WP0). Tests are named *.api.ts so
 * `npm test` skips them; run them with `npm run test:api` (starts wrangler dev --local, see
 * globalSetup.ts). Each Client keeps its own session cookie.
 */
import { inject } from 'vitest';
import type { Player, Team } from '../../../src/types/database.types';
import type { CreateTournamentInput, TournamentBundle } from '../../../src/types/tenancy';
import type { Account, Fixtures } from './fixtures';

export type { Account, Fixtures };

/** http://127.0.0.1:<port> from globalSetup. */
export const BASE: string = inject('apiBase');
/** Seeded by globalSetup with SQL, so tests of existing routes need none of the new endpoints. */
export const fixtures: Fixtures = inject('apiFixtures');

export interface ApiResult<T> {
  status: number;
  body: T;
  headers: Headers;
}

export class Client {
  /** Value of the tf_session cookie, or null when signed out. */
  cookie: string | null = null;

  /** Any method, with extra headers (e.g. a foreign Origin for the CSRF check). */
  async request<T>(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<ApiResult<T>> {
    const h: Record<string, string> = { ...headers };
    if (this.cookie) h.cookie = `tf_session=${this.cookie}`;
    let payload: string | undefined;
    if (body !== undefined) {
      payload = JSON.stringify(body);
      h['content-type'] ??= 'application/json';
    }
    const res = await fetch(BASE + path, { method, headers: h, body: payload, redirect: 'manual' });
    for (const c of res.headers.getSetCookie()) {
      const m = /^tf_session=([^;]*)/.exec(c);
      if (!m) continue;
      this.cookie = m[1] && !/Max-Age=0\b/i.test(c) ? m[1] : null;
    }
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
    const init = { headers: this.cookie ? { cookie: `tf_session=${this.cookie}` } : {} };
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
