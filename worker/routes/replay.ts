/**
 * GET /api/tournaments/:id/replay: the auction replay timeline (src/lib/auction/replay.ts): teams,
 * players, the catalogue, squads and every lot, bid and result in order (nominations inferred), so
 * /t/:slug/replay can play the auction back on the big-screen stage. Every bid, not capped.
 *
 * Same visibility as the auction reads (visibleTournament: public, or a private tournament the
 * session has a role in; disabled tournaments per viewError). One visibility read plus one D1
 * batch; the builder is linear in the bids (a few hundred bids: well under a millisecond of CPU).
 * Public answers go through the edge cache (caches.default) after the visibility check: a day
 * once the auction is completed (a finished auction rarely changes; an undo after the end shows
 * within the day), 30 s while it runs. Private tournaments are never cached.
 */
import { buildReplayTimeline, type ReplayInput } from '../../src/lib/auction/replay';
import { visibleTournament, type Ctx } from '../context';
import { json } from '../http';

const LIVE_SECONDS = 30;
const DONE_EDGE_SECONDS = 86_400;
const DONE_BROWSER_SECONDS = 600;

type Row = Record<string, unknown>;

export async function replay(c: Ctx, p: Record<string, string>): Promise<Response> {
  const t = await visibleTournament(c, p.id);
  const cacheKey = new Request(`${c.url.origin}/api/tournaments/${t.id}/replay`, { method: 'GET' });
  if (t.is_public) {
    const hit = await caches.default.match(cacheKey).catch(() => undefined);
    if (hit) return hit;
  }

  const db = c.env.DB;
  const [auction, teams, players, members, aps, bids] = await db.batch([
    db
      .prepare('SELECT id, status, phase, timer_seconds, bid_reset_seconds, auto_sell, auto_draw FROM auctions WHERE tournament_id = ?1')
      .bind(t.id),
    db
      .prepare(
        `SELECT t.id, t.name, t.slug, t.logo_url, t.primary_color, t.secondary_color, w.allocated_tokens, w.spent_tokens
           FROM teams t LEFT JOIN team_wallets w ON w.team_id = t.id
          WHERE t.tournament_id = ?1 ORDER BY t.created_at, t.rowid`,
      )
      .bind(t.id),
    db
      .prepare(
        `SELECT id, full_name, nickname, photo_url, position, player_number FROM players
          WHERE tournament_id = ?1
            AND (id IN (SELECT player_id FROM auction_players WHERE tournament_id = ?1)
              OR id IN (SELECT player_id FROM team_members WHERE tournament_id = ?1)
              OR id IN (SELECT player_id FROM bids WHERE auction_id = (SELECT id FROM auctions WHERE tournament_id = ?1)))`,
      )
      .bind(t.id),
    db
      .prepare('SELECT team_id, player_id, assignment_type, acquisition_price, assigned_at FROM team_members WHERE tournament_id = ?1')
      .bind(t.id),
    db
      .prepare(
        `SELECT player_id, order_index, status, starting_bid, final_price, winning_team_id, allocation, auctioned_at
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
  ]);

  const a = (auction.results as Row[])[0] as ReplayInput['auction'] | undefined;
  const timeline = buildReplayTimeline({
    tournament: { id: t.id, name: t.name, slug: t.slug, logo_url: t.logo_url },
    auction: a ?? null,
    teams: teams.results as unknown as ReplayInput['teams'],
    players: players.results as unknown as ReplayInput['players'],
    members: members.results as unknown as NonNullable<ReplayInput['members']>,
    auctionPlayers: aps.results as unknown as ReplayInput['auctionPlayers'],
    bids: bids.results as unknown as ReplayInput['bids'],
  });

  const response = json(timeline);
  // json() sends no-store. Public: cached (edge + browser), long once the auction is over.
  const done = timeline.auction.finished;
  response.headers.set(
    'cache-control',
    !t.is_public
      ? 'private, no-store'
      : done
        ? `public, max-age=${DONE_BROWSER_SECONDS}, s-maxage=${DONE_EDGE_SECONDS}`
        : `public, max-age=${LIVE_SECONDS}`,
  );
  if (t.is_public) c.exec.waitUntil(caches.default.put(cacheKey, response.clone()).catch(() => undefined));
  return response;
}
