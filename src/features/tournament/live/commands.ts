import type { DrawOp, StoredFormat } from '@/lib/tournament/format/contract';

/**
 * Admin commands for the tournament flow. STUB: replaced by the engine work (cloud: POST
 * /api/tournaments/:id/auction/:op; demo: the local store).
 */
export async function drawCommand(_tournamentId: string, _op: DrawOp, _body?: { kind?: 'group' | 'knockout' }): Promise<void> {
  throw new Error('drawCommand: not implemented yet');
}

/** Save the tournament format (merged into tournament_settings.extra_settings.format). */
export async function saveFormat(_tournamentId: string, _format: StoredFormat): Promise<void> {
  throw new Error('saveFormat: not implemented yet');
}

/** Finalise a match result, with penalties for a level knockout match. */
export async function finalizeMatchResult(_matchId: string, _result: { home_score: number; away_score: number; home_pens?: number | null; away_pens?: number | null }): Promise<void> {
  throw new Error('finalizeMatchResult: not implemented yet');
}
