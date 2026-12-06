/**
 * Demo only: default lineups for the seeded tournament, so the live match board shows both teams on
 * the pitch out of the box (docs/design/MATCHDAY.md). When fixtures appear (a draw ends, a knockout
 * result fills the next match), every team of a scheduled match without a lineup gets the lineup
 * editor's "Use my squad" auto-fill. Captains can change it like any lineup; nothing is overwritten.
 */
import type { Match, Player, TeamMember } from '@/types/database.types';
import { autoFill } from '@/features/matchday/lineup/editorModel';
import type { Lineup } from './contract';

/** Marks the lineups this module made (Lineup.updated_by). */
export const DEMO_DEFAULT_LINEUP_BY = 'demo-default';

interface Slice {
  matches: Match[];
  players: Player[];
  teamMembers: TeamMember[];
  lineups?: Lineup[];
  settings: { players_on_field?: number | null };
}

/** Adds the missing default lineups in place; true when any was added. */
export function addDefaultLineups(s: Slice, now = new Date().toISOString()): boolean {
  const onField = s.settings.players_on_field ?? 7;
  const players = new Map(s.players.map(p => [p.id, p]));
  const have = new Set((s.lineups ?? []).map(l => `${l.match_id}:${l.team_id}`));
  const added: Lineup[] = [];
  for (const m of s.matches) {
    if (m.status !== 'scheduled') continue;
    for (const teamId of [m.home_team_id, m.away_team_id]) {
      if (!teamId || have.has(`${m.id}:${teamId}`)) continue;
      const squad = s.teamMembers
        .filter(tm => tm.team_id === teamId)
        .map(tm => ({ tm, p: players.get(tm.player_id) ?? tm.player }))
        .filter(x => !!x.p)
        .map(({ tm, p }) => ({ player_id: tm.player_id, name: p!.full_name, position: p!.position ?? null, assignment_type: tm.assignment_type }));
      if (!squad.length) continue;
      added.push({ match_id: m.id, team_id: teamId, ...autoFill(squad, onField), updated_at: now, updated_by: DEMO_DEFAULT_LINEUP_BY });
      have.add(`${m.id}:${teamId}`);
    }
  }
  if (!added.length) return false;
  s.lineups = [...(s.lineups ?? []), ...added];
  return true;
}
