/**
 * WP-C: the platform console API (docs/design/AUTH_PLATFORM_PLAN.md 3.3), security matrix rows
 * 17-34 (section 8.3) minus the Google parts (WP-B's routes).
 *
 * The database and Worker are shared with every other API test file, so destructive cases run on
 * accounts and tournaments created here; fixture accounts are only read (A2 is made platform
 * admin for one test and restored). Settings changed here are restored in `finally`.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Auction, Team } from '../../../src/types/database.types';
import type {
  AbuseReport,
  AuditEntry,
  AuditPage,
  DisableIpResult,
  PlatformOverview,
  PlatformSettings,
  PlatformSettingsResponse,
  PlatformTournamentRow,
  PlatformTournamentsPage,
  PlatformUserDetail,
  PlatformUserRow,
  PlatformUsersPage,
} from '../../../src/types/platform';
import type { MembersList, SessionPayload, TournamentBundle } from '../../../src/types/tenancy';
import { encodeCursor } from '../../platform/queries';
import { Client, addPlayer, anon, captain, createTournament, fixtures, googleSignIn, login, platformAdmin, recover, signUp, type User } from './harness';
import { lockedOutOrganiser, mintRecoveryToken } from './localD1';

type ErrorBody = { error: string; code: string; details?: Record<string, unknown> };
const rand = () => crypto.randomUUID().slice(0, 8);

let P: Client;

beforeAll(async () => {
  P = await platformAdmin();
});

// ---------------------------------------------------------------- helpers

async function latestAuditId(): Promise<number> {
  return (await P.get<AuditPage>('/api/platform/audit')).body.items[0]?.id ?? 0;
}

/** Runs `fn` and returns its result plus the audit rows written meanwhile (oldest first). */
async function audited<T>(fn: () => Promise<T>): Promise<{ result: T; rows: AuditEntry[] }> {
  const before = await latestAuditId();
  const result = await fn();
  const rows = (await P.get<AuditPage>('/api/platform/audit')).body.items.filter(r => r.id > before).reverse();
  return { result, rows };
}

const me = async (c: Client) => (await c.get<SessionPayload>('/api/auth/me')).body;
/** "Continue with Google" as this user (a new browser): the callback's Location, an `?error=` when refused. */
const tryGoogle = async (u: { sub: string; email: string }) => (await googleSignIn({ sub: u.sub, email: u.email, email_verified: true })).callback?.location ?? null;

/** A Google sign-up from `ip` (the user.signup audit row carries it: the abuse report). */
const signUpFrom = (ip: string, label: string): Promise<User> => signUp(label, { headers: { 'cf-connecting-ip': ip } });

/** A team with a captain; returns the captain's invite token too. */
async function teamWithCaptain(owner: Client, tournamentId: string) {
  const team = await owner.post<Team>('/api/teams', { tournament_id: tournamentId, name: `Team ${rand()}` });
  expect(team.status).toBe(201);
  const link = await owner.post<{ captain_user_id: string; url: string }>('/api/admin/captains', { team_id: team.body.id, display_name: `Captain ${rand()}` });
  expect(link.status).toBe(201);
  const token = link.body.url.split('#')[1] ?? '';
  return { team: team.body, captainUserId: link.body.captain_user_id, token, captain: await captain(token) };
}

async function getSettings(): Promise<PlatformSettings> {
  const r = await P.get<PlatformSettingsResponse>('/api/platform/settings');
  expect(r.status).toBe(200);
  return r.body.settings;
}

/** Patches settings for the duration of `fn`, then puts the previous values back. */
async function withSettings<T>(patch: Partial<PlatformSettings>, fn: () => Promise<T>): Promise<T> {
  const before = await getSettings();
  const restore = Object.fromEntries(Object.keys(patch).map(k => [k, before[k as keyof PlatformSettings]]));
  expect((await P.patch('/api/platform/settings', patch)).status).toBe(200);
  try {
    return await fn();
  } finally {
    expect((await P.patch('/api/platform/settings', restore)).status).toBe(200);
  }
}

const auction = async (c: Client, t: string) => (await c.get<Auction>(`/api/tournaments/${t}/auction`)).body;

// ---------------------------------------------------------------- access (row 17)

describe('access to /api/platform/* (row 17)', () => {
  const id = crypto.randomUUID();
  const routes: [string, string, unknown?][] = [
    ['GET', '/api/platform/overview'],
    ['GET', '/api/platform/users'],
    ['GET', `/api/platform/users/${id}`],
    ['DELETE', `/api/platform/users/${id}`, { confirm_email: 'x@y.z' }],
    ['POST', `/api/platform/users/${id}/disable`, {}],
    ['POST', `/api/platform/users/${id}/enable`, {}],
    ['POST', `/api/platform/users/${id}/sign-out`, {}],
    ['POST', `/api/platform/users/${id}/platform-admin`, { grant: true }],
    ['POST', `/api/platform/users/${id}/impersonate`, {}],
    ['GET', '/api/platform/tournaments'],
    ['DELETE', `/api/platform/tournaments/${id}`, { confirm_name: 'x' }],
    ['POST', `/api/platform/tournaments/${id}/disable`, {}],
    ['POST', `/api/platform/tournaments/${id}/enable`, {}],
    ['POST', `/api/platform/tournaments/${id}/visibility`, { is_public: false }],
    ['POST', `/api/platform/tournaments/${id}/transfer`, { user_id: id }],
    ['GET', '/api/platform/settings'],
    ['PATCH', '/api/platform/settings', { signup_mode: 'closed' }],
    ['GET', '/api/platform/audit'],
    ['GET', '/api/platform/abuse'],
    ['POST', '/api/platform/abuse/disable-ip', { ip: '198.51.100.1' }],
  ];

  it('signed out 401; organiser, co-admin, legacy session and captain 404; nothing is audited', async () => {
    const before = await latestAuditId();
    const legacy = new Client();
    legacy.cookie = `tf_session=${fixtures.legacyA2Token}`;
    const who: [string, Client, number][] = [
      ['anon', anon(), 401],
      ['A', await login(fixtures.A), 404],
      ['A2 (legacy)', legacy, 404],
      ['CA', await captain(fixtures.captainA.inviteToken), 404],
    ];
    for (const [label, c, want] of who) {
      for (const [method, path, body] of routes) {
        const r = await c.request<ErrorBody>(method, path, body);
        expect(r.status, `${label} ${method} ${path}`).toBe(want);
      }
    }
    expect(await latestAuditId()).toBe(before);
  });

  it('stop viewing as: 401 signed out, 400 when not viewing as anyone', async () => {
    expect((await anon().post('/api/platform/impersonation/stop')).status).toBe(401);
    const r = await (await login(fixtures.A)).post<ErrorBody>('/api/platform/impersonation/stop');
    expect(r.status).toBe(400);
  });

  it('P gets 404 for unknown users and tournaments', async () => {
    expect((await P.get(`/api/platform/users/${id}`)).status).toBe(404);
    expect((await P.post(`/api/platform/users/${id}/disable`)).status).toBe(404);
    expect((await P.post(`/api/platform/tournaments/${id}/disable`)).status).toBe(404);
  });
});

