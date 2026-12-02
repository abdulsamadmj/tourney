import { useEffect, useState } from 'react';
import { useTheme } from '@/theme/ThemeProvider';
import { relativeLuminance } from '../live';

export interface ThemeInk {
  /** Resolved `--bg` of the active theme (hex when the theme uses hex). */
  bg: string;
  /** The darker of `--bg` / `--ink`: the theme's "dark ink" for text on light team fills. */
  darkInk: string;
}

function read(): ThemeInk {
  if (typeof window === 'undefined') return { bg: '#000000', darkInk: '#0A0A0A' };
  const cs = getComputedStyle(document.documentElement);
  const bg = cs.getPropertyValue('--bg').trim() || '#000000';
  const ink = cs.getPropertyValue('--ink').trim() || '#FFFFFF';
  const darkInk = relativeLuminance(bg) <= relativeLuminance(ink) ? bg : ink;
  return { bg, darkInk: /^#/.test(darkInk) ? darkInk : '#0A0A0A' };
}

/**
 * Reads the active theme's `--bg` / `--ink` so team colours can be placed with
 * `teamFill(team, bg)` and `readableInk(hex, darkInk)` (spec 0.2). Re-reads on theme change
 * (and once more a frame later, since theme stylesheets can land after the attribute flips).
 */
export function useThemeInk(): ThemeInk {
  const { themeId } = useTheme();
  const [ink, setInk] = useState<ThemeInk>(read);
  useEffect(() => {
    setInk(read());
    const raf = requestAnimationFrame(() => setInk(read()));
    const t = window.setTimeout(() => setInk(read()), 400);
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(t);
    };
  }, [themeId]);
  return ink;
}
