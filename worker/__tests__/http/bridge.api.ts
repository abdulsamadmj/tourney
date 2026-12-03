/**
 * Contract test of organiser sessions (docs/design/AUTH_PLATFORM.md section 2): a cookie issued by
 * the auth engine (tf.session_token = token + HMAC, the phase-2 format kept by Google-only) must
 * resolve through our own loadSession query. Fails when an engine change alters the cookie name,
 * the signature format or the session row (which would sign every organiser out). Also covers
 * matrix 8.3 rows 1, 2, 4, 13, 14, 17, and the password endpoints that Google-only removed.
 */
import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { SessionPayload, TournamentSummary } from '../../../src/types/tenancy';
import { AUTH_SECRET, Client, anon, captain, fixtures, googleSignIn, login, platformAdmin, signUp } from './harness';
import { sql } from './localD1';

const BA = 'tf.session_token';

/** token + '.' + base64(HMAC-SHA256(secret, token)), URL-encoded: better-call's signed cookie. */
function sign(token: string, secret = AUTH_SECRET): string {
  return encodeURIComponent(`${token}.${createHmac('sha256', secret).update(token).digest('base64')}`);
}

function split(value: string): { token: string; signature: string } {
  const raw = decodeURIComponent(value);
  const dot = raw.lastIndexOf('.');
  return { token: raw.slice(0, dot), signature: raw.slice(dot + 1) };
}

const withCookie = (cookie: string) => {
  const c = new Client();
  c.cookie = cookie;
  return c;
};

