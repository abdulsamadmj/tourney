import { describe, expect, it } from 'vitest';
import { packPlan } from '../../../../rounds/timing';
import { countdownAt } from '../clock';
import { CARD_ASPECT, fitBoard } from '../layout';

describe('deadline countdown', () => {
  it('shows 3 until the charge, counts 3, 2, 1 through it and hits 0 at the position beat', () => {
    const p = packPlan(false);
    const span = p.at.position - p.at.charge;
    expect(countdownAt(p, 0)).toBe(3);
    expect(countdownAt(p, p.at.charge)).toBe(3);
    expect(countdownAt(p, p.at.charge + span * 0.4)).toBe(2);
    expect(countdownAt(p, p.at.charge + span * 0.8)).toBe(1);
    expect(countdownAt(p, p.at.position)).toBe(0);
    expect(countdownAt(p, p.end)).toBe(0);
  });
});

describe('window board fit', () => {
  it('fits the tallest line and the bench inside the stage', () => {
    for (const [vw, vh] of [
      [1920, 1080],
      [1280, 720],
      [1366, 768],
    ]) {
      const f = fitBoard('stage', vw, vh, [1, 2, 3, 1], 3);
      const boardH = vh - Math.max(90, vh * 0.13) - Math.max(44, vh * 0.075) - vh * 0.085;
      expect(f.cardH * 3 + vh * 0.016 * 2).toBeLessThanOrEqual(boardH + 2); // rounding
      expect(f.cardH).toBeLessThanOrEqual(vh * 0.3);
      expect(f.benchH).toBeLessThanOrEqual(f.cardH);
      expect(f.benchCols).toBe(1);
    }
  });
  it('puts a big bench in two columns and keeps phone rows inside the width', () => {
    expect(fitBoard('stage', 1920, 1080, [1, 4, 4, 2], 6).benchCols).toBe(2);
    const p = fitBoard('phone', 390, 844, [1, 2, 3, 1], 3);
    expect(p.cardH * CARD_ASPECT * 3).toBeLessThanOrEqual(390 * 0.84);
    expect(p.benchH * CARD_ASPECT * 3).toBeLessThanOrEqual(390 * 0.9);
    expect(p.benchCols).toBe(3);
  });
});
