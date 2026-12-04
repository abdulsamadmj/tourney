import { describe, expect, it } from 'vitest';
import type { RandomiserPick, RandomiserRoundState, SquadRevealState, TeamMember } from '@/types/database.types';
import {
  acquisitionLabel,
  advancePickCursor,
  captainRoundMode,
  moveItem,
  openSlotsOf,
  queueLine,
  revealLabel,
  revealStartBlocker,
  revealStepKey,
  revealTeamId,
  roundStartBlocker,
  sortSquad,
  stepAtMs,
  teamsWithOpenSlots,
  turnsUntil,
  withPlayers,
  type SquadMember,
} from '@/features/auction/console/rounds';

const pick = (seq: number, team = 'A'): RandomiserPick => ({ seq, player_id: `p${seq}`, team_id: team, at: '2026-12-05T10:00:00Z', by: 'captain' });

const round = (over: Partial<RandomiserRoundState> = {}): RandomiserRoundState => ({
  kind: 'randomiser',
  order: ['A', 'B', 'C', 'D'],
  turn: 0,
  round: 1,
  picks: [],
  done: false,
  started_at: '2026-12-05T10:00:00Z',
  ...over,
});

const members = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `m${i}` }) as TeamMember);

describe('open slots', () => {
  it('counts slots left, never negative', () => {
    expect(openSlotsOf({ members: members(3) }, 10)).toBe(7);
    expect(openSlotsOf({ members: members(12) }, 10)).toBe(0);
    expect(openSlotsOf(null, 10)).toBe(10);
  });
  it('keeps teams with room', () => {
    const teams = [{ members: members(10) }, { members: members(2) }, { members: undefined }];
    expect(teamsWithOpenSlots(teams, 10)).toHaveLength(2);
  });
});

describe('turnsUntil', () => {
  const all = () => true;
  it('is 0 on my turn and counts the teams before me cyclically', () => {
    expect(turnsUntil(round({ turn: 1 }), 'B', all)).toBe(0);
    expect(turnsUntil(round({ turn: 1 }), 'C', all)).toBe(1);
    expect(turnsUntil(round({ turn: 1 }), 'A', all)).toBe(3);
  });
  it('skips full teams (the room skips them) but counts the team on turn', () => {
    const open = (id: string) => id !== 'C';
    expect(turnsUntil(round({ turn: 1 }), 'D', open)).toBe(1);
    // A on turn but full in this snapshot: still counted.
    expect(turnsUntil(round({ turn: 0 }), 'B', id => id !== 'A')).toBe(1);
  });
  it('is null when not in the round, full, or the round is done', () => {
    expect(turnsUntil(round(), 'Z', all)).toBeNull();
    expect(turnsUntil(round(), 'B', id => id !== 'B')).toBeNull();
    expect(turnsUntil(round({ done: true }), 'A', all)).toBeNull();
    expect(turnsUntil(null, 'A', all)).toBeNull();
  });
});

describe('captainRoundMode', () => {
  const all = () => true;
  it('my turn / waiting with the team on turn and my place', () => {
    expect(captainRoundMode(round({ turn: 2 }), 'C', all)).toEqual({ kind: 'my_turn' });
    expect(captainRoundMode(round({ turn: 2 }), 'A', all)).toEqual({ kind: 'waiting', turnTeamId: 'C', ahead: 2 });
  });
  it('squad complete wins over everything', () => {
    expect(captainRoundMode(round({ turn: 0 }), 'A', () => false)).toEqual({ kind: 'complete' });
  });
  it('not in the round / round done', () => {
    expect(captainRoundMode(round(), 'Z', all)).toEqual({ kind: 'not_in_round' });
    expect(captainRoundMode(round({ done: true }), 'A', all)).toEqual({ kind: 'round_done' });
    expect(captainRoundMode(null, 'A', all)).toEqual({ kind: 'round_done' });
  });
  it('queue line', () => {
    expect(queueLine(0)).toBe('Your turn');
    expect(queueLine(1)).toBe("You're next");
    expect(queueLine(3)).toBe('3 teams before you');
  });
});

describe('advancePickCursor (never replay on load)', () => {
  it('first snapshot: everything already there counts as seen', () => {
    const r = advancePickCursor(null, round({ picks: [pick(1), pick(2)] }));
    expect(r.fresh).toEqual([]);
    expect(r.cursor).toEqual({ round: '2026-12-05T10:00:00Z', seq: 2 });
  });
  it('then only newer picks, oldest first', () => {
    const c = { round: '2026-12-05T10:00:00Z', seq: 2 };
    const r = advancePickCursor(c, round({ picks: [pick(4), pick(1), pick(3), pick(2)] }));
    expect(r.fresh.map(p => p.seq)).toEqual([3, 4]);
    expect(r.cursor.seq).toBe(4);
    expect(advancePickCursor(r.cursor, round({ picks: [pick(1), pick(2), pick(3), pick(4)] })).fresh).toEqual([]);
  });
  it('a round that starts while watching animates all of its picks', () => {
    const watching = advancePickCursor(null, null).cursor;
    expect(watching).toEqual({ round: null, seq: 0 });
    const r = advancePickCursor(watching, round({ picks: [pick(1)] }));
    expect(r.fresh.map(p => p.seq)).toEqual([1]);
    // A second round restarts seq at 1.
    const next = advancePickCursor({ round: 'old', seq: 9 }, round({ picks: [pick(1)] }));
    expect(next.fresh.map(p => p.seq)).toEqual([1]);
  });
  it('no round: the cursor is kept', () => {
    const c = { round: 'r', seq: 3 };
    expect(advancePickCursor(c, null)).toEqual({ cursor: c, fresh: [] });
  });
});

