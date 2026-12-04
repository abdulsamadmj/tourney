/**
 * AuctionRoom: one Durable Object per tournament (named by tournament id).
 *
 * 1. Serialises every auction write (bid, sell, unsold, nominate, status) through a
 *    single in-object queue. This replaces Postgres `SELECT ... FOR UPDATE`: a Durable
 *    Object is single-threaded, but it still interleaves requests while awaiting D1,
 *    so each command runs to completion (read, validate, write) before the next starts.
 * 2. Writes each command to D1 as one batch, which D1 runs as a single transaction.
 * 3. Fans out change notifications to WebSocket clients (hibernation API), on topics
 *    `auction` and `matches`. Clients refetch over the REST API on a notification,
 *    so read authorisation stays in one place (the Worker routes).
 * 4. Automation (auctions.auto_sell / auto_draw): one Durable Object alarm, rescheduled after
 *    every command, sells (or marks unsold) when the bid clock runs out and draws the next player
 *    a few seconds after each result, through the same queue as everyone else's commands. It runs
 *    with no screen open. Timing rules: src/lib/auction/clock.ts.
 */
import { DurableObject } from 'cloudflare:workers';
import { buildLiveSnapshot } from './snapshot';
import { fairPick } from '../../src/lib/fairRandom';
import { nextAutoAction, type AutomationFields } from '../../src/lib/auction/clock';
import type { Actor } from '../auth/session';
import { allocateRandomly } from '../../src/lib/auction/randomiser';
import {
  checkBid,
  checkNominate,
  checkSell,
  checkStatusChange,
  checkUnsold,
  err,
  nominationStartingBid,
  type AuctionState,
  type BidSettings,
  type RuleError,
  type TeamState,
  type WalletState,
} from './rules';

export type Topic = 'auction' | 'matches';
export const TOPICS: readonly Topic[] = ['auction', 'matches'];

export type AuctionCommand =
  | { op: 'bid'; playerId: string; teamId: string; amount: number }
  | { op: 'sell'; playerId: string }
  | { op: 'unsold'; playerId: string }
  /** `playerId: null` = draw the next player uniformly at random from the upcoming pool. */
  | { op: 'nominate'; playerId: string | null; startingBid?: number }
  | { op: 'status'; status: string }
  /** Switch auto sell / auto draw on or off (omitted = unchanged). */
  | { op: 'automation'; autoSell?: boolean; autoDraw?: boolean }
  /** Unsold players go back into the pool for another round. */
  | { op: 'requeue' }
  /** Unsold players are given, free and at random, to teams with open squad spots. */
  | { op: 'randomise' };

export type CommandResult = { ok: true; data: Record<string, unknown> } | { ok: false; error: RuleError };

const MAX_SNAPSHOT_CHARS = 900_000;

const AUCTION_COLS = 'id, tournament_id, status, current_player_id, current_bid, current_bidder_team_id, bid_count';

/** The room's own actor for automated sells / unsold / draws (shows as "system:auto" in logs). */
const AUTO_ACTOR: Actor = {
  userId: 'system:auto',
  email: '',
  role: 'admin',
  displayName: 'Auto',
  isPlatformAdmin: false,
  memberships: {},
  captainTournamentId: null,
};

