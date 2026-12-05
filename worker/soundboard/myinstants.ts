/**
 * myinstants.com helpers for the soundboard (worker/routes/soundboard.ts): page URLs, the result
 * list parser and the import URL check. Pure functions, unit tested on a saved page
 * (worker/__tests__/soundboard.test.ts, fixture worker/__tests__/fixtures/).
 *
 * A result page (search or trending, about 36 instants, about 94 KB) lists each sound as
 *   <button ... onclick="play('/media/sounds/faaah.mp3', 'loader-502601', 'faaah-63455')" ...>
 *   ...<a href="/en/instant/faaah-63455/" class="instant-link link-secondary">FAAAH</a>
 * There are no pagination links: the site scrolls by fetching `?page=n` until it answers 404, so
 * `hasMore` is "this page was full".
 */
import type { SoundSearchHit } from '../../src/lib/soundboard/types';
import type { SoundExt } from '../../src/lib/tournament/soundboard';

/** The real site. Sounds are previewed and imported from here only. */
export const MYINSTANTS_ORIGIN = 'https://www.myinstants.com';
export const MYINSTANTS_SOUNDS_PREFIX = `${MYINSTANTS_ORIGIN}/media/sounds/`;
/** Results on a full page (the site serves 36). */
export const MYINSTANTS_PAGE_SIZE = 36;
export const SEARCH_MAX_PAGE = 50;
export const SEARCH_QUERY_MAX = 80;
/** Plain identification; never carries user data. */
export const USER_AGENT = 'TourneySoundboard/1.0';

/**
 * Upstream page for a search (`q` already normalised; empty = the trending list, region "in").
 * The trending list's first page lives at /en/index/in/ (/en/trending/in/ redirects there), later
 * pages at /en/trending/in/?page=n.
 */
export function searchPageUrl(base: string, q: string, page: number): string {
  if (!q) return page <= 1 ? `${base}/en/index/in/` : `${base}/en/trending/in/?page=${page}`;
  const params = new URLSearchParams({ name: q });
  if (page > 1) params.set('page', String(page));
  return `${base}/en/search/?${params}`;
}

/** Trimmed, single-spaced, lower-cased, at most SEARCH_QUERY_MAX characters (one cache entry per query). */
export function normaliseQuery(raw: string | null): string {
  return (raw ?? '').replace(/\s+/g, ' ').trim().toLowerCase().slice(0, SEARCH_QUERY_MAX).trim();
}

const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };

/** Decodes the HTML entities a title may carry (&amp; &#39; &#x27; ...). */
export function unescapeHtml(s: string): string {
  if (!s.includes('&')) return s;
  return s.replace(/&(#x[0-9a-fA-F]{1,6}|#[0-9]{1,7}|[a-zA-Z]{2,8}|#39);/g, (whole, ent: string) => {
    if (ent[0] === '#') {
      const code = ent[1] === 'x' || ent[1] === 'X' ? parseInt(ent.slice(2), 16) : parseInt(ent.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    }
    return NAMED[ent] ?? whole;
  });
}

// play('<path>', 'loader-<n>', '<slug>') then, within the same instant block, the title link.
const INSTANT_RE =
  /play\('(\/media\/sounds\/[^'"<>\s]{1,200}\.(?:mp3|ogg|wav))',\s*'[^']{0,40}',\s*'([^'"<>\s]{1,120})'\)[\s\S]{0,800}?class="instant-link[^"]*">([^<]{0,200})<\/a>/g;

/**
 * Parses a myinstants result page: up to one hit per play button, with absolute sound urls on
 * MYINSTANTS_ORIGIN (never the base the page came from), titles unescaped, duplicates dropped.
 * Only scans the result list (#instants_container), so recommendations elsewhere are ignored.
 */
export function parseResultsPage(html: string): SoundSearchHit[] {
  const start = html.indexOf('id="instants_container"');
  if (start < 0) return [];
  const endAt = html.indexOf('id="loading"', start);
  const list = html.slice(start, endAt > start ? endAt : undefined);
  const hits: SoundSearchHit[] = [];
  const seen = new Set<string>();
  INSTANT_RE.lastIndex = 0;
  for (let m = INSTANT_RE.exec(list); m; m = INSTANT_RE.exec(list)) {
    const url = MYINSTANTS_ORIGIN + m[1];
    if (seen.has(url)) continue;
    seen.add(url);
    const slug = m[2];
    const title = unescapeHtml(m[3]).replace(/\s+/g, ' ').trim() || slug;
    hits.push({ title, url, slug });
  }
  return hits;
}

const IMPORT_FILE_RE = /^[A-Za-z0-9._%-]{1,200}\.(?:mp3|ogg|wav)$/i;

/**
 * The file name of an importable sound url: exactly https://www.myinstants.com/media/sounds/<file>
 * (no other host, port, credentials, query or fragment; <file> one path segment of a mp3/ogg/wav).
 * Null otherwise.
 */
export function importFileOf(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length > 400) return null;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.origin !== MYINSTANTS_ORIGIN || u.username || u.password || u.search || u.hash) return null;
  if (!u.pathname.startsWith('/media/sounds/')) return null;
  const file = u.pathname.slice('/media/sounds/'.length);
  if (!IMPORT_FILE_RE.test(file) || file.includes('..')) return null;
  return file;
}

const ascii = (b: Uint8Array, at: number, s: string) => {
  if (b.length < at + s.length) return false;
  for (let i = 0; i < s.length; i++) if (b[at + i] !== s.charCodeAt(i)) return false;
  return true;
};

/** Audio type from the first bytes: MP3 (ID3 tag or MPEG audio frame sync), Ogg, or RIFF WAVE. */
export function sniffSound(head: Uint8Array): SoundExt | null {
  if (ascii(head, 0, 'ID3')) return 'mp3';
  if (head.length >= 2 && head[0] === 0xff && (head[1] & 0xe0) === 0xe0 && (head[1] & 0x06) !== 0 && (head[1] & 0x18) !== 0x08) return 'mp3';
  if (ascii(head, 0, 'OggS')) return 'ogg';
  if (ascii(head, 0, 'RIFF') && ascii(head, 8, 'WAVE')) return 'wav';
  return null;
}

export const SOUND_CONTENT_TYPES: Record<SoundExt, string> = { mp3: 'audio/mpeg', ogg: 'audio/ogg', wav: 'audio/wav' };
