/** Sound preference (localStorage `tinker_sfx`). Pure helpers so they can be unit-tested. */

export const SFX_STORAGE_KEY = 'tinker_sfx';
export const SFX_URL_PARAM = 'sfx';

export interface SfxPref {
  /** Sound on (default true: plays once the AudioContext is unlocked by a gesture). */
  on: boolean;
  /** Master volume 0..1. */
  volume: number;
}

export const DEFAULT_SFX_PREF: SfxPref = { on: true, volume: 0.8 };

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));

/**
 * Parse the stored value. Accepts the JSON object written by `serializeSfxPref`, plus the legacy
 * shorthands `'0' | 'off' | 'false'` (muted) and `'1' | 'on' | 'true'` (on). Anything else → default.
 */
export function parseSfxPref(raw: string | null | undefined): SfxPref {
  if (raw == null || raw === '') return { ...DEFAULT_SFX_PREF };
  const s = raw.trim().toLowerCase();
  if (s === '0' || s === 'off' || s === 'false') return { ...DEFAULT_SFX_PREF, on: false };
  if (s === '1' || s === 'on' || s === 'true') return { ...DEFAULT_SFX_PREF, on: true };
  try {
    const v = JSON.parse(raw) as Partial<SfxPref> | null;
    if (!v || typeof v !== 'object') return { ...DEFAULT_SFX_PREF };
    return {
      on: typeof v.on === 'boolean' ? v.on : DEFAULT_SFX_PREF.on,
      volume: typeof v.volume === 'number' && Number.isFinite(v.volume) ? clamp01(v.volume) : DEFAULT_SFX_PREF.volume,
    };
  } catch {
    return { ...DEFAULT_SFX_PREF };
  }
}

export function serializeSfxPref(p: SfxPref): string {
  return JSON.stringify({ on: !!p.on, volume: Math.round(clamp01(p.volume) * 100) / 100 });
}

/**
 * `?sfx=0|off|false` forces sound off for this page load (not persisted); `?sfx=1` forces it on.
 * Returns null when the param is absent or unrecognised.
 */
export function sfxUrlOverride(search: string | null | undefined): boolean | null {
  if (!search) return null;
  let v: string | null = null;
  try {
    v = new URLSearchParams(search).get(SFX_URL_PARAM);
  } catch {
    return null;
  }
  if (v == null) return null;
  const s = v.trim().toLowerCase();
  if (s === '0' || s === 'off' || s === 'false' || s === 'no') return false;
  if (s === '1' || s === 'on' || s === 'true' || s === 'yes') return true;
  return null;
}
