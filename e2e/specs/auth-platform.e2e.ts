/**
 * Google-only sign-in and the platform console in the browser (docs/design/AUTH_PLATFORM.md),
 * against `wrangler dev` with local D1, the fake Google and the fake S3 (lib/fakes.ts). Nothing
 * real is called.
 *
 *   1. Google is the only organiser sign-in: sign-up (-> /new) and sign-in, no password form,
 *      /account (the Google account, switching it, no disconnect), refusals (unverified email,
 *      captain, disabled), and the break-glass recovery link (minted with the operator script).
 *   2. Platform console as the platform admin (the migrated admin@tourney.app, signing in with its
 *      linked Google account): overview, users (sign-in method, disable, enable, no password
 *      reset), view as, settings (sign-up modes; Google off = "Sign-in is temporarily
 *      unavailable"), tournaments, audit log.
 *   3. Bring-your-own storage as the owner: connect (a failing step, then fixed), uploads land in
 *      the bucket and are served, copying, fail closed + capped fallback, disconnect + copy back,
 *      a co-admin's read-only view, other tournaments unaffected.
 *
 * Runs first (file order). Every platform setting it changes is restored in `after`, so the
 * phase 1 specs that follow see the platform as the seed left it.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import type { PlatformOverview, PlatformSettingsResponse, AuditPage } from '../../src/types/platform.ts';
import type { StorageView } from '../../src/types/storage.ts';
import { googleContinue, me, noisePng, signIn } from '../lib/auth.ts';
import { type Browser, type Context, ErrorLog, type Page, launch, pageFetch, waitFor } from '../lib/browser.ts';
import { query } from '../lib/db.ts';
import { ROOT, e2eContext } from '../lib/env.ts';
import { S3_FAKE, bucketObjects, restoreBucketKey, revokeBucketKey } from '../lib/fakes.ts';
import { createWithWizard, signUp, type Organiser } from '../lib/flows.ts';

const ctx = e2eContext();
const WEB = ctx.web;
const GOOGLE = ctx.google;
const S3 = ctx.s3.base;
const PERSIST = process.env.E2E_PERSIST ?? '';
const run = crypto.randomUUID().slice(0, 6);
const startedAt = new Date(Date.now() - 1000).toISOString();
const errors = new ErrorLog();
const timings: Record<string, number> = {};
async function timed<T>(label: string, fn: () => Promise<T>): Promise<T> {
  const t = Date.now();
  try {
    return await fn();
  } finally {
    timings[label] = Date.now() - t;
  }
}

let browser: Browser;
const contexts: Context[] = [];
async function newPage(tag: string): Promise<Page> {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  contexts.push(context);
  const page = errors.watch(await context.newPage(), tag);
  await page.goto(`${WEB}/`);
  return page;
}

type Person = Organiser & { id: string; page: Page };
const A = { name: 'Alpha Owner', email: `alpha-${run}@e2e.example`, sub: `g-alpha-${run}` } as Person;
const B = { name: 'Bravo Organiser', email: `bravo-${run}@e2e.example`, sub: `g-bravo-${run}` } as Person;
const G = { sub: `g-new-${run}`, email: `gina-${run}@gmail.example`, name: 'Gina Google', id: '' };
/** A's second Google account (another address): "Use a different Google account". */
const A_GOOGLE = { sub: `g-alpha-2-${run}`, email: `alpha.personal-${run}@gmail.example`, email_verified: true, name: 'Alpha Owner' };
const TA = { name: `Auth Alpha Cup ${run}`, slug: `auth-alpha-${run}`, id: '' };
const TB = { name: `Auth Bravo Cup ${run}`, slug: `auth-bravo-${run}`, id: '' };
const claims = (p: { sub: string; email: string; name?: string }) => ({ sub: p.sub, email: p.email, email_verified: true, name: p.name ?? p.email });

let P: Page; // the platform admin
let original: PlatformSettingsResponse['settings'];

async function api<T = Record<string, unknown>>(page: Page, method: string, path: string, body?: unknown, expect?: number): Promise<{ status: number; body: T }> {
  const r = await pageFetch<T>(page, method, path, body);
  if (expect !== undefined) assert.equal(r.status, expect, `${method} ${path}: ${JSON.stringify(r.body)}`);
  return r;
}

async function tournamentId(page: Page, slug: string): Promise<string> {
  const list = (await api<{ tournament_id: string; slug: string; role: string }[]>(page, 'GET', '/api/tournaments', undefined, 200)).body;
  const t = list.find(x => x.slug === slug);
  assert.ok(t, `${slug} in the caller's tournaments`);
  return t.tournament_id;
}

/**
 * Elements of `testId` that are visible: the console renders a desktop table and phone cards with
 * the same test id, one of them `display: none`. The `:visible` selector, not `.filter({ visible })`:
 * that option only exists from playwright-core 1.51, and older versions (the loader takes whichever
 * playwright-core resolves first, see lib/browser.ts) ignore it silently and count the hidden copy.
 */
const visible = (page: Page, testId: string) => page.locator(`[data-testid="${testId}"]:visible`);

