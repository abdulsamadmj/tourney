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
import { visibleTournament, type Ctx } from '../context';
import { json } from '../http';

const CACHE_SECONDS = 60;

type Row = Record<string, unknown>;

export async function wrapped(c: Ctx, p: Record<string, string>): Promise<Response> {
  const t = await visibleTournament(c, p.id);
  const cacheKey = new Request(`${c.url.origin}/api/tournaments/${t.id}/wrapped`, { method: 'GET' });
  if (t.is_public) {
    const hit = await caches.default.match(cacheKey).catch(() => undefined);
    if (hit) return hit;
  }

  const db = c.env.DB;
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
  const stats = { ...buildWrapped(input), finished: !!a && (a.status === 'completed' || a.phase === 'done') };

  const response = json(stats);
  // json() sends no-store; public answers may be cached for a minute (edge and browser).
  response.headers.set('cache-control', t.is_public ? `public, max-age=${CACHE_SECONDS}` : 'private, no-store');
  if (t.is_public) c.exec.waitUntil(caches.default.put(cacheKey, response.clone()).catch(() => undefined));
  return response;
}
