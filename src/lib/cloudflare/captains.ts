/** Admin captain + invite-link calls (Cloudflare backend). */
import type { InviteLink } from '@/lib/import/types';
import { del, get, patch, post } from './api';

export type { InviteLink };
export type InviteState = 'active' | 'revoked' | 'expired';

export interface CaptainListItem {
  id: string;
  /** The linked player's name (migration 0020), else the account's. */
  display_name: string;
  /** The captain's player (players.user_id = id), or null for an account not linked to a player. */
  player_id: string | null;
  email: string | null;
  /**
   * WhatsApp number, normalised (src/lib/phone.ts): the linked player's phone (one number). Admin-only:
   * never in a public answer.
   */
  phone: string | null;
  team_id: string | null;
  team_name: string | null;
  team_slug: string | null;
  active_sessions: number;
  invite: {
    id: string;
    state: InviteState;
    created_at: string;
    expires_at: string;
    revoked_at: string | null;
    last_used_at: string | null;
    use_count: number;
  } | null;
}

const enc = encodeURIComponent;

export const captainsApi = {
  /**
   * Captains of one tournament. The argument becomes required once every caller passes it
   * (WP5: `captainsApi.list(tournament.id)`); the Worker requires ?tournament_id= after WP1.
   */
  list: (tournamentId?: string) =>
    get<CaptainListItem[]>(`/api/admin/captains${tournamentId ? `?tournament_id=${enc(tournamentId)}` : ''}`),
  create: (input: { team_id: string; display_name: string; email?: string; phone?: string }) => post<InviteLink>('/api/admin/captains', input),
  /** The captain's WhatsApp number (normalised by the Worker; null or '' clears it). */
  setPhone: (captainId: string, phone: string | null) =>
    patch<Omit<CaptainListItem, 'active_sessions' | 'invite'>>(`/api/admin/captains/${enc(captainId)}`, { phone }),
  regenerate: (captainId: string) => post<InviteLink>(`/api/admin/captains/${enc(captainId)}/invite`),
  /** One more link without signing anyone out (the auction console's share button). */
  share: (captainId: string) => post<InviteLink>(`/api/admin/captains/${enc(captainId)}/invite/share`),
  revoke: (captainId: string) => del<{ success: boolean; revoked: number; sessions_ended: number }>(`/api/admin/captains/${enc(captainId)}/invite`),
  regenerateAll: (tournamentId: string) => post<InviteLink[]>('/api/admin/invites/regenerate', { tournament_id: tournamentId }),
};