// ---------------------------------------------------------------- reads (row 18)

describe('reads (row 18)', () => {
  it('overview: totals, caps, mode, recent activity', async () => {
    const r = await P.get<PlatformOverview>('/api/platform/overview');
    expect(r.status).toBe(200);
    const o = r.body;
    expect(o.users).toBeGreaterThanOrEqual(6);
    expect(o.captains).toBeGreaterThanOrEqual(2);
    expect(o.organisers).toBe(o.users - o.captains);
    expect(o.tournaments).toBeGreaterThanOrEqual(2);
    expect(o.media_cap_bytes).toBe(8 * 1024 ** 3);
    expect(o.max_live_auctions).toBe((await getSettings()).max_live_auctions);
    expect(['open', 'invite', 'closed']).toContain(o.signup_mode);
    expect(o.google).toBe(true); // keys set and the setting on (the fixtures): the only organiser sign-in
    expect(o.recent.length).toBeLessThanOrEqual(10);
  });

  it('users: organisers and captains, filters, search, cursor pages', async () => {
    const all = await P.get<PlatformUsersPage>('/api/platform/users');
    expect(all.status).toBe(200);
    expect(all.body.items.length).toBeGreaterThan(0);
    const created = all.body.items.map(u => u.created_at);
    expect([...created].sort().reverse()).toEqual(created);

    const caps = (await P.get<PlatformUsersPage>('/api/platform/users?kind=captain')).body.items;
    expect(caps.length).toBeGreaterThanOrEqual(2);
    // Sign-in method instead of password flags: captains use their invite link, organisers Google.
    expect(caps.every(u => u.kind === 'captain' && u.email === null && u.methods.join() === 'invite_link')).toBe(true);
    const orgs = (await P.get<PlatformUsersPage>('/api/platform/users?kind=organiser')).body.items;
    expect(orgs.every(u => u.kind === 'organiser')).toBe(true);
    expect(orgs.every(u => u.methods.every(m => m === 'google'))).toBe(true);

    const a = (await P.get<PlatformUsersPage>(`/api/platform/users?q=${encodeURIComponent(fixtures.A.email.toUpperCase())}`)).body.items;
    expect(a).toHaveLength(1);
    expect(a[0]).toMatchObject<Partial<PlatformUserRow>>({
      id: fixtures.A.userId,
      email: fixtures.A.email,
      name: 'Owner A',
      kind: 'organiser',
      platform_role: 'user',
      status: 'active',
      methods: ['google'],
      owned_count: 1,
      co_admin_count: 0,
    });
    const p = (await P.get<PlatformUsersPage>(`/api/platform/users?q=${encodeURIComponent(fixtures.P.email)}`)).body.items[0];
    expect(p.platform_role).toBe('admin');

    // Keyset pages: starting after the 2nd row gives the rest, in order, without overlap.
    const items = all.body.items;
    if (items.length >= 3) {
      const after = (await P.get<PlatformUsersPage>(`/api/platform/users?cursor=${encodeCursor(items[1].created_at, items[1].id)}`)).body.items;
      expect(after.slice(0, items.length - 2).map(u => u.id)).toEqual(items.slice(2).map(u => u.id));
    }
    if (all.body.next_cursor) {
      const next = (await P.get<PlatformUsersPage>(`/api/platform/users?cursor=${all.body.next_cursor}`)).body.items;
      expect(next.some(u => items.some(i => i.id === u.id))).toBe(false);
    } else {
      expect(items.length).toBeLessThanOrEqual(50);
    }

    for (const bad of ['q=a', 'kind=admin', 'status=banned', 'cursor=@@']) {
      expect((await P.get(`/api/platform/users?${bad}`)).status, bad).toBe(400);
    }
  });

  it('user detail: memberships, sessions and activity; captains show their team', async () => {
    await login(fixtures.A); // at least one open organiser session
    const a = await P.get<PlatformUserDetail>(`/api/platform/users/${fixtures.A.userId}`);
    expect(a.status).toBe(200);
    expect(a.body.memberships).toContainEqual({ tournament_id: fixtures.TA.id, slug: fixtures.TA.slug, name: 'Alpha Cup', role: 'owner' });
    expect(a.body.captain).toBeNull();
    expect(a.body.sessions.some(s => s.kind === 'organiser')).toBe(true);
    expect(JSON.stringify(a.body.sessions)).not.toMatch(/token/i);
    expect(Array.isArray(a.body.activity)).toBe(true);

    const ca = await P.get<PlatformUserDetail>(`/api/platform/users/${fixtures.captainA.userId}`);
    expect(ca.body).toMatchObject({ kind: 'captain', email: null, memberships: [] });
    expect(ca.body.captain).toMatchObject({ tournament_id: fixtures.TA.id, slug: fixtures.TA.slug, team_id: fixtures.captainA.teamId });
  });

  it('tournaments: owner, counts, storage; filters and search', async () => {
    const r = await P.get<PlatformTournamentsPage>(`/api/platform/tournaments?q=${fixtures.TA.slug}`);
    expect(r.status).toBe(200);
    const ta = r.body.items.find(t => t.id === fixtures.TA.id)!;
    expect(ta).toMatchObject<Partial<PlatformTournamentRow>>({
      slug: fixtures.TA.slug,
      name: 'Alpha Cup',
      owner: { id: fixtures.A.userId, name: 'Owner A', email: fixtures.A.email },
      is_public: true,
      disabled: false,
    });
    expect(ta.teams).toBeGreaterThanOrEqual(2);
    expect(ta.players).toBeGreaterThanOrEqual(4);
    expect(ta.storage).toMatchObject({ backend: 'platform-r2', health: 'ok' });
    expect(ta.storage.bytes).toBe(ta.media_bytes);
    const byOwner = (await P.get<PlatformTournamentsPage>(`/api/platform/tournaments?q=${encodeURIComponent(fixtures.B.email)}`)).body.items;
    expect(byOwner.map(t => t.id)).toContain(fixtures.TB.id);
    const reg = (await P.get<PlatformTournamentsPage>('/api/platform/tournaments?status=registration')).body.items;
    expect(reg.every(t => t.status === 'registration')).toBe(true);
    expect((await P.get('/api/platform/tournaments?status=nope')).status).toBe(400);
  });

  it('abuse report shape', async () => {
    const r = await P.get<AbuseReport>('/api/platform/abuse');
    expect(r.status).toBe(200);
    expect(Object.keys(r.body).sort()).toEqual(['accounts_per_day', 'empty_tournaments', 'idle_accounts', 'signups_by_ip']);
    expect(r.body.accounts_per_day.length).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------- users (rows 19-24)

describe('disable, enable, sign out (rows 19-21)', () => {
  it('disable ends every session and blocks sign-in; enable lets them back in; one audit row each', async () => {
    const u = await signUp('disable');
    const second = await login(u);
    const { result, rows } = await audited(() => P.post(`/api/platform/users/${u.userId}/disable`, { reason: '  spam   bursts ' }));
    expect(result.status).toBe(200);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      action: 'user.disable',
      actor_user_id: fixtures.P.userId,
      actor_email: fixtures.P.email,
      target_type: 'user',
      target_id: u.userId,
      target_label: u.email,
      detail: { reason: 'spam bursts' },
    });
    expect((await me(u)).user).toBeNull();
    expect((await me(second)).user).toBeNull();
    expect(await tryGoogle(u)).toBe('/login?error=banned');
    const row = (await P.get<PlatformUserDetail>(`/api/platform/users/${u.userId}`)).body;
    expect(row).toMatchObject({ status: 'disabled', disabled_reason: 'spam bursts', sessions: [] });
    const listed = (await P.get<PlatformUsersPage>(`/api/platform/users?status=disabled&q=${encodeURIComponent(u.email)}`)).body.items;
    expect(listed.map(x => x.id)).toEqual([u.userId]);

    const en = await audited(() => P.post(`/api/platform/users/${u.userId}/enable`));
    expect(en.result.status).toBe(200);
    expect(en.rows.map(r => [r.action, r.target_id])).toEqual([['user.enable', u.userId]]);
    expect(await tryGoogle(u)).toBe('/dashboard');
    expect((await P.get<PlatformUserDetail>(`/api/platform/users/${u.userId}`)).body).toMatchObject({ status: 'active', disabled_reason: null });
  });

  it('a disabled captain: open session ends, invite link refused (row 20)', async () => {
    const owner = await signUp('capowner');
    const { tournament } = await createTournament(owner);
    const cap = await teamWithCaptain(owner, tournament.id);
    expect((await me(cap.captain)).user?.id).toBe(cap.captainUserId);
    const { rows } = await audited(() => P.post(`/api/platform/users/${cap.captainUserId}/disable`));
    expect(rows.map(r => [r.action, r.target_id])).toEqual([['user.disable', cap.captainUserId]]);
    expect((await me(cap.captain)).user).toBeNull();
    expect((await anon().post('/api/auth/invite', { token: cap.token })).status).toBe(401);
    expect((await P.post(`/api/platform/users/${cap.captainUserId}/enable`)).status).toBe(200);
    expect((await anon().post('/api/auth/invite', { token: cap.token })).status).toBe(200);
  });

  it('sign out everywhere ends every session of the user, nobody else', async () => {
    const u = await signUp('signout');
    const second = await login(u);
    const bystander = await signUp('bystander');
    const { result, rows } = await audited(() => P.post(`/api/platform/users/${u.userId}/sign-out`, {}));
    expect(result.status).toBe(200);
    expect(rows.map(r => [r.action, r.target_id])).toEqual([['user.sign_out', u.userId]]);
    expect((await me(u)).user).toBeNull();
    expect((await me(second)).user).toBeNull();
    expect((await me(bystander)).user?.id).toBe(bystander.userId);
    expect((await me(P)).user?.id).toBe(fixtures.P.userId);
    // They can sign in again.
    expect(await tryGoogle(u)).toBe('/dashboard');
  });
});

/** Every recovery token used here: none may ever appear in the audit log. */
const recoveryTokens: string[] = [];

describe('no password reset; the lockout recovery link instead (row 22)', () => {
  it('reset-password is gone (404 for the platform admin too), nothing written', async () => {
    const before = await latestAuditId();
    const u = await signUp('reset');
    const after = await latestAuditId();
    const r = await P.post<ErrorBody>(`/api/platform/users/${u.userId}/reset-password`);
    expect(r.status).toBe(404);
    expect(await latestAuditId()).toBe(after);
    expect(after).toBeGreaterThan(before);
    expect((await me(u)).user?.id).toBe(u.userId);
  });

  it('a locked-out organiser (no sign-in method): listed as such; a recovery link signs them in once, audited, and they connect Google', async () => {
    const locked = lockedOutOrganiser('lockedout');
    const row = (await P.get<PlatformUsersPage>(`/api/platform/users?q=${encodeURIComponent(locked.email)}`)).body.items[0];
    expect(row).toMatchObject({ id: locked.userId, methods: [] });
    const token = mintRecoveryToken(locked.email);
    recoveryTokens.push(token);
    const c = new Client();
    const { result, rows } = await audited(() => recover<SessionPayload & { redirect: string }>(token, { client: c }));
    expect(result.status).toBe(200);
    expect(result.body.redirect).toBe('/account');
    expect(rows.map(x => [x.action, x.target_id, x.actor_user_id])).toEqual([['user.recovery_login', locked.userId, locked.userId]]);
    // The mint itself was audited too (actor 'cli'), never with the token.
    const minted = (await P.get<AuditPage>(`/api/platform/audit?action=user.recovery_link&target=user:${locked.userId}`)).body.items;
    expect(minted).toHaveLength(1);
    expect(minted[0]).toMatchObject({ actor_email: 'cli', target_label: locked.email });
    // Now they connect Google and are no longer locked out.
    const id = { sub: `sub-recovered-${rand()}`, email: `recovered-${rand()}@gmail.example`, email_verified: true };
    expect((await googleSignIn(id, { client: c, intent: 'link' })).callback?.location).toBe('/account');
    expect((await P.get<PlatformUserDetail>(`/api/platform/users/${locked.userId}`)).body.methods).toEqual(['google']);
    expect(await tryGoogle(id)).toBe('/dashboard');
    // Single use.
    expect((await recover<ErrorBody>(token)).body.code).toBe('recovery_invalid');
  });
});

describe('platform admin role and self-lockout guards (row 23)', () => {
  it('grant and revoke take effect on the next request; one audit row each', async () => {
    const u = await signUp('padmin');
    expect((await u.get('/api/platform/overview')).status).toBe(404);
    const g = await audited(() => P.post(`/api/platform/users/${u.userId}/platform-admin`, { grant: true }));
    expect(g.result.status).toBe(200);
    expect(g.rows.map(r => [r.action, r.target_id])).toEqual([['user.platform_admin.grant', u.userId]]);
    expect((await u.get('/api/platform/overview')).status).toBe(200);
    expect((await me(u)).user?.is_platform_admin).toBe(true);

    // Another platform admin cannot be disabled, deleted or viewed as.
    for (const [method, path, body, code] of [
      ['POST', `/api/platform/users/${u.userId}/disable`, {}, 'platform_admin_target'],
      ['DELETE', `/api/platform/users/${u.userId}`, { confirm_email: u.email }, 'platform_admin_target'],
      ['POST', `/api/platform/users/${u.userId}/impersonate`, {}, 'platform_admin_target'],
    ] as const) {
      const r = await P.request<ErrorBody>(method, path, body);
      expect([r.status, r.body.code], path).toEqual([400, code]);
    }
    // Granting again changes nothing and writes nothing.
    const again = await audited(() => P.post(`/api/platform/users/${u.userId}/platform-admin`, { grant: true }));
    expect([again.result.status, again.rows.length]).toEqual([200, 0]);

    const r = await audited(() => P.post(`/api/platform/users/${u.userId}/platform-admin`, { grant: false }));
    expect(r.result.status).toBe(200);
    expect(r.rows.map(x => [x.action, x.target_id])).toEqual([['user.platform_admin.revoke', u.userId]]);
    expect((await u.get('/api/platform/overview')).status).toBe(404);
  });

  it('nobody disables, deletes or unmakes themselves (400, nothing written)', async () => {
    const before = await latestAuditId();
    const cases: [string, string, unknown, string][] = [
      ['POST', `/api/platform/users/${fixtures.P.userId}/disable`, {}, 'cannot_target_self'],
      ['DELETE', `/api/platform/users/${fixtures.P.userId}`, { confirm_email: fixtures.P.email }, 'cannot_target_self'],
      ['POST', `/api/platform/users/${fixtures.P.userId}/platform-admin`, { grant: false }, 'cannot_target_self'],
      ['POST', `/api/platform/users/${fixtures.P.userId}/impersonate`, {}, 'cannot_target_self'],
    ];
    for (const [method, path, body, code] of cases) {
      const r = await P.request<ErrorBody>(method, path, body);
      expect([r.status, r.body.code], `${method} ${path}`).toEqual([400, code]);
    }
    expect(await latestAuditId()).toBe(before);
    expect((await P.get('/api/platform/overview')).status).toBe(200);
  });

  it('the last platform admin stays: a second admin cannot remove the first once alone', async () => {
    // Q is made admin, removes nobody; P revokes Q. Q, no longer admin, cannot revoke P (404).
    const q = await signUp('second-admin');
    expect((await P.post(`/api/platform/users/${q.userId}/platform-admin`, { grant: true })).status).toBe(200);
    expect((await P.post(`/api/platform/users/${q.userId}/platform-admin`, { grant: false })).status).toBe(200);
    expect((await q.post(`/api/platform/users/${fixtures.P.userId}/platform-admin`, { grant: false })).status).toBe(404);
    // Search for P: newest-first pages need not reach the oldest account (other files sign up many).
    const admins = (await P.get<PlatformUsersPage>(`/api/platform/users?kind=organiser&q=${encodeURIComponent(fixtures.P.email)}`)).body.items.filter(x => x.platform_role === 'admin');
    expect(admins.map(x => x.id)).toContain(fixtures.P.userId);
  });

  it('captains cannot be made platform admin; bad body 400', async () => {
    const r = await P.post<ErrorBody>(`/api/platform/users/${fixtures.captainA.userId}/platform-admin`, { grant: true });
    expect([r.status, r.body.code]).toEqual([400, 'captain_account']);
    expect((await P.post(`/api/platform/users/${fixtures.A.userId}/platform-admin`, { grant: 'yes' })).status).toBe(400);
  });
});

describe('delete user (row 24)', () => {
  it('409 with the list while they own tournaments; after a transfer, typed email deletes them', async () => {
    const u = await signUp('deleteme');
    const { tournament } = await createTournament(u);
    const heir = await signUp('heir');

    const owns = await P.del<ErrorBody>(`/api/platform/users/${u.userId}`, { confirm_email: u.email });
    expect([owns.status, owns.body.code]).toEqual([409, 'owns_tournaments']);
    expect(owns.body.details).toEqual({ tournaments: [{ id: tournament.id, slug: tournament.slug, name: tournament.name }] });

    expect((await P.post(`/api/platform/tournaments/${tournament.id}/transfer`, { user_id: heir.userId })).status).toBe(200);

    const wrong = await P.del<ErrorBody>(`/api/platform/users/${u.userId}`, { confirm_email: 'someone@else.example' });
    expect([wrong.status, wrong.body.code]).toEqual([400, 'email_mismatch']);
    const { result, rows } = await audited(() => P.del(`/api/platform/users/${u.userId}`, { confirm_email: u.email.toUpperCase() }));
    expect(result.status).toBe(200);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ action: 'user.delete', target_id: u.userId, target_label: u.email });
    expect((await P.get(`/api/platform/users/${u.userId}`)).status).toBe(404);
    expect((await me(u)).user).toBeNull();
    // Their Google account no longer reaches anything: it would be a brand-new sign-up.
    const back = await googleSignIn({ sub: u.sub, email: u.email, email_verified: true });
    expect(back.callback?.location).toBe('/new');
    expect((await me(back.client)).user?.id).not.toBe(u.userId);
    // The co-admin row went with the account; the heir still owns the tournament.
    const members = (await P.get<MembersList>(`/api/tournaments/${tournament.id}/members`)).body.members;
    expect(members.map(m => [m.user_id, m.role])).toEqual([[heir.userId, 'owner']]);
    // The audit row outlives the account.
    expect((await P.get<AuditPage>(`/api/platform/audit?target=user:${u.userId}`)).body.items.length).toBeGreaterThanOrEqual(2);
  });

  it('a captain is confirmed with their name', async () => {
    const owner = await signUp('capdel');
    const { tournament } = await createTournament(owner);
    const cap = await teamWithCaptain(owner, tournament.id);
    const row = (await P.get<PlatformUserDetail>(`/api/platform/users/${cap.captainUserId}`)).body;
    expect((await P.del<ErrorBody>(`/api/platform/users/${cap.captainUserId}`, { confirm_email: 'x@y.z' })).body.code).toBe('email_mismatch');
    expect((await P.del(`/api/platform/users/${cap.captainUserId}`, { confirm_email: row.name })).status).toBe(200);
    expect((await me(cap.captain)).user).toBeNull();
  });
});

