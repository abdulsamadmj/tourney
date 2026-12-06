/**
 * URL helpers for tournament-scoped routes (`/t/:slug/...`) and the redirect rule for the
 * pre-multi-tenant URLs (`/auction`, `/admin/teams`, ...). Pure functions, no React.
 */

/** Root of every tournament route. */
export const TOURNAMENT_ROOT = '/t';

/**
 * tPath('cup') === '/t/cup'; tPath('cup', '/admin/teams') === '/t/cup/admin/teams';
 * tPath('cup', '/') === '/t/cup'. A sub without a leading slash gets one. Query strings and
 * hashes in `sub` are kept ('/auction?kiosk=1').
 */
export function tPath(slug: string, sub?: string): string {
  const base = `${TOURNAMENT_ROOT}/${slug}`;
  if (!sub || sub === '/') return base;
  if (sub.startsWith('?') || sub.startsWith('#')) return base + sub;
  const s = sub.startsWith('/') ? sub : `/${sub}`;
  // '/?x=1' -> '/t/cup?x=1'
  return base + (s.startsWith('/?') || s.startsWith('/#') ? s.slice(1) : s);
}

/** First path segments of the old flat routes, each now under `/t/:slug`. */
export const LEGACY_SECTIONS = ['auction', 'live', 'fixtures', 'standings', 'teams', 'matches', 'admin', 'captain'] as const;

/** Whether `pathname` is one of the old flat tournament routes. */
export function isLegacyPath(pathname: string): boolean {
  const first = pathname.split('/')[1] ?? '';
  return (LEGACY_SECTIONS as readonly string[]).includes(first);
}

/** What LegacyRedirect knows about the session when it picks a slug. */
export interface LegacySession {
  signedIn: boolean;
  /** captainTournament.slug for a captain account. */
  captainSlug: string | null;
  /** Slugs of SessionPayload.memberships. */
  membershipSlugs: readonly string[];
  /** config.default_tournament_slug */
  defaultSlug: string | null;
  /** The tournament this tab last showed (getLastActiveSlug()), if any. */
  lastSlug?: string | null;
}

/**
 * Target of an old URL. Keeps the sub-path, query string and hash; picks the slug in this order:
 *   1. captain session -> its tournament;
 *   2. the tournament this tab was last showing (an old link clicked inside a tournament);
 *   3. exactly one membership -> that tournament;
 *   4. the default tournament;
 *   5. otherwise /dashboard when signed in, else /.
 * Step 2 is empty for a link opened in a fresh tab, so old shared links follow 1, 3, 4, 5.
 */
export function legacyTarget(pathname: string, search: string, hash: string, session: LegacySession): string {
  const slug =
    session.captainSlug ||
    session.lastSlug ||
    (session.membershipSlugs.length === 1 ? session.membershipSlugs[0] : null) ||
    session.defaultSlug ||
    null;
  if (!slug) return session.signedIn ? '/dashboard' : '/';
  const sub = pathname.replace(/\/+$/, '') || '/';
  return tPath(slug, sub) + (search ?? '') + (hash ?? '');
}
