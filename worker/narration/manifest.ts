/**
 * Malayalam commentary clip library (docs/design/MALAYALAM_COMMENTARY.md section 4): pure rules
 * shared by worker/routes/narration.ts and the unit tests.
 *
 * R2 layout (always the platform MEDIA binding, never a tenant bucket):
 *   narration/<tournamentId>/manifest.json   the ClipManifest (src/lib/commentary/types.ts)
 *   narration/<tournamentId>/ml/<sha1>.opus   one clip per (voice, ref, text); .mp3 also accepted
 *
 * Mirrors the contract in src/lib/commentary/types.ts (ClipManifest, ClipEntry, SpokenNames,
 * normaliseText, clipKey): the few rules the Worker needs are restated here (the Worker bundle stays
 * free of SPA code) and pinned to the contract by the narration tests.
 */

export const VOICE_REFS = ['calm', 'rising', 'peak'] as const;
export type NarrationVoiceRef = (typeof VOICE_REFS)[number];

/** Clip sub-directory (= manifest.lang; only Malayalam is rendered as clips). */
export const CLIP_DIR = 'ml';
/** `<40 hex>.opus` or `<40 hex>.mp3`: the clip key is a SHA-1 of `voice|ref|text`. */
export const CLIP_FILE_RE = /^[0-9a-f]{40}\.(opus|mp3)$/;
/** One clip (1.5-3 s of Opus at 32 kbps is about 8-12 KB; this leaves room for MP3 and long lines). */
export const CLIP_MAX_BYTES = 200 * 1024;
/** Manifest JSON (about 730 clips of Malayalam text is about 250 KB). */
export const MANIFEST_MAX_BYTES = 1_500_000;
export const MANIFEST_MAX_CLIPS = 3000;
export const CREDIT_MAX_CHARS = 200;
export const TEXT_MAX_CHARS = 500;
export const VOICE_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
/** `spoken` name maps (SpokenNames): entries per map, key and value lengths. */
export const SPOKEN_MAX_ENTRIES = { teams: 200, players: 3000, orgs: 1000 } as const;
export const SPOKEN_KEY_MAX_CHARS = 200;
export const SPOKEN_VALUE_MAX_CHARS = 160;
export const DEFAULT_CREDIT = 'Commentary voice: Shaiju Damodaran · AI-generated with permission';

export const clipContentType = (ext: 'opus' | 'mp3') => (ext === 'opus' ? 'audio/ogg' : 'audio/mpeg');
export const narrationPrefix = (tournamentId: string) => `narration/${tournamentId}/`;
export const clipDirKey = (tournamentId: string) => `narration/${tournamentId}/${CLIP_DIR}/`;
export const clipObjectKey = (tournamentId: string, file: string) => `${clipDirKey(tournamentId)}${file}`;
export const manifestObjectKey = (tournamentId: string) => `narration/${tournamentId}/manifest.json`;

export interface NarrationClip {
  key: string;
  text: string;
  ref: NarrationVoiceRef;
  file: string;
  ms: number;
}

/** Same as SpokenNames in src/lib/commentary/types.ts: the name spellings the clips were rendered from. */
export interface NarrationSpoken {
  teams?: Record<string, string>;
  players?: Record<string, string>;
  orgs?: Record<string, string>;
}

export interface NarrationManifest {
  version: 1;
  lang: 'ml';
  voice: string;
  enabled: boolean;
  credit: string;
  generatedAt: string;
  clips: NarrationClip[];
  spoken?: NarrationSpoken;
}

/** Same as normaliseText in src/lib/commentary/types.ts. */
export function normaliseText(text: string): string {
  return text.normalize('NFC').replace(/\s+/g, ' ').trim();
}

/** Same as clipKey in src/lib/commentary/types.ts: SHA-1 hex of `voice|ref|normaliseText(text)`. */
export async function clipKey(voice: string, ref: string, text: string): Promise<string> {
  const data = new TextEncoder().encode(`${voice}|${ref}|${normaliseText(text)}`);
  const digest = await crypto.subtle.digest('SHA-1', data);
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
}

const ascii = (bytes: Uint8Array, at: number, s: string) => {
  if (bytes.length < at + s.length) return false;
  for (let i = 0; i < s.length; i++) if (bytes[at + i] !== s.charCodeAt(i)) return false;
  return true;
};

