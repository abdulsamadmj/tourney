/**
 * Media (replaces Supabase Storage buckets player-photos, team-logos, tournament-assets): the
 * platform's R2 bucket, or the tournament's own bucket when the owner connected one
 * (bring-your-own storage, worker/storage and worker/routes/storage.ts).
 *
 * Upload: POST /api/media/:bucket?tournament_id=<id>, raw image body with a Content-Length (the
 *   tournament's owner or a co-admin). The browser already resized and re-encoded the image
 *   (src/lib/media/compress.ts: 1600 px photos, 1024 px logos). The body is streamed, never
 *   buffered: a missing Content-Length is refused (411) and one over UPLOAD_MAX_BYTES (1 MB) too
 *   (413), both before anything is read; then only the first bytes are read and checked with
 *   @tourney/storage validateUploadHead (magic bytes, JPEG/PNG/WebP only), and the rest is piped
 *   to the backend as a stream of exactly the declared length (peekStream / exactLength: native
 *   FixedLengthStream pipes on Workers, so a 1 MB upload costs a few ms of CPU, not the ~55 ms of
 *   reading it into memory). A body that ends early or runs long fails the put, nothing is kept
 *   and the quota is given back (400). The object is stored under
 *   <bucket>/<tournament_id>/<timestamp>-<random>.<ext> (the same key in every backend, never
 *   reused, never from the client). Where it goes (worker/storage/policy.ts planUpload):
 *     - no bucket connected (or not switched on yet): platform R2, counted against the tournament's
 *       and the platform's media quota (tournaments.media_bytes / media_count, 403 `quota_media`);
 *     - a connected bucket: that bucket (D1 row cap per tournament), its status updated by the result;
 *     - the bucket is failing: 503 `storage_unavailable` (fail closed), unless the owner opted into
 *       the capped fallback, which stores it in platform R2 marked for copy-back.
 *   Every upload gets a media_objects row (backend id + key). The response URL is the bucket's public
 *   URL when its connection test proved public reads, else /media/<key>.
 *
 * Serve: GET /media/<key>, resolved per object. Keys with no media_objects row or a platform-r2 row
 *   are read from R2 as before (old URLs keep working), edge-cached and immutable. Objects in a
 *   tenant bucket redirect to its public URL, or to a presigned GET signed at the start of the hour
 *   (identical for an hour, so browsers cache it), or are proxied when the backend can do neither.
 */
import { requireTournamentRole, requireUser, type Ctx } from '../context';
import { HttpError, badRequest, json, notFound, nowIso } from '../http';
import { GLOBAL_MEDIA_CAP_BYTES, MAX_MEDIA_BYTES_PER_TOURNAMENT, MAX_MEDIA_OBJECTS_PER_TOURNAMENT } from '../limits';
import { MEDIA_BUCKETS } from '../schema';
import { storageAuditStatement } from '../storage/audit';
import { backendById, currentBackend, openDriver, outcomeStatement, resealStatement, type BackendRow } from '../storage/backends';
import {
  SNIFF_BYTES,
  bucketedSignTime,
  isStorageError,
  peekStream,
  safeImageHeaders,
  teeExact,
  validateUploadHead,
  type ExactStream,
  type ImageType,
  type StorageDriver,
  type StorageError,
} from '../storage/pkg';
import {
  PLATFORM_BACKEND_ID,
  PRESIGN_EXPIRES_SECONDS,
  PRESIGN_WINDOW_SECONDS,
  TENANT_MAX_OBJECTS,
  UPLOAD_MAX_BYTES,
  planUpload,
  presignCacheSeconds,
  serveMode,
} from '../storage/policy';

export const MAX_UPLOAD_BYTES = UPLOAD_MAX_BYTES;

/** Upload types: what the browser's resize step produces (no GIF / AVIF / SVG). */
const UPLOAD_TYPES: readonly ImageType[] = ['image/webp', 'image/jpeg', 'image/png'];

const tooLargeText = `Image must be ${Math.round(MAX_UPLOAD_BYTES / (1024 * 1024))} MB or smaller.`;

