/**
 * Per-tournament Open Graph images (docs/design/LINK_PREVIEWS.md WP2; contract src/lib/og/contract.ts).
 * The cards are drawn in an admin's browser (src/features/og/**) and uploaded here; the Worker only
 * stores and serves bytes (Workers Free: no image work on the server).
 *
 *   PUT /api/tournaments/:id/og/:kind?inputs=<hex>[&summary=<text>]   owner / co-admin. Raw PNG or
 *       JPEG body, <= OG_MAX_BYTES, sniffed, exactly 1200x630 (IHDR / SOF). Stored in the platform R2
 *       bucket (MEDIA) as og/<id>/<kind>.png and described by extra_settings.og[kind] (merged with
 *       json_patch, like the settings PATCH). `summary`: wrapped only, <= 160 characters.
 *       -> { kind, entry, og, stored }
 *   GET /og/t/<slug>/<kind>.png[?v=<hash>]   anyone, no session read. A public tournament's stored
 *       image, else the static /og/site/default.png (private and disabled tournaments always get it).
 *
 * Serving costs one edge-cache lookup on a hit; on a miss one cached slug lookup (D1 at most once a
 * minute per location) and one R2 read. The edge keeps copies EDGE_MAX_AGE at most, whatever the
 * Cache-Control sent to platforms says, so a tournament made private stops serving its image soon.
 */
import {
  OG_CONTENT_TYPES,
  OG_H,
  OG_INPUTS_RE,
  OG_MAX_BYTES,
  OG_SETTINGS_KEY,
  OG_W,
  isOgKind,
  ogEntryOf,
  ogMapOf,
  ogObjectKey,
  parseOgSummary,
  sniffOgImage,
  versionMatches,
  type OgEntry,
  type OgKind,
} from '../../src/lib/og/contract';
import type { Ctx } from '../context';
import { HttpError, badRequest, json, notFound } from '../http';
import { enforceRate, ogImageRateRule } from '../limits';
import { declaredLength } from './media';
import { manager, readCapped } from './soundboard';

type Params = Record<string, string>;

const LONG_CACHE = 'public, max-age=31536000, immutable';
const SHORT_CACHE = 'public, max-age=300';
const FALLBACK_CACHE = 'public, max-age=120';
/** Longest the edge (caches.default) keeps any copy. */
const EDGE_MAX_AGE = 300;
/** Slug lookups are cached this long per location. */
const LOOKUP_TTL = 60;
const EXTRA_SETTINGS_MAX_CHARS = 16_000;

const PATH_RE = /^\/og\/t\/([A-Za-z0-9_-]{1,80})\/(tournament|auction|wrapped|replay)\.png$/;
const BASE_HEADERS = { 'x-content-type-options': 'nosniff', 'access-control-allow-origin': '*' };

/** Plain 1200x630 PNG in the default theme's ground colour, for when /og/site/default.png is missing. */
const BUILTIN_PNG_B64 =
  'iVBORw0KGgoAAAANSUhEUgAABLAAAAJ2AQMAAAB1jukfAAAAA1BMVEUKDh+5Zph3AAAAc0lEQVR42u3BAQ0AAADCoPdPbQ43oAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAXg1zqQAB6RqMPAAAAABJRU5ErkJggg==';
let builtin: Uint8Array | null = null;
const builtinPng = () => (builtin ??= Uint8Array.from(atob(BUILTIN_PNG_B64), ch => ch.charCodeAt(0)));

const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');

/* ------------------------------------------------------------------------------------ serving */

interface Lookup {
  id: string;
  visible: boolean;
  og: Partial<Record<OgKind, OgEntry>>;
}

const lookupKey = (origin: string, slug: string) => new Request(`${origin}/__edge/og-lookup/${slug.toLowerCase()}`, { method: 'GET' });

/** The tournament of a slug and its og entries; from the edge cache unless `fresh`. */
async function lookup(env: Env, origin: string, slug: string, exec: ExecutionContext, fresh = false): Promise<Lookup | null> {
  const key = lookupKey(origin, slug);
  const hit = fresh ? undefined : await caches.default.match(key).catch(() => undefined);
  if (hit) return (await hit.json()) as Lookup | null;
  const row = await env.DB.prepare(
    `SELECT t.id AS id, t.is_public AS is_public, t.disabled_at AS disabled_at, json_extract(s.extra_settings, '$.${OG_SETTINGS_KEY}') AS og
       FROM tournaments t LEFT JOIN tournament_settings s ON s.tournament_id = t.id WHERE t.slug = ?`,
  )
    .bind(slug)
    .first<{ id: string; is_public: number; disabled_at: string | null; og: string | null }>();
  let og: Lookup['og'] = {};
  if (row?.og) {
    try {
      og = ogMapOf(JSON.parse(row.og));
    } catch {
      og = {};
    }
  }
  const value: Lookup | null = row ? { id: row.id, visible: !!row.is_public && !row.disabled_at, og: row.is_public ? og : {} } : null;
  const stored = new Response(JSON.stringify(value), { headers: { 'content-type': 'application/json', 'cache-control': `public, max-age=${LOOKUP_TTL}` } });
  exec.waitUntil(caches.default.put(key, stored).catch(() => undefined));
  return value;
}

