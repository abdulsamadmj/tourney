import React, { createContext, useContext, useEffect, useLayoutEffect, useMemo, useState } from 'react';
import {
  PREFERRED_DEFAULT_ID,
  allExperiences,
  defaultExperience,
  getExperience,
  loadExperiences,
  visibleExperiences,
} from '@/features/auction/experiences/registry';
import type { AuctionExperience } from '@/features/auction/experiences/types';
import { previewThemeFromSearch, resolveThemeId } from './resolveTheme';

export { THEME_URL_PARAM } from './resolveTheme';

interface ThemeContextValue {
  /** Active theme id (also `document.documentElement.dataset.theme`). */
  themeId: string;
  /** Active experience (theme + stage + overlays). */
  experience: AuctionExperience;
  /** Experiences offered in the switcher. */
  experiences: AuctionExperience[];
  /** Every registered experience, hidden ones included. */
  allExperiences: AuctionExperience[];
  /** This tab was opened with `?theme=<id>`: a tab-only preview that wins over the tournament's theme. */
  previewing: boolean;
  /** Set by TournamentProvider (useTournamentThemeSync): the current tournament's stored theme, or null. */
  setTournamentTheme: (id: string | null) => void;
  /** Ignore the `?theme=` preview while set (useBlockThemePreview: Auction Wrapped for non-admins). */
  setPreviewBlocked: (blocked: boolean) => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

function readPreview(): string | null {
  if (typeof window === 'undefined') return null;
  const id = previewThemeFromSearch(window.location.search);
  return id && getExperience(id) ? id : null;
}

function applyToDocument(exp: AuctionExperience) {
  const root = document.documentElement;
  root.dataset.theme = exp.meta.id;
  root.style.colorScheme = exp.meta.colorScheme;
}

const isKnown = (id: string) => Boolean(getExperience(id));

/**
 * Applies the page's theme (see resolveTheme.ts): a `?theme=` tab preview, else the current
 * tournament's theme (stored on the server, chosen by its admins), else the registry default.
 * Nothing is read from or written to device storage.
 */
export const ThemeProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  // Read once: a tab opened with ?theme=<id> stays on it (lets several themes run side by side).
  const [preview] = useState<string | null>(readPreview);
  const [tournamentTheme, setTournamentTheme] = useState<string | null>(null);
  const [previewBlocked, setPreviewBlocked] = useState(false);
  const activePreview = previewBlocked ? null : preview;
  // Dev only: a hot update can re-evaluate the registry, whose lists stay empty until
  // loadExperiences() runs again. Load them, render nothing meanwhile, then re-render.
  const fallback = defaultExperience as AuctionExperience | undefined;
  const [, setReloaded] = useState(0);
  const themeId = resolveThemeId({ preview: activePreview, tournament: tournamentTheme }, isKnown, fallback?.meta.id ?? PREFERRED_DEFAULT_ID);
  const experience: AuctionExperience | undefined = getExperience(themeId) ?? fallback;
  useEffect(() => {
    if (!experience) void loadExperiences().then(() => setReloaded(n => n + 1));
  }, [experience]);

  useLayoutEffect(() => {
    if (experience) applyToDocument(experience);
  }, [experience]);

  // Theme fonts (meta.fonts) as <link rel="stylesheet">, swapped with the theme
  useEffect(() => {
    if (!experience) return;
    const urls = experience.meta.fonts ?? [];
    const links = urls.map(href => {
      const existing = document.head.querySelector<HTMLLinkElement>(`link[data-theme-font][href="${CSS.escape(href)}"]`);
      if (existing) return null;
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = href;
      link.dataset.themeFont = experience.meta.id;
      document.head.appendChild(link);
      return link;
    });
    return () => links.forEach(l => l?.remove());
  }, [experience]);

  const value = useMemo<ThemeContextValue | null>(
    () =>
      experience
        ? {
            themeId: experience.meta.id,
            experience,
            experiences: visibleExperiences,
            allExperiences,
            previewing: activePreview !== null,
            setTournamentTheme,
            setPreviewBlocked,
          }
        : null,
    [experience, activePreview]
  );

  if (!value) return null;
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
};

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('useTheme must be used inside <ThemeProvider>');
  return ctx;
}

/**
 * Renders the current tournament's theme while the calling component is mounted (TournamentProvider
 * calls it with the stored theme of the loaded tournament, null while loading). Back to the
 * default on unmount, i.e. when leaving the tournament.
 */
export function useTournamentThemeSync(themeId: string | null): void {
  const { setTournamentTheme } = useTheme();
  useLayoutEffect(() => {
    setTournamentTheme(themeId);
  }, [themeId, setTournamentTheme]);
  useLayoutEffect(() => () => setTournamentTheme(null), [setTournamentTheme]);
}

/**
 * While the calling component is mounted (and `block` is true), the tab's `?theme=` preview is
 * ignored and the tournament's own theme renders. Auction Wrapped uses it so that only the
 * tournament's admins can preview the story in another theme; everyone else always gets the
 * theme the admins chose, whatever the shared link says.
 */
export function useBlockThemePreview(block: boolean): void {
  const { setPreviewBlocked } = useTheme();
  useLayoutEffect(() => {
    setPreviewBlocked(block);
  }, [block, setPreviewBlocked]);
  useLayoutEffect(() => () => setPreviewBlocked(false), [setPreviewBlocked]);
}
