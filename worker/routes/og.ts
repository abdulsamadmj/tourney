/**
 * Per-tournament Open Graph images (docs/design/LINK_PREVIEWS.md; contract src/lib/og/contract.ts),
 * drawn on the server by Browser Run (worker/og/renderer.ts) from the card page below.
 *
 *   GET /og/t/<slug>/<kind>.png[?v=<hash>]   anyone, no session read. One D1 batch (worker/og/facts.ts:
 *       what the card shows, and its input hash) and one R2 read. The stored image when its `inputs`
 *       metadata is the current hash (`x-og-source: stored`); otherwise it is drawn now (the
 *       OgRenderer, about 8 s at most: `rendered`), stored and served. `Cache-Control` is immutable when
 *       `v` is the current hash (the page tags always carry it), else 5 minutes. A render that fails,
 *       times out or is over the browser budget: the previous image if there is one (`stale`), else the
 *       static /og/site/default.png (`fallback`), both for 60 s, nothing stored. Private, disabled and
 *       unknown tournaments always get the fallback and are never drawn.
 *   GET /og/card/<slug>/<kind>   the card page itself (HTML, noindex), what the browser screenshots.
 *   GET /api/tournaments/:id/og           owner / co-admin: each kind's hash, state and URL.
 *   POST /api/tournaments/:id/og/refresh  owner / co-admin, public tournaments, 6 an hour: draw now.
 * Pre-warm after writes: worker/og/prewarm.ts.
 *   PUT /api/tournaments/:id/og/:kind?inputs=<hex>[&summary=<text>]   the earlier in-browser upload,
 *       kept (harmless): its `inputs` never equal the server hash, so the server redraws over it.
 *
 * The edge (caches.default) keeps any answer EDGE_MAX_AGE at most, whatever the Cache-Control sent
 * to platforms says, so a tournament made private stops serving its image soon.
 */
import {
  OG_CONTENT_TYPES,
  OG_H,
  OG_INPUTS_RE,
  OG_KINDS,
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
  type OgImageType,
  type OgKind,
} from '../../src/lib/og/contract';
import type { Ctx } from '../context';
import { HttpError, badRequest, json, notFound, readJson } from '../http';
import { enforceRate, ogImageRateRule, ogRefreshRateRule } from '../limits';
import { cardHtmlOf } from '../og/card';
import { loadOgFacts, needsWrapped, ogKindState, ogKindStates, ogWrappedSummary, type OgFacts } from '../og/facts';
import { BACKGROUND_DEADLINE_MS, REQUEST_DEADLINE_MS, REQUEST_RENDER_MS, classifyRenderError, withDeadline } from '../og/policy';
import type { OgRenderResult } from '../og/renderer';
import { ogRenderer } from '../og/stub';
import { declaredLength } from './media';
import { manager, readCapped } from './soundboard';

type Params = Record<string, string>;

const LONG_CACHE = 'public, max-age=31536000, immutable';
const SHORT_CACHE = 'public, max-age=300';
const FALLBACK_CACHE = 'public, max-age=120';
/** A render that did not work: try again soon. */
const RETRY_CACHE = 'public, max-age=60';
/** Longest the edge (caches.default) keeps any copy. */
const EDGE_MAX_AGE = 300;
const EXTRA_SETTINGS_MAX_CHARS = 16_000;

const PATH_RE = /^\/og\/t\/([A-Za-z0-9_-]{1,80})\/(tournament|auction|wrapped|replay|fund)\.png$/;
const CARD_RE = /^\/og\/card\/([A-Za-z0-9_-]{1,80})\/(tournament|auction|wrapped|replay|fund)\/?$/;
const BASE_HEADERS = { 'x-content-type-options': 'nosniff', 'access-control-allow-origin': '*' };

/** Plain 1200x630 PNG in the default theme's ground colour, for when /og/site/default.png is missing. */
const BUILTIN_PNG_B64 =
  'iVBORw0KGgoAAAANSUhEUgAABLAAAAJ2AQMAAAB1jukfAAAAA1BMVEUKDh+5Zph3AAAAc0lEQVR42u3BAQ0AAADCoPdPbQ43oAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAXg1zqQAB6RqMPAAAAABJRU5ErkJggg==';
let builtin: Uint8Array | null = null;
const builtinPng = () => (builtin ??= Uint8Array.from(atob(BUILTIN_PNG_B64), ch => ch.charCodeAt(0)));

