/**
 * Pre-warm of the link preview images after a write (docs/design/LINK_PREVIEWS.md, "Server
 * rendering"): the routes that change what a card shows call prewarmOg; the renderer redraws what
 * is stale 5 s later (worker/og/renderer.ts).
 */
import type { OgKind } from '../../src/lib/og/contract';
import type { Ctx } from '../context';
import { purgeTournamentMeta } from '../pages';
import { ogRenderer } from './stub';

/**
 * Drops the page meta this location cached (so the `?v=` follows at once) and queues the tournament
 * for the renderer. In the background (waitUntil): one small D1 read and one Durable Object call;
 * the renderer itself skips private tournaments and kinds already up to date.
 */
export function prewarmOg(c: Pick<Ctx, 'env' | 'exec' | 'url'>, tournamentId: string, kinds: OgKind[] | null = null): void {
  c.exec.waitUntil(
    (async () => {
      const row = await c.env.DB.prepare('SELECT slug FROM tournaments WHERE id = ?').bind(tournamentId).first<{ slug: string }>();
      if (row) await purgeTournamentMeta(c.url.origin, row.slug);
      await ogRenderer(c.env).prewarm(tournamentId, c.url.origin, kinds);
    })().catch(e => console.log(JSON.stringify({ event: 'og_prewarm_enqueue_failed', tournamentId, error: String(e) }))),
  );
}