// ---------------------------------------------------------------- tournaments (rows 25-27)

describe('tournaments (rows 25-27)', () => {
  it('disable: public 404, owner and captain 403 tournament_disabled, P still reads; enable restores', async () => {
    const owner = await signUp('tdisable');
    const { tournament } = await createTournament(owner, { is_public: true });
    const T = tournament.id;
    const cap = await teamWithCaptain(owner, T);
    const read = (c: Client) => c.get<ErrorBody>(`/api/tournament?slug=${tournament.slug}`);

    const { result, rows } = await audited(() => P.post(`/api/platform/tournaments/${T}/disable`, { reason: 'Abuse report' }));
    expect(result.status).toBe(200);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ action: 'tournament.disable', target_type: 'tournament', target_id: T, detail: { reason: 'Abuse report' } });

    expect((await read(anon())).status).toBe(404);
    const o = await read(owner);
    expect([o.status, o.body.code]).toEqual([403, 'tournament_disabled']);
    const w = await owner.patch<ErrorBody>(`/api/tournaments/${T}`, { name: 'Renamed' });
    expect([w.status, w.body.code]).toEqual([403, 'tournament_disabled']);
    const bid = await cap.captain.post<ErrorBody>(`/api/tournaments/${T}/auction/bid`, { player_id: 'x', team_id: cap.team.id, amount: 50 });
    expect(bid.status).toBe(403);
    expect((await read(P)).status).toBe(200);
    const listed = (await P.get<PlatformTournamentsPage>(`/api/platform/tournaments?status=disabled&q=${tournament.slug}`)).body.items;
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({ id: T, disabled: true, disabled_reason: 'Abuse report' });

    const en = await audited(() => P.post(`/api/platform/tournaments/${T}/enable`));
    expect(en.rows.map(r => [r.action, r.target_id])).toEqual([['tournament.enable', T]]);
    expect((await read(anon())).status).toBe(200);
    expect((await owner.patch(`/api/tournaments/${T}`, { name: 'Renamed' })).status).toBe(200);
  });

  it('a live auction: disable needs force, delete is refused', async () => {
    const owner = await signUp('tlive');
    const { tournament } = await createTournament(owner);
    const T = tournament.id;
    await teamWithCaptain(owner, T);
    await addPlayer(owner, T);
    await withSettings({ max_live_auctions: 8 }, async () => {
      expect((await owner.post(`/api/tournaments/${T}/auction/status`, { status: 'active' })).status).toBe(200);
      try {
        const live = await P.post<ErrorBody>(`/api/platform/tournaments/${T}/disable`, {});
        expect([live.status, live.body.code]).toEqual([409, 'auction_live']);
        const del = await P.del<ErrorBody>(`/api/platform/tournaments/${T}`, { confirm_name: tournament.name });
        expect([del.status, del.body.code]).toEqual([409, 'auction_live']);
        const forced = await audited(() => P.post(`/api/platform/tournaments/${T}/disable`, { force: true }));
        expect(forced.result.status).toBe(200);
        expect(forced.rows).toHaveLength(1);
        expect(forced.rows[0].detail).toMatchObject({ forced_while_live: true });
        expect((await P.post(`/api/platform/tournaments/${T}/enable`)).status).toBe(200);
      } finally {
        expect((await owner.post(`/api/tournaments/${T}/auction/status`, { status: 'paused' })).status).toBe(200);
      }
    });
  });

  it('visibility hides from the public without disabling', async () => {
    const owner = await signUp('tvis');
    const { tournament } = await createTournament(owner, { is_public: true });
    const read = (c: Client) => c.get(`/api/tournament?slug=${tournament.slug}`);
    const { rows } = await audited(() => P.post(`/api/platform/tournaments/${tournament.id}/visibility`, { is_public: false }));
    expect(rows.map(r => [r.action, r.detail])).toEqual([['tournament.visibility', { is_public: false }]]);
    expect((await read(anon())).status).toBe(404);
    expect((await read(owner)).status).toBe(200);
    expect((await P.post(`/api/platform/tournaments/${tournament.id}/visibility`, { is_public: true })).status).toBe(200);
    expect((await read(anon())).status).toBe(200);
    expect((await P.post(`/api/platform/tournaments/${tournament.id}/visibility`, {})).status).toBe(400);
  });

  it('transfer to a non-member organiser: exactly one owner, old owner co-admin (row 26)', async () => {
    const owner = await signUp('tfrom');
    const { tournament } = await createTournament(owner);
    const T = tournament.id;
    const next = await signUp('tto');
    const { result, rows } = await audited(() => P.post(`/api/platform/tournaments/${T}/transfer`, { user_id: next.userId }));
    expect(result.status).toBe(200);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ action: 'tournament.transfer', target_id: T, detail: { from_user_id: owner.userId, to_user_id: next.userId } });
    const members = (await P.get<MembersList>(`/api/tournaments/${T}/members`)).body.members;
    expect(members.filter(m => m.role === 'owner').map(m => m.user_id)).toEqual([next.userId]);
    expect(members.find(m => m.user_id === owner.userId)?.role).toBe('admin');
    expect((await next.get<TournamentBundle>(`/api/tournament?slug=${tournament.slug}`)).body.viewer.role).toBe('owner');

    const cap = await teamWithCaptain(next, T);
    const disabled = await signUp('tdisabled');
    expect((await P.post(`/api/platform/users/${disabled.userId}/disable`)).status).toBe(200);
    const before = await latestAuditId();
    for (const [userId, code] of [
      [cap.captainUserId, 'captain_account'],
      [disabled.userId, 'target_disabled'],
      [crypto.randomUUID(), 'bad_request'],
      [next.userId, 'bad_request'],
    ] as const) {
      const r = await P.post<ErrorBody>(`/api/platform/tournaments/${T}/transfer`, { user_id: userId });
      expect([r.status, r.body.code], userId).toEqual([400, code]);
    }
    expect(await latestAuditId()).toBe(before);
  });

  it('delete with the typed name; captains and their sessions go too (row 27)', async () => {
    const owner = await signUp('tdelete');
    const { tournament } = await createTournament(owner);
    const T = tournament.id;
    const cap = await teamWithCaptain(owner, T);
    const wrong = await P.del<ErrorBody>(`/api/platform/tournaments/${T}`, { confirm_name: `${tournament.name}!` });
    expect([wrong.status, wrong.body.code]).toEqual([400, 'name_mismatch']);
    const { result, rows } = await audited(() => P.del(`/api/platform/tournaments/${T}`, { confirm_name: ` ${tournament.name} ` }));
    expect(result.status).toBe(200);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ action: 'tournament.delete', target_id: T, target_label: `${tournament.name} (${tournament.slug})` });
    expect((await P.get(`/api/tournament?slug=${tournament.slug}`)).status).toBe(404);
    expect((await me(cap.captain)).user).toBeNull();
    expect((await P.get(`/api/platform/users/${cap.captainUserId}`)).status).toBe(404);
    expect((await P.del(`/api/platform/tournaments/${T}`, { confirm_name: tournament.name })).status).toBe(404);
  });
});

