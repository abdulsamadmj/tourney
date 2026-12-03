/**
 * Google sign-in, the only organiser sign-in and sign-up, against wrangler dev and the fake Google
 * (docs/design/AUTH_PLATFORM.md, matrix 8.3 rows 5-15). The Worker runs with both (fake) Google
 * secrets and GOOGLE_OAUTH_MOCK; the fixtures switch the platform setting google_signin on. The
 * sign-up modes (open / invite / closed) are set through the local D1 and restored afterwards.
 * Rate limits are off on localhost: the oauth_start limit (row 16) is covered on a public host in
 * worker/__tests__/tenancy.test.ts.
 */
import { createHash } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { MemberInviteLink, SessionPayload } from '../../../src/types/tenancy';
import { BASE, Client, GOOGLE, anon, captain, createTournament, fixtures, googleRequests, googleSignIn, recover, setGoogleIdentity, signUp, type GoogleClaims } from './harness';
import { lit, lockedOutOrganiser, mintRecoveryToken, setSettings, sql } from './localD1';

type ErrorBody = { error: string; code: string };
type Me = SessionPayload;

const BA = 'tf.session_token';
const CALLBACK = `${BASE}/api/auth/callback/google`;
const tag = () => crypto.randomUUID().slice(0, 8);
/** A fresh Google identity (unique sub and address). */
const identity = (over: Partial<GoogleClaims> = {}): GoogleClaims => {
  const t = tag();
  return { sub: `sub-${t}`, email: `g-${t}@gmail.example`, email_verified: true, name: `Google ${t}`, ...over };
};
const me = async (c: Client) => (await c.get<Me>('/api/auth/me')).body;

/** start only: the authorize URL, its query and the state cookie the client got. */
async function start(client: Client, body: Record<string, unknown> = { intent: 'continue' }) {
  const r = await client.post<{ url: string } & ErrorBody>('/api/auth/google/start', body);
  return { r, url: r.body?.url ? new URL(r.body.url) : null };
}

/** The fake's /authorize for `url` (identity must be set first): the callback path + query it redirects to. */
async function authorize(url: URL): Promise<string> {
  const res = await fetch(url, { redirect: 'manual' });
  const back = new URL(res.headers.get('location')!);
  expect(back.origin + back.pathname).toBe(CALLBACK);
  return back.pathname + back.search;
}

async function callback(client: Client, path: string) {
  const res = await client.request('GET', path);
  return { status: res.status, location: res.headers.get('location'), cookies: res.headers.getSetCookie() };
}

beforeAll(() => {
  setSettings({ google_signin: 'on', signup_mode: null });
});
afterAll(() => {
  setSettings({ google_signin: 'on', signup_mode: null });
});

describe('flag and surface (rows 5, 15)', () => {
  it('config.google follows the setting; start is 404 google_off while it is off', async () => {
    expect((await me(anon())).config.google).toBe(true);
    setSettings({ google_signin: 'off' });
    try {
      expect((await me(anon())).config.google).toBe(false);
      const r = await anon().post<ErrorBody>('/api/auth/google/start', { intent: 'continue' });
      expect([r.status, r.body.code]).toEqual([404, 'google_off']);
      // A callback arriving while it is off does not sign anyone in.
      const cb = await callback(anon(), '/api/auth/callback/google?code=x&state=y');
      expect([cb.status, cb.location]).toEqual([302, '/login?error=google_failed']);
    } finally {
      setSettings({ google_signin: 'on' });
    }
  });

  it('refuses a cross-origin start (checkOrigin)', async () => {
    const r = await anon().request<ErrorBody>('POST', '/api/auth/google/start', { intent: 'continue' }, { origin: 'https://evil.example' });
    expect(r.status).toBe(403);
  });

  it('rejects an unknown intent', async () => {
    const r = await anon().post<ErrorBody & { details?: { field?: string } }>('/api/auth/google/start', { intent: 'admin' });
    expect([r.status, r.body.details?.field]).toEqual([400, 'intent']);
  });
});

