/**
 * Validation of the tournament soundboard (contract: src/lib/soundboard/types.ts), shared by the
 * Worker's settings PATCH and anything else that writes `extra_settings.soundboard`.
 *
 * Strict: every value is checked and the stored object is rebuilt from the known fields only
 * (unknown keys are dropped, optional fields that are null or absent are left out).
 */
import {
  DEFAULT_SOUNDBOARD,
  PAD_HOTKEYS,
  PAD_LABEL_MAX,
  SOUNDBOARD_MAX_PADS,
  type PadHotkey,
  type SoundPad,
  type SoundTarget,
  type SoundboardConfig,
} from '../soundboard/types';

/** Key of the soundboard inside `tournament_settings.extra_settings`. */
export const SOUNDBOARD_SETTINGS_KEY = 'soundboard';

export const SOUND_TARGETS: readonly SoundTarget[] = ['stage', 'console', 'both'];
export const PAD_ID_RE = /^[a-z0-9-]{1,40}$/;
export const PAD_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
export const PAD_EMOJI_MAX = 16;
export const PAD_SOURCE_MAX = 120;
/** Stored sound file name: SHA-1 of the bytes + the sniffed type. */
export const SOUND_FILE_RE = /^([0-9a-f]{40})\.(mp3|ogg|wav)$/;
export type SoundExt = 'mp3' | 'ogg' | 'wav';

/** Path the Worker serves a tournament's stored sound at. */
export function soundPath(tournamentId: string, file: string): string {
  return `/api/tournaments/${tournamentId}/soundboard/sounds/${file}`;
}

/** The stored file name (`<sha1>.<ext>`) a pad url points at, when it is one of this tournament's sounds; else null. */
export function soundFileOf(tournamentId: string, url: unknown): string | null {
  if (typeof url !== 'string') return null;
  const prefix = soundPath(tournamentId, '');
  if (!url.startsWith(prefix)) return null;
  const file = url.slice(prefix.length);
  return SOUND_FILE_RE.test(file) ? file : null;
}

type Result<T> = { ok: true; value: T } | { ok: false; error: string };
const fail = (error: string): { ok: false; error: string } => ({ ok: false, error });
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const isUnit = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/;
const isHotkey = (v: unknown): v is PadHotkey => typeof v === 'string' && (PAD_HOTKEYS as readonly string[]).includes(v);

/** Optional string field: absent / null / '' -> undefined; else trimmed, 1..max characters, no control characters. */
function optText(raw: unknown, what: string, max: number): Result<string | undefined> {
  if (raw === undefined || raw === null) return { ok: true, value: undefined };
  if (typeof raw !== 'string') return fail(`${what} must be a string`);
  const v = raw.trim();
  if (!v) return { ok: true, value: undefined };
  if (v.length > max || CONTROL.test(v)) return fail(`${what} must be at most ${max} characters, without control characters`);
  return { ok: true, value: v };
}

function parsePad(raw: unknown, i: number, tournamentId: string): Result<SoundPad> {
  const at = `pads[${i}]`;
  if (!isObj(raw)) return fail(`${at} must be an object`);
  if (typeof raw.id !== 'string' || !PAD_ID_RE.test(raw.id)) return fail(`${at}.id must be 1-40 characters of a-z, 0-9 and -`);
  if (typeof raw.label !== 'string') return fail(`${at}.label is required`);
  const label = raw.label.trim();
  if (!label || label.length > PAD_LABEL_MAX || CONTROL.test(label)) return fail(`${at}.label must be 1-${PAD_LABEL_MAX} characters`);
  if (!soundFileOf(tournamentId, raw.url)) {
    return fail(`${at}.url must be a sound stored for this tournament (${soundPath(tournamentId, '<sha1>.mp3|ogg|wav')})`);
  }
  const emoji = optText(raw.emoji, `${at}.emoji`, PAD_EMOJI_MAX);
  if (!emoji.ok) return emoji;
  const source = optText(raw.source, `${at}.source`, PAD_SOURCE_MAX);
  if (!source.ok) return source;
  const pad: SoundPad = { id: raw.id, label, url: raw.url as string };
  if (emoji.value) pad.emoji = emoji.value;
  if (raw.color !== undefined && raw.color !== null) {
    if (typeof raw.color !== 'string' || !PAD_COLOR_RE.test(raw.color)) return fail(`${at}.color must be #rrggbb`);
    pad.color = raw.color.toLowerCase();
  }
  if (raw.hotkey !== undefined && raw.hotkey !== null) {
    if (!isHotkey(raw.hotkey)) return fail(`${at}.hotkey must be one of ${PAD_HOTKEYS.join(' ')}`);
    pad.hotkey = raw.hotkey;
  }
  if (raw.gain !== undefined && raw.gain !== null) {
    if (!isUnit(raw.gain)) return fail(`${at}.gain must be a number from 0 to 1`);
    pad.gain = raw.gain;
  }
  if (source.value) pad.source = source.value;
  return { ok: true, value: pad };
}

