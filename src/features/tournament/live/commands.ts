import type { CelebrateAction, DrawOp, StoredFormat } from '@/lib/tournament/format/contract';
import { dataService } from '@/lib/supabase/dataService';

/**
 * Admin commands for the tournament flow (cloud: POST /api/tournaments/:id/auction/:op on the
 * AuctionRoom queue; demo: the local store with the same rules). Errors carry `code` (ApiError on
 * the cloud, LocalDemoError in the demo): wrong_stage, no_draw, draw_done, draw_incomplete,
 * nothing_to_undo, matches_played, group_stage_incomplete, not_enough_teams, invalid_format,
 * wrong_format, auction_running, admin_only, no_fixtures. draw_end and fixtures_retime return a
 * `warning` when the fixtures do not fit in the match days (src/lib/tournament/format/schedule.ts); finalize: penalties_required, penalties_level;
 * saveFormat: invalid_format, format_locked.
 */
export async function drawCommand(tournamentId: string, op: DrawOp, body?: { kind?: 'group' | 'knockout' }): Promise<{ warning?: string; retimed?: number } & Record<string, unknown>> {
  return ((await dataService.drawCommand(tournamentId, op, body ?? {})) ?? {}) as { warning?: string; retimed?: number } & Record<string, unknown>;
}

/**
 * Save the tournament format (merged into tournament_settings.extra_settings.format; the legacy
 * columns format / num_groups / teams_advancing_per_group / points / tie_breaker_rules follow).
 * The browser's UTC offset is added (schedule.utcOffsetMinutes) unless given, so a start time
 * without an offset and the default start (tournament date + start time) are local times.
 */
export async function saveFormat(tournamentId: string, format: StoredFormat): Promise<void> {
  let patch: StoredFormat = format;
  if (format.schedule?.utcOffsetMinutes === undefined) {
    // Merged into the stored schedule: only the offset is added.
    patch = { ...format, schedule: { ...(format.schedule ?? {}), utcOffsetMinutes: -new Date().getTimezoneOffset() } as StoredFormat['schedule'] };
  }
  await dataService.saveTournamentFormat(tournamentId, patch);
}

/** Finalise a match result, with penalties for a level knockout match. */
export async function finalizeMatchResult(matchId: string, result: { home_score: number; away_score: number; home_pens?: number | null; away_pens?: number | null }): Promise<void> {
  await dataService.finalizeMatchResult(matchId, result);
}

/** The Road to the Final (completed stage): replay it on every screen, or skip to the champions board. */
export async function celebrateCommand(tournamentId: string, action: CelebrateAction): Promise<void> {
  await dataService.celebrateCommand(tournamentId, action);
}