// ---------------------------------------------------------------- settings (rows 28-29)

describe('settings (rows 28-29)', () => {
  it('GET: settings, the mode in force and Google availability', async () => {
    const r = await P.get<PlatformSettingsResponse>('/api/platform/settings');
    expect(r.status).toBe(200);
    expect(Object.keys(r.body.settings).sort()).toEqual(['google_signin', 'max_live_auctions', 'signup_mode', 'signups_global_day', 'tournaments_per_account']);
    expect(r.body.signup_mode_var).toBe('open');
    expect(r.body.google_configured).toBe(true); // the test Worker runs with fake Google keys
  });

  it('sign-up closed: a new Google user is refused (signup_disabled); one audit row with the change', async () => {
    const before = await getSettings();
    const { result, rows } = await audited(() => P.patch<PlatformSettingsResponse>('/api/platform/settings', { signup_mode: 'closed' }));
    try {
      expect(result.status).toBe(200);
      expect(result.body.settings.signup_mode).toBe('closed');
      expect(result.body.effective_signup_mode).toBe('closed');
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        action: 'setting.update',
        target_type: 'setting',
        target_id: 'signup_mode',
        detail: { changes: { signup_mode: { from: before.signup_mode, to: 'closed' } } },
      });
      expect(await tryGoogle({ sub: `sub-closed-${rand()}`, email: `closed-${rand()}@gmail.example` })).toBe('/login?error=signup_disabled');
    } finally {
      expect((await P.patch('/api/platform/settings', { signup_mode: before.signup_mode })).status).toBe(200);
    }
    expect(await tryGoogle({ sub: `sub-open-${rand()}`, email: `open-${rand()}@gmail.example` })).toBe(before.signup_mode === 'open' ? '/new' : '/login?error=signup_disabled');
  });

  it('unknown keys and out-of-range values: 400, nothing written', async () => {
    const before = await latestAuditId();
    for (const body of [{ colour: 'red' }, { tournaments_per_account: 0 }, { max_live_auctions: 9 }, { signups_global_day: 5000 }, { google_signin: 'maybe' }, {}]) {
      expect((await P.patch('/api/platform/settings', body)).status, JSON.stringify(body)).toBe(400);
    }
    expect(await latestAuditId()).toBe(before);
  });

  it('tournaments_per_account is the limit on create', async () => {
    const u = await signUp('quota');
    await createTournament(u);
    await withSettings({ tournaments_per_account: 1 }, async () => {
      const r = await u.post<ErrorBody>('/api/tournaments', { name: `Quota ${rand()}`, slug: `quota-${rand()}` });
      expect([r.status, r.body.code, r.body.details]).toEqual([403, 'quota_tournaments', { limit: 1 }]);
    });
    await createTournament(u);
  });

  it('max_live_auctions is the live-auction cap', async () => {
    const a = await signUp('cap-a');
    const b = await signUp('cap-b');
    const TA = (await createTournament(a)).tournament.id;
    const TB = (await createTournament(b)).tournament.id;
    await withSettings({ max_live_auctions: 8 }, async () => {
      expect((await a.post(`/api/tournaments/${TA}/auction/status`, { status: 'active' })).status).toBe(200);
    });
    try {
      await withSettings({ max_live_auctions: 1 }, async () => {
        const r = await b.post<ErrorBody>(`/api/tournaments/${TB}/auction/status`, { status: 'active' });
        expect([r.status, r.body.code, r.body.details]).toEqual([409, 'platform_busy', { max_live_auctions: 1 }]);
        // A live auction never counts against itself.
        expect((await a.post(`/api/tournaments/${TA}/auction/status`, { status: 'active' })).status).toBe(200);
        expect((await P.get<PlatformOverview>('/api/platform/overview')).body.max_live_auctions).toBe(1);
      });
    } finally {
      expect((await a.post(`/api/tournaments/${TA}/auction/status`, { status: 'paused' })).status).toBe(200);
    }
    expect((await auction(b, TB)).status).toBe('pending');
  });
});

