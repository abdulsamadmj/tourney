/** Errors of the tournament data layer that screens handle specially. */

/** A feature this backend does not offer (demo / Supabase). Screens show the message in a toast. */
export class NotSupported extends Error {
  constructor(message = 'This needs the live site.') {
    super(message);
    this.name = 'NotSupported';
  }
}

/** No tournament with that slug, or a private one the session may not see. */
export class TournamentNotFound extends Error {
  readonly status = 404;
  constructor(message = 'Tournament not found or private') {
    super(message);
    this.name = 'TournamentNotFound';
  }
}

/**
 * Whether an error from `dataService.getTournament(slug)` means "not found or private":
 * TournamentNotFound (demo), an ApiError with status 404 (Cloudflare), or PostgREST's
 * "no rows" for `.single()` (Supabase).
 */
export function isNotFoundError(e: unknown): boolean {
  if (e instanceof TournamentNotFound) return true;
  const err = e as { status?: unknown; code?: unknown } | null;
  return !!err && (err.status === 404 || err.code === 'PGRST116');
}
