/**
 * Link preview images (worker/routes/og.ts, src/lib/og/contract.ts) against wrangler dev: who may
 * upload, what is refused (type sniffing, size, dimensions, inputs, summary), the
 * `extra_settings.og` merge (next to the theme, never forged through the settings PATCH, dropped on
 * duplicate), and serving: stored vs fallback, private tournaments, `?v=` caching, HEAD, 404s.
 *
 * Writes only under og/<tournament id>/ in R2 for tournaments created here, plus one image of the
 * fixture tournament TA (the co-admin check).
 */
import { createHash } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import type { TournamentSettings } from '../../../src/types/database.types';
import type { TournamentBundle as Bundle } from '../../../src/types/tenancy';
import { BASE, anon, createTournament, fixtures, login, signUp, type ApiResult, type Client } from './harness';

type ErrorBody = { error: string; code: string };
type Entry = { hash: string; inputs: string; at: string; type: 'png' | 'jpeg'; summary?: string };
type UploadBody = { kind: string; entry: Entry; og: Record<string, Entry>; stored: boolean };

const sha1 = (b: Uint8Array) => createHash('sha1').update(b).digest('hex');

/** A PNG header with the given size (only the header is sniffed), padded to `bytes` with a tag. */
function png(w: number, h: number, tag: string, bytes = 2048): Uint8Array {
  const b = new Uint8Array(Math.max(bytes, 64));
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(b.buffer).setUint32(16, w);
  new DataView(b.buffer).setUint32(20, h);
  b.set(new TextEncoder().encode(tag).slice(0, b.length - 40), 40);
  return b;
}

function jpeg(w: number, h: number, tag: string, bytes = 2048): Uint8Array {
  const head = [0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x11, 0x08, h >> 8, h & 0xff, w >> 8, w & 0xff, 0x03];
  const b = new Uint8Array(Math.max(bytes, 64));
  b.set(head);
  b.set(new TextEncoder().encode(tag).slice(0, b.length - 40), 40);
  return b;
}

async function raw(c: Client, method: string, path: string, body?: Uint8Array, headers: Record<string, string> = {}): Promise<ApiResult<unknown> & { bytes: Uint8Array }> {
  const h: Record<string, string> = { ...headers };
  if (body !== undefined) h['content-type'] ??= 'image/png';
  if (c.cookie) h.cookie = c.cookie;
  const res = await fetch(BASE + path, { method, headers: h, body, redirect: 'manual' });
  const bytes = new Uint8Array(await res.arrayBuffer());
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    parsed = null;
  }
  return { status: res.status, body: parsed, headers: res.headers, bytes };
}

const INPUTS = '0123456789abcdef';
const put = (c: Client, t: string, kind: string, bytes: Uint8Array, q: Record<string, string> = { inputs: INPUTS }, type = 'image/png') =>
  raw(c, 'PUT', `/api/tournaments/${t}/og/${kind}?${new URLSearchParams(q)}`, bytes, { 'content-type': type });
const get = (path: string, headers: Record<string, string> = {}) => raw(anon(), 'GET', path, undefined, headers);
const settingsOf = async (c: Client, slug: string) => ((await c.get<Bundle>(`/api/tournament?slug=${slug}`)).body.settings as TournamentSettings);
const extraOf = (s: TournamentSettings) => (s.extra_settings ?? {}) as Record<string, unknown>;

let A: Client; // owns TA (public) and TP (private)
let B: Client; // owns TB
let C: Client; // owns the merge / duplicate tournaments (3 per account)
let D: Client; // owns a tournament with no images
let X: Client; // signed out
let TA: { id: string; slug: string };
let TP: { id: string; slug: string };
let TB: { id: string; slug: string };

