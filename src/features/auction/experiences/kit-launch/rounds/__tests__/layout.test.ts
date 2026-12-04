import { describe, expect, it } from 'vitest';
import { KIT_ASPECT, kitCardSizes } from '../layout';

describe('kitCardSizes', () => {
  it('wraps a line of three into two columns when that gives bigger cards on the stage', () => {
    const wrapped = kitCardSizes('stage', 1920, 1080, [1, 2, 3, 1], 3);
    expect(wrapped.rowsMax).toBe(2);
    expect(wrapped.cardH).toBeGreaterThan(300);
  });

  it('keeps every card inside the set height', () => {
    for (const counts of [[1, 2, 3, 1], [1, 4, 4, 2], [0, 3, 3, 3], [1, 1, 1, 1]]) {
      const s = kitCardSizes('stage', 1920, 1080, counts, 2);
      expect(s.rowsMax * s.cardH).toBeLessThan(1080 * 0.7);
    }
  });

  it('fits the widest line across a phone', () => {
    const s = kitCardSizes('phone', 390, 844, [1, 4, 4, 2], 3);
    expect(4 * s.cardH * KIT_ASPECT).toBeLessThan(390 * 0.92);
    expect(s.benchCols).toBe(3);
  });
});