/**
 * Pure check used by the upload route: @tourney/storage's magic-byte, size and type check on the
 * first bytes of the body (`head`) and its declared length, as HTTP errors.
 */
export function validateUploadStart(contentType: string, head: Uint8Array, size: number): { ext: string } | { error: string; status: number } {
  if (!(UPLOAD_TYPES as readonly string[]).includes(contentType)) return { error: 'Only JPG, PNG, or WebP images are allowed.', status: 415 };
  const v = validateUploadHead(head, size, contentType, { maxBytes: MAX_UPLOAD_BYTES, allowedTypes: UPLOAD_TYPES });
  // The declared type matched the sniffed one (a mismatch is refused), so it is what gets stored.
  if (v.ok) return { ext: v.value.extension };
  switch (v.error.hint) {
    case 'upload_empty':
      return { error: 'Empty upload.', status: 400 };
    case 'upload_too_large':
      return { error: tooLargeText, status: 413 };
    case 'upload_length_mismatch':
      return { error: cutOffText, status: 400 };
    default:
      return { error: 'File content does not match its image type.', status: 415 };
  }
}

/** The same check on a whole file in memory. */
export function validateUpload(contentType: string, bytes: Uint8Array): { ext: string } | { error: string; status: number } {
  return validateUploadStart(contentType, bytes, bytes.byteLength);
}

const cutOffText = 'The upload was cut off. Try again.';
const cutOff = () => new HttpError(400, cutOffText, 'invalid_upload');

/** Content-Length as a byte count: 411 when missing or not a plain number. */
export function declaredLength(header: string | null): number {
  const v = (header ?? '').trim();
  if (!/^\d{1,15}$/.test(v)) throw new HttpError(411, 'Uploads need a Content-Length.', 'length_required');
  return Number(v);
}

export function mediaUrl(env: Env, key: string): string {
  const base = (env.MEDIA_PUBLIC_BASE || '/media').replace(/\/+$/, '');
  return `${base}/${key}`;
}

/** /media/<key> on this Worker (tenant objects always resolve here, whatever MEDIA_PUBLIC_BASE says). */
const workerMediaUrl = (key: string) => `/media/${key.split('/').map(encodeURIComponent).join('/')}`;

/**
 * Count `bytes` against the tournament's and the platform's media caps in one conditional
 * UPDATE (so concurrent uploads cannot overshoot). 403 `quota_media` when a cap would be passed.
 */
export async function reserveMedia(db: D1Database, tournamentId: string, bytes: number): Promise<void> {
  const res = await db
    .prepare(
      `UPDATE tournaments SET media_bytes = media_bytes + ?1, media_count = media_count + 1
        WHERE id = ?2 AND media_bytes + ?1 <= ?3 AND media_count < ?4
          AND (SELECT COALESCE(SUM(media_bytes), 0) FROM tournaments) + ?1 <= ?5`,
    )
    .bind(bytes, tournamentId, MAX_MEDIA_BYTES_PER_TOURNAMENT, MAX_MEDIA_OBJECTS_PER_TOURNAMENT, GLOBAL_MEDIA_CAP_BYTES)
    .run();
  if (res.meta.changes === 1) return;
  const t = await db.prepare('SELECT 1 FROM tournaments WHERE id = ?').bind(tournamentId).first();
  if (!t) throw notFound('Tournament not found');
  throw new HttpError(403, 'The media storage for this tournament is full. Remove unused images or ask the platform owner.', 'quota_media', {
    max_bytes: MAX_MEDIA_BYTES_PER_TOURNAMENT,
    max_objects: MAX_MEDIA_OBJECTS_PER_TOURNAMENT,
  });
}

/** Give back a reservation whose R2 put failed. */
async function releaseMedia(db: D1Database, tournamentId: string, bytes: number): Promise<void> {
  await db
    .prepare('UPDATE tournaments SET media_bytes = MAX(media_bytes - ?1, 0), media_count = MAX(media_count - 1, 0) WHERE id = ?2')
    .bind(bytes, tournamentId)
    .run();
}