/**
 * Audio type from the first bytes: Ogg Opus ("OggS" capture pattern, then the "OpusHead" packet of
 * the first page) or MP3 (an ID3v2 tag or an MPEG audio frame sync). Null for anything else.
 */
export function sniffAudio(head: Uint8Array): 'opus' | 'mp3' | null {
  if (ascii(head, 0, 'OggS')) {
    // Page header is 27 bytes + the segment table; OpusHead starts the first packet.
    const segs = head[26] ?? 0;
    return ascii(head, 27 + segs, 'OpusHead') ? 'opus' : null;
  }
  if (ascii(head, 0, 'ID3')) return 'mp3';
  if (head.length >= 2 && head[0] === 0xff && (head[1] & 0xe0) === 0xe0 && (head[1] & 0x06) !== 0) return 'mp3';
  return null;
}

type Result<T> = { ok: true; value: T } | { ok: false; error: string };
const fail = (error: string): { ok: false; error: string } => ({ ok: false, error });
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** Shape check of `spoken` (optional): up to three string maps, bounded in size. */
export function parseSpoken(raw: unknown): Result<NarrationSpoken> {
  if (!isObj(raw)) return fail('spoken must be an object of { teams?, players?, orgs? }');
  const out: NarrationSpoken = {};
  for (const k of Object.keys(raw)) {
    if (k !== 'teams' && k !== 'players' && k !== 'orgs') return fail(`spoken.${k} is not a known map (teams, players, orgs)`);
    const m = raw[k];
    if (!isObj(m)) return fail(`spoken.${k} must be an object of name -> spoken form`);
    const entries = Object.entries(m);
    if (entries.length > SPOKEN_MAX_ENTRIES[k]) return fail(`spoken.${k}: at most ${SPOKEN_MAX_ENTRIES[k]} entries`);
    const map: Record<string, string> = {};
    for (const [key, v] of entries) {
      if (!key.trim() || key.length > SPOKEN_KEY_MAX_CHARS) return fail(`spoken.${k}: keys must be 1-${SPOKEN_KEY_MAX_CHARS} characters`);
      if (typeof v !== 'string' || !v.trim() || v.length > SPOKEN_VALUE_MAX_CHARS) return fail(`spoken.${k}["${key.slice(0, 40)}"] must be 1-${SPOKEN_VALUE_MAX_CHARS} characters`);
      map[key] = normaliseText(v);
    }
    out[k] = map;
  }
  return { ok: true, value: out };
}

/**
 * Shape check of an uploaded ClipManifest (synchronous; the SHA-1 keys are checked by
 * `mismatchedKeys`). `enabled` and `credit` are optional here: the route keeps the stored values.
 */
