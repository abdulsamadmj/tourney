/**
 * Malayalam commentary clip library (docs/design/MALAYALAM_COMMENTARY.md section 4). Clips are
 * rendered offline (scripts/narration/) and stored in the platform R2 bucket (MEDIA binding) under
 * narration/<tournamentId>/, whatever storage the tournament uses for photos. Rules:
 * worker/narration/manifest.ts.
 *
 * Owner / co-admin of the tournament (401 signed out, 403 otherwise; platform admins act as owner):
 *   GET   /api/admin/narration/:tournamentId/manifest      the stored manifest ({ manifest: null } when none)
 *   PUT   /api/admin/narration/:tournamentId/clips/:file   raw Ogg Opus or MP3 body, <= 200 KB, file
 *         `<40 hex>.opus|.mp3`, the content must match the extension (magic bytes). A clip that is
 *         already stored is not rewritten (200 { stored: false }) unless `?overwrite=1`; new clips
 *         are rate limited per tournament (NARRATION_CLIPS_PER_TOURNAMENT_DAY).
 *   PUT   /api/admin/narration/:tournamentId/manifest      a ClipManifest (<= 1.5 MB, <= 3000 clips):
 *         shape, key = SHA-1(voice|ref|text), file = ml/<key>.<ext>, and every file stored (one R2
 *         list per 1000 clips). `enabled` and `credit` are kept from the stored manifest (a new one
 *         starts switched off): they change only with PATCH. `?prune=1` also deletes stored clips
 *         the new manifest no longer lists.
 *   PATCH /api/admin/narration/:tournamentId/manifest      { enabled?, credit? }
 *
 * Public, with the same visibility as the auction (public tournament: anyone; private: its members
 * and captains; otherwise 404):
 *   GET /api/tournaments/:id/narration                      the manifest, 30 s cache; a switched-off
 *       manifest is answered from R2 metadata without its clip list or credit; 404 no_manifest.
 *   GET /api/tournaments/:id/narration/clips/:file          the clip, cached for a year (immutable:
 *       names are content hashes).
 * Public tournaments' answers go through the edge cache (caches.default) after the visibility check,
 * so a clip costs one D1 read and a cache hit; writes purge the manifest's cache entry.
 */
import { requireTournamentRole, requireUser, visibleTournament, type Ctx } from '../context';
import { HttpError, badRequest, json, notFound, readJson } from '../http';
import { enforceRate, narrationClipRateRule } from '../limits';
import {
  CLIP_FILE_RE,
  CLIP_MAX_BYTES,
  DEFAULT_CREDIT,
  MANIFEST_MAX_BYTES,
  clipContentType,
  clipDirKey,
  clipObjectKey,
  disabledStub,
  manifestMeta,
  manifestObjectKey,
  mismatchedKeys,
  parseManifest,
  parsePatch,
  sniffAudio,
  type NarrationManifest,
} from '../narration/manifest';
import { declaredLength } from './media';

type Params = Record<string, string>;

const MANIFEST_CACHE = 'max-age=30';
const CLIP_CACHE = 'max-age=31536000, immutable';
/** Most stored clip files read when checking a manifest (R2 lists 1000 keys a call). */
const MAX_LIST_PAGES = 5;

/** Owner / co-admin of an existing tournament (a platform admin passes the role check for any id). */
async function manager(c: Ctx, tournamentId: string): Promise<string> {
  requireUser(c);
  const actor = requireTournamentRole(c, tournamentId, 'admin');
  if (actor.isPlatformAdmin) {
    const t = await c.env.DB.prepare('SELECT 1 FROM tournaments WHERE id = ?').bind(tournamentId).first();
    if (!t) throw notFound('Tournament not found');
  }
  return actor.userId;
}

const publicManifestUrl = (c: Ctx, tournamentId: string) => `${c.url.origin}/api/tournaments/${tournamentId}/narration`;

/** Drop this location's cached public manifest (other locations expire within 30 s). */
async function purgeManifest(c: Ctx, tournamentId: string): Promise<void> {
  await caches.default.delete(new Request(publicManifestUrl(c, tournamentId), { method: 'GET' })).catch(() => false);
}

async function readStored(c: Ctx, tournamentId: string): Promise<NarrationManifest | null> {
  const obj = await c.env.MEDIA.get(manifestObjectKey(tournamentId));
  if (!obj) return null;
  return (await obj.json()) as NarrationManifest;
}

async function store(c: Ctx, tournamentId: string, m: NarrationManifest, userId: string): Promise<void> {
  await c.env.MEDIA.put(manifestObjectKey(tournamentId), JSON.stringify(m), {
    httpMetadata: { contentType: 'application/json; charset=utf-8', cacheControl: 'no-store' },
    customMetadata: { ...manifestMeta(m), updatedBy: userId },
  });
  await purgeManifest(c, tournamentId);
}

