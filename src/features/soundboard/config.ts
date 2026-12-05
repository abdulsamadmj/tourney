/**
 * Soundboard config helpers (pure, unit-tested in src/__tests__/soundboard.test.ts). The board
 * lives in tournament_settings.extra_settings.soundboard (contract: src/lib/soundboard/types.ts);
 * the console edits a copy with these helpers and saves it with the settings PATCH.
 */
import {
  DEFAULT_SOUNDBOARD,
  PAD_HOTKEYS,
  PAD_LABEL_MAX,
  SOUNDBOARD_MAX_PADS,
  type PadHotkey,
  type SoundPad,
  type SoundSearchHit,
  type SoundTarget,
  type SoundboardConfig,
} from '@/lib/soundboard/types';

/** Pad colours offered in the editor (any `#rrggbb` is allowed through the custom picker). */
export const PAD_COLORS = ['#e4572e', '#f3a712', '#29a35a', '#2e86de', '#8e44ad', '#e84393', '#16a3a3', '#5f6b7a'] as const;
export const PAD_EMOJIS = ['🔊', '😂', '💥', '🎺', '🥁', '📣', '🔥', '👏', '😱', '🤡', '🐐', '🚨'] as const;

const TARGETS: readonly SoundTarget[] = ['stage', 'console', 'both'];
/** Server limits on the optional text fields (worker: src/lib/tournament/soundboard.ts). */
export const PAD_EMOJI_MAX = 16;
export const PAD_SOURCE_MAX = 120;
const HEX = /^#[0-9a-f]{6}$/i;
const PAD_ID = /^[a-z0-9-]{1,40}$/;

const clamp01 = (n: unknown, fallback: number): number => {
  const v = typeof n === 'number' && Number.isFinite(n) ? n : fallback;
  return Math.min(1, Math.max(0, v));
};

export const isPadHotkey = (k: unknown): k is PadHotkey => typeof k === 'string' && (PAD_HOTKEYS as readonly string[]).includes(k);

/**
 * The stored board, made safe to render: missing or malformed parts fall back to the defaults,
 * broken pads are dropped, duplicate ids / hotkeys are cleared. Never throws.
 */
export function normalizeSoundboard(raw: unknown): SoundboardConfig {
  const r = raw && typeof raw === 'object' ? (raw as Partial<SoundboardConfig>) : {};
  const ids = new Set<string>();
  const keys = new Set<string>();
  const pads: SoundPad[] = [];
  for (const p of Array.isArray(r.pads) ? r.pads : []) {
    if (!p || typeof p !== 'object') continue;
    const pad = p as Partial<SoundPad>;
    if (typeof pad.id !== 'string' || !PAD_ID.test(pad.id) || ids.has(pad.id)) continue;
    if (typeof pad.url !== 'string' || !pad.url) continue;
    ids.add(pad.id);
    const hotkey = isPadHotkey(pad.hotkey) && !keys.has(pad.hotkey) ? pad.hotkey : null;
    if (hotkey) keys.add(hotkey);
    pads.push({
      id: pad.id,
      label: typeof pad.label === 'string' && pad.label.trim() ? pad.label.slice(0, PAD_LABEL_MAX) : 'Sound',
      emoji: typeof pad.emoji === 'string' && pad.emoji ? pad.emoji : null,
      url: pad.url,
      color: typeof pad.color === 'string' && HEX.test(pad.color) ? pad.color.toLowerCase() : null,
      hotkey,
      gain: clamp01(pad.gain, 1),
      source: typeof pad.source === 'string' && pad.source ? pad.source : null,
    });
    if (pads.length >= SOUNDBOARD_MAX_PADS) break;
  }
  return {
    pads,
    volume: clamp01(r.volume, DEFAULT_SOUNDBOARD.volume),
    target: TARGETS.includes(r.target as SoundTarget) ? (r.target as SoundTarget) : DEFAULT_SOUNDBOARD.target,
  };
}

/** The board stored in a tournament's settings (extra_settings.soundboard). */
export function soundboardOf(settings: { extra_settings?: unknown } | null | undefined): SoundboardConfig {
  const extra = settings?.extra_settings;
  return normalizeSoundboard(extra && typeof extra === 'object' ? (extra as Record<string, unknown>).soundboard : null);
}

/** A fresh pad id ([a-z0-9-], unique within the board). */
export function newPadId(config: SoundboardConfig, rand: () => number = Math.random): string {
  const taken = new Set(config.pads.map(p => p.id));
  for (;;) {
    const id = `pad-${Math.floor(rand() * 36 ** 6).toString(36).padStart(6, '0')}`;
    if (!taken.has(id)) return id;
  }
}

