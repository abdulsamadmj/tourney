import { describe, it, expect } from 'vitest';
import {
  ML_PHRASEBOOK,
  MOMENTS,
  PhraseIndex,
  isStandaloneSlot,
  phrasebookReviewMarkdown,
  slotsOf,
  validatePhrasebook,
  type Phrasebook,
} from '@/lib/commentary';

/**
 * The phrasebook is what gets rendered in Shaiju Damodaran's voice: it must be valid (no inflected
 * names, prices on their own), cover every moment, and the review sheet must be current.
 */
describe('Malayalam phrasebook', () => {
  const book = ML_PHRASEBOOK;

  it('is valid: unique ids, no name glued to a suffix, prices alone, perEntity where a name sits in a sentence', () => {
    expect(validatePhrasebook(book)).toEqual([]);
  });

  it('has 400-600 templates and covers every moment', () => {
    expect(book.templates.length).toBeGreaterThanOrEqual(400);
    expect(book.templates.length).toBeLessThanOrEqual(600);
    const used = new Set(book.templates.map(t => t.moment));
    for (const m of MOMENTS) expect(used.has(m), m).toBe(true);
  });

  it('every pool the director queries has at least two variants (except the fixed parts)', () => {
    const idx = new PhraseIndex(book);
    const groups = new Map<string, number>();
    for (const t of book.templates) {
      if (t.moment.startsWith('part.')) continue;
      for (const l of t.levels.length ? t.levels : ['*']) {
        const k = `${t.moment}|${l}|${JSON.stringify(t.tags ?? {})}`;
        groups.set(k, (groups.get(k) ?? 0) + 1);
      }
    }
    const thin = [...groups].filter(([, n]) => n < 2).map(([k]) => k);
    expect(thin).toEqual([]);
    expect(idx.pool({ moment: 'bid.raise', level: 'calm' }).length).toBeGreaterThanOrEqual(4);
  });

  it('uses no gendered pronouns and no ratings or statistics words', () => {
    for (const t of book.templates) {
      expect(t.text, t.id).not.toMatch(/അവൻ|അവൾ|അവന്|അവള്|അവനെ|അവളെ|റേറ്റിംഗ്|ശതമാനം/);
      expect(t.gloss, t.id).not.toMatch(/\b(he|she|his|her|him|rating|percent)\b/i);
    }
  });

  it('keeps hot lines short: heated and frenzy bid / callout parts at most 3 words', () => {
    for (const t of book.templates) {
      const hotOnly = t.levels.length && t.levels.every(l => l === 'heated' || l === 'frenzy');
      if (!hotOnly || !/^(bid|callout)\./.test(t.moment)) continue;
      expect(t.text.split(/\s+/).length, `${t.id}: ${t.text}`).toBeLessThanOrEqual(3);
    }
  });

  it('marks a name inside a sentence as perEntity, and standalone parts are not', () => {
    expect(isStandaloneSlot('ടീം {team}!')).toBe(true);
    expect(isStandaloneSlot('{price}...')).toBe(true);
    expect(isStandaloneSlot('ടീം {team} സ്വന്തമാക്കി!')).toBe(false);
    for (const t of book.templates) if (t.perEntity) expect(slotsOf(t.text).length, t.id).toBeGreaterThan(0);
  });

  it('validation catches inflected names and prices inside sentences', () => {
    const bad: Phrasebook = {
      lang: 'ml',
      version: 'x',
      templates: [
        { id: 'a', moment: 'sold.team', levels: [], ref: 'calm', text: 'ടീം {team}ന്റെ താരം!', gloss: 'x', perEntity: 'team' },
        { id: 'b', moment: 'bid.raise', levels: [], ref: 'calm', text: '{price} ടീം {team}!', gloss: 'x' },
        { id: 'c', moment: 'sold.team', levels: [], ref: 'calm', text: 'ടീം {team} സ്വന്തമാക്കി!', gloss: 'x' },
        { id: 'c', moment: 'sold.team', levels: [], ref: 'calm', text: 'x', gloss: 'x' },
      ],
    };
    const errs = validatePhrasebook(bad).join('\n');
    expect(errs).toMatch(/a: slot \{team\} is joined/);
    expect(errs).toMatch(/b: \{price\} must stand alone/);
    expect(errs).toMatch(/c: a name inside a sentence needs perEntity/);
    expect(errs).toMatch(/c: duplicate id/);
  });

  it('the review sheet (docs/commentary/phrasebook-review.md) is current: run node scripts/commentary-review.ts', async () => {
    const md = phrasebookReviewMarkdown(book);
    for (const t of book.templates) expect(md).toContain(`\`${t.id}\``);
    await expect(md).toMatchFileSnapshot('../../docs/commentary/phrasebook-review.md');
  });
});
