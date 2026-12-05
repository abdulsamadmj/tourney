import { describe, expect, it } from 'vitest';
import { packNumber, shirtNumbers } from '../numbers';

describe('shirtNumbers', () => {
  it('keeps own numbers (jersey first) and gives the rest classic numbers by line', () => {
    const m = shirtNumbers([
      { id: 'gk', position: 'GK' },
      { id: 'd1', position: 'DEF', jersey: 4 },
      { id: 'd2', position: 'DEF' },
      { id: 'm1', position: 'MID', playerNumber: 8 },
      { id: 'm2', position: 'ALL_ROUNDER' },
      { id: 'f1', position: 'FWD' },
    ]);
    expect(m.get('gk')).toBe(1);
    expect(m.get('d1')).toBe(4);
    expect(m.get('d2')).toBe(2);
    expect(m.get('m1')).toBe(8);
    expect(m.get('m2')).toBe(10);
    expect(m.get('f1')).toBe(9);
  });

  it('never repeats a number and ignores out-of-range ones', () => {
    const items = Array.from({ length: 30 }, (_, i) => ({ id: `p${i}`, position: 'FWD' as const, playerNumber: i % 3 === 0 ? 9 : i === 1 ? 150 : null }));
    const nums = [...shirtNumbers(items).values()];
    expect(new Set(nums).size).toBe(30);
    expect(nums.every(n => n >= 1 && n <= 99)).toBe(true);
  });
});

describe('packNumber', () => {
  it('uses the player number when valid, else the classic number', () => {
    expect(packNumber(23, 'MID')).toBe(23);
    expect(packNumber(null, 'GK')).toBe(1);
    expect(packNumber(0, 'FWD')).toBe(9);
  });
});
