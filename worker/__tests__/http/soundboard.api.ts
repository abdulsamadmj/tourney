/**
 * Soundboard (worker/routes/soundboard.ts, contract src/lib/soundboard/types.ts) against wrangler
 * dev: who may search, store, configure and press; what is refused; how sounds are served; and
 * what a press sends to open screens. myinstants is the local fake (fakeMyinstants.ts,
 * MYINSTANTS_BASE), never the real site.
 *
 * Actors: A owns TA (public), A2 co-admin of TA, B owns TB (private), CA / CB captains, P platform
 * admin (no tournaments), X signed out. Writes only under soundboard/<TA>/ and soundboard/<TB>/ in
 * R2 and to tournaments created here; TA's soundboard is removed again at the end. No live auction.
 */
import { createHash } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import type { TournamentSettings } from '../../../src/types/database.types';
import type { TournamentBundle } from '../../../src/types/tenancy';
import type { SfxMessage, SoundSearchResult, SoundboardConfig } from '../../../src/lib/soundboard/types';
import { PAD_HOTKEYS } from '../../../src/lib/soundboard/types';
import {
  BASE,
  type ApiResult,
  type Client,
  addTeamWithCaptain,
  anon,
  captain,
  createTournament,
  fixtures as F,
  login,
  platformAdmin,
  signUp,
} from './harness';
import { fakeMp3, type MyinstantsRequest } from './fakeMyinstants';

const MYINSTANTS: string = inject('myinstantsBase');
const TA = F.TA.id;
const TB = F.TB.id;

let A: Client;
let A2: Client;
let B: Client;
let CA: Client;
let CB: Client;
let P: Client;
let X: Client;

type Stored = { url: string; bytes: number; stored: boolean };
type ErrorBody = { error: string; code: string };
type PlayBody = { ok: true; broadcast: boolean; sent: number; url: string; volume: number };

const sha1 = (b: Uint8Array) => createHash('sha1').update(b).digest('hex');
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 1, 2, 3, 4]);
const OGG = new TextEncoder().encode('OggS\u0000\u0002vorbis-ish test bytes');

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

const upload = (c: Client, t: string, bytes: Uint8Array, type = 'audio/mpeg') => raw(c, 'POST', `/api/tournaments/${t}/soundboard/sounds`, bytes, { 'content-type': type });
const importSound = (c: Client, t: string, url: unknown) => c.post<Stored & ErrorBody>(`/api/tournaments/${t}/soundboard/import`, { url });
const search = (c: Client, q: string, page?: number) =>
  c.get<SoundSearchResult & ErrorBody>(`/api/soundboard/search?q=${encodeURIComponent(q)}${page === undefined ? '' : `&page=${page}`}`);
const saveBoard = (c: Client, t: string, body: unknown) => c.patch<TournamentSettings & ErrorBody>(`/api/tournaments/${t}/settings`, body);
const play = (c: Client, t: string, padId: string) => c.post<PlayBody & ErrorBody>(`/api/tournaments/${t}/soundboard/play`, { pad_id: padId });
const boardOf = (s: TournamentSettings | undefined) => (s?.extra_settings as Record<string, unknown> | undefined)?.soundboard as SoundboardConfig | undefined;
const myinstantsRequests = async () => (await fetch(`${MYINSTANTS}/__requests`)).json() as Promise<MyinstantsRequest[]>;

beforeAll(async () => {
  [A, A2, B, P] = await Promise.all([login(F.A), login(F.A2), login(F.B), platformAdmin()]);
  CA = await captain(F.captainA.inviteToken);
  CB = await captain(F.captainB.inviteToken);
  X = anon();
});

afterAll(async () => {
  await saveBoard(A, TA, { soundboard: null });
});

/* ------------------------------------------------------------------------ upload and serve */

