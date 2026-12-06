/**
 * Link preview images (worker/routes/og.ts, worker/og/**, src/lib/og/contract.ts) against wrangler
 * dev, with the fake Browser Run (fakeRenderer.ts, OG_RENDER_MOCK) standing in for the browser:
 *   - serving: a request with no image for the current hash draws it (once, however many ask at
 *     the same time), stores it and serves it immutable for the matching `?v=`; a failed or
 *     over-quota render serves the fallback (or the previous image) for 60 s and stores nothing;
 *     private / unknown tournaments always get the fallback and are never drawn; HEAD, 404s;
 *   - the card page /og/card/<slug>/<kind>;
 *   - freshness: a settings edit changes the page's `?v=` and pre-warms the new image; the auction
 *     completing pre-warms the Wrapped card and its description; the cron draws stale kinds;
 *   - the organiser endpoints (status, refresh);
 *   - the earlier in-browser upload (kept): who may upload, what is refused, the extra_settings.og merge.
 *
 * Writes only under og/<tournament id>/ in R2 for tournaments created here, plus one image of the
 * fixture tournament TA (the co-admin check).
 */
import { createHash } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import type { TournamentSettings } from '../../../src/types/database.types';
import type { TournamentBundle as Bundle } from '../../../src/types/tenancy';
import { inject } from 'vitest';
import { BASE, addPlayer, addTeamWithCaptain, anon, createTournament, fixtures, login, signUp, type ApiResult, type Client } from './harness';
import type { FakeRenderCall, FakeRenderMode } from './fakeRenderer';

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
let D: Client; // owns tournaments drawn by the server
let E: Client; // more of them (3 tournaments per account)
let F: Client;
let X: Client; // signed out
let TA: { id: string; slug: string };
let TP: { id: string; slug: string };
let TB: { id: string; slug: string };

beforeAll(async () => {
  [A, B, C, D, E, F] = await Promise.all([signUp('og-a'), signUp('og-b'), signUp('og-c'), signUp('og-d'), signUp('og-e'), signUp('og-f')]);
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
  // Private tournaments: the server never draws them, so its renders cannot replace these uploads.
  it('sits next to the theme; the settings PATCH can neither forge nor drop it', async () => {
    const t = await createTournament(C, { is_public: false });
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
    const t = await createTournament(C, { is_public: false });
    await put(C, t.tournament.id, 'tournament', png(1200, 630, `dup-${Date.now()}`));
    const copy = await C.post<Bundle>(`/api/tournaments/${t.tournament.id}/duplicate`, { name: `Copy ${Date.now()}`, reset_pool: false });
    expect(copy.status).toBe(201);
    expect(extraOf(copy.body.settings as TournamentSettings).og).toBeUndefined();
  });
});


/* ------------------------------------------------------------------------------ server rendering */

const RENDER: string = inject('renderBase');
const setMode = (mode: FakeRenderMode, delayMs = 0) =>
  fetch(`${RENDER}/__mode`, { method: 'POST', body: JSON.stringify({ mode, delayMs }) }).then(r => r.text());
const renderCalls = async (tournamentId: string): Promise<FakeRenderCall[]> =>
  ((await (await fetch(`${RENDER}/__calls`)).json()) as { calls: FakeRenderCall[] }).calls.filter(c => c.tournamentId === tournamentId);
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
async function until<T>(what: string, fn: () => Promise<T | null | undefined | false>, ms = 25_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(300);
  }
}

/** The og:image of a page and its `?v=`. */
async function ogImageOf(path: string): Promise<{ url: string; v: string; type: string; description: string }> {
  const html = await (await fetch(BASE + path)).text();
  const meta = (k: string) => new RegExp(`<meta property="${k}" content="([^"]*)"`).exec(html)?.[1] ?? '';
  const url = meta('og:image').replace(/&amp;/g, '&');
  return { url, v: new URL(url).searchParams.get('v') ?? '', type: meta('og:image:type'), description: meta('og:description') };
}

type Status = { visible: boolean; kinds: { kind: string; effective: string; hash: string; upToDate: boolean; at: string | null; type: string | null; path: string }[] };
const statusOf = async (c: Client, id: string) => (await c.get<Status>(`/api/tournaments/${id}/og`)).body;

