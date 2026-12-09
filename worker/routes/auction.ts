/** Auction reads, auction commands (forwarded to the AuctionRoom DO) and the realtime socket. */
import type { AuctionCommand, CommandResult } from '../auction/room';
import { ownerTournament, requireUser, room, scopedActor, visibleTournament, type Ctx } from '../context';
import { getAuction, listAuctionPlayers, listBids } from '../db/queries';
import { HttpError, ID_RE, badRequest, id, int, json, readJson, str } from '../http';
import { LIVE_AUCTION_WINDOW_HOURS, effectiveLimits } from '../limits';
import { prewarmOg } from '../og/prewarm';
import { visibleOrReferee } from '../matchday/access';

/** GET /api/tournaments/:id/auction -> auction with current_player and current_bidder_team, or null */
export async function auction(c: Ctx, p: Record<string, string>): Promise<Response> {
  await visibleTournament(c, p.id);
  return json(await getAuction(c.env.DB, p.id));
}

/** GET /api/tournaments/:id/auction-players (catalogue in order, with player and winning_team) */
export async function auctionPlayers(c: Ctx, p: Record<string, string>): Promise<Response> {
  await visibleTournament(c, p.id);
  return json(await listAuctionPlayers(c.env.DB, p.id));
}

/** GET /api/auctions/:id/bids?limit=20 (newest first) */
export async function bids(c: Ctx, p: Record<string, string>): Promise<Response> {
  await visibleTournament(c, await ownerTournament(c, 'auctions', p.id));
  const raw = Number(c.url.searchParams.get('limit') ?? '20');
  const limit = Number.isInteger(raw) && raw > 0 ? Math.min(raw, 200) : 20;
  return json(await listBids(c.env.DB, p.id, limit));
}

/**
 * 409 `platform_busy` when making this tournament's auction live would pass the live-auction cap:
 * the platform setting max_live_auctions (effectiveLimits; default MAX_LIVE_AUCTIONS). Counts
 * auctions `active` and updated within LIVE_AUCTION_WINDOW_HOURS, other tournaments only (an
 * auction that is already live never counts against itself).
 */
async function checkLiveAuctionCap(c: Ctx, tournamentId: string): Promise<void> {
  const since = new Date(Date.now() - LIVE_AUCTION_WINDOW_HOURS * 3600_000).toISOString();
  const [row, limits] = await Promise.all([
    c.env.DB
      .prepare(
        `SELECT EXISTS(SELECT 1 FROM auctions WHERE tournament_id = ?1 AND status = 'active') AS live,
                (SELECT COUNT(*) FROM auctions WHERE status = 'active' AND updated_at > ?2 AND tournament_id <> ?1) AS others`,
      )
      .bind(tournamentId, since)
      .first<{ live: number; others: number }>(),
    effectiveLimits(c),
  ]);
  const max = limits.max_live_auctions;
  if (row && !row.live && row.others >= max) {
    throw new HttpError(409, 'Too many auctions are live on the platform right now. Try again in a little while.', 'platform_busy', {
      max_live_auctions: max,
    });
  }
}

/**
 * POST /api/tournaments/:id/auction/:op  (op = bid | sell | unsold | nominate | status | automation | requeue | randomise
 *   | round_start | open_pack | round_skip | round_end | remove_player | reveal_start | reveal_goto | reveal_end | undo_sale
 *   | assign_player | draw_start | draw_next | draw_auto | draw_undo | draw_end | draw_reset | fixtures_replay | fixtures_retime | celebrate; round_start..undo_sale:
 *   docs/design/ROUNDS_AND_REVEAL.md; assign_player puts a player on a team directly, no auction, see
 *   AuctionRoom.assignPlayer; draw_*: the live group / knockout draws, docs/design/TOURNAMENT_FORMAT.md section 4,
 *   draw_start takes { kind: 'group' | 'knockout' }; celebrate { action: 'play' | 'skip' } replays the Road to the Final
 *   on every screen or skips to the champions board, stage completed only)
 * The Worker authenticates and scopes the actor to this tournament (scopedActor: owner /
 * co-admin -> 'admin', its captains -> 'captain', anyone else 403); the tournament's
 * AuctionRoom validates and writes, one command at a time.
 */
