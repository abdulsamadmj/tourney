/**
 * The phase 2 security matrix (docs/design/AUTH_PLATFORM_PLAN.md 8.3), completed by WP-G.
 *
 * Rows 1-34 are tested where their feature lives (bridge, accounts, google, platform, members,
 * tenants, authz .api.ts files, and tenancy.test.ts for row 16, which needs a public host). The
 * first block below proves every row is claimed by some test file, so a row cannot silently go
 * untested. The rest adds the cases the WP-G changes and the later BYO-storage work introduced:
 *
 *   6+   a Google-created account gets the engine-neutral '!no-password' placeholder
 *   11+  the OIDC nonce is strict everywhere: an ID token without it is refused
 *   18+  overview sign-up windows; the tournaments list carries the BYO storage variant
 *   25+  a disabled tournament: the storage and upload routes are closed too
 *   28+  config.limits.tournaments_per_account is the setting, as POST /api/tournaments enforces
 *   30+  view as: the storage and upload routes are read-only too
 *   34+  audit since / until / actor_email filters (whole log, server side), bad values 400
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AuditPage, PlatformOverview, PlatformTournamentsPage } from '../../../src/types/platform';
import type { SessionPayload } from '../../../src/types/tenancy';
import { BASE, Client, createTournament, fixtures, googleSignIn, login, platformAdmin, signUp } from './harness';
import { lit, setSettings, sql } from './localD1';

const tag = () => crypto.randomUUID().slice(0, 8);
const me = async (c: Client) => (await c.get<SessionPayload>('/api/auth/me')).body;
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 1, 2, 3, 4]);

async function upload(c: Client, tournamentId: string): Promise<{ status: number; body: { code?: string } }> {
  const res = await fetch(`${BASE}/api/media/player-photos?tournament_id=${tournamentId}`, {
    method: 'POST',
    headers: { 'content-type': 'image/png', cookie: c.cookie ?? '', origin: BASE },
    body: PNG,
  });
  return { status: res.status, body: (await res.json().catch(() => ({}))) as { code?: string } };
}

// ---------------------------------------------------------------- every row is claimed

describe('matrix 8.3: every row 1-34 is covered by a test file', () => {
  it('each row number is named by an API test file or the unit test of row 16', () => {
    const dir = import.meta.dirname;
    const files = [...readdirSync(dir).filter(f => f.endsWith('.api.ts') && f !== 'authPlatformMatrix.api.ts').map(f => join(dir, f)), join(dir, '..', 'tenancy.test.ts')];
    const claimed = new Set<number>();
    for (const f of files) {
      const text = readFileSync(f, 'utf8');
      for (const m of text.matchAll(/rows? (\d+(?:\s*[-–,]\s*\d+)*(?:,? and \d+)?)/gi)) {
        for (const part of m[1].split(/,|and/)) {
          const [a, b] = part.split(/[-–]/).map(x => Number(x.trim()));
          if (!Number.isFinite(a)) continue;
          for (let n = a; n <= (Number.isFinite(b) ? b : a); n++) claimed.add(n);
        }
      }
      if (/OAUTH_STARTS_PER_IP_HOUR/.test(text) && /429/.test(text)) claimed.add(16);
    }
    const missing = Array.from({ length: 34 }, (_, i) => i + 1).filter(n => !claimed.has(n));
    expect(missing).toEqual([]);
  });
});

// ---------------------------------------------------------------- Google (rows 6, 11)

describe('Google: placeholder and nonce (rows 6, 11)', () => {
  beforeAll(() => setSettings({ google_signin: 'on' }));
  afterAll(() => setSettings({ google_signin: null }));

  it("a Google-created account's password_hash is the engine-neutral '!no-password'", async () => {
    const id = { sub: `mx-${tag()}`, email: `mx-${tag()}@gmail.example`, email_verified: true, name: 'Matrix Google' };
    const r = await googleSignIn(id);
    expect(r.callback).toMatchObject({ status: 302, location: '/new' });
    const userId = (await me(r.client)).user!.id;
    expect(sql<{ h: string }>(`SELECT password_hash AS h FROM auth_users WHERE id = ${lit(userId)}`)).toEqual([{ h: '!no-password' }]);
    // A password login against the placeholder fails like a wrong password.
    expect((await new Client().post('/api/auth/login', { email: id.email, password: '!no-password' })).status).toBe(401);
  });

  it('an ID token without the nonce is refused, also behind the localhost fake Google', async () => {
    const id = { sub: `mx-${tag()}`, email: `mx-${tag()}@gmail.example`, email_verified: true, name: 'No Nonce' };
    const r = await googleSignIn({ ...id, nonce: null });
    expect(r.callback?.status).toBe(302);
    expect(r.callback?.location).toMatch(/^\/login\?error=/);
    expect((await me(r.client)).user).toBeNull();
    expect(sql(`SELECT id FROM auth_users WHERE email = ${lit(id.email)}`)).toEqual([]);
    // The same identity with the echoed nonce (the default) gets in.
    expect((await googleSignIn(id)).callback?.location).toBe('/new');
  });
});

// ---------------------------------------------------------------- console reads (row 18)

describe('console reads (row 18): sign-up windows and the storage column', () => {
  it('overview reports sign-ups today, in 7 and in 30 days', async () => {
    const P = await platformAdmin();
    const before = (await P.get<PlatformOverview>('/api/platform/overview')).body;
    await signUp('window');
    const after = (await P.get<PlatformOverview>('/api/platform/overview')).body;
    expect(after.signups_today).toBe(before.signups_today + 1);
    expect(after.signups_7d).toBe(before.signups_7d + 1);
    expect(after.signups_30d).toBe(before.signups_30d + 1);
    expect(after.signups_30d).toBeGreaterThanOrEqual(after.signups_7d);
    expect(after.signups_7d).toBeGreaterThanOrEqual(after.signups_today);
  });

  it('a tournament on its own bucket lists as byo (provider, status, health, last test, files, bytes); others as platform R2', async () => {
    const owner = await signUp('byo-list');
    const { tournament: own } = await createTournament(owner);
    const { tournament: plain } = await createTournament(await signUp('plain-list'));
    const backend = crypto.randomUUID();
    sql(
      `INSERT INTO storage_backends (id, tournament_id, provider, kind, config, endpoint_host, bucket, key_id_hint, access_key_id_sealed, secret_sealed, key_version, status, mode, last_verified_at, last_error_code)
         VALUES (${lit(backend)}, ${lit(own.id)}, 'b2', 's3', '{}', 's3.us-west-004.backblazeb2.com', 'photos', 'x', 'v1.1.a.b', 'v1.1.a.b', 1, 'degraded', 'public', '2026-12-01T10:00:00.000Z', 'unavailable');
       INSERT INTO media_objects (id, tournament_id, backend_id, key, size) VALUES (${lit(crypto.randomUUID())}, ${lit(own.id)}, ${lit(backend)}, ${lit(`player-photos/${own.id}/1-a.webp`)}, 1500),
                                                                       (${lit(crypto.randomUUID())}, ${lit(own.id)}, ${lit(backend)}, ${lit(`player-photos/${own.id}/2-b.webp`)}, 500);`,
    );
    const P = await platformAdmin();
    const items = (await P.get<PlatformTournamentsPage>(`/api/platform/tournaments?q=${encodeURIComponent(own.slug)}`)).body.items;
    expect(items.find(t => t.id === own.id)?.storage).toEqual({
      backend: 'byo',
      provider: 'b2',
      provider_name: 'Backblaze B2',
      status: 'degraded',
      health: 'degraded',
      mode: 'public',
      checked_at: '2026-12-01T10:00:00.000Z',
      last_error_code: 'unavailable',
      bytes: 2000,
      objects: 2,
      platform_bytes: 0,
      platform_objects: 0,
    });
    const other = (await P.get<PlatformTournamentsPage>(`/api/platform/tournaments?q=${encodeURIComponent(plain.slug)}`)).body.items[0];
    expect(other?.storage).toEqual({ backend: 'platform-r2', health: 'ok', bytes: 0, objects: 0 });
  });
});

// ---------------------------------------------------------------- disabled tournament, view as (rows 25, 30)

describe('storage routes are closed to a disabled tournament (row 25) and while viewing as (row 30)', () => {
  it('disabled: owner gets 403 tournament_disabled on storage and uploads; enabling reopens them', async () => {
    const owner = await signUp('disabled-storage');
    const { tournament } = await createTournament(owner);
    const P = await platformAdmin();
    expect((await P.post(`/api/platform/tournaments/${tournament.id}/disable`, {})).status).toBe(200);
    for (const r of [
      await owner.get<{ code: string }>(`/api/tournaments/${tournament.id}/storage`),
      await owner.request<{ code: string }>('PUT', `/api/tournaments/${tournament.id}/storage`, { provider: 'generic', fields: {} }),
      await owner.post<{ code: string }>(`/api/tournaments/${tournament.id}/storage/migrate`),
    ]) {
      expect([r.status, r.body.code]).toEqual([403, 'tournament_disabled']);
    }
    expect(await upload(owner, tournament.id)).toMatchObject({ status: 403, body: { code: 'tournament_disabled' } });
    expect((await P.post(`/api/platform/tournaments/${tournament.id}/enable`, {})).status).toBe(200);
    expect((await owner.get(`/api/tournaments/${tournament.id}/storage`)).status).toBe(200);
    expect((await upload(owner, tournament.id)).status).toBe(201);
  });

  it("viewing as an owner: storage reads work, every storage write and upload is read-only", async () => {
    const owner = await signUp('viewed-storage');
    const { tournament } = await createTournament(owner);
    const P = await platformAdmin();
    expect((await P.post(`/api/platform/users/${owner.userId}/impersonate`)).status).toBe(200);
    try {
      expect((await P.get(`/api/tournaments/${tournament.id}/storage`)).status).toBe(200);
      for (const [method, sub, body] of [
        ['PUT', '', { provider: 'generic', fields: {} }],
        ['PATCH', '', { fallback_enabled: true, fallback_cap_mb: 1 }],
        ['DELETE', '', undefined],
        ['POST', '/verify', {}],
        ['POST', '/activate', {}],
        ['POST', '/migrate', {}],
      ] as const) {
        const r = await P.request<{ code: string }>(method, `/api/tournaments/${tournament.id}/storage${sub}`, body);
        expect([method, sub, r.status, r.body.code]).toEqual([method, sub, 403, 'impersonation_read_only']);
      }
      expect(await upload(P, tournament.id)).toMatchObject({ status: 403, body: { code: 'impersonation_read_only' } });
    } finally {
      expect((await P.post('/api/platform/impersonation/stop')).status).toBe(200);
    }
  });
});

// ---------------------------------------------------------------- settings (row 28)

describe('settings (row 28): the tournaments cap in config is the one enforced', () => {
  afterAll(() => setSettings({ tournaments_per_account: null }));

  it('config.limits.tournaments_per_account follows the setting, and creating past it is refused', async () => {
    const P = await platformAdmin();
    expect((await P.patch('/api/platform/settings', { tournaments_per_account: 1 })).status).toBe(200);
    const owner = await signUp('cap');
    expect((await me(owner)).config.limits.tournaments_per_account).toBe(1);
    expect((await new Client().get<SessionPayload>('/api/auth/me')).body.config.limits.tournaments_per_account).toBe(1);
    await createTournament(owner);
    const second = await owner.post<{ code: string }>('/api/tournaments', { name: `Over ${tag()}`, slug: `over-${tag()}` });
    expect(second.status).toBe(403);
    expect((await P.patch('/api/platform/settings', { tournaments_per_account: 2 })).status).toBe(200);
    expect((await me(owner)).config.limits.tournaments_per_account).toBe(2);
    expect((await owner.post('/api/tournaments', { name: `Under ${tag()}`, slug: `under-${tag()}` })).status).toBe(201);
  });
});

// ---------------------------------------------------------------- audit filters (row 34)

describe('audit log filters (row 34): since, until, actor email', () => {
  it('filter the whole log on the server; bad values are 400', async () => {
    const P = await platformAdmin();
    const victim = await signUp('audited');
    const t0 = new Date().toISOString();
    expect((await P.post(`/api/platform/users/${victim.userId}/sign-out`)).status).toBe(200);
    const t1 = new Date(Date.now() + 1000).toISOString();

    const mineSince = (await P.get<AuditPage>(`/api/platform/audit?actor_email=${encodeURIComponent(fixtures.P.email.slice(0, 6).toUpperCase())}&since=${encodeURIComponent(t0)}`)).body.items;
    expect(mineSince.some(e => e.action === 'user.sign_out' && e.target_id === victim.userId)).toBe(true);
    expect(mineSince.every(e => (e.actor_email ?? '').toLowerCase().includes(fixtures.P.email.slice(0, 6).toLowerCase()) && e.at >= t0)).toBe(true);

    // Their own sign-up is not by P, and is before t0.
    const signup = (await P.get<AuditPage>(`/api/platform/audit?target=${encodeURIComponent(`user:${victim.userId}`)}&until=${encodeURIComponent(t0)}`)).body.items;
    expect(signup.map(e => e.action)).toEqual(['user.signup']);
    const later = (await P.get<AuditPage>(`/api/platform/audit?target=${encodeURIComponent(`user:${victim.userId}`)}&since=${encodeURIComponent(t1)}`)).body.items;
    expect(later).toEqual([]);
    const byOther = (await P.get<AuditPage>(`/api/platform/audit?actor_email=${encodeURIComponent(victim.email)}`)).body.items;
    expect(byOther.map(e => e.action)).toEqual(['user.signup']);

    for (const q of ['since=yesterday', 'until=2026-13-01', 'since=2026-12-02&until=2026-12-01', 'actor_email=a', `actor_email=${'x'.repeat(81)}`]) {
      expect((await P.get(`/api/platform/audit?${q}`)).status, q).toBe(400);
    }
    // Still invisible to anyone else.
    expect((await (await login(fixtures.A)).get('/api/platform/audit?since=2026-01-01')).status).toBe(404);
  });
});