/** Hotkeys no pad uses yet, in PAD_HOTKEYS order. */
export function freeHotkeys(config: SoundboardConfig, exceptPadId?: string): PadHotkey[] {
  const used = new Set(config.pads.filter(p => p.id !== exceptPadId).map(p => p.hotkey).filter(Boolean));
  return PAD_HOTKEYS.filter(k => !used.has(k));
}

export const canAddPad = (config: SoundboardConfig): boolean => config.pads.length < SOUNDBOARD_MAX_PADS;

/**
 * Append a pad: it gets a new id and, unless it brings its own free hotkey, the first free one.
 * Returns the board unchanged when it is full.
 */
export function addPad(config: SoundboardConfig, pad: Omit<SoundPad, 'id'> & { id?: string }, rand?: () => number): SoundboardConfig {
  if (!canAddPad(config)) return config;
  const id = pad.id && PAD_ID.test(pad.id) && !config.pads.some(p => p.id === pad.id) ? pad.id : newPadId(config, rand);
  const free = freeHotkeys(config);
  const hotkey = pad.hotkey && free.includes(pad.hotkey) ? pad.hotkey : (free[0] ?? null);
  const label = (pad.label || 'Sound').trim().slice(0, PAD_LABEL_MAX) || 'Sound';
  const color = pad.color ?? PAD_COLORS[config.pads.length % PAD_COLORS.length];
  return { ...config, pads: [...config.pads, { gain: 1, emoji: null, source: null, ...pad, id, hotkey, label, color }] };
}

/** Change one pad. A hotkey another pad holds moves to this pad (the other pad loses it). */
export function updatePad(config: SoundboardConfig, id: string, patch: Partial<Omit<SoundPad, 'id'>>): SoundboardConfig {
  const takesKey = patch.hotkey ? patch.hotkey : null;
  return {
    ...config,
    pads: config.pads.map(p => {
      if (p.id === id) {
        const next: SoundPad = { ...p, ...patch, id: p.id };
        if (patch.label !== undefined) next.label = patch.label.slice(0, PAD_LABEL_MAX);
        if (patch.gain !== undefined) next.gain = clamp01(patch.gain, 1);
        return next;
      }
      return takesKey && p.hotkey === takesKey ? { ...p, hotkey: null } : p;
    }),
  };
}

export function removePad(config: SoundboardConfig, id: string): SoundboardConfig {
  return { ...config, pads: config.pads.filter(p => p.id !== id) };
}

/** Move a pad one place left (-1) or right (+1). Out of range: unchanged. */
export function movePad(config: SoundboardConfig, id: string, dir: -1 | 1): SoundboardConfig {
  const i = config.pads.findIndex(p => p.id === id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= config.pads.length) return config;
  const pads = [...config.pads];
  [pads[i], pads[j]] = [pads[j], pads[i]];
  return { ...config, pads };
}

/** Move a pad to index `to` (drag and drop). */
export function movePadTo(config: SoundboardConfig, id: string, to: number): SoundboardConfig {
  const i = config.pads.findIndex(p => p.id === id);
  if (i < 0) return config;
  const pads = [...config.pads];
  const [pad] = pads.splice(i, 1);
  pads.splice(Math.max(0, Math.min(pads.length, to)), 0, pad);
  return { ...config, pads };
}

/** Final volume of a press: board volume x pad gain, 0..1. */
export function padVolume(config: Pick<SoundboardConfig, 'volume'>, pad: Pick<SoundPad, 'gain'>): number {
  return Math.round(clamp01(config.volume, 0.8) * clamp01(pad.gain, 1) * 1000) / 1000;
}

/** Does this target play on the pressing device? */
export const playsOnConsole = (t: SoundTarget): boolean => t === 'console' || t === 'both';
export const playsOnStage = (t: SoundTarget): boolean => t === 'stage' || t === 'both';

/** Minimal keyboard event shape (DOM KeyboardEvent or a test stub). */
export interface KeyLike {
  key: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  repeat?: boolean;
  target?: EventTarget | null;
}

/** True when the event comes from a field the user is typing in. */
export function isTypingTarget(el: EventTarget | null | undefined): boolean {
  const t = el as (HTMLElement & { isContentEditable?: boolean }) | null | undefined;
  if (!t || typeof t !== 'object') return false;
  const tag = typeof t.tagName === 'string' ? t.tagName.toUpperCase() : '';
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || t.isContentEditable === true;
}

/**
 * The pad a key press plays, or null: no modifiers (Ctrl / Cmd / Alt), no auto-repeat, never while
 * typing in a field. Keys match case-insensitively (Shift+Q plays the Q pad).
 */
export function padForKey(config: SoundboardConfig, e: KeyLike): SoundPad | null {
  if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return null;
  if (isTypingTarget(e.target)) return null;
  const k = (e.key || '').toLowerCase();
  if (!isPadHotkey(k)) return null;
  return config.pads.find(p => p.hotkey === k) ?? null;
}