const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');

/* ------------------------------------------------------------------------------------ serving */

/** Copy for the edge cache: same body, Cache-Control capped at EDGE_MAX_AGE. */
function edgeCopy(res: Response): Response {
  const copy = new Response(res.clone().body, res);
  copy.headers.set('cache-control', `public, max-age=${Math.min(EDGE_MAX_AGE, maxAge(res.headers.get('cache-control')))}`);
  return copy;
}
const maxAge = (cc: string | null) => Number(/max-age=(\d+)/.exec(cc ?? '')?.[1] ?? 0);

async function fallback(env: Env, url: URL, cache = FALLBACK_CACHE): Promise<Response> {
  const headers = new Headers({ ...BASE_HEADERS, 'cache-control': cache, 'x-og-source': 'fallback' });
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

function imageResponse(body: ReadableStream | Uint8Array, size: number, type: string, hash: string, cache: string, source: string): Response {
  return new Response(body, {
    status: 200,
    headers: { ...BASE_HEADERS, 'content-type': type, 'content-length': String(size), 'cache-control': cache, etag: `"${hash}"`, 'x-og-source': source },
  });
}

/** Asks the renderer for one card; never throws, gives up waiting after `ms`. */
export function requestRender(env: Env, exec: ExecutionContext, facts: OgFacts, kind: OgKind, hash: string, origin: string, ms: number): Promise<OgRenderResult> {
  const job = { tournamentId: facts.row.id, kind, hash, html: cardHtmlOf(facts, kind, origin), summary: kind === 'wrapped' ? ogWrappedSummary(facts) : null };
  const failed = (e: unknown): OgRenderResult => ({ ok: false, reason: classifyRenderError(e), message: e instanceof Error ? e.message : String(e) });
  let work: Promise<OgRenderResult>;
  try {
    work = ogRenderer(env).render(job, 'request', Date.now() + Math.max(ms, REQUEST_RENDER_MS)).catch(failed);
  } catch (e) {
    return Promise.resolve(failed(e));
  }
  // The render goes on (and is stored) even when this request stops waiting for it.
  exec.waitUntil(work);
  return withDeadline<OgRenderResult>(work, ms, () => ({ ok: false, reason: 'timeout' }));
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

  const facts = await loadOgFacts(env.DB, { slug }, { wrapped: needsWrapped(kind) });
  let response: Response;
  if (!facts?.visible) {
    response = await fallback(env, url);
  } else {
    const { effective, hash } = ogKindState(facts, kind);
    const cache = versionMatches(v, hash) ? LONG_CACHE : SHORT_CACHE;
    const obj = await env.MEDIA.get(ogObjectKey(facts.row.id, effective));
    const objType = obj?.httpMetadata?.contentType ?? OG_CONTENT_TYPES.png;
    if (obj && obj.customMetadata?.inputs === hash) {
      response = imageResponse(obj.body, obj.size, objType, obj.customMetadata?.hash ?? hash, cache, 'stored');
    } else {
      const r = await requestRender(env, exec, facts, effective, hash, url.origin, REQUEST_DEADLINE_MS);
      if (r.ok) {
        await obj?.body.cancel().catch(() => undefined);
        response = imageResponse(r.bytes, r.bytes.byteLength, OG_CONTENT_TYPES[r.type], r.sha1, cache, r.source);
      } else if (obj) {
        response = imageResponse(obj.body, obj.size, objType, obj.customMetadata?.hash ?? 'stale', RETRY_CACHE, 'stale');
      } else {
        response = await fallback(env, url, RETRY_CACHE);
      }
      if (!r.ok) response.headers.set('x-og-render', r.reason);
    }
  }
  const forEdge = edgeCopy(response);
  forEdge.headers.set('x-og-cache', response.headers.get('cache-control') ?? '');
  exec.waitUntil(caches.default.put(cacheKey, forEdge).catch(() => undefined));
  return head(conditional(request, response));
}

/** GET /og/card/<slug>/<kind>: the card page Browser Run screenshots (public tournaments only). */
export async function card(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('Method not allowed', { status: 405, headers: { allow: 'GET, HEAD' } });
  const m = CARD_RE.exec(url.pathname);
  const facts = m ? await loadOgFacts(env.DB, { slug: m[1].toLowerCase() }, { wrapped: needsWrapped(m[2] as OgKind) }) : null;
  if (!m || !facts?.visible) {
    return new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8', 'x-robots-tag': 'noindex, nofollow', 'cache-control': FALLBACK_CACHE } });
  }
  const { effective, hash } = ogKindState(facts, m[2] as OgKind);
  const html = cardHtmlOf(facts, effective, url.origin);
  const headers = {
    'content-type': 'text/html; charset=utf-8',
    'cache-control': 'public, max-age=60',
    'x-robots-tag': 'noindex, nofollow',
    'x-og-hash': hash,
    'x-og-kind': effective,
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
    'content-security-policy':
      "default-src 'none'; img-src https: http: data:; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'",
  };
  return new Response(request.method === 'HEAD' ? null : html, { status: 200, headers });
}

/* ------------------------------------------------------------------------------------ admin */

export interface OgKindStatus {
  kind: OgKind;
  /** The kind whose image this URL serves (wrapped / replay before any sale: tournament). */
  effective: OgKind;
  /** The current input hash: the `?v=` of the page tags. */
  hash: string;
  /** The stored image has this hash. */
  upToDate: boolean;
  /** When the stored image (of any hash) was drawn. */
  at: string | null;
  type: OgImageType | null;
  /** `/og/t/<slug>/<kind>.png?v=<hash>` */
  path: string;
}

async function statusOf(env: Env, facts: OgFacts): Promise<{ visible: boolean; kinds: OgKindStatus[] }> {
  const states = ogKindStates(facts);
  const heads = new Map<OgKind, R2Object | null>();
  await Promise.all(
    [...new Set(OG_KINDS.map(k => states[k].effective))].map(async k => heads.set(k, facts.visible ? await env.MEDIA.head(ogObjectKey(facts.row.id, k)) : null)),
  );
  const kinds = OG_KINDS.map((kind): OgKindStatus => {
    const { effective, hash } = states[kind];
    const h = heads.get(effective) ?? null;
    return {
      kind,
      effective,
      hash,
      upToDate: !!h && h.customMetadata?.inputs === hash,
      at: h ? (h.customMetadata?.renderedAt ?? h.uploaded.toISOString()) : null,
      type: h ? (h.httpMetadata?.contentType === OG_CONTENT_TYPES.jpeg ? 'jpeg' : 'png') : null,
      path: `/og/t/${encodeURIComponent(facts.row.slug)}/${kind}.png?v=${hash}`,
    };
  });
  return { visible: facts.visible, kinds };
}

/** GET /api/tournaments/:id/og (owner / co-admin) */
export async function status(c: Ctx, p: Params): Promise<Response> {
  await manager(c, p.id);
  const facts = await loadOgFacts(c.env.DB, { id: p.id }, { wrapped: true });
  if (!facts) throw notFound('Tournament not found');
  return json({ ...(await statusOf(c.env, facts)), usage: await ogRenderer(c.env).usage().catch(() => null) });
}

/** POST /api/tournaments/:id/og/refresh {force?} (owner / co-admin): draws the images now and answers with the new state. */
export async function refresh(c: Ctx, p: Params): Promise<Response> {
  await manager(c, p.id);
  const body = await readJson(c.request).catch(() => ({}) as Record<string, unknown>);
  const force = body.force === true;
  const facts = await loadOgFacts(c.env.DB, { id: p.id }, { wrapped: false });
  if (!facts) throw notFound('Tournament not found');
  if (!facts.visible) throw new HttpError(409, 'Link preview images are made for public tournaments only.', 'og_private');
  await enforceRate(c, [ogRefreshRateRule(p.id)]);
  const work = ogRenderer(c.env).refresh(p.id, c.url.origin, force);
  c.exec.waitUntil(work.catch(() => undefined));
  const results = await withDeadline(work.catch(() => null), BACKGROUND_DEADLINE_MS, () => null);
  const now = await loadOgFacts(c.env.DB, { id: p.id }, { wrapped: true });
  return json({ ...(await statusOf(c.env, now ?? facts)), results, done: results !== null });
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
  let og = {};
  try {
    og = ogMapOf(row.og ? JSON.parse(row.og) : null);
  } catch {
    og = {};
  }
  return json({ kind, entry, og, stored: !sameBytes }, sameBytes ? 200 : 201);
}
