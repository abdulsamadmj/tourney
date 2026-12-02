/**
 * WP2: organiser sign-up and invite landing against wrangler dev (localhost: Turnstile skipped,
 * RATE_LIMITS off). Rate limits and Turnstile on a public host: worker/__tests__/tenancy.test.ts.
 * Phase 2 (AUTH_PLATFORM_PLAN.md 3.2, WP-B): credential row and password_hash mirror, the sign-up
 * mode from the platform settings, password/set, config.google. Google flows: google.api.ts.
 */
import { afterAll, describe, expect, it } from 'vitest';
import type { SessionPayload, TournamentSummary } from '../../../src/types/tenancy';
import { BASE, Client, anon, fixtures, login, signUp } from './harness';
import { lit, setSettings, sql } from './localD1';

/** The user's credential hash equals auth_users.password_hash (rollback mirror), and there is exactly one. */
const mirrored = (userId: string) =>
  sql<{ n: number }>(
    `SELECT COUNT(*) AS n FROM auth_users u JOIN auth_accounts a ON a.user_id = u.id AND a.provider_id = 'credential'
      WHERE u.id = ${lit(userId)} AND a.password = u.password_hash AND u.password_hash LIKE 'pbkdf2_sha256$%'`,
  )[0].n === 1;

type ErrorBody = { error: string; code: string; details?: { field?: string } };

const fresh = (tag = 'acct') => `${tag}-${crypto.randomUUID().slice(0, 8)}@signup.example`;

describe('POST /api/auth/signup', () => {
  it('creates an organiser account and signs it in', async () => {
    const c = new Client();
    const email = fresh();
    const r = await c.post<SessionPayload>('/api/auth/signup', { email: email.toUpperCase(), password: 'signup-password-1', display_name: '  New   Organiser ' });
    expect(r.status).toBe(201);
    expect(c.cookie).toBeTruthy();
    expect(r.body.user).toMatchObject({ email, must_change_password: false, email_verified: false, is_platform_admin: false });
    expect(r.body.profile).toMatchObject({ role: 'admin', display_name: 'New Organiser' });
    expect(r.body.memberships).toEqual([]);
    expect(r.body.captainTournament).toBeNull();

    const me = await c.get<SessionPayload>('/api/auth/me');
    expect(me.body.user?.id).toBe(r.body.user?.id);
    // The password works for a normal sign-in too.
    const again = await login({ userId: r.body.user!.id, email, password: 'signup-password-1' });
    expect((await again.get<SessionPayload>('/api/auth/me')).body.profile?.role).toBe('admin');
  });

  it('rejects an existing email in any case with 409 email_taken', async () => {
    const r = await anon().post<ErrorBody>('/api/auth/signup', { email: fixtures.A.email.toUpperCase(), password: 'another-password', display_name: 'Copycat' });
    expect([r.status, r.body.code]).toEqual([409, 'email_taken']);
    const u = await signUp('dup');
    const again = await anon().post<ErrorBody>('/api/auth/signup', { email: u.email, password: 'another-password', display_name: 'Copycat' });
    expect(again.status).toBe(409);
  });

  it('validates email, password and name (400 with the field)', async () => {
    const ok = { email: fresh(), password: 'signup-password-1', display_name: 'Valid Name' };
    const cases: [Record<string, unknown>, string][] = [
      [{ ...ok, email: 'not-an-email' }, 'email'],
      [{ ...ok, password: 'short' }, 'password'],
      [{ ...ok, password: undefined }, 'password'],
      [{ ...ok, display_name: '' }, 'display_name'],
      [{ ...ok, display_name: 'x'.repeat(81) }, 'display_name'],
    ];
    for (const [body, field] of cases) {
      const r = await anon().post<ErrorBody>('/api/auth/signup', body);
      expect([r.status, r.body.code, r.body.details?.field]).toEqual([400, 'bad_request', field]);
    }
    // Nothing was created by the refused attempts.
    expect((await anon().post<ErrorBody>('/api/auth/signup', ok)).status).toBe(201);
  });

  it('refuses a cross-origin sign-up (security matrix row 34)', async () => {
    const r = await anon().request<ErrorBody>(
      'POST',
      '/api/auth/signup',
      { email: fresh(), password: 'signup-password-1', display_name: 'Cross Site' },
      { origin: 'https://evil.example' },
    );
    expect(r.status).toBe(403);
  });

  it('reports sign-up open in the signed-out config on localhost without a Turnstile secret', async () => {
    const r = await anon().get<SessionPayload>('/api/auth/me');
    expect(r.body.config.signup).toBe('open');
    expect(r.body.config.turnstile_site_key).toBeNull();
  });

  it('replaces the session the browser had', async () => {
    const c = await login(fixtures.B);
    const old = c.cookie;
    const r = await c.post<SessionPayload>('/api/auth/signup', { email: fresh('switch'), password: 'signup-password-1', display_name: 'Switcher' });
    expect(r.status).toBe(201);
    expect(c.cookie).not.toBe(old);
    const stale = new Client();
    stale.cookie = old;
    expect((await stale.get<SessionPayload>('/api/auth/me')).body.user).toBeNull();
  });

  it('a new organiser manages nothing yet', async () => {
    const u = await signUp('empty');
    expect((await u.get<TournamentSummary[]>('/api/tournaments')).body).toEqual([]);
    expect((await u.get(`/api/tournaments/${fixtures.TA.id}/members`)).status).toBe(403);
    expect((await u.del(`/api/tournaments/${fixtures.TA.id}`, { confirm_name: 'Alpha Cup' })).status).toBe(403);
  });
});

