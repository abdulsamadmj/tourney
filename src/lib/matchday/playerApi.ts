/**
 * Player module client (docs/design/MATCHDAY.md): match stats, the admin's player sign-in links and
 * the signed-in player's photo change. Cloudflare backend: the Worker routes in
 * worker/routes/players.ts. Demo / Supabase backends: computed locally from the data layer, with
 * the demo player of `?as=player` (AuthContext) standing in for a signed-in player.
 *
 * Links are bearer tokens: nothing here logs them.
 */
import { BACKEND } from '@/lib/backend';
import { del, get, post, postFile } from '@/lib/cloudflare/api';
import { dataService, demoMatchdayStore } from '@/lib/supabase/dataService';
import { compressImage } from '@/lib/media/compress';
import { tPath } from '@/lib/tournament/paths';
import type { Player } from '@/types/database.types';
import type { PlayerSession } from '@/types/tenancy';
import type { PlayerStats } from './contract';
import { computePlayerStats, type StatsEvent } from './stats';

const CLOUD = BACKEND === 'cloudflare';
const enc = encodeURIComponent;

/* ------------------------------------------------------------------ demo player session */

let demoPlayer: PlayerSession | null = null;

/** Demo / Supabase: the player AuthContext signed in with `?as=player` (null otherwise). */
export function setDemoPlayerSession(player: PlayerSession | null): void {
  demoPlayer = player;
}

export function demoPlayerSession(): PlayerSession | null {
  return demoPlayer;
}

/* ------------------------------------------------------------------ stats */

/** Stats from rows the data layer already has (demo / Supabase; also handy for tests). */
export async function localTournamentStats(tournamentId: string): Promise<PlayerStats[]> {
  const [matches, teams, players] = await Promise.all([
    dataService.getMatches(tournamentId),
    dataService.getTeams(tournamentId),
    dataService.getPlayers(tournamentId),
  ]);
  const events: StatsEvent[] = matches.flatMap(m => (m.events ?? []) as unknown as StatsEvent[]);
  const members = teams.flatMap(t => (t.members ?? []).map(m => ({ player_id: m.player_id, team_id: t.id })));
  // Demo: the captains' lineups decide appearances (starters, subs on) like on the Worker.
  const lineups = BACKEND === 'demo' ? demoMatchdayStore.lineupsOf(tournamentId) : [];
  return computePlayerStats({ matches, events, members, lineups, playerIds: players.map(p => p.id), positions: players });
}

/** Every player's match stats in a tournament (public). */
export async function getTournamentStats(tournamentId: string): Promise<PlayerStats[]> {
  if (CLOUD) return (await get<{ stats: PlayerStats[] }>(`/api/tournaments/${enc(tournamentId)}/player-stats`)).stats;
  return localTournamentStats(tournamentId);
}

/* ------------------------------------------------------------------ admin: sign-in links */

export interface PlayerLink {
  player_id: string;
  display_name: string;
  team_name: string | null;
  url: string;
  expires_at: string;
  /** 'captain' while the player captains their team (one person, one account: players.user_id). */
  kind?: 'player' | 'captain';
}

export interface PlayerLinkStatus {
  player_id: string;
  /** 'captain' while the player captains their team (players.is_captain). */
  kind?: 'player' | 'captain';
  active_sessions: number;
  invite: {
    state: 'active' | 'revoked' | 'expired';
    created_at: string;
    expires_at: string;
    last_used_at: string | null;
    use_count: number;
  } | null;
}

/** Demo stand-in for a link: opens the player's home as that player (`?as=player&player=`). */
function demoLink(player: Pick<Player, 'id' | 'full_name'>, slug: string, teamName: string | null): PlayerLink {
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  return {
    player_id: player.id,
    display_name: player.full_name,
    team_name: teamName,
    url: `${origin}${tPath(slug, '/me')}?as=player&player=${enc(player.id)}`,
    expires_at: new Date(Date.now() + 30 * 86_400_000).toISOString(),
  };
}

export const playerLinksApi = {
  /** Link status per player with an account (admin). Demo: none. */
  list: async (tournamentId: string): Promise<PlayerLinkStatus[]> =>
    CLOUD ? get<PlayerLinkStatus[]>(`/api/admin/player-links?tournament_id=${enc(tournamentId)}`) : [],
  /** A new sign-in link (the account is made on first use; earlier links keep working). */
  share: async (player: Pick<Player, 'id' | 'full_name'>, ctx: { slug: string; teamName: string | null }): Promise<PlayerLink> =>
    CLOUD ? post<PlayerLink>(`/api/admin/players/${enc(player.id)}/login-link`) : demoLink(player, ctx.slug, ctx.teamName),
  /** Every link stops working and the player is signed out everywhere. */
  revoke: async (playerId: string): Promise<{ revoked: number; sessions_ended: number }> =>
    CLOUD ? del<{ revoked: number; sessions_ended: number }>(`/api/admin/players/${enc(playerId)}/login-link`) : { revoked: 0, sessions_ended: 0 },
};

/* ------------------------------------------------------------------ player: own photo */

export interface PhotoChangeResult {
  photo_url: string;
  player: Player;
}

/**
 * The signed-in player's new photo: an already cropped square image (ChangePhotoDialog), resized
 * and re-encoded here like every player photo, then sent to POST /api/player/photo (Cloudflare).
 * The demo keeps it as a small data URL on the demo player only. Nothing else about the player is
 * ever sent.
 */
export async function uploadMyPhoto(file: Blob, onProgress?: (fraction: number) => void): Promise<PhotoChangeResult> {
  const asFile = file instanceof File ? file : new File([file], 'photo.jpg', { type: file.type || 'image/jpeg' });
  if (CLOUD) {
    onProgress?.(0);
    const image = await compressImage(asFile, 'photo');
    return postFile<PhotoChangeResult>('/api/player/photo', image.blob, (loaded, total) => onProgress?.(total ? loaded / total : 0));
  }
  const me = demoPlayer;
  if (!me) throw new Error('Sign in with your player link to change your photo.');
  const url = await dataService.uploadPlayerPhoto(asFile, me.tournament.id);
  const player = await dataService.updatePlayer(me.player_id, { photo_url: url });
  demoPlayer = { ...me, photo_url: url };
  onProgress?.(1);
  return { photo_url: url, player };
}