describe('authorization request: PKCE, state, nonce (row 11)', () => {
  it('S256 challenge, state, nonce, exact redirect_uri and scopes; the token request carries the matching verifier and the secret', async () => {
    await fetch(`${GOOGLE}/__reset`, { method: 'POST' });
    const c = anon();
    const id = identity();
    await setGoogleIdentity(id);
    const { r, url } = await start(c, { intent: 'continue', next: '/t/alpha-cup/admin' });
    expect(r.status).toBe(200);
    const q = url!.searchParams;
    expect(q.get('response_type')).toBe('code');
    expect(q.get('client_id')).toBe('tourney-test.apps.googleusercontent.com');
    expect(q.get('redirect_uri')).toBe(CALLBACK);
    expect(q.get('scope')).toBe('openid email profile');
    expect(q.get('code_challenge_method')).toBe('S256');
    expect(q.get('code_challenge')).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(q.get('state')).toMatch(/^[A-Za-z0-9]{32}$/);
    expect(q.get('nonce')).toMatch(/^[A-Za-z0-9]{32}$/);
    const stateCookie = r.headers.getSetCookie().find(x => x.startsWith('tf.state='))!;
    expect(stateCookie).toMatch(/HttpOnly/);
    expect(stateCookie).toMatch(/SameSite=Lax/);
    expect(c.jar.has('tf.state')).toBe(true);

    const cb = await callback(c, await authorize(url!));
    expect(cb.status).toBe(302);
    expect(cb.location).toBe('/new'); // a new account, whatever `next` said
    const sent = await googleRequests();
    const token = sent.token.at(-1)!;
    expect(token.grant_type).toBe('authorization_code');
    expect(token.redirect_uri).toBe(CALLBACK);
    expect(token.client_secret).toBe('GOCSPX-tourney-test-secret');
    expect(createHash('sha256').update(token.code_verifier).digest('base64url')).toBe(q.get('code_challenge'));
    // State and nonce are fresh per start.
    const second = await start(anon());
    expect(second.url!.searchParams.get('state')).not.toBe(q.get('state'));
    expect(second.url!.searchParams.get('nonce')).not.toBe(q.get('nonce'));
    expect(second.url!.searchParams.get('code_challenge')).not.toBe(q.get('code_challenge'));
  });

  it('an ID token whose nonce is not the one sent is refused; the right one is accepted', async () => {
    const c = anon();
    const id = identity();
    const { url } = await start(c);
    await setGoogleIdentity({ ...id, nonce: 'not-the-nonce' } as GoogleClaims);
    const bad = await callback(c, await authorize(url!));
    expect([bad.status, bad.location]).toEqual([302, '/login?error=google_failed']);
    expect(c.jar.has(BA)).toBe(false);
    expect(sql<{ n: number }>(`SELECT COUNT(*) AS n FROM auth_users WHERE email = ${lit(id.email)}`)[0].n).toBe(0);

    const ok = anon();
    const s = await start(ok);
    await setGoogleIdentity({ ...id, nonce: s.url!.searchParams.get('nonce')! } as GoogleClaims);
    const good = await callback(ok, await authorize(s.url!));
    expect([good.status, good.location]).toEqual([302, '/new']);
    expect(ok.jar.has(BA)).toBe(true);
  });
});

describe('state (row 10)', () => {
  it('a tampered state, or no state cookie: state_mismatch, no session', async () => {
    const tampered = await googleSignIn(identity(), { tamperState: true });
    expect(tampered.callback).toMatchObject({ status: 302, location: '/login?error=state_mismatch' });
    expect(tampered.client.jar.has(BA)).toBe(false);
    const noCookie = await googleSignIn(identity(), { dropStateCookie: true });
    expect(noCookie.callback).toMatchObject({ status: 302, location: '/login?error=state_mismatch' });
    expect(noCookie.client.jar.has(BA)).toBe(false);
  });

  it("another browser's state cookie does not fit (login CSRF)", async () => {
    const victim = anon();
    const attacker = anon();
    await setGoogleIdentity(identity());
    const a = await start(attacker);
    await start(victim); // the victim holds a valid state cookie of its own
    const cb = await callback(victim, await authorize(a.url!));
    expect(cb.location).toBe('/login?error=state_mismatch');
    expect(victim.jar.has(BA)).toBe(false);
  });

  it('a state is single use: replaying a successful callback (even with its cookie) is refused', async () => {
    const c = anon();
    await setGoogleIdentity(identity());
    const { url } = await start(c);
    const path = await authorize(url!);
    const stateCookie = c.jar.get('tf.state')!;
    expect((await callback(c, path)).location).toBe('/new');
    const replay = anon();
    replay.jar.set('tf.state', stateCookie);
    const again = await callback(replay, path);
    expect([again.status, again.location]).toEqual([302, '/login?error=state_mismatch']);
    expect(replay.jar.has(BA)).toBe(false);
  });

  it('an expired state is refused', async () => {
    const c = anon();
    await setGoogleIdentity(identity());
    const { url } = await start(c);
    sql(`UPDATE auth_verifications SET expires_at = ${lit(new Date(Date.now() - 1000).toISOString())} WHERE identifier = ${lit(`oauth:${url!.searchParams.get('state')}`)}`);
    const cb = await callback(c, await authorize(url!));
    expect(cb.location).toBe('/login?error=state_mismatch');
    expect(c.jar.has(BA)).toBe(false);
  });

  it('the user cancelling at Google: access_denied (on /account for a link)', async () => {
    const r = await googleSignIn({ error: 'access_denied' });
    expect(r.callback).toMatchObject({ status: 302, location: '/login?error=access_denied' });
    const u = await signUp('gcancel');
    const l = await googleSignIn({ error: 'access_denied' }, { client: u, intent: 'link' });
    expect(l.callback).toMatchObject({ status: 302, location: '/account?error=access_denied' });
    // The Google account it had is untouched.
    expect((await me(u)).user).toMatchObject({ google_linked: true, google: { email: u.email } });
    expect(sql<{ a: string }>(`SELECT account_id AS a FROM auth_accounts WHERE user_id = ${lit(u.userId)} AND provider_id = 'google'`)).toEqual([{ a: u.sub }]);
  });
});

