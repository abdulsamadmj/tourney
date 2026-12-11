/**
 * Page metadata (title, description, Open Graph / Twitter image, canonical, robots, theme colour,
 * JSON-LD) for every route of the app: docs/design/LINK_PREVIEWS.md, "Meta per route".
 *
 * Pure: no DOM, no Worker APIs, no imports outside src/lib. The Worker (worker/pages.ts) renders
 * the result into index.html for link crawlers; the SPA (useDocumentMeta) keeps document.title and
 * the description in step on client-side navigation with the same resolver.
 *
 * URLs in a PageMeta are paths ('/og/site/home.png'); `absoluteUrl` / `renderHeadTags` add the
 * origin. Every value that reaches HTML goes through `escapeHtml` (tournament names are user input).
 * Sport-specific words and sections come from src/lib/sport/sport.ts (featuresOf / wordsOf).
 */
import { featuresOf, wordsOf } from '../sport/sport';

export const SITE_NAME = 'Tourney';
/** Theme colour of the site pages (index.html). */
export const SITE_THEME_COLOR = '#0e1a14';
/** index.html's favicon (put back by the client when it leaves a page with a tournament logo). */
export const DEFAULT_ICON = '/favicon.svg';
export const OG_IMAGE_WIDTH = 1200;
export const OG_IMAGE_HEIGHT = 630;

/** Static site images (WP3, public/og/site/<page>.png). */
export type SiteImage = 'home' | 'login' | 'signup' | 'dashboard' | 'platform' | 'legal' | 'default';
/** Per-tournament images (WP2, /og/t/<slug>/<kind>.png). */
export type TournamentImageKind = 'tournament' | 'auction' | 'wrapped' | 'replay' | 'fund';
export const TOURNAMENT_IMAGE_KINDS: readonly TournamentImageKind[] = ['tournament', 'auction', 'wrapped', 'replay', 'fund'];

/**
 * `--bg` of each stage theme (src/features/auction/experiences/<id>/theme.css), used for the
 * browser `theme-color`. A unit test keeps it in step with the CSS.
 */
export const THEME_COLORS: Readonly<Record<string, string>> = {
  'deadline-day': '#0A0E1F',
  'matchday-press': '#F1EBDD',
  'home-colours': '#181716',
  'kit-launch': '#EFF4F5',
  hammer: '#0A100D',
  tinker: '#FFFFFF',
  'pit-wall': '#111213',
  solari: '#0C0B09',
};

/**
 * A tournament image as the resolver reads it. On the server (worker/pages.ts) `hash` is the input
 * hash the Worker computes from what the card shows (src/lib/og/inputs.ts), so the `?v=` changes
 * whenever the card would; on the client (seoTournamentFromBundle) it is the input hash of the last
 * image drawn (`extra_settings.og[kind].inputs`). Read leniently: anything malformed is ignored.
 */
export interface StoredOgImage {
  /** The `?v=` of the image URL. */
  hash?: unknown;
  /** Hash of the card's inputs as stored in extra_settings.og (unused here). */
  inputs?: unknown;
  at?: unknown;
  /** 'png' | 'jpeg': og:image:type (the URL keeps .png). */
  type?: unknown;
  /** `wrapped` only: one line for the page description. */
  summary?: unknown;
}

/** The tournament fields the resolver uses (one D1 row on the server, the bundle on the client). */
export interface SeoTournament {
  slug: string;
  name: string;
  /**
   * May this tournament be shown? Server: is_public and not disabled by the platform. Client: true
   * once the viewer could load it. When false the resolver emits generic tags and noindex.
   */
  visible: boolean;
  /** Public (indexable). The client passes the real flag so robots stay right after navigation. */
  indexable?: boolean;
  description?: string | null;
  logoUrl?: string | null;
  venueName?: string | null;
  venueAddress?: string | null;
  /** YYYY-MM-DD */
  date?: string | null;
  /** HH:MM[:SS] */
  startTime?: string | null;
  endTime?: string | null;
  /** tournaments.status */
  status?: string | null;
  /** tournaments.sport (0022): 'football' | 'badminton'; absent = football. */
  sport?: string | null;
  teamCount?: number | null;
  /** auctions.status: pending | active | paused | completed */
  auctionStatus?: string | null;
  /** auctions.phase: auction | randomiser | squad_reveal | done */
  auctionPhase?: string | null;
  /** Players sold in the auction (Wrapped exists once there is at least one sale). */
  soldCount?: number | null;
  /** extra_settings.theme */
  theme?: string | null;
  /** The fund page line ("₹12,500 raised of ₹50,000 (25%) from 18 verified contributions."); server only, null when no fund. */
  fundSummary?: string | null;
  /** extra_settings.og */
  og?: Record<string, StoredOgImage | undefined> | null;
}

