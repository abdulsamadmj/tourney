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
