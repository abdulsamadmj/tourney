/**
 * The tournament's commentary clip manifest (GET /api/tournaments/:id/narration, worker/routes/narration.ts):
 * fetch, light shape check, and the index the player looks parts up in. Pure apart from `fetch`.
 */
import { API_BASE } from '@/lib/cloudflare/api';
import { normaliseText, type ClipEntry, type ClipManifest, type SpokenNames, type VoiceRef } from '@/lib/commentary/types';

/** Lookup id of one clip part: the reference recording and the normalised text (the voice is the manifest's). */
export const partId = (ref: VoiceRef, text: string) => `${ref}|${normaliseText(text)}`;

export const manifestUrl = (tournamentId: string, base = API_BASE) => `${base}/api/tournaments/${encodeURIComponent(tournamentId)}/narration`;

/** URL of a manifest entry's clip (`ml/<key>.opus` -> .../narration/clips/<key>.opus). */
export const clipUrl = (tournamentId: string, entry: Pick<ClipEntry, 'file'>, base = API_BASE) =>
  `${manifestUrl(tournamentId, base)}/clips/${entry.file.slice(entry.file.lastIndexOf('/') + 1)}`;

const REFS: readonly string[] = ['calm', 'rising', 'peak'];

/** The manifest if it has the ClipManifest shape (entries that do not are dropped), else null. */
export function parseClipManifest(raw: unknown): ClipManifest | null {
  if (!raw || typeof raw !== 'object') return null;
  const m = raw as Partial<ClipManifest>;
  if (m.version !== 1 || (m.lang !== 'ml' && m.lang !== 'en') || typeof m.voice !== 'string' || typeof m.enabled !== 'boolean' || !Array.isArray(m.clips)) return null;
  const clips = m.clips.filter(
    (c): c is ClipEntry =>
      !!c &&
      typeof c.key === 'string' &&
      typeof c.text === 'string' &&
      REFS.includes(c.ref) &&
      typeof c.file === 'string' &&
      /^[a-z]{2}\/[0-9a-f]{40}\.(opus|mp3)$/.test(c.file) &&
      typeof c.ms === 'number',
  );
  const spoken = parseSpokenNames(m.spoken);
  return {
    version: 1,
    lang: m.lang,
    voice: m.voice,
    enabled: m.enabled,
    credit: typeof m.credit === 'string' ? m.credit : '',
    generatedAt: typeof m.generatedAt === 'string' ? m.generatedAt : '',
    clips,
    ...(spoken ? { spoken } : {}),
  };
}

/** The manifest's name spellings (string entries only), null when absent or malformed. */
export function parseSpokenNames(raw: unknown): SpokenNames | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const out: SpokenNames = {};
  for (const k of ['teams', 'players', 'orgs'] as const) {
    const m = (raw as Record<string, unknown>)[k];
    if (!m || typeof m !== 'object' || Array.isArray(m)) continue;
    const map: Record<string, string> = {};
    for (const [key, v] of Object.entries(m as Record<string, unknown>)) if (typeof v === 'string' && v.trim()) map[key] = v;
    out[k] = map;
  }
  return Object.keys(out).length ? out : null;
}

/** partId -> entry. */
export function indexClips(m: ClipManifest): Map<string, ClipEntry> {
  const map = new Map<string, ClipEntry>();
  for (const c of m.clips) map.set(partId(c.ref, c.text), c);
  return map;
}

export type ManifestResult = { state: 'ready'; manifest: ClipManifest } | { state: 'missing' } | { state: 'error'; error: string };

/**
 * Where a clip library reads its manifest and clips from. Default: the tournament's narration API
 * (`fetchClipManifest` / `clipUrl`). The offline demo uses static files instead (`staticNarrationSource`).
 */
export interface NarrationSource {
  manifestUrl: string;
  clipUrl(entry: Pick<ClipEntry, 'file'>): string;
  /** Treat the manifest as switched on (a static bundle has no owner switch). */
  forceEnabled?: boolean;
  /** Stage credit when the manifest has none (`sync.ts --credit` sets one). */
  defaultCredit?: string;
}

/** Stage credit of a static demo bundle made without `--credit`. */
export const DEMO_DEFAULT_CREDIT = 'Malayalam commentary · demo';

/**
 * A bundle made by `scripts/narration/sync.ts --bundle <dir>` served as static files under `base`
 * (`<base>manifest.json`, clips at `<base>ml/<key>.opus`): the offline demo's commentary
 * (DEMO.md in scripts/narration). The manifest counts as switched on; without a credit it gets
 * DEMO_DEFAULT_CREDIT.
 */
export function staticNarrationSource(base: string): NarrationSource {
  const root = base.endsWith('/') ? base : `${base}/`;
  return { manifestUrl: `${root}manifest.json`, clipUrl: entry => `${root}${entry.file}`, forceEnabled: true, defaultCredit: DEMO_DEFAULT_CREDIT };
}

/**
 * GET a static bundle's manifest. Anything that is not a manifest (404, an SPA fallback page, bad
 * JSON, a network error) is 'missing': the demo then narrates in English, exactly as without it.
 */
export async function fetchSourceManifest(source: NarrationSource, fetchImpl: typeof fetch = fetch): Promise<ManifestResult> {
  try {
    const res = await fetchImpl(source.manifestUrl, { credentials: 'same-origin' });
    if (!res.ok) return { state: 'missing' };
    const m = parseClipManifest(await res.json());
    if (!m) return { state: 'missing' };
    const credit = m.credit.trim() ? m.credit : source.defaultCredit ?? '';
    return { state: 'ready', manifest: { ...m, enabled: source.forceEnabled ? true : m.enabled, credit } };
  } catch {
    return { state: 'missing' };
  }
}

/** GET the manifest: 'missing' when the tournament has none (404) or the response is not a manifest. */
export async function fetchClipManifest(tournamentId: string, fetchImpl: typeof fetch = fetch, base = API_BASE): Promise<ManifestResult> {
  try {
    const res = await fetchImpl(manifestUrl(tournamentId, base), { credentials: 'include' });
    if (res.status === 404) return { state: 'missing' };
    if (!res.ok) return { state: 'error', error: `HTTP ${res.status}` };
    const m = parseClipManifest(await res.json());
    return m ? { state: 'ready', manifest: m } : { state: 'missing' };
  } catch (e) {
    return { state: 'error', error: (e as Error).message };
  }
}