beforeAll(async () => {
  [A, B, C, D] = await Promise.all([signUp('og-a'), signUp('og-b'), signUp('og-c'), signUp('og-d')]);
  X = anon();
  const ta = await createTournament(A, { is_public: true });
  TA = { id: ta.tournament.id, slug: ta.tournament.slug };
  const tp = await createTournament(A, { is_public: false });
  TP = { id: tp.tournament.id, slug: tp.tournament.slug };
  const tb = await createTournament(B, { is_public: true });
  TB = { id: tb.tournament.id, slug: tb.tournament.slug };
});

describe('upload', () => {
  it('owner / co-admin only', async () => {
    const img = png(1200, 630, 'who');
    expect((await put(X, TA.id, 'tournament', img)).status).toBe(401);
    expect((await put(B, TA.id, 'tournament', img)).status).toBe(403);
    expect((await put(A, TB.id, 'tournament', img)).status).toBe(403);
    // the fixture co-admin of the fixture tournament
    const coAdmin = await login(fixtures.A2);
    const r = await put(coAdmin, fixtures.TA.id, 'tournament', png(1200, 630, `coadmin-${Date.now()}`));
    expect(r.status).toBe(201);
  });

  it('stores the image and its entry; the same bytes again are not rewritten', async () => {
    const img = png(1200, 630, `store-${Date.now()}`);
    const r = await put(A, TA.id, 'tournament', img);
    expect(r.status).toBe(201);
    const body = r.body as UploadBody;
    expect(body.stored).toBe(true);
    expect(body.entry).toMatchObject({ hash: sha1(img), inputs: INPUTS, type: 'png' });
    expect(body.entry.summary).toBeUndefined();
    expect(body.og.tournament.hash).toBe(sha1(img));
    const again = await put(A, TA.id, 'tournament', img, { inputs: 'fedcba9876543210' });
    expect(again.status).toBe(200);
    expect((again.body as UploadBody).stored).toBe(false);
    expect((again.body as UploadBody).entry.inputs).toBe('fedcba9876543210');
    const og = extraOf(await settingsOf(A, TA.slug)).og as Record<string, Entry>;
    expect(og.tournament).toMatchObject({ hash: sha1(img), inputs: 'fedcba9876543210', type: 'png' });
  });

  it('sniffs the type: PNG and JPEG only, whatever the content-type says', async () => {
    const j = await put(A, TA.id, 'auction', jpeg(1200, 630, `jpeg-${Date.now()}`), { inputs: INPUTS }, 'application/octet-stream');
    expect(j.status).toBe(201);
    expect((j.body as UploadBody).entry.type).toBe('jpeg');
    const gif = new TextEncoder().encode('GIF89a' + 'x'.repeat(200));
    expect((await put(A, TA.id, 'auction', gif)).status).toBe(415);
    const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630"></svg>');
    expect((await put(A, TA.id, 'auction', svg, { inputs: INPUTS }, 'image/svg+xml')).status).toBe(415);
    expect((await put(A, TA.id, 'auction', new Uint8Array(0))).status).toBe(400);
  });

  it('size: at most 400 KB', async () => {
    expect((await put(A, TA.id, 'replay', png(1200, 630, 'big', 400 * 1024 + 1))).status).toBe(413);
    expect((await put(A, TA.id, 'replay', png(1200, 630, `max-${Date.now()}`, 400 * 1024))).status).toBe(201);
  });

  it('dimensions: exactly 1200x630', async () => {
    for (const [w, h] of [[1200, 600], [1080, 1920], [630, 1200], [2400, 1260]]) {
      const r = await put(A, TA.id, 'tournament', png(w, h, 'dims'));
      expect(r.status).toBe(422);
      expect((r.body as ErrorBody).code).toBe('invalid_dimensions');
    }
    expect((await put(A, TA.id, 'tournament', jpeg(1200, 631, 'dims'))).status).toBe(422);
  });

  it('inputs, kind and summary are checked', async () => {
    const img = png(1200, 630, 'q');
    expect((await put(A, TA.id, 'tournament', img, {})).status).toBe(400);
    expect((await put(A, TA.id, 'tournament', img, { inputs: 'NOT-HEX!' })).status).toBe(400);
    expect((await put(A, TA.id, 'banner', img)).status).toBe(404);
    expect((await put(A, TA.id, 'tournament', img, { inputs: INPUTS, summary: 'only for wrapped' })).status).toBe(400);
    const long = await put(A, TA.id, 'wrapped', img, { inputs: INPUTS, summary: 'x'.repeat(161) });
    expect(long.status).toBe(400);
    expect((long.body as ErrorBody).code).toBe('invalid_summary');
  });

  it('wrapped keeps a summary; a later upload without one removes it', async () => {
    const summary = 'Rahul Raj K to Switch FC for 540 · Switch FC spent 940';
    const r = await put(A, TA.id, 'wrapped', png(1200, 630, `w1-${Date.now()}`), { inputs: INPUTS, summary });
    expect(r.status).toBe(201);
    expect((r.body as UploadBody).entry.summary).toBe(summary);
    expect((extraOf(await settingsOf(X, TA.slug)).og as Record<string, Entry>).wrapped.summary).toBe(summary);
    const r2 = await put(A, TA.id, 'wrapped', png(1200, 630, `w2-${Date.now()}`), { inputs: INPUTS });
    expect((r2.body as UploadBody).entry.summary).toBeUndefined();
    expect((extraOf(await settingsOf(X, TA.slug)).og as Record<string, Entry>).wrapped.summary).toBeUndefined();
  });
});

