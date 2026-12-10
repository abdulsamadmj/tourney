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
 * 6. Soundboard presses (worker/routes/soundboard.ts): sfx() sends one `sfx` message to the auction
 *    sockets (no snapshot), at most SFX_MAX_PER_WINDOW per SFX_WINDOW_MS per tournament.
 * 5. Phases (auctions.phase / phase_state, docs/design/ROUNDS_AND_REVEAL.md): the live auction,
 *    the turn-by-turn randomiser round ("open pack"), the squad reveal, done. Auction commands only
 *    run in 'auction'; automation is inert elsewhere. Pure turn rules: src/lib/auction/rounds.ts.
 * 7. Tournament flow (docs/design/TOURNAMENT_FORMAT.md): the live group and knockout draws
 *    (draw_start / draw_next / draw_auto / draw_undo / draw_end / draw_reset / fixtures_replay / fixtures_retime, admin only) run on the
 *    same queue. Rules: src/lib/tournament/format/flow.ts (pure, shared with the demo store); each
 *    command's writes (picks, group_teams, fixtures, tournament_flow) go in one D1 batch
 *    (worker/format/flow.ts). Match writes from the Worker routes (notify 'matches') also push a
 *    fresh snapshot, so standings and brackets update live.
 */
import { teamCaptainUserSql } from '../db/captains';
import { DurableObject } from 'cloudflare:workers';
import { buildLiveSnapshot, type LiveSnapshot } from './snapshot';
import type { TournamentLiveData } from '../../src/lib/tournament/format/live';