/** Copy for the edge cache: same body, Cache-Control capped at EDGE_MAX_AGE. */
function edgeCopy(res: Response): Response {
  const copy = new Response(res.clone().body, res);
  copy.headers.set('cache-control', `public, max-age=${Math.min(EDGE_MAX_AGE, maxAge(res.headers.get('cache-control')))}`);
  return copy;
}
const maxAge = (cc: string | null) => Number(/max-age=(\d+)/.exec(cc ?? '')?.[1] ?? 0);

async function fallback(env: Env, url: URL): Promise<Response> {
  const headers = new Headers({ ...BASE_HEADERS, 'cache-control': FALLBACK_CACHE, 'x-og-source': 'fallback' });
  try {
    const res = await env.ASSETS.fetch(new Request(new URL('/og/site/default.png', url.origin), { method: 'GET' }));
    const type = res.headers.get('content-type') ?? '';
    if (res.ok && type.startsWith('image/')) {
      headers.set('content-type', type);
      const len = res.headers.get('content-length');
      if (len) headers.set('content-length', len);
      return new Response(res.body, { status: 200, headers });
    }
    await res.body?.cancel().catch(() => undefined);
  } catch {
    // no assets binding (tests) or not built: the built-in image
  }
  const png = builtinPng();
  headers.set('content-type', 'image/png');
  headers.set('content-length', String(png.byteLength));
  headers.set('x-og-source', 'builtin');
  return new Response(png, { status: 200, headers });
}

function conditional(request: Request, response: Response): Response {
  const etag = response.headers.get('etag');
  const inm = request.headers.get('if-none-match');
  if (etag && inm && inm.split(',').some(t => t.trim() === etag)) {
    response.body?.cancel().catch(() => undefined);
    return new Response(null, { status: 304, headers: response.headers });
  }
  return response;
}

/** GET / HEAD /og/t/<slug>/<kind>.png */
export async function serve(request: Request, env: Env, exec: ExecutionContext): Promise<Response> {
  const url = new URL(request.url);
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response('Method not allowed', { status: 405, headers: { ...BASE_HEADERS, allow: 'GET, HEAD' } });
  }
  const m = PATH_RE.exec(url.pathname);
  if (!m) return new Response('Not found', { status: 404, headers: { ...BASE_HEADERS, 'cache-control': FALLBACK_CACHE } });
  const slug = m[1].toLowerCase();
  const kind = m[2] as OgKind;
  const v = url.searchParams.get('v');
  // Only `v` varies the answer: any other query string shares the cached copy.
  const cacheKey = new Request(`${url.origin}/og/t/${slug}/${kind}.png${v ? `?v=${encodeURIComponent(v)}` : ''}`, { method: 'GET' });
  const head = (r: Response) => (request.method === 'HEAD' ? new Response(null, { status: r.status, headers: r.headers }) : r);

  const hit = await caches.default.match(cacheKey).catch(() => undefined);
  if (hit) {
    const r = new Response(hit.body, hit);
    // the edge copy carries the capped max-age; give platforms the real one back
    const real = hit.headers.get('x-og-cache');
    if (real) r.headers.set('cache-control', real);
    r.headers.delete('x-og-cache');
    return head(conditional(request, r));
  }

  let t = await lookup(env, url.origin, slug, exec);
  // A `v` the cached lookup does not know is probably a fresh upload: ask D1 again.
  if (t && v && v !== '0' && !(t.og[kind] && versionMatches(v, t.og[kind].hash))) t = await lookup(env, url.origin, slug, exec, true);
  const entry = t?.visible ? t.og[kind] : undefined;
  let response: Response | null = null;
  if (t && entry) {
    const obj = await env.MEDIA.get(ogObjectKey(t.id, kind));
    if (obj) {
      // The object's own hash: the slug lookup may be up to a minute older than the bytes.
      const hash = obj.customMetadata?.hash ?? entry.hash;
      response = new Response(obj.body, {
        status: 200,
        headers: {
          ...BASE_HEADERS,
          'content-type': obj.httpMetadata?.contentType ?? OG_CONTENT_TYPES[entry.type],
          'content-length': String(obj.size),
          'cache-control': versionMatches(v, hash) ? LONG_CACHE : SHORT_CACHE,
          etag: `"${hash}"`,
          'x-og-source': 'stored',
        },
      });
    }
  }
  response ??= await fallback(env, url);
  const forEdge = edgeCopy(response);
  forEdge.headers.set('x-og-cache', response.headers.get('cache-control') ?? '');
  exec.waitUntil(caches.default.put(cacheKey, forEdge).catch(() => undefined));
  return head(conditional(request, response));
}