export function parseManifest(raw: unknown): Result<Omit<NarrationManifest, 'enabled' | 'credit'> & { enabled?: boolean; credit?: string }> {
  if (!isObj(raw)) return fail('manifest must be a JSON object');
  if (raw.version !== 1) return fail('version must be 1');
  if (raw.lang !== 'ml') return fail("lang must be 'ml' (only Malayalam commentary is rendered as clips)");
  if (typeof raw.voice !== 'string' || !VOICE_RE.test(raw.voice)) return fail('voice must be 1-64 letters, digits, dot, dash or underscore');
  if (raw.enabled !== undefined && typeof raw.enabled !== 'boolean') return fail('enabled must be a boolean');
  if (raw.credit !== undefined && (typeof raw.credit !== 'string' || raw.credit.length > CREDIT_MAX_CHARS)) return fail(`credit must be a string of at most ${CREDIT_MAX_CHARS} characters`);
  if (typeof raw.generatedAt !== 'string' || raw.generatedAt.length > 40 || Number.isNaN(Date.parse(raw.generatedAt))) return fail('generatedAt must be an ISO date');
  if (!Array.isArray(raw.clips)) return fail('clips must be an array');
  let spoken: NarrationSpoken | undefined;
  if (raw.spoken !== undefined) {
    const s = parseSpoken(raw.spoken);
    if (!s.ok) return s;
    spoken = s.value;
  }
  if (raw.clips.length > MANIFEST_MAX_CLIPS) return fail(`at most ${MANIFEST_MAX_CLIPS} clips`);
  const seen = new Set<string>();
  const clips: NarrationClip[] = [];
  for (let i = 0; i < raw.clips.length; i++) {
    const c = raw.clips[i];
    const at = `clips[${i}]`;
    if (!isObj(c)) return fail(`${at} must be an object`);
    if (typeof c.key !== 'string' || !/^[0-9a-f]{40}$/.test(c.key)) return fail(`${at}.key must be 40 lowercase hex characters`);
    if (typeof c.text !== 'string' || !c.text.trim() || c.text.length > TEXT_MAX_CHARS) return fail(`${at}.text must be 1-${TEXT_MAX_CHARS} characters`);
    if (typeof c.ref !== 'string' || !(VOICE_REFS as readonly string[]).includes(c.ref)) return fail(`${at}.ref must be one of ${VOICE_REFS.join(', ')}`);
    if (typeof c.file !== 'string' || (c.file !== `${CLIP_DIR}/${c.key}.opus` && c.file !== `${CLIP_DIR}/${c.key}.mp3`)) {
      return fail(`${at}.file must be ${CLIP_DIR}/<key>.opus or ${CLIP_DIR}/<key>.mp3`);
    }
    if (typeof c.ms !== 'number' || !Number.isInteger(c.ms) || c.ms < 1 || c.ms > 60_000) return fail(`${at}.ms must be an integer 1-60000`);
    if (seen.has(c.key)) return fail(`${at}.key is a duplicate`);
    seen.add(c.key);
    clips.push({ key: c.key, text: c.text, ref: c.ref as NarrationVoiceRef, file: c.file, ms: c.ms });
  }
  return {
    ok: true,
    value: {
      version: 1,
      lang: 'ml',
      voice: raw.voice,
      ...(raw.enabled !== undefined ? { enabled: raw.enabled as boolean } : {}),
      ...(raw.credit !== undefined ? { credit: raw.credit as string } : {}),
      generatedAt: raw.generatedAt,
      clips,
      ...(spoken ? { spoken } : {}),
    },
  };
}

/** Clips whose key is not clipKey(voice, ref, text) (at most `max`). */
export async function mismatchedKeys(voice: string, clips: NarrationClip[], max = 10): Promise<string[]> {
  const keys = await Promise.all(clips.map(c => clipKey(voice, c.ref, c.text)));
  const bad: string[] = [];
  for (let i = 0; i < clips.length && bad.length < max; i++) if (keys[i] !== clips[i].key) bad.push(clips[i].key);
  return bad;
}

/** PATCH body: `enabled` and / or `credit`. */
export function parsePatch(raw: unknown): Result<{ enabled?: boolean; credit?: string }> {
  if (!isObj(raw)) return fail('body must be a JSON object');
  const out: { enabled?: boolean; credit?: string } = {};
  for (const k of Object.keys(raw)) if (k !== 'enabled' && k !== 'credit') return fail(`unknown field ${k}`);
  if (raw.enabled !== undefined) {
    if (typeof raw.enabled !== 'boolean') return fail('enabled must be a boolean');
    out.enabled = raw.enabled;
  }
  if (raw.credit !== undefined) {
    if (typeof raw.credit !== 'string' || raw.credit.length > CREDIT_MAX_CHARS) return fail(`credit must be a string of at most ${CREDIT_MAX_CHARS} characters`);
    out.credit = raw.credit.trim();
  }
  if (out.enabled === undefined && out.credit === undefined) return fail('nothing to change: send enabled and / or credit');
  return { ok: true, value: out };
}

/** R2 custom metadata stored with the manifest: the public read answers a disabled one from it. */
export function manifestMeta(m: NarrationManifest): Record<string, string> {
  return { enabled: m.enabled ? '1' : '0', voice: m.voice, lang: m.lang, generatedAt: m.generatedAt, clips: String(m.clips.length) };
}

/** What the public sees of a switched-off manifest: no clip list (nothing to prefetch), no credit. */
export function disabledStub(meta: Record<string, string> | undefined): Omit<NarrationManifest, 'lang'> & { lang: string } {
  return { version: 1, lang: meta?.lang ?? 'ml', voice: meta?.voice ?? '', enabled: false, credit: '', generatedAt: meta?.generatedAt ?? '', clips: [] };
}