const summary = (m: NarrationManifest) => ({
  voice: m.voice,
  lang: m.lang,
  enabled: m.enabled,
  credit: m.credit,
  generatedAt: m.generatedAt,
  clips: m.clips.length,
});

/** GET /api/admin/narration/:tournamentId/manifest */
export async function adminManifest(c: Ctx, p: Params): Promise<Response> {
  await manager(c, p.tournamentId);
  return json({ manifest: await readStored(c, p.tournamentId) });
}

/** PUT /api/admin/narration/:tournamentId/clips/:file */
export async function putClip(c: Ctx, p: Params): Promise<Response> {
  const userId = await manager(c, p.tournamentId);
  const m = CLIP_FILE_RE.exec(p.file);
  if (!m) throw badRequest('file must be <40 hex>.opus or <40 hex>.mp3');
  const ext = m[1] as 'opus' | 'mp3';
  const size = declaredLength(c.request.headers.get('content-length'));
  if (size > CLIP_MAX_BYTES) throw new HttpError(413, `A clip must be ${CLIP_MAX_BYTES / 1024} KB or smaller.`, 'too_large');
  if (size === 0 || !c.request.body) throw new HttpError(400, 'Empty upload.', 'invalid_upload');
  const key = clipObjectKey(p.tournamentId, p.file);
  if (c.url.searchParams.get('overwrite') !== '1') {
    const head = await c.env.MEDIA.head(key);
    if (head) {
      await c.request.body.cancel().catch(() => undefined);
      return json({ file: p.file, stored: false, size: head.size });
    }
  }
  await enforceRate(c, [narrationClipRateRule(p.tournamentId)]);
  const bytes = new Uint8Array(await c.request.arrayBuffer());
  if (bytes.byteLength !== size) throw new HttpError(400, 'The upload was cut off. Try again.', 'invalid_upload');
  const kind = sniffAudio(bytes.subarray(0, 96));
  if (kind !== ext) {
    throw new HttpError(415, kind ? `The file is ${kind}, not ${ext}.` : 'Only Ogg Opus or MP3 audio is allowed.', 'invalid_upload');
  }
  await c.env.MEDIA.put(key, bytes, {
    httpMetadata: { contentType: clipContentType(ext), cacheControl: `public, ${CLIP_CACHE}` },
    customMetadata: { uploadedBy: userId },
  });
  return json({ file: p.file, stored: true, size }, 201);
}

/** Stored clip file names (`<hash>.<ext>`) of a tournament. */
async function storedFiles(c: Ctx, tournamentId: string): Promise<Set<string>> {
  const prefix = clipDirKey(tournamentId);
  const files = new Set<string>();
  let cursor: string | undefined;
  for (let page = 0; page < MAX_LIST_PAGES; page++) {
    const res = await c.env.MEDIA.list({ prefix, cursor, limit: 1000 });
    for (const o of res.objects) files.add(o.key.slice(prefix.length));
    if (!res.truncated) break;
    cursor = res.cursor;
  }
  return files;
}

/** PUT /api/admin/narration/:tournamentId/manifest */
export async function putManifest(c: Ctx, p: Params): Promise<Response> {
  const userId = await manager(c, p.tournamentId);
  if (!c.request.headers.get('content-length')) throw new HttpError(411, 'Uploads need a Content-Length.', 'length_required');
  const body = await readJson<unknown>(c.request, MANIFEST_MAX_BYTES);
  const parsed = parseManifest(body);
  if (!parsed.ok) throw new HttpError(400, parsed.error, 'invalid_manifest');
  const next = parsed.value;
  const bad = await mismatchedKeys(next.voice, next.clips);
  if (bad.length) throw new HttpError(400, 'Some clip keys are not SHA-1(voice|ref|text).', 'invalid_manifest', { keys: bad });
  const files = await storedFiles(c, p.tournamentId);
  const missing = next.clips.filter(cl => !files.has(cl.file.slice(cl.file.indexOf('/') + 1)));
  if (missing.length) {
    throw new HttpError(400, `${missing.length} clip file(s) are not uploaded yet.`, 'missing_clips', { count: missing.length, files: missing.slice(0, 20).map(m => m.file) });
  }
  const prev = await readStored(c, p.tournamentId);
  const manifest: NarrationManifest = {
    version: 1,
    lang: 'ml',
    voice: next.voice,
    // Owner switch and credit change only with PATCH; a first manifest starts off.
    enabled: prev ? prev.enabled : false,
    credit: prev ? prev.credit : next.credit?.trim() || DEFAULT_CREDIT,
    generatedAt: next.generatedAt,
    clips: next.clips,
    ...(next.spoken ? { spoken: next.spoken } : {}),
  };
  await store(c, p.tournamentId, manifest, userId);
  let pruned = 0;
  if (c.url.searchParams.get('prune') === '1') {
    const keep = new Set(manifest.clips.map(cl => cl.file.slice(cl.file.indexOf('/') + 1)));
    const drop = [...files].filter(f => !keep.has(f)).map(f => clipObjectKey(p.tournamentId, f));
    for (let i = 0; i < drop.length; i += 1000) await c.env.MEDIA.delete(drop.slice(i, i + 1000));
    pruned = drop.length;
  }
  return json({ ...summary(manifest), pruned });
}