describe('new users (rows 6, 7)', () => {
  beforeEach(() => setSettings({ signup_mode: null }));
  afterAll(() => setSettings({ signup_mode: null }));

  it('sign-up open: 302 /new, organiser session, profile, verified email, no Google token at rest', async () => {
    const id = identity({ name: 'Grace   Hopper' });
    const r = await googleSignIn(id);
    expect(r.callback).toMatchObject({ status: 302, location: '/new' });
    const body = await me(r.client);
    expect(body.user).toMatchObject({ email: id.email, email_verified: true, google_linked: true, is_platform_admin: false, google: { email: id.email } });
    expect(body.profile).toMatchObject({ role: 'admin', display_name: 'Grace Hopper' });
    expect(body.memberships).toEqual([]);
    const [row] = sql<{ accounts: number; tokens: number; audits: number; hash: string }>(
      `SELECT u.password_hash AS hash,
              (SELECT COUNT(*) FROM auth_accounts a WHERE a.user_id = u.id AND a.provider_id = 'google' AND a.account_id = ${lit(id.sub)}) AS accounts,
              (SELECT COUNT(*) FROM auth_accounts a WHERE a.user_id = u.id AND (a.access_token IS NOT NULL OR a.refresh_token IS NOT NULL OR a.id_token IS NOT NULL)) AS tokens,
              (SELECT COUNT(*) FROM platform_audit p WHERE p.target_id = u.id AND p.action = 'user.signup' AND p.detail LIKE '%google%') AS audits
         FROM auth_users u WHERE u.id = ${lit(body.user!.id)}`,
    );
    expect(row).toEqual({ hash: '!no-password', accounts: 1, tokens: 0, audits: 1 });
    expect(sql<{ n: number }>(`SELECT COUNT(*) AS n FROM auth_accounts WHERE user_id = ${lit(body.user!.id)} AND provider_id <> 'google'`)[0].n).toBe(0);
    // The new organiser can create a tournament right away.
    expect((await r.client.post('/api/tournaments', { name: `G Cup ${tag()}`, slug: `g-cup-${tag()}` })).status).toBe(201);
    // Returning: lands on `next`, same account.
    const back = await googleSignIn(id, { next: '/t/alpha-cup' });
    expect(back.callback?.location).toBe('/t/alpha-cup');
    expect((await me(back.client)).user?.id).toBe(body.user!.id);
    // An unsafe `next` falls back to /dashboard.
    expect((await googleSignIn(id, { next: '//evil.example/x' })).callback?.location).toBe('/dashboard');
  });

  it('sign-up closed (setting): signup_disabled and no user row; existing Google users still sign in', async () => {
    const existing = identity();
    expect((await googleSignIn(existing)).callback?.location).toBe('/new');
    setSettings({ signup_mode: 'closed' });
    const id = identity();
    const r = await googleSignIn(id);
    expect(r.callback).toMatchObject({ status: 302, location: '/login?error=signup_disabled' });
    expect(r.client.jar.has(BA)).toBe(false);
    expect(sql<{ n: number }>(`SELECT COUNT(*) AS n FROM auth_users WHERE email = ${lit(id.email)}`)[0].n).toBe(0);
    expect((await googleSignIn(existing)).callback?.location).toBe('/dashboard');
    // There is no other way to create an account (row 28): the old password sign-up is gone.
    const pw = await anon().post<ErrorBody>('/api/auth/signup', { email: `pw-${tag()}@signup.example`, password: 'signup-password-1', display_name: 'Closed' });
    expect([pw.status, pw.body.code]).toEqual([410, 'password_sign_in_removed']);
    // The SIGNUP_MODE var is the kill switch; the setting can only be stricter. Back to open: new users get in.
    setSettings({ signup_mode: 'open' });
    expect((await googleSignIn(identity())).callback?.location).toBe('/new');
  });

  it('sign-up invite-only: a usable co-admin invite token lets a new Google user in', async () => {
    // Its own tournament: other files assert the fixture tournaments' member lists.
    const owner = await signUp('ginviter');
    const t = await createTournament(owner);
    const link = await owner.post<MemberInviteLink>(`/api/tournaments/${t.tournament.id}/member-invites`, { label: 'google' });
    expect(link.status).toBe(201);
    const token = link.body.url.split('#')[1];
    setSettings({ signup_mode: 'invite' });
    expect((await me(anon())).config.signup).toBe('invite');
    expect((await googleSignIn(identity())).callback?.location).toBe('/login?error=signup_disabled');
    expect((await googleSignIn(identity(), { invite_token: 'x'.repeat(43) })).callback?.location).toBe('/login?error=signup_disabled');
    const r = await googleSignIn(identity(), { invite_token: token, next: '/join' });
    // A new organiser who came to accept an invite goes back to /join, not the wizard.
    expect(r.callback).toMatchObject({ status: 302, location: '/join' });
    // The SPA then accepts the invite with the new session.
    expect((await r.client.post('/api/member-invites/accept', { token })).status).toBe(200);
    expect((await me(r.client)).memberships.map(m => m.slug)).toContain(t.tournament.slug);
  });
});

