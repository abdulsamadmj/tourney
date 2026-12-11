/**
 * Server-rendered page metadata for link crawlers (docs/design/LINK_PREVIEWS.md, WP1).
 *
 * wrangler.jsonc `run_worker_first` sends the page routes (/, /t/*, /login, ...), /robots.txt and
 * /sitemap.xml here instead of straight to the static assets. For a GET/HEAD of a page this reads
 * the built index.html from the ASSETS binding and streams it through HTMLRewriter: <title> set,
 * the static description / theme-color / robots / canonical / og / twitter tags removed, and the
 * resolved tags (src/lib/seo/meta.ts) injected after <title>. A /t/<slug> route costs one D1 batch
 * (worker/og/facts.ts: the image's `?v=` is the hash of what its card shows), plus the Wrapped batch
 * on the auction / wrapped / replay pages once the auction has data, edge-cached for 60 s per slug
 * (caches.default; a no-op on *.workers.dev, where D1 is read each time). Anything else (a real file under these paths, other methods) goes to the assets as before.
 *
 * CPU: the resolver and tag rendering take tens of microseconds, HTMLRewriter streams the ~2 KB
 * shell; well under the Workers Free 10 ms budget (measured in src/__tests__/seoMeta.test.ts and
 * worker/__tests__/http/pages.api.ts).
 */
import { OG_KINDS } from '../src/lib/og/contract';
import { parseRoute, renderHeadTags, resolveMeta, type SeoTournament, type StoredOgImage } from '../src/lib/seo/meta';
import { robotsTxt, sitemapEntries, sitemapXml, type SitemapTournament } from '../src/lib/seo/sitemap';
import { loadOgFacts, needsWrapped, ogFundSummary, ogKindStates, ogWrappedSummary, type OgFacts } from './og/facts';

/** Seconds a tournament's meta row stays in the edge cache. */
export const META_CACHE_SECONDS = 60;
/** Seconds the sitemap stays in the edge cache (and in crawlers' caches). */
export const SITEMAP_CACHE_SECONDS = 600;
const SITEMAP_LIMIT = 5000;

/** Cached form: only what the resolver may use. A private / disabled / unknown slug caches `{ visible: false }`. */
type CachedMeta = SeoTournament | { slug: string; visible: false };

/** Route sections whose image needs the Wrapped stats (the auction results line, wrapped, replay; `live` is the
 *  tournament dashboard, `/auction` its old URL). */
const WRAPPED_SECTIONS = new Set(['live', 'auction', 'wrapped', 'replay']);

/**
 * The tournament's facts (worker/og/facts.ts) as the resolver's input. Private or disabled: nothing
 * but the slug survives. `og[kind]` carries the image's `?v=`: the input hash the server computes
 * from what the card shows (so platforms refetch when it changes), the type of the stored image when
 * it has that hash (else PNG, what a new render normally is), and the Wrapped description.
 */
export function toSeoTournament(facts: OgFacts | null, slug: string): CachedMeta {
  if (!facts || !facts.visible) return { slug, visible: false };
  const row = facts.row;
  const states = ogKindStates(facts);
  const og: Record<string, StoredOgImage> = {};
  for (const kind of OG_KINDS) {
    // Without the Wrapped stats only the tournament card's hash is known (the page does not show the others).
    if (needsWrapped(kind) && !facts.wrappedLoaded) continue;
    const { effective, hash } = states[kind];
    const stored = facts.stored[effective];
    og[kind] = { hash, type: stored && stored.inputs === hash ? stored.type : 'png' };
  }
  const summary = facts.wrappedLoaded ? ogWrappedSummary(facts) : null;
  if (summary && og.wrapped) og.wrapped.summary = summary;
  return {
    slug: row.slug,
    name: row.name,
    visible: true,
    indexable: true,
    description: row.description,
    logoUrl: row.logo_url,
    venueName: row.venue_name,
    venueAddress: row.venue_address,
    date: row.tournament_date,
    startTime: row.start_time,
    endTime: row.end_time,
    status: row.status,
    sport: row.sport,
    teamCount: row.team_count,
    auctionStatus: row.auction_status,
    auctionPhase: row.auction_phase,
    soldCount: row.sold_count,
    theme: facts.data.theme,
    fundSummary: ogFundSummary(facts),
    og,
  };
}