describe('upload', () => {
  it('signed out 401, captain 403, organiser of another tournament 403', async () => {
    const mp3 = fakeMp3('who');
    expect((await upload(X, TA, mp3)).status).toBe(401);
    expect((await upload(CA, TA, mp3)).status).toBe(403);
    expect((await upload(B, TA, mp3)).status).toBe(403);
    expect((await upload(A, TB, mp3)).status).toBe(403);
  });

  it('owner and co-admin store mp3 / ogg / wav under the content hash; the same bytes again are not rewritten', async () => {
    const mp3 = fakeMp3(`owner-${Date.now()}`);
    const r = await upload(A, TA, mp3);
    expect(r.status).toBe(201);
    expect(r.body).toEqual({ url: `/api/tournaments/${TA}/soundboard/sounds/${sha1(mp3)}.mp3`, bytes: mp3.length, stored: true });
    const again = await upload(A2, TA, mp3);
    expect(again.status).toBe(200);
    expect(again.body).toMatchObject({ url: (r.body as Stored).url, stored: false });

    const ogg = await upload(A2, TA, OGG, 'audio/ogg');
    expect(ogg.status).toBe(201);
    expect((ogg.body as Stored).url).toMatch(/\.ogg$/);
    const wav = new Uint8Array([...new TextEncoder().encode('RIFF'), 36, 0, 0, 0, ...new TextEncoder().encode('WAVEfmt '), ...new Uint8Array(24)]);
    const w = await upload(P, TA, wav, 'audio/wav');
    expect(w.status).toBe(201);
    expect((w.body as Stored).url).toMatch(/\.wav$/);
  });

  it('refuses what is not audio (415), over 1 MB (413) and empty (400), whatever the content type says', async () => {
    expect((await upload(A, TA, PNG, 'audio/mpeg')).status).toBe(415);
    expect((await upload(A, TA, new TextEncoder().encode('<html>hi</html>'), 'audio/mpeg')).status).toBe(415);
    expect((await upload(A, TA, fakeMp3('big', 1_000_001))).status).toBe(413);
    expect((await upload(A, TA, fakeMp3('fits', 1_000_000))).status).toBe(201);
    expect((await upload(A, TA, new Uint8Array(0))).status).toBe(400);
  });
});

