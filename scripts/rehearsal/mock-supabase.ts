#!/usr/bin/env node
/**
 * A tiny stand-in for a Supabase project, for rehearsing
 * scripts/migrate-supabase-to-cloudflare.ts --source supabase without credentials.
 *
 *   node scripts/rehearsal/mock-supabase.ts [port]      (default 8799)
 *   SUPABASE_URL=http://localhost:8799 SUPABASE_SERVICE_ROLE_KEY=mock \
 *     node scripts/migrate-supabase-to-cloudflare.ts --out .migration/rehearsal --apply --local --persist-to .wrangler/rehearsal
 *
 * Serves the demo seed shaped like PostgREST output (Postgres booleans, JSON objects,
 * +00:00 timestamps), two auth users with profiles (an admin, and a captain linked to a team
 * the old Supabase way, which the migration drops since 0021: a captain is only a player), and Storage objects: a player photo and a team logo whose public URLs are in
 * the data, plus an orphan object nothing references. Implements only the endpoints the
 * migration script calls: /rest/v1/<table>, /auth/v1/admin/users,
 * /storage/v1/object/list/<bucket> and /storage/v1/object/<bucket>/<path>.
 */
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { demoSeedTables } from '../../src/lib/demo/seed.ts';

const port = Number(process.argv[2] ?? 8799);
const base = `http://localhost:${port}`;
const T = 'a0000000-0000-0000-0000-000000000001';
const ADMIN = '11111111-1111-4111-8111-111111111111';
const CAPTAIN = '22222222-2222-4222-8222-222222222222';
const svg = readFileSync(fileURLToPath(new URL('../../public/favicon.svg', import.meta.url)));
const photo = readFileSync(fileURLToPath(new URL('../../src/assets/hero.png', import.meta.url)));

const tables = demoSeedTables() as Record<string, Record<string, unknown>[]>;
const pgTime = (iso: unknown) => (typeof iso === 'string' ? iso.replace('Z', '+00:00') : iso);
for (const rows of Object.values(tables)) {
  for (const r of rows) for (const k of ['created_at', 'updated_at', 'assigned_at', 'auctioned_at', 'completed_at', 'started_at']) if (k in r) r[k] = pgTime(r[k]);
}
tables.profiles = [
  { id: ADMIN, display_name: 'Rehearsal Admin', email: 'admin@rehearsal.test', avatar_url: null, role: 'admin', phone: null, created_at: '2026-01-01T00:00:00+00:00', updated_at: '2026-01-01T00:00:00+00:00' },
  { id: CAPTAIN, display_name: "Ryan O'Neil", email: 'captain@rehearsal.test', avatar_url: null, role: 'captain', phone: null, created_at: '2026-01-01T00:00:00+00:00', updated_at: '2026-01-01T00:00:00+00:00' },
];
const teams = tables.teams;
teams[0].captain_user_id = CAPTAIN;
teams[1].logo_url = `${base}/storage/v1/object/public/team-logos/${T}/red-titans.svg`;
tables.players[0].photo_url = `${base}/storage/v1/object/public/player-photos/${T}/marcus%20vance.png`;
tables.token_transactions = [];
tables.bids = [];

const users = [
  { id: ADMIN, email: 'admin@rehearsal.test', created_at: '2026-01-01T00:00:00Z', last_sign_in_at: null },
  { id: CAPTAIN, email: 'Captain@Rehearsal.test', created_at: '2026-01-01T00:00:00Z', last_sign_in_at: '2026-02-01T10:00:00Z' },
  { id: '33333333-3333-4333-8333-333333333333', email: 'no-profile@rehearsal.test', created_at: '2026-01-01T00:00:00Z' },
];

const objects: Record<string, { body: Buffer; type: string }> = {
  [`player-photos/${T}/marcus vance.png`]: { body: photo, type: 'image/png' },
  [`team-logos/${T}/red-titans.svg`]: { body: svg, type: 'image/svg+xml' },
  [`tournament-assets/banner-unused.png`]: { body: photo, type: 'image/png' },
};

createServer((req, res) => {
  const url = new URL(req.url ?? '/', base);
  const send = (status: number, body: unknown, type = 'application/json') => {
    res.writeHead(status, { 'content-type': type });
    res.end(type === 'application/json' ? JSON.stringify(body) : (body as Buffer));
  };
  if (req.headers.authorization !== 'Bearer mock') return send(401, { message: 'bad key' });

  let m = /^\/rest\/v1\/(\w+)$/.exec(url.pathname);
  if (m && req.method === 'GET') {
    const [from, to] = String(req.headers.range ?? '0-999').split('-').map(Number);
    return send(200, (tables[m[1]] ?? []).slice(from, to + 1));
  }
  if (url.pathname === '/auth/v1/admin/users') return send(200, { users: Number(url.searchParams.get('page')) > 1 ? [] : users });

  m = /^\/storage\/v1\/object\/list\/([\w-]+)$/.exec(url.pathname);
  if (m && req.method === 'POST') {
    let raw = '';
    req.on('data', c => (raw += c));
    req.on('end', () => {
      const prefix = (JSON.parse(raw).prefix as string) || '';
      const entries = new Map<string, { name: string; id: string | null; metadata: { mimetype: string } | null }>();
      for (const [key, o] of Object.entries(objects)) {
        const [bucket, ...rest] = key.split('/');
        if (bucket !== m![1]) continue;
        const path = rest.join('/');
        if (prefix && !path.startsWith(prefix + '/')) continue;
        const tail = prefix ? path.slice(prefix.length + 1) : path;
        const [head, ...more] = tail.split('/');
        entries.set(head, more.length ? { name: head, id: null, metadata: null } : { name: head, id: key, metadata: { mimetype: o.type } });
      }
      send(200, [...entries.values()]);
    });
    return;
  }
  m = /^\/storage\/v1\/object\/([\w-]+)\/(.+)$/.exec(url.pathname);
  if (m && req.method === 'GET') {
    const o = objects[`${m[1]}/${decodeURIComponent(m[2])}`];
    return o ? send(200, o.body, o.type) : send(404, { message: 'not found' });
  }
  send(404, { message: `no mock for ${req.method} ${url.pathname}` });
}).listen(port, () => console.log(`mock Supabase on ${base}`));