/** Cache key of a slug's meta row (a synthetic URL on this host; never served). */
function cacheKey(origin: string, slug: string, wrapped: boolean): Request {
  return new Request(`${origin}/__meta-cache/t/${encodeURIComponent(slug)}${wrapped ? '?w=1' : ''}`);
}

/** Drops a slug's cached meta (after a write that changes it: the image `?v=` must follow at once). */
export async function purgeTournamentMeta(origin: string, slug: string): Promise<void> {
  const cache = (globalThis as { caches?: CacheStorage }).caches?.default;
  if (!cache) return;
  await Promise.all([cache.delete(cacheKey(origin, slug, false)), cache.delete(cacheKey(origin, slug, true))]).catch(() => undefined);
}

/**
 * The tournament's meta: edge cache first, else one D1 batch (plus the Wrapped batch when `wrapped`
 * and the auction has data), then cached for 60 s.
 */
export async function loadTournamentMeta(env: Env, exec: ExecutionContext, origin: string, slug: string, wrapped = false): Promise<CachedMeta> {
  const cache = (globalThis as { caches?: CacheStorage }).caches?.default;
  const key = cacheKey(origin, slug, wrapped);
  if (cache) {
    try {
      const hit = await cache.match(key);
      if (hit) return (await hit.json()) as CachedMeta;
    } catch {
      // cache unavailable: read D1
    }
  }
  const meta = toSeoTournament(await loadOgFacts(env.DB, { slug }, { wrapped }), slug);
  if (cache) {
    const body = new Response(JSON.stringify(meta), {
      headers: { 'content-type': 'application/json', 'cache-control': `public, max-age=${META_CACHE_SECONDS}` },
    });
    exec.waitUntil(cache.put(key, body).catch(() => undefined));
  }
  return meta;
}

/** Tags of index.html the Worker replaces (removed; the resolved ones are injected after <title>). */
const REPLACED = [
  'meta[name="description"]',
  'meta[name="theme-color"]',
  'meta[name="robots"]',
  'meta[property^="og:"]',
  'meta[name^="twitter:"]',
  'link[rel="canonical"]',
  'script[type="application/ld+json"]',
];

/** Paths whose last segment has a file extension are static files, never pages. */
const FILE_RE = /\/[^/]*\.[A-Za-z0-9]{1,8}$/;

/**
 * GET/HEAD of a page route: index.html with the page's tags. Returns null when the request is not a
 * page this handler renders (the caller then serves the assets as usual).
 */
export async function servePage(request: Request, env: Env, exec: ExecutionContext, url: URL): Promise<Response | null> {
  if (request.method !== 'GET' && request.method !== 'HEAD') return null;
  if (FILE_RE.test(url.pathname)) return null;
  const route = parseRoute(url.pathname);
  if (route.kind === 'other') return null;

  // Fetch the shell without the browser's conditional headers (a 304 has no body to rewrite).
  const shellPromise = env.ASSETS.fetch(new Request(new URL('/', url), { method: 'GET' }));
  const tournament = route.kind === 'tournament' ? await loadTournamentMeta(env, exec, url.origin, route.slug, WRAPPED_SECTIONS.has(route.section)) : null;
  const shell = await shellPromise;
  if (!shell.ok || !(shell.headers.get('content-type') ?? '').includes('text/html')) return shell;

  const meta = resolveMeta(url.pathname, tournament && tournament.visible ? (tournament as SeoTournament) : null);
  const tags = renderHeadTags(meta, url.origin);
  let injected = false;
  const inject = (el: Element) => {
    if (injected) return;
    injected = true;
    el.after(`\n    ${tags}`, { html: true });
  };
  let rewriter = new HTMLRewriter().on('title', {
    element(el) {
      el.setInnerContent(meta.title); // text: escaped by HTMLRewriter
      inject(el);
    },
  });
  for (const selector of REPLACED) rewriter = rewriter.on(selector, { element: el => void el.remove() });
  if (meta.icon) rewriter = rewriter.on('link[rel="icon"]', { element: el => void el.remove() });
  // No <title> in the shell (should not happen): append to <head> instead.
  rewriter = rewriter.on('head', {
    element(el) {
      el.onEndTag(end => {
        if (!injected) {
          injected = true;
          end.before(`<title>${meta.title.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c] as string)}</title>\n    ${tags}\n`, { html: true });
        }
      });
    },
  });

  const headers = new Headers(shell.headers);
  headers.delete('content-length');
  headers.delete('etag');
  headers.set('content-type', 'text/html; charset=utf-8');
  headers.set('cache-control', 'public, max-age=0, must-revalidate');
  if (!meta.index) headers.set('x-robots-tag', 'noindex, nofollow');
  if (request.method === 'HEAD') return new Response(null, { status: 200, headers });
  return rewriter.transform(new Response(shell.body, { status: 200, headers }));
}

