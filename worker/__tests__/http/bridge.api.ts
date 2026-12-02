/**
 * Contract test of the session bridge (docs/design/AUTH_PLATFORM_PLAN.md 1.3 and 2.5): a cookie
 * issued by the auth engine (better-auth's format: tf.session_token = token + HMAC) must resolve
 * through our own loadSession query. Fails when an engine change (or a better-auth upgrade, should
 * engine.ts switch back to it) alters the cookie name, the signature format or the session row.
 * Also covers the parts of matrix 8.3 that WP-A's wiring already serves: rows 1, 2, 4, 13, 14, 17.
 */
import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { SessionPayload, TournamentSummary } from '../../../src/types/tenancy';
import { AUTH_SECRET, Client, anon, captain, fixtures, login, platformAdmin, signUp } from './harness';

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
  it('password sign-in with the migrated PBKDF2 hash issues tf.session_token and clears tf_session', async () => {
    const c = new Client();
    const r = await c.post<SessionPayload>('/api/auth/login', { email: fixtures.A.email, password: fixtures.A.password });
    expect(r.status).toBe(200);
    const set = r.headers.getSetCookie();
    const ba = set.find(x => x.startsWith(`${BA}=`))!;
    expect(ba).toBeTruthy();
    expect(ba).toMatch(/HttpOnly/i);
    expect(ba).toMatch(/SameSite=Lax/i);
    expect(ba).toMatch(/Path=\//);
    expect(ba).toMatch(/Max-Age=\d+/);
    expect(set.some(x => /^tf_session=;/.test(x) && /Max-Age=0/.test(x))).toBe(true);
    expect(c.jar.has('tf_session')).toBe(false);
    expect(r.body.user).toMatchObject({ id: fixtures.A.userId, email: fixtures.A.email, has_password: true, google_linked: false, email_verified: false, is_platform_admin: false });
    expect(r.body.impersonation).toBeNull();
    expect(r.body.memberships.map(m => m.slug)).toContain(fixtures.TA.slug);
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

  it('sign-up through the engine: 201, better-auth session, then password sign-in works', async () => {
    const u = await signUp('bridge');
    expect(u.jar.has(BA)).toBe(true);
    const me = await u.get<SessionPayload>('/api/auth/me');
    expect(me.body.user).toMatchObject({ id: u.userId, has_password: true, google_linked: false, is_platform_admin: false });
    expect(me.body.profile).toMatchObject({ role: 'admin' });
    const again = await login({ userId: u.userId, email: u.email, password: 'signup-password-1' });
    expect((await again.get<SessionPayload>('/api/auth/me')).body.user?.id).toBe(u.userId);
  });

  it('password change ends the other sessions and the new password works; the old one does not', async () => {
    const u = await signUp('pwchange');
    const second = await login({ userId: u.userId, email: u.email, password: 'signup-password-1' });
    const r = await u.post('/api/auth/password', { current_password: 'signup-password-1', new_password: 'changed-password-2' });
    expect(r.status).toBe(200);
    expect((await u.get<SessionPayload>('/api/auth/me')).body.user?.id).toBe(u.userId);
    expect((await second.get<SessionPayload>('/api/auth/me')).body.user).toBeNull();
    expect((await anon().post('/api/auth/login', { email: u.email, password: 'signup-password-1' })).status).toBe(401);
    expect((await anon().post('/api/auth/login', { email: u.email, password: 'changed-password-2' })).status).toBe(200);
    const wrong = await u.post<{ code: string }>('/api/auth/password', { current_password: 'nope-nope-nope', new_password: 'whatever-123' });
    expect([wrong.status, wrong.body.code]).toEqual([401, 'invalid_credentials']);
  });

  it('logout ends the better-auth session row and clears both cookie families', async () => {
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
    expect(me.body.user?.has_password).toBe(true);
    expect((await legacy.get(`/api/tournaments/${fixtures.TA.id}/members`)).status).toBe(200);
  });

  it('organiser then captain invite in one browser: the better-auth cookie is cleared and its row deleted', async () => {
    const c = await login(fixtures.B);
    const organiserCookie = `${BA}=${c.jar.get(BA)}`;
    const r = await c.post<SessionPayload>('/api/auth/invite', { token: fixtures.captainA.inviteToken });
    expect(r.status).toBe(200);
    expect(c.jar.has(BA)).toBe(false);
    expect(c.jar.has('tf_session')).toBe(true);
    expect((await c.get<SessionPayload>('/api/auth/me')).body.user?.id).toBe(fixtures.captainA.userId);
    expect((await withCookie(organiserCookie).get<SessionPayload>('/api/auth/me')).body.user).toBeNull();
  });

  it('captain then organiser sign-in in one browser: tf_session is cleared and its row deleted', async () => {
    const c = await captain(fixtures.captainB.inviteToken);
    const captainCookie = `tf_session=${c.jar.get('tf_session')}`;
    const r = await c.post('/api/auth/login', { email: fixtures.B.email, password: fixtures.B.password });
    expect(r.status).toBe(200);
    expect(c.jar.has('tf_session')).toBe(false);
    expect((await c.get<SessionPayload>('/api/auth/me')).body.user?.id).toBe(fixtures.B.userId);
    expect((await withCookie(captainCookie).get<SessionPayload>('/api/auth/me')).body.user).toBeNull();
  });

  it('a captain cannot sign in with a password (placeholder email)', async () => {
    const r = await anon().post<{ code: string }>('/api/auth/login', { email: `${fixtures.captainA.userId}@invite.invalid`, password: '!invite-only' });
    expect([r.status, r.body.code]).toEqual([401, 'invalid_credentials']);
  });
});

describe('surface (matrix rows 4 and 17)', () => {
  it("better-auth's endpoint paths are not routed", async () => {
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
      // WP-C fills the handlers in; until then the platform admin gets past the guard to a 501.
      expect([200, 501]).toContain((await p.get(path)).status);
    }
  });
});
