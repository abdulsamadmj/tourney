/**
 * Auction Wrapped music settings client (server: worker/routes/wrapped.ts; settings validated by
 * src/lib/tournament/wrappedSettings.ts). The Cloudflare backend stores uploads in R2; the offline
 * demo has no uploads (built-in music or off only).
 */
import { BACKEND } from '@/lib/backend';
import { API_BASE, postFile } from '@/lib/cloudflare/api';
import { NotSupported } from '@/lib/tournament/errors';
import { dataService } from '@/lib/supabase/dataService';
import { WRAPPED_SETTINGS_KEY, WRAPPED_TRACK_MAX_BYTES, type WrappedSettings } from '@/lib/tournament/wrappedSettings';
import type { TournamentSettings } from '@/types/database.types';

export const wrappedUploadAvailable = BACKEND === 'cloudflare';

const TYPES: Record<string, string> = { mp3: 'audio/mpeg', ogg: 'audio/ogg', oga: 'audio/ogg', m4a: 'audio/mp4', mp4: 'audio/mp4', aac: 'audio/mp4', wav: 'audio/wav' };
export const WRAPPED_TRACK_ACCEPT = '.mp3,.ogg,.m4a,.wav,audio/mpeg,audio/ogg,audio/mp4,audio/x-m4a,audio/wav';

/** The content type sent for a picked file (by extension, else its own type); null when it is not one we take. */
export function trackType(file: { name: string; type: string }): string | null {
  const ext = file.name.toLowerCase().split('.').pop() ?? '';
  if (TYPES[ext]) return TYPES[ext];
  if (/^audio\/(mpeg|mp3|ogg|mp4|x-m4a|aac|wav|x-wav|wave)$/.test(file.type)) return file.type.replace('x-m4a', 'mp4').replace('mp3', 'mpeg');
  return null;
}

/** Upload the admin's track (raw body). Answers its stored url (a path on the API). */
export async function uploadWrappedTrack(
  tournamentId: string,
  file: File,
  onProgress?: (loaded: number, total: number) => void,
): Promise<{ url: string; bytes: number }> {
  if (file.size > WRAPPED_TRACK_MAX_BYTES) throw new Error(`Tracks are at most ${WRAPPED_TRACK_MAX_BYTES / 1_000_000} MB. Pick a shorter or smaller file.`);
  const type = trackType(file);
  if (!type) throw new Error('Pick an MP3, Ogg, M4A or WAV file.');
  if (!wrappedUploadAvailable) throw new NotSupported('Uploading your own track needs the live server; the offline demo plays the built-in music.');
  return postFile(`/api/tournaments/${encodeURIComponent(tournamentId)}/wrapped/music`, new Blob([file], { type }), onProgress);
}

/** Save the Wrapped settings (merged into extra_settings). Answers the updated settings. */
export function saveWrappedSettings(tournamentId: string, value: WrappedSettings): Promise<TournamentSettings> {
  return dataService.updateTournamentSettings(tournamentId, { extra_settings: { [WRAPPED_SETTINGS_KEY]: value } } as Partial<TournamentSettings>);
}

/** A stored track path as a playable URL (the API may live on another origin). */
export const trackSrc = (url: string) => (/^https?:/i.test(url) ? url : `${API_BASE}${url}`);
