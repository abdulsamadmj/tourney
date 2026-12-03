/**
 * The break-glass recovery link against wrangler dev (docs/PLATFORM_ADMIN.md, "Lockout recovery"):
 * minted with the real operator path (the SQL `node scripts/cf-platform.ts recovery-link <email>`
 * prints, run on this D1), redeemed with POST /api/auth/recover. Valid once, 15 minutes, organisers
 * only, audited, rate limited even with RATE_LIMITS=off (fail closed). The per-route details
 * (malformed tokens, the platform-wide limit, a broken limiter) are unit-tested on SQLite in
 * worker/__tests__/tenancy.test.ts.
 */
import { describe, expect, it } from 'vitest';
import type { AuditPage } from '../../../src/types/platform';
import type { RecoverResult, SessionPayload } from '../../../src/types/tenancy';
import { RECOVERY_PER_IP_HOUR } from '../../routes/recovery';
import { Client, anon, fixtures, googleSignIn, platformAdmin, recover } from './harness';
import { lit, lockedOutOrganiser, mintRecoveryToken, sql } from './localD1';

type ErrorBody = { error: string; code: string };
const me = async (c: Client) => (await c.get<SessionPayload>('/api/auth/me')).body;

describe('recovery link', () => {
  it('valid once: signs the organiser in, lands on /account, audited; the token is not stored and cannot be reused', async () => {
    const locked = lockedOutOrganiser('recover-once');
    const token = mintRecoveryToken(locked.email);
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(sql<{ n: number }>(`SELECT COUNT(*) AS n FROM auth_verifications WHERE identifier LIKE ${lit(`%${token}%`)} OR value LIKE ${lit(`%${token}%`)}`)[0].n).toBe(0);

    const c = new Client();
    const r = await recover<RecoverResult>(token, { client: c });
    expect(r.status).toBe(200);
    expect(r.body.redirect).toBe('/account');
    expect(r.body.user).toMatchObject({ id: locked.userId, google_linked: false, google: null });
    expect(c.jar.has('tf.session_token')).toBe(true);
    expect((await me(c)).user?.id).toBe(locked.userId);
    const [audit] = sql<{ n: number; actor: string; ip: string | null }>(
      `SELECT COUNT(*) AS n, MAX(actor_user_id) AS actor, MAX(ip) AS ip FROM platform_audit WHERE action = 'user.recovery_login' AND target_id = ${lit(locked.userId)}`,
    );
    expect(audit.n).toBe(1);
    expect(audit.actor).toBe(locked.userId);
    expect(audit.ip).toMatch(/^198\.18\./);

    const again = await recover<ErrorBody>(token);
    expect([again.status, again.body.code]).toEqual([401, 'recovery_invalid']);
    expect(sql<{ n: number }>(`SELECT COUNT(*) AS n FROM platform_audit WHERE action = 'user.recovery_login' AND target_id = ${lit(locked.userId)}`)[0].n).toBe(1);
  });

  it('linking while signed in by the recovery link: the organiser connects a different Google account and signs in with it from then on', async () => {
    // The platform admin lost their Google account: like admin@tourney.app, which has a linked Google.
    const P = await platformAdmin();
    const oldSub = fixtures.P.sub;
    const c = new Client();
    expect((await recover(mintRecoveryToken(fixtures.P.email), { client: c })).status).toBe(200);
    expect((await me(c)).user).toMatchObject({ id: fixtures.P.userId, is_platform_admin: true });
    const tag = crypto.randomUUID().slice(0, 8);
    const fresh = { sub: `sub-new-admin-${tag}`, email: `new-admin-${tag}@gmail.example`, email_verified: true };
    try {
      expect((await googleSignIn(fresh, { client: c, intent: 'link' })).callback?.location).toBe('/account');
      expect((await me(c)).user?.google).toEqual({ email: fresh.email, image: null });
      const later = await googleSignIn(fresh);
      expect(later.callback?.location).toBe('/dashboard');
      expect((await me(later.client)).user?.id).toBe(fixtures.P.userId);
      // The console still works for the existing session and the audit shows the whole story.
      const log = (await P.get<AuditPage>(`/api/platform/audit?target=user:${fixtures.P.userId}`)).body.items.map(r => r.action);
      expect(log.slice(0, 3)).toEqual(['user.google_linked', 'user.recovery_login', 'user.recovery_link']);
    } finally {
      // Put the fixture's Google account back for the other files.
      sql(`UPDATE auth_accounts SET account_id = ${lit(oldSub)}, email = ${lit(fixtures.P.email)} WHERE user_id = ${lit(fixtures.P.userId)} AND provider_id = 'google'`);
    }
  });

  it('expired: 401 recovery_expired, and the token is spent', async () => {
    const locked = lockedOutOrganiser('recover-expired');
    const token = mintRecoveryToken(locked.email);
    sql(`UPDATE auth_verifications SET expires_at = ${lit(new Date(Date.now() - 1000).toISOString())} WHERE identifier LIKE 'recovery:%' AND json_extract(value, '$.user_id') = ${lit(locked.userId)}`);
    const r = await recover<ErrorBody>(token);
    expect([r.status, r.body.code]).toEqual([401, 'recovery_expired']);
    expect((await recover<ErrorBody>(token)).body.code).toBe('recovery_invalid');
    expect(sql<{ n: number }>(`SELECT COUNT(*) AS n FROM auth_sessions WHERE user_id = ${lit(locked.userId)}`)[0].n).toBe(0);
  });

  it('wrong token, or a token for a captain or a disabled organiser: refused, no session', async () => {
    const wrong = await recover<ErrorBody>('A'.repeat(43));
    expect([wrong.status, wrong.body.code]).toEqual([401, 'recovery_invalid']);
    // The script never mints for a captain (its SQL inserts nothing): no link to redeem.
    expect(sql<{ n: number }>(`SELECT COUNT(*) AS n FROM auth_verifications WHERE json_extract(value, '$.user_id') = ${lit(fixtures.captainA.userId)}`)[0].n).toBe(0);
    const off = lockedOutOrganiser('recover-disabled');
    const token = mintRecoveryToken(off.email);
    sql(`UPDATE auth_users SET disabled = 1 WHERE id = ${lit(off.userId)}`);
    const r = await recover<ErrorBody>(token);
    expect([r.status, r.body.code]).toEqual([403, 'account_disabled']);
    expect(sql<{ n: number }>(`SELECT COUNT(*) AS n FROM auth_sessions WHERE user_id = ${lit(off.userId)}`)[0].n).toBe(0);
  });

  it(`rate limited: ${RECOVERY_PER_IP_HOUR} attempts per IP per hour even with RATE_LIMITS=off; a valid token then waits`, async () => {
    const ip = '198.19.7.7';
    for (let i = 0; i < RECOVERY_PER_IP_HOUR; i++) expect((await recover<ErrorBody>(`${'B'.repeat(42)}${i}`, { ip })).status).toBe(401);
    const locked = lockedOutOrganiser('recover-limited');
    const token = mintRecoveryToken(locked.email);
    const limited = await recover<ErrorBody>(token, { ip });
    expect([limited.status, limited.body.code]).toEqual([429, 'rate_limited']);
    // Not spent: from another network it still works.
    expect((await recover(token)).status).toBe(200);
  });

  it('a cross-site POST is refused (checkOrigin), and GET is not routed', async () => {
    const r = await anon().request<ErrorBody>('POST', '/api/auth/recover', { token: 'C'.repeat(43) }, { origin: 'https://evil.example', 'cf-connecting-ip': '198.19.8.8' });
    expect(r.status).toBe(403);
    expect((await anon().get('/api/auth/recover')).status).toBe(405);
  });
});
