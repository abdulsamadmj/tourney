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
  type PoolQuery,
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

  it('has 650-900 templates and covers every moment', () => {
    expect(book.templates.length).toBeGreaterThanOrEqual(650);
    expect(book.templates.length).toBeLessThanOrEqual(900);
    const used = new Set(book.templates.map(t => t.moment));
    for (const m of MOMENTS) expect(used.has(m), m).toBe(true);
  });

  it('every pool the director queries resolves, and the pools it says often have 6+ variants', () => {
    const idx = new PhraseIndex(book);
    const size = (moment: PoolQuery['moment'], level: PoolQuery['level'], tags?: PoolQuery['tags']) => idx.pool({ moment, level, tags }).length;
    // [moment, level, tags, minimum]: the per-bid, per-lot and per-nomination pools need room to rotate.
    type Want = [PoolQuery['moment'], PoolQuery['level'], PoolQuery['tags'], number];
    const pools: Want[] = [
      ['nominate.intro', 'calm', undefined, 10],
      ['nominate.intro', 'building', undefined, 8],
      ['nominate.intro', 'heated', undefined, 6],
      ['nominate.intro', 'frenzy', undefined, 5],
      ['nominate.origin', 'calm', undefined, 6],
      ['nominate.name', 'calm', undefined, 4],
      ['nominate.base', 'calm', undefined, 6],
      ['nominate.base', 'building', undefined, 4],
      ...['GK', 'DEF', 'MID', 'FWD', 'ALL_ROUNDER'].flatMap((position): Want[] => [
        ['nominate.position', 'calm', { position }, 5],
        ['nominate.position', 'building', { position }, 3],
      ]),
      ['bid.first', 'calm', undefined, 10],
      ['bid.first', 'building', undefined, 8],
      ['bid.first', 'heated', undefined, 7],
      ['bid.raise', 'calm', undefined, 12],
      ['bid.raise', 'building', undefined, 10],
      ['bid.raise', 'heated', undefined, 9],
      ['bid.war', 'calm', undefined, 10],
      ['bid.war', 'building', undefined, 9],
      ['bid.war', 'heated', undefined, 9],
      ['bid.jump', 'calm', undefined, 8],
      ['bid.jump', 'building', undefined, 8],
      ['bid.jump', 'heated', undefined, 7],
      ['countdown.once', 'calm', undefined, 8],
      ['countdown.once', 'heated', undefined, 6],
      ['countdown.once', 'hush', undefined, 7],
      ['countdown.twice', 'calm', undefined, 8],
      ['countdown.twice', 'heated', undefined, 6],
      ['countdown.twice', 'hush', undefined, 7],
      ['countdown.last', null, undefined, 7],
      ['sold.hammer', 'calm', undefined, 8],
      ['sold.hammer', 'frenzy', undefined, 8],
      ['sold.team', 'calm', undefined, 7],
      ['sold.reaction', 'calm', undefined, 10],
      ['sold.reaction', 'heated', undefined, 9],
      ['sold.reaction', 'frenzy', undefined, 9],
      ['unsold.lead', null, undefined, 8],
      ['unsold.comfort', null, undefined, 7],
      ['callout.lull', 'hush', undefined, 10],
      ['callout.unsoldRisk', null, undefined, 6],
      ['callout.anyone', null, undefined, 6],
      ['callout.firstSale', null, undefined, 6],
      ['callout.record', null, { form: 'suffix' }, 6],
      ['between.breath', null, undefined, 8],
      ['between.recap', null, undefined, 8],
      ['story.rivalry', null, undefined, 6],
      ['story.bargain', null, undefined, 6],
      ['story.overpay', null, undefined, 6],
      ['story.silent', null, undefined, 6],
    ];
    const short = pools.filter(([m, l, t, min]) => size(m, l, t) < min).map(([m, l, t, min]) => `${m}|${l}|${JSON.stringify(t ?? {})}: ${size(m, l, t)} < ${min}`);
    expect(short).toEqual([]);
    // Every tagged and levelled pool the director reaches for has at least one line.
    for (const late of ['late', 'lateLate']) for (const l of ['calm', 'building', 'heated', 'frenzy'] as const) expect(size('callout.lateBid', l, { late }), `${late} ${l}`).toBeGreaterThan(0);
    for (const ordinal of [3, 4, 'more']) for (const l of ['calm', 'building', 'heated', 'frenzy'] as const) expect(size('callout.newEntrant', l, { ordinal }), `${ordinal} ${l}`).toBeGreaterThan(0);
    for (const beat of [4, 8]) for (const l of ['calm', 'building', 'heated', 'frenzy'] as const) expect(size('callout.duel', l, { beat }), `${beat} ${l}`).toBeGreaterThan(0);
    for (const m of ['callout.allIn', 'callout.statement', 'callout.reentry'] as const) for (const l of ['calm', 'building', 'heated', 'frenzy'] as const) expect(size(m, l), `${m} ${l}`).toBeGreaterThan(0);
    for (const l of ['calm', 'building', 'heated', 'frenzy'] as const) expect(size('callout.record', l, { form: 'tail' }), l).toBeGreaterThan(0);
    for (const purse of ['lastSlot', 'purse']) expect(size('callout.purseLow', null, { purse })).toBeGreaterThan(0);
    for (const multiple of [2, 3]) expect(size('callout.milestone', null, { multiple })).toBeGreaterThan(0);
    for (const variant of ['top', 'spent', 'squeeze', 'rich']) expect(size('story.purse', null, { variant }), variant).toBeGreaterThanOrEqual(4);
    for (const variant of ['win', 'lose']) expect(size('story.streak', null, { variant }), variant).toBeGreaterThanOrEqual(6);
    for (const variant of ['halfway', 'lastFive', 'last']) expect(size('story.progress', null, { variant }), variant).toBeGreaterThanOrEqual(4);
    for (const position of ['GK', 'DEF', 'MID', 'FWD']) expect(size('story.need', null, { position }), position).toBeGreaterThanOrEqual(4);
    expect(size('story.rivalry', null, { form: 'tail' })).toBeGreaterThanOrEqual(5);
  });

  it('speaks the way a commentator talks: one "!" at most, English words in Malayalam script', () => {
    for (const t of book.templates) {
      expect((t.text.match(/!/g) ?? []).length, `${t.id}: ${t.text}`).toBeLessThanOrEqual(1);
      expect(t.text.replace(/\{(team|player|price|org|position)\}/g, ''), `${t.id}: Latin letters (write English in Malayalam script)`).not.toMatch(/[A-Za-z]/);
    }
    // The replaced bookish line stays out (owner: nobody says "nannaayi vaangi").
    expect(book.templates.some(t => t.text.includes('നന്നായി വാങ്ങി'))).toBe(false);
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
