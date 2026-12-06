import { describe, expect, it } from 'vitest';
import {
  EMPTY_LINEUP,
  autoFill,
  copyCandidates,
  freeSpot,
  fromView,
  placeAt,
  setCaptain,
  starterAt,
  swapPlayers,
  toBench,
  toSquad,
  toView,
  zoneOf,
  type EditorLineup,
  type MatchRef,
} from '../editorModel';

const base: EditorLineup = {
  starters: [
    { player_id: 'a', x: 0.2, y: 0.8 },
    { player_id: 'b', x: 0.8, y: 0.3 },
  ],
  bench: ['c', 'd'],
  captain_player_id: 'a',
  shape: null,
};

describe('moving players', () => {
  it('places from anywhere and moves a starter in place', () => {
    const fromBench = placeAt(base, 'c', 0.5, 0.5);
    expect(fromBench.starters.map(s => s.player_id)).toEqual(['a', 'b', 'c']);
    expect(fromBench.bench).toEqual(['d']);
    const moved = placeAt(base, 'b', 1.4, -0.1);
    expect(moved.starters[1]).toEqual({ player_id: 'b', x: 1, y: 0 });
    expect(placeAt(base, 'new', 0.1, 0.1).starters).toHaveLength(3);
  });

  it('benches and takes out; the captain taken out loses the armband', () => {
    expect(toBench(base, 'a').bench).toEqual(['c', 'd', 'a']);
    expect(toBench(base, 'd', 0).bench).toEqual(['d', 'c']);
    expect(toBench(base, 'a').captain_player_id).toBe('a');
    const out = toSquad(base, 'a');
    expect(zoneOf(out, 'a')).toBe('squad');
    expect(out.captain_player_id).toBeNull();
    expect(toSquad(base, 'c').bench).toEqual(['d']);
  });

  it('swaps pitch spots, pitch and bench, bench and squad', () => {
    const pp = swapPlayers(base, 'a', 'b');
    expect(pp.starters).toEqual([
      { player_id: 'b', x: 0.2, y: 0.8 },
      { player_id: 'a', x: 0.8, y: 0.3 },
    ]);
    const pb = swapPlayers(base, 'c', 'a');
    expect(pb.starters[0]).toEqual({ player_id: 'c', x: 0.2, y: 0.8 });
    expect(pb.bench).toEqual(['a', 'd']);
    expect(pb.captain_player_id).toBe('a');
    const ps = swapPlayers(base, 'x', 'a');
    expect(ps.starters[0].player_id).toBe('x');
    expect(zoneOf(ps, 'a')).toBe('squad');
    expect(ps.captain_player_id).toBeNull();
    expect(swapPlayers(base, 'd', 'y').bench).toEqual(['c', 'y']);
    expect(swapPlayers(base, 'x', 'y')).toBe(base);
  });

  it('toggles the captain', () => {
    expect(setCaptain(base, 'b').captain_player_id).toBe('b');
    expect(setCaptain(base, 'a').captain_player_id).toBeNull();
    expect(setCaptain(base, null).captain_player_id).toBeNull();
  });
});

describe('pitch geometry', () => {
  it('view mapping round-trips and clamps', () => {
    const v = toView(0.25, 0.75);
    expect(fromView(v.left, v.top)).toEqual({ x: 0.25, y: 0.75 });
    expect(fromView(0, 1)).toEqual({ x: 0, y: 1 });
  });

  it('finds the starter under a point', () => {
    const box = { width: 300, height: 460 };
    const v = toView(0.2, 0.8);
    expect(starterAt(base, v.left * 300 + 5, v.top * 460 - 5, box, 20)).toBe('a');
    expect(starterAt(base, v.left * 300, v.top * 460, box, 20, 'a')).toBeNull();
    expect(starterAt(base, 150, 230, box, 20)).toBeNull();
  });

  it('free spot keeps away from placed players', () => {
    expect(freeSpot(EMPTY_LINEUP)).toEqual({ x: 0.5, y: 0.6 });
    const spot = freeSpot(base);
    for (const s of base.starters) expect(Math.hypot(s.x - spot.x, s.y - spot.y)).toBeGreaterThan(0.3);
  });
});

describe('autoFill', () => {
  const squad = [
    { player_id: 'g', name: 'Gk', position: 'GK' },
    { player_id: 'd1', name: 'D1', position: 'DEF' },
    { player_id: 'd2', name: 'D2', position: 'DEF' },
    { player_id: 'm1', name: 'M1', position: 'MID', assignment_type: 'captain' },
    { player_id: 'm2', name: 'M2', position: 'MID' },
    { player_id: 'm3', name: 'M3', position: 'ALL_ROUNDER' },
    { player_id: 'f1', name: 'F1', position: 'FWD' },
    { player_id: 'f2', name: 'F2', position: 'FWD' },
  ];

  it('7-a-side: keeper deep, 2-3-1, the rest on the bench, captain armband', () => {
    const l = autoFill(squad, 7);
    expect(l.starters).toHaveLength(7);
    expect(l.shape).toBe('2-3-1');
    expect(l.starters[0]).toEqual({ player_id: 'g', x: 0.5, y: 0.92 });
    expect(l.bench).toEqual(['f2']);
    expect(l.captain_player_id).toBe('m1');
    for (const s of l.starters) {
      expect(s.x).toBeGreaterThanOrEqual(0);
      expect(s.x).toBeLessThanOrEqual(1);
    }
    // Lines go up the pitch: defence below midfield below attack.
    const y = (id: string) => l.starters.find(s => s.player_id === id)!.y;
    expect(y('d1')).toBeGreaterThan(y('m2'));
    expect(y('m2')).toBeGreaterThan(y('f1'));
  });

  it('a small squad all starts; no squad is an empty lineup', () => {
    expect(autoFill(squad.slice(0, 3), 7).starters).toHaveLength(3);
    expect(autoFill([], 7)).toEqual({ starters: [], bench: [], captain_player_id: null, shape: null });
  });
});

describe('copyCandidates', () => {
  const m = (id: string, n: number, at: string | null, home = 't', away = 'o'): MatchRef => ({ id, match_number: n, scheduled_at: at, home_team_id: home, away_team_id: away });
  const all = [
    m('m1', 1, '2026-12-01T10:00:00Z'),
    m('m2', 2, '2026-12-02T10:00:00Z', 'x', 'y'),
    m('m3', 3, '2026-12-03T10:00:00Z', 'o', 't'),
    m('m4', 4, '2026-12-04T10:00:00Z'),
    m('m5', 5, '2026-12-05T10:00:00Z'),
  ];
  it('earlier matches of the team, most recent first, then later ones', () => {
    expect(copyCandidates(all, all[3], 't').map(x => x.id)).toEqual(['m3', 'm1', 'm5']);
    expect(copyCandidates(all, all[0], 't', 1).map(x => x.id)).toEqual(['m3']);
  });
  it('falls back to match numbers without kick-off times', () => {
    const plain = [m('a', 1, null), m('b', 2, null), m('c', 3, null)];
    expect(copyCandidates(plain, plain[2], 't').map(x => x.id)).toEqual(['b', 'a']);
  });
});
