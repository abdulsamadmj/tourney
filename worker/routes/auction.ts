/** Auction reads, auction commands (forwarded to the AuctionRoom DO) and the realtime socket. */
import type { AuctionCommand, CommandResult } from '../auction/room';
import { ownerTournament, requireUser, room, visibleTournament, type Ctx } from '../context';
import { getAuction, listAuctionPlayers, listBids } from '../db/queries';
import { HttpError, badRequest, id, int, json, readJson, str } from '../http';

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
 * POST /api/tournaments/:id/auction/:op  (op = bid | sell | unsold | nominate | status)
 * The Worker authenticates; the tournament's AuctionRoom validates and writes, one
 * command at a time.
 */
export async function command(c: Ctx, p: Record<string, string>): Promise<Response> {
  const actor = requireUser(c);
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
    default:
      throw badRequest('Unknown auction command');
  }
  const result = (await room(c.env, p.id).command(p.id, actor, cmd)) as CommandResult;
  if (!result.ok) throw new HttpError(result.error.status, result.error.message, result.error.code);
  return json(result.data);
}

/** GET /api/realtime/:id?topics=auction,matches -> WebSocket to the tournament's room. */
export async function realtime(c: Ctx, p: Record<string, string>): Promise<Response> {
  if (c.request.headers.get('upgrade')?.toLowerCase() !== 'websocket') {
    return json({ error: 'Expected a WebSocket upgrade', code: 'upgrade_required' }, 426);
  }
  await visibleTournament(c, p.id);
  return room(c.env, p.id).fetch(c.request);
}