/** The operator path: `node scripts/cf-platform.ts recovery-link <email>`, its SQL run on this D1. Returns the link. */
function recoveryLink(email: string): string {
  const r = spawnSync(process.execPath, [join(ROOT, 'scripts/cf-platform.ts'), 'recovery-link', email, WEB], { cwd: ROOT, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  query(PERSIST, r.stdout);
  const url = /(http\S+\/recover#[A-Za-z0-9_-]{43})/.exec(r.stderr)?.[1];
  assert.ok(url, r.stderr);
  return url;
}

/** An organiser account with no sign-in method (before 0008 it had only a password). */
function lockedOut(label: string): { id: string; email: string } {
  const id = crypto.randomUUID();
  const email = `${label}-${run}@e2e.example`;
  const at = new Date().toISOString();
  query(
    PERSIST,
    `INSERT INTO auth_users (id, email, password_hash, name, created_at, updated_at) VALUES ('${id}', '${email}', '!no-password', '${label}', '${at}', '${at}');
     INSERT INTO profiles (id, display_name, email, role, created_at, updated_at) VALUES ('${id}', '${label}', '${email}', 'admin', '${at}', '${at}');`,
  );
  return { id, email };
}

before(async () => {
  browser = await launch();
  P = await newPage('P');
  // admin@tourney.app signs in with its linked Google account (another address, as in production).
  await signIn(P, WEB, GOOGLE, ctx.prod.admin.google);
  original = (await api<PlatformSettingsResponse>(P, 'GET', '/api/platform/settings', undefined, 200)).body.settings;
  assert.equal(original.google_signin, 'on', 'the seed switches Google on, as in production');
  await api(P, 'PATCH', '/api/platform/settings', { signup_mode: 'open' }, 200);
});

after(async () => {
  // Leave the platform as the seed had it, whatever failed above (P may be viewing as someone).
  try {
    if (P) {
      if ((await me(P)).impersonation) await api(P, 'POST', '/api/platform/impersonation/stop');
      await api(P, 'PATCH', '/api/platform/settings', { google_signin: original.google_signin, signup_mode: original.signup_mode });
    }
  } catch (e) {
    console.log(`could not restore the platform settings: ${String(e)}`);
  }
  await restoreBucketKey(S3).catch(() => undefined);
  for (const c of contexts) await c.close().catch(() => undefined);
  await browser?.close();
  console.log(`timings (ms): ${JSON.stringify(timings)}`);
});

// ====================================================================== 1. Google-only sign-in

describe('auth: Google is the only organiser sign-in', () => {
  it('the sign-in and sign-up pages offer only "Continue with Google"', async () => {
    const x = await newPage('pages');
    for (const path of ['/login', '/signup']) {
      await x.goto(`${WEB}${path}`);
      await x.getByTestId('google-button').waitFor();
      assert.equal(await x.locator('input[type="password"]').count(), 0, `no password field on ${path}`);
      assert.equal(await x.locator('input[type="email"]').count(), 0, `no email field on ${path}`);
      assert.match(await x.getByTestId('login-google-note').innerText(), /Tourney uses Google to sign in/);
    }
    assert.equal(await x.getByTestId('signup-page').count(), 1, '/signup is the same page with a sign-up heading');
  });

  it('Google sign-up, then create a tournament', async () => {
    A.page = await newPage('A');
    await timed('A: Google sign-up', () => signUp(A.page, WEB, GOOGLE, A));
    await timed('A: wizard', () => createWithWizard(A.page, WEB, { name: TA.name, slug: TA.slug }));
    const m = await me(A.page);
    A.id = m.user!.id;
    assert.deepEqual([m.user!.google_linked, m.user!.google?.email], [true, A.email]);
    TA.id = await tournamentId(A.page, TA.slug);
  });

  it('Google sign-in for a new user from /login creates the account and lands on /new; /account shows the Google account', async () => {
    const page = await newPage('G');
    const dest = await timed('G: Google sign-up', () => googleContinue(page, WEB, GOOGLE, claims(G), { from: '/login' }));
    assert.equal(dest, '/new');
    await page.getByTestId('wizard-name').waitFor();
    const m = await me(page);
    assert.equal(m.user!.email, G.email);
    assert.deepEqual([m.user!.google_linked, m.user!.email_verified], [true, true]);
    G.id = m.user!.id;
    await page.goto(`${WEB}/account`);
    await waitFor('Google account shown', async () => (await page.getByTestId('account-google-status').innerText()).includes(G.email));
    assert.equal(await page.getByTestId('account-google-disconnect').count(), 0, 'no "disconnect Google": it is the only method');
    assert.equal(await page.locator('input[type="password"]').count(), 0, 'no password section');
    assert.match(await page.getByTestId('account-google-connect').innerText(), /Use a different Google account/);
    await page.getByTestId('account-signout').waitFor();
  });

  it('Google sign-in for an existing user lands in the same account; no token or password at rest', async () => {
    const page = await newPage('G2');
    const dest = await timed('G: Google sign-in', () => googleContinue(page, WEB, GOOGLE, claims(G), { from: '/login' }));
    assert.equal(dest, '/dashboard');
    assert.equal((await me(page)).user!.id, G.id);
    const [row] = query<{ tokens: number; hash: string; methods: string }>(
      PERSIST,
      `SELECT (SELECT COUNT(*) FROM auth_accounts WHERE user_id = '${G.id}' AND (access_token IS NOT NULL OR refresh_token IS NOT NULL OR id_token IS NOT NULL)) AS tokens,
              (SELECT password_hash FROM auth_users WHERE id = '${G.id}') AS hash,
              (SELECT group_concat(provider_id) FROM auth_accounts WHERE user_id = '${G.id}') AS methods`,
    );
    assert.deepEqual(row, { tokens: 0, hash: '!no-password', methods: 'google' });
  });

  it('"Use a different Google account" on /account replaces it; the new one signs in to the same account', async () => {
    const page = A.page;
    await page.goto(`${WEB}/account`);
    await waitFor('A\'s Google shown', async () => (await page.getByTestId('account-google-status').innerText()).includes(A.email));
    const back = await timed('A: switch Google', () => googleContinue(page, WEB, GOOGLE, A_GOOGLE, { testId: 'account-google-connect' }));
    assert.equal(back, '/account');
    await waitFor('the new Google account shown', async () => (await page.getByTestId('account-google-status').innerText()).includes(A_GOOGLE.email));
    assert.equal((await me(page)).user!.google?.email, A_GOOGLE.email);

    // Sign out, then Google with the new account lands in A's account.
    await page.getByTestId('account-signout').click();
    await page.waitForURL((u: URL) => u.pathname !== '/account');
    assert.equal((await me(page)).user, null);
    const dest = await googleContinue(page, WEB, GOOGLE, A_GOOGLE, { from: '/login' });
    assert.ok(['/dashboard', '/account'].includes(dest), `back where they were, or the dashboard: ${dest}`);
    assert.equal((await me(page)).user!.id, A.id);
  });

  it('refused: an existing unverified email, a captain, a disabled account', async () => {
    // An organiser whose address nobody verified (before 0008 it had only a password) is never
    // linked implicitly: the page points to the recovery link.
    const locked = lockedOut('unverified');
    const x = await newPage('X');
    const dest = await googleContinue(x, WEB, GOOGLE, { sub: `g-conflict-${run}`, email: locked.email, email_verified: true, name: 'Not Them' }, { from: '/login' });
    assert.equal(dest, '/login?error=account_not_linked');
    const err = x.getByTestId('google-error');
    assert.equal(await err.getAttribute('data-code'), 'account_not_linked');
    assert.match(await err.innerText(), /recovery link/);
    await waitFor('?error= removed from the URL', () => !x.url().includes('error='));
    assert.equal((await me(x)).user, null);

    // A captain (invite link) can never start a Google link and never gets an organiser session.
    const team = (await api<{ id: string }>(A.page, 'POST', '/api/teams', { tournament_id: TA.id, name: `Auth Lions ${run}` }, 201)).body;
    const link = (await api<{ captain_user_id: string; url: string }>(A.page, 'POST', '/api/admin/captains', { team_id: team.id, display_name: 'Cappy Captain' }, 201)).body;
    const cap = await newPage('captain');
    await cap.goto(link.url);
    await cap.waitForURL(/\/captain\//, { timeout: 20_000 });
    const linkTry = await api<{ code: string }>(cap, 'POST', '/api/auth/google/start', { intent: 'link' });
    assert.ok([401, 403].includes(linkTry.status), `captain link: ${linkTry.status} ${JSON.stringify(linkTry.body)}`);
    assert.deepEqual(query(PERSIST, `SELECT COUNT(*) AS n FROM auth_sessions WHERE user_id = '${link.captain_user_id}'`), [{ n: 0 }]);

    // A disabled account: its open session dies and Google answers "banned".
    const g = await newPage('G3');
    await googleContinue(g, WEB, GOOGLE, claims(G), { from: '/login' });
    assert.equal((await me(g)).user!.id, G.id);
    await api(P, 'POST', `/api/platform/users/${G.id}/disable`, { reason: 'e2e banned check' }, 200);
    assert.equal((await me(g)).user, null, 'the open session ended');
    const banned = await googleContinue(g, WEB, GOOGLE, claims(G), { from: '/login' });
    assert.equal(banned, '/login?error=banned');
    assert.equal(await g.getByTestId('google-error').getAttribute('data-code'), 'banned');
    await api(P, 'POST', `/api/platform/users/${G.id}/enable`, {}, 200);
  });

  it('lockout recovery: the operator mints a link, it signs the organiser in once on /account, they connect Google', async () => {
    const locked = lockedOut('recovered');
    const url = recoveryLink(locked.email);
    const page = await newPage('recover');
    await timed('recovery link', async () => {
      await page.goto(url);
      await page.waitForURL(/\/account$/, { timeout: 20_000 });
    });
    assert.ok(!page.url().includes('#'), 'the token left the address bar');
    await waitFor('no Google yet', async () => /No Google account is connected/.test(await page.getByTestId('account-google-status').innerText()));
    const m = await me(page);
    assert.deepEqual([m.user!.id, m.user!.google_linked], [locked.id, false]);
    const mine = { sub: `g-recovered-${run}`, email: `recovered-${run}@gmail.example`, email_verified: true, name: 'Recovered' };
    assert.equal(await googleContinue(page, WEB, GOOGLE, mine, { testId: 'account-google-connect' }), '/account');
    await waitFor('Google connected', async () => (await page.getByTestId('account-google-status').innerText()).includes(mine.email));
    const g = await newPage('recovered-google');
    assert.equal(await signIn(g, WEB, GOOGLE, mine), '/dashboard');
    assert.equal((await me(g)).user!.id, locked.id);
    // Single use: the same link again shows the error page, no session.
    const again = await newPage('recover-again');
    await again.goto(url);
    await again.getByTestId('recover-error').waitFor();
    assert.match(await again.getByTestId('recover-error').innerText(), /not valid or was already used/);
    assert.equal((await me(again)).user, null);
    assert.deepEqual(query(PERSIST, `SELECT COUNT(*) AS n FROM platform_audit WHERE action = 'user.recovery_login' AND target_id = '${locked.id}'`), [{ n: 1 }]);
  });
});

// ====================================================================== 2. platform console

describe('platform console', () => {
  before(async () => {
    B.page = await newPage('B');
    await signUp(B.page, WEB, GOOGLE, B);
    B.id = (await me(B.page)).user!.id;
    TB.id = (await api<{ tournament: { id: string } }>(B.page, 'POST', '/api/tournaments', { name: TB.name, slug: TB.slug }, 201)).body.tournament.id;
  });

  it('overview: the figures match the platform', async () => {
    await P.goto(`${WEB}/platform`);
    await P.getByTestId('platform-overview').waitFor();
    const o = (await api<PlatformOverview>(P, 'GET', '/api/platform/overview', undefined, 200)).body;
    const n = (v: number) => v.toLocaleString('en-GB');
    for (const [id, v] of [
      ['overview-users', o.users],
      ['overview-organisers', o.organisers],
      ['overview-tournaments', o.tournaments],
      ['overview-signups-today', o.signups_today],
      ['overview-signups-7d', o.signups_7d],
      ['overview-signups-30d', o.signups_30d],
    ] as const) {
      const text: string = await P.getByTestId(id).innerText();
      assert.ok(text.trim().startsWith(n(v)), `${id}: "${text}" starts with ${n(v)}`);
    }
    // A, G and B signed up in this run.
    assert.ok(o.signups_today >= 3, `signups_today ${o.signups_today}`);
    assert.ok(o.signups_30d >= o.signups_7d && o.signups_7d >= o.signups_today);
    assert.ok(o.tournaments >= 3 && o.captains >= 3);
    assert.equal(o.google, true);
  });

  it('users: sign-in method, search, disable (the session dies), enable; there is no password reset', async () => {
    await P.goto(`${WEB}/platform/users`);
    await P.getByTestId('platform-users-search').fill(B.email);
    await waitFor('one matching row', async () => (await visible(P, 'platform-user-row').count()) === 1 && /bravo/i.test(await visible(P, 'platform-user-row').first().innerText()));
    assert.match(await visible(P, 'platform-user-row').first().innerText(), /Google/);
    await visible(P, 'platform-user-row').first().click();
    const drawer = P.getByTestId('platform-user-drawer');
    await drawer.getByTestId('user-action-disable').waitFor();
    assert.equal(await drawer.getByTestId('user-action-reset-password').count(), 0, 'no "Reset password"');
    assert.match(await drawer.getByTestId('user-methods').innerText(), /^google$/i); // the tag is upper-cased by CSS
    await drawer.getByTestId('user-action-disable').click();
    await P.getByTestId('confirm-submit').click();
    await waitFor('status Disabled', async () => /disabled/i.test(await drawer.getByTestId('user-status').innerText()));

    assert.equal((await me(B.page)).user, null, "B's session ended");
    await B.page.goto(`${WEB}/dashboard`);
    await B.page.waitForURL(/\/login/);
    assert.equal(await googleContinue(B.page, WEB, GOOGLE, claims(B), { from: '/login' }), '/login?error=banned');

    await drawer.getByTestId('user-action-enable').click();
    await waitFor('status Active', async () => /active/i.test(await drawer.getByTestId('user-status').innerText()));
    assert.equal(await signIn(B.page, WEB, GOOGLE, B), '/dashboard');

    // Captains show their invite link as the sign-in method.
    await P.getByTestId('platform-users-search').fill('Cappy');
    await waitFor('captain row', async () => (await visible(P, 'platform-user-row').count()) === 1 && /Invite link/.test(await visible(P, 'platform-user-row').first().innerText()));
  });

  it('view as (read-only): a write is refused, the console is hidden, Stop returns to the console', async () => {
    await P.goto(`${WEB}/platform/users`);
    await P.getByTestId('platform-users-search').fill(B.email);
    await waitFor('row', async () => (await visible(P, 'platform-user-row').count()) === 1);
    await visible(P, 'platform-user-row').first().click();
    await P.getByTestId('platform-user-drawer').getByTestId('user-action-impersonate').click();
    await P.getByTestId('confirm-submit').click();
    await P.waitForURL(/\/dashboard$/, { timeout: 20_000 });
    const banner = P.getByTestId('impersonation-banner');
    await banner.waitFor();
    assert.match(await banner.innerText(), new RegExp(B.name, 'i'));
    const m = await me(P);
    assert.equal(m.user!.id, B.id);
    assert.equal(m.impersonation!.by_email, ctx.prod.admin.email);

    const write = await api<{ code: string }>(P, 'POST', '/api/tournaments', { name: 'Not allowed', slug: `nope-${run}` });
    assert.deepEqual([write.status, write.body.code], [403, 'impersonation_read_only']);
    const rename = await api<{ code: string }>(P, 'PATCH', `/api/tournaments/${TB.id}`, { name: 'Renamed while viewing' });
    assert.deepEqual([rename.status, rename.body.code], [403, 'impersonation_read_only']);
    assert.equal((await api(P, 'GET', '/api/platform/users')).status, 404);
    // The banner is on every page.
    await P.goto(`${WEB}/t/${TB.slug}/admin`);
    await banner.waitFor();

    await P.getByTestId('impersonation-stop').click();
    await P.waitForURL(/\/platform\/users$/, { timeout: 20_000 });
    await P.getByTestId('platform-users').waitFor();
    const back = await me(P);
    assert.equal(back.user!.email, ctx.prod.admin.email);
    assert.equal(back.impersonation, null);
    assert.equal(await P.getByTestId('impersonation-banner').count(), 0);
  });

  it('settings: closed sign-up refuses new Google users; Google off says "Sign-in is temporarily unavailable" (no fallback)', async () => {
    const save = async () => {
      await P.getByTestId('settings-save').click();
      await P.getByTestId('settings-confirm').getByTestId('confirm-submit').click();
      await waitFor('settings saved', async () => (await P.getByTestId('settings-savebar').count()) === 0);
    };
    await P.goto(`${WEB}/platform/settings`);
    await P.getByTestId('platform-settings').waitFor();
    assert.match(await P.getByTestId('settings-google-warning').innerText(), /blocks all organiser sign-in/);
    await P.getByTestId('settings-signup-closed').check();
    await save();

    const x = await newPage('closed');
    await x.goto(`${WEB}/signup`);
    await waitFor('closed note', async () => /New sign-ups are closed/.test(await x.getByTestId('login-google-note').innerText()));
    const pw = await api<{ code: string }>(x, 'POST', '/api/auth/signup', { email: `late-${run}@e2e.example`, password: 'late-password-1', display_name: 'Late' });
    assert.deepEqual([pw.status, pw.body.code], [410, 'password_sign_in_removed']);
    const dest = await googleContinue(x, WEB, GOOGLE, { sub: `g-late-${run}`, email: `late-${run}@gmail.example`, email_verified: true, name: 'Late Google' }, { from: '/login' });
    assert.equal(dest, '/login?error=signup_disabled');
    assert.equal(await x.getByTestId('google-error').getAttribute('data-code'), 'signup_disabled');
    // Existing accounts still sign in with Google while sign-up is closed.
    const g = await newPage('G4');
    assert.equal(await googleContinue(g, WEB, GOOGLE, claims(G), { from: '/login' }), '/dashboard');

    await P.getByTestId('settings-signup-open').check();
    await P.getByTestId('settings-google').click();
    await waitFor('the warning says Google is off', async () => /no organiser can sign in/.test(await P.getByTestId('settings-google-warning').innerText()));
    await P.getByTestId('settings-save').click();
    await P.getByTestId('settings-google-off-confirm').waitFor();
    await P.getByTestId('settings-confirm').getByTestId('confirm-submit').click();
    await waitFor('settings saved', async () => (await P.getByTestId('settings-savebar').count()) === 0);
    assert.deepEqual(
      (({ signup_mode, google_signin }) => ({ signup_mode, google_signin }))((await api<PlatformSettingsResponse>(P, 'GET', '/api/platform/settings')).body.settings),
      { signup_mode: 'open', google_signin: 'off' },
    );
    try {
      for (const path of ['/login', '/signup']) {
        await x.goto(`${WEB}${path}`);
        await x.getByTestId('signin-unavailable').waitFor();
        assert.match(await x.getByTestId('signin-unavailable').innerText(), /Sign-in is temporarily unavailable/);
        assert.equal(await x.getByTestId('google-button').count(), 0, `no Google button on ${path}`);
        assert.equal(await x.locator('input[type="password"]').count(), 0, `no password fallback on ${path}`);
      }
      assert.equal((await me(x)).config.google, false);
      assert.equal((await api<{ code: string }>(x, 'POST', '/api/auth/google/start', { intent: 'continue' })).status, 404);
      // Signed-in organisers keep their session; captains keep their links.
      assert.equal((await me(P)).user!.email, ctx.prod.admin.email);
    } finally {
      await api(P, 'PATCH', '/api/platform/settings', { google_signin: 'on' }, 200);
    }
  });

  it('tournaments: disable (members see the disabled screen, outsiders not found), enable, transfer the owner', async () => {
    await P.goto(`${WEB}/platform/tournaments`);
    await P.getByTestId('platform-tournaments-search').fill(TB.slug);
    await waitFor('one tournament row', async () => (await visible(P, 'platform-tournament-row').count()) === 1);
    await visible(P, 'platform-tournament-row').first().click();
    const drawer = P.getByTestId('platform-tournament-drawer');
    await drawer.getByTestId('tournament-action-disable').click();
    await P.getByTestId('confirm-tournament-disable').getByTestId('confirm-submit').click();
    await drawer.getByTestId('tournament-action-enable').waitFor();

    await B.page.goto(`${WEB}/t/${TB.slug}/admin`);
    await B.page.getByTestId('tournament-disabled').waitFor();
    const out = await newPage('outsider');
    await out.goto(`${WEB}/t/${TB.slug}`);
    await out.getByTestId('tournament-not-found').waitFor();
    assert.equal((await api(out, 'GET', `/api/tournament?slug=${TB.slug}`)).status, 404);
    assert.equal((await api<{ code: string }>(B.page, 'PATCH', `/api/tournaments/${TB.id}`, { name: 'x' })).body.code, 'tournament_disabled');

    await drawer.getByTestId('tournament-action-enable').click();
    await drawer.getByTestId('tournament-action-disable').waitFor();
    await B.page.goto(`${WEB}/t/${TB.slug}/admin`);
    await waitFor('admin back', async () => (await api(B.page, 'GET', `/api/tournament?slug=${TB.slug}`)).status === 200);
    assert.equal(await B.page.getByTestId('tournament-disabled').count(), 0);

    await drawer.getByTestId('tournament-action-transfer').click();
    const dialog = P.getByTestId('transfer-dialog');
    await dialog.getByTestId('transfer-search').fill(A.email);
    await dialog.getByTestId('transfer-option').first().click();
    await dialog.getByTestId('transfer-submit').click();
    await waitFor('A owns TB', async () =>
      (await api<{ slug: string; role: string }[]>(A.page, 'GET', '/api/tournaments')).body.some(t => t.slug === TB.slug && t.role === 'owner'),
    );
    const bRole = (await api<{ slug: string; role: string }[]>(B.page, 'GET', '/api/tournaments')).body.find(t => t.slug === TB.slug)?.role;
    assert.equal(bRole, 'admin', 'the old owner is a co-admin');
  });

  it('the audit log shows every console action, filtered on the server', async () => {
    const want = ['setting.update', 'user.disable', 'user.enable', 'impersonation.start', 'impersonation.stop', 'tournament.disable', 'tournament.enable', 'tournament.transfer'];
    const mine = (await api<AuditPage>(P, 'GET', `/api/platform/audit?actor_email=${encodeURIComponent(ctx.prod.admin.email)}&since=${encodeURIComponent(startedAt)}`, undefined, 200)).body;
    const actions = new Set<string>(mine.items.map(e => e.action));
    for (const a of want) assert.ok(actions.has(a), `audit has ${a}: ${[...actions].join(', ')}`);
    assert.ok(!actions.has('user.password_reset'), 'no password resets any more');
    const users = (await api<AuditPage>(P, 'GET', `/api/platform/audit?action=user&since=${encodeURIComponent(startedAt)}`, undefined, 200)).body.items;
    for (const [action, id] of [['user.signup', A.id], ['user.signup', G.id], ['user.signup', B.id], ['user.google_linked', A.id]] as const) {
      assert.ok(users.some(e => e.action === action && e.target_id === id), `${action} for ${id}`);
    }
    assert.ok(users.some(e => e.action === 'user.recovery_link' && e.actor_email === 'cli'), 'the recovery link mint is audited');
    assert.ok(users.some(e => e.action === 'user.recovery_login'), 'the recovery sign-in is audited');

    // The console sends the actor and date filters to the API (the whole log, not the loaded page).
    await P.goto(`${WEB}/platform/audit`);
    await P.getByTestId('platform-audit').waitFor();
    const today = new Date().toISOString().slice(0, 10);
    const [req] = await Promise.all([
      P.waitForRequest((r: { url(): string }) => /\/api\/platform\/audit\?.*actor_email=admin%40tourney/.test(r.url()) && r.url().includes('since='), { timeout: 15_000 }),
      (async () => {
        await P.getByTestId('audit-filter-from').fill(today);
        await P.getByTestId('audit-filter-actor').fill(ctx.prod.admin.email);
      })(),
    ]);
    assert.match(req.url(), new RegExp(`since=${today}T00%3A00%3A00.000Z`));
    await waitFor('audit rows', async () => (await visible(P, 'audit-row').count()) >= want.length);
    const text: string = await P.getByTestId('platform-audit').innerText();
    for (const label of [/Disabled tournament/i, /Transferred ownership/i, /Started viewing as/i]) assert.match(text, label);
  });
});

// ====================================================================== 3. bring-your-own storage

describe('bring-your-own storage', () => {
  const endpoint = `https://s3.loop${ctx.s3.port}.storage-fake.dev`;
  const publicBase = `https://pub.loop${ctx.s3.port}.storage-fake.dev/${S3_FAKE.bucket}`;
  const PREFIX = `e2e-${run}/`;
  let existingKey = '';
  const view = async () => (await api<StorageView>(A.page, 'GET', `/api/tournaments/${TA.id}/storage`, undefined, 200)).body;
  const keysInBucket = async () => (await bucketObjects(S3)).map(o => o.key).filter(k => k.startsWith(PREFIX));

  /** Players page: Register Player with a photo. Returns the player's saved photo_url, or null when the upload failed. */
  async function addPlayerWithPhoto(name: string, png: Buffer): Promise<string | null> {
    const page = A.page;
    await page.goto(`${WEB}/t/${TA.slug}/admin/players`);
    await page.getByRole('button', { name: /Register Player/ }).first().click();
    await page.getByPlaceholder('e.g. Marcus Vance').fill(name);
    await page.locator('input[type="file"][accept*="image"]').setInputFiles({ name: 'photo.png', mimeType: 'image/png', buffer: png });
    const outcome = await waitFor('upload outcome', async () => {
      if (await page.getByAltText('Player preview').count()) return 'ok';
      if (await page.getByText('Upload Failed').count()) return 'failed';
      return null;
    }, 30_000);
    if (outcome === 'failed') {
      await page.getByRole('button', { name: 'Cancel' }).click();
      return null;
    }
    await page.getByRole('button', { name: 'Create Player' }).click();
    await page.getByText(name).first().waitFor();
    const players = (await api<{ full_name: string; photo_url: string | null }[]>(page, 'GET', `/api/tournaments/${TA.id}/players`, undefined, 200)).body;
    return players.find(p => p.full_name === name)?.photo_url ?? null;
  }

  before(async () => {
    // A photo uploaded before connecting a bucket (Tourney storage), for "copy existing photos".
    const up = await A.page.evaluate(
      async ({ id, bytes }: { id: string; bytes: number[] }) => {
        const res = await fetch(`/api/media/player-photos?tournament_id=${id}`, { method: 'POST', headers: { 'content-type': 'image/png' }, body: new Uint8Array(bytes) });
        return { status: res.status, body: await res.json() };
      },
      { id: TA.id, bytes: [...noisePng(16)] },
    );
    assert.equal(up.status, 201, JSON.stringify(up.body));
    assert.equal(up.body.backend, 'platform');
    existingKey = up.body.key;
    await api(A.page, 'POST', '/api/players', { tournament_id: TA.id, full_name: `Existing Photo ${run}`, position: 'MID', photo_url: up.body.url }, 201);
  });

  it('connect: pick a provider, fill the form, a failing step with its hint, fixed, switched on', async () => {
    const page = A.page;
    await page.goto(`${WEB}/t/${TA.slug}/admin/storage`);
    await page.getByTestId('storage-connect').click();
    await page.getByTestId('storage-picker').waitFor();
    const generic = page.locator('[data-provider="generic"]').first();
    if (!(await generic.isVisible())) await page.locator('summary').filter({ hasText: /Experimental|More|Other/ }).first().click();
    await generic.click();
    await page.getByTestId('storage-form').waitFor();
    await page.getByTestId('storage-field-endpoint').fill(endpoint);
    await page.getByTestId('storage-field-region').fill(S3_FAKE.region);
    await page.getByTestId('storage-field-bucket').fill(S3_FAKE.bucket);
    await page.getByTestId('storage-field-keyPrefix').fill(PREFIX);
    await page.getByTestId('storage-field-accessKeyId').fill(S3_FAKE.accessKeyId);
    await page.getByTestId('storage-field-secretAccessKey').fill('not-the-right-secret-00000000000000000');
    await page.getByTestId('storage-field-publicBaseUrl').fill(publicBase);
    await timed('storage: failing test', async () => {
      await page.getByTestId('storage-test').click();
      await page.locator('[data-testid="storage-result"][data-can-save="no"]').waitFor({ timeout: 30_000 });
    });
    const failing = page.locator('[data-testid="storage-step"][data-status="fail"]').first();
    assert.ok(['reach', 'bucket'].includes(await failing.getAttribute('data-step')), 'the first blocking step fails');
    const hint: string = await failing.getByTestId('storage-step-hint').innerText();
    assert.match(hint, /key|secret|credential/i);
    assert.equal(await page.getByTestId('storage-activate').count(), 0, 'cannot switch on after a failed test');

    await page.getByTestId('storage-field-secretAccessKey').fill(S3_FAKE.secret);
    await timed('storage: passing test', async () => {
      await page.getByTestId('storage-test').click();
      await page.locator('[data-testid="storage-result"][data-can-save="yes"]').waitFor({ timeout: 30_000 });
    });
    await page.getByTestId('storage-activate').click();
    await page.getByTestId('storage-connected').waitFor();
    const v = await view();
    assert.equal(v.backend?.status, 'active');
    assert.equal(v.backend?.mode, 'public');
    assert.equal(v.uploads_to, 'tenant');
    assert.ok(!JSON.stringify(v).includes(S3_FAKE.secret), 'the secret is never returned');
  });

  it('upload a 2 MB photo: it lands in the bucket and is served from there', async () => {
    const png = noisePng(820);
    assert.ok(png.byteLength > 1.9 * 1024 * 1024, `test image ${png.byteLength} bytes`);
    const before = await keysInBucket();
    const url = await timed('storage: 2 MB upload via the players page', () => addPlayerWithPhoto(`Bucket Photo ${run}`, png));
    assert.ok(url, 'upload succeeded');
    const added = (await keysInBucket()).filter(k => !before.includes(k));
    assert.equal(added.length, 1, 'one new object in the tenant bucket');
    const obj = (await bucketObjects(S3)).find(o => o.key === added[0])!;
    assert.equal(obj.contentType, 'image/webp', 'the browser re-encoded it');
    const key = added[0].slice(PREFIX.length);
    // The saved URL is the bucket's own (public bucket); /media/<key> redirects there too.
    assert.ok(url.endsWith(`/__pub/${S3_FAKE.bucket}/${PREFIX}${key}`), url);
    const direct = await fetch(url);
    assert.equal(direct.status, 200);
    assert.equal((await direct.arrayBuffer()).byteLength, obj.size);
    const viaWorker = await fetch(`${WEB}/media/${key}`, { redirect: 'manual' });
    assert.equal(viaWorker.status, 302);
    assert.equal(viaWorker.headers.get('location'), url);
    // And the page shows it.
    await waitFor('photo rendered', () => A.page.evaluate((n: string) => {
      const img = document.querySelector(`img[alt="${n}"]`) as HTMLImageElement | null;
      return !!img && img.complete && img.naturalWidth > 0;
    }, `Bucket Photo ${run}`));
  });

  it('copy existing photos into the bucket', async () => {
    const page = A.page;
    await page.goto(`${WEB}/t/${TA.slug}/admin/storage`);
    await page.getByTestId('storage-migrate').waitFor();
    await timed('storage: copy to bucket', async () => {
      await page.getByTestId('storage-migrate-start').click();
      await page.getByTestId('storage-migrate-done').waitFor({ timeout: 30_000 });
    });
    assert.ok((await keysInBucket()).includes(`${PREFIX}${existingKey}`));
    const r = await fetch(`${WEB}/media/${existingKey}?after-copy`, { redirect: 'manual' });
    assert.equal(r.status, 302);
    assert.equal((await view()).usage.to_copy, 0);
  });

  it('a co-admin sees the storage page read-only', async () => {
    const inv = (await api<{ url: string }>(A.page, 'POST', `/api/tournaments/${TA.id}/member-invites`, {}, 201)).body;
    const c = await newPage('co-admin');
    await signUp(c, WEB, GOOGLE, { name: 'Co Admin', email: `coadmin-${run}@e2e.example`, sub: `g-coadmin-${run}` });
    await api(c, 'POST', '/api/member-invites/accept', { token: inv.url.split('#')[1] }, 200);
    await c.goto(`${WEB}/t/${TA.slug}/admin/storage`);
    await c.getByTestId('storage-readonly').waitFor();
    await c.getByTestId('storage-connected').waitFor();
    for (const id of ['storage-disconnect', 'storage-retest', 'storage-fallback-toggle', 'storage-connect']) {
      assert.equal(await c.getByTestId(id).count(), 0, `${id} hidden from a co-admin`);
    }
    assert.equal((await api(c, 'DELETE', `/api/tournaments/${TA.id}/storage`)).status, 403);
  });

  it('other tournaments are unaffected', async () => {
    // TB (now A's too) still uses Tourney storage.
    const up = await A.page.evaluate(
      async ({ id, bytes }: { id: string; bytes: number[] }) => {
        const res = await fetch(`/api/media/player-photos?tournament_id=${id}`, { method: 'POST', headers: { 'content-type': 'image/png' }, body: new Uint8Array(bytes) });
        return { status: res.status, body: await res.json() };
      },
      { id: TB.id, bytes: [...noisePng(16)] },
    );
    assert.equal(up.status, 201);
    assert.equal(up.body.backend, 'platform');
    const tb = (await api<StorageView>(A.page, 'GET', `/api/tournaments/${TB.id}/storage`, undefined, 200)).body;
    assert.deepEqual([tb.backend, tb.uploads_to], [null, 'platform']);
    assert.ok(!(await bucketObjects(S3)).some(o => o.key.includes(TB.id)), "nothing of TB's in TA's bucket");
    // The platform console shows the difference.
    const list = (await api<{ items: { id: string; storage: { backend: string } }[] }>(P, 'GET', `/api/platform/tournaments?q=auth-`, undefined, 200)).body.items;
    assert.equal(list.find(t => t.id === TA.id)?.storage.backend, 'byo');
    assert.equal(list.find(t => t.id === TB.id)?.storage.backend, 'platform-r2');
  });

  it('the bucket goes down: uploads fail closed; with the capped fallback on they work', async () => {
    await revokeBucketKey(S3);
    const refused = await timed('storage: refused upload', () => addPlayerWithPhoto(`Refused Photo ${run}`, noisePng(200)));
    assert.equal(refused, null, 'the upload is refused, not silently stored elsewhere');
    const v = await view();
    assert.deepEqual([v.backend?.status, v.uploads_to], ['failed', 'blocked']);

    const page = A.page;
    await page.goto(`${WEB}/t/${TA.slug}/admin/storage`);
    await page.getByTestId('storage-failing').waitFor();
    await page.getByTestId('storage-fallback-toggle').click(); // controlled: flips after the API answers
    await waitFor('fallback on', async () => (await view()).backend?.fallback_enabled === true);

    const url = await addPlayerWithPhoto(`Fallback Photo ${run}`, noisePng(200));
    assert.ok(url?.startsWith('/media/'), `fallback upload: ${url}`);
    assert.equal((await fetch(`${WEB}${url}`)).status, 200, 'served from Tourney storage');
    assert.ok((await view()).usage.fallback_bytes > 0);
  });

  it('disconnect, then copy everything back to Tourney storage', async () => {
    await restoreBucketKey(S3);
    const page = A.page;
    await page.goto(`${WEB}/t/${TA.slug}/admin/storage`);
    await page.getByTestId('storage-retest').click();
    await waitFor('bucket active again', async () => (await view()).backend?.status === 'active', 30_000);

    await page.getByTestId('storage-disconnect').click();
    await page.getByTestId('storage-disconnect-confirm').click();
    await page.getByTestId('storage-connect').waitFor();
    const off = await view();
    assert.deepEqual([off.backend, off.uploads_to], [null, 'platform']);
    assert.ok(off.usage.to_copy > 0);

    await page.getByTestId('storage-migrate').waitFor();
    await timed('storage: copy back', async () => {
      await page.getByTestId('storage-migrate-start').click();
      await page.getByTestId('storage-migrate-done').waitFor({ timeout: 30_000 });
    });
    assert.equal((await view()).usage.to_copy, 0);
    // Every photo now points at /media and is served by the Worker from Tourney storage.
    const players = (await api<{ full_name: string; photo_url: string | null }[]>(page, 'GET', `/api/tournaments/${TA.id}/players`, undefined, 200)).body;
    const photos = players.filter(p => p.photo_url).map(p => p.photo_url!);
    assert.ok(photos.length >= 3);
    for (const u of photos) {
      assert.ok(u.startsWith('/media/'), `stored URL follows the object: ${u}`);
      const r = await fetch(`${WEB}${u}?copied-back`, { redirect: 'manual' });
      assert.equal(r.status, 200, u);
    }
    // Copying never deletes anything in the owner's bucket.
    assert.ok((await keysInBucket()).length >= 2);
  });

  it('no unexpected page errors', () => {
    assert.deepEqual(errors.errors, []);
  });
});