/**
 * The SPA's loaded tournament (TournamentBundle: tournament + settings) as resolver input. The
 * viewer could load it, so it is visible to them; `indexable` keeps the real public flag. Team count
 * and auction state are not in the bundle: the client's descriptions leave them out.
 */
export function seoTournamentFromBundle(
  t: {
    slug: string;
    name: string;
    is_public: boolean;
    description?: string | null;
    logo_url?: string | null;
    venue_name?: string | null;
    venue_address?: string | null;
    tournament_date?: string | null;
    start_time?: string | null;
    end_time?: string | null;
    status?: string | null;
    sport?: string | null;
    disabled_at?: string | null;
  },
  settings: { extra_settings?: unknown } | null | undefined,
): SeoTournament {
  const extra = settings?.extra_settings && typeof settings.extra_settings === 'object' && !Array.isArray(settings.extra_settings)
    ? (settings.extra_settings as Record<string, unknown>)
    : {};
  const raw = extra.og && typeof extra.og === 'object' && !Array.isArray(extra.og) ? (extra.og as Record<string, StoredOgImage>) : null;
  // The server's `?v=` is the input hash: the stored entry's `inputs` (its `hash` is of the bytes).
  const og = raw
    ? Object.fromEntries(
        Object.entries(raw).map(([k, e]) => [k, e && typeof e === 'object' ? { ...e, hash: typeof e.inputs === 'string' ? e.inputs : e.hash } : e]),
      )
    : null;
  return {
    slug: t.slug,
    name: t.name,
    visible: true,
    indexable: !!t.is_public && !t.disabled_at,
    description: t.description,
    logoUrl: t.logo_url,
    venueName: t.venue_name,
    venueAddress: t.venue_address,
    date: t.tournament_date,
    startTime: t.start_time,
    endTime: t.end_time,
    status: t.status,
    sport: t.sport,
    theme: typeof extra.theme === 'string' ? extra.theme : null,
    og,
  };
}

export interface PageImage {
  /** Path (or absolute URL) of the 1200x630 PNG. */
  url: string;
  alt: string;
  width: number;
  height: number;
  type: string;
}

export interface PageMeta {
  title: string;
  description: string;
  /** Canonical path, no query. */
  canonicalPath: string;
  image: PageImage;
  /** false: robots noindex,nofollow (private, admin, captain, invite, dashboard, platform ...). */
  index: boolean;
  themeColor: string;
  /** Replacement favicon (the tournament logo), or null to keep index.html's. */
  icon: string | null;
  /** JSON-LD object for public tournament pages, else null. */
  jsonLd: Record<string, unknown> | null;
}

export type ParsedRoute =
  | { kind: 'site'; page: string }
  | { kind: 'tournament'; slug: string; section: string; rest: string[] }
  | { kind: 'other' };

/** What GET /api/tournament?slug= accepts (LEGACY_SLUG_RE in src/lib/tournament/slug.ts). */
const SLUG_RE = /^[a-z0-9-]{1,120}$/;

const SITE_PAGES = new Set([
  'login', 'signup', 'join', 'invite', 'recover', 'dashboard', 'new', 'account', 'platform', 'privacy', 'terms',
]);