/**
 * Checks a SoundboardConfig for `tournamentId`: at most SOUNDBOARD_MAX_PADS pads, unique ids and
 * hotkeys, urls of this tournament's stored sounds, labels 1..PAD_LABEL_MAX, colours #rrggbb,
 * volume and gains 0..1, target one of SOUND_TARGETS. `volume` and `target` default to
 * DEFAULT_SOUNDBOARD's when absent. Returns the normalised config to store.
 */
export function parseSoundboardConfig(raw: unknown, tournamentId: string): Result<SoundboardConfig> {
  if (!isObj(raw)) return fail('soundboard must be an object of { pads, volume, target }');
  if (!Array.isArray(raw.pads)) return fail('soundboard.pads must be an array');
  if (raw.pads.length > SOUNDBOARD_MAX_PADS) return fail(`soundboard: at most ${SOUNDBOARD_MAX_PADS} pads`);
  const volume = raw.volume ?? DEFAULT_SOUNDBOARD.volume;
  if (!isUnit(volume)) return fail('soundboard.volume must be a number from 0 to 1');
  const target = raw.target ?? DEFAULT_SOUNDBOARD.target;
  if (typeof target !== 'string' || !(SOUND_TARGETS as readonly string[]).includes(target)) {
    return fail(`soundboard.target must be one of ${SOUND_TARGETS.join(', ')}`);
  }
  const pads: SoundPad[] = [];
  const ids = new Set<string>();
  const keys = new Set<string>();
  for (let i = 0; i < raw.pads.length; i++) {
    const r = parsePad(raw.pads[i], i, tournamentId);
    if (!r.ok) return r;
    const pad = r.value;
    if (ids.has(pad.id)) return fail(`soundboard: pad id "${pad.id}" is used twice`);
    ids.add(pad.id);
    if (pad.hotkey) {
      if (keys.has(pad.hotkey)) return fail(`soundboard: hotkey "${pad.hotkey}" is used by two pads`);
      keys.add(pad.hotkey);
    }
    pads.push(pad);
  }
  return { ok: true, value: { pads, volume, target: target as SoundTarget } };
}

/** The stored soundboard of a tournament's settings (lenient read: DEFAULT_SOUNDBOARD when absent or malformed). */
export function soundboardOf(settings: { extra_settings?: unknown } | null | undefined): SoundboardConfig {
  const extra = settings?.extra_settings;
  const sb = isObj(extra) ? extra[SOUNDBOARD_SETTINGS_KEY] : undefined;
  if (!isObj(sb) || !Array.isArray(sb.pads)) return { ...DEFAULT_SOUNDBOARD, pads: [] };
  return {
    pads: sb.pads.filter((p): p is SoundPad => isObj(p) && typeof p.id === 'string' && typeof p.url === 'string'),
    volume: isUnit(sb.volume) ? sb.volume : DEFAULT_SOUNDBOARD.volume,
    target: typeof sb.target === 'string' && (SOUND_TARGETS as readonly string[]).includes(sb.target) ? (sb.target as SoundTarget) : DEFAULT_SOUNDBOARD.target,
  };
}

/** Final volume of a press: board volume x pad gain (default 1), rounded to 3 decimals. */
export function padVolume(board: Pick<SoundboardConfig, 'volume'>, pad: Pick<SoundPad, 'gain'>): number {
  const v = board.volume * (pad.gain ?? 1);
  return Math.round(Math.min(1, Math.max(0, v)) * 1000) / 1000;
}