export class AuctionRoom extends DurableObject<Env> {
  private queue: Promise<unknown> = Promise.resolve();
  /** Snapshot ordering: clients drop a snapshot older than one they already have. */
  private readonly epoch = crypto.randomUUID().slice(0, 8);
  private snapSeq = 0;
  private sentSeq = 0;
  /** The tournament id saved for alarm() (which gets no arguments); written once per instance. */
  private storedTournamentId: string | null = null;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // Heartbeats are answered by the runtime without waking a hibernated object.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  /** WebSocket upgrade, forwarded by the Worker after it checked the tournament. */
  async fetch(request: Request): Promise<Response> {
    if (request.headers.get('upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('Expected a WebSocket upgrade', { status: 426 });
    }
    const requested = (new URL(request.url).searchParams.get('topics') ?? 'auction,matches').split(',');
    const topics = TOPICS.filter(t => requested.includes(t));
    if (!topics.length) return new Response('No valid topics', { status: 400 });
    const pair = new WebSocketPair();
    const [client, server] = [pair[0], pair[1]];
    this.ctx.acceptWebSocket(server, [...topics]);
    server.send(JSON.stringify({ type: 'hello', topics, at: new Date().toISOString() }));
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    // Clients only send heartbeats ('ping' is auto-answered); anything else is ignored.
    if (message === 'sync') ws.send(JSON.stringify({ type: 'hello', at: new Date().toISOString() }));
  }

  async webSocketClose(ws: WebSocket, code: number, reason: string): Promise<void> {
    try {
      ws.close(code, reason);
    } catch {
      // already closed
    }
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    try {
      ws.close(1011, 'error');
    } catch {
      // already closed
    }
  }

  /** Called by the Worker after non-auction writes (matches, players, teams). */
  async notify(topic: Topic, reason: string, tournamentId?: string): Promise<number> {
    if (topic === 'auction' && tournamentId) return this.pushAuction(tournamentId, reason);
    return this.broadcast(topic, reason);
  }

  /**
   * Auction changed: build the live snapshot once and send it to every auction socket, so
   * viewers do not each refetch it (see snapshot.ts). Falls back to a plain notification
   * if the snapshot cannot be built (private tournament, D1 error).
   */
  private async pushAuction(tournamentId: string, reason: string): Promise<number> {
    if (!this.ctx.getWebSockets('auction').length) return 0;
    const seq = ++this.snapSeq;
    let snapshot = null;
    try {
      snapshot = await buildLiveSnapshot(this.env.DB, tournamentId);
    } catch (e) {
      console.error(JSON.stringify({ event: 'snapshot_failed', tournamentId, message: String(e) }));
    }
    if (seq < this.sentSeq) return 0; // a newer snapshot already went out
    this.sentSeq = seq;
    if (!snapshot) return this.broadcast('auction', reason);
    // WebSocket messages are capped at 1 MiB; a huge tournament falls back to notify + refetch.
    if (JSON.stringify(snapshot).length > MAX_SNAPSHOT_CHARS) return this.broadcast('auction', reason);
    return this.broadcast('auction', reason, { epoch: this.epoch, seq, snapshot });
  }

  /** Run one auction command, strictly one at a time per tournament. */
  async command(tournamentId: string, actor: Actor, cmd: AuctionCommand): Promise<CommandResult> {
    const run = this.queue.then(() => this.execute(tournamentId, actor, cmd));
    this.queue = run.catch(() => undefined);
    return run;
  }

  private broadcast(topic: Topic, reason: string, extra: Record<string, unknown> = {}): number {
    const payload = JSON.stringify({ type: 'update', topic, reason, at: new Date().toISOString(), ...extra });
    let sent = 0;
    for (const ws of this.ctx.getWebSockets(topic)) {
      try {
        ws.send(payload);
        sent++;
      } catch {
        // socket is closing; the runtime cleans it up
      }
    }
    return sent;
  }

  private async execute(tournamentId: string, actor: Actor, cmd: AuctionCommand): Promise<CommandResult> {
    const started = Date.now();
    let result: CommandResult;
    try {
      switch (cmd.op) {
        case 'bid':
          result = await this.placeBid(tournamentId, actor, cmd);
          break;
        case 'sell':
          result = await this.sell(tournamentId, actor, cmd.playerId);
          break;
        case 'unsold':
          result = await this.unsold(tournamentId, actor, cmd.playerId);
          break;
        case 'nominate':
          result = await this.nominate(tournamentId, actor, cmd.playerId, cmd.startingBid);
          break;
        case 'status':
          result = await this.setStatus(tournamentId, actor, cmd.status);
          break;
        case 'automation':
          result = await this.setAutomation(tournamentId, actor, cmd);
          break;
        case 'requeue':
          result = await this.requeueUnsold(tournamentId, actor);
          break;
        case 'randomise':
          result = await this.randomise(tournamentId, actor);
          break;
        default:
          result = { ok: false, error: err(400, 'unknown_op', 'Unknown auction command') };
      }
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      console.error(JSON.stringify({ event: 'auction_command_failed', op: cmd.op, tournamentId, message }));
      result = { ok: false, error: err(409, 'write_failed', `Auction update failed: ${message}`) };
    }
    console.log(
      JSON.stringify({
        event: 'auction_command',
        op: cmd.op,
        tournamentId,
        userId: actor.userId,
        ok: result.ok,
        code: result.ok ? undefined : result.error.code,
        ms: Date.now() - started,
      }),
    );
    // Push the new state without delaying the caller's response.
    if (result.ok) {
      await this.schedule(tournamentId);
      this.ctx.waitUntil(
        this.pushAuction(tournamentId, cmd.op).catch(e =>
          console.error(JSON.stringify({ event: 'push_failed', tournamentId, message: String(e) })),
        ),
      );
    }
    return result;
  }

  private async placeBid(
    tournamentId: string,
    actor: Actor,
    cmd: { playerId: string; teamId: string; amount: number },
  ): Promise<CommandResult> {
    const db = this.env.DB;
    const [auctionRes, teamRes, settingsRes, walletRes, squadRes, apRes] = await db.batch([
      db.prepare(`SELECT ${AUCTION_COLS} FROM auctions WHERE tournament_id = ?`).bind(tournamentId),
      db.prepare('SELECT id, tournament_id, captain_user_id FROM teams WHERE id = ?').bind(cmd.teamId),
      db.prepare('SELECT min_starting_bid, bid_increment, max_squad_size FROM tournament_settings WHERE tournament_id = ?').bind(tournamentId),
      db.prepare('SELECT allocated_tokens, spent_tokens FROM team_wallets WHERE team_id = ? AND tournament_id = ?').bind(cmd.teamId, tournamentId),
      db.prepare('SELECT COUNT(*) AS n FROM team_members WHERE team_id = ? AND tournament_id = ?').bind(cmd.teamId, tournamentId),
      db.prepare('SELECT status FROM auction_players WHERE tournament_id = ? AND player_id = ?').bind(tournamentId, cmd.playerId),
    ]);
    const auction = first<AuctionState>(auctionRes);
    const problem = checkBid(
      { tournamentId, playerId: cmd.playerId, teamId: cmd.teamId, amount: cmd.amount },
      {
        actor,
        auction,
        team: first<TeamState>(teamRes),
        settings: first<BidSettings>(settingsRes),
        wallet: first<WalletState>(walletRes),
        squadCount: first<{ n: number }>(squadRes)?.n ?? 0,
        auctionPlayerStatus: first<{ status: string }>(apRes)?.status ?? null,
      },
    );
    if (problem || !auction) return { ok: false, error: problem ?? err(404, 'auction_not_found', 'Auction session not found.') };

    const now = new Date().toISOString();
    const bidId = crypto.randomUUID();
    const res = await db.batch([
      // Optimistic guard on bid_count as a second line of defence behind the queue.
      db
        .prepare(
          `UPDATE auctions SET current_bid = ?, current_bidder_team_id = ?, bid_count = bid_count + 1,
                  timer_started_at = ?, updated_at = ?
            WHERE id = ? AND bid_count = ? AND status = 'active' AND current_player_id = ?`,
        )
        .bind(cmd.amount, cmd.teamId, now, now, auction.id, auction.bid_count, cmd.playerId),
      db
        .prepare(
          `INSERT INTO bids (id, tournament_id, auction_id, player_id, team_id, captain_user_id, amount, created_at)
           SELECT ?, ?, ?, ?, ?, ?, ?, ?
            WHERE EXISTS (SELECT 1 FROM auctions WHERE id = ? AND bid_count = ? AND current_bidder_team_id = ? AND current_bid = ?)`,
        )
        .bind(bidId, tournamentId, auction.id, cmd.playerId, cmd.teamId, actor.userId, cmd.amount, now, auction.id, auction.bid_count + 1, cmd.teamId, cmd.amount),
    ]);
    if (res[0].meta.changes !== 1 || res[1].meta.changes !== 1) {
      return { ok: false, error: err(409, 'stale_state', 'The auction changed while your bid was processed. Try again.') };
    }
    return { ok: true, data: { success: true, bid_id: bidId, amount: cmd.amount, team_id: cmd.teamId, player_id: cmd.playerId } };
  }

  private async sell(tournamentId: string, actor: Actor, playerId: string): Promise<CommandResult> {
    const db = this.env.DB;
    const auction = await db.prepare(`SELECT ${AUCTION_COLS} FROM auctions WHERE tournament_id = ?`).bind(tournamentId).first<AuctionState>();
    const teamId = auction?.current_bidder_team_id ?? null;
    const [walletRes, teamRes, playerRes] = await db.batch([
      db.prepare('SELECT allocated_tokens, spent_tokens FROM team_wallets WHERE team_id = ? AND tournament_id = ?').bind(teamId, tournamentId),
      db.prepare('SELECT name FROM teams WHERE id = ?').bind(teamId),
      db.prepare('SELECT full_name FROM players WHERE id = ?').bind(playerId),
    ]);
    const problem = checkSell(playerId, { actor, auction, wallet: first<WalletState>(walletRes) });
    if (problem || !auction || !teamId) return { ok: false, error: problem ?? err(409, 'no_bids', 'No bids have been placed for this player.') };

    const price = auction.current_bid;
    const now = new Date().toISOString();
    const playerName = first<{ full_name: string }>(playerRes)?.full_name ?? 'player';
    await db.batch([
      db
        .prepare('UPDATE team_wallets SET spent_tokens = spent_tokens + ?, updated_at = ? WHERE team_id = ? AND tournament_id = ?')
        .bind(price, now, teamId, tournamentId),
      db
        .prepare(
          `INSERT INTO token_transactions (id, tournament_id, team_id, transaction_type, amount, reference_id, description, created_at)
           VALUES (?, ?, ?, 'auction_spend', ?, ?, ?, ?)`,
        )
        .bind(crypto.randomUUID(), tournamentId, teamId, price, playerId, `Acquired ${playerName} in live auction`, now),
      db
        .prepare(
          `INSERT INTO team_members (id, tournament_id, team_id, player_id, assignment_type, acquisition_price, jersey_number, assigned_at)
           SELECT ?, ?, ?, id, 'auction_acquired', ?, player_number, ? FROM players WHERE id = ?
           ON CONFLICT (tournament_id, player_id) DO UPDATE SET
             team_id = excluded.team_id, assignment_type = 'auction_acquired', acquisition_price = excluded.acquisition_price`,
        )
        .bind(crypto.randomUUID(), tournamentId, teamId, price, now, playerId),
      db
        .prepare(
          `UPDATE auction_players SET status = 'sold', final_price = ?, winning_team_id = ?, auctioned_at = ?
            WHERE tournament_id = ? AND player_id = ?`,
        )
        .bind(price, teamId, now, tournamentId, playerId),
      db
        .prepare(
          `UPDATE auctions SET current_player_id = NULL, current_bid = 0, current_bidder_team_id = NULL,
                  bid_count = 0, timer_started_at = NULL, updated_at = ?
            WHERE id = ?`,
        )
        .bind(now, auction.id),
    ]);
    const teamName = first<{ name: string }>(teamRes)?.name;
    return { ok: true, data: { success: true, player_id: playerId, winning_team_id: teamId, winning_team_name: teamName, final_price: price } };
  }

  private async unsold(tournamentId: string, actor: Actor, playerId: string): Promise<CommandResult> {
    const db = this.env.DB;
    const auction = await db.prepare(`SELECT ${AUCTION_COLS} FROM auctions WHERE tournament_id = ?`).bind(tournamentId).first<AuctionState>();
    const problem = checkUnsold(playerId, { actor, auction });
    if (problem || !auction) return { ok: false, error: problem! };
    const now = new Date().toISOString();
    await db.batch([
      db
        .prepare(`UPDATE auction_players SET status = 'unsold', auctioned_at = ? WHERE tournament_id = ? AND player_id = ?`)
        .bind(now, tournamentId, playerId),
      db
        .prepare(
          `UPDATE auctions SET current_player_id = NULL, current_bid = 0, current_bidder_team_id = NULL,
                  bid_count = 0, timer_started_at = NULL, updated_at = ?
            WHERE id = ?`,
        )
        .bind(now, auction.id),
    ]);
    return { ok: true, data: { success: true, player_id: playerId, status: 'unsold' } };
  }

  private async nominate(tournamentId: string, actor: Actor, requested: string | null, startingBid?: number): Promise<CommandResult> {
    const db = this.env.DB;
    let playerId = requested ?? '';
    if (requested === null) {
      // Random draw (the next player is a surprise): uniform over the upcoming pool, decided here
      // inside the room so no client can predict or steer it. The drawn player opens at their own
      // catalogue price unless the admin set one.
      if (actor.role !== 'admin') return { ok: false, error: { status: 403, code: 'admin_only', message: 'Only admins can nominate players.' } };
      const pool = await db
        .prepare(`SELECT player_id, starting_bid FROM auction_players WHERE tournament_id = ? AND status = 'upcoming' ORDER BY player_id`)
        .bind(tournamentId)
        .all<{ player_id: string; starting_bid: number | null }>();
      const drawn = fairPick(pool.results ?? []);
      if (!drawn) return { ok: false, error: { status: 409, code: 'pool_empty', message: 'All players in the pool have been nominated.' } };
      playerId = drawn.player_id;
      if (startingBid === undefined && drawn.starting_bid && drawn.starting_bid > 0) startingBid = drawn.starting_bid;
    }
    const [auctionRes, apRes, settingsRes] = await db.batch([
      db.prepare(`SELECT ${AUCTION_COLS} FROM auctions WHERE tournament_id = ?`).bind(tournamentId),
      db.prepare('SELECT status FROM auction_players WHERE tournament_id = ? AND player_id = ?').bind(tournamentId, playerId),
      db.prepare('SELECT min_starting_bid, bid_increment, max_squad_size FROM tournament_settings WHERE tournament_id = ?').bind(tournamentId),
    ]);
    const auction = first<AuctionState>(auctionRes);
    const settings = first<BidSettings>(settingsRes);
    const problem = checkNominate(startingBid, { actor, auction, settings, auctionPlayerStatus: first<{ status: string }>(apRes)?.status ?? null });
    if (problem || !auction) return { ok: false, error: problem! };

    const start = nominationStartingBid(startingBid, settings);
    const now = new Date().toISOString();
    await db.batch([
      // A different player left in the ring without a sale goes back to the queue
      // (the SQL RPC left it stuck at 'in_ring').
      db
        .prepare(`UPDATE auction_players SET status = 'upcoming' WHERE tournament_id = ? AND status = 'in_ring' AND player_id <> ?`)
        .bind(tournamentId, playerId),
      db
        .prepare(`UPDATE auction_players SET status = 'in_ring', starting_bid = ? WHERE tournament_id = ? AND player_id = ?`)
        .bind(start, tournamentId, playerId),
      db
        .prepare(
          `UPDATE auctions SET status = 'active', current_player_id = ?, current_bid = ?, current_bidder_team_id = NULL,
                  bid_count = 0, timer_started_at = ?, started_at = COALESCE(started_at, ?), updated_at = ?
            WHERE id = ?`,
        )
        .bind(playerId, start, now, now, now, auction.id),
    ]);
    return { ok: true, data: { success: true, player_id: playerId, starting_bid: start } };
  }

  /**
   * Point the alarm at the next automatic step (or clear it). Called after every successful
   * command and after each alarm. Never fails the command that triggered it.
   */
  private async schedule(tournamentId: string): Promise<void> {
    try {
      if (this.storedTournamentId !== tournamentId) {
        await this.ctx.storage.put('tournamentId', tournamentId);
        this.storedTournamentId = tournamentId;
      }
      const db = this.env.DB;
      const [auctionRes, poolRes] = await db.batch([
        db.prepare(
          `SELECT status, current_player_id, current_bidder_team_id, bid_count, timer_seconds, bid_reset_seconds,
                  timer_started_at, auto_sell, auto_draw, updated_at
             FROM auctions WHERE tournament_id = ?`,
        ).bind(tournamentId),
        db.prepare(`SELECT COUNT(*) AS n FROM auction_players WHERE tournament_id = ? AND status = 'upcoming'`).bind(tournamentId),
      ]);
      const next = nextAutoAction(first<AutomationFields>(auctionRes), first<{ n: number }>(poolRes)?.n ?? 0);
      if (next) await this.ctx.storage.setAlarm(Math.max(next.at, Date.now() + 50));
      else await this.ctx.storage.deleteAlarm();
    } catch (e) {
      console.error(JSON.stringify({ event: 'auction_schedule_failed', tournamentId, message: String(e) }));
    }
  }

  /** Alarm: take the automatic step if it is (still) due, in the command queue. */
  async alarm(): Promise<void> {
    const tournamentId = await this.ctx.storage.get<string>('tournamentId');
    if (!tournamentId) return;
    const run = this.queue.then(() => this.autoStep(tournamentId));
    this.queue = run.catch(() => undefined);
    await run;
  }

  private async autoStep(tournamentId: string): Promise<void> {
    const db = this.env.DB;
    const [auctionRes, poolRes] = await db.batch([
      db.prepare(
        `SELECT status, current_player_id, current_bidder_team_id, bid_count, timer_seconds, bid_reset_seconds,
                timer_started_at, auto_sell, auto_draw, updated_at
           FROM auctions WHERE tournament_id = ?`,
      ).bind(tournamentId),
      db.prepare(`SELECT COUNT(*) AS n FROM auction_players WHERE tournament_id = ? AND status = 'upcoming'`).bind(tournamentId),
    ]);
    const auction = first<AutomationFields>(auctionRes);
    const next = nextAutoAction(auction, first<{ n: number }>(poolRes)?.n ?? 0);
    // A bid (clock reset), pause or manual action since the alarm was set: just reschedule.
    if (!next || !auction || next.at > Date.now() + 25) return this.schedule(tournamentId);
    const cmd: AuctionCommand =
      next.kind === 'draw'
        ? { op: 'nominate', playerId: null }
        : { op: next.kind, playerId: auction.current_player_id! };
    const result = await this.execute(tournamentId, AUTO_ACTOR, cmd);
    // A failed step must not leave a hot alarm behind: try again in a few seconds.
    if (!result.ok) await this.ctx.storage.setAlarm(Date.now() + 5000);
  }

  private async setAutomation(
    tournamentId: string,
    actor: Actor,
    cmd: { autoSell?: boolean; autoDraw?: boolean },
  ): Promise<CommandResult> {
    if (actor.role !== 'admin') return { ok: false, error: err(403, 'admin_only', 'Only admins can change auction automation.') };
    const db = this.env.DB;
    const now = new Date().toISOString();
    const sell = cmd.autoSell === undefined ? null : cmd.autoSell ? 1 : 0;
    const draw = cmd.autoDraw === undefined ? null : cmd.autoDraw ? 1 : 0;
    // Switching auto draw on with an empty ring waits one full gap (updated_at), not zero.
    const row = await db
      .prepare(
        `UPDATE auctions SET auto_sell = COALESCE(?, auto_sell), auto_draw = COALESCE(?, auto_draw),
                updated_at = CASE WHEN ? = 1 AND current_player_id IS NULL THEN ? ELSE updated_at END
          WHERE tournament_id = ? RETURNING auto_sell, auto_draw`,
      )
      .bind(sell, draw, draw, now, tournamentId)
      .first<{ auto_sell: number; auto_draw: number }>();
    if (!row) return { ok: false, error: err(404, 'auction_not_found', 'Auction session not found.') };
    return { ok: true, data: { success: true, auto_sell: !!row.auto_sell, auto_draw: !!row.auto_draw } };
  }

  private async requeueUnsold(tournamentId: string, actor: Actor): Promise<CommandResult> {
    if (actor.role !== 'admin') return { ok: false, error: err(403, 'admin_only', 'Only admins can put players back in the pool.') };
    const res = await this.env.DB
      .prepare(
        `UPDATE auction_players SET status = 'upcoming', auctioned_at = NULL
          WHERE tournament_id = ? AND status IN ('unsold', 'passed')`,
      )
      .bind(tournamentId)
      .run();
    if (!res.meta.changes) return { ok: false, error: err(409, 'nothing_unsold', 'There are no unsold players.') };
    return { ok: true, data: { success: true, requeued: res.meta.changes } };
  }

  private async randomise(tournamentId: string, actor: Actor): Promise<CommandResult> {
    if (actor.role !== 'admin') return { ok: false, error: err(403, 'admin_only', 'Only admins can run the randomiser.') };
    const db = this.env.DB;
    const [auctionRes, unsoldRes, teamsRes, settingsRes] = await db.batch([
      db.prepare('SELECT current_player_id FROM auctions WHERE tournament_id = ?').bind(tournamentId),
      db.prepare(`SELECT player_id FROM auction_players WHERE tournament_id = ? AND status IN ('unsold', 'passed') ORDER BY player_id`).bind(tournamentId),
      db.prepare(
        `SELECT t.id, (SELECT COUNT(*) FROM team_members m WHERE m.team_id = t.id) AS members
           FROM teams t WHERE t.tournament_id = ? ORDER BY t.id`,
      ).bind(tournamentId),
      db.prepare('SELECT max_squad_size FROM tournament_settings WHERE tournament_id = ?').bind(tournamentId),
    ]);
    if (first<{ current_player_id: string | null }>(auctionRes)?.current_player_id) {
      return { ok: false, error: err(409, 'ring_busy', 'A player is in the ring. Sell or mark unsold first.') };
    }
    const unsold = ((unsoldRes.results ?? []) as { player_id: string }[]).map(r => r.player_id);
    if (!unsold.length) return { ok: false, error: err(409, 'nothing_unsold', 'There are no unsold players.') };
    const teams = (teamsRes.results ?? []) as { id: string; members: number }[];
    const max = first<{ max_squad_size: number }>(settingsRes)?.max_squad_size ?? 10;
    const allocations = allocateRandomly(unsold, teams, max);
    if (!allocations.length) return { ok: false, error: err(409, 'no_open_spots', 'Every team is full (max_squad_size).') };

    // Increasing timestamps: the big screen reveals them in this order.
    const base = Date.now();
    const statements = allocations.flatMap(({ playerId, teamId }, i) => {
      const at = new Date(base + i).toISOString();
      return [
        db
          .prepare(
            `INSERT INTO team_members (id, tournament_id, team_id, player_id, assignment_type, acquisition_price, jersey_number, assigned_at)
             SELECT ?, ?, ?, id, 'auction_acquired', 0, player_number, ? FROM players WHERE id = ?
             ON CONFLICT (tournament_id, player_id) DO UPDATE SET
               team_id = excluded.team_id, assignment_type = 'auction_acquired', acquisition_price = 0`,
          )
          .bind(crypto.randomUUID(), tournamentId, teamId, at, playerId),
        db
          .prepare(
            `UPDATE auction_players SET status = 'sold', final_price = 0, winning_team_id = ?, auctioned_at = ?, allocation = 'random'
              WHERE tournament_id = ? AND player_id = ? AND status IN ('unsold', 'passed')`,
          )
          .bind(teamId, at, tournamentId, playerId),
      ];
    });
    await db.batch(statements);
    return {
      ok: true,
      data: {
        success: true,
        allocated: allocations.map(a => ({ player_id: a.playerId, team_id: a.teamId })),
        left_unsold: unsold.length - allocations.length,
      },
    };
  }

  private async setStatus(tournamentId: string, actor: Actor, status: string): Promise<CommandResult> {
    const db = this.env.DB;
    const auction = await db.prepare(`SELECT ${AUCTION_COLS} FROM auctions WHERE tournament_id = ?`).bind(tournamentId).first<AuctionState>();
    const problem = checkStatusChange(status, { actor, auction });
    if (problem || !auction) return { ok: false, error: problem! };
    const now = new Date().toISOString();
    await db
      .prepare(
        `UPDATE auctions SET updated_at = ?,
                started_at = CASE WHEN ? = 'active' THEN COALESCE(started_at, ?) ELSE started_at END,
                ended_at = CASE WHEN ? = 'completed' THEN ? ELSE ended_at END,
                -- Resuming restarts the clock, so a lot paused near zero is not sold the moment it resumes.
                timer_started_at = CASE WHEN ? = 'active' AND status = 'paused' AND current_player_id IS NOT NULL THEN ? ELSE timer_started_at END,
                status = ?
          WHERE id = ?`,
      )
      .bind(now, status, now, status, now, status, now, status, auction.id)
      .run();
    return { ok: true, data: { success: true, status } };
  }
}

function first<T>(res: D1Result): T | null {
  return ((res.results as T[] | undefined) ?? [])[0] ?? null;
}