describe('extra_settings.og merge', () => {
  it('sits next to the theme; the settings PATCH can neither forge nor drop it', async () => {
    const t = await createTournament(C, { is_public: true });
    expect((await C.patch(`/api/tournaments/${t.tournament.id}/settings`, { theme: 'solari' })).status).toBe(200);
    const img = png(1200, 630, `merge-${Date.now()}`);
    await put(C, t.tournament.id, 'tournament', img);
    await put(C, t.tournament.id, 'auction', jpeg(1200, 630, `merge-j-${Date.now()}`));
    let extra = extraOf(await settingsOf(C, t.tournament.slug));
    expect(extra.theme).toBe('solari');
    expect(Object.keys(extra.og as object).sort()).toEqual(['auction', 'tournament']);

    // a theme save and a forged og entry: the theme changes, og stays the server's
    const forged = { tournament: { hash: 'b'.repeat(40), inputs: 'ffffffff', at: 'x', type: 'png' } };
    const r = await C.patch<TournamentSettings>(`/api/tournaments/${t.tournament.id}/settings`, { theme: 'tinker', extra_settings: { og: forged } });
    expect(r.status).toBe(200);
    extra = extraOf(r.body);
    expect(extra.theme).toBe('tinker');
    expect((extra.og as Record<string, Entry>).tournament.hash).toBe(sha1(img));
    // og: null does not wipe it either
    await C.patch(`/api/tournaments/${t.tournament.id}/settings`, { extra_settings: { og: null } });
    extra = extraOf(await settingsOf(C, t.tournament.slug));
    expect((extra.og as Record<string, Entry>).tournament.hash).toBe(sha1(img));
  });

  it('a duplicate does not inherit the images', async () => {
    const t = await createTournament(C, { is_public: true });
    await put(C, t.tournament.id, 'tournament', png(1200, 630, `dup-${Date.now()}`));
    const copy = await C.post<Bundle>(`/api/tournaments/${t.tournament.id}/duplicate`, { name: `Copy ${Date.now()}`, reset_pool: false });
    expect(copy.status).toBe(201);
    expect(extraOf(copy.body.settings as TournamentSettings).og).toBeUndefined();
  });
});