describe('organiser cookie -> loadSession (contract)', () => {
  it('Google sign-in issues tf.session_token and clears tf_session', async () => {
    const r = await googleSignIn({ sub: fixtures.A.sub, email: fixtures.A.email, email_verified: true });
    expect(r.callback).toMatchObject({ status: 302, location: '/dashboard' });
    const c = r.client;
    expect(c.jar.has(BA)).toBe(true);
    expect(c.jar.has('tf_session')).toBe(false);
    const me = await c.get<SessionPayload>('/api/auth/me');
    expect(me.body.user).toMatchObject({ id: fixtures.A.userId, email: fixtures.A.email, google_linked: true, email_verified: false, is_platform_admin: false });
    expect(me.body.user?.google).toEqual({ email: fixtures.A.email, image: null });
    expect('has_password' in (me.body.user ?? {})).toBe(false);
    expect('must_change_password' in (me.body.user ?? {})).toBe(false);
    expect(me.body.impersonation).toBeNull();
    expect(me.body.memberships.map(m => m.slug)).toContain(fixtures.TA.slug);
  });

  it('the session cookie: HttpOnly, SameSite=Lax, Path=/, Max-Age; a new sign-in replaces the old session', async () => {
    const first = await login(fixtures.B);
    const value = first.jar.get(BA)!;
    const r = await googleSignIn({ sub: fixtures.B.sub, email: fixtures.B.email, email_verified: true }, { client: first });
    const ba = r.callback!.setCookies.find(x => x.startsWith(`${BA}=`) && !/Max-Age=0\b/.test(x))!;
    expect(ba).toMatch(/HttpOnly/i);
    expect(ba).toMatch(/SameSite=Lax/i);
    expect(ba).toMatch(/Path=\//);
    expect(ba).toMatch(/Max-Age=\d+/);
    expect(r.callback!.setCookies.some(x => /^tf_session=;/.test(x) && /Max-Age=0/.test(x))).toBe(true);
    expect((await withCookie(`${BA}=${value}`).get<SessionPayload>('/api/auth/me')).body.user).toBeNull();
    expect((await first.get<SessionPayload>('/api/auth/me')).body.user?.id).toBe(fixtures.B.userId);
  });

  it('the cookie is token + HMAC-SHA256(BETTER_AUTH_SECRET, token), and only our loadSession reads it', async () => {
    const c = await login(fixtures.A);
    const value = c.jar.get(BA)!;
    const { token, signature } = split(value);
    expect(token).toMatch(/^[A-Za-z0-9]{32}$/);
    expect(signature).toBe(createHmac('sha256', AUTH_SECRET).update(token).digest('base64'));
    // Re-signing the same token ourselves gives an equivalent cookie.
    const me = await withCookie(`${BA}=${sign(token)}`).get<SessionPayload>('/api/auth/me');
    expect(me.body.user?.id).toBe(fixtures.A.userId);
    // A plain authorised request with only that cookie.
    const mine = await withCookie(`${BA}=${value}`).get<TournamentSummary[]>('/api/tournaments');
    expect(mine.status).toBe(200);
    expect(mine.body.map(t => t.slug)).toContain(fixtures.TA.slug);
  });

  it('a tampered token, a foreign secret or an unknown token is signed out', async () => {
    const c = await login(fixtures.B);
    const { token, signature } = split(c.jar.get(BA)!);
    const other = token.slice(0, -1) + (token.endsWith('a') ? 'b' : 'a');
    const cases = [
      `${BA}=${encodeURIComponent(`${other}.${signature}`)}`, // token changed, signature kept
      `${BA}=${sign(token, 'not-the-secret-0123456789')}`, // signed with another secret
      `${BA}=${sign('x'.repeat(32))}`, // valid signature, no such session
      `${BA}=${token}`, // unsigned
    ];
    for (const cookie of cases) {
      const r = await withCookie(cookie).get<SessionPayload>('/api/auth/me');
      expect(r.status).toBe(200);
      expect(r.body.user).toBeNull();
      expect((await withCookie(cookie).post('/api/tournaments', { name: 'Nope', slug: 'nope-nope' })).status).toBe(401);
    }
  });

  it('Google sign-up: a new organiser session, no password', async () => {
    const u = await signUp('bridge');
    expect(u.jar.has(BA)).toBe(true);
    const me = await u.get<SessionPayload>('/api/auth/me');
    expect(me.body.user).toMatchObject({ id: u.userId, google_linked: true, is_platform_admin: false, google: { email: u.email } });
    expect(me.body.profile).toMatchObject({ role: 'admin' });
    const again = await login(u);
    expect((await again.get<SessionPayload>('/api/auth/me')).body.user?.id).toBe(u.userId);
  });

  it('logout ends the organiser session row and clears both cookie families', async () => {
    const c = await login(fixtures.B);
    const cookie = c.cookie!;
    const r = await c.post('/api/auth/logout');
    expect(r.status).toBe(200);
    const set = r.headers.getSetCookie();
    expect(set.some(x => x.startsWith(`${BA}=;`) && /Max-Age=0/.test(x))).toBe(true);
    expect(set.some(x => x.startsWith('tf_session=;'))).toBe(true);
    expect((await withCookie(cookie).get<SessionPayload>('/api/auth/me')).body.user).toBeNull();
  });
});

describe('two session kinds, one identity per browser (matrix rows 2, 13, 14)', () => {
  it('an organiser tf_session from before the deploy still works', async () => {
    const legacy = withCookie(`tf_session=${fixtures.legacyA2Token}`);
    const me = await legacy.get<SessionPayload>('/api/auth/me');
    expect(me.body.user?.id).toBe(fixtures.A2.userId);
    expect(me.body.user?.google_linked).toBe(true);
    expect((await legacy.get(`/api/tournaments/${fixtures.TA.id}/members`)).status).toBe(200);
  });

  it('organiser then captain invite in one browser: the organiser cookie is cleared and its row deleted', async () => {
    const c = await login(fixtures.B);
    const organiserCookie = `${BA}=${c.jar.get(BA)}`;
    const r = await c.post<SessionPayload>('/api/auth/invite', { token: fixtures.captainA.inviteToken });
    expect(r.status).toBe(200);
    expect(c.jar.has(BA)).toBe(false);
    expect(c.jar.has('tf_session')).toBe(true);
    expect((await c.get<SessionPayload>('/api/auth/me')).body.user?.id).toBe(fixtures.captainA.userId);
    expect((await withCookie(organiserCookie).get<SessionPayload>('/api/auth/me')).body.user).toBeNull();
  });

  it('captain then organiser Google sign-in in one browser: tf_session is cleared and its row deleted', async () => {
    const c = await captain(fixtures.captainB.inviteToken);
    const captainCookie = `tf_session=${c.jar.get('tf_session')}`;
    await login(fixtures.B, c);
    expect(c.jar.has('tf_session')).toBe(false);
    expect((await c.get<SessionPayload>('/api/auth/me')).body.user?.id).toBe(fixtures.B.userId);
    expect((await withCookie(captainCookie).get<SessionPayload>('/api/auth/me')).body.user).toBeNull();
  });
});

describe('Google-only: the password endpoints are gone', () => {
  it('login, sign-up, password change, set password and Google unlink answer 410 password_sign_in_removed', async () => {
    const a = await login(fixtures.A);
    const bodies: [string, unknown][] = [
      ['/api/auth/login', { email: fixtures.A.email, password: 'fixture-password-1' }],
      ['/api/auth/signup', { email: 'new-pw@signup.example', password: 'signup-password-1', display_name: 'New' }],
      ['/api/auth/password', { current_password: 'fixture-password-1', new_password: 'changed-password-2' }],
      ['/api/auth/password/set', { new_password: 'first-password-1' }],
      ['/api/auth/google/unlink', {}],
    ];
    for (const [path, body] of bodies) {
      for (const c of [anon(), a]) {
        const r = await c.post<{ code: string }>(path, body);
        expect([path, r.status, r.body.code]).toEqual([path, 410, 'password_sign_in_removed']);
      }
    }
    // Nothing was created or changed: no account for the sign-up address, A still has Google.
    expect(sql<{ n: number }>(`SELECT COUNT(*) AS n FROM auth_users WHERE email = 'new-pw@signup.example'`)[0].n).toBe(0);
    expect((await a.get<SessionPayload>('/api/auth/me')).body.user?.google_linked).toBe(true);
    // A captain's placeholder address cannot sign in with a password either.
    const cap = await anon().post<{ code: string }>('/api/auth/login', { email: `${fixtures.captainA.userId}@invite.invalid`, password: '!no-password' });
    expect(cap.status).toBe(410);
  });

  it('GET on a removed path is 405 (only POST was ever routed), and the console has no reset-password', async () => {
    expect((await anon().get('/api/auth/login')).status).toBe(405);
    const p = await platformAdmin();
    expect((await p.post(`/api/platform/users/${fixtures.A.userId}/reset-password`)).status).toBe(404);
  });
});

describe('surface (matrix rows 4 and 17)', () => {
  it("better-auth's endpoint paths (the library is gone) are not routed", async () => {
    for (const [method, path] of [
      ['POST', '/api/auth/sign-up/email'],
      ['POST', '/api/auth/sign-in/email'],
      ['GET', '/api/auth/admin/list-users'],
      ['GET', '/api/auth/get-session'],
      ['POST', '/api/auth/admin/impersonate-user'],
      ['GET', '/api/auth/ok'],
    ] as const) {
      const r = await anon().request<{ code: string }>(method, path, method === 'POST' ? {} : undefined);
      expect([path, r.status]).toEqual([path, 404]);
    }
  });

  it('/api/platform/*: 401 signed out, 404 for organisers and captains, reachable for the platform admin', async () => {
    const a = await login(fixtures.A);
    const ca = await captain(fixtures.captainA.inviteToken);
    const p = await platformAdmin();
    expect((await p.get<SessionPayload>('/api/auth/me')).body.user?.is_platform_admin).toBe(true);
    for (const path of ['/api/platform/overview', '/api/platform/users', '/api/platform/settings', '/api/platform/audit']) {
      expect((await anon().get(path)).status).toBe(401);
      expect((await a.get(path)).status).toBe(404);
      expect((await ca.get(path)).status).toBe(404);
      expect((await p.get(path)).status).toBe(200);
    }
  });
});
