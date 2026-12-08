/**
 * Captain lineups in the offline demo store: the same answers and rules as the Worker
 * (worker/routes/lineups.ts, src/lib/matchday/lineup.ts), saved in the tournament's slice.
 * The demo admin / co-admin edit any lineup; the demo captain (`?as=captain`) their own team's.
 */
import { LocalDemoError, demoMatchdayStore } from '@/lib/supabase/dataService';
import type { Lineup, LineupPlayer, MatchLineups } from './contract';
import { checkLineupInput, isLineupLocked, lineupForSquad } from './lineup';

const DEFAULT_ON_FIELD = 7;

function sliceOf(matchId: string) {
  const s = demoMatchdayStore.sliceOfMatch(matchId);
  if (!s) throw new LocalDemoError(404, 'not_found', 'Match not found');
  return { s, m: s.matches.find(x => x.id === matchId)! };
}

type Slice = NonNullable<ReturnType<typeof demoMatchdayStore.sliceOfMatch>>;

function squads(s: Slice, teamIds: (string | null)[]): Record<string, LineupPlayer> {
  const out: Record<string, LineupPlayer> = {};
  const byId = new Map(s.players.map(p => [p.id, p]));
  for (const tm of s.teamMembers) {
    if (!tm.team_id || !teamIds.includes(tm.team_id)) continue;
    const p = byId.get(tm.player_id);
    if (!p) continue;
    out[p.id] = {
      id: p.id,
      team_id: tm.team_id,
      name: p.full_name,
      nickname: p.nickname ?? null,
      photo_url: p.photo_url ?? null,
      position: p.position ?? null,
      jersey_number: tm.jersey_number ?? p.player_number ?? null,
    };
  }
  return out;
}

export function demoGetLineups(matchId: string): MatchLineups {
  const { s, m } = sliceOf(matchId);
  const players = squads(s, [m.home_team_id, m.away_team_id]);
  const side = (teamId: string | null): Lineup | null => {
    const l = teamId ? (s.lineups ?? []).find(x => x.match_id === matchId && x.team_id === teamId) : undefined;
    if (!l) return null;
    return lineupForSquad(structuredClone(l), Object.values(players).filter(p => p.team_id === teamId).map(p => p.id));
  };
  return {
    match_id: m.id,
    status: m.status,
    locked: isLineupLocked(m.status),
    players_on_field: s.settings.players_on_field ?? DEFAULT_ON_FIELD,
    home_team_id: m.home_team_id,
    away_team_id: m.away_team_id,
    home: side(m.home_team_id),
    away: side(m.away_team_id),
    players,
  };
}

export function demoSaveLineup(matchId: string, teamId: string, body: unknown): Lineup {
  const account = demoMatchdayStore.account();
  if (!account) throw new LocalDemoError(401, 'unauthorized', 'Sign in required');
  const { s, m } = sliceOf(matchId);
  if (teamId !== m.home_team_id && teamId !== m.away_team_id) throw new LocalDemoError(404, 'not_found', 'That team is not playing in this match.');
  if (!account.organiser) {
    // A captain is a player (0021): the account's player is flagged on this team's squad.
    const me = s.players.find(p => p.user_id === account.userId && p.is_captain);
    if (!me || !s.teamMembers.some(m => m.team_id === teamId && m.player_id === me.id)) throw new LocalDemoError(403, 'forbidden', 'You can only set your own team’s lineup.');
    if (isLineupLocked(m.status)) throw new LocalDemoError(409, 'lineup_locked', 'This match is over: its lineups are locked.');
  }
  const squad = s.teamMembers.filter(tm => tm.team_id === teamId).map(tm => tm.player_id);
  const checked = checkLineupInput(body, { squad, maxStarters: s.settings.players_on_field ?? DEFAULT_ON_FIELD });
  if (!checked.ok) throw new LocalDemoError(checked.error.status, checked.error.code, checked.error.message);
  const saved: Lineup = { match_id: matchId, team_id: teamId, ...checked.value, updated_at: new Date().toISOString(), updated_by: account.userId };
  const kept = (s.lineups ?? []).filter(l => !(l.match_id === matchId && l.team_id === teamId) && s.matches.some(x => x.id === l.match_id));
  s.lineups = [...kept, saved];
  demoMatchdayStore.save(s);
  return structuredClone(saved);
}
