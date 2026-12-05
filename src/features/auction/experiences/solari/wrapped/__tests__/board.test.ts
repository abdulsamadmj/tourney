import { describe, expect, it } from 'vitest';
import { boardClub, boardDuration, boardSurname, boardText, boardTime, fitTiles, initials, pct, teamPaint, tileAt, tilesEm } from '../board';

describe('solari wrapped board helpers', () => {
  it('lands tiles on the target and blanks them before their start', () => {
    expect(tileAt('A', 2, 0, 40, 6, 55).ch).toBe(' ');
    expect(tileAt('A', 0, 10_000, 40, 6, 55).ch).toBe('A');
    expect(tileAt('7', 0, Infinity, 40, 6, 55)).toEqual({ ch: '7', k: 6 });
    // digits hunt through digits, letters through letters
    expect(tileAt('7', 0, 60, 40, 6, 55).ch).toMatch(/[0-9]/);
    expect(tileAt('K', 0, 60, 40, 6, 55).ch).toMatch(/[A-Z]/);
    expect(tileAt(',', 0, 60, 40, 6, 55).ch).toBe(',');
  });
  it('formats board text, names and clubs', () => {
    expect(boardText('Ödegaard  fc!')).toBe('ODEGAARD FC');
    expect(boardSurname('Muhammed Anas Valiyaparambil')).toBe('VALIYAPARAMB');
    expect(boardSurname('')).toBe('PLAYER');
    expect(boardClub('Malabar Strikers FC')).toBe('MALABAR');
    expect(boardClub('Kochi Tuskers')).toBe('KOCHI TUSKERS');
    expect(boardClub('FC')).toBe('FC');
    expect(initials('Thrissur Royals United')).toBe('TR');
  });
  it('formats times, durations and shares', () => {
    expect(boardTime(252)).toBe('4:12');
    expect(boardTime(42)).toBe('0:42');
    expect(boardTime(3725)).toBe('1:02:05');
    expect(boardDuration(104)).toBe('1H 44M');
    expect(boardDuration(38)).toBe('38M');
    expect(pct(0.28)).toBe(28);
    expect(pct(28)).toBe(28);
  });
  it('fits tiles to a width', () => {
    expect(tilesEm(1)).toBeCloseTo(0.64);
    expect(fitTiles(936, 10, 999) * tilesEm(10)).toBeLessThanOrEqual(936);
    expect(fitTiles(936, 2, 120)).toBe(120);
  });
  it('paints teams with a readable ink, falling back when colours are missing', () => {
    expect(teamPaint({ primary: '#0c0b09', secondary: '#ffc20a' }).fill).toBe('#ffc20a');
    expect(teamPaint({ primary: '#ffffff', secondary: null }).ink).toBe('#0C0B09');
    expect(teamPaint({ primary: null, secondary: null }).fill).toBe('#3A362E');
    expect(teamPaint(null).ink).toBe('#F2EBDD');
  });
});
