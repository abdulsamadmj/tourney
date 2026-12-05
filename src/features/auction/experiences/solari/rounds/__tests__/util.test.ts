import { describe, expect, it } from 'vitest';
import { settle, boardStatus, boardSurname, clockText, fitTiles, scramble, tilesW } from '../util';

describe('solari rounds util', () => {
  it('scramble is deterministic, keeps length and spaces', () => {
    expect(scramble(6, 3)).toBe(scramble(6, 3));
    expect(scramble(6, 3)).not.toBe(scramble(6, 4));
    expect(scramble(6, 3)).toHaveLength(6);
    expect(scramble(5, 1, 'NE ON')[2]).toBe(' ');
    expect(scramble(8, 2)).toMatch(/^[A-Z]+$/);
  });

  it('settle locks columns left to right', () => {
    expect(settle('VANCE', 5, 3)).toBe('VANCE');
    expect(settle('VANCE', 2, 3).slice(0, 2)).toBe('VA');
    expect(settle('NEON STARS', 0, 1)[4]).toBe(' ');
    expect(settle('VANCE', 0, 1)).toHaveLength(5);
  });

  it('fitTiles fits the width and respects the cap', () => {
    expect(fitTiles(1000, 5, 120)).toBe(120);
    const f = fitTiles(400, 10, 500);
    expect(f * tilesW(10)).toBeLessThanOrEqual(400);
    expect(fitTiles(400, 10, 500, 1.5) * (tilesW(10) + 1.5)).toBeLessThanOrEqual(400);
  });

  it('boardStatus', () => {
    expect(boardStatus({ assignment_type: 'captain' }, false)).toBe('CAPTAIN');
    expect(boardStatus({ assignment_type: 'auction_acquired' }, true)).toBe('BENCH');
    expect(boardStatus({ assignment_type: 'auction_acquired' }, false, true)).toBe('START');
  });

  it('clockText and boardSurname', () => {
    expect(clockText(new Date(2026, 0, 1, 7, 5))).toBe('07:05');
    expect(boardSurname('Marcus de Vance')).toBe('VANCE');
    expect(boardSurname('Pelé')).toBe('PELÉ');
    expect(boardSurname('')).toBe('PLAYER');
    expect(boardSurname('A Verylongsurnameindeed', 8)).toBe('VERYLONG');
  });
});
