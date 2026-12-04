/**
 * Malayalam commentary admin calls (worker/routes/narration.ts). Clips and manifests are uploaded
 * by scripts/narration/sync.ts; the Settings panel only reads the status and flips the switch /
 * credit. Cloudflare backend only: the demo and Supabase get NotSupported.
 */
import { BACKEND } from '@/lib/backend';
import { NotSupported } from '@/lib/tournament/errors';
import type { ClipManifest } from '@/lib/commentary/types';
import { get, patch } from './api';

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
