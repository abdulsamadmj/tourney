/**
 * The design tokens of each tournament theme that the link preview card uses (src/features/og/og.css
 * reads only these custom properties), and the theme's web font stylesheets, for the server-drawn
 * card (src/lib/og/cardHtml.ts). The Worker cannot import the themes' CSS or their React modules, so
 * the values are copied here; src/__tests__/ogServer.test.ts keeps them in step with
 * src/features/auction/experiences/<id>/theme.css (the first [data-theme] block) and the fonts of
 * each experience's meta.
 */
import type { TournamentThemeId } from '../tournament/theme';

export const OG_TOKEN_NAMES = [
  '--bg',
  '--surface',
  '--surface-2',
  '--ink',
  '--muted',
  '--line',
  '--accent',
  '--accent-ink',
  '--accent-2',
  '--font-display',
  '--font-body',
  '--font-mono',
  '--radius',
  '--radius-sm',
] as const;
export type OgTokenName = (typeof OG_TOKEN_NAMES)[number];

export interface OgThemeStyle {
  tokens: Record<OgTokenName, string>;
  /** Google Fonts stylesheets (meta.fonts of the experience). */
  fonts: string[];
}

/** The default theme (src/features/auction/experiences/registry.ts PREFERRED_DEFAULT_ID). */
export const OG_DEFAULT_THEME: TournamentThemeId = 'deadline-day';

