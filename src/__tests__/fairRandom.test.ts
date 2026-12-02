import { describe, expect, it } from 'vitest';
import { fairIndex, fairPick } from '@/lib/fairRandom';

/** Feed fixed 32-bit values to fairIndex instead of crypto. */
const scripted = (values: number[]) => {
  let i = 0;
  return (buf: Uint32Array<ArrayBuffer>) => {
    buf[0] = values[i++];
  };
};

describe('fairIndex', () => {
  it('rejects the partial top block instead of folding it onto low indices (no modulo bias)', () => {
    // n = 3: 2^32 % 3 = 1, so only 2^32 - 1 (= 4294967295) is outside the largest multiple of 3.
    // A plain `% 3` would map it to 0 and favour index 0; fairIndex must draw again.
    expect(fairIndex(3, scripted([4294967295, 4]))).toBe(1);
    // n = 6: limit = 2^32 - 4, so the last 4 values are rejected.
    expect(fairIndex(6, scripted([4294967295, 4294967294, 4294967293, 4294967292, 11]))).toBe(5);
    // A value just under the limit is accepted.
    expect(fairIndex(6, scripted([4294967291]))).toBe(4294967291 % 6);
  });

  it('accepts every value when n divides 2^32', () => {
    expect(fairIndex(8, scripted([4294967295]))).toBe(7);
    expect(fairIndex(1, scripted([123]))).toBe(0);
  });

  it('validates n', () => {
    expect(() => fairIndex(0)).toThrow(RangeError);
    expect(() => fairIndex(2.5)).toThrow(RangeError);
    expect(() => fairIndex(2 ** 32 + 1)).toThrow(RangeError);
  });

  it('is uniform with real crypto (chi-square, 7 buckets)', () => {
    const n = 7;
    const draws = 70_000;
    const counts = new Array<number>(n).fill(0);
    for (let i = 0; i < draws; i++) counts[fairIndex(n)]++;
    const expected = draws / n;
    const chi2 = counts.reduce((acc, c) => acc + (c - expected) ** 2 / expected, 0);
    // 6 degrees of freedom: P(chi2 > 22.46) = 0.001, so a fair source almost never fails this.
    expect(chi2).toBeLessThan(22.46);
  });
});

describe('fairPick', () => {
  it('returns undefined for an empty pool and an item otherwise', () => {
    expect(fairPick([])).toBeUndefined();
    expect(['a', 'b', 'c']).toContain(fairPick(['a', 'b', 'c']));
  });
});
