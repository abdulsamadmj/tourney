/**
 * Auction Wrapped music (worker/routes/wrapped.ts, src/lib/tournament/wrappedSettings.ts) against
 * wrangler dev: who may upload the admin's track, what is refused (type sniffing, size), how it is
 * served (auction visibility, immutable, ranges), and the `extra_settings.wrapped` validation of
 * the settings PATCH (merged next to the theme, never replacing it).
 *
 * Writes only under wrapped/<tournament id>/ in R2 for tournaments created here.
 */
import { createHash } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import type { TournamentSettings } from '../../../src/types/database.types';
import { BASE, anon, createTournament, signUp, type ApiResult, type Client } from './harness';
import { fakeMp3 } from './fakeMyinstants';

type Stored = { url: string; bytes: number; stored: boolean };
type ErrorBody = { error: string; code: string };

const sha1 = (b: Uint8Array) => createHash('sha1').update(b).digest('hex');
const m4a = (tag: string, size = 0) => {
  const head = Buffer.concat([Buffer.from([0, 0, 0, 0x20]), Buffer.from('ftypM4A \u0000\u0000\u0002\u0000M4A isom'), Buffer.from(tag)]);
  const out = Buffer.alloc(Math.max(head.length, size));
  head.copy(out);
  return out;
};
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
const MP4_VIDEO = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypqt  \u0000\u0000\u0002\u0000qt  ')]);

async function raw(c: Client, method: string, path: string, body?: Uint8Array, headers: Record<string, string> = {}): Promise<ApiResult<unknown> & { bytes: Uint8Array }> {
  const h: Record<string, string> = { ...headers };
  if (body !== undefined) h['content-type'] ??= 'audio/mpeg';
  if (c.cookie) h.cookie = c.cookie;
  const res = await fetch(BASE + path, { method, headers: h, body });
  const bytes = new Uint8Array(await res.arrayBuffer());
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    parsed = null;
  }
  return { status: res.status, body: parsed, headers: res.headers, bytes };
}

const upload = (c: Client, t: string, bytes: Uint8Array, type = 'audio/mp4') => raw(c, 'POST', `/api/tournaments/${t}/wrapped/music`, bytes, { 'content-type': type });
const saveWrapped = (c: Client, t: string, wrapped: unknown) => c.patch<TournamentSettings & ErrorBody>(`/api/tournaments/${t}/settings`, { extra_settings: { wrapped } });
const extraOf = (s: TournamentSettings | undefined) => (s?.extra_settings ?? {}) as Record<string, unknown>;

let A: Client; // owns TA (public) and TP (private)
let B: Client; // owns TB
let X: Client; // signed out
let TA: string;
let TAslug: string;
let TP: string;
let TB: string;

beforeAll(async () => {
  [A, B] = await Promise.all([signUp('wrmusic-a'), signUp('wrmusic-b')]);
  X = anon();
  const ta = await createTournament(A, { is_public: true });
  TA = ta.tournament.id;
  TAslug = ta.tournament.slug;
  TP = (await createTournament(A, { is_public: false })).tournament.id;
  TB = (await createTournament(B)).tournament.id;
});

describe('upload', () => {
  it('owner / co-admin only', async () => {
    const t = m4a('who');
    expect((await upload(X, TA, t)).status).toBe(401);
    expect((await upload(B, TA, t)).status).toBe(403);
    expect((await upload(A, TB, t)).status).toBe(403);
  });

  it('stores sniffed audio under a content hash; the same bytes again are not rewritten', async () => {
    const t = m4a(`store-${Date.now()}`, 2048);
    const r = await upload(A, TA, t);
    expect(r.status).toBe(201);
    expect(r.body).toEqual({ url: `/api/tournaments/${TA}/wrapped/music/${sha1(t)}.m4a`, bytes: 2048, stored: true });
    const again = await upload(A, TA, t);
    expect(again.status).toBe(200);
    expect((again.body as Stored).stored).toBe(false);
    // mp3 sniffed whatever the declared type says
    const mp3 = fakeMp3(`wr-${Date.now()}`, 1024);
    const m = await upload(A, TA, mp3, 'application/octet-stream');
    expect(m.status).toBe(201);
    expect((m.body as Stored).url).toMatch(/\.mp3$/);
  });

  it('refuses non-audio, video containers, empty and oversize bodies', async () => {
    expect((await upload(A, TA, PNG)).status).toBe(415);
    expect((await upload(A, TA, MP4_VIDEO)).status).toBe(415);
    expect((await upload(A, TA, new TextEncoder().encode('<html></html>'))).status).toBe(415);
    expect((await upload(A, TA, new Uint8Array(0))).status).toBe(400);
    expect((await upload(A, TA, m4a('big', 8_000_001))).status).toBe(413);
  });
});

