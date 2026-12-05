/**
 * Soundboard (contract: src/lib/soundboard/types.ts). Sounds come from myinstants.com (searched
 * and imported server side) or are uploaded, and are stored in the platform R2 bucket (MEDIA)
 * under soundboard/<tournamentId>/<sha1 of the bytes>.<mp3|ogg|wav>, whatever storage the
 * tournament uses for photos. The board itself is `extra_settings.soundboard`, written by the
 * settings PATCH (worker/routes/tournaments.ts, validated by src/lib/tournament/soundboard.ts and
 * storedSoundsProblem() below).
 *
 *   GET  /api/soundboard/search?q=&page=                 organisers (owner / co-admin of any
 *        tournament, platform admins): 401 signed out, 403 otherwise. One myinstants page, parsed,
 *        edge-cached for a day; empty q = the trending list. -> SoundSearchResult
 *   POST /api/tournaments/:id/soundboard/import { url }  owner / co-admin. url exactly
 *        https://www.myinstants.com/media/sounds/<file>; redirects are followed only on that host
 *        and path; <= SOUND_MAX_BYTES; audio sniffed. -> { url, bytes, stored }
 *   POST /api/tournaments/:id/soundboard/sounds          owner / co-admin; raw mp3 / ogg / wav body,
 *        <= SOUND_MAX_BYTES, sniffed. -> { url, bytes, stored }
 *   GET  /api/tournaments/:id/soundboard/sounds/:file    same visibility as the auction; immutable
 *        (content-hash names), byte ranges, public tournaments through the edge cache.
 *   POST /api/tournaments/:id/soundboard/play { pad_id } owner / co-admin; the pad must be in the
 *        stored board; unless the target is 'console' the AuctionRoom sends an SfxMessage to the
 *        auction sockets (at most 3 a second per tournament, else 429).
 *        -> { ok: true, broadcast, sent, url, volume }
 *
 * Tests point the myinstants fetches at a local fake with MYINSTANTS_BASE (honoured on localhost
 * only, like GOOGLE_OAUTH_MOCK). Search results and the import check always use the real origin.
 */
import { requireTournamentRole, requireUser, room, visibleTournament, type Ctx } from '../context';
import { HttpError, badRequest, forbidden, json, notFound, readJson } from '../http';
import { isLocalRequest, enforceRate, MAX_SOUNDS_PER_TOURNAMENT, soundSearchRateRule, soundStoreRateRule } from '../limits';
import { SOUND_MAX_BYTES, type SfxMessage, type SoundSearchResult, type SoundboardConfig } from '../../src/lib/soundboard/types';
import { SOUND_FILE_RE, padVolume, soundFileOf, soundPath, soundboardOf, type SoundExt } from '../../src/lib/tournament/soundboard';
import {
  MYINSTANTS_ORIGIN,
  MYINSTANTS_PAGE_SIZE,
  SEARCH_MAX_PAGE,
  SOUND_CONTENT_TYPES,
  USER_AGENT,
  importFileOf,
  normaliseQuery,
  parseResultsPage,
  searchPageUrl,
  sniffSound,
} from '../soundboard/myinstants';
import { declaredLength } from './media';

type Params = Record<string, string>;

const SOUND_CACHE = 'max-age=31536000, immutable';
const SEARCH_EDGE_TTL = 86_400;
/** Largest myinstants page read (they are about 94 KB). */
const PAGE_MAX_BYTES = 1_000_000;
const MAX_REDIRECTS = 2;
const BASE_HEADERS = { 'x-content-type-options': 'nosniff' };

const soundDirKey = (tournamentId: string) => `soundboard/${tournamentId}/`;
const soundObjectKey = (tournamentId: string, file: string) => `${soundDirKey(tournamentId)}${file}`;

/** Owner / co-admin of an existing tournament (a platform admin passes the role check for any id). */
export async function manager(c: Ctx, tournamentId: string): Promise<string> {
  requireUser(c);
  const actor = requireTournamentRole(c, tournamentId, 'admin');
  if (actor.isPlatformAdmin) {
    const t = await c.env.DB.prepare('SELECT 1 FROM tournaments WHERE id = ?').bind(tournamentId).first();
    if (!t) throw notFound('Tournament not found');
  }
  return actor.userId;
}

/** Where myinstants requests go: MYINSTANTS_BASE on localhost (tests), else the real site. */
function upstreamBase(c: Ctx): string {
  const v = c.env.MYINSTANTS_BASE?.trim();
  if (!v || !isLocalRequest(c)) return MYINSTANTS_ORIGIN;
  try {
    const u = new URL(v);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.origin : MYINSTANTS_ORIGIN;
  } catch {
    return MYINSTANTS_ORIGIN;
  }
}

