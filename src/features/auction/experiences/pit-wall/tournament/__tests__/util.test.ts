import { describe, expect, it } from 'vitest';
import { drawRadio, potBefore, pSlot, scramble, two } from '../util';

describe('pit-wall tournament util', () => {
  it('labels slots and counters', () => {
    expect(pSlot(3)).toBe('P3');
    expect(two(4)).toBe('04');
    expect(two(12)).toBe('12');
  });

  it('calls the box on the slot beat, the forced line when forced', () => {
    const base = { team: 'Red Titans', slotMain: 'Group A', slotSub: 'Position 3', forced: false, kicker: null };
    expect(drawRadio('slot', base).text).toBe('Box box. Group A, Position 3.');
    expect(drawRadio('open', base).text).toBe("It's Red Titans.");
    expect(drawRadio('land', base).from).toBe('Red Titans');
    expect(drawRadio('slot', { ...base, forced: true, kicker: 'Automatically to Group B' }).text).toBe('Automatically to Group B.');
  });

  it('rebuilds the pot before a pick', () => {
    const picks = [
      { seq: 1, team_id: 'a' },
      { seq: 2, team_id: 'b' },
      { seq: 3, team_id: 'c' },
    ];
    expect(potBefore(['d', 'e'], picks, 2)).toEqual(['b', 'c', 'd', 'e']);
    expect(potBefore(['d'], picks, 4)).toEqual(['d']);
  });

  it('scrambles deterministically without losing rows', () => {
    const ids = ['a', 'b', 'c', 'd', 'e'];
    expect(scramble(ids, 3)).toEqual(scramble(ids, 3));
    expect([...scramble(ids, 5)].sort()).toEqual(ids);
  });
});