describe('server rendering: serving', () => {
  it('no image for the hash: drawn now, stored, served immutable; then served from storage', async () => {
    await setMode('ok');
    const t = await createTournament(D, { is_public: true, name: `Drawn Cup ${Date.now()}` });
    const id = t.tournament.id;
    const slug = t.tournament.slug;
    const page = await ogImageOf(`/t/${slug}`);
    expect(page.url).toBe(`${BASE}/og/t/${slug}/tournament.png?v=${page.v}`);
    expect(page.v).toMatch(/^[0-9a-f]{16}$/);

    const r = await get(`/og/t/${slug}/tournament.png?v=${page.v}`);
    expect(r.status).toBe(200);
    expect(r.headers.get('x-og-source')).toBe('rendered');
    expect(r.headers.get('content-type')).toBe('image/png');
    expect(r.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
    const calls = await renderCalls(id);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ kind: 'tournament', hash: page.v });
    // the card the browser was given: this tournament, in the default theme, waiting for the ready flag
    expect(calls[0].html).toContain(t.tournament.name);
    expect(calls[0].html).toContain('data-theme="deadline-day"');
    expect(calls[0].html).toContain('__ogReady');
    expect(Buffer.from(r.bytes).toString('latin1')).toContain(`${id}:tournament:${page.v}`);
    expect(r.headers.get('etag')).toBe(`"${sha1(r.bytes)}"`);

    // the same bytes again from R2 (another cache key: a 12-character prefix of the hash), no new render
    const again = await get(`/og/t/${slug}/tournament.png?v=${page.v.slice(0, 12)}`);
    expect(again.headers.get('x-og-source')).toBe('stored');
    expect(again.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
    expect(Buffer.from(again.bytes).equals(Buffer.from(r.bytes))).toBe(true);
    // an old or missing `v`: the current image, short cache
    const old = await get(`/og/t/${slug}/tournament.png?v=${'c'.repeat(16)}`);
    expect(old.headers.get('x-og-source')).toBe('stored');
    expect(old.headers.get('cache-control')).toBe('public, max-age=300');
    expect((await get(`/og/t/${slug}/tournament.png`)).headers.get('cache-control')).toBe('public, max-age=300');
    expect(await renderCalls(id)).toHaveLength(1);
    // conditional request
    expect((await get(`/og/t/${slug}/tournament.png?v=${page.v.slice(0, 10)}`, { 'if-none-match': `"${sha1(r.bytes)}"` })).status).toBe(304);

    // wrapped and replay before any sale serve the tournament card (no separate render)
    const w = await get(`/og/t/${slug}/wrapped.png?v=${page.v}`);
    expect(w.headers.get('x-og-source')).toBe('stored');
    expect(Buffer.from(w.bytes).equals(Buffer.from(r.bytes))).toBe(true);
    expect((await ogImageOf(`/t/${slug}/replay`)).v).toBe(page.v);
    expect(await renderCalls(id)).toHaveLength(1);

    // the organiser's status agrees; the meta tags carry the stored type
    const st = await statusOf(D, id);
    expect(st.visible).toBe(true);
    expect(st.kinds.find(k => k.kind === 'tournament')).toMatchObject({ hash: page.v, upToDate: true, type: 'png', path: `/og/t/${slug}/tournament.png?v=${page.v}` });
    expect(st.kinds.find(k => k.kind === 'wrapped')).toMatchObject({ effective: 'tournament', hash: page.v, upToDate: true });
    expect(st.kinds.find(k => k.kind === 'auction')?.upToDate).toBe(false);
    const og = extraOf(await settingsOf(D, slug)).og as Record<string, Entry>;
    expect(og.tournament).toMatchObject({ inputs: page.v, hash: sha1(r.bytes), type: 'png' });
  });

  it('several requests at once start one render', async () => {
    await setMode('ok', 1500);
    const t = await createTournament(D, { is_public: true });
    const { v } = await ogImageOf(`/t/${t.tournament.slug}/auction`);
    // different cache keys, so none is answered by the edge copy of another
    const results = await Promise.all(['', '&a=1', '&b=2'].map((q, i) => get(`/og/t/${t.tournament.slug}/auction.png?v=${v.slice(0, 16 - i)}${q}`)));
    for (const r of results) {
      expect(r.status).toBe(200);
      expect(['rendered', 'stored']).toContain(r.headers.get('x-og-source'));
    }
    const calls = await renderCalls(t.tournament.id);
    expect(calls.map(c => c.kind)).toEqual(['auction']);
    await setMode('ok');
  });

  it('a failed render: the fallback for 60 s, nothing stored; the next request draws it', async () => {
    await setMode('fail');
    const t = await createTournament(D, { is_public: true });
    const { v } = await ogImageOf(`/t/${t.tournament.slug}`);
    const r = await get(`/og/t/${t.tournament.slug}/tournament.png?v=${v}`);
    expect(r.status).toBe(200);
    expect(['fallback', 'builtin']).toContain(r.headers.get('x-og-source'));
    expect(r.headers.get('x-og-render')).toBe('failed');
    expect(r.headers.get('cache-control')).toBe('public, max-age=60');
    expect(r.headers.get('content-type')).toMatch(/^image\//);
    const st = await statusOf(D, t.tournament.id);
    expect(st.kinds.find(k => k.kind === 'tournament')).toMatchObject({ upToDate: false, at: null });
    expect(extraOf(await settingsOf(D, t.tournament.slug)).og).toBeUndefined();

    await setMode('ok');
    const ok = await get(`/og/t/${t.tournament.slug}/tournament.png?v=${v.slice(0, 15)}`);
    expect(ok.headers.get('x-og-source')).toBe('rendered');
  });

  it('over the daily quota (429): the fallback, nothing stored; a JPEG render keeps its type', async () => {
    await setMode('quota');
    const t = await createTournament(E, { is_public: true });
    const { v } = await ogImageOf(`/t/${t.tournament.slug}`);
    const r = await get(`/og/t/${t.tournament.slug}/tournament.png?v=${v}`);
    expect(['fallback', 'builtin']).toContain(r.headers.get('x-og-source'));
    expect(r.headers.get('x-og-render')).toBe('quota');
    expect(r.headers.get('cache-control')).toBe('public, max-age=60');
    expect((await statusOf(E, t.tournament.id)).kinds[0].upToDate).toBe(false);
    // the renderer waits before trying again (3 s with the test renderer, an hour or the next UTC day for real)
    await setMode('jpeg');
    const held = await get(`/og/t/${t.tournament.slug}/tournament.png?v=${v.slice(0, 15)}`);
    expect(held.headers.get('x-og-render')).toBe('quota');
    await sleep(3500);
    const j = await get(`/og/t/${t.tournament.slug}/tournament.png?v=${v.slice(0, 14)}`);
    expect(j.headers.get('x-og-source')).toBe('rendered');
    expect(j.headers.get('content-type')).toBe('image/jpeg');
    expect((await statusOf(E, t.tournament.id)).kinds[0]).toMatchObject({ upToDate: true, type: 'jpeg' });
    await setMode('ok');
  });

  it('private, disabled-like and unknown tournaments: always the fallback, never drawn', async () => {
    await setMode('ok');
    const t = await createTournament(E, { is_public: false });
    const before = await renderCalls(t.tournament.id);
    for (const path of [`/og/t/${t.tournament.slug}/tournament.png?v=0`, `/og/t/${t.tournament.slug}/auction.png`, `/og/t/no-such-cup-${Date.now()}/tournament.png`]) {
      const r = await get(path);
      expect(r.status).toBe(200);
      expect(['fallback', 'builtin']).toContain(r.headers.get('x-og-source'));
      expect(r.headers.get('cache-control')).toBe('public, max-age=120');
    }
    expect((await get(`/og/card/${t.tournament.slug}/tournament`)).status).toBe(404);
    // its settings edits never draw either
    expect((await E.patch(`/api/tournaments/${t.tournament.id}/settings`, { theme: 'tinker' })).status).toBe(200);
    await sleep(7000);
    expect(await renderCalls(t.tournament.id)).toEqual(before);
    // and the refresh refuses
    const refused = await E.post<ErrorBody>(`/api/tournaments/${t.tournament.id}/og/refresh`, {});
    expect(refused.status).toBe(409);
    expect(refused.body.code).toBe('og_private');
  });

  it('HEAD, unknown kinds and paths', async () => {
    const t = await createTournament(E, { is_public: true });
    const { v } = await ogImageOf(`/t/${t.tournament.slug}`);
    const h = await raw(X, 'HEAD', `/og/t/${t.tournament.slug}/tournament.png?v=${v}`);
    expect(h.status).toBe(200);
    expect(h.bytes.length).toBe(0);
    expect(h.headers.get('content-type')).toBe('image/png');
    expect((await get(`/og/t/${t.tournament.slug}/banner.png`)).status).toBe(404);
    expect((await get(`/og/t/${t.tournament.slug}/tournament.jpg`)).status).toBe(404);
    expect((await raw(X, 'POST', `/og/t/${t.tournament.slug}/tournament.png`, new Uint8Array(4))).status).toBe(405);
  });
});

describe('server rendering: the card page', () => {
  it('HTML of the card, noindex, the tournament theme, escaped data', async () => {
    const t = await createTournament(F, { is_public: true, name: `<b>Bold</b> "Cup" ${Date.now()}`, venue_name: 'Turf & Co' });
    await F.patch(`/api/tournaments/${t.tournament.id}/settings`, { theme: 'solari' });
    const res = await fetch(`${BASE}/og/card/${t.tournament.slug}/tournament`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('text/html; charset=utf-8');
    expect(res.headers.get('x-robots-tag')).toBe('noindex, nofollow');
    expect(res.headers.get('x-og-kind')).toBe('tournament');
    const html = await res.text();
    expect(html).toContain('data-theme="solari"');
    expect(html).toContain('&lt;b&gt;Bold&lt;/b&gt; &quot;Cup&quot;');
    expect(html).not.toContain('<b>Bold</b>');
    expect(html).toContain('Turf &amp; Co');
    expect(html).toContain('fonts.googleapis.com');
    expect(html).toContain('.og-card');
    expect(res.headers.get('x-og-hash')).toBe((await ogImageOf(`/t/${t.tournament.slug}`)).v);
  });
});

describe('server rendering: freshness', () => {
  it('a settings edit changes the `?v=` and pre-warms the new image', async () => {
    await setMode('ok');
    const t = await createTournament(F, { is_public: true });
    const id = t.tournament.id;
    const slug = t.tournament.slug;
    const first = await ogImageOf(`/t/${slug}`);
    expect((await get(`/og/t/${slug}/tournament.png?v=${first.v}`)).headers.get('x-og-source')).toBe('rendered');

    expect((await F.patch(`/api/tournaments/${id}/settings`, { theme: 'tinker' })).status).toBe(200);
    const next = await until('a new ?v=', async () => {
      const p = await ogImageOf(`/t/${slug}?n=${Date.now()}`);
      return p.v !== first.v ? p : null;
    });
    // pre-warm: drawn in the background, without any image request
    const call = await until('the pre-warm render', async () => (await renderCalls(id)).find(c => c.hash === next.v && c.kind === 'tournament'));
    expect(call.html).toContain('data-theme="tinker"');
    await until('stored', async () => (await statusOf(F, id)).kinds.find(k => k.kind === 'tournament' && k.hash === next.v && k.upToDate));
    const served = await get(`/og/t/${slug}/tournament.png?v=${next.v}`);
    expect(served.headers.get('x-og-source')).toBe('stored');
    expect(served.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');

    // a team: the tournament card shows the count, so the hash moves again (and is pre-warmed)
    const team = await F.post<{ id: string }>('/api/teams', { tournament_id: id, name: 'Fresh Strikers' });
    expect(team.status).toBe(201);
    const third = await until('?v= after a new team', async () => {
      const p = await ogImageOf(`/t/${slug}?m=${Date.now()}`);
      return p.v !== next.v ? p : null;
    });
    await until('the team pre-warm render', async () => (await renderCalls(id)).find(c => c.hash === third.v));
    // nothing drawn twice
    const hashes = (await renderCalls(id)).map(c => `${c.kind}:${c.hash}`);
    expect(new Set(hashes).size).toBe(hashes.length);
  });

  it('the auction completing pre-warms the Wrapped card; its page shows the top signing', async () => {
    await setMode('ok');
    const owner = await signUp('og-auction');
    const bundle = await createTournament(owner, { is_public: true });
    const T = bundle.tournament.id;
    const slug = bundle.tournament.slug;
    const a = await addTeamWithCaptain(owner, T, 'Wrap Lions');
    await addTeamWithCaptain(owner, T, 'Wrap Tigers');
    const p1 = await addPlayer(owner, T, 'Og Star');
    const cmd = (op: string, body: Record<string, unknown> = {}) => owner.post<Record<string, unknown>>(`/api/tournaments/${T}/auction/${op}`, body);
    const n = await cmd('nominate', { player_id: p1.id });
    expect(n.status, JSON.stringify(n.body)).toBe(200);
    const price = Number(n.body.starting_bid);
    expect((await a.captain.post(`/api/tournaments/${T}/auction/bid`, { player_id: p1.id, team_id: a.team.id, amount: price })).status).toBe(200);
    expect((await cmd('sell', { player_id: p1.id })).status).toBe(200);
    expect((await cmd('status', { status: 'completed' })).status).toBe(200);

    const wrapped = await ogImageOf(`/t/${slug}/wrapped`);
    expect(wrapped.description).toBe(`Og Star to Wrap Lions for ${price} · Wrap Lions spent ${price}`);
    const tournamentV = (await ogImageOf(`/t/${slug}`)).v;
    expect(wrapped.v).not.toBe(tournamentV);
    const call = await until('the wrapped pre-warm', async () => (await renderCalls(T)).find(c => c.kind === 'wrapped' && c.hash === wrapped.v));
    expect(call.html).toContain('Og Star');
    expect(call.html).toContain('Auction Wrapped');
    await until('auction and replay drawn too', async () => {
      const kinds = new Set((await renderCalls(T)).map(c => c.kind));
      return kinds.has('auction') && kinds.has('replay');
    });
    const auctionCall = (await renderCalls(T)).find(c => c.kind === 'auction')!;
    expect(auctionCall.html).toContain('Auction results');
    expect(auctionCall.html).toContain('1 player sold');
  });

  it('the cron draws stale kinds of public tournaments, a bounded number per run', async () => {
    await setMode('ok');
    const owner = await signUp('og-cron');
    const t = await createTournament(owner, { is_public: true });
    expect(await renderCalls(t.tournament.id)).toHaveLength(0);
    const res = await fetch(`${BASE}/cdn-cgi/local/scheduled?cron=${encodeURIComponent('*/30 * * * *')}`);
    expect(res.status).toBe(200);
    await until('the cron render', async () => (await renderCalls(t.tournament.id)).find(c => c.kind === 'tournament'));
    // an applicable kind only (no auction yet: tournament and auction cards), each once
    const kinds = (await renderCalls(t.tournament.id)).map(c => c.kind).sort();
    expect(kinds).toEqual(['auction', 'tournament']);
  });
});

describe('server rendering: organiser endpoints', () => {
  it('status and refresh: owner / co-admin only; refresh draws again now', async () => {
    await setMode('ok');
    const t = await createTournament(F, { is_public: true });
    const id = t.tournament.id;
    expect((await X.get(`/api/tournaments/${id}/og`)).status).toBe(401);
    expect((await B.get(`/api/tournaments/${id}/og`)).status).toBe(403);
    expect((await B.post(`/api/tournaments/${id}/og/refresh`, {})).status).toBe(403);
    const st = await statusOf(F, id);
    expect(st.kinds.map(k => k.kind)).toEqual(['tournament', 'auction', 'wrapped', 'replay', 'fund']);
    const r = await F.post<Status & { results: { kind: string; ok: boolean }[]; done: boolean }>(`/api/tournaments/${id}/og/refresh`, { force: true });
    expect(r.status).toBe(200);
    expect(r.body.done).toBe(true);
    expect(r.body.results.map(x => [x.kind, x.ok])).toEqual([
      ['tournament', true],
      ['auction', true],
    ]);
    expect(r.body.kinds.find(k => k.kind === 'tournament')?.upToDate).toBe(true);
    // forced: drawn again even though up to date
    const again = await F.post<{ results: { kind: string }[] }>(`/api/tournaments/${id}/og/refresh`, { force: true });
    expect(again.body.results).toHaveLength(2);
    expect((await renderCalls(id)).length).toBeGreaterThanOrEqual(4);
  });
});
