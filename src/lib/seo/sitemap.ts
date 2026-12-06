/**
 * robots.txt and sitemap.xml bodies (docs/design/LINK_PREVIEWS.md). Pure; the Worker
 * (worker/pages.ts) reads the public tournaments and serves these.
 */
import { absoluteUrl, escapeHtml } from './meta';

/** Paths crawlers must not visit (organiser, captain, platform and token pages, the API). */
export const ROBOTS_DISALLOW = [
  '/api/',
  '/dashboard',
  '/new',
  '/account',
  '/platform',
  '/invite',
  '/join',
  '/recover',
  '/t/*/admin',
  '/t/*/captain',
] as const;

export function robotsTxt(origin: string): string {
  return [
    'User-agent: *',
    'Allow: /',
    ...ROBOTS_DISALLOW.map(p => `Disallow: ${p}`),
    '',
    `Sitemap: ${absoluteUrl('/sitemap.xml', origin)}`,
    '',
  ].join('\n');
}

/** One public tournament as the sitemap needs it. */
export interface SitemapTournament {
  slug: string;
  /** ISO timestamp (tournaments.updated_at). */
  updatedAt?: string | null;
  auctionStatus?: string | null;
  auctionPhase?: string | null;
  /** At least one player sold (Auction Wrapped has a story). */
  hasSales?: boolean;
}

export interface SitemapEntry {
  path: string;
  lastmod?: string;
}

/** `/`, the legal pages, and per public tournament: its page, the tournament dashboard (`/live`), Wrapped once a player sold, the replay once finished. */
export function sitemapEntries(tournaments: readonly SitemapTournament[]): SitemapEntry[] {
  const entries: SitemapEntry[] = [{ path: '/' }, { path: '/privacy' }, { path: '/terms' }];
  for (const t of tournaments) {
    const base = `/t/${encodeURIComponent(t.slug)}`;
    const lastmod = /^\d{4}-\d{2}-\d{2}/.test(t.updatedAt ?? '') ? (t.updatedAt as string).slice(0, 10) : undefined;
    const finished = t.auctionStatus === 'completed' || t.auctionPhase === 'done';
    entries.push({ path: base, lastmod }, { path: `${base}/live`, lastmod });
    if (t.hasSales) entries.push({ path: `${base}/wrapped`, lastmod });
    if (finished) entries.push({ path: `${base}/replay`, lastmod });
  }
  return entries;
}

export function sitemapXml(origin: string, entries: readonly SitemapEntry[]): string {
  const urls = entries.map(
    e => `  <url><loc>${escapeHtml(absoluteUrl(e.path, origin))}</loc>${e.lastmod ? `<lastmod>${escapeHtml(e.lastmod)}</lastmod>` : ''}</url>`,
  );
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>\n`;
}