/** Auction ops that never change the tournament flow data, so a push reuses the cached part. */
const HOT_AUCTION_OPS = new Set(['bid', 'sell', 'unsold', 'nominate', 'status', 'automation', 'requeue']);
import type { CelebrateAction, DrawOp } from '../../src/lib/tournament/format/contract';
import { celebrateOp, drawOp } from '../../src/lib/tournament/format/flow';
import { cryptoRng } from '../../src/lib/tournament/format/rng';
import { changesToStatements, flowFromRow, loadFlowData } from '../format/flow';
import { fairPick } from '../../src/lib/fairRandom';
import { nextAutoAction, type AutomationFields } from '../../src/lib/auction/clock';
import type { Actor } from '../auth/session';
import { allocateRandomly, fairShuffle } from '../../src/lib/auction/randomiser';
import {
  REMOVABLE_STATUSES,
  UNSOLD_STATUSES,
  applyPick,
  advanceRound,
  canStartReveal,
  revealOrderProblem,
  roundOrder,
  startReveal,
  startRound,
  type SquadCounts,
} from '../../src/lib/auction/rounds';
import type { AuctionPhase, AuctionPhaseState, SquadRevealState } from '../../src/types/database.types';
import type { SfxMessage } from '../../src/lib/soundboard/types';
import {
  checkBid,
  checkNominate,
  checkPhase,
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

/** Soundboard presses broadcast per tournament: at most SFX_MAX_PER_WINDOW in any SFX_WINDOW_MS. */
export const SFX_MAX_PER_WINDOW = 3;
export const SFX_WINDOW_MS = 1000;
/** The "N watching" count goes out at most once per this many ms (connects and closes in between share it). */
export const VIEWERS_DEBOUNCE_MS = 2000;
export type SfxResult = { limited: false; sent: number } | { limited: true; retryAfterMs: number };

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
  | { op: 'randomise' }
  // Randomiser round and squad reveal (docs/design/ROUNDS_AND_REVEAL.md, section 2).
  | { op: 'round_start' }
  | { op: 'open_pack'; teamId: string }
  | { op: 'round_skip' }
  | { op: 'round_end' }
  | { op: 'remove_player'; playerId: string }
  /** Reverse a sale (auction or randomiser): the player leaves the team, the price is refunded, the player is unsold again. */
  | { op: 'undo_sale'; playerId: string }
  /**
   * The admin puts a player on a team directly, no auction: from the pool (upcoming / unsold /
   * passed) or a registered player in no team and not in the catalogue. `price` (>= 0) is charged
   * to the team's purse.
   */
  | { op: 'assign_player'; playerId: string; teamId: string; price: number }
  | { op: 'reveal_start'; order?: string[] }
  | { op: 'reveal_goto'; index: number }
  | { op: 'reveal_end' }
  // Tournament flow: live group / knockout draws (docs/design/TOURNAMENT_FORMAT.md section 4).
  | { op: DrawOp; kind?: 'group' | 'knockout' }
  /** The Road to the Final: replay on every screen (play) or skip to the champions board. */
  | { op: 'celebrate'; action: CelebrateAction };

export type CommandResult = { ok: true; data: Record<string, unknown> } | { ok: false; error: RuleError };

const MAX_SNAPSHOT_CHARS = 900_000;

const AUCTION_COLS = 'id, tournament_id, status, current_player_id, current_bid, current_bidder_team_id, bid_count, phase';

/** The columns the automation alarm reads (src/lib/auction/clock.ts AutomationFields). */
const AUTOMATION_COLS = `status, current_player_id, current_bidder_team_id, bid_count, timer_seconds, bid_reset_seconds,
                  timer_started_at, auto_sell, auto_draw, updated_at, phase`;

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
  /** Times (ms) of the soundboard presses broadcast in the last SFX_WINDOW_MS. */
  private sfxTimes: number[] = [];
  /** Pending "how many are watching" broadcast (connects and closes within VIEWERS_DEBOUNCE_MS share one). */
  private viewersTimer: ReturnType<typeof setTimeout> | null = null;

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
    server.send(JSON.stringify({ type: 'hello', topics, at: new Date().toISOString(), viewers: this.viewerCount() }));
    this.viewersChanged();
    return new Response(null, { status: 101, webSocket: client });
  }

  /** Open screens of this tournament (one socket per browser tab: big screens, phones, pages). */
  private viewerCount(): number {
    return this.ctx.getWebSockets().filter(ws => ws.readyState === WebSocket.OPEN).length;
  }

  /**
   * "N watching" (owner, 2026-12-10: "how many watching live count"): after a connect or close,
   * every screen gets the count, at most once per VIEWERS_DEBOUNCE_MS (a burst of reconnects after
   * a deploy is one frame). The short timer keeps the object awake briefly; nothing is stored.
   */
  private viewersChanged(): void {
    if (this.viewersTimer) return;
    this.viewersTimer = setTimeout(() => {
      this.viewersTimer = null;
      const payload = JSON.stringify({ type: 'viewers', viewers: this.viewerCount(), at: new Date().toISOString() });
      for (const ws of this.ctx.getWebSockets()) {
        try {
          ws.send(payload);
        } catch {
          // socket is closing; the runtime cleans it up
        }
      }
    }, VIEWERS_DEBOUNCE_MS);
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
    this.viewersChanged();
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    try {
      ws.close(1011, 'error');
    } catch {
      // already closed
    }
    this.viewersChanged();
  }

  /** Called by the Worker after non-auction writes (matches, players, teams). */
  async notify(topic: Topic, reason: string, tournamentId?: string): Promise<number> {
    if (topic === 'auction' && tournamentId) return this.pushAuction(tournamentId, reason);
    const sent = this.broadcast(topic, reason);
    // Match writes change standings and the bracket in the snapshot: push it too (tournament dashboard).
    if (topic === 'matches' && tournamentId) return sent + (await this.pushAuction(tournamentId, `matches:${reason}`));
    return sent;
  }

  /**
   * Auction changed: build the live snapshot once and send it to every auction socket, so
   * viewers do not each refetch it (see snapshot.ts). Falls back to a plain notification
   * if the snapshot cannot be built (private tournament, D1 error).
   */
  /** Tournament flow part of the last snapshot (see HOT_AUCTION_OPS); memory only. */
  private liveCache: { tournamentId: string; live: TournamentLiveData & { liveMatches?: LiveSnapshot['liveMatches'] } } | null = null;

  private async pushAuction(tournamentId: string, reason: string): Promise<number> {
    if (!this.ctx.getWebSockets('auction').length) return 0;
    const seq = ++this.snapSeq;
    let snapshot = null;
    try {
      const reuse = this.liveCache?.tournamentId === tournamentId && HOT_AUCTION_OPS.has(reason) ? this.liveCache.live : undefined;
      snapshot = await buildLiveSnapshot(this.env.DB, tournamentId, reuse);
      if (snapshot) {
        const { flow, format, groups, standings, matches, groupStageComplete, liveMatches } = snapshot;
        this.liveCache = { tournamentId, live: { flow, format, groups, standings, matches, groupStageComplete, liveMatches } };
      }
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

  /**
   * A soundboard press: sends `msg` as is (type 'sfx') to every socket on the auction topic, with
   * no snapshot refresh. Rate limited in memory (a hibernated or restarted object starts afresh):
   * over SFX_MAX_PER_WINDOW presses in SFX_WINDOW_MS answers `limited` and sends nothing.
   * `sent` is how many sockets it reached.
   */
  async sfx(_tournamentId: string, msg: SfxMessage): Promise<SfxResult> {
    const now = Date.now();
    this.sfxTimes = this.sfxTimes.filter(t => now - t < SFX_WINDOW_MS);
    if (this.sfxTimes.length >= SFX_MAX_PER_WINDOW) {
      return { limited: true, retryAfterMs: Math.max(1, SFX_WINDOW_MS - (now - this.sfxTimes[0])) };
    }
    this.sfxTimes.push(now);
    const payload = JSON.stringify({ ...msg, type: 'sfx', topic: 'auction' } satisfies SfxMessage);
    let sent = 0;
    for (const ws of this.ctx.getWebSockets('auction')) {
      try {
        ws.send(payload);
        sent++;
      } catch {
        // socket is closing; the runtime cleans it up
      }
    }
    return { limited: false, sent };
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
        case 'round_start':
          result = await this.roundStart(tournamentId, actor);
          break;
        case 'open_pack':
          result = await this.openPack(tournamentId, actor, cmd.teamId);
          break;
        case 'round_skip':
          result = await this.roundSkip(tournamentId, actor);
          break;
        case 'round_end':
          result = await this.roundEnd(tournamentId, actor);
          break;
        case 'remove_player':
          result = await this.removePlayer(tournamentId, actor, cmd.playerId);
          break;
        case 'undo_sale':
          result = await this.undoSale(tournamentId, actor, cmd.playerId);
          break;
        case 'assign_player':
          result = await this.assignPlayer(tournamentId, actor, cmd);
          break;
        case 'reveal_start':
          result = await this.revealStart(tournamentId, actor, cmd.order);
          break;
        case 'reveal_goto':
          result = await this.revealGoto(tournamentId, actor, cmd.index);
          break;
        case 'reveal_end':
          result = await this.revealEnd(tournamentId, actor);
          break;
        case 'draw_start':
        case 'draw_next':
        case 'draw_auto':
        case 'draw_undo':
        case 'draw_end':
        case 'draw_reset':
        case 'fixtures_replay':
        case 'draw_replay':
        case 'knockout_sync':
        case 'fixtures_retime':
          result = await this.draw(tournamentId, actor, cmd.op, cmd.kind);
          break;
        case 'celebrate':
          result = await this.celebrate(tournamentId, actor, cmd.action);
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
      // Draw commands that create or delete fixtures: pages listing matches (scorer, fixtures)
      // follow the 'matches' topic, so tell them too.
      if (cmd.op === 'draw_start' || cmd.op === 'draw_end' || cmd.op === 'draw_reset' || cmd.op === 'fixtures_retime') this.broadcast('matches', cmd.op);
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
      // The team's captain account: its flagged player's (players.is_captain, 0021).
      db.prepare(`SELECT id, tournament_id, ${teamCaptainUserSql('teams')} AS captain_user_id FROM teams WHERE id = ?`).bind(cmd.teamId),
      db.prepare('SELECT min_starting_bid, bid_increment, max_squad_size FROM tournament_settings WHERE tournament_id = ?').bind(tournamentId),
      db.prepare('SELECT allocated_tokens, spent_tokens FROM team_wallets WHERE team_id = ? AND tournament_id = ?').bind(cmd.teamId, tournamentId),
      db.prepare('SELECT COUNT(*) AS n FROM team_members WHERE team_id = ? AND tournament_id = ?').bind(cmd.teamId, tournamentId),
      db.prepare('SELECT status FROM auction_players WHERE tournament_id = ? AND player_id = ?').bind(tournamentId, cmd.playerId),
    ]);
    const auction = first<AuctionState>(auctionRes);
    const wrongPhase = checkPhase(auction);
    if (wrongPhase) return { ok: false, error: wrongPhase };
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
    const problem = (actor.role === 'admin' ? checkPhase(auction) : null) ?? checkSell(playerId, { actor, auction, wallet: first<WalletState>(walletRes) });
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
    const problem = (actor.role === 'admin' ? checkPhase(auction) : null) ?? checkUnsold(playerId, { actor, auction });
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
    const problem =
      (actor.role === 'admin' ? checkPhase(auction) : null) ??
      checkNominate(startingBid, { actor, auction, settings, auctionPlayerStatus: first<{ status: string }>(apRes)?.status ?? null });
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
      const [auctionRes, poolRes, flowRes] = await db.batch([
        db.prepare(`SELECT ${AUTOMATION_COLS} FROM auctions WHERE tournament_id = ?`).bind(tournamentId),
        db.prepare(`SELECT COUNT(*) AS n FROM auction_players WHERE tournament_id = ? AND status = 'upcoming'`).bind(tournamentId),
        db.prepare(`SELECT stage FROM tournament_flow WHERE tournament_id = ?`).bind(tournamentId),
      ]);
      const next = nextAutoAction(first<AutomationFields>(auctionRes), first<{ n: number }>(poolRes)?.n ?? 0, first<{ stage: string }>(flowRes)?.stage);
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
    const [auctionRes, poolRes, flowRes] = await db.batch([
      db.prepare(`SELECT ${AUTOMATION_COLS} FROM auctions WHERE tournament_id = ?`).bind(tournamentId),
      db.prepare(`SELECT COUNT(*) AS n FROM auction_players WHERE tournament_id = ? AND status = 'upcoming'`).bind(tournamentId),
      db.prepare(`SELECT stage FROM tournament_flow WHERE tournament_id = ?`).bind(tournamentId),
    ]);
    const auction = first<AutomationFields>(auctionRes);
    const next = nextAutoAction(auction, first<{ n: number }>(poolRes)?.n ?? 0, first<{ stage: string }>(flowRes)?.stage);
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
    const wrongPhase = checkPhase(await this.env.DB.prepare('SELECT phase FROM auctions WHERE tournament_id = ?').bind(tournamentId).first<{ phase: string }>());
    if (wrongPhase) return { ok: false, error: wrongPhase };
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
      db.prepare('SELECT current_player_id, phase FROM auctions WHERE tournament_id = ?').bind(tournamentId),
      db.prepare(`SELECT player_id FROM auction_players WHERE tournament_id = ? AND status IN ('unsold', 'passed') ORDER BY player_id`).bind(tournamentId),
      db.prepare(
        `SELECT t.id, (SELECT COUNT(*) FROM team_members m WHERE m.team_id = t.id) AS members
           FROM teams t WHERE t.tournament_id = ? ORDER BY t.id`,
      ).bind(tournamentId),
      db.prepare('SELECT max_squad_size FROM tournament_settings WHERE tournament_id = ?').bind(tournamentId),
    ]);
    const wrongPhase = checkPhase(first<{ phase: string }>(auctionRes));
    if (wrongPhase) return { ok: false, error: wrongPhase };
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

  // ---------------------------------------------------------------- phases (ROUNDS_AND_REVEAL.md)

  /**
   * Everything the randomiser round needs, in one read: the auction (phase, phase_state, ring),
   * the unsold pool, squad sizes, max_squad_size, and (for open_pack) the team's captain.
   */
  private async loadRound(tournamentId: string, teamId: string | null = null) {
    const db = this.env.DB;
    const [auctionRes, unsoldRes, teamsRes, settingsRes, teamRes] = await db.batch([
      db.prepare('SELECT id, phase, phase_state, current_player_id FROM auctions WHERE tournament_id = ?').bind(tournamentId),
      db
        .prepare(`SELECT player_id FROM auction_players WHERE tournament_id = ? AND status IN ('unsold', 'passed') ORDER BY player_id`)
        .bind(tournamentId),
      db
        .prepare(
          `SELECT t.id, (SELECT COUNT(*) FROM team_members m WHERE m.team_id = t.id) AS members
             FROM teams t WHERE t.tournament_id = ? ORDER BY t.id`,
        )
        .bind(tournamentId),
      db.prepare('SELECT max_squad_size FROM tournament_settings WHERE tournament_id = ?').bind(tournamentId),
      db.prepare(`SELECT id, ${teamCaptainUserSql('teams')} AS captain_user_id FROM teams WHERE id = ? AND tournament_id = ?`).bind(teamId, tournamentId),
    ]);
    const row = first<{ id: string; phase: AuctionPhase | null; phase_state: string | null; current_player_id: string | null }>(auctionRes);
    const teams = (teamsRes.results ?? []) as { id: string; members: number }[];
    const counts: Record<string, number> = Object.fromEntries(teams.map(t => [t.id, t.members]));
    return {
      auction: row ? { id: row.id, phase: (row.phase ?? 'auction') as AuctionPhase, state: parseState(row.phase_state), ring: row.current_player_id } : null,
      unsold: ((unsoldRes.results ?? []) as { player_id: string }[]).map(r => r.player_id),
      teams,
      counts: counts as SquadCounts,
      max: first<{ max_squad_size: number }>(settingsRes)?.max_squad_size || 10,
      team: first<{ id: string; captain_user_id: string | null }>(teamRes),
    };
  }

  /** Write a phase change (and its state) to the auctions row; updated_at restarts the auto-draw gap. */
  private phaseWrite(auctionId: string, phase: AuctionPhase, state: AuctionPhaseState | null, now: string): D1PreparedStatement {
    return this.env.DB
      .prepare('UPDATE auctions SET phase = ?, phase_state = ?, updated_at = ? WHERE id = ?')
      .bind(phase, state ? JSON.stringify(state) : null, now, auctionId);
  }

  /** round_start: the unsold players are opened as packs, one team at a time, fewest members first. */
  private async roundStart(tournamentId: string, actor: Actor): Promise<CommandResult> {
    if (actor.role !== 'admin') return { ok: false, error: err(403, 'admin_only', 'Only admins can start the randomiser round.') };
    const { auction, unsold, teams, counts, max } = await this.loadRound(tournamentId);
    if (!auction) return { ok: false, error: err(404, 'auction_not_found', 'Auction session not found.') };
    const wrongPhase = checkPhase({ phase: auction.phase });
    if (wrongPhase) return { ok: false, error: wrongPhase };
    if (auction.ring) return { ok: false, error: err(409, 'ring_busy', 'A player is in the ring. Sell or mark unsold first.') };
    if (!unsold.length) return { ok: false, error: err(409, 'nothing_unsold', 'There are no unsold players.') };
    const order = roundOrder(teams, max);
    if (!order.length) return { ok: false, error: err(409, 'no_open_spots', 'Every team is full (max_squad_size).') };
    const now = new Date().toISOString();
    const state = startRound(order, counts, max, unsold.length, now);
    await this.phaseWrite(auction.id, 'randomiser', state, now).run();
    return { ok: true, data: { success: true, state } };
  }

  /**
   * open_pack: the team whose turn it is gets one unsold player, chosen fairly, free. Its captain
   * presses the button, or an admin does on the team's behalf.
   */
  private async openPack(tournamentId: string, actor: Actor, teamId: string): Promise<CommandResult> {
    if (actor.role !== 'admin' && actor.role !== 'captain') return { ok: false, error: err(403, 'forbidden', 'Only captains and admins can open packs.') };
    const { auction, unsold, counts, max, team } = await this.loadRound(tournamentId, teamId);
    if (!auction) return { ok: false, error: err(404, 'auction_not_found', 'Auction session not found.') };
    const wrongPhase = checkPhase({ phase: auction.phase }, 'randomiser');
    const state = auction.state?.kind === 'randomiser' ? auction.state : null;
    if (wrongPhase || !state) return { ok: false, error: wrongPhase ?? err(409, 'wrong_phase', 'The randomiser round is not running.') };
    if (!team) return { ok: false, error: err(404, 'team_not_found', 'Team does not belong to this tournament.') };
    if (state.done) return { ok: false, error: err(409, 'round_done', 'The randomiser round is over.') };
    const current = state.order[state.turn];
    if (actor.role === 'captain' && (team.captain_user_id !== actor.userId || current !== teamId)) {
      return { ok: false, error: err(403, 'not_your_turn', 'It is not your turn to open a pack.') };
    }
    if (current !== teamId) return { ok: false, error: err(409, 'not_your_turn', "It is another team's turn to open a pack.") };
    if ((counts[teamId] ?? 0) >= max) return { ok: false, error: err(409, 'squad_full', `Squad is full (max ${max} players). Skip this turn.`) };
    const playerId = fairPick(unsold);
    if (!playerId) return { ok: false, error: err(409, 'pool_empty', 'There are no unsold players left.') };

    const now = new Date().toISOString();
    const { state: next, pick } = applyPick(
      state,
      { player_id: playerId, team_id: teamId, at: now, by: actor.role === 'admin' ? 'admin' : 'captain' },
      counts,
      max,
      unsold.length,
    );
    const db = this.env.DB;
    await db.batch([
      db
        .prepare(
          `INSERT INTO team_members (id, tournament_id, team_id, player_id, assignment_type, acquisition_price, jersey_number, assigned_at)
           SELECT ?, ?, ?, id, 'auction_acquired', 0, player_number, ? FROM players WHERE id = ?
           ON CONFLICT (tournament_id, player_id) DO UPDATE SET
             team_id = excluded.team_id, assignment_type = 'auction_acquired', acquisition_price = 0`,
        )
        .bind(crypto.randomUUID(), tournamentId, teamId, now, playerId),
      db
        .prepare(
          `UPDATE auction_players SET status = 'sold', final_price = 0, winning_team_id = ?, auctioned_at = ?, allocation = 'random'
            WHERE tournament_id = ? AND player_id = ? AND status IN ('unsold', 'passed')`,
        )
        .bind(teamId, now, tournamentId, playerId),
      db
        .prepare(`UPDATE auctions SET phase_state = ?, updated_at = ? WHERE id = ? AND phase = 'randomiser'`)
        .bind(JSON.stringify(next), now, auction.id),
    ]);
    return { ok: true, data: { success: true, pick, state: next } };
  }

  /** round_skip: the turn moves on without a pick (a captain who is not there, a full squad). */
  private async roundSkip(tournamentId: string, actor: Actor): Promise<CommandResult> {
    if (actor.role !== 'admin') return { ok: false, error: err(403, 'admin_only', 'Only admins can skip a turn.') };
    const { auction, unsold, counts, max } = await this.loadRound(tournamentId);
    if (!auction) return { ok: false, error: err(404, 'auction_not_found', 'Auction session not found.') };
    const wrongPhase = checkPhase({ phase: auction.phase }, 'randomiser');
    const state = auction.state?.kind === 'randomiser' ? auction.state : null;
    if (wrongPhase || !state) return { ok: false, error: wrongPhase ?? err(409, 'wrong_phase', 'The randomiser round is not running.') };
    if (state.done) return { ok: false, error: err(409, 'round_done', 'The randomiser round is over.') };
    const next = advanceRound(state, counts, max, unsold.length);
    const now = new Date().toISOString();
    await this.phaseWrite(auction.id, 'randomiser', next, now).run();
    return { ok: true, data: { success: true, state: next } };
  }

  /**
   * round_end: back to the live auction, from the randomiser round, the squad reveal or done (the
   * admin's way back). The picks stay as data (auction_players, team_members).
   */
  private async roundEnd(tournamentId: string, actor: Actor): Promise<CommandResult> {
    if (actor.role !== 'admin') return { ok: false, error: err(403, 'admin_only', 'Only admins can end the randomiser round.') };
    const auction = await this.phaseRow(tournamentId);
    if (!auction) return { ok: false, error: err(404, 'auction_not_found', 'Auction session not found.') };
    if ((auction.phase ?? 'auction') === 'auction') return { ok: false, error: checkPhase(auction, 'randomiser')! };
    await this.phaseWrite(auction.id, 'auction', null, new Date().toISOString()).run();
    return { ok: true, data: { success: true, phase: 'auction' } };
  }

  /**
   * remove_player: take a player out of the auction (the catalogue row is deleted) while they are
   * upcoming, unsold or passed; never in the ring or sold. The player stays registered.
   */
  private async removePlayer(tournamentId: string, actor: Actor, playerId: string): Promise<CommandResult> {
    if (actor.role !== 'admin') return { ok: false, error: err(403, 'admin_only', 'Only admins can remove players from the auction.') };
    const { auction, unsold } = await this.loadRound(tournamentId);
    const db = this.env.DB;
    const row = await db
      .prepare('SELECT status FROM auction_players WHERE tournament_id = ? AND player_id = ?')
      .bind(tournamentId, playerId)
      .first<{ status: string }>();
    if (!row) return { ok: false, error: err(404, 'player_not_in_catalogue', 'Player is not in the auction pool.') };
    if (!(REMOVABLE_STATUSES as readonly string[]).includes(row.status)) {
      const why = row.status === 'in_ring' ? 'is in the ring' : 'has been sold';
      return { ok: false, error: err(409, 'player_locked', `This player ${why} and cannot be removed.`) };
    }
    const statements: D1PreparedStatement[] = [
      db
        .prepare(`DELETE FROM auction_players WHERE tournament_id = ? AND player_id = ? AND status IN ('upcoming', 'unsold', 'passed')`)
        .bind(tournamentId, playerId),
    ];
    // The last unsold player removed mid-round: nothing is left to open, the round is done.
    const state = auction?.phase === 'randomiser' && auction.state?.kind === 'randomiser' ? auction.state : null;
    const now = new Date().toISOString();
    if (auction && state && !state.done && (UNSOLD_STATUSES as readonly string[]).includes(row.status) && unsold.length <= 1) {
      statements.push(this.phaseWrite(auction.id, 'randomiser', { ...state, done: true }, now));
    }
    const res = await db.batch(statements);
    if (res[0].meta.changes !== 1) return { ok: false, error: err(409, 'stale_state', 'The player changed while this was processed. Try again.') };
    return { ok: true, data: { success: true, player_id: playerId, status: row.status } };
  }

  /**
   * undo_sale: reverse a sale, whether bought in the live auction or placed by the randomiser. The
   * player leaves the winning team, the price goes back to that team's purse (a 'refund'
   * transaction keeps the ledger whole) and the player is unsold again, ready for "Back to auction",
   * the randomiser or removal. Live auction or after the reveal only (not mid-round or mid-reveal).
   */
  private async undoSale(tournamentId: string, actor: Actor, playerId: string): Promise<CommandResult> {
    if (actor.role !== 'admin') return { ok: false, error: err(403, 'admin_only', 'Only admins can undo a sale.') };
    const db = this.env.DB;
    const [auctionRes, rowRes, playerRes] = await db.batch([
      db.prepare(`SELECT ${AUCTION_COLS} FROM auctions WHERE tournament_id = ?`).bind(tournamentId),
      db
        .prepare('SELECT status, final_price, winning_team_id FROM auction_players WHERE tournament_id = ? AND player_id = ?')
        .bind(tournamentId, playerId),
      db.prepare('SELECT full_name FROM players WHERE id = ?').bind(playerId),
    ]);
    const auction = first<AuctionState>(auctionRes);
    if (!auction) return { ok: false, error: err(404, 'auction_not_found', 'Auction session not found.') };
    const phase = auction.phase ?? 'auction';
    if (phase !== 'auction' && phase !== 'done') {
      return { ok: false, error: err(409, 'wrong_phase', 'End the randomiser round or the squad reveal first.') };
    }
    const row = first<{ status: string; final_price: number | null; winning_team_id: string | null }>(rowRes);
    if (!row) return { ok: false, error: err(404, 'player_not_in_catalogue', 'Player is not in the auction pool.') };
    if (row.status !== 'sold' || !row.winning_team_id) return { ok: false, error: err(409, 'not_sold', 'This player has not been sold.') };

    const teamId = row.winning_team_id;
    const price = Math.max(0, row.final_price ?? 0);
    const now = new Date().toISOString();
    const name = first<{ full_name: string }>(playerRes)?.full_name ?? 'player';
    const statements: D1PreparedStatement[] = [
      db
        .prepare(
          `UPDATE auction_players SET status = 'unsold', final_price = NULL, winning_team_id = NULL, allocation = NULL, auctioned_at = ?
            WHERE tournament_id = ? AND player_id = ? AND status = 'sold'`,
        )
        .bind(now, tournamentId, playerId),
      db
        .prepare(`DELETE FROM team_members WHERE tournament_id = ? AND player_id = ? AND team_id = ? AND assignment_type = 'auction_acquired'`)
        .bind(tournamentId, playerId, teamId),
    ];
    if (price > 0) {
      statements.push(
        db
          .prepare('UPDATE team_wallets SET spent_tokens = MAX(0, spent_tokens - ?), updated_at = ? WHERE team_id = ? AND tournament_id = ?')
          .bind(price, now, teamId, tournamentId),
        db
          .prepare(
            `INSERT INTO token_transactions (id, tournament_id, team_id, transaction_type, amount, reference_id, description, created_at)
             VALUES (?, ?, ?, 'refund', ?, ?, ?, ?)`,
          )
          .bind(crypto.randomUUID(), tournamentId, teamId, price, playerId, `Sale of ${name} undone`, now),
      );
    }
    const res = await db.batch(statements);
    if (res[0].meta.changes !== 1) return { ok: false, error: err(409, 'stale_state', 'The player changed while this was processed. Try again.') };
    return { ok: true, data: { success: true, player_id: playerId, team_id: teamId, refunded: price, status: 'unsold' } };
  }

  /**
   * assign_player: the admin puts a player on a team directly, without an auction. Allowed for a
   * catalogue player who is upcoming, unsold or passed (not in the ring, not sold: Undo sale first),
   * and for a registered player in no team and not in the catalogue. Live auction or after the
   * reveal only, like undo_sale. One batch: the catalogue row goes (the player is out of the
   * auction), a 'pre_registered' squad row with acquisition_price = price, the player becomes
   * pre-registered, and a price above zero is charged to the purse ('adjustment', "Assigned by the
   * admin"). Every write is guarded on the same conditions, so a concurrent change (the Players
   * page writes outside this queue) leaves nothing half done. Undo: Players page, team "No team"
   * (worker/routes/tournaments.ts placementPlan refunds the price).
   */
  private async assignPlayer(
    tournamentId: string,
    actor: Actor,
    cmd: { playerId: string; teamId: string; price: number },
  ): Promise<CommandResult> {
    if (actor.role !== 'admin') return { ok: false, error: err(403, 'admin_only', 'Only admins can assign players to teams.') };
    const { playerId, teamId } = cmd;
    const price = Math.max(0, Math.floor(cmd.price || 0));
    const db = this.env.DB;
    const [auctionRes, playerRes, teamRes, rowRes, memberRes, walletRes, squadRes, settingsRes] = await db.batch([
      db.prepare('SELECT id, phase, current_player_id FROM auctions WHERE tournament_id = ?').bind(tournamentId),
      db.prepare('SELECT full_name FROM players WHERE id = ? AND tournament_id = ?').bind(playerId, tournamentId),
      db.prepare('SELECT name FROM teams WHERE id = ? AND tournament_id = ?').bind(teamId, tournamentId),
      db.prepare('SELECT status FROM auction_players WHERE tournament_id = ? AND player_id = ?').bind(tournamentId, playerId),
      db.prepare('SELECT team_id FROM team_members WHERE tournament_id = ? AND player_id = ?').bind(tournamentId, playerId),
      db.prepare('SELECT allocated_tokens, spent_tokens FROM team_wallets WHERE team_id = ? AND tournament_id = ?').bind(teamId, tournamentId),
      db.prepare('SELECT COUNT(*) AS n FROM team_members WHERE team_id = ?').bind(teamId),
      db.prepare('SELECT max_squad_size FROM tournament_settings WHERE tournament_id = ?').bind(tournamentId),
    ]);
    const auction = first<{ id: string; phase: string | null; current_player_id: string | null }>(auctionRes);
    if (!auction) return { ok: false, error: err(404, 'auction_not_found', 'Auction session not found.') };
    const phase = auction.phase ?? 'auction';
    if (phase !== 'auction' && phase !== 'done') {
      return { ok: false, error: err(409, 'wrong_phase', 'End the randomiser round or the squad reveal first.') };
    }
    const player = first<{ full_name: string }>(playerRes);
    if (!player) return { ok: false, error: err(404, 'player_not_found', 'Player does not belong to this tournament.') };
    const team = first<{ name: string }>(teamRes);
    if (!team) return { ok: false, error: err(404, 'team_not_found', 'Team does not belong to this tournament.') };
    const row = first<{ status: string }>(rowRes);
    if (row?.status === 'in_ring' || auction.current_player_id === playerId) {
      return { ok: false, error: err(409, 'player_locked', 'This player is in the ring. Sell or mark them unsold first.') };
    }
    if (row?.status === 'sold') return { ok: false, error: err(409, 'player_locked', 'This player has been sold. Use Undo sale first.') };
    if (row && !(REMOVABLE_STATUSES as readonly string[]).includes(row.status)) {
      return { ok: false, error: err(409, 'player_locked', 'This player cannot be assigned right now.') };
    }
    if (first<{ team_id: string }>(memberRes)) {
      return { ok: false, error: err(409, 'already_on_team', 'This player is already on a team. Change it on the Players page.') };
    }
    const max = first<{ max_squad_size: number }>(settingsRes)?.max_squad_size || 10;
    const members = first<{ n: number }>(squadRes)?.n ?? 0;
    if (members >= max) return { ok: false, error: err(409, 'squad_full', `${team.name} is full (max ${max} players).`) };
    const wallet = first<WalletState>(walletRes);
    const left = wallet ? wallet.allocated_tokens - wallet.spent_tokens : 0;
    if (price > left) return { ok: false, error: err(409, 'insufficient_tokens', `${team.name} has ${left} TKN left; the price is ${price}.`) };

    const now = new Date().toISOString();
    const memberId = crypto.randomUUID();
    // Applies only while the player is free, the squad has room and the purse covers the price.
    const statements: D1PreparedStatement[] = [
      db
        .prepare(
          `INSERT INTO team_members (id, tournament_id, team_id, player_id, assignment_type, acquisition_price, jersey_number, assigned_at)
           SELECT ?1, ?2, ?3, p.id, 'pre_registered', ?4, p.player_number, ?5 FROM players p
            WHERE p.id = ?6 AND p.tournament_id = ?2
              AND NOT EXISTS (SELECT 1 FROM team_members m WHERE m.tournament_id = ?2 AND m.player_id = ?6)
              AND NOT EXISTS (SELECT 1 FROM auction_players a WHERE a.tournament_id = ?2 AND a.player_id = ?6 AND a.status NOT IN ('upcoming', 'unsold', 'passed'))
              AND NOT EXISTS (SELECT 1 FROM auctions WHERE tournament_id = ?2 AND current_player_id = ?6)
              AND (SELECT COUNT(*) FROM team_members m WHERE m.team_id = ?3) < ?7
              AND (?4 = 0 OR COALESCE((SELECT allocated_tokens - spent_tokens FROM team_wallets WHERE team_id = ?3), 0) >= ?4)`,
        )
        .bind(memberId, tournamentId, teamId, price, now, playerId, max),
      db
        .prepare(
          `DELETE FROM auction_players WHERE tournament_id = ? AND player_id = ? AND status IN ('upcoming', 'unsold', 'passed')
              AND EXISTS (SELECT 1 FROM team_members WHERE id = ?)`,
        )
        .bind(tournamentId, playerId, memberId),
      db
        .prepare(`UPDATE players SET registration_status = 'pre_registered', updated_at = ? WHERE id = ? AND EXISTS (SELECT 1 FROM team_members WHERE id = ?)`)
        .bind(now, playerId, memberId),
    ];
    if (price > 0) {
      statements.push(
        db
          .prepare(
            `UPDATE team_wallets SET spent_tokens = spent_tokens + ?, updated_at = ?
              WHERE team_id = ? AND tournament_id = ? AND EXISTS (SELECT 1 FROM team_members WHERE id = ?)`,
          )
          .bind(price, now, teamId, tournamentId, memberId),
        db
          .prepare(
            `INSERT INTO token_transactions (id, tournament_id, team_id, transaction_type, amount, reference_id, description, created_at)
             SELECT ?, ?, ?, 'adjustment', ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM team_members WHERE id = ?)`,
          )
          .bind(crypto.randomUUID(), tournamentId, teamId, price, playerId, `Assigned by the admin: ${player.full_name}`, now, memberId),
      );
    }
    const res = await db.batch(statements);
    if (res[0].meta.changes !== 1) return { ok: false, error: err(409, 'stale_state', 'The player or team changed while this was processed. Try again.') };
    return { ok: true, data: { success: true, player_id: playerId, team_id: teamId, price } };
  }

  /** reveal_start: the squad reveal, one team at a time (default order: fair random). */
  private async revealStart(tournamentId: string, actor: Actor, requested?: string[]): Promise<CommandResult> {
    if (actor.role !== 'admin') return { ok: false, error: err(403, 'admin_only', 'Only admins can start the squad reveal.') };
    const { auction, teams } = await this.loadRound(tournamentId);
    if (!auction) return { ok: false, error: err(404, 'auction_not_found', 'Auction session not found.') };
    if (auction.ring) return { ok: false, error: err(409, 'ring_busy', 'A player is in the ring. Sell or mark unsold first.') };
    if (!canStartReveal(auction.phase, auction.state)) {
      return { ok: false, error: err(409, 'wrong_phase', 'End the randomiser round (or the reveal in progress) first.') };
    }
    const ids = teams.map(t => t.id);
    if (!ids.length) return { ok: false, error: err(409, 'no_teams', 'This tournament has no teams.') };
    let order: string[];
    if (requested) {
      const problem = revealOrderProblem(requested, ids);
      if (problem) return { ok: false, error: err(400, 'invalid_order', problem) };
      order = [...requested];
    } else {
      order = fairShuffle(ids);
    }
    const now = new Date().toISOString();
    const state = startReveal(order, now);
    await this.phaseWrite(auction.id, 'squad_reveal', state, now).run();
    return { ok: true, data: { success: true, state } };
  }

  /** reveal_goto: show team `index` (the same index again replays it: a new step_at). */
  private async revealGoto(tournamentId: string, actor: Actor, index: number): Promise<CommandResult> {
    if (actor.role !== 'admin') return { ok: false, error: err(403, 'admin_only', 'Only admins can run the squad reveal.') };
    const auction = await this.phaseRow(tournamentId);
    if (!auction) return { ok: false, error: err(404, 'auction_not_found', 'Auction session not found.') };
    const wrongPhase = checkPhase(auction, 'squad_reveal');
    const state = auction.state?.kind === 'squad_reveal' ? auction.state : null;
    if (wrongPhase || !state) return { ok: false, error: wrongPhase ?? err(409, 'wrong_phase', 'The squad reveal is not running.') };
    if (!Number.isInteger(index) || index < 0 || index >= state.order.length) {
      return { ok: false, error: err(400, 'invalid_index', `index must be between 0 and ${state.order.length - 1}`) };
    }
    const now = new Date().toISOString();
    const next: SquadRevealState = { ...state, index, step_at: now };
    await this.phaseWrite(auction.id, 'squad_reveal', next, now).run();
    return { ok: true, data: { success: true, state: next } };
  }

  /** reveal_end: phase done (screens show the final squads board). */
  private async revealEnd(tournamentId: string, actor: Actor): Promise<CommandResult> {
    if (actor.role !== 'admin') return { ok: false, error: err(403, 'admin_only', 'Only admins can end the squad reveal.') };
    const auction = await this.phaseRow(tournamentId);
    if (!auction) return { ok: false, error: err(404, 'auction_not_found', 'Auction session not found.') };
    const wrongPhase = checkPhase(auction, 'squad_reveal');
    if (wrongPhase) return { ok: false, error: wrongPhase };
    await this.phaseWrite(auction.id, 'done', null, new Date().toISOString()).run();
    return { ok: true, data: { success: true, phase: 'done' } };
  }

  // ---------------------------------------------------------------- tournament flow (TOURNAMENT_FORMAT.md)

  /**
   * One draw command: the pure rules (src/lib/tournament/format/flow.ts drawOp) over the data read
   * in one batch, fair randomness (cryptoRng = fairIndex), and every write in one D1 batch.
   */
  private async draw(tournamentId: string, actor: Actor, op: DrawOp, kind?: 'group' | 'knockout'): Promise<CommandResult> {
    if (actor.role !== 'admin') return { ok: false, error: err(403, 'admin_only', 'Only admins can run the draws.') };
    const db = this.env.DB;
    const data = await loadFlowData(db, tournamentId);
    const now = new Date().toISOString();
    const result = drawOp(data, op, { kind }, { rng: cryptoRng, now, by: actor.userId, newId: () => crypto.randomUUID() });
    if (!result.ok) return { ok: false, error: err(result.error.status as RuleError['status'], result.error.code, result.error.message) };
    const statements = changesToStatements(db, tournamentId, result.changes, now);
    if (statements.length) await db.batch(statements);
    return { ok: true, data: result.data };
  }

  /** celebrate: replay the Road to the Final on every screen, or skip to the champions board. */
  private async celebrate(tournamentId: string, actor: Actor, action: CelebrateAction): Promise<CommandResult> {
    if (actor.role !== 'admin') return { ok: false, error: err(403, 'admin_only', 'Only admins can replay the celebration.') };
    const db = this.env.DB;
    const row = await db.prepare('SELECT * FROM tournament_flow WHERE tournament_id = ?').bind(tournamentId).first<Record<string, unknown>>();
    const now = new Date().toISOString();
    const result = celebrateOp({ flow: flowFromRow(row, tournamentId) }, action, { now });
    if (!result.ok) return { ok: false, error: err(result.error.status as RuleError['status'], result.error.code, result.error.message) };
    const statements = changesToStatements(db, tournamentId, result.changes, now);
    if (statements.length) await db.batch(statements);
    return { ok: true, data: result.data };
  }

  private async phaseRow(tournamentId: string): Promise<{ id: string; phase: AuctionPhase; state: AuctionPhaseState | null } | null> {
    const row = await this.env.DB
      .prepare('SELECT id, phase, phase_state FROM auctions WHERE tournament_id = ?')
      .bind(tournamentId)
      .first<{ id: string; phase: AuctionPhase | null; phase_state: string | null }>();
    return row ? { id: row.id, phase: row.phase ?? 'auction', state: parseState(row.phase_state) } : null;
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

/** auctions.phase_state JSON (null when absent or unreadable). */
function parseState(raw: string | null | undefined): AuctionPhaseState | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as AuctionPhaseState | null;
    return v && typeof v === 'object' ? v : null;
  } catch {
    return null;
  }
}