export async function command(c: Ctx, p: Record<string, string>): Promise<Response> {
  requireUser(c);
  const actor = scopedActor(c, p.id);
  const body = await readJson(c.request, 4096);
  let cmd: AuctionCommand;
  switch (p.op) {
    case 'bid':
      cmd = { op: 'bid', playerId: id(body, 'player_id')!, teamId: id(body, 'team_id')!, amount: int(body, 'amount', { required: true, min: 1, max: 10_000_000 })! };
      break;
    case 'sell':
      cmd = { op: 'sell', playerId: id(body, 'player_id')! };
      break;
    case 'unsold':
      cmd = { op: 'unsold', playerId: id(body, 'player_id')! };
      break;
    case 'nominate':
      // { random: true } (no player_id): the room draws the next player fairly from the pool.
      cmd = {
        op: 'nominate',
        playerId: body.random === true ? null : id(body, 'player_id')!,
        startingBid: int(body, 'starting_bid', { min: 1, max: 10_000_000 }),
      };
      break;
    case 'status':
      cmd = { op: 'status', status: str(body, 'status', { required: true, max: 20 })! };
      break;
    case 'automation': {
      const flag = (key: string): boolean | undefined => {
        const v = body[key];
        if (v === undefined) return undefined;
        if (typeof v !== 'boolean') throw badRequest(`${key} must be true or false`);
        return v;
      };
      cmd = { op: 'automation', autoSell: flag('auto_sell'), autoDraw: flag('auto_draw') };
      if (cmd.autoSell === undefined && cmd.autoDraw === undefined) throw badRequest('Send auto_sell and/or auto_draw');
      break;
    }
    case 'requeue':
      cmd = { op: 'requeue' };
      break;
    case 'randomise':
      cmd = { op: 'randomise' };
      break;
    case 'round_start':
    case 'round_skip':
    case 'round_end':
    case 'reveal_end':
      cmd = { op: p.op };
      break;
    case 'open_pack':
      cmd = { op: 'open_pack', teamId: id(body, 'team_id')! };
      break;
    case 'remove_player':
      cmd = { op: 'remove_player', playerId: id(body, 'player_id')! };
      break;
    case 'undo_sale':
      cmd = { op: 'undo_sale', playerId: id(body, 'player_id')! };
      break;
    case 'assign_player':
      cmd = {
        op: 'assign_player',
        playerId: id(body, 'player_id')!,
        teamId: id(body, 'team_id')!,
        price: int(body, 'price', { min: 0, max: 10_000_000 }) ?? 0,
      };
      break;
    case 'reveal_start':
      cmd = { op: 'reveal_start', order: teamIdList(body.order) };
      break;
    case 'reveal_goto':
      cmd = { op: 'reveal_goto', index: int(body, 'index', { required: true, min: 0, max: 999 })! };
      break;
    case 'draw_start': {
      const kind = body.kind;
      if (kind !== 'group' && kind !== 'knockout') throw badRequest("kind must be 'group' or 'knockout'");
      cmd = { op: 'draw_start', kind };
      break;
    }
    case 'draw_next':
    case 'draw_auto':
    case 'draw_undo':
    case 'draw_end':
    case 'draw_reset':
    case 'fixtures_replay':
    case 'draw_replay':
    case 'knockout_sync':
    case 'fixtures_retime':
      cmd = { op: p.op };
      break;
    case 'celebrate': {
      const action = body.action;
      if (action !== 'play' && action !== 'skip') throw badRequest("action must be 'play' or 'skip'");
      cmd = { op: 'celebrate', action };
      break;
    }
    default:
      throw badRequest('Unknown auction command');
  }
  // Going live (status active, or a nomination, which also makes the auction active) is capped platform-wide.
  if (actor.role === 'admin' && ((cmd.op === 'status' && cmd.status === 'active') || cmd.op === 'nominate')) {
    await checkLiveAuctionCap(c, p.id);
  }
  const result = (await room(c.env, p.id).command(p.id, actor, cmd)) as CommandResult;
  if (!result.ok) throw new HttpError(result.error.status, result.error.message, result.error.code);
  // Link preview images: the auction going live / paused / completed (every card that shows the
  // auction), the squad reveal ending (the auction is done); a nomination can make a pending auction
  // live (the auction card). The renderer redraws only what changed (worker/og/renderer.ts).
  if (cmd.op === 'status' || cmd.op === 'reveal_end') prewarmOg(c, p.id, ['auction', 'wrapped', 'replay']);
  else if (cmd.op === 'nominate') prewarmOg(c, p.id, ['auction']);
  return json(result.data);
}

/** `order` of reveal_start: absent / null = fair random; otherwise a list of team ids (checked in the room). */
function teamIdList(raw: unknown): string[] | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (!Array.isArray(raw) || raw.length > 200 || raw.some(v => typeof v !== 'string' || !ID_RE.test(v))) {
    throw badRequest('order must be a list of team ids');
  }
  return raw as string[];
}

/** GET /api/realtime/:id?topics=auction,matches -> WebSocket to the tournament's room. */
export async function realtime(c: Ctx, p: Record<string, string>): Promise<Response> {
  if (c.request.headers.get('upgrade')?.toLowerCase() !== 'websocket') {
    return json({ error: 'Expected a WebSocket upgrade', code: 'upgrade_required' }, 426);
  }
  // Referees of a private tournament follow it too (the referee console).
  await visibleOrReferee(c, p.id);
  return room(c.env, p.id).fetch(c.request);
}