/** GET on the myinstants host: a plain User-Agent and nothing about the user; no cookies, no referrer. */
function upstreamFetch(url: string, accept: string): Promise<Response> {
  return fetch(url, { method: 'GET', redirect: 'manual', headers: { 'user-agent': USER_AGENT, accept } });
}

/** Reads a body up to `max` bytes; null (and the stream cancelled) when it is longer. */
export async function readCapped(body: ReadableStream<Uint8Array> | null, max: number): Promise<Uint8Array | null> {
  if (!body) return new Uint8Array(0);
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const ch of chunks) {
    out.set(ch, at);
    at += ch.byteLength;
  }
  return out;
}

const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');

/* ------------------------------------------------------------------------------------ search */

/** Owner or co-admin of at least one tournament, or a platform admin. */
function requireOrganiserOfAny(c: Ctx): string {
  const actor = requireUser(c);
  if (actor.isPlatformAdmin) return actor.userId;
  if (actor.role !== 'admin' || !Object.keys(actor.memberships).length) throw forbidden('Only tournament organisers can search sounds.');
  return actor.userId;
}

/** GET /api/soundboard/search?q=&page= */
export async function search(c: Ctx): Promise<Response> {
  const userId = requireOrganiserOfAny(c);
  const q = normaliseQuery(c.url.searchParams.get('q'));
  const pageRaw = c.url.searchParams.get('page');
  const page = pageRaw === null || pageRaw === '' ? 1 : Number(pageRaw);
  if (!Number.isInteger(page) || page < 1 || page > SEARCH_MAX_PAGE) throw badRequest(`page must be 1-${SEARCH_MAX_PAGE}`);
  await enforceRate(c, [soundSearchRateRule(userId)]);

  const cacheKey = new Request(`${c.url.origin}/__edge/soundboard-search?${new URLSearchParams({ q, page: String(page) })}`, { method: 'GET' });
  const hit = await caches.default.match(cacheKey);
  let result: SoundSearchResult;
  if (hit) {
    result = (await hit.json()) as SoundSearchResult;
  } else {
    result = await searchUpstream(upstreamBase(c), q, page);
    const stored = new Response(JSON.stringify(result), {
      headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': `public, max-age=${SEARCH_EDGE_TTL}` },
    });
    c.exec.waitUntil(caches.default.put(cacheKey, stored).catch(() => undefined));
  }
  return json(result, 200, { 'cache-control': 'private, max-age=300' });
}

async function searchUpstream(base: string, q: string, page: number): Promise<SoundSearchResult> {
  let res: Response;
  try {
    res = await upstreamFetch(searchPageUrl(base, q, page), 'text/html');
  } catch (e) {
    console.error(JSON.stringify({ event: 'myinstants_search_failed', message: String(e) }));
    throw new HttpError(502, 'myinstants did not answer. Try again.', 'upstream_error');
  }
  // The site answers 404 past the last page (and for a search with no results).
  if (res.status === 404) {
    await res.body?.cancel().catch(() => undefined);
    return { results: [], page, hasMore: false };
  }
  if (!res.ok) {
    await res.body?.cancel().catch(() => undefined);
    throw new HttpError(502, `myinstants answered ${res.status}. Try again.`, 'upstream_error');
  }
  const bytes = await readCapped(res.body, PAGE_MAX_BYTES);
  if (!bytes) throw new HttpError(502, 'myinstants sent an unexpected page.', 'upstream_error');
  const results = parseResultsPage(new TextDecoder().decode(bytes));
  return { results, page, hasMore: results.length >= MYINSTANTS_PAGE_SIZE && page < SEARCH_MAX_PAGE };
}

/* ------------------------------------------------------------------------------------ storing */

/**
 * Stores sniffed audio as soundboard/<id>/<sha1>.<ext>. An identical sound already stored is not
 * rewritten (and not counted); a new one counts against the daily rate and the per-tournament cap.
 */
async function storeSound(c: Ctx, tournamentId: string, bytes: Uint8Array, userId: string, source: string): Promise<Response> {
  if (!bytes.byteLength) throw new HttpError(400, 'Empty sound.', 'invalid_upload');
  if (bytes.byteLength > SOUND_MAX_BYTES) throw tooLarge();
  const ext = sniffSound(bytes.subarray(0, 64));
  if (!ext) throw new HttpError(415, 'Only MP3, Ogg or WAV audio is allowed.', 'invalid_upload');
  const file = `${hex(await crypto.subtle.digest('SHA-1', bytes))}.${ext}`;
  const key = soundObjectKey(tournamentId, file);
  const url = soundPath(tournamentId, file);
  if (await c.env.MEDIA.head(key)) return json({ url, bytes: bytes.byteLength, stored: false });
  const listed = await c.env.MEDIA.list({ prefix: soundDirKey(tournamentId), limit: MAX_SOUNDS_PER_TOURNAMENT });
  if (listed.objects.length >= MAX_SOUNDS_PER_TOURNAMENT) {
    throw new HttpError(409, `This tournament already has ${MAX_SOUNDS_PER_TOURNAMENT} stored sounds.`, 'too_many_sounds');
  }
  await enforceRate(c, [soundStoreRateRule(tournamentId)]);
  await c.env.MEDIA.put(key, bytes, {
    httpMetadata: { contentType: SOUND_CONTENT_TYPES[ext], cacheControl: `public, ${SOUND_CACHE}` },
    customMetadata: { uploadedBy: userId, source: source.slice(0, 200) },
  });
  return json({ url, bytes: bytes.byteLength, stored: true }, 201);
}