/** '/t/cup/' -> '/t/cup'; '' -> '/'; collapses repeated slashes; drops any query or hash. */
export function normalizePath(pathname: string): string {
  const p = ('/' + pathname.replace(/[?#].*$/s, '')).replace(/\/{2,}/g, '/').replace(/\/+$/, '');
  return p || '/';
}

/** Which page a path is. Unknown paths are `other` (the SPA's not-found page). */
export function parseRoute(pathname: string): ParsedRoute {
  const path = normalizePath(pathname);
  if (path === '/') return { kind: 'site', page: 'home' };
  const parts = path.slice(1).split('/');
  let segs: string[];
  try {
    segs = parts.map(s => decodeURIComponent(s));
  } catch {
    return { kind: 'other' };
  }
  if (segs[0] === 't' && segs.length >= 2) {
    const slug = segs[1];
    if (!SLUG_RE.test(slug)) return { kind: 'other' };
    return { kind: 'tournament', slug, section: segs[2] ?? '', rest: segs.slice(3) };
  }
  if (SITE_PAGES.has(segs[0]) && (segs.length === 1 || segs[0] === 'platform')) return { kind: 'site', page: segs[0] };
  return { kind: 'other' };
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** '2026-12-12' -> '12 Dec 2026' (no Intl: the same text on the server and every browser). */
export function formatDate(date: string | null | undefined): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(date ?? '');
  if (!m) return null;
  const month = MONTHS[Number(m[2]) - 1];
  return month ? `${Number(m[3])} ${month} ${m[1]}` : null;
}

/** Collapses whitespace and cuts at `max` chars on a word boundary with an ellipsis. */
export function clip(text: string, max: number): string {
  const t = text.replace(/\s+/g, ' ').trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max - 1);
  const space = cut.lastIndexOf(' ');
  return (space > max * 0.6 ? cut.slice(0, space) : cut).replace(/[\s,.;:·-]+$/, '') + '…';
}

const TITLE_MAX = 90;
const DESCRIPTION_MAX = 200;

function auctionFinished(t: SeoTournament): boolean {
  return t.auctionStatus === 'completed' || t.auctionPhase === 'done';
}

function auctionLive(t: SeoTournament): boolean {
  return featuresOf(t).auction && (t.auctionStatus === 'active' || t.auctionStatus === 'paused') && !auctionFinished(t);
}

/** Short status for the description line. */
export function statusLabel(t: SeoTournament): string | null {
  if (auctionLive(t)) return 'Auction live now';
  const auction = featuresOf(t).auction;
  switch (t.status) {
    case 'registration':
      return 'Registration open';
    case 'auction':
      if (!auction) return 'Coming soon';
      return auctionFinished(t) ? 'Auction complete' : 'Player auction';
    case 'ready':
      // Football: the auction filled the squads; other sports: the entries are in.
      return auction ? 'Squads set' : `${wordsOf(t).teams} confirmed`;
    case 'in_progress':
      return 'Matches in progress';
    case 'completed':
      return 'Completed';
    case 'draft':
      return 'Coming soon';
    default:
      return null;
  }
}

/** `venue · date · N teams · status` (the parts that are known; badminton: N entries). */
export function factsLine(t: SeoTournament): string {
  const w = wordsOf(t);
  const teams = typeof t.teamCount === 'number' && t.teamCount > 0 ? `${t.teamCount} ${(t.teamCount === 1 ? w.team : w.teams).toLowerCase()}` : null;
  return [t.venueName?.trim() || null, formatDate(t.date), teams, statusLabel(t)].filter(Boolean).join(' · ');
}

/** `?v=` of a tournament image: its hash (hex / base64url-ish, max 64 chars) or 0. */
export function ogHash(t: SeoTournament, kind: TournamentImageKind): string {
  const h = t.og?.[kind]?.hash;
  return typeof h === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(h) ? h : '0';
}

/** `/og/t/<slug>/<kind>.png?v=<hash or 0>` */
export function tournamentImagePath(t: SeoTournament, kind: TournamentImageKind): string {
  return `/og/t/${encodeURIComponent(t.slug)}/${kind}.png?v=${ogHash(t, kind)}`;
}

export function siteImagePath(page: SiteImage): string {
  return `/og/site/${page}.png`;
}

/** The Wrapped description (the server computes it from the top signing and biggest spender), else null. */
export function wrappedSummary(t: SeoTournament): string | null {
  const s = t.og?.wrapped?.summary;
  return typeof s === 'string' && s.trim() ? clip(s, 160) : null;
}

/** MIME type of a tournament image (JPEG when the renderer had to re-encode a large PNG). */
export function ogImageType(t: SeoTournament, kind: TournamentImageKind): string {
  return t.og?.[kind]?.type === 'jpeg' ? 'image/jpeg' : 'image/png';
}

const HOME_TITLE = `${SITE_NAME} · Football tournaments and live player auctions`;
const HOME_DESCRIPTION =
  'Run your football tournament in one place: a live player auction on the big screen, captains bidding from their phones, fixtures, live scores and standings.';
const GENERIC_DESCRIPTION = 'Football tournaments and live player auctions: the auction, fixtures, live scores and standings in one place.';
const SITE_ALT = `${SITE_NAME}: football tournaments and live player auctions`;

interface SitePage {
  title: string;
  description: string;
  image: SiteImage;
  index: boolean;
}

const SITE: Record<string, SitePage> = {
  home: { title: HOME_TITLE, description: HOME_DESCRIPTION, image: 'home', index: true },
  login: { title: `Sign in · ${SITE_NAME}`, description: 'Sign in to Tourney to run your tournaments and auctions.', image: 'login', index: true },
  signup: {
    title: `Create your tournament · ${SITE_NAME}`,
    description: 'Set up a football tournament with a live player auction in minutes. Free to start.',
    image: 'signup',
    index: true,
  },
  join: { title: `Join a tournament · ${SITE_NAME}`, description: 'Accept your invitation to help run a tournament on Tourney.', image: 'login', index: false },
  invite: { title: `Captain invite · ${SITE_NAME}`, description: 'Open your captain invite to bid for players in the auction.', image: 'login', index: false },
  recover: { title: `Account recovery · ${SITE_NAME}`, description: 'Recover access to your Tourney account.', image: 'login', index: false },
  dashboard: { title: `Dashboard · ${SITE_NAME}`, description: 'Your tournaments on Tourney.', image: 'dashboard', index: false },
  new: { title: `New tournament · ${SITE_NAME}`, description: 'Create a new tournament on Tourney.', image: 'dashboard', index: false },
  account: { title: `Account · ${SITE_NAME}`, description: 'Your Tourney account.', image: 'dashboard', index: false },
  platform: { title: `Platform · ${SITE_NAME}`, description: 'Tourney platform console.', image: 'platform', index: false },
  privacy: { title: `Privacy policy · ${SITE_NAME}`, description: 'How Tourney handles your data.', image: 'legal', index: true },
  terms: { title: `Terms of service · ${SITE_NAME}`, description: 'The terms for using Tourney.', image: 'legal', index: true },
};

const ADMIN_SECTIONS: Record<string, string> = {
  '': 'Admin',
  setup: 'Setup',
  settings: 'Settings',
  teams: 'Manage teams',
  players: 'Players',
  auction: 'Auction control',
  fixtures: 'Manage fixtures',
  matches: 'Match scoring',
  standings: 'Standings',
  captains: 'Captains',
  members: 'Co-admins',
  storage: 'Storage',
  funding: 'Funding',
  soundboard: 'Soundboard',
};

const CAPTAIN_SECTIONS: Record<string, string> = {
  '': 'Captain',
  squad: 'My squad',
  auction: 'Bidding',
  wallet: 'Wallet',
  fixtures: 'My fixtures',
};

function siteMeta(page: SitePage, canonicalPath: string): PageMeta {
  return {
    title: page.title,
    description: page.description,
    canonicalPath,
    image: { url: siteImagePath(page.image), alt: SITE_ALT, width: OG_IMAGE_WIDTH, height: OG_IMAGE_HEIGHT, type: 'image/png' },
    index: page.index,
    themeColor: SITE_THEME_COLOR,
    icon: null,
    jsonLd: null,
  };
}

/** Generic tags for an unknown / private / disabled tournament: nothing about it leaks. */
function genericMeta(canonicalPath: string): PageMeta {
  return siteMeta({ title: SITE_NAME, description: GENERIC_DESCRIPTION, image: 'default', index: false }, canonicalPath);
}

const NOT_FOUND: SitePage = { title: `Page not found · ${SITE_NAME}`, description: GENERIC_DESCRIPTION, image: 'default', index: false };

/**
 * Meta for `pathname` (the query is never part of the canonical URL, so `?slide=` / `?t=` deep links
 * share their page's canonical). `tournament` is the row for a /t/<slug> route, or null when there is
 * no such tournament (or it was not loaded yet).
 */
export function resolveMeta(pathname: string, tournament: SeoTournament | null = null): PageMeta {
  const canonicalPath = normalizePath(pathname);
  const route = parseRoute(pathname);
  if (route.kind === 'other') return siteMeta(NOT_FOUND, canonicalPath);
  if (route.kind === 'site') return siteMeta(SITE[route.page] ?? NOT_FOUND, canonicalPath);

  const t = tournament;
  if (!t || !t.visible || t.slug !== route.slug) return genericMeta(canonicalPath);

  const name = clip(t.name, 70) || SITE_NAME;
  const facts = factsLine(t);
  const about = t.description?.trim() ? clip(t.description, DESCRIPTION_MAX) : '';
  const indexable = t.indexable ?? true;
  let section: string | null = null;
  let description = '';
  let kind: TournamentImageKind = 'tournament';
  let alt = `${name} on ${SITE_NAME}`;
  let index = indexable;
  let titleOverride: string | null = null;
  let canonical = canonicalPath;
  const features = featuresOf(t);
  const words = wordsOf(t);

  switch (route.section) {
    case '':
      titleOverride = `${name} · ${SITE_NAME}`;
      description = [facts, about].filter(Boolean).join('. ');
      break;
    case 'fixtures':
      section = 'Fixtures';
      description = `Fixtures and results for ${name}.`;
      break;
    case 'standings':
      section = 'Standings';
      description = features.auction ? `Live standings and league table for ${name}.` : `Live standings for ${name}.`;
      break;
    case 'draws':
      section = 'Draws';
      description = features.categories
        ? `The draw of every category at ${name}: the brackets, the byes and every result, round by round.`
        : `The group and knockout draws of ${name}.`;
      break;
    case 'teams': {
      // Football: teams with their auctioned squads; badminton: entries (a player or a pair) by category.
      const count = typeof t.teamCount === 'number' && t.teamCount > 0 ? ` ${t.teamCount}` : '';
      section = route.rest.length ? words.team : words.teams;
      if (features.auction) {
        description = route.rest.length ? `Squad and results of a team at ${name}.` : `The${count} teams and their squads at ${name}.`;
      } else {
        const entry = words.team.toLowerCase();
        description = route.rest.length
          ? `Players and results of an ${entry} at ${name}.`
          : `The${count} ${words.teams.toLowerCase()} at ${name}${features.categories ? ', category by category' : ''}.`;
      }
      break;
    }
    case 'matches':
      section = 'Match';
      description = features.clock ? `Live score and events of a match at ${name}.` : `Live score of a match at ${name}, rally by rally.`;
      break;
    case 'stats':
      section = 'Stats';
      description = features.cards
        ? `Top scorers, assists and cards at ${name}, updated live.`
        : `Player stats at ${name}: matches played and won, games and points, updated live.`;
      break;
    case 'players':
      if (!route.rest.length) {
        section = 'Page not found';
        description = facts || `${name} on ${SITE_NAME}.`;
        index = false;
        break;
      }
      section = 'Player';
      description = `A player's matches and stats at ${name}.`;
      break;
    case 'me':
      // A signed-in player's own page: personal, never indexed.
      section = 'Your player page';
      description = `Your matches and stats at ${name}.`;
      index = false;
      break;
    case 'referee':
      section = 'Referee';
      description = `Referee console for ${name}.`;
      index = false;
      break;
    case 'live':
    case 'auction':
      // The tournament dashboard (big screen): the auction, then the draws and the matches. The old
      // /auction URL redirects there and shares its canonical.
      section = 'Live dashboard';
      if (route.section === 'auction') canonical = `/t/${route.slug}/live`;
      if (!features.auction) {
        // No player auction (badminton): the tournament card; a scoreboard per court, the draws.
        description = `Follow ${name} live on the big screen: the score on every ${words.venue.toLowerCase()}, the draws${
          features.categories ? ' of every category' : ''
        } and every result.`;
        alt = `${name} tournament dashboard`;
        break;
      }
      kind = 'auction';
      if (auctionLive(t)) {
        description = `The ${name} player auction is live now: follow every bid and signing on the tournament dashboard.`;
        alt = `${name} live auction`;
      } else if (auctionFinished(t)) {
        const sold = typeof t.soldCount === 'number' && t.soldCount > 0 ? ` ${t.soldCount} players signed in the auction.` : '';
        description = `Follow ${name} live on the big screen: the draws, the group tables, the knockout rounds and every result.${sold}`;
        alt = `${name} tournament dashboard`;
      } else {
        description = `Follow ${name} live: the player auction, the draws and the matches, as they happen.`;
        alt = `${name} tournament dashboard`;
      }
      break;
    case 'fund':
      kind = 'fund';
      section = 'Fund';
      titleOverride = t.fundSummary ? `${clip(t.fundSummary.replace(/ from .*$/, '').replace(/\.$/, ''), 60)} · ${name}` : null;
      description = t.fundSummary
        ? `${t.fundSummary} Chip in to ${name}: every payment is checked against the organiser's bank before it counts.`
        : `Support ${name}: the goal, the total raised so far and every verified contribution.`;
      alt = `${name} fund: ${t.fundSummary ?? 'raised so far'}`;
      break;
    case 'wrapped':
      kind = 'wrapped';
      section = 'Auction Wrapped';
      description = wrappedSummary(t) ?? `The story of the ${name} auction: the top signings, the biggest spenders and every team's haul.`;
      alt = `${name} Auction Wrapped`;
      break;
    case 'replay':
      kind = 'replay';
      section = 'Auction replay';
      description = `Watch the ${name} auction again, sale by sale, on the big-screen stage.`;
      alt = `${name} auction replay`;
      break;
    case 'admin': {
      const sub = route.rest[0] ?? '';
      section = ADMIN_SECTIONS[sub] ?? 'Admin';
      if (section !== 'Admin') section = `${section} · Admin`;
      description = `Organiser tools for ${name}.`;
      index = false;
      break;
    }
    case 'captain': {
      const sub = route.rest[0] ?? '';
      section = CAPTAIN_SECTIONS[sub] ?? 'Captain';
      description = `Captain's area for ${name}.`;
      index = false;
      break;
    }
    default:
      section = 'Page not found';
      description = facts || `${name} on ${SITE_NAME}.`;
      index = false;
  }

  const title = clip(titleOverride ?? `${section} · ${name}`, TITLE_MAX);
  description = clip(description || `${name} on ${SITE_NAME}.`, DESCRIPTION_MAX);
  const image: PageImage = { url: tournamentImagePath(t, kind), alt, width: OG_IMAGE_WIDTH, height: OG_IMAGE_HEIGHT, type: ogImageType(t, kind) };
  const publicPage = index && route.section !== 'admin' && route.section !== 'captain';

  return {
    title,
    description,
    canonicalPath: canonical,
    image,
    index,
    themeColor: (t.theme && THEME_COLORS[t.theme]) || SITE_THEME_COLOR,
    icon: t.logoUrl?.trim() || null,
    jsonLd: publicPage ? sportsEvent(t, canonical, image.url) : null,
  };
}

/** schema.org SportsEvent of a public tournament (URLs still relative; renderHeadTags absolutises). */
function sportsEvent(t: SeoTournament, canonicalPath: string, imageUrl: string): Record<string, unknown> {
  const time = (v: string | null | undefined) => (/^\d{2}:\d{2}(:\d{2})?$/.test(v ?? '') ? (v as string).slice(0, 5) : null);
  const date = /^\d{4}-\d{2}-\d{2}$/.test(t.date ?? '') ? (t.date as string) : null;
  const start = date ? (time(t.startTime) ? `${date}T${time(t.startTime)}` : date) : null;
  const end = date && time(t.endTime) ? `${date}T${time(t.endTime)}` : null;
  const ld: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': 'SportsEvent',
    name: t.name,
    sport: wordsOf(t).name,
    url: canonicalPath,
    image: [imageUrl],
    organizer: { '@type': 'Organization', name: SITE_NAME, url: '/' },
    eventAttendanceMode: 'https://schema.org/OfflineEventAttendanceMode',
    eventStatus: 'https://schema.org/EventScheduled',
  };
  if (t.description?.trim()) ld.description = clip(t.description, DESCRIPTION_MAX);
  if (start) ld.startDate = start;
  if (end) ld.endDate = end;
  if (t.venueName?.trim() || t.venueAddress?.trim()) {
    ld.location = {
      '@type': 'Place',
      name: t.venueName?.trim() || t.venueAddress?.trim(),
      ...(t.venueAddress?.trim() ? { address: t.venueAddress.trim() } : {}),
    };
  }
  return ld;
}

/** &, <, >, " and ' escaped: safe in element text and in double- or single-quoted attributes. */
export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);
}

