/**
 * The tournament's stage theme, shared by the Worker, the offline demo store and the client.
 *
 * One theme per tournament, chosen by its owner or co-admins and stored server side in
 * `tournament_settings.extra_settings.theme` (no column of its own). Every viewer of the
 * tournament (big screen, captains, public pages, other admins) renders that theme.
 *
 * The ids are the experience folders in src/features/auction/experiences (the hidden `_baseline`
 * excluded). A unit test keeps this list in step with the folders, so adding an experience means
 * adding its id here.
 */
export const TOURNAMENT_THEME_IDS = [
  'deadline-day',
  'matchday-press',
  'home-colours',
  'kit-launch',
  'hammer',
  'tinker',
  'pit-wall',
  'solari',
] as const;

export type TournamentThemeId = (typeof TOURNAMENT_THEME_IDS)[number];

/** Key of the theme inside `tournament_settings.extra_settings`. */
export const THEME_SETTINGS_KEY = 'theme';

export function isTournamentThemeId(value: unknown): value is TournamentThemeId {
  return typeof value === 'string' && (TOURNAMENT_THEME_IDS as readonly string[]).includes(value);
}

/** The stored theme of a tournament's settings, or null when none (or an unknown one) is stored. */
export function tournamentThemeOf(settings: { extra_settings?: unknown } | null | undefined): TournamentThemeId | null {
  const extra = settings?.extra_settings;
  if (!extra || typeof extra !== 'object' || Array.isArray(extra)) return null;
  const theme = (extra as Record<string, unknown>)[THEME_SETTINGS_KEY];
  return isTournamentThemeId(theme) ? theme : null;
}

const isPlainObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * The `extra_settings` merge patch (RFC 7396: a null value removes the key) of a
 * settings update. The update may send `theme` (shorthand for `extra_settings.theme`) and/or an
 * `extra_settings` object; both are merged into the stored object instead of replacing it, so a
 * write that does not mention the theme never resets it.
 *
 * Returns null when the update touches neither, or `{ error }` for a bad value (the API answers 400).
 */
export function extraSettingsPatch(update: { theme?: unknown; extra_settings?: unknown }): { patch: Record<string, unknown> } | { error: string } | null {
  const hasTheme = update.theme !== undefined;
  const hasExtra = update.extra_settings !== undefined;
  if (!hasTheme && !hasExtra) return null;
  if (hasExtra && !isPlainObject(update.extra_settings)) return { error: 'extra_settings must be a JSON object' };
  const patch: Record<string, unknown> = { ...((update.extra_settings as Record<string, unknown> | undefined) ?? {}) };
  if (hasTheme) patch[THEME_SETTINGS_KEY] = update.theme;
  if (THEME_SETTINGS_KEY in patch) {
    const theme = patch[THEME_SETTINGS_KEY];
    if (theme !== null && !isTournamentThemeId(theme)) {
      return { error: `theme must be one of ${TOURNAMENT_THEME_IDS.join(', ')} (or null for the default)` };
    }
  }
  return { patch };
}

/**
 * RFC 7396 JSON merge patch of an object (a null value removes the key; nested objects merge).
 * Same result as SQLite's json_patch(), which the Worker uses; this is the offline demo store's copy.
 */
export function applyMergePatch(current: unknown, patch: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = isPlainObject(current) ? { ...current } : {};
  for (const [k, v] of Object.entries(patch)) {
    if (v === null) delete out[k];
    else out[k] = isPlainObject(v) ? applyMergePatch(out[k], v) : v;
  }
  return out;
}