describe('phase 2: credential accounts, sign-up mode setting, password/set', () => {
  afterAll(() => setSettings({ signup_mode: null }));

  it('sign-up writes a credential row mirrored to auth_users.password_hash; a password change updates both', async () => {
    const u = await signUp('mirror');
    expect(mirrored(u.userId)).toBe(true);
    const [audit] = sql<{ n: number }>(`SELECT COUNT(*) AS n FROM platform_audit WHERE action = 'user.signup' AND target_id = ${lit(u.userId)}`);
    expect(audit.n).toBe(1);
    const before = sql<{ h: string }>(`SELECT password_hash AS h FROM auth_users WHERE id = ${lit(u.userId)}`)[0].h;
    expect((await u.post('/api/auth/password', { current_password: 'signup-password-1', new_password: 'changed-password-2' })).status).toBe(200);
    expect(mirrored(u.userId)).toBe(true);
    expect(sql<{ h: string }>(`SELECT password_hash AS h FROM auth_users WHERE id = ${lit(u.userId)}`)[0].h).not.toBe(before);
    expect((await u.get<SessionPayload>('/api/auth/me')).body.user).toMatchObject({ has_password: true, google_linked: false, must_change_password: false });
  });

  it('config: sign-up is the stricter of SIGNUP_MODE and the signup_mode setting; Google is off by default', async () => {
    const config = async () => (await anon().get<SessionPayload>('/api/auth/me')).body.config;
    // The Worker has (fake) Google keys, but the setting google_signin defaults to off.
    expect(await config()).toMatchObject({ signup: 'open', google: false });
    setSettings({ signup_mode: 'invite' });
    expect((await config()).signup).toBe('invite');
    const none = await anon().post<ErrorBody>('/api/auth/signup', { email: fresh(), password: 'signup-password-1', display_name: 'Needs Invite' });
    expect([none.status, none.body.code]).toEqual([403, 'signup_closed']);
    setSettings({ signup_mode: 'closed' });
    expect((await config()).signup).toBe('closed');
    // Signed-in payloads carry the same config.
    expect((await (await login(fixtures.B)).get<SessionPayload>('/api/auth/me')).body.config.signup).toBe('closed');
    setSettings({ signup_mode: null });
    expect((await config()).signup).toBe('open');
  });

  it('password/set refuses an account that already has a password', async () => {
    const c = await login(fixtures.B);
    const r = await c.post<ErrorBody>('/api/auth/password/set', { new_password: 'another-password-1' });
    expect([r.status, r.body.code]).toEqual([400, 'password_already_set']);
    expect((await anon().post('/api/auth/password/set', { new_password: 'another-password-1' })).status).toBe(401);
  });
});

describe('POST /api/auth/invite landing', () => {
  it("sends a captain to their tournament's auction", async () => {
    const c = new Client();
    const r = await c.post<{ redirect: string }>('/api/auth/invite', { token: fixtures.captainA.inviteToken });
    expect(r.status).toBe(200);
    expect(r.body.redirect).toBe(`/t/${fixtures.TA.slug}/captain/auction`);
  });

  it('answers a classic form post with a 303 to the same place', async () => {
    const res = await fetch(`${BASE}/api/auth/invite`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: `token=${encodeURIComponent(fixtures.captainB.inviteToken)}`,
      redirect: 'manual',
    });
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe(`/t/${fixtures.TB.slug}/captain/auction`);
  });
});