/** JSON for a <script type="application/ld+json"> body: no `</script>`, `<!--` or line separators survive. */
export function jsonForScript(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

/** A path or URL made absolute against `origin` (only http(s) URLs are kept as they are). */
export function absoluteUrl(pathOrUrl: string, origin: string): string {
  if (/^https?:\/\//i.test(pathOrUrl)) return pathOrUrl;
  const base = origin.replace(/\/+$/, '');
  return base + (pathOrUrl.startsWith('/') ? pathOrUrl : `/${pathOrUrl}`);
}

function absolutizeLd(value: unknown, origin: string, key = ''): unknown {
  if (typeof value === 'string') return key === 'url' || key === 'image' ? absoluteUrl(value, origin) : value;
  if (Array.isArray(value)) return value.map(v => absolutizeLd(v, origin, key));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, k.startsWith('@') ? v : absolutizeLd(v, origin, k)]));
  }
  return value;
}

export const ROBOTS_INDEX = 'index, follow, max-image-preview:large';
export const ROBOTS_NOINDEX = 'noindex, nofollow';

/**
 * The tags the Worker injects into <head> (after <title>): description, theme-color, canonical,
 * robots, og:*, twitter:*, the favicon when replaced, and JSON-LD. Every value is escaped.
 */
export function renderHeadTags(meta: PageMeta, origin: string): string {
  const e = escapeHtml;
  const url = absoluteUrl(meta.canonicalPath, origin);
  const image = absoluteUrl(meta.image.url, origin);
  const m = (attr: 'name' | 'property', key: string, content: string) => `<meta ${attr}="${key}" content="${e(content)}" />`;
  const tags = [
    m('name', 'description', meta.description),
    m('name', 'theme-color', meta.themeColor),
    m('name', 'robots', meta.index ? ROBOTS_INDEX : ROBOTS_NOINDEX),
    `<link rel="canonical" href="${e(url)}" />`,
    m('property', 'og:site_name', SITE_NAME),
    m('property', 'og:type', 'website'),
    m('property', 'og:locale', 'en_GB'),
    m('property', 'og:title', meta.title),
    m('property', 'og:description', meta.description),
    m('property', 'og:url', url),
    m('property', 'og:image', image),
    ...(image.startsWith('https://') ? [m('property', 'og:image:secure_url', image)] : []),
    m('property', 'og:image:type', meta.image.type),
    m('property', 'og:image:width', String(meta.image.width)),
    m('property', 'og:image:height', String(meta.image.height)),
    m('property', 'og:image:alt', meta.image.alt),
    m('name', 'twitter:card', 'summary_large_image'),
    m('name', 'twitter:title', meta.title),
    m('name', 'twitter:description', meta.description),
    m('name', 'twitter:image', image),
    m('name', 'twitter:image:alt', meta.image.alt),
  ];
  if (meta.icon) tags.push(`<link rel="icon" href="${e(absoluteUrl(meta.icon, origin))}" />`);
  if (meta.jsonLd) tags.push(`<script type="application/ld+json">${jsonForScript(absolutizeLd(meta.jsonLd, origin))}</script>`);
  return tags.join('\n    ');
}