/** PATCH /api/admin/narration/:tournamentId/manifest */
export async function patchManifest(c: Ctx, p: Params): Promise<Response> {
  const userId = await manager(c, p.tournamentId);
  const patch = parsePatch(await readJson<unknown>(c.request));
  if (!patch.ok) throw new HttpError(400, patch.error, 'invalid_manifest');
  const m = await readStored(c, p.tournamentId);
  if (!m) throw new HttpError(404, 'No commentary clips uploaded yet. Run the sync script first.', 'no_manifest');
  if (patch.value.enabled !== undefined) m.enabled = patch.value.enabled;
  if (patch.value.credit !== undefined) m.credit = patch.value.credit || DEFAULT_CREDIT;
  await store(c, p.tournamentId, m, userId);
  return json(summary(m));
}

/* ------------------------------------------------------------------------------------ public */

const BASE_HEADERS = { 'x-content-type-options': 'nosniff' };

function conditional(request: Request, response: Response): Response {
  const etag = response.headers.get('etag');
  const inm = request.headers.get('if-none-match');
  if (etag && inm && inm.split(',').some(t => t.trim() === etag)) return new Response(null, { status: 304, headers: response.headers });
  return response;
}

/** GET /api/tournaments/:id/narration */
export async function publicManifest(c: Ctx, p: Params): Promise<Response> {
  const t = await visibleTournament(c, p.id);
  const scope = t.is_public ? 'public' : 'private';
  const cacheKey = new Request(publicManifestUrl(c, p.id), { method: 'GET' });
  if (t.is_public) {
    const hit = await caches.default.match(cacheKey);
    if (hit) return hit;
  }
  const obj = await c.env.MEDIA.get(manifestObjectKey(p.id));
  const headers = new Headers({ ...BASE_HEADERS, 'content-type': 'application/json; charset=utf-8', 'cache-control': `${scope}, ${MANIFEST_CACHE}` });
  let response: Response;
  if (!obj) response = new Response(JSON.stringify({ error: 'No commentary clips for this tournament.', code: 'no_manifest' }), { status: 404, headers });
  else if (obj.customMetadata?.enabled === '1') response = new Response(obj.body, { status: 200, headers });
  else {
    await obj.body.cancel().catch(() => undefined);
    response = new Response(JSON.stringify(disabledStub(obj.customMetadata)), { status: 200, headers });
  }
  if (t.is_public) c.exec.waitUntil(caches.default.put(cacheKey, response.clone()).catch(() => undefined));
  return response;
}

/** GET /api/tournaments/:id/narration/clips/:file */
export async function publicClip(c: Ctx, p: Params): Promise<Response> {
  const t = await visibleTournament(c, p.id);
  const m = CLIP_FILE_RE.exec(p.file);
  if (!m) throw notFound();
  const cacheKey = new Request(c.url.toString(), { method: 'GET' });
  if (t.is_public) {
    const hit = await caches.default.match(cacheKey);
    if (hit) return conditional(c.request, hit);
  }
  const obj = await c.env.MEDIA.get(clipObjectKey(p.id, p.file));
  if (!obj) return new Response('Not found', { status: 404, headers: { ...BASE_HEADERS, 'cache-control': 'public, max-age=60' } });
  const headers = new Headers({
    ...BASE_HEADERS,
    'content-type': clipContentType(m[1] as 'opus' | 'mp3'),
    'cache-control': `${t.is_public ? 'public' : 'private'}, ${CLIP_CACHE}`,
    etag: obj.httpEtag,
    'content-security-policy': "default-src 'none'; sandbox",
  });
  const response = new Response(obj.body, { status: 200, headers });
  if (t.is_public) c.exec.waitUntil(caches.default.put(cacheKey, response.clone()).catch(() => undefined));
  return conditional(c.request, response);
}
