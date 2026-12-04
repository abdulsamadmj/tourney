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
