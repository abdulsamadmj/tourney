import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import { betterAuth } from 'better-auth';
import { admin } from 'better-auth/plugins/admin';
const WT = '/private/tmp/claude-501/-Users-mac-Desktop-samad/3d9440a4-3102-49b5-87a5-a0f3f6a29876/scratchpad/wt-multitenant';
const { hashPassword, verifyPassword } = await import(WT + '/worker/auth/password.ts');
const db = new DatabaseSync(':memory:');
db.exec('PRAGMA foreign_keys = ON');
for (const f of fs.readdirSync(WT + '/migrations').sort()) db.exec(fs.readFileSync(`${WT}/migrations/${f}`, 'utf8'));
// existing prod-like data: admin + captain
const now = new Date().toISOString();
const adminHash = await hashPassword('OldAdminPass1', 20000);
db.prepare(`INSERT INTO auth_users (id,email,password_hash,is_platform_admin,email_verified_at) VALUES ('u-admin','admin@tourney.app',?,1,?)`).run(adminHash, now);
db.prepare(`INSERT INTO profiles (id,display_name,email,role) VALUES ('u-admin','Admin','admin@tourney.app','admin')`).run();
db.prepare(`INSERT INTO auth_users (id,email,password_hash) VALUES ('u-cap','captain-1@invite.invalid','!invite-only')`).run();
db.prepare(`INSERT INTO profiles (id,display_name,role) VALUES ('u-cap','Cap','captain')`).run();
db.exec(fs.readFileSync('draft0006.sql', 'utf8'));
const tokenFetches = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  const u = String(url instanceof Request ? url.url : url);
  if (u.startsWith('https://oauth2.googleapis.com/token')) {
    tokenFetches.push(String(init?.body ?? ''));
    const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
    const idt = `${b64({ alg: 'RS256', kid: 'x' })}.${b64(globalThis.__claims)}.sig`;
    return new Response(JSON.stringify({ access_token: 'at', id_token: idt, token_type: 'Bearer', expires_in: 3600, scope: 'openid email profile' }), { headers: { 'content-type': 'application/json' } });
  }
  return realFetch(url, init);
};
const auth = betterAuth({
  database: db,
  secret: 'x'.repeat(40),
  baseURL: 'http://localhost:8799',
  basePath: '/api/auth',
  telemetry: { enabled: false },
  advanced: { cookiePrefix: 'tf', database: { generateId: () => crypto.randomUUID() }, ipAddress: { ipAddressHeaders: ['cf-connecting-ip'] } },
  user: {
    modelName: 'auth_users',
    fields: { emailVerified: 'email_verified', createdAt: 'created_at', updatedAt: 'updated_at' },
    additionalFields: { password_hash: { type: 'string', required: false, defaultValue: '!better-auth', input: false, returned: false } },
  },
  session: { modelName: 'auth_sessions', expiresIn: 14 * 86400, updateAge: 86400,
    fields: { userId: 'user_id', expiresAt: 'expires_at', createdAt: 'created_at', updatedAt: 'updated_at', ipAddress: 'ip_address', userAgent: 'user_agent' } },
  account: { modelName: 'auth_accounts',
    fields: { accountId: 'account_id', providerId: 'provider_id', userId: 'user_id', accessToken: 'access_token', refreshToken: 'refresh_token', idToken: 'id_token', accessTokenExpiresAt: 'access_token_expires_at', refreshTokenExpiresAt: 'refresh_token_expires_at', createdAt: 'created_at', updatedAt: 'updated_at' } },
  verification: { modelName: 'auth_verifications', fields: { expiresAt: 'expires_at', createdAt: 'created_at', updatedAt: 'updated_at' } },
  emailAndPassword: { enabled: true, minPasswordLength: 8, maxPasswordLength: 256,
    password: { hash: p => hashPassword(p, 20000), verify: ({ hash, password }) => verifyPassword(password, hash) } },
  socialProviders: { google: { clientId: 'cid', clientSecret: 'cs', disableImplicitSignUp: true, prompt: 'select_account' } },
  databaseHooks: { user: { create: { after: async (user) => {
    db.prepare(`INSERT INTO profiles (id,display_name,email,role) VALUES (?,?,?,'admin')`).run(user.id, user.name, user.email);
  } } } },
  plugins: [admin({ schema: { user: { fields: { role: 'platform_role', banned: 'disabled', banReason: 'disabled_reason', banExpires: 'disabled_until' } }, session: { fields: { impersonatedBy: 'impersonated_by' } } } })],
});
const cookieOf = h => (h.getSetCookie?.() ?? []).map(c => c.split(';')[0]).join('; ');
const step = async (name, fn) => { const c0 = process.cpuUsage(); const t0 = performance.now(); try { const r = await fn(); const c = process.cpuUsage(c0); console.log(`OK  ${name}  cpu=${((c.user + c.system) / 1000).toFixed(1)}ms wall=${(performance.now() - t0).toFixed(1)}ms`); return r; } catch (e) { console.log(`ERR ${name}:`, e?.body ?? e?.message ?? e); } };
await step('init $context', () => auth.$context);
// 1. existing admin signs in with old PBKDF2 password
const s1 = await step('signInEmail existing admin', () => auth.api.signInEmail({ body: { email: 'admin@tourney.app', password: 'OldAdminPass1' }, returnHeaders: true }));
const adminCookie = cookieOf(s1.headers); console.log('  set-cookie:', s1.headers.getSetCookie());
console.log('  session row:', db.prepare('SELECT * FROM auth_sessions').all());
await step('getSession', async () => console.log('  ', JSON.stringify(await auth.api.getSession({ headers: new Headers({ cookie: adminCookie }) }))));
await step('getSession 2nd', () => auth.api.getSession({ headers: new Headers({ cookie: adminCookie }) }));
// 2. sign up
const s2 = await step('signUpEmail', () => auth.api.signUpEmail({ body: { name: 'New Org', email: 'New@Example.com', password: 'hunter2hunter2' }, returnHeaders: true }));
console.log('  users:', db.prepare('SELECT id,email,name,email_verified,password_hash,platform_role,disabled,created_at FROM auth_users').all());
console.log('  accounts:', db.prepare('SELECT id,account_id,provider_id,user_id,substr(password,1,24) pw FROM auth_accounts').all());
console.log('  profiles:', db.prepare('SELECT id,display_name,role FROM profiles').all());
const newId = db.prepare(`SELECT id FROM auth_users WHERE email='new@example.com'`).get()?.id;
// 3. captain cannot sign in by password
await step('captain password sign-in (expect ERR)', () => auth.api.signInEmail({ body: { email: 'captain-1@invite.invalid', password: '!invite-only' } }));
// 4. admin plugin
const H = () => new Headers({ cookie: adminCookie });
await step('listUsers', async () => console.log('  ', JSON.stringify((await auth.api.listUsers({ query: { limit: 10 }, headers: H() })).users.map(u => [u.email, u.role, u.banned]))));
await step('banUser', () => auth.api.banUser({ body: { userId: newId, banReason: 'spam' }, headers: H() }));
console.log('  after ban:', db.prepare('SELECT email,disabled,disabled_reason FROM auth_users WHERE id=?').get(newId), 'sessions', db.prepare('SELECT COUNT(*) n FROM auth_sessions WHERE user_id=?').get(newId));
await step('banned sign-in (expect ERR)', () => auth.api.signInEmail({ body: { email: 'new@example.com', password: 'hunter2hunter2' } }));
await step('unbanUser', () => auth.api.unbanUser({ body: { userId: newId }, headers: H() }));
await step('setUserPassword', () => auth.api.setUserPassword({ body: { userId: newId, newPassword: 'TempPass12345' }, headers: H() }));
await step('sign-in with temp', () => auth.api.signInEmail({ body: { email: 'new@example.com', password: 'TempPass12345' } }));
const imp = await step('impersonateUser', () => auth.api.impersonateUser({ body: { userId: newId }, headers: H(), returnHeaders: true }));
console.log('  imp cookies:', imp?.headers.getSetCookie().map(c => c.slice(0, 70)));
console.log('  imp session:', db.prepare('SELECT user_id, impersonated_by, expires_at FROM auth_sessions WHERE impersonated_by IS NOT NULL').all());
await step('non-admin listUsers (expect ERR)', () => auth.api.listUsers({ query: {}, headers: new Headers({ cookie: cookieOf(s2.headers) }) }));
// 5. google flow
const google = async (label, claims, { requestSignUp = false, cookie = '' } = {}) => {
  globalThis.__claims = claims;
  const st = await step(`${label}: signInSocial`, () => auth.api.signInSocial({ body: { provider: 'google', callbackURL: '/dashboard', errorCallbackURL: '/login', requestSignUp }, headers: new Headers({ cookie }), returnHeaders: true }));
  const url = new URL(st.response.url);
  if (label === 'G1') console.log('  auth url params:', Object.fromEntries(url.searchParams), '\n  state cookies:', st.headers.getSetCookie().map(c => c.slice(0, 90)));
  const cb = await step(`${label}: callback`, () => auth.handler(new Request(`http://localhost:8799/api/auth/callback/google?code=abc&state=${url.searchParams.get('state')}`, { headers: { cookie: cookieOf(st.headers) } })));
  console.log(`  ${label} ->`, cb.status, cb.headers.get('location'), cb.headers.getSetCookie().map(c => c.split('=')[0]));
  return cb;
};
await google('G1 new user, no requestSignUp', { sub: 'g-1', email: 'fresh@gmail.com', email_verified: true, name: 'Fresh G', picture: 'https://x/y.png' });
await google('G2 new user, requestSignUp', { sub: 'g-1', email: 'fresh@gmail.com', email_verified: true, name: 'Fresh G', picture: 'https://x/y.png' }, { requestSignUp: true });
await google('G3 returning google user', { sub: 'g-1', email: 'fresh@gmail.com', email_verified: true, name: 'Fresh G' });
await google('G4 same email as UNVERIFIED password user', { sub: 'g-2', email: 'new@example.com', email_verified: true, name: 'Squat' }, { requestSignUp: true });
await google('G5 same email as VERIFIED admin', { sub: 'g-3', email: 'admin@tourney.app', email_verified: true, name: 'Admin G' });
await google('G6 bad state', { sub: 'g-9', email: 'z@gmail.com', email_verified: true, name: 'Z' }).catch(() => {});
console.log('  token request body:', tokenFetches[0]);
console.log('  accounts:', db.prepare('SELECT provider_id, account_id, user_id FROM auth_accounts').all());
console.log('  users:', db.prepare('SELECT email,name,email_verified,password_hash,image FROM auth_users').all());
console.log('  profiles:', db.prepare('SELECT display_name,role FROM profiles').all());
console.log('  verifications:', db.prepare('SELECT identifier, length(value) l FROM auth_verifications').all());
// ---- extra checks
import { createHmac } from 'node:crypto';
{ const [tok, sig] = decodeURIComponent(adminCookie.split('=').slice(1).join('=')).split('.');
  console.log('HMAC matches:', createHmac('sha256', 'x'.repeat(40)).update(tok).digest('base64') === sig, 'toklen', tok.length); }
