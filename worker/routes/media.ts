/**
 * R2 media (replaces Supabase Storage buckets player-photos, team-logos, tournament-assets).
 *
 * Upload: POST /api/media/:bucket?tournament_id=<id>, raw image body (the tournament's
 *   owner or a co-admin). The browser already resized and re-encoded the image to WebP/JPEG;
 *   the Worker re-checks the type (declared and by magic bytes) and size, reserves the bytes
 *   against the tournament's and the platform's media quota (tournaments.media_bytes /
 *   media_count, 403 `quota_media` when full), then stores it under
 *   <bucket>/<tournament_id>/<timestamp>-<random>.<ext>. Keys are never reused, so the
 *   returned URL is stable and safe to cache forever.
 * Serve:  GET /media/<key>, public, immutable cache headers, edge-cached.
 */
import { requireTournamentRole, requireUser, type Ctx } from '../context';
import { HttpError, badRequest, json, notFound } from '../http';
import { GLOBAL_MEDIA_CAP_BYTES, MAX_MEDIA_BYTES_PER_TOURNAMENT, MAX_MEDIA_OBJECTS_PER_TOURNAMENT } from '../limits';
import { MEDIA_BUCKETS } from '../schema';

export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024; // same as the Supabase bucket limit

const TYPES: Record<string, { ext: string; magic: (b: Uint8Array) => boolean }> = {
  'image/webp': {
    ext: 'webp',
    magic: b => b.length > 12 && ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 12) === 'WEBP',
  },
  'image/jpeg': { ext: 'jpg', magic: b => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  'image/png': {
    ext: 'png',
    magic: b => b.length > 8 && b[0] === 0x89 && ascii(b, 1, 4) === 'PNG' && b[4] === 0x0d && b[5] === 0x0a,
  },
};

function ascii(b: Uint8Array, from: number, to: number): string {
  return String.fromCharCode(...b.subarray(from, to));
}

/** Pure check used by the upload route (and its unit test). */
export function validateUpload(contentType: string, bytes: Uint8Array): { ext: string } | { error: string; status: number } {
  const type = TYPES[contentType];
  if (!type) return { error: 'Only JPG, PNG, or WebP images are allowed.', status: 415 };
  if (bytes.byteLength === 0) return { error: 'Empty upload.', status: 400 };
  if (bytes.byteLength > MAX_UPLOAD_BYTES) return { error: 'Image must be 5 MB or smaller.', status: 413 };
  if (!type.magic(bytes)) return { error: 'File content does not match its image type.', status: 415 };
  return { ext: type.ext };
}

export function mediaUrl(env: Env, key: string): string {
  const base = (env.MEDIA_PUBLIC_BASE || '/media').replace(/\/+$/, '');
  return `${base}/${key}`;
}

/**
 * Count `bytes` against the tournament's and the platform's media caps in one conditional
 * UPDATE (so concurrent uploads cannot overshoot). 403 `quota_media` when a cap would be passed.
 */
async function reserveMedia(db: D1Database, tournamentId: string, bytes: number): Promise<void> {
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

export async function upload(c: Ctx, p: Record<string, string>): Promise<Response> {
  requireUser(c);
  const tournamentId = c.url.searchParams.get('tournament_id') ?? '';
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(tournamentId)) throw badRequest('tournament_id is required');
  const actor = requireTournamentRole(c, tournamentId, 'admin');
  if (!(MEDIA_BUCKETS as readonly string[]).includes(p.bucket)) throw badRequest(`bucket must be one of ${MEDIA_BUCKETS.join(', ')}`);
  const declared = Number(c.request.headers.get('content-length') ?? '0');
  if (declared > MAX_UPLOAD_BYTES) throw new HttpError(413, 'Image must be 5 MB or smaller.', 'too_large');
  const contentType = (c.request.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
  const bytes = new Uint8Array(await c.request.arrayBuffer());
  const check = validateUpload(contentType, bytes);
  if ('error' in check) throw new HttpError(check.status, check.error, 'invalid_upload');

  const rand = crypto.getRandomValues(new Uint8Array(4));
  const suffix = [...rand].map(b => b.toString(16).padStart(2, '0')).join('');
  const key = `${p.bucket}/${tournamentId}/${Date.now()}-${suffix}.${check.ext}`;
  await reserveMedia(c.env.DB, tournamentId, bytes.byteLength);
  try {
    await c.env.MEDIA.put(key, bytes, {
      httpMetadata: { contentType, cacheControl: 'public, max-age=31536000, immutable' },
      customMetadata: { uploadedBy: actor.userId },
    });
  } catch (e) {
    await releaseMedia(c.env.DB, tournamentId, bytes.byteLength);
    throw e;
  }
  return json({ key, url: mediaUrl(c.env, key) }, 201);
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
  return key;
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