const tooLarge = () => new HttpError(413, `A sound must be ${SOUND_MAX_BYTES / 1_000_000} MB or smaller.`, 'too_large');

/** POST /api/tournaments/:id/soundboard/sounds (raw body) */
export async function upload(c: Ctx, p: Params): Promise<Response> {
  const userId = await manager(c, p.id);
  const size = declaredLength(c.request.headers.get('content-length'));
  if (size > SOUND_MAX_BYTES) throw tooLarge();
  if (size === 0 || !c.request.body) throw new HttpError(400, 'Empty upload.', 'invalid_upload');
  const bytes = await readCapped(c.request.body, SOUND_MAX_BYTES);
  if (!bytes) throw tooLarge();
  if (bytes.byteLength !== size) throw new HttpError(400, 'The upload was cut off. Try again.', 'invalid_upload');
  return storeSound(c, p.id, bytes, userId, 'upload');
}

/** POST /api/tournaments/:id/soundboard/import { url } */
export async function importSound(c: Ctx, p: Params): Promise<Response> {
  const userId = await manager(c, p.id);
  const body = await readJson<{ url?: unknown }>(c.request);
  const file = importFileOf(body.url);
  if (!file) throw new HttpError(400, `url must be a sound on ${MYINSTANTS_ORIGIN}/media/sounds/`, 'bad_source');
  const base = upstreamBase(c);
  let target = `${base}/media/sounds/${file}`;
  let res: Response | null = null;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    try {
      res = await upstreamFetch(target, 'audio/*');
    } catch (e) {
      console.error(JSON.stringify({ event: 'myinstants_import_failed', message: String(e) }));
      throw new HttpError(502, 'myinstants did not answer. Try again.', 'upstream_error');
    }
    if (res.status < 300 || res.status > 399) break;
    await res.body?.cancel().catch(() => undefined);
    // Follow only to another sound on the same host.
    const loc = res.headers.get('location');
    let next: URL | null = null;
    try {
      next = loc ? new URL(loc, target) : null;
    } catch {
      next = null;
    }
    if (!next || next.origin !== base || !next.pathname.startsWith('/media/sounds/') || next.search || hop === MAX_REDIRECTS) {
      throw new HttpError(502, 'myinstants redirected the sound somewhere else.', 'bad_source');
    }
    target = next.toString();
    res = null;
  }
  if (!res) throw new HttpError(502, 'myinstants redirected the sound somewhere else.', 'bad_source');
  if (res.status === 404) {
    await res.body?.cancel().catch(() => undefined);
    throw new HttpError(404, 'That sound is not on myinstants any more.', 'not_found');
  }
  if (!res.ok) {
    await res.body?.cancel().catch(() => undefined);
    throw new HttpError(502, `myinstants answered ${res.status}. Try again.`, 'upstream_error');
  }
  const declared = Number(res.headers.get('content-length') ?? '');
  if (Number.isFinite(declared) && declared > SOUND_MAX_BYTES) {
    await res.body?.cancel().catch(() => undefined);
    throw tooLarge();
  }
  const bytes = await readCapped(res.body, SOUND_MAX_BYTES);
  if (!bytes) throw tooLarge();
  return storeSound(c, p.id, bytes, userId, `myinstants:${file}`);
}

/**
 * Settings PATCH helper: why a board's pad urls are not all stored sounds of the tournament (one R2
 * list), or null when they are. The shape was already checked by parseSoundboardConfig.
 */
export async function storedSoundsProblem(env: Env, tournamentId: string, board: SoundboardConfig): Promise<string | null> {
  if (!board.pads.length) return null;
  const prefix = soundDirKey(tournamentId);
  const files = new Set<string>();
  let cursor: string | undefined;
  for (let page = 0; page < 2; page++) {
    const res = await env.MEDIA.list({ prefix, cursor, limit: 1000 });
    for (const o of res.objects) files.add(o.key.slice(prefix.length));
    if (!res.truncated) break;
    cursor = res.cursor;
  }
  const missing = board.pads.find(pad => !files.has(soundFileOf(tournamentId, pad.url) ?? ''));
  return missing ? `soundboard: the sound of pad "${missing.id}" is not stored for this tournament (import or upload it first)` : null;
}