// explicit link while signed in as unverified password user
const s3 = await auth.api.signInEmail({ body: { email: 'new@example.com', password: 'TempPass12345' }, returnHeaders: true });
globalThis.__claims = { sub: 'g-2', email: 'new@example.com', email_verified: true, name: 'New G' };
const lk = await step('linkSocial', () => auth.api.linkSocialAccount({ body: { provider: 'google', callbackURL: '/account' }, headers: new Headers({ cookie: cookieOf(s3.headers) }), returnHeaders: true }));
if (lk) { const u = new URL(lk.response.url); const cb = await auth.handler(new Request(`http://localhost:8799/api/auth/callback/google?code=abc&state=${u.searchParams.get('state')}`, { headers: { cookie: cookieOf(s3.headers) + '; ' + cookieOf(lk.headers) } }));
  console.log('  link ->', cb.status, cb.headers.get('location'), db.prepare(`SELECT email_verified FROM auth_users WHERE email='new@example.com'`).get(), db.prepare(`SELECT provider_id FROM auth_accounts WHERE user_id=?`).all(newId)); }
await step('removeUser', () => auth.api.removeUser({ body: { userId: newId }, headers: H() }));
console.log('  left:', db.prepare('SELECT COUNT(*) n FROM profiles WHERE id=?').get(newId), db.prepare('SELECT COUNT(*) n FROM auth_accounts WHERE user_id=?').get(newId));
for (let i = 0; i < 30; i++) await auth.api.getSession({ headers: H() });
await step('warm getSession', () => auth.api.getSession({ headers: H() }));
for (let i = 0; i < 5; i++) await auth.api.signInEmail({ body: { email: 'admin@tourney.app', password: 'OldAdminPass1' } });
await step('warm signInEmail', () => auth.api.signInEmail({ body: { email: 'admin@tourney.app', password: 'OldAdminPass1' } }));
await step('pbkdf2 alone', () => verifyPassword('OldAdminPass1', adminHash));
