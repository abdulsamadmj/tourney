/**
 * Commentary language (docs/design/MALAYALAM_COMMENTARY.md section 5): English (the Kokoro /
 * browser auctioneer, default) or Malayalam (pre-rendered clips, library/clipLibrary.ts). Kept in
 * its own localStorage key (`tinker_commentary`) so the narrator prefs stay exactly as they were.
 * `?commentary=ml|en` forces it for the page load. Pure helpers (unit-tested).
 */
import type { CommentaryLang } from '@/lib/commentary/types';

export const COMMENTARY_STORAGE_KEY = 'tinker_commentary';
export const COMMENTARY_URL_PARAM = 'commentary';

export interface CommentaryPref {
  lang: CommentaryLang;
}

export const DEFAULT_COMMENTARY_PREF: CommentaryPref = { lang: 'en' };

const asLang = (v: unknown): CommentaryLang | null => {
  const s = typeof v === 'string' ? v.trim().toLowerCase() : '';
  if (s === 'ml' || s === 'malayalam') return 'ml';
  if (s === 'en' || s === 'english') return 'en';
  return null;
};

/**
 * The stored pref, else `fallback` (default English; the offline demo passes Malayalam when its
 * clip bundle is present, see ./demo.ts).
 */
export function parseCommentaryPref(raw: string | null | undefined, fallback: CommentaryPref = DEFAULT_COMMENTARY_PREF): CommentaryPref {
  if (!raw) return { ...fallback };
  try {
    const v = JSON.parse(raw) as { lang?: unknown } | null;
    return { lang: asLang(v?.lang) ?? fallback.lang };
  } catch {
    return { ...fallback };
  }
}

export function serializeCommentaryPref(p: CommentaryPref): string {
  return JSON.stringify({ lang: p.lang });
}

/** `?commentary=ml|en` (also `malayalam` / `english`); null when absent or unknown. */
export function commentaryUrlOverride(search: string | null | undefined): CommentaryLang | null {
  if (!search) return null;
  try {
    return asLang(new URLSearchParams(search).get(COMMENTARY_URL_PARAM));
  } catch {
    return null;
  }
}