/* ------------------------------------------------------------------------------------ upload */

const tooLarge = () => new HttpError(413, `A link preview image must be ${OG_MAX_BYTES / 1024} KB or smaller.`, 'too_large');

/** PUT /api/tournaments/:id/og/:kind (raw body) */
export async function upload(c: Ctx, p: Params): Promise<Response> {
  const userId = await manager(c, p.id);
  if (!isOgKind(p.kind)) throw notFound('Unknown image kind');
  const kind = p.kind;
  const inputs = c.url.searchParams.get('inputs') ?? '';
  if (!OG_INPUTS_RE.test(inputs)) throw badRequest('inputs must be 8-64 lowercase hex characters');
  const summaryRaw = c.url.searchParams.get('summary');
  let summary: string | null = null;
  if (summaryRaw !== null) {
    if (kind !== 'wrapped') throw badRequest('summary is only accepted for the wrapped image');
    const s = parseOgSummary(summaryRaw);
    if (s && typeof s === 'object') throw new HttpError(400, s.error, 'invalid_summary');
    summary = s;
  }

  const size = declaredLength(c.request.headers.get('content-length'));
  if (size > OG_MAX_BYTES) throw tooLarge();
  if (size === 0 || !c.request.body) throw new HttpError(400, 'Empty upload.', 'invalid_upload');
  const bytes = await readCapped(c.request.body, OG_MAX_BYTES);
  if (!bytes) throw tooLarge();
  if (bytes.byteLength !== size) throw new HttpError(400, 'The upload was cut off. Try again.', 'invalid_upload');
  const img = sniffOgImage(bytes);
  if (!img) throw new HttpError(415, 'Only PNG or JPEG images are allowed.', 'invalid_upload');
  if (img.width !== OG_W || img.height !== OG_H) {
    throw new HttpError(422, `The image must be ${OG_W}x${OG_H} (got ${img.width}x${img.height}).`, 'invalid_dimensions');
  }

  const hash = hex(await crypto.subtle.digest('SHA-1', bytes));
  const db = c.env.DB;
  const current = await db
    .prepare(`SELECT json_extract(extra_settings, '$.${OG_SETTINGS_KEY}.' || ?1) AS e FROM tournament_settings WHERE tournament_id = ?2`)
    .bind(kind, p.id)
    .first<{ e: string | null }>();
  if (!current) throw notFound('Tournament not found');
  let prev: OgEntry | null = null;
  try {
    prev = current.e ? ogEntryOf(JSON.parse(current.e)) : null;
  } catch {
    prev = null;
  }
  const key = ogObjectKey(p.id, kind);
  // The same bytes again (only the inputs moved, e.g. a field the card does not show) are not rewritten.
  const sameBytes = prev?.hash === hash && !!(await c.env.MEDIA.head(key));
  if (!sameBytes) {
    await enforceRate(c, [ogImageRateRule(p.id)]);
    await c.env.MEDIA.put(key, bytes, {
      httpMetadata: { contentType: OG_CONTENT_TYPES[img.type], cacheControl: SHORT_CACHE },
      customMetadata: { uploadedBy: userId, inputs, kind, hash },
    });
  }

  const entry: OgEntry = { hash, inputs, at: new Date().toISOString(), type: img.type, ...(summary ? { summary } : {}) };
  // Merge patch: every field named, so a summary that went away is removed (null).
  const patch = { [OG_SETTINGS_KEY]: { [kind]: { ...entry, summary: summary ?? null } } };
  const row = await db
    .prepare(
      `UPDATE tournament_settings SET extra_settings = json_patch(COALESCE(extra_settings, '{}'), ?1)
        WHERE tournament_id = ?2 AND length(json_patch(COALESCE(extra_settings, '{}'), ?1)) <= ?3
        RETURNING json_extract(extra_settings, '$.${OG_SETTINGS_KEY}') AS og`,
    )
    .bind(JSON.stringify(patch), p.id, EXTRA_SETTINGS_MAX_CHARS)
    .first<{ og: string | null }>();
  if (!row) throw badRequest('extra_settings is too large');
  const slug = await db.prepare('SELECT slug FROM tournaments WHERE id = ?').bind(p.id).first<{ slug: string }>();
  if (slug) c.exec.waitUntil(caches.default.delete(lookupKey(c.url.origin, slug.slug)).catch(() => false));
  let og = {};
  try {
    og = ogMapOf(row.og ? JSON.parse(row.og) : null);
  } catch {
    og = {};
  }
  return json({ kind, entry, og, stored: !sameBytes }, sameBytes ? 200 : 201);
}
