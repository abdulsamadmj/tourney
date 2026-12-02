/**
 * Tournament slug rules, shared by the Worker (create, rename, slug-check) and the SPA
 * (wizard, settings). No imports and no browser APIs: the Worker and Node load this file too.
 *
 * New slugs: 3-40 chars, lowercase letters, digits and single hyphens, starting and ending
 * with a letter or digit, not a reserved word. Reads (GET /api/tournament?slug=) keep
 * accepting the older, looser pattern (LEGACY_SLUG_RE) so existing links never break.
 */

export const SLUG_MIN = 3;
export const SLUG_MAX = 40;

/** 3-40 chars; first and last are [a-z0-9]; inner chars may also be '-'. `--` is checked separately. */
export const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{1,38})[a-z0-9]$/;

/** What reads accept (the pre-multi-tenant rule). */
export const LEGACY_SLUG_RE = /^[a-z0-9-]{1,120}$/;

/** Path segments and words a tournament may not take. */
export const RESERVED_SLUGS: ReadonlySet<string> = new Set([
  'admin', 'api', 'new', 'dashboard', 'login', 'signup', 'invite', 'join', 'media', 'assets', 't', 'demo',
  'account', 'settings', 'auction', 'captain', 'teams', 'fixtures', 'standings', 'matches', 'platform', 'www',
  'samples',
]);

export type SlugProblem = 'invalid' | 'reserved';

/** Why `slug` cannot be used for a new tournament (or a rename), or null when it can. */
export function slugProblem(slug: unknown): SlugProblem | null {
  if (typeof slug !== 'string' || !SLUG_RE.test(slug) || slug.includes('--')) return 'invalid';
  if (RESERVED_SLUGS.has(slug)) return 'reserved';
  return null;
}

export const isValidSlug = (slug: unknown): slug is string => slugProblem(slug) === null;

/** Whether a read may look this slug up (old links included). */
export const isReadableSlug = (slug: unknown): slug is string => typeof slug === 'string' && LEGACY_SLUG_RE.test(slug);

/**
 * Best-effort slug from a tournament name ("Sunday League 2027!" -> "sunday-league-2027").
 * Accents are folded; the result is cut to SLUG_MAX. May still be invalid (e.g. a one-letter
 * name) or reserved: always check with slugProblem().
 */
export function slugFromName(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, SLUG_MAX)
    .replace(/-+$/g, '');
}

/**
 * First free variant of `base` (`base-2`, `base-3`, ...), kept within SLUG_MAX and valid.
 * `taken` is checked case-sensitively; reserved words count as taken.
 */
export function suggestSlug(base: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  const root = slugFromName(base) || 'tournament';
  const free = (s: string) => !used.has(s) && slugProblem(s) === null;
  if (free(root)) return root;
  for (let n = 2; n < 1000; n++) {
    const suffix = `-${n}`;
    const candidate = `${root.slice(0, SLUG_MAX - suffix.length).replace(/-+$/g, '')}${suffix}`;
    if (free(candidate)) return candidate;
  }
  return `${root.slice(0, SLUG_MAX - 9).replace(/-+$/g, '')}-${Date.now().toString(36).slice(-8)}`;
}
