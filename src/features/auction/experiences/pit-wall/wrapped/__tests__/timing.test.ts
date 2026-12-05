import { describe, expect, it } from 'vitest';
import { WRAPPED_SLIDES } from '../../../../wrapped/contract';
import { SESSION, fitMono, gapTo, inkOn, lapTime, monogram, pct, raceTime, shortClub, splitName, teamPaint, towerName } from '../timing';

describe('pit wall wrapped timing helpers', () => {
  it('has a session for every slide kind', () => {
    for (const k of WRAPPED_SLIDES) expect(SESSION[k].title.length).toBeGreaterThan(0);
  });
  it('formats lap and race times', () => {
    expect(lapTime(7)).toBe('0:07');
    expect(lapTime(252)).toBe('4:12');
    expect(lapTime(3725)).toBe('1:02:05');
    expect(raceTime(104)).toBe('1:44:00');
    expect(pct(0.28)).toBe(28);
  });
  it('names drivers and teams for the tower', () => {
    expect(splitName('Rahul')).toEqual({ first: '', last: 'Rahul' });
    expect(splitName('')).toEqual({ first: '', last: 'Player' });
    expect(towerName('Sanju Samson Xavier')).toEqual({ initial: 'S.', last: 'SAMSON XAVIER', k: 0.72 });
    expect(shortClub('Thrissur Royals United')).toBe('Thrissur Royals');
    expect(monogram('Malabar Strikers FC')).toBe('MS');
    expect(monogram('')).toBe('?');
  });
  it('computes gaps to the leader', () => {
    expect(gapTo(52000, 52000, 0)).toBe('Leader');
    expect(gapTo(52000, 47250, 1)).toBe('+4,750');
  });
  it('paints teams readably', () => {
    expect(inkOn('#FFFFFF')).toBe('#111213');
    expect(inkOn('#000000')).toBe('#FFFFFF');
    expect(teamPaint({ primary: '#0c0b09', secondary: '#ffc20a' }).fill).toBe('#ffc20a');
    expect(teamPaint({ primary: null, secondary: null }).fill).toBe('#26282C');
  });
  it('fits mono numbers', () => {
    expect(fitMono(856, 6, 196) * 6 * 0.6).toBeLessThanOrEqual(856);
  });
});
