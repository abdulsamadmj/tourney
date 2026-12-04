import { describe, it, expect } from 'vitest';
import { allMlPriceWords, joinCombining, mlPriceWord, UNCERTAIN_ML_NUMBER_FORMS } from '@/lib/commentary/numbers.ml';

describe('Malayalam price words', () => {
  it.each([
    [5, 'അഞ്ച്'],
    [10, 'പത്ത്'],
    [15, 'പതിനഞ്ച്'],
    [20, 'ഇരുപത്'],
    [25, 'ഇരുപത്തിയഞ്ച്'],
    [40, 'നാല്പത്'],
    [50, 'അമ്പത്'],
    [60, 'അറുപത്'],
    [70, 'എഴുപത്'],
    [80, 'എൺപത്'],
    [90, 'തൊണ്ണൂറ്'],
    [95, 'തൊണ്ണൂറ്റിയഞ്ച്'],
    [100, 'നൂറ്'],
    [105, 'നൂറ്റിയഞ്ച്'],
    [110, 'നൂറ്റിപ്പത്ത്'],
    [115, 'നൂറ്റിപ്പതിനഞ്ച്'],
    [120, 'നൂറ്റിയിരുപത്'],
    [130, 'നൂറ്റിമുപ്പത്'],
    [140, 'നൂറ്റിനാല്പത്'],
    [150, 'നൂറ്റമ്പത്'],
    [160, 'നൂറ്റിയറുപത്'],
    [170, 'നൂറ്റിയെഴുപത്'],
    [180, 'നൂറ്റിയെൺപത്'],
    [190, 'നൂറ്റിത്തൊണ്ണൂറ്'],
    [200, 'ഇരുന്നൂറ്'],
    [250, 'ഇരുന്നൂറ്റമ്പത്'],
    [300, 'മുന്നൂറ്'],
    [400, 'നാനൂറ്'],
    [500, 'അഞ്ഞൂറ്'],
    [600, 'അറുനൂറ്'],
    [700, 'എഴുനൂറ്'],
    [800, 'എണ്ണൂറ്'],
    [900, 'തൊള്ളായിരം'],
    [950, 'തൊള്ളായിരത്തമ്പത്'],
    [1000, 'ആയിരം'],
    [1050, 'ആയിരത്തി അമ്പത്'],
    [1500, 'ആയിരത്തി അഞ്ഞൂറ്'],
    [1250, 'ആയിരത്തി ഇരുന്നൂറ്റമ്പത്'],
    [2000, 'രണ്ടായിരം'],
  ])('%i → %s', (n, word) => {
    expect(mlPriceWord(n)).toBe(word);
  });

  it('has no word outside multiples of 5 from 5 to 2000', () => {
    for (const n of [0, -5, 3, 12, 12.5, 2005, 2010, NaN, Infinity]) expect(mlPriceWord(n), String(n)).toBeNull();
  });

  it('covers every multiple of 5 up to 2000 with a unique, NFC, Malayalam-only word', () => {
    const all = allMlPriceWords();
    expect(all).toHaveLength(400);
    expect(new Set(all.map(w => w.word)).size).toBe(400);
    for (const { amount, word } of all) {
      expect(word, String(amount)).toBe(word.normalize('NFC'));
      expect(word, String(amount)).toMatch(/^[ഀ-ൿ]+( [ഀ-ൿ]+)?$/);
    }
  });

  it('joins combining forms with sandhi: elision before അമ്പത്, glide before vowels, doubling before stops', () => {
    expect(joinCombining('നൂറ്റി', 'അമ്പത്')).toBe('നൂറ്റമ്പത്');
    expect(joinCombining('നൂറ്റി', 'അമ്പത്തിയഞ്ച്')).toBe('നൂറ്റമ്പത്തിയഞ്ച്');
    expect(joinCombining('നൂറ്റി', 'ആറ്')).toBe('നൂറ്റിയാറ്');
    expect(joinCombining('നൂറ്റി', 'പത്ത്')).toBe('നൂറ്റിപ്പത്ത്');
    expect(joinCombining('നൂറ്റി', 'മുപ്പത്')).toBe('നൂറ്റിമുപ്പത്');
  });

  it('lists the uncertain forms for native review', () => {
    expect(UNCERTAIN_ML_NUMBER_FORMS.length).toBeGreaterThanOrEqual(8);
  });
});
