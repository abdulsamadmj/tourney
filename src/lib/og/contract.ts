/**
 * Per-tournament Open Graph images (docs/design/LINK_PREVIEWS.md, WP2): the shared contract of the
 * Worker (worker/routes/og.ts: upload + serving), the page metadata resolver (WP1) and the admin's
 * browser that renders the cards (src/features/og/**). Pure, no DOM, no Worker globals.
 *
 * Stored images: R2 `og/<tournamentId>/<kind>.png` (PNG or JPEG bytes, see `type`), described by
 * `tournament_settings.extra_settings.og[kind]` (an OgEntry). Served at `/og/t/<slug>/<kind>.png?v=<hash>`.
 */

export const OG_KINDS = ['tournament', 'auction', 'wrapped', 'replay', 'fund'] as const;
export type OgKind = (typeof OG_KINDS)[number];

/** Every platform's large card: 1.91:1. */
export const OG_W = 1200;
export const OG_H = 630;
/** Largest accepted upload. */
export const OG_MAX_BYTES = 400 * 1024;
/** WhatsApp ignores images over ~300 KB: the client re-encodes as JPEG above this. */
export const OG_TARGET_BYTES = 300 * 1024;
export const OG_JPEG_QUALITY = 0.88;
/** `summary` (wrapped only): one line for the page description. */
export const OG_SUMMARY_MAX = 160;
/** Key inside `tournament_settings.extra_settings`. */
export const OG_SETTINGS_KEY = 'og';
/** The `inputs` hash the client sends (src/lib/og/inputs.ts makes 16 hex chars). */
export const OG_INPUTS_RE = /^[0-9a-f]{8,64}$/;
export const OG_HASH_RE = /^[0-9a-f]{40}$/;

export type OgImageType = 'png' | 'jpeg';
export const OG_CONTENT_TYPES: Record<OgImageType, string> = { png: 'image/png', jpeg: 'image/jpeg' };

export interface OgEntry {
  /** sha1 hex of the stored bytes; the `?v=` of the URL. */
  hash: string;
  /** Hash of what the card was drawn from (opaque; compared by the admin's browser only). */
  inputs: string;
  /** ISO time of the upload. */
  at: string;
  type: OgImageType;
  /** `wrapped` only: e.g. "Rahul Raj K to Switch FC for 540 · Switch FC spent 940". */
  summary?: string;
}

export type OgMap = Partial<Record<OgKind, OgEntry>>;

export const isOgKind = (v: unknown): v is OgKind => typeof v === 'string' && (OG_KINDS as readonly string[]).includes(v);

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** One stored entry, or null when missing / malformed. */
export function ogEntryOf(v: unknown): OgEntry | null {
  if (!isObj(v)) return null;
  if (typeof v.hash !== 'string' || !OG_HASH_RE.test(v.hash)) return null;
  if (typeof v.inputs !== 'string' || !OG_INPUTS_RE.test(v.inputs)) return null;
  const type: OgImageType = v.type === 'jpeg' ? 'jpeg' : 'png';
  const out: OgEntry = { hash: v.hash, inputs: v.inputs, at: typeof v.at === 'string' ? v.at : '', type };
  if (typeof v.summary === 'string' && v.summary) out.summary = v.summary.slice(0, OG_SUMMARY_MAX);
  return out;
}

/** The og map of a settings row (`{ extra_settings }`) or of the raw `og` value. Malformed entries are dropped. */
export function ogMapOf(raw: unknown): OgMap {
  const out: OgMap = {};
  if (!isObj(raw)) return out;
  for (const kind of OG_KINDS) {
    const e = ogEntryOf(raw[kind]);
    if (e) out[kind] = e;
  }
  return out;
}

export function ogOfSettings(settings: { extra_settings?: unknown } | null | undefined): OgMap {
  const extra = settings?.extra_settings;
  return isObj(extra) ? ogMapOf(extra[OG_SETTINGS_KEY]) : {};
}

export const ogObjectKey = (tournamentId: string, kind: OgKind) => `og/${tournamentId}/${kind}.png`;

/** `/og/t/<slug>/<kind>.png?v=<hash or 0>` (what the page meta points at). */
export function ogImagePath(slug: string, kind: OgKind, entry?: Pick<OgEntry, 'hash'> | null): string {
  return `/og/t/${encodeURIComponent(slug)}/${kind}.png?v=${entry?.hash ?? '0'}`;
}

/** Whether a `?v=` names the stored hash (the full hash, or a prefix of at least 8 characters). */
export function versionMatches(v: string | null, hash: string): boolean {
  return !!v && v.length >= 8 && v.length <= 40 && hash.startsWith(v.toLowerCase());
}

/**
 * The wrapped `summary` from an upload: trimmed, control characters and runs of spaces collapsed;
 * null when absent or empty; `{ error }` when too long.
 */
export function parseOgSummary(raw: unknown): string | null | { error: string } {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== 'string') return { error: 'summary must be text' };
  // eslint-disable-next-line no-control-regex
  const s = raw.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!s) return null;
  if ([...s].length > OG_SUMMARY_MAX) return { error: `summary must be at most ${OG_SUMMARY_MAX} characters` };
  return s;
}

export interface SniffedImage {
  type: OgImageType;
  width: number;
  height: number;
}

const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/**
 * PNG (dimensions from IHDR) or baseline / progressive JPEG (dimensions from the first SOF
 * segment); null for anything else or a truncated header.
 */
export function sniffOgImage(b: Uint8Array): SniffedImage | null {
  if (b.length >= 24 && PNG_SIG.every((x, i) => b[i] === x)) {
    // length 13, "IHDR", width, height (big-endian)
    if (b[12] !== 0x49 || b[13] !== 0x48 || b[14] !== 0x44 || b[15] !== 0x52) return null;
    const u32 = (o: number) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
    return { type: 'png', width: u32(16), height: u32(20) };
  }
  if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) {
    let i = 2;
    while (i + 3 < b.length) {
      if (b[i] !== 0xff) return null;
      let marker = b[i + 1];
      // fill bytes
      while (marker === 0xff && i + 2 < b.length) {
        i++;
        marker = b[i + 1];
      }
      i += 2;
      // standalone markers: no length
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) continue;
      if (marker === 0xd9 || marker === 0xda) return null; // end of image / start of scan before any SOF
      if (i + 1 >= b.length) return null;
      const len = (b[i] << 8) | b[i + 1];
      if (len < 2) return null;
      const isSof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
      if (isSof) {
        if (i + 6 >= b.length) return null;
        return { type: 'jpeg', height: (b[i + 3] << 8) | b[i + 4], width: (b[i + 5] << 8) | b[i + 6] };
      }
      i += len;
    }
  }
  return null;
}
