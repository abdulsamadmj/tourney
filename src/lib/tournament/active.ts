/**
 * The tournament this tab is showing (the `:slug` of `/t/:slug/...`). TournamentProvider sets it
 * synchronously during render, before any child effect runs, so the ~30 pages that call
 * `dataService.getTournament()` with no argument resolve to the tournament in the URL.
 *
 * Module state, per tab. Not persisted.
 */

let active: string | null = null;
let last: string | null = null;

export function setActiveSlug(slug: string | null): void {
  active = slug;
  if (slug) last = slug;
}

export function getActiveSlug(): string | null {
  return active;
}

/**
 * The last tournament this tab showed, kept after the provider unmounts. LegacyRedirect uses it
 * so an old absolute link clicked inside tournament B (`/admin/teams`) lands back in B.
 */
export function getLastActiveSlug(): string | null {
  return last;
}

/** Tests only. */
export function resetActiveSlugForTests(): void {
  active = null;
  last = null;
}