/* ------------------------------------------------------------------------------------ serving */

/** GET /api/tournaments/:id/soundboard/sounds/:file */
export async function serveSound(c: Ctx, p: Params): Promise<Response> {
  const t = await visibleTournament(c, p.id);
  const m = SOUND_FILE_RE.exec(p.file);
  if (!m) throw notFound();
  return serveStoredAudio(c, t.is_public, soundObjectKey(p.id, p.file), SOUND_CONTENT_TYPES[m[2] as SoundExt]);
}

/**
 * Serves an immutable (content-hash named) audio object of MEDIA: byte ranges, ETag / 304, and for
 * public tournaments the edge cache. The caller has already checked visibility. Also used for the
 * Auction Wrapped music (worker/routes/wrapped.ts).
 */
export async function serveStoredAudio(c: Ctx, isPublic: boolean, key: string, contentType: string): Promise<Response> {
  const range = c.request.headers.get('range');
  // The edge cache answers ranges of a cached full response itself.
  const cacheKey = new Request(c.url.toString(), { method: 'GET', headers: range ? { range } : {} });
  if (isPublic) {
    const hit = await caches.default.match(cacheKey);
    if (hit) return conditional(c.request, hit);
  }
  const obj = await c.env.MEDIA.get(key, range ? { range: c.request.headers } : {});
  if (!obj) return new Response('Not found', { status: 404, headers: { ...BASE_HEADERS, 'cache-control': 'public, max-age=60' } });
  const headers = new Headers({
    ...BASE_HEADERS,
    'content-type': contentType,
    'cache-control': `${isPublic ? 'public' : 'private'}, ${SOUND_CACHE}`,
    etag: obj.httpEtag,
    'accept-ranges': 'bytes',
    'content-security-policy': "default-src 'none'; sandbox",
  });
  const r = obj.range as { offset?: number; length?: number } | undefined;
  if (range && r && typeof r.offset === 'number') {
    const length = r.length ?? obj.size - r.offset;
    headers.set('content-range', `bytes ${r.offset}-${r.offset + length - 1}/${obj.size}`);
    headers.set('content-length', String(length));
    return new Response(obj.body, { status: 206, headers });
  }
  headers.set('content-length', String(obj.size));
  const response = new Response(obj.body, { status: 200, headers });
  if (isPublic && !range) c.exec.waitUntil(caches.default.put(cacheKey, response.clone()).catch(() => undefined));
  return conditional(c.request, response);
}

function conditional(request: Request, response: Response): Response {
  const etag = response.headers.get('etag');
  const inm = request.headers.get('if-none-match');
  if (etag && inm && inm.split(',').some(t => t.trim() === etag)) return new Response(null, { status: 304, headers: response.headers });
  return response;
}

/* ------------------------------------------------------------------------------------ playing */

/** POST /api/tournaments/:id/soundboard/play { pad_id } */
export async function play(c: Ctx, p: Params): Promise<Response> {
  await manager(c, p.id);
  const body = await readJson<{ pad_id?: unknown }>(c.request);
  if (typeof body.pad_id !== 'string' || !body.pad_id) throw badRequest('pad_id is required');
  const row = await c.env.DB.prepare(`SELECT json_extract(extra_settings, '$.soundboard') AS sb FROM tournament_settings WHERE tournament_id = ?`)
    .bind(p.id)
    .first<{ sb: string | null }>();
  if (!row) throw notFound('Tournament not found');
  let stored: unknown = null;
  try {
    stored = row.sb ? JSON.parse(row.sb) : null;
  } catch {
    stored = null;
  }
  const board = soundboardOf({ extra_settings: { soundboard: stored } });
  const pad = board.pads.find(x => x.id === body.pad_id);
  if (!pad) throw new HttpError(404, 'That pad is not on the soundboard.', 'unknown_pad');
  const volume = padVolume(board, pad);
  if (board.target === 'console') return json({ ok: true, broadcast: false, sent: 0, url: pad.url, volume });
  const msg: SfxMessage = { type: 'sfx', topic: 'auction', url: pad.url, volume, padId: pad.id, label: pad.label, at: new Date().toISOString() };
  const res = await room(c.env, p.id).sfx(p.id, msg);
  if (res.limited) {
    throw new HttpError(429, 'Too many sounds at once. Wait a moment.', 'rate_limited', { retry_after_ms: res.retryAfterMs });
  }
  return json({ ok: true, broadcast: true, sent: res.sent, url: pad.url, volume });
}
