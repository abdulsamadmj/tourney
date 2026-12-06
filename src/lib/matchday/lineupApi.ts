/**
 * Captain lineups client (contract: src/lib/matchday/contract.ts MatchLineups / LineupInput; server:
 * worker/routes/lineups.ts). The Cloudflare backend talks to the Worker; the offline demo answers
 * from its local store (lineupDemo.ts). Supabase has no lineups. Changes reach screens through the
 * `matches` topic (dataService.subscribeLiveMatches).
 */
import { BACKEND } from '@/lib/backend';
import { NotSupported } from '@/lib/tournament/errors';
import { api, get } from '@/lib/cloudflare/api';
import type { Lineup, LineupInput, MatchLineups } from './contract';
import { demoGetLineups, demoSaveLineup } from './lineupDemo';

export const lineupsAvailable = BACKEND === 'cloudflare' || BACKEND === 'demo';

const enc = encodeURIComponent;

/** Both teams' lineups of a match (null for a team that has not set one) and both squads. */
export async function getMatchLineups(matchId: string): Promise<MatchLineups> {
  if (BACKEND === 'demo') return demoGetLineups(matchId);
  if (BACKEND !== 'cloudflare') throw new NotSupported('Lineups need the live site.');
  return get<MatchLineups>(`/api/matches/${enc(matchId)}/lineups`);
}

/** Save one team's whole lineup (that team's captain or an admin). */
export async function saveMatchLineup(matchId: string, teamId: string, input: LineupInput): Promise<Lineup> {
  if (BACKEND === 'demo') return demoSaveLineup(matchId, teamId, input);
  if (BACKEND !== 'cloudflare') throw new NotSupported('Lineups need the live site.');
  return api<Lineup>('PUT', `/api/matches/${enc(matchId)}/lineups/${enc(teamId)}`, input);
}