// ---------------------------------------------------------------- impersonation (rows 30-32)

describe('view as (rows 30-32)', () => {
  it('read-only, 30 minutes, platform surface hidden; stop restores P; two audit rows', async () => {
    const target = await signUp('viewed');
    const { tournament } = await createTournament(target);
    const P2 = await platformAdmin();
    const start = await audited(() => P2.post(`/api/platform/users/${target.userId}/impersonate`));
    expect(start.result.status).toBe(200);
    expect(start.rows).toHaveLength(1);
    expect(start.rows[0]).toMatchObject({ action: 'impersonation.start', actor_user_id: fixtures.P.userId, target_id: target.userId });

    const as = await me(P2);
    expect(as.user?.id).toBe(target.userId);
    expect(as.user?.is_platform_admin).toBe(false);
    expect(as.impersonation?.by_email).toBe(fixtures.P.email);
    const left = Date.parse(as.impersonation!.expires_at) - Date.now();
    expect(left).toBeGreaterThan(25 * 60_000);
    expect(left).toBeLessThanOrEqual(30 * 60_000 + 5_000);

    expect((await P2.get(`/api/tournament?slug=${tournament.slug}`)).status).toBe(200);
    for (const [method, path, body] of [
      ['PATCH', `/api/tournaments/${tournament.id}`, { name: 'Hijacked' }],
      ['POST', '/api/tournaments', { name: 'New', slug: `new-${rand()}` }],
      ['POST', '/api/auth/logout', {}],
      ['POST', `/api/platform/users/${fixtures.A.userId}/disable`, {}],
    ] as const) {
      const r = await P2.request<ErrorBody>(method, path, body);
      expect([r.status, r.body.code], `${method} ${path}`).toEqual([403, 'impersonation_read_only']);
    }
    expect((await P2.get('/api/platform/users')).status).toBe(404);

    const stop = await audited(() => P2.post('/api/platform/impersonation/stop'));
    expect(stop.result.status).toBe(200);
    expect(stop.rows).toHaveLength(1);
    expect(stop.rows[0]).toMatchObject({
      action: 'impersonation.stop',
      actor_user_id: fixtures.P.userId,
      actor_email: fixtures.P.email,
      target_type: 'user',
      target_id: target.userId,
    });
    const back = await me(P2);
    expect(back.user?.id).toBe(fixtures.P.userId);
    expect(back.impersonation).toBeNull();
    expect((await P2.get('/api/platform/overview')).status).toBe(200);
    expect((await P2.post('/api/platform/impersonation/stop')).status).toBe(400);
    // The target was never touched.
    expect((await P.get<TournamentBundle>(`/api/tournament?slug=${tournament.slug}`)).body.tournament.name).toBe(tournament.name);
    expect((await me(target)).user?.id).toBe(target.userId);
  });

  it('refused for platform admins, captains, disabled accounts; 400 sign_in_again on an old session', async () => {
    const before = await latestAuditId();
    const admin = await signUp('admin-target');
    expect((await P.post(`/api/platform/users/${admin.userId}/platform-admin`, { grant: true })).status).toBe(200);
    const off = await signUp('off-target');
    expect((await P.post(`/api/platform/users/${off.userId}/disable`)).status).toBe(200);
    for (const [userId, code] of [
      [admin.userId, 'platform_admin_target'],
      [fixtures.captainA.userId, 'captain_account'],
      [off.userId, 'target_disabled'],
    ] as const) {
      const r = await P.post<ErrorBody>(`/api/platform/users/${userId}/impersonate`);
      expect([r.status, r.body.code], code).toEqual([400, code]);
    }
    expect((await P.post(`/api/platform/users/${admin.userId}/platform-admin`, { grant: false })).status).toBe(200);
    // Only the grant, disable and revoke above were written.
    const written = (await P.get<AuditPage>('/api/platform/audit')).body.items.filter(r => r.id > before).map(r => r.action);
    expect(written.filter(a => a.startsWith('impersonation'))).toEqual([]);

    // A platform admin still on a pre-phase-2 tf_session must sign in again first.
    const legacy = new Client();
    legacy.cookie = `tf_session=${fixtures.legacyA2Token}`;
    expect((await P.post(`/api/platform/users/${fixtures.A2.userId}/platform-admin`, { grant: true })).status).toBe(200);
    try {
      const target = await signUp('legacy-target');
      const r = await legacy.post<ErrorBody>(`/api/platform/users/${target.userId}/impersonate`);
      expect([r.status, r.body.code]).toEqual([400, 'sign_in_again']);
    } finally {
      expect((await P.post(`/api/platform/users/${fixtures.A2.userId}/platform-admin`, { grant: false })).status).toBe(200);
    }
    expect((await legacy.get('/api/platform/overview')).status).toBe(404);
    expect((await me(legacy)).user?.id).toBe(fixtures.A2.userId);
  });
});

