/**
 * GET /api/tournaments/:id/wrapped: Auction Wrapped stats (src/features/auction/wrapped/contract.ts)
 * computed by the shared pure engine (src/lib/auction/wrapped.ts).
 *
 * Same visibility as the auction reads (visibleTournament: public, or a private tournament the
 * session has a role in; disabled tournaments per viewError). One visibility read plus one D1
 * batch; the engine is linear in the bids (~400 bids costs well under a millisecond of CPU).
 * Public tournaments' answers go through the edge cache (caches.default) for 60 s after the
 * visibility check, so a burst of viewers opening a shared link costs one computation per minute
 * per location. Private tournaments are never cached.
 */
import { buildWrapped, type WrappedInput } from '../../src/lib/auction/wrapped';
import type { WrappedStats } from '../../src/features/auction/wrapped/contract';
import {
  WRAPPED_TRACK_CONTENT_TYPES,
  WRAPPED_TRACK_FILE_RE,
  WRAPPED_TRACK_MAX_BYTES,
  sniffWrappedTrack,
  wrappedTrackFileOf,
  wrappedTrackPath,
  type WrappedSettings,
  type WrappedTrackExt,
} from '../../src/lib/tournament/wrappedSettings';
import { visibleTournament, type Ctx } from '../context';
import { HttpError, json } from '../http';
import { MAX_WRAPPED_TRACKS_PER_TOURNAMENT, enforceRate, wrappedTrackRateRule } from '../limits';
import { declaredLength } from './media';
import { manager, readCapped, serveStoredAudio } from './soundboard';

const CACHE_SECONDS = 60;

type Row = Record<string, unknown>;

export async function wrapped(c: Ctx, p: Record<string, string>): Promise<Response> {
  const t = await visibleTournament(c, p.id);
  const cacheKey = new Request(`${c.url.origin}/api/tournaments/${t.id}/wrapped`, { method: 'GET' });
  if (t.is_public) {
    const hit = await caches.default.match(cacheKey).catch(() => undefined);
    if (hit) return hit;
  }

  const stats = await loadWrappedStats(c.env.DB, t);

  const response = json(stats);
  // json() sends no-store; public answers may be cached for a minute (edge and browser).
  response.headers.set('cache-control', t.is_public ? `public, max-age=${CACHE_SECONDS}` : 'private, no-store');
  if (t.is_public) c.exec.waitUntil(caches.default.put(cacheKey, response.clone()).catch(() => undefined));
  return response;
}

/** The Wrapped stats of a tournament: one D1 batch, then the pure engine. Also used by the link preview cards (worker/og/facts.ts). */
export async function loadWrappedStats(
  db: D1Database,
  t: { id: string; name: string; slug: string; logo_url: string | null; tournament_date: string | null },
): Promise<WrappedStats> {
  const [settings, teams, wallets, players, aps, bids, auction] = await db.batch([
    db.prepare('SELECT token_budget_per_team FROM tournament_settings WHERE tournament_id = ?1').bind(t.id),
    db.prepare('SELECT id, name, logo_url, primary_color, secondary_color FROM teams WHERE tournament_id = ?1').bind(t.id),
    db.prepare('SELECT team_id, allocated_tokens FROM team_wallets WHERE tournament_id = ?1').bind(t.id),
    db
      .prepare(
        'SELECT id, full_name, photo_url, position FROM players WHERE id IN (SELECT player_id FROM auction_players WHERE tournament_id = ?1)',
      )
      .bind(t.id),
    db
      .prepare(
        `SELECT player_id, status, final_price, winning_team_id, starting_bid, allocation, auctioned_at, order_index
           FROM auction_players WHERE tournament_id = ?1 ORDER BY order_index, rowid`,
      )
      .bind(t.id),
    db
      .prepare(
        `SELECT player_id, team_id, amount, created_at FROM bids
          WHERE auction_id = (SELECT id FROM auctions WHERE tournament_id = ?1)
          ORDER BY created_at, rowid`,
      )
      .bind(t.id),
    db.prepare('SELECT status, phase FROM auctions WHERE tournament_id = ?1').bind(t.id),
  ]);

  const purse = new Map((wallets.results as Row[]).map(w => [String(w.team_id), Number(w.allocated_tokens)]));
  const input: WrappedInput = {
    tournament: { id: t.id, name: t.name, slug: t.slug, logo_url: t.logo_url, tournament_date: t.tournament_date },
    settings: (settings.results as Row[])[0] as WrappedInput['settings'],
    teams: (teams.results as Row[]).map(r => ({
      ...(r as unknown as WrappedInput['teams'][number]),
      wallet: purse.has(String(r.id)) ? { allocated_tokens: purse.get(String(r.id))! } : null,
    })),
    players: players.results as unknown as WrappedInput['players'],
    auctionPlayers: aps.results as unknown as WrappedInput['auctionPlayers'],
    bids: bids.results as unknown as WrappedInput['bids'],
  };
  const a = (auction.results as Row[])[0];
  return { ...buildWrapped(input), finished: !!a && (a.status === 'completed' || a.phase === 'done') };
}

