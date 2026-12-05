/**
 * Client side of the page metadata (docs/design/LINK_PREVIEWS.md): the Worker renders the tags into
 * the first HTML response; on client-side navigation these hooks keep document.title, the
 * description, canonical, robots, theme-color, favicon and the og / twitter text in step, with the
 * same resolver (src/lib/seo/meta.ts).
 */
import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { DEFAULT_ICON, absoluteUrl, resolveMeta, ROBOTS_INDEX, ROBOTS_NOINDEX, type PageMeta, type SeoTournament } from './meta';

export interface DocumentMeta {
  title: string;
  description?: string;
  /** Canonical path; defaults to the current location's path. */
  canonicalPath?: string;
  index?: boolean;
  themeColor?: string;
  /** Favicon URL, or null for the site icon. Undefined leaves it alone. */
  icon?: string | null;
}

function setMeta(attr: 'name' | 'property', key: string, content: string): void {
  let el = document.head.querySelector<HTMLMetaElement>(`meta[${attr}="${key}"]`);
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(attr, key);
    document.head.appendChild(el);
  }
  if (el.content !== content) el.content = content;
}

function setLink(rel: string, href: string, type?: string | null): void {
  let el = document.head.querySelector<HTMLLinkElement>(`link[rel="${rel}"]`);
  if (!el) {
    el = document.createElement('link');
    el.rel = rel;
    document.head.appendChild(el);
  }
  if (el.getAttribute('href') !== href) el.setAttribute('href', href);
  if (type === null) el.removeAttribute('type');
  else if (type) el.type = type;
}

/** Writes `meta` into document.head (DOM only; no-op without a document). */
export function applyDocumentMeta(meta: DocumentMeta): void {
  if (typeof document === 'undefined') return;
  if (document.title !== meta.title) document.title = meta.title;
  setMeta('property', 'og:title', meta.title);
  setMeta('name', 'twitter:title', meta.title);
  if (meta.description !== undefined) {
    setMeta('name', 'description', meta.description);
    setMeta('property', 'og:description', meta.description);
    setMeta('name', 'twitter:description', meta.description);
  }
  const origin = window.location.origin;
  const url = absoluteUrl(meta.canonicalPath ?? window.location.pathname, origin);
  setLink('canonical', url);
  setMeta('property', 'og:url', url);
  if (meta.index !== undefined) setMeta('name', 'robots', meta.index ? ROBOTS_INDEX : ROBOTS_NOINDEX);
  if (meta.themeColor) setMeta('name', 'theme-color', meta.themeColor);
  if (meta.icon !== undefined) setIcons(meta.icon ? absoluteUrl(meta.icon, origin) : null);
}

/**
 * Points every favicon link at the tournament logo, or back at index.html's icons. The first
 * change remembers each link's own href / type / sizes (data-seo-*); a link the server already
 * replaced with a logo has none and goes back to DEFAULT_ICON.
 */
function setIcons(logo: string | null): void {
  const links = [...document.head.querySelectorAll<HTMLLinkElement>('link[rel="icon"]')];
  if (!links.length) {
    if (logo) setLink('icon', logo, null);
    return;
  }
  for (const el of links) {
    if (logo) {
      if (el.dataset.seoHref === undefined) {
        el.dataset.seoHref = el.getAttribute('href') ?? '';
        el.dataset.seoType = el.getAttribute('type') ?? '';
        el.dataset.seoSizes = el.getAttribute('sizes') ?? '';
      }
      if (el.getAttribute('href') !== logo) el.setAttribute('href', logo);
      el.removeAttribute('type');
      el.removeAttribute('sizes');
    } else {
      const href = el.dataset.seoHref;
      if (href === undefined && !el.hasAttribute('type') && el.getAttribute('href') !== DEFAULT_ICON) {
        // the server's logo icon: back to the site icon
        el.setAttribute('href', DEFAULT_ICON);
        el.type = 'image/svg+xml';
      } else if (href !== undefined) {
        el.setAttribute('href', href);
        if (el.dataset.seoType) el.setAttribute('type', el.dataset.seoType);
        if (el.dataset.seoSizes) el.setAttribute('sizes', el.dataset.seoSizes);
      }
    }
  }
}

/**
 * Keeps document.title and the description (plus the other given fields) in step while the
 * calling component is mounted. Pass null to leave the document alone (e.g. still loading).
 */
export function useDocumentMeta(meta: DocumentMeta | null): void {
  const key = meta ? JSON.stringify(meta) : null;
  useEffect(() => {
    if (meta) applyDocumentMeta(meta);
    // `key` captures every field of `meta`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
}

function toDocumentMeta(m: PageMeta): DocumentMeta {
  return {
    title: m.title,
    description: m.description,
    canonicalPath: m.canonicalPath,
    index: m.index,
    themeColor: m.themeColor,
    icon: m.icon,
  };
}

/**
 * The resolver's meta for the current route. `tournament`: the loaded tournament on /t/<slug>
 * routes; `undefined` while it loads (the document is left as it is, so the server-rendered title
 * stays), null when it does not exist or is not visible.
 */
export function useRouteMeta(tournament?: SeoTournament | null): void {
  const { pathname } = useLocation();
  const skip = tournament === undefined && pathname.startsWith('/t/');
  useDocumentMeta(skip ? null : toDocumentMeta(resolveMeta(pathname, tournament ?? null)));
}