// ---------------------------------------------------------------- abuse (row 33)

describe('disable by IP (row 33)', () => {
  it('disables the sign-ups from that IP, skips platform admins, reports both', async () => {
    const ip = `198.51.100.${10 + Math.floor(Math.random() * 200)}`;
    const s1 = await signUpFrom(ip, 'spam1');
    const s2 = await signUpFrom(ip, 'spam2');
    const adm = await signUpFrom(ip, 'spamadmin');
    const elsewhere = await signUpFrom('203.0.113.77', 'fine');
    expect((await P.post(`/api/platform/users/${adm.userId}/platform-admin`, { grant: true })).status).toBe(200);
    try {
      const report = (await P.get<AbuseReport>('/api/platform/abuse')).body;
      expect(report.signups_by_ip.find(r => r.ip === ip)?.count).toBe(3);

      const { result, rows } = await audited(() => P.post<DisableIpResult>('/api/platform/abuse/disable-ip', { ip }));
      expect(result.status).toBe(200);
      expect(result.body.disabled.map(u => u.id).sort()).toEqual([s1.userId, s2.userId].sort());
      expect(result.body.skipped).toEqual([{ id: adm.userId, email: adm.email }]);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ action: 'abuse.disable_ip', target_label: ip, detail: { ip, count: 2 } });

      for (const u of [s1, s2]) {
        expect((await me(u)).user, u.email).toBeNull();
        expect(await tryGoogle(u)).toBe('/login?error=banned');
      }
      expect((await me(adm)).user?.id).toBe(adm.userId);
      expect((await me(elsewhere)).user?.id).toBe(elsewhere.userId);
      expect((await me(P)).user?.id).toBe(fixtures.P.userId);

      // Nothing left to disable: no write.
      const again = await audited(() => P.post<DisableIpResult>('/api/platform/abuse/disable-ip', { ip }));
      expect(again.result.body.disabled.map(u => u.id).sort()).toEqual([s1.userId, s2.userId].sort());
      expect((await P.post('/api/platform/abuse/disable-ip', { ip: 'not an ip' })).status).toBe(400);
    } finally {
      expect((await P.post(`/api/platform/users/${adm.userId}/platform-admin`, { grant: false })).status).toBe(200);
    }
  });
});

