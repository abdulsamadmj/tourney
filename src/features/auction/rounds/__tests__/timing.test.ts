import { describe, expect, it } from 'vitest';
import { packAtLeast, packPlan, packStepAt, revealBeats, revealElapsed, revealMomentAt, revealPlan } from '../timing';

describe('pack plan', () => {
  it('runs ~5 s and steps through the beats in order', () => {
    const p = packPlan(false);
    expect(p.end).toBeGreaterThanOrEqual(4500);
    expect(p.end).toBeLessThanOrEqual(6000);
    expect(packStepAt(p, 0)).toBe('drop');
    expect(packStepAt(p, p.at.flip + 1)).toBe('flip');
    expect(packStepAt(p, p.end)).toBe('land');
    expect(packAtLeast('land', 'flood')).toBe(true);
    expect(packAtLeast('charge', 'flood')).toBe(false);
  });
  it('is shorter with reduced motion', () => {
    expect(packPlan(true).end).toBeLessThan(packPlan(false).end);
  });
});

describe('reveal plan', () => {
  it('quickens: each gap is no longer than the one before, never under 380 ms', () => {
    const p = revealPlan(12, false);
    expect(p.impacts).toHaveLength(12);
    const gaps = p.impacts.slice(1).map((t, i) => t - p.impacts[i]);
    for (let i = 1; i < gaps.length; i++) expect(gaps[i]).toBeLessThanOrEqual(gaps[i - 1]);
    expect(Math.min(...gaps)).toBeGreaterThanOrEqual(380);
    expect(p.impacts[0]).toBe(p.introEnd + p.flight);
    expect(p.lockup).toBeGreaterThan(p.impacts[11]);
    expect(p.settled).toBeGreaterThan(p.lockup);
  });

  it('10 players reach the lockup in about 10-13 s', () => {
    const p = revealPlan(10, false);
    expect(p.lockup).toBeGreaterThan(9000);
    expect(p.lockup).toBeLessThan(13000);
  });

  it('handles an empty squad', () => {
    const p = revealPlan(0, false);
    expect(p.impacts).toEqual([]);
    expect(revealMomentAt(p, p.lockup).phase).toBe('lockup');
  });

  it('gives the moment at any time: intro, a card in the air, landed cards, lockup', () => {
    const p = revealPlan(5, false);
    expect(revealMomentAt(p, 0)).toEqual({ phase: 'intro', landed: 0, flying: null });
    expect(revealMomentAt(p, p.introEnd + 10)).toEqual({ phase: 'players', landed: 0, flying: 0 });
    expect(revealMomentAt(p, p.impacts[0])).toMatchObject({ landed: 1 });
    expect(revealMomentAt(p, p.impacts[2] - 1)).toMatchObject({ landed: 2, flying: 2 });
    expect(revealMomentAt(p, p.lockup)).toEqual({ phase: 'lockup', landed: 5, flying: null });
  });
});

describe('late join', () => {
  it('plays from the start within the grace window or with a future start', () => {
    expect(revealElapsed(10_000, 10_800)).toBe(0);
    expect(revealElapsed(10_000, 9_000)).toBe(0);
    expect(revealElapsed(NaN, 9_000)).toBe(0);
  });
  it('lands mid-sequence or on the end state', () => {
    const p = revealPlan(8, false);
    const start = 1_000_000;
    const mid = revealElapsed(start, start + p.impacts[3] + 50);
    expect(revealMomentAt(p, mid)).toMatchObject({ phase: 'players', landed: 4 });
    const late = revealElapsed(start, start + 120_000);
    expect(revealMomentAt(p, late)).toEqual({ phase: 'lockup', landed: 8, flying: null });
    expect(revealBeats(p, late)).toEqual([]);
  });
  it('lists the remaining beats in order', () => {
    const p = revealPlan(3, false);
    const beats = revealBeats(p, p.impacts[0]);
    expect(beats[0]).toBeGreaterThan(p.impacts[0]);
    expect([...beats].sort((a, b) => a - b)).toEqual(beats);
    expect(beats).toContain(p.lockup);
    expect(beats).toContain(p.impacts[2]);
  });
});
