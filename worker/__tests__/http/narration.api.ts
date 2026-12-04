/**
 * Malayalam commentary clip library (worker/routes/narration.ts) against wrangler dev: who may
 * upload clips and manifests, what is refused, and how clips and manifests are served (visibility,
 * caching, the switched-off manifest).
 *
 * Actors: A owns TA (public), A2 co-admin of TA, B owns TB (private), CA / CB captains, P platform
 * admin, X signed out. Only writes under narration/<TA>/ and narration/<TB>/ in R2.
 */
import { createHash } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { BASE, Client, anon, captain, fixtures as F, login, platformAdmin, type ApiResult } from './harness';

const TA = F.TA.id;
const TB = F.TB.id;
const VOICE = 'test-voice-v1';

let A: Client;
let A2: Client;
let B: Client;
let CA: Client;
let CB: Client;
let P: Client;
let X: Client;

const sha1 = (s: string) => createHash('sha1').update(s).digest('hex');
const keyOf = (ref: string, text: string) => sha1(`${VOICE}|${ref}|${text.normalize('NFC').replace(/\s+/g, ' ').trim()}`);

/** Smallest thing that passes the Ogg Opus sniff: an Ogg page header with one segment, then "OpusHead". */
function opus(tag: string, pad = 64): Uint8Array {
  const head = new Uint8Array(27 + 1);
  head.set([0x4f, 0x67, 0x67, 0x53]); // OggS
  head[26] = 1; // one segment
  head[27] = 19;
  const body = new TextEncoder().encode(`OpusHead${tag}`);
  const out = new Uint8Array(head.length + body.length + pad);
  out.set(head);
  out.set(body, head.length);
  return out;
}
const MP3 = new Uint8Array([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 0, 0xff, 0xfb, 0x90, 0x64, 1, 2, 3, 4]);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 1, 2, 3, 4]);

async function raw(c: Client, method: string, path: string, body?: Uint8Array | string, type = 'audio/ogg'): Promise<ApiResult<unknown> & { bytes: Uint8Array }> {
  const headers: Record<string, string> = {};
  if (body !== undefined) headers['content-type'] = type;
  if (c.cookie) headers.cookie = c.cookie;
  const res = await fetch(BASE + path, { method, headers, body });
  const bytes = new Uint8Array(await res.arrayBuffer());
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    parsed = null;
  }
  return { status: res.status, body: parsed, headers: res.headers, bytes };
}

const putClip = (c: Client, t: string, file: string, bytes: Uint8Array, q = '') => raw(c, 'PUT', `/api/admin/narration/${t}/clips/${file}${q}`, bytes);
const putManifest = (c: Client, t: string, m: unknown, q = '') => c.request<Record<string, unknown>>('PUT', `/api/admin/narration/${t}/manifest${q}`, m);

const LINES = [
  { ref: 'calm', text: 'അടുത്ത താരം...' },
  { ref: 'rising', text: 'നൂറ്റമ്പത്! ടീം കിരൺ!' },
  { ref: 'peak', text: 'വിറ്റുപോയി!' },
] as const;
const clips = LINES.map(l => {
  const key = keyOf(l.ref, l.text);
  return { key, text: l.text, ref: l.ref, file: `ml/${key}.opus`, ms: 1200 };
});
const manifest = (over: Record<string, unknown> = {}) => ({
  version: 1,
  lang: 'ml',
  voice: VOICE,
  enabled: true,
  credit: 'Test credit',
  generatedAt: new Date().toISOString(),
  clips,
  ...over,
});

beforeAll(async () => {
  [A, A2, B, P] = await Promise.all([login(F.A), login(F.A2), login(F.B), platformAdmin()]);
  CA = await captain(F.captainA.inviteToken);
  CB = await captain(F.captainB.inviteToken);
  X = anon();
});