// ---------------------------------------------------------------- audit log (row 34)

describe('audit log (row 34)', () => {
  it('newest first, 100 per page, filters, cursor', async () => {
    const page = await P.get<AuditPage>('/api/platform/audit');
    expect(page.status).toBe(200);
    const ids = page.body.items.map(r => r.id);
    expect([...ids].sort((x, y) => y - x)).toEqual(ids);
    expect(ids.length).toBeLessThanOrEqual(100);
    if (page.body.next_cursor) {
      const next = (await P.get<AuditPage>(`/api/platform/audit?cursor=${page.body.next_cursor}`)).body.items;
      expect(next[0].id).toBeLessThan(ids[ids.length - 1]);
    }
    const disables = (await P.get<AuditPage>('/api/platform/audit?action=user.disable')).body.items;
    expect(disables.length).toBeGreaterThan(0);
    expect(disables.every(r => r.action === 'user.disable')).toBe(true);
    const group = (await P.get<AuditPage>('/api/platform/audit?action=tournament')).body.items;
    expect(group.length).toBeGreaterThan(0);
    expect(group.every(r => r.action.startsWith('tournament.'))).toBe(true);
    const mine = (await P.get<AuditPage>(`/api/platform/audit?actor=${fixtures.P.userId}&target=user`)).body.items;
    expect(mine.every(r => r.actor_user_id === fixtures.P.userId && r.target_type === 'user')).toBe(true);
    for (const bad of ['action=user.hack', 'target=planet:x', 'cursor=abc']) {
      expect((await P.get(`/api/platform/audit?${bad}`)).status, bad).toBe(400);
    }
  });
});

afterAll(async () => {
  // Whole-table dump: no row holds a password, temporary password, token or secret.
  const all: AuditEntry[] = [];
  let cursor: string | null = null;
  for (let i = 0; i < 100; i++) {
    const page: AuditPage = (await P.get<AuditPage>(`/api/platform/audit${cursor ? `?cursor=${cursor}` : ''}`)).body;
    all.push(...page.items);
    cursor = page.next_cursor;
    if (!cursor) break;
  }
  const dump = JSON.stringify(all);
  expect(all.length).toBeGreaterThan(20);
  for (const secret of recoveryTokens) expect(dump).not.toContain(secret);
  for (const row of all) expect(JSON.stringify(row.detail ?? {})).not.toMatch(/"[^"]*(pass|token|secret|hash)[^"]*":/i);
  // Every row written by a platform admin through the console names its actor.
  expect(all.filter(r => r.action !== 'user.signup' && r.action !== 'user.google_linked').every(r => r.actor_user_id || r.actor_email)).toBe(true);
});