const storageUnavailable = (reason: 'storage_unavailable' | 'fallback_full', hintText?: string) =>
  new HttpError(
    503,
    reason === 'fallback_full'
      ? "Your storage isn't working and the backup space in Tourney storage is full. Fix the connection on the Storage page."
      : `Your storage isn't working, so uploads are paused.${hintText ? ` ${hintText}` : ''} The owner can fix it on the Storage page.`,
    'storage_unavailable',
    { reason },
  );

interface Upload {
  tournamentId: string;
  userId: string;
  key: string;
  /** Declared (Content-Length) and enforced size. */
  size: number;
  /** The body: exactly `size` bytes, streamed. */
  body: ExactStream;
  contentType: ImageType;
}

const putOptions = (u: Upload) => ({ contentType: u.contentType, cacheControl: 'public, max-age=31536000, immutable' });

/**
 * Store in platform R2 and record the row. The quota is reserved first: by the caller (`reserved`,
 * before the body was read) or here (the fallback after a failed tenant put). `stream` is the body
 * (or the spare copy of it): exactly `u.size` bytes, a known length for the R2 binding.
 */
async function putPlatform(c: Ctx, u: Upload, stream: ExactStream, fallback: boolean, tenant: BackendRow | null, reserved = false): Promise<Response> {
  const db = c.env.DB;
  if (!reserved) await reserveMedia(db, u.tournamentId, u.size);
  let etag: string | null = null;
  const cleanUp = () => releaseMedia(db, u.tournamentId, u.size);
  try {
    const { cacheControl, contentType } = putOptions(u);
    const put = await c.env.MEDIA.put(u.key, stream.stream, {
      httpMetadata: { contentType, cacheControl },
      customMetadata: { uploadedBy: u.userId },
    });
    etag = put?.etag ?? null;
  } catch (e) {
    await cleanUp();
    if (stream.sourceFailed() || u.body.sourceFailed()) {
      c.exec.waitUntil(c.env.MEDIA.delete(u.key).catch(() => undefined));
      throw cutOff();
    }
    throw e;
  }
  try {
    await stream.done;
  } catch {
    // Stored, yet the body was not what it said (cannot happen with a known length): drop it.
    await c.env.MEDIA.delete(u.key).catch(() => undefined);
    await cleanUp();
    throw cutOff();
  }
  const stmts = [
    db
      .prepare(
        `INSERT INTO media_objects (id, tournament_id, backend_id, key, size, content_type, etag, fallback, created_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(crypto.randomUUID(), u.tournamentId, PLATFORM_BACKEND_ID, u.key, u.size, u.contentType, etag, fallback ? 1 : 0, u.userId, nowIso()),
  ];
  if (fallback) {
    stmts.push(storageAuditStatement(c, { tournamentId: u.tournamentId, action: 'fallback', result: 'ok', backend: tenant, detail: { bytes: u.size } }));
  }
  await db.batch(stmts);
  return json({ key: u.key, url: mediaUrl(c.env, u.key), backend: 'platform', fallback }, 201);
}

/** 403 when the tournament already tracks TENANT_MAX_OBJECTS files in its own bucket. */
async function checkTenantCount(db: D1Database, tournamentId: string): Promise<void> {
  const count = await db
    .prepare(`SELECT COUNT(*) AS n FROM media_objects WHERE tournament_id = ? AND backend_id != ?`)
    .bind(tournamentId, PLATFORM_BACKEND_ID)
    .first<{ n: number }>();
  if ((count?.n ?? 0) >= TENANT_MAX_OBJECTS) {
    throw new HttpError(403, `This tournament has ${TENANT_MAX_OBJECTS} files, the most it can keep track of. Remove unused images.`, 'quota_media', {
      max_objects: TENANT_MAX_OBJECTS,
    });
  }
}

/**
 * Store in the tenant's bucket (fail closed; capped fallback when allowed). `opened` is the driver
 * (or the storage error opening it), prepared before the body was read. With the fallback on, the
 * body is teed: the spare branch keeps what the bucket read so platform R2 can take it if the
 * bucket fails; it is dropped once the bucket put succeeded.
 */
async function putTenant(c: Ctx, u: Upload, row: BackendRow, fallbackOk: boolean, opened: StorageDriver | StorageError): Promise<Response> {
  const db = c.env.DB;
  let body = u.body;
  let spare: ExactStream | null = null;
  if (fallbackOk && !isStorageError(opened)) [body, spare] = teeExact(u.body);
  const dropSpare = () => {
    void spare?.stream.cancel().catch(() => undefined);
  };
  let etag: string | null = null;
  try {
    if (isStorageError(opened)) throw opened;
    const meta = await opened.put(u.key, body.stream, { ...putOptions(u), contentLength: u.size });
    etag = meta.etag ?? null;
  } catch (e) {
    if (!isStorageError(e)) {
      dropSpare();
      throw e;
    }
    // A body that ended early (or ran long) is the uploader's problem, not the bucket's.
    if (e.hint === 'upload_length_mismatch' || u.body.sourceFailed()) {
      dropSpare();
      throw cutOff();
    }
    console.log(JSON.stringify({ event: 'storage_put_failed', tournamentId: u.tournamentId, backend: row.id, error: e.toJSON() }));
    const st = outcomeStatement(db, row, e.code);
    if (st) await st.run();
    // The bucket never saw the body when the driver could not be opened: it goes over whole.
    if (fallbackOk) return putPlatform(c, u, spare ?? u.body, true, row);
    throw storageUnavailable('storage_unavailable', e.hintText);
  }
  dropSpare();
  const driver = opened as StorageDriver;
  const stmts = [
    db
      .prepare(
        `INSERT INTO media_objects (id, tournament_id, backend_id, key, size, content_type, etag, created_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(crypto.randomUUID(), u.tournamentId, row.id, u.key, u.size, u.contentType, etag, u.userId, nowIso()),
  ];
  const ok = outcomeStatement(db, row, 'ok');
  if (ok) stmts.push(ok);
  // KEK rotation: keys that just worked are re-sealed under the current KEK (no-op when current).
  const reseal = await resealStatement(c, row);
  if (reseal) stmts.push(reseal);
  await db.batch(stmts);
  const publicUrl = row.mode === 'public' ? driver.publicUrl?.(u.key) : null;
  return json({ key: u.key, url: publicUrl || workerMediaUrl(u.key), backend: 'tenant', fallback: false }, 201);
}

/**
 * Reads the first bytes of the body and checks them (magic bytes against the declared type); the
 * rest stays in the request stream until a backend reads it.
 */
async function readUpload(c: Ctx, bucket: string, tournamentId: string, userId: string, size: number, declaredType: string): Promise<Upload> {
  const peeked = await peekStream(c.request.body!, SNIFF_BYTES);
  const check = validateUploadStart(declaredType, peeked.head, size);
  if ('error' in check) {
    await peeked.cancel();
    throw new HttpError(check.status, check.error, 'invalid_upload');
  }
  const rand = crypto.getRandomValues(new Uint8Array(4));
  const suffix = [...rand].map(b => b.toString(16).padStart(2, '0')).join('');
  return {
    tournamentId,
    userId,
    key: `${bucket}/${tournamentId}/${Date.now()}-${suffix}.${check.ext}`,
    size,
    body: peeked.resume(size),
    contentType: declaredType as ImageType,
  };
}

export async function upload(c: Ctx, p: Record<string, string>): Promise<Response> {
  requireUser(c);
  const tournamentId = c.url.searchParams.get('tournament_id') ?? '';
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(tournamentId)) throw badRequest('tournament_id is required');
  const actor = requireTournamentRole(c, tournamentId, 'admin');
  if (!(MEDIA_BUCKETS as readonly string[]).includes(p.bucket)) throw badRequest(`bucket must be one of ${MEDIA_BUCKETS.join(', ')}`);
  return storeImage(c, p.bucket, tournamentId, actor.userId);
}

/**
 * Stores the request body as an image of `tournamentId` in `bucket` (the checks, quota and backend
 * choice described at the top). The caller has already authorised the upload: POST /api/media/:bucket
 * (owner / co-admin) and POST /api/player/photo (a player, their own photo only).
 * Answers 201 {key, url, backend, fallback}.
 */
export async function storeImage(c: Ctx, bucket: string, tournamentId: string, userId: string): Promise<Response> {
  const actor = { userId };
  const p = { bucket };
  // Everything that can be refused without the body is refused before a byte is read: the headers,
  // where the file would go, the quota and the bucket's credentials. Then the body is read once,
  // straight into the backend, with nothing waiting in between (a body left sitting while the
  // Worker does other work costs CPU when it is finally pumped).
  const size = declaredLength(c.request.headers.get('content-length'));
  if (size > MAX_UPLOAD_BYTES) throw new HttpError(413, tooLargeText, 'too_large');
  const declaredType = (c.request.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
  if (!(UPLOAD_TYPES as readonly string[]).includes(declaredType)) throw new HttpError(415, 'Only JPG, PNG, or WebP images are allowed.', 'invalid_upload');
  if (size === 0 || !c.request.body) throw new HttpError(400, 'Empty upload.', 'invalid_upload');

  const db = c.env.DB;
  const row = await currentBackend(db, tournamentId);
  let fallbackUsed = 0;
  if (row?.fallback_enabled) {
    const r = await db
      .prepare(`SELECT COALESCE(SUM(size), 0) AS b FROM media_objects WHERE tournament_id = ? AND backend_id = ? AND fallback = 1 AND status = 'active'`)
      .bind(tournamentId, PLATFORM_BACKEND_ID)
      .first<{ b: number }>();
    fallbackUsed = r?.b ?? 0;
  }
  const plan = planUpload(
    row ? { status: row.status, fallback_enabled: row.fallback_enabled === 1, fallback_cap_bytes: row.fallback_cap_bytes } : null,
    fallbackUsed,
    size,
  );
  if (plan.target === 'none') throw storageUnavailable(plan.reason);

  if (plan.target === 'tenant') {
    await checkTenantCount(db, tournamentId);
    let opened: StorageDriver | StorageError;
    try {
      opened = await openDriver(c, row!);
    } catch (e) {
      if (!isStorageError(e)) throw e;
      opened = e;
    }
    const u = await readUpload(c, p.bucket, tournamentId, actor.userId, size, declaredType);
    return putTenant(c, u, row!, plan.fallbackOk, opened);
  }

  await reserveMedia(db, tournamentId, size);
  let u: Upload;
  try {
    u = await readUpload(c, p.bucket, tournamentId, actor.userId, size, declaredType);
  } catch (e) {
    await releaseMedia(db, tournamentId, size);
    throw e;
  }
  return putPlatform(c, u, u.body, plan.fallback, plan.fallback ? row : null, true);
}

/**
 * R2 key from a /media/<key> path. New uploads only use [A-Za-z0-9._/-], but objects
 * copied from Supabase Storage can contain spaces or unicode, so only control
 * characters, backslashes and empty or dot segments are refused.
 */
export function mediaKey(pathname: string): string | null {
  let key: string;
  try {
    key = decodeURIComponent(pathname.slice('/media/'.length));
  } catch {
    return null;
  }
  if (!key || key.length > 1024 || /[\u0000-\u001f\u007f\\]/.test(key)) return null;
  if (key.split('/').some(seg => seg === '' || seg === '.' || seg === '..')) return null;
  // private/: objects only their own routes serve after an auth check (payment screenshots, routes/funding.ts).
  if (key.startsWith('private/')) return null;
  return key;
}

const IMAGE_TYPES = new Set<string>(['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif']);

/** An object in a tenant bucket: redirect (public / presigned) or proxy. */
async function serveTenant(request: Request, env: Env, exec: ExecutionContext, url: URL, key: string, backendId: string, contentType: string | null): Promise<Response> {
  const row = await backendById(env.DB, backendId);
  if (!row) return new Response('Not found', { status: 404, headers: { 'cache-control': 'public, max-age=60' } });
  try {
    const driver = await openDriver({ env, url, exec }, row);
    const mode = serveMode(row.mode, { publicUrl: !!driver.publicUrl?.(key), presignGet: !!driver.presignGet && driver.capabilities.presignGet });
    if (mode === 'public') {
      return new Response(null, { status: 302, headers: { location: driver.publicUrl!(key)!, 'cache-control': 'public, max-age=86400', 'referrer-policy': 'no-referrer' } });
    }
    if (mode === 'presign') {
      const now = new Date();
      const signed = await driver.presignGet!(key, { expiresIn: PRESIGN_EXPIRES_SECONDS, signAt: bucketedSignTime(now, PRESIGN_WINDOW_SECONDS) });
      return new Response(null, {
        status: 302,
        headers: { location: signed, 'cache-control': `private, max-age=${presignCacheSeconds(now)}`, 'referrer-policy': 'no-referrer' },
      });
    }
    const object = await driver.get(key);
    if (!object) return new Response('Not found', { status: 404, headers: { 'cache-control': 'public, max-age=60' } });
    const type = (object.contentType && IMAGE_TYPES.has(object.contentType) ? object.contentType : contentType && IMAGE_TYPES.has(contentType) ? contentType : 'image/jpeg') as ImageType;
    const headers = new Headers(safeImageHeaders(type));
    if (object.etag) headers.set('etag', `"${object.etag}"`);
    headers.set('access-control-allow-origin', '*');
    const response = new Response(object.body, { status: 200, headers });
    exec.waitUntil(caches.default.put(new Request(url.toString(), { method: 'GET' }), response.clone()));
    return conditional(request, response);
  } catch (e) {
    if (!isStorageError(e)) throw e;
    console.log(JSON.stringify({ event: 'storage_serve_failed', backend: backendId, error: e.toJSON() }));
    return new Response('Storage unavailable', { status: 502, headers: { 'cache-control': 'no-store' } });
  }
}

/** GET|HEAD /media/<key> */
export async function serve(request: Request, env: Env, exec: ExecutionContext): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('Method not allowed', { status: 405, headers: { allow: 'GET, HEAD' } });
  const url = new URL(request.url);
  const key = mediaKey(url.pathname);
  if (!key) return new Response('Not found', { status: 404 });

  const cache = caches.default;
  const cacheKey = new Request(url.toString(), { method: 'GET' });
  const hit = await cache.match(cacheKey);
  if (hit) return conditional(request, hit);

  const row = await env.DB.prepare('SELECT backend_id, content_type FROM media_objects WHERE key = ?').bind(key).first<{ backend_id: string; content_type: string | null }>();
  if (row && row.backend_id !== PLATFORM_BACKEND_ID) return serveTenant(request, env, exec, url, key, row.backend_id, row.content_type);

  // Platform R2: every object uploaded before bring-your-own storage, and every object since that
  // went to Tourney storage.
  const object = await env.MEDIA.get(key);
  if (!object) return new Response('Not found', { status: 404, headers: { 'cache-control': 'public, max-age=60' } });

  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set('etag', object.httpEtag);
  headers.set('cache-control', 'public, max-age=31536000, immutable');
  headers.set('x-content-type-options', 'nosniff');
  // Uploaded files are images; this keeps an SVG copied from Supabase from running script.
  headers.set('content-security-policy', "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; sandbox");
  headers.set('access-control-allow-origin', '*');

  const response = new Response(object.body, { status: 200, headers });
  exec.waitUntil(cache.put(cacheKey, response.clone()));
  return conditional(request, response);
}

function conditional(request: Request, response: Response): Response {
  const etag = response.headers.get('etag');
  const inm = request.headers.get('if-none-match');
  if (etag && inm && inm.split(',').some(t => t.trim() === etag)) {
    return new Response(null, { status: 304, headers: response.headers });
  }
  return request.method === 'HEAD' ? new Response(null, { status: 200, headers: response.headers }) : response;
}
