/**
 * Organiser accounts against wrangler dev, Google-only (docs/design/AUTH_PLATFORM.md): a first
 * "Continue with Google" creates the account, subject to the sign-up mode (open / invite / closed,
 * the stricter of SIGNUP_MODE and the platform setting); the old password sign-up is gone. Also the
 * captain invite landing, which is unchanged. Rate limits on a public host:
 * worker/__tests__/tenancy.test.ts; the Google flow itself: google.api.ts.
 */
import { afterAll, describe, expect, it } from 'vitest';
import type { SessionPayload, TournamentSummary } from '../../../src/types/tenancy';
import { BASE, Client, anon, fixtures, googleSignIn, login, signUp } from './harness';
import { lit, setSettings, sql } from './localD1';

type ErrorBody = { error: string; code: string; details?: { field?: string } };

const tag = () => crypto.randomUUID().slice(0, 8);
const fresh = () => {
  const t = tag();
  return { sub: `sub-acct-${t}`, email: `acct-${t}@gmail.example`, email_verified: true, name: `Account ${t}` };
};
const config = async () => (await anon().get<SessionPayload>('/api/auth/me')).body.config;

describe('sign-up is a first Google sign-in', () => {
  afterAll(() => setSettings({ signup_mode: null }));

  it('creates an organiser account with no password and signs it in', async () => {
    const id = { ...fresh(), email: `Mixed.Case-${tag()}@Gmail.example`, name: '  New   Organiser ' };
    const r = await googleSignIn(id);
    expect(r.callback?.location).toBe('/new');
    const me = (await r.client.get<SessionPayload>('/api/auth/me')).body;
    expect(me.user).toMatchObject({ email: id.email.toLowerCase(), email_verified: true, is_platform_admin: false, google_linked: true });
    expect(me.profile).toMatchObject({ role: 'admin', display_name: 'New Organiser' });
    expect(me.memberships).toEqual([]);
    expect(me.captainTournament).toBeNull();
    const [row] = sql<{ hash: string; methods: string }>(
      `SELECT u.password_hash AS hash, (SELECT group_concat(provider_id) FROM auth_accounts a WHERE a.user_id = u.id) AS methods FROM auth_users u WHERE u.id = ${lit(me.user!.id)}`,
    );
    expect(row).toEqual({ hash: '!no-password', methods: 'google' });
    expect(sql<{ n: number }>(`SELECT COUNT(*) AS n FROM platform_audit WHERE action = 'user.signup' AND target_id = ${lit(me.user!.id)} AND detail LIKE '%google%'`)[0].n).toBe(1);
  });

  it('modes: open creates, invite needs a co-admin invite token, closed creates nothing; existing users always sign in', async () => {
    expect(await config()).toMatchObject({ signup: 'open', google: true });
    setSettings({ signup_mode: 'invite' });
    expect((await config()).signup).toBe('invite');
    const invited = fresh();
    expect((await googleSignIn(invited)).callback?.location).toBe('/login?error=signup_disabled');
    setSettings({ signup_mode: 'closed' });
    expect((await config()).signup).toBe('closed');
    expect((await googleSignIn(invited)).callback?.location).toBe('/login?error=signup_disabled');
    expect(sql<{ n: number }>(`SELECT COUNT(*) AS n FROM auth_users WHERE email = ${lit(invited.email)}`)[0].n).toBe(0);
    // Signed-in payloads carry the same config, and existing organisers still sign in.
    const b = await login(fixtures.B);
    expect((await b.get<SessionPayload>('/api/auth/me')).body.config.signup).toBe('closed');
    setSettings({ signup_mode: null });
    expect((await config()).signup).toBe('open');
    expect((await googleSignIn(invited)).callback?.location).toBe('/new');
  });

  it('the old password sign-up answers 410 in every mode and creates nothing', async () => {
    const email = `pw-${tag()}@signup.example`;
    for (const mode of [null, 'closed'] as const) {
      setSettings({ signup_mode: mode });
      const r = await anon().post<ErrorBody>('/api/auth/signup', { email, password: 'signup-password-1', display_name: 'Password Person' });
      expect([r.status, r.body.code]).toEqual([410, 'password_sign_in_removed']);
    }
    setSettings({ signup_mode: null });
    expect(sql<{ n: number }>(`SELECT COUNT(*) AS n FROM auth_users WHERE email = ${lit(email)}`)[0].n).toBe(0);
  });

  it('the signed-out config has no Turnstile key', async () => {
    const c = await config();
    expect('turnstile_site_key' in c).toBe(false);
    expect(c.signup).toBe('open');
  });

  it('a Google sign-up replaces the session the browser had', async () => {
    const c = await login(fixtures.B);
    const old = c.cookie;
    expect((await googleSignIn(fresh(), { client: c })).callback?.location).toBe('/new');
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

describe('POST /api/auth/invite landing', () => {
  it("sends a captain to their team's player list in their tournament (no live auction)", async () => {
    const c = new Client();
    const r = await c.post<{ redirect: string }>('/api/auth/invite', { token: fixtures.captainA.inviteToken });
    expect(r.status).toBe(200);
    expect(r.body.redirect).toBe(`/t/${fixtures.TA.slug}/captain/squad`);
  });

  it('answers a classic form post with a 303 to the same place', async () => {
    const res = await fetch(`${BASE}/api/auth/invite`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: `token=${encodeURIComponent(fixtures.captainB.inviteToken)}`,
      redirect: 'manual',
    });
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe(`/t/${fixtures.TB.slug}/captain/squad`);
  });
});
