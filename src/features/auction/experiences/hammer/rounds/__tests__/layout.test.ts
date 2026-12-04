import { describe, expect, it } from 'vitest';
import { LOT_ASPECT, lotCardSizes } from '../layout';

describe('lotCardSizes', () => {
  it('fits a 2-3-1 with a GK and a bench of 3 on the 1080p stage', () => {
    const s = lotCardSizes('stage', 1920, 1080, [1, 2, 3, 1], 3);
    // three cards stacked in midfield fit the table height
    expect(3 * s.cardH).toBeLessThan(1080 * 0.74);
    expect(s.cardH).toBeGreaterThan(200);
    expect(s.benchCols).toBe(1);
    expect(s.benchH).toBeLessThanOrEqual(s.cardH);
  });

  it('uses two bench columns past three reserves', () => {
    expect(lotCardSizes('stage', 1920, 1080, [1, 2, 3, 1], 5).benchCols).toBe(2);
  });

  it('fits the widest line across a phone', () => {
    const s = lotCardSizes('phone', 390, 844, [1, 4, 4, 2], 2);
    expect(4 * s.cardH * LOT_ASPECT).toBeLessThan(390 * 0.88);
    expect(s.benchCols).toBe(2);
  });

  it('never returns a degenerate size', () => {
    const s = lotCardSizes('stage', 320, 200, [0, 0, 0, 0], 0);
    expect(s.cardH).toBeGreaterThanOrEqual(40);
    expect(s.benchH).toBeGreaterThanOrEqual(30);
  });
});
