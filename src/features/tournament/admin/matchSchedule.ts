import { dataService } from '@/lib/supabase/dataService';

export interface MatchScheduleUpdate {
  /** ISO date-time of the kick-off. */
  scheduled_at: string | null;
  venue: string;
}

type ScheduleFn = (matchId: string, update: MatchScheduleUpdate) => Promise<unknown>;

/**
 * Move a match (kick-off time and pitch). Uses `dataService.updateMatchSchedule` (or a generic
 * `updateMatch`) when the backend offers it; the server work adds it (PATCH /api/matches/:id/schedule).
 */
export async function updateMatchSchedule(matchId: string, update: MatchScheduleUpdate): Promise<void> {
  const ds = dataService as unknown as { updateMatchSchedule?: ScheduleFn; updateMatch?: ScheduleFn };
  const fn = ds.updateMatchSchedule ?? ds.updateMatch;
  if (!fn) throw new Error('Editing kick-off times is not available yet on this backend.');
  await fn.call(dataService, matchId, update);
}

/** ISO -> value for <input type="datetime-local"> in the browser's zone ("2026-12-12T14:30"). */
export function toLocalInput(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** <input type="datetime-local"> value (local wall clock) -> ISO, or null when empty / invalid. */
export function fromLocalInput(value: string): string | null {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}
