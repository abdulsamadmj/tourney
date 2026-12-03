/**
 * Fake Google OAuth server for the API and e2e tests (docs/design/AUTH_PLATFORM_PLAN.md 8.2).
 * Started by globalSetup on its own port; the Worker gets its base URL as GOOGLE_OAUTH_MOCK (honoured
 * on localhost only) and sends the authorize redirect and the token request here.
 *
 *   POST /__identity   claims of the next sign-in {sub, email, email_verified, name, picture},
 *                      or {error: 'access_denied'} to make the next authorization fail
 *   GET  /authorize    302 to redirect_uri with code + the received state (or error=access_denied);
 *                      the ID token for that code carries the received `nonce`. A `__claims` query
 *                      parameter (base64url JSON, added by the test harness, never by the Worker)
 *                      overrides the identity for this one authorization, so parallel sign-ins
 *                      do not race on /__identity
 *   POST /token        {access_token, id_token, ...}; id_token is an unsigned JWT of the claims
 *                      (on the redirect flow better-auth only decodes it)
 *   GET  /__requests   what was received: authorize query strings and token request bodies
 *   POST /__reset      forget recorded requests and pending codes
 *
 * It also plays a DNS-over-HTTPS resolver for the storage endpoint check (worker/storage/dns.ts,
 * STORAGE_TEST_DOH_URL = <base>/dns-query), so no test reaches a real resolver:
 *   POST /__dns        {"<name>": {"A": ["104.16.1.1"], "AAAA": [...]}} (merged into the table)
 *   GET  /dns-query    ?name=&type=A|AAAA, application/dns-json; unknown names answer NXDOMAIN
 */
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface GoogleClaims {
  sub: string;
  email: string;
  email_verified?: boolean;
  name?: string;
  picture?: string;
  /** Overrides the nonce echoed from /authorize (tests of the Worker's check); null = no claim. */
  nonce?: string | null;
}

export const FAKE_CLIENT_ID = 'tourney-test.apps.googleusercontent.com';
export const FAKE_CLIENT_SECRET = 'GOCSPX-tourney-test-secret';

const b64url = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');

/** An unsigned JWT carrying `claims` (issuer, audience and times filled in). */
export function fakeIdToken(claims: GoogleClaims, clientId = FAKE_CLIENT_ID): string {
  const now = Math.floor(Date.now() / 1000);
  const payload = { iss: 'https://accounts.google.com', aud: clientId, iat: now, exp: now + 3600, email_verified: true, ...claims };
  return `${b64url({ alg: 'RS256', kid: 'fake', typ: 'JWT' })}.${b64url(payload)}.${Buffer.from('not-signed').toString('base64url')}`;
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((ok, fail) => {
    let data = '';
    req.on('data', (c: Buffer) => {
      data += c.toString();
      if (data.length > 64 * 1024) req.destroy();
    });
    req.on('end', () => ok(data));
    req.on('error', fail);
  });
}

export interface FakeGoogle {
  base: string;
  server: Server;
  close(): Promise<void>;
}

export function startFakeGoogle(port = 0, host = '127.0.0.1'): Promise<FakeGoogle> {
  let next: GoogleClaims | { error: 'access_denied' } = { sub: 'google-sub-default', email: 'default@gmail.example', email_verified: true, name: 'Default Google' };
  const codes = new Map<string, GoogleClaims>();
  const dns: Record<string, { A?: string[]; AAAA?: string[] }> = {};
  const recorded = { authorize: [] as Record<string, string>[], token: [] as Record<string, string>[] };

  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', `http://${host}`);
    const send = (status: number, body: unknown, headers: Record<string, string> = {}) => {
      res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers });
      res.end(body === null ? '' : JSON.stringify(body));
    };
    try {
      if (req.method === 'POST' && url.pathname === '/__identity') {
        next = JSON.parse((await readBody(req)) || '{}');
        return send(200, { ok: true });
      }
      if (req.method === 'GET' && url.pathname === '/__requests') return send(200, recorded);
      if (req.method === 'POST' && url.pathname === '/__dns') {
        Object.assign(dns, JSON.parse((await readBody(req)) || '{}'));
        return send(200, { ok: true });
      }
      if (req.method === 'GET' && url.pathname === '/dns-query') {
        const name = (url.searchParams.get('name') ?? '').toLowerCase();
        const type = url.searchParams.get('type') === 'AAAA' ? 'AAAA' : 'A';
        const entry = dns[name];
        if (!entry) return send(200, { Status: 3, Answer: [] }, { 'content-type': 'application/dns-json' });
        const Answer = (entry[type] ?? []).map(data => ({ name, type: type === 'A' ? 1 : 28, TTL: 60, data }));
        return send(200, { Status: 0, Answer }, { 'content-type': 'application/dns-json' });
      }
      if (req.method === 'POST' && url.pathname === '/__reset') {
        recorded.authorize.length = 0;
        recorded.token.length = 0;
        codes.clear();
        return send(200, { ok: true });
      }
      if (req.method === 'GET' && url.pathname === '/authorize') {
        const q = Object.fromEntries(url.searchParams);
        recorded.authorize.push(q);
        if (!q.redirect_uri) return send(400, { error: 'invalid_request', error_description: 'redirect_uri missing' });
        const back = new URL(q.redirect_uri);
        const identity: GoogleClaims | { error: 'access_denied' } = q.__claims ? JSON.parse(Buffer.from(q.__claims, 'base64url').toString()) : next;
        if ('error' in identity) {
          back.searchParams.set('error', identity.error);
        } else {
          const code = `code-${crypto.randomUUID()}`;
          // Like Google: the ID token echoes the nonce sent here. An identity that names its own
          // `nonce` (a wrong one, or null for none) overrides it, to test the Worker's check.
          codes.set(code, { ...(q.nonce ? { nonce: q.nonce } : {}), ...identity });
          back.searchParams.set('code', code);
        }
        if (q.state) back.searchParams.set('state', q.state);
        res.writeHead(302, { location: back.toString(), 'cache-control': 'no-store' });
        return res.end();
      }
      if (req.method === 'POST' && url.pathname === '/token') {
        const form = Object.fromEntries(new URLSearchParams(await readBody(req)));
        // Basic auth is also allowed by the spec; record what the Worker used.
        const auth = req.headers.authorization;
        if (auth?.startsWith('Basic ')) {
          const [id, secret] = Buffer.from(auth.slice(6), 'base64').toString().split(':');
          form.client_id ??= decodeURIComponent(id ?? '');
          form.client_secret ??= decodeURIComponent(secret ?? '');
        }
        recorded.token.push(form);
        const claims = codes.get(form.code ?? '');
        if (!claims) return send(400, { error: 'invalid_grant' });
        codes.delete(form.code);
        return send(200, {
          access_token: `ya29.fake-${crypto.randomUUID()}`,
          id_token: fakeIdToken(claims, form.client_id || FAKE_CLIENT_ID),
          token_type: 'Bearer',
          expires_in: 3599,
          scope: 'openid https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/userinfo.profile',
        });
      }
      send(404, { error: 'not_found' });
    } catch (e) {
      send(500, { error: String(e) });
    }
  });

  return new Promise((ok, fail) => {
    server.on('error', fail);
    server.listen(port, host, () => {
      const { port: p } = server.address() as AddressInfo;
      ok({
        base: `http://${host}:${p}`,
        server,
        close: () => new Promise<void>(done => server.close(() => done())),
      });
    });
  });
}
