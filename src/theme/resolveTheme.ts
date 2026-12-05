/**
 * Which theme a page renders (pure, unit-tested in src/__tests__/themeResolution.test.ts).
 *
 * 1. `?theme=<id>` in the URL the tab was opened with: a preview for this tab only. It is never
 *    stored (not on this device, not on the server) and changes nothing for anyone else; it is how
 *    screenshots and the e2e suite render a given stage.
 * 2. Inside a tournament (/t/:slug/...): the tournament's theme, chosen by its admins and stored
 *    on the server (tournament_settings.extra_settings.theme). Every viewer gets the same one.
 * 3. Otherwise (landing, dashboard, platform console, or a tournament with no theme set): the
 *    registry default.
 *
 * A theme stored on the device (the old `localStorage.tinker_theme`) is ignored everywhere.
 */
export const THEME_URL_PARAM = 'theme';

export interface ThemeInputs {
  /** `?theme=` of the URL the tab was opened with. */
  preview?: string | null;
  /** The current tournament's stored theme (null outside a tournament or when none is set). */
  tournament?: string | null;
}

export function resolveThemeId(inputs: ThemeInputs, isKnown: (id: string) => boolean, defaultId: string): string {
  if (inputs.preview && isKnown(inputs.preview)) return inputs.preview;
  if (inputs.tournament && isKnown(inputs.tournament)) return inputs.tournament;
  return defaultId;
}

/** `?theme=` of a query string, or null. */
export function previewThemeFromSearch(search: string): string | null {
  try {
    return new URLSearchParams(search).get(THEME_URL_PARAM) || null;
  } catch {
    return null;
  }
}

/** Who may pick the tournament's theme: its owner or co-admins (platform admins are reported as owner). */
export function canPickTournamentTheme(role: string | null | undefined): boolean {
  return role === 'owner' || role === 'admin';
}

/**
 * The theme of the Auction Wrapped page (`/t/:slug/wrapped`, and its PNG export): the tournament's
 * stored theme for every viewer. `?theme=` previews another theme only for the tournament's owner
 * or co-admins (`role`); for anyone else (signed out, captain, viewer) it is ignored.
 */
export function resolveWrappedThemeId(
  inputs: { search: string; role: string | null | undefined; tournament: string | null },
  isKnown: (id: string) => boolean,
  defaultId: string,
): string {
  const preview = canPickTournamentTheme(inputs.role) ? previewThemeFromSearch(inputs.search) : null;
  return resolveThemeId({ preview, tournament: inputs.tournament }, isKnown, defaultId);
}