describe('clip upload: who', () => {
  const file = `${'a'.repeat(40)}.opus`;
  it('signed out 401, captain 403, organiser of another tournament 403', async () => {
    expect((await putClip(X, TA, file, opus('x'))).status).toBe(401);
    expect((await putClip(CA, TA, file, opus('x'))).status).toBe(403);
    expect((await putClip(B, TA, file, opus('x'))).status).toBe(403);
    expect((await putClip(A, TB, file, opus('x'))).status).toBe(403);
  });
  it('owner and co-admin store a clip; a platform admin too', async () => {
    const r = await putClip(A, TA, file, opus('owner'));
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ file, stored: true });
    expect((await putClip(A2, TA, `${'b'.repeat(40)}.opus`, opus('coadmin'))).status).toBe(201);
    expect((await putClip(P, TA, `${'c'.repeat(40)}.mp3`, MP3)).status).toBe(201);
  });
  it('a platform admin gets 404 for a tournament that does not exist', async () => {
    expect((await putClip(P, 'no-such-tournament', file, opus('x'))).status).toBe(404);
  });
});

describe('clip upload: what', () => {
  it('only <40 hex>.opus|.mp3 names are routed', async () => {
    for (const name of ['abc.opus', `${'A'.repeat(40)}.opus`, `${'a'.repeat(40)}.wav`, `${'a'.repeat(39)}.mp3`]) {
      expect((await putClip(A, TA, name, opus('x'))).status).toBe(404);
    }
  });
  it('content must match the extension (magic bytes)', async () => {
    const f = `${'d'.repeat(40)}`;
    expect((await putClip(A, TA, `${f}.opus`, PNG)).status).toBe(415);
    expect((await putClip(A, TA, `${f}.opus`, MP3)).status).toBe(415);
    expect((await putClip(A, TA, `${f}.mp3`, opus('x'))).status).toBe(415);
    // OggS without an OpusHead packet (e.g. Vorbis) is not Opus.
    const vorbis = opus('x');
    vorbis.set(new TextEncoder().encode('\u0001vorbis\u0000'), 28);
    expect((await putClip(A, TA, `${f}.opus`, vorbis)).status).toBe(415);
  });
  it('over 200 KB is 413, empty is 400', async () => {
    expect((await putClip(A, TA, `${'e'.repeat(40)}.opus`, opus('big', 200 * 1024))).status).toBe(413);
    expect((await putClip(A, TA, `${'e'.repeat(40)}.opus`, new Uint8Array(0))).status).toBe(400);
  });
  it('a stored clip is not rewritten unless ?overwrite=1', async () => {
    const f = `${'f'.repeat(40)}.opus`;
    expect((await putClip(A, TA, f, opus('one'))).status).toBe(201);
    const again = await putClip(A, TA, f, opus('two'));
    expect(again.status).toBe(200);
    expect(again.body).toMatchObject({ stored: false });
    expect(new TextDecoder().decode((await raw(X, 'GET', `/api/tournaments/${TA}/narration/clips/${f}`)).bytes)).toContain('OpusHeadone');
    expect((await putClip(A, TA, f, opus('two'), '?overwrite=1')).status).toBe(201);
  });
});

