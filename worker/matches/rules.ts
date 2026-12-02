/**
 * Match rules: winner resolution (finalize_match), score effect of events, and the
 * sequential single-turf fixture generator (ported from the dataService demo path).
 * Pure functions; unit-tested in worker/__tests__/matches.test.ts.
 */

export interface MatchSides {
  home_team_id: string | null;
  away_team_id: string | null;
}

/** finalize_match: explicit winner if given, else the higher score; a draw has no winner. */
export function decideWinner(match: MatchSides, homeScore: number, awayScore: number, explicitWinner?: string | null): string | null {
  if (explicitWinner) return explicitWinner;
  if (homeScore > awayScore) return match.home_team_id;
  if (awayScore > homeScore) return match.away_team_id;
  return null;
}

/**
 * Score change when an event is logged (the scorer UI promises "event recorded and match
 * score updated"): goal / penalty goal count for the event's team, an own goal for the
 * other side, cards and substitutions change nothing.
 */
export function scoreDelta(match: MatchSides, eventType: string, teamId: string): { home: number; away: number } {
  const side = teamId === match.home_team_id ? 'home' : teamId === match.away_team_id ? 'away' : null;
  if (!side) return { home: 0, away: 0 };
  if (eventType === 'goal' || eventType === 'penalty_goal') return side === 'home' ? { home: 1, away: 0 } : { home: 0, away: 1 };
  if (eventType === 'own_goal') return side === 'home' ? { home: 0, away: 1 } : { home: 1, away: 0 };
  return { home: 0, away: 0 };
}

export type Format = 'round_robin' | 'group_knockout' | 'straight_knockout';

export interface FixtureTeam {
  id: string;
}

export interface GeneratedMatch {
  id: string;
  group_key: 'A' | 'B' | null;
  home_team_id: string | null;
  away_team_id: string | null;
  stage: 'group' | 'semi_final' | 'final';
  match_number: number;
  scheduled_at: string;
  venue: string;
  is_knockout: boolean;
  next_match_id: string | null;
  next_match_slot: 'home' | 'away' | null;
}

export interface GeneratedFixtures {
  /** Group draw for group_knockout (A = even-indexed teams, B = odd-indexed). */
  groups: { key: 'A' | 'B'; teamIds: string[] }[];
  matches: GeneratedMatch[];
}

/**
 * Sequential single-turf schedule: every match gets the next slot of
 * (duration + break) minutes. Same pairing and numbering as the demo generator.
 * Teams are expected in name order. `straight_knockout` is not generated (the demo
 * generator produced nothing for it either); callers reject an empty result.
 */
export function generateFixtures(
  teams: FixtureTeam[],
  format: Format,
  start: Date,
  matchDurationMinutes: number,
  breakMinutes: number,
  venue: string,
  newId: () => string,
): GeneratedFixtures {
  const slotMs = (matchDurationMinutes + breakMinutes) * 60_000;
  let t = start.getTime();
  let n = 1;
  const matches: GeneratedMatch[] = [];
  const groups: GeneratedFixtures['groups'] = [];

  const roundRobin = (list: FixtureTeam[], group: 'A' | 'B' | null) => {
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        matches.push({
          id: newId(),
          group_key: group,
          home_team_id: list[i].id,
          away_team_id: list[j].id,
          stage: 'group',
          match_number: n++,
          scheduled_at: new Date(t).toISOString(),
          venue,
          is_knockout: false,
          next_match_id: null,
          next_match_slot: null,
        });
        t += slotMs;
      }
    }
  };

  if (format === 'round_robin') {
    roundRobin(teams, null);
  } else if (format === 'group_knockout') {
    const a = teams.filter((_, i) => i % 2 === 0);
    const b = teams.filter((_, i) => i % 2 !== 0);
    groups.push({ key: 'A', teamIds: a.map(x => x.id) }, { key: 'B', teamIds: b.map(x => x.id) });
    roundRobin(a, 'A');
    roundRobin(b, 'B');

    const finalId = newId();
    const final: GeneratedMatch = {
      id: finalId,
      group_key: null,
      home_team_id: null,
      away_team_id: null,
      stage: 'final',
      match_number: n + 2,
      scheduled_at: new Date(t + slotMs * 2).toISOString(),
      venue,
      is_knockout: true,
      next_match_id: null,
      next_match_slot: null,
    };
    // Semi 1: winner A vs runner-up B. Semi 2: winner B vs runner-up A.
    const semi1: GeneratedMatch = {
      id: newId(),
      group_key: null,
      home_team_id: a[0]?.id ?? null,
      away_team_id: b[1]?.id ?? null,
      stage: 'semi_final',
      match_number: n++,
      scheduled_at: new Date(t).toISOString(),
      venue,
      is_knockout: true,
      next_match_id: finalId,
      next_match_slot: 'home',
    };
    t += slotMs;
    const semi2: GeneratedMatch = {
      id: newId(),
      group_key: null,
      home_team_id: b[0]?.id ?? null,
      away_team_id: a[1]?.id ?? null,
      stage: 'semi_final',
      match_number: n++,
      scheduled_at: new Date(t).toISOString(),
      venue,
      is_knockout: true,
      next_match_id: finalId,
      next_match_slot: 'away',
    };
    // The final is inserted last but semis point at it: insert order is final first.
    matches.push(final, semi1, semi2);
  }
  return { groups, matches };
}
