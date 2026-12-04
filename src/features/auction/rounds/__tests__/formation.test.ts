import { describe, expect, it } from 'vitest';
import type { PlayerPosition } from '@/types/database.types';
import { buildLineup, lineOf, targetShape } from '../formation';

type P = { id: string; pos: PlayerPosition };
const squad = (spec: string): P[] =>
  spec.split(' ').map((pos, i) => ({ id: `${pos}${i}`, pos: pos as PlayerPosition }));
const ids = (xs: P[]) => xs.map(x => x.id);

describe('lineOf', () => {
  it('maps positions to pitch lines, ALL_ROUNDER as MID', () => {
    expect(lineOf('GK')).toBe('GK');
    expect(lineOf('DEF')).toBe('DEF');
    expect(lineOf('FWD')).toBe('FWD');
    expect(lineOf('MID')).toBe('MID');
    expect(lineOf('ALL_ROUNDER')).toBe('MID');
    expect(lineOf(null)).toBe('MID');
  });
});

describe('targetShape', () => {
  it('gives familiar small-sided shapes', () => {
    expect(targetShape(6)).toEqual({ DEF: 2, MID: 3, FWD: 1 }); // 7-a-side 2-3-1
    expect(targetShape(10)).toEqual({ DEF: 4, MID: 4, FWD: 2 }); // 4-4-2
    expect(targetShape(4)).toEqual({ DEF: 2, MID: 1, FWD: 1 });
    expect(targetShape(0)).toEqual({ DEF: 0, MID: 0, FWD: 0 });
  });
});

describe('buildLineup', () => {
  it('starts one keeper and fills the target shape; the rest go to the bench', () => {
    const s = squad('GK GK DEF DEF DEF MID MID MID ALL_ROUNDER FWD');
    const l = buildLineup(s, p => p.pos, 7);
    expect(ids(l.lines.GK)).toEqual(['GK0']);
    expect(l.lines.DEF).toHaveLength(2);
    expect(l.lines.MID).toHaveLength(3);
    expect(l.lines.FWD).toHaveLength(1);
    expect(l.formation).toBe('2-3-1');
    expect(ids(l.bench)).toEqual(['GK1', 'DEF4', 'ALL_ROUNDER8']);
    expect(l.order).toHaveLength(10);
    expect(ids(l.order.slice(0, 7))).toEqual(['GK0', 'DEF2', 'DEF3', 'MID5', 'MID6', 'MID7', 'FWD9']);
  });

  it('fills a short line from the lines with spare players', () => {
    // no forwards: their slot goes to midfield / defence
    const s = squad('GK DEF DEF DEF DEF MID MID MID MID');
    const l = buildLineup(s, p => p.pos, 7);
    expect(l.lines.FWD).toHaveLength(0);
    expect(l.lines.DEF.length + l.lines.MID.length).toBe(6);
    expect(l.lines.MID).toHaveLength(4);
    expect(l.formation).toBe('2-4');
  });

  it('plays without a keeper when there is none, and a spare keeper outfield when short', () => {
    const noGk = buildLineup(squad('DEF DEF MID MID MID FWD FWD FWD'), p => p.pos, 7);
    expect(noGk.lines.GK).toHaveLength(0);
    expect(noGk.lines.DEF.length + noGk.lines.MID.length + noGk.lines.FWD.length).toBe(7);
    const keepers = buildLineup(squad('GK GK GK DEF'), p => p.pos, 4);
    expect(keepers.lines.GK).toHaveLength(1);
    expect(keepers.lines.MID).toHaveLength(2); // spare keepers fill in
    expect(keepers.bench).toHaveLength(0);
    expect(keepers.lineOfItem.get(keepers.lines.MID[0])).toBe('MID');
  });

  it('starts everyone when the squad is smaller than the players on the field', () => {
    const l = buildLineup(squad('GK DEF MID'), p => p.pos, 7);
    expect(l.bench).toHaveLength(0);
    expect(l.order).toHaveLength(3);
  });

  it('keeps input order within a line (callers sort captain first)', () => {
    const s: P[] = [
      { id: 'cap', pos: 'MID' },
      { id: 'a', pos: 'MID' },
      { id: 'b', pos: 'MID' },
      { id: 'c', pos: 'MID' },
    ];
    const l = buildLineup(s, p => p.pos, 2);
    expect(ids(l.lines.MID)).toContain('cap');
  });
});
