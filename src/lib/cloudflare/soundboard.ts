/**
 * Soundboard API client (contract: src/lib/soundboard/types.ts, server: worker/routes/soundboard.ts).
 * The Cloudflare backend talks to the Worker; the offline demo answers from its local store
 * (dataService.ts, demoSoundboard) and delivers presses to the other tabs over a BroadcastChannel.
 * Supabase has no soundboard.
 */
import { BACKEND } from '@/lib/backend';
import { NotSupported } from '@/lib/tournament/errors';
import { demoSoundboard, subscribeDemoSfx } from '@/lib/supabase/dataService';
import type { TournamentSettings } from '@/types/database.types';
import { SOUND_MAX_BYTES, type SfxMessage, type SoundSearchResult, type SoundboardConfig } from '@/lib/soundboard/types';
import { get, patch, post, postFile } from './api';
import { subscribeSfx as subscribeRoomSfx } from './realtime';

export const soundboardAvailable = BACKEND === 'cloudflare' || BACKEND === 'demo';

const enc = encodeURIComponent;
const base = (tournamentId: string) => `/api/tournaments/${enc(tournamentId)}/soundboard`;

function unsupported(): never {
  throw new NotSupported('The soundboard needs the Cloudflare backend (or the offline demo).');
}

export interface StoredSound {
  /** Stored path (`/api/tournaments/<id>/soundboard/sounds/<sha1>.<ext>`; demo: a local URL). */
  url: string;
  bytes: number;
}

export interface PlayResult {
  ok: true;
  /** The press went to the big screen(s) (target is not 'console'). */
  broadcast: boolean;
  /** Screens it reached (the demo: 1 when the BroadcastChannel exists). */
  sent: number;
}

/** myinstants search (empty query: trending). */
export async function searchSounds(q: string, page = 1): Promise<SoundSearchResult> {
  if (BACKEND === 'demo') return demoSoundboard.search(q, page);
  if (BACKEND !== 'cloudflare') unsupported();
  const qs = new URLSearchParams({ q, page: String(page) });
  return get<SoundSearchResult>(`/api/soundboard/search?${qs}`);
}

/** Copy a myinstants sound into this tournament's storage. */
export async function importSound(tournamentId: string, url: string): Promise<StoredSound> {
  if (BACKEND === 'demo') return demoSoundboard.importSound(tournamentId, url);
  if (BACKEND !== 'cloudflare') unsupported();
  return post<StoredSound>(`${base(tournamentId)}/import`, { url });
}

/** Upload a picked file (raw body, `type` audio/mpeg | audio/ogg | audio/wav, at most 1 MB). */
export async function uploadSound(tournamentId: string, file: Blob, type: string, onProgress?: (loaded: number, total: number) => void): Promise<StoredSound> {
  if (file.size > SOUND_MAX_BYTES) throw new Error(`Sounds are at most ${SOUND_MAX_BYTES >= 1_000_000 ? `${SOUND_MAX_BYTES / 1_000_000} MB` : `${Math.round(SOUND_MAX_BYTES / 1000)} KB`}. Trim the clip and try again.`);
  if (BACKEND === 'demo') return demoSoundboard.uploadSound(tournamentId, file, type);
  if (BACKEND !== 'cloudflare') unsupported();
  return postFile<StoredSound>(`${base(tournamentId)}/sounds`, new Blob([file], { type }), onProgress);
}

/** Save the whole board (settings PATCH `{ soundboard }`); answers the updated settings. */
export async function saveSoundboard(tournamentId: string, config: SoundboardConfig): Promise<TournamentSettings> {
  if (BACKEND === 'demo') return demoSoundboard.save(tournamentId, config);
  if (BACKEND !== 'cloudflare') unsupported();
  return patch<TournamentSettings>(`/api/tournaments/${enc(tournamentId)}/settings`, { soundboard: config });
}

/** Press a pad of the saved board: the server sends it to the big screen(s) unless the target is 'console'. */
export async function playPad(tournamentId: string, padId: string): Promise<PlayResult> {
  if (BACKEND === 'demo') return demoSoundboard.play(tournamentId, padId);
  if (BACKEND !== 'cloudflare') unsupported();
  return post<PlayResult>(`${base(tournamentId)}/play`, { pad_id: padId });
}

/** Soundboard presses for screens that show the stage (fresh ones only). Returns the unsubscribe function. */
export function subscribeSoundboardSfx(tournamentId: string, onSfx: (msg: SfxMessage) => void): () => void {
  if (BACKEND === 'cloudflare') return subscribeRoomSfx(tournamentId, onSfx);
  if (BACKEND === 'demo') return subscribeDemoSfx(tournamentId, onSfx);
  return () => {};
}
