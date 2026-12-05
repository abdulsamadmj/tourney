/** Narrator preference (localStorage `tinker_announcer`). Pure helpers so they can be unit-tested. */
export { intensityUrlOverride } from '@/features/auction/live/intensity';

export const ANNOUNCER_STORAGE_KEY = 'tinker_announcer';
export const ANNOUNCER_URL_PARAM = 'narrate';

/** Where the narrator runs: the /auction projector screen, a console (captain) or the auction replay. */
export type AnnouncerContext = 'screen' | 'console' | 'replay';

export interface AnnouncerPref {
  /** On/off on the /auction screen (null = default: ON). */
  screen: boolean | null;
  /** On/off in the captain console (null = default: OFF). */
  console: boolean | null;
  /** On/off in the auction replay (null = default: OFF). */
  replay: boolean | null;
  /** Chosen voice name (null = auto: best male English voice). */
  voice: string | null;
  /** 0.5..1.5, default 1.0. */
  rate: number;
  /** 0.5..1.5, default 0.85 (bold, low). */
  pitch: number;
  /** 0..1, default 1. */
  volume: number;
  /** Neural voice (Kokoro, in-browser) when available; false = browser voice only. Default true. */
  neural: boolean;
  /** Kokoro voice id (null = default). */
  neuralVoice: string | null;
  /** Browser (Web Speech) fallback voice allowed. Default true; false = neural voice or silence. */
  fallback: boolean;
  /** "Read the room": narration follows the bidding's intensity. Default true; `?intensity=0|1` overrides. */
  intensity: boolean;
  /** Lift the voice up to about one semitone at peak intensity (playback rate up to 1.06). Default true. */
  pitchLift: boolean;
}

export const DEFAULT_ANNOUNCER_PREF: AnnouncerPref = {
  screen: null,
  console: null,
  replay: null,
  voice: null,
  rate: 1,
  pitch: 0.85,
  volume: 1,
  neural: true,
  neuralVoice: null,
  fallback: true,
  intensity: true,
  pitchLift: true,
};

/** Default on/off per context: ON for the projector screen, OFF in consoles and the replay. */
export const defaultNarratorOn = (ctx: AnnouncerContext) => ctx === 'screen';

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const num = (v: unknown, d: number, lo: number, hi: number) => (typeof v === 'number' && Number.isFinite(v) ? clamp(v, lo, hi) : d);
const bool = (v: unknown) => (typeof v === 'boolean' ? v : null);

export function parseAnnouncerPref(raw: string | null | undefined): AnnouncerPref {
  if (!raw) return { ...DEFAULT_ANNOUNCER_PREF };
  try {
    const v = JSON.parse(raw) as Partial<AnnouncerPref> | null;
    if (!v || typeof v !== 'object') return { ...DEFAULT_ANNOUNCER_PREF };
    return {
      screen: bool(v.screen),
      console: bool(v.console),
      replay: bool(v.replay),
      voice: typeof v.voice === 'string' && v.voice ? v.voice : null,
      rate: num(v.rate, DEFAULT_ANNOUNCER_PREF.rate, 0.5, 1.5),
      pitch: num(v.pitch, DEFAULT_ANNOUNCER_PREF.pitch, 0.5, 1.5),
      volume: num(v.volume, DEFAULT_ANNOUNCER_PREF.volume, 0, 1),
      neural: typeof v.neural === 'boolean' ? v.neural : DEFAULT_ANNOUNCER_PREF.neural,
      neuralVoice: typeof v.neuralVoice === 'string' && /^[a-z]{2}_[a-z]+$/.test(v.neuralVoice) ? v.neuralVoice : null,
      fallback: typeof v.fallback === 'boolean' ? v.fallback : DEFAULT_ANNOUNCER_PREF.fallback,
      intensity: typeof v.intensity === 'boolean' ? v.intensity : DEFAULT_ANNOUNCER_PREF.intensity,
      pitchLift: typeof v.pitchLift === 'boolean' ? v.pitchLift : DEFAULT_ANNOUNCER_PREF.pitchLift,
    };
  } catch {
    return { ...DEFAULT_ANNOUNCER_PREF };
  }
}

export function serializeAnnouncerPref(p: AnnouncerPref): string {
  return JSON.stringify(p);
}

/** Effective on/off for a context (pref, else the context default). */
export function narratorOn(p: AnnouncerPref, ctx: AnnouncerContext): boolean {
  const v = ctx === 'screen' ? p.screen : ctx === 'replay' ? p.replay : p.console;
  return v ?? defaultNarratorOn(ctx);
}

/** `?narrate=0|1` forces the narrator off/on for this page load (not persisted). null when absent. */
export function narrateUrlOverride(search: string | null | undefined): boolean | null {
  if (!search) return null;
  let v: string | null = null;
  try {
    v = new URLSearchParams(search).get(ANNOUNCER_URL_PARAM);
  } catch {
    return null;
  }
  if (v == null) return null;
  const s = v.trim().toLowerCase();
  if (s === '0' || s === 'off' || s === 'false' || s === 'no') return false;
  if (s === '1' || s === 'on' || s === 'true' || s === 'yes') return true;
  return null;
}

function boolParam(search: string | null | undefined, name: string): boolean | null {
  if (!search) return null;
  let v: string | null = null;
  try {
    v = new URLSearchParams(search).get(name);
  } catch {
    return null;
  }
  if (v == null) return null;
  const s = v.trim().toLowerCase();
  if (s === '0' || s === 'off' || s === 'false' || s === 'no') return false;
  if (s === '1' || s === 'on' || s === 'true' || s === 'yes') return true;
  return null;
}

/** `?narrator-fallback=0|1` forces the browser fallback voice off/on for this page load. null when absent. */
export function fallbackUrlOverride(search: string | null | undefined): boolean | null {
  return boolParam(search, 'narrator-fallback');
}