/* ------------------------------------------------------------------------------------ music */
// The admin's own Wrapped track (src/lib/tournament/wrappedSettings.ts). Stored in the platform R2
// bucket (MEDIA) under wrapped/<tournamentId>/<sha1 of the bytes>.<mp3|ogg|m4a|wav>; chosen with the
// settings PATCH `{ extra_settings: { wrapped: { music: { url } } } }` (validated in tournaments.ts).
//
//   POST /api/tournaments/:id/wrapped/music        owner / co-admin; raw audio body <= 8 MB, sniffed.
//        -> { url, bytes, stored }
//   GET  /api/tournaments/:id/wrapped/music/:file  same visibility as the auction; immutable, ranges.

const trackDirKey = (tournamentId: string) => `wrapped/${tournamentId}/`;
const trackObjectKey = (tournamentId: string, file: string) => `${trackDirKey(tournamentId)}${file}`;
const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
const trackTooLarge = () => new HttpError(413, `A track must be ${WRAPPED_TRACK_MAX_BYTES / 1_000_000} MB or smaller.`, 'too_large');

/** POST /api/tournaments/:id/wrapped/music (raw body) */
export async function uploadMusic(c: Ctx, p: Record<string, string>): Promise<Response> {
  const userId = await manager(c, p.id);
  const size = declaredLength(c.request.headers.get('content-length'));
  if (size > WRAPPED_TRACK_MAX_BYTES) throw trackTooLarge();
  if (size === 0 || !c.request.body) throw new HttpError(400, 'Empty upload.', 'invalid_upload');
  const bytes = await readCapped(c.request.body, WRAPPED_TRACK_MAX_BYTES);
  if (!bytes) throw trackTooLarge();
  if (bytes.byteLength !== size) throw new HttpError(400, 'The upload was cut off. Try again.', 'invalid_upload');
  const ext = sniffWrappedTrack(bytes.subarray(0, 64));
  if (!ext) throw new HttpError(415, 'Only MP3, Ogg, M4A or WAV audio is allowed.', 'invalid_upload');
  const file = `${hex(await crypto.subtle.digest('SHA-1', bytes))}.${ext}`;
  const key = trackObjectKey(p.id, file);
  const url = wrappedTrackPath(p.id, file);
  if (await c.env.MEDIA.head(key)) return json({ url, bytes: bytes.byteLength, stored: false });
  const listed = await c.env.MEDIA.list({ prefix: trackDirKey(p.id), limit: 100 });
  if (listed.objects.length >= MAX_WRAPPED_TRACKS_PER_TOURNAMENT) {
    // Keep the newest few: drop the oldest ones that the settings do not point at.
    const current = await currentTrackFile(c, p.id);
    const old = listed.objects
      .filter(o => o.key !== trackObjectKey(p.id, current ?? ''))
      .sort((a, b) => a.uploaded.getTime() - b.uploaded.getTime())
      .slice(0, listed.objects.length - MAX_WRAPPED_TRACKS_PER_TOURNAMENT + 1)
      .map(o => o.key);
    if (old.length) await c.env.MEDIA.delete(old);
  }
  await enforceRate(c, [wrappedTrackRateRule(p.id)]);
  await c.env.MEDIA.put(key, bytes, {
    httpMetadata: { contentType: WRAPPED_TRACK_CONTENT_TYPES[ext], cacheControl: 'public, max-age=31536000, immutable' },
    customMetadata: { uploadedBy: userId, source: 'wrapped-upload' },
  });
  return json({ url, bytes: bytes.byteLength, stored: true }, 201);
}

async function currentTrackFile(c: Ctx, tournamentId: string): Promise<string | null> {
  const row = await c.env.DB.prepare(`SELECT json_extract(extra_settings, '$.wrapped.music.url') AS url FROM tournament_settings WHERE tournament_id = ?`)
    .bind(tournamentId)
    .first<{ url: string | null }>();
  return wrappedTrackFileOf(tournamentId, row?.url ?? null);
}

/** GET /api/tournaments/:id/wrapped/music/:file */
export async function serveMusic(c: Ctx, p: Record<string, string>): Promise<Response> {
  const t = await visibleTournament(c, p.id);
  const m = WRAPPED_TRACK_FILE_RE.exec(p.file ?? '');
  if (!m) return new Response('Not found', { status: 404 });
  return serveStoredAudio(c, t.is_public, trackObjectKey(p.id, p.file), WRAPPED_TRACK_CONTENT_TYPES[m[2] as WrappedTrackExt]);
}

/** Settings PATCH helper: why a validated Wrapped settings value cannot be stored (its track is not uploaded), or null. */
export async function storedTrackProblem(env: Env, tournamentId: string, value: WrappedSettings): Promise<string | null> {
  if (typeof value.music !== 'object') return null;
  const file = wrappedTrackFileOf(tournamentId, value.music.url);
  if (!file || !(await env.MEDIA.head(trackObjectKey(tournamentId, file)))) return 'wrapped: that track is not uploaded for this tournament (upload it first)';
  return null;
}
