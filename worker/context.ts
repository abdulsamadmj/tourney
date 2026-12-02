/** Per-request context, auth guards and shared lookups used by the route handlers. */
import type { SessionInfo, Actor } from './auth/session';
import { forbidden, notFound, unauthorized } from './http';
import type { Topic } from './auction/room';
import type { Tournament } from '../src/types/database.types';
import { findTournament } from './db/queries';

export interface Ctx {
  request: Request;
  env: Env;
  url: URL;
  exec: ExecutionContext;
  session: SessionInfo | null;
}

export function requireUser(c: Ctx): Actor {
  if (!c.session) throw unauthorized();
  return c.session.actor;
}

export function requireAdmin(c: Ctx): Actor {
  const actor = requireUser(c);
  if (actor.role !== 'admin') throw forbidden('Admin access required');
  return actor;
}

export const isAdmin = (c: Ctx) => c.session?.actor.role === 'admin';

/** RLS equivalent of "public tournaments are viewable by everyone, admins see all". */
export async function visibleTournament(c: Ctx, tournamentId: string): Promise<Tournament> {
  const t = await findTournament(c.env.DB, { id: tournamentId });
  if (!t || (!t.is_public && !isAdmin(c))) throw notFound('Tournament not found');
  return t;
}

/** Tournament id that owns a row (for permission and visibility checks), or 404. */
export async function ownerTournament(c: Ctx, table: 'teams' | 'players' | 'matches' | 'auctions', id: string): Promise<string> {
  const row = await c.env.DB.prepare(`SELECT tournament_id FROM ${table} WHERE id = ?`).bind(id).first<{ tournament_id: string }>();
  if (!row) throw notFound(`${table.slice(0, -1)} not found`);
  return row.tournament_id;
}

export function room(env: Env, tournamentId: string) {
  return env.AUCTION_ROOM.getByName(tournamentId);
}

/** Tell realtime subscribers of a tournament that something on `topic` changed. */
export function notify(c: Ctx, tournamentId: string, topic: Topic, reason: string): void {
  c.exec.waitUntil(
    room(c.env, tournamentId)
      .notify(topic, reason, tournamentId)
      .catch(e => console.error(JSON.stringify({ event: 'notify_failed', tournamentId, topic, message: String(e) }))),
  );
}
