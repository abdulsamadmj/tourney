import React, { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useState } from 'react';
import {
  allExperiences,
  defaultExperience,
  getExperience,
  visibleExperiences,
} from '@/features/auction/experiences/registry';
import type { AuctionExperience } from '@/features/auction/experiences/types';

export const THEME_STORAGE_KEY = 'tinker_theme';
export const THEME_URL_PARAM = 'theme';

interface ThemeContextValue {
  /** Active theme id (also `document.documentElement.dataset.theme`). */
  themeId: string;
  /** Active experience (theme + stage + overlays). */
  experience: AuctionExperience;
  /** Experiences offered in the switcher. */
  experiences: AuctionExperience[];
  /** Every registered experience, hidden ones included. */
  allExperiences: AuctionExperience[];
  /** Switch theme (persisted). Unknown ids are ignored. */
  setTheme: (id: string) => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

function readStored(): string | null {
  try {
    return window.localStorage.getItem(THEME_STORAGE_KEY);
  } catch {
    return null;
  }
}

function writeStored(id: string) {
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, id);
  } catch {
    // storage unavailable (private mode etc.)
  }
}

/** ?theme=<id> (persisted) → localStorage → registry default. */
function resolveInitialTheme(): string {
  if (typeof window !== 'undefined') {
    try {
      const fromUrl = new URLSearchParams(window.location.search).get(THEME_URL_PARAM);
      if (fromUrl && getExperience(fromUrl)) {
        writeStored(fromUrl);
        return fromUrl;
      }
    } catch {
      // ignore
    }
    const stored = readStored();
    if (stored && getExperience(stored)) return stored;
  }
  return defaultExperience.meta.id;
}

function applyToDocument(exp: AuctionExperience) {
  const root = document.documentElement;
  root.dataset.theme = exp.meta.id;
  root.style.colorScheme = exp.meta.colorScheme;
}

export const ThemeProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [themeId, setThemeId] = useState<string>(resolveInitialTheme);
  const experience = getExperience(themeId) ?? defaultExperience;

  useLayoutEffect(() => {
    applyToDocument(experience);
  }, [experience]);

  // Theme fonts (meta.fonts) as <link rel="stylesheet">, swapped with the theme
  useEffect(() => {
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

  // Keep tabs in sync when the theme is changed elsewhere
  useEffect(() => {
    // A tab opened with ?theme=<id> stays pinned to that theme (lets several themes run side by side)
    let pinned = false;
    try {
      pinned = Boolean(new URLSearchParams(window.location.search).get(THEME_URL_PARAM));
    } catch {
      // ignore
    }
    const onStorage = (e: StorageEvent) => {
      if (pinned) return;
      if (e.key === THEME_STORAGE_KEY && e.newValue && getExperience(e.newValue)) setThemeId(e.newValue);
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const setTheme = useCallback((id: string) => {
    if (!getExperience(id)) return;
    writeStored(id);
    setThemeId(id);
  }, []);

  const value = useMemo<ThemeContextValue>(
    () => ({ themeId: experience.meta.id, experience, experiences: visibleExperiences, allExperiences, setTheme }),
    [experience, setTheme]
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
};

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('useTheme must be used inside <ThemeProvider>');
  return ctx;
}