describe('manifest', () => {
  it('signed out 401, captain 403, other organiser 403 (PUT, PATCH and the admin GET)', async () => {
    for (const c of [X, CA, B]) {
      const want = c === X ? 401 : 403;
      expect((await putManifest(c, TA, manifest())).status).toBe(want);
      expect((await c.patch(`/api/admin/narration/${TA}/manifest`, { enabled: true })).status).toBe(want);
      expect((await c.get(`/api/admin/narration/${TA}/manifest`)).status).toBe(want);
    }
  });
  it('PATCH before any manifest is 404 no_manifest; the admin GET answers null', async () => {
    const r = await B.patch<{ code: string }>(`/api/admin/narration/${TB}/manifest`, { enabled: true });
    expect(r.status).toBe(404);
    expect(r.body.code).toBe('no_manifest');
    expect((await B.get(`/api/admin/narration/${TB}/manifest`)).body).toEqual({ manifest: null });
    const pub = await raw(B, 'GET', `/api/tournaments/${TB}/narration`);
    expect(pub.status).toBe(404);
    expect(pub.body).toMatchObject({ code: 'no_manifest' });
  });
  it('refuses clips that are not uploaded yet', async () => {
    const r = await putManifest(A, TA, manifest());
    expect(r.status).toBe(400);
    expect(r.body).toMatchObject({ code: 'missing_clips', details: { count: 3 } });
  });
  it('refuses bad shapes and keys that are not SHA-1(voice|ref|text)', async () => {
    for (const c of clips) expect((await putClip(A, TA, c.file.slice(3), opus(c.key))).status).toBe(201);
    const bad: unknown[] = [
      manifest({ version: 2 }),
      manifest({ lang: 'en' }),
      manifest({ voice: 'bad voice!' }),
      manifest({ clips: [{ ...clips[0], ref: 'loud' }] }),
      manifest({ clips: [{ ...clips[0], file: `ml/${clips[1].key}.opus` }] }),
      manifest({ clips: [{ ...clips[0], file: `${clips[0].key}.opus` }] }),
      manifest({ clips: [clips[0], clips[0]] }),
      manifest({ clips: [{ ...clips[0], ms: 0 }] }),
      manifest({ credit: 'x'.repeat(201) }),
      manifest({ clips: 'nope' }),
      manifest({ spoken: 'names' }),
      manifest({ spoken: { nicknames: {} } }),
      manifest({ spoken: { teams: ['കിരൺ'] } }),
      manifest({ spoken: { players: { p1: '' } } }),
      manifest({ spoken: { orgs: { CUSAT: 'x'.repeat(161) } } }),
    ];
    for (const m of bad) {
      const r = await putManifest(A, TA, m);
      expect(r.status, JSON.stringify(m).slice(0, 120)).toBe(400);
      expect(r.body.code).toBe('invalid_manifest');
    }
    const wrongKey = manifest({ clips: [{ ...clips[0], text: 'something else' }] });
    const r = await putManifest(A, TA, wrongKey);
    expect(r.status).toBe(400);
    expect(r.body).toMatchObject({ code: 'invalid_manifest', details: { keys: [clips[0].key] } });
  });
  it('a first manifest is stored switched off (enabled only via PATCH), with the credit given', async () => {
    const r = await putManifest(A, TA, manifest({ enabled: true, credit: 'Commentary voice: Test' }));
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ voice: VOICE, enabled: false, credit: 'Commentary voice: Test', clips: 3 });
    const stored = await A2.get<{ manifest: { enabled: boolean; clips: unknown[] } }>(`/api/admin/narration/${TA}/manifest`);
    expect(stored.status).toBe(200);
    expect(stored.body.manifest.enabled).toBe(false);
    expect(stored.body.manifest.clips).toHaveLength(3);
  });
  it('the public sees a switched-off manifest without clips or credit', async () => {
    const r = await raw(X, 'GET', `/api/tournaments/${TA}/narration`);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ enabled: false, clips: [], credit: '', voice: VOICE });
    expect(r.headers.get('cache-control')).toBe('public, max-age=30');
  });
  it('PATCH flips enabled and the credit; a new PUT keeps both', async () => {
    const bad = await A.patch<{ code: string }>(`/api/admin/narration/${TA}/manifest`, { enabled: 'yes' });
    expect(bad.status).toBe(400);
    expect((await A.patch(`/api/admin/narration/${TA}/manifest`, { colour: 'red' })).status).toBe(400);
    const on = await A2.patch<Record<string, unknown>>(`/api/admin/narration/${TA}/manifest`, { enabled: true, credit: 'Voice: Shaiju (AI, with permission)' });
    expect(on.status).toBe(200);
    expect(on.body).toMatchObject({ enabled: true, credit: 'Voice: Shaiju (AI, with permission)' });
    const pub = await raw(X, 'GET', `/api/tournaments/${TA}/narration`);
    expect(pub.body).toMatchObject({ enabled: true, credit: 'Voice: Shaiju (AI, with permission)', clips });
    const again = await putManifest(A, TA, manifest({ enabled: false, credit: 'ignored', clips: clips.slice(0, 2) }));
    expect(again.body).toMatchObject({ enabled: true, credit: 'Voice: Shaiju (AI, with permission)', clips: 2 });
    expect(((await raw(X, 'GET', `/api/tournaments/${TA}/narration`)).body as { clips: unknown[] }).clips).toHaveLength(2);
  });
  it('the name spellings (spoken) are stored and served with the manifest', async () => {
    const spoken = { teams: { [F.TA.id]: 'കിരൺ' }, players: { p1: 'ഫ്രാൻസിസ് ജ്യോതിസ്' }, orgs: { CUSAT: 'കുസാറ്റ്' } };
    const r = await putManifest(A, TA, manifest({ spoken }));
    expect(r.status).toBe(200);
    const pub = await raw(X, 'GET', `/api/tournaments/${TA}/narration`);
    expect((pub.body as { spoken: unknown }).spoken).toEqual(spoken);
  });
  it('?prune=1 deletes stored clips the manifest no longer lists', async () => {
    const r = await putManifest(A, TA, manifest({ clips }), '?prune=1');
    expect(r.status).toBe(200);
    expect(r.body.pruned).toBeGreaterThanOrEqual(4); // the a/b/c/f test files
    // (A clip already in the edge cache stays served from it: names are content hashes, so that is harmless.)
    expect((await raw(X, 'GET', `/api/tournaments/${TA}/narration/clips/${'b'.repeat(40)}.opus`)).status).toBe(404);
    expect((await raw(X, 'GET', `/api/tournaments/${TA}/narration/clips/${clips[0].file.slice(3)}`)).status).toBe(200);
  });
});