export const OG_THEME_STYLES: Record<TournamentThemeId, OgThemeStyle> = {
  'deadline-day': {
    tokens: {
      '--bg': '#0A0E1F',
      '--surface': '#121833',
      '--surface-2': '#1B2347',
      '--ink': '#F4F6FF',
      '--muted': '#8A93B8',
      '--line': '#283158',
      '--accent': '#E9F425',
      '--accent-ink': '#0A0E1F',
      '--accent-2': '#FF4B1F',
      '--font-display': "'Sofia Sans Extra Condensed', 'Arial Narrow', ui-sans-serif, system-ui, sans-serif",
      '--font-body': "'Sofia Sans', ui-sans-serif, system-ui, -apple-system, sans-serif",
      '--font-mono': "'Azeret Mono', ui-monospace, SFMono-Regular, Menlo, monospace",
      '--radius': '0px',
      '--radius-sm': '0px',
    },
    fonts: [
      'https://fonts.googleapis.com/css2?family=Sofia+Sans+Extra+Condensed:ital,wght@0,700;0,800;0,900;1,700;1,800;1,900&family=Sofia+Sans:wght@400;500;700&family=Azeret+Mono:wght@500;700&display=swap',
    ],
  },
  'matchday-press': {
    tokens: {
      '--bg': '#F1EBDD',
      '--surface': '#F8F3E8',
      '--surface-2': '#E6DECB',
      '--ink': '#16130F',
      '--muted': '#6F675A',
      '--line': '#16130F',
      '--accent': '#F14122',
      '--accent-ink': '#16130F',
      '--accent-2': '#096071',
      '--font-display': "'Archivo', 'Arial Black', ui-sans-serif, sans-serif",
      '--font-body': "'Archivo', ui-sans-serif, system-ui, sans-serif",
      '--font-mono': "'DM Mono', ui-monospace, SFMono-Regular, Menlo, monospace",
      '--radius': '0px',
      '--radius-sm': '0px',
    },
    fonts: [
      'https://fonts.googleapis.com/css2?family=Archivo:wdth,wght@62..125,100..900&family=DM+Mono:wght@400;500&family=Instrument+Serif:ital@0;1&display=swap',
    ],
  },
  'home-colours': {
    tokens: {
      '--bg': '#181716',
      '--surface': '#222220',
      '--surface-2': '#32312F',
      '--ink': '#FFFFFF',
      '--muted': '#A3A099',
      '--line': '#484642',
      '--accent': '#FFFFFF',
      '--accent-ink': '#181716',
      '--accent-2': '#FADF2E',
      '--font-display': "'Outfit', ui-sans-serif, system-ui, -apple-system, sans-serif",
      '--font-body': "'Outfit', ui-sans-serif, system-ui, -apple-system, sans-serif",
      '--font-mono': "'Geist Mono', ui-monospace, SFMono-Regular, Menlo, monospace",
      '--radius': '0px',
      '--radius-sm': '0px',
    },
    fonts: ['https://fonts.googleapis.com/css2?family=Outfit:wght@400;500;700;800;900&family=Geist+Mono:wght@500;700&display=swap'],
  },
  'kit-launch': {
    tokens: {
      '--bg': '#EFF4F5',
      '--surface': '#FFFFFF',
      '--surface-2': '#E1E8EA',
      '--ink': '#0D0E16',
      '--muted': '#5E5F6E',
      '--line': '#C7C8D1',
      '--accent': '#142BF5',
      '--accent-ink': '#FFFFFF',
      '--accent-2': '#F20D42',
      '--font-display': "'Bricolage Grotesque', 'Arial Narrow', ui-sans-serif, system-ui, sans-serif",
      '--font-body': "'Bricolage Grotesque', ui-sans-serif, system-ui, -apple-system, sans-serif",
      '--font-mono': "'Spline Sans Mono', ui-monospace, SFMono-Regular, Menlo, monospace",
      '--radius': '0px',
      '--radius-sm': '0px',
    },
    fonts: [
      'https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wdth,wght@12..96,75..100,400..800&family=Spline+Sans+Mono:wght@500;700&display=swap',
    ],
  },
  hammer: {
    tokens: {
      '--bg': '#0A100D',
      '--surface': '#131C17',
      '--surface-2': '#1C2921',
      '--ink': '#F5EFE2',
      '--muted': '#96A39B',
      '--line': '#2A3A31',
      '--accent': '#E8AB3B',
      '--accent-ink': '#14100A',
      '--accent-2': '#B22450',
      '--font-display': "'Barlow Condensed', 'Arial Narrow', ui-sans-serif, system-ui, sans-serif",
      '--font-body': "'Barlow', ui-sans-serif, system-ui, -apple-system, sans-serif",
      '--font-mono': "'IBM Plex Mono', ui-monospace, SFMono-Regular, Menlo, monospace",
      '--radius': '2px',
      '--radius-sm': '1px',
    },
    fonts: [
      'https://fonts.googleapis.com/css2?family=Barlow+Condensed:wght@700;800&family=Barlow:wght@400;500;700&family=Fraunces:ital,wght@1,600&family=IBM+Plex+Mono:wght@500;700&display=swap',
    ],
  },
  tinker: {
    tokens: {
      '--bg': '#FFFFFF',
      '--surface': '#FFFFFF',
      '--surface-2': '#FAFAFA',
      '--ink': '#000000',
      '--muted': '#757575',
      '--line': '#000000',
      '--accent': '#FFE816',
      '--accent-ink': '#000000',
      '--accent-2': '#F79CFF',
      '--font-display': "'Anton', 'Impact', 'Arial Narrow', ui-sans-serif, sans-serif",
      '--font-body': "'Instrument Sans', ui-sans-serif, system-ui, -apple-system, sans-serif",
      '--font-mono': "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace",
      '--radius': '1px',
      '--radius-sm': '1px',
    },
    fonts: [
      'https://fonts.googleapis.com/css2?family=Anton&family=Instrument+Sans:ital,wght@0,400;0,500;0,600;1,500&family=JetBrains+Mono:wght@500;700;800&display=swap',
    ],
  },
  'pit-wall': {
    tokens: {
      '--bg': '#111213',
      '--surface': '#1A1C1E',
      '--surface-2': '#26282C',
      '--ink': '#EEF2F6',
      '--muted': '#9098A2',
      '--line': '#383D42',
      '--accent': '#FF2D1A',
      '--accent-ink': '#FFFFFF',
      '--accent-2': '#FFC61A',
      '--font-display': "'Saira', 'Arial Narrow', ui-sans-serif, system-ui, sans-serif",
      '--font-body': "'Saira Semi Condensed', 'Saira', ui-sans-serif, system-ui, -apple-system, sans-serif",
      '--font-mono': "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace",
      '--radius': '4px',
      '--radius-sm': '2px',
    },
    fonts: [
      'https://fonts.googleapis.com/css2?family=Saira:wdth,wght@75..125,500..900&family=Saira+Semi+Condensed:wght@500;600;700&family=JetBrains+Mono:wght@500;700;800&display=swap',
    ],
  },
  solari: {
    tokens: {
      '--bg': '#0C0B09',
      '--surface': '#151310',
      '--surface-2': '#1C1A16',
      '--ink': '#F2EBDD',
      '--muted': '#8C8472',
      '--line': '#2B2822',
      '--accent': '#FFC20A',
      '--accent-ink': '#0C0B09',
      '--accent-2': '#F2EBDD',
      '--font-display': "'Barlow Condensed', 'Arial Narrow', ui-sans-serif, sans-serif",
      '--font-body': "'Barlow', ui-sans-serif, system-ui, sans-serif",
      '--font-mono': "'IBM Plex Mono', ui-monospace, SFMono-Regular, Menlo, monospace",
      '--radius': '2px',
      '--radius-sm': '1px',
    },
    fonts: [
      'https://fonts.googleapis.com/css2?family=Barlow+Condensed:wght@500;600;700&family=Barlow:wght@400;500;600&family=IBM+Plex+Mono:wght@400;500&display=swap',
    ],
  },
};