export function serveRobots(url: URL): Response {
  return new Response(robotsTxt(url.origin), {
    headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'public, max-age=3600' },
  });
}

interface SitemapRow {
  slug: string;
  updated_at: string | null;
  auction_status: string | null;
  auction_phase: string | null;
  has_sales: number | null;
}

/** /sitemap.xml: `/`, the legal pages and every public tournament with its sections; edge-cached 10 min. */
export async function serveSitemap(request: Request, env: Env, exec: ExecutionContext, url: URL): Promise<Response> {
  const cache = (globalThis as { caches?: CacheStorage }).caches?.default;
  const key = new Request(`${url.origin}/__meta-cache/sitemap.xml`);
  let res: Response | undefined;
  if (cache) {
    try {
      res = await cache.match(key);
    } catch {
      res = undefined;
    }
  }
  if (!res) {
    const { results } = await env.DB.prepare(
      `SELECT t.slug, t.updated_at, a.status AS auction_status, a.phase AS auction_phase,
              EXISTS (SELECT 1 FROM auction_players ap WHERE ap.tournament_id = t.id AND ap.status = 'sold') AS has_sales
         FROM tournaments t
         LEFT JOIN auctions a ON a.tournament_id = t.id
        WHERE t.is_public = 1 AND t.disabled_at IS NULL
        ORDER BY t.updated_at DESC
        LIMIT ?1`,
    )
      .bind(SITEMAP_LIMIT)
      .all<SitemapRow>();
    const tournaments: SitemapTournament[] = results.map(r => ({
      slug: r.slug,
      updatedAt: r.updated_at,
      auctionStatus: r.auction_status,
      auctionPhase: r.auction_phase,
      hasSales: !!r.has_sales,
    }));
    res = new Response(sitemapXml(url.origin, sitemapEntries(tournaments)), {
      headers: { 'content-type': 'application/xml; charset=utf-8', 'cache-control': `public, max-age=${SITEMAP_CACHE_SECONDS}` },
    });
    if (cache) exec.waitUntil(cache.put(key, res.clone()).catch(() => undefined));
  }
  return request.method === 'HEAD' ? new Response(null, { status: res.status, headers: res.headers }) : res;
}

/**
 * The Worker's fallback for everything that is not /api or /media: robots.txt, sitemap.xml and
 * page HTML here; anything else from the static assets (SPA fallback included).
 */
export async function handlePages(request: Request, env: Env, exec: ExecutionContext, url: URL): Promise<Response> {
  const get = request.method === 'GET' || request.method === 'HEAD';
  if (get && url.pathname === '/robots.txt') {
    const r = serveRobots(url);
    return request.method === 'HEAD' ? new Response(null, { headers: r.headers }) : r;
  }
  if (get && url.pathname === '/sitemap.xml') return serveSitemap(request, env, exec, url);
  try {
    const page = await servePage(request, env, exec, url);
    if (page) return page;
  } catch (e) {
    // Never fail a page over its metadata: log and serve the plain shell.
    console.log(JSON.stringify({ event: 'page_meta_error', path: url.pathname, error: e instanceof Error ? e.message : String(e) }));
  }
  return env.ASSETS.fetch(request);
}
