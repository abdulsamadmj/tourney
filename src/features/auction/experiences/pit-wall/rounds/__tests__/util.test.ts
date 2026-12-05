import { describe, expect, it } from 'vitest';
import { fmtStop, litAt, packRadio, slot } from '../util';

describe('pit wall rounds util', () => {
  it('fmtStop', () => {
    expect(fmtStop(3650)).toBe('3.65');
    expect(fmtStop(-5)).toBe('0.00');
    expect(fmtStop(12)).toBe('0.01');
  });

  it('slot and litAt', () => {
    expect(slot(0)).toBe('P1');
    expect(slot(11)).toBe('P12');
    expect(litAt(-1)).toBe(0);
    expect(litAt(0)).toBe(1);
    expect(litAt(170)).toBe(2);
    expect(litAt(5000)).toBe(5);
  });

  it('packRadio follows the beats', () => {
    const p = { surname: 'Vance', posWord: 'Defender', team: 'Neon Strikers' };
    expect(packRadio('drop', p).text).toMatch(/box box/i);
    expect(packRadio('position', p).text).toBe("It's a defender.");
    expect(packRadio('flood', p).text).toContain('Neon Strikers');
    expect(packRadio('land', p)).toEqual({ from: 'Neon Strikers', text: 'Vance is in. Get in there!' });
  });
});