describe('serving clips', () => {
  it('a public tournament: anyone, immutable for a year, the stored bytes, 304 on a matching ETag', async () => {
    const f = clips[1].file.slice(3);
    const r = await raw(X, 'GET', `/api/tournaments/${TA}/narration/clips/${f}`);
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toBe('audio/ogg');
    expect(r.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
    expect(new TextDecoder().decode(r.bytes)).toContain(`OpusHead${clips[1].key}`);
    const etag = r.headers.get('etag');
    expect(etag).toBeTruthy();
    const res = await fetch(`${BASE}/api/tournaments/${TA}/narration/clips/${f}`, { headers: { 'if-none-match': etag! } });
    expect(res.status).toBe(304);
    expect((await raw(X, 'GET', `/api/tournaments/${TA}/narration/clips/${'9'.repeat(40)}.opus`)).status).toBe(404);
  });
  it('a private tournament: members and captains only (private cache), others 404', async () => {
    const c = clips[2];
    expect((await putClip(B, TB, c.file.slice(3), opus('tb'))).status).toBe(201);
    expect((await putManifest(B, TB, manifest({ clips: [c] }))).status).toBe(200);
    expect((await B.patch(`/api/admin/narration/${TB}/manifest`, { enabled: true })).status).toBe(200);
    for (const who of [X, A, CA]) {
      expect((await raw(who, 'GET', `/api/tournaments/${TB}/narration`)).status).toBe(404);
      expect((await raw(who, 'GET', `/api/tournaments/${TB}/narration/clips/${c.file.slice(3)}`)).status).toBe(404);
    }
    for (const who of [B, CB]) {
      const m = await raw(who, 'GET', `/api/tournaments/${TB}/narration`);
      expect(m.status).toBe(200);
      expect(m.headers.get('cache-control')).toBe('private, max-age=30');
      const clip = await raw(who, 'GET', `/api/tournaments/${TB}/narration/clips/${c.file.slice(3)}`);
      expect(clip.status).toBe(200);
      expect(clip.headers.get('cache-control')).toBe('private, max-age=31536000, immutable');
    }
  });
});