describe('serve', () => {
  let publicUrl: string;
  let privateUrl: string;
  const bytes = fakeMp3(`serve-${Date.now()}`, 4096);
  beforeAll(async () => {
    publicUrl = ((await upload(A, TA, bytes)).body as Stored).url;
    privateUrl = ((await upload(B, TB, bytes)).body as Stored).url;
  });

  it('public tournament: anyone gets the bytes, immutable, with the sniffed type', async () => {
    for (let i = 0; i < 2; i++) {
      const r = await raw(X, 'GET', publicUrl);
      expect(r.status).toBe(200);
      expect(Buffer.from(r.bytes).equals(Buffer.from(bytes))).toBe(true);
      expect(r.headers.get('content-type')).toBe('audio/mpeg');
      expect(r.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
      expect(r.headers.get('x-content-type-options')).toBe('nosniff');
    }
  });

  it('answers byte ranges (Safari audio)', async () => {
    const r = await raw(X, 'GET', publicUrl, undefined, { range: 'bytes=0-9' });
    expect(r.status).toBe(206);
    expect(r.bytes.length).toBe(10);
    expect(Buffer.from(r.bytes).equals(Buffer.from(bytes.subarray(0, 10)))).toBe(true);
  });

  it('private tournament: members and captains only, 404 for everyone else', async () => {
    expect((await raw(X, 'GET', privateUrl)).status).toBe(404);
    expect((await raw(A, 'GET', privateUrl)).status).toBe(404);
    expect((await raw(B, 'GET', privateUrl)).status).toBe(200);
    const cb = await raw(CB, 'GET', privateUrl);
    expect(cb.status).toBe(200);
    expect(cb.headers.get('cache-control')).toMatch(/^private/);
  });

  it('unknown sound 404; names that are not <sha1>.<mp3|ogg|wav> are not routed', async () => {
    expect((await raw(X, 'GET', `/api/tournaments/${TA}/soundboard/sounds/${'0'.repeat(40)}.mp3`)).status).toBe(404);
    expect((await raw(X, 'GET', `/api/tournaments/${TA}/soundboard/sounds/../narration`)).status).toBe(404);
    expect((await raw(X, 'GET', `/api/tournaments/${TA}/soundboard/sounds/${'a'.repeat(40)}.exe`)).status).toBe(404);
  });
});

/* ------------------------------------------------------------------------ myinstants */

describe('search (fake myinstants)', () => {
  it('signed out 401; captain 403; an organiser without a tournament 403', async () => {
    expect((await search(X, 'meme')).status).toBe(401);
    expect((await search(CA, 'meme')).status).toBe(403);
    expect((await search(await signUp('sound-nobody'), 'meme')).status).toBe(403);
  });

  it('owner, co-admin and platform admin get the parsed page; a full page has more', async () => {
    for (const c of [A, A2, P]) {
      const r = await search(c, 'meme');
      expect(r.status).toBe(200);
      expect(r.body.page).toBe(1);
      expect(r.body.hasMore).toBe(true);
      expect(r.body.results).toHaveLength(36);
      expect(r.body.results[0]).toEqual({ title: 'FAAAH', url: 'https://www.myinstants.com/media/sounds/faaah.mp3', slug: 'faaah-63455' });
      expect(r.body.results.find(h => h.slug === 'bark-fart-38489')?.title).toBe('bark&fart');
    }
  });

  it('past the last page and no results: empty, no more; a short page has no more', async () => {
    expect((await search(A, 'meme', 2)).body).toEqual({ results: [], page: 2, hasMore: false });
    expect((await search(A, 'nothing-like-this')).body).toEqual({ results: [], page: 1, hasMore: false });
    const few = await search(A, 'few');
    expect(few.body.results).toHaveLength(3);
    expect(few.body.hasMore).toBe(false);
  });

  it('empty q is the trending list', async () => {
    const r = await search(A, '');
    expect(r.status).toBe(200);
    expect(r.body.results.length).toBe(36);
    expect((await myinstantsRequests()).some(q => q.path === '/en/index/in/')).toBe(true);
  });

  it('bad page 400; myinstants failing 502', async () => {
    expect((await search(A, 'meme', 0)).status).toBe(400);
    expect((await search(A, 'meme', 51)).status).toBe(400);
    const r = await search(A, 'broken');
    expect(r.status).toBe(502);
    expect(r.body.code).toBe('upstream_error');
  });

  it('sends only a plain User-Agent (no cookie, referrer or credentials) and caches a query at the edge', async () => {
    const q = `Cache Test ${Date.now()}`;
    await search(A, q);
    await search(A2, q.toUpperCase());
    const reqs = await myinstantsRequests();
    const mine = reqs.filter(r => r.path.includes(encodeURIComponent(q.toLowerCase()).replace(/%20/g, '+')));
    expect(mine).toHaveLength(1);
    for (const r of reqs) {
      expect(r.ua).toBe('TourneySoundboard/1.0');
      expect([r.cookie, r.referer, r.authorization]).toEqual([null, null, null]);
    }
  });
});

describe('import (fake myinstants)', () => {
  const src = (file: string) => `https://www.myinstants.com/media/sounds/${file}`;

  it('signed out 401, captain 403, other organiser 403', async () => {
    expect((await importSound(X, TA, src('faaah.mp3'))).status).toBe(401);
    expect((await importSound(CA, TA, src('faaah.mp3'))).status).toBe(403);
    expect((await importSound(B, TA, src('faaah.mp3'))).status).toBe(403);
  });

  it('stores the sound under its hash and serves the same bytes', async () => {
    const r = await importSound(A2, TA, src('faaah.mp3'));
    expect([200, 201]).toContain(r.status);
    const want = fakeMp3('sound:faaah.mp3', 2048);
    expect(r.body).toMatchObject({ url: `/api/tournaments/${TA}/soundboard/sounds/${sha1(want)}.mp3`, bytes: 2048 });
    const served = await raw(X, 'GET', r.body.url);
    expect(Buffer.from(served.bytes).equals(want)).toBe(true);
    // A redirect on the same host to another sound is followed.
    const hop = await importSound(A, TA, src('hop.mp3'));
    expect(hop.body.url).toBe(r.body.url);
  });

  it('only https://www.myinstants.com/media/sounds/ is fetched', async () => {
    for (const url of ['https://evil.example/media/sounds/faaah.mp3', 'http://www.myinstants.com/media/sounds/faaah.mp3', `${MYINSTANTS}/media/sounds/faaah.mp3`, src('faaah.mp3?x=1'), 'https://www.myinstants.com/en/instant/faaah-63455/', 'x', 7]) {
      const r = await importSound(A, TA, url);
      expect(r.status, String(url)).toBe(400);
      expect(r.body.code).toBe('bad_source');
    }
  });

  it('refuses redirects off the sounds path, oversized files, non-audio and missing sounds', async () => {
    expect((await importSound(A, TA, src('offsite.mp3'))).body.code).toBe('bad_source');
    expect((await importSound(A, TA, src('loop.mp3'))).body.code).toBe('bad_source');
    expect((await importSound(A, TA, src('big.mp3'))).status).toBe(413);
    expect((await importSound(A, TA, src('stream-big.mp3'))).status).toBe(413);
    expect((await importSound(A, TA, src('image.mp3'))).status).toBe(415);
    expect((await importSound(A, TA, src('gone.mp3'))).status).toBe(404);
  });
});

/* ------------------------------------------------------------------------ board settings */

describe('board settings', () => {
  let url: string;
  let url2: string;
  beforeAll(async () => {
    url = (await importSound(A, TA, 'https://www.myinstants.com/media/sounds/board-one.mp3')).body.url;
    url2 = (await importSound(A, TA, 'https://www.myinstants.com/media/sounds/board-two.mp3')).body.url;
  });
  const pad = (n: number, over: Record<string, unknown> = {}) => ({ id: `pad-${n}`, label: `Pad ${n}`, url, ...over });

  it('owner and co-admin save a board; it is normalised, kept by other saves and served in the bundle', async () => {
    const board = { pads: [pad(1, { emoji: '📯', color: '#FF8800', hotkey: '1', gain: 0.5, source: 'myinstants: board one' }), pad(2, { url: url2, emoji: null })], volume: 0.6, target: 'both' };
    const r = await saveBoard(A, TA, { soundboard: board });
    expect(r.status).toBe(200);
    expect(boardOf(r.body)).toEqual({
      pads: [{ id: 'pad-1', label: 'Pad 1', url, emoji: '📯', color: '#ff8800', hotkey: '1', gain: 0.5, source: 'myinstants: board one' }, { id: 'pad-2', label: 'Pad 2', url: url2 }],
      volume: 0.6,
      target: 'both',
    });
    // Inside extra_settings too, by a co-admin; a save without it keeps it.
    const viaExtra = await saveBoard(A2, TA, { extra_settings: { soundboard: { ...board, volume: 0.7 } } });
    expect(viaExtra.status).toBe(200);
    expect(boardOf(viaExtra.body)?.volume).toBe(0.7);
    const other = await saveBoard(A, TA, { bid_increment: 10 });
    expect(boardOf(other.body)?.pads).toHaveLength(2);
    const bundle = await X.get<TournamentBundle>(`/api/tournament?slug=${F.TA.slug}`);
    expect(boardOf(bundle.body.settings)?.pads.map(p => p.id)).toEqual(['pad-1', 'pad-2']);
  });

  it('signed out 401, captain 403, organiser of another tournament 403', async () => {
    expect((await saveBoard(X, TA, { soundboard: { pads: [] } })).status).toBe(401);
    expect((await saveBoard(CA, TA, { soundboard: { pads: [] } })).status).toBe(403);
    expect((await saveBoard(B, TA, { soundboard: { pads: [] } })).status).toBe(403);
  });

  it('refuses bad urls, too many pads, duplicate ids and hotkeys, bad labels, colours, volume, gain and target', async () => {
    const cases: unknown[] = [
      { pads: [pad(1, { url: 'https://www.myinstants.com/media/sounds/faaah.mp3' })] },
      { pads: [pad(1, { url: `/api/tournaments/${TB}/soundboard/sounds/${url.split('/').pop()}` })] },
      { pads: [pad(1, { url: `/api/tournaments/${TA}/soundboard/sounds/${'e'.repeat(40)}.mp3` })] }, // right shape, not stored
      { pads: [pad(1, { url: `${url}?x=1` })] },
      { pads: Array.from({ length: 25 }, (_, i) => pad(i)) },
      { pads: [pad(1), pad(1)] },
      { pads: [pad(1, { hotkey: 'q' }), pad(2, { hotkey: 'q' })] },
      { pads: [pad(1, { hotkey: 'F1' })] },
      { pads: [pad(1, { label: '' })] },
      { pads: [pad(1, { label: 'x'.repeat(41) })] },
      { pads: [pad(1, { color: 'orange' })] },
      { pads: [pad(1, { gain: 2 })] },
      { pads: [], volume: 1.2 },
      { pads: [], target: 'everyone' },
      'not a board',
    ];
    for (const sb of cases) {
      const r = await saveBoard(A, TA, { soundboard: sb });
      expect(r.status, JSON.stringify(sb).slice(0, 160)).toBe(400);
      expect(r.body.code).toBe('invalid_soundboard');
    }
    // Nothing of that was stored.
    const bundle = await X.get<TournamentBundle>(`/api/tournament?slug=${F.TA.slug}`);
    expect(boardOf(bundle.body.settings)?.pads).toHaveLength(2);
  });

  it('a full board (24 pads, long labels and credits) fits; other extra settings keep their 4000-character limit', async () => {
    const owner = await signUp('sound-full');
    const { tournament } = await createTournament(owner);
    const u = (await importSound(owner, tournament.id, 'https://www.myinstants.com/media/sounds/full.mp3')).body.url;
    const pads = PAD_HOTKEYS.map((k, i) => ({ id: `pad-${'x'.repeat(30)}-${i}`, label: 'L'.repeat(40), url: u, emoji: '🔥', color: '#123456', hotkey: k, gain: 0.25, source: 's'.repeat(120) }));
    const r = await saveBoard(owner, tournament.id, { theme: 'solari', soundboard: { pads, volume: 1, target: 'stage' } });
    expect(r.status).toBe(200);
    expect(boardOf(r.body)?.pads).toHaveLength(24);
    expect((r.body.extra_settings as Record<string, unknown>).theme).toBe('solari');
    expect((await saveBoard(owner, tournament.id, { extra_settings: { blob: 'x'.repeat(4100) } })).status).toBe(400);
    expect((await saveBoard(owner, tournament.id, { extra_settings: { blob: 'x'.repeat(3000) } })).status).toBe(200);
    // null removes the board.
    const cleared = await saveBoard(owner, tournament.id, { soundboard: null });
    expect(boardOf(cleared.body)).toBeUndefined();
  });
});

/* ------------------------------------------------------------------------ play */

/** A WebSocket on the auction topic that records every JSON message. */
async function listen(c: Client, tournamentId: string): Promise<{ messages: Record<string, unknown>[]; close(): void }> {
  const ws = c.ws(`/api/realtime/${tournamentId}?topics=auction`);
  const messages: Record<string, unknown>[] = [];
  ws.addEventListener('message', e => {
    try {
      messages.push(JSON.parse(String(e.data)));
    } catch {
      // non-JSON frames (pong)
    }
  });
  await new Promise<void>((ok, fail) => {
    ws.addEventListener('open', () => ok(), { once: true });
    ws.addEventListener('error', () => fail(new Error('socket error')), { once: true });
  });
  return { messages, close: () => ws.close() };
}

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

async function boardTournament(target: string) {
  const owner = await signUp('sound-play');
  const { tournament } = await createTournament(owner);
  const { captain: cap } = await addTeamWithCaptain(owner, tournament.id);
  const url = (await importSound(owner, tournament.id, 'https://www.myinstants.com/media/sounds/airhorn.mp3')).body.url;
  const saved = await saveBoard(owner, tournament.id, {
    soundboard: { pads: [{ id: 'horn', label: 'Air horn', url, gain: 0.5 }, { id: 'boo', label: 'Boo', url }], volume: 0.8, target },
  });
  expect(saved.status).toBe(200);
  return { owner, tournamentId: tournament.id, captain: cap, url };
}

describe('play', () => {
  it('a press reaches open screens as exactly one sfx message, without a snapshot refresh', async () => {
    const { owner, tournamentId, captain: cap, url } = await boardTournament('stage');
    const screen = await listen(cap, tournamentId);
    try {
      await sleep(800); // let the settings save's own snapshot push land first
      screen.messages.length = 0;
      const r = await play(owner, tournamentId, 'horn');
      expect(r.status).toBe(200);
      expect(r.body).toMatchObject({ ok: true, broadcast: true, sent: 1, url, volume: 0.4 });
      await sleep(1200);
      const sfx = screen.messages.filter(m => m.type === 'sfx') as unknown as SfxMessage[];
      expect(sfx).toHaveLength(1);
      expect(sfx[0]).toMatchObject({ type: 'sfx', topic: 'auction', url, volume: 0.4, padId: 'horn', label: 'Air horn' });
      expect(Math.abs(Date.parse(sfx[0].at) - Date.now())).toBeLessThan(10_000);
      expect(screen.messages.filter(m => m.type === 'update' || 'snapshot' in m)).toEqual([]);
    } finally {
      screen.close();
    }
  });

  it('roles: owner and co-admin press; captain 403; signed out 401', async () => {
    // TA: give it a board first (A2 is its co-admin).
    const url = (await importSound(A, TA, 'https://www.myinstants.com/media/sounds/roles.mp3')).body.url;
    expect((await saveBoard(A, TA, { soundboard: { pads: [{ id: 'roles', label: 'Roles', url }], volume: 1, target: 'console' } })).status).toBe(200);
    expect((await play(A, TA, 'roles')).status).toBe(200);
    expect((await play(A2, TA, 'roles')).status).toBe(200);
    expect((await play(CA, TA, 'roles')).status).toBe(403);
    expect((await play(B, TA, 'roles')).status).toBe(403);
    expect((await play(X, TA, 'roles')).status).toBe(401);
  });

  it('an unknown pad is refused; pad_id is required', async () => {
    const { owner, tournamentId } = await boardTournament('stage');
    const r = await play(owner, tournamentId, 'nope');
    expect(r.status).toBe(404);
    expect(r.body.code).toBe('unknown_pad');
    expect((await owner.post(`/api/tournaments/${tournamentId}/soundboard/play`, {})).status).toBe(400);
  });

  it("target 'console' sends nothing to screens (the console plays it itself)", async () => {
    const { owner, tournamentId, captain: cap, url } = await boardTournament('console');
    const screen = await listen(cap, tournamentId);
    try {
      await sleep(800);
      screen.messages.length = 0;
      const r = await play(owner, tournamentId, 'boo');
      expect(r.status).toBe(200);
      expect(r.body).toEqual({ ok: true, broadcast: false, sent: 0, url, volume: 0.8 });
      await sleep(1000);
      expect(screen.messages.filter(m => m.type === 'sfx')).toEqual([]);
    } finally {
      screen.close();
    }
  });

  it('is rate limited to about 3 presses a second per tournament', async () => {
    const { owner, tournamentId } = await boardTournament('both');
    const statuses = (await Promise.all(Array.from({ length: 6 }, () => play(owner, tournamentId, 'boo')))).map(r => r.status);
    expect(statuses.filter(s => s === 200).length).toBeLessThanOrEqual(3);
    expect(statuses.filter(s => s === 200).length).toBeGreaterThanOrEqual(1);
    expect(statuses).toContain(429);
    await sleep(1100);
    expect((await play(owner, tournamentId, 'boo')).status).toBe(200);
  });
});