describe('serve', () => {
  let stored: Uint8Array;
  let hash: string;
  beforeAll(async () => {
    stored = png(1200, 630, `serve-${Date.now()}`, 4096);
    hash = ((await put(A, TA.id, 'replay', stored)).body as UploadBody).entry.hash;
  });

  it('a public tournament with an image: that image, long cache with the matching ?v=', async () => {
    const r = await get(`/og/t/${TA.slug}/replay.png?v=${hash}`);
    expect(r.status).toBe(200);
    expect(Buffer.from(r.bytes).equals(Buffer.from(stored))).toBe(true);
    expect(r.headers.get('content-type')).toBe('image/png');
    expect(r.headers.get('x-og-source')).toBe('stored');
    expect(r.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
    expect(r.headers.get('etag')).toBe(`"${hash}"`);
    // edge-cached copy: same answer, same Cache-Control for the platform
    const again = await get(`/og/t/${TA.slug}/replay.png?v=${hash}`);
    expect(again.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
    expect(Buffer.from(again.bytes).equals(Buffer.from(stored))).toBe(true);
    // a 12-char prefix is the same version
    expect((await get(`/og/t/${TA.slug}/replay.png?v=${hash.slice(0, 12)}`)).headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
    // conditional request
    expect((await get(`/og/t/${TA.slug}/replay.png?v=${hash}`, { 'if-none-match': `"${hash}"` })).status).toBe(304);
  });

  it('without ?v= or with another one: short cache', async () => {
    const other = await get(`/og/t/${TA.slug}/replay.png?v=${'c'.repeat(40)}`);
    expect(other.status).toBe(200);
    expect(other.headers.get('x-og-source')).toBe('stored');
    expect(other.headers.get('cache-control')).toBe('public, max-age=300');
  });

  it('JPEG images keep their type', async () => {
    const j = jpeg(1200, 630, `serve-j-${Date.now()}`);
    const h = ((await put(A, TA.id, 'auction', j, { inputs: INPUTS }, 'image/jpeg')).body as UploadBody).entry.hash;
    const r = await get(`/og/t/${TA.slug}/auction.png?v=${h}`);
    expect(r.headers.get('content-type')).toBe('image/jpeg');
    expect(Buffer.from(r.bytes).equals(Buffer.from(j))).toBe(true);
  });

  it('no image, unknown slug: the fallback image, short cache', async () => {
    const t = await createTournament(D, { is_public: true });
    for (const path of [`/og/t/${t.tournament.slug}/wrapped.png?v=0`, `/og/t/no-such-cup-${Date.now()}/tournament.png`]) {
      const r = await get(path);
      expect(r.status).toBe(200);
      expect(['fallback', 'builtin']).toContain(r.headers.get('x-og-source'));
      expect(r.headers.get('content-type')).toMatch(/^image\//);
      expect(r.headers.get('cache-control')).toBe('public, max-age=120');
      expect(r.bytes.length).toBeGreaterThan(50);
    }
  });

  it('a private tournament always gets the fallback, even with the right ?v=', async () => {
    const img = png(1200, 630, `private-${Date.now()}`);
    const r = await put(A, TP.id, 'tournament', img);
    expect(r.status).toBe(201);
    const h = (r.body as UploadBody).entry.hash;
    for (const viewer of [X, A]) {
      const s = await raw(viewer, 'GET', `/og/t/${TP.slug}/tournament.png?v=${h}`);
      expect(s.status).toBe(200);
      expect(['fallback', 'builtin']).toContain(s.headers.get('x-og-source'));
      expect(Buffer.from(s.bytes).equals(Buffer.from(img))).toBe(false);
      expect(s.headers.get('cache-control')).toBe('public, max-age=120');
    }
  });

  it('HEAD, unknown kinds and paths', async () => {
    const h = await raw(X, 'HEAD', `/og/t/${TA.slug}/replay.png?v=${hash}`);
    expect(h.status).toBe(200);
    expect(h.bytes.length).toBe(0);
    expect(h.headers.get('content-type')).toBe('image/png');
    expect((await get(`/og/t/${TA.slug}/banner.png`)).status).toBe(404);
    expect((await get(`/og/t/${TA.slug}/replay.jpg`)).status).toBe(404);
    expect((await raw(X, 'POST', `/og/t/${TA.slug}/replay.png`, new Uint8Array(4))).status).toBe(405);
  });
});
