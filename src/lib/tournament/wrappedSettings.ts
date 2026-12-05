/**
 * Auction Wrapped settings, shared by the Worker (settings PATCH, music upload / serving), the
 * offline demo store and the client. Stored as `tournament_settings.extra_settings.wrapped` (no
 * column, no migration):
 *
 *   { music: 'builtin' }                       the theme's built-in music (default; Web Audio, no files)
 *   { music: 'off' }                           silent story
 *   { music: { url: '/api/tournaments/<id>/wrapped/music/<sha1>.<ext>' } }   the admin's uploaded track
 *
 * An uploaded track lives in the platform R2 bucket under wrapped/<tournamentId>/<sha1>.<ext> and
 * is served with the same visibility as the auction. The admin is responsible for the rights to it.
 */

/** Key of these settings inside `tournament_settings.extra_settings`. */
export const WRAPPED_SETTINGS_KEY = 'wrapped';

/** Largest uploaded track (8 MB). */
export const WRAPPED_TRACK_MAX_BYTES = 8_000_000;

export type WrappedTrackExt = 'mp3' | 'ogg' | 'm4a' | 'wav';
export type WrappedMusic = 'builtin' | 'off' | { url: string };
export interface WrappedSettings {
  music: WrappedMusic;
}

export const DEFAULT_WRAPPED_SETTINGS: WrappedSettings = { music: 'builtin' };

/** Stored track file name: SHA-1 of the bytes + the sniffed type. */
export const WRAPPED_TRACK_FILE_RE = /^([0-9a-f]{40})\.(mp3|ogg|m4a|wav)$/;

export const WRAPPED_TRACK_CONTENT_TYPES: Record<WrappedTrackExt, string> = {
  mp3: 'audio/mpeg',
  ogg: 'audio/ogg',
  m4a: 'audio/mp4',
  wav: 'audio/wav',
};

/** Path the Worker serves a tournament's uploaded Wrapped track at. */
export function wrappedTrackPath(tournamentId: string, file: string): string {
  return `/api/tournaments/${tournamentId}/wrapped/music/${file}`;
}

/** The stored file name a track url points at, when it is one of this tournament's tracks; else null. */
export function wrappedTrackFileOf(tournamentId: string, url: unknown): string | null {
  if (typeof url !== 'string') return null;
  const prefix = wrappedTrackPath(tournamentId, '');
  if (!url.startsWith(prefix)) return null;
  const file = url.slice(prefix.length);
  return WRAPPED_TRACK_FILE_RE.test(file) ? file : null;
}

const ascii = (b: Uint8Array, at: number, s: string) => b.length >= at + s.length && [...s].every((ch, i) => b[at + i] === ch.charCodeAt(0));

/** Audio type from the first bytes (mp3 with or without ID3, Ogg, WAV, MP4 audio / m4a); null for anything else. */
export function sniffWrappedTrack(head: Uint8Array): WrappedTrackExt | null {
  if (ascii(head, 0, 'ID3')) return 'mp3';
  if (head.length >= 2 && head[0] === 0xff && (head[1] & 0xe0) === 0xe0 && (head[1] & 0x06) !== 0 && (head[1] & 0x18) !== 0x08) return 'mp3';
  if (ascii(head, 0, 'OggS')) return 'ogg';
  if (ascii(head, 0, 'RIFF') && ascii(head, 8, 'WAVE')) return 'wav';
  // ISO BMFF: <size>ftyp<brand>. Audio brands only (no video containers).
  if (ascii(head, 4, 'ftyp')) {
    const brand = String.fromCharCode(...head.subarray(8, 12));
    if (['M4A ', 'M4B ', 'mp42', 'isom', 'iso2', 'dash', 'mp41'].includes(brand)) return 'm4a';
  }
  return null;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/**
 * Strict validation of a `wrapped` settings value for tournament `tournamentId`; the stored object
 * is rebuilt from known fields only. An uploaded track's url must be one of this tournament's
 * track paths (whether the file exists is checked by the Worker).
 */
export function parseWrappedSettings(raw: unknown, tournamentId: string): { ok: true; value: WrappedSettings } | { ok: false; error: string } {
  if (!isObj(raw)) return { ok: false, error: 'wrapped must be an object' };
  const m = raw.music;
  if (m === undefined || m === 'builtin') return { ok: true, value: { music: 'builtin' } };
  if (m === 'off') return { ok: true, value: { music: 'off' } };
  if (isObj(m) && typeof m.url === 'string') {
    if (!wrappedTrackFileOf(tournamentId, m.url)) return { ok: false, error: 'wrapped.music.url must be a track uploaded to this tournament' };
    return { ok: true, value: { music: { url: m.url } } };
  }
  return { ok: false, error: "wrapped.music must be 'builtin', 'off' or { url } of an uploaded track" };
}

/** The tournament's Wrapped settings (defaults when none or invalid are stored). Lenient: for reading. */
export function wrappedSettingsOf(settings: { extra_settings?: unknown } | null | undefined): WrappedSettings {
  const extra = settings?.extra_settings;
  if (!isObj(extra)) return DEFAULT_WRAPPED_SETTINGS;
  const w = extra[WRAPPED_SETTINGS_KEY];
  if (!isObj(w)) return DEFAULT_WRAPPED_SETTINGS;
  const m = w.music;
  if (m === 'off') return { music: 'off' };
  if (isObj(m) && typeof m.url === 'string' && m.url) return { music: { url: m.url } };
  return DEFAULT_WRAPPED_SETTINGS;
}
