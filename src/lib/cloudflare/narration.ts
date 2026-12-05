/**
 * Malayalam commentary admin calls (worker/routes/narration.ts). Clips and manifests are uploaded
 * by scripts/narration/sync.ts, or from the Settings panel (uploadClipBundle: a folder made by
 * `sync.ts --bundle`, uploaded with the owner's own session); the panel also flips the switch / credit. Cloudflare backend only: the demo and Supabase get NotSupported.
 */
import { BACKEND } from '@/lib/backend';
import { NotSupported } from '@/lib/tournament/errors';
import type { ClipManifest } from '@/lib/commentary/types';
import { api, get, patch } from './api';

export const narrationAvailable = BACKEND === 'cloudflare';

export interface NarrationSummary {
  voice: string;
  lang: string;
  enabled: boolean;
  credit: string;
  generatedAt: string;
  clips: number;
}

const base = (tournamentId: string) => `/api/admin/narration/${encodeURIComponent(tournamentId)}/manifest`;

/** The stored manifest (null: nothing synced yet). */
export async function getNarrationManifest(tournamentId: string): Promise<ClipManifest | null> {
  if (!narrationAvailable) throw new NotSupported('Malayalam commentary needs the Cloudflare backend.');
  return (await get<{ manifest: ClipManifest | null }>(base(tournamentId))).manifest;
}

export async function patchNarration(tournamentId: string, body: { enabled?: boolean; credit?: string }): Promise<NarrationSummary> {
  if (!narrationAvailable) throw new NotSupported('Malayalam commentary needs the Cloudflare backend.');
  return patch<NarrationSummary>(base(tournamentId), body);
}

/** A file picked from a bundle folder (the browser's File, with its folder-relative path). */
export interface BundleFile {
  name: string;
  path: string;
  blob: Blob;
}

/**
 * Upload a clip bundle made by `scripts/narration/sync.ts --bundle <dir>` (manifest.json plus
 * ml/<key>.<ext>): every clip the manifest lists (the server skips ones it already stores), then
 * the manifest. Clips go four at a time. The switch and credit stay as they are on the server.
 */
export async function uploadClipBundle(
  tournamentId: string,
  files: BundleFile[],
  onProgress?: (done: number, total: number) => void,
): Promise<{ clips: number; uploaded: number; skipped: number }> {
  if (!narrationAvailable) throw new NotSupported('Malayalam commentary needs the Cloudflare backend.');
  const manifestFile = files.find(f => f.name === 'manifest.json');
  if (!manifestFile) throw new Error('No manifest.json in that folder. Pick the folder made by sync.ts --bundle.');
  let manifest: ClipManifest;
  try {
    manifest = JSON.parse(await manifestFile.blob.text()) as ClipManifest;
  } catch {
    throw new Error('manifest.json is not valid JSON.');
  }
  if (!Array.isArray(manifest.clips) || manifest.clips.length === 0) throw new Error('The manifest lists no clips.');
  const byName = new Map(files.map(f => [f.name, f]));
  const wanted = manifest.clips.map(c => {
    const name = c.file.slice(c.file.lastIndexOf('/') + 1);
    const f = byName.get(name);
    if (!f) throw new Error(`Missing clip file ${name} in the folder.`);
    return { name, f };
  });
  const clipsBase = `/api/admin/narration/${encodeURIComponent(tournamentId)}/clips/`;
  let done = 0;
  let uploaded = 0;
  let skipped = 0;
  let next = 0;
  onProgress?.(0, wanted.length);
  const worker = async () => {
    while (next < wanted.length) {
      const { name, f } = wanted[next++];
      const type = name.endsWith('.mp3') ? 'audio/mpeg' : 'audio/ogg';
      const r = await api<{ stored: boolean }>('PUT', `${clipsBase}${encodeURIComponent(name)}`, new Blob([f.blob], { type }));
      if (r.stored) uploaded++;
      else skipped++;
      onProgress?.(++done, wanted.length);
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  const s = await api<{ clips: number }>('PUT', base(tournamentId), manifest);
  return { clips: s.clips, uploaded, skipped };
}
