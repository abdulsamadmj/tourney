/**
 * A team's captain in API answers (migration 0021, docs/design/CAPTAIN_AS_PLAYER.md): a captain is
 * only a player with players.is_captain on the team's squad. Teams have no captain column; the
 * Worker (and the demo store) add the derived `captain_player_id` and `captain_user_id` (that
 * player's sign-in account, null while they have none).
 */
import type { Team } from '@/types/database.types';

type CaptainFields = Pick<Team, 'captain_player_id' | 'captain_user_id'>;

/** The team has a captain (a flagged squad player). */
export const teamHasCaptain = (team: CaptainFields | null | undefined): boolean => !!(team?.captain_player_id ?? team?.captain_user_id);

/**
 * Id for the captain link routes (/api/admin/captains/:id/...): the captain's account, else their
 * player (the Worker makes the account when it first makes a link). Null with no captain.
 */
export const captainLinkKey = (team: CaptainFields | null | undefined): string | null => team?.captain_user_id ?? team?.captain_player_id ?? null;

type MemberLike = { player_id: string; assignment_type?: string | null; player?: { is_captain?: boolean | null } | null };

/**
 * This squad member is the team's captain. The team's derived `captain_player_id` decides when it
 * is known (a squad player made captain later, a replaced captain); else the player's own
 * `is_captain`, else the old `assignment_type: 'captain'` (only set when a captain was added from
 * outside the squad, so it can be stale: never the first choice).
 */
export function isCaptainMember(m: MemberLike, team?: Pick<Team, 'captain_player_id'> | null): boolean {
  if (team && team.captain_player_id !== undefined) return team.captain_player_id === m.player_id;
  return !!m.player?.is_captain || m.assignment_type === 'captain';
}

/**
 * Members for display with the captain marked as the screens expect (`assignment_type: 'captain'`
 * on the true captain; a stale 'captain' becomes 'pre_registered'). Display only: spend and
 * acquisition logic must keep using the stored members.
 */
export function markCaptain<M extends MemberLike>(members: readonly M[], team?: Pick<Team, 'captain_player_id'> | null): M[] {
  return members.map(m => {
    const cap = isCaptainMember(m, team);
    if (cap && m.assignment_type !== 'captain') return { ...m, assignment_type: 'captain' };
    if (!cap && m.assignment_type === 'captain') return { ...m, assignment_type: 'pre_registered' };
    return m;
  });
}

/** The team's captain is this player. */
export const isTeamCaptain = (team: Pick<Team, 'captain_player_id'> | null | undefined, playerId: string | null | undefined, player?: { is_captain?: boolean | null } | null): boolean =>
  !!playerId && (team?.captain_player_id ? team.captain_player_id === playerId : !!player?.is_captain);