/** Label for a myinstants hit: its title, trimmed to the label limit. */
export function labelForHit(hit: Pick<SoundSearchHit, 'title' | 'slug'>): string {
  const t = (hit.title || hit.slug || 'Sound').replace(/\s+/g, ' ').trim();
  return t.slice(0, PAD_LABEL_MAX) || 'Sound';
}

export const sourceForHit = (hit: Pick<SoundSearchHit, 'slug'>): string => `myinstants: ${hit.slug}`.slice(0, PAD_SOURCE_MAX);

/**
 * The server's checks on a board (contract: PATCH settings { soundboard }), run before saving so
 * most mistakes never leave the page. `isAllowedUrl` says whether a pad URL is one of this
 * tournament's stored sounds. Returns the first problem, or null.
 */
export function soundboardProblem(config: SoundboardConfig, isAllowedUrl: (url: string) => boolean = () => true): string | null {
  if (!config || !Array.isArray(config.pads)) return 'The soundboard has no pad list.';
  if (config.pads.length > SOUNDBOARD_MAX_PADS) return `A soundboard holds at most ${SOUNDBOARD_MAX_PADS} pads.`;
  if (typeof config.volume !== 'number' || !(config.volume >= 0 && config.volume <= 1)) return 'Volume must be between 0 and 1.';
  if (!TARGETS.includes(config.target)) return 'Pick where the sound plays.';
  const ids = new Set<string>();
  const keys = new Set<string>();
  for (const p of config.pads) {
    const name = p.label ? `"${p.label}"` : 'A pad';
    if (!PAD_ID.test(p.id) || ids.has(p.id)) return `${name} has a bad or duplicate id.`;
    ids.add(p.id);
    if (!p.label || !p.label.trim()) return 'Every pad needs a label.';
    if (p.label.length > PAD_LABEL_MAX) return `${name}: labels are at most ${PAD_LABEL_MAX} characters.`;
    if (p.color != null && !HEX.test(p.color)) return `${name}: colours are #rrggbb.`;
    if (p.emoji != null && p.emoji.length > PAD_EMOJI_MAX) return `${name}: the emoji is too long.`;
    if (p.source != null && p.source.length > PAD_SOURCE_MAX) return `${name}: the source credit is too long.`;
    if (p.hotkey != null) {
      if (!isPadHotkey(p.hotkey)) return `${name}: that key cannot be a pad shortcut.`;
      if (keys.has(p.hotkey)) return `Two pads use the ${p.hotkey.toUpperCase()} key.`;
      keys.add(p.hotkey);
    }
    if (p.gain != null && !(typeof p.gain === 'number' && p.gain >= 0 && p.gain <= 1)) return `${name}: gain must be between 0 and 1.`;
    if (!p.url || !isAllowedUrl(p.url)) return `${name}: the sound is not stored for this tournament. Import it again.`;
  }
  return null;
}

/** Same pads, settings and order (to show "unsaved changes"). */
export function sameSoundboard(a: SoundboardConfig, b: SoundboardConfig): boolean {
  return JSON.stringify(normalizeSoundboard(a)) === JSON.stringify(normalizeSoundboard(b));
}

/** Allowed upload types by extension (the server sniffs the bytes as well). */
export const UPLOAD_TYPES: Record<string, string> = { mp3: 'audio/mpeg', ogg: 'audio/ogg', wav: 'audio/wav' };

/** The content type to upload a picked file with, or null when it is not mp3 / ogg / wav. */
export function uploadTypeOf(file: { name: string; type?: string }): string | null {
  const ext = file.name.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] ?? '';
  if (UPLOAD_TYPES[ext]) return UPLOAD_TYPES[ext];
  const t = (file.type || '').toLowerCase();
  if (t === 'audio/mpeg' || t === 'audio/mp3') return 'audio/mpeg';
  if (t === 'audio/ogg') return 'audio/ogg';
  if (t === 'audio/wav' || t === 'audio/x-wav' || t === 'audio/wave') return 'audio/wav';
  return null;
}

/** A label from a file name ("air_horn-2.mp3" -> "air horn 2"). */
export function labelFromFileName(name: string): string {
  const base = name.replace(/\.[a-z0-9]+$/i, '').replace(/[_\-.]+/g, ' ').replace(/\s+/g, ' ').trim();
  return base.slice(0, PAD_LABEL_MAX) || 'Sound';
}

/** "1 MB", "256 KB" (decimal units, like the server's limit). */
export function formatBytes(n: number): string {
  if (n >= 1_000_000) return `${Math.round((n / 1_000_000) * 10) / 10} MB`;
  return `${Math.max(1, Math.round(n / 1000))} KB`;
}