describe('squad reveal helpers', () => {
  const s: SquadRevealState = { kind: 'squad_reveal', order: ['A', 'B', 'C'], index: 1, step_at: '2026-12-05T10:00:05.000Z', started_at: '2026-12-05T10:00:00Z' };
  it('team, label, step key, start time', () => {
    expect(revealTeamId(s)).toBe('B');
    expect(revealTeamId(null)).toBeNull();
    expect(revealLabel(s)).toBe('2 / 3');
    expect(revealStepKey(s)).toBe('1:2026-12-05T10:00:05.000Z');
    expect(stepAtMs(s)).toBe(Date.parse('2026-12-05T10:00:05.000Z'));
    expect(stepAtMs({ ...s, step_at: 'nope' }, 42)).toBe(42);
  });
  it('moveItem', () => {
    expect(moveItem(['a', 'b', 'c'], 2, 0)).toEqual(['c', 'a', 'b']);
    expect(moveItem(['a', 'b', 'c'], 0, 1)).toEqual(['b', 'a', 'c']);
    expect(moveItem(['a', 'b'], 0, 5)).toEqual(['a', 'b']);
  });
});

describe('squads', () => {
  const player = (id: string, name: string, position: 'GK' | 'DEF' | 'MID' | 'FWD') => ({ id, full_name: name, position }) as SquadMember['player'];
  const mem = (player_id: string, assignment_type: TeamMember['assignment_type'], acquisition_price = 0) =>
    ({ id: `m-${player_id}`, player_id, assignment_type, acquisition_price }) as TeamMember;
  it('withPlayers fills players from the lookup', () => {
    const out = withPlayers([mem('x', 'auction_acquired')], id => (id === 'x' ? player('x', 'X', 'GK') : undefined));
    expect(out[0].player?.full_name).toBe('X');
  });
  it('captain first, then by line, then name', () => {
    const ps: Record<string, SquadMember['player']> = {
      a: player('a', 'Zed', 'FWD'),
      b: player('b', 'Amy', 'GK'),
      c: player('c', 'Cap', 'MID'),
      d: player('d', 'Bob', 'FWD'),
    };
    const sorted = sortSquad(withPlayers([mem('a', 'auction_acquired'), mem('b', 'auction_acquired'), mem('c', 'captain'), mem('d', 'auction_acquired')], id => ps[id]));
    expect(sorted.map(m => m.player?.full_name)).toEqual(['Cap', 'Amy', 'Bob', 'Zed']);
  });
  it('acquisition label', () => {
    const random = new Set(['r']);
    expect(acquisitionLabel(mem('c', 'captain'), random)).toBe('Captain');
    expect(acquisitionLabel(mem('p', 'pre_registered'), random)).toBe('Pre-registered');
    expect(acquisitionLabel(mem('r', 'auction_acquired'), random)).toBe('Randomiser');
    expect(acquisitionLabel(mem('s', 'auction_acquired', 120), random)).toBe('120 tkn');
  });
});

describe('admin gates', () => {
  it('randomiser round', () => {
    const ok = { phase: 'auction' as const, ringBusy: false, unsold: 3, openTeams: 2 };
    expect(roundStartBlocker(ok)).toBeNull();
    expect(roundStartBlocker({ ...ok, phase: 'done' })).toMatch(/live auction/);
    expect(roundStartBlocker({ ...ok, ringBusy: true })).toMatch(/ring/);
    expect(roundStartBlocker({ ...ok, unsold: 0 })).toMatch(/No unsold/);
    expect(roundStartBlocker({ ...ok, openTeams: 0 })).toMatch(/full/);
  });
  it('squad reveal', () => {
    expect(revealStartBlocker({ phase: 'auction', ringBusy: false, teams: 4 })).toBeNull();
    expect(revealStartBlocker({ phase: 'done', ringBusy: false, teams: 4 })).toBeNull();
    expect(revealStartBlocker({ phase: 'randomiser', ringBusy: false, teams: 4 })).toMatch(/End the current round/);
    expect(revealStartBlocker({ phase: 'auction', ringBusy: true, teams: 4 })).toMatch(/ring/);
    expect(revealStartBlocker({ phase: 'auction', ringBusy: false, teams: 0 })).toBe('No teams');
  });
});