describe('linking (rows 8, 9)', () => {
  it('never into an unverified local account: account_not_linked, nothing linked', async () => {
    // An organiser that had only a password before 0008: its address was never verified.
    const locked = lockedOutOrganiser('victim');
    const r = await googleSignIn(identity({ email: locked.email }));
    expect(r.callback).toMatchObject({ status: 302, location: '/login?error=account_not_linked' });
    expect(r.client.jar.has(BA)).toBe(false);
    expect(sql<{ n: number }>(`SELECT COUNT(*) AS n FROM auth_accounts WHERE user_id = ${lit(locked.userId)}`)[0].n).toBe(0);
    // Same for a seeded account (unverified address) with a Google account of the same address.
    expect((await googleSignIn(identity({ email: fixtures.A.email }))).callback?.location).toBe('/login?error=account_not_linked');
  });

  it('"Use a different Google account": a link replaces the one the organiser had; Google sign-in then lands in that account', async () => {
    const u = await signUp('linker');
    const id = identity();
    const r = await googleSignIn(id, { client: u, intent: 'link' });
    expect(r.callback).toMatchObject({ status: 302, location: '/account' });
    // The link kept the same session; the account now shows the new Google address.
    expect((await me(u)).user).toMatchObject({ id: u.userId, google_linked: true, google: { email: id.email } });
    expect(sql<{ a: string }>(`SELECT account_id AS a FROM auth_accounts WHERE user_id = ${lit(u.userId)} AND provider_id = 'google'`)).toEqual([{ a: id.sub }]);
    const [audit] = sql<{ n: number; replaced: number }>(
      `SELECT COUNT(*) AS n, SUM(detail LIKE '%replaced%') AS replaced FROM platform_audit WHERE action = 'user.google_linked' AND target_id = ${lit(u.userId)}`,
    );
    expect(audit).toEqual({ n: 2, replaced: 1 }); // sign-up, then the switch
    const later = await googleSignIn(id);
    expect(later.callback?.location).toBe('/dashboard');
    expect((await me(later.client)).user?.id).toBe(u.userId);
  });

  it('linking the same address verifies it; a Google account already used by another account is refused (google_in_use)', async () => {
    const locked = lockedOutOrganiser('same');
    const c = new Client();
    expect((await recover(mintRecoveryToken(locked.email), { client: c })).status).toBe(200);
    const id = identity({ email: locked.email });
    expect((await googleSignIn(id, { client: c, intent: 'link' })).callback?.location).toBe('/account');
    expect((await me(c)).user).toMatchObject({ email_verified: true, google_linked: true });
    const other = await signUp('other');
    const taken = await googleSignIn(id, { client: other, intent: 'link' });
    expect(taken.callback?.location).toBe('/account?error=google_in_use');
    expect(sql<{ a: string }>(`SELECT account_id AS a FROM auth_accounts WHERE user_id = ${lit(other.userId)} AND provider_id = 'google'`)).toEqual([{ a: other.sub }]);
  });

  it('link needs an organiser session: signed out 401, captain 403, pre-phase-2 tf_session 400', async () => {
    expect((await anon().post('/api/auth/google/start', { intent: 'link' })).status).toBe(401);
    const cap = await captain(fixtures.captainA.inviteToken);
    const r = await cap.post<ErrorBody>('/api/auth/google/start', { intent: 'link' });
    expect([r.status, r.body.code]).toEqual([403, 'forbidden']);
    const legacy = anon();
    legacy.cookie = `tf_session=${fixtures.legacyA2Token}`;
    const l = await legacy.post<ErrorBody>('/api/auth/google/start', { intent: 'link' });
    expect([l.status, l.body.code]).toEqual([400, 'sign_in_again']);
  });
});