describe('serve', () => {
  let publicUrl: string;
  let privateUrl: string;
  const bytes = m4a(`serve-${Date.now()}`, 4096);
  beforeAll(async () => {
    publicUrl = ((await upload(A, TA, bytes)).body as Stored).url;
    privateUrl = ((await upload(A, TP, bytes)).body as Stored).url;
  });

  it('public tournament: anyone, immutable, with the sniffed type and byte ranges', async () => {
    const r = await raw(X, 'GET', publicUrl);
    expect(r.status).toBe(200);
    expect(Buffer.from(r.bytes).equals(Buffer.from(bytes))).toBe(true);
    expect(r.headers.get('content-type')).toBe('audio/mp4');
    expect(r.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
    expect(r.headers.get('x-content-type-options')).toBe('nosniff');
    const part = await raw(X, 'GET', publicUrl, undefined, { range: 'bytes=0-9' });
    expect(part.status).toBe(206);
    expect(part.bytes.length).toBe(10);
  });

  it('private tournament: members only (404 for everyone else), privately cached', async () => {
    expect((await raw(X, 'GET', privateUrl)).status).toBe(404);
    expect((await raw(B, 'GET', privateUrl)).status).toBe(404);
    const own = await raw(A, 'GET', privateUrl);
    expect(own.status).toBe(200);
    expect(own.headers.get('cache-control')).toMatch(/^private/);
  });

  it('unknown or malformed names: 404', async () => {
    expect((await raw(X, 'GET', `/api/tournaments/${TA}/wrapped/music/${'0'.repeat(40)}.m4a`)).status).toBe(404);
    expect((await raw(X, 'GET', `/api/tournaments/${TA}/wrapped/music/${'a'.repeat(40)}.exe`)).status).toBe(404);
  });
});

describe('settings: extra_settings.wrapped', () => {
  it("accepts 'builtin', 'off' and an uploaded track of this tournament; keeps the theme", async () => {
    expect((await A.patch(`/api/tournaments/${TA}/settings`, { theme: 'solari' })).status).toBe(200);
    const t = m4a(`pick-${Date.now()}`, 512);
    const url = ((await upload(A, TA, t)).body as Stored).url;

    const own = await saveWrapped(A, TA, { music: { url } });
    expect(own.status, JSON.stringify(own.body)).toBe(200);
    expect(extraOf(own.body).wrapped).toEqual({ music: { url } });
    expect(extraOf(own.body).theme).toBe('solari');

    const off = await saveWrapped(A, TA, { music: 'off' });
    expect(extraOf(off.body).wrapped).toEqual({ music: 'off' });
    const builtin = await saveWrapped(A, TA, { music: 'builtin', junk: 1 });
    expect(extraOf(builtin.body).wrapped).toEqual({ music: 'builtin' });
    expect(extraOf(builtin.body).theme).toBe('solari');

    // the public bundle carries it to every viewer
    const pub = await X.get<{ settings: TournamentSettings }>(`/api/tournament?slug=${encodeURIComponent(TAslug)}`);
    expect(pub.status).toBe(200);
    expect(extraOf(pub.body.settings).wrapped).toEqual({ music: 'builtin' });
    expect(extraOf(pub.body.settings).theme).toBe('solari');
  });

  it('refuses bad values, other tournaments’ tracks and tracks never uploaded', async () => {
    const otherUrl = ((await upload(B, TB, m4a(`other-${Date.now()}`))).body as Stored).url;
    for (const bad of [
      'builtin',
      { music: 'loud' },
      { music: { url: 'https://evil.example/a.mp3' } },
      { music: { url: otherUrl } },
      { music: { url: `/api/tournaments/${TA}/wrapped/music/${'b'.repeat(40)}.mp3` } },
    ]) {
      const r = await saveWrapped(A, TA, bad);
      expect(r.status, JSON.stringify(bad)).toBe(400);
    }
    // not an admin: 403
    expect((await saveWrapped(B, TA, { music: 'off' })).status).toBe(403);
    expect((await saveWrapped(X, TA, { music: 'off' })).status).toBe(401);
  });
});
