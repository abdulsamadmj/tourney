/**
 * The moment queue's planning (useLiveMatchLayer planMoments): the first snapshot only records (a
 * reload never replays), each new event plays once, a period's kick-off / half time / full time is
 * one moment whichever of its event and status arrives first, and the second half's kick-off plays
 * even right after the first.
 */
import { describe, expect, it } from 'vitest';
import type { LiveMatch, LiveStatus, MatchEventKind, MatchEventRecord, MatchPeriod } from '@/lib/matchday/contract';
import { newMomentMemory, planMoments } from '../useLiveMatchLayer';

const T0 = Date.parse('2026-12-06T12:00:00Z');
const iso = (ms: number) => new Date(T0 + ms).toISOString();

const ev = (id: string, kind: MatchEventKind, period: MatchPeriod, at: number, team: string | null = null): MatchEventRecord => ({
  id,
  match_id: 'm1',
  team_id: team,
  player_id: null,
  assist_player_id: null,
  player_in_id: null,
  kind,
  period,
  minute: 0,
  note: null,
  data: null,
  created_by: null,
  created_at: iso(at),
});

const match = (status: LiveStatus, period: MatchPeriod | null, events: MatchEventRecord[], score: [number, number] = [0, 0]): LiveMatch => ({
  match_id: 'm1',
  code: 'G-A-1',
  status,
  home_team_id: 'h',
  away_team_id: 'a',
  home_score: score[0],
  away_score: score[1],
  home_pens: null,
  away_pens: null,
  clock: { period, running: status === 'live', started_at: null, elapsed_ms: 0, period_minutes: 10 },
  venue: null,
  events,
  lineups: { home: null, away: null },
});

describe('planMoments', () => {
  it('a reload mid-match records what is there and plays nothing; new events play once', () => {
    const k1 = ev('e1', 'kickoff', 1, 0);
    const g1 = ev('e2', 'goal', 1, 5000, 'h');
    let r = planMoments(newMomentMemory(), [match('live', 1, [k1, g1], [1, 0])], T0 + 6000);
    expect(r.add).toEqual([]);
    const y = ev('e3', 'yellow_card', 1, 7000, 'a');
    r = planMoments(r.memory, [match('live', 1, [k1, g1, y], [1, 0])], T0 + 7500);
    expect(r.add.map(x => x.kind)).toEqual(['yellow']);
    r = planMoments(r.memory, [match('live', 1, [k1, g1, y], [1, 0])], T0 + 8000);
    expect(r.add).toEqual([]);
  });

  it('kick-off, half time, second half within seconds: one moment each (event and status deduped per period)', () => {
    let r = planMoments(newMomentMemory(), [], T0);
    const k1 = ev('k1', 'kickoff', 1, 1000);
    r = planMoments(r.memory, [match('live', 1, [k1])], T0 + 1000);
    expect(r.add.map(x => `${x.kind}:${x.event ? 'event' : 'status'}`)).toEqual(['kickoff:event']);
    const ht = ev('ht', 'half_time', 1, 6000);
    r = planMoments(r.memory, [match('half_time', 1, [k1, ht])], T0 + 6000);
    expect(r.add.map(x => x.kind)).toEqual(['half_time']);
    const k2 = ev('k2', 'kickoff', 2, 12000);
    r = planMoments(r.memory, [match('live', 2, [k1, ht, k2])], T0 + 12000);
    expect(r.add.map(x => `${x.kind}:${x.event?.period}`)).toEqual(['kickoff:2']);
    const ft = ev('ft', 'full_time', 2, 20000);
    r = planMoments(r.memory, [match('completed', 2, [k1, ht, k2, ft])], T0 + 20000);
    expect(r.add.map(x => x.kind)).toEqual(['full_time']);
  });

  it('a status change without its event (an older scorer) still plays', () => {
    let r = planMoments(newMomentMemory(), [match('scheduled', null, [])], T0);
    r = planMoments(r.memory, [match('live', 1, [])], T0 + 1000);
    expect(r.add.map(x => `${x.kind}:${x.status}`)).toEqual(['kickoff:live']);
  });
});