describe('one identity per browser (rows 13, 14)', () => {
  it('a captain browser signing in with Google: tf_session is cleared and its row deleted; no captain ever gets an organiser session', async () => {
    const cap = await captain(fixtures.captainB.inviteToken);
    const captainCookie = `tf_session=${cap.jar.get('tf_session')}`;
    const r = await googleSignIn(identity(), { client: cap });
    expect(r.callback?.location).toBe('/new');
    expect(cap.jar.has('tf_session')).toBe(false);
    expect((await me(cap)).profile?.role).toBe('admin');
    const stale = anon();
    stale.cookie = captainCookie;
    expect((await me(stale)).user).toBeNull();
    const [row] = sql<{ n: number }>(
      `SELECT COUNT(*) AS n FROM auth_sessions s JOIN profiles p ON p.id = s.user_id WHERE p.role = 'captain'`,
    );
    expect(row.n).toBe(0);
  });

  it("an organiser browser signing in as another Google user: the previous organiser session row is deleted", async () => {
    const u = await signUp('switch');
    const old = `${BA}=${u.jar.get(BA)}`;
    const r = await googleSignIn(identity(), { client: u });
    expect(r.callback?.location).toBe('/new');
    expect((await me(u)).user?.id).not.toBe(u.userId);
    const stale = anon();
    stale.cookie = old;
    expect((await me(stale)).user).toBeNull();
  });

  it('a disabled account: banned, no session', async () => {
    const id = identity();
    const first = await googleSignIn(id);
    const userId = (await me(first.client)).user!.id;
    sql(`UPDATE auth_users SET disabled = 1 WHERE id = ${lit(userId)}`);
    try {
      const r = await googleSignIn(id);
      expect(r.callback).toMatchObject({ status: 302, location: '/login?error=banned' });
      expect(r.client.jar.has(BA)).toBe(false);
    } finally {
      sql(`UPDATE auth_users SET disabled = 0 WHERE id = ${lit(userId)}`);
    }
  });
});

describe('Google is the only method (row 12)', () => {
  it('there is no unlink and no password: 410, and the Google account stays', async () => {
    const u = await signUp('only');
    for (const [path, body] of [
      ['/api/auth/google/unlink', {}],
      ['/api/auth/password/set', { new_password: 'first-password-1' }],
      ['/api/auth/password', { current_password: 'whatever-123', new_password: 'first-password-1' }],
    ] as const) {
      const r = await u.post<ErrorBody>(path, body);
      expect([path, r.status, r.body.code]).toEqual([path, 410, 'password_sign_in_removed']);
    }
    expect((await me(u)).user?.google_linked).toBe(true);
    expect(sql<{ n: number }>(`SELECT COUNT(*) AS n FROM auth_accounts WHERE user_id = ${lit(u.userId)}`)[0].n).toBe(1);
  });
});
